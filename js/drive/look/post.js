// Photorealistic HDR post-processing pipeline for Formula 1 Drive (Three.js r160, WebGL2).
// Preserves 100% of js/race/postfx.js's createPostFX interface (render, setSize, setQuality,
// set, draw hook, info, lastCalls, lastTris, dispose) while adding:
//   - Multisampled HalfFloat HDR scene target + resolved DepthTexture
//   - Half-resolution horizon-based GTAO with 2-pass depth-aware bilateral blur
//   - Threshold-free energy-conserving mip-chain bloom (Karis downsample + tent upsample)
//   - Sun lens flare with dispersive chromatic ghosts, anamorphic streak & lens dirt
//   - Depth/car-masked radial speed blur (~10 taps) keeping the player's car sharp
//   - Dynamic renderScale (< 1.0) without per-frame RT reallocations + CAS sharpening upscale
//   - Morphological edge-aware anti-aliasing (SMAA-style edge detection + span blending)
//   - Switchable AgX / ACES filmic tone mapping, broadcast LUT + lift/gamma/gain color grade,
//     vignette, gentle chromatic aberration, subtle film grain, lens raindrops, blue-noise dither
//   - Upfront shader precompilation and runtime per-pass toggles for frame-governor control
import * as THREE from 'three';
import { loadTextureAsync } from '../perf/loaders.js';

const FULLSCREEN_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4( position.xy, 0.0, 1.0 );
}
`;

// ---------------------------------------------------------------------------
// 1. Half-Resolution Horizon-Based GTAO (original implementation)
// ---------------------------------------------------------------------------
const GTAO_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tDepth;
uniform sampler2D tBlueNoise;
uniform vec2 uUvScale;
uniform vec2 uUvMax;
uniform vec2 uTexel;
uniform vec2 uProjScale;
uniform vec2 uNoiseScale;
uniform float uNear;
uniform float uFar;
uniform float uRadius;
uniform float uStrength;
uniform float uSliceCount;
uniform float uStepCount;
varying vec2 vUv;

const float PI = 3.14159265359;

float sampleLinearDepth( vec2 uv ) {
  vec2 suv = clamp( uv * uUvScale, vec2( 0.0 ), uUvMax );
  float d = texture2D( tDepth, suv ).r;
  if ( d >= 0.9999 ) return uFar;
  float zNdc = d * 2.0 - 1.0;
  return ( 2.0 * uNear * uFar ) / max( 1e-4, uFar + uNear - zNdc * ( uFar - uNear ) );
}

vec3 viewPosFromUv( vec2 uv, float linZ ) {
  vec2 ndc = uv * 2.0 - 1.0;
  return vec3( ndc * uProjScale * linZ, -linZ );
}

// Reconstruct smooth view-space normal picking the smaller depth difference on each axis
// so silhouettes (wings, tyres, halo) and alpha-tested foliage cutouts never acquire false black halos.
vec3 reconstructNormal( vec2 uv, vec3 P, float zC, out float thinCutout ) {
  vec2 dx = vec2( uTexel.x, 0.0 );
  vec2 dy = vec2( 0.0, uTexel.y );
  float zL = sampleLinearDepth( uv - dx );
  float zR = sampleLinearDepth( uv + dx );
  float zD = sampleLinearDepth( uv - dy );
  float zU = sampleLinearDepth( uv + dy );

  float dR = abs( zR - zC );
  float dL = abs( zC - zL );
  float dU = abs( zU - zC );
  float dD = abs( zC - zD );

  // Detect 1-2px isolated alpha-tested leaf/fence edges where BOTH neighbors jump sharply away
  float jumpLimit = max( 0.65, zC * 0.085 );
  float thinX = step( jumpLimit, min( dR, dL ) );
  float thinY = step( jumpLimit, min( dU, dD ) );
  thinCutout = max( thinX, thinY );

  vec3 dPdx = dR < dL
    ? viewPosFromUv( uv + dx, zR ) - P
    : P - viewPosFromUv( uv - dx, zL );
  vec3 dPdy = dU < dD
    ? viewPosFromUv( uv + dy, zU ) - P
    : P - viewPosFromUv( uv - dy, zD );

  vec3 n = cross( dPdx, dPdy );
  float len = length( n );
  return len > 1e-6 ? n / len : vec3( 0.0, 0.0, 1.0 );
}

float integrateArc( float h1, float h2, float n ) {
  float cosN = cos( n );
  float sinN = sin( n );
  float a = -cos( 2.0 * h1 - n ) + cosN + 2.0 * h1 * sinN;
  float b = -cos( 2.0 * h2 - n ) + cosN + 2.0 * h2 * sinN;
  return 0.25 * ( a + b );
}

void main() {
  float zC = sampleLinearDepth( vUv );
  // Skip sky and very distant geometry
  if ( zC >= uFar * 0.92 || zC > 55.0 ) {
    gl_FragColor = vec4( 1.0, zC / 60.0, 0.0, 1.0 );
    return;
  }

  vec3 P = viewPosFromUv( vUv, zC );
  vec3 V = normalize( -P );
  float thinCutout = 0.0;
  vec3 N = reconstructNormal( vUv, P, zC, thinCutout );
  if ( thinCutout > 0.5 ) {
    gl_FragColor = vec4( 1.0, clamp( zC / 60.0, 0.0, 1.0 ), 0.0, 1.0 );
    return;
  }

  // Screen-space radius derived from world-space radius
  float screenRadius = ( uRadius * 0.5 ) / max( 0.25, zC * uProjScale.y );
  screenRadius = clamp( screenRadius, 0.004, 0.065 );

  vec2 noise = texture2D( tBlueNoise, gl_FragCoord.xy * uNoiseScale ).rg;
  float baseAngle = noise.r * PI;
  float stepJitter = noise.g;

  float falloffStart = uRadius * 0.35;
  float falloffEnd = uRadius * 1.45;
  float invFalloff = 1.0 / max( 0.01, falloffEnd - falloffStart );

  float visSum = 0.0;
  float slices = max( 1.0, uSliceCount );
  float steps = max( 1.0, uStepCount );
  float aspect = uProjScale.y / max( 1e-4, uProjScale.x );

  for ( float s = 0.0; s < 4.0; s += 1.0 ) {
    if ( s >= slices ) break;
    float phi = baseAngle + ( s / slices ) * PI;
    vec2 omega = vec2( cos( phi ), sin( phi ) );
    vec2 dirUv = vec2( omega.x * aspect, omega.y );

    // Project view-space normal onto slice plane spanned by (dir3, V)
    vec3 dir3 = vec3( omega.x, omega.y, 0.0 );
    vec3 orthoDir = dir3 - dot( dir3, V ) * V;
    vec3 axis = normalize( cross( orthoDir, V ) );
    vec3 projN = N - axis * dot( N, axis );
    float projLen = max( 1e-4, length( projN ) );
    float cosN = clamp( dot( projN, V ) / projLen, -1.0, 1.0 );
    float nAngle = sign( dot( projN, orthoDir ) ) * acos( cosN );

    float cosH1 = -1.0;
    float cosH2 = -1.0;

    for ( float k = 0.0; k < 5.0; k += 1.0 ) {
      if ( k >= steps ) break;
      float frac = ( k + 0.25 + 0.75 * stepJitter ) / steps;
      float r = frac * frac * screenRadius;
      vec2 off = dirUv * r;

      // Positive side
      vec2 uv1 = vUv + off;
      if ( uv1.x > 0.001 && uv1.x < 0.999 && uv1.y > 0.001 && uv1.y < 0.999 ) {
        float z1 = sampleLinearDepth( uv1 );
        vec3 D1 = viewPosFromUv( uv1, z1 ) - P;
        float dist1 = length( D1 );
        if ( dist1 > 0.015 && dist1 < falloffEnd ) {
          float w = clamp( ( falloffEnd - dist1 ) * invFalloff, 0.0, 1.0 );
          float h = dot( D1 / dist1, V );
          cosH1 = max( cosH1, mix( -1.0, h, w ) );
        }
      }

      // Negative side
      vec2 uv2 = vUv - off;
      if ( uv2.x > 0.001 && uv2.x < 0.999 && uv2.y > 0.001 && uv2.y < 0.999 ) {
        float z2 = sampleLinearDepth( uv2 );
        vec3 D2 = viewPosFromUv( uv2, z2 ) - P;
        float dist2 = length( D2 );
        if ( dist2 > 0.015 && dist2 < falloffEnd ) {
          float w = clamp( ( falloffEnd - dist2 ) * invFalloff, 0.0, 1.0 );
          float h = dot( D2 / dist2, V );
          cosH2 = max( cosH2, mix( -1.0, h, w ) );
        }
      }
    }

    float h1 = nAngle + max( -acos( clamp( cosH2, -1.0, 1.0 ) ) - nAngle, -PI * 0.5 );
    float h2 = nAngle + min(  acos( clamp( cosH1, -1.0, 1.0 ) ) - nAngle,  PI * 0.5 );
    float maxVis = max( 0.05, integrateArc( nAngle - PI * 0.5, nAngle + PI * 0.5, nAngle ) );
    visSum += clamp( integrateArc( h1, h2, nAngle ) / maxVis, 0.0, 1.0 );
  }

  float ao = clamp( visSum / slices, 0.0, 1.0 );
  // Fade GTAO smoothly in the far distance so horizons stay clean
  float distFade = 1.0 - smoothstep( 28.0, 52.0, zC );
  ao = mix( 1.0, pow( ao, 1.0 + uStrength * 0.65 ), distFade * clamp( uStrength, 0.0, 1.5 ) );
  gl_FragColor = vec4( ao, clamp( zC / 60.0, 0.0, 1.0 ), 0.0, 1.0 );
}
`;

// Depth-aware separable bilateral blur for GTAO (GLSL ES 1.00 compatible, renderScale-aware)
const GTAO_BLUR_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tAo;
uniform vec2 uDir;
uniform vec2 uUvScale;
uniform vec2 uUvMax;
varying vec2 vUv;

void main() {
  vec2 baseUv = vUv * uUvScale;
  vec2 c = texture2D( tAo, clamp( baseUv, vec2( 0.0 ), uUvMax ) ).rg;
  float sum = c.r * 0.28;
  float wSum = 0.28;

  // 7-tap depth-aware bilateral kernel
  vec2 s1 = texture2D( tAo, clamp( baseUv + uDir * 1.0, vec2( 0.0 ), uUvMax ) ).rg;
  vec2 s2 = texture2D( tAo, clamp( baseUv - uDir * 1.0, vec2( 0.0 ), uUvMax ) ).rg;
  float w1 = 0.21 * exp( -abs( s1.g - c.g ) * 115.0 );
  float w2 = 0.21 * exp( -abs( s2.g - c.g ) * 115.0 );
  sum += s1.r * w1 + s2.r * w2; wSum += w1 + w2;

  s1 = texture2D( tAo, clamp( baseUv + uDir * 2.0, vec2( 0.0 ), uUvMax ) ).rg;
  s2 = texture2D( tAo, clamp( baseUv - uDir * 2.0, vec2( 0.0 ), uUvMax ) ).rg;
  w1 = 0.11 * exp( -abs( s1.g - c.g ) * 115.0 );
  w2 = 0.11 * exp( -abs( s2.g - c.g ) * 115.0 );
  sum += s1.r * w1 + s2.r * w2; wSum += w1 + w2;

  s1 = texture2D( tAo, clamp( baseUv + uDir * 3.0, vec2( 0.0 ), uUvMax ) ).rg;
  s2 = texture2D( tAo, clamp( baseUv - uDir * 3.0, vec2( 0.0 ), uUvMax ) ).rg;
  w1 = 0.04 * exp( -abs( s1.g - c.g ) * 115.0 );
  w2 = 0.04 * exp( -abs( s2.g - c.g ) * 115.0 );
  sum += s1.r * w1 + s2.r * w2; wSum += w1 + w2;

  gl_FragColor = vec4( sum / max( 1e-4, wSum ), c.g, 0.0, 1.0 );
}
`;

// ---------------------------------------------------------------------------
// 2. Threshold-Free Energy-Conserving Bloom (13-tap Karis downsample + 9-tap tent upsample)
// ---------------------------------------------------------------------------
const BLOOM_DOWN_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tSrc;
uniform vec2 uTexel;
uniform vec2 uUvScale;
uniform vec2 uUvMax;
uniform float uKaris;
varying vec2 vUv;

float luma( vec3 c ) { return dot( c, vec3( 0.2126, 0.7152, 0.0722 ) ); }
vec3 safeSample( vec2 uv ) {
  vec2 suv = clamp( uv, vec2( 0.0 ), uUvMax );
  return clamp( texture2D( tSrc, suv ).rgb, vec3( 0.0 ), vec3( 36.0 ) );
}

void main() {
  vec2 uv = vUv * uUvScale;
  vec2 t = uTexel;

  // 13-tap symmetric box/tent downsample filter
  vec3 a = safeSample( uv + vec2( -2.0,  2.0 ) * t );
  vec3 b = safeSample( uv + vec2(  0.0,  2.0 ) * t );
  vec3 c = safeSample( uv + vec2(  2.0,  2.0 ) * t );
  vec3 d = safeSample( uv + vec2( -2.0,  0.0 ) * t );
  vec3 e = safeSample( uv );
  vec3 f = safeSample( uv + vec2(  2.0,  0.0 ) * t );
  vec3 g = safeSample( uv + vec2( -2.0, -2.0 ) * t );
  vec3 h = safeSample( uv + vec2(  0.0, -2.0 ) * t );
  vec3 i = safeSample( uv + vec2(  2.0, -2.0 ) * t );

  vec3 j = safeSample( uv + vec2( -1.0,  1.0 ) * t );
  vec3 k = safeSample( uv + vec2(  1.0,  1.0 ) * t );
  vec3 l = safeSample( uv + vec2( -1.0, -1.0 ) * t );
  vec3 m = safeSample( uv + vec2(  1.0, -1.0 ) * t );

  vec3 outCol;
  if ( uKaris > 0.5 ) {
    // Mip 0: Karis average across 5 sub-quads suppresses single-pixel specular fireflies
    // while keeping the chain completely threshold-free and energy conserving.
    vec3 g0 = ( j + k + l + m ) * 0.25;
    vec3 g1 = ( a + b + d + e ) * 0.25;
    vec3 g2 = ( b + c + e + f ) * 0.25;
    vec3 g3 = ( d + e + g + h ) * 0.25;
    vec3 g4 = ( e + f + h + i ) * 0.25;
    float w0 = 0.500 / ( 1.0 + luma( g0 ) );
    float w1 = 0.125 / ( 1.0 + luma( g1 ) );
    float w2 = 0.125 / ( 1.0 + luma( g2 ) );
    float w3 = 0.125 / ( 1.0 + luma( g3 ) );
    float w4 = 0.125 / ( 1.0 + luma( g4 ) );
    outCol = ( g0 * w0 + g1 * w1 + g2 * w2 + g3 * w3 + g4 * w4 ) / ( w0 + w1 + w2 + w3 + w4 );
  } else {
    outCol = e * 0.125
           + ( a + c + g + i ) * 0.03125
           + ( b + d + f + h ) * 0.0625
           + ( j + k + l + m ) * 0.125;
  }

  gl_FragColor = vec4( max( outCol, vec3( 0.0 ) ), 1.0 );
}
`;

const BLOOM_UP_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tSrc;
uniform vec2 uTexel;
uniform vec2 uUvMax;
uniform float uWeight;
varying vec2 vUv;

