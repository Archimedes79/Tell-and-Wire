// What the two package tests (package.test.mjs, package-notebook.test.mjs) do alike: unzip a product's download with the tools a
// person has, start its launcher as a double-click would, and end it again.

import { spawn, spawnSync } from 'node:child_process';
import { join } from 'node:path';

const windows = process.platform === 'win32';

/**
 * Unzip *zip* into *into* with the tools a person has: Info-ZIP's unzip on
 * Linux, and on Windows 10 and later its own tar.exe -- bsdtar, which reads a
 * zip. Named by its place, not looked up: in a Git Bash, PATH finds GNU tar
 * first, which reads no zip and takes "C:" for a host to connect to.
 */
export function unzip(zip, into) {
  return windows
    ? spawnSync(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', zip, '-C', into], { encoding: 'utf8' })
    : spawnSync('unzip', ['-q', zip, '-d', into], { encoding: 'utf8' });
}

/** On Windows the launcher is cmd.exe with node under it; killing cmd.exe alone orphans node. */
export function stopTree(child) {
  if (child.exitCode !== null) return;
  if (windows) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F']);
  else child.kill();
}

/**
 * Start *launcher* (run.cmd or run.sh) as a double-click would, from *cwd*, with *settings* as its settings file.
 * `served` resolves to the URL it serves on; `ended` to when it is over. The caller stops `child` in the end (`stopTree`).
 */
export function launch({ launcher, cwd, settings }) {
  const env = { ...process.env, TW_NO_BROWSER: '1', TW_NO_PAUSE: '1', TW_SETTINGS: settings };
  // PORT is removed, not emptied; keys are matched without regard to case (`Path` on Windows).
  for (const key of Object.keys(env)) if (key.toUpperCase() === 'PORT') delete env[key];
  const child = spawn(windows ? process.env.ComSpec || 'cmd.exe' : launcher, windows ? ['/d', '/c', launcher] : [], {
    cwd, env, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  const served = new Promise((found, failed) => {
    const look = (chunk) => {
      output += chunk;
      const url = /Serving on (http:\/\/\S+)/.exec(output)?.[1];
      if (url) found(url);
    };
    child.stdout.on('data', look);
    child.stderr.on('data', look);
    child.on('exit', (code) => failed(new Error(`the launcher ended (${code}) before serving:\n${output}`)));
  });
  const ended = new Promise((done) => child.on('exit', done));
  return { child, served, ended };
}
