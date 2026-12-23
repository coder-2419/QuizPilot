/* ==========================================================================
   QuizPilot — Quiz Builder, Live Multiplayer Host, Game Arena Runner,
   Examination Engine, Analytics, Regrading & Exports (arena-runner.js)
   ========================================================================== */
(function (root) {
  'use strict';

  const E = root.QuizPilotEngine;
  const AI = root.QuizPilotAI;
  const FB = root.QuizPilotFirebase;
  const S = root.QPState;
  const Sfx = root.QuizPilotSound;
  const Av = root.QuizPilotAvatar;

  const KEY_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

  const liveHostListeners = {};
  let liveUnsubRunnerRoom = null;
  let liveUnsubRunnerPlayers = null;
  let liveUnsubRunnerGrade = null;
  let hostTimerHandle = null;
  let runnerTimerHandle = null;
  let examAutosaveTimer = null;
  let countdownHandle = null;
  let lastUrgentTickSec = -1;

  function renderCreatorHeaderForQuizzes() {
    if (typeof root.renderCreatorHubSwitcherHtml === 'function') {
      const key = S.quizzesSubTab === 'manual'
        ? 'quizzes_manual'
        : S.quizzesSubTab === 'live'
          ? 'quizzes_live'
          : S.quizzesSubTab === 'analytics'
            ? 'quizzes_analytics'
            : 'quizzes_builder';
      return root.renderCreatorHubSwitcherHtml(key);
    }
    return '';
  }

  // ========================================================================
  // 1. Quizzes Main Tabs, Full-Page Manual Quiz Creator & Quiz Builder
  // ========================================================================
  function renderQuizzesSection() {
    const sec = document.getElementById('quizzesSection');
    if (!sec) return;
    sec.innerHTML = `
      ${renderCreatorHeaderForQuizzes()}
      <div class="arena-subtabs">
        <button class="arena-subtab-btn ${S.quizzesSubTab==='builder'?'active':''}" onclick="navigateTo('quizzes','builder')">⚡ My Quizzes (${(S.workspace.quizzes||[]).length})</button>
        <button class="arena-subtab-btn ${S.quizzesSubTab==='manual'?'active':''}" onclick="navigateTo('quizzes','manual')">✍️ Create Manually</button>
        <button class="arena-subtab-btn ${S.quizzesSubTab==='live'?'active':''}" onclick="navigateTo('quizzes','live')">📡 Host Squad Lobby</button>
        <button class="arena-subtab-btn ${S.quizzesSubTab==='join'?'active':''}" onclick="navigateTo('quizzes','join')">🎫 Join / Resume</button>
        <button class="arena-subtab-btn ${S.quizzesSubTab==='analytics'?'active':''}" onclick="navigateTo('quizzes','analytics')">📊 Analytics &amp; Reports</button>
      </div>
      <div id="quizzesSubContainer" style="display:flex; flex-direction:column; gap:16px;"></div>
    `;
    if (S.quizzesSubTab === 'manual') renderManualQuizCreatorView();
    else if (S.quizzesSubTab === 'builder') renderQuizzesBuilderList();
    else if (S.quizzesSubTab === 'live') renderLiveHostConsole();
    else if (S.quizzesSubTab === 'join') renderJoinAndResumeView();
    else renderAnalyticsView();
  }

  function makeEmptyManualQuestion() {
    return {
      localId: `mq_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      type: 'single_mcq',
      difficulty: 'medium',
      stemMd: '',
      options: ['', '', '', ''],
      correctIndices: [0],
      explanationMd: '',
      marks: 1
    };
  }

  function ensureManualQuizDraft() {
    if (!S.manualQuizDraft) {
      S.manualQuizDraft = {
        title: '',
        subject: 'General',
        mode: 'live',
        durationMinutes: 15,
        questionDurationSec: 25,
        passingPercent: 50,
        negativeMarking: false,
        allowReview: true,
        showLeaderboard: true,
        questions: [makeEmptyManualQuestion(), makeEmptyManualQuestion()]
      };
    }
    return S.manualQuizDraft;
  }

  function syncManualDraftFromDom() {
    const D = ensureManualQuizDraft();
    const titleEl = document.getElementById('mqQuizTitle');
    if (titleEl) D.title = titleEl.value;
    const subjEl = document.getElementById('mqQuizSubject');
    if (subjEl) D.subject = subjEl.value;
    const modeEl = document.getElementById('mqQuizMode');
    if (modeEl) D.mode = modeEl.value;
    const durEl = document.getElementById('mqQuizDur');
    const unlimEl = document.getElementById('mqQuizUnlimited');
    if (unlimEl && unlimEl.checked) {
      D.durationMinutes = 0;
    } else if (durEl) {
      const val = Number(durEl.value);
      D.durationMinutes = Number.isFinite(val) ? Math.max(0, val) : 15;
    }
    const passEl = document.getElementById('mqQuizPass');
    if (passEl) D.passingPercent = Math.min(100, Math.max(0, Number(passEl.value) || 50));
    const negEl = document.getElementById('mqQuizNeg');
    if (negEl) D.negativeMarking = negEl.checked;
    const revEl = document.getElementById('mqQuizRev');
    if (revEl) D.allowReview = revEl.checked;
    const lbEl = document.getElementById('mqQuizLb');
    if (lbEl) D.showLeaderboard = lbEl.checked;

    D.questions.forEach((q, qi) => {
      const stemEl = document.getElementById(`mqStem_${qi}`);
      if (stemEl) q.stemMd = stemEl.value;
      const diffEl = document.getElementById(`mqDiff_${qi}`);
      if (diffEl) q.difficulty = diffEl.value || 'medium';
      const expEl = document.getElementById(`mqExp_${qi}`);
      if (expEl) q.explanationMd = expEl.value;
      const marksEl = document.getElementById(`mqMarks_${qi}`);
      if (marksEl) q.marks = Math.max(1, Number(marksEl.value) || 1);
      if (q.type !== 'true_false') {
        for (let oi = 0; oi < 4; oi++) {
          const optEl = document.getElementById(`mqOpt_${qi}_${oi}`);
          if (optEl) q.options[oi] = optEl.value;
        }
      }
    });
    return D;
  }

  function addManualQuestion() {
    const D = syncManualDraftFromDom();
    D.questions.push(makeEmptyManualQuestion());
    if (Sfx) Sfx.click();
    renderManualQuizCreatorView();
  }

  function removeManualQuestion(index) {
    const D = syncManualDraftFromDom();
    if (D.questions.length <= 1) return root.showToast('Keep at least 1 question card.');
    D.questions.splice(index, 1);
    if (Sfx) Sfx.click();
    renderManualQuizCreatorView();
  }

  function setManualQType(index, typeVal) {
    const D = syncManualDraftFromDom();
    const q = D.questions[index];
    if (!q) return;
    q.type = typeVal;
    if (typeVal === 'true_false') {
      q.correctIndices = [q.correctIndices?.[0] === 1 ? 1 : 0];
    } else if (typeVal === 'single_mcq') {
      q.correctIndices = [Number.isInteger(q.correctIndices?.[0]) ? Math.min(3, q.correctIndices[0]) : 0];
    } else {
      q.correctIndices = Array.isArray(q.correctIndices) && q.correctIndices.length ? q.correctIndices : [0];
    }
    if (Sfx) Sfx.click();
    renderManualQuizCreatorView();
  }

  function setManualCorrectOption(qIndex, optIndex) {
    const D = syncManualDraftFromDom();
    const q = D.questions[qIndex];
    if (!q) return;
    if (q.type === 'multi_mcq') {
      const set = new Set(q.correctIndices || []);
      if (set.has(optIndex)) {
        if (set.size > 1) set.delete(optIndex);
      } else {
        set.add(optIndex);
      }
      q.correctIndices = Array.from(set).sort((a, b) => a - b);
    } else {
      q.correctIndices = [optIndex];
    }
    if (Sfx) Sfx.click();
    renderManualQuizCreatorView();
  }

  function resetManualQuizDraft() {
    S.manualQuizDraft = null;
    ensureManualQuizDraft();
    renderManualQuizCreatorView();
  }

  async function loadAllBankMcqCandidates(bankId = 'all') {
    const allBanks = S.workspace.banks || [];
    const targetBanks = bankId && bankId !== 'all'
      ? allBanks.filter(b => b.id === bankId)
      : allBanks;
    for (const b of targetBanks) {
      const cached = S.workspace.questionsByBank[b.id];
      const expected = Number(b.questionCount) || 0;
      if (!Array.isArray(cached) || (cached.length === 0 && expected > 0)) {
        try {
          const loaded = await FB.loadBankQuestions(b.id, S.user?.uid);
          S.workspace.questionsByBank[b.id] = (Array.isArray(loaded) ? loaded : []).map(q => ({ ...q, bankId: q.bankId || b.id }));
        } catch (err) {
          console.warn('loadAllBankMcqCandidates error for bank:', b.id, err);
          if (!Array.isArray(cached)) S.workspace.questionsByBank[b.id] = [];
        }
      }
    }
    const candidates = [];
    targetBanks.forEach(b => {
      (S.workspace.questionsByBank[b.id] || []).forEach(q => {
        if (q.type === 'single_mcq' || q.type === 'multi_mcq' || q.type === 'true_false') {
          const normDiff = ['easy', 'medium', 'hard'].includes(q.difficulty)
            ? q.difficulty
            : (E.classifyQuestionDifficulty ? E.classifyQuestionDifficulty(q).difficulty : 'medium');
          candidates.push({ ...q, difficulty: normDiff });
        }
      });
    });
    return candidates;
  }

  function mapBankQuestionsToManualDraft(selected) {
    return selected.map(q => {
      if (q.type === 'true_false') {
        const isTrue = q.answerKey?.correctBoolean !== false;
        return {
          localId: `mq_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          type: 'true_false',
          difficulty: q.difficulty || 'medium',
          stemMd: q.stemMd || '',
          options: ['', '', '', ''],
          correctIndices: [isTrue ? 0 : 1],
          explanationMd: q.explanationMd || '',
          marks: Number(q.marks) || 1
        };
      }
      const opts = (q.options || []).slice(0, 4);
      const padded = [0, 1, 2, 3].map(i => opts[i]?.textMd || '');
      const corrSet = q.type === 'multi_mcq'
        ? new Set(q.answerKey?.correctOptionIds || [])
        : new Set([q.answerKey?.correctOptionId]);
      const correctIndices = opts
        .map((o, idx) => (corrSet.has(o.id) ? idx : -1))
        .filter(idx => idx >= 0);
      return {
        localId: `mq_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        type: q.type === 'multi_mcq' ? 'multi_mcq' : 'single_mcq',
        difficulty: q.difficulty || 'medium',
        stemMd: q.stemMd || '',
        options: padded,
        correctIndices: correctIndices.length ? correctIndices : [0],
        explanationMd: q.explanationMd || '',
        marks: Number(q.marks) || 1
      };
    });
  }

  async function autoFillManualFromBanks() {
    const banks = S.workspace.banks || [];
    if (!banks.length) return root.showToast('Import or create a Question Bank first to auto-fill.');
    const easyCount = Math.max(0, parseInt(document.getElementById('mqAutoEasy')?.value, 10) || 0);
    const mediumCount = Math.max(0, parseInt(document.getElementById('mqAutoMed')?.value, 10) || 0);
    const hardCount = Math.max(0, parseInt(document.getElementById('mqAutoHard')?.value, 10) || 0);
    if (easyCount + mediumCount + hardCount <= 0) {
      return root.showToast('Set at least 1 Easy, Medium, or Hard question count.');
    }

    const bankId = document.getElementById('mqBankSelect')?.value || 'all';
    const candidates = await loadAllBankMcqCandidates(bankId);
    if (!candidates.length) return root.showToast('No MCQ / True-False questions found in the selected bank.');

    const res = E.fetchQuestionsByRequirementsLocal({ candidates, easyCount, mediumCount, hardCount });
    if (!res.selected.length) return root.showToast('No matching questions found for those difficulty counts.');

    const D = syncManualDraftFromDom();
    const mapped = mapBankQuestionsToManualDraft(res.selected);
    const hasTyped = D.questions.some(q => (q.stemMd || '').trim().length > 0);
    D.questions = hasTyped ? [...D.questions, ...mapped] : mapped;
    if (Sfx) Sfx.click();
    renderManualQuizCreatorView();
    root.showToast(`Auto-selected ${mapped.length} questions!${res.gapReport ? ` (${res.gapReport})` : ''}`);
  }

  async function selectAllFromBanksToManual() {
    const banks = S.workspace.banks || [];
    if (!banks.length) return root.showToast('Import or create a Question Bank first.');
    const bankId = document.getElementById('mqBankSelect')?.value || 'all';
    const candidates = await loadAllBankMcqCandidates(bankId);
    if (!candidates.length) return root.showToast('No MCQ / True-False questions found in the selected bank.');
    const D = syncManualDraftFromDom();
    const mapped = mapBankQuestionsToManualDraft(candidates);
    const hasTyped = D.questions.some(q => (q.stemMd || '').trim().length > 0);
    D.questions = hasTyped ? [...D.questions, ...mapped] : mapped;
    if (Sfx) Sfx.click();
    renderManualQuizCreatorView();
    root.showToast(`Added all ${mapped.length} questions from the selected bank!`);
  }

  function renderManualQuizCreatorView() {
    const wrap = document.getElementById('quizzesSubContainer');
    if (!wrap) return;
    const D = ensureManualQuizDraft();
    const optLetters = ['A', 'B', 'C', 'D'];
    const hasBanks = (S.workspace.banks || []).length > 0;

    wrap.innerHTML = `
      <div class="game-card" style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px;">
        <div>
          <span class="aaa-kicker">HAND-CRAFTED QUIZ BUILDER</span>
          <h2 style="font-size:1.55rem; margin-top:2px;">✍️ Create a Quiz Manually</h2>
          <p style="font-size:0.88rem; color:var(--text-secondary);">Type your own questions, choices A–D, and mark the right answers — or auto-fill by difficulty from your banks.</p>
        </div>
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <button type="button" class="btn-party btn-party-subtle btn-tier-sm" onclick="resetManualQuizDraft()">🧹 Clear Draft</button>
          <button type="button" class="btn-party btn-party-sky btn-tier-sm" onclick="addManualQuestion()">+ Add Question</button>
          <button type="button" class="btn-party btn-party-coral" onclick="commitManualQuizPage()">🚀 Publish Quiz &amp; Get PIN</button>
        </div>
      </div>

      <div class="game-card">
        <h3 style="font-size:1.15rem; margin-bottom:12px;">⚙️ Quiz Settings</h3>
        <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(210px, 1fr)); gap:12px; margin-bottom:12px;">
          <div>
            <label class="field-label" for="mqQuizTitle">Quiz Title</label>
            <input id="mqQuizTitle" class="arcade-input" value="${E.escapeAttr(D.title)}" placeholder="e.g. Friday Science Showdown">
          </div>
          <div>
            <label class="field-label" for="mqQuizSubject">Subject / Topic</label>
            <input id="mqQuizSubject" class="arcade-input" value="${E.escapeAttr(D.subject)}" placeholder="e.g. Biology, General">
          </div>
          <div>
            <label class="field-label" for="mqQuizMode">Game Mode</label>
            <select id="mqQuizMode" class="arcade-select">
              <option value="live" ${D.mode === 'live' ? 'selected' : ''}>Live Party Show</option>
              <option value="practice" ${D.mode === 'practice' ? 'selected' : ''}>Self-Paced Practice</option>
              <option value="exam" ${D.mode === 'exam' ? 'selected' : ''}>Timed Exam</option>
            </select>
          </div>
        </div>
        <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(180px, 1fr)); gap:12px; margin-bottom:12px;">
          <div>
            <label class="field-label" for="mqQuizDur">Exam Minutes (0 = Unlimited)</label>
            <div style="display:flex; gap:10px; align-items:center;">
              <input id="mqQuizDur" type="number" min="0" class="arcade-input" value="${D.durationMinutes}" ${Number(D.durationMinutes) === 0 ? 'disabled' : ''}>
              <label style="display:inline-flex; align-items:center; gap:6px; font-size:0.84rem; white-space:nowrap; cursor:pointer;">
                <input type="checkbox" id="mqQuizUnlimited" ${Number(D.durationMinutes) === 0 ? 'checked' : ''} onchange="toggleUnlimitedDurationInput('mqQuizUnlimited', 'mqQuizDur')"> Unlimited
              </label>
            </div>
          </div>
          <div>
            <label class="field-label" for="mqQuizPass">Pass %</label>
            <input id="mqQuizPass" type="number" min="0" max="100" class="arcade-input" value="${D.passingPercent}">
          </div>
        </div>
        <div style="display:flex; flex-wrap:wrap; gap:14px; font-size:0.86rem;">
          <label style="display:inline-flex; align-items:center; gap:6px; cursor:pointer;"><input type="checkbox" id="mqQuizNeg" ${D.negativeMarking ? 'checked' : ''}> Negative Marking</label>
          <label style="display:inline-flex; align-items:center; gap:6px; cursor:pointer;"><input type="checkbox" id="mqQuizRev" ${D.allowReview ? 'checked' : ''}> Show Answer Explanations</label>
          <label style="display:inline-flex; align-items:center; gap:6px; cursor:pointer;"><input type="checkbox" id="mqQuizLb" ${D.showLeaderboard ? 'checked' : ''}> Show Victory Leaderboard</label>
        </div>
        ${hasBanks ? `
          <div style="margin-top:14px; padding-top:14px; border-top:2px solid var(--border-soft); display:flex; align-items:flex-end; justify-content:space-between; flex-wrap:wrap; gap:10px;">
            <div style="display:flex; align-items:flex-end; gap:10px; flex-wrap:wrap;">
              <div>
                <label class="field-label" for="mqBankSelect">1. Question Bank</label>
                <select id="mqBankSelect" class="arcade-select" style="width:100%; max-width:280px;">
                  ${(S.workspace.banks || []).map((b, i) => `<option value="${E.escapeAttr(b.id)}" ${i === 0 ? 'selected' : ''}>${E.escapeHtml(b.title)} (${b.questionCount || (S.workspace.questionsByBank[b.id] || []).length} Qs)</option>`).join('')}
                  <option value="all">All Question Banks</option>
                </select>
              </div>
              <div>
                <label class="field-label" for="mqAutoEasy">Easy Qs</label>
                <input id="mqAutoEasy" type="number" min="0" class="arcade-input" style="width:84px; padding:7px 10px;" value="0">
              </div>
              <div>
                <label class="field-label" for="mqAutoMed">Medium Qs</label>
                <input id="mqAutoMed" type="number" min="0" class="arcade-input" style="width:84px; padding:7px 10px;" value="0">
              </div>
              <div>
                <label class="field-label" for="mqAutoHard">Hard Qs</label>
                <input id="mqAutoHard" type="number" min="0" class="arcade-input" style="width:84px; padding:7px 10px;" value="0">
              </div>
              <button type="button" class="btn-party btn-party-gold btn-tier-sm" onclick="autoFillManualFromBanks()">⚡ Auto-Select</button>
              <button type="button" class="btn-party btn-party-sky btn-tier-sm" onclick="selectAllFromBanksToManual()">📚 Select All From Bank</button>
            </div>
            <span style="font-size:0.78rem; color:var(--text-secondary);">Choose a Question Bank first, then auto-pick or pull all questions from it.</span>
          </div>` : ''}
      </div>

      <div style="display:flex; flex-direction:column; gap:14px;">
        ${D.questions.map((q, qi) => `
          <div class="game-card" style="padding:20px;">
            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:12px;">
              <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                <span class="game-pill pill-exam">QUESTION ${String(qi + 1).padStart(2, '0')}</span>
                <select class="arcade-select" style="width:auto; padding:6px 12px; font-size:0.82rem;" onchange="setManualQType(${qi}, this.value)">
                  <option value="single_mcq" ${q.type === 'single_mcq' ? 'selected' : ''}>Single Choice MCQ</option>
                  <option value="multi_mcq" ${q.type === 'multi_mcq' ? 'selected' : ''}>Multi-Select MCQ</option>
                  <option value="true_false" ${q.type === 'true_false' ? 'selected' : ''}>True / False</option>
                </select>
                <select id="mqDiff_${qi}" class="arcade-select" style="width:auto; padding:6px 12px; font-size:0.82rem;">
                  <option value="easy" ${q.difficulty === 'easy' ? 'selected' : ''}>Easy</option>
                  <option value="medium" ${(q.difficulty || 'medium') === 'medium' ? 'selected' : ''}>Medium</option>
                  <option value="hard" ${q.difficulty === 'hard' ? 'selected' : ''}>Hard</option>
                </select>
                <label style="font-size:0.8rem; color:var(--text-secondary); display:inline-flex; align-items:center; gap:6px;">
                  Marks: <input id="mqMarks_${qi}" type="number" min="1" class="arcade-input" style="width:68px; padding:6px 10px;" value="${q.marks || 1}">
                </label>
              </div>
              <button type="button" class="btn-party btn-party-subtle btn-tier-sm" onclick="removeManualQuestion(${qi})">🗑 Remove</button>
            </div>

            <label class="field-label" for="mqStem_${qi}">Question Prompt</label>
            <textarea id="mqStem_${qi}" rows="2" class="arcade-textarea" placeholder="Type your question here...">${E.escapeHtml(q.stemMd)}</textarea>

            ${q.type === 'true_false' ? `
              <div class="qp-grid-2" style="margin-top:12px;">
                ${['True', 'False'].map((tfLabel, ti) => {
                  const isRight = (q.correctIndices || [0]).includes(ti);
                  return `
                    <button type="button" class="btn-party ${isRight ? 'btn-party-mint' : 'btn-party-subtle'}" style="justify-content:space-between;" onclick="setManualCorrectOption(${qi}, ${ti})">
                      <span>${tfLabel}</span>
                      <span>${isRight ? '✅ CORRECT' : 'Set Correct'}</span>
                    </button>`;
                }).join('')}
              </div>
            ` : `
              <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(240px, 1fr)); gap:10px; margin-top:12px;">
                ${optLetters.map((letter, oi) => {
                  const isRight = (q.correctIndices || []).includes(oi);
                  return `
                    <div style="display:flex; align-items:center; gap:8px; padding:8px 10px; border-radius:16px; background:var(--surface-subtle); border:2px solid ${isRight ? 'var(--mint)' : 'var(--border-soft)'};">
                      <button type="button" title="Mark ${letter} as correct answer" class="btn-party ${isRight ? 'btn-party-mint' : 'btn-party-subtle'} btn-tier-sm" style="min-width:44px; padding:6px 10px;" onclick="setManualCorrectOption(${qi}, ${oi})">${isRight ? `✓ ${letter}` : letter}</button>
                      <input id="mqOpt_${qi}_${oi}" class="arcade-input" style="flex:1; padding:8px 10px;" value="${E.escapeAttr(q.options[oi] || '')}" placeholder="Option ${letter}${oi < 2 ? ' (required)' : ' (optional)'}">
                    </div>`;
                }).join('')}
              </div>
              <p style="font-size:0.78rem; color:var(--text-secondary); margin-top:8px;">Click any letter badge (${q.type === 'multi_mcq' ? 'one or more' : 'A–D'}) to mark it as the correct answer.</p>
            `}

            <div style="margin-top:12px;">
              <label class="field-label" for="mqExp_${qi}">Answer Explanation (Optional)</label>
              <input id="mqExp_${qi}" class="arcade-input" value="${E.escapeAttr(q.explanationMd || '')}" placeholder="Shown to players after they answer...">
            </div>
          </div>
        `).join('')}
      </div>

      <div class="game-card" style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
        <button type="button" class="btn-party btn-party-sky" onclick="addManualQuestion()">+ Add Another Question</button>
        <button type="button" class="btn-party btn-party-coral" onclick="commitManualQuizPage()">🚀 Publish Manual Quiz (${D.questions.length} Qs)</button>
      </div>
    `;
  }

  function showCreatingBufferPrompt(title = 'Creating Quiz & Generating PIN...', message = 'Saving your questions and generating a join PIN. Please wait.') {
    const ov = document.getElementById('appPromptOverlay');
    if (!ov) return;
    ov.innerHTML = `
      <div class="app-prompt-card" role="status" aria-live="polite" style="text-align:center;">
        <div class="qp-buffer-spinner" aria-hidden="true"></div>
        <h3 style="font-size:1.25rem; margin-bottom:6px;">${E.escapeHtml(title)}</h3>
        <p style="font-size:0.88rem; color:var(--text-secondary); line-height:1.45;">${E.escapeHtml(message)}</p>
      </div>`;
    ov.classList.add('active');
    ov.setAttribute('aria-hidden', 'false');
  }

  function hideCreatingBufferPrompt() {
    const ov = document.getElementById('appPromptOverlay');
    if (!ov) return;
    ov.classList.remove('active');
    ov.setAttribute('aria-hidden', 'true');
  }

  async function showQuizPublishedConfirmation(saved) {
    const durLabel = Number(saved.durationMinutes) === 0 ? 'Unlimited time' : `${saved.durationMinutes} min`;
    const storageNote = saved._localOnly
      ? ` (Saved locally only — friends on other devices cannot join yet${saved._saveError ? `: ${saved._saveError}` : ''})`
      : '';
    const ok = await root.showAppPrompt({
      kind: 'confirm',
      title: 'Quiz Published & PIN Generated!',
      message: `"${saved.title}" is ready with ${saved.questionCount} question(s) · ${durLabel}${storageNote}. Join PIN: ${saved.joinCode}`,
      confirmText: 'Copy PIN & Continue',
      cancelText: 'Done'
    });
    if (ok && navigator.clipboard) {
      navigator.clipboard.writeText(saved.joinCode).catch(() => {});
      root.showToast(`Copied PIN ${saved.joinCode}!`);
    }
  }

  async function commitManualQuizPage() {
    const D = syncManualDraftFromDom();
    const title = (D.title || '').trim();
    if (!title) return root.showAppPrompt({ title: 'Title Required', message: 'Give your quiz a fun title before publishing.' });

    const builtQuestions = [];
    for (let i = 0; i < D.questions.length; i++) {
      const raw = D.questions[i];
      const stem = (raw.stemMd || '').trim();
      if (!stem) {
        return root.showAppPrompt({ title: `Question ${i + 1} Empty`, message: `Type a prompt for Question ${i + 1} or remove that card.` });
      }
      if (raw.type === 'true_false') {
        const correctBool = (raw.correctIndices?.[0] ?? 0) === 0;
        builtQuestions.push({
          id: FB.genId('q'),
          type: 'true_false',
          stemMd: stem,
          options: [],
          answerKey: { type: 'true_false', correctBoolean: correctBool },
          explanationMd: (raw.explanationMd || '').trim(),
          subject: D.subject || 'General',
          topic: 'Manual',
          difficulty: ['easy', 'medium', 'hard'].includes(raw.difficulty) ? raw.difficulty : 'medium',
          marks: Math.max(1, Number(raw.marks) || 1),
          negativeMarks: D.negativeMarking ? 0.25 : 0
        });
      } else {
        const mappedOpts = [];
        const origToNew = {};
        for (let oi = 0; oi < 4; oi++) {
          const text = (raw.options[oi] || '').trim();
          if (text) {
            const optId = ['a', 'b', 'c', 'd'][oi];
            origToNew[oi] = optId;
            mappedOpts.push({ id: optId, textMd: text });
          }
        }
        if (mappedOpts.length < 2) {
          return root.showAppPrompt({ title: `Need More Choices (Q${i + 1})`, message: `Question ${i + 1} needs at least 2 filled answer options.` });
        }
        const validCorrectIds = (raw.correctIndices || [])
          .map(idx => origToNew[idx])
          .filter(Boolean);
        if (!validCorrectIds.length) {
          return root.showAppPrompt({ title: `Pick Correct Answer (Q${i + 1})`, message: `Click a filled option badge (A–D) to mark the right answer for Question ${i + 1}.` });
        }
        const qType = raw.type === 'multi_mcq' ? 'multi_mcq' : 'single_mcq';
        builtQuestions.push({
          id: FB.genId('q'),
          type: qType,
          stemMd: stem,
          options: mappedOpts,
          answerKey: qType === 'multi_mcq'
            ? { type: 'multi_mcq', correctOptionIds: validCorrectIds }
            : { type: 'single_mcq', correctOptionId: validCorrectIds[0] },
          explanationMd: (raw.explanationMd || '').trim(),
          subject: D.subject || 'General',
          topic: 'Manual',
          difficulty: ['easy', 'medium', 'hard'].includes(raw.difficulty) ? raw.difficulty : 'medium',
          marks: Math.max(1, Number(raw.marks) || 1),
          negativeMarks: D.negativeMarking ? 0.25 : 0
        });
      }
    }

    showCreatingBufferPrompt('Creating Quiz & Generating PIN...', `Publishing "${title}" with ${builtQuestions.length} question(s)...`);
    try {
      const uid = S.user && !S.user.isAnonymous ? S.user.uid : 'local_creator';
      const ownerName = S.profile.nickname || S.profile.displayName || 'Creator';
      const savedBank = await FB.saveBankAndQuestions({
        bank: { title: `${title} Bank`, subject: D.subject || 'General', description: 'Created manually in Quiz Studio', questionCount: builtQuestions.length },
        questions: builtQuestions,
        uid,
        ownerName
      });

      const bankId = (savedBank && savedBank.id) || FB.genId('bank');
      const normalizedBank = savedBank || { id: bankId, title: `${title} Bank`, subject: D.subject || 'General', questionCount: builtQuestions.length };
      const savedQuestions = builtQuestions.map(q => ({ ...q, bankId, ownerUid: uid }));
      const existingIdx = (S.workspace.banks || []).findIndex(b => b.id === bankId);
      if (existingIdx >= 0) S.workspace.banks[existingIdx] = normalizedBank;
      else S.workspace.banks.unshift(normalizedBank);
      S.workspace.questionsByBank[bankId] = savedQuestions;

      const savedQuiz = await FB.saveQuiz({
        title,
        subject: D.subject || 'General',
        mode: D.mode || 'live',
        status: 'published',
        durationMinutes: Number(D.durationMinutes) === 0 ? 0 : (Number(D.durationMinutes) || 15),
        questionDurationSec: Number(D.questionDurationSec) || 25,
        passingPercent: Number(D.passingPercent) || 50,
        shuffleQuestions: false,
        shuffleOptions: false,
        negativeMarking: Boolean(D.negativeMarking),
        lockNavigation: false,
        allowReview: Boolean(D.allowReview),
        showExplanations: Boolean(D.allowReview),
        showLeaderboard: Boolean(D.showLeaderboard),
        partialCreditMode: 'none',
        pools: []
      }, savedQuestions, uid, ownerName);

      S.workspace.quizzes.unshift(savedQuiz);
      S.manualQuizDraft = null;
      if (Sfx) Sfx.correct(2);
      hideCreatingBufferPrompt();
      navigateTo('quizzes', 'builder');
      await showQuizPublishedConfirmation(savedQuiz);
    } catch (err) {
      hideCreatingBufferPrompt();
      console.error('commitManualQuizPage error:', err);
      root.showAppPrompt({ title: 'Could Not Publish Quiz', message: err?.message || 'An error occurred while creating your quiz.' });
    }
  }

  function renderQuizzesBuilderList() {
    const wrap = document.getElementById('quizzesSubContainer');
    if (!wrap) return;
    const quizzes = S.workspace.quizzes || [];

    wrap.innerHTML = `
      <div class="game-card" style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px;">
        <div>
          <h2 style="font-size:1.45rem;">⚡ Quizzes &amp; Party Showdowns</h2>
          <p style="font-size:0.86rem; color:var(--text-secondary);">Type questions from scratch, pull from your Question Banks, or launch a live multiplayer room.</p>
        </div>
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <button type="button" class="btn-party btn-party-subtle btn-tier-sm" onclick="syncCreatorStudioNow()" title="Refresh quizzes and live hosts from cloud">↻ Sync</button>
          <button class="btn-party btn-party-coral" onclick="navigateTo('quizzes','manual')">✍️ Create Quiz Manually</button>
          <button class="btn-party btn-party-sky" onclick="openQuizBuilderModal()">+ Pull From Bank</button>
        </div>
      </div>
      <div class="cards-grid-2">
        ${quizzes.map(q => `
          <div class="quiz-deck-card">
            <div>
              <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:8px;">
                <span class="game-pill ${q.mode==='live'?'pill-live':q.mode==='exam'?'pill-exam':'pill-practice'}">${q.mode.toUpperCase()}</span>
                <span class="game-pill pill-neutral">PIN: ${E.escapeHtml(q.joinCode)}</span>
              </div>
              <h3 style="font-size:1.15rem; margin-bottom:4px;">${E.escapeHtml(q.title)}</h3>
              <p style="font-size:0.84rem; color:var(--text-sub);">${q.questionCount} Qs · ${q.totalMarks} marks · ${Number(q.durationMinutes) === 0 ? 'Unlimited' : `${q.durationMinutes} min`} · Neg: ${q.negativeMarking?'Yes':'No'}</p>
            </div>
            <div style="display:flex; gap:6px; flex-wrap:wrap; padding-top:10px; border-top:1px solid var(--border-color);">
              <button class="btn-arcade btn-arcade-emerald btn-sm-arcade" onclick="startLocalOrRemoteQuiz('${E.escapeAttr(q.id)}','practice')">▶ Practice</button>
              <button class="btn-arcade btn-arcade-indigo btn-sm-arcade" onclick="startLocalOrRemoteQuiz('${E.escapeAttr(q.id)}','exam')">📝 Exam</button>
              <button class="btn-arcade btn-arcade-gold btn-sm-arcade" onclick="launchHostLiveRoom('${E.escapeAttr(q.id)}')">${S.liveHosts && S.liveHosts[String(q.joinCode || '').toUpperCase()] ? '📡 Open Lobby' : '📡 Host Live'}</button>
              <button class="btn-arcade btn-arcade-surface btn-sm-arcade" onclick="S.selectedAnalyticsQuizId='${E.escapeAttr(q.id)}'; navigateTo('quizzes','analytics')">📊 Stats</button>
              <button class="btn-arcade btn-arcade-crimson btn-sm-arcade" onclick="handleDeleteQuiz('${E.escapeAttr(q.id)}','${E.escapeAttr(q.joinCode)}')">🗑</button>
            </div>
          </div>
        `).join('')}
      </div>`;
  }

  async function openQuizBuilderModal() {
    const banks = S.workspace.banks || [];
    if (!banks.length) {
      const go = await root.showAppPrompt({
        kind: 'confirm',
        title: 'Create or Import a Question Bank First',
        message: 'Add at least one Question Bank (manually or by importing a PDF/DOCX/CSV) before building a quiz.',
        confirmText: 'Go to Banks / Import',
        cancelText: 'Cancel'
      });
      if (go) navigateTo('banks', 'import');
      return;
    }

    // Ensure bank questions loaded — always retry if cached empty while header reports questionCount > 0
    for (const b of banks) {
      const cached = S.workspace.questionsByBank[b.id];
      const expected = Number(b.questionCount) || 0;
      if (!Array.isArray(cached) || (cached.length === 0 && expected > 0)) {
        try {
          const loaded = await FB.loadBankQuestions(b.id, S.user?.uid);
          S.workspace.questionsByBank[b.id] = (Array.isArray(loaded) ? loaded : []).map(q => ({ ...q, bankId: q.bankId || b.id }));
        } catch (err) {
          console.warn('openQuizBuilderModal loadBankQuestions error:', b.id, err);
          if (!Array.isArray(cached)) S.workspace.questionsByBank[b.id] = [];
          root.showToast(`Could not load questions for "${b.title}" (${err?.message || 'network error'}).`);
        }
      }
    }

    const allQuestions = [];
    const firstBankId = banks[0]?.id || 'all';
    const diffCounts = { easy: 0, medium: 0, hard: 0 };
    const bankCounts = {};
    const bankExpectedCounts = {};
    banks.forEach(b => {
      const qs = (S.workspace.questionsByBank[b.id] || []).map(q => ({ ...q, bankId: q.bankId || b.id }));
      S.workspace.questionsByBank[b.id] = qs;
      bankCounts[b.id] = qs.length;
      bankExpectedCounts[b.id] = Number(b.questionCount) || 0;
      qs.forEach(q => {
        const d = ['easy', 'medium', 'hard'].includes(q.difficulty)
          ? q.difficulty
          : (E.classifyQuestionDifficulty ? E.classifyQuestionDifficulty(q).difficulty : 'medium');
        if (b.id === firstBankId) {
          diffCounts[d] = (diffCounts[d] || 0) + 1;
        }
        allQuestions.push({ ...q, bankId: q.bankId || b.id, _normDiff: d, _bankTitle: b.title });
      });
    });
    S._builderBankMeta = { bankCounts, bankExpectedCounts };
    const firstBankQuestions = allQuestions.filter(q => q.bankId === firstBankId);
    const firstExpected = bankExpectedCounts[firstBankId] || 0;
    const initEasy = 0;
    const initMed = 0;
    const initHard = 0;

    root.openCustomModal(`
      <h2 style="font-size:1.35rem; margin-bottom:10px;">⚡ Quiz &amp; Exam Builder</h2>
      <div style="max-height:72vh; overflow-y:auto; padding-right:4px;">
        <label class="field-label">Quiz Title</label>
        <input id="qbTitle" class="arcade-input" style="margin-bottom:10px;" placeholder="e.g. Midterm Physics Challenge">
        <div class="qp-grid-2" style="margin-bottom:10px;">
          <div>
            <label class="field-label">Mode</label>
            <select id="qbMode" class="arcade-select">
              <option value="live">Live Multiplayer Game</option>
              <option value="exam">Scheduled Exam</option>
              <option value="practice">Self-Paced Practice</option>
            </select>
          </div>
          <div>
            <label class="field-label">Subject</label>
            <input id="qbSubject" class="arcade-input" value="${E.escapeAttr(banks[0]?.subject || 'General')}">
          </div>
        </div>
        <div class="qp-grid-2" style="gap:8px; margin-bottom:10px;">
          <div>
            <label class="field-label" for="qbDur">Exam Mins (0 = Unlimited)</label>
            <div style="display:flex; gap:8px; align-items:center;">
              <input id="qbDur" type="number" class="arcade-input" value="15" min="0">
              <label style="display:inline-flex; align-items:center; gap:5px; font-size:0.82rem; white-space:nowrap; cursor:pointer;">
                <input type="checkbox" id="qbUnlimited" onchange="toggleUnlimitedDurationInput('qbUnlimited', 'qbDur')"> Unlimited
              </label>
            </div>
          </div>
          <div><label class="field-label" for="qbPass">Pass %</label><input id="qbPass" type="number" class="arcade-input" value="50" min="0" max="100"></div>
        </div>
        <div class="qp-grid-2" style="gap:8px; margin-bottom:10px;">
          <div><label class="field-label">Start Window (Optional)</label><input id="qbStartAt" type="datetime-local" class="arcade-input"></div>
          <div><label class="field-label">End Window (Optional)</label><input id="qbEndAt" type="datetime-local" class="arcade-input"></div>
        </div>
        <div style="display:flex; flex-wrap:wrap; gap:10px; font-size:0.84rem; margin-bottom:12px;">
          <label><input type="checkbox" id="qbShuffleQ"> Shuffle Questions</label>
          <label><input type="checkbox" id="qbShuffleOpt"> Shuffle Options</label>
          <label><input type="checkbox" id="qbNegMark"> Negative Marking</label>
          <label><input type="checkbox" id="qbLockNav"> Lock Navigation</label>
          <label><input type="checkbox" id="qbAllowRev" checked> Allow Review &amp; Explanations</label>
          <label><input type="checkbox" id="qbShowLb" checked> Show Leaderboard</label>
        </div>

        <div class="qp-grid-2" style="margin-bottom:12px;">
          <div>
            <label class="field-label">Multi-Select Partial Credit</label>
            <select id="qbPartial" class="arcade-select">
              <option value="none">None (Exact match)</option>
              <option value="proportional_no_penalty">Proportional (No Penalty)</option>
              <option value="proportional_with_penalty">Proportional (With Penalty)</option>
            </select>
          </div>
          <div>
            <label class="field-label">Pool Random Draw Count (0 = All selected)</label>
            <input id="qbPoolCount" type="number" min="0" class="arcade-input" value="0">
          </div>
        </div>

        <div style="margin-bottom:12px;">
          <label class="field-label" for="qbBankSelect">1. Select Question Bank First</label>
          <select id="qbBankSelect" class="arcade-select" onchange="onBuilderBankChange()">
            ${banks.map((b, i) => {
              const loaded = bankCounts[b.id] || 0;
              const exp = bankExpectedCounts[b.id] || 0;
              const countLabel = (loaded === 0 && exp > 0) ? `0 / ${exp} Qs — reload needed` : `${loaded} Qs`;
              return `<option value="${E.escapeAttr(b.id)}" ${i === 0 ? 'selected' : ''}>${E.escapeHtml(b.title)} (${countLabel})</option>`;
            }).join('')}
            <option value="all">All Question Banks (${allQuestions.length} Qs)</option>
          </select>
        </div>

        <div style="padding:12px; border-radius:var(--radius-input); background:var(--surface-subtle); border:1px solid var(--border-soft); margin-bottom:12px;">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:6px; margin-bottom:8px;">
            <strong style="font-size:0.88rem;">⚡ Auto-Select by Difficulty</strong>
            <span id="qbBankDiffInfo" style="font-size:0.76rem; color:var(--text-secondary);">Available in bank: ${diffCounts.easy} Easy · ${diffCounts.medium} Med · ${diffCounts.hard} Hard</span>
          </div>
          <div class="qp-auto-select-grid">
            <div>
              <label class="field-label" for="qbAutoEasy">Easy</label>
              <input id="qbAutoEasy" type="number" min="0" max="${diffCounts.easy}" class="arcade-input" value="${initEasy}">
            </div>
            <div>
              <label class="field-label" for="qbAutoMed">Medium</label>
              <input id="qbAutoMed" type="number" min="0" max="${diffCounts.medium}" class="arcade-input" value="${initMed}">
            </div>
            <div>
              <label class="field-label" for="qbAutoHard">Hard</label>
              <input id="qbAutoHard" type="number" min="0" max="${diffCounts.hard}" class="arcade-input" value="${initHard}">
            </div>
            <button type="button" class="btn-party btn-party-gold btn-tier-sm" onclick="autoSelectQuestionsByDifficulty()">⚡ Auto-Select</button>
          </div>
          <div id="qbAutoStatus" style="font-size:0.78rem; color:var(--text-secondary); margin-top:6px;">Showing questions from the selected bank. Set counts and click Auto-Select, or tick questions below.</div>
        </div>

        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:8px;">
          <label class="field-label" id="qbQuestionsHeading" style="margin:0;">2. Select Questions (${firstBankQuestions.length} in bank)</label>
          <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
            <button type="button" id="qbSelectAllBtn" class="btn-tier-3" style="min-height:36px; padding:4px 12px; font-size:0.8rem;" onclick="selectAllBuilderQuestions(true)">Select All (${firstBankQuestions.length})</button>
            <button type="button" class="btn-tier-3" style="min-height:36px; padding:4px 12px; font-size:0.8rem;" onclick="selectAllBuilderQuestions(false)">Clear</button>
            <span id="qbSelectedCount" class="game-pill pill-exam">0 selected</span>
          </div>
        </div>
        <div id="qbQuestionsListWrap" style="display:flex; flex-direction:column; gap:6px; max-height:200px; overflow-y:auto; padding:8px; border-radius:12px; background:var(--bg-inset); border:1px solid var(--border-color); margin-bottom:14px;">
          <div id="qbEmptyBankNotice" style="display:${firstBankQuestions.length === 0 ? 'flex' : 'none'}; flex-direction:column; gap:8px; align-items:flex-start; padding:10px 12px; border-radius:10px; background:var(--surface-subtle); border:1px solid ${firstExpected > 0 ? 'var(--marigold)' : 'var(--border-soft)'}; font-size:0.84rem; color:var(--text-secondary);">
            ${firstExpected > 0
              ? `<span><strong>⚠ ${firstExpected} Qs listed in bank header, but 0 question records loaded.</strong> A previous save may have been interrupted before writing the questions.</span>
                 <div style="display:flex; gap:8px; flex-wrap:wrap;">
                   <button type="button" class="btn-party btn-party-gold btn-tier-sm" onclick="reloadQuizBuilderBank()">↻ Reload Bank</button>
                   <button type="button" class="btn-tier-3" onclick="forceCloseModal(); navigateTo('banks','browse');">Open Question Banks</button>
                 </div>`
              : `<span>No questions found in this bank yet. Import or add questions first.</span>`}
          </div>
          ${allQuestions.map(q => {
            const isInFirst = q.bankId === firstBankId;
            return `
            <label class="qb-q-row" data-bank="${E.escapeAttr(q.bankId)}" style="display:${isInFirst ? 'flex' : 'none'}; gap:8px; align-items:flex-start; font-size:0.84rem; cursor:pointer;">
              <input type="checkbox" class="qb-q-chk" value="${E.escapeAttr(q.id)}" data-bank="${E.escapeAttr(q.bankId)}" data-diff="${E.escapeAttr(q._normDiff)}" onchange="updateQbSelectedCount()">
              <span>
                <span class="game-pill ${q._normDiff === 'easy' ? 'pill-practice' : q._normDiff === 'hard' ? 'pill-live' : 'pill-warn'}" style="font-size:0.65rem; padding:2px 6px; margin-right:4px;">${q._normDiff.toUpperCase()}</span>
                <strong>[${E.escapeHtml(q._bankTitle)}]</strong> ${E.escapeHtml(q.stemMd.slice(0, 90))}
              </span>
            </label>`;
          }).join('')}
        </div>

        <button id="qbPublishBtn" type="button" class="btn-party btn-party-coral" style="width:100%;" onclick="commitSaveQuizFromModal()">🚀 Publish Quiz &amp; Generate PIN</button>
      </div>
    `);
  }

  function toggleUnlimitedDurationInput(chkId, inputId) {
    const chk = document.getElementById(chkId);
    const inp = document.getElementById(inputId);
    if (!chk || !inp) return;
    if (chk.checked) {
      inp.dataset.prevDur = inp.value && Number(inp.value) > 0 ? inp.value : '15';
      inp.value = '0';
      inp.disabled = true;
    } else {
      inp.disabled = false;
      inp.value = inp.dataset.prevDur || '15';
    }
  }

  function getBuilderActiveBankChks() {
    const bankId = document.getElementById('qbBankSelect')?.value || 'all';
    const chks = Array.from(document.querySelectorAll('.qb-q-chk'));
    return bankId === 'all' ? chks : chks.filter(c => c.dataset.bank === bankId);
  }

  function onBuilderBankChange() {
    const bankId = document.getElementById('qbBankSelect')?.value || 'all';
    const rows = Array.from(document.querySelectorAll('.qb-q-row'));
    const counts = { easy: 0, medium: 0, hard: 0 };
    let visibleCount = 0;

    rows.forEach(row => {
      const show = bankId === 'all' || row.dataset.bank === bankId;
      row.style.display = show ? 'flex' : 'none';
      if (show) {
        visibleCount++;
        const chk = row.querySelector('.qb-q-chk');
        const d = chk?.dataset?.diff || 'medium';
        counts[d] = (counts[d] || 0) + 1;
      }
    });

    const headingEl = document.getElementById('qbQuestionsHeading');
    if (headingEl) {
      headingEl.textContent = bankId === 'all'
        ? `2. Select Questions (${visibleCount} across all banks)`
        : `2. Select Questions (${visibleCount} in bank)`;
    }
    const selectAllBtn = document.getElementById('qbSelectAllBtn');
    if (selectAllBtn) selectAllBtn.textContent = `Select All (${visibleCount})`;

    const diffInfo = document.getElementById('qbBankDiffInfo');
    if (diffInfo) diffInfo.textContent = `Available in bank: ${counts.easy} Easy · ${counts.medium} Med · ${counts.hard} Hard`;

    const easyEl = document.getElementById('qbAutoEasy');
    const medEl = document.getElementById('qbAutoMed');
    const hardEl = document.getElementById('qbAutoHard');
    if (easyEl) { easyEl.max = counts.easy; easyEl.value = Math.min(Number(easyEl.value) || 0, counts.easy); }
    if (medEl) { medEl.max = counts.medium; medEl.value = Math.min(Number(medEl.value) || 0, counts.medium); }
    if (hardEl) { hardEl.max = counts.hard; hardEl.value = Math.min(Number(hardEl.value) || 0, counts.hard); }

    const subjEl = document.getElementById('qbSubject');
    if (subjEl && bankId !== 'all') {
      const b = (S.workspace.banks || []).find(x => x.id === bankId);
      if (b && b.subject) subjEl.value = b.subject;
    }

    const statusEl = document.getElementById('qbAutoStatus');
    if (statusEl) {
      statusEl.textContent = bankId === 'all'
        ? 'Showing questions from all question banks.'
        : 'Showing questions from the selected bank. Previously ticked questions from other banks stay selected.';
    }

    const emptyNotice = document.getElementById('qbEmptyBankNotice');
    if (emptyNotice) {
      const exp = bankId === 'all'
        ? Object.values(S._builderBankMeta?.bankExpectedCounts || {}).reduce((sum, n) => sum + (Number(n) || 0), 0)
        : (S._builderBankMeta?.bankExpectedCounts?.[bankId] || 0);
      if (visibleCount === 0) {
        emptyNotice.style.display = 'flex';
        emptyNotice.style.borderColor = exp > 0 ? 'var(--marigold)' : 'var(--border-soft)';
        emptyNotice.innerHTML = exp > 0
          ? `<span><strong>⚠ ${exp} Qs listed in bank header, but 0 question records loaded.</strong> A previous save may have been interrupted before writing the questions.</span>
             <div style="display:flex; gap:8px; flex-wrap:wrap;">
               <button type="button" class="btn-party btn-party-gold btn-tier-sm" onclick="reloadQuizBuilderBank()">↻ Reload Bank</button>
               <button type="button" class="btn-tier-3" onclick="forceCloseModal(); navigateTo('banks','browse');">Open Question Banks</button>
             </div>`
          : `<span>No questions found in this bank yet. Import or add questions first.</span>`;
      } else {
        emptyNotice.style.display = 'none';
      }
    }
    updateQbSelectedCount();
  }

  async function reloadQuizBuilderBank() {
    const bankId = document.getElementById('qbBankSelect')?.value;
    if (!bankId || bankId === 'all') return openQuizBuilderModal();
    try {
      root.showToast('Reloading questions from cloud...');
      const loaded = await FB.loadBankQuestions(bankId, S.user?.uid);
      S.workspace.questionsByBank[bankId] = (Array.isArray(loaded) ? loaded : []).map(q => ({ ...q, bankId: q.bankId || bankId }));
      const count = S.workspace.questionsByBank[bankId].length;
      root.showToast(count > 0 ? `Loaded ${count} question(s)!` : 'Still 0 questions stored in this bank — re-import this file in Question Banks.');
      await openQuizBuilderModal();
    } catch (err) {
      console.warn('reloadQuizBuilderBank error:', err);
      root.showToast(`Reload failed: ${err?.message || 'check connection'}`);
    }
  }

  function selectAllBuilderQuestions(checked) {
    const chks = getBuilderActiveBankChks();
    if (!chks.length) return;
    chks.forEach(chk => { chk.checked = Boolean(checked); });
    updateQbSelectedCount();
    const statusEl = document.getElementById('qbAutoStatus');
    if (statusEl) {
      statusEl.textContent = checked
        ? `Selected all ${chks.length} questions from the current bank.`
        : 'Cleared questions in the current bank.';
    }
    if (Sfx) Sfx.click();
  }

  function updateQbSelectedCount() {
    const bankId = document.getElementById('qbBankSelect')?.value || 'all';
    const allChecked = Array.from(document.querySelectorAll('.qb-q-chk:checked'));
    const activeChecked = bankId === 'all'
      ? allChecked.length
      : allChecked.filter(c => c.dataset.bank === bankId).length;
    const badge = document.getElementById('qbSelectedCount');
    if (badge) {
      badge.textContent = (bankId !== 'all' && allChecked.length > activeChecked)
        ? `${activeChecked} in bank (${allChecked.length} total)`
        : `${allChecked.length} selected`;
    }
  }

  function autoSelectQuestionsByDifficulty() {
    const easyCount = Math.max(0, parseInt(document.getElementById('qbAutoEasy')?.value, 10) || 0);
    const mediumCount = Math.max(0, parseInt(document.getElementById('qbAutoMed')?.value, 10) || 0);
    const hardCount = Math.max(0, parseInt(document.getElementById('qbAutoHard')?.value, 10) || 0);
    const chks = getBuilderActiveBankChks();
    if (!chks.length) return;

    const candidates = chks.map(chk => {
      const bankId = chk.dataset.bank;
      const q = (S.workspace.questionsByBank[bankId] || []).find(x => x.id === chk.value);
      const diff = ['easy', 'medium', 'hard'].includes(chk.dataset.diff) ? chk.dataset.diff : (q?.difficulty || 'medium');
      return q ? { ...q, difficulty: diff, _chkId: chk.value } : { id: chk.value, difficulty: diff, stemMd: '', type: 'single_mcq', _chkId: chk.value };
    });

    const res = E.fetchQuestionsByRequirementsLocal({
      candidates,
      easyCount,
      mediumCount,
      hardCount
    });
    const pickedIds = new Set(res.selected.map(q => q.id));
    chks.forEach(chk => {
      chk.checked = pickedIds.has(chk.value);
    });
    updateQbSelectedCount();

    const breakdown = { easy: 0, medium: 0, hard: 0 };
    res.selected.forEach(q => {
      const d = ['easy', 'medium', 'hard'].includes(q.difficulty) ? q.difficulty : 'medium';
      breakdown[d]++;
    });
    const statusEl = document.getElementById('qbAutoStatus');
    if (statusEl) {
      statusEl.textContent = `Auto-selected ${res.selected.length} questions (${breakdown.easy} Easy · ${breakdown.medium} Med · ${breakdown.hard} Hard).${res.gapReport ? ` Notice: ${res.gapReport}` : ''}`;
    }
    if (Sfx) Sfx.click();
  }

  async function commitSaveQuizFromModal() {
    const title = document.getElementById('qbTitle').value.trim();
    if (!title) return root.showAppPrompt({ title: 'Title Required', message: 'Enter a quiz title.' });

    const picked = [];
    document.querySelectorAll('.qb-q-chk:checked').forEach(chk => {
      const bankId = chk.dataset.bank;
      const q = (S.workspace.questionsByBank[bankId] || []).find(x => x.id === chk.value);
      if (q) picked.push({ ...q });
    });
    if (!picked.length) return root.showAppPrompt({ title: 'No Questions', message: 'Select at least 1 question.' });

    const poolDraw = parseInt(document.getElementById('qbPoolCount').value, 10) || 0;
    const pools = poolDraw > 0 && poolDraw < picked.length ? [{ group: 'main_pool', count: poolDraw }] : [];
    const prepared = pools.length ? picked.map(q => ({ ...q, poolGroup: 'main_pool' })) : picked;

    const uid = S.user && !S.user.isAnonymous ? S.user.uid : 'local_creator';
    const quizInput = {
      title,
      subject: document.getElementById('qbSubject').value.trim() || 'General',
      mode: document.getElementById('qbMode').value,
      status: 'published',
      durationMinutes: (document.getElementById('qbUnlimited')?.checked || Number(document.getElementById('qbDur').value) === 0)
        ? 0
        : (Number(document.getElementById('qbDur').value) || 15),
      questionDurationSec: 25,
      passingPercent: Number(document.getElementById('qbPass').value) || 50,
      startAt: document.getElementById('qbStartAt').value || null,
      endAt: document.getElementById('qbEndAt').value || null,
      shuffleQuestions: document.getElementById('qbShuffleQ').checked,
      shuffleOptions: document.getElementById('qbShuffleOpt').checked,
      negativeMarking: document.getElementById('qbNegMark').checked,
      lockNavigation: document.getElementById('qbLockNav').checked,
      allowReview: document.getElementById('qbAllowRev').checked,
      showExplanations: document.getElementById('qbAllowRev').checked,
      showLeaderboard: document.getElementById('qbShowLb').checked,
      partialCreditMode: document.getElementById('qbPartial').value,
      pools
    };

    const pubBtn = document.getElementById('qbPublishBtn');
    if (pubBtn) pubBtn.disabled = true;
    showCreatingBufferPrompt('Creating Quiz & Generating PIN...', `Publishing "${title}" with ${prepared.length} question(s)...`);

    try {
      const saved = await FB.saveQuiz(quizInput, prepared, uid, S.profile.displayName);
      S.workspace.quizzes.unshift(saved);
      if (Sfx) Sfx.correct(2);
      hideCreatingBufferPrompt();
      root.forceCloseModal();
      navigateTo('quizzes', 'builder');
      await showQuizPublishedConfirmation(saved);
    } catch (err) {
      hideCreatingBufferPrompt();
      if (pubBtn) pubBtn.disabled = false;
      console.error('commitSaveQuizFromModal error:', err);
      root.showAppPrompt({ title: 'Could Not Publish Quiz', message: err?.message || 'An error occurred while creating your quiz.' });
    }
  }

  async function handleDeleteQuiz(quizId, joinCode) {
    const ok = await root.showAppPrompt({ kind: 'confirm', danger: true, title: 'Delete Quiz?', message: 'This removes the quiz and invalidates its join PIN.', confirmText: 'Delete' });
    if (!ok) return;
    await FB.deleteQuiz(quizId, joinCode, S.user?.uid);
    S.workspace.quizzes = S.workspace.quizzes.filter(q => q.id !== quizId);
    renderQuizzesBuilderList();
    root.showToast('Quiz deleted.');
  }

  function copyShareLink(code) {
    const url = `${window.location.origin}${window.location.pathname}?join=${encodeURIComponent(code)}`;
    if (navigator.clipboard) navigator.clipboard.writeText(url).catch(() => {});
    root.showToast(`Copied invite link for PIN ${code}!`);
  }

  // ========================================================================
  // 2. Join / Resume Screen
  // ========================================================================
  function renderJoinAndResumeView() {
    const wrap = document.getElementById('quizzesSubContainer');
    if (!wrap) return;
    let recovery = null;
    let pausedLive = null;
    try { recovery = JSON.parse(localStorage.getItem(root.CRASH_RECOVERY_KEY) || 'null'); } catch {}
    try { pausedLive = JSON.parse(localStorage.getItem(root.PAUSED_LIVE_KEY || 'quizpilot_paused_live_v1') || 'null'); } catch {}

    wrap.innerHTML = `
      <div class="game-card">
        <h2 style="font-size:1.35rem; margin-bottom:6px;">🎫 Join Any Quiz or Squad Lobby</h2>
        <p style="font-size:0.88rem; color:var(--text-sub); margin-bottom:14px;">Enter the Room PIN shared by your host (e.g. <strong>QP-4821</strong>) to join the pre-quiz Squad Ready Room.</p>
        <div style="display:flex; gap:10px; flex-wrap:wrap;">
          <input id="joinTabPin" class="pin-input-arcade" style="flex:1 1 200px;" placeholder="ENTER PIN">
          <input id="joinTabName" class="arcade-input" style="flex:1 1 200px;" minlength="5" maxlength="50" value="${E.escapeAttr(resolveConfiguredNickname())}" placeholder="Enter your nickname (min 5 chars)">
          <button class="btn-arcade btn-arcade-gold" onclick="joinQuizByPin(document.getElementById('joinTabPin').value, document.getElementById('joinTabName').value)">🚀 Enter Room</button>
        </div>
      </div>
      ${pausedLive ? `
        <div class="game-card" style="border-color:var(--mint);">
          <h3 style="font-size:1.1rem;">⏸ Paused Live Quiz Ready to Continue</h3>
          <p style="font-size:0.86rem; color:var(--text-sub); margin:6px 0 12px;">Resume <strong>${E.escapeHtml(pausedLive.quizTitle || pausedLive.code)}</strong> from Q${(pausedLive.viewIndex || 0) + 1} (${Object.keys(pausedLive.answersByIdx || {}).length} answered · 🔥 ${pausedLive.liveStreak || 0}).</p>
          <div style="display:flex; gap:8px; flex-wrap:wrap;">
            <button class="btn-arcade btn-arcade-emerald btn-sm-arcade" onclick="resumePausedLiveQuiz()">Continue Live Quiz</button>
            <button class="btn-arcade btn-arcade-surface btn-sm-arcade" onclick="localStorage.removeItem('${root.PAUSED_LIVE_KEY || 'quizpilot_paused_live_v1'}'); renderJoinAndResumeView();">Discard</button>
          </div>
        </div>` : ''}
      ${recovery ? `
        <div class="game-card" style="border-color:var(--gold);">
          <h3 style="font-size:1.1rem;">⏱ Unfinished Examination Detected</h3>
          <p style="font-size:0.86rem; color:var(--text-sub); margin:6px 0 12px;">You have autosaved answers for <strong>${E.escapeHtml(recovery.quizTitle)}</strong>.</p>
          <div style="display:flex; gap:8px; flex-wrap:wrap;">
            <button class="btn-arcade btn-arcade-emerald btn-sm-arcade" onclick="resumeSavedExam()">Resume Attempt</button>
            <button class="btn-arcade btn-arcade-surface btn-sm-arcade" onclick="localStorage.removeItem('${root.CRASH_RECOVERY_KEY}'); renderJoinAndResumeView();">Discard</button>
          </div>
        </div>` : ''}
    `;
  }

  // ========================================================================
  // 3. Live Quiz Host Console (Firestore Realtime `liveSessions/{code}`)
  // ========================================================================
  const HOST_ROOMS_STORAGE_KEY = 'quizpilot_active_host_rooms_v1';
  const LIVE_PARTICIPANT_STORAGE_KEY = 'quizpilot_active_live_pin_v1';

  function persistHostedRoomsLocal() {
    try {
      const rooms = Object.values(S.liveHosts || {})
        .filter(r => r && r.session && r.session.status !== 'ended')
        .map(r => ({
          code: r.code,
          quiz: r.quiz,
          fullQuestions: r.fullQuestions,
          session: r.session,
          bots: r.bots || []
        }));
      if (!rooms.length) {
        localStorage.removeItem(HOST_ROOMS_STORAGE_KEY);
        return;
      }
      localStorage.setItem(HOST_ROOMS_STORAGE_KEY, JSON.stringify({
        activeHostCode: S.activeHostCode || rooms[0].code,
        rooms
      }));
    } catch {}
  }

  async function restoreHostedRoomsOnBoot() {
    if (!S.liveHosts) S.liveHosts = {};
    let savedLocal = null;
    try {
      savedLocal = JSON.parse(localStorage.getItem(HOST_ROOMS_STORAGE_KEY) || 'null');
    } catch {}

    if (savedLocal && Array.isArray(savedLocal.rooms)) {
      savedLocal.rooms.forEach(r => {
        if (!r || !r.code || !r.session || r.session.status === 'ended') return;
        S.liveHosts[r.code] = {
          code: r.code,
          quiz: r.quiz,
          fullQuestions: r.fullQuestions || [],
          session: r.session,
          participants: {},
          bots: r.bots || [],
          gradedSet: new Set()
        };
        if (!r.session._localOnly) attachLiveHostListeners(r.code);
      });
      if (savedLocal.activeHostCode && S.liveHosts[savedLocal.activeHostCode]) {
        syncActiveHostAlias(savedLocal.activeHostCode);
      }
    }

    const uid = S.user && !S.user.isAnonymous ? S.user.uid : null;
    if (uid && FB.loadActiveHostedSessions) {
      let remoteSessions = [];
      try {
        remoteSessions = await FB.loadActiveHostedSessions(uid, { throwOnError: true });
      } catch (err) {
        console.warn('restoreHostedRoomsOnBoot cloud error:', err);
        const msg = err?.code === 'permission-denied'
          ? 'Live room sync was blocked by Firestore rules. Deploy updated rules and retry.'
          : (err?.message || 'Unable to sync live hosted rooms.');
        root.showToast(msg);
      }
      for (const s of remoteSessions) {
        if (!s || !s.code) continue;
        if (S.liveHosts[s.code]) {
          S.liveHosts[s.code].session = s;
        } else {
          let loaded = await FB.loadQuizWithKeysForCreator(s.quizId).catch(() => null);
          if (!loaded) {
            const localQz = (S.workspace.quizzes || []).find(q => q.id === s.quizId);
            if (localQz) loaded = { quiz: localQz, fullQuestions: localQz._localKeys || localQz.questions || [] };
          }
          if (loaded) {
            S.liveHosts[s.code] = {
              code: s.code,
              quiz: loaded.quiz,
              fullQuestions: loaded.fullQuestions,
              session: s,
              participants: {},
              bots: [],
              hostPlayerStats: [],
              gradedSet: new Set()
            };
          }
        }
        attachLiveHostListeners(s.code);
      }
    }

    const codes = Object.keys(S.liveHosts);
    if (codes.length) {
      if (!S.activeHostCode || !S.liveHosts[S.activeHostCode]) {
        syncActiveHostAlias(codes[0]);
      } else {
        syncActiveHostAlias(S.activeHostCode);
      }
      persistHostedRoomsLocal();
      if (S.activeTab === 'quizzes' && S.quizzesSubTab === 'live') {
        renderLiveHostConsole();
      }
      try {
        const lastView = JSON.parse(localStorage.getItem('quizpilot_last_view_v1') || 'null');
        if (lastView && lastView.tab === 'quizzes' && lastView.quizzesSubTab === 'live' && S.appRoleMode === 'creator' && S.quizzesSubTab !== 'live') {
          navigateTo('quizzes', 'live');
        }
      } catch {}
    } else if (!S.runner) {
      // Participant auto-rejoin if their page refreshed while inside an active live lobby/quiz
      try {
        const pSaved = JSON.parse(localStorage.getItem(LIVE_PARTICIPANT_STORAGE_KEY) || 'null');
        if (pSaved && pSaved.code) {
          const found = await FB.lookupQuizByPin(pSaved.code);
          if (found && found.liveSession && found.liveSession.status !== 'ended') {
            startLiveParticipantRunner(found.quiz, found.liveSession, pSaved.code, pSaved.playerName || 'Player');
          } else if (!found || found.liveSession?.status === 'ended') {
            localStorage.removeItem(LIVE_PARTICIPANT_STORAGE_KEY);
          }
        }
      } catch {}
    }
  }

  function syncActiveHostAlias(code) {
    if (!S.liveHosts) S.liveHosts = {};
    S.activeHostCode = code || null;
    S.liveHost = code ? (S.liveHosts[code] || null) : null;
  }

  function switchActiveHostRoom(code) {
    if (!S.liveHosts || !S.liveHosts[code]) return;
    syncActiveHostAlias(code);
    persistHostedRoomsLocal();
    renderLiveHostConsole();
    if (Sfx) Sfx.click();
  }

  function closeHostedRoom(code) {
    const targetCode = code || S.activeHostCode;
    if (!targetCode) return;
    // Only explicit admin termination ends the live session in Firestore
    if (FB.db) {
      FB.updateLiveSessionHost(targetCode, { status: 'ended' }).catch(() => {});
    }
    cleanupHostListeners(targetCode);
    if (S.liveHosts) delete S.liveHosts[targetCode];
    const remaining = Object.keys(S.liveHosts || {});
    syncActiveHostAlias(remaining[0] || null);
    persistHostedRoomsLocal();
    renderLiveHostConsole();
    root.showToast(`Terminated hosted room ${targetCode}.`);
  }

  function cleanupHostListeners(code = null) {
    if (code) {
      const entry = liveHostListeners[code];
      if (entry) {
        if (entry.roomUnsub) entry.roomUnsub();
        if (entry.playersUnsub) entry.playersUnsub();
        delete liveHostListeners[code];
      }
      return;
    }
    Object.keys(liveHostListeners).forEach(k => cleanupHostListeners(k));
    clearInterval(hostTimerHandle);
  }

  function attachLiveHostListeners(code) {
    cleanupHostListeners(code);
    const hostUid = S.user?.uid || FB.auth?.currentUser?.uid || 'local_host';
    if (FB.db && hostUid !== 'local_host') {
      const roomUnsub = FB.db.collection('liveSessions').doc(code).onSnapshot(snap => {
        const room = S.liveHosts?.[code];
        if (snap.exists && room) {
          room.session = snap.data();
          if (S.activeHostCode === code) syncActiveHostAlias(code);
          renderLiveHostConsole();
        }
      });
      const playersUnsub = FB.db.collection('liveSessions').doc(code).collection('participants').onSnapshot(snap => {
        const room = S.liveHosts?.[code];
        if (!room) return;
        const map = {};
        snap.docs.forEach(d => { map[d.id] = d.data(); });
        room.participants = map;
        hostRecomputeScoresAndLeaderboard(code);
        renderLiveHostConsole();
      });
      liveHostListeners[code] = { roomUnsub, playersUnsub };
    }
  }

  function openLiveHostFullscreenOverlay() {
    S.liveHostFullscreen = true;
    document.body.classList.add('scroll-locked');
    const ov = document.getElementById('runnerOverlay');
    if (ov) ov.style.display = 'flex';
    enterTestFullscreen();
    renderLiveHostConsole();
  }

  function closeLiveHostFullscreen() {
    S.liveHostFullscreen = false;
    const ov = document.getElementById('runnerOverlay');
    if (ov) {
      ov.style.display = 'none';
      ov.innerHTML = '';
    }
    document.body.classList.remove('scroll-locked');
    exitTestFullscreen();
    renderLiveHostConsole();
  }

  async function bootHostedSquadLobbyTab(code, quizId) {
    const upperCode = code ? String(code).toUpperCase() : '';
    if (upperCode && S.liveHosts?.[upperCode]) {
      syncActiveHostAlias(upperCode);
      navigateTo('quizzes', 'live');
      return;
    }
    const targetQuiz = quizId
      ? await FB.loadQuizWithKeysForCreator(quizId)
      : null;
    let loaded = targetQuiz;
    if (!loaded && upperCode) {
      const qMatch = (S.workspace.quizzes || []).find(q => String(q.joinCode || '').toUpperCase() === upperCode);
      if (qMatch) loaded = await FB.loadQuizWithKeysForCreator(qMatch.id);
    }
    if (!loaded || !loaded.quiz?.questions?.length) {
      return root.showAppPrompt({ title: 'Hosted Room Unavailable', message: `Could not load quiz for room ${upperCode}. Make sure you are signed in as the creator.` });
    }

    const hostUid = S.user?.uid || FB.auth?.currentUser?.uid || 'local_host';
    const hostLv = root.getPlayerLevelInfo ? root.getPlayerLevelInfo(S.profile?.xp || 0).level : 1;
    const hostAv = S.profile?.avatarConfig || (Av ? Av.loadLocalAvatarConfig() : null);

    let session = null;
    if (FB.db && upperCode) {
      try {
        const snap = await FB.db.collection('liveSessions').doc(upperCode).get();
        if (snap.exists) session = snap.data();
      } catch {}
    }
    if (!session) {
      session = await FB.createOrResetLiveSession(loaded.quiz, hostUid, S.profile.nickname || S.profile.displayName, 'host', {
        hostAvatarConfig: hostAv,
        hostLevel: hostLv
      });
    }

    if (!S.liveHosts) S.liveHosts = {};
    S.liveHosts[session.code] = {
      code: session.code,
      quiz: loaded.quiz,
      fullQuestions: loaded.fullQuestions,
      session,
      participants: {},
      bots: [],
      gradedSet: new Set()
    };
    syncActiveHostAlias(session.code);
    attachLiveHostListeners(session.code);
    navigateTo('quizzes', 'live');
    root.showToast(`Host Squad Lobby ${session.code} ready!`);
  }

  async function launchHostLiveRoom(quizId) {
    try {
      let loaded = await FB.loadQuizWithKeysForCreator(quizId);
      if (!loaded) {
        const localQz = (S.workspace.quizzes || []).find(q => q.id === quizId);
        if (localQz) loaded = { quiz: localQz, fullQuestions: localQz._localKeys || localQz.questions || [] };
      }
      if (!loaded || !loaded.quiz?.questions?.length) {
        return root.showAppPrompt({ title: 'Cannot Host Empty Quiz', message: 'Add questions to this quiz before launching a Live Arena.' });
      }
      const existingCode = String(loaded.quiz.joinCode || '').toUpperCase();
      if (existingCode && S.liveHosts?.[existingCode]) {
        syncActiveHostAlias(existingCode);
        navigateTo('quizzes', 'live');
        root.showToast(`Switched to active Squad Lobby ${existingCode}!`);
        return;
      }

      if (!S.user) await FB.ensureAnonymousGuest('Host');
      const hostUid = S.user?.uid || FB.auth?.currentUser?.uid || 'local_host';
      const hostLv = root.getPlayerLevelInfo ? root.getPlayerLevelInfo(S.profile?.xp || 0).level : 1;
      const hostAv = S.profile?.avatarConfig || (Av ? Av.loadLocalAvatarConfig() : null);
      const session = await FB.createOrResetLiveSession(loaded.quiz, hostUid, S.profile.nickname || S.profile.displayName, 'host', {
        hostAvatarConfig: hostAv,
        hostLevel: hostLv
      });

      if (!S.liveHosts) S.liveHosts = {};
      S.liveHosts[session.code] = {
        code: session.code,
        quiz: loaded.quiz,
        fullQuestions: loaded.fullQuestions,
        session,
        participants: {},
        bots: [],
        gradedSet: new Set()
      };
      syncActiveHostAlias(session.code);
      if (!session._localOnly) attachLiveHostListeners(session.code);
      persistHostedRoomsLocal();

      // Open the Host Squad Lobby as a dedicated page within the app
      S.liveHostFullscreen = false;
      navigateTo('quizzes', 'live');
      if (session._localOnly) {
        root.showToast(`Lobby ${session.code} created locally only — cloud sync failed (${session._syncError || 'check network/rules'}).`);
      } else {
        root.showToast(`Squad Lobby ${session.code} launched! You can launch more quizzes anytime.`);
      }
    } catch (err) {
      console.error('launchHostLiveRoom error:', err);
      root.showAppPrompt({ title: 'Could Not Launch Lobby', message: err?.message || 'Unable to launch the Squad Lobby right now.' });
    }
  }

  function toPublicLeaderboardEntries(list) {
    return (Array.isArray(list) ? list : []).map(r => ({
      uid: r?.uid || '',
      name: r?.name || r?.displayName || 'Player',
      score: Number(r?.score) || 0,
      avatarConfig: r?.avatarConfig || null,
      level: Number(r?.level) || 1
    }));
  }

  function computeHostLivePlayerStats(room) {
    if (!room) return [];
    const qs = room.fullQuestions || [];
    const totalQ = qs.length || Number(room.session?.totalQuestions) || 0;
    const curIdx = Number(room.session?.currentQuestionIndex) || 0;
    const allPlayers = [
      ...Object.values(room.participants || {}).map(p => ({ ...p, isBot: false })),
      ...(room.bots || [])
    ];
    const stats = allPlayers.map(pl => {
      let score = 0;
      let streak = 0;
      let bestStreak = 0;
      let correctCount = 0;
      let attemptedCount = 0;
      let lastDelta = 0;
      let lastCorrect = null;

      qs.forEach((q, idx) => {
        const sub = pl.answers?.[idx];
        if (!sub) { streak = 0; return; }
        attemptedCount++;
        const g = E.gradeQuestion(q, sub.answer);
        if (g.isCorrect) {
          correctCount++;
          streak++;
          if (streak > bestStreak) bestStreak = streak;
          const speedBonus = Math.max(0, 500 - Math.round((sub.elapsedMs || 4000) / 30));
          const pts = 1000 + speedBonus + Math.min(streak - 1, 5) * 150;
          score += pts;
          if (idx === curIdx) { lastDelta = pts; lastCorrect = true; }
        } else {
          streak = 0;
          if (idx === curIdx) { lastDelta = 0; lastCorrect = false; }
        }
      });

      return {
        uid: pl.uid || '',
        name: pl.displayName || 'Player',
        score,
        streak,
        bestStreak,
        attemptedCount,
        correctCount,
        totalQuestions: totalQ,
        accuracyPct: Math.round((correctCount / Math.max(1, totalQ)) * 100),
        avatarConfig: pl.avatarConfig || (Av ? Av.generateBotAvatarConfig(pl.uid || pl.displayName) : null),
        level: Number(pl.level) || 1,
        lastQuestionCorrect: lastCorrect,
        lastPointsDelta: lastDelta,
        isBot: Boolean(pl.isBot)
      };
    });

    stats.sort((a, b) => b.score - a.score || b.correctCount - a.correctCount || b.attemptedCount - a.attemptedCount);
    return stats;
  }

  async function hostRecomputeScoresAndLeaderboard(code = null) {
    const H = code ? (S.liveHosts?.[code] || S.liveHost) : S.liveHost;
    if (!H) return;
    const rankings = computeHostLivePlayerStats(H);
    H.hostPlayerStats = rankings;
    // Public leaderboard strictly exposes ONLY identity + score — never attempted/correct/accuracy/streak!
    H.session.leaderboard = toPublicLeaderboardEntries(rankings.slice(0, 12));
    H.session.participantCount = rankings.length;

    if (FB.db && H.session.hostUid !== 'local_host') {
      for (let i = 0; i < rankings.length; i++) {
        const r = rankings[i];
        if (!r.isBot) {
          const { totalQuestions: _tq, ...privateGrade } = r;
          FB.writeLiveGradeForParticipant(H.code, r.uid, { ...privateGrade, rank: i + 1 }).catch(() => {});
        }
      }
      FB.updateLiveSessionHost(H.code, {
        leaderboard: H.session.leaderboard,
        participantCount: rankings.length
      }).catch(() => {});
    }
  }

  function addDemoBotsToHostRoom() {
    const H = S.liveHost;
    if (!H) return;
    const botSpecs = [
      { name: 'Valkyrie', lv: 14 },
      { name: 'Jett_X', lv: 11 },
      { name: 'Cipher-9', lv: 9 },
      { name: 'Kestrel', lv: 7 }
    ];
    botSpecs.forEach((b, idx) => {
      if (H.bots.some(x => x.displayName === b.name)) return;
      H.bots.push({
        uid: `bot_${idx}`,
        displayName: b.name,
        level: b.lv,
        isReady: true,
        avatarConfig: Av ? Av.generateBotAvatarConfig(b.name) : null,
        isBot: true,
        answers: {}
      });
    });
    if (H.session.status === 'active') simulateBotAnswersForCurrentQ();
    hostRecomputeScoresAndLeaderboard();
    persistHostedRoomsLocal();
    renderLiveHostConsole();
    if (Sfx) Sfx.join();
  }

  function simulateBotAnswersForCurrentQ() {
    const H = S.liveHost;
    if (!H || !H.bots.length) return;
    const idx = H.session.currentQuestionIndex;
    const q = H.fullQuestions[idx];
    if (!q) return;
    H.bots.forEach(bot => {
      if (bot.answers[idx]) return;
      let ans;
      const accurate = Math.random() < 0.72;
      if (q.type === 'single_mcq' && q.options?.length) {
        const chosen = accurate && q.answerKey?.correctOptionId
          ? q.answerKey.correctOptionId
          : q.options[Math.floor(Math.random() * q.options.length)].id;
        ans = { type: 'single_mcq', optionId: chosen };
      } else if (q.type === 'true_false') {
        ans = { type: 'true_false', value: accurate ? Boolean(q.answerKey?.correctBoolean) : !q.answerKey?.correctBoolean };
      } else {
        ans = null;
      }
      if (ans) bot.answers[idx] = { answer: ans, elapsedMs: 1800 + Math.round(Math.random() * 5500) };
    });
  }

  async function hostTransitionRoom(action) {
    const H = S.liveHost;
    if (!H) return;
    const idx = H.session.currentQuestionIndex;
    const qs = H.fullQuestions;

    if (action === 'start') {
      H.session.status = 'active';
      H.session.currentQuestionIndex = 0;
      H.session.matchStartedAtMs = Date.now();
      H.session.questionStartedAtMs = Date.now();
      H.session.currentQuestion = H.quiz.questions[0];
      H.session.revealedAnswerKey = null;
      simulateBotAnswersForCurrentQ();
      AI.gameSounds.join();
    } else if (action === 'pause') {
      H.session.status = H.session.status === 'paused' ? 'active' : 'paused';
    } else if (action === 'reveal') {
      H.session.status = 'revealed';
      H.session.revealedAnswerKey = qs[idx]?.answerKey || null;
      H.session.revealedExplanation = qs[idx]?.explanationMd || null;
      simulateBotAnswersForCurrentQ();
      await hostRecomputeScoresAndLeaderboard();
    } else if (action === 'next') {
      const nextIdx = idx + 1;
      if (nextIdx >= qs.length) {
        return hostTransitionRoom('end');
      }
      H.session.status = 'active';
      H.session.currentQuestionIndex = nextIdx;
      H.session.questionStartedAtMs = Date.now();
      H.session.currentQuestion = H.quiz.questions[nextIdx];
      H.session.revealedAnswerKey = null;
      H.session.revealedExplanation = null;
      simulateBotAnswersForCurrentQ();
    } else if (action === 'end') {
      H.session.status = 'ended';
      await hostRecomputeScoresAndLeaderboard();
      AI.gameSounds.podium();
      AI.launchConfetti(2800);
    }

    if (FB.db && H.session.hostUid !== 'local_host') {
      await FB.updateLiveSessionHost(H.code, {
        status: H.session.status,
        currentQuestionIndex: H.session.currentQuestionIndex,
        matchStartedAtMs: H.session.matchStartedAtMs || null,
        questionStartedAtMs: H.session.questionStartedAtMs,
        currentQuestion: H.session.currentQuestion,
        revealedAnswerKey: H.session.revealedAnswerKey || null,
        revealedExplanation: H.session.revealedExplanation || null,
        leaderboard: H.session.leaderboard || []
      });
    }
    persistHostedRoomsLocal();
    renderLiveHostConsole();
  }

  function sendLobbyEmote(emoji) {
    const R = S.runner;
    if (!R || !emoji) return;
    const mySlot = document.querySelector(`.aaa-pedestal-slot[data-uid="${R.uid}"] .avatar-renderer`)
      || document.querySelector('.aaa-pedestal-slot.is-self .avatar-renderer');
    if (mySlot && typeof root.triggerAvatarJoyReaction === 'function') {
      root.triggerAvatarJoyReaction(mySlot, emoji);
    } else if (Sfx) {
      Sfx.emote();
    }
  }

  function renderPedestalStageHtml(players, selfUid, maxCap = 8) {
    return `
      <div class="aaa-squad-stage">
        ${players.map(p => {
          const isSelf = p.uid === selfUid;
          const avCfg = p.avatarConfig || (Av ? Av.generateBotAvatarConfig(p.uid || p.displayName) : null);
          const ready = Boolean(p.isReady);
          return `
            <div class="aaa-pedestal-slot ${isSelf ? 'is-self' : ''}" data-uid="${E.escapeAttr(p.uid || '')}">
              <div class="avatar-bubble-anchor" data-avatar-bubble-anchor></div>
              <div style="display:flex; justify-content:space-between; width:100%; align-items:center; margin-bottom:4px;">
                <span class="game-pill pill-warn" style="font-size:0.7rem;">LV.${Number(p.level) || 1}</span>
                ${isSelf ? `<span class="game-pill pill-exam" style="font-size:0.68rem;">YOU</span>` : p.isBot ? `<span class="game-pill pill-neutral" style="font-size:0.68rem;">BOT PAL</span>` : ''}
              </div>
              ${Av ? Av.renderAvatarHtml(avCfg, { mode: 'full', animate: true, interactive: true }) : ''}
              <div class="aaa-pedestal-floor" aria-hidden="true"></div>
              <strong style="margin-top:8px; font-family:var(--font-display); font-size:1.1rem; letter-spacing:0.04em;">${E.escapeHtml(p.displayName || 'Player')}</strong>
              <span class="aaa-ready-tag ${ready ? 'is-ready' : 'is-preparing'}">${ready ? 'READY!' : 'GETTING READY'}</span>
            </div>`;
        }).join('')}
      </div>`;
  }

  function renderLiveHostConsole() {
    const H = S.liveHost;
    const wrap = document.getElementById('quizzesSubContainer');
    const ov = document.getElementById('runnerOverlay');

    if (!H) {
      if (S.liveHostFullscreen && ov) {
        ov.style.display = 'none';
        ov.innerHTML = '';
        S.liveHostFullscreen = false;
        document.body.classList.remove('scroll-locked');
      }
      if (wrap) {
        wrap.innerHTML = `
          <div class="game-card" style="text-align:center; padding:34px 20px;">
            <h2 style="font-size:1.55rem; margin-bottom:8px;">📡 SQUAD LOBBY HOST CONSOLE</h2>
            <p style="color:var(--text-sub); margin-bottom:18px;">Pick any quiz in "My Quizzes" and click <strong>📡 Host Live</strong> to open a Squad Ready Room — or sync active rooms hosted from another device.</p>
            <div style="display:flex; gap:10px; justify-content:center; flex-wrap:wrap;">
              <button class="btn-aaa btn-aaa-primary" onclick="navigateTo('quizzes','builder')">Choose a Quiz to Host</button>
              <button type="button" class="btn-party btn-party-subtle" onclick="syncCreatorStudioNow()">↻ Sync Live Rooms</button>
            </div>
          </div>`;
      }
      if (S.user && !S.user.isAnonymous && !S._autoSyncedHostsEmpty) {
        S._autoSyncedHostsEmpty = true;
        restoreHostedRoomsOnBoot().then(() => {
          if (Object.keys(S.liveHosts || {}).length && S.quizzesSubTab === 'live') renderLiveHostConsole();
        }).catch(() => {});
      }
      return;
    }

    const st = H.session;
    const q = H.fullQuestions[st.currentQuestionIndex];
    const hostStats = computeHostLivePlayerStats(H);
    const totalRoomQ = H.fullQuestions.length || Number(st.totalQuestions) || 0;
    const roster = [
      ...Object.values(H.participants).map(p => ({ ...p, isBot: false })),
      ...H.bots
    ];
    const totalSubmitted = roster.filter(p => p.answers?.[st.currentQuestionIndex]).length;
    const maxCap = Math.min(Number(H.quiz?.maxParticipants) || 8, 2000);
    const allRooms = Object.values(S.liveHosts || {});
    const hostedSwitcherHtml = `
      <div class="game-card" style="padding:14px 18px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
        <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
          <span class="aaa-kicker">ACTIVE HOSTED QUIZZES (${allRooms.length})</span>
          ${allRooms.map(r => {
            const active = r.code === st.code;
            const pCount = Object.keys(r.participants || {}).length + (r.bots || []).length;
            return `<button type="button" class="arena-subtab-btn ${active ? 'active' : ''}" onclick="switchActiveHostRoom('${E.escapeAttr(r.code)}')">● ${E.escapeHtml(r.quiz?.title || r.session?.title || r.code)} (${E.escapeHtml(r.code)} · ${pCount})</button>`;
          }).join('')}
        </div>
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <button type="button" class="btn-party btn-party-subtle btn-tier-sm" onclick="syncCreatorStudioNow()">↻ Sync</button>
          <button type="button" class="btn-party btn-party-sky btn-tier-sm" onclick="navigateTo('quizzes','builder')">+ Host Another Quiz</button>
          <button type="button" class="btn-party btn-party-crimson btn-tier-sm" onclick="closeHostedRoom('${E.escapeAttr(st.code)}')">✕ Close Room</button>
        </div>
      </div>`;

    const bodyHtml = `
      ${hostedSwitcherHtml}
      <div class="aaa-squad-header">
        <div>
          <span class="aaa-kicker">HOSTING SQUAD ROOM · ${E.escapeHtml(st.status.toUpperCase())}</span>
          <h2 style="font-size:1.85rem; margin-top:4px;">${E.escapeHtml(st.title)}</h2>
          <div style="display:flex; gap:8px; flex-wrap:wrap; margin-top:8px;">
            <span class="game-pill pill-exam">${st.totalQuestions} ROUNDS · ${Number(st.durationMinutes ?? H.quiz?.durationMinutes ?? 15) === 0 ? 'UNLIMITED TIME' : `${Number(st.durationMinutes ?? H.quiz?.durationMinutes ?? 15)} MIN TOTAL`}</span>
            <span class="game-pill pill-warn">${roster.length} / ${maxCap} PLAYERS</span>
          </div>
        </div>
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <button class="btn-aaa btn-aaa-ghost btn-sm-aaa" onclick="copyShareLink('${E.escapeAttr(st.code)}')">PIN: ${E.escapeHtml(st.code)} 📋</button>
          <button class="btn-aaa btn-aaa-ghost btn-sm-aaa" onclick="addDemoBotsToHostRoom()">🤖 + Rival Bots</button>
          ${!S.liveHostFullscreen ? `<button class="btn-aaa btn-aaa-primary btn-sm-aaa" onclick="openLiveHostFullscreenOverlay()">⛶ Fullscreen Lobby</button>` : ''}
          <button class="btn-aaa btn-aaa-gold btn-sm-aaa" onclick="joinQuizByPin('${E.escapeAttr(st.code)}', '${E.escapeAttr(S.profile.nickname || S.profile.displayName || 'Host')}')">👁 Join Squad View</button>
        </div>
      </div>

      ${st.status === 'lobby' ? `
        ${roster.length ? renderPedestalStageHtml(roster, S.user?.uid || 'host', maxCap) : `
          <div class="game-card" style="text-align:center; padding:30px;">
            <p style="color:var(--text-sub); margin-bottom:12px;">Waiting for players to enter PIN <strong>${E.escapeHtml(st.code)}</strong> or click <strong>+ Rival Bots</strong> to populate pedestals.</p>
            <button class="btn-aaa btn-aaa-ghost btn-sm-aaa" onclick="addDemoBotsToHostRoom()">🤖 Add Rival Bots</button>
          </div>`}
      ` : ''}

      <div class="cards-grid-2">
        <div class="game-card">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px;">
            <span class="game-pill pill-exam">Question ${st.currentQuestionIndex + 1} / ${st.totalQuestions}</span>
            <span class="game-pill pill-practice">${totalSubmitted} answered</span>
          </div>
          ${q ? `<div style="font-size:1.08rem; font-weight:700; margin-bottom:14px;">${E.renderMathHtml(q.stemMd)}</div>` : ''}
          <div style="display:flex; flex-wrap:wrap; gap:8px;">
            ${st.status === 'lobby' ? `<button class="btn-aaa btn-aaa-gold" onclick="hostTransitionRoom('start')">🚀 START MATCH</button>` : ''}
            ${st.status === 'active' || st.status === 'paused' ? `
              <button class="btn-aaa btn-aaa-ghost" onclick="hostTransitionRoom('pause')">${st.status==='paused'?'▶ Resume':'⏸ Pause'}</button>
              <button class="btn-aaa btn-aaa-gold" onclick="hostTransitionRoom('reveal')">👁 Reveal Answer</button>
            ` : ''}
            ${st.status === 'revealed' ? `<button class="btn-aaa btn-aaa-primary" onclick="hostTransitionRoom('next')">${st.currentQuestionIndex+1>=st.totalQuestions?'🏁 Show Victory Podium':'⏭ Next Round'}</button>` : ''}
            ${st.status !== 'ended' && st.status !== 'lobby' ? `<button class="btn-aaa btn-aaa-crimson btn-sm-aaa" onclick="hostTransitionRoom('end')">End Match</button>` : ''}
          </div>
        </div>

        <div class="game-card">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:10px;">
            <h3 style="font-size:1.25rem;">🏆 LIVE STANDINGS</h3>
            <span class="game-pill pill-neutral" style="font-size:0.7rem;">HOST ONLY · PRIVATE</span>
          </div>
          ${hostStats.length ? `
            <div class="aaa-host-lb-table">
              <div class="aaa-host-lb-head" aria-hidden="true">
                <span>#</span>
                <span></span>
                <span>Player</span>
                <span style="text-align:center;">Attempted</span>
                <span style="text-align:center;">Correct</span>
                <span style="text-align:right;">Score</span>
              </div>
              ${hostStats.map((p, rank) => `
                <div class="aaa-host-lb-row">
                  <strong style="color:var(--gold); font-family:var(--font-mono);">#${rank + 1}</strong>
                  <div class="aaa-lb-portrait">${Av ? Av.renderAvatarHtml(p.avatarConfig, { mode: 'portrait', animate: false }) : ''}</div>
                  <div class="aaa-host-lb-player">
                    <strong>${E.escapeHtml(p.name)}</strong>
                    ${p.isBot ? `<span class="game-pill pill-neutral" style="font-size:0.62rem; padding:1px 6px;">BOT</span>` : ''}
                  </div>
                  <div class="aaa-host-lb-stats">
                    <span class="aaa-host-lb-stat" data-label="Attempted">${p.attemptedCount}/${totalRoomQ}</span>
                    <span class="aaa-host-lb-stat is-correct" data-label="Correct">${p.correctCount}</span>
                  </div>
                  <strong class="aaa-host-lb-score">${p.score} pts</strong>
                </div>
              `).join('')}
            </div>
            <p style="font-size:0.76rem; color:var(--text-sub); margin-top:10px;">Players only see scores on the leaderboard — attempted and correct counts stay visible only to you.</p>
          ` : '<p style="color:var(--text-sub); font-size:0.88rem;">Waiting for players or round submissions.</p>'}
        </div>
      </div>

      <div class="game-card" style="border-color:${roster.some(p => (p.tabSwitches || 0) > 0) ? 'var(--crimson)' : 'var(--border-soft)'};">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:12px;">
          <div>
            <h3 style="font-size:1.25rem;">🛡️ LIVE ANTI-CHEAT &amp; INTEGRITY MONITOR</h3>
            <p style="font-size:0.84rem; color:var(--text-sub);">Real-time background/tab switches, window blurs, screenshot &amp; print shortcuts, fullscreen exits, copy/paste, right-click, and DevTools attempts during this live test.</p>
          </div>
          <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
            <span class="game-pill ${roster.some(p => (p.tabSwitches || 0) >= 3) ? 'pill-live' : roster.some(p => (p.tabSwitches || 0) > 0) ? 'pill-warn' : 'pill-practice'}">
              ${roster.filter(p => (p.tabSwitches || 0) > 0).length} FLAGGED
            </span>
            <button class="btn-aaa btn-aaa-emerald btn-sm-aaa" onclick="exportLiveCheatLogCsv()">⬇ Export Cheat Log (CSV)</button>
            <button class="btn-aaa btn-aaa-ghost btn-sm-aaa" onclick="exportLiveCheatLogXlsx()">📗 Excel</button>
          </div>
        </div>
        ${(() => {
          const flagged = roster
            .filter(p => !p.isBot && ((p.tabSwitches || 0) > 0 || (p.cheatFlags || []).length > 0))
            .sort((a, b) => (b.tabSwitches || 0) - (a.tabSwitches || 0));
          if (!flagged.length) {
            return '<p style="color:var(--text-sub); font-size:0.88rem;">No integrity flags detected in this live session yet.</p>';
          }
          return `<div class="aaa-leaderboard-table">${flagged.map(p => {
            const count = Math.max(Number(p.tabSwitches) || 0, (p.cheatFlags || []).length);
            const sev = count >= 3 ? 'HIGH' : count === 2 ? 'MED' : 'LOW';
            const sevCls = count >= 3 ? 'pill-live' : count === 2 ? 'pill-warn' : 'pill-neutral';
            const flags = Array.isArray(p.cheatFlags) ? p.cheatFlags : [];
            const summary = Object.entries(flags.reduce((acc, f) => { acc[f.type || 'flag'] = (acc[f.type || 'flag'] || 0) + 1; return acc; }, {}))
              .map(([k, v]) => `${v}× ${k}`).join(' · ') || `${count}× focus_loss`;
            const lastAt = flags.length ? new Date(flags[flags.length - 1].at).toLocaleTimeString() : 'Active';
            return `
              <div class="aaa-lb-row qp-proctor-row">
                <div><strong>${E.escapeHtml(p.displayName || 'Player')}</strong><div style="font-size:0.74rem; color:var(--text-sub);">${count} violation(s)</div></div>
                <span class="game-pill ${sevCls}">${sev}</span>
                <span class="aaa-lb-col-hide-sm" style="font-size:0.82rem; color:var(--text-sub);">${E.escapeHtml(summary)}</span>
                <span class="aaa-lb-col-hide-sm" style="font-size:0.78rem; color:var(--text-sub);">${E.escapeHtml(lastAt)}</span>
                <button class="btn-aaa btn-aaa-crimson btn-sm-aaa" onclick="kickLivePlayer('${E.escapeAttr(p.uid)}')">Kick</button>
              </div>`;
          }).join('')}</div>`;
        })()}
      </div>`;

    if (S.liveHostFullscreen && ov) {
      ov.style.display = 'flex';
      ov.innerHTML = `
        <div class="runner-hud">
          <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
            <span class="game-pill pill-live">ADMIN HOST LOBBY</span>
            <strong style="font-family:var(--font-mono); font-size:0.95rem; letter-spacing:0.08em;">PIN: ${E.escapeHtml(st.code)}</strong>
          </div>
          <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
            ${(isFullscreenSupported() && !isFullscreenActive()) ? `<button class="btn-party btn-party-gold btn-tier-sm" onclick="enterTestFullscreen()">⛶ Fullscreen</button>` : ''}
            <button class="btn-party btn-party-subtle btn-tier-sm" onclick="closeLiveHostFullscreen()">EXIT FULLSCREEN</button>
          </div>
        </div>
        <div class="runner-body">${bodyHtml}</div>`;
      return;
    }

    if (wrap) wrap.innerHTML = bodyHtml;
  }

  async function kickLivePlayer(uid) {
    const H = S.liveHost;
    if (!H || !uid) return;
    await FB.kickLiveParticipant(H.code, uid).catch(() => {});
    delete H.participants[uid];
    renderLiveHostConsole();
    root.showToast('Participant removed from live session.');
  }

  function buildLiveCheatExportRows() {
    const H = S.liveHost;
    if (!H) return [];
    const roster = Object.values(H.participants || {});
    return roster
      .filter(p => (p.tabSwitches || 0) > 0 || (p.cheatFlags || []).length > 0)
      .sort((a, b) => (b.tabSwitches || 0) - (a.tabSwitches || 0))
      .map(p => {
        const flags = Array.isArray(p.cheatFlags) ? p.cheatFlags : [];
        const total = Math.max(Number(p.tabSwitches) || 0, flags.length);
        const sev = total >= 3 ? 'HIGH' : total === 2 ? 'MED' : 'LOW';
        const timeline = flags.map(f => `${f.type}@Q${(f.qIndex ?? 0) + 1}(${f.at})`).join(' | ') || `tab_hidden x${total}`;
        return {
          Participant: p.displayName || 'Player',
          UID: p.uid || '',
          RoomCode: H.code,
          Quiz: H.session?.title || '',
          TotalFlags: total,
          Severity: sev,
          Timeline: timeline,
          ExportedAt: new Date().toISOString()
        };
      });
  }

  function exportLiveCheatLogCsv() {
    const rows = buildLiveCheatExportRows();
    if (!rows.length) return root.showToast('No flagged participants to export yet.');
    const headers = ['Participant', 'UID', 'RoomCode', 'Quiz', 'TotalFlags', 'Severity', 'Timeline', 'ExportedAt'];
    const csvRows = rows.map(r => headers.map(h => E.escapeCsvCell(r[h])).join(','));
    root.downloadBlob('\uFEFF' + [headers.join(','), ...csvRows].join('\r\n'), `cheat_log_${S.liveHost?.code || 'live'}.csv`, 'text/csv;charset=utf-8');
  }

  function exportLiveCheatLogXlsx() {
    const rows = buildLiveCheatExportRows();
    if (!rows.length) return root.showToast('No flagged participants to export yet.');
    if (typeof XLSX !== 'undefined' && XLSX.utils) {
      const ws = XLSX.utils.json_to_sheet(rows);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'LiveCheatLog');
      XLSX.writeFile(wb, `cheat_log_${S.liveHost?.code || 'live'}.xlsx`);
      return;
    }
    exportLiveCheatLogCsv();
  }

  // ========================================================================
  // 4. Fullscreen Squad Ready Room, Active Arena & Victory Podium
  // ========================================================================
  function spawnFloatingXpPopup(text) {
    if (typeof document === 'undefined') return;
    const el = document.createElement('div');
    el.className = 'aaa-xp-popup';
    el.textContent = text;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 1450);
  }

  function isScreenshotShortcutEvent(e) {
    const rawKey = String(e?.key || '');
    const key = rawKey.toUpperCase();
    const code = String(e?.code || '');
    if (rawKey === 'PrintScreen' || code === 'PrintScreen' || e?.keyCode === 44) return true;
    // Windows Snipping Tool (Win + Shift + S) / macOS Screenshot (Cmd + Shift + 3/4/5) / Linux combos
    if (e?.metaKey && e?.shiftKey && ['S', '3', '4', '5'].includes(key)) return true;
    if (e?.ctrlKey && e?.shiftKey && ['S', '3', '4', '5'].includes(key) && e?.metaKey) return true;
    if (e?.altKey && (rawKey === 'PrintScreen' || code === 'PrintScreen' || e?.keyCode === 44)) return true;
    if (e?.ctrlKey && e?.shiftKey && (rawKey === 'PrintScreen' || code === 'PrintScreen' || e?.keyCode === 44)) return true;
    if (e?.shiftKey && (rawKey === 'PrintScreen' || code === 'PrintScreen' || e?.keyCode === 44)) return true;
    return false;
  }

  function showPrivacyShield(reason = 'background') {
    const R = S.runner;
    const activeExam = R && R.type === 'exam' && R.phase === 'active';
    const activeLive = R && R.type === 'live' && R.session?.status === 'active';
    if (!activeExam && !activeLive) return;
    const ov = document.getElementById('runnerOverlay');
    if (!ov) return;
    // Do not downgrade an active screenshot warning into a generic background shield within 2.5s
    if (reason === 'background' && R._shieldReason === 'screenshot' && Date.now() - (R._lastScreenshotLogMs || 0) < 2500) {
      reason = 'screenshot';
    }
    R._shieldReason = reason;
    ov.classList.add('is-privacy-shielded');
    let shield = document.getElementById('runnerPrivacyShield');
    if (!shield) {
      shield = document.createElement('div');
      shield.id = 'runnerPrivacyShield';
      shield.className = 'runner-privacy-shield';
      shield.setAttribute('role', 'alertdialog');
      shield.setAttribute('aria-live', 'assertive');
      ov.appendChild(shield);
    }
    const isShot = reason === 'screenshot';
    // Best-effort clear text selection whenever the privacy shield triggers
    try { window.getSelection?.()?.removeAllRanges?.(); } catch {}
    shield.innerHTML = `
      <div class="runner-privacy-card">
        <div class="runner-privacy-icon" aria-hidden="true">${isShot ? '📸' : '🛡️'}</div>
        <h3>${isShot ? 'Screenshot Blocked &amp; Logged' : 'Quiz Hidden in Background'}</h3>
        <p>${isShot
          ? 'Screenshots and screen-capture shortcuts are not allowed during the quiz. This attempt has been logged for host review.'
          : 'You left the quiz window or sent the browser to the background. The question is hidden until you return, and this event was logged.'}</p>
        <button type="button" class="btn-party btn-party-coral" onclick="hidePrivacyShield()">Tap to Return to Quiz</button>
      </div>`;
  }

  function tryClearClipboardOnCapture() {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        navigator.clipboard.writeText('').catch(() => {});
      }
    } catch {}
    try { window.getSelection?.()?.removeAllRanges?.(); } catch {}
  }

  function isEditableTarget(el) {
    if (!el || !el.tagName) return false;
    const tag = String(el.tagName).toUpperCase();
    return tag === 'INPUT' || tag === 'TEXTAREA' || Boolean(el.isContentEditable);
  }

  function hidePrivacyShield() {
    const ov = document.getElementById('runnerOverlay');
    if (ov) ov.classList.remove('is-privacy-shielded');
    const shield = document.getElementById('runnerPrivacyShield');
    if (shield && shield.parentNode) shield.parentNode.removeChild(shield);
    if (S.runner) {
      S.runner._shieldReason = null;
      if (S.runner._shieldAutoTimer) {
        clearTimeout(S.runner._shieldAutoTimer);
        S.runner._shieldAutoTimer = null;
      }
    }
  }

  function onArenaKeyDown(e) {
    const R = S.runner;
    if (!R) return;
    const isActiveTest = (R.type === 'exam' && R.phase === 'active') || (R.type === 'live' && R.session?.status === 'active');
    if (isActiveTest) {
      const upperKey = String(e.key || '').toUpperCase();
      if (isScreenshotShortcutEvent(e)) {
        if (typeof e.preventDefault === 'function') e.preventDefault();
        if (typeof e.stopPropagation === 'function') e.stopPropagation();
        tryClearClipboardOnCapture();
        recordIntegrityViolation('screenshot_attempt');
        showPrivacyShield('screenshot');
        return;
      }
      if ((e.ctrlKey || e.metaKey) && ['P', 'S', 'U'].includes(upperKey)) {
        if (typeof e.preventDefault === 'function') e.preventDefault();
        recordIntegrityViolation(upperKey === 'P' ? 'print_or_pdf_attempt' : 'copy_attempt');
        return;
      }
      if (!isEditableTarget(e.target) && (e.ctrlKey || e.metaKey) && ['C', 'X', 'A'].includes(upperKey)) {
        if (typeof e.preventDefault === 'function') e.preventDefault();
        try { window.getSelection?.()?.removeAllRanges?.(); } catch {}
        if (upperKey !== 'A') recordIntegrityViolation('copy_attempt');
        return;
      }
      if (e.key === 'F12' || ((e.ctrlKey || e.metaKey) && e.shiftKey && ['I', 'J', 'C'].includes(upperKey))) {
        if (typeof e.preventDefault === 'function') e.preventDefault();
        recordIntegrityViolation('devtools_shortcut');
        return;
      }
    }
    if (e.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;

    const key = String(e.key || '').toUpperCase();
    const mapIdx = { '1': 0, '2': 1, '3': 2, '4': 3, A: 0, B: 1, C: 2, D: 3 };
    if (!(key in mapIdx)) return;
    const idx = mapIdx[key];

    if (R.type === 'live' && R.session.status === 'active' && R.localSubmittedIdx !== R.session.currentQuestionIndex) {
      const q = R.session.currentQuestion;
      if (q?.type === 'true_false') {
        if (idx === 0) selectLiveTileAnswer(true);
        else if (idx === 1) selectLiveTileAnswer(false);
      } else if (q?.type === 'single_mcq' && q.options?.[idx]) {
        selectLiveTileAnswer(q.options[idx].id);
      } else if (q?.type === 'multi_mcq' && q.options?.[idx]) {
        toggleLiveMultiChoice(q.options[idx].id);
      }
    } else if (R.type === 'exam' && R.phase === 'active') {
      const q = R.questions[R.currentIndex];
      if (!q) return;
      if (q.type === 'single_mcq' && q.options?.[idx]) {
        setExamAnswer(q.id, { type: 'single_mcq', optionId: q.options[idx].id });
      } else if (q.type === 'multi_mcq' && q.options?.[idx]) {
        toggleMultiMcqOption(q.id, q.options[idx].id);
      } else if (q.type === 'true_false' && idx <= 1) {
        setExamAnswer(q.id, { type: 'true_false', value: idx === 0 });
      }
    }
  }

  const MIN_PLAYER_NAME_LEN = 5;

  function isPlaceholderNickname(raw) {
    const clean = E.sanitizeInput(raw, 50).trim();
    return !clean || clean.toLowerCase() === 'player';
  }

  function resolveConfiguredNickname(rawOverride = '') {
    const candidates = [rawOverride, S.profile?.nickname, S.profile?.displayName];
    for (const c of candidates) {
      const clean = E.sanitizeInput(c, 50).trim();
      if (clean && clean.toLowerCase() !== 'player' && clean.length >= MIN_PLAYER_NAME_LEN) return clean;
    }
    return '';
  }

  function saveChosenNickname(name) {
    const clean = E.sanitizeInput(name, 50).trim();
    if (!clean || clean.toLowerCase() === 'player' || clean.length < MIN_PLAYER_NAME_LEN) return '';
    if (!S.profile) S.profile = { uid: 'guest', role: 'participant', xp: 0, streak: 0, badges: [] };
    S.profile.nickname = clean;
    if (S.user && !S.user.isAnonymous && FB.updateUserProfile) {
      FB.updateUserProfile(S.user.uid, { nickname: clean }).catch(() => {});
    }
    if (typeof root.updateHud === 'function') root.updateHud();
    return clean;
  }

  function openNicknameRequiredModal(onConfirmed, opts = {}) {
    root._pendingNicknameAction = onConfirmed;
    const badgeText = opts.badge || 'NICKNAME REQUIRED';
    const titleText = opts.title || 'Choose a Nickname';
    const msgText = opts.message || `Please enter a nickname of at least ${MIN_PLAYER_NAME_LEN} characters before entering the quiz. Default name "Player" is not allowed.`;
    const errText = opts.error || '';
    root.openCustomModal(`
      <div style="text-align:center; margin-bottom:16px;">
        <span class="game-pill ${opts.error ? 'pill-live' : 'pill-warn'}" style="margin-bottom:8px;">${E.escapeHtml(badgeText)}</span>
        <h2 style="font-size:1.5rem;">${E.escapeHtml(titleText)}</h2>
        <p style="color:var(--text-secondary); font-size:0.9rem; margin-top:6px;">${E.escapeHtml(msgText)}</p>
      </div>
      <label class="field-label" for="nicknameRequiredInput">YOUR NICKNAME <span style="color:var(--wrong);">*</span></label>
      <input id="nicknameRequiredInput" class="arcade-input" minlength="${MIN_PLAYER_NAME_LEN}" maxlength="50" placeholder="e.g. Priya, Arjun, Rohan (min ${MIN_PLAYER_NAME_LEN} chars)" style="margin-bottom:8px;" onkeydown="if(event.key==='Enter') submitRequiredNickname()">
      <div id="nicknameRequiredError" style="display:${errText ? 'block' : 'none'}; color:var(--wrong); font-size:0.82rem; font-weight:600; margin-bottom:10px;">${E.escapeHtml(errText)}</div>
      <button type="button" class="btn-party btn-party-coral" style="width:100%; margin-top:4px;" onclick="submitRequiredNickname()">Continue to Quiz →</button>
    `);
    setTimeout(() => {
      const inp = document.getElementById('nicknameRequiredInput');
      if (inp) inp.focus();
    }, 60);
  }

  function submitRequiredNickname() {
    const inp = document.getElementById('nicknameRequiredInput');
    const errEl = document.getElementById('nicknameRequiredError');
    const clean = E.sanitizeInput(inp?.value || '', 50).trim();
    if (!clean || clean.toLowerCase() === 'player' || clean.length < MIN_PLAYER_NAME_LEN) {
      if (errEl) {
        errEl.style.display = 'block';
        errEl.textContent = clean.toLowerCase() === 'player'
          ? 'Please choose a personal nickname instead of "Player".'
          : !clean
            ? 'Please enter a nickname before entering the quiz.'
            : `Player name must be at least ${MIN_PLAYER_NAME_LEN} characters long.`;
      }
      if (inp) inp.focus();
      return;
    }
    saveChosenNickname(clean);
    const action = root._pendingNicknameAction;
    root._pendingNicknameAction = null;
    if (typeof root.forceCloseModal === 'function') root.forceCloseModal();
    if (typeof action === 'function') action(clean);
  }

  async function joinQuizByPin(rawPin, rawName) {
    const code = String(rawPin || '').trim().toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 16);
    if (!code) return root.showAppPrompt({ title: 'PIN Required', message: 'Enter the Room PIN shared by your quiz host.' });
    const playerName = E.sanitizeInput(rawName, 50).trim();
    if (isPlaceholderNickname(playerName)) {
      root.showToast('Please enter a nickname before entering the quiz.');
      openNicknameRequiredModal(name => joinQuizByPin(code, name));
      return { ok: false, error: 'nickname_required' };
    }
    if (playerName.length < MIN_PLAYER_NAME_LEN) {
      root.showToast(`Player name must be at least ${MIN_PLAYER_NAME_LEN} characters long.`);
      openNicknameRequiredModal(name => joinQuizByPin(code, name), {
        badge: 'NAME TOO SHORT',
        title: 'Name Too Short',
        message: `Please enter a player name with at least ${MIN_PLAYER_NAME_LEN} characters before entering the quiz.`,
        error: `Player name must be at least ${MIN_PLAYER_NAME_LEN} characters long.`
      });
      return { ok: false, error: 'nickname_too_short' };
    }

    // Enter fullscreen synchronously inside the click gesture for remote live players
    enterTestFullscreen();
    showCreatingBufferPrompt(`Joining ${code}...`, 'Connecting to the quiz room and loading questions. Please wait.');

    try {
      const found = await FB.lookupQuizByPin(code);
      if (found?.error === 'guest_auth_disabled') {
        hideCreatingBufferPrompt();
        exitTestFullscreen();
        return root.showAppPrompt({
          title: 'Sign In Required to Join',
          message: `Guest anonymous sign-in is disabled on Firebase (${found.authError || 'enable Anonymous in Firebase Console'}). Please sign in with Google or Email to join this quiz.`
        });
      }
      if (found?.error === 'permission_denied' || found?.error === 'quiz_load_failed') {
        hideCreatingBufferPrompt();
        exitTestFullscreen();
        return root.showAppPrompt({
          title: 'Could Not Load Quiz',
          message: `Room "${code}" encountered a database error: ${found.detail || found.error}`
        });
      }
      if (!found || !found.quiz) {
        hideCreatingBufferPrompt();
        exitTestFullscreen();
        return root.showAppPrompt({ title: 'Quiz Not Found', message: `No quiz or squad room matches PIN "${code}". Check the code and make sure the host published it online.` });
      }

      if ((found.liveSession || found.quiz.mode === 'live') && typeof FB.isLiveUsernameTaken === 'function') {
        const guestUser = await FB.ensureAnonymousGuest(playerName).catch(() => null);
        const takenCheck = await FB.isLiveUsernameTaken(code, playerName, guestUser?.uid || S.user?.uid || null, found.liveSession);
        if (takenCheck?.taken) {
          let isOwnLocalResume = false;
          try {
            const pLive = JSON.parse(localStorage.getItem(root.PAUSED_LIVE_KEY || 'quizpilot_paused_live_v1') || 'null');
            if (pLive && String(pLive.code || '').toUpperCase() === code && String(pLive.playerName || '').trim().toLowerCase() === playerName.toLowerCase()) {
              isOwnLocalResume = true;
            }
          } catch {}
          if (!isOwnLocalResume) {
            hideCreatingBufferPrompt();
            exitTestFullscreen();
            root.showToast(`Username "${playerName}" is already taken.`);
            openNicknameRequiredModal(name => joinQuizByPin(code, name), {
              badge: 'USERNAME TAKEN',
              title: 'Username Taken',
              message: `Someone active in room ${code} is already using "${playerName}". Please choose a different nickname to enter.`,
              error: `"${playerName}" is already taken — try another name.`
            });
            return { ok: false, error: 'username_taken' };
          }
        }
      }

      saveChosenNickname(playerName);
      if (Sfx) Sfx.join();
      if (typeof root.forceCloseModal === 'function') root.forceCloseModal();
      hideCreatingBufferPrompt();
      if (found.liveSession || found.quiz.mode === 'live') {
        return startLiveParticipantRunner(found.quiz, found.liveSession, code, playerName);
      }
      return openExamRunner(found.quiz, found.quiz.mode === 'exam' ? 'exam' : 'practice', playerName);
    } catch (err) {
      hideCreatingBufferPrompt();
      exitTestFullscreen();
      console.error('joinQuizByPin error:', err);
      return root.showAppPrompt({ title: 'Could Not Join Quiz', message: err?.message || 'An unexpected error occurred while joining.' });
    }
  }

  async function startLocalOrRemoteQuiz(quizId, mode) {
    const qz = (S.workspace.quizzes || []).find(q => q.id === quizId);
    if (!qz) return root.showToast('Quiz not found.');
    const callsign = resolveConfiguredNickname();
    if (!callsign) {
      root.showToast('Please enter a nickname before entering the quiz.');
      openNicknameRequiredModal(() => startLocalOrRemoteQuiz(quizId, mode));
      return { ok: false, error: 'nickname_required' };
    }
    enterTestFullscreen();
    if (mode === 'live' || qz.mode === 'live') {
      return startLiveParticipantRunner(qz, null, qz.joinCode, callsign);
    }
    return openExamRunner(qz, mode, callsign);
  }

  function isFullscreenSupported() {
    const target = document.documentElement;
    if (!target) return false;
    const enabled = typeof document.fullscreenEnabled === 'boolean'
      ? document.fullscreenEnabled
      : (typeof document.webkitFullscreenEnabled === 'boolean' ? document.webkitFullscreenEnabled : true);
    return Boolean(enabled && (target.requestFullscreen || target.webkitRequestFullscreen));
  }

  function isFullscreenActive() {
    return Boolean(document.fullscreenElement || document.webkitFullscreenElement);
  }

  function isStandalonePwa() {
    return Boolean(window.matchMedia?.('(display-mode: standalone), (display-mode: fullscreen)').matches || window.navigator?.standalone);
  }

  function enterTestFullscreen() {
    const target = document.documentElement;
    if (!target || isFullscreenActive() || isStandalonePwa()) return;
    if (!isFullscreenSupported()) {
      if (!enterTestFullscreen._iosHintShown && /iPhone|iPad|iPod/i.test(navigator.userAgent || '')) {
        enterTestFullscreen._iosHintShown = true;
        root.showToast('On iPhone Safari, tap Share → Add to Home Screen for fullscreen mode.');
      }
      return;
    }
    try {
      if (target.requestFullscreen) {
        let p;
        try {
          p = target.requestFullscreen({ navigationUI: 'hide' });
        } catch {
          p = target.requestFullscreen();
        }
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } else if (target.webkitRequestFullscreen) {
        target.webkitRequestFullscreen();
      }
    } catch {}
  }

  function exitTestFullscreen() {
    try {
      if (document.fullscreenElement && document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
      } else if (document.webkitFullscreenElement && document.webkitExitFullscreen) {
        document.webkitExitFullscreen();
      }
    } catch {}
  }

  function onRunnerKeyUp(e) {
    const R = S.runner;
    if (!R) return;
    const isActiveTest = (R.type === 'exam' && R.phase === 'active') || (R.type === 'live' && R.session?.status === 'active');
    if (isActiveTest && isScreenshotShortcutEvent(e)) {
      if (typeof e.preventDefault === 'function') e.preventDefault();
      tryClearClipboardOnCapture();
      recordIntegrityViolation('screenshot_attempt');
      showPrivacyShield('screenshot');
    }
  }

  function onRunnerSelectOrDrag(e) {
    const R = S.runner;
    if (!R) return;
    const isActiveTest = (R.type === 'exam' && R.phase === 'active') || (R.type === 'live' && R.session?.status === 'active');
    if (!isActiveTest || isEditableTarget(e?.target)) return;
    if (typeof e?.preventDefault === 'function') e.preventDefault();
  }

  function onRunnerBeforePrint() {
    recordIntegrityViolation('print_or_pdf_attempt');
    showPrivacyShield('screenshot');
  }

  function onRunnerContextMenu(e) {
    const R = S.runner;
    if (!R) return;
    const isActiveTest = (R.type === 'exam' && R.phase === 'active') || (R.type === 'live' && R.session?.status === 'active');
    if (!isActiveTest) return;
    if (isEditableTarget(e?.target)) return;
    if (typeof e?.preventDefault === 'function') e.preventDefault();
    recordIntegrityViolation('context_menu_attempt');
  }

  function attachRunnerIntegrityListeners() {
    detachRunnerIntegrityListeners();
    const ov = document.getElementById('runnerOverlay');
    if (ov) ov.classList.add('is-anti-copy');
    document.addEventListener('visibilitychange', onRunnerVisibilityChange);
    document.addEventListener('fullscreenchange', onRunnerFullscreenChange);
    document.addEventListener('webkitfullscreenchange', onRunnerFullscreenChange);
    document.addEventListener('keydown', onArenaKeyDown, true);
    document.addEventListener('keyup', onRunnerKeyUp, true);
    document.addEventListener('copy', onRunnerCopyPaste, true);
    document.addEventListener('cut', onRunnerCopyPaste, true);
    document.addEventListener('paste', onRunnerCopyPaste, true);
    document.addEventListener('selectstart', onRunnerSelectOrDrag, true);
    document.addEventListener('dragstart', onRunnerSelectOrDrag, true);
    document.addEventListener('contextmenu', onRunnerContextMenu, true);
    window.addEventListener('blur', onRunnerWindowBlur);
    window.addEventListener('focus', onRunnerWindowFocus);
    window.addEventListener('pagehide', onRunnerPageHide);
    window.addEventListener('beforeprint', onRunnerBeforePrint);
  }

  function detachRunnerIntegrityListeners() {
    const ov = document.getElementById('runnerOverlay');
    if (ov) ov.classList.remove('is-anti-copy');
    document.removeEventListener('visibilitychange', onRunnerVisibilityChange);
    document.removeEventListener('fullscreenchange', onRunnerFullscreenChange);
    document.removeEventListener('webkitfullscreenchange', onRunnerFullscreenChange);
    document.removeEventListener('keydown', onArenaKeyDown, true);
    document.removeEventListener('keyup', onRunnerKeyUp, true);
    document.removeEventListener('copy', onRunnerCopyPaste, true);
    document.removeEventListener('cut', onRunnerCopyPaste, true);
    document.removeEventListener('paste', onRunnerCopyPaste, true);
    document.removeEventListener('selectstart', onRunnerSelectOrDrag, true);
    document.removeEventListener('dragstart', onRunnerSelectOrDrag, true);
    document.removeEventListener('contextmenu', onRunnerContextMenu, true);
    window.removeEventListener('blur', onRunnerWindowBlur);
    window.removeEventListener('focus', onRunnerWindowFocus);
    window.removeEventListener('pagehide', onRunnerPageHide);
    window.removeEventListener('beforeprint', onRunnerBeforePrint);
  }

  function recordIntegrityViolation(eventType) {
    const R = S.runner;
    if (!R) return;
    const activeExam = R.type === 'exam' && R.phase === 'active';
    const activeLive = R.type === 'live' && R.session?.status === 'active';
    if (!activeExam && !activeLive) return;

    const now = Date.now();
    const isFocusEvent = eventType === 'tab_hidden' || eventType === 'app_backgrounded' || eventType === 'window_blur';
    if (isFocusEvent && now - (R._lastFocusLossMs || 0) < 1500) {
      return;
    }
    if (isFocusEvent) {
      R._lastFocusLossMs = now;
      R._backgroundedAtMs = R._backgroundedAtMs || now;
    }
    if (eventType === 'screenshot_attempt') {
      if (now - (R._lastScreenshotLogMs || 0) < 1200) return;
      R._lastScreenshotLogMs = now;
    }
    if (eventType === 'print_or_pdf_attempt') {
      if (now - (R._lastPrintLogMs || 0) < 1500) return;
      R._lastPrintLogMs = now;
    }
    if (eventType === 'context_menu_attempt') {
      if (now - (R._lastCtxLogMs || 0) < 2000) return;
      R._lastCtxLogMs = now;
    }

    R.tabSwitchCount = (R.tabSwitchCount || 0) + 1;
    const qIndex = R.type === 'live' ? getLiveDisplayIndex(R) : (R.currentIndex || 0);
    const flagObj = { type: eventType, at: new Date().toISOString(), qIndex };
    if (!Array.isArray(R.suspiciousLog)) R.suspiciousLog = [];
    R.suspiciousLog.push(flagObj);
    if (activeExam) {
      persistExamAutosave();
      const swPill = document.getElementById('examSwitchesPill');
      if (swPill) {
        swPill.textContent = `Flags: ${R.tabSwitchCount}`;
        swPill.style.display = 'inline-flex';
      }
    }
    if (activeLive && FB.db && !R.isSimulated) {
      const nextCount = R.tabSwitchCount;
      // Serialize Firestore proctor writes so rapid flags (e.g. screenshot + blur) never overwrite each other
      R._proctorQueue = (R._proctorQueue || Promise.resolve())
        .then(() => FB.reportLiveProctorEvent(R.code, R.uid, flagObj, nextCount))
        .catch(() => {});
    }
    const labelMap = {
      app_backgrounded: 'App moved to background',
      tab_hidden: 'Tab switched / backgrounded',
      window_blur: 'Left quiz window',
      screenshot_attempt: 'Screenshot attempt detected',
      print_or_pdf_attempt: 'Print / PDF attempt detected',
      context_menu_attempt: 'Right-click / long-press blocked',
      devtools_shortcut: 'DevTools shortcut detected',
      fullscreen_exit: 'Exited fullscreen',
      copy_attempt: 'Copy attempt detected',
      paste_attempt: 'Paste attempt detected'
    };
    const label = labelMap[eventType] || eventType.replace(/_/g, ' ');
    root.showToast(`Integrity notice: ${label} (${R.tabSwitchCount}).`);
  }

  function onRunnerFullscreenChange() {
    if (!isFullscreenSupported()) return;
    const R = S.runner;
    if (!R) return;
    const activeExam = R.type === 'exam' && R.phase === 'active';
    const activeLive = R.type === 'live' && R.session?.status === 'active';
    if ((activeExam || activeLive) && !isFullscreenActive()) {
      R.fullscreenExitCount = (R.fullscreenExitCount || 0) + 1;
      recordIntegrityViolation('fullscreen_exit');
    }
    if (R.type === 'exam') renderExamRunnerOverlay();
    else if (R.type === 'live') renderLiveParticipantOverlay();
  }

  function onRunnerWindowBlur() {
    const R = S.runner;
    if (!R) return;
    const activeExam = R.type === 'exam' && R.phase === 'active';
    const activeLive = R.type === 'live' && R.session?.status === 'active';
    if (!activeExam && !activeLive) return;
    recordIntegrityViolation('window_blur');
    showPrivacyShield('background');
  }

  function onRunnerWindowFocus() {
    const R = S.runner;
    if (!R) return;
    if (R._backgroundedAtMs) {
      const awaySec = Math.round((Date.now() - R._backgroundedAtMs) / 1000);
      R._backgroundedAtMs = null;
      if (awaySec >= 2) {
        root.showToast(`Returned after ${awaySec}s away — activity logged.`);
      }
    }
    // Keep screenshot warning visible until the user taps Return so it cannot flash away instantly
    if (R._shieldReason !== 'screenshot') {
      hidePrivacyShield();
    }
  }

  function onRunnerPageHide() {
    const R = S.runner;
    if (!R) return;
    const activeExam = R.type === 'exam' && R.phase === 'active';
    const activeLive = R.type === 'live' && R.session?.status === 'active';
    if (!activeExam && !activeLive) return;
    recordIntegrityViolation('app_backgrounded');
    showPrivacyShield('background');
  }

  function onRunnerCopyPaste(e) {
    const R = S.runner;
    if (!R) return;
    const activeExam = R.type === 'exam' && R.phase === 'active';
    const activeLive = R.type === 'live' && R.session?.status === 'active';
    if (!activeExam && !activeLive) return;
    const evtType = String(e?.type || '');
    const isPaste = evtType === 'paste';
    const allowInputPaste = isPaste && isEditableTarget(e?.target);
    if (!allowInputPaste) {
      if (typeof e?.preventDefault === 'function') e.preventDefault();
      if (typeof e?.stopPropagation === 'function') e.stopPropagation();
      if ((evtType === 'copy' || evtType === 'cut') && e?.clipboardData && typeof e.clipboardData.setData === 'function') {
        try { e.clipboardData.setData('text/plain', ''); } catch {}
      }
      if (!isPaste) {
        try { window.getSelection?.()?.removeAllRanges?.(); } catch {}
      }
    }
    recordIntegrityViolation(isPaste ? 'paste_attempt' : 'copy_attempt');
  }

  function setHudRoomPill(code) {
    const pill = document.getElementById('hudRoomPill');
    if (!pill) return;
    if (code) {
      pill.textContent = `ROOM · ${String(code).toUpperCase()}`;
      pill.style.display = 'inline-flex';
    } else {
      pill.style.display = 'none';
    }
  }

  function cleanupRunner(opts = {}) {
    if (liveUnsubRunnerRoom) { liveUnsubRunnerRoom(); liveUnsubRunnerRoom = null; }
    if (liveUnsubRunnerPlayers) { liveUnsubRunnerPlayers(); liveUnsubRunnerPlayers = null; }
    if (liveUnsubRunnerGrade) { liveUnsubRunnerGrade(); liveUnsubRunnerGrade = null; }
    clearInterval(runnerTimerHandle);
    clearInterval(countdownHandle);
    clearTimeout(examAutosaveTimer);
    examAutosaveTimer = null;
    if (S.runner?._autoNextTimer) {
      clearTimeout(S.runner._autoNextTimer);
      S.runner._autoNextTimer = null;
    }
    if (S.runner?._shieldAutoTimer) {
      clearTimeout(S.runner._shieldAutoTimer);
      S.runner._shieldAutoTimer = null;
    }
    hidePrivacyShield();
    detachRunnerIntegrityListeners();
    try { localStorage.removeItem(LIVE_PARTICIPANT_STORAGE_KEY); } catch {}
    if (!opts.keepFullscreen) exitTestFullscreen();
    setHudRoomPill(null);
    S.runner = null;
    const ov = document.getElementById('runnerOverlay');
    if (ov) { ov.style.display = 'none'; ov.innerHTML = ''; }
    document.body.classList.remove('scroll-locked');
  }

  function buildBotCompetitors() {
    const names = [
      { uid: 'bot_valkyrie', name: 'Valkyrie', level: 12 },
      { uid: 'bot_jett', name: 'Jett_X', level: 9 },
      { uid: 'bot_cipher', name: 'Cipher-9', level: 7 }
    ];
    return names.map(b => ({
      uid: b.uid,
      name: b.name,
      displayName: b.name,
      level: b.level,
      isReady: true,
      isBot: true,
      score: 0,
      streak: 0,
      bestStreak: 0,
      correctCount: 0,
      avatarConfig: Av ? Av.generateBotAvatarConfig(b.name) : null
    }));
  }

  function buildShuffledLiveQuestions(rawQs, quiz, resumeOpts = null) {
    const src = Array.isArray(rawQs) ? rawQs : [];
    const byId = new Map(src.map((q, origIdx) => [q.id, { q, origIdx }]));
    if (resumeOpts && Array.isArray(resumeOpts.questionOrder) && resumeOpts.questionOrder.length) {
      const questions = [];
      const origIdxByViewIdx = [];
      resumeOpts.questionOrder.forEach(qId => {
        const entry = byId.get(qId);
        if (!entry) return;
        const optOrder = resumeOpts.optionOrders?.[qId];
        let qCopy = entry.q;
        if (Array.isArray(optOrder) && optOrder.length && Array.isArray(entry.q.options)) {
          const optMap = new Map(entry.q.options.map(o => [o.id, o]));
          const reordered = optOrder.map(id => optMap.get(id)).filter(Boolean);
          entry.q.options.forEach(o => { if (!reordered.includes(o)) reordered.push(o); });
          qCopy = { ...entry.q, options: reordered };
        }
        questions.push(qCopy);
        origIdxByViewIdx.push(entry.origIdx);
      });
      if (questions.length === src.length) {
        return { questions, origIdxByViewIdx };
      }
    }
    const indexed = src.map((q, origIdx) => ({ q, origIdx }));
    const ordered = quiz?.shuffleQuestions
      ? (typeof E.cryptoShuffleArray === 'function' ? E.cryptoShuffleArray(indexed) : E.deterministicShuffle(indexed, `${quiz.id}_${Date.now()}_${Math.random()}`))
      : indexed;
    const questions = ordered.map(({ q }) => quiz?.shuffleOptions && typeof E.shuffleQuestionOptions === 'function'
      ? E.shuffleQuestionOptions(q, null)
      : q);
    const origIdxByViewIdx = ordered.map(({ origIdx }) => origIdx);
    return { questions, origIdxByViewIdx };
  }

  function hydrateLiveAnswersFromDoc(R, participantDoc) {
    if (!R || !participantDoc || !participantDoc.answers || typeof participantDoc.answers !== 'object') return;
    if (!R.answersByIdx) R.answersByIdx = {};
    if (!R.liveFeedbackByIdx) R.liveFeedbackByIdx = {};
    if (!R.livePointsByIdx) R.livePointsByIdx = {};
    let hydratedAny = false;
    let runningStreak = 0;
    let bestStreak = 0;
    let runningScore = 0;
    const origToView = new Map();
    (R.liveOrigIdxByViewIdx || []).forEach((origIdx, vIdx) => origToView.set(origIdx, vIdx));
    R.questions.forEach((q, vIdx) => {
      if (R.answersByIdx[vIdx]) {
        const fb = R.liveFeedbackByIdx[vIdx];
        if (fb) {
          if (fb.isCorrect) { runningStreak += 1; bestStreak = Math.max(bestStreak, runningStreak); }
          else runningStreak = 0;
        }
        runningScore += Number(R.livePointsByIdx[vIdx]?.points) || 0;
        return;
      }
      const origIdx = R.liveOrigIdxByViewIdx?.[vIdx] ?? vIdx;
      const savedEntry = participantDoc.answers[origIdx] ?? participantDoc.answers[String(origIdx)];
      if (!savedEntry || !savedEntry.answer) return;
      const ans = savedEntry.answer;
      const choice = ans.type === 'true_false' ? Boolean(ans.value) : (ans.optionId ?? null);
      R.answersByIdx[vIdx] = { choice, answerObj: ans };
      hydratedAny = true;
      const key = getAnswerKeyForQuestion(R, q, vIdx);
      if (key) {
        const g = E.gradeQuestion({ ...q, answerKey: key }, ans);
        const isCorrect = Boolean(g.isCorrect);
        let mult = 1;
        let pts = 0;
        if (isCorrect) {
          runningStreak += 1;
          bestStreak = Math.max(bestStreak, runningStreak);
          mult = runningStreak >= 4 ? 3 : runningStreak >= 3 ? 2 : runningStreak >= 2 ? 1.5 : 1;
          const elMs = Number(savedEntry.elapsedMs) || 0;
          pts = Math.round((1000 + Math.max(0, 500 - Math.round(elMs / 25))) * mult);
          runningScore += pts;
        } else {
          runningStreak = 0;
        }
        R.liveFeedbackByIdx[vIdx] = { answerKey: key, isCorrect };
        R.livePointsByIdx[vIdx] = { points: pts, isCorrect, mult };
      }
    });
    if (hydratedAny) {
      R.liveStreak = runningStreak;
      R.liveBestStreak = Math.max(Number(R.liveBestStreak) || 0, bestStreak);
      R.liveScoreLocal = Math.max(Number(R.liveScoreLocal) || 0, runningScore);
    }
  }

  function pauseAndExitLiveQuiz() {
    const R = S.runner;
    if (!R || R.type !== 'live') return;
    const key = root.PAUSED_LIVE_KEY || 'quizpilot_paused_live_v1';
    const optionOrders = {};
    (R.questions || []).forEach(q => {
      if (q && Array.isArray(q.options) && q.options.length > 1) {
        optionOrders[q.id] = q.options.map(o => o.id);
      }
    });
    try {
      localStorage.setItem(key, JSON.stringify({
        code: R.code,
        quizId: R.quiz?.id || null,
        quizTitle: R.session?.title || R.quiz?.title || R.code,
        playerName: R.playerName,
        uid: R.uid,
        viewIndex: getLiveDisplayIndex(R),
        answersByIdx: R.answersByIdx || {},
        skippedByIdx: R.skippedByIdx || {},
        liveFeedbackByIdx: R.liveFeedbackByIdx || {},
        livePointsByIdx: R.livePointsByIdx || {},
        liveStreak: Number(R.liveStreak) || 0,
        liveBestStreak: Number(R.liveBestStreak) || 0,
        liveScoreLocal: Number(R.liveScoreLocal) || 0,
        questionOrder: (R.questions || []).map(q => q.id),
        optionOrders,
        pausedAtMs: Date.now()
      }));
    } catch {}
    cleanupRunner();
    if (typeof root.renderCurrentView === 'function') root.renderCurrentView();
    root.showToast('Live quiz paused & saved! Resume anytime from Home or Join.');
  }

  async function resumePausedLiveQuiz() {
    const key = root.PAUSED_LIVE_KEY || 'quizpilot_paused_live_v1';
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(key) || 'null'); } catch {}
    if (!saved || !saved.code) return root.showToast('No paused live quiz found.');
    enterTestFullscreen();
    showCreatingBufferPrompt(`Resuming ${saved.code}...`, 'Restoring your answers, streak, and question order.');
    try {
      const found = await FB.lookupQuizByPin(saved.code);
      hideCreatingBufferPrompt();
      if (!found || !found.quiz) {
        exitTestFullscreen();
        return root.showAppPrompt({ title: 'Room Unavailable', message: `Could not find quiz room ${saved.code}. It may have been closed or deleted.` });
      }
      if (found.liveSession?.status === 'ended') {
        try { localStorage.removeItem(key); } catch {}
        exitTestFullscreen();
        return root.showAppPrompt({ title: 'Live Quiz Ended', message: `Room ${saved.code} has already ended.` });
      }
      return startLiveParticipantRunner(found.quiz, found.liveSession, saved.code, saved.playerName || resolveConfiguredNickname(), saved);
    } catch (err) {
      hideCreatingBufferPrompt();
      exitTestFullscreen();
      return root.showAppPrompt({ title: 'Could Not Resume', message: err?.message || 'Failed to reconnect to the quiz room.' });
    }
  }

  async function startLiveParticipantRunner(quiz, initialLiveSession, code, playerName, resumeOpts = null, runOpts = {}) {
    cleanupRunner({ keepFullscreen: true });
    const isReattempt = Boolean(runOpts?.isReattempt);
    const user = await FB.ensureAnonymousGuest(playerName);
    const uid = user.uid;
    const myLevel = root.getPlayerLevelInfo ? root.getPlayerLevelInfo(S.profile?.xp || 0).level : 1;
    const myAvatar = S.profile?.avatarConfig || (Av ? Av.loadLocalAvatarConfig() : null);

    // Local simulated solo/scrimmage mode when offline or launched locally without active Firestore room
    const isSimulated = Boolean(!FB.db || !initialLiveSession || quiz._localKeys);
    const liveSession = initialLiveSession || await FB.createOrResetLiveSession(quiz, uid, playerName, 'timed', {
      hostAvatarConfig: myAvatar,
      hostLevel: myLevel
    });

    const { questions: shuffledQs, origIdxByViewIdx } = buildShuffledLiveQuestions(quiz.questions || [], quiz, isReattempt ? null : resumeOpts);

    setHudRoomPill(quiz.joinCode || null);
    S.runner = {
      type: 'live',
      code,
      uid,
      playerName,
      myLevel,
      myReady: false,
      countdownValue: null,
      quiz,
      session: liveSession,
      remotePlayers: {},
      myGrade: { score: 0, streak: 0, bestStreak: 0, rank: 1, correctCount: 0 },
      questions: shuffledQs,
      liveOrigIdxByViewIdx: origIdxByViewIdx,
      viewIndex: isReattempt
        ? 0
        : (resumeOpts && Number.isInteger(resumeOpts.viewIndex)
          ? Math.max(0, Math.min(Math.max(0, shuffledQs.length - 1), resumeOpts.viewIndex))
          : (Number(liveSession?.currentQuestionIndex) || 0)),
      answersByIdx: (!isReattempt && resumeOpts?.answersByIdx) ? { ...resumeOpts.answersByIdx } : {},
      skippedByIdx: (!isReattempt && resumeOpts?.skippedByIdx) ? { ...resumeOpts.skippedByIdx } : {},
      liveFeedbackByIdx: (!isReattempt && resumeOpts?.liveFeedbackByIdx) ? { ...resumeOpts.liveFeedbackByIdx } : {},
      livePointsByIdx: (!isReattempt && resumeOpts?.livePointsByIdx) ? { ...resumeOpts.livePointsByIdx } : {},
      liveStreak: isReattempt ? 0 : (Number(resumeOpts?.liveStreak) || 0),
      liveBestStreak: isReattempt ? 0 : (Number(resumeOpts?.liveBestStreak) || 0),
      liveScoreLocal: isReattempt ? 0 : (Number(resumeOpts?.liveScoreLocal) || 0),
      reviewKeys: null,
      liveFinished: false,
      liveReviewOpen: false,
      showAttemptSummary: false,
      showAnswerReview: false,
      _xpRecorded: false,
      _liveXpRecorded: false,
      _matchTimeExpired: false,
      _liveUserNavigated: Boolean(resumeOpts || isReattempt),
      localSubmittedIdx: -1,
      selectedChoice: null,
      prevXpBeforeMatch: S.profile?.xp || 0,
      lastXpAwarded: 0,
      isSimulated,
      bots: isSimulated ? buildBotCompetitors() : []
    };

    if (!isSimulated) {
      try { localStorage.setItem(LIVE_PARTICIPANT_STORAGE_KEY, JSON.stringify({ code, playerName })); } catch {}
    }
    const keysPromise = ensureRunnerReviewKeys(S.runner);
    if (!isSimulated && FB.db) {
      const existingDoc = (!isReattempt && typeof FB.fetchLiveParticipantDoc === 'function')
        ? await FB.fetchLiveParticipantDoc(code, uid).catch(() => null)
        : null;
      await FB.joinLiveSessionAsParticipant(code, playerName, uid, {
        avatarConfig: myAvatar,
        level: myLevel,
        isReady: false
      }).catch(() => {});
      if (isReattempt && typeof FB.resetLiveParticipantAnswers === 'function') {
        await FB.resetLiveParticipantAnswers(code, uid).catch(() => {});
      } else if (!isReattempt && existingDoc?.answers && Object.keys(existingDoc.answers).length) {
        await keysPromise.catch(() => null);
        if (S.runner?.code === code) hydrateLiveAnswersFromDoc(S.runner, existingDoc);
      }

      liveUnsubRunnerRoom = FB.db.collection('liveSessions').doc(code).onSnapshot(snap => {
        if (!snap.exists || !S.runner) return;
        const next = snap.data();
        const prevIdx = S.runner.session.currentQuestionIndex;
        const prevStatus = S.runner.session.status;
        S.runner.session = next;
        if (next.currentQuestionIndex !== prevIdx) {
          S.runner.localSubmittedIdx = -1;
          lastUrgentTickSec = -1;
          if (!S.runner._liveUserNavigated || prevStatus === 'lobby' || next.status === 'revealed') {
            S.runner.viewIndex = Number(next.currentQuestionIndex) || 0;
            const savedAtIdx = S.runner.answersByIdx?.[S.runner.viewIndex];
            S.runner.selectedChoice = savedAtIdx ? savedAtIdx.choice : null;
          }
        }
        if (prevStatus === 'lobby' && next.status === 'active') {
          triggerLaunchCountdownUi(() => renderLiveParticipantOverlay());
          return;
        }
        if (next.status === 'ended' && prevStatus !== 'ended') {
          recordXpAndAttemptAfterLiveMatch(S.runner);
        }
        if (prevStatus === 'active' && next.status === 'active' && next.currentQuestionIndex === prevIdx) {
          updateLiveHudStatsDom(S.runner);
          return;
        }
        renderLiveParticipantOverlay();
      });

      liveUnsubRunnerPlayers = FB.db.collection('liveSessions').doc(code).collection('roster').onSnapshot(snap => {
        if (!S.runner) return;
        const map = {};
        snap.docs.forEach(d => { map[d.id] = d.data(); });
        S.runner.remotePlayers = map;
        if (S.runner.session?.status === 'active' && !S.runner.liveFinished && !S.runner.liveReviewOpen) {
          updateLiveHudStatsDom(S.runner);
          return;
        }
        renderLiveParticipantOverlay();
      });

      liveUnsubRunnerGrade = FB.db.collection('liveSessions').doc(code).collection('grades').doc(uid).onSnapshot(snap => {
        if (snap.exists && S.runner) {
          S.runner.myGrade = snap.data();
          if (S.runner.session?.status === 'active' && !S.runner.liveFinished && !S.runner.liveReviewOpen) {
            updateLiveHudStatsDom(S.runner);
            return;
          }
          renderLiveParticipantOverlay();
        }
      });
    }

    document.body.classList.add('scroll-locked');
    const ov = document.getElementById('runnerOverlay');
    ov.style.display = 'flex';
    attachRunnerIntegrityListeners();
    clearInterval(runnerTimerHandle);
    runnerTimerHandle = setInterval(() => {
      if (S.runner?.type === 'live' && S.runner.session.status === 'active' && S.runner.countdownValue === null) {
        updateLiveRunnerTimerDom();
      }
    }, 250);
    renderLiveParticipantOverlay();
  }

  async function toggleLiveReadyState() {
    const R = S.runner;
    if (!R || R.type !== 'live') return;
    R.myReady = !R.myReady;
    if (R.myReady) enterTestFullscreen();
    if (Sfx) (R.myReady ? Sfx.readyLockIn() : Sfx.unready());
    if (!R.isSimulated && FB.db) {
      await FB.updateLiveParticipantState(R.code, R.uid, {
        isReady: R.myReady,
        avatarConfig: S.profile?.avatarConfig || (Av ? Av.loadLocalAvatarConfig() : null),
        level: R.myLevel
      }).catch(() => {});
    }
    renderLiveParticipantOverlay();
  }

  function triggerLaunchCountdownUi(onComplete) {
    const R = S.runner;
    if (!R) return;
    clearInterval(countdownHandle);
    let count = 3;
    R.countdownValue = count;
    if (Sfx) Sfx.countdownBeep(count);
    renderLiveParticipantOverlay();

    countdownHandle = setInterval(() => {
      if (!S.runner) return clearInterval(countdownHandle);
      count -= 1;
      R.countdownValue = count;
      if (Sfx) Sfx.countdownBeep(count);
      if (count <= 0) {
        renderLiveParticipantOverlay();
        setTimeout(() => {
          clearInterval(countdownHandle);
          if (!S.runner) return;
          R.countdownValue = null;
          onComplete();
        }, 550);
      } else {
        renderLiveParticipantOverlay();
      }
    }, 850);
  }

  function launchSimulatedSquadCountdown() {
    const R = S.runner;
    if (!R || !R.isSimulated) return;
    enterTestFullscreen();
    if (!R.myReady) {
      R.myReady = true;
      if (Sfx) Sfx.readyLockIn();
    }
    triggerLaunchCountdownUi(() => advanceSimulatedLiveDemo('start'));
  }

  function renderFlameSvg(streak) {
    const n = Number(streak) || 0;
    const outer = n >= 3 ? '#FF5722' : n >= 1 ? '#F59E0B' : 'currentColor';
    const inner = n >= 3 ? '#FDE047' : n >= 1 ? '#FEF08A' : 'none';
    return `<svg class="flame-svg" width="14" height="14" viewBox="0 0 24 24" fill="${outer}" aria-hidden="true"><path d="M12.5 2.2c.4 2.8-1 4.6-2.4 6.2-1.5 1.8-2.9 3.4-2.9 6.1 0 3.1 2.4 5.5 5.6 5.5s5.6-2.4 5.6-5.5c0-2.5-1.3-4.6-2.7-6.1-.4 1.3-1.2 2.1-2.1 2.5.4-3.1-.4-6.4-1.1-8.7z"/>${inner !== 'none' ? `<path d="M12.2 12.2c-.8 1.2-1.6 2-1.6 3.4 0 1.3 1 2.3 2.2 2.3s2.2-1 2.2-2.3c0-1.5-1.1-2.6-2.8-3.4z" fill="${inner}"/>` : ''}</svg>`;
  }

  function formatStreakMult(streak) {
    const s = Number(streak) || 0;
    return s >= 4 ? '3×' : s >= 3 ? '2×' : s >= 2 ? '1.5×' : '';
  }

  function getRunnerCurrentStreak(R) {
    if (!R) return 0;
    if (R.type === 'live') {
      if (R.isSimulated) return Number(R.myGrade?.streak) || 0;
      return Number(R.liveStreak ?? R.myGrade?.streak) || 0;
    }
    return Number(R.localStreak) || 0;
  }

  function renderStreakPillHtml(id, streak, showMult = false) {
    const n = Number(streak) || 0;
    const stateCls = n >= 3 ? 'is-hot' : n >= 1 ? 'is-warm' : 'is-zero';
    const mult = showMult ? formatStreakMult(n) : '';
    return `<span id="${id}" class="runner-streak-pill ${stateCls}" title="Current streak: ${n}" aria-label="Streak ${n}">${renderFlameSvg(n)}<span class="streak-count">${n}</span>${mult ? `<span class="streak-mult">${mult}</span>` : ''}</span>`;
  }

  function updateRunnerStreakDom(R) {
    if (!R) return;
    const isLive = R.type === 'live';
    const el = document.getElementById(isLive ? 'liveStreakPill' : 'examStreakPill');
    if (!el) return;
    const n = getRunnerCurrentStreak(R);
    el.className = `runner-streak-pill ${n >= 3 ? 'is-hot' : n >= 1 ? 'is-warm' : 'is-zero'}`;
    el.setAttribute('title', `Current streak: ${n}`);
    el.setAttribute('aria-label', `Streak ${n}`);
    const mult = isLive ? formatStreakMult(n) : '';
    el.innerHTML = `${renderFlameSvg(n)}<span class="streak-count">${n}</span>${mult ? `<span class="streak-mult">${mult}</span>` : ''}`;
  }

  function renderQuestionPointsPillHtml(id, info, isLive = false) {
    if (!info) return `<span id="${id}" class="runner-pts-pill" style="display:none;"></span>`;
    const pts = Number(info.points) || 0;
    const isCorrect = Boolean(info.isCorrect);
    const cls = isCorrect ? 'is-correct' : 'is-wrong';
    const sign = pts > 0 ? '+' : '';
    const unit = isLive ? 'PTS' : (Math.abs(pts) === 1 ? 'pt' : 'pts');
    const multTag = (isLive && isCorrect && info.mult && info.mult > 1) ? ` <span class="pts-mult">${info.mult}×</span>` : '';
    const icon = isCorrect ? '✓' : '✕';
    return `<span id="${id}" class="runner-pts-pill ${cls} is-pop">${icon} ${sign}${pts} ${unit}${multTag}</span>`;
  }

  function updateLiveHudStatsDom(R) {
    if (!R || R.type !== 'live' || !R.session) return;
    const st = R.session;
    const streak = getRunnerCurrentStreak(R);
    const displayScore = R.isSimulated
      ? (R.myGrade?.score || 0)
      : Math.max(Number(R.myGrade?.score) || 0, Number(R.liveScoreLocal) || 0);
    const liveRank = R.myGrade?.rank || ((st.leaderboard || []).findIndex(x => x.uid === R.uid) + 1) || 1;
    const nameEl = document.getElementById('liveHudPlayerName');
    const scoreEl = document.getElementById('liveHudPlayerScore');
    if (nameEl) nameEl.textContent = `#${liveRank} ${R.playerName}`;
    if (scoreEl) {
      const mult = formatStreakMult(streak);
      scoreEl.innerHTML = `<span>${displayScore} PTS</span>${mult ? `<span class="game-pill pill-warn" style="padding:1px 6px; font-size:0.64rem;">${mult} 🔥</span>` : ''}`;
    }
    updateRunnerStreakDom(R);
  }

  function updateLiveRunnerTimerDom() {
    const R = S.runner;
    if (!R || !R.session) return;
    const totalMin = Number(R.session.durationMinutes ?? R.quiz?.durationMinutes ?? 15);
    const txt = document.getElementById('liveTimerText');
    if (totalMin === 0) {
      if (txt) {
        txt.textContent = '∞ Unlimited';
        txt.style.color = 'var(--mint)';
      }
      return;
    }

    const durSec = Math.max(10, totalMin * 60);
    const startMs = R.session.matchStartedAtMs || R.session.questionStartedAtMs || Date.now();
    const elapsed = (Date.now() - startMs) / 1000;
    const rem = Math.max(0, Math.ceil(durSec - elapsed));
    if (txt) {
      const m = Math.floor(rem / 60);
      const s = rem % 60;
      txt.textContent = `⏱ ${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
      txt.style.color = rem <= 30 ? 'var(--wrong)' : 'var(--marigold)';
    }
    if (rem > 0 && rem <= 5 && rem !== lastUrgentTickSec) {
      lastUrgentTickSec = rem;
      if (Sfx) Sfx.tickUrgent();
    }
    if (rem <= 0 && !R._matchTimeExpired && R.session.status !== 'ended') {
      R._matchTimeExpired = true;
      R.session.status = 'ended';
      if (R.isSimulated) {
        R.session.leaderboard = buildSimLeaderboard(R);
      } else if (!Array.isArray(R.session.leaderboard) || !R.session.leaderboard.length) {
        const myAv = S.profile?.avatarConfig || (Av ? Av.loadLocalAvatarConfig() : null);
        R.session.leaderboard = toPublicLeaderboardEntries([{
          uid: R.uid,
          name: R.playerName,
          score: R.myGrade?.score || 0,
          avatarConfig: myAv,
          level: R.myLevel || 1
        }]);
      }
      recordXpAndAttemptAfterLiveMatch(R);
      if (Sfx) Sfx.podium();
      if (AI && typeof AI.launchConfetti === 'function') AI.launchConfetti(2800);
      root.showToast('Total quiz time completed! Showing leaderboard.');
      renderLiveParticipantOverlay();
    }
  }

  function advanceSimulatedLiveDemo(step) {
    const R = S.runner;
    if (!R || !R.isSimulated) return;
    const st = R.session;
    if (step === 'start') {
      st.status = 'active';
      st.currentQuestionIndex = 0;
      st.currentQuestion = R.quiz.questions[0];
      st.matchStartedAtMs = Date.now();
      st.questionStartedAtMs = Date.now();
      st.revealedAnswerKey = null;
      R._matchTimeExpired = false;
      lastUrgentTickSec = -1;
    } else if (step === 'next') {
      const next = st.currentQuestionIndex + 1;
      if (next >= R.quiz.questions.length) {
        st.status = 'ended';
        st.leaderboard = buildSimLeaderboard(R);
        recordXpAndAttemptAfterLiveMatch(R);
      } else {
        st.status = 'active';
        st.currentQuestionIndex = next;
        st.currentQuestion = R.quiz.questions[next];
        st.questionStartedAtMs = Date.now();
        st.revealedAnswerKey = null;
        R.localSubmittedIdx = -1;
        R.selectedChoice = null;
        lastUrgentTickSec = -1;
      }
    } else if (step === 'lobby') {
      st.status = 'lobby';
      st.currentQuestionIndex = 0;
      R.localSubmittedIdx = -1;
      R.selectedChoice = null;
      R.myGrade = { score: 0, streak: 0, bestStreak: 0, rank: 1, correctCount: 0 };
      R.bots.forEach(b => { b.score = 0; b.streak = 0; b.bestStreak = 0; b.correctCount = 0; });
    }
    renderLiveParticipantOverlay();
  }

  function buildSimLeaderboard(R) {
    const myAv = S.profile?.avatarConfig || (Av ? Av.loadLocalAvatarConfig() : null);
    const list = [
      {
        uid: R.uid,
        name: R.playerName,
        score: R.myGrade.score || 0,
        correctCount: R.myGrade.correctCount || 0,
        avatarConfig: myAv,
        level: R.myLevel || 1
      },
      ...R.bots.map(b => ({
        uid: b.uid,
        name: b.name,
        score: b.score || 0,
        correctCount: b.correctCount || 0,
        avatarConfig: b.avatarConfig,
        level: b.level || 1
      }))
    ].sort((a, b) => b.score - a.score || b.correctCount - a.correctCount);
    return toPublicLeaderboardEntries(list);
  }

  async function recordXpAndAttemptAfterLiveMatch(R) {
    if (R._xpRecorded) return;
    R._xpRecorded = true;
    const prevXp = S.profile?.xp || 0;
    R.prevXpBeforeMatch = prevXp;
    const localPtsList = Object.values(R.livePointsByIdx || {});
    const localCorrectCount = localPtsList.filter(x => x && x.isCorrect).length;
    const bestScore = R.isSimulated
      ? (Number(R.myGrade?.score) || 0)
      : Math.max(Number(R.myGrade?.score) || 0, Number(R.liveScoreLocal) || 0);
    const bestCorrectCount = R.isSimulated
      ? (Number(R.myGrade?.correctCount) || 0)
      : Math.max(Number(R.myGrade?.correctCount) || 0, localCorrectCount);
    const bestStreakVal = R.isSimulated
      ? (Number(R.myGrade?.bestStreak || R.myGrade?.streak) || 0)
      : Math.max(Number(R.myGrade?.bestStreak) || 0, Number(R.liveBestStreak) || 0);
    const earnedXp = Math.max(60, Math.round(bestScore / 14) + bestCorrectCount * 20);
    R.lastXpAwarded = earnedXp;

    const totalQ = R.session?.totalQuestions || (R.quiz?.questions || []).length || 1;
    const answeredCount = Object.keys(R.answersByIdx || {}).length;
    const accPct = Math.round((bestCorrectCount / totalQ) * 100);
    const savedAtt = await FB.saveAttempt({
      quizId: R.quiz?.id || 'live_match',
      quizTitle: R.quiz?.title || 'Live Match',
      ownerUid: R.quiz?.ownerUid || R.uid,
      participantUid: R.uid,
      participantName: R.playerName,
      isGuest: !S.user || S.user.isAnonymous,
      mode: 'live',
      status: 'graded',
      score: bestScore,
      rawScore: bestScore,
      maxScore: Math.max(1000, totalQ * 1500),
      accuracyPct: accPct,
      correctCount: bestCorrectCount,
      incorrectCount: Math.max(0, answeredCount - bestCorrectCount),
      unansweredCount: Math.max(0, totalQ - answeredCount),
      passed: accPct >= (R.quiz?.passingPercent || 50),
      durationSec: Math.max(1, Math.round((Date.now() - (R.session?.matchStartedAtMs || Date.now())) / 1000))
    }).catch(() => null);
    if (savedAtt) {
      S.workspace.attempts = [savedAtt, ...(S.workspace.attempts || []).filter(a => a.id !== savedAtt.id)];
    }
    try { localStorage.removeItem(root.PAUSED_LIVE_KEY || 'quizpilot_paused_live_v1'); } catch {}

    const oldLv = root.getPlayerLevelInfo ? root.getPlayerLevelInfo(prevXp).level : Math.floor(prevXp / 500) + 1;
    S.profile.xp = prevXp + earnedXp;
    const newLv = root.getPlayerLevelInfo ? root.getPlayerLevelInfo(S.profile.xp).level : Math.floor(S.profile.xp / 500) + 1;
    S.profile.streak = Math.max(S.profile.streak || 0, bestStreakVal);

    if (S.user && !S.user.isAnonymous) {
      await FB.updateUserProfile(S.user.uid, { xp: S.profile.xp, streak: S.profile.streak }).catch(() => {});
    }
    root.updateHud();

    if (newLv > oldLv && Sfx) Sfx.levelUp();
    else if (Sfx) Sfx.podium();
    AI.launchConfetti(2800);
  }

  function getLiveDisplayIndex(R) {
    const st = R?.session;
    if (!st) return 0;
    const total = Math.max(1, (R.questions?.length || st.totalQuestions || 1));
    if (R.questions?.length && Number.isInteger(R.viewIndex)) {
      return Math.max(0, Math.min(total - 1, R.viewIndex));
    }
    return Math.max(0, Math.min(total - 1, Number(st.currentQuestionIndex) || 0));
  }

  function getLiveActiveQuestion(R) {
    const st = R?.session;
    if (!st) return null;
    const idx = getLiveDisplayIndex(R);
    if (R.questions?.length && R.questions[idx]) return R.questions[idx];
    return st.currentQuestion || null;
  }

  function getAnswerKeyForQuestion(R, q, idx) {
    if (!R || !q) return null;
    if (R.reviewKeys?.keysByQuestionId && R.reviewKeys.keysByQuestionId[q.id]) {
      return R.reviewKeys.keysByQuestionId[q.id];
    }
    if (Number.isInteger(idx) && R.quiz?._localKeys?.[idx]?.answerKey) {
      return R.quiz._localKeys[idx].answerKey;
    }
    if (Array.isArray(R.quiz?._localKeys)) {
      const hit = R.quiz._localKeys.find(x => x.id === q.id);
      if (hit?.answerKey) return hit.answerKey;
    }
    if (q.answerKey) return q.answerKey;
    return null;
  }

  async function ensureRunnerReviewKeys(R) {
    if (!R || !R.quiz) return null;
    if (R.reviewKeys?.keysByQuestionId) return R.reviewKeys;
    if (R._reviewKeysPromise) return R._reviewKeysPromise;
    const isOwner = Boolean(S.user && S.user.uid && S.user.uid === R.quiz.ownerUid);
    const canRead = R.mode === 'practice' || R.quiz.allowReview !== false || Boolean(R.quiz._localKeys) || isOwner;
    if (!canRead) return null;
    R._reviewKeysPromise = (async () => {
      try {
        let keyData = await FB.fetchReviewKeysForParticipant(R.quiz).catch(() => null);
        if (!keyData && isOwner && FB.loadQuizWithKeysForCreator) {
          const full = await FB.loadQuizWithKeysForCreator(R.quiz.id).catch(() => null);
          if (full?.fullQuestions?.length) {
            const keysByQuestionId = {};
            const explanationsByQuestionId = {};
            const shortRulesByQuestionId = {};
            full.fullQuestions.forEach(fq => {
              keysByQuestionId[fq.id] = fq.answerKey;
              explanationsByQuestionId[fq.id] = fq.explanationMd;
              if (fq.shortAnswerRules) shortRulesByQuestionId[fq.id] = fq.shortAnswerRules;
            });
            keyData = { keysByQuestionId, explanationsByQuestionId, shortRulesByQuestionId };
          }
        }
        if (keyData && S.runner === R) R.reviewKeys = keyData;
        return keyData;
      } finally {
        if (S.runner === R) R._reviewKeysPromise = null;
      }
    })();
    return R._reviewKeysPromise;
  }

  function applyInstantTileGlowClasses(grid, q, ansObj, answerKey) {
    if (!grid || !q || !answerKey) return;
    const tiles = grid.querySelectorAll('.arena-tile');
    tiles.forEach((tile, idx) => {
      tile.classList.remove('selected', 'is-correct', 'is-wrong', 'is-dimmed');
      const badge = tile.querySelector('.arena-key-badge');
      if (q.type === 'single_mcq') {
        const optId = tile.dataset.optId;
        const isCorrectOpt = optId === answerKey.correctOptionId;
        const isChosen = optId === ansObj?.optionId;
        if (isCorrectOpt) {
          tile.classList.add('is-correct');
          if (badge) badge.textContent = '✓';
        } else if (isChosen) {
          tile.classList.add('is-wrong');
          if (badge) badge.textContent = '✕';
        } else {
          tile.classList.add('is-dimmed');
          if (badge) badge.textContent = KEY_LETTERS[idx] || String(idx + 1);
        }
      } else if (q.type === 'true_false') {
        const tfVal = tile.dataset.tfVal;
        const isCorrectOpt = tfVal === String(answerKey.correctBoolean);
        const isChosen = tfVal === String(ansObj?.value);
        if (isCorrectOpt) {
          tile.classList.add('is-correct');
          if (badge) badge.textContent = '✓';
        } else if (isChosen) {
          tile.classList.add('is-wrong');
          if (badge) badge.textContent = '✕';
        } else {
          tile.classList.add('is-dimmed');
          if (badge) badge.textContent = KEY_LETTERS[idx] || String(idx + 1);
        }
      }
      tile.disabled = true;
    });
  }

  function scrollCurrentPalettePillIntoView(selector) {
    setTimeout(() => {
      try {
        const pill = document.querySelector(selector);
        if (pill && typeof pill.scrollIntoView === 'function') {
          pill.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
        }
      } catch {}
    }, 20);
  }

  function goToLiveQuestion(nextIdx) {
    const R = S.runner;
    if (!R || R.type !== 'live' || !R.questions?.length) return;
    if (R._autoNextTimer) {
      clearTimeout(R._autoNextTimer);
      R._autoNextTimer = null;
    }
    const clamped = Math.max(0, Math.min(R.questions.length - 1, Number(nextIdx) || 0));
    if (clamped === getLiveDisplayIndex(R)) return;
    R.viewIndex = clamped;
    R._liveUserNavigated = true;
    const saved = R.answersByIdx?.[clamped];
    R.selectedChoice = saved ? saved.choice : null;
    R.multiLiveSelection = new Set(saved?.answerObj?.optionIds || []);
    if (Sfx) Sfx.click();
    renderLiveParticipantOverlay();
    scrollCurrentPalettePillIntoView(`#runnerOverlay .palette-pill[data-live-q-idx="${clamped}"]`);
  }

  function skipLiveQuestion() {
    const R = S.runner;
    if (!R || R.type !== 'live' || !R.questions?.length) return;
    const idx = getLiveDisplayIndex(R);
    if (R.answersByIdx?.[idx]) {
      root.showToast('Question already answered — skip disabled.');
      return;
    }
    if (!R.skippedByIdx) R.skippedByIdx = {};
    R.skippedByIdx[idx] = true;
    if (Sfx) Sfx.click();
    if (idx < R.questions.length - 1) {
      goToLiveQuestion(idx + 1);
    } else {
      root.showToast('Skipped last question.');
      renderLiveParticipantOverlay();
    }
  }

  async function selectLiveTileAnswer(optionIdOrBool, explicitObj = null) {
    const R = S.runner;
    if (!R || R.session.status !== 'active') return;
    const qIdx = getLiveDisplayIndex(R);
    const hasLocalList = Boolean(R.questions?.length);
    const q = getLiveActiveQuestion(R);
    if (!q) return;
    if (!hasLocalList && R.localSubmittedIdx === qIdx) return;
    const elapsedMs = Date.now() - (R.session.questionStartedAtMs || Date.now());
    let answerObj = explicitObj;
    if (!answerObj) {
      if (q.type === 'true_false') answerObj = { type: 'true_false', value: Boolean(optionIdOrBool) };
      else if (q.type === 'single_mcq') answerObj = { type: 'single_mcq', optionId: String(optionIdOrBool) };
      else if (q.type === 'multi_mcq') {
        const picked = Array.from(R.multiLiveSelection || []);
        if (!picked.length) return root.showToast('Pick at least one option first.');
        answerObj = { type: 'multi_mcq', optionIds: picked };
      } else if (q.type === 'numeric') {
        const val = parseFloat(document.getElementById('liveNumInput')?.value);
        if (!Number.isFinite(val)) return root.showToast('Enter a valid number.');
        answerObj = { type: 'numeric', value: val };
      } else if (q.type === 'short_answer') {
        const txt = (document.getElementById('liveShortInput')?.value || '').trim();
        if (!txt) return root.showToast('Type your answer first.');
        answerObj = { type: 'short_answer', text: txt };
      } else return;
    }

    if (R.isSimulated) {
      // handled below
    } else if (hasLocalList && R.liveFeedbackByIdx?.[qIdx] && (q.type === 'single_mcq' || q.type === 'true_false')) {
      return;
    }
    R.selectedChoice = optionIdOrBool;
    R.localSubmittedIdx = qIdx;
    if (!R.answersByIdx) R.answersByIdx = {};
    R.answersByIdx[qIdx] = { choice: optionIdOrBool, answerObj };
    if (R.skippedByIdx) delete R.skippedByIdx[qIdx];

    if (!R.isSimulated && (q.type === 'single_mcq' || q.type === 'true_false')) {
      const instantKey = getAnswerKeyForQuestion(R, q, qIdx);
      if (instantKey) {
        const gLocal = E.gradeQuestion({ ...q, answerKey: instantKey }, answerObj);
        if (!R.liveFeedbackByIdx) R.liveFeedbackByIdx = {};
        if (!R.livePointsByIdx) R.livePointsByIdx = {};
        const isCorrect = Boolean(gLocal.isCorrect);
        let awardedPts = 0;
        let mult = 1;
        if (isCorrect) {
          R.liveStreak = (Number(R.liveStreak) || 0) + 1;
          R.liveBestStreak = Math.max(Number(R.liveBestStreak) || 0, R.liveStreak);
          mult = R.liveStreak >= 4 ? 3 : R.liveStreak >= 3 ? 2 : R.liveStreak >= 2 ? 1.5 : 1;
          awardedPts = Math.round((1000 + Math.max(0, 500 - Math.round(elapsedMs / 25))) * mult);
          R.liveScoreLocal = (Number(R.liveScoreLocal) || 0) + awardedPts;
          if (Sfx) Sfx.correct(R.liveStreak);
          spawnFloatingXpPopup(`+${awardedPts} PTS`);
        } else {
          R.liveStreak = 0;
          if (Sfx) Sfx.wrong();
        }
        R.liveFeedbackByIdx[qIdx] = { answerKey: instantKey, isCorrect };
        R.livePointsByIdx[qIdx] = { points: awardedPts, isCorrect, mult };
      } else if (Sfx) {
        Sfx.click();
      }
    } else if (Sfx) {
      Sfx.click();
    }

    if (R.isSimulated) {
      const fullQ = (R.quiz._localKeys || [])[qIdx] || q;
      const g = E.gradeQuestion(fullQ, answerObj);
      if (!R.livePointsByIdx) R.livePointsByIdx = {};
      if (g.isCorrect || g.awardedMarks > 0) {
        R.myGrade.streak = (R.myGrade.streak || 0) + 1;
        R.myGrade.bestStreak = Math.max(R.myGrade.bestStreak || 0, R.myGrade.streak);
        R.myGrade.correctCount = (R.myGrade.correctCount || 0) + 1;
        const mult = R.myGrade.streak >= 4 ? 3 : R.myGrade.streak >= 3 ? 2 : R.myGrade.streak >= 2 ? 1.5 : 1;
        const pts = Math.round((1000 + Math.max(0, 500 - Math.round(elapsedMs / 25))) * mult);
        R.myGrade.score = (R.myGrade.score || 0) + pts;
        R.myGrade.lastQuestionCorrect = true;
        R.myGrade.lastPointsDelta = pts;
        R.livePointsByIdx[qIdx] = { points: pts, isCorrect: true, mult };
        if (Sfx) Sfx.correct(R.myGrade.streak);
        spawnFloatingXpPopup(`+${pts} PTS`);
        if (R.myGrade.streak >= 3 && typeof AI.triggerVictoryBurst === 'function') AI.triggerVictoryBurst();
        else if (R.myGrade.streak >= 2) AI.launchConfetti(1400);
      } else {
        R.myGrade.streak = 0;
        R.myGrade.lastQuestionCorrect = false;
        R.myGrade.lastPointsDelta = 0;
        R.livePointsByIdx[qIdx] = { points: 0, isCorrect: false, mult: 1 };
        if (Sfx) Sfx.wrong();
      }
      R.bots.forEach(b => {
        if (Math.random() < 0.72) {
          b.correctCount = (b.correctCount || 0) + 1;
          b.streak = (b.streak || 0) + 1;
          b.bestStreak = Math.max(b.bestStreak || 0, b.streak);
          b.score += 950 + Math.floor(Math.random() * 550);
        } else {
          b.streak = 0;
        }
      });
      R.session.status = 'revealed';
      R.session.revealedAnswerKey = fullQ.answerKey;
      R.session.revealedExplanation = fullQ.explanationMd;
      R.session.leaderboard = buildSimLeaderboard(R);
    } else if (FB.db) {
      // Optimistic instant UI lock-in; sync to Firestore without blocking the user
      R.multiLiveSelection = new Set();
      renderLiveParticipantOverlay();
      const origQIdx = R.liveOrigIdxByViewIdx?.[qIdx] ?? qIdx;
      FB.submitLiveAnswerAsParticipant(R.code, R.uid, origQIdx, answerObj, elapsedMs).catch(err => {
        console.warn('Live answer sync warning:', err);
        root.showToast('Network slow — retrying answer sync...');
      });
      const totalQ = Math.max(1, R.questions?.length || R.session.totalQuestions || 1);
      if (hasLocalList && (q.type === 'single_mcq' || q.type === 'true_false') && qIdx < totalQ - 1) {
        const delayMs = R.liveFeedbackByIdx?.[qIdx] ? 950 : 180;
        if (R._autoNextTimer) clearTimeout(R._autoNextTimer);
        R._autoNextTimer = setTimeout(() => {
          R._autoNextTimer = null;
          const cur = S.runner;
          if (!cur || cur.type !== 'live' || cur.session.status !== 'active') return;
          if (getLiveDisplayIndex(cur) === qIdx) goToLiveQuestion(qIdx + 1);
        }, delayMs);
      }
      return;
    }
    R.multiLiveSelection = new Set();
    renderLiveParticipantOverlay();
  }

  function toggleLiveMultiChoice(optId) {
    const R = S.runner;
    if (!R || R.session.status !== 'active') return;
    if (!R.multiLiveSelection) R.multiLiveSelection = new Set();
    if (R.multiLiveSelection.has(optId)) R.multiLiveSelection.delete(optId);
    else R.multiLiveSelection.add(optId);
    if (Sfx) Sfx.click();
    renderLiveParticipantOverlay();
  }

  function renderVictoryPodiumAndLeaderboardHtml({ title, leaderboard, selfUid, mySummary, earnedXp = 0, prevXp = 0, canPlayAgain = false }) {
    const newXp = prevXp + earnedXp;
    const oldLvInfo = root.getPlayerLevelInfo ? root.getPlayerLevelInfo(prevXp) : { level: 1, pct: 0 };
    const newLvInfo = root.getPlayerLevelInfo ? root.getPlayerLevelInfo(newXp) : { level: 1, pct: 20, within: 0 };
    const leveledUp = newLvInfo.level > oldLvInfo.level;
    const topOrder = [1, 0, 2]; // 2nd (left), 1st (center gold), 3rd (right bronze)
    const startBarPct = leveledUp ? 0 : oldLvInfo.pct;
    setTimeout(() => {
      const bar = document.getElementById('podiumXpBar');
      if (bar) bar.style.width = `${newLvInfo.pct}%`;
    }, 80);

    return `
      <div class="runner-hud">
        <div style="display:flex; align-items:center; gap:10px;">
          <span class="game-pill pill-warn">MATCH COMPLETE</span>
          <strong style="font-family:var(--font-display); font-size:1.25rem; letter-spacing:0.05em;">${E.escapeHtml(title)}</strong>
        </div>
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <button class="btn-tier-3" onclick="cleanupRunner(); switchTab('studio');">EXIT</button>
        </div>
      </div>

      <div class="runner-body">
        <div class="game-card" style="text-align:center; padding:26px 20px;">
          <span class="aaa-kicker">VICTORY PODIUM</span>
          <h1 style="font-size:2.2rem; margin-top:6px;">${E.escapeHtml(mySummary)}</h1>

          <div class="podium-stage">
            ${topOrder.map(lbIdx => {
              const entry = leaderboard[lbIdx];
              const rank = lbIdx + 1;
              if (!entry) return `<div></div>`;
              const medal = rank === 1 ? '🥇 #1' : rank === 2 ? '🥈 #2' : '🥉 #3';
              const avCfg = entry.avatarConfig || (Av ? Av.generateBotAvatarConfig(entry.uid || entry.name) : null);
              return `
                <div class="podium-slot podium-${rank}">
                  ${Av ? Av.renderAvatarHtml(avCfg, { mode: 'full', animate: true, interactive: true }) : ''}
                  <div class="podium-pedestal">
                    <div style="font-family:var(--font-display); font-size:1.35rem; font-weight:700; color:${rank === 1 ? 'var(--marigold-lip)' : 'var(--text-primary)'};">${medal}</div>
                    <div class="podium-name">${E.escapeHtml(entry.name)}</div>
                    <div class="podium-score">${entry.score} PTS</div>
                  </div>
                </div>`;
            }).join('')}
          </div>
        </div>

        <div class="game-card">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:10px;">
            <div>
              <span class="aaa-kicker">CAREER PROGRESSION</span>
              <h3 style="font-size:1.35rem;">+${earnedXp} XP EARNED · LEVEL ${newLvInfo.level}</h3>
            </div>
            ${leveledUp ? `<span class="game-pill pill-warn">LEVEL UP UNLOCKED!</span>` : `<span class="game-pill pill-neutral">${newLvInfo.within} / 500 TO LV.${newLvInfo.level + 1}</span>`}
          </div>
          <div class="progress-track">
            <div id="podiumXpBar" class="progress-fill" style="width:${startBarPct}%;"></div>
          </div>
        </div>

        <div class="game-card">
          <h3 style="font-size:1.35rem; margin-bottom:12px;">🏆 FULL MATCH LEADERBOARD</h3>
          <div class="aaa-leaderboard-table">
            ${leaderboard.map((p, i) => `
              <div class="aaa-lb-row is-score-only ${p.uid === selfUid ? 'is-self' : ''}">
                <strong style="font-family:var(--font-mono); font-size:1.05rem; color:${i === 0 ? 'var(--marigold-lip)' : 'var(--text-primary)'};">#${i + 1}</strong>
                <div class="aaa-lb-portrait">${Av ? Av.renderAvatarHtml(p.avatarConfig || (Av ? Av.generateBotAvatarConfig(p.name) : null), { mode: 'portrait', animate: false }) : ''}</div>
                <strong style="font-size:0.95rem; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${E.escapeHtml(p.name)}</strong>
                <strong style="font-family:var(--font-mono); font-size:1.05rem; text-align:right; white-space:nowrap;">${Number(p.score) || 0} PTS</strong>
              </div>
            `).join('')}
          </div>
        </div>

        <div class="aaa-squad-action-bar">
          <div style="display:flex; gap:10px; flex-wrap:wrap;">
            ${canPlayAgain ? `<button class="btn-party btn-party-subtle" onclick="advanceSimulatedLiveDemo('lobby')">RETURN TO LOBBY</button>` : ''}
            <button class="btn-party btn-party-sky" onclick="cleanupRunner(); switchTab('locker');">WARDROBE LOCKER</button>
          </div>
          <div style="display:flex; gap:10px; flex-wrap:wrap;">
            <button type="button" class="btn-party btn-party-subtle" onclick="cleanupRunner(); switchTab('studio');">🏠 HOME</button>
            <button type="button" class="btn-party btn-party-coral" onclick="openAttemptSummaryBoard()">Continue →</button>
          </div>
        </div>
      </div>`;
  }

  function buildAttemptReviewItems(R) {
    const isLive = R.type === 'live';
    const qs = isLive ? (R.questions || []) : (R.questions || []);
    const a = isLive ? null : R.gradedResult;
    const isPending = Boolean(!isLive && a && a.status === 'submitted_pending_grade');
    const items = [];
    let hasKeys = false;
    let correctCount = 0;
    let incorrectCount = 0;
    let unansweredCount = 0;

    qs.forEach((q, idx) => {
      const userAnswerObj = isLive ? (R.answersByIdx?.[idx]?.answerObj || null) : (R.answers?.[q.id] || null);
      const answerKey = getAnswerKeyForQuestion(R, q, idx);
      const exp = R.reviewKeys?.explanationsByQuestionId?.[q.id] || R.quiz?._localKeys?.[idx]?.explanationMd || q.explanationMd || '';
      const resItem = (!isLive && a?.results) ? a.results.find(r => r.questionId === q.id) : null;
      let status = 'unanswered';
      let effectiveMarks = resItem?.effectiveMarks ?? 0;

      if (resItem) {
        hasKeys = true;
        if (resItem.isCorrect) { status = 'correct'; correctCount++; }
        else if (resItem.isUnanswered) { status = 'unanswered'; unansweredCount++; }
        else { status = 'incorrect'; incorrectCount++; }
      } else if (answerKey && !isPending) {
        hasKeys = true;
        if (!userAnswerObj) {
          status = 'unanswered';
          unansweredCount++;
        } else {
          const g = E.gradeQuestion({ ...q, answerKey }, userAnswerObj);
          effectiveMarks = g.awardedMarks ?? 0;
          if (g.isCorrect) { status = 'correct'; correctCount++; }
          else { status = 'incorrect'; incorrectCount++; }
        }
      } else if (!userAnswerObj) {
        status = 'unanswered';
        unansweredCount++;
      } else {
        status = 'answered';
      }

      items.push({
        idx,
        question: q,
        status,
        userAnswerObj,
        answerKey,
        explanationMd: exp,
        effectiveMarks
      });
    });

    if (!isLive && a && a.status === 'graded' && qs.length === 0) {
      hasKeys = true;
      correctCount = a.correctCount || 0;
      incorrectCount = a.incorrectCount || 0;
      unansweredCount = a.unansweredCount || 0;
    }

    const totalQ = isLive
      ? Math.max(1, qs.length || R.session?.totalQuestions || 1)
      : Math.max(1, qs.length || 1);

    return { hasKeys, isPending, totalQ, correctCount, incorrectCount, unansweredCount, items };
  }

  function formatReadableAnswer(q, answerObj) {
    if (!answerObj) return 'No answer';
    if (q.type === 'true_false') return answerObj.value ? 'True' : 'False';
    if (q.type === 'single_mcq') {
      const opt = (q.options || []).find(o => o.id === answerObj.optionId);
      return opt ? opt.textMd : String(answerObj.optionId || '');
    }
    if (q.type === 'multi_mcq') {
      const ids = Array.isArray(answerObj.optionIds) ? answerObj.optionIds : [];
      return ids.map(id => (q.options || []).find(o => o.id === id)?.textMd || id).join(', ') || 'No answer';
    }
    if (q.type === 'numeric') return Number.isFinite(answerObj.value) ? String(answerObj.value) : 'No answer';
    return String(answerObj.text || 'No answer');
  }

  function renderAttemptSummaryBoardHtml(R) {
    const isLive = R.type === 'live';
    const title = isLive ? (R.session?.title || R.quiz?.title || 'Live Quiz') : (R.quiz?.title || 'Quiz');
    const a = isLive ? null : R.gradedResult;
    const review = buildAttemptReviewItems(R);
    const isPending = review.isPending;
    const totalQ = review.totalQ;
    const answeredCount = isLive ? Object.keys(R.answersByIdx || {}).length : Object.keys(R.answers || {}).length;
    const correctCount = review.hasKeys ? review.correctCount : (isLive ? (R.myGrade?.correctCount || 0) : (a?.correctCount || 0));
    const incorrectCount = review.hasKeys ? review.incorrectCount : (isLive ? Math.max(0, answeredCount - correctCount) : (a?.incorrectCount || 0));
    const unansweredCount = review.hasKeys ? review.unansweredCount : (isLive ? Math.max(0, totalQ - answeredCount) : (a?.unansweredCount ?? Math.max(0, totalQ - answeredCount)));
    const accuracyPct = review.hasKeys
      ? Math.round((correctCount / Math.max(1, totalQ)) * 100)
      : (isLive ? Math.round((answeredCount / Math.max(1, totalQ)) * 100) : (a?.accuracyPct ?? 0));
    const scoreText = isLive
      ? `${R.myGrade?.score || 0} PTS`
      : isPending
        ? 'Pending Grading'
        : `${a?.score ?? 0} / ${a?.maxScore ?? totalQ} Marks`;
    const durSec = isLive ? null : (a?.durationSec || Math.max(1, Math.round((Date.now() - (R.startedAtMs || Date.now())) / 1000)));
    const timeText = durSec != null ? `${Math.floor(durSec / 60)}m ${durSec % 60}s` : 'Live';
    const earnedXp = R.lastXpAwarded || 40;
    const statusLabel = isPending ? 'SUBMITTED' : (!isLive && a?.passed ? 'PASSED' : 'COMPLETED');
    const statusCls = isPending ? 'pill-warn' : (!isLive && a?.passed ? 'pill-practice' : 'pill-exam');

    return `
      <div class="runner-hud">
        <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap; min-width:0;">
          <strong>Attempt Summary</strong>
          <span class="game-pill ${statusCls}">${statusLabel}</span>
        </div>
        <button type="button" class="btn-arcade btn-arcade-surface btn-sm-arcade" onclick="closeAttemptSummaryBoard()">← Leaderboard</button>
      </div>
      <div class="runner-body">
        <div class="arena-centered-wrap">
          <div class="game-card submit-review-card">
            <span class="aaa-kicker">QUIZ ATTEMPT SUMMARY BOARD</span>
            <h2 style="font-size:1.5rem; margin:6px 0 2px;">${E.escapeHtml(title)}</h2>
            <p style="font-size:0.9rem; color:var(--text-secondary);">Score: <strong>${E.escapeHtml(scoreText)}</strong> · Accuracy: <strong>${accuracyPct}%</strong> · Time: <strong>${timeText}</strong> · <strong>+${earnedXp} XP</strong></p>

            <div class="submit-review-stats">
              <div class="submit-stat-tile">
                <span class="submit-stat-num">${totalQ}</span>
                <span class="submit-stat-label">Questions</span>
              </div>
              <div class="submit-stat-tile is-answered">
                <span class="submit-stat-num">${review.hasKeys || !isLive ? correctCount : answeredCount}</span>
                <span class="submit-stat-label">${review.hasKeys || !isLive ? 'Correct' : 'Answered'}</span>
              </div>
              <div class="submit-stat-tile is-incorrect">
                <span class="submit-stat-num">${review.hasKeys || !isLive ? incorrectCount : Math.max(0, totalQ - answeredCount)}</span>
                <span class="submit-stat-label">${review.hasKeys || !isLive ? 'Incorrect' : 'Remaining'}</span>
              </div>
              <div class="submit-stat-tile is-unanswered">
                <span class="submit-stat-num">${unansweredCount}</span>
                <span class="submit-stat-label">Unanswered</span>
              </div>
            </div>

            <div class="submit-review-actions">
              <div class="summary-secondary-actions">
                <button type="button" class="btn-arcade btn-arcade-surface" onclick="closeAttemptSummaryBoard()">← Leaderboard</button>
                <button type="button" class="btn-arcade btn-arcade-surface" onclick="cleanupRunner(); switchTab('studio');">🏠 Home</button>
                <button type="button" class="btn-arcade btn-arcade-surface" onclick="reattemptCurrentQuiz()">🔄 Reattempt</button>
              </div>
              <button type="button" class="btn-party btn-party-coral" onclick="openAnswerReviewBoard()">Continue →</button>
            </div>
          </div>
        </div>
      </div>`;
  }

  function renderAnswerReviewBoardHtml(R) {
    const isLive = R.type === 'live';
    const title = isLive ? (R.session?.title || R.quiz?.title || 'Live Quiz') : (R.quiz?.title || 'Quiz');
    const review = buildAttemptReviewItems(R);
    const activeFilter = R.answerReviewFilter || 'all';
    const allowShowKeys = review.hasKeys && !review.isPending && (isLive || R.quiz?.allowReview !== false);
    const filtered = review.items.filter(item => {
      if (activeFilter === 'all') return true;
      return item.status === activeFilter;
    });
    const filterIconSvg = `<svg class="review-filter-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/></svg>`;

    return `
      <div class="runner-hud">
        <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap; min-width:0;">
          <strong>Question Review</strong>
          ${allowShowKeys
            ? `<span class="game-pill pill-practice">${review.correctCount} / ${review.totalQ} Correct</span>`
            : `<span class="game-pill pill-neutral">${review.items.length} Questions</span>`}
        </div>
        <button type="button" class="btn-arcade btn-arcade-surface btn-sm-arcade" onclick="closeAnswerReviewBoard()">← Summary</button>
      </div>
      <div class="runner-body">
        <div class="arena-centered-wrap">
          <div class="game-card review-header-card">
            <div style="min-width:0;">
              <span class="aaa-kicker">ANSWER REVIEW</span>
              <h2 style="font-size:1.35rem; margin:4px 0 0;">${E.escapeHtml(title)}</h2>
              ${!allowShowKeys ? `<p style="font-size:0.84rem; color:var(--text-secondary); margin-top:4px;">Answer keys are hidden by the host for this quiz.</p>` : ''}
            </div>
            <div class="review-filter-bar" role="group" aria-label="Filter questions">
              <span class="review-filter-label">${filterIconSvg}<span>Filter</span></span>
              <button type="button" class="review-filter-chip ${activeFilter === 'all' ? 'is-active' : ''}" onclick="setAnswerReviewFilter('all')">All (${review.items.length})</button>
              ${allowShowKeys ? `
                <button type="button" class="review-filter-chip is-correct-chip ${activeFilter === 'correct' ? 'is-active' : ''}" onclick="setAnswerReviewFilter('correct')">✓ Correct (${review.correctCount})</button>
                <button type="button" class="review-filter-chip is-incorrect-chip ${activeFilter === 'incorrect' ? 'is-active' : ''}" onclick="setAnswerReviewFilter('incorrect')">✕ Incorrect (${review.incorrectCount})</button>
              ` : `
                <button type="button" class="review-filter-chip ${activeFilter === 'answered' ? 'is-active' : ''}" onclick="setAnswerReviewFilter('answered')">Answered (${review.items.filter(x => x.status === 'answered').length})</button>
              `}
              ${(review.unansweredCount > 0 || activeFilter === 'unanswered') ? `
                <button type="button" class="review-filter-chip ${activeFilter === 'unanswered' ? 'is-active' : ''}" onclick="setAnswerReviewFilter('unanswered')">— Unanswered (${review.unansweredCount})</button>
              ` : ''}
            </div>
          </div>

          ${filtered.length === 0 ? `
            <div class="game-card" style="text-align:center; padding:28px 18px;">
              <p style="font-weight:600; margin-bottom:12px;">No ${E.escapeHtml(activeFilter)} questions found.</p>
              <button type="button" class="btn-arcade btn-arcade-surface" onclick="setAnswerReviewFilter('all')">Show All Questions</button>
            </div>
          ` : `
            <div class="review-questions-list">
              ${filtered.map(item => {
                const q = item.question;
                const statusClass = allowShowKeys
                  ? (item.status === 'correct' ? 'is-correct' : item.status === 'incorrect' ? 'is-incorrect' : 'is-unanswered')
                  : (item.status === 'answered' ? 'is-neutral' : 'is-unanswered');
                const badgeText = allowShowKeys
                  ? (item.status === 'correct'
                    ? `✓ Correct${!isLive ? ` (+${item.effectiveMarks})` : ''}`
                    : item.status === 'unanswered'
                      ? '— Unanswered'
                      : `✕ Incorrect${!isLive ? ` (${item.effectiveMarks})` : ''}`)
                  : (item.status === 'answered' ? 'Answered' : 'Unanswered');
                const opts = q.type === 'true_false'
                  ? [{ id: true, textMd: 'True' }, { id: false, textMd: 'False' }]
                  : (q.options || []);
                const showOptionsGrid = (q.type === 'single_mcq' || q.type === 'multi_mcq' || q.type === 'true_false') && opts.length > 0;
                return `
                  <article class="game-card review-q-card ${statusClass}">
                    <div class="review-q-head">
                      <span class="review-q-num">Q${item.idx + 1}</span>
                      <span class="review-q-status ${statusClass}">${badgeText}</span>
                    </div>
                    <div class="review-q-stem">${E.renderMathHtml(q.stemMd)}</div>
                    ${E.sanitizeImageDataUrl(q.cropDataUrl) ? `<img src="${E.sanitizeImageDataUrl(q.cropDataUrl)}" class="crop-thumb" alt="Question visual">` : ''}

                    ${showOptionsGrid ? `
                      <div class="review-options-grid">
                        ${opts.map((o, oi) => {
                          let isChosen = false;
                          let isCorrectOpt = false;
                          if (q.type === 'single_mcq') {
                            isChosen = item.userAnswerObj?.optionId === o.id;
                            isCorrectOpt = Boolean(allowShowKeys && item.answerKey?.correctOptionId === o.id);
                          } else if (q.type === 'true_false') {
                            isChosen = item.userAnswerObj?.value === o.id;
                            isCorrectOpt = Boolean(allowShowKeys && item.answerKey?.correctBoolean === o.id);
                          } else if (q.type === 'multi_mcq') {
                            isChosen = Array.isArray(item.userAnswerObj?.optionIds) && item.userAnswerObj.optionIds.includes(o.id);
                            isCorrectOpt = Boolean(allowShowKeys && Array.isArray(item.answerKey?.correctOptionIds) && item.answerKey.correctOptionIds.includes(o.id));
                          }
                          let optCls = '';
                          let tag = '';
                          if (allowShowKeys) {
                            if (isCorrectOpt) { optCls = 'is-correct'; tag = isChosen ? '✓ Your answer' : '✓ Correct'; }
                            else if (isChosen) { optCls = 'is-wrong'; tag = '✕ Your answer'; }
                          } else if (isChosen) {
                            optCls = 'is-chosen'; tag = 'Your answer';
                          }
                          return `
                            <div class="review-opt ${optCls}">
                              <span class="review-opt-letter">${isCorrectOpt && allowShowKeys ? '✓' : (isChosen && allowShowKeys && !isCorrectOpt ? '✕' : (KEY_LETTERS[oi] || oi + 1))}</span>
                              <span class="review-opt-text">${E.renderMathHtml(o.textMd, true)}</span>
                              ${tag ? `<span class="review-opt-tag">${tag}</span>` : ''}
                            </div>`;
                        }).join('')}
                      </div>
                    ` : `
                      <div class="review-text-answers">
                        <div class="review-text-row ${allowShowKeys ? (item.status === 'correct' ? 'is-correct' : item.status === 'incorrect' ? 'is-wrong' : '') : ''}">
                          <strong>Your answer:</strong> ${E.escapeHtml(formatReadableAnswer(q, item.userAnswerObj))}
                        </div>
                        ${allowShowKeys && item.answerKey ? `
                          <div class="review-text-row is-correct">
                            <strong>Correct answer:</strong> ${E.escapeHtml(root.formatAnswerKeySummary({ answerKey: item.answerKey }))}
                          </div>` : ''}
                      </div>
                    `}

                    ${allowShowKeys && item.explanationMd && R.quiz?.showExplanations !== false ? `
                      <div class="review-explanation">💡 ${E.renderMathHtml(item.explanationMd)}</div>` : ''}
                  </article>`;
              }).join('')}
            </div>
          `}

          <div class="game-card review-footer-card">
            <button type="button" class="btn-arcade btn-arcade-surface" onclick="closeAnswerReviewBoard()">← Summary</button>
            <div class="summary-secondary-actions">
              <button type="button" class="btn-arcade btn-arcade-surface" onclick="cleanupRunner(); switchTab('studio');">🏠 Home</button>
              <button type="button" class="btn-party btn-party-coral" onclick="reattemptCurrentQuiz()">🔄 Reattempt Quiz</button>
            </div>
          </div>
        </div>
      </div>`;
  }

  function openAttemptSummaryBoard() {
    const R = S.runner;
    if (!R) return;
    R.showAttemptSummary = true;
    R.showAnswerReview = false;
    if (Sfx) Sfx.click();
    if (R.type === 'live') renderLiveParticipantOverlay();
    else renderExamRunnerOverlay();
  }

  function closeAttemptSummaryBoard() {
    const R = S.runner;
    if (!R) return;
    R.showAttemptSummary = false;
    R.showAnswerReview = false;
    if (R.type === 'live') renderLiveParticipantOverlay();
    else renderExamRunnerOverlay();
  }

  function openAnswerReviewBoard() {
    const R = S.runner;
    if (!R) return;
    R.showAttemptSummary = true;
    R.showAnswerReview = true;
    if (!R.answerReviewFilter) R.answerReviewFilter = 'all';
    if (Sfx) Sfx.click();
    if (R.type === 'live') renderLiveParticipantOverlay();
    else renderExamRunnerOverlay();
  }

  function closeAnswerReviewBoard() {
    const R = S.runner;
    if (!R) return;
    R.showAnswerReview = false;
    R.showAttemptSummary = true;
    if (Sfx) Sfx.click();
    if (R.type === 'live') renderLiveParticipantOverlay();
    else renderExamRunnerOverlay();
  }

  function setAnswerReviewFilter(filter) {
    const R = S.runner;
    if (!R) return;
    R.answerReviewFilter = filter || 'all';
    if (Sfx) Sfx.click();
    if (R.type === 'live') renderLiveParticipantOverlay();
    else renderExamRunnerOverlay();
  }

  async function reattemptCurrentQuiz() {
    const R = S.runner;
    if (!R) return;
    const quiz = R.quiz;
    const mode = R.mode || (quiz?.mode === 'exam' ? 'exam' : 'practice');
    const playerName = resolveConfiguredNickname(R.playerName);
    if (!playerName) {
      root.showToast('Please enter a nickname before reattempting the quiz.');
      openNicknameRequiredModal(name => {
        if (S.runner) S.runner.playerName = name;
        reattemptCurrentQuiz();
      });
      return;
    }
    if (!quiz) return cleanupRunner();
    const code = R.code || quiz?.joinCode;
    const isSimulated = Boolean(R.isSimulated);
    const liveSession = R.session;

    if (R.type === 'live' && isSimulated) {
      const { questions: reshuffledQs, origIdxByViewIdx } = buildShuffledLiveQuestions(quiz.questions || [], quiz, null);
      R.questions = reshuffledQs;
      R.liveOrigIdxByViewIdx = origIdxByViewIdx;
      R.showAttemptSummary = false;
      R.showAnswerReview = false;
      R.liveReviewOpen = false;
      R.liveFinished = false;
      R._xpRecorded = false;
      R._liveXpRecorded = false;
      R._matchTimeExpired = false;
      R.answersByIdx = {};
      R.skippedByIdx = {};
      R.liveFeedbackByIdx = {};
      R.livePointsByIdx = {};
      R.liveStreak = 0;
      R.liveBestStreak = 0;
      R.liveScoreLocal = 0;
      R.viewIndex = 0;
      R.localSubmittedIdx = -1;
      R.selectedChoice = null;
      R.myGrade = { score: 0, streak: 0, bestStreak: 0, rank: 1, correctCount: 0 };
      advanceSimulatedLiveDemo('lobby');
      return;
    }

    if (R.type === 'live') {
      try { localStorage.removeItem(root.PAUSED_LIVE_KEY || 'quizpilot_paused_live_v1'); } catch {}
      let freshSession = liveSession;
      if (FB.lookupQuizByPin && code) {
        const found = await FB.lookupQuizByPin(code).catch(() => null);
        if (found?.liveSession) freshSession = found.liveSession;
      }
      // If the live room has ended (host ended it or timer expired), run a fresh self-paced retry
      // so the player isn't bounced back to the podium; the host still receives the new attempt.
      if (!freshSession || freshSession.status === 'ended') {
        root.showToast('Starting a fresh reattempt...');
        return openExamRunner(quiz, 'practice', playerName);
      }
      return startLiveParticipantRunner(quiz, freshSession, code, playerName, null, { isReattempt: true });
    }

    clearExamRecoveryKeys();
    return openExamRunner(quiz, mode, playerName);
  }

  function renderAntiCaptureWatermarkHtml(R) {
    const label = `${E.escapeHtml(R?.playerName || 'Guest')}${R?.code || R?.quiz?.joinCode ? ` · ${E.escapeHtml(R.code || R.quiz.joinCode)}` : ''}`;
    const cells = Array.from({ length: 12 }, () => `<span>${label}</span>`).join('');
    return `<div class="runner-watermark-layer" aria-hidden="true">${cells}</div>`;
  }

  function renderLiveParticipantOverlay() {
    const ov = document.getElementById('runnerOverlay');
    const R = S.runner;
    if (!ov || !R) return;
    const st = R.session;

    // 1. Bouncy 3-2-1-GO Countdown Launch
    if (R.countdownValue !== null && R.countdownValue !== undefined) {
      ov.innerHTML = `
        <div class="aaa-countdown-screen">
          <span class="aaa-kicker">GET READY TO PLAY</span>
          <div class="aaa-countdown-num">${R.countdownValue <= 0 ? 'GO!' : R.countdownValue}</div>
          <h2 style="font-size:1.8rem; margin-top:12px;">${E.escapeHtml(st.title)}</h2>
          <p style="color:var(--text-secondary); margin-top:6px;">Answer fast — keyboard keys 1–4 &amp; A–D work too!</p>
        </div>`;
      return;
    }

    // 2. Pre-Quiz Multiplayer Lobby ("Squad Ready Room")
    if (st.status === 'lobby') {
      const myAv = S.profile?.avatarConfig || (Av ? Av.loadLocalAvatarConfig() : null);
      const roster = R.isSimulated
        ? [
            { uid: R.uid, displayName: R.playerName, level: R.myLevel, isReady: R.myReady, avatarConfig: myAv, isBot: false },
            ...R.bots
          ]
        : Object.values(R.remotePlayers || {}).length
          ? Object.values(R.remotePlayers).map(p => ({ ...p, isBot: false }))
          : [{ uid: R.uid, displayName: R.playerName, level: R.myLevel, isReady: R.myReady, avatarConfig: myAv, isBot: false }];

      const maxCap = Math.min(Number(R.quiz?.maxParticipants) || 8, 2000);
      ov.innerHTML = `
        <div class="runner-hud">
          <div style="display:flex; align-items:center; gap:10px;">
            <span class="game-pill pill-live">SQUAD PARTY LOBBY</span>
            <strong style="font-family:var(--font-mono); font-size:0.95rem; letter-spacing:0.08em;">${E.escapeHtml(st.code)}</strong>
          </div>
          <button class="btn-party btn-party-subtle btn-tier-sm" onclick="cleanupRunner()">LEAVE</button>
        </div>

        <div class="runner-body">
          <div class="aaa-squad-header">
            <div>
              <span class="aaa-kicker">PRE-MATCH PARTY ROOM</span>
              <h1 style="font-size:2rem; margin-top:4px;">${E.escapeHtml(st.title)}</h1>
              <div style="display:flex; gap:8px; flex-wrap:wrap; margin-top:8px;">
                <span class="game-pill pill-exam">${st.totalQuestions} ROUNDS · ${R.isSimulated ? 'SOLO SCRIMMAGE' : 'MULTIPLAYER PARTY'}</span>
                <span class="game-pill pill-warn">${roster.length} / ${maxCap} PLAYERS</span>
              </div>
            </div>
            <button type="button" class="btn-party btn-party-sky btn-tier-sm" style="font-family:var(--font-mono);" onclick="copyShareLink('${E.escapeAttr(st.code)}')">PIN: ${E.escapeHtml(st.code)} · COPY</button>
          </div>

          ${renderPedestalStageHtml(roster, R.uid, maxCap)}

          <div class="aaa-squad-action-bar">
            <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
              <button type="button" class="btn-party btn-party-subtle btn-tier-sm" onclick="cleanupRunner()">LEAVE</button>
              <button type="button" class="btn-party btn-party-subtle btn-tier-sm" onclick="openAvatarEditModal(() => renderLiveParticipantOverlay())">👕 EDIT AVATAR</button>
              <button type="button" class="btn-party ${R.myReady ? 'btn-party-mint' : 'btn-party-subtle'} btn-tier-sm" onclick="toggleLiveReadyState()">
                ${R.myReady ? '✅ READY!' : 'READY UP'}
              </button>
              <div class="emote-bar" title="Send quick lobby emote">
                ${['👋', '🔥', '🎉', '😎'].map(em => `<button type="button" class="emote-btn" onclick="sendLobbyEmote('${em}')">${em}</button>`).join('')}
              </div>
            </div>
            ${R.isSimulated
              ? `<button type="button" class="btn-party btn-party-coral" onclick="launchSimulatedSquadCountdown()">▶ START MATCH</button>`
              : `<div class="game-pill pill-exam">WAITING FOR HOST START...</div>`}
          </div>
        </div>`;
      return;
    }

    // 3. Post-Quiz Victory Podium & Full Leaderboard (or Attempt Summary / Answer Review Board)
    if (st.status === 'ended' || R.liveFinished) {
      if (R.showAnswerReview) {
        ov.innerHTML = renderAnswerReviewBoardHtml(R);
        return;
      }
      if (R.showAttemptSummary) {
        ov.innerHTML = renderAttemptSummaryBoardHtml(R);
        return;
      }
      const lb = (st.leaderboard && st.leaderboard.length)
        ? toPublicLeaderboardEntries(st.leaderboard)
        : toPublicLeaderboardEntries(Object.values(R.remotePlayers || {}).map(p => ({
            uid: p.uid || '',
            name: p.displayName || 'Player',
            avatarConfig: p.avatarConfig || null,
            score: Number(p.score) || 0,
            level: Number(p.level) || 1
          }))).sort((a, b) => b.score - a.score);
      const fallbackLb = lb.length ? lb : toPublicLeaderboardEntries([{
        uid: R.uid,
        name: R.playerName,
        avatarConfig: S.profile?.avatarConfig || (Av ? Av.loadLocalAvatarConfig() : null),
        score: R.myGrade.score || 0,
        level: R.myLevel || 1
      }]);
      ov.innerHTML = renderVictoryPodiumAndLeaderboardHtml({
        title: st.title,
        leaderboard: fallbackLb,
        selfUid: R.uid,
        mySummary: `${R.myGrade.score || 0} PTS · ${Object.keys(R.answersByIdx || {}).length}/${R.questions?.length || st.totalQuestions || 1} ANSWERED`,
        earnedXp: R.lastXpAwarded || 60,
        prevXp: R.prevXpBeforeMatch || 0,
        canPlayAgain: R.isSimulated
      });
      return;
    }

    // 3b. Pre-Submission Review & Confirmation Screen (Live)
    if (R.liveReviewOpen) {
      const liveQs = R.questions?.length ? R.questions : Array.from({ length: Math.max(1, st.totalQuestions || 1) }, (_, i) => ({ id: String(i) }));
      const items = liveQs.map((lq, idx) => ({
        idx,
        answered: Boolean(R.answersByIdx?.[idx]),
        skipped: Boolean(R.skippedByIdx?.[idx]),
        flagged: false
      }));
      ov.innerHTML = renderSubmitReviewScreenHtml({
        title: st.title || R.quiz?.title || 'Live Quiz',
        items,
        filter: R.submitReviewFilter || 'all',
        onConfirmCall: 'confirmLiveSubmitToLeaderboard()'
      });
      return;
    }

    // 4. Active Match Arena HUD + 2x2 Color-Coded Tactile Tiles
    const totalLiveQ = Math.max(1, R.questions?.length || st.totalQuestions || 1);
    const displayIdx = getLiveDisplayIndex(R);
    const q = getLiveActiveQuestion(R);
    const localFb = (!R.isSimulated && R.liveFeedbackByIdx?.[displayIdx]) ? R.liveFeedbackByIdx[displayIdx] : null;
    const isRevealed = (st.status === 'revealed' && displayIdx === st.currentQuestionIndex) || Boolean(localFb);
    const revealKey = localFb ? localFb.answerKey : st.revealedAnswerKey;
    const savedAtIdx = R.answersByIdx?.[displayIdx];
    const isAnswered = R.questions?.length
      ? Boolean(savedAtIdx && (R.isSimulated || localFb))
      : (R.localSubmittedIdx === displayIdx);
    const selectedChoice = savedAtIdx ? savedAtIdx.choice : R.selectedChoice;
    const opts = q?.type === 'true_false'
      ? [{ id: true, textMd: 'True' }, { id: false, textMd: 'False' }]
      : (q?.options || []);
    const streak = getRunnerCurrentStreak(R);
    const displayScore = R.isSimulated
      ? (R.myGrade?.score || 0)
      : Math.max(Number(R.myGrade?.score) || 0, Number(R.liveScoreLocal) || 0);
    const livePtsInfo = R.livePointsByIdx?.[displayIdx]
      || (isRevealed && displayIdx === st.currentQuestionIndex && typeof R.myGrade?.lastPointsDelta === 'number'
        ? { points: R.myGrade.lastPointsDelta, isCorrect: Boolean(R.myGrade.lastQuestionCorrect), mult: 1 }
        : null);
    const comboMult = formatStreakMult(streak);
    const liveRank = R.myGrade.rank || ((st.leaderboard || []).findIndex(x => x.uid === R.uid) + 1) || 1;
    const myAv = S.profile?.avatarConfig || (Av ? Av.loadLocalAvatarConfig() : null);

    const qNumPad = String(displayIdx + 1).padStart(2, '0');
    const qTotPad = String(totalLiveQ).padStart(2, '0');

    const prevGrid = ov.querySelector?.('.palette-grid');
    const savedPaletteTop = prevGrid ? prevGrid.scrollTop : 0;
    const savedPaletteLeft = prevGrid ? prevGrid.scrollLeft : 0;
    const wasShielded = ov.classList.contains('is-privacy-shielded');
    const prevShieldReason = R._shieldReason || 'background';

    ov.innerHTML = `
      <div class="runner-hud runner-hud-split">
        <div class="runner-hud-row-top">
          <div class="aaa-live-player-strip">
            <div class="aaa-live-player-mini">${Av ? Av.renderAvatarHtml(myAv, { mode: 'portrait', animate: false }) : ''}</div>
            <div class="aaa-live-player-meta">
              <strong id="liveHudPlayerName" class="runner-player-name">#${liveRank} ${E.escapeHtml(R.playerName)}</strong>
              <div id="liveHudPlayerScore" class="runner-player-score">
                <span>${displayScore} PTS</span>
                ${comboMult ? `<span class="game-pill pill-warn" style="padding:1px 6px; font-size:0.64rem;">${comboMult} 🔥</span>` : ''}
              </div>
            </div>
          </div>
          <div class="runner-hud-actions">
            ${Number(st.durationMinutes ?? R.quiz?.durationMinutes ?? 15) === 0 ? `<button type="button" class="btn-arcade btn-arcade-surface btn-sm-arcade runner-hud-btn" onclick="pauseAndExitLiveQuiz()">⏸ Pause</button>` : ''}
            ${R.questions?.length ? `<button type="button" class="btn-arcade btn-arcade-emerald btn-sm-arcade runner-hud-btn" onclick="openSubmitReview('all')">✓ Submit</button>` : ''}
            <button type="button" class="btn-party btn-party-subtle btn-tier-sm runner-hud-btn" onclick="cleanupRunner()">Exit</button>
          </div>
        </div>
        <div class="runner-hud-row-meta">
          ${renderStreakPillHtml('liveStreakPill', streak, true)}
          <span class="game-pill pill-neutral runner-q-pill">Q ${qNumPad} / ${qTotPad}</span>
          <strong id="liveTimerText" class="runner-timer-text">${(() => {
            const totalMin = Number(st.durationMinutes ?? R.quiz?.durationMinutes ?? 15);
            if (totalMin === 0) return '∞ Unlimited';
            const durSec = Math.max(10, totalMin * 60);
            const startMs = st.matchStartedAtMs || st.questionStartedAtMs || Date.now();
            const rem = Math.max(0, Math.ceil(durSec - (Date.now() - startMs) / 1000));
            return `⏱ ${String(Math.floor(rem / 60)).padStart(2, '0')}:${String(rem % 60).padStart(2, '0')}`;
          })()}</strong>
          ${(isFullscreenSupported() && !isFullscreenActive()) ? `<button type="button" class="btn-party btn-party-subtle btn-tier-sm runner-hud-btn" onclick="enterTestFullscreen()" title="Enter Fullscreen Test Mode">⛶ Full</button>` : ''}
        </div>
      </div>

      <div class="runner-body">
        ${renderAntiCaptureWatermarkHtml(R)}
        <div class="runner-arena-grid ${R.questions?.length > 1 ? 'has-sidebar' : ''}">
          <div class="runner-main-col">
            ${totalLiveQ > 40 ? `
              <div class="progress-track" aria-label="Live quiz progress">
                <div class="progress-fill" style="width:${Math.round(((displayIdx + 1) / Math.max(1, totalLiveQ)) * 100)}%;"></div>
              </div>` : `
              <div class="aaa-match-progress-segments">
                ${Array.from({ length: totalLiveQ }).map((_, idx) => `
                  <span class="aaa-prog-seg ${idx === displayIdx ? 'is-current' : (R.answersByIdx?.[idx] || idx < st.currentQuestionIndex) ? 'is-done' : ''}"></span>
                `).join('')}
              </div>`}

            ${(st.status === 'revealed' && displayIdx === st.currentQuestionIndex) ? `
              <div class="game-card ${!R.myGrade.lastQuestionCorrect && isAnswered ? 'is-wrong-wiggle' : ''}" style="background:${R.myGrade.lastQuestionCorrect ? 'var(--mint-soft)' : 'var(--wrong-soft)'}; border-color:${R.myGrade.lastQuestionCorrect ? 'var(--mint)' : 'var(--wrong)'}; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
                <div>
                  <strong style="font-size:1.1rem;">${R.myGrade.lastQuestionCorrect ? `🎉 NICE! +${R.myGrade.lastPointsDelta || 1000} PTS` : isAnswered ? '😬 CLOSE ONE! WRONG CHOICE' : '⏱ TIME UP!'}</strong>
                  ${st.revealedExplanation ? `<div style="font-size:0.88rem; margin-top:4px; color:var(--text-primary);">${E.renderMathHtml(st.revealedExplanation)}</div>` : ''}
                </div>
                ${R.isSimulated ? `<button class="btn-party btn-party-coral btn-tier-sm" onclick="advanceSimulatedLiveDemo('next')">${st.currentQuestionIndex+1>=st.totalQuestions?'🏆 VIEW PODIUM':'NEXT QUESTION ▶'}</button>` : ''}
              </div>` : ''}

            <div class="game-card runner-q-card">
              <div class="runner-q-header">
                <span class="aaa-kicker runner-q-kicker" style="margin-bottom:0;">QUESTION ${qNumPad} OF ${qTotPad}</span>
                ${renderQuestionPointsPillHtml('liveQuestionPtsPill', livePtsInfo, true)}
              </div>
              <div class="runner-q-stem">${E.renderMathHtml(q?.stemMd || 'Waiting for next round...')}</div>
              ${E.sanitizeImageDataUrl(q?.cropDataUrl) ? `<img src="${E.sanitizeImageDataUrl(q.cropDataUrl)}" class="crop-thumb" style="margin-top:12px;" alt="Question visual">` : ''}
            </div>

            ${q?.type === 'multi_mcq' ? `
              <div class="arena-tiles-grid">
                ${opts.map((o, idx) => {
                  const savedMulti = Array.isArray(savedAtIdx?.answerObj?.optionIds) ? savedAtIdx.answerObj.optionIds : [];
                  const sel = isRevealed && savedMulti.length ? savedMulti.includes(o.id) : Boolean(R.multiLiveSelection?.has(o.id));
                  const corrIds = revealKey?.correctOptionIds || [];
                  let stateCls = sel ? 'selected' : '';
                  let badgeLabel = sel ? '✓' : (KEY_LETTERS[idx] || idx + 1);
                  if (isRevealed && revealKey) {
                    if (corrIds.includes(o.id)) { stateCls = 'is-correct'; badgeLabel = '✓'; }
                    else if (sel) { stateCls = 'is-wrong'; badgeLabel = '✕'; }
                    else stateCls = 'is-dimmed';
                  }
                  return `<button type="button" class="arena-tile ${stateCls}" ${isRevealed || isAnswered ? 'disabled' : ''} onclick="toggleLiveMultiChoice('${E.escapeAttr(o.id)}')">
                    <span class="arena-key-badge">${badgeLabel}</span>
                    <span style="flex:1;">${E.renderMathHtml(o.textMd, true)}</span>
                  </button>`;
                }).join('')}
              </div>
              ${!isRevealed && !isAnswered ? `<button class="btn-tier-1" style="align-self:flex-end;" onclick="selectLiveTileAnswer('multi')">LOCK ANSWER</button>` : ''}
            ` : (q?.type === 'numeric' || q?.type === 'short_answer') ? `
              <div class="game-card" style="display:flex; gap:10px; flex-wrap:wrap; align-items:center;">
                ${q.type === 'numeric'
                  ? `<input id="liveNumInput" type="number" step="any" class="arcade-input" style="flex:1 1 200px;" placeholder="Enter numeric answer...">`
                  : `<input id="liveShortInput" type="text" class="arcade-input" style="flex:1 1 200px;" placeholder="Type your answer...">`}
                <button class="btn-tier-1" ${isRevealed || isAnswered ? 'disabled' : ''} onclick="selectLiveTileAnswer('text')">LOCK ANSWER</button>
              </div>
              ${isRevealed && st.revealedAnswerKey ? `<div class="game-card"><strong>Accepted Answer:</strong> ${E.escapeHtml(root.formatAnswerKeySummary({ answerKey: st.revealedAnswerKey }))}</div>` : ''}
            ` : `
              <div class="arena-tiles-grid">
                ${opts.map((o, idx) => {
                  const selected = selectedChoice === o.id;
                  const correctId = revealKey?.correctOptionId ?? revealKey?.correctBoolean;
                  let stateCls = '';
                  let badgeLabel = KEY_LETTERS[idx] || idx + 1;
                  if (isRevealed && revealKey) {
                    if (o.id === correctId) { stateCls = 'is-correct'; badgeLabel = '✓'; }
                    else if (selected) { stateCls = 'is-wrong'; badgeLabel = '✕'; }
                    else stateCls = 'is-dimmed';
                  } else if (selected) stateCls = 'selected';
                  return `
                    <button type="button" class="arena-tile ${stateCls}" ${isRevealed || isAnswered ? 'disabled' : ''} onclick="selectLiveTileAnswer(${typeof o.id === 'boolean' ? o.id : `'${E.escapeAttr(o.id)}'`})">
                      <span class="arena-key-badge">${badgeLabel}</span>
                      <span style="flex:1;">${E.renderMathHtml(o.textMd, true)}</span>
                    </button>`;
                }).join('')}
              </div>
            `}

            ${R.questions?.length > 1 ? `
              <div class="runner-nav-card runner-action-bar">
                <div class="runner-nav-actions">
                  <button type="button" class="btn-arcade btn-arcade-surface" ${displayIdx === 0 ? 'disabled' : ''} onclick="goToLiveQuestion(${displayIdx - 1});">← Prev</button>
                  <button id="liveSkipBtn" type="button" class="btn-arcade btn-arcade-surface" ${(R.answersByIdx?.[displayIdx] || isRevealed || isAnswered) ? 'disabled' : ''} onclick="skipLiveQuestion();">⏭ Skip</button>
                  <button type="button" class="btn-arcade btn-arcade-indigo runner-next-btn" ${displayIdx >= totalLiveQ - 1 ? 'disabled' : ''} onclick="goToLiveQuestion(${displayIdx + 1});">Next →</button>
                </div>
              </div>` : (totalLiveQ > 1 ? `
              <div class="runner-nav-bar runner-nav-card">
                <span class="game-pill pill-neutral">Synced to host · Q ${displayIdx + 1} / ${totalLiveQ}</span>
              </div>` : '')}
          </div>

          ${R.questions?.length > 1 ? `
            <aside class="runner-sidebar-col" aria-label="Question navigator">
              <div class="runner-nav-card runner-palette-card">
                <div class="runner-palette-head">
                  <span>Questions</span>
                  <span>${Object.keys(R.answersByIdx || {}).length} / ${totalLiveQ}</span>
                </div>
                <div class="runner-palette-legend">
                  <span><i class="legend-dot is-answered"></i>Answered</span>
                  <span><i class="legend-dot is-skipped"></i>Skipped</span>
                  <span><i class="legend-dot is-current"></i>Current</span>
                </div>
                <div class="palette-grid" aria-label="Live question navigation">
                  ${R.questions.map((_, idx) => `
                    <button type="button" class="palette-pill ${R.answersByIdx?.[idx] ? 'is-answered' : ''} ${R.skippedByIdx?.[idx] ? 'is-skipped' : ''} ${idx === displayIdx ? 'is-current' : ''}" data-live-q-idx="${idx}" onclick="goToLiveQuestion(${idx});">${idx + 1}</button>
                  `).join('')}
                </div>
              </div>
            </aside>` : ''}
        </div>
      </div>`;
    const nextGrid = ov.querySelector?.('.palette-grid');
    if (nextGrid) {
      if (savedPaletteTop) nextGrid.scrollTop = savedPaletteTop;
      if (savedPaletteLeft) nextGrid.scrollLeft = savedPaletteLeft;
    }
    if (wasShielded) showPrivacyShield(prevShieldReason);
    updateLiveRunnerTimerDom();
  }

  // ========================================================================
  // 5. Scheduled Examination & Self-Paced Practice Runner (Crash Recovery!)
  // ========================================================================
  async function openExamRunner(quiz, mode, playerName) {
    cleanupRunner({ keepFullscreen: true });
    const user = await FB.ensureAnonymousGuest(playerName);

    // Check attempt limit and schedule window for Exams
    const prevAttempts = (S.workspace.attempts || []).filter(a => a.quizId === quiz.id && a.participantUid === user.uid);
    if (mode === 'exam') {
      if (quiz.maxAttempts && prevAttempts.length >= quiz.maxAttempts) {
        return root.showAppPrompt({ title: 'Attempt Limit Reached', message: `You have already used all ${quiz.maxAttempts} allowed attempt(s) for this examination.` });
      }
      const nowIso = new Date().toISOString();
      if (quiz.startAt && nowIso < new Date(quiz.startAt).toISOString()) {
        return root.showAppPrompt({ title: 'Exam Not Open Yet', message: `Scheduled start: ${new Date(quiz.startAt).toLocaleString()}` });
      }
      if (quiz.endAt && nowIso > new Date(quiz.endAt).toISOString()) {
        return root.showAppPrompt({ title: 'Exam Window Closed', message: `Closed on ${new Date(quiz.endAt).toLocaleString()}` });
      }
    }

    const sampledQuestions = E.sampleQuizQuestions(quiz.questions || [], {
      pools: quiz.pools,
      shuffleQuestions: quiz.shuffleQuestions,
      shuffleOptions: quiz.shuffleOptions,
      highEntropy: true,
      seed: `${quiz.id}_${user.uid}_${Date.now()}_${Math.random()}`
    });

    setHudRoomPill(quiz.joinCode || null);
    S.runner = {
      type: 'exam',
      mode,
      uid: user.uid,
      isGuest: Boolean(user.isAnonymous),
      playerName,
      quiz,
      questions: sampledQuestions,
      phase: 'instructions', // 'instructions' | 'active' | 'results'
      currentIndex: 0,
      answers: {},
      flagged: {},
      tabSwitchCount: 0,
      suspiciousLog: [],
      startedAtMs: null,
      unlimitedTime: Number(quiz.durationMinutes) === 0,
      remainingSec: Number(quiz.durationMinutes) === 0 ? 0 : (Number(quiz.durationMinutes) || 15) * 60,
      practiceChecked: {},
      instantChecked: {},
      localStreak: 0,
      localBestStreak: 0,
      questionPointsById: {},
      reviewKeys: null,
      gradedResult: null,
      calcOpen: false
    };
    ensureRunnerReviewKeys(S.runner);

    document.body.classList.add('scroll-locked');
    document.getElementById('runnerOverlay').style.display = 'flex';
    attachRunnerIntegrityListeners();
    renderExamRunnerOverlay();
  }

  function pauseAndExitExam() {
    const R = S.runner;
    if (!R || R.type !== 'exam' || R.phase !== 'active') return;
    if (R._autoNextTimer) {
      clearTimeout(R._autoNextTimer);
      R._autoNextTimer = null;
    }
    R.pausedAtMs = Date.now();
    persistExamAutosave();
    cleanupRunner();
    if (typeof root.renderCurrentView === 'function') root.renderCurrentView();
    root.showToast('Test paused & saved! Resume anytime from where you left off.');
  }

  const EXAM_BASE_RECOVERY_KEY = 'quizpilot_active_attempt_base_v2';

  function writeExamRecoveryBase(R) {
    if (!R || R.type !== 'exam') return;
    try {
      localStorage.setItem(EXAM_BASE_RECOVERY_KEY, JSON.stringify({
        quiz: R.quiz,
        questions: R.questions,
        uid: R.uid,
        playerName: R.playerName
      }));
      R._baseSaved = true;
    } catch {}
  }

  function clearExamRecoveryKeys() {
    try {
      localStorage.removeItem(root.CRASH_RECOVERY_KEY);
      localStorage.removeItem(EXAM_BASE_RECOVERY_KEY);
    } catch {}
  }

  async function resumeSavedExam() {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(root.CRASH_RECOVERY_KEY) || 'null'); } catch {}
    if (!saved) return;
    let merged = saved;
    if (saved._usesBase || !saved.questions) {
      let base = null;
      try { base = JSON.parse(localStorage.getItem(EXAM_BASE_RECOVERY_KEY) || 'null'); } catch {}
      if (base && base.quiz && Array.isArray(base.questions)) {
        merged = { ...base, ...saved };
      } else {
        clearExamRecoveryKeys();
        return root.showToast('Saved attempt data was unavailable — please start the quiz again.');
      }
    }
    enterTestFullscreen();
    cleanupRunner({ keepFullscreen: true });
    setHudRoomPill(merged.quiz?.joinCode || null);
    S.runner = { ...merged, phase: 'active', pausedAtMs: null, _baseSaved: true };
    document.body.classList.add('scroll-locked');
    document.getElementById('runnerOverlay').style.display = 'flex';
    attachRunnerIntegrityListeners();
    if (!S.runner.instantChecked) S.runner.instantChecked = {};
    if (!S.runner.practiceChecked) S.runner.practiceChecked = {};
    if (!S.runner.reviewKeys && S.runner.quiz) {
      if (S.runner.mode === 'practice') {
        S.runner.reviewKeys = await ensureRunnerReviewKeys(S.runner);
      } else {
        ensureRunnerReviewKeys(S.runner);
      }
    }
    startExamTimerLoop();
    renderExamRunnerOverlay();
  }

  function onRunnerVisibilityChange() {
    if (document.visibilityState === 'hidden') {
      recordIntegrityViolation('app_backgrounded');
      showPrivacyShield('background');
    } else if (document.visibilityState === 'visible') {
      onRunnerWindowFocus();
    }
  }

  function persistExamAutosave() {
    clearTimeout(examAutosaveTimer);
    examAutosaveTimer = null;
    const R = S.runner;
    if (!R || R.type !== 'exam' || R.phase !== 'active') return;
    try {
      if (!R._baseSaved) writeExamRecoveryBase(R);
      // Save only the tiny dynamic delta (< 1 KB) instead of re-serializing all questions & diagrams!
      localStorage.setItem(root.CRASH_RECOVERY_KEY, JSON.stringify({
        type: 'exam',
        phase: R.phase,
        mode: R.mode,
        quizTitle: R.quiz?.title || 'Quiz',
        quizId: R.quiz?.id || null,
        currentIndex: R.currentIndex || 0,
        answers: R.answers || {},
        skipped: R.skipped || {},
        flagged: R.flagged || {},
        instantChecked: R.instantChecked || {},
        practiceChecked: R.practiceChecked || {},
        localStreak: R.localStreak || 0,
        localBestStreak: R.localBestStreak || 0,
        questionPointsById: R.questionPointsById || {},
        tabSwitchCount: R.tabSwitchCount || 0,
        suspiciousLog: R.suspiciousLog || [],
        startedAtMs: R.startedAtMs || null,
        unlimitedTime: Boolean(R.unlimitedTime),
        remainingSec: R.remainingSec || 0,
        pausedAtMs: R.pausedAtMs || null,
        _usesBase: true
      }));
    } catch {}
  }

  function scheduleExamAutosave() {
    clearTimeout(examAutosaveTimer);
    examAutosaveTimer = setTimeout(persistExamAutosave, 250);
  }

  async function beginActiveExamPhase() {
    const R = S.runner;
    if (!R) return;
    // Call fullscreen synchronously inside the click gesture before any await
    enterTestFullscreen();
    R.phase = 'active';
    R.startedAtMs = Date.now();
    if (R.mode === 'practice') {
      R.reviewKeys = await ensureRunnerReviewKeys(R);
    } else if (!R.reviewKeys) {
      ensureRunnerReviewKeys(R);
    }
    document.addEventListener('fullscreenchange', onRunnerFullscreenChange);
    document.addEventListener('webkitfullscreenchange', onRunnerFullscreenChange);
    persistExamAutosave();
    startExamTimerLoop();
    renderExamRunnerOverlay();
  }

  function startExamTimerLoop() {
    clearInterval(runnerTimerHandle);
    runnerTimerHandle = setInterval(() => {
      const R = S.runner;
      if (!R || R.type !== 'exam' || R.phase !== 'active') return;
      if (R.mode === 'exam' && !R.unlimitedTime && Number(R.quiz?.durationMinutes) !== 0) {
        R.remainingSec = Math.max(0, R.remainingSec - 1);
        const pill = document.getElementById('examTimerPill');
        if (pill) {
          const m = Math.floor(R.remainingSec / 60);
          const s = R.remainingSec % 60;
          pill.textContent = `⏱ ${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
        }
        if (R.remainingSec % 5 === 0) persistExamAutosave();
        if (R.remainingSec <= 0) submitActiveExam(true);
      }
    }, 1000);
  }

  function setExamAnswer(qId, ansObj) {
    const R = S.runner;
    if (!R) return;
    const curQ = R.questions?.[R.currentIndex];
    const alreadyRevealed = Boolean(R.practiceChecked?.[qId] || R.instantChecked?.[qId]);
    if (alreadyRevealed && curQ && (curQ.type === 'single_mcq' || curQ.type === 'true_false')) return;

    R.answers[qId] = ansObj;
    if (R.skipped && ansObj) delete R.skipped[qId];
    scheduleExamAutosave();

    const grid = document.querySelector('#runnerOverlay .arena-tiles-grid');
    const instantKey = (curQ && (curQ.type === 'single_mcq' || curQ.type === 'true_false'))
      ? getAnswerKeyForQuestion(R, curQ, R.currentIndex)
      : null;

    if (curQ && curQ.id === qId && grid && !alreadyRevealed && (curQ.type === 'single_mcq' || curQ.type === 'multi_mcq' || curQ.type === 'true_false')) {
      if (instantKey && ansObj && (curQ.type === 'single_mcq' || curQ.type === 'true_false')) {
        if (!R.instantChecked) R.instantChecked = {};
        R.instantChecked[qId] = true;
        if (R.mode === 'practice') {
          if (!R.practiceChecked) R.practiceChecked = {};
          R.practiceChecked[qId] = true;
        }
        const g = E.gradeQuestion({ ...curQ, answerKey: instantKey }, ansObj);
        if (!R.questionPointsById) R.questionPointsById = {};
        const awarded = Number(g.awardedMarks) || 0;
        const ptsInfo = { points: awarded, isCorrect: Boolean(g.isCorrect) };
        R.questionPointsById[qId] = ptsInfo;
        if (g.isCorrect) {
          R.localStreak = (Number(R.localStreak) || 0) + 1;
          R.localBestStreak = Math.max(Number(R.localBestStreak) || 0, R.localStreak);
          if (Sfx) Sfx.correct(R.localStreak);
          spawnFloatingXpPopup(`+${awarded} ${Math.abs(awarded) === 1 ? 'pt' : 'pts'}`);
        } else {
          R.localStreak = 0;
          if (Sfx) Sfx.wrong();
        }
        const ptsEl = document.getElementById('examQuestionPtsPill');
        if (ptsEl) {
          ptsEl.outerHTML = renderQuestionPointsPillHtml('examQuestionPtsPill', ptsInfo, false);
        }
        updateRunnerStreakDom(R);
        applyInstantTileGlowClasses(grid, curQ, ansObj, instantKey);
        if (R.mode === 'practice') {
          const expWrap = document.getElementById('examExplanationWrap');
          const expText = R.reviewKeys?.explanationsByQuestionId?.[curQ.id] || curQ.explanationMd;
          if (expWrap) {
            expWrap.innerHTML = `
              <div class="game-card" style="background:var(--bg-elevated);">
                <strong>Answer Key:</strong> ${E.escapeHtml(root.formatAnswerKeySummary({ answerKey: instantKey }))}
                ${expText ? `<div style="margin-top:6px; color:var(--text-sub);">${E.renderMathHtml(expText)}</div>` : ''}
              </div>`;
          }
        }
        scheduleExamAutosave();
      } else {
        if (Sfx) Sfx.click();
        const tiles = grid.querySelectorAll('.arena-tile');
        tiles.forEach((tile, idx) => {
          let isSel = false;
          if (curQ.type === 'single_mcq') {
            isSel = tile.dataset.optId === ansObj?.optionId;
          } else if (curQ.type === 'multi_mcq') {
            isSel = Array.isArray(ansObj?.optionIds) && ansObj.optionIds.includes(tile.dataset.optId);
            const badge = tile.querySelector('.arena-key-badge');
            if (badge) badge.textContent = isSel ? '✓' : (KEY_LETTERS[idx] || idx + 1);
          } else if (curQ.type === 'true_false') {
            isSel = String(ansObj?.value) === tile.dataset.tfVal;
          }
          tile.classList.toggle('selected', isSel);
        });
      }
      const pill = document.querySelector(`#runnerOverlay .palette-pill[data-q-idx="${R.currentIndex}"]`);
      if (pill) {
        pill.classList.remove('is-skipped');
        pill.classList.toggle('is-answered', Boolean(ansObj));
      }
      const seg = document.querySelector(`#runnerOverlay .aaa-prog-seg[data-q-idx="${R.currentIndex}"]`);
      if (seg && !seg.classList.contains('is-current')) seg.classList.toggle('is-done', Boolean(ansObj));
      const skipBtn = document.getElementById('examSkipBtn');
      if (skipBtn) skipBtn.disabled = Boolean(ansObj);

      if ((curQ.type === 'single_mcq' || curQ.type === 'true_false') && ansObj && R.mode !== 'practice' && R.currentIndex < R.questions.length - 1) {
        const expectedIdx = R.currentIndex;
        const delayMs = instantKey ? 950 : 180;
        if (R._autoNextTimer) clearTimeout(R._autoNextTimer);
        R._autoNextTimer = setTimeout(() => {
          R._autoNextTimer = null;
          const cur = S.runner;
          if (!cur || cur.type !== 'exam' || cur.phase !== 'active') return;
          if (cur.currentIndex === expectedIdx) goToExamQuestion(expectedIdx + 1);
        }, delayMs);
      }
      return;
    }

    if (Sfx) Sfx.click();
    renderExamRunnerOverlay();
  }

  function skipExamQuestion() {
    const R = S.runner;
    if (!R || R.type !== 'exam' || R.phase !== 'active') return;
    const q = R.questions?.[R.currentIndex];
    if (!q) return;
    if (R.answers?.[q.id]) {
      root.showToast('Question already answered — skip disabled.');
      return;
    }
    if (!R.skipped) R.skipped = {};
    delete R.answers[q.id];
    R.skipped[q.id] = true;
    const pill = document.querySelector(`#runnerOverlay .palette-pill[data-q-idx="${R.currentIndex}"]`);
    if (pill) {
      pill.classList.remove('is-answered');
      pill.classList.add('is-skipped');
    }
    if (Sfx) Sfx.click();
    scheduleExamAutosave();
    if (R.currentIndex < R.questions.length - 1) {
      goToExamQuestion(R.currentIndex + 1);
    } else {
      root.showToast('Skipped last question — click Submit when ready.');
    }
  }

  function toggleFlagQuestion(qId) {
    const R = S.runner;
    if (!R) return;
    R.flagged[qId] = !R.flagged[qId];
    persistExamAutosave();
    renderExamRunnerOverlay();
  }

  function checkPracticeInstantAnswer(qId) {
    const R = S.runner;
    if (!R) return;
    const qIdx = (R.questions || []).findIndex(x => x.id === qId);
    const q = qIdx >= 0 ? R.questions[qIdx] : null;
    const key = getAnswerKeyForQuestion(R, q, qIdx);
    if (!key) return;
    if (!R.practiceChecked) R.practiceChecked = {};
    R.practiceChecked[qId] = true;
    const g = E.gradeQuestion({ ...q, answerKey: key }, R.answers[qId]);
    if (!R.questionPointsById) R.questionPointsById = {};
    if (!R.questionPointsById[qId]) {
      const awarded = Number(g.awardedMarks) || 0;
      R.questionPointsById[qId] = { points: awarded, isCorrect: Boolean(g.isCorrect) };
      if (g.isCorrect) {
        R.localStreak = (Number(R.localStreak) || 0) + 1;
        R.localBestStreak = Math.max(Number(R.localBestStreak) || 0, R.localStreak);
      } else {
        R.localStreak = 0;
      }
    }
    if (Sfx) {
      if (g.isCorrect) Sfx.correct(R.localStreak || 1);
      else Sfx.wrong();
    }
    renderExamRunnerOverlay();
  }

  function renderSubmitReviewScreenHtml({ title, items, filter = 'all', onConfirmCall }) {
    const total = items.length;
    const answeredCount = items.filter(x => x.answered).length;
    const skippedCount = items.filter(x => !x.answered && x.skipped).length;
    const unansweredCount = items.filter(x => !x.answered && !x.skipped).length;
    const flaggedCount = items.filter(x => x.flagged).length;
    const pendingTotal = skippedCount + unansweredCount;

    const filtered = items.filter(x => {
      if (filter === 'pending') return !x.answered;
      if (filter === 'flagged') return x.flagged;
      if (filter === 'answered') return x.answered;
      return true;
    });

    return `
      <div class="runner-hud">
        <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
          <strong>Review &amp; Submit</strong>
          <span class="game-pill pill-exam">${E.escapeHtml(title)}</span>
        </div>
        <button type="button" class="btn-arcade btn-arcade-surface btn-sm-arcade" onclick="closeSubmitReview()">← Back to Quiz</button>
      </div>
      <div class="runner-body">
        <div class="arena-centered-wrap">
          <div class="game-card submit-review-card">
            <span class="aaa-kicker">CONFIRM SUBMISSION</span>
            <h2 style="font-size:1.45rem; margin:8px 0 4px;">Check Your Answers Before Submitting</h2>
            <p style="font-size:0.88rem; color:var(--text-secondary);">Tap any question number below to jump back and change your answer. Once confirmed, you will move to the leaderboard.</p>

            <div class="submit-review-stats">
              <div class="submit-stat-tile">
                <span class="submit-stat-num">${total}</span>
                <span class="submit-stat-label">Total</span>
              </div>
              <div class="submit-stat-tile is-answered">
                <span class="submit-stat-num">${answeredCount}</span>
                <span class="submit-stat-label">Answered</span>
              </div>
              <div class="submit-stat-tile is-skipped">
                <span class="submit-stat-num">${skippedCount}</span>
                <span class="submit-stat-label">Skipped</span>
              </div>
              <div class="submit-stat-tile is-unanswered">
                <span class="submit-stat-num">${unansweredCount}</span>
                <span class="submit-stat-label">Unanswered</span>
              </div>
            </div>

            ${pendingTotal > 0
              ? `<div class="submit-warning-banner">⚠ You still have <strong>${pendingTotal}</strong> unanswered or skipped question${pendingTotal === 1 ? '' : 's'}.</div>`
              : `<div class="submit-ready-banner">✓ All ${total} questions have been answered! You're ready to submit.</div>`}

            <div class="submit-filter-row" role="tablist" aria-label="Filter questions">
              <button type="button" class="arena-subtab-btn ${filter === 'all' ? 'active' : ''}" onclick="setSubmitReviewFilter('all')">All (${total})</button>
              <button type="button" class="arena-subtab-btn ${filter === 'pending' ? 'active' : ''}" onclick="setSubmitReviewFilter('pending')">Unanswered (${pendingTotal})</button>
              ${flaggedCount > 0 ? `<button type="button" class="arena-subtab-btn ${filter === 'flagged' ? 'active' : ''}" onclick="setSubmitReviewFilter('flagged')">Flagged (${flaggedCount})</button>` : ''}
              <button type="button" class="arena-subtab-btn ${filter === 'answered' ? 'active' : ''}" onclick="setSubmitReviewFilter('answered')">Answered (${answeredCount})</button>
            </div>

            <div class="submit-review-grid">
              ${filtered.length ? filtered.map(it => `
                <button type="button" class="palette-pill ${it.answered ? 'is-answered' : ''} ${!it.answered && it.skipped ? 'is-skipped' : ''} ${it.flagged ? 'is-flagged' : ''}" onclick="jumpFromSubmitReview(${it.idx})">${it.idx + 1}</button>
              `).join('') : `<p style="font-size:0.86rem; color:var(--text-secondary); padding:8px 0;">No questions in this filter.</p>`}
            </div>

            <div class="submit-review-actions">
              <button type="button" class="btn-arcade btn-arcade-surface" onclick="closeSubmitReview()">← Modify Answers</button>
              <button type="button" class="btn-arcade btn-arcade-emerald" onclick="${onConfirmCall}">✓ Confirm &amp; View Leaderboard</button>
            </div>
          </div>
        </div>
      </div>`;
  }

  function openSubmitReview(filter = 'all') {
    const R = S.runner;
    if (!R) return;
    if (R._autoNextTimer) {
      clearTimeout(R._autoNextTimer);
      R._autoNextTimer = null;
    }
    R.submitReviewFilter = filter || 'all';
    if (Sfx) Sfx.click();
    if (R.type === 'live') {
      R.liveReviewOpen = true;
      renderLiveParticipantOverlay();
      return;
    }
    if (R.phase === 'results') return;
    R.phase = 'review_submit';
    renderExamRunnerOverlay();
  }

  function setSubmitReviewFilter(filter) {
    const R = S.runner;
    if (!R) return;
    R.submitReviewFilter = filter || 'all';
    if (R.type === 'live') renderLiveParticipantOverlay();
    else renderExamRunnerOverlay();
  }

  function closeSubmitReview() {
    const R = S.runner;
    if (!R) return;
    if (R.type === 'live') {
      R.liveReviewOpen = false;
      renderLiveParticipantOverlay();
      return;
    }
    if (R.phase === 'review_submit') {
      R.phase = 'active';
      renderExamRunnerOverlay();
    }
  }

  function jumpFromSubmitReview(idx) {
    const R = S.runner;
    if (!R) return;
    if (R.type === 'live') {
      R.liveReviewOpen = false;
      goToLiveQuestion(idx);
      renderLiveParticipantOverlay();
      return;
    }
    R.phase = 'active';
    R.currentIndex = Math.max(0, Math.min((R.questions?.length || 1) - 1, Number(idx) || 0));
    scheduleExamAutosave();
    renderExamRunnerOverlay();
  }

  function confirmLiveSubmitToLeaderboard() {
    const R = S.runner;
    if (!R || R.type !== 'live') return;
    hidePrivacyShield();
    const ov = document.getElementById('runnerOverlay');
    if (ov) ov.classList.remove('is-anti-copy');
    R.liveReviewOpen = false;
    if (R.isSimulated) {
      R.session.status = 'ended';
      R.session.leaderboard = buildSimLeaderboard(R);
    } else {
      R.liveFinished = true;
    }
    if (!R._liveXpRecorded) {
      R._liveXpRecorded = true;
      recordXpAndAttemptAfterLiveMatch(R);
    }
    if (Sfx) Sfx.podium();
    if (AI && typeof AI.launchConfetti === 'function') AI.launchConfetti(1800);
    renderLiveParticipantOverlay();
  }

  async function submitActiveExam(autoTimeout = false) {
    const R = S.runner;
    if (!R || R.phase === 'results') return;
    if (!autoTimeout) {
      openSubmitReview('all');
      return;
    }

    clearInterval(runnerTimerHandle);
    hidePrivacyShield();
    const ovSubmit = document.getElementById('runnerOverlay');
    if (ovSubmit) ovSubmit.classList.remove('is-anti-copy');
    clearExamRecoveryKeys();
    if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});

    // Fetch review keys if allowed or creator is testing own quiz
    let keyData = R.reviewKeys || await FB.fetchReviewKeysForParticipant(R.quiz);
    if (!keyData && S.user && S.user.uid === R.quiz.ownerUid) {
      const full = await FB.loadQuizWithKeysForCreator(R.quiz.id);
      if (full) {
        const keysByQuestionId = {};
        const explanationsByQuestionId = {};
        full.fullQuestions.forEach(q => { keysByQuestionId[q.id] = q.answerKey; explanationsByQuestionId[q.id] = q.explanationMd; });
        keyData = { keysByQuestionId, explanationsByQuestionId };
      }
    }

    const durationSec = Math.max(1, Math.round((Date.now() - (R.startedAtMs || Date.now())) / 1000));
    let attemptPayload;

    if (keyData?.keysByQuestionId) {
      const qsWithKeys = R.questions.map(q => ({
        ...q,
        answerKey: keyData.keysByQuestionId[q.id] || null,
        shortAnswerRules: keyData.shortRulesByQuestionId?.[q.id] || q.shortAnswerRules || null
      }));
      const graded = E.gradeAttempt({
        questions: qsWithKeys,
        answersByQuestionId: R.answers,
        negativeMarkingFloorZero: true,
        partialCreditMode: R.quiz.partialCreditMode || 'none'
      });
      const pct = graded.maxScore > 0 ? Math.round((graded.score / graded.maxScore) * 100) : graded.accuracyPct;
      attemptPayload = {
        quizId: R.quiz.id,
        quizTitle: R.quiz.title,
        ownerUid: R.quiz.ownerUid,
        participantUid: R.uid,
        participantName: R.playerName,
        isGuest: R.isGuest,
        mode: R.mode,
        status: 'graded',
        ...graded,
        passed: pct >= (R.quiz.passingPercent || 50),
        durationSec,
        answersByQuestionId: R.answers,
        tabSwitchCount: R.tabSwitchCount,
        suspiciousLog: R.suspiciousLog
      };
    } else {
      attemptPayload = {
        quizId: R.quiz.id,
        quizTitle: R.quiz.title,
        ownerUid: R.quiz.ownerUid,
        participantUid: R.uid,
        participantName: R.playerName,
        isGuest: R.isGuest,
        mode: R.mode,
        status: 'submitted_pending_grade',
        score: 0,
        rawScore: 0,
        maxScore: R.quiz.totalMarks || R.questions.length,
        accuracyPct: 0,
        correctCount: 0,
        incorrectCount: 0,
        unansweredCount: R.questions.length - Object.keys(R.answers).length,
        passed: false,
        durationSec,
        answersByQuestionId: R.answers,
        tabSwitchCount: R.tabSwitchCount,
        suspiciousLog: R.suspiciousLog
      };
    }

    const savedAttempt = await FB.saveAttempt(attemptPayload);
    S.workspace.attempts = [savedAttempt, ...(S.workspace.attempts || []).filter(a => a.id !== savedAttempt.id)];
    S.runner.gradedResult = savedAttempt;
    S.runner.reviewKeys = keyData;
    S.runner.phase = 'results';

    const prevXp = S.profile?.xp || 0;
    const oldLv = root.getPlayerLevelInfo ? root.getPlayerLevelInfo(prevXp).level : Math.floor(prevXp / 500) + 1;
    const gainedXp = 40 + (savedAttempt.correctCount || 0) * 25;
    S.runner.prevXpBeforeMatch = prevXp;
    S.runner.lastXpAwarded = gainedXp;
    S.profile.xp = prevXp + gainedXp;
    const newLv = root.getPlayerLevelInfo ? root.getPlayerLevelInfo(S.profile.xp).level : Math.floor(S.profile.xp / 500) + 1;
    if (S.user && !S.user.isAnonymous) await FB.updateUserProfile(S.user.uid, { xp: S.profile.xp }).catch(() => {});

    if (newLv > oldLv && Sfx) Sfx.levelUp();
    else if (savedAttempt.accuracyPct >= 70) {
      if (Sfx) Sfx.podium();
      AI.launchConfetti(2200);
    } else if (Sfx) {
      Sfx.podium();
    }
    root.updateHud();
    renderExamRunnerOverlay();
  }

  function goToExamQuestion(nextIdx) {
    const R = S.runner;
    if (!R || R.type !== 'exam' || R.phase !== 'active') return;
    if (R._autoNextTimer) {
      clearTimeout(R._autoNextTimer);
      R._autoNextTimer = null;
    }
    const clamped = Math.max(0, Math.min(R.questions.length - 1, Number(nextIdx) || 0));
    if (clamped === R.currentIndex) return;
    const prevIdx = R.currentIndex;
    R.currentIndex = clamped;
    scheduleExamAutosave();

    // Fast in-place swap of ONLY the question card, options, and explanation (zero full-page rebuild)
    const q = R.questions[clamped];
    const qCard = document.getElementById('examActiveQuestionCard');
    const optWrap = document.getElementById('examOptionsWrap');
    const expWrap = document.getElementById('examExplanationWrap');
    const counterPill = document.getElementById('examQCounterPill');
    const prevBtn = document.getElementById('examPrevBtn');
    const skipBtn = document.getElementById('examSkipBtn');
    const nextBtn = document.getElementById('examNextBtn');
    const checkBtn = document.getElementById('examCheckBtn');
    const progFill = document.getElementById('examProgressFill');

    if (q && qCard && optWrap && expWrap) {
      if (counterPill) counterPill.textContent = `Q${clamped + 1} / ${R.questions.length}`;
      if (prevBtn) prevBtn.disabled = clamped === 0;
      if (skipBtn) skipBtn.disabled = Boolean(R.answers?.[q.id]);
      if (nextBtn) nextBtn.disabled = clamped >= R.questions.length - 1;
      if (checkBtn) checkBtn.setAttribute('onclick', `checkPracticeInstantAnswer('${E.escapeAttr(q.id)}')`);
      if (progFill) progFill.style.width = `${Math.round(((clamped + 1) / Math.max(1, R.questions.length)) * 100)}%`;

      qCard.innerHTML = `
        <div class="runner-q-header">
          <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap; min-width:0;">
            <span class="game-pill pill-neutral">${q.marks || 1} Marks${q.negativeMarks ? ` · -${q.negativeMarks}` : ''}</span>
            ${renderQuestionPointsPillHtml('examQuestionPtsPill', R.questionPointsById?.[q.id] || null, false)}
          </div>
          <button class="btn-arcade btn-arcade-surface btn-sm-arcade runner-hud-btn" onclick="toggleFlagQuestion('${E.escapeAttr(q.id)}')">${R.flagged[q.id] ? '🚩 Flagged' : '🏳 Review'}</button>
        </div>
        <div class="runner-q-stem">${E.renderMathHtml(q.stemMd)}</div>
        ${E.sanitizeImageDataUrl(q.cropDataUrl) ? `<img src="${E.sanitizeImageDataUrl(q.cropDataUrl)}" class="crop-thumb" style="margin-top:12px;" alt="Figure">` : ''}`;

      const myAns = R.answers[q.id];
      const checkedNow = Boolean(R.practiceChecked?.[q.id] || R.instantChecked?.[q.id]);
      const showExp = Boolean(R.practiceChecked?.[q.id] && R.mode === 'practice');
      const practiceKey = getAnswerKeyForQuestion(R, q, clamped);
      optWrap.innerHTML = renderExamInputControls(q, myAns, checkedNow, practiceKey);

      expWrap.innerHTML = (showExp && practiceKey) ? `
        <div class="game-card" style="background:var(--bg-elevated);">
          <strong>Answer Key:</strong> ${E.escapeHtml(root.formatAnswerKeySummary({ answerKey: practiceKey }))}
          ${(R.reviewKeys?.explanationsByQuestionId?.[q.id] || q.explanationMd) ? `<div style="margin-top:6px; color:var(--text-sub);">${E.renderMathHtml(R.reviewKeys?.explanationsByQuestionId?.[q.id] || q.explanationMd)}</div>` : ''}
        </div>` : '';

      const oldPill = document.querySelector(`#runnerOverlay .palette-pill[data-q-idx="${prevIdx}"]`);
      const newPill = document.querySelector(`#runnerOverlay .palette-pill[data-q-idx="${clamped}"]`);
      if (oldPill) oldPill.classList.remove('is-current');
      if (newPill) newPill.classList.add('is-current');

      const oldSeg = document.querySelector(`#runnerOverlay .aaa-prog-seg[data-q-idx="${prevIdx}"]`);
      const newSeg = document.querySelector(`#runnerOverlay .aaa-prog-seg[data-q-idx="${clamped}"]`);
      if (oldSeg) {
        oldSeg.classList.remove('is-current');
        if (R.answers[R.questions[prevIdx]?.id]) oldSeg.classList.add('is-done');
      }
      if (newSeg) {
        newSeg.classList.remove('is-done');
        newSeg.classList.add('is-current');
      }
      scrollCurrentPalettePillIntoView(`#runnerOverlay .palette-pill[data-q-idx="${clamped}"]`);
      return;
    }

    renderExamRunnerOverlay();
  }

  function renderExamRunnerOverlay() {
    const ov = document.getElementById('runnerOverlay');
    const R = S.runner;
    if (!ov || !R) return;

    if (R.phase === 'instructions') {
      ov.innerHTML = `
        <div class="runner-hud">
          <strong>${R.mode === 'exam' ? '📝 Examination Instructions' : '🎮 Practice Briefing'}</strong>
          <button class="btn-arcade btn-arcade-surface btn-sm-arcade" onclick="cleanupRunner()">Cancel</button>
        </div>
        <div class="runner-body">
          <div class="game-card" style="padding:30px;">
            <span class="game-pill ${R.mode==='exam'?'pill-exam':'pill-practice'}">${R.mode.toUpperCase()}</span>
            <h1 style="font-size:1.85rem; margin:10px 0 6px;">${E.escapeHtml(R.quiz.title)}</h1>
            <p style="color:var(--text-sub); margin-bottom:18px;">${E.escapeHtml(R.quiz.description || 'Answer all questions carefully. Progress autosaves locally.')}</p>
            <div class="hud-stats-grid" style="margin-bottom:20px;">
              <div class="hud-stat-card"><div><div class="game-stat-num">${R.questions.length}</div><div class="game-stat-label">Questions</div></div></div>
              <div class="hud-stat-card"><div><div class="game-stat-num">${Number(R.quiz.durationMinutes) === 0 ? 'Unlimited' : `${R.quiz.durationMinutes}m`}</div><div class="game-stat-label">Duration</div></div></div>
              <div class="hud-stat-card"><div><div class="game-stat-num">${R.quiz.passingPercent}%</div><div class="game-stat-label">Pass Mark</div></div></div>
              <div class="hud-stat-card"><div><div class="game-stat-num">${R.quiz.negativeMarking ? 'ON' : 'OFF'}</div><div class="game-stat-label">Neg Marking</div></div></div>
            </div>
            <p style="font-size:0.84rem; color:var(--text-muted); margin-bottom:18px;">
              ${R.mode === 'exam' ? 'ℹ️ Fullscreen mode and tab-switch telemetry are logged for creator review only (never treated automatically as misconduct).' : 'ℹ️ Self-paced Practice: check answers & read step-by-step explanations immediately.'}
            </p>
            <button class="btn-arcade btn-arcade-indigo" style="width:100%;" onclick="beginActiveExamPhase()">🚀 Begin Assessment</button>
          </div>
        </div>`;
      return;
    }

    if (R.phase === 'review_submit') {
      const items = (R.questions || []).map((q, idx) => ({
        idx,
        answered: Boolean(R.answers?.[q.id]),
        skipped: Boolean(R.skipped?.[q.id]),
        flagged: Boolean(R.flagged?.[q.id])
      }));
      ov.innerHTML = renderSubmitReviewScreenHtml({
        title: R.quiz?.title || 'Assessment',
        items,
        filter: R.submitReviewFilter || 'all',
        onConfirmCall: 'submitActiveExam(true)'
      });
      return;
    }

    if (R.phase === 'results') {
      if (R.showAnswerReview) {
        ov.innerHTML = renderAnswerReviewBoardHtml(R);
        return;
      }
      if (R.showAttemptSummary) {
        ov.innerHTML = renderAttemptSummaryBoardHtml(R);
        return;
      }
      const a = R.gradedResult;
      const isPending = a.status === 'submitted_pending_grade';
      const myAv = S.profile?.avatarConfig || (Av ? Av.loadLocalAvatarConfig() : null);
      const earnedXp = R.lastXpAwarded ?? (isPending ? 40 : 40 + (a.correctCount || 0) * 25);
      const prevXp = R.prevXpBeforeMatch ?? Math.max(0, (S.profile?.xp || 0) - earnedXp);
      const rivalBots = buildBotCompetitors().map((b, bi) => ({
        uid: b.uid,
        name: b.name,
        avatarConfig: b.avatarConfig,
        level: b.level || 1,
        score: Math.max(200, Math.round((a.score || 1) * 100 + (bi === 0 ? 120 : -80 * bi)))
      }));
      const myRow = {
        uid: R.uid,
        name: R.playerName,
        avatarConfig: myAv,
        level: R.myLevel || 1,
        score: isPending ? 0 : Math.round((a.score || 0) * 100)
      };
      const lb = toPublicLeaderboardEntries(isPending ? [myRow] : [myRow, ...rivalBots].sort((x, y) => y.score - x.score));

      ov.innerHTML = renderVictoryPodiumAndLeaderboardHtml({
        title: R.quiz.title,
        leaderboard: lb,
        selfUid: R.uid,
        mySummary: isPending ? 'SUBMITTED · AWAITING CREATOR GRADING' : `${a.score} / ${a.maxScore} MARKS (${a.accuracyPct}%)`,
        earnedXp,
        prevXp,
        canPlayAgain: false
      });
      return;
    }

    // Active Question Screen
    const q = R.questions[R.currentIndex];
    const m = Math.floor(R.remainingSec / 60);
    const s = R.remainingSec % 60;
    const myAns = R.answers[q.id];
    const checkedNow = Boolean(R.practiceChecked?.[q.id] || R.instantChecked?.[q.id]);
    const showExp = Boolean(R.practiceChecked?.[q.id] && R.mode === 'practice');
    const practiceKey = getAnswerKeyForQuestion(R, q, R.currentIndex);

    const prevExamGrid = ov.querySelector?.('.palette-grid');
    const savedExamTop = prevExamGrid ? prevExamGrid.scrollTop : 0;
    const savedExamLeft = prevExamGrid ? prevExamGrid.scrollLeft : 0;
    const wasExamShielded = ov.classList.contains('is-privacy-shielded');
    const prevExamShieldReason = R._shieldReason || 'background';

    ov.innerHTML = `
      <div class="runner-hud runner-hud-split">
        <div class="runner-hud-row-top">
          <div class="runner-hud-title-group">
            <strong class="runner-quiz-title">${E.escapeHtml(R.quiz.title)}</strong>
            <span id="examSwitchesPill" class="game-pill pill-warn" style="font-size:0.68rem; display:${R.tabSwitchCount > 0 ? 'inline-flex' : 'none'};">Flags: ${R.tabSwitchCount || 0}</span>
          </div>
          <div class="runner-hud-actions">
            ${(R.unlimitedTime || Number(R.quiz?.durationMinutes) === 0) ? `<button type="button" class="btn-arcade btn-arcade-surface btn-sm-arcade runner-hud-btn" onclick="pauseAndExitExam()">⏸ Pause</button>` : ''}
            <button type="button" class="btn-arcade btn-arcade-emerald btn-sm-arcade runner-hud-btn" onclick="openSubmitReview('all')">✓ Submit</button>
          </div>
        </div>
        <div class="runner-hud-row-meta">
          ${renderStreakPillHtml('examStreakPill', getRunnerCurrentStreak(R), false)}
          <span id="examQCounterPill" class="game-pill pill-exam runner-q-pill">Q${R.currentIndex + 1} / ${R.questions.length}</span>
          <span id="examTimerPill" class="game-pill ${(R.unlimitedTime || Number(R.quiz?.durationMinutes) === 0) ? 'pill-practice' : (R.remainingSec<60?'pill-live':'pill-neutral')} runner-timer-pill">${(R.unlimitedTime || Number(R.quiz?.durationMinutes) === 0) ? '∞ Unlimited' : `⏱ ${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}`}</span>
          <div class="runner-hud-meta-btns">
            <button type="button" class="btn-arcade btn-arcade-surface btn-sm-arcade runner-hud-btn" onclick="S.runner.calcOpen=!S.runner.calcOpen; renderExamRunnerOverlay();">🧮 Calc</button>
            ${(isFullscreenSupported() && !isFullscreenActive()) ? `<button type="button" class="btn-aaa btn-aaa-gold btn-sm-aaa runner-hud-btn" onclick="enterTestFullscreen()">⛶ Full</button>` : ''}
          </div>
        </div>
      </div>

      <div class="runner-body">
        ${renderAntiCaptureWatermarkHtml(R)}
        <div class="runner-arena-grid ${R.questions.length > 1 ? 'has-sidebar' : ''}">
          <div class="runner-main-col">
            ${R.questions.length > 40 ? `
              <div class="progress-track" aria-label="Quiz progress">
                <div id="examProgressFill" class="progress-fill" style="width:${Math.round(((R.currentIndex + 1) / Math.max(1, R.questions.length)) * 100)}%;"></div>
              </div>` : `
              <div class="aaa-match-progress-segments">
                ${R.questions.map((pq, idx) => `
                  <span class="aaa-prog-seg ${idx === R.currentIndex ? 'is-current' : R.answers[pq.id] ? 'is-done' : ''}" data-q-idx="${idx}"></span>
                `).join('')}
              </div>`}

            ${R.calcOpen ? `
              <div class="game-card" style="padding:14px;">
                <div style="display:flex; gap:8px; align-items:center;">
                  <input id="qpCalcExpr" class="arcade-input" placeholder="e.g. (12 * 4.5) / Math.sqrt(9) or Math.sin(Math.PI/6)">
                  <button class="btn-arcade btn-arcade-indigo btn-sm-arcade" onclick="evalScientificCalc()">=</button>
                  <strong id="qpCalcOut" style="min-width:90px; color:var(--gold);">0</strong>
                </div>
              </div>` : ''}

            <div id="examActiveQuestionCard" class="game-card runner-q-card">
              <div class="runner-q-header">
                <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap; min-width:0;">
                  <span class="game-pill pill-neutral">${q.marks || 1} Marks${q.negativeMarks ? ` · -${q.negativeMarks}` : ''}</span>
                  ${renderQuestionPointsPillHtml('examQuestionPtsPill', R.questionPointsById?.[q.id] || null, false)}
                </div>
                <button class="btn-arcade btn-arcade-surface btn-sm-arcade runner-hud-btn" onclick="toggleFlagQuestion('${E.escapeAttr(q.id)}')">${R.flagged[q.id] ? '🚩 Flagged' : '🏳 Review'}</button>
              </div>
              <div class="runner-q-stem">${E.renderMathHtml(q.stemMd)}</div>
              ${E.sanitizeImageDataUrl(q.cropDataUrl) ? `<img src="${E.sanitizeImageDataUrl(q.cropDataUrl)}" class="crop-thumb" style="margin-top:12px;" alt="Figure">` : ''}
            </div>

            <div id="examOptionsWrap">${renderExamInputControls(q, myAns, checkedNow, practiceKey)}</div>

            <div id="examExplanationWrap">${showExp && practiceKey ? `
              <div class="game-card" style="background:var(--bg-elevated);">
                <strong>Answer Key:</strong> ${E.escapeHtml(root.formatAnswerKeySummary({ answerKey: practiceKey }))}
                ${(R.reviewKeys?.explanationsByQuestionId?.[q.id] || q.explanationMd) ? `<div style="margin-top:6px; color:var(--text-sub);">${E.renderMathHtml(R.reviewKeys?.explanationsByQuestionId?.[q.id] || q.explanationMd)}</div>` : ''}
              </div>` : ''}</div>

            <div class="runner-nav-card runner-action-bar">
              <div class="runner-nav-actions">
                <button id="examPrevBtn" class="btn-arcade btn-arcade-surface" ${R.currentIndex===0 ? 'disabled' : ''} onclick="goToExamQuestion(S.runner.currentIndex - 1);">← Prev</button>
                ${R.mode === 'practice' ? `<button id="examCheckBtn" class="btn-arcade btn-arcade-gold" onclick="checkPracticeInstantAnswer('${E.escapeAttr(q.id)}')">💡 Check</button>` : ''}
                <button id="examSkipBtn" type="button" class="btn-arcade btn-arcade-surface" ${myAns ? 'disabled' : ''} onclick="skipExamQuestion();">⏭ Skip</button>
                <button id="examNextBtn" class="btn-arcade btn-arcade-indigo runner-next-btn" ${R.currentIndex>=R.questions.length-1 ? 'disabled' : ''} onclick="goToExamQuestion(S.runner.currentIndex + 1);">Next →</button>
              </div>
            </div>
          </div>

          ${R.questions.length > 1 ? `
            <aside class="runner-sidebar-col" aria-label="Question navigator">
              <div class="runner-nav-card runner-palette-card">
                <div class="runner-palette-head">
                  <span>Questions</span>
                  <span>${Object.keys(R.answers || {}).length} / ${R.questions.length}</span>
                </div>
                <div class="runner-palette-legend">
                  <span><i class="legend-dot is-answered"></i>Answered</span>
                  <span><i class="legend-dot is-skipped"></i>Skipped</span>
                  <span><i class="legend-dot is-flagged"></i>Flagged</span>
                  <span><i class="legend-dot is-current"></i>Current</span>
                </div>
                <div class="palette-grid" aria-label="Question navigation">
                  ${R.questions.map((pq, idx) => `
                    <button class="palette-pill ${R.answers[pq.id] ? 'is-answered' : ''} ${R.skipped?.[pq.id] ? 'is-skipped' : ''} ${R.flagged[pq.id] ? 'is-flagged' : ''} ${idx === R.currentIndex ? 'is-current' : ''}" data-q-idx="${idx}" onclick="goToExamQuestion(${idx});">${idx + 1}</button>
                  `).join('')}
                </div>
              </div>
            </aside>` : ''}
        </div>
      </div>`;
    const nextExamGrid = ov.querySelector?.('.palette-grid');
    if (nextExamGrid) {
      if (savedExamTop) nextExamGrid.scrollTop = savedExamTop;
      if (savedExamLeft) nextExamGrid.scrollLeft = savedExamLeft;
    }
    if (wasExamShielded) showPrivacyShield(prevExamShieldReason);
  }

  function renderExamInputControls(q, myAns, checkedNow, practiceKey) {
    const isRevealed = Boolean(checkedNow && practiceKey);
    if (q.type === 'single_mcq') {
      return `<div class="arena-tiles-grid">${(q.options || []).map((o, idx) => {
        const sel = myAns?.optionId === o.id;
        let cls = sel ? 'selected' : '';
        let badge = KEY_LETTERS[idx] || idx + 1;
        if (isRevealed) {
          if (o.id === practiceKey.correctOptionId) { cls = 'is-correct'; badge = '✓'; }
          else if (sel) { cls = 'is-wrong'; badge = '✕'; }
          else cls = 'is-dimmed';
        }
        return `<button type="button" class="arena-tile ${cls}" data-opt-id="${E.escapeAttr(o.id)}" ${isRevealed ? 'disabled' : ''} onclick="setExamAnswer('${E.escapeAttr(q.id)}', {type:'single_mcq', optionId:'${E.escapeAttr(o.id)}'})">
          <span class="arena-key-badge">${badge}</span>
          <span style="flex:1;">${E.renderMathHtml(o.textMd, true)}</span>
        </button>`;
      }).join('')}</div>`;
    }
    if (q.type === 'multi_mcq') {
      const chosen = myAns?.optionIds || [];
      const corrIds = isRevealed && Array.isArray(practiceKey.correctOptionIds) ? practiceKey.correctOptionIds : [];
      return `<div class="arena-tiles-grid">${(q.options || []).map((o, idx) => {
        const sel = chosen.includes(o.id);
        let cls = sel ? 'selected' : '';
        let badge = sel ? '✓' : (KEY_LETTERS[idx] || idx + 1);
        if (isRevealed) {
          if (corrIds.includes(o.id)) { cls = 'is-correct'; badge = '✓'; }
          else if (sel) { cls = 'is-wrong'; badge = '✕'; }
          else cls = 'is-dimmed';
        }
        return `<button type="button" class="arena-tile ${cls}" data-opt-id="${E.escapeAttr(o.id)}" ${isRevealed ? 'disabled' : ''} onclick="toggleMultiMcqOption('${E.escapeAttr(q.id)}','${E.escapeAttr(o.id)}')">
          <span class="arena-key-badge">${badge}</span>
          <span style="flex:1;">${E.renderMathHtml(o.textMd, true)}</span>
        </button>`;
      }).join('')}</div>`;
    }
    if (q.type === 'true_false') {
      return `<div class="arena-tiles-grid">${[
        { val: true, label: 'True', key: 'A' },
        { val: false, label: 'False', key: 'B' }
      ].map(item => {
        const sel = myAns?.value === item.val;
        let cls = sel ? 'selected' : '';
        let badge = item.key;
        if (isRevealed) {
          if (practiceKey.correctBoolean === item.val) { cls = 'is-correct'; badge = '✓'; }
          else if (sel) { cls = 'is-wrong'; badge = '✕'; }
          else cls = 'is-dimmed';
        }
        return `<button type="button" class="arena-tile ${cls}" data-tf-val="${item.val}" ${isRevealed ? 'disabled' : ''} onclick="setExamAnswer('${E.escapeAttr(q.id)}',{type:'true_false', value:${item.val}})"><span class="arena-key-badge">${badge}</span><span style="flex:1;">${item.label}</span></button>`;
      }).join('')}</div>`;
    }
    if (q.type === 'numeric') {
      const val = Number.isFinite(myAns?.value) ? myAns.value : '';
      return `<div class="game-card"><label class="field-label">Numeric Answer ${q.shortAnswerRules?.unit ? `(${E.escapeHtml(q.shortAnswerRules.unit)})` : ''}</label>
        <input type="number" step="any" class="arcade-input" value="${E.escapeAttr(val)}" onchange="const v=parseFloat(this.value); setExamAnswer('${E.escapeAttr(q.id)}', Number.isFinite(v)?{type:'numeric', value:v}:null)" placeholder="Enter number"></div>`;
    }
    return `<div class="game-card"><label class="field-label">Your Short Answer</label>
      <input type="text" class="arcade-input" value="${E.escapeAttr(myAns?.text || '')}" onchange="setExamAnswer('${E.escapeAttr(q.id)}',{type:'short_answer', text:this.value})" placeholder="Type your answer..."></div>`;
  }

  function toggleMultiMcqOption(qId, optId) {
    const cur = S.runner?.answers?.[qId]?.optionIds || [];
    const next = cur.includes(optId) ? cur.filter(x => x !== optId) : [...cur, optId];
    setExamAnswer(qId, next.length ? { type: 'multi_mcq', optionIds: next } : null);
  }

  function safeEvalMathExpr(input) {
    // Pure recursive-descent math parser (zero eval / zero new Function -> strict CSP compliant)
    const tokens = [];
    const s = String(input || '').replace(/Math\./g, '');
    let i = 0;
    while (i < s.length) {
      if (/\s/.test(s[i])) { i++; continue; }
      if (/[0-9.]/.test(s[i])) {
        let numStr = '';
        while (i < s.length && /[0-9.]/.test(s[i])) numStr += s[i++];
        const val = parseFloat(numStr);
        if (!Number.isFinite(val)) throw new Error('Bad number');
        tokens.push({ t: 'num', v: val });
        continue;
      }
      if (/[a-zA-Z]/.test(s[i])) {
        let id = '';
        while (i < s.length && /[a-zA-Z]/.test(s[i])) id += s[i++];
        const low = id.toLowerCase();
        if (low === 'pi') tokens.push({ t: 'num', v: Math.PI });
        else if (low === 'e') tokens.push({ t: 'num', v: Math.E });
        else tokens.push({ t: 'fn', v: low });
        continue;
      }
      if ('+-*/^()'.includes(s[i])) {
        tokens.push({ t: 'op', v: s[i++] });
        continue;
      }
      throw new Error('Unsupported char');
    }
    let pos = 0;
    const peek = () => tokens[pos];
    const next = () => tokens[pos++];
    function parseExpr() {
      let left = parseTerm();
      while (peek()?.t === 'op' && (peek().v === '+' || peek().v === '-')) {
        const op = next().v;
        const right = parseTerm();
        left = op === '+' ? left + right : left - right;
      }
      return left;
    }
    function parseTerm() {
      let left = parsePower();
      while (peek()?.t === 'op' && (peek().v === '*' || peek().v === '/')) {
        const op = next().v;
        const right = parsePower();
        left = op === '*' ? left * right : left / right;
      }
      return left;
    }
    function parsePower() {
      let base = parseUnary();
      if (peek()?.t === 'op' && peek().v === '^') {
        next();
        return Math.pow(base, parsePower());
      }
      return base;
    }
    function parseUnary() {
      if (peek()?.t === 'op' && peek().v === '-') { next(); return -parseUnary(); }
      if (peek()?.t === 'op' && peek().v === '+') { next(); return parseUnary(); }
      return parsePrimary();
    }
    function parsePrimary() {
      const tok = next();
      if (!tok) throw new Error('Unexpected end');
      if (tok.t === 'num') return tok.v;
      if (tok.t === 'op' && tok.v === '(') {
        const v = parseExpr();
        if (next()?.v !== ')') throw new Error('Unmatched )');
        return v;
      }
      if (tok.t === 'fn') {
        if (next()?.v !== '(') throw new Error('Expected (');
        const arg = parseExpr();
        if (next()?.v !== ')') throw new Error('Expected )');
        const fns = { sqrt: Math.sqrt, sin: Math.sin, cos: Math.cos, tan: Math.tan, log: Math.log10, ln: Math.log, abs: Math.abs };
        if (!fns[tok.v]) throw new Error('Unknown fn');
        return fns[tok.v](arg);
      }
      throw new Error('Unexpected token');
    }
    const result = parseExpr();
    if (pos !== tokens.length) throw new Error('Trailing tokens');
    return result;
  }

  function evalScientificCalc() {
    const raw = (document.getElementById('qpCalcExpr')?.value || '').trim();
    const out = document.getElementById('qpCalcOut');
    if (!out) return;
    try {
      const res = safeEvalMathExpr(raw);
      out.textContent = Number.isFinite(res) ? String(Math.round(res * 1e6) / 1e6) : 'NaN';
    } catch {
      out.textContent = 'Error';
    }
  }

  // ========================================================================
  // 6. Analytics, Creator Regrade & CSV/Excel/PDF Exports
  // ========================================================================
  function buildPlayerRetryGroups(attempts) {
    const groups = new Map();
    (attempts || []).forEach(a => {
      if (!a) return;
      const normName = String(a.participantName || '').trim().toLowerCase().replace(/\s+/g, ' ');
      const key = normName ? `${a.quizId || 'q'}::name::${normName}` : `${a.quizId || 'q'}::uid::${a.participantUid || 'anon'}`;
      if (!groups.has(key)) {
        groups.set(key, {
          key,
          participantName: a.participantName || 'Unknown',
          quizId: a.quizId || '',
          quizTitle: a.quizTitle || 'Quiz',
          attempts: []
        });
      }
      groups.get(key).attempts.push(a);
    });
    const list = [];
    groups.forEach(g => {
      g.attempts.sort((x, y) => {
        const tx = Date.parse(x.submittedAt || '') || 0;
        const ty = Date.parse(y.submittedAt || '') || 0;
        return tx - ty;
      });
      const total = g.attempts.length;
      const retries = Math.max(0, total - 1);
      const bestAtt = g.attempts.reduce((best, cur) => (Number(cur.score) || 0) > (Number(best.score) || 0) ? cur : best, g.attempts[0]);
      const firstAtt = g.attempts[0];
      const latestAtt = g.attempts[total - 1];
      const accDelta = (Number(latestAtt.accuracyPct) || 0) - (Number(firstAtt.accuracyPct) || 0);
      list.push({ ...g, totalAttempts: total, retries, bestAtt, firstAtt, latestAtt, accDelta });
    });
    return list.sort((a, b) => b.totalAttempts - a.totalAttempts || (Number(b.bestAtt?.score) || 0) - (Number(a.bestAtt?.score) || 0));
  }

  function getAttemptCorrectTotal(a, quizzes = []) {
    const correct = Math.max(0, Number(a?.correctCount) || 0);
    if (Array.isArray(a?.results) && a.results.length > 0) {
      return { correct, total: a.results.length };
    }
    const hasFullBreakdown = a?.incorrectCount != null && a?.unansweredCount != null;
    const sumCounts = (Number(a?.correctCount) || 0) + (Number(a?.incorrectCount) || 0) + (Number(a?.unansweredCount) || 0);
    if (hasFullBreakdown && sumCounts > 0) {
      return { correct, total: sumCounts };
    }
    const matchedQuiz = (Array.isArray(quizzes) ? quizzes : []).find(q => q.id === a?.quizId);
    const qLen = Array.isArray(matchedQuiz?.questions) ? matchedQuiz.questions.length : 0;
    if (qLen > 0) return { correct, total: Math.max(correct, qLen) };
    return { correct, total: sumCounts };
  }

  function renderAnalyticsView() {
    const wrap = document.getElementById('quizzesSubContainer');
    if (!wrap) return;
    const isHost = typeof root.isCreatorMode === 'function'
      ? root.isCreatorMode()
      : Boolean(S.user && !S.user.isAnonymous && S.appRoleMode === 'creator');
    if (!isHost) {
      wrap.innerHTML = `<div class="game-card"><h2 style="font-size:1.25rem;">🔒 Host Analytics Only</h2><p style="color:var(--text-sub); margin-top:6px;">Attempt counts and per-attempt correct/total breakdowns are visible only to the quiz host.</p></div>`;
      return;
    }
    const attempts = S.workspace.attempts || [];
    const quizzes = S.workspace.quizzes || [];
    const selectedQuizId = S.selectedAnalyticsQuizId || quizzes[0]?.id || '';
    const filteredAtts = selectedQuizId ? attempts.filter(a => a.quizId === selectedQuizId) : attempts;
    const retryGroups = buildPlayerRetryGroups(filteredAtts);
    const onlyRetried = Boolean(S.analyticsRetryOnly);
    const shownRetryGroups = onlyRetried ? retryGroups.filter(g => g.retries > 0) : retryGroups;
    const totalRetriesCount = retryGroups.reduce((s, g) => s + g.retries, 0);

    const avgAcc = filteredAtts.length ? Math.round(filteredAtts.reduce((s, a) => s + (a.accuracyPct || 0), 0) / filteredAtts.length) : 0;
    const highAcc = filteredAtts.length ? Math.max(...filteredAtts.map(a => a.accuracyPct || 0)) : 0;
    const passCount = filteredAtts.filter(a => a.passed).length;

    // Topic Mastery aggregation
    const topicAgg = {};
    filteredAtts.forEach(a => {
      (a.topicBreakdown || []).forEach(tb => {
        if (!topicAgg[tb.topic]) topicAgg[tb.topic] = { topic: tb.topic, correct: 0, total: 0 };
        topicAgg[tb.topic].correct += tb.correct || 0;
        topicAgg[tb.topic].total += tb.total || 0;
      });
    });

    wrap.innerHTML = `
      <div class="game-card">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
          <div>
            <h2 style="font-size:1.35rem;">📊 Performance Analytics &amp; Exports</h2>
            <p style="font-size:0.84rem; color:var(--text-sub);">Retry counts, per-attempt score timelines, manual regrade overrides, tab-switch audit logs, and CSV / Excel / Print PDF exports.</p>
          </div>
          <div style="display:flex; gap:8px; flex-wrap:wrap;">
            <select class="arcade-select" style="width:auto;" onchange="S.selectedAnalyticsQuizId=this.value; renderAnalyticsView();">
              <option value="">All Quizzes</option>
              ${quizzes.map(q => `<option value="${E.escapeAttr(q.id)}" ${q.id===selectedQuizId?'selected':''}>${E.escapeHtml(q.title)}</option>`).join('')}
            </select>
            <button type="button" class="btn-party btn-party-subtle btn-tier-sm" onclick="syncCreatorStudioNow()">↻ Sync</button>
            <button class="btn-arcade btn-arcade-emerald btn-sm-arcade" onclick="exportAnalyticsCsv()">📊 CSV</button>
            <button class="btn-arcade btn-arcade-indigo btn-sm-arcade" onclick="exportAnalyticsXlsx()">📗 Excel</button>
            <button class="btn-arcade btn-arcade-surface btn-sm-arcade" onclick="window.print()">📄 Print PDF</button>
            <button class="btn-arcade btn-arcade-gold btn-sm-arcade" onclick="runAiAnalyticsCoaching()">✨ AI Coach</button>
          </div>
        </div>
      </div>

      <div class="hud-stats-grid">
        <div class="hud-stat-card"><div><div class="game-stat-num">${filteredAtts.length}</div><div class="game-stat-label">Submissions</div></div></div>
        <div class="hud-stat-card"><div><div class="game-stat-num">${totalRetriesCount}</div><div class="game-stat-label">Total Retries</div></div></div>
        <div class="hud-stat-card"><div><div class="game-stat-num">${avgAcc}%</div><div class="game-stat-label">Cohort Avg</div></div></div>
        <div class="hud-stat-card"><div><div class="game-stat-num">${highAcc}%</div><div class="game-stat-label">Highest Score</div></div></div>
        <div class="hud-stat-card"><div><div class="game-stat-num">${filteredAtts.length ? Math.round((passCount/filteredAtts.length)*100) : 0}%</div><div class="game-stat-label">Pass Rate</div></div></div>
      </div>

      <div class="game-card retry-analytics-card">
        <div class="retry-analytics-head">
          <div>
            <h3 style="font-size:1.15rem;">🔁 Player Attempts &amp; Retries</h3>
            <p style="font-size:0.82rem; color:var(--text-secondary);">Host-only view: total attempts per player, correct / total questions, and score for every attempt.</p>
          </div>
          <div class="retry-filter-pills" role="group" aria-label="Filter retried players">
            <button type="button" class="review-filter-chip ${!onlyRetried ? 'is-active' : ''}" onclick="S.analyticsRetryOnly=false; renderAnalyticsView();">All Players (${retryGroups.length})</button>
            <button type="button" class="review-filter-chip ${onlyRetried ? 'is-active' : ''}" onclick="S.analyticsRetryOnly=true; renderAnalyticsView();">Retried Only (${retryGroups.filter(g => g.retries > 0).length})</button>
          </div>
        </div>
        ${shownRetryGroups.length ? `
          <div class="retry-player-list">
            ${shownRetryGroups.map(g => {
              const bestCt = getAttemptCorrectTotal(g.bestAtt, quizzes);
              return `
              <div class="retry-player-row">
                <div class="retry-player-top">
                  <div class="retry-player-identity">
                    <strong>${E.escapeHtml(g.participantName)}</strong>
                    ${!selectedQuizId ? `<span class="retry-quiz-sub">${E.escapeHtml(g.quizTitle)}</span>` : ''}
                  </div>
                  <div class="retry-player-badges">
                    <span class="game-pill ${g.retries > 0 ? 'pill-warn' : 'pill-neutral'}">${g.totalAttempts} ${g.totalAttempts === 1 ? 'attempt' : 'attempts'} · ${g.retries} ${g.retries === 1 ? 'retry' : 'retries'}</span>
                    <span class="game-pill pill-practice">Best: ${bestCt.total > 0 ? `${bestCt.correct}/${bestCt.total} · ` : ''}${g.bestAtt?.score ?? 0} (${g.bestAtt?.accuracyPct ?? 0}%)</span>
                    ${g.retries > 0 ? `<span class="game-pill ${g.accDelta >= 0 ? 'pill-practice' : 'pill-live'}">${g.accDelta >= 0 ? `+${g.accDelta}%` : `${g.accDelta}%`} trend</span>` : ''}
                  </div>
                </div>
                <div class="retry-attempt-chips">
                  ${g.attempts.map((a, idx) => {
                    const ct = getAttemptCorrectTotal(a, quizzes);
                    const ts = a.submittedAt ? new Date(a.submittedAt).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
                    return `
                      <button type="button" class="retry-attempt-chip" onclick="openRegradeModal('${E.escapeAttr(a.id)}')" title="Review attempt #${idx + 1}">
                        <span class="retry-att-num">#${idx + 1}</span>
                        ${ct.total > 0 ? `<span class="retry-att-ct">${ct.correct}/${ct.total} correct</span>` : ''}
                        <span class="retry-att-score">${a.score}/${a.maxScore}</span>
                        <span class="retry-att-acc">${a.accuracyPct ?? 0}%</span>
                        ${ts ? `<span class="retry-att-time">${E.escapeHtml(ts)}</span>` : ''}
                      </button>`;
                  }).join('')}
                </div>
              </div>`;
            }).join('')}
          </div>
        ` : `<p style="color:var(--text-sub); font-size:0.88rem;">${onlyRetried ? 'No players have retried this quiz yet.' : 'No player attempts recorded yet.'}</p>`}
      </div>

      ${S.aiPerfInsight ? `
        <div class="game-card" style="border-color:var(--gold);">
          <h3 style="margin-bottom:6px;">✨ AI Learning Coach (Data-Grounded)</h3>
          <p style="font-weight:700; margin-bottom:8px;">${E.escapeHtml(S.aiPerfInsight.headline || '')}</p>
          <ul style="padding-left:18px; color:var(--text-sub); font-size:0.88rem;">
            ${(S.aiPerfInsight.revisionPlan || S.aiPerfInsight.creatorInsights || []).map(x => `<li>${E.escapeHtml(x)}</li>`).join('')}
          </ul>
        </div>` : ''}

      <div class="cards-grid-2">
        <div class="game-card">
          <h3 style="margin-bottom:12px;">Topic Mastery Breakdown</h3>
          ${Object.values(topicAgg).map(t => {
            const pct = t.total ? Math.round((t.correct / t.total) * 100) : 0;
            return `<div style="margin-bottom:10px;">
              <div style="display:flex; justify-content:space-between; font-size:0.84rem; font-weight:800; margin-bottom:4px;"><span>${E.escapeHtml(t.topic)}</span><span>${pct}% (${t.correct}/${t.total})</span></div>
              <div class="progress-track"><div class="progress-fill" style="width:${pct}%;"></div></div>
            </div>`;
          }).join('') || '<p style="color:var(--text-sub); font-size:0.88rem;">Complete a quiz attempt to view topic mastery.</p>'}
        </div>

        <div class="game-card">
          <h3 style="margin-bottom:12px;">Submissions &amp; Regrade Review</h3>
          <div style="display:flex; flex-direction:column; gap:8px; max-height:320px; overflow-y:auto;">
            ${filteredAtts.map(a => {
              const ct = getAttemptCorrectTotal(a, quizzes);
              return `
              <div style="padding:10px 12px; border-radius:12px; background:var(--bg-inset); display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
                <div>
                  <strong>${E.escapeHtml(a.participantName)}</strong> · <small style="color:var(--text-sub);">${E.escapeHtml(a.quizTitle)}</small>
                  <div style="font-size:0.78rem; color:var(--text-sub);">${ct.total > 0 ? `Correct: <strong>${ct.correct}/${ct.total}</strong> · ` : ''}Score: ${a.score}/${a.maxScore} (${a.accuracyPct}%) · Tabs: ${a.tabSwitchCount || 0}</div>
                </div>
                <button class="btn-arcade btn-arcade-surface btn-sm-arcade" onclick="openRegradeModal('${E.escapeAttr(a.id)}')">✏️ Review / Override</button>
              </div>`;
            }).join('') || '<p style="color:var(--text-sub); font-size:0.88rem;">No attempts recorded yet.</p>'}
          </div>
        </div>
      </div>`;
  }

  async function openRegradeModal(attemptId) {
    const att = (S.workspace.attempts || []).find(a => a.id === attemptId);
    if (!att) return;
    const loaded = await FB.loadQuizWithKeysForCreator(att.quizId);
    const qs = loaded?.fullQuestions || [];

    root.openCustomModal(`
      <h2 style="font-size:1.3rem; margin-bottom:8px;">✏️ Review &amp; Manual Override</h2>
      <p style="font-size:0.86rem; color:var(--text-sub); margin-bottom:12px; padding-right:48px;">Player: <strong>${E.escapeHtml(att.participantName)}</strong> · Current Score: ${att.score}/${att.maxScore} · Tab Switches: ${att.tabSwitchCount || 0}</p>
      <div style="max-height:52vh; overflow-y:auto; display:flex; flex-direction:column; gap:10px; margin-bottom:14px;">
        ${qs.map((q, i) => {
          const r = (att.results || []).find(x => x.questionId === q.id);
          const curOverride = att.manualOverrides?.[q.id] ?? '';
          return `<div style="padding:10px; border-radius:12px; background:var(--bg-inset);">
            <div style="font-weight:800; font-size:0.88rem; margin-bottom:4px;">Q${i+1}. ${E.escapeHtml(q.stemMd.slice(0, 80))}</div>
            <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
              <small>Awarded: ${r?.effectiveMarks ?? 0} / ${q.marks || 1}</small>
              <input type="number" step="0.5" class="arcade-input regrade-inp" data-qid="${E.escapeAttr(q.id)}" value="${E.escapeAttr(curOverride)}" style="width:110px; padding:6px 8px;" placeholder="Override">
            </div>
          </div>`;
        }).join('') || '<p>Questions metadata unavailable for override.</p>'}
      </div>
      <button class="btn-arcade btn-arcade-emerald" style="width:100%;" onclick="commitRegrade('${E.escapeAttr(attemptId)}')">✓ Save Regraded Score</button>
    `);
  }

  async function commitRegrade(attemptId) {
    const att = (S.workspace.attempts || []).find(a => a.id === attemptId);
    const loaded = await FB.loadQuizWithKeysForCreator(att?.quizId);
    if (!att || !loaded) return;
    const overrides = { ...(att.manualOverrides || {}) };
    document.querySelectorAll('.regrade-inp').forEach(inp => {
      const val = parseFloat(inp.value);
      if (Number.isFinite(val)) overrides[inp.dataset.qid] = val;
    });
    const graded = E.gradeAttempt({
      questions: loaded.fullQuestions,
      answersByQuestionId: att.answersByQuestionId || {},
      manualOverrides: overrides,
      negativeMarkingFloorZero: true,
      partialCreditMode: loaded.quiz.partialCreditMode || 'none'
    });
    const updated = {
      ...att,
      manualOverrides: overrides,
      ...graded,
      passed: graded.maxScore > 0 ? Math.round((graded.score / graded.maxScore) * 100) >= (loaded.quiz.passingPercent || 50) : false
    };
    await FB.updateAttemptManualRegrade(attemptId, updated);
    const idx = S.workspace.attempts.findIndex(x => x.id === attemptId);
    if (idx >= 0) S.workspace.attempts[idx] = updated;
    root.forceCloseModal();
    renderAnalyticsView();
    root.showToast('Regraded score saved!');
  }

  function buildAnalyticsExportRows(atts) {
    const groups = buildPlayerRetryGroups(atts);
    const metaById = new Map();
    groups.forEach(g => {
      g.attempts.forEach((a, idx) => {
        metaById.set(a.id, { attemptNumber: idx + 1, totalAttempts: g.totalAttempts, retries: g.retries });
      });
    });
    return (atts || []).map(a => {
      const meta = metaById.get(a.id) || { attemptNumber: 1, totalAttempts: 1, retries: 0 };
      const ct = getAttemptCorrectTotal(a, S.workspace.quizzes || []);
      return {
        Participant: a.participantName,
        Quiz: a.quizTitle,
        AttemptNumber: meta.attemptNumber,
        TotalAttempts: meta.totalAttempts,
        Retries: meta.retries,
        Mode: a.mode,
        Correct: ct.correct,
        TotalQuestions: ct.total,
        Score: a.score,
        MaxScore: a.maxScore,
        AccuracyPct: a.accuracyPct,
        Passed: a.passed ? 'Yes' : 'No',
        TabSwitches: a.tabSwitchCount || 0,
        SubmittedAt: a.submittedAt
      };
    });
  }

  function exportAnalyticsCsv() {
    const atts = S.workspace.attempts || [];
    if (!atts.length) return root.showToast('No attempts to export.');
    const headers = ['Participant', 'Quiz', 'Attempt #', 'Total Attempts', 'Retries', 'Mode', 'Correct', 'Total Questions', 'Score', 'Max Score', 'Accuracy %', 'Passed', 'Tab Switches', 'Submitted At'];
    const rows = buildAnalyticsExportRows(atts).map(r => [
      r.Participant, r.Quiz, r.AttemptNumber, r.TotalAttempts, r.Retries, r.Mode, r.Correct, r.TotalQuestions, r.Score, r.MaxScore, r.AccuracyPct, r.Passed, r.TabSwitches, r.SubmittedAt
    ].map(E.escapeCsvCell).join(','));
    root.downloadBlob('\uFEFF' + [headers.join(','), ...rows].join('\r\n'), 'quizpilot_analytics.csv', 'text/csv;charset=utf-8');
  }

  function exportAnalyticsXlsx() {
    const atts = S.workspace.attempts || [];
    if (!atts.length) return root.showToast('No attempts to export.');
    const data = buildAnalyticsExportRows(atts);
    if (typeof XLSX !== 'undefined' && XLSX.utils) {
      const ws = XLSX.utils.json_to_sheet(data);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Attempts');
      XLSX.writeFile(wb, 'quizpilot_analytics.xlsx');
      return;
    }
    exportAnalyticsCsv();
  }

  async function runAiAnalyticsCoaching() {
    const cfg = AI.loadAiConfig();
    if (cfg.provider === 'none') {
      return root.showAppPrompt({ title: 'AI Provider Needed', message: 'Connect Gemini/OpenAI/Ollama in AI Studio first to generate AI study recommendations.' });
    }
    const atts = S.workspace.attempts || [];
    if (!atts.length) return root.showToast('Record at least 1 quiz attempt first.');
    try {
      root.showToast('Analyzing real attempt metrics...');
      S.aiPerfInsight = await AI.analyzePerformanceWithAI({
        totalAttempts: atts.length,
        recentScores: atts.slice(0, 10).map(a => ({ quiz: a.quizTitle, accuracyPct: a.accuracyPct, topics: a.topicBreakdown }))
      });
      renderAnalyticsView();
    } catch (err) {
      root.showAppPrompt({ title: 'AI Coach Error', message: err?.message || 'Failed to analyze performance.' });
    }
  }

  Object.assign(root, {
    renderQuizzesSection,
    renderQuizzesBuilderList,
    renderManualQuizCreatorView,
    addManualQuestion,
    removeManualQuestion,
    setManualQType,
    setManualCorrectOption,
    resetManualQuizDraft,
    autoFillManualFromBanks,
    selectAllFromBanksToManual,
    toggleUnlimitedDurationInput,
    onBuilderBankChange,
    reloadQuizBuilderBank,
    selectAllBuilderQuestions,
    commitManualQuizPage,
    sendLobbyEmote,
    openQuizBuilderModal,
    updateQbSelectedCount,
    autoSelectQuestionsByDifficulty,
    commitSaveQuizFromModal,
    handleDeleteQuiz,
    copyShareLink,
    switchActiveHostRoom,
    closeHostedRoom,
    restoreHostedRoomsOnBoot,
    renderJoinAndResumeView,
    bootHostedSquadLobbyTab,
    openLiveHostFullscreenOverlay,
    closeLiveHostFullscreen,
    launchHostLiveRoom,
    addDemoBotsToHostRoom,
    hostTransitionRoom,
    kickLivePlayer,
    exportLiveCheatLogCsv,
    exportLiveCheatLogXlsx,
    joinQuizByPin,
    openNicknameRequiredModal,
    submitRequiredNickname,
    resolveConfiguredNickname,
    startLocalOrRemoteQuiz,
    cleanupRunner,
    hidePrivacyShield,
    showPrivacyShield,
    recordIntegrityViolation,
    updateLiveHudStatsDom,
    updateRunnerStreakDom,
    renderStreakPillHtml,
    renderQuestionPointsPillHtml,
    onArenaKeyDown,
    onRunnerKeyUp,
    onRunnerWindowBlur,
    onRunnerWindowFocus,
    onRunnerCopyPaste,
    onRunnerSelectOrDrag,
    onRunnerContextMenu,
    onRunnerBeforePrint,
    onRunnerVisibilityChange,
    onRunnerPageHide,
    enterTestFullscreen,
    advanceSimulatedLiveDemo,
    launchSimulatedSquadCountdown,
    toggleLiveReadyState,
    renderLiveParticipantOverlay,
    selectLiveTileAnswer,
    toggleLiveMultiChoice,
    goToLiveQuestion,
    skipLiveQuestion,
    openSubmitReview,
    setSubmitReviewFilter,
    closeSubmitReview,
    jumpFromSubmitReview,
    confirmLiveSubmitToLeaderboard,
    openAttemptSummaryBoard,
    closeAttemptSummaryBoard,
    openAnswerReviewBoard,
    closeAnswerReviewBoard,
    setAnswerReviewFilter,
    reattemptCurrentQuiz,
    goToExamQuestion,
    skipExamQuestion,
    pauseAndExitLiveQuiz,
    resumePausedLiveQuiz,
    buildShuffledLiveQuestions,
    buildPlayerRetryGroups,
    getAttemptCorrectTotal,
    toPublicLeaderboardEntries,
    computeHostLivePlayerStats,
    pauseAndExitExam,
    resumeSavedExam,
    beginActiveExamPhase,
    setExamAnswer,
    toggleFlagQuestion,
    checkPracticeInstantAnswer,
    submitActiveExam,
    toggleMultiMcqOption,
    evalScientificCalc,
    renderExamRunnerOverlay,
    renderAnalyticsView,
    openRegradeModal,
    commitRegrade,
    exportAnalyticsCsv,
    exportAnalyticsXlsx,
    runAiAnalyticsCoaching
  });

  // Boot the application now that all 4 scripts are loaded!
  root.bootstrapAuthAndApp();
})(typeof globalThis !== 'undefined' ? globalThis : this);
