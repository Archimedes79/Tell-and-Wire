import React from 'react';
import { ACCENT_TEXT, HOVER, LINE, MUTED, TEXT } from './theme';

/**
 * A small markdown renderer, built as React elements rather than HTML.
 *
 * Deliberately not a library: `marked` is ~40 KB and `markdown-it` ~100 KB, and
 * every byte lands in each deploy bundle and each single-file executable. What a
 * gui of this kind actually needs is a heading, a paragraph, emphasis, a link,
 * a list and a table — that is the subset below.
 *
 * **No `dangerouslySetInnerHTML`.** The text can come from a graph the user was
 * handed by someone else, and a bundle is opened in the recipient's browser, so
 * rendering it as markup would be an injection hole by construction. Building
 * elements means a `<script>` in the source is text, not a script. Nor does a
 * link run one: it goes to the web, a mail address or a place on this site, and
 * a `javascript:` link is only its words.
 */

/** Where a link may go: no scheme at all, or http, https or mailto. */
function linkable(href: string): boolean {
  // A browser ignores spaces, tabs and line breaks inside a scheme: "java<tab>script:".
  const bare = [...href].filter((char) => char.charCodeAt(0) > 32).join('');
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(bare);
  return !scheme || ['http', 'https', 'mailto'].includes(scheme[1].toLowerCase());
}

/** Inline: `code`, **bold**, *italic*, [link](url). Applied in that order. */
function inline(text: string, keyPrefix: string): React.ReactNode[] {
  const pattern = /(`[^`]+`)|(\*\*[^*]+\*\*)|(\*[^*]+\*)|(\[[^\]]+\]\([^)]+\))/g;
  const parts: React.ReactNode[] = [];
  let last = 0;
  let match: RegExpExecArray | null;
  let index = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > last) parts.push(text.slice(last, match.index));
    const token = match[0];
    const key = `${keyPrefix}-i${index++}`;
    if (token.startsWith('`')) {
      parts.push(
        <code key={key} style={{ background: HOVER, padding: '0 4px', borderRadius: 3 }}>
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith('**')) {
      parts.push(<strong key={key}>{token.slice(2, -2)}</strong>);
    } else if (token.startsWith('*')) {
      parts.push(<em key={key}>{token.slice(1, -1)}</em>);
    } else {
      const split = token.indexOf('](');
      const label = token.slice(1, split);
      const href = token.slice(split + 2, -1);
      // rel: the GUI may be opened from a bundle someone else built.
      parts.push(linkable(href)
        ? <a key={key} href={href} target="_blank" rel="noreferrer noopener" style={{ color: ACCENT_TEXT }}>{label}</a>
        : label);
    }
    last = match.index + token.length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

/** An indented line under a list item goes on with that item; it is not a paragraph of its own. */
function continues(line: string, items: string[]): boolean {
  return items.length > 0 && /^\s{2,}\S/.test(line) && !/^\s*([-*]|\d+[.)])\s+/.test(line);
}

function isTableRule(line: string): boolean {
  return /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(line) && line.includes('-');
}

function cells(line: string): string[] {
  return line.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split('|').map((c) => c.trim());
}

/**
 * *source* as the few things a person writes in Markdown. *tone* is the size and colour of its plain text, where that is not the
 * ordinary one: a caption is smaller and quieter than a paragraph, and the words of it are these.
 */
