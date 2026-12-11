// The AI providers as a person is told of them where one is chosen, so that both products' ⚙ Settings say the same of each.
//
// What a provider is called, what it costs, where one is got and where its key comes from. The ids are those the settings
// file and a node use; how each is reached is the runtime's (`backend/deployment/runtime/ai/providers.ts`).

/** A provider by the name the settings file and a node use; `default` is "not set". */
export type AIProvider =
  'default' | 'ollama' | 'openai' | 'openai_compatible' | 'anthropic' | 'lmstudio' | 'google' | 'github_copilot';

export const AI_PROVIDER_LABELS: Record<AIProvider, string> = {
  // Shown only where the caller names it: on a node it is the one AI setting, in ⚙ Settings it is that setting left unset.
  default: 'Default',
  ollama: 'Ollama (local)',
  lmstudio: 'LM Studio (local)',
  openai: 'OpenAI',
  openai_compatible: 'OpenAI-compatible endpoint',
  anthropic: 'Anthropic',
  google: 'Google Gemini',
  github_copilot: 'GitHub Models',
};

/**
 * What each provider costs to use, shown in the picker: a tool is usable for nothing -- a local model, or a hosted free
 * tier --, and the one question a newcomer has is "which of these will bill me?". Deliberately no numbers: free-tier
 * limits change, and a stale figure in a dropdown is worse than none.
 */
const AI_PROVIDER_COST: Record<AIProvider, string> = {
  default: '',
  ollama: 'free, local',
  lmstudio: 'free, local',
  openai: 'paid',
  openai_compatible: 'depends on the endpoint',
  anthropic: 'paid',
  google: 'free tier',
  github_copilot: 'free tier',
};

/** A provider as a picker lists it: for a local one whether it is running, else what using it costs. */
export function providerOption(provider: AIProvider, local?: { reachable: boolean }): string {
  const detail = local ? (local.reachable ? '✓ running' : 'not running') : AI_PROVIDER_COST[provider];
  return detail ? `${AI_PROVIDER_LABELS[provider]} — ${detail}` : AI_PROVIDER_LABELS[provider];
}

/** Where an AI comes from and what it takes, said under the provider that is chosen: the first question of someone who has none yet. */
export const PROVIDER_HELP: Partial<Record<AIProvider, string>> = {
  ollama: 'Free, on your computer or another one: install Ollama (ollama.com), then run `ollama pull llama3` in a terminal.',
  lmstudio: 'Free, on your computer: load a model in LM Studio and start its local server.',
  google: 'Free tier: get a key at aistudio.google.com/apikey and paste it below.',
  github_copilot: 'Free tier: a GitHub token with the models:read scope, pasted below.',
  openai: 'Paid: paste a key below.',
  anthropic: 'Paid: paste a key below.',
  openai_compatible: 'Any server that speaks the OpenAI API: its address below.',
};

/** Where each provider's key comes from, said where the key is typed. */
export const KEY_HINTS: Partial<Record<string, string>> = {
  openai: 'From platform.openai.com',
  anthropic: 'From console.anthropic.com',
  google: 'Free key from aistudio.google.com/apikey',
  github_copilot: 'A GitHub token with the models:read scope',
  openai_compatible: 'Whatever your endpoint expects',
};

/** The providers whose model may run on another computer: an address is theirs to give, as it is not a cloud service's. */
export const NETWORK_PROVIDERS: ReadonlySet<string> = new Set(['ollama', 'lmstudio', 'openai_compatible']);

/**
 * The model a provider just chosen starts with: the one saved, where it is the provider saved -- else none. A model name
 * belongs to the provider it was typed for: "llama3" under Gemini is a mistake.
 */
export function modelFor(provider: string, saved: { provider: string; model: string } | undefined): string {
  return saved && provider === (saved.provider || 'default') ? saved.model : '';
}
