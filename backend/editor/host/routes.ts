// What the server answers only while a graph is being built.
//
// The rows of `EDITOR_API` (`api.ts`). The command line loads this with a dynamic
// import when it serves the editor (`backend/cli`), and never otherwise -- this folder
// is not in a package, so a deployed tool cannot answer these even by mistake.
//
// Each handler takes the request the table promises and returns its response;
// a refusal is thrown as a `Refusal` with its status. What the handlers do is
// done elsewhere: running by the executor, files by `files.ts`, the project by
// `backend/deployment/project/folder.ts`, generation by `generate.ts`, settings by `backend/authoring/settings.ts`.

import { cp, mkdtemp, readFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseGraph } from '../../../graph/graph.ts';
import { hostCore } from '../../deployment/host/room.ts';
import type { GraphCore } from '../../deployment/runtime/protocol.ts';
import { withoutWriting } from '../../../graph/authoring/handedOn.ts';
import { registry } from '../../../graph/nodes/registry.ts';
import { startFromGui } from '../../../gui/gui.ts';
import { completeGui } from '../../../gui/editor/complete.ts';
import { CannotBundle, writeBundle } from '../project/deploy/bundle.ts';
import { builtGui, installFolder } from '../../deployment/project/layout.ts';
import { expandHome } from '../../deployment/host/browse.ts';
import { zipMode } from '../project/deploy/launchers.ts';
import { nodeRuntime } from '../../deployment/runtime/services.ts';
import { aiSetting } from '../../deployment/runtime/ai/settings.ts';
import { Download, Refusal, type HandlersOf } from '../../deployment/host/http.ts';
import { EDITOR_API, type AICall, type GraphFile } from './api.ts';
import { holderOf, type SessionHolder } from '../../deployment/host/session.ts';
import * as files from '../project/files.ts';
import { NotAGraph, NotFound, messageOf } from '../../../graph/errors.ts';
import { settingsRoutes } from '../../authoring/settings.ts';
import * as servers from '../settings/mcpServers.ts';
import * as project from '../../deployment/project/folder.ts';
import * as write from '../../authoring/write.ts';
import { keptRound, writeKeptRound, TESTS_DIR } from '../project/keptRounds.ts';
import { generate } from '../graph/generate.ts';
import { GenerationFailed, GenerationRefused } from '../../authoring/ask.ts';
import { generateGraph, untouched, withoutFilesToWrite } from '../graph/generateGraph.ts';
import { zip } from '../project/deploy/zip.ts';
import { productRoutes } from '../../authoring/product.ts';
import { searchedIn } from '../../deployment/host/find.ts';

/**
 * @param held the session this server holds, and how a graph is handed to it
 *   -- see `holdGraph`. The editor's own server starts with none; the page
 *   hands one over.
 */
