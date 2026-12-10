/* ==========================================================================
   QuizPilot Optional AI Studio, Web Audio SFX & Confetti (ai-studio.js)
   - AI is strictly OPTIONAL; app functions 100% manually when disabled.
   - BYOK keys stay strictly inside user's own browser storage (never server-logged).
   - External processing consent required before sending text to cloud providers.
   - Browser-direct Ollama support for zero-cost offline/local AI.
   ========================================================================== */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.QuizPilotAI = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const AI_CONFIG_KEY = 'quizpilot_ai_provider_v2';
  const AI_CONSENT_KEY = 'quizpilot_ai_consent_v2';
  const SOUND_PREF_KEY = 'quizpilot_sound_enabled';
  const DEFAULT_OLLAMA_URL = 'http://localhost:11434';

  // ========================================================================
  // 1. Web Audio Arcade Sound Synthesizer (Zero external assets!)
  // ========================================================================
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
    if (typeof globalThis !== 'undefined' && globalThis.QuizPilotSound) {
      return globalThis.QuizPilotSound.isSoundEnabled();
    }
    try { return localStorage.getItem(SOUND_PREF_KEY) !== 'false'; } catch { return true; }
  }

  function setSoundEnabled(val) {
    if (typeof globalThis !== 'undefined' && globalThis.QuizPilotSound) {
      return globalThis.QuizPilotSound.setSoundEnabled(val);
    }
    try { localStorage.setItem(SOUND_PREF_KEY, val ? 'true' : 'false'); } catch {}
  }

  function playTone(freq, durSec, type = 'sine', delay = 0, vol = 0.08) {
    if (!isSoundEnabled()) return;
    const ctx = getAudioCtx();
    if (!ctx) return;
    try {
      const start = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(vol, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + durSec);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + durSec + 0.02);
    } catch {}
  }

  const Sfx = (typeof globalThis !== 'undefined' && globalThis.QuizPilotSound) || null;
  const gameSounds = {
    click: () => (Sfx ? Sfx.click() : playTone(520, 0.06, 'triangle', 0, 0.05)),
    join: () => (Sfx ? Sfx.join() : (playTone(523.25, 0.1, 'triangle', 0, 0.06), playTone(659.25, 0.14, 'triangle', 0.07, 0.07))),
    correct: c => (Sfx ? Sfx.correct(c) : playTone(783.99, 0.16, 'sine', 0, 0.09)),
    wrong: () => (Sfx ? Sfx.wrong() : playTone(220, 0.16, 'sawtooth', 0, 0.05)),
    podium: () => (Sfx ? Sfx.podium() : playTone(1046.5, 0.36, 'triangle', 0, 0.1)),
    readyLockIn: () => (Sfx ? Sfx.readyLockIn() : playTone(783.99, 0.15, 'triangle', 0, 0.07)),
    saveLoadout: () => (Sfx ? Sfx.saveLoadout() : playTone(987.77, 0.18, 'sine', 0, 0.07)),
    countdownBeep: n => (Sfx ? Sfx.countdownBeep(n) : playTone(n <= 0 ? 880 : 523.25, 0.15, 'triangle', 0, 0.07)),
    levelUp: () => (Sfx ? Sfx.levelUp() : playTone(1046.5, 0.32, 'sine', 0, 0.08)),
    tickUrgent: () => (Sfx ? Sfx.tickUrgent() : playTone(960, 0.04, 'sine', 0, 0.035))
  };

  // ========================================================================
  // 2. Canvas Confetti Burst
  // ========================================================================
  function launchConfetti(durationMs = 2400) {
    if (typeof document === 'undefined' || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const canvas = document.getElementById('confettiCanvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    const colors = ['#ECE8E1', '#FF4655', '#D4A72C', '#22C55E', '#71717A'];
    const particles = Array.from({ length: 90 }, () => ({
      x: Math.random() * canvas.width,
      y: -20 - Math.random() * 140,
      w: 7 + Math.random() * 6,
      h: 4 + Math.random() * 6,
      vx: (Math.random() - 0.5) * 6,
      vy: 3 + Math.random() * 5.5,
      rot: Math.random() * Math.PI * 2,
      vr: (Math.random() - 0.5) * 0.2,
      color: colors[Math.floor(Math.random() * colors.length)]
    }));

    const end = performance.now() + durationMs;
    function frame(now) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      particles.forEach(p => {
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.09;
        p.rot += p.vr;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        ctx.restore();
      });
      if (now < end) requestAnimationFrame(frame);
      else ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    requestAnimationFrame(frame);
  }

  // ========================================================================
  // 3. AI Provider Configuration (BYOK + Ollama)
  // ========================================================================
  function loadAiConfig() {
    try {
      const sess = JSON.parse(sessionStorage.getItem(AI_CONFIG_KEY) || 'null');
      const pers = JSON.parse(localStorage.getItem(AI_CONFIG_KEY) || 'null');
      const base = sess || pers || {};
      return {
        provider: base.provider || 'none', // 'none' | 'gemini' | 'openai' | 'groq' | 'openrouter' | 'ollama'
        model: base.model || '',
        apiKey: (sess?.apiKey || pers?.apiKey || ''),
        ollamaUrl: base.ollamaUrl || DEFAULT_OLLAMA_URL,
        rememberKey: Boolean(pers?.apiKey)
      };
    } catch {
      return { provider: 'none', model: '', apiKey: '', ollamaUrl: DEFAULT_OLLAMA_URL, rememberKey: false };
    }
  }

  function saveAiConfig(cfg) {
    sessionStorage.removeItem(AI_CONFIG_KEY);
    localStorage.removeItem(AI_CONFIG_KEY);
    if (!cfg || cfg.provider === 'none') return;
    const payload = {
      provider: cfg.provider,
      model: String(cfg.model || '').trim(),
      apiKey: String(cfg.apiKey || '').trim(),
      ollamaUrl: String(cfg.ollamaUrl || DEFAULT_OLLAMA_URL).trim()
    };
    if (cfg.rememberKey) {
      localStorage.setItem(AI_CONFIG_KEY, JSON.stringify(payload));
    } else {
      sessionStorage.setItem(AI_CONFIG_KEY, JSON.stringify(payload));
      localStorage.setItem(AI_CONFIG_KEY, JSON.stringify({ ...payload, apiKey: '' }));
    }
  }

  function disconnectAiProvider() {
    sessionStorage.removeItem(AI_CONFIG_KEY);
    localStorage.removeItem(AI_CONFIG_KEY);
  }

  function hasExternalConsent() {
    try { return sessionStorage.getItem(AI_CONSENT_KEY) === 'true'; } catch { return false; }
  }
  function grantExternalConsent() {
    try { sessionStorage.setItem(AI_CONSENT_KEY, 'true'); } catch {}
  }

  function getOllamaCorsInstructions() {
    const origin = (typeof window !== 'undefined' && window.location?.origin) ? window.location.origin : 'http://localhost:5000';
    return {
      origin,
      windows: `$env:OLLAMA_ORIGINS="${origin}"; ollama serve`,
      mac: `launchctl setenv OLLAMA_ORIGINS "${origin}" && ollama serve`,
      linux: `OLLAMA_ORIGINS="${origin}" ollama serve`
    };
  }

  async function testOllamaConnection(baseUrl = DEFAULT_OLLAMA_URL) {
    const clean = String(baseUrl || DEFAULT_OLLAMA_URL).trim().replace(/\/+$/, '');
    try {
      const res = await fetch(`${clean}/api/tags`, { signal: AbortSignal.timeout(5000) });
      if (!res.ok) return { ok: false, models: [], error: `HTTP ${res.status}` };
      const json = await res.json();
      const models = (json.models || []).map(m => m.name || m.model).filter(Boolean);
      return { ok: true, models };
    } catch (err) {
      return {
        ok: false,
        models: [],
        corsBlocked: true,
        error: err?.message || `Cannot reach ${clean}. Check OLLAMA_ORIGINS.`
      };
    }
  }

  function extractJsonPayload(rawText) {
    const cleaned = String(rawText || '').trim()
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/```$/i, '')
      .trim();
    const firstBrace = cleaned.search(/[\[{]/);
    if (firstBrace > 0) return JSON.parse(cleaned.slice(firstBrace));
    return JSON.parse(cleaned);
  }

  async function callAiProvider(promptSystem, promptUser, cfg = loadAiConfig()) {
    if (!cfg || cfg.provider === 'none') {
      throw new Error('No AI provider connected. Configure Gemini/OpenAI/Ollama or continue using QuizPilot manually.');
    }

    if (cfg.provider === 'ollama') {
      const base = (cfg.ollamaUrl || DEFAULT_OLLAMA_URL).replace(/\/+$/, '');
      const model = cfg.model || 'llama3.2';
      const res = await fetch(`${base}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          format: 'json',
          stream: false,
          messages: [
            { role: 'system', content: promptSystem },
            { role: 'user', content: promptUser }
          ]
        })
      });
      if (!res.ok) throw new Error(`Ollama returned HTTP ${res.status}`);
      const data = await res.json();
      return extractJsonPayload(data?.message?.content || data?.response || '{}');
    }

    if (!cfg.apiKey) throw new Error('API key missing for selected cloud AI provider.');

    if (cfg.provider === 'gemini') {
      const model = cfg.model || 'gemini-2.5-flash';
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(cfg.apiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: promptSystem }] },
          contents: [{ role: 'user', parts: [{ text: promptUser }] }],
          generationConfig: { responseMimeType: 'application/json', temperature: 0.35 }
        })
      });
      if (!res.ok) {
        const errTxt = await res.text().catch(() => '');
        throw new Error(`Gemini error (${res.status}): ${errTxt.slice(0, 180)}`);
      }
      const data = await res.json();
      const txt = data?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
      return extractJsonPayload(txt);
    }

    // OpenAI / Groq / OpenRouter compatible endpoint
    const endpointMap = {
      openai: 'https://api.openai.com/v1/chat/completions',
      groq: 'https://api.groq.com/openai/v1/chat/completions',
      openrouter: 'https://openrouter.ai/api/v1/chat/completions'
    };
    const defaultModelMap = {
      openai: 'gpt-4o-mini',
      groq: 'llama-3.3-70b-versatile',
      openrouter: 'google/gemini-2.0-flash-exp:free'
    };
    const res = await fetch(endpointMap[cfg.provider] || endpointMap.openai, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey}`
      },
      body: JSON.stringify({
        model: cfg.model || defaultModelMap[cfg.provider],
        response_format: { type: 'json_object' },
        temperature: 0.35,
        messages: [
          { role: 'system', content: promptSystem },
          { role: 'user', content: promptUser }
        ]
      })
    });
    if (!res.ok) {
      const errTxt = await res.text().catch(() => '');
      throw new Error(`${cfg.provider} error (${res.status}): ${errTxt.slice(0, 180)}`);
    }
    const data = await res.json();
    const content = data?.choices?.[0]?.message?.content || '{}';
    return extractJsonPayload(content);
  }

  async function generateQuestionsWithAI({ topic, sourceText, count = 5, difficulty = 'medium', subject = 'General', allowedTypes = ['single_mcq', 'true_false', 'short_answer'] }) {
    const sys = `You are a rigorous academic assessment author. Output ONLY valid JSON: { "questions": [ { "type": "single_mcq"|"multi_mcq"|"true_false"|"short_answer", "stemMd": string, "options": [{"id":"a","textMd":"..."}, ...], "answerKey": { "type": "...", "correctOptionId"?: "a", "correctOptionIds"?: ["a"], "correctBoolean"?: true, "acceptedAnswers"?: ["..."] }, "explanationMd": string, "difficulty": "easy"|"medium"|"hard", "topic": string, "marks": 1 } ] }. Use $...$ for math LaTeX when helpful. Every question must be factual and unambiguous.`;
    const usr = [
      `Generate ${Math.max(1, Math.min(25, Number(count) || 5))} ${difficulty} difficulty questions for subject "${subject}".`,
      topic ? `Focus topic: ${topic}` : '',
      `Allowed types: ${allowedTypes.join(', ')}.`,
      sourceText ? `Ground questions strictly in this source material excerpt:\n"""\n${String(sourceText).slice(0, 9000)}\n"""` : ''
    ].filter(Boolean).join('\n');

    const parsed = await callAiProvider(sys, usr);
    const items = Array.isArray(parsed) ? parsed : (parsed.questions || []);
    return items.map((q, idx) => ({
      tempId: `ai_${Date.now()}_${idx}`,
      sourceFilename: topic ? `AI: ${topic}` : 'AI Source Studio',
      sourcePage: idx + 1,
      type: q.type || 'single_mcq',
      stemMd: String(q.stemMd || '').trim(),
      options: Array.isArray(q.options) ? q.options.map((o, k) => ({ id: o.id || ['a','b','c','d'][k] || `o${k}`, textMd: String(o.textMd || o.text || '') })) : [],
      answerKey: q.answerKey || null,
      explanationMd: q.explanationMd || null,
      difficulty: ['easy', 'medium', 'hard'].includes(q.difficulty) ? q.difficulty : difficulty,
      subject: subject || 'General',
      topic: q.topic || topic || 'General',
      marks: Number(q.marks) || 1,
      negativeMarks: 0,
      extractionMode: 'ai',
      confidence: 0.9,
      warnings: q.answerKey ? [] : ['missing_answer_key'],
      status: 'pending'
    })).filter(q => q.stemMd.length > 3);
  }

  async function suggestExplanationsAndAuditsWithAI(questions) {
    const sample = (questions || []).slice(0, 12).map(q => ({
      id: q.id || q.tempId,
      stemMd: q.stemMd,
      options: q.options,
      answerKey: q.answerKey
    }));
    const sys = `Audit these quiz questions. Return JSON: { "reviews": [ { "id": string, "suggestedDifficulty": "easy"|"medium"|"hard", "ambiguous": boolean, "ambiguityNote": string, "explanationMd": string } ] }.`;
    const parsed = await callAiProvider(sys, JSON.stringify(sample));
    return parsed?.reviews || [];
  }

  async function analyzePerformanceWithAI(summaryPayload) {
    const sys = `You are a data-grounded learning analyst. Given real quiz & topic performance JSON, return JSON: { "headline": string, "creatorInsights": [string], "weakTopics": [string], "revisionPlan": [string] }. Cite numbers only from the provided data.`;
    return await callAiProvider(sys, JSON.stringify(summaryPayload));
  }

  return {
    isSoundEnabled,
    setSoundEnabled,
    gameSounds,
    launchConfetti,
    loadAiConfig,
    saveAiConfig,
    disconnectAiProvider,
    hasExternalConsent,
    grantExternalConsent,
    getOllamaCorsInstructions,
    testOllamaConnection,
    generateQuestionsWithAI,
    suggestExplanationsAndAuditsWithAI,
    analyzePerformanceWithAI
  };
});
