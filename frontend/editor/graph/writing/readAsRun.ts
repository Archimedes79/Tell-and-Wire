// Folders, listed the way a run lists them.
//
// A folder listing shows the files a start point or a picker lists. It is done by the node's own
// runner, run on its own by the route a run of one node uses (`runNode`): the same
// path resolved against the same folder, the same extensions and recursion
// applied. A second way of listing here would be a second answer to "what does the node get".

import type { GraphNode, GuiWidget } from '../../document/graph';
import { call } from '../../api/client';
import { START_PORT } from '../../../../graph/triggers.ts';
import { NODE_KINDS } from '../../document/model/nodeKinds';
import { derivedNodePorts } from '../../document/model/ports';
import { useGraphStore } from '../../document/store/graphStore';

/**
 * What *node* hands on, run by itself: nothing else of the graph is sent or run, with the
 * graph's metadata as a run has it. A failure is thrown, not
 * caught: a node told to catch its failures puts the reason on its error port
 * and hands on nothing, so a folder that does not exist was listed as "0 files".
 */
async function readAlone(node: GraphNode): Promise<Record<string, unknown>> {
  const graph = { metadata: useGraphStore.getState().metadata, nodes: [node], edges: [] };
  const result = await call('runNode', { ...graph, node_id: node.id, inputs: {} });
  if (result.status === 'error') throw new Error(result.error || 'It could not be read.');
  return result.outputs ?? {};
}

/** A copy of *node* with *config* changed, and the ports that follow from it. */
function reading(node: GraphNode, config: Partial<GraphNode['config']>): GraphNode {
  const next = { ...node, config: { ...node.config, ...config, catch_errors: false } };
  return { ...next, ...(derivedNodePorts(next) ?? {}) };
}

/** The files a start point set to read a folder lists, as a run lists them: what it sends under its own id. */
export async function listAsRun(node: GraphNode): Promise<string[]> {
  const sent = (await readAlone(reading(node, {})))[START_PORT] as { values?: Record<string, unknown> } | undefined;
  const listed = sent?.values?.[node.id];
  return Array.isArray(listed) ? listed.map(String) : [];
}

/**
 * The files a folder picker on a GUI lists, as a run lists them: by a start
 * point set to read as the picker is, since both list through the one function
 * (`readChosen`, `folderListing.ts`).
 */
export async function listBlockAsRun(widget: GuiWidget): Promise<string[]> {
  const start = NODE_KINDS.start.create('listing');
  return listAsRun({
    ...start,
    config: {
      ...start.config, started_by: 'itself', reads: 'folder',
      path: String(widget.value ?? ''), extensions: widget.extensions ?? '', recursive: widget.recursive === true,
    },
  });
}

/** What a node is handed when the files are read: JSON when it is JSON, the text otherwise. */
function contentValue(text: string): unknown {
  const trimmed = text.trim();
  if (!/^[[{"]/.test(trimmed)) return text;
  try {
    return JSON.parse(trimmed);
  } catch {
    return text;
  }
}

/**
 * What a file -- picked with 📂 or dropped -- puts into the example on an
 * input: its *path* where the node *reads* the file there, kept as a graph
 * keeps a path (`storedPath`), so the example holds what a run hands the node;
 * and otherwise what it says (*text*), parsed when it is JSON. Only the one
 * that is used is asked for: a dropped file's path is looked for, a picked
 * file's text read.
 */
export async function fileValue(
  reads: boolean,
  path: () => Promise<string>,
  text: () => Promise<string>,
  kept: (path: string) => Promise<string> = storedPath,
): Promise<unknown> {
  return reads ? kept(await path()) : contentValue(await text());
}

/**
 * *path* as a graph keeps it: relative to *home* -- the folder the server
 * runs in, which is what a run resolves a relative path against -- when it is
 * inside it, with forward slashes, so the graph opens the same on another
 * machine and in another checkout. Anywhere else it stays as it is.
 */
function relativeTo(home: string, path: string): string {
  const slashed = (text: string) => text.replace(/\\/g, '/');
  const root = slashed(home).replace(/\/+$/, '');
  const full = slashed(path);
  const windows = /^[A-Za-z]:\//.test(root);
  const same = (a: string, b: string) => (windows ? a.toLowerCase() === b.toLowerCase() : a === b);
  if (root && same(full.slice(0, root.length), root) && full[root.length] === '/') return full.slice(root.length + 1);
  return path;
}

let home: Promise<string> | null = null;

/** A picked path as it is stored: see `relativeTo`. The server's folder is asked once. */
async function storedPath(path: string): Promise<string> {
  // A failed answer is not kept: the next pick asks again.
  home ??= call('browse', { path: '' }).then((page) => page.path).catch(() => { home = null; return ''; });
  return relativeTo(await home, path);
}
