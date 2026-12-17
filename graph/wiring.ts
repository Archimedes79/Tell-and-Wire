// Whether a graph's wiring holds together: every node its own id, every edge
// between two nodes that exist, on ports those nodes have.
//
// Asked by two readers, and they want different amounts. `check` lists all of
// it, a mistyped port included -- the ports are what a person reads to see what
// a node takes, and one that is not there is wrong however well the run goes.
//
// A run refuses to start on `fatalProblems` (and a schedule that cannot be
// followed, `scheduleProblems`) only, which is the shorter list on
// purpose. Values travel along edges and are keyed by the edge's port, not by
// what a node declared, so a graph written by hand with no ports declared runs
// correctly and must keep running. What is fatal is an edge to a node that is
// not there, which can only ever deliver nothing, and two nodes sharing an id.

import type { Graph, GraphNode, NodeResult, Port } from './graph.ts';
import type { Kinds } from './nodes/NodeDefinition.ts';
import { port } from './nodes/port.ts';
import { routeProblems, scheduleProblems } from './schedule.ts';
import { RUN_PORT } from './triggers.ts';

/**
 * One thing to fix: where it is, what it is, and what to do about it. *plain* is the same for a person who has not read the
 * guide, in words of the screen -- the editor says it first and keeps the exact words under "Details"; a model reads the exact ones.
 */
export interface Problem {
  where: string;
  problem: string;
  fix: string;
  plain?: string;
}

export const names = (ids: Iterable<string>): string => [...ids].map((id) => `"${id}"`).join(', ') || '(none)';

/** How a node that had nothing to do, because a wire it needs brought nothing, says so. */
export const NOTHING_ARRIVED = 'Nothing arrived';

/**
 * Where a run gave out: the first node that failed or, where none did, the first with nothing arriving on a wire it needs.
 * A gate kept shut by design, and what waits on it, is the graph doing what it says, and no stop. The one place that decides:
 * the executor makes the run's status of it, the round line and the report name the node by it.
 */
export function stoppedAt<T extends Pick<NodeResult, 'status' | 'messages'>>(results: readonly T[]): T | undefined {
  return results.find((one) => one.status === 'error')
    ?? results.find((one) => one.status === 'skipped' && !!one.messages?.[0]?.startsWith(NOTHING_ARRIVED));
}

/**
 * The value under *field* -- a path, `folder` or `file.content` -- of what
 * arrived: of a start point's package, one of the values its sender sent; of
 * anything else, a key of it. Nothing there is undefined: nothing arrived.
 * A text, a number or a list has no keys, and is itself the part asked for: a model
 * that wires a list on and names "pantry.ingredients" of it means the list.
 */
export function fieldOf(value: unknown, field: string): unknown {
  const isPackage = !!value && typeof value === 'object' && 'event' in value && 'values' in value;
  if (!isPackage && (!value || typeof value !== 'object' || Array.isArray(value))) return value;
  let at: unknown = isPackage ? (value as { values: unknown }).values : value;
  for (const key of field.split('.')) {
    if (!at || typeof at !== 'object') return undefined;
    at = (at as Record<string, unknown>)[key];
  }
  return at;
}

/**
 * How deep a graph may hold a graph.
 *
 * Not a technical ceiling -- nothing here recurses on the stack -- but the
 * depth past which a person has lost the thread, and the thing that ends a
 * graph that somehow came to hold itself.
 */
export const NESTING_LIMIT = 5;

/**
 * The output a node that catches its own failure grows: empty on success, the
 * reason otherwise. See `failureOutputs` in the executor.
 */
export const ERROR_PORT = 'error';

/**
 * That output as a port, for a node that lists it. Each kind says in its own
 * *description* what the reason is a reason for; the id, name and type are
 * the executor's and are spelled here only.
 */
export function errorOutput(description: string): Port {
  return port(ERROR_PORT, 'Error', 'output', 'text', false, description);
}

