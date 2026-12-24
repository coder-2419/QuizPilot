import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const E = require('../parser.js');
const Av = require('../avatarEngine.js');
const Sfx = require('../soundEngine.js');
const AI = require('../ai-studio.js');

test('validateImportFile rejects legacy .doc OLE2 with actionable guidance', () => {
  const ole = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  const res = E.validateImportFile({ name: 'old.doc', type: 'application/msword', size: 1024, bytes: ole });
  assert.equal(res.ok, false);
  assert.equal(res.errorCode, 'LEGACY_DOC_UNSUPPORTED');
  assert.match(res.errorMessage, /\.docx/i);
});

test('validateImportFile detects PDF magic bytes reliably', () => {
  const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
  const res = E.validateImportFile({ name: 'paper.pdf', type: 'application/pdf', size: 5000, bytes: pdf });
  assert.equal(res.ok, true);
  assert.equal(res.detectedMime, 'application/pdf');
});

test('extractOmmlLatex converts Word fractions & roots cleanly to LaTeX', () => {
  const xml = '<m:oMath><m:f><m:num><m:r><m:t>a+b</m:t></m:r></m:num><m:den><m:rad><m:e><m:r><m:t>c</m:t></m:r></m:e></m:rad></m:den></m:f></m:oMath>';
  const out = E.extractOmmlLatex(xml);
  assert.equal(out.latex, '\\frac{a+b}{\\sqrt{c}}');
});

test('parseExamDocument preserves verbatim stems, pairs end-of-paper key & flags missing answers', () => {
  const text = [
    'Q1. What is the SI unit of force? [2 marks]',
    'A) Joule   B) Newton   C) Pascal   D) Watt',
    '',
    'Q2. Explain superconductivity briefly.',
    '',
    'Answer Key:',
    '1. B (Explanation: 1 N = 1 kg*m/s^2)'
  ].join('\n');

  const parsed = E.parseExamDocument({ sourceFileId: 'f1', sourceFilename: 'physics.pdf', text });
  assert.equal(parsed.drafts.length, 2);

  const q1 = parsed.drafts[0];
  assert.equal(q1.type, 'single_mcq');
  assert.equal(q1.marks, 2);
  assert.equal(q1.answerKey?.correctOptionId, 'b');
  assert.match(q1.explanationMd || '', /kg\*m\/s\^2/);

  const q2 = parsed.drafts[1];
  assert.equal(q2.answerKey, null);
  assert.ok(q2.warnings.includes('missing_answer_key'));
});

test('reconstructPdfReadingOrder handles two-column layouts top-to-bottom per column', () => {
  const items = [
    { str: '1. Left First?', x: 40, y: 700, width: 120, height: 12 },
    { str: '2. Right Second?', x: 340, y: 700, width: 130, height: 12 },
    { str: 'A) Alpha', x: 40, y: 670, width: 80, height: 12 },
    { str: 'A) Gamma', x: 340, y: 670, width: 80, height: 12 },
    { str: 'B) Beta', x: 40, y: 650, width: 80, height: 12 },
    { str: 'B) Delta', x: 340, y: 650, width: 80, height: 12 }
  ];
  const res = E.reconstructPdfReadingOrder(items, { coordinateOrigin: 'pdf_bottom_up' });
  assert.equal(res.columnCount, 2);
  assert.ok(res.text.indexOf('Left First?') < res.text.indexOf('Beta'));
  assert.ok(res.text.indexOf('Beta') < res.text.indexOf('Right Second?'));
});

test('scanDuplicates catches exact content hash and near-identical paraphrases', () => {
  const list = [
    { id: '1', type: 'single_mcq', stemMd: 'What is the speed of light in vacuum?', options: [{ id: 'a', textMd: '3e8 m/s' }] },
    { id: '2', type: 'single_mcq', stemMd: 'what is the   speed of light in vacuum?', options: [{ id: 'a', textMd: '3e8 m/s' }] },
    { id: '3', type: 'single_mcq', stemMd: 'Calculate the gravitational constant near Earth.', options: [] }
  ];
  const rep = E.scanDuplicates(list, 0.8);
  assert.equal(rep.exactCount, 1);
  assert.equal(rep.matches[0].questionIdA, '1');
  assert.equal(rep.matches[0].questionIdB, '2');
});

test('gradeAttempt deterministically evaluates all question types, partial credit & negative floor', () => {
  const questions = [
    { id: 'q1', type: 'single_mcq', marks: 2, negativeMarks: 1, answerKey: { type: 'single_mcq', correctOptionId: 'a' } },
    { id: 'q2', type: 'multi_mcq', marks: 4, negativeMarks: 1, answerKey: { type: 'multi_mcq', correctOptionIds: ['a', 'c'], partialCreditMode: 'proportional_no_penalty' } },
    { id: 'q3', type: 'numeric', marks: 2, negativeMarks: 0, answerKey: { type: 'numeric', targetValue: 9.81, tolerance: 0.05 } },
    { id: 'q4', type: 'short_answer', marks: 2, negativeMarks: 0, answerKey: { type: 'short_answer', acceptedAnswers: ['Neil Armstrong'] }, shortAnswerRules: { caseSensitive: false } }
  ];

  const attempt = E.gradeAttempt({
    questions,
    answersByQuestionId: {
      q1: { type: 'single_mcq', optionId: 'b' }, // -1
      q2: { type: 'multi_mcq', optionIds: ['a'] }, // +2 proportional partial credit
      q3: { type: 'numeric', value: 9.8 }, // +2 within tolerance
      q4: { type: 'short_answer', text: '  neil armstrong ' } // +2 case-insensitive
    },
    negativeMarkingFloorZero: true
  });

  assert.equal(attempt.score, 5);
  assert.equal(attempt.maxScore, 10);
  assert.equal(attempt.correctCount, 2);
});

test('escapeCsvCell neutralizes spreadsheet formula injection', () => {
  assert.equal(E.escapeCsvCell('=SUM(A1:A2)'), "'=SUM(A1:A2)");
  assert.equal(E.escapeCsvCell('+cmd'), "'+cmd");
  assert.equal(E.escapeCsvCell('normal text'), 'normal text');
});

test('AvatarEngine sanitizes invalid inputs and renders local human full & portrait SVGs cleanly', () => {
  assert.equal(Av.SKIN_TONES.length, 8);
  assert.ok(Av.HEAD_STYLES.length >= 8);
  assert.ok(Av.FACE_STYLES.length >= 6);
  assert.ok(Av.OUTFIT_STYLES.length >= 8);
  assert.ok(Av.BACK_GEAR.length >= 6);
  assert.equal(Av.BACKDROP_AURAS.length, 6);

  const clean = Av.sanitizeAvatarConfig({
    skinTone: 'invalid_skin',
    headStyle: 'unknown',
    hairColor: 'not-a-hex',
    outfitAccent: '#FBBF24',
    backdropAura: 'solar_gold'
  });
  for (const outfit of Av.OUTFIT_STYLES) {
    const svg = Av.renderAvatarSvg({ ...clean, outfitStyle: outfit.id }, { mode: 'full' });
    assert.match(svg, /<svg[^>]*viewBox="0 0 240 280"/);
  }
  assert.equal(clean.skinTone, Av.DEFAULT_AVATAR_CONFIG.skinTone);
  assert.equal(clean.headStyle, Av.DEFAULT_AVATAR_CONFIG.headStyle);
  assert.equal(clean.hairColor, Av.DEFAULT_AVATAR_CONFIG.hairColor);
  assert.equal(clean.outfitAccent, '#FBBF24');
  assert.equal(clean.backdropAura, 'solar_gold');

  const fullSvg = Av.renderAvatarSvg(clean, { mode: 'full' });
  const portSvg = Av.renderAvatarSvg(clean, { mode: 'portrait' });
  assert.match(fullSvg, /<svg[^>]*viewBox="0 0 240 280"/);
  assert.match(portSvg, /<svg[^>]*viewBox="48 16 144 138"/);
  assert.match(fullSvg, /av-eye-blink/);
  assert.doesNotMatch(fullSvg, /<image|dicebear|https?:\/\/(?!www\.w3\.org)/i);

  const html = Av.renderAvatarHtml(clean, { mode: 'full', interactive: true });
  assert.match(html, /avatar-renderer/);
  assert.doesNotMatch(html, /dicebear|<img/i);
});

test('generateBotAvatarConfig produces distinct deterministic bot loadouts', () => {
  const a = Av.generateBotAvatarConfig('Valkyrie');
  const b = Av.generateBotAvatarConfig('Valkyrie');
  const c = Av.generateBotAvatarConfig('Cipher-9');
  assert.deepEqual(a, b);
  assert.notEqual(JSON.stringify(a), JSON.stringify(c));
  assert.ok(a.gender === 'male' || a.gender === 'female');
  assert.ok(c.gender === 'male' || c.gender === 'female');
});

