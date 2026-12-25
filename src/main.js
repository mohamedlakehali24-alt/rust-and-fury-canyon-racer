import './style.css';
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

import {
  createSandTextures,
  createRockTextures,
  createRustyPaintTextures,
  createChromeRustTextures,
  createTireTextures,
  createFlagTexture,
  createContactAOTexture,
  createSoftParticleTexture,
} from './textures.js';
import { createSharedShaderUniforms, createSkyDomeMaterial } from './shaders.js';
import { buildCanyonTrack, WATER_LEVEL } from './track.js';
import { buildVehicle } from './vehicles.js';
import { createAudioEngine } from './audio.js';

/* ── Race Configuration ──────────────────────────────────────────────────── */
const TOTAL_LAPS = 2;
const MAX_SPEED = 56;          // m/s (~202 km/h displayed)
const NITRO_BOOST_SPEED = 74;  // m/s (~266 km/h nitro!)
const SPEED_TO_KMH = 3.6;

/* ── DOM Elements ────────────────────────────────────────────────────────── */
const canvas = document.getElementById('game-canvas');
const screenFx = document.getElementById('screen-fx');
const hudPosNum = document.getElementById('hud-pos-num');
const hudPosSuf = document.getElementById('hud-pos-suf');
const hudLap = document.getElementById('hud-lap');
const hudProgress = document.getElementById('track-progress-bar');
const hudTimer = document.getElementById('hud-timer');
const hudSpeed = document.getElementById('hud-speed');
const hudGear = document.getElementById('hud-gear');
const hudNitroFill = document.getElementById('hud-nitro-fill');
const hudNitroPct = document.getElementById('hud-nitro-pct');
const speedoArc = document.getElementById('speedo-arc');
const speedoNeedle = document.getElementById('speedo-needle');
const speedoTicks = document.getElementById('speedo-ticks');
const statusBanner = document.getElementById('status-banner');
const countdownOverlay = document.getElementById('countdown-overlay');
const countdownText = document.getElementById('countdown-text');
const startOverlay = document.getElementById('start-overlay');
const finishOverlay = document.getElementById('finish-overlay');
const finishPlace = document.getElementById('finish-place');
const finishTime = document.getElementById('finish-time');
const finishTopSpeed = document.getElementById('finish-top-speed');
const btnStart = document.getElementById('btn-start');
const btnRestart = document.getElementById('btn-restart');

// Populate SVG speedometer tick marks once
(function buildSpeedoTicks() {
  const ns = 'http://www.w3.org/2000/svg';
  const count = 14;
  for (let i = 0; i <= count; i++) {
    const t = i / count;
    const deg = -128 + t * 256;
    const rad = ((deg - 90) * Math.PI) / 180;
    const isMajor = i % 2 === 0;
    const rIn = isMajor ? 72 : 78;
    const rOut = 84;
    const line = document.createElementNS(ns, 'line');
    line.setAttribute('x1', (110 + Math.cos(rad) * rIn).toFixed(1));
    line.setAttribute('y1', (110 + Math.sin(rad) * rIn).toFixed(1));
    line.setAttribute('x2', (110 + Math.cos(rad) * rOut).toFixed(1));
    line.setAttribute('y2', (110 + Math.sin(rad) * rOut).toFixed(1));
    line.setAttribute('stroke', t > 0.78 ? '#ff5c33' : 'rgba(255,222,182,0.72)');
    line.setAttribute('stroke-width', isMajor ? '2.4' : '1.2');
    speedoTicks.appendChild(line);
  }
})();

/* ── Renderer (Technique #5 Soft Shadows + #12 ACES Filmic Tone Mapping) ─── */
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  powerPreference: 'high-performance',
});
const isTouchDevice =
  window.matchMedia('(pointer: coarse)').matches ||
  'ontouchstart' in window ||
  navigator.maxTouchPoints > 0;
if (isTouchDevice) document.body.classList.add('is-touch');

renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isTouchDevice ? 1.4 : 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.04;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xc96e38);

const camera = new THREE.PerspectiveCamera(
  60,
  window.innerWidth / window.innerHeight,
  0.25,
  960
);

/* ── Post-Processing (Technique #11 Emissive Bloom + #12 ACES OutputPass) ── */
const composer = new EffectComposer(renderer);
const renderPass = new RenderPass(scene, camera);
composer.addPass(renderPass);

const bloomPass = new UnrealBloomPass(
  new THREE.Vector2(window.innerWidth, window.innerHeight),
  0.34, // crisp fiery glow with zero whiteout wash
  0.36, // tight jewel-like radius
  1.25  // HDR threshold — only truly hot flames, lights, and fire braziers bloom!
);
composer.addPass(bloomPass);

const outputPass = new OutputPass();
composer.addPass(outputPass);

/* ── Sun Direction: Low Golden Desert Sun Ahead-Right of Start Line ──────── */
// Backlights the tattered red flag (SSS glow!), traces golden Fresnel rim on spikes,
// and fills the canyon ahead with glowing volumetric forward-scattered dust haze!
const sunDir = new THREE.Vector3(0.24, 0.27, -0.93).normalize();
const shared = createSharedShaderUniforms(sunDir);

/* ── Sky Dome + Baked Desert PMREM Environment Map (Chrome vs Rust Realism) ─ */
const skyGeo = new THREE.SphereGeometry(720, 32, 20);
const skyMat = createSkyDomeMaterial(shared);
const skyMesh = new THREE.Mesh(skyGeo, skyMat);
skyMesh.frustumCulled = false;
scene.add(skyMesh);

