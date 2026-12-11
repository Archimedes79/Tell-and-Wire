// The few HTTP things a route handler needs, and nothing that knows a route.
//
// A handler takes the request the table promises and returns the response it
// promises; everything else -- reading a body, writing JSON, the status of a
// refusal -- is here, once, so a handler reads as what the route does.

import type { IncomingMessage, ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import type { RequestOf, ResponseOf, Routes } from './api.ts';
import { messageOf } from '../../../graph/errors.ts';

/**
 * A request the route turns down, with the status that says why.
 *
 * Thrown, not returned, so a handler's happy path is a plain `return`. `extra`
 * rides along in the body: a failed generation sends its transcript.
 */
export class Refusal extends Error {
  readonly status: number;
  readonly extra: Record<string, unknown>;
  constructor(status: number, message: string, extra: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

/** A reply that is a file to save rather than JSON: the deploy bundle. */
export class Download {
  readonly bytes: Uint8Array;
  readonly filename: string;
  readonly type: string;
  constructor(bytes: Uint8Array, filename: string, type: string) {
    this.bytes = bytes;
    this.filename = filename;
    this.type = type;
  }
}

/**
 * A reply that goes on: server-sent events, for as long as the page listens.
 * *open* starts the telling with a way to send one event, and returns the way
 * to stop once the page has gone.
 */
export class EventStream {
  readonly open: (send: (event: string, data: unknown) => void) => () => void;
  constructor(open: (send: (event: string, data: unknown) => void) => () => void) {
    this.open = open;
  }
}

/** What a handler knows about the exchange beyond its request. */
export interface Exchange {
  /** The server answers on this machine only: listing files and starting programs are allowed. */
  loopback: boolean;
  /** Aborted when the caller hangs up before it is answered: nobody waits for what a call started. */
  gone?: AbortSignal;
}

type Handler<R> =
  (request: RequestOf<R>, exchange: Exchange) =>
    Promise<ResponseOf<R> | Download | EventStream> | ResponseOf<R> | Download | EventStream;

/** What answers the routes of a table, by the name each is called by. */
export type HandlersOf<A extends Routes> = { [K in keyof A]?: Handler<A[K]> };

export function sendJson(response: ServerResponse, status: number, payload: unknown): void {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(payload));
}

export function sendDownload(response: ServerResponse, download: Download): void {
  response.writeHead(200, {
    'Content-Type': download.type,
    'Content-Disposition': `attachment; filename="${download.filename}"`,
  });
  response.end(download.bytes);
}

/** How often a stream says it is still there: a proxy between drops a connection that stays silent. */
const STREAM_PING_MS = 25_000;

/**
 * Answer with *stream*: events, one JSON line each, until the page goes. A
 * comment first, so the page's `EventSource` opens at once rather than at
 * the first event.
 */
export function sendEvents(response: ServerResponse, stream: EventStream): void {
  response.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  });
  response.write(': open\n\n');
  const stop = stream.open((event, data) => { response.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); });
  const ping = setInterval(() => response.write(': still here\n\n'), STREAM_PING_MS);
  ping.unref();
  // The response is never ended: it closes when the page goes, or the server does.
  response.on('close', () => {
    clearInterval(ping);
    stop();
  });
}

/**
 * The most a request may weigh.
 *
 * A body is held whole in memory before a handler sees any of it, so without a
 * ceiling one wrong `Content-Length` -- a truncated request retried, a graph
 * that went in a loop writing one -- is the server growing until the machine
 * is out of memory. Generous rather than tight: the biggest honest body here is
 * a graph that carries a run's values, which can hold whole files.
 */
const MAX_BODY_BYTES = 128 * 1024 * 1024;

/** The request body as it came, as bytes, before it is read as JSON. */
export function readBytes(request: IncomingMessage, limit = MAX_BODY_BYTES): Promise<Buffer> {
  return new Promise((done, fail) => {
    const chunks: Buffer[] = [];
    const tooBig = (): void => {
      // Nothing more is kept and nothing already read is kept: the point of
      // the limit is the memory, and a handler is never given half a body. The
      // rest is read and dropped, not cut off: a connection torn down under the
      // client shows it "failed to fetch", where the 413 says what was wrong.
      chunks.length = 0;
      request.removeAllListeners('data');
      request.resume();
      fail(new Refusal(413, `The body is larger than ${Math.round(limit / (1024 * 1024))} MB.`));
    };
    const declared = Number(request.headers['content-length']);
    if (Number.isFinite(declared) && declared > limit) return tooBig();

    let size = 0;
    request.on('data', (chunk: Buffer) => {
      size += chunk.length;
      // A body that arrives without a length, or with one that was not true.
      if (size > limit) return tooBig();
      chunks.push(chunk);
    });
    request.on('end', () => done(Buffer.concat(chunks)));
    request.on('error', fail);
  });
}

/**
 * The body, read as the JSON it says it is.
 *
 * Only a body that says so: a web page may post `text/plain` to any address
 * without asking first, and `application/json` is what makes a browser ask
 * this server before it sends anything. The editor always says it.
 */
