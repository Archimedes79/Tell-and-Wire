import { describe, it, expect } from 'vitest';
import type { GraphNode } from '../../../../../graph/graph.ts';
import type { AiRequest, Runtime } from '../../../../../graph/nodes/Runtime.ts';
import { runners } from '../registry.ts';
import { nodeCode } from '../../services.ts';
import { quietRuntime } from '../../test/fakes.ts';
import { assemblePrompt } from './prompt.ts';

/**
 * `node.llm`: a body asking the process that holds the keys for a model call.
 *
 * The real sandbox throughout -- what is tested is a body in another process
 * asking this one for a model call, and a fake runner would test nothing.
 */

const port = (id: string, kind: 'input' | 'output') =>
  ({ id, name: id, kind, data_type: 'any' as const, multi: false, required: false, description: '' });

const codeNode = (code: string): GraphNode => ({
  id: 'ask', node_type: 'code', label: 'Ask', description: '', position: { x: 0, y: 0 },
  inputs: [port('text', 'input')], outputs: [port('output', 'output')], config: { code },
});

function recording(reply: (request: AiRequest) => string = () => 'an answer'): Runtime & { asked: AiRequest[] } {
  const asked: AiRequest[] = [];
  return {
    asked,
    ...quietRuntime({ code: nodeCode, ai: { complete: async (request) => { asked.push(request); return reply(request); } } }),
  };
}

const code = runners.node('code')!;

describe('the request of an ai node', () => {
  it('sends one input as it is, and under its name where the instructions quote that name', () => {
    expect(assemblePrompt('Summarize the story.', { folder: 'Once.' }).user).toBe('Once.');
    // "Summarize "Folder"" with the story alone was answered "Folder".
    expect(assemblePrompt('Summarize in one sentence: "Folder"', { folder: 'Once.' }).user).toBe('Folder:\nOnce.');
    expect(assemblePrompt('Compare "a" and "b".', { a: 1, b: 2 }).user).toBe('a:\n1\n\nb:\n2');
    // A key in an example of the output is not the input being named.
    expect(assemblePrompt('Answer as module.exports = { "text": "" };', { text: 'Once.' }).user).toBe('Once.');
  });
});

describe('a code node', () => {
  it('may ask a model, on the graph\'s default, and it may ask only so often', async () => {
    const runtime = recording(() => 'forty-two');
    const node = codeNode('async function run(i, node) { return { output: await node.llm({ prompt: "What is " + i.text + "?" }) }; }');
    expect(await code.execute(node, { text: '6 x 7' }, runtime)).toEqual({ output: 'forty-two' });
    expect(runtime.asked[0]).toMatchObject({ prompt: 'What is 6 x 7?', provider: 'default', system: '' });

    // Told when it has asked as often as it may, instead of spending a budget.
    const capped = { ...recording(), llmCallsPerBody: 3 };
    const looping = codeNode('async function run(i, node) { for (;;) await node.llm({ prompt: "again" }); }');
    await expect(code.execute(looping, { text: 'x' }, capped)).rejects.toThrow(/asked the model 3 times/);
    expect(capped.asked).toHaveLength(3);
  }, 30_000);
});
