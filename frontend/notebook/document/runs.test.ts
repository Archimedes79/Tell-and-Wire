import { describe, it, expect, vi, beforeEach } from 'vitest';
import { patchStep } from '../../../gui/notebook/edit.ts';
import type { Windows } from '../../../gui/notebook/windows.ts';
import type { NodeResult } from '../../../graph/graph.ts';
import type { RoundSnapshot } from '../../../backend/deployment/host/api.ts';

// The host, as far as a run goes: it answers each route with what the test says, and keeps what it was asked.
const asked: { route: string; body: Record<string, unknown> }[] = [];
let rounds: Record<string, Partial<RoundSnapshot>> = {};
let nodesOf: (event: string) => NodeResult[] = () => [];
let started = 0;
/** What the host holds in the chat blocks after a round. */
let talk: Record<string, unknown> = {};
/** Rounds that go on until they are stopped. */
let hanging = false;
vi.mock('./api', async (actual) => ({
  ...(await actual<typeof import('./api')>()),
  call: vi.fn(async (route: string, body: Record<string, unknown>) => {
    asked.push({ route, body });
    if (route === 'holdGraph') return { session: 'held', dropped: [] };
    if (route === 'startRound') {
      const id = `round-${++started}`;
      rounds[id] = { round_id: id, done: !hanging, cancelled: false, completed: 1, total: 1, error: null, result: { status: 'success', node_results: nodesOf(String(body.event)), outputs: {} } as never };
      return { session: 'held', round_id: id, total: 1 };
    }
    if (route === 'stopRound') {
      rounds[String(body.id)] = { ...rounds[String(body.id)], done: true, cancelled: true };
      return {};
    }
    if (route === 'round') return rounds[String(body.id)];
    if (route === 'session') return { shown: { second_out_result: 'made by second', first_out_result: 'made by first' }, gui: talk };
    if (route === 'reset') return {};
    throw new Error(`not expected here: ${route}`);
  }),
}));

const { useNotebook } = await import('./store');
const { runWindow, runAll, stopRuns, forgetRuns } = await import('./runs');

const ok = (id: string): NodeResult => ({ node_id: id, status: 'success', inputs: {}, outputs: {} });
const idle = (id: string): NodeResult => ({ node_id: id, status: 'skipped', inputs: {}, outputs: {}, messages: ['Nothing arrived on any of its inputs, so there was nothing to ask.'] });

/** Two windows, the second taking from the first. */
const twoWindows = (): Windows => ({
  name: 'Tool', description: '',
  windows: [
    {
      id: 'first', title: 'First', span: 8, inputs: [{ name: 'Text', kind: 'text', value: 'start' }],
      steps: [{ name: 'Result', sentence: 'Do @Text.', how: 'ai' }], outputs: [{ name: 'Result', kind: 'text', rows: 3 }],
    },
    {
      id: 'second', title: 'Second', span: 8, inputs: [{ name: 'Prior', kind: 'from', from: { window: 'first', output: 'Result' } }],
      steps: [{ name: 'Result', sentence: 'Do @Prior.', how: 'ai' }], outputs: [{ name: 'Result', kind: 'text', rows: 3 }],
    },
  ],
});

