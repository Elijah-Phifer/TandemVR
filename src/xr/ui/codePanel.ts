/**
 * Read-only code view (SPEC-VR §8.3): the JavaScript generated from the blocks (the desktop "JS preview"), with
 * syntax coloring, line numbers, and the running / faulted block's line highlighted. It cannot be edited in VR.
 */
import { useApp } from '../../store';
import { programSource, programText } from '../../editor/program';
import { Panel, type Draw } from './panel';
import { T } from './theme';

/** Strip the `__hl('<blockId>')` highlight calls and remember which line each block id starts on (1-based). */
export function cleanGenerated(src: string): { lines: string[]; lineOf: Map<string, number> } {
  const lines: string[] = [];
  const lineOf = new Map<string, number>();
  let pending: string[] = [];
  for (const raw of src.split('\n')) {
    const ids = [...raw.matchAll(/__hl\(\s*['"]([^'"]+)['"]\s*\);?/g)].map((m) => m[1]);
    const rest = raw.replace(/(?:await\s+)?__hl\(\s*['"][^'"]+['"]\s*\);?/g, '');
    if (ids.length && !rest.trim()) { pending.push(...ids); continue; }
    pending.push(...ids);
    lines.push(rest.replace(/\s+$/, ''));
    for (const id of pending) lineOf.set(id, lines.length);
    pending = [];
  }
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  return { lines, lineOf };
}
const KW = /\b(await|async|const|let|var|for|while|if|else|return|function|true|false|null|of|in|new)\b/g;
function tokens(line: string): { t: string; c: string }[] {
  const out: { t: string; c: string }[] = [];
  const re = /(\/\/.*$)|('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`[^`]*`)|(\b\d+(?:\.\d+)?\b)|(\b(?:await|async|const|let|var|for|while|if|else|return|function|true|false|null|of|in|new)\b)|(\b(?:robot|gripper|io|targets|offset|log|sync)\b)/g;
  let last = 0;
  for (let m: RegExpExecArray | null; (m = re.exec(line));) {
    if (m.index > last) out.push({ t: line.slice(last, m.index), c: T.ink });
    out.push({ t: m[0], c: m[1] ? '#7a8ca3' : m[2] ? '#c2410c' : m[3] ? '#0f766e' : m[4] ? T.violet : T.aquaDeep });
    last = m.index + m[0].length;
  }
  if (last < line.length) out.push({ t: line.slice(last), c: T.ink });
  void KW;
  return out;
}

export class CodePanel extends Panel {
  constructor() { super({ id: 'code', title: 'Code (read only)', w: 0.8, h: 0.75, closable: true }); }
  private src() { const p = programSource(); return typeof p === 'string' ? p : programText(p); }
  key() { const s = useApp.getState(); return `${this.src().length}|${this.src().slice(-80)}|${s.highlight.blockId}|${s.fault?.blockId}|${s.fault?.line}`; }
  protected paint(d: Draw) {
    const s = useApp.getState();
    d.card();
    const top = d.header();
    const { lines, lineOf } = cleanGenerated(this.src());
    const runLine = s.highlight.blockId ? lineOf.get(s.highlight.blockId) : undefined;
    const faultLine = s.fault?.blockId ? lineOf.get(s.fault.blockId) : undefined;
    const lh = 36, x = 30, w = d.W - 60;
    d.scrollArea('code', x, top, w, d.H - top - 30, lines.length * lh + 20, (t) => {
      lines.forEach((ln, i) => {
        const y = t + 10 + i * lh;
        const n = i + 1;
        if (n === runLine || n === faultLine) { d.rr(x, y, w - 14, lh, 8); d.c.fillStyle = n === faultLine ? 'rgba(239,75,95,0.18)' : 'rgba(255,224,102,0.45)'; d.c.fill(); }
        d.text(String(n).padStart(3, ' '), x + 8, y + lh / 2, { size: 21, mono: true, color: T.ink3 });
        let cx = x + 70;
        for (const tk of tokens(ln)) cx += d.text(tk.t, cx, y + lh / 2, { size: 22, mono: true, color: tk.c });
      });
    });
  }
}
