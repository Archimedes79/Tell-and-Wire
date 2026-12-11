import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { editorRoutes } from './routes.ts';
import { Refusal } from '../../deployment/host/http.ts';
import { forgetSeen, loadGraph } from '../../deployment/project/folder.ts';
import type { Graph } from '../../../graph/graph.ts';

/** The editor's Save and Save as, as the page calls them. */

const routes = editorRoutes();
const loopback = { loopback: true } as never;
let dir = '';

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'tell-and-wire-save-'));
});

afterEach(async () => {
  forgetSeen();
  await rm(dir, { recursive: true, force: true });
});

/** A graph of one end point, called *name*. */
const graph = (name: string): Graph => ({
  metadata: { name, description: '', gui_scheme: 'night' },
  nodes: [{ id: 'result', node_type: 'end', label: name, description: '', position: { x: 0, y: 0 }, inputs: [], outputs: [], config: {} }],
  edges: [],
}) as Graph;

const save = async (path: string, saved: Graph, replace?: boolean) => routes.saveGraph!({ path, graph: saved, ...(replace === undefined ? {} : { replace }) }, loopback);

describe('deploying a graph that cannot be handed on', () => {
  it('is the graph\'s fault (422), not the server\'s', async () => {
    const empty = { ...graph('Empty'), nodes: [] };
    const refused = await Promise.resolve(routes.bundle!({ graph: empty }, loopback)).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(Refusal);
    expect((refused as Refusal).status).toBe(422);
  });
});

describe('saving onto a graph that is there', () => {
  it('refuses unless the page says it replaces it: Save as onto a project\'s name replaced it, and said "Saved"', async () => {
    const tool = join(dir, 'word_stats');
    await save(tool, graph('Word stats'));
    const refused = await save(tool, graph('Other')).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(Refusal);
    expect((refused as Refusal).status).toBe(409);
    expect((refused as Refusal).extra).toEqual({ taken: true });
    expect((await loadGraph(tool)).metadata.name).toBe('Word stats');

    // Said so -- Save, or Save as after the person said replace it -- it is written.
    await save(tool, graph('Other'), true);
    expect((await loadGraph(tool)).metadata.name).toBe('Other');

    // Saved as another, a project takes along what it holds beside its graph: its own page, its kept rounds.
    await mkdir(join(tool, 'frontend'), { recursive: true });
    await writeFile(join(tool, 'frontend', 'index.html'), '<title>Mine</title>');
    await routes.saveGraph!({ path: join(dir, 'copy'), graph: graph('Copy'), from: tool }, loopback);
    expect(await readFile(join(dir, 'copy', 'frontend', 'index.html'), 'utf8')).toBe('<title>Mine</title>');
  });
});

describe('designing a graph', () => {
  it('asks nothing of a model for a description that says nothing', async () => {
    for (const description of ['', '  ', undefined]) {
      const refused = await Promise.resolve(routes.generateGraph!({ description } as never, loopback)).catch((error: unknown) => error);
      expect(refused).toMatchObject({ status: 400, message: 'Say what the graph should do.' });
    }
  });
});

describe('pulling what would arrive at a node', () => {
  it('says what is to be known of where it came from: a node that was not run again, and one whose result does not fit', async () => {
    const pulled = await save(join(dir, 'pull'), graph('x')).then(() => ({
      metadata: { name: 'p', description: '', gui_scheme: 'night' },
      nodes: [
        { id: 'go', node_type: 'start', label: 'Go', config: { started_by: 'gui' } },
        {
          id: 'made', node_type: 'code', label: 'Made',
          inputs: [{ id: 'x', name: 'x', kind: 'input', data_type: 'any' }], outputs: [{ id: 'n', name: 'n', kind: 'output', data_type: 'any' }],
          config: { code: 'function run() { return { n: "one" }; }', output_definition: 'module.exports = { "n": 1 };' },
        },
        { id: 'after', node_type: 'code', label: 'After', inputs: [{ id: 'n', name: 'n', kind: 'input', data_type: 'any' }], outputs: [], config: {} },
      ],
      edges: [
        { id: 'a', source_node_id: 'go', source_port_id: 'data', target_node_id: 'made', target_port_id: 'x' },
        { id: 'b', source_node_id: 'made', source_port_id: 'n', target_node_id: 'after', target_port_id: 'n' },
      ],
    }) as unknown as Graph);
    const pull = () => routes.nodeInputs!({ ...pulled, node_id: 'after' } as never, loopback) as Promise<{ doubts?: string[] }>;
    expect((await pull()).doubts).toEqual([expect.stringContaining('"Made": Does not fit its output.js')]);
    expect((await pull()).doubts).toEqual([expect.stringContaining('"Made" was not run again')]);
  });
});
