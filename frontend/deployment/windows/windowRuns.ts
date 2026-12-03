// Running a window: the ones before it first, each as a round of its own.
//
// What the host does with a window's round is in `gui/windows/order.ts`: it runs the window and
// what it takes from others only as those last were left. So a page of windows starts
// a round for each window that is not current, in order, and waits for each to end before the next
// begins. Which ran with what is kept here, on the page; a reloaded page asks the host again, and the
// host does not ask the model again for what has not changed (it reuses it).

import { create } from 'zustand';
import type { RoundSnapshot } from '../gui/kit/api/client';
import { useSession } from '../gui/kit/api/session';
import { failedInPart, owns } from '../../../gui/windows/owns.ts';
import { BLOCKS } from '../gui/surface/blocks';
import { planFor, recorded, type PageWindow, type RunOf } from './windowsInUse';

/** A window whose last round came to nothing: why, in the words a person can read. */
export interface Problem {
  state: 'failed' | 'empty';
  message: string;
}

interface WindowRuns {
  /** What each window was last run with. */
  runs: Record<string, RunOf>;
  /** The windows whose last round failed or had nothing to do, by id; cleared when the window is run again. */
  problems: Record<string, Problem>;
  /** The windows whose last round went through only in part, by id: what failed of it. Cleared likewise. */
  partly: Record<string, string>;
  /** The windows being run now, in order; none while nothing goes. */
  going: string[];
}

export const useWindowRuns = create<WindowRuns>(() => ({ runs: {}, problems: {}, partly: {}, going: [] }));

/** Another session, or one started over (its count of rounds fell): nothing of what ran is current. */
let heldSession: string | null = null;
let heldRounds = 0;
useSession.subscribe((state) => {
  const view = state.view;
  if (!view) return;
  if (heldSession !== null && (view.session !== heldSession || view.rounds < heldRounds)) forgetRuns();
  heldSession = view.session;
  heldRounds = view.rounds;
});

/** The page is another document, or was started over: nothing of what ran is current. */
export function forgetRuns(): void {
  useWindowRuns.setState({ runs: {}, problems: {}, partly: {}, going: [] });
}

/** How long a start may take to show as a round before it is taken for one that did not start (a question is waiting, say). */
const STARTS_WITHIN_MS = 15_000;

/**
 * The round a start began, over: the first round that is not *previous*, and then the end of it.
 * Null when none began in time.
 */
function roundOver(previous: string | null): Promise<RoundSnapshot | null> {
  return new Promise((over) => {
    let began = false;
    let stop = () => {};
    const timer = setTimeout(() => { if (!began) { stop(); over(null); } }, STARTS_WITHIN_MS);
    const look = (round: RoundSnapshot | null): void => {
      if (!round || round.round_id === previous) return;
      began = true;
      if (!round.done) return;
      clearTimeout(timer);
      stop();
      over(round);
    };
    stop = useSession.subscribe((state) => look(state.round));
    look(useSession.getState().round);
  });
}

/**
 * Whether a round of window *id* ended well: it ran to its end, no node of the window failed (one that did in part, on some file of a
 * folder, went through, and is told: `failedInPart`), and none had nothing
 * to do -- an input left empty is a window that did nothing, and the window after it would only be handed that. The nodes of the
 * other windows are in the round too, standing idle, and are not its business: a node is the window's by its id (`<window>_...`).
 */
export const succeeded = (round: RoundSnapshot, id: string, ids: readonly string[] = [id]): boolean => !round.cancelled && !round.error && (round.result?.status === 'success' || round.result?.status === 'partial')
  && !round.result.node_results.some((one) => (one.status === 'error' || (one.status === 'skipped' && !one.held)) && owns(id, one.node_id, ids));

/**
 * Why a round of window *id* did not end well, or null when it did or was stopped (a stop is the person's, and needs no word). A node of
 * the window that failed says so in its own words; a node with nothing to do, that nothing came to it.
 */
