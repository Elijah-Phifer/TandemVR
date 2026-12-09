/** Pure text helpers for spoken replies (SPEC-VR §9.2): unit-tested, no browser APIs. */

/** Remove what shouldn't be read aloud: code blocks, inline code marks, markdown, links, emojis. */
export function speakable(text: string): string {
  return text
    .replace(/```[\s\S]*?(```|$)/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[*_#>]+/g, '')
    .replace(/^\s*[-•]\s+/gm, '')
    .replace(/\p{Extended_Pictographic}️?/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Split streamed text into complete sentences and the unfinished rest, so speech can start after the first
 * sentence. A sentence ends at . ! ? (or a newline) followed by whitespace; decimals like 1.5 and "e.g." don't end one.
 * Text inside an unclosed code block is held back until the block closes.
 */
export function splitSentences(buf: string): { done: string[]; rest: string } {
  const fences = (buf.match(/```/g) ?? []).length;
  let open = '';
  if (fences % 2 === 1) { const i = buf.lastIndexOf('```'); open = buf.slice(i); buf = buf.slice(0, i); }
  const done: string[] = [];
  let start = 0;
  for (let i = 0; i < buf.length; i++) {
    const ch = buf[i];
    const next = buf[i + 1];
    const end = ch === '\n' || ((ch === '.' || ch === '!' || ch === '?') && next !== undefined && /\s/.test(next));
    if (!end) continue;
    if (ch === '.') {
      const before = buf.slice(Math.max(start, i - 4), i);
      if (/\b(e\.g|i\.e|etc|vs|approx)$/i.test(before) || /\d$/.test(before) && /\d/.test(buf[i + 2] ?? '')) continue;
    }
    const s = buf.slice(start, i + 1).trim();
    if (s) done.push(s);
    start = i + 1;
  }
  return { done, rest: buf.slice(start) + open };
}