test('AvatarEngine v48 gender toggle, modern casual wardrobe, and auto-swap rules work cleanly', () => {
  assert.equal(Av.DEFAULT_AVATAR_CONFIG.gender, 'male');
  assert.equal(Object.keys(Av.DEFAULT_AVATAR_CONFIG).length, 11);
  assert.equal(Av.OUTFIT_STYLES.length, 21);
  assert.equal(Av.HEAD_STYLES.length, 26);
  assert.equal(Av.BACK_GEAR.length, 13);

  const maleTrad = Av.OUTFIT_STYLES.filter(o => o.category === 'traditional' && o.gender === 'male');
  const femaleTrad = Av.OUTFIT_STYLES.filter(o => o.category === 'traditional' && o.gender === 'female');
  assert.equal(maleTrad.length, 2);
  assert.equal(femaleTrad.length, 2);

  // Legacy config without gender defaults to male and keeps saved fields
  const legacy = Av.sanitizeAvatarConfig({ outfitStyle: 'cozy_hoodie', outfitPrimary: '#10B981' });
  assert.equal(legacy.gender, 'male');
  assert.equal(legacy.outfitPrimary, '#10B981');

  // Invalid gender falls back cleanly
  assert.equal(Av.sanitizeAvatarConfig({ gender: 'other' }).gender, 'male');
  assert.equal(Av.sanitizeAvatarConfig({ gender: 'female' }).gender, 'female');

  // Switching Male -> Female auto-swaps incompatible items while preserving colors/face/aura
  const switchedToFemale = Av.applyGenderSwitch({
    gender: 'male',
    skinTone: 'olive',
    eyeColor: '#2563EB',
    headStyle: 'textured_crop',
    hairColor: '#5A3222',
    faceStyle: 'playful_smirk',
    outfitStyle: 'nehru_jacket',
    outfitPrimary: '#FF6B4A',
    outfitAccent: '#FBBF24',
    backGear: 'neat_beard',
    backdropAura: 'mint_pop'
  }, 'female');
  assert.equal(switchedToFemale.gender, 'female');
  assert.equal(switchedToFemale.headStyle, 'soft_waves');
  assert.equal(switchedToFemale.outfitStyle, 'cozy_hoodie');
  assert.equal(switchedToFemale.backGear, 'none');
  assert.equal(switchedToFemale.skinTone, 'olive');
  assert.equal(switchedToFemale.outfitPrimary, '#FF6B4A');
  assert.equal(switchedToFemale.faceStyle, 'playful_smirk');
  assert.equal(switchedToFemale.backdropAura, 'mint_pop');

  // Every outfit, hairstyle, and accessory renders valid local SVG in both full & portrait modes
  for (const outfit of Av.OUTFIT_STYLES) {
    const full = Av.renderAvatarSvg({ ...legacy, outfitStyle: outfit.id }, { mode: 'full' });
    const port = Av.renderAvatarSvg({ ...legacy, outfitStyle: outfit.id }, { mode: 'portrait' });
    assert.match(full, /<svg[^>]*viewBox="0 0 240 280"/);
    assert.match(port, /<svg[^>]*viewBox="48 16 144 138"/);
    assert.doesNotMatch(full, /<image|dicebear|https?:\/\/(?!www\.w3\.org)/i);
  }
  for (const hair of Av.HEAD_STYLES) {
    const svg = Av.renderAvatarSvg({ ...legacy, headStyle: hair.id }, { mode: 'portrait' });
    assert.match(svg, /<svg[^>]*viewBox="48 16 144 138"/);
  }
  for (const gear of Av.BACK_GEAR) {
    const svg = Av.renderAvatarSvg({ ...legacy, backGear: gear.id }, { mode: 'full' });
    assert.match(svg, /<svg[^>]*viewBox="0 0 240 280"/);
  }

  // Every outfit carries its own curated default colorway and Locker tiles use it instead of cloning draft color
  for (const outfit of Av.OUTFIT_STYLES) {
    assert.match(outfit.defaultPrimary, /^#[0-9a-fA-F]{6}$/);
    assert.match(outfit.defaultAccent, /^#[0-9a-fA-F]{6}$/);
  }
  const fakeMount = { innerHTML: '', querySelectorAll: () => [], querySelector: () => null };
  Av.renderAvatarLockerUi(fakeMount, {
    activeTab: 'outfit',
    draftConfig: { ...Av.DEFAULT_AVATAR_CONFIG, gender: 'male', outfitPrimary: '#3B82F6', outfitAccent: '#FFFFFF' }
  });
  assert.match(fakeMount.innerHTML, /#991B1B/i, 'flannel_over_tee tile should show curated red plaid');
  assert.match(fakeMount.innerHTML, /#7C2D12/i, 'festive_kurta tile should show curated maroon kurta');
  assert.match(fakeMount.innerHTML, /#0F766E/i, 'casual_polo tile should show curated teal polo');

  // Randomize respects gender filter and uses each outfit's curated palette
  for (let i = 0; i < 25; i++) {
    const m = Av.randomAvatarConfig('male');
    assert.equal(m.gender, 'male');
    assert.ok(Av.filterItemsForGender(Av.OUTFIT_STYLES, 'male').some(x => x.id === m.outfitStyle));
    assert.ok(Av.filterItemsForGender(Av.HEAD_STYLES, 'male').some(x => x.id === m.headStyle));
    assert.ok(Av.filterItemsForGender(Av.BACK_GEAR, 'male').some(x => x.id === m.backGear));

    const f = Av.randomAvatarConfig('female');
    assert.equal(f.gender, 'female');
    assert.ok(Av.filterItemsForGender(Av.OUTFIT_STYLES, 'female').some(x => x.id === f.outfitStyle));
    assert.ok(Av.filterItemsForGender(Av.HEAD_STYLES, 'female').some(x => x.id === f.headStyle));
    assert.ok(Av.filterItemsForGender(Av.BACK_GEAR, 'female').some(x => x.id === f.backGear));
  }
});

test('SoundEngine exports full party cue set and stays SSR/Node safe', () => {
  assert.equal(typeof Sfx.readyLockIn, 'function');
  assert.equal(typeof Sfx.countdownBeep, 'function');
  assert.equal(typeof Sfx.saveLoadout, 'function');
  assert.equal(typeof Sfx.levelUp, 'function');
  assert.equal(typeof Sfx.podium, 'function');
  assert.equal(typeof Sfx.tabSwitch, 'function');
  assert.equal(typeof Sfx.emote, 'function');
  assert.doesNotThrow(() => {
    Sfx.click();
    Sfx.tabSwitch();
    Sfx.emote();
    Sfx.readyLockIn();
    Sfx.podium();
  });
});

test('Workspace defaults contain zero preloaded demo quizzes or demo pins', () => {
  const fbSrc = fs.readFileSync(new URL('../firebase-sync.js', import.meta.url), 'utf8');
  const scriptSrc = fs.readFileSync(new URL('../script.js', import.meta.url), 'utf8');
  for (const needle of ['demo_quiz_space24', 'SPACE24', 'CALC101', 'seedStarterIntoFirestore']) {
    assert.equal(fbSrc.includes(needle), false, `firebase-sync.js should not contain ${needle}`);
    assert.equal(scriptSrc.includes(needle), false, `script.js should not contain ${needle}`);
  }
});

test('Form and XSS sanitizers block script tags, control chars, and unsafe image URLs', () => {
  const xss = E.renderMathHtml('<img src=x onerror=alert(1)><script>evil()</script>');
  assert.doesNotMatch(xss, /<script|<img/i);
  assert.match(xss, /&lt;script&gt;/);

  assert.equal(E.sanitizeInput('  Hello\x00\x07World  ', 20), 'HelloWorld');
  assert.equal(E.sanitizeImageDataUrl('data:image/svg+xml;base64,PHN2Zz4='), '');
  assert.equal(E.sanitizeImageDataUrl('javascript:alert(1)'), '');
  assert.equal(E.sanitizeImageDataUrl('data:image/png;base64,iVBORw0KGgo='), 'data:image/png;base64,iVBORw0KGgo=');
});

test('Difficulty classifier and requirement-based local fetcher handle Easy/Medium/Hard & gap reports', () => {
  assert.equal(E.classifyQuestionDifficulty({ type: 'true_false', stemMd: 'Water boils at 100C.' }).difficulty, 'easy');
  assert.equal(E.classifyQuestionDifficulty({ type: 'single_mcq', stemMd: 'Evaluate $$\\int_0^1 x^2 dx$$ and explain.' }).difficulty, 'hard');

  const pool = [
    { id: 'q1', type: 'true_false', difficulty: 'easy', topic: 'Kinematics', stemMd: 'Define velocity.' },
    { id: 'q2', type: 'single_mcq', difficulty: 'medium', topic: 'Kinematics', stemMd: 'Calculate displacement for uniform acceleration.' },
    { id: 'q3', type: 'single_mcq', difficulty: 'hard', topic: 'Optics', stemMd: 'Derive thin lens formula.' }
  ];
  const res = E.fetchQuestionsByRequirementsLocal({
    candidates: pool,
    requirement: 'Kinematics',
    easyCount: 1,
    mediumCount: 1,
    hardCount: 2
  });
  assert.equal(res.selected.length, 3);
  assert.match(res.gapReport, /hard: found 1\/2/i);
});

test('Full 7-script browser boot executes cleanly and initializes app shell without ReferenceError', async () => {
  const noop = () => {};
  const elMock = () => ({
    style: {},
    classList: { toggle: noop, add: noop, remove: noop, contains: () => false },
    dataset: {},
    setAttribute: noop,
    getAttribute: () => '',
    appendChild: noop,
    remove: noop,
    addEventListener: noop,
    querySelectorAll: () => [],
    querySelector: () => null,
    innerHTML: '',
    textContent: '',
    value: '',
    offsetWidth: 80,
    offsetLeft: 10
  });
  const timers = [];
  const intervals = [];
  const trackTimeout = (fn, ms) => {
    const id = setTimeout(fn, ms);
    timers.push(id);
    return id;
  };
  const trackInterval = (fn, ms) => {
    const id = setInterval(fn, ms);
    intervals.push(id);
    return id;
  };
  const sandbox = {
    console, setTimeout: trackTimeout, clearTimeout, setInterval: trackInterval, clearInterval, URLSearchParams, Date, Math, JSON, Array, Object, String, Number, Boolean, Set, Map, Promise, RegExp, Error,
    window: null,
    document: {
      body: { classList: { toggle: noop, add: noop, remove: noop, contains: () => false }, appendChild: noop },
      documentElement: { style: { setProperty: noop }, setAttribute: noop, getAttribute: () => '' },
      getElementById: id => (String(id || '').startsWith('mq') ? null : elMock()),
      querySelectorAll: () => [],
      addEventListener: noop,
      removeEventListener: noop,
      createElement: () => elMock()
    },
    navigator: {},
    localStorage: { getItem: () => null, setItem: noop, removeItem: noop },
    sessionStorage: { getItem: () => null, setItem: noop, removeItem: noop }
  };
  sandbox.window = sandbox;
  sandbox.window.addEventListener = noop;
  sandbox.window.removeEventListener = noop;
  sandbox.window.location = { origin: 'http://localhost:8080', pathname: '/', search: '' };
  sandbox.window.scrollTo = noop;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);

  try {
    for (const f of ['soundEngine.js', 'avatarEngine.js', 'parser.js', 'ai-studio.js', 'firebase-sync.js', 'script.js', 'arena-runner.js']) {
      const code = fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
      assert.doesNotThrow(() => vm.runInContext(code, sandbox, { filename: f }), `${f} threw during boot`);
    }
    assert.equal(typeof sandbox.bootstrapAuthAndApp, 'function');
    assert.equal(typeof sandbox.toggleLiveMultiChoice, 'function');
    assert.equal(typeof sandbox.enterTestFullscreen, 'function');
    assert.equal(typeof sandbox.commitManualQuizPage, 'function');
    assert.equal(typeof sandbox.sendLobbyEmote, 'function');
    assert.equal(typeof sandbox.soundFX, 'object');
    assert.equal(typeof sandbox.soundFX.hover, 'function');
    assert.equal(typeof sandbox.soundFX.tabSwitch, 'function');
    assert.equal(typeof sandbox.QuizPilotAvatar, 'object');
    assert.equal(typeof sandbox.QuizPilotAvatar.renderAvatarHtml, 'function');
    assert.equal(typeof sandbox.triggerVictoryBurst, 'function');
    assert.equal(typeof sandbox.enterAsGuest, 'function');
    assert.equal(typeof sandbox.chooseEntryIntent, 'function');
    assert.equal(typeof sandbox.autoSelectQuestionsByDifficulty, 'function');
    assert.equal(typeof sandbox.autoFillManualFromBanks, 'function');

    // Entry gate & Guest vs Creator access scoping
    sandbox.enterAsGuest();
    assert.equal(sandbox.QPState.appRoleMode, 'player');
    assert.equal(sandbox.isCreatorMode(), false);
    sandbox.switchTab('quizzes');
    assert.notEqual(sandbox.QPState.activeTab, 'quizzes');

    sandbox.chooseEntryIntent('create');
    assert.equal(sandbox.QPState.pendingEntryIntent, 'create');
    assert.equal(sandbox.isCreatorMode(), false);

    // Signed-in creator unlocks Creator Studio
    sandbox.QPState.user = { uid: 'creator-1', isAnonymous: false, displayName: 'Prof. Ada' };
    sandbox.QPState.appRoleMode = 'creator';
    assert.equal(sandbox.isCreatorMode(), true);

    // Regression check: publishing a manual quiz must work cleanly without throwing
    sandbox.QPState.manualQuizDraft = {
      title: 'Manual Publish Check',
      subject: 'Science',
      mode: 'live',
      durationMinutes: 10,
      questionDurationSec: 25,
      passingPercent: 50,
      negativeMarking: false,
      allowReview: true,
      showLeaderboard: true,
      questions: [
        { type: 'single_mcq', difficulty: 'easy', stemMd: '2+2?', options: ['4', '5', '', ''], correctIndices: [0], explanationMd: '4', marks: 1 }
      ]
    };
    sandbox.showAppPrompt = async () => false;
    await assert.doesNotReject(() => sandbox.commitManualQuizPage());
    assert.equal(sandbox.QPState.workspace.quizzes.length, 1);
    assert.ok(sandbox.QPState.workspace.quizzes[0].joinCode);
  } finally {
    timers.forEach(id => clearTimeout(id));
    intervals.forEach(id => clearInterval(id));
  }
});

test('parseExamDocument mcqOnly mode filters out short_answer questions and keeps MCQs', () => {
  const text = [
    '1. Which gas makes up most of Earth atmosphere?',
    'A) Oxygen',
    'B) Nitrogen',
    'C) Argon',
    'D) Helium',
    'Answer: B',
    '2. Explain the greenhouse effect in one short phrase.',
    'Answer: Trapping of infrared heat by atmospheric gases'
  ].join('\n');
  const res = E.parseExamDocument({ text, fileName: 'mix.txt', mcqOnly: true });
  assert.equal(res.drafts.length, 1);
  assert.equal(res.drafts[0].type, 'single_mcq');
  assert.equal(res.drafts[0].answerKey.correctOptionId, 'b');
});

test('generateQuestionsLocal produces valid MCQs from study notes with zero API key', () => {
  const notes = [
    'Solar Energy: Energy harvested from sunlight using photovoltaic solar cells or solar thermal collectors.',
    'Wind Turbine: A rotary mechanical device that converts kinetic wind energy into electrical energy.',
    'Geothermal Power: Thermal energy extracted from subsurface steam and hot water reservoirs in the crust.',
    'Biomass Fuel: Organic matter derived from plants and agricultural waste used for renewable combustion.'
  ].join('\n');
  const qs = AI.generateQuestionsLocal({ sourceText: notes, count: 4, difficulty: 'medium', subject: 'Energy' });
  assert.ok(qs.length >= 2);
  qs.forEach(q => {
    assert.equal(q.type, 'single_mcq');
    assert.ok(Array.isArray(q.options) && q.options.length >= 3);
    assert.ok(q.answerKey?.correctOptionId);
  });
});

test('arena-runner.js contains no duplicate Anti-Cheat blocks, no augmented-ui, and no Live Sec/Q input', () => {
  const src = fs.readFileSync(new URL('../arena-runner.js', import.meta.url), 'utf8');
  const matches = src.match(/LIVE ANTI-CHEAT &amp; INTEGRITY MONITOR/g) || [];
  assert.equal(matches.length, 1, 'Expected exactly one Anti-Cheat monitor block in renderLiveHostConsole');
  assert.doesNotMatch(src, /data-augmented-ui/);
  assert.doesNotMatch(src, /qbLiveSec|mqQuizLiveSec|Live Sec\/Q|Seconds \/ Question/);
});

test('parseExamDocument mcqOnly rejects lecture notes with A)/B) subheadings and autoAnswerMissingMcqKeysLocal fills missing keys', () => {
  const noteAndMcq = [
    'Environmental Education helps people understand:',
    '• Reduce: Minimize unnecessary consumption.',
    '• Reuse: Use an item again.',
    '• Recycle: Convert waste into useful products.',
    'Components of an Ecosystem',
    'A) Abiotic Components: Non-living physical and chemical factors like sunlight and air.',
    'B) Biotic Components: Living organisms present in an ecosystem.',
    '',
    '1. Which gas makes up about 78% of Earth atmosphere?',
    'A) Oxygen',
    'B) Nitrogen',
    'C) Argon',
    'D) Helium'
  ].join('\n');

  const res = E.parseExamDocument({ text: noteAndMcq, fileName: 'notes_mcq.pdf', mcqOnly: true });
  assert.equal(res.drafts.length, 1);
  assert.match(res.drafts[0].stemMd, /78% of Earth atmosphere/);
  assert.equal(res.drafts[0].answerKey, null);

  const notesContext = 'Earth atmosphere is composed mostly of Nitrogen gas (78%) and Oxygen (21%).';
  const auto = AI.autoAnswerMissingMcqKeysLocal(res.drafts, notesContext);
  assert.equal(auto.answeredCount, 1);
  assert.equal(res.drafts[0].answerKey.correctOptionId, 'b');
  assert.equal(res.drafts[0].autoAnswered, true);
  assert.equal(res.drafts[0].warnings.includes('missing_answer_key'), false);
});

test('script.js places Organize & Save above extracted drafts and exports + Add Question helpers', () => {
  const src = fs.readFileSync(new URL('../script.js', import.meta.url), 'utf8');
  const orgIdx = src.indexOf('Organize &amp; Save Approved Questions');
  const listIdx = src.indexOf('${filteredDrafts.map(');
  assert.ok(orgIdx > 0 && listIdx > 0 && orgIdx < listIdx, 'Organize & Save must appear above filteredDrafts list');
  assert.match(src, /openAddImportedDraftModal/);
  assert.match(src, /saveNewImportedDraft/);
});

test('QuizPilotAI exports Gemini test and extraction/notes-to-quiz helpers', async () => {
  assert.equal(typeof AI.testGeminiConnection, 'function');
  assert.equal(typeof AI.extractQuestionsWithGemini, 'function');
  assert.equal(typeof AI.generateQuestionsLocal, 'function');
  const emptyPing = await AI.testGeminiConnection('');
  assert.equal(emptyPing.ok, false);
});

test('parseExamDocument handles cross-page MCQ splits, inline options, and non-sequential number typos', () => {
  const res = E.parseExamDocument({
    sourceFileId: 'f_cross',
    sourceFilename: 'cross_page.pdf',
    mcqOnly: true,
    pages: [
      {
        page: 1,
        text: [
          '245. Which planet is closest to the Sun? A) Mercury B) Venus C) Earth D) Mars',
          '46. What is the chemical symbol for gold?'
        ].join('\n')
      },
      {
        page: 2,
        text: [
          'A)Ag B)Au C)Fe D)Cu',
          'Answer: B',
          '247. Which gas is most abundant in Earth atmosphere?',
          'A) Oxygen   B) Nitrogen   C) Argon   D) Carbon dioxide',
          'Answer: B',
          'Answer Key:',
          '245. A',
          '246. B'
        ].join('\n')
      }
    ]
  });

  assert.equal(res.drafts.length, 3);

  const q245 = res.drafts[0];
  assert.match(q245.stemMd, /closest to the Sun/);
  assert.equal(q245.options.length, 4);
  assert.equal(q245.options[0].textMd, 'Mercury');
  assert.equal(q245.options[3].textMd, 'Mars');
  assert.equal(q245.sourcePage, 1);
  assert.equal(q245.answerKey?.correctOptionId, 'a');

  const q246 = res.drafts[1];
  assert.match(q246.stemMd, /chemical symbol for gold/);
  assert.equal(q246.options.length, 4);
  assert.deepEqual(q246.options.map(o => o.textMd), ['Ag', 'Au', 'Fe', 'Cu']);
  assert.equal(q246.sourcePage, 1);
  assert.equal(q246.answerKey?.correctOptionId, 'b');

  const q247 = res.drafts[2];
  assert.equal(q247.sourcePage, 2);
  assert.equal(q247.options.length, 4);
  assert.equal(q247.answerKey?.correctOptionId, 'b');
});

test('commitApprovedDraftsToBanks shows saving buffer, saved confirmation prompt, and closes buffer on error', async () => {
  const noop = () => {};
  const elements = new Map();
  const makeEl = () => {
    const classes = new Set();
    return {
      style: {},
      className: '',
      classList: {
        toggle: (c, force) => (force === undefined ? (classes.has(c) ? classes.delete(c) : classes.add(c)) : (force ? classes.add(c) : classes.delete(c))),
        add: c => classes.add(c),
        remove: c => classes.delete(c),
        contains: c => classes.has(c)
      },
      dataset: {},
      setAttribute: noop,
      getAttribute: () => '',
      appendChild: noop,
      remove: noop,
      addEventListener: noop,
      querySelectorAll: () => [],
      querySelector: () => null,
      innerHTML: '',
      textContent: '',
      value: '',
      offsetWidth: 80,
      offsetLeft: 10
    };
  };
  const getEl = id => {
    if (String(id || '').startsWith('mq')) return null;
    if (!elements.has(id)) elements.set(id, makeEl());
    return elements.get(id);
  };
  const timers = [];
  const intervals = [];
  const sandbox = {
    console,
    setTimeout: (fn, ms) => { const id = setTimeout(fn, ms); timers.push(id); return id; },
    clearTimeout,
    setInterval: (fn, ms) => { const id = setInterval(fn, ms); intervals.push(id); return id; },
    clearInterval,
    URLSearchParams, Date, Math, JSON, Array, Object, String, Number, Boolean, Set, Map, Promise, RegExp, Error,
    window: null,
    document: {
      body: { classList: { toggle: noop, add: noop, remove: noop, contains: () => false }, appendChild: noop },
      documentElement: { style: { setProperty: noop }, setAttribute: noop, getAttribute: () => '' },
      getElementById: getEl,
      querySelectorAll: () => [],
      addEventListener: noop,
      removeEventListener: noop,
      createElement: () => makeEl()
    },
    navigator: {},
    localStorage: { getItem: () => null, setItem: noop, removeItem: noop },
    sessionStorage: { getItem: () => null, setItem: noop, removeItem: noop }
  };
  sandbox.window = sandbox;
  sandbox.window.addEventListener = noop;
  sandbox.window.removeEventListener = noop;
  sandbox.window.location = { origin: 'http://localhost:8080', pathname: '/', search: '' };
  sandbox.window.scrollTo = noop;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);

  try {
    for (const f of ['soundEngine.js', 'avatarEngine.js', 'parser.js', 'ai-studio.js', 'firebase-sync.js', 'script.js', 'arena-runner.js']) {
      const code = fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
      vm.runInContext(code, sandbox, { filename: f });
    }

    sandbox.QPState.user = { uid: 'creator-1', isAnonymous: false, displayName: 'Prof. Ada' };
    sandbox.QPState.appRoleMode = 'creator';
    sandbox.QPState.orgMode = 'combined';
    getEl('impTargetBank').value = '__new__';
    getEl('impNewBankTitle').value = 'Physics Midterm Bank';

    let bufferSeenActiveDuringSave = false;
    let bufferHtmlDuringSave = '';
    const origSave = sandbox.QuizPilotFirebase.saveBankAndQuestions;
    sandbox.QuizPilotFirebase.saveBankAndQuestions = async args => {
      const ov = getEl('appPromptOverlay');
      bufferSeenActiveDuringSave = ov.classList.contains('active');
      bufferHtmlDuringSave = ov.innerHTML;
      return origSave(args);
    };

    sandbox.QPState.reviewDrafts = [
      { id: 'd1', status: 'approved', type: 'single_mcq', subject: 'Physics', stemMd: 'Q1?', options: [{ id: 'a', textMd: '1' }, { id: 'b', textMd: '2' }], answerKey: { type: 'single_mcq', correctOptionId: 'a' } },
      { id: 'd2', status: 'approved', type: 'single_mcq', subject: 'Physics', stemMd: 'Q2?', options: [{ id: 'a', textMd: '3' }, { id: 'b', textMd: '4' }], answerKey: { type: 'single_mcq', correctOptionId: 'b' } }
    ];

    await sandbox.commitApprovedDraftsToBanks();

    assert.equal(bufferSeenActiveDuringSave, true, 'Saving buffer prompt must be active during cloud save');
    assert.match(bufferHtmlDuringSave, /qp-buffer-spinner/);
    assert.match(bufferHtmlDuringSave, /Saving 2 Approved Questions to Cloud\.\.\./);
    assert.equal(getEl('appPromptOverlay').classList.contains('active'), false, 'Saving buffer must close after save');
    assert.equal(sandbox.QPState._savingApprovedDrafts, false);

    const modalOv = getEl('modalOverlay');
    const modalContent = getEl('modalContent');
    assert.equal(modalOv.classList.contains('active'), true, 'Saved confirmation modal must open on success');
    assert.match(modalContent.innerHTML, /Saved to Cloud!/);
    assert.match(modalContent.innerHTML, /Physics Midterm Bank/);
    assert.match(modalContent.innerHTML, /View Question Bank/);

    // Error path: buffer must always close and show error toast
    sandbox.QuizPilotFirebase.saveBankAndQuestions = async () => {
      throw new Error('Network offline');
    };
    sandbox.QPState.reviewDrafts = [
      { id: 'd3', status: 'approved', type: 'single_mcq', subject: 'Physics', stemMd: 'Q3?', options: [{ id: 'a', textMd: '1' }, { id: 'b', textMd: '2' }], answerKey: { type: 'single_mcq', correctOptionId: 'a' } }
    ];
    await sandbox.commitApprovedDraftsToBanks();
    assert.equal(getEl('appPromptOverlay').classList.contains('active'), false, 'Saving buffer must close on error');
    assert.equal(sandbox.QPState._savingApprovedDrafts, false);
    assert.match(getEl('cloudSyncNotice').textContent, /Failed to save questions: Network offline/);
  } finally {
    timers.forEach(id => clearTimeout(id));
    intervals.forEach(id => clearInterval(id));
  }
});

test('parseExamDocument handles 2-column option grids, marker-only option lines, and Ans: B) Text', () => {
  const pdfItems = [
    { str: '1. Capital of France?', x: 40, y: 740, width: 160, height: 12 },
    { str: 'A) Berlin', x: 40, y: 715, width: 70, height: 12 },
    { str: 'B) Paris', x: 300, y: 715, width: 70, height: 12 },
    { str: 'C) Madrid', x: 40, y: 695, width: 75, height: 12 },
    { str: 'D) Rome', x: 300, y: 695, width: 70, height: 12 },
    { str: 'Ans: B) Paris', x: 40, y: 675, width: 90, height: 12 }
  ];
  const parsedPdf = E.parseExamDocument({
    pdfPages: [{ page: 1, items: pdfItems }],
    mcqOnly: true
  });
  assert.equal(parsedPdf.drafts.length, 1);
  assert.deepEqual(parsedPdf.drafts[0].options.map(o => o.textMd), ['Berlin', 'Paris', 'Madrid', 'Rome']);
  assert.equal(parsedPdf.drafts[0].answerKey?.correctOptionId, 'b');

  const markerOnlyText = [
    '2. Which gas is essential for respiration?',
    'A)',
    'Nitrogen',
    'B)',
    'Oxygen',
    'C)',
    'Argon',
    'D)',
    'Helium',
    'Answer: (B) Oxygen'
  ].join('\n');
  const parsedMarker = E.parseExamDocument({ text: markerOnlyText, mcqOnly: true });
  assert.equal(parsedMarker.drafts.length, 1);
  assert.deepEqual(parsedMarker.drafts[0].options.map(o => o.textMd), ['Nitrogen', 'Oxygen', 'Argon', 'Helium']);
  assert.equal(parsedMarker.drafts[0].answerKey?.correctOptionId, 'b');
});

test('joinQuizByPin and startLocalOrRemoteQuiz require a non-default nickname before entering a quiz', async () => {
  const els = new Map();
  const makeEl = (id = '') => {
    const classes = new Set();
    return {
      id,
      innerHTML: '',
      textContent: '',
      value: '',
      style: {},
      dataset: {},
      className: '',
      focused: false,
      focus() { this.focused = true; },
      classList: {
        add: (...cs) => cs.forEach(c => classes.add(c)),
        remove: (...cs) => cs.forEach(c => classes.delete(c)),
        toggle: (c, force) => {
          if (force === undefined) { if (classes.has(c)) classes.delete(c); else classes.add(c); }
          else if (force) classes.add(c);
          else classes.delete(c);
        },
        contains: c => classes.has(c)
      },
      setAttribute: () => {},
      getAttribute: () => '',
      addEventListener: () => {},
      appendChild: () => {},
      removeChild: () => {},
      remove: () => {},
      querySelector: () => null,
      querySelectorAll: () => []
    };
  };
  const getEl = id => {
    if (!els.has(id)) els.set(id, makeEl(id));
    return els.get(id);
  };
  const noop = () => {};
  const timers = [];
  const intervals = [];
  const sandbox = {
    console,
    setTimeout: (fn, ms) => { const id = setTimeout(fn, ms); timers.push(id); return id; },
    clearTimeout,
    setInterval: (fn, ms) => { const id = setInterval(fn, ms); intervals.push(id); return id; },
    clearInterval,
    URLSearchParams, Date, Math, JSON, Array, Object, String, Number, Boolean, Set, Map, Promise, RegExp, Error,
    window: null,
    document: {
      body: { classList: { toggle: noop, add: noop, remove: noop, contains: () => false }, appendChild: noop },
      documentElement: { style: { setProperty: noop }, setAttribute: noop, getAttribute: () => '' },
      getElementById: getEl,
      querySelectorAll: () => [],
      addEventListener: noop,
      removeEventListener: noop,
      createElement: () => makeEl()
    },
    navigator: {},
    localStorage: { getItem: () => null, setItem: noop, removeItem: noop },
    sessionStorage: { getItem: () => null, setItem: noop, removeItem: noop }
  };
  sandbox.window = sandbox;
  sandbox.window.addEventListener = noop;
  sandbox.window.removeEventListener = noop;
  sandbox.window.location = { origin: 'http://localhost:8080', pathname: '/', search: '' };
  sandbox.window.scrollTo = noop;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);

  try {
    for (const f of ['soundEngine.js', 'avatarEngine.js', 'parser.js', 'ai-studio.js', 'firebase-sync.js', 'script.js', 'arena-runner.js']) {
      const code = fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
      vm.runInContext(code, sandbox, { filename: f });
    }

    assert.equal(sandbox.QPState.profile.displayName, '', 'Guest profile must not default displayName to Player');
    assert.equal(sandbox.resolveConfiguredNickname(), '', 'resolveConfiguredNickname must return empty string by default');
    assert.equal(sandbox.resolveConfiguredNickname('Player'), '', 'resolveConfiguredNickname must reject default Player');

    let modalHtml = '';
    sandbox.openCustomModal = html => { modalHtml = html; };
    sandbox.showAppPrompt = () => {};

    const emptyRes = await sandbox.joinQuizByPin('QP-1234', '   ');
    assert.equal(emptyRes.ok, false);
    assert.equal(emptyRes.error, 'nickname_required');
    assert.match(modalHtml, /Choose a Nickname/i);

    modalHtml = '';
    const defaultNameRes = await sandbox.joinQuizByPin('QP-1234', 'Player');
    assert.equal(defaultNameRes.ok, false);
    assert.equal(defaultNameRes.error, 'nickname_required');
    assert.match(modalHtml, /Player/i);

    sandbox.QPState.workspace.quizzes = [{ id: 'qz1', title: 'Sample', mode: 'practice', joinCode: 'QP-1234', questions: [] }];
    modalHtml = '';
    const localRes = await sandbox.startLocalOrRemoteQuiz('qz1', 'practice');
    assert.equal(localRes.ok, false);
    assert.equal(localRes.error, 'nickname_required');
    assert.match(modalHtml, /Choose a Nickname/i);

    let lookedUp = false;
    sandbox.QuizPilotFirebase.lookupQuizByPin = async () => {
      lookedUp = true;
      return { quiz: { id: 'qz1', title: 'Sample', mode: 'practice', joinCode: 'QP-1234', questions: [] } };
    };
    // Reject player names shorter than 5 characters
    const resShort = await sandbox.joinQuizByPin('QP-1234', 'Alex');
    assert.equal(resShort.ok, false);
    assert.equal(resShort.error, 'nickname_too_short');
    assert.equal(sandbox.resolveConfiguredNickname('Sam'), '');
    assert.equal(sandbox.resolveConfiguredNickname('  ab  '), '');

    sandbox.openExamRunner = async () => {};
    await sandbox.joinQuizByPin('QP-1234', 'Priya');
    assert.equal(lookedUp, true, 'Valid nickname should proceed to quiz lookup');
    assert.equal(sandbox.QPState.profile.nickname, 'Priya');
    assert.equal(sandbox.resolveConfiguredNickname(), 'Priya');
  } finally {
    timers.forEach(id => clearTimeout(id));
    intervals.forEach(id => clearInterval(id));
  }
});

test('anti-cheat logs screenshot shortcuts, print attempts, and backgrounding with deduplication', () => {
  const els = new Map();
  const makeEl = (id = '') => {
    const classes = new Set();
    return {
      id,
      innerHTML: '',
      textContent: '',
      value: '',
      style: {},
      dataset: {},
      className: '',
      parentNode: null,
      classList: {
        add: (...cs) => cs.forEach(c => classes.add(c)),
        remove: (...cs) => cs.forEach(c => classes.delete(c)),
        toggle: (c, force) => {
          if (force === undefined) { if (classes.has(c)) classes.delete(c); else classes.add(c); }
          else if (force) classes.add(c);
          else classes.delete(c);
        },
        contains: c => classes.has(c)
      },
      setAttribute: () => {},
      getAttribute: () => '',
      addEventListener: () => {},
      appendChild(child) { child.parentNode = this; if (child.id) els.set(child.id, child); },
      removeChild(child) { child.parentNode = null; if (child.id) els.delete(child.id); },
      remove: () => {},
      querySelector: () => null,
      querySelectorAll: () => []
    };
  };
  const getEl = id => {
    if (!els.has(id)) els.set(id, makeEl(id));
    return els.get(id);
  };
  const noop = () => {};
  const timers = [];
  const intervals = [];
  const sandbox = {
    console,
    setTimeout: (fn, ms) => { const id = setTimeout(fn, ms); timers.push(id); return id; },
    clearTimeout,
    setInterval: (fn, ms) => { const id = setInterval(fn, ms); intervals.push(id); return id; },
    clearInterval,
    URLSearchParams, Date, Math, JSON, Array, Object, String, Number, Boolean, Set, Map, Promise, RegExp, Error,
    window: null,
    document: {
      visibilityState: 'visible',
      body: { classList: { toggle: noop, add: noop, remove: noop, contains: () => false }, appendChild: noop },
      documentElement: { style: { setProperty: noop }, setAttribute: noop, getAttribute: () => '' },
      getElementById: id => els.get(id) || (id === 'runnerOverlay' ? getEl(id) : null),
      querySelectorAll: () => [],
      addEventListener: noop,
      removeEventListener: noop,
      createElement: () => makeEl()
    },
    navigator: {},
    localStorage: { getItem: () => null, setItem: noop, removeItem: noop },
    sessionStorage: { getItem: () => null, setItem: noop, removeItem: noop }
  };
  sandbox.window = sandbox;
  sandbox.window.addEventListener = noop;
  sandbox.window.removeEventListener = noop;
  sandbox.window.location = { origin: 'http://localhost:8080', pathname: '/', search: '' };
  sandbox.window.scrollTo = noop;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);

  try {
    for (const f of ['soundEngine.js', 'avatarEngine.js', 'parser.js', 'ai-studio.js', 'firebase-sync.js', 'script.js', 'arena-runner.js']) {
      const code = fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
      vm.runInContext(code, sandbox, { filename: f });
    }

    sandbox.QPState.runner = {
      type: 'exam',
      phase: 'active',
      currentIndex: 2,
      tabSwitchCount: 0,
      suspiciousLog: [],
      quiz: { id: 'q1', title: 'Test' },
      questions: [{ id: 'x1' }, { id: 'x2' }, { id: 'x3' }]
    };

    // 1. PrintScreen on keyup
    sandbox.onRunnerKeyUp({ key: 'PrintScreen', code: 'PrintScreen', keyCode: 44 });
    assert.equal(sandbox.QPState.runner.tabSwitchCount, 1);
    assert.equal(sandbox.QPState.runner.suspiciousLog[0].type, 'screenshot_attempt');
    assert.equal(sandbox.QPState.runner.suspiciousLog[0].qIndex, 2);
    assert.equal(getEl('runnerOverlay').classList.contains('is-privacy-shielded'), true);

    // Dedup rapid duplicate PrintScreen
    sandbox.onRunnerKeyUp({ key: 'PrintScreen', code: 'PrintScreen', keyCode: 44 });
    assert.equal(sandbox.QPState.runner.tabSwitchCount, 1);

    // 2. Win/Cmd + Shift + S on keydown (after clearing dedup timestamp)
    sandbox.QPState.runner._lastScreenshotLogMs = 0;
    let prevented = false;
    sandbox.onArenaKeyDown({ key: 'S', metaKey: true, shiftKey: true, preventDefault() { prevented = true; } });
    assert.equal(prevented, true);
    assert.equal(sandbox.QPState.runner.tabSwitchCount, 2);
    assert.equal(sandbox.QPState.runner.suspiciousLog[1].type, 'screenshot_attempt');

    // 3. Backgrounding (visibilitychange hidden + rapid pagehide deduplicated)
    sandbox.document.visibilityState = 'hidden';
    sandbox.onRunnerVisibilityChange();
    sandbox.onRunnerPageHide();
    assert.equal(sandbox.QPState.runner.tabSwitchCount, 3);
    assert.equal(sandbox.QPState.runner.suspiciousLog[2].type, 'app_backgrounded');

    // 4. Print dialog attempt
    sandbox.onRunnerBeforePrint();
    assert.equal(sandbox.QPState.runner.tabSwitchCount, 4);
    assert.equal(sandbox.QPState.runner.suspiciousLog[3].type, 'print_or_pdf_attempt');

    // 4b. Copy / Cut / Select / Ctrl+C / Ctrl+S blocked during active quiz
    let copyPrevented = false;
    let clearedClipboard = null;
    sandbox.onRunnerCopyPaste({
      type: 'copy',
      preventDefault() { copyPrevented = true; },
      stopPropagation() {},
      clipboardData: { setData(_t, v) { clearedClipboard = v; } }
    });
    assert.equal(copyPrevented, true, 'copy event must be prevented during active quiz');
    assert.equal(clearedClipboard, '', 'clipboardData must be cleared on copy attempt');

    let selectPrevented = false;
    sandbox.onRunnerSelectOrDrag({ target: { tagName: 'DIV' }, preventDefault() { selectPrevented = true; } });
    assert.equal(selectPrevented, true, 'text selection on question text must be blocked');

    let inputSelectPrevented = false;
    sandbox.onRunnerSelectOrDrag({ target: { tagName: 'INPUT' }, preventDefault() { inputSelectPrevented = true; } });
    assert.equal(inputSelectPrevented, false, 'inputs must remain selectable for typing');

    let ctrlCPrevented = false;
    sandbox.onArenaKeyDown({ key: 'c', ctrlKey: true, target: { tagName: 'DIV' }, preventDefault() { ctrlCPrevented = true; } });
    assert.equal(ctrlCPrevented, true, 'Ctrl+C must be blocked on quiz text');

    let ctrlSPrevented = false;
    sandbox.onArenaKeyDown({ key: 's', ctrlKey: true, target: { tagName: 'DIV' }, preventDefault() { ctrlSPrevented = true; } });
    assert.equal(ctrlSPrevented, true, 'Ctrl+S save page must be blocked during active quiz');

    // 5. Returning to visible does NOT auto-dismiss screenshot warning shield
    sandbox.document.visibilityState = 'visible';
    sandbox.onRunnerVisibilityChange();
    assert.equal(getEl('runnerOverlay').classList.contains('is-privacy-shielded'), true);
    assert.equal(sandbox.QPState.runner._shieldReason, 'screenshot');

    // 6. Blur right after screenshot does NOT downgrade shield reason to background
    sandbox.QPState.runner._lastFocusLossMs = 0;
    sandbox.onRunnerWindowBlur();
    assert.equal(sandbox.QPState.runner._shieldReason, 'screenshot');

    // 7. Manual dismiss clears screenshot shield; background shield auto-dismisses on focus
    sandbox.hidePrivacyShield();
    assert.equal(getEl('runnerOverlay').classList.contains('is-privacy-shielded'), false);
    sandbox.showPrivacyShield('background');
    sandbox.onRunnerWindowFocus();
    assert.equal(getEl('runnerOverlay').classList.contains('is-privacy-shielded'), false);

    // 8. Skip button logic blocks skipping once answered (live & exam)
    sandbox.QPState.runner = {
      type: 'exam',
      phase: 'active',
      currentIndex: 0,
      questions: [{ id: 'q1' }, { id: 'q2' }],
      answers: { q1: { type: 'single_mcq', optionId: 'a' } },
      skipped: {},
      flagged: {},
      quiz: { id: 'qz1', title: 'Test' }
    };
    sandbox.skipExamQuestion();
    assert.equal(sandbox.QPState.runner.currentIndex, 0, 'Exam skip must not advance when answered');
    assert.equal(sandbox.QPState.runner.skipped.q1, undefined);

    sandbox.QPState.runner = {
      type: 'live',
      session: { status: 'active', currentQuestionIndex: 0, totalQuestions: 2 },
      questions: [{ id: 'q1' }, { id: 'q2' }],
      viewIndex: 0,
      answersByIdx: { 0: { choice: 'a', answerObj: { type: 'single_mcq', optionId: 'a' } } },
      skippedByIdx: {},
      myGrade: { score: 1000, streak: 2, rank: 1 },
      playerName: 'Prajwal',
      uid: 'u1'
    };
    sandbox.skipLiveQuestion();
    assert.equal(sandbox.QPState.runner.viewIndex, 0, 'Live skip must not advance when answered');
    assert.equal(sandbox.QPState.runner.skippedByIdx[0], undefined);

    // 9. Live HUD stats update in place without rebuilding palette
    getEl('liveHudPlayerName');
    getEl('liveHudPlayerScore');
    sandbox.updateLiveHudStatsDom(sandbox.QPState.runner);
    assert.equal(getEl('liveHudPlayerName').textContent, '#1 Prajwal');
    assert.match(getEl('liveHudPlayerScore').innerHTML, /1000 PTS/);
  } finally {
    timers.forEach(id => clearTimeout(id));
    intervals.forEach(id => clearInterval(id));
  }
});

test('joinQuizByPin rejects duplicate live usernames and allows same-UID rejoin', async () => {
  const els = new Map();
  const makeEl = (id = '') => {
    const classes = new Set();
    return {
      id,
      innerHTML: '',
      textContent: '',
      value: '',
      style: {},
      dataset: {},
      className: '',
      focus: () => {},
      classList: {
        add: (...cs) => cs.forEach(c => classes.add(c)),
        remove: (...cs) => cs.forEach(c => classes.delete(c)),
        toggle: (c, force) => {
          if (force === undefined) { if (classes.has(c)) classes.delete(c); else classes.add(c); }
          else if (force) classes.add(c);
          else classes.delete(c);
        },
        contains: c => classes.has(c)
      },
      setAttribute: () => {},
      getAttribute: () => '',
      addEventListener: () => {},
      appendChild: () => {},
      removeChild: () => {},
      remove: () => {},
      querySelector: () => null,
      querySelectorAll: () => []
    };
  };
  const getEl = id => {
    if (!els.has(id)) els.set(id, makeEl(id));
    return els.get(id);
  };
  const noop = () => {};
  const timers = [];
  const intervals = [];
  const sandbox = {
    console,
    setTimeout: (fn, ms) => { const id = setTimeout(fn, ms); timers.push(id); return id; },
    clearTimeout,
    setInterval: (fn, ms) => { const id = setInterval(fn, ms); intervals.push(id); return id; },
    clearInterval,
    URLSearchParams, Date, Math, JSON, Array, Object, String, Number, Boolean, Set, Map, Promise, RegExp, Error,
    window: null,
    document: {
      body: { classList: { toggle: noop, add: noop, remove: noop, contains: () => false }, appendChild: noop },
      documentElement: { style: { setProperty: noop }, setAttribute: noop, getAttribute: () => '' },
      getElementById: getEl,
      querySelectorAll: () => [],
      addEventListener: noop,
      removeEventListener: noop,
      createElement: () => makeEl()
    },
    navigator: {},
    localStorage: { getItem: () => null, setItem: noop, removeItem: noop },
    sessionStorage: { getItem: () => null, setItem: noop, removeItem: noop }
  };
  sandbox.window = sandbox;
  sandbox.window.addEventListener = noop;
  sandbox.window.removeEventListener = noop;
  sandbox.window.location = { origin: 'http://localhost:8080', pathname: '/', search: '' };
  sandbox.window.scrollTo = noop;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);

  try {
    for (const f of ['soundEngine.js', 'avatarEngine.js', 'parser.js', 'ai-studio.js', 'firebase-sync.js', 'script.js', 'arena-runner.js']) {
      const code = fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
      vm.runInContext(code, sandbox, { filename: f });
    }

    let modalHtml = '';
    sandbox.openCustomModal = html => { modalHtml = html; };
    sandbox.showAppPrompt = () => {};
    sandbox.QuizPilotFirebase.lookupQuizByPin = async () => ({
      quiz: { id: 'q1', title: 'Live Quiz', mode: 'live', joinCode: 'QP-9999', questions: [] },
      liveSession: { code: 'QP-9999', status: 'active' }
    });
    sandbox.QuizPilotFirebase.ensureAnonymousGuest = async () => ({ uid: 'new_user_2', isAnonymous: true });
    sandbox.QuizPilotFirebase.isLiveUsernameTaken = async (code, name, uid) => {
      if (String(name).trim().toLowerCase() === 'prajwal' && uid !== 'owner_uid_1') {
        return { taken: true, existingName: 'Prajwal' };
      }
      return { taken: false };
    };

    const resTaken = await sandbox.joinQuizByPin('QP-9999', '  prajwal  ');
    assert.equal(resTaken.ok, false);
    assert.equal(resTaken.error, 'username_taken');
    assert.match(modalHtml, /Username Taken/i);
    assert.match(modalHtml, /already taken/i);
    assert.notEqual(sandbox.QPState.profile.nickname, 'prajwal', 'Taken username must not be saved to profile');

    // Flame streak pill and per-question points badge render cleanly
    const streakZero = sandbox.renderStreakPillHtml('liveStreakPill', 0, true);
    assert.match(streakZero, /is-zero/);
    assert.match(streakZero, /<svg/);
    const streakHot = sandbox.renderStreakPillHtml('liveStreakPill', 4, true);
    assert.match(streakHot, /is-hot/);
    assert.match(streakHot, /3×/);
    const ptsWin = sandbox.renderQuestionPointsPillHtml('liveQuestionPtsPill', { points: 2400, isCorrect: true, mult: 2 }, true);
    assert.match(ptsWin, /is-correct/);
    assert.match(ptsWin, /\+2400 PTS/);
    assert.match(ptsWin, /2×/);
    const ptsLoss = sandbox.renderQuestionPointsPillHtml('examQuestionPtsPill', { points: -0.5, isCorrect: false }, false);
    assert.match(ptsLoss, /is-wrong/);
    assert.match(ptsLoss, /-0\.5 pts/);

    // High-entropy randomization preserves IDs and supports live resume order restoration
    const srcQs = Array.from({ length: 12 }, (_, i) => ({
      id: `q${i + 1}`,
      type: 'single_mcq',
      stemMd: `Q${i + 1}`,
      options: [
        { id: 'a', textMd: 'A' },
        { id: 'b', textMd: 'B' },
        { id: 'c', textMd: 'C' },
        { id: 'd', textMd: 'D' }
      ]
    }));
    const shuf = sandbox.buildShuffledLiveQuestions(srcQs, { shuffleQuestions: true, shuffleOptions: true }, null);
    assert.equal(shuf.questions.length, 12);
    assert.equal(new Set(shuf.origIdxByViewIdx).size, 12, 'All original question indices must appear exactly once');
    shuf.questions.forEach((q, vIdx) => {
      assert.equal(q.id, srcQs[shuf.origIdxByViewIdx[vIdx]].id, 'origIdxByViewIdx must map accurately to original question');
      assert.equal(new Set(q.options.map(o => o.id)).size, 4, 'All option IDs must be preserved after shuffle');
    });
    const orderIds = shuf.questions.map(q => q.id);
    const optOrders = Object.fromEntries(shuf.questions.map(q => [q.id, q.options.map(o => o.id)]));
    const restored = sandbox.buildShuffledLiveQuestions(srcQs, { shuffleQuestions: true, shuffleOptions: true }, { questionOrder: orderIds, optionOrders: optOrders });
    assert.deepEqual(restored.questions.map(q => q.id), orderIds, 'Resume must preserve exact shuffled question order');
    assert.deepEqual(restored.questions[0].options.map(o => o.id), optOrders[orderIds[0]], 'Resume must preserve exact shuffled option order');

    // Host retry grouping computes totalAttempts, retries, best score, and improvement trend
    const groups = sandbox.buildPlayerRetryGroups([
      { id: 'a1', quizId: 'qz1', quizTitle: 'Bio', participantName: 'Prajwal', score: 1200, maxScore: 3000, accuracyPct: 40, submittedAt: '2026-12-20T10:00:00Z' },
      { id: 'a2', quizId: 'qz1', quizTitle: 'Bio', participantName: 'prajwal ', score: 2700, maxScore: 3000, accuracyPct: 90, submittedAt: '2026-12-20T10:15:00Z' },
      { id: 'a3', quizId: 'qz1', quizTitle: 'Bio', participantName: 'Alex', score: 1800, maxScore: 3000, accuracyPct: 60, submittedAt: '2026-12-20T10:05:00Z' }
    ]);
    assert.equal(groups.length, 2);
    assert.equal(groups[0].participantName, 'Prajwal');
    assert.equal(groups[0].totalAttempts, 2);
    assert.equal(groups[0].retries, 1);
    assert.equal(groups[0].bestAtt.score, 2700);
    assert.equal(groups[0].accDelta, 50);
    assert.equal(groups[1].retries, 0);

    // Public leaderboard entries strictly expose only identity + score (no attempted/correct/accuracy/streak)
    const stripped = sandbox.toPublicLeaderboardEntries([
      {
        uid: 'u1',
        name: 'Alice',
        score: 2650,
        attemptedCount: 3,
        correctCount: 2,
        accuracyPct: 67,
        streak: 2,
        bestStreak: 2,
        lastQuestionCorrect: true,
        lastPointsDelta: 1200,
        avatarConfig: { skinTone: 'tone_1' },
        level: 4
      }
    ]);
    assert.deepEqual(Object.keys(stripped[0]).sort(), ['avatarConfig', 'level', 'name', 'score', 'uid']);
    assert.equal(stripped[0].score, 2650);
    assert.equal(stripped[0].correctCount, undefined);
    assert.equal(stripped[0].attemptedCount, undefined);
    assert.equal(stripped[0].accuracyPct, undefined);

    // Host live player stats compute exact attempted & correct counts per player
    const hostStats = sandbox.computeHostLivePlayerStats({
      session: { currentQuestionIndex: 1, totalQuestions: 3 },
      fullQuestions: [
        { id: 'q1', type: 'single_mcq', marks: 1, answerKey: { type: 'single_mcq', correctOptionId: 'a' } },
        { id: 'q2', type: 'single_mcq', marks: 1, answerKey: { type: 'single_mcq', correctOptionId: 'b' } },
        { id: 'q3', type: 'single_mcq', marks: 1, answerKey: { type: 'single_mcq', correctOptionId: 'c' } }
      ],
      participants: {
        u1: {
          uid: 'u1',
          displayName: 'Alice',
          answers: {
            0: { answer: { type: 'single_mcq', optionId: 'a' }, elapsedMs: 3000 },
            1: { answer: { type: 'single_mcq', optionId: 'd' }, elapsedMs: 4000 }
          }
        },
        u2: {
          uid: 'u2',
          displayName: 'Bob',
          answers: {
            0: { answer: { type: 'single_mcq', optionId: 'a' }, elapsedMs: 6000 },
            1: { answer: { type: 'single_mcq', optionId: 'b' }, elapsedMs: 6000 },
            2: { answer: { type: 'single_mcq', optionId: 'c' }, elapsedMs: 6000 }
          }
        }
      },
      bots: []
    });
    assert.equal(hostStats.length, 2);
    assert.equal(hostStats[0].name, 'Bob');
    assert.equal(hostStats[0].attemptedCount, 3);
    assert.equal(hostStats[0].correctCount, 3);
    assert.equal(hostStats[0].totalQuestions, 3);
    assert.equal(hostStats[1].name, 'Alice');
    assert.equal(hostStats[1].attemptedCount, 2);
    assert.equal(hostStats[1].correctCount, 1);
    assert.equal(hostStats[1].totalQuestions, 3);

    // Source-level sanity: player leaderboard markup must not show accuracy % or streak for other players
    const runnerSrc = fs.readFileSync(new URL('../arena-runner.js', import.meta.url), 'utf8');
    const fbSrc = fs.readFileSync(new URL('../firebase-sync.js', import.meta.url), 'utf8');
    assert.doesNotMatch(runnerSrc, /% ACC/);
    assert.match(runnerSrc, /\.collection\('roster'\)\.onSnapshot/);
    assert.match(fbSrc, /collection\('roster'\)/);
  } finally {
    timers.forEach(id => clearTimeout(id));
    intervals.forEach(id => clearInterval(id));
  }
});

