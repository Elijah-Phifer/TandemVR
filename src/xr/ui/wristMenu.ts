/**
 * Wrist menu on the non-dominant wrist (SPEC-VR §6, §10.1): Recenter, Panels on/off, push-to-talk indicator,
 * settings (dominant hand, height, snap-turn angle, seated mode), pair session (create / join with a room code,
 * role, swap), and Exit VR. Shown when the inside of the wrist turns toward the face, or pinned with B / Y.
 */
import { Panel, type Draw } from './panel';
import { T } from './theme';
import { vrPrefs, saveVrPrefs } from '../prefs';
import type { IconName } from './icons';

export interface WristActions {
  recenter(): void;
  togglePanels(): void;
  exit(): void;
  height(d: number): void;
  seated(): void;
  dominant(): void;
  /** Pairs. */
  pairInfo(): { code: string | null; role: string; partner: string | null; control: string | null; swapPending: string | null; me: string; canHost: boolean; waiting: boolean } | null;
  createPair(): void;
  joinPair(): void;
  leavePair(): void;
  swap(): void;
  takeOver(): void;
  mic(): { on: boolean; level: number };
  /** Demo only: start the guided tour (null when not offered). */
  tour(): (() => void) | null;
}

export class WristMenu extends Panel {
  pinned = false;
  private page: 'main' | 'settings' | 'pair' = 'main';
  constructor(private a: WristActions) { super({ id: 'wrist', title: 'Menu', w: 0.24, h: 0.33, ppm: 2400, movable: false }); }
  key() { const p = this.a.pairInfo(); const m = this.a.mic(); return `${this.page}|${JSON.stringify(vrPrefs)}|${JSON.stringify(p)}|${m.on}|${this.pinned}`; }
  tick() { return this.a.mic().on; }
  protected paint(d: Draw) {
    d.card(0, 0, d.W, d.H, 40);
    const m = this.a.mic();
    const title = this.page === 'main' ? 'Tandem VR' : this.page === 'settings' ? 'Settings' : 'Pair session';
    if (this.page !== 'main') d.iconButton('wr-back', 20, 18, 64, 'back', { click: () => { this.page = 'main'; } });
    d.text(title, this.page === 'main' ? 30 : 100, 52, { size: 32, weight: 750 });
    if (m.on) { d.chip(d.W - 200, 26, 'Listening', T.rose, 24); d.rr(d.W - 190, 70, 160 * Math.min(1, m.level * 3), 6, 3); d.c.fillStyle = T.rose; d.c.fill(); }
    const pad = 24, bw = d.W - pad * 2, bh = 76;
    let y = 100;
    const b = (id: string, label: string, icon: IconName, fn: () => void, o: { on?: boolean; tone?: 'rose' | 'aqua' | 'leaf' | 'ghost'; disabled?: boolean } = {}) => {
      d.button(id, pad, y, bw, bh, label, { icon, align: 'left', size: 26, radius: 22, on: o.on, tone: o.tone, disabled: o.disabled, click: fn });
      y += bh + 12;
    };
    if (this.page === 'main') {
      b('wr-recenter', 'Recenter', 'recenter', () => this.a.recenter());
      b('wr-panels', vrPrefs.panelsOn ? 'Hide panels' : 'Show panels', 'blocks', () => this.a.togglePanels());
      const tour = this.a.tour();
      if (tour) b('wr-tour', 'Guided tour', 'info', tour, { tone: 'aqua' });
      b('wr-pair', 'Pair session', 'users', () => { this.page = 'pair'; });
      b('wr-settings', 'Settings', 'gear', () => { this.page = 'settings'; });
      b('wr-pin', this.pinned ? 'Unpin menu' : 'Pin menu open', 'pin', () => { this.pinned = !this.pinned; }, { on: this.pinned });
      b('wr-exit', 'Exit VR', 'exit', () => this.a.exit(), { tone: 'rose' });
    } else if (this.page === 'settings') {
      b('wr-hand', `Dominant hand: ${vrPrefs.dominant}`, 'hand', () => this.a.dominant());
      b('wr-seated', vrPrefs.seated ? 'Seated mode: on' : 'Seated mode: off', 'chair', () => this.a.seated(), { on: vrPrefs.seated });
      b('wr-snap', `Snap turn: ${vrPrefs.snapDeg} deg`, 'swap', () => { vrPrefs.snapDeg = vrPrefs.snapDeg === 30 ? 45 : vrPrefs.snapDeg === 45 ? 15 : 30; saveVrPrefs(); });
      d.text(`Height ${vrPrefs.heightAdj >= 0 ? '+' : ''}${Math.round(vrPrefs.heightAdj * 100)} cm`, pad, y + 38, { size: 26, weight: 650 });
      d.iconButton('wr-lower', d.W - pad - 170, y, 76, 'minus', { click: () => this.a.height(-0.05) });
      d.iconButton('wr-raise', d.W - pad - 76, y, 76, 'plus', { click: () => this.a.height(0.05) });
    } else {
      const p = this.a.pairInfo();
      if (!p) {
        b('wr-create', 'Create a session', 'users', () => this.a.createPair(), { tone: 'aqua' });
        b('wr-join', 'Join with a room code', 'keyboard', () => this.a.joinPair());
        d.wrap('Two people in the same room share one robot. The host gets a room code to read out.', pad, y, bw, { size: 22, color: T.ink3 });
      } else {
        if (p.code) { d.text('Room code', pad, y + 20, { size: 22, color: T.ink3 }); d.text(p.code, pad, y + 66, { size: 54, weight: 800, color: T.aquaDeep }); y += 100; }
        d.text(p.partner ? `With ${p.partner}` : 'Waiting for your partner', pad, y + 22, { size: 25, weight: 650 }); y += 50;
        if (p.control) { d.text(`You are the ${p.role}`, pad, y + 22, { size: 25, weight: 650, color: T.violet }); y += 54; }
        if (p.control === 'driverNavigator') b('wr-swap', p.swapPending ? (p.swapPending === p.me ? 'Waiting for partner to confirm' : 'Confirm role swap') : 'Swap roles', 'swap', () => this.a.swap(), { tone: p.swapPending && p.swapPending !== p.me ? 'leaf' : 'ghost' });
        if (p.waiting && p.canHost) b('wr-takeover', 'Take over as host', 'go', () => this.a.takeOver(), { tone: 'aqua' });
        if (!p.code || p.control === null) b('wr-leave', 'Leave session', 'exit', () => this.a.leavePair());
      }
    }
  }
}

/** Toasts (store.toasts) on a small panel that floats low in view. */
import { useApp } from '../../store';
export class ToastPanel extends Panel {
  constructor() { super({ id: 'toasts', w: 0.5, h: 0.2, movable: false }); }
  key() { return useApp.getState().toasts.map((t) => t.id).join(','); }
  protected paint(d: Draw) {
    const ts = useApp.getState().toasts.slice(-2);
    ts.forEach((t, i) => {
      const y = i * 105;
      d.rr(10, y + 6, d.W - 20, 92, 46);
      d.c.fillStyle = 'rgba(255,255,255,0.96)'; d.c.fill();
      d.c.lineWidth = 4; d.c.strokeStyle = t.tone === 'bad' ? T.rose : t.tone === 'good' ? T.leaf : T.aqua; d.c.stroke();
      d.wrap(t.text, 40, y + 20, d.W - 80, { size: 25, weight: 600, maxLines: 2, lh: 32 });
    });
  }
}
