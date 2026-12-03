// The editor as a process on a port: which one it is, and how to stop it.
//
// Shared by start.mjs (which restarts the editor) and stop.mjs (which only
// stops it), and by the notebook's two. A port can be held by anything, so a
// listener is only stopped once it has answered as the product asked for: a
// launcher that ends whatever happens to sit on port 8000 would end someone's
// database or dev server -- or a delivered tool, which starts on the same port
// and may be running on its clock.

import { execFileSync } from 'node:child_process';
import { createConnection } from 'node:net';

const DEFAULT_PORT = 8000;

/** `--port 8023` from *args*, or *fallback* (the editor's port, unless a product says its own). Throws on anything that is not a port. */
export function readPort(args, fallback = DEFAULT_PORT) {
  const index = args.indexOf('--port');
  const value = index >= 0 ? Number(args[index + 1]) : fallback;
  if (!Number.isInteger(value) || value < 1 || value > 65535) {
    throw new Error(`Invalid port: ${index >= 0 ? args[index + 1] : value}`);
  }
  return value;
}

/** Whether anything accepts a connection on *port*. */
export function isListening(port) {
  return new Promise((resolve) => {
    const socket = createConnection({ host: '127.0.0.1', port });
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('error', () => resolve(false));
  });
}

/**
 * Which product answers on *port* -- `editor`, `notebook` -- or null: a
 * delivered tool and any other program say nothing of themselves there.
 */
export async function productOn(port) {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/product`, { signal: AbortSignal.timeout(1500) });
    return (await response.json())?.product ?? null;
  } catch {
    return null;
  }
}

/** The processes listening on *port*. */
function listenerPids(port) {
  if (process.platform === 'win32') {
    let output = '';
    try { output = execFileSync('netstat.exe', ['-ano', '-p', 'tcp'], { encoding: 'utf8' }); } catch { return []; }
    const pids = new Set();
    for (const line of output.split(/\r?\n/)) {
      // A listening socket is the one whose remote address ends in port 0.
      const match = /^\s*TCP\s+\S+:(\d+)\s+\S+:0\s+\S+\s+(\d+)\s*$/i.exec(line);
      if (match && Number(match[1]) === port && Number(match[2]) > 0) pids.add(Number(match[2]));
    }
    return [...pids];
  }
  try {
    return execFileSync('lsof', [`-tiTCP:${port}`, '-sTCP:LISTEN'], { encoding: 'utf8' })
      .split(/\s+/).filter(Boolean).map(Number);
  } catch {
    // No lsof: a slim container, and some distributions do not install it.
    // `ss` prints `users:(("node",pid=1234,fd=20))` for the same sockets.
    try {
      const output = execFileSync('ss', ['-ltnpH', `sport = :${port}`], { encoding: 'utf8' });
      return [...new Set([...output.matchAll(/pid=(\d+)/g)].map((match) => Number(match[1])))];
    } catch {
      return [];
    }
  }
}

/**
 * Stop the product *name* on *port*, and wait until the port is free.
 * Returns `false` when nothing was listening. Throws, and stops nothing, when
 * the port is held by anything else.
 */
export async function stopEditor(port, name = 'editor') {
  if (!await isListening(port)) return false;
  if (await productOn(port) !== name) {
    throw new Error(`Port ${port} is used by something that is not the Tell & Wire ${name}: a delivered tool, perhaps, or another program. `
      + 'Close it, or choose another port with --port.');
  }
  for (const pid of listenerPids(port)) {
    if (pid === process.pid) continue;
    console.log(`Stopping the ${name} on port ${port} (PID ${pid})...`);
    try {
      if (process.platform === 'win32') execFileSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
      else process.kill(pid, 'SIGTERM');
    } catch {
      // Gone already: what matters is the port, checked below.
    }
  }
  for (let attempt = 0; attempt < 30 && await isListening(port); attempt += 1) {
    await new Promise((wake) => setTimeout(wake, 100));
  }
  if (await isListening(port)) throw new Error(`Port ${port} is still in use. Stop the process manually and try again.`);
  return true;
}
