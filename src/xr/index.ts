/**
 * TandemVR entry (SPEC-VR §4, §5): starts an immersive-vr session on the desktop viewport's renderer and scene, adds
 * the room, rig, input, panels, hand guide, avatar, voice, tour and pair session, and removes them all on exit, so
 * the desktop UI shows the same task, program and chat afterwards. `host.frame` keeps being called by Scene3D's
 * animation loop (now driven by the XR session), so runs advance exactly as on desktop.
 */
import * as THREE from 'three';
import { host } from '../simHost';
import { toast, useApp } from '../store';
import { TASKS } from '../content';
import { logEvent } from '../study/logger';
import { agentMode, agentFeatures } from '../agent/controller';
import { activeScene, pairContext, setPresenting, setVrExtraTools, withInput } from './hooks';
import { Rig } from './rig';
import { Room } from './room';
import { Pointer } from './input';
import { Panel, type PointerLike } from './ui/panel';
import { TaskPanel, FaultCard } from './ui/taskPanel';
import { PendantPanel } from './ui/pendantPanel';
import { BlocksPanel } from './ui/blocksPanel';
import { CodePanel } from './ui/codePanel';
import { ChatPanel, toolLabel } from './ui/chatPanel';
import { Keyboard } from './ui/keyboard';
import { WristMenu, ToastPanel } from './ui/wristMenu';
import { HandGuide } from './handGuide';
import { Avatar } from './avatar';
import { makePointTool } from './avatar/pointTool';
import { PushToTalk, Speaker, voiceAvailable } from './voice';
import { VrTour } from './tour';
import { TourVoice } from './tour/voice';
import { TourSignifier, type TourTarget } from './tour/signifier';
import { preflight, micStream, micWasRefused, releaseMic, setMicLive } from './permissions';
import { PairSession } from './multiuser/session';
import { act } from './actions';
import { vrPrefs, saveVrPrefs } from './prefs';
import { vrDemoTasks, vrTaskOk } from './ui/common';

type XRNav = Navigator & { xr?: XRSystem };
let app: VrApp | null = null;
export const vrApp = () => app;

/** Start VR (from a user gesture). */
let starting = false;
export async function startXR(): Promise<void> {
  if (app || starting) return; // one session at a time, even with a double press
  const s3 = activeScene();
  const xr = (navigator as XRNav).xr;
  if (!s3 || !host.sim) { toast('Open a task first, then enter VR.', 'bad'); return; }
  starting = true;
  try {
    // ask for everything the session needs now, on the 2D page: a prompt inside VR would throw the user out
    const pf = await preflight();
    if (!xr || !(await xr.isSessionSupported('immersive-vr').catch(() => false))) { toast('This browser cannot show VR. Open Tandem in the Meta Quest browser.', 'bad'); return; }
    if (pf.needsClick) { (await import('./card')).showReadyCard(pf.mic); return; }
    if (pf.mic === 'refused') toast('Microphone not allowed: voice is off in VR. You can type with the keyboard instead.');
    const session = await xr.requestSession('immersive-vr', { requiredFeatures: ['local-floor'], optionalFeatures: ['hand-tracking', 'layers'] });
    app = new VrApp(s3 as unknown as Scene3DLike);
    await app.begin(session);
  } finally { starting = false; }
}
export function exitXR() { void app?.session?.end(); }

interface Scene3DLike { renderer: THREE.WebGLRenderer; scene: THREE.Scene; xrCamera: THREE.Camera | null; xrFrameHooks: Set<(dt: number) => void>; selectedArm: string | null }
const STAGE_UP = new THREE.Vector3(0, 1, 0);

class VrApp {
  session: XRSession | null = null;
  readonly rig: Rig;
  room!: Room;
  pointers: Pointer[] = [];
  panels: Panel[] = [];
  task = new TaskPanel();
  fault = new FaultCard();
  pendant = new PendantPanel();
  blocks = new BlocksPanel();
  code = new CodePanel();
  chat = new ChatPanel();
  keyboard = new Keyboard();
  wrist: WristMenu;
  toasts = new ToastPanel();
  guide: HandGuide;
  avatar: Avatar | null = null;
  ptt = Object.assign(new PushToTalk(), { source: micStream, setLive: setMicLive });
  speaker = new Speaker();
  /** This viewer's VR settings (also for tests). */
  readonly prefs = vrPrefs;
  tour = new VrTour();
  private tourVoice = new TourVoice();
  private signifier: TourSignifier;
  private guideLevel = 0;
  pair: PairSession | null = null;
  private stopSpeaker: (() => void) | null = null;
  private ray = new THREE.Raycaster();
  private hover = new Map<string, Panel>();
  private poking = new Map<string, Panel>();
  private moving: { ptr: Pointer; panel: Panel; dist: number } | null = null;
  private teleportAim: { ptr: Pointer; point: THREE.Vector3 | null; since: number } | null = null;
  private teleportMarker: THREE.Mesh;
  private tooltip: THREE.Sprite;
  private tooltipText = '';
  private snapLatch = new Map<string, boolean>();
  private talkVia: 'chat' | 'field' | null = null;
  private moodUntil = 0;
  private mood: 'happy' | 'concerned' | null = null;
  private unsub: (() => void)[] = [];
  private presenceT = 0;
  private presenceObjs = new Map<string, THREE.Group>();
  private lastSpeaker: 'me' | 'partner' = 'me';
  private frameError = '';
  /** One bad frame must not stop the session: log each distinct error once and keep rendering. */
  private frameHook = (dt: number) => {
    try { this.frame(dt); }
    catch (e) { const m = String((e as Error)?.stack ?? e); if (m !== this.frameError) { this.frameError = m; console.error('[TandemVR] frame error', e); } }
  };

