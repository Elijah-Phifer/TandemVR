/**
 * The VR block editor's program model (SPEC-VR §8.2): the steps format (`blocks/steps.ts`) as a tree whose nodes keep
 * the Blockly block id (for run highlighting through `__hl(id)`) and, for blocks steps can't express (while, generic if,
 * disabled blocks), the original block JSON, so any desktop program round-trips through VR unchanged.
 * Pure: no three.js, no store.
 */
import { stepsToWorkspaceJson, type Step } from '../blocks/steps';

type BJ = Record<string, unknown>;
export interface VNode {
  id: string;
  /** The step this block is. `raw` nodes (blocks steps can't express) carry their original JSON in `json`. */
  step: Step;
  json?: BJ;
  /** Nested bodies of Repeat / For / If blocks. */
  do?: VNode[];
  else?: VNode[];
}
export interface VProgram {
  nodes: VNode[];
  /** Everything in the workspace that isn't the main stack (stray blocks, other hats), kept as is. */
  extraTop: BJ[];
  variables: { name: string; id: string }[];
}

const CONTAINERS: Record<string, ['do' | 'else', string][]> = {
  controls_repeat_ext: [['do', 'DO']], controls_for: [['do', 'DO']],
  io_if: [['do', 'DO'], ['else', 'ELSE']], gripper_if_holding: [['do', 'DO'], ['else', 'ELSE']],
};

/** Workspace JSON → model. Steps are read by the same rules as `workspaceJsonToSteps`. */
export function fromWorkspace(json: unknown, toSteps: (j: unknown) => Step[]): VProgram {
  const j = (json ?? {}) as { blocks?: { blocks?: BJ[] }; variables?: { name: string; id: string }[] };
  const tops = j.blocks?.blocks ?? [];
  const start = tops.find((b) => b.type === 'program_start');
  const variables = j.variables ?? [];
  const walk = (first: BJ | undefined): VNode[] => {
    const out: VNode[] = [];
    for (let b = first; b; b = (b.next as { block?: BJ } | undefined)?.block) {
      const type = String(b.type);
      const known = b.enabled !== false && (type in CONTAINERS || !isRaw(b, toSteps, variables));
      if (!known) { out.push({ id: String(b.id ?? ''), step: { raw: type }, json: stripNext(b) }); continue; }
      const [step] = toSteps({ blocks: { blocks: [{ type: 'program_start', next: { block: { ...stripNext(b), ...emptyBodies(b) } } }] }, variables });
      const node: VNode = { id: String(b.id ?? ''), step };
      for (const [k, input] of CONTAINERS[type] ?? []) node[k] = walk(((b.inputs ?? {}) as Record<string, { block?: BJ }>)[input]?.block);
      out.push(node);
    }
    return out;
  };
  return { nodes: walk((start?.next as { block?: BJ } | undefined)?.block), extraTop: tops.filter((b) => b !== start), variables };
}
function stripNext(b: BJ): BJ { const { next: _n, ...rest } = b; void _n; return rest; }
/** A container with its bodies emptied (they are walked separately). */
function emptyBodies(b: BJ): BJ {
  const inputs = { ...((b.inputs ?? {}) as Record<string, unknown>) };
  for (const [, input] of CONTAINERS[String(b.type)] ?? []) delete inputs[input];
  return { inputs };
}
function isRaw(b: BJ, toSteps: (j: unknown) => Step[], variables: unknown[]): boolean {
  const [s] = toSteps({ blocks: { blocks: [{ type: 'program_start', next: { block: stripNext(b) } }] }, variables });
  return !s || 'raw' in s;
}

/** Model → steps (raw nodes become `{raw}` steps; containers get their bodies back). */
export function toSteps(nodes: VNode[]): Step[] {
  return nodes.map((n) => {
    const s = { ...n.step } as Record<string, unknown>;
    if (n.do) s.do = toSteps(n.do);
    if (n.else) { const e = toSteps(n.else); if (e.length || 'else' in n.step) s.else = e; else delete s.else; }
    return s as Step;
  });
}

/**
 * Model → workspace JSON for the shared store. Steps go through `stepsToWorkspaceJson` (the agent's path), then each
 * block gets back its id, and raw nodes their original JSON, so highlighting and unknown blocks survive edits.
 */
