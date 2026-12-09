/**
 * SPEC-VR §8.2: any program the desktop editor can make round-trips through the VR block editor unchanged:
 * the steps are equal, block ids survive (run highlighting), and blocks steps can't express are kept as they were.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { TASKS } from '../../../src/content';
import { stepsToWorkspaceJson, workspaceJsonToSteps, type Step } from '../../../src/blocks/steps';
import { cloneNode, flatten, fromWorkspace, insertAt, makeNode, moveNode, nodeAt, pathOfId, removeAt, toSteps, toWorkspace } from '../../../src/xr/model';

const scenarios = JSON.parse(readFileSync(new URL('../../fixtures/mock-llm/scenarios.json', import.meta.url), 'utf8'));
type BJ = Record<string, unknown>;
const ids = (json: unknown): string[] => {
  const out: string[] = [];
  const walk = (b: BJ | undefined) => {
    for (; b; b = (b.next as { block?: BJ } | undefined)?.block) {
      if (b.id) out.push(String(b.id));
      for (const inp of Object.values((b.inputs ?? {}) as Record<string, { block?: BJ }>)) walk(inp?.block);
    }
  };
  for (const b of ((json as { blocks: { blocks: BJ[] } }).blocks.blocks)) walk(b);
  return out;
};
function roundTrip(json: object) {
  const model = fromWorkspace(json, workspaceJsonToSteps);
  const back = toWorkspace(model);
  expect(workspaceJsonToSteps(back)).toEqual(workspaceJsonToSteps(json));
  // every block id of the main stack is kept (highlighting maps through them)
  const before = ids(json).filter((x) => x !== 'start');
  const after = new Set(ids(back));
  for (const id of before) expect(after.has(id)).toBe(true);
  // and a second trip is stable
  expect(toWorkspace(fromWorkspace(back, workspaceJsonToSteps))).toEqual(back);
  return { model, back };
}

const programs: [string, Step[]][] = [];
for (const t of Object.values(TASKS)) if (t.starter?.steps) programs.push([`starter ${t.id}`, t.starter.steps as Step[]]);
programs.push(['agent fix (mock)', scenarios.fixtures.FIX_STEPS]);
programs.push(['nested loops + expressions', [
  { home: true, speed: 40 },
  { forEach: 'layer', from: 0, to: 1, do: [{ forEach: 'row', from: 0, to: 1, do: [{ moveOffset: 'pick', dx: 0, dy: 'row * 70', dz: '(layer * 50) + 10', mode: 'linear', speed: 30 }] }] },
  { ifInput: 'part_present', value: true, do: [{ gripper: 'close' }], else: [{ wait: 1 }] },
  { ifHolding: true, do: [{ log: 'got it' }] },
  { repeat: 3, do: [{ setOutput: 'conveyor_run', value: true }, { waitInput: 'part_present', value: true, timeoutSec: 5 }] },
  { note: 'done' },
]]);

describe('VR block editor round trip', () => {
  for (const [name, steps] of programs) {
    it(name, () => {
      if (!Array.isArray(steps)) throw new Error(`no steps for ${name}`);
      const { model } = roundTrip(stepsToWorkspaceJson(steps));
      expect(toSteps(model.nodes)).toEqual(workspaceJsonToSteps(stepsToWorkspaceJson(steps)));
    });
  }

  it('keeps blocks steps cannot express (while, generic if, disabled blocks, stray blocks)', () => {
    const json = stepsToWorkspaceJson([{ home: true }, { gripper: 'open' }, { move: 'P1' }]) as { blocks: { blocks: BJ[] } };
    const start = json.blocks.blocks[0];
    const first = (start.next as { block: BJ }).block;
    const second = (first.next as { block: BJ }).block;
    const whileBlock: BJ = { type: 'controls_whileUntil', id: 'w1', fields: { MODE: 'WHILE' }, inputs: { BOOL: { block: { type: 'logic_boolean', id: 'lb', fields: { BOOL: 'TRUE' } } }, DO: { block: { type: 'gripper_close', id: 'gc' } } } };
    const disabled: BJ = { type: 'flow_wait', id: 'dw', enabled: false, fields: { SEC: 2 } };
    whileBlock.next = { block: disabled };
    disabled.next = second.next;
    second.next = { block: whileBlock };
    json.blocks.blocks.push({ type: 'flow_log', id: 'stray', x: 400, y: 40, inputs: { MSG: { shadow: { type: 'text', fields: { TEXT: 'x' } } } } });
    const { model, back } = roundTrip(json);
    const raw = flatten(model.nodes).filter((f) => 'raw' in f.node.step).map((f) => f.node.id);
    expect(raw).toEqual(['w1', 'dw']);
    const s = JSON.stringify(back);
    expect(s).toContain('"controls_whileUntil"');
    expect(s).toContain('"enabled":false');
    expect(s).toContain('"stray"');
  });

  it('edits: insert, move, duplicate, delete', () => {
    const model = fromWorkspace(stepsToWorkspaceJson([{ home: true }, { repeat: 2, do: [{ gripper: 'open' }] }, { gripper: 'close' }]), workspaceJsonToSteps);
    let n = insertAt(model.nodes, [1, 'do', 1], makeNode({ wait: 1 }));
    expect(toSteps(n)).toEqual([{ home: true, speed: 50 }, { repeat: 2, do: [{ gripper: 'open' }, { wait: 1 }] }, { gripper: 'close' }]);
    n = moveNode(n, [2], [1, 'do', 0]);
    expect(toSteps(n)[1]).toEqual({ repeat: 2, do: [{ gripper: 'close' }, { gripper: 'open' }, { wait: 1 }] });
    n = moveNode(n, [0], [2]); // move home to after the loop (index is in the tree before the move)
    expect(toSteps(n).map((s) => Object.keys(s)[0])).toEqual(['repeat', 'home']);
    expect(moveNode(n, [0], [0, 'do', 0])).toBe(n); // not into itself
    const dup = cloneNode(nodeAt(n, [0])!);
    expect(dup.id).not.toBe(nodeAt(n, [0])!.id);
    n = removeAt(insertAt(n, [1], dup), [0]);
    expect(toSteps(n)[0]).toEqual({ repeat: 2, do: [{ gripper: 'close' }, { gripper: 'open' }, { wait: 1 }] });
    expect(pathOfId(n, dup.do![1].id)).toEqual([0, 'do', 1]);
  });
});
