import * as THREE from 'three';

/* Shared global shader uniforms updated each frame from main loop */
export function createSharedShaderUniforms(sunDir) {
  return {
    uTime: { value: 0 },
    uSunDir: { value: sunDir.clone().normalize() },
    uSunColor: { value: new THREE.Color(1.0, 0.72, 0.42) },
    uFogColor: { value: new THREE.Color(0.84, 0.49, 0.25) },
    uFogDensity: { value: 0.0033 },
    uFogHeightFalloff: { value: 0.052 },
    uFogBaseHeight: { value: 1.5 },
    uWaterLevel: { value: 0.08 },
    uCameraPos: { value: new THREE.Vector3() },
  };
}

/* ── Desert Atmospheric Sky Dome (HDR sun for ACES + Bloom) ─────────────── */
export function createSkyDomeMaterial(shared) {
  return new THREE.ShaderMaterial({
    name: 'DesertSkyDome',
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uSunDir: shared.uSunDir,
      uTime: shared.uTime,
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldDir;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      uniform float uTime;
      varying vec3 vWorldDir;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = hash(i);
        float b = hash(i + vec2(1.0, 0.0));
        float c = hash(i + vec2(0.0, 1.0));
        float d = hash(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }

      float fbm(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        for (int i = 0; i < 4; i++) {
          v += a * noise(p);
          p *= 2.04;
          a *= 0.5;
        }
        return v;
      }

      void main() {
        vec3 dir = normalize(vWorldDir);
        vec3 sun = normalize(uSunDir);
        float h = clamp(dir.y, -0.15, 1.0);

        // Burnt-orange dusty horizon transitioning into warm amber then arid teal-cobalt zenith
        vec3 colHorizon = vec3(1.18, 0.56, 0.24);
        vec3 colMid     = vec3(0.76, 0.36, 0.20);
        vec3 colZenith  = vec3(0.11, 0.22, 0.34);

        vec3 sky = mix(colHorizon, colMid, smoothstep(0.0, 0.24, max(h, 0.0)));
        sky = mix(sky, colZenith, smoothstep(0.16, 0.78, max(h, 0.0)));

        // Ground bounce below horizon
        if (h < 0.0) {
          sky = mix(colHorizon * 0.8, vec3(0.28, 0.12, 0.05), clamp(-h * 6.0, 0.0, 1.0));
        }

        // Faint windswept desert dust clouds
        if (dir.y > 0.02) {
          vec2 cuv = dir.xz / (dir.y + 0.18) * 1.15 + vec2(uTime * 0.008, uTime * 0.003);
          float cl = smoothstep(0.46, 0.80, fbm(cuv * 1.8));
          float cloudFade = smoothstep(0.02, 0.22, dir.y) * smoothstep(0.95, 0.35, dir.y);
          float sunSide = pow(max(dot(dir, sun), 0.0), 4.0);
          vec3 cloudCol = mix(vec3(0.92, 0.56, 0.32), vec3(1.7, 0.96, 0.48), sunSide);
          sky = mix(sky, cloudCol, cl * cloudFade * 0.34);
        }

        // Mie forward scattering halo around low desert sun
        float mu = max(dot(dir, sun), 0.0);
        float haloBroad = pow(mu, 5.0) * 0.28;
        float haloTight = pow(mu, 48.0) * 0.55;
        sky += vec3(1.0, 0.62, 0.26) * haloBroad;
        sky += vec3(1.4, 0.88, 0.44) * haloTight;

        // HDR blazing sun disk (balanced for ACES rolloff + subtle glow without whiteout)
        float sunDisk = smoothstep(0.9978, 0.9992, dot(dir, sun));
        sky += vec3(3.4, 2.3, 1.25) * sunDisk;

        // Horizon dust veil softening distant silhouette line
        float dustVeil = exp(-abs(dir.y) * 9.5);
        sky = mix(sky, vec3(1.12, 0.58, 0.27), dustVeil * 0.42);

        gl_FragColor = vec4(sky, 1.0);
      }
    `,
  });
}

/* ── 6. Tattered Red Flag Shader with Backlit Subsurface Scattering (SSS) ─ */
export function createFlagSSSMaterial(flagTexture, shared) {
  return new THREE.ShaderMaterial({
    name: 'TatteredFlagSSS',
    side: THREE.DoubleSide,
    transparent: false,
    alphaTest: 0.42,
    uniforms: {
      uMap: { value: flagTexture },
      uTime: shared.uTime,
      uSunDir: shared.uSunDir,
      uSunColor: shared.uSunColor,
      uFogColor: shared.uFogColor,
      uFogDensity: shared.uFogDensity,
      uSpeed: { value: 18.0 },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uSpeed;
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;

      float waveOffset(float u, float v, float t, float amp) {
        float w1 = sin(u * 9.5 - t * (10.0 + uSpeed * 0.16) + v * 1.4) * 0.65;
        float w2 = sin(u * 18.0 - t * (16.5 + uSpeed * 0.22) - v * 2.8) * 0.24;
        float w3 = sin(u * 29.0 - t * 23.0 + v * 4.5) * 0.11;
        return (w1 + w2 + w3) * amp * pow(u, 1.25);
      }

      void main() {
        vUv = uv;
        vec3 pos = position;
        // Anchor u = 0 cleanly to antenna pole
        float u = uv.x;
        float v = uv.y;
        float amp = 0.08 + clamp(uSpeed / 70.0, 0.0, 1.0) * 0.09;

        float dz = waveOffset(u, v, uTime, amp);
        float dy = sin(u * 7.0 - uTime * 11.5) * 0.03 * u;
        pos.z += dz;
        pos.y += dy;

        // Analytical finite-difference normal so SSS & specular shimmer on every cloth fold
        float eps = 0.025;
        float dzDu = (waveOffset(u + eps, v, uTime, amp) - dz) / eps;
        float dzDv = (waveOffset(u, v + eps, uTime, amp) - dz) / eps;
        vec3 localN = normalize(vec3(-dzDu * 0.45, -dzDv * 0.35, 1.0));

        vec4 wp = modelMatrix * vec4(pos, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * localN);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;

      void main() {
        vec4 tex = texture2D(uMap, vUv);
        if (tex.a < 0.42) discard;

        vec3 albedo = tex.rgb;
        vec3 N = normalize(vWorldNormal);
        if (!gl_FrontFacing) N = -N;
        vec3 L = normalize(uSunDir);
        vec3 V = normalize(cameraPosition - vWorldPos);

        // Front wrap-diffuse + warm desert sky hemisphere bounce
        float ndl = max(dot(N, L), 0.0);
        float wrap = clamp((dot(N, L) + 0.42) / 1.42, 0.0, 1.0);
        vec3 hemi = mix(vec3(0.32, 0.16, 0.09), vec3(0.46, 0.34, 0.28), N.y * 0.5 + 0.5);

        // TRUE BACKLIT SUBSURFACE SCATTERING:
        // Sunlight enters behind the tattered flag, distorts by fabric normal, and glows crimson-amber toward camera!
        vec3 backDir = normalize(-L + N * 0.48);
        float transDot = pow(clamp(dot(V, -backDir), 0.0, 1.0), 2.2);
        // Stronger even when angled slightly off-axis so the glow reads across the whole race
        float viewBack = clamp(dot(-V, L) * 0.5 + 0.55, 0.0, 1.0);
        float thinness = smoothstep(0.0, 0.75, vUv.x) * 0.55 + 0.65;
        vec3 sssTint = vec3(1.55, 0.28, 0.06); // incandescent fiery crimson-orange glow
        vec3 sss = sssTint * uSunColor * (transDot * 1.9 + viewBack * 0.58) * thinness;

        // Edge Fresnel rim catching sunlight on frayed folds
        float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.0);
        vec3 rim = vec3(1.35, 0.42, 0.14) * fresnel * (0.45 + 0.55 * viewBack);

        vec3 color = albedo * (hemi * 0.85 + uSunColor * (wrap * 0.85 + ndl * 0.45)) + albedo * sss + rim * 0.5;

        // Volumetric dust distance fade
        float dist = length(cameraPosition - vWorldPos);
        float fogFactor = 1.0 - exp(-pow(dist * uFogDensity * 0.7, 2.0));
        color = mix(color, uFogColor, clamp(fogFactor, 0.0, 0.85));

        gl_FragColor = vec4(color, 1.0);
      }
    `,
  });
}

