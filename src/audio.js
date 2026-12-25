export function createAudioEngine() {
  let ctx = null;
  let master = null;
  let engOsc1 = null;
  let engOsc2 = null;
  let engFilter = null;
  let engGain = null;
  let nitroFilter = null;
  let nitroGain = null;
  let sandFilter = null;
  let sandGain = null;
  let waterFilter = null;
  let waterGain = null;
  let ready = false;

  function makeNoiseBuffer(audioCtx) {
    const len = audioCtx.sampleRate * 2;
    const buf = audioCtx.createBuffer(1, len, audioCtx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buf;
  }

  function init() {
    if (ready) {
      if (ctx && ctx.state === 'suspended') ctx.resume();
      return;
    }
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      ctx = new AudioCtx();
      master = ctx.createGain();
      master.gain.value = 0.28;
      master.connect(ctx.destination);

      // Throaty V8 dual-oscillator growl
      engOsc1 = ctx.createOscillator();
      engOsc2 = ctx.createOscillator();
      engOsc1.type = 'sawtooth';
      engOsc2.type = 'triangle';
      engOsc1.frequency.value = 46;
      engOsc2.frequency.value = 92;

      engFilter = ctx.createBiquadFilter();
      engFilter.type = 'lowpass';
      engFilter.frequency.value = 260;
      engFilter.Q.value = 3.2;

      engGain = ctx.createGain();
      engGain.gain.value = 0.0;

      engOsc1.connect(engFilter);
      engOsc2.connect(engFilter);
      engFilter.connect(engGain);
      engGain.connect(master);
      engOsc1.start();
      engOsc2.start();

      const noiseBuf = makeNoiseBuffer(ctx);

      // Nitro afterburner jet noise
      const nitroSrc = ctx.createBufferSource();
      nitroSrc.buffer = noiseBuf;
      nitroSrc.loop = true;
      nitroFilter = ctx.createBiquadFilter();
      nitroFilter.type = 'bandpass';
      nitroFilter.frequency.value = 520;
      nitroFilter.Q.value = 0.9;
      nitroGain = ctx.createGain();
      nitroGain.gain.value = 0.0;
      nitroSrc.connect(nitroFilter);
      nitroFilter.connect(nitroGain);
      nitroGain.connect(master);
      nitroSrc.start();

      // Sand drift hiss
      const sandSrc = ctx.createBufferSource();
      sandSrc.buffer = noiseBuf;
      sandSrc.loop = true;
      sandFilter = ctx.createBiquadFilter();
      sandFilter.type = 'bandpass';
      sandFilter.frequency.value = 1400;
      sandFilter.Q.value = 0.6;
      sandGain = ctx.createGain();
      sandGain.gain.value = 0.0;
      sandSrc.connect(sandFilter);
      sandFilter.connect(sandGain);
      sandGain.connect(master);
      sandSrc.start();

      // Shallow water splash rush
      const waterSrc = ctx.createBufferSource();
      waterSrc.buffer = noiseBuf;
      waterSrc.loop = true;
      waterFilter = ctx.createBiquadFilter();
      waterFilter.type = 'highpass';
      waterFilter.frequency.value = 820;
      waterGain = ctx.createGain();
      waterGain.gain.value = 0.0;
      waterSrc.connect(waterFilter);
      waterFilter.connect(waterGain);
      waterGain.connect(master);
      waterSrc.start();

      ready = true;
    } catch {
      ready = false;
    }
  }

  function update({ speedNorm, throttle, nitroActive, driftAmt, inWater, active }) {
    if (!ready || !ctx) return;
    const now = ctx.currentTime;
    const vol = active ? 1.0 : 0.16;

    // V8 RPM pitch shift with simulated gear drops
    const gearMod = (speedNorm * 3.8) % 1.0;
    const baseHz = 42 + speedNorm * 68 + gearMod * 26 + throttle * 16 + (nitroActive ? 22 : 0);
    engOsc1.frequency.setTargetAtTime(baseHz, now, 0.05);
    engOsc2.frequency.setTargetAtTime(baseHz * 1.98, now, 0.05);
    engFilter.frequency.setTargetAtTime(210 + speedNorm * 580 + throttle * 240 + (nitroActive ? 360 : 0), now, 0.06);
    engGain.gain.setTargetAtTime((0.18 + throttle * 0.16 + speedNorm * 0.08) * vol, now, 0.08);

    // Nitro roar
    nitroGain.gain.setTargetAtTime(nitroActive && active ? 0.36 : 0.0, now, 0.06);
    nitroFilter.frequency.setTargetAtTime(nitroActive ? 680 + speedNorm * 420 : 420, now, 0.08);

    // Tire sand drift hiss
    sandGain.gain.setTargetAtTime(active ? Math.min(driftAmt * 0.18, 0.16) : 0.0, now, 0.07);

    // Oasis water spray rush
    waterGain.gain.setTargetAtTime(active && inWater ? Math.min(speedNorm * 0.34, 0.28) : 0.0, now, 0.06);
  }

  function beep(freq = 320, dur = 0.22, gainVal = 0.28) {
    if (!ready || !ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(freq, now);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(gainVal, now + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = freq * 2.5;
    osc.connect(f);
    f.connect(g);
    g.connect(master);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  function playCountdown(step) {
    if (step === 'GO!') {
      beep(520, 0.55, 0.35);
      beep(780, 0.48, 0.22);
    } else {
      beep(240, 0.26, 0.24);
    }
  }

  function playFinish() {
    beep(392, 0.22, 0.26);
    setTimeout(() => beep(523, 0.22, 0.26), 170);
    setTimeout(() => beep(659, 0.48, 0.30), 340);
  }

  return { init, update, playCountdown, playFinish };
}
