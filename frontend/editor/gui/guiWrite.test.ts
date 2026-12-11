import { describe, it, expect, beforeEach } from 'vitest';
import { connectToNewPoint, insertBlock, patchBlock, removeBlock } from './guiWrite';
import type { GraphNode } from '../document/graph';
import { WIDGET_BUILDERS } from '../elements/registry';
import { useGraphStore } from '../document/store/graphStore';

const store = () => useGraphStore.getState();
const shown = () => store().gui;
const nodes = () => store().rfNodes.map((n) => n.data.graphNode as GraphNode);
const ofType = (type: string) => nodes().filter((node) => node.node_type === type);

describe('the GUI', () => {
  beforeEach(() => store().newGraph());

  it('is the document\'s own list of blocks, beside its nodes, saved and undone with the graph: no blocks, no GUI', () => {
    insertBlock(WIDGET_BUILDERS.text.create('title', 'Title', 'heading'));
    insertBlock(WIDGET_BUILDERS.plot_window.create('chart', 'Chart'));
    expect(shown().map((w) => w.id)).toEqual(['title', 'chart']);
    expect(store().exportGraph().gui).toEqual({ blocks: shown() });
    // A heading makes no node; a chart's end point is one.
    expect(ofType('end')).toHaveLength(1);
    expect(store().past).toHaveLength(2);
    store().undo();
    store().undo();
    expect(shown()).toEqual([]);
    expect(store().rfNodes).toEqual([]);
    store().redo();
    expect(shown().map((w) => w.id)).toEqual(['title']);
    removeBlock('title');
    expect(store().exportGraph()).not.toHaveProperty('gui');
  });

  it('sends to the GUI\'s start point -- one made for it, where there is none, in the same undo step -- and fires it while nothing else does; a button always does', () => {
    insertBlock(WIDGET_BUILDERS.text_io.create('question', 'Question', 'input'));
    expect(store().past).toHaveLength(1);
    expect(ofType('start').map((node) => node.id)).toEqual(['start']);
    // Alone on the GUI, its Enter is what starts the graph: no setting to make.
    expect(shown()[0]).toMatchObject({ sends_to: ['start'], fires: 'start' });
    // A second box sends too, and leaves the firing to the first.
    insertBlock(WIDGET_BUILDERS.text_io.create('topic', 'Topic', 'input'));
    expect(shown()[1]).toMatchObject({ sends_to: ['start'] });
    expect(shown()[1].fires).toBeUndefined();
    // A button is for nothing but firing: it fires whatever else does.
    insertBlock(WIDGET_BUILDERS.button.create('go', 'Go'));
    expect(ofType('start')).toHaveLength(1);
    expect(shown()[2]).toMatchObject({ fires: 'start' });
    expect(shown()[2].sends_to).toBeUndefined();
  });

  it('is connected to a point made for a block as asked, in one undo step: its data sent there, its event firing it, or the end point it shows', () => {
    insertBlock(WIDGET_BUILDERS.text.create('title', 'Title'));
    insertBlock(WIDGET_BUILDERS.text_io.create('box', 'Box', 'both'));
    const steps = store().past.length;
    connectToNewPoint('box', 'fires');
    expect(store().past.length).toBe(steps + 1);
    expect(shown()[1].fires).toBe('start_2');
    connectToNewPoint('box', 'sends_to');
    expect(shown()[1].sends_to).toEqual(['start', 'start_3']);
    connectToNewPoint('box', 'shows');
    expect(ofType('end').map((node) => node.id)).toEqual(['box', 'box_2']);
    expect(shown()[1].shows).toBe('box_2');
  });

  it('edits a block in place: a label typed is one undo step, and the end point named after the block follows it -- a renamed one does not', () => {
    insertBlock(WIDGET_BUILDERS.plot_window.create('chart', 'Chart'));
    insertBlock(WIDGET_BUILDERS.plot_window.create('second', 'Second'));
    store().updateNode('second', { label: 'Totals' });
    const labelOf = (id: string) => nodes().find((node) => node.id === id)!.label;
    const steps = store().past.length;

    patchBlock('chart', { label: 'Sizes' });
    expect([shown()[0].label, labelOf('chart')]).toEqual(['Sizes', 'Sizes']);
    expect(store().past.length).toBe(steps + 1);
    store().undo();
    expect([shown()[0].label, labelOf('chart')]).toEqual(['Chart', 'Chart']);

    // An end point somebody named keeps its name.
    patchBlock('second', { label: 'Sizes 2' });
    expect([shown()[1].label, labelOf('second')]).toEqual(['Sizes 2', 'Totals']);
    // A patch that changes nothing is no step.
    const done = store().past.length;
    patchBlock('second', { label: 'Sizes 2' });
    expect(store().past.length).toBe(done);
  });
});
