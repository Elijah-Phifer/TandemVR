/**
 * `point_at` (SPEC-VR §9.3): a visual-only tool that makes the avatar gesture at a named target or object. It never
 * changes sim state or the program. Offered only in VR when `features.point` is on (always on in the demo).
 */
import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import * as THREE from 'three';
import { host } from '../../simHost';

export function makePointTool(point: (p: THREE.Vector3, label: string) => void) {
  return tool(async ({ name }) => {
    const sim = host.sim;
    const obj = sim.s.objects.find((o) => o.id === name);
    if (obj) { point(new THREE.Vector3(obj.pose[12], obj.pose[13], obj.pose[14] + obj.size[2] / 2), name); return JSON.stringify({ ok: true, pointedAt: `object ${name}` }); }
    const m = host.targetMatrix(name);
    if (m) { point(new THREE.Vector3(m[12], m[13], m[14]), name); return JSON.stringify({ ok: true, pointedAt: `position ${name}` }); }
    if (name === 'robot' || name === 'tool') { const t = sim.tcpWorld(host.arm()); point(new THREE.Vector3(t[12], t[13], t[14]), name); return JSON.stringify({ ok: true, pointedAt: 'the robot tool' }); }
    return JSON.stringify({ error: `Nothing called "${name}". Objects: ${sim.s.objects.map((o) => o.id).join(', ') || 'none'}; positions: ${Object.keys(sim.allTargets(host.arm())).join(', ')}` });
  }, {
    name: 'point_at',
    description: 'In VR, your 3D character points at something in the cell while you talk about it: a position name, an object id, or "robot". Visual only; it does not move the robot or change the program.',
    schema: z.object({ name: z.string().describe('A position (target) name, an object id, or "robot".') }),
  });
}
