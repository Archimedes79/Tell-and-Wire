// Pull, as the editor does it: what feeds each input of a node, and what each
// output of it is written into where that is a memory, read off the graph
// (`graph/editor/pull.ts` has the files those make).
//
// For each wired input: the node it comes from says what it hands on -- its
// output.js, the type and what it is -- and a run of what comes before the node
// says what really arrives: the example, one item of it where the node runs per
// item, and the text of the file where the input reads one. Where nothing was
// run, the example in that output.js stands in, or what a node holds -- not for
// an input that reads a file: a path is no example of its text -- and without
// any the input is typed by what it is and has no example.

import type { Graph, GraphNode, Wire } from '../../document/graph';
import { call } from '../../api/client';
import { NODE_BUILDERS } from '../../elements/registry';
import { definitionExample, definitionsIn, typedefProperties } from '../../../../graph/files/definition.ts';
import { typeOfValue, type PulledPort } from '../../../../graph/editor/pull.ts';
import { filePorts } from '../../../../graph/fileInputs.ts';
import { readingWires } from '../../../../graph/order.ts';
import { graphEdge } from '../../document/model/wires';
import { RUN_PORT } from '../../../../graph/triggers.ts';
import { messageOf } from '../../../../graph/errors.ts';
import { ERROR_PORT, fieldOf } from '../../../../graph/wiring.ts';
import { registry } from '../../../../graph/nodes/registry.ts';
import { designs } from '../../../../graph/authoring/nodes/registry.ts';
import { firstPath } from './exampleFile';
import { runsPerItem } from './perItem';
import { textAsRun } from './readAsRun';

/** Whether any input of *node* is wired: there is something to pull. */
export const pullable = (node: GraphNode, edges: Wire[]): boolean =>
  node.inputs.some((port) => edges.some((edge) => edge.target === node.id && edge.targetHandle === port.id));

/**
 * The nodes before *node* that ask a model when they run: a pull runs them, and it is said so. *columns*: where the nodes stand in the
 * schedule, which says which wires read a memory, as a run takes them.
 */
export function modelsBefore(node: GraphNode, nodes: GraphNode[], edges: Wire[], columns?: ReadonlyMap<string, number>): GraphNode[] {
  // A wire that reads a memory brings what it held, not what runs before.
  const saved = edges.map((edge, at) => graphEdge(edge, at));
  const reads = readingWires(nodes, saved, registry, columns);
  const cut = new Set(edges.filter((_, at) => reads.has(saved[at].id)));
  const seen = new Set([node.id]);
  const asking: GraphNode[] = [];
  for (const queue = [node.id]; queue.length;) {
    const at = queue.shift()!;
    for (const edge of edges) {
      // Checked as each wire is taken: two wires from one node are one node.
      if (edge.target !== at || seen.has(edge.source) || cut.has(edge)) continue;
      seen.add(edge.source);
      const source = nodes.find((candidate) => candidate.id === edge.source);
      if (!source) continue;
      if (designs.node(source.node_type)?.asksModel(source as never)) asking.push(source);
      queue.push(source.id);
    }
  }
  return asking;
}

/** What came of running what feeds a node: what arrived at its inputs, the text of the files its inputs read -- and which could not be read -- or why it could not be run. */
export interface Arrived {
  inputs: Record<string, unknown>;
  texts: Record<string, string>;
  /** The inputs whose file could not be read, and why. */
  unread: Record<string, string>;
  error: string | null;
  /** What else is to be known of where the examples came from: said with the pull. */
  doubts?: string[];
}

/**
 * What arrives at *node*, from a run of what comes before it on *graph*'s
 * example data -- the node itself is not run -- and the files its inputs read,
 * read as a run reads them. A run that fails, or a file that cannot be read, is
 * not fatal: the pull goes on without it, and says so (`Arrived`).
 */
export async function arrivedAt(node: GraphNode, graph: Graph): Promise<Arrived> {
  const got = await call('nodeInputs', { ...graph, node_id: node.id });
  if (got.error) return { inputs: {}, texts: {}, unread: {}, error: got.error };
  const texts: Record<string, string> = {};
  const unread: Record<string, string> = {};
  for (const port of filePorts(node, registry)) {
    const path = firstPath(got.inputs[port]);
    if (!path) continue;
    try {
      texts[port] = await textAsRun(path);
    } catch (error) {
      unread[port] = messageOf(error);
    }
  }
  return { inputs: got.inputs, texts, unread, error: null, doubts: got.doubts };
}

