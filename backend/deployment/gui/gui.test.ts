import { describe, it, expect } from 'vitest';
import { parseGraph, type Graph } from '../../../graph/graph.ts';
import { guiBlock, guiSends, settleGui, startFromGui } from '../../../gui/gui.ts';
import { registry } from '../../../graph/nodes/registry.ts';
import { quietRuntime } from '../runtime/test/fakes.ts';

/**
 * The GUI a graph is used through: blocks that connect themselves to the
 * graph's start and end points by name. Nothing is wired to a block; what a
 * round the GUI starts is sent is made here, and what it hands back is
 * settled here.
 */

/** A GUI for a summarizer: a file, a length, a Go button, the summary shown, a chart. */
const tool = (): Graph => parseGraph({
  metadata: { name: 'tool' },
  nodes: [
    { id: 'summarize', node_type: 'start', config: { started_by: 'gui' } },
    { id: 'api', node_type: 'start', config: { started_by: 'call' } },
    { id: 'summary', node_type: 'end', config: {} },
    { id: 'plot', node_type: 'end', config: {} },
  ],
  gui: {
    blocks: [
      { id: 'title', kind: 'text', value: 'Summaries' },
      { id: 'file', kind: 'input_picker', label: 'File', value: '', sends_to: ['summarize'] },
      { id: 'length', kind: 'select', label: 'Length', options: 'short\nlong', value: 'long', sends_to: ['summarize'], fires: 'summarize' },
      { id: 'go', kind: 'button', label: 'Go', fires: 'summarize' },
      { id: 'shown', kind: 'text_io', mode: 'output', shows: 'summary' },
      { id: 'note', kind: 'text_io', mode: 'input', value: 'a note', sends_to: ['summarize'], fires: 'summarize' },
      { id: 'chart', kind: 'plot_window', shows: 'plot' },
    ],
  },
});

describe('the GUI, connected by name', () => {
  it('sends a start point the data of each block that sends to it, by id, and fails by the name of a block that cannot say what it holds', async () => {
    const graph = tool();
    guiBlock(graph, 'file')!.value = 'notes.txt';
    const runtime = quietRuntime({ files: { read: async () => 'the notes' } });
    expect(await guiSends(graph, 'summarize', runtime)).toEqual({
      file: { path: 'notes.txt', content: 'the notes' }, length: 'long', note: 'a note',
    });
    expect(await guiSends(graph, 'api', runtime)).toEqual({});
    const broken = quietRuntime({ files: { read: async () => { throw new Error('no such file'); } } });
    await expect(guiSends(graph, 'summarize', broken)).rejects.toThrow('"File" cannot be read: no such file');
  });

  it('reads a file its GUI names, for a run nobody watched, only where a graph may follow a path: a page shows what it holds first', async () => {
    const graph = tool();
    guiBlock(graph, 'file')!.value = '/elsewhere/secret.txt';
    const files = {
      read: async () => 'secret', resolve: (path: string) => path,
      wired: (path: string) => { if (path.startsWith('/elsewhere')) throw new Error('outside the folder this tool runs in'); return path; },
    };
    const runtime = quietRuntime({ files });
    await expect(startFromGui(graph, runtime, registry)).rejects.toThrow('"File" cannot be read: outside the folder');
    await expect(startFromGui(graph, runtime, registry, true)).resolves.toBeUndefined();
  });

  it('settles what an end point handed back into the block that shows it -- a record as its keys, not as "[object Object]"', async () => {
    const graph = parseGraph({
      metadata: { name: 'chat' },
      nodes: [{ id: 'send', node_type: 'start', config: {} }, { id: 'reply', node_type: 'end', config: {} }],
      gui: { blocks: [{ id: 'chat', kind: 'chat', sends_to: ['send'], fires: 'send', shows: 'reply' }] },
    });
    guiBlock(graph, 'chat')!.value = { messages: [], pending: 'how many?' };
    await settleGui(graph, { reply: { words: 32, lines: 4 } }, quietRuntime());
    const said = (guiBlock(graph, 'chat')!.value as { messages: { role: string; text: string }[] }).messages;
    expect(said).toEqual([{ role: 'user', text: 'how many?' }, { role: 'assistant', text: 'words: 32\nlines: 4' }]);
  });
});