export function toWorkspace(p: VProgram): object {
  const ws = stepsToWorkspaceJson(toSteps(p.nodes)) as { blocks: { blocks: BJ[] }; variables: { name: string; id: string }[] };
  // variables: keep the ids the program already had, so variables_get blocks inside raw JSON still resolve
  const byName = new Map(p.variables.map((v) => [v.name, v.id]));
  const remap = new Map<string, string>();
  for (const v of ws.variables) { const keep = byName.get(v.name); if (keep) { remap.set(v.id, keep); v.id = keep; } }
  for (const v of p.variables) if (!ws.variables.some((x) => x.name === v.name)) ws.variables.push(v);
  const start = ws.blocks.blocks[0];
  const fix = (first: BJ | undefined, nodes: VNode[]): BJ | undefined => {
    let b = first;
    let head = first;
    let prev: BJ | null = null;
    for (const n of nodes) {
      if (!b) break;
      const next = (b.next as { block?: BJ } | undefined)?.block;
      let cur = b;
      if (n.json) {
        cur = { ...n.json, ...(next ? { next: { block: next } } : {}) };
        if (prev) prev.next = { block: cur }; else head = cur;
      } else {
        if (n.id) cur.id = n.id;
        renameVars(cur, remap);
        const inputs = (cur.inputs ?? {}) as Record<string, { block?: BJ }>;
        for (const [k, input] of CONTAINERS[String(cur.type)] ?? []) {
          const kids = n[k];
          if (kids && inputs[input]?.block) inputs[input].block = fix(inputs[input].block, kids);
        }
      }
      prev = cur;
      b = next;
    }
    return head;
  };
  const first = (start.next as { block?: BJ } | undefined)?.block;
  if (first) start.next = { block: fix(first, p.nodes) };
  ws.blocks.blocks.push(...p.extraTop);
  return ws;
}
function renameVars(b: BJ, remap: Map<string, string>) {
  const f = b.fields as Record<string, unknown> | undefined;
  const v = f?.VAR as { id?: string } | undefined;
  if (v?.id && remap.has(v.id)) v.id = remap.get(v.id);
  const bodies = new Set((CONTAINERS[String(b.type)] ?? []).map(([, name]) => name));
  for (const [name, inp] of Object.entries((b.inputs ?? {}) as Record<string, { block?: BJ }>)) if (inp?.block && !bodies.has(name)) renameVars(inp.block, remap);
}

// ---------------------------------------------------------------- editing (immutable; paths address nodes)
/** A position in the tree: indexes, with 'do' / 'else' between levels, e.g. [2, 'do', 0]. */
export type Path = (number | 'do' | 'else')[];
let nid = 0;
export const newId = () => `vr_${(++nid).toString(36)}_${Math.random().toString(36).slice(2, 7)}`;

