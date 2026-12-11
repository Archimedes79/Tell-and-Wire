import { describe, it, expect } from 'vitest';
import { parseGraph } from '../../../graph/graph.ts';
import { registry } from '../../../graph/nodes/registry.ts';
import { completeGui } from '../../../gui/editor/complete.ts';
import { guiProblems } from '../../../gui/authoring/gui.ts';
import { problemsIn } from '../../../gui/authoring/check.ts';

/** A GUI a model wrote with the blocks but not what they connect to: the points a person would have been given are made. */
describe('a GUI written whole', () => {
  it('gets the start and end points its blocks need, and is whole', () => {
    const graph = parseGraph({
      nodes: [{ id: 'shout', node_type: 'code', config: {} }],
      gui: { blocks: [
        { id: 'word', kind: 'text_io', label: 'Word', mode: 'input' },
        { id: 'loud', kind: 'text_io', label: 'Loud', mode: 'output' },
      ] },
    });
    completeGui(graph, registry);
    const [start, end] = [graph.nodes.find((n) => n.node_type === 'start'), graph.nodes.find((n) => n.node_type === 'end')];
    expect(start).toMatchObject({ id: 'start', config: { started_by: 'gui' } });
    expect(end).toMatchObject({ id: 'result', label: 'Loud' });
    expect(graph.gui!.blocks).toMatchObject([{ id: 'word', sends_to: ['start'], fires: 'start' }, { id: 'loud', shows: 'result' }]);
    expect(guiProblems(graph, registry)).toEqual([]);
  });

  it('makes the points a block names, keeps those that are there, and leaves a choice of several to the person', () => {
    const graph = parseGraph({
      nodes: [
        { id: 'a', node_type: 'start', config: { started_by: 'gui' } },
        { id: 'b', node_type: 'start', config: { started_by: 'gui' } },
        { id: 'done', node_type: 'end', config: {} },
      ],
      gui: { blocks: [
        { id: 'go', kind: 'button', label: 'Go', fires: 'begin' },
        { id: 'ask', kind: 'button', label: 'Ask', sends_to: ['a'] },
        { id: 'name', kind: 'text_io', mode: 'input', sends_to: ['a'], fires: 'a' },
        { id: 'free', kind: 'text_io', mode: 'input' },
        { id: 'one', kind: 'text_io', mode: 'output', shows: 'done' },
        { id: 'two', kind: 'text_io', mode: 'output', shows: 'answer', label: 'Answer' },
      ] },
    });
    completeGui(graph, registry);
    expect(graph.nodes.map((n) => n.id)).toEqual(['a', 'b', 'done', 'begin', 'answer']);
    // "a" and "b" are both started by the GUI: which one "free" sends to is for the person to say.
    expect(graph.gui!.blocks.find((block) => block.id === 'free')?.sends_to).toBeUndefined();
    expect(graph.gui!.blocks.find((block) => block.id === 'two')).toMatchObject({ shows: 'answer' });
    // A button holds nothing to send: it means to fire the start point it names.
    const ask = graph.gui!.blocks.find((block) => block.id === 'ask')!;
    expect([ask.fires, ask.sends_to]).toEqual(['a', undefined]);

    // A memory field a block shows is there already, and a node named in other capitals is that node: neither gets a point of
    // its own, which could never be saved.
    const there = parseGraph({
      nodes: [{ id: 'total', node_type: 'end', config: {} }, { id: 'tally', node_type: 'data', config: { data_value: { count: 0 } } }],
      gui: { blocks: [
        { id: 'sum', kind: 'text_io', mode: 'output', shows: 'Total' },
        { id: 'n', kind: 'text_io', mode: 'output', shows: 'tally.count' },
      ] },
    });
    completeGui(there, registry);
    expect(there.nodes.map((n) => n.id)).toEqual(['total', 'tally']);
    expect(there.gui!.blocks.map((block) => block.shows)).toEqual(['total', 'tally.count']);
  });

  it('leaves an input that is handed the paths a file or folder block sends as it was written: check says it, in words a person can act on, and whatever part of the block it names', () => {
    const graph = parseGraph({
      nodes: [
        { id: 'go', node_type: 'start', config: { started_by: 'gui' } },
        { id: 'each', node_type: 'ai', inputs: [{ id: 'file', name: 'File', kind: 'input', data_type: 'text', multi: true, required: false, field: 'folder' }, { id: 'note', name: 'Note', kind: 'input', data_type: 'text', multi: false, required: false, field: 'word' }, { id: 'many', name: 'Many', kind: 'input', data_type: 'text', multi: false, required: false, field: 'folder.files' }], outputs: [] },
      ],
      edges: [
        { id: 'a', source_node_id: 'go', source_port_id: 'data', target_node_id: 'each', target_port_id: 'file' },
        { id: 'b', source_node_id: 'go', source_port_id: 'data', target_node_id: 'each', target_port_id: 'note' },
        { id: 'c', source_node_id: 'go', source_port_id: 'data', target_node_id: 'each', target_port_id: 'many' },
      ],
      gui: { blocks: [
        { id: 'folder', kind: 'input_picker', mode: 'directory', label: 'Folder', sends_to: ['go'] },
        { id: 'word', kind: 'text_io', mode: 'input', label: 'Word', sends_to: ['go'] },
      ] },
    });
    const said = () => problemsIn(graph).filter((one) => /names of the files/.test(one.plain ?? ''));
    // "folder" and "folder.files" alike: a block of files has no parts, and what the model is handed is the names.
    expect(said().map((one) => one.where)).toEqual(['node "each"', 'node "each"']);
    expect(said()[0].plain).toMatch(/only given the names of the files.*Read the file at this path/);
    completeGui(graph, registry);
    const each = graph.nodes.find((one) => one.id === 'each')!;
    expect(each.inputs.map((port) => [port.id, port.data_type, port.field])).toEqual([['file', 'text', 'folder'], ['note', 'text', 'word'], ['many', 'text', 'folder.files']]);
    expect(each.config.batch_mode).toBeUndefined();
    expect(said()).toHaveLength(2);
  });
});

