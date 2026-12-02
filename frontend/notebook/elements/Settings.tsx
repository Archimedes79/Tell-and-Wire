// ⚙ Settings of the notebook: which AI is asked, and what it takes to ask it -- its key, its address.
//
// One AI: it builds the page and the windows ask it. What is saved is this machine's `ai-settings.json`, the file the graph
// editor's settings write too; a second AI set there for writing is left as it is, and said. A key is written, never read back.

import { useEffect, useState } from 'react';
import type { ProviderStatus, SettingsPatch, SettingsStatus } from '../../../backend/notebook/api.ts';
import { call, wordsOf } from '../document/api';
import { AI_PROVIDER_LABELS, KEY_HINTS, modelFor, PROVIDER_HELP, providerOption, type AIProvider } from '../../../graph/authoring/providers.ts';

export default function Settings({ onClose }: { onClose: () => void }) {
  const [saved, setSaved] = useState<SettingsStatus | null>(null);
  const [status, setStatus] = useState<ProviderStatus | null>(null);
  const [provider, setProvider] = useState<AIProvider>('default');
  const [model, setModel] = useState('');
  const [endpoints, setEndpoints] = useState<Record<string, string>>({});
  /** Keys typed and not saved yet, by provider; and the stored keys to take away. */
  const [keys, setKeys] = useState<Record<string, string>>({});
  const [removing, setRemoving] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    call('aiSettings').then((data) => {
      setSaved(data);
      setProvider((data.ai.provider || 'default') as AIProvider);
      setModel(data.ai.model);
      setEndpoints(data.endpoints);
    }).catch((failed: unknown) => setError(wordsOf(failed, 'The AI settings file could not be read.')));
    // Which local models run, and what is in the way of the AI as it is saved.
    call('providers').then(setStatus, () => undefined);
  }, []);

  // The AI whose key and address are shown: the one chosen, or what "not set" comes to now.
  const asked = provider === 'default' ? status?.target.provider ?? '' : provider;
  const credential = saved?.credentials[asked];
  const going = removing.includes(asked);
  const served = status?.local[asked]?.models ?? [];
  const usual = status && asked === status.target.provider ? status.target.model : served[0];
  const typed = Object.fromEntries(Object.entries(keys).map(([id, key]) => [id, key.trim()]).filter(([, key]) => key));
  const unchanged = !saved || (
    provider === (saved.ai.provider || 'default') && model === saved.ai.model
    && Object.keys(saved.endpoints).every((id) => endpoints[id] === saved.endpoints[id])
    && !Object.keys(typed).length && !removing.length
  );
  const apart = !!saved && !!(saved.writing.provider || saved.writing.model);

  const save = async (): Promise<void> => {
    const patch: SettingsPatch = { ai: { provider, model }, endpoints, api_keys: typed, clear_keys: removing };
    setSaving(true);
    setError('');
    try {
      await call('saveAiSettings', patch);
      onClose();
    } catch (failed) {
      setError(wordsOf(failed, 'The AI settings file could not be saved.'));
      setSaving(false);
    }
  };

  return (
    <div className="nb-scrim" role="presentation">
      <form className="nb-dialog" role="dialog" aria-label="Settings" onSubmit={(event) => { event.preventDefault(); if (!unchanged && !saving) void save(); }}>
        <header>⚙ Settings<span className="nb-sp" /><button type="button" className="nb-btn quiet small" aria-label="Close" onClick={onClose}>✕</button></header>
        <div className="body nb-settings">
          <p className="nb-note">The AI that builds the page and that its windows ask. It is this computer's setting, not part of the page.</p>
          <label>
            Provider
            <select value={provider} onChange={(event) => { const next = event.target.value as AIProvider; setModel(modelFor(next, saved?.ai)); setProvider(next); }}>
              {(Object.keys(AI_PROVIDER_LABELS) as AIProvider[]).map((id) => (
                <option key={id} value={id}>{id === 'default' ? 'Not set (a local model that is running, else Ollama)' : providerOption(id, status?.local[id])}</option>
              ))}
            </select>
          </label>
          {PROVIDER_HELP[provider] && <p className="nb-note">{PROVIDER_HELP[provider]}</p>}
          <label>
            Model
            <input value={model} onChange={(event) => setModel(event.target.value)} placeholder={usual || 'its default model'} list="nb-models" />
            <datalist id="nb-models">{served.map((one) => <option key={one} value={one} />)}</datalist>
          </label>
          {credential && (
            <label>
              API key
              <span className="row">
                <input
                  type="password" autoComplete="off" disabled={going} value={keys[asked] ?? ''}
                  onChange={(event) => setKeys((now) => ({ ...now, [asked]: event.target.value }))}
                  placeholder={credential.configured ? `A key is set (${credential.source}). Type to replace it` : KEY_HINTS[asked] ?? 'Its API key'}
                />
                {credential.source === 'settings file' && (
                  <button type="button" className="nb-btn small" onClick={() => setRemoving((now) => (going ? now.filter((id) => id !== asked) : [...now, asked]))}>
                    {going ? 'Keep the key' : 'Remove'}
                  </button>
                )}
              </span>
              {going && <span className="nb-note">The key is removed when you save.</span>}
            </label>
          )}
          {saved && asked in saved.endpoints && (
            <label>
              Address
              <input
                className="mono" value={endpoints[asked] ?? ''} placeholder="https://my-endpoint.example.com/v1"
                onChange={(event) => setEndpoints((now) => ({ ...now, [asked]: event.target.value }))}
              />
            </label>
          )}
          {status && <p className="nb-note">Now: <b>{status.target.provider} / {status.target.model || 'no model'}</b></p>}
          {status?.problem && provider === (saved?.ai.provider || 'default') && <p className="trouble" role="status">{status.problem}</p>}
          {saved && saved.ai.environment.length > 0 && (
            <p className="nb-note">{saved.ai.environment.join(' and ')} {saved.ai.environment.length > 1 ? 'are' : 'is'} set where the notebook was started and wins over what is saved here.</p>
          )}
          {apart && status && (
            <p className="nb-note">Building the page uses another AI, <b>{status.writing.provider} / {status.writing.model || 'no model'}</b>, set apart in the graph editor or in the file below.{status.writing_problem && ` ${status.writing_problem}`}</p>
          )}
          {saved && <p className="nb-note">Saved in {saved.settings_file}</p>}
          {error && <p className="trouble" role="alert">{error}</p>}
        </div>
        <footer>
          <button type="button" className="nb-btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="nb-btn primary" disabled={unchanged || saving}>{saving ? 'Saving…' : 'Save'}</button>
        </footer>
      </form>
    </div>
  );
}
