/**
 * AI partner chat panel (SPEC-VR §9): the whole conversation, tool status pills, plans, proposal cards with
 * Accept / Reject / Preview, a push-to-talk mic button, a typed fallback (virtual keyboard or field dictation),
 * and a mute toggle for spoken replies. In pair sessions each message is labeled with who said it.
 */
import { useApp, type ChatMsg } from '../../store';
import { previewProposal } from '../../agent/controller';
import { Panel, type Draw } from './panel';
import { T } from './theme';
import { plain } from './common';
import { act } from '../actions';
import { vrPrefs, saveVrPrefs } from '../prefs';
import type { IconName } from './icons';

const TOOL_LABEL: Record<string, string> = {
  read_task: 'Reading the task', read_program: 'Reading your program', read_sim_state: 'Looking at the cell', read_last_run: 'Checking the last run',
  search_docs: 'Searching the docs', dry_run: 'Testing a program', propose_patch: 'Preparing a suggestion', show_blocks: 'Making an example',
  show_example: 'Finding an example', make_plan: 'Making a plan', preview_proposal: 'Previewing', point_at: 'Pointing',
};
export const toolLabel = (n: string) => TOOL_LABEL[n] ?? n.replace(/_/g, ' ');

export class ChatPanel extends Panel {
  /** Push-to-talk (set by the VR app): start on press, stop and send on release. */
  onTalk: (down: boolean) => void = () => undefined;
  onType: () => void = () => undefined;
  /** Mic state for the indicator and level meter. */
  mic: () => { on: boolean; level: number; busy: boolean } = () => ({ on: false, level: 0, busy: false });
  /** Pair sessions: who said a user message. */
  speakerOf: (msgId: string) => string | undefined = () => undefined;
  draft = '';
  private stick = true;
  /** The scroll value this panel last set itself, to tell a user scroll from following new messages. */
  private lastScroll: number | undefined;
  constructor() { super({ id: 'chat', title: 'AI partner', w: 0.72, h: 0.9 }); }

  private msgs(): ChatMsg[] { const s = useApp.getState(); return s.chats[s.taskId] ?? []; }
  key() {
    const m = this.msgs();
    const last = m[m.length - 1];
    const mic = this.mic();
    return [m.length, last?.id, last?.text.length, last?.tool?.status, last?.proposal?.status, m.filter((x) => x.proposal).map((x) => x.proposal!.status).join(','), useApp.getState().agentBusy, mic.on, Math.round(mic.level * 10), mic.busy, vrPrefs.muted, this.draft, useApp.getState().runState].join('|');
  }
  tick() { return this.mic().on; }

  protected paint(d: Draw) {
    d.card();
    const top = d.header('AI partner', () => {
      d.button('chat-mute', d.W - 230, 16, 190, 60, vrPrefs.muted ? 'Muted' : 'Voice on', { icon: vrPrefs.muted ? 'mute' : 'speaker', on: !vrPrefs.muted, size: 22, click: () => { vrPrefs.muted = !vrPrefs.muted; saveVrPrefs(); } });
    });
    const msgs = this.msgs();
    const x = 30, w = d.W - 60;
    const inputH = 150;
    // layout pass: heights
    const blocks = msgs.map((m) => this.layout(d, m, w));
    const total = blocks.reduce((a, b) => a + b.h + 16, 0) + (useApp.getState().agentBusy ? 60 : 0);
    const areaH = d.H - top - inputH - 20;
    // follow new messages unless the user scrolled away (thumbstick, or dragging the list with the ray / a pinch)
    if (this.scroll.chat !== this.lastScroll) this.stick = false;
    if (this.stick) this.scroll.chat = 1e9;
    const r = d.scrollArea('chat', x, top, w, areaH, total + 10, (t) => {
      let y = t;
      msgs.forEach((m, i) => { this.drawMsg(d, m, x, y, w, blocks[i]); y += blocks[i].h + 16; });
      if (useApp.getState().agentBusy && !msgs.some((m) => m.role === 'tool' && m.tool?.status === 'running')) d.chip(x, y + 6, 'Thinking...', T.violet, 22);
    });
    this.stick = r.cur >= r.max - 4;
    this.lastScroll = this.scroll.chat;
    // scrolled up: a button back to the newest message
    if (!this.stick) d.button('chat-latest', x + w / 2 - 110, top + areaH - 70, 220, 56, 'Latest', { icon: 'down', tone: 'aqua', size: 22, click: () => { this.stick = true; this.scroll.chat = 1e9; this.lastScroll = 1e9; } });
    if (!msgs.length) d.wrap('Ask me anything about the task, the robot or your program. Hold the mic button (or A / X on a controller) and talk.', x + 10, top + 30, w - 20, { size: 25, color: T.ink3 });
    // input row
    const iy = d.H - inputH;
    const mic = this.mic();
    d.button('chat-mic', x, iy, 260, 110, mic.on ? 'Listening' : mic.busy ? 'Transcribing' : 'Hold to talk', { tone: mic.on ? 'rose' : 'violet', icon: 'mic', size: 26, disabled: mic.busy,
      press: () => this.onTalk(true), release: () => this.onTalk(false) });
    if (mic.on) { d.rr(x + 20, iy + 96, 220 * Math.min(1, mic.level * 3), 8, 4); d.c.fillStyle = '#fff'; d.c.fill(); }
    d.button('chat-type', x + 276, iy, w - 276 - 130, 110, this.draft || 'Type a message', { align: 'left', icon: 'keyboard', size: 24, click: () => this.onType() });
    d.iconButton('chat-send', x + w - 116, iy + 2, 106, 'send', { tone: 'aqua', disabled: !this.draft.trim() || useApp.getState().agentBusy, click: (e) => { const t = this.draft.trim(); if (!t) return; this.draft = ''; act({ k: 'chat', text: t, via: 'text' }, e.input === 'voice' ? 'voice' : 'keyboard'); } });
  }

