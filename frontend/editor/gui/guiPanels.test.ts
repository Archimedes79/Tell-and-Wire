// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { GraphNode } from '../document/graph';
import { WIDGET_BUILDERS } from '../elements/registry';
import { useGraphStore } from '../document/store/graphStore';
import { scheme } from '../../deployment/gui/kit/ui/scheme';
import { insertBlock } from './guiWrite';
import KeptFold from './KeptFold';
import OnTheGraph from './OnTheGraph';
import WidgetEditor from './WidgetEditor';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const store = () => useGraphStore.getState();

/** What is drawn, in a page of its own; taken down after the test. */
const drawn: Array<() => Promise<void>> = [];
async function draw(element: ReactElement): Promise<HTMLElement> {
  const screen = document.body.appendChild(document.createElement('div'));
  const root = createRoot(screen);
  await act(async () => { root.render(element); });
  drawn.push(() => act(async () => { root.unmount(); screen.remove(); }));
  return screen;
}
const click = (target: Element) => act(async () => { target.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

afterEach(async () => {
  for (const take of drawn.splice(0)) await take();
  vi.restoreAllMocks();
});

describe('the GUI tab\'s panels', () => {
  it('shows a block as firing no start point once the point it names is no longer one the GUI starts', async () => {
    store().newGraph();
    insertBlock(WIDGET_BUILDERS.button.create('go', 'Go'));
    const button = store().gui[0];
    const fires = (screen: HTMLElement) => screen.querySelector('[role="switch"]')!.getAttribute('aria-checked');
    expect(fires(await draw(createElement(OnTheGraph, { widget: button, onChange: () => {} })))).toBe('true');
    const start = store().rfNodes.find((node) => node.id === 'start')!.data.graphNode as GraphNode;
    await act(async () => { store().updateNode('start', { config: { ...start.config, started_by: 'call' } }); });
    const onChange = vi.fn();
    const stale = await draw(createElement(OnTheGraph, { widget: store().gui[0], onChange }));
    expect(fires(stale)).toBe('false');
    // The name stays in the file, so the panel offers to drop it.
    await click(stale.querySelector('button[aria-label^="Stop starting a run"]')!);
    expect(onChange).toHaveBeenCalledWith({ fires: null });
  });

  it('lists what was kept line by line, also two lines that read the same', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const kept = { nodes: { a: { values: 1 }, b: { values: 1 } }, gui: {} };
    const screen = await draw(createElement(KeptFold, { kept, nameOf: () => 'Same', busy: false, onStartOver: () => {} }));
    expect(screen.querySelectorAll('p.font-mono')).toHaveLength(2);
    expect(error).not.toHaveBeenCalled();
  });

  it('says where the settings of a block of a kind nobody knows would be, instead of taking the page down', async () => {
    // A kind from a model, a paste or a gui.json written by hand: selecting it once crashed the page.
    const unknown = { id: 'md', kind: 'markdown', label: '' } as never;
    const screen = await draw(createElement(WidgetEditor, { widget: unknown, onChange: () => {} }));
    expect(screen.textContent).toContain('does not know');
  });

  it('shows the scheme\'s surface as an unset background, so that choosing black sends a change', async () => {
    store().newGraph();
    const onChange = vi.fn();
    const screen = await draw(createElement(WidgetEditor, { widget: WIDGET_BUILDERS.text.create('t', 'T', 'body'), onChange }));
    const swatch = screen.querySelector<HTMLInputElement>('input[type="color"]')!;
    expect(swatch.value).toBe(scheme(store().metadata.gui_scheme).surface);
    // React reads the value through the prototype's setter; a plain assignment would look like no change.
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(swatch, '#000000');
      swatch.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(onChange).toHaveBeenCalledWith({ background: '#000000' });
  });
});
