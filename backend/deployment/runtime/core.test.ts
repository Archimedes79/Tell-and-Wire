import { describe, it, expect, vi } from 'vitest';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { localCore } from './localCore.ts';
import { processCore, serveCore } from './stdio.ts';
import type { CoreAnswer, CoreEvent } from './protocol.ts';
import { loadGraph } from '../project/folder.ts';
import { readKeptRounds } from '../../editor/project/keptRounds.ts';
import { eventOf } from '../../../graph/interface.ts';
import { registry } from '../../../graph/nodes/registry.ts';
import type { GraphNode } from '../../../graph/graph.ts';
import { edge, graphOf, quietRuntime } from './test/fakes.ts';

/**
 * The graph core: what the host asks of whatever runs its graphs, in its
 * own process or as a program of its own -- the same answers either way.
 */

const node = (id: string, type: string, config: Record<string, unknown> = {}, inputs: string[] = [], outputs: string[] = []): GraphNode => ({
  id, node_type: type as GraphNode['node_type'], label: id, description: '', position: { x: 0, y: 0 }, config,
  inputs: inputs.map((port) => ({ id: port, name: port, kind: 'input', data_type: 'any', multi: false, required: false, description: '' })),
  outputs: outputs.map((port) => ({ id: port, name: port, kind: 'output', data_type: 'any', multi: false, required: false, description: '' })),
});

/** A start point a call starts, a code node that counts, an end point: what one round goes through. */
const counting = graphOf([
  node('go', 'start', { started_by: 'call', values: { text: 'a b c' } }),
  node('count', 'code', { code: 'count' }, ['text'], ['words']),
  node('result', 'end', {}, ['value']),
], [edge('e1', 'go', 'data', 'count', 'text'), edge('e2', 'count', 'words', 'result', 'value')]);
counting.nodes[1].inputs[0].field = 'text';

const counter = localCore({
  runtime: (report) => quietRuntime({
    report,
    code: { run: async (_body, inputs) => ({ words: String(inputs.text).split(' ').length }) },
  }),
});

const BACKEND_MAIN = fileURLToPath(new URL('../../cli/main.ts', import.meta.url));

describe('a graph core', () => {
  it('runs a round: says first how many nodes it runs, hands back what every node keeps and was left holding, and keeps nothing of one that was stopped', async () => {
    const events: CoreEvent[] = [];
    const ended = await counter.round({ graph: counting, trigger: { node_id: 'go', port_id: 'data' } }, (event) => events.push(event));
    expect(events[0]).toEqual({ type: 'plan', total: 3 });
    // Progress ends at its total: every node counted is reported done, and one handed its answer is not counted.
    const done = (list: CoreEvent[]) => list.filter((event) => event.type === 'node_done').length;
    expect(done(events)).toBe(3);
    const handed: CoreEvent[] = [];
    await counter.round({ graph: counting, trigger: null, given: { go: { data: { event: null, values: { text: 'a' } } } } }, (event) => handed.push(event));
    expect(handed[0]).toEqual({ type: 'plan', total: 2 });
    expect(done(handed)).toBe(2);
    expect(ended.result.status).toBe('success');
    expect(ended.result.node_results.find((one) => one.node_id === 'count')?.outputs).toEqual({ words: 3 });
    expect(ended.nodes.go).toEqual({ values: { text: 'a b c' } });
    expect(Object.keys(ended.held)).toEqual(expect.arrayContaining(['count']));
    // The graph it was handed is not changed: it ran a copy.
    expect(counting.nodes[0].config.values).toEqual({ text: 'a b c' });

    // A round that was stopped keeps nothing.
    const stop = new AbortController();
    stop.abort();
    const fresh = localCore({ runtime: (report) => quietRuntime({ report, code: { run: async () => ({ words: 1 }) } }) });
    const stopped = await fresh.round({ graph: counting, trigger: null }, undefined, stop.signal);
    expect(stopped.result.status).toBe('cancelled');
    expect(stopped.held).toEqual({});
  });
});

