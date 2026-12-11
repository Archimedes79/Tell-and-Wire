// Writing a whole graph with a model: one designed from a description, or the
// graph there is, changed as asked.
//
// The reply is read as every ✨ reply is (`generate.ts`) and its transcript kept
// the same way. What the model was not shown or left out is put back from the
// graph it was sent (`keptFrom`).

import type { AiService } from '../../../graph/nodes/Runtime.ts';
import { parseGraph, type Graph, type GraphNode } from '../../../graph/graph.ts';
import { registry } from '../../../graph/nodes/registry.ts';
import { WRITING_KEYS } from '../../../graph/authoring/handedOn.ts';
import { exchangeEntry, withExchange } from '../../../graph/authoring/history.ts';
import { GRAPH_SYSTEM } from './graphPrompt.ts';
import { changePrompt, graphRepairPrompt } from './generatePrompts.ts';
import { GenerationFailed, firstBlock, recording } from '../../authoring/ask.ts';
import type { AICall, Target } from '../host/api.ts';
import { messageOf } from '../../../graph/errors.ts';
import { definitionExample } from '../../../graph/files/definition.ts';
import { unsavableIds } from '../../../graph/files/flow.ts';
import { designs } from '../../../graph/authoring/nodes/registry.ts';
import type { Problem } from '../../../graph/wiring.ts';
import { problemsIn } from '../../../gui/authoring/check.ts';
import { completeGui } from '../../../gui/editor/complete.ts';
import { tableFor, tableLines } from '../../../graph/schedule.ts';

/** A value as JSON with every object's keys in one order: two that say the same compare equal. */
const canonical = (value: unknown): string => JSON.stringify(value, (_key, item: unknown) => (
  item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
    : item));

/** What a node says and holds, as a change could touch it: not where it stands, and not what only writing it needs. */
function said(node: unknown): string {
  try {
    const [parsed] = parseGraph({ nodes: [node], edges: [] }).nodes;
    const config = { ...parsed.config } as Record<string, unknown>;
    for (const key of WRITING_KEYS) delete config[key];
    return canonical([parsed.node_type, parsed.label, parsed.description, parsed.inputs, parsed.outputs, config]);
  } catch {
    // Not a node the route could read either: said once, where the document is parsed.
    return '';
  }
}

/**
 * *answer* with what it left out of *current* put back: the graph's name and
 * scheme, where each node it kept stands (the schedule) and the size it was drawn at, and
 * the GUI, when the answer says nothing of it. Left out, each fell to its
 * default -- a change to one node renamed the tool and moved every node into
 * the corner.
 *
 * And what only writing a node needs (`WRITING_KEYS`, its history above all)
 * is the project's, never the answer's: the model was not shown it, so each
 * node kept has its own back -- in the graphs nodes hold too -- and what the
 * answer says there is dropped. A node the change touched -- new, or different
 * in what it says or holds -- gets *entry* at the end of its history, as after
 * every ✨.
 */
function keptFrom(current: Graph, answer: unknown, entry: string): unknown {
  if (!answer || typeof answer !== 'object') return answer;
  const document = answer as { metadata?: object; nodes?: unknown; gui?: unknown };
  const before = new Map(current.nodes.map((node) => [node.id, node]));
  const nodes = Array.isArray(document.nodes)
    ? document.nodes.map((node: unknown) => keptNode(node && typeof node === 'object' ? before.get(String((node as { id?: unknown }).id)) : undefined, node, entry))
    : document.nodes;
  return {
    ...document, metadata: { ...current.metadata, ...(document.metadata ?? {}) }, nodes,
    ...((document as { edges?: unknown }).edges === undefined ? { edges: current.edges } : {}),
    ...(document.gui === undefined && current.gui ? { gui: current.gui } : {}),
    // How the cards stand is the person's: a node the change adds comes in at the left, and one it removes leaves (`tableFor`).
    ...(current.schedule ? { schedule: current.schedule } : {}),
  };
}

/**
 * One node of an answer, as `keptFrom` hands it on: *was* is the node of that id in the graph that was sent.
 *
 * The model was shown all a node says and holds, and told to keep what the change does not touch. So what it left out of
 * a node of the same kind is as it was: taken as deleted, a rename cost a node its code, its definitions and the files
 * beside them, at the next save.
 */
function keptNode(was: GraphNode | undefined, given: unknown, entry: string): unknown {
  if (!given || typeof given !== 'object') return given;
  const answered = given as Record<string, unknown>;
  const before = was && (answered.node_type === undefined || answered.node_type === was.node_type) ? was : undefined;
  const node = { ...before, ...answered } as Record<string, unknown> & GraphNode;
  const config = { ...before?.config, ...(answered.config && typeof answered.config === 'object' ? answered.config : {}) } as Record<string, unknown>;
  for (const key of WRITING_KEYS) delete config[key];
  if (was) {
    for (const key of ['position', 'width', 'height'] as const) if (node[key] === undefined) (node as Record<string, unknown>)[key] = was[key];
    for (const key of WRITING_KEYS) if (was.config[key] !== undefined) config[key] = was.config[key];
  }
  node.config = config as GraphNode['config'];
  const element = registry.node(String(node.node_type));
  const inside = element?.nestedGraph(node);
  if (element && inside) {
    const before = (was && registry.node(was.node_type)?.nestedGraph(was)) || parseGraph({ nodes: [], edges: [] });
    element.setNestedGraph(node, parseGraph(keptFrom(before, inside, entry)));
  }
  const keepsHistory = !!element?.texts(node).some((text) => text.field === 'history');
  if (keepsHistory && (!was || said(was) !== said(node))) config.history = withExchange(String(config.history ?? ''), entry);
  return node;
}

