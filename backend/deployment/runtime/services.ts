// The runtime's services on a machine with a filesystem: Node today, Deno unchanged.
//
// This is the file that gives a `Runtime` its files, its bodies, its model and its tool
// servers. Everything that takes a `Runtime` knows no operating system, and therefore also
// runs in a test with three fakes, without knowing the difference — which is the whole
// reason the services are passed in rather than imported.

import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { isUtf8 } from 'node:buffer';
import { existsSync, readdirSync, realpathSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { lent, type CodeService, type FileService, type Runtime } from '../../../graph/nodes/Runtime.ts';
import { aiService, withoutKeys } from './ai/providers.ts';
import { mcpToolService } from './ai/tools.ts';
import { inProject, inside, reachable, wired } from './confine.ts';
import { aiSetting, configuredMcpServers, configuredSettings, candidatePaths } from './ai/settings.ts';
import { messageOf } from '../../../graph/errors.ts';
import { ASIDE_NAME } from '../../../graph/nodes/code/CodeNodeDefinition.ts';
import { writeWhole } from '../project/writeWhole.ts';

/** Any character beyond ASCII, but the one that stands for what could not be read. */
const BEYOND_ASCII = /[\u0080-\uFFFC\uFFFE\uFFFF]/;

/**
 * What a text file says, without the mark Windows puts first (it would be part of a table's first column name). One that
 * is not UTF-8, with not one character of it beyond ASCII that is, is read as Windows-1252: what Excel writes as "CSV".
 * A UTF-8 file with a broken byte in it stays UTF-8.
 */
function textOf(bytes: Buffer): string {
  const text = bytes.toString('utf8');
  if (!isUtf8(bytes) && !BEYOND_ASCII.test(text)) return new TextDecoder('windows-1252').decode(bytes);
  return text.replace(/^\uFEFF/, '');
}

/**
 * *work* on *path*; a path that is not there is said in words. Node's own "ENOENT: no such file or directory, stat 'D:\x'" is for
 * whoever wrote the code, and a person who typed a wrong folder into a GUI is not that.
 */
async function atPath<T>(path: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new Error(`No such file or folder: ${path}`);
    throw error;
  }
}

export const nodeFiles: FileService = {
  resolve: (path: string) => resolve(path),
  inProject,
  wired,
  size: (path: string) => atPath(path, async () => (await stat(reachable(path))).size),
  read: (path: string, mode: 'text' | 'binary' = 'text') => atPath(path, async () => {
    const bytes = await readFile(reachable(path));
    return mode === 'binary' ? bytes.toString('base64') : textOf(bytes);
  }),
  async write(path: string, content: string, mode: 'text' | 'binary' = 'text') {
    // An end point told to write into "results/" means a folder it may have
    // to make: one file per value into a folder that is not there yet failed
    // on the first value.
    await mkdir(dirname(reachable(path)), { recursive: true });
    // Whole or not at all: a run stopped mid-write leaves the file there before, and a synced folder holding it a moment is waited out.
    await writeWhole(path, mode === 'binary' ? Buffer.from(content, 'base64') : content);
  },
  async remove(path: string) {
    await rm(reachable(path), { force: true });
  },
  async list(path: string, options = {}) {
    const { recursive = false, extensions } = options;
    const found: string[] = [];
    const walk = async (dir: string): Promise<void> => {
      for (const entry of await readdir(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) {
          if (recursive) await walk(full);
        } else if (!extensions || extensions.includes(extname(entry.name).toLowerCase())) {
          found.push(full);
        }
      }
    };
    if ((await atPath(path, () => stat(reachable(path)))).isDirectory()) await walk(path);
    // Sorted, because a directory listing is an input: two runs over the same
    // folder must hand the graph the same order or nothing downstream is
    // reproducible. With `/`, which Windows reads as well: a path that came
    // from a listing ends up in a graph -- an example file, a value kept --
    // and a graph is opened elsewhere. The settings file is not listed.
    const reachables = found.filter((full) => { try { reachable(full); return true; } catch { return false; } });
    return reachables.sort().map((full) => full.replace(/\\/g, '/'));
  },
};

