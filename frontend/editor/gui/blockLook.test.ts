import { describe, expect, it } from 'vitest';
import { WIDGET_BUILDERS } from '../elements/registry';
import { blockStyle, gridStyle } from '../../deployment/gui/kit/layout';
import { BLOCKS } from '../../deployment/gui/surface/blocks';
import { textRole, isHeadingRole } from '../../../gui/widgets/text/role';

/**
 * How the deployment draws a block a person dropped on a page: what a run shows
 * is a card, a bare block has its place in its row, a block with nothing to show
 * is one line, and prose has two levels of heading.
 */
describe('the tone a new block has', () => {
  it('is a card for what a run shows', () => {
    for (const [kind, mode] of [['text_io', 'output'], ['plot_window', undefined], ['table', undefined], ['image_view', undefined]] as const) {
      expect(WIDGET_BUILDERS[kind].create('x', 'X', mode).tone, kind).toBe('raised');
    }
  });
});

describe('where a bare block stands in its row', () => {
  it('has a heading of either level, and a rule, in the middle of its row, the rest the whole height', () => {
    for (const mode of ['h1', 'h2', 'heading']) {
      expect(BLOCKS.text.sits?.(WIDGET_BUILDERS.text.create('t', '', mode)), mode).toBe('center');
    }
    expect(BLOCKS.text.sits?.(WIDGET_BUILDERS.text.create('t', '', 'body'))).toBeUndefined();
    expect(BLOCKS.divider.sits?.(WIDGET_BUILDERS.divider.create('d', ''))).toBe('center');
    expect(BLOCKS.plot_window.sits).toBeUndefined();
  });
});

describe('the style of prose', () => {
  it('knows two levels of heading, and takes what a heading was called before there were two for the second', () => {
    expect(['h1', 'h2', 'heading', 'body', 'caption', 'nonsense', undefined].map(textRole)).toEqual(['h1', 'h2', 'h2', 'body', 'caption', 'body', 'body']);
    expect(['h1', 'h2', 'body', 'caption'].map((role) => isHeadingRole(role as never))).toEqual([true, true, false, false]);
  });
});

describe('a block waiting for output', () => {
  const output = WIDGET_BUILDERS.text_io.create('summary', 'Summary', 'output');

  it('waits only while the box that only shows has nothing', () => {
    expect(BLOCKS.text_io.waits?.(output, '')).toBe(true);
    expect(BLOCKS.text_io.waits?.(output, undefined)).toBe(true);
    expect(BLOCKS.text_io.waits?.(output, 'A summary.')).toBe(false);
    // A box someone types into is a box, empty or not.
    expect(BLOCKS.text_io.waits?.(WIDGET_BUILDERS.text_io.create('ask', 'Ask', 'input'), '')).toBe(false);
  });

  it('stands as one row, and has its whole height once it has something', () => {
    const placement = { widget: output, w: 8, h: 5 };
    expect(blockStyle(placement, true).gridRow).toBe('span 1');
    expect(blockStyle(placement).gridRow).toBe('span 5');
    // On a narrow gui every block is as wide as it.
    expect(blockStyle(placement, false, true).gridColumn).toBe('span 16');
    expect(blockStyle(placement).gridColumn).toBe('span 8');
    // A row is at least a cell and grows with what is in it: text is not cut.
    expect(gridStyle(56).gridAutoRows).toBe('minmax(56px, auto)');
  });
});