  constructor(private s3: Scene3DLike) {
    this.rig = new Rig(s3.scene);
    this.guide = new HandGuide(s3.scene);
    // the tour talks you through each step and shows where to look
    this.signifier = new TourSignifier(s3.scene, this.rig.camera);
    this.tour.onStep = (id, next) => { void this.tourVoice.say(id); if (next) this.tourVoice.prefetch(next); };
    this.tour.onEnd = () => this.tourVoice.stop();
    this.wrist = new WristMenu({
      recenter: () => { this.rig.recenter(); withInput('pointer', () => logEvent('vr_recenter', {})); },
      togglePanels: () => { vrPrefs.panelsOn = !vrPrefs.panelsOn; saveVrPrefs(); this.applyPanelVisibility(); },
      exit: () => exitXR(),
      tour: () => {
        const s = useApp.getState();
        if (s.mode !== 'demo' || s.tour || this.tour.active || this.pair) return null;
        return () => { useApp.getState().set({ tour: { step: 0, required: false, vr: true } }); this.tour.start(this.tourCtx()); this.wrist.pinned = false; };
      },
      height: (d) => { this.rig.adjustHeight(d); vrPrefs.heightAdj = this.rig.heightAdj; saveVrPrefs(); },
      seated: () => { vrPrefs.seated = !vrPrefs.seated; saveVrPrefs(); this.rig.setSeated(vrPrefs.seated); },
      dominant: () => { vrPrefs.dominant = vrPrefs.dominant === 'right' ? 'left' : 'right'; saveVrPrefs(); },
      pairInfo: () => (this.pair ? this.pair.view() : null),
      createPair: () => void this.startPair(null),
      joinPair: () => this.keyboard.open('Room code', '', (v) => void this.startPair(v.trim().toUpperCase())),
      leavePair: () => { this.pair?.stop(); this.pair = null; },
      swap: () => act({ k: 'swap' }, 'pointer'),
      takeOver: () => this.pair?.takeOverAsHost(),
      mic: () => ({ on: this.ptt.on, level: this.ptt.level }),
    });
    this.teleportMarker = new THREE.Mesh(new THREE.RingGeometry(0.18, 0.24, 40), new THREE.MeshBasicMaterial({ color: '#1a8cff', transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthTest: false }));
    this.teleportMarker.rotation.x = -Math.PI / 2;
    this.teleportMarker.visible = false;
    this.rig.stage.add(this.teleportMarker);
    this.tooltip = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthTest: false, toneMapped: false }));
    this.tooltip.renderOrder = 40;
    this.tooltip.visible = false;
    s3.scene.add(this.tooltip);
  }

  async begin(session: XRSession) {
    this.session = session;
    const r = this.s3.renderer;
    r.xr.setReferenceSpaceType('local-floor');
    r.xr.setFramebufferScaleFactor(1.0);
    this.rig.placeFor(host.sim);
    this.room = new Room(this.s3.scene, r, this.rig.focus);
    this.rig.setSeated(vrPrefs.seated);
    this.rig.heightAdj = vrPrefs.heightAdj; this.rig.adjustHeight(0);
    for (let i = 0; i < 2; i++) { const p = new Pointer(i, r, this.rig.dolly); this.pointers.push(p); this.s3.scene.add(p.cursor); }
    this.buildPanels();
    this.buildAgent();
    this.s3.xrCamera = this.rig.camera;
    this.s3.xrFrameHooks.add(this.frameHook);
    await r.xr.setSession(session);
    setPresenting(true);
    session.addEventListener('end', () => this.end());
    session.addEventListener('visibilitychange', () => { if (session.visibilityState === 'hidden') this.releaseAll(); });
    logEvent('vr_enter', { taskId: useApp.getState().taskId, device: navigator.userAgent.match(/Quest[^;)]*/)?.[0] ?? 'unknown', hands: false });
    // demo: code-editor and multi-arm tasks are not available in VR (SPEC-VR §8.3)
    const st = useApp.getState();
    if (st.mode === 'demo' && !vrTaskOk(st.taskId)) this.pickTask(vrDemoTasks()[0]);
    // study: the VR tour; pair conditions join their partner
    const vr = st.study?.vr;
    // a desktop demo tour carries on in VR, from the start (its steps point at desktop buttons)
    if (st.tour && !st.tour.vr && st.mode === 'demo') st.set({ tour: { ...st.tour, step: 0, vr: true } });
    if (useApp.getState().tour?.vr) this.tour.start(this.tourCtx());
    if (vr?.multiUser && st.study && !this.pair) void this.startPair(null, true);
    this.applyPanelVisibility();
  }

  private voiceOn() { const s = useApp.getState(); return agentMode() !== 'off' && (s.mode === 'demo' || !!s.study?.vr?.voice) && voiceAvailable(); }
  private avatarOn() { const s = useApp.getState(); return agentMode() !== 'off' && (s.mode === 'demo' || !!s.study?.vr?.avatar); }

  private buildPanels() {
    const stage = this.rig.stage;
    const place = (p: Panel, x: number, y: number, z: number, yaw?: number) => {
      const saved = vrPrefs.panels[p.id];
      const [px, py, pz, pyaw] = saved ?? [x, y, z, yaw ?? Math.atan2(-x, -z)];
      p.group.position.set(px, py, pz);
      p.group.rotation.set(0, pyaw, 0);
    };
    // default layout (SPEC-VR §6), stage coordinates: viewer at the origin, -Z toward the robot
    place(this.task, -1.05, 1.42, -0.68);
    place(this.fault, -1.05, 2.0, -0.68);
    const a = (52 * Math.PI) / 180, R = 1.35;
    place(this.blocks, Math.sin(a) * R, 1.32, -Math.cos(a) * R);
    const b = (96 * Math.PI) / 180;
    place(this.code, Math.sin(b) * 1.2, 1.4, -Math.cos(b) * 1.2);
    this.code.group.visible = false;
    this.keyboard.group.position.set(0, 1.0, -0.55);
    this.keyboard.group.rotation.set(-0.5, 0, 0);
    this.tour.panel.group.position.set(0, 2.05, -1.25);
    this.tour.panel.group.rotation.set(0.25, 0, 0);
    // avatar + chat across the table
    const st = this.rig.toStage(this.rig.focus);
    const far = new THREE.Vector3(st.x, 0, st.z).multiplyScalar(1).add(new THREE.Vector3(0, 0, -0.9));
    const avatarStage = new THREE.Vector3(far.x + 0.55, 0, far.z);
    const chatStage = new THREE.Vector3(far.x - 0.45, 1.45, far.z + 0.15);
    const dist = Math.hypot(chatStage.x, chatStage.z);
    place(this.chat, chatStage.x, chatStage.y, chatStage.z);
    this.chat.group.scale.setScalar(Math.max(1, dist / 1.4)); // same apparent size as nearer panels
    this.avatarPos = this.rig.toWorld(avatarStage);
    this.panels = [this.task, this.fault, this.pendant, this.blocks, this.code, this.chat, this.keyboard, this.wrist, this.toasts, this.tour.panel];
    for (const p of this.panels) stage.add(p.group);
    this.tour.panel.group.visible = false;
    // wiring
    this.task.onPickTask = (id) => this.pickTask(id);
    this.fault.onHighlight = () => { const f = useApp.getState().fault; if (f?.blockId) { this.blocks.focusBlock(f.blockId); this.blocks.group.visible = true; } };
    this.fault.onAsk = agentMode() !== 'off' ? () => this.askAboutFault() : null;
    this.pendant.onOpenBlocks = () => { this.blocks.group.visible = true; vrPrefs.panelsOn = true; };
    this.pendant.onRename = (n) => this.keyboard.open(`Rename ${n}`, n, (v, input) => { if (v && v !== n) act({ k: 'renameTarget', from: n, to: v }, input); });
    this.pendant.onPlacementChange = () => { this.rig.setSeated(vrPrefs.seated); };
    this.blocks.onText = (title, value, done) => this.keyboard.open(title, value, (v) => done(v));
    this.blocks.onToggleCode = () => { this.code.group.visible = !this.code.group.visible; };
    this.keyboard.onDictate = (down) => this.talk(down, 'field');
    this.keyboard.dictating = () => ({ on: this.ptt.on && this.talkVia === 'field', busy: this.ptt.busy });
    this.chat.onTalk = (down) => this.talk(down, 'chat');
    this.chat.onType = () => this.keyboard.open('Message to your AI partner', this.chat.draft, (v, input) => { const t = v.trim(); this.chat.draft = ''; if (t) act({ k: 'chat', text: t, via: input === 'voice' ? 'voice' : 'text' }, input === 'voice' ? 'voice' : 'keyboard'); });
    this.chat.mic = () => ({ on: this.ptt.on && this.talkVia === 'chat', level: this.ptt.level, busy: this.ptt.busy });
    this.chat.speakerOf = (id) => this.pair?.labels.get(id);
  }
  private avatarPos = new THREE.Vector3();

  private buildAgent() {
    const on = agentMode() !== 'off';
    if (!on) { this.chat.group.visible = false; return; }
    if (this.avatarOn()) {
      this.avatar = new Avatar();
      this.avatar.place(this.avatarPos.clone().setZ(-0.75), this.rig.headWorld());
      this.s3.scene.add(this.avatar.group);
    }
    if (this.voiceOn()) {
      this.speaker.muted = () => vrPrefs.muted;
      this.stopSpeaker = this.speaker.watch();
    }
    const s = useApp.getState();
    const point = s.mode === 'demo' || !!s.study?.vr?.point || !!(agentFeatures() as { point?: boolean }).point;
    if (point && this.avatar) setVrExtraTools(() => [makePointTool((p) => this.avatar?.pointAt(p))]);
    // mood: happy on a passing grade, concerned on a fault
    this.unsub.push(useApp.subscribe((st, p) => {
      if (st.passed[st.taskId] && !p.passed[st.taskId]) { this.mood = 'happy'; this.moodUntil = performance.now() + 3000; }
      if (st.fault && st.fault !== p.fault) { this.mood = 'concerned'; this.moodUntil = performance.now() + 3000; }
    }));
  }

  private pickTask(id: string | undefined) {
    if (!id || !TASKS[id]) return;
    if (useApp.getState().runState !== 'idle') host.stop();
    host.loadTask(id);
    logEvent('task_start', { taskId: id, via: 'vr' });
  }
  private askAboutFault() {
    const f = useApp.getState().fault;
    if (!f) return;
    act({ k: 'chat', text: `My program stopped with ${f.code}: ${f.message}${f.line ? ` (line ${f.line})` : ''}. What went wrong?`, via: 'text' }, 'pointer');
    this.lastSpeaker = 'me';
  }

  // ---------------------------------------------------------------- push-to-talk
  private async talk(down: boolean, via: 'chat' | 'field') {
    if (down) {
      if (via === 'chat' && agentMode() === 'off') return;
      if (via === 'chat' && !this.voiceOn()) { toast('Voice is off for this session: type with the keyboard instead.'); return; }
      this.talkVia = via;
      this.speaker.stop(); // talking over the partner interrupts it
      try { await this.ptt.start(); } catch {
        // never prompt inside VR: say how to fix it instead
        toast(micWasRefused() ? 'The microphone was not allowed. Leave VR, allow it for this site, then enter VR again.' : 'The microphone is not available. Leave VR and enter again to turn voice on.', 'bad');
        this.talkVia = null;
      }
      return;
    }
    if (!this.ptt.on) return;
    const target = this.talkVia;
    this.talkVia = null;
    try {
      const text = await this.ptt.stop();
      if (!text) return;
      if (target === 'field') { if (this.keyboard.group.visible) this.keyboard.dictated(text); return; } // dictation never goes to the AI
      this.lastSpeaker = 'me';
      act({ k: 'chat', text, via: 'voice' }, 'voice');
      this.tour.voiceAsked();
    } catch (e) { toast((e as Error).message, 'bad'); }
  }

  // ---------------------------------------------------------------- pairs
  private async startPair(code: string | null, study = false) {
    if (this.pair) return;
    const st = useApp.getState();
    const mu = st.study?.vr?.multiUser;
    const ctx = study ? pairContext() : null;
    const me = ctx?.participantId ?? st.study?.code ?? `guest-${crypto.randomUUID().slice(0, 6)}`;
    const name = study ? (me.endsWith('-A') ? 'Participant A' : me.endsWith('-B') ? 'Participant B' : 'Participant') : code ? 'Guest' : 'Host';
    const pairId = study ? ctx?.pairId ?? st.study?.sessionId : undefined;
    const p = new PairSession(me, name, mu?.control ?? 'shared', mu?.autoSwapMinutes, pairId);
    p.onChange = () => { this.wrist.dirty = true; this.blocks.dirty = true; };
    this.pair = p;
    try { await p.start(code); }
    catch (e) { toast((e as Error).message, 'bad'); this.pair = null; return; }
    this.guide.allowed = () => p.canDrive();
    this.blocks.lockOf = (id) => p.lockOf(`block:${id}`);
    this.blocks.setEditLock = (() => { let held: string | null = null; return (id: string | null) => { if (held) act({ k: 'lock', resource: `block:${held}`, on: false }, 'pointer'); held = id; if (id) act({ k: 'lock', resource: `block:${id}`, on: true }, 'pointer'); }; })();
    this.blocks.marks = () => Object.fromEntries(Object.entries(p.marks).filter(([, m]) => m?.kind === 'block').map(([who, m]) => [(m as { id: string }).id, p.colorOf(who)]));
  }

  // ---------------------------------------------------------------- per frame
  private frame(dt: number) {
    const s3 = this.s3;
    this.rig.tick(dt);
    this.rig.stage.updateMatrixWorld(true);
    const head = this.rig.headWorld();
    for (const p of this.pointers) p.update();
    const dom = this.pointers.find((p) => p.hand === vrPrefs.dominant && p.connected) ?? this.pointers.find((p) => p.connected);
    const off = this.pointers.find((p) => p !== dom && p.connected) ?? null;
    s3.selectedArm = host.arm();

    // handheld pendant + wrist menu ride on the non-dominant hand
    this.placeHandheld(off, head, dt);
    // hand guide first: a pointer holding the tool doesn't drive panels
    const busy = this.guide.update(dt, this.pointers);
    // push-to-talk on A / X, wrist menu pin on B / Y
    for (const p of this.pointers) {
      if (p.a.down) void this.talk(true, 'chat');
      if (p.a.up) void this.talk(false, 'chat');
      if (p.b.down) { this.wrist.pinned = !this.wrist.pinned; this.wrist.dirty = true; }
    }
    this.ptt.sample();
    // panels: poke, then rays
    for (const p of this.pointers) {
      if (!p.connected || busy.has(p)) { this.leavePanels(p); p.cursor.visible = false; p.rayHidden = busy.has(p); continue; }
      p.rayHidden = false;
      if (this.pokePanels(p, off)) { p.cursor.visible = false; continue; }
      this.rayPanels(p, p === dom);
    }
    // panels redraw only when their state changes
    this.toasts.group.visible = useApp.getState().toasts.length > 0;
    if (this.toasts.group.visible) this.followHead(this.toasts.group, head, 1.1, -0.38, dt);
    this.fault.group.visible = !!useApp.getState().fault && vrPrefs.panelsOn;
    for (const pnl of this.panels) pnl.update(dt);
    this.tour.update({ grabbing: this.guide.active, agentOn: agentMode() !== 'off', voiceOn: this.voiceOn() });
    this.tour.panel.group.visible = this.tour.active;
    const spec = this.tour.target();
    this.signifier.update(dt, spec ? this.tourTarget(spec, off) : null);
    this.guideLevel = this.tourVoice.sample();
    this.updateAvatar(dt, head);
    this.updatePresence(dt, head);
  }

  /**
   * Bare hands (SPEC-VR §6, comfort): turn the palm toward your face to bring up the pendant above it, or hold the
   * back of the hand up to see the menu on it, so nobody has to keep the wrist twisted. Hysteresis and a short
   * dwell stop it flickering. With controllers the pendant stays on the off hand and the menu shows on the wrist.
   */
  private handShow: 'none' | 'pendant' | 'menu' = 'none';
  private handShowT = 0;
  private handMode(off: Pointer, head: THREE.Vector3, dt: number): 'none' | 'pendant' | 'menu' {
    const f = off.palmToward(head);
    const d = off.palmPos.distanceTo(head);
    const raised = d < 0.75 && off.palmPos.z > head.z - 0.75;
    let want: 'none' | 'pendant' | 'menu' = 'none';
    if (this.handShow === 'pendant' ? f > 0.3 : f > 0.55) want = 'pendant';
    else if (raised && (this.handShow === 'menu' ? f < -0.3 : f < -0.55)) want = 'menu';
    if (want === this.handShow) { this.handShowT = 0; return this.handShow; }
    this.handShowT += dt;
    if (this.handShowT > (want === 'none' ? 0.25 : 0.15)) { this.handShow = want; this.handShowT = 0; }
    return this.handShow;
  }
  /** Pose a panel at `pos` (world) facing the head, with its top toward `up` (world), in stage coordinates. */
  private poseFacing(g: THREE.Object3D, pos: THREE.Vector3, head: THREE.Vector3, up: THREE.Vector3) {
    const z = head.clone().sub(pos).normalize();
    const y = up.clone().addScaledVector(z, -up.dot(z));
    if (y.lengthSq() < 1e-4) y.set(0, 0, 1).addScaledVector(z, -z.z);
    y.normalize();
    const x = new THREE.Vector3().crossVectors(y, z);
    const m = new THREE.Matrix4().makeBasis(x, y, z).setPosition(pos);
    new THREE.Matrix4().copy(this.rig.stage.matrixWorld).invert().multiply(m).decompose(g.position, g.quaternion, g.scale);
  }
  private placeHandheld(off: Pointer | null, head: THREE.Vector3, dt = 1 / 72) {
    const pendant = this.pendant.group;
    const w = this.wrist.group;
    const hands = off?.kind === 'hand';
    const mode = hands ? this.handMode(off!, head, dt) : 'none';
    if (vrPrefs.pendantOnTable || !off) {
      if (!vrPrefs.pendantOnTable && !off) { pendant.visible = false; }
      else {
        pendant.visible = vrPrefs.panelsOn;
        const saved = vrPrefs.panels.pendantTable;
        if (saved) { pendant.position.set(saved[0], saved[1], saved[2]); pendant.rotation.set(-1.0, saved[3], 0); }
        else { pendant.position.set(-0.35, 0.95, -0.55); pendant.rotation.set(-1.0, 0.35, 0); }
      }
    } else if (hands) {
      // palm up toward the face: the pendant floats just above the palm, its top toward the fingers
      pendant.visible = vrPrefs.panelsOn && mode === 'pendant';
      if (pendant.visible) this.poseFacing(pendant, off!.palmPos.clone().addScaledVector(off!.palmNormal, 0.06).addScaledVector(off!.handFwd, 0.1), head, off!.handFwd);
    } else {
      pendant.visible = vrPrefs.panelsOn;
      // tablet held in the controller: a little above and in front of the grip, tilted toward the face
      const m = off.gripMatrix.clone().multiply(new THREE.Matrix4().compose(
        new THREE.Vector3(off.hand === 'left' ? 0.03 : -0.03, 0.07, -0.13),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.75, 0, 0)), new THREE.Vector3(1, 1, 1)));
      new THREE.Matrix4().copy(this.rig.stage.matrixWorld).invert().multiply(m).decompose(pendant.position, pendant.quaternion, pendant.scale);
    }
    // the menu: pinned in front of the user, on the back of a bare hand, or on the inside of the controller wrist
    if (this.wrist.pinned) { w.visible = true; this.followHead(w, head, 0.6, -0.15, 1, true); }
    else if (hands && mode === 'menu') {
      w.visible = true;
      this.poseFacing(w, off!.palmPos.clone().addScaledVector(off!.palmNormal, -0.07), head, off!.handFwd);
    } else if (!hands && off && off.wristFacing(head)) {
      w.visible = true;
      const pos = off.gripPos.clone().add(new THREE.Vector3().subVectors(head, off.gripPos).normalize().multiplyScalar(0.06)).add(new THREE.Vector3(0, 0, 0.12));
      this.poseFacing(w, pos, head, new THREE.Vector3(0, 0, 1));
    } else w.visible = false;
  }
  /** Keep a group in front of the head, lagging a little (toasts, pinned menu). */
  private followHead(g: THREE.Object3D, head: THREE.Vector3, dist: number, drop: number, dt: number, snap = false) {
    const cam = this.rig.camera;
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.getWorldQuaternion(new THREE.Quaternion()));
    const want = head.clone().add(fwd.multiplyScalar(dist)).add(new THREE.Vector3(0, 0, drop));
    const local = this.rig.toStage(want);
    if (snap) g.position.copy(local); else g.position.lerp(local, Math.min(1, dt * 3));
    const hl = this.rig.toStage(head);
    const dir = hl.clone().sub(g.position);
    g.rotation.set(0, Math.atan2(dir.x, dir.z), 0);
  }

  private panelMeshes() { return this.panels.filter((p) => p.group.visible && isVisible(p.group)).map((p) => p.mesh); }
  private leavePanels(p: Pointer) {
    const h = this.hover.get(p.id);
    if (h) { h.pointerLeave(p.id, p); this.hover.delete(p.id); }
    const k = this.poking.get(p.id);
    if (k) { k.pointerLeave(`${p.id}:poke`, pokePtr(p)); this.poking.delete(p.id); }
  }
  /** Finger / controller-tip pokes: press when the tip crosses the panel surface. */
  private pokePanels(p: Pointer, off: Pointer | null): boolean {
    if (!p.tip) return false;
    const pid = `${p.id}:poke`;
    const pp = pokePtr(p);
    const cur = this.poking.get(p.id);
    let best: { panel: Panel; depth: number; x: number; y: number } | null = null;
    for (const panel of this.panels) {
      if (!panel.group.visible || !isVisible(panel.group)) continue;
      if (panel === this.pendant && p === off) continue; // the holding hand can't press its own pendant
      const n = new THREE.Vector3(0, 0, 1).transformDirection(panel.mesh.matrixWorld);
      this.ray.set(p.tip.clone().addScaledVector(n, 0.05), n.clone().negate());
      this.ray.far = 0.09;
      const hit = this.ray.intersectObject(panel.mesh, false)[0];
      if (!hit?.uv) continue;
      const depth = hit.distance - 0.05;
      if (!best || depth < best.depth) { const [x, y] = panel.uvToPx(hit.uv); best = { panel, depth, x, y }; }
    }
    if (cur) {
      if (!best || best.panel !== cur || best.depth > 0.022) { cur.pointerUp(pid, best?.x ?? 0, best?.y ?? 0, pp); this.poking.delete(p.id); return !!best && best.depth < 0.04; }
      cur.pointerMove(pid, best.x, best.y, pp);
      return true;
    }
    if (best && best.depth < 0.008 && best.depth > -0.03) {
      if (best.panel.pointerDown(pid, best.x, best.y, pp)) { this.poking.set(p.id, best.panel); this.hitSpecial(best.panel, p, pid, best.x, best.y); return true; }
    }
    // hovering just above a panel: hide the ray so pokes are easy to aim
    return !!best && best.depth < 0.04 && p.kind === 'hand';
  }
  private rayPanels(p: Pointer, dominant: boolean) {
    this.ray.set(p.origin, p.dir);
    this.ray.camera = this.rig.camera; // sprites (labels, captions) need it to be raycast
    this.ray.far = 8;
    // a panel being moved follows the ray
    if (this.moving?.ptr === p) {
      const mv = this.moving;
      const pos = this.rig.toStage(p.origin.clone().addScaledVector(p.dir, mv.dist));
      const head = this.rig.headStage();
      mv.panel.group.position.copy(pos);
      mv.panel.group.rotation.set(0, Math.atan2(head.x - pos.x, head.z - pos.z), 0);
      if (!p.select.pressed && !p.squeeze.pressed) {
        mv.panel.moving = false; mv.panel.dirty = true;
        vrPrefs.panels[mv.panel.id] = [pos.x, pos.y, pos.z, mv.panel.group.rotation.y];
        saveVrPrefs();
        this.moving = null;
      }
      p.hitDist = mv.dist;
      return;
    }
    const hits = this.ray.intersectObjects(this.panelMeshes(), false);
    const hit = hits.find((h) => h.uv);
    const prev = this.hover.get(p.id);
    if (hit) {
      const panel = (hit.object.userData.panel as Panel);
      if (prev && prev !== panel) prev.pointerLeave(p.id, p);
      this.hover.set(p.id, panel);
      const [x, y] = panel.uvToPx(hit.uv!);
      panel.pointerMove(p.id, x, y, p);
      if (p.select.down || (p.squeeze.down && panel.hitAt(x, y)?.id === '__move')) {
        if (panel.pointerDown(p.id, x, y, p)) this.hitSpecial(panel, p, p.id, x, y, hit.distance);
      }
      if (p.select.up) panel.pointerUp(p.id, x, y, p);
      // thumbstick up / down scrolls the hovered panel (either hand) when it has something to scroll
      const scrolls = panel.canScroll();
      if (scrolls && Math.abs(p.stickY) > 0.3) panel.scrollBy(p.stickY * 18);
      p.hitDist = hit.distance;
      p.cursor.visible = true;
      p.cursor.position.copy(hit.point);
      p.cursor.lookAt(p.origin);
      this.showTip(panel.hitAt(x, y)?.tip ?? '', hit.point);
      if (dominant) this.locomotion(p, false, scrolls);
      return;
    }
    if (prev) { prev.pointerLeave(p.id, p); this.hover.delete(p.id); }
    // the cell: point at targets and objects to see their names
    const label = this.pickCell(p);
    p.cursor.visible = !!label;
    if (!label) { p.hitDist = 1.2; this.showTip('', null); }
    if (dominant || p.kind === 'hand') this.locomotion(p, !label);
  }
  /** Title-bar drag starts a move; the close button hides the panel. */
  private hitSpecial(panel: Panel, p: Pointer, pid: string, x: number, y: number, dist = 0.8) {
    const id = panel.hitAt(x, y)?.id;
    if (id === '__move' && panel.movable) { panel.pointerUp(pid, x, y, p); this.moving = { ptr: p, panel, dist }; panel.moving = true; }
    if (id === '__close') {
      panel.pointerUp(pid, x, y, p);
      if (panel === this.keyboard) this.keyboard.close();
      else if (panel === this.fault) useApp.getState().set({ fault: null });
      else panel.group.visible = false;
    }
  }
  private pickCell(p: Pointer): string {
    const sim = host.sim;
    // targets: the nearest frame within 3 cm of the ray
    let best: { d: number; text: string; at: THREE.Vector3 } | null = null;
    if (useApp.getState().showFrames) for (const name of Object.keys(sim.allTargets(host.arm()))) {
      const m = host.targetMatrix(name);
      if (!m) continue;
      const at = new THREE.Vector3(m[12], m[13], m[14]);
      const d = this.ray.ray.distanceToPoint(at);
      if (d < 0.03 && (!best || d < best.d)) best = { d, text: `Position ${name}`, at };
    }
    if (!best) {
      const skip = new Set<THREE.Object3D>([this.rig.stage, this.room.group, this.tooltip, this.guide.ring, ...(this.avatar ? [this.avatar.group] : []), ...this.pointers.map((x) => x.cursor), ...this.presenceObjs.values()]);
      for (const hit of this.ray.intersectObjects(this.s3.scene.children.filter((c) => !skip.has(c)), true)) {
        let id: string | undefined;
        for (let o: THREE.Object3D | null = hit.object; o; o = o.parent) if (o.userData.editId) { id = o.userData.editId as string; break; }
        if (!id) continue;
        const [kind, oid] = id.split(':');
        if (kind === 'object') {
          const o = sim.s.objects.find((x) => x.id === oid);
          if (!o) continue;
          const held = sim.robotIds.some((r) => sim.rs(r).holding?.id === oid);
          const state = held ? 'held by the gripper' : o.onConveyor ? 'on the conveyor' : o.toppled ? 'tipped over' : o.container ? `${Math.round(o.container.fill * 100)}% full` : 'resting';
          best = { d: hit.distance, text: `${oid} (${o.color} ${o.kind}): ${state}`, at: hit.point };
        } else best = { d: hit.distance, text: oid, at: hit.point };
        break;
      }
    }
    if (best) { p.hitDist = p.origin.distanceTo(best.at); p.cursor.position.copy(best.at); p.cursor.lookAt(p.origin); this.showTip(best.text, best.at); return best.text; }
    return '';
  }
  private showTip(text: string, at: THREE.Vector3 | null) {
    if (!text || !at) { this.tooltip.visible = false; return; }
    if (text !== this.tooltipText) {
      this.tooltipText = text;
      const c = document.createElement('canvas'); const g = c.getContext('2d')!;
      g.font = '600 40px Inter, system-ui, sans-serif';
      const w = Math.ceil(g.measureText(text).width) + 50; c.width = w; c.height = 72;
      g.font = '600 40px Inter, system-ui, sans-serif';
      g.fillStyle = 'rgba(13,34,64,0.88)'; g.beginPath(); g.roundRect(0, 0, w, 72, 36); g.fill();
      g.fillStyle = '#fff'; g.textBaseline = 'middle'; g.fillText(text, 25, 38);
      const mat = this.tooltip.material as THREE.SpriteMaterial;
      mat.map?.dispose(); mat.map = new THREE.CanvasTexture(c); mat.map.colorSpace = THREE.SRGBColorSpace; mat.needsUpdate = true;
      this.tooltip.scale.set((w / 72) * 0.035, 0.035, 1);
    }
    this.tooltip.visible = true;
    this.tooltip.position.copy(at).add(new THREE.Vector3(0, 0, 0.05));
  }

  /** Teleport (thumbstick forward, or a hand pinch held on the floor), snap turn (thumbstick sideways). */
  /** `noTeleport`: the stick is scrolling the panel under the ray (snap turn still works). */
  private locomotion(p: Pointer, floorOk: boolean, noTeleport = false) {
    const aimFloor = () => {
      // stage plane y = 0 (the virtual floor); in world it's z = FLOOR_Z
      const o = this.rig.toStage(p.origin), e = this.rig.toStage(p.origin.clone().add(p.dir));
      const d = e.sub(o);
      if (d.y > -0.05) return null;
      const t = -o.y / d.y;
      const pt = o.clone().addScaledVector(d, t);
      return Math.hypot(pt.x - o.x, pt.z - o.z) < 6 ? pt : null;
    };
    if (p.kind === 'controller') {
      const latched = this.snapLatch.get(p.id) ?? false;
      if (!latched && Math.abs(p.stickX) > 0.75) { this.rig.snapTurn(-Math.sign(p.stickX) * vrPrefs.snapDeg); this.snapLatch.set(p.id, true); }
      if (latched && Math.abs(p.stickX) < 0.3) this.snapLatch.set(p.id, false);
      if (p.stickY < -0.6 && !noTeleport) { this.teleportAim = { ptr: p, point: aimFloor(), since: 0 }; }
      else if (this.teleportAim?.ptr === p) { const pt = this.teleportAim.point; this.teleportAim = null; if (pt) this.rig.teleport(pt); }
    } else if (floorOk) {
      if (p.select.down) this.teleportAim = { ptr: p, point: null, since: performance.now() };
      if (this.teleportAim?.ptr === p) {
        if (p.select.pressed && performance.now() - this.teleportAim.since > 500) this.teleportAim.point = aimFloor();
        if (p.select.up) { const pt = this.teleportAim.point; this.teleportAim = null; if (pt) this.rig.teleport(pt); }
      }
    }
    const aim = this.teleportAim?.ptr === p ? this.teleportAim.point : null;
    if (this.teleportAim?.ptr === p || !this.teleportAim) {
      this.teleportMarker.visible = !!aim;
      if (aim) this.teleportMarker.position.set(aim.x, 0.01, aim.z);
    }
  }

  private updateAvatar(dt: number, head: THREE.Vector3) {
    const av = this.avatar;
    if (!av) return;
    av.group.visible = agentMode() !== 'off';
    const s = useApp.getState();
    const msgs = s.chats[s.taskId] ?? [];
    const running = [...msgs].reverse().find((m) => m.role === 'tool' && m.tool?.status === 'running');
    av.setPill(s.agentBusy && running ? toolLabel(running.tool!.name) : '');
    if (this.mood && performance.now() > this.moodUntil) this.mood = null;
    const state = this.ptt.on && this.talkVia === 'chat' ? 'listening' : this.speaker.talking || this.tourVoice.talking ? 'talking' : this.mood ?? (s.agentBusy ? 'thinking' : 'idle');
    av.setState(state);
    // look at whoever spoke last; at the robot while working with tools
    const partner = this.pair ? [...this.pair.presence.values()][0] : null;
    const look = state === 'thinking' && host.sim ? new THREE.Vector3().fromArray(host.sim.tcpWorld(host.arm()), 12) : this.lastSpeaker === 'partner' && partner ? new THREE.Vector3(partner.head[0], partner.head[1], partner.head[2]) : head;
    av.lookAt(look);
    av.face(head);
    av.setCaption(this.speaker.caption);
    av.update(dt, Math.max(this.speaker.sample(), this.guideLevel));
  }

  private updatePresence(dt: number, head: THREE.Vector3) {
    const p = this.pair;
    if (!p) return;
    this.presenceT += dt;
    if (this.presenceT > 1 / 15) {
      this.presenceT = 0;
      const cam = this.rig.camera.getWorldQuaternion(new THREE.Quaternion());
      const hands = this.pointers.map((x) => (x.connected ? [...x.gripPos.toArray(), 0, 0, 0, 1] : null));
      const dom = this.pointers.find((x) => x.hand === vrPrefs.dominant && x.connected);
      const laser = dom && (dom.select.pressed || p.view().role === 'navigator') ? [...dom.origin.toArray(), ...dom.origin.clone().addScaledVector(dom.dir, dom.hitDist).toArray()] as [number, number, number, number, number, number] : null;
      p.sendPresence({ head: [...head.toArray(), cam.x, cam.y, cam.z, cam.w], hands, laser });
    }
    // draw the partner: head, two hands, name tag, laser
    for (const [who, pr] of p.presence) {
      let g = this.presenceObjs.get(who);
      if (!g) { g = presenceAvatar(pr.name, pr.color); this.presenceObjs.set(who, g); this.s3.scene.add(g); }
      const [hx, hy, hz, qx, qy, qz, qw] = pr.head;
      const headObj = g.children[0];
      headObj.position.set(hx, hy, hz); headObj.quaternion.set(qx, qy, qz, qw);
      g.children[1].position.set(hx, hy, hz + 0.22);
      for (let i = 0; i < 2; i++) { const h = pr.hands[i]; const m = g.children[2 + i]; m.visible = !!h; if (h) m.position.set(h[0], h[1], h[2]); }
      const laser = g.children[4] as THREE.Line;
      laser.visible = !!pr.laser;
      if (pr.laser) { const pos = laser.geometry.getAttribute('position') as THREE.BufferAttribute; pos.setXYZ(0, pr.laser[0], pr.laser[1], pr.laser[2]); pos.setXYZ(1, pr.laser[3], pr.laser[4], pr.laser[5]); pos.needsUpdate = true; laser.geometry.computeBoundingSphere(); }
    }
    for (const [who, g] of this.presenceObjs) if (!p.presence.has(who)) { this.s3.scene.remove(g); this.presenceObjs.delete(who); }
    void STAGE_UP;
  }

  private applyPanelVisibility() {
    const on = vrPrefs.panelsOn;
    this.task.group.visible = on;
    this.blocks.group.visible = on;
    this.chat.group.visible = on && agentMode() !== 'off';
    if (!on) this.code.group.visible = false;
  }
  private tourCtx() { return { grabbing: false, agentOn: agentMode() !== 'off', voiceOn: this.voiceOn() }; }
  /** Resolve a tour step's target (see VrTour.target) to a place in the world. */
  private tourTarget(spec: string, off: Pointer | null): TourTarget | null {
    if (spec === 'robot') {
      const m = new THREE.Matrix4().fromArray(host.sim.tcpWorld(host.arm()));
      return { pos: new THREE.Vector3().setFromMatrixPosition(m), normal: new THREE.Vector3(0, 0, 1), w: 0.2, h: 0.2, round: true };
    }
    const [id, hitId] = spec.split(':');
    const panel = this.panels.find((x) => x.id === id);
    if (!panel) return null;
    if (!panel.group.visible) {
      // the handheld pendant is hidden until the palm turns up: point at the hand that holds it
      if (id === 'pendant' && off) return { pos: (off.kind === 'hand' ? off.palmPos : off.gripPos).clone(), normal: new THREE.Vector3(0, 0, 1), w: 0.14, h: 0.14, round: true };
      return null;
    }
    const hit = hitId ? panel.hits.find((h) => h.id === hitId) : undefined;
    return TourSignifier.panelTarget(panel, hit);
  }
  private releaseAll() { this.guide.release(); if (this.ptt.on) void this.ptt.stop(); }

  private end() {
    const s3 = this.s3;
    this.releaseAll();
    s3.xrFrameHooks.delete(this.frameHook);
    s3.xrCamera = null;
    setPresenting(false);
    setVrExtraTools(null);
    this.stopSpeaker?.();
    this.speaker.stop();
    this.ptt.dispose();
    releaseMic();
    for (const u of this.unsub) u();
    // leaving VR mid demo tour ends it (the real task comes back); the required study tour carries on
    if (this.tour.active && !useApp.getState().tour?.required) this.tour.finish(false);
    this.tour.dispose();
    this.tourVoice.stop();
    this.signifier.dispose();
    for (const p of this.panels) p.dispose();
    this.keyboard.dispose();
    this.guide.dispose(s3.scene);
    if (this.avatar) { s3.scene.remove(this.avatar.group); this.avatar.dispose(); }
    for (const p of this.pointers) s3.scene.remove(p.cursor);
    for (const g of this.presenceObjs.values()) s3.scene.remove(g);
    s3.scene.remove(this.tooltip);
    this.room.dispose(s3.scene);
    this.rig.dispose(s3.scene);
    // keep the pair session alive across a headset sleep only for study pairs (they resume); demo pairs end
    if (!useApp.getState().study?.vr?.multiUser) { this.pair?.stop(); this.pair = null; }
    logEvent('vr_exit', { taskId: useApp.getState().taskId });
    app = null;
    // study sessions started in VR stay VR sessions: show "Return to VR"
    if (useApp.getState().study?.vr) void import('./card').then((m) => m.showReturnCard());
  }
}

