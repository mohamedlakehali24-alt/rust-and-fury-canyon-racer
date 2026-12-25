import * as THREE from 'three';

/* ── Deterministic Tileable Noise Helpers ────────────────────────────────── */
function hash2(ix, iy, seed = 0) {
  let n = (ix * 374761393 + iy * 668265263 + seed * 1442695041) | 0;
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function smooth(t) {
  return t * t * (3 - 2 * t);
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function clamp(v, lo = 0, hi = 1) {
  return v < lo ? lo : v > hi ? hi : v;
}

function tileNoise(u, v, period, seed = 0) {
  const x = ((u % 1) + 1) % 1 * period;
  const y = ((v % 1) + 1) % 1 * period;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = (x0 + 1) % period;
  const y1 = (y0 + 1) % period;
  const fx = smooth(x - x0);
  const fy = smooth(y - y0);
  const a = hash2(x0, y0, seed);
  const b = hash2(x1, y0, seed);
  const c = hash2(x0, y1, seed);
  const d = hash2(x1, y1, seed);
  return lerp(lerp(a, b, fx), lerp(c, d, fx), fy);
}

function tileFbm(u, v, basePeriod, octaves = 5, seed = 0) {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let p = basePeriod;
  for (let i = 0; i < octaves; i++) {
    sum += tileNoise(u, v, p, seed + i * 31) * amp;
    norm += amp;
    amp *= 0.5;
    p *= 2;
  }
  return sum / norm;
}

// Tileable Voronoi returning { f1, f2, edge } where edge = f2 - f1 (crack proximity)
function tileVoronoi(u, v, cells, seed = 7) {
  const x = ((u % 1) + 1) % 1 * cells;
  const y = ((v % 1) + 1) % 1 * cells;
  const cx = Math.floor(x);
  const cy = Math.floor(y);
  let f1 = 999;
  let f2 = 999;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const gx = (cx + dx + cells) % cells;
      const gy = (cy + dy + cells) % cells;
      const px = cx + dx + 0.12 + 0.76 * hash2(gx, gy, seed);
      const py = cy + dy + 0.12 + 0.76 * hash2(gx, gy, seed + 19);
      const d = Math.hypot(x - px, y - py);
      if (d < f1) {
        f2 = f1;
        f1 = d;
      } else if (d < f2) {
        f2 = d;
      }
    }
  }
  return { f1, f2, edge: f2 - f1 };
}

function makeCanvas(size) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  return canvas;
}

