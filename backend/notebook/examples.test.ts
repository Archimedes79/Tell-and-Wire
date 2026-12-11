import { describe, expect, it } from 'vitest';
import { readdirSync, existsSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { quietRuntime } from '../deployment/runtime/test/fakes.ts';
import { nodeCode, nodeFiles } from '../deployment/runtime/services.ts';
import { Session } from '../deployment/host/session.ts';
import { guiHooks } from '../deployment/gui/hooks.ts';
import { loadGraph } from '../deployment/project/folder.ts';

/**
 * The examples that come with the notebook (`notebook-examples/`): pages written by hand, each a project the notebook opens. That their
 * windows are sound, pass check and make the files they are kept in is held by `fromGraph.test.ts`; what is checked here is that
 * pressing the button gives what the page promises, with the files of the example, code run as a graph runs it, and a model that says "said".
 */

const REPO = resolve(__dirname, '..', '..');
const ROOT = join(REPO, 'notebook-examples');
const NAMES = readdirSync(ROOT, { withFileTypes: true }).filter((entry) => entry.isDirectory() && existsSync(join(ROOT, entry.name, 'gui.json'))).map((entry) => entry.name);

describe('the notebook examples', () => {
  it('are there', () => {
    expect(NAMES).toEqual(['badge_maker', 'picture_sheet', 'sales_report', 'text_toolbox', 'tip_calculator']);
  });

  /** Press the button of the window *id* of the example *name*, with its files, code run as a graph runs it and a model that answers "said". */
  async function press(name: string, id: string) {
    const graph = await loadGraph(join(ROOT, name));
    // The files a page names are relative to the repository root, and a test does not run from there.
    for (const block of graph.gui?.blocks ?? []) {
      if (block.kind === 'input_picker' && typeof block.value === 'string' && !isAbsolute(block.value)) block.value = resolve(REPO, block.value);
    }
    const runtime = () => quietRuntime({ ai: { complete: async () => 'said' }, code: nodeCode, files: nodeFiles });
    const session = await Session.open(graph, { runtime, gui: guiHooks });
    const done = await session.run({ node_id: id, port_id: 'data' }, { by: `${id}_run` });
    expect(done.status).toBe('success');
    return session.view().shown as Record<string, unknown>;
  }

  it('badge_maker draws a picture, in the room the window gives it', async () => {
    const shown = await press('badge_maker', 'badge');
    const picture = String(shown.badge_out_badge);
    expect(picture.startsWith('data:image/svg+xml;charset=utf-8,')).toBe(true);
    const svg = decodeURIComponent(picture.slice(picture.indexOf(',') + 1));
    expect(svg).toContain('Ada Lovelace');
    expect(svg).toMatch(/viewBox="0 0 \d+ \d+"/);
  });

  it('tip_calculator works out the sum', async () => {
    const shown = await press('tip_calculator', 'split');
    expect(shown.split_out_the_sum).toEqual([
      { Item: 'Bill', Amount: 86.4 }, { Item: 'Tip (10 %)', Amount: 8.64 }, { Item: 'Total', Amount: 95.04 }, { Item: 'Each of 3', Amount: 31.68 },
    ]);
  });

  it('sales_report works out the figures of each region and the trend from the file it names', async () => {
    const shown = await press('sales_report', 'figures');
    expect((shown.figures_out_key_figures as unknown[]).at(-1)).toMatchObject({ Region: 'Total', Revenue: 392378, Orders: 5484 });
    expect((shown.figures_out_revenue_trend as { kind: string }).kind).toBe('line');
  });

  it('picture_sheet shows the pictures of the folder it names and has each one described', async () => {
    const shown = await press('picture_sheet', 'sheet');
    const pictures = shown.sheet_out_pictures as string[];
    expect(pictures).toHaveLength(3);
    expect(pictures.every((one) => one.startsWith('data:image/png'))).toBe(true);
    expect(shown.sheet_out_captions).toEqual(['said', 'said', 'said']);
  });

  it('text_toolbox counts the words of its text and asks the model for the rest', async () => {
    const shown = await press('text_toolbox', 'toolbox');
    expect((shown.toolbox_out_numbers as { Measure: string; Value: unknown }[]).slice(0, 3)).toEqual([
      { Measure: 'Words', Value: 32 }, { Measure: 'Sentences', Value: 3 }, { Measure: 'Characters', Value: 187 },
    ]);
    expect(shown.toolbox_out_summary).toBe('said');
  });
});
