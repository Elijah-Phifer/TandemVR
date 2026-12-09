/**
 * Single ReAct agent (LangGraph.js): model node ⇄ tool node, ≤ 8 tool calls per user turn.
 * Runs entirely in the browser; the model is reached through the llmProxy.
 */
import { StateGraph, MessagesAnnotation, START, END } from '@langchain/langgraph/web';
import { ToolNode, toolsCondition } from '@langchain/langgraph/prebuilt';
import { AIMessage, HumanMessage, SystemMessage, ToolMessage, type BaseMessage, AIMessageChunk } from '@langchain/core/messages';
import type { StructuredToolInterface } from '@langchain/core/tools';
import type { ChatOpenAI } from '@langchain/openai';
import { normalizeToolArgs } from './tools';

export const MAX_TOOL_CALLS = 8;
export interface TurnCallbacks {
  onToken(text: string): void;
  onToolStart(id: string, name: string, args: unknown): void;
  onToolEnd(id: string, name: string, output: string): void;
  onModelMessage(msg: AIMessage, latencyMs: number): void;
}

export function trimHistory(msgs: BaseMessage[], max = 24): BaseMessage[] {
  if (msgs.length <= max) return msgs;
  for (let i = msgs.length - max; i < msgs.length; i++) if (msgs[i] instanceof HumanMessage) return msgs.slice(i);
  return msgs.slice(-1);
}

function toolCallsThisTurn(msgs: BaseMessage[]): number {
  let n = 0;
  for (let i = msgs.length - 1; i >= 0; i--) { if (msgs[i] instanceof HumanMessage) break; if (msgs[i] instanceof ToolMessage) n++; }
  return n;
}

/**
 * Tools whose arguments failed validation twice this turn. A model that keeps sending the same bad call would
 * otherwise spend the whole tool budget on it; those tools are taken away for the rest of the turn.
 */
export function brokenToolsThisTurn(msgs: BaseMessage[]): string[] {
  const fails = new Map<string, number>();
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i];
    if (m instanceof HumanMessage) break;
    if (m instanceof ToolMessage && m.name && typeof m.content === 'string' && m.content.includes('did not match expected schema')) fails.set(m.name, (fails.get(m.name) ?? 0) + 1);
  }
  return [...fails].filter(([, n]) => n >= 2).map(([name]) => name);
}

/** Hidden test runs allowed per turn (sys-v4.4 asks for at most three; small models otherwise loop on dry_run). */
export const MAX_DRY_RUNS = 3;
export function dryRunsThisTurn(msgs: BaseMessage[]): number {
  let n = 0;
  for (let i = msgs.length - 1; i >= 0; i--) { if (msgs[i] instanceof HumanMessage) break; if (msgs[i] instanceof ToolMessage && (msgs[i] as ToolMessage).name === 'dry_run') n++; }
  return n;
}

export async function runAgentTurn(opts: {
  model: ChatOpenAI; tools: StructuredToolInterface[]; system: string; history: BaseMessage[]; userText: string; signal?: AbortSignal; cb: TurnCallbacks;
}): Promise<BaseMessage[]> {
  const { model, tools, system, cb } = opts;
  const withTools = model.bindTools(tools);
  let t0 = 0;
  const agent = async (state: typeof MessagesAnnotation.State) => {
    const capped = toolCallsThisTurn(state.messages) >= MAX_TOOL_CALLS;
    const failing = capped ? [] : brokenToolsThisTurn(state.messages);
    const testsUsed = !capped && tools.some((t) => t.name === 'dry_run') && dryRunsThisTurn(state.messages) >= MAX_DRY_RUNS;
    const notes: string[] = [];
    if (capped) notes.push('You have used the maximum number of tool calls for this turn. Answer now with what you know.');
    if (testsUsed) notes.push(`You have used your ${MAX_DRY_RUNS} hidden test runs for this turn. If the program now runs without faults, propose it (proposing tests it once more); otherwise explain the remaining problem in plain words.`);
    if (failing.length) notes.push(`${failing.join(', ')} kept failing this turn and is unavailable until the user's next message. Carry on without it (for a plan, write the steps as a short list in your reply).`);
    const note = notes.map((x) => `\n\n${x}`).join('');
    const broken = [...failing, ...(testsUsed ? ['dry_run'] : [])];
    const msgs = [new SystemMessage(system + note), ...trimHistory(state.messages)];
    t0 = performance.now();
    const bound = capped ? model : broken.length ? model.bindTools(tools.filter((t) => !broken.includes(t.name))) : withTools;
    const res = await bound.invoke(msgs, { signal: opts.signal });
    for (const tc of (res as AIMessage).tool_calls ?? []) tc.args = normalizeToolArgs(tc.name, tc.args);
    cb.onModelMessage(res as AIMessage, performance.now() - t0);
    return { messages: [res] };
  };
  const graph = new StateGraph(MessagesAnnotation)
    .addNode('agent', agent)
    .addNode('tools', new ToolNode(tools))
    .addEdge(START, 'agent')
    .addConditionalEdges('agent', toolsCondition, ['tools', END])
    .addEdge('tools', 'agent')
    .compile();

  const input = { messages: [...opts.history, new HumanMessage(opts.userText)] };
  let final: BaseMessage[] = input.messages;
  const seen = new Set<string>();
  const stream = await graph.stream(input, { streamMode: ['messages', 'values'], recursionLimit: 2 * MAX_TOOL_CALLS + 6, signal: opts.signal });
  for await (const [mode, chunk] of stream as AsyncIterable<[string, unknown]>) {
    if (mode === 'messages') {
      const [msg, meta] = chunk as [BaseMessage, { langgraph_node?: string }];
      if (meta?.langgraph_node === 'agent' && msg instanceof AIMessageChunk && typeof msg.content === 'string' && msg.content) cb.onToken(msg.content);
    } else if (mode === 'values') {
      const msgs = (chunk as { messages: BaseMessage[] }).messages;
      final = msgs;
      // Only this turn's messages: the state also holds the history, whose tool calls were shown (and logged) in
      // earlier turns. Replaying them re-added every past tool call to the chat and to the study log each turn.
      for (const m of msgs.slice(input.messages.length)) {
        if (m instanceof AIMessage && m.tool_calls?.length) {
          for (const tc of m.tool_calls) { const k = `s${tc.id}`; if (!seen.has(k)) { seen.add(k); cb.onToolStart(tc.id ?? '', tc.name, tc.args); } }
        }
        if (m instanceof ToolMessage) {
          const k = `e${m.tool_call_id}`;
          if (!seen.has(k)) { seen.add(k); cb.onToolEnd(m.tool_call_id, m.name ?? '', typeof m.content === 'string' ? m.content : JSON.stringify(m.content)); }
        }
      }
    }
  }
  return final;
}
