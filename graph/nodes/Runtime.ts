// The world an element is allowed to touch.
//
// Services arrive as a `Runtime`, never as an import. An element that imported
// the filesystem could only ever run where a filesystem exists, and could only
// be tested by monkey-patching a module. Passed in, the same element runs on a
// server (`backend/deployment/runtime/services.ts`), in a browser tab and inside
// a test with fakes.

import type { ExecutionResult, Graph } from '../graph.ts';
import type { Kinds } from './NodeDefinition.ts';

/** Reading and writing files, wherever the graph happens to run. */
export interface FileService {
  read(path: string, mode?: 'text' | 'binary'): Promise<string>;
  /** Creates the folders the path runs through when they are not there yet. */
  write(path: string, content: string, mode?: 'text' | 'binary'): Promise<void>;
  list(path: string, options?: { recursive?: boolean; extensions?: string[] }): Promise<string[]>;
  /**
   * Deletes the file at *path*; nothing when there is none. Optional: where a
   * host cannot delete, what would be deleted stays.
   */
  remove?(path: string): Promise<void>;
  resolve(path: string): string;
  /**
   * *path* as a graph file writes it, resolved below the folder the tool runs
   * in; an error saying why when it is absolute or leads out. A path from the
   * person at run time is `resolve`d instead.
   */
  inProject(path: string): string;
  /**
   * *path* as it arrived on a wire, resolved; an error saying why when a graph may not follow it. What a node made of
   * its own -- code, a model, a memory -- names a place below the folder the tool runs in; elsewhere only where the
   * person pointed when the tool was started (*named*: what its start points were sent, which a run says once): at that
   * path, below it when it is a folder, beside it when it is a file.
   */
  wired(path: string, named?: readonly string[]): string;
  /**
   * How many bytes the file at *path* holds, without reading it: what is too
   * large is refused unread.
   */
  size(path: string): Promise<number>;
}

/**
 * What a body is handed besides its inputs: its second argument, `node`.
 *
 * A body runs where the keys are not -- a separate process with no key in its
 * environment and no leave to read the settings file. So what needs the keys is
 * not given to it; it is *asked for*. `calls` are those questions: each becomes an async
 * function on `node` that sends its one argument out to the process holding
 * the graph and resolves to the answer, which must survive `JSON.stringify`.
 * What it needs to know rather than ask -- the room its result is shown in --
 * is `node.windows`.
 */
interface BodyContext {
  calls?: Record<string, (args: unknown) => Promise<unknown>>;
  /**
   * What the body is told, as plain JSON on `node` beside the calls: a code node of a window is told the window it is in
   * (`node.window`). A call of the same name wins.
   */
  facts?: Record<string, unknown>;
  /** `node.windows`: the blocks of the GUI that show what the body hands on. */
  windows?: BlockWindow[];
  /** The files beside the body, by name: it may `require`, `import` and read them. */
  files?: Record<string, string>;
}

/**
 * One block of the GUI that shows what a node hands on, and how large it is
 * drawn at most (`gui/room.ts`): a body that draws is told it as `node.windows`.
 */
export interface BlockWindow {
  /** The output port of the node whose result is shown there. */
  port: string;
  /** The block's id, its kind (`plot_window`, `image_view`, …) and its label. */
  block: string;
  kind: string;
  label: string;
  /** Its size in cells, and in pixels on a GUI at its full width: on a narrower one it gets less. */
  w: number;
  h: number;
  width: number;
  height: number;
}

/** Running a written body: `run(inputs, node) -> outputs`, inputs and outputs plain JSON. */
export interface CodeService {
  /** `signal` ends the body early: a run that was stopped must not leave one grinding on. */
  run(
    body: string,
    inputs: Record<string, unknown>,
    signal?: AbortSignal,
    context?: BodyContext,
  ): Promise<Record<string, unknown>>;
}

/** One tool a model may call: a name, what it is for, and a JSON schema of its arguments. */
export interface ToolSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

/**
 * The tools offered with one request, and the way to call one.
 *
 * Carried on the request rather than known to the provider layer: that layer
 * speaks three dialects of "the model wants to call something" and should not
 * also have to know where the something lives.
 */
export interface ToolAccess {
  specs: ToolSpec[];
  /** *stop* is the run's: a tool call is where a stopped run would otherwise sit and wait. */
  call(name: string, args: Record<string, unknown>, stop?: AbortSignal): Promise<string>;
}