/**
 * *root* and all it holds except the *keys*. A folder that holds one is not
 * handed over whole but entry by entry, the way to the key only.
 */
function opened(root: string, keys: string[]): string[] {
  // The keys as this root spells the way to them: a root reached through a
  // link or a short Windows name would else never be seen to hold one.
  const real = realpathSync(root);
  const hidden = keys.filter((key) => inside(real, key)).map((key) => join(root, relative(real, key)));
  const open = (path: string): string[] => {
    if (hidden.some((key) => inside(key, path))) return [];
    if (!hidden.some((key) => inside(path, key))) return [path];
    return readdirSync(path).flatMap((name) => open(join(path, name)));
  };
  return open(root);
}

/**
 * What a body is allowed to do, as flags to its own interpreter.
 *
 * Node's permission system denies everything once it is on, so what is listed
 * here is the whole list, and it only ever allows -- there is no flag for "all
 * but". So the list is made: a body reads the working directory, where a
 * graph's files are, less the settings file that holds the keys (`aiSetting`'s
 * file, every one `candidatePaths` names), and its own folder, the one `run`
 * makes for it; it writes its own folder only. A file elsewhere reaches it as an input typed `file_path`,
 * which the executor reads for it (`readsFileInputs`), and what it makes
 * leaves as an output, which an end point writes.
 *
 * What closes: starting other programs, loading native addons, spawning
 * worker threads, opening a debugger port. A body has no business doing any
 * of those, and a generated one is run by the sweep before anybody has read
 * it.
 *
 * What this does **not** close is the network: Node has no flag for it (Deno
 * does). A body can still reach out. Nor a link in the working directory that
 * points at the settings file: Node follows links past its own list.
 */
function sandbox(own: string): string[] {
  const keys = candidatePaths().filter((path) => existsSync(path)).flatMap((path) => [path, realpathSync(path)]);
  const mine = [...new Set([own, realpathSync(own)])];
  const flags = ['--permission', ...[...opened(process.cwd(), keys), ...mine].map((path) => `--allow-fs-read=${path}`),
    ...mine.map((path) => `--allow-fs-write=${path}`)];
  // Windows ends a command line at 32 KB: a folder with that many
  // entries beside the settings file is a failure to say, not `ENAMETOOLONG`.
  if (flags.join(' ').length > 30_000) throw new Error('the folders a body may read hold too many entries beside the settings file: keep it in a folder of its own.');
  return flags;
}

/**
 * What marks a line on a body's stdout as the wrapper's own: a question for
 * this process, or the result. Anything else a body prints is its own business
 * and is ignored, so logging after the result cannot break it.
 */
const MARK = '\u001etell-and-wire:';
/** How long a body that has handed over its result may take to end by itself. */
const LINGER_MS = 1500;
/** How much of what a body printed on stderr is kept, from its end: enough for the error and where it was thrown. */
const STDERR_KEPT = 64_000;

/** How long a body may run, in ms: `TW_BODY_TIMEOUT_MS`, 0 for as long as it takes. */
function bodyTimeoutMs(): number {
  const given = Number(process.env.TW_BODY_TIMEOUT_MS);
  return process.env.TW_BODY_TIMEOUT_MS && given >= 0 ? given : 600_000;
}

/**
 * Running a written body.
 *
 * A separate process, not `eval`: a body that loops forever, exits, or writes
 * to stdout costs a subprocess rather than the run. It is handed plain JSON on
 * stdin and nothing of the graph's code, so nothing about how the graph executes
 * leaks into what someone writes.
 *
 * The interpreter is the one already running the graph. That is the whole
 * reason bodies are JavaScript: a recipient who can run the graph can run
 * every body in it, with no interpreter to find and no packages to install.
 */
