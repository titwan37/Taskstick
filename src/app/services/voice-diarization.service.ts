// src/app/services/voice-diarization.service.ts
import { Injectable, inject, signal } from '@angular/core';
import { SpeechRecognitionService, SupportedSpeechLang } from './speech-recognition.service';
import { SpeakerSegment } from '../models/taskstick-graph.model';

export interface VoiceConfig {
  remoteFirstLocalFallback: boolean;
  connectTimeoutMs: number;
  language: SupportedSpeechLang;
  autoSpeakReplies: boolean;
  sttEndpoint: string;
  sttModel: string;
  ttsEndpoint: string;
  ttsModel: string;
  ttsVoice: string;
  vadRmsThreshold: number;
  vadSilenceMs: number;
}

export const DEFAULT_VOICE_CONFIG: VoiceConfig = {
  remoteFirstLocalFallback: true,
  connectTimeoutMs: 800,
  language: 'fr-FR',
  autoSpeakReplies: true,
  sttEndpoint: 'http://192.168.192.122:8001/v1/audio/transcriptions',
  sttModel: 'Systran/faster-whisper-large-v3-turbo',
  ttsEndpoint: 'http://192.168.192.122:8880/v1/audio/speech',
  ttsModel: 'kokoro',
  ttsVoice: 'default',
  vadRmsThreshold: 0.018,
  vadSilenceMs: 750
};

const VOICE_CONFIG_KEY = 'taskstick_voice_config';
const URGENT_RE = /\b(urgent|important|critique|imperatif|impératif|attention|ne pas oublier|priorit|deadline|demain)\b/i;

@Injectable({ providedIn: 'root' })
export class VoiceDiarizationService {
  private speechFallback = inject(SpeechRecognitionService);

  readonly config = signal<VoiceConfig>(this.loadConfig());
  readonly isRecording = signal<boolean>(false);
  readonly isSpeaking = signal<boolean>(false);
  readonly audioLevel = signal<number>(0);
  readonly activeSpeakerLabel = signal<string>('Moi');
  readonly activeNodeUsed = signal<string>('Hors-ligne (Web Speech)');
  readonly lastPitchHz = signal<number | undefined>(undefined);
  readonly segments = signal<SpeakerSegment[]>([]);
  readonly lastError = signal<string | null>(null);
  readonly speakerRoster = signal<string[]>(['Moi', 'Interlocuteur 2', 'Famille']);

  private audioCtx: AudioContext | null = null;
  private mediaStream: MediaStream | null = null;
  private processor: ScriptProcessorNode | null = null;
  private pcmBuffer: number[] = [];
  private isSpeechActive = false;
  private silenceSince = 0;
  private utteranceStartMs = 0;
  private sessionStartMs = 0;
  private lastSegmentEndMs = 0;
  private lastSpeakerPitch: number | undefined = undefined;
  private rmsBaseline = 0.012;
  private ttsCancelled = false;
  private activeAudioEl: HTMLAudioElement | null = null;
  private onSegmentCallback: ((seg: SpeakerSegment) => void) | null = null;

  private loadConfig(): VoiceConfig {
    if (typeof localStorage === 'undefined') return { ...DEFAULT_VOICE_CONFIG };
    try {
      const raw = localStorage.getItem(VOICE_CONFIG_KEY);
      return raw ? { ...DEFAULT_VOICE_CONFIG, ...JSON.parse(raw) } : { ...DEFAULT_VOICE_CONFIG };
    } catch {
      return { ...DEFAULT_VOICE_CONFIG };
    }
  }

  updateConfig(patch: Partial<VoiceConfig>): void {
    const next = { ...this.config(), ...patch };
    this.config.set(next);
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(VOICE_CONFIG_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
    }
  }

  addSpeaker(label: string): void {
    const clean = label.trim();
    if (!clean) return;
    if (!this.speakerRoster().includes(clean)) {
      this.speakerRoster.update(list => [...list, clean]);
    }
    this.activeSpeakerLabel.set(clean);
  }