{
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const envScene = new THREE.Scene();
  const envSky = new THREE.Mesh(new THREE.SphereGeometry(120, 24, 16), skyMat);
  envScene.add(envSky);
  // Warm sand canyon ground bounce disc for realistic lower-hemisphere chrome reflections
  const envGround = new THREE.Mesh(
    new THREE.CircleGeometry(90, 24),
    new THREE.MeshBasicMaterial({ color: 0x8f431f })
  );
  envGround.rotation.x = -Math.PI / 2;
  envGround.position.y = -25;
  envScene.add(envGround);
  const envRT = pmrem.fromScene(envScene, 0.03);
  scene.environment = envRT.texture;
  scene.environmentIntensity = 1.15;
  pmrem.dispose();
}

/* ── Lighting (Soft Directional Sunlight + Desert Sky/Sand Hemisphere) ───── */
const hemiLight = new THREE.HemisphereLight(0xf6cca0, 0x7c3e1e, 0.95);
scene.add(hemiLight);

const sunLight = new THREE.DirectionalLight(0xffcf94, 3.05);
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(2048, 2048);
sunLight.shadow.camera.near = 2;
sunLight.shadow.camera.far = 180;
const shadowBound = 46;
sunLight.shadow.camera.left = -shadowBound;
sunLight.shadow.camera.right = shadowBound;
sunLight.shadow.camera.top = shadowBound;
sunLight.shadow.camera.bottom = -shadowBound;
sunLight.shadow.bias = -0.0005;
sunLight.shadow.normalBias = 0.038;
sunLight.shadow.radius = 2.6;
scene.add(sunLight);
scene.add(sunLight.target);

// Cool sky bounce from behind-left keeps rusty teal paint, rivets & AO seams vivid against orange canyon!
const backBounce = new THREE.DirectionalLight(0x88b8cc, 0.96);
backBounce.position.set(-40, 22, 60);
scene.add(backBounce);

/* ── Procedural PBR Textures ─────────────────────────────────────────────── */
const textures = {
  sand: createSandTextures(),
  rock: createRockTextures(),
  chromeRust: createChromeRustTextures(),
  tire: createTireTextures(),
  flag: createFlagTexture(),
  contactAO: createContactAOTexture(),
  particle: createSoftParticleTexture(),
  playerPaint: createRustyPaintTextures(0x289396, 0xa8411d, 31),   // Vivid weathered rusty teal!
  aiPaint1: createRustyPaintTextures(0xa4321e, 0x452014, 71),      // Blood-rust interceptor
  aiPaint2: createRustyPaintTextures(0xc8882c, 0x5c2a14, 113),     // Scorched ochre war-rig
  aiPaint3: createRustyPaintTextures(0x464240, 0x8f3e19, 157),     // Oil-slick charcoal scrap
};

/* ── Build Desert Canyon Track & Oasis Water Reflector ───────────────────── */
const track = buildCanyonTrack(scene, textures, shared);

/* ── Build Vehicles (1 Player Rusty Teal Buggy + 3 AI War-Rigs) ───────────── */
const aiSpecs = [
  { paint: textures.aiPaint1, tag: 'ai1', lane: -4.2, startOff: 18, baseSpeed: 40.5, aggro: 0.92 },
  { paint: textures.aiPaint2, tag: 'ai2', lane: 3.8, startOff: 12, baseSpeed: 38.5, aggro: 0.85 },
  { paint: textures.aiPaint3, tag: 'ai3', lane: -3.2, startOff: 6, baseSpeed: 36.8, aggro: 0.78 },
];

const cars = [];

function createCarState(meshObj, { isPlayer = false, lane = 0, startOff = 0, baseSpeed = 45, name = 'PLAYER' }) {
  return {
    name,
    isPlayer,
    mesh: meshObj,
    pos: new THREE.Vector3(),
    vel: new THREE.Vector3(),
    yaw: 0,
    speed: 0,
    steer: 0,
    wheelSpin: 0,
    nitro: 100,
    nitroActive: false,
    nitroSmooth: 0,
    pitch: 0,
    roll: 0,
    bounce: 0,
    trackIdx: 0,
    lastS: 0,
    s: 0,
    lap: 1,
    totalProgress: 0,
    finished: false,
    finishTime: 0,
    inWater: false,
    driftAmt: 0,
    topSpeed: 0,
    // AI parameters
    targetLane: lane,
    laneTimer: 1 + Math.random() * 2,
    baseSpeed,
    startOff,
  };
}

// Player rusty teal dune buggy with tattered red flag
const playerMesh = buildVehicle({
  isPlayer: true,
  paintTextures: textures.playerPaint,
  chromeTextures: textures.chromeRust,
  tireTextures: textures.tire,
  flagTexture: textures.flag,
  contactAOTexture: textures.contactAO,
  shared,
  cacheTag: 'player',
});
scene.add(playerMesh.root);
const player = createCarState(playerMesh, { isPlayer: true, lane: 2.8, startOff: 0, name: 'FURY-1' });
cars.push(player);

