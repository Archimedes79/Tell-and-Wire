import { useEffect, useId, useRef, useState } from 'react';
import { SlidersHorizontal, Sparkles } from 'lucide-react';
import { useGraphNodes, useGraphStore } from '../../document/store/graphStore';
import ErrorBoundary from '../../../deployment/gui/kit/ui/ErrorBoundary';
import { NODE_BUILDERS } from '../../elements/registry';
import { derivedNodePorts } from '../../document/model/ports';
import { neighbours } from '../../document/model/wires';
import { columnsOf } from '../../../../graph/schedule.ts';
import { registry } from '../../../../graph/nodes/registry.ts';
import { ASIDE_PREFIX, asideFiles } from '../../../../graph/nodes/code/CodeNodeDefinition.ts';
import { blocksAt } from '../../document/model/gui';
import { headingFromText, isNumberedHeading } from '../../document/model/heading';
import type { GraphNode } from '../../document/graph';
import Button from '../../../deployment/gui/kit/ui/Button';
import { DIMMER, FIELD, LINE, MUTED, TEXT } from '../../../deployment/gui/kit/ui/theme';
import { ONCE, type NodeGuiBuilder } from '../nodes/NodeGuiBuilder';
import HeadingField from '../writing/HeadingField';
import { GenerationReport } from '../writing/GenerationTranscript';
import { useTryExample, whatCameOf } from '../writing/TryExample';
import { modelsBefore, pullable, pullableOutput } from '../writing/pull';
import { fileOf, isWritten, portIdsOf, strayDefinition, partName, partsOf, writesFor, type Part, type Write } from '../writing/generation';
import NodeHeader, { BackButton } from '../views/NodeHeader';
import NodeViewLayout from '../views/NodeViewLayout';
import RowList, { at, type RowAction, type RowView } from '../views/RowList';
import AddFile, { seedFor } from './AddFile';
import FilePane from './FilePane';
import LastRun from './LastRun';
import PartChat from './PartChat';
import SettingsPane from './SettingsPane';
import WritingStatus from './WritingStatus';
import { freshPort } from './PortsEditor';
import { withPorts } from './nodeDraft';
import { useNodePanel } from './nodePanel';
import { usePartGenerate } from './usePartGenerate';

/** What the right of the view shows: a file or its chat -- an example has none, its Fields chat writes it -- or the node's settings. */
type Open = { part: Write; how: 'chat' | 'file' } | { part: 'example'; how: 'file' } | { part: 'aside'; name: string; how: 'file' } | { part: 'settings' };
const SETTINGS: Open = { part: 'settings' };

/** What a node opens on: the first file nothing is written in yet, in the way it is written -- else its body, to read. An input is pulled, and so is an output where it goes into a memory: neither has a chat. */
function firstOpen(node: GraphNode, parts: Part[], pullsOutput: boolean): Open {
  if (!parts.length) return SETTINGS;
  const next = parts.find((part): part is Write => part !== 'example' && !isWritten(node, part));
  if (next === 'input' || (next === 'output' && pullsOutput)) return { part: next, how: 'file' };
  return { part: next ?? 'body', how: next ? 'chat' : 'file' };
}

/** The view fills the place of the canvas; it is what Esc is heard in (`viewHearsEscape`). */
const FRAME = 'flex flex-col flex-1 min-w-0 min-h-0';

