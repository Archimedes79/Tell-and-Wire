import { describe, it, expect } from 'vitest';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RUN_PORT } from '../../../graph/triggers.ts';
import { editorPart } from '../../editor/host/routes.ts';
import { stateFileOf } from '../project/folder.ts';
import { nodeFiles } from '../runtime/services.ts';
import { edge, graphOf, node } from '../runtime/test/fakes.ts';
import { serve } from './serve.ts';
import { wait } from './test/echo.ts';

/**
 * Taking a server down with work in it.
 *
 * The real sandbox: what has to be shown is that the child process a run
 * started is ended, not that a flag was set.
 */

const SLOW = 'async function run() { await new Promise((r) => setTimeout(r, 60000)); return { out: 1 }; }';
const post = (url: string, body: unknown) => fetch(url, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});
/** *graph* as a file of its own, in a folder of its own. */
async function graphFile(graph: unknown): Promise<string> {
  const graphPath = join(await mkdtemp(join(tmpdir(), 'shutdown-')), 'graph.json');
  await writeFile(graphPath, JSON.stringify(graph));
  return graphPath;
}

describe('shutting a server down', () => {
  it('ends the round a GUI started, refuses new work meanwhile, and closes', async () => {
    const graphPath = await graphFile({
      metadata: { name: 'slow' },
      nodes: [{ id: 'slow', node_type: 'code', inputs: [], outputs: [{ id: 'out', name: 'out' }], config: { code: SLOW } }],
      edges: [],
    });
    const { url, shutdown } = await serve({ graphPath, port: 0 });
    const { round_id } = await (await post(`${url}/api/runtime/rounds`, {})).json() as { round_id: string };
    await wait(300);

    const began = Date.now();
    const stopping = shutdown();
    // While the round winds down: a GUI may still look, nothing may start.
    const refused = await post(`${url}/api/runtime/rounds`, {});
    expect(refused.status).toBe(503);
    const seen = await (await fetch(`${url}/api/runtime/rounds/${round_id}`)).json() as { cancelled: boolean };
    expect(seen.cancelled).toBe(true);

    expect(await stopping).toEqual([]);
    expect(Date.now() - began).toBeLessThan(10_000);
    await expect(fetch(`${url}/api/runtime/session`)).rejects.toThrow();
  }, 30_000);

  it('starts what starts by itself once it listens, and keeps no clock after it is shut down', async () => {
    const graphPath = await graphFile(graphOf(
      [
        node('tick', 'start', { started_by: 'itself', on_start: true, every: '0.05' }, { out: ['data'] }),
        node('count', 'data', { data_value: { total: 0 } }),
        node('add', 'code', { code: 'function run(i) { return { next: i.n + 1 }; }' }, { in: ['n'], out: ['next'] }),
      ],
      [edge('n', 'count', 'total', 'add', 'n'), edge('next', 'add', 'next', 'count', 'total'), edge('go', 'tick', 'data', 'add', RUN_PORT)],
    ));
    const { url, shutdown } = await serve({ graphPath, port: 0 });
    // Nobody asks for a round: the server starts them.
    let rounds = 0;
    for (let waited = 0; rounds < 2 && waited < 15_000; waited += 50) {
      await wait(50);
      rounds = ((await (await fetch(`${url}/api/runtime/session`)).json()) as { rounds: number }).rounds;
    }
    expect(rounds).toBeGreaterThanOrEqual(2);

    expect(await shutdown()).toEqual([]);
    const roundsKept = async () => (JSON.parse(await readFile(stateFileOf(graphPath), 'utf8')) as { rounds: number }).rounds;
    const after = await roundsKept();
    await wait(300);
    expect(await roundsKept()).toBe(after);
  }, 30_000);

  it('holds a tool served beyond this machine to its own folder until it is shut down, and lets the person\'s own tool and editor read where they please', async () => {
    const outside = join(await mkdtemp(join(tmpdir(), 'shutdown-outside-')), 'notes.txt');
    await writeFile(outside, 'not for the network');
    const graphPath = await graphFile({ metadata: { name: 'quiet' }, nodes: [], edges: [] });

    const beyond = await serve({ graphPath, port: 0, host: '0.0.0.0' });
    try {
      await expect(nodeFiles.read(outside)).rejects.toThrow(/served beyond this machine/);
    } finally {
      await beyond.shutdown();
    }
    expect(await nodeFiles.read(outside)).toBe('not for the network');

    const here = await serve({ graphPath, port: 0 });
    expect(await nodeFiles.read(outside)).toBe('not for the network');
    await here.shutdown();

    const editor = await serve({ port: 0, host: '0.0.0.0', editor: editorPart(await mkdtemp(join(tmpdir(), 'shutdown-dist-'))) });
    expect(await nodeFiles.read(outside)).toBe('not for the network');
    await editor.shutdown();
  }, 30_000);
});
