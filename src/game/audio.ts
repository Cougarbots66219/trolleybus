// Synthesised sound: traction motor, road noise, sparks, doors, horn, chimes.
import type { Bus } from "./sim/bus";

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let motorA: OscillatorNode | null = null;
let motorB: OscillatorNode | null = null;
let whine: OscillatorNode | null = null;
let motorGain: GainNode | null = null;
let whineGain: GainNode | null = null;
let roadGain: GainNode | null = null;
let hornGain: GainNode | null = null;
let noiseBuf: AudioBuffer | null = null;
let blinkAt = 0;

function noise(c: AudioContext): AudioBuffer {
  if (noiseBuf) return noiseBuf;
  const buf = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  noiseBuf = buf;
  return buf;
}

/** Call from a click or key press: browsers only start audio on a user gesture. */
export function startAudio() {
  if (ctx) {
    void ctx.resume();
    return;
  }
  const AC = window.AudioContext;
  if (!AC) return;
  const c = new AC();
  ctx = c;
  master = c.createGain();
  master.gain.value = 0.6;
  master.connect(c.destination);

  const lp = c.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.value = 700;
  motorGain = c.createGain();
  motorGain.gain.value = 0;
  motorA = c.createOscillator();
  motorA.type = "sawtooth";
  motorB = c.createOscillator();
  motorB.type = "triangle";
  motorA.connect(lp);
  motorB.connect(lp);
  lp.connect(motorGain).connect(master);
  motorA.start();
  motorB.start();

  whine = c.createOscillator();
  whine.type = "sine";
  whineGain = c.createGain();
  whineGain.gain.value = 0;
  whine.connect(whineGain).connect(master);
  whine.start();

  const road = c.createBufferSource();
  road.buffer = noise(c);
  road.loop = true;
  const rf = c.createBiquadFilter();
  rf.type = "lowpass";
  rf.frequency.value = 320;
  roadGain = c.createGain();
  roadGain.gain.value = 0;
  road.connect(rf).connect(roadGain).connect(master);
  road.start();

  hornGain = c.createGain();
  hornGain.gain.value = 0;
  for (const f of [349, 440]) {
    const o = c.createOscillator();
    o.type = "sawtooth";
    o.frequency.value = f;
    const f2 = c.createBiquadFilter();
    f2.type = "lowpass";
    f2.frequency.value = 1400;
    o.connect(f2).connect(hornGain);
    o.start();
  }
  hornGain.connect(master);
}

export function setMuted(muted: boolean) {
  if (master && ctx) master.gain.setTargetAtTime(muted ? 0 : 0.6, ctx.currentTime, 0.05);
}

function burst(dur: number, freq: number, type: BiquadFilterType, vol: number, q = 1) {
  if (!ctx || !master) return;
  const src = ctx.createBufferSource();
  src.buffer = noise(ctx);
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  f.Q.value = q;
  const g = ctx.createGain();
  const t = ctx.currentTime;
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  src.connect(f).connect(g).connect(master);
  src.start(t, Math.random());
  src.stop(t + dur + 0.05);
}

function tone(freq: number, dur: number, vol: number, delay = 0, type: OscillatorType = "sine") {
  if (!ctx || !master) return;
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.value = freq;
  const g = ctx.createGain();
  const t = ctx.currentTime + delay;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(vol, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(master);
  o.start(t);
  o.stop(t + dur + 0.05);
}

export function playFx(ev: string) {
  switch (ev) {
    case "dewire":
      burst(0.5, 3500, "highpass", 0.7);
      burst(0.9, 900, "bandpass", 0.5, 2);
      tone(70, 0.4, 0.5, 0, "square");
      break;
    case "bell":
      tone(1318, 0.5, 0.3);
      tone(1046, 0.7, 0.3, 0.22);
      break;
    case "contact":
      burst(0.18, 4000, "highpass", 0.45);
      tone(120, 0.25, 0.3, 0.02, "triangle");
      break;
    case "switch":
      burst(0.06, 2200, "bandpass", 0.35, 4);
      burst(0.06, 1800, "bandpass", 0.3, 4);
      break;
    case "retrieve":
    case "restringStart":
    case "lower":
      burst(0.9, 500, "bandpass", 0.2, 6);
      break;
    case "hooked":
      tone(180, 0.08, 0.3, 0, "square");
      break;
    case "doorOpen":
    case "doorClose":
      burst(0.7, 2600, "highpass", 0.16);
      tone(880, 0.12, 0.08, 0);
      tone(660, 0.12, 0.08, 0.16);
      break;
    case "crash":
      burst(0.5, 220, "lowpass", 0.9);
      break;
    case "fare":
      tone(1320, 0.07, 0.05);
      break;
    case "chime":
      tone(784, 0.35, 0.16);
      tone(1047, 0.5, 0.16, 0.18);
      break;
  }
}

export function updateAudio(b: Bus, horn: boolean, time: number) {
  if (!ctx || !motorA || !motorB || !whine || !motorGain || !whineGain || !roadGain || !hornGain) return;
  const t = ctx.currentTime;
  const sp = Math.abs(b.v);
  const load = Math.abs(b.motor);
  motorA.frequency.setTargetAtTime(38 + sp * 9, t, 0.05);
  motorB.frequency.setTargetAtTime(76 + sp * 18.2, t, 0.05);
  motorGain.gain.setTargetAtTime(sp < 0.05 && load === 0 ? 0.012 : 0.03 + load * 0.1, t, 0.08);
  whine.frequency.setTargetAtTime(260 + sp * 95, t, 0.05);
  whineGain.gain.setTargetAtTime(Math.min(0.05, sp * 0.004) * (0.4 + load), t, 0.08);
  roadGain.gain.setTargetAtTime(Math.min(0.35, sp * 0.02), t, 0.1);
  hornGain.gain.setTargetAtTime(horn ? 0.18 : 0, t, 0.02);
  if (b.signal !== 0 && time > blinkAt) {
    blinkAt = time + 0.42;
    tone(1900, 0.03, 0.06, 0, "square");
  }
}

let spoken = "";
/** The training instructor's voice, in the browser's own speech; silent when the sound is off. */
export function speak(text: string, on: boolean) {
  const synth = typeof window === "undefined" ? undefined : window.speechSynthesis;
  if (!synth) return;
  if (!on || !text) {
    if (spoken) synth.cancel();
    spoken = "";
    return;
  }
  if (text === spoken) return;
  spoken = text;
  synth.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.rate = 1.05;
  synth.speak(u);
}
