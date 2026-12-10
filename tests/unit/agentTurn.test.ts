import { describe, expect, it } from 'vitest';
import { AIMessage, type BaseMessage } from '@langchain/core/messages';
import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import type { ChatOpenAI } from '@langchain/openai';
import { MAX_DRY_RUNS, runAgentTurn, type TurnCallbacks } from '../../src/agent/graph';

/** A scripted stand-in for ChatOpenAI: returns the queued replies in order. */
function fakeModel(replies: AIMessage[]): ChatOpenAI {
  const m = { bindTools: () => m, invoke: async () => replies.shift() ?? new AIMessage('done') };
  return m as unknown as ChatOpenAI;
}
const readTask = tool(async () => 'the task', { name: 'read_task', description: 'x', schema: z.object({}) });
const callTool = (id: string) => new AIMessage({ content: '', tool_calls: [{ id, name: 'read_task', args: {}, type: 'tool_call' }] });

function recorder() {
  const started: string[] = [], ended: string[] = [];
  const cb: TurnCallbacks = { onToken: () => {}, onToolStart: (id) => started.push(id), onToolEnd: (id) => ended.push(id), onModelMessage: () => {} };
  return { cb, started, ended };
}

describe('runAgentTurn', () => {
  it('reports only this turn’s tool calls, not the ones already in the history', async () => {
    const t1 = recorder();
    const history: BaseMessage[] = await runAgentTurn({ model: fakeModel([callTool('a'), new AIMessage('first answer')]), tools: [readTask], system: 's', history: [], userText: 'one', cb: t1.cb });
    expect(t1.started).toEqual(['a']);
    expect(t1.ended).toEqual(['a']);

    const t2 = recorder();
    await runAgentTurn({ model: fakeModel([callTool('b'), new AIMessage('second answer')]), tools: [readTask], system: 's', history, userText: 'two', cb: t2.cb });
    expect(t2.started).toEqual(['b']);
    expect(t2.ended).toEqual(['b']);

    const t3 = recorder();
    await runAgentTurn({ model: fakeModel([new AIMessage('no tools this time')]), tools: [readTask], system: 's', history, userText: 'three', cb: t3.cb });
    expect(t3.started).toEqual([]);
  });

  it(`takes dry_run away after ${MAX_DRY_RUNS} test runs in one turn`, async () => {
    const dryRun = tool(async () => '{"outcome":"completed"}', { name: 'dry_run', description: 'x', schema: z.object({}) });
    const offered: string[][] = [];
    const replies = [1, 2, 3, 4].map((i) => new AIMessage({ content: '', tool_calls: [{ id: `d${i}`, name: 'dry_run', args: {}, type: 'tool_call' }] }));
    const model = {
      bindTools: (ts: { name: string }[]) => ({ invoke: async () => { offered.push(ts.map((t) => t.name)); return replies.shift() ?? new AIMessage('done'); } }),
    } as unknown as ChatOpenAI;
    await runAgentTurn({ model, tools: [readTask, dryRun], system: 's', history: [], userText: 'go', cb: recorder().cb });
    expect(offered.slice(0, MAX_DRY_RUNS).every((names) => names.includes('dry_run'))).toBe(true);
    expect(offered[MAX_DRY_RUNS]).toEqual(['read_task']);
  });
});