export async function readJson(request: IncomingMessage): Promise<Record<string, unknown>> {
  const type = (request.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
  if (type !== 'application/json') throw new Refusal(415, 'The body must be sent as application/json.');
  const raw = (await readBytes(request)).toString('utf8');
  let body: unknown;
  try {
    body = raw ? JSON.parse(raw) : {};
  } catch {
    throw new Refusal(400, 'The body is not JSON.');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Refusal(400, 'The body must be a JSON object.');
  return body as Record<string, unknown>;
}

const LOOPBACK_NAMES = new Set(['127.0.0.1', 'localhost', '[::1]']);

/** *address* as a URL, or null when it is none. */
const parse = (address: string): URL | null => {
  try {
    return new URL(address);
  } catch {
    return null;
  }
};

/** The host and port of an `http:` or `https:` address (a TLS proxy in front shows https), or null when it is neither. */
function hostOf(address: string): string | null {
  const url = parse(address);
  return url && (url.protocol === 'http:' || url.protocol === 'https:') ? url.host : null;
}

/** *name* as a URL says it -- lower case, an IPv6 address in brackets -- or null when it names nothing. */
export function hostnameOf(name: string): string | null {
  return parse(`http://${name.includes(':') && !name.startsWith('[') ? `[${name}]` : name}`)?.hostname ?? null;
}

/**
 * The names a server bound to *host* answers as, besides this machine's own:
 * the address it was bound to, and each one `TW_ALLOWED_HOSTS` lists
 * (comma-separated) -- a reverse proxy's, a machine's name on the network.
 * Said outright, because nothing else tells a name someone chose from the
 * name of a page that pointed its own site at this address.
 */
export function namesFor(host: string): Set<string> {
  const listed = (process.env.TW_ALLOWED_HOSTS ?? '').split(',').map((name) => name.trim()).filter(Boolean);
  return new Set([host, ...listed].map(hostnameOf).filter((name): name is string => name !== null));
}

/**
 * Why a request did not come from this server's own page, or null when it did.
 *
 * The server runs code, writes files and holds keys for whoever is at this
 * machine, and a web page open in the same browser can address it too. So:
 * the request must name this machine (a page that renamed its own site to
 * 127.0.0.1 -- DNS rebinding -- still says its own name here), on loopback
 * with this port; a call to the API that says where it comes from must come
 * from this server's own origin; and one the browser marks cross-site is
 * refused. Served beyond loopback (`--host 0.0.0.0`, a container's), a name
 * is this machine's, the address it was bound to or one of *names*, on any
 * port: a container is reached through a port its host chose.
 */
export function foreignRequest(
  request: IncomingMessage,
  server: { loopback: boolean; port: number; names: ReadonlySet<string> },
  api: boolean,
): string | null {
  const host = request.headers.host ?? '';
  const url = parse(`http://${host}`);
  if (server.loopback) {
    if (!url || !LOOPBACK_NAMES.has(url.hostname) || Number(url.port || 80) !== server.port) {
      return `This server answers only as localhost:${server.port}, not as "${host}".`;
    }
  } else if (!url || !(LOOPBACK_NAMES.has(url.hostname) || server.names.has(url.hostname))) {
    return `This server answers as localhost, not as "${host}". A name of its own goes in TW_ALLOWED_HOSTS.`;
  }
  if (!api) return null;
  const origin = request.headers.origin;
  if (origin !== undefined && hostOf(origin) !== url.host) {
    return `A page from ${origin} may not call this server.`;
  }
  if (request.headers['sec-fetch-site'] === 'cross-site') return 'A page from another site may not call this server.';
  return null;
}

/**
 * A failure no handler turned into an answer: a 500 -- or, once the answer has
 * begun, its end. The status is sent, and writing another head would throw
 * where nothing catches it.
 */
export function sendFailure(response: ServerResponse, error: unknown): void {
  if (response.headersSent) response.destroy();
  else sendJson(response, 500, { detail: messageOf(error) });
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  // licenses.txt, which the page links: read in the browser, not downloaded.
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
};

/** Every page forbids being framed: the editor and a tool run code, and a frame could click for the person. */
const PAGE_HEADERS = { 'X-Frame-Options': 'DENY', 'Content-Security-Policy': "frame-ancestors 'none'" };

/**
 * A file of the built page, or the page itself.
 *
 * A name without an extension that is no file is a route of the single page, so
 * a deep link is still that page; a file name that is not there is a 404.
 */
export async function servePage(response: ServerResponse, path: string, dir: string, entry: string): Promise<void> {
  let wanted: string;
  try {
    wanted = decodeURIComponent(path === '/' ? `/${entry}` : path);
  } catch {
    return sendJson(response, 400, { detail: 'That is not a path.' });
  }
  // Resolved first: a folder given as a relative path is compared with what it is, not with how it was written.
  const root = resolve(dir);
  const full = join(root, normalize(wanted).replace(/^([/\\])+/, ''));
  if (!full.startsWith(root + sep) && full !== root) {
    return sendJson(response, 403, { detail: 'Outside the page.' });
  }
  // Read before the head is sent: a file that cannot be read is a 404, not a half answer.
  let file = full;
  let bytes = await readFile(file).catch(() => null);
  if (!bytes && !extname(full)) {
    file = join(dir, entry);
    bytes = await readFile(file).catch(() => null);
  }
  if (!bytes) {
    const entryPage = file === join(dir, entry);
    return sendJson(response, 404, { detail: entryPage ? `No ${entry} in ${dir}. Build the editor first: npm run build` : `No ${path} here.` });
  }
  response.writeHead(200, { 'Content-Type': MIME[extname(file).toLowerCase()] ?? 'application/octet-stream', ...PAGE_HEADERS });
  response.end(bytes);
}