function Markdown({ source, tone }: { source: string; tone?: { size: number; color: string } }): React.ReactElement {
  // Every line ending a text may have, as one: a heading ending in a carriage return matched no rule, and the loop below never moved on.
  const lines = (source ?? '').split(/\r\n|[\r\u2028\u2029\n]/);
  const blocks: React.ReactNode[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];

    if (!line.trim()) {
      index += 1;
      continue;
    }

    // Table: a header row followed by a |---|---| rule.
    if (line.includes('|') && index + 1 < lines.length && isTableRule(lines[index + 1])) {
      const header = cells(line);
      const rows: string[][] = [];
      index += 2;
      while (index < lines.length && lines[index].includes('|') && lines[index].trim()) {
        rows.push(cells(lines[index]));
        index += 1;
      }
      blocks.push(
        <table key={`t${index}`} style={{ borderCollapse: 'collapse', width: '100%', fontSize: 13 }}>
          <thead>
            <tr>
              {header.map((cell, i) => (
                <th key={i} style={{ textAlign: 'left', padding: '4px 8px', borderBottom: `1px solid ${LINE}`, color: MUTED, fontWeight: 600 }}>
                  {inline(cell, `th${i}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, r) => (
              <tr key={r}>
                {row.map((cell, c) => (
                  <td key={c} style={{ padding: '4px 8px', borderBottom: `1px solid ${LINE}`, color: TEXT }}>
                    {inline(cell, `td${r}-${c}`)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>,
      );
      continue;
    }

    const heading = /^(#{1,4})\s+(.*)$/.exec(line);
    if (heading) {
      const level = heading[1].length;
      const sizes = [20, 17, 15, 14];
      blocks.push(
        <div key={`h${index}`} style={{ fontSize: sizes[level - 1], fontWeight: 600, color: TEXT, margin: '2px 0' }}>
          {inline(heading[2], `h${index}`)}
        </div>,
      );
      index += 1;
      continue;
    }

    // Code: lines between two fences, as they are written.
    if (/^\s*```/.test(line)) {
      const code: string[] = [];
      index += 1;
      while (index < lines.length && !/^\s*```/.test(lines[index])) { code.push(lines[index]); index += 1; }
      index += 1;
      blocks.push(
        <pre key={`c${index}`} style={{ margin: '4px 0', padding: '8px 10px', borderRadius: 6, background: HOVER, color: TEXT, fontSize: 12, overflowX: 'auto' }}>
          <code>{code.join('\n')}</code>
        </pre>,
      );
      continue;
    }

    // Quote: consecutive lines starting with ">", as one block set off by a rule at its side.
    if (/^\s*>/.test(line)) {
      const quoted: string[] = [];
      while (index < lines.length && /^\s*>/.test(lines[index])) { quoted.push(lines[index].replace(/^\s*>\s?/, '')); index += 1; }
      blocks.push(
        <blockquote key={`q${index}`} style={{ margin: '4px 0', padding: '2px 0 2px 10px', borderLeft: `3px solid ${LINE}`, color: MUTED, lineHeight: 1.5 }}>
          {inline(quoted.join(' '), `q${index}`)}
        </blockquote>,
      );
      continue;
    }

    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items: string[] = [];
      while (index < lines.length && (/^\s*\d+[.)]\s+/.test(lines[index]) || continues(lines[index], items))) {
        if (continues(lines[index], items)) items[items.length - 1] += ` ${lines[index].trim()}`;
        else items.push(lines[index].replace(/^\s*\d+[.)]\s+/, ''));
        index += 1;
      }
      blocks.push(
        <ol key={`o${index}`} style={{ margin: '2px 0', paddingLeft: 20, listStyle: 'decimal', color: tone?.color ?? TEXT }}>
          {items.map((item, i) => <li key={i}>{inline(item, `ol${index}-${i}`)}</li>)}
        </ol>,
      );
      continue;
    }

    if (/^\s*[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (index < lines.length && (/^\s*[-*]\s+/.test(lines[index]) || continues(lines[index], items))) {
        if (continues(lines[index], items)) items[items.length - 1] += ` ${lines[index].trim()}`;
        else items.push(lines[index].replace(/^\s*[-*]\s+/, ''));
        index += 1;
      }
      blocks.push(
        <ul key={`u${index}`} style={{ margin: '2px 0', paddingLeft: 18, listStyle: 'disc', color: tone?.color ?? TEXT }}>
          {items.map((item, i) => <li key={i}>{inline(item, `li${index}-${i}`)}</li>)}
        </ul>,
      );
      continue;
    }

    // Paragraph: consecutive non-blank lines that started none of the above.
    const paragraph: string[] = [];
    while (index < lines.length && lines[index].trim()
           && !/^(#{1,4})\s+/.test(lines[index]) && !/^\s*[-*]\s+/.test(lines[index])
           && !/^\s*```/.test(lines[index]) && !/^\s*\d+[.)]\s+/.test(lines[index]) && !/^\s*>/.test(lines[index])) {
      paragraph.push(lines[index]);
      index += 1;
    }
    // A line no rule above took is a line of its own, however it begins: the loop must always move on.
    if (!paragraph.length) { paragraph.push(lines[index]); index += 1; }
    blocks.push(
      <p key={`p${index}`} style={{ margin: '2px 0', color: tone?.color ?? TEXT, lineHeight: 1.5 }}>
        {inline(paragraph.join(' '), `p${index}`)}
      </p>,
    );
  }

  return <div style={{ fontSize: tone?.size ?? 13 }}>{blocks}</div>;
}

export default Markdown;
