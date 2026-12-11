import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { editorRoutes } from './routes.ts';
import { Download, Refusal } from '../../deployment/host/http.ts';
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

/** The entries of a zip as its central directory lists them: the name, the system it says it was made on, the Unix mode. */
function centralDirectory(archive: Buffer): { path: string; madeBy: number; mode: number }[] {
  const end = archive.length - 22;
  let at = archive.readUInt32LE(end + 16);
  const found = [];
  for (let n = archive.readUInt16LE(end + 10); n > 0; n -= 1) {
    const [name, extra, comment] = [28, 30, 32].map((offset) => archive.readUInt16LE(at + offset));
    found.push({ path: archive.subarray(at + 46, at + 46 + name).toString('utf8'), madeBy: archive.readUInt16LE(at + 4) >> 8, mode: archive.readUInt32LE(at + 38) >>> 16 });
    at += 46 + name + extra + comment;
  }
  return found;
}

const save = async (path: string, saved: Graph, replace?: boolean) => routes.saveGraph!({ path, graph: saved, ...(replace === undefined ? {} : { replace }) }, loopback);

describe('deploying a graph', () => {
  it('is the graph\'s fault (422), not the server\'s', async () => {
    const empty = { ...graph('Empty'), nodes: [] };
    const refused = await Promise.resolve(routes.bundle!({ graph: empty }, loopback)).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(Refusal);
    expect((refused as Refusal).status).toBe(422);
  });

  it('hands back a zip of a tool that runs: run.sh executable for Mac and Linux, every path with forward slashes, nothing of the editor', async () => {
    const download = await routes.bundle!({ graph: graph('Word stats') }, loopback) as Download;
    expect(download).toMatchObject({ filename: 'Word_stats_bundle.zip', type: 'application/zip' });
    const entries = centralDirectory(Buffer.from(download.bytes));
    // Without the mode, every Mac and Linux recipient's first ./run.sh said "Permission denied".
    expect(entries.find((entry) => entry.path === 'run.sh')).toEqual({ path: 'run.sh', madeBy: 3, mode: 0o100755 });
    const paths = entries.map((entry) => entry.path);
    expect(paths).toEqual(expect.arrayContaining(['MANIFEST.json', 'LICENSE', 'backend/cli/main.ts']));
    expect(paths.filter((path) => path.includes('\\') || path.split('/').some((part) => part === 'editor' || part === 'notebook'))).toEqual([]);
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
    const pulled = {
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
    };
    const pull = () => routes.nodeInputs!({ ...pulled, node_id: 'after' } as never, loopback) as Promise<{ doubts?: string[] }>;
    expect((await pull()).doubts).toEqual([expect.stringContaining('"Made": Does not fit its output.js')]);
    expect((await pull()).doubts).toEqual([expect.stringContaining('"Made" was not run again')]);
  });

  it('starts the GUI\'s start points on what the GUI holds, hands on what arrives, and names the node upstream that failed', async () => {
    const shouting = (code: string) => ({
      metadata: { name: 'p', description: '', gui_scheme: 'night' },
      nodes: [
        { id: 'go', node_type: 'start', label: 'Go', config: { started_by: 'gui' } },
        {
          id: 'shout', node_type: 'code', label: 'Shout',
          inputs: [{ id: 'x', name: 'x', kind: 'input', data_type: 'any', field: 'word' }], outputs: [{ id: 'out', name: 'out', kind: 'output', data_type: 'any' }],
          config: { code },
        },
        { id: 'after', node_type: 'code', label: 'After', inputs: [{ id: 'out', name: 'out', kind: 'input', data_type: 'any' }], outputs: [], config: {} },
      ],
      edges: [
        { id: 'a', source_node_id: 'go', source_port_id: 'data', target_node_id: 'shout', target_port_id: 'x' },
        { id: 'b', source_node_id: 'shout', source_port_id: 'out', target_node_id: 'after', target_port_id: 'out' },
      ],
      gui: { blocks: [{ id: 'word', kind: 'text_io', mode: 'input', value: 'hello', sends_to: ['go'] }] },
    });
    const pull = (code: string) => routes.nodeInputs!({ ...shouting(code), node_id: 'after' } as never, loopback) as Promise<{ inputs: Record<string, unknown>; error: string | null }>;
    expect(await pull('function run(i) { return { out: i.x.toUpperCase() }; }')).toMatchObject({ inputs: { out: 'HELLO' }, error: null });
    expect((await pull('function run() { throw new Error("no good"); }')).error).toMatch(/^shout: .*no good/);
  });
});
