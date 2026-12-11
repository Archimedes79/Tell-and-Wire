// The routes of the notebook: open and save a project made of windows, and make windows from a sentence.
//
// Rows of `NOTEBOOK_API` (`api.ts`), answered by the notebook's own server (`main.ts`), beside the routes of a run that every server
// has. What they do is done elsewhere: the windows and what they make by `gui/notebook`, their file by `files.ts`, the words to a
// model by `describe.ts`, and the project by the layers every other save goes through (`backend/authoring`).

import { join, resolve } from 'node:path';
import { NotAGraph, NotFound, messageOf } from '../../graph/errors.ts';
import { parseGraph, type Graph } from '../../graph/graph.ts';
import { registry } from '../../graph/nodes/registry.ts';
import { problemsIn } from '../../gui/authoring/check.ts';
import { withoutWriting } from '../../graph/authoring/handedOn.ts';
import { graphToWindows } from '../../gui/notebook/fromGraph.ts';
import { NotWindows, parseWindows } from '../../gui/notebook/read.ts';
import { windowProblems, windowsToGraph, type Windows } from '../../gui/notebook/windows.ts';
import { expandHome } from '../deployment/host/browse.ts';
import { Refusal, type HandlersOf } from '../deployment/host/http.ts';
import * as project from '../deployment/project/folder.ts';
import { installFolder } from '../deployment/project/layout.ts';
import { GenerationFailed, GenerationRefused, type AICall, type Target } from '../authoring/ask.ts';
import type { AiService } from '../../graph/nodes/Runtime.ts';
import { NOTEBOOK_API, type WindowsFile } from './api.ts';
import * as write from '../authoring/write.ts';
import { productRoutes } from '../authoring/product.ts';
import { settingsRoutes } from '../authoring/settings.ts';
import { nodeRuntime } from '../deployment/runtime/services.ts';
import { aiSetting } from '../deployment/runtime/ai/settings.ts';
import { holderOf, type SessionHolder } from '../deployment/host/session.ts';
import { describeWindows } from './describe.ts';
import { signatureOf } from './files.ts';

/** What the routes need of the server that answers them. */
export interface WindowsDeps {
  /** Run *work* with a transcript of the calls it makes, kept on a failure: the words the page reads, with the calls that led to them. */
  watched: <T>(work: (calls: AICall[]) => Promise<T>) => Promise<T>;
  ai: () => AiService;
  target: () => Promise<Target>;
}

/** The project layer's refusals as the statuses the page reads. */
async function onProject<T>(action: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof Refusal) throw error;
    if (error instanceof NotFound) throw new Refusal(404, error.message);
    if (error instanceof NotAGraph) throw new Refusal(400, error.message);
    if (error instanceof project.FileChanged) throw new Refusal(409, error.message);
    throw new Refusal(400, `Could not ${action}: ${messageOf(error)}`);
  }
}

/**
 * The windows a graph says, and whether it is what they make. A graph that has no window at all and no words of a page is none of the
 * notebook's (a graph made in the graph editor): it has no windows. One that is a notebook's and has been changed into something the
 * windows cannot say -- a node added in the graph editor -- has the windows it says and is `stale`, so that saving them, which would
 * write over the rest, is asked.
 */
function windowsOf(graph: Graph): { windows: Windows | null; stale: boolean } {
  const windows = graphToWindows(graph);
  if (!windows.windows.length && !windows.page) return { windows: null, stale: false };
  return { windows, stale: signatureOf(windowsToGraph(windows, graph)) !== signatureOf(graph) };
}

/** The project at *full*, with its windows -- read from the graph and the gui -- and whether the graph is still what they make. */
async function opened(full: string): Promise<WindowsFile> {
  const graph = await project.loadGraph(full);
  const folder = project.projectFolderOf(full);
  return { path: folder ?? full, project: folder !== null, graph, ...windowsOf(graph) };
}

