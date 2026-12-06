// The AI settings as a person sets them -- the ⚙ Settings of both products -- and the one file behind them.
//
// Two questions live here. Which endpoints and keys are configured, and which
// AI the one setting names. The file is the same one the graph's code reads at run
// time (`backend/deployment/runtime/ai/settings.ts`), so a key or a model saved in the dialog is the one a
// run uses; the dialog never reads a key back, only whether one is set and
// where it came from.
//
// Authoring only: a deployed tool is configured through its environment, and a
// gui that could write credentials into a file nobody asked for is not a GUI
// a recipient should be handed. Hence `backend/authoring/`.

import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import {
  aiSetting, configuredSettings, LOCAL_PROVIDERS, parseSettingsFile, probeLocal, readSettingsFile, settingsPath, type SettingsFile,
} from '../deployment/runtime/ai/settings.ts';
import { Refusal, type HandlersOf } from '../deployment/host/http.ts';
import { writeWhole } from '../deployment/project/writeWhole.ts';
import { CREDENTIALS, DEFAULT_SETTINGS, needsKey } from '../deployment/runtime/ai/providers.ts';
import type { ProviderStatus, SETTINGS_API, SettingsPatch, SettingsStatus, Target } from './settingsApi.ts';
import { messageOf } from '../../graph/errors.ts';

type Env = Record<string, string | undefined>;

/** The providers whose address the dialog shows and saves: each one with a usual address to start from. */
const ENDPOINT_PROVIDERS = Object.keys(DEFAULT_SETTINGS.endpoints);

/** The variables that are the two AI settings on a machine without the dialog: the nodes' and the writing one. */
const AI_ENV = ['TW_AI_PROVIDER', 'TW_AI_MODEL'];
const WRITING_ENV = ['TW_WRITING_PROVIDER', 'TW_WRITING_MODEL'];

/** What the dialog shows: the AI saved, endpoints, and whether each credential is set — never the credential. */
export function status(cwd = process.cwd(), env: Env = process.env): SettingsStatus {
  const path = settingsPath(cwd, env);
  const file = readSettingsFile(path);
  const endpoints: Record<string, string> = {};
  // Each provider's address as a run would use it: the one saved, else its own. Shown, so that it can be changed.
  for (const provider of ENDPOINT_PROVIDERS) endpoints[provider] = file.endpoints?.[provider] || DEFAULT_SETTINGS.endpoints[provider] || '';
  const credentials: Record<string, { configured: boolean; source: string }> = {};
  for (const [provider, { key, env: variable }] of Object.entries(CREDENTIALS)) {
    const fromEnv = Boolean(env[variable]?.trim());
    const stored = Boolean(file.api_keys?.[key]?.trim());
    credentials[provider] = {
      configured: fromEnv || stored,
      source: fromEnv ? 'environment' : stored ? 'settings file' : '',
    };
  }
  return {
    settings_file: path,
    ai: {
      provider: file.ai?.provider ?? '',
      model: file.ai?.model ?? '',
      environment: AI_ENV.filter((variable) => env[variable]?.trim()),
    },
    writing: {
      provider: file.writing_ai?.provider ?? '',
      model: file.writing_ai?.model ?? '',
      environment: WRITING_ENV.filter((variable) => env[variable]?.trim()),
    },
    endpoints,
    credentials,
  };
}

/** Why the file cannot be read. A JSON error quotes the text around the fault, and in this file that may be a key: only where it is is said. */
function unreadable(error: unknown): string {
  if (!(error instanceof SyntaxError)) return messageOf(error);
  const where = /at position \d+(?: \(line \d+ column \d+\))?/.exec(error.message)?.[0];
  return where ? `not valid JSON ${where}` : 'not valid JSON';
}

/**
 * Read the file, let *change* edit what it says, and write it back whole.
 *
 * Everything *change* does not touch is kept as it was -- the keys, the tool
 * servers, a key nobody reads any more. A file that cannot be read is not
 * written over: it holds keys and tool servers a save would lose.
 */
export async function edit(change: (file: SettingsFile) => void, cwd = process.cwd(), env: Env = process.env, path = settingsPath(cwd, env)): Promise<void> {
  let file: SettingsFile;
  try {
    file = parseSettingsFile(path);
  } catch (error) {
    throw new Refusal(409, `${path} cannot be read (${unreadable(error)}). Fix it by hand first: saving over it now would lose the keys and tool servers in it.`);
  }
  change(file);
  await mkdir(dirname(path), { recursive: true });
  // It holds keys, so it is the owner's alone (0600, where the OS honours a mode).
  await writeWhole(path, `${JSON.stringify(file, null, 2)}\n`, 0o600);
}

/** A provider and a model as the file keeps them: 'default' and a blank are "not set" and left out. */
function kept(choice: { provider?: string; model?: string }): { provider?: string; model?: string } {
  const provider = choice.provider && choice.provider !== 'default' ? choice.provider.trim() : '';
  const model = String(choice.model ?? '').trim();
  return { ...(provider ? { provider } : {}), ...(model ? { model } : {}) };
}

/**
 * Merge a change into the file and write it back.
 *
 * Merging rather than replacing, and treating an empty key as "leave alone",
 * means saving one provider's key never clears another's — and that a dialog
 * which cannot read keys back can still save without wiping them.
 */
