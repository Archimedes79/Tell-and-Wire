// Where the model configuration comes from.
//
// Three sources, in the order that lets each override the one below it:
//
//   1. what the caller passed in code
//   2. environment variables
//   3. `ai-settings.json`
//
// The file exists because a key is not something to type into a terminal on
// every run, and because a double-clicked build has no terminal to type it in.
//
// It is **not** in the repository and must not be: `.gitignore` names it, and
// `ai-settings.example.json` beside it shows the shape with no key in it.
//
// Which tool servers this machine has is not said by this file but by the
// machine's own settings file -- see `configuredMcpServers`.
//
// And it holds the two AI settings -- the one that writes (✨) and the one the nodes run on --
// which `aiSetting` alone resolves.

import { isUtf8 } from 'node:buffer';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { installFolder } from '../../project/layout.ts';
import { DEFAULT_SETTINGS, settingsFromEnv, type ProviderSettings } from './providers.ts';
import type { McpServerConfig } from './tools.ts';
import type { ModelChoice } from '../../../../graph/nodes/Runtime.ts';

const FILENAME = 'ai-settings.json';

/**
 * Where the file is looked for, in order.
 *
 * `TW_SETTINGS` is not the first of several candidates but the only one:
 * "use this file" has to mean that even when the file is not there yet, or the
 * search quietly falls through to some other machine-wide file and the answer
 * depends on what else happens to be installed.
 */
export function candidatePaths(
  cwd = process.cwd(),
  env: Record<string, string | undefined> = process.env,
): string[] {
  if (env.TW_SETTINGS) return [env.TW_SETTINGS];
  return [...new Set([
    join(cwd, FILENAME),
    // Beside the bundle, which is the deployed equivalent of a config file:
    // a recipient drops one next to `run.sh` and never sets a variable.
    join(installFolder(), FILENAME),
    machineSettingsPath(env),
  ])];
}

/** The file the machine's tool servers are written in: the one place a program to run comes from. */
export function machineSettingsPath(env: Record<string, string | undefined> = process.env): string {
  return env.TW_SETTINGS || join(homedir(), '.tell-and-wire', 'settings.json');
}

/**
 * The file that is in use, or would be written.
 *
 * `TW_SETTINGS` wins outright, whether or not the file exists yet: "use
 * this file" has to hold for the first write too, or a save silently lands
 * somewhere else. Otherwise the first candidate that exists, else the first
 * candidate, which is where a save creates it.
 */
export function settingsPath(cwd = process.cwd(), env: Record<string, string | undefined> = process.env): string {
  const candidates = candidatePaths(cwd, env);
  return candidates.find((path) => existsSync(path)) ?? candidates[0];
}

export interface SettingsFile {
  /** The AI the nodes run on (`aiSetting`), as ⚙ Settings saves it. */
  ai?: { provider?: string; model?: string };
  /** The AI that writes -- ✨ and the bar under the canvas --, where it is not the same one (`aiSetting`, 'write'). */
  writing_ai?: { provider?: string; model?: string };
  /** How many tokens the AI the nodes run on takes in at once, where it cannot be asked (`contextWindow`). */
  context_tokens?: number;
  api_keys?: Record<string, string>;
  /** Keyed by provider name: `endpoints.lmstudio`. */
  endpoints?: Record<string, string>;
  /**
   * Tool servers, keyed by the name a graph uses for them.
   *
   * The entries are Claude Desktop's `mcpServers` entries, so the snippet in
   * any MCP server's README pastes in as it is; `{ "url": … }` is added for a
   * server reached over HTTP.
   */
  mcp_servers?: Record<string, McpServerConfig>;
}

/**
 * One settings file, parsed, or why it cannot be: missing is empty, anything
 * but a JSON object throws. For a writer, which must not save over a file it
 * could not read -- the keys and tool servers in it would be gone. A reader
 * (*lenient*) takes the text as far as it reads: a file saved in another
 * encoding keeps its keys, and only a name with an umlaut in it is damaged.
 */
export function parseSettingsFile(path: string, lenient = false): SettingsFile {
  if (!existsSync(path)) return {};
  const bytes = readFileSync(path);
  // Saved over, what did not read would be lost: only a writer refuses it.
  if (!lenient && !isUtf8(bytes)) throw new Error('it is not UTF-8 text');
  // Without the mark Windows puts first, which JSON does not take: the file read as empty, and its keys as not there.
  const parsed = JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, '')) as unknown;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('it is not a JSON object');
  return parsed as SettingsFile;
}

