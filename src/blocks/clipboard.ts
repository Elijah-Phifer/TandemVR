/**
 * Copy / cut / paste many blocks at once (Scratch-style): copying a block takes it **and every block attached
 * below it**; copying a start block ("When Run is pressed" / an arm's lane) takes the whole program under it.
 *
 * - Ctrl/Cmd+C, Ctrl/Cmd+X and Ctrl/Cmd+V use this (Blockly's own shortcuts copy a single block).
 * - Block right-click: "Copy N blocks" and "Duplicate N blocks". Workspace right-click: "Paste N blocks here".
 * The clipboard is Blockly's own, so pasting into another task's program works too.
 */
import * as Blockly from 'blockly';

const HATS = new Set(['program_start', 'lane_start']);
let installed = false;

/** Where a stack copy starts: the block itself, or the first block under a start block. */
function stackHead(b: Blockly.BlockSvg): Blockly.BlockSvg | null {
  return HATS.has(b.type) ? (b.getNextBlock() as Blockly.BlockSvg | null) : b;
}
/** Real blocks (not shadows) in a stack, nested ones included. */
function countStack(head: Blockly.BlockSvg | null): number {
  return head ? head.getDescendants(false).filter((d) => !d.isShadow()).length : 0;
}
/** Real blocks in a serialized block (its nested inputs and the blocks after it; shadows don't count). */
function countState(st: unknown): number {
  const b = st as { inputs?: Record<string, { block?: unknown }>; next?: { block?: unknown } } | undefined;
  if (!b) return 0;
  return 1 + Object.values(b.inputs ?? {}).reduce((n, i) => n + countState(i.block), 0) + countState(b.next?.block);
}
const plural = (n: number) => `${n} block${n === 1 ? '' : 's'}`;
/** Can blocks be added here? (Menus: the right-click itself is a gesture, so only shortcuts also check for drags.) */
const editable = (ws: Blockly.WorkspaceSvg) => !ws.isReadOnly() && !ws.isFlyout;
const focusedBlock = (scope: { focusedNode?: unknown; block?: Blockly.BlockSvg }) =>
  scope.block ?? (scope.focusedNode instanceof Blockly.BlockSvg ? scope.focusedNode : null);

/** Put a block and everything below it on the clipboard. Returns false if there is nothing to copy. */
export function copyStack(block: Blockly.BlockSvg): boolean {
  const head = stackHead(block);
  const data = head?.toCopyData(true);
  if (!head || !data) return false;
  Blockly.clipboard.setLastCopiedData(data);
  Blockly.clipboard.setLastCopiedWorkspace(head.workspace);
  Blockly.clipboard.setLastCopiedLocation(head.getRelativeToSurfaceXY());
  return true;
}

export function installStackClipboard() {
  if (installed) return;
  installed = true;
  const reg = Blockly.ShortcutRegistry.registry;
  const { CTRL, META } = Blockly.utils.KeyCodes;
  const keys = (code: number) => [reg.createSerializedKey(code, [CTRL]), reg.createSerializedKey(code, [META])];
  const replace = (name: string, code: number, callback: (ws: Blockly.WorkspaceSvg, block: Blockly.BlockSvg) => boolean) => {
    if (reg.getRegistry()[name]) reg.unregister(name);
    reg.register({
      name,
      keyCodes: keys(code),
      preconditionFn: (ws, scope) => { const b = focusedBlock(scope); return editable(ws) && !Blockly.Gesture.inProgress() && !!b && !!stackHead(b); },
      callback: (ws, e, _s, scope) => { const b = focusedBlock(scope); if (!b) return false; e.preventDefault(); return callback(ws, b); },
    });
  };
  replace(Blockly.ShortcutItems.names.COPY, Blockly.utils.KeyCodes.C, (_ws, b) => copyStack(b));
  replace(Blockly.ShortcutItems.names.CUT, Blockly.utils.KeyCodes.X, (_ws, b) => {
    const head = stackHead(b);
    if (!head || !head.isDeletable() || !copyStack(b)) return false;
    Blockly.Events.setGroup(true);
    head.dispose(false, true); // takes the blocks below with it
    Blockly.Events.setGroup(false);
    return true;
  });
  // paste: Blockly's own paste already pastes whatever the copy put on the clipboard (the whole stack); keep it.

  const menu = Blockly.ContextMenuRegistry.registry;
  const { BLOCK, WORKSPACE } = Blockly.ContextMenuRegistry.ScopeType;
  menu.register({
    id: 'tandem_copy_stack', scopeType: BLOCK, weight: 1,
    displayText: (s) => { const b = focusedBlock(s)!; const n = countStack(stackHead(b)); return HATS.has(b.type) ? `Copy the whole program (${plural(n)})` : n > 1 ? `Copy ${plural(n)} (this one and everything below)` : 'Copy'; },
    preconditionFn: (s) => { const b = focusedBlock(s); return b && editable(b.workspace) && stackHead(b) ? 'enabled' : 'hidden'; },
    callback: (s) => { const b = focusedBlock(s); if (b) copyStack(b); },
  });
  menu.register({
    id: 'tandem_duplicate_stack', scopeType: BLOCK, weight: 1.5,
    displayText: (s) => `Duplicate ${plural(countStack(stackHead(focusedBlock(s)!)))} (this one and everything below)`,
    preconditionFn: (s) => { const b = focusedBlock(s); return b && editable(b.workspace) && !HATS.has(b.type) && countStack(b) > 1 ? 'enabled' : 'hidden'; },
    callback: (s) => {
      const b = focusedBlock(s);
      const head = b && stackHead(b);
      const data = head?.toCopyData(true);
      if (!head || !data) return;
      const at = head.getRelativeToSurfaceXY();
      Blockly.clipboard.paste(data, head.workspace, new Blockly.utils.Coordinate(at.x + 40, at.y + 40));
    },
  });
  let menuAt: Blockly.utils.Coordinate | null = null;
  menu.register({
    id: 'tandem_paste_here', scopeType: WORKSPACE, weight: 0,
    displayText: () => {
      const data = Blockly.clipboard.getLastCopiedData() as Blockly.clipboard.BlockCopyData | null;
      const n = countState(data?.blockState);
      return n > 1 ? `Paste ${plural(n)} here` : 'Paste here';
    },
    preconditionFn: (s, e) => {
      const ws = s.workspace;
      if (!ws || !editable(ws) || !Blockly.clipboard.getLastCopiedData()) return 'hidden';
      const me = e as MouseEvent;
      menuAt = typeof me.clientX === 'number' ? Blockly.utils.svgMath.screenToWsCoordinates(ws, new Blockly.utils.Coordinate(me.clientX, me.clientY)) : null;
      return 'enabled';
    },
    callback: (s) => {
      const data = Blockly.clipboard.getLastCopiedData();
      if (s.workspace && data) Blockly.clipboard.paste(data, s.workspace, menuAt ?? undefined);
    },
  });
}
