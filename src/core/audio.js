// Synthesised vehicle sounds (no audio files needed): diesel engine, door warning chime,
// door air, indicator relay, brake air release and the stop-request bell.

export function createAudio() {
  let ac = null, master = null, engine = null, enabled = true;

  function init() {
    if (ac) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ac = new AC();
    master = ac.createGain();
    master.gain.value = 0.5;
    master.connect(ac.destination);
    engine = makeEngine();
  }

  function noiseBuffer(sec) {
    const b = ac.createBuffer(1, Math.floor(ac.sampleRate * sec), ac.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return b;
  }

  function makeEngine() {
    // firing harmonics of a 6-cylinder diesel + filtered noise for combustion roughness
    const out = ac.createGain(); out.gain.value = 0;
    const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900; lp.Q.value = 0.7;
    lp.connect(out); out.connect(master);
    const oscs = [1, 2, 3, 4.5].map((h, i) => {
      const o = ac.createOscillator(); o.type = i === 0 ? 'sawtooth' : 'square';
      const g = ac.createGain(); g.gain.value = [0.32, 0.12, 0.06, 0.03][i];
      o.connect(g); g.connect(lp); o.start();
      return { o, h };
    });
    const n = ac.createBufferSource(); n.buffer = noiseBuffer(2); n.loop = true;
    const bp = ac.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 400; bp.Q.value = 0.8;
    const ng = ac.createGain(); ng.gain.value = 0.18;
    n.connect(bp); bp.connect(ng); ng.connect(lp); n.start();
    // turbo whistle
    const tb = ac.createOscillator(); tb.type = 'sine';
    const tg = ac.createGain(); tg.gain.value = 0;
    tb.connect(tg); tg.connect(out); tb.start();
    // tyre / wind noise
    const rn = ac.createBufferSource(); rn.buffer = noiseBuffer(2); rn.loop = true;
    const rf = ac.createBiquadFilter(); rf.type = 'lowpass'; rf.frequency.value = 600;
    const rg = ac.createGain(); rg.gain.value = 0;
    rn.connect(rf); rf.connect(rg); rg.connect(master); rn.start();
    return { out, lp, oscs, bp, ng, tb, tg, rg };
  }

  function update(rpm, load, speed, inside) {
    if (!ac || !engine) return;
    const t = ac.currentTime;
    const fire = (rpm / 60) * 3; // 6 cyl, 4-stroke: 3 firings per rev
    for (const { o, h } of engine.oscs) o.frequency.setTargetAtTime(fire * h * 0.5, t, 0.05);
    engine.lp.frequency.setTargetAtTime(380 + load * 900 + rpm * 0.25, t, 0.08);
    engine.bp.frequency.setTargetAtTime(fire * 4, t, 0.08);
    const vol = enabled ? (inside ? 0.16 : 0.24) * (0.55 + load * 0.6) : 0;
    engine.out.gain.setTargetAtTime(vol, t, 0.1);
    engine.tb.frequency.setTargetAtTime(2200 + rpm * 1.4, t, 0.2);
    engine.tg.gain.setTargetAtTime(enabled ? load * Math.max(0, rpm - 1100) / 1100 * 0.012 : 0, t, 0.3);
    engine.rg.gain.setTargetAtTime(enabled ? Math.min(0.14, speed / 14 * 0.1) : 0, t, 0.2);
  }

  function tone(freq, start, dur, vol = 0.15, type = 'sine') {
    const o = ac.createOscillator(); o.type = type; o.frequency.value = freq;
    const g = ac.createGain();
    g.gain.setValueAtTime(0, start);
    g.gain.linearRampToValueAtTime(vol, start + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0008, start + dur);
    o.connect(g); g.connect(master);
    o.start(start); o.stop(start + dur + 0.05);
  }

  function hiss(dur, vol = 0.12, freq = 3000) {
    const n = ac.createBufferSource(); n.buffer = noiseBuffer(dur);
    const f = ac.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = freq;
    const g = ac.createGain(); const t = ac.currentTime;
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    n.connect(f); f.connect(g); g.connect(master); n.start();
  }

  const fx = {
    doorWarning() { if (!ac || !enabled) return; const t = ac.currentTime; for (let i = 0; i < 3; i++) tone(1320, t + i * 0.32, 0.22, 0.09, 'square'); },
    doorAir() { if (ac && enabled) hiss(0.9, 0.08, 1800); },
    brakeRelease() { if (ac && enabled) hiss(0.6, 0.16, 2500); },
    tick(on) { if (!ac || !enabled) return; tone(on ? 1900 : 1300, ac.currentTime, 0.03, 0.07, 'square'); },
    stopBell() { if (!ac || !enabled) return; const t = ac.currentTime; tone(1046, t, 0.5, 0.12); tone(784, t + 0.22, 0.7, 0.12); },
    gong() { if (!ac || !enabled) return; const t = ac.currentTime; tone(660, t, 0.9, 0.1); tone(523, t + 0.35, 1.1, 0.1); },
  };

  return {
    init, update, ...fx,
    setEnabled(v) { enabled = v; if (ac && master) master.gain.value = v ? 0.5 : 0; },
    get enabled() { return enabled; },
    suspend() { if (ac && ac.state === 'running') ac.suspend(); },
    resume() { if (ac && ac.state === 'suspended') ac.resume(); },
  };
}