export function problemOf(round: RoundSnapshot, id: string, ids: readonly string[] = [id]): Problem | null {
  if (round.cancelled) return null;
  const own = (round.result?.node_results ?? []).filter((one) => owns(id, one.node_id, ids));
  const failed = own.find((one) => one.status === 'error');
  if (failed || round.error || round.result?.status === 'error') return { state: 'failed', message: failed?.error || round.error || round.result?.error || 'It failed.' };
  const idle = own.find((one) => one.status === 'skipped' && !one.held);
  if (idle) return { state: 'empty', message: idle.messages?.[0] ?? 'Nothing arrived, so there was nothing to do.' };
  return null;
}

/**
 * Run window *id* and, before it, every window it needs that is not current.
 *
 * *run* starts a round at a start point, by a block (`useRound().run`); it returns once the round
 * is started, or turned down, or waiting for an answer (*asking* says so, and the chain stops there: the
 * person answers and presses again). Resolves with the windows that were run to their end; a window
 * whose round failed or was stopped ends the chain and is not counted.
 */
export async function runWindows(args: {
  windows: readonly PageWindow[];
  id: string;
  held: (blockId: string) => unknown;
  run: (event: string, by: string) => Promise<void>;
  asking?: () => boolean;
}): Promise<string[]> {
  const { windows, id, held, run, asking } = args;
  if (useWindowRuns.getState().going.length) return [];
  const plan = planFor(windows, useWindowRuns.getState().runs, held, id);
  useWindowRuns.setState({ going: plan });
  const done: string[] = [];
  try {
    for (const one of plan) {
      const window = windows.find((candidate) => candidate.id === one);
      if (!window?.starter) break;
      // A window that reads files, with none chosen, has nothing to do -- not a round whose code runs on nothing and ends in an empty "Done".
      const reads = window.blocks.filter((block) => BLOCKS[block.kind]?.choosesPath && window.inputs.includes(block.id));
      if (reads.length && reads.every((block) => !String(held(block.id) ?? '').trim())) {
        const what = reads.length === 1 ? `a ${BLOCKS[reads[0].kind]!.choosesPath!(reads[0])} for "${reads[0].label || reads[0].id}"` : 'what to read';
        useWindowRuns.setState((state) => ({ problems: { ...state.problems, [window.id]: { state: 'empty', message: `Nothing to do: choose ${what} first.` } } }));
        break;
      }
      const before = useSession.getState().round?.round_id ?? null;
      // What its blocks held when it was started: a change made while it runs is for the next round.
      const used = Object.fromEntries(window.inputs.map((blockId) => [blockId, held(blockId)]));
      const others = <T>(of: Record<string, T>): Record<string, T> => Object.fromEntries(Object.entries(of).filter(([key]) => key !== window.id));
      useWindowRuns.setState((state) => ({ problems: others(state.problems), partly: others(state.partly) }));
      await run(window.id, window.starter);
      // A question the round waits on is set in the next tick of the page, not before this resumes.
      await new Promise((tick) => setTimeout(tick, 0));
      if (asking?.()) break;
      const ended = await roundOver(before);
      const ids = windows.map((candidate) => candidate.id);
      if (!ended || !succeeded(ended, window.id, ids)) {
        const problem = ended ? problemOf(ended, window.id, ids) : null;
        if (problem) useWindowRuns.setState((state) => ({ problems: { ...state.problems, [window.id]: problem } }));
        break;
      }
      const failed = failedInPart(window.id, ended.result!.node_results, ids);
      useWindowRuns.setState((state) => ({ runs: recorded(state.runs, window, (blockId) => used[blockId]), ...(failed ? { partly: { ...state.partly, [window.id]: failed } } : {}) }));
      done.push(window.id);
      useWindowRuns.setState({ going: plan.slice(done.length) });
    }
  } finally {
    useWindowRuns.setState({ going: [] });
  }
  return done;
}