function listAt(nodes: VNode[], parent: Path): VNode[] {
  let list = nodes;
  for (let i = 0; i < parent.length; i += 2) {
    const n = list[parent[i] as number];
    const k = parent[i + 1] as 'do' | 'else';
    if (!n) return [];
    list = n[k] ?? [];
  }
  return list;
}
export function nodeAt(nodes: VNode[], path: Path): VNode | undefined {
  return listAt(nodes, path.slice(0, -1))[path[path.length - 1] as number];
}
/** Apply `fn` to the list at `parent` and return a new tree. */
function editList(nodes: VNode[], parent: Path, fn: (l: VNode[]) => VNode[]): VNode[] {
  if (!parent.length) return fn(nodes.slice());
  const [i, k, ...rest] = parent as [number, 'do' | 'else', ...Path];
  return nodes.map((n, j) => (j === i ? { ...n, [k]: editList(n[k] ?? [], rest, fn) } : n));
}
export function insertAt(nodes: VNode[], path: Path, node: VNode): VNode[] {
  const parent = path.slice(0, -1), idx = path[path.length - 1] as number;
  return editList(nodes, parent, (l) => { l.splice(Math.max(0, Math.min(idx, l.length)), 0, node); return l; });
}
export function removeAt(nodes: VNode[], path: Path): VNode[] {
  const parent = path.slice(0, -1), idx = path[path.length - 1] as number;
  return editList(nodes, parent, (l) => { l.splice(idx, 1); return l; });
}
export function replaceAt(nodes: VNode[], path: Path, node: VNode): VNode[] {
  const parent = path.slice(0, -1), idx = path[path.length - 1] as number;
  return editList(nodes, parent, (l) => { l[idx] = node; return l; });
}
/** Move a node; `to` is a path in the tree as it is before the move. */
export function moveNode(nodes: VNode[], from: Path, to: Path): VNode[] {
  const n = nodeAt(nodes, from);
  if (!n) return nodes;
  // inserting into its own subtree is not allowed
  if (to.length > from.length && from.every((x, i) => to[i] === x)) return nodes;
  const fp = from.slice(0, -1), tp = to.slice(0, -1);
  let idx = to[to.length - 1] as number;
  const sameList = fp.length === tp.length && fp.every((x, i) => x === tp[i]);
  if (sameList && (from[from.length - 1] as number) < idx) idx--;
  // removing `from` shifts later siblings on the path to `to`
  const adjusted = to.slice(0, -1);
  if (fp.length < adjusted.length && fp.every((x, i) => adjusted[i] === x) && (adjusted[fp.length] as number) > (from[from.length - 1] as number)) {
    adjusted[fp.length] = (adjusted[fp.length] as number) - 1;
  }
  return insertAt(removeAt(nodes, from), [...adjusted, idx], n);
}
/** Deep copy with fresh ids (Duplicate). */
export function cloneNode(n: VNode): VNode {
  return { ...n, id: newId(), json: n.json ? reid(structuredClone(n.json)) : undefined, do: n.do?.map(cloneNode), else: n.else?.map(cloneNode) };
}
function reid(b: BJ): BJ {
  if (b.id) b.id = newId();
  for (const inp of Object.values((b.inputs ?? {}) as Record<string, { block?: BJ }>)) if (inp?.block) reid(inp.block);
  if ((b.next as { block?: BJ } | undefined)?.block) reid((b.next as { block: BJ }).block);
  return b;
}
/** A fresh node for a palette step (containers start with empty bodies). */
export function makeNode(step: Step): VNode {
  const n: VNode = { id: newId(), step };
  if ('repeat' in step || 'forEach' in step) n.do = [];
  if ('ifInput' in step || 'ifHolding' in step) { n.do = []; n.else = []; }
  return n;
}
/** Every node with its path, depth-first in program order (for drawing and highlighting). */
export function flatten(nodes: VNode[], base: Path = [], depth = 0): { node: VNode; path: Path; depth: number; branch?: 'do' | 'else' }[] {
  const out: { node: VNode; path: Path; depth: number; branch?: 'do' | 'else' }[] = [];
  nodes.forEach((n, i) => {
    const p = [...base, i];
    out.push({ node: n, path: p, depth });
    if (n.do) out.push(...flatten(n.do, [...p, 'do'], depth + 1));
    if (n.else && ('ifInput' in n.step || 'ifHolding' in n.step)) out.push(...flatten(n.else, [...p, 'else'], depth + 1).map((x) => (x.depth === depth + 1 ? { ...x, branch: 'else' as const } : x)));
  });
  return out;
}
/** The path of the node with this block id, if any. */
export function pathOfId(nodes: VNode[], id: string): Path | null {
  for (const f of flatten(nodes)) if (f.node.id === id) return f.path;
  return null;
}

// ---------------------------------------------------------------- labels
export type Category = 'motion' | 'gripper' | 'signals' | 'flow' | 'data';
export function categoryOf(s: Step): Category {
  if ('home' in s || 'move' in s || 'moveOffset' in s) return 'motion';
  if ('gripper' in s || 'ifHolding' in s) return 'gripper';
  if ('waitInput' in s || 'setOutput' in s || 'ifInput' in s) return 'signals';
  if ('log' in s || 'note' in s) return 'data';
  return 'flow';
}
/** The text on a block card (same words as the desktop blocks). */
export function labelOf(s: Step): string {
  if ('home' in s) return 'Go home';
  if ('move' in s) return `${s.mode === 'linear' ? 'Move straight to' : 'Move to'} ${s.move || '(pick a position)'}`;
  if ('moveOffset' in s) return `Move to ${s.moveOffset || '?'} offset by (${s.dx ?? 0}, ${s.dy ?? 0}, ${s.dz ?? 0}) mm`;
  if ('gripper' in s) return s.gripper === 'open' ? 'Open gripper' : 'Close gripper';
  if ('waitInput' in s) return `Wait until ${s.waitInput || '?'} is ${String(s.value)}`;
  if ('setOutput' in s) return `Set ${s.setOutput || '?'} to ${String(s.value)}`;
  if ('wait' in s) return `Wait ${s.wait} s`;
  if ('repeat' in s) return `Repeat ${s.repeat} times`;
  if ('forEach' in s) return `Count ${s.forEach} from ${s.from} to ${s.to}`;
  if ('ifInput' in s) return `If ${s.ifInput || '?'} is ${String(s.value)}`;
  if ('ifHolding' in s) return 'If holding a part';
  if ('log' in s) return `Log "${s.log}"`;
  if ('note' in s) return `Note: ${s.note}`;
  if ('raw' in s) return `${s.raw.replace(/_/g, ' ')} (edit on desktop)`;
  return 'Block';
}
