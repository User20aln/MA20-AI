// The Web Speech recognition API is not part of TypeScript's DOM lib types
// (only SpeechSynthesis and a few result-list interfaces are), so the pieces
// this module needs are declared locally.
interface SpeechRecognitionEventLike extends Event {
  resultIndex: number;
  results: SpeechRecognitionResultList;
}

interface SpeechRecognitionLike extends EventTarget {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start(): void;
  stop(): void;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: Event) => void) | null;
  onend: (() => void) | null;
}

interface SpeechRecognitionConstructor {
  new (): SpeechRecognitionLike;
}

function getSpeechRecognitionCtor(): SpeechRecognitionConstructor | null {
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export type VoiceCommand =
  | "zoom-in"
  | "zoom-out"
  | "reset"
  | "spin-left"
  | "spin-right"
  | "pulse"
  | "gestures-on"
  | "audio-on";

const COMMAND_PATTERNS: [RegExp, VoiceCommand][] = [
  [/zoom\s*in/i, "zoom-in"],
  [/zoom\s*out/i, "zoom-out"],
  [/\breset\b/i, "reset"],
  [/spin\s*left/i, "spin-left"],
  [/spin\s*right/i, "spin-right"],
  [/\b(pulse|surge|burst)\b/i, "pulse"],
  [/(engage|activate|start)\s*gestures?/i, "gestures-on"],
  [/(engage|activate|start)\s*(audio|mic|microphone)/i, "audio-on"],
];

export interface VoiceCommandCallbacks {
  onCommand(command: VoiceCommand, transcript: string): void;
  /** Fired if the browser doesn't support SpeechRecognition at all. */
  onUnsupported?(): void;
}

export class VoiceCommandListener {
  private recognition: SpeechRecognitionLike | null = null;
  private callbacks: VoiceCommandCallbacks;
  private running = false;

  constructor(callbacks: VoiceCommandCallbacks) {
    this.callbacks = callbacks;
  }

  static isSupported(): boolean {
    return getSpeechRecognitionCtor() !== null;
  }

  start(): void {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      this.callbacks.onUnsupported?.();
      return;
    }
    if (this.recognition) return;

    const recognition = new Ctor();
    recognition.continuous = true;
    recognition.interimResults = false;
    recognition.lang = "en-US";

    recognition.onresult = (event) => {
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        if (!result.isFinal) continue;
        const transcript = result[0]?.transcript ?? "";
        for (const [pattern, command] of COMMAND_PATTERNS) {
          if (pattern.test(transcript)) {
            this.callbacks.onCommand(command, transcript);
            break;
          }
        }
      }
    };

    // Speech recognition sessions end on their own after silence; restart
    // automatically while the listener is still meant to be running.
    recognition.onend = () => {
      if (this.running) recognition.start();
    };
    recognition.onerror = () => {
      // "no-speech" and similar are routine; onend will restart the session.
    };

    this.recognition = recognition;
    this.running = true;
    recognition.start();
  }

  stop(): void {
    this.running = false;
    this.recognition?.stop();
    this.recognition = null;
  }
}
