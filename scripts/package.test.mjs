// What someone who downloads the zip gets, tried the way they try it:
// `node --test scripts/package.test.mjs`, after `npm run build` and `npm run build:notebook`.
//
// Not a unit test. A zip can be intact and still "not start": a run.cmd that
// assumes Node is there and new enough, a run.sh that comes out of the archive
// without an executable bit. None of that shows without unzipping it and
// double-clicking, so this does exactly that, on Linux and on Windows.

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, stopTree, unzip } from './unzippedProduct.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const windows = process.platform === 'win32';
const work = mkdtempSync(join(tmpdir(), 'tell-and-wire-package-'));
const folder = join(work, 'tell-and-wire-test');
const launcher = join(folder, windows ? 'run.cmd' : 'run.sh');

/** Every child this file started, so a failure halfway leaves no editor behind. */
const started = [];

after(() => {
  for (const child of started) stopTree(child);
  rmSync(work, { recursive: true, force: true });
});

test('the zip holds what a person runs, and its launcher starts from its own folder and serves the editor', async () => {
  assert.ok(existsSync(join(root, 'frontend', 'dist', 'index.html')), 'build the editor first: npm run build');
  assert.ok(existsSync(join(root, 'frontend', 'notebook', 'dist', 'index.html')), 'build the notebook first: npm run build:notebook');
  const zip = join(work, 'tell-and-wire-test.zip');
  const packed = spawnSync(process.execPath, [join(root, 'scripts', 'package.mjs'), zip], {
    cwd: root, encoding: 'utf8', env: { ...process.env, TW_VERSION: 'test' },
  });
  assert.equal(packed.status, 0, packed.stderr);

  const unpacked = unzip(zip, work);
  assert.equal(unpacked.status, 0, unpacked.stderr);

  for (const file of ['run.sh', 'run.cmd', 'run-notebook.sh', 'run-notebook.cmd', 'README.md', 'VERSION', 'LICENSE', 'backend/cli/main.ts', 'frontend/dist/index.html', 'frontend/dist/licenses.txt', 'frontend/notebook/dist/index.html', 'notebook-examples']) {
    assert.ok(existsSync(join(folder, file)), `${file} is in the zip`);
  }
  assert.match(readFileSync(join(folder, 'VERSION'), 'utf8'), /^Tell & Wire test\ncommit \S+\nbuilt /);
  // "Permission denied" was every Mac and Linux user's first ./run.sh.
  if (!windows) for (const script of ['run.sh', 'run-notebook.sh']) assert.ok(statSync(join(folder, script)).mode & 0o111, `${script} is executable once unzipped`);

  // From some other folder than its own, and with a settings file of its own: setting a tool server up below must not land in a real one.
  const run = launch({ launcher, cwd: work, settings: join(work, 'ai-settings.json') });
  started.push(run.child);
  const served = await run.served;
  const page = await fetch(served);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /<title>/);
  // The editor's Notebook button works from this install: the notebook is in it, and it says so.
  assert.deepEqual(await (await fetch(new URL('/api/product', served))).json(), { product: 'editor', can_switch: true });

  // The tool servers come with their packages, because this zip has Node and no npm: they are there,
  // installed, and one set up from the unzipped folder starts and offers its tool.
  for (const file of ['mcp/README.md', 'mcp/web/config.json', 'mcp/web/settings.html', 'mcp/web/src/server.ts', 'mcp/documents/node_modules/unpdf/package.json']) {
    assert.ok(existsSync(join(folder, file)), `${file} is in the zip`);
  }
  for (const file of ['mcp/web/src/testServer.ts', 'mcp/documents/src/testFiles.ts']) assert.ok(!existsSync(join(folder, file)), `${file}, a test helper, is not in the zip`);
  const listed = await (await fetch(new URL('/api/mcp/servers', served))).json();
  assert.deepEqual(listed.servers.map((server) => [server.name, server.installed]), [['documents', true], ['web', true]]);
  const saved = await (await fetch(new URL('/api/mcp/servers/web', served), {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ values: {} }),
  })).json();
  assert.deepEqual([saved.tools, saved.problem], [['read_page'], '']);
  stopTree(run.child);
  await run.ended;
}, { timeout: 120_000 });
