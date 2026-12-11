import { describe, it, expect } from 'vitest';
import type { AiRequest, AiService, CodeService } from '../../../graph/nodes/Runtime.ts';
import { registry } from '../../../graph/nodes/registry.ts';
import { parseGraph, type GraphNode } from '../../../graph/graph.ts';
import { GenerationFailed, GenerationRefused, firstBlock } from '../../authoring/ask.ts';
import { generate } from './generate.ts';
import { generateGraph, withoutUnreadableDefinitions, withoutWrittenFiles } from './generateGraph.ts';
import { nodeCode } from '../../deployment/runtime/services.ts';
import type { GenerateRequest } from '../host/api.ts';

/**
 * Writing a node's files with a model, without a model.
 *
 * The model is a script here: it answers each call in turn, so a test can say
 * exactly what the first and the second pass returned. The runner is the real
 * sandbox for the probes that matter, and a fake where only the verdict does.
 */

function scripted(replies: string[]): AiService & { asked: AiRequest[] } {
  const asked: AiRequest[] = [];
  return {
    asked,
    async complete(request) {
      asked.push(request);
      const reply = replies.shift();
      if (reply === undefined) throw new Error('the model was asked more than it was scripted for');
      return reply;
    },
  };
}

const runner = (outcome: (body: string) => Record<string, unknown>): CodeService => ({
  run: async (body) => outcome(body),
});

const target = { provider: 'test', model: 'm' };
const deps = (ai: AiService, code: CodeService = runner(() => ({}))) => ({ ai, code, elements: registry, target });

const port = (id: string, kind: 'input' | 'output', extra: Record<string, unknown> = {}) =>
  ({ id, name: id, kind, data_type: 'any', multi: false, required: false, description: '', ...extra });

/** A node as the editor sends it: its kind, heading and text, its ports, its definitions and body in *config*. */
function node(type: string, config: Record<string, unknown> = {}, ports: { inputs?: string[]; outputs?: string[] } = {}): GraphNode {
  return parseGraph({
    metadata: { name: 't' },
    nodes: [{
      id: 'n', node_type: type, label: 'Count', description: 'Count the lines of the text.',
      inputs: (ports.inputs ?? ['text']).map((id) => port(id, 'input')),
      outputs: (ports.outputs ?? ['lines']).map((id) => port(id, 'output')),
      config,
    }],
    edges: [],
  }).nodes[0];
}

const INPUT = 'module.exports = { "text": "a\\nb" };';
const OUTPUT = 'module.exports = { "lines": 2 };';
const js = (body: string) => `\`\`\`js\n${body}\n\`\`\``;

