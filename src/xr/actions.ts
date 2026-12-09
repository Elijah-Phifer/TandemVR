/**
 * Every VR control goes through `act(intent, input)`. Solo, it calls the same host / store / agent functions the
 * desktop UI calls (the store is the contract, SPEC-VR §4). In a pair session the multi-user layer installs a router:
 * the host checks roles and applies, the guest sends the intent to the host (SPEC-VR §10.2).
 */
import { host } from '../simHost';
import { toast, updateWorkspace, useApp } from '../store';
import { programSource } from '../editor/program';
import { decideProposal, sendToAgent } from '../agent/controller';
import { logEvent } from '../study/logger';
import { withInput, type InputTag } from './hooks';
import type { HostLike, Intent, Mark } from './multiuser/protocol';

let guide = { fails: 0, active: false };
const marks = new Map<string, Mark | null>();
export const currentMarks = () => marks;

/** The live app as a HostLike: what an intent does on the machine that runs the sim. */
export const liveHost: HostLike = {
  setBlocks: (blocks) => updateWorkspace({ blocks: { ...blocks, __external: true } }),
  teach: (name) => host.teach(name),
  renameTarget: (from, to) => host.renameTarget(from, to),
  deleteTarget: (name) => host.deleteTarget(name),
  gotoTarget: (name) => host.gotoTarget(name),
  goHome: () => host.goHome(),
  jogJoint: (i, d, quiet) => host.jogJoint(i, d, !quiet),
  jogCart: (axis, d, frame, quiet) => host.jogCart(axis, d, frame, !quiet),
  guideStart: () => {
    if (useApp.getState().runState !== 'idle' || useApp.getState().grading) return;
    guide = { fails: 0, active: true };
    const a = host.arm();
    logEvent('handguide_start', { pose: host.sim.tcpPose(a) });
  },
  guideTo: (m) => {
    if (!guide.active) return false;
    const ok = host.guideTo(m);
    if (!ok) guide.fails++;
    if (useApp.getState().handGuideBlocked !== !ok) useApp.getState().set({ handGuideBlocked: !ok });
    return ok;
  },
  guideEnd: () => {
    if (!guide.active) return;
    guide.active = false;
    useApp.getState().set({ handGuideBlocked: false });
    logEvent('handguide_end', { pose: host.sim.tcpPose(host.arm()), ikFailures: guide.fails });
  },
  gripper: (a) => host.gripper(a),
  run: () => host.run(programSource()),
  pause: () => host.pause(),
  resume: () => host.resume(),
  step: () => host.step(),
  stop: () => host.stop(),
  reset: () => host.reset(),
  grade: () => host.grade(programSource()),
  setSpeed: (v) => { host.setSpeed(v); logEvent('speed_change', { speed: v }); },
  chat: (text) => { void sendToAgent(text); },
  decide: (id, d) => decideProposal(id, d),
  mark: (who, m) => { marks.set(who, m); },
};

type Router = (i: Intent, input: InputTag) => void;
let router: Router | null = null;
/** The multi-user layer installs its router (null = solo). */
export function setRouter(r: Router | null) { router = r; }
export const inPair = () => router !== null;

/** Do something from VR. `input` tags the events it logs (SPEC-VR §11.2). */
export function act(i: Intent, input: InputTag) {
  if (router) { router(i, input); return; }
  withInput(input, () => applyLocal(i));
}
/** Apply an intent to the live app without role checks (solo, or after the host checked them). */
export function applyLocal(i: Intent, who = 'me') {
  const h = liveHost;
  switch (i.k) {
    case 'setBlocks': return h.setBlocks(i.blocks);
    case 'teach': return void h.teach(i.name);
    case 'renameTarget': return void h.renameTarget(i.from, i.to);
    case 'deleteTarget': return h.deleteTarget(i.name);
    case 'gotoTarget': return h.gotoTarget(i.name);
    case 'home': return h.goHome();
    case 'jogJoint': return h.jogJoint(i.i, i.delta, i.quiet);
    case 'jogCart': return h.jogCart(i.axis, i.delta, i.frame, i.quiet);
    case 'guideStart': return h.guideStart();
    case 'guide': return void h.guideTo(i.m);
    case 'guideEnd': return h.guideEnd();
    case 'gripper': return h.gripper(i.action);
    case 'run': return h.run();
    case 'pause': return h.pause();
    case 'resume': return h.resume();
    case 'step': return h.step();
    case 'stop': return h.stop();
    case 'reset': return h.reset();
    case 'grade': return h.grade();
    case 'speed': return h.setSpeed(i.v);
    case 'chat': return h.chat(i.text, i.via);
    case 'decide': return h.decide(i.msgId, i.decision);
    case 'mark': return h.mark(who, i.mark);
    case 'lock': case 'swap': return;
  }
}
/** Feedback for something the rules refused. */
export function refused(reason: string) { toast(reason, 'bad'); }
