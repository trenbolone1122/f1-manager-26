// Preserve the original painting, pivots and the entire articulated hand.
// The first 17 slots keep the service tools' contact-point ABI.
import { writeFileSync } from 'node:fs';
export function readBind(gltf, read, prim) {
  const original = gltf.skins[0].joints.map(i => gltf.nodes[i].name);
  const order = ['Hips', 'Chest', 'Helmet'];
  for (const side of ['Left', 'Right']) {
    for (const bone of ['Thigh','Shin','Boot','Arm','Forearm','Palm','Middle1']) order.push(side + bone);
  }
  order.push(...original.filter(k => !order.includes(k)));
  if (order.length !== 63 || new Set(order).size !== 63 || order.some(k=>!original.includes(k))) throw Error('Unknown service skeleton');
  const matrices = read(gltf.skins[0].inverseBindMatrices);
  const bind = order.map(name => {
    const j = 16 * original.indexOf(name);
    for (let d = 0; d < 12; d++) if (matrices[j + d] !== +(d%5===0)) throw Error('Expected unrotated rest bones');
    return Array.from(matrices.subarray(j+12,j+15), n=>-Math.round(n*1e6)/1e6);
  });
  const parents = order.map(name => {
    const id=gltf.skins[0].joints[original.indexOf(name)];
    return order.indexOf(gltf.nodes.find(n=>n.children?.includes(id))?.name);
  });
  const lines = order.map((name,i) => '  '+name+': '+i+',');
  const code = ['// Generated from the service master by tools/build_pit_mechanic.mjs.',
    'export const JOINT = {', ...lines, '};',
    'export const REST = [', ...bind.map(p=>'  '+JSON.stringify(p)+','), '];',
    'export const PARENT = '+JSON.stringify(parents)+';', ''];
  writeFileSync(new URL('../js/race/mechanic-bind.js', import.meta.url), code.join('\n'));
  const map=original.map(name=>order.indexOf(name));
  const joints=read(prim.attributes.JOINTS_0).map(n=>map[n]);
  const weights=read(prim.attributes.WEIGHTS_0);
  const grip=read(prim.targets[0].POSITION), flex=read(prim.targets[1].POSITION);
  return { joints, weights, grip, flex };
}