void main() {
  vec2 t = uTexel;
  vec3 s = vec3( 0.0 );
  s += texture2D( tSrc, clamp( vUv + vec2( -1.0,  1.0 ) * t, vec2( 0.0 ), uUvMax ) ).rgb * 1.0;
  s += texture2D( tSrc, clamp( vUv + vec2(  0.0,  1.0 ) * t, vec2( 0.0 ), uUvMax ) ).rgb * 2.0;
  s += texture2D( tSrc, clamp( vUv + vec2(  1.0,  1.0 ) * t, vec2( 0.0 ), uUvMax ) ).rgb * 1.0;
  s += texture2D( tSrc, clamp( vUv + vec2( -1.0,  0.0 ) * t, vec2( 0.0 ), uUvMax ) ).rgb * 2.0;
  s += texture2D( tSrc, clamp( vUv,                           vec2( 0.0 ), uUvMax ) ).rgb * 4.0;
  s += texture2D( tSrc, clamp( vUv + vec2(  1.0,  0.0 ) * t, vec2( 0.0 ), uUvMax ) ).rgb * 2.0;
  s += texture2D( tSrc, clamp( vUv + vec2( -1.0, -1.0 ) * t, vec2( 0.0 ), uUvMax ) ).rgb * 1.0;
  s += texture2D( tSrc, clamp( vUv + vec2(  0.0, -1.0 ) * t, vec2( 0.0 ), uUvMax ) ).rgb * 2.0;
  s += texture2D( tSrc, clamp( vUv + vec2(  1.0, -1.0 ) * t, vec2( 0.0 ), uUvMax ) ).rgb * 1.0;
  gl_FragColor = vec4( ( s / 16.0 ) * uWeight, 1.0 );
}
`;

// ---------------------------------------------------------------------------
// 3. Sun Lens Flare (dispersive chromatic ghosts, broadcast streak, lens dirt)
// ---------------------------------------------------------------------------
const FLARE_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tDepth;
uniform sampler2D tBloom;
uniform sampler2D tLensDirt;
uniform vec2 uSunPos;
uniform float uSunVis;
uniform vec3 uSunColor;
uniform float uIntensity;
uniform float uAspect;
uniform float uHasBloom;
uniform vec2 uSceneUvScale;
uniform vec2 uSceneUvMax;
uniform vec2 uBloomUvMax;
varying vec2 vUv;

float irisAperture( vec2 p, float r ) {
  vec2 a = abs( p );
  float hex = max( a.x * 0.8660254 + a.y * 0.5, a.y );
  float circ = length( p );
  float d = mix( circ, hex, 0.45 );
  return smoothstep( r, r * 0.42, d );
}

vec3 evalGhost( vec2 uv, vec2 sunPos, vec2 axis, vec2 aspectVec, float pos, float rad, float amp, vec3 coatTint ) {
  // Tight broadcast-lens chromatic dispersion (~1.2%, never cartoon primary rainbows)
  vec2 cR = sunPos + axis * ( pos * 0.988 );
  vec2 cG = sunPos + axis * ( pos * 1.000 );
  vec2 cB = sunPos + axis * ( pos * 1.012 );
  float hR = irisAperture( ( uv - cR ) * aspectVec, rad );
  float hG = irisAperture( ( uv - cG ) * aspectVec, rad );
  float hB = irisAperture( ( uv - cB ) * aspectVec, rad );
  float rNorm = length( ( uv - cG ) * aspectVec ) / max( 1e-4, rad );
  float edgeRim = 0.58 + 0.42 * smoothstep( 0.45, 0.88, rNorm ) * ( 1.0 - smoothstep( 0.88, 1.02, rNorm ) );
  return vec3( hR, hG, hB ) * coatTint * edgeRim * amp;
}

float testDepthSky( vec2 pos ) {
  vec2 suv = clamp( pos * uSceneUvScale, vec2( 0.0 ), uSceneUvMax );
  return step( 0.9985, texture2D( tDepth, suv ).r );
}

void main() {
  vec3 flare = vec3( 0.0 );
  vec3 dirt = texture2D( tLensDirt, vUv ).rgb;

  // Screen-space bloom-driven subtle lens-dirt glow (only when bloom mip chain is active)
  if ( uHasBloom > 0.5 ) {
    vec3 bloomMid = texture2D( tBloom, clamp( vUv, vec2( 0.0 ), uBloomUvMax ) ).rgb;
    float brightMask = smoothstep( 1.4, 5.0, max( bloomMid.r, max( bloomMid.g, bloomMid.b ) ) );
    flare += bloomMid * dirt * brightMask * ( 0.11 * uIntensity );
  }

  // Sun-driven optical corona, horizontal broadcast streak, and multi-coated lens ghosts
  if ( uSunVis > 0.005 && uIntensity > 0.005 ) {
    float edgeFade = smoothstep( -0.25, 0.05, uSunPos.x ) * smoothstep( 1.25, 0.95, uSunPos.x )
                   * smoothstep( -0.25, 0.05, uSunPos.y ) * smoothstep( 1.25, 0.95, uSunPos.y );

    // Automatic depth-buffer occlusion test (5-tap solar disk) so bridges/wings block flare
    float vis = uSunVis * edgeFade;
    if ( vis > 0.005 && uSunPos.x >= 0.0 && uSunPos.x <= 1.0 && uSunPos.y >= 0.0 && uSunPos.y <= 1.0 ) {
      float occ = testDepthSky( uSunPos )
                + testDepthSky( uSunPos + vec2(  0.008,  0.000 ) )
                + testDepthSky( uSunPos + vec2( -0.008,  0.000 ) )
                + testDepthSky( uSunPos + vec2(  0.000,  0.012 ) )
                + testDepthSky( uSunPos + vec2(  0.000, -0.012 ) );
      vis *= occ * 0.2;
    }

    if ( vis > 0.005 ) {
      vec3 sunFlare = vec3( 0.0 );
      vec2 aspectVec = vec2( uAspect, 1.0 );
      vec2 toSun = ( vUv - uSunPos ) * aspectVec;
      float dSun = length( toSun );

      // 1. Tight solar optical corona + delicate 6-blade diffraction rays
      float corona = exp( -dSun * 7.5 ) * 0.36 + exp( -dSun * 26.0 ) * 0.50;
      float angle = atan( toSun.y, toSun.x );
      float starburst = pow( abs( cos( angle * 3.0 ) ), 24.0 ) * exp( -dSun * 9.5 ) * 0.22;
      sunFlare += uSunColor * ( corona + starburst ) * 0.48;

      // 2. Refined horizontal optical streak (broadcast zoom-lens multi-coat signature)
      float streakY = exp( -abs( toSun.y ) * 74.0 );
      float streakX = exp( -abs( toSun.x ) * 2.8 );
      vec3 streakTint = mix( uSunColor, vec3( 0.78, 0.90, 1.0 ), 0.30 );
      sunFlare += streakTint * streakY * streakX * 0.34;

      // 3. Five subtle anti-reflective coated optical ghosts along the lens axis
      vec2 axis = vec2( 0.5 ) - uSunPos;
      vec3 ghosts = evalGhost( vUv, uSunPos, axis, aspectVec, -0.35, 0.036, 0.075, vec3( 0.96, 0.92, 0.84 ) )
                  + evalGhost( vUv, uSunPos, axis, aspectVec,  0.46, 0.026, 0.095, vec3( 0.86, 0.98, 0.94 ) )
                  + evalGhost( vUv, uSunPos, axis, aspectVec,  0.92, 0.054, 0.068, vec3( 1.00, 0.90, 0.78 ) )
                  + evalGhost( vUv, uSunPos, axis, aspectVec,  1.34, 0.030, 0.082, vec3( 0.80, 0.94, 1.00 ) )
                  + evalGhost( vUv, uSunPos, axis, aspectVec,  1.72, 0.064, 0.052, vec3( 0.95, 0.86, 0.92 ) );
      sunFlare += ghosts * uSunColor;

      // 4. Subtle solar lens dirt scatter near the sun axis
      float dirtFalloff = exp( -dSun * 2.1 );
      sunFlare += dirt * uSunColor * dirtFalloff * 0.26;

      flare += sunFlare * ( vis * uIntensity );
    }
  }

  gl_FragColor = vec4( max( flare, vec3( 0.0 ) ), 1.0 );
}
`;

// ---------------------------------------------------------------------------
// 4. Car-Masked Radial Speed Blur (~10 taps in linear HDR)
// ---------------------------------------------------------------------------
const SPEED_BLUR_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tScene;
uniform sampler2D tDepth;
uniform sampler2D tBlueNoise;
uniform vec2 uUvScale;
uniform vec2 uUvMax;
uniform vec2 uNoiseScale;
uniform vec2 uCenter;
uniform vec2 uCarScreenCenter;
uniform float uStrength;
uniform float uNear;
uniform float uFar;
uniform float uCarMaskDepth;
uniform float uNearPassMode;
varying vec2 vUv;

float linearDepth( vec2 uv ) {
  vec2 suv = clamp( uv * uUvScale, vec2( 0.0 ), uUvMax );
  float d = texture2D( tDepth, suv ).r;
  if ( d >= 0.9999 ) return uFar;
  float zNdc = d * 2.0 - 1.0;
  return ( 2.0 * uNear * uFar ) / max( 1e-4, uFar + uNear - zNdc * ( uFar - uNear ) );
}

// Returns 1.0 on player-car pixels (must stay razor-sharp), 0.0 on moving world/tarmac
float computeCarMask( vec2 uv, float rawD, float linZ, float nearMode ) {
  if ( nearMode > 0.5 ) {
    // Onboard/cockpit/T-cam near pass: depth < 0.9999 belongs exclusively to the player's car
    return 1.0 - smoothstep( 0.9994, 0.9999, rawD );
  }
  // Chase camera: player car sits within ~8.6 m of camera inside the central horizontal envelope
  float depthMask = 1.0 - smoothstep( uCarMaskDepth - 1.1, uCarMaskDepth + 0.9, linZ );
  vec2 q = ( uv - uCarScreenCenter ) * vec2( 1.0 / 0.25, 1.0 / 0.28 );
  float zone = 1.0 - smoothstep( 0.72, 1.18, length( q ) );
  // Also protect the center nose/wing even slightly lower in frame
  float lowerZone = 1.0 - smoothstep( 0.16, 0.28, abs( uv.x - uCarScreenCenter.x ) );
  lowerZone *= smoothstep( 0.08, 0.18, uv.y ) * ( 1.0 - smoothstep( 0.58, 0.70, uv.y ) );
  return clamp( depthMask * max( zone, lowerZone ), 0.0, 1.0 );
}

void main() {
  vec2 baseSuv = clamp( vUv * uUvScale, vec2( 0.0 ), uUvMax );
  vec3 centerCol = texture2D( tScene, baseSuv ).rgb;
  if ( uStrength <= 0.002 ) {
    gl_FragColor = vec4( centerCol, 1.0 );
    return;
  }

  // Auto-detect near-pass cameras (cockpit/tcam/nose where clearDepth() cleared world depth to 1.0)
  float nearMode = uNearPassMode;
  if ( nearMode < 0.5 ) {
    float cornerDL = texture2D( tDepth, clamp( vec2( 0.04, 0.08 ) * uUvScale, vec2( 0.0 ), uUvMax ) ).r;
    float cornerDR = texture2D( tDepth, clamp( vec2( 0.96, 0.08 ) * uUvScale, vec2( 0.0 ), uUvMax ) ).r;
    if ( cornerDL >= 0.9999 && cornerDR >= 0.9999 ) nearMode = 1.0;
  }

  float rawD = texture2D( tDepth, baseSuv ).r;
  float linZ = linearDepth( vUv );
  float carMask = computeCarMask( vUv, rawD, linZ, nearMode );
  if ( carMask > 0.98 ) {
    gl_FragColor = vec4( centerCol, 1.0 );
    return;
  }

  vec2 delta = vUv - uCenter;
  float dist = length( delta );
  float radialWeight = smoothstep( 0.10, 0.75, dist );
  float blurAmt = uStrength * radialWeight * ( 1.0 - carMask );
  if ( blurAmt <= 0.0005 ) {
    gl_FragColor = vec4( centerCol, 1.0 );
    return;
  }

  // Jitter sample offset with blue noise to eliminate radial stepping bands
  float jitter = texture2D( tBlueNoise, gl_FragCoord.xy * uNoiseScale ).r - 0.5;
  vec2 stepVec = delta * ( blurAmt * 0.095 ) / 10.0;

  vec3 acc = centerCol;
  float wSum = 1.0;

  for ( int i = 1; i <= 10; i++ ) {
    float fi = float( i ) + jitter;
    vec2 suvLogic = vUv - stepVec * fi;
    if ( suvLogic.x < 0.0 || suvLogic.x > 1.0 || suvLogic.y < 0.0 || suvLogic.y > 1.0 ) continue;
    vec2 suv = clamp( suvLogic * uUvScale, vec2( 0.0 ), uUvMax );
    float tapRawD = texture2D( tDepth, suv ).r;
    float tapLinZ = linearDepth( suvLogic );
    float tapCar = computeCarMask( suvLogic, tapRawD, tapLinZ, nearMode );
    // Reject samples landing on the player car so car color never bleeds onto moving road
    float w = ( 1.0 - tapCar ) * ( 1.0 - fi / 13.0 );
    if ( w > 0.01 ) {
      acc += texture2D( tScene, suv ).rgb * w;
      wSum += w;
    }
  }

  gl_FragColor = vec4( acc / wSum, 1.0 );
}
`;

// ---------------------------------------------------------------------------
// 4b. Light Temporal Accumulation (TAA) Evaluation Pass (Karis HDR + YCoCg Variance Clip)
// ---------------------------------------------------------------------------
const TAA_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tCurr;
uniform sampler2D tHist;
uniform sampler2D tDepth;
uniform vec2 uTexel;
uniform vec2 uUvScale;
uniform vec2 uUvMax;
uniform mat4 uInvCurrViewProj;
uniform mat4 uPrevViewProj;
uniform float uHistoryValid;
uniform float uBaseAlpha;
uniform float uNearPassMode;
varying vec2 vUv;

float luma( vec3 c ) { return dot( c, vec3( 0.2126, 0.7152, 0.0722 ) ); }
vec3 karisIn( vec3 c ) { return c / ( 1.0 + luma( c ) ); }
vec3 karisOut( vec3 c ) { return c / max( 1.0 - luma( c ), 0.02 ); }

vec3 rgbToYCoCg( vec3 c ) {
  return vec3(
    0.25 * c.r + 0.5 * c.g + 0.25 * c.b,
    0.5  * c.r - 0.5 * c.b,
    -0.25 * c.r + 0.5 * c.g - 0.25 * c.b
  );
}

vec3 yCoCgToRgb( vec3 y ) {
  float tmp = y.x - y.z;
  return vec3( tmp + y.y, y.x + y.z, tmp - y.y );
}

vec3 tapCurr( vec2 uv ) {
  vec3 c = clamp( texture2D( tCurr, clamp( uv * uUvScale, vec2( 0.0 ), uUvMax ) ).rgb, vec3( 0.0 ), vec3( 64.0 ) );
  return karisIn( c );
}

void main() {
  vec2 uv = vUv;
  vec3 currK = tapCurr( uv );

  if ( uHistoryValid < 0.5 ) {
    gl_FragColor = vec4( karisOut( currK ), 1.0 );
    return;
  }

  vec2 dUv = clamp( uv * uUvScale, vec2( 0.0 ), uUvMax );
  float d0 = texture2D( tDepth, dUv ).r;
  float dL = texture2D( tDepth, clamp( dUv + vec2( -uTexel.x, 0.0 ), vec2( 0.0 ), uUvMax ) ).r;
  float dR = texture2D( tDepth, clamp( dUv + vec2(  uTexel.x, 0.0 ), vec2( 0.0 ), uUvMax ) ).r;
  float dT = texture2D( tDepth, clamp( dUv + vec2( 0.0,  uTexel.y ), vec2( 0.0 ), uUvMax ) ).r;
  float dB = texture2D( tDepth, clamp( dUv + vec2( 0.0, -uTexel.y ), vec2( 0.0 ), uUvMax ) ).r;
  float minD = min( d0, min( min( dL, dR ), min( dT, dB ) ) );

  vec2 prevUv = uv;
  bool isCockpitNear = ( uNearPassMode > 0.5 ) && ( minD < 0.9999 );
  if ( !isCockpitNear ) {
    vec4 clipCurr = vec4( uv * 2.0 - 1.0, minD * 2.0 - 1.0, 1.0 );
    vec4 worldPos = uInvCurrViewProj * clipCurr;
    worldPos /= max( abs( worldPos.w ), 1e-6 ) * ( worldPos.w < 0.0 ? -1.0 : 1.0 );
    vec4 clipPrev = uPrevViewProj * worldPos;
    if ( clipPrev.w > 1e-4 ) {
      prevUv = ( clipPrev.xy / clipPrev.w ) * 0.5 + 0.5;
    } else {
      gl_FragColor = vec4( karisOut( currK ), 1.0 );
      return;
    }
  }

  if ( prevUv.x < 0.0 || prevUv.x > 1.0 || prevUv.y < 0.0 || prevUv.y > 1.0 ) {
    gl_FragColor = vec4( karisOut( currK ), 1.0 );
    return;
  }

  // 3x3 neighbourhood YCoCg variance clipping
  vec2 stepUv = uTexel / max( uUvScale, vec2( 1e-4 ) );
  vec3 m1 = vec3( 0.0 );
  vec3 m2 = vec3( 0.0 );
  for ( int j = -1; j <= 1; j++ ) {
    for ( int i = -1; i <= 1; i++ ) {
      vec3 s = rgbToYCoCg( tapCurr( uv + vec2( float( i ), float( j ) ) * stepUv ) );
      m1 += s;
      m2 += s * s;
    }
  }
  vec3 mu = m1 / 9.0;
  vec3 sigma = sqrt( max( m2 / 9.0 - mu * mu, vec3( 0.0 ) ) );
  float gamma = isCockpitNear ? 0.65 : 1.00;
  vec3 boxMin = mu - sigma * gamma;
  vec3 boxMax = mu + sigma * gamma;

  vec3 histRaw = clamp( texture2D( tHist, clamp( prevUv * uUvScale, vec2( 0.0 ), uUvMax ) ).rgb, vec3( 0.0 ), vec3( 64.0 ) );
  vec3 histY = clamp( rgbToYCoCg( karisIn( histRaw ) ), boxMin, boxMax );
  vec3 histK = clamp( yCoCgToRgb( histY ), vec3( 0.0 ), vec3( 0.99 ) );

  float velPx = length( ( prevUv - uv ) / max( stepUv, vec2( 1e-6 ) ) );
  float alpha = uBaseAlpha * mix( 1.0, 0.50, smoothstep( 1.5, 16.0, velPx ) );
  if ( isCockpitNear ) alpha = min( alpha, 0.40 );

  vec3 outK = mix( currK, histK, clamp( alpha, 0.0, 0.90 ) );
  gl_FragColor = vec4( clamp( karisOut( outK ), vec3( 0.0 ), vec3( 64.0 ) ), 1.0 );
}
`;

// ---------------------------------------------------------------------------
// 5. Composite, Tone Map (AgX / ACES), Color Grade (LUT + LGG), CA, Vignette, Grain, Drops, Dither
// ---------------------------------------------------------------------------
const COMPOSITE_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tScene;
uniform sampler2D tAo;
uniform sampler2D tBloom;
uniform sampler2D tFlare;
uniform sampler2D tLut;
uniform sampler2D tBlueNoise;

uniform vec2 uSceneUvScale;
uniform vec2 uSceneUvMax;
uniform vec2 uSceneTexel;
uniform vec2 uAoUvScale;
uniform vec2 uAoUvMax;
uniform vec2 uBloomUvMax;
uniform vec2 uNoiseScale;
uniform float uAspect;
uniform float uTime;

uniform float uExposure;
uniform float uFireflyAA;
uniform float uAoEnabled;
uniform float uAoStrength;
uniform float uBloomEnabled;
uniform float uBloomStrength;
uniform float uBloomNorm;
uniform float uFlareEnabled;
uniform float uToneMode;       // 0.0 = AgX, 1.0 = ACES
uniform float uGradeEnabled;
uniform float uLutValid;
uniform float uLutSize;
uniform float uLutStrength;
uniform float uSat;
uniform float uContrast;
uniform vec3 uLift;
uniform vec3 uGamma;
uniform vec3 uGain;
uniform float uVignette;
uniform float uChromaticAberration;
uniform float uGrain;
uniform float uDrops;
uniform float uDither;
varying vec2 vUv;

float luma( vec3 c ) { return dot( c, vec3( 0.2126, 0.7152, 0.0722 ) ); }

// --- AgX Filmic Tone Mapping (inset -> log2 -> 6th-order sigmoid -> outset + broadcast punch) ---
vec3 agxDefaultContrastApprox( vec3 x ) {
  vec3 x2 = x * x;
  vec3 x4 = x2 * x2;
  return + 15.5     * x4 * x2
         - 40.14    * x4 * x
         + 31.96    * x4
         - 6.868    * x2 * x
         + 0.4298   * x2
         + 0.1191   * x
         - 0.00232;
}