test('parseExamDocument decodes HTML entities, strips BOM, flags duplicate Q#, matches option-text answers & trailing inline answers', () => {
  const sample = [
    '\uFEFF1. Energy obtained from the Earth&#39;s hot interior is called:',
    'A.Geothermal energy',
    'B. Biomass energy',
    'C. Thermal &amp; wind energy',
    'D. None',
    'ANSWER: A.',
    '',
    '39. First question numbered 39:',
    'A. Safety training',
    'B. Skip checks',
    'C. Ignore PPE',
    'D. Cut maintenance',
    'Answer: A. Safety training',
    '',
    '39. Second question also numbered 39:',
    'A. Preventive maintenance',
    'B. Wait for failure',
    'C. Reduce safety',
    'D. Remove alarms',
    'ANSWER:A',
    '',
    '40. A nuclear power plant in Karnataka is located at:',
    'A. Bhadravathi',
    'B. Kaiga',
    'C. Raichur',
    'D. Sandur',
    'Answer: Kaiga',
    '',
    '41. The long-term temperature goal of the Paris Agreement is to:',
    'A. Do nothing',
    'B. Allow 4&deg;C rise',
    'C. Stop everything',
    'D. Hold temperature well below 2°C and',
    'pursue efforts to limit it to 1.5°C ANSWER: D'
  ].join('\n');

  const res = E.parseExamDocument({ sourceFileId: 'civ', sourceFilename: 'civ.txt', text: sample });
  assert.equal(res.drafts.length, 5, 'Must keep all 5 distinct questions including duplicate Q39');
  assert.equal(res.stats.duplicateQuestionNumbers.length, 1);
  assert.equal(res.stats.duplicateQuestionNumbers[0].questionNumber, 39);
  assert.match(res.drafts[0].stemMd, /Earth's hot interior/, 'Must decode &#39; and strip BOM');
  assert.equal(res.drafts[0].options[0].textMd, 'Geothermal energy', 'Must parse no-space A.Option');
  assert.match(res.drafts[0].options[2].textMd, /Thermal & wind energy/, 'Must decode &amp;');
  assert.equal(res.drafts[0].answerKey?.correctOptionId, 'a', 'Must accept ANSWER: A.');
  assert.ok(res.drafts[1].warnings.includes('duplicate_question_number'), 'First Q39 flagged');
  assert.ok(res.drafts[2].warnings.includes('duplicate_question_number'), 'Second Q39 flagged');
  assert.equal(res.drafts[1].answerKey?.correctOptionId, 'a', 'Must accept Answer: A. text');
  assert.equal(res.drafts[2].answerKey?.correctOptionId, 'a', 'Must accept no-space ANSWER:A');
  assert.equal(res.drafts[3].answerKey?.correctOptionId, 'b', 'Must match exact option text Answer: Kaiga');
  assert.equal(res.drafts[4].options[1].textMd, 'Allow 4°C rise', 'Must decode &deg;');
  assert.equal(res.drafts[4].options[3].textMd, 'Hold temperature well below 2°C and pursue efforts to limit it to 1.5°C', 'Must join soft-wrapped option line and strip trailing ANSWER:');
  assert.equal(res.drafts[4].answerKey?.correctOptionId, 'd', 'Must extract trailing inline ANSWER: D');
});

test('sanitizeBankQuestionForFirestore strictly matches Firestore rules schema & quiz builder retries empty cached banks', async () => {
  const fbSrc = fs.readFileSync(new URL('../firebase-sync.js', import.meta.url), 'utf8');
  const runnerSrc = fs.readFileSync(new URL('../arena-runner.js', import.meta.url), 'utf8');
  assert.match(fbSrc, /sanitizeBankQuestionForFirestore/);
  assert.match(fbSrc, /const CHUNK_SIZE = 40/);
  assert.match(fbSrc, /fallback to single writes/);
  assert.match(runnerSrc, /cached\.length === 0 && expected > 0/);
  assert.match(runnerSrc, /reloadQuizBuilderBank/);

  // Test sanitizer output directly in minimal sandbox
  const sandbox = { console, Date, Math, JSON, Array, Object, String, Number, Boolean, Set, Map, Promise, RegExp, Error, localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} } };
  sandbox.globalThis = sandbox;
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fbSrc, sandbox, { filename: 'firebase-sync.js' });

  const clean = sandbox.QuizPilotFirebase.sanitizeBankQuestionForFirestore({
    id: 'q_test',
    stemMd: '   What is 2 + 2?   ',
    type: 'single_mcq',
    options: [{ id: 'a', textMd: '4' }, { id: 'b', textMd: '5' }],
    answerKey: { type: 'single_mcq', correctOptionId: 'a', extraRogueKey: 'SHOULD_DROP' },
    shortAnswerRules: { acceptedAnswers: ['4'], bogusKey: true },
    marks: 0,
    negativeMarks: -1,
    sourcePage: 0,
    subject: '',
    topic: '',
    difficulty: 'impossible',
    cropDataUrl: 'data:image/png;base64,' + 'A'.repeat(400001)
  }, 'bank_1', 'uid_1', 'Math');

  assert.equal(clean.bankId, 'bank_1');
  assert.equal(clean.ownerUid, 'uid_1');
  assert.equal(clean.stemMd, 'What is 2 + 2?');
  assert.equal(clean.answerKey.extraRogueKey, undefined, 'Must strip disallowed answerKey fields');
  assert.equal(clean.shortAnswerRules.bogusKey, undefined, 'Must strip disallowed shortAnswerRules fields');
  assert.equal(clean.marks, 1, 'Marks must be > 0');
  assert.equal(clean.negativeMarks, 0, 'Negative marks must be >= 0');
  assert.equal(clean.sourcePage, 1, 'sourcePage must be >= 1');
  assert.equal(clean.subject, 'Math', 'Empty subject falls back to bank defaultSubject');
  assert.equal(clean.topic, 'General', 'Empty topic falls back to General');
  assert.equal(clean.difficulty, 'medium', 'Invalid difficulty coerced to medium');
  assert.equal(clean.cropDataUrl, null, 'Oversized cropDataUrl stripped');
  assert.ok(clean.warnings.includes('oversized_crop_stripped'));
});

