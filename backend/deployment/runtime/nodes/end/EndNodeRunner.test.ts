import { describe, it, expect } from 'vitest';
import { runners } from '../registry.ts';
import type { Runtime } from '../../../../../graph/nodes/Runtime.ts';
import { quietRuntime } from '../../test/fakes.ts';
import type { GraphNode } from '../../../../../graph/graph.ts';

/**
 * Where a result goes when it is written: one file, or a folder with a file
 * per value. An option that does nothing is worse than no option, so each is
 * held to doing what it says.
 */

function outputNode(config: Record<string, unknown>): GraphNode {
  return {
    id: 'out', node_type: 'end', label: 'Out', description: '',
    position: { x: 0, y: 0 }, inputs: [], outputs: [], config,
  };
}

/** A runtime whose files are a map: what was written, and where. */
function withFiles(initial: [string, string][] = []) {
  const files = new Map<string, string>(initial);
  const runtime: Runtime = quietRuntime({
    files: {
      resolve: (path) => path,
      inProject: (path) => path,
      read: async (path) => files.get(path) ?? '',
      write: async (path, content) => { files.set(path, content); },
      list: async (folder) => [...files.keys()].filter((path) => path.startsWith(`${folder}/`)).sort(),
      remove: async (path) => { files.delete(path); },
    },
  });
  return { runtime, files };
}

const element = runners.node('end')!;

describe('an end point', () => {
  it('writes one file, or each value to a file of its own, a list item by item numbered by its place, with no earlier run\'s item left behind -- or nothing', async () => {
    const single = withFiles();
    const written = await element.execute(outputNode({ write_mode: 'file', path: '/tmp/out.txt' }), { value: 'alpha' }, single.runtime);
    expect([...single.files]).toEqual([['/tmp/out.txt', 'alpha']]);
    expect(written.written_path).toBe('/tmp/out.txt');

    for (const write_mode of ['none', undefined]) {
      const quiet = withFiles();
      await element.execute(outputNode({ write_mode, path: '/tmp/out' }), { value: 'alpha' }, quiet.runtime);
      expect(quiet.files.size).toBe(0);
    }


    const { runtime, files } = withFiles([['/tmp/out/notes.md', 'mine'], ['/tmp/out/value_x.txt', 'mine too']]);
    const result = await element.execute(
      outputNode({ write_mode: 'directory', path: '/tmp/values' }),
      { summary: 'alpha', table: { rows: 2 } },
      runtime,
    );
    expect([...files]).toEqual([
      ['/tmp/out/notes.md', 'mine'],
      ['/tmp/out/value_x.txt', 'mine too'],
      ['/tmp/values/out.summary.txt', 'alpha'],
      ['/tmp/values/out.table.json', JSON.stringify({ rows: 2 }, null, 2)],
    ]);
    expect(result.written_paths).toEqual(['/tmp/values/out.summary.txt', '/tmp/values/out.table.json']);
    // Still a passthrough: the run's result says what arrived.
    expect(result).toMatchObject({ summary: 'alpha', table: { rows: 2 } });

    // What a node run once per item hands on; a failed item is a null that writes nothing.
    const node = outputNode({ write_mode: 'directory', path: '/tmp/out' });
    await element.execute(node, { value: Array.from({ length: 10 }, (_, index) => `old ${index + 1}`) }, runtime);
    expect(files.has('/tmp/out/out.01.txt') && files.has('/tmp/out/out.10.txt')).toBe(true);

    // The next run leaves its own values and no earlier run's; nothing else of the folder's goes -- another end point's
    // files in the same folder among them, even one whose id reads like a number of this one's.
    await element.execute({ ...node, id: 'out_2' }, { value: 'the other' }, runtime);
    await element.execute(node, { value: ['new 1', null, 'new 3'] }, runtime);
    const there = ['/tmp/out/notes.md', '/tmp/out/out.1.txt', '/tmp/out/out.3.txt', '/tmp/out/out_2.txt', '/tmp/out/value_x.txt'];
    expect([...files.keys()].filter((path) => path.startsWith('/tmp/out/')).sort()).toEqual(there);

    // Nothing arrived -- a node before failed and caught it: nothing is written over, nothing removed.
    await element.execute(node, { value: null }, runtime);
    expect([...files.keys()].filter((path) => path.startsWith('/tmp/out/')).sort()).toEqual(there);
    await element.execute(outputNode({ write_mode: 'file', path: '/tmp/out/notes.md' }), { value: null }, runtime);
    expect(files.get('/tmp/out/notes.md')).toBe('mine');

    // A port called "../../x" stays in the folder.
    const strange = withFiles();
    const stays = await element.execute(outputNode({ write_mode: 'directory', path: 'out' }), { '../../x': 'a' }, strange.runtime);
    expect(stays.written_paths).toEqual(['out/out.____x.txt']);
  });
});