vec3 toneMapAgX( vec3 val ) {
  const mat3 agx_mat = mat3(
    0.842479062253094,  0.0423282422610123, 0.0423756549057051,
    0.0784335999999992, 0.878468636469772,  0.0784336,
    0.0792237451477643, 0.0791661274605434, 0.879142973793104
  );
  const mat3 agx_mat_inv = mat3(
     1.19687900512017,   -0.0528968517574562, -0.0529716355144438,
    -0.0980208811401368,  1.15190312990417,   -0.0980434501171241,
    -0.0990297440797205, -0.0989611768448433,  1.15107367264116
  );

  val = max( val, vec3( 1e-6 ) );
  val = agx_mat * val;

  // Log2 encoding spanning [-12.47393, +4.026069] EV
  const float minEv = -12.47393;
  const float maxEv =   4.026069;
  val = clamp( log2( val ), minEv, maxEv );
  val = ( val - minEv ) / ( maxEv - minEv );

  // Sigmoid tone curve (outputs display-encoded sRGB-like response)
  val = agxDefaultContrastApprox( val );
  val = agx_mat_inv * val;

  // Subtle broadcast punch (keeps blacks rich and team liveries vivid without darkening midtones)
  val = clamp( val, 0.0, 1.0 );
  vec3 lin = pow( val, vec3( 2.2 ) );
  float y = luma( lin );
  lin = mix( vec3( y ), lin, 1.08 );
  lin = pow( max( lin, vec3( 0.0 ) ), vec3( 1.03 ) );
  return clamp( lin, 0.0, 1.0 );
}

// --- ACES Filmic Tone Mapping (RRT + ODT fit for broadcast A/B comparison) ---
vec3 rrtAndOdtFit( vec3 v ) {
  vec3 a = v * ( v + 0.0245786 ) - 0.000090537;
  vec3 b = v * ( 0.983729 * v + 0.4329510 ) + 0.238081;
  return a / b;
}

vec3 toneMapACES( vec3 color ) {
  const mat3 I = mat3(
    vec3( 0.59719, 0.07600, 0.02840 ),
    vec3( 0.35458, 0.90834, 0.13383 ),
    vec3( 0.04823, 0.01566, 0.83777 )
  );
  const mat3 O = mat3(
    vec3(  1.60475, -0.10208, -0.00327 ),
    vec3( -0.53108,  1.10813, -0.07276 ),
    vec3( -0.07367, -0.00605,  1.07602 )
  );
  // Match Three.js ACESFilmicToneMapping exposure calibration (1.0 / 0.6)
  color = I * ( color / 0.6 );
  color = rrtAndOdtFit( color );
  color = O * color;
  return clamp( color, 0.0, 1.0 );
}

vec3 toSRGB( vec3 c ) {
  c = clamp( c, 0.0, 1.0 );
  return mix( pow( c, vec3( 1.0 / 2.4 ) ) * 1.055 - 0.055, c * 12.92, vec3( lessThanEqual( c, vec3( 0.0031308 ) ) ) );
}

// Trilinear sample of an N^2 x N horizontal strip LUT (N slices of N x N; supports 256x16, 1024x32, etc.)
vec3 sampleLutStrip( vec3 rgb ) {
  float N = max( 2.0, uLutSize );
  float Nm1 = N - 1.0;
  vec3 c = clamp( rgb, 0.0, 1.0 ) * Nm1;
  float b0 = floor( c.b );
  float b1 = min( Nm1, b0 + 1.0 );
  float bf = c.b - b0;

  float invW = 1.0 / ( N * N );
  float u0 = ( b0 * N + c.r + 0.5 ) * invW;
  float u1 = ( b1 * N + c.r + 0.5 ) * invW;
  // LUT PNG row y=0 is G=0 at top of image; with WebGL flipY=true, row 0 maps to v=1.0
  float v = 1.0 - ( c.g + 0.5 ) / N;

  vec3 s0 = texture2D( tLut, vec2( u0, v ) ).rgb;
  vec3 s1 = texture2D( tLut, vec2( u1, v ) ).rgb;
  return mix( s0, s1, bf );
}

float h21( vec2 p ) {
  p = fract( p * vec2( 123.34, 456.21 ) );
  p += dot( p, p + 45.32 );
  return fract( p.x * p.y );
}

vec3 rainBeads( vec2 uv, float scale, float t ) {
  vec2 g = uv * vec2( scale * uAspect, scale );
  vec2 id = floor( g );
  float n = h21( id ), n2 = h21( id + 17.3 );
  float life = fract( t * ( 0.05 + 0.09 * n2 ) + n * 9.0 );
  g.y += life * life * ( 0.35 + 0.9 * n2 ) * step( 0.72, n );
  id = floor( g ); n = h21( id ); n2 = h21( id + 17.3 );
  vec2 c = fract( g ) - 0.5 - ( vec2( n, n2 ) - 0.5 ) * 0.6;
  float r = 0.075 + 0.14 * n2 * n2;
  float d = length( c * vec2( 1.0, 0.86 ) );
  float m = smoothstep( r, r * 0.82, d )
          * step( 1.0 - uDrops * 0.45, h21( id + 3.1 ) )
          * smoothstep( 1.0, 0.85, life )
          * smoothstep( 0.0, 0.05, life );
  return vec3( c * vec2( 1.0, 0.86 ) / r, m );
}

vec3 sampleHdr( vec2 uv ) {
  return clamp( texture2D( tScene, clamp( uv * uSceneUvScale, vec2( 0.0 ), uSceneUvMax ) ).rgb, vec3( 0.0 ), vec3( 64.0 ) );
}

// Pre-tonemap bright-edge / firefly AA:
// Hardware WebGL2 MSAA resolves in linear HDR before tonemapping, so subpixel bright specular edges
// (halo rim, wet highlights, floodlights, thin wires) can stair-step or sparkle when resolved above 1.0.
// Strictly skips <= 1.15 pixels so cockpit text, HUD-adjacent detail, and midtones suffer ZERO blur.
vec3 sampleHdrAA( vec2 uv ) {
  vec3 c = sampleHdr( uv );
  if ( uFireflyAA < 0.5 ) return c;
  float yC = luma( c );
  if ( yC <= 1.15 ) return c;

  vec2 uvBase = uv * uSceneUvScale;
  vec3 n = clamp( texture2D( tScene, clamp( uvBase + vec2( 0.0,  uSceneTexel.y ), vec2( 0.0 ), uSceneUvMax ) ).rgb, vec3( 0.0 ), vec3( 64.0 ) );
  vec3 s = clamp( texture2D( tScene, clamp( uvBase + vec2( 0.0, -uSceneTexel.y ), vec2( 0.0 ), uSceneUvMax ) ).rgb, vec3( 0.0 ), vec3( 64.0 ) );
  vec3 e = clamp( texture2D( tScene, clamp( uvBase + vec2(  uSceneTexel.x, 0.0 ), vec2( 0.0 ), uSceneUvMax ) ).rgb, vec3( 0.0 ), vec3( 64.0 ) );
  vec3 w = clamp( texture2D( tScene, clamp( uvBase + vec2( -uSceneTexel.x, 0.0 ), vec2( 0.0 ), uSceneUvMax ) ).rgb, vec3( 0.0 ), vec3( 64.0 ) );

  float yN = luma( n ), yS = luma( s ), yE = luma( e ), yW = luma( w );
  float nbMax = max( max( yN, yS ), max( yE, yW ) );
  float nbMin = min( min( yN, yS ), min( yE, yW ) );

  // 1. Suppress isolated 1-pixel HDR fireflies (sparkling leaves/wires/glints) while keeping hue intact
  if ( yC > nbMax * 1.45 ) {
    float targetY = mix( yC, max( 1.15, nbMax * 1.32 ), 0.72 );
    c *= targetY / max( yC, 1e-4 );
    yC = targetY;
  }

  // 2. Perceptual Karis softening ONLY on high-contrast HDR bright edges (never dims solid floodlight cores)
  if ( yC > 1.55 && nbMin < 0.42 ) {
    float ratio = yC / max( nbMin, 0.06 );
    if ( ratio > 5.0 ) {
      float wC = 1.0 / ( 1.0 + yC );
      float wN = 1.0 / ( 1.0 + yN );
      float wS = 1.0 / ( 1.0 + yS );
      float wE = 1.0 / ( 1.0 + yE );
      float wW = 1.0 / ( 1.0 + yW );
      vec3 karis = ( c * wC + n * wN + s * wS + e * wE + w * wW ) / max( wC + wN + wS + wE + wW, 1e-4 );
      float edgeW = smoothstep( 5.0, 14.0, ratio ) * 0.34;
      c = mix( c, karis, edgeW );
    }
  }
  return c;
}

void main() {
  vec2 uv = vUv;
  vec2 bead = vec2( 0.0 );
  float wetBead = 0.0;

  // Optional water beads on camera lens (active only when uDrops > 0)
  if ( uDrops > 0.005 ) {
    vec3 b1 = rainBeads( uv, 24.0, uTime );
    vec3 b2 = rainBeads( uv + 0.37, 43.0, uTime * 1.3 );
    if ( b2.z > b1.z ) b1 = b2;
    wetBead = clamp( b1.z, 0.0, 1.0 );
    bead = b1.xy;
    uv -= bead * wetBead * ( 0.025 + 0.025 * dot( bead, bead ) );
  }

  // Gentle optical chromatic aberration (zero at screen center, subtle near edges)
  vec3 col;
  if ( uChromaticAberration > 0.00005 ) {
    vec2 fromCenter = uv - 0.5;
    float r2 = dot( fromCenter, fromCenter );
    vec2 caOff = fromCenter * r2 * uChromaticAberration;
    vec3 cCenter = sampleHdrAA( uv );
    col.r = sampleHdr( uv + caOff ).r;
    col.g = cCenter.g;
    col.b = sampleHdr( uv - caOff ).b;
    // Keep firefly suppression consistent across channels when CA is subtle
    float yRaw = luma( col );
    float yClean = luma( cCenter );
    if ( yRaw > yClean * 1.25 && yClean > 0.01 ) col *= ( yClean * 1.15 ) / yRaw;
  } else {
    col = sampleHdrAA( uv );
  }

  // Half-res depth-aware GTAO: modulate diffuse/indirect regions without killing bright specular sun glints
  if ( uAoEnabled > 0.5 ) {
    float ao = texture2D( tAo, clamp( uv * uAoUvScale, vec2( 0.0 ), uAoUvMax ) ).r;
    float y = luma( col );
    float specProtect = smoothstep( 0.85, 3.2, y );
    float aoEff = mix( ao, 1.0, specProtect * 0.80 );
    col *= mix( 1.0, aoEff, clamp( uAoStrength, 0.0, 1.5 ) );
  }

  // Threshold-free energy-conserving bloom
  if ( uBloomEnabled > 0.5 && uBloomStrength > 0.0005 ) {
    vec3 bl = texture2D( tBloom, clamp( uv, vec2( 0.0 ), uBloomUvMax ) ).rgb * uBloomNorm;
    col = mix( col, bl, clamp( uBloomStrength, 0.0, 0.35 ) );
  }

  // Sun lens flare + subtle lens dirt
  if ( uFlareEnabled > 0.5 ) {
    vec3 fl = texture2D( tFlare, clamp( uv, vec2( 0.0 ), vec2( 1.0 ) ) ).rgb;
    col += fl;
  }

  // Exposure + Filmic Tone Mapping (AgX default, ACES switchable)
  col *= uExposure;
  if ( uToneMode < 0.5 ) {
    col = toneMapAgX( col );
  } else {
    col = toneMapACES( col );
  }

  // Natural cos^4 optical vignette in linear space
  if ( uVignette > 0.001 ) {
    vec2 q = vUv - 0.5;
    q.x *= mix( 1.0, uAspect, 0.35 );
    col *= 1.0 - uVignette * smoothstep( 0.36, 0.98, length( q ) * 1.24 );
  }

  // Lens bead rim darkening + top specular highlight
  if ( wetBead > 0.001 ) {
    float rim = dot( bead, bead );
    col *= 1.0 - wetBead * ( 0.06 + 0.28 * rim * rim );
    col += wetBead * 0.42 * pow( max( 0.0, 1.0 - length( bead - vec2( -0.4, 0.48 ) ) * 1.9 ), 2.0 );
  }

  // Convert to display sRGB
  col = toSRGB( col );

  // Broadcast Color Grade (validated 3D strip LUT + lift/gamma/gain + sat/contrast; exact identity if LUT missing/invalid)
  if ( uGradeEnabled > 0.5 ) {
    if ( uLutValid > 0.5 && uLutStrength > 0.005 ) {
      vec3 lutCol = sampleLutStrip( col );
      col = mix( col, lutCol, clamp( uLutStrength, 0.0, 1.0 ) );
    }
    float y = luma( col );
    col = mix( vec3( y ), col, uSat );
    col = ( col - 0.45 ) * uContrast + 0.45;
    col = pow( max( col, vec3( 0.0 ) ), uGamma );
    col = col * uGain + uLift * ( 1.0 - col );
  }

  // Subtle photographic micro-grain (stronger slightly in shadows, avoids plastic CG smoothness)
  if ( uGrain > 0.0005 ) {
    vec2 gUv = gl_FragCoord.xy * uNoiseScale + fract( vec2( uTime * 1.37, uTime * 2.13 ) );
    float gn = texture2D( tBlueNoise, gUv ).r - 0.5;
    float shadowWeight = mix( 1.15, 0.55, luma( col ) );
    col += gn * uGrain * shadowWeight;
  }

  // Triangular-PDF blue-noise dither eliminates 8-bit sky gradient banding
  if ( uDither > 0.5 ) {
    vec2 bn = texture2D( tBlueNoise, gl_FragCoord.xy * uNoiseScale ).rg;
    float triDither = ( bn.r + bn.g - 1.0 ) / 255.0;
    col += triDither;
  }

  vec3 outCol = clamp( col, 0.0, 1.0 );
  // Pack perceptual sRGB luma into alpha for zero-extra-bandwidth FXAA present pass
  float srgbLuma = dot( outCol, vec3( 0.299, 0.587, 0.114 ) );
  gl_FragColor = vec4( outCol, srgbLuma );
}
`;

// ---------------------------------------------------------------------------
// 6. Morphological Color-Edge Anti-Aliasing (SMAA-style Edge Detection + Span Blend)
// ---------------------------------------------------------------------------
const AA_EDGE_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tSrc;
uniform vec2 uTexel;
uniform vec2 uUvScale;
uniform vec2 uUvMax;
uniform float uThreshold;
varying vec2 vUv;

float colorDelta( vec3 a, vec3 b ) {
  vec3 d = abs( a - b );
  return max( d.r, max( d.g, d.b ) );
}

void main() {
  vec2 baseUv = vUv * uUvScale;
  vec3 C   = texture2D( tSrc, clamp( baseUv, vec2( 0.0 ), uUvMax ) ).rgb;
  vec3 C_L = texture2D( tSrc, clamp( baseUv + vec2( -uTexel.x, 0.0 ), vec2( 0.0 ), uUvMax ) ).rgb;
  vec3 C_T = texture2D( tSrc, clamp( baseUv + vec2( 0.0,  uTexel.y ), vec2( 0.0 ), uUvMax ) ).rgb;
  vec3 C_R = texture2D( tSrc, clamp( baseUv + vec2(  uTexel.x, 0.0 ), vec2( 0.0 ), uUvMax ) ).rgb;
  vec3 C_B = texture2D( tSrc, clamp( baseUv + vec2( 0.0, -uTexel.y ), vec2( 0.0 ), uUvMax ) ).rgb;

  float dL = colorDelta( C, C_L );
  float dT = colorDelta( C, C_T );
  float dR = colorDelta( C, C_R );
  float dB = colorDelta( C, C_B );

  // Local contrast adaptation preserves crisp wheel display text & fine carbon weave;
  // continuous smoothstep ramp eliminates binary edge-toggle flicker from 1/255 sky drift
  float maxD = max( max( dL, dT ), max( dR, dB ) );
  float localThr = max( uThreshold, maxD * 0.44 );

  float edgeH = smoothstep( localThr * 0.90, localThr * 1.45, dT ); // horizontal edge above current pixel
  float edgeV = smoothstep( localThr * 0.90, localThr * 1.45, dL ); // vertical edge left of current pixel

  gl_FragColor = vec4( edgeV, edgeH, 0.0, 1.0 );
}
`;

const AA_BLEND_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tSrc;
uniform sampler2D tEdges;
uniform vec2 uTexel;
uniform vec2 uUvScale;
uniform vec2 uUvMax;
uniform float uMaxSteps;
varying vec2 vUv;

float sampleEdgeV( vec2 uv ) { return texture2D( tEdges, clamp( uv, vec2( 0.0 ), uUvMax ) ).r; }
float sampleEdgeH( vec2 uv ) { return texture2D( tEdges, clamp( uv, vec2( 0.0 ), uUvMax ) ).g; }

vec2 traceH( vec2 edgeBase ) {
  float leftSpan = 0.0, rightSpan = 0.0;
  float leftCross = 0.0, rightCross = 0.0;
  float wL = 1.0, wR = 1.0;

  for ( float i = 1.0; i <= 10.0; i += 1.0 ) {
    if ( i > uMaxSteps ) break;
    vec2 pL = edgeBase - vec2( uTexel.x * i, 0.0 );
    float eh = smoothstep( 0.18, 0.85, sampleEdgeH( pL ) );
    if ( eh < 0.99 ) {
      leftCross += wL * ( 1.0 - eh ) * sampleEdgeV( pL + vec2( uTexel.x, 0.0 ) );
    }
    wL *= eh;
    leftSpan += wL;
    if ( wL < 0.03 ) break;
  }
  for ( float i = 1.0; i <= 10.0; i += 1.0 ) {
    if ( i > uMaxSteps ) break;
    vec2 pR = edgeBase + vec2( uTexel.x * i, 0.0 );
    float eh = smoothstep( 0.18, 0.85, sampleEdgeH( pR ) );
    if ( eh < 0.99 ) {
      rightCross += wR * ( 1.0 - eh ) * sampleEdgeV( pR );
    }
    wR *= eh;
    rightSpan += wR;
    if ( wR < 0.03 ) break;
  }

  float span = leftSpan + rightSpan + 1.0;
  float nearer = min( leftSpan, rightSpan );
  float crossMix = smoothstep( -0.5, 0.5, rightSpan - leftSpan );
  float hasCross = mix( rightCross, leftCross, crossMix );
  float area = clamp( ( 0.5 - ( nearer + 0.5 ) / ( span + 0.001 ) ), 0.0, 0.5 );
  float blend = area * ( 0.65 + 0.35 * clamp( hasCross, 0.0, 1.0 ) );
  return vec2( blend, span );
}

