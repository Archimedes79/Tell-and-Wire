import { describe, it, expect } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { imageDataUrl, readWithinLimit } from '../../../../graph/nodes/images.ts';
import { nodeFiles } from '../services.ts';
import { parseWidget, widgetElement } from '../../../../gui/gui.ts';
import type { FileService, Runtime } from '../../../../graph/nodes/Runtime.ts';

/**
 * Pictures, on the way to a browser or to a model.
 *
 * Both refuse the same two things by name: a file that is not an image, and
 * one too large to inline. Refusing late means a broken picture in one case
 * and a bill in the other.
 */

// A one-pixel PNG, so a real file with a real header exists to read.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

const runtime = { files: nodeFiles } as Runtime;

describe('a picture', () => {
  it('is inlined, refused by name when it is no image, and refused unread when it is huge; the block shows the reason instead of raising it', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'tell-and-wire-images-'));
    try {
      const png = join(dir, 'dot.png');
      await writeFile(png, PNG);
      expect((await imageDataUrl(png, runtime.files)).startsWith('data:image/png;base64,')).toBe(true);

      const notes = join(dir, 'notes.txt');
      await writeFile(notes, 'not a picture');
      await expect(imageDataUrl(notes, runtime.files)).rejects.toThrow(/Not a recognised image/);

      // Reading all of a picture of gigabytes is the harm, so it is refused by its size alone.
      let reads = 0;
      const files: FileService = {
        ...nodeFiles,
        size: async () => 3 * 1024 * 1024 * 1024,
        read: async () => { reads += 1; return 'AAAA'; },
      };
      await expect(imageDataUrl('/photos/huge.png', files)).rejects.toThrow('huge.png is 3072.0 MB; the limit is 8 MB.');
      expect(reads).toBe(0);

      // Nothing downstream depends on a picture: failing would take every sibling block down with it.
      const block = widgetElement('image_view')!;
      const widget = parseWidget({ id: 'w', kind: 'image_view', label: 'Picture' });
      expect(String(await block.displayValue(widget, 'missing.png', runtime)).startsWith('⚠')).toBe(true);
      expect(await block.displayValue(widget, 'https://example.com/a.png', runtime)).toBe('https://example.com/a.png');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('may be the markup of an SVG a step drew: shown as a picture, saying it is SVG where it does not', async () => {
    const block = widgetElement('image_view')!;
    const widget = parseWidget({ id: 'w', kind: 'image_view', label: 'Picture' });
    const drawn = '<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>';
    const shown = String(await block.displayValue(widget, `\n${drawn}`, runtime));
    expect(shown.startsWith('data:image/svg+xml;charset=utf-8,')).toBe(true);
    expect(decodeURIComponent(shown.slice(shown.indexOf(',') + 1))).toBe(drawn.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"'));
    // A list of them is a list of pictures; text that only begins like the tag is a path, and fails as one.
    expect(await block.displayValue(widget, [drawn, drawn], runtime)).toHaveLength(2);
    expect(String(await block.displayValue(widget, '<svgs.png', runtime)).startsWith('⚠')).toBe(true);
  });
});

/** Text has no size limit; a picture or a PDF has one, because it travels as base64 (`graph/nodes/images.ts`). */
describe('the size of a file read', () => {
  const files = (size: number, read: () => Promise<string>): FileService => ({ size: async () => size, read, resolve: (path: string) => path } as unknown as FileService);

  it('is not limited for text: a table of 100 MB is read whole', async () => {
    expect(await readWithinLimit('/data/big.csv', files(100 * 1024 * 1024, async () => 'a,b\n1,2\n'), 'text')).toBe('a,b\n1,2\n');
  });

  it('says a text longer than a string can be is too large for what it is, by name', async () => {
    const tooLong = async (): Promise<string> => { throw Object.assign(new Error('Cannot create a string longer than 0x1fffffe8 characters'), { code: 'ERR_STRING_TOO_LONG' }); };
    await expect(readWithinLimit('/data/huge.csv', files(1, tooLong), 'text')).rejects.toThrow(/huge\.csv is too large to read as one text/);
  });
});
