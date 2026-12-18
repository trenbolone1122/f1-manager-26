import * as THREE from 'three';
import { BIND_GLSL } from './mechanic-rig.js';

// The photographed fabric and its normal field stay in their original UVs.
// Only the dye and ink change per team. Project prints in the bind pose so
// creases, seams, kneepads, rubber, radio and safety equipment stay intact.
export function makeMechanicFinish(rig, kit, maps, night, shadows, own) {
  const { uPalette, uWet, tSuit, uHasSuitTex, uCollarBody } = kit.userData.uniforms;
  const uniforms = {
    uJoints: { value: rig.texture }, uPalette, tSuit, uWet, uHasSuitTex, uCollarBody,
  };
  const [map, normalMap, roughnessMap] = maps;
  function vertex(sh, depth) {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        ${BIND_GLSL}
        attribute vec4 iTread;
        attribute vec4 iMotion;
        // Transform the moving hand into the fixed axle frame. The palm
        // can compress against the crown and wrap the shoulder, but not
        // pass through the tread. Both colour and shadow use this surface.
        vec3 seatGlove(vec3 p) {
          if (iTread.w == 0. || abs(position.x) < .29 || position.y > 1.18) return p;
          vec3 d = p - iTread.xyz;
          vec3 axis = vec3(iMotion.x, 0., iMotion.y);
          float x = dot(d,axis);
          vec3 radial = d - axis*x;
          float r = length(radial);
          float a = abs(x) * (iTread.w > 0. ? 1. : .786);
          if (a >= .169 || r < .001) return p;
          float surface = .361 - .007 * clamp((a-.022)/.075,0.,1.)
            - .008 * clamp((a-.097)/.032,0.,1.) - .031 * clamp((a-.129)/.029,0.,1.);
          float edge = 1. - smoothstep(.158,.169,a);
          float gap = r - surface;
          float pad = .0018 + max(0., gap-.004) * .90;
          return p + radial * ((pad-gap) / r * edge * (1.-smoothstep(.012,.063,gap)));
        }
        varying vec4 vService;
        varying vec3 vBind;
      `)
      .replace('void main() {', 'void main() { readPose();')
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
        objectNormal = turnBone(objectNormal);`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        transformed = seatGlove(bendBone(position, min(1.,abs(iTread.w))));
        float pad = smoothstep(.355,.465,position.y) * (1.-smoothstep(.538,.663,position.y));
        transformed.y -= iMotion.z * pad * smoothstep(-.079,.007,position.z);
        vService = iTeam;
        vBind = position;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec4 vService;
        varying vec3 vBind;`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
        if (vService.y < 0.999 && fract(52.9829189 * fract(dot(gl_FragCoord.xy,
            vec2(0.06711056, 0.00583715)))) >= vService.y) discard;`);
    if (depth) return;
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D tSuit;
        uniform float uWet, uHasSuitTex;
        uniform vec3 uPalette[70];
        uniform vec3 uCollarBody[14];`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        vec3 base = diffuseColor.rgb;
        int team = int(vService.x + .5);
        float red = max(base.r - max(base.g, base.b), 0.);
        float dye = smoothstep(.012, .085, red / max(.08, base.r));
        float shell = smoothstep(1.532, 1.575, vBind.y);
        vec3 kit = mix(uCollarBody[team], uPalette[team * 5 + 2], shell);
        vec3 rest = vBind;
        float body = (1. - smoothstep(.146, .212, abs(rest.x))) *
          smoothstep(.065,.112,abs(rest.z)) * smoothstep(1.06,1.10,rest.y) *
          (1. - smoothstep(1.395,1.455,rest.y));
        if (uHasSuitTex > .5 && body > .001) {
          vec2 texel = vec2(.25 + (rest.z < 0. ? .5 - rest.x / 2.36 : rest.x / 2.36),
                             1. - (rest.y + .04) / 1.66);
          vec2 cell = vec2(mod(float(team), 4.), floor(float(team) * .25));
          vec3 ink = texture2D(tSuit, (cell + texel) * .25).rgb;
          kit = mix(kit, ink, body);
        }
        float textile = clamp(base.r / .61, .055, 1.54);
        vec3 neutral = mix(base, vec3(dot(base,vec3(.3,.55,.15))), .65 * dye);
        vec3 dyed = kit * textile + min(base.g, base.b) * .45;
        diffuseColor.rgb = mix(neutral, dyed, dye) * mix(1., .85, uWet);
        float glass = shell * (1. - dye) * smoothstep(.042, .102, rest.z);
      `)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = mix(clamp(roughnessFactor, .50, .97), .19, shell);
        roughnessFactor = mix(roughnessFactor, .084, glass) * (1. - .23 * uWet);`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
        metalnessFactor = mix(.05 * shell, .5, glass);`);
  }
  const material = own(new THREE.MeshStandardMaterial({
    map, normalMap, normalScale: new THREE.Vector2(.73, .73), roughnessMap,
    roughness: 1, metalness: 0, envMapIntensity: night ? .95 : .66,
  }));
  material.customProgramCacheKey = () => 'service-mechanic-2';
  material.onBeforeCompile = sh => vertex(sh, false);
  material.userData.uniforms = uniforms;
  const depth = shadows ? own(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking })) : null;
  if (depth) {
    depth.onBeforeCompile = sh => vertex(sh, true);
    depth.customProgramCacheKey = () => 'service-mechanic-depth-2';
  }
  return { material, depth };
}
