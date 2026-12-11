import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { GraphNode } from '../../document/graph';
import { whenFlushed } from '../../document/store/flushPanels';
import Button from '../../../deployment/gui/kit/ui/Button';
import { DANGER_TEXT, FIELD, MUTED } from '../../../deployment/gui/kit/ui/theme';
import { ONCE, type NodePanelProps } from '../nodes/NodeGuiBuilder';
import CodeField, { type CodeLanguage } from '../writing/CodeField';
import { OpenInEditor } from '../writing/FileChip';
import TryExample, { type useTryExample } from '../writing/TryExample';
import { ASIDE_PREFIX } from '../../../../graph/nodes/code/CodeNodeDefinition.ts';
import { fieldsFrom, fileOf, hasDefinitions, isWritten, outputsAsDefined, partName, type Part } from '../writing/generation';
import { PaneHeader } from '../views/NodeViewLayout';
import FilesLine from './FilesLine';
import DataFieldsForm from './DataFieldsForm';

/** What a file's editor is handed, whatever the file is kept as. */
interface EditorProps {
  value: string;
  onChange: (text: string) => void;
  language: CodeLanguage;
  placeholder: string;
  title: string;
  large: boolean;
  onLarge: (open: boolean) => void;
  header: ReactNode;
}

/** The editor of a file: a code box, tall in a pane with room. */
const Editor = (props: EditorProps) => <CodeField {...props} minHeight={260} maxHeight="calc(100vh - 330px)" />;

/**
 * A file the node keeps as JSON -- a data node's fields -- edited as the text it
 * is. What is typed is stored once the box is left -- or before a save, a run or
 * an Undo (`flushPanels`) -- as the fields it is (a value that is no object is
 * one field): stored while it was typed, a field's name half written was a field
 * of its own, and the wires of the one it had been went with it. What does not
 * parse is not stored, stays as typed, and says so.
 */
function JsonEditor({ node, field, setConfig, ...editor }: Omit<EditorProps, 'value' | 'onChange'> & {
  node: GraphNode; field: string; setConfig: NodePanelProps['setConfig'];
}) {
  const held = (node.config as Record<string, unknown>)[field];
  const shown = held === undefined || held === null ? '' : JSON.stringify(held, null, 2);
  // What is in the box and not stored; null while it shows what is.
  const [draft, setDraft] = useState<string | null>(null);
  // The fields changed -- by this box, an Undo, ✨, the file on disk: it shows them.
  useEffect(() => setDraft(null), [shown]);
  let problem = '';
  try {
    if (draft?.trim()) JSON.parse(draft);
  } catch (error) {
    problem = error instanceof Error ? error.message : 'It is not JSON.';
  }
  const keep = useRef(() => {});
  keep.current = () => {
    if (draft === null || problem) return;
    setConfig(field, draft.trim() ? fieldsFrom(draft) : {}, ONCE);
    setDraft(null);
  };
  useEffect(() => {
    const off = whenFlushed(() => keep.current());
    // Closed under the box -- another file, the view -- what it holds goes with it.
    return () => { off(); keep.current(); };
  }, []);
  return (
    <>
      <div onBlur={() => keep.current()}>
        <Editor {...editor} value={draft ?? shown} onChange={(text) => setDraft(text === shown ? null : text)} />
      </div>
      {problem && <p className="text-xs" style={{ color: DANGER_TEXT }}>Not JSON yet: {problem}. It is kept once it parses, as you leave the box.</p>}
    </>
  );
}

/**
 * One of a node's files, in its own kind of editor -- JavaScript for the
 * definitions and code.js, Markdown for prompt.md, JSON for what a data node
 * holds -- edited here as in the file: what is typed is written as typed.
 * Empty, it shows the file's stub: what the file is. output.js typed by hand
 * names the outputs once the box is left, as the Output chat's does. Under a
 * body that runs, ▶ Try: one call on the example in input_example.js, held to output.js.
 */
export default function FilePane({ node, write, aside, setConfig, updateNode, flush, trying, busy, onFix }: {
  node: GraphNode;
  write: Part;
  /** A file beside the code, by name: it is shown in place of `write`'s, as plain text to edit. */
  aside?: string;
  setConfig: NodePanelProps['setConfig'];
  updateNode: NodePanelProps['updateNode'];
  /** Write what the view still holds into the graph: before a project is saved to open one of its files. */
  flush: () => void;
  trying: ReturnType<typeof useTryExample>;
  /** The model is writing: nothing is tried or fixed meanwhile. */
  busy: boolean;
  onFix: () => void;
}) {
  const { field, file, stub, json } = aside ? { field: ASIDE_PREFIX + aside, file: aside, stub: '', json: false } : fileOf(node, write);
  const held = (node.config as Record<string, unknown>)[field];
  const [large, setLarge] = useState(false);
  const tried = !aside && write === 'body' && hasDefinitions(node);
  const needs = tried && node.inputs.length && !isWritten(node, 'input')
    ? 'Write its input_example.js first: the example in it is what the code is tried on.' : undefined;
  const editor = {
    language: ['.md', '.csv', '.txt'].some((ending) => file.endsWith(ending)) ? 'markdown' as const : 'javascript' as const,
    placeholder: stub,
    title: `${node.label || node.id} -- ${file}`,
    large,
    onLarge: setLarge,
    header: <OpenInEditor nodeId={node.id} file={file} before={flush} />,
  };

  return (
    <div className="flex flex-col gap-3">
      <PaneHeader title={aside ? 'File beside the code' : `${partName(node, write)}, file`}>
        <code className="text-xs px-2 py-0.5 rounded" style={{ ...FIELD, color: MUTED }}>{file}</code>
        <span className="flex-1" />
        <Button size="sm" onClick={() => setLarge(true)} title={`Edit ${file} across the whole window (Esc to come back)`}>Full screen ⤢</Button>
        <OpenInEditor nodeId={node.id} file={file} before={flush} />
      </PaneHeader>

      {(write === 'input' || write === 'output') && <FilesLine node={node} side={write} setConfig={setConfig} />}

      {json && write === 'body' && <DataFieldsForm node={node} setConfig={setConfig} />}

      {json ? (
        <JsonEditor {...editor} node={node} field={field} setConfig={setConfig} />
      ) : (
        <div onBlur={write === 'output' ? () => updateNode(outputsAsDefined, ONCE) : undefined}>
          <Editor {...editor} value={typeof held === 'string' ? held : ''} onChange={(text) => setConfig(field, text)} />
        </div>
      )}

      {tried && (
        <TryExample
          tried={trying.tried}
          running={trying.running}
          onTry={() => void trying.start()}
          whyNot={needs}
          busy={busy}
          onFix={onFix}
        />
      )}
    </div>
  );
}
