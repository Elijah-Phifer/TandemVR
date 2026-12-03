import { type ReactNode } from 'react';

/**
 * Safe markdown → React (no innerHTML). Line-based, so lists, headings and quotes work even when the model
 * doesn't leave blank lines around them (e.g. "Here's how:\n1. …\n2. …").
 * Blocks: # headings, - / * / • / 1. lists (nested by indent, wrapped continuation lines), > quotes, ``` code ```,
 * --- rules, | tables |, paragraphs. Inline: `code`, **bold**, *em* / _em_, ~~strike~~, [links](https://…).
 */

// ---------------------------------------------------------------- inline
const INLINE_SRC = /(`[^`\n]+`|\*\*(?:[^*\n]|\*(?!\*))+?\*\*|__[^_\n]+__|~~[^~\n]+~~|\[[^\]\n]+\]\([^)\s]+\)|\*[^*\n]+\*|(?<![\w])_[^_\n]+_(?![\w]))/.source;

function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0, k = 0, m: RegExpExecArray | null;
  const re = new RegExp(INLINE_SRC, 'g'); // per call: inline() recurses for **bold** etc.
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const t = m[0];
    if (t.startsWith('`')) out.push(<code key={k++}>{t.slice(1, -1)}</code>);
    else if (t.startsWith('**') || t.startsWith('__')) out.push(<strong key={k++}>{inline(t.slice(2, -2))}</strong>);
    else if (t.startsWith('~~')) out.push(<s key={k++}>{inline(t.slice(2, -2))}</s>);
    else if (t.startsWith('[')) {
      const [, label, href] = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(t)!;
      out.push(/^https?:\/\//i.test(href) ? <a key={k++} href={href} target="_blank" rel="noopener noreferrer">{inline(label)}</a> : label);
    } else out.push(<em key={k++}>{inline(t.slice(1, -1))}</em>);
    last = m.index + t.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

// ---------------------------------------------------------------- blocks
type ListItem = { text: string[]; children: Block[] };
type Block =
  | { t: 'p'; lines: string[] }
  | { t: 'h'; level: number; text: string }
  | { t: 'code'; lang: string; text: string }
  | { t: 'quote'; blocks: Block[] }
  | { t: 'hr' }
  | { t: 'table'; head: string[]; rows: string[][] }
  | { t: 'list'; ordered: boolean; start: number; items: ListItem[] };

const LIST_RE = /^(\s*)(\d{1,3}[.)]|[-*•+])\s+(.*)$/;
const indentOf = (l: string) => l.replace(/\t/g, '    ').match(/^ */)![0].length;
const cells = (l: string) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());