/** Whether *value* is nothing to show a node: absent, or an empty text, list or object. */
const blank = (value: unknown): boolean => value === undefined || value === null
  || (typeof value === 'string' ? !value.trim() : typeof value === 'object' && !Object.keys(value).length);

/**
 * *arrived*, with what the *last* run handed *node* where the run for this pull
 * brought nothing -- and which inputs that is (`fromLast`). A message typed on
 * the GUI is sent once and its box is empty again, so only the run it was sent
 * with had it. Not for an input that reads a file: a run keeps its path.
 */
export function withLastRun(node: GraphNode, arrived: Arrived, last: Record<string, unknown> | undefined): Arrived & { fromLast: string[] } {
  const reads = new Set(filePorts(node, registry));
  const fromLast = node.inputs.map((port) => port.id).filter((id) => !reads.has(id) && blank(arrived.inputs[id]) && !blank(last?.[id]));
  return { ...arrived, fromLast, inputs: { ...arrived.inputs, ...Object.fromEntries(fromLast.map((id) => [id, last?.[id]])) } };
}

/** The wired inputs of *node* whose example is there and says nothing: what is written against it is written against nothing. */
export function emptyExamples(node: GraphNode, ports: PulledPort[], edges: Wire[]): string[] {
  const wired = new Set(edges.filter((edge) => edge.target === node.id).map((edge) => edge.targetHandle));
  return ports.filter((port) => wired.has(port.id) && port.example !== undefined && blank(port.example)).map((port) => port.id);
}

/** The inputs of *node* as a pull writes them (`inputFile`), from what *arrived* of a run before it. */
export function pulledPorts(node: GraphNode, nodes: GraphNode[], edges: Wire[], arrived: Pick<Arrived, 'inputs' | 'texts'>): PulledPort[] {
  const reads = new Set(filePorts(node, registry));
  const perItem = runsPerItem(node);
  return node.inputs.map((port) => {
    const wire = edges.find((edge) => edge.target === node.id && edge.targetHandle === port.id);
    const source = wire && nodes.find((candidate) => candidate.id === wire.source);
    const out = wire?.sourceHandle || 'output';
    const said = source ? definitionsIn(source).output : '';
    const property = typedefProperties(said, 'Output').find((one) => one.id === out);
    const stated = definitionExample(said);
    // What a memory holds, filled (`example.json`): a run only shows how it starts.
    const held = source ? NODE_BUILDERS[source.node_type]?.restingValue(source, out) : undefined;
    // An input that takes one field of it is shown that field: how a loop reads a memory's field.
    const own = held !== undefined && port.field ? fieldOf(held, port.field) : held;
    // A node that runs per item states one answer in its output.js, and hands on the list of them -- on every output but the one
    // that says why it failed, marked a list or not: that is what a run does (`mergeBatchOutputs`).
    const listed = !!source && runsPerItem(source) && out !== ERROR_PORT;
    const answer = 'example' in stated ? stated.example[out] : undefined;
    const stands = (listed && answer !== undefined ? [answer] : answer) ?? own;
    const reading = reads.has(port.id);
    const one = perItem && port.multi;
    // A path the node before it states is no example of the text of the file it names.
    let example = reading ? arrived.texts[port.id] : own ?? arrived.inputs[port.id] ?? stands;
    // A call of a node that runs per item is handed one item of what arrives.
    if (one && Array.isArray(example)) example = example[0];
    const typed = property?.type && listed && !one ? `Array<${property.type}>` : property?.type;
    return {
      id: port.id,
      type: reading ? 'string' : typed ?? typeOfValue(example),
      description: reading ? 'the content of the file the path names (the input reads it)' : property?.description || port.description?.trim() || '',
      example,
    };
  });
}

/**
 * What *node*'s output *port* is written into, where that is a field of a
 * memory node: the field and the example it holds -- what a write to it is
 * shaped as. A memory is the one thing wired after a node that says what it
 * wants exactly, with a value.
 */
function writtenTo(node: GraphNode, port: string, nodes: GraphNode[], edges: Wire[]): { memory: GraphNode; field: string; example: unknown } | undefined {
  for (const edge of edges) {
    if (edge.source !== node.id || (edge.sourceHandle || 'output') !== port || !edge.targetHandle || edge.targetHandle === RUN_PORT) continue;
    const memory = nodes.find((candidate) => candidate.id === edge.target);
    if (memory && registry.node(memory.node_type)?.isMemory) {
      return { memory, field: edge.targetHandle, example: NODE_BUILDERS[memory.node_type]?.restingValue(memory, edge.targetHandle) };
    }
  }
  return undefined;
}

