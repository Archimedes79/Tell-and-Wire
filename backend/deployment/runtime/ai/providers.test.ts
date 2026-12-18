import { describe, it, expect, vi, afterEach } from 'vitest';
import { lent, type AiService, type ModelChoice } from '../../../../graph/nodes/Runtime.ts';
import { aiService, EmptyCompletionError, settingsFromEnv, TimedOutError, type ProviderSettings } from './providers.ts';

/**
 * The service as a run asks it: the one AI setting -- here *provider* and
 * *model* -- filled into each request first, as `nodeRuntime` fills it.
 */
function service({ provider, model, ...settings }: Partial<ProviderSettings> & ModelChoice): AiService {
  // The network is `fetch` here, so that a stub of it stands in.
  const ai = aiService({ send: (url, init) => fetch(url, init), ...settings });
  return { complete: (request) => ai.complete({ ...request, ...lent(request, { provider, model }) }) };
}

/** A stand-in for the network: what was asked, and what to answer. */
function stubFetch(replies: (
  { status?: number; body: unknown } | (() => { status?: number; body: unknown })
)[]) {
  const calls: { url: string; body: any; headers: Record<string, string> }[] = [];
  let index = 0;
  const fetchStub = vi.fn(async (url: string, init: any) => {
    calls.push({ url, body: JSON.parse(init.body), headers: init.headers });
    const reply = replies[Math.min(index++, replies.length - 1)];
    const { status = 200, body } = typeof reply === 'function' ? reply() : reply;
    return {
      ok: status >= 200 && status < 300,
      status,
      text: async () => JSON.stringify(body),
    } as Response;
  });
  vi.stubGlobal('fetch', fetchStub);
  return calls;
}

afterEach(() => { vi.unstubAllGlobals(); });

const SECRET = 'sk-secret-key';
const openAiReply = (text: string) => ({ body: { choices: [{ message: { content: text } }] } });
const anthropicReply = (text: string) => ({ body: { content: [{ type: 'text', text }] } });
const ollamaReply = (text: string) => ({ body: { message: { content: text } } });

/** A request carries its key in a header and nowhere else: not in the body, not in the URL. */
const keptSecret = (call: { url: string; body: unknown }) =>
  !call.url.includes(SECRET) && !JSON.stringify(call.body).includes(SECRET);

/**
 * A calculator, and a record of what it was asked.
 *
 * The provider layer is handed tools this way -- specs and a function -- and
 * knows nothing of where they live, so neither does the test.
 */
function calculator() {
  const asked: { name: string; args: Record<string, unknown> }[] = [];
  return {
    asked,
    specs: [{
      name: 'add',
      description: 'Add two numbers.',
      parameters: {
        $schema: 'http://json-schema.org/draft-07/schema#',
        type: 'object',
        properties: { a: { type: 'number', $comment: 'first' }, b: { type: 'number' } },
        required: ['a', 'b'],
      },
    }],
    async call(name: string, args: Record<string, unknown>) {
      asked.push({ name, args });
      return String((args.a as number) + (args.b as number));
    },
  };
}