function parse(lines: string[]): Block[] {
  const out: Block[] = [];
  let i = 0;
  const isBlockStart = (l: string) => /^\s*(#{1,6}\s|```|>|(-{3,}|\*{3,}|_{3,})\s*$)/.test(l) || LIST_RE.test(l);

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }

    const fence = /^\s*```(\w*)\s*$/.exec(line);
    if (fence) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) body.push(lines[i++]);
      i++; // closing fence (or end of a still-streaming reply)
      out.push({ t: 'code', lang: fence[1], text: body.join('\n') });
      continue;
    }

    const h = /^\s*(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (h) { out.push({ t: 'h', level: h[1].length, text: h[2] }); i++; continue; }

    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) { out.push({ t: 'hr' }); i++; continue; }

    if (/^\s*>/.test(line)) {
      const body: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) body.push(lines[i++].replace(/^\s*>\s?/, ''));
      out.push({ t: 'quote', blocks: parse(body) });
      continue;
    }

    if (/^\s*\|.*\|\s*$/.test(line) && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) {
      const head = cells(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) rows.push(cells(lines[i++]));
      out.push({ t: 'table', head, rows });
      continue;
    }

    const li = LIST_RE.exec(line);
    if (li) {
      const base = indentOf(li[1]);
      const ordered = /\d/.test(li[2]);
      const items: ListItem[] = [];
      while (i < lines.length) {
        const cur = lines[i];
        const m = LIST_RE.exec(cur);
        if (m && indentOf(m[1]) === base && /\d/.test(m[2]) === ordered) {
          items.push({ text: [m[3]], children: [] });
          i++;
          // gather this item's continuation lines and nested content (indented deeper than the marker)
          const nested: string[] = [];
          while (i < lines.length) {
            const n = lines[i];
            if (!n.trim()) {
              // a blank line ends the item unless the next line is still indented under it
              if (i + 1 < lines.length && lines[i + 1].trim() && indentOf(lines[i + 1]) > base) { nested.push(''); i++; continue; }
              break;
            }
            if (indentOf(n) > base) { nested.push(n); i++; continue; }
            if (!isBlockStart(n) && !nested.length) { items[items.length - 1].text.push(n.trim()); i++; continue; } // lazy wrap
            break;
          }
          if (nested.length) {
            const strip = Math.min(...nested.filter((l) => l.trim()).map(indentOf));
            const inner = nested.map((l) => l.slice(Math.min(strip, indentOf(l))));
            // plain wrapped text directly under the item joins its first paragraph
            while (inner.length && inner[0].trim() && !isBlockStart(inner[0])) items[items.length - 1].text.push(inner.shift()!.trim());
            items[items.length - 1].children = parse(inner);
          }
          continue;
        }
        if (!cur.trim() && i + 1 < lines.length) {
          const nx = LIST_RE.exec(lines[i + 1]);
          if (nx && indentOf(nx[1]) === base && /\d/.test(nx[2]) === ordered) { i++; continue; } // loose list
        }
        break;
      }
      out.push({ t: 'list', ordered, start: ordered ? parseInt(li[2], 10) || 1 : 1, items });
      continue;
    }

    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && (para.length === 0 || !isBlockStart(lines[i]))) para.push(lines[i++].trim());
    out.push({ t: 'p', lines: para });
  }
  return out;
}

// ---------------------------------------------------------------- render
function render(blocks: Block[], key = 'b'): ReactNode[] {
  return blocks.map((b, i) => {
    const k = `${key}${i}`;
    switch (b.t) {
      case 'p': return <p key={k}>{b.lines.map((l, j) => <span key={j}>{j > 0 && <br />}{inline(l)}</span>)}</p>;
      case 'h': { const H = (b.level <= 2 ? 'h3' : b.level === 3 ? 'h4' : 'h5') as 'h3'; return <H key={k} className="md-h">{inline(b.text)}</H>; }
      case 'code': return <pre key={k} data-lang={b.lang || undefined}><code>{b.text}</code></pre>;
      case 'hr': return <hr key={k} />;
      case 'quote': return <blockquote key={k}>{render(b.blocks, `${k}q`)}</blockquote>;
      case 'table': return (
        <div key={k} className="md-table"><table>
          <thead><tr>{b.head.map((c, j) => <th key={j}>{inline(c)}</th>)}</tr></thead>
          <tbody>{b.rows.map((r, j) => <tr key={j}>{b.head.map((_, n) => <td key={n}>{inline(r[n] ?? '')}</td>)}</tr>)}</tbody>
        </table></div>
      );
      case 'list': {
        const items = b.items.map((it, j) => (
          <li key={j}>
            <div className="md-li">{it.text.map((l, n) => <span key={n}>{n > 0 && ' '}{inline(l)}</span>)}</div>
            {it.children.length > 0 && render(it.children, `${k}-${j}-`)}
          </li>
        ));
        return b.ordered ? <ol key={k} start={b.start} className="md-ol" style={{ counterReset: `md-n ${b.start - 1}` }}>{items}</ol> : <ul key={k} className="md-ul">{items}</ul>;
      }
    }
  });
}

export function Markdown({ text }: { text: string }) {
  return <div className="md">{render(parse(text.replace(/\r\n?/g, '\n').split('\n')))}</div>;
}
