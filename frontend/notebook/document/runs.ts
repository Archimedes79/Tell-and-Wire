// Running windows: the notebook hands the windows, as the graph they are, to the host, and runs a window by a round.
//
// What a round of a window brings back depends on what ran before it (`gui/windows/order.ts`), so whoever runs a window runs
// first the ones before it that are not current, one round each, and stops where one does not come to anything. This is the
// notebook's own runner: it starts rounds by the host's routes and waits for each by asking after it, nothing more.

import { call, wordsOf } from './api';
import { compile, standing, useNotebook, type NodeState, type Outcome, type WindowResult } from './store';
import { NO_CHAT, chatsOf, inBlock, inputValue, outEnd, sentBy, starterOf } from './values';
import { afterEdit, afterRun, runOrder, type Window, type Windows } from '../../../gui/notebook/windows.ts';
import { failedInPart, owns } from '../../../gui/windows/owns.ts';
import { sliderRange } from '../../../gui/widgets/slider/range.ts';
import { withoutWriting } from '../../../graph/authoring/handedOn.ts';
import type { RoundSnapshot } from '../../../backend/deployment/host/api.ts';

/** The session the host holds for the open document: asked for again, from nothing, for each document opened (`epoch`). */
let held: { epoch: number; session: string | null } = { epoch: -1, session: null };
/** The round being waited for, to be stopped. */
let current: string | null = null;
/** The window whose round is started or waited for: where a failure of the host's answer is said. */
let running: string | null = null;
/** Stop was pressed: the windows waiting behind the one that runs are not started, and a round about to begin is ended as it does. */
let stopping = false;

/** How often a round that goes is asked after, in milliseconds. */
const POLL_MS = 250;
const LOG_LIMIT = 30;

const sleep = (ms: number) => new Promise<void>((over) => { setTimeout(over, ms); });

/** What an input holds now: what was set on the page, else what its window says. */
function heldValue(window: Window, blockId: string): unknown {
  const set = useNotebook.getState().values;
  const one = window.inputs.find((input) => inBlock(window, input) === blockId);
  if (one) return inputValue(one, set, blockId);
  if (blockId in set) return set[blockId];
  return chatsOf(window).some((chat) => outEnd(window, chat) === blockId) ? NO_CHAT : undefined;
}

/** Hand the document, as the graph it is, to the host: what a round runs is what is on the page. Answers with the document handed over. */
async function hold(): Promise<Windows | null> {
  const { doc, graph, path, epoch } = useNotebook.getState();
  if (!doc) return null;
  const made = compile(doc, graph);
  const { session } = await call('holdGraph', { graph: withoutWriting(made), path: path || null, session: held.epoch === epoch ? held.session : null });
  held = { epoch, session };
  useNotebook.setState({ graph: made });
  return doc;
}

/** How a round came out, and why it did not come to anything. */
function outcomeOf(round: RoundSnapshot, id: string, ids: readonly string[]): { outcome: Outcome; message: string } {
  if (round.cancelled) return { outcome: 'stopped', message: '' };
  // The other windows' nodes are in the round too, and stand idle: only the window's own count.
  const nodes = (round.result?.node_results ?? []).filter((node) => owns(id, node.node_id, ids));
  const failed = nodes.find((node) => node.status === 'error');
  if (round.error || round.result?.status === 'error' || failed) {
    return { outcome: 'failed', message: round.error || round.result?.error || failed?.error || 'It failed.' };
  }
  // A node with nothing to do: an input left empty is a window that did nothing, and the one after it would only be handed that.
  const idle = nodes.find((node) => node.status === 'skipped' && !node.held);
  if (idle) return { outcome: 'empty', message: idle.messages?.[0] ?? 'Nothing arrived, so there was nothing to do.' };
  // A window that came to something, with a word about it: part of it failed (a file of a folder), or a cell returned another key than
  // its result, and the whole of it was taken.
  const told = failedInPart(id, round.result?.node_results ?? [], ids) || nodes.map((node) => node.messages?.[0]).find((line) => line?.startsWith('It returned '));
  return { outcome: 'done', message: told ?? '' };
}

const nodesOf = (round: RoundSnapshot): Record<string, NodeState> => Object.fromEntries((round.result?.node_results ?? []).map((node) => [node.node_id, {
  status: node.status, message: node.error || node.messages?.[0] || '', inputs: node.inputs, outputs: node.outputs, held: !!node.held, reused: !!node.reused,
}]));

