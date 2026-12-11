// The wire between a product and its page for the AI settings: which AI runs and which writes, and their keys and addresses.
//
// Rows both products' tables hold (`NOTEBOOK_API`, `EDITOR_API`), answered by `settingsRoutes` (`settings.ts`). Types and plain data, so a page may
// import them. A package of a tool does not carry this: it only says which model it calls.

import { route } from '../deployment/host/api.ts';
import type { Target } from './ask.ts';

export type { Target };

/** A settings dialog's view of `ai-settings.json`: whether a key is set, never the key. */
export interface SettingsStatus {
  settings_file: string;
  /**
   * The AI the nodes run on, as the file saves it, '' for unset; `environment` names
   * the variables that set it on this machine instead, and win.
   */
  ai: { provider: string; model: string; environment: string[] };
  /** The same for the AI that writes (✨); all '' where it is the one the nodes run on. */
  writing: { provider: string; model: string; environment: string[] };
  endpoints: Record<string, string>;
  credentials: Record<string, { configured: boolean; source: string }>;
}

export interface SettingsPatch {
  /** The AI the nodes run on. A provider of 'default' or '' leaves it unset. */
  ai?: { provider?: string; model?: string };
  /** The AI that writes. Left unset, it is the one the nodes run on. */
  writing?: { provider?: string; model?: string };
  endpoints?: Record<string, string>;
  /** A key left blank leaves the stored one alone. */
  api_keys?: Record<string, string>;
  /** Providers whose stored key is to be removed. */
  clear_keys?: string[];
}

/** Which providers answer right now, and what the one AI setting resolves to. */
export interface ProviderStatus {
  local: Record<string, { reachable: boolean; models: string[] }>;
  /** What the AI the nodes run on resolves to right now: what every call of a node that names no model of its own goes to. */
  target: Target;
  /** What the AI that writes (✨) resolves to: `target`, where it is not set apart. */
  writing: Target;
  /** Why that cannot answer yet -- a server not running, a key or a model not there -- as a sentence for whoever puts it right; empty when nothing is in the way. */
  problem: string;
  /** The same for `writing`. */
  writing_problem: string;
}

export const SETTINGS_API = {
  aiSettings: route<void, SettingsStatus>('GET', '/api/ai/settings'),

  saveAiSettings: route<SettingsPatch, SettingsStatus>('POST', '/api/ai/settings'),

  providers: route<void, ProviderStatus>('GET', '/api/ai/providers'),
} as const;