describe('a graph a model wired by naming outputs', () => {
  it('does not wire an input whose field names another node\'s output from that output: it is said to have no wire, and what a field is', () => {
    const graph = parseGraph({
      nodes: [
        { id: 'go', node_type: 'start', config: { started_by: 'gui' } },
        { id: 'read', node_type: 'ai', outputs: [{ id: 'amount', name: 'Amount', kind: 'output', data_type: 'number', multi: true, required: false, description: '' }], inputs: [] },
        { id: 'sum', node_type: 'code', inputs: [{ id: 'amounts', name: 'Amounts', kind: 'input', data_type: 'number', multi: false, required: false, field: 'read.amount' }], outputs: [] },
      ],
    });
    completeGui(graph, registry);
    // Not wired by what it names: a field is a key of what arrives, never a node, and check says so.
    expect(graph.edges).toEqual([]);
    expect(graph.nodes.find((one) => one.id === 'sum')!.inputs[0].field).toBe('read.amount');
    const unwired = problemsIn(graph).filter((one) => one.where === 'node "sum"' && /nothing is wired to it/.test(one.problem));
    expect(unwired.map((one) => one.problem)).toEqual(['Its input "amounts" takes "read.amount" of what arrives, and nothing is wired to it.']);
    expect(unwired[0].fix).toBe('Wire "amount" of "read" to it and leave "field" empty: a field is a key of what arrives, never a node.');
  });
});

describe('an input whose field names a block of the GUI and has no wire', () => {
  const built = (kind: Record<string, unknown>, field: string) => parseGraph({
    nodes: [
      { id: 'start_run', node_type: 'start', config: { started_by: 'gui' } },
      { id: 'each', node_type: 'ai', inputs: [{ id: 'content', name: 'Content', kind: 'input', data_type: 'text', multi: false, required: false, field }], outputs: [] },
    ],
    gui: { blocks: [{ ...kind, sends_to: ['start_run'] }] },
  });
  const fixOf = (graph: ReturnType<typeof built>) => problemsIn(graph).find((one) => /nothing is wired to it/.test(one.problem))?.fix;

  it('is told the wire to draw, and for a folder that the field is the block, typed file_path -- a folder has no parts', () => {
    expect(fixOf(built({ id: 'folder', kind: 'input_picker', mode: 'directory' }, 'folder.content'))).toBe(
      'Wire "data" of start point "start_run" to it, name only the block in "field" ("folder": what it sends is paths, which have no parts) and set the input\'s type to "file_path", so a run reads each file.');
    expect(fixOf(built({ id: 'word', kind: 'text_io', mode: 'input' }, 'word'))).toBe('Wire "data" of start point "start_run" to it: "field" then takes "word" of what that start point is sent.');
  });

  it('is told what it was told before where no block of that name sends', () => {
    expect(fixOf(built({ id: 'word', kind: 'text_io', mode: 'input' }, 'nobody.x'))).toMatch(/^Wire a node to it -- a memory's field, a start point's "data"/);
  });
});