test('reattemptCurrentQuiz resets live attempts cleanly & host analytics shows correct/total per attempt only to host', async () => {
  const els = new Map();
  const makeEl = (id = '') => ({
    id,
    innerHTML: '',
    textContent: '',
    value: '',
    style: {},
    dataset: {},
    className: '',
    classList: { add: () => {}, remove: () => {}, toggle: () => {}, contains: () => false },
    setAttribute: () => {},
    getAttribute: () => '',
    addEventListener: () => {},
    appendChild: () => {},
    removeChild: () => {},
    remove: () => {},
    querySelector: () => null,
    querySelectorAll: () => []
  });
  const getEl = id => {
    if (!els.has(id)) els.set(id, makeEl(id));
    return els.get(id);
  };
  const noop = () => {};
  const timers = [];
  const intervals = [];
  const sandbox = {
    console,
    setTimeout: (fn, ms) => { const id = setTimeout(fn, ms); timers.push(id); return id; },
    clearTimeout,
    setInterval: (fn, ms) => { const id = setInterval(fn, ms); intervals.push(id); return id; },
    clearInterval,
    URLSearchParams, Date, Math, JSON, Array, Object, String, Number, Boolean, Set, Map, Promise, RegExp, Error,
    window: null,
    document: {
      body: { classList: { toggle: noop, add: noop, remove: noop, contains: () => false }, appendChild: noop },
      documentElement: { style: { setProperty: noop }, setAttribute: noop, getAttribute: () => '' },
      getElementById: getEl,
      querySelectorAll: () => [],
      addEventListener: noop,
      removeEventListener: noop,
      createElement: () => makeEl()
    },
    navigator: {},
    localStorage: { getItem: () => null, setItem: noop, removeItem: noop },
    sessionStorage: { getItem: () => null, setItem: noop, removeItem: noop }
  };
  sandbox.window = sandbox;
  sandbox.window.addEventListener = noop;
  sandbox.window.removeEventListener = noop;
  sandbox.window.location = { origin: 'http://localhost:8080', pathname: '/', search: '' };
  sandbox.window.scrollTo = noop;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);

  try {
    for (const f of ['soundEngine.js', 'avatarEngine.js', 'parser.js', 'ai-studio.js', 'firebase-sync.js', 'script.js', 'arena-runner.js']) {
      const code = fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
      vm.runInContext(code, sandbox, { filename: f });
    }

    // 1. Simulated live reattempt resets all prior state
    const qs = [
      { id: 'q1', type: 'single_mcq', stemMd: 'Q1?', options: [{ id: 'a', textMd: 'A' }, { id: 'b', textMd: 'B' }] },
      { id: 'q2', type: 'single_mcq', stemMd: 'Q2?', options: [{ id: 'a', textMd: 'A' }, { id: 'b', textMd: 'B' }] }
    ];
    sandbox.QPState.runner = {
      type: 'live',
      isSimulated: true,
      code: 'QP-1010',
      playerName: 'Prajwal',
      quiz: { id: 'qz1', title: 'Bio', questions: qs },
      questions: qs,
      session: { code: 'QP-1010', status: 'ended', title: 'Bio', currentQuestionIndex: 1, totalQuestions: 2 },
      bots: [],
      myGrade: { score: 2400, streak: 2, bestStreak: 2, rank: 1, correctCount: 2 },
      answersByIdx: { 0: { choice: 'a' }, 1: { choice: 'a' } },
      skippedByIdx: { 1: true },
      liveFeedbackByIdx: { 0: { isCorrect: true } },
      livePointsByIdx: { 0: { points: 1200, isCorrect: true } },
      liveStreak: 2,
      liveBestStreak: 2,
      liveScoreLocal: 2400,
      liveFinished: true,
      liveReviewOpen: true,
      showAttemptSummary: true,
      showAnswerReview: true,
      _xpRecorded: true,
      _liveXpRecorded: true,
      _matchTimeExpired: true,
      viewIndex: 1
    };
    await sandbox.reattemptCurrentQuiz();
    const afterSim = sandbox.QPState.runner;
    assert.equal(afterSim.session.status, 'lobby');
    assert.equal(Object.keys(afterSim.answersByIdx).length, 0);
    assert.equal(Object.keys(afterSim.liveFeedbackByIdx).length, 0);
    assert.equal(Object.keys(afterSim.livePointsByIdx).length, 0);
    assert.equal(afterSim.liveScoreLocal, 0);
    assert.equal(afterSim.liveStreak, 0);
    assert.equal(afterSim.liveFinished, false);
    assert.equal(afterSim.showAttemptSummary, false);
    assert.equal(afterSim.showAnswerReview, false);
    assert.equal(afterSim._xpRecorded, false);
    assert.equal(afterSim._liveXpRecorded, false);
    assert.equal(afterSim._matchTimeExpired, false);

    // 2. Real ended live quiz reattempt opens fresh self-paced run instead of bouncing back to podium
    let openedExam = false;
    const origLookup = sandbox.QuizPilotFirebase.lookupQuizByPin;
    sandbox.QuizPilotFirebase.lookupQuizByPin = async () => ({
      quiz: { id: 'qz1', title: 'Bio', questions: qs },
      liveSession: { code: 'QP-2020', status: 'ended', title: 'Bio' }
    });
    sandbox.QuizPilotFirebase.ensureAnonymousGuest = async () => ({ uid: 'u_player', isAnonymous: true });
    sandbox.QPState.runner = {
      type: 'live',
      isSimulated: false,
      code: 'QP-2020',
      playerName: 'Prajwal',
      quiz: { id: 'qz1', title: 'Bio', questions: qs, durationMinutes: 0 },
      session: { code: 'QP-2020', status: 'ended', title: 'Bio' }
    };
    await sandbox.reattemptCurrentQuiz();
    openedExam = sandbox.QPState.runner?.type === 'exam' && sandbox.QPState.runner?.mode === 'practice';
    assert.equal(openedExam, true, 'Ended live quiz reattempt must start fresh practice runner');
    sandbox.QuizPilotFirebase.lookupQuizByPin = origLookup;

    // 3. getAttemptCorrectTotal computes accurate correct/total
    assert.deepEqual(
      { ...sandbox.getAttemptCorrectTotal({ correctCount: 18, incorrectCount: 2, unansweredCount: 5 }) },
      { correct: 18, total: 25 }
    );
    assert.deepEqual(
      { ...sandbox.getAttemptCorrectTotal({ correctCount: 3, results: [{}, {}, {}, {}] }) },
      { correct: 3, total: 4 }
    );
    assert.deepEqual(
      { ...sandbox.getAttemptCorrectTotal({ correctCount: 7, quizId: 'qz_len' }, [{ id: 'qz_len', questions: new Array(10).fill({}) }]) },
      { correct: 7, total: 10 }
    );

    // 4. Host analytics shows correct/total per attempt; non-host/student is blocked
    sandbox.QPState.workspace = {
      quizzes: [{ id: 'qz1', title: 'Bio Quiz', questions: qs }],
      attempts: [
        { id: 'a1', quizId: 'qz1', quizTitle: 'Bio Quiz', participantName: 'Prajwal', score: 1500, maxScore: 3000, accuracyPct: 50, correctCount: 1, incorrectCount: 1, unansweredCount: 0, submittedAt: '2026-12-23T10:00:00Z' },
        { id: 'a2', quizId: 'qz1', quizTitle: 'Bio Quiz', participantName: 'Prajwal', score: 3000, maxScore: 3000, accuracyPct: 100, correctCount: 2, incorrectCount: 0, unansweredCount: 0, submittedAt: '2026-12-23T10:15:00Z' }
      ]
    };
    sandbox.QPState.user = { uid: 'guest_1', isAnonymous: true };
    sandbox.QPState.appRoleMode = 'player';
    sandbox.renderAnalyticsView();
    assert.match(getEl('quizzesSubContainer').innerHTML, /Host Analytics Only/i);
    assert.doesNotMatch(getEl('quizzesSubContainer').innerHTML, /1\/2 correct/);

    sandbox.QPState.user = { uid: 'host_1', isAnonymous: false };
    sandbox.QPState.appRoleMode = 'creator';
    sandbox.renderAnalyticsView();
    const hostHtml = getEl('quizzesSubContainer').innerHTML;
    assert.match(hostHtml, /2 attempts · 1 retry/);
    assert.match(hostHtml, /1\/2 correct/);
    assert.match(hostHtml, /2\/2 correct/);

    // 5. Runner source guarantees active live reattempt skips answer hydration & resets answers
    const runnerSrc = fs.readFileSync(new URL('../arena-runner.js', import.meta.url), 'utf8');
    assert.match(runnerSrc, /isReattempt && typeof FB\.resetLiveParticipantAnswers === 'function'/);
    assert.match(runnerSrc, /!isReattempt && existingDoc\?\.answers/);
    assert.match(runnerSrc, /'Correct', 'Total Questions'/);
  } finally {
    timers.forEach(id => clearTimeout(id));
    intervals.forEach(id => clearInterval(id));
  }
});

