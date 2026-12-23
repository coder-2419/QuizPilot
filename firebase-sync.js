/* ==========================================================================
   QuizPilot Firebase Data & Auth Layer (firebase-sync.js)
   - Firebase Auth (Google OAuth, Email/Password, Anonymous Guest PIN Join)
   - Cloud Firestore persistence (Users, Question Banks + 300+ Subcollection Questions,
     Import Batches, Quizzes + Protected Answer Keys, LiveQuizRoom Realtime Sync,
     Attempts & Regrade Overrides, Moderation Reports)
   - Offline-friendly localStorage fallback + Clean Empty Workspace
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

  const LOCAL_CACHE_KEY = 'quizpilot_local_workspace_v3';
  const LEGACY_CACHE_KEY = 'quizpilot_local_workspace_v2';
  const genId = (prefix = 'id') => `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const serverTs = () => (firebaseReady ? firebase.firestore.FieldValue.serverTimestamp() : new Date().toISOString());

  function buildEmptyWorkspace() {
    return { banks: [], questionsByBank: {}, quizzes: [], imports: [], attempts: [] };
  }

  function stripLegacyDemoData(ws) {
    if (!ws || typeof ws !== 'object') return buildEmptyWorkspace();
    const cleanBanks = (ws.banks || []).filter(b => b && !String(b.id).startsWith('demo_'));
    const cleanQuizzes = (ws.quizzes || []).filter(q => q && !String(q.id).startsWith('demo_'));
    const cleanQMap = {};
    cleanBanks.forEach(b => {
      if (Array.isArray(ws.questionsByBank?.[b.id])) cleanQMap[b.id] = ws.questionsByBank[b.id];
    });
    return {
      banks: cleanBanks,
      questionsByBank: cleanQMap,
      quizzes: cleanQuizzes,
      imports: Array.isArray(ws.imports) ? ws.imports : [],
      attempts: Array.isArray(ws.attempts) ? ws.attempts : []
    };
  }

  function readLocalCache() {
    try { localStorage.removeItem(LEGACY_CACHE_KEY); } catch {}
    try {
      const parsed = JSON.parse(localStorage.getItem(LOCAL_CACHE_KEY) || 'null');
      if (parsed && Array.isArray(parsed.banks)) return stripLegacyDemoData(parsed);
    } catch {}
    const fresh = buildEmptyWorkspace();
    try { localStorage.setItem(LOCAL_CACHE_KEY, JSON.stringify(fresh)); } catch {}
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
    try {
      const cred = await auth.signInAnonymously();
      if (displayName && cred.user) {
        await cred.user.updateProfile({ displayName }).catch(() => {});
      }
      return cred.user;
    } catch (err) {
      console.warn('Anonymous sign-in warning:', err);
      return { uid: `local_${Date.now()}`, isAnonymous: true, displayName: displayName || 'Player', _anonFailed: true, _authError: err?.message || 'Anonymous sign-in failed' };
    }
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
    const Av = root.QuizPilotAvatar;
    const localAv = Av ? Av.loadLocalAvatarConfig() : null;
    if (!db || !user || user.uid.startsWith('local_')) {
      return {
        uid: user?.uid || 'guest',
        email: user?.email || '',
        displayName: user?.displayName || '',
        role: user?.isAnonymous ? 'participant' : 'creator',
        nickname: '',
        institution: '',
        profilePic: null,
        avatarConfig: localAv,
        xp: 0,
        streak: 0,
        badges: []
      };
    }

    const ref = db.collection('users').doc(user.uid);
    const snap = await ref.get();
    if (snap.exists) {
      const data = snap.data();
      if (data.avatarConfig && Av) Av.saveLocalAvatarConfig(data.avatarConfig);
      return { ...data, avatarConfig: Av ? Av.sanitizeAvatarConfig(data.avatarConfig || localAv) : (data.avatarConfig || localAv) };
    }

    const defaultRole = user.isAnonymous ? 'participant' : 'creator';
    const profile = {
      uid: user.uid,
      email: user.email || '',
      displayName: user.displayName || (user.email ? user.email.split('@')[0] : ''),
      role: defaultRole,
      nickname: '',
      institution: '',
      profilePic: null,
      avatarConfig: localAv,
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
    if (updates?.avatarConfig && root.QuizPilotAvatar) {
      root.QuizPilotAvatar.saveLocalAvatarConfig(updates.avatarConfig);
    }
    if (!db || !uid || uid.startsWith('local_') || uid === 'guest') return;
    const allowed = {};
    ['nickname', 'institution', 'profilePic', 'xp', 'streak', 'badges', 'displayName', 'avatarConfig'].forEach(k => {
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

    const keys = ['banks', 'quizzes', 'imports', 'creatorAttempts', 'myAttempts'];
    const results = await Promise.allSettled([
      db.collection('banks').where('ownerUid', '==', uid).get(),
      db.collection('quizzes').where('ownerUid', '==', uid).get(),
      db.collection('imports').where('ownerUid', '==', uid).get(),
      db.collection('attempts').where('ownerUid', '==', uid).get(),
      db.collection('attempts').where('participantUid', '==', uid).get()
    ]);

    const partialErrors = [];
    const mapDocs = (idx) => {
      const r = results[idx];
      if (r.status === 'fulfilled' && r.value && Array.isArray(r.value.docs)) {
        return r.value.docs.map(d => ({ id: d.id, ...d.data() }));
      }
      if (r.status === 'rejected') {
        console.warn(`loadCreatorWorkspace partial warning (${keys[idx]}):`, r.reason);
        partialErrors.push(keys[idx]);
      }
      return [];
    };

    const banks = mapDocs(0);
    const quizzes = mapDocs(1);
    const imports = mapDocs(2);
    const attemptMap = new Map();
    mapDocs(3).forEach(a => attemptMap.set(a.id, a));
    mapDocs(4).forEach(a => attemptMap.set(a.id, a));

    return {
      banks,
      questionsByBank: {},
      quizzes,
      imports,
      attempts: Array.from(attemptMap.values()),
      _partialErrors: partialErrors
    };
  }

  const ALLOWED_ANSWER_KEY_FIELDS = [
    'type', 'correctOptionId', 'correctOptionIds', 'partialCreditMode',
    'correctBoolean', 'targetValue', 'tolerance', 'unit', 'acceptedAnswers'
  ];
  const ALLOWED_SHORT_ANSWER_RULE_FIELDS = [
    'acceptedAnswers', 'caseSensitive', 'trimWhitespace',
    'normalizeWhitespace', 'numericTolerance', 'unit'
  ];

  function pickAllowedFields(obj, allowed) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
    const out = {};
    allowed.forEach(k => {
      if (obj[k] !== undefined) out[k] = obj[k];
    });
    return out;
  }

  function sanitizeBankQuestionForFirestore(q, bankId, uid, defaultSubject = 'General') {
    const qId = String(q?.id || genId('q')).trim().slice(0, 100) || genId('q');
    const cleanType = ['single_mcq', 'multi_mcq', 'true_false', 'numeric', 'short_answer'].includes(q?.type)
      ? q.type
      : (Array.isArray(q?.options) && q.options.length > 0 ? 'single_mcq' : 'short_answer');
    const cleanStemRaw = String(q?.stemMd || '').trim();
    const cleanStem = (cleanStemRaw || 'Untitled Question').slice(0, 20000);
    const cleanOptions = Array.isArray(q?.options)
      ? q.options.slice(0, 16).map((o, idx) => ({
          id: String(o?.id || String.fromCharCode(97 + idx)).slice(0, 32),
          textMd: String(o?.textMd ?? '').trim().slice(0, 4000)
        }))
      : [];
    const cleanAnswerKey = pickAllowedFields(q?.answerKey, ALLOWED_ANSWER_KEY_FIELDS);
    const cleanShortRules = pickAllowedFields(q?.shortAnswerRules, ALLOWED_SHORT_ANSWER_RULE_FIELDS);
    const cleanExp = q?.explanationMd == null ? null : String(q.explanationMd).slice(0, 20000);
    const cleanDiff = ['easy', 'medium', 'hard'].includes(q?.difficulty) ? q.difficulty : 'medium';
    const cleanSubj = (String(q?.subject || defaultSubject || 'General').trim() || 'General').slice(0, 100);
    const cleanTopic = (String(q?.topic || 'General').trim() || 'General').slice(0, 100);
    const rawMarks = Number(q?.marks);
    const cleanMarks = Number.isFinite(rawMarks) && rawMarks > 0 ? Math.min(10000, rawMarks) : 1;
    const rawNeg = Number(q?.negativeMarks);
    const cleanNeg = Number.isFinite(rawNeg) && rawNeg >= 0 ? Math.min(10000, rawNeg) : 0;
    const cleanFile = (String(q?.sourceFilename || 'Manual').trim() || 'Manual').slice(0, 255);
    const rawPage = Number(q?.sourcePage);
    const cleanPage = Number.isFinite(rawPage) && rawPage >= 1 ? Math.min(10000, Math.floor(rawPage)) : 1;
    const cleanMode = ['manual', 'exact', 'ai'].includes(q?.extractionMode) ? q.extractionMode : 'manual';
    const rawConf = Number(q?.confidence);
    const cleanConf = Number.isFinite(rawConf) ? Math.max(0, Math.min(1, rawConf)) : 1;
    const rawWarnings = Array.isArray(q?.warnings) ? q.warnings.map(w => String(w).slice(0, 80)) : [];
    let cleanCrop = null;
    if (typeof q?.cropDataUrl === 'string' && q.cropDataUrl.trim()) {
      const candidate = q.cropDataUrl.trim();
      const validPrefix = /^(?:data:image\/(?:png|jpeg|jpg|webp|gif);base64,|https?:\/\/)/i.test(candidate);
      if (validPrefix && candidate.length <= 395000) {
        cleanCrop = candidate;
      } else if (!rawWarnings.includes('oversized_crop_stripped')) {
        rawWarnings.push('oversized_crop_stripped');
      }
    }
    const cleanWarnings = Array.from(new Set(rawWarnings)).slice(0, 20);
    const cleanHash = String(q?.contentHash || '').slice(0, 128);
    const cleanHist = Array.isArray(q?.versionHistory) ? q.versionHistory.slice(-20) : [];
    const rawVer = Number(q?.version);
    const cleanVer = Number.isFinite(rawVer) && rawVer >= 1 ? Math.min(10000, Math.floor(rawVer)) : 1;

    return {
      id: qId,
      bankId: String(bankId).slice(0, 100),
      ownerUid: String(uid).slice(0, 128),
      version: cleanVer,
      type: cleanType,
      stemMd: cleanStem,
      options: cleanOptions,
      answerKey: cleanAnswerKey,
      shortAnswerRules: cleanShortRules,
      explanationMd: cleanExp,
      difficulty: cleanDiff,
      subject: cleanSubj,
      topic: cleanTopic,
      marks: cleanMarks,
      negativeMarks: cleanNeg,
      sourceFilename: cleanFile,
      sourcePage: cleanPage,
      extractionMode: cleanMode,
      confidence: cleanConf,
      warnings: cleanWarnings,
      cropDataUrl: cleanCrop,
      contentHash: cleanHash,
      versionHistory: cleanHist,
      createdAt: q?.createdAt || serverTs(),
      updatedAt: serverTs()
    };
  }

  async function loadBankQuestions(bankId, uid) {
    if (!db || String(bankId).startsWith('demo_') || !uid || uid.startsWith('local_')) {
      return (readLocalCache().questionsByBank[bankId] || []).map(q => ({ ...q, bankId: q.bankId || bankId }));
    }
    const snap = await db.collection('banks').doc(bankId).collection('questions').get();
    return snap.docs.map(d => {
      const data = d.data() || {};
      return { ...data, id: d.id, bankId: data.bankId || bankId };
    });
  }

  async function saveBankAndQuestions({ bank, questions, uid, ownerName }) {
    const bankId = bank.id || genId('bank');
    const isExisting = Boolean(bank.id);
    const existingCountHint = Math.max(0, Number(bank.questionCount) || 0);
    const cleanBank = {
      id: bankId,
      ownerUid: uid,
      ownerName: ownerName || 'Creator',
      title: String(bank.title || 'Untitled Bank').trim().slice(0, 120),
      subject: String(bank.subject || 'General').trim().slice(0, 80),
      description: String(bank.description || '').trim().slice(0, 500),
      visibility: bank.visibility === 'public' ? 'public' : 'private',
      questionCount: isExisting ? existingCountHint : 0,
      updatedAt: serverTs(),
      createdAt: bank.createdAt || serverTs()
    };

    if (!db || !uid || uid.startsWith('local_')) {
      const cache = readLocalCache();
      const idx = cache.banks.findIndex(b => b.id === bankId);
      if (idx >= 0) cache.banks[idx] = { ...cache.banks[idx], ...cleanBank };
      else cache.banks.unshift(cleanBank);
      const savedLocal = [];
      if (Array.isArray(questions)) {
        const list = cache.questionsByBank[bankId] || [];
        questions.forEach(q => {
          const entry = sanitizeBankQuestionForFirestore(q, bankId, uid || 'local', cleanBank.subject);
          const qIdx = list.findIndex(x => x.id === entry.id);
          if (qIdx >= 0) list[qIdx] = entry;
          else list.push(entry);
          savedLocal.push(entry);
        });
        cache.questionsByBank[bankId] = list;
        cleanBank.questionCount = list.length;
        const bIdx = cache.banks.findIndex(b => b.id === bankId);
        if (bIdx >= 0) cache.banks[bIdx].questionCount = list.length;
      }
      writeLocalCache(cache);
      return {
        ...cleanBank,
        _savedQuestions: savedLocal,
        _savedCount: savedLocal.length,
        _failedCount: 0,
        _failedQuestions: []
      };
    }

    const bankRef = db.collection('banks').doc(bankId);
    // Write bank header with 0 for new banks so a failed upload never leaves a false "121 Qs" orphan header
    await bankRef.set(cleanBank, { merge: true });

    const savedQuestions = [];
    const failedQuestions = [];
    if (Array.isArray(questions) && questions.length) {
      const prepared = questions.map((q, idx) => ({
        raw: q,
        idx,
        payload: sanitizeBankQuestionForFirestore(q, bankId, uid, cleanBank.subject)
      }));

      // Smaller chunks (40) with per-question fallback so 1 invalid question never rolls back 120 valid ones
      const CHUNK_SIZE = 40;
      for (let i = 0; i < prepared.length; i += CHUNK_SIZE) {
        const slice = prepared.slice(i, i + CHUNK_SIZE);
        try {
          const batch = db.batch();
          slice.forEach(item => {
            const ref = bankRef.collection('questions').doc(item.payload.id);
            batch.set(ref, item.payload, { merge: true });
          });
          await batch.commit();
          slice.forEach(item => savedQuestions.push(item.payload));
        } catch (batchErr) {
          console.warn(`saveBankAndQuestions chunk ${i}-${i + slice.length} fallback to single writes:`, batchErr);
          for (const item of slice) {
            try {
              await bankRef.collection('questions').doc(item.payload.id).set(item.payload, { merge: true });
              savedQuestions.push(item.payload);
            } catch (singleErr) {
              console.warn('saveBankAndQuestions question rejected:', item.payload.id, singleErr);
              failedQuestions.push({
                id: item.payload.id,
                tempId: item.raw?.tempId || item.raw?.id || null,
                stemPreview: item.payload.stemMd.slice(0, 70),
                error: singleErr?.message || singleErr?.code || 'Write rejected'
              });
            }
          }
        }
      }

      // Sync bank questionCount to the actual saved document count in Firestore
      let actualCount = savedQuestions.length;
      try {
        const countSnap = await bankRef.collection('questions').get();
        if (countSnap && typeof countSnap.size === 'number') actualCount = countSnap.size;
      } catch {}
      cleanBank.questionCount = actualCount;
      await bankRef.set({ questionCount: actualCount, updatedAt: serverTs() }, { merge: true }).catch(() => {});
    }

    return {
      ...cleanBank,
      _savedQuestions: savedQuestions,
      _savedCount: savedQuestions.length,
      _failedCount: failedQuestions.length,
      _failedQuestions: failedQuestions
    };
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
      durationMinutes: Number(quizInput.durationMinutes) === 0 ? 0 : Math.max(1, Number(quizInput.durationMinutes) || 15),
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

    const stripUndefined = obj => JSON.parse(JSON.stringify(obj, (_k, v) => (v === undefined ? null : v)));
    const safeQuizDoc = {
      ...stripUndefined(quizDoc),
      updatedAt: serverTs(),
      createdAt: quizInput.createdAt || serverTs()
    };

    try {
      const batch = db.batch();
      batch.set(db.collection('quizzes').doc(quizId), safeQuizDoc, { merge: true });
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
        keysByQuestionId: stripUndefined(keysByQuestionId),
        explanationsByQuestionId: stripUndefined(explanationsByQuestionId),
        shortRulesByQuestionId: stripUndefined(shortRulesByQuestionId),
        updatedAt: serverTs()
      });

      // For self-paced Practice or published quizzes that explicitly permit participant instant review,
      // allow reading reviewKeys ONLY after participant submission or practice mode.
      if (quizDoc.mode === 'practice' || quizDoc.allowReview) {
        batch.set(db.collection('quizzes').doc(quizId).collection('public').doc('reviewKeys'), {
          ownerUid: uid,
          quizMode: quizDoc.mode,
          allowReview: quizDoc.allowReview,
          keysByQuestionId: stripUndefined(keysByQuestionId),
          explanationsByQuestionId: quizDoc.showExplanations ? stripUndefined(explanationsByQuestionId) : {},
          shortRulesByQuestionId: stripUndefined(shortRulesByQuestionId),
          updatedAt: serverTs()
        });
      }

      await batch.commit();
      return { ...quizDoc, _localKeys: fullQuestionsWithKeys };
    } catch (err) {
      console.warn('saveQuiz Firestore fallback:', err);
      const cache = readLocalCache();
      const localVersion = { ...quizDoc, _localKeys: fullQuestionsWithKeys, _localOnly: true, _saveError: err?.message || 'Firestore write rejected' };
      const idx = cache.quizzes.findIndex(q => q.id === quizId);
      if (idx >= 0) cache.quizzes[idx] = localVersion;
      else cache.quizzes.unshift(localVersion);
      writeLocalCache(cache);
      return localVersion;
    }
  }

  async function loadQuizWithKeysForCreator(quizId) {
    const localFallback = () => {
      const qz = readLocalCache().quizzes.find(q => q.id === quizId);
      if (!qz) return null;
      return { quiz: qz, fullQuestions: qz._localKeys || qz.questions };
    };
    if (!db || String(quizId).startsWith('demo_')) {
      return localFallback();
    }
    try {
      const [quizSnap, keySnap] = await Promise.all([
        db.collection('quizzes').doc(quizId).get(),
        db.collection('quizzes').doc(quizId).collection('private').doc('answerKeys').get().catch(() => null)
      ]);
      if (!quizSnap.exists) return localFallback();
      const quiz = { id: quizSnap.id, ...quizSnap.data() };
      const keysData = keySnap?.exists ? keySnap.data() : {};
      const fullQuestions = (quiz.questions || []).map(q => ({
        ...q,
        answerKey: keysData.keysByQuestionId?.[q.id] ?? null,
        explanationMd: keysData.explanationsByQuestionId?.[q.id] ?? null,
        shortAnswerRules: keysData.shortRulesByQuestionId?.[q.id] ?? q.shortAnswerRules ?? null
      }));
      return { quiz, fullQuestions };
    } catch (err) {
      console.warn('loadQuizWithKeysForCreator Firestore fallback:', err);
      return localFallback();
    }
  }

  async function lookupQuizByPin(rawCode) {
    const code = String(rawCode || '').trim().toUpperCase();
    if (!code) return null;

    // 1. Check built-in local starter quizzes first if exact demo pin
    const localMatch = readLocalCache().quizzes.find(q => q.joinCode === code);
    if (localMatch) return { quiz: localMatch, source: 'local' };

    if (!db) return null;

    // 2. Ensure Firebase session (anonymous guest if needed) before Firestore lookup
    const guestUser = await ensureAnonymousGuest();

    // Check active live room first
    let permDenied = false;
    let lastErr = '';
    const liveSnap = await db.collection('liveSessions').doc(code).get().catch(e => {
      if (e?.code === 'permission-denied') permDenied = true;
      lastErr = e?.message || e?.code || '';
      return null;
    });
    if (liveSnap?.exists) {
      const liveData = liveSnap.data();
      const quizSnap = await db.collection('quizzes').doc(liveData.quizId).get().catch(e => {
        if (e?.code === 'permission-denied') permDenied = true;
        lastErr = e?.message || e?.code || '';
        return null;
      });
      if (quizSnap?.exists) {
        return {
          liveSession: { id: liveSnap.id, ...liveData },
          quiz: { id: quizSnap.id, ...quizSnap.data() },
          source: 'firestore'
        };
      }
      return { error: 'quiz_load_failed', detail: lastErr || `Quiz ${liveData.quizId} could not be loaded.` };
    }

    // Check joinCodes lookup
    const codeSnap = await db.collection('joinCodes').doc(code).get().catch(e => {
      if (e?.code === 'permission-denied') permDenied = true;
      lastErr = e?.message || e?.code || '';
      return null;
    });
    if (codeSnap?.exists) {
      const meta = codeSnap.data();
      const quizSnap = await db.collection('quizzes').doc(meta.quizId).get().catch(e => {
        if (e?.code === 'permission-denied') permDenied = true;
        lastErr = e?.message || e?.code || '';
        return null;
      });
      if (quizSnap?.exists) {
        return { quiz: { id: quizSnap.id, ...quizSnap.data() }, source: 'firestore' };
      }
      return { error: 'quiz_load_failed', detail: lastErr || `Quiz ${meta.quizId} could not be loaded.` };
    }

    if (permDenied && guestUser?._anonFailed) {
      return { error: 'guest_auth_disabled', authError: guestUser._authError };
    }
    if (permDenied) {
      return { error: 'permission_denied', detail: lastErr };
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
  async function createOrResetLiveSession(quiz, hostUid, hostName, pacingMode = 'timed', extra = {}) {
    const code = String(quiz.joinCode || makeJoinCode()).toUpperCase();
    const firstQ = quiz.questions?.[0] || null;
    const payload = {
      code,
      quizId: quiz.id,
      hostUid,
      hostName: hostName || 'Host',
      hostAvatarConfig: extra.hostAvatarConfig || null,
      hostLevel: Number(extra.hostLevel) || 1,
      title: quiz.title,
      status: 'lobby',
      currentQuestionIndex: 0,
      totalQuestions: (quiz.questions || []).length,
      questionStartedAtMs: Date.now(),
      matchStartedAtMs: null,
      durationMinutes: Number(quiz.durationMinutes) === 0 ? 0 : (Number(quiz.durationMinutes) || 15),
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
    if (db && hostUid && !hostUid.startsWith('local_') && hostUid !== 'demo') {
      try {
        const roomRef = db.collection('liveSessions').doc(code);
        await roomRef.set(payload);
        // Best-effort clear of stale participants, roster & grades from previous rounds so names aren't permanently locked
        for (const sub of ['participants', 'roster', 'grades']) {
          const oldSnap = await roomRef.collection(sub).get().catch(() => null);
          if (oldSnap && !oldSnap.empty) {
            for (let i = 0; i < oldSnap.docs.length; i += 400) {
              const batch = db.batch();
              oldSnap.docs.slice(i, i + 400).forEach(d => batch.delete(d.ref));
              await batch.commit().catch(() => {});
            }
          }
        }
      } catch (err) {
        console.warn('createOrResetLiveSession Firestore warning:', err);
        payload._localOnly = true;
        payload._syncError = err?.message || err?.code || 'Firestore write failed';
      }
    }
    return payload;
  }

  async function updateLiveSessionHost(code, patch) {
    if (!db || !code) return;
    try {
      await db.collection('liveSessions').doc(code).update({ ...patch, updatedAt: serverTs() });
    } catch (err) {
      console.warn('updateLiveSessionHost warning:', err);
    }
  }

  async function loadActiveHostedSessions(hostUid, opts = {}) {
    if (!db || !hostUid || hostUid.startsWith('local_') || hostUid === 'demo') return [];
    try {
      const snap = await db.collection('liveSessions').where('hostUid', '==', hostUid).get();
      return snap.docs
        .map(d => d.data())
        .filter(s => ['lobby', 'active', 'paused', 'revealed'].includes(s.status));
    } catch (err) {
      console.warn('loadActiveHostedSessions warning:', err);
      if (opts && opts.throwOnError) throw err;
      return [];
    }
  }

  async function writeLiveGradeForParticipant(code, participantUid, gradeData) {
    if (!db || !code || !participantUid) return;
    await db.collection('liveSessions').doc(code).collection('grades').doc(participantUid).set({
      uid: participantUid,
      ...gradeData,
      updatedAt: serverTs()
    }, { merge: true });
  }

  function normalizeUsernameKey(name) {
    return String(name || '').trim().toLowerCase().replace(/\s+/g, ' ');
  }

  function firestoreTsToMs(ts) {
    if (!ts) return 0;
    if (typeof ts === 'number') return ts;
    if (typeof ts.toMillis === 'function') return ts.toMillis();
    if (typeof ts.seconds === 'number') return ts.seconds * 1000;
    const parsed = Date.parse(String(ts));
    return Number.isFinite(parsed) ? parsed : 0;
  }

  async function isLiveUsernameTaken(code, displayName, selfUid = null, sessionMeta = null) {
    const cleanCode = String(code || '').trim().toUpperCase();
    const targetKey = normalizeUsernameKey(displayName);
    if (!db || !cleanCode || !targetKey) return { taken: false };
    try {
      const roomRef = db.collection('liveSessions').doc(cleanCode);
      let snap = await roomRef.collection('roster').get().catch(() => null);
      if (!snap || snap.empty) {
        snap = await roomRef.collection('participants').get().catch(() => null);
      }
      if (!snap || snap.empty) return { taken: false };
      const nowMs = Date.now();
      const staleMs = 30 * 60 * 1000; // 30 minutes inactivity releases the username
      const sessionStartMs = Math.max(
        firestoreTsToMs(sessionMeta?.matchStartedAtMs),
        firestoreTsToMs(sessionMeta?.questionStartedAtMs && sessionMeta?.status === 'lobby' ? sessionMeta.questionStartedAtMs : 0)
      );
      const conflict = snap.docs.find(doc => {
        if (selfUid && doc.id === selfUid) return false;
        const p = doc.data() || {};
        if (normalizeUsernameKey(p.displayName) !== targetKey) return false;
        const lastSeenMs = firestoreTsToMs(p.lastSeenAt) || firestoreTsToMs(p.joinedAt);
        if (lastSeenMs && nowMs - lastSeenMs > staleMs) return false;
        const joinedMs = firestoreTsToMs(p.joinedAt);
        if (sessionStartMs && joinedMs && sessionMeta?.status === 'lobby' && joinedMs < sessionStartMs - 5000) return false;
        return true;
      });
      if (conflict) {
        return { taken: true, existingName: conflict.data()?.displayName || displayName };
      }
      return { taken: false };
    } catch (err) {
      console.warn('isLiveUsernameTaken check warning:', err);
      return { taken: false };
    }
  }

  async function syncLiveRosterEntry(code, uid, fields = {}, isInitialJoin = false) {
    if (!db || !code || !uid || uid.startsWith('local_')) return;
    const rosterRef = db.collection('liveSessions').doc(code).collection('roster').doc(uid);
    const existing = await rosterRef.get().catch(() => null);
    const allowed = { lastSeenAt: serverTs() };
    ['displayName', 'avatarConfig', 'level', 'isReady'].forEach(k => {
      if (k in fields && fields[k] !== undefined) allowed[k] = fields[k];
    });
    if (existing?.exists) {
      await rosterRef.update(allowed).catch(() => {});
      return;
    }
    if (isInitialJoin || allowed.displayName) {
      await rosterRef.set({
        uid,
        displayName: String(allowed.displayName || 'Player').trim().slice(0, 50),
        avatarConfig: allowed.avatarConfig || null,
        level: Number(allowed.level) || 1,
        isReady: Boolean(allowed.isReady),
        joinedAt: serverTs(),
        lastSeenAt: serverTs()
      }).catch(() => {});
    }
  }

  async function fetchLiveParticipantDoc(code, uid) {
    if (!db || !code || !uid || uid.startsWith('local_')) return null;
    try {
      const snap = await db.collection('liveSessions').doc(String(code).toUpperCase()).collection('participants').doc(uid).get();
      return snap?.exists ? snap.data() : null;
    } catch {
      return null;
    }
  }

  async function joinLiveSessionAsParticipant(code, displayName, uid, extra = {}) {
    if (!db || !code || !uid || uid.startsWith('local_')) return null;
    const ref = db.collection('liveSessions').doc(code).collection('participants').doc(uid);
    const existing = await ref.get().catch(() => null);
    if (existing?.exists) {
      const prev = existing.data();
      const patch = {
        displayName: displayName || prev.displayName,
        lastSeenAt: serverTs()
      };
      if (extra.avatarConfig) patch.avatarConfig = extra.avatarConfig;
      if (extra.level) patch.level = Number(extra.level) || 1;
      await ref.update(patch);
      await syncLiveRosterEntry(code, uid, {
        displayName: patch.displayName,
        avatarConfig: patch.avatarConfig || prev.avatarConfig || null,
        level: patch.level || prev.level || 1,
        isReady: Boolean(prev.isReady)
      }, true);
      return { ...prev, ...patch };
    }
    const docData = {
      uid,
      displayName: String(displayName || 'Player').trim().slice(0, 50),
      avatarConfig: extra.avatarConfig || null,
      level: Number(extra.level) || 1,
      isReady: Boolean(extra.isReady),
      joinedAt: serverTs(),
      answers: {},
      tabSwitches: 0,
      cheatFlags: [],
      lastSeenAt: serverTs()
    };
    await ref.set(docData);
    await syncLiveRosterEntry(code, uid, docData, true);
    return docData;
  }

  async function reportLiveProctorEvent(code, uid, flagObj, nextTabSwitches) {
    if (!db || !code || !uid || uid.startsWith('local_')) return;
    const ref = db.collection('liveSessions').doc(code).collection('participants').doc(uid);
    const snap = await ref.get().catch(() => null);
    const existingFlags = Array.isArray(snap?.data()?.cheatFlags) ? snap.data().cheatFlags : [];
    const nextFlags = [...existingFlags, flagObj].slice(-50);
    await ref.update({
      tabSwitches: Math.max(Number(nextTabSwitches) || 1, Number(snap?.data()?.tabSwitches) || 0),
      cheatFlags: nextFlags,
      lastSeenAt: serverTs()
    });
  }

  async function kickLiveParticipant(code, uid) {
    if (!db || !code || !uid) return;
    await db.collection('liveSessions').doc(code).collection('participants').doc(uid).delete();
    await db.collection('liveSessions').doc(code).collection('roster').doc(uid).delete().catch(() => {});
  }

  async function updateLiveParticipantState(code, uid, patch = {}) {
    if (!db || !code || !uid || uid.startsWith('local_')) return;
    const allowed = {};
    ['displayName', 'avatarConfig', 'level', 'isReady'].forEach(k => {
      if (k in patch) allowed[k] = patch[k];
    });
    allowed.lastSeenAt = serverTs();
    await db.collection('liveSessions').doc(code).collection('participants').doc(uid).set(allowed, { merge: true });
    await syncLiveRosterEntry(code, uid, allowed, false);
  }

  async function submitLiveAnswerAsParticipant(code, uid, qIndex, answerObj, elapsedMs) {
    if (!db || !code || !uid) return;
    const ref = db.collection('liveSessions').doc(code).collection('participants').doc(uid);
    await ref.update({
      [`answers.${qIndex}`]: { answer: answerObj, elapsedMs: Math.max(0, Math.round(elapsedMs)), answeredAtMs: Date.now() },
      lastSeenAt: serverTs()
    });
  }

  async function resetLiveParticipantAnswers(code, uid) {
    if (!db || !code || !uid || uid.startsWith('local_')) return;
    const ref = db.collection('liveSessions').doc(code).collection('participants').doc(uid);
    await ref.update({
      answers: {},
      isReady: false,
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
    buildEmptyWorkspace,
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
    sanitizeBankQuestionForFirestore,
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
    loadActiveHostedSessions,
    writeLiveGradeForParticipant,
    isLiveUsernameTaken,
    fetchLiveParticipantDoc,
    joinLiveSessionAsParticipant,
    updateLiveParticipantState,
    reportLiveProctorEvent,
    kickLiveParticipant,
    submitLiveAnswerAsParticipant,
    resetLiveParticipantAnswers,
    saveAttempt,
    updateAttemptManualRegrade,
    submitAbuseReport,
    loadAdminReports,
    resolveAdminReport
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