describe('running windows', () => {
  beforeEach(() => {
    asked.length = 0; rounds = {}; started = 0; talk = {}; hanging = false;
    nodesOf = (event) => [ok(event), ok(`${event}_result`)];
    useNotebook.getState().start(twoWindows());
  });

  const events = () => asked.filter((one) => one.route === 'startRound').map((one) => one.body.event);

  it('runs the window before first, each as a round of its own, and says what each made', async () => {
    await runWindow('second');
    expect(events()).toEqual(['first', 'second']);
    expect(asked[0].route).toBe('holdGraph');
    const { results, done, going, log } = useNotebook.getState();
    expect(results.first.outcome).toBe('done');
    expect(results.second.shown).toEqual({ second_out_result: 'made by second' });
    expect([...done.ran].sort()).toEqual(['first', 'second']);
    expect(going).toEqual([]);
    expect(log.map((one) => one.window)).toEqual(['second', 'first']);

    // Everything is current: only the one asked for.
    await runWindow('second');
    expect(events()).toEqual(['first', 'second', 'second']);
  });

  it('sends a window what its inputs hold: what was set on the page, else what the window says', async () => {
    useNotebook.getState().setValue('first_in_text', 'typed on the page');
    await runWindow('first');
    const sent = asked.find((one) => one.route === 'startRound')!.body;
    expect(sent).toMatchObject({ event: 'first', by: 'first_run', values: { first_in_text: 'typed on the page' } });
  });

  it('is not put off by another window standing idle in the same round, and is by its own nodes having nothing to do', async () => {
    nodesOf = (event) => [ok(event), ok(`${event}_result`), idle('second_result')];
    await runWindow('first');
    expect(useNotebook.getState().results.first.outcome).toBe('done');

    nodesOf = (event) => [ok(event), idle(`${event}_result`)];
    useNotebook.getState().start(twoWindows());
    await runWindow('second');
    // The first came to nothing, so the second is not run on what it did not make.
    expect(events().slice(-1)).toEqual(['first']);
    expect(useNotebook.getState().results.first).toMatchObject({ outcome: 'empty' });
    expect(useNotebook.getState().results.first.message).toMatch(/nothing to ask/);
    // ...and says so, rather than standing there as if nothing had been asked of it.
    expect(useNotebook.getState().results.second).toMatchObject({ outcome: 'empty', message: expect.stringMatching(/^Not run:/) });
  });

  it('keeps what a window made while another is written, and says it is out of date where its own input changed meanwhile', async () => {
    nodesOf = (event) => {
      useNotebook.getState().edit((doc) => patchStep(doc, 'second', 0, { sentence: 'Do @Prior again.' }));
      useNotebook.getState().setValue('first_in_text', 'typed meanwhile');
      return [ok(event), ok(event + '_result')];
    };
    await runWindow('first');
    expect(useNotebook.getState().results.first.outcome).toBe('done');
    expect([...useNotebook.getState().done.changed]).toContain('first');
  });

  it('says why a round failed, on the window, and stops there', async () => {
    nodesOf = (event) => [ok(event), { node_id: `${event}_result`, status: 'error', inputs: {}, outputs: {}, error: 'Could not reach the model.' }];
    await runWindow('second');
    expect(events()).toEqual(['first']);
    expect(useNotebook.getState().results.first).toMatchObject({ outcome: 'failed', message: 'Could not reach the model.' });
    // The one behind it was to run and did not: it says so, and why.
    expect(useNotebook.getState().results.second).toMatchObject({ outcome: 'empty', message: expect.stringMatching(/^Not run: .* did not come to anything.$/) });
  });

  it('says so when the host could not be reached at all', async () => {
    const { call } = await import('./api');
    vi.mocked(call).mockRejectedValueOnce(new Error('Failed to fetch'));
    await runWindow('first');
    expect(useNotebook.getState().results.first).toMatchObject({ outcome: 'failed', message: 'Failed to fetch' });
    expect(useNotebook.getState().going).toEqual([]);
  });

  it('sends what is said in a chat, and keeps the conversation the host made of it for the message after', async () => {
    const chat: Windows = {
      name: 'Chat', description: '',
      windows: [{ id: 'talk', title: 'Talk', span: 12, inputs: [], steps: [{ name: 'Reply', sentence: 'Answer @Chat.message.', how: 'ai' }], outputs: [{ name: 'Chat', kind: 'chat', rows: 6 }] }],
    };
    useNotebook.getState().start(chat);
    useNotebook.setState({ values: { talk_out_chat: { messages: [], pending: 'hello' } } });
    talk = { talk_out_chat: { messages: [{ role: 'user', text: 'hello' }, { role: 'assistant', text: 'hi there' }], pending: '' } };
    nodesOf = (event) => [ok(event), ok(`${event}_reply`)];
    await runWindow('talk');
    const sent = asked.find((one) => one.route === 'startRound')!.body;
    // The chat is what starts the window, and what was said goes with it.
    expect(sent).toMatchObject({ event: 'talk', by: 'talk_out_chat', values: { talk_out_chat: { pending: 'hello' } } });
    expect(useNotebook.getState().values.talk_out_chat).toEqual(talk.talk_out_chat);

    // A message nobody answered stays in hand.
    nodesOf = (event) => [ok(event), { node_id: `${event}_reply`, status: 'error', inputs: {}, outputs: {}, error: 'Could not reach the model.' }];
    useNotebook.setState({ values: { talk_out_chat: { messages: [], pending: 'again' } } });
    await runWindow('talk');
    expect(useNotebook.getState().values.talk_out_chat).toEqual({ messages: [], pending: 'again' });
    // Run all leaves a chat to be talked to.
    asked.length = 0;
    await runAll();
    expect(events()).toEqual([]);
  });

  it('ends the round that goes when Stop is pressed and starts none behind it, also when Stop comes before the round was first asked after', async () => {
    hanging = true;
    const running = runWindow('second');
    await vi.waitFor(() => expect(asked.some((one) => one.route === 'round')).toBe(true));
    await stopRuns();
    await running;
    expect(asked.find((one) => one.route === 'stopRound')!.body).toMatchObject({ id: 'round-1' });
    expect(events()).toEqual(['first']);
    expect(useNotebook.getState().results.first.outcome).toBe('stopped');
    expect(useNotebook.getState().results.second.outcome).toBe('stopped');
    expect(useNotebook.getState().going).toEqual([]);

    // Pressed while the round is only being started: it is ended as soon as there is a round, and does not go on for ever.
    useNotebook.getState().start(twoWindows());
    asked.length = 0;
    const starting = runWindow('first');
    await stopRuns();
    await starting;
    expect(asked.some((one) => one.route === 'stopRound')).toBe(true);
    expect(useNotebook.getState().results.first.outcome).toBe('stopped');
  });

  it('starts no round for a window that reads a file with none chosen, or a number outside its range, and says why', async () => {
    const reading: Windows = {
      name: 'Reader', description: '',
      windows: [{
        id: 'reads', title: 'Reads', span: 8,
        inputs: [{ name: 'File', kind: 'file' }, { name: 'Count', kind: 'number', min: 1, max: 9, value: 99 }],
        steps: [{ name: 'Words', sentence: 'Count the words of @File.', how: 'ai' }], outputs: [{ name: 'Words', kind: 'text', rows: 2 }],
      }],
    };
    useNotebook.getState().start(reading);
    await runWindow('reads');
    expect(events()).toEqual([]);
    expect(useNotebook.getState().results.reads).toMatchObject({ outcome: 'empty', message: 'Nothing to do: choose a file for "File" first.' });

    useNotebook.getState().setValue('reads_in_file', 'data/x.csv');
    await runWindow('reads');
    expect(events()).toEqual([]);
    expect(useNotebook.getState().results.reads).toMatchObject({ outcome: 'empty', message: 'Nothing to do: "Count" takes a number from 1 to 9. Change it, or its range under Ask.' });

    useNotebook.getState().setValue('reads_in_count', 5);
    await runWindow('reads');
    expect(events()).toEqual(['reads']);
    expect(useNotebook.getState().results.reads.outcome).toBe('done');
  });

  it('runs all that are not current, in the order of the page, and forgets them when asked', async () => {
    await runAll();
    expect(events()).toEqual(['first', 'second']);
    await runAll();
    expect(events()).toEqual(['first', 'second']);
    await forgetRuns();
    expect(useNotebook.getState().results).toEqual({});
    expect(asked.some((one) => one.route === 'reset')).toBe(true);
  });
});