/** The ports *node* really has -- derived where its kind derives them, declared where a person names them. */
function portsOf(node: GraphNode, registry: Kinds): { inputs: Set<string>; outputs: Set<string>; derived: boolean } {
  const element = registry.node(node.node_type);
  let derived: ReturnType<NonNullable<typeof element>['derivedPorts']> = null;
  try {
    derived = element?.derivedPorts(node, registry) ?? null;
  } catch {
    // Settings too broken to derive from. The declared ports are the best guess left.
  }
  const ids = (ports: unknown): string[] => (Array.isArray(ports) ? ports : [])
    .map((port) => (port as { id?: unknown })?.id)
    .filter((id): id is string => typeof id === 'string');

  const inputs = new Set(ids(derived ? derived.inputs : node.inputs));
  const outputs = new Set(ids(derived ? derived.outputs : node.outputs));
  // The input every node has and none declares.
  inputs.add(RUN_PORT);
  if (element?.catchesErrors(node)) outputs.add(ERROR_PORT);
  return { inputs, outputs, derived: derived !== null };
}

/** Two nodes with one id, and edges that end nowhere: what a run cannot go ahead with. */
export function fatalProblems(graph: Graph): Problem[] {
  const problems: Problem[] = [];

  const seen = new Set<string>();
  const duplicated = new Set<string>();
  for (const node of graph.nodes) (seen.has(node.id) ? duplicated : seen).add(node.id);
  for (const id of duplicated) {
    problems.push({
      where: `node "${id}"`,
      problem: 'More than one node has this id.',
      fix: 'Give every node its own id, and point each edge at the one it means.',
    });
  }

  const ids = new Set(graph.nodes.map((node) => node.id));
  for (const edge of graph.edges) {
    for (const end of ['source', 'target'] as const) {
      const nodeId = end === 'source' ? edge.source_node_id : edge.target_node_id;
      if (ids.has(nodeId)) continue;
      problems.push({
        where: `edge "${edge.id}"`,
        problem: `Its ${end} is node "${nodeId}", and there is no such node.`,
        fix: `Point it at one of: ${names(ids)} -- or add the node.`,
      });
    }
  }
  return problems;
}

/** Everything `fatalProblems` finds, and the ports besides. */
export function wiringProblems(graph: Graph, registry: Kinds): Problem[] {
  const problems = fatalProblems(graph);

  const byId = new Map<string, GraphNode>();
  for (const node of graph.nodes) if (!byId.has(node.id)) byId.set(node.id, node);

  for (const edge of graph.edges) {
    for (const end of ['source', 'target'] as const) {
      const nodeId = end === 'source' ? edge.source_node_id : edge.target_node_id;
      const portId = end === 'source' ? edge.source_port_id : edge.target_port_id;
      const where = `edge "${edge.id}"`;
      const node = byId.get(nodeId);
      // Reported already, and an unknown node type has no ports to be wrong about.
      if (!node || !registry.node(node.node_type)) continue;
      const ports = portsOf(node, registry);
      const side = end === 'source' ? ports.outputs : ports.inputs;
      if (side.has(portId)) continue;
      const kind = end === 'source' ? 'output' : 'input';
      const listed = names([...side].filter((id) => id !== RUN_PORT));
      problems.push({
        where,
        problem: `Its ${end} port "${portId}" is not an ${kind} of node "${nodeId}".`,
        fix: ports.derived
          ? `The ports of ${/^[aeiou]/.test(node.node_type) ? 'an' : 'a'} ${node.node_type} node are derived from its settings, not from what the document declares. `
            + `Its ${kind}s are: ${listed}. Wire to one of those, or change the settings that produce them.`
          : `Its ${kind}s are: ${listed}. Wire to one of those, or declare "${portId}" in the node's ${kind}s.`,
      });
    }
  }
  problems.push(...scheduleProblems(graph, registry), ...routeProblems(graph));
  return problems;
}

/** *problems* as one message, for a run that will not start. */
export function unrunnable(problems: Problem[]): string {
  return ['The graph cannot run:', ...problems.map((p) => `- ${p.where}: ${p.problem} ${p.fix}`)].join('\n');
}
