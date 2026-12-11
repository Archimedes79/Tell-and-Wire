import { describe, expect, it } from 'vitest';
import { parseGraph } from './graph.ts';
import { registry } from './nodes/registry.ts';
import { graphCallsModel } from './usesModel.ts';

const node = (id: string, node_type: string, config: Record<string, unknown> = {}) => ({
  id, node_type, label: id, description: '', inputs: [], outputs: [], config,
});
const calls = (...nodes: ReturnType<typeof node>[]) => graphCallsModel(parseGraph({ nodes, edges: [] }), registry);

describe('whether running a graph asks a model', () => {
  it('does for code that reaches the model by another name for its second parameter, by ["llm"] or by taking llm out of it', () => {
    const callsCode = (code: string) => calls(node('c', 'code', { code }));
    expect(callsCode('async function run(i, tools) { return { a: await tools.llm({ prompt: "x" }) }; }')).toBe(true);
    expect(callsCode('async function run(i, n) { return { a: await n["llm"]({ prompt: "x" }) }; }')).toBe(true);
    expect(callsCode('async function run(i, { llm }) { return { a: await llm({ prompt: "x" }) }; }')).toBe(true);
    expect(callsCode('async function run(i, { x, llm: ask }) { return { a: await ask({}) }; }')).toBe(true);
    expect(callsCode('function run(i) { return { llmCount: i.llmCount, words: "llm" }; }')).toBe(false);
  });

  it('does when the graph inside a subgraph does', () => {
    const inner = { nodes: [node('a', 'ai')], edges: [] };
    expect(calls(node('s', 'subgraph', { subgraph: inner }))).toBe(true);
    expect(calls(node('s', 'subgraph', { subgraph: { nodes: [], edges: [] } }))).toBe(false);
  });
});