vec2 traceV( vec2 edgeBase ) {
  float upSpan = 0.0, downSpan = 0.0;
  float upCross = 0.0, downCross = 0.0;
  float wU = 1.0, wD = 1.0;

  for ( float i = 1.0; i <= 10.0; i += 1.0 ) {
    if ( i > uMaxSteps ) break;
    vec2 pU = edgeBase + vec2( 0.0, uTexel.y * i );
    float ev = smoothstep( 0.18, 0.85, sampleEdgeV( pU ) );
    if ( ev < 0.99 ) {
      upCross += wU * ( 1.0 - ev ) * sampleEdgeH( pU );
    }
    wU *= ev;
    upSpan += wU;
    if ( wU < 0.03 ) break;
  }
  for ( float i = 1.0; i <= 10.0; i += 1.0 ) {
    if ( i > uMaxSteps ) break;
    vec2 pD = edgeBase - vec2( 0.0, uTexel.y * i );
    float ev = smoothstep( 0.18, 0.85, sampleEdgeV( pD ) );
    if ( ev < 0.99 ) {
      downCross += wD * ( 1.0 - ev ) * sampleEdgeH( pD + vec2( 0.0, uTexel.y ) );
    }
    wD *= ev;
    downSpan += wD;
    if ( wD < 0.03 ) break;
  }

  float span = upSpan + downSpan + 1.0;
  float nearer = min( upSpan, downSpan );
  float crossMix = smoothstep( -0.5, 0.5, downSpan - upSpan );
  float hasCross = mix( downCross, upCross, crossMix );
  float area = clamp( ( 0.5 - ( nearer + 0.5 ) / ( span + 0.001 ) ), 0.0, 0.5 );
  float blend = area * ( 0.65 + 0.35 * clamp( hasCross, 0.0, 1.0 ) );
  return vec2( blend, span );
}

void main() {
  vec2 baseUv = vUv * uUvScale;
  vec2 uv = clamp( baseUv, vec2( 0.0 ), uUvMax );
  vec3 center = texture2D( tSrc, uv ).rgb;
  vec2 e = texture2D( tEdges, uv ).rg;
  float eR = sampleEdgeV( baseUv + vec2( uTexel.x, 0.0 ) );
  float eB = sampleEdgeH( baseUv - vec2( 0.0, uTexel.y ) );

  if ( e.r + e.g + eR + eB < 0.02 ) {
    gl_FragColor = vec4( center, 0.0 );
    return;
  }

  vec3 acc = center;
  float totalW = 1.0;
  float maxBlend = 0.0;

  // Horizontal edges above and/or below (independent continuous weights eliminate dirY flips)
  float spanH = 0.0;
  vec3 nbT = center;
  vec3 nbB = center;
  if ( e.g > 0.02 ) {
    vec2 resT = traceH( baseUv );
    spanH = max( spanH, resT.y );
    float bT = resT.x * e.g;
    nbT = texture2D( tSrc, clamp( baseUv + vec2( 0.0, uTexel.y ), vec2( 0.0 ), uUvMax ) ).rgb;
    if ( bT > 0.002 ) {
      acc += nbT * bT;
      totalW += bT;
      maxBlend = max( maxBlend, bT * 2.0 );
    }
  }
  if ( eB > 0.02 ) {
    vec2 resB = traceH( baseUv - vec2( 0.0, uTexel.y ) );
    spanH = max( spanH, resB.y );
    float bB = resB.x * eB;
    nbB = texture2D( tSrc, clamp( baseUv - vec2( 0.0, uTexel.y ), vec2( 0.0 ), uUvMax ) ).rgb;
    if ( bB > 0.002 ) {
      acc += nbB * bB;
      totalW += bB;
      maxBlend = max( maxBlend, bB * 2.0 );
    }
  }
  // 1-pixel thin horizontal wire/armco feature (continuous bracketed strength over span >= 2..3.5 px)
  float thinH = min( e.g, eB ) * smoothstep( 2.0, 3.5, spanH );
  if ( thinH > 0.01 ) {
    acc += ( nbT + nbB ) * ( 0.14 * thinH );
    totalW += 0.28 * thinH;
    maxBlend = max( maxBlend, 0.65 * thinH );
  }

  // Vertical edges left and/or right (independent continuous weights eliminate dirX flips)
  float spanV = 0.0;
  vec3 nbL = center;
  vec3 nbR = center;
  if ( e.r > 0.02 ) {
    vec2 resL = traceV( baseUv );
    spanV = max( spanV, resL.y );
    float bL = resL.x * e.r;
    nbL = texture2D( tSrc, clamp( baseUv - vec2( uTexel.x, 0.0 ), vec2( 0.0 ), uUvMax ) ).rgb;
    if ( bL > 0.002 ) {
      acc += nbL * bL;
      totalW += bL;
      maxBlend = max( maxBlend, bL * 2.0 );
    }
  }
  if ( eR > 0.02 ) {
    vec2 resR = traceV( baseUv + vec2( uTexel.x, 0.0 ) );
    spanV = max( spanV, resR.y );
    float bR = resR.x * eR;
    nbR = texture2D( tSrc, clamp( baseUv + vec2( uTexel.x, 0.0 ), vec2( 0.0 ), uUvMax ) ).rgb;
    if ( bR > 0.002 ) {
      acc += nbR * bR;
      totalW += bR;
      maxBlend = max( maxBlend, bR * 2.0 );
    }
  }
  // 1-pixel thin vertical wire/post/truss bar
  float thinV = min( e.r, eR ) * smoothstep( 2.0, 3.5, spanV );
  if ( thinV > 0.01 ) {
    acc += ( nbL + nbR ) * ( 0.14 * thinV );
    totalW += 0.28 * thinV;
    maxBlend = max( maxBlend, 0.65 * thinV );
  }

  // Pack edge-blend mask into alpha so CAS never re-sharpens anti-aliased edges
  gl_FragColor = vec4( acc / totalW, clamp( maxBlend, 0.0, 1.0 ) );
}
`;

// ---------------------------------------------------------------------------
// 6b. Fast Single-Pass Temporally-Smooth FXAA + Edge-Masked CAS + Dither (Low Tier, 0 extra RTs)
// ---------------------------------------------------------------------------
const FXAA_PRESENT_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tSrc;
uniform sampler2D tBlueNoise;
uniform vec2 uSrcUvScale;
uniform vec2 uSrcUvMax;
uniform vec2 uSrcTexel;
uniform vec2 uNoiseScale;
uniform float uSharpness;
uniform float uGrain;
uniform float uTime;
uniform float uDither;
varying vec2 vUv;

vec4 tap4( vec2 uv ) {
  return texture2D( tSrc, clamp( uv, vec2( 0.0 ), uSrcUvMax ) );
}

void main() {
  vec2 uv = vUv * uSrcUvScale;
  vec4 cM = tap4( uv );
  vec4 cN = tap4( uv + vec2( 0.0,  uSrcTexel.y ) );
  vec4 cS = tap4( uv + vec2( 0.0, -uSrcTexel.y ) );
  vec4 cE = tap4( uv + vec2(  uSrcTexel.x, 0.0 ) );
  vec4 cW = tap4( uv + vec2( -uSrcTexel.x, 0.0 ) );

  float lM = cM.a;
  float lN = cN.a;
  float lS = cS.a;
  float lE = cE.a;
  float lW = cW.a;

  float lMin = min( lM, min( min( lN, lS ), min( lE, lW ) ) );
  float lMax = max( lM, max( max( lN, lS ), max( lE, lW ) ) );
  float lRange = lMax - lMin;

  vec3 col = cM.rgb;
  float aaMask = 0.0;
  float thr = max( 0.0312, lMax * 0.125 );

  if ( lRange > thr * 0.70 ) {
    float aaGate = smoothstep( thr * 0.70, thr * 1.35, lRange );
    float lNW = tap4( uv + vec2( -uSrcTexel.x,  uSrcTexel.y ) ).a;
    float lNE = tap4( uv + vec2(  uSrcTexel.x,  uSrcTexel.y ) ).a;
    float lSW = tap4( uv + vec2( -uSrcTexel.x, -uSrcTexel.y ) ).a;
    float lSE = tap4( uv + vec2(  uSrcTexel.x, -uSrcTexel.y ) ).a;

    float lNS = lN + lS;
    float lEW = lE + lW;
    float edgeH = abs( -2.0 * lW + lNW + lSW ) + abs( -2.0 * lM + lNS ) * 2.0 + abs( -2.0 * lE + lNE + lSE );
    float edgeV = abs( -2.0 * lN + lNW + lNE ) + abs( -2.0 * lM + lEW ) * 2.0 + abs( -2.0 * lS + lSW + lSE );
    bool isHoriz = edgeH >= edgeV;
    float orientConf = smoothstep( 0.0, 0.22 * lRange + 0.025, abs( edgeH - edgeV ) );

    float l1 = isHoriz ? lS : lW;
    float l2 = isHoriz ? lN : lE;
    float g1 = abs( l1 - lM );
    float g2 = abs( l2 - lM );
    bool is1Steepest = g1 >= g2;
    float sideConf = smoothstep( 0.0, 0.18 * lRange + 0.02, abs( g1 - g2 ) );
    float gradScaled = 0.25 * max( g1, g2 );

    float stepLen = isHoriz ? uSrcTexel.y : uSrcTexel.x;
    float lLocalAvg = 0.0;
    if ( is1Steepest ) {
      stepLen = -stepLen;
      lLocalAvg = 0.5 * ( l1 + lM );
    } else {
      lLocalAvg = 0.5 * ( l2 + lM );
    }

    float edgeOff = 0.0;
    float dirConf = aaGate * orientConf * sideConf;
    if ( dirConf > 0.005 ) {
      vec2 curUv = uv;
      if ( isHoriz ) curUv.y += stepLen * 0.5;
      else curUv.x += stepLen * 0.5;

      vec2 off = isHoriz ? vec2( uSrcTexel.x, 0.0 ) : vec2( 0.0, uSrcTexel.y );
      vec2 uv1 = curUv - off;
      vec2 uv2 = curUv + off;

      // Soft 5-step span search eliminates binary stop/goodSpan flips on 1/255 sky drift
      float dist1 = 0.0, dist2 = 0.0;
      float w1 = 1.0, w2 = 1.0;
      float lEnd1 = 0.0, lEnd2 = 0.0;
      float gLo = max( gradScaled * 0.65, 0.012 );
      float gHi = max( gradScaled * 1.35, 0.028 );
      for ( int i = 0; i < 5; i++ ) {
        float stepMul = ( i == 0 ) ? 1.0 : ( i < 3 ? 1.5 : 2.5 );
        if ( w1 > 0.03 ) {
          float d = tap4( uv1 ).a - lLocalAvg;
          float s1 = smoothstep( gLo, gHi, abs( d ) );
          lEnd1 += w1 * s1 * d;
          w1 *= ( 1.0 - s1 );
          dist1 += w1 * stepMul;
          uv1 -= off * stepMul;
        }
        if ( w2 > 0.03 ) {
          float d = tap4( uv2 ).a - lLocalAvg;
          float s2 = smoothstep( gLo, gHi, abs( d ) );
          lEnd2 += w2 * s2 * d;
          w2 *= ( 1.0 - s2 );
          dist2 += w2 * stepMul;
          uv2 += off * stepMul;
        }
        if ( w1 <= 0.03 && w2 <= 0.03 ) break;
      }

      float d1 = 1.0 + dist1;
      float d2 = 1.0 + dist2;
      float distMin = min( d1, d2 );
      float spanLen = d1 + d2;
      float pxOff = max( 0.0, 0.5 - distMin / spanLen );

      float nearMix = smoothstep( -0.5, 0.5, d2 - d1 );
      float endVal = mix( lEnd2, lEnd1, nearMix );
      float centerSign = lM < lLocalAvg ? 1.0 : -1.0;
      float goodSpanW = smoothstep( 0.0, max( gradScaled * 0.75, 0.025 ), endVal * centerSign );
      edgeOff = pxOff * goodSpanW * dirConf;
    }

    if ( edgeOff > 0.002 ) {
      vec2 finalUv = uv;
      if ( isHoriz ) finalUv.y += edgeOff * stepLen;
      else finalUv.x += edgeOff * stepLen;
      col = tap4( finalUv ).rgb;
    }

    // Isotropic subpixel anti-aliasing (invariant to H/V & side flips, calms thin foliage/fence tips)
    float lAvg = ( 1.0 / 12.0 ) * ( 2.0 * ( lNS + lEW ) + ( lNW + lNE + lSW + lSE ) );
    float sub1 = clamp( abs( lAvg - lM ) / max( lRange, 1e-4 ), 0.0, 1.0 );
    float sub2 = ( -2.0 * sub1 + 3.0 ) * sub1 * sub1;
    float subOff = sub2 * sub2 * 0.30 * aaGate;
    float isoBlend = max( 0.0, subOff - edgeOff * 0.65 );
    if ( isoBlend > 0.002 ) {
      vec3 nbAvg = 0.25 * ( cN.rgb + cS.rgb + cE.rgb + cW.rgb );
      col = mix( col, nbAvg, isoBlend );
    }

    aaMask = clamp( max( edgeOff * 2.0, subOff * 2.5 ), 0.0, 1.0 );
  }

  // Edge-masked CAS preserves wheel text & asphalt crispness without amplifying AA silhouette steps
  float effSharp = uSharpness * ( 1.0 - aaMask * 0.92 );
  if ( effSharp > 0.005 ) {
    vec3 n = cN.rgb;
    vec3 s = cS.rgb;
    vec3 e = cE.rgb;
    vec3 w = cW.rgb;
    vec3 mn = min( col, min( min( n, s ), min( e, w ) ) );
    vec3 mx = max( col, max( max( n, s ), max( e, w ) ) );
    vec3 amp = sqrt( clamp( min( mn, 1.0 - mx ) / max( mx, vec3( 1e-4 ) ), 0.0, 1.0 ) );
    vec3 weight = amp * ( -0.175 * clamp( effSharp, 0.0, 1.25 ) );
    col = ( col + ( n + s + e + w ) * weight ) / ( 1.0 + 4.0 * weight );
  }

  // Optional post-AA grain (disabled by default; never feeds into AA edge detection)
  if ( uGrain > 0.0005 ) {
    vec2 gUv = gl_FragCoord.xy * uNoiseScale + fract( vec2( uTime * 1.37, uTime * 2.13 ) );
    float gn = texture2D( tBlueNoise, gUv ).r - 0.5;
    float shadowWeight = mix( 1.15, 0.55, dot( col, vec3( 0.2126, 0.7152, 0.0722 ) ) );
    col += gn * uGrain * shadowWeight;
  }

  if ( uDither > 0.5 ) {
    vec2 bn = texture2D( tBlueNoise, gl_FragCoord.xy * uNoiseScale ).rg;
    col += ( bn.r + bn.g - 1.0 ) / 255.0;
  }

  gl_FragColor = vec4( clamp( col, 0.0, 1.0 ), 1.0 );
}
`;

// ---------------------------------------------------------------------------
// 7. Contrast-Adaptive Sharpening (CAS) Upscale + Post-AA Grain + Final Blue-Noise Dither
// ---------------------------------------------------------------------------
const UPSCALE_CAS_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tSrc;
uniform sampler2D tBlueNoise;
uniform vec2 uSrcUvScale;
uniform vec2 uSrcUvMax;
uniform vec2 uSrcTexel;
uniform vec2 uNoiseScale;
uniform float uSharpness;
uniform float uEdgeProtect;
uniform float uGrain;
uniform float uTime;
uniform float uDither;
varying vec2 vUv;

vec4 tap4( vec2 uv ) {
  return texture2D( tSrc, clamp( uv, vec2( 0.0 ), uSrcUvMax ) );
}

