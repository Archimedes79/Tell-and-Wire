import { useCallback } from 'react';
import { create } from 'zustand';
import { errorText } from '../../../deployment/gui/kit/api/errorText';
import { ApiError, watchGeneration, type AICall } from '../../api/client';
import { placeOf, useGraphStore, type GraphStore } from '../../document/store/graphStore';
import { awaitedIds } from '../../document/store/nodeEdits';
import { say as notice } from '../../document/store/noticeBoard';

/** Said when ✨ was stopped: what it wrote before stays, what was on its way does not come. */
const STOPPED = '⏹ Stopped: what was still on its way is not written.';

interface GenerateOptions<T> {
  /**
   * Return why generation cannot start yet (e.g. "Please add a prompt first."),
   * or nothing to proceed.
   */
  guard?: () => string | undefined;
  /**
   * The API call. It is handed an id it can pass on as `progress_id`, which is
   * what lets the transcript be read while it is still being written.
   */
  run: (progressId?: string) => Promise<T>;
  /** Write the result into the node; throws when it cannot. */
  apply: (result: T) => void;
  pending?: string;
  /**
   * What to say when it worked. A function when the result itself decides --
   * generated code that was verified against real data has more to report than
   * "done".
   */
  success: string | ((result: T) => string);
  failure?: string;
  /** Told the calls of a generation that failed, which are worth keeping as much as those of one that worked. */
  failed?: (calls: AICall[]) => void;
}

/** What one node's ✨ is doing, and what it last said and sent. */
interface Writing {
  busy: boolean;
  message: string;
  /** What the last generation actually sent and got back. */
  transcript: AICall[];
  /** The same thing while it is still happening, so the wait is not a blank box. */
  live: AICall[];
}

const IDLE: Writing = { busy: false, message: '', transcript: [], live: [] };

/**
 * Where each node's ✨ stands, outside the panel: closing the panel -- or
 * opening another node's -- does not stop a generation, and the node's card
 * says it is still writing (`useIsWriting`). A panel opened again finds what
 * was said. Kept by where the node is (`placeOf`) and its id: ids repeat from
 * graph to graph.
 */
const useWriting = create<Record<string, Writing>>(() => ({}));
/** How the generation in flight, per node, is stopped. */
const inFlight = new Map<string, AbortController>();

const keyOf = (s: GraphStore, nodeId: string): string => `${placeOf(s)}:${nodeId}`;

const say = (key: string, change: Partial<Writing>): void =>
  useWriting.setState((all) => ({ [key]: { ...(all[key] ?? IDLE), ...change } }));

/** Whether ✨ is writing for node *nodeId* of the open graph. */
export function useIsWriting(nodeId: string): boolean {
  const key = useGraphStore((s) => keyOf(s, nodeId));
  return useWriting((s) => s[key]?.busy ?? false);
}

/** Whether node *nodeId* is being written now, in its view or by a sweep: one writer at a time. */
export const isWriting = (nodeId: string): boolean =>
  useWriting.getState()[keyOf(useGraphStore.getState(), nodeId)]?.busy === true;

/** What the writing of node *nodeId* last said. */
export const writingSaid = (nodeId: string): string =>
  useWriting.getState()[keyOf(useGraphStore.getState(), nodeId)]?.message ?? '';

/**
 * Generate for node *nodeId* and write what comes back: the one state machine
 * of every ✨, the node view's and the sweep's. Resolves to whether it was
 * written; to false at once when the node is being written already.
 *
 * What comes back is written in at once, as one undo step: Undo is how it is
 * taken back. The exchange that produced it stays on screen either way
 * (`GenerationTranscript`).
 */
export async function runGenerate<T>(nodeId: string, options: GenerateOptions<T>): Promise<boolean> {
  const started = useGraphStore.getState();
  const place = placeOf(started);
  const key = keyOf(started, nodeId);
  if (useWriting.getState()[key]?.busy) return false;
  const blocked = options.guard?.();
  if (blocked) {
    say(key, { message: `❌ ${blocked}` });
    return false;
  }
  const label = started.rfNodes.find((node) => node.id === nodeId)?.data.graphNode.label ?? nodeId;
  const stopping = new AbortController();
  inFlight.set(key, stopping);
  // Deleted while it is written, the node leaves its id to no other: what comes back is not that one's.
  awaitedIds.set(key, nodeId);
  // What has gone out so far, while it runs: a wrong answer can then be
  // understood rather than only re-rolled. The last run's exchange is not
  // this one's: a pull, which asks nothing, would show it as its own.
  say(key, { busy: true, message: options.pending ?? 'Generating…', live: [], transcript: [] });
  try {
    const result = await watchGeneration(options.run, (live) => say(key, { live }), stopping.signal);
    // Kept whether or not it worked out: a transcript is opened when
    // something went wrong, so the failing case is the one that needs it.
    const calls = (result as { calls?: AICall[] })?.calls;
    if (calls) say(key, { transcript: calls });
    options.apply(result);
    say(key, { message: typeof options.success === 'function' ? options.success(result) : options.success });
    return true;
  } catch (error) {
    if (stopping.signal.aborted) {
      say(key, { message: STOPPED });
      return false;
    }
    const calls = error instanceof ApiError ? error.body.calls as AICall[] | undefined : undefined;
    if (calls) say(key, { transcript: calls });
    if (calls?.length) options.failed?.(calls);
    const message = `❌ ${errorText(error, options.failure ?? 'Generation failed')}`;
    say(key, { message });
    // That is read in the node's view. With the view closed by now, or the canvas elsewhere, it is said where it is seen too.
    const now = useGraphStore.getState();
    const closed = started.editingNodeId === nodeId && now.editingNodeId !== nodeId;
    if (closed || placeOf(now) !== place) notice(`writing:${key}`, `❌ “${label}”: ${message.slice(2)}`);
    return false;
  } finally {
    inFlight.delete(key);
    awaitedIds.delete(key);
    say(key, { busy: false, live: [] });
  }
}

/** What node *nodeId*'s ✨ is doing, for a view that draws it; `stop` stops waiting. */
export function useGenerate(nodeId: string) {
  const key = useGraphStore((s) => keyOf(s, nodeId));
  const now = useWriting((s) => s[key]) ?? IDLE;

  /**
   * Stop waiting for the generation in flight, as the bar's Stop does a change
   * of the graph: nothing more is waited for, and what it still brings back is
   * dropped -- the request goes on at the server. A call that hung held every
   * ✨ and ▶ Try of the node with it.
   */
  const stop = useCallback(() => inFlight.get(key)?.abort(), [key]);

  return { ...now, stop };
}