/**
 * The graph in what a model's answer parsed to -- itself, or what it wraps as "graph" -- with an id for every wire that
 * lacks one. Null where it names no node: `{}` or `{"error": …}` is no graph, and was taken as an empty one.
 */
function graphIn(answer: unknown): Record<string, unknown> | null {
  const outer = answer as { nodes?: unknown; graph?: unknown } | null;
  const document = (outer && outer.nodes === undefined && outer.graph ? outer.graph : outer) as Record<string, unknown> | null;
  if (!document || typeof document !== 'object' || !Array.isArray(document.nodes) || !document.nodes.length) return null;
  if (!Array.isArray(document.edges)) return document;
  return {
    ...document,
    edges: document.edges.map((edge: Record<string, unknown>) => (edge && typeof edge === 'object' && typeof edge.id !== 'string'
      ? { ...edge, id: `${edge.source_node_id}.${edge.source_port_id} -> ${edge.target_node_id}.${edge.target_port_id}` }
      : edge)),
  };
}

/** Why the document a model wrote cannot be taken, or '': it cannot be read, or -- where *current* could be saved -- it could not. */
function unusable(document: unknown, current: Graph | undefined): string {
  let read: Graph;
  try {
    read = parseGraph(document);
  } catch (error) {
    return `cannot be read as a graph (${messageOf(error)})`;
  }
  const [unsavable] = current && unsavableIds(current).length ? [] : unsavableIds(read);
  return unsavable ? `makes a graph that could not be saved -- ${unsavable.where}: ${unsavable.problem}` : '';
}

/** The nodes of *designed* a change of *current* left as they were: what they say and hold is the same. */
export function untouched(current: Graph | undefined, designed: Graph): Set<string> {
  const before = new Map((current?.nodes ?? []).map((node) => [node.id, said(node)]));
  return new Set(designed.nodes.filter((node) => before.get(node.id) === said(node)).map((node) => node.id));
}

/**
 * The problems `check` finds in *document* as the caller will hand it on: its GUI completed, its schedule placing the nodes it has
 * (one the answer adds comes in at the left, one it drops leaves) and, where the caller has the files written next (*strips*),
 * with the files it leaves out -- a model cannot put right what the caller drops, nor write the code that ✨ writes.
 */
const problemsOf = (document: unknown, current: Graph | undefined, strips: boolean): Problem[] => {
  const graph = parseGraph(structuredClone(document));
  completeGui(graph, registry, untouched(current, graph));
  if (graph.schedule) graph.schedule = tableLines(tableFor(graph.nodes, graph.edges, registry, graph.schedule));
  if (strips) withoutFilesToWrite(graph, current);
  const found = problemsIn(graph);
  return strips ? found.filter((one) => !one.problem.includes('code.js holds no code')) : found;
};

const keyOf = (one: Problem): string => `${one.where}|${one.problem}`;

/** Whether *second* has every node *first* has. */
function hasNodesOf(first: unknown, second: unknown): boolean {
  const ids = (document: unknown) => ((document as { nodes?: { id?: unknown }[] }).nodes ?? []).map((node) => String(node.id));
  const kept = new Set(ids(second));
  return ids(first).every((id) => kept.has(id));
}

/**
 * Ask for a whole Graph DSL document: one designed from *description* -- or,
 * given the graph there is (*current*), that graph changed as *description*
 * says, its ids and whatever the change does not touch kept. A graph with no
 * nodes yet is designed, under its name. The caller parses the document.
 *
 * What the model wrote is checked (`check`, which speaks to a model and spells out each repair), and a graph with problems
 * is put to it once more with them, as the code of a node is repaired with the evidence. The second answer is taken only
 * where it has fewer problems and every node the first had -- a repair puts a problem right, and does not drop what was asked
 * for --; a change answers for the problems it brought, not for the ones the graph had. *stripsFiles*: the caller has the files
 * written next (the editor), so a problem only a file has is not put to the model.
 */
