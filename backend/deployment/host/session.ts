// The graph in use, and what using it leaves behind.
//
// A graph is designed in the editor and kept as a folder; it is *used* by a
// gui, a clock, a script. A session is one graph in use: the design as it
// was handed over -- by the editor, or loaded by a served tool -- and its
// state: what each node keeps between rounds (its kept values), what each made last
// (the latch, kept by the graph core that runs the rounds), what the rounds showed. The rules it keeps them by are "State"
// in docs/architecture.md; what they come to here:
//
// - Using a graph never changes its design. A round runs on a working copy,
//   the design with the kept values put back into it and what the round was sent
//   put into the start point it fires, and what the round leaves is read back
//   off the copy afterwards (`NodeDefinition.state`).
// - A round that ran to its end commits. One that was stopped, or could not
//   start, does not: what it began is nobody's to keep.
// - A kept value is kept with the design value it started from, and is dropped --
//   said, never guessed -- once its node or block is gone, or its design
//   changed: the design wins.
// - The GUI is used the same way: what its blocks hold -- typed, chosen, a
//   conversation -- is kept beside the nodes' values, and what the end points
//   handed back is settled into the blocks that show them (`gui/gui.ts`).
//   A round the GUI starts is sent what its blocks hold, in one package.
// - All of it is written to `state.json` after every round that commits, read
//   back when the session opens, and deleted by a reset.
//
// Whoever watches a session (`watch`) is told every round as it starts, goes
// and ends, and the session again whenever what it keeps changed: what the
// stream a frontend reads is made of.
//
// One session per server, for now. It has an id all the same, kept in its
// file, so that more than one needs no change to what is said about each.

import { randomUUID } from 'node:crypto';
import { readFile, rename, rm } from 'node:fs/promises';
import { basename } from 'node:path';
import { mergeResults, type ExecutionResult, type Graph } from '../../../graph/graph.ts';
import { triggeredNodes, type Trigger } from '../../../graph/triggers.ts';
import { NotOffered, applySent, checkSent, interfaceOf, memoryState, outputsOf, sentOf, stateOf } from '../../../graph/interface.ts';
import { names } from '../../../graph/wiring.ts';
import type { RuntimeRequirement } from '../../../gui/widgets/WidgetDefinition.ts';
import { startClock, type Clock } from './clock.ts';
import type { Held } from '../runtime/latch.ts';
import { registry } from '../../../graph/nodes/registry.ts';
import type { GuiHooks } from '../gui/hooks.ts';
import type { AiService, ProgressEvent, Runtime } from '../../../graph/nodes/Runtime.ts';
import { stateFileOf } from '../project/folder.ts';
import { unheld, writeWhole } from '../project/writeWhole.ts';
import { NotFound, messageOf } from '../../../graph/errors.ts';
import { nodeRuntime } from '../runtime/services.ts';
import { Rounds, type RoundWork } from './rounds.ts';
import { hostCore } from './room.ts';
import type { GraphCore } from '../runtime/protocol.ts';
import type { RoundSnapshot, SessionView } from './api.ts';

/** One value a node keeps: what it holds now, and what its design held when that was kept. A data node keeps each field as one. */
export interface Kept {
  value: unknown;
  default: unknown;
}

/** Every node's kept values that differ from its design, by node id and name. */
type KeptNodes = Map<string, Map<string, Kept>>;

/** The GUI's blocks that hold what differs from their design, by block id. */
type KeptBlocks = Map<string, Kept>;

/**
 * What a person or a memory node keeps, as a document of its own, apart from the rest of the session (`exportState`): what a GUI saves
 * under a name and loads again. Not what the nodes made last, nor the results of rounds.
 */
export interface StateDocument {
  /** The graph's name, for whoever opens the file to see whose it is. */
  graph: string;
  saved_at: string;
  /** What the nodes that keep anything hold, by node id and name: a memory node's fields, what a start point was sent. */
  nodes: Record<string, Record<string, Kept>>;
  /** What the GUI's blocks hold, by block id. */
  gui: Record<string, Kept>;
  /** What each block that shows an end point shows, by block id. */
  gui_shown: Record<string, unknown>;
}

/** What `state.json` holds: written after every round that commits, and never part of the project. */
interface StateFile {
  session: string;
  /** The graph's name, for whoever opens the file to see whose it is. */
  graph: string;
  saved_at: string;
  nodes: Record<string, Record<string, Kept>>;
  /** What the GUI's blocks hold, by block id, and what each that shows an end point shows. */
  gui: Record<string, Kept>;
  gui_shown: Record<string, unknown>;
  held: Record<string, Held>;
  shown: ExecutionResult | null;
  rounds: number;
  finished_at: number | null;
}

