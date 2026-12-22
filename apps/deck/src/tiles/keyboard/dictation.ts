import { useEffect, useRef, useState } from 'react';

// Voice to text for the keyboard tile: the browser's speech recognition (Chrome on Android:
// `webkitSpeechRecognition`, which needs the microphone permission and Google's speech
// service). The words land in the text field; the user still checks them and sends them.

interface RecognitionResult {
  isFinal: boolean;
  0: { transcript: string };
}
interface RecognitionEvent {
  resultIndex: number;
  results: ArrayLike<RecognitionResult>;
}
interface Recognition {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: RecognitionEvent) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type RecognitionCtor = new () => Recognition;

function recognitionCtor(): RecognitionCtor | undefined {
  const w = window as unknown as {
    SpeechRecognition?: RecognitionCtor;
    webkitSpeechRecognition?: RecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}

/** Fixed, not the phone's language: a Hebrew phone would hear English as "no match". */
const DICTATION_LANG = 'en-US';

const NOT_HEARD = 'Didn’t catch that, try again';

const ERRORS: Record<string, string> = {
  'not-allowed': 'Microphone blocked: allow it for this app',
  'service-not-allowed': 'Voice typing is not available',
  'audio-capture': 'No microphone',
  network: 'Voice typing needs the internet',
  'no-speech': 'Didn’t hear anything',
  'language-not-supported': 'English voice typing is not installed on this phone',
};

/**
 * `onText(text)` is called with the words heard so far (interim, then final), each time
 * with the full phrase of this session, so the caller can show it live.
 */
export function useDictation(onText: (text: string) => void, onError: (msg: string) => void) {
  const [listening, setListening] = useState(false);
  const rec = useRef<Recognition | null>(null);
  const handlers = useRef({ onText, onError });
  useEffect(() => {
    handlers.current = { onText, onError };
  });
  const supported = recognitionCtor() !== undefined;

  useEffect(() => () => rec.current?.abort(), []);

  const stop = () => rec.current?.stop();

  /** Stops at once and drops anything still being recognised. */
  const cancel = () => {
    const r = rec.current;
    if (!r) return;
    r.onresult = r.onerror = r.onend = null;
    rec.current = null;
    setListening(false);
    r.abort();
  };

  const start = () => {
    const Ctor = recognitionCtor();
    if (!Ctor || rec.current) return;
    const r = new Ctor();
    r.lang = DICTATION_LANG;
    r.interimResults = true;
    r.continuous = false;
    // Speech that isn't recognised ends the session with no result and no error: say so.
    let settled = false;
    r.onresult = (e) => {
      let text = '';
      for (let i = 0; i < e.results.length; i++) text += e.results[i]![0].transcript;
      text = text.trim();
      if (!text) return;
      settled = true;
      handlers.current.onText(text);
    };
    r.onerror = (e) => {
      settled = true;
      if (e.error !== 'aborted') handlers.current.onError(ERRORS[e.error] ?? 'Voice typing failed');
    };
    r.onend = () => {
      rec.current = null;
      setListening(false);
      if (!settled) handlers.current.onError(NOT_HEARD);
    };
    rec.current = r;
    setListening(true);
    try {
      r.start();
    } catch {
      rec.current = null;
      setListening(false);
      handlers.current.onError('Voice typing failed');
    }
  };

  return { supported, listening, start, stop, cancel };
}