describe('the wire formats', () => {
  it('OpenAI-style: system and user as messages, the key in a header only, the answer read back', async () => {
    const calls = stubFetch([openAiReply('the answer')]);
    const ai = service({ provider: 'openai', model: 'gpt-x', apiKeys: { openai: SECRET } });

    expect(await ai.complete({ prompt: 'the question', system: 'be brief' })).toBe('the answer');
    expect(calls[0].headers.Authorization).toBe(`Bearer ${SECRET}`);
    expect(keptSecret(calls[0])).toBe(true);
    expect(calls[0].body.messages).toEqual([
      { role: 'system', content: 'be brief' },
      { role: 'user', content: 'the question' },
    ]);
  });

  it('anthropic: system beside the messages, the key in a header only, no temperature nobody asked for; tool_use out, tool_result back', async () => {
    const plain = stubFetch([anthropicReply('hello')]);
    const ai = service({ provider: 'anthropic', model: 'claude', apiKeys: { anthropic: SECRET } });
    expect(await ai.complete({ prompt: 'hi', system: 'be brief' })).toBe('hello');
    expect(plain[0].body.system).toBe('be brief');
    expect(plain[0].headers['x-api-key']).toBe(SECRET);
    expect(keptSecret(plain[0])).toBe(true);
    // Current Anthropic models refuse one.
    expect(plain[0].body).not.toHaveProperty('temperature');

    const blocks = [
      { type: 'thinking', thinking: 'I should add.', signature: 'sig' },
      { type: 'text', text: 'Let me add those.' },
      { type: 'tool_use', id: 'toolu_1', name: 'add', input: { a: 2, b: 3 } },
    ];
    const calls = stubFetch([{ body: { stop_reason: 'tool_use', content: blocks } }, anthropicReply('It is 5.')]);
    const tools = calculator();
    // The words beside the call are the model thinking aloud, not the answer.
    expect(await ai.complete({ prompt: 'what is 2+3?', tools })).toBe('It is 5.');
    expect(tools.asked).toEqual([{ name: 'add', args: { a: 2, b: 3 } }]);
    expect(calls[0].body.tools[0].input_schema.$schema).toBeUndefined();
    expect(calls[1].body.messages).toEqual([
      { role: 'user', content: 'what is 2+3?' },
      { role: 'assistant', content: blocks },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: '5' }] },
    ]);
  });

  it('ollama: no streaming, message.content read back; arguments arrive as an object, the result goes back by tool name', async () => {
    const plain = stubFetch([ollamaReply('hi there')]);
    const ai = service({ provider: 'ollama', model: 'llama' });
    expect(await ai.complete({ prompt: 'hi' })).toBe('hi there');
    expect(plain[0].body.stream).toBe(false);

    const message = { role: 'assistant', content: '', tool_calls: [{ function: { name: 'add', arguments: { a: 2, b: 3 } } }] };
    const calls = stubFetch([{ body: { message } }, ollamaReply('It is 5.')]);
    const tools = calculator();
    expect(await ai.complete({ prompt: 'what is 2+3?', system: 'be brief', tools })).toBe('It is 5.');
    expect(tools.asked).toEqual([{ name: 'add', args: { a: 2, b: 3 } }]);
    expect(calls[1].body.messages).toEqual([
      { role: 'system', content: 'be brief' },
      { role: 'user', content: 'what is 2+3?' },
      message,
      { role: 'tool', content: '5', tool_name: 'add' },
    ]);

    // A base URL saved with its trailing slash: the path is not doubled.
    const slashed = stubFetch([ollamaReply('hi there')]);
    await service({ provider: 'ollama', model: 'llama', endpoints: { ollama: 'http://host:11434/' } }).complete({ prompt: 'hi' });
    expect(slashed[0].url).toBe('http://host:11434/api/chat');
  });

  it('a picture or a PDF goes as each provider takes one', async () => {
    const picture = { prompt: 'What is in this picture?', files: ['data:image/jpeg;base64,AAAA'] };
    const statement = { prompt: 'What is the total?', files: ['data:application/pdf;base64,JVBE'] };
    const calls = stubFetch([
      anthropicReply('a barn'), ollamaReply('a barn'), openAiReply('1'), openAiReply('2'), anthropicReply('3'),
    ]);
    await service({ provider: 'anthropic', model: 'claude', apiKeys: { anthropic: 'k' } }).complete(picture);
    await service({ provider: 'ollama', model: 'llava' }).complete(picture);
    await service({ provider: 'openai', model: 'gpt', apiKeys: { openai: 'k' } }).complete(statement);
    await service({ provider: 'google', model: 'gemini', apiKeys: { google: 'k' } }).complete(statement);
    await service({ provider: 'anthropic', model: 'claude', apiKeys: { anthropic: 'k' } }).complete(statement);

    // An image block before the words; for ollama the base64, not a data URL.
    expect(calls[0].body.messages[0].content).toEqual([
      { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'AAAA' } },
      { type: 'text', text: 'What is in this picture?' },
    ]);
    expect(calls[1].body.messages[0].images).toEqual(['AAAA']);
    // A file part to OpenAI, a data URL to Gemini, a document block to Anthropic.
    expect(calls[2].body.messages[0].content[1]).toEqual({ type: 'file', file: { filename: 'document.pdf', file_data: statement.files[0] } });
    expect(calls[3].body.messages[0].content[1]).toEqual({ type: 'image_url', image_url: { url: statement.files[0] } });
    expect(calls[4].body.messages[0].content[0]).toEqual({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: 'JVBE' } });
  });

  it('a schema holds a local model to it, is not sent beside tools, and is dropped where the server refuses it or says nothing', async () => {
    const schema = { type: 'object', properties: { n: { type: 'number' } }, required: ['n'] };
    const asked = { prompt: 'how many?', schema };
    const ollama = () => service({ provider: 'ollama', model: 'm', retryDelay: 0 });

    let calls = stubFetch([ollamaReply('1'), openAiReply('2'), openAiReply('3'), ollamaReply('4')]);
    await ollama().complete(asked);
    await service({ provider: 'lmstudio', model: 'm' }).complete(asked);
    await service({ provider: 'openai_compatible', model: 'm', endpoints: { openai_compatible: 'http://there' } }).complete(asked);
    await ollama().complete({ ...asked, tools: calculator() });
    expect(calls[0].body.format).toEqual(schema);
    expect(calls[1].body.response_format).toEqual({ type: 'json_schema', json_schema: { name: 'answer', schema } });
    expect(calls[2].body).not.toHaveProperty('response_format');
    expect(calls[3].body).not.toHaveProperty('format');

    for (const first of [{ status: 400, body: { error: 'format: no such thing' } }, ollamaReply('')]) {
      calls = stubFetch([first, ollamaReply('5')]);
      expect(await ollama().complete(asked)).toBe('5');
      expect(calls.map((call) => 'format' in call.body)).toEqual([true, false]);
    }
  });
});