/** What a round is asked with: what it is sent, what it asked before it ran, and who sends it. */
interface RoundAsk {
  /**
   * What it is sent. For a round the GUI starts (*by* a block of it): what
   * the GUI's blocks hold, by block id. For any other round of a start
   * point: its package's values, as the sender named them. A round of the
   * whole graph is sent nothing: no start point takes it.
   */
  values?: Record<string, unknown>;
  /**
   * What the GUI asked before a round it starts ran (`Session.requirements`),
   * answered under the keys it asked with: the blocks' ids.
   */
  answers?: Record<string, unknown>;
  /** Who sends it, as the package says: a block of the GUI by its id, or one of `SENDERS`. A call, when left out. */
  by?: string;
}

/** What a watcher of a session is told: a round as it starts, goes and ends, or the session after a change. */
type SessionEvent =
  | { type: 'round'; round: RoundSnapshot }
  | { type: 'session'; session: SessionView };

/**
 * What a session writes to its file. A *draft* is a graph being made -- the editor, the notebook, ▶ Try -- and writes everything: what every
 * node made last (the latch) and the last results go into state.json, so a restart goes on where it was. A *run* is a tool in use: code and
 * AI nodes keep nothing of their own, so what stands on a wire between two rounds (a gate that stayed shut) lives in memory, until the
 * node runs again or the session ends, and the file holds only what a person or a memory node keeps -- the memory nodes' fields and what
 * the GUI's blocks hold and show. In both, what a start point was sent stays in memory (`NodeDefinition.writtenToFile`).
 */
export type Keeps = 'draft' | 'run';

export interface SessionOptions {
  /** What it writes to its file: everything, for a graph being made (the default), or only memory and the GUI's, for a tool in use (`Keeps`). */
  keeps?: Keeps;
  /** Where its state is kept (`stateFileOf`). None: a graph never saved, whose state lives as long as the session. */
  file?: string | null;
  /** The services a round runs with, told where to say how far it is. A test hands in fakes. */
  runtime?: (report: (event: ProgressEvent) => void) => Runtime;
  /**
   * What runs its rounds: the graph core `TW_CORE` names, else the
   * JavaScript core in this process with *runtime* (`../runtime/stdio.ts`).
   */
  core?: () => GraphCore;
  /** The GUI of the graph, if it has one: what its blocks hold, and what a round a block starts does (`../gui/hooks.ts`). */
  gui?: GuiHooks;
}

/** A graph with no GUI: no block holds anything, and no round is started by one. */
export const NO_GUI: GuiHooks = {
  interfaceOf: (graph) => interfaceOf(graph, registry),
  state: () => ({}),
  setState: () => {},
  shownFromState: () => ({}),
  pathBlocks: () => [],
  starts: () => false,
  check: () => {},
  requirements: () => [],
  before: async () => ({ sent: false, settle: async () => ({}) }),
};

/** How often a watcher is told how far a round is: a fan-out over 500 items reports 500 times. */
const PROGRESS_EVERY_MS = 100;

/** For how many rounds the session remembers what its memory kept when each began: a round to keep is the last one or one of the last. */
const BEFORE_KEPT = 20;

export class Session {
  readonly id: string;
  private design: Graph;
  private keptNodes: KeptNodes = new Map();
  private keptBlocks: KeptBlocks = new Map();
  /** The design with what is kept put back (`inUse`), while none of the three has been replaced. */
  private cached: { design: Graph; nodes: KeptNodes; blocks: KeptBlocks; copy: Graph } | null = null;
  /** What each block that shows an end point shows, laid over from every round. */
  private guiShown: Record<string, unknown> = {};
  /** What every node was last left holding, as the core said after the last round: for state.json. */
  private held: Record<string, Held> = {};
  private readonly core: GraphCore;
  private readonly gui: GuiHooks;
  private readonly rounds: Rounds;
  private shown: ExecutionResult | null = null;
  private count = 0;
  private finishedAt: number | null = null;
  private notes: string[] = [];
  private lastRound: string | null = null;
  /** What the memory of the last rounds kept when each began, by round id: what a kept round starts from again. */
  private readonly before = new Map<string, ReturnType<typeof memoryState>>();
  /** The design as it was handed over, written out (`designText`), and how often it changed since the session began. */
  private designText: string;
  private revision = 0;
  /** The clock, while the application runs, and what stops the rounds it started. */
  private application: { clock: Clock; stop: AbortController } | null = null;
  private file: string | null;
  private readonly keeps: Keeps;
  private readonly runtime: (report: (event: ProgressEvent) => void) => Runtime;
  private readonly watchers = new Set<(event: SessionEvent) => void>();
  /** When each round's watchers were last told how far it is. */
  private readonly told = new Map<string, number>();
  /** The last write of the file, so the next waits for it: two at once would leave half of each. */
  private writing: Promise<void> = Promise.resolve();
  /** Whether it has been said that the file cannot be written. */
  private unwritten = false;