/**
 * One window of *doc*, the document the host holds, as a round: started with what its inputs hold, waited for, and what it made written
 * down. Whether it came to something; null where the window was written differently meanwhile, so that what it made is nobody's.
 */
async function runOne(id: string, doc: Windows | null, epoch: number): Promise<boolean | null> {
  const window = doc?.windows.find((one) => one.id === id);
  if (!doc || !window) return null;
  // A window that reads files, with none chosen, has nothing to do -- not a round whose code runs on nothing and "comes to" an empty answer.
  const reads = window.inputs.filter((one) => one.kind === 'file' || one.kind === 'folder');
  const chosen = reads.filter((one) => String(heldValue(window, inBlock(window, one)) ?? '').trim());
  const nothing = (message: string): false => {
    useNotebook.setState((state) => ({ results: { ...state.results, [id]: { outcome: 'empty', message, shown: {}, nodes: {} } } }));
    return false;
  };
  if (reads.length && !chosen.length) {
    return nothing(`Nothing to do: choose ${reads.length === 1 ? `a ${reads[0].kind === 'folder' ? 'folder' : 'file'} for "${reads[0].name}"` : 'what to read'} first.`);
  }
  // A number outside its range would be cut to it on the way in, and the answer be for another number than the one in the box.
  for (const one of window.inputs.filter((input) => input.kind === 'number')) {
    const given = heldValue(window, inBlock(window, one));
    const { min, max, value } = sliderRange({ min: one.min, max: one.max, value: given });
    if (String(given).trim() === '' || value !== Number(given)) return nothing(`Nothing to do: "${one.name}" takes a number from ${min} to ${max}. Change it, or its range under Ask.`);
  }
  const session = held.session ?? undefined;
  /** What the window is sent of what is on the page. */
  const sending = () => sentBy(window, (blockId) => heldValue(window, blockId));
  const sent = sending();
  const { round_id: roundId } = await call('startRound', { event: id, by: starterOf(window), session, values: sent });
  current = roundId;
  // Stop was pressed while the round was being started: there was no round to end then.
  if (stopping) await call('stopRound', { id: roundId, session }).catch(() => undefined);
  let round: RoundSnapshot;
  for (;;) {
    round = await call('round', { id: roundId, session });
    if (round.done) break;
    await sleep(POLL_MS);
  }
  current = null;
  // What ran is what was on the page when it began. A document opened, or this window (or one it takes from) written differently, while it
  // went: the answer is for something that is no longer there, and is not written down as the page's. What is done to others is no matter.
  const now = useNotebook.getState();
  if (now.epoch !== epoch || !now.doc || !standing(doc, now.doc).has(id)) return null;
  const { outcome, message } = outcomeOf(round, id, doc.windows.map((one) => one.id));
  const view = await call('session', { session });
  if (useNotebook.getState().epoch !== epoch) return null;
  const shown: Record<string, unknown> = {};
  for (const out of window.outputs) shown[outEnd(window, out)] = view.shown[outEnd(window, out)];
  const result: WindowResult = { outcome, message, shown, nodes: nodesOf(round) };
  // A chat holds the conversation: what the host settled into it is what the next message is sent with. A message that was not
  // answered stays in hand, to be sent again.
  const talks = Object.fromEntries(chatsOf(window).flatMap((chat) => (outcome === 'done' && view.gui[outEnd(window, chat)] ? [[outEnd(window, chat), view.gui[outEnd(window, chat)]]] : [])));
  // An input changed while it ran: what it made answers to the input there was, and the window is out of date.
  const changed = JSON.stringify(sending()) !== JSON.stringify(sent);
  const ran = (before: Parameters<typeof afterRun>[1]) => (changed ? afterEdit(afterRun(doc, before, id), id) : afterRun(doc, before, id));
  useNotebook.setState((state) => ({
    values: { ...state.values, ...talks },
    results: { ...state.results, [id]: result },
    log: [{ id: roundId, window: id, title: window.title, at: Date.now(), outcome, round }, ...state.log].slice(0, LOG_LIMIT),
    ...(outcome === 'done' ? { done: ran(state.done) } : {}),
  }));
  return outcome === 'done';
}

/**
 * The windows that were to run after window *failed* and did not, said on them: not run, and why -- they would only have been handed what it
 * did not make. Left unsaid where the document was changed meanwhile: what was to run is not what is there.
 */
