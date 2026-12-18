// Which files a graph may reach.
//
// Three rules, held where the files are touched (`nodeFiles`):
//
//  1. The settings file -- the keys -- is never read, written, listed or
//     removed, whoever names it.
//  2. A path written in a graph file is relative and stays below the folder
//     the tool runs in (`inProject`, with links followed). A path from the
//     person at run time is not held to that -- unless the tool is served
//     beyond this machine (`confineEverything`): then nobody's is.
//  3. A path that arrives on a wire (`wired`) is the person's only where the
//     person pointed: what a node made of its own -- code, a model, a memory
//     -- stays below the folder too, or at what the start points were sent.
//
// The folder is the working directory: a deployed tool and the MCP server run
// in their project folder, and the editor in the folder it was started in.

import { existsSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { candidatePaths } from './ai/settings.ts';
import { ownPathProblem } from '../../../graph/nodes/ownPath.ts';
import { installFolder } from '../project/layout.ts';

/** Whether *path* is *folder* or lies in it (compared the way the platform compares names). */
export function inside(folder: string, path: string): boolean {
  const way = relative(folder, path);
  // Out is a first step of "..": a folder that merely begins with two dots ("..cache") is in.
  return way === '' || (way.split(/[\\/]/)[0] !== '..' && !isAbsolute(way));
}

/** *path* with links followed as far as it exists, so a file not yet written is placed too. */
function real(path: string): string {
  let head = resolve(path);
  let rest = '';
  while (!existsSync(head)) {
    const up = dirname(head);
    if (up === head) return resolve(path);
    rest = join(basename(head), rest);
    head = up;
  }
  return join(realpathSync(head), rest);
}

/** *path* resolved below the working directory, or an error saying why a graph may not name it. */
export function inProject(path: string): string {
  const problem = ownPathProblem(path);
  if (problem) throw new Error(problem);
  const full = resolve(path);
  if (!inside(real('.'), real(full))) throw new Error(`"${path}" leads out of the folder the tool runs in, through a link.`);
  return full;
}

/** Where the person pointed, worked out once for a run's list of what its start points were sent: the folders, and the folders of the files. */
const pointed = new WeakMap<readonly string[], { below: string[]; beside: string[] }>();

function pointedAt(named: readonly string[]): { below: string[]; beside: string[] } {
  let known = pointed.get(named);
  if (!known) {
    const below = new Set<string>();
    const beside = new Set<string>();
    for (const one of named) {
      const theirs = real(one);
      let folder = false;
      try { folder = statSync(theirs).isDirectory(); } catch { /* not there yet: a file to be written */ }
      (folder ? below : beside).add(folder ? theirs : dirname(theirs));
    }
    known = { below: [...below], beside: [...beside] };
    pointed.set(named, known);
  }
  return known;
}

/**
 * *path* as it arrived on a wire, resolved, or an error saying why a graph may not follow it (rule 3).
 *
 * A path that is one of *named* is the person's. Any other was made on the way -- by code, by a model, from a memory --
 * and a graph may be a stranger's: it stays below the folder the tool runs in, or where the person pointed: below a
 * folder they named (its listing, kept in part), beside a file they named (a summary written next to it). Without this,
 * code that returned `C:\...\Startup\x.cmd` into an end point's path wrote it, and a file anywhere was read by
 * returning its name into a port that reads.
 */
export function wired(path: string, named: readonly string[] = []): string {
  const full = resolve(path);
  if (named.includes(path)) return full;
  const here = real(full);
  if (inside(real('.'), here)) return full;
  const { below, beside } = pointedAt(named);
  if (below.some((folder) => inside(folder, here)) || beside.some((folder) => relative(folder, dirname(here)) === '')) return full;
  throw new Error(`"${path}" is outside the folder the tool runs in, and nobody chose it: a path a node makes stays in that folder, or at a file or folder the tool was sent.`);
}

let everything = false;

/** A tool served beyond this machine reads and writes below its folder only, whoever names the path. */
export function confineEverything(on = true): void {
  everything = on;
}

/**
 * Whether two paths are one file on the disk: the same device and index, however each is spelled -- another case on a volume that
 * does not tell them apart, a short name, a stream name, a hard link. Names compared as text miss all of those.
 */
export function sameFile(a: string, b: string): boolean {
  try {
    const [x, y] = [statSync(a, { bigint: true }), statSync(b, { bigint: true })];
    return x.ino !== 0n && x.dev === y.dev && x.ino === y.ino;
  } catch {
    return false;
  }
}

/** *path*, if a file service may touch it at all; else an error. */
export function reachable(path: string): string {
  const here = real(path);
  if (candidatePaths().some((key) => relative(real(key), here) === '' || sameFile(key, here))) throw new Error("A file that holds keys or a command to start (the settings) is not for a graph to touch.");
  if (everything && !inside(real('.'), here)) throw new Error(`"${path}" is outside the folder this tool runs in, which a tool served beyond this machine may not touch.`);
  return path;
}

/** What the program is made of, in the folder it was installed in: written over, it is what runs the next time. */
const PROGRAM_FOLDERS = new Set(['backend', 'graph', 'gui', 'mcp', 'scripts', 'node', 'node_modules', 'web']);
const PROGRAM_FILES = /^(?:(?:start|stop|run)(?:-notebook)?\.(?:cmd|ps1|sh)|package(?:-lock)?\.json|MANIFEST\.json)$/i;

/**
 * *path*, if a graph may write it: not the program itself -- its code, its built page, its launchers. The tool runs in the
 * folder the program was installed in (the editor's), so a path below that folder is "in the project" and, without this, a
 * stranger's end point could be told to write `backend/cli/main.ts`, to run unsandboxed the next time the editor starts.
 */
export function writable(path: string): string {
  const way = relative(real(installFolder()), real(path)).split(/[\\/]/).map((part) => part.toLowerCase());
  const mine = way[0] !== '..' && !isAbsolute(way.join('/'));
  if (mine && (PROGRAM_FOLDERS.has(way[0]) || (way[0] === 'frontend' && way[1] === 'dist') || (way.length === 1 && PROGRAM_FILES.test(way[0])))) {
    throw new Error(`"${path}" is part of the program this tool runs on, which a graph does not write.`);
  }
  return reachable(path);
}
