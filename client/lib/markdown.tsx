import type { ReactNode } from 'react';

// A small Markdown reader for the session export (step 9H): headings, lists with check boxes,
// tables, code blocks, bold, italics, inline code and backslash escapes, which is what the server
// writes. It builds React elements (never HTML strings), so nothing in the text can run as code.

// ── Inline: **bold**, _italic_, `code`, \escapes ──
export function inline(text: string, key = 'i'): ReactNode[] {
  const out: ReactNode[] = [];
  let buf = '';
  let n = 0;
  const flush = () => {
    if (buf) out.push(buf);
    buf = '';
  };
  // The closing marker that is not escaped, from position `from`.
  const close = (marker: string, from: number) => {
    for (let j = from; j <= text.length - marker.length; j++) {
      if (text[j] === '\\') {
        j++;
        continue;
      }
      if (text.startsWith(marker, j)) return j;
    }
    return -1;
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '\\' && i + 1 < text.length) {
      buf += text[++i];
      continue;
    }
    if (c === '`') {
      const end = text.indexOf('`', i + 1);
      if (end > i) {
        flush();
        out.push(<code key={`${key}${n++}`} className="rounded bg-black/10 px-1 font-mono text-[0.9em]">{text.slice(i + 1, end)}</code>);
        i = end;
        continue;
      }
    }
    if (text.startsWith('**', i)) {
      const end = close('**', i + 2);
      if (end > i + 2) {
        flush();
        out.push(<strong key={`${key}${n++}`}>{inline(text.slice(i + 2, end), `${key}${n}b`)}</strong>);
        i = end + 1;
        continue;
      }
    }
    if (c === '_' && (i === 0 || /\s|\(/.test(text[i - 1]))) {
      const end = close('_', i + 1);
      if (end > i + 1 && (end === text.length - 1 || /[\s.,;:!?)]/.test(text[end + 1]))) {
        flush();
        out.push(<em key={`${key}${n++}`}>{inline(text.slice(i + 1, end), `${key}${n}e`)}</em>);
        i = end;
        continue;
      }
    }
    buf += c;
  }
  flush();
  return out;
}

// Table cells: split on | that is not escaped.
function cells(line: string) {
  const parts: string[] = [];
  let cur = '';
  const body = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  for (let i = 0; i < body.length; i++) {
    if (body[i] === '\\' && i + 1 < body.length) {
      cur += body[i] + body[i + 1];
      i++;
    } else if (body[i] === '|') {
      parts.push(cur.trim());
      cur = '';
    } else cur += body[i];
  }
  parts.push(cur.trim());
  return parts;
}

// ── Blocks ──
export function Markdown({ text }: { text: string }) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let i = 0;
  let k = 0;
  while (i < lines.length) {
    const line = lines[i];
    const fence = /^(`{3,})(\S*)\s*$/.exec(line);
    if (fence) {
      const body: string[] = [];
      i++;
      while (i < lines.length && lines[i] !== fence[1]) body.push(lines[i++]);
      i++;
      blocks.push(
        <pre key={k++} className="my-3 overflow-x-auto whitespace-pre-wrap break-words rounded-lg border border-black/10 bg-black/[0.04] p-3 font-mono text-xs leading-relaxed" data-language={fence[2] || undefined}>
          <code>{body.join('\n')}</code>
        </pre>,
      );
      continue;
    }
    const h = /^(#{1,3}) (.*)$/.exec(line);
    if (h) {
      const level = h[1].length;
      const cls = level === 1 ? 'mt-2 mb-3 text-2xl font-bold' : level === 2 ? 'mt-6 mb-2 border-b border-black/10 pb-1 text-lg font-semibold' : 'mt-4 mb-1 font-semibold';
      const Tag = (`h${level}` as 'h1' | 'h2' | 'h3');
      blocks.push(<Tag key={k++} className={cls}>{inline(h[2])}</Tag>);
      i++;
      continue;
    }
    if (line.startsWith('|')) {
      const rows: string[][] = [];
      while (i < lines.length && lines[i].startsWith('|')) {
        if (!/^\|[\s|:-]+\|$/.test(lines[i].trim())) rows.push(cells(lines[i]));
        i++;
      }
      const [head, ...rest] = rows;
      blocks.push(
        <table key={k++} className="my-3 w-full border-collapse text-sm">
          <thead>
            <tr>{head.map((c, j) => <th key={j} className="border-b border-black/20 py-1 pr-3 text-left font-semibold">{inline(c)}</th>)}</tr>
          </thead>
          <tbody>
            {rest.map((r, ri) => (
              <tr key={ri}>{r.map((c, j) => <td key={j} className="border-b border-black/10 py-1 pr-3 align-top">{inline(c)}</td>)}</tr>
            ))}
          </tbody>
        </table>,
      );
      continue;
    }
    if (/^- /.test(line)) {
      const items: ReactNode[] = [];
      while (i < lines.length && /^- /.test(lines[i])) {
        const item = lines[i].slice(2);
        const box = /^\[( |x)\] (.*)$/.exec(item);
        items.push(
          box ? (
            <li key={i} className="flex list-none items-start gap-2">
              <input type="checkbox" checked={box[1] === 'x'} readOnly disabled className="mt-1" aria-label={box[1] === 'x' ? 'done' : 'not done'} />
              <span>{inline(box[2])}</span>
            </li>
          ) : (
            <li key={i}>{inline(item)}</li>
          ),
        );
        i++;
      }
      blocks.push(<ul key={k++} className="my-2 ml-5 list-disc space-y-1">{items}</ul>);
      continue;
    }
    if (!line.trim()) {
      i++;
      continue;
    }
    // The first line always goes in (so a line that only looks like a block cannot stall the loop).
    const para: string[] = [lines[i++]];
    while (i < lines.length && lines[i].trim() && !/^(#{1,3} |- |\||`{3,})/.test(lines[i])) para.push(lines[i++]);
    blocks.push(<p key={k++} className="my-2 whitespace-pre-wrap">{inline(para.join('\n'))}</p>);
  }
  return <>{blocks}</>;
}
