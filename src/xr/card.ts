/**
 * Plain-DOM cards for the VR route (no React, so the app's tree is untouched):
 * - `?vr`: a centered "Enter VR" card over the app (or a message when this browser can't do VR).
 * - After a study VR session ends (headset off, Meta button): "Return to VR" (SPEC-VR §11.4).
 */
import { enterVR, isPresenting, xrSupported } from './hooks';

let el: HTMLDivElement | null = null;
function card(title: string, body: string, button: string | null, onClick?: () => void): void {
  el?.remove();
  el = document.createElement('div');
  el.className = 'modal-backdrop';
  el.style.cssText = 'position:fixed;inset:0;display:grid;place-items:center;z-index:9000;background:rgba(10,30,60,0.35);backdrop-filter:blur(4px)';
  el.dataset.testid = 'vr-card';
  const box = document.createElement('div');
  box.className = 'glass';
  box.style.cssText = 'padding:28px 32px;border-radius:20px;max-width:440px;text-align:center';
  const h = document.createElement('h2'); h.textContent = title;
  const p = document.createElement('p'); p.textContent = body; p.style.margin = '10px 0 18px';
  box.append(h, p);
  if (button && onClick) {
    const b = document.createElement('button');
    b.className = 'btn lg aqua'; b.textContent = button; b.dataset.testid = 'vr-card-enter';
    b.onclick = () => { b.disabled = true; void enterVR().then(() => { if (isPresenting()) hideCard(); }).finally(() => { b.disabled = false; }); };
    box.append(b);
  }
  const close = document.createElement('button');
  close.className = 'btn sm ghost'; close.textContent = 'Stay on this screen'; close.style.marginLeft = '8px';
  close.onclick = () => hideCard();
  if (button) box.append(close);
  el.append(box);
  el.addEventListener('click', (e) => { if (e.target === el && !button) hideCard(); });
  document.body.append(el);
}
export function hideCard() { el?.remove(); el = null; }
/**
 * After a permission prompt the Enter VR press no longer counts as a click, and browsers only start VR from one.
 * Everything is allowed by now, so one more press goes straight in.
 */
export function showReadyCard(mic: 'ok' | 'refused' | 'unused') {
  card(mic === 'refused' ? 'Microphone not allowed' : 'Ready for VR',
    mic === 'refused'
      ? 'Voice questions will be off in VR; you can type with the virtual keyboard instead. To use voice, allow the microphone for this site and press Enter VR again.'
      : 'Thanks, everything VR needs is allowed, so nothing will interrupt you in the headset. Press Enter VR to go in.',
    mic === 'refused' ? 'Enter VR without voice' : 'Enter VR', () => undefined);
}

export async function mountVrCard() {
  if (await xrSupported()) card('Tandem in VR', 'Program the robot cell with your hands, standing next to it. Put on your headset and press Enter VR.', 'Enter VR', () => undefined);
  else card('VR is not available here', 'Open this page in the Meta Quest browser on a Quest 3 or 3S to use Tandem in VR. You can keep using the desktop version in the meantime.', null);
}
export function showReturnCard() {
  card('Return to VR', 'Your session is paused. Put your headset back on and press Return to VR to continue where you left off.', 'Return to VR', () => undefined);
}