  private layout(d: Draw, m: ChatMsg, w: number): { h: number; lines: string[] } {
    if (m.role === 'tool') return { h: 44, lines: [] };
    if (m.role === 'proposal') { const lines = d.wrapLines(plain(m.proposal?.explanation ?? m.text), w - 60, 24); return { h: 150 + Math.min(6, lines.length) * 34, lines: lines.slice(0, 6) }; }
    if (m.role === 'plan') return { h: 90, lines: [] };
    if (m.role === 'visual') return { h: 70, lines: [] };
    const bw = m.role === 'user' ? w * 0.8 : w - 20;
    const lines = d.wrapLines(plain(m.text), bw - 40, 25).slice(0, 40);
    return { h: lines.length * 35 + 30 + (this.speakerOf(m.id) ? 30 : 0), lines };
  }
  private drawMsg(d: Draw, m: ChatMsg, x: number, y: number, w: number, b: { h: number; lines: string[] }) {
    const c = d.c;
    if (m.role === 'tool') {
      const t = m.tool!;
      d.chip(x + 6, y + 2, `${toolLabel(t.name)}${t.status === 'running' ? '...' : t.status === 'error' ? ' (problem)' : ''}`, t.status === 'error' ? T.rose : T.violet, 20);
      return;
    }
    if (m.role === 'visual') {
      const cap = m.visual?.caption ?? (m.visual?.kind === 'clip' ? 'Example animation (open on desktop)' : 'Example blocks (shown on desktop)');
      d.chip(x + 6, y + 8, cap.slice(0, 60), T.aqua, 22);
      return;
    }
    if (m.role === 'plan') {
      const plan = useApp.getState().plans[useApp.getState().taskId];
      d.rr(x, y, w, b.h, 22); c.fillStyle = 'rgba(47,184,74,0.10)'; c.fill();
      d.text(`Plan: ${plan?.title ?? m.text}`, x + 24, y + 30, { size: 25, weight: 700, color: T.leaf, maxW: w - 48 });
      if (plan) d.text(`${plan.steps.filter((s) => s.done).length} of ${plan.steps.length} steps done`, x + 24, y + 64, { size: 21, color: T.ink2 });
      return;
    }
    if (m.role === 'proposal' && m.proposal) {
      const p = m.proposal;
      d.rr(x, y, w, b.h, 24); c.fillStyle = 'rgba(139,92,246,0.08)'; c.fill(); c.lineWidth = 2; c.strokeStyle = 'rgba(139,92,246,0.4)'; c.stroke();
      d.icon('sparkle', x + 22, y + 18, 30, T.violet);
      d.text(p.status === 'pending' ? 'Suggested change' : p.status === 'accepted' ? 'Applied' : p.status === 'rejected' ? 'Rejected' : 'Applied (edited)', x + 64, y + 34, { size: 25, weight: 700, color: T.violet });
      if (p.dryRun) d.text(`Test run: ${p.dryRun.outcome}${p.dryRun.fault ? ` (${p.dryRun.fault})` : ''}`, x + 340, y + 34, { size: 20, color: T.ink3, maxW: w - 360 });
      b.lines.forEach((l, i) => d.text(l, x + 30, y + 76 + i * 34, { size: 24, color: T.ink }));
      if (p.status === 'pending') {
        const by = y + b.h - 72;
        const btn = (id: string, bx: number, bw: number, label: string, icon: IconName, tone: 'leaf' | 'ghost' | 'aqua', fn: (input: 'pointer' | 'poke') => void) =>
          d.button(`${id}-${m.id}`, bx, by, bw, 58, label, { tone, icon, size: 22, click: (e) => fn(e.input === 'poke' ? 'poke' : 'pointer') });
        btn('prop-accept', x + 24, 190, 'Accept', 'check', 'leaf', (i) => act({ k: 'decide', msgId: m.id, decision: 'accepted' }, i));
        btn('prop-reject', x + 226, 180, 'Reject', 'x', 'ghost', (i) => act({ k: 'decide', msgId: m.id, decision: 'rejected' }, i));
        if (p.kind === 'blocks') btn('prop-preview', x + 418, 200, 'Preview', 'eye', 'aqua', () => void previewProposal(p, 'user'));
      }
      return;
    }
    const user = m.role === 'user';
    const bw = user ? w * 0.8 : w - 20;
    const bx = user ? x + w - bw : x;
    d.rr(bx, y, bw, b.h, 26);
    if (user) { const g = c.createLinearGradient(0, y, 0, y + b.h); g.addColorStop(0, T.aquaHi); g.addColorStop(1, T.aqua); c.fillStyle = g; }
    else c.fillStyle = m.role === 'error' ? 'rgba(239,75,95,0.12)' : 'rgba(255,255,255,0.95)';
    c.fill();
    if (!user) { c.lineWidth = 2; c.strokeStyle = m.role === 'error' ? 'rgba(239,75,95,0.4)' : T.line; c.stroke(); }
    let ty = y + 15;
    const who = this.speakerOf(m.id);
    if (who) { d.text(who, bx + 20, ty + 12, { size: 20, weight: 700, color: user ? '#fff' : T.ink3 }); ty += 30; }
    b.lines.forEach((l, i) => d.text(l, bx + 20, ty + i * 35 + 17, { size: 25, color: user ? '#fff' : m.role === 'error' ? T.rose : T.ink }));
  }
  scrollBy(dy: number) { this.scroll.chat = (this.scroll.chat ?? 0) + dy; this.stick = false; }
}
