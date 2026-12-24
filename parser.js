/* ==========================================================================
   QuizPilot Core Engine (parser.js)
   Pure deterministic document parsing, OMML->LaTeX, PDF multi-column layout,
   OCR integration, duplicate detection, stratified pool sampling, and grading.
   Works directly in browsers (window.QuizPilotEngine) & Node (module.exports).
   ========================================================================== */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.QuizPilotEngine = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MAX_IMPORT_FILE_BYTES = 50 * 1024 * 1024;
  const LEGACY_DOC_GUIDANCE =
    'Legacy binary .doc files (Word 97-2003 OLE2) cannot be read directly in-browser. Please save/export as .docx or .pdf in Word, LibreOffice, or Google Docs and re-upload.';

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function escapeAttr(str) {
    return escapeHtml(str).replace(/`/g, '&#96;');
  }

  function sanitizeInput(str, maxLen = 2000) {
    return String(str ?? '')
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
      .trim()
      .slice(0, maxLen);
  }

  function sanitizeImageDataUrl(url) {
    const raw = String(url ?? '').trim();
    if (!raw || raw.length > 2000000) return '';
    return /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(raw) ? raw : '';
  }

  function escapeCsvCell(value) {
    const raw = String(value ?? '');
    const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
    if (/[",\r\n]/.test(safe)) {
      return `"${safe.replace(/"/g, '""')}"`;
    }
    return safe;
  }

  // ========================================================================
  // 1. Safe Math + Lightweight Markdown Renderer (KaTeX + XSS-safe Escaping)
  // ========================================================================
  function renderKatexExpr(expr, displayMode) {
    const k = typeof katex !== 'undefined' ? katex : null;
    if (k && typeof k.renderToString === 'function') {
      try {
        return k.renderToString(expr.trim(), {
          displayMode: Boolean(displayMode),
          throwOnError: false,
          strict: false,
          output: 'htmlAndMathml'
        });
      } catch (_err) {
        return `<code>${escapeHtml(expr)}</code>`;
      }
    }
    return displayMode
      ? `<div class="math-fallback"><code>$$${escapeHtml(expr)}$$</code></div>`
      : `<code>$${escapeHtml(expr)}$</code>`;
  }

  function renderMathHtml(source, inline = false) {
    const text = String(source ?? '');
    if (!text) return '';

    const tokens = [];
    const codeTokens = [];

    // Protect inline code spans first
    let work = text.replace(/`([^`\n]+)`/g, (_m, code) => {
      const idx = codeTokens.push(`<code>${escapeHtml(code)}</code>`) - 1;
      return `@@QPCODE_${idx}@@`;
    });

    // Display math $$...$$ or \[...\]
    work = work.replace(/\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]/g, (_m, a, b) => {
      const html = renderKatexExpr(a ?? b ?? '', true);
      const idx = tokens.push(html) - 1;
      return `@@QPMATH_${idx}@@`;
    });

    // Inline math $...$ or \(...\)
    work = work.replace(/(^|[^\\])\$(?!\s)([^$\n]+?)(?<!\s)\$|\\\((.+?)\\\)/g, (_m, lead, a, b) => {
      if (b !== undefined) {
        const idx = tokens.push(renderKatexExpr(b, false)) - 1;
        return `@@QPMATH_${idx}@@`;
      }
      const idx = tokens.push(renderKatexExpr(a, false)) - 1;
      return `${lead || ''}@@QPMATH_${idx}@@`;
    });

    // Escape all remaining HTML text strictly
    let escaped = escapeHtml(work);

    // Lightweight safe inline formatting (**bold**, *italic*)
    escaped = escaped
      .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
      .replace(/\*([^*\n]+)\*/g, '<em>$1</em>');

    if (!inline) {
      escaped = escaped.replace(/\n/g, '<br>');
    }

    escaped = escaped.replace(/@@QPMATH_(\d+)@@/g, (_m, i) => tokens[Number(i)] || '');
    escaped = escaped.replace(/@@QPCODE_(\d+)@@/g, (_m, i) => codeTokens[Number(i)] || '');
    return escaped;
  }

  // ========================================================================
  // 2. Magic Byte & File Format Validation
  // ========================================================================
  function startsWithBytes(bytes, prefix, offset = 0) {
    if (!bytes || bytes.length < offset + prefix.length) return false;
    for (let i = 0; i < prefix.length; i++) {
      if (bytes[offset + i] !== prefix[i]) return false;
    }
    return true;
  }

  function getFileExtension(name) {
    const idx = String(name || '').lastIndexOf('.');
    return idx >= 0 ? String(name).slice(idx).toLowerCase() : '';
  }

  function detectMimeFromMagicBytes(bytes, filenameHint) {
    if (!bytes || bytes.length === 0) return null;
    if (startsWithBytes(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) return 'application/pdf';
    if (startsWithBytes(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
    if (startsWithBytes(bytes, [0xff, 0xd8, 0xff])) return 'image/jpeg';
    if (startsWithBytes(bytes, [0x52, 0x49, 0x46, 0x46], 0) && startsWithBytes(bytes, [0x57, 0x45, 0x42, 0x50], 8)) {
      return 'image/webp';
    }
    if (startsWithBytes(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) return 'application/msword';
    if (
      startsWithBytes(bytes, [0x50, 0x4b, 0x03, 0x04]) ||
      startsWithBytes(bytes, [0x50, 0x4b, 0x05, 0x06]) ||
      startsWithBytes(bytes, [0x50, 0x4b, 0x07, 0x08])
    ) {
      const ext = getFileExtension(filenameHint);
      if (!ext || ext === '.docx') return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
      return 'application/zip';
    }
    const ext = getFileExtension(filenameHint);
    if (ext === '.json') return 'application/json';
    if (ext === '.csv') return 'text/csv';
    if (ext === '.txt' || ext === '.md') return 'text/plain';
    return null;
  }

  function validateImportFile(fileMeta) {
    const size = Number(fileMeta?.size ?? fileMeta?.bytes?.byteLength ?? 0);
    const name = String(fileMeta?.name || '');
    const ext = getFileExtension(name);
    const declared = String(fileMeta?.type || '').split(';')[0].trim().toLowerCase();

    if (size <= 0) {
      return { ok: false, errorCode: 'EMPTY_FILE', errorMessage: 'File is empty (0 bytes).' };
    }
    if (size > MAX_IMPORT_FILE_BYTES) {
      return { ok: false, errorCode: 'FILE_TOO_LARGE', errorMessage: 'File exceeds the 50 MB import limit.' };
    }
    if (ext === '.doc' || declared === 'application/msword') {
      return { ok: false, detectedMime: 'application/msword', errorCode: 'LEGACY_DOC_UNSUPPORTED', errorMessage: LEGACY_DOC_GUIDANCE };
    }

    const bytes = fileMeta?.bytes instanceof Uint8Array ? fileMeta.bytes : null;
    if (bytes) {
      const detected = detectMimeFromMagicBytes(bytes, name);
      if (detected === 'application/msword') {
        return { ok: false, detectedMime: detected, errorCode: 'LEGACY_DOC_UNSUPPORTED', errorMessage: LEGACY_DOC_GUIDANCE };
      }
      if (!detected) {
        return {
          ok: false,
          errorCode: 'UNSUPPORTED_FILE_TYPE',
          errorMessage: 'Unrecognized file format. Supported: PDF, DOCX, PNG, JPG/JPEG, WEBP, TXT, CSV, JSON.'
        };
      }
      return { ok: true, detectedMime: detected };
    }

    const extMap = {
      '.pdf': 'application/pdf',
      '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.webp': 'image/webp',
      '.txt': 'text/plain',
      '.md': 'text/plain',
      '.csv': 'text/csv',
      '.json': 'application/json'
    };
    const resolved = extMap[ext] || (declared || null);
    if (!resolved) {
      return {
        ok: false,
        errorCode: 'UNSUPPORTED_FILE_TYPE',
        errorMessage: `Unsupported file "${name}". Supported: PDF, DOCX, PNG, JPEG, WEBP, TXT, CSV, JSON.`
      };
    }
    return { ok: true, detectedMime: resolved };
  }

  // ========================================================================
  // 3. Content Hashing (Canonical Question Text) & Duplicate Detection
  // ========================================================================
  function normalizeTextForHash(text) {
    return String(text || '')
      .normalize('NFKC')
      .toLowerCase()
      .replace(/\r\n?/g, '\n')
      .replace(/\s+/g, ' ')
      .replace(/[`*_~]/g, '')
      .trim();
  }

  const SHA256_K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ];

  function rotr32(v, n) {
    return (v >>> n) | (v << (32 - n));
  }

  function sha256HexSync(str) {
    const enc = new TextEncoder().encode(String(str || ''));
    const bitLen = enc.length * 8;
    const paddedLen = Math.ceil((enc.length + 9) / 64) * 64;
    const padded = new Uint8Array(paddedLen);
    padded.set(enc);
    padded[enc.length] = 0x80;
    const view = new DataView(padded.buffer);
    view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
    view.setUint32(paddedLen - 4, bitLen >>> 0, false);

    const h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    const w = new Uint32Array(64);
    for (let off = 0; off < paddedLen; off += 64) {
      for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4, false);
      for (let i = 16; i < 64; i++) {
        const s0 = rotr32(w[i - 15], 7) ^ rotr32(w[i - 15], 18) ^ (w[i - 15] >>> 3);
        const s1 = rotr32(w[i - 2], 17) ^ rotr32(w[i - 2], 19) ^ (w[i - 2] >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
      }
      let [a, b, c, d, e, f, g, hh] = h;
      for (let i = 0; i < 64; i++) {
        const S1 = rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25);
        const ch = (e & f) ^ (~e & g);
        const t1 = (hh + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
        const S0 = rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (S0 + maj) >>> 0;
        hh = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      h[0] = (h[0] + a) >>> 0; h[1] = (h[1] + b) >>> 0; h[2] = (h[2] + c) >>> 0; h[3] = (h[3] + d) >>> 0;
      h[4] = (h[4] + e) >>> 0; h[5] = (h[5] + f) >>> 0; h[6] = (h[6] + g) >>> 0; h[7] = (h[7] + hh) >>> 0;
    }
    return h.map(v => v.toString(16).padStart(8, '0')).join('');
  }

  function computeContentHashSync(question) {
    const stem = normalizeTextForHash(typeof question === 'string' ? question : question.stemMd);
    const type = normalizeTextForHash(typeof question === 'string' ? '' : question.type);
    const opts = Array.isArray(question?.options)
      ? question.options.map(o => normalizeTextForHash(typeof o === 'string' ? o : o.textMd)).filter(Boolean)
      : [];
    return sha256HexSync([type, stem, ...opts].join('\u001f'));
  }

  function buildCharNgrams(text, n = 3) {
    const clean = normalizeTextForHash(text);
    const set = new Set();
    if (!clean) return set;
    if (clean.length <= n) {
      set.add(clean);
      return set;
    }
    for (let i = 0; i <= clean.length - n; i++) {
      set.add(clean.slice(i, i + n));
    }
    return set;
  }

  function jaccardSimilarity(setA, setB) {
    if (!setA.size && !setB.size) return 1;
    if (!setA.size || !setB.size) return 0;
    let intersection = 0;
    for (const v of setA) {
      if (setB.has(v)) intersection++;
    }
    return intersection / (setA.size + setB.size - intersection);
  }

  function scanDuplicates(questions, similarityThreshold = 0.82) {
    const list = Array.isArray(questions) ? questions : [];
    const prepared = list.map(q => ({
      id: q.id || q.tempId,
      hash: q.contentHash || computeContentHashSync(q),
      ngrams: buildCharNgrams(`${q.stemMd || ''} ${(q.options || []).map(o => o.textMd || '').join(' ')}`, 3)
    }));

    const matches = [];
    let exactCount = 0;
    let nearCount = 0;

    for (let i = 0; i < prepared.length; i++) {
      for (let j = i + 1; j < prepared.length; j++) {
        const a = prepared[i];
        const b = prepared[j];
        if (a.hash === b.hash) {
          exactCount++;
          matches.push({ questionIdA: a.id, questionIdB: b.id, reason: 'exact_hash', similarity: 1 });
        } else {
          const sim = jaccardSimilarity(a.ngrams, b.ngrams);
          if (sim >= similarityThreshold) {
            nearCount++;
            matches.push({
              questionIdA: a.id,
              questionIdB: b.id,
              reason: 'ngram_similarity',
              similarity: Math.round(sim * 100) / 100
            });
          }
        }
      }
    }

    return { totalScanned: list.length, exactCount, nearCount, matches };
  }

  // ========================================================================
  // 4. PDF Multi-Column Reading-Order Reconstruction
  // ========================================================================
  function pdfJsItemsToLayoutItems(items) {
    const out = [];
    for (const item of items || []) {
      if (typeof item.str !== 'string' || !item.str.length) continue;
      const tr = item.transform || [1, 0, 0, 1, 0, 0];
      const x = Number(tr[4] ?? 0);
      const y = Number(tr[5] ?? 0);
      const rawH = Number(item.height ?? 0);
      const scaleY = Math.hypot(Number(tr[2] ?? 0), Number(tr[3] ?? 11));
      const height = rawH > 0 ? rawH : scaleY > 0 ? scaleY : 11;
      const width = Math.max(0, Number(item.width ?? item.str.length * (height * 0.5)));
      out.push({ str: item.str, x, y, width, height });
    }
    return out;
  }

  function computeMedian(values, fallback) {
    if (!values.length) return fallback;
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  }

  function joinRowItems(items, medianHeight) {
    if (!items.length) return '';
    const sorted = [...items].sort((a, b) => a.x - b.x);
    let out = sorted[0].str;
    let prevEnd = sorted[0].x + sorted[0].width;
    const spaceThreshold = Math.max(1.5, medianHeight * 0.16);
    const wideGapThreshold = Math.max(12, medianHeight * 1.35);

    for (let i = 1; i < sorted.length; i++) {
      const cur = sorted[i];
      const gap = cur.x - prevEnd;
      if (gap > wideGapThreshold) {
        out = `${out.trimEnd()}   ${cur.str.trimStart()}`;
      } else if (!out.endsWith(' ') && !cur.str.startsWith(' ') && gap > spaceThreshold) {
        out = `${out} ${cur.str}`;
      } else {
        out = `${out}${cur.str}`;
      }
      prevEnd = Math.max(prevEnd, cur.x + cur.width);
    }
    return out.replace(/\s+$/g, '').trimStart();
  }

  function groupIntoVisualRows(items, yTolerance, topDown) {
    const sorted = [...items].sort((a, b) => {
      const dy = topDown ? a.y - b.y : b.y - a.y;
      if (Math.abs(dy) > yTolerance) return dy;
      return a.x - b.x;
    });
    const rows = [];
    for (const item of sorted) {
      const last = rows[rows.length - 1];
      if (last && Math.abs(item.y - last.y) <= yTolerance) {
        last.items.push(item);
        last.minX = Math.min(last.minX, item.x);
        last.maxX = Math.max(last.maxX, item.x + item.width);
        last.y = (last.y * (last.items.length - 1) + item.y) / last.items.length;
      } else {
        rows.push({ y: item.y, minX: item.x, maxX: item.x + item.width, items: [item] });
      }
    }
    return rows;
  }

  function isOptionPairRow(row, gx) {
    if (!row || !row.items || row.items.length < 2) return false;
    const leftItems = row.items.filter(i => i.x + i.width / 2 <= gx);
    const rightItems = row.items.filter(i => i.x + i.width / 2 > gx);
    if (!leftItems.length || !rightItems.length) return false;
    const leftText = leftItems.map(i => i.str).join(' ').trim();
    const rightText = rightItems.map(i => i.str).join(' ').trim();
    const optStartRe = /^(?:\(?([A-Ha-h])\)|([A-Ha-h])\.(?:\s|$)|([A-Ha-h])\s*[:\-]\s+)/;
    const lm = leftText.match(optStartRe);
    const rm = rightText.match(optStartRe);
    if (!lm || !rm) return false;
    const li = labelToOptionIndex(lm[1] || lm[2] || lm[3]);
    const ri = labelToOptionIndex(rm[1] || rm[2] || rm[3]);
    return li !== null && ri !== null && ri === li + 1;
  }

  function detectTwoColumnGutter(rows, minX, maxX) {
    const span = maxX - minX;
    if (rows.length < 3 || span < 120) {
      return { gutterX: null, multiColumnUncertain: false };
    }
    const searchMin = minX + span * 0.3;
    const searchMax = minX + span * 0.7;
    const step = Math.max(4, span / 70);
    let bestScore = -Infinity;
    let bestGx = null;
    let bestDual = 0;
    let bestCrossRatio = 1;
    let bestMinGap = 0;

    for (let gx = searchMin; gx <= searchMax; gx += step) {
      let dualRows = 0;
      let leftOnly = 0;
      let rightOnly = 0;
      let crossing = 0;
      let minGap = Infinity;
      let bodyCount = 0;

      for (const row of rows) {
        let hasLeft = false;
        let hasRight = false;
        let crosses = false;
        let crossingItem = null;
        let leftMax = -Infinity;
        let rightMin = Infinity;

        for (const item of row.items) {
          const end = item.x + item.width;
          if (item.x < gx - 4 && end > gx + 4) {
            crosses = true;
            crossingItem = item;
            break;
          }
          if (end <= gx + 4) {
            hasLeft = true;
            leftMax = Math.max(leftMax, end);
          } else {
            hasRight = true;
            rightMin = Math.min(rightMin, item.x);
          }
        }

        if (crosses && crossingItem) {
          const isWide =
            crossingItem.width > span * 0.52 &&
            crossingItem.x < gx - 24 &&
            crossingItem.x + crossingItem.width > gx + 24;
          if (!isWide) {
            crossing++;
            bodyCount++;
          }
        } else if (isOptionPairRow(row, gx)) {
          // Option grids (e.g. "A) ...   B) ...") on 1-column exams should not trigger 2-column splitting
          continue;
        } else if (hasLeft && hasRight) {
          bodyCount++;
          const gap = rightMin - leftMax;
          if (gap >= 6) {
            dualRows++;
            minGap = Math.min(minGap, gap);
          } else {
            crossing++;
          }
        } else if (hasLeft) {
          leftOnly++;
          bodyCount++;
        } else if (hasRight) {
          rightOnly++;
          bodyCount++;
        }
      }

      if (dualRows >= 2 || (leftOnly >= 2 && rightOnly >= 2)) {
        const crossRatio = crossing / Math.max(1, bodyCount);
        const score = dualRows * 12 + Math.min(leftOnly, rightOnly) * 4 - crossing * 25;
        if (score > bestScore) {
          bestScore = score;
          bestGx = gx;
          bestDual = dualRows;
          bestCrossRatio = crossRatio;
          bestMinGap = minGap === Infinity ? 0 : minGap;
        }
      }
    }

    if (bestGx === null || bestCrossRatio > 0.35) {
      return {
        gutterX: null,
        multiColumnUncertain: bestDual >= 3 && bestCrossRatio <= 0.48
      };
    }

    return {
      gutterX: bestGx,
      multiColumnUncertain: bestCrossRatio > 0.1 || (bestMinGap > 0 && bestMinGap < 14)
    };
  }

  function reconstructPdfReadingOrder(rawItems, options = {}) {
    const nonEmpty = (rawItems || []).filter(i => i.str && i.str.trim().length > 0);
    if (!nonEmpty.length) {
      return { text: '', columnCount: 1, multiColumnUncertain: false };
    }
    const topDown = options.coordinateOrigin === 'top_down';
    const medianH = computeMedian(nonEmpty.map(i => i.height).filter(h => h > 0), 11);
    const rows = groupIntoVisualRows(nonEmpty, Math.max(3, medianH * 0.45), topDown);
    const minX = Math.min(...nonEmpty.map(i => i.x));
    const maxX = Math.max(...nonEmpty.map(i => i.x + i.width));
    const span = Math.max(1, maxX - minX);
    const gutter = detectTwoColumnGutter(rows, minX, maxX);

    if (gutter.gutterX === null) {
      return {
        text: rows.map(r => joinRowItems(r.items, medianH)).join('\n'),
        columnCount: 1,
        multiColumnUncertain: gutter.multiColumnUncertain
      };
    }

    const gx = gutter.gutterX;
    const outLines = [];
    let leftBand = [];
    let rightBand = [];

    const flushBand = () => {
      for (const items of leftBand) outLines.push(joinRowItems(items, medianH));
      for (const items of rightBand) outLines.push(joinRowItems(items, medianH));
      leftBand = [];
      rightBand = [];
    };

    for (const row of rows) {
      const crossingItem = row.items.find(i => i.x < gx - 4 && i.x + i.width > gx + 4);
      const isWide =
        crossingItem &&
        crossingItem.width > span * 0.52 &&
        crossingItem.x < gx - 24 &&
        crossingItem.x + crossingItem.width > gx + 24;
      if (isWide || isOptionPairRow(row, gx)) {
        flushBand();
        outLines.push(joinRowItems(row.items, medianH));
        continue;
      }
      const left = [];
      const right = [];
      for (const item of row.items) {
        if (item.x + item.width / 2 <= gx) left.push(item);
        else right.push(item);
      }
      if (left.length) leftBand.push(left);
      if (right.length) rightBand.push(right);
    }
    flushBand();

    return {
      text: outLines.join('\n'),
      columnCount: 2,
      multiColumnUncertain: gutter.multiColumnUncertain
    };
  }

  // ========================================================================
  // 5. Lightweight XML Parser & Word OMML (<m:oMath>) -> LaTeX Converter
  // ========================================================================
  function decodeXmlEntities(raw) {
    return String(raw || '').replace(/&(lt|gt|amp|quot|apos|nbsp|ndash|mdash|lsquo|rsquo|ldquo|rdquo|deg|times|divide|minus|plusmn|rarr|le|ge|ne|#\d+|#x[0-9a-fA-F]+);/gi, (_m, ent) => {
      switch (ent.toLowerCase()) {
        case 'lt': return '<';
        case 'gt': return '>';
        case 'amp': return '&';
        case 'quot': return '"';
        case 'apos': return "'";
        case 'nbsp': return ' ';
        case 'ndash': return '–';
        case 'mdash': return '—';
        case 'lsquo': return '‘';
        case 'rsquo': return '’';
        case 'ldquo': return '“';
        case 'rdquo': return '”';
        case 'deg': return '°';
        case 'times': return '×';
        case 'divide': return '÷';
        case 'minus': return '−';
        case 'plusmn': return '±';
        case 'rarr': return '→';
        case 'le': return '≤';
        case 'ge': return '≥';
        case 'ne': return '≠';
        default: {
          const cp = ent.toLowerCase().startsWith('#x') ? parseInt(ent.slice(2), 16) : parseInt(ent.slice(1), 10);
          return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
        }
      }
    });
  }

  const decodeHtmlEntities = decodeXmlEntities;

  function normalizeExtractedText(raw) {
    return decodeHtmlEntities(String(raw || ''))
      .replace(/[\u200B-\u200D\u2060\uFEFF]/g, '')
      .replace(/\u00A0/g, ' ');
  }

  function parseXmlFragment(xml) {
    const root = { type: 'element', name: '__root__', attrs: {}, children: [], text: '' };
    const stack = [root];
    const regex = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<\/([^\s>]+)\s*>|<([^\s/>]+)([^>]*?)(\/?)>/g;
    let last = 0;
    let m;
    while ((m = regex.exec(xml)) !== null) {
      if (m.index > last) {
        const chunk = decodeXmlEntities(xml.slice(last, m.index));
        if (chunk) stack[stack.length - 1].children.push({ type: 'text', name: '#text', attrs: {}, children: [], text: chunk });
      }
      last = regex.lastIndex;
      if (m[1] !== undefined) {
        stack[stack.length - 1].children.push({ type: 'text', name: '#text', attrs: {}, children: [], text: m[1] });
      } else if (m[2] !== undefined) {
        for (let i = stack.length - 1; i >= 1; i--) {
          if (stack[i].name === m[2]) {
            stack.length = i;
            break;
          }
        }
      } else if (m[3] !== undefined) {
        const attrs = {};
        const attrRegex = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
        let am;
        while ((am = attrRegex.exec(m[4] || '')) !== null) {
          attrs[am[1]] = decodeXmlEntities(am[2] ?? am[3] ?? '');
        }
        const node = { type: 'element', name: m[3], attrs, children: [], text: '' };
        stack[stack.length - 1].children.push(node);
        if (m[5] !== '/') stack.push(node);
      }
    }
    if (last < xml.length) {
      const tail = decodeXmlEntities(xml.slice(last));
      if (tail) stack[stack.length - 1].children.push({ type: 'text', name: '#text', attrs: {}, children: [], text: tail });
    }
    return root;
  }

  const UNICODE_MATH_MAP = {
    '×': '\\times ', '÷': '\\div ', '±': '\\pm ', '≤': '\\le ', '≥': '\\ge ', '≠': '\\ne ',
    '≈': '\\approx ', '∞': '\\infty ', 'π': '\\pi ', 'θ': '\\theta ', 'α': '\\alpha ', 'β': '\\beta ',
    'γ': '\\gamma ', 'δ': '\\delta ', 'Δ': '\\Delta ', 'λ': '\\lambda ', 'μ': '\\mu ', 'σ': '\\sigma ',
    'Σ': '\\Sigma ', 'Ω': '\\Omega ', '→': '\\to ', '⇒': '\\Rightarrow ', '·': '\\cdot ', '−': '-'
  };

  const mapMathUnicode = t => Array.from(String(t || '')).map(ch => UNICODE_MATH_MAP[ch] ?? ch).join('');
  const findDirectChild = (node, name) => node?.children?.find(c => c.type === 'element' && c.name === name);
  const findDirectChildren = (node, name) => (node?.children || []).filter(c => c.type === 'element' && c.name === name);
  const getAttr = (node, name) => node?.attrs?.[name] ?? node?.attrs?.[name.replace(/^.*:/, '')];

  function renderOmmlNode(node, unparsedTags) {
    if (!node) return '';
    if (node.type === 'text') return mapMathUnicode(node.text);
    const n = node.name;
    if (/Pr$/.test(n)) return '';
    const renderKids = (t = node) => (t.children || []).map(c => renderOmmlNode(c, unparsedTags)).join('');

    switch (n) {
      case '__root__':
      case 'm:oMathPara':
      case 'm:oMath':
      case 'm:r':
      case 'm:e':
      case 'm:num':
      case 'm:den':
      case 'm:sup':
      case 'm:sub':
      case 'm:deg':
      case 'm:lim':
      case 'm:fName':
        return renderKids();
      case 'm:t':
      case 'w:t':
        return mapMathUnicode((node.children || []).map(c => (c.type === 'text' ? c.text : renderOmmlNode(c, unparsedTags))).join(''));
      case 'm:f': {
        const num = renderOmmlNode(findDirectChild(node, 'm:num'), unparsedTags).trim();
        const den = renderOmmlNode(findDirectChild(node, 'm:den'), unparsedTags).trim();
        return `\\frac{${num}}{${den}}`;
      }
      case 'm:sSup': {
        const base = renderOmmlNode(findDirectChild(node, 'm:e'), unparsedTags).trim();
        const sup = renderOmmlNode(findDirectChild(node, 'm:sup'), unparsedTags).trim();
        return `${base.length > 1 && !base.startsWith('{') ? `{${base}}` : base}^{${sup}}`;
      }
      case 'm:sSub': {
        const base = renderOmmlNode(findDirectChild(node, 'm:e'), unparsedTags).trim();
        const sub = renderOmmlNode(findDirectChild(node, 'm:sub'), unparsedTags).trim();
        return `${base.length > 1 && !base.startsWith('{') ? `{${base}}` : base}_{${sub}}`;
      }
      case 'm:rad': {
        const deg = renderOmmlNode(findDirectChild(node, 'm:deg'), unparsedTags).trim();
        const body = renderOmmlNode(findDirectChild(node, 'm:e'), unparsedTags).trim();
        return deg ? `\\sqrt[${deg}]{${body}}` : `\\sqrt{${body}}`;
      }
      case 'm:nary': {
        const pr = findDirectChild(node, 'm:naryPr');
        const chr = getAttr(findDirectChild(pr, 'm:chr'), 'm:val') || '∫';
        const opMap = { '∫': '\\int', '∑': '\\sum', '∏': '\\prod', '∮': '\\oint' };
        const sub = renderOmmlNode(findDirectChild(node, 'm:sub'), unparsedTags).trim();
        const sup = renderOmmlNode(findDirectChild(node, 'm:sup'), unparsedTags).trim();
        const body = renderOmmlNode(findDirectChild(node, 'm:e'), unparsedTags).trim();
        return `${opMap[chr] || chr}${sub ? `_{${sub}}` : ''}${sup ? `^{${sup}}` : ''} ${body}`.trim();
      }
      case 'm:m': {
        const rows = findDirectChildren(node, 'm:mr').map(mr =>
          findDirectChildren(mr, 'm:e').map(e => renderOmmlNode(e, unparsedTags).trim()).join(' & ')
        );
        return `\\begin{matrix} ${rows.join(' \\\\ ')} \\end{matrix}`;
      }
      default:
        if (n.startsWith('m:')) unparsedTags.add(n);
        return renderKids();
    }
  }

  function extractDocxXmlText(documentXml) {
    const root = parseXmlFragment(documentXml);
    const unparsedTags = new Set();
    let mathCount = 0;
    const lines = [];

    const renderPara = node => {
      if (node.type === 'text') return '';
      if (node.name === 'w:t' || node.name === 'w:delText') {
        return node.children.map(c => (c.type === 'text' ? c.text : '')).join('');
      }
      if (node.name === 'w:br' || node.name === 'w:cr') return '\n';
      if (node.name === 'w:tab') return '   ';
      if (node.name === 'm:oMathPara') {
        const tags = new Set();
        const inner = findDirectChildren(node, 'm:oMath').map(m => renderOmmlNode(m, tags).trim()).filter(Boolean).join(' \\\\ ');
        const latex = inner || renderOmmlNode(node, tags).trim();
        tags.forEach(t => unparsedTags.add(t));
        mathCount++;
        return latex ? `$$${latex}$$` : '';
      }
      if (node.name === 'm:oMath') {
        const tags = new Set();
        const latex = renderOmmlNode(node, tags).replace(/\s+/g, ' ').trim();
        tags.forEach(t => unparsedTags.add(t));
        mathCount++;
        return latex ? `$${latex}$` : '';
      }
      return node.children.map(renderPara).join('');
    };

    const walk = node => {
      if (node.type !== 'element') return;
      if (node.name === 'w:tr') {
        const cells = findDirectChildren(node, 'w:tc').map(tc => {
          const pTexts = [];
          const findP = x => {
            if (x.type !== 'element') return;
            if (x.name === 'w:p') { const s = renderPara(x).trim(); if (s) pTexts.push(s); }
            else x.children.forEach(findP);
          };
          findP(tc);
          return pTexts.join(' ');
        });
        const row = cells.filter(Boolean).join('   ');
        if (row) lines.push(row);
        return;
      }
      if (node.name === 'w:p') {
        lines.push(renderPara(node).trimEnd());
        return;
      }
      node.children.forEach(walk);
    };

    walk(root);
    const warnings = unparsedTags.size ? ['unparsed_math'] : [];
    return {
      text: lines.join('\n').replace(/\n{3,}/g, '\n\n').trim(),
      mathCount,
      warnings
    };
  }

  // ========================================================================
  // 6. Exact Extraction Question Parser (Never invents missing answer keys!)
  // ========================================================================
  function labelToOptionIndex(label) {
    const clean = String(label || '').trim().toLowerCase();
    if (/^[a-z]$/.test(clean)) return clean.charCodeAt(0) - 97;
    if (/^\d+$/.test(clean)) { const n = parseInt(clean, 10); return n >= 1 ? n - 1 : null; }
    const roman = { i: 0, ii: 1, iii: 2, iv: 3, v: 4, vi: 5 };
    return roman[clean] ?? null;
  }

  function splitTrailingInlineAnswer(line) {
    const src = String(line || '');
    const m = src.match(/^(.+?)\s+(?:Correct\s+Answer|Answer|Ans\.?)\s*[:\-]\s*(.+)$/i);
    if (!m) return null;
    const before = m[1].trim();
    const ans = m[2].trim();
    if (!before || !ans) return null;
    return { before, answer: ans };
  }

  function splitInlineOptionsWithMeta(line, expectedStartIndex = 0) {
    const markerRegex = /(?:^|\s+)(?:\(([A-Ha-h]|[1-8])\)\s*|([A-Ha-h])\)\s*|([A-Ha-h])\.(?:\s+|$)|([1-8])\)\s*)/g;
    const hits = [];
    let m;
    while ((m = markerRegex.exec(line)) !== null) {
      const label = (m[1] ?? m[2] ?? m[3] ?? m[4] ?? '').trim();
      const idx = labelToOptionIndex(label);
      if (idx === null) continue;
      const kind = /^[a-z]/i.test(label) ? 'alpha' : 'num';
      const offset = m[0].search(/\S/);
      hits.push({ label, kind, index: idx, markerStart: m.index + Math.max(0, offset), contentStart: m.index + m[0].length });
    }
    // Support start-of-line no-space option markers (e.g. "A.Only living", "B)Water") when matching expected sequence
    if (!hits.length) {
      const tight = String(line || '').match(/^([A-Ha-h])([.)])(?=[A-Za-z0-9"'(\[])(.+)$/);
      if (tight && !/^[A-Za-z]\.[A-Za-z]\./.test(line)) {
        const idx = labelToOptionIndex(tight[1]);
        if (idx !== null && idx === expectedStartIndex) {
          hits.push({ label: tight[1], kind: 'alpha', index: idx, markerStart: 0, contentStart: 2 });
        }
      }
    }
    if (!hits.length) return null;
    const startsAtBeginning = hits[0].markerStart === 0;
    if (!startsAtBeginning && hits.length < 2) return null;

    const targetStart = startsAtBeginning ? expectedStartIndex : 0;
    let bestChain = [];
    for (let s = 0; s < hits.length; s++) {
      const first = hits[s];
      if (first.index !== targetStart) continue;
      if (startsAtBeginning && s > 0) continue;
      const chain = [first];
      let cursor = first.index + 1;
      for (let j = s + 1; j < hits.length; j++) {
        const h = hits[j];
        if (h.kind === first.kind && h.index === cursor) {
          chain.push(h);
          cursor++;
        }
      }
      if (chain.length > bestChain.length) {
        bestChain = chain;
      }
    }

    // Fallback for out-of-order 2-column option splits (e.g. A, C, B, D) when line starts with an option marker
    if (!bestChain.length && startsAtBeginning && expectedStartIndex > 0 && hits[0].index >= 0 && hits[0].index <= 7) {
      bestChain = [hits[0]];
    }

    if (!bestChain.length || (!startsAtBeginning && bestChain.length < 2)) return null;

    const options = bestChain.map((cur, i) => {
      const next = bestChain[i + 1];
      const text = line.slice(cur.contentStart, next ? next.markerStart : line.length).trim();
      return { label: cur.label, text };
    });
    // Only require non-empty text when multiple options share one line, or when there is text
    const nonEmpty = options.filter(o => o.text.length > 0);
    if (bestChain.length > 1 && nonEmpty.length < 2) return null;
    const finalOpts = startsAtBeginning && bestChain.length === 1 ? options : nonEmpty;
    if (!finalOpts.length) return null;
    return { options: finalOpts, firstMarkerStart: bestChain[0].markerStart };
  }

  function splitInlineOptions(line, expectedStartIndex) {
    const res = splitInlineOptionsWithMeta(line, expectedStartIndex);
    return res ? res.options : null;
  }

  function extractInlineMarks(text) {
    let cleaned = String(text || '');
    let marks = null;
    let negativeMarks = null;
    const dual = cleaned.match(/\s*[\[(]\s*\+?(\d+(?:\.\d+)?)\s*(?:marks?|pts?|points?)?\s*[,/;]\s*-\s*(\d+(?:\.\d+)?)\s*(?:negative|neg|marks?|pts?)?\s*[\])]\s*$/i);
    if (dual) {
      marks = parseFloat(dual[1]);
      negativeMarks = parseFloat(dual[2]);
      cleaned = cleaned.slice(0, dual.index).trimEnd();
      return { cleaned, marks, negativeMarks };
    }
    const single = cleaned.match(/\s*[\[(]\s*(\d+(?:\.\d+)?)\s*(?:marks?|pts?|points?)\s*[\])]\s*$/i);
    if (single) {
      marks = parseFloat(single[1]);
      cleaned = cleaned.slice(0, single.index).trimEnd();
    }
    return { cleaned, marks, negativeMarks };
  }

  function parseQuestionStart(line) {
    const qPrefix = line.match(/^\s*(?:Question|Q\.?)\s*(\d{1,4})\s*(?:[.):\-]\s*|\s+)(.*)$/i);
    if (qPrefix) return { qNum: parseInt(qPrefix[1], 10), rest: (qPrefix[2] || '').trim(), style: 'q' };
    const wrapped = line.match(/^\s*\((\d{1,4})\)(?:\s+(.*)|([A-Za-z"'(\[].*))$/);
    if (wrapped) return { qNum: parseInt(wrapped[1], 10), rest: (wrapped[2] ?? wrapped[3] ?? '').trim(), style: 'wrapped' };
    const num = line.match(/^\s*(\d{1,4})([.)])(?:\s+(.*)|([A-Za-z"'(\[].*))$/);
    if (num) return { qNum: parseInt(num[1], 10), rest: (num[3] ?? num[4] ?? '').trim(), style: num[2] === '.' ? 'dot' : 'paren' };
    return null;
  }

  function parseAnswerKeyGridLines(lines) {
    const entries = {};
    const usedRows = new Set();
    for (let i = 0; i < lines.length - 1; i++) {
      const hTokens = lines[i].trim().split(/\s{2,}|\t|\|/).map(t => t.trim()).filter(Boolean);
      const vTokens = lines[i + 1].trim().split(/\s{2,}|\t|\|/).map(t => t.trim()).filter(Boolean);
      const fh = hTokens.length <= 1 ? lines[i].trim().split(/\s+/).filter(Boolean) : hTokens;
      const fv = vTokens.length <= 1 ? lines[i + 1].trim().split(/\s+/).filter(Boolean) : vTokens;
      if (fh.length >= 2 && fh.length === fv.length && fh.every(t => /^Q?\d{1,4}$/i.test(t)) && fv.every(t => !/^Q?\d{1,4}[.)]/.test(t))) {
        fh.forEach((t, k) => {
          const qNum = parseInt(t.replace(/^Q/i, ''), 10);
          entries[qNum] = { questionNumber: qNum, rawAnswer: fv[k], explanation: null };
        });
        usedRows.add(i);
        usedRows.add(i + 1);
        i++;
      }
    }

    const rem = lines.filter((_l, idx) => !usedRows.has(idx)).join('\n');
    if (!rem.trim()) return entries;

    const itemRegex = /(?:^|[\s|;])(?:Q\.?\s*(\d{1,4})\s*[.):\-]?|\((\d{1,4})\)|(\d{1,4})\s*[.):\-])\s*/gi;
    const markers = [];
    let m;
    while ((m = itemRegex.exec(rem)) !== null) {
      const numStr = m[1] ?? m[2] ?? m[3];
      if (!numStr) continue;
      const qNum = parseInt(numStr, 10);
      if (qNum <= 0) continue;
      markers.push({ qNum, start: m.index, contentStart: m.index + m[0].length });
    }
    for (let i = 0; i < markers.length; i++) {
      const cur = markers[i];
      const next = markers[i + 1];
      let slice = rem.slice(cur.contentStart, next ? next.start : rem.length).replace(/^[|\s;]+|[|\s;]+$/g, '');
      if (!slice) continue;
      let explanation = null;
      const expM = slice.match(/\s*(?:[-–—]|\()\s*(?:Explanation|Sol(?:ution)?|Rationale)\s*:\s*([^)]+)\)?$/i);
      if (expM) {
        explanation = expM[1].trim();
        slice = slice.slice(0, expM.index).trim();
      }
      entries[cur.qNum] = { questionNumber: cur.qNum, rawAnswer: slice, explanation };
    }
    return entries;
  }

  function hasUnbalancedMathDelimiters(text) {
    const clean = String(text || '').replace(/\\\$/g, '');
    if ((clean.match(/\$\$/g) || []).length % 2 !== 0) return true;
    const noDisplay = clean.replace(/\$\$[\s\S]*?\$\$/g, '');
    return (noDisplay.match(/\$/g) || []).length % 2 !== 0;
  }

  function parseAnswerKeyFromRaw(raw, options, optionLabelToId) {
    const clean = String(raw || '').trim();
    if (!clean) return { typeHint: null, answerKey: null, shortAnswerRules: null, invalidReason: false };
    const lower = clean.toLowerCase();
    if ((lower === 'true' || lower === 'false' || lower === 't' || lower === 'f') && options.length === 0) {
      return {
        typeHint: 'true_false',
        answerKey: { type: 'true_false', correctBoolean: lower === 'true' || lower === 't' },
        shortAnswerRules: null,
        invalidReason: false
      };
    }

    if (options.length > 0) {
      // Handle answers like "B) Paris", "(b) Paris", "Option B", "b. Paris", or "B."
      const leadOptM = clean.match(/^(?:option\s*)?\(?([A-Ha-h1-8])\)?[.):\-]?(?:\s+(?=\S)|$)/i);
      const normalizedClean = leadOptM && optionLabelToId.has(leadOptM[1].toLowerCase()) && !/[,&/]|\band\b/i.test(clean)
        ? leadOptM[1].toLowerCase()
        : clean;
      const parts = normalizedClean.split(/[,&/]|\band\b/i).map(p => p.trim().replace(/^[(\[]+|[)\].]+$/g, '').toLowerCase()).filter(Boolean);
      if (parts.length === 1 && /^[a-h]{2,}$/.test(parts[0])) {
        const ids = parts[0].split('').map(c => optionLabelToId.get(c)).filter(Boolean);
        if (ids.length === parts[0].length && ids.length >= 2) {
          return {
            typeHint: 'multi_mcq',
            answerKey: { type: 'multi_mcq', correctOptionIds: Array.from(new Set(ids)), partialCreditMode: 'none' },
            shortAnswerRules: null,
            invalidReason: false
          };
        }
      }
      const mapped = [];
      let ok = parts.length > 0;
      for (const p of parts) {
        const id = optionLabelToId.get(p);
        if (!id) { ok = false; break; }
        mapped.push(id);
      }
      if (ok) {
        const unique = Array.from(new Set(mapped));
        return unique.length === 1
          ? { typeHint: 'single_mcq', answerKey: { type: 'single_mcq', correctOptionId: unique[0] }, shortAnswerRules: null, invalidReason: false }
          : { typeHint: 'multi_mcq', answerKey: { type: 'multi_mcq', correctOptionIds: unique, partialCreditMode: 'none' }, shortAnswerRules: null, invalidReason: false };
      }
      // Fallback: exact normalized match against option text (e.g. "Answer: Kaiga")
      const normText = s => normalizeExtractedText(s).trim().toLowerCase().replace(/[.;:,]+$/g, '').replace(/\s+/g, ' ');
      const targetTxt = normText(clean);
      if (targetTxt) {
        const textMatches = options.filter(o => normText(o.textMd) === targetTxt);
        if (textMatches.length === 1) {
          return {
            typeHint: 'single_mcq',
            answerKey: { type: 'single_mcq', correctOptionId: textMatches[0].id },
            shortAnswerRules: null,
            invalidReason: false
          };
        }
      }
      return { typeHint: 'single_mcq', answerKey: null, shortAnswerRules: null, invalidReason: true };
    }

    const numTol = clean.match(/^([+-]?\d+(?:\.\d+)?)\s*(?:±|\+\/-)\s*(\d+(?:\.\d+)?)(?:\s+([a-zA-Z0-9/^°%.-]+))?$/);
    if (numTol) {
      return {
        typeHint: 'numeric',
        answerKey: { type: 'numeric', targetValue: parseFloat(numTol[1]), tolerance: parseFloat(numTol[2]), unit: numTol[3] || null },
        shortAnswerRules: null,
        invalidReason: false
      };
    }
    const plainNum = clean.match(/^([+-]?\d+(?:\.\d+)?)(?:\s+([a-zA-Z0-9/^°%.-]{1,16}))?$/);
    if (plainNum) {
      return {
        typeHint: 'numeric',
        answerKey: { type: 'numeric', targetValue: parseFloat(plainNum[1]), tolerance: 0, unit: plainNum[2] || null },
        shortAnswerRules: null,
        invalidReason: false
      };
    }
    const aliases = clean.split(/\s*(?:\||;|\/|\bor\b)\s*/i).map(a => a.trim()).filter(Boolean);
    const acceptedAnswers = aliases.length ? aliases : [clean];
    return {
      typeHint: 'short_answer',
      answerKey: { type: 'short_answer', acceptedAnswers },
      shortAnswerRules: { acceptedAnswers, caseSensitive: false, trimWhitespace: true, normalizeWhitespace: true },
      invalidReason: false
    };
  }

  function parseExamDocument(input) {
    const pages = [];
    const docWarnings = new Set();
    let multiColumnPages = 0;

    if (input.pdfPages && input.pdfPages.length) {
      for (const p of input.pdfPages) {
        const layout = reconstructPdfReadingOrder(p.items, { coordinateOrigin: input.coordinateOrigin || 'pdf_bottom_up' });
        const pWarn = [];
        if (layout.multiColumnUncertain) { pWarn.push('multi_column_uncertain'); docWarnings.add('multi_column_uncertain'); }
        if (layout.columnCount === 2) multiColumnPages++;
        pages.push({ page: p.page, text: layout.text, multiColumnUncertain: layout.multiColumnUncertain, ocrConfidence: p.ocrConfidence ?? null, warnings: pWarn });
      }
    } else if (input.pages && input.pages.length) {
      for (const p of input.pages) {
        (p.warnings || []).forEach(w => docWarnings.add(w));
        pages.push(p);
      }
    } else if (input.docxXml !== undefined) {
      const docx = extractDocxXmlText(input.docxXml);
      docx.warnings.forEach(w => docWarnings.add(w));
      pages.push({ page: 1, text: docx.text, warnings: docx.warnings });
    } else if (input.text !== undefined) {
      pages.push({ page: 1, text: input.text });
    }

    const allLines = [];
    for (const p of pages) {
      const lines = normalizeExtractedText(p.text || '').replace(/\r\n?/g, '\n').split('\n');
      for (const line of lines) {
        allLines.push({
          text: line,
          page: p.page || 1,
          multiColumnUncertain: Boolean(p.multiColumnUncertain),
          ocrConfidence: p.ocrConfidence ?? null,
          pageWarnings: p.warnings || []
        });
      }
    }

    let answerKeyStart = -1;
    let answerKeyInlineTail = '';
    for (let i = 0; i < allLines.length; i++) {
      const m = allLines[i].text.trim().match(/^(?:#+\s*)?(?:answers?\s*(?:&|and)\s*solutions?|answer\s*key|correct\s*answers?|marking\s*scheme|key)\s*(?::\s*(.*))?$/i);
      if (m) {
        const upcoming = allLines.slice(i + 1, i + 15).map(l => l.text).join('\n');
        const hasKeyPairs = /\b1\s*[.):\-]\s*[A-Ha-h1-8]|^\s*1\b/m.test(upcoming) || /answer\s*key/i.test(allLines[i].text);
        if (hasKeyPairs) {
          answerKeyStart = i;
          answerKeyInlineTail = (m[1] || '').trim();
          break;
        }
      }
    }

    const bodyLines = answerKeyStart >= 0 ? allLines.slice(0, answerKeyStart) : allLines;
    const answerLines = answerKeyStart >= 0
      ? [...(answerKeyInlineTail ? [answerKeyInlineTail] : []), ...allLines.slice(answerKeyStart + 1).map(l => l.text)]
      : [];
    const answerKeyEntries = parseAnswerKeyGridLines(answerLines);

    const blocks = [];
    let current = null;
    let activeGroup = null;
    let groupSeq = 0;
    let inExplanation = false;

    const flushBlock = () => {
      if (current) { blocks.push(current); current = null; }
      inExplanation = false;
    };

    for (const entry of bodyLines) {
      const trimmed = entry.text.trim();
      if (!trimmed) {
        if (activeGroup?.collecting && activeGroup.stimulusLines.length) activeGroup.collecting = false;
        continue;
      }
      if (/^(?:page\s+\d+(?:\s*(?:of|\/)\s*\d+)?|[-–—]\s*\d+\s*[-–—])$/i.test(trimmed)) {
        continue;
      }

      const passageM = trimmed.match(/^(?:Directions\s*(?:\(Q\.?\s*(\d+)\s*[-–to]+\s*Q?\.?\s*(\d+)\))?|Passage\s*\d*|Comprehension\s*\d*|Read\s+the\s+following\s+passage[^:]*)\s*:\s*(.*)$/i);
      if (passageM && !parseQuestionStart(trimmed)) {
        flushBlock();
        groupSeq++;
        activeGroup = {
          tempId: `grp_${groupSeq}`,
          rangeEnd: passageM[2] ? parseInt(passageM[2], 10) : null,
          stimulusLines: passageM[3] ? [passageM[3].trim()] : [],
          collecting: true
        };
        continue;
      }

      const qStart = parseQuestionStart(trimmed);
      const isNumberedOpt =
        qStart &&
        current &&
        (qStart.style === 'paren' || qStart.style === 'wrapped') &&
        current.options.length === qStart.qNum - 1 &&
        qStart.qNum <= 8 &&
        qStart.qNum !== current.questionNumber + 1;
      const isStemSubItem =
        qStart &&
        current &&
        current.options.length === 0 &&
        !current.inlineAnswerRaw &&
        qStart.style !== 'q' &&
        current.questionNumber > 10 &&
        qStart.qNum >= 1 &&
        qStart.qNum <= 6 &&
        (qStart.qNum === 1 || current.stemLines.some(l => /^\s*1[.)]\s/.test(l)));

      if (qStart && !isNumberedOpt && !isStemSubItem) {
        flushBlock();
        if (activeGroup) {
          activeGroup.collecting = false;
          if (activeGroup.rangeEnd !== null && qStart.qNum > activeGroup.rangeEnd) activeGroup = null;
        }
        const warnings = new Set(entry.pageWarnings);
        if (entry.multiColumnUncertain) warnings.add('multi_column_uncertain');
        const inlineOnStart = qStart.rest ? splitInlineOptionsWithMeta(qStart.rest, 0) : null;
        const stemRaw = inlineOnStart
          ? (inlineOnStart.firstMarkerStart > 0 ? qStart.rest.slice(0, inlineOnStart.firstMarkerStart).trim() : '')
          : qStart.rest;
        const marksInfo = extractInlineMarks(stemRaw);
        current = {
          questionNumber: qStart.qNum,
          stemLines: marksInfo.cleaned ? [marksInfo.cleaned] : [],
          options: inlineOnStart ? [...inlineOnStart.options] : [],
          inlineAnswerRaw: null,
          explanationLines: [],
          marks: marksInfo.marks,
          negativeMarks: marksInfo.negativeMarks,
          sourcePage: entry.page,
          stimulusMd: activeGroup?.stimulusLines?.length ? activeGroup.stimulusLines.join('\n') : null,
          warnings,
          ocrConfidence: entry.ocrConfidence
        };
        continue;
      }

      if (activeGroup?.collecting) {
        activeGroup.stimulusLines.push(trimmed);
        continue;
      }
      if (!current) continue;

      entry.pageWarnings.forEach(w => current.warnings.add(w));
      if (entry.multiColumnUncertain) current.warnings.add('multi_column_uncertain');
      if (entry.ocrConfidence !== null) {
        current.ocrConfidence = current.ocrConfidence === null ? entry.ocrConfidence : Math.min(current.ocrConfidence, entry.ocrConfidence);
      }

      const marksM = trimmed.match(/^(?:Marks|Points)\s*:\s*\+?(\d+(?:\.\d+)?)(?:\s*[,/]\s*-\s*(\d+(?:\.\d+)?))?$/i);
      if (marksM) {
        current.marks = parseFloat(marksM[1]);
        if (marksM[2]) current.negativeMarks = parseFloat(marksM[2]);
        continue;
      }

      const ansM = trimmed.match(/^(?:Correct\s+Answer|Answer|Ans\.?)\s*[:\-]\s*(.+)$/i);
      if (ansM) { current.inlineAnswerRaw = ansM[1].trim(); inExplanation = false; continue; }

      const expM = trimmed.match(/^(?:Explanation|Solution|Sol\.?|Rationale|Hint)\s*[:\-]\s*(.*)$/i);
      if (expM) {
        inExplanation = true;
        if (expM[1].trim()) current.explanationLines.push(expM[1].trim());
        continue;
      }
      if (inExplanation) { current.explanationLines.push(trimmed); continue; }

      let workingLine = trimmed;
      let trailingAns = null;
      const tailAns = splitTrailingInlineAnswer(workingLine);
      if (tailAns) {
        workingLine = tailAns.before;
        trailingAns = tailAns.answer;
      }

      const inlineOptRes = splitInlineOptionsWithMeta(workingLine, current.options.length);
      if (inlineOptRes && inlineOptRes.options.length) {
        if (inlineOptRes.firstMarkerStart > 0 && current.options.length === 0) {
          const tail = workingLine.slice(0, inlineOptRes.firstMarkerStart).trim();
          if (tail) current.stemLines.push(tail);
        }
        current.options.push(...inlineOptRes.options);
        if (trailingAns && !current.inlineAnswerRaw) current.inlineAnswerRaw = trailingAns;
        continue;
      }

      if (current.options.length > 0) {
        const prevOpt = current.options[current.options.length - 1];
        const keepNewline = /^\s*(?:[•▪●\-*]|\$\$|\|)/.test(workingLine);
        prevOpt.text += `${keepNewline ? '\n' : ' '}${workingLine}`;
        if (trailingAns && !current.inlineAnswerRaw) current.inlineAnswerRaw = trailingAns;
      } else {
        const mi = extractInlineMarks(workingLine);
        if (mi.marks !== null && current.marks === null) current.marks = mi.marks;
        if (mi.negativeMarks !== null && current.negativeMarks === null) current.negativeMarks = mi.negativeMarks;
        if (mi.cleaned) current.stemLines.push(mi.cleaned);
        if (trailingAns && !current.inlineAnswerRaw) current.inlineAnswerRaw = trailingAns;
      }
    }
    flushBlock();

    // Repair isolated non-sequential question number typos (e.g. 46. between 245. and 247.)
    for (let i = 1; i < blocks.length - 1; i++) {
      const prevNum = blocks[i - 1].questionNumber;
      const curNum = blocks[i].questionNumber;
      const nextNum = blocks[i + 1].questionNumber;
      if (nextNum === prevNum + 2 && curNum !== prevNum + 1) {
        blocks[i].questionNumber = prevNum + 1;
      }
    }
    if (blocks.length >= 3) {
      const last = blocks[blocks.length - 1];
      const prev = blocks[blocks.length - 2];
      const prev2 = blocks[blocks.length - 3];
      if (
        prev.questionNumber === prev2.questionNumber + 1 &&
        last.questionNumber < prev.questionNumber &&
        String(prev.questionNumber + 1).endsWith(String(last.questionNumber))
      ) {
        last.questionNumber = prev.questionNumber + 1;
      }
    }

    const drafts = [];
    let missingAnswerKeyCount = 0;
    let invalidAnswerKeyCount = 0;
    const seenQNums = new Map();
    const duplicateQNumCounts = new Map();
    const seenHashes = new Set();
    const alphabet = 'abcdefghijklmnopqrstuvwxyz';

    blocks.forEach((b, idx) => {
      const rawStem = b.stemLines.join('\n').trim();
      if (!rawStem) return;
      const optMap = new Map();
      const orderedRawOpts = [...b.options].sort((x, y) => {
        const ix = labelToOptionIndex(x.label);
        const iy = labelToOptionIndex(y.label);
        if (ix === null || iy === null) return 0;
        return ix - iy;
      });
      const options = orderedRawOpts.map((o, optIdx) => {
        const id = alphabet[optIdx] || `opt_${optIdx + 1}`;
        optMap.set(o.label.toLowerCase(), id);
        optMap.set(id, id);
        optMap.set(String(optIdx + 1), id);
        return { id, textMd: o.text.trim() };
      });

      const grid = answerKeyEntries[b.questionNumber];
      const rawAns = b.inlineAnswerRaw ?? grid?.rawAnswer ?? null;
      const parsed = rawAns
        ? parseAnswerKeyFromRaw(rawAns, options, optMap)
        : { typeHint: null, answerKey: null, shortAnswerRules: null, invalidReason: false };

      let type = parsed.typeHint;
      if (!type) {
        if (options.length === 2 && options.some(o => o.textMd.toLowerCase() === 'true') && options.some(o => o.textMd.toLowerCase() === 'false')) {
          type = 'true_false';
        } else if (options.length > 0) {
          type = /\b(select all|choose all|multiple|which of the following are)\b/i.test(rawStem) ? 'multi_mcq' : 'single_mcq';
        } else {
          type = 'short_answer';
        }
      }

      const expParts = [...b.explanationLines];
      if (grid?.explanation) expParts.push(grid.explanation);
      const explanationMd = expParts.length ? expParts.join('\n').trim() : null;

      const warnings = new Set(b.warnings);
      if (seenQNums.has(b.questionNumber)) {
        warnings.add('duplicate_question_number');
        const firstDraft = drafts[seenQNums.get(b.questionNumber)];
        if (firstDraft && !firstDraft.warnings.includes('duplicate_question_number')) {
          firstDraft.warnings.push('duplicate_question_number');
        }
        duplicateQNumCounts.set(b.questionNumber, (duplicateQNumCounts.get(b.questionNumber) || 1) + 1);
      } else {
        seenQNums.set(b.questionNumber, drafts.length);
      }
      if (!parsed.answerKey) { warnings.add('missing_answer_key'); missingAnswerKeyCount++; }
      if (parsed.invalidReason) { warnings.add('invalid_answer_key'); invalidAnswerKeyCount++; }
      if (hasUnbalancedMathDelimiters(rawStem) || options.some(o => hasUnbalancedMathDelimiters(o.textMd))) {
        warnings.add('unparsed_math');
      }

      let confidence = 0.96;
      if (b.ocrConfidence !== null) {
        const ocrNorm = b.ocrConfidence > 1 ? b.ocrConfidence / 100 : b.ocrConfidence;
        confidence = Math.min(confidence, Math.max(0.2, ocrNorm));
      }
      if (!parsed.answerKey) confidence -= 0.12;
      if (parsed.invalidReason) confidence -= 0.25;
      if (warnings.has('duplicate_question_number')) confidence -= 0.05;
      if (warnings.has('multi_column_uncertain')) confidence -= 0.15;
      if (warnings.has('unparsed_math')) confidence -= 0.18;
      if (options.length === 1) confidence -= 0.25;
      if (rawStem.length < 8) confidence -= 0.2;
      confidence = Math.max(0.1, Math.min(0.99, Math.round(confidence * 100) / 100));
      if (confidence < 0.7) warnings.add('low_confidence');

      const finalOpts = type === 'true_false' ? [] : options;
      let cleanStem = rawStem;
      if (input.mcqOnly) {
        if (!((type === 'single_mcq' || type === 'multi_mcq') && finalOpts.length >= 2)) {
          return;
        }
        // Trim leading lecture-note prose/bullets when a genuine question line precedes options
        const stemLines = cleanStem.split('\n').map(s => s.trim()).filter(Boolean);
        if (stemLines.length > 4) {
          let qCueIdx = -1;
          for (let li = stemLines.length - 1; li >= 0; li--) {
            if (/\?\s*$|____+|\b(?:which of the following|choose the|select the|identify the|among the following|is defined as|stands for|refers to)\b/i.test(stemLines[li])) {
              qCueIdx = li;
              break;
            }
          }
          if (qCueIdx >= 0 && qCueIdx < stemLines.length) {
            const startIdx = Math.max(0, qCueIdx - 1);
            const trimmedCandidate = stemLines.slice(startIdx).join('\n').trim();
            if (trimmedCandidate.length >= 10) cleanStem = trimmedCandidate;
          }
        }
        const hasQuestionCue = /\?|____|\b(?:which|what|who|when|where|why|how|choose|select|identify|correct|following|called|known as|example of)\b/i.test(cleanStem);
        const bulletLinesCount = cleanStem.split('\n').filter(l => /^\s*[•▪●\-*]/.test(l)).length;
        const avgOptLen = finalOpts.reduce((acc, o) => acc + (o.textMd || '').length, 0) / finalOpts.length;
        const looksLikeNoteHeadings = finalOpts.length === 2 && (
          finalOpts.some(o => /^[A-Z][^:]{2,45}:/.test((o.textMd || '').trim())) || avgOptLen > 75
        );
        if ((looksLikeNoteHeadings && !hasQuestionCue) || (finalOpts.length < 3 && (bulletLinesCount >= 3 || (!hasQuestionCue && cleanStem.length > 520)))) {
          return;
        }
      }
      const draft = {
        tempId: `${input.sourceFileId || 'doc'}_q${b.questionNumber}_${idx + 1}`,
        questionNumber: b.questionNumber,
        sourceFileId: input.sourceFileId || 'doc',
        sourceFilename: input.sourceFilename || 'Document',
        sourcePage: b.sourcePage,
        stimulusMd: b.stimulusMd,
        cropDataUrl: null,
        type,
        stemMd: cleanStem,
        options: finalOpts,
        answerKey: parsed.answerKey,
        shortAnswerRules: parsed.shortAnswerRules,
        explanationMd,
        difficulty: classifyQuestionDifficulty({ type, stemMd: rawStem }).difficulty,
        subject: input.defaultSubject || 'General',
        topic: input.defaultTopic || 'General',
        marks: b.marks ?? 1,
        negativeMarks: b.negativeMarks ?? 0,
        extractionMode: 'exact',
        confidence,
        warnings: Array.from(warnings),
        status: 'pending'
      };
      draft.contentHash = computeContentHashSync(draft);
      if (seenHashes.has(draft.contentHash)) {
        if (!draft.warnings.includes('duplicate_content')) draft.warnings.push('duplicate_content');
      } else {
        seenHashes.add(draft.contentHash);
      }
      drafts.push(draft);
    });

    const duplicateQuestionNumbers = Array.from(duplicateQNumCounts.entries())
      .map(([questionNumber, count]) => ({ questionNumber, count }));
    if (duplicateQuestionNumbers.length) docWarnings.add('duplicate_question_number');

    return {
      drafts,
      answerKeyEntries,
      warnings: Array.from(docWarnings),
      stats: {
        totalExtracted: drafts.length,
        missingAnswerKeyCount,
        invalidAnswerKeyCount,
        duplicateQuestionNumbers,
        multiColumnPages
      }
    };
  }

  // ========================================================================
  // 7. CSV & JSON Question Parsers
  // ========================================================================
  function parseCsvRows(text) {
    const rows = [];
    let row = [];
    let field = '';
    let inQuotes = false;
    const src = String(text || '').replace(/\r\n?/g, '\n');
    for (let i = 0; i < src.length; i++) {
      const ch = src[i];
      if (inQuotes) {
        if (ch === '"' && src[i + 1] === '"') { field += '"'; i++; }
        else if (ch === '"') inQuotes = false;
        else field += ch;
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(field.trim());
        field = '';
      } else if (ch === '\n') {
        row.push(field.trim());
        if (row.some(c => c.length > 0)) rows.push(row);
        row = [];
        field = '';
      } else {
        field += ch;
      }
    }
    row.push(field.trim());
    if (row.some(c => c.length > 0)) rows.push(row);
    return rows;
  }

  function parseCsvQuestions(csvText, meta = {}) {
    const rows = parseCsvRows(csvText);
    if (rows.length < 2) return [];
    const headers = rows[0].map(h => h.toLowerCase().replace(/[^a-z0-9]/g, ''));
    const idx = keyList => headers.findIndex(h => keyList.includes(h));
    const stemIdx = idx(['question', 'stem', 'stemmd', 'prompt', 'title']);
    if (stemIdx < 0) return [];
    const optIdx = [idx(['optiona', 'a', 'opt1']), idx(['optionb', 'b', 'opt2']), idx(['optionc', 'c', 'opt3']), idx(['optiond', 'd', 'opt4'])];
    const ansIdx = idx(['answer', 'correct', 'answerkey', 'correctoption']);
    const expIdx = idx(['explanation', 'rationale', 'solution']);
    const diffIdx = idx(['difficulty', 'level']);
    const topicIdx = idx(['topic', 'unit', 'chapter']);
    const subjIdx = idx(['subject', 'course']);
    const marksIdx = idx(['marks', 'points']);

    return rows.slice(1).map((r, rIdx) => {
      const stem = normalizeExtractedText(r[stemIdx] || '').trim();
      if (!stem) return null;
      const optTexts = optIdx.map(i => (i >= 0 ? normalizeExtractedText(r[i] || '').trim() : '')).filter(Boolean);
      const optIds = ['a', 'b', 'c', 'd'];
      const options = optTexts.map((t, k) => ({ id: optIds[k], textMd: t }));
      const optMap = new Map();
      options.forEach((o, k) => { optMap.set(optIds[k], o.id); optMap.set(String(k + 1), o.id); optMap.set(o.textMd.toLowerCase(), o.id); });
      const rawAns = ansIdx >= 0 ? normalizeExtractedText(r[ansIdx] || '').trim() : '';
      const parsedAns = parseAnswerKeyFromRaw(rawAns, options, optMap);
      const q = {
        tempId: `${meta.sourceFileId || 'csv'}_${rIdx + 1}`,
        sourceFileId: meta.sourceFileId || 'csv',
        sourceFilename: meta.sourceFilename || 'import.csv',
        sourcePage: rIdx + 1,
        type: parsedAns.typeHint || (options.length ? 'single_mcq' : 'short_answer'),
        stemMd: stem,
        options: parsedAns.typeHint === 'true_false' ? [] : options,
        answerKey: parsedAns.answerKey,
        shortAnswerRules: parsedAns.shortAnswerRules,
        explanationMd: expIdx >= 0 && r[expIdx] ? normalizeExtractedText(r[expIdx]).trim() : null,
        difficulty: (diffIdx >= 0 && ['easy', 'medium', 'hard'].includes(r[diffIdx].toLowerCase())) ? r[diffIdx].toLowerCase() : 'medium',
        subject: (subjIdx >= 0 && r[subjIdx]) || meta.defaultSubject || 'General',
        topic: (topicIdx >= 0 && r[topicIdx]) || meta.defaultTopic || 'General',
        marks: marksIdx >= 0 && parseFloat(r[marksIdx]) > 0 ? parseFloat(r[marksIdx]) : 1,
        negativeMarks: 0,
        extractionMode: 'exact',
        confidence: parsedAns.answerKey ? 0.98 : 0.72,
        warnings: parsedAns.answerKey ? [] : ['missing_answer_key'],
        status: 'pending'
      };
      q.contentHash = computeContentHashSync(q);
      return q;
    }).filter(Boolean);
  }

  // ========================================================================
  // 8. Browser Extraction Helpers (PDF.js + DOCX OMML + Hybrid OCR + Vision)
  // ========================================================================
  const PDF_IMAGE_OPS = new Set([82, 83, 84, 85, 86, 87, 88]); // PDF.js paint*Image* opcodes

  function isGarbledPdfText(rawText) {
    const s = String(rawText || '').trim();
    if (!s) return false;
    const replacementCount = (s.match(/\uFFFD/g) || []).length;
    const cidCount = (s.match(/\(cid:\d+\)/gi) || []).length;
    const ctrlCount = (s.match(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g) || []).length;
    if (cidCount >= 3) return true;
    const ratio = (replacementCount + ctrlCount) / Math.max(1, s.length);
    return ratio > 0.02;
  }

  function isHybridOrScannedPdfPage(nativeText, operatorOps = null, pdfOpsRef = null) {
    const cleaned = String(nativeText || '').replace(/\s+/g, '');
    if (cleaned.length < 40) return { needsOcr: true, reason: 'scanned_low_text' };
    if (isGarbledPdfText(nativeText)) return { needsOcr: true, reason: 'garbled_font' };

    let imageOpCount = 0;
    const fnArray = operatorOps?.fnArray;
    if (Array.isArray(fnArray) && fnArray.length) {
      const targetOps = pdfOpsRef
        ? new Set([
            pdfOpsRef.paintImageXObject,
            pdfOpsRef.paintInlineImageXObject,
            pdfOpsRef.paintImageMaskXObject,
            pdfOpsRef.paintImageXObjectRepeat,
            pdfOpsRef.paintImageMaskXObjectRepeat,
            pdfOpsRef.paintFormXObjectBegin
          ].filter(n => typeof n === 'number'))
        : PDF_IMAGE_OPS;
      for (let i = 0; i < fnArray.length; i++) {
        if (targetOps.has(fnArray[i])) imageOpCount++;
      }
    }
    if (imageOpCount >= 1 && cleaned.length < 280) {
      return { needsOcr: true, reason: 'hybrid_image_page' };
    }
    return { needsOcr: false, reason: 'native_text' };
  }

  function computeOtsuThreshold(histogram, totalPixels) {
    if (!totalPixels || totalPixels <= 0) return 128;
    let sum = 0;
    for (let i = 0; i < 256; i++) sum += i * (histogram[i] || 0);
    let sumB = 0;
    let wB = 0;
    let maxVar = -1;
    let threshold = 128;
    for (let t = 0; t < 256; t++) {
      wB += histogram[t] || 0;
      if (wB === 0) continue;
      const wF = totalPixels - wB;
      if (wF === 0) break;
      sumB += t * (histogram[t] || 0);
      const mB = sumB / wB;
      const mF = (sum - sumB) / wF;
      const between = wB * wF * (mB - mF) * (mB - mF);
      if (between > maxVar) {
        maxVar = between;
        threshold = t;
      }
    }
    return threshold;
  }

  function exportCanvasAsVisionDataUrl(sourceCanvas, maxEdge = 2000) {
    const w = sourceCanvas.width || 1;
    const h = sourceCanvas.height || 1;
    const scale = Math.min(1, maxEdge / Math.max(w, h));
    let target = sourceCanvas;
    if (scale < 1) {
      target = document.createElement('canvas');
      target.width = Math.max(1, Math.round(w * scale));
      target.height = Math.max(1, Math.round(h * scale));
      const ctx = target.getContext('2d');
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, target.width, target.height);
      ctx.drawImage(sourceCanvas, 0, 0, target.width, target.height);
    }
    try {
      const webp = target.toDataURL('image/webp', 0.86);
      if (webp && webp.startsWith('data:image/webp')) return webp;
    } catch {}
    return target.toDataURL('image/jpeg', 0.88);
  }

  function preprocessCanvasForTesseract(sourceCanvas, maxEdge = 2200, borderPx = 16) {
    const w = sourceCanvas.width || 1;
    const h = sourceCanvas.height || 1;
    const scale = Math.min(1, maxEdge / Math.max(w, h));
    const iw = Math.max(1, Math.round(w * scale));
    const ih = Math.max(1, Math.round(h * scale));

    const out = document.createElement('canvas');
    out.width = iw + borderPx * 2;
    out.height = ih + borderPx * 2;
    const ctx = out.getContext('2d');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(sourceCanvas, borderPx, borderPx, iw, ih);

    try {
      const img = ctx.getImageData(borderPx, borderPx, iw, ih);
      const data = img.data;
      const count = iw * ih;
      const gray = new Uint8Array(count);
      const hist = new Uint32Array(256);

      for (let i = 0, p = 0; i < data.length; i += 4, p++) {
        const lum = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
        gray[p] = lum;
        hist[lum]++;
      }

      // Percentile stretch bounds (p2..p98) remove dim grey backgrounds without crushing text
      let acc = 0;
      let p2 = 0;
      let p98 = 255;
      const loTarget = count * 0.02;
      const hiTarget = count * 0.98;
      for (let v = 0; v < 256; v++) {
        acc += hist[v];
        if (acc >= loTarget) { p2 = v; break; }
      }
      acc = 0;
      for (let v = 0; v < 256; v++) {
        acc += hist[v];
        if (acc >= hiTarget) { p98 = v; break; }
      }
      const range = Math.max(16, p98 - p2);
      const stretchedHist = new Uint32Array(256);
      for (let p = 0; p < count; p++) {
        const s = Math.max(0, Math.min(255, Math.round(((gray[p] - p2) * 255) / range)));
        gray[p] = s;
        stretchedHist[s]++;
      }

      const otsu = computeOtsuThreshold(stretchedHist, count);
      const useBinary = range >= 45 && otsu > 60 && otsu < 220;
      for (let i = 0, p = 0; i < data.length; i += 4, p++) {
        const g = gray[p];
        const v = useBinary ? (g < otsu ? 0 : 255) : g;
        data[i] = v;
        data[i + 1] = v;
        data[i + 2] = v;
        data[i + 3] = 255;
      }
      ctx.putImageData(img, borderPx, borderPx);
    } catch {
      // Fallback: leave plain white-bordered drawImage result
    }
    return out.toDataURL('image/png');
  }

  async function loadImageFileToCanvas(file, maxEdge = 2200) {
    const dataUrl = await new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.onerror = () => reject(new Error('Failed to read image file.'));
      r.readAsDataURL(file);
    });
    if (typeof document === 'undefined' || typeof Image === 'undefined') {
      return { dataUrl, canvas: null };
    }
    const imgEl = await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Could not decode image.'));
      img.src = dataUrl;
    });
    const natW = imgEl.naturalWidth || imgEl.width || 1;
    const natH = imgEl.naturalHeight || imgEl.height || 1;
    const scale = Math.min(1, maxEdge / Math.max(natW, natH));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(natW * scale));
    canvas.height = Math.max(1, Math.round(natH * scale));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(imgEl, 0, 0, canvas.width, canvas.height);
    return { dataUrl, canvas };
  }

  async function createSharedTesseractWorker(lang = 'eng') {
    if (typeof Tesseract === 'undefined') return null;
    if (typeof Tesseract.createWorker === 'function') {
      try {
        const w = await Tesseract.createWorker(lang);
        return { worker: w, isManaged: true };
      } catch {}
    }
    return { worker: null, isManaged: false };
  }

  async function recognizeWithHardenedTesseract(shared, imageSource, lang = 'eng', onProgress = null) {
    const scoreResult = res => {
      const txt = String(res?.data?.text || '').trim();
      const conf = Number(res?.data?.confidence) || 0;
      const len = txt.replace(/\s+/g, '').length;
      return { text: txt, confidence: conf, score: conf * Math.log(1 + len) };
    };

    if (shared?.isManaged && shared.worker) {
      const w = shared.worker;
      if (typeof w.setParameters === 'function') {
        await w.setParameters({ tessedit_pageseg_mode: '3', preserve_interword_spaces: '1' }).catch(() => {});
      }
      const pass1 = scoreResult(await w.recognize(imageSource));
      if (pass1.confidence >= 75 && pass1.text.replace(/\s+/g, '').length >= 25) {
        return pass1;
      }
      // Second pass with PSM 6 (uniform text block) often recovers missed lines on tight exam lists
      if (typeof w.setParameters === 'function') {
        await w.setParameters({ tessedit_pageseg_mode: '6', preserve_interword_spaces: '1' }).catch(() => {});
      }
      const pass2 = scoreResult(await w.recognize(imageSource));
      return pass2.score > pass1.score ? pass2 : pass1;
    }

    if (typeof Tesseract !== 'undefined' && typeof Tesseract.recognize === 'function') {
      const res = await Tesseract.recognize(imageSource, lang, {
        logger: m => {
          if (onProgress && m.status === 'recognizing text' && typeof m.progress === 'number') {
            onProgress(m.progress);
          }
        }
      });
      return scoreResult(res);
    }
    throw new Error('Local OCR (Tesseract) is not available or offline.');
  }

  async function terminateSharedTesseractWorker(shared) {
    if (shared?.isManaged && shared.worker && typeof shared.worker.terminate === 'function') {
      await shared.worker.terminate().catch(() => {});
    }
  }
  async function readZipEntryText(buffer, entryName) {
    const bytes = new Uint8Array(buffer);
    const view = new DataView(buffer);
    const minOff = Math.max(0, bytes.length - 65557);
    let eocd = -1;
    for (let i = bytes.length - 22; i >= minOff; i--) {
      if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) return null;
    const totalEntries = view.getUint16(eocd + 10, true);
    let cdOff = view.getUint32(eocd + 16, true);
    const dec = new TextDecoder('utf-8');

    for (let i = 0; i < totalEntries && cdOff + 46 <= bytes.length; i++) {
      if (view.getUint32(cdOff, true) !== 0x02014b50) break;
      const method = view.getUint16(cdOff + 10, true);
      const compSize = view.getUint32(cdOff + 20, true);
      const fnLen = view.getUint16(cdOff + 28, true);
      const exLen = view.getUint16(cdOff + 30, true);
      const cmLen = view.getUint16(cdOff + 32, true);
      const lhOff = view.getUint32(cdOff + 42, true);
      const name = dec.decode(bytes.subarray(cdOff + 46, cdOff + 46 + fnLen));
      if (name === entryName) {
        if (lhOff + 30 > bytes.length || view.getUint32(lhOff, true) !== 0x04034b50) return null;
        const lfn = view.getUint16(lhOff + 26, true);
        const lex = view.getUint16(lhOff + 28, true);
        const start = lhOff + 30 + lfn + lex;
        const raw = bytes.slice(start, start + compSize);
        if (method === 0) return dec.decode(raw);
        if (method === 8 && typeof DecompressionStream !== 'undefined') {
          const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
          return await new Response(stream).text();
        }
        return null;
      }
      cdOff += 46 + fnLen + exLen + cmLen;
    }
    return null;
  }

  async function extractFileInBrowser(file, options = {}, onProgress = () => {}) {
    const fileId = options.fileId || `f_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const mcqOnly = options.mcqOnly !== false;
    const mergedOpts = { ...options, mcqOnly };
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    const valid = validateImportFile({ name: file.name, type: file.type, size: file.size, bytes });
    if (!valid.ok) {
      throw new Error(valid.errorMessage || 'Unsupported file');
    }

    const mime = valid.detectedMime;
    onProgress({ stage: 'Detected ' + mime, progress: 15 });

    // CSV / JSON / TXT
    if (mime === 'text/csv' || mime === 'application/json' || mime === 'text/plain') {
      const text = new TextDecoder('utf-8').decode(bytes);
      onProgress({ stage: 'Parsing structured text...', progress: 75 });
      if (mime === 'text/csv') {
        const drafts = parseCsvQuestions(text, { sourceFileId: fileId, sourceFilename: file.name, ...options });
        onProgress({ stage: 'Complete', progress: 100 });
        return { detectedMime: mime, drafts, rawText: text, pagePreviews: [], pageCount: 1, warnings: [] };
      }
      if (mime === 'application/json') {
        const rawJson = JSON.parse(text);
        const arr = Array.isArray(rawJson) ? rawJson : Array.isArray(rawJson.questions) ? rawJson.questions : [];
        const drafts = arr.map((q, i) => ({
          tempId: `${fileId}_json_${i + 1}`,
          sourceFileId: fileId,
          sourceFilename: file.name,
          sourcePage: i + 1,
          type: q.type || 'single_mcq',
          stemMd: String(q.stemMd || q.stem || q.question || '').trim(),
          options: Array.isArray(q.options) ? q.options : [],
          answerKey: q.answerKey || null,
          explanationMd: q.explanationMd || q.explanation || null,
          difficulty: q.difficulty || 'medium',
          subject: q.subject || options.defaultSubject || 'General',
          topic: q.topic || options.defaultTopic || 'General',
          marks: Number(q.marks) || 1,
          negativeMarks: Number(q.negativeMarks) || 0,
          extractionMode: 'exact',
          confidence: q.answerKey ? 0.99 : 0.72,
          warnings: q.answerKey ? [] : ['missing_answer_key'],
          status: 'pending'
        })).filter(d => d.stemMd);
        onProgress({ stage: 'Complete', progress: 100 });
        return { detectedMime: mime, drafts, rawText: text, pagePreviews: [], pageCount: 1, warnings: [] };
      }
      const res = parseExamDocument({ sourceFileId: fileId, sourceFilename: file.name, text, ...mergedOpts });
      onProgress({ stage: 'Complete', progress: 100 });
      return { detectedMime: mime, drafts: res.drafts, rawText: text, pagePreviews: [], pageCount: 1, warnings: res.warnings };
    }

    // DOCX
    if (mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
      onProgress({ stage: 'Reading Word XML & formulas...', progress: 45 });
      const docXml = await readZipEntryText(buffer, 'word/document.xml');
      if (docXml) {
        const docxExtracted = extractDocxXmlText(docXml);
        const res = parseExamDocument({ sourceFileId: fileId, sourceFilename: file.name, docxXml: docXml, ...mergedOpts });
        if (res.drafts.length > 0) {
          onProgress({ stage: 'Complete', progress: 100 });
          return { detectedMime: mime, drafts: res.drafts, rawText: docxExtracted.text || '', pagePreviews: [], pageCount: 1, warnings: res.warnings };
        }
      }
      if (typeof mammoth !== 'undefined' && mammoth.extractRawText) {
        const mm = await mammoth.extractRawText({ arrayBuffer: buffer });
        const res = parseExamDocument({ sourceFileId: fileId, sourceFilename: file.name, text: mm.value || '', ...mergedOpts });
        onProgress({ stage: 'Complete', progress: 100 });
        return { detectedMime: mime, drafts: res.drafts, rawText: mm.value || '', pagePreviews: [], pageCount: 1, warnings: res.warnings };
      }
      throw new Error('Could not extract questions from DOCX.');
    }

    // Images (PNG / JPEG / WEBP) -> AI Vision OCR (if enabled) with Hardened Tesseract fallback
    if (mime.startsWith('image/')) {
      const ocrEngine = options.ocrEngine || (options.ocrEnabled === false ? 'off' : 'auto');
      const { dataUrl: previewUrl, canvas } = await loadImageFileToCanvas(file, 2200);
      const canVision = ocrEngine !== 'local' && ocrEngine !== 'off' && typeof options.visionOcrFn === 'function';
      const visionImgUrl = canvas ? exportCanvasAsVisionDataUrl(canvas, 2000) : previewUrl;
      const tessImgUrl = canvas ? preprocessCanvasForTesseract(canvas, 2200, 16) : previewUrl;

      let text = '';
      let ocrConfidence = 70;
      let ocrSource = 'none';
      let ocrProvider = '';
      const pageWarnings = [];
      let ocrErrorNote = '';

      if (canVision) {
        onProgress({ stage: 'AI Vision reading image...', progress: 42 });
        try {
          const vRes = await options.visionOcrFn({ imageDataUrl: visionImgUrl, page: 1, mode: 'verbatim' });
          if (vRes && String(vRes.text || '').trim().length > 0) {
            text = String(vRes.text || '');
            ocrConfidence = Number(vRes.confidence) || 95;
            ocrSource = 'vision';
            ocrProvider = vRes.provider || 'vision';
          } else {
            ocrErrorNote = 'AI Vision returned empty text';
          }
        } catch (err) {
          ocrErrorNote = err?.message || 'AI Vision unavailable';
          pageWarnings.push('vision_ocr_fallback');
        }
      }

      if (!text && ocrEngine !== 'off' && typeof Tesseract !== 'undefined') {
        onProgress({ stage: ocrErrorNote ? `AI Vision fallback → Local OCR...` : 'Running enhanced local OCR on image...', progress: 55 });
        let shared = null;
        try {
          shared = await createSharedTesseractWorker(options.ocrLanguage || 'eng');
          const tRes = await recognizeWithHardenedTesseract(shared, tessImgUrl, options.ocrLanguage || 'eng', frac => {
            onProgress({ stage: `Local OCR ${Math.round(frac * 100)}%`, progress: 55 + Math.round(frac * 35) });
          });
          text = tRes.text || '';
          ocrConfidence = tRes.confidence || 70;
          ocrSource = 'tesseract';
          ocrProvider = 'tesseract';
        } finally {
          await terminateSharedTesseractWorker(shared);
        }
      } else if (!text && ocrEngine !== 'off' && !canVision) {
        throw new Error('No OCR engine is available right now. Sign in for AI Vision or retry when online.');
      }

      const res = parseExamDocument({
        sourceFileId: fileId,
        sourceFilename: file.name,
        pages: [{ page: 1, text, ocrConfidence, warnings: pageWarnings }],
        ...mergedOpts
      });
      onProgress({ stage: 'Complete', progress: 100 });
      return {
        detectedMime: mime,
        drafts: res.drafts,
        rawText: text,
        pagePreviews: [{ page: 1, dataUrl: previewUrl }],
        pageCount: 1,
        warnings: Array.from(new Set([...res.warnings, ...pageWarnings])),
        stats: res.stats,
        pageSources: [{ page: 1, source: ocrSource, provider: ocrProvider, confidence: ocrConfidence, note: ocrErrorNote }]
      };
    }

    // PDF (PDF.js reading order + hybrid/garbled detection + AI Vision OCR -> Hardened Tesseract fallback)
    if (mime === 'application/pdf') {
      if (typeof pdfjsLib === 'undefined') {
        throw new Error('PDF.js library failed to load or you are offline.');
      }
      if (!pdfjsLib.GlobalWorkerOptions.workerSrc) {
        pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
      }
      const ocrEngine = options.ocrEngine || (options.ocrEnabled === false ? 'off' : 'auto');
      const forceOcrAll = Boolean(options.forceOcrAllPages);
      const canVision = ocrEngine !== 'local' && ocrEngine !== 'off' && typeof options.visionOcrFn === 'function';
      const allowTesseract = ocrEngine !== 'off' && typeof Tesseract !== 'undefined';

      onProgress({ stage: 'Loading PDF...', progress: 15 });
      const pdfDoc = await pdfjsLib.getDocument({ data: buffer }).promise;
      const totalPages = pdfDoc.numPages;
      const pagesOut = [];
      const pagePreviews = [];
      const ocrQueue = [];
      const pageSources = [];
      const docWarnings = new Set();

      const BATCH_SIZE = 5;
      for (let batchStart = 1; batchStart <= totalPages; batchStart += BATCH_SIZE) {
        const batchEnd = Math.min(totalPages, batchStart + BATCH_SIZE - 1);
        const batchNums = [];
        for (let p = batchStart; p <= batchEnd; p++) batchNums.push(p);

        const batchResults = await Promise.all(
          batchNums.map(async p => {
            const pageObj = await pdfDoc.getPage(p);
            const textContent = await pageObj.getTextContent();
            const layoutItems = pdfJsItemsToLayoutItems(textContent.items || []);
            const layout = reconstructPdfReadingOrder(layoutItems, { coordinateOrigin: 'pdf_bottom_up' });
            let ops = null;
            if (!forceOcrAll && ocrEngine !== 'off' && typeof pageObj.getOperatorList === 'function') {
              ops = await pageObj.getOperatorList().catch(() => null);
            }
            const detect = forceOcrAll
              ? { needsOcr: true, reason: 'forced_reread' }
              : isHybridOrScannedPdfPage(layout.text, ops, pdfjsLib?.OPS || null);

            let preview = null;
            const needCanvasForPreview = options.renderPreviews === true && p <= 15;
            if (typeof document !== 'undefined' && needCanvasForPreview) {
              const vpPrev = pageObj.getViewport({ scale: 1.4 });
              const cPrev = document.createElement('canvas');
              cPrev.width = vpPrev.width;
              cPrev.height = vpPrev.height;
              await pageObj.render({ canvasContext: cPrev.getContext('2d'), viewport: vpPrev }).promise;
              preview = { page: p, dataUrl: cPrev.toDataURL('image/jpeg', 0.82) };
            }

            if (typeof pageObj.cleanup === 'function') pageObj.cleanup();
            return {
              p,
              preview,
              nativeText: layout.text,
              multiColumnUncertain: layout.multiColumnUncertain,
              needsOcr: Boolean(detect.needsOcr && ocrEngine !== 'off' && (canVision || allowTesseract)),
              ocrReason: detect.reason
            };
          })
        );

        for (const item of batchResults) {
          if (item.preview) pagePreviews.push(item.preview);
          const idx = pagesOut.length;
          pagesOut.push({
            page: item.p,
            text: item.nativeText,
            multiColumnUncertain: item.multiColumnUncertain,
            ocrConfidence: null,
            warnings: item.multiColumnUncertain ? ['multi_column_uncertain'] : []
          });
          pageSources.push({ page: item.p, source: 'native', provider: 'pdfjs', confidence: 100, reason: item.ocrReason });
          if (item.needsOcr) ocrQueue.push({ pageNum: item.p, outIdx: idx, nativeText: item.nativeText, reason: item.ocrReason });
        }
        onProgress({ stage: `Scanned PDF text ${batchEnd} / ${totalPages} pages`, progress: 15 + Math.round((batchEnd / totalPages) * 30) });
        if (batchEnd < totalPages) await new Promise(resolve => setTimeout(resolve, 0));
      }

      // Sequential high-accuracy OCR pass (keeps RPM calm and avoids mobile RAM crashes)
      if (ocrQueue.length > 0 && typeof document !== 'undefined') {
        let sharedTess = null;
        try {
          for (let qi = 0; qi < ocrQueue.length; qi++) {
            const job = ocrQueue[qi];
            const pctBase = 45 + Math.round((qi / ocrQueue.length) * 48);
            const pageObj = await pdfDoc.getPage(job.pageNum);
            const baseVp = pageObj.getViewport({ scale: 1 });
            const targetScale = Math.min(2.6, 2200 / Math.max(1, baseVp.width, baseVp.height));
            const vp = pageObj.getViewport({ scale: Math.max(1.8, targetScale) });
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(vp.width));
            canvas.height = Math.max(1, Math.round(vp.height));
            const ctx = canvas.getContext('2d');
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            await pageObj.render({ canvasContext: ctx, viewport: vp }).promise;

            let gotText = '';
            let gotConf = null;
            let usedSource = 'native';
            let usedProvider = 'pdfjs';
            let errNote = '';

            if (canVision) {
              onProgress({ stage: `AI Vision reading page ${job.pageNum} (${qi + 1}/${ocrQueue.length})...`, progress: pctBase });
              try {
                const visionUrl = exportCanvasAsVisionDataUrl(canvas, 2000);
                const vRes = await options.visionOcrFn({ imageDataUrl: visionUrl, page: job.pageNum, mode: 'verbatim' });
                if (vRes && String(vRes.text || '').trim().length > 0) {
                  gotText = String(vRes.text || '');
                  gotConf = Number(vRes.confidence) || 95;
                  usedSource = 'vision';
                  usedProvider = vRes.provider || 'vision';
                } else {
                  errNote = 'AI Vision returned empty text';
                }
              } catch (err) {
                errNote = err?.message || 'AI Vision unavailable';
                docWarnings.add('vision_ocr_fallback');
              }
            }

            if (!gotText && allowTesseract) {
              onProgress({ stage: `${errNote ? 'Fallback ' : ''}Local OCR page ${job.pageNum} (${qi + 1}/${ocrQueue.length})...`, progress: pctBase + 2 });
              if (!sharedTess) sharedTess = await createSharedTesseractWorker(options.ocrLanguage || 'eng');
              const tessUrl = preprocessCanvasForTesseract(canvas, 2200, 16);
              const tRes = await recognizeWithHardenedTesseract(sharedTess, tessUrl, options.ocrLanguage || 'eng');
              if (tRes.text && tRes.text.replace(/\s+/g, '').length >= 10) {
                gotText = tRes.text;
                gotConf = tRes.confidence || 70;
                usedSource = 'tesseract';
                usedProvider = 'tesseract';
              }
            }

            if (gotText) {
              pagesOut[job.outIdx].text = gotText;
              pagesOut[job.outIdx].ocrConfidence = gotConf;
              pageSources[job.outIdx] = { page: job.pageNum, source: usedSource, provider: usedProvider, confidence: gotConf, reason: job.reason, note: errNote };
            } else if (errNote) {
              pageSources[job.outIdx].note = errNote;
            }
            if (typeof pageObj.cleanup === 'function') pageObj.cleanup();
          }
        } finally {
          await terminateSharedTesseractWorker(sharedTess);
        }
      }

      const res = parseExamDocument({ sourceFileId: fileId, sourceFilename: file.name, pages: pagesOut, ...mergedOpts });
      const rawText = pagesOut.map(p => `[Page ${p.page}]\n${p.text || ''}`).join('\n\n');
      onProgress({ stage: 'Complete', progress: 100 });
      return {
        detectedMime: mime,
        drafts: res.drafts,
        rawText,
        pagePreviews,
        pageCount: totalPages,
        warnings: Array.from(new Set([...res.warnings, ...docWarnings])),
        stats: res.stats,
        pageSources
      };
    }

    throw new Error(`Unsupported MIME: ${mime}`);
  }

  // ========================================================================
  // 9. Deterministic Seeded Pool Sampling
  // ========================================================================
  function hashSeed(seed) {
    let h = 2166136261;
    const s = String(seed || 'quizpilot');
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function createSeededRng(seed) {
    let state = hashSeed(seed) || 1;
    return () => {
      state = (state + 0x6d2b79f5) | 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function deterministicShuffle(items, seed) {
    const arr = [...items];
    const rng = createSeededRng(seed);
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  function cryptoRandomInt(maxExclusive) {
    const n = Math.floor(Number(maxExclusive));
    if (n <= 1) return 0;
    const cryptoObj = typeof globalThis !== 'undefined' ? globalThis.crypto : null;
    if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
      const limit = Math.floor(0x100000000 / n) * n;
      const buf = new Uint32Array(1);
      let val;
      do {
        cryptoObj.getRandomValues(buf);
        val = buf[0];
      } while (val >= limit);
      return val % n;
    }
    return Math.floor(Math.random() * n);
  }

  function cryptoShuffleArray(items) {
    const arr = [...items];
    for (let i = arr.length - 1; i > 0; i--) {
      const j = cryptoRandomInt(i + 1);
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  function shuffleQuestionOptions(question, seed = null) {
    if (!question || (question.type !== 'single_mcq' && question.type !== 'multi_mcq') || !Array.isArray(question.options) || question.options.length <= 1) {
      return question;
    }
    const shuffledOpts = seed
      ? deterministicShuffle(question.options, `${seed}:opt:${question.id || ''}`)
      : cryptoShuffleArray(question.options);
    return { ...question, options: shuffledOpts };
  }

  function sampleQuizQuestions(candidates, options = {}) {
    const pools = options.pools || [];
    const sorted = [...candidates];
    const useHighEntropy = Boolean(options.highEntropy);
    const doShuffle = (arr, subSeed) => useHighEntropy
      ? cryptoShuffleArray(arr)
      : deterministicShuffle(arr, `${options.seed || 'q'}:${subSeed}`);
    const applyOptShuffle = list => options.shuffleOptions
      ? list.map((q, idx) => shuffleQuestionOptions(q, useHighEntropy ? null : `${options.seed || 'q'}:${idx}`))
      : list;

    if (!pools.length) {
      const ordered = options.shuffleQuestions ? doShuffle(sorted, 'q') : sorted;
      return applyOptShuffle(ordered);
    }
    const pickedIds = new Set();
    const selected = [];
    for (const q of sorted) {
      if (!q.poolGroup) {
        pickedIds.add(q.id);
        selected.push(q);
      }
    }
    pools.forEach((pool, idx) => {
      const groupItems = sorted.filter(q => q.poolGroup === pool.group && !pickedIds.has(q.id));
      const picked = doShuffle(groupItems, `pool:${pool.group}:${idx}`).slice(0, pool.count);
      picked.forEach(p => { pickedIds.add(p.id); selected.push(p); });
    });
    const finalOrdered = options.shuffleQuestions ? doShuffle(selected, 'final') : selected;
    return applyOptShuffle(finalOrdered);
  }

  // ========================================================================
  // 10. Deterministic Grading Engine
  // ========================================================================
  const roundScore = v => {
    if (!Number.isFinite(v)) return 0;
    const r = Math.round(v * 10000) / 10000;
    return Object.is(r, -0) ? 0 : r;
  };

  function normalizeShortAnswer(raw, rules = {}, stripPunct = false) {
    let t = String(raw || '').normalize('NFKC')
      .replace(/[\u2018\u2019]/g, "'")
      .replace(/[\u201C\u201D]/g, '"')
      .replace(/[\u2010-\u2014]/g, '-');
    if (rules?.trimWhitespace !== false) t = t.trim();
    if (stripPunct) t = t.replace(/['"]/g, '').replace(/[.,;:!?()[\]{}]/g, ' ').replace(/-/g, ' ');
    if (rules?.normalizeWhitespace !== false) t = t.replace(/\s+/g, ' ').trim();
    if (rules?.caseSensitive !== true) t = t.toLowerCase();
    return t;
  }

  function parseNumericWithUnit(raw, expectedUnit) {
    const clean = String(raw || '').normalize('NFKC').trim();
    if (!clean) return null;
    const m = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?)(?:\s*(.*))?$/.exec(clean);
    if (!m) return null;
    const num = Number(m[1]);
    if (!Number.isFinite(num)) return null;
    const unit = (m[2] || '').trim();
    if (unit && (!expectedUnit || unit.toLowerCase() !== expectedUnit.trim().toLowerCase())) return null;
    return num;
  }

  function gradeQuestion(question, submitted, options = {}) {
    const marks = Number.isFinite(question.marks) ? Math.max(0, question.marks) : 1;
    const neg = Number.isFinite(question.negativeMarks) ? Math.max(0, question.negativeMarks) : 0;

    if (!submitted) {
      return { isCorrect: false, isUnanswered: true, awardedMarks: 0, needsManualReview: false };
    }
    const key = question.answerKey;
    if (!key) {
      return { isCorrect: false, isUnanswered: false, awardedMarks: 0, needsManualReview: true };
    }

    if (question.type === 'single_mcq') {
      const subId = submitted.optionId || '';
      if (!subId.trim()) return { isCorrect: false, isUnanswered: true, awardedMarks: 0, needsManualReview: false };
      const ok = subId === key.correctOptionId;
      return { isCorrect: ok, isUnanswered: false, awardedMarks: ok ? roundScore(marks) : roundScore(-neg), needsManualReview: false };
    }

    if (question.type === 'multi_mcq') {
      const sub = new Set((submitted.optionIds || []).filter(Boolean));
      if (!sub.size) return { isCorrect: false, isUnanswered: true, awardedMarks: 0, needsManualReview: false };
      const corr = new Set((key.correctOptionIds || []).filter(Boolean));
      if (!corr.size) return { isCorrect: false, isUnanswered: false, awardedMarks: 0, needsManualReview: true };
      let good = 0, bad = 0;
      sub.forEach(id => (corr.has(id) ? good++ : bad++));
      const exact = good === corr.size && bad === 0;
      if (exact) return { isCorrect: true, isUnanswered: false, awardedMarks: roundScore(marks), needsManualReview: false };
      const mode = options.partialCreditEnabled === false ? 'none' : (key.partialCreditMode || options.defaultPartialCreditMode || 'none');
      if (mode === 'none') return { isCorrect: false, isUnanswered: false, awardedMarks: roundScore(-neg), needsManualReview: false };
      if (mode === 'proportional_no_penalty') {
        return { isCorrect: false, isUnanswered: false, awardedMarks: bad > 0 ? 0 : roundScore(marks * (good / corr.size)), needsManualReview: false };
      }
      if (bad === 0) return { isCorrect: false, isUnanswered: false, awardedMarks: roundScore(marks * (good / corr.size)), needsManualReview: false };
      if (neg > 0) {
        const net = good === 0 ? -neg : Math.max(-neg, marks * (good / corr.size) - bad * neg);
        return { isCorrect: false, isUnanswered: false, awardedMarks: roundScore(net), needsManualReview: false };
      }
      return { isCorrect: false, isUnanswered: false, awardedMarks: roundScore(marks * ((good - bad) / corr.size)), needsManualReview: false };
    }

    if (question.type === 'true_false') {
      if (typeof submitted.value !== 'boolean') return { isCorrect: false, isUnanswered: true, awardedMarks: 0, needsManualReview: false };
      const ok = submitted.value === key.correctBoolean;
      return { isCorrect: ok, isUnanswered: false, awardedMarks: ok ? roundScore(marks) : roundScore(-neg), needsManualReview: false };
    }

    if (question.type === 'numeric') {
      if (!Number.isFinite(submitted.value)) return { isCorrect: false, isUnanswered: true, awardedMarks: 0, needsManualReview: false };
      if (key.unit && submitted.unit && submitted.unit.trim().toLowerCase() !== key.unit.trim().toLowerCase()) {
        return { isCorrect: false, isUnanswered: false, awardedMarks: roundScore(-neg), needsManualReview: false };
      }
      const tol = Math.max(0, Number(key.tolerance) || 0);
      const ok = Math.abs(submitted.value - key.targetValue) <= tol + 1e-9;
      return { isCorrect: ok, isUnanswered: false, awardedMarks: ok ? roundScore(marks) : roundScore(-neg), needsManualReview: false };
    }

    if (question.type === 'short_answer') {
      const txt = String(submitted.text || '');
      if (!txt.trim()) return { isCorrect: false, isUnanswered: true, awardedMarks: 0, needsManualReview: false };
      const accepted = new Set([...(key.acceptedAnswers || []), ...(question.shortAnswerRules?.acceptedAnswers || [])]);
      if (!accepted.size) return { isCorrect: false, isUnanswered: false, awardedMarks: 0, needsManualReview: true };
      const rules = question.shortAnswerRules || {};
      const subEx = normalizeShortAnswer(txt, rules, false);
      const subPu = normalizeShortAnswer(txt, rules, true);
      let ok = false;
      for (const cand of accepted) {
        if (subEx === normalizeShortAnswer(cand, rules, false)) { ok = true; break; }
        const cp = normalizeShortAnswer(cand, rules, true);
        if (subPu && subPu === cp) { ok = true; break; }
      }
      if (!ok && Number.isFinite(rules.numericTolerance)) {
        const sn = parseNumericWithUnit(txt, rules.unit);
        if (sn !== null) {
          for (const cand of accepted) {
            const cn = parseNumericWithUnit(cand, rules.unit);
            if (cn !== null && Math.abs(sn - cn) <= rules.numericTolerance + 1e-9) { ok = true; break; }
          }
        }
      }
      return { isCorrect: ok, isUnanswered: false, awardedMarks: ok ? roundScore(marks) : roundScore(-neg), needsManualReview: false };
    }

    return { isCorrect: false, isUnanswered: false, awardedMarks: 0, needsManualReview: true };
  }

  function gradeAttempt({ questions, answersByQuestionId, manualOverrides = {}, negativeMarkingFloorZero = true, partialCreditMode = 'none' }) {
    let rawScore = 0;
    let maxScore = 0;
    let correctCount = 0;
    let incorrectCount = 0;
    let unansweredCount = 0;
    const topicMap = {};
    const results = [];

    for (const q of questions) {
      const qMarks = Math.max(0, Number(q.marks) || 1);
      maxScore += qMarks;
      const g = gradeQuestion(q, answersByQuestionId?.[q.id] ?? null, { defaultPartialCreditMode: partialCreditMode });
      const override = Number.isFinite(manualOverrides?.[q.id]) ? roundScore(manualOverrides[q.id]) : null;
      const effectiveMarks = override !== null ? override : g.awardedMarks;
      const isCorrect = override !== null ? effectiveMarks > 0 : g.isCorrect;
      const isUnanswered = override !== null ? false : g.isUnanswered;

      if (isUnanswered) unansweredCount++;
      else if (isCorrect) correctCount++;
      else incorrectCount++;

      rawScore += effectiveMarks;
      const topic = q.topic || q.subject || 'General';
      if (!topicMap[topic]) topicMap[topic] = { topic, correct: 0, total: 0, earnedMarks: 0, maxMarks: 0 };
      topicMap[topic].total++;
      topicMap[topic].maxMarks += qMarks;
      topicMap[topic].earnedMarks += effectiveMarks;
      if (isCorrect) topicMap[topic].correct++;

      results.push({
        questionId: q.id,
        isCorrect,
        isUnanswered,
        awardedMarks: g.awardedMarks,
        effectiveMarks,
        manualOverride: override,
        needsManualReview: override !== null ? false : g.needsManualReview
      });
    }

    const roundedRaw = roundScore(rawScore);
    const roundedMax = roundScore(maxScore);
    const score = negativeMarkingFloorZero ? roundScore(Math.max(0, roundedRaw)) : roundedRaw;
    const accuracyPct = questions.length ? Math.round((correctCount / questions.length) * 100) : 0;

    return {
      score,
      rawScore: roundedRaw,
      maxScore: roundedMax,
      accuracyPct,
      correctCount,
      incorrectCount,
      unansweredCount,
      topicBreakdown: Object.values(topicMap),
      results
    };
  }

  function classifyQuestionDifficulty(q) {
    const stem = String(q?.stemMd || '');
    const lower = stem.toLowerCase();
    const len = stem.length;
    const isComplexMath = /\\int|\\sum|\\prod|\\lim|\\begin\{matrix\}|\\partial|\\nabla|\$\$/.test(stem);
    const isHardVerb = /\b(derive|prove|evaluate|optimize|synthesize|compare and contrast|except|which of the following is not|all of the above)\b/i.test(lower);
    const isEasyVerb = /\b(what is|define|name the|which unit|si unit|true or false|who discovered|symbol for|capital of|stands for)\b/i.test(lower);

    if (isComplexMath || isHardVerb || len > 240 || q?.type === 'multi_mcq') {
      return {
        difficulty: 'hard',
        cognitiveLevel: 'analysis',
        difficultyReason: isComplexMath ? 'Multi-step mathematical notation' : q?.type === 'multi_mcq' ? 'Multi-select reasoning' : 'Complex analytical prompt'
      };
    }
    if ((isEasyVerb && len < 140) || q?.type === 'true_false' || len < 75) {
      return {
        difficulty: 'easy',
        cognitiveLevel: 'recall',
        difficultyReason: 'Direct concept recall or concise prompt'
      };
    }
    return {
      difficulty: 'medium',
      cognitiveLevel: 'application',
      difficultyReason: 'Standard conceptual or applied question'
    };
  }

  function fetchQuestionsByRequirementsLocal({ candidates = [], requirement = '', easyCount = 0, mediumCount = 0, hardCount = 0, types = [], topic = '' }) {
    const allowedTypes = Array.isArray(types) && types.length ? new Set(types) : null;
    const topicNeedle = String(topic || '').trim().toLowerCase();
    const terms = String(requirement || '').toLowerCase().split(/\s+/).filter(w => w.length >= 3 && !['easy', 'medium', 'hard', 'questions', 'from', 'with', 'need', 'give', 'fetch', 'only', 'about'].includes(w));

    const scored = (candidates || []).map(q => {
      if (allowedTypes && !allowedTypes.has(q.type)) return null;
      const hay = `${q.stemMd || ''} ${q.topic || ''} ${q.subject || ''} ${q.sourceFilename || ''}`.toLowerCase();
      if (topicNeedle && !hay.includes(topicNeedle)) return null;
      let score = 1;
      for (const t of terms) {
        if (hay.includes(t)) score += 3;
      }
      const diff = ['easy', 'medium', 'hard'].includes(q.difficulty) ? q.difficulty : classifyQuestionDifficulty(q).difficulty;
      return { q, diff, score };
    }).filter(Boolean).sort((a, b) => b.score - a.score);

    const targets = {
      easy: Math.max(0, Number(easyCount) || 0),
      medium: Math.max(0, Number(mediumCount) || 0),
      hard: Math.max(0, Number(hardCount) || 0)
    };
    const hasExplicitCounts = targets.easy + targets.medium + targets.hard > 0;
    const selected = [];
    const matchReasons = {};
    const gaps = [];

    if (hasExplicitCounts) {
      for (const d of ['easy', 'medium', 'hard']) {
        const want = targets[d];
        if (!want) continue;
        const pool = scored.filter(x => x.diff === d);
        const picked = pool.slice(0, want);
        picked.forEach(x => {
          selected.push(x.q);
          matchReasons[x.q.id || x.q.tempId] = `Matched ${d} difficulty${terms.length ? ' & topic keywords' : ''}`;
        });
        if (picked.length < want) gaps.push(`${d}: found ${picked.length}/${want}`);
      }
    } else {
      scored.slice(0, 20).forEach(x => {
        selected.push(x.q);
        matchReasons[x.q.id || x.q.tempId] = `Matched ${x.diff} relevance`;
      });
    }

    return {
      selected,
      selectedIds: selected.map(q => q.id || q.tempId),
      matchReasons,
      gapReport: gaps.length ? `Shortfall — ${gaps.join(', ')}` : (selected.length ? 'All requested criteria matched.' : 'No matching questions found in uploaded files.')
    };
  }

  return {
    escapeHtml,
    escapeAttr,
    escapeCsvCell,
    sanitizeInput,
    sanitizeImageDataUrl,
    renderMathHtml,
    classifyQuestionDifficulty,
    fetchQuestionsByRequirementsLocal,
    validateImportFile,
    detectMimeFromMagicBytes,
    computeContentHashSync,
    scanDuplicates,
    reconstructPdfReadingOrder,
    pdfJsItemsToLayoutItems,
    isGarbledPdfText,
    isHybridOrScannedPdfPage,
    computeOtsuThreshold,
    extractOmmlLatex: xml => {
      const root = parseXmlFragment(xml);
      const tags = new Set();
      return { latex: renderOmmlNode(root, tags).replace(/\s+/g, ' ').trim(), unparsedTags: Array.from(tags) };
    },
    extractDocxXmlText,
    decodeHtmlEntities,
    normalizeExtractedText,
    parseExamDocument,
    parseCsvQuestions,
    extractFileInBrowser,
    sampleQuizQuestions,
    cryptoShuffleArray,
    shuffleQuestionOptions,
    deterministicShuffle,
    gradeQuestion,
    gradeAttempt
  };
});
