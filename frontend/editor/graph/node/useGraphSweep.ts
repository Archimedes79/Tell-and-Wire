// The toolbar's Generate: every node of the graph written, front to back.
//
// `graphSweep.ts` decides the order and the rules; this assembles one node's
// writing the way the node's view does -- the same request (`generateRequest`),
// the same answer written in (`writtenInto`), what is missing first
// (`writesFor`) -- and writes what comes back into the store, file by file.
// What the graph says is not asked of a model, as in the node's view: an output
// into a memory is pulled, and an input is, by a run of what feeds it -- where
// no model is among that, which a sweep would ask once more for every node after it.

import { useCallback, useRef, useState } from 'react';
import type { GraphEdge, GraphNode } from '../../document/graph';
import { placeOf, useGraphStore } from '../../document/store/graphStore';
import { graphEdge } from '../../document/model/wires';
import { columnsOf } from '../../../../graph/schedule.ts';
import { generationGuard, isWritten, bodyOf, writesFor, type Write } from '../writing/generation';
import { isWriting, writingSaid } from '../writing/useGenerate';
import { missingExamples, sweep, type SweepUnit } from '../writing/graphSweep';
import { nodePanel } from './nodePanel';
import { ANOTHER_GRAPH, writeFile } from './writeFile';
import { messageOf } from '../../../../graph/errors.ts';

interface SweepState {
  run: () => Promise<void>;
  stop: () => void;
  busy: boolean;
  message: string;
  /** What it said has been read: it goes. */
  dismiss: () => void;
}

/**
 * What a sweep writes of *node*: what one press of its body's ✨ writes
 * (`writesFor`) -- its input definition where it takes something in, its
 * output definition, its body -- less what it holds already: never what
 * somebody wrote.
 */
export function missingOf(node: GraphNode): Write[] {
  if (!bodyOf(node)) return [];
  return writesFor(node, 'body').filter((write) => !isWritten(node, write));
}

/**
 * Write every node of the open graph that is missing something, front to back,
 * saying how it goes through *say*. Written into the graph that was open when
 * it started, and only while it still is: node ids repeat from graph to graph,
 * and a body that came back for one graph's node is not the next graph's.
 */
export async function sweepGraph({ say, stopped }: { say: (message: string) => void; stopped: () => boolean }): Promise<void> {
  // Read through `getState` rather than a subscription: the sweep writes into
  // the store as it goes, and every node after the first wants what the one
  // before it just wrote.
  const live = () => useGraphStore.getState();
  // As the node it writes: a look into a subgraph and back leaves the graph the one it was (`placeOf`).
  const started = placeOf(live());
  const stillOpen = () => placeOf(live()) === started;
  const nodesOf = () => live().rfNodes.map((item) => item.data.graphNode);
  const dslEdges = (): GraphEdge[] => live().rfEdges.map(graphEdge);

  const missing = missingExamples(nodesOf(), dslEdges(), live().gui);
  if (missing.length) {
    say(`❌ ${missing.map((n) => n.label || n.id).join(', ')}: give it a file or folder to read by default. `
      + 'Without one, the first node is written against nothing and every node after it inherits the guess.');
    return;
  }

  const unitFor = (node: GraphNode): SweepUnit | undefined => {
    const current = nodesOf().find((item) => item.id === node.id) ?? node;
    const writes = missingOf(current);
    if (!writes.length) return undefined;
    const panel = nodePanel(node.id);
    return {
      guard: () => generationGuard(current),
      write: async () => {
        for (const write of writes) {
          if (!stillOpen()) throw new Error(ANOTHER_GRAPH);
          if (isWriting(node.id)) throw new Error('it is being written in its own view: wait for that, or stop it');
          if (!(await writeFile(node.id, panel, write, {}, true))) {
            if (!panel.node()) throw new Error(ANOTHER_GRAPH);
            // Written or not, said where it was: the node's own words.
            throw new Error(writingSaid(node.id).replace(/^(❌|⚠️)\s*/u, ''));
          }
        }
      },
    };
  };

  const written: string[] = [];
  const held: string[] = [];
  try {
    for await (const step of sweep(nodesOf(), dslEdges(), { unitFor, stopped: () => stopped() || !stillOpen(), columns: columnsOf(live().table) })) {
      if (step.status === 'failed') {
        say(`⚠️ Stopped at ${step.label}: ${step.message}`);
        return;
      }
      if (step.status === 'generated') {
        written.push(step.label);
        say(`Generating… ${step.label} written`);
      }
      if (step.status === 'blocked') held.push(`${step.label} (${step.message})`);
    }
    if (!stillOpen()) {
      say(`⚠️ Stopped: ${ANOTHER_GRAPH}`);
      return;
    }
    const rest = held.length ? ` ${held.length} left alone: ${held.join(', ')}` : '';
    // Which nodes, by their names: "1 written" says neither what nor where to look.
    const shown = written.length > 4 ? `${written.slice(0, 4).join(', ')} and ${written.length - 4} more` : written.join(', ');
    say(written.length ? `✅ Wrote the files of ${written.length} node${written.length === 1 ? '' : 's'}: ${shown}.${rest}` : `Nothing to generate.${rest}`);
  } catch (error) {
    say(`⚠️ ${messageOf(error)}`);
  }
}

export function useGraphSweep(): SweepState {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const stopping = useRef(false);

  const run = useCallback(async () => {
    stopping.current = false;
    setBusy(true);
    try {
      await sweepGraph({ say: setMessage, stopped: () => stopping.current });
    } finally {
      setBusy(false);
    }
  }, []);

  const stop = useCallback(() => { stopping.current = true; }, []);
  const dismiss = useCallback(() => setMessage(''), []);

  return { run, stop, busy, message, dismiss };
}
