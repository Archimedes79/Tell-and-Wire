// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { SettingsPatch, SettingsStatus } from '../../../backend/notebook/api.ts';

const GEMINI = 'https://generativelanguage.googleapis.com/v1beta/openai';
const status: SettingsStatus = {
  settings_file: '/here/ai-settings.json',
  ai: { provider: '', model: '', environment: [] },
  writing: { provider: '', model: '', environment: [] },
  endpoints: { ollama: 'http://localhost:11434', google: GEMINI },
  credentials: { google: { configured: false, source: '' }, openai: { configured: false, source: '' } },
};
const saved: SettingsPatch[] = [];
vi.mock('../document/api', async (actual) => ({
  ...(await actual<typeof import('../document/api')>()),
  call: vi.fn(async (route: string, body: SettingsPatch) => {
    if (route === 'aiSettings') return status;
    if (route === 'providers') return { local: {}, target: { provider: 'ollama', model: 'llama3' }, writing: { provider: 'ollama', model: 'llama3' }, problem: 'Ollama is not running.', writing_problem: '' };
    saved.push(body);
    return status;
  }),
}));

const { default: Settings } = await import('./Settings');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let screen: HTMLElement;
afterEach(async () => {
  await act(async () => { root.unmount(); });
  screen.remove();
});

/** What a person does in a box: React hears the value only through the element's own setter. */
async function enter(box: Element, value: string): Promise<void> {
  const proto = box.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(box, value);
    box.dispatchEvent(new Event(box.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  });
}

describe('the notebook\'s settings', () => {
  it('says what is in the way, and saves one AI to run the tool and another to build it, each with its key', async () => {
    const closed = vi.fn();
    screen = document.createElement('div');
    document.body.appendChild(screen);
    root = createRoot(screen);
    await act(async () => { root.render(createElement(Settings, { onClose: closed })); });
    const save = screen.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    expect(screen.querySelector('[role="status"]')!.textContent).toBe('Ollama is not running.');
    expect(save.disabled).toBe(true);

    const [runs, builds] = screen.querySelectorAll('section');
    await enter(runs.querySelector('select')!, 'google');
    await enter(runs.querySelector('input[type="password"]')!, ' my-key ');
    // Left unset it is the one above, and asks for nothing of its own.
    expect(builds.querySelector('input[type="password"]')).toBeNull();
    await enter(builds.querySelector('select')!, 'openai');
    await enter(builds.querySelector('input[type="password"]')!, 'other-key');
    await act(async () => { save.click(); });
    expect(saved).toEqual([{
      ai: { provider: 'google', model: '' }, writing: { provider: 'openai', model: '' },
      endpoints: status.endpoints, api_keys: { google: 'my-key', openai: 'other-key' }, clear_keys: [],
    }]);
    expect(closed).toHaveBeenCalled();
  });
});