describe('✨ writes a node\'s files', () => {
  it('writes code from the fence, tries it on the example in input_example.js, and repairs it once, with the evidence, when it does not fit output.js', async () => {
    const ai = scripted([
      js('function run(i) { return { lines: String(i.text.split("\\n").length) }; }'),
      js('function run(i) { return { lines: i.text.split("\\n").length }; }'),
    ]);
    const reply = await generate({ node: node('code', { input_definition: INPUT, output_definition: OUTPUT }) }, deps(ai, nodeCode));
    expect(reply.probe.status).toBe('repaired');
    expect(ai.asked).toHaveLength(2);
    expect(ai.asked[1].prompt).toContain('- output "lines" is text; output.js says a number');
    expect(reply.result).toContain('i.text.split("\\n").length }');
    expect(reply.calls).toHaveLength(2);
  }, 30_000);

  it('tries code that draws with the blocks that show it, and code that loads a file beside it with that file', async () => {
    const window = { port: 'lines', block: 'chart', kind: 'plot_window', label: '', w: 4, h: 2, width: 266, height: 126 };
    const ai = scripted([js('function run(i, node) { return { lines: node.windows[0].width + require("./n.json").more }; }')]);
    const reply = await generate({
      node: node('code', { input_definition: INPUT, output_definition: 'module.exports = { "lines": 1 };', 'file:n.json': '{ "more": 1 }' }),
      windows: [window],
    }, deps(ai, nodeCode));
    // Not told the room, nor given the file, it would fail where it runs: it ran here as it runs in the graph.
    expect(reply.probe.status).toBe('ok');
    expect(ai.asked).toHaveLength(1);
    expect(ai.asked[0].prompt).toContain('### n.json');
  }, 30_000);

  it('changes a body as said, from the function there is, and restates the node\'s text', async () => {
    const ai = scripted([`${js('function run(i) { return { lines: i.text.split("\\n").length + 1 }; }')}\n<description>Count the lines, plus one.</description>`]);
    const reply = await generate({
      node: node('code', { input_definition: INPUT, code: 'function run(i) { return { lines: 2 }; }' }),
      refine: { change: 'Add one.', outcome: '{"lines": 2}' },
    }, deps(ai, nodeCode));
    expect(ai.asked[0].prompt).toContain('function run(i) { return { lines: 2 }; }');
    expect(ai.asked[0].prompt).toContain('Add one.');
    expect(reply.description).toBe('Count the lines, plus one.');
    expect(reply.result).not.toContain('<description>');

    // A tag the code holds is the code's: kept where no change was asked, and not taken for the restated text where one was.
    const tagged = 'function run(i) { return { lines: "<description>" + i.text + "</description>" }; }';
    const kept = await generate({ node: node('code') }, deps(scripted([js(tagged)])));
    expect(kept.result).toBe(tagged);
    const restated = await generate({ node: node('code'), refine: { change: 'Wrap it.' } }, deps(scripted([`${js(tagged)}\n<description>Wrap the text in a tag.</description>`])));
    expect([restated.result, restated.description]).toEqual([tagged, 'Wrap the text in a tag.']);

    // A model that asks back, or is cut off inside its block, wrote no code: said, so that the code there is not written over.
    const there = { node: node('code', { code: 'function run(i) { return { lines: 2 }; }' }), refine: { change: 'Add one.' } };
    await expect(generate(there, deps(scripted(['Which one do you mean: the lines or the words?'])))).rejects.toThrow(/holds no code.*It said: Which one/s);
    await expect(generate(there, deps(scripted(['```js\nfunction run(i) {\n  const'])))).rejects.toThrow(/holds no code/);
  }, 30_000);

  it('writes a data node\'s fields as the text says, a list as one field, and drops one called as the node\'s own port is -- the gate it is wired to a start point by; reads two blocks as its start and its example, and refuses an answer that is not JSON', async () => {
    const ai = scripted(['```json\n{"__run": null, "ingredients": ["flour", "eggs"]}\n```\n\n```json\n{"__run": null, "ingredients": ["flour"]}\n```']);
    const reply = await generate({ node: node('data', {}, { inputs: ['ingredients'], outputs: ['ingredients'] }) }, deps(ai));
    expect(JSON.parse(reply.result)).toEqual({ ingredients: ['flour', 'eggs'] });
    expect(JSON.parse(reply.example!)).toEqual({ ingredients: ['flour'] });
    expect(ai.asked[0].prompt).toContain('that content IS the starting value');

    // An answer that is not JSON is refused, not saved.
    const held = node('data', {}, { inputs: ['note'], outputs: ['note'] });
    await expect(generate({ node: held }, deps(scripted(['```json\n{count: 0}\n```'])))).rejects.toThrow(/not JSON/);
    // Its answer is two blocks: how it starts, and how rounds would fill it -- the second left out where it is not an object. The wired fields are said to be kept.
    const both = await generate({ node: held, input_sources: { note: 'Writer' }, output_targets: { note: 'Reader' } }, deps(scripted(['```json\n{"note": ""}\n```\n```json\n{"note": "hello"}\n```'])));
    expect([both.result, both.example]).toEqual(['{"note": ""}', '{"note": "hello"}']);
    expect((await generate({ node: held }, deps(scripted(['```json\n{"note": ""}\n```\n```json\n[1]\n```'])))).example).toBeUndefined();
    expect(await generate({ node: held, preview: true, output_targets: { note: 'Reader' } }, deps(scripted([]))).then((one) => one.calls[0].prompt)).toContain('Keep "note"');
  });

  it('writes a definition with what was said to its chat, and changes the one there is as said, whole', async () => {
    const wider = 'module.exports = { "lines": 2, "words": 4 };';
    const ai = scripted([js(OUTPUT), js(wider)]);
    const first = await generate({ node: node('code'), write: 'output', ask: 'Also the words.' }, deps(ai));
    expect(first.result).toBe(OUTPUT);
    expect(ai.asked[0].prompt).toContain('## What is asked of it\nAlso the words.');
    const changed = await generate({ node: node('code', { output_definition: OUTPUT }), write: 'output', refine: { change: 'Also the words.' } }, deps(ai));
    expect(changed.result).toBe(wider);
    expect(ai.asked[1].prompt).toContain(`## output.js as it is now\n\n${OUTPUT}\n\n## What to change\n\nAlso the words.`);
  });

  it('refuses what ✨ does not write, and hands the transcript back with a failure', async () => {
    const quiet = deps(scripted([]));
    await expect(generate({ node: node('end') }, quiet)).rejects.toBeInstanceOf(GenerationRefused);
    await expect(generate({ node: node('data'), write: 'input' }, quiet)).rejects.toBeInstanceOf(GenerationRefused);
    // What arrives over the wire is not held to the type: a request without a node.
    await expect(generate({} as GenerateRequest, quiet)).rejects.toBeInstanceOf(GenerationRefused);

    const ai: AiService = { complete: async () => { throw new Error('no content'); } };
    const failure = await generate({ node: node('code') }, deps(ai)).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(GenerationFailed);
    expect((failure as GenerationFailed).calls[0]).toMatchObject({ error: 'no content', reply: null });
  });
});