function heightToNormalCanvas(heights, size, strength = 2.4) {
  const canvas = makeCanvas(size);
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const d = img.data;
  const at = (x, y) => heights[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const l = at(x - 1, y);
      const r = at(x + 1, y);
      const t = at(x, y - 1);
      const b = at(x, y + 1);
      const nx = (l - r) * strength;
      const ny = (t - b) * strength;
      const nz = 1.0;
      const inv = 1.0 / Math.hypot(nx, ny, nz);
      const idx = (y * size + x) * 4;
      d[idx] = Math.round((nx * inv * 0.5 + 0.5) * 255);
      d[idx + 1] = Math.round((ny * inv * 0.5 + 0.5) * 255);
      d[idx + 2] = Math.round((nz * inv * 0.5 + 0.5) * 255);
      d[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

function makeTex(canvas, { repeat = 1, srgb = false, wrap = THREE.RepeatWrapping, anisotropy = 8 } = {}) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = wrap;
  tex.wrapT = wrap;
  tex.repeat.set(repeat, repeat);
  tex.anisotropy = anisotropy;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/* ── 1. Procedural Noise Desert Sand (Albedo + Normal + Roughness + AO) ─── */
export function createSandTextures() {
  const size = 512;
  const heights = new Float32Array(size * size);
  const colC = makeCanvas(size);
  const roughC = makeCanvas(size);
  const aoC = makeCanvas(size);
  const colCtx = colC.getContext('2d');
  const roughCtx = roughC.getContext('2d');
  const aoCtx = aoC.getContext('2d');
  const colImg = colCtx.createImageData(size, size);
  const roughImg = roughCtx.createImageData(size, size);
  const aoImg = aoCtx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      // Domain-warped wind ripples + multi-octave desert grit
      const warp = tileFbm(u, v, 4, 4, 11) * 0.16;
      const macro = tileFbm(u, v, 6, 4, 43);
      const ripplePhase = (v * 14.0 + u * 2.0 + warp * 5.0) * Math.PI * 2;
      const ripple = Math.pow(Math.sin(ripplePhase) * 0.5 + 0.5, 0.72);
      const fineRipple = Math.sin((v * 34.0 + warp * 8.0) * Math.PI * 2) * 0.5 + 0.5;
      const grain = tileNoise(u, v, 128, 97);
      const pebble = hash2(x, y, 223) > 0.992 ? 0.35 : 0;

      const h = clamp(ripple * 0.56 + fineRipple * 0.14 + macro * 0.22 + grain * 0.08 + pebble);
      heights[y * size + x] = h;

      // Rich burnt-orange Sahara / Mojave canyon sand palette
      const crest = smooth(ripple);
      const r = clamp((0.68 + crest * 0.22 + macro * 0.10 - (1 - grain) * 0.06 + pebble * 0.08)) * 255;
      const g = clamp((0.35 + crest * 0.17 + macro * 0.07 - (1 - grain) * 0.05 + pebble * 0.02)) * 255;
      const b = clamp((0.15 + crest * 0.08 + macro * 0.04 - (1 - grain) * 0.03)) * 255;

      // Sparkly quartz micro-grains lower roughness slightly on sunlit crests
      const rough = clamp(0.92 - (grain > 0.86 ? 0.28 : 0) - crest * 0.06);
      // Ambient occlusion darkens wind-ripple troughs & micro-pits
      const ao = clamp(0.56 + ripple * 0.30 + macro * 0.14 - (grain < 0.18 ? 0.12 : 0));

      const i = (y * size + x) * 4;
      colImg.data[i] = r;
      colImg.data[i + 1] = g;
      colImg.data[i + 2] = b;
      colImg.data[i + 3] = 255;

      const rv = Math.round(rough * 255);
      roughImg.data[i] = rv;
      roughImg.data[i + 1] = rv;
      roughImg.data[i + 2] = rv;
      roughImg.data[i + 3] = 255;

      const av = Math.round(ao * 255);
      aoImg.data[i] = av;
      aoImg.data[i + 1] = av;
      aoImg.data[i + 2] = av;
      aoImg.data[i + 3] = 255;
    }
  }

  colCtx.putImageData(colImg, 0, 0);
  roughCtx.putImageData(roughImg, 0, 0);
  aoCtx.putImageData(aoImg, 0, 0);
  const normC = heightToNormalCanvas(heights, size, 3.6);

  const aoMap = makeTex(aoC, { repeat: 28, srgb: false });
  aoMap.channel = 0;

  return {
    map: makeTex(colC, { repeat: 28, srgb: true }),
    normalMap: makeTex(normC, { repeat: 28, srgb: false }),
    roughnessMap: makeTex(roughC, { repeat: 28, srgb: false }),
    aoMap,
  };
}

/* ── 2. Cracked Desert Sandstone Boulders & Cliffs (Normal + AO + Albedo) ── */
export function createRockTextures() {
  const size = 512;
  const heights = new Float32Array(size * size);
  const colC = makeCanvas(size);
  const aoC = makeCanvas(size);
  const roughC = makeCanvas(size);
  const colCtx = colC.getContext('2d');
  const aoCtx = aoC.getContext('2d');
  const roughCtx = roughC.getContext('2d');
  const colImg = colCtx.createImageData(size, size);
  const aoImg = aoCtx.createImageData(size, size);
  const roughImg = roughCtx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const warpU = u + (tileFbm(u, v, 5, 3, 21) - 0.5) * 0.08;
      const warpV = v + (tileFbm(u, v, 5, 3, 53) - 0.5) * 0.08;

      // Primary deep fracture cracks + secondary micro-cracks
      const v1 = tileVoronoi(warpU, warpV, 6, 17);
      const v2 = tileVoronoi(warpU, warpV, 16, 41);
      const deepCrack = 1.0 - smooth(clamp(v1.edge / 0.075));
      const fineCrack = 1.0 - smooth(clamp(v2.edge / 0.06));
      const crackMask = clamp(deepCrack * 0.9 + fineCrack * 0.45);

      // Sedimentary strata bands running horizontally across canyon cliffs
      const strata = Math.sin((v * 10.0 + tileFbm(u, v, 4, 3, 81) * 1.4) * Math.PI * 2) * 0.5 + 0.5;
      const micro = tileFbm(u, v, 24, 3, 109);
      const grit = tileNoise(u, v, 64, 151);

      const h = clamp(0.68 + strata * 0.16 + micro * 0.14 + grit * 0.06 - deepCrack * 0.65 - fineCrack * 0.28);
      heights[y * size + x] = h;

      // Red-orange canyon sandstone shifting between dusty terracotta and deep iron-umber cracks
      const warmBand = strata * 0.55 + tileFbm(u, v, 3, 2, 65) * 0.45;
      let r = 0.48 + warmBand * 0.25 + micro * 0.09;
      let g = 0.22 + warmBand * 0.14 + micro * 0.05;
      let b = 0.11 + warmBand * 0.07 + micro * 0.03;

      // Darken inside rock fractures + dust settle at edges
      const crackDark = 1.0 - crackMask * 0.72;
      r *= crackDark;
      g *= crackDark;
      b *= crackDark;

      const ao = clamp(1.0 - deepCrack * 0.78 - fineCrack * 0.34 - (1.0 - strata) * 0.14);
      const rough = clamp(0.76 + crackMask * 0.22 + (1.0 - grit) * 0.08);

      const i = (y * size + x) * 4;
      colImg.data[i] = Math.round(clamp(r) * 255);
      colImg.data[i + 1] = Math.round(clamp(g) * 255);
      colImg.data[i + 2] = Math.round(clamp(b) * 255);
      colImg.data[i + 3] = 255;

      const av = Math.round(ao * 255);
      aoImg.data[i] = av;
      aoImg.data[i + 1] = av;
      aoImg.data[i + 2] = av;
      aoImg.data[i + 3] = 255;

      const rv = Math.round(rough * 255);
      roughImg.data[i] = rv;
      roughImg.data[i + 1] = rv;
      roughImg.data[i + 2] = rv;
      roughImg.data[i + 3] = 255;
    }
  }

  colCtx.putImageData(colImg, 0, 0);
  aoCtx.putImageData(aoImg, 0, 0);
  roughCtx.putImageData(roughImg, 0, 0);
  const normC = heightToNormalCanvas(heights, size, 6.2);

  const aoMap = makeTex(aoC, { repeat: 2, srgb: false });
  aoMap.channel = 0;

  return {
    map: makeTex(colC, { repeat: 2, srgb: true }),
    normalMap: makeTex(normC, { repeat: 2, srgb: false }),
    roughnessMap: makeTex(roughC, { repeat: 2, srgb: false }),
    aoMap,
  };
}

