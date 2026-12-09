/** Per-viewer VR settings, remembered in localStorage (in try/catch, as storage can be unavailable). */
const KEY = 'tandemvr.prefs';
export interface VrPrefs {
  dominant: 'left' | 'right';
  pendantOnTable: boolean;
  rotationLock: boolean;
  snapDeg: number;
  seated: boolean;
  heightAdj: number;
  muted: boolean;
  panelsOn: boolean;
  /** Panel positions in stage coordinates: [x, y, z, yaw]. */
  panels: Record<string, [number, number, number, number]>;
}
const DEFAULTS: VrPrefs = { dominant: 'right', pendantOnTable: false, rotationLock: false, snapDeg: 30, seated: false, heightAdj: 0, muted: false, panelsOn: true, panels: {} };
function load(): VrPrefs {
  try { const raw = localStorage.getItem(KEY); if (raw) return { ...DEFAULTS, ...JSON.parse(raw) }; } catch { /* storage unavailable */ }
  return structuredClone(DEFAULTS);
}
export const vrPrefs: VrPrefs = load();
export function saveVrPrefs() { try { localStorage.setItem(KEY, JSON.stringify(vrPrefs)); } catch { /* ignore */ } }
