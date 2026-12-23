// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let editing = false;
vi.mock('../state/config', () => ({ isEditing: () => editing }));

class FakeUtterance {
  voice: { voiceURI: string } | null = null;
  lang = '';
  volume = 1;
  onend: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly text: string) {}
}

/** Like Chrome: its own queue, and a cancelled utterance reports back later. */
class FakeSpeech extends EventTarget {
  /** Every use of the API, in order. */
  calls: string[] = [];
  spoken: FakeUtterance[] = [];
  voices: { name: string; voiceURI: string; lang: string }[] = [];
  speak(u: FakeUtterance) {
    this.calls.push(`speak:${u.text}`);
    this.spoken.push(u);
  }
  cancel() {
    this.calls.push('cancel');
    const u = this.last();
    setTimeout(() => u.onerror?.(), 5);
  }
  getVoices() {
    this.calls.push('getVoices');
    return this.voices;
  }
  last = () => this.spoken.at(-1)!;
  end = () => this.last().onend?.();
  /** What was said, without the empty unlock utterance. */
  texts = () => this.spoken.map((u) => u.text).filter(Boolean);
}

let speech: FakeSpeech;
let voice: typeof import('./voice');
const fire = (type: string) => window.dispatchEvent(new Event(type));
/** The first gesture, with its empty utterance finished. */
const unlock = () => {
  fire('pointerup');
  speech.end();
};
const setVisible = (v: 'visible' | 'hidden') => {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(v);
  document.dispatchEvent(new Event('visibilitychange'));
};