/* ── 3 & 4. Rusty Teal Paint vs Bare Chrome Roughness/Metalness/AO Maps ─── */
export function createRustyPaintTextures(baseColorHex = 0x206d70, accentRust = 0x8a3719, seed = 31) {
  const size = 512;
  const colC = makeCanvas(size);
  const roughC = makeCanvas(size);
  const metalC = makeCanvas(size);
  const aoC = makeCanvas(size);
  const heights = new Float32Array(size * size);

  const colCtx = colC.getContext('2d');
  const roughCtx = roughC.getContext('2d');
  const metalCtx = metalC.getContext('2d');
  const aoCtx = aoC.getContext('2d');

  const colImg = colCtx.createImageData(size, size);
  const roughImg = roughCtx.createImageData(size, size);
  const metalImg = metalCtx.createImageData(size, size);
  const aoImg = aoCtx.createImageData(size, size);

  const baseCol = new THREE.Color(baseColorHex);
  const rustCol = new THREE.Color(accentRust);
  const darkRust = new THREE.Color(0x3a180d);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      // Panel seam grid (4x2 sheet metal panels with rivets)
      const pu = (u * 2) % 1;
      const pv = (v * 2) % 1;
      const edgeDist = Math.min(pu, 1 - pu, pv, 1 - pv);
      const seam = 1.0 - smooth(clamp(edgeDist / 0.018));

      // Rivet dots near seams
      const nearEdge = edgeDist > 0.032 && edgeDist < 0.068;
      let rivet = 0;
      if (nearEdge) {
        const rx = ((pu * 14) % 1) - 0.5;
        const ry = ((pv * 14) % 1) - 0.5;
        const rd = Math.hypot(rx, ry);
        if (rd < 0.22) rivet = 1.0 - rd / 0.22;
      }

      const wearNoise = tileFbm(u, v, 6, 5, seed);
      const streak = tileFbm(u, v * 0.35, 10, 3, seed + 17);
      const fine = tileNoise(u, v, 64, seed + 41);

      // Rust concentrates along panel seams, edges, and random oxidation patches
      const rustMask = smooth(clamp((wearNoise * 0.72 + streak * 0.25 + seam * 0.58 - 0.43) / 0.22));
      // Exposed brushed bare chrome/steel where paint chipped clean away
      const chromeChip = smooth(clamp((tileFbm(u, v, 10, 4, seed + 93) - 0.63 + seam * 0.24) / 0.10)) * (1.0 - rustMask * 0.55);

      let r = baseCol.r * (0.86 + fine * 0.24);
      let g = baseCol.g * (0.86 + fine * 0.24);
      let b = baseCol.b * (0.86 + fine * 0.24);

      // Blend rust
      const rustShade = tileFbm(u, v, 18, 3, seed + 7);
      const rr = lerp(darkRust.r, rustCol.r, rustShade);
      const rg = lerp(darkRust.g, rustCol.g, rustShade);
      const rb = lerp(darkRust.b, rustCol.b, rustShade);
      r = lerp(r, rr, rustMask);
      g = lerp(g, rg, rustMask);
      b = lerp(b, rb, rustMask);

      // Exposed bare steel/chrome scrapes + rivets
      const bare = clamp(chromeChip * 0.92 + rivet * 0.85);
      r = lerp(r, 0.82, bare);
      g = lerp(g, 0.81, bare);
      b = lerp(b, 0.78, bare);

      // Dust accumulation near seams
      const seamAO = 1.0 - seam * 0.72;
      r *= seamAO;
      g *= seamAO;
      b *= seamAO;

      // CRITICAL roughness & metalness contrast separating chrome shine from matte rust!
      let rough = lerp(0.42 + fine * 0.12, 0.90 + fine * 0.08, rustMask);
      rough = lerp(rough, 0.10, bare); // Mirror chrome glints on bare scrapes & rivets!

      let metal = lerp(0.38, 0.08, rustMask);
      metal = lerp(metal, 0.98, bare);

      const ao = clamp(1.0 - seam * 0.82 - rustMask * 0.22 + rivet * 0.08);
      heights[y * size + x] = clamp(0.55 - seam * 0.45 - rustMask * 0.15 + rivet * 0.35 + fine * 0.05);

      const i = (y * size + x) * 4;
      colImg.data[i] = Math.round(clamp(r) * 255);
      colImg.data[i + 1] = Math.round(clamp(g) * 255);
      colImg.data[i + 2] = Math.round(clamp(b) * 255);
      colImg.data[i + 3] = 255;

      const rv = Math.round(clamp(rough) * 255);
      roughImg.data[i] = rv;
      roughImg.data[i + 1] = rv;
      roughImg.data[i + 2] = rv;
      roughImg.data[i + 3] = 255;

      const mv = Math.round(clamp(metal) * 255);
      metalImg.data[i] = mv;
      metalImg.data[i + 1] = mv;
      metalImg.data[i + 2] = mv;
      metalImg.data[i + 3] = 255;

      const av = Math.round(ao * 255);
      aoImg.data[i] = av;
      aoImg.data[i + 1] = av;
      aoImg.data[i + 2] = av;
      aoImg.data[i + 3] = 255;
    }
  }

  colCtx.putImageData(colImg, 0, 0);
  roughCtx.putImageData(roughImg, 0, 0);
  metalCtx.putImageData(metalImg, 0, 0);
  aoCtx.putImageData(aoImg, 0, 0);
  const normC = heightToNormalCanvas(heights, size, 4.0);

  const aoMap = makeTex(aoC, { repeat: 1, srgb: false });
  aoMap.channel = 0;

  return {
    map: makeTex(colC, { repeat: 1, srgb: true }),
    roughnessMap: makeTex(roughC, { repeat: 1, srgb: false }),
    metalnessMap: makeTex(metalC, { repeat: 1, srgb: false }),
    normalMap: makeTex(normC, { repeat: 1, srgb: false }),
    aoMap,
  };
}