// 3 AI cars arrayed staggered just ahead along the sunlit canyon straightaway
for (let i = 0; i < aiSpecs.length; i++) {
  const sp = aiSpecs[i];
  const m = buildVehicle({
    isPlayer: false,
    paintTextures: sp.paint,
    chromeTextures: textures.chromeRust,
    tireTextures: textures.tire,
    flagTexture: textures.flag,
    contactAOTexture: textures.contactAO,
    shared,
    cacheTag: sp.tag,
  });
  scene.add(m.root);
  cars.push(
    createCarState(m, {
      isPlayer: false,
      lane: sp.lane,
      startOff: sp.startOff,
      baseSpeed: sp.baseSpeed,
      name: `RIG-${i + 2}`,
    })
  );
}

/* ── Pooled Dust Plumes & Water Spray Particle System (Smooth 60fps!) ───── */
const MAX_PARTICLES = 280;
const pPositions = new Float32Array(MAX_PARTICLES * 3);
const pColors = new Float32Array(MAX_PARTICLES * 3);
const pSizes = new Float32Array(MAX_PARTICLES);
const pAlphas = new Float32Array(MAX_PARTICLES);
const pData = Array.from({ length: MAX_PARTICLES }, () => ({
  life: 0,
  maxLife: 1,
  vx: 0,
  vy: 0,
  vz: 0,
  grow: 1,
}));
let pCursor = 0;

const pGeo = new THREE.BufferGeometry();
pGeo.setAttribute('position', new THREE.BufferAttribute(pPositions, 3));
pGeo.setAttribute('color', new THREE.BufferAttribute(pColors, 3));
pGeo.setAttribute('aSize', new THREE.BufferAttribute(pSizes, 1));
pGeo.setAttribute('aAlpha', new THREE.BufferAttribute(pAlphas, 1));

const pMat = new THREE.ShaderMaterial({
  transparent: true,
  depthWrite: false,
  vertexColors: true,
  uniforms: {
    uMap: { value: textures.particle },
  },
  vertexShader: /* glsl */ `
    attribute float aSize;
    attribute float aAlpha;
    varying vec3 vColor;
    varying float vAlpha;
    void main() {
      vColor = color;
      vAlpha = aAlpha;
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      gl_PointSize = aSize * (280.0 / max(-mv.z, 1.0));
      gl_Position = projectionMatrix * mv;
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D uMap;
    varying vec3 vColor;
    varying float vAlpha;
    void main() {
      vec4 tex = texture2D(uMap, gl_PointCoord);
      float a = tex.a * vAlpha;
      if (a < 0.01) discard;
      gl_FragColor = vec4(vColor, a);
    }
  `,
});
const particleSystem = new THREE.Points(pGeo, pMat);
particleSystem.frustumCulled = false;
scene.add(particleSystem);

function spawnParticle(x, y, z, vx, vy, vz, size, r, g, b, life, grow = 2.4) {
  const i = pCursor;
  pCursor = (pCursor + 1) % MAX_PARTICLES;
  const p = pData[i];
  p.life = life;
  p.maxLife = life;
  p.vx = vx;
  p.vy = vy;
  p.vz = vz;
  p.grow = grow;
  pPositions[i * 3] = x;
  pPositions[i * 3 + 1] = y;
  pPositions[i * 3 + 2] = z;
  pColors[i * 3] = r;
  pColors[i * 3 + 1] = g;
  pColors[i * 3 + 2] = b;
  pSizes[i] = size;
  pAlphas[i] = 0.65;
}

function updateParticles(dt) {
  for (let i = 0; i < MAX_PARTICLES; i++) {
    const p = pData[i];
    if (p.life <= 0) {
      pAlphas[i] = 0;
      continue;
    }
    p.life -= dt;
    if (p.life <= 0) {
      pAlphas[i] = 0;
      continue;
    }
    const frac = p.life / p.maxLife;
    pPositions[i * 3] += p.vx * dt;
    pPositions[i * 3 + 1] += p.vy * dt;
    pPositions[i * 3 + 2] += p.vz * dt;
    p.vx *= 0.96;
    p.vz *= 0.96;
    p.vy -= 1.8 * dt;
    pSizes[i] += p.grow * dt;
    pAlphas[i] = frac * 0.56;
  }
  pGeo.attributes.position.needsUpdate = true;
  pGeo.attributes.color.needsUpdate = true;
  pGeo.attributes.aSize.needsUpdate = true;
  pGeo.attributes.aAlpha.needsUpdate = true;
}

/* ── Audio & Input ───────────────────────────────────────────────────────── */
const audio = createAudioEngine();
const keys = {
  up: false,
  down: false,
  left: false,
  right: false,
  nitro: false,
};

function setKey(code, pressed) {
  if (code === 'ArrowUp' || code === 'KeyW') keys.up = pressed;
  if (code === 'ArrowDown' || code === 'KeyS') keys.down = pressed;
  if (code === 'ArrowLeft' || code === 'KeyA') keys.left = pressed;
  if (code === 'ArrowRight' || code === 'KeyD') keys.right = pressed;
  if (code === 'Space') keys.nitro = pressed;
}

window.addEventListener('keydown', (e) => {
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
    e.preventDefault();
  }
  setKey(e.code, true);
  if (gameState === 'title' && (e.code === 'Enter' || e.code === 'Space')) {
    startRace();
  } else if (gameState === 'finished' && (e.code === 'KeyR' || e.code === 'Enter')) {
    startRace();
  }
});
window.addEventListener('keyup', (e) => setKey(e.code, false));