describe('the code in a model\'s answer', () => {
  const fence = '```';
  it('is found behind any info string and Windows line ends, and does not end at a fence written inside it', () => {
    expect(firstBlock(`Here:\n${fence}javascript \nfunction run() {}\n${fence}\nDone.`)?.code).toBe('function run() {}');
    expect(firstBlock(`${fence}js title="code.js"\r\nfunction run() {}\r\n${fence}`)?.code).toBe('function run() {}');

    const code = 'function run() {\n  return { md: "' + fence + 'json\\n{}\\n' + fence + '" };\n}';
    expect(firstBlock(`${fence}js\n${code}\n${fence}`)?.code).toBe(code);

    // Instructions fenced with four hold an example fenced with three.
    const instructions = `Answer with the figure, like this:\n${fence}json\n{ "kind": "bars" }\n${fence}\nNothing else.`;
    expect(firstBlock(`${fence}\`md\n${instructions}\n${fence}\`\nDone.`)?.code).toBe(instructions);
  });
});

describe('a whole graph', () => {
  it('parses the fenced document, keeps the explanation, and fails with the transcript when the answer was cut off', async () => {
    const document = { metadata: { name: 'g' }, nodes: [{ id: 'c', node_type: 'code', config: { code: 'const md = "```js";' } }], edges: [] };
    const ai = scripted([`\`\`\`json\n${JSON.stringify(document, null, 2)}\n\`\`\`\nDone.`]);
    const reply = await generateGraph('anything', { ai, target });
    expect(reply.graph).toEqual(document);
    expect(reply.explanation).toBe('Done.');

    const failure = await generateGraph('x', { ai: scripted(['```json\n{"nodes": [{"id": "a", "config": {"history": "## 2026']), target })
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(GenerationFailed);
    expect((failure as GenerationFailed).calls).toHaveLength(1);
  });
});

