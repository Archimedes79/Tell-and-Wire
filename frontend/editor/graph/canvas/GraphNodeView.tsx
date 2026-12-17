import React, { memo, useCallback, useEffect, useRef, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { Handle, NodeResizeControl, Position, NodeProps, useStore, useUpdateNodeInternals } from 'reactflow';
import type { RFNodeData } from '../../document/store/nodeData';
import type { NodeResult, Port } from '../../document/graph';
import { useGraphStore, useNodeWork, useRoundIsGoing } from '../../document/store/graphStore';
import { dropOnto } from '../../document/model/wires';
import { NODE_BUILDERS } from '../../elements/registry';
import { errorLine, portPreviews } from '../../elements/resultPreview';
import { ACCENT, ACCENT_GLOW, ACCENT_TEXT, DANGER, DIM, EVENT, HOVER, LINE, MUTED, ON_SIGNAL, RAISE, SHADOW_SOFT, SUCCESS, SUNKEN, SURFACE, TEXT, WARNING } from '../../../deployment/gui/kit/ui/theme';
import { cut } from '../../../deployment/gui/kit/ui/cut';
import { hasOutputs, statusTone } from '../../document/store/executionStatus';
import { blocksAt } from '../../document/model/gui';
import { registry } from '../../../../graph/nodes/registry.ts';
import { carriesFiles, dropExample, droppedFile } from '../writing/droppedFile';
import { errorText } from '../../../deployment/gui/kit/api/errorText';
import { RUN_PORT } from '../../../../graph/triggers.ts';
import ResultPreview, { ErrorPreview } from './ResultPreview';
import Button from '../../../deployment/gui/kit/ui/Button';
import { useIsWriting } from '../writing/useGenerate';
import BlockNames from '../views/BlockNames';

// Colour AND a glyph: a red/green 8px dot is unreadable both to a screen
// reader and to a colour-blind user scanning a canvas for the failed node.
// One for every status a run reports, so none goes without a dot.
const statusStyles: Record<NodeResult['status'] | 'held', { color: string; glyph: string; title: string }> = {
  success: { color: SUCCESS, glyph: '✓', title: 'Succeeded' },
  // Delivered, with items lost: the warning colour, as in the node view's last run.
  partial: { color: WARNING, glyph: '◐', title: 'Some items failed; the others delivered' },
  error: { color: DANGER, glyph: '!', title: 'Failed' },
  // Something it needs failed, the run was stopped, or its ◆ stayed shut.
  skipped: { color: DIM, glyph: '–', title: 'Did not run' },
  // Did not run this time: its ◆ stayed shut, and what it made before stands.
  held: { color: DIM, glyph: '‖', title: 'Did not run: what it made in an earlier run stands' },
};

/**
 * The card is built of fixed rows -- a header, then one row per port -- so a
 * port's dot stands at the middle of its row, beside the name the row says.
 * The names are always on the card: they show what goes in and out without
 * the pointer having to be over it.
 */
const HEADER = 38;
const ROW = 20;
const dotTop = (index: number): number => HEADER + index * ROW + ROW / 2;

/** A port's name on its row: a list is marked ∞, as its dot is a ring. */
const portName = (port: Port): string => `${port.name}${port.multi ? ' ∞' : ''}`;

/**
 * One port, as a dot on the card's edge -- or, for a start point's, where a
 * run begins, the amber diamond an event wears everywhere. The dot is drawn
 * inside a bare handle rather than as it, so the diamond can turn while the
 * name beside it stays level. Its title says what it carries.
 */
function PortDot({ port, type, side, top, lit, fires }: {
  port: Port;
  type: 'source' | 'target';
  side: 'left' | 'right';
  /** Where on the edge, in pixels from the top of the card: the middle of the port's row. */
  top: number;
  /** The card is the one selected: its dots take the accent, as its wires do. */
  lit: boolean;
  fires?: boolean;
}) {
  const colour = lit ? ACCENT : MUTED;
  // A list is a ring: it takes, or hands on, several values.
  const dot: React.CSSProperties = fires
    ? { background: EVENT, border: `2px solid ${SURFACE}`, borderRadius: 2, transform: 'rotate(45deg)' }
    : { background: port.multi ? SURFACE : colour, border: `2px solid ${port.multi ? colour : SURFACE}`, borderRadius: '50%' };
  const title = fires
    ? `${port.description || port.name} — a run begins here, at whatever this is wired to.`
    : `${port.description || port.name}${port.multi ? ' (a list)' : ''}`;
  return (
    <Handle
      type={type}
      position={side === 'left' ? Position.Left : Position.Right}
      id={port.id}
      title={title}
      style={{ width: 12, height: 12, top, [side]: -7, background: 'transparent', border: 'none', borderRadius: 0 }}
    >
      <span className="absolute pointer-events-none" style={{ inset: 1, ...dot }} />
    </Handle>
  );
}

/**
 * A node on the canvas: one card for every kind -- its kind's icon in its
 * colour, its heading, a row for each port with the port's name and its dot on
 * the edge, and below them what it holds or made: after a run how it went and
 * a small picture of what it made, for a start point which blocks of the GUI
 * start it, and for an end point where its value goes: the blocks that show
 * it, the file it writes. What it should do is its tooltip; the rest of it is
 * the node view's. A click chooses it, a double-click opens it (the canvas's
 * `onNodeDoubleClick`), and the card chosen wears the accent.
 */
const GraphNodeView = memo(({ id, data, selected }: NodeProps<RFNodeData>) => {
  const { graphNode } = data;
  // ✨ is writing for it, whether or not its view is open.
  const writing = useIsWriting(id);
  const executionResult = useGraphStore((s) =>
    s.executionResult?.node_results.find((r) => r.node_id === id)
  );

  const builder = NODE_BUILDERS[graphNode.node_type];
  const lit = selected;

  // ReactFlow finds a wire's ends by the handles it measured when the card was
  // drawn: a port renamed on a card that kept its size was a handle it did not
  // know, and the wire, still in the graph, was not drawn. Measured again when
  // the ports change.
  const updateNodeInternals = useUpdateNodeInternals();
  const handles = `${graphNode.inputs.map((port) => port.id).join(',')}|${graphNode.outputs.map((port) => port.id).join(',')}`;
  const measuredHandles = useRef(handles);
  useEffect(() => {
    if (measuredHandles.current === handles) return;
    measuredHandles.current = handles;
    updateNodeInternals(id);
  }, [id, handles, updateNodeInternals]);
  // While a round goes: this node's part in it, as it happens; else how it went the last time.
  const work = useNodeWork(id);
  const going = useRoundIsGoing();
  const working = work === 'running';
  const thisRun = work && !working ? statusStyles[work as keyof typeof statusStyles] : undefined;
  const status = thisRun ?? (executionResult ? statusStyles[executionResult.held ? 'held' : executionResult.status] : undefined);
  // A node that did not run says why, when the run said -- one that stood
  // still with what it made before, too.
  const statusTitle = executionResult?.status === 'skipped'
    ? executionResult.messages?.[0] ?? status?.title
    : status?.title;
  // Where a run begins: its ports are events, and nothing gates it.
  const kind = registry.node(graphNode.node_type);
  const events = new Set(kind?.eventPorts(graphNode as never) ?? []);
  // Which blocks of the GUI fire it, send to it or show it: what the card
  // cannot otherwise show, since nothing is wired between the GUI and the graph.
  const { fire, send, show } = blocksAt(useGraphStore((s) => s.gui), graphNode.id);
  // Where a branch ends: an end point says where its value goes, also when that is nowhere.
  const ends = !!kind?.isResult;
  const inside = useGraphStore((s) => s.subgraphStack.length > 0);
  const summary = builder?.canvasSummary?.(graphNode);
  const Icon = builder?.icon;
  // What it is, for the pointer: its heading, its kind and id, then what it should do.
  const tip = [graphNode.label, `${builder?.label ?? graphNode.node_type} (${graphNode.id})`, graphNode.description.trim()].filter(Boolean).join('\n');
  // What it made last, beside the port each value stands at, read by its
  // shape. Faded while it stood still.
  const previews = executionResult && hasOutputs(executionResult)
    ? portPreviews(graphNode, executionResult) : undefined;
  const held = executionResult?.held;
  const failure = executionResult?.status === 'error'
    ? <ErrorPreview line={errorLine(executionResult.error)} error={executionResult.error ?? ''} />
    : null;
  // Under the card, each value by the port it stands at -- named, when there is more than one to tell apart.
  const shown = previews
    ? [...graphNode.inputs.map((port) => [port, previews.inputs[port.id]] as const),
      ...graphNode.outputs.map((port) => [port, previews.outputs[port.id]] as const)].filter(([, preview]) => preview)
    : [];

  // A file dropped on a node fills what the element says (`dropPort`): a
  // file a code or ai node's ✨ Input writes from, what a data node holds.
  // Nothing to browse for; the node view opens on it (`dropExample`).
  const dropInto = builder?.dropPort(graphNode);
  const [fileOver, setFileOver] = useState(false);
  const [dropFailed, setDropFailed] = useState('');
  const onDragOver = useCallback((event: React.DragEvent) => {
    if (!dropInto || !carriesFiles(event.dataTransfer)) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'copy';
    setFileOver(true);
  }, [dropInto]);
  const onDrop = useCallback((event: React.DragEvent) => {
    setFileOver(false);
    const file = dropInto ? droppedFile(event.dataTransfer) : undefined;
    if (!file || !dropInto) return;
    // Not the canvas's, and not the window's: this drop is not a graph to open.
    event.preventDefault();
    event.stopPropagation();
    setDropFailed('');
    dropExample(id, dropInto, file).catch((reason) => setDropFailed(errorText(reason, 'The file could not be read.')));
  }, [id, dropInto]);
  // As Delete on the canvas: nothing is asked, and Ctrl+Z puts it back.
  const handleDelete = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    useGraphStore.getState().deleteNodes([id]);
  }, [id]);

  // A wire on its way from another node's output: where dropping it on the
  // card makes a new input (`connectToNewInput`), the card says so -- nothing
  // else told that a code or AI node takes one there and other nodes do not.
  const wireComing = useStore((s) => s.connectionHandleType === 'source' && !!s.connectionNodeId && s.connectionNodeId !== id);
  const drop = wireComing ? dropOnto(graphNode) : undefined;
  const takesWire = !!drop;

  const failedDrop = statusTone('error');
  const rows = Math.max(graphNode.inputs.length, graphNode.outputs.length);
  const hasFoot = ends || fire.length + send.length + show.length > 0 || summary !== undefined || shown.length > 0 || !!failure || takesWire || !!dropFailed;

  return (
    <div
      className="group relative flex flex-col rounded-xl select-none"
      onDragOver={onDragOver}
      onDragLeave={() => setFileOver(false)}
      onDrop={onDrop}
      style={{
        background: SURFACE,
        border: `1px ${fileOver || takesWire ? 'dashed' : 'solid'} ${lit || fileOver || takesWire || working ? ACCENT : LINE}`,
        // The accent, doubled to two pixels without moving anything, and its glow; at rest, a card is lifted a little.
        boxShadow: lit ? `0 0 0 1px ${ACCENT}, 0 0 0 6px ${ACCENT_GLOW}` : working ? `0 0 0 4px ${ACCENT_GLOW}` : SHADOW_SOFT,
        // As wide as its contents come to, between these -- unless it was made a size (`resizeCard`): then it is that.
        ...(typeof graphNode.width === 'number' && typeof graphNode.height === 'number'
          ? { width: '100%', height: '100%' }
          : { minWidth: 200, maxWidth: 260 }),
      }}
    >
      {/* The run port: every node has it and no node declares it. A start
          point is the one kind that does not -- it is where runs begin,
          not where they go. */}
      {!events.size && (
        <Handle
          type="target"
          position={Position.Top}
          id={RUN_PORT}
          title="Start here. Wire a start point to this, and the run it begins goes from this node on. It carries no value."
          style={{ width: 12, height: 12, top: -7, left: 18, transform: 'none', background: 'transparent', border: 'none', borderRadius: 0 }}
        >
          <span
            className="absolute pointer-events-none"
            style={{ inset: 1, background: EVENT, border: `2px solid ${SUNKEN}`, borderRadius: 2, transform: 'rotate(45deg)' }}
          />
        </Handle>
      )}

      <div className="flex items-center gap-2 px-3.5 min-w-0" style={{ height: HEADER }}>
        {Icon && <Icon size={16} strokeWidth={2} aria-hidden="true" className="shrink-0" style={{ color: builder.ink }} />}
        <span className="flex-1 min-w-0 truncate text-sm font-semibold" style={{ color: TEXT }} title={tip}>
          {graphNode.label}
        </span>
        {writing && (
          <span className="shrink-0 text-xs animate-pulse" role="img" aria-label="✨ is writing for this node" title="✨ is writing for this node">✨</span>
        )}
        {working && (
          <span
            className="w-3.5 h-3.5 rounded-full animate-spin shrink-0"
            style={{ border: `2px solid ${ACCENT}`, borderTopColor: 'transparent' }}
            role="img"
            aria-label="Working now"
            title="Working now"
          />
        )}
        {/* Said where it is worth knowing: a node that takes a second or more, which is the one to wait for. */}
        {!going && (executionResult?.took_ms ?? 0) >= 1000 && (
          <span className="shrink-0 text-xs tabular-nums" style={{ color: MUTED }} title="How long it ran, the last time">
            {(executionResult!.took_ms! / 1000).toFixed(executionResult!.took_ms! < 10_000 ? 1 : 0)} s
          </span>
        )}
        {status && !working && (
          <span
            className="w-3.5 h-3.5 rounded-full flex items-center justify-center text-[9px] font-bold leading-none shrink-0"
            style={{ background: status.color, color: ON_SIGNAL, opacity: thisRun || !going ? 1 : 0.5 }}
            role="img"
            aria-label={`${thisRun ? 'This run' : 'Last run'}: ${statusTitle}`}
            title={statusTitle}
          >
            {status.glyph}
          </span>
        )}
        {/* Out of the way until it is wanted: on the card under the pointer,
            or the one selected. `nodrag`: pressing it does not start a move. */}
        <Button
          variant="danger"
          size="sm"
          onClick={handleDelete}
          className={`nodrag shrink-0 -mr-1.5 transition-opacity group-hover:opacity-100 focus:opacity-100 ${lit ? 'opacity-100' : 'opacity-0'}`}
          title="Delete node"
          aria-label={`Delete node ${graphNode.label}`}
        >
          <Trash2 size={14} aria-hidden="true" />
        </Button>
      </div>

      {/* A row per port: what goes in on the left, what comes out on the right. */}
      {rows > 0 && (
        <div style={{ paddingBottom: 6 }}>
          {Array.from({ length: rows }, (_, index) => (
            <div key={index} className="flex items-center justify-between gap-3 px-3.5 text-xs" style={{ height: ROW, color: MUTED }}>
              <span className="min-w-0 truncate">{graphNode.inputs[index] && portName(graphNode.inputs[index])}</span>
              <span className="min-w-0 truncate text-right">{graphNode.outputs[index] && portName(graphNode.outputs[index])}</span>
            </div>
          ))}
        </div>
      )}

      {hasFoot && (
        <div
          className="flex flex-col gap-1 px-3.5 py-2.5 min-w-0"
          // What the card holds or made sits on a quiet band of its own, under a hairline.
          style={{ borderTop: `1px solid ${LINE}`, background: RAISE, borderRadius: '0 0 11px 11px' }}
        >
          {/* Which blocks of the GUI fire a start point and send to it. */}
          {fire.length + send.length > 0 && (
            <div className="break-words text-xs" style={{ color: MUTED }}>
              {fire.length > 0 && <>⚡ <BlockNames blocks={fire} /></>}
              {fire.length > 0 && send.length > 0 && ' · '}
              {send.length > 0 && <>sent <BlockNames blocks={send} /></>}
            </div>
          )}

          {/* Where its value goes, a line each: the blocks that show it and,
              for an end point, the graph above (inside a node's graph) and the
              file or folder it writes (its summary) -- or that nothing takes it. */}
          {(ends || show.length > 0) && (
            <div className="flex flex-col gap-0.5 break-words text-xs font-medium" style={{ color: TEXT }}>
              {show.length > 0 && <div>→ GUI: <BlockNames blocks={show} /></div>}
              {ends && inside && <div>→ the graph above</div>}
              {ends && summary !== undefined && <div>→ {summary}</div>}
              {ends && !inside && !show.length && summary === undefined && (
                <div
                  className="font-normal"
                  style={{ color: MUTED }}
                  title="No block of the GUI shows it and it writes no file: it is in the run's result only, for a call or a script to read."
                >
                  → no block, no file
                </div>
              )}
            </div>
          )}

          {/* What the node holds, when its element says: a data node's value,
              who starts a start point and what it reads. */}
          {!ends && summary !== undefined && (
            <div
              className="truncate rounded px-1 py-0.5 font-mono text-xs"
              style={{ background: HOVER, color: MUTED }}
              title={summary}
            >
              {cut(summary, 30)}
            </div>
          )}

          {shown.map(([port, preview]) => (
            <div key={port.id} className="flex min-w-0 flex-col gap-0.5">
              {shown.length > 1 && <span className="text-[10px]" style={{ color: DIM }}>{port.name}</span>}
              <ResultPreview preview={preview!} status={executionResult?.status} held={held} />
            </div>
          ))}
          {failure}
          {takesWire && (
            <div className="rounded px-1 py-0.5 text-xs" style={{ background: HOVER, color: ACCENT }}>
              {drop === 'new' ? 'Drop the wire here for a new input' : `Drop the wire here to connect it to ${portName(graphNode.inputs.find((port) => port.id === drop) ?? graphNode.inputs[0])}`}
            </div>
          )}
          {/* A file dropped here that could not become its example, and why --
              whole, since it says what to do instead. */}
          {dropFailed && (
            <div className="rounded px-1 py-0.5 text-xs" style={{ background: failedDrop.bg, color: failedDrop.fg }}>
              {dropFailed}
            </div>
          )}
        </div>
      )}

      {/* A card chosen can be made bigger: the columns and rows after it move over (`resizeCard`). */}
      {selected && (
        <NodeResizeControl
          position="bottom-right"
          minWidth={200}
          minHeight={60}
          onResizeEnd={(_, size) => useGraphStore.getState().resizeCard(id, { width: size.width, height: size.height })}
          style={{ background: 'transparent', border: 'none', width: 22, height: 22 }}
        >
          <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true" style={{ position: 'absolute', right: 4, bottom: 4, fill: 'none', stroke: ACCENT_TEXT, strokeWidth: 1.8, strokeLinecap: 'round', cursor: 'nwse-resize' }}>
            <title>Drag to resize</title>
            <path d="M18 8L8 18M18 13L13 18" />
          </svg>
        </NodeResizeControl>
      )}

      {graphNode.inputs.map((port, index) => (
        <PortDot key={`in:${port.id}`} port={port} type="target" side="left" top={dotTop(index)} lit={lit} />
      ))}
      {graphNode.outputs.map((port, index) => (
        <PortDot key={`out:${port.id}`} port={port} type="source" side="right" top={dotTop(index)} lit={lit} fires={events.has(port.id)} />
      ))}
    </div>
  );
});

GraphNodeView.displayName = 'GraphNodeView';

export default GraphNodeView;
