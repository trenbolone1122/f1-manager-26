// Stage 3D helpers for the Livery screen Garage and Partner Board views.
// Mounts the shared Blender-modelled pit_garage_bay GLB and 2048px baked PBR+AO atlas
// with team colours (wear.body / wear.trim) while preserving all projected brand-panel spots.
import * as THREE from 'three';
import { FAM } from '../drive/world/kit/ids.js';
import { PIT_SPECS } from '../drive/world/kit/pitcomplex.js';
import { preloadPitGarageGlb, createGarageMaterials } from '../drive/world/kit/garage-glb.js';

const _tmpColorA = new THREE.Color();
const _tmpColorB = new THREE.Color();

function acquireStageGarageMaterials(st, isPhone) {
  if (!st.garageMats) {
    st.garageMats = createGarageMaterials({
      instanced: false,
      night: false,
      dusk: false,
      wet: 0,
      aniso: isPhone ? 2 : 4,
    });
  }
  return st.garageMats;
}

function applyTeamColors(gMats, wear) {
  _tmpColorA.set((wear && wear.body) || '#cc2222');
  _tmpColorB.set((wear && wear.trim) || '#e6b833');
  gMats.setDefaultTint(
    [_tmpColorA.r, _tmpColorA.g, _tmpColorA.b],
    [_tmpColorB.r, _tmpColorB.g, _tmpColorB.b],
  );
}

export function disposeStageGarageMaterials(st) {
  if (st && st.garageMats) {
    st.garageMats.dispose();
    st.garageMats = null;
  }
}

/**
 * Builds the 3D garage bay group for Livery screen -> Garage view (renderGarageBay3D).
 * Replaces only the FAM.SOLID box mesh with the Blender GLB + 2048px atlas while keeping
 * upper hospitality FACADE/GLASS panes from pit_garage_bay intact.
 */
export async function buildStageGarageBay(st, { lod = 0, wear, kitMats, isPhone = false, buildFallback }) {
  const pack = await preloadPitGarageGlb(st.renderer);
  if (!pack) {
    return buildFallback(st, 'pit_garage_bay', lod, kitMats);
  }
  const glbLod = (lod >= 1 && pack.lod1) ? pack.lod1 : pack.lod0;
  const gMats = acquireStageGarageMaterials(st, isPhone);
  applyTeamColors(gMats, wear);

  const grp = new THREE.Group();
  grp.name = 'kit-pit_garage_bay-glb';

  const mainMesh = new THREE.Mesh(glbLod.main.geometry, gMats.main);
  mainMesh.receiveShadow = true;
  grp.add(mainMesh);

  if (glbLod.emissive) {
    const emMesh = new THREE.Mesh(glbLod.emissive.geometry, gMats.emissive);
    emMesh.receiveShadow = false;
    grp.add(emMesh);
  }

  // Keep upper hospitality window facade + balcony balustrade glass panes from procedural kit
  if (kitMats) {
    const key = `pit_garage_bay|${lod}`;
    let prims = st.kitProtos.get(key);
    if (!prims) {
      const k = PIT_SPECS.pit_garage_bay.build(lod);
      prims = k.b.toPrimitives();
      st.kitProtos.set(key, prims);
    }
    for (let i = 0; i < prims.length; i++) {
      const prim = prims[i];
      if (prim.family === FAM.FACADE || prim.family === FAM.GLASS) {
        grp.add(new THREE.Mesh(prim.geometry, kitMats.get(prim.family)));
      }
    }
  }

  return grp;
}

/**
 * Mounts the Blender pit garage behind the Livery screen -> Board view (renderPartnerBoard3D)
 * so the partner board sits flush on the garage's real panelled back wall with tool benches,
 * telemetry stand, tyre rack, and overhead lighting framing it without occluding any cell.
 */
export async function mountBoardGarageWall(st, root, { wear, camZ = 4.2, isPhone = false }) {
  const pack = await preloadPitGarageGlb(st.renderer);
  if (!pack) return null;

  const glbLod = (isPhone && pack.lod1) ? pack.lod1 : pack.lod0;
  const gMats = acquireStageGarageMaterials(st, isPhone);
  applyTeamColors(gMats, wear);

  // Rotate bay by PI so back wall (local z = 7.40) faces +Z toward the Board camera.
  // Center wallY between rear workbench laptops (gy <= 1.16) and rear overhead cable tray
  // (gy >= 3.65) with scale s >= 1.48 so the panelled back wall frames all four edges of
  // the partner board cleanly with zero occlusion of the top stripe or any board cell.
  const wallX = 3.70;
  const wallY = 2.42;
  const wallZ = 7.40;
  const s = Math.max(1.48, (camZ + 0.35) / 3.90);

  const grp = new THREE.Group();
  grp.name = 'board-garage-backdrop';
  grp.rotation.y = Math.PI;
  grp.scale.setScalar(s);
  grp.position.set(wallX * s, -wallY * s, wallZ * s - 0.11);

  const mainMesh = new THREE.Mesh(glbLod.main.geometry, gMats.main);
  mainMesh.receiveShadow = true;
  grp.add(mainMesh);

  if (glbLod.emissive) {
    const emMesh = new THREE.Mesh(glbLod.emissive.geometry, gMats.emissive);
    emMesh.receiveShadow = false;
    grp.add(emMesh);
  }

  root.add(grp);
  return grp;
}