  private constructor(id: string, design: Graph, options: SessionOptions) {
    this.id = id;
    this.design = design;
    this.designText = designText(design);
    this.file = options.file ?? null;
    this.keeps = options.keeps ?? 'draft';
    this.runtime = options.runtime ?? ((report) => nodeRuntime({ report }));
    this.core = options.core?.() ?? hostCore({ runtime: options.runtime });
    this.gui = options.gui ?? NO_GUI;
    this.rounds = new Rounds((round, moment) => this.roundChanged(round, moment));
  }

  /** A session of *graph*, going on from what its file kept -- or a new one, when there is no file or it cannot be read. */
  static async open(graph: Graph, options: SessionOptions = {}): Promise<Session> {
    const file = options.file ?? null;
    let kept: StateFile | null = null;
    let unreadable = false;
    if (file) {
      try {
        kept = JSON.parse((await unheld(() => readFile(file, 'utf8'))).replace(/^\uFEFF/, '')) as StateFile;
      } catch (error) {
        unreadable = (error as NodeJS.ErrnoException).code !== 'ENOENT';
      }
    }
    // What cannot be read is not written over by the first round that keeps something: it is put aside, where a person can mend it.
    const aside = unreadable ? `${file}.unreadable` : null;
    const putAside = aside !== null && await rename(file!, aside).then(() => true, () => false);
    const session = new Session(typeof kept?.session === 'string' ? kept.session : randomUUID(), graph, options);
    if (kept) session.recall(kept);
    await session.core.open(session.held);
    if (aside) {
      const fate = putAside ? `the file stays as ${basename(aside)}` : 'it could not be put aside, and the first round that keeps something writes over it';
      session.notes = [`${basename(file!)} could not be read: this session starts with nothing kept, and ${fate}.`];
    }
    return session;
  }

  /** The design in use. */
  get graph(): Graph {
    return this.design;
  }

  /** Which design this is, counted from 0 as it changes (SessionView.design_revision). */
  get designRevision(): number {
    return this.revision;
  }

  /** Where this session keeps its state; none, for a graph never saved. */
  get stateFile(): string | null {
    return this.file;
  }

  /**
   * Keep the state in *file* from now on, and write it there: the same
   * document, saved where it was not -- for the first time, or as another
   * project. What using it left goes along rather than being lost to a save;
   * the file it was kept in before stays as it was.
   */
  moveTo(file: string | null): Promise<void> {
    this.file = file;
    return this.save();
  }

  /** What the last time the session was opened, or handed a graph, dropped of what it kept -- in words. */
  get dropped(): string[] {
    return this.notes;
  }

  /**
   * What using the graph left that differs from its design: each node's
   * values, by node id and name, and what each block of the GUI holds, by
   * block id. Apart, because a block and a node may share a name.
   */
  kept(): { nodes: Record<string, Record<string, unknown>>; gui: Record<string, unknown> } {
    return {
      nodes: Object.fromEntries([...this.keptNodes].map(([node, values]) => [node, Object.fromEntries([...values].map(([key, kept]) => [key, kept.value]))])),
      gui: Object.fromEntries([...this.keptBlocks].map(([id, kept]) => [id, kept.value])),
    };
  }

  /**
   * The graph as it is in use: the design with what is kept put back, as of the
   * last round that ran to its end -- the same copy to every reader until that
   * changes, which is what keeps a reader from ever seeing a round half done and
   * from cloning the whole design to ask what a struct holds. Read, never written:
   * a round runs on a copy of its own.
   */
  private inUse(): Graph {
    const at = this.cached;
    if (at && at.design === this.design && at.nodes === this.keptNodes && at.blocks === this.keptBlocks) return at.copy;
    const copy = withState(this.design, this.keptNodes, this.keptBlocks, this.gui);
    this.cached = { design: this.design, nodes: this.keptNodes, blocks: this.keptBlocks, copy };
    return copy;
  }

  /**
   * Refuse *answers* to a question nobody asked: only a round the GUI starts
   * asks, and only the blocks that send to its start point, by their ids.
   */
  private checkAnswers(graph: Graph, trigger: Trigger | null, viaGui: boolean, by: string, answers: Record<string, unknown>): void {
    const asked = viaGui ? this.gui.requirements(graph, trigger, by, {}).map((question) => question.key) : [];
    const unasked = Object.keys(answers).filter((key) => !asked.includes(key));
    if (!unasked.length) return;
    throw new NotOffered(asked.length
      ? `Nothing asked ${names(unasked)}: this round asks ${names(asked)}.`
      : `Nothing asked ${names(unasked)}: this round asks nothing.`);
  }