describe('a whole graph the check finds problems in', () => {
  /** A graph whose one wire goes to *to*: a port of "count" only as "categories". */
  const written = (to: string) => ({
    metadata: { name: 'Count', description: 'Counts the categories of a text.' },
    nodes: [
      { id: 'go', node_type: 'start', label: 'Go', description: 'A call starts it.', config: { started_by: 'call' }, inputs: [], outputs: [port('data', 'output')] },
      { id: 'count', node_type: 'code', label: 'Count', description: 'Count the categories.', config: { code: 'function run() { return { total: 1 }; }' },
        inputs: [port('categories', 'input')], outputs: [port('total', 'output')] },
      { id: 'shown', node_type: 'end', label: 'Total', description: '', config: {}, inputs: [port('value', 'input')], outputs: [] },
    ],
    edges: [
      { id: 'e1', source_node_id: 'go', source_port_id: 'data', target_node_id: 'count', target_port_id: to },
      { id: 'e2', source_node_id: 'count', source_port_id: 'total', target_node_id: 'shown', target_port_id: 'value' },
    ],
  });
  const fenced = (document: unknown) => `\`\`\`json\n${JSON.stringify(document)}\n\`\`\``;
  const wiredTo = (reply: { graph: unknown }) => (reply.graph as ReturnType<typeof written>).edges[0].target_port_id;

  it('is put to the model once more with what the check says, and the second answer is taken where it has fewer: a port that is not there, and a port type that is none', async () => {
    const good = written('categories');
    // A type that is none ("string") is put back like the rest, not refused as a graph that could not be saved.
    const wrongType = { ...good, nodes: good.nodes.map((node) => (node.id === 'count' ? { ...node, inputs: [{ ...node.inputs[0], data_type: 'string' as never }] } : node)) };
    for (const [wrong, said] of [
      [written('category'), 'port "category" is not an input of node "count"'],
      [wrongType, 'Its type "string" is not a type of port'],
    ] as const) {
      const ai = scripted([fenced(wrong), fenced(good)]);
      const reply = await generateGraph('Count the categories of a text.', { ai, target });
      expect(ai.asked, said).toHaveLength(2);
      expect(ai.asked[1].prompt).toContain('Your answer was:');
      expect(ai.asked[1].prompt).toContain(said);
      expect(wiredTo(reply), said).toBe('categories');
      expect(reply.calls, said).toHaveLength(2);
    }
  });

  it('stays as it was written where the second answer cannot be read or has no fewer problems', async () => {
    const unreadable = scripted([fenced(written('category')), 'I could not.']);
    expect(wiredTo(await generateGraph('x', { ai: unreadable, target }))).toBe('category');
    const same = scripted([fenced(written('category')), fenced(written('category'))]);
    expect(wiredTo(await generateGraph('x', { ai: same, target }))).toBe('category');
    expect(same.asked).toHaveLength(2);
  });

  it('is not sent back for a problem the graph already had: a change answers for what it brought', async () => {
    const ai = scripted([fenced(written('category'))]);
    await generateGraph('Say it another way.', { ai, target }, parseGraph(written('category')));
    expect(ai.asked).toHaveLength(1);
  });

  /** The graph as it stands, with its schedule, and an end point *extra* wired from "count" -- by the port "value", or by one it lacks. */
  const withExtra = (to: string) => {
    const base = written('categories');
    return {
      ...base,
      nodes: [...base.nodes, { id: 'extra', node_type: 'end', label: 'Again', description: '', config: {}, inputs: [port('value', 'input')], outputs: [] }],
      edges: [...base.edges, { id: 'e3', source_node_id: 'count', source_port_id: 'total', target_node_id: 'extra', target_port_id: to }],
    };
  };
  const saved = () => parseGraph({ ...written('categories'), schedule: ['go count shown'] });

  it('judges a change as it will stand: a node it adds is placed in the schedule the project had, as the editor does', async () => {
    const ai = scripted([fenced(withExtra('value'))]);
    const reply = await generateGraph('Show the total twice.', { ai, target }, saved());
    expect(ai.asked).toHaveLength(1);
    expect((reply.graph as ReturnType<typeof withExtra>).nodes.map((node) => node.id)).toContain('extra');
  });

  it('does not take a repair that drops a node the first answer had: fewer problems is not a better answer where the change is lost', async () => {
    const ai = scripted([fenced(withExtra('valu')), fenced(written('categories'))]);
    const reply = await generateGraph('Show the total twice.', { ai, target }, saved());
    expect(ai.asked).toHaveLength(2);
    expect((reply.graph as ReturnType<typeof withExtra>).nodes.map((node) => node.id)).toContain('extra');
  });

  it('is not sent back for what only a file says where the caller has the files written next: a design from nothing', async () => {
    const bare = { ...written('categories'), nodes: written('categories').nodes.map((node) => (node.id === 'count' ? { ...node, config: { code: '', input_definition: 'module.exports = { "nope": 1 };' } } : node)) };
    const stripped = scripted([fenced(bare)]);
    await generateGraph('Count the categories of a text.', { ai: stripped, target, stripsFiles: true });
    expect(stripped.asked).toHaveLength(1);
    // A caller that keeps the files is told of it: the model is the only one who can write them.
    const kept = scripted([fenced(bare), fenced(written('categories'))]);
    await generateGraph('Count the categories of a text.', { ai: kept, target });
    expect(kept.asked).toHaveLength(2);
  });
});

