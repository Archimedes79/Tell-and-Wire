// What the notebook knows of a graph beside its windows: whether the graph is what they make.
//
// The windows are read from the graph and the gui (`gui/notebook/fromGraph.ts`), and what they make is written as every graph is
// (`backend/authoring`); the notebook keeps no file of its own.
//
// What a graph is, as far as the notebook is concerned, is `signatureOf` below: the nodes with their words and ports, the wires, the schedule
// and the gui's blocks -- the same reading tells a graph that is what its windows make from one that is not.

import { createHash } from 'node:crypto';
import type { Graph } from '../../graph/graph.ts';
import { scheme } from '../../gui/scheme.ts';

/** A value as JSON with every object's keys in one order: two that say the same compare equal. */
const canonical = (value: unknown): string => JSON.stringify(value, (_key, item: unknown) => (
  item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
    : item));

/**
 * What the windows made, as a short fingerprint: the nodes with their words and ports, the wires, the
 * schedule, the gui's blocks, the graph's name and scheme -- and not where a card stands, nor what a
 * model wrote for a cell (its prompt, its code), which is the cell's own and changes without the windows.
 */
export function signatureOf(graph: Graph): string {
  const made = {
    metadata: { name: graph.metadata.name, description: graph.metadata.description, gui_scheme: scheme(graph.metadata.gui_scheme).id },
    nodes: graph.nodes.map((node) => ({
      id: node.id, type: node.node_type, label: node.label, description: node.description, inputs: node.inputs, outputs: node.outputs,
      config: { batch_mode: node.config.batch_mode, batch_concurrency: node.config.batch_concurrency },
    })),
    edges: graph.edges.map((edge) => edge.id).sort(),
    schedule: graph.schedule ?? null,
    blocks: graph.gui?.blocks ?? [],
  };
  return createHash('sha256').update(canonical(made)).digest('hex').slice(0, 16);
}
