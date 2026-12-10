import { Suspense, lazy, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { logEvent } from '../study/logger';
import { useApp, type ChatMsg } from '../store';
import { Markdown } from '../ui/Markdown';
import { Icon } from '../ui/icons';
import { activeModel, agentFeatures, agentMode, decideProposal, previewProposal, sendToAgent, stopAgent } from '../agent/controller';
import { BlockPicture, ClipView, PlanCard, PlanPin, VisualModal } from './ChatVisuals';
import { onGhost } from '../view/ghost';
import { CONFIG, setPickedDemoModel } from '../config';
import { BlocksPreview } from '../blocks/BlocksPreview';

const DiffModal = lazy(() => import('../editor/DiffModal'));
const TOOL_LABEL: Record<string, string> = {
  read_task: 'Reading the task', read_program: 'Reading your program', read_sim_state: 'Looking at the robot', read_last_run: 'Checking the last run',
  search_docs: 'Searching the docs', dry_run: 'Testing a program in a hidden copy of the cell', propose_patch: 'Preparing a suggestion',
  show_blocks: 'Drawing the blocks', show_example: 'Finding an example', make_plan: 'Making a plan', preview_proposal: 'Playing a ghost preview',
};
/** Index of the latest user message (-1 if none). */
function lastUserIndex(msgs: ChatMsg[]) {
  for (let i = msgs.length - 1; i >= 0; i--) if (msgs[i].role === 'user') return i;
  return -1;
}
/**
 * The tool calls of the turn that msgs[i] belongs to, if msgs[i] is that turn's first tool call (with
 * `scan`, the first tool call at or after i). `last`: it is the latest turn.
 */
function traceAt(msgs: ChatMsg[], i: number, scan = false): { steps: ChatMsg[]; last: boolean } | null {
  let start = i;
  if (scan) { while (start < msgs.length && msgs[start].role !== 'tool' && msgs[start].role !== 'user') start++; }
  if (msgs[start]?.role !== 'tool') return null;
  for (let j = start - 1; j >= 0 && msgs[j].role !== 'user'; j--) if (msgs[j].role === 'tool') return null;
  const steps: ChatMsg[] = [];
  let j = start;
  for (; j < msgs.length && msgs[j].role !== 'user'; j++) if (msgs[j].role === 'tool') steps.push(msgs[j]);
  return { steps, last: j === msgs.length };
}
const stepLabel = (m: ChatMsg) => TOOL_LABEL[m.tool?.name ?? ''] ?? m.tool?.name ?? 'Working';
function duration(ms: number) {
  const s = Math.max(1, Math.round(ms / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

/**
 * One line per turn, like a chat assistant's "thinking" row: while the partner works it shows what it is
 * doing right now; afterwards it collapses to a summary that expands into the full step-by-step trace.
 */
function ThinkingTrace({ steps, live }: { steps: ChatMsg[]; live: boolean }) {
  const [open, setOpen] = useState(false);
  const running = [...steps].reverse().find((m) => m.tool?.status === 'running');
  const failed = steps.filter((m) => m.tool?.status === 'error').length;
  const t0 = steps[0]?.tool?.t0, t1 = steps[steps.length - 1]?.tool?.t1;
  const summary = live ? (running ? stepLabel(running) : 'Thinking')
    : t0 && t1 ? `Worked for ${duration(t1 - t0)}` : `Worked through ${steps.length} step${steps.length === 1 ? '' : 's'}`;
  return (
    <div className={`trace ${live ? 'live' : ''} ${open ? 'open' : ''}`}>
      <button className="trace-head" onClick={() => setOpen(!open)} disabled={!steps.length} aria-expanded={open}
        title={open ? 'Hide the steps' : 'Show every step the partner took'}>
        {live ? <span className="spin" /> : <Icon.sparkle width={12} height={12} />}
        <span key={summary} className="trace-label">{summary}</span>
        {!live && steps.length > 0 && <span className="trace-count">{steps.length} step{steps.length === 1 ? '' : 's'}{failed ? `, ${failed} retried` : ''}</span>}
        {steps.length > 0 && <Icon.chevron className="trace-chev" width={12} height={12} />}
      </button>
      {open && (
        <ol className="trace-steps">
          {steps.map((m) => (
            <li key={m.id} className={m.tool?.status}>
              <span className="trace-dot">{m.tool?.status === 'running' ? <span className="spin" /> : m.tool?.status === 'error' ? <Icon.x width={10} height={10} /> : <Icon.check width={10} height={10} />}</span>
              <div>
                <div className="trace-step">{stepLabel(m)}{m.tool?.t0 && m.tool.t1 ? <span className="trace-time">{duration(m.tool.t1 - m.tool.t0)}</span> : null}</div>
                {m.tool?.detail && <div className="trace-detail">{m.tool.detail}</div>}
                {m.tool?.status === 'error' && <div className="trace-detail err">{m.tool.note ? `Didn’t work: ${m.tool.note}` : 'Didn’t work, tried again'}</div>}
              </div>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function suggestions() {
  const f = agentFeatures();
  return [
    f.plans ? 'Make me a plan for this task' : 'What should I do first?',
    f.visuals ? 'Show me how to teach a position' : 'Explain joint moves vs. straight-line moves',
    'Why did my program stop?',
    agentMode() === 'suggest' ? 'Help me build this program' : 'Which blocks do I need?',
  ];
}

type Pos = { left: number; top: number };
const MARGIN = 12;
/** Open below the top bar and the 3D view's banners (ghost preview, hand guiding), when the screen is tall enough. */
const TOP_CLEAR = 128;
/** Keep the whole window on screen (header first, if the viewport is shorter than the window). */
function clamp(p: Pos, w: number, h: number): Pos {
  return { left: Math.max(MARGIN, Math.min(p.left, innerWidth - w - MARGIN)), top: Math.max(MARGIN, Math.min(p.top, innerHeight - h - MARGIN)) };
}

export function setAgentOpen(open: boolean) {
  if (useApp.getState().agentOpen === open) return;
  useApp.getState().set({ agentOpen: open });
  logEvent('panel_toggle', { agent: open ? 'open' : 'collapsed' });
}

/** Collapsed AI partner: lives in the pendant's status bar, so it is always one tap away. */
export function AgentButton() {
  const open = useApp((s) => s.agentOpen);
  const busy = useApp((s) => s.agentBusy);
  const replies = useApp((s) => (s.chats[s.taskId] ?? []).filter((m) => m.role === 'assistant' || m.role === 'proposal').length);
  const [seen, setSeen] = useState(replies);
  useEffect(() => { if (open) setSeen(replies); }, [open, replies]);
  const unread = !open && replies > seen;
  return (
    <button data-tour="agent-btn" className={`agent-btn ${open ? 'on' : ''} ${busy ? 'busy' : ''}`} aria-pressed={open} aria-label={open ? 'Hide AI partner' : 'Open AI partner'}
      title={open ? 'Hide the AI partner' : 'Open the AI partner'} onClick={() => setAgentOpen(!open)}>
      <span className="agent-orb" /> AI Partner
      {unread && <i className="badge" aria-label="New reply" />}
    </button>
  );
}

/** Expanded AI partner: a floating window that opens centered on screen every time and can be dragged while open. */
export function AgentDock() {
  const open = useApp((s) => s.agentOpen);
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<Pos | null>(null);
  const size = () => ({ w: ref.current?.offsetWidth ?? 384, h: ref.current?.offsetHeight ?? 560 });
  // measure before paint, then center (no flash at a wrong spot)
  useLayoutEffect(() => {
    if (!open) { setPos(null); return; }
    const { w, h } = size();
    setPos(clamp({ left: Math.round((innerWidth - w) / 2), top: Math.max(TOP_CLEAR, Math.round((innerHeight - h) / 2)) }, w, h));
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const fit = () => { const { w, h } = size(); setPos((p) => (p ? clamp(p, w, h) : p)); };
    addEventListener('resize', fit);
    return () => removeEventListener('resize', fit);
  }, [open]);
  const drag = useRef<{ x: number; y: number; start: Pos } | null>(null);
  if (!open) return null;
  const onDown = (e: React.PointerEvent) => {
    if (!pos || (e.target as HTMLElement).closest('button, select, textarea, input')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, start: pos };
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current; if (!d) return;
    const { w, h } = size();
    setPos(clamp({ left: d.start.left + (e.clientX - d.x), top: d.start.top + (e.clientY - d.y) }, w, h));
  };
  const onUp = () => { drag.current = null; };
  return (
    <div ref={ref} className="agent-float" style={pos ? { left: pos.left, top: pos.top } : { left: 0, top: 0, visibility: 'hidden' }}>
      <ChatPanel dragProps={{ onPointerDown: onDown, onPointerMove: onMove, onPointerUp: onUp }} onCollapse={() => setAgentOpen(false)} />
    </div>
  );
}

type DragProps = { onPointerDown: (e: React.PointerEvent) => void; onPointerMove: (e: React.PointerEvent) => void; onPointerUp: () => void };
export function ChatPanel({ dragProps, onCollapse }: { dragProps: DragProps; onCollapse: () => void }) {
  const taskId = useApp((s) => s.taskId);
  const msgs = useApp((s) => s.chats[s.taskId]) ?? [];
  const busy = useApp((s) => s.agentBusy);
  const mode = useApp((s) => s.mode);
  const demoModel = useApp((s) => s.demoModel);
  const set = useApp((s) => s.set);
  const [text, setText] = useState('');
  const [diffFor, setDiffFor] = useState<ChatMsg | null>(null);
  const [blocksFor, setBlocksFor] = useState<ChatMsg | null>(null);
  const [bigVisual, setBigVisual] = useState<ChatMsg['visual'] | null>(null);
  const [ghosting, setGhosting] = useState(false);
  useEffect(() => onGhost((c) => setGhosting(!!c)), []);
  const canPreview = agentFeatures().preview;
  const scroll = useRef<HTMLDivElement>(null);
  const am = agentMode();
  useEffect(() => { scroll.current?.scrollTo({ top: scroll.current.scrollHeight, behavior: 'smooth' }); }, [msgs.length, msgs[msgs.length - 1]?.text]);
  void taskId;

  const send = (t = text) => { if (!t.trim() || busy) return; setText(''); void sendToAgent(t.trim()); };

  return (
    <section className="glass panel agent-window" aria-label="AI partner">
      <div className="panel-head agent-head" {...dragProps} title="Drag to move">
        <span className="agent-orb" style={{ width: 22, height: 22, margin: 0 }} />
        <span style={{ fontWeight: 650 }}>AI Partner</span>
        {am === 'qa' && <span className="chip" title="This session’s partner explains but does not edit">Q&amp;A</span>}
        <span className="spacer" />
        {mode === 'demo' ? (
          <select className="field" style={{ height: 26, fontSize: 12 }} value={demoModel} onChange={(e) => { setPickedDemoModel(e.target.value); set({ demoModel: e.target.value }); }} aria-label="Model">
            {CONFIG.demoModels.map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
        ) : <span className="chip" title="Model set by the study">{activeModel()}</span>}
        <button className="icon-btn" onClick={onCollapse} aria-label="Collapse AI partner" title="Collapse"><Icon.minus /></button>
      </div>
      <div className="chat">
        {agentFeatures().plans && <PlanPin />}
        <div className="chat-scroll" ref={scroll} aria-live="polite">
          {msgs.length === 0 && (
            <div className="agent-empty">
              <div className="agent-orb" />
              <div style={{ fontWeight: 650, color: 'var(--ink)', fontSize: 15 }}>Your programming partner</div>
              <div style={{ marginTop: 4 }}>{am === 'suggest' ? 'Ask anything about the robot or your program. I can test changes in a hidden copy of the cell and suggest edits for you to accept.' : 'Ask anything about the robot or your program — I’ll explain and point you in the right direction.'}</div>
              <div className="suggestions">{suggestions().map((s) => <button key={s} onClick={() => send(s)}>{s}</button>)}</div>
            </div>
          )}
          {msgs.map((m, i) => {
            // A turn's tool calls fold into one thinking trace, drawn where the first one was.
            if (m.role === 'tool') {
              const t = traceAt(msgs, i);
              return t ? <ThinkingTrace key={m.id} steps={t.steps} live={busy && t.last && msgs[msgs.length - 1]?.role !== 'assistant'} /> : null;
            }
            if (m.role === 'user') return <div key={m.id} className="msg user">{m.text}</div>;
            if (m.role === 'assistant') return <div key={m.id} className="msg assistant"><Markdown text={m.text || '…'} /></div>;
            if (m.role === 'error') return <div key={m.id} className="msg assistant" style={{ borderColor: 'rgba(239,75,95,.35)', color: '#8f1527' }}>{m.text}</div>;
            if (m.role === 'visual' && m.visual) return (
              <div key={m.id} className="msg assistant visual">
                {m.visual.kind === 'blocks' ? <BlockPicture json={m.visual.json} caption={m.visual.caption} onOpen={() => setBigVisual(m.visual)} />
                  : <ClipView clip={m.visual.clip} caption={m.visual.caption} onOpen={() => setBigVisual(m.visual)} />}
              </div>
            );
            if (m.role === 'plan' && m.planId) return <PlanCard key={m.id} planId={m.planId} />;
            const p = m.proposal!;
            return (
              <div key={m.id} className={`proposal ${p.status}`}>
                <h4><Icon.sparkle width={14} height={14} /> Suggested {p.kind === 'blocks' ? 'blocks' : 'code change'}
                  {p.dryRun && <span className={`chip ${p.dryRun.outcome === 'completed' ? 'leaf' : 'amber'}`} style={{ marginLeft: 'auto', height: 20, fontSize: 11 }}
                    title="A test run on a hidden copy of the cell. Goals are only checked when you press Grade.">
                    test run: {p.dryRun.outcome === 'completed' ? 'runs without faults' : p.dryRun.fault ?? p.dryRun.outcome}</span>}
                </h4>
                <p className="why">{p.explanation}</p>
                {p.status === 'pending' ? (
                  <div className="row wrap">
                    <button className="btn sm" onClick={() => (p.kind === 'code' ? setDiffFor(m) : setBlocksFor(m))}><Icon.eye width={13} height={13} /> Preview</button>
                    {canPreview && <button className="btn sm" disabled={ghosting} title="Watch a ghost robot run this from where the robot is now" onClick={() => void previewProposal(p, 'user')}><Icon.play width={11} height={11} /> {ghosting ? 'Playing…' : 'Show me'}</button>}
                    <span className="grow" />
                    <button className="btn sm ghost" onClick={() => decideProposal(m.id, 'rejected')}>Reject</button>
                    <button className="btn sm aqua" onClick={() => decideProposal(m.id, 'accepted')}><Icon.check width={12} height={12} /> Accept</button>
                  </div>
                ) : <div className="muted" style={{ fontWeight: 600 }}>{p.status === 'rejected' ? 'Rejected' : p.status === 'edited' ? 'Edited and applied' : 'Applied to your program'}</div>}
              </div>
            );
          })}
          {/* before the turn's first tool call the model is still thinking: show the trace line already */}
          {busy && msgs[msgs.length - 1]?.role !== 'assistant' && !traceAt(msgs, lastUserIndex(msgs) + 1, true) && <ThinkingTrace steps={[]} live />}
        </div>
        <div className="chat-input">
          <div className="box">
            <textarea rows={1} value={text} placeholder={am === 'suggest' ? 'Ask, or say “help me pick the part”…' : 'Ask a question…'} aria-label="Message the AI partner"
              onChange={(e) => { setText(e.target.value); e.target.style.height = 'auto'; e.target.style.height = Math.min(140, e.target.scrollHeight) + 'px'; }}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }} />
            {busy ? <button className="send" style={{ background: 'linear-gradient(180deg,#ff8a98,#d63047)' }} onClick={stopAgent} aria-label="Stop the AI partner" title="Stop the AI partner's reply"><Icon.stop width={12} height={12} /></button>
              : <button className="send" disabled={!text.trim()} onClick={() => send()} aria-label="Send"><Icon.send width={15} height={15} /></button>}
          </div>
        </div>
      </div>
      {diffFor && createPortal(
        <Suspense fallback={null}>
          <DiffModal proposal={diffFor.proposal!} onClose={() => setDiffFor(null)}
            onAccept={(edited) => { decideProposal(diffFor.id, edited !== undefined ? 'edited' : 'accepted', edited); setDiffFor(null); }}
            onReject={() => { decideProposal(diffFor.id, 'rejected'); setDiffFor(null); }} />
        </Suspense>, document.body,
      )}
      {bigVisual && <VisualModal visual={bigVisual} onClose={() => setBigVisual(null)} />}
      {blocksFor && createPortal(
        <BlocksPreview json={blocksFor.proposal!.blocksJson!} onClose={() => setBlocksFor(null)}
          onAccept={() => { decideProposal(blocksFor.id, 'accepted'); setBlocksFor(null); }}
          onReject={() => { decideProposal(blocksFor.id, 'rejected'); setBlocksFor(null); }} />, document.body,
      )}
    </section>
  );
}

export function askAboutFault() {
  const st = useApp.getState();
  const g = st.showGrade ? st.grades[st.taskId] : undefined;
  if (g && !g.pass) {
    const failed = g.goals.filter((x) => !x.pass).map((x) => x.label);
    setAgentOpen(true);
    void sendToAgent(`I pressed Grade and it did not pass${g.fault ? ` (the graded run stopped with ${g.fault.code}: “${g.fault.message}”)` : ''}.${failed.length ? ` Goals not met: ${failed.join('; ')}.` : ''} What is wrong and how do I fix it?`);
    return;
  }
  const f = st.fault;
  if (!f) return;
  setAgentOpen(true);
  void sendToAgent(`My program stopped with ${f.code}${f.line ? ` at line ${f.line}` : ''}: “${f.message}”. What went wrong and how do I fix it?`);
}
