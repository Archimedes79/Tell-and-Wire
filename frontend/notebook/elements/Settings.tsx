// ⚙ Settings of the notebook: which AI runs the tool, which one builds it, and what it takes to ask them -- a key, an address.
//
// Two AIs, as in the graph editor's settings, and the same one unless set apart. What is saved is this machine's
// `ai-settings.json`, the file the graph editor's settings write too. A key is written, never read back.

import { useEffect, useState, type ReactNode } from 'react';
import type { ProviderStatus, SettingsPatch, SettingsStatus } from '../../../backend/notebook/api.ts';
import { call, wordsOf } from '../document/api';
import { AI_PROVIDER_LABELS, KEY_HINTS, modelFor, PROVIDER_HELP, providerOption, type AIProvider } from '../../../graph/authoring/providers.ts';

/** One of the two AIs as it is chosen here; `default` is "not set". */
type Choice = { provider: AIProvider; model: string };
type Saved = SettingsStatus['ai'];

const NOT_SET: Choice = { provider: 'default', model: '' };
const choiceOf = (saved: Saved): Choice => ({ provider: (saved.provider || 'default') as AIProvider, model: saved.model });
const isAsSaved = (choice: Choice, saved: Saved): boolean => choice.provider === (saved.provider || 'default') && choice.model === saved.model;

