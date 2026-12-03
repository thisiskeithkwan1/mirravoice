import { AcousticDetails } from '../types';

export function getSupportedMimeType(): string {
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
  ];
  for (const type of candidates) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(type)) {
      return type;
    }
  }
  return '';
}

export async function decodeAudioUrl(ctx: AudioContext, url: string): Promise<AudioBuffer> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to fetch audio (${res.status})`);
  const arr = await res.arrayBuffer();
  return await ctx.decodeAudioData(arr);
}

export function extractWaveformPeaks(buffer: AudioBuffer, barCount = 64): number[] {
  const data = buffer.getChannelData(0);
  const blockSize = Math.max(1, Math.floor(data.length / barCount));
  const peaks: number[] = [];
  let maxPeak = 0.01;
  for (let i = 0; i < barCount; i++) {
    const start = i * blockSize;
    let sumSq = 0;
    const end = Math.min(data.length, start + blockSize);
    for (let j = start; j < end; j++) {
      sumSq += data[j] * data[j];
    }
    const rms = Math.sqrt(sumSq / Math.max(1, end - start));
    peaks.push(rms);
    if (rms > maxPeak) maxPeak = rms;
  }
  return peaks.map((p) => Math.max(0.08, Math.min(1, p / maxPeak)));
}

export async function analyzeRecordedBlob(
  blob: Blob,
  transcript: string
): Promise<{ acoustics: AcousticDetails; metrics: { pacing: number; pauseControl: number; vocalEnergy: number } }> {
  const ctx = new AudioContext();
  try {
    const arr = await blob.arrayBuffer();
    const buffer = await ctx.decodeAudioData(arr);
    const data = buffer.getChannelData(0);
    const sampleRate = buffer.sampleRate;
    const durationSec = Number(buffer.duration.toFixed(1));

    // Compute 50ms frame RMS values
    const frameSamples = Math.floor(sampleRate * 0.05);
    const frameRms: number[] = [];
    for (let i = 0; i < data.length; i += frameSamples) {
      let sum = 0;
      const end = Math.min(data.length, i + frameSamples);
      for (let j = i; j < end; j++) sum += data[j] * data[j];
      frameRms.push(Math.sqrt(sum / Math.max(1, end - i)));
    }

    // Estimate noise floor from 15th percentile RMS
    const sorted = [...frameRms].sort((a, b) => a - b);
    const p15 = sorted[Math.floor(sorted.length * 0.15)] || 0.001;
    const p90 = sorted[Math.floor(sorted.length * 0.9)] || 0.05;
    const noiseFloorDb = Number((20 * Math.log10(Math.max(p15, 1e-5))).toFixed(1));
    const isNoisy = noiseFloorDb > -45;

    // Count deliberate pauses (>= 350ms below dynamic silence threshold)
    const silenceThreshold = Math.max(p15 * 2.2, p90 * 0.12);
    let pauseCount = 0;
    let totalPauseFrames = 0;
    let run = 0;
    for (const rms of frameRms) {
      if (rms < silenceThreshold) {
        run++;
      } else {
        if (run >= 7 && run <= 40) {
          // 0.35s - 2.0s strategic pause
          pauseCount++;
          totalPauseFrames += run;
        }
        run = 0;
      }
    }

    const avgPauseSec = pauseCount > 0 ? Number(((totalPauseFrames * 0.05) / pauseCount).toFixed(2)) : 0;

    // Filler words & WPM
    const words = transcript.trim().split(/\s+/).filter(Boolean);
    const wordCount = words.length || Math.round(durationSec * 2.5);
    const wpm = Math.round((wordCount / Math.max(durationSec, 1)) * 60);
    const fillerRegex = /\b(um|uh|like|basically|actually|you know|sort of|kind of|literally|so yeah)\b/gi;
    const fillerMatches = transcript.match(fillerRegex) || [];
    const fillerCount = fillerMatches.length;

    // Vocal energy dynamic range (variance of active speech frames)
    const activeFrames = frameRms.filter((r) => r >= silenceThreshold);
    const meanActive = activeFrames.reduce((a, b) => a + b, 0) / Math.max(1, activeFrames.length);
    const variance =
      activeFrames.reduce((a, b) => a + (b - meanActive) ** 2, 0) / Math.max(1, activeFrames.length);
    const dynamicRatio = Math.sqrt(variance) / Math.max(meanActive, 1e-4);

    // Scores (0-100)
    const idealWpmDiff = Math.abs(wpm - 142);
    const pacing = Math.max(38, Math.min(92, Math.round(92 - idealWpmDiff * 0.65 - fillerCount * 3)));
    const targetPauses = Math.max(1, Math.round(durationSec / 6));
    const pauseControl = Math.max(
      32,
      Math.min(92, Math.round(52 + Math.min(pauseCount, targetPauses) * 14 - (pauseCount === 0 ? 18 : 0)))
    );
    const vocalEnergy = Math.max(44, Math.min(92, Math.round(54 + Math.min(dynamicRatio, 0.7) * 52)));

    return {
      acoustics: {
        durationSec,
        wpm,
        noiseFloorDb,
        isNoisy,
        fillerCount,
        pauseCount,
        avgPauseSec,
      },
      metrics: { pacing, pauseControl, vocalEnergy },
    };
  } finally {
    await ctx.close();
  }
}

export function playStudioChime() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const gain = ctx.createGain();

    osc1.type = 'sine';
    osc2.type = 'triangle';
    osc1.frequency.setValueAtTime(523.25, now); // C5
    osc2.frequency.setValueAtTime(783.99, now); // G5

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.14, now + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.65);

    osc1.connect(gain);
    osc2.connect(gain);
    gain.connect(ctx.destination);

    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + 0.7);
    osc2.stop(now + 0.7);

    setTimeout(() => ctx.close(), 900);
  } catch {
    // Ignore autoplay errors
  }
}

/**
 * Zero-lag synchronized A/B audio player using preloaded Web Audio API buffers.
 * Switching between 'current' and 'future' swaps gain instantly with zero buffering delay.
 */
export class DualBufferABPlayer {
  private ctx: AudioContext | null = null;
  private currentBuf: AudioBuffer | null = null;
  private futureBuf: AudioBuffer | null = null;
  private currentSource: AudioBufferSourceNode | null = null;
  private futureSource: AudioBufferSourceNode | null = null;
  private currentGain: GainNode | null = null;
  private futureGain: GainNode | null = null;

  private activeTrack: 'current' | 'future' = 'current';
  private isPlaying = false;
  private startTime = 0;
  private offset = 0;
  private rafId: number | null = null;
  private onProgress?: (progress: number, currentTime: number, duration: number) => void;
  private onEnded?: () => void;

  async load(
    currentUrl: string,
    futureUrl: string | null
  ): Promise<{ currentPeaks: number[]; futurePeaks: number[]; duration: number }> {
    this.stop();
    if (!this.ctx || this.ctx.state === 'closed') {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();
    }
    this.currentBuf = await decodeAudioUrl(this.ctx, currentUrl);
    this.futureBuf = futureUrl ? await decodeAudioUrl(this.ctx, futureUrl) : null;

    const currentPeaks = extractWaveformPeaks(this.currentBuf, 64);
    const futurePeaks = this.futureBuf ? extractWaveformPeaks(this.futureBuf, 64) : currentPeaks;
    const duration = Math.max(this.currentBuf.duration, this.futureBuf?.duration ?? 0);
    return { currentPeaks, futurePeaks, duration };
  }

  getDuration(): number {
    if (this.activeTrack === 'future' && this.futureBuf) return this.futureBuf.duration;
    return this.currentBuf?.duration ?? 0;
  }

  setCallbacks(
    onProgress: (progress: number, currentTime: number, duration: number) => void,
    onEnded: () => void
  ) {
    this.onProgress = onProgress;
    this.onEnded = onEnded;
  }

  setActiveTrack(track: 'current' | 'future') {
    this.activeTrack = track;
    if (this.ctx && this.currentGain && this.futureGain) {
      const now = this.ctx.currentTime;
      this.currentGain.gain.cancelScheduledValues(now);
      this.futureGain.gain.cancelScheduledValues(now);
      this.currentGain.gain.setTargetAtTime(track === 'current' ? 1 : 0, now, 0.015);
      this.futureGain.gain.setTargetAtTime(track === 'future' ? 1 : 0, now, 0.015);
    }
  }

  async play(startOffset?: number) {
    if (!this.ctx || !this.currentBuf) return;
    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }

    this.stopSourcesOnly();
    const dur = Math.max(this.currentBuf.duration, this.futureBuf?.duration ?? 0);
    if (typeof startOffset === 'number') {
      this.offset = Math.max(0, Math.min(startOffset, dur - 0.05));
    } else if (this.offset >= dur - 0.1) {
      this.offset = 0;
    }

    this.currentGain = this.ctx.createGain();
    this.futureGain = this.ctx.createGain();
    this.currentGain.gain.value = this.activeTrack === 'current' ? 1 : 0;
    this.futureGain.gain.value = this.activeTrack === 'future' ? 1 : 0;
    this.currentGain.connect(this.ctx.destination);
    this.futureGain.connect(this.ctx.destination);

    if (this.offset < this.currentBuf.duration) {
      this.currentSource = this.ctx.createBufferSource();
      this.currentSource.buffer = this.currentBuf;
      this.currentSource.connect(this.currentGain);
      this.currentSource.start(0, this.offset);
    }

    if (this.futureBuf && this.offset < this.futureBuf.duration) {
      this.futureSource = this.ctx.createBufferSource();
      this.futureSource.buffer = this.futureBuf;
      this.futureSource.connect(this.futureGain);
      this.futureSource.start(0, this.offset);
    }

    this.startTime = this.ctx.currentTime - this.offset;
    this.isPlaying = true;
    this.tick();
  }

  pause() {
    if (!this.isPlaying || !this.ctx) return;
    this.offset = this.ctx.currentTime - this.startTime;
    this.stopSourcesOnly();
    this.isPlaying = false;
  }

  seek(ratio: number) {
    const dur = this.getDuration();
    const target = Math.max(0, Math.min(1, ratio)) * dur;
    this.offset = target;
    if (this.isPlaying) {
      this.play(target);
    } else {
      this.onProgress?.(ratio, target, dur);
    }
  }

  stop() {
    this.stopSourcesOnly();
    this.isPlaying = false;
    this.offset = 0;
  }

  private stopSourcesOnly() {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    try {
      this.currentSource?.stop();
    } catch {}
    try {
      this.futureSource?.stop();
    } catch {}
    this.currentSource = null;
    this.futureSource = null;
  }

  private tick = () => {
    if (!this.isPlaying || !this.ctx) return;
    const elapsed = this.ctx.currentTime - this.startTime;
    const dur = this.getDuration();
    if (elapsed >= dur) {
      this.stop();
      this.onProgress?.(1, dur, dur);
      this.onEnded?.();
      return;
    }
    this.onProgress?.(elapsed / Math.max(dur, 0.1), elapsed, dur);
    this.rafId = requestAnimationFrame(this.tick);
  };

  dispose() {
    this.stop();
    if (this.ctx && this.ctx.state !== 'closed') {
      this.ctx.close();
    }
    this.ctx = null;
  }
}