/** One completion from a model. */
export interface AiRequest {
  prompt: string;
  system?: string;
  provider?: string;
  model?: string;
  temperature?: number;
  /** The JSON Schema the answer is to have, for a server that can hold its model to one. The answer is checked all the same. */
  schema?: Record<string, unknown>;
  /** Pictures and PDFs sent as the files they are, each a base64 `data:` URL (`fileContent.ts`). */
  files?: string[];
  /** When set, the model may call these, and the answer is what it says once it has. */
  tools?: ToolAccess;
  /** Ends the call early. Put there by the executor for a run that can be stopped; no element sets it. */
  signal?: AbortSignal;
}

export interface AiService {
  complete(request: AiRequest): Promise<string>;
  /**
   * The one AI setting as it stands: what answers a request that names no
   * model of its own. Absent where nobody chooses one -- a test's model.
   */
  setting?(): Promise<ModelChoice>;
}

/** A provider and a model, as a request names them or a default supplies them. */
export interface ModelChoice {
  provider: string;
  model: string;
}

/**
 * *asked* with its blanks filled from *home*: the one AI setting.
 *
 * A model belongs to its provider. A request that names no provider goes to
 * *home*'s, and a request with no model is lent *home*'s model only when it
 * goes to *home*'s provider -- a Gemini model sent to OpenAI is a request that
 * can only fail. A *home* that names no provider still lends its model to a
 * request that names none either.
 *
 * A run applies it (`backend/deployment/runtime/services.ts`), and the
 * editor's model box applies it to say what an empty model will mean, so it
 * lives here, where both halves and the browser can read it.
 */
export function lent(asked: Partial<ModelChoice>, home: Partial<ModelChoice>): ModelChoice {
  const pinned = asked.provider && asked.provider !== 'default' ? asked.provider : '';
  const own = home.provider && home.provider !== 'default' ? home.provider : '';
  return {
    provider: pinned || own || (asked.provider ?? ''),
    model: asked.model || (!pinned || pinned === own ? home.model ?? '' : ''),
  };
}

/** Tool servers opened for the length of one node's run, then closed. */
export interface ToolSession extends ToolAccess {
  close(): Promise<void>;
}

/**
 * Where tools come from: MCP servers, named by the graph.
 *
 * A name is either a URL -- a server reached over HTTP, the same class of
 * thing as calling a model -- or a name this *machine* has configured, which
 * is the only way a graph gets to start a program: a graph someone hands you
 * must not be able to choose a command line.
 */
export interface ToolService {
  /** *signal* is the run's: Stop ends the servers' starting up, too. */
  open(servers: string[], signal?: AbortSignal): Promise<ToolSession>;
}

/** Progress, for a caller that wants to show it. Ignoring it is valid. */
export type ProgressEvent =
  | { type: 'node_start'; node_id: string }
  | { type: 'node_done'; node_id: string; status: string }
  | { type: 'batch'; node_id: string; done: number; total: number }
  | { type: 'activity'; node_id: string; message: string };

/**
 * Running a graph, for the element whose node holds one.
 *
 * Put there by the executor, the way the stop signal is: running a graph is
 * what the executor does, and everything an inner run must inherit -- the
 * registry, the signal, how deep it already is -- is known there and nowhere
 * else. An element only says "run this, with these results already known".
 */
interface SubgraphService {
  run(graph: Graph, given: Record<string, Record<string, unknown>>): Promise<ExecutionResult>;
  /** The elements of this run, for asking about the nodes inside. */
  elements: Kinds;
}

/** Everything an element may reach outside itself. */
export interface Runtime {
  files: FileService;
  code: CodeService;
  ai: AiService;
  /** Absent where no tool server can be reached; an element that wants one says so. */
  tools?: ToolService;
  /** Absent outside a run: only the executor can offer it. */
  subgraph?: SubgraphService;
  /** Put there by the executor, per node: the blocks of the GUI that show what the node hands on. Absent: none do, or it is not known. */
  windows?: BlockWindow[];
  /** How often one run of a body may ask for the model (`node.llm`). Absent: the standard limit. */
  llmCallsPerBody?: number;
  /** How often an ai node asks again when its answer cannot be used, where the node does not say. Absent: the standard (2); 0: never. */
  aiRepairs?: number;
  /**
   * Whether this node's port is the event this round began with.
   *
   * An event is a moment: a start point hands on its package with the event in
   * it for the one round it began, and with `event: null` in every other. A
   * run nobody's event started (▶ Run, the command line, a graph inside a
   * node) counts every event as having happened, which is what "run
   * everything" means. Absent outside a run, where an element should take it
   * to be true for the same reason.
   */
  fired?: (portId: string) => boolean;
  report?(event: ProgressEvent): void;
}
