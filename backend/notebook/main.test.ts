import { describe, it, expect } from 'vitest';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

/** The notebook's start file: it answers or refuses what the command line says, and starts the server only for its own options. */

describe('the start file', () => {
  it('answers --help and refuses what is not its option, instead of starting the server', async () => {
    // A server started by mistake would take a port (8100 first) and open a window until the timeout ends it.
    const start = (...args: string[]) => promisify(execFile)(process.execPath, [fileURLToPath(new URL('./main.ts', import.meta.url)), ...args], {
      timeout: 15000, env: { ...process.env, TW_NO_BROWSER: '1' },
    });
    expect((await start('--help')).stdout).toMatch(/^Usage/);
    await expect(start('--prot', '9000')).rejects.toMatchObject({ code: 1, stderr: expect.stringMatching(/only --port and --host/) });
    await expect(start('graph.json')).rejects.toMatchObject({ code: 1 });
  });
});