  /** The session as whoever uses the graph sees it: by name, never by node. */
  view(): SessionView {
    const clock = this.application?.clock;
    const copy = this.inUse();
    const state = stateOf(copy, registry);
    return {
      session: this.id,
      sent: sentOf(copy, registry),
      outputs: outputsOf(this.design, this.shown, registry),
      state,
      gui: this.gui.state(copy),
      // What a block shows of a memory node is what it holds now, over what the block showed before it was
      // pointed at it: no round settles a memory node into a block (`settleGui`).
      shown: { ...this.guiShown, ...this.gui.shownFromState(copy, state) },
      kept: this.kept(),
      rounds: this.count,
      finished_at: this.finishedAt,
      // The round going -- the one running, where another waits behind it, so that Stop meets the one that runs -- else the last.
      round: this.snapshotOf(this.rounds.oldestGoing() ?? this.lastRound),
      dropped: this.notes,
      design_revision: this.revision,
      clock: {
        running: !!clock,
        runs_by_itself: clock?.runsByItself ?? false,
        ticks: clock?.ticks ?? false,
        next_at: clock?.nextAt() ?? null,
        problem: clock?.problem() ?? null,
      },
    };
  }

  /**
   * What a round for *trigger* asks before it runs, asked with *ask*: for one
   * the GUI starts (*by* a block of it), what the blocks that send to its
   * start point ask -- a picker with nothing chosen -- unless a value or an
   * answer gives it. Any other round is sent what it needs, and asks nothing.
   */
  requirements(trigger: Trigger | null, ask: RoundAsk = {}): RuntimeRequirement[] {
    const { values = {}, answers = {}, by = 'call' } = ask;
    const copy = withState(this.design, this.keptNodes, this.keptBlocks, this.gui);
    // An empty value -- a cleared picker -- answers nothing.
    const given = (from: Record<string, unknown>, key: string): boolean => from[key] !== undefined && from[key] !== '';
    return this.gui.requirements(copy, trigger, by, values).filter((asked) => !given(values, asked.key) && !given(answers, asked.key));
  }

  /**
   * Be told what happens in this session from now on: every round as it
   * starts, goes and ends, and the session whenever what it keeps changed.
   * Returns how to stop being told.
   */
  watch(listener: (event: SessionEvent) => void): () => void {
    this.watchers.add(listener);
    return () => { this.watchers.delete(listener); };
  }

  /**
   * Go on with a changed design: what the editor hands over as it is edited.
   * What the session kept for a node that is gone, or a value whose design
   * changed, is dropped and said; the rest stays. Returns what was said.
   * Watchers are told the session again when the design changed -- its
   * `design_revision` counts on -- or something was dropped.
   */
  hold(graph: Graph): string[] {
    // Handed over before every round and after every edit: most often it is
    // the same design again, which changes nothing a GUI drew -- nor is there
    // anything to fit, or to say again, and the copy every reader shares stays.
    const text = designText(graph);
    if (text === this.designText) return [];
    this.design = graph;
    this.designText = text;
    this.revision += 1;
    this.fit(this.keptNodes, this.keptBlocks);
    if (this.notes.length) void this.save();
    this.tell({ type: 'session', session: this.view() });
    return this.notes;
  }

  /**
   * Start a round for *trigger* -- the whole graph for none -- asked with
   * *ask*, and hand back its id at once, to watch it by. A round the GUI
   * starts (`by` a block of it) is sent what the GUI's blocks hold, and its
   * start point what the blocks that send to it hold -- a block that does not
   * fire it, or a value for a block that takes none, is refused before
   * anything starts (`NotOffered`). Any other sender's values are the start
   * point's package as they come; values for a round of the whole graph, which
   * no start point takes, are refused. An answer goes to the block that asked,
   * and one to a question nobody asked is refused as well. *signal* stops it,
   * as Stop does.
   */
  start(trigger: Trigger | null, ask: RoundAsk = {}, signal?: AbortSignal): { id: string; total: number; outcome: Promise<ExecutionResult> } {
    const design = this.design;
    const asked: Sent = { trigger, values: ask.values ?? {}, answers: ask.answers ?? {}, by: ask.by ?? 'call' };
    const { values, answers, by } = asked;
    const viaGui = this.gui.starts(design, trigger, by);
    if (viaGui) this.gui.check(design, trigger!, by, values);
    else checkSent(design, trigger, values, registry);
    this.checkAnswers(design, trigger, viaGui, by, answers);
    // How many nodes it runs, said before it is queued -- the slice its start point reaches.
    const only = trigger ? triggeredNodes(design, trigger, registry) : null;
    const total = only?.size ?? design.nodes.length;
    const labels = new Map(design.nodes.map((node) => [node.id, node.label || node.id]));
    const started = trigger ? { event: trigger.node_id, by } : null;
    const { id, outcome } = this.rounds.start(total, (node) => labels.get(node) ?? node, (work) => this.round(asked, work), signal, started);
    this.lastRound = id;
    return { id, total, outcome };
  }

