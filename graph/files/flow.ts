// `graph-flow.json`: the graph's name and every wire -- nothing about any node.
//
//     {
//       "name": "Population plotter",
//       "wires": [
//         "pick.data -> chart.request",
//         "chart.figure -> plot.value via C2"
//       ]
//     }
//
// A wire that is drawn round the cards says the cells it goes through after "via", named as
// a spreadsheet names them -- a column by letter, a row by number -- in the table of
// `graph-schedule.json`. How it is drawn, and nothing a run does.
//
// The one file that says how a graph runs, read in one glance. What a node is
// -- its kind, heading, text, settings and ports -- is `graph-nodes.json`'s, and a
// graph is put together here from the two. No file system: `folder.ts` reads
// the files, and so can a test or a browser that already has their contents.

import { DATA_TYPES, defaultMetadata, isStruct, parseGraph, type Graph, type GraphEdge, type GraphMetadata } from '../graph.ts';
import { NotAGraph } from '../errors.ts';
import type { Problem } from '../wiring.ts';
import { nodesFrom, sorted, type DefaultPorts } from './nodesFile.ts';
import { parseCell } from '../schedule.ts';
import { folderName } from './names.ts';

export const FLOW_FILE = 'graph-flow.json';

/** A wire, as the flow writes it: `from.port -> to.port`. It is also the edge's id -- the route is not part of it. */
export function wireOf(edge: GraphEdge): string {
  return `${edge.source_node_id}.${edge.source_port_id} -> ${edge.target_node_id}.${edge.target_port_id}`;
}

/** A wire with its route, as a line of the flow: `from.port -> to.port via C2 D1`. */
export function wireLine(edge: GraphEdge): string {
  return edge.via?.length ? `${wireOf(edge)} via ${edge.via.join(' ')}` : wireOf(edge);
}

function edgeOf(wire: unknown, path: string): GraphEdge {
  const [text, route, ...more] = String(wire).split(/\s+via\s+/);
  if (more.length) throw new NotAGraph(`${path}: "${String(wire)}" has more than one "via". Name every cell after one: "via C2 D1".`);
  const via = route === undefined ? [] : route.trim().split(/\s+/);
  if (via.some((cell) => !parseCell(cell))) throw new NotAGraph(`${path}: "${String(wire)}" goes via something that is not a cell. Name cells as a spreadsheet does: C2.`);
  const sides = text.split('->').map((side) => side.trim());
  const end = (side: string | undefined): [string, string] | null => {
    const dot = side ? side.indexOf('.') : -1;
    return side && dot > 0 && dot < side.length - 1 ? [side.slice(0, dot), side.slice(dot + 1)] : null;
  };
  const from = end(sides[0]);
  const to = end(sides[1]);
  if (sides.length !== 2 || !from || !to) {
    throw new NotAGraph(`${path}: "${text}" is not a wire. Write it as "node.port -> node.port".`);
  }
  const edge = { id: '', source_node_id: from[0], source_port_id: from[1], target_node_id: to[0], target_port_id: to[1] };
  return { ...edge, id: wireOf(edge), ...(via.length ? { via } : {}) };
}

/** The graph's settings, with every one still at its default left out: the flow says what is particular. */
function particular(metadata: GraphMetadata): Record<string, unknown> {
  const plain = defaultMetadata() as unknown as Record<string, unknown>;
  const given = metadata as unknown as Record<string, unknown>;
  const { name, description, ...rest } = given;
  const differs = (key: string): boolean => JSON.stringify(given[key]) !== JSON.stringify(plain[key]);
  return {
    name,
    ...(description ? { description } : {}),
    ...sorted(Object.fromEntries(Object.keys(rest).filter(differs).map((key) => [key, rest[key]]))),
  };
}

/** Why *name* cannot end a wire in `graph-flow.json`, or '' when it can. */
function unwritable(name: string): string {
  if (!name.trim()) return 'is empty';
  if (name !== name.trim()) return 'starts or ends with a space';
  if (name.includes('->')) return 'has "->" in it, which is what a wire is written with';
  // Deliberately conservative: the word "via" with a space beside it is refused, though a "." next to it (a node id "x via") would still read back.
  if (/(^|\s)via\s|\svia(\s|$)/.test(name)) return 'has the word "via" in it, which is what the route of a wire is written with';
  return '';
}

