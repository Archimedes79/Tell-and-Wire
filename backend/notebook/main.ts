#!/usr/bin/env node
// The notebook's start file: `node backend/notebook/main.ts [--port 8100] [--host 127.0.0.1]`.
//
// The editor has its own (`backend/cli/main.ts --editor frontend/dist`); each product is started by the file that is its own, and
// neither names the other. What they share is `runServer` -- the port, the opening of a browser, the stopping -- which takes the page
// and the routes of the product it serves. The page is the notebook's own build, `frontend/notebook/dist` (`npm run build:notebook`).
//
// Separate from the routes so that everything there stays importable and testable without a process exiting in the middle of a test run.

import { join } from 'node:path';
import { messageOf } from '../../graph/errors.ts';
import { setupLines } from '../authoring/settings.ts';
import { installFolder } from '../deployment/project/layout.ts';
import { parseArgs, runServer } from '../cli/cli.ts';
import { notebookPart } from './routes.ts';

/** Where a free port is looked for first: not 8000, which the editor takes, so that both can be open. */
const NOTEBOOK_PORT = 8100;

const USAGE = 'Usage: node backend/notebook/main.ts [--port 8100] [--host 127.0.0.1]';

async function main(argv: string[]): Promise<number> {
  const options = parseArgs(argv);
  if (options.help) {
    process.stdout.write(`${USAGE}\n`);
    return 0;
  }
  // The rest of what `parseArgs` knows is the command line's, not the notebook's: said, never passed over -- a bare word would
  // otherwise be a graph to serve, and `--serve` or `--mcp` ignored with the server started anyway.
  if (JSON.stringify({ ...options, port: undefined, host: undefined }) !== JSON.stringify(parseArgs([]))) {
    throw new Error(`The notebook takes only --port and --host. ${USAGE}`);
  }
  return runServer(options, {
    part: notebookPart(join(installFolder(), 'frontend', 'notebook', 'dist')),
    name: 'notebook',
    port: NOTEBOOK_PORT,
    setup: () => setupLines(),
  });
}

main(process.argv.slice(2))
  .then((code) => { process.exitCode = code; })
  .catch((error: unknown) => {
    process.stderr.write(`${messageOf(error)}\n`);
    process.exitCode = 1;
  });