/* ── 9 & 10. Volumetric Canyon Dust Fog (+ Optional Fresnel Rim Light) ───── */
export function enhanceStandardMaterial(material, shared, {
  fresnel = false,
  fresnelColor = new THREE.Color(1.0, 0.68, 0.34),
  fresnelPower = 3.0,
  fresnelStrength = 0.75,
  caustics = false,
  wetShore = false,
  fogMul = 1.0,
  creviceAO = false,
  cacheKey = '',
} = {}) {
  material.customProgramCacheKey = () =>
    `canyon_${fresnel ? 1 : 0}_${caustics ? 1 : 0}_${wetShore ? 1 : 0}_${creviceAO ? 1 : 0}_${fogMul}_${cacheKey}`;

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = shared.uTime;
    shader.uniforms.uSunDir = shared.uSunDir;
    shader.uniforms.uSunColor = shared.uSunColor;
    shader.uniforms.uFogColor = shared.uFogColor;
    shader.uniforms.uFogDensity = { value: shared.uFogDensity.value * fogMul };
    shader.uniforms.uFogHeightFalloff = shared.uFogHeightFalloff;
    shader.uniforms.uFogBaseHeight = shared.uFogBaseHeight;
    shader.uniforms.uWaterLevel = shared.uWaterLevel;
    shader.uniforms.uFresnelColor = { value: fresnelColor };
    shader.uniforms.uFresnelPower = { value: fresnelPower };
    shader.uniforms.uFresnelStrength = { value: fresnelStrength };

    // Pass world position + world normal into fragment shader
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vCanyonWorldPos;
        varying vec3 vCanyonWorldNorm;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vec4 cWp = vec4( transformed, 1.0 );
        #ifdef USE_INSTANCING
          cWp = instanceMatrix * cWp;
        #endif
        cWp = modelMatrix * cWp;
        vCanyonWorldPos = cWp.xyz;
        vec3 cWn = objectNormal;
        #ifdef USE_INSTANCING
          cWn = mat3( instanceMatrix ) * cWn;
        #endif
        vCanyonWorldNorm = normalize( mat3( modelMatrix ) * cWn );`
      );

    let fragHead = `
      #include <common>
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      uniform float uFogHeightFalloff;
      uniform float uFogBaseHeight;
      uniform float uWaterLevel;
      uniform vec3 uFresnelColor;
      uniform float uFresnelPower;
      uniform float uFresnelStrength;
      varying vec3 vCanyonWorldPos;
      varying vec3 vCanyonWorldNorm;
    `;

    if (caustics) {
      fragHead += /* glsl */ `
        // Fast dual-layer animated Voronoi/interference water caustics
        float causticPattern(vec2 uv, float t) {
          vec2 p1 = uv * 0.72 + vec2(t * 0.28, -t * 0.19);
          vec2 p2 = uv * 1.15 - vec2(t * 0.21, t * 0.31);
          float w1 = sin(p1.x + sin(p1.y * 1.4 + t * 0.9)) * cos(p1.y + cos(p1.x * 1.2 - t * 0.7));
          float w2 = sin(p2.x - cos(p2.y * 1.3 - t * 1.1)) * cos(p2.y + sin(p2.x * 1.5 + t * 0.8));
          float ridge1 = 1.0 - abs(w1);
          float ridge2 = 1.0 - abs(w2);
          return pow(clamp(ridge1 * 0.58 + ridge2 * 0.42, 0.0, 1.0), 4.2);
        }
      `;
    }

    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', fragHead);

    // Optional wet shoreline darkening + caustics projected onto submerged riverbed & sunken boulders
    if (wetShore || caustics) {
      let wetCode = '#include <roughnessmap_fragment>\n';
      if (wetShore) {
        wetCode += /* glsl */ `
          float shoreBand = 1.0 - smoothstep(uWaterLevel - 0.02, uWaterLevel + 0.42, vCanyonWorldPos.y);
          float wetRipple = sin(vCanyonWorldPos.x * 0.5) * cos(vCanyonWorldPos.z * 0.5) * 0.15;
          float wetness = clamp(shoreBand + wetRipple * shoreBand * 0.5, 0.0, 1.0);
          diffuseColor.rgb *= mix(1.0, 0.46, wetness);
          roughnessFactor = mix(roughnessFactor, 0.09, wetness * 0.92);
        `;
      }
      shader.fragmentShader = shader.fragmentShader.replace('#include <roughnessmap_fragment>', wetCode);
    }

    if (creviceAO) {
      // Strengthen grounded canyon base crevice occlusion
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
         float groundCrevice = smoothstep(-0.2, 2.2, vCanyonWorldPos.y);
         reflectedLight.indirectDiffuse *= mix(0.62, 1.0, groundCrevice);`
      );
    }

    // Technique #8 (Caustics) + Technique #9 (Fresnel Rim Light)
    let postLight = '#include <opaque_fragment>\n';
    if (caustics) {
      postLight += /* glsl */ `
        float waterDepth = uWaterLevel - vCanyonWorldPos.y;
        if (waterDepth > -0.02) {
          float subMask = smoothstep(-0.02, 0.08, waterDepth);
          float depthFade = exp(-max(waterDepth, 0.0) * 0.65);
          // Project along sun ray onto submerged surfaces
          vec2 cUv = vCanyonWorldPos.xz - uSunDir.xz / max(uSunDir.y, 0.25) * max(waterDepth, 0.0);
          float c1 = causticPattern(cUv * 1.15, uTime);
          float c2 = causticPattern(cUv * 1.85 + vec2(3.7, 2.1), -uTime * 1.15);
          float upFacing = clamp(vCanyonWorldNorm.y * 0.75 + 0.35, 0.0, 1.0);
          vec3 causticCol = vec3(0.72, 1.28, 1.12) * uSunColor * (c1 * 1.25 + c2 * 0.85) * 1.65;
          // Chromatic warm edge split
          outgoingLight += causticCol * subMask * depthFade * upFacing;
          // Shallow water absorption tint (emerald-amber)
          vec3 absorb = mix(vec3(1.0), vec3(0.38, 0.68, 0.62), clamp(waterDepth * 1.2, 0.0, 0.78));
          outgoingLight *= absorb;
        }
      `;
    }
    if (fresnel) {
      postLight += /* glsl */ `
        vec3 fV = normalize(cameraPosition - vCanyonWorldPos);
        vec3 fN = normalize(vCanyonWorldNorm);
        float fTerm = pow(1.0 - clamp(dot(fN, fV), 0.0, 1.0), uFresnelPower);
        // Backlit boost when sun is behind spikes/body + warm canyon rim
        float sunWrap = 0.48 + 0.52 * pow(clamp(dot(-fV, normalize(uSunDir)) * 0.5 + 0.5, 0.0, 1.0), 1.8);
        outgoingLight += uFresnelColor * fTerm * uFresnelStrength * sunWrap;
      `;
    }
    shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', postLight);

    // Technique #10: Volumetric Height-Exponential Desert Dust Fog + Forward Sun Scattering
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <fog_fragment>',
      /* glsl */ `
      {
        vec3 toFrag = vCanyonWorldPos - cameraPosition;
        float fDist = length(toFrag);
        vec3 viewDir = toFrag / max(fDist, 0.0001);

        // Height-integrated exponential dust density (thick along canyon floor, thinning on high cliff tops)
        float camH = max(cameraPosition.y - uFogBaseHeight, 0.0);
        float fragH = max(vCanyonWorldPos.y - uFogBaseHeight, 0.0);
        float avgH = (camH + fragH) * 0.5;
        float heightScale = exp(-avgH * uFogHeightFalloff);
        float opticalDepth = fDist * uFogDensity * mix(0.45, 1.38, heightScale);
        float vFog = 1.0 - exp(-opticalDepth * 1.15);
        // Gentle horizon dust bank clamping so foreground stays razor sharp
        vFog = clamp(vFog, 0.0, 0.92);

        // Henyey-Greenstein inspired forward Mie sun scattering in desert dust
        float sunAmt = max(dot(viewDir, normalize(uSunDir)), 0.0);
        vec3 dustBase = mix(uFogColor, vec3(0.70, 0.34, 0.16), smoothstep(0.0, 0.35, max(viewDir.y, 0.0)));
        vec3 dustGlow = mix(dustBase, vec3(1.55, 0.88, 0.38), pow(sunAmt, 4.5) * 0.72);

        // Subtle drifting wind-dust streaks in fog volume
        float gust = sin(vCanyonWorldPos.x * 0.018 + uTime * 0.45) * cos(vCanyonWorldPos.z * 0.014 - uTime * 0.32);
        vFog = clamp(vFog * (1.0 + gust * 0.06), 0.0, 0.93);

        gl_FragColor.rgb = mix(gl_FragColor.rgb, dustGlow, vFog);
      }
      `
    );
  };
  return material;
}

