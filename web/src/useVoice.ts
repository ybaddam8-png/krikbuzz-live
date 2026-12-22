import { useEffect, useRef, useState } from 'react';

// Not in TypeScript's browser types yet. Chrome and Safari still use the webkit name.
interface Recognition {
  lang: string;
  interimResults: boolean;
  onresult: (event: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void;
  onerror: (event: { error: string }) => void;
  onend: () => void;
  start(): void;
  stop(): void;
  abort(): void;
}
type RecognitionClass = new () => Recognition;
const browser = window as unknown as { SpeechRecognition?: RecognitionClass; webkitSpeechRecognition?: RecognitionClass };
const Recognizer = browser.SpeechRecognition ?? browser.webkitSpeechRecognition;

const PROBLEMS: Record<string, string> = {
  'not-allowed': 'The microphone is blocked. Allow it in your browser settings, or type your question.',
  'audio-capture': 'We found no microphone. Type your question instead.',
  'no-speech': "We didn't hear anything. Tap the microphone and try again.",
  network: 'Listening needs an internet connection. Type your question instead.',
};

/** Turns speech into text with the browser's own recogniser. `toggle` is null where there is none. */
export function useVoice(options: { onText: (soFar: string) => void; onDone: (question: string) => void; onProblem: (message: string) => void }) {
  const [listening, setListening] = useState(false);
  const current = useRef<Recognition | null>(null);
  const latest = useRef(options);
  latest.current = options;

  useEffect(() => () => { current.current?.abort(); window.speechSynthesis?.cancel(); }, []);

  function toggle() {
    if (current.current) return current.current.stop(); // a second tap means "that's my question"
    window.speechSynthesis?.cancel(); // do not listen to our own answer
    const recognition = new Recognizer!();
    let heard = '';
    let failed = false;
    recognition.lang = 'en-IN';
    recognition.interimResults = true;
    recognition.onresult = ({ results }) => {
      heard = Array.from(results, (r) => r[0]!.transcript).join('').slice(0, 300);
      latest.current.onText(heard);
    };
    recognition.onerror = ({ error }) => {
      failed = true;
      if (error !== 'aborted') latest.current.onProblem(PROBLEMS[error] ?? "Voice didn't work this time. Type your question instead.");
    };
    recognition.onend = () => {
      current.current = null;
      setListening(false);
      if (!failed && heard.trim()) latest.current.onDone(heard);
    };
    current.current = recognition;
    setListening(true);
    recognition.start();
  }

  return { listening, toggle: Recognizer ? toggle : null };
}

export function speak(text: string) {
  if (!window.speechSynthesis) return; // the answer is on the screen as well
  const words = new SpeechSynthesisUtterance(text);
  words.lang = 'en-IN';
  window.speechSynthesis.speak(words);
}
