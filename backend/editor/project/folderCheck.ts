// What is wrong with a project folder, and the `check` command's answer.
//
// What a graph gets wrong is `gui/authoring/check.ts`'s, which reads no disk -- so the
// editor asks it too, of a graph before it is loaded. What only a folder can
// get wrong, and reading one to check it, is here.

import { existsSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';

import type { Graph } from '../../../graph/graph.ts';
import { NotAGraph, NotFound } from '../../../graph/errors.ts';
import { names, type Problem } from '../../../graph/wiring.ts';
import { FLOW_FILE } from '../../../graph/files/flow.ts';
import { NODES_FILE } from '../../../graph/files/nodesFile.ts';
import {
  SCHEDULE_FILE, NODES_DIR, addFilesBeside, isProjectFolder, loadGraph, nestedGraphs, nodeFolder, projectFolderOf,
  projectTexts, readStructure,
} from '../../deployment/project/folder.ts';
import { problemsIn } from '../../../gui/authoring/check.ts';

/**
 * What only a project folder can get wrong: a folder under `nodes/` that
 * belongs to no node (the node was deleted, or renamed in `graph-nodes.json` by
 * hand), and a file in a node's folder that nothing reads --
 * `instructions.md` where an AI node reads `prompt.md` is a text somebody
 * wrote and nobody will ever send.
 */
export async function folderProblems(folder: string): Promise<Problem[]> {
  const { graph } = await readStructure(folder);
  // The files a code node keeps beside its code are read, by it.
  await addFilesBeside(folder, graph);
  const found: Problem[] = [];
  const expected = new Map<string, Set<string>>();
  for (const text of projectTexts(graph)) {
    const slash = text.path.lastIndexOf('/');
    if (slash < 0) continue; // the GUI's file, beside the flow: not a node's folder
    const dir = text.path.slice(0, slash);
    if (!expected.has(dir)) expected.set(dir, new Set());
    expected.get(dir)!.add(text.path.slice(slash + 1));
    if (text.before) expected.get(dir)!.add(text.before);
  }
  // Every node has a folder it may use, even one that keeps no writing yet.
  for (const node of graph.nodes) {
    const nodeDir = nodeFolder(node.id);
    if (!expected.has(nodeDir)) expected.set(nodeDir, new Set());
  }

  // A node that holds a graph holds a project folder: its own graph-flow.json,
  // graph-nodes.json and graph-schedule.json belong there, and what is under them is that
  // project's, looked at below by the same function.
  const nested = new Set<string>();
  for (const { folder: dir } of nestedGraphs(graph)) {
    nested.add(dir);
    // Every node's folder is in `expected` already, from the loop above.
    for (const name of [FLOW_FILE, NODES_FILE, SCHEDULE_FILE]) expected.get(dir)!.add(name);
  }

  const walk = async (relative: string): Promise<void> => {
    let entries;
    try {
      entries = await readdir(join(folder, relative), { withFileTypes: true });
    } catch {
      return;
    }
    const reads = expected.get(relative);
    for (const entry of entries) {
      const path = `${relative}/${entry.name}`;
      // Its own project: checked as one, not walked as part of this one. A
      // `nodes/` there without a graph-flow.json is read by nobody, and said below.
      if (entry.isDirectory() && entry.name === NODES_DIR && nested.has(relative) && isProjectFolder(join(folder, relative))) {
        found.push(...(await folderProblems(join(folder, relative)))
          .map((problem) => ({ ...problem, where: `${relative}/${problem.where}` })));
        continue;
      }
      if (entry.isDirectory()) {
        const owned = [...expected.keys()].some((dir) => dir === path || dir.startsWith(`${path}/`));
        if (!owned) {
          found.push({
            where: path,
            problem: 'This folder belongs to no node in graph-nodes.json.',
            fix: 'Delete it, or give the node it was for this id again.',
          });
          continue;
        }
        await walk(path);
      } else if (reads && !reads.has(entry.name) && !entry.name.startsWith('.')) {
        found.push({
          where: path,
          problem: 'Nothing reads this file.',
          fix: reads.size ? `What is read here: ${names(reads)}.` : 'Nothing is kept in files here.',
        });
      }
    }
  };
  if (existsSync(join(folder, NODES_DIR))) await walk(NODES_DIR);
  return found;
}

/** Everything wrong with the graph or project at *path*: the `check` command's answer. */
export async function checkPath(path: string): Promise<{ problems: Problem[]; graph: Graph | null }> {
  let graph: Graph;
  try {
    graph = await loadGraph(path);
  } catch (error) {
    // What is wrong says itself; the way out depends on whether it is not there, not a graph, or cannot be read.
    const fix = error instanceof NotFound ? 'Check the path.'
      : error instanceof NotAGraph ? 'Correct the file as the problem says.'
        : 'Make the file readable: close what holds it, or allow reading it.';
    return { problems: [{ where: path, problem: (error as Error).message, fix }], graph: null };
  }
  const problems = problemsIn(graph);
  const folder = projectFolderOf(path);
  if (folder) problems.push(...await folderProblems(folder));
  return { problems, graph };
}
