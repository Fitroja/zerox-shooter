import * as THREE from 'three';

export const BodycamShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uTime: { value: 0 },
    uAspect: { value: 16 / 9 },
    uFisheye: { value: 0.14 },
    uGrain: { value: 0.045 },
    uShock: { value: 0.0 },
    uFlashWhite: { value: 0.0 },
    uDamagePulse: { value: 0.0 },
    uExposureBoost: { value: 1.0 },
    uNightVision: { value: 0.0 },
    uDaylight: { value: 0.0 },
    uOutdoorsWet: { value: 0.0 },
    uBreathMist: { value: 0.0 },
    uCensorCount: { value: 0 },
    uCensorRects: {
      value: Array.from({ length: 12 }, () => new THREE.Vector4()),
    },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uAspect;
    uniform float uFisheye;
    uniform float uGrain;
    uniform float uShock;
    uniform float uFlashWhite;
    uniform float uDamagePulse;
    uniform float uExposureBoost;
    uniform float uNightVision;
    uniform float uDaylight;
    uniform float uOutdoorsWet;
    uniform float uBreathMist;
    uniform int uCensorCount;
    uniform vec4 uCensorRects[12];
    varying vec2 vUv;

    float hash12(vec2 p) {
      vec3 p3  = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    vec3 hash32(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
      p3 += dot(p3, p3.yxz + 33.33);
      return fract((p3.xxy + p3.yzz) * p3.zyx);
    }

    // Raindrop beads & gravity trails clinging to the protective optical glass
    vec3 sampleRainLens(vec2 uv, float time) {
      vec2 offset = vec2(0.0);
      float dropHighlight = 0.0;

      // Layer 1: Slimmer water droplets sliding downward on glass
      vec2 g1 = uv * vec2(uAspect * 7.5, 7.5);
      g1.y += time * 0.28;
      vec2 id1 = floor(g1);
      vec2 gv1 = fract(g1) - 0.5;
      float r1 = hash12(id1);
      if (r1 > 0.48) {
        vec2 dp = vec2((r1 - 0.5) * 0.46, sin(time * 0.7 + r1 * 12.0) * 0.10);
        vec2 diff = gv1 - dp;
        float dist = length(diff);
        float drop = smoothstep(0.125, 0.032, dist);
        float trail = smoothstep(0.06, 0.012, abs(diff.x)) * smoothstep(0.40, -0.04, diff.y) * smoothstep(-0.32, 0.04, diff.y);
        float mask = max(drop, trail * 0.52);
        offset += normalize(diff + vec2(0.0001)) * drop * 0.012 + vec2(0.0, trail * 0.004);
        dropHighlight += mask * 0.045;
      }

      // Layer 2: Fine flickering rain spatter beads across lens
      float tick = floor(time * 2.4);
      vec2 g2 = uv * vec2(uAspect * 17.0, 17.0);
      vec2 id2 = floor(g2);
      vec2 gv2 = fract(g2) - 0.5;
      float r2 = hash12(id2 + tick * 0.37);
      if (r2 > 0.70) {
        vec2 dp2 = vec2(r2 - 0.84, fract(r2 * 13.7) - 0.5) * 0.5;
        vec2 diff2 = gv2 - dp2;
        float dist2 = length(diff2);
        float drop2 = smoothstep(0.12, 0.03, dist2);
        offset += normalize(diff2 + vec2(0.0001)) * drop2 * 0.008;
        dropHighlight += drop2 * 0.040;
      }

      return vec3(offset, dropHighlight);
    }

    vec2 barrelDistort(vec2 uv, float k) {
      vec2 centered = uv - 0.5;
      centered.x *= uAspect;
      float r2 = dot(centered, centered);
      float scale = 1.0 + k * r2 + (k * 0.35) * r2 * r2;
      // Normalize wide-angle barrel curve so frame stays full without thick black bezel bars
      vec2 warped = (centered * scale) / (1.0 + k * 0.92);
      warped.x /= uAspect;
      return warped + 0.5;
    }

    void main() {
      vec2 uv = vUv;
      float tvTick = floor(uTime * 29.97);
      float rowId = floor(uv.y * 270.0);
      float rowSync = hash12(vec2(rowId, tvTick));

      // Subtle continuous TV/CMOS horizontal scan jitter + sharp gunshot shock tearing
      float syncBand = pow(max(0.0, sin(uv.y * 4.5 - uTime * 1.45)), 16.0);
      if (rowSync > 0.992) {
        uv.x += (rowSync - 0.996) * 0.016;
      }
      uv.x += (hash12(vec2(rowId * 0.7, tvTick + 13.0)) - 0.5) * (0.00025 + syncBand * 0.0005);
      if (uShock > 0.002) {
        float rowWave = sin(uv.y * 68.0 + uTime * 105.0);
        uv.x += rowWave * 0.005 * uShock + (rowSync - 0.5) * 0.0055 * uShock;
      }

      vec2 dUv = barrelDistort(uv, uFisheye);

      // Soft clamp at extreme lens edges rather than hard black picture frame
      vec2 lensUv = clamp(dUv, 0.001, 0.999);
      float edgeMask = step(0.0, dUv.x) * step(dUv.x, 1.0) * step(0.0, dUv.y) * step(dUv.y, 1.0);

      // Tactical bodycam real-time face pixelation (mosaic redaction over enemy heads)
      vec2 sampleUv = lensUv;
      float isCensored = 0.0;
      vec2 censorCellIdx = vec2(0.0);
      if (uCensorCount > 0) {
        for (int i = 0; i < 12; i++) {
          if (i >= uCensorCount) break;
          vec4 c = uCensorRects[i];
          vec2 rel = abs(lensUv - c.xy) / max(c.zw, vec2(0.0005));
          if (rel.x <= 1.0 && rel.y <= 1.0) {
            float cellH = clamp(c.w * 0.30, 0.0065, 0.022);
            vec2 cellSize = vec2(cellH / uAspect, cellH);
            vec2 cellIdx = floor(lensUv / cellSize);
            sampleUv = clamp((cellIdx + 0.5) * cellSize, 0.001, 0.999);
            censorCellIdx = cellIdx;
            isCensored = 1.0;
            break;
          }
        }
      }

      // Raindrops & gravity trails clinging to protective optical lens cover outdoors
      vec3 rainGlass = (uOutdoorsWet > 0.01 && isCensored < 0.5) ? sampleRainLens(lensUv, uTime) * uOutdoorsWet : vec3(0.0);
      sampleUv = clamp(sampleUv - rainGlass.xy, 0.001, 0.999);

      // Radial chromatic aberration (stronger near lens edges and during shock; crisp digital edges on mosaic)
      vec2 fromCenter = lensUv - 0.5;
      float distFromCenter = length(fromCenter);
      float caStrength = (0.0016 + 0.0075 * uShock + 0.005 * uDamagePulse) * distFromCenter * (1.0 - isCensored);
      vec2 caOffset = fromCenter * caStrength;

      float r = texture2D(tDiffuse, clamp(sampleUv + caOffset, 0.001, 0.999)).r;
      float g = texture2D(tDiffuse, sampleUv).g;
      float b = texture2D(tDiffuse, clamp(sampleUv - caOffset, 0.001, 0.999)).b;
      vec3 col = vec3(r, g, b);

      // Subtle in-camera optical digital sharpening for crisp wet textures & silhouettes
      if (isCensored < 0.5) {
        vec2 texel = vec2(0.00085, 0.00085 * uAspect);
        vec3 n1 = texture2D(tDiffuse, clamp(sampleUv + texel, 0.001, 0.999)).rgb;
        vec3 n2 = texture2D(tDiffuse, clamp(sampleUv - texel, 0.001, 0.999)).rgb;
        vec3 n3 = texture2D(tDiffuse, clamp(sampleUv + vec2(texel.x, -texel.y), 0.001, 0.999)).rgb;
        vec3 n4 = texture2D(tDiffuse, clamp(sampleUv + vec2(-texel.x, texel.y), 0.001, 0.999)).rgb;
        vec3 detail = col - 0.25 * (n1 + n2 + n3 + n4);
        col += clamp(detail * 0.28, vec3(-0.07), vec3(0.07));
        // Raindrop rim highlight on acrylic lens cover
        col += vec3(0.75, 0.85, 0.96) * rainGlass.z * (0.28 + 0.72 * uDaylight);
      }

      if (isCensored > 0.5) {
        vec3 quantCol = floor(col * 16.0 + 0.5) / 16.0;
        float cellJitter = (hash12(censorCellIdx) - 0.5) * 0.075;
        float gridBeat = (fract((censorCellIdx.x + censorCellIdx.y) * 0.5) - 0.5) * 0.04;
        col = mix(col, quantCol, 0.52) + vec3(cellJitter + gridBeat);
      }

      // Subtle dynamic auto-ISO exposure adaptation
      col *= uExposureBoost;

      // Tactile bodycam sensor grading: cool dark shadows, warm highlights
      float luma = dot(col, vec3(0.299, 0.587, 0.114));
      vec3 shadowTint = vec3(0.90, 0.95, 1.05);
      vec3 highTint = vec3(1.03, 1.0, 0.95);
      col *= mix(shadowTint, highTint, smoothstep(0.06, 0.68, luma));

      // Filmic S-curve punch
      col = mix(col, col * col * (3.0 - 2.0 * col), 0.18);

      // Multi-scale live TV/CMOS sensor noise: balanced sensor texture & subtle RGB chroma static
      vec2 coarseCell = floor(lensUv * vec2(640.0, 360.0));
      vec2 fineCell = floor(lensUv * vec2(1120.0, 630.0));
      float coarseNoise = hash12(coarseCell + tvTick * 0.43) - 0.5;
      float fineNoise = hash12(fineCell + fract(uTime * 59.0) * 137.0) - 0.5;
      vec3 chromaNoise = hash32(coarseCell + tvTick * 0.71) - 0.5;
      float noise = coarseNoise * 0.50 + fineNoise * 0.50;

      // Tactical Gen-3 Phosphor Night Vision Goggles ([N])
      if (uNightVision > 0.001) {
        float nvgLum = dot(col, vec3(0.26, 0.64, 0.10));
        // Heavy shadow amplification with highlight compression (flashlights/fire flare hot white-green)
        float intensified = 1.0 - exp(-nvgLum * 2.85);
        float flare = pow(clamp(nvgLum * 1.12, 0.0, 1.0), 2.4) * 0.42;
        vec3 phosphor = vec3(0.15, 1.0, 0.36) * intensified + vec3(0.75, 1.0, 0.82) * flare * 0.55;
        // Scintillation tube noise (heavier phosphor sparkle in shadow floor)
        float tubeSpark = (noise * 1.5) * mix(0.14, 0.04, intensified);
        phosphor += vec3(0.08, 0.32, 0.12) * tubeSpark;
        // Micro-channel plate horizontal scan lines
        phosphor *= 1.0 - (sin(lensUv.y * 780.0) * 0.020);
        col = mix(col, phosphor, clamp(uNightVision, 0.0, 1.0));
      }

      // Subtle optical protective glass micro-smudge / flare halo around bright flashlight & fire hotspots
      float smudge = sin(lensUv.x * 28.0 + lensUv.y * 19.0) * sin(lensUv.x * 13.0 - lensUv.y * 31.0);
      float brightHalo = smoothstep(0.55, 1.0, luma);
      col += vec3(0.025, 0.028, 0.032) * max(0.0, smudge) * brightHalo * (1.0 - uNightVision * 0.7);

      // Subtle TV / Bodycam CMOS sensor texture (noticeable live camera look without heavy snow)
      float isoGain = clamp(uExposureBoost, 0.75, 1.45);
      float isoFactor = mix(1.45, 0.55, smoothstep(0.0, 0.55, luma)) * isoGain;
      float camGrainScale = uGrain * 1.15 * isoFactor * mix(1.0, 0.58, uDaylight) * (1.0 - uNightVision * 0.5);
      vec3 tvStatic = mix(vec3(noise), chromaNoise, 0.18);
      col += tvStatic * camGrainScale * (1.0 + uShock * 0.65 + syncBand * 0.35);

      // Subtle TV raster horizontal scanlines + gunshot shock interference
      float scan = sin(lensUv.y * 620.0 + uTime * 34.0) * (0.0085 + uShock * 0.018 + syncBand * 0.007);
      col -= scan;
      float rowStaticGate = step(0.995 - uShock * 0.08 - uDamagePulse * 0.06, hash12(vec2(rowId * 1.3, tvTick + 5.0)));
      if (rowStaticGate > 0.5) {
        float rowSnow = (hash12(vec2(floor(lensUv.x * 380.0), rowId + tvTick)) - 0.5) * (0.045 + uShock * 0.085);
        col += vec3(rowSnow);
      }

      // Damage shock desaturation & subtle crimson edge bleed
      if (uDamagePulse > 0.001) {
        float gray = dot(col, vec3(0.299, 0.587, 0.114));
        col = mix(col, vec3(gray), uDamagePulse * 0.42);
        float edgeMask = smoothstep(0.32, 0.85, distFromCenter);
        col = mix(col, vec3(0.45, 0.04, 0.04), edgeMask * uDamagePulse * 0.65);
      }

      // Flashbang overexposure whiteout
      if (uFlashWhite > 0.001) {
        col = mix(col, vec3(0.98, 0.99, 1.0), clamp(uFlashWhite, 0.0, 1.0));
      }

      // Cold wet-air breath / visor perimeter condensation when winded or in rain
      if (uBreathMist > 0.005) {
        float mistRing = smoothstep(0.38, 0.90, distFromCenter) * clamp(uBreathMist, 0.0, 1.0) * 0.16;
        vec3 mistTint = mix(vec3(0.06, 0.08, 0.10), vec3(0.55, 0.60, 0.66), uDaylight);
        col = mix(col, mistTint, mistRing);
      }

      // Gentle optical lens falloff (balanced wide-angle corner vignette, tightening under NVG goggle tube)
      float vig = smoothstep(mix(1.04, 0.74, uNightVision), mix(0.40, 0.28, uNightVision), distFromCenter);
      col *= mix(mix(0.74, 0.10, uNightVision), 1.0, vig);
      col *= mix(0.65, 1.0, edgeMask);

      gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
    }
  `,
};