  /** Run a round and wait for what it produced. *signal* stops it, as Stop does. */
  run(trigger: Trigger | null, ask: RoundAsk = {}, signal?: AbortSignal): Promise<ExecutionResult> {
    return this.start(trigger, ask, signal).outcome;
  }

  /** What the memory kept when round *id* began: none, for a round long forgotten. */
  stateBefore(id: string): ReturnType<typeof memoryState> | undefined {
    return this.before.get(id);
  }

  /** A round as a watcher sees it -- and, once it has ended, what it handed back by name. */
  snapshot(id: string): RoundSnapshot | null {
    const snapshot = this.rounds.snapshot(id);
    if (!snapshot) return null;
    return { ...snapshot, outputs: snapshot.result ? outputsOf(this.design, snapshot.result, registry) : null };
  }

  private snapshotOf(id: string | null): RoundSnapshot | null {
    return id ? this.snapshot(id) : null;
  }

  stop(id: string): boolean {
    return this.rounds.stop(id);
  }

  /** The model this session's graph runs on, as a node reaches it: for a call that is no node's (shortening a chat). */
  ai(): AiService {
    return this.runtime(() => undefined).ai;
  }

  /** Stop every round going or waiting and wait for each to end (`Rounds.stopAll`), and let the graph core go: a core of its own process ends. */
  async close(): Promise<void> {
    await this.stopApplication();
    await this.rounds.stopAll();
    await this.core.close();
  }

  /**
   * Start what runs by itself: each start point set to start when the tool starts starts,
   * and each with an interval keeps its time (`./clock.ts`) -- the one
   * clock a served tool and the editor's ▶ Run keep alike, in the server, so
   * it goes on whether or not a GUI is open. Its rounds are rounds like any
   * other. Resolves once the rounds starting it have run, with whether a
   * clock goes on ticking.
   */
  async startApplication(): Promise<{ ticks: boolean }> {
    await this.stopApplication();
    const stop = new AbortController();
    const clock = startClock(() => this.design, registry, async (event) => {
      if (stop.signal.aborted) return;
      // A round that could not start says so in its own record; the next may be fine.
      await this.run(event, { by: 'itself' }, stop.signal).catch(() => {});
    });
    // Two calls at once both got past the stop above: the one that gets here second replaces the first's clock, which nothing else could reach.
    this.application?.stop.abort();
    void this.application?.clock.stop();
    this.application = { clock, stop };
    this.tell({ type: 'session', session: this.view() });
    await clock.started;
    return { ticks: clock.ticks };
  }

  /** Stop the clock: no round of it starts afterwards, and the one in flight is stopped. */
  async stopApplication(): Promise<void> {
    const running = this.application;
    if (!running) return;
    this.application = null;
    running.stop.abort();
    await running.clock.stop();
    this.tell({ type: 'session', session: this.view() });
  }

  /**
   * Forget everything using the graph left behind, file and all, once the
   * round going now has ended: the graph is as it was designed again.
   */
  reset(): Promise<void> {
    return this.rounds.exclusive(async () => {
      this.keptNodes = new Map();
      this.keptBlocks = new Map();
      this.guiShown = {};
      this.held = {};
      await this.core.forget();
      this.shown = null;
      this.count = 0;
      this.finishedAt = null;
      this.notes = [];
      this.lastRound = null;
      await this.writing;
      if (this.file) await rm(this.file, { force: true });
      this.tell({ type: 'session', session: this.view() });
    });
  }