/**
 * The wired inputs of *node* a run brought nothing for, whose example is therefore the one the node before it states in its
 * output.js and not what really arrives: said with the pull, so that an example is not taken for proof that the node before
 * it works. Not what a memory holds -- that is what it holds -- and not a file's text.
 */
export function onlyStated(node: GraphNode, ports: PulledPort[], nodes: GraphNode[], edges: Wire[], arrived: Pick<Arrived, 'inputs'>): string[] {
  const reads = new Set(filePorts(node, registry));
  const fromNode = (port: string) => {
    const wire = edges.find((edge) => edge.target === node.id && edge.targetHandle === port);
    const source = wire && nodes.find((candidate) => candidate.id === wire.source);
    return !!source && !registry.node(source.node_type)?.isMemory;
  };
  return ports
    .filter((port) => port.example !== undefined && !reads.has(port.id) && (arrived.inputs[port.id] === undefined || arrived.inputs[port.id] === null) && fromNode(port.id))
    .map((port) => port.id);
}

/** Nothing was run: what a pull has where only what the nodes before say they hand on is read. */
const NOT_RUN: Arrived = { inputs: {}, texts: {}, unread: {}, error: null };

/**
 * The inputs of *node* read off what the nodes before it say they hand on (the example in their output.js), with nothing run --
 * or undefined where that leaves a wired input without an example: one that reads a file, or takes what a start point sends.
 * A node written after a model is written against what that model is held to, not against a guess of it: a guess names the
 * keys otherwise, and the tool runs through with nothing in its table.
 */
export function statedPorts(node: GraphNode, nodes: GraphNode[], edges: Wire[]): PulledPort[] | undefined {
  const ports = pulledPorts(node, nodes, edges, NOT_RUN);
  return pullGap(node, ports, edges, NOT_RUN) ? undefined : ports;
}

/**
 * The outputs of *node* as a pull writes them (`outputFile`), read off the
 * memory each goes into -- or nothing, where one does not go into a memory:
 * what a node hands on to others is for its text and ✨ to say. The type is
 * the field's, and the example the value it holds filled.
 */
export function pulledOutputs(node: GraphNode, nodes: GraphNode[], edges: Wire[]): PulledPort[] | undefined {
  const outputs = node.outputs.filter((port) => port.id !== ERROR_PORT);
  const ports: PulledPort[] = [];
  for (const port of outputs) {
    const into = writtenTo(node, port.id, nodes, edges);
    if (!into) return undefined;
    ports.push({
      id: port.id,
      type: typeOfValue(into.example),
      description: `The new value of "${into.field}" of ${into.memory.label || into.memory.id}`,
      example: into.example,
    });
  }
  return ports.length ? ports : undefined;
}

/** Whether every output of *node* is written into a memory: there is something to pull. */
export const pullableOutput = (node: GraphNode, nodes: GraphNode[], edges: Wire[]): boolean => pulledOutputs(node, nodes, edges) !== undefined;

/**
 * What a pull of *node*'s input could not find, in a sentence that follows
 * "input_example.js pulled, but": no example from a run, or none for a wired input --
 * or '' where every wired input has one. What is written after it is written
 * against it, and against none is written against nothing.
 */
export function pullGap(node: GraphNode, ports: PulledPort[], edges: Wire[], arrived: Arrived): string {
  if (arrived.error) {
    // An example may be there all the same: the one the node before states in its output.js, which is no sign that it works.
    return ports.some((port) => port.example !== undefined)
      ? `a run of what feeds it failed: ${arrived.error}. An example in it may be the one output.js states, not what was made.`
      : `there is no example from a run: ${arrived.error}`;
  }
  const wired = new Set(edges.filter((edge) => edge.target === node.id).map((edge) => edge.targetHandle));
  const bare = ports.filter((port) => port.example === undefined && wired.has(port.id)).map((port) => port.id);
  if (!bare.length) return '';
  // Only the files of the inputs that are bare: another input's file that could not be read is not why these have no example.
  const unread = bare.map((id) => arrived.unread[id]).filter((why) => typeof why === 'string');
  const why = unread.length ? `the file it reads could not be read: ${unread.join('; ')}` : 'nothing has come through what feeds it yet';
  return `there is no example for ${bare.map((id) => `"${id}"`).join(', ')} yet: ${why}. Choose a file or type something on the GUI, or give the start point an example, then press Pull again.`;
}
