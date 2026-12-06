// The rounds of one session: one at a time, watched while they go, stopped when asked.
//
// Two runs at once would both read the graph as it was, both settle what they
// remember, and leave the GUI whichever finished last -- and with outputs that
// stand between rounds (`latch.ts`), a round would read what another is
// halfway through replacing. So the rounds of a session queue, in the order they were
// asked for, whoever asked: the GUI, the clock, a script.
//
// A round is started, reports as it goes, and is watched -- told to whoever
// listens, or looked at by polling; Stop aborts it. That is a small state machine with one owner, so it is one class:
// the session hands it the work and asks it for snapshots, and nothing outside
// knows what a round's record holds.
//
// A round that is waiting can still be stopped, and then it ends at once
// rather than when the one ahead of it does. A shutdown counts on that: it
// stops the clock's round queued behind a GUI's before it stops the GUI's.

import type { ExecutionResult } from '../../../graph/graph.ts';
import type { CoreEvent } from '../runtime/protocol.ts';
import type { RoundSnapshot, RoundStart } from './api.ts';
import { messageOf } from '../../../graph/errors.ts';

/** How long a finished round can still be looked at. A long session must not accumulate them. */
const KEEP_MS = 300_000;
/** And how many: a tool whose clock ticks every second would else hold three hundred results, large ones perhaps. */
const KEEP_COUNT = 100;

/** What the work of a round is handed: where it says how far it is, and the signal Stop pulls. */
export interface RoundWork {
  /** The round's own id. */
  readonly id: string;
  report(event: CoreEvent): void;
  signal: AbortSignal;
}

class Round {
  readonly id: string;
  /** How many nodes it runs: a guess until the core says (`plan`). */
  total: number;
  readonly started: RoundStart | null;
  completed = 0;
  currentLabel = 'Waiting for the round before it';
  /** The nodes started and not done, in the order they started. */
  running: string[] = [];
  /** How each node that is done went. */
  finished: Record<string, string> = {};
  itemDone = 0;
  itemTotal = 0;
  lastActivity: number | null = null;
  result: ExecutionResult | null = null;
  error: string | null = null;
  cancelled = false;
  finishedAt: number | null = null;
  /** What Stop pulls: the executor ends the call in flight and starts nothing more. */
  readonly stop = new AbortController();
  /** Settles when the round has ended, however it ended: what a shutdown waits on. */
  ended: Promise<void> = Promise.resolve();

  constructor(id: string, total: number, started: RoundStart | null) {
    this.id = id;
    this.total = total;
    this.started = started;
  }

  report(event: CoreEvent, labelOf: (nodeId: string) => string): void {
    if (event.type === 'plan') {
      this.total = event.total;
      return;
    }
    this.lastActivity = Date.now();
    if (event.type === 'node_start') {
      this.running = [...this.running.filter((id) => id !== event.node_id), event.node_id];
      delete this.finished[event.node_id];
      this.currentLabel = labelOf(event.node_id);
      this.itemDone = 0;
      this.itemTotal = 0;
    }
    if (event.type === 'node_done') {
      this.completed += 1;
      this.running = this.running.filter((id) => id !== event.node_id);
      this.finished[event.node_id] = event.status;
    }
    if (event.type === 'batch') {
      this.itemDone = event.done;
      this.itemTotal = event.total;
    }
  }

  /** Stop the round. One that has ended is left as it ended: it is not marked cancelled, and was not stopped. */
  halt(): boolean {
    if (this.finishedAt !== null) return false;
    this.cancelled = true;
    this.stop.abort();
    return true;
  }

  snapshot(): Omit<RoundSnapshot, 'outputs'> {
    return {
      round_id: this.id,
      started: this.started,
      done: this.finishedAt !== null,
      cancelled: this.cancelled,
      completed: this.completed,
      total: this.total,
      current_label: this.currentLabel,
      // Nothing works once it has ended, whatever it was cut off in.
      running: this.finishedAt === null ? this.running : [],
      finished: this.finishedAt === null ? this.finished : {},
      item_done: this.itemDone,
      item_total: this.itemTotal,
      idle_seconds: this.lastActivity === null ? null : (Date.now() - this.lastActivity) / 1000,
      error: this.error,
      result: this.result,
    };
  }
}

/**
 * Told when a round changed: *moment* when it was asked for, began or ended --
 * a change a watcher must see -- and not when it only went a step further.
 */
type RoundChanged = (id: string, moment: boolean) => void;

export class Rounds {
  /** Settles once every round asked for so far has ended: what the next one waits for. */
  private ahead: Promise<void> = Promise.resolve();
  private readonly kept = new Map<string, Round>();
  private readonly changed: RoundChanged;

