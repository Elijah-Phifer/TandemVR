import { startTour } from '../tour/Tour';
import { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { laneTargets, useApp, updateWorkspace, type GradeResult, type PendantScreen } from '../store';
import { ArmPicker } from './ArmPicker';
import { ARMS, TASKS } from '../content';
import { host } from '../simHost';
import { posesMatch } from '../sim/kinematics/arm';
import { Icon } from '../ui/icons';
import { Markdown } from '../ui/Markdown';
import { BlocksEditor } from '../blocks/BlocksEditor';
import { resetGenerated } from '../editor/program';
import { logEvent } from '../study/logger';
import type { Target } from '../sim/types';
import { ErrorBoundary } from '../ui/ErrorBoundary';
import { useSoundPrefs } from '../ui/SoundToggles';

const CodeEditor = lazy(() => import('../editor/CodeEditor'));
export const go = (screen: PendantScreen) => {
  const s = useApp.getState();
  if (s.pendantScreen === screen) return;
  s.set({ pendantScreen: screen });
  logEvent('panel_toggle', { pendant: screen });
};

// ---------------------------------------------------------------- Home
const APPS: { id: PendantScreen; label: string; sub: string; icon: keyof typeof Icon; tone: string }[] = [
  { id: 'program', label: 'Program', sub: 'Build & edit', icon: 'blocks', tone: 'aqua' },
  { id: 'jog', label: 'Jog', sub: 'Move the arm', icon: 'joystick', tone: 'leaf' },
  { id: 'positions', label: 'Positions', sub: 'Taught points', icon: 'target', tone: 'violet' },
  { id: 'io', label: 'I/O', sub: 'Signals', icon: 'plug', tone: 'amber' },
  { id: 'log', label: 'Log', sub: 'Messages', icon: 'terminal', tone: 'slate' },
  { id: 'settings', label: 'Settings', sub: 'Arm & editor', icon: 'gear', tone: 'silver' },
];

export function HomeScreen() {
  const taskId = useApp((s) => s.taskId);
  const grade = useApp((s) => s.grades[s.taskId]);
  const faultLog = useApp((s) => s.console.some((l) => l.kind === 'fault'));
  const task = TASKS[taskId];
  const total = task?.predicates.length ?? 0;
  const done = grade ? grade.goals.filter((p) => p.pass).length : 0;
  const frac = total ? done / total : 0;
  return (
    <div className="screen-pad home">
      <button className="task-card" onClick={() => go('task')}>
        <span className="ring" style={{ ['--p' as string]: frac }}><b>{grade ? `${done}/${total}` : '–'}</b></span>
        <span className="task-card-text">
          <span className="eyebrow">Current task</span>
          <span className="t">{task?.title}</span>
          {host.sim?.multi && <span className="muted small">{host.sim.robotIds.length} arms working together</span>}
          <span className="muted small">{!grade ? 'Not graded yet · tap to read the brief and goals' : grade.pass ? 'Graded: all goals met' : `Last grade: ${done} of ${total} goals met`}</span>
        </span>
        <Icon.chevron width={16} height={16} className="chev" />
      </button>
      <div className="app-grid">
        {APPS.map((a) => {
          const I = Icon[a.icon];
          return (
            <button key={a.id} className="app-tile" data-tour={`tile-${a.id}`} onClick={() => go(a.id)}>
              <span className={`app-icon ${a.tone}`}><I width={26} height={26} />{a.id === 'log' && faultLog && <i className="badge" />}</span>
              <span className="app-label">{a.label}</span>
              <span className="app-sub">{a.sub}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** The task goals; ticked or crossed only from the latest Grade result (never live). */
export function GoalList({ goals, grade }: { goals: string[]; grade?: GradeResult }) {
  return (
    <ul className="checklist" aria-label="Goals">
      {goals.map((label, i) => {
        const g = grade?.goals[i];
        return (
          <li key={i} className={!g ? '' : g.pass ? 'pass' : 'fail'}>
            <span className="check">{g && (g.pass ? <Icon.check width={11} height={11} /> : <Icon.x width={11} height={11} />)}</span>
            <span>{g?.label ?? label}</span>
            {g?.detail && <span className="detail">{g.detail}</span>}
          </li>
        );
      })}
    </ul>
  );
}

// ---------------------------------------------------------------- Task
export function TaskScreen() {
  const taskId = useApp((s) => s.taskId);
  const grade = useApp((s) => s.grades[s.taskId]);
  const labels = useApp((s) => s.predicates).map((p) => p.label); // labels only: live pass/fail is never shown
  const task = TASKS[taskId];
  const [hint, setHint] = useState(-1);
  useEffect(() => setHint(-1), [taskId]);
  if (!task) return null;
  return (
    <div className="screen-pad stack">
      <div>
        <div className="screen-h1">{task.title}</div>
        <div className="brief"><Markdown text={task.brief} /></div>
      </div>
      <div className="group-label">Goals</div>
      <GoalList goals={labels} grade={grade} />
      <div className="muted small">{!grade
        ? task.passOn === 'live' ? 'When you are done, press Grade to check your work.' : 'Run is for testing. When you are ready, press Grade: the cell resets to its starting state and your program is checked against these goals.'
        : `Last graded ${new Date(grade.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · attempt ${grade.attempt}${grade.pass ? ' · passed' : ''}`}</div>
      {task.hints?.length ? (
        <div>
          {hint >= 0 && <div className="hint">{task.hints[hint]}</div>}
          {hint < task.hints.length - 1 && <button className="btn sm ghost" onClick={() => { setHint(hint + 1); logEvent('help_open', { hint: hint + 1 }); }}><Icon.info /> {hint < 0 ? 'Show a hint' : 'Another hint'}</button>}
        </div>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------- Program (always mounted, so Blockly keeps its state)
export function ProgramScreen() {
  const ws = useApp((s) => s.workspaces[s.taskId]);
  const grading = useApp((s) => s.grading);
  const [view, setView] = useState<'blocks' | 'js'>('blocks');
  const [js, setJs] = useState('');
  const onCode = useCallback((c: string) => setJs(c), []);
  if (!ws) return null;
  const blocks = ws.editor === 'blocks';
  const lanes = host.sim?.multi ? host.sim.robotIds : null;
  return (
    <div className="program-screen">
      {lanes && <LaneStatus />}
      {blocks && (
        <div className="program-bar">
          <div className="seg" aria-label="Program view">
            <button className={view === 'blocks' ? 'on' : ''} onClick={() => setView('blocks')}><Icon.blocks width={12} height={12} /> Blocks</button>
            <button className={view === 'js' ? 'on' : ''} onClick={() => { setView('js'); logEvent('editor_preview_toggle', { on: true }); }}><Icon.code width={12} height={12} /> JavaScript</button>
          </div>
          <span className="grow" />
          <span className="muted small">{view === 'blocks' ? (lanes ? 'One column per arm · “Together” blocks appear on every arm, on the same row' : 'Drag blocks under “When Run is pressed”') : 'Read-only — generated from your blocks'}</span>
        </div>
      )}
      <div className="program-body">
        {grading && <div className="program-lock" role="status"><span>Grading in progress · editing is locked (STOP cancels)</span></div>}
        {blocks && <div className="layer" style={{ visibility: view === 'blocks' ? 'visible' : 'hidden' }}><ErrorBoundary label="block editor"><BlocksEditor onCode={onCode} /></ErrorBoundary></div>}
        {blocks && view === 'js' && (
          <pre className="js-preview layer" aria-label="Generated JavaScript (read-only)">{js.replace(/await __hl\('[^']*'\);\n/g, '').replace(/^\s*\n/gm, '') || '// add blocks under “When Run is pressed”'}</pre>
        )}
        {!blocks && !lanes && <ErrorBoundary label="code editor" key={ws.editor}><Suspense fallback={<div className="muted" style={{ padding: 16 }}>Loading editor…</div>}><CodeEditor /></Suspense></ErrorBoundary>}
        {!blocks && lanes && (
          <ErrorBoundary label="code editor" key={ws.editor}>
            <div className="code-lanes">
              {lanes.map((r) => (
                <div key={r} className="code-lane">
                  <div className="code-lane-head"><span className="arm-dot" style={{ background: host.sim.color(r) ?? '#1a8cff' }} />{host.sim.label(r)}</div>
                  <Suspense fallback={<div className="muted" style={{ padding: 16 }}>Loading editor…</div>}><CodeEditor lane={r} /></Suspense>
                </div>
              ))}
            </div>
          </ErrorBoundary>
        )}
      </div>
    </div>
  );
}

/** Multi-arm: what each arm's program is doing during a run (SPEC §21.5 highlighting). */
function LaneStatus() {
  const states = useApp((s) => s.laneStates);
  const running = useApp((s) => s.runState !== 'idle');
  const sim = host.sim;
  if (!sim) return null;
  const text = (st?: string) => (!running ? 'Ready' : st === 'parked' ? 'Waiting for others' : st === 'done' ? 'Finished' : st === 'executing' ? 'Moving' : 'Running');
  return (
    <div className="lane-status" aria-label="Arm status">
      {sim.robotIds.map((r) => (
        <span key={r} className={`chip ${states[r] === 'parked' ? 'amber' : states[r] === 'done' ? 'leaf' : ''}`}>
          <span className="arm-dot" style={{ background: sim.color(r) ?? '#1a8cff' }} />{sim.label(r)}: {text(states[r])}
        </span>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- Positions
/** The target `robot`'s TCP is sitting on (same position and tool angle), updated from the render loop. */
function useReachedTarget(robot: string): string | null {
  const [here, setHere] = useState<string | null>(null);
  useEffect(() => {
    const off = host.onFrame((sim) => {
      if (!sim.robotIds.includes(robot)) return setHere(null);
      const c = sim.tcpPose(robot);
      const t = Object.values(sim.allTargets(robot)).find((t) => posesMatch(c, t.pose));
      setHere(t?.name ?? null);
    });
    return () => { off(); };
  }, [robot]);
  return here;
}

export function PositionsScreen() {
  const ws = useApp((s) => s.workspaces[s.taskId]);
  const running = useApp((s) => s.runState !== 'idle');
  useApp((s) => s.arm);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const here = useReachedTarget(host.sim ? host.arm() : '');
  if (!ws || !host.sim) return null;
  const arm = host.arm();
  const multi = host.sim.multi;
  const all: Target[] = Object.values({ ...host.sim.allTargets(arm), ...laneTargets(ws, arm) });
  const mine = all.filter((t) => t.source !== 'scene');
  const scene = all.filter((t) => t.source === 'scene');
  const commit = (from: string) => { if (draft && draft !== from) host.renameTarget(from, draft); setEditing(null); };
  const Row = ({ t }: { t: Target }) => (
    <div className="target-row">
      <span className={`tgt-ico ${t.source === 'scene' ? 'scene' : ''}`}><Icon.target width={13} height={13} /></span>
      <div style={{ minWidth: 0 }}>
        {editing === t.name ? (
          <input className="field" autoFocus value={draft} style={{ height: 26, width: 130, fontFamily: 'var(--mono)' }}
            onChange={(e) => setDraft(e.target.value)} onBlur={() => commit(t.name)}
            onKeyDown={(e) => { if (e.key === 'Enter') commit(t.name); if (e.key === 'Escape') setEditing(null); }} />
        ) : <div className="name">{t.name}{here === t.name && <span className="chip leaf here-chip" title="The arm is at this position">Here</span>}</div>}
        <div className="xyz" title="Position (mm) and tool angle (degrees)">{t.pose.x.toFixed(0)}, {t.pose.y.toFixed(0)}, {t.pose.z.toFixed(0)} mm<span className="rot">Rx {t.pose.rx.toFixed(0)}° Ry {t.pose.ry.toFixed(0)}° Rz {t.pose.rz.toFixed(0)}°</span></div>
      </div>
      <div className="acts">
        <button className="btn sm" title={`Move the arm to ${t.name}`} disabled={running} onClick={() => host.gotoTarget(t.name)}><Icon.go width={13} height={13} /> Go to</button>
        {t.source !== 'scene' && <>
          <button className="icon-btn" title="Re-teach at the current pose" disabled={running} onClick={() => host.teach(t.name)}><Icon.target /></button>
          <button className="icon-btn" title="Rename" onClick={() => { setEditing(t.name); setDraft(t.name); }}><Icon.edit /></button>
          <button className="icon-btn" title="Delete" onClick={() => host.deleteTarget(t.name)}><Icon.trash /></button>
        </>}
      </div>
    </div>
  );
  return (
    <div className="screen-pad stack">
      <ArmPicker />
      <button className="btn aqua lg" disabled={running} onClick={() => host.teach()}><Icon.plus width={15} height={15} /> Teach new position here{multi ? ` (${host.sim.label(arm)})` : ''}</button>
      {multi && <button className="btn" disabled={running} onClick={() => host.teachAll()} title="One name, saved for every arm at its current pose — use it with Move together"><Icon.target width={14} height={14} /> Teach all arms at once</button>}
      <div className="group-label">{multi ? `${host.sim.label(arm)}’s positions` : 'Your positions'}</div>
      <div className="target-list">
        {mine.length === 0 && <div className="empty-note">Jog or hand-guide the arm, then teach a position. Programs move between positions.{multi ? ' Each arm has its own positions, measured from its own base.' : ''}</div>}
        {mine.map((t) => <Row key={t.name} t={t} />)}
      </div>
      {scene.length > 0 && <>
        <div className="group-label">Cell positions <span className="muted">(read-only)</span></div>
        <div className="target-list">{scene.map((t) => <Row key={t.name} t={t} />)}</div>
      </>}
    </div>
  );
}

// ---------------------------------------------------------------- I/O
export function IOScreen() {
  const [, setTick] = useState(0);
  useEffect(() => { const id = setInterval(() => setTick((t) => t + 1), 250); return () => clearInterval(id); }, []);
  const s = host.sim?.s;
  if (!s) return null;
  const Row = ({ k, v }: { k: string; v: boolean | string }) => (
    <div className="io-row">
      <span className={`led ${v === true ? 'on' : ''}`} />
      <span className="name">{k}</span><span className="grow" />
      <span className={`chip ${v === true ? 'leaf' : v === false ? '' : 'aqua'}`}>{v === true ? 'ON' : v === false ? 'OFF' : String(v)}</span>
    </div>
  );
  const ins = Object.entries(s.inputs);
  const outs = Object.entries(s.outputs);
  return (
    <div className="screen-pad stack">
      {ins.length + outs.length === 0 && <div className="empty-note">This cell has no signals.</div>}
      {ins.length > 0 && <><div className="group-label">Inputs · sensors</div><div className="io-list">{ins.map(([k, v]) => <Row key={k} k={k} v={v} />)}</div></>}
      {outs.length > 0 && <><div className="group-label">Outputs</div><div className="io-list">{outs.map(([k, v]) => <Row key={k} k={k} v={v} />)}</div></>}
    </div>
  );
}

// ---------------------------------------------------------------- Log
export function LogScreen() {
  const lines = useApp((s) => s.console);
  return (
    <div className="screen-pad console">
      {lines.length === 0 && <div className="empty-note" style={{ fontFamily: 'var(--font)' }}>Program messages and faults appear here. Use <code>log()</code> or the “Show message” block.</div>}
      {lines.map((l) => <div key={l.id} className={`line ${l.kind}`}><span className="t">{l.simTime.toFixed(2)}s</span>{l.text}</div>)}
    </div>
  );
}

// ---------------------------------------------------------------- Settings
export function SettingsScreen() {
  const mode = useApp((s) => s.mode);
  const taskId = useApp((s) => s.taskId);
  const ws = useApp((s) => s.workspaces[s.taskId]);
  const armOverride = useApp((s) => s.armOverride);
  const showFrames = useApp((s) => s.showFrames);
  const running = useApp((s) => s.runState !== 'idle');
  const set = useApp((s) => s.set);
  const task = TASKS[taskId];
  const [snd, setSnd] = useSoundPrefs();
  const switchEditor = (e: 'blocks' | 'code') => {
    if (!ws || e === ws.editor) return;
    resetGenerated();
    updateWorkspace({ editor: e });
    logEvent('panel_toggle', { editor: e });
  };
  return (
    <div className="screen-pad stack">
      <div className="settings-group">
        <label className="setting">
          <span><b>Show positions in the cell</b><small>Draw a small frame at every position</small></span>
          <input type="checkbox" className="switch" checked={showFrames} onChange={() => set({ showFrames: !showFrames })} />
        </label>
      </div>
      <div className="settings-group">
        <label className="setting">
          <span><b>Sound effects</b><small>Button taps, motor hum, gripper and alerts</small></span>
          <input type="checkbox" className="switch" checked={snd.sfx} onChange={() => setSnd({ sfx: !snd.sfx })} />
        </label>
        {mode === 'demo' && (
          <label className="setting">
            <span><b>Voice guide</b><small>Your AI partner talks you through the tour and each task</small></span>
            <input type="checkbox" className="switch" checked={snd.voice} onChange={() => setSnd({ voice: !snd.voice })} />
          </label>
        )}
        {mode === 'demo' && (
          <label className="setting">
            <span><b>Background music</b><small>Calm ambient music on repeat</small></span>
            <input type="checkbox" className="switch" checked={snd.music} onChange={() => setSnd({ music: !snd.music })} />
          </label>
        )}
        <label className="setting">
          <span><b>Volume</b></span>
          <input type="range" min={0} max={1} step={0.05} value={snd.volume} aria-label="Volume" className="volume" onChange={(e) => setSnd({ volume: +e.target.value })} />
        </label>
      </div>
      {mode === 'demo' && (
        <div className="settings-group">
          {!host.sim?.multi && <div className="setting">
            <span><b>Robot arm</b><small>Try the task with a different arm</small></span>
            <select className="field" value={armOverride ?? ''} aria-label="Choose arm" disabled={running}
              onChange={(e) => { host.setArm(e.target.value || null); logEvent('arm_change', { arm: e.target.value }); }}>
              <option value="">Task default ({ARMS[task?.armId ?? '']?.name.split(' (')[0]})</option>
              {Object.values(ARMS).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </div>}
          <div className="setting">
            <span><b>Programming style</b><small>Blocks for beginners, JavaScript for full control</small></span>
            <div className="seg">
              <button className={ws?.editor === 'blocks' ? 'on' : ''} disabled={running} onClick={() => switchEditor('blocks')}>Blocks</button>
              <button className={ws?.editor === 'code' ? 'on' : ''} disabled={running} onClick={() => switchEditor('code')}>Code</button>
            </div>
          </div>
        </div>
      )}
      <div className="settings-group about">
        <img src={`${import.meta.env.BASE_URL}logo.png`} alt="" />
        <span><b>Tandem</b><small>{host.sim ? (host.sim.multi ? host.sim.robotIds.map((r) => host.sim.label(r)).join(' + ') : ARMS[host.armId()]?.name) : ''} · {host.sim?.scene.title}</small></span>
        <button className="btn sm" style={{ marginLeft: 'auto' }} disabled={running} onClick={() => startTour()}>Take the tour</button>
      </div>
    </div>
  );
}