export async function save(patch: SettingsPatch, cwd = process.cwd(), env: Env = process.env): Promise<SettingsStatus> {
  await edit((file) => {
    const endpoints = { ...file.endpoints };
    const apiKeys = { ...file.api_keys };

    for (const [provider, value] of Object.entries(patch.endpoints ?? {})) {
      if (!ENDPOINT_PROVIDERS.includes(provider)) continue;
      // Left blank, or as the provider's own address is, nothing is written: the file keeps only an address that differs from it.
      const url = String(value ?? '').trim();
      if (url && url !== DEFAULT_SETTINGS.endpoints[provider]) endpoints[provider] = url;
      else delete endpoints[provider];
    }
    for (const [provider, value] of Object.entries(patch.api_keys ?? {})) {
      const key = CREDENTIALS[provider]?.key;
      const text = String(value ?? '').trim();
      if (key && text) apiKeys[key] = text;
    }
    for (const provider of patch.clear_keys ?? []) {
      const key = CREDENTIALS[provider]?.key;
      if (key) delete apiKeys[key];
    }
    file.api_keys = apiKeys;
    file.endpoints = endpoints;

    // 'default' or nothing is "not set": the entry goes, and `aiSetting` falls
    // back as it does on a machine nobody configured.
    if (patch.ai) {
      const ai = kept(patch.ai);
      if (Object.keys(ai).length) file.ai = ai;
      else delete file.ai;
    }
    if (patch.writing) {
      const writing = kept(patch.writing);
      if (Object.keys(writing).length) file.writing_ai = writing;
      else delete file.writing_ai;
    }
  }, cwd, env);
  return status(cwd, env);
}

/**
 * What the editor would use if asked right now, as a line for the terminal it
 * was started from.
 *
 * Printed at startup because the setting has a default that resolves to
 * something -- Ollama, whether or not it is running -- so a machine with
 * nothing configured looks configured until the first run fails. Never a key,
 * only whether one is there: this goes to a terminal and into scrollback.
 */
export async function setupLines(cwd = process.cwd(), env: Env = process.env): Promise<string[]> {
  const { target, problem, writing, writing_problem } = await providerStatus(cwd, env);
  const line = (what: string, chosen: Target, trouble: string) => `${what}: ${chosen.provider}/${chosen.model || '(no model)'}${trouble ? ` -- ${trouble}` : ''}`;
  const apart = writing.provider !== target.provider || writing.model !== target.model;
  return [line(apart ? 'AI that runs' : 'AI', target, problem), ...(apart ? [line('AI that writes', writing, writing_problem)] : [])];
}

/** What a person calls each provider, in a sentence. */
const NAMES: Record<string, string> = {
  ollama: 'Ollama', lmstudio: 'LM Studio', openai: 'OpenAI', anthropic: 'Anthropic', google: 'Google Gemini',
  github_copilot: 'GitHub Models', openai_compatible: 'The OpenAI-compatible server',
};

/** A model as a server lists it: Ollama's "llama3:latest" is what "llama3" asks for. */
const bare = (model: string): string => model.replace(/:latest$/, '');

/**
 * Why *target* cannot answer yet, in one sentence that says what to do -- or
 * nothing. A machine with nothing configured resolves to Ollama whether or not
 * it runs, and "Now: ollama / llama3" reads as ready until the first call
 * fails with a word nobody can use: this is asked before that.
 */
function troubleWith(target: Target, local: ProviderStatus['local'], cwd: string, env: Env): string {
  const { provider, model } = target;
  const name = NAMES[provider] ?? provider;
  const probed = local[provider];
  if (probed) {
    const address = configuredSettings(env, cwd).endpoints?.[provider] ?? DEFAULT_SETTINGS.endpoints[provider];
    if (!probed.reachable) return `${name} is not running at ${address}. Start it, or choose another AI in ⚙ Settings (Google Gemini has a free tier).`;
    const pull = provider === 'ollama' ? ` In a terminal: ollama pull ${model || 'llama3'}` : ' Load one in it';
    if (!probed.models.length) return `${name} is running but has no model yet.${pull}.`;
    if (model && !probed.models.map(bare).includes(bare(model))) {
      return `${name} does not have "${model}". ${pull.trim()}, or name one it has in ⚙ Settings: ${probed.models.join(', ')}.`;
    }
    return '';
  }
  if (!model) return `No model is named for ${name} yet: name one in ⚙ Settings.`;
  if (provider === 'openai_compatible' && !configuredSettings(env, cwd).endpoints?.[provider]) {
    return 'No address for the OpenAI-compatible server yet: paste one in ⚙ Settings.';
  }
  if (needsKey(provider) && !status(cwd, env).credentials[provider]?.configured) {
    return `No ${name} key yet: paste one in ⚙ Settings${provider === 'google' ? ' (a free one: aistudio.google.com/apikey)' : ''}.`;
  }
  return '';
}

/** Which providers are usable right now, and what the two AI settings resolve to. */
export async function providerStatus(cwd = process.cwd(), env: Env = process.env): Promise<ProviderStatus> {
  const local: ProviderStatus['local'] = {};
  await Promise.all(LOCAL_PROVIDERS.map(async (provider) => {
    const models = await probeLocal(provider, { refresh: true, cwd, env });
    local[provider] = { reachable: models !== null, models: models ?? [] };
  }));
  const target = await aiSetting(cwd, env);
  const writing = await aiSetting(cwd, env, 'write');
  return { local, target, problem: troubleWith(target, local, cwd, env), writing, writing_problem: troubleWith(writing, local, cwd, env) };
}

/** The routes of `SETTINGS_API`, as either product's server answers them. */
export function settingsRoutes(): HandlersOf<typeof SETTINGS_API> {
  return {
    aiSettings: () => status(),
    async saveAiSettings(asked) {
      try {
        return await save(asked);
      } catch (error) {
        // A refusal is already said as it should be ("cannot be read ... fix it by hand"), with the file in it.
        if (error instanceof Refusal) throw error;
        throw new Refusal(500, `Could not write ${settingsPath()}: ${messageOf(error)}`);
      }
    },
    providers: () => providerStatus(),
  };
}