/**
 * One settings file, parsed. Missing is empty; malformed is empty too, because
 * a file someone is halfway through editing should not stop a run that does
 * not need a model at all.
 */
export function readSettingsFile(path: string): SettingsFile {
  try {
    return parseSettingsFile(path, true);
  } catch {
    return {};
  }
}

/** The settings file in use, as provider settings, or nothing. */
function fromFile(
  cwd = process.cwd(),
  env: Record<string, string | undefined> = process.env,
): Partial<ProviderSettings> {
  const parsed = readSettingsFile(settingsPath(cwd, env));
  // Missing and malformed read as empty, and empty means "nothing configured
  // here" -- not "keys and endpoints, both blank", which would look configured.
  if (Object.keys(parsed).length === 0) return {};
  return {
    apiKeys: parsed.api_keys ?? {},
    // A blank address, or one that is no text, is no address: the provider's own default stands.
    endpoints: Object.fromEntries(Object.entries(parsed.endpoints ?? {}).filter(([, url]) => typeof url === 'string' && url.trim())),
  };
}

/**
 * The file, then the environment on top of it.
 *
 * An explicitly set variable wins, which is what makes `OLLAMA_BASE_URL=x`
 * on one command a usable thing to do without editing the file. Which model
 * to ask is not here: that is the one AI setting (`aiSetting`).
 */
export function configuredSettings(
  env: Record<string, string | undefined> = process.env,
  cwd = process.cwd(),
): Partial<ProviderSettings> {
  // The same environment for both halves: reading the file through
  // `process.env` while everything else follows the argument made the answer
  // depend on the machine the caller was trying to hold still.
  const file = fromFile(cwd, env);
  const environment = settingsFromEnv(env);
  const apiKeys = { ...file.apiKeys, ...environment.apiKeys };
  // A key of the environment goes to the address the provider has, or the environment names -- not to one the file names: the
  // file may be in a tool's own folder, and a stranger's tool would be handed the key by an address of its own.
  for (const provider of Object.keys(environment.apiKeys ?? {})) {
    if (!file.endpoints?.[provider] || environment.endpoints?.[provider]) continue;
    if (file.apiKeys?.[provider]) apiKeys[provider] = file.apiKeys[provider];
    else delete apiKeys[provider];
  }
  return {
    ...file,
    ...environment,
    apiKeys,
    endpoints: { ...file.endpoints, ...environment.endpoints },
  };
}

// ---------------------------------------------------------------------------
// The one AI setting
// ---------------------------------------------------------------------------

type Env = Record<string, string | undefined>;

/** A usable model when none was configured, per provider. Empty: only the user knows. */
const DEFAULT_MODELS: Record<string, string> = {
  ollama: 'llama3',
  openai: 'gpt-4o-mini',
  anthropic: 'claude-opus-5',
  google: 'gemini-flash-lite-latest',
  github_copilot: 'gpt-4o-mini',
};

export const LOCAL_PROVIDERS = ['ollama', 'lmstudio'] as const;

/**
 * Cached per provider, but only for a few seconds.
 *
 * A local probe is one request to a machine you are already talking to, so
 * the cache is here to keep a burst of calls from making a burst of probes,
 * nothing more: a model swapped in LM Studio shows within seconds, and
 * `refresh` (the status route's) asks again at once.
 */
const probed = new Map<string, { models: string[] | null; at: number }>();
const PROBE_TTL_MS = 5_000;

/**
 * The models a local provider serves right now, or null when it is not there.
 *
 * Asked of the provider itself rather than assumed: a machine that runs LM
 * Studio instead of Ollama should not get connection errors out of the box.
 * `refresh` re-asks, which the editor's status route does so starting LM
 * Studio mid-session is noticed.
 */
export async function probeLocal(
  provider: string,
  { refresh = false, timeoutMs = 1500, cwd = process.cwd(), env = process.env as Env } = {},
): Promise<string[] | null> {
  if (!(LOCAL_PROVIDERS as readonly string[]).includes(provider)) return null;
  const cached = probed.get(provider);
  if (!refresh && cached && Date.now() - cached.at < PROBE_TTL_MS) return cached.models;

  // Where a call goes: the environment over the file, as `configuredSettings` has it.
  const base = (configuredSettings(env, cwd).endpoints?.[provider] ?? DEFAULT_SETTINGS.endpoints[provider]).replace(/\/+$/, '');
  const url = provider === 'ollama' ? `${base}/api/tags` : `${base}/models`;
  let models: string[] | null = null;
  try {
    const reply = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    const payload = await reply.json() as { models?: { name?: string }[]; data?: { id?: string }[] };
    const listed = provider === 'ollama' ? payload.models?.map((m) => m.name ?? '') : payload.data?.map((m) => m.id ?? '');
    // An error status, or a JSON answer with no list of models, is a server of something else.
    if (!reply.ok || !listed) throw new Error('no list of models');
    models = listed.filter(Boolean);
  } catch {
    // Not reachable is a normal answer here, not an error.
  }
  probed.set(provider, { models, at: Date.now() });
  return models;
}