// Auto-reveal touch controls if a touch event fires in Android WebView
window.addEventListener('touchstart', () => {
  document.body.classList.add('is-touch');
}, { once: true, passive: true });

function bindTouchBtn(id, keyProp) {
  const el = document.getElementById(id);
  if (!el) return;
  const press = (e) => {
    e.preventDefault();
    keys[keyProp] = true;
    el.classList.add('pressed');
    try { el.setPointerCapture(e.pointerId); } catch {}
  };
  const release = (e) => {
    if (e) e.preventDefault();
    keys[keyProp] = false;
    el.classList.remove('pressed');
  };
  el.addEventListener('pointerdown', press);
  el.addEventListener('pointerup', release);
  el.addEventListener('pointercancel', release);
  el.addEventListener('lostpointercapture', release);
  el.addEventListener('contextmenu', (e) => e.preventDefault());
}

bindTouchBtn('t-left', 'left');
bindTouchBtn('t-right', 'right');
bindTouchBtn('t-gas', 'up');
bindTouchBtn('t-brake', 'down');
bindTouchBtn('t-nitro', 'nitro');

btnStart.addEventListener('click', startRace);
btnRestart.addEventListener('click', startRace);

/* ── Game State Machine (One race, one camera, same car) ─────────────────── */
let gameState = 'title'; // 'title' | 'countdown' | 'racing' | 'finished'
document.body.classList.add('on-title');
let raceTime = 0;
let countdownTimer = 0;
let lastCountStep = '';

const camPos = new THREE.Vector3();
const camLook = new THREE.Vector3();
const _tmpForward = new THREE.Vector3();
const _tmpRight = new THREE.Vector3();
const _tmpCamTarget = new THREE.Vector3();
const _tmpLookTarget = new THREE.Vector3();

function placeCarsOnGrid() {
  for (const c of cars) {
    const startIdx = Math.floor((c.startOff / track.totalLen) * track.SAMPLES) % track.SAMPLES;
    const f = track.frames[startIdx];
    const lat = c.isPlayer ? 2.6 : c.targetLane;
    c.pos.set(
      f.pos.x + f.right.x * lat,
      f.pos.y,
      f.pos.z + f.right.z * lat
    );
    // Vehicle forward is -Z, so align local -Z with tangent (+X,+Z)
    c.yaw = Math.atan2(-f.tangent.x, -f.tangent.z);
    c.vel.set(0, 0, 0);
    c.speed = 0;
    c.steer = 0;
    c.nitro = 100;
    c.nitroActive = false;
    c.nitroSmooth = 0;
    c.pitch = 0;
    c.roll = 0;
    c.bounce = 0;
    c.trackIdx = startIdx;
    c.s = f.s;
    c.lastS = f.s;
    c.lap = 1;
    c.totalProgress = f.s * 0.01;
    c.finished = false;
    c.finishTime = 0;
    c.topSpeed = 0;
    c.driftAmt = 0;
    c.inWater = false;
    syncCarMesh(c, 0, 0);
  }

  // Place camera behind player buggy showcasing flag SSS, spikes Fresnel, soft shadows, gantry, and canyon oasis ahead!
  const pf = new THREE.Vector3(-Math.sin(player.yaw), 0, -Math.cos(player.yaw));
  camPos.copy(player.pos).addScaledVector(pf, -8.8);
  camPos.y = player.pos.y + 3.6;
  camLook.copy(player.pos).addScaledVector(pf, 14.0);
  camLook.y = player.pos.y + 1.55;
  camera.position.copy(camPos);
  camera.lookAt(camLook);
}

function startRace() {
  audio.init();
  placeCarsOnGrid();
  raceTime = 0;
  countdownTimer = 2.8;
  lastCountStep = '';
  gameState = 'countdown';
  keys.up = keys.down = keys.left = keys.right = keys.nitro = false;
  document.body.classList.remove('on-title', 'on-finished');
  startOverlay.classList.add('hidden');
  finishOverlay.classList.add('hidden');
  statusBanner.classList.add('hidden');
  countdownOverlay.classList.remove('hidden');
}

function ordinal(n) {
  if (n === 1) return 'ST';
  if (n === 2) return 'ND';
  if (n === 3) return 'RD';
  return 'TH';
}