/* ── Chrome vs Pitted Rust Metal Texture (Roll Cage, Blower, Pipes, Spikes) ─ */
export function createChromeRustTextures() {
  const size = 256;
  const roughC = makeCanvas(size);
  const metalC = makeCanvas(size);
  const colC = makeCanvas(size);
  const rCtx = roughC.getContext('2d');
  const mCtx = metalC.getContext('2d');
  const cCtx = colC.getContext('2d');
  const rImg = rCtx.createImageData(size, size);
  const mImg = mCtx.createImageData(size, size);
  const cImg = cCtx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const n = tileFbm(u, v, 8, 4, 211);
      const streak = tileNoise(u, v * 0.25, 32, 307);
      const rustSpot = smooth(clamp((n - 0.59) / 0.14));

      const r = lerp(0.92, 0.44, rustSpot);
      const g = lerp(0.90, 0.18, rustSpot);
      const b = lerp(0.86, 0.08, rustSpot);
      const rough = lerp(0.08 + streak * 0.09, 0.88, rustSpot);
      const metal = lerp(1.0, 0.14, rustSpot);

      const i = (y * size + x) * 4;
      cImg.data[i] = Math.round(r * 255);
      cImg.data[i + 1] = Math.round(g * 255);
      cImg.data[i + 2] = Math.round(b * 255);
      cImg.data[i + 3] = 255;

      const rv = Math.round(clamp(rough) * 255);
      rImg.data[i] = rv;
      rImg.data[i + 1] = rv;
      rImg.data[i + 2] = rv;
      rImg.data[i + 3] = 255;

      const mv = Math.round(clamp(metal) * 255);
      mImg.data[i] = mv;
      mImg.data[i + 1] = mv;
      mImg.data[i + 2] = mv;
      mImg.data[i + 3] = 255;
    }
  }
  cCtx.putImageData(cImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);
  mCtx.putImageData(mImg, 0, 0);

  return {
    map: makeTex(colC, { repeat: 2, srgb: true }),
    roughnessMap: makeTex(roughC, { repeat: 2, srgb: false }),
    metalnessMap: makeTex(metalC, { repeat: 2, srgb: false }),
  };
}

