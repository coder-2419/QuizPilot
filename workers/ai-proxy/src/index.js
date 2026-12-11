/**
 * QuizPilot Owner-Side Zero-Cost AI Proxy (Cloudflare Worker)
 * - Runs on Cloudflare Workers Free Plan (100k req/day, no paid bindings)
 * - Holds owner GEMINI_API_KEY / GROQ_API_KEY secrets safely off the client
 * - Verifies Firebase Auth ID tokens via Google JWKS + Web Crypto RS256
 * - Caches question difficulty classifications by contentHash in Edge Cache
 */

const JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const MAX_BODY_BYTES = 32768;

function getCorsHeaders(request, env) {
  const origin = request.headers.get('Origin') || '';
  const allowed = String(env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin);
  const allowOrigin = (allowed.includes(origin) || isLocal) ? origin : (allowed[0] || 'https://quizpilot-2419.web.app');
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Vary': 'Origin'
  };
}

function jsonResponse(data, status, cors) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...cors }
  });
}

function base64UrlToUint8Array(b64u) {
  const b64 = b64u.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (b64u.length % 4)) % 4);
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

async function verifyFirebaseIdToken(token, projectId) {
  const pid = String(projectId || 'quizpilot-2419').trim();
  const parts = String(token || '').split('.');
  if (parts.length !== 3) throw new Error('Malformed token');
  const [hdrB64, payB64, sigB64] = parts;
  const header = JSON.parse(new TextDecoder().decode(base64UrlToUint8Array(hdrB64)));
  const payload = JSON.parse(new TextDecoder().decode(base64UrlToUint8Array(payB64)));

  if (header.alg !== 'RS256' || !header.kid) throw new Error('Invalid token header');
  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.aud !== pid && payload.aud !== '254644420114') {
    throw new Error(`Token audience mismatch (got ${payload.aud})`);
  }
  if (payload.iss !== `https://securetoken.googleapis.com/${pid}` && payload.iss !== 'https://securetoken.googleapis.com/254644420114') {
    throw new Error(`Token issuer mismatch (got ${payload.iss})`);
  }
  if (!payload.sub || (payload.exp || 0) <= nowSec) throw new Error('Token expired');

  const jwksRes = await fetch(JWKS_URL, { cf: { cacheTtl: 3600, cacheEverything: true } });
  if (!jwksRes.ok) throw new Error('Failed to fetch Firebase JWKS');
  const jwks = await jwksRes.json();
  const jwk = (jwks.keys || []).find(k => k.kid === header.kid);
  if (!jwk) throw new Error('Signing key not found');

  const cryptoKey = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify']
  );
  const valid = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    cryptoKey,
    base64UrlToUint8Array(sigB64),
    new TextEncoder().encode(`${hdrB64}.${payB64}`)
  );
  if (!valid) throw new Error('Invalid signature');
  return payload;
}

