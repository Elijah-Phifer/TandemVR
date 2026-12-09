/**
 * Small virtual keyboard for short fields (SPEC-VR §8.1): target names, block text, the chat fallback. The mic key
 * dictates into the field with push-to-talk (same transcription endpoint as the AI partner); dictation fills the
 * field for the user to confirm and never goes to the AI. A Bluetooth keyboard works too where the browser delivers
 * key events.
 */
import { Panel, type Draw } from './panel';
import { T } from './theme';
import type { InputTag } from '../hooks';

const ROWS = ['1234567890', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm._'];
export class Keyboard extends Panel {
  title = '';
  value = '';
  private shift = false;
  private done: ((v: string, input: InputTag) => void) | null = null;
  /** Dictation: hold the mic key (set by the VR app). */
  onDictate: (down: boolean) => void = () => undefined;
  dictating: () => { on: boolean; busy: boolean } = () => ({ on: false, busy: false });
  /** True if the last change came from dictation (logged as input "voice"). */
  private viaVoice = false;
  private onKey = (e: KeyboardEvent) => {
    if (!this.group.visible) return;
    if (e.key === 'Enter') this.submit('keyboard');
    else if (e.key === 'Escape') this.close();
    else if (e.key === 'Backspace') this.value = this.value.slice(0, -1);
    else if (e.key.length === 1) this.value += e.key;
    else return;
    e.preventDefault();
  };
  constructor() {
    super({ id: 'keyboard', title: 'Keyboard', w: 0.78, h: 0.46, closable: true });
    this.group.visible = false;
    addEventListener('keydown', this.onKey);
  }
  open(title: string, value: string, done: (v: string, input: InputTag) => void) {
    this.title = title; this.value = value; this.done = done; this.viaVoice = false; this.group.visible = true; this.dirty = true;
  }
  /** Dictation result: fills the field for the user to confirm. */
  dictated(text: string) { this.value = text.trim(); this.viaVoice = true; this.dirty = true; }
  close() { this.group.visible = false; this.done = null; }
  private submit(input: InputTag) { const fn = this.done; const v = this.value; this.close(); fn?.(v, this.viaVoice ? 'voice' : input); }
  key() { const dz = this.dictating(); return `${this.title}|${this.value}|${this.shift}|${dz.on}|${dz.busy}`; }
  protected paint(d: Draw) {
    d.card(0, 0, d.W, d.H, 36);
    d.text(this.title, 34, 40, { size: 24, weight: 700, color: T.ink3 });
    d.iconButton('__close', d.W - 74, 10, 56, 'x');
    d.rr(30, 64, d.W - 60, 62, 18); d.c.fillStyle = '#fff'; d.c.fill(); d.c.lineWidth = 3; d.c.strokeStyle = T.aqua; d.c.stroke();
    d.text(this.value + '|', 50, 96, { size: 30, weight: 600, maxW: d.W - 100 });
    const kw = 70, kh = 54, gap = 8;
    ROWS.forEach((row, r) => {
      const rw = row.length * (kw + gap);
      const x0 = (d.W - rw - (r === 3 ? 2 * (kw + gap) : 0)) / 2 + (r === 3 ? kw + gap : 0);
      [...row].forEach((ch, i) => {
        const k = this.shift ? ch.toUpperCase() : ch;
        d.button(`key-${ch}`, x0 + i * (kw + gap), 140 + r * (kh + gap), kw, kh, k, { size: 26, radius: 14, click: () => { this.value += k; this.viaVoice = false; if (this.shift) this.shift = false; } });
      });
      if (r === 3) {
        d.button('key-shift', x0 - kw - gap, 140 + r * (kh + gap), kw, kh, '', { icon: 'up', on: this.shift, radius: 14, click: () => { this.shift = !this.shift; } });
        d.button('key-back', x0 + rw, 140 + r * (kh + gap), kw * 1.4, kh, '', { icon: 'back', radius: 14, click: () => { this.value = this.value.slice(0, -1); } });
      }
    });
    const by = 140 + 4 * (kh + gap);
    const dz = this.dictating();
    d.button('key-mic', 30, by, 220, kh + 6, dz.on ? 'Listening' : dz.busy ? '...' : 'Dictate', { tone: dz.on ? 'rose' : 'violet', icon: 'mic', size: 22, disabled: dz.busy, press: () => this.onDictate(true), release: () => this.onDictate(false) });
    d.button('key-space', 266, by, d.W - 266 - 250, kh + 6, 'space', { size: 22, click: () => { this.value += ' '; } });
    d.button('key-enter', d.W - 230, by, 200, kh + 6, 'Done', { tone: 'aqua', icon: 'check', size: 22, click: (e) => this.submit(e.input === 'poke' ? 'keyboard' : 'keyboard') });
  }
  dispose() { removeEventListener('keydown', this.onKey); super.dispose(); }
}
