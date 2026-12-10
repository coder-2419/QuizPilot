/* ==========================================================================
   QuizPilot Firebase Data & Auth Layer (firebase-sync.js)
   - Firebase Auth (Google OAuth, Email/Password, Anonymous Guest PIN Join)
   - Cloud Firestore persistence (Users, Question Banks + 300+ Subcollection Questions,
     Import Batches, Quizzes + Protected Answer Keys, LiveQuizRoom Realtime Sync,
     Attempts & Regrade Overrides, Moderation Reports)
   - Offline-friendly localStorage fallback + Sample Starter Arena
   ========================================================================== */
(function (root) {
  'use strict';

  const firebaseConfig = {
    apiKey: 'AIzaSyDOGe9wA0r05pCAzIJ383IJY5IoT_fr30A',
    authDomain: 'quizpilot-2419.firebaseapp.com',
    projectId: 'quizpilot-2419',
    storageBucket: 'quizpilot-2419.firebasestorage.app',
    messagingSenderId: '254644420114',
    appId: '1:254644420114:web:67a4a3f9cad4f1279562cb'
  };

  let auth = null;
  let db = null;
  let firebaseReady = false;

  try {
    if (typeof firebase !== 'undefined') {
      if (!firebase.apps.length) firebase.initializeApp(firebaseConfig);
      auth = firebase.auth();
      db = firebase.firestore();
      firebaseReady = true;
      // Enable offline IndexedDB persistence cleanly when available
      db.enablePersistence({ synchronizeTabs: true }).catch(() => {});
    }
  } catch (err) {
    console.warn('Firebase offline fallback active:', err);
  }

  const LOCAL_CACHE_KEY = 'quizpilot_local_workspace_v2';
  const genId = (prefix = 'id') => `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const serverTs = () => (firebaseReady ? firebase.firestore.FieldValue.serverTimestamp() : new Date().toISOString());

  function buildStarterWorkspace() {
    const bank1Id = 'demo_bank_space';
    const bank2Id = 'demo_bank_calc';
    const ts = new Date().toISOString();

    const banks = [
      {
        id: bank1Id,
        ownerUid: 'demo',
        ownerName: 'QuizPilot Studio',
        title: 'Space Exploration & Astrophysics',
        subject: 'Physics & Astronomy',
        description: 'Interactive starter question bank covering orbital mechanics, exoplanets, and deep-space missions.',
        visibility: 'public',
        questionCount: 4,
        createdAt: ts,
        updatedAt: ts
      },
      {
        id: bank2Id,
        ownerUid: 'demo',
        ownerName: 'QuizPilot Studio',
        title: 'Applied Calculus & Linear Algebra',
        subject: 'Mathematics',
        description: 'Starter STEM bank demonstrating native LaTeX equations rendered via KaTeX.',
        visibility: 'public',
        questionCount: 3,
        createdAt: ts,
        updatedAt: ts
      }
    ];

    const questionsByBank = {
      [bank1Id]: [
        {
          id: 'q_sp_1',
          bankId: bank1Id,
          version: 1,
          type: 'single_mcq',
          stemMd: 'Which spacecraft became the first human-made object to enter **interstellar space**?',
          options: [
            { id: 'a', textMd: 'Pioneer 10' },
            { id: 'b', textMd: 'Voyager 1' },
            { id: 'c', textMd: 'New Horizons' },
            { id: 'd', textMd: 'Cassini' }
          ],
          answerKey: { type: 'single_mcq', correctOptionId: 'b' },
          explanationMd: 'Voyager 1 crossed the heliopause in August 2012, becoming the first probe in interstellar space.',
          difficulty: 'easy',
          subject: 'Physics & Astronomy',
          topic: 'Deep Space Missions',
          marks: 1,
          negativeMarks: 0,
          sourceFilename: 'Starter Deck',
          sourcePage: 1,
          extractionMode: 'manual',
          confidence: 1,
          warnings: [],
          createdAt: ts,
          updatedAt: ts
        },
        {
          id: 'q_sp_2',
          bankId: bank1Id,
          version: 1,
          type: 'single_mcq',
          stemMd: 'At which Lagrange point is the **James Webb Space Telescope (JWST)** stationed?',
          options: [
            { id: 'a', textMd: 'Earth-Moon $L_1$' },
            { id: 'b', textMd: 'Sun-Earth $L_2$' },
            { id: 'c', textMd: 'Sun-Earth $L_4$' },
            { id: 'd', textMd: 'Geostationary Transfer Orbit' }
          ],
          answerKey: { type: 'single_mcq', correctOptionId: 'b' },
          explanationMd: 'Sun-Earth $L_2$ (~1.5 million km away) keeps JWST shaded from the Sun, Earth, and Moon.',
          difficulty: 'medium',
          subject: 'Physics & Astronomy',
          topic: 'Observatories',
          marks: 2,
          negativeMarks: 0.5,
          sourceFilename: 'Starter Deck',
          sourcePage: 1,
          extractionMode: 'manual',
          confidence: 1,
          warnings: [],
          createdAt: ts,
          updatedAt: ts
        },
        {
          id: 'q_sp_3',
          bankId: bank1Id,
          version: 1,
          type: 'multi_mcq',
          stemMd: 'Select **all** rocky (terrestrial) planets in our Solar System:',
          options: [
            { id: 'a', textMd: 'Mercury' },
            { id: 'b', textMd: 'Neptune' },
            { id: 'c', textMd: 'Mars' },
            { id: 'd', textMd: 'Saturn' }
          ],
          answerKey: { type: 'multi_mcq', correctOptionIds: ['a', 'c'], partialCreditMode: 'proportional_no_penalty' },
          explanationMd: 'Mercury, Venus, Earth, and Mars are rocky terrestrial worlds; Saturn and Neptune are giants.',
          difficulty: 'easy',
          subject: 'Physics & Astronomy',
          topic: 'Planetary Science',
          marks: 2,
          negativeMarks: 0,
          sourceFilename: 'Starter Deck',
          sourcePage: 2,
          extractionMode: 'manual',
          confidence: 1,
          warnings: [],
          createdAt: ts,
          updatedAt: ts
        },
        {
          id: 'q_sp_4',
          bankId: bank1Id,
          version: 1,
          type: 'numeric',
          stemMd: 'Approximate Earth surface gravitational acceleration $g$ in $\\text{m/s}^2$ (tolerance $\\pm 0.1$):',
          options: [],
          answerKey: { type: 'numeric', targetValue: 9.81, tolerance: 0.1, unit: 'm/s^2' },
          explanationMd: 'Standard Earth gravity is $g \\approx 9.81\\text{ m/s}^2$.',
          difficulty: 'easy',
          subject: 'Physics & Astronomy',
          topic: 'Orbital Mechanics',
          marks: 1,
          negativeMarks: 0,
          sourceFilename: 'Starter Deck',
          sourcePage: 2,
          extractionMode: 'manual',
          confidence: 1,
          warnings: [],
          createdAt: ts,
          updatedAt: ts
        }
      ],
      [bank2Id]: [
        {
          id: 'q_calc_1',
          bankId: bank2Id,
          version: 1,
          type: 'single_mcq',
          stemMd: 'Evaluate the definite integral $$\\int_0^1 (3x^2 + 2x)\\,dx$$',
          options: [
            { id: 'a', textMd: '$1$' },
            { id: 'b', textMd: '$2$' },
            { id: 'c', textMd: '$3$' },
            { id: 'd', textMd: '$5$' }
          ],
          answerKey: { type: 'single_mcq', correctOptionId: 'b' },
          explanationMd: 'Antiderivative is $x^3 + x^2$, evaluated from $0$ to $1$ gives $1^3 + 1^2 = 2$.',
          difficulty: 'medium',
          subject: 'Mathematics',
          topic: 'Integration',
          marks: 2,
          negativeMarks: 0.5,
          sourceFilename: 'Starter Deck',
          sourcePage: 1,
          extractionMode: 'manual',
          confidence: 1,
          warnings: [],
          createdAt: ts,
          updatedAt: ts
        },
        {
          id: 'q_calc_2',
          bankId: bank2Id,
          version: 1,
          type: 'true_false',
          stemMd: 'The derivative of $e^{2x}$ with respect to $x$ is $2e^{2x}$.',
          options: [],
          answerKey: { type: 'true_false', correctBoolean: true },
          explanationMd: 'By the chain rule, $\\frac{d}{dx}e^{2x} = 2e^{2x}$.',
          difficulty: 'easy',
          subject: 'Mathematics',
          topic: 'Derivatives',
          marks: 1,
          negativeMarks: 0,
          sourceFilename: 'Starter Deck',
          sourcePage: 1,
          extractionMode: 'manual',
          confidence: 1,
          warnings: [],
          createdAt: ts,
          updatedAt: ts
        },
        {
          id: 'q_calc_3',
          bankId: bank2Id,
          version: 1,
          type: 'short_answer',
          stemMd: 'What is the determinant of the $2\\times 2$ identity matrix $I_2$?',
          options: [],
          answerKey: { type: 'short_answer', acceptedAnswers: ['1', 'one'] },
          shortAnswerRules: { acceptedAnswers: ['1', 'one'], caseSensitive: false, numericTolerance: 0 },
          explanationMd: '$\\det\\begin{pmatrix}1&0\\\\0&1\\end{pmatrix} = 1\\cdot 1 - 0 = 1$.',
          difficulty: 'easy',
          subject: 'Mathematics',
          topic: 'Linear Algebra',
          marks: 1,
          negativeMarks: 0,
          sourceFilename: 'Starter Deck',
          sourcePage: 2,
          extractionMode: 'manual',
          confidence: 1,
          warnings: [],
          createdAt: ts,
          updatedAt: ts
        }
      ]
    };

    const sanitizeQs = list => list.map(({ answerKey, explanationMd, ...rest }) => rest);
    const quizzes = [
      {
        id: 'demo_quiz_space24',
        ownerUid: 'demo',
        ownerName: 'QuizPilot Studio',
        title: 'Space Odyssey Live Arena',
        description: 'Fast-paced 4-question space & orbital showdown with streak bonuses.',
        subject: 'Physics & Astronomy',
        topic: 'Astrophysics',
        mode: 'live',
        status: 'published',
        joinCode: 'SPACE24',
        visibility: 'public',
        durationMinutes: 5,
        questionDurationSec: 25,
        questionCount: 4,
        totalMarks: 6,
        marksPerQuestion: 1,
        negativeMarking: false,
        passingPercent: 50,
        shuffleQuestions: false,
        shuffleOptions: false,
        maxAttempts: 10,
        lockNavigation: false,
        allowReview: true,
        showExplanations: true,
        showLeaderboard: true,
        partialCreditMode: 'proportional_no_penalty',
        questions: sanitizeQs(questionsByBank[bank1Id]),
        _localKeys: questionsByBank[bank1Id],
        createdAt: ts
      },
      {
        id: 'demo_quiz_calc101',
        ownerUid: 'demo',
        ownerName: 'QuizPilot Studio',
        title: 'Calculus Sprint Practice',
        description: 'Self-paced practice quiz with KaTeX formulas & step-by-step explanations.',
        subject: 'Mathematics',
        topic: 'Calculus',
        mode: 'practice',
        status: 'published',
        joinCode: 'CALC101',
        visibility: 'public',
        durationMinutes: 10,
        questionDurationSec: 60,
        questionCount: 3,
        totalMarks: 4,
        marksPerQuestion: 1,
        negativeMarking: false,
        passingPercent: 50,
        shuffleQuestions: false,
        shuffleOptions: false,
        maxAttempts: 99,
        lockNavigation: false,
        allowReview: true,
        showExplanations: true,
        showLeaderboard: true,
        partialCreditMode: 'none',
        questions: sanitizeQs(questionsByBank[bank2Id]),
        _localKeys: questionsByBank[bank2Id],
        createdAt: ts
      }
    ];

    return { banks, questionsByBank, quizzes, imports: [], attempts: [] };
  }

  function readLocalCache() {
    try {
      const parsed = JSON.parse(localStorage.getItem(LOCAL_CACHE_KEY) || 'null');
      if (parsed && Array.isArray(parsed.banks)) return parsed;
    } catch {}
    const fresh = buildStarterWorkspace();
    localStorage.setItem(LOCAL_CACHE_KEY, JSON.stringify(fresh));
    return fresh;
  }

  function writeLocalCache(data) {
    try { localStorage.setItem(LOCAL_CACHE_KEY, JSON.stringify(data)); } catch {}
  }

  // ========================================================================
  // Auth Helpers (Google, Email/Password, Anonymous Guest PIN Join)
  // ========================================================================
  async function ensureAnonymousGuest(displayName) {
    if (!auth) return { uid: `local_${Date.now()}`, isAnonymous: true, displayName: displayName || 'Player' };
    if (auth.currentUser) return auth.currentUser;
    const cred = await auth.signInAnonymously();
    if (displayName && cred.user) {
      await cred.user.updateProfile({ displayName }).catch(() => {});
    }
    return cred.user;
  }

  async function signInWithGoogle() {
    if (!auth) throw new Error('Firebase SDK is not available offline.');
    const provider = new firebase.auth.GoogleAuthProvider();
    const res = await auth.signInWithPopup(provider);
    return res.user;
  }

  async function signInWithEmail(email, pass) {
    if (!auth) throw new Error('Firebase SDK is not available offline.');
    const res = await auth.signInWithEmailAndPassword(email, pass);
    return res.user;
  }

  async function registerWithEmail(email, pass, displayName) {
    if (!auth) throw new Error('Firebase SDK is not available offline.');
    const res = await auth.createUserWithEmailAndPassword(email, pass);
    if (displayName && res.user) {
      await res.user.updateProfile({ displayName }).catch(() => {});
    }
    return res.user;
  }

  async function signOut() {
    if (auth) await auth.signOut();
  }

  // ========================================================================
  // User Profile Document (`users/{uid}`)
  // ========================================================================
  async function loadOrCreateUserProfile(user) {
    if (!db || !user || user.uid.startsWith('local_')) {
      return {
        uid: user?.uid || 'guest',
        email: user?.email || '',
        displayName: user?.displayName || 'Player',
        role: user?.isAnonymous ? 'participant' : 'creator',
        nickname: '',
        institution: '',
        profilePic: null,
        xp: 0,
        streak: 0,
        badges: []
      };
    }

    const ref = db.collection('users').doc(user.uid);
    const snap = await ref.get();
    if (snap.exists) return snap.data();

    const defaultRole = user.isAnonymous ? 'participant' : 'creator';
    const profile = {
      uid: user.uid,
      email: user.email || '',
      displayName: user.displayName || (user.email ? user.email.split('@')[0] : 'Player'),
      role: defaultRole,
      nickname: '',
      institution: '',
      profilePic: null,
      xp: 0,
      streak: 0,
      badges: [],
      createdAt: serverTs(),
      lastUpdated: serverTs()
    };
    await ref.set(profile);
    return profile;
  }

  async function updateUserProfile(uid, updates) {
    if (!db || !uid || uid.startsWith('local_')) return;
    const allowed = {};
    ['nickname', 'institution', 'profilePic', 'xp', 'streak', 'badges', 'displayName'].forEach(k => {
      if (k in updates) allowed[k] = updates[k];
    });
    allowed.lastUpdated = serverTs();
    await db.collection('users').doc(uid).set(allowed, { merge: true });
  }

  // ========================================================================
  // Question Banks & Subcollection Questions (Supports 300+ via batched writes)
  // ========================================================================
  async function loadCreatorWorkspace(uid) {
    if (!db || !uid || uid.startsWith('local_')) {
      return readLocalCache();
    }

    const [banksSnap, quizzesSnap, importsSnap, creatorAttemptsSnap, myAttemptsSnap] = await Promise.all([
      db.collection('banks').where('ownerUid', '==', uid).get(),
      db.collection('quizzes').where('ownerUid', '==', uid).get(),
      db.collection('imports').where('ownerUid', '==', uid).get(),
      db.collection('attempts').where('ownerUid', '==', uid).get(),
      db.collection('attempts').where('participantUid', '==', uid).get()
    ]);

    const banks = banksSnap.docs.map(d => ({ id: d.id, ...d.data() }));
    const quizzes = quizzesSnap.docs.map(d => ({ id: d.id, ...d.data() }));
    const imports = importsSnap.docs.map(d => ({ id: d.id, ...d.data() }));

    const attemptMap = new Map();
    creatorAttemptsSnap.docs.forEach(d => attemptMap.set(d.id, { id: d.id, ...d.data() }));
    myAttemptsSnap.docs.forEach(d => attemptMap.set(d.id, { id: d.id, ...d.data() }));

    return {
      banks,
      questionsByBank: {},
      quizzes,
      imports,
      attempts: Array.from(attemptMap.values())
    };
  }

  async function loadBankQuestions(bankId, uid) {
    if (!db || String(bankId).startsWith('demo_') || !uid || uid.startsWith('local_')) {
      return readLocalCache().questionsByBank[bankId] || [];
    }
    const snap = await db.collection('banks').doc(bankId).collection('questions').get();
    return snap.docs.map(d => ({ id: d.id, ...d.data() }));
  }

  async function saveBankAndQuestions({ bank, questions, uid, ownerName }) {
    const bankId = bank.id || genId('bank');
    const cleanBank = {
      id: bankId,
      ownerUid: uid,
      ownerName: ownerName || 'Creator',
      title: String(bank.title || 'Untitled Bank').trim().slice(0, 120),
      subject: String(bank.subject || 'General').trim().slice(0, 80),
      description: String(bank.description || '').trim().slice(0, 500),
      visibility: bank.visibility === 'public' ? 'public' : 'private',
      questionCount: Number(bank.questionCount ?? questions.length) || 0,
      updatedAt: serverTs(),
      createdAt: bank.createdAt || serverTs()
    };

    if (!db || !uid || uid.startsWith('local_')) {
      const cache = readLocalCache();
      const idx = cache.banks.findIndex(b => b.id === bankId);
      if (idx >= 0) cache.banks[idx] = { ...cache.banks[idx], ...cleanBank };
      else cache.banks.unshift(cleanBank);
      if (Array.isArray(questions)) {
        const list = cache.questionsByBank[bankId] || [];
        questions.forEach(q => {
          const qId = q.id || genId('q');
          const entry = { ...q, id: qId, bankId, ownerUid: uid, version: q.version || 1 };
          const qIdx = list.findIndex(x => x.id === qId);
          if (qIdx >= 0) list[qIdx] = entry;
          else list.push(entry);
        });
        cache.questionsByBank[bankId] = list;
        cleanBank.questionCount = list.length;
        const bIdx = cache.banks.findIndex(b => b.id === bankId);
        if (bIdx >= 0) cache.banks[bIdx].questionCount = list.length;
      }
      writeLocalCache(cache);
      return cleanBank;
    }

    await db.collection('banks').doc(bankId).set(cleanBank, { merge: true });

    if (Array.isArray(questions) && questions.length) {
      // Chunk batches at 350 to respect Firestore 500-op batch ceiling cleanly (handles 300+ questions!)
      for (let i = 0; i < questions.length; i += 350) {
        const batch = db.batch();
        const slice = questions.slice(i, i + 350);
        slice.forEach(q => {
          const qId = q.id || genId('q');
          const ref = db.collection('banks').doc(bankId).collection('questions').doc(qId);
          const payload = {
            id: qId,
            bankId,
            ownerUid: uid,
            version: Number(q.version) || 1,
            type: q.type || 'single_mcq',
            stemMd: String(q.stemMd || ''),
            options: Array.isArray(q.options) ? q.options : [],
            answerKey: q.answerKey ?? null,
            shortAnswerRules: q.shortAnswerRules ?? null,
            explanationMd: q.explanationMd ?? null,
            difficulty: q.difficulty || 'medium',
            subject: q.subject || cleanBank.subject,
            topic: q.topic || 'General',
            marks: Number(q.marks) || 1,
            negativeMarks: Number(q.negativeMarks) || 0,
            sourceFilename: q.sourceFilename || 'Manual',
            sourcePage: Number(q.sourcePage) || 1,
            extractionMode: q.extractionMode || 'manual',
            confidence: Number(q.confidence) || 1,
            warnings: Array.isArray(q.warnings) ? q.warnings : [],
            cropDataUrl: q.cropDataUrl || null,
            contentHash: q.contentHash || '',
            versionHistory: Array.isArray(q.versionHistory) ? q.versionHistory.slice(-8) : [],
            createdAt: q.createdAt || serverTs(),
            updatedAt: serverTs()
          };
          batch.set(ref, payload, { merge: true });
        });
        await batch.commit();
      }
    }
    return cleanBank;
  }

  async function deleteQuestionFromBank(bankId, questionId, uid, nextCount) {
    if (!db || !uid || uid.startsWith('local_') || String(bankId).startsWith('demo_')) {
      const cache = readLocalCache();
      cache.questionsByBank[bankId] = (cache.questionsByBank[bankId] || []).filter(q => q.id !== questionId);
      const b = cache.banks.find(x => x.id === bankId);
      if (b) b.questionCount = cache.questionsByBank[bankId].length;
      writeLocalCache(cache);
      return;
    }
    await db.collection('banks').doc(bankId).collection('questions').doc(questionId).delete();
    await db.collection('banks').doc(bankId).update({ questionCount: Math.max(0, nextCount), updatedAt: serverTs() });
  }

  async function deleteBank(bankId, uid) {
    if (!db || !uid || uid.startsWith('local_') || String(bankId).startsWith('demo_')) {
      const cache = readLocalCache();
      cache.banks = cache.banks.filter(b => b.id !== bankId);
      delete cache.questionsByBank[bankId];
      writeLocalCache(cache);
      return;
    }
    const qSnap = await db.collection('banks').doc(bankId).collection('questions').get();
    for (let i = 0; i < qSnap.docs.length; i += 350) {
      const batch = db.batch();
      qSnap.docs.slice(i, i + 350).forEach(d => batch.delete(d.ref));
      await batch.commit();
    }
    await db.collection('banks').doc(bankId).delete();
  }

  async function logImportBatch(importRecord, uid) {
    const id = importRecord.id || genId('imp');
    const docData = {
      id,
      ownerUid: uid,
      title: importRecord.title || 'Import Batch',
      mode: importRecord.mode || 'exact',
      organizationMode: importRecord.organizationMode || 'combined',
      files: importRecord.files || [],
      createdAt: serverTs()
    };
    if (!db || !uid || uid.startsWith('local_')) {
      const cache = readLocalCache();
      cache.imports.unshift({ ...docData, createdAt: new Date().toISOString() });
      writeLocalCache(cache);
      return docData;
    }
    await db.collection('imports').doc(id).set(docData);
    return docData;
  }

  // ========================================================================
  // Quizzes, Join Codes & Protected Answer Keys
  // ========================================================================
  function makeJoinCode() {
    const num = Math.floor(1000 + Math.random() * 9000);
    return `QP-${num}`;
  }

  async function saveQuiz(quizInput, fullQuestionsWithKeys, uid, ownerName) {
    const quizId = quizInput.id || genId('quiz');
    const joinCode = String(quizInput.joinCode || makeJoinCode()).toUpperCase().replace(/[^A-Z0-9-]/g, '');

    // Strip answer keys & explanations from public/participant question list!
    const sanitizedQuestions = fullQuestionsWithKeys.map(q => ({
      id: q.id,
      type: q.type,
      stemMd: q.stemMd,
      options: q.options || [],
      marks: Number(q.marks) || Number(quizInput.marksPerQuestion) || 1,
      negativeMarks: Number(q.negativeMarks) ?? (quizInput.negativeMarking ? 0.25 : 0),
      topic: q.topic || quizInput.topic || 'General',
      difficulty: q.difficulty || 'medium',
      poolGroup: q.poolGroup || null,
      cropDataUrl: q.cropDataUrl || null,
      shortAnswerRules: q.shortAnswerRules ? {
        caseSensitive: Boolean(q.shortAnswerRules.caseSensitive),
        unit: q.shortAnswerRules.unit || null
      } : null
    }));

    const totalMarks = sanitizedQuestions.reduce((s, q) => s + q.marks, 0);
    const keysByQuestionId = {};
    const explanationsByQuestionId = {};
    const shortRulesByQuestionId = {};
    fullQuestionsWithKeys.forEach(q => {
      keysByQuestionId[q.id] = q.answerKey || null;
      explanationsByQuestionId[q.id] = q.explanationMd || null;
      if (q.shortAnswerRules) shortRulesByQuestionId[q.id] = q.shortAnswerRules;
    });

    const quizDoc = {
      id: quizId,
      ownerUid: uid,
      ownerName: ownerName || 'Creator',
      title: String(quizInput.title || 'Untitled Quiz').trim().slice(0, 120),
      description: String(quizInput.description || '').trim().slice(0, 500),
      subject: String(quizInput.subject || 'General').trim().slice(0, 80),
      topic: String(quizInput.topic || 'General').trim().slice(0, 80),
      mode: ['live', 'exam', 'practice'].includes(quizInput.mode) ? quizInput.mode : 'practice',
      status: ['draft', 'published', 'closed'].includes(quizInput.status) ? quizInput.status : 'published',
      joinCode,
      visibility: quizInput.visibility === 'public' ? 'public' : 'private',
      durationMinutes: Math.max(1, Number(quizInput.durationMinutes) || 15),
      questionDurationSec: Math.max(5, Number(quizInput.questionDurationSec) || 25),
      questionCount: sanitizedQuestions.length,
      totalMarks,
      marksPerQuestion: Number(quizInput.marksPerQuestion) || 1,
      negativeMarking: Boolean(quizInput.negativeMarking),
      passingPercent: Math.max(0, Math.min(100, Number(quizInput.passingPercent) || 50)),
      shuffleQuestions: Boolean(quizInput.shuffleQuestions),
      shuffleOptions: Boolean(quizInput.shuffleOptions),
      maxAttempts: Math.max(1, Number(quizInput.maxAttempts) || 3),
      lockNavigation: Boolean(quizInput.lockNavigation),
      allowReview: quizInput.allowReview !== false,
      showExplanations: quizInput.showExplanations !== false,
      showLeaderboard: quizInput.showLeaderboard !== false,
      partialCreditMode: quizInput.partialCreditMode || 'none',
      startAt: quizInput.startAt || null,
      endAt: quizInput.endAt || null,
      maxParticipants: Math.max(1, Number(quizInput.maxParticipants) || 2000),
      pools: Array.isArray(quizInput.pools) ? quizInput.pools : [],
      questions: sanitizedQuestions,
      updatedAt: serverTs(),
      createdAt: quizInput.createdAt || serverTs()
    };

    if (!db || !uid || uid.startsWith('local_')) {
      const cache = readLocalCache();
      const localVersion = { ...quizDoc, _localKeys: fullQuestionsWithKeys };
      const idx = cache.quizzes.findIndex(q => q.id === quizId);
      if (idx >= 0) cache.quizzes[idx] = localVersion;
      else cache.quizzes.unshift(localVersion);
      writeLocalCache(cache);
      return localVersion;
    }

    const batch = db.batch();
    batch.set(db.collection('quizzes').doc(quizId), quizDoc, { merge: true });
    batch.set(db.collection('joinCodes').doc(joinCode), {
      code: joinCode,
      quizId,
      ownerUid: uid,
      title: quizDoc.title,
      mode: quizDoc.mode,
      status: quizDoc.status,
      createdAt: serverTs()
    });
    batch.set(db.collection('quizzes').doc(quizId).collection('private').doc('answerKeys'), {
      ownerUid: uid,
      keysByQuestionId,
      explanationsByQuestionId,
      shortRulesByQuestionId,
      updatedAt: serverTs()
    });

    // For self-paced Practice or published quizzes that explicitly permit participant instant review,
    // allow reading reviewKeys ONLY after participant submission or practice mode.
    if (quizDoc.mode === 'practice' || quizDoc.allowReview) {
      batch.set(db.collection('quizzes').doc(quizId).collection('public').doc('reviewKeys'), {
        ownerUid: uid,
        quizMode: quizDoc.mode,
        allowReview: quizDoc.allowReview,
        keysByQuestionId,
        explanationsByQuestionId: quizDoc.showExplanations ? explanationsByQuestionId : {},
        shortRulesByQuestionId,
        updatedAt: serverTs()
      });
    }

    await batch.commit();
    return { ...quizDoc, _localKeys: fullQuestionsWithKeys };
  }

  async function loadQuizWithKeysForCreator(quizId) {
    if (!db || String(quizId).startsWith('demo_')) {
      const qz = readLocalCache().quizzes.find(q => q.id === quizId);
      if (!qz) return null;
      return { quiz: qz, fullQuestions: qz._localKeys || qz.questions };
    }
    const [quizSnap, keySnap] = await Promise.all([
      db.collection('quizzes').doc(quizId).get(),
      db.collection('quizzes').doc(quizId).collection('private').doc('answerKeys').get().catch(() => null)
    ]);
    if (!quizSnap.exists) return null;
    const quiz = { id: quizSnap.id, ...quizSnap.data() };
    const keysData = keySnap?.exists ? keySnap.data() : {};
    const fullQuestions = (quiz.questions || []).map(q => ({
      ...q,
      answerKey: keysData.keysByQuestionId?.[q.id] ?? null,
      explanationMd: keysData.explanationsByQuestionId?.[q.id] ?? null,
      shortAnswerRules: keysData.shortRulesByQuestionId?.[q.id] ?? q.shortAnswerRules ?? null
    }));
    return { quiz, fullQuestions };
  }

  async function lookupQuizByPin(rawCode) {
    const code = String(rawCode || '').trim().toUpperCase();
    if (!code) return null;

    // 1. Check built-in local starter quizzes first if exact demo pin
    const localMatch = readLocalCache().quizzes.find(q => q.joinCode === code);
    if (localMatch) return { quiz: localMatch, source: 'local' };

    if (!db) return null;

    // 2. Ensure Firebase session (anonymous guest if needed) before Firestore lookup
    await ensureAnonymousGuest();

    // Check active live room first
    const liveSnap = await db.collection('liveSessions').doc(code).get().catch(() => null);
    if (liveSnap?.exists) {
      const liveData = liveSnap.data();
      const quizSnap = await db.collection('quizzes').doc(liveData.quizId).get().catch(() => null);
      return {
        liveSession: { id: liveSnap.id, ...liveData },
        quiz: quizSnap?.exists ? { id: quizSnap.id, ...quizSnap.data() } : null,
        source: 'firestore'
      };
    }

    // Check joinCodes lookup
    const codeSnap = await db.collection('joinCodes').doc(code).get().catch(() => null);
    if (codeSnap?.exists) {
      const meta = codeSnap.data();
      const quizSnap = await db.collection('quizzes').doc(meta.quizId).get();
      if (quizSnap.exists) {
        return { quiz: { id: quizSnap.id, ...quizSnap.data() }, source: 'firestore' };
      }
    }

    return localMatch ? { quiz: localMatch, source: 'local' } : null;
  }

  async function fetchReviewKeysForParticipant(quiz) {
    if (!quiz) return null;
    if (quiz._localKeys) {
      const map = {};
      const exp = {};
      quiz._localKeys.forEach(q => { map[q.id] = q.answerKey; exp[q.id] = q.explanationMd; });
      return { keysByQuestionId: map, explanationsByQuestionId: exp };
    }
    if (!db) return null;
    const snap = await db.collection('quizzes').doc(quiz.id).collection('public').doc('reviewKeys').get().catch(() => null);
    return snap?.exists ? snap.data() : null;
  }

  async function deleteQuiz(quizId, joinCode, uid) {
    if (!db || !uid || uid.startsWith('local_') || String(quizId).startsWith('demo_')) {
      const cache = readLocalCache();
      cache.quizzes = cache.quizzes.filter(q => q.id !== quizId);
      writeLocalCache(cache);
      return;
    }
    await db.collection('quizzes').doc(quizId).delete();
    if (joinCode) await db.collection('joinCodes').doc(joinCode).delete().catch(() => {});
  }

  // ========================================================================
  // Live Quiz Rooms (`liveSessions/{code}` + `participants/{uid}` + `grades/{uid}`)
  // ========================================================================
  async function createOrResetLiveSession(quiz, hostUid, hostName, pacingMode = 'timed') {
    const code = String(quiz.joinCode || makeJoinCode()).toUpperCase();
    const firstQ = quiz.questions?.[0] || null;
    const payload = {
      code,
      quizId: quiz.id,
      hostUid,
      hostName: hostName || 'Host',
      title: quiz.title,
      status: 'lobby',
      currentQuestionIndex: 0,
      totalQuestions: (quiz.questions || []).length,
      questionStartedAtMs: Date.now(),
      questionDurationSec: Number(quiz.questionDurationSec) || 25,
      pacingMode,
      showLeaderboard: quiz.showLeaderboard !== false,
      currentQuestion: firstQ,
      revealedAnswerKey: null,
      revealedExplanation: null,
      questionStats: {},
      leaderboard: [],
      participantCount: 0,
      updatedAt: serverTs()
    };
    if (db && hostUid && !hostUid.startsWith('local_') && hostUid !== 'demo' && !String(quiz.id).startsWith('demo_')) {
      await db.collection('liveSessions').doc(code).set(payload);
    }
    return payload;
  }

  async function updateLiveSessionHost(code, patch) {
    if (!db || !code) return;
    await db.collection('liveSessions').doc(code).update({ ...patch, updatedAt: serverTs() });
  }

  async function writeLiveGradeForParticipant(code, participantUid, gradeData) {
    if (!db || !code || !participantUid) return;
    await db.collection('liveSessions').doc(code).collection('grades').doc(participantUid).set({
      uid: participantUid,
      ...gradeData,
      updatedAt: serverTs()
    }, { merge: true });
  }

  async function joinLiveSessionAsParticipant(code, displayName, uid) {
    if (!db || !code || !uid) return;
    const ref = db.collection('liveSessions').doc(code).collection('participants').doc(uid);
    const existing = await ref.get().catch(() => null);
    if (existing?.exists) {
      await ref.update({ displayName: displayName || existing.data().displayName, lastSeenAt: serverTs() });
      return existing.data();
    }
    const docData = {
      uid,
      displayName: String(displayName || 'Player').trim().slice(0, 50),
      joinedAt: serverTs(),
      answers: {},
      tabSwitches: 0,
      lastSeenAt: serverTs()
    };
    await ref.set(docData);
    return docData;
  }

  async function submitLiveAnswerAsParticipant(code, uid, qIndex, answerObj, elapsedMs) {
    if (!db || !code || !uid) return;
    const ref = db.collection('liveSessions').doc(code).collection('participants').doc(uid);
    await ref.update({
      [`answers.${qIndex}`]: { answer: answerObj, elapsedMs: Math.max(0, Math.round(elapsedMs)), answeredAtMs: Date.now() },
      lastSeenAt: serverTs()
    });
  }

  // ========================================================================
  // Attempts & Moderation Reports
  // ========================================================================
  async function saveAttempt(attemptInput) {
    const id = attemptInput.id || genId('att');
    const docData = {
      id,
      quizId: attemptInput.quizId,
      quizTitle: attemptInput.quizTitle || 'Quiz',
      ownerUid: attemptInput.ownerUid || 'demo',
      participantUid: attemptInput.participantUid || 'guest',
      participantName: String(attemptInput.participantName || 'Player').slice(0, 60),
      isGuest: Boolean(attemptInput.isGuest),
      mode: attemptInput.mode || 'practice',
      status: attemptInput.status || 'graded',
      score: Number(attemptInput.score) || 0,
      rawScore: Number(attemptInput.rawScore) || 0,
      maxScore: Number(attemptInput.maxScore) || 1,
      accuracyPct: Number(attemptInput.accuracyPct) || 0,
      correctCount: Number(attemptInput.correctCount) || 0,
      incorrectCount: Number(attemptInput.incorrectCount) || 0,
      unansweredCount: Number(attemptInput.unansweredCount) || 0,
      passed: Boolean(attemptInput.passed),
      durationSec: Number(attemptInput.durationSec) || 0,
      answersByQuestionId: attemptInput.answersByQuestionId || {},
      manualOverrides: attemptInput.manualOverrides || {},
      results: Array.isArray(attemptInput.results) ? attemptInput.results : [],
      topicBreakdown: Array.isArray(attemptInput.topicBreakdown) ? attemptInput.topicBreakdown : [],
      tabSwitchCount: Number(attemptInput.tabSwitchCount) || 0,
      suspiciousLog: Array.isArray(attemptInput.suspiciousLog) ? attemptInput.suspiciousLog : [],
      submittedAt: new Date().toISOString()
    };

    const cache = readLocalCache();
    cache.attempts = [docData, ...(cache.attempts || []).filter(a => a.id !== id)].slice(0, 200);
    writeLocalCache(cache);

    if (db && attemptInput.participantUid && !attemptInput.participantUid.startsWith('local_') && attemptInput.ownerUid !== 'demo') {
      await db.collection('attempts').doc(id).set(docData);
    }
    return docData;
  }

  async function updateAttemptManualRegrade(attemptId, updatedAttempt) {
    const cache = readLocalCache();
    const idx = (cache.attempts || []).findIndex(a => a.id === attemptId);
    if (idx >= 0) {
      cache.attempts[idx] = { ...cache.attempts[idx], ...updatedAttempt };
      writeLocalCache(cache);
    }
    if (db && updatedAttempt.ownerUid && updatedAttempt.ownerUid !== 'demo') {
      await db.collection('attempts').doc(attemptId).update({
        manualOverrides: updatedAttempt.manualOverrides,
        score: updatedAttempt.score,
        rawScore: updatedAttempt.rawScore,
        accuracyPct: updatedAttempt.accuracyPct,
        correctCount: updatedAttempt.correctCount,
        incorrectCount: updatedAttempt.incorrectCount,
        unansweredCount: updatedAttempt.unansweredCount,
        passed: updatedAttempt.passed,
        results: updatedAttempt.results,
        status: 'graded'
      });
    }
  }

  async function submitAbuseReport(reportInput, uid) {
    const id = genId('rep');
    const docData = {
      id,
      reporterUid: uid || 'anonymous',
      targetType: reportInput.targetType || 'quiz',
      targetId: String(reportInput.targetId || '').slice(0, 100),
      reason: String(reportInput.reason || '').slice(0, 500),
      status: 'open',
      createdAt: serverTs()
    };
    if (db && uid && !uid.startsWith('local_')) {
      await db.collection('reports').doc(id).set(docData);
    }
    return docData;
  }

  async function loadAdminReports() {
    if (!db) return [];
    const snap = await db.collection('reports').get();
    return snap.docs.map(d => ({ id: d.id, ...d.data() }));
  }

  async function resolveAdminReport(reportId, status) {
    if (!db) return;
    await db.collection('reports').doc(reportId).update({ status });
  }

  root.QuizPilotFirebase = {
    get auth() { return auth; },
    get db() { return db; },
    get ready() { return firebaseReady; },
    genId,
    readLocalCache,
    writeLocalCache,
    ensureAnonymousGuest,
    signInWithGoogle,
    signInWithEmail,
    registerWithEmail,
    signOut,
    loadOrCreateUserProfile,
    updateUserProfile,
    loadCreatorWorkspace,
    loadBankQuestions,
    saveBankAndQuestions,
    deleteQuestionFromBank,
    deleteBank,
    logImportBatch,
    saveQuiz,
    loadQuizWithKeysForCreator,
    lookupQuizByPin,
    fetchReviewKeysForParticipant,
    deleteQuiz,
    createOrResetLiveSession,
    updateLiveSessionHost,
    writeLiveGradeForParticipant,
    joinLiveSessionAsParticipant,
    submitLiveAnswerAsParticipant,
    saveAttempt,
    updateAttemptManualRegrade,
    submitAbuseReport,
    loadAdminReports,
    resolveAdminReport
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
