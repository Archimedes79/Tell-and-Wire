import { describe, it, expect } from 'vitest';
import { parseGraph } from '../graph.ts';
import { routeProblems } from '../schedule.ts';
import { badPortTypes, graphFrom, unsavableIds, wireLine } from './flow.ts';

describe('the flow file', () => {
  it('writes a route after "via" in the flow and reads it back; a cell it cannot read is refused, and one a card stands in is a problem', () => {
    const nodes = { a: { kind: 'code' }, b: { kind: 'code' } };
    const flow = { name: 'x', wires: ['a.o -> b.i via B1 C1'] };
    const graph = graphFrom(flow, nodes, 'flow', 'nodes');
    expect(graph.edges[0]).toMatchObject({ id: 'a.o -> b.i', via: ['B1', 'C1'] });
    expect(wireLine(graph.edges[0])).toBe('a.o -> b.i via B1 C1');
    expect(() => graphFrom({ wires: ['a.o -> b.i via 2B'] }, nodes, 'flow', 'nodes')).toThrow(/not a cell/);
    // Said, not half read: a second "via" would have dropped the cells after it.
    expect(() => graphFrom({ wires: ['a.o -> b.i via B1 via C1'] }, nodes, 'flow', 'nodes')).toThrow(/more than one "via"/);
    const scheduled = { ...graph, schedule: ['a b'] };
    expect(routeProblems(scheduled).map((problem) => problem.problem)).toEqual(['It is drawn via B1, where node "b" stands.', 'It is drawn via C1, and the schedule has no such cell.']);
  });

  it('refuses to save what the files could not read back: a "via" standing apart in an id or a port, a port type that is none; and reads no such type', () => {
    const graphOf = (id: string, type?: string, edge?: [string, string]) => parseGraph({
      nodes: [{ id, node_type: 'code', inputs: [{ id: 'i', name: 'i', kind: 'input', ...(type ? { data_type: type } : {}), multi: false, required: false, description: '' }] }],
      edges: edge ? [{ id: 'w', source_node_id: id, source_port_id: edge[0], target_node_id: id, target_port_id: edge[1] }] : [],
    });
    const saved = (id: string, edge?: [string, string]) => unsavableIds(graphOf(id, 'any', edge)).length;
    // "a.o -> via x.i" splits at its " via ", as "a.p via -> b.i" does; a node called "via" is no trouble.
    expect([saved('via x'), saved('via'), saved('a', ['p via', 'i']), saved('a', ['o', 'i'])]).toEqual([1, 0, 1, 0]);
    // A type that is none is said apart from the ids; one left out is 'any', as the file reads it.
    expect(['string', 'text', undefined].map((type) => badPortTypes(graphOf('a', type)).length)).toEqual([1, 0, 0]);
    expect(() => graphFrom({ wires: [] }, { a: { kind: 'code', inputs: [{ port: 'i', type: 'string' }] } }, 'flow', 'nodes')).toThrow(/input "i" has the type "string"/);
  });
});
