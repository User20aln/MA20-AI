import type { AudioLevels } from "./orbScene";

export interface AudioReactorCallbacks {
  onLevels(levels: AudioLevels): void;
}

const FFT_SIZE = 1024;
const SMOOTHING = 0.6;

/**
 * Pulls live microphone frequency energy via the Web Audio API and reports
 * bass/mid/treble bands (0..1 each) once per animation frame.
 */
export class AudioReactor {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private analyser: AnalyserNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private data: Uint8Array<ArrayBuffer> | null = null;
  private rafId = 0;
  private running = false;
  private callbacks: AudioReactorCallbacks;

  constructor(callbacks: AudioReactorCallbacks) {
    this.callbacks = callbacks;
  }

  async start(): Promise<void> {
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    this.ctx = new AudioContext();
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = FFT_SIZE;
    this.analyser.smoothingTimeConstant = SMOOTHING;
    this.source = this.ctx.createMediaStreamSource(this.stream);
    this.source.connect(this.analyser);
    this.data = new Uint8Array(new ArrayBuffer(this.analyser.frequencyBinCount));

    this.running = true;
    this.loop();
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.rafId);
    this.source?.disconnect();
    this.analyser?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
    void this.ctx?.close();
    this.ctx = null;
    this.stream = null;
    this.analyser = null;
    this.source = null;
    this.data = null;
  }

  private loop = () => {
    if (!this.running) return;
    this.rafId = requestAnimationFrame(this.loop);
    if (!this.analyser || !this.data) return;

    this.analyser.getByteFrequencyData(this.data);
    const bins = this.data.length;
    // Rough perceptual split of the spectrum — not Hz-accurate, but plenty
    // for a reactive visual effect.
    const bassEnd = Math.floor(bins * 0.08);
    const midEnd = Math.floor(bins * 0.35);

    this.callbacks.onLevels({
      bass: this.bandAverage(0, bassEnd),
      mid: this.bandAverage(bassEnd, midEnd),
      treble: this.bandAverage(midEnd, bins),
    });
  };

  private bandAverage(from: number, to: number): number {
    if (!this.data || to <= from) return 0;
    let sum = 0;
    for (let i = from; i < to; i++) sum += this.data[i];
    return sum / (to - from) / 255;
  }
}
