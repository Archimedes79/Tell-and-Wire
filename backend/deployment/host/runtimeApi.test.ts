import { describe, it, expect } from 'vitest';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { API, GUI_API, pathFor } from './api.ts';
import { ECHO, port, tool } from './test/echo.ts';

/**
 * The runtime API: a graph used by name, over HTTP, by any frontend -- the
 * routes a hand-written gui calls, and nothing it would have to know about
 * the graph to call them.
 */

/** A round the dropdown starts, as the GUI starts it. */
const PICK_B = { event: 'picked', values: { pick: 'b' }, by: 'pick' };

const get = async (url: string) => {
  const response = await fetch(url);
  return { status: response.status, body: await response.json() as Record<string, unknown> };
};
const post = async (url: string, body: unknown = {}) => {
  const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: response.status, body: await response.json() as Record<string, unknown> };
};

describe('the runtime API', () => {
  it('says what the graph offers by name, and which session that is', async () => {
    const { url } = await tool();
    const { status, body } = await get(`${url}/api/runtime/interface`);
    expect(status).toBe(200);
    expect(body).toMatchObject({
      name: 'Echo',
      description: 'Says what was picked.',
      events: [{ name: 'picked', started_by: 'gui', fired_by: ['pick'], sends: [{ name: 'pick', label: 'Pick', type: 'text' }] }],
      outputs: [{ name: 'said', label: 'Said' }],
    });
    expect(body).not.toHaveProperty('values');
    // It answers for its own session only: another id is a frontend to send back to the interface.
    expect((await get(`${url}/api/runtime/session?session=${body.session as string}`)).status).toBe(200);
    expect((await get(`${url}/api/runtime/session?session=someone-else`)).status).toBe(404);
  });

  it('runs a round the GUI starts or a script calls, keeps what the GUI set beside the graph, turns down what it does not offer, and forgets on reset', async () => {
    const { url, graphPath } = await tool();
    const { status, body } = await post(`${url}/api/runtime/run`, PICK_B);
    expect(status).toBe(200);
    expect(body).toMatchObject({ status: 'success', error: null, outputs: { said: 'picked b' } });
    // Kept in the session and beside the graph -- never in it.
    expect(existsSync(`${graphPath}.state.json`)).toBe(true);
    expect(JSON.parse(await readFile(graphPath, 'utf8')).gui.blocks[0].value).toBe('a');
    expect((await get(`${url}/api/runtime/session`)).body).toMatchObject({
      gui: { pick: 'b', shown: 'picked b' }, shown: { shown: 'picked b' }, outputs: { said: 'picked b' }, rounds: 1,
    });

    // A script in the GUI's place: a function call, sent what it sends. What the GUI holds is the GUI's.
    const call = await post(`${url}/api/runtime/run`, { event: 'picked', values: { pick: 'a' } });
    expect(call.body).toMatchObject({ status: 'success', outputs: { said: 'picked a' } });
    expect((await get(`${url}/api/runtime/session`)).body).toMatchObject({ gui: { pick: 'b' } });

    const unknown = await post(`${url}/api/runtime/run`, { event: 'nothing' });
    expect(unknown.status).toBe(400);
    expect(unknown.body.detail).toMatch(/No event called "nothing": this graph starts on "picked"/);
    const block = await post(`${url}/api/runtime/rounds`, { ...PICK_B, by: 'shown' });
    expect(block.status).toBe(400);
    expect(block.body.detail).toBe('The block "shown" does not fire "picked"; it is fired by "pick".');

    const reset = await post(`${url}/api/runtime/reset`);
    expect(reset.status).toBe(200);
    expect(reset.body).toMatchObject({ gui: { pick: 'a', shown: null }, shown: {}, outputs: {}, rounds: 0 });
    expect(existsSync(`${graphPath}.state.json`)).toBe(false);
  }, 30_000);

  it('reports a node that failed by name, still shows what the other branch made, and takes the next round', async () => {
    const { url } = await tool({
      graph: {
        ...ECHO,
        nodes: [
          ...ECHO.nodes,
          { id: 'bad', node_type: 'code', inputs: [port('pick', 'input', 'pick')], outputs: [port('out', 'output')], config: { code: 'function run() { throw new Error("no model today"); }' } },
          { id: 'broken', node_type: 'end', label: 'Broken', inputs: [port('value', 'input')], config: {} },
        ],
        edges: [
          ...ECHO.edges,
          { id: 'pb', source_node_id: 'picked', source_port_id: 'data', target_node_id: 'bad', target_port_id: 'pick' },
          { id: 'bb', source_node_id: 'bad', source_port_id: 'out', target_node_id: 'broken', target_port_id: 'value' },
        ],
      },
    });

    const { status, body } = await post(`${url}/api/runtime/run`, PICK_B);
    expect(status).toBe(200);
    expect(body).toMatchObject({ status: 'partial', outputs: { said: 'picked b' } });
    expect(body.error).toMatch(/node "bad" failed: .*no model today/);
    expect((await get(`${url}/api/runtime/session`)).body).toMatchObject({ gui: { shown: 'picked b' }, shown: { shown: 'picked b' } });
    // The server goes on.
    expect((await post(`${url}/api/runtime/run`, { ...PICK_B, values: { pick: 'a' } })).body).toMatchObject({ status: 'partial', outputs: { said: 'picked a' } });
  }, 30_000);

  it('turns down, on a server bound beyond this machine, the routes marked local and the file a picker reads, and still lists the states', async () => {
    const picker = { ...ECHO, gui: { blocks: [{ id: 'pick', kind: 'input_picker', mode: 'file', send: 'path', sends_to: ['picked'], fires: 'picked' }] } };
    const here = await tool({ graph: picker });
    const there = await tool({ graph: picker, host: '0.0.0.0' });
    const choose = { event: 'picked', by: 'pick', values: { pick: 'notes.txt' } };

    expect((await post(`${here.url}/api/runtime/run`, choose)).status).toBe(200);
    expect((await post(`${here.url}/api/files/browse`, { path: '' })).status).toBe(200);
    // Every route the table marks local -- the disk, the states saved and loaded, a file found -- is turned down beyond this machine.
    const locals = Object.entries({ ...API, ...GUI_API }).filter(([, route]) => route.local);
    expect(locals.map(([name]) => name)).toEqual(expect.arrayContaining(['browse', 'saveState', 'loadState']));
    for (const [name, route] of locals) {
      const answered = await fetch(`${there.url}${pathFor(route, { id: 'none' }).path}`, { method: route.method, headers: { 'Content-Type': 'application/json' }, body: route.method === 'GET' ? undefined : '{}' });
      expect(answered.status, name).toBe(403);
    }
    // The states can still be listed, and a file a picker reads is not set from there.
    expect((await get(`${there.url}/api/runtime/states`)).status).toBe(200);
    expect((await post(`${there.url}/api/runtime/run`, choose)).status).toBe(403);
  }, 30_000);

  it('saves what is kept under a name and loads it again: memory and the GUI, never the latch or the results', async () => {
    const { url, graphPath } = await tool();
    const A = { event: 'picked', values: { pick: 'a' }, by: 'pick' };
    expect((await post(`${url}/api/runtime/run`, PICK_B)).status).toBe(200);
    expect((await get(`${url}/api/runtime/states`)).body).toEqual({ states: [] });

    const saved = await post(`${url}/api/runtime/states/save`, { name: 'Tuesday evening' });
    expect(saved.status).toBe(200);
    expect(saved.body.name).toBe('Tuesday evening');
    const file = JSON.parse(await readFile(join(`${graphPath}.states`, 'Tuesday evening.json'), 'utf8')) as Record<string, unknown>;
    expect(Object.keys(file).sort()).toEqual(['graph', 'gui', 'gui_shown', 'nodes', 'saved_at']);
    expect(file.gui).toMatchObject({ pick: { value: 'b' } });
    expect((await get(`${url}/api/runtime/states`)).body).toMatchObject({ states: [{ name: 'Tuesday evening' }] });

    // Another choice is made, and the saved state brings the first back.
    expect((await post(`${url}/api/runtime/run`, A)).status).toBe(200);
    expect((await get(`${url}/api/runtime/session`)).body).toMatchObject({ gui: { pick: 'a' } });
    const loaded = await post(`${url}/api/runtime/states/load`, { name: 'Tuesday evening' });
    expect(loaded.status).toBe(200);
    expect(loaded.body).toEqual({ dropped: [] });
    expect((await get(`${url}/api/runtime/session`)).body).toMatchObject({ gui: { pick: 'b' }, shown: { shown: 'picked b' } });

    // What cannot be named or found is said.
    const bad = await post(`${url}/api/runtime/states/save`, { name: '../outside' });
    expect(bad.status).toBe(400);
    expect(bad.body.detail).toMatch(/named with letters, digits/);
    const none = await post(`${url}/api/runtime/states/load`, { name: 'nothing' });
    expect(none.status).toBe(404);
    expect(none.body.detail).toBe('No state called "nothing" is saved here.');
  }, 30_000);

  it('tells a chat block the window of the model, and refuses to shorten what is no conversation', async () => {
    const { url } = await tool();
    const window = await get(`${url}/api/runtime/chat/context`);
    expect(window.status).toBe(200);
    expect(window.body).toMatchObject({ tokens: expect.any(Number), source: expect.stringMatching(/^(set|provider|assumed)$/) });
    // Nothing reaches the model before the request is a conversation.
    const bad = await post(`${url}/api/runtime/chat/compact`, { messages: [] });
    expect(bad.status).toBe(400);
    expect(bad.body.detail).toMatch(/turns to shorten/);
  }, 30_000);
});