export default function Settings({ onClose }: { onClose: () => void }) {
  const [saved, setSaved] = useState<SettingsStatus | null>(null);
  const [status, setStatus] = useState<ProviderStatus | null>(null);
  const [run, setRun] = useState<Choice>(NOT_SET);
  const [build, setBuild] = useState<Choice>(NOT_SET);
  const [endpoints, setEndpoints] = useState<Record<string, string>>({});
  /** Keys typed and not saved yet, by provider; and the stored keys to take away. */
  const [keys, setKeys] = useState<Record<string, string>>({});
  const [removing, setRemoving] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    call('aiSettings').then((data) => {
      setSaved(data);
      setRun(choiceOf(data.ai));
      setBuild(choiceOf(data.writing));
      setEndpoints(data.endpoints);
    }).catch((failed: unknown) => setError(wordsOf(failed, 'The AI settings file could not be read.')));
    // Which local models run, and what is in the way of the AIs as they are saved.
    call('providers').then(setStatus, () => undefined);
  }, []);

  // The provider each one comes to: the one chosen, or what leaving it unset means now.
  const runs = run.provider === 'default' ? status?.target.provider ?? '' : run.provider;
  const builds = build.provider === 'default' ? runs : build.provider;
  const served = (provider: string): string[] => status?.local[provider]?.models ?? [];
  /** The model asked of *provider* where none is named: what it comes to now, else the first one a local server has. */
  const usual = (provider: string, now: ProviderStatus['target'] | undefined): string | undefined => (now?.provider === provider ? now.model : served(provider)[0]);

  const typed = Object.fromEntries(Object.entries(keys).map(([id, key]) => [id, key.trim()]).filter(([, key]) => key));
  const unchanged = !saved || (
    isAsSaved(run, saved.ai) && isAsSaved(build, saved.writing)
    && Object.keys(saved.endpoints).every((id) => endpoints[id] === saved.endpoints[id])
    && !Object.keys(typed).length && !removing.length
  );

  const save = async (): Promise<void> => {
    const patch: SettingsPatch = { ai: run, writing: build, endpoints, api_keys: typed, clear_keys: removing };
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

  /** What it takes to ask *provider*: its key and its server's address, where it has either. */
  const connection = (provider: string) => {
    const credential = saved?.credentials[provider];
    const going = removing.includes(provider);
    return (
      <>
        {credential && (
          <label>
            API key
            <span className="row">
              <input
                type="password" autoComplete="off" disabled={going} value={keys[provider] ?? ''}
                onChange={(event) => setKeys((now) => ({ ...now, [provider]: event.target.value }))}
                placeholder={credential.configured ? `A key is set (${credential.source}). Type to replace it` : KEY_HINTS[provider] ?? 'Its API key'}
              />
              {credential.source === 'settings file' && (
                <button type="button" className="nb-btn small" onClick={() => setRemoving((now) => (going ? now.filter((id) => id !== provider) : [...now, provider]))}>
                  {going ? 'Keep the key' : 'Remove'}
                </button>
              )}
            </span>
            {going && <span className="nb-note">The key is removed when you save.</span>}
          </label>
        )}
        {saved && provider in saved.endpoints && (
          <label>
            Address
            <input
              className="mono" value={endpoints[provider] ?? ''} placeholder="https://my-endpoint.example.com/v1"
              onChange={(event) => setEndpoints((now) => ({ ...now, [provider]: event.target.value }))}
            />
          </label>
        )}
      </>
    );
  };

  /** One of the two: its provider and model, how it is reached, what it comes to as saved and what is in the way of that. */
  const ai = ({ id, title, about, unset, choice, choose, was, models, placeholder, now, trouble, reached }: {
    id: string; title: string; about: string; unset: string; choice: Choice; choose: (next: Choice) => void; was: Saved | undefined;
    models: string[]; placeholder: string | undefined; now: ProviderStatus['target'] | undefined; trouble: string | undefined; reached: ReactNode;
  }) => (
    <section aria-label={title}>
      <h3>{title}</h3>
      <p className="nb-note">{about}</p>
      <label>
        Provider
        <select value={choice.provider} onChange={(event) => { const next = event.target.value as AIProvider; choose({ provider: next, model: modelFor(next, was) }); }}>
          {(Object.keys(AI_PROVIDER_LABELS) as AIProvider[]).map((id) => (
            <option key={id} value={id}>{id === 'default' ? unset : providerOption(id, status?.local[id])}</option>
          ))}
        </select>
      </label>
      {PROVIDER_HELP[choice.provider] && <p className="nb-note">{PROVIDER_HELP[choice.provider]}</p>}
      <label>
        Model
        <input value={choice.model} onChange={(event) => choose({ ...choice, model: event.target.value })} placeholder={placeholder || 'its default model'} list={id} />
        <datalist id={id}>{models.map((one) => <option key={one} value={one} />)}</datalist>
      </label>
      {reached}
      {now && <p className="nb-note">Now: <b>{now.provider} / {now.model || 'no model'}</b></p>}
      {trouble && <p className="trouble" role="status">{trouble}</p>}
      {was && was.environment.length > 0 && (
        <p className="nb-note">{was.environment.join(' and ')} {was.environment.length > 1 ? 'are' : 'is'} set where the notebook was started and wins over what is saved here.</p>
      )}
    </section>
  );

  return (
    <div className="nb-scrim" role="presentation" onKeyDown={(event) => { if (event.key === 'Escape') onClose(); }}>
      <form className="nb-dialog" role="dialog" aria-modal="true" aria-label="Settings" onSubmit={(event) => { event.preventDefault(); if (!unchanged && !saving) void save(); }}>
        <header>⚙ Settings<span className="nb-sp" /><button type="button" className="nb-btn quiet small" aria-label="Close" onClick={onClose}>✕</button></header>
        <div className="body nb-settings">
          {ai({
            id: 'nb-models-run', title: 'AI that runs the tool', about: 'What the windows ask when the tool is used.', unset: 'Not set (a local model that is running, else Ollama)',
            choice: run, choose: setRun, was: saved?.ai, models: served(runs), placeholder: usual(runs, status?.target), now: status?.target,
            trouble: run.provider === (saved?.ai.provider || 'default') ? status?.problem : '',
            reached: connection(runs),
          })}
          {ai({
            id: 'nb-models-build', title: 'AI that builds the tool', about: 'What writes the page and its windows. A larger model may be worth it here.', unset: 'Same as the AI that runs the tool',
            choice: build, choose: setBuild, was: saved?.writing, models: served(builds),
            placeholder: build.provider === 'default' ? run.model || usual(runs, status?.target) : usual(builds, status?.writing), now: status?.writing,
            // Said once: where it is the same trouble as above, above is where it is put right.
            trouble: build.provider === (saved?.writing.provider || 'default') && status?.writing_problem !== status?.problem ? status?.writing_problem : '',
            reached: build.provider === 'default' ? null : build.provider === runs ? <p className="nb-note">Reached the same way as above.</p> : connection(builds),
          })}
          {saved && <p className="nb-note">This computer&apos;s settings, not part of the tool. Saved in {saved.settings_file}</p>}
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