  clearSegments(): void {
    this.segments.set([]);
  }

  /** Starts diarized recording session (Remote-First faster-whisper + Offline Web Speech fallback) */
  async startSession(onSegment?: (seg: SpeakerSegment) => void): Promise<void> {
    if (this.isRecording()) return;
    this.onSegmentCallback = onSegment || null;
    this.lastError.set(null);
    this.sessionStartMs = Date.now();
    this.isRecording.set(true);

    // Quick probe of remote Whisper endpoint; if unreachable, jump straight to Web Speech fallback
    const canTryRemote = !!this.config().sttEndpoint && typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;
    if (canTryRemote) {
      const remoteStarted = await this.startWebAudioCapture();
      if (remoteStarted) {
        this.activeNodeUsed.set('PC2-Nitro / Remote VAD');
        return;
      }
    }

    this.startWebSpeechFallback();
  }

  stopSession(): void {
    this.isRecording.set(false);
    this.audioLevel.set(0);

    if (this.processor) {
      try { this.processor.disconnect(); } catch { /* ignore */ }
      this.processor = null;
    }
    if (this.mediaStream) {
      for (const track of this.mediaStream.getTracks()) track.stop();
      this.mediaStream = null;
    }
    if (this.audioCtx) {
      this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }
    if (this.pcmBuffer.length > 4000) {
      const tail = this.pcmBuffer.splice(0, this.pcmBuffer.length);
      this.dispatchWavChunk(new Float32Array(tail), this.utteranceStartMs || 0);
    }
    this.speechFallback.stop();
  }

  private async startWebAudioCapture(): Promise<boolean> {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const AudioCtxCtor = (window as any).AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtxCtor) return false;

      this.mediaStream = stream;
      this.audioCtx = new AudioCtxCtor();
      if (!this.audioCtx) return false;
      const srcRate = this.audioCtx.sampleRate;
      const source = this.audioCtx.createMediaStreamSource(stream);
      const processor = this.audioCtx.createScriptProcessor(4096, 1, 1);
      this.processor = processor;

      processor.onaudioprocess = (ev) => {
        if (!this.isRecording()) return;
        const input = ev.inputBuffer.getChannelData(0);
        const resampled = this.resampleTo16k(input, srcRate);
        const rms = this.computeRms(resampled);
        this.audioLevel.set(Math.min(1, rms * 10));

        const now = Date.now();
        const cfg = this.config();

        if (rms >= cfg.vadRmsThreshold) {
          if (!this.isSpeechActive) {
            this.isSpeechActive = true;
            this.utteranceStartMs = now - this.sessionStartMs;
          }
          this.silenceSince = 0;
          for (let i = 0; i < resampled.length; i++) this.pcmBuffer.push(resampled[i]);
        } else if (this.isSpeechActive) {
          for (let i = 0; i < resampled.length; i++) this.pcmBuffer.push(resampled[i]);
          if (this.silenceSince === 0) this.silenceSince = now;
          const silenceDur = now - this.silenceSince;
          const maxSamples = 16000 * 12;

          if (silenceDur >= cfg.vadSilenceMs || this.pcmBuffer.length >= maxSamples) {
            const chunk = new Float32Array(this.pcmBuffer.splice(0, this.pcmBuffer.length));
            const startMs = this.utteranceStartMs;
            this.isSpeechActive = false;
            this.silenceSince = 0;
            this.dispatchWavChunk(chunk, startMs);
          }
        }
      };