function isVisible(o: THREE.Object3D): boolean { for (let x: THREE.Object3D | null = o; x; x = x.parent) if (!x.visible) return false; return true; }
const pokeCache = new WeakMap<Pointer, PointerLike>();
function pokePtr(p: Pointer): PointerLike {
  let v = pokeCache.get(p);
  if (!v) { v = { id: `${p.id}:poke`, get hand() { return p.hand; }, input: 'poke', haptic: (s, ms) => p.haptic(s, ms) }; pokeCache.set(p, v); }
  return v;
}
function presenceAvatar(name: string, color: string): THREE.Group {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.4, transparent: true, opacity: 0.9 });
  const head = new THREE.Group();
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.11, 16, 12), mat);
  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.05, 0.04), new THREE.MeshBasicMaterial({ color: '#0d2240' }));
  visor.position.set(0, 0.01, -0.09);
  head.add(skull, visor);
  const c = document.createElement('canvas'); c.width = 256; c.height = 64;
  const x = c.getContext('2d')!; x.fillStyle = color; x.beginPath(); x.roundRect(0, 0, 256, 64, 32); x.fill();
  x.fillStyle = '#fff'; x.font = '700 32px Inter, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(name, 128, 34);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const tag = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false })); tag.scale.set(0.24, 0.06, 1);
  const hand = () => new THREE.Mesh(new THREE.SphereGeometry(0.04, 12, 8), mat);
  const laser = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, 1)]), new THREE.LineBasicMaterial({ color, linewidth: 2 }));
  laser.frustumCulled = false;
  g.add(head, tag, hand(), hand(), laser);
  return g;
}
