// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { roundSnapshot, sessionView } from '../../../test/roundSnapshot';
import GuiApp from '../GuiApp';
import type { GuiWidget } from '../kit/guiWidget';
import { httpPort, setPort, type GuiPort, type RoundAsk } from '../kit/api/port';
import { forgetSession, useSession } from '../kit/api/session';
import { GuiSurface, type GuiModel } from './GuiSurface';

/**
 * A GUI in use, pressed and changed as a person does: what a block now holds
 * is handed on only for a block a round is given a value by, and a block that
 * starts the graph starts it by its name. A button pressed once sent its
 * press count as a value no graph takes, and the server turned the round down.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// What the server says of a delivered tool: a box to type in, a button, a box that shows. The button fires "run", which is sent the box.
vi.mock('../kit/api/client', async (actual) => ({
  ...(await actual<typeof import('../kit/api/client')>()),
  call: vi.fn(async (route: string) => (route === 'gui'
    ? {
      session: 's1', design_revision: 0, name: 'Tool', description: '', scheme: 'night', starts_whole: false, uses_model: false,
      blocks: [
        { id: 'in', kind: 'text_io', mode: 'input', label: 'Say', tone: 'plain', w: 8, h: 2 },
        { id: 'go', kind: 'button', label: 'Go', tone: 'plain', w: 4, h: 1 },
        { id: 'out', kind: 'text_io', mode: 'output', label: 'Answer', tone: 'plain', w: 8, h: 2 },
      ],
    }
    : { session: 's1', name: 'Tool', description: '', state: [], outputs: [], events: [{ name: 'run', label: 'Run', type: 'text', fired_by: ['go'], sends: [{ name: 'in', label: 'Say', type: 'text' }] }] })),
}));

const blocks = [
  { id: 'go', kind: 'button', label: 'Go', w: 4, h: 1 },
  { id: 'pick', kind: 'select', label: 'Pick', options: 'a\nb', value: 'a', w: 4, h: 1 },
] as GuiWidget[];
const gui: GuiModel = {
  name: 'Tool', description: '', blocks,
  valueOf: (block) => block.value, shownOn: () => undefined, busy: false, error: '', outputs: [],
  // As the graph's names say: the button is an event, the dropdown a value.
  fires: (block) => block.id === 'go', takes: (block) => block.id === 'pick',
};

let root: Root;
let host: HTMLElement;
/** What the GUI told its host, in order. */
const told: string[] = [];

beforeEach(async () => {
  told.length = 0;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root.render(createElement(GuiSurface, {
      gui,
      onValue: (block, value) => { told.push(`value ${block.id} ${JSON.stringify(value)}`); },
      onEvent: (block) => { told.push(`event ${block.id}`); },
    }));
  });
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  setPort();
  forgetSession();
});

describe('a GUI in use', () => {
  it('starts a round by a button\'s name, with no value of it, and hands on what a block that takes a value now holds', async () => {
    await act(async () => { host.querySelector('button')!.click(); });
    const select = host.querySelector('select')!;
    await act(async () => {
      select.value = 'b';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(told.slice(0, 2)).toEqual(['event go', 'value pick "b"']);
  });

  it('is a tool in use: what is typed goes with the press that starts the round, the result shown arrives in its block, and a round that fails says why beside it', async () => {
    // The tool as the page meets it: it is asked, and speaks only when the test says so.
    const asked: [string | null, RoundAsk][] = [];
    let tell!: Parameters<GuiPort['back']['watch']>[0];
    setPort({
      ...httpPort,
      start: { ...httpPort.start, requirements: async () => [], start: async (event, ask) => { asked.push([event, ask]); return { round_id: `r${asked.length}` }; } },
      back: { session: async () => sessionView('s1'), watch: (listeners) => { tell = listeners; return () => {}; } },
    });
    await act(async () => { root.render(createElement(GuiApp)); });

    const box = (id: string) => host.querySelector<HTMLTextAreaElement>(`#block-${id}`)!;
    const press = () => act(async () => { [...host.querySelectorAll('button')].find((one) => one.textContent === 'Go')!.click(); });
    const type = (text: string) => act(async () => {
      // As a person types: through the setter the page does not watch, then the event it does.
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box('in'), text);
      box('in').dispatchEvent(new Event('input', { bubbles: true }));
    });

    await type('hello');
    await press();
    expect(asked).toEqual([['run', { values: { in: 'hello' }, by: 'go' }]]);
    // The tool answers: the box that shows holds the result, and what was sent is let go of -- the session keeps it.
    await act(async () => {
      tell.session({ ...sessionView('s1', { in: 'hello' }), shown: { out: 'HELLO' } });
      tell.round(roundSnapshot('r1'));
    });
    expect(box('out').value).toBe('HELLO');
    expect(box('in').value).toBe('hello');
    expect(useSession.getState().edits).toEqual({});

    await type('again');
    await press();
    expect(asked[1]).toEqual(['run', { values: { in: 'again' }, by: 'go' }]);
    await act(async () => {
      tell.round(roundSnapshot('r2', { result: { status: 'error', node_results: [], outputs: {}, error: 'The model could not be reached.' } }));
    });
    expect(host.querySelector('[role="alert"]')!.textContent).toContain('The model could not be reached.');
    expect(box('out').value).toBe('HELLO');
  });
});