  /** One round, on a working copy; what it leaves is kept only once it has run to its end. */
  private async round(asked: Sent, work: RoundWork): Promise<ExecutionResult> {
    const design = this.design;
    const { trigger } = asked;
    const copy = withState(design, this.keptNodes, this.keptBlocks, this.gui);
    const runtime = this.runtime(work.report);
    // The GUI starts it: what its blocks hold now is kept, and the start
    // point is sent what the blocks that send to it hold -- read where it is
    // read, a folder's listing, a file's text. Anyone else's values are the
    // package as they come.
    const around = await this.gui.before(copy, trigger, asked.by, asked.values, asked.answers, runtime);
    if (!around.sent) applySent(copy, trigger, asked.values, asked.by, registry);
    this.before.set(work.id, memoryState(copy, registry));
    for (const old of [...this.before.keys()].slice(0, -BEFORE_KEPT)) this.before.delete(old);
    const ended = await this.core.round({ graph: copy, trigger }, work.report, work.signal);
    const { result } = ended;
    // Stopped: not a round, as a clock's cut off by a shutdown never was. Said by the core,
    // which committed what the round left only when it ran to its end: a Stop that came
    // after that is too late to take it back.
    if (result.status === 'cancelled') return result;
    // What the nodes keep now, as the core ran them: read back as a round in this process left them.
    for (const node of copy.nodes) registry.node(node.node_type)?.setState(node, ended.nodes[node.id] ?? {});

    // What the end points handed back this round -- not what stood still, which
    // a conversation must not be told twice -- reaches the blocks that show
    // them; a message the GUI sent with it is said, and emptied.
    const fresh = { ...result, node_results: result.node_results.filter((one) => !one.held && (one.status === 'success' || one.status === 'partial')) };
    const shown = await around.settle(copy, outputsOf(copy, fresh, registry), runtime, result.status === 'success');
    ({ nodes: this.keptNodes, gui: this.keptBlocks } = keptOf(copy, design, this.gui));
    // A design handed over while the round ran is the one that holds now.
    if (this.design !== design) this.fit(this.keptNodes, this.keptBlocks);
    this.held = ended.held;
    this.shown = this.shown ? mergeResults(this.shown, result) : result;
    this.guiShown = { ...this.guiShown, ...shown };
    this.count += 1;
    this.finishedAt = Date.now();
    await this.save();
    this.tell({ type: 'session', session: this.view() });
    return result;
  }

  /** A round started, began, ended or went a step further: tell the watchers -- how far it is, not more often than they can use. */
  private roundChanged(id: string, moment: boolean): void {
    if (!this.watchers.size) return;
    const now = Date.now();
    if (!moment && now - (this.told.get(id) ?? 0) < PROGRESS_EVERY_MS) return;
    this.told.set(id, now);
    const round = this.snapshot(id);
    if (round?.done) this.told.delete(id);
    if (round) this.tell({ type: 'round', round });
  }

  private tell(event: SessionEvent): void {
    for (const watcher of this.watchers) {
      try {
        watcher(event);
      } catch {
        // One watcher that cannot listen is no reason to stop telling the others.
      }
    }
  }

  /**
   * Keep of *nodes* and *gui* what the design still has a place for. What it
   * has not -- a node or a block gone, a value whose design changed -- is
   * dropped, and said in `notes`.
   */
  private fit(nodes: KeptNodes, gui: KeptBlocks): void {
    const notes: string[] = [];
    const byId = new Map(this.design.nodes.map((node) => [node.id, node]));
    this.keptNodes = new Map();
    for (const [nodeId, held] of nodes) {
      const node = byId.get(nodeId);
      if (!node) {
        notes.push(`What "${nodeId}" kept was dropped: it is no longer in the graph.`);
        continue;
      }
      const designed = registry.node(node.node_type)?.state(node) ?? {};
      const kept = fitting(held, designed, notes, (key) => `What "${nodeId}" kept in "${key}"`, (key) => `"${key}" is no longer there`);
      if (kept.size) this.keptNodes.set(nodeId, kept);
    }
    this.keptBlocks = fitting(gui, this.gui.state(this.design), notes, (id) => `What the block "${id}" held`, () => 'it is no longer on the GUI');
    this.notes = notes;
  }

  /** Whether what node *id* keeps goes into a file (`NodeDefinition.writtenToFile`); a node the design does not have goes in, to be dropped and said. */
  private writes(id: string): boolean {
    const node = this.design.nodes.find((one) => one.id === id);
    return !node || registry.node(node.node_type)?.writtenToFile(node) !== false;
  }

  /** What the nodes keep that is written to a file, by node id and name. */
  private writtenNodes(): Record<string, Record<string, Kept>> {
    return Object.fromEntries([...this.keptNodes].filter(([id]) => this.writes(id)).map(([node, values]) => [node, Object.fromEntries(values)]));
  }

  /** What a file says the nodes kept, without what a node keeps only in memory -- whatever an older file holds of it. */
  private fromFile(nodes: Record<string, Record<string, Kept>> | undefined): KeptNodes {
    return new Map(Object.entries(nodes ?? {}).filter(([id]) => this.writes(id)).map(([node, held]) => [node, new Map(Object.entries(held ?? {}))]));
  }

  /** What is kept, as a document of its own (`StateDocument`): the memory nodes' and the GUI's. */
  exportState(): StateDocument {
    return {
      graph: this.design.metadata?.name ?? '',
      saved_at: new Date().toISOString(),
      nodes: this.writtenNodes(),
      gui: Object.fromEntries(this.keptBlocks),
      gui_shown: this.guiShown,
    };
  }