  constructor(changed: RoundChanged = () => {}) {
    this.changed = changed;
  }

  /**
   * Queue *work* as a round, and hand back its id at once -- and *outcome*,
   * what it produced once it has run, or why it could not run at all.
   *
   * `total` is how many nodes the round will touch -- all of them, or the
   * slice an event starts -- so the progress line reads "2 of 2", not "2 of 9
   * and done"; *labelOf* names a node on that line. *signal*, when given,
   * stops this round as Stop does: the clock's, which a shutdown pulls.
   * *started* is what began it, which every snapshot of it says -- none, for a
   * round of the whole graph.
   */
  start(
    total: number,
    labelOf: (nodeId: string) => string,
    work: (round: RoundWork) => Promise<ExecutionResult>,
    signal?: AbortSignal,
    started: RoundStart | null = null,
  ): { id: string; outcome: Promise<ExecutionResult> } {
    const id = `round-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const round = new Round(id, total, started);
    this.kept.set(id, round);
    const halt = (): void => { round.halt(); };
    if (signal?.aborted) halt();
    signal?.addEventListener('abort', halt, { once: true });

    const before = this.ahead;
    const outcome = waited(before, round.stop.signal).then(() => {
      round.currentLabel = '';
      this.changed(id, true);
      return work({
        id,
        report: (event) => {
          round.report(event, labelOf);
          // A node beginning or ending is a moment: the canvas shows which ones work, and a start that was dropped for coming close
          // after the last report would show a node as waiting for as long as it works. How far a batch has got is only progress.
          this.changed(id, event.type === 'node_start' || event.type === 'node_done');
        },
        signal: round.stop.signal,
      });
    });
    // The next in line waits for this one to end, however it ends -- and for
    // the ones ahead of it, which a round stopped while it waited did not end.
    this.ahead = before.then(() => outcome).then(() => {}, () => {});
    round.ended = outcome
      .then((result) => { round.result = result; }, (error: unknown) => { round.error = messageOf(error); })
      .finally(() => {
        round.finishedAt = Date.now();
        signal?.removeEventListener('abort', halt);
        this.forgetOld();
        this.changed(id, true);
      });
    this.changed(id, true);
    return { id, outcome };
  }

  /** Run *work* once every round asked for before it has ended, and before any asked for after: a reset. */
  exclusive<T>(work: () => Promise<T>): Promise<T> {
    const done = this.ahead.then(work);
    this.ahead = done.then(() => {}, () => {});
    return done;
  }

  /** A round as a watcher sees it: what it handed back by name is its owner's to add (`Session.snapshot`). */
  snapshot(id: string): Omit<RoundSnapshot, 'outputs'> | null {
    return this.kept.get(id)?.snapshot() ?? null;
  }

  /** The round that has gone longest without ending -- the one running, where others wait behind it -- or null when none is going. */
  oldestGoing(): string | null {
    for (const [id, round] of this.kept) if (round.finishedAt === null) return id;
    return null;
  }

  /** Stop a round: the round is told, not just whoever was watching it. */
  stop(id: string): boolean {
    const round = this.kept.get(id);
    return round ? round.halt() : false;
  }

  /**
   * Stop every round still going or waiting, and wait until each has wound down.
   *
   * For a server that is shutting down: a round left alone goes on calling
   * models and running code for a GUI that will never ask again, and its
   * children outlive the process that would have reaped them.
   */
  async stopAll(): Promise<number> {
    const going = [...this.kept.values()].filter((round) => round.finishedAt === null);
    for (const round of going) round.halt();
    await Promise.all(going.map((round) => round.ended));
    return going.length;
  }

  private forgetOld(): void {
    const cutoff = Date.now() - KEEP_MS;
    for (const [id, round] of this.kept) {
      if (round.finishedAt !== null && round.finishedAt < cutoff) this.kept.delete(id);
    }
    // And no more than KEEP_COUNT, the oldest first (the map is in the order the rounds began).
    const finished = [...this.kept].filter(([, round]) => round.finishedAt !== null);
    for (const [id] of finished.slice(0, Math.max(0, finished.length - KEEP_COUNT))) this.kept.delete(id);
  }
}

/** *before*, or a failure as soon as *signal* aborts while it is waited for. */
function waited(before: Promise<void>, signal: AbortSignal): Promise<void> {
  return new Promise((ready, fail) => {
    const stop = (): void => fail(new Error('Stopped.'));
    if (signal.aborted) return stop();
    signal.addEventListener('abort', stop, { once: true });
    // Let go of the signal once it is this round's turn.
    void before.then(() => { signal.removeEventListener('abort', stop); ready(); });
  });
}
