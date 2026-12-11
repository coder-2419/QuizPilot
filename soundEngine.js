/* ==========================================================================
   QuizPilot AAA Web Audio Sound Engine (soundEngine.js)
   - Zero external audio files: 100% pure Web Audio API synthesis
   - Persistent mute toggle stored in localStorage
   ========================================================================== */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) {
    root.QuizPilotSound = api;
    root.soundFX = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const SOUND_PREF_KEY = 'quizpilot_sound_enabled';
  const MUTED_PREF_KEY = 'qp_muted';
  let audioCtx = null;

  function getAudioCtx() {
    if (typeof window === 'undefined') return null;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    if (!audioCtx) audioCtx = new Ctx();
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    return audioCtx;
  }

  function isSoundEnabled() {
    try {
      if (localStorage.getItem(MUTED_PREF_KEY) === 'true') return false;
      return localStorage.getItem(SOUND_PREF_KEY) !== 'false';
    } catch {
      return true;
    }
  }

  function setSoundEnabled(val) {
    try {
      localStorage.setItem(SOUND_PREF_KEY, val ? 'true' : 'false');
      localStorage.setItem(MUTED_PREF_KEY, val ? 'false' : 'true');
    } catch {}
    return isSoundEnabled();
  }

  function toggleSound() {
    const next = !isSoundEnabled();
    setSoundEnabled(next);
    if (next) click();
    return next;
  }

  function toggleMute() {
    const nextEnabled = toggleSound();
    return !nextEnabled;
  }

  function isMuted() {
    return !isSoundEnabled();
  }

  function tone(freq, durSec, type = 'sine', delay = 0, vol = 0.06, slideTo = null) {
    if (!isSoundEnabled()) return;
    const ctx = getAudioCtx();
    if (!ctx) return;
    try {
      const start = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, start);
      if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, start + durSec);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + durSec);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + durSec + 0.02);
    } catch {}
  }

  function hover() { tone(740, 0.025, 'sine', 0, 0.015, 880); }
  function click() { tone(520, 0.055, 'triangle', 0, 0.06, 680); }
  function tabSwitch() {
    tone(523.25, 0.06, 'sine', 0, 0.055, 659.25);
    tone(783.99, 0.09, 'sine', 0.045, 0.055);
  }
  function emote() {
    tone(587.33, 0.06, 'triangle', 0, 0.055);
    tone(880, 0.1, 'sine', 0.05, 0.065);
  }
  function join() {
    tone(440, 0.09, 'triangle', 0, 0.055, 587.33);
    tone(659.25, 0.14, 'sine', 0.06, 0.065);
  }
  function readyLockIn() {
    tone(145, 0.08, 'sawtooth', 0, 0.06, 82);
    tone(320, 0.07, 'square', 0.04, 0.035, 640);
    tone(783.99, 0.16, 'triangle', 0.09, 0.065, 1046.5);
  }
  function unready() { tone(420, 0.09, 'triangle', 0, 0.04, 240); }
  function saveLoadout() {
    tone(523.25, 0.09, 'triangle', 0, 0.055);
    tone(659.25, 0.09, 'triangle', 0.06, 0.06);
    tone(987.77, 0.22, 'sine', 0.12, 0.07);
  }
  function countdownBeep(stepNum) {
    if (stepNum <= 0) {
      tone(220, 0.18, 'sawtooth', 0, 0.055, 110);
      tone(880, 0.28, 'triangle', 0, 0.09, 1320);
      return;
    }
    tone(stepNum === 1 ? 698.46 : 523.25, 0.14, 'triangle', 0, 0.07);
  }
  function tickUrgent() { tone(960, 0.04, 'sine', 0, 0.035, 760); }
  function correct(combo = 1) {
    const shift = Math.min(Number(combo) || 1, 6) * 28;
    tone(523.25 + shift, 0.1, 'triangle', 0, 0.065);
    tone(659.25 + shift, 0.1, 'triangle', 0.065, 0.07);
    tone(783.99 + shift, 0.15, 'sine', 0.13, 0.075);
    tone(1046.5 + shift, 0.22, 'sine', 0.19, 0.075);
  }
  function wrong() {
    tone(215, 0.14, 'sawtooth', 0, 0.045, 165);
    tone(160, 0.2, 'sawtooth', 0.1, 0.045, 120);
  }
  function levelUp() {
    tone(392.0, 0.12, 'triangle', 0, 0.065);
    tone(523.25, 0.12, 'triangle', 0.09, 0.07);
    tone(659.25, 0.14, 'triangle', 0.18, 0.075);
    tone(783.99, 0.16, 'sine', 0.27, 0.08);
    tone(1046.5, 0.36, 'sine', 0.36, 0.09);
  }
  function podium() {
    tone(392.0, 0.12, 'triangle', 0, 0.07);
    tone(523.25, 0.12, 'triangle', 0.1, 0.075);
    tone(659.25, 0.14, 'triangle', 0.2, 0.075);
    tone(783.99, 0.18, 'triangle', 0.3, 0.08);
    tone(1046.5, 0.42, 'sine', 0.4, 0.095);
  }

  // Auto-attach subtle hover & click audio to interactive game buttons/cards
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    let lastHoverTarget = null;
    let lastHoverMs = 0;
    document.addEventListener('mouseover', e => {
      const target = e.target && e.target.closest ? e.target.closest('button, .hud-card, .tb-quiz-row, .arena-tile, .aaa-wardrobe-tile') : null;
      if (!target || target === lastHoverTarget || target.disabled) return;
      const now = Date.now();
      if (now - lastHoverMs < 45) return;
      lastHoverTarget = target;
      lastHoverMs = now;
      hover();
    }, true);
    document.addEventListener('mouseout', e => {
      if (lastHoverTarget && e.target === lastHoverTarget) lastHoverTarget = null;
    }, true);
  }

  return {
    isSoundEnabled,
    isEnabled: isSoundEnabled,
    isMuted,
    setSoundEnabled,
    setEnabled: setSoundEnabled,
    toggleSound,
    toggleMute,
    toggle: toggleSound,
    hover,
    click,
    tabSwitch,
    emote,
    join,
    readyLockIn,
    unready,
    saveLoadout,
    countdownBeep,
    tickUrgent,
    correct,
    wrong,
    levelUp,
    podium
  };
});