describe('a whole graph, changed as said', () => {
  const current = parseGraph({
    metadata: { name: 'Word tool', description: 'Counts words.', gui_scheme: 'paper' },
    nodes: [
      { id: 'count', node_type: 'code', label: 'Count', position: { x: 420, y: 120 }, config: { code: 'function run() { return {}; }' } },
      { id: 'notes', node_type: 'data', label: 'Notes', position: { x: 40, y: 80 }, width: 340, height: 300 },
    ],
    edges: [],
    gui: { blocks: [{ id: 'text', kind: 'text_io', mode: 'input', sends_to: ['count'] }] },
  });

  it('keeps what the answer leaves out: the graph\'s name and scheme, where each node stands, its size and settings, the GUI', async () => {
    // An answer that says nothing of the metadata, of positions, of a size or of the GUI.
    const answer = {
      nodes: [
        { id: 'count', node_type: 'code', label: 'Count words' },
        { id: 'notes', node_type: 'data', label: 'Notes' },
        { id: 'shown', node_type: 'end', label: 'Words', position: { x: 800, y: 120 } },
      ],
      edges: [],
    };
    const reply = await generateGraph('Show the count.', { ai: scripted([`\`\`\`json\n${JSON.stringify(answer)}\n\`\`\``]), target }, current);
    const graph = parseGraph(reply.graph);
    expect(graph.metadata).toMatchObject({ name: 'Word tool', description: 'Counts words.', gui_scheme: 'paper' });
    expect(graph.nodes.map((node) => [node.id, node.label, node.position])).toEqual([
      ['count', 'Count words', { x: 420, y: 120 }], ['notes', 'Notes', { x: 40, y: 80 }], ['shown', 'Words', { x: 800, y: 120 }],
    ]);
    expect(graph.nodes[1]).toMatchObject({ width: 340, height: 300 });
    // Renamed with nothing said of what it holds: its code is not deleted with the next save.
    expect(graph.nodes[0].config.code).toBe('function run() { return {}; }');
    expect(graph.gui).toEqual(current.gui);
    // What the answer does say is what it says: a new name is a change. Wrapped as "graph", after thinking aloud, is the same answer.
    const renamed = await generateGraph('Rename it.', {
      ai: scripted(['<think>\n```json\n{}\n```\n</think>\n```json\n{"graph":{"metadata":{"name":"Counter"},"nodes":[{"id":"count","node_type":"code"}]}}\n```']), target,
    }, current);
    expect(parseGraph(renamed.graph).metadata).toMatchObject({ name: 'Counter', gui_scheme: 'paper' });
    // No node in it, or two that would share one folder: refused, not taken as an empty or unsavable tool.
    const answered = (json: string) => generateGraph('x', { ai: scripted([`\`\`\`json\n${json}\n\`\`\``]), target });
    await expect(answered('{"error": "no"}')).rejects.toThrow(/holds no node/);
    await expect(answered('{"nodes":[{"id":"Total","node_type":"end"},{"id":"total","node_type":"code"}],"edges":[]}')).rejects.toThrow(/could not be saved/);
    // A wire whose id is no text (null, a number) is given one by its ends, like one that has none.
    const wired = await answered('{"nodes":[{"id":"a","node_type":"code"},{"id":"b","node_type":"code"}],"edges":[{"id":null,"source_node_id":"a","source_port_id":"output","target_node_id":"b","target_port_id":"input"}]}');
    expect(parseGraph(wired.graph).edges[0].id).toBe('a.output -> b.input');
  });

  it('is not sent how each node was written, and loses none of it: a kept node\'s history comes back from the graph that was sent', async () => {
    const written = parseGraph({
      metadata: { name: 'Words' },
      nodes: [
        { id: 'count', node_type: 'code', label: 'Count', description: 'Counts the words.', config: {
          code: 'function run() { return {}; }', input_files: ['data/accounts.csv'],
          history: '## 2026-09-27 10:00 · ✨ Code\n\nPrompt:\n\n```\nIBAN DE00 1234\n```',
        } },
        { id: 'say', node_type: 'ai', label: 'Say', description: 'Says the count.', config: {
          prompt: 'Say it.', history: '## 2026-09-27 11:00 · ✨ Prompt\n\nNothing was sent.',
        } },
      ],
      edges: [],
    });
    // "say" changed, "note" new -- and a history the model made up for "count", which is not the node's.
    const answer = {
      nodes: [
        { id: 'count', node_type: 'code', label: 'Count', description: 'Counts the words.', config: { code: 'function run() { return {}; }', history: 'made up' } },
        { id: 'say', node_type: 'ai', label: 'Say', description: 'Says the count kindly.', config: { prompt: 'Say it kindly.' } },
        { id: 'note', node_type: 'data', label: 'Note', description: 'Keeps a note.', config: { data_value: { note: 'hi' } } },
      ],
      edges: [],
    };
    const ai = scripted([`\`\`\`json\n${JSON.stringify(answer)}\n\`\`\``]);
    const reply = await generateGraph('Say it kindly, and keep a note.', { ai, target }, written);
    expect(ai.asked[0].prompt).not.toMatch(/IBAN|accounts\.csv|✨ Prompt/);
    const [count, say, note] = parseGraph(reply.graph).nodes;
    // Kept and untouched: its history and the files its chats were given, as they were sent.
    expect(count.config).toMatchObject({ history: written.nodes[0].config.history, input_files: ['data/accounts.csv'] });
    // Touched: the exchange at the end of its history, as after every ✨; new: its history begins with it.
    expect(String(say.config.history)).toMatch(/^## 2026-09-27 11:00 · ✨ Prompt\n\nNothing was sent\.\n\n## \d{4}-\d\d-\d\d \d\d:\d\d · Change of the graph: Say it kindly/);
    expect(String(note.config.history)).toMatch(/^## \d{4}-\d\d-\d\d \d\d:\d\d · Change of the graph: Say it kindly/);
  });
});

describe('a graph a model wrote whole', () => {
  it('has the definitions taken out that cannot be read, and says which -- a node starts with no file rather than a broken one', () => {
    const graph = parseGraph({
      nodes: [{ id: 'ex', node_type: 'ai', label: 'Extract', config: {
        input_definition: 'module.exports = { "text": "a" };',
        output_definition: 'module.exports = { "supplier": "Acme", // the name\n};',
      } }],
    });
    const said = withoutUnreadableDefinitions(graph);
    expect(said).toEqual(['output.js of "Extract" could not be read and was left empty: Auto generate writes it.']);
    expect(graph.nodes[0].config.output_definition).toBeUndefined();
    expect(graph.nodes[0].config.input_definition).toContain('"text"');
  });
});

describe('a tool built from a sentence', () => {
  it('is its spec: what each node does and how they are wired -- the code, the instructions and the definitions are taken out for ✨ to write in order; a memory keeps its fields', () => {
    const graph = parseGraph({
      nodes: [
        { id: 'ex', node_type: 'ai', label: 'Extract', description: 'Take out the supplier.', config: { prompt: 'Say it.', input_definition: 'module.exports = { "t": 1 };', output_definition: 'module.exports = { "supplier": "A" };' } },
        { id: 'sum', node_type: 'code', label: 'Sum', description: 'Add up.', config: { code: 'function run() { return {}; }', output_definition: 'module.exports = { "total": 1 };' } },
        { id: 'keep', node_type: 'data', label: 'Memory', config: { data: { total: 0 } } },
      ],
    });
    withoutWrittenFiles(graph);
    const [ex, sum, keep] = graph.nodes;
    expect(ex.description).toBe('Take out the supplier.');
    expect([ex.config.prompt, ex.config.input_definition, ex.config.output_definition]).toEqual([undefined, undefined, undefined]);
    expect([sum.config.code, sum.config.output_definition]).toEqual([undefined, undefined]);
    expect(keep.config.data).toEqual({ total: 0 });
  });
});