export async function generateGraph(
  description: string, deps: { ai: AiService; target: Target; calls?: AICall[]; stripsFiles?: boolean }, current?: Graph,
): Promise<{ graph: unknown; explanation: string; calls: AICall[] }> {
  const calls: AICall[] = deps.calls ?? [];
  const ai = recording(deps.ai, calls);
  const prompt = current?.nodes.length
    ? changePrompt(current, description)
    : `Design a graph that does the following:\n${description}`;

  /** The graph the model's answer to *asked* is, with the explanation after it, and what it wrote; or why it is none. */
  const answered = async (asked: string): Promise<{ graph: unknown; explanation: string; written: string }> => {
    let raw: string;
    try {
      raw = await ai.complete({ prompt: asked, system: GRAPH_SYSTEM, ...deps.target });
    } catch (error) {
      throw new GenerationFailed(messageOf(error), calls);
    }
    // Read as every other answer is: a code node's body in the document may
    // write "```" into a string, and the block does not end there.
    const fenced = firstBlock(raw);
    const candidate = fenced ? fenced.code : raw.trim();
    let graph: unknown;
    try {
      graph = JSON.parse(candidate);
    } catch {
      // Said to whoever asked: what went wrong most often, and what to do. The transcript keeps the rest.
      throw new GenerationFailed(
        `The answer of ${deps.target.provider} / ${deps.target.model} was not a whole graph -- it may have been cut off, or the model is too small to write one. `
        + 'Try again, ask for less at once, or choose a larger model in ⚙ Settings (Google Gemini has a free tier).',
        calls,
      );
    }
    const document = graphIn(graph);
    const taken = document && current ? keptFrom(current, document, exchangeEntry(`Change of the graph: ${description}`, calls, new Date())) : document;
    const wrong = taken ? unusable(taken, current) : 'holds no node';
    if (wrong) {
      throw new GenerationFailed(`The answer of ${deps.target.provider} / ${deps.target.model} ${wrong}, so nothing was changed. Try again, or say it another way.`, calls);
    }
    return { graph: taken, explanation: fenced?.after ?? '', written: candidate };
  };

  const first = await answered(prompt);
  const strips = deps.stripsFiles === true;
  const had = new Set(current ? problemsOf(current, current, strips).map(keyOf) : []);
  const brought = (graph: unknown): Problem[] => problemsOf(graph, current, strips).filter((one) => !had.has(keyOf(one)));
  const found = brought(first.graph);
  if (found.length) {
    try {
      const second = await answered(graphRepairPrompt(prompt, first.written, found));
      if (brought(second.graph).length < found.length && hasNodesOf(first.graph, second.graph)) {
        return { graph: second.graph, explanation: second.explanation, calls };
      }
    } catch (error) {
      // What the repair could not be read as, or the model could not answer, leaves the first answer as it was.
      if (!(error instanceof GenerationFailed)) throw error;
    }
  }
  return { graph: first.graph, explanation: first.explanation, calls };
}

/**
 * Take out the definitions a model wrote that cannot be read -- JSON with a comment in it, a trailing comma -- and say which.
 * A tool that is handed over with a file nobody can read starts with a problem no one who only says what the nodes do can
 * mend; left empty, the file is the stub ✨ writes in place of (Auto generate, or the file's own chat).
 */
export function withoutUnreadableDefinitions(graph: Graph, current?: Graph): string[] {
  const said: string[] = [];
  const before = new Map((current?.nodes ?? []).map((node) => [node.id, node.config as Record<string, unknown>]));
  for (const node of graph.nodes) {
    for (const [key, file] of [['input_definition', 'input_example.js'], ['output_definition', 'output.js']] as const) {
      const text = String((node.config as Record<string, unknown>)[key] ?? '');
      // What a person wrote, and the change did not touch, is theirs: a comment in its example is no reason to delete it.
      if (!text.trim() || !('problem' in definitionExample(text)) || before.get(node.id)?.[key] === text) continue;
      delete (node.config as Record<string, unknown>)[key];
      said.push(`${file} of "${node.label || node.id}" could not be read and was left empty: Auto generate writes it.`);
    }
  }
  return said;
}

/**
 * A tool built from a sentence is the nodes, what each does, and how they are wired -- its spec. The files a model wrote with it
 * -- the code, the instructions, what each takes in and hands on -- were written together in one answer, and where two nodes
 * name what passes between them differently ("total_amount_eur" up, "total_amount" down) the run still goes through and says so
 * nowhere: a table of zeroes. They are taken out, so that ✨ writes them one node after the other, each from what the one before it
 * really hands on. A memory's fields are data, and stay.
 */
export function withoutWrittenFiles(graph: Graph): void {
  for (const node of graph.nodes) {
    const spec = designs.node(node.node_type)?.generation();
    if (!spec || spec.kind === 'data') continue;
    const config = node.config as Record<string, unknown>;
    for (const key of [spec.fields.body, 'input_definition', 'output_definition']) delete config[key];
  }
}

/**
 * What a caller that has the files written one after the other (the editor) leaves out of a graph a model wrote: the files of
 * a design from nothing, and the definitions that cannot be read -- said, as the notes that follow its explanation.
 */
export function withoutFilesToWrite(graph: Graph, current?: Graph): string[] {
  if (!current?.nodes.length) withoutWrittenFiles(graph);
  return withoutUnreadableDefinitions(graph, current);
}