/* ── 7. Custom Planar Reflection Water Shader (passed to THREE.Reflector) ── */
export function createReflectorWaterShader(shared) {
  return {
    name: 'DesertOasisReflectorWater',
    uniforms: {
      color: { value: null },
      tDiffuse: { value: null },
      textureMatrix: { value: null },
      uTime: shared.uTime,
      uSunDir: shared.uSunDir,
      uSunColor: shared.uSunColor,
      uFogColor: shared.uFogColor,
      uFogDensity: shared.uFogDensity,
    },
    vertexShader: /* glsl */ `
      uniform mat4 textureMatrix;
      varying vec4 vUv;
      varying vec3 vWorldPos;
      void main() {
        vUv = textureMatrix * vec4(position, 1.0);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D tDiffuse;
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      varying vec4 vUv;
      varying vec3 vWorldPos;

      float wave(vec2 p, float t) {
        float w = 0.0;
        w += sin(p.x * 0.65 + t * 1.65 + cos(p.y * 0.45 + t * 1.1));
        w += cos(p.y * 0.92 - t * 1.35 + sin(p.x * 0.72 - t * 0.9)) * 0.75;
        w += sin((p.x + p.y) * 1.45 + t * 2.25) * 0.42;
        w += cos((p.x - p.y * 1.3) * 2.8 - t * 2.9) * 0.22;
        return w;
      }

      void main() {
        vec2 wp = vWorldPos.xz;
        float eps = 0.14;
        float h0 = wave(wp, uTime);
        float hx = wave(wp + vec2(eps, 0.0), uTime);
        float hz = wave(wp + vec2(0.0, eps), uTime);
        vec3 N = normalize(vec3((h0 - hx) * 0.36, 1.0, (h0 - hz) * 0.36));

        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 L = normalize(uSunDir);

        // Perturb planar reflection projective UVs with animated water ripples
        vec4 reflUv = vUv;
        float dist = length(cameraPosition - vWorldPos);
        float rippleScale = clamp(1.0 / (1.0 + dist * 0.015), 0.15, 1.0) * 0.036 * reflUv.w;
        reflUv.x += N.x * rippleScale * 2.2;
        reflUv.y += N.z * rippleScale * 2.2;
        vec3 reflCol = texture2DProj(tDiffuse, reflUv).rgb;

        // Schlick Fresnel: transparent over sunken rocks straight down, crisp mirror at racing angle!
        float cosTheta = clamp(dot(N, V), 0.0, 1.0);
        float fresnel = 0.12 + 0.86 * pow(1.0 - cosTheta, 3.6);

        // Oasis shallow turquoise-amber water tint
        vec3 waterTint = vec3(0.08, 0.24, 0.22);

        // Crisp HDR sun specular glint shimmering across ripples
        vec3 H = normalize(L + V);
        float spec = pow(max(dot(N, H), 0.0), 220.0) * 4.5 + pow(max(dot(N, H), 0.0), 28.0) * 0.28;
        vec3 sunSparkle = uSunColor * spec;

        // Subtle wind crest shimmer lines
        float crest = smoothstep(1.35, 2.15, h0) * 0.16;

        vec3 finalCol = mix(waterTint, reflCol * 1.08, fresnel) + sunSparkle + vec3(0.85, 0.72, 0.56) * crest;

        // Volumetric desert fog blend
        vec3 viewDir = normalize(vWorldPos - cameraPosition);
        float optical = dist * uFogDensity * 1.15;
        float vFog = clamp(1.0 - exp(-optical * 1.1), 0.0, 0.90);
        float sunAmt = max(dot(viewDir, L), 0.0);
        vec3 dustGlow = mix(uFogColor, vec3(1.5, 0.85, 0.36), pow(sunAmt, 4.5) * 0.65);
        finalCol = mix(finalCol, dustGlow, vFog);

        // Keep water translucent at steep viewing angles so sunken rocks + caustics shine clearly underneath!
        float alpha = clamp(mix(0.30, 0.94, fresnel) + crest * 0.35 + vFog * 0.35, 0.28, 0.96);
        gl_FragColor = vec4(finalCol, alpha);
      }
    `,
  };
}

