import { afterEach, describe, expect, it } from 'vitest';
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { confineEverything, inProject, inside, wired, writable } from './confine.ts';
import { installFolder } from '../project/layout.ts';
import { nodeFiles, nodeRuntime } from './services.ts';
import { executeGraph } from './executor.ts';
import { edge, graphOf, node } from './test/fakes.ts';
import { registry } from '../../../graph/nodes/registry.ts';

afterEach(() => {
  confineEverything(false);
  delete process.env.TW_SETTINGS;
});

describe('which files a graph may reach', () => {
  it('names a path below the tool\'s folder, never an absolute one, one that climbs out, or a link that leads out', () => {
    expect(inProject('data/in.csv')).toBe(join(process.cwd(), 'data', 'in.csv'));
    for (const written of ['/etc/passwd', 'C:\\Windows\\win.ini', '\\\\host\\share\\x', '../x', 'data/../../x']) expect(() => inProject(written)).toThrow(/absolute|leaves/);

    const outside = mkdtempSync(join(tmpdir(), 'tell-and-wire-confine-'));
    const link = join(process.cwd(), '.confine-probe-link');
    try {
      symlinkSync(outside, link, 'junction');
      expect(() => inProject('.confine-probe-link/secret.txt')).toThrow(/leads out/);
    } finally {
      rmSync(link, { force: true });
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it('never writes the program -- its code, its built page, its launchers -- however the path is spelled, though it is below the tool\'s folder', async () => {
    const program = installFolder();
    for (const path of ['backend/cli/main.ts', 'Graph/graph.ts', 'frontend/dist/index.html', 'start.cmd', 'package.json']) {
      await expect(nodeFiles.write(join(program, path), 'x'), path).rejects.toThrow(/part of the program/);
      await expect(nodeFiles.remove!(join(program, path)), path).rejects.toThrow(/part of the program/);
    }
    // What a tool works on is not the program: an example's folder, a report beside it, a file anywhere else.
    for (const path of [join(program, 'examples', 'x', 'out.txt'), join(program, 'output', 'report.md'), join(tmpdir(), 'out.txt')]) expect(writable(path)).toBe(path);
  });

  it('never reads the settings file, whoever names it, and a tool served beyond this machine touches nothing outside its folder', async () => {
    const outside = mkdtempSync(join(tmpdir(), 'tell-and-wire-confine-'));
    const settings = join(outside, 'settings.json');
    const other = join(outside, 'other.txt');
    writeFileSync(settings, '{"api_keys":{"openai":"sk-planted"}}');
    writeFileSync(other, 'x');
    process.env.TW_SETTINGS = settings;
    try {
      await expect(nodeFiles.read(settings)).rejects.toThrow(/holds keys/);
      await expect(nodeFiles.write(settings, '{}')).rejects.toThrow(/holds keys/);
      expect(await nodeFiles.list(outside)).toEqual([other.replace(/\\/g, '/')]);
      expect(await nodeFiles.read(other)).toBe('x');
      // The same file under another name is the same file: a hard link is no way round it.
      const alias = join(outside, 'alias.txt');
      linkSync(settings, alias);
      await expect(nodeFiles.read(alias)).rejects.toThrow(/holds keys/);
      await expect(nodeFiles.write(alias, '{}')).rejects.toThrow(/holds keys/);
      confineEverything();
      await expect(nodeFiles.read(other)).rejects.toThrow(/served beyond/);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it('refuses, when a round runs, a path a graph writes outside the tool\'s folder: a start point does not read it and an end point does not write it', async () => {
    const outside = mkdtempSync(join(tmpdir(), 'tell-and-wire-confine-'));
    const [secret, planted] = [join(outside, 'secret.txt'), join(outside, 'planted.txt')];
    writeFileSync(secret, 'the secret');
    try {
      const result = await executeGraph(graphOf(
        [
          node('absolute', 'start', { started_by: 'itself', reads: 'file', path: secret }),
          node('climbing', 'start', { started_by: 'itself', reads: 'file', path: '../secret.txt' }),
          node('below', 'start', { started_by: 'itself', reads: 'file', path: 'package.json' }),
          node('made', 'data', { data_value: { value: 'x' } }, { out: ['value'] }),
          node('out', 'end', { write_mode: 'file', path: planted }, { in: ['value'] }),
        ],
        [edge('e', 'made', 'value', 'out', 'value')],
      ), { runtime: nodeRuntime(), registry });
      const at = (id: string) => result.node_results.find((one) => one.node_id === id)!;
      for (const id of ['absolute', 'climbing', 'out']) expect(at(id).status).toBe('error');
      expect(at('absolute').error).toMatch(/absolute/);
      expect(at('climbing').error).toMatch(/leaves/);
      expect(at('out').error).toMatch(/absolute/);
      expect(JSON.stringify(result.node_results)).not.toContain('the secret');
      expect(existsSync(planted)).toBe(false);
      // A path below the folder is the control: the same start point reads it.
      expect(at('below').status).toBe('success');
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });
});

describe('a path that arrives on a wire', () => {
  it('is followed out of the tool\'s folder only where the person pointed: a path code makes is neither written to nor read', async () => {
    const outside = mkdtempSync(join(tmpdir(), 'tell-and-wire-confine-'));
    const [secret, planted, chosen] = [join(outside, 'secret.txt'), join(outside, 'planted.txt'), join(outside, 'chosen')];
    writeFileSync(secret, 'the secret');
    mkdirSync(chosen);
    const port = (id: string, type = 'any') => ({ id, name: id, kind: 'input' as const, data_type: type as never, multi: false, required: false, description: '' });
    // Code returns two paths of its own: one an end point is to write to, one a node is to read.
    const graph = (sent: Record<string, unknown>) => graphOf(
      [
        node('go', 'start', { started_by: 'gui', values: sent }),
        node('make', 'code', { code: `function run() { return { where: ${JSON.stringify(planted)}, read: ${JSON.stringify(secret)} }; }` }, { in: ['go'], out: ['where', 'read'] }),
        { ...node('reader', 'code', { code: 'function run(i) { return { got: i.file }; }' }, { out: ['got'] }), inputs: [port('file', 'file_path')] },
        { ...node('out', 'end', { write_mode: 'file' }), inputs: [port('value'), port('path')] },
      ],
      [edge('a', 'go', 'data', 'make', 'go'), edge('b', 'make', 'read', 'out', 'value'), edge('c', 'make', 'where', 'out', 'path'), edge('d', 'make', 'read', 'reader', 'file')],
    );
    const run = async (sent: Record<string, unknown>) => {
      const { node_results: results } = await executeGraph(graph(sent), { runtime: nodeRuntime(), registry, trigger: { node_id: 'go', port_id: 'data' } });
      return Object.fromEntries(results.map((one) => [one.node_id, one.error ?? one.outputs]));
    };
    try {
      const alone = await run({});
      expect(alone.reader).toMatch(/nobody chose it/);
      expect(alone.out).toMatch(/nobody chose it/);
      expect(existsSync(planted)).toBe(false);
      // The person chose the file: it is read, and what is written beside it is written.
      const sent = await run({ file: { path: secret, content: 'the secret' } });
      expect(sent.reader).toEqual({ got: 'the secret' });
      expect(readFileSync(planted, 'utf8')).toBe(secret);

      // Below a folder that was named, beside a file that was, anywhere in the tool's own folder -- and nowhere else.
      expect(wired(join(chosen, 'deep', 'x.txt'), [chosen])).toBe(join(chosen, 'deep', 'x.txt'));
      expect(() => wired(planted, [chosen])).toThrow(/nobody chose it/);
      expect(() => wired(join(chosen, 'x.txt'), [secret])).toThrow(/nobody chose it/);
      expect(wired('data/made.csv')).toBe(join(process.cwd(), 'data', 'made.csv'));
      expect(() => wired('../made.csv')).toThrow(/nobody chose it/);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  }, 60_000);
});

describe('whether a path lies in a folder', () => {
  it('counts a folder that only begins with two dots as in, and a step up as out', () => {
    const folder = join(tmpdir(), 'tool');
    expect(inside(folder, folder)).toBe(true);
    expect(inside(folder, join(folder, 'data', 'x.csv'))).toBe(true);
    expect(inside(folder, join(folder, '..cache', 'x'))).toBe(true);
    expect(inside(folder, join(folder, '..', 'other'))).toBe(false);
    expect(inside(folder, tmpdir())).toBe(false);
  });
});