function parseJsonFromModel(raw) {
  const cleaned = String(raw || '').trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```$/i, '')
    .trim();
  const startObj = cleaned.indexOf('{');
  const startArr = cleaned.indexOf('[');
  let start = -1;
  let end = -1;
  if (startObj >= 0 && (startArr < 0 || startObj < startArr)) {
    start = startObj;
    end = cleaned.lastIndexOf('}');
  } else if (startArr >= 0) {
    start = startArr;
    end = cleaned.lastIndexOf(']');
  }
  const slice = start >= 0 && end > start ? cleaned.slice(start, end + 1) : cleaned;
  return JSON.parse(slice);
}

async function callUpstreamFreeLlm(systemPrompt, userPrompt, env) {
  // 1. Primary: Google AI Studio Free Tier (Gemini Flash Lite / Flash)
  if (env.GEMINI_API_KEY) {
    const model = env.GEMINI_MODEL || 'gemini-2.5-flash';
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
        generationConfig: { responseMimeType: 'application/json', temperature: 0.25 }
      })
    });
    if (res.ok) {
      const data = await res.json();
      const parsed = parseJsonFromModel(data?.candidates?.[0]?.content?.parts?.[0]?.text || '{}');
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) parsed._provider = 'gemini';
      return parsed;
    }
    if (!env.GROQ_API_KEY && !env.AI) {
      throw new Error(`Upstream AI unavailable (${res.status})`);
    }
  }

  // 2. Failover: Groq Free Tier
  if (env.GROQ_API_KEY) {
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${env.GROQ_API_KEY}`
      },
      body: JSON.stringify({
        model: env.GROQ_MODEL || 'llama-3.3-70b-versatile',
        response_format: { type: 'json_object' },
        temperature: 0.25,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt }
        ]
      })
    });
    if (res.ok) {
      const data = await res.json();
      return parseJsonFromModel(data?.choices?.[0]?.message?.content || '{}');
    }
    if (!env.AI) throw new Error(`Groq fallback error (${res.status})`);
  }

  // 3. Built-In Cloudflare Workers AI (70B open-weights primary, 8B fallback — zero external API key needed)
  if (env.AI && typeof env.AI.run === 'function') {
    const modelsToTry = env.WORKERS_AI_MODEL
      ? [env.WORKERS_AI_MODEL]
      : ['@cf/meta/llama-3.3-70b-instruct-fp8-fast', '@cf/meta/llama-3.1-8b-instruct'];
    for (const modelId of modelsToTry) {
      try {
        const aiOut = await env.AI.run(modelId, {
          messages: [
            { role: 'system', content: `${systemPrompt} Return ONLY strict valid JSON with no markdown or extra commentary.` },
            { role: 'user', content: userPrompt }
          ],
          temperature: 0.1,
          max_tokens: 1800
        });
        const text = typeof aiOut?.response === 'string'
          ? aiOut.response
          : (aiOut?.response ? JSON.stringify(aiOut.response) : (aiOut?.result?.response || ''));
        if (text) return parseJsonFromModel(text);
      } catch (_err) {
        // Try next Workers AI model
      }
    }
  }

  throw new Error('No AI provider or Workers AI binding configured on proxy.');
}

async function handleClassify(body, env) {
  const items = Array.isArray(body?.items) ? body.items.slice(0, 20) : [];
  if (!items.length) return { classifications: [] };

  const cache = caches.default;
  const cachedMap = {};
  const uncached = [];

  for (const item of items) {
    const id = String(item.id || '');
    const hash = String(item.contentHash || '').trim();
    if (hash) {
      const cacheKey = new Request(`https://cache.quizpilot.internal/classify/${encodeURIComponent(hash)}`);
      const hit = await cache.match(cacheKey);
      if (hit) {
        const val = await hit.json();
        cachedMap[id] = { ...val, id, cached: true };
        continue;
      }
    }
    uncached.push({
      id,
      contentHash: hash,
      type: item.type || 'single_mcq',
      stemMd: String(item.stemMd || '').slice(0, 600),
      options: (item.options || []).slice(0, 6).map(o => String(o.textMd || o || '').slice(0, 120))
    });
  }

  if (uncached.length) {
    const sys = `You are an academic exam classifier. Classify each question into difficulty ("easy"|"medium"|"hard"), normalized "topic" (2-4 words), "cognitiveLevel" ("recall"|"application"|"analysis"), and concise "difficultyReason" (<=12 words). Return ONLY JSON: { "classifications": [ { "id": string, "difficulty": "easy"|"medium"|"hard", "topic": string, "cognitiveLevel": "recall"|"application"|"analysis", "difficultyReason": string } ] }.`;
    const parsed = await callUpstreamFreeLlm(sys, JSON.stringify(uncached), env);
    for (const row of (parsed.classifications || [])) {
      const clean = {
        id: String(row.id || ''),
        difficulty: ['easy', 'medium', 'hard'].includes(row.difficulty) ? row.difficulty : 'medium',
        topic: String(row.topic || 'General').slice(0, 60),
        cognitiveLevel: ['recall', 'application', 'analysis'].includes(row.cognitiveLevel) ? row.cognitiveLevel : 'application',
        difficultyReason: String(row.difficultyReason || '').slice(0, 140)
      };
      cachedMap[clean.id] = clean;
      const orig = uncached.find(u => u.id === clean.id);
      if (orig?.contentHash) {
        const cacheKey = new Request(`https://cache.quizpilot.internal/classify/${encodeURIComponent(orig.contentHash)}`);
        await cache.put(cacheKey, new Response(JSON.stringify(clean), { headers: { 'Cache-Control': 'max-age=604800' } }));
      }
    }
  }

  return { classifications: items.map(it => cachedMap[String(it.id)]).filter(Boolean) };
}