/**
 * Ids a project folder could write and not read back the same: said by
 * `check`, and refused by a save before anything is written.
 *
 * A node's id is a key of `graph-nodes.json` and the start of each wire, and names
 * its folder. So it may hold no "." (the wire could not say where
 * the port begins), is not a number (a JSON object lists those first, and the
 * graph would come back in another order), and two ids may not name one
 * folder on a disk that does not tell "Count" from "count".
 */
export function unsavableIds(graph: Graph): Problem[] {
  const problems: Problem[] = [];
  const folders = new Map<string, string>();
  for (const node of graph.nodes) {
    const where = `node "${node.id}"`;
    const why = unwritable(node.id)
      || (node.id.includes('.') ? 'has a "." in it, so a wire could not say where the node ends and its port begins' : '')
      || (/^\d+$/.test(node.id) ? 'is a number, which graph-nodes.json would list before every other node' : '');
    if (why) problems.push({ where, problem: `Its id ${why}.`, fix: 'Rename it, for example with letters, digits and "_".' });
    const folder = folderName(node.id).toLowerCase();
    const other = folders.get(folder);
    if (other !== undefined && other !== node.id) {
      problems.push({ where, problem: `It would share a folder on disk with node "${other}": their ids differ only in case or punctuation.`, fix: 'Rename one of them.' });
    }
    folders.set(folder, node.id);
  }
  for (const edge of graph.edges) {
    for (const portId of new Set([edge.source_port_id, edge.target_port_id])) {
      const why = unwritable(portId);
      if (why) problems.push({ where: `edge "${edge.id}"`, problem: `Its port "${portId}" ${why}, so graph-flow.json could not read the wire back.`, fix: 'Rename the port.' });
    }
  }
  return problems;
}

/**
 * Ports whose type is none of the types: `graph-nodes.json` could not be read back. Said by `check` and refused by a save, but a
 * model's answer is put back to it once for this (`generateGraph`), not refused -- so it is not among `unsavableIds`. A type left
 * out is `any`, as the file reads it.
 */
export function badPortTypes(graph: Graph): Problem[] {
  return graph.nodes.flatMap((node) => [...node.inputs, ...node.outputs]
    .filter((port) => !DATA_TYPES.includes(port.data_type ?? 'any'))
    .map((port) => ({
      where: `node "${node.id}", ${port.kind} "${port.id}"`,
      problem: `Its type "${port.data_type}" is not a type of port.`,
      fix: `Use one of ${DATA_TYPES.join(', ')}.`,
    })));
}

/** What `graph-flow.json` says for *graph*. */
export function flowOf(graph: Graph): Record<string, unknown> {
  const [unsavable] = [...unsavableIds(graph), ...badPortTypes(graph)];
  if (unsavable) throw new NotAGraph(`${unsavable.where}: ${unsavable.problem} ${unsavable.fix}`);
  return {
    ...particular(graph.metadata),
    wires: graph.edges.map(wireLine),
  };
}

/**
 * The graph a flow and a list of nodes describe -- without the writing (code,
 * prompts), which is in files of its own and read in afterwards.
 *
 * *flowPath* and *nodesPath* name the files in a message about what is wrong
 * with them.
 */
export function graphFrom(flow: unknown, list: unknown, flowPath: string, nodesPath: string, defaults: DefaultPorts = () => null): Graph {
  if (!isStruct(flow)) throw new NotAGraph(`${flowPath} is not a flow: expected an object with "name" and "wires".`);
  const { wires = [], ...metadata } = flow;
  if (!Array.isArray(wires)) throw new NotAGraph(`${flowPath}: "wires" must be a list, one "node.port -> node.port" each.`);
  const nodes = nodesFrom(list, nodesPath, defaults);

  try {
    return parseGraph({ metadata, nodes, edges: wires.map((wire) => edgeOf(wire, flowPath)) });
  } catch (error) {
    if (error instanceof NotAGraph) throw error;
    throw new NotAGraph(`${flowPath} is not a graph: ${(error as Error).message}`);
  }
}
