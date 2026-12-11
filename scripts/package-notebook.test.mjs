// What someone who downloads the notebook's zip gets, tried the way they try it:
// `node --test scripts/package-notebook.test.mjs`, after `npm run build:notebook`.
//
// Like package.test.mjs in what it does, and smaller: the two products are packed by scripts of their own and
// each is tried by a test of its own, so a change to one package breaks the other's test only if it broke the other's package.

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
const work = mkdtempSync(join(tmpdir(), 'tell-and-wire-notebook-package-'));
const folder = join(work, 'tell-and-wire-notebook-test');
const launcher = join(folder, windows ? 'run.cmd' : 'run.sh');

/** Every child this file started, so a failure halfway leaves no server behind. */
const started = [];

after(() => {
  for (const child of started) stopTree(child);
  rmSync(work, { recursive: true, force: true });
});

test('the notebook zip holds the notebook and not the editor, and its launcher serves the notebook and opens an example', async () => {
  assert.ok(existsSync(join(root, 'frontend', 'notebook', 'dist', 'index.html')), 'build the notebook first: npm run build:notebook');
  const zip = join(work, 'tell-and-wire-notebook-test.zip');
  const packed = spawnSync(process.execPath, [join(root, 'scripts', 'package-notebook.mjs'), zip], {
    cwd: root, encoding: 'utf8', env: { ...process.env, TW_VERSION: 'test' },
  });
  assert.equal(packed.status, 0, packed.stderr);

  const unpacked = unzip(zip, work);
  assert.equal(unpacked.status, 0, unpacked.stderr);

  for (const file of ['run.sh', 'run.cmd', 'README.md', 'VERSION', 'LICENSE', 'backend/notebook/main.ts', 'frontend/notebook/dist/index.html', 'notebook-examples/badge_maker/gui.json', 'graph/authoring/nodes/registry.ts', 'gui/authoring/check.ts']) {
    assert.ok(existsSync(join(folder, file)), `${file} is in the zip`);
  }
  // The other product is not in it: no editor page, no editor server, no tool servers.
  for (const file of ['frontend/dist', 'backend/editor', 'graph/editor', 'gui/editor', 'mcp']) {
    assert.ok(!existsSync(join(folder, file)), `${file} is not in the zip`);
  }
  assert.match(readFileSync(join(folder, 'VERSION'), 'utf8'), /^Tell & Wire Notebook test\ncommit \S+\nbuilt /);
  if (!windows) assert.ok(statSync(join(folder, 'run.sh')).mode & 0o111, 'run.sh is executable once unzipped');

  // The example pages name their files relative to the folder they are started from.
  const run = launch({ launcher, cwd: folder, settings: join(work, 'ai-settings.json') });
  started.push(run.child);
  const served = await run.served;
  const page = await fetch(served);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /<title>/);

  const opened = await fetch(new URL('/api/windows/load', served), {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path: join(folder, 'notebook-examples', 'badge_maker') }),
  });
  assert.equal(opened.status, 200);
  assert.ok((await opened.json()).windows, 'the example comes with its page');
  stopTree(run.child);
  await run.ended;
}, { timeout: 120_000 });