/* ── 10b. Volumetric Canyon Dust / Sun-Shaft Plane Material ─────────────── */
export function createVolumetricDustShaftMaterial(shared) {
  return new THREE.ShaderMaterial({
    name: 'VolumetricDustShaft',
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: shared.uTime,
      uColor: { value: new THREE.Color(1.0, 0.56, 0.22) },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorldPos;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uColor;
      varying vec2 vUv;
      varying vec3 vWorldPos;
      void main() {
        float xFade = sin(vUv.x * 3.14159265);
        float yFade = smoothstep(0.0, 0.25, vUv.y) * smoothstep(1.0, 0.15, vUv.y);
        float drift = sin(vUv.x * 9.0 + uTime * 0.28 + vWorldPos.z * 0.02) * 0.5 + 0.5;
        float dist = length(cameraPosition - vWorldPos);
        float nearFade = smoothstep(14.0, 46.0, dist);
        float a = xFade * xFade * yFade * (0.45 + drift * 0.55) * nearFade * 0.075;
        gl_FragColor = vec4(uColor * a, a);
      }
    `,
  });
}

/* ── 11. Emissive HDR Exhaust Flame Shader (triggers UnrealBloomPass) ───── */
export function createExhaustFlameMaterial() {
  return new THREE.ShaderMaterial({
    name: 'ExhaustFlameHDR',
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uIntensity: { value: 0.4 },
      uNitro: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uIntensity;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec3 p = position;
        float tip = 1.0 - uv.y;
        float flutter = sin(uTime * 48.0 + tip * 14.0) * 0.032 * tip * (0.4 + uIntensity);
        p.x += flutter;
        p.y += flutter * 0.6;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uIntensity;
      uniform float uNitro;
      varying vec2 vUv;
      void main() {
        // vUv.y = 1 near pipe exit, 0 at flame tip
        float core = pow(clamp(vUv.y, 0.0, 1.0), 0.72);
        float noise = sin(vUv.y * 28.0 + uTime * 55.0) * 0.18 + cos(vUv.x * 20.0 - uTime * 42.0) * 0.12;
        float alpha = clamp((core + noise * 0.25) * uIntensity, 0.0, 1.0);
        if (alpha < 0.02) discard;

        // Normal V8 orange-gold exhaust -> vibrant cyan-blue/amber nitro afterburner (blooms richly without whiteout!)
        vec3 flameNormal = mix(vec3(1.9, 0.34, 0.04), vec3(2.8, 1.35, 0.28), pow(vUv.y, 1.6));
        vec3 flameNitro  = mix(vec3(0.28, 1.35, 2.9), vec3(2.4, 2.1, 1.55), pow(vUv.y, 1.4));
        vec3 col = mix(flameNormal, flameNitro, uNitro);

        // Controlled HDR values (>1.0) feed cleanly into UnrealBloomPass without blowing out chassis
        gl_FragColor = vec4(col * alpha * (0.72 + uNitro * 0.42), alpha * 0.9);
      }
    `,
  });
}