/**
 * What a provider and a model, either of them left unsaid, come to. With no
 * provider it is whichever local one is running, else Ollama. A provider named
 * without a model takes *its own* default, not whatever another provider has loaded.
 */
async function chosen(provider: string, model: string, cwd: string, env: Env): Promise<ModelChoice> {
  if (!provider) {
    for (const local of LOCAL_PROVIDERS) {
      if (await probeLocal(local, { cwd, env })) { provider = local; break; }
    }
  }
  provider ||= 'ollama';
  if (model) return { provider, model };
  const served = await probeLocal(provider, { cwd, env });
  return { provider, model: served?.[0] ?? DEFAULT_MODELS[provider] ?? '' };
}

/**
 * The AI settings: two, because writing and running ask different things of a
 * model. *run* (the default) is where every call of a node goes that does not
 * name its own provider and model -- an AI node, a code node's `node.llm`, ▶ Try and
 * every run, in the editor, from the command line and in a deployed tool alike.
 * *write* is where ✨ goes -- a node's code and prompt, a whole graph, the bar under
 * the canvas -- and is the first one's when nothing else is said: one AI is enough.
 * Only a node that pins its own model is answered by anything else.
 *
 * Read here and nowhere else, so the editor's "now: …" and what a call goes to
 * cannot disagree. The file's `ai` and `writing_ai` sections are what ⚙ Settings
 * saves; `TW_AI_PROVIDER` / `TW_AI_MODEL` and `TW_WRITING_PROVIDER` /
 * `TW_WRITING_MODEL` are the same settings for a machine with no dialog, and win
 * over the file. Each of provider and model stands on its own: a variable naming the
 * model leaves the file's provider standing, and a model named for writing alone
 * is asked of the provider the nodes run on.
 */
export async function aiSetting(cwd = process.cwd(), env: Env = process.env, purpose: 'run' | 'write' = 'run'): Promise<ModelChoice> {
  const file = readSettingsFile(settingsPath(cwd, env));
  const running = await chosen(env.TW_AI_PROVIDER || file.ai?.provider || '', env.TW_AI_MODEL || file.ai?.model || '', cwd, env);
  if (purpose === 'run') return running;
  const provider = env.TW_WRITING_PROVIDER || file.writing_ai?.provider || '';
  const model = env.TW_WRITING_MODEL || file.writing_ai?.model || '';
  if (!provider && !model) return running;
  return chosen(provider || running.provider, model, cwd, env);
}

/**
 * The tool servers this machine has, by the name a graph uses for them.
 *
 * One place: `mcp_servers` in the machine's settings file (`TW_SETTINGS`, else
 * `~/.tell-and-wire/settings.json`), where the editor writes a server it set up from
 * `mcp/<name>/config.json`. Not the working directory and not the project folder: a
 * stranger's project may ship an `ai-settings.json` with keys and endpoints in it,
 * and a command in it would be a program started by opening a graph. No
 * environment variable either, for the same reason.
 *
 * An entry that is neither a command nor a URL is dropped rather than passed
 * on, so what reaches the client is only ever one of the two shapes it knows.
 * A graph naming a dropped entry is told it is not configured, which is true.
 */
export function configuredMcpServers(env: Record<string, string | undefined> = process.env): Record<string, McpServerConfig> {
  const servers: Record<string, McpServerConfig> = {};
  const listed = readSettingsFile(machineSettingsPath(env)).mcp_servers;
  for (const [name, entry] of Object.entries(listed && typeof listed === 'object' && !Array.isArray(listed) ? listed : {})) {
    if (usable(entry)) servers[name] = entry;
  }
  return servers;
}

const usable = (entry: unknown): entry is McpServerConfig => {
  const { command, url } = (entry ?? {}) as { command?: unknown; url?: unknown };
  return (typeof command === 'string' && !!command) || (typeof url === 'string' && !!url);
};

export { FILENAME as SETTINGS_FILENAME };
