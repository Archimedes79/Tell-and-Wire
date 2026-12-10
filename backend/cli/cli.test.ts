import { describe, it, expect, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { parseGraph } from '../../graph/graph.ts';
import { writeProject } from '../authoring/write.ts';
import { main, parseArgs } from './cli.ts';

describe('parseArgs', () => {
  it('takes the graph, repeats --value into values by name (a dotted name inside another), takes an --event, and refuses a flag it does not know', () => {
    const options = parseArgs(['g.json', '--value', 'a=1', '--value', 'file.content=a,b', '--value', 'file.path=a.csv', '--value', 'q=x=y', '--event', 'go']);
    expect(options.graphPath).toBe('g.json');
    expect(options.values).toEqual({ a: '1', file: { content: 'a,b', path: 'a.csv' }, q: 'x=y' });
    expect(options.event).toBe('go');
    expect(() => parseArgs(['g.json', '--ai-force'])).toThrow(/Unknown option "--ai-force"/);
    // A name is a key of the values, not a way into the prototype every object shares.
    parseArgs(['g.json', '--value', '__proto__.polluted=1', '--value', 'constructor.prototype.polluted=1']);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('does not take the next option for the value of --editor, --host, --bundle or --mcp-root', () => {
    const options = parseArgs(['--editor', '--port', '9000']);
    expect(options.port).toBe(9000);
    expect(isAbsolute(options.editor!)).toBe(true);
    expect(parseArgs(['g', '--bundle', '--keep'])).toMatchObject({ bundle: 'bundle', keep: true });
    expect(() => parseArgs(['--host', '--port', '9000'])).toThrow(/--host wants/);
    expect(() => parseArgs(['--mcp', '--mcp-root'])).toThrow(/--mcp-root wants/);
  });
});

const port = (id: string, kind: 'input' | 'output', dataType = 'any') =>
  ({ id, name: id, kind, data_type: dataType, multi: false, required: false, description: '' });

/** What a command prints: stdout, which is the result, and stderr, which is everything said about it. */
async function printed(argv: string[]): Promise<{ code: number; out: string; err: string }> {
  const writes: string[] = [];
  const said: string[] = [];
  const stdout = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => { writes.push(String(chunk)); return true; });
  const stderr = vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => { said.push(String(chunk)); return true; });
  try {
    return { code: await main(argv), out: writes.join(''), err: said.join('') };
  } finally {
    stdout.mockRestore();
    stderr.mockRestore();
  }
}

describe('--host', () => {
  it('does not offer the editor beyond this machine unless told that nobody else can reach its port', async () => {
    await expect(printed(['--editor', 'frontend/dist', '--host', '0.0.0.0'])).rejects.toThrow(/TW_EDITOR_ON_NETWORK/);
    // Only the 1 the documents name opens it: "0" or "false" in the variable is not a yes.
    vi.stubEnv('TW_EDITOR_ON_NETWORK', '0');
    try {
      await expect(printed(['--editor', 'frontend/dist', '--host', '0.0.0.0'])).rejects.toThrow(/TW_EDITOR_ON_NETWORK/);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

/** A graph that holds its own clock keeps it on the command line, and an event named is sent once, not at the clock's pace. */
describe('a graph with a clock', () => {
  it('runs again after its interval, and runs once where an event is named', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'tell-and-wire-clock-'));
    await writeProject(dir, parseGraph({
      metadata: { name: 'Clocked' },
      nodes: [
        { id: 'api', node_type: 'start', config: { started_by: 'call' } },
        { id: 'clock', node_type: 'start', config: { started_by: 'itself', every: '1s' } },
      ],
      edges: [],
    }));
    try {
      // The clock alone: a second round, after the wait the run says.
      const clocked = await printed([dir, '--limit', '2']);
      expect(clocked.code).toBe(0);
      expect(clocked.err).toContain('Waiting 1s');
      // The event named: sent once, however many rounds the clock would have made.
      const sent = await printed([dir, '--event', 'api', '--limit', '2']);
      expect(sent.code).toBe(0);
      expect(sent.err).not.toContain('Waiting');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 30_000);
});

/**
 * One node by itself, from a command line: what its panel tries, with no
 * editor anywhere -- the node's example, and the files its example reads.
 */
describe('run-node', () => {
  it('runs a node once on the example in its input_example.js -- a file\'s text, already read -- and holds it to its output.js', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'tell-and-wire-run-node-'));
    await writeProject(dir, parseGraph({
      metadata: { name: 'Rows' },
      nodes: [{
        id: 'count', node_type: 'code', label: 'Count', inputs: [port('csv', 'input', 'file_path')], outputs: [port('rows', 'output')],
        config: {
          code: 'function run(i) { return { rows: i.csv.trim().split("\\n").length - 1 }; }',
          input_definition: '/** @typedef {Object} Input @property {string} csv a CSV\'s text */\nmodule.exports = { "csv": "name\\nAda\\nBo" };\n',
          output_definition: '/** @typedef {Object} Output @property {number} rows how many rows */\nmodule.exports = { "rows": 2 };\n',
        },
      }],
      edges: [],
    }));
    try {
      const { code, out } = await printed(['run-node', dir, 'count']);
      expect(code).toBe(0);
      expect(JSON.parse(out)).toMatchObject({ status: 'pass', outputs: { rows: 2 }, held: true });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 30_000);
});
