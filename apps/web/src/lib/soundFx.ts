// Zero-dependency Web Audio API arcade sound synthesizer with persisted mute preference.

const SOUND_PREF_KEY = 'quizpilot_sound_enabled';

let audioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) {
    audioCtx = new Ctx();
  }
  if (audioCtx.state === 'suspended') {
    void audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

export function isSoundEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  const stored = window.localStorage.getItem(SOUND_PREF_KEY);
  return stored !== 'false';
}

export function setSoundEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(SOUND_PREF_KEY, enabled ? 'true' : 'false');
}

function playTone(
  freq: number,
  durationSec: number,
  type: OscillatorType = 'sine',
  delaySec = 0,
  volume = 0.08
): void {
  if (!isSoundEnabled()) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  const start = ctx.currentTime + delaySec;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, start);

  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(volume, start + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + durationSec);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(start);
  osc.stop(start + durationSec + 0.02);
}

export const gameSounds = {
  click: () => playTone(520, 0.07, 'triangle', 0, 0.05),
  join: () => {
    playTone(523.25, 0.1, 'triangle', 0, 0.06);
    playTone(659.25, 0.14, 'triangle', 0.07, 0.07);
  },
  correct: () => {
    playTone(523.25, 0.12, 'triangle', 0, 0.08);
    playTone(659.25, 0.12, 'triangle', 0.08, 0.08);
    playTone(783.99, 0.18, 'sine', 0.16, 0.09);
    playTone(1046.5, 0.25, 'sine', 0.24, 0.08);
  },
  wrong: () => {
    playTone(220, 0.16, 'sawtooth', 0, 0.05);
    playTone(174.61, 0.22, 'sawtooth', 0.12, 0.05);
  },
  podium: () => {
    playTone(523.25, 0.12, 'triangle', 0, 0.08);
    playTone(659.25, 0.12, 'triangle', 0.1, 0.08);
    playTone(783.99, 0.14, 'triangle', 0.2, 0.08);
    playTone(1046.5, 0.36, 'triangle', 0.32, 0.1);
  },
};