      source.connect(processor);
      processor.connect(this.audioCtx.destination);
      return true;
    } catch {
      return false;
    }
  }

  private async dispatchWavChunk(samples: Float32Array, startMs: number): Promise<void> {
    const rms = this.computeRms(samples);
    const pitchHz = this.estimatePitchF0(samples, 16000);
    const durationMs = Math.round((samples.length / 16000) * 1000);
    const wavBlob = this.encodeWav16kMono(samples);

    // Heuristic speaker-turn suggestion on pause > 1.2s and F0 shift > 35Hz
    const pauseMs = startMs - this.lastSegmentEndMs;
    if (pitchHz && this.lastSpeakerPitch && pauseMs > 1200 && Math.abs(pitchHz - this.lastSpeakerPitch) > 35) {
      const roster = this.speakerRoster();
      const idx = roster.indexOf(this.activeSpeakerLabel());
      this.activeSpeakerLabel.set(roster[(idx + 1) % roster.length]);
    }
    if (pitchHz) {
      this.lastSpeakerPitch = pitchHz;
      this.lastPitchHz.set(Math.round(pitchHz));
    }

    const cfg = this.config();
    try {
      const form = new FormData();
      form.append('file', wavBlob, 'chunk.wav');
      form.append('model', cfg.sttModel);
      if (cfg.language) form.append('language', cfg.language.slice(0, 2));

      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), Math.max(cfg.connectTimeoutMs, 6000));
      const res = await fetch(cfg.sttEndpoint, { method: 'POST', body: form, signal: controller.signal });
      clearTimeout(t);

      if (res.ok) {
        const data = await res.json();
        const text = String(data?.text || '').trim();
        if (text) {
          this.activeNodeUsed.set('PC2-Nitro Whisper');
          this.commitSegment(text, startMs, durationMs, rms, pitchHz, 'PC2-Nitro Whisper');
        }
        return;
      }
      throw new Error(`HTTP ${res.status}`);
    } catch {
      if (cfg.remoteFirstLocalFallback) {
        this.activeNodeUsed.set('Web Speech (Fallback)');
        this.startWebSpeechFallback();
      } else {
        this.lastError.set('Nœud STT distant injoignable');
      }
    }
  }

  private startWebSpeechFallback(): void {
    if (!this.speechFallback.isSupported()) {
      this.lastError.set('API Web Speech non supportée sur ce navigateur.');
      this.isRecording.set(false);
      return;
    }

    this.activeNodeUsed.set('Web Speech (Offline/Local)');
    this.speechFallback.start(this.config().language, {
      onFinalResult: (transcript: string) => {
        const text = transcript.trim();
        if (text) {
          const now = Date.now() - this.sessionStartMs;
          this.commitSegment(text, now, 2000, 0.04, undefined, 'Web Speech API');
        }
        // Keep continuous dictation loop alive while user has not tapped Stop
        if (this.isRecording()) {
          setTimeout(() => {
            if (this.isRecording()) this.startWebSpeechFallback();
          }, 250);
        }
      },
      onError: (err) => {
        this.lastError.set(err);
      }
    });
  }

  commitManualTranscript(text: string, speaker?: string): SpeakerSegment {
    const seg = this.commitSegment(
      text.trim(),
      Date.now() - this.sessionStartMs,
      1500,
      0.03,
      undefined,
      'Saisie Directe',
      speaker
    );
    return seg;
  }

  private commitSegment(
    transcript: string,
    startMs: number,
    durationMs: number,
    rms: number,
    pitchHz: number | undefined,
    nodeUsed: string,
    speakerOverride?: string
  ): SpeakerSegment {
    const emphasis = rms > this.rmsBaseline * 2.1 || URGENT_RE.test(transcript);
    this.rmsBaseline = this.rmsBaseline * 0.85 + rms * 0.15;
    this.lastSegmentEndMs = startMs + durationMs;

    const seg: SpeakerSegment = {
      id: `seg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      speaker: speakerOverride || this.activeSpeakerLabel(),
      transcript,
      startMs,
      durationMs,
      rms,
      pitchHz: pitchHz ? Math.round(pitchHz) : undefined,
      emphasis,
      nodeUsed
    };

    this.segments.update(list => [...list, seg]);
    this.onSegmentCallback?.(seg);
    return seg;
  }

  // --- SENTENCE-PIPELINED HYBRID TTS ---

  async speakMarkdown(markdown: string): Promise<void> {
    this.stopSpeaking();
    const clean = this.stripMarkdownForSpeech(markdown);
    const sentences = clean.split(/(?<=[.!?])\s+|\n+/).map(s => s.trim()).filter(Boolean);
    if (sentences.length === 0) return;

    this.ttsCancelled = false;
    this.isSpeaking.set(true);
    const cfg = this.config();

    for (const sentence of sentences) {
      if (this.ttsCancelled) break;
      const playedRemote = await this.tryRemoteTts(sentence, cfg);
      if (!playedRemote && !this.ttsCancelled) {
        await this.speakWithBrowserSynthesis(sentence, cfg.language);
      }
    }

    this.isSpeaking.set(false);
  }

  stopSpeaking(): void {
    this.ttsCancelled = true;
    this.isSpeaking.set(false);
    if (this.activeAudioEl) {
      this.activeAudioEl.pause();
      this.activeAudioEl = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try { window.speechSynthesis.cancel(); } catch { /* ignore */ }
    }
  }

  private async tryRemoteTts(text: string, cfg: VoiceConfig): Promise<boolean> {
    if (!cfg.ttsEndpoint) return false;
    try {
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), cfg.connectTimeoutMs);
      const res = await fetch(cfg.ttsEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: cfg.ttsModel,
          input: text,
          voice: cfg.ttsVoice,
          response_format: 'wav'
        }),
        signal: controller.signal
      });
      clearTimeout(t);
      if (!res.ok) return false;
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      await new Promise<void>((resolve) => {
        const audio = new Audio(url);
        this.activeAudioEl = audio;
        audio.onended = () => { URL.revokeObjectURL(url); resolve(); };
        audio.onerror = () => { URL.revokeObjectURL(url); resolve(); };
        audio.play().catch(() => { URL.revokeObjectURL(url); resolve(); });
      });
      return true;
    } catch {
      return false;
    }
  }

  private speakWithBrowserSynthesis(text: string, lang: string): Promise<void> {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = lang;
      utter.onend = () => resolve();
      utter.onerror = () => resolve();
      window.speechSynthesis.speak(utter);
    });
  }

  stripMarkdownForSpeech(md: string): string {
    return (md || '')
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/`[^`]+`/g, ' ')
      .replace(/[#>*_\[\]]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  // --- DSP HELPERS ---

  private computeRms(samples: Float32Array): number {
    if (samples.length === 0) return 0;
    let sum = 0;
    for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
    return Math.sqrt(sum / samples.length);
  }

  private resampleTo16k(input: Float32Array, srcRate: number): Float32Array {
    if (srcRate === 16000) return input;
    const ratio = srcRate / 16000;
    const outLen = Math.max(1, Math.floor(input.length / ratio));
    const out = new Float32Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const idx = Math.min(input.length - 1, Math.floor(i * ratio));
      out[i] = input[idx];
    }
    return out;
  }

  private estimatePitchF0(samples: Float32Array, sampleRate: number): number | undefined {
    const minLag = Math.floor(sampleRate / 350);
    const maxLag = Math.floor(sampleRate / 70);
    if (samples.length < maxLag * 2) return undefined;
    let bestLag = -1;
    let bestCorr = 0;
    for (let lag = minLag; lag <= maxLag; lag++) {
      let corr = 0;
      for (let i = 0; i < maxLag; i++) corr += samples[i] * samples[i + lag];
      if (corr > bestCorr) {
        bestCorr = corr;
        bestLag = lag;
      }
    }
    return bestLag > 0 && bestCorr > 0.01 ? sampleRate / bestLag : undefined;
  }

  encodeWav16kMono(samples: Float32Array): Blob {
    const buffer = new ArrayBuffer(44 + samples.length * 2);
    const view = new DataView(buffer);
    const writeStr = (offset: number, str: string) => {
      for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
    };
    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + samples.length * 2, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, 16000, true);
    view.setUint32(28, 32000, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, samples.length * 2, true);
    let offset = 44;
    for (let i = 0; i < samples.length; i++, offset += 2) {
      const s = Math.max(-1, Math.min(1, samples[i]));
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    }
    return new Blob([buffer], { type: 'audio/wav' });
  }
}
