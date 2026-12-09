/**
 * TandemVR: "Enter VR" in the top bar, shown only where immersive VR is available (Quest Browser, or IWER in tests).
 * Imports only the tiny hooks module; the VR layer itself loads on click.
 */
import { useEffect, useState } from 'react';
import { useApp } from '../store';
import { enterVR, isPresenting, xrSupported } from './hooks';

export function EnterVRButton() {
  const [ok, setOk] = useState(false);
  const [busy, setBusy] = useState(false);
  const study = useApp((s) => s.study);
  useEffect(() => { void xrSupported().then(setOk); }, []);
  // desktop study conditions stay on desktop
  if (!ok || (study && !study.vr)) return null;
  return (
    <button className="btn sm aqua" data-testid="enter-vr" disabled={busy || isPresenting()} onClick={() => { setBusy(true); void enterVR().finally(() => setBusy(false)); }}>
      Enter VR
    </button>
  );
}