beforeEach(async () => {
  vi.useFakeTimers();
  speech = new FakeSpeech();
  vi.stubGlobal('speechSynthesis', speech);
  vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance);
  editing = false;
  // A fresh engine each time: being unlocked lasts for the page's life.
  vi.resetModules();
  voice = await import('./voice');
  voice.initVoice();
  voice.setVoiceVolume(70);
});
afterEach(() => {
  voice.setVoiceVolume(0);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('voice engine', () => {
  it('is a no-op without speech synthesis', () => {
    vi.stubGlobal('speechSynthesis', undefined);
    fire('pointerup');
    expect(() => {
      voice.say('a', 'A');
      voice.preview('P', 50);
      voice.watchVoices(() => {})();
    }).not.toThrow();
  });

  it('drops announcements before the first gesture; a finger down is none', () => {
    fire('pointerdown');
    voice.say('a', 'A');
    unlock();
    vi.runAllTimers();
    expect(speech.calls).toEqual(['speak:']);
    voice.say('a', 'A');
    expect(speech.texts()).toEqual(['A']);
    expect(speech.last()).toMatchObject({ volume: 0.7, lang: 'en-US', voice: null });
  });

  it('never touches the API at volume 0, whatever happens', () => {
    voice.setVoiceVolume(0);
    fire('pointerup');
    voice.say('a', 'A');
    voice.preview('Voice volume 0', 0);
    setVisible('hidden');
    vi.runAllTimers();
    expect(speech.calls).toEqual([]);
  });

  it('going to 0 stops the playing one and clears the queue', () => {
    unlock();
    voice.say('a', 'A');
    voice.say('b', 'B');
    voice.setVoiceVolume(0);
    vi.runAllTimers();
    voice.setVoiceVolume(50);
    vi.runAllTimers();
    expect(speech.texts()).toEqual(['A']);
    expect(speech.calls.at(-1)).toBe('cancel');
  });

  it('one at a time: other subjects queue, at most 3, the oldest dropped', () => {
    unlock();
    for (const s of ['a', 'b', 'c', 'd', 'e']) voice.say(s, s);
    expect(speech.texts()).toEqual(['a']);
    for (let i = 0; i < 5; i++) speech.end();
    expect(speech.texts()).toEqual(['a', 'c', 'd', 'e']);
  });

  it('a newer one for the same subject replaces a playing or queued one', () => {
    unlock();
    voice.say('a', 'A1');
    voice.say('b', 'B1');
    voice.say('b', 'B2');
    voice.say('a', 'A2');
    expect(speech.texts()).toEqual(['A1']);
    // Not in the same moment as the cancel; its late error must not end the next one.
    vi.advanceTimersByTime(100);
    expect(speech.texts()).toEqual(['A1', 'B2']);
    vi.advanceTimersByTime(1000);
    expect(speech.texts()).toEqual(['A1', 'B2']);
    speech.end();
    expect(speech.texts()).toEqual(['A1', 'B2', 'A2']);
  });

  it('a late event of a cancelled one does not end its replacement', () => {
    unlock();
    voice.say('a', 'A1');
    const old = speech.last();
    voice.say('a', 'A2');
    vi.advanceTimersByTime(100);
    voice.say('b', 'B');
    old.onend?.();
    old.onerror?.();
    expect(speech.texts()).toEqual(['A1', 'A2']);
  });

  it('the same phrase twice is said once, without a restart', () => {
    unlock();
    voice.say('a', 'A', 400);
    voice.say('a', 'A', 400);
    vi.advanceTimersByTime(400);
    voice.say('a', 'A', 400);
    speech.end();
    vi.runAllTimers();
    expect(speech.calls).toEqual(['speak:', 'speak:A']);
  });

  it('waits for the sound; the newer of two close events is the only one said', () => {
    unlock();
    voice.say('a', 'A1', 400);
    vi.advanceTimersByTime(300);
    expect(speech.texts()).toEqual([]);
    voice.say('a', 'A2', 400);
    vi.advanceTimersByTime(399);
    expect(speech.texts()).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(speech.texts()).toEqual(['A2']);
  });

  it('drop: what waits about a subject is not said, what is being said goes on', () => {
    unlock();
    voice.say('a', 'A');
    voice.say('b', 'B');
    voice.say('c', 'C');
    voice.drop('a');
    voice.drop('b');
    speech.end();
    expect(speech.texts()).toEqual(['A', 'C']);
    expect(speech.calls).not.toContain('cancel');
  });

  it('says nothing older than 30 s', () => {
    unlock();
    voice.say('a', 'A'.repeat(400));
    voice.say('b', 'B');
    vi.advanceTimersByTime(29_000);
    voice.say('c', 'C');
    vi.advanceTimersByTime(1000);
    speech.end();
    expect(speech.last().text).toBe('C');
  });

  it('a lost `end` does not hold the queue up', () => {
    unlock();
    voice.say('a', 'A');
    voice.say('b', 'B');
    vi.advanceTimersByTime(6000);
    expect(speech.calls).toEqual(['speak:', 'speak:A', 'cancel', 'speak:B']);
  });

  it('an unlock utterance that never ends does not hold the first one up', () => {
    fire('pointerup');
    voice.say('a', 'A');
    vi.advanceTimersByTime(100);
    expect(speech.texts()).toEqual(['A']);
  });

  it('hidden: drops, and stops what is playing or waiting', () => {
    unlock();
    voice.say('a', 'A');
    voice.say('b', 'B');
    setVisible('hidden');
    expect(speech.calls.at(-1)).toBe('cancel');
    voice.say('c', 'C');
    setVisible('visible');
    vi.runAllTimers();
    expect(speech.texts()).toEqual(['A']);
  });

  it('edit mode: drops new and waiting ones', () => {
    unlock();
    voice.say('a', 'A', 400);
    editing = true;
    voice.say('b', 'B');
    vi.runAllTimers();
    expect(speech.texts()).toEqual([]);
  });

  it('preview: at the new level and voice, restarted even with the same text', () => {
    speech.voices = [{ name: 'UK', voiceURI: 'uk', lang: 'en_GB' }];
    voice.setVoiceVolume(0);
    voice.preview('P', 40);
    vi.advanceTimersByTime(100);
    expect(speech.last()).toMatchObject({ text: 'P', volume: 0.4, lang: 'en-US' });
    voice.preview('P', 40, 'uk');
    vi.advanceTimersByTime(100);
    expect(speech.last()).toMatchObject({ text: 'P', lang: 'en_GB', voice: { voiceURI: 'uk' } });
    expect(speech.texts()).toEqual(['P', 'P']);
  });

  it('a stored voice the phone no longer has falls back to the default', () => {
    unlock();
    voice.setVoice('gone');
    voice.say('a', 'A');
    expect(speech.last()).toMatchObject({ text: 'A', lang: 'en-US', voice: null });
  });

  it('lists the English voices, also when they arrive late', () => {
    const onChange = vi.fn();
    const off = voice.watchVoices(onChange);
    expect(voice.englishVoices()).toEqual([]);
    const v = (lang: string) => ({ name: lang, voiceURI: lang, lang });
    speech.voices = ['iw_IL', 'en_US', 'en-GB', 'enm'].map(v);
    speech.dispatchEvent(new Event('voiceschanged'));
    expect(voice.englishVoices().map((x) => x.lang)).toEqual(['en_US', 'en-GB']);
    off();
    onChange.mockClear();
    speech.dispatchEvent(new Event('voiceschanged'));
    expect(onChange).not.toHaveBeenCalled();
  });
});
