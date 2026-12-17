// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ReactFlowProvider } from 'reactflow';
import type { GraphNode } from '../../document/graph';
import { useGraphStore } from '../../document/store/graphStore';
import { NODE_KINDS } from '../../document/model/nodeKinds';
import { WIDGET_BUILDERS } from '../../elements/registry';
import { ShowBlock } from '../views/BlockNames';
import GraphCanvas from './GraphCanvas';

/**
 * The canvas in a page, used with a mouse and a keyboard: what a click, a
 * drag and a key do to the graph and to its undo steps -- ReactFlow's events
 * as they arrive, not the store's actions called by hand.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const store = () => useGraphStore.getState();
const node = (id: string) => store().rfNodes.find((item) => item.id === id)?.data.graphNode as GraphNode | undefined;
let root: Root;
let screen: HTMLElement;
/** The block of the GUI a card sent the person to. */
let went: string | null;

/** A code node wired to an end point, which a block of the GUI shows. */
beforeEach(async () => {
  const answer = { ...WIDGET_BUILDERS.text_io.create('answer', 'Answer', 'output'), shows: 'shown' };
  store().loadGraph({
    metadata: { name: 'Canvas', description: '', gui_scheme: 'night' },
    nodes: [
      { ...NODE_KINDS.code.create('count'), label: 'Count' },
      { ...NODE_KINDS.end.create('shown'), position: { x: 400, y: 0 } },
    ],
    edges: [
      { id: 'e', source_node_id: 'count', source_port_id: 'output', target_node_id: 'shown', target_port_id: 'value' },
    ],
    gui: { blocks: [answer] },
  });
  went = null;
  screen = document.createElement('div');
  document.body.appendChild(screen);
  root = createRoot(screen);
  await act(async () => {
    root.render(createElement(ShowBlock.Provider, { value: (id) => { went = id; } },
      createElement(ReactFlowProvider, null, createElement(GraphCanvas, { active: true }))));
  });
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  screen.remove();
});

/** The card of node *id*, as ReactFlow draws it. */
const card = (id: string): HTMLElement => screen.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`)!;

/**
 * A mouse event of *type* on *target*, at *x*, *y* on the screen. Handled at
 * once: a canvas of no size, as it is here, pans by itself on every frame of
 * a drag, and a wait for React to settle would wait for that.
 */
function mouse(target: EventTarget, type: string, x = 10, y = 10, buttons = 0): void {
  act(() => {
    target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window, button: 0, buttons, clientX: x, clientY: y }));
  });
}

/** Node *id* clicked: chosen, and the keys are pressed on it. */
function choose(id: string): void {
  mouse(card(id), 'mousedown');
  mouse(card(id), 'mouseup');
  mouse(card(id), 'click');
  act(() => { card(id).focus(); });
}

/** *key* pressed on *target*, and let go. */
function press(target: EventTarget, key: string): void {
  for (const type of ['keydown', 'keyup']) {
    act(() => { target.dispatchEvent(new KeyboardEvent(type, { key, bubbles: true, cancelable: true })); });
  }
}

/** What the store is asked by hand, as a panel or a menu would ask it. */
const done = (change: () => void) => act(() => { change(); });

describe('Delete on the canvas', () => {
  it('takes the node, its wires and the block that shows it without asking, as one undo step', () => {
    // ReactFlow took a node's wires first, then the node: two steps of Ctrl+Z.
    choose('shown');
    press(card('shown'), 'Delete');
    expect(node('shown')).toBeUndefined();
    expect(store().rfEdges).toEqual([]);
    expect(store().gui[0].shows).toBeUndefined();
    expect(store().past).toHaveLength(1);
    done(() => store().undo());
    expect(node('shown')).toBeDefined();
    expect(store().rfEdges.map((edge) => edge.id)).toEqual(['e']);
    expect(store().gui[0].shows).toBe('shown');
  });
});

describe('Opening a node', () => {
  it('is a double-click or Enter on it; a click only chooses it', () => {
    choose('count');
    expect(store().rfNodes.find((item) => item.id === 'count')?.selected).toBe(true);
    expect(store().editingNodeId).toBeNull();
    mouse(card('count'), 'dblclick');
    expect(store().editingNodeId).toBe('count');
    done(() => store().setEditingNode(null));
    press(card('count'), 'Enter');
    expect(store().editingNodeId).toBe('count');
  });
});

describe('An end point on the canvas', () => {
  it('says where its value goes -- a block, a file, or neither -- and a click on the block\'s name goes to the block without choosing the card', () => {
    const says = () => card('shown').textContent;
    expect(says()).toContain('→ GUI: Answer');
    mouse(card('shown').querySelector('button[title="Show “Answer” on the GUI tab"]')!, 'click');
    expect(went).toBe('answer');
    expect(store().rfNodes.find((item) => item.id === 'shown')?.selected).toBeFalsy();

    done(() => store().updateNode('shown', { config: { ...node('shown')!.config, write_mode: 'file', path: 'output/answer.md' } }));
    expect(says()).toContain('→ file: output/answer.md');
    expect(says()).not.toContain('no block');

    done(() => { store().updateNode('shown', { config: { ...node('shown')!.config, write_mode: 'none' } }); store().setGui([]); });
    expect(says()).toContain('→ no block, no file');
  });
});

describe('A card in the hand', () => {
  it('is put nowhere on Escape, nor when it is let go off the canvas; let go on it, it is put where it would land', () => {
    // The canvas has no size here: give it one, so that there is an outside.
    const bounds = { left: 0, top: 0, right: 1000, bottom: 700, width: 1000, height: 700, x: 0, y: 0, toJSON: () => ({}) };
    Object.assign(screen.firstElementChild!, { getBoundingClientRect: () => bounds });
    const at = (id: string) => store().rfNodes.find((item) => item.id === id)!.position;
    // The card is taken at its centre, and held in the space between the two columns: the second column slides over.
    const hold = (id: string, x: number, y: number, to: { x: number; y: number }): void => {
      mouse(card(id), 'mousedown', x, y, 1);
      mouse(document, 'mousemove', x + 3, y, 1);
      mouse(document, 'mousemove', to.x + 3, to.y, 1);
    };
    const start = store().table;
    hold('count', 190, 230, { x: 400, y: 230 });
    expect(store().aim?.opens).toBe(1);
    expect(at('shown').x).toBe(910);
    press(document.body, 'Escape');
    expect([store().aim, at('shown').x, store().table, store().past.length]).toEqual([null, 490, start, 0]);
    // The button comes up after that: nothing more is dropped.
    mouse(document, 'mouseup', 403, 230);
    expect([store().table, store().past.length]).toEqual([start, 0]);

    hold('count', 190, 230, { x: 400, y: 230 });
    expect(store().aim?.opens).toBe(1);
    mouse(document, 'mousemove', 403, -60, 1);
    expect([store().aim, at('shown').x]).toEqual([null, 490]);
    mouse(document, 'mouseup', 403, -60);
    expect([store().table, store().past.length]).toEqual([start, 0]);

    // Let go on the canvas, a card is put into the row below.
    hold('shown', 610, 230, { x: 610, y: 456 });
    mouse(document, 'mouseup', 613, 456);
    expect([store().table, store().past.length]).toEqual([[['count', null], [null, 'shown']], 1]);
  });
});