/** What someone with nothing set up meets first: Node's "fetch failed", a bare 400, and a window too small for the prompt. */
describe('a newcomer', () => {
  it('is told where nothing answers and what to do about a key, a model or a limit -- and Ollama is given a window as large as the request', async () => {
    const refused = vi.fn(async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }); });
    vi.stubGlobal('fetch', refused);
    await expect(service({ provider: 'ollama', model: 'llama3', retryDelay: 0 }).complete({ prompt: 'x' })).rejects.toThrow(/Could not reach localhost:11434.*⚙ Settings/);
    expect(refused).toHaveBeenCalledTimes(1);

    const google = service({ provider: 'google', model: 'm', apiKeys: { google: 'k' }, attempts: 1 });
    stubFetch([{ status: 400, body: [{ error: { message: 'Please pass a valid API key' } }] }]);
    await expect(google.complete({ prompt: 'x' })).rejects.toThrow(/valid API key.*Check the key in ⚙ Settings/);
    stubFetch([{ status: 429, body: { error: { message: 'Resource exhausted' } } }]);
    await expect(google.complete({ prompt: 'x' })).rejects.toThrow(/wait a minute/);
    stubFetch([{ status: 404, body: { error: 'model "llama3" not found' } }]);
    await expect(service({ provider: 'ollama', model: 'llama3', attempts: 1 }).complete({ prompt: 'x' })).rejects.toThrow(/ollama pull/);
    // A hint names a provider only where that provider's answer needs it: an OpenAI 404 is not Ollama's, and a 403 is not a wrong key.
    stubFetch([{ status: 404, body: { error: { message: 'The model `gpt-x` does not exist' } } }]);
    await expect(service({ provider: 'openai', model: 'gpt-x', apiKeys: { openai: 'k' }, attempts: 1 }).complete({ prompt: 'x' }))
      .rejects.toThrow(/does not exist\. Check the model name and the server address in ⚙ Settings\.$/);
    stubFetch([{ status: 403, body: { error: { message: 'Your account has no access to this model' } } }]);
    await expect(google.complete({ prompt: 'x' })).rejects.toThrow(/no access to this model\. Check the key, and that its account may use this model/);

    // Ollama cuts a prompt longer than its window from the start, where the instructions are: the window follows the request.
    const calls = stubFetch([ollamaReply('ok')]);
    const ollama = service({ provider: 'ollama', model: 'llama3' });
    await ollama.complete({ prompt: 'hi' });
    await ollama.complete({ prompt: 'hi', system: 'x'.repeat(45_000) });
    expect(calls.map((call) => call.body.options.num_ctx)).toEqual([8192, 32768]);
    // More than the most it is asked to take in is refused, with the way out, and nothing is sent: it would have dropped the instructions.
    await expect(ollama.complete({ prompt: 'hi', system: 'x'.repeat(100_000) })).rejects.toThrow(/more than the 32768 Ollama is asked to take in.*once per item/);
    expect(calls).toHaveLength(2);
    // A 200 answer that is a web page is said as a wrong address, not as a parse error that reads like a fault of the AI.
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, text: async () => '<!doctype html><html></html>' }) as Response));
    await expect(service({ provider: 'lmstudio', model: 'local', attempts: 1 }).complete({ prompt: 'x' })).rejects.toThrow(/web page.*⚙ Settings/);
  });
});