test('Hybrid PDF detection, garbled font detection, and Otsu thresholding work accurately', () => {
  // Low text -> scanned
  assert.deepEqual(E.isHybridOrScannedPdfPage('Page 1'), { needsOcr: true, reason: 'scanned_low_text' });

  // Pure native text without embedded images -> skip OCR
  const nativeBody = '1. Which gas is primarily responsible for acid rain formation? A. SO2 and NOx B. O2 and N2 C. CO2 only D. Argon';
  assert.deepEqual(E.isHybridOrScannedPdfPage(nativeBody, { fnArray: [10, 12, 14] }), { needsOcr: false, reason: 'native_text' });

  // Hybrid page: native header (>40 chars, <280 chars) + embedded image op (85 = paintImageXObject) -> MUST trigger OCR
  const headerOnly = 'NMIT Department of Civil Engineering — Semester Exam Model Question Paper 2026';
  assert.deepEqual(
    E.isHybridOrScannedPdfPage(headerOnly, { fnArray: [10, 85, 14] }),
    { needsOcr: true, reason: 'hybrid_image_page' }
  );

  // Garbled CID font encoding -> trigger OCR
  assert.equal(E.isGarbledPdfText('(cid:12)(cid:34)(cid:56)(cid:78) normal text'), true);
  assert.equal(E.isGarbledPdfText('Normal engineering exam question text?'), false);
  assert.deepEqual(
    E.isHybridOrScannedPdfPage('(cid:12)(cid:34)(cid:56) some more readable characters to clear threshold safely'),
    { needsOcr: true, reason: 'garbled_font' }
  );

  // Otsu threshold cleanly separates bimodal dark text (30) and white paper (230)
  const hist = new Uint32Array(256);
  hist[30] = 2000;
  hist[230] = 8000;
  const thresh = E.computeOtsuThreshold(hist, 10000);
  assert.ok(thresh >= 30 && thresh < 230, `Expected threshold between 30 and 230, got ${thresh}`);
});