export const nodeCode: CodeService = {
  async run(body, inputs, signal, context) {
    const dir = await mkdtemp(join(tmpdir(), 'tell-and-wire-'));
    const file = join(dir, 'body.mjs');

    // A body runs as an ES module, where `require` and `module` do not exist.
    // Yet a model writes both styles: `import`, and `require` or code.js ended
    // with `module.exports = { run };` -- as input_example.js and output.js end, and as
    // code.js is run on its own (`node code.js`, a CommonJS file). So both
    // work: the bridge below defines `require`, `module` and `exports`, and
    // `import` needs nothing.
    const lead = "import { createRequire } from 'node:module';\n"
      + "import { createInterface as __lines } from 'node:readline';\n"
      + 'const require = createRequire(import.meta.url);\n'
      + 'const module = { exports: {} };\nconst exports = module.exports;\n'
      // The inputs arrive on stdin, not as an argument. A command line has a
      // ceiling -- about 32 KB on Windows -- and a wired file is an input like
      // any other: a 100 KB log failed with `spawn ENAMETOOLONG`, a message
      // about creating processes, for someone who had wired a CSV into a node.
      //
      // One line in, then one line per answer: a body may ask the process that
      // started it for what it is not allowed itself (`BodyContext.calls`), by
      // printing a marked line and waiting for the reply with its number.
      + 'const __stdin = __lines({ input: process.stdin })[Symbol.asyncIterator]();\n'
      + 'const __given = JSON.parse((await __stdin.next()).value);\n'
      // stdin keeps the process alive only while a question is out. Otherwise a
      // `run` that never settles would wait for ever, instead of ending the way
      // Node ends a top-level await nobody resolves.
      + 'process.stdin.unref?.();\n'
      + 'const __asked = new Map();\nlet __count = 0;\n'
      + '(async () => { for (;;) { const { value, done } = await __stdin.next(); if (done) return; '
      + 'const reply = JSON.parse(value); const waiting = __asked.get(reply.id); __asked.delete(reply.id); '
      + 'if (!__asked.size) process.stdin.unref?.(); '
      + "if (waiting) ('error' in reply ? waiting.fail(new Error(reply.error)) : waiting.ok(reply.result)); } })();\n"
      // A marked line starts on a line of its own, whatever the body printed
      // before it: `process.stdout.write('50%')` has no newline to end on.
      + 'const __ask = (name) => (args) => new Promise((ok, fail) => { const id = ++__count; process.stdin.ref?.(); '
      + `__asked.set(id, { ok, fail }); process.stdout.write('\\n' + ${JSON.stringify(MARK)} + 'call ' + JSON.stringify({ id, name, args: args ?? null }) + '\\n'); });\n`
      // What the body is told (`BodyContext.facts`, `node.windows`) is on `node` beside the questions it may put; a question of the same name wins.
      + 'const __node = { ...(__given.facts ?? {}), ...Object.fromEntries(__given.calls.map((name) => [name, __ask(name)])), windows: __given.windows };\n\n';
    // What cannot be written as JSON -- a function -- is "not an object", said below.
    const tail = '\n\nconst __out = await run(__given.inputs, __node);\n'
      + `process.stdout.write('\\n' + ${JSON.stringify(MARK)} + 'result ' + (JSON.stringify(__out ?? null) ?? 'null') + '\\n', () => process.stdin.unref?.());\n`;
    const wrapper = `${lead}${body}${tail}`;

    try {
      // The files beside code.js, where `./name` finds them: the body is a file in this folder, as code.js is in its own.
      for (const [name, text] of Object.entries(context?.files ?? {})) {
        if (!ASIDE_NAME.test(name)) throw new Error(`"${name}" is not a file a body may load: a name of letters, digits, _ . - ending in .js, .mjs, .cjs, .json, .csv or .txt.`);
        await writeFile(join(dir, name), text, 'utf8');
      }
      await writeFile(file, wrapper, 'utf8');
      const given = { inputs, calls: Object.keys(context?.calls ?? {}), facts: context?.facts ?? {}, windows: context?.windows ?? [] };
      const result = await converse(process.execPath, [...sandbox(dir), file], JSON.stringify(given), context?.calls ?? {}, signal);
      if (result === undefined) throw new Error('the body returned nothing; does it return an object?');
      if (result === null || typeof result !== 'object') throw new Error('the body must return an object keyed by output port.');
      return result as Record<string, unknown>;
    } catch (error) {
      throw inBodyLines(error, lead);
    } finally {
      // On Windows the folder may be held a moment longer than the process: that is no failure of the body, whose answer is told.
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  },
};

/**
 * A failure in the body, counted in the body's own lines.
 *
 * Node reports `/tmp/tell-and-wire-x9/body.mjs:7:24` -- a file that is deleted
 * before anyone reads the message, at a line the wrapper above moved. The
 * person looking at the error wrote line 1 of a body, and that is what it now
 * says.
 */
function inBodyLines(error: unknown, lead: string): unknown {
  if (!(error instanceof Error)) return error;
  const offset = lead.split('\n').length - 1;
  // A file beside the body is named as the person knows it, `helper.js:3`, not by a folder that is gone.
  error.message = error.message.replace(/(?:file:\/\/\/)?[^\s()]*tell-and-wire-[^\s()\\/]+[\\/](?!body\.mjs)([\w.-]+):(\d+)/g, '$1:$2');
  error.message = error.message.replace(
    /[^\s()]*body\.mjs:(\d+)(?::(\d+))?/g,
    (whole, line: string, column?: string) => {
      const inBody = Number(line) - offset;
      return inBody > 0 ? `line ${inBody}${column ? `, column ${column}` : ''}` : whole;
    },
  );
  return error;
}

/**
 * Run the body's process and hold up this end of the conversation: hand it its
 * inputs, answer what it asks, and return what it says its result is.
 */
function converse(
  command: string,
  args: string[],
  given: string,
  calls: Record<string, (args: unknown) => Promise<unknown>>,
  signal?: AbortSignal,
): Promise<unknown> {
  return new Promise((fulfil, fail) => {
    if (signal?.aborted) return fail(new Error('Stopped.'));
    const child = spawn(command, args, { windowsHide: true, env: withoutKeys() });
    // Text, decoded across chunk boundaries: a line is split on, and a character must not be.
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    // Stop means stop: a body in a loop is a process, and a process can be ended.
    const stop = () => { child.kill(); };
    signal?.addEventListener('abort', stop, { once: true });
    // Nor does a body that never ends hold the run for ever.
    const limit = bodyTimeoutMs();
    let late = false;
    const timer = limit > 0 ? setTimeout(() => { late = true; child.kill(); }, limit) : undefined;
    child.on('close', () => { signal?.removeEventListener('abort', stop); clearTimeout(timer); });
    // A body that exits before reading its input closes the pipe under the
    // write. That is the body's failure, and its exit code reports it.
    child.stdin.on('error', () => {});
    const say = (line: string): void => { if (child.stdin.writable) child.stdin.write(`${line}\n`); };
    say(given);
    // Nothing it could ask: nothing more to say, and an open pipe would only
    // keep a body alive that forgot to return.
    if (!Object.keys(calls).length) child.stdin.end();

    let result: unknown;
    let answered = false;
    let err = '';

    // What the body sent is whatever it printed: nothing in it is trusted to be an object, and nothing in here may reject unseen.
    const answer = async (asked: { id?: number; name?: string; args?: unknown } | null): Promise<void> => {
      try {
        const name = asked && typeof asked === 'object' ? asked.name : undefined;
        const call = typeof name === 'string' && Object.prototype.hasOwnProperty.call(calls, name) ? calls[name] : undefined;
        if (!call) throw new Error(`This body may not ask for "${String(name)}".`);
        say(JSON.stringify({ id: asked?.id, result: (await call(asked?.args)) ?? null }));
      } catch (error) {
        say(JSON.stringify({ id: asked && typeof asked === 'object' ? asked.id : undefined, error: messageOf(error) }));
      }
    };

    /** One whole line of the body's stdout, in the pieces it came in. */
    const took = (pieces: string[]): void => {
      if (answered || !pieces[0].startsWith(MARK)) return;
      try {
        const rest = pieces.join('').slice(MARK.length);
        if (rest.startsWith('call ')) void answer(JSON.parse(rest.slice(5)));
        if (rest.startsWith('result ')) {
          result = JSON.parse(rest.slice(7));
          answered = true;
          child.stdin.end();
          // It has said what it made. A timer or a socket the body left open
          // must not keep the node running after that.
          setTimeout(() => child.kill(), LINGER_MS).unref();
        }
      } catch {
        // The body wrote the mark itself, with something after it that is not
        // JSON. Its mistake, and never a reason for this process to fall.
        fail(new Error('the body wrote a line that only Tell & Wire may write.'));
        child.kill();
      }
    };

    // The line not yet ended is joined once, when it ends: a result of many megabytes comes in a thousand pieces. Of a line
    // that is the body's own -- dots, a progress bar -- no more is kept than tells that it is.
    let line = [''];
    const add = (piece: string): void => {
      if (line[0].length < MARK.length) line[0] += piece;
      else if (line[0].startsWith(MARK)) line.push(piece);
    };
    child.stdout.on('data', (chunk: string) => {
      const [first, ...rest] = chunk.split('\n');
      add(first);
      for (const next of rest) {
        took(line);
        line = [''];
        add(next);
      }
    });
    // Its end only: a loop that logs would else fill the longest text there can be, and take this process with it.
    child.stderr.on('data', (chunk) => { err = (err + chunk).slice(-STDERR_KEPT); });
    child.on('error', (error) => fail(error));
    child.on('close', (code) => {
      if (answered) return fulfil(result);
      if (late) return fail(new Error(`ran longer than ${limit / 1000} s (TW_BODY_TIMEOUT_MS)`));
      if (code === 0) return fulfil(undefined);
      if (signal?.aborted) return fail(new Error('Stopped.'));
      // The sentence a person needs is the one naming the error. A thrown
      // error puts it at the bottom of the traceback; a syntax error puts it
      // near the top, above the stack -- so it is looked for, not assumed.
      const lines = err.trim().split('\n');
      const named = lines.findIndex((line) => /^\w*Error\b/.test(line.trim()));
      const message = named >= 0 ? lines.slice(named, named + 2).join('\n') : lines.slice(-3).join('\n');
      // Node's "Use --allow-fs-write" is advice for whoever starts the interpreter, not for the person reading this.
      const denied = /Use --allow-fs-\w+ to manage permissions\./;
      fail(new Error(message.replace(denied, 'A body may read the working directory (not the settings file) and write its own folder only.').trim() || `exited with ${code}`));
    });
  });
}

/**
 * Everything a run needs, wired to this machine.
 *
 * The model provider is configured from the environment and the settings
 * file, so a double-clicked build is configurable without a terminal. A node
 * that pins its own provider and model is sent there; everything else goes
 * where the one AI setting says (`aiSetting`).
 *
 * Tool servers come from the settings file and from nowhere else. A graph
 * names the servers it wants; which program a name starts is this machine's
 * decision, never the graph's -- `ai/tools.ts` is where that line is held.
 * Nothing is started here: a server runs for the length of one node's run.
 */
export function nodeRuntime(overrides: Partial<Runtime> = {}): Runtime {
  const ai = aiService(configuredSettings());
  return {
    files: nodeFiles,
    code: nodeCode,
    // Whatever a request does not name, the one AI setting fills (`lent`) --
    // the same answer the editor shows as "now: …", because it is the same
    // function. Asked per call, so a setting saved in ⚙ Settings while the
    // editor runs is the one the next call uses.
    ai: { complete: async (request) => ai.complete({ ...request, ...lent(request, await aiSetting()) }), setting: () => aiSetting() },
    tools: mcpToolService(configuredMcpServers()),
    ...(Number(process.env.TW_MAX_LLM_CALLS) > 0 ? { llmCallsPerBody: Number(process.env.TW_MAX_LLM_CALLS) } : {}),
    ...(process.env.TW_AI_REPAIRS?.trim() && Number.isInteger(Number(process.env.TW_AI_REPAIRS)) && Number(process.env.TW_AI_REPAIRS) >= 0 ? { aiRepairs: Number(process.env.TW_AI_REPAIRS) } : {}),
    ...overrides,
  };
}

