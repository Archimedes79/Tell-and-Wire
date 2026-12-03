// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement, Fragment } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { addBlock, startPage } from '../../../gui/notebook/page.ts';
import Page from '../gui/Page';
import Dock from './Dock';
import { useNotebook } from '../document/store';

/** The page and the dock under it, used as they are: nothing has to be chosen with a button before the dock shows what the page does. */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const store = () => useNotebook.getState();
let root: Root;
let screen: HTMLElement;

function Host() {
  const doc = useNotebook((s) => s.doc)!;
  return createElement(Fragment, null, createElement(Page, { doc, writing: true }), createElement(Dock, { doc }));
}

afterEach(async () => {
  await act(async () => { root.unmount(); });
  screen.remove();
});

describe('the dock under the page', () => {
  it('lists the window a person is in (else the first), shows every window under the hood, and a box there opens its cell', async () => {
    store().start(startPage('Tool'));
    store().edit((doc) => addBlock(doc, 'window'));
    const [first, second] = store().doc!.windows;
    screen = document.createElement('div');
    document.body.appendChild(screen);
    root = createRoot(screen);
    await act(async () => { root.render(createElement(Host)); });
    const bar = () => screen.querySelector('.nb-dock-bar')!.textContent;

    await act(async () => { store().show({ dockOpen: true, tab: 'cells' }); });
    expect(bar()).toContain(`Window: ${first.title}`);
    await act(async () => { screen.querySelector(`[data-window="${second.id}"] .nb-field.in`)!.dispatchEvent(new Event('pointerdown', { bubbles: true })); });
    expect(bar()).toContain(`Window: ${second.title}`);

    await act(async () => { store().show({ tab: 'hood' }); });
    expect(screen.querySelectorAll('section[aria-label^="Flow of"]')).toHaveLength(2);
    await act(async () => { screen.querySelector<HTMLButtonElement>(`section[aria-label="Flow of ${first.title}"] .nb-node.do`)!.click(); });
    expect(store()).toMatchObject({ window: first.id, tab: 'cells' });
    expect(screen.querySelector(`.nb-dock-body [aria-label="Do: ${first.steps[0].name}"]`)).not.toBeNull();
  });

  it('says what it cannot draw and stays: the tabs can be chosen, and Undo brings it back', async () => {
    store().start(startPage('Tool'));
    screen = document.createElement('div');
    document.body.appendChild(screen);
    root = createRoot(screen);
    await act(async () => { root.render(createElement(() => createElement(Dock, { doc: useNotebook((s) => s.doc)! }))); });
    await act(async () => { store().show({ dockOpen: true, tab: 'cells' }); });
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    // A window no list of cells can be made of.
    await act(async () => { store().edit((doc) => ({ ...doc, windows: doc.windows.map((window) => ({ ...window, steps: null as never })) })); });
    expect(screen.querySelector('.nb-dock-body [role="alert"]')!.textContent).toContain('This could not be shown');
    expect(screen.querySelectorAll('[role="tab"]')).toHaveLength(3);
    await act(async () => { store().undo(); });
    expect(screen.querySelector('.nb-dock-body [aria-label="Ask"]')).not.toBeNull();
    quiet.mockRestore();
  });
});