async function handleFetch(body, env) {
  const requirement = String(body?.requirement || '').slice(0, 500);
  const constraints = body?.constraints || {};
  const candidates = Array.isArray(body?.candidates) ? body.candidates.slice(0, 80) : [];
  if (!candidates.length) return { selectedIds: [], matchReasons: {}, gapReport: 'No candidate questions provided.' };

  const compact = candidates.map(c => ({
    id: c.id,
    type: c.type,
    difficulty: c.difficulty || 'medium',
    topic: c.topic || 'General',
    stem: String(c.stemMd || '').slice(0, 220)
  }));

  const sys = `You select existing questions from candidates to satisfy user requirements WITHOUT inventing or rewriting questions. Respect exact requested counts for easy/medium/hard and topic/type constraints when possible, and report any shortfall honestly in gapReport. Return ONLY JSON: { "selectedIds": [string], "matchReasons": { "<id>": string }, "gapReport": string }.`;
  const usr = JSON.stringify({ requirement, constraints, candidates: compact });
  return await callUpstreamFreeLlm(sys, usr, env);
}

async function handleAssist(body, env) {
  const sys = String(body?.systemPrompt || 'Return ONLY valid JSON.').slice(0, 2000);
  const usr = String(body?.userPrompt || '').slice(0, 14000);
  if (!usr) throw new Error('Prompt cannot be empty.');
  return await callUpstreamFreeLlm(sys, usr, env);
}

export default {
  async fetch(request, env) {
    const cors = getCorsHeaders(request, env);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

    const url = new URL(request.url);
    if (url.pathname === '/health' && request.method === 'GET') {
      return jsonResponse({
        ok: true,
        providers: { gemini: Boolean(env.GEMINI_API_KEY), groq: Boolean(env.GROQ_API_KEY) }
      }, 200, cors);
    }

    if (request.method !== 'POST') {
      return jsonResponse({ error: 'Method not allowed' }, 405, cors);
    }

    const authHeader = request.headers.get('Authorization') || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token) return jsonResponse({ error: 'Authentication required' }, 401, cors);

    try {
      const claims = await verifyFirebaseIdToken(token, env.FIREBASE_PROJECT_ID || 'quizpilot-2419');
      if (claims.firebase?.sign_in_provider === 'anonymous') {
        return jsonResponse({ error: 'Creator sign-in required for platform AI' }, 403, cors);
      }
    } catch (err) {
      return jsonResponse({ error: `Unauthorized: ${err.message}` }, 401, cors);
    }

    const rawText = await request.text();
    if (rawText.length > MAX_BODY_BYTES) {
      return jsonResponse({ error: 'Payload too large (max 32KB)' }, 413, cors);
    }

    let body;
    try { body = JSON.parse(rawText || '{}'); } catch {
      return jsonResponse({ error: 'Invalid JSON body' }, 400, cors);
    }

    try {
      if (url.pathname === '/ai/classify') return jsonResponse(await handleClassify(body, env), 200, cors);
      if (url.pathname === '/ai/fetch') return jsonResponse(await handleFetch(body, env), 200, cors);
      if (url.pathname === '/ai/assist') return jsonResponse(await handleAssist(body, env), 200, cors);
      return jsonResponse({ error: 'Not found' }, 404, cors);
    } catch (err) {
      const status = String(err.message || '').includes('429') ? 429 : 502;
      return jsonResponse({ error: err.message || 'AI proxy error' }, status, cors);
    }
  }
};
