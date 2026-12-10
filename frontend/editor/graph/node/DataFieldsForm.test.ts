// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { NODE_KINDS } from '../../document/model/nodeKinds';
import { flushPanels } from '../../document/store/flushPanels';
import { useGraphStore } from '../../document/store/graphStore';
import { fieldName, startValue } from './DataFieldsForm';
import FilePane from './FilePane';
import { useNodePanel } from './nodePanel';

// The code box as a plain one: what is typed into it, and left, is what is looked at.
vi.mock('../writing/CodeSurface', () => ({
  default: ({ value, onChange }: { value: string; onChange: (text: string) => void }) =>
    createElement('textarea', { value, onChange: (event: { target: { value: string } }) => onChange(event.target.value) }),
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('a data node\'s fields by hand', () => {
  it('turns what was typed into a name a body can read and a wire can point at', () => {
    expect(fieldName('total')).toBe('total');
    expect(fieldName('  Running total ')).toBe('Running_total');
    expect(fieldName('how many?!')).toBe('how_many');
    expect(fieldName('Größe')).toBe('Größe');
    expect(fieldName('  ')).toBe('');
  });

  it('reads what a field starts as: a number, true, a list, a record -- else the words as typed', () => {
    expect(startValue('0')).toBe(0);
    expect(startValue('2.5')).toBe(2.5);
    expect(startValue('true')).toBe(true);
    expect(startValue('[]')).toEqual([]);
    expect(startValue('{"a": 1}')).toEqual({ a: 1 });
    expect(startValue('"quoted"')).toBe('quoted');
    expect(startValue('hello there')).toBe('hello there');
    expect(startValue('')).toBe('');
  });

  it('stores data.json as the box is left, or before a save: a name half typed takes no wire with it', async () => {
    const store = () => useGraphStore.getState();
    const data = NODE_KINDS.data.create('data');
    store().loadGraph({
      metadata: { name: 'T', description: '', gui_scheme: 'night' },
      nodes: [{ ...data, config: { ...data.config, data_value: { count: 0 } } }, NODE_KINDS.code.create('code')],
      edges: [{ id: 'w', source_node_id: 'data', source_port_id: 'count', target_node_id: 'code', target_port_id: 'input' }],
    });
    const held = () => store().rfNodes.find((item) => item.id === 'data')!.data.graphNode.config.data_value;
    function Pane() {
      const panel = useNodePanel('data');
      return createElement(FilePane, {
        node: panel.node()!, write: 'body', setConfig: panel.setConfig, updateNode: panel.change, flush: () => {},
        trying: { tried: null, running: false, start: async () => {} }, busy: false, onFix: () => {},
      });
    }
    const screen = document.body.appendChild(document.createElement('div'));
    const root = createRoot(screen);
    await act(async () => { root.render(createElement(Pane)); });
    const box = () => screen.querySelector('textarea')!;
    const type = (text: string) => act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box(), text);
      box().dispatchEvent(new Event('input', { bubbles: true }));
    });

    await type('{"coun": 0}');
    expect(held()).toEqual({ count: 0 });
    await type('{"count": 5}');
    await act(async () => { box().dispatchEvent(new FocusEvent('focusout', { bubbles: true })); });
    expect(held()).toEqual({ count: 5 });
    await type('{"count": 6}');
    await act(async () => { flushPanels(); });
    expect(held()).toEqual({ count: 6 });
    expect(store().rfEdges).toHaveLength(1);
    // An emptied box is no fault: it stores no fields, as it did.
    await type('');
    await act(async () => { box().dispatchEvent(new FocusEvent('focusout', { bubbles: true })); });
    expect(held()).toEqual({});
    expect(screen.textContent).not.toContain('Not JSON');
    await act(async () => { root.unmount(); });
  });
});