void main() {
  vec2 uv = vUv * uSrcUvScale;
  vec4 c4 = tap4( uv );
  vec3 c = c4.rgb;

  // Attenuate sharpening on anti-aliased geometric edges (alpha carries SMAA blend mask)
  float effSharp = uSharpness * ( 1.0 - c4.a * uEdgeProtect );

  if ( effSharp > 0.005 ) {
    vec3 n = tap4( uv + vec2(  0.0,  uSrcTexel.y ) ).rgb;
    vec3 s = tap4( uv + vec2(  0.0, -uSrcTexel.y ) ).rgb;
    vec3 e = tap4( uv + vec2(  uSrcTexel.x,  0.0 ) ).rgb;
    vec3 w = tap4( uv + vec2( -uSrcTexel.x,  0.0 ) ).rgb;

    vec3 mn = min( c, min( min( n, s ), min( e, w ) ) );
    vec3 mx = max( c, max( max( n, s ), max( e, w ) ) );

    // Contrast-adaptive weight: amplifies mid-contrast detail while clamping high-contrast edges (zero halo/ringing)
    vec3 amp = clamp( min( mn, 1.0 - mx ) / max( mx, vec3( 1e-4 ) ), 0.0, 1.0 );
    amp = sqrt( amp );
    vec3 weight = amp * ( -0.175 * clamp( effSharp, 0.0, 1.25 ) );
    c = ( c + ( n + s + e + w ) * weight ) / ( 1.0 + 4.0 * weight );
  }

  // Optional post-AA grain (disabled by default; runs strictly after SMAA so edges never flicker)
  if ( uGrain > 0.0005 ) {
    vec2 gUv = gl_FragCoord.xy * uNoiseScale + fract( vec2( uTime * 1.37, uTime * 2.13 ) );
    float gn = texture2D( tBlueNoise, gUv ).r - 0.5;
    float shadowWeight = mix( 1.15, 0.55, dot( c, vec3( 0.2126, 0.7152, 0.0722 ) ) );
    c += gn * uGrain * shadowWeight;
  }

  if ( uDither > 0.5 ) {
    vec2 bn = texture2D( tBlueNoise, gl_FragCoord.xy * uNoiseScale ).rg;
    c += ( bn.r + bn.g - 1.0 ) / 255.0;
  }

  gl_FragColor = vec4( clamp( c, 0.0, 1.0 ), 1.0 );
}
`;

// ---------------------------------------------------------------------------
// Tier Presets & Look Presets
// ---------------------------------------------------------------------------
const TIER_PRESETS = {
  high: {
    renderScale: 1.0,
    msaa: true,
    gtao: true,
    gtaoSlices: 3,
    gtaoSteps: 4,
    bloom: true,
    bloomLevels: 6,
    lensFlare: true,
    speedBlur: true,
    smaa: true,
    fxaa: false,
    taa: false,
    fireflyAA: true,
    smaaSteps: 10,
    sharpen: true,
    sharpenAmount: 0.20,
    grade: true,
    ca: 0.00075,
    grain: 0.0,
    dither: true,
  },
  med: {
    renderScale: 0.85,
    msaa: false,
    gtao: true,
    gtaoSlices: 2,
    gtaoSteps: 3,
    bloom: true,
    bloomLevels: 5,
    lensFlare: true,
    speedBlur: true,
    smaa: true,
    fxaa: false,
    taa: false,
    fireflyAA: true,
    smaaSteps: 6,
    sharpen: true,
    sharpenAmount: 0.24,
    grade: true,
    ca: 0.00055,
    grain: 0.0,
    dither: true,
  },
  low: {
    renderScale: 0.75,
    msaa: false,
    gtao: false,
    gtaoSlices: 2,
    gtaoSteps: 2,
    bloom: false,
    bloomLevels: 0,
    lensFlare: false,
    speedBlur: false,
    smaa: false,
    fxaa: true,
    taa: false,
    fireflyAA: true,
    smaaSteps: 4,
    sharpen: true,
    sharpenAmount: 0.34,
    grade: true,
    ca: 0.0,
    grain: 0.0,
    dither: true,
  },
};

const LOOK_PRESETS = {
  day: {
    bloomStrength: 0.048,
    gtaoStrength: 0.48,
    gtaoRadius: 0.72,
    flareIntensity: 0.55,
    lutStrength: 0.45,
    sat: 1.03,
    contrast: 1.015,
    vignette: 0.14,
    lift: [0.0, 0.0, 0.0],
    gamma: [1.0, 1.0, 1.0],
    gain: [1.0, 1.0, 1.0],
  },
  night: {
    bloomStrength: 0.085,
    gtaoStrength: 0.45,
    gtaoRadius: 0.72,
    flareIntensity: 0.78,
    lutStrength: 0.48,
    sat: 1.04,
    contrast: 1.035,
    vignette: 0.22,
    lift: [0.0, 0.002, 0.008],
    gamma: [1.0, 1.0, 1.0],
    gain: [1.0, 1.0, 1.0],
  },
};

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function resolveTier(q) {
  const s = String(q || 'high').toLowerCase();
  if (s === 'low') return 'low';
  if (s === 'med' || s === 'medium') return 'med';
  return 'high';
}

/**
 * Validates an N^2 x N horizontal strip LUT image before binding it to the composite pass.
 * Ensures neutral grey (0.5, 0.5, 0.5) comes out within 0.03 of 0.5, pure white stays white,
 * pure black stays dark, and RGB primaries stay on their own channels.
 */
function validateStripLutImage(img) {
  if (!img) return { valid: false, reason: 'missing image' };
  const w = img.naturalWidth || img.width || 0;
  const h = img.naturalHeight || img.height || 0;
  const N = h;
  if (N < 8 || N > 64 || w !== N * N) {
    return { valid: false, reason: `invalid strip dimensions ${w}x${h} (expected N^2 x N)` };
  }
  if (typeof document === 'undefined') {
    return { valid: false, reason: 'no DOM canvas to validate LUT' };
  }
  let data;
  try {
    const cv = document.createElement('canvas');
    cv.width = w;
    cv.height = h;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    if (!ctx) return { valid: false, reason: '2D canvas unavailable' };
    ctx.drawImage(img, 0, 0, w, h);
    data = ctx.getImageData(0, 0, w, h).data;
  } catch (err) {
    return { valid: false, reason: `canvas readback failed: ${err && err.message || err}` };
  }

  const readPx = (x, y) => {
    const cx = clamp(x | 0, 0, w - 1);
    const cy = clamp(y | 0, 0, h - 1);
    const o = (cy * w + cx) * 4;
    return [data[o] / 255, data[o + 1] / 255, data[o + 2] / 255];
  };

  // Exact CPU equivalent of sampleLutStrip (trilinear over N slices of N x N)
  const sample = (rIn, gIn, bIn) => {
    const Nm1 = N - 1;
    const rc = clamp(rIn, 0, 1) * Nm1;
    const gc = clamp(gIn, 0, 1) * Nm1;
    const bc = clamp(bIn, 0, 1) * Nm1;
    const r0 = Math.floor(rc), r1 = Math.min(Nm1, r0 + 1), rf = rc - r0;
    const g0 = Math.floor(gc), g1 = Math.min(Nm1, g0 + 1), gf = gc - g0;
    const b0 = Math.floor(bc), b1 = Math.min(Nm1, b0 + 1), bf = bc - b0;
    const bilerp = (bIdx) => {
      const c00 = readPx(bIdx * N + r0, g0);
      const c10 = readPx(bIdx * N + r1, g0);
      const c01 = readPx(bIdx * N + r0, g1);
      const c11 = readPx(bIdx * N + r1, g1);
      return [0, 1, 2].map((ch) => {
        const a = c00[ch] + (c10[ch] - c00[ch]) * rf;
        const b = c01[ch] + (c11[ch] - c01[ch]) * rf;
        return a + (b - a) * gf;
      });
    };
    const s0 = bilerp(b0);
    const s1 = bilerp(b1);
    return [0, 1, 2].map((ch) => s0[ch] + (s1[ch] - s0[ch]) * bf);
  };

  const black = sample(0, 0, 0);
  const mid = sample(0.5, 0.5, 0.5);
  const white = sample(1, 1, 1);
  const red = sample(1, 0, 0);
  const green = sample(0, 1, 0);
  const blue = sample(0, 0, 1);

  if (Math.max(...black) > 0.06) {
    return { valid: false, reason: `black shifted (${black.map((v) => v.toFixed(3)).join(',')})` };
  }
  const midErr = Math.max(Math.abs(mid[0] - 0.5), Math.abs(mid[1] - 0.5), Math.abs(mid[2] - 0.5));
  const midSpread = Math.max(...mid) - Math.min(...mid);
  if (midErr > 0.03 || midSpread > 0.03) {
    return { valid: false, reason: `mid-grey 0.5 out of tolerance (${mid.map((v) => v.toFixed(3)).join(',')})` };
  }
  if (Math.min(...white) < 0.96) {
    return { valid: false, reason: `white shifted (${white.map((v) => v.toFixed(3)).join(',')})` };
  }
  if (red[0] < 0.85 || red[1] > 0.25 || red[2] > 0.25) {
    return { valid: false, reason: `red primary corrupted (${red.map((v) => v.toFixed(3)).join(',')})` };
  }
  if (green[1] < 0.85 || green[0] > 0.25 || green[2] > 0.25) {
    return { valid: false, reason: `green primary corrupted (${green.map((v) => v.toFixed(3)).join(',')})` };
  }
  if (blue[2] < 0.85 || blue[0] > 0.25 || blue[1] > 0.25) {
    return { valid: false, reason: `blue primary corrupted (${blue.map((v) => v.toFixed(3)).join(',')})` };
  }

  return { valid: true, size: N, midGrey: mid, white };
}

function makeNeutralLutTexture() {
  const W = 256, H = 16;
  const data = new Uint8Array(W * H * 4);
  for (let b = 0; b < 16; b++) {
    for (let g = 0; g < 16; g++) {
      for (let r = 0; r < 16; r++) {
        const x = b * 16 + r;
        const y = g;
        const o = (y * W + x) * 4;
        data[o] = Math.round((r / 15) * 255);
        data[o + 1] = Math.round((g / 15) * 255);
        data[o + 2] = Math.round((b / 15) * 255);
        data[o + 3] = 255;
      }
    }
  }
  const tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.flipY = true;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

function makeFallbackBlueNoise() {
  const S = 64;
  const data = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const n1 = Math.abs(Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1;
      const n2 = Math.abs(Math.sin(x * 39.346 + y * 11.135 + 1.7) * 24634.6345) % 1;
      const o = (y * S + x) * 4;
      data[o] = Math.floor(n1 * 255);
      data[o + 1] = Math.floor(n2 * 255);
      data[o + 2] = Math.floor(((n1 + n2) * 0.5) * 255);
      data[o + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, S, S, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

function makeFallbackDirt() {
  const tex = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

function computeBloomNorm(levels, weight = 0.85) {
  let sum = 0;
  let w = 1;
  for (let i = 0; i < levels; i++) {
    sum += w;
    w *= weight;
  }
  return 1 / Math.max(1, sum);
}

/**
 * Drop-in replacement for js/race/postfx.js createPostFX with full AAA HDR post-processing
 * and zero-allocation runtime pass controls.
 */
export function createPostFX(renderer, opts = {}) {
  const {
    quality = 'high',
    night = false,
    samples = 4,
    textureBase = 'assets/textures/look',
    toneMapping = 'agx',
    tier: perfTier = null,
    settings = null,
  } = opts;

  const gl2 = !!renderer.capabilities.isWebGL2;
  const canHDR = gl2 && (
    renderer.extensions.has('EXT_color_buffer_float') ||
    renderer.extensions.has('EXT_color_buffer_half_float')
  );
  const explicitSamples = opts.samples !== undefined && opts.samples !== null;
  const requestedSamples = explicitSamples
    ? (opts.samples | 0)
    : (settings && typeof settings.msaa === 'number' ? settings.msaa : (samples | 0));
  const maxSamples = gl2 ? Math.min(Math.max(0, requestedSamples), renderer.capabilities.maxSamples || 4) : 0;

  const look = { ...(night ? LOOK_PRESETS.night : LOOK_PRESETS.day) };
  let tier = resolveTier(quality || perfTier);
  const cfg = {
    ...TIER_PRESETS[tier],
    toneMode: String(toneMapping).toLowerCase() === 'aces' ? 'aces' : 'agx',
    exposureMul: 1.0,
    speedMps: 0.0,
    speedBlurStrength: 1.0,
    wet: 0.0,
    drops: 0.0,
    bloomStrength: look.bloomStrength,
    gtaoStrength: look.gtaoStrength,
    gtaoRadius: look.gtaoRadius,
    flareIntensity: look.flareIntensity,
    lutStrength: look.lutStrength,
    sat: look.sat,
    contrast: look.contrast,
    vignette: look.vignette,
    lift: [...look.lift],
    gamma: [...look.gamma],
    gain: [...look.gain],
    sunPos: new THREE.Vector2(0.76, 0.78),
    sunVis: 0.0,
    sunColor: new THREE.Color(1.0, 0.94, 0.84),
    carScreenCenter: new THREE.Vector2(0.5, 0.43),
    carMaskDepth: 8.8,
    nearPassMode: false,
    bypass: false,
  };

  // Apply perf tier settings when passed by drive/view.js ({ ao, bloom, speedBlur, msaa, renderScale })
  if (settings && typeof settings === 'object') {
    if (settings.ao != null) {
      cfg.gtao = typeof settings.ao === 'object' ? !!settings.ao.enabled : !!settings.ao;
    }
    if (settings.bloom != null) {
      cfg.bloom = typeof settings.bloom === 'object' ? !!settings.bloom.enabled : !!settings.bloom;
      if (typeof settings.bloom === 'object' && settings.bloom.levels >= 2) {
        cfg.bloomLevels = clamp(Math.round(settings.bloom.levels), 2, 6);
      }
    }
    if (settings.speedBlur != null) {
      cfg.speedBlur = typeof settings.speedBlur === 'object' ? !!settings.speedBlur.enabled : !!settings.speedBlur;
    }
    if (settings.msaa != null && !explicitSamples) {
      cfg.msaa = typeof settings.msaa === 'number' ? settings.msaa > 0 : !!settings.msaa;
    }
    if (settings.renderScale != null) {
      const rs = typeof settings.renderScale === 'object'
        ? (settings.renderScale.default != null ? settings.renderScale.default : 1.0)
        : Number(settings.renderScale);
      if (Number.isFinite(rs)) cfg.renderScale = clamp(rs, 0.5, 1.0);
    }
  }
  if (explicitSamples) cfg.msaa = maxSamples > 0;
  if (opts.renderScale != null) cfg.renderScale = clamp(Number(opts.renderScale), 0.5, 1.0);
  if (maxSamples === 0) cfg.msaa = false;

  // Optional URL evaluation switches (?legacyaa=1, ?aa=off|fxaa|smaa, ?taa=1|0, ?fireflyaa=0|1) for A/B testing
  if (typeof window !== 'undefined' && window.location && window.location.search) {
    try {
      const sp = new URLSearchParams(window.location.search);
      if (sp.get('legacyaa') === '1') {
        cfg.legacyAA = true;
        cfg.fireflyAA = false;
        cfg.taa = false;
        if (tier === 'low') { cfg.fxaa = false; cfg.smaa = false; cfg.sharpenAmount = 0.58; cfg.grain = 0.0; }
        else if (tier === 'med') { cfg.fxaa = false; cfg.smaa = true; cfg.sharpenAmount = 0.45; cfg.grain = 0.006; }
        else { cfg.fxaa = false; cfg.smaa = true; cfg.sharpenAmount = 0.22; cfg.grain = 0.0075; }
      }
      const aaParam = (sp.get('aa') || '').toLowerCase();
      if (aaParam === 'off' || aaParam === 'none') { cfg.smaa = false; cfg.fxaa = false; }
      else if (aaParam === 'fxaa') { cfg.smaa = false; cfg.fxaa = true; }
      else if (aaParam === 'smaa') { cfg.smaa = true; cfg.fxaa = false; }
      const taaParam = sp.get('taa');
      if (taaParam === '1' || taaParam === 'true') cfg.taa = true;
      else if (taaParam === '0' || taaParam === 'false') cfg.taa = false;
      const ffParam = sp.get('fireflyaa');
      if (ffParam === '0' || ffParam === 'false') cfg.fireflyAA = false;
      else if (ffParam === '1' || ffParam === 'true') cfg.fireflyAA = true;
    } catch (_) { /* ignore malformed URL */ }
  }

  // Fullscreen triangle geometry (3 vertices, zero diagonal seam)
  const triGeo = new THREE.BufferGeometry();
  triGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  triGeo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 2, 0, 0, 2]), 2));
  const quad = new THREE.Mesh(triGeo, null);
  quad.frustumCulled = false;
  const qscene = new THREE.Scene();
  qscene.add(quad);
  const qcam = new THREE.Camera();

  // Auxiliary textures loaded asynchronously from assets/textures/look/ via import.meta.url (works from any HTML path)
  const baseUrl = opts.textureBase
    ? new URL((textureBase.endsWith('/') ? textureBase : textureBase + '/'), typeof window !== 'undefined' ? window.location.href : import.meta.url).href
    : new URL('../../../assets/textures/look/', import.meta.url).href;

  let blueNoiseTex = makeFallbackBlueNoise();
  let lutTex = makeNeutralLutTexture();
  let lensDirtTex = makeFallbackDirt();
  const ownedTextures = new Set([blueNoiseTex, lutTex, lensDirtTex]);

  // blue_noise_64.png (exact noise) and lut_broadcast.png (Canvas 2D validated strip LUT) stay PNG
  const POST_NO_KTX2 = new Set(['blue_noise_64.png', 'lut_broadcast.png']);
  function loadAuxTexture(file, configure, apply) {
    loadTextureAsync(baseUrl + file, {
      renderer,
      srgb: file === 'lens_dirt.png',
      flipY: true,
      preferKtx2: !POST_NO_KTX2.has(file),
    }).then(
      (tex) => {
        if (disposed) { tex.dispose(); return; }
        configure(tex);
        if (tex.isCompressedTexture) {
          tex.generateMipmaps = false;
          if (tex.mipmaps && tex.mipmaps.length > 1) tex.minFilter = THREE.LinearMipmapLinearFilter;
        }
        ownedTextures.add(tex);
        apply(tex);
      },
      () => { /* keep clean procedural fallback */ }
    );
  }

  const mkMat = (name, frag, uniforms, extra = {}) => new THREE.ShaderMaterial({
    name,
    vertexShader: FULLSCREEN_VERT,
    fragmentShader: frag,
    uniforms,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    ...extra,
  });

  const mats = {
    gtao: mkMat('post-gtao', GTAO_FRAG, {
      tDepth: { value: null },
      tBlueNoise: { value: blueNoiseTex },
      uUvScale: { value: new THREE.Vector2(1, 1) },
      uUvMax: { value: new THREE.Vector2(1, 1) },
      uTexel: { value: new THREE.Vector2(1 / 960, 1 / 540) },
      uProjScale: { value: new THREE.Vector2(1, 1) },
      uNoiseScale: { value: new THREE.Vector2(1 / 64, 1 / 64) },
      uNear: { value: 0.5 },
      uFar: { value: 2000 },
      uRadius: { value: cfg.gtaoRadius },
      uStrength: { value: cfg.gtaoStrength },
      uSliceCount: { value: cfg.gtaoSlices },
      uStepCount: { value: cfg.gtaoSteps },
    }),
    gtaoBlur: mkMat('post-gtao-blur', GTAO_BLUR_FRAG, {
      tAo: { value: null },
      uDir: { value: new THREE.Vector2(1 / 960, 0) },
      uUvScale: { value: new THREE.Vector2(1, 1) },
      uUvMax: { value: new THREE.Vector2(1, 1) },
    }),
    bloomDown: mkMat('post-bloom-down', BLOOM_DOWN_FRAG, {
      tSrc: { value: null },
      uTexel: { value: new THREE.Vector2(1 / 1920, 1 / 1080) },
      uUvScale: { value: new THREE.Vector2(1, 1) },
      uUvMax: { value: new THREE.Vector2(1, 1) },
      uKaris: { value: 1.0 },
    }),
    bloomUp: mkMat('post-bloom-up', BLOOM_UP_FRAG, {
      tSrc: { value: null },
      uTexel: { value: new THREE.Vector2(1 / 480, 1 / 270) },
      uUvMax: { value: new THREE.Vector2(1, 1) },
      uWeight: { value: 0.85 },
    }, { blending: THREE.AdditiveBlending, transparent: true }),
    flare: mkMat('post-flare', FLARE_FRAG, {
      tDepth: { value: null },
      tBloom: { value: null },
      tLensDirt: { value: lensDirtTex },
      uSunPos: { value: cfg.sunPos.clone() },
      uSunVis: { value: 0.0 },
      uSunColor: { value: cfg.sunColor.clone() },
      uIntensity: { value: cfg.flareIntensity },
      uAspect: { value: 16 / 9 },
      uHasBloom: { value: 1.0 },
      uSceneUvScale: { value: new THREE.Vector2(1, 1) },
      uSceneUvMax: { value: new THREE.Vector2(1, 1) },
      uBloomUvMax: { value: new THREE.Vector2(1, 1) },
    }),
    speedBlur: mkMat('post-speed-blur', SPEED_BLUR_FRAG, {
      tScene: { value: null },
      tDepth: { value: null },
      tBlueNoise: { value: blueNoiseTex },
      uUvScale: { value: new THREE.Vector2(1, 1) },
      uUvMax: { value: new THREE.Vector2(1, 1) },
      uNoiseScale: { value: new THREE.Vector2(1 / 64, 1 / 64) },
      uCenter: { value: new THREE.Vector2(0.5, 0.52) },
      uCarScreenCenter: { value: cfg.carScreenCenter.clone() },
      uStrength: { value: 0.0 },
      uNear: { value: 0.5 },
      uFar: { value: 2000 },
      uCarMaskDepth: { value: cfg.carMaskDepth },
      uNearPassMode: { value: 0.0 },
    }),
    taa: mkMat('post-taa', TAA_FRAG, {
      tCurr: { value: null },
      tHist: { value: null },
      tDepth: { value: null },
      uTexel: { value: new THREE.Vector2(1 / 1920, 1 / 1080) },
      uUvScale: { value: new THREE.Vector2(1, 1) },
      uUvMax: { value: new THREE.Vector2(1, 1) },
      uInvCurrViewProj: { value: new THREE.Matrix4() },
      uPrevViewProj: { value: new THREE.Matrix4() },
      uHistoryValid: { value: 0.0 },
      uBaseAlpha: { value: 0.84 },
      uNearPassMode: { value: 0.0 },
    }),
    composite: mkMat('post-composite', COMPOSITE_FRAG, {
      tScene: { value: null },
      tAo: { value: null },
      tBloom: { value: null },
      tFlare: { value: null },
      tLut: { value: lutTex },
      tBlueNoise: { value: blueNoiseTex },
      uSceneUvScale: { value: new THREE.Vector2(1, 1) },
      uSceneUvMax: { value: new THREE.Vector2(1, 1) },
      uSceneTexel: { value: new THREE.Vector2(1 / 1920, 1 / 1080) },
      uAoUvScale: { value: new THREE.Vector2(1, 1) },
      uAoUvMax: { value: new THREE.Vector2(1, 1) },
      uBloomUvMax: { value: new THREE.Vector2(1, 1) },
      uNoiseScale: { value: new THREE.Vector2(1 / 64, 1 / 64) },
      uAspect: { value: 16 / 9 },
      uTime: { value: 0.0 },
      uExposure: { value: 1.0 },
      uFireflyAA: { value: cfg.fireflyAA ? 1.0 : 0.0 },
      uAoEnabled: { value: 1.0 },
      uAoStrength: { value: cfg.gtaoStrength },
      uBloomEnabled: { value: 1.0 },
      uBloomStrength: { value: cfg.bloomStrength },
      uBloomNorm: { value: computeBloomNorm(6, 0.85) },
      uFlareEnabled: { value: 1.0 },
      uToneMode: { value: cfg.toneMode === 'aces' ? 1.0 : 0.0 },
      uGradeEnabled: { value: 1.0 },
      uLutValid: { value: 0.0 },
      uLutSize: { value: 16.0 },
      uLutStrength: { value: cfg.lutStrength },
      uSat: { value: cfg.sat },
      uContrast: { value: cfg.contrast },
      uLift: { value: new THREE.Vector3(...cfg.lift) },
      uGamma: { value: new THREE.Vector3(...cfg.gamma) },
      uGain: { value: new THREE.Vector3(...cfg.gain) },
      uVignette: { value: cfg.vignette },
      uChromaticAberration: { value: cfg.ca },
      uGrain: { value: cfg.grain },
      uDrops: { value: 0.0 },
      uDither: { value: 1.0 },
    }),
    aaEdge: mkMat('post-aa-edge', AA_EDGE_FRAG, {
      tSrc: { value: null },
      uTexel: { value: new THREE.Vector2(1 / 1920, 1 / 1080) },
      uUvScale: { value: new THREE.Vector2(1, 1) },
      uUvMax: { value: new THREE.Vector2(1, 1) },
      uThreshold: { value: 0.055 },
    }),
    aaBlend: mkMat('post-aa-blend', AA_BLEND_FRAG, {
      tSrc: { value: null },
      tEdges: { value: null },
      uTexel: { value: new THREE.Vector2(1 / 1920, 1 / 1080) },
      uUvScale: { value: new THREE.Vector2(1, 1) },
      uUvMax: { value: new THREE.Vector2(1, 1) },
      uMaxSteps: { value: cfg.smaaSteps },
    }),
    fxaaPresent: mkMat('post-fxaa-present', FXAA_PRESENT_FRAG, {
      tSrc: { value: null },
      tBlueNoise: { value: blueNoiseTex },
      uSrcUvScale: { value: new THREE.Vector2(1, 1) },
      uSrcUvMax: { value: new THREE.Vector2(1, 1) },
      uSrcTexel: { value: new THREE.Vector2(1 / 1920, 1 / 1080) },
      uNoiseScale: { value: new THREE.Vector2(1 / 64, 1 / 64) },
      uSharpness: { value: cfg.sharpenAmount },
      uGrain: { value: cfg.grain },
      uTime: { value: 0 },
      uDither: { value: 1.0 },
    }),
    upscaleCas: mkMat('post-upscale-cas', UPSCALE_CAS_FRAG, {
      tSrc: { value: null },
      tBlueNoise: { value: blueNoiseTex },
      uSrcUvScale: { value: new THREE.Vector2(1, 1) },
      uSrcUvMax: { value: new THREE.Vector2(1, 1) },
      uSrcTexel: { value: new THREE.Vector2(1 / 1920, 1 / 1080) },
      uNoiseScale: { value: new THREE.Vector2(1 / 64, 1 / 64) },
      uSharpness: { value: cfg.sharpenAmount },
      uEdgeProtect: { value: 0.85 },
      uGrain: { value: cfg.grain },
      uTime: { value: 0 },
      uDither: { value: 1.0 },
    }),
  };

  // Load generated LUT, blue noise, and lens dirt textures asynchronously
  loadAuxTexture(
    'blue_noise_64.png',
    (tex) => {
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.minFilter = THREE.NearestFilter;
      tex.magFilter = THREE.NearestFilter;
      tex.generateMipmaps = false;
      tex.colorSpace = THREE.NoColorSpace;
    },
    (tex) => {
      blueNoiseTex = tex;
      const invW = 1 / Math.max(1, tex.image ? tex.image.width : 64);
      const invH = 1 / Math.max(1, tex.image ? tex.image.height : 64);
      mats.gtao.uniforms.tBlueNoise.value = tex;
      mats.gtao.uniforms.uNoiseScale.value.set(invW, invH);
      mats.speedBlur.uniforms.tBlueNoise.value = tex;
      mats.speedBlur.uniforms.uNoiseScale.value.set(invW, invH);
      mats.composite.uniforms.tBlueNoise.value = tex;
      mats.composite.uniforms.uNoiseScale.value.set(invW, invH);
      mats.fxaaPresent.uniforms.tBlueNoise.value = tex;
      mats.fxaaPresent.uniforms.uNoiseScale.value.set(invW, invH);
      mats.upscaleCas.uniforms.tBlueNoise.value = tex;
      mats.upscaleCas.uniforms.uNoiseScale.value.set(invW, invH);
    }
  );
  let lutStatus = { valid: false, size: 16, reason: 'loading' };
  loadAuxTexture(
    'lut_broadcast.png',
    (tex) => {
      tex.wrapS = THREE.ClampToEdgeWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
      tex.minFilter = THREE.LinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.generateMipmaps = false;
      tex.colorSpace = THREE.NoColorSpace;
      tex.flipY = true;
    },
    (tex) => {
      const check = validateStripLutImage(tex.image);
      if (!check.valid) {
        console.warn('[look/post] lut_broadcast.png rejected (keeping identity grade):', check.reason);
        lutStatus = { valid: false, size: 0, reason: check.reason };
        mats.composite.uniforms.uLutValid.value = 0.0;
        ownedTextures.delete(tex);
        tex.dispose();
        return;
      }
      lutTex = tex;
      lutStatus = { valid: true, size: check.size, midGrey: check.midGrey, white: check.white };
      mats.composite.uniforms.tLut.value = tex;
      mats.composite.uniforms.uLutSize.value = check.size;
      mats.composite.uniforms.uLutValid.value = 1.0;
    }
  );
  loadAuxTexture(
    'lens_dirt.png',
    (tex) => {
      tex.wrapS = THREE.ClampToEdgeWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
      tex.minFilter = THREE.LinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.generateMipmaps = true;
      tex.colorSpace = THREE.SRGBColorSpace;
    },
    (tex) => {
      lensDirtTex = tex;
      mats.flare.uniforms.tLensDirt.value = tex;
    }
  );

  // Pre-allocated render targets (allocated ONLY on setSize, NEVER on per-frame quality/pass/scale changes)
  let W = 2, H = 2, PR = 1;
  let dispW = 2, dispH = 2;
  let sceneRTMsaa = null;
  let sceneRTSingle = null;
  let taaHistRT0 = null;
  let taaHistRT1 = null;
  let blurHdrRT = null;
  let aoRT = null;
  let aoTmpRT = null;
  let bloomMips = [];
  let flareRT = null;
  let ldrRT = null;
  let aaEdgeRT = null;
  let aaOutRT = null;
  let targetsReady = false;
  let precompiled = false;
  let disposed = false;
  const startTime = performance.now();
  let timeOverride = null;

  // TAA temporal state (zero RT VRAM and zero GPU cost when cfg.taa is false)
  const HALTON8 = [
    [0.500000, 0.333333],
    [0.250000, 0.666667],
    [0.750000, 0.111111],
    [0.125000, 0.444444],
    [0.625000, 0.777778],
    [0.375000, 0.222222],
    [0.875000, 0.555556],
    [0.062500, 0.888889],
  ];
  let taaFrameIdx = 0;
  let taaWriteIdx = 0;
  let taaHistoryValid = false;
  let taaLastRw = 0;
  let taaLastRh = 0;
  let taaLastFov = 0;
  let taaLastNearMode = false;
  let taaLastMs = 0;
  const taaPrevViewProj = new THREE.Matrix4();
  const taaCurrViewProj = new THREE.Matrix4();
  const taaInvCurrViewProj = new THREE.Matrix4();
  const taaPrevCamPos = new THREE.Vector3();
  const taaPrevCamDir = new THREE.Vector3();
  const taaCurrCamPos = new THREE.Vector3();
  const taaCurrCamDir = new THREE.Vector3();

  function resetTaaHistory() {
    taaHistoryValid = false;
    taaFrameIdx = 0;
  }

  function makeRT(w, h, optsRT = {}) {
    return new THREE.WebGLRenderTarget(Math.max(2, w), Math.max(2, h), {
      type: optsRT.type || THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: !!optsRT.depthBuffer,
      stencilBuffer: false,
      generateMipmaps: false,
      samples: optsRT.samples || 0,
      depthTexture: optsRT.depthTexture || null,
    });
  }

  function disposeRT(rt) {
    if (!rt) return null;
    if (rt.depthTexture) rt.depthTexture.dispose();
    rt.dispose();
    return null;
  }

  function freeTargets() {
    sceneRTMsaa = disposeRT(sceneRTMsaa);
    sceneRTSingle = disposeRT(sceneRTSingle);
    taaHistRT0 = disposeRT(taaHistRT0);
    taaHistRT1 = disposeRT(taaHistRT1);
    blurHdrRT = disposeRT(blurHdrRT);
    aoRT = disposeRT(aoRT);
    aoTmpRT = disposeRT(aoTmpRT);
    flareRT = disposeRT(flareRT);
    ldrRT = disposeRT(ldrRT);
    aaEdgeRT = disposeRT(aaEdgeRT);
    aaOutRT = disposeRT(aaOutRT);
    for (const rt of bloomMips) disposeRT(rt);
    bloomMips = [];
    targetsReady = false;
    resetTaaHistory();
  }

  function ensureTaaRTs() {
    if ((taaHistRT0 && taaHistRT1) || !canHDR || dispW < 2 || dispH < 2) return;
    taaHistRT0 = makeRT(dispW, dispH, { depthBuffer: false });
    taaHistRT1 = makeRT(dispW, dispH, { depthBuffer: false });
    resetTaaHistory();
  }

  function ensureMsaaRT() {
    if (sceneRTMsaa || !canHDR || maxSamples <= 0 || dispW < 2 || dispH < 2) return sceneRTMsaa;
    const dtMsaa = new THREE.DepthTexture(dispW, dispH, THREE.UnsignedIntType);
    dtMsaa.minFilter = THREE.NearestFilter;
    dtMsaa.magFilter = THREE.NearestFilter;
    sceneRTMsaa = makeRT(dispW, dispH, { depthBuffer: true, samples: maxSamples, depthTexture: dtMsaa });
    sceneRTMsaa.texture.name = 'post-scene-hdr-msaa';
    return sceneRTMsaa;
  }

  function ensureBlurHdrRT() {
    if (blurHdrRT || !canHDR || dispW < 2 || dispH < 2) return blurHdrRT;
    blurHdrRT = makeRT(dispW, dispH, { depthBuffer: false });
    return blurHdrRT;
  }

  function ensureAoRTs() {
    if ((aoRT && aoTmpRT) || !canHDR || dispW < 2 || dispH < 2) return;
    const hw = Math.max(2, dispW >> 1);
    const hh = Math.max(2, dispH >> 1);
    aoRT = makeRT(hw, hh, { depthBuffer: false });
    aoTmpRT = makeRT(hw, hh, { depthBuffer: false });
  }

  function ensureBloomMips() {
    if (bloomMips.length > 0 || !canHDR || dispW < 2 || dispH < 2) return;
    let bw = Math.max(2, dispW >> 1);
    let bh = Math.max(2, dispH >> 1);
    for (let i = 0; i < 6 && bw >= 4 && bh >= 4; i++) {
      bloomMips.push(makeRT(bw, bh, { depthBuffer: false }));
      bw >>= 1;
      bh >>= 1;
    }
  }

  function ensureFlareRT() {
    if (flareRT || !canHDR || dispW < 2 || dispH < 2) return flareRT;
    flareRT = makeRT(Math.max(2, dispW >> 2), Math.max(2, dispH >> 2), { depthBuffer: false });
    return flareRT;
  }

  function ensureLdrRT() {
    if (ldrRT || dispW < 2 || dispH < 2) return ldrRT;
    // Use HalfFloatType when available so pre-CAS 8-bit quantization never amplifies smooth sub-LSB gradients
    ldrRT = makeRT(dispW, dispH, { type: canHDR ? THREE.HalfFloatType : THREE.UnsignedByteType, depthBuffer: false });
    return ldrRT;
  }

  function ensureSmaaRTs() {
    if ((aaEdgeRT && aaOutRT) || dispW < 2 || dispH < 2) return;
    aaEdgeRT = makeRT(dispW, dispH, { type: THREE.UnsignedByteType, depthBuffer: false });
    aaOutRT = makeRT(dispW, dispH, { type: canHDR ? THREE.HalfFloatType : THREE.UnsignedByteType, depthBuffer: false });
  }

  function syncOptionalTargets(pruneUnused = false) {
    if (!targetsReady || !canHDR) return;
    if (cfg.msaa && maxSamples > 0) ensureMsaaRT();
    else if (pruneUnused) sceneRTMsaa = disposeRT(sceneRTMsaa);

    if (cfg.taa) ensureTaaRTs();
    else if (pruneUnused) { taaHistRT0 = disposeRT(taaHistRT0); taaHistRT1 = disposeRT(taaHistRT1); resetTaaHistory(); }

    if (cfg.speedBlur) ensureBlurHdrRT();
    else if (pruneUnused) blurHdrRT = disposeRT(blurHdrRT);

    if (cfg.gtao) ensureAoRTs();
    else if (pruneUnused) { aoRT = disposeRT(aoRT); aoTmpRT = disposeRT(aoTmpRT); }

    if (cfg.bloom && cfg.bloomLevels >= 2) ensureBloomMips();
    else if (pruneUnused && bloomMips.length > 0) {
      for (const rt of bloomMips) disposeRT(rt);
      bloomMips = [];
    }

    if (cfg.lensFlare) ensureFlareRT();
    else if (pruneUnused) flareRT = disposeRT(flareRT);

    if (cfg.smaa || cfg.fxaa || cfg.sharpen || cfg.renderScale < 1.0) ensureLdrRT();
    else if (pruneUnused) ldrRT = disposeRT(ldrRT);

    if (cfg.smaa) ensureSmaaRTs();
    else if (pruneUnused) { aaEdgeRT = disposeRT(aaEdgeRT); aaOutRT = disposeRT(aaOutRT); }
  }

  function allocateTargets() {
    freeTargets();
    if (!canHDR || dispW < 2 || dispH < 2) return;

    // Base single-sample HDR scene target (always present; optional MSAA/GTAO/bloom/flare/SMAA targets allocate only when active)
    const dtSingle = new THREE.DepthTexture(dispW, dispH, THREE.UnsignedIntType);
    dtSingle.minFilter = THREE.NearestFilter;
    dtSingle.magFilter = THREE.NearestFilter;
    sceneRTSingle = makeRT(dispW, dispH, { depthBuffer: true, samples: 0, depthTexture: dtSingle });
    sceneRTSingle.texture.name = 'post-scene-hdr-1x';

    targetsReady = true;
    syncOptionalTargets(false);
  }

  function runPass(mat, target, vw = 0, vh = 0) {
    quad.material = mat;
    if (target) {
      if (vw > 0 && vh > 0) {
        target.viewport.set(0, 0, vw, vh);
        target.scissorTest = true;
        target.scissor.set(0, 0, vw, vh);
      } else {
        target.viewport.set(0, 0, target.width, target.height);
        target.scissorTest = false;
      }
    }
    renderer.setRenderTarget(target);
    renderer.render(qscene, qcam);
    fx.postCalls++;
  }

  const fx = {
    name: 'look-post-hdr',
    lastCalls: 0,
    lastTris: 0,
    postCalls: 0,
    draw: null,
  };

  function defaultDraw(scene, camera) {
    renderer.render(scene, camera);
  }

  // Upfront shader precompilation: compiles every post shader once so toggling any pass causes zero hitch
  function precompile() {
    if (disposed || precompiled) return;
    for (const m of Object.values(mats)) {
      quad.material = m;
      renderer.compile(qscene, qcam);
    }
    precompiled = true;
  }

  function render(scene, camera) {
    if (disposed) return;
    fx.postCalls = 0;

    // Fallback when HDR FBOs are unsupported or user explicitly bypassed post
    if (!canHDR || !targetsReady || cfg.bypass) {
      const e0 = renderer.toneMappingExposure;
      renderer.toneMappingExposure = e0 * cfg.exposureMul;
      renderer.setRenderTarget(null);
      (fx.draw || defaultDraw)(scene, camera);
      renderer.toneMappingExposure = e0;
      fx.lastCalls = renderer.info.render.calls;
      fx.lastTris = renderer.info.render.triangles;
      return;
    }

    const scale = clamp(cfg.renderScale, 0.5, 1.0);
    const rw = Math.max(4, Math.round(dispW * scale));
    const rh = Math.max(4, Math.round(dispH * scale));
    const uvScaleX = rw / dispW;
    const uvScaleY = rh / dispH;
    const uvMaxX = (rw - 0.5) / dispW;
    const uvMaxY = (rh - 0.5) / dispH;
    const aspect = dispW / Math.max(1, dispH);

    // 1. Render scene into MSAA or 1x HalfFloat HDR target (with dynamic viewport for zero-alloc renderScale)
    const sceneRT = (cfg.msaa && maxSamples > 0) ? (ensureMsaaRT() || sceneRTSingle) : sceneRTSingle;
    sceneRT.viewport.set(0, 0, rw, rh);
    sceneRT.scissorTest = (rw < dispW || rh < dispH);
    sceneRT.scissor.set(0, 0, rw, rh);

    // Optional TAA Halton(2,3) projection jitter via setViewOffset (survives cam.updateProjectionMatrix inside view.js)
    const taaActive = !!cfg.taa && !!camera && typeof camera.setViewOffset === 'function';
    let savedCamView = null;
    if (taaActive) {
      camera.updateMatrixWorld();
      // Capture unjittered ViewProj before applying subpixel offset
      if (camera.view && camera.view.enabled) savedCamView = { ...camera.view };
      camera.clearViewOffset();
      camera.updateProjectionMatrix();
      taaCurrViewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      taaInvCurrViewProj.copy(taaCurrViewProj).invert();

      const h = HALTON8[taaFrameIdx & 7];
      camera.setViewOffset(rw, rh, h[0] - 0.5, h[1] - 0.5, rw, rh);
      camera.updateProjectionMatrix();
    }

    const savedExp = renderer.toneMappingExposure;
    renderer.setRenderTarget(sceneRT);
    try {
      (fx.draw || defaultDraw)(scene, camera);
    } finally {
      if (taaActive) {
        if (savedCamView) {
          camera.setViewOffset(
            savedCamView.fullWidth,
            savedCamView.fullHeight,
            savedCamView.offsetX,
            savedCamView.offsetY,
            savedCamView.width,
            savedCamView.height
          );
        } else {
          camera.clearViewOffset();
        }
        camera.updateProjectionMatrix();
      }
    }
    fx.lastCalls = renderer.info.render.calls;
    fx.lastTris = renderer.info.render.triangles;

    const savedShadowAuto = renderer.shadowMap.autoUpdate;
    const savedAutoClear = renderer.autoClear;
    renderer.shadowMap.autoUpdate = false;
    renderer.autoClear = false;

    const near = camera.near || 0.5;
    const far = camera.far || 2000;
    const fovRad = ((camera.fov || 56) * Math.PI) / 180;
    const tanHalfFov = Math.tan(fovRad * 0.5);

    // 1b. Optional Light Temporal Accumulation (TAA) in Karis-weighted linear HDR
    let baseHdrTex = sceneRT.texture;
    if (taaActive) {
      ensureTaaRTs();
      if (taaHistRT0 && taaHistRT1) {
        const nowMs = performance.now();
        camera.getWorldPosition(taaCurrCamPos);
        camera.getWorldDirection(taaCurrCamDir);
        const camJump = taaHistoryValid ? taaCurrCamPos.distanceTo(taaPrevCamPos) : 999;
        const dirDot = taaHistoryValid ? taaCurrCamDir.dot(taaPrevCamDir) : -1;
        const fovDelta = Math.abs((camera.fov || 56) - taaLastFov);
        const dtMs = taaLastMs > 0 ? (nowMs - taaLastMs) : 16.6;
        // Full history reset on camera cut, teleport, FOV jump, or resolution/nearPass change
        // (avoids wall-clock dt checks so deterministic headless frame-step captures accumulate cleanly)
        if (
          !taaHistoryValid ||
          rw !== taaLastRw ||
          rh !== taaLastRh ||
          cfg.nearPassMode !== taaLastNearMode ||
          fovDelta > 1.5 ||
          camJump > 3.5 ||
          dirDot < 0.975
        ) {
          taaHistoryValid = false;
        }

        const histRT = taaWriteIdx === 0 ? taaHistRT1 : taaHistRT0;
        const writeRT = taaWriteIdx === 0 ? taaHistRT0 : taaHistRT1;
        const tu = mats.taa.uniforms;
        tu.tCurr.value = sceneRT.texture;
        tu.tHist.value = histRT.texture;
        tu.tDepth.value = sceneRT.depthTexture;
        tu.uTexel.value.set(1 / dispW, 1 / dispH);
        tu.uUvScale.value.set(uvScaleX, uvScaleY);
        tu.uUvMax.value.set(uvMaxX, uvMaxY);
        tu.uInvCurrViewProj.value.copy(taaInvCurrViewProj);
        tu.uPrevViewProj.value.copy(taaPrevViewProj);
        tu.uHistoryValid.value = taaHistoryValid ? 1.0 : 0.0;
        tu.uBaseAlpha.value = 0.84;
        tu.uNearPassMode.value = cfg.nearPassMode ? 1.0 : 0.0;
        runPass(mats.taa, writeRT, rw, rh);

        baseHdrTex = writeRT.texture;
        taaWriteIdx = 1 - taaWriteIdx;
        taaPrevViewProj.copy(taaCurrViewProj);
        taaPrevCamPos.copy(taaCurrCamPos);
        taaPrevCamDir.copy(taaCurrCamDir);
        taaLastRw = rw;
        taaLastRh = rh;
        taaLastFov = camera.fov || 56;
        taaLastNearMode = !!cfg.nearPassMode;
        taaLastMs = nowMs;
        taaHistoryValid = true;
        taaFrameIdx = (taaFrameIdx + 1) & 7;
      }
    } else if (taaHistoryValid) {
      resetTaaHistory();
    }

    // 2. Half-resolution GTAO + 2-pass depth-aware bilateral blur
    let aoTexture = sceneRT.texture;
    let aoScaleX = 1, aoScaleY = 1, aoMaxX = 1, aoMaxY = 1;

    if (cfg.gtao) {
      ensureAoRTs();
      const aoW = Math.max(2, rw >> 1);
      const aoH = Math.max(2, rh >> 1);
      aoScaleX = aoW / aoRT.width;
      aoScaleY = aoH / aoRT.height;
      aoMaxX = (aoW - 0.5) / aoRT.width;
      aoMaxY = (aoH - 0.5) / aoRT.height;
      aoTexture = aoRT.texture;
      const gu = mats.gtao.uniforms;
      gu.tDepth.value = sceneRT.depthTexture;
      gu.uUvScale.value.set(uvScaleX, uvScaleY);
      gu.uUvMax.value.set(uvMaxX, uvMaxY);
      gu.uTexel.value.set(1 / rw, 1 / rh);
      gu.uProjScale.value.set(tanHalfFov * aspect, tanHalfFov);
      gu.uNear.value = near;
      gu.uFar.value = far;
      gu.uRadius.value = cfg.gtaoRadius;
      gu.uStrength.value = cfg.gtaoStrength;
      gu.uSliceCount.value = cfg.gtaoSlices;
      gu.uStepCount.value = cfg.gtaoSteps;
      runPass(mats.gtao, aoRT, aoW, aoH);

      // Horizontal bilateral blur
      const bu = mats.gtaoBlur.uniforms;
      bu.tAo.value = aoRT.texture;
      bu.uDir.value.set(1 / aoRT.width, 0);
      bu.uUvScale.value.set(aoScaleX, aoScaleY);
      bu.uUvMax.value.set(aoMaxX, aoMaxY);
      runPass(mats.gtaoBlur, aoTmpRT, aoW, aoH);

      // Vertical bilateral blur
      bu.tAo.value = aoTmpRT.texture;
      bu.uDir.value.set(0, 1 / aoRT.height);
      bu.uUvScale.value.set(aoScaleX, aoScaleY);
      bu.uUvMax.value.set(aoMaxX, aoMaxY);
      runPass(mats.gtaoBlur, aoRT, aoW, aoH);
    }

    // 3. Car-masked radial speed blur in linear HDR (active only at racing speed)
    let hdrSourceTex = baseHdrTex;
    let hdrUvScaleX = uvScaleX, hdrUvScaleY = uvScaleY;
    let hdrUvMaxX = uvMaxX, hdrUvMaxY = uvMaxY;

    const speedFactor = clamp((cfg.speedMps - 28.0) / 68.0, 0.0, 1.0);
    const speedBlurActive = cfg.speedBlur && speedFactor > 0.005 && cfg.speedBlurStrength > 0.005;
    if (speedBlurActive) {
      ensureBlurHdrRT();
      const su = mats.speedBlur.uniforms;
      su.tScene.value = baseHdrTex;
      su.tDepth.value = sceneRT.depthTexture;
      su.uUvScale.value.set(uvScaleX, uvScaleY);
      su.uUvMax.value.set(uvMaxX, uvMaxY);
      su.uStrength.value = speedFactor * speedFactor * cfg.speedBlurStrength;
      su.uNear.value = near;
      su.uFar.value = far;
      su.uCarScreenCenter.value.copy(cfg.carScreenCenter);
      su.uCarMaskDepth.value = cfg.carMaskDepth;
      su.uNearPassMode.value = cfg.nearPassMode ? 1.0 : 0.0;
      runPass(mats.speedBlur, blurHdrRT, rw, rh);
      hdrSourceTex = blurHdrRT.texture;
    }

    // 4. Threshold-free energy-conserving mip-chain bloom (completely skipped when cfg.bloom is false)
    if (cfg.bloom && cfg.bloomLevels >= 2) ensureBloomMips();
    const activeBloomLevels = cfg.bloom ? Math.min(cfg.bloomLevels, bloomMips.length) : 0;
    const bloomRan = cfg.bloom && activeBloomLevels >= 2;
    let bloomUvMaxX = 1, bloomUvMaxY = 1;
    let flareBloomTex = bloomMips[0] ? bloomMips[0].texture : hdrSourceTex;
    let flareBloomMaxX = 1, flareBloomMaxY = 1;

    if (bloomRan) {
      // Mip 0 downsample with Karis average from active HDR source
      const du = mats.bloomDown.uniforms;
      du.tSrc.value = hdrSourceTex;
      du.uTexel.value.set(1 / dispW, 1 / dispH);
      du.uUvScale.value.set(hdrUvScaleX, hdrUvScaleY);
      du.uUvMax.value.set(hdrUvMaxX, hdrUvMaxY);
      du.uKaris.value = 1.0;
      runPass(mats.bloomDown, bloomMips[0]);

      // Subsequent mips (13-tap tent filter)
      du.uKaris.value = 0.0;
      du.uUvScale.value.set(1, 1);
      for (let i = 1; i < activeBloomLevels; i++) {
        const prev = bloomMips[i - 1];
        du.tSrc.value = prev.texture;
        du.uTexel.value.set(1 / prev.width, 1 / prev.height);
        du.uUvMax.value.set((prev.width - 0.5) / prev.width, (prev.height - 0.5) / prev.height);
        runPass(mats.bloomDown, bloomMips[i]);
      }

      // Capture mid mip before additive upsample for clean flare lens-dirt modulation
      const midIdx = Math.min(2, activeBloomLevels - 1);
      flareBloomTex = bloomMips[midIdx].texture;
      flareBloomMaxX = (bloomMips[midIdx].width - 0.5) / bloomMips[midIdx].width;
      flareBloomMaxY = (bloomMips[midIdx].height - 0.5) / bloomMips[midIdx].height;

      // Progressive energy-conserving tent upsample
      const uu = mats.bloomUp.uniforms;
      uu.uWeight.value = 0.85;
      for (let i = activeBloomLevels - 1; i > 0; i--) {
        const srcMip = bloomMips[i];
        const dstMip = bloomMips[i - 1];
        uu.tSrc.value = srcMip.texture;
        uu.uTexel.value.set(1 / srcMip.width, 1 / srcMip.height);
        uu.uUvMax.value.set((srcMip.width - 0.5) / srcMip.width, (srcMip.height - 0.5) / srcMip.height);
        runPass(mats.bloomUp, dstMip);
      }

      bloomUvMaxX = (bloomMips[0].width - 0.5) / bloomMips[0].width;
      bloomUvMaxY = (bloomMips[0].height - 0.5) / bloomMips[0].height;
    }

    // 5. Quarter-resolution sun lens flare + dispersive ghosts + streak + lens dirt
    const flareActive = cfg.lensFlare && cfg.flareIntensity > 0.005;
    if (flareActive) {
      ensureFlareRT();
      // Auto-track the scene's primary DirectionalLight when caller never called setSun() (e.g. drive.html)
      if (!sunExplicit && !cfg.night && scene && camera) {
        if (cachedSunScene !== scene) {
          cachedSunScene = scene;
          cachedSunLight = null;
          let bestI = 0;
          scene.traverse((o) => {
            if (o.isDirectionalLight && o.intensity > bestI) {
              bestI = o.intensity;
              cachedSunLight = o;
            }
          });
        }
        if (cachedSunLight && cachedSunLight.visible && cachedSunLight.intensity > 0.35) {
          _autoSunDir.subVectors(cachedSunLight.position, cachedSunLight.target.position);
          if (_autoSunDir.lengthSq() > 1e-6) {
            _autoSunDir.normalize();
            if (_autoSunDir.y > 0.02) {
              _sunProj.copy(_autoSunDir).multiplyScalar(500).add(camera.position).project(camera);
              cfg.sunPos.set(_sunProj.x * 0.5 + 0.5, _sunProj.y * 0.5 + 0.5);
              cfg.sunVis = _sunProj.z < 1.0 ? clamp((cachedSunLight.intensity - 0.35) / 1.5, 0.0, 1.0) : 0.0;
              cfg.sunColor.copy(cachedSunLight.color);
            } else {
              cfg.sunVis = 0.0;
            }
          }
        } else {
          cfg.sunVis = 0.0;
        }
      }
      const fu = mats.flare.uniforms;
      fu.tDepth.value = sceneRT.depthTexture;
      fu.tBloom.value = flareBloomTex;
      fu.uSunPos.value.copy(cfg.sunPos);
      fu.uSunVis.value = cfg.sunVis;
      fu.uSunColor.value.copy(cfg.sunColor);
      fu.uIntensity.value = cfg.flareIntensity;
      fu.uAspect.value = aspect;
      fu.uHasBloom.value = bloomRan ? 1.0 : 0.0;
      fu.uSceneUvScale.value.set(uvScaleX, uvScaleY);
      fu.uSceneUvMax.value.set(uvMaxX, uvMaxY);
      fu.uBloomUvMax.value.set(flareBloomMaxX, flareBloomMaxY);
      runPass(mats.flare, flareRT);
    }

    // 6. Composite + Filmic Tonemap (AgX / ACES) + Color Grade + CA + Vignette + Grain
    const needFollowup = cfg.smaa || cfg.fxaa || cfg.sharpen || rw < dispW || rh < dispH;
    const cu = mats.composite.uniforms;
    cu.tScene.value = hdrSourceTex;
    cu.tAo.value = aoTexture;
    cu.tBloom.value = bloomMips[0] ? bloomMips[0].texture : hdrSourceTex;
    cu.tFlare.value = flareRT ? flareRT.texture : hdrSourceTex;
    cu.uSceneUvScale.value.set(hdrUvScaleX, hdrUvScaleY);
    cu.uSceneUvMax.value.set(hdrUvMaxX, hdrUvMaxY);
    cu.uSceneTexel.value.set(1 / dispW, 1 / dispH);
    cu.uAoUvScale.value.set(aoScaleX, aoScaleY);
    cu.uAoUvMax.value.set(aoMaxX, aoMaxY);
    cu.uBloomUvMax.value.set(bloomUvMaxX, bloomUvMaxY);
    cu.uAspect.value = aspect;
    const rawTimeSec = timeOverride != null ? timeOverride : (performance.now() - startTime) * 0.001;
    cu.uTime.value = ((rawTimeSec % 3600) + 3600) % 3600;
    cu.uExposure.value = savedExp * cfg.exposureMul;
    cu.uFireflyAA.value = cfg.fireflyAA ? 1.0 : 0.0;
    cu.uAoEnabled.value = cfg.gtao ? 1.0 : 0.0;
    cu.uAoStrength.value = cfg.gtaoStrength;
    cu.uBloomEnabled.value = (cfg.bloom && activeBloomLevels >= 2) ? 1.0 : 0.0;
    cu.uBloomStrength.value = cfg.bloomStrength;
    cu.uBloomNorm.value = computeBloomNorm(activeBloomLevels, 0.85);
    cu.uFlareEnabled.value = flareActive ? 1.0 : 0.0;
    cu.uToneMode.value = cfg.toneMode === 'aces' ? 1.0 : 0.0;
    cu.uGradeEnabled.value = cfg.grade ? 1.0 : 0.0;
    cu.uLutStrength.value = cfg.lutStrength;
    cu.uSat.value = cfg.sat;
    cu.uContrast.value = cfg.contrast;
    cu.uLift.value.set(cfg.lift[0], cfg.lift[1], cfg.lift[2]);
    cu.uGamma.value.set(cfg.gamma[0], cfg.gamma[1], cfg.gamma[2]);
    cu.uGain.value.set(cfg.gain[0], cfg.gain[1], cfg.gain[2]);
    cu.uVignette.value = cfg.vignette;
    cu.uChromaticAberration.value = cfg.ca;
    // Never inject animated grain before SMAA/FXAA (only run in composite if it is the final pass or legacyAA A/B)
    cu.uGrain.value = (!needFollowup || cfg.legacyAA) ? cfg.grain : 0.0;
    cu.uDrops.value = cfg.drops;
    // Dither right here if composite is the final pass; otherwise defer dither to final present pass
    cu.uDither.value = (!needFollowup && cfg.dither) ? 1.0 : 0.0;

    if (!needFollowup) {
      runPass(mats.composite, null);
    } else {
      ensureLdrRT();
      runPass(mats.composite, ldrRT, rw, rh);

      let presentTex = ldrRT.texture;
      let hasSmaaMask = false;

      // 7a. Fast Single-Pass Temporally-Smooth FXAA + Edge-Masked CAS + Dither -> Screen (Low Tier, 0 extra RTs)
      if (cfg.fxaa && !cfg.smaa) {
        const fxu = mats.fxaaPresent.uniforms;
        fxu.tSrc.value = ldrRT.texture;
        fxu.uSrcUvScale.value.set(uvScaleX, uvScaleY);
        fxu.uSrcUvMax.value.set(uvMaxX, uvMaxY);
        fxu.uSrcTexel.value.set(1 / dispW, 1 / dispH);
        fxu.uSharpness.value = cfg.sharpen ? cfg.sharpenAmount : 0.0;
        fxu.uGrain.value = cfg.legacyAA ? 0.0 : cfg.grain;
        fxu.uTime.value = cu.uTime.value;
        fxu.uDither.value = cfg.dither ? 1.0 : 0.0;
        runPass(mats.fxaaPresent, null);
        presentTex = null;
      }

      // 7b. Morphological Color-Edge AA (SMAA-style edge detection + span & thin-wire blending)
      if (cfg.smaa) {
        ensureSmaaRTs();
        const eu = mats.aaEdge.uniforms;
        eu.tSrc.value = ldrRT.texture;
        eu.uTexel.value.set(1 / dispW, 1 / dispH);
        eu.uUvScale.value.set(uvScaleX, uvScaleY);
        eu.uUvMax.value.set(uvMaxX, uvMaxY);
        eu.uThreshold.value = (cfg.msaa && !cfg.legacyAA) ? 0.075 : 0.058;
        runPass(mats.aaEdge, aaEdgeRT, rw, rh);

        const au = mats.aaBlend.uniforms;
        au.tSrc.value = ldrRT.texture;
        au.tEdges.value = aaEdgeRT.texture;
        au.uTexel.value.set(1 / dispW, 1 / dispH);
        au.uUvScale.value.set(uvScaleX, uvScaleY);
        au.uUvMax.value.set(uvMaxX, uvMaxY);
        au.uMaxSteps.value = cfg.smaaSteps;

        // If native res and sharpening/post-grain/dither are all disabled, write AA directly to screen canvas
        if (!cfg.sharpen && !cfg.dither && cfg.grain <= 0.0005 && rw === dispW && rh === dispH) {
          runPass(mats.aaBlend, null);
          presentTex = null;
        } else {
          runPass(mats.aaBlend, aaOutRT, rw, rh);
          presentTex = aaOutRT.texture;
          hasSmaaMask = true;
        }
      }

      // 8. Edge-Masked Contrast-Adaptive Sharpening (CAS) Upscale + Post-AA Grain + Final Blue-Noise Dither -> Screen Canvas
      if (presentTex) {
        const casu = mats.upscaleCas.uniforms;
        casu.tSrc.value = presentTex;
        casu.uSrcUvScale.value.set(uvScaleX, uvScaleY);
        casu.uSrcUvMax.value.set(uvMaxX, uvMaxY);
        casu.uSrcTexel.value.set(1 / dispW, 1 / dispH);
        // Keep native 1.0x sharpening gentle so display text stays crisp without re-sharpening foliage shimmer
        const nativeScale = rw >= dispW && rh >= dispH;
        const sharpVal = cfg.sharpen
          ? (cfg.legacyAA ? cfg.sharpenAmount : (nativeScale ? Math.min(cfg.sharpenAmount, 0.24) : cfg.sharpenAmount))
          : 0.0;
        casu.uSharpness.value = sharpVal;
        casu.uEdgeProtect.value = (hasSmaaMask && !cfg.legacyAA) ? 0.95 : 0.0;
        casu.uGrain.value = cfg.legacyAA ? 0.0 : cfg.grain;
        casu.uTime.value = cu.uTime.value;
        casu.uDither.value = cfg.dither ? 1.0 : 0.0;
        runPass(mats.upscaleCas, null);
      }
    }

    renderer.autoClear = savedAutoClear;
    renderer.shadowMap.autoUpdate = savedShadowAuto;
  }

  // ---------------------------------------------------------------------------
  // Interface Methods (postfx.js compatible + look + perf_engineer runtime setters)
  // ---------------------------------------------------------------------------
  fx.render = render;
  fx.precompile = precompile;

  fx.setSize = (w, h, pr = 1) => {
    const nw = Math.max(2, Math.round(w));
    const nh = Math.max(2, Math.round(h));
    const npr = Math.max(0.5, Number(pr) || 1);
    const ndw = Math.max(2, Math.round(nw * npr));
    const ndh = Math.max(2, Math.round(nh * npr));
    if (nw === W && nh === H && npr === PR && ndw === dispW && ndh === dispH && targetsReady) return;
    W = nw; H = nh; PR = npr;
    dispW = ndw; dispH = ndh;
    allocateTargets();
    precompile();
  };

  fx.setQuality = (q) => {
    tier = resolveTier(q);
    const p = TIER_PRESETS[tier];
    cfg.renderScale = p.renderScale;
    cfg.msaa = p.msaa;
    cfg.gtao = p.gtao;
    cfg.gtaoSlices = p.gtaoSlices;
    cfg.gtaoSteps = p.gtaoSteps;
    cfg.bloom = p.bloom;
    cfg.bloomLevels = p.bloomLevels;
    cfg.lensFlare = p.lensFlare;
    cfg.speedBlur = p.speedBlur;
    cfg.smaa = p.smaa;
    cfg.fxaa = !!p.fxaa;
    cfg.taa = !!p.taa;
    cfg.fireflyAA = p.fireflyAA !== false;
    cfg.smaaSteps = p.smaaSteps;
    cfg.sharpen = p.sharpen;
    cfg.sharpenAmount = p.sharpenAmount;
    cfg.grade = p.grade;
    cfg.ca = p.ca;
    cfg.grain = p.grain;
    cfg.dither = p.dither;
    resetTaaHistory();
    syncOptionalTargets(true);
    return tier;
  };

  // Backwards-compatible js/race/postfx.js set({...})
  fx.set = (o = {}) => {
    if (o.night != null) fx.setNight(o.night);
    if (o.drops != null) cfg.drops = clamp(Number(o.drops), 0, 1);
    if (o.exposure != null) cfg.exposureMul = clamp(Number(o.exposure), 0.1, 4.0);
    if (o.bloom != null) cfg.bloomStrength = clamp(look.bloomStrength * Number(o.bloom), 0, 0.35);
    if (o.saturation != null) cfg.sat = clamp(look.sat * Number(o.saturation), 0, 2);
    if (o.contrast != null) cfg.contrast = clamp(look.contrast * Number(o.contrast), 0.5, 2);
    if (o.vignette != null) cfg.vignette = clamp(Number(o.vignette), 0, 1);
    if (Array.isArray(o.lift) && o.lift.length === 3) cfg.lift = [...o.lift];
    if (Array.isArray(o.gamma) && o.gamma.length === 3) cfg.gamma = [...o.gamma];
    if (Array.isArray(o.gain) && o.gain.length === 3) cfg.gain = [...o.gain];
    if ('time' in o) {
      timeOverride = (o.time != null && Number.isFinite(Number(o.time))) ? Number(o.time) : null;
    }
  };

  // Look-specific dynamic runtime setters
  fx.setSpeed = (mps) => {
    cfg.speedMps = Math.max(0, Number(mps) || 0);
    return cfg.speedMps;
  };

  fx.setExposure = (v) => {
    cfg.exposureMul = clamp(Number(v) || 1.0, 0.1, 4.0);
    return cfg.exposureMul;
  };

  fx.setWet = (w) => {
    cfg.wet = clamp(Number(w) || 0, 0, 1);
    // Keep beauty/chase views crisp; subtle lens beads only when explicitly enabled or very heavy rain
    return cfg.wet;
  };

  let nightFactor = night ? 1 : 0;
  fx.setNight = (n) => {
    const f = typeof n === 'boolean' ? (n ? 1 : 0) : clamp(Number(n) || 0, 0, 1);
    nightFactor = f;
    const d = LOOK_PRESETS.day;
    const nt = LOOK_PRESETS.night;
    const mix = (a, b) => a + (b - a) * f;
    look.bloomStrength = mix(d.bloomStrength, nt.bloomStrength);
    look.gtaoStrength = mix(d.gtaoStrength, nt.gtaoStrength);
    look.gtaoRadius = mix(d.gtaoRadius, nt.gtaoRadius);
    look.flareIntensity = mix(d.flareIntensity, nt.flareIntensity);
    look.lutStrength = mix(d.lutStrength, nt.lutStrength);
    look.sat = mix(d.sat, nt.sat);
    look.contrast = mix(d.contrast, nt.contrast);
    look.vignette = mix(d.vignette, nt.vignette);
    cfg.night = f > 0.5;
    cfg.bloomStrength = look.bloomStrength;
    cfg.gtaoStrength = look.gtaoStrength;
    cfg.gtaoRadius = look.gtaoRadius;
    cfg.flareIntensity = look.flareIntensity;
    cfg.lutStrength = look.lutStrength;
    cfg.sat = look.sat;
    cfg.contrast = look.contrast;
    cfg.vignette = look.vignette;
    for (let i = 0; i < 3; i++) {
      cfg.lift[i] = mix(d.lift[i], nt.lift[i]);
      cfg.gamma[i] = mix(d.gamma[i], nt.gamma[i]);
      cfg.gain[i] = mix(d.gain[i], nt.gain[i]);
    }
    return nightFactor;
  };

  let sunExplicit = false;
  let cachedSunScene = null;
  let cachedSunLight = null;
  const _autoSunDir = new THREE.Vector3();

  fx.setSun = (screenPos, visible = true, color = null) => {
    sunExplicit = true;
    if (screenPos) {
      if (Array.isArray(screenPos)) cfg.sunPos.set(screenPos[0], screenPos[1]);
      else if (screenPos.isVector2 || screenPos.isVector3) cfg.sunPos.set(screenPos.x, screenPos.y);
      else if (typeof screenPos === 'object') cfg.sunPos.set(screenPos.x || 0.5, screenPos.y || 0.5);
    }
    cfg.sunVis = typeof visible === 'number' ? clamp(visible, 0, 1) : (visible ? 1.0 : 0.0);
    if (color != null) {
      if (Array.isArray(color)) cfg.sunColor.setRGB(color[0], color[1], color[2]);
      else if (color.isColor) cfg.sunColor.copy(color);
      else cfg.sunColor.set(color);
    }
  };

  // Helper: project a world-space sun direction vector to screen UV and call setSun
  const _sunProj = new THREE.Vector3();
  fx.setSunFromDirection = (sunDir, camera, color = null) => {
    if (!sunDir || !camera) return;
    _sunProj.copy(sunDir).normalize().multiplyScalar(500).add(camera.position);
    _sunProj.project(camera);
    const inFront = _sunProj.z < 1.0;
    const u = _sunProj.x * 0.5 + 0.5;
    const v = _sunProj.y * 0.5 + 0.5;
    fx.setSun([u, v], inFront ? 1.0 : 0.0, color);
  };

  // Zero-allocation per-pass controls for perf_engineer & A/B benchmarking
  fx.setRenderScale = (s) => { cfg.renderScale = clamp(Number(s) || 1, 0.5, 1.0); return cfg.renderScale; };
  fx.setViewportScale = fx.setRenderScale; // frame governor zero-realloc sub-viewport dynamic resolution hook
  fx.setMsaa = (on) => { cfg.msaa = !!on; return cfg.msaa; };
  fx.setGtao = (on, strength, radius) => {
    cfg.gtao = !!on;
    if (strength != null) cfg.gtaoStrength = clamp(Number(strength), 0, 1.5);
    if (radius != null) cfg.gtaoRadius = clamp(Number(radius), 0.15, 2.5);
    return cfg.gtao;
  };
  fx.setAO = fx.setGtao; // frame governor AO toggle hook
  fx.setBloom = (on, strength) => {
    cfg.bloom = !!on;
    if (strength != null) cfg.bloomStrength = clamp(Number(strength), 0, 0.35);
    return cfg.bloom;
  };
  fx.setBloomLevels = (n) => { cfg.bloomLevels = clamp(Math.round(Number(n) || 5), 2, 6); return cfg.bloomLevels; };
  fx.setLensFlare = (on, intensity) => {
    cfg.lensFlare = !!on;
    if (intensity != null) cfg.flareIntensity = clamp(Number(intensity), 0, 2.0);
    return cfg.lensFlare;
  };
  fx.setSpeedBlur = (on, strength) => {
    cfg.speedBlur = !!on;
    if (strength != null) cfg.speedBlurStrength = clamp(Number(strength), 0, 2.0);
    return cfg.speedBlur;
  };
  fx.setCarMask = ({ screenCenter, maxDepth, nearPassMode } = {}) => {
    if (screenCenter) cfg.carScreenCenter.set(screenCenter[0], screenCenter[1]);
    if (maxDepth != null) cfg.carMaskDepth = Number(maxDepth);
    if (nearPassMode != null) cfg.nearPassMode = !!nearPassMode;
  };
  fx.setSmaa = (on, maxSteps) => {
    cfg.smaa = !!on;
    if (cfg.smaa) cfg.fxaa = false;
    if (maxSteps != null) cfg.smaaSteps = clamp(Math.round(Number(maxSteps)), 3, 10);
    return cfg.smaa;
  };
  fx.setFxaa = (on) => {
    cfg.fxaa = !!on;
    if (cfg.fxaa) cfg.smaa = false;
    return cfg.fxaa;
  };
  fx.setAaMode = (mode) => {
    const m = String(mode || 'off').toLowerCase();
    if (m === 'smaa') { cfg.smaa = true; cfg.fxaa = false; }
    else if (m === 'fxaa') { cfg.smaa = false; cfg.fxaa = true; }
    else { cfg.smaa = false; cfg.fxaa = false; }
    return cfg.smaa ? 'smaa' : (cfg.fxaa ? 'fxaa' : 'off');
  };
  fx.setTaa = (on) => {
    cfg.taa = !!on;
    resetTaaHistory();
    syncOptionalTargets(!cfg.taa);
    return cfg.taa;
  };
  fx.setFireflyAA = (on) => {
    cfg.fireflyAA = !!on;
    return cfg.fireflyAA;
  };
  fx.resetHistory = () => {
    resetTaaHistory();
  };
  fx.setSharpen = (on, amount) => {
    cfg.sharpen = !!on;
    if (amount != null) cfg.sharpenAmount = clamp(Number(amount), 0, 1.25);
    return cfg.sharpen;
  };
  fx.setToneMapping = (mode) => {
    cfg.toneMode = String(mode || 'agx').toLowerCase() === 'aces' ? 'aces' : 'agx';
    return cfg.toneMode;
  };
  fx.setGrade = (on, lutStrength) => {
    cfg.grade = !!on;
    if (lutStrength != null) cfg.lutStrength = clamp(Number(lutStrength), 0, 1);
    return cfg.grade;
  };
  fx.setVignette = (v) => { cfg.vignette = clamp(Number(v) || 0, 0, 1); return cfg.vignette; };
  fx.setChromaticAberration = (v) => { cfg.ca = clamp(Number(v) || 0, 0, 0.01); return cfg.ca; };
  fx.setGrain = (v) => { cfg.grain = clamp(Number(v) || 0, 0, 0.05); return cfg.grain; };
  fx.setDither = (on) => { cfg.dither = !!on; return cfg.dither; };
  fx.setDrops = (v) => { cfg.drops = clamp(Number(v) || 0, 0, 1); return cfg.drops; };
  fx.setBypass = (on) => { cfg.bypass = !!on; return cfg.bypass; };

  // Batch pass configuration for perf_engineer & benchmark harness
  fx.setPasses = (p = {}) => {
    if (p.renderScale != null) fx.setRenderScale(p.renderScale);
    if (p.msaa != null) fx.setMsaa(p.msaa);
    if (p.gtao != null) fx.setGtao(p.gtao);
    if (p.bloom != null) fx.setBloom(p.bloom);
    if (p.bloomLevels != null) fx.setBloomLevels(p.bloomLevels);
    if (p.lensFlare != null) fx.setLensFlare(p.lensFlare);
    if (p.speedBlur != null) fx.setSpeedBlur(p.speedBlur);
    if (p.aaMode != null) fx.setAaMode(p.aaMode);
    if (p.smaa != null) fx.setSmaa(p.smaa);
    if (p.fxaa != null) fx.setFxaa(p.fxaa);
    if (p.taa != null) fx.setTaa(p.taa);
    if (p.fireflyAA != null) fx.setFireflyAA(p.fireflyAA);
    if (p.sharpen != null) fx.setSharpen(p.sharpen);
    if (p.toneMapping != null) fx.setToneMapping(p.toneMapping);
    if (p.grade != null) fx.setGrade(p.grade);
    if (p.vignette != null) fx.setVignette(p.vignette);
    if (p.ca != null) fx.setChromaticAberration(p.ca);
    if (p.grain != null) fx.setGrain(p.grain);
    if (p.dither != null) fx.setDither(p.dither);
    if (p.bypass != null) fx.setBypass(p.bypass);
  };

  function estimateRtMemory() {
    const all = [sceneRTMsaa, sceneRTSingle, taaHistRT0, taaHistRT1, blurHdrRT, aoRT, aoTmpRT, flareRT, ldrRT, aaEdgeRT, aaOutRT, ...bloomMips];
    let count = 0;
    let bytes = 0;
    for (const rt of all) {
      if (!rt) continue;
      count++;
      const bpp = rt.texture && rt.texture.type === THREE.UnsignedByteType ? 4 : 8;
      const samples = Math.max(1, rt.samples || 1);
      bytes += rt.width * rt.height * bpp * samples;
      if (rt.depthBuffer) bytes += rt.width * rt.height * 4 * samples;
    }
    return { count, mb: Math.round((bytes / (1024 * 1024)) * 10) / 10 };
  }

  fx.info = () => {
    const rtMem = estimateRtMemory();
    return {
      name: fx.name,
      tier,
      hdr: canHDR,
      renderScale: cfg.renderScale,
      displaySize: [dispW, dispH],
      renderSize: [Math.round(dispW * cfg.renderScale), Math.round(dispH * cfg.renderScale)],
      msaa: cfg.msaa && !!sceneRTMsaa ? maxSamples : 0,
      aaMode: cfg.smaa ? 'smaa' : (cfg.fxaa ? 'fxaa' : 'off'),
      taa: cfg.taa,
      fireflyAA: cfg.fireflyAA,
      bloomLevels: cfg.bloom ? Math.min(cfg.bloomLevels, bloomMips.length) : 0,
      toneMapping: cfg.toneMode,
      lutValid: lutStatus.valid,
      lutSize: lutStatus.size,
      speedMps: cfg.speedMps,
      wet: cfg.wet,
      drops: cfg.drops,
      exposure: cfg.exposureMul,
      sunVis: cfg.sunVis,
      postCalls: fx.postCalls,
      renderTargets: rtMem.count,
      rtMB: rtMem.mb,
      passes: {
        msaa: cfg.msaa,
        taa: cfg.taa,
        fireflyAA: cfg.fireflyAA,
        gtao: cfg.gtao,
        bloom: cfg.bloom,
        lensFlare: cfg.lensFlare,
        speedBlur: cfg.speedBlur,
        smaa: cfg.smaa,
        fxaa: cfg.fxaa,
        sharpen: cfg.sharpen,
        grade: cfg.grade,
        dither: cfg.dither,
      },
    };
  };

  fx.dispose = () => {
    if (disposed) return;
    disposed = true;
    freeTargets();
    triGeo.dispose();
    for (const m of Object.values(mats)) m.dispose();
    for (const t of ownedTextures) t.dispose();
    ownedTextures.clear();
  };

  return fx;
}

export const createPost = createPostFX;