/* ── Knobby Off-Road Tire Tread ─────────────────────────────────────────── */
export function createTireTextures() {
  const size = 256;
  const colC = makeCanvas(size);
  const aoC = makeCanvas(size);
  const heights = new Float32Array(size * size);
  const cCtx = colC.getContext('2d');
  const aCtx = aoC.getContext('2d');
  const cImg = cCtx.createImageData(size, size);
  const aImg = aCtx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const chevron = Math.abs(u - 0.5) * 0.45;
      const lug = Math.sin(((v + chevron) * 14) * Math.PI * 2);
      const centerGroove = Math.abs(u - 0.5) < 0.055 ? 0 : 1;
      const sideGroove = Math.abs(Math.abs(u - 0.5) - 0.27) < 0.03 ? 0 : 1;
      const tread = (lug > -0.15 ? 1 : 0) * centerGroove * sideGroove;
      const dust = tileFbm(u, v, 10, 3, 55);

      heights[y * size + x] = tread * 0.85 + dust * 0.1;
      // Sand dust cakes into deep tire grooves
      const r = lerp(0.32 + dust * 0.24, 0.09 + dust * 0.06, tread);
      const g = lerp(0.18 + dust * 0.12, 0.08 + dust * 0.05, tread);
      const b = lerp(0.10 + dust * 0.05, 0.07 + dust * 0.04, tread);
      const ao = lerp(0.35, 1.0, tread);

      const i = (y * size + x) * 4;
      cImg.data[i] = Math.round(r * 255);
      cImg.data[i + 1] = Math.round(g * 255);
      cImg.data[i + 2] = Math.round(b * 255);
      cImg.data[i + 3] = 255;

      const av = Math.round(ao * 255);
      aImg.data[i] = av;
      aImg.data[i + 1] = av;
      aImg.data[i + 2] = av;
      aImg.data[i + 3] = 255;
    }
  }
  cCtx.putImageData(cImg, 0, 0);
  aCtx.putImageData(aImg, 0, 0);
  const normC = heightToNormalCanvas(heights, size, 5.0);
  const aoMap = makeTex(aoC, { repeat: 2, srgb: false });
  aoMap.channel = 0;

  return {
    map: makeTex(colC, { repeat: 2, srgb: true }),
    normalMap: makeTex(normC, { repeat: 2, srgb: false }),
    aoMap,
  };
}

