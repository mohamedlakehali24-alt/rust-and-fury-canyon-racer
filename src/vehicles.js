import * as THREE from 'three';
import {
  enhanceStandardMaterial,
  createFlagSSSMaterial,
  createExhaustFlameMaterial,
} from './shaders.js';

function createTubeSegment(a, b, radius, material) {
  const va = new THREE.Vector3(...a);
  const vb = new THREE.Vector3(...b);
  const dir = new THREE.Vector3().subVectors(vb, va);
  const len = dir.length();
  const geo = new THREE.CylinderGeometry(radius, radius, len, 8);
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.copy(va).add(vb).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

export function buildVehicle({
  isPlayer = false,
  paintTextures,
  chromeTextures,
  tireTextures,
  flagTexture,
  contactAOTexture,
  shared,
  cacheTag = 'player',
}) {
  const root = new THREE.Group();
  const body = new THREE.Group(); // tilts with pitch/roll/suspension bounce
  root.add(body);

  // Technique #3 (roughness map separating chrome shine from matte rust)
  // Technique #4 (AO map darkening panel seams & crevices)
  // Technique #9 (Fresnel rim light tracing edges of car body!)
  const bodyMat = enhanceStandardMaterial(
    new THREE.MeshStandardMaterial({
      map: paintTextures.map,
      roughnessMap: paintTextures.roughnessMap,
      metalnessMap: paintTextures.metalnessMap,
      normalMap: paintTextures.normalMap,
      normalScale: new THREE.Vector2(1.15, 1.15),
      aoMap: paintTextures.aoMap,
      aoMapIntensity: 1.0,
      roughness: 1.0,
      metalness: 1.0,
    }),
    shared,
    {
      fresnel: true,
      fresnelColor: new THREE.Color(1.0, 0.72, 0.36),
      fresnelPower: 2.8,
      fresnelStrength: isPlayer ? 0.92 : 0.72,
      fogMul: 0.75,
      cacheKey: `body_${cacheTag}`,
    }
  );

  // Pure high-contrast chrome & pitted rust material for roll cage, blower, exhaust, spikes
  const chromeMat = enhanceStandardMaterial(
    new THREE.MeshStandardMaterial({
      map: chromeTextures.map,
      roughnessMap: chromeTextures.roughnessMap,
      metalnessMap: chromeTextures.metalnessMap,
      roughness: 1.0,
      metalness: 1.0,
    }),
    shared,
    {
      fresnel: true,
      fresnelColor: new THREE.Color(1.25, 0.88, 0.52),
      fresnelPower: 2.3,
      fresnelStrength: 1.25, // Crisp glowing rim tracing every steel spike!
      fogMul: 0.75,
      cacheKey: `chrome_${cacheTag}`,
    }
  );

  // Deep crevice dark underbody / frame metal (strong ambient occlusion look)
  const underMat = new THREE.MeshStandardMaterial({
    color: 0x16110e,
    roughness: 0.92,
    metalness: 0.32,
  });

  // ── Grounded Contact-Shadow AO Decal (sits flush beneath tires & chassis) ──
  const contactAO = new THREE.Mesh(
    new THREE.PlaneGeometry(3.8, 5.8),
    new THREE.MeshBasicMaterial({
      map: contactAOTexture,
      transparent: true,
      depthWrite: false,
      opacity: 0.84,
    })
  );
  contactAO.rotation.x = -Math.PI / 2;
  contactAO.position.y = 0.04;
  root.add(contactAO);

  // ── Armored Dune Buggy Chassis Tub ────────────────────────────────────────
  const floorPan = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.24, 3.85), underMat);
  floorPan.position.set(0, 0.58, 0.05);
  floorPan.castShadow = true;
  floorPan.receiveShadow = true;
  body.add(floorPan);

  // Main rusted teal armored hull
  const mainHull = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.56, 2.55), bodyMat);
  mainHull.position.set(0, 0.86, 0.22);
  mainHull.castShadow = true;
  mainHull.receiveShadow = true;
  body.add(mainHull);

  // Sloped front hood (nose tapers toward -Z)
  const hood = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.36, 1.55), bodyMat);
  hood.position.set(0, 0.96, -1.32);
  hood.rotation.x = 0.14;
  hood.castShadow = true;
  hood.receiveShadow = true;
  body.add(hood);

  // Side armored skirts / flared wheel-arch armor plates
  for (const sx of [-1, 1]) {
    const skirt = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.42, 2.15), bodyMat);
    skirt.position.set(sx * 0.96, 0.82, 0.18);
    skirt.rotation.z = sx * -0.18;
    skirt.castShadow = true;
    skirt.receiveShadow = true;
    body.add(skirt);

    // Rear angled fender shields
    const rearFender = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.12, 1.15), bodyMat);
    rearFender.position.set(sx * 1.12, 1.18, 1.35);
    rearFender.rotation.z = sx * -0.22;
    rearFender.castShadow = true;
    body.add(rearFender);

    // Front mud-guard eyebrow
    const frontFender = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.1, 0.92), bodyMat);
    frontFender.position.set(sx * 1.06, 1.12, -1.35);
    frontFender.rotation.z = sx * -0.24;
    frontFender.castShadow = true;
    body.add(frontFender);

    // Dark recessed interior cockpit shadow gap
    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.56, 0.46), underMat);
    seat.position.set(sx * 0.36, 1.24, 0.12);
    body.add(seat);
  }

  // Rear deck housing (slopes back between exposed dual fuel tanks)
  const rearDeck = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.34, 1.15), bodyMat);
  rearDeck.position.set(0, 1.2, 1.28);
  rearDeck.rotation.x = -0.16;
  rearDeck.castShadow = true;
  rearDeck.receiveShadow = true;
  body.add(rearDeck);

  // Twin chrome/rust nitro gas cylinders mounted across the rear deck (high specular glint!)
  for (const sx of [-0.46, 0.46]) {
    const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.88, 12), chromeMat);
    tank.rotation.x = Math.PI / 2 - 0.18;
    tank.position.set(sx, 1.42, 1.36);
    tank.castShadow = true;
    body.add(tank);
  }

  // ── Exposed Supercharged V8 Engine & Gleaming Chrome Blower ───────────────
  const engineBlock = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.46, 0.92), underMat);
  engineBlock.position.set(0, 1.18, -1.16);
  engineBlock.castShadow = true;
  body.add(engineBlock);

  const blower = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.34, 0.66), chromeMat);
  blower.position.set(0, 1.46, -1.14);
  blower.castShadow = true;
  body.add(blower);

  // Triple butterfly intake scoop atop blower
  for (const ix of [-0.13, 0, 0.13]) {
    const intake = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.18, 8), chromeMat);
    intake.rotation.x = Math.PI / 2;
    intake.position.set(ix, 1.63, -1.42);
    body.add(intake);
  }

  // ── Tubular Chrome/Rust Roll Cage ─────────────────────────────────────────
  const cageBars = [
    [[-0.78, 1.1, -0.52], [-0.62, 1.78, -0.18]],
    [[0.78, 1.1, -0.52], [0.62, 1.78, -0.18]],
    [[-0.62, 1.78, -0.18], [-0.62, 1.74, 0.82]],
    [[0.62, 1.78, -0.18], [0.62, 1.74, 0.82]],
    [[-0.62, 1.78, -0.18], [0.62, 1.78, -0.18]],
    [[-0.62, 1.74, 0.82], [0.62, 1.74, 0.82]],
    [[-0.62, 1.74, 0.82], [-0.82, 1.12, 1.56]],
    [[0.62, 1.74, 0.82], [0.82, 1.12, 1.56]],
    [[-0.62, 1.78, -0.18], [0.62, 1.74, 0.82]], // roof X brace
    [[0.62, 1.78, -0.18], [-0.62, 1.74, 0.82]],
  ];
  for (const [a, b] of cageBars) {
    body.add(createTubeSegment(a, b, 0.052, chromeMat));
  }

  // Front armored windshield bars
  for (const x of [-0.28, 0, 0.28]) {
    body.add(createTubeSegment([x, 1.12, -0.5], [x * 0.82, 1.78, -0.18], 0.025, chromeMat));
  }

  // ── Menacing Spiked Ramming Bumper & Roof Spikes (Fresnel Rim Light!) ─────
  const bumper = new THREE.Mesh(new THREE.BoxGeometry(2.26, 0.26, 0.34), chromeMat);
  bumper.position.set(0, 0.72, -2.14);
  bumper.castShadow = true;
  body.add(bumper);

  const spikeGeo = new THREE.ConeGeometry(0.065, 0.56, 6);
  // Front ram spikes pointing forward (-Z)
  for (let i = -3; i <= 3; i++) {
    const sp = new THREE.Mesh(spikeGeo, chromeMat);
    sp.rotation.x = -Math.PI / 2;
    sp.position.set(i * 0.32, 0.74, -2.52);
    sp.castShadow = true;
    body.add(sp);
  }
  // Roof cage & rear fender intimidation spikes (catch blazing Fresnel rim right in chase cam!)
  for (const sx of [-0.62, -0.22, 0.22, 0.62]) {
    const sp = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.44, 6), chromeMat);
    sp.position.set(sx, 1.98, 0.82);
    sp.rotation.x = -0.35;
    sp.castShadow = true;
    body.add(sp);
  }
  for (const sx of [-1, 1]) {
    for (let k = 0; k < 3; k++) {
      const sp = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.46, 6), chromeMat);
      sp.position.set(sx * 1.12, 1.22, 0.92 + k * 0.42);
      sp.rotation.z = sx * -0.95;
      sp.rotation.x = 0.25;
      sp.castShadow = true;
      body.add(sp);
    }
  }

  // ── Twin Rear Exhaust Pipes + Glowing Headers + HDR Bloom Flame Cones ────
  const flameMat = createExhaustFlameMaterial();
  const flames = [];
  const headerGlowMat = new THREE.MeshStandardMaterial({
    color: 0x3b2218,
    emissive: new THREE.Color(2.4, 0.52, 0.08),
    emissiveIntensity: 0.45,
    roughness: 0.45,
    metalness: 0.8,
  });

  for (const sx of [-0.68, 0.68]) {
    // Swept rear exhaust pipe
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 1.05, 10), chromeMat);
    pipe.rotation.x = Math.PI / 2 - 0.18;
    pipe.position.set(sx, 1.14, 1.88);
    pipe.castShadow = true;
    body.add(pipe);

    // Hot glowing exhaust ring tip
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.025, 6, 12), headerGlowMat);
    ring.position.set(sx, 1.24, 2.38);
    body.add(ring);

    // Volumetric crossed-plane HDR flame jet (base at pipe tip, pointing backward +Z!)
    const flameGroup = new THREE.Group();
    flameGroup.position.set(sx, 1.24, 2.40);
    const fGeo = new THREE.ConeGeometry(0.16, 1.65, 10, 4, true);
    fGeo.rotateX(Math.PI / 2); // Tip points +Z
    fGeo.translate(0, 0, 0.82);
    // Flip vUv.y so 1 = pipe exit, 0 = trailing tip
    const uvAttr = fGeo.attributes.uv;
    for (let u = 0; u < uvAttr.count; u++) {
      uvAttr.setY(u, 1.0 - uvAttr.getY(u));
    }
    const fMesh = new THREE.Mesh(fGeo, flameMat);
    flameGroup.add(fMesh);
    body.add(flameGroup);
    flames.push(flameGroup);
  }

  // ── Headlights & Brake/Tail Lights (HDR Emissive for Bloom!) ──────────────
  const headMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(4.5, 3.6, 2.1) });
  const tailMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 0.25, 0.08) });
  for (const sx of [-0.62, 0.62]) {
    const hl = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.1, 10), headMat);
    hl.rotation.x = Math.PI / 2;
    hl.position.set(sx, 0.96, -2.08);
    body.add(hl);

    const tl = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.11, 0.08), tailMat);
    tl.position.set(sx, 1.04, 1.92);
    body.add(tl);
  }

  // Roof halogen light bar
  for (const lx of [-0.36, -0.12, 0.12, 0.36]) {
    const rl = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.09, 0.1), headMat);
    rl.position.set(lx, 1.84, -0.22);
    body.add(rl);
  }

  // ── Oversized Knobby Off-Road Suspension Wheels ───────────────────────────
  const wheelMat = new THREE.MeshStandardMaterial({
    map: tireTextures.map,
    normalMap: tireTextures.normalMap,
    normalScale: new THREE.Vector2(1.4, 1.4),
    aoMap: tireTextures.aoMap,
    aoMapIntensity: 1.0,
    roughness: 0.92,
    metalness: 0.06,
  });

  const wheelMounts = [
    { name: 'FL', x: -1.16, y: 0.56, z: -1.36, r: 0.56, w: 0.46, front: true },
    { name: 'FR', x: 1.16, y: 0.56, z: -1.36, r: 0.56, w: 0.46, front: true },
    { name: 'RL', x: -1.24, y: 0.66, z: 1.36, r: 0.66, w: 0.58, front: false },
    { name: 'RR', x: 1.24, y: 0.66, z: 1.36, r: 0.66, w: 0.58, front: false },
  ];

  const wheels = [];
  for (const wm of wheelMounts) {
    // Suspension wishbone arm linking chassis to wheel hub
    body.add(createTubeSegment([wm.x * 0.52, 0.62, wm.z], [wm.x * 0.92, wm.y, wm.z], 0.045, chromeMat));
    // Coil spring shock strut
    body.add(createTubeSegment([wm.x * 0.62, 1.08, wm.z], [wm.x * 0.92, wm.y + 0.08, wm.z], 0.055, chromeMat));

    const pivot = new THREE.Group();
    pivot.position.set(wm.x, wm.y, wm.z);
    const spin = new THREE.Group();
    pivot.add(spin);

    const tireGeo = new THREE.CylinderGeometry(wm.r, wm.r, wm.w, 20);
    tireGeo.rotateZ(Math.PI / 2);
    const tire = new THREE.Mesh(tireGeo, wheelMat);
    tire.castShadow = true;
    tire.receiveShadow = true;
    spin.add(tire);

    // Chrome deep-dish rim with lug spikes
    const rimGeo = new THREE.CylinderGeometry(wm.r * 0.56, wm.r * 0.56, wm.w + 0.03, 12);
    rimGeo.rotateZ(Math.PI / 2);
    const rim = new THREE.Mesh(rimGeo, chromeMat);
    spin.add(rim);

    const hub = new THREE.Mesh(
      new THREE.ConeGeometry(0.11, 0.24, 6),
      chromeMat
    );
    hub.rotation.z = wm.x > 0 ? -Math.PI / 2 : Math.PI / 2;
    hub.position.x = wm.x > 0 ? wm.w * 0.56 : -wm.w * 0.56;
    spin.add(hub);

    root.add(pivot);
    wheels.push({ pivot, spin, front: wm.front, r: wm.r, baseY: wm.y });
  }

  // ── 6. Tattered Red Flag on Whip Antenna (Backlit Subsurface Scattering!) ─
  let flagMat = null;
  let flagMesh = null;
  if (isPlayer) {
    const mastBase = [0.68, 1.24, 1.66];
    const mastTop = [0.76, 3.22, 1.88];
    body.add(createTubeSegment(mastBase, mastTop, 0.032, chromeMat));

    // Flag geometry anchored cleanly at u=0 along mast, trailing back along +Z!
    const flagW = 1.65;
    const flagH = 0.88;
    const flagGeo = new THREE.PlaneGeometry(flagW, flagH, 20, 10);
    // Move left edge (x = -flagW/2) to origin (0), then rotate so +X extends along +Z behind buggy
    flagGeo.translate(flagW / 2, 0, 0);
    flagGeo.rotateY(-Math.PI / 2);

    flagMat = createFlagSSSMaterial(flagTexture, shared);
    flagMesh = new THREE.Mesh(flagGeo, flagMat);
    flagMesh.position.set(0.76, 2.78, 1.88);
    flagMesh.rotation.y = 0.16; // Slight side angle catches sun glow dramatically in chase cam!
    flagMesh.castShadow = true;
    body.add(flagMesh);
  }

  // Add subtle point glow under rear exhausts (player only for crisp 60fps performance)
  let nitroLight = null;
  if (isPlayer) {
    nitroLight = new THREE.PointLight(0xff7a2e, 0.45, 6.0, 2.0);
    nitroLight.position.set(0, 1.25, 2.85);
    body.add(nitroLight);
  }

  return {
    root,
    body,
    wheels,
    flames,
    flameMat,
    flagMat,
    headerGlowMat,
    tailMat,
    nitroLight,
    contactAO,
  };
}