/** "a", "a and b", "a, b and c". */
const listed = (items: string[]): string => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`);

/**
 * Whether Escape is the view's to act on: only while it is on screen, and
 * while no dialog or menu is open, which hears it first -- a file browser
 * opened from the view, say. Nor one pressed in a file box (*from*, inside a
 * CodeMirror editor): it closed the view from under what was being typed. Nor
 * one pressed in a field outside it.
 */
function viewHearsEscape(
  view: Pick<HTMLElement, 'offsetParent' | 'contains'> | null,
  page: Pick<Document, 'querySelector'>,
  from?: EventTarget | null,
): boolean {
  const near = from as Partial<Element> | null | undefined;
  const inBox = near?.closest?.('.cm-editor') != null;
  const field = near?.closest?.('input, textarea, select');
  const elsewhere = field != null && !view?.contains(field);
  return view !== null && view.offsetParent !== null && !inBox && !elsewhere
    && page.querySelector('[role="dialog"], [role="menu"]') === null;
}

/**
 * One node, opened where the graph was: its text and what it is made of on the
 * left -- the files it keeps, each with a chat that writes it and the file
 * itself --, and the one chosen on the right. Auto generate does what the rows
 * do, in order. What is changed here is in the graph a moment later and Undo
 * takes it back (`nodePanel.ts`); there is no Save and no Cancel. Esc or the
 * way back closes it; what was changed stays, and so do the words typed to a chat (`PartChat`).
 *
 * What a node is made of is not decided here: the node's definition says which
 * files it keeps (`partsOf`), its builder what else is set.
 */
export default function NodeView({ nodeId, onClose, onOpenGui }: { nodeId: string; onClose: () => void; onOpenGui: () => void }) {
  const panel = useNodePanel(nodeId);
  const node = panel.node();
  return node ? <Opened node={node} panel={panel} onClose={onClose} onOpenGui={onOpenGui} /> : null;
}

function Opened({ node, panel, onClose, onOpenGui }: {
  node: GraphNode;
  panel: ReturnType<typeof useNodePanel>;
  onClose: () => void;
  onOpenGui: () => void;
}) {
  const builder: NodeGuiBuilder | undefined = NODE_BUILDERS[node.node_type];
  const writing = usePartGenerate(node.id, panel);
  const trying = useTryExample(node, writing.graph);
  const parts = partsOf(node);
  const isProject = useGraphStore((s) => s.isProject);
  const gui = useGraphStore((s) => s.gui);
  const wires = useGraphStore((s) => s.rfEdges);
  const table = useGraphStore((s) => s.table);
  const near = neighbours(node.id, wires);
  const graphNodes = useGraphNodes();
  const labels = Object.fromEntries(graphNodes.map((item) => [item.id, item.label || item.id]));
  // Where every output goes into a memory, the output is pulled too: the field says what it wants.
  const pullsOutput = pullableOutput(node, graphNodes, wires);
  // A node a run skipped had nothing to do because of what is wired to it, and what it takes of that is in its settings:
  // "Show it" under a run's stop opens there, not on a file that says nothing of it.
  // Not one that merely stood still (its ◆ stayed shut): there is nothing amiss with what is wired to it.
  const skipped = useGraphStore((s) => s.executionResult?.node_results.some((one) => one.node_id === node.id && one.status === 'skipped' && !one.held));
  const [open, setOpen] = useState<Open>(() => (skipped && parts.length ? SETTINGS : firstOpen(node, parts, pullsOutput)));
  const view = useRef<HTMLDivElement>(null);
  const describing = useId();
  const text = useRef<HTMLTextAreaElement>(null);

  // A node just made has nothing yet but its text to write: the keys go there.
  useEffect(() => { if (!text.current?.value.trim()) text.current?.focus(); }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // One an editor inside took for itself -- closing its search, say -- is not this one's.
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || !viewHearsEscape(view.current, document, event.target)) return;
      onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  // Closed under the focus -- Esc, the way back -- the keyboard goes back to
  // the node's card, and goes on from there.
  useEffect(() => () => {
    if (document.activeElement === document.body) {
      document.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(node.id)}"]`)?.focus();
    }
  }, [node.id]);

  // A type this editor does not know is kept as it came (`normalizeGraphNode`): nothing here to change.
  if (!builder) {
    return (
      <div ref={view} className={FRAME}>
        <NodeViewLayout header={<BackButton onBack={onClose} />} left={<p className="text-sm" style={{ color: TEXT }}>{node.label}</p>}>
          <p className="text-sm" style={{ color: MUTED }}>
            This editor does not know nodes of type "{node.node_type}". The node is kept, and saved, as it came.
          </p>
        </NodeViewLayout>
      </div>
    );
  }

  const setDescription = (value: string) => panel.change((current) => ({ ...current, description: value }), { field: 'description' });
  /** A node ✨ writes for, while its heading is still the numbered one it was given, is headed from its text. */
  const headingFromTheText = () => {
    if (!isNumberedHeading(node.label)) return;
    const heading = headingFromText(node.description);
    if (heading) panel.change((current) => ({ ...current, label: heading }), ONCE);
  };

  const addAside = (name: string) => {
    panel.setConfig(ASIDE_PREFIX + name, seedFor(name), ONCE);
    setOpen({ part: 'aside', name, how: 'file' });
  };
  const removeAside = (name: string) => {
    panel.change((current) => {
      const config = { ...current.config } as Record<string, unknown>;
      delete config[ASIDE_PREFIX + name];
      return { ...current, config: config as GraphNode['config'] };
    }, ONCE);
    // The one that was open goes: the code that loads it is what is looked at next.
    if (open.part === 'aside' && open.name === name) setOpen({ part: 'body', how: 'file' });
  };

  const ownPorts = derivedNodePorts(node) === null;
  const addPort = (side: 'inputs' | 'outputs') => {
    panel.change((current) => withPorts(current, {
      inputs: current.inputs,
      outputs: current.outputs,
      [side]: [...current[side], freshPort(side === 'inputs' ? 'input' : 'output', new Set(current[side].map((port) => port.id)))],
    }), ONCE);
    setOpen(SETTINGS);
  };
  /** A port taken away where it was added: its wire goes with it, and its key in the definition (`withPorts`). One undo step. */
  const removePort = (side: 'inputs' | 'outputs', id: string) => {
    panel.change((current) => withPorts(current, {
      inputs: current.inputs,
      outputs: current.outputs,
      [side]: current[side].filter((port) => port.id !== id),
    }), ONCE);
  };

  // The input is pulled, not chatted: what feeds it says what it is.
  const asking = modelsBefore(node, graphNodes, wires, columnsOf(table)).map((one) => labels[one.id]);
  const pulls: RowAction = pullable(node, wires)
    ? {
      id: 'pull',
      label: 'Pull input',
      title: `Write input_example.js from the nodes before it: what they hand on, and an example from running them${asking.length ? `. That asks the model of ${listed(asking)}` : ''}`,
      disabled: writing.generate.busy,
      once: true,
    }
    : { id: 'pull', label: 'Pull input', title: 'Nothing is wired to its inputs yet: wire a node to it, and input_example.js is pulled from there', disabled: true, once: true };

  const rows: RowView[] = parts.map((part) => {
    const { file } = fileOf(node, part);
    const side = part === 'input' ? 'inputs' : part === 'output' ? 'outputs' : null;
    const first: RowAction[] = part === 'input' ? [pulls]
      : part === 'output' && pullsOutput ? [{
        id: 'pull',
        label: 'Pull output',
        title: 'Write output.js from what each output is written into: the field\'s type, and an example of what it holds filled -- no model is asked',
        disabled: writing.generate.busy,
        once: true,
      }]
        : part === 'example' ? []
          : [{ id: 'chat', label: 'Chat', title: `Say what ${file} should hold: it is written, and changed as you say` }];
    const editable = !!side && ownPorts && builder.portEditing[side] === 'edit';
    return {
      id: part,
      label: partName(node, part),
      ports: side ? {
        kind: part as 'input' | 'output', names: portIdsOf(node, part as 'input' | 'output'),
        ...(strayDefinition(node, part as 'input' | 'output') ? { stray: { file } } : {}),
        ...(editable ? { remove: (name: string) => removePort(side, name) } : {}),
      } : undefined,
      actions: [...first, { id: 'file', label: 'File', title: `${file}: read it and edit it here`, written: isWritten(node, part) }],
      add: side && editable
        ? { title: `Add ${side === 'inputs' ? 'an input' : 'an output'}: it is named, typed and removed in the node's settings, which open`, onClick: () => addPort(side) }
        : undefined,
    };
  });

  // The files beside the code, where the node keeps any: a row for each, and a way to add one.
  const kind = registry.node(node.node_type);
  const aside = kind?.fieldOfFile('x.js') !== undefined ? Object.keys(asideFiles(node.config)) : [];
  const asideRows: RowView[] = aside.map((name) => ({
    id: ASIDE_PREFIX + name,
    label: name,
    actions: [{ id: 'file', label: 'File', title: `${name}: read it and edit it here -- code.js loads it with require('./${name}')`, written: !!asideFiles(node.config)[name]?.trim() }],
    remove: { title: `Remove ${name}`, onClick: () => removeAside(name) },
  }));

  const shown: Open = open.part === 'settings' || (open.part === 'aside' ? aside.includes(open.name) : parts.includes(open.part)) ? open : firstOpen(node, parts, pullsOutput);
  const active = shown.part === 'settings' ? null : shown.part === 'aside' ? at(ASIDE_PREFIX + shown.name, shown.how) : at(shown.part, shown.how);
  const used = blocksAt(gui, node.id);
  // A block that fires a start point and sends to it too is one block.
  const usedBy = [...new Set([...used.fire, ...used.send, ...used.show])].map((block) => block.label || block.id);
  const writes = writesFor(node, 'all').map((write) => fileOf(node, write).file);
  const steps = (ids: string[]) => ids.map((id) => ({ id, label: labels[id] ?? id, onClick: () => useGraphStore.getState().setEditingNode(id) }));
  // Auto generate writes what is missing; once a file it would write holds something, it writes over it.
  const rewrites = writesFor(node, 'all').some((write) => isWritten(node, write));

  const left = (
    <>
      <div className="flex items-start gap-2">
        <div className="flex-1 min-w-0 text-xl"><HeadingField heading={node.label} onChange={(label) => panel.change((current) => ({ ...current, label }))} /></div>
        {parts.length > 0 && (
          <Button
            variant={shown.part === 'settings' ? 'primary' : 'quiet'}
            size="sm"
            aria-pressed={shown.part === 'settings'}
            onClick={() => setOpen(SETTINGS)}
            title="Settings of this node"
            aria-label="Node settings"
          >
            <SlidersHorizontal size={15} strokeWidth={2} aria-hidden="true" />
          </Button>
        )}
      </div>

      {/* The node's text: what it should do, in words. Every kind has one; the
          chats write from it, and so do the nodes wired to this one (`wantsOn`). */}
      <div>
        <label htmlFor={describing} className="block text-xs font-medium mb-1" style={{ color: MUTED }}>What it does</label>
        <textarea
          id={describing}
          ref={text}
          className="w-full rounded-lg px-3 py-2 text-sm resize-y"
          style={{ ...FIELD, minHeight: 112 }}
          value={node.description}
          onChange={(event) => setDescription(event.target.value)}
          onBlur={parts.length ? headingFromTheText : undefined}
          placeholder={builder.example}
        />
      </div>

      {usedBy.length > 0 && (
        <div className="text-xs flex items-center gap-2 flex-wrap" style={{ color: DIMMER }}>
          <span className="min-w-0">On the gui: {usedBy.map((name) => `“${name}”`).join(', ')}</span>
          <Button size="sm" onClick={onOpenGui} title="Show it on the GUI tab">Edit the GUI</Button>
        </div>
      )}

      {parts.length > 0 && (
        <>
          <div>
            {/* Not the accent: that is ▶ Run's, and this one replaces files. */}
            <Button
              className="w-full"
              onClick={() => void writing.press('all')}
              disabled={writing.generate.busy}
              title={writing.generate.busy ? 'The model is still writing: wait for it, or stop waiting below'
                : rewrites ? `Write ${listed(writes)} from the text again: replaces the files` : `Write ${listed(writes)} from the text`}
            >
              <span className="inline-flex items-center justify-center gap-2"><Sparkles size={14} strokeWidth={2} aria-hidden="true" /> {rewrites ? 'Rewrite all' : 'Auto generate'}</span>
            </Button>
            <p className="text-xs mt-1.5" style={{ color: DIMMER }}>Writes {listed(writes)} from the text above, in order{rewrites ? ', over what is in them' : ''}.</p>
            {!isProject && (
              <p className="text-xs mt-1" style={{ color: DIMMER }}>
                Its files are kept in the tool until it is saved to a folder (File ▸ Save as, a name without .json): then each is a file of its own.
              </p>
            )}
          </div>
          <div className="pt-4" style={{ borderTop: `1px solid ${LINE}` }}>
            <RowList
              rows={[...rows, ...asideRows]}
              active={active}
              onAction={(row, action) => {
                // Pulled, a definition is shown where it was written.
                if (action.id === 'pull') void writing.pull(row.id === 'output' ? 'output' : 'input');
                if (row.id.startsWith(ASIDE_PREFIX)) return setOpen({ part: 'aside', name: row.id.slice(ASIDE_PREFIX.length), how: 'file' });
                setOpen(row.id === 'example' ? { part: 'example', how: 'file' } : { part: row.id as Write, how: action.id === 'chat' ? 'chat' : 'file' });
              }}
            />
            {kind?.fieldOfFile('x.js') !== undefined && (
              <div className="mt-2.5">
                <AddFile taken={aside} accepts={(name) => kind.fieldOfFile(name) !== undefined} onAdd={addAside} />
              </div>
            )}
          </div>
        </>
      )}
    </>
  );

  return (
    <div ref={view} className={FRAME}>
      <NodeViewLayout
        header={<NodeHeader kind={builder.label} icon={builder.icon} ink={builder.ink} id={node.id} onBack={onClose} before={steps(near.before)} after={steps(near.after)} />}
        left={left}
      >
        <GenerationReport calls={writing.generate.transcript} live={writing.generate.live}>
          {/* Keyed by the pane: each file gets an editor and a chat of its own -- one kept
              showed the last file's placeholder, words and undo history -- and a pane that
              broke (a chunk gone stale) is tried again once another is chosen. */}
          <ErrorBoundary inline key={shown.part === 'settings' ? 'settings' : `${shown.part}:${shown.part === 'aside' ? shown.name : ''}:${shown.how}`}>
            {shown.part === 'settings' ? (
              <SettingsPane node={node} builder={builder} panel={panel} />
            ) : shown.how === 'chat' ? (
              <PartChat
                node={node}
                write={shown.part}
                writing={writing}
                trying={trying}
                setConfig={panel.setConfig}
              />
            ) : (
              <FilePane
                node={node}
                write={shown.part === 'aside' ? 'body' : shown.part}
                aside={shown.part === 'aside' ? shown.name : undefined}
                setConfig={panel.setConfig}
                updateNode={panel.change}
                flush={() => panel.write()}
                trying={trying}
                busy={writing.generate.busy}
                onFix={() => void writing.press('body', { refine: whatCameOf(trying.tried) ?? {} })}
              />
            )}
          </ErrorBoundary>
          <WritingStatus busy={writing.generate.busy} message={writing.generate.message} onStop={writing.generate.stop} />
          <LastRun nodeId={node.id} />
        </GenerationReport>
      </NodeViewLayout>
    </div>
  );
}
