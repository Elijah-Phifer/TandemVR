/**
 * Dev / E2E only: `?iwer` installs IWER's emulated Quest 3 (SPEC-VR §16) before the app boots, and exposes
 * `window.__tandemXR` so Playwright can move the headset and controllers and press buttons.
 */
import { XRDevice, metaQuest3 } from 'iwer';
import * as THREE from 'three';

export async function installIwer() {
  const device = new XRDevice(metaQuest3, { stereoEnabled: false });
  device.installRuntime({ forceInstall: true }); // desktop Chromium exposes a native navigator.xr without VR support
  const ctl = (h: 'left' | 'right') => device.controllers[h]!;
  const api = {
    device,
    /** Headset pose in the local-floor space (meters, Y-up). */
    head(x: number, y: number, z: number) { device.position.set(x, y, z); },
    /** Controller pose in local-floor space, optionally aimed by yaw/pitch (radians). */
    hand(h: 'left' | 'right', x: number, y: number, z: number, pitch = 0, yaw = 0) {
      const c = ctl(h);
      c.position.set(x, y, z);
      const cy = Math.cos(yaw / 2), sy = Math.sin(yaw / 2), cp = Math.cos(pitch / 2), sp = Math.sin(pitch / 2);
      c.quaternion.set(sp * cy, cp * sy, -sp * sy, cp * cy);
    },
    button(h: 'left' | 'right', id: string, v: number) { ctl(h).updateButtonValue(id, v); },
    stick(h: 'left' | 'right', x: number, y: number) { ctl(h).updateAxes('thumbstick', x, y); },
    /** The running VR app (for assertions), loaded lazily. */
    async app() { return (await import('../index')).vrApp(); },
    /** World point (Tandem, Z-up) → the XR local-floor space the controllers live in (the rig's dolly frame). */
    async toFloor(x: number, y: number, z: number): Promise<[number, number, number]> {
      const a = await api.app(); if (!a) throw new Error('not in VR');
      a.rig.stage.updateMatrixWorld(true);
      return a.rig.dolly.worldToLocal(new THREE.Vector3(x, y, z)).toArray() as [number, number, number];
    },
    /** Where a panel widget is, in local-floor space, plus a point 30 cm in front of it (null if not drawn). */
    async widget(panelId: string, hitId: string): Promise<{ at: number[]; from: number[] } | null> {
      const a = await api.app(); if (!a) throw new Error('not in VR');
      const p = a.panels.find((x) => x.id === panelId);
      const h = p?.hits.find((x) => x.id === hitId);
      if (!p || !h || !p.group.visible) return null;
      a.rig.stage.updateMatrixWorld(true);
      const u = (h.x + h.w / 2) / p.W, v = (h.y + h.h / 2) / p.H;
      let local: THREE.Vector3, normal: THREE.Vector3;
      if (p.curved) {
        const R = p.curved, th = p.wM / R, theta = Math.PI - th / 2 + (1 - u) * th;
        local = new THREE.Vector3(R * Math.sin(theta), (0.5 - v) * p.hM, R * Math.cos(theta) + R);
        normal = new THREE.Vector3(0, local.y, R).sub(local).normalize();
      } else { local = new THREE.Vector3((u - 0.5) * p.wM, (0.5 - v) * p.hM, 0); normal = new THREE.Vector3(0, 0, 1); }
      const at = p.mesh.localToWorld(local.clone());
      const from = p.mesh.localToWorld(local.clone().addScaledVector(normal, 0.3));
      return { at: a.rig.dolly.worldToLocal(at).toArray(), from: a.rig.dolly.worldToLocal(from).toArray() };
    },
    /** Point a controller from `from` at `at` (both local-floor). */
    aim(h: 'left' | 'right', from: number[], at: number[]) {
      const c = ctl(h);
      const dir = new THREE.Vector3(at[0] - from[0], at[1] - from[1], at[2] - from[2]).normalize();
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, -1), dir);
      c.position.set(from[0], from[1], from[2]);
      c.quaternion.set(q.x, q.y, q.z, q.w);
    },
  };
  (window as unknown as { __tandemXR: typeof api }).__tandemXR = api;
}