  /**
   * Replace what is kept by *state*, as far as the design still has a place for it: the rest is dropped, and said, as it is when a design
   * changes (`fit`). It waits for the round that goes, and what the file keeps is written at once. Resolves to what was dropped, in words.
   */
  importState(state: StateDocument): Promise<string[]> {
    return this.rounds.exclusive(async () => {
      // What a node keeps only in memory (what a start point was sent) is not in a state, and a state does not take it away.
      const standing = [...this.keptNodes].filter(([id]) => !this.writes(id));
      this.fit(this.fromFile(state.nodes), new Map(Object.entries(state.gui ?? {})));
      for (const [id, values] of standing) if (this.design.nodes.some((node) => node.id === id)) this.keptNodes.set(id, values);
      this.guiShown = state.gui_shown ?? {};
      await this.save();
      this.tell({ type: 'session', session: this.view() });
      return this.notes;
    });
  }

  /** Take back what the file kept, as far as the design still has a place for it. */
  private recall(kept: StateFile): void {
    this.fit(this.fromFile(kept.nodes), new Map(Object.entries(kept.gui ?? {})));
    this.guiShown = kept.gui_shown ?? {};
    // What a tool in use does not write is not taken back either, whatever an older file of the same folder holds.
    this.held = this.keeps === 'draft' ? kept.held ?? {} : {};
    this.shown = this.keeps === 'draft' ? kept.shown ?? null : null;
    this.count = Number(kept.rounds) || 0;
    this.finishedAt = kept.finished_at ?? null;
  }

  /** Write the file -- after the write before it, and beside it first, so a crash leaves the one before whole. */
  private save(): Promise<void> {
    const file = this.file;
    if (!file) return Promise.resolve();
    this.writing = this.writing.then(async () => {
      // All of it inside the try: one failure here must not end the chain, or no write would ever follow.
      try {
        const kept: StateFile = {
          session: this.id,
          graph: this.design.metadata?.name ?? '',
          saved_at: new Date().toISOString(),
          nodes: this.writtenNodes(),
          gui: Object.fromEntries(this.keptBlocks),
          gui_shown: this.guiShown,
          held: this.keeps === 'draft' ? Object.fromEntries(Object.entries(this.held).filter(([node]) => this.design.nodes.some((one) => one.id === node))) : {},
          shown: this.keeps === 'draft' ? this.shown : null,
          rounds: this.count,
          finished_at: this.finishedAt,
        };
        await writeWhole(file, `${JSON.stringify(kept, null, 2)}\n`);
      } catch (error) {
        // A tool in a folder it may not write to still runs; it only forgets on restart -- which is said, the first time.
        if (!this.unwritten) {
          process.stderr.write(`What is kept could not be written to ${file} (${messageOf(error)}). A restart goes on from what was written last.\n`);
        }
        this.unwritten = true;
      }
    });
    return this.writing;
  }
}

/** How a graph is handed over: from which file, and as the document of which session. */
interface Handover {
  /** Where the graph is kept, if anywhere: its session keeps its state beside it (`stateFileOf`). */
  path?: string | null;
  /**
   * The session the editor holds for this document. That one goes on; none
   * -- a document opened, or started anew -- or one this server no longer
   * holds, because another editor handed it another document since, and the
   * document is given a session of its own, from its own file.
   */
  session?: string | null;
}

/**
 * The session a server holds -- none yet, for the editor, until a graph is
 * handed over -- and the one way a graph is handed over.
 */
export interface SessionHolder {
  session: Session | null;
  /**
   * Go on with *graph*: the session it names, handed a changed design -- and,
   * the document saved somewhere new, its state moved along -- or, for any
   * other, a session of its own, the one before stopped.
   */
  hold(graph: Graph, handover?: Handover): Promise<Session>;
  /**
   * The session a request asks about: the one held -- unless it names
   * another, which is not here: a 404 that sends a GUI back to the interface.
   */
  asked(id?: string): Session;
  /**
   * Be told what happens in the session held, whichever that is: its rounds
   * and changes, and the session itself when another is held from then on --
   * the editor handed it another document -- so a GUI open on the server
   * does not go on listening to one that is gone. Returns how to stop.
   */
  watch(listener: (event: SessionEvent) => void): () => void;
}