test('Vision OCR client validates images, retries HTTP 429 once, and extracts loose JSON text', async () => {
  assert.equal(AI.hasVisionOcrAvailable({ provider: 'none' }), false);
  assert.equal(AI.hasVisionOcrAvailable({ provider: 'ollama' }), false);
  assert.equal(AI.hasVisionOcrAvailable({ provider: 'platform', platformUrl: 'https://example.workers.dev' }), true);
  assert.equal(AI.hasVisionOcrAvailable({ provider: 'gemini', apiKey: 'test-key' }), true);

  await assert.rejects(
    () => AI.transcribeImageWithVision({ imageDataUrl: 'https://evil.example/a.png' }, { provider: 'gemini', apiKey: 'k' }),
    /Invalid OCR image data URL/
  );

  const origFetch = globalThis.fetch;
  let calls = 0;
  try {
    globalThis.fetch = async () => {
      calls++;
      if (calls === 1) {
        return { ok: false, status: 429, text: async () => 'Rate limit exceeded' };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [{ content: { parts: [{ text: '{"text":"1. SI unit of force?\nA. Newton\\nB. Joule","confidence":97}' }] } }]
        })
      };
    };
    const res = await AI.transcribeImageWithVision(
      { imageDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==', page: 1 },
      { provider: 'gemini', apiKey: 'fake_key_for_test', model: 'gemini-2.5-flash' }
    );
    assert.equal(calls, 2, 'Must retry exactly once after HTTP 429');
    assert.equal(res.provider, 'gemini');
    assert.match(res.text, /SI unit of force\?/);
    assert.match(res.text, /A\. Newton/);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Cloudflare Worker /ai/ocr validates payloads, caches results, and fails over Gemini -> Groq -> Workers AI', async () => {
  const workerPath = new URL('../workers/ai-proxy/src/index.js', import.meta.url);
  const workerSrc = fs.readFileSync(workerPath, 'utf8');
  assert.match(workerSrc, /MAX_OCR_BODY_BYTES = 4_500_000/);
  assert.match(workerSrc, /if \(isOcrRoute\) return jsonResponse\(await handleOcr/);
  assert.match(workerSrc, /gemini-2\.5-flash/);
  assert.match(workerSrc, /llama-4-scout-17b-16e-instruct/);
  assert.match(workerSrc, /llama-3\.2-11b-vision-instruct/);
  assert.match(workerSrc, /extractLooseOcrText/);

  // Load real Worker module with mock caches + fetch
  const edgeCache = new Map();
  const origCaches = globalThis.caches;
  const origFetch = globalThis.fetch;
  globalThis.caches = {
    default: {
      match: async req => edgeCache.get(req.url) || null,
      put: async (req, res) => { edgeCache.set(req.url, res.clone()); }
    }
  };
  try {
    const workerMod = await import(`data:text/javascript;base64,${Buffer.from(workerSrc).toString('base64')}`);
    const worker = workerMod.default;

    // 1. /health reports ocr: true and providers
    const healthRes = await worker.fetch(new Request('https://proxy.test/health', { method: 'GET' }), { GEMINI_API_KEY: 'g', AI: {} });
    const healthJson = await healthRes.json();
    assert.equal(healthJson.ok, true);
    assert.equal(healthJson.ocr, true);
    assert.equal(healthJson.providers.gemini, true);
    assert.equal(healthJson.providers.workersAi, true);

    // 2. Unauthenticated POST /ai/ocr rejected with 401
    const unauthRes = await worker.fetch(new Request('https://proxy.test/ai/ocr', {
      method: 'POST',
      body: JSON.stringify({ imageDataUrl: 'data:image/png;base64,AAAA' })
    }), { FIREBASE_PROJECT_ID: 'quizpilot-2419' });
    assert.equal(unauthRes.status, 401);

    // 3. Test real JWT verification path -> Gemini 429 -> Groq failover -> Edge Cache hit
    const keyPair = await crypto.subtle.generateKey(
      { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
      true,
      ['sign', 'verify']
    );
    const pubJwk = await crypto.subtle.exportKey('jwk', keyPair.publicKey);
    pubJwk.kid = 'test-kid-1';
    const b64u = obj => Buffer.from(JSON.stringify(obj)).toString('base64url');
    const hdr = b64u({ alg: 'RS256', kid: 'test-kid-1', typ: 'JWT' });
    const pay = b64u({
      aud: 'quizpilot-2419',
      iss: 'https://securetoken.google.com/quizpilot-2419',
      sub: 'creator_1',
      exp: Math.floor(Date.now() / 1000) + 3600,
      firebase: { sign_in_provider: 'google.com' }
    });
    const sigBuf = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', keyPair.privateKey, new TextEncoder().encode(`${hdr}.${pay}`));
    const jwt = `${hdr}.${pay}.${Buffer.from(sigBuf).toString('base64url')}`;

    let geminiCalls = 0;
    let groqCalls = 0;
    globalThis.fetch = async url => {
      const u = String(url);
      if (u.includes('securetoken@system.gserviceaccount.com')) {
        return { ok: true, json: async () => ({ keys: [pubJwk] }) };
      }
      if (u.includes('generativelanguage.googleapis.com')) {
        geminiCalls++;
        return { ok: false, status: 429, text: async () => 'quota' };
      }
      if (u.includes('api.groq.com')) {
        groqCalls++;
        return {
          ok: true,
          json: async () => ({
            choices: [{ message: { content: JSON.stringify({ text: '1. From Groq Vision?\nA. Yes\nB. No\nANSWER: A', confidence: 93 }) } }]
          })
        };
      }
      throw new Error(`Unexpected fetch: ${u}`);
    };

    const env = { FIREBASE_PROJECT_ID: 'quizpilot-2419', GEMINI_API_KEY: 'g', GROQ_API_KEY: 'q' };
    const ocrReq1 = new Request('https://proxy.test/ai/ocr', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt}` },
      body: JSON.stringify({ imageDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==', page: 1 })
    });
    const ocrRes1 = await worker.fetch(ocrReq1, env);
    assert.equal(ocrRes1.status, 200);
    const json1 = await ocrRes1.json();
    assert.equal(geminiCalls, 1);
    assert.equal(groqCalls, 1);
    assert.equal(json1.provider, 'groq');
    assert.match(json1.text, /From Groq Vision\?/);

    // Repeat same image -> MUST hit Edge Cache without re-calling Gemini or Groq
    const ocrReq2 = new Request('https://proxy.test/ai/ocr', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt}` },
      body: JSON.stringify({ imageDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==', page: 1 })
    });
    const ocrRes2 = await worker.fetch(ocrReq2, env);
    const json2 = await ocrRes2.json();
    assert.equal(json2.cached, true);
    assert.equal(geminiCalls, 1, 'Cached OCR must not re-call Gemini');
    assert.equal(groqCalls, 1, 'Cached OCR must not re-call Groq');

    // Feed Vision OCR output straight into parseExamDocument()
    const parsed = E.parseExamDocument({ sourceFileId: 'scan1', sourceFilename: 'scan.pdf', text: json1.text });
    assert.equal(parsed.drafts.length, 1);
    assert.equal(parsed.drafts[0].answerKey?.correctOptionId, 'a');

    // 4. Workers AI fallback when Gemini & Groq fail
    globalThis.fetch = async url => {
      if (String(url).includes('securetoken@system.gserviceaccount.com')) return { ok: true, json: async () => ({ keys: [pubJwk] }) };
      return { ok: false, status: 500, text: async () => 'boom' };
    };
    let workersAiCalled = false;
    const envWorkers = {
      FIREBASE_PROJECT_ID: 'quizpilot-2419',
      GEMINI_API_KEY: 'g',
      AI: {
        run: async () => {
          workersAiCalled = true;
          return { response: JSON.stringify({ text: '2. From Workers AI?\nA. True\nB. False\nANSWER: B', confidence: 88 }) };
        }
      }
    };
    const ocrReq3 = new Request('https://proxy.test/ai/ocr', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt}` },
      body: JSON.stringify({ imageDataUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==', page: 2 })
    });
    const ocrRes3 = await worker.fetch(ocrReq3, envWorkers);
    assert.equal(ocrRes3.status, 200);
    const json3 = await ocrRes3.json();
    assert.equal(workersAiCalled, true);
    assert.equal(json3.provider, 'workers-ai');
  } finally {
    globalThis.caches = origCaches;
    globalThis.fetch = origFetch;
  }
});