export function windowsRoutes(deps: WindowsDeps) {
  return {
    openWindows: (asked: { path: string }): Promise<WindowsFile> => {
      if (!asked.path) throw new Refusal(400, "Missing required field 'path'");
      return onProject('open the notebook', () => opened(resolve(expandHome(asked.path))));
    },

    saveWindows: (asked: { path: string; windows: unknown; replace?: boolean; from?: string }): Promise<WindowsFile> => {
      if (!asked.path) throw new Refusal(400, "Missing required field 'path'");
      return onProject('save the notebook', async () => {
        const full = resolve(expandHome(asked.path));
        if (full.toLowerCase().endsWith('.json')) throw new Refusal(400, 'A notebook is a project folder: give a folder, not a file.');
        const windows = parseWindows(asked.windows);
        const found = windowProblems(windows);
        if (found.length) throw new Refusal(422, `The windows cannot be made into a tool: ${found.slice(0, 3).map((one) => `${one.where}: ${one.problem}`).join(' ')}`);
        const there = write.graphAt(full);
        // What is there is written over only when told, as every save is (a notebook of the same name is the same project).
        if (there && !asked.replace) {
          throw new Refusal(409, `${project.projectFolderOf(there) ? 'A project' : 'A graph file'} is already at ${there}. Replace it, or save under another name.`, { taken: true });
        }
        // What was written for the steps is the open project's, wherever it is saved to: a "Save as…" takes it along.
        const source = (asked.from ? write.graphAt(resolve(expandHome(asked.from))) : null) ?? there;
        // What changed outside since it was read here, asked before the read below takes it as seen.
        const folder = source && source === there ? project.projectFolderOf(source) : null;
        const outside = folder ? await write.changesOnDisk(folder) : [];
        // Read it or refuse: a project that could not be read just now (a lock, a half-written file) is not one with no code, and saved over, would lose it.
        const before: Graph | undefined = source ? await project.loadGraph(source) : undefined;
        const graph = windowsToGraph(windows, before);
        // A text changed outside that the page has another of -- a cell's code, edited in the graph editor meanwhile -- is not written
        // over without a word: the page asks, and the next save writes (the change was reported once).
        const over = outside.filter((change) => typeof change.value === 'string' && change.value
          && graph.nodes.some((node) => node.id === change.node_id && node.config[change.field] !== change.value));
        if (over.length) {
          throw new Refusal(409, `Changed outside the notebook since it was opened: ${over.map((change) => change.node_id).join(', ')}. Saving would write over that.`, { changed: true });
        }
        // The page finds an end point by its id, and two windows may each show a "Result": checked with every end point called by its
        // id, so that one name in two windows is not taken for a fault.
        const unfit = problemsIn({ ...graph, nodes: graph.nodes.map((node) => (registry.node(node.node_type)?.isResult ? { ...node, label: node.id } : node)) });
        if (unfit.length) throw new Refusal(422, `The windows make a graph that cannot run: ${unfit.slice(0, 3).map((one) => `${one.where}: ${one.problem}`).join(' ')}`);
        await write.saveGraph(full, parseGraph(graph));
        return opened(project.projectFolderOf(full) ?? full);
      });
    },

    describeWindows: (asked: { description?: string; windows?: unknown }) => deps.watched(async (calls) => {
      const description = (asked.description ?? '').trim();
      if (!description) throw new GenerationRefused('Say what the tool should do.');
      try {
        const current = asked.windows ? parseWindows(asked.windows) : undefined;
        const { windows, explanation } = await describeWindows(description, { ai: deps.ai(), target: await deps.target(), calls }, current);
        return { windows, explanation };
      } catch (error) {
        if (error instanceof GenerationFailed || error instanceof GenerationRefused) throw error;
        // Windows the page sent that are none are the page's to mend, as for a save; the model's answer is read inside `describeWindows`.
        if (error instanceof NotWindows) throw new GenerationRefused(messageOf(error));
        throw new GenerationFailed(messageOf(error), calls);
      }
    }),
  };
}

/** Run *work* with a transcript of the calls it makes; a writing that failed is a 500 with the calls that led to it, one refused a 400. */
async function watched<T>(work: (calls: AICall[]) => Promise<T>): Promise<T> {
  const calls: AICall[] = [];
  try {
    return await work(calls);
  } catch (error) {
    if (error instanceof GenerationRefused) throw new Refusal(400, error.message);
    // The failing generation is the one whose transcript is worth reading.
    throw new Refusal(500, messageOf(error), { calls: error instanceof GenerationFailed ? error.calls : calls });
  }
}

/**
 * Everything the notebook's server answers of its own: the windows' routes, and the hand-over of the page being made to the
 * server's session -- what every round runs, whoever starts it.
 *
 * @param held the session this server holds, and how a graph is handed to it. The notebook's own server starts with none; the page hands one over.
 */
export function notebookRoutes(held: SessionHolder = holderOf()): HandlersOf<typeof NOTEBOOK_API> {
  return {
    ...windowsRoutes({ watched, ai: () => nodeRuntime().ai, target: () => aiSetting(process.cwd(), process.env, 'write') }),

    async holdGraph(asked) {
      const session = await held.hold(withoutWriting(parseGraph(asked.graph)), { path: asked.path, session: asked.session });
      return { session: session.id, dropped: session.dropped };
    },
  };
}

/** The notebook as a part of a server (`serve`): the page it serves, the routes it adds, and what answers them. */
export function notebookPart(dist: string) {
  return { dist, api: NOTEBOOK_API, handlers: (held?: SessionHolder) => ({ ...productRoutes('notebook'), ...settingsRoutes(), ...notebookRoutes(held) }), examples: join(installFolder(), 'notebook-examples') };
}
