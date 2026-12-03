// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { startPage } from '../../../gui/notebook/page.ts';
import Dock from './Dock';
import { useNotebook } from '../document/store';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const store = () => useNotebook.getState();
let root: Root;
let screen: HTMLElement;

afterEach(async () => {
  await act(async () => { root.unmount(); });
  screen.remove();
});

describe('the dock under the page', () => {
  it('says what it cannot draw and stays: the tabs can be chosen, and Undo brings it back', async () => {
    store().start(startPage('Tool'));
    screen = document.createElement('div');
    document.body.appendChild(screen);
    root = createRoot(screen);
    await act(async () => { root.render(createElement(() => createElement(Dock, { doc: useNotebook((s) => s.doc)! }))); });
    await act(async () => { store().show({ dockOpen: true, tab: 'cells', window: store().doc!.windows[0].id }); });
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
