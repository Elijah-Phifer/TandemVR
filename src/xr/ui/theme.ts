/** Tandem's Frutiger Aero palette (src/ui/theme.css) for canvas-drawn VR panels. */
export const T = {
  font: "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif",
  mono: "'JetBrains Mono', ui-monospace, Menlo, monospace",
  ink: '#0d2240', ink2: '#3a5372', ink3: '#6b819c',
  line: 'rgba(16,64,128,0.12)', lineStrong: 'rgba(16,64,128,0.22)',
  sky0: '#f5fbff', sky1: '#dff0ff', sky2: '#bfe3ff',
  aqua: '#1a8cff', aquaHi: '#5cc8ff', aquaDeep: '#0b5fc4',
  leaf: '#2fb84a', leafHi: '#8ee86c', amber: '#f5a524', rose: '#ef4b5f', violet: '#8b5cf6', slate: '#64748b',
  glass: 'rgba(255,255,255,0.80)', glassStrong: 'rgba(255,255,255,0.92)', glassEdge: 'rgba(255,255,255,0.95)',
  /** Block category colors, as on desktop (blocks/definitions.ts CATEGORY_COLORS). */
  cat: { motion: '#2d8cf0', gripper: '#12b5a5', signals: '#f39c12', flow: '#8b5cf6', data: '#2fb84a', start: '#1a8cff' } as Record<string, string>,
};
export type Tone = 'aqua' | 'leaf' | 'rose' | 'amber' | 'violet' | 'ghost' | 'slate';
export const TONE: Record<Tone, [string, string]> = {
  aqua: [T.aquaHi, T.aqua], leaf: [T.leafHi, T.leaf], rose: ['#ff8a98', T.rose], amber: ['#ffd27a', T.amber], violet: ['#b79cff', T.violet], slate: ['#a3b1c2', T.slate], ghost: ['#ffffff', '#e6f1fc'],
};