describe('a graph core as a program of its own', () => {
  it('answers over two streams, one JSON object a line: events, then the reply -- or the error', async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const served = serveCore(counter, input, output);
    const answers: CoreAnswer[] = [];
    output.on('data', (chunk: Buffer) => { for (const line of chunk.toString().split('\n').filter(Boolean)) answers.push(JSON.parse(line) as CoreAnswer); });
    input.write(`${JSON.stringify({ id: 1, op: 'round', graph: counting, trigger: { node_id: 'go', port_id: 'data' } })}\n`);
    input.write(`${JSON.stringify({ id: 2, op: 'nonsense' })}\n`);
    // Until both are answered, not for as long as a fast machine takes.
    await vi.waitFor(() => expect([1, 2].every((id) => answers.some((one) => one.id === id && ('reply' in one || 'error' in one)))).toBe(true), { timeout: 10_000 });
    input.end();
    await served;
    expect(answers.find((one) => one.id === 1 && 'event' in one)).toEqual({ id: 1, event: { type: 'plan', total: 3 } });
    const reply = answers.find((one) => one.id === 1 && 'reply' in one) as { reply: { result: { status: string } } };
    expect(reply.reply.result.status).toBe('success');
    expect(answers.find((one) => one.id === 2)).toMatchObject({ id: 2, error: expect.stringMatching(/^No operation "nonsense"/) });
  });

  it('replays a kept round as the core in this process does: `node backend/cli/main.ts core`', async () => {
    const project = fileURLToPath(new URL('../../../examples/nested_statistics', import.meta.url));
    const [{ round: kept }] = await readKeptRounds(project);
    const graph = await loadGraph(project);
    const trigger = eventOf(graph, kept!.event, registry);
    const asked = { graph, trigger, given: kept!.given, offline: true };
    const own = await localCore().round(asked);
    const program = processCore(process.execPath, [BACKEND_MAIN, 'core']);
    try {
      expect((await program.hello()).language).toBe('javascript');
      const there = await program.round(asked);
      expect(there.result.status).toBe(own.result.status);
      expect(there.result.node_results.map((one) => [one.node_id, one.status, one.outputs]))
        .toEqual(own.result.node_results.map((one) => [one.node_id, one.status, one.outputs]));
    } finally {
      await program.close();
    }
  }, 30_000);
});

describe('the host\'s half of a core program', () => {
  /** A core of a few lines, for what the real one never does: *answer* says what it replies to each request. */
  const fake = (answer: string) => {
    const script = join(mkdtempSync(join(tmpdir(), 'core-')), 'core.cjs');
    writeFileSync(script, `require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const request = JSON.parse(line);
  ${answer}
});
`);
    return processCore(process.execPath, [script], { helloMs: 1500 });
  };

  const slow = graphOf([
    node('go', 'start', { started_by: 'call', values: {} }),
    node('wait', 'code', { code: 'async function run() { await new Promise((done) => setTimeout(done, 20000)); return { words: 1 }; }' }, ['in'], ['words']),
  ], [edge('e', 'go', 'data', 'wait', 'in')]);

  it('stops a round going in the program, and one stopped before it was even asked', async () => {
    const program = processCore(process.execPath, [BACKEND_MAIN, 'core']);
    try {
      const stop = new AbortController();
      const began = Date.now();
      setTimeout(() => stop.abort(), 800);
      const stopped = await program.round({ graph: slow, trigger: { node_id: 'go', port_id: 'data' } }, undefined, stop.signal);
      expect(stopped.result.status).toBe('cancelled');
      expect(Date.now() - began).toBeLessThan(10_000);
      const already = new AbortController();
      already.abort();
      expect((await program.round({ graph: slow, trigger: { node_id: 'go', port_id: 'data' } }, undefined, already.signal)).result.status).toBe('cancelled');
    } finally {
      await program.close();
    }
  }, 30_000);

  it.skipIf(process.platform !== 'win32')('starts a .cmd core whose path and argument hold a space', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'core '));
    const script = join(folder, 'core.cjs');
    writeFileSync(script, `require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const request = JSON.parse(line);
  process.stdout.write(JSON.stringify({ id: request.id, reply: { protocol: 1, language: 'x', core: process.argv[2] } }) + '\\n');
});
`);
    const shim = join(folder, 'run.cmd');
    writeFileSync(shim, `@"${process.execPath}" "${script}" %*\r\n`);
    const program = processCore(shim, ['--name=a b']);
    try {
      expect((await program.hello()).core).toBe('--name=a b');
    } finally {
      await program.close();
    }
  }, 20_000);

  it('refuses a program that speaks another protocol or does not answer, and says one that ended under a request', async () => {
    const other = fake("process.stdout.write(JSON.stringify({ id: request.id, reply: { protocol: 99, language: 'x', core: 'x' } }) + '\\n');");
    await expect(other.hello()).rejects.toThrow(/speaks protocol 99; this host speaks 1/);
    await other.close();
    const silent = fake('');
    await expect(silent.forget()).rejects.toThrow(/did not answer "hello" within 1.5 s/);
    await silent.close();
    const dies = fake(`
      if (request.op === 'hello') process.stdout.write(JSON.stringify({ id: request.id, reply: { protocol: 1, language: 'x', core: 'dies' } }) + '\\n');
      else if (request.op === 'forget') process.exit(3);
      else process.stdout.write(JSON.stringify({ id: request.id, reply: null }) + '\\n');`);
    await expect(dies.forget()).rejects.toThrow(/ended \(exit code 3\)/);
    // The next request starts it again.
    expect((await dies.hello()).core).toBe('dies');
    await dies.close();
  }, 20_000);
});
