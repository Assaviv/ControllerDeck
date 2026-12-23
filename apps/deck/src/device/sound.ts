import { isEditing } from '../state/config';

// Short sounds synthesised with Web Audio (no files), next to the vibrations in haptics.ts.

/** How long a sound may wait for the context to start; later than this it is stale, so dropped. */
const MAX_WAIT_MS = 500;

/** Effects volume 0–100. 0 until the app applies its setting. */
let volume = 0;
/** Exists only at a volume above 0, from the first gesture on. */
let audio: { ctx: AudioContext; master: GainNode } | null = null;
/** The latest output of each sound: playing it again cuts the old one off. */
const playing = new Map<SoundName, GainNode>();

type Synth = (ctx: AudioContext, out: AudioNode) => void;

/** An envelope that starts at `peak` after `at` seconds and dies out over `dur`. */
function envelope(ctx: AudioContext, out: AudioNode, at: number, dur: number, peak: number) {
  const t = ctx.currentTime + at;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(peak, t + 0.004);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  g.connect(out);
  return { t, g };
}

function tone(type: OscillatorType, freq: number, at: number, dur: number, peak: number): Synth {
  return (ctx, out) => {
    const { t, g } = envelope(ctx, out, at, dur, peak);
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.value = freq;
    osc.connect(g);
    osc.start(t);
    osc.stop(t + dur);
  };
}

/** Noise around `freq`: clicks and the shutter. */
function noise(freq: number, at: number, dur: number, peak: number): Synth {
  return (ctx, out) => {
    const { t, g } = envelope(ctx, out, at, dur, peak);
    const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * dur), ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = freq;
    src.connect(filter).connect(g);
    src.start(t);
  };
}

/** The parts of each sound; all end within 400 ms. */
const SOUNDS = {
  press: [noise(2500, 0, 0.03, 0.8), tone('sine', 420, 0, 0.05, 0.5)],
  shutter: [noise(3500, 0, 0.06, 1), noise(2000, 0.11, 0.1, 1)],
  // Sawtooth: its overtones are what a phone speaker can play of a tone this low.
  error: [tone('sawtooth', 170, 0, 0.12, 0.5), tone('sawtooth', 150, 0.16, 0.16, 0.5)],
  claudeDone: [tone('sine', 660, 0, 0.18, 0.7), tone('sine', 990, 0.14, 0.25, 0.7)],
  claudeNeedsInput: [0, 0.12, 0.24].map((at) => tone('triangle', 1175, at, 0.09, 0.8)),
  // Falling, where "done" rises; the stronger warning falls twice and is louder.
  limitHigh: [tone('sine', 880, 0, 0.16, 0.45), tone('sine', 587, 0.13, 0.24, 0.45)],
  limitFull: [880, 587, 880, 587].map((f, i) => tone('triangle', f, i * 0.09, 0.1, 0.8)),
  tick: [tone('sine', 1760, 0, 0.06, 0.25)],
  pageTurn: [tone('sine', 700, 0, 0.03, 0.2)],
} satisfies Record<string, Synth[]>;

type SoundName = keyof typeof SOUNDS;

/** Creates or resumes the context. Call from a user gesture (Chrome's autoplay policy). */
function unlock(): void {
  if (volume === 0 || typeof AudioContext === 'undefined') return;
  if (!audio) {
    const ctx = new AudioContext();
    const master = ctx.createGain();
    master.connect(ctx.destination);
    audio = { ctx, master };
    applyGain();
  }
  if (audio.ctx.state !== 'running') audio.ctx.resume().catch(() => undefined);
}

/** Squared: closer to how loudness is heard, so the low end of the slider is usable. */
function applyGain(): void {
  if (audio) audio.master.gain.value = (volume / 100) ** 2;
}

/**
 * Starts the audio on the first gesture. All of these, because a finger's `pointerdown` is not
 * a user activation in Chrome: only its `pointerup` is. The `click` that presses a tile comes
 * after both.
 */
export function initSound(): void {
  for (const type of ['pointerdown', 'pointerup', 'click', 'keydown'])
    window.addEventListener(type, unlock, { capture: true, passive: true });
}

/** 0 closes the context, so a silent deck never holds the phone's audio. */
export function setEffectsVolume(v: number): void {
  volume = v;
  applyGain();
  if (v > 0 || !audio) return;
  audio.ctx.close().catch(() => undefined);
  audio = null;
  playing.clear();
}

/** Whether sounds play at all: the volume is above 0 and there has been a gesture. */
export const isOn = () => audio !== null;

/** Never in edit mode or while the app is hidden; dropped before the first gesture. */
function play(name: SoundName): void {
  const a = audio;
  const audible = () => audio === a && document.visibilityState === 'visible' && !isEditing();
  if (!a || !audible()) return;
  const start = () => {
    playing.get(name)?.disconnect();
    const out = a.ctx.createGain();
    out.connect(a.master);
    playing.set(name, out);
    for (const part of SOUNDS[name]) part(a.ctx, out);
  };
  if (a.ctx.state === 'running') return start();
  // The first press: its gesture has only just asked the context to start.
  const asked = performance.now();
  a.ctx.resume().then(
    () => {
      if (audible() && performance.now() - asked < MAX_WAIT_MS) start();
    },
    () => undefined,
  );
}

/** Soft click, the moment a tile that runs an action is pressed. */
export const press = () => play('press');
/** Camera shutter: a screenshot was taken. */
export const shutter = () => play('shutter');
/** Low double buzz: an action failed, or Claude Code stopped on an error. */
export const error = () => play('error');
/** Rising chime: Claude Code finished its turn. */
export const claudeDone = () => play('claudeDone');
/** Three quick notes: Claude Code is waiting for an answer. */
export const claudeNeedsInput = () => play('claudeNeedsInput');
/** Two soft falling notes: a Claude plan limit reached 80%. */
export const limitHigh = () => play('limitHigh');
/** Falling twice, louder: a Claude plan limit reached 95%. */
export const limitFull = () => play('limitFull');
/** Soft high tick: a subagent finished, or a full plan limit has reset. */
export const tick = () => play('tick');
/** Very soft tick: another page is shown. */
export const pageTurn = () => play('pageTurn');

/** The press sound at level `v`, when the Settings slider is released. */
export function preview(v: number): void {
  setEffectsVolume(v);
  unlock();
  press();
}
