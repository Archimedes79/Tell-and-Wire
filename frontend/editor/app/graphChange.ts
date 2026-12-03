// What a change of the whole graph, said in the bar under the canvas, would
// change -- the part of the bar that is a rule rather than drawing, so a test
// can hold it. A change to one node is said in that node's chats.

import type { Graph, GraphNode, GuiWidget, Port } from '../document/graph';
import { baseNodeConfig } from '../document/model/baseNodeConfig';
import { derivedNodePorts } from '../document/model/ports';
import { savedNode } from '../document/model/nodeKinds';
import { wireOf } from '../../../graph/files/flow.ts';

/** What a change of the whole graph changes: the tool's own words, nodes by id, wires by what they join, and the GUI's blocks by id. */
interface GraphChange {
  /** What of the tool itself changes, as a person calls it. */
  tool: string[];
  added: GraphNode[];
  removed: GraphNode[];
  /** Kept, and different in what they say or hold -- as the change has them. */
  changed: GraphNode[];
  wires: { added: number; removed: number };
  blocks: { added: GuiWidget[]; removed: GuiWidget[]; changed: GuiWidget[]; reordered: boolean };
}

/** What a graph says of the tool itself (`GraphMetadata`), and what a person calls it. */
const OF_THE_TOOL = [['name', 'name'], ['description', 'description'], ['gui_scheme', 'colour scheme']] as const;

/**
 * A node as far as a change of it matters to a person: its kind, its words,
 * its ports and the settings that are not their default. Not where it stands,
 * and not a default spelled out or left out -- a model asked to hand the graph
 * back writes some keys a file leaves out, and a node it did not touch is not
 * a node it changed.
 */
function said(node: GraphNode): string {
  const full = { ...node, config: { ...baseNodeConfig(), ...node.config } };
  const ports = derivedNodePorts(full) ?? full;
  const named = (list: Port[]) => list.map((port) => [port.id, port.name, port.data_type, !!port.multi]);
  return JSON.stringify([node.node_type, node.label, node.description ?? '', named(ports.inputs), named(ports.outputs), savedNode(full).config]);
}

/** What *after* changes of *before*: the nodes it adds, removes and changes, and how many wires come and go. */
export function graphChange(before: Graph, after: Graph): GraphChange {
  const was = new Map(before.nodes.map((node) => [node.id, node]));
  const now = new Set(after.nodes.map((node) => node.id));
  const wiresBefore = new Set(before.edges.map(wireOf));
  const wiresAfter = new Set(after.edges.map(wireOf));
  const blocksBefore = new Map((before.gui?.blocks ?? []).map((block) => [block.id, block]));
  const blocksAfter = after.gui?.blocks ?? [];
  const blocksNow = new Set(blocksAfter.map((block) => block.id));
  // The blocks that stay, in the order they stand: a block's place on the GUI is its place in the list.
  const orderBefore = [...blocksBefore.keys()].filter((id) => blocksNow.has(id));
  const orderAfter = blocksAfter.map((block) => block.id).filter((id) => blocksBefore.has(id));
  return {
    tool: OF_THE_TOOL.filter(([key]) => before.metadata[key] !== after.metadata[key]).map(([, word]) => word),
    blocks: {
      added: blocksAfter.filter((block) => !blocksBefore.has(block.id)),
      removed: [...blocksBefore.values()].filter((block) => !blocksNow.has(block.id)),
      changed: blocksAfter.filter((block) => blocksBefore.has(block.id) && JSON.stringify(blocksBefore.get(block.id)) !== JSON.stringify(block)),
      reordered: JSON.stringify(orderBefore) !== JSON.stringify(orderAfter),
    },
    added: after.nodes.filter((node) => !was.has(node.id)),
    removed: before.nodes.filter((node) => !now.has(node.id)),
    changed: after.nodes.filter((node) => was.has(node.id) && said(was.get(node.id)!) !== said(node)),
    wires: {
      added: [...wiresAfter].filter((wire) => !wiresBefore.has(wire)).length,
      removed: [...wiresBefore].filter((wire) => !wiresAfter.has(wire)).length,
    },
  };
}

/** *change* in a line or two: what it adds, removes and changes, of the tool and the GUI's blocks too -- or that it changes nothing. */
export function describeChange(change: GraphChange): string[] {
  const names = (nodes: GraphNode[]) => nodes.map((node) => node.label || node.id).join(', ');
  const blocks = (list: GuiWidget[]) => list.map((block) => block.label || block.id).join(', ');
  const { added, removed } = change.wires;
  const lines = [
    change.tool.length ? `Changes the tool's ${change.tool.join(', ')}.` : '',
    change.added.length ? `Adds ${names(change.added)}.` : '',
    change.removed.length ? `Removes ${names(change.removed)}.` : '',
    change.changed.length ? `Changes ${names(change.changed)}.` : '',
    added || removed ? `Wires: ${added} added, ${removed} removed.` : '',
    change.blocks.added.length ? `GUI adds ${blocks(change.blocks.added)}.` : '',
    change.blocks.removed.length ? `GUI removes ${blocks(change.blocks.removed)}.` : '',
    change.blocks.changed.length ? `GUI changes ${blocks(change.blocks.changed)}.` : '',
    change.blocks.reordered ? 'GUI changes the order of its blocks.' : '',
  ].filter(Boolean);
  return lines.length ? lines : ['Nothing in the graph or the GUI changes.'];
}

/**
 * Whether a graph asked for on a tool may replace that tool without being
 * proposed first: only where the tool is still blank -- no node, no GUI block --
 * and as it was when it was asked about, so that nothing made while the model
 * worked is replaced by what came back.
 */
export function stillBlank(asked: Graph, now: Graph): boolean {
  return JSON.stringify(asked) === JSON.stringify(now) && now.nodes.length === 0 && !now.gui?.blocks.length;
}