function formatTime(sec) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${s.toFixed(1).padStart(4, '0')}`;
}

function syncCarMesh(car, dt, t) {
  const m = car.mesh;
  m.root.position.copy(car.pos);
  m.root.rotation.set(0, car.yaw, 0);
  m.body.rotation.set(car.pitch, 0, car.roll);
  m.body.position.y = car.bounce;

  // Spin knobby wheels & steer front pair
  car.wheelSpin += (car.speed * dt) / 0.6;
  for (const w of m.wheels) {
    w.spin.rotation.x = -car.wheelSpin;
    if (w.front) w.pivot.rotation.y = car.steer * 0.68;
  }

  // Update HDR exhaust flame bloom cones (idle ember -> throttle flame -> blue/amber nitro afterburner!)
  const throttleGlow = car.isPlayer
    ? Math.max(0.24, Math.abs(car.speed) / MAX_SPEED)
    : 0.40 + 0.30 * (car.speed / MAX_SPEED);
  const nTarget = car.nitroActive ? 1.0 : 0.0;
  car.nitroSmooth = THREE.MathUtils.lerp(car.nitroSmooth, nTarget, Math.min(1, dt * 10 + 0.001));

  m.flameMat.uniforms.uTime.value = t;
  m.flameMat.uniforms.uIntensity.value = THREE.MathUtils.clamp(
    throttleGlow + car.nitroSmooth * 0.52,
    0.22,
    1.15
  );
  m.flameMat.uniforms.uNitro.value = car.nitroSmooth;
  const fScaleZ = 0.52 + throttleGlow * 0.72 + car.nitroSmooth * 1.15 + Math.sin(t * 42 + car.yaw) * 0.06;
  const fScaleXY = 0.85 + car.nitroSmooth * 0.38;
  for (const fl of m.flames) {
    fl.scale.set(fScaleXY, fScaleXY, fScaleZ);
  }
  m.headerGlowMat.emissiveIntensity = 0.35 + throttleGlow * 0.9 + car.nitroSmooth * 1.2;

  if (m.nitroLight) {
    m.nitroLight.color.setHex(car.nitroSmooth > 0.35 ? 0x48b8ff : 0xff7024);
    m.nitroLight.intensity = 0.35 + throttleGlow * 0.75 + car.nitroSmooth * 1.15;
  }

  // Update fluttering tattered red flag speed tension
  if (m.flagMat) {
    m.flagMat.uniforms.uSpeed.value = Math.max(10, Math.abs(car.speed));
  }

  // Keep contact AO glued to surface underneath tires
  m.contactAO.visible = !car.inWater || car.pos.y > WATER_LEVEL - 0.15;
}

/* ── Physics & AI Simulation Step ────────────────────────────────────────── */
function stepPlayer(dt) {
  const throttle = keys.up ? 1 : 0;
  const brake = keys.down ? 1 : 0;
  const steerInput = (keys.left ? 1 : 0) - (keys.right ? 1 : 0);

  // Nitro boost on Space (drains fast, recharges gently when off)
  const canNitro = keys.nitro && player.nitro > 4 && gameState === 'racing';
  player.nitroActive = canNitro;
  if (canNitro) {
    player.nitro = Math.max(0, player.nitro - dt * 28);
  } else {
    player.nitro = Math.min(100, player.nitro + dt * 9.5);
  }

  const maxSpd = canNitro ? NITRO_BOOST_SPEED : MAX_SPEED;
  const accel = canNitro ? 58 : 31;

  // Forward/Right basis from yaw (-Z forward)
  _tmpForward.set(-Math.sin(player.yaw), 0, -Math.cos(player.yaw));
  _tmpRight.set(Math.cos(player.yaw), 0, -Math.sin(player.yaw));

  // Query ground height & road bounds
  const q = track.queryTrack(player.pos.x, player.pos.z, player.trackIdx);
  player.trackIdx = q.idx;
  player.inWater = q.inWater;

  // Soft sand slowdown off-road + tiny water drag
  const offRoadDrag = q.dist > 11.8 ? 0.88 : 1.0;
  const waterDrag = q.inWater ? 0.96 : 1.0;

  if (throttle) {
    player.speed += accel * offRoadDrag * dt;
  } else if (brake) {
    if (player.speed > 2) {
      player.speed -= 42 * dt;
    } else {
      player.speed -= 18 * dt;
    }
  } else {
    player.speed *= Math.pow(0.55, dt);
  }

  // Slight natural drag above top speed when nitro stops
  const effectiveMax = maxSpd * offRoadDrag * waterDrag;
  if (player.speed > effectiveMax) {
    player.speed = THREE.MathUtils.lerp(player.speed, effectiveMax, Math.min(1, dt * 3.5));
  }
  player.speed = THREE.MathUtils.clamp(player.speed, -16, NITRO_BOOST_SPEED);
  player.topSpeed = Math.max(player.topSpeed, Math.abs(player.speed));

  // Responsive desert dune buggy steering
  const targetSteer = steerInput * 0.56;
  player.steer = THREE.MathUtils.lerp(player.steer, targetSteer, Math.min(1, dt * 9.5));
  const speedFactor = THREE.MathUtils.clamp(Math.abs(player.speed) / 14, 0.15, 1.0);
  const reverseSign = player.speed >= -0.2 ? 1 : -1;
  const turnRate = 1.92 * speedFactor * (1.0 - Math.abs(player.speed) / 150);
  player.yaw += player.steer * turnRate * reverseSign * dt * 2.1;

  // Slight arcade drift slip so sandy corners feel thrilling!
  _tmpForward.set(-Math.sin(player.yaw), 0, -Math.cos(player.yaw));
  const desiredVx = _tmpForward.x * player.speed;
  const desiredVz = _tmpForward.z * player.speed;
  const grip = q.inWater ? 4.4 : q.dist > 11.2 ? 3.8 : 5.4;
  player.vel.x = THREE.MathUtils.lerp(player.vel.x, desiredVx, Math.min(1, dt * grip));
  player.vel.z = THREE.MathUtils.lerp(player.vel.z, desiredVz, Math.min(1, dt * grip));

  // Compute lateral drift magnitude for dust puffs & audio hiss
  _tmpRight.set(Math.cos(player.yaw), 0, -Math.sin(player.yaw));
  const latVel = Math.abs(player.vel.x * _tmpRight.x + player.vel.z * _tmpRight.z);
  player.driftAmt = THREE.MathUtils.clamp(latVel / 12, 0, 1);

  player.pos.x += player.vel.x * dt;
  player.pos.z += player.vel.z * dt;

  // Canyon cliff boundary guardrail (smooth elastic slide, never flips or gets stuck)
  const q2 = track.queryTrack(player.pos.x, player.pos.z, player.trackIdx);
  const maxLat = 12.8;
  if (Math.abs(q2.lateral) > maxLat) {
    const sign = Math.sign(q2.lateral);
    player.pos.x = q2.pos.x + q2.right.x * sign * maxLat;
    player.pos.z = q2.pos.z + q2.right.z * sign * maxLat;
    player.speed *= 0.86;
    // Gently steer tangent back along canyon wall
    const wallYaw = Math.atan2(-q2.tangent.x, -q2.tangent.z);
    let diff = wallYaw - player.yaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    player.yaw += diff * 0.22;
  }
  player.pos.y = q2.y;

  // Suspension body roll, acceleration squat & dune vibration
  const targetRoll = -player.steer * (player.speed / MAX_SPEED) * 0.14;
  const targetPitch = (canNitro ? 0.065 : throttle ? 0.025 : brake ? -0.045 : 0);
  player.roll = THREE.MathUtils.lerp(player.roll, targetRoll, Math.min(1, dt * 8));
  player.pitch = THREE.MathUtils.lerp(player.pitch, targetPitch, Math.min(1, dt * 8));
  player.bounce = Math.sin(raceTime * 28) * Math.min(Math.abs(player.speed) / MAX_SPEED, 1) * (q2.inWater ? 0.045 : 0.025);

  // Wrong-way indicator
  const headingDot = _tmpForward.x * q2.tangent.x + _tmpForward.z * q2.tangent.z;
  statusBanner.classList.toggle('hidden', headingDot > -0.35 || gameState !== 'racing');

  updateProgress(player, q2.s);
  emitCarParticles(player, q2.inWater, dt);
}

function stepAI(car, dt, idx) {
  const q = track.queryTrack(car.pos.x, car.pos.z, car.trackIdx);
  car.trackIdx = q.idx;
  car.inWater = q.inWater;

  car.laneTimer -= dt;
  if (car.laneTimer <= 0) {
    car.laneTimer = 2.0 + Math.random() * 2.5;
    car.targetLane = (Math.random() - 0.5) * 12.0;
  }

  // Look ahead along canyon curve
  const lookIdx = (q.idx + 12) % track.SAMPLES;
  const targetPt = track.frames[lookIdx];
  const tx = targetPt.pos.x + targetPt.right.x * car.targetLane;
  const tz = targetPt.pos.z + targetPt.right.z * car.targetLane;

  const desiredYaw = Math.atan2(-(tx - car.pos.x), -(tz - car.pos.z));
  let yawErr = desiredYaw - car.yaw;
  while (yawErr > Math.PI) yawErr -= Math.PI * 2;
  while (yawErr < -Math.PI) yawErr += Math.PI * 2;

  car.steer = THREE.MathUtils.clamp(yawErr * 1.4, -0.58, 0.58);
  car.yaw += yawErr * Math.min(1, dt * 4.4);

  // Subtle rubber-banding so battles stay neck-and-neck across the entire canyon race!
  const progDelta = player.totalProgress - car.totalProgress;
  const rubber = THREE.MathUtils.clamp(progDelta * 26, -4.5, 9.0);
  const cornerSlow = Math.max(0.76, 1.0 - Math.abs(yawErr) * 0.45);
  const desiredSpeed = (car.baseSpeed + rubber) * cornerSlow;

  car.speed = THREE.MathUtils.lerp(car.speed, desiredSpeed, Math.min(1, dt * 1.8));
  car.nitroActive = progDelta > 0.08 && Math.sin(raceTime * 1.3 + idx * 2) > 0.25;

  car.pos.x += -Math.sin(car.yaw) * car.speed * dt;
  car.pos.z += -Math.cos(car.yaw) * car.speed * dt;
  const q2 = track.queryTrack(car.pos.x, car.pos.z, car.trackIdx);
  car.pos.y = q2.y;

  car.roll = THREE.MathUtils.lerp(car.roll, -car.steer * 0.11, Math.min(1, dt * 7));
  car.pitch = car.nitroActive ? 0.04 : 0.01;
  car.bounce = Math.sin(raceTime * 24 + idx) * 0.025;

  updateProgress(car, q2.s);
  emitCarParticles(car, q2.inWater, dt * 0.55);
}

function resolveCarCollisions() {
  const minDist = 3.2;
  for (let i = 0; i < cars.length; i++) {
    for (let j = i + 1; j < cars.length; j++) {
      const a = cars[i];
      const b = cars[j];
      const dx = b.pos.x - a.pos.x;
      const dz = b.pos.z - a.pos.z;
      const d = Math.hypot(dx, dz);
      if (d > 0.001 && d < minDist) {
        const nx = dx / d;
        const nz = dz / d;
        const push = (minDist - d) * 0.5;
        a.pos.x -= nx * push;
        a.pos.z -= nz * push;
        b.pos.x += nx * push;
        b.pos.z += nz * push;
        // Metal scrape spark burst!
        const mx = (a.pos.x + b.pos.x) * 0.5;
        const mz = (a.pos.z + b.pos.z) * 0.5;
        for (let k = 0; k < 3; k++) {
          spawnParticle(
            mx, a.pos.y + 0.9, mz,
            (Math.random() - 0.5) * 10, 2 + Math.random() * 4, (Math.random() - 0.5) * 10,
            0.65, 2.8, 1.4, 0.35, 0.32, 0.5
          );
        }
      }
    }
  }
}

function updateProgress(car, newS) {
  if (car.finished) return;
  const ds = newS - car.lastS;
  // Detect crossing start/finish line forward (0.9 -> 0.05)
  if (ds < -0.65) {
    car.lap += 1;
    if (car.lap > TOTAL_LAPS) {
      car.finished = true;
      car.finishTime = raceTime;
      if (car.isPlayer) {
        triggerFinish();
      }
    }
  } else if (ds > 0.65 && car.lap > 1) {
    car.lap -= 1;
  }
  car.lastS = newS;
  car.s = newS;
  car.totalProgress = Math.min(TOTAL_LAPS, (car.lap - 1) + car.s);
}

function emitCarParticles(car, inWater, dt) {
  if (Math.abs(car.speed) < 6) return;
  if (Math.random() > Math.min(1, dt * (car.nitroActive ? 50 : 28))) return;

  _tmpRight.set(Math.cos(car.yaw), 0, -Math.sin(car.yaw));
  _tmpForward.set(-Math.sin(car.yaw), 0, -Math.cos(car.yaw));

  for (const side of [-1, 1]) {
    if (Math.random() > 0.62) continue;
    const wx = car.pos.x + _tmpRight.x * side * 1.25 - _tmpForward.x * 1.45;
    const wz = car.pos.z + _tmpRight.z * side * 1.25 - _tmpForward.z * 1.45;
    if (inWater) {
      // Sparkling bright oasis water spray plume!
      spawnParticle(
        wx, WATER_LEVEL + 0.12, wz,
        (Math.random() - 0.5) * 4.5 + _tmpRight.x * side * 3.5,
        2.6 + Math.random() * 2.8,
        (Math.random() - 0.5) * 4.5 + _tmpRight.z * side * 3.5,
        1.15,
        0.92, 0.96, 1.0,
        0.58,
        2.8
      );
    } else {
      // Warm sunlit orange desert sand roostertail!
      spawnParticle(
        wx, car.pos.y + 0.25, wz,
        (Math.random() - 0.5) * 2.6 - _tmpForward.x * 2.2,
        1.1 + Math.random() * 1.6 + car.driftAmt * 1.1,
        (Math.random() - 0.5) * 2.6 - _tmpForward.z * 2.2,
        1.35 + car.driftAmt * 0.65,
        0.88, 0.48, 0.22,
        0.65 + Math.random() * 0.35,
        3.6
      );
    }
  }
}

function getRacePosition() {
  let pos = 1;
  for (const c of cars) {
    if (!c.isPlayer && c.totalProgress > player.totalProgress) pos++;
  }
  return pos;
}

function triggerFinish() {
  gameState = 'finished';
  keys.up = keys.down = keys.left = keys.right = keys.nitro = false;
  document.querySelectorAll('.touch-btn.pressed').forEach((b) => b.classList.remove('pressed'));
  document.body.classList.add('on-finished');
  const pos = getRacePosition();
  audio.playFinish();
  finishPlace.textContent = `${pos}${ordinal(pos)}`;
  finishTime.textContent = formatTime(raceTime);
  finishTopSpeed.textContent = `${Math.round(player.topSpeed * SPEED_TO_KMH)} KM/H`;
  finishOverlay.classList.remove('hidden');
  screenFx.classList.remove('nitro-active');
}

/* ── HUD Update ──────────────────────────────────────────────────────────── */
function updateHUD() {
  const pos = getRacePosition();
  hudPosNum.textContent = String(pos);
  hudPosSuf.textContent = ordinal(pos);

  const clampedLap = Math.min(player.lap, TOTAL_LAPS);
  hudLap.textContent = `${clampedLap} / ${TOTAL_LAPS}`;
  hudProgress.style.width = `${THREE.MathUtils.clamp((player.totalProgress / TOTAL_LAPS) * 100, 0, 100).toFixed(1)}%`;
  hudTimer.textContent = formatTime(raceTime);

  const kmh = Math.round(Math.abs(player.speed) * SPEED_TO_KMH);
  hudSpeed.textContent = String(kmh);
  const speedRatio = THREE.MathUtils.clamp(kmh / 266, 0, 1);
  speedoArc.setAttribute('stroke-dashoffset', (405 * (1 - speedRatio)).toFixed(1));
  speedoNeedle.setAttribute('transform', `rotate(${(-128 + speedRatio * 256).toFixed(1)} 110 110)`);

  if (player.speed < -0.5) hudGear.textContent = 'R';
  else if (kmh < 4) hudGear.textContent = 'N';
  else hudGear.textContent = String(Math.min(6, Math.max(1, Math.ceil(kmh / 42))));

  hudNitroFill.style.width = `${Math.round(player.nitro)}%`;
  hudNitroFill.classList.toggle('burning', player.nitroActive);
  hudNitroPct.textContent = `${Math.round(player.nitro)}%`;
  screenFx.classList.toggle('nitro-active', player.nitroActive);
}

/* ── Main 60fps Animation Loop ───────────────────────────────────────────── */
const clock = new THREE.Clock();
let simTime = 0;

placeCarsOnGrid();
updateHUD();

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);
  simTime += dt;
  shared.uTime.value = simTime;

  if (gameState === 'countdown') {
    countdownTimer -= dt;
    const step =
      countdownTimer > 2.0 ? '3' :
      countdownTimer > 1.0 ? '2' :
      countdownTimer > 0.0 ? '1' : 'GO!';
    if (step !== lastCountStep) {
      lastCountStep = step;
      countdownText.textContent = step;
      // Retrigger pop animation cleanly
      countdownText.style.animation = 'none';
      void countdownText.offsetWidth;
      countdownText.style.animation = '';
      audio.playCountdown(step);
    }
    if (countdownTimer <= -0.35) {
      countdownOverlay.classList.add('hidden');
      gameState = 'racing';
    }
    // Engine revs gently while waiting on grid
    for (const c of cars) syncCarMesh(c, dt, simTime);
  } else if (gameState === 'racing') {
    raceTime += dt;
    stepPlayer(dt);
    for (let i = 1; i < cars.length; i++) stepAI(cars[i], dt, i);
    resolveCarCollisions();
    for (const c of cars) syncCarMesh(c, dt, simTime);
  } else if (gameState === 'title') {
    // Live idling desert canyon hero scene — wind blows flag, caustics ripple, flames burn!
    for (const c of cars) syncCarMesh(c, dt, simTime);
  } else if (gameState === 'finished') {
    player.speed *= Math.pow(0.45, dt);
    player.nitroActive = false;
    player.pos.x += -Math.sin(player.yaw) * player.speed * dt;
    player.pos.z += -Math.cos(player.yaw) * player.speed * dt;
    const q = track.queryTrack(player.pos.x, player.pos.z, player.trackIdx);
    player.pos.y = q.y;
    for (let i = 1; i < cars.length; i++) stepAI(cars[i], dt, i);
    for (const c of cars) syncCarMesh(c, dt, simTime);
  }

  updateParticles(dt);

  // One locked third-person chase camera behind the rusty teal dune buggy!
  _tmpForward.set(-Math.sin(player.yaw), 0, -Math.cos(player.yaw));
  const camDist = gameState === 'title' ? 8.6 : 8.2 + player.nitroSmooth * 0.9;
  const camHeight = gameState === 'title' ? 3.55 : 3.35 + (player.speed / MAX_SPEED) * 0.25;
  const sway = gameState === 'title' ? Math.sin(simTime * 0.45) * 0.8 : 0;

  _tmpCamTarget.copy(player.pos).addScaledVector(_tmpForward, -camDist);
  _tmpCamTarget.x += Math.cos(player.yaw) * sway;
  _tmpCamTarget.z += -Math.sin(player.yaw) * sway;
  _tmpCamTarget.y = player.pos.y + camHeight;

  const camLerp = Math.min(1, dt * (gameState === 'title' ? 3.0 : 8.2));
  camPos.lerp(_tmpCamTarget, camLerp);

  // Subtle camera shake under nitro roar & oasis splash
  if (gameState === 'racing' && (player.nitroActive || player.inWater)) {
    const shakeAmt = player.nitroActive ? 0.085 : 0.032;
    camera.position.set(
      camPos.x + (Math.random() - 0.5) * shakeAmt,
      camPos.y + (Math.random() - 0.5) * shakeAmt,
      camPos.z + (Math.random() - 0.5) * shakeAmt
    );
  } else {
    camera.position.copy(camPos);
  }

  _tmpLookTarget.copy(player.pos).addScaledVector(_tmpForward, 14.5);
  _tmpLookTarget.y = player.pos.y + 1.55;
  camLook.lerp(_tmpLookTarget, Math.min(1, dt * 11.5));
  camera.lookAt(camLook);

  // Dynamic FOV punch during high-speed nitro blast
  const targetFov = 58 + (Math.abs(player.speed) / MAX_SPEED) * 6.5 + player.nitroSmooth * 7.5;
  if (Math.abs(camera.fov - targetFov) > 0.05) {
    camera.fov = THREE.MathUtils.lerp(camera.fov, targetFov, Math.min(1, dt * 6));
    camera.updateProjectionMatrix();
  }

  // Keep shadow frustum tightly centered on the player buggy for ultra-crisp soft shadows!
  sunLight.position.set(
    player.pos.x + sunDir.x * 78,
    player.pos.y + sunDir.y * 78 + 14,
    player.pos.z + sunDir.z * 78
  );
  sunLight.target.position.set(
    player.pos.x + _tmpForward.x * 10,
    player.pos.y,
    player.pos.z + _tmpForward.z * 10
  );
  sunLight.target.updateMatrixWorld();

  // Keep sky dome centered on camera
  skyMesh.position.copy(camera.position);
  shared.uCameraPos.value.copy(camera.position);

  // Update procedural Web Audio engine
  audio.update({
    speedNorm: THREE.MathUtils.clamp(Math.abs(player.speed) / MAX_SPEED, 0, 1.3),
    throttle: keys.up ? 1 : 0,
    nitroActive: player.nitroActive,
    driftAmt: player.driftAmt,
    inWater: player.inWater,
    active: gameState === 'racing',
  });

  updateHUD();

  // Render full HDR scene -> UnrealBloomPass -> ACES Filmic OutputPass
  composer.render();
}

/* ── Resize Handler ──────────────────────────────────────────────────────── */
window.addEventListener('resize', () => {
  const w = window.innerWidth;
  const h = window.innerHeight;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
  composer.setSize(w, h);
  bloomPass.setSize(w, h);
});

animate();