/* ── Tattered Red Flag (RGB weave + Alpha ragged holes + Thickness for SSS) ─ */
export function createFlagTexture() {
  const w = 256;
  const h = 128;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(w, h);

  for (let y = 0; y < h; y++) {
    const v = y / (h - 1);
    for (let x = 0; x < w; x++) {
      const u = x / (w - 1);
      // Woven canvas threads
      const weave = (Math.sin(x * 1.9) * Math.sin(y * 1.9) * 0.5 + 0.5) * 0.12;
      const dirt = tileFbm(u, v, 6, 4, 71);
      const edgeNoise = tileFbm(u * 2.0, v * 3.0, 6, 3, 19);

      // Jagged swallow-tail & frayed holes toward trailing edge (u -> 1)
      const tailCut = 1.0 - (0.04 + Math.pow(Math.abs(v - 0.5) * 1.8, 1.4) * 0.12 + edgeNoise * 0.24);
      const vTatter = Math.sin(u * 28.0 + edgeNoise * 6.0) * 0.08 * u;
      let alpha = 1.0;
      if (u > tailCut) alpha = 0.0;
      if (v < 0.04 + vTatter && u > 0.25) alpha = 0.0;
      if (v > 0.96 - vTatter && u > 0.22) alpha = 0.0;
      // Torn slits & bullet holes
      const slit1 = Math.hypot((u - 0.62) * 1.2, (v - 0.32) * 2.6);
      const slit2 = Math.hypot((u - 0.78) * 1.6, (v - 0.68) * 2.8);
      if (slit1 < 0.10 + edgeNoise * 0.05 || slit2 < 0.09 + edgeNoise * 0.05) alpha = 0.0;

      // Sun-bleached crimson red fabric with dusty charcoal trim near mast
      const mastGrime = smooth(clamp((0.18 - u) / 0.18));
      const stripe = Math.abs(v - 0.5) < 0.09 && u < 0.55 ? 0.18 : 0.0;
      const r = clamp(0.84 - dirt * 0.18 - mastGrime * 0.38 + weave + stripe * 0.5);
      const g = clamp(0.11 + dirt * 0.06 - mastGrime * 0.06 + weave * 0.4 + stripe * 0.35);
      const b = clamp(0.06 + dirt * 0.03 - mastGrime * 0.03 + weave * 0.2);

      const i = (y * w + x) * 4;
      img.data[i] = Math.round(r * 255);
      img.data[i + 1] = Math.round(g * 255);
      img.data[i + 2] = Math.round(b * 255);
      img.data[i + 3] = Math.round(alpha * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/* ── Soft Contact-Shadow AO Decal (grounds every car & boulder) ─────────── */
export function createContactAOTexture() {
  const size = 128;
  const c = makeCanvas(size);
  const ctx = c.getContext('2d');
  const grad = ctx.createRadialGradient(size / 2, size / 2, size * 0.08, size / 2, size / 2, size * 0.49);
  grad.addColorStop(0.0, 'rgba(18, 9, 4, 0.88)');
  grad.addColorStop(0.45, 'rgba(26, 12, 5, 0.62)');
  grad.addColorStop(0.75, 'rgba(34, 16, 7, 0.22)');
  grad.addColorStop(1.0, 'rgba(34, 16, 7, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/* ── Dust Puff / Water Spray Particle Texture ───────────────────────────── */
export function createSoftParticleTexture() {
  const size = 128;
  const c = makeCanvas(size);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x / size - 0.5) * 2;
      const dy = (y / size - 0.5) * 2;
      const r = Math.hypot(dx, dy);
      const n = tileFbm(x / size, y / size, 5, 3, 17);
      const a = clamp(1.0 - smooth(clamp((r - 0.08) / 0.88))) * (0.55 + n * 0.45);
      const i = (y * size + x) * 4;
      img.data[i] = 255;
      img.data[i + 1] = 255;
      img.data[i + 2] = 255;
      img.data[i + 3] = Math.round(clamp(a) * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/* ── Checkered Scrap Start/Finish Banner Texture ────────────────────────── */
export function createStartBannerTexture() {
  const w = 512;
  const h = 96;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#1f1610';
  ctx.fillRect(0, 0, w, h);
  const sq = 24;
  for (let y = 0; y < h; y += sq) {
    for (let x = 0; x < w; x += sq) {
      if (((x / sq) + (y / sq)) % 2 === 0) {
        ctx.fillStyle = '#e8d0ab';
        ctx.fillRect(x, y, sq, sq);
      }
    }
  }
  // Grime & rust streak weathering
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, 'rgba(92,38,16,0.52)');
  grad.addColorStop(0.5, 'rgba(20,12,8,0.12)');
  grad.addColorStop(1, 'rgba(130,52,20,0.62)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);
  // Center stencil band
  ctx.fillStyle = 'rgba(20,12,8,0.86)';
  ctx.fillRect(w * 0.22, h * 0.18, w * 0.56, h * 0.64);
  ctx.fillStyle = '#ffab4a';
  ctx.font = 'bold 38px Impact, Arial Narrow, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('START  /  FINISH', w / 2, h / 2 + 2);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}