/** A holder of *session*, or of none until a graph is handed to it; the sessions it opens are opened with *options*. */
export function holderOf(session: Session | null = null, options: Omit<SessionOptions, 'file'> = {}): SessionHolder {
  const watchers = new Set<(event: SessionEvent) => void>();
  const tell = (event: SessionEvent): void => { for (const watcher of watchers) watcher(event); };
  let unwatch = session ? session.watch(tell) : null;
  // One hand-over after the other: two at once would both close the same session and open two.
  let turn: Promise<unknown> = Promise.resolve();
  return {
    session,
    asked(id) {
      if (!this.session) throw new NotFound('This server holds no graph yet.');
      if (id && id !== this.session.id) {
        throw new NotFound(`No session "${id}" here: this server's is "${this.session.id}". Ask for its interface again.`);
      }
      return this.session;
    },
    hold(graph, { path = null, session = null } = {}) {
      const handOver = async (): Promise<Session> => {
        const file = path ? stateFileOf(path) : null;
        const before = this.session;
        if (before && session === before.id) {
          if (before.stateFile !== file) await before.moveTo(file);
          before.hold(graph);
          return before;
        }
        if (before) {
          await before.close();
          // Closed, so no longer held: were the open below to fail, the holder holds nothing -- which says so --
          // and not a session whose core is gone and whose every round would fail.
          this.session = null;
          unwatch?.();
          unwatch = null;
        }
        this.session = await Session.open(graph, { ...options, file });
        unwatch = this.session.watch(tell);
        tell({ type: 'session', session: this.session.view() });
        return this.session;
      };
      const result = turn.then(handOver);
      turn = result.catch(() => undefined);
      return result;
    },
    watch(listener) {
      watchers.add(listener);
      return () => { watchers.delete(listener); };
    },
  };
}

/** Where a node is drawn on the canvas: not part of what a graph does or a GUI shows. */
const DRAWN = new Set(['position', 'width', 'height']);

/** *graph* written out without where its nodes are drawn and through which cells its wires: dragging one, or pulling one, is no new design. */
function designText(graph: Graph): string {
  return JSON.stringify(graph, function (this: Record<string, unknown>, key, value) {
    const drawn = (DRAWN.has(key) && 'node_type' in this) || (key === 'via' && 'source_node_id' in this);
    return drawn ? undefined : value;
  });
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** What a round was sent: the event it is for, and what it was asked with (`RoundAsk`). */
interface Sent {
  trigger: Trigger | null;
  values: Record<string, unknown>;
  answers: Record<string, unknown>;
  by: string;
}

/** *design* with what the session keeps put back into it -- each node's values, and the GUI's -- on a copy: what a round starts from. */
function withState(design: Graph, nodes: KeptNodes, blocks: KeptBlocks, gui: GuiHooks): Graph {
  const copy = structuredClone(design);
  for (const node of copy.nodes) {
    const held = nodes.get(node.id);
    if (held) registry.node(node.node_type)?.setState(node, Object.fromEntries([...held].map(([key, kept]) => [key, kept.value])));
  }
  if (blocks.size) gui.setState(copy, Object.fromEntries([...blocks].map(([id, kept]) => [id, kept.value])));
  return copy;
}

/** Of what is held *now*, what differs from what is *designed*: a kept value for each key the design has, holding something else. */
function differing(now: Record<string, unknown>, designed: Record<string, unknown>): Map<string, Kept> {
  const kept = new Map<string, Kept>();
  for (const [key, value] of Object.entries(now)) {
    if (key in designed && !same(value, designed[key])) kept.set(key, { value, default: designed[key] });
  }
  return kept;
}

/** What each node of *copy*, and each block of its GUI, keeps that differs from what *design* says it holds. */
function keptOf(copy: Graph, design: Graph, gui: GuiHooks): { nodes: KeptNodes; gui: KeptBlocks } {
  const designed = new Map(design.nodes.map((node) => [node.id, node]));
  const nodes: KeptNodes = new Map();
  for (const node of copy.nodes) {
    const element = registry.node(node.node_type);
    const plan = designed.get(node.id);
    if (!element || !plan) continue;
    const held = differing(element.state(node), element.state(plan));
    if (held.size) nodes.set(node.id, held);
  }
  return { nodes, gui: differing(gui.state(copy), gui.state(design)) };
}

/**
 * What of *held* the *designed* values still have a place for. Each value they
 * have none for is said in *notes*: *what* was dropped, and why -- its key *gone*,
 * or its design changed.
 */
function fitting(
  held: Map<string, Kept>,
  designed: Record<string, unknown>,
  notes: string[],
  what: (key: string) => string,
  gone: (key: string) => string,
): Map<string, Kept> {
  const kept = new Map<string, Kept>();
  for (const [key, value] of held) {
    if (!(key in designed)) notes.push(`${what(key)} was dropped: ${gone(key)}.`);
    else if (!same(designed[key], value?.default)) notes.push(`${what(key)} was dropped: its design changed.`);
    else kept.set(key, value);
  }
  return kept;
}
