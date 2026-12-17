import { describe, expect, it } from 'vitest';
import type { ExecutionResult } from '../document/graph';
import { explain, reportText, runReport, wentWell } from './runReport';

const nodes = [{ id: 'read', label: 'Read file' }, { id: 'ask', label: 'Summarize' }, { id: 'end', label: 'Result' }];

const failedRun: ExecutionResult = {
  status: 'error',
  outputs: {},
  node_results: [
    { node_id: 'read', status: 'success', inputs: {}, outputs: { text: 'A long story about a lighthouse keeper.' } },
    { node_id: 'ask', status: 'error', inputs: { text: 'A long story' }, outputs: {}, error: 'fetch failed: connect ECONNREFUSED 127.0.0.1:11434' },
    { node_id: 'end', status: 'skipped', inputs: {}, outputs: {}, messages: ['Summarize failed, so there was nothing to show.'] },
  ],
};

describe('what an error comes to', () => {
  it('says what to look at for the errors people meet, and that it is the node for the rest', () => {
    expect(explain('Ollama is not running at http://localhost:11434')).toContain('could not be reached');
    expect(explain('Could not reach localhost:11434. Is the server running?')).toContain('could not be reached');
    expect(explain('Request failed with status 401 Unauthorized')).toContain('key');
    expect(explain('429 Too Many Requests')).toContain('too many requests');
    expect(explain('ENOENT: no such file or directory, open x.txt')).toContain('not found');
    expect(explain('Unexpected end of JSON input')).toContain('JSON');
    expect(explain('x is not defined')).toContain('mistake');
    expect(explain('something odd')).toContain('The node reported an error');
  });

  it('does not take a mistake in the code for the words it happens to contain', () => {
    // A stack line "403" and a property named "permission" are the code's, not the AI's key or a file's rights.
    expect(explain('Error: boom at run (line 403, column 5)')).toBe('The node reported an error. The text below says which.');
    expect(explain("TypeError: Cannot read properties of undefined (reading 'permission')")).toContain('mistake');
    expect(explain('ReferenceError: network is not defined')).toContain('mistake');
    expect(explain('EACCES: permission denied, open x.txt')).toContain('no permission');
    expect(explain('TypeError: fetch failed')).toContain('could not be reached');
    expect(explain('SyntaxError: Unexpected token < in JSON at position 0')).toContain('JSON');
    // Words that belong to an AI's complaint, named by a mistake in the code, and a position that looks like a status.
    expect(explain('ReferenceError: maxTokens is not defined')).toContain('mistake');
    expect(explain("TypeError: Cannot read properties of undefined (reading 'quota')")).toContain('mistake');
    expect(explain('Error: boom at run (x.js:403:5)')).toBe('The node reported an error. The text below says which.');
    expect(explain('Request failed with status 429 Too Many Requests')).toContain('too many requests');
  });
});