export function editorRoutes(held: SessionHolder = holderOf()): HandlersOf<typeof EDITOR_API> {
  // The graph core ▶ Try runs nodes with, made when first asked: one for the
  // editor's life, so asking what arrives at a node again and again while
  // writing it need not ask the model upstream again when nothing there changed.
  let tried: GraphCore | null = null;
  const tries = (): GraphCore => (tried ??= hostCore());
  /**
   * Transcripts of generations still in flight, by the id the page sent.
   *
   * The array is the one `generate` is writing into, so a poll sees the prompt
   * and each step as they happen. Dropped when the generation ends: the reply
   * carries the final transcript.
   */
  const generating = new Map<string, AICall[]>();

  /** Run *work* with a transcript the page can watch under *id*, and keep it on a failure. */
  async function watched<T>(id: string | undefined, work: (calls: AICall[]) => Promise<T>): Promise<T> {
    // Registered before the first call, so an early poll sees an empty
    // transcript rather than a 'not found' it would have to interpret.
    const calls: AICall[] = [];
    if (id) generating.set(id, calls);
    try {
      return await work(calls);
    } catch (error) {
      if (error instanceof GenerationRefused) throw new Refusal(400, error.message);
      // The failing generation is the one whose transcript is worth reading.
      const failed = error instanceof GenerationFailed ? error.calls : calls;
      throw new Refusal(500, messageOf(error), { calls: failed });
    } finally {
      if (id) generating.delete(id);
    }
  }

  /** Open (and so Reload) and Save, with the project layer's refusals as the statuses the page reads. */
  async function onFile(path: string, action: string, work: (path: string) => Promise<GraphFile['graph']>): Promise<GraphFile> {
    if (!path) throw new Refusal(400, "Missing required field 'path'");
    const full = resolve(expandHome(path));
    try {
      const graph = await work(full);
      const folder = project.projectFolderOf(full);
      return { path: folder ?? full, graph, project: folder !== null };
    } catch (error) {
      if (error instanceof Refusal) throw error;
      if (error instanceof NotFound) throw new Refusal(404, error.message);
      if (error instanceof NotAGraph) throw new Refusal(400, error.message);
      if (error instanceof project.FileChanged) throw new Refusal(409, error.message);
      throw new Refusal(400, `Could not ${action} graph file: ${messageOf(error)}`);
    }
  }

  return {
    runNode: async (asked) => (await tries().node({ graph: parseGraph(asked), node: String(asked.node_id ?? ''), inputs: asked.inputs ?? {} })).result,

    testNode: (asked) => tries().example({ graph: parseGraph(asked), node: String(asked.node_id ?? '') }),

    // A round that went as it should, kept where the project keeps its tests.
    async keepRound(asked) {
      const session = held.asked(asked.session);
      const round = session.snapshot(String(asked.id ?? ''));
      if (!round) throw new Refusal(404, 'No such round: it may have been forgotten since. Run it again, then keep it.');
      if (!round.done || !round.result) throw new Refusal(409, 'That round has not ended yet.');
      if (round.result.status !== 'success') throw new Refusal(422, 'Only a round that ran through is kept as a test: this one did not.');
      const folder = asked.path ? project.projectFolderOf(resolve(expandHome(asked.path))) : null;
      if (!folder) throw new Refusal(422, 'Save the graph as a project folder first: a kept round lives in its tests/ folder.');
      const name = await writeKeptRound(folder, keptRound(session.graph, round.result, round.started, registry, session.stateBefore(round.round_id)));
      return { name, file: `${TESTS_DIR}/${name}.json` };
    },

    async nodeInputs(asked) {
      const graph = parseGraph(asked);
      const runtime = nodeRuntime();
      // What would arrive is what the GUI sends its start points now.
      await startFromGui(graph, runtime, registry);
      const { inputs, upstream } = await tries().arriving({ graph, node: String(asked.node_id ?? '') });
      const failed = upstream.node_results.find((result) => result.status === 'error');
      // What else is to be known of where an example came from: a node that failed in part, one whose result does not fit
      // its files, and one that was not run again -- without saying it, an example is taken for proof that they work now.
      const doubts = upstream.node_results.flatMap((result) => {
        const name = graph.nodes.find((one) => one.id === result.node_id)?.label || result.node_id;
        if (result.status === 'partial') return [`part of "${name}" failed: ${result.error}`];
        if (result.reused) return [`"${name}" was not run again -- this is what it made earlier, with nothing it depends on changed since`];
        const off = result.messages?.find((message) => message.startsWith('Does not fit'));
        return off ? [`"${name}": ${off}`] : [];
      });
      return { inputs, error: failed ? `${failed.node_id}: ${failed.error}` : null, ...(doubts.length ? { doubts } : {}) };
    },

    openGraph: (asked) => onFile(asked.path, 'load', (path) => project.loadGraph(path)),
    saveGraph: (asked) => onFile(asked.path, 'save', async (path) => {
      const graph = parseGraph(asked.graph);
      // Writing over a graph that is there is said, never done by the way:
      // Save as onto a project's name replaced that project, and said "Saved".
      const there = asked.replace ? null : write.graphAt(path);
      if (there) {
        throw new Refusal(409, `${project.projectFolderOf(there) ? 'A project' : 'A graph file'} is already at ${there}. `
          + 'Replace it, or save under another name.', { taken: true });
      }
      await write.saveGraph(path, graph);
      if (asked.from) await takeAlong(resolve(expandHome(asked.from)), path);
      return graph;
    }),

    findProjects: async (asked) => {
      return { paths: asked.name ? await files.findProjects(String(asked.name)) : [], searched: searchedIn(process.cwd()) };
    },

    async projectChanges(asked) {
      const folder = asked.path ? project.projectFolderOf(resolve(expandHome(asked.path))) : null;
      if (!folder) return { changes: [] };
      try {
        // From a query string: "true" is true.
        return { changes: await write.changesOnDisk(folder, String(asked.unsaved) === 'true') };
      } catch (error) {
        // Half-written by another editor, most likely: asked again in a moment.
        throw new Refusal(409, messageOf(error));
      }
    },

    generate: (asked) => watched(asked.progress_id, async (calls) => {
      const runtime = nodeRuntime();
      return generate(asked, {
        ai: runtime.ai,
        code: runtime.code,
        files: runtime.files,
        elements: registry,
        target: await aiSetting(process.cwd(), process.env, 'write'),
        calls,
      });
    }),

    // Whether it ended is the generate call's own answer arriving, not this.
    generationProgress: (asked) => ({ calls: generating.get(asked.id) ?? [] }),

    generateGraph: (asked) => watched(asked.progress_id, async (calls) => {
      if (typeof asked.description !== 'string' || !asked.description.trim()) throw new GenerationRefused('Say what the graph should do.');
      const target = await aiSetting(process.cwd(), process.env, 'write');
      const current = asked.graph ? parseGraph(asked.graph) : undefined;
      const { graph, explanation } = await generateGraph(asked.description, { ai: nodeRuntime().ai, target, calls, stripsFiles: true }, current);
      const designed = parseGraph(graph);
      completeGui(designed, registry, untouched(current, designed));
      // A tool built from nothing is its spec: ✨ writes its files, in order, from what each node really hands on.
      const left = withoutFilesToWrite(designed, current);
      return { graph: designed, explanation: [explanation, ...left].filter(Boolean).join('\n') };
    }),

    async bundle(asked) {
      const graph = parseGraph(asked.graph);
      const work = await mkdtemp(join(tmpdir(), 'tell-and-wire-bundle-'));
      try {
        // The GUI `--bundle` carries -- a bundle from the editor is the same
        // bundle -- and the project's own, when it has one.
        const written = await writeBundle(graph, work, { guiDir: builtGui(), frontend: asked.path ? project.frontendOf(asked.path) : null });
        const entries = [];
        for (const path of written.sort()) {
          entries.push({ path, content: await readFile(join(work, path)), mode: zipMode(path) });
        }
        const name = (graph.metadata.name || 'graph').replace(/[^A-Za-z0-9_.-]+/g, '_').replace(/^_+|_+$/g, '') || 'graph';
        return new Download(zip(entries), `${name}_bundle.zip`, 'application/zip');
      } catch (error) {
        throw error instanceof CannotBundle ? new Refusal(422, error.message) : new Refusal(500, `The server could not write the bundle: ${messageOf(error)}`);
      } finally {
        await rm(work, { recursive: true, force: true });
      }
    },

    // The document, handed to the server's session: what every round runs,
    // whoever starts it -- and what `gui.html` opened against it shows, as
    // any deployed gui does, so nothing about the delivered side knows it is
    // being previewed. What runs, not how each node was written.
    async holdGraph(asked) {
      const session = await held.hold(withoutWriting(parseGraph(asked.graph)), { path: asked.path, session: asked.session });
      return { session: session.id, dropped: session.dropped };
    },

    async startApplication(asked) {
      return held.asked(asked.session).startApplication();
    },

    async stopApplication(asked) {
      await held.asked(asked.session).stopApplication();
      return { stopped: true };
    },

    ...settingsRoutes(),

    mcpServers: () => servers.list(),
    saveMcpServer: (asked) => servers.save(String(asked.name ?? ''), asked.values ?? {}),

    async openExternal(asked) {
      if (!asked.graph_path || !asked.node_id) throw new Refusal(400, "Missing 'graph_path' or 'node_id'.");
      try {
        const folder = project.projectFolderOf(resolve(expandHome(asked.graph_path)));
        if (!folder) throw new Refusal(400, 'Only a project folder keeps files to open: save the graph as one first.');
        const file = await write.nodeFileOf(folder, asked.node_id, asked.file || undefined, asked.inside ?? []);
        return await files.openExternal(folder, file);
      } catch (error) {
        if (error instanceof Refusal) throw error;
        throw new Refusal(error instanceof NotFound ? 404 : 400, messageOf(error));
      }
    },
  };
}

/**
 * What a project holds beside its graph -- the page it is served with, its kept rounds -- copied from the project at *from*
 * into the one at *to*, where that has none: saved as another, a tool lost them, and was deployed without its page.
 */
async function takeAlong(from: string, to: string): Promise<void> {
  const source = project.projectFolderOf(from);
  const target = project.projectFolderOf(to);
  if (!source || !target || project.keyOf(source) === project.keyOf(target)) return;
  for (const name of [project.FRONTEND_DIR, TESTS_DIR]) {
    if (existsSync(join(source, name)) && !existsSync(join(target, name))) await cp(join(source, name), join(target, name), { recursive: true });
  }
}

/** The editor as a part of a server (`serve`): the page it serves, the routes it adds, and what answers them. */
export function editorPart(dist: string) {
  return { dist, api: EDITOR_API, handlers: (held?: SessionHolder) => ({ ...productRoutes('editor'), ...editorRoutes(held) }), examples: join(installFolder(), 'examples') };
}
