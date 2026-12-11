// What the tests of the host stand a served tool on: a graph that echoes what a dropdown picked, a tool of it on a port of its own, and a sleep.
//
// In `test/`, which a deploy bundle and the downloadable package leave out. Nothing here is a test of its own: vitest only runs `*.test.ts`.
import { afterAll } from 'vitest';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serve, type Served } from '../serve.ts';
import { guiPart } from '../../gui/hooks.ts';

export const wait = (ms: number) => new Promise((wake) => setTimeout(wake, ms));

/** A port of a node, in a graph written as a file. */
export const port = (id: string, kind: 'input' | 'output', field?: string) => ({
  id, name: id, kind, data_type: 'any', multi: false, required: false, description: '', ...(field ? { field } : {}),
});

/** A dropdown that fires the start point "picked" and is sent with it; a box shows the end point "said". */
export const ECHO = {
  metadata: { name: 'Echo', description: 'Says what was picked.' },
  nodes: [
    { id: 'picked', node_type: 'start', label: 'Picked', config: {} },
    { id: 'say', node_type: 'code', inputs: [port('pick', 'input', 'pick')], outputs: [port('out', 'output')], config: { code: 'function run(i) { return { out: "picked " + i.pick }; }' } },
    { id: 'said', node_type: 'end', label: 'Said', inputs: [port('value', 'input')], config: {} },
  ],
  edges: [
    { id: 'p', source_node_id: 'picked', source_port_id: 'data', target_node_id: 'say', target_port_id: 'pick' },
    { id: 's', source_node_id: 'say', source_port_id: 'out', target_node_id: 'said', target_port_id: 'value' },
  ],
  gui: {
    blocks: [
      { id: 'pick', kind: 'select', label: 'Pick', options: 'a\nb', value: 'a', sends_to: ['picked'], fires: 'picked' },
      { id: 'shown', kind: 'text_io', mode: 'output', label: 'Shown', shows: 'said' },
    ],
  },
};

const served: Served[] = [];
afterAll(async () => { for (const one of served) await one.shutdown(); });

/** A tool serving the echo graph, or *graph*, from a file of its own: closed when the test file is done. */
export async function tool({ graph = ECHO as unknown, host, gui = true }: { graph?: unknown; host?: string; gui?: boolean } = {}): Promise<{ url: string; graphPath: string }> {
  const graphPath = join(await mkdtemp(join(tmpdir(), 'echo-')), 'echo.json');
  await writeFile(graphPath, JSON.stringify(graph));
  const one = await serve({ graphPath, port: 0, ...(gui ? { gui: guiPart } : {}), ...(host ? { host } : {}) });
  served.push(one);
  return { url: one.url, graphPath };
}
