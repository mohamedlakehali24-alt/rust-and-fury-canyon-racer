import * as THREE from 'three';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import {
  enhanceStandardMaterial,
  createReflectorWaterShader,
  createVolumetricDustShaftMaterial,
} from './shaders.js';
import { createStartBannerTexture } from './textures.js';

export const WATER_LEVEL = 0.08;
export const ROAD_HALF_WIDTH = 11.5;

// Deterministic PRNG for reproducible dramatic canyon layout
function mulberry32(seed) {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Track elevation profile: dry orange sand at start line, dipping cleanly into two oasis flash-flood crossings ahead
function computeRoadElevation(s) {
  const sn = ((s % 1) + 1) % 1;
  // Smooth oasis dip #1 clearly ahead of start gantry (visible gleaming ahead & driven straight into!)
  const dip1 = Math.exp(-Math.pow((sn - 0.108) / 0.044, 2));
  // Smooth oasis dip #2 along return canyon gorge
  const dip2 = Math.exp(-Math.pow((sn - 0.565) / 0.048, 2));
  // Subtle desert dune undulation everywhere else
  const dune =
    Math.sin(sn * Math.PI * 6) * 0.24 +
    Math.cos(sn * Math.PI * 10 + 0.8) * 0.16;
  const baseDry = 0.68 + dune;
  // Keep start line flat & clearly elevated above water level (dry wind-rippled orange sand!)
  const startFlat = 1.0 - Math.exp(-Math.pow(Math.min(sn, 1 - sn) / 0.042, 2));
  const y = THREE.MathUtils.lerp(0.68, baseDry, startFlat);
  // Submerge gently to -0.32m at oasis center so shallow water (0.40m) reveals caustics over sunken rocks
  const dip = Math.max(dip1, dip2);
  return THREE.MathUtils.lerp(y, -0.32, dip * 0.96);
}

// Irregular cracked boulder geometry helper
function createBoulderGeometry(seed = 1, radius = 1.0, detail = 2) {
  const rng = mulberry32(seed);
  const geo = new THREE.IcosahedronGeometry(radius, detail);
  const pos = geo.attributes.position;
  const v = new THREE.Vector3();
  const dirs = [];
  for (let k = 0; k < 6; k++) {
    dirs.push(new THREE.Vector3(rng() - 0.5, rng() - 0.5, rng() - 0.5).normalize());
  }
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const n = v.clone().normalize();
    let disp = 1.0;
    for (let k = 0; k < dirs.length; k++) {
      disp += Math.sin(n.dot(dirs[k]) * (3.2 + k * 0.8) + k * 1.9) * 0.11;
    }
    // Slight angular rock faceting + flat-ish base
    v.multiplyScalar(disp);
    if (v.y < -radius * 0.35) v.y *= 0.6;
    // Stratified horizontal rock bevel
    v.y *= 0.72 + rng() * 0.01;
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();
  return geo;
}

export function buildCanyonTrack(scene, textures, shared) {
  const rng = mulberry32(2026);
  const group = new THREE.Group();
  scene.add(group);

  // Sweeping Mad Max desert canyon loop (~960 m perimeter, straight north start heading into sun!)
  const controlPts = [
    new THREE.Vector3(0, 0, 120),      // Start line (heading -Z straight toward sun)
    new THREE.Vector3(0, 0, 48),       // Straightaway entering oasis #1
    new THREE.Vector3(14, 0, -28),     // Oasis #1 glistening wide crossing
    new THREE.Vector3(56, 0, -108),    // Sweeping right canyon curve
    new THREE.Vector3(132, 0, -142),   // North-east high dune rim
    new THREE.Vector3(205, 0, -102),   // Banked eastern gorge turn
    new THREE.Vector3(222, 0, -14),    // Fast eastern straight
    new THREE.Vector3(198, 0, 82),     // Hairpin lead-in
    new THREE.Vector3(144, 0, 152),    // Oasis #2 wide flash-flood return basin
    new THREE.Vector3(76, 0, 198),     // Southern canyon bend
    new THREE.Vector3(18, 0, 202),     // Final sweeping corner
    new THREE.Vector3(-4, 0, 168),     // Home straight alignment
  ];

  // Apply exact road heights to control points
  const curve = new THREE.CatmullRomCurve3(controlPts, true, 'centripetal', 0.5);
  const SAMPLES = 360;
  const frames = [];
  const totalLen = curve.getLength();
  const up = new THREE.Vector3(0, 1, 0);

  for (let i = 0; i < SAMPLES; i++) {
    const s = i / SAMPLES;
    const p = curve.getPointAt(s);
    p.y = computeRoadElevation(s);
    const t = curve.getTangentAt(s);
    t.y = 0;
    t.normalize();
    const right = new THREE.Vector3().crossVectors(t, up).normalize();
    frames.push({ s, pos: p, tangent: t, right });
  }

  // Fast spatial lookup for physics / AI / contact shadows
  function queryTrack(x, z, hintIdx = -1) {
    let bestIdx = 0;
    let bestD2 = Infinity;
    if (hintIdx >= 0) {
      const span = 28;
      for (let off = -span; off <= span; off++) {
        const idx = (hintIdx + off + SAMPLES) % SAMPLES;
        const fp = frames[idx].pos;
        const d2 = (x - fp.x) * (x - fp.x) + (z - fp.z) * (z - fp.z);
        if (d2 < bestD2) {
          bestD2 = d2;
          bestIdx = idx;
        }
      }
    }
    if (bestD2 > 45 * 45 || hintIdx < 0) {
      for (let i = 0; i < SAMPLES; i++) {
        const fp = frames[i].pos;
        const d2 = (x - fp.x) * (x - fp.x) + (z - fp.z) * (z - fp.z);
        if (d2 < bestD2) {
          bestD2 = d2;
          bestIdx = i;
        }
      }
    }
    const f = frames[bestIdx];
    const dx = x - f.pos.x;
    const dz = z - f.pos.z;
    const lateral = dx * f.right.x + dz * f.right.z;
    const dist = Math.abs(lateral);
    // Smoothly raise sandy shoulders beyond road edge
    let y = f.pos.y;
    if (dist > ROAD_HALF_WIDTH) {
      const b = Math.min((dist - ROAD_HALF_WIDTH) / 9.0, 1.0);
      y += b * b * 2.2;
    }
    const inWater = y < WATER_LEVEL - 0.02;
    const wetness = THREE.MathUtils.clamp(1.0 - (y - WATER_LEVEL) / 0.42, 0.0, 1.0);
    return {
      idx: bestIdx,
      s: f.s,
      y,
      lateral,
      dist,
      pos: f.pos,
      tangent: f.tangent,
      right: f.right,
      inWater,
      wetness,
    };
  }

  /* ── Terrain: Wind-rippled Orange Sand Road + Wet Ford + Tall Canyon Cliffs ─ */
  // Lateral cross-section offsets from track centerline (meters)
  // [-92, -60, -38, -24, -15, -11.5, -5.5, 0, 5.5, 11.5, 15, 24, 38, 60, 92]
  const crossProfile = [
    { d: -88, h: 42, isCliff: 1 },
    { d: -58, h: 36, isCliff: 1 },
    { d: -38, h: 24, isCliff: 1 },
    { d: -25, h: 12, isCliff: 0.9 },
    { d: -16.5, h: 3.1, isCliff: 0.25 },
    { d: -12.0, h: 0.35, isCliff: 0 },
    { d: -6.0, h: -0.05, isCliff: 0 },
    { d: 0.0, h: -0.08, isCliff: 0 },
    { d: 6.0, h: -0.05, isCliff: 0 },
    { d: 12.0, h: 0.35, isCliff: 0 },
    { d: 16.5, h: 3.1, isCliff: 0.25 },
    { d: 25, h: 12, isCliff: 0.9 },
    { d: 38, h: 24, isCliff: 1 },
    { d: 58, h: 36, isCliff: 1 },
    { d: 88, h: 42, isCliff: 1 },
  ];

  // Center of oasis pools gets wider low basin floor so water extends past the track sides dramatically!
  const cols = crossProfile.length;
  const sandPositions = [];
  const sandUvs = [];
  const sandColors = [];
  const sandIndices = [];

  const cliffPositions = [];
  const cliffUvs = [];
  const cliffColors = [];
  const cliffIndices = [];

  const tempCol = new THREE.Color();

  // Build continuous sand road & valley floor (columns 3..11) + overlapping rock cliffs (left & right!)
  for (let i = 0; i <= SAMPLES; i++) {
    const fi = i % SAMPLES;
    const f = frames[fi];
    const s = i / SAMPLES;
    // Widen oasis basin slightly for scenic reflective shoreline
    const oasisMask = Math.max(
      Math.exp(-Math.pow((f.s - 0.082) / 0.048, 2)),
      Math.exp(-Math.pow((f.s - 0.565) / 0.052, 2))
    );

    for (let j = 0; j < cols; j++) {
      const cp = crossProfile[j];
      const widen = oasisMask > 0.08 && Math.abs(cp.d) >= 12 && Math.abs(cp.d) <= 26 ? 1 + oasisMask * 0.42 : 1;
      const lat = cp.d * widen;
      const wx = f.pos.x + f.right.x * lat;
      const wz = f.pos.z + f.right.z * lat;

      const cliffNoise =
        Math.sin(s * Math.PI * 16 + cp.d * 0.14) * 5.2 +
        Math.cos(s * Math.PI * 30 - cp.d * 0.09) * 3.1 +
        Math.sin(s * Math.PI * 6 + j) * 3.8;

      let wy = f.pos.y + cp.h;
      if (cp.isCliff > 0.2) {
        wy += cliffNoise * cp.isCliff;
        // Pull cliffs slightly higher in dramatic spires
        if (Math.abs(cp.d) > 35) {
          wy += Math.max(0, Math.sin(s * Math.PI * 22 + j * 1.7)) * 12.0;
        }
      } else if (oasisMask > 0.25 && Math.abs(cp.d) >= 12) {
        // Keep low wet basin floor right below/around water level
        wy = THREE.MathUtils.lerp(wy, WATER_LEVEL - 0.36 + Math.abs(cp.d - 12) * 0.03, oasisMask * 0.72);
      } else if (Math.abs(cp.d) <= 11.5) {
        // Micro road camber
        wy = f.pos.y + (Math.abs(cp.d) / 11.5) * 0.06;
      }

      sandPositions.push(wx, wy, wz);
      sandUvs.push(lat * 0.08, s * 36.0);

      // Vertex AO darkening at road-to-cliff base creases + wheel-rut tracks
      const rut = Math.abs(Math.abs(cp.d) - 3.6) < 2.2 && cp.isCliff === 0 ? 0.84 : 1.0;
      const crease = cp.isCliff > 0.1 && cp.isCliff < 0.8 ? 0.68 : 1.0;
      const edgeTint = Math.abs(cp.d) > 12 ? 0.90 : 1.0;
      const r = rut * crease * edgeTint;
      const g = rut * crease * (cp.isCliff > 0.2 ? 0.72 : 0.96);
      const b = rut * crease * (cp.isCliff > 0.2 ? 0.58 : 0.92);
      tempCol.setRGB(r, g, b);
      sandColors.push(tempCol.r, tempCol.g, tempCol.b);
    }
  }

  for (let i = 0; i < SAMPLES; i++) {
    for (let j = 0; j < cols - 1; j++) {
      const a = i * cols + j;
      const b = a + 1;
      const c = (i + 1) * cols + j;
      const d = c + 1;
      // Only build sand floor up to lower cliff edge; cliffs cover outer walls with cracked rock normal map
      sandIndices.push(a, c, b);
      sandIndices.push(b, c, d);
    }
  }

  const sandGeo = new THREE.BufferGeometry();
  sandGeo.setAttribute('position', new THREE.Float32BufferAttribute(sandPositions, 3));
  sandGeo.setAttribute('uv', new THREE.Float32BufferAttribute(sandUvs, 2));
  sandGeo.setAttribute('color', new THREE.Float32BufferAttribute(sandColors, 3));
  sandGeo.setIndex(sandIndices);
  sandGeo.computeVertexNormals();

  // Sand material: Technique #1 (procedural noise sand), #4 (AO), #5 (soft shadow receiver), #8 (water caustics!), #10 (volumetric dust fog)
  const sandMat = enhanceStandardMaterial(
    new THREE.MeshStandardMaterial({
      map: textures.sand.map,
      normalMap: textures.sand.normalMap,
      normalScale: new THREE.Vector2(1.45, 1.45),
      roughnessMap: textures.sand.roughnessMap,
      roughness: 1.0,
      metalness: 0.04,
      aoMap: textures.sand.aoMap,
      aoMapIntensity: 0.95,
      vertexColors: true,
    }),
    shared,
    {
      caustics: true,
      wetShore: true,
      creviceAO: true,
      fogMul: 1.0,
      cacheKey: 'sandTerrain',
    }
  );
  // Adjust sand repeat on world-scaled UVs
  textures.sand.map.repeat.set(1, 1);
  textures.sand.normalMap.repeat.set(1, 1);
  textures.sand.roughnessMap.repeat.set(1, 1);
  textures.sand.aoMap.repeat.set(1, 1);

  const sandMesh = new THREE.Mesh(sandGeo, sandMat);
  sandMesh.receiveShadow = true;
  sandMesh.castShadow = false;
  sandMesh.name = 'CanyonSandFloor';
  group.add(sandMesh);

  /* ── Cracked Sandstone Cliff Walls (Left & Right Extruded Steep Walls) ──── */
  // Keep lateral reach <= 44m so inside-curve canyon bends NEVER fold over or invert!
  const wallProfile = [
    { d: 18.0, h: -0.6 },
    { d: 21.5, h: 8.5 },
    { d: 26.5, h: 19.0 },
    { d: 33.5, h: 31.0 },
    { d: 42.5, h: 42.0 },
  ];
  const rockMat = enhanceStandardMaterial(
    new THREE.MeshStandardMaterial({
      map: textures.rock.map,
      normalMap: textures.rock.normalMap,
      normalScale: new THREE.Vector2(2.35, 2.35), // Deep crisp cracks!
      roughnessMap: textures.rock.roughnessMap,
      roughness: 1.0,
      metalness: 0.04,
      aoMap: textures.rock.aoMap,
      aoMapIntensity: 1.25, // Strong darkened cracks & crevices
      vertexColors: true,
    }),
    shared,
    {
      caustics: true,
      wetShore: true,
      creviceAO: true,
      fogMul: 1.08,
      cacheKey: 'canyonCliffRock',
    }
  );
  textures.rock.map.repeat.set(1, 1);
  textures.rock.normalMap.repeat.set(1, 1);
  textures.rock.roughnessMap.repeat.set(1, 1);
  textures.rock.aoMap.repeat.set(1, 1);

  for (const side of [-1, 1]) {
    const wp = [];
    const wu = [];
    const wc = [];
    const wi = [];
    const wCols = wallProfile.length;

    for (let i = 0; i <= SAMPLES; i++) {
      const fi = i % SAMPLES;
      const f = frames[fi];
      const s = i / SAMPLES;
      const oasisMask = Math.max(
        Math.exp(-Math.pow((f.s - 0.108) / 0.048, 2)),
        Math.exp(-Math.pow((f.s - 0.565) / 0.052, 2))
      );

      for (let j = 0; j < wCols; j++) {
        const pt = wallProfile[j];
        const pushBack = oasisMask * 6.5;
        const n1 = Math.sin(s * Math.PI * 24 + side * 1.4 + j * 0.9) * 2.2;
        const n2 = Math.cos(s * Math.PI * 42 + j * 1.7 + side * 2.1) * 1.2;
        const d = (pt.d + pushBack + n1 * (j === 0 ? 0.35 : 0.7) + n2 * 0.6) * side;
        const spire = j >= 2 ? Math.pow(Math.max(0, Math.sin(s * Math.PI * 18 + side * 2.3 + j * 0.7)), 1.5) * 14.0 : 0;
        const hy = f.pos.y + pt.h + spire + n2 * 1.1;

        wp.push(f.pos.x + f.right.x * d, hy, f.pos.z + f.right.z * d);
        wu.push(s * 24.0, j * 0.72);
        // Darken lower cliff base crevice with vertex AO
        const aoV = j === 0 ? 0.42 : j === 1 ? 0.78 : j >= 4 ? 1.08 : 0.96;
        wc.push(aoV, aoV * 0.92, aoV * 0.85);
      }
    }
    for (let i = 0; i < SAMPLES; i++) {
      for (let j = 0; j < wCols - 1; j++) {
        const a = i * wCols + j;
        const b = a + 1;
        const c = (i + 1) * wCols + j;
        const d = c + 1;
        if (side > 0) {
          wi.push(a, b, c, b, d, c);
        } else {
          wi.push(a, c, b, b, c, d);
        }
      }
    }
    const wg = new THREE.BufferGeometry();
    wg.setAttribute('position', new THREE.Float32BufferAttribute(wp, 3));
    wg.setAttribute('uv', new THREE.Float32BufferAttribute(wu, 2));
    wg.setAttribute('color', new THREE.Float32BufferAttribute(wc, 3));
    wg.setIndex(wi);
    wg.computeVertexNormals();
    const wm = new THREE.Mesh(wg, rockMat);
    wm.receiveShadow = true;
    wm.castShadow = false;
    group.add(wm);
  }

  // Outer canyon floor desert skirt so horizon never shows void
  const skirtGeo = new THREE.RingGeometry(110, 880, 64, 2);
  skirtGeo.rotateX(-Math.PI / 2);
  const skirtMat = enhanceStandardMaterial(
    new THREE.MeshStandardMaterial({
      color: 0xc26935,
      map: textures.sand.map,
      roughness: 0.96,
      metalness: 0.0,
    }),
    shared,
    { fogMul: 1.2, cacheKey: 'desertSkirt' }
  );
  const skirt = new THREE.Mesh(skirtGeo, skirtMat);
  skirt.position.set(100, -1.5, 40);
  group.add(skirt);

  /* ── Distant Towering Sandstone Mesas / Spires buried in Volumetric Fog ─── */
  const mesaGeo = createBoulderGeometry(88, 1, 2);
  const mesaCount = 26;
  const mesaInst = new THREE.InstancedMesh(mesaGeo, rockMat, mesaCount);
  mesaInst.receiveShadow = false;
  const dummy = new THREE.Object3D();
  for (let i = 0; i < mesaCount; i++) {
    const ang = (i / mesaCount) * Math.PI * 2 + rng() * 0.2;
    const rad = 250 + rng() * 230;
    const mx = 100 + Math.cos(ang) * rad;
    const mz = 40 + Math.sin(ang) * rad;
    const sx = 28 + rng() * 44;
    const sy = 55 + rng() * 88;
    const sz = 24 + rng() * 40;
    dummy.position.set(mx, sy * 0.34, mz);
    dummy.rotation.set((rng() - 0.5) * 0.15, rng() * Math.PI * 2, (rng() - 0.5) * 0.12);
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    mesaInst.setMatrixAt(i, dummy.matrix);
  }
  mesaInst.instanceMatrix.needsUpdate = true;
  group.add(mesaInst);

  /* ── 7. Planar Reflections Water Surface (THREE.Reflector @ WATER_LEVEL) ── */
  const waterGeo = new THREE.PlaneGeometry(360, 420);
  const waterShader = createReflectorWaterShader(shared);
  const waterReflector = new Reflector(waterGeo, {
    clipBias: 0.004,
    textureWidth: 448,
    textureHeight: 448,
    multisample: 0,
    shader: waterShader,
  });
  waterReflector.rotation.x = -Math.PI / 2;
  waterReflector.position.set(105, WATER_LEVEL, 42);
  waterReflector.material.transparent = true;
  waterReflector.material.depthWrite = false;
  waterReflector.name = 'OasisPlanarReflector';
  group.add(waterReflector);

  /* ── 2 & 8. Instanced Cracked Boulders (Trackside + Sunken Caustic Rocks) ── */
  const boulderGeo = createBoulderGeometry(14, 1.0, 2);
  const boulderMatrices = [];
  const contactAOs = [];

  // Trackside canyon boulders kept cleanly outside the driving guardrail so wheels never clip!
  for (let i = 0; i < 140; i++) {
    const fi = Math.floor(rng() * SAMPLES);
    const f = frames[fi];
    const side = rng() > 0.5 ? 1 : -1;
    const scale = 1.4 + rng() * 3.4;
    const dist = 16.0 + scale * 0.9 + rng() * 12.0;
    const bx = f.pos.x + f.right.x * dist * side;
    const bz = f.pos.z + f.right.z * dist * side;
    const q = queryTrack(bx, bz, fi);
    dummy.position.set(bx, q.y - scale * 0.25, bz);
    dummy.rotation.set(rng() * 0.6, rng() * Math.PI * 2, rng() * 0.6);
    dummy.scale.set(scale * (0.9 + rng() * 0.4), scale * (0.65 + rng() * 0.5), scale * (0.85 + rng() * 0.4));
    dummy.updateMatrix();
    boulderMatrices.push(dummy.matrix.clone());
    if (dist < 20.5) {
      contactAOs.push({ x: bx, y: q.y + 0.08, z: bz, s: scale * 2.5 });
    }
  }

  // Sunken boulders submerged right inside both Oasis basins so caustics ripple unmistakably over them!
  const sunkenRanges = [
    [0.072, 0.145],
    [0.525, 0.608],
  ];
  for (const [s0, s1] of sunkenRanges) {
    for (let k = 0; k < 56; k++) {
      const s = THREE.MathUtils.lerp(s0, s1, rng());
      const fi = Math.floor(s * SAMPLES) % SAMPLES;
      const f = frames[fi];
      const lane = (rng() - 0.5) * 28.0;
      const isRoadCenter = Math.abs(lane) < 9.5;
      const sc = isRoadCenter ? 0.55 + rng() * 0.72 : 1.0 + rng() * 1.9;
      const bx = f.pos.x + f.right.x * lane;
      const bz = f.pos.z + f.right.z * lane;
      const by = isRoadCenter ? WATER_LEVEL - 0.36 - rng() * 0.12 : WATER_LEVEL - 0.28 - rng() * 0.18;
      dummy.position.set(bx, by, bz);
      dummy.rotation.set(rng() * 0.4, rng() * Math.PI * 2, rng() * 0.4);
      dummy.scale.set(sc * 1.35, sc * (isRoadCenter ? 0.28 : 0.62), sc * 1.2);
      dummy.updateMatrix();
      boulderMatrices.push(dummy.matrix.clone());
    }
  }

  const boulderInst = new THREE.InstancedMesh(boulderGeo, rockMat, boulderMatrices.length);
  boulderInst.castShadow = true;
  boulderInst.receiveShadow = true;
  boulderMatrices.forEach((m, i) => boulderInst.setMatrixAt(i, m));
  boulderInst.instanceMatrix.needsUpdate = true;
  group.add(boulderInst);

  // Grounded AO decals beneath trackside boulders
  if (contactAOs.length > 0) {
    const aoGeo = new THREE.PlaneGeometry(1, 1);
    aoGeo.rotateX(-Math.PI / 2);
    const aoMat = new THREE.MeshBasicMaterial({
      map: textures.contactAO,
      transparent: true,
      depthWrite: false,
      opacity: 0.72,
    });
    const aoInst = new THREE.InstancedMesh(aoGeo, aoMat, contactAOs.length);
    contactAOs.forEach((a, i) => {
      dummy.position.set(a.x, a.y, a.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(a.s, 1, a.s);
      dummy.updateMatrix();
      aoInst.setMatrixAt(i, dummy.matrix);
    });
    aoInst.instanceMatrix.needsUpdate = true;
    group.add(aoInst);
  }

  /* ── Natural Canyon Rock Arches framing the straightaways ───────────────── */
  const archIndices = [0.22, 0.42, 0.74, 0.89];
  for (const sArch of archIndices) {
    const fi = Math.floor(sArch * SAMPLES) % SAMPLES;
    const f = frames[fi];
    const archGeo = new THREE.TorusGeometry(19.5, 4.2, 8, 22, Math.PI * 1.05);
    const pos = archGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const px = pos.getX(i);
      const py = pos.getY(i);
      const pz = pos.getZ(i);
      const n = Math.sin(px * 0.4 + pz * 0.7) * 0.9 + Math.cos(py * 0.5) * 0.7;
      pos.setXYZ(i, px + n * 0.45, py + n * 0.35, pz + n * 0.55);
    }
    archGeo.computeVertexNormals();
    const arch = new THREE.Mesh(archGeo, rockMat);
    arch.position.set(f.pos.x, f.pos.y - 1.2, f.pos.z);
    arch.rotation.y = Math.atan2(f.right.z, f.right.x) * -1;
    arch.castShadow = true;
    arch.receiveShadow = true;
    group.add(arch);
  }

  /* ── Mad Max Scrap Start/Finish Gantry + Burning Fire Braziers (framed ahead of grid!) ─ */
  const gantryIdx = Math.floor(0.022 * SAMPLES);
  const startF = frames[gantryIdx];
  const gantry = new THREE.Group();
  gantry.position.set(startF.pos.x, startF.pos.y, startF.pos.z);
  gantry.rotation.y = Math.atan2(startF.tangent.x, startF.tangent.z) + Math.PI;

  const steelMat = enhanceStandardMaterial(
    new THREE.MeshStandardMaterial({
      color: 0x5c4333,
      map: textures.chromeRust.map,
      roughnessMap: textures.chromeRust.roughnessMap,
      metalnessMap: textures.chromeRust.metalnessMap,
      roughness: 1.0,
      metalness: 1.0,
    }),
    shared,
    { fresnel: true, fresnelStrength: 0.55, cacheKey: 'gantrySteel' }
  );

  for (const sx of [-12.2, 12.2]) {
    const pillar = new THREE.Mesh(new THREE.BoxGeometry(1.1, 11.5, 1.1), steelMat);
    pillar.position.set(sx, 5.5, 0);
    pillar.castShadow = true;
    pillar.receiveShadow = true;
    gantry.add(pillar);

    const strut = new THREE.Mesh(new THREE.BoxGeometry(0.45, 5.5, 0.45), steelMat);
    strut.position.set(sx * 0.92, 8.8, 0);
    strut.rotation.z = sx > 0 ? 0.55 : -0.55;
    gantry.add(strut);

    // Oil drum fire brazier atop each side marker — triggers warm emissive bloom!
    const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.72, 1.2, 10), steelMat);
    drum.position.set(sx * 0.86, 0.6, 2.2);
    drum.castShadow = true;
    gantry.add(drum);

    const fireMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(2.9, 1.1, 0.18), // Warm glowing HDR flame without blowout
    });
    const fire = new THREE.Mesh(new THREE.ConeGeometry(0.58, 1.65, 8), fireMat);
    fire.position.set(sx * 0.86, 1.85, 2.2);
    gantry.add(fire);
  }

  const beam = new THREE.Mesh(new THREE.BoxGeometry(26.5, 1.1, 1.0), steelMat);
  beam.position.set(0, 10.6, 0);
  beam.castShadow = true;
  gantry.add(beam);

  const bannerTex = createStartBannerTexture();
  const banner = new THREE.Mesh(
    new THREE.PlaneGeometry(23.5, 3.1),
    new THREE.MeshStandardMaterial({
      map: bannerTex,
      roughness: 0.78,
      metalness: 0.08,
      side: THREE.DoubleSide,
    })
  );
  banner.position.set(0, 8.85, 0.55);
  banner.castShadow = true;
  gantry.add(banner);
  group.add(gantry);

  // Subtle painted canyon curve guide markers (rusted scrap drums with warm flare tops)
  const guideMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.6, 1.15, 0.22) });
  const guideDrums = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.42, 0.46, 1.05, 8), steelMat, 48);
  const guideFlares = new THREE.InstancedMesh(new THREE.SphereGeometry(0.24, 6, 6), guideMat, 48);
  guideDrums.castShadow = true;
  for (let i = 0; i < 48; i++) {
    const fi = Math.floor(((i + 0.5) / 48) * SAMPLES) % SAMPLES;
    const f = frames[fi];
    const side = i % 2 === 0 ? 1 : -1;
    const gx = f.pos.x + f.right.x * side * 12.6;
    const gz = f.pos.z + f.right.z * side * 12.6;
    const q = queryTrack(gx, gz, fi);
    dummy.position.set(gx, Math.max(q.y, WATER_LEVEL) + 0.5, gz);
    dummy.rotation.set(0, rng() * Math.PI, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    guideDrums.setMatrixAt(i, dummy.matrix);

    dummy.position.y += 0.68;
    dummy.updateMatrix();
    guideFlares.setMatrixAt(i, dummy.matrix);
  }
  guideDrums.instanceMatrix.needsUpdate = true;
  guideFlares.instanceMatrix.needsUpdate = true;
  group.add(guideDrums);
  group.add(guideFlares);

  /* ── 10b. Volumetric Canyon Sun-Shaft Dust Planes ───────────────────────── */
  const dustShaftMat = createVolumetricDustShaftMaterial(shared);
  const dustShafts = [];
  for (let i = 0; i < 16; i++) {
    const fi = Math.floor((i / 16) * SAMPLES);
    const f = frames[fi];
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(54, 48), dustShaftMat);
    plane.position.set(f.pos.x, f.pos.y + 18, f.pos.z);
    plane.rotation.y = Math.atan2(shared.uSunDir.value.x, shared.uSunDir.value.z) + 0.35;
    plane.rotation.z = -0.32;
    plane.renderOrder = 3;
    group.add(plane);
    dustShafts.push(plane);
  }

  return {
    group,
    frames,
    SAMPLES,
    totalLen,
    queryTrack,
    waterReflector,
    dustShafts,
    startFrame: frames[0],
  };
}
