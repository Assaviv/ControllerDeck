import { isEditing } from '../state/config';

// Speaks short announcements with the phone's own text-to-speech (Web Speech API), next to the
// sounds in sound.ts. What is said is in announce.ts.

/** Announcements waiting behind the one being spoken; past this the oldest is dropped. */
const MAX_QUEUE = 3;
/** Older than this an announcement is stale news, so it is dropped. */
const MAX_AGE_MS = 30_000;
/** Chrome can lose a `speak()` that comes right after a `cancel()`. */
const CANCEL_GAP_MS = 100;
/** The phrases are English, whatever the phone's language is. */
const LANG = 'en-US';

interface Item {
  /** What it is about: a newer item about the same subject replaces an older one. */
  subject: string;
  text: string;
  /** When its event happened. */
  at: number;
  /** Not spoken before this. */
  from: number;
}

/** Voice volume 0–100. 0 until the app applies its setting; at 0 the speech API isn't touched. */
let volume = 0;
/** The picked voice; '' (or one the phone no longer has) = the default English voice. */
let voiceURI = '';
/** The page has had a user gesture; Chrome refuses to speak before that. */
let unlocked = false;
let queue: Item[] = [];
/** Being spoken. Holds the utterance, or Chrome may collect it before its `end` event. */
let current: { item: Item; utterance: SpeechSynthesisUtterance; watchdog: number } | null = null;
let timer: number | undefined;
/** No `speak()` before this (see CANCEL_GAP_MS). */
let gapUntil = 0;

const supported = () => typeof speechSynthesis !== 'undefined';
const audible = () => volume > 0 && document.visibilityState === 'visible' && !isEditing();

const readVoices = () => speechSynthesis.getVoices().filter((v) => /^en([-_]|$)/i.test(v.lang));

function speakNow(item: Item): void {
  const u = new SpeechSynthesisUtterance(item.text);
  const voice = voiceURI ? readVoices().find((v) => v.voiceURI === voiceURI) : undefined;
  if (voice) u.voice = voice;
  // Android Chrome picks the voice by `lang` alone; without it, by the phone's language.
  u.lang = voice?.lang ?? LANG;
  u.volume = volume / 100;
  // `end` may never come, and Chrome's own queue would then be stuck too.
  const watchdog = window.setTimeout(
    () => {
      cancelCurrent();
      pump();
    },
    5000 + item.text.length * 150,
  );
  const playing = { item, utterance: u, watchdog };
  // A cancelled utterance still reports its end, when another may already be playing.
  u.onend = u.onerror = () => {
    if (current !== playing) return;
    window.clearTimeout(watchdog);
    current = null;
    pump();
  };
  current = playing;
  speechSynthesis.speak(u);
}

/** Speaks the next announcement, once nothing is being spoken and its time has come. */
function pump(): void {
  window.clearTimeout(timer);
  if (current) return;
  const now = Date.now();
  queue = audible() ? queue.filter((i) => now - i.at < MAX_AGE_MS) : [];
  const next = queue[0];
  if (!next) return;
  const wait = Math.max(next.from, gapUntil) - now;
  if (wait > 0) {
    timer = window.setTimeout(pump, wait);
    return;
  }
  queue.shift();
  speakNow(next);
}

function cancelCurrent(): void {
  if (!current) return;
  window.clearTimeout(current.watchdog);
  current = null;
  gapUntil = Date.now() + CANCEL_GAP_MS;
  speechSynthesis.cancel();
}

function stop(): void {
  queue = [];
  window.clearTimeout(timer);
  cancelCurrent();
}

/** An empty utterance on the first gesture, which also starts the phone's speech engine. */
function unlock(): void {
  if (unlocked || volume === 0 || !supported()) return;
  // Not every event is an activation (the Escape key isn't).
  if (navigator.userActivation?.hasBeenActive === false) return;
  unlocked = true;
  speakNow({ subject: '', text: '', at: 0, from: 0 });
}

/** Call once. No `pointerdown`: a finger's is not a user activation in Chrome (see sound.ts). */
export function initVoice(): void {
  for (const type of ['pointerup', 'click', 'keydown'])
    window.addEventListener(type, unlock, { capture: true, passive: true });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') stop();
  });
}

/** 0 stops what is being said and what waits. */
export function setVoiceVolume(v: number): void {
  volume = v;
  if (v === 0) stop();
}

export function setVoice(uri: string): void {
  voiceURI = uri;
}

/**
 * Says `text`, after `delayMs`. Dropped before the first gesture, in edit mode and while the
 * app is hidden. The same text about the same subject is not started again, unless `restart`.
 */
export function say(subject: string, text: string, delayMs = 0, restart = false): void {
  if (!unlocked || !supported() || !audible()) return;
  const older = queue.find((i) => i.subject === subject) ?? current?.item;
  if (older?.subject === subject && older.text === text && !restart) return;
  // The empty unlock utterance never holds up a real one.
  if (current && (current.item.subject === subject || !current.item.text)) cancelCurrent();
  const at = Date.now();
  queue = [
    ...queue.filter((i) => i.subject !== subject),
    { subject, text, at, from: at + delayMs },
  ].slice(-MAX_QUEUE);
  pump();
}

/** Drops what still waits about `subject`: it is no longer true. */
export function drop(subject: string): void {
  queue = queue.filter((i) => i.subject !== subject);
}

/** Says `text` at level `v` (and with voice `uri`), when a voice setting is changed. */
export function preview(text: string, v: number, uri = voiceURI): void {
  setVoiceVolume(v);
  setVoice(uri);
  unlock();
  say('preview', text, 0, true);
}

// ---------- The phone's English voices, for the Settings picker (useSyncExternalStore) ----------

let voices: SpeechSynthesisVoice[] = [];
export const englishVoices = () => voices;

/** Android Chrome's list is empty until `voiceschanged`. Touches the speech API. */
export function watchVoices(onChange: () => void): () => void {
  if (!supported()) return () => {};
  const load = () => {
    voices = readVoices();
    onChange();
  };
  load();
  speechSynthesis.addEventListener('voiceschanged', load);
  return () => speechSynthesis.removeEventListener('voiceschanged', load);
}
