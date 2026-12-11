// The toolbar's Generate: every node of the graph written, front to back.
//
// `graphSweep.ts` decides the order and the rules; this assembles one node's
// writing the way the node's view does -- the same request (`generateRequest`),
// the same answer written in (`writtenInto`), what is missing first
// (`writesFor`) -- and writes what comes back into the store, file by file.
// What the graph says is not asked of a model, as in the node's view: an output
// into a memory is pulled, and an input is, by a run of what feeds it -- where
// no model is among that, which a sweep would ask once more for every node after it.

import { useCallback, useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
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
export async function sweepGraph({ say, stopped }: { say: (message: string) => void; stopped: () => boolean }): Promise<'waiting' | void> {
  // Read through `getState` rather than a subscription: the sweep writes into
  // the store as it goes, and every node after the first wants what the one
  // before it just wrote.
  const live = () => useGraphStore.getState();
  // As the node it writes: a look into a subgraph and back leaves the graph the one it was (`placeOf`).
  const started = placeOf(live());
  const stillOpen = () => placeOf(live()) === started;
  const nodesOf = () => live().rfNodes.map((item) => item.data.graphNode);
  const dslEdges = (): GraphEdge[] => live().rfEdges.map(graphEdge);

  // Asked for only where there is something to write: a finished tool with an empty picker has nothing to wait for.
  const missing = nodesOf().some((node) => missingOf(node).length) ? missingExamples(nodesOf(), dslEdges(), live().gui) : [];
  if (missing.length) {
    // A step to take, not a failure: this is the first thing said to someone whose tool was just built from a sentence.
    // A block's path is chosen on the GUI tab, a start point's in its own settings.
    const where = missing.every((one) => 'node_type' in one) ? "in the start point's settings" : "on the GUI tab, in the block's Folder or File field";
    say(`⚠ Next: choose an example for ${missing.map((n) => `"${n.label || n.id}"`).join(', ')} -- ${where}. `
      + 'The nodes are then written against it, by themselves, once you have left the field; without one they would be written against a guess.');
    return 'waiting';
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
  let halted = false;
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
      if (step.status === 'stopped') halted = true;
    }
    if (!stillOpen()) {
      say(`⚠️ Stopped: ${ANOTHER_GRAPH}`);
      return;
    }
    const rest = held.length ? ` ${held.length} left alone: ${held.join(', ')}` : '';
    // Which nodes, by their names: "1 written" says neither what nor where to look.
    const shown = written.length > 4 ? `${written.slice(0, 4).join(', ')} and ${written.length - 4} more` : written.join(', ');
    if (halted) {
      say(`⏹ Stopped${written.length ? ` after ${shown}` : ''}: the rest is not written.${rest}`);
      return;
    }
    say(written.length ? `✅ Wrote the files of ${written.length} node${written.length === 1 ? '' : 's'}: ${shown}.${rest}` : `Nothing to generate.${rest}`);
  } catch (error) {
    say(`⚠️ ${messageOf(error)}`);
  }
}

/**
 * Generate all, asked for by something other than the button: a tool just built from a sentence is its spec, and its files are
 * written next, in order, without a second press. The toolbar's hook hears it and shows how it goes, as it does for the button.
 */
const asked = create<{ count: number }>(() => ({ count: 0 }));

/** How long an example chosen must stand unchanged before a sweep that waited for it goes on (ms). */
const SETTLED = 1500;

/** Whether a field is being typed into: a path half typed -- a folder above the one meant is a folder too -- is not one chosen. */
const typing = (): boolean => document.activeElement instanceof HTMLInputElement || document.activeElement instanceof HTMLTextAreaElement;

/** The ids of the nodes of the open graph that have something still to be written. */
const unwritten = (): string => useGraphStore.getState().rfNodes.filter((item) => missingOf(item.data.graphNode).length).map((item) => item.id).sort().join(' ');
export const requestSweep = (): void => asked.setState((state) => ({ count: state.count + 1 }));

export function useGraphSweep(): SweepState {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const stopping = useRef(false);

  // The document a sweep stopped in for want of an example, and what it had still to write: once the example is there, the
  // sweep goes on without a second press. Anything else that changes what is to be written ends the wait: a sweep that
  // started by itself long after, for a node added since, would ask a model nobody had asked for.
  const [waiting, setWaiting] = useState<{ opened: number; nodes: string } | null>(null);

  const run = useCallback(async () => {
    stopping.current = false;
    setBusy(true);
    setWaiting(null);
    setMessage('Generating…');
    try {
      const outcome = await sweepGraph({ say: setMessage, stopped: () => stopping.current });
      if (outcome === 'waiting') setWaiting({ opened: useGraphStore.getState().opened, nodes: unwritten() });
    } finally {
      setBusy(false);
    }
  }, []);

  const opened = useGraphStore((s) => s.opened);
  const gui = useGraphStore((s) => s.gui);
  const rfNodes = useGraphStore((s) => s.rfNodes);
  useEffect(() => {
    if (!waiting || busy) return undefined;
    if (opened !== waiting.opened) {
      setWaiting(null);
      return undefined;
    }
    // Inside a node's graph the canvas shows other nodes: the wait goes on until the canvas is back out.
    if (useGraphStore.getState().subgraphStack.length) return undefined;
    if (unwritten() !== waiting.nodes) {
      setWaiting(null);
      setMessage('');
      return undefined;
    }
    const nodes = rfNodes.map((item) => item.data.graphNode);
    if (missingExamples(nodes, useGraphStore.getState().rfEdges.map(graphEdge), gui).length) return undefined;
    let timer: ReturnType<typeof setTimeout>;
    const whenLeft = () => { timer = setTimeout(() => { if (typing()) whenLeft(); else void run(); }, SETTLED); };
    whenLeft();
    return () => clearTimeout(timer);
  }, [waiting, busy, opened, gui, rfNodes, run]);

  // Only what is asked after this one is on screen: a request made before it, for a graph long gone, is not run.
  const seen = useRef(asked.getState().count);
  const count = asked((state) => state.count);
  useEffect(() => {
    if (count === seen.current) return;
    seen.current = count;
    void run();
  }, [count, run]);

  const stop = useCallback(() => { stopping.current = true; }, []);
  const dismiss = useCallback(() => setMessage(''), []);

  return { run, stop, busy, message, dismiss };
}
