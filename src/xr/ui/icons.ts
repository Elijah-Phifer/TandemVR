/**
 * Icons for canvas panels: the same 24x24 SVG path data as the desktop icons (src/ui/icons.tsx), drawn with Path2D.
 * No emojis in UI text (CLAUDE.md).
 */
const S = (d: string | string[], fill = false) => ({ d: Array.isArray(d) ? d : [d], fill });
export const ICON = {
  play: S('M7 4.8v14.4c0 .8.9 1.3 1.6.9l11.5-7.2c.6-.4.6-1.4 0-1.8L8.6 3.9C7.9 3.5 7 4 7 4.8z', true),
  pause: S(['M8 5v14', 'M16 5v14']),
  step: S(['M6 5l8 7-8 7', 'M18 5v14']),
  grade: S(['M9 4h6v3H9z', 'M9 5.5H6.5a1 1 0 0 0-1 1V20a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1V6.5a1 1 0 0 0-1-1H15', 'M9 14l2 2 4-4']),
  stop: S('M8.5 6h7A2.5 2.5 0 0 1 18 8.5v7a2.5 2.5 0 0 1-2.5 2.5h-7A2.5 2.5 0 0 1 6 15.5v-7A2.5 2.5 0 0 1 8.5 6z', true),
  reset: S(['M3 12a9 9 0 1 0 3-6.7', 'M3 4v5h5']),
  home: S(['M3 11l9-7 9 7', 'M5 10v10h14V10']),
  hand: S(['M8 13V5.5a1.5 1.5 0 0 1 3 0V12', 'M11 11.5V4a1.5 1.5 0 0 1 3 0v8', 'M14 11V5.5a1.5 1.5 0 0 1 3 0V13', 'M17 9.5a1.5 1.5 0 0 1 3 0V15a7 7 0 0 1-7 7h-1.5a6 6 0 0 1-4.6-2.2L4 16.5a1.6 1.6 0 0 1 2.3-2.2L8 16']),
  target: S(['M12 2v4', 'M12 18v4', 'M2 12h4', 'M18 12h4', 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z']),
  eye: S(['M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z', 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z']),
  check: S('M5 12.5l4.5 4.5L19 7.5'),
  x: S(['M6 6l12 12', 'M18 6L6 18']),
  trash: S(['M4 7h16', 'M9 7V4h6v3', 'M6 7l1 13h10l1-13']),
  edit: S(['M4 20h4L19 9l-4-4L4 16z', 'M13.5 6.5l4 4']),
  plus: S(['M12 5v14', 'M5 12h14']),
  minus: S('M5 12h14'),
  go: S(['M5 12h14', 'M13 6l6 6-6 6']),
  back: S(['M19 12H5', 'M11 6l-6 6 6 6']),
  up: S(['M12 19V5', 'M6 11l6-6 6 6']),
  down: S(['M12 5v14', 'M6 13l6 6 6-6']),
  left: S(['M15 6l-6 6 6 6']),
  right: S(['M9 6l6 6-6 6']),
  timer: S(['M12 8v5l3 2', 'M9 2h6', 'M12 22a8 8 0 1 0 0-16 8 8 0 0 0 0 16z']),
  grip: S(['M8 3v6a4 4 0 0 0 8 0V3', 'M12 13v8', 'M8 21h8']),
  code: S(['M8 7l-5 5 5 5', 'M16 7l5 5-5 5']),
  blocks: S(['M4 4h7v7H4z', 'M13 4h7v7h-7z', 'M4 13h7v7H4z', 'M13 13h7v7h-7z']),
  joystick: S(['M12 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6z', 'M12 9v6', 'M5 15h14v5H5z']),
  plug: S(['M9 2v6', 'M15 2v6', 'M6 8h12v4a6 6 0 0 1-12 0z', 'M12 18v4']),
  terminal: S(['M4 5h16v14H4z', 'M7 10l3 2-3 2', 'M12 15h5']),
  gear: S(['M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z', 'M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z']),
  flag: S(['M5 21V4', 'M5 4h11l-2 4 2 4H5']),
  mic: S(['M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3z', 'M5 11a7 7 0 0 0 14 0', 'M12 18v3']),
  speaker: S(['M4 9h4l5-4v14l-5-4H4z', 'M16 9a4 4 0 0 1 0 6', 'M18.5 6.5a8 8 0 0 1 0 11']),
  mute: S(['M4 9h4l5-4v14l-5-4H4z', 'M16 9l5 6', 'M21 9l-5 6']),
  sparkle: S(['M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z']),
  send: S('M3.4 20.4l17.5-7.5c.8-.4.8-1.5 0-1.8L3.4 3.6c-.7-.3-1.4.3-1.3 1l1.2 6.1c.1.4.4.7.8.8L12 12l-7.9.5c-.4 0-.7.4-.8.8l-1.2 6.1c-.1.7.6 1.3 1.3 1z', true),
  keyboard: S(['M3 6h18v12H3z', 'M7 10h.01', 'M11 10h.01', 'M15 10h.01', 'M7 14h10']),
  copy: S(['M8 8h12v12H8z', 'M4 16V4h12']),
  undo: S(['M9 14L4 9l5-5', 'M4 9h11a5 5 0 0 1 0 10h-3']),
  redo: S(['M15 14l5-5-5-5', 'M20 9H9a5 5 0 0 0 0 10h3']),
  move: S(['M12 3v18', 'M3 12h18', 'M8 7l4-4 4 4', 'M8 17l4 4 4-4']),
  teleport: S(['M12 21s-6-5.5-6-10a6 6 0 0 1 12 0c0 4.5-6 10-6 10z', 'M12 9a2 2 0 1 0 0 4 2 2 0 0 0 0-4z']),
  recenter: S(['M12 3v4', 'M12 17v4', 'M3 12h4', 'M17 12h4', 'M12 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4z']),
  exit: S(['M15 4h4a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-4', 'M10 17l-5-5 5-5', 'M5 12h11']),
  users: S(['M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z', 'M2 21v-1a7 7 0 0 1 14 0v1', 'M17 3a4 4 0 0 1 0 8', 'M22 21v-1a7 7 0 0 0-4-6.3']),
  swap: S(['M7 4L3 8l4 4', 'M3 8h14', 'M17 20l4-4-4-4', 'M21 16H7']),
  pin: S(['M12 17v5', 'M8 3h8l-1 6 3 4H6l3-4z']),
  chair: S(['M6 3v10h12', 'M6 13v8', 'M18 13v8', 'M6 9h12']),
  info: S(['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z', 'M12 16v-4', 'M12 8h.01']),
  chat: S('M4 5h16v11H9l-5 4z'),
  repeat: S(['M17 2l4 4-4 4', 'M3 11V9a3 3 0 0 1 3-3h15', 'M7 22l-4-4 4-4', 'M21 13v2a3 3 0 0 1-3 3H3']),
  clock: S(['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z', 'M12 7v5l3 2']),
  note: S(['M5 4h14v16H5z', 'M8 9h8', 'M8 13h8', 'M8 17h5']),
  signal: S(['M5 12h3l2-6 4 12 2-6h3']),
};
export type IconName = keyof typeof ICON;

const cache = new Map<string, Path2D[]>();
export function drawIcon(ctx: CanvasRenderingContext2D, name: IconName, x: number, y: number, size: number, color: string) {
  const ic = ICON[name];
  let paths = cache.get(name);
  if (!paths) { paths = ic.d.map((d) => new Path2D(d)); cache.set(name, paths); }
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 24, size / 24);
  ctx.lineWidth = 2.2;
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.strokeStyle = color; ctx.fillStyle = color;
  for (const p of paths) { if (ic.fill) ctx.fill(p); else ctx.stroke(p); }
  ctx.restore();
}