function saySkipped(ids: readonly string[], failed: string, epoch: number): void {
  const { doc, epoch: now } = useNotebook.getState();
  if (!doc || now !== epoch || !ids.length) return;
  const title = doc.windows.find((one) => one.id === failed)?.title ?? failed;
  const result = (message: string, outcome: Outcome): WindowResult => ({ outcome, message, shown: {}, nodes: {} });
  useNotebook.setState((state) => ({
    results: {
      ...state.results,
      ...Object.fromEntries(ids.map((id) => [id, stopping ? result('', 'stopped') : result(`Not run: "${title}" did not come to anything.`, 'empty')])),
    },
  }));
}

/** Run window *id*, after the windows before it that are not current. */
export async function runWindow(id: string): Promise<void> {
  stopping = false;
  await runChain(id);
}

/** The chain of windows that running *id* is (`runOrder`), each as a round. Whether Stop was pressed is the caller's to have cleared. */
async function runChain(id: string): Promise<void> {
  const { doc, done, going, epoch } = useNotebook.getState();
  if (!doc || going.length) return;
  const order = runOrder(doc, id, done);
  useNotebook.setState({ going: order, error: '' });
  try {
    for (const [at, one] of order.entries()) {
      running = one;
      // Handed over before each round: what was written meanwhile into a window still to run is what runs.
      const came = stopping ? false : await runOne(one, await hold(), epoch);
      if (came) continue;
      // Where it was written differently meanwhile there is nothing to say: what was to run is not what is there.
      if (came === false) saySkipped(order.slice(at + 1), one, epoch);
      break;
    }
  } catch (error) {
    // The host could not be reached, or turned the round down: said on the window whose round it was, as a round that failed, and the round
    // the host may still hold is ended.
    const failing = running ?? order[0];
    if (current) await call('stopRound', { id: current, session: held.session ?? undefined }).catch(() => undefined);
    if (useNotebook.getState().epoch === epoch) {
      useNotebook.setState((state) => ({ results: { ...state.results, [failing]: { outcome: 'failed', message: wordsOf(error, 'It could not be run.'), shown: {}, nodes: {} } } }));
    }
  } finally {
    current = null;
    running = null;
    useNotebook.setState({ going: [] });
  }
}

/** Run every window that is not current, in the order of the page; one that does not come to anything ends it, and so does Stop. */
export async function runAll(): Promise<void> {
  stopping = false;
  for (const window of useNotebook.getState().doc?.windows ?? []) {
    if (stopping) return;
    const { done, results } = useNotebook.getState();
    // A chat is run by what is said in it, not by the page.
    if (chatsOf(window).length) continue;
    if (done.ran.has(window.id) && !done.changed.has(window.id) && results[window.id]?.outcome === 'done') continue;
    await runChain(window.id);
    if (useNotebook.getState().results[window.id]?.outcome !== 'done') return;
  }
}

/** The windows a change of an input is about to start, by id. */
const toStart = new Map<string, ReturnType<typeof setTimeout>>();

/** Start window *id* because an input of it changed: once the typing has paused, and after what runs now -- a change made meanwhile is not lost. */
export function runOnChange(id: string): void {
  const { epoch } = useNotebook.getState();
  clearTimeout(toStart.get(id));
  toStart.set(id, setTimeout(() => {
    const now = useNotebook.getState();
    if (now.epoch !== epoch) return;
    if (now.going.length) runOnChange(id);
    else void runWindow(id);
  }, 600));
}

/** Stop the window running, and the ones waiting behind it. */
export async function stopRuns(): Promise<void> {
  stopping = true;
  toStart.forEach(clearTimeout);
  if (current) await call('stopRound', { id: current, session: held.session ?? undefined }).catch(() => undefined);
}

/** Forget what the windows made, and what using them left with the host: the notebook is as written again. */
export async function forgetRuns(): Promise<void> {
  const { doc, values } = useNotebook.getState();
  // What was said in a chat goes with the rest.
  const kept = Object.fromEntries(Object.entries(values).filter(([key]) => !doc?.windows.some((window) => chatsOf(window).some((chat) => outEnd(window, chat) === key))));
  useNotebook.setState({ results: {}, values: kept, done: { ran: new Set<string>(), changed: new Set<string>() }, log: [] });
  if (held.session) await call('reset', { session: held.session }).catch(() => undefined);
}
