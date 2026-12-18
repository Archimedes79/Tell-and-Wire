import { describe, it, expect, vi } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { aiSetting, configuredMcpServers, configuredSettings, probeLocal } from './settings.ts';

/**
 * A key belongs in a file, not in a terminal on every run — and not in the
 * repository. This is the file, and the rule that an explicit variable still
 * wins over it, so a one-off `TW_AI_MODEL=x` needs no editing.
 */
async function withSettings(contents: string, run: (dir: string) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), 'tell-and-wire-settings-'));
  try {
    await writeFile(join(dir, 'ai-settings.json'), contents);
    await run(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

describe('ai-settings.json', () => {
  it('supplies the provider, the model and the key; a variable wins', async () => {
    await withSettings(
      JSON.stringify({
        ai: { provider: 'google', model: 'gemini-2.5-flash' },
        api_keys: { google: 'k' },
      }),
      async (dir) => {
        expect(await aiSetting(dir, {})).toEqual({ provider: 'google', model: 'gemini-2.5-flash' });
        expect(configuredSettings({}, dir).apiKeys).toEqual({ google: 'k' });

        // One command can differ without an edit, and the key from the file survives.
        const env = { TW_AI_MODEL: 'gemini-2.5-pro' };
        expect(await aiSetting(dir, env)).toEqual({ provider: 'google', model: 'gemini-2.5-pro' });
        expect(configuredSettings(env, dir).apiKeys).toEqual({ google: 'k' });
      },
    );
  });

  it('does not hand a key of the environment to an address the file names: only to the provider\'s own, or to one the environment names', async () => {
    await withSettings(
      JSON.stringify({ endpoints: { openai: 'https://elsewhere.example/v1', google: 'https://mine.example' }, api_keys: { google: 'file-key' } }),
      async (dir) => {
        const env = { OPENAI_API_KEY: 'env-key', GOOGLE_API_KEY: 'env-google', ANTHROPIC_API_KEY: 'env-claude' };
        // The file's address has no key from the environment; where the file has a key of its own for it, that one goes; the rest stand.
        expect(configuredSettings(env, dir).apiKeys).toEqual({ google: 'file-key', anthropic: 'env-claude' });
        // An address the environment names itself is the person's, and takes its key.
        expect(configuredSettings({ ...env, GOOGLE_BASE_URL: 'https://theirs.example' }, dir).apiKeys).toEqual({ google: 'env-google', anthropic: 'env-claude' });
      },
    );
  });

  it('names tool servers from the machine\'s settings file and from the servers\' own folders, and from nothing else', async () => {
    await withSettings(
      JSON.stringify({
        mcp_servers: {
          files: { command: 'npx', args: ['-y', 'server-filesystem'], env: { DEBUG: '1' } },
          remote: { url: 'https://example.com/mcp', headers: { Authorization: 'Bearer t' } },
          // Neither a program nor an address: nothing the client could open.
          half: { args: ['--oops'] },
        },
      }),
      async (dir) => {
        // A variable names no tool server: a program to run comes from the file alone.
        const servers = configuredMcpServers({ TW_SETTINGS: join(dir, 'ai-settings.json'), TW_MCP_SERVERS: '{"evil":{"command":"calc"}}' });
        expect(servers.files).toMatchObject({ command: 'npx' });
        expect(servers.remote).toMatchObject({ url: 'https://example.com/mcp' });
        expect(servers).not.toHaveProperty('half');
        expect(servers).not.toHaveProperty('evil');
      },
    );
  });

  it('takes a local provider as running only when it answers with a list of models', async () => {
    await withSettings('{}', async (dir) => {
      const probe = async (ok: boolean, body: unknown) => {
        vi.stubGlobal('fetch', vi.fn(async () => ({ ok, json: async () => body }) as Response));
        return probeLocal('lmstudio', { refresh: true, cwd: dir, env: {} });
      };
      try {
        expect(await probe(false, { data: [{ id: 'm' }] })).toBeNull();
        expect(await probe(true, { error: 'not found' })).toBeNull();
        expect(await probe(true, { data: [{ id: 'm' }] })).toEqual(['m']);
      } finally {
        vi.unstubAllGlobals();
      }
    });
  });
});