describe('retrying', () => {
  it('goes again on an empty answer and on a busy provider, not on a refused request', async () => {
    // A local model answers "" under load, and counted as success that becomes
    // an empty output everything downstream quietly runs with.
    let calls = stubFetch([openAiReply('   '), openAiReply('second time')]);
    const ai = service({ provider: 'lmstudio', model: 'local', retryDelay: 0 });
    expect(await ai.complete({ prompt: 'x' })).toBe('second time');
    expect(calls).toHaveLength(2);

    calls = stubFetch([{ status: 503, body: { error: 'busy' } }, openAiReply('ok')]);
    expect(await ai.complete({ prompt: 'x' })).toBe('ok');
    expect(calls).toHaveLength(2);

    stubFetch([openAiReply('')]);
    await expect(service({ provider: 'lmstudio', model: 'local', retryDelay: 0, attempts: 2 }).complete({ prompt: 'x' }))
      .rejects.toBeInstanceOf(EmptyCompletionError);

    // A 400 is a configuration mistake; retrying it only makes the wait longer.
    calls = stubFetch([{ status: 400, body: { error: { message: 'model not found' } } }]);
    await expect(ai.complete({ prompt: 'x' })).rejects.toThrow(/model not found/);
    expect(calls).toHaveLength(1);
  });

  it('says a Stop in the pause before the next try as a Stop, not as the failure before it', async () => {
    stubFetch([{ status: 503, body: { error: 'busy' } }]);
    const stop = new AbortController();
    const asking = service({ provider: 'lmstudio', model: 'local', retryDelay: 60 }).complete({ prompt: 'x', signal: stop.signal });
    setTimeout(() => stop.abort(), 50);
    await expect(asking).rejects.toThrow('Stopped.');
  });

  it('tries again on a dropped connection, and says a TypeError of its own as it is', async () => {
    // A connection closed mid-request: fetch says "fetch failed", and the system's reason is the cause.
    const dropped = () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'UND_ERR_SOCKET' } }); };
    const calls = stubFetch([dropped, openAiReply('back')]);
    expect(await service({ provider: 'lmstudio', model: 'local', retryDelay: 0 }).complete({ prompt: 'x' })).toBe('back');
    expect(calls).toHaveLength(2);

    // A TypeError with no cause is not the network's: it is thrown as it is, and not retried.
    const bug = vi.fn(async () => { throw new TypeError('our own bug'); });
    vi.stubGlobal('fetch', bug);
    await expect(service({ provider: 'lmstudio', model: 'local', retryDelay: 0 }).complete({ prompt: 'x' })).rejects.toThrow('our own bug');
    expect(bug).toHaveBeenCalledTimes(1);
  });

  it('takes the number of tries and the first wait from the environment, within bounds', () => {
    expect(settingsFromEnv({ TW_AI_ATTEMPTS: '5', TW_AI_RETRY_DELAY: '0.5' })).toMatchObject({ attempts: 5, retryDelay: 0.5 });
    expect(settingsFromEnv({ TW_AI_ATTEMPTS: '99', TW_AI_RETRY_DELAY: '999' })).toMatchObject({ attempts: 10, retryDelay: 60 });
    for (const env of [{ TW_AI_ATTEMPTS: '0', TW_AI_RETRY_DELAY: '-1' }, { TW_AI_ATTEMPTS: 'many', TW_AI_RETRY_DELAY: 'soon' }, {}]) {
      expect(settingsFromEnv(env)).not.toHaveProperty('attempts');
      expect(settingsFromEnv(env)).not.toHaveProperty('retryDelay');
    }
    // A value of blanks is none, not 0 -- which would take the clock off.
    expect(settingsFromEnv({ TW_TIMEOUT_MS: '  ' })).not.toHaveProperty('timeoutMs');
  });

  it('an answer cut off by the token budget is an error that names TW_MAX_TOKENS, asked once', async () => {
    const cutOff = { body: { choices: [{ finish_reason: 'length', message: { content: 'The total is 12' } }] } };
    const calls = stubFetch([cutOff]);
    await expect(service({ provider: 'lmstudio', model: 'local', retryDelay: 0 }).complete({ prompt: 'x' })).rejects.toThrow(/TW_MAX_TOKENS/);
    expect(calls).toHaveLength(1);

    stubFetch([{ body: { stop_reason: 'max_tokens', content: [{ type: 'text', text: 'The total is 12' }] } }]);
    await expect(service({ provider: 'anthropic', model: 'claude', apiKeys: { anthropic: 'k' } }).complete({ prompt: 'x' })).rejects.toThrow(/TW_MAX_TOKENS/);
  });

  it('gives up a call that runs past the clock, says so, and does not ask the same again', async () => {
    vi.useFakeTimers();
    try {
      const asked: string[] = [];
      vi.stubGlobal('fetch', vi.fn((url: string, init: { signal: AbortSignal }) => {
        asked.push(url);
        return new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(new DOMException('This operation was aborted', 'AbortError'))));
      }));
      const asking = service({ provider: 'lmstudio', model: 'local', retryDelay: 0, timeoutMs: 60_000 }).complete({ prompt: 'x' });
      const failed = expect(asking).rejects.toBeInstanceOf(TimedOutError);
      await vi.advanceTimersByTimeAsync(60_000);
      await failed;
      expect(asked).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('the tool loop, in OpenAI\'s dialect', () => {
  // As Gemini 3 sends it through the OpenAI-compatible endpoint: a thought
  // signature on the call, which it wants back on the next turn.
  const toolCall = {
    id: 'call_1',
    type: 'function',
    function: { name: 'add', arguments: '{"a":2,"b":3}' },
    extra_content: { google: { thought_signature: 'sig-abc' } },
  };
  const asksForAdd = { body: { choices: [{ message: { role: 'assistant', content: null, tool_calls: [toolCall] } }] } };

  it('offers the tools, runs the call, echoes the assistant message exactly, and answers with what the model says next', async () => {
    const calls = stubFetch([asksForAdd, openAiReply('It is 5.')]);
    const tools = calculator();
    const ai = service({ provider: 'lmstudio', model: 'local' });

    expect(await ai.complete({ prompt: 'what is 2+3?', system: 'be brief', tools })).toBe('It is 5.');
    expect(tools.asked).toEqual([{ name: 'add', args: { a: 2, b: 3 } }]);
    // Schema noise stripped from what is offered.
    expect(calls[0].body.tools[0].function.parameters).toEqual({
      type: 'object',
      properties: { a: { type: 'number' }, b: { type: 'number' } },
      required: ['a', 'b'],
    });
    // Rebuilt from the fields understood here, the message would lose the
    // signature -- and Gemini 3 answers the second turn with a 400.
    expect(calls[1].body.messages).toEqual([
      { role: 'system', content: 'be brief' },
      { role: 'user', content: 'what is 2+3?' },
      { role: 'assistant', content: null, tool_calls: [toolCall] },
      { role: 'tool', tool_call_id: 'call_1', content: '5' },
    ]);
  });

  it('tells the model of a bad call instead of failing the run, and stops after eight rounds', async () => {
    const tools = {
      specs: [{ name: 'ping', description: '', parameters: {} }, ...calculator().specs],
      call: vi.fn(async (name: string) => (name === 'ping' ? 'pong' : '5')),
    };
    const calls = stubFetch([
      { body: { choices: [{ message: { content: null, tool_calls: [
        { id: 'a', type: 'function', function: { name: 'ping', arguments: '' } },
        { id: 'b', type: 'function', function: { name: 'rm_rf', arguments: '{}' } },
        { id: 'c', type: 'function', function: { name: 'add', arguments: '{"a": 2, "b":' } },
      ] } }] } },
      openAiReply('done'),
    ]);
    const ai = service({ provider: 'lmstudio', model: 'local' });
    await ai.complete({ prompt: 'x', tools });

    // No arguments at all is none; a tool never offered and broken JSON are mistakes to report, not to run.
    expect(tools.call).toHaveBeenCalledTimes(1);
    expect(tools.call).toHaveBeenCalledWith('ping', {}, undefined);
    const [first, second, third] = calls[1].body.messages.slice(-3);
    expect(first).toEqual({ role: 'tool', tool_call_id: 'a', content: 'pong' });
    expect(second.content).toMatch(/^Tool error: there is no tool named "rm_rf"/);
    expect(third.content).toMatch(/^Tool error: the arguments were not valid JSON/);

    // A model that will not stop calling is asked for an answer with the tools withdrawn.
    const looping = stubFetch([...Array(8).fill(asksForAdd), openAiReply('From what I have: 5.')]);
    const adder = calculator();
    expect(await ai.complete({ prompt: 'x', tools: adder })).toBe('From what I have: 5.');
    expect(adder.asked).toHaveLength(8);
    expect(looping[7].body.tool_choice).toBeUndefined();
    expect(looping[8].body.tool_choice).toBe('none');
    // ...and when it still will not, the run fails, clearly.
    stubFetch([asksForAdd]);
    await expect(ai.complete({ prompt: 'x', tools: calculator() })).rejects.toThrow(/still calling tools after 8 rounds/);
  });
});
