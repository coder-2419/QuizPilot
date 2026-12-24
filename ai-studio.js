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
  if (root) {
    root.QuizPilotAI = api;
    root.triggerVictoryBurst = api.triggerVictoryBurst;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const AI_CONFIG_KEY = 'quizpilot_ai_provider_v2';
  const AI_CONSENT_KEY = 'quizpilot_ai_consent_v2';
  const AI_DIFF_CACHE_KEY = 'quizpilot_ai_diff_cache_v1';
  const SOUND_PREF_KEY = 'quizpilot_sound_enabled';
  const DEFAULT_OLLAMA_URL = 'http://localhost:11434';
  const DEFAULT_PLATFORM_PROXY_URL = 'https://quizpilot-ai-proxy.quizpilot-api.workers.dev';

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
  // 2. Canvas Confetti Burst (canvas-confetti CDN + Canvas Fallback)
  // ========================================================================
  function triggerVictoryBurst(opts = {}) {
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    if (typeof confetti === 'function') {
      try {
        confetti({
          particleCount: opts.particleCount || 55,
          spread: opts.spread || 65,
          origin: opts.origin || { y: 0.65 },
          colors: opts.colors || ['#FF4655', '#ECE8E1', '#D4A72C']
        });
        return;
      } catch {}
    }
    launchCanvasParticlesFallback(opts.durationMs || 1800);
  }

  function launchCanvasParticlesFallback(durationMs = 2400) {
    if (typeof document === 'undefined' || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const canvas = document.getElementById('confettiCanvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    const colors = ['#FF4655', '#ECE8E1', '#D4A72C'];
    const particles = Array.from({ length: 75 }, () => ({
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

  function launchConfetti(durationMs = 2400) {
    if (typeof confetti === 'function') {
      triggerVictoryBurst({ particleCount: 65, spread: 70, origin: { y: 0.65 } });
      if (durationMs >= 2000) {
        setTimeout(() => {
          triggerVictoryBurst({ particleCount: 45, spread: 55, origin: { x: 0.25, y: 0.6 } });
          triggerVictoryBurst({ particleCount: 45, spread: 55, origin: { x: 0.75, y: 0.6 } });
        }, 220);
      }
      return;
    }
    launchCanvasParticlesFallback(durationMs);
  }

  // ========================================================================
  // 3. AI Provider Configuration (BYOK + Ollama)
  // ========================================================================
  function loadAiConfig() {
    try {
      const sess = JSON.parse(sessionStorage.getItem(AI_CONFIG_KEY) || 'null');
      const pers = JSON.parse(localStorage.getItem(AI_CONFIG_KEY) || 'null');
      const base = sess || pers || {};
      const defaultProv = DEFAULT_PLATFORM_PROXY_URL ? 'platform' : 'none';
      return {
        provider: base.provider || defaultProv, // 'none' | 'platform' | 'gemini' | 'openai' | 'groq' | 'openrouter' | 'ollama'
        model: base.model || '',
        apiKey: (sess?.apiKey || pers?.apiKey || ''),
        ollamaUrl: base.ollamaUrl || DEFAULT_OLLAMA_URL,
        platformUrl: base.platformUrl || DEFAULT_PLATFORM_PROXY_URL,
        rememberKey: Boolean(pers?.apiKey)
      };
    } catch {
      return { provider: DEFAULT_PLATFORM_PROXY_URL ? 'platform' : 'none', model: '', apiKey: '', ollamaUrl: DEFAULT_OLLAMA_URL, platformUrl: DEFAULT_PLATFORM_PROXY_URL, rememberKey: false };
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
      ollamaUrl: String(cfg.ollamaUrl || DEFAULT_OLLAMA_URL).trim(),
      platformUrl: String(cfg.platformUrl || DEFAULT_PLATFORM_PROXY_URL).trim().replace(/\/+$/, '')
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

  async function getFirebaseIdTokenSafe() {
    try {
      const u = typeof firebase !== 'undefined' ? firebase.auth?.()?.currentUser : null;
      if (!u || u.isAnonymous) return '';
      return await u.getIdToken();
    } catch {
      return '';
    }
  }

  async function testPlatformProxy(baseUrl) {
    const clean = String(baseUrl || '').trim().replace(/\/+$/, '');
    if (!clean) return { ok: false, error: 'Enter your Cloudflare Worker proxy URL.' };
    try {
      const res = await fetch(`${clean}/health`, { signal: AbortSignal.timeout(5000) });
      if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
      const json = await res.json();
      return { ok: Boolean(json.ok), providers: json.providers || {} };
    } catch (err) {
      return { ok: false, error: err?.message || 'Cannot reach platform AI proxy.' };
    }
  }

  async function callPlatformEndpoint(path, body, cfg = loadAiConfig()) {
    const base = String(cfg.platformUrl || '').trim().replace(/\/+$/, '');
    if (!base) throw new Error('Platform AI proxy URL is not configured.');
    const token = await getFirebaseIdTokenSafe();
    if (!token) throw new Error('Sign in with a Creator account to use Platform AI.');
    const res = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify(body)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Platform AI error (${res.status})`);
    return data;
  }

  async function callAiProvider(promptSystem, promptUser, cfg = loadAiConfig()) {
    if (!cfg || cfg.provider === 'none') {
      throw new Error('No AI provider connected. Configure Platform AI, BYOK, or Ollama.');
    }

    if (cfg.provider === 'platform') {
      return await callPlatformEndpoint('/ai/assist', { systemPrompt: promptSystem, userPrompt: promptUser }, cfg);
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

  async function testGeminiConnection(apiKey, model = 'gemini-2.5-flash') {
    const cleanKey = String(apiKey || '').trim();
    if (!cleanKey) return { ok: false, error: 'Enter your Gemini API key first.' };
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model || 'gemini-2.5-flash')}?key=${encodeURIComponent(cleanKey)}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(6000) });
      if (!res.ok) {
        const txt = await res.text().catch(() => '');
        return { ok: false, error: `HTTP ${res.status}: ${txt.slice(0, 140)}` };
      }
      const json = await res.json().catch(() => ({}));
      return { ok: true, model: json.name || model };
    } catch (err) {
      return { ok: false, error: err?.message || 'Could not reach Gemini API.' };
    }
  }

  // ========================================================================
  // 4b. Zero-Key Local Study-Note MCQ Synthesizer (Works 100% Offline!)
  // ========================================================================
  function extractKeyFactPairsFromText(rawText) {
    const clean = String(rawText || '').replace(/\r\n?/g, '\n');
    const lines = clean.split('\n').map(l => l.trim()).filter(Boolean);
    const pairs = [];
    const seenTerms = new Set();

    const addPair = (term, def) => {
      const t = String(term || '').replace(/^[\d.)•\-*\s]+/, '').trim();
      const d = String(def || '').trim().replace(/\s+/g, ' ');
      if (t.length < 3 || t.length > 68 || d.length < 18 || d.length > 220) return;
      if (/^(page|unit|chapter|course|teaching|department|note|figure|table|source|example|answer|mcq)\b/i.test(t)) return;
      if (/\b(?:nmit|credits|hours|semester)\b/i.test(t)) return;
      const key = t.toLowerCase();
      if (seenTerms.has(key)) return;
      seenTerms.add(key);
      pairs.push({ term: t, def: d.replace(/[.]+$/, '') });
    };

    for (const line of lines) {
      // Pattern 1: "Term: Definition" or "Term – Definition" or "Term = Definition"
      const colonM = line.match(/^(?:[•\-*]|\d+\.)?\s*([A-Za-z0-9][A-Za-z0-9\s\-/()]{2,55}?)\s*(?::|–|—|=)\s+(.{18,220})$/);
      if (colonM) {
        addPair(colonM[1], colonM[2]);
        continue;
      }
      // Pattern 2: "X is defined as / refers to / means Y"
      const defM = line.match(/^([A-Z][A-Za-z0-9\s\-/]{2,48}?)\s+(?:is defined as|refers to|means|is the)\s+(.{18,210}?)[.;]?$/);
      if (defM) {
        addPair(defM[1], defM[2]);
        continue;
      }
      // Pattern 3: Table row separated by 2+ spaces or tabs: "Term   Meaning..."
      const cols = line.split(/\s{2,}|\t+/).map(c => c.trim()).filter(Boolean);
      if (cols.length >= 2 && cols[0].length >= 3 && cols[0].length <= 48 && cols[1].length >= 18) {
        addPair(cols[0], cols[1]);
      }
    }
    return pairs;
  }

  function generateQuestionsLocal({ topic = '', sourceText = '', count = 10, difficulty = 'medium', subject = 'General', sourceFilename = 'Local Study Notes' }) {
    const pairs = extractKeyFactPairsFromText(sourceText);
    const maxCount = Math.max(1, Math.min(30, Number(count) || 10));
    if (pairs.length < 2) return [];

    const letters = ['a', 'b', 'c', 'd'];
    const out = [];
    for (let i = 0; i < Math.min(maxCount, pairs.length); i++) {
      const target = pairs[i];
      const distractors = [];
      for (let step = 1; distractors.length < 3 && step < pairs.length; step++) {
        const cand = pairs[(i + step * 3) % pairs.length];
        if (cand.term !== target.term && cand.def !== target.def && !distractors.includes(cand.def)) {
          distractors.push(cand.def);
        }
      }
      if (distractors.length < 2) continue;

      const askTerm = i % 3 === 1 && pairs.length >= 4;
      const correctIdx = i % (distractors.length + 1);
      const rawChoices = [...distractors];
      if (askTerm) {
        const termDistractors = [];
        for (let s = 1; termDistractors.length < 3 && s < pairs.length; s++) {
          const c = pairs[(i + s * 2) % pairs.length];
          if (c.term !== target.term && !termDistractors.includes(c.term)) termDistractors.push(c.term);
        }
        if (termDistractors.length < 2) continue;
        const choices = [...termDistractors];
        const cPos = i % (choices.length + 1);
        choices.splice(cPos, 0, target.term);
        out.push({
          tempId: `local_gen_${Date.now()}_${i}`,
          sourceFilename,
          sourcePage: Math.floor(i / 4) + 1,
          type: 'single_mcq',
          stemMd: `Which concept is best described as: "${target.def}"?`,
          options: choices.slice(0, 4).map((txt, idx) => ({ id: letters[idx], textMd: txt })),
          answerKey: { type: 'single_mcq', correctOptionId: letters[cPos] },
          explanationMd: `${target.term}: ${target.def}.`,
          difficulty: ['easy', 'medium', 'hard'].includes(difficulty) ? difficulty : 'medium',
          subject: subject || 'General',
          topic: topic || target.term,
          marks: 1,
          negativeMarks: 0,
          extractionMode: 'local_notes',
          confidence: 0.86,
          warnings: [],
          status: 'pending'
        });
      } else {
        rawChoices.splice(correctIdx, 0, target.def);
        out.push({
          tempId: `local_gen_${Date.now()}_${i}`,
          sourceFilename,
          sourcePage: Math.floor(i / 4) + 1,
          type: 'single_mcq',
          stemMd: `Which statement accurately describes **${target.term}**?`,
          options: rawChoices.slice(0, 4).map((txt, idx) => ({ id: letters[idx], textMd: txt })),
          answerKey: { type: 'single_mcq', correctOptionId: letters[correctIdx] },
          explanationMd: `${target.term}: ${target.def}.`,
          difficulty: ['easy', 'medium', 'hard'].includes(difficulty) ? difficulty : 'medium',
          subject: subject || 'General',
          topic: topic || target.term,
          marks: 1,
          negativeMarks: 0,
          extractionMode: 'local_notes',
          confidence: 0.86,
          warnings: [],
          status: 'pending'
        });
      }
    }
    return out;
  }

  async function extractQuestionsWithGemini({ rawText, sourceFilename = 'Uploaded PDF', defaultSubject = 'General', defaultTopic = 'General', mode = 'extract', existingStems = [] }) {
    const cfg = loadAiConfig();
    if (!cfg || cfg.provider === 'none') {
      return generateQuestionsLocal({
        topic: defaultTopic,
        sourceText: rawText,
        count: 15,
        difficulty: 'medium',
        subject: defaultSubject,
        sourceFilename
      });
    }
    const text = String(rawText || '').trim();
    if (!text) return [];

    const chunkSize = 11000;
    const chunks = [];
    for (let i = 0; i < text.length && chunks.length < 4; i += chunkSize) {
      chunks.push(text.slice(i, i + chunkSize));
    }

    const normSet = new Set((existingStems || []).map(s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 72)).filter(Boolean));
    const collected = [];

    for (let cIdx = 0; cIdx < chunks.length; cIdx++) {
      const chunk = chunks[cIdx];
      const sys = mode === 'extract'
        ? `You are an exact exam-paper extractor. Extract EVERY multiple-choice or short-answer question present in this document chunk, including questions split across page breaks. Preserve original question wording and answer options. Output ONLY valid JSON: { "questions": [ { "type": "single_mcq"|"true_false"|"short_answer", "stemMd": string, "options": [{"id":"a","textMd":"..."},{"id":"b","textMd":"..."},{"id":"c","textMd":"..."},{"id":"d","textMd":"..."}], "answerKey": { "type": "single_mcq", "correctOptionId": "a" }, "explanationMd": string, "difficulty": "easy"|"medium"|"hard", "topic": string } ] }. If no explicit questions exist in this chunk, return { "questions": [] }.`
        : `You are an expert university professor. Generate 8-12 high-yield, unambiguous MCQs strictly grounded in these study notes/tables. Output ONLY valid JSON: { "questions": [ { "type": "single_mcq", "stemMd": string, "options": [{"id":"a","textMd":"..."},{"id":"b","textMd":"..."},{"id":"c","textMd":"..."},{"id":"d","textMd":"..."}], "answerKey": { "type": "single_mcq", "correctOptionId": "a" }, "explanationMd": string, "difficulty": "easy"|"medium"|"hard", "topic": string } ] }.`;

      const usr = `Source file: "${sourceFilename}" (chunk ${cIdx + 1}/${chunks.length})\nSubject: ${defaultSubject || 'General'}\nTopic: ${defaultTopic || 'General'}\n\nTEXT:\n"""\n${chunk}\n"""`;
      const parsed = await callAiProvider(sys, usr, cfg);
      const items = Array.isArray(parsed) ? parsed : (parsed?.questions || []);
      items.forEach((q, idx) => {
        const stem = String(q.stemMd || '').trim();
        if (stem.length < 4) return;
        const norm = stem.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 72);
        if (normSet.has(norm)) return;
        normSet.add(norm);
        collected.push({
          tempId: `gem_${mode}_${Date.now()}_${cIdx}_${idx}`,
          sourceFilename,
          sourcePage: cIdx + 1,
          type: q.type || 'single_mcq',
          stemMd: stem,
          options: Array.isArray(q.options) ? q.options.map((o, k) => ({ id: o.id || ['a', 'b', 'c', 'd'][k] || `o${k}`, textMd: String(o.textMd || o.text || '') })) : [],
          answerKey: q.answerKey || null,
          explanationMd: q.explanationMd || null,
          difficulty: ['easy', 'medium', 'hard'].includes(q.difficulty) ? q.difficulty : 'medium',
          subject: defaultSubject || 'General',
          topic: q.topic || defaultTopic || 'General',
          marks: 1,
          negativeMarks: 0,
          extractionMode: mode === 'extract' ? 'gemini_extract' : 'gemini_notes',
          confidence: 0.92,
          warnings: q.answerKey ? [] : ['missing_answer_key'],
          status: 'pending'
        });
      });
    }
    return collected;
  }

  async function generateQuestionsWithAI({ topic, sourceText, count = 5, difficulty = 'medium', subject = 'General', allowedTypes = ['single_mcq', 'true_false', 'short_answer'] }) {
    const cfg = loadAiConfig();
    if (!cfg || cfg.provider === 'none') {
      return generateQuestionsLocal({ topic, sourceText, count, difficulty, subject, sourceFilename: topic ? `Notes: ${topic}` : 'Local Note Generator' });
    }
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

  function readDiffCache() {
    try { return JSON.parse(localStorage.getItem(AI_DIFF_CACHE_KEY) || '{}'); } catch { return {}; }
  }
  function writeDiffCache(map) {
    try { localStorage.setItem(AI_DIFF_CACHE_KEY, JSON.stringify(map)); } catch {}
  }

  async function classifyQuestionsBatch(questions = []) {
    const list = Array.isArray(questions) ? questions : [];
    if (!list.length) return { results: {}, source: 'none' };

    const cfg = loadAiConfig();
    const cache = readDiffCache();
    const results = {};
    const uncached = [];
    const E = typeof globalThis !== 'undefined' ? globalThis.QuizPilotEngine : null;

    for (const q of list) {
      const id = String(q.id || q.tempId || '');
      const hash = String(q.contentHash || '').trim();
      if (hash && cache[hash]) {
        results[id] = { id, ...cache[hash], cached: true };
      } else {
        uncached.push({
          id,
          contentHash: hash,
          type: q.type || 'single_mcq',
          stemMd: String(q.stemMd || '').slice(0, 600),
          options: q.options || []
        });
      }
    }

    if (uncached.length && cfg.provider !== 'none') {
      try {
        for (let i = 0; i < uncached.length; i += 20) {
          const slice = uncached.slice(i, i + 20);
          let out;
          if (cfg.provider === 'platform') {
            out = await callPlatformEndpoint('/ai/classify', { items: slice }, cfg);
          } else {
            const sys = `Classify each question into difficulty ("easy"|"medium"|"hard"), normalized "topic", "cognitiveLevel" ("recall"|"application"|"analysis"), and short "difficultyReason". Return ONLY JSON: { "classifications": [ { "id": string, "difficulty": "easy"|"medium"|"hard", "topic": string, "cognitiveLevel": string, "difficultyReason": string } ] }.`;
            out = await callAiProvider(sys, JSON.stringify(slice), cfg);
          }
          for (const row of (out?.classifications || [])) {
            const clean = {
              difficulty: ['easy', 'medium', 'hard'].includes(row.difficulty) ? row.difficulty : 'medium',
              topic: String(row.topic || 'General').slice(0, 60),
              cognitiveLevel: row.cognitiveLevel || 'application',
              difficultyReason: String(row.difficultyReason || '').slice(0, 140)
            };
            results[String(row.id)] = { id: String(row.id), ...clean };
            const orig = slice.find(u => u.id === String(row.id));
            if (orig?.contentHash) cache[orig.contentHash] = clean;
          }
        }
        writeDiffCache(cache);
        return { results, source: cfg.provider };
      } catch (_err) {
        // Graceful zero-cost fallback when offline or rate-limited
      }
    }

    for (const q of uncached) {
      if (!results[q.id] && E?.classifyQuestionDifficulty) {
        results[q.id] = { id: q.id, ...E.classifyQuestionDifficulty(q), topic: q.topic || 'General' };
      }
    }
    return { results, source: 'local' };
  }

  async function fetchQuestionsByRequirements({ requirement = '', easyCount = 0, mediumCount = 0, hardCount = 0, types = [], topic = '', candidates = [] }) {
    const cfg = loadAiConfig();
    const E = typeof globalThis !== 'undefined' ? globalThis.QuizPilotEngine : null;
    if (!candidates.length) {
      return { selected: [], selectedIds: [], matchReasons: {}, gapReport: 'No uploaded or bank questions available.', source: 'none' };
    }

    if (cfg.provider !== 'none') {
      try {
        const constraints = { easy: Number(easyCount) || 0, medium: Number(mediumCount) || 0, hard: Number(hardCount) || 0, types, topic };
        let res;
        if (cfg.provider === 'platform') {
          res = await callPlatformEndpoint('/ai/fetch', { requirement, constraints, candidates: candidates.slice(0, 80) }, cfg);
        } else {
          const compact = candidates.slice(0, 80).map(c => ({
            id: c.id || c.tempId,
            type: c.type,
            difficulty: c.difficulty || 'medium',
            topic: c.topic || 'General',
            stem: String(c.stemMd || '').slice(0, 220)
          }));
          const sys = `Select existing candidate IDs matching user requirements without inventing questions. Return JSON: { "selectedIds": [string], "matchReasons": { "<id>": string }, "gapReport": string }.`;
          res = await callAiProvider(sys, JSON.stringify({ requirement, constraints, candidates: compact }), cfg);
        }
        const idSet = new Set((res?.selectedIds || []).map(String));
        const selected = candidates.filter(c => idSet.has(String(c.id || c.tempId)));
        if (selected.length || res?.gapReport) {
          return {
            selected,
            selectedIds: Array.from(idSet),
            matchReasons: res?.matchReasons || {},
            gapReport: res?.gapReport || `Selected ${selected.length} matching questions.`,
            source: cfg.provider
          };
        }
      } catch (_err) {
        // Fall through to deterministic local matcher
      }
    }

    if (E?.fetchQuestionsByRequirementsLocal) {
      const localRes = E.fetchQuestionsByRequirementsLocal({ candidates, requirement, easyCount, mediumCount, hardCount, types, topic });
      return { ...localRes, source: 'local' };
    }
    return { selected: [], selectedIds: [], matchReasons: {}, gapReport: 'Matcher unavailable.', source: 'none' };
  }

  const STOP_WORDS = new Set([
    'the', 'and', 'for', 'are', 'with', 'that', 'this', 'from', 'have', 'has', 'was', 'were',
    'been', 'they', 'their', 'your', 'about', 'which', 'what', 'when', 'where', 'who', 'whom',
    'into', 'onto', 'upon', 'than', 'then', 'only', 'some', 'most', 'each', 'such', 'more',
    'following', 'choose', 'select', 'correct', 'option', 'answer', 'true', 'false', 'none'
  ]);

  function tokenizeMeaningful(text) {
    return String(text || '')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter(w => w.length >= 3 && !STOP_WORDS.has(w));
  }

  function autoAnswerMissingMcqKeysLocal(drafts = [], rawText = '') {
    if (!Array.isArray(drafts) || !drafts.length) return { answeredCount: 0 };
    const chunks = String(rawText || '')
      .split(/(?<=[.!?])\s+|\n+/)
      .map(s => s.trim())
      .filter(s => s.length >= 15);

    // Compute simple document frequency across chunks for rarity weighting
    const chunkTokensList = chunks.map(ch => new Set(tokenizeMeaningful(ch)));
    const docFreq = new Map();
    chunkTokensList.forEach(set => {
      set.forEach(t => docFreq.set(t, (docFreq.get(t) || 0) + 1));
    });
    const tokenWeight = t => {
      const df = docFreq.get(t) || 1;
      return Math.max(1, 3.2 - Math.log2(df));
    };

    const stemsMatch = (a, b) => a === b || (a.length >= 5 && b.length >= 5 && (a.startsWith(b.slice(0, 5)) || b.startsWith(a.slice(0, 5))));

    const scoreDraftWithContext = (d, rawContext) => {
      const isNegativeStem = /\b(not|except|incorrect|false|least|unlike|never)\b/i.test(d.stemMd || '');
      const stemTokens = tokenizeMeaningful(d.stemMd);
      const contextText = String(rawContext || '').toLowerCase();
      const contextTokens = tokenizeMeaningful(contextText);
      const stemAnchors = [
        ...(String(d.stemMd || '').toLowerCase().match(/\b\d+(?:\.\d+)?%?\b/g) || []),
        ...stemTokens.filter(t => t.length >= 5)
      ];

      const optionScores = d.options.map(opt => {
        const optRaw = String(opt.textMd || '').trim();
        const optLower = optRaw.toLowerCase();
        let score = 0;

        if (/\ball of the above\b|\ball of these\b/i.test(optLower)) {
          const othersMatched = d.options.filter(o => o.id !== opt.id && tokenizeMeaningful(o.textMd).some(t => contextText.includes(t))).length;
          return { opt, score: isNegativeStem ? -1 : (othersMatched >= 2 ? 12 : 2), isMeta: true };
        }
        if (/\bnone of the above\b|\bnone of these\b/i.test(optLower)) {
          return { opt, score: 0.5, isMeta: true };
        }
        if (/\bboth\s+[a-d]\s+and\s+[a-d]\b/i.test(optLower)) {
          return { opt, score: isNegativeStem ? 0 : 4, isMeta: true };
        }

        if (contextText && optLower.length >= 3 && contextText.includes(optLower)) {
          score += 10;
          const optIdx = contextText.indexOf(optLower);
          stemAnchors.forEach(anc => {
            const ancIdx = contextText.indexOf(anc);
            if (ancIdx >= 0 && Math.abs(ancIdx - optIdx) <= 45) score += 5;
          });
        }
        const optTokens = tokenizeMeaningful(optRaw);
        optTokens.forEach(t => {
          if (contextText.includes(t) || contextTokens.some(ct => stemsMatch(ct, t))) score += 2.4 * tokenWeight(t);
          if (stemTokens.some(st => stemsMatch(st, t))) score += 0.9;
        });
        return { opt, score, isMeta: false };
      });

      let chosen;
      let confidence = 'high';
      if (isNegativeStem) {
        const nonMeta = optionScores.filter(x => !x.isMeta);
        const pool = nonMeta.length ? nonMeta : optionScores;
        pool.sort((a, b) => a.score - b.score);
        chosen = pool[0];
        if (pool.length > 1 && pool[0].score === pool[1].score) confidence = 'low';
      } else {
        optionScores.sort((a, b) => b.score - a.score);
        chosen = optionScores[0];
        if (!chosen || chosen.score <= 0 || (optionScores[1] && chosen.score - optionScores[1].score < 0.6)) {
          confidence = 'low';
        }
      }
      return { chosen, confidence };
    };

    let answeredCount = 0;
    drafts.forEach(d => {
      if (!d || d.answerKey || !Array.isArray(d.options) || d.options.length < 2) return;
      if (d.type !== 'single_mcq' && d.type !== 'multi_mcq') return;

      const stemTokens = tokenizeMeaningful(d.stemMd);
      const scoredChunks = chunks.map((ch, idx) => {
        const lower = ch.toLowerCase();
        const chSet = chunkTokensList[idx];
        let hits = 0;
        stemTokens.forEach(t => {
          if (lower.includes(t) || Array.from(chSet).some(ct => stemsMatch(ct, t))) {
            hits += tokenWeight(t);
          }
        });
        return { text: ch, lower, hits };
      }).filter(c => c.hits > 0).sort((a, b) => b.hits - a.hits);

      // Keep only top 2 most specific chunks so unrelated adjacent notes don't pollute options
      const topChunks = scoredChunks.slice(0, 2);
      const contextText = topChunks.map(c => c.lower).join(' ');
      const { chosen, confidence } = scoreDraftWithContext(d, contextText);

      if (chosen?.opt) {
        d.type = 'single_mcq';
        d.answerKey = { type: 'single_mcq', correctOptionId: chosen.opt.id };
        d.autoAnswered = true;
        d.autoAnswerConfidence = confidence;
        d.warnings = (Array.isArray(d.warnings) ? d.warnings : []).filter(w => w !== 'missing_answer_key');
        answeredCount++;
      }
    });

    return { answeredCount };
  }

  async function fetchWikipediaSummaryForQuestion(stemText) {
    if (typeof fetch !== 'function') return '';
    const terms = tokenizeMeaningful(stemText).slice(0, 4).join(' ');
    if (!terms) return '';
    try {
      const url = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(terms)}&srlimit=3&utf8=1&format=json&origin=*`;
      const res = await fetch(url, { signal: AbortSignal.timeout(4500) });
      if (!res.ok) return '';
      const json = await res.json();
      const snippets = (json?.query?.search || [])
        .map(s => `${s.title} ${String(s.snippet || '').replace(/<[^>]+>/g, ' ')}`)
        .join(' ');
      return snippets;
    } catch {
      return '';
    }
  }

  async function autoAnswerMissingMcqKeysWithWeb(drafts = []) {
    const targets = (drafts || []).filter(d =>
      d && Array.isArray(d.options) && d.options.length >= 2 && (!d.answerKey || (d.autoAnswered && d.autoAnswerConfidence === 'low'))
    );
    if (!targets.length) return { answeredCount: 0 };

    let upgraded = 0;
    for (const d of targets.slice(0, 15)) {
      const wikiText = (await fetchWikipediaSummaryForQuestion(d.stemMd)).toLowerCase();
      if (!wikiText) continue;
      const isNegativeStem = /\b(not|except|incorrect|false|least|unlike|never)\b/i.test(d.stemMd || '');
      const scored = d.options.map(opt => {
        const optLower = String(opt.textMd || '').trim().toLowerCase();
        const optTokens = tokenizeMeaningful(optLower);
        let score = 0;
        if (optLower.length >= 3 && wikiText.includes(optLower)) score += 10;
        optTokens.forEach(t => { if (wikiText.includes(t)) score += 3; });
        return { opt, score };
      });
      scored.sort((a, b) => (isNegativeStem ? a.score - b.score : b.score - a.score));
      const best = scored[0];
      const second = scored[1];
      if (best && (!second || Math.abs(best.score - second.score) >= 2)) {
        d.type = 'single_mcq';
        d.answerKey = { type: 'single_mcq', correctOptionId: best.opt.id };
        d.autoAnswered = true;
        d.autoAnswerConfidence = 'high';
        d.autoAnswerSource = 'wikipedia';
        d.warnings = (Array.isArray(d.warnings) ? d.warnings : []).filter(w => w !== 'missing_answer_key');
        upgraded++;
      }
    }
    return { answeredCount: upgraded };
  }

  async function autoAnswerMissingMcqKeysWithAI(drafts = [], rawText = '', onProgress = null) {
    const cfg = loadAiConfig();
    if (!cfg || cfg.provider === 'none' || !Array.isArray(drafts) || !drafts.length) {
      return { answeredCount: 0, source: 'local', error: 'No AI provider' };
    }
    const targets = drafts.filter(d => d && Array.isArray(d.options) && d.options.length >= 2 && (!d.answerKey || d.autoAnswered));
    if (!targets.length) return { answeredCount: 0, source: cfg.provider };

    let solved = 0;
    let processed = 0;
    let lastError = '';
    const rawStr = String(rawText || '');
    const rawLines = rawStr.split(/\n+/).filter(line => line.length > 12);
    const BATCH_SIZE = 15;
    const CONCURRENCY = 3;

    const batches = [];
    for (let i = 0; i < targets.length; i += BATCH_SIZE) {
      batches.push(targets.slice(i, i + BATCH_SIZE));
    }

    const solveBatch = async slice => {
      const payload = slice.map((d, idx) => ({
        idx,
        question: d.stemMd,
        options: d.options.map(o => ({ id: o.id, text: o.textMd }))
      }));
      const batchTerms = tokenizeMeaningful(slice.map(s => s.stemMd).join(' ')).slice(0, 12);
      const relevantLines = rawLines
        .filter(line => batchTerms.some(t => line.toLowerCase().includes(t)))
        .slice(0, 18)
        .join('\n')
        .slice(0, 2200);
      const callPromise = callAiProvider(
        'You are an expert university professor solving multiple-choice exam questions. Verify every fact carefully before choosing. Return ONLY valid JSON: {"answers":[{"idx":0,"correctOptionId":"a"}]}. Use ONLY an option id ("a","b","c","d") from the question.',
        `${relevantLines ? `Relevant study notes:\n${relevantLines}\n\n` : ''}Solve these MCQs accurately:\n${JSON.stringify(payload)}`,
        cfg
      );
      const timeoutPromise = new Promise((_, reject) => setTimeout(() => reject(new Error('AI batch timed out (25s)')), 25000));
      const res = await Promise.race([callPromise, timeoutPromise]);
      const list = Array.isArray(res?.answers) ? res.answers : [];
      list.forEach(item => {
        const d = slice[item.idx];
        const cid = String(item.correctOptionId || '').toLowerCase();
        if (d && d.options.some(o => o.id === cid)) {
          d.type = 'single_mcq';
          d.answerKey = { type: 'single_mcq', correctOptionId: cid };
          d.autoAnswered = true;
          d.autoAnswerConfidence = 'high';
          d.autoAnswerSource = res?._provider || (cfg.provider === 'platform' ? 'ai-70b' : cfg.provider);
          d.warnings = (Array.isArray(d.warnings) ? d.warnings : []).filter(w => w !== 'missing_answer_key');
          solved++;
        }
      });
    };

    for (let i = 0; i < batches.length; i += CONCURRENCY) {
      const wave = batches.slice(i, i + CONCURRENCY);
      const results = await Promise.allSettled(wave.map(solveBatch));
      let authAbort = false;
      results.forEach((r, wi) => {
        processed += wave[wi].length;
        if (r.status === 'rejected') {
          lastError = r.reason?.message || 'AI proxy error';
          if (/unauthorized|401|forbidden|403|invalid.*key/i.test(lastError)) authAbort = true;
        }
      });
      if (typeof onProgress === 'function') {
        onProgress({ processed: Math.min(processed, targets.length), total: targets.length, solved });
      }
      if (authAbort && solved === 0) break;
    }
    return { answeredCount: solved, source: cfg.provider, error: lastError };
  }

  const VISION_OCR_PROMPT = [
    'You are a high-precision OCR transcription engine for academic exam papers and study documents.',
    'Transcribe ALL visible text in exact reading order (for 2-column pages, finish the left column top-to-bottom before the right column).',
    'Preserve exact question numbers, option labels (A., B., C., D.), answer keys, units (°C, mg/L, SO2, dB(A)), chemical formulas, and math equations (use $...$ LaTeX only for genuine math expressions).',
    'DO NOT solve questions, DO NOT invent missing options or answer keys, DO NOT paraphrase, and DO NOT skip any line.',
    'Return ONLY strict valid JSON: {"text":"verbatim transcribed text","confidence":95,"hasMarkedAnswers":false}'
  ].join(' ');

  function hasVisionOcrAvailable(cfg = loadAiConfig()) {
    if (!cfg || cfg.provider === 'none' || cfg.provider === 'ollama') return false;
    if (cfg.provider === 'platform') return Boolean(cfg.platformUrl);
    if (['gemini', 'groq', 'openai'].includes(cfg.provider)) return Boolean(cfg.apiKey);
    return false;
  }

  function extractLooseOcrText(raw) {
    const s = String(raw || '').trim();
    if (!s) return '';
    const m = s.match(/"text"\s*:\s*"([\s\S]*?)(?:"\s*,\s*"(?:confidence|hasMarkedAnswers|questions|notes)"|"\s*})/);
    if (m) {
      return m[1].replace(/\\n/g, '\n').replace(/\\r/g, '').replace(/\\t/g, '\t').replace(/\\"/g, '"').replace(/\\\\/g, '\\').trim();
    }
    return s.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
  }

  async function transcribeImageWithVision({ imageDataUrl, page = 1, mode = 'verbatim' }, cfg = loadAiConfig()) {
    if (!hasVisionOcrAvailable(cfg)) {
      throw new Error('No Vision OCR provider available.');
    }
    const cleanUrl = String(imageDataUrl || '').trim();
    const dm = cleanUrl.match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
    if (!dm) throw new Error('Invalid OCR image data URL.');
    const mimeType = dm[1] === 'image/jpg' ? 'image/jpeg' : dm[1];
    const base64Data = dm[2];

    const attemptOnce = async () => {
      if (cfg.provider === 'platform') {
        const base = String(cfg.platformUrl || '').trim().replace(/\/+$/, '');
        const token = await getFirebaseIdTokenSafe();
        if (!token) throw new Error('Sign in with a Creator account to use AI Vision OCR.');
        const res = await fetch(`${base}/ai/ocr`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ imageDataUrl: cleanUrl, page, mode }),
          signal: AbortSignal.timeout(45000)
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          const err = new Error(data.error || `AI Vision OCR HTTP ${res.status}`);
          err.status = res.status;
          throw err;
        }
        return data;
      }

      if (cfg.provider === 'gemini') {
        const model = cfg.model || 'gemini-2.5-flash';
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(cfg.apiKey)}`;
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{
              role: 'user',
              parts: [
                { text: `${VISION_OCR_PROMPT}\nPage ${page}:` },
                { inline_data: { mime_type: mimeType, data: base64Data } }
              ]
            }],
            generationConfig: { responseMimeType: 'application/json', temperature: 0.0, maxOutputTokens: 4096 }
          }),
          signal: AbortSignal.timeout(45000)
        });
        if (!res.ok) {
          const txt = await res.text().catch(() => '');
          const err = new Error(`Gemini Vision HTTP ${res.status}: ${txt.slice(0, 140)}`);
          err.status = res.status;
          throw err;
        }
        const data = await res.json();
        const rawOut = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
        let parsed = null;
        try { parsed = extractJsonPayload(rawOut); } catch { parsed = { text: extractLooseOcrText(rawOut) }; }
        return { text: String(parsed?.text || extractLooseOcrText(rawOut) || '').trim(), confidence: Number(parsed?.confidence) || 95, provider: 'gemini', model };
      }

      const isGroq = cfg.provider === 'groq';
      const endpoint = isGroq ? 'https://api.groq.com/openai/v1/chat/completions' : 'https://api.openai.com/v1/chat/completions';
      const model = cfg.model || (isGroq ? 'meta-llama/llama-4-scout-17b-16e-instruct' : 'gpt-4o-mini');
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.apiKey}` },
        body: JSON.stringify({
          model,
          temperature: 0.0,
          max_tokens: 4096,
          messages: [{
            role: 'user',
            content: [
              { type: 'text', text: `${VISION_OCR_PROMPT}\nPage ${page}:` },
              { type: 'image_url', image_url: { url: cleanUrl } }
            ]
          }]
        }),
        signal: AbortSignal.timeout(45000)
      });
      if (!res.ok) {
        const txt = await res.text().catch(() => '');
        const err = new Error(`${cfg.provider} Vision HTTP ${res.status}: ${txt.slice(0, 140)}`);
        err.status = res.status;
        throw err;
      }
      const data = await res.json();
      const rawOut = data?.choices?.[0]?.message?.content || '';
      let parsed = null;
      try { parsed = extractJsonPayload(rawOut); } catch { parsed = { text: extractLooseOcrText(rawOut) }; }
      return { text: String(parsed?.text || extractLooseOcrText(rawOut) || '').trim(), confidence: Number(parsed?.confidence) || 92, provider: cfg.provider, model };
    };

    try {
      return await attemptOnce();
    } catch (err) {
      if (err?.status === 429 || /429|rate limit/i.test(err?.message || '')) {
        await new Promise(r => setTimeout(r, 1500));
        return await attemptOnce();
      }
      throw err;
    }
  }

  return {
    isSoundEnabled,
    setSoundEnabled,
    gameSounds,
    triggerVictoryBurst,
    launchConfetti,
    loadAiConfig,
    saveAiConfig,
    disconnectAiProvider,
    hasExternalConsent,
    grantExternalConsent,
    getOllamaCorsInstructions,
    testOllamaConnection,
    testPlatformProxy,
    testGeminiConnection,
    hasVisionOcrAvailable,
    transcribeImageWithVision,
    extractQuestionsWithGemini,
    generateQuestionsLocal,
    autoAnswerMissingMcqKeysLocal,
    autoAnswerMissingMcqKeysWithWeb,
    autoAnswerMissingMcqKeysWithAI,
    classifyQuestionsBatch,
    fetchQuestionsByRequirements,
    generateQuestionsWithAI,
    suggestExplanationsAndAuditsWithAI,
    analyzePerformanceWithAI
  };
});
