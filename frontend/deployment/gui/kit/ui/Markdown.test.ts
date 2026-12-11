import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import Markdown from './Markdown';

const html = (source: string) => renderToStaticMarkup(createElement(Markdown, { source }));

describe('Markdown', () => {
  it('links go to http, https, mailto or a relative place; any other scheme -- however it is spelled -- is only its words', () => {
    const page = html('[web](https://x.org) [mail](mailto:a@x.org) [here](/docs/a:b) '
      + '[js](javascript:run) [caps](JaVaScRiPt:run) [tab](java\tscript:run) [data](data:text/html,x)');
    expect([...page.matchAll(/href="([^"]*)"/g)].map((match) => match[1])).toEqual(['https://x.org', 'mailto:a@x.org', '/docs/a:b']);
    expect(page).toContain('js caps tab data');
  });

  it('lines end however the text ends them: a heading before a carriage return is a heading, and the page does not stop', () => {
    const page = html('# Title\r\nbody\r\n\r\n## Next - one\r- two');
    expect(page).toContain('Title');
    expect(page).toContain('Next');
    expect(page.match(/<li>/g)).toHaveLength(2);
  });

  it('blocks: a fenced one is drawn as written, numbered steps as a numbered list, ">" lines as one quote, and a list item goes on over its indented lines', () => {
    const fenced = html('Run:\n```\nnpm start\n  --port 8000\n```\n1. one\n2. two\nAfter.');
    expect(fenced).toContain('<pre');
    expect(fenced).toContain('npm start\n  --port 8000');
    expect(fenced.match(/<ol/g)).toHaveLength(1);
    expect(fenced.match(/<li>/g)).toHaveLength(2);
    expect(fenced).toContain('After.');

    const quoted = html('Say:\n\n> Read the CSV\n> and show a **chart**.\nAfter.');
    expect(quoted.match(/<blockquote/g)).toHaveLength(1);
    expect(quoted).toContain('Read the CSV and show a <strong>chart</strong>.');
    expect(quoted).not.toContain('&gt;');
    expect(quoted).toContain('After.');

    const items = html('- **One.** First part\n  and the rest.\n- Two');
    expect(items.match(/<li>/g)).toHaveLength(2);
    expect(items).toContain('First part and the rest.');
  });
});
