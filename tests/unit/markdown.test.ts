import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Markdown } from '../../src/ui/Markdown';

const html = (text: string) => renderToStaticMarkup(createElement(Markdown, { text }));

describe('Markdown (AI replies, task brief)', () => {
  it('turns a list right after a lead-in line into a real list', () => {
    const h = html("Here's how:\n1. **Open** Jog\n2. Teach `P1`\n   then rename it\n3. Run");
    expect(h).toContain('<p><span>Here&#x27;s how:</span></p><ol');
    expect(h.match(/<li>/g)).toHaveLength(3);
    expect(h).toContain('<strong>Open</strong>');
    expect(h).toContain('<code>P1</code>');
    expect(h).toContain('then rename it'); // wrapped line stays in item 2
  });
  it('nests indented lists and keeps numbering from the first item', () => {
    expect(html('- a\n  - b\n- c')).toMatch(/<ul class="md-ul"><li>.*<ul class="md-ul"><li>.*b.*<\/ul><\/li><li>.*c/);
    expect(html('3. x\n4. y')).toContain('start="3"');
  });
  it('renders headings, quotes, rules, tables and fenced code', () => {
    expect(html('### Plan')).toContain('<h4 class="md-h">Plan</h4>');
    expect(html('> **Tip**: step')).toContain('<blockquote><p><span><strong>Tip</strong>: step</span></p></blockquote>');
    expect(html('a\n\n---\n\nb')).toContain('<hr/>');
    expect(html('| a | b |\n|---|---|\n| 1 | 2 |')).toContain('<th>a</th><th>b</th></tr></thead><tbody><tr><td>1</td><td>2</td>');
    expect(html('```js\nawait x;\n```')).toContain('<pre data-lang="js"><code>await x;</code></pre>');
  });
  it('handles nested inline markup without hanging, and only links http(s)', () => {
    expect(html('**bold with `code` and *em* inside**')).toContain('<strong>bold with <code>code</code> and <em>em</em> inside</strong>');
    expect(html('[docs](https://example.com)')).toContain('href="https://example.com"');
    expect(html('[bad](javascript:alert(1))')).not.toContain('href');
  });
  it('copes with a reply that is still streaming (unclosed fence)', () => {
    expect(html('Try:\n```js\nawait robot.home();')).toContain('<pre data-lang="js"><code>await robot.home();</code></pre>');
  });
});
