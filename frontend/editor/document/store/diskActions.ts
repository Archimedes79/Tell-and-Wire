// Taking in what another editor changed in the project folder on disk.

import type { Edge } from 'reactflow';
import type { Graph } from '../graph';
import type { TextChange } from '../../../../backend/editor/host/api.ts';
import { lostWire, guiOf, takeIn, withDiskChanges } from '../model/graphDoc';
import { graphEdge } from '../model/wires';
import { NESTED_GRAPH_FIELD } from '../../../../graph/files/changes.ts';
import { endCoalescing } from './history';
import type { GraphStore } from './graphStore';

/** The store's action that takes code, prompts, the GUI and nested graphs that changed on disk. */
export function diskActions(
  set: (recipe: (state: GraphStore) => void) => void,
  get: () => GraphStore,
): Pick<GraphStore, 'takeDiskChanges'> {
  return {
    takeDiskChanges: (changes) => {
      const wasClean = !get().isDirty();
      const nodeOf = (id: string | null) => (id === null ? undefined : get().rfNodes.find((n) => n.id === id)?.data.graphNode);
      // Said by what changed: a node by its id, the GUI as "gui".
      const named = (some: TextChange[]) => [...new Set(some.map((change) => change.node_id ?? 'gui'))];
      // What is not so here: a change to a node that is here, or to the GUI.
      const differs = changes.filter((change) => {
        // The GUI's own text, gui.json: its blocks. Only at the top: a graph inside a node has none.
        if (change.node_id === null) return !get().subgraphStack.length && JSON.stringify(get().gui) !== JSON.stringify(change.value ?? []);
        const node = nodeOf(change.node_id);
        return !!node && (change.field === NESTED_GRAPH_FIELD
          || JSON.stringify((node.config as unknown as Record<string, unknown>)[change.field]) !== JSON.stringify(change.value));
      });
      // Left on disk, and said: what would replace unsaved work, with no Undo to
      // bring it back -- a text or the GUI edited here since the last save, and,
      // over any unsaved work, a whole graph a node holds, which replaces every
      // node, wire and position in that graph.
      const saved = wasClean ? null : JSON.parse(get().savedSnapshot ?? 'null') as Graph | null;
      const here = wasClean ? null : get().exportGraph();
      const textIn = (graph: Graph, change: TextChange) => JSON.stringify(change.node_id === null ? graph.gui?.blocks
        : (graph.nodes.find((node) => node.id === change.node_id)?.config as unknown as Record<string, unknown> | undefined)?.[change.field]);
      const left = differs.filter((change) => !wasClean
        && (change.field === NESTED_GRAPH_FIELD || (!!saved && textIn(saved, change) !== textIn(here!, change))));
      // What is taken. With nothing, no step: an empty one threw Redo away.
      const taken = differs.filter((change) => !left.includes(change));
      const refused = named(left);
      if (!taken.length) return { taken: [], refused };
      // Not an undo step: it is in every state Undo and Redo go to, so that no
      // Undo brings the old text back to be saved over what the other editor wrote.
      endCoalescing();
      set((state) => {
        for (const change of taken) {
          if (change.node_id === null) state.gui = guiOf(change) as never;
          else takeIn(state.rfNodes.find((n) => n.id === change.node_id)!.data.graphNode, change);
        }
        const touched = new Set(taken.flatMap((change) => change.node_id ?? []));
        const nodes = state.rfNodes.map((n) => n.data.graphNode);
        state.rfEdges = state.rfEdges.filter((edge: Edge) => !lostWire(nodes, graphEdge(edge), touched));
        state.past = state.past.map((snapshot) => withDiskChanges(snapshot, taken));
        state.future = state.future.map((snapshot) => withDiskChanges(snapshot, taken));
        // What is on disk is saved: with unsaved work here, the saved state has it too, so only that work is unsaved.
        if (!wasClean && state.savedSnapshot !== null) state.savedSnapshot = withDiskChanges(state.savedSnapshot, taken);
      });
      if (wasClean) get().markSaved();
      return { taken: named(taken), refused };
    },
  };
}