describe('the report of a run', () => {
  it('names where it stopped, in words, and the nodes after it as not having run', () => {
    const report = runReport(failedRun, nodes);
    expect(report.failed).toMatchObject({ id: 'ask', label: 'Summarize', status: 'error' });
    expect(report.summary).toContain('"Summarize" failed');
    expect(report.summary).toContain('could not be reached');
    expect(report.nodes.map((node) => node.status)).toEqual(['success', 'error', 'skipped']);
    expect(report.nodes[2].plain).toBe('Summarize failed, so there was nothing to show.');
    // A node that had nothing arrive on a wire it needs is where a run stopped too -- not a failure to blame, and no success either.
    const stuck: ExecutionResult = {
      status: 'partial', outputs: {},
      node_results: [
        { node_id: 'read', status: 'success', inputs: {}, outputs: {} },
        { node_id: 'ask', status: 'skipped', inputs: {}, outputs: {}, messages: ['Nothing arrived on "Text", which this node needs -- so it had nothing to do.'] },
      ],
    };
    expect(runReport(stuck, nodes)).toMatchObject({ failed: { id: 'ask', status: 'skipped' }, summary: 'It stopped at "Summarize": Nothing arrived on "Text", which this node needs -- so it had nothing to do.' });
    expect(wentWell(stuck, nodes)).toBe(false);
  });

  it('says which node went in part, where a run is partial and none of them failed outright', () => {
    const partial = runReport({
      status: 'partial', outputs: {},
      node_results: [{ node_id: 'ask', status: 'partial', inputs: {}, outputs: {}, error: 'item 2: boom' }],
    }, nodes);
    expect(partial.summary).toContain('part of it failed: "Summarize"');
    expect(partial.summary).not.toContain('did not finish');
  });

  it('does not say a run went well when a node handed on something other than its output.js says', () => {
    const ran = (message: string): ExecutionResult => ({
      status: 'success', outputs: {},
      node_results: [{ node_id: 'ask', status: 'success', inputs: {}, outputs: {}, messages: [message] }],
    });
    const offRun = ran('Does not fit its output.js: output "supplier" is missing');
    const off = runReport(offRun, nodes);
    expect(off.summary).toBe('It ran, but "Summarize" did not hand on what its output.js says: what comes after may be empty or wrong.');
    expect(off.nodes[0].plain).toContain('does not fit its output.js');
    expect(off.well).toBe(false);
    // The notice after a run asks `wentWell`, which must agree with the report.
    expect(wentWell(offRun, nodes)).toBe(false);
    const fedRun = ran('Does not fit its input_example.js: input "items" at [0].sender is missing');
    const fed = runReport(fedRun, nodes);
    expect(fed.summary).toBe('It ran, but "Summarize" was not handed what its input_example.js says: what comes after may be empty or wrong.');
    expect(wentWell(fedRun, nodes)).toBe(false);
  });

  it('does not say a run went well when every node ran and an end point was handed nothing', () => {
    const typed = [...nodes.slice(0, 2), { ...nodes[2], node_type: 'end' }];
    const ran = (value: unknown) => runReport({
      status: 'success', outputs: {},
      node_results: [{ node_id: 'read', status: 'success', inputs: { text: '' }, outputs: { rows: value } }, { node_id: 'end', status: 'success', inputs: { value }, outputs: {} }],
    }, typed);
    expect(ran([]).summary).toContain('nothing arrived at "Result"');
    expect(ran([]).nodes[1].plain).toBe('Nothing arrived here: what it shows is empty.');
    expect(ran([]).well).toBe(false);
    // A value that is one, however small, is shown: a count of nought is an answer.
    expect(ran(0).well).toBe(true);
    // One end point of two rightly empty -- what failed, what was turned down -- is nothing to remark; nor is what an earlier round left.
    const two = [...typed, { id: 'errors', label: 'Errors', node_type: 'end' }];
    const end = (node_id: string, value: unknown) => ({ node_id, status: 'success' as const, inputs: { value }, outputs: {} });
    expect(runReport({ status: 'success', outputs: {}, node_results: [end('end', 'x'), end('errors', null)] }, two).well).toBe(true);
    expect(runReport({ status: 'success', outputs: {}, node_results: [end('end', ''), end('errors', 'x')], fresh: ['errors'] }, two).well).toBe(true);
    expect(ran([{ a: 1 }]).summary).toBe('It went well: 2 of 2 nodes ran.');
    // Asked after every run, it reads no more than what the end points were handed: data nobody looks at is not turned into text.
    const unread = { toJSON() { throw new Error('turned into text'); } };
    const run = (value: unknown): ExecutionResult => ({
      status: 'success', outputs: {},
      node_results: [{ node_id: 'read', status: 'success', inputs: { text: unread }, outputs: { rows: unread } }, { node_id: 'end', status: 'success', inputs: { value }, outputs: {} }],
    });
    expect(wentWell(run('x'), typed)).toBe(true);
    expect(wentWell(run(''), typed)).toBe(false);
    expect(wentWell({ ...run('x'), status: 'partial' }, typed)).toBe(false);
    expect(() => runReport(run('x'), typed)).toThrow('turned into text');
  });

  it('is plain text that carries no data of the person unless asked to', () => {
    const report = runReport(failedRun, nodes);
    const without = reportText(report, { tool: 'Summarizer', ai: 'ollama / llama3', withData: false });
    expect(without).toContain('Tool: Summarizer');
    expect(without).toContain('2. [FAILED] Summarize');
    expect(without).toContain('ECONNREFUSED');
    expect(without).not.toContain('lighthouse');
    const withData = reportText(report, { tool: 'Summarizer', ai: 'ollama / llama3', withData: true });
    expect(withData).toContain('text: A long story about a lighthouse keeper.');
  });

  it('cuts what is very long, and says how much it left out', () => {
    const long = runReport({ status: 'error', outputs: {}, node_results: [{ node_id: 'ask', status: 'error', inputs: {}, outputs: {}, error: 'x'.repeat(5000) }] }, nodes);
    expect(long.failed?.error).toContain('3500 more characters');
  });
});
