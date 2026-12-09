/**
 * A simple virtual room around the cell (SPEC-VR §3 V3, §6): a soft sky-blue rotunda, a floor with a faint grid,
 * and a few glossy bubbles high up, matching Tandem's Frutiger Aero look. Added only while in VR.
 * Also tunes the renderer for Quest (fixed foveation, smaller shadow map).
 */
import * as THREE from 'three';
import { FLOOR_Z } from './rig';

function wallTexture() {
  const c = document.createElement('canvas'); c.width = 8; c.height = 512;
  const g = c.getContext('2d')!;
  const grd = g.createLinearGradient(0, 0, 0, 512);
  grd.addColorStop(0, '#9fd3ff'); grd.addColorStop(0.45, '#dff0ff'); grd.addColorStop(0.8, '#f5fbff'); grd.addColorStop(1, '#ffffff');
  g.fillStyle = grd; g.fillRect(0, 0, 8, 512);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function floorTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 1024;
  const g = c.getContext('2d')!;
  const grd = g.createRadialGradient(512, 512, 40, 512, 512, 512);
  grd.addColorStop(0, '#ffffff'); grd.addColorStop(0.6, '#eef6fd'); grd.addColorStop(1, '#d8eafb');
  g.fillStyle = grd; g.fillRect(0, 0, 1024, 1024);
  g.strokeStyle = 'rgba(26,140,255,0.10)'; g.lineWidth = 2;
  for (let i = 0; i <= 1024; i += 64) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 1024); g.stroke(); g.beginPath(); g.moveTo(0, i); g.lineTo(1024, i); g.stroke(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

export class Room {
  readonly group = new THREE.Group();
  private restore: (() => void)[] = [];
  constructor(scene: THREE.Scene, renderer: THREE.WebGLRenderer, center: THREE.Vector3) {
    this.group.name = 'xr-room';
    const R = 7.5, H = 5;
    const wall = new THREE.Mesh(new THREE.CylinderGeometry(R, R, H, 64, 1, true), new THREE.MeshBasicMaterial({ map: wallTexture(), side: THREE.BackSide, toneMapped: false }));
    wall.rotation.x = Math.PI / 2; // Z-up world
    wall.position.set(center.x, center.y, FLOOR_Z + H / 2 - 0.01);
    const floor = new THREE.Mesh(new THREE.CircleGeometry(R, 64), new THREE.MeshBasicMaterial({ map: floorTexture(), toneMapped: false }));
    floor.position.set(center.x, center.y, FLOOR_Z - 0.004);
    floor.name = 'xr-floor';
    const ceiling = new THREE.Mesh(new THREE.CircleGeometry(R, 64), new THREE.MeshBasicMaterial({ color: '#cfe8ff', side: THREE.BackSide, toneMapped: false }));
    ceiling.position.set(center.x, center.y, FLOOR_Z + H - 0.02);
    // a skirting band at the foot of the wall
    const band = new THREE.Mesh(new THREE.CylinderGeometry(R - 0.02, R - 0.02, 0.12, 64, 1, true), new THREE.MeshBasicMaterial({ color: '#bfe3ff', side: THREE.BackSide, toneMapped: false }));
    band.rotation.x = Math.PI / 2; band.position.set(center.x, center.y, FLOOR_Z + 0.06);
    this.group.add(wall, floor, ceiling, band);
    // decorative glossy bubbles (static, cheap)
    const bubbleMat = new THREE.MeshStandardMaterial({ color: '#bfe6ff', roughness: 0.15, metalness: 0.1, transparent: true, opacity: 0.45 });
    const bubbleGeo = new THREE.SphereGeometry(1, 20, 14);
    const spots: [number, number, number, number][] = [[-3.5, 4.2, 2.8, 0.35], [4.6, 2.5, 3.2, 0.5], [2.2, -5.2, 2.4, 0.28], [-5.1, -2.4, 3.4, 0.42], [0.5, 6.1, 3.6, 0.3]];
    for (const [x, y, z, s] of spots) { const b = new THREE.Mesh(bubbleGeo, bubbleMat); b.position.set(center.x + x, center.y + y, FLOOR_Z + z); b.scale.setScalar(s); this.group.add(b); }
    scene.add(this.group);

    // Quest performance (SPEC-VR §6): foveation, lighter shadows, no transparent desktop background
    renderer.xr.setFoveation(1);
    const prevBg = scene.background;
    scene.background = new THREE.Color('#e9f5ff');
    this.restore.push(() => { scene.background = prevBg; });
    scene.traverse((o) => {
      if (o instanceof THREE.DirectionalLight && o.castShadow && o.shadow.mapSize.x > 1024) {
        const size = o.shadow.mapSize.x;
        o.shadow.mapSize.set(1024, 1024); o.shadow.map?.dispose(); o.shadow.map = null;
        this.restore.push(() => { o.shadow.mapSize.set(size, size); o.shadow.map?.dispose(); o.shadow.map = null; });
      }
    });
  }
  dispose(scene: THREE.Scene) {
    scene.remove(this.group);
    for (const r of this.restore) r();
    this.group.traverse((o) => { if (o instanceof THREE.Mesh) { o.geometry.dispose(); const m = o.material as THREE.MeshBasicMaterial; m.map?.dispose(); m.dispose(); } });
  }
}
