/* ==========================================================================
   QuizPilot — Core App Controller (script.js)
   Manages App Shell, Auth Modal, Dashboard Lobby, Question Banks,
   Universal Import + Interactive Diagram Cropper, AI Studio, Quiz Builder & Settings.
   ========================================================================== */
(function (root) {
  'use strict';

  const E = root.QuizPilotEngine;
  const AI = root.QuizPilotAI;
  const FB = root.QuizPilotFirebase;

  const THEME_KEY = 'quizpilot_theme_v2';
  const READABLE_KEY = 'quizpilot_readable_v2';
  const CRASH_RECOVERY_KEY = 'quizpilot_active_attempt_v2';

  const state = {
    user: null,
    profile: { uid: 'guest', displayName: 'Player', role: 'participant', xp: 0, streak: 0, badges: [] },
    authMode: 'signin', // 'signin' | 'register'
    activeTab: 'studio', // 'studio' | 'banks' | 'quizzes' | 'settings'
    banksSubTab: 'repo', // 'repo' | 'import' | 'ai'
    quizzesSubTab: 'builder', // 'builder' | 'live' | 'join' | 'analytics'
    workspace: FB.readLocalCache(),
    selectedBankId: null,
    bankPage: 1,
    bankSearch: '',
    bankFilterDiff: 'all',
    bankFilterType: 'all',
    bankSelectedQIds: new Set(),
    // Import state
    importMode: 'exact',
    importFiles: [], // { fileId, name, mime, status, progress, stage, extractedCount, error, pagePreviews }
    reviewDrafts: [],
    reviewFilter: 'all', // 'all' | 'pending' | 'warnings' | 'approved'
    reviewIndex: 0,
    orgMode: 'combined', // 'combined' | 'separate'
    // Cropper state
    cropper: { draftIndex: -1, fileId: null, pageIndex: 0, pagePreviews: [], rect: null, dragging: false, startX: 0, startY: 0 },
    // AI Studio state
    aiDraftsCount: 5,
    aiSubject: 'Computer Science',
    aiDifficulty: 'medium',
    aiTopic: '',
    aiSourceText: '',
    aiAuditResults: null,
    aiPerfInsight: null,
    // Quiz Builder & Analytics state
    editingQuiz: null,
    selectedAnalyticsQuizId: null,
    // Live Host & Runner states (managed by arena-runner.js)
    liveHost: null,
    runner: null,
    adminReports: null
  };

  root.QPState = state;

  // ========================================================================
  // 1. UI Helpers, Toast, Branded Prompt Dialog, Theme, Sound & HUD
  // ========================================================================
  let toastTimer = null;
  function showToast(msg) {
    let el = document.getElementById('cloudSyncNotice');
    if (!el) {
      el = document.createElement('div');
      el.id = 'cloudSyncNotice';
      el.className = 'cloud-sync-notice';
      el.setAttribute('role', 'status');
      el.setAttribute('aria-live', 'polite');
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.add('visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('visible'), 3600);
  }

  function showAppPrompt({ kind = 'alert', title = 'Notice', message = '', confirmText = 'Continue', cancelText = 'Cancel', danger = false }) {
    return new Promise(resolve => {
      const overlay = document.getElementById('appPromptOverlay');
      if (!overlay) return resolve(kind === 'confirm' ? false : true);
      overlay.innerHTML = `
        <div class="app-prompt-card ${danger ? 'is-danger' : ''}" role="dialog" aria-modal="true">
          <div class="app-prompt-icon" aria-hidden="true">${danger ? '⚠️' : kind === 'confirm' ? '⚡' : '💡'}</div>
          <h2 style="font-size:1.2rem; margin-bottom:8px;">${E.escapeHtml(title)}</h2>
          <p style="font-size:0.94rem; color:var(--text-sub); line-height:1.55; margin-bottom:20px;">${E.escapeHtml(message)}</p>
          <div style="display:flex; justify-content:flex-end; gap:10px;">
            ${kind === 'confirm' ? `<button type="button" class="btn-arcade btn-arcade-surface btn-sm-arcade" id="qpPromptCancel">${E.escapeHtml(cancelText)}</button>` : ''}
            <button type="button" class="btn-arcade ${danger ? 'btn-arcade-crimson' : 'btn-arcade-indigo'} btn-sm-arcade" id="qpPromptOk">${E.escapeHtml(confirmText)}</button>
          </div>
        </div>`;
      overlay.classList.add('active');
      overlay.setAttribute('aria-hidden', 'false');
      const done = val => {
        overlay.classList.remove('active');
        overlay.setAttribute('aria-hidden', 'true');
        resolve(val);
      };
      document.getElementById('qpPromptOk').onclick = () => done(true);
      const cancelBtn = document.getElementById('qpPromptCancel');
      if (cancelBtn) cancelBtn.onclick = () => done(false);
    });
  }

  function applyStoredPreferences() {
    const theme = localStorage.getItem(THEME_KEY) || 'dark';
    document.body.classList.toggle('dark-mode', theme === 'dark');
    const readable = localStorage.getItem(READABLE_KEY) === 'true';
    document.body.classList.toggle('readable-font', readable);
    updateHud();
  }

  function toggleDarkMode() {
    const isDark = !document.body.classList.contains('dark-mode');
    document.body.classList.toggle('dark-mode', isDark);
    localStorage.setItem(THEME_KEY, isDark ? 'dark' : 'light');
    updateHud();
  }

  function toggleReadableMode() {
    const next = !document.body.classList.contains('readable-font');
    document.body.classList.toggle('readable-font', next);
    localStorage.setItem(READABLE_KEY, next ? 'true' : 'false');
    showToast(next ? 'Comfort Reading (Lexend) enabled.' : 'Standard Game font restored.');
  }

  function toggleSoundFx() {
    const next = !AI.isSoundEnabled();
    AI.setSoundEnabled(next);
    if (next) AI.gameSounds.click();
    updateHud();
    showToast(next ? 'Arcade Sound FX enabled.' : 'Sound FX muted.');
  }

  function updateHud() {
    const isDark = document.body.classList.contains('dark-mode');
    const tIcon = document.getElementById('themeToggleIcon');
    const tLabel = document.getElementById('drawerThemeLabel');
    if (tIcon) tIcon.textContent = isDark ? '🌙' : '☀️';
    if (tLabel) tLabel.textContent = isDark ? '🌙 Midnight Arena' : '☀️ Daylight Arena';

    const sIcon = document.getElementById('soundToggleIcon');
    if (sIcon) sIcon.textContent = AI.isSoundEnabled() ? '🔊' : '🔇';

    const xpVal = document.getElementById('hudXpVal');
    if (xpVal) xpVal.textContent = `${state.profile?.xp || 0} XP`;

    const hAuth = document.getElementById('headerAuthBtn');
    const mAuth = document.getElementById('authMenuItem');
    if (state.user && !state.user.isAnonymous) {
      const name = state.profile?.nickname || state.user.displayName || (state.user.email || '').split('@')[0] || 'Creator';
      if (hAuth) hAuth.textContent = `👤 ${name.slice(0, 14)}`;
      if (mAuth) mAuth.textContent = `👤 ${name} (Signed In)`;
    } else if (state.user && state.user.isAnonymous) {
      if (hAuth) hAuth.textContent = 'Guest · Sign In';
      if (mAuth) mAuth.textContent = '🔑 Sign In / Save Progress';
    } else {
      if (hAuth) hAuth.textContent = 'Sign In';
      if (mAuth) mAuth.textContent = '🔑 Sign In / Creator Account';
    }
  }

  // ========================================================================
  // 2. Navigation & Drawers
  // ========================================================================
  function toggleMenu(forceState) {
    const sb = document.getElementById('sidebar');
    const ov = document.getElementById('menuOverlay');
    const open = typeof forceState === 'boolean' ? forceState : !sb.classList.contains('open');
    sb.classList.toggle('open', open);
    ov.classList.toggle('active', open);
  }

  function switchTab(tab) {
    state.activeTab = tab;
    const map = { studio: 'studioSection', banks: 'banksSection', quizzes: 'quizzesSection', settings: 'settingsSection' };
    Object.entries(map).forEach(([k, id]) => {
      const sec = document.getElementById(id);
      if (sec) sec.style.display = k === tab ? 'flex' : 'none';
      const nav = document.getElementById(`nav-${k}`);
      if (nav) nav.classList.toggle('active', k === tab);
    });
    updateTopNavHighlight();
    renderCurrentView();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function navigateTo(tab, subTab) {
    if (tab === 'banks' && subTab) state.banksSubTab = subTab;
    if (tab === 'quizzes' && subTab) state.quizzesSubTab = subTab;
    switchTab(tab);
  }

  function updateTopNavHighlight() {
    document.querySelectorAll('.top-nav-pill').forEach(b => b.classList.remove('active'));
    let id = 'top-nav-studio';
    if (state.activeTab === 'banks') {
      id = state.banksSubTab === 'import' ? 'top-nav-import' : state.banksSubTab === 'ai' ? 'top-nav-ai' : 'top-nav-banks';
    } else if (state.activeTab === 'quizzes') {
      id = state.quizzesSubTab === 'live' ? 'top-nav-live' : state.quizzesSubTab === 'analytics' ? 'top-nav-analytics' : 'top-nav-quizzes';
    }
    document.getElementById(id)?.classList.add('active');
  }

  function closeModal(e) {
    if (e && e.target && e.target !== document.getElementById('modalOverlay') && !e.target.closest('.close-btn')) return;
    forceCloseModal();
  }

  function forceCloseModal() {
    const ov = document.getElementById('modalOverlay');
    const mc = document.getElementById('modalContent');
    if (ov) ov.classList.remove('active');
    if (mc) { mc.className = 'modal-content'; mc.innerHTML = ''; }
    document.body.classList.remove('scroll-locked');
  }

  function openCustomModal(html, extraClass = '') {
    const ov = document.getElementById('modalOverlay');
    const mc = document.getElementById('modalContent');
    mc.className = `modal-content ${extraClass}`.trim();
    mc.innerHTML = `<button class="close-btn" onclick="forceCloseModal()" aria-label="Close">×</button>${html}`;
    ov.classList.add('active');
    document.body.classList.add('scroll-locked');
  }

  // ========================================================================
  // 3. Modals: Auth (Google + Email + Anonymous Info), Quick Join, Help, Report
  // ========================================================================
  function openModal(type) {
    toggleMenu(false);
    if (type === 'authModal') {
      if (state.user && !state.user.isAnonymous) {
        openCustomModal(`
          <div style="text-align:center;">
            <div class="auth-brand-badge">👤</div>
            <h2 style="font-size:1.5rem; margin-bottom:4px;">${E.escapeHtml(state.profile.nickname || state.user.displayName || 'Creator')}</h2>
            <p style="color:var(--text-sub); font-size:0.9rem; margin-bottom:14px;">${E.escapeHtml(state.user.email || '')}</p>
            <span class="game-pill ${state.profile.role === 'admin' ? 'pill-live' : 'pill-exam'}" style="margin-bottom:16px;">
              ${state.profile.role === 'admin' ? '🛡️ Platform Admin' : '⚡ Creator Studio Account'}
            </span>
            <p style="font-size:0.86rem; color:var(--text-sub); margin-bottom:20px;">Banks, Quizzes, Live Sessions &amp; Attempts sync in real-time via Cloud Firestore.</p>
            <button class="btn-arcade btn-arcade-crimson" style="width:100%;" onclick="logoutUser()">Sign Out</button>
          </div>
        `, 'auth-modal-card');
        return;
      }
      const isReg = state.authMode === 'register';
      openCustomModal(`
        <div class="auth-brand-badge">
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>
        </div>
        <h2 style="text-align:center; font-size:1.55rem; margin-bottom:6px;">${isReg ? 'Create Studio Account' : 'Welcome Back, Player'}</h2>
        <p style="text-align:center; color:var(--text-sub); font-size:0.88rem; margin-bottom:20px;">
          ${isReg ? 'Build question banks, host live matches &amp; track scores' : 'Sign in to access your banks, live games &amp; cloud analytics'}
        </p>
        <button class="btn-google-oauth" onclick="loginWithGoogle()">
          <svg width="18" height="18" viewBox="0 0 18 18"><path fill="#4285F4" d="M17.64 9.2c0-.63-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.71v2.26h2.92a8.78 8.78 0 0 0 2.68-6.61z"/><path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.27c-.8.54-1.83.87-3.04.87-2.34 0-4.32-1.58-5.03-3.71H.96v2.33A8.99 8.99 0 0 0 9 18z"/><path fill="#FBBC05" d="M3.97 10.71A5.41 5.41 0 0 1 3.69 9c0-.6.1-1.18.28-1.71V4.96H.96A8.99 8.99 0 0 0 0 9c0 1.45.35 2.82.96 4.04l3.01-2.33z"/><path fill="#EA4335" d="M9 3.58c1.32 0 2.51.45 3.44 1.35l2.58-2.59C13.46.89 11.43 0 9 0A8.99 8.99 0 0 0 .96 4.96l3.01 2.33c.71-2.13 2.69-3.71 5.03-3.71z"/></svg>
          Continue with Google
        </button>
        <div class="auth-divider"><span>or continue with email</span></div>
        ${isReg ? `<div style="margin-bottom:12px;"><label class="field-label">Display Name</label><input id="authName" class="arcade-input" placeholder="e.g. Prof. Nova"></div>` : ''}
        <div style="margin-bottom:12px;"><label class="field-label">Email Address</label><input type="email" id="authEmail" class="arcade-input" placeholder="you@college.edu" autocomplete="email"></div>
        <div style="margin-bottom:16px;"><label class="field-label">Password</label><input type="password" id="authPassword" class="arcade-input" placeholder="Enter password" autocomplete="current-password"></div>
        <button class="btn-arcade btn-arcade-indigo" style="width:100%;" onclick="${isReg ? 'registerWithEmail()' : 'loginWithEmail()'}">${isReg ? 'Create Account' : 'Sign In'}</button>
        <div style="margin-top:16px; text-align:center; font-size:0.86rem; color:var(--text-sub);">
          ${isReg ? `Already have an account? <a style="color:var(--gold); font-weight:800; cursor:pointer;" onclick="switchAuthMode('signin')">Sign In</a>` : `New to QuizPilot? <a style="color:var(--gold); font-weight:800; cursor:pointer;" onclick="switchAuthMode('register')">Sign Up Free</a>`}
        </div>
        <div style="margin-top:14px; padding-top:14px; border-top:1px solid var(--border-color); text-align:center;">
          <button type="button" class="btn-arcade btn-arcade-gold btn-sm-arcade" style="width:100%;" onclick="forceCloseModal(); openQuickJoinModal();">🎫 Just Joining a Quiz? Play as Guest with PIN</button>
        </div>
      `, 'auth-modal-card');
      return;
    }

    if (type === 'userManual') {
      openCustomModal(`
        <h2 style="font-size:1.35rem; margin-bottom:8px;">🎮 How to Play &amp; Host in QuizPilot</h2>
        <p style="color:var(--text-sub); font-size:0.9rem; margin-bottom:14px;">Everything runs directly in your browser backed by Firebase Auth &amp; Cloud Firestore.</p>
        <div class="feature-guide">
          <details open><summary>1. Universal Bank Import &amp; Mandatory Review</summary><p>Upload PDFs (text or scanned OCR), DOCX files (preserving Word equations cleanly as LaTeX), PNG/JPG/WEBP images, CSV, or JSON. Every extracted draft enters the Mandatory Human Review screen—you can even drag-crop diagrams straight from PDF/image pages before saving into one combined bank or separate per-file banks.</p></details>
          <details><summary>2. Optional AI Studio (BYOK &amp; Local Ollama)</summary><p>QuizPilot works 100% manually without AI. Optionally connect Gemini, OpenAI, Groq, OpenRouter, or your own local Ollama server (stored only in your browser) to generate draft questions, explanations, ambiguity checks, and grounded performance coaching.</p></details>
          <details><summary>3. Live Game Rooms, Scheduled Exams &amp; Practice</summary><p>Publish any quiz to get a unique Game PIN (like QP-4821). Live Rooms sync via Firestore real-time snapshots: hosts control the pacing and reveal answers while answer keys stay private; Exam &amp; Practice modes save attempts automatically and prevent duplicate final submissions.</p></details>
          <details><summary>4. Analytics, Regrades &amp; Exports</summary><p>Track question accuracy, topic breakdowns, streaks, and suspicious tab-switch events (logged for review, never auto-accusing). Export CSV, Excel (.xlsx), or print-ready PDF reports.</p></details>
        </div>
      `);
      return;
    }

    if (type === 'reportAbuse') {
      openCustomModal(`
        <h2 style="font-size:1.35rem; margin-bottom:8px;">🛡️ Report Issue / Abuse</h2>
        <p style="color:var(--text-sub); font-size:0.88rem; margin-bottom:14px;">Flag inappropriate quiz content, broken question keys, or technical bugs for platform admins.</p>
        <label class="field-label">Target Quiz / Bank Code or ID</label>
        <input id="repTargetId" class="arcade-input" style="margin-bottom:12px;" placeholder="e.g. QP-4821 or Question title">
        <label class="field-label">Reason &amp; Details</label>
        <textarea id="repReason" class="arcade-textarea" rows="3" placeholder="Describe the issue..."></textarea>
        <button class="btn-arcade btn-arcade-crimson" style="width:100%; margin-top:14px;" onclick="handleSubmitAbuseReport()">Submit Report</button>
      `);
    }
  }

  function switchAuthMode(mode) { state.authMode = mode; openModal('authModal'); }

  async function loginWithGoogle() {
    try {
      const user = await FB.signInWithGoogle();
      forceCloseModal();
      showToast(`Welcome to QuizPilot, ${user.displayName || user.email}!`);
    } catch (err) {
      showAppPrompt({ title: 'Google Sign-In Issue', message: err?.message || 'Could not complete Google Sign-In.' });
    }
  }

  async function loginWithEmail() {
    const email = document.getElementById('authEmail')?.value.trim() || '';
    const pass = document.getElementById('authPassword')?.value || '';
    if (!email || !pass) return showAppPrompt({ title: 'Missing Fields', message: 'Enter both email and password.' });
    try {
      await FB.signInWithEmail(email, pass);
      forceCloseModal();
      showToast('Signed in successfully!');
    } catch (err) {
      showAppPrompt({ title: 'Sign-In Error', message: err?.message || 'Invalid credentials.' });
    }
  }

  async function registerWithEmail() {
    const name = document.getElementById('authName')?.value.trim() || '';
    const email = document.getElementById('authEmail')?.value.trim() || '';
    const pass = document.getElementById('authPassword')?.value || '';
    if (!email || !pass) return showAppPrompt({ title: 'Missing Fields', message: 'Enter email and password (min 6 characters).' });
    try {
      await FB.registerWithEmail(email, pass, name || email.split('@')[0]);
      forceCloseModal();
      showToast('Creator account ready!');
    } catch (err) {
      showAppPrompt({ title: 'Registration Error', message: err?.message || 'Could not register account.' });
    }
  }

  async function logoutUser() {
    await FB.signOut();
    forceCloseModal();
    showToast('Signed out.');
  }

  async function handleSubmitAbuseReport() {
    const targetId = document.getElementById('repTargetId')?.value.trim() || '';
    const reason = document.getElementById('repReason')?.value.trim() || '';
    if (!reason) return showAppPrompt({ title: 'Details Required', message: 'Please describe the issue.' });
    try {
      if (!state.user) await FB.ensureAnonymousGuest();
      await FB.submitAbuseReport({ targetType: 'content', targetId, reason }, state.user?.uid || FB.auth?.currentUser?.uid || 'guest');
      forceCloseModal();
      showToast('Report submitted. Thank you for keeping QuizPilot safe.');
    } catch (err) {
      showAppPrompt({ title: 'Report Failed', message: err?.message || 'Could not submit report.' });
    }
  }

  function openQuickJoinModal(prefill = '') {
    openCustomModal(`
      <div style="text-align:center; margin-bottom:16px;">
        <span class="game-pill pill-live" style="margin-bottom:8px;">⚡ NO SIGNUP REQUIRED</span>
        <h2 style="font-size:1.55rem;">Join Live Game or Exam</h2>
        <p style="color:var(--text-sub); font-size:0.88rem; margin-top:4px;">Enter the room PIN shared by your host or try <strong>SPACE24</strong> / <strong>CALC101</strong>.</p>
      </div>
      <label class="field-label">Quiz / Room PIN</label>
      <input id="quickJoinPin" class="pin-input-arcade" value="${E.escapeAttr(prefill)}" placeholder="QP-4821" style="margin-bottom:12px;">
      <label class="field-label">Display Nickname</label>
      <input id="quickJoinName" class="arcade-input" value="${E.escapeAttr(state.profile.nickname || state.profile.displayName || '')}" placeholder="Your Player Name" style="margin-bottom:16px;">
      <button class="btn-arcade btn-arcade-gold" style="width:100%;" onclick="joinQuizByPin(document.getElementById('quickJoinPin').value, document.getElementById('quickJoinName').value)">🚀 Enter Arena</button>
    `);
  }

  // ========================================================================
  // 4. Arena Lobby Dashboard (`studioSection`)
  // ========================================================================
  function computeStudentMasteryStats() {
    const attempts = state.workspace.attempts || [];
    if (!attempts.length) return { avg: 0, total: 0, streakDays: 0 };
    const sum = attempts.reduce((acc, a) => acc + (Number(a.accuracyPct) || 0), 0);
    return { avg: Math.round(sum / attempts.length), total: attempts.length, streakDays: Math.min(attempts.length, 7) };
  }

  function renderStudioSection() {
    const sec = document.getElementById('studioSection');
    if (!sec) return;
    const banks = state.workspace.banks || [];
    const quizzes = state.workspace.quizzes || [];
    const totalQuestions = banks.reduce((sum, b) => sum + (b.questionCount || 0), 0);
    const stats = computeStudentMasteryStats();
    const isGuest = !state.user || state.user.isAnonymous;

    sec.innerHTML = `
      <div class="game-hero-grid">
        <div class="game-hero-banner">
          <div>
            <div class="hero-kicker"><span class="live-pulse-dot"></span> FIREBASE REALTIME · ZERO MANDATORY COST</div>
            <h1 style="margin-top:12px;">Turn Any Paper or Topic Into a Live Game Show</h1>
            <p style="margin-top:10px;">Import multi-page PDFs, Word formulas, and scanned papers, run synchronized live quizzes with streak multipliers, or launch scheduled exams—synced live with Cloud Firestore.</p>
          </div>
          <div class="hero-cta-row">
            <button type="button" class="btn-arcade btn-arcade-gold" onclick="joinQuizByPin('SPACE24', state.profile.displayName)">🎮 Play Demo Arena</button>
            <button type="button" class="btn-arcade btn-arcade-surface" onclick="navigateTo('banks','import')">📥 Import Paper</button>
            <button type="button" class="btn-arcade btn-arcade-emerald" onclick="openQuizBuilderModal()">⚡ Build Quiz</button>
            ${isGuest ? `<button type="button" class="btn-arcade btn-arcade-surface" onclick="openModal('authModal')">🔑 Creator Sign In</button>` : ''}
          </div>
        </div>

        <div class="pin-console-card">
          <div>
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
              <span class="game-pill pill-live">🎫 LIVE &amp; EXAM PIN</span>
              <span style="font-size:0.78rem; color:var(--text-sub); font-weight:700;">Instant Anonymous Auth</span>
            </div>
            <h3 style="font-size:1.3rem; font-weight:900; margin-bottom:4px;">Enter Game Code</h3>
            <p style="font-size:0.86rem; color:var(--text-sub); margin-bottom:12px;">Jump straight into a quiz room without creating an account.</p>
            <input id="heroPinInput" class="pin-input-arcade" placeholder="ENTER PIN" onkeydown="if(event.key==='Enter') joinQuizByPin(this.value, document.getElementById('heroNameInput').value)">
            <input id="heroNameInput" class="arcade-input" style="margin-top:8px;" value="${E.escapeAttr(state.profile.nickname || (isGuest ? '' : state.profile.displayName))}" placeholder="Player Nickname (e.g. Nova)">
          </div>
          <div style="display:flex; flex-direction:column; gap:8px;">
            <button type="button" class="btn-arcade btn-arcade-indigo" style="width:100%;" onclick="joinQuizByPin(document.getElementById('heroPinInput').value, document.getElementById('heroNameInput').value)">🚀 Enter Quiz Room</button>
            <div style="display:flex; gap:6px; flex-wrap:wrap; justify-content:center;">
              <button type="button" class="holiday-btn" onclick="joinQuizByPin('SPACE24', document.getElementById('heroNameInput').value)">SPACE24 · Live</button>
              <button type="button" class="holiday-btn" onclick="joinQuizByPin('CALC101', document.getElementById('heroNameInput').value)">CALC101 · Math</button>
            </div>
          </div>
        </div>
      </div>

      <div class="hud-stats-grid">
        <div class="hud-stat-card" onclick="navigateTo('banks','repo')" style="cursor:pointer;">
          <div class="hud-stat-icon" style="background:var(--indigo-soft); color:var(--indigo);">🏦</div>
          <div>
            <div class="game-stat-num">${totalQuestions}</div>
            <div class="game-stat-label">${banks.length} Question Bank${banks.length === 1 ? '' : 's'}</div>
          </div>
        </div>
        <div class="hud-stat-card" onclick="navigateTo('quizzes','builder')" style="cursor:pointer;">
          <div class="hud-stat-icon" style="background:var(--crimson-soft); color:var(--crimson);">⚡</div>
          <div>
            <div class="game-stat-num">${quizzes.length}</div>
            <div class="game-stat-label">Quizzes &amp; Arenas</div>
          </div>
        </div>
        <div class="hud-stat-card" onclick="navigateTo('quizzes','analytics')" style="cursor:pointer;">
          <div class="hud-stat-icon" style="background:var(--emerald-soft); color:var(--emerald);">🎯</div>
          <div>
            <div class="game-stat-num">${stats.avg}%</div>
            <div class="game-stat-label">${stats.total} Graded Attempts</div>
          </div>
        </div>
        <div class="hud-stat-card" onclick="switchTab('settings')" style="cursor:pointer;">
          <div class="hud-stat-icon" style="background:var(--amber-soft); color:var(--gold);">🔥</div>
          <div>
            <div class="game-stat-num">${state.profile.xp || 0} <small style="font-size:0.85rem;">XP</small></div>
            <div class="game-stat-label">Streak ${state.profile.streak || 0} · Lv.${Math.floor((state.profile.xp || 0) / 500) + 1}</div>
          </div>
        </div>
      </div>

      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-top:4px;">
        <h2 style="font-size:1.3rem;">⚡ Featured Arenas &amp; Your Quizzes</h2>
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          ${state.user && !state.user.isAnonymous && banks.length === 0 ? `<button type="button" class="btn-arcade btn-arcade-surface btn-sm-arcade" onclick="seedStarterIntoFirestore()">✨ Load Starter STEM Banks</button>` : ''}
          <button type="button" class="btn-arcade btn-arcade-indigo btn-sm-arcade" onclick="openQuizBuilderModal()">+ New Quiz</button>
        </div>
      </div>

      <div class="cards-grid-2">
        ${quizzes.length ? quizzes.map(q => renderQuizCardHtml(q)).join('') : `
          <div class="game-card">
            <h3>No quizzes in your account yet</h3>
            <p style="color:var(--text-sub); font-size:0.9rem; margin:8px 0 14px;">Import a PDF/DOCX paper, load starter STEM banks, or build your first quiz.</p>
            <button type="button" class="btn-arcade btn-arcade-indigo btn-sm-arcade" onclick="openQuizBuilderModal()">+ Build First Quiz</button>
          </div>`}
      </div>
    `;
  }

  function renderQuizCardHtml(q) {
    const modePill = q.mode === 'live'
      ? `<span class="game-pill pill-live">📡 Live Room</span>`
      : q.mode === 'exam'
        ? `<span class="game-pill pill-exam">📝 Timed Exam</span>`
        : `<span class="game-pill pill-practice">🎮 Practice</span>`;
    return `
      <article class="quiz-deck-card">
        <div>
          <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:10px;">
            ${modePill}
            <span class="game-pill pill-neutral">PIN: ${E.escapeHtml(q.joinCode)}</span>
          </div>
          <h3 style="font-size:1.15rem; font-weight:900; margin-bottom:4px;">${E.escapeHtml(q.title)}</h3>
          <p style="font-size:0.85rem; color:var(--text-sub); line-height:1.45;">${E.escapeHtml(q.description || `${q.subject} · ${q.questionCount} questions · ${q.totalMarks} marks`)}</p>
        </div>
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; padding-top:10px; border-top:1px solid var(--border-color);">
          <div style="font-size:0.78rem; color:var(--text-sub); font-weight:700;">
            ${q.questionCount} Qs · ${q.durationMinutes} min · Pass ${q.passingPercent}%
          </div>
          <div style="display:flex; gap:6px; flex-wrap:wrap;">
            <button type="button" class="btn-arcade btn-arcade-emerald btn-sm-arcade" onclick="startLocalOrRemoteQuiz('${E.escapeAttr(q.id)}', '${q.mode === 'exam' ? 'exam' : 'practice'}')">▶ Play</button>
            <button type="button" class="btn-arcade btn-arcade-gold btn-sm-arcade" onclick="launchHostLiveRoom('${E.escapeAttr(q.id)}')">📡 Host</button>
            <button type="button" class="btn-arcade btn-arcade-surface btn-sm-arcade" onclick="copyShareLink('${E.escapeAttr(q.joinCode)}')">🔗 Share</button>
          </div>
        </div>
      </article>`;
  }

  // ========================================================================
  // 5. Question Banks, Universal Import & AI Studio (`banksSection`)
  // ========================================================================
  function renderBanksSection() {
    const sec = document.getElementById('banksSection');
    if (!sec) return;
    sec.innerHTML = `
      <div class="arena-subtabs">
        <button class="arena-subtab-btn ${state.banksSubTab === 'repo' ? 'active' : ''}" onclick="navigateTo('banks','repo')">🏦 Question Banks (${(state.workspace.banks || []).length})</button>
        <button class="arena-subtab-btn ${state.banksSubTab === 'import' ? 'active' : ''}" onclick="navigateTo('banks','import')">📥 Universal Import (${state.reviewDrafts.length})</button>
        <button class="arena-subtab-btn ${state.banksSubTab === 'ai' ? 'active' : ''}" onclick="navigateTo('banks','ai')">✨ AI Studio (Optional)</button>
      </div>
      <div id="banksSubContainer" style="display:flex; flex-direction:column; gap:16px;"></div>
    `;
    if (state.banksSubTab === 'repo') renderBanksRepo();
    else if (state.banksSubTab === 'import') renderImporterView();
    else renderAiStudioView();
  }

  async function selectBank(bankId) {
    state.selectedBankId = bankId;
    state.bankPage = 1;
    state.bankSelectedQIds.clear();
    if (!state.workspace.questionsByBank[bankId]) {
      showToast('Loading questions from Firestore...');
      state.workspace.questionsByBank[bankId] = await FB.loadBankQuestions(bankId, state.user?.uid);
    }
    renderBanksRepo();
  }

  function renderBanksRepo() {
    const wrap = document.getElementById('banksSubContainer');
    if (!wrap) return;
    const banks = state.workspace.banks || [];
    if (!state.selectedBankId && banks.length) {
      state.selectedBankId = banks[0].id;
      if (!state.workspace.questionsByBank[state.selectedBankId] && state.user && !String(state.selectedBankId).startsWith('demo_')) {
        FB.loadBankQuestions(state.selectedBankId, state.user.uid).then(qs => {
          state.workspace.questionsByBank[state.selectedBankId] = qs;
          if (state.activeTab === 'banks' && state.banksSubTab === 'repo') renderBanksRepo();
        });
      }
    }

    const activeBank = banks.find(b => b.id === state.selectedBankId) || null;
    const allQs = activeBank ? (state.workspace.questionsByBank[activeBank.id] || []) : [];
    const filtered = allQs.filter(q => {
      const term = state.bankSearch.toLowerCase();
      if (term && !`${q.stemMd} ${q.topic} ${q.subject} ${q.sourceFilename}`.toLowerCase().includes(term)) return false;
      if (state.bankFilterDiff !== 'all' && q.difficulty !== state.bankFilterDiff) return false;
      if (state.bankFilterType === 'missing_key' && q.answerKey) return false;
      if (!['all', 'missing_key'].includes(state.bankFilterType) && q.type !== state.bankFilterType) return false;
      return true;
    });

    const pageSize = 40;
    const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
    state.bankPage = Math.max(1, Math.min(totalPages, state.bankPage));
    const pageItems = filtered.slice((state.bankPage - 1) * pageSize, state.bankPage * pageSize);

    wrap.innerHTML = `
      <div class="game-card">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:14px;">
          <div>
            <h2 style="font-size:1.35rem;">Question Bank Vault</h2>
            <p style="font-size:0.86rem; color:var(--text-sub);">Scalable Firestore subcollections (300+ questions supported), version history &amp; duplicate scanner.</p>
          </div>
          <div style="display:flex; gap:8px; flex-wrap:wrap;">
            <button class="btn-arcade btn-arcade-indigo btn-sm-arcade" onclick="openCreateBankModal()">+ New Bank</button>
            <button class="btn-arcade btn-arcade-surface btn-sm-arcade" onclick="navigateTo('banks','import')">📥 Import File</button>
          </div>
        </div>
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          ${banks.map(b => `
            <button type="button" class="btn-arcade btn-sm-arcade ${b.id === state.selectedBankId ? 'btn-arcade-gold' : 'btn-arcade-surface'}" onclick="selectBank('${E.escapeAttr(b.id)}')">
              ${E.escapeHtml(b.title)} <span style="opacity:0.75;">(${b.questionCount ?? 0})</span>
            </button>`).join('') || '<span style="color:var(--text-sub);">No banks yet. Create one or import a paper.</span>'}
        </div>
      </div>

      ${activeBank ? `
        <div class="game-card">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:12px;">
            <div>
              <h3 style="font-size:1.25rem;">${E.escapeHtml(activeBank.title)}</h3>
              <p style="font-size:0.84rem; color:var(--text-sub);">${E.escapeHtml(activeBank.subject)} · ${allQs.length} questions loaded · ${activeBank.visibility === 'public' ? 'Public' : 'Private'}</p>
            </div>
            <div style="display:flex; gap:6px; flex-wrap:wrap;">
              <button class="btn-arcade btn-arcade-emerald btn-sm-arcade" onclick="openQuestionEditorModal(null)">+ Add Question</button>
              <button class="btn-arcade btn-arcade-surface btn-sm-arcade" onclick="runDuplicateScannerModal()">🔍 Duplicates</button>
              <button class="btn-arcade btn-arcade-surface btn-sm-arcade" onclick="exportBankCsv()">⬇ CSV</button>
              <button class="btn-arcade btn-arcade-surface btn-sm-arcade" onclick="exportBankJson()">⬇ JSON</button>
              <button class="btn-arcade btn-arcade-surface btn-sm-arcade" onclick="openRenameBankModal('${E.escapeAttr(activeBank.id)}')">✏️ Rename</button>
              <button class="btn-arcade btn-arcade-crimson btn-sm-arcade" onclick="confirmDeleteBank('${E.escapeAttr(activeBank.id)}')">🗑 Delete</button>
            </div>
          </div>

          <div class="filter-bar-arcade" style="margin-bottom:14px;">
            <div class="filter-top-row">
              <input class="arcade-input" style="flex:1 1 220px;" value="${E.escapeAttr(state.bankSearch)}" oninput="state.bankSearch=this.value; renderBanksRepo();" placeholder="Search question text, topic, or source file...">
              <select class="arcade-select" style="width:auto;" onchange="state.bankFilterDiff=this.value; state.bankPage=1; renderBanksRepo();">
                <option value="all" ${state.bankFilterDiff==='all'?'selected':''}>All Difficulties</option>
                <option value="easy" ${state.bankFilterDiff==='easy'?'selected':''}>Easy</option>
                <option value="medium" ${state.bankFilterDiff==='medium'?'selected':''}>Medium</option>
                <option value="hard" ${state.bankFilterDiff==='hard'?'selected':''}>Hard</option>
              </select>
              <select class="arcade-select" style="width:auto;" onchange="state.bankFilterType=this.value; state.bankPage=1; renderBanksRepo();">
                <option value="all" ${state.bankFilterType==='all'?'selected':''}>All Types</option>
                <option value="single_mcq" ${state.bankFilterType==='single_mcq'?'selected':''}>Single MCQ</option>
                <option value="multi_mcq" ${state.bankFilterType==='multi_mcq'?'selected':''}>Multi MCQ</option>
                <option value="true_false" ${state.bankFilterType==='true_false'?'selected':''}>True/False</option>
                <option value="numeric" ${state.bankFilterType==='numeric'?'selected':''}>Numeric</option>
                <option value="short_answer" ${state.bankFilterType==='short_answer'?'selected':''}>Short Answer</option>
                <option value="missing_key" ${state.bankFilterType==='missing_key'?'selected':''}>⚠ Missing Key</option>
              </select>
            </div>
            ${state.bankSelectedQIds.size > 0 ? `
              <div style="display:flex; justify-content:space-between; align-items:center; padding-top:6px;">
                <span style="font-weight:800; font-size:0.84rem;">${state.bankSelectedQIds.size} selected</span>
                <div style="display:flex; gap:8px;">
                  <button class="btn-arcade btn-arcade-crimson btn-sm-arcade" onclick="bulkDeleteSelectedQuestions()">🗑 Delete Selected</button>
                  <button class="btn-arcade btn-arcade-surface btn-sm-arcade" onclick="state.bankSelectedQIds.clear(); renderBanksRepo();">Clear</button>
                </div>
              </div>` : ''}
          </div>

          <div style="display:flex; flex-direction:column; gap:12px;">
            ${pageItems.map((q, i) => `
              <div class="game-card" style="background:var(--bg-inset); padding:16px;">
                <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:10px;">
                  <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                    <input type="checkbox" ${state.bankSelectedQIds.has(q.id)?'checked':''} onchange="toggleQuestionSelect('${E.escapeAttr(q.id)}', this.checked)">
                    <span class="game-pill pill-exam">#${(state.bankPage - 1) * pageSize + i + 1} · ${E.escapeHtml(q.type)}</span>
                    <span class="game-pill pill-neutral">${E.escapeHtml(q.difficulty || 'medium')} · ${q.marks || 1} pts</span>
                    ${q.topic ? `<span class="game-pill pill-practice">${E.escapeHtml(q.topic)}</span>` : ''}
                    ${!q.answerKey ? `<span class="game-pill pill-warn">⚠ Missing Answer Key</span>` : ''}
                  </div>
                  <div style="display:flex; gap:6px;">
                    <button class="btn-arcade btn-arcade-surface btn-sm-arcade" onclick="openQuestionEditorModal('${E.escapeAttr(q.id)}')">✏️ Edit (v${q.version || 1})</button>
                    <button class="btn-arcade btn-arcade-crimson btn-sm-arcade" onclick="deleteSingleQuestion('${E.escapeAttr(q.id)}')">✕</button>
                  </div>
                </div>
                <div style="font-size:0.98rem; line-height:1.55; margin-bottom:10px;">${E.renderMathHtml(q.stemMd)}</div>
                ${q.cropDataUrl ? `<img src="${q.cropDataUrl}" class="crop-thumb" style="margin-bottom:10px;" alt="Question figure">` : ''}
                ${q.options?.length ? `
                  <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(210px, 1fr)); gap:8px; margin-bottom:8px;">
                    ${q.options.map((o, idx) => {
                      const isCorrect = q.answerKey?.correctOptionId === o.id || (q.answerKey?.correctOptionIds || []).includes(o.id);
                      return `<div style="padding:8px 11px; border-radius:10px; border:1px solid ${isCorrect ? 'var(--emerald)' : 'var(--border-color)'}; background:${isCorrect ? 'var(--emerald-soft)' : 'var(--bg-surface)'}; font-size:0.88rem;">
                        <strong>${String.fromCharCode(65 + idx)}.</strong> ${E.renderMathHtml(o.textMd, true)} ${isCorrect ? '✓' : ''}
                      </div>`;
                    }).join('')}
                  </div>` : `
                  <div style="font-size:0.86rem; color:var(--emerald); font-weight:700;">
                    Answer Key: ${E.escapeHtml(formatAnswerKeySummary(q))}
                  </div>`}
                <div style="font-size:0.75rem; color:var(--text-muted); margin-top:6px;">
                  Source: ${E.escapeHtml(q.sourceFilename || 'Manual')} (p.${q.sourcePage || 1}) · Mode: ${E.escapeHtml(q.extractionMode || 'manual')}
                </div>
              </div>
            `).join('') || '<p style="color:var(--text-sub); text-align:center; padding:24px;">No matching questions found.</p>'}
          </div>

          ${totalPages > 1 ? `
            <div style="display:flex; justify-content:center; align-items:center; gap:10px; margin-top:16px;">
              <button class="btn-arcade btn-arcade-surface btn-sm-arcade" ${state.bankPage<=1?'disabled':''} onclick="state.bankPage--; renderBanksRepo();">◀ Prev</button>
              <span style="font-weight:800;">Page ${state.bankPage} / ${totalPages} (${filtered.length} questions)</span>
              <button class="btn-arcade btn-arcade-surface btn-sm-arcade" ${state.bankPage>=totalPages?'disabled':''} onclick="state.bankPage++; renderBanksRepo();">Next ▶</button>
            </div>` : ''}
        </div>
      ` : ''}
    `;
  }

  function formatAnswerKeySummary(q) {
    const k = q.answerKey;
    if (!k) return 'Not set (Manual review needed)';
    if (k.type === 'true_false') return k.correctBoolean ? 'True' : 'False';
    if (k.type === 'numeric') return `${k.targetValue}${k.tolerance ? ` ± ${k.tolerance}` : ''}${k.unit ? ` ${k.unit}` : ''}`;
    if (k.type === 'short_answer') return (k.acceptedAnswers || []).join(' | ');
    if (k.type === 'single_mcq') return (k.correctOptionId || '').toUpperCase();
    if (k.type === 'multi_mcq') return (k.correctOptionIds || []).map(x => x.toUpperCase()).join(', ');
    return JSON.stringify(k);
  }

  // Bank CRUD & Question Editor Modal (Complete + Version History!)
  function openCreateBankModal() {
    openCustomModal(`
      <h2 style="font-size:1.35rem; margin-bottom:14px;">🏦 Create Question Bank</h2>
      <label class="field-label">Bank Title</label>
      <input id="newBankTitle" class="arcade-input" style="margin-bottom:12px;" placeholder="e.g. Organic Chemistry Unit 3">
      <label class="field-label">Subject</label>
      <input id="newBankSubject" class="arcade-input" style="margin-bottom:12px;" placeholder="e.g. Chemistry">
      <label class="field-label">Description</label>
      <textarea id="newBankDesc" class="arcade-textarea" rows="2" placeholder="Optional scope..."></textarea>
      <button class="btn-arcade btn-arcade-indigo" style="width:100%; margin-top:14px;" onclick="saveNewBank()">Create Bank</button>
    `);
  }

  async function saveNewBank() {
    const title = document.getElementById('newBankTitle')?.value.trim();
    const subject = document.getElementById('newBankSubject')?.value.trim() || 'General';
    const description = document.getElementById('newBankDesc')?.value.trim() || '';
    if (!title) return showAppPrompt({ title: 'Title Required', message: 'Enter a title for the bank.' });
    const uid = state.user && !state.user.isAnonymous ? state.user.uid : 'local_creator';
    const created = await FB.saveBankAndQuestions({ bank: { title, subject, description, questionCount: 0 }, questions: [], uid, ownerName: state.profile.displayName });
    if (!state.workspace.banks.some(b => b.id === created.id)) state.workspace.banks.unshift(created);
    state.workspace.questionsByBank[created.id] = [];
    state.selectedBankId = created.id;
    forceCloseModal();
    renderCurrentView();
    showToast(`Created bank "${title}"`);
  }

  function openRenameBankModal(bankId) {
    const b = state.workspace.banks.find(x => x.id === bankId);
    if (!b) return;
    openCustomModal(`
      <h2 style="font-size:1.35rem; margin-bottom:14px;">✏️ Edit Bank Metadata</h2>
      <label class="field-label">Bank Title</label>
      <input id="editBankTitle" class="arcade-input" style="margin-bottom:12px;" value="${E.escapeAttr(b.title)}">
      <label class="field-label">Subject</label>
      <input id="editBankSubj" class="arcade-input" style="margin-bottom:12px;" value="${E.escapeAttr(b.subject)}">
      <label class="field-label">Visibility</label>
      <select id="editBankVis" class="arcade-select" style="margin-bottom:16px;">
        <option value="private" ${b.visibility==='private'?'selected':''}>Private (Only Me)</option>
        <option value="public" ${b.visibility==='public'?'selected':''}>Public (Shareable)</option>
      </select>
      <button class="btn-arcade btn-arcade-emerald" style="width:100%;" onclick="commitRenameBank('${E.escapeAttr(bankId)}')">Save Changes</button>
    `);
  }

  async function commitRenameBank(bankId) {
    const b = state.workspace.banks.find(x => x.id === bankId);
    if (!b) return;
    b.title = document.getElementById('editBankTitle').value.trim() || b.title;
    b.subject = document.getElementById('editBankSubj').value.trim() || b.subject;
    b.visibility = document.getElementById('editBankVis').value;
    const uid = state.user && !state.user.isAnonymous ? state.user.uid : 'local_creator';
    await FB.saveBankAndQuestions({ bank: b, questions: null, uid, ownerName: state.profile.displayName });
    forceCloseModal();
    renderBanksRepo();
    showToast('Bank updated.');
  }

  async function confirmDeleteBank(bankId) {
    const ok = await showAppPrompt({ kind: 'confirm', danger: true, title: 'Delete Question Bank?', message: 'This permanently deletes this bank and all its questions.', confirmText: 'Delete Bank' });
    if (!ok) return;
    const uid = state.user && !state.user.isAnonymous ? state.user.uid : 'local_creator';
    await FB.deleteBank(bankId, uid);
    state.workspace.banks = state.workspace.banks.filter(b => b.id !== bankId);
    delete state.workspace.questionsByBank[bankId];
    state.selectedBankId = state.workspace.banks[0]?.id || null;
    renderBanksRepo();
    showToast('Bank deleted.');
  }

  function openQuestionEditorModal(questionId) {
    const bank = state.workspace.banks.find(b => b.id === state.selectedBankId);
    if (!bank) return;
    const qs = state.workspace.questionsByBank[bank.id] || [];
    const existing = questionId ? qs.find(x => x.id === questionId) : null;
    const q = existing ? JSON.parse(JSON.stringify(existing)) : {
      id: null, type: 'single_mcq', stemMd: '',
      options: [{ id: 'a', textMd: '' }, { id: 'b', textMd: '' }, { id: 'c', textMd: '' }, { id: 'd', textMd: '' }],
      answerKey: { type: 'single_mcq', correctOptionId: 'a' },
      explanationMd: '', difficulty: 'medium', subject: bank.subject, topic: '', marks: 1, negativeMarks: 0, versionHistory: []
    };

    openCustomModal(`
      <h2 style="font-size:1.3rem; margin-bottom:12px;">${existing ? `✏️ Edit Question (v${q.version || 1})` : '➕ New Question'}</h2>
      <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px; margin-bottom:12px;">
        <div>
          <label class="field-label">Type</label>
          <select id="qeType" class="arcade-select" onchange="toggleQeFields()">
            <option value="single_mcq" ${q.type==='single_mcq'?'selected':''}>Single-Select MCQ</option>
            <option value="multi_mcq" ${q.type==='multi_mcq'?'selected':''}>Multi-Select MCQ</option>
            <option value="true_false" ${q.type==='true_false'?'selected':''}>True / False</option>
            <option value="numeric" ${q.type==='numeric'?'selected':''}>Numeric (+ Tolerance)</option>
            <option value="short_answer" ${q.type==='short_answer'?'selected':''}>Short Answer</option>
          </select>
        </div>
        <div>
          <label class="field-label">Difficulty</label>
          <select id="qeDiff" class="arcade-select">
            <option value="easy" ${q.difficulty==='easy'?'selected':''}>Easy</option>
            <option value="medium" ${q.difficulty==='medium'?'selected':''}>Medium</option>
            <option value="hard" ${q.difficulty==='hard'?'selected':''}>Hard</option>
          </select>
        </div>
      </div>
      <label class="field-label">Question Prompt (supports $LaTeX$ &amp; **bold**)</label>
      <textarea id="qeStem" class="arcade-textarea" rows="3" style="margin-bottom:12px;">${E.escapeHtml(q.stemMd)}</textarea>

      <div id="qeOptionsBox" style="margin-bottom:12px;">
        <label class="field-label">Options &amp; Correct Key</label>
        ${['a', 'b', 'c', 'd'].map((id, idx) => {
          const opt = (q.options || [])[idx] || { id, textMd: '' };
          const checked = q.type === 'multi_mcq'
            ? (q.answerKey?.correctOptionIds || []).includes(id)
            : q.answerKey?.correctOptionId === id;
          return `
            <div style="display:flex; gap:8px; align-items:center; margin-bottom:6px;">
              <input type="checkbox" class="qe-opt-chk" data-opt-id="${id}" ${checked ? 'checked' : ''} title="Mark correct">
              <strong style="width:20px;">${id.toUpperCase()}</strong>
              <input id="qeOpt_${id}" class="arcade-input" style="padding:8px 10px;" value="${E.escapeAttr(opt.textMd)}">
            </div>`;
        }).join('')}
      </div>

      <div id="qeAltKeyBox" style="display:none; margin-bottom:12px;">
        <label class="field-label">Accepted Answer / Boolean / Number</label>
        <input id="qeAltAnswer" class="arcade-input" value="${E.escapeAttr(formatAnswerKeySummary(q))}" placeholder="e.g. true OR 9.81 ± 0.1 OR answer1 | answer2">
      </div>

      <div style="display:grid; grid-template-columns:1fr 1fr 1fr; gap:8px; margin-bottom:12px;">
        <div><label class="field-label">Topic</label><input id="qeTopic" class="arcade-input" value="${E.escapeAttr(q.topic || '')}" placeholder="e.g. Kinematics"></div>
        <div><label class="field-label">Marks</label><input id="qeMarks" type="number" step="0.5" class="arcade-input" value="${q.marks || 1}"></div>
        <div><label class="field-label">Negative</label><input id="qeNeg" type="number" step="0.25" min="0" class="arcade-input" value="${q.negativeMarks || 0}"></div>
      </div>

      <label class="field-label">Explanation (Optional)</label>
      <textarea id="qeExp" class="arcade-textarea" rows="2" style="margin-bottom:14px;">${E.escapeHtml(q.explanationMd || '')}</textarea>

      ${existing?.versionHistory?.length ? `
        <details style="margin-bottom:14px; font-size:0.82rem; color:var(--text-sub);">
          <summary style="cursor:pointer; font-weight:800;">Version History (${existing.versionHistory.length})</summary>
          ${existing.versionHistory.map(vh => `<div style="padding:6px 0; border-bottom:1px solid var(--border-color);">v${vh.version}: ${E.escapeHtml((vh.stemMd || '').slice(0, 70))}</div>`).join('')}
        </details>` : ''}

      <button class="btn-arcade btn-arcade-emerald" style="width:100%;" onclick="saveEditedQuestion('${E.escapeAttr(bank.id)}', '${E.escapeAttr(existing?.id || '')}')">✓ Save Question</button>
    `);
    toggleQeFields();
  }

  function toggleQeFields() {
    const t = document.getElementById('qeType')?.value || 'single_mcq';
    const isMcq = t === 'single_mcq' || t === 'multi_mcq';
    const optBox = document.getElementById('qeOptionsBox');
    const altBox = document.getElementById('qeAltKeyBox');
    if (optBox) optBox.style.display = isMcq ? 'block' : 'none';
    if (altBox) altBox.style.display = isMcq ? 'none' : 'block';
  }

  async function saveEditedQuestion(bankId, existingId) {
    const bank = state.workspace.banks.find(b => b.id === bankId);
    if (!bank) return;
    const type = document.getElementById('qeType').value;
    const stemMd = document.getElementById('qeStem').value.trim();
    if (!stemMd) return showAppPrompt({ title: 'Prompt Empty', message: 'Enter a question prompt.' });

    let options = [];
    let answerKey = null;
    let shortAnswerRules = null;

    if (type === 'single_mcq' || type === 'multi_mcq') {
      options = ['a', 'b', 'c', 'd'].map(id => ({ id, textMd: (document.getElementById(`qeOpt_${id}`)?.value || '').trim() })).filter(o => o.textMd);
      const checked = Array.from(document.querySelectorAll('.qe-opt-chk')).filter(c => c.checked).map(c => c.dataset.optId).filter(id => options.some(o => o.id === id));
      if (checked.length) {
        answerKey = type === 'single_mcq'
          ? { type: 'single_mcq', correctOptionId: checked[0] }
          : { type: 'multi_mcq', correctOptionIds: checked, partialCreditMode: 'proportional_no_penalty' };
      }
    } else {
      const rawAlt = (document.getElementById('qeAltAnswer')?.value || '').trim();
      if (type === 'true_false') {
        answerKey = { type: 'true_false', correctBoolean: !/^false|f|0$/i.test(rawAlt) };
      } else if (type === 'numeric') {
        const m = rawAlt.match(/^([+-]?\d+(?:\.\d+)?)(?:\s*(?:±|\+\/-)\s*(\d+(?:\.\d+)?))?(?:\s+(.*))?$/);
        if (m) answerKey = { type: 'numeric', targetValue: parseFloat(m[1]), tolerance: parseFloat(m[2] || '0'), unit: m[3]?.trim() || null };
      } else {
        const aliases = rawAlt.split(/\s*\|\s*/).filter(Boolean);
        if (aliases.length) {
          answerKey = { type: 'short_answer', acceptedAnswers: aliases };
          shortAnswerRules = { acceptedAnswers: aliases, caseSensitive: false, trimWhitespace: true, normalizeWhitespace: true };
        }
      }
    }

    const list = state.workspace.questionsByBank[bankId] || [];
    const oldQ = existingId ? list.find(x => x.id === existingId) : null;
    const nextVersion = oldQ ? (oldQ.version || 1) + 1 : 1;
    const history = oldQ ? [...(oldQ.versionHistory || []), { version: oldQ.version || 1, stemMd: oldQ.stemMd, editedAt: new Date().toISOString() }].slice(-8) : [];

    const payload = {
      ...(oldQ || {}),
      id: existingId || FB.genId('q'),
      bankId,
      version: nextVersion,
      versionHistory: history,
      type,
      stemMd,
      options,
      answerKey,
      shortAnswerRules,
      explanationMd: document.getElementById('qeExp').value.trim() || null,
      difficulty: document.getElementById('qeDiff').value,
      subject: bank.subject,
      topic: document.getElementById('qeTopic').value.trim() || 'General',
      marks: Math.max(0.5, parseFloat(document.getElementById('qeMarks').value) || 1),
      negativeMarks: Math.max(0, parseFloat(document.getElementById('qeNeg').value) || 0),
      extractionMode: oldQ?.extractionMode || 'manual',
      sourceFilename: oldQ?.sourceFilename || 'Manual',
      warnings: answerKey ? [] : ['missing_answer_key'],
      contentHash: E.computeContentHashSync({ type, stemMd, options })
    };

    const idx = list.findIndex(x => x.id === payload.id);
    if (idx >= 0) list[idx] = payload;
    else list.unshift(payload);
    state.workspace.questionsByBank[bankId] = list;
    bank.questionCount = list.length;

    const uid = state.user && !state.user.isAnonymous ? state.user.uid : 'local_creator';
    await FB.saveBankAndQuestions({ bank, questions: [payload], uid, ownerName: state.profile.displayName });
    forceCloseModal();
    renderBanksRepo();
    showToast(`Question ${existingId ? 'updated' : 'added'}!`);
  }

  async function deleteSingleQuestion(qId) {
    const bank = state.workspace.banks.find(b => b.id === state.selectedBankId);
    if (!bank) return;
    const list = (state.workspace.questionsByBank[bank.id] || []).filter(q => q.id !== qId);
    state.workspace.questionsByBank[bank.id] = list;
    bank.questionCount = list.length;
    const uid = state.user && !state.user.isAnonymous ? state.user.uid : 'local_creator';
    await FB.deleteQuestionFromBank(bank.id, qId, uid, list.length);
    renderBanksRepo();
  }

  function toggleQuestionSelect(qId, checked) {
    if (checked) state.bankSelectedQIds.add(qId);
    else state.bankSelectedQIds.delete(qId);
    renderBanksRepo();
  }

  async function bulkDeleteSelectedQuestions() {
    const ids = Array.from(state.bankSelectedQIds);
    if (!ids.length) return;
    const ok = await showAppPrompt({ kind: 'confirm', danger: true, title: `Delete ${ids.length} questions?`, message: 'Selected questions will be removed permanently.', confirmText: 'Delete All' });
    if (!ok) return;
    for (const qId of ids) await deleteSingleQuestion(qId);
    state.bankSelectedQIds.clear();
    renderBanksRepo();
  }

  function runDuplicateScannerModal() {
    const list = state.workspace.questionsByBank[state.selectedBankId] || [];
    const report = E.scanDuplicates(list, 0.82);
    openCustomModal(`
      <h2 style="font-size:1.35rem; margin-bottom:8px;">🔍 Duplicate Question Scan</h2>
      <p style="color:var(--text-sub); font-size:0.9rem; margin-bottom:14px;">Scanned <strong>${report.totalScanned}</strong> questions: found <strong>${report.exactCount}</strong> exact hash matches and <strong>${report.nearCount}</strong> near-duplicates (&ge;82% similarity).</p>
      <div class="history-list" style="max-height:50vh; overflow-y:auto;">
        ${report.matches.map(m => {
          const qa = list.find(x => x.id === m.questionIdA);
          const qb = list.find(x => x.id === m.questionIdB);
          return `<div class="game-card" style="background:var(--bg-inset); padding:12px; margin-bottom:8px;">
            <span class="game-pill ${m.reason==='exact_hash'?'pill-live':'pill-warn'}" style="margin-bottom:6px;">${m.reason==='exact_hash'?'Exact Duplicate':`Similar (${Math.round(m.similarity*100)}%)`}</span>
            <div style="font-size:0.86rem;"><strong>A:</strong> ${E.escapeHtml((qa?.stemMd || '').slice(0, 90))}</div>
            <div style="font-size:0.86rem; margin-top:4px;"><strong>B:</strong> ${E.escapeHtml((qb?.stemMd || '').slice(0, 90))}</div>
          </div>`;
        }).join('') || '<p style="color:var(--emerald); font-weight:800;">✓ Zero duplicates found in this bank.</p>'}
      </div>
    `);
  }

  function exportBankCsv() {
    const bank = state.workspace.banks.find(b => b.id === state.selectedBankId);
    const list = state.workspace.questionsByBank[state.selectedBankId] || [];
    if (!bank || !list.length) return showToast('No questions to export.');
    const header = ['Question', 'Type', 'Option A', 'Option B', 'Option C', 'Option D', 'Answer', 'Explanation', 'Difficulty', 'Topic', 'Marks'];
    const rows = list.map(q => [
      q.stemMd, q.type,
      q.options?.[0]?.textMd || '', q.options?.[1]?.textMd || '', q.options?.[2]?.textMd || '', q.options?.[3]?.textMd || '',
      formatAnswerKeySummary(q), q.explanationMd || '', q.difficulty || 'medium', q.topic || '', q.marks || 1
    ].map(E.escapeCsvCell).join(','));
    downloadBlob('\uFEFF' + [header.join(','), ...rows].join('\r\n'), `${bank.title.replace(/[^a-z0-9]/gi, '_')}.csv`, 'text/csv;charset=utf-8');
  }

  function exportBankJson() {
    const bank = state.workspace.banks.find(b => b.id === state.selectedBankId);
    const list = state.workspace.questionsByBank[state.selectedBankId] || [];
    if (!bank) return;
    downloadBlob(JSON.stringify({ bank, questions: list }, null, 2), `${bank.title.replace(/[^a-z0-9]/gi, '_')}.json`, 'application/json');
  }

  function downloadBlob(content, filename, mime) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    URL.revokeObjectURL(url);
  }

  // ========================================================================
  // 6. Universal Importer + Split-Screen Cropper + Mandatory Review
  // ========================================================================
  function renderImporterView() {
    const wrap = document.getElementById('banksSubContainer');
    if (!wrap) return;
    const banks = state.workspace.banks || [];
    const pendingCount = state.reviewDrafts.filter(d => d.status === 'pending').length;
    const approvedCount = state.reviewDrafts.filter(d => d.status === 'approved').length;
    const filteredDrafts = state.reviewDrafts.filter(d => {
      if (state.reviewFilter === 'pending') return d.status === 'pending';
      if (state.reviewFilter === 'approved') return d.status === 'approved';
      if (state.reviewFilter === 'warnings') return (d.warnings || []).length > 0;
      return true;
    });

    wrap.innerHTML = `
      <div class="game-card">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:14px;">
          <div>
            <h2 style="font-size:1.35rem;">📥 Universal Question Bank Import</h2>
            <p style="font-size:0.86rem; color:var(--text-sub);">Upload multiple PDFs, Word (.docx with equations), PNG/JPG/WEBP images, CSV, or JSON. Every draft requires review before saving.</p>
          </div>
          <div style="display:flex; gap:8px;">
            <button class="btn-arcade btn-sm-arcade ${state.importMode==='exact'?'btn-arcade-indigo':'btn-arcade-surface'}" onclick="state.importMode='exact'; renderImporterView();">Exact Extraction</button>
            <button class="btn-arcade btn-sm-arcade ${state.importMode==='ai'?'btn-arcade-gold':'btn-arcade-surface'}" onclick="navigateTo('banks','ai')">✨ AI Generation</button>
          </div>
        </div>

        <div class="import-dropzone" onclick="document.getElementById('multiFileUploadInput').click()" ondragover="event.preventDefault(); this.classList.add('is-dragover')" ondragleave="this.classList.remove('is-dragover')" ondrop="event.preventDefault(); this.classList.remove('is-dragover'); handleImportFiles(event.dataTransfer.files)">
          <input type="file" id="multiFileUploadInput" multiple accept=".pdf,.docx,.png,.jpg,.jpeg,.webp,.txt,.csv,.json,.doc" style="display:none;" onchange="handleImportFiles(this.files); this.value='';">
          <div style="font-size:2.1rem; margin-bottom:6px;">📄</div>
          <h3 style="font-size:1.1rem; margin-bottom:4px;">Drop Multiple Question Papers or Click to Browse</h3>
          <p style="font-size:0.84rem; color:var(--text-sub);">Supports PDF (text &amp; scanned OCR), DOCX (Word OMML Math), PNG/JPEG/WEBP, TXT, CSV, JSON. (Max 50 MB each)</p>
        </div>

        <div style="display:flex; gap:12px; flex-wrap:wrap; align-items:center; margin-top:12px;">
          <label style="display:inline-flex; align-items:center; gap:6px; font-size:0.86rem; font-weight:700;">
            <input type="checkbox" id="impOcrToggle" checked> Enable Tesseract OCR for Scanned Papers/Images
          </label>
          <input id="impDefSubj" class="arcade-input" style="width:180px; padding:7px 10px;" placeholder="Default Subject (optional)">
          <input id="impDefTopic" class="arcade-input" style="width:180px; padding:7px 10px;" placeholder="Default Topic (optional)">
        </div>

        ${state.importFiles.length ? `
          <div style="margin-top:16px; display:flex; flex-direction:column; gap:10px;">
            ${state.importFiles.map(f => `
              <div class="game-card" style="background:var(--bg-inset); padding:12px 14px;">
                <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:6px;">
                  <strong>${E.escapeHtml(f.name)} <small style="color:var(--text-sub);">(${E.escapeHtml(f.stage || f.status)})</small></strong>
                  <span class="game-pill ${f.status==='error'?'pill-live':f.status==='done'?'pill-practice':'pill-exam'}">${f.status === 'done' ? `${f.extractedCount} Qs` : f.status}</span>
                </div>
                <div class="progress-track"><div class="progress-fill" style="width:${f.progress || 0}%; ${f.status==='error'?'background:var(--crimson);':''}"></div></div>
                ${f.error ? `<p style="color:var(--crimson); font-size:0.82rem; font-weight:700; margin-top:6px;">${E.escapeHtml(f.error)}</p>` : ''}
              </div>
            `).join('')}
          </div>` : ''}
      </div>

      ${state.reviewDrafts.length ? `
        <div class="game-card">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:14px;">
            <div>
              <h2 style="font-size:1.3rem;">🛡️ Mandatory Extraction Review (${approvedCount} Approved · ${pendingCount} Pending)</h2>
              <p style="font-size:0.84rem; color:var(--text-sub);">Extracted questions never enter your bank unreviewed. Missing answers are flagged—never fabricated.</p>
            </div>
            <div style="display:flex; gap:6px; flex-wrap:wrap;">
              <button class="btn-arcade btn-arcade-emerald btn-sm-arcade" onclick="approveAllCleanDrafts()">✓ Approve All With Keys</button>
              <button class="btn-arcade btn-arcade-surface btn-sm-arcade" onclick="state.reviewDrafts=[]; state.importFiles=[]; renderImporterView();">Clear Queue</button>
            </div>
          </div>

          <div class="arena-subtabs" style="margin-bottom:14px;">
            <button class="arena-subtab-btn ${state.reviewFilter==='all'?'active':''}" onclick="state.reviewFilter='all'; renderImporterView();">All (${state.reviewDrafts.length})</button>
            <button class="arena-subtab-btn ${state.reviewFilter==='pending'?'active':''}" onclick="state.reviewFilter='pending'; renderImporterView();">Pending (${pendingCount})</button>
            <button class="arena-subtab-btn ${state.reviewFilter==='warnings'?'active':''}" onclick="state.reviewFilter='warnings'; renderImporterView();">⚠ Warnings</button>
            <button class="arena-subtab-btn ${state.reviewFilter==='approved'?'active':''}" onclick="state.reviewFilter='approved'; renderImporterView();">✓ Approved (${approvedCount})</button>
          </div>

          <div style="display:flex; flex-direction:column; gap:12px;">
            ${filteredDrafts.map(d => {
              const realIdx = state.reviewDrafts.indexOf(d);
              const fileRec = state.importFiles.find(f => f.fileId === d.sourceFileId);
              const canCrop = fileRec && fileRec.pagePreviews && fileRec.pagePreviews.length > 0;
              return `
                <div class="game-card" style="background:var(--bg-inset); padding:16px; border-color:${d.status==='approved'?'var(--emerald)':d.status==='rejected'?'var(--crimson)':'var(--border-color)'};">
                  <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:8px;">
                    <div style="display:flex; gap:6px; flex-wrap:wrap; align-items:center;">
                      <span class="game-pill pill-neutral">${E.escapeHtml(d.sourceFilename)} · p.${d.sourcePage || 1}</span>
                      <span class="game-pill pill-exam">Conf: ${Math.round((d.confidence || 0.8) * 100)}%</span>
                      ${(d.warnings || []).map(w => `<span class="game-pill pill-warn">⚠ ${E.escapeHtml(w)}</span>`).join('')}
                    </div>
                    <div style="display:flex; gap:6px; flex-wrap:wrap;">
                      ${canCrop ? `<button class="btn-arcade btn-arcade-surface btn-sm-arcade" onclick="openDiagramCropper(${realIdx})">📐 Crop Diagram</button>` : ''}
                      <button class="btn-arcade btn-sm-arcade ${d.status==='approved'?'btn-arcade-emerald':'btn-arcade-surface'}" onclick="setDraftStatus(${realIdx},'approved')">✓ Approve</button>
                      <button class="btn-arcade btn-arcade-surface btn-sm-arcade" onclick="editDraftModal(${realIdx})">✏️ Edit</button>
                      <button class="btn-arcade btn-sm-arcade ${d.status==='rejected'?'btn-arcade-crimson':'btn-arcade-surface'}" onclick="setDraftStatus(${realIdx},'rejected')">✕ Reject</button>
                    </div>
                  </div>
                  <div style="font-size:0.96rem; margin-bottom:8px;">${E.renderMathHtml(d.stemMd)}</div>
                  ${d.cropDataUrl ? `<img src="${d.cropDataUrl}" class="crop-thumb" style="margin-bottom:8px;" alt="Cropped figure">` : ''}
                  ${d.options?.length ? `<div style="font-size:0.86rem; color:var(--text-sub);">${d.options.map((o, k) => `<span style="margin-right:14px;"><strong>${String.fromCharCode(65+k)})</strong> ${E.renderMathHtml(o.textMd, true)}</span>`).join('')}</div>` : ''}
                  <div style="font-size:0.84rem; margin-top:6px; font-weight:700; color:${d.answerKey ? 'var(--emerald)' : 'var(--gold)'};">
                    Answer Key: ${E.escapeHtml(formatAnswerKeySummary(d))}
                  </div>
                </div>`;
            }).join('')}
          </div>

          <div class="game-card" style="margin-top:16px; background:var(--bg-elevated);">
            <h3 style="font-size:1.15rem; margin-bottom:10px;">💾 Organize &amp; Save Approved Questions (${approvedCount})</h3>
            <div style="display:flex; gap:10px; flex-wrap:wrap; margin-bottom:12px;">
              <label style="font-weight:700; display:flex; align-items:center; gap:6px;"><input type="radio" name="orgMode" value="combined" ${state.orgMode==='combined'?'checked':''} onchange="state.orgMode='combined'; renderImporterView();"> Option 1: Combined into One Bank</label>
              <label style="font-weight:700; display:flex; align-items:center; gap:6px;"><input type="radio" name="orgMode" value="separate" ${state.orgMode==='separate'?'checked':''} onchange="state.orgMode='separate'; renderImporterView();"> Option 2: Separate Bank per File</label>
            </div>
            ${state.orgMode === 'combined' ? `
              <div style="display:flex; gap:10px; flex-wrap:wrap; margin-bottom:12px;">
                <select id="impTargetBank" class="arcade-select" style="flex:1 1 220px;">
                  <option value="__new__">+ Create New Combined Bank</option>
                  ${banks.map(b => `<option value="${E.escapeAttr(b.id)}">${E.escapeHtml(b.title)}</option>`).join('')}
                </select>
                <input id="impNewBankTitle" class="arcade-input" style="flex:1 1 220px;" placeholder="New Bank Title (if creating new)">
              </div>` : ''}
            <button class="btn-arcade btn-arcade-indigo" ${approvedCount===0?'disabled':''} onclick="commitApprovedDraftsToBanks()">💾 Save ${approvedCount} Approved Questions to Cloud</button>
          </div>
        </div>` : ''}
    `;
  }

  async function handleImportFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    const ocrEnabled = document.getElementById('impOcrToggle')?.checked !== false;
    const defaultSubject = document.getElementById('impDefSubj')?.value.trim() || null;
    const defaultTopic = document.getElementById('impDefTopic')?.value.trim() || null;

    for (const file of files) {
      const fileId = FB.genId('file');
      const rec = { fileId, name: file.name, status: 'processing', progress: 10, stage: 'Reading bytes...', extractedCount: 0, error: null, pagePreviews: [] };
      state.importFiles.push(rec);
      renderImporterView();

      try {
        const res = await E.extractFileInBrowser(file, { fileId, ocrEnabled, defaultSubject, defaultTopic }, p => {
          rec.progress = p.progress;
          rec.stage = p.stage;
          renderImporterView();
        });
        rec.status = 'done';
        rec.progress = 100;
        rec.stage = `${res.pageCount} page(s) parsed`;
        rec.extractedCount = res.drafts.length;
        rec.pagePreviews = res.pagePreviews || [];
        state.reviewDrafts.push(...res.drafts);
      } catch (err) {
        rec.status = 'error';
        rec.progress = 100;
        rec.stage = 'Failed';
        rec.error = err?.message || 'Could not parse file.';
      }
      renderImporterView();
    }
  }

  function setDraftStatus(idx, status) {
    if (state.reviewDrafts[idx]) state.reviewDrafts[idx].status = status;
    renderImporterView();
  }

  function approveAllCleanDrafts() {
    state.reviewDrafts.forEach(d => {
      if (d.status === 'pending' && d.answerKey) d.status = 'approved';
    });
    renderImporterView();
    showToast('Approved all drafts with valid answer keys!');
  }

  function editDraftModal(idx) {
    const d = state.reviewDrafts[idx];
    if (!d) return;
    openCustomModal(`
      <h2 style="font-size:1.3rem; margin-bottom:12px;">✏️ Edit Extracted Draft</h2>
      <label class="field-label">Question Stem ($LaTeX$ supported)</label>
      <textarea id="draftStem" class="arcade-textarea" rows="3" style="margin-bottom:12px;">${E.escapeHtml(d.stemMd)}</textarea>
      <label class="field-label">Difficulty &amp; Topic</label>
      <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px; margin-bottom:12px;">
        <select id="draftDiff" class="arcade-select">
          <option value="easy" ${d.difficulty==='easy'?'selected':''}>Easy</option>
          <option value="medium" ${d.difficulty==='medium'?'selected':''}>Medium</option>
          <option value="hard" ${d.difficulty==='hard'?'selected':''}>Hard</option>
        </select>
        <input id="draftTopic" class="arcade-input" value="${E.escapeAttr(d.topic || '')}" placeholder="Topic">
      </div>
      ${d.options?.length ? `
        <label class="field-label">Options &amp; Correct Letter(s)</label>
        ${d.options.map((o, k) => `<input id="draftOpt_${k}" class="arcade-input" style="margin-bottom:6px;" value="${E.escapeAttr(o.textMd)}">`).join('')}
        <input id="draftAns" class="arcade-input" style="margin-top:4px; margin-bottom:12px;" value="${E.escapeAttr(formatAnswerKeySummary(d))}" placeholder="e.g. A or A, C">
      ` : `
        <label class="field-label">Answer Key</label>
        <input id="draftAns" class="arcade-input" style="margin-bottom:12px;" value="${E.escapeAttr(d.answerKey ? formatAnswerKeySummary(d) : '')}" placeholder="Enter correct answer">
      `}
      <label class="field-label">Explanation</label>
      <textarea id="draftExp" class="arcade-textarea" rows="2" style="margin-bottom:14px;">${E.escapeHtml(d.explanationMd || '')}</textarea>
      <button class="btn-arcade btn-arcade-emerald" style="width:100%;" onclick="saveDraftEdit(${idx})">Save &amp; Approve Draft</button>
    `);
  }

  function saveDraftEdit(idx) {
    const d = state.reviewDrafts[idx];
    if (!d) return;
    d.stemMd = document.getElementById('draftStem').value.trim() || d.stemMd;
    d.difficulty = document.getElementById('draftDiff').value;
    d.topic = document.getElementById('draftTopic').value.trim() || 'General';
    d.explanationMd = document.getElementById('draftExp').value.trim() || null;
    if (d.options?.length) {
      d.options.forEach((o, k) => {
        const el = document.getElementById(`draftOpt_${k}`);
        if (el) o.textMd = el.value.trim();
      });
    }
    const rawAns = document.getElementById('draftAns')?.value.trim() || '';
    if (rawAns) {
      if (d.options?.length) {
        const ids = rawAns.split(/[,&/\s]+/).map(x => x.trim().toLowerCase()).filter(id => d.options.some(o => o.id === id));
        if (ids.length === 1) { d.type = 'single_mcq'; d.answerKey = { type: 'single_mcq', correctOptionId: ids[0] }; }
        else if (ids.length > 1) { d.type = 'multi_mcq'; d.answerKey = { type: 'multi_mcq', correctOptionIds: ids, partialCreditMode: 'proportional_no_penalty' }; }
      } else if (d.type === 'true_false') {
        d.answerKey = { type: 'true_false', correctBoolean: !/^false|f$/i.test(rawAns) };
      } else {
        d.answerKey = { type: 'short_answer', acceptedAnswers: rawAns.split(/\s*\|\s*/) };
      }
      d.warnings = (d.warnings || []).filter(w => w !== 'missing_answer_key');
    }
    d.status = 'approved';
    forceCloseModal();
    renderImporterView();
  }

  // Split-Screen Interactive Diagram Cropper
  function openDiagramCropper(draftIdx) {
    const draft = state.reviewDrafts[draftIdx];
    const fRec = state.importFiles.find(f => f.fileId === draft?.sourceFileId);
    if (!draft || !fRec?.pagePreviews?.length) return showToast('No visual page preview available for cropping.');
    const initialPageIdx = Math.max(0, fRec.pagePreviews.findIndex(p => p.page === draft.sourcePage));
    state.cropper = { draftIndex: draftIdx, fileId: fRec.fileId, pageIndex: initialPageIdx >= 0 ? initialPageIdx : 0, pagePreviews: fRec.pagePreviews, rect: null, dragging: false, startX: 0, startY: 0 };
    document.getElementById('splitScreenOverlay').classList.add('active');
    renderCropperPage();
  }

  function closeSplitCropper() {
    document.getElementById('splitScreenOverlay').classList.remove('active');
  }

  function stepCropperPage(delta) {
    const c = state.cropper;
    c.pageIndex = Math.max(0, Math.min(c.pagePreviews.length - 1, c.pageIndex + delta));
    c.rect = null;
    renderCropperPage();
  }

  function renderCropperPage() {
    const c = state.cropper;
    const prev = c.pagePreviews[c.pageIndex];
    if (!prev) return;
    document.getElementById('cropperPageLabel').textContent = `Page ${prev.page} / ${c.pagePreviews.length}`;
    const draft = state.reviewDrafts[c.draftIndex];
    document.getElementById('cropperPreviewInfo').innerHTML = `<strong>Target Question:</strong> ${E.renderMathHtml(draft?.stemMd || '', true)}`;

    const stage = document.getElementById('cropperStage');
    stage.innerHTML = `<canvas id="cropCanvas" class="cropper-canvas"></canvas><div id="cropBoxEl" class="cropper-box" style="display:none;"></div>`;
    const canvas = document.getElementById('cropCanvas');
    const img = new Image();
    img.onload = () => {
      canvas.width = img.width;
      canvas.height = img.height;
      canvas.getContext('2d').drawImage(img, 0, 0);
    };
    img.src = prev.dataUrl;

    const getRelPos = ev => {
      const b = canvas.getBoundingClientRect();
      return { x: Math.max(0, Math.min(b.width, ev.clientX - b.left)), y: Math.max(0, Math.min(b.height, ev.clientY - b.top)), scaleX: canvas.width / b.width, scaleY: canvas.height / b.height };
    };
    canvas.onpointerdown = ev => {
      canvas.setPointerCapture(ev.pointerId);
      const p = getRelPos(ev);
      c.dragging = true; c.startX = p.x; c.startY = p.y;
      c.rect = { x: p.x, y: p.y, w: 0, h: 0, scaleX: p.scaleX, scaleY: p.scaleY };
    };
    canvas.onpointermove = ev => {
      if (!c.dragging) return;
      const p = getRelPos(ev);
      const rx = Math.min(c.startX, p.x), ry = Math.min(c.startY, p.y);
      const rw = Math.abs(p.x - c.startX), rh = Math.abs(p.y - c.startY);
      c.rect = { x: rx, y: ry, w: rw, h: rh, scaleX: p.scaleX, scaleY: p.scaleY };
      const box = document.getElementById('cropBoxEl');
      box.style.display = 'block';
      box.style.left = `${rx}px`; box.style.top = `${ry}px`; box.style.width = `${rw}px`; box.style.height = `${rh}px`;
    };
    canvas.onpointerup = () => { c.dragging = false; };
  }

  function applySelectedCrop() {
    const c = state.cropper;
    const canvas = document.getElementById('cropCanvas');
    if (!canvas || !c.rect || c.rect.w < 12 || c.rect.h < 12) return showToast('Drag a rectangle over a diagram first.');
    const sx = Math.round(c.rect.x * c.rect.scaleX);
    const sy = Math.round(c.rect.y * c.rect.scaleY);
    const sw = Math.round(c.rect.w * c.rect.scaleX);
    const sh = Math.round(c.rect.h * c.rect.scaleY);
    const out = document.createElement('canvas');
    const maxW = 520;
    const scale = Math.min(1, maxW / sw);
    out.width = Math.max(1, Math.round(sw * scale));
    out.height = Math.max(1, Math.round(sh * scale));
    out.getContext('2d').drawImage(canvas, sx, sy, sw, sh, 0, 0, out.width, out.height);
    const dataUrl = out.toDataURL('image/jpeg', 0.8);
    state.reviewDrafts[c.draftIndex].cropDataUrl = dataUrl;
    closeSplitCropper();
    renderImporterView();
    showToast('Diagram cropped & attached!');
  }

  async function commitApprovedDraftsToBanks() {
    const approved = state.reviewDrafts.filter(d => d.status === 'approved');
    if (!approved.length) return;
    const uid = state.user && !state.user.isAnonymous ? state.user.uid : 'local_creator';

    if (state.orgMode === 'combined') {
      const selId = document.getElementById('impTargetBank')?.value || '__new__';
      let targetBank = state.workspace.banks.find(b => b.id === selId);
      if (!targetBank) {
        const title = document.getElementById('impNewBankTitle')?.value.trim() || `Imported Bank (${new Date().toLocaleDateString()})`;
        targetBank = await FB.saveBankAndQuestions({ bank: { title, subject: approved[0].subject || 'General', questionCount: approved.length }, questions: approved, uid, ownerName: state.profile.displayName });
        state.workspace.banks.unshift(targetBank);
        state.workspace.questionsByBank[targetBank.id] = approved;
      } else {
        const existing = state.workspace.questionsByBank[targetBank.id] || await FB.loadBankQuestions(targetBank.id, uid);
        const merged = [...approved, ...existing];
        targetBank.questionCount = merged.length;
        await FB.saveBankAndQuestions({ bank: targetBank, questions: approved, uid, ownerName: state.profile.displayName });
        state.workspace.questionsByBank[targetBank.id] = merged;
      }
      state.selectedBankId = targetBank.id;
    } else {
      // Option 2: Separate bank per source filename
      const byFile = new Map();
      approved.forEach(d => {
        const fname = d.sourceFilename || 'Imported File';
        if (!byFile.has(fname)) byFile.set(fname, []);
        byFile.get(fname).push(d);
      });
      for (const [fname, qs] of byFile.entries()) {
        const cleanTitle = fname.replace(/\.[^.]+$/, '');
        const newB = await FB.saveBankAndQuestions({ bank: { title: cleanTitle, subject: qs[0]?.subject || 'General', questionCount: qs.length }, questions: qs, uid, ownerName: state.profile.displayName });
        state.workspace.banks.unshift(newB);
        state.workspace.questionsByBank[newB.id] = qs;
        state.selectedBankId = newB.id;
      }
    }

    await FB.logImportBatch({
      title: `Import ${new Date().toLocaleDateString()}`,
      mode: state.importMode,
      organizationMode: state.orgMode,
      files: state.importFiles.map(f => ({ filename: f.name, status: f.status, extractedCount: f.extractedCount, approvedCount: approved.filter(d => d.sourceFileId === f.fileId).length }))
    }, uid);

    state.reviewDrafts = state.reviewDrafts.filter(d => d.status !== 'approved');
    if (!state.reviewDrafts.length) state.importFiles = [];
    navigateTo('banks', 'repo');
    showToast(`Saved ${approved.length} reviewed questions to Cloud Firestore!`);
  }

  // ========================================================================
  // 7. Optional AI Studio View (`ai`)
  // ========================================================================
  function renderAiStudioView() {
    const wrap = document.getElementById('banksSubContainer');
    if (!wrap) return;
    const cfg = AI.loadAiConfig();
    const cors = AI.getOllamaCorsInstructions();

    wrap.innerHTML = `
      <div class="game-card">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:12px;">
          <div>
            <h2 style="font-size:1.35rem;">✨ Optional AI Studio</h2>
            <p style="font-size:0.86rem; color:var(--text-sub);">QuizPilot runs 100% manually without AI. Connect your own API key (stays strictly in your browser) or local Ollama.</p>
          </div>
          <span class="game-pill ${cfg.provider==='none'?'pill-neutral':'pill-practice'}">${cfg.provider==='none'?'Manual Mode Active':`Connected: ${E.escapeHtml(cfg.provider.toUpperCase())}`}</span>
        </div>

        <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(200px, 1fr)); gap:10px; margin-bottom:12px;">
          <div>
            <label class="field-label">AI Provider</label>
            <select id="aiProvSelect" class="arcade-select" onchange="onAiProvChange()">
              <option value="none" ${cfg.provider==='none'?'selected':''}>Disabled (Manual Mode)</option>
              <option value="gemini" ${cfg.provider==='gemini'?'selected':''}>Google Gemini (BYOK)</option>
              <option value="openai" ${cfg.provider==='openai'?'selected':''}>OpenAI (BYOK)</option>
              <option value="groq" ${cfg.provider==='groq'?'selected':''}>Groq Free Tier (BYOK)</option>
              <option value="openrouter" ${cfg.provider==='openrouter'?'selected':''}>OpenRouter (BYOK)</option>
              <option value="ollama" ${cfg.provider==='ollama'?'selected':''}>Local Ollama (Offline / Zero Cost)</option>
            </select>
          </div>
          <div>
            <label class="field-label">Model (Optional)</label>
            <input id="aiModelInput" class="arcade-input" value="${E.escapeAttr(cfg.model)}" placeholder="e.g. gemini-2.5-flash / llama3.2">
          </div>
          <div id="aiKeyCol">
            <label class="field-label">${cfg.provider==='ollama' ? 'Ollama Base URL' : 'BYOK API Key'}</label>
            <input id="aiCredInput" type="${cfg.provider==='ollama'?'text':'password'}" class="arcade-input" value="${E.escapeAttr(cfg.provider==='ollama' ? cfg.ollamaUrl : cfg.apiKey)}" placeholder="${cfg.provider==='ollama' ? 'http://localhost:11434' : 'Paste API key (browser only)'}">
          </div>
        </div>

        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
          <label style="font-size:0.84rem; display:inline-flex; align-items:center; gap:6px;"><input type="checkbox" id="aiRememberChk" ${cfg.rememberKey?'checked':''}> Remember key in localStorage (otherwise session-only)</label>
          <div style="display:flex; gap:8px; flex-wrap:wrap;">
            <button id="aiTestOllamaBtn" class="btn-arcade btn-arcade-surface btn-sm-arcade" style="display:${cfg.provider==='ollama'?'inline-flex':'none'};" onclick="handleTestOllama()">🔌 Test Ollama</button>
            <button class="btn-arcade btn-arcade-indigo btn-sm-arcade" onclick="handleSaveAiConfig()">💾 Save Provider</button>
            ${cfg.provider!=='none'?`<button class="btn-arcade btn-arcade-crimson btn-sm-arcade" onclick="AI.disconnectAiProvider(); renderAiStudioView(); showToast('AI disconnected.');">Disconnect</button>`:''}
          </div>
        </div>

        ${cfg.provider === 'ollama' ? `
          <div style="margin-top:12px; padding:12px; border-radius:12px; background:var(--bg-inset); font-size:0.82rem; color:var(--text-sub);">
            <strong>Browser Ollama CORS Setup:</strong> Run <code>${E.escapeHtml(cors.windows)}</code> (PowerShell) or <code>${E.escapeHtml(cors.linux)}</code> so Ollama allows requests from <code>${E.escapeHtml(cors.origin)}</code>.
          </div>` : ''}
      </div>

      <div class="cards-grid-2">
        <div class="game-card">
          <h3 style="font-size:1.18rem; margin-bottom:10px;">🪄 Generate Questions to Review Queue</h3>
          <label class="field-label">Topic</label>
          <input id="aiGenTopic" class="arcade-input" style="margin-bottom:10px;" value="${E.escapeAttr(state.aiTopic)}" placeholder="e.g. Newton's Laws of Motion">
          <div style="display:grid; grid-template-columns:1fr 1fr 1fr; gap:8px; margin-bottom:10px;">
            <input id="aiGenSubj" class="arcade-input" value="${E.escapeAttr(state.aiSubject)}" placeholder="Subject">
            <select id="aiGenDiff" class="arcade-select"><option value="easy">Easy</option><option value="medium" selected>Medium</option><option value="hard">Hard</option></select>
            <input id="aiGenCount" type="number" min="1" max="20" class="arcade-input" value="${state.aiDraftsCount}">
          </div>
          <label class="field-label">Optional Source Excerpt</label>
          <textarea id="aiGenSource" class="arcade-textarea" rows="3" placeholder="Paste lecture notes or textbook paragraph...">${E.escapeHtml(state.aiSourceText)}</textarea>
          <button class="btn-arcade btn-arcade-gold" style="width:100%; margin-top:12px;" onclick="handleGenerateQuestionsAI()">✨ Generate Drafts</button>
        </div>

        <div class="game-card">
          <h3 style="font-size:1.18rem; margin-bottom:10px;">🔬 Audit Bank &amp; Explanations</h3>
          <p style="font-size:0.86rem; color:var(--text-sub); margin-bottom:12px;">Inspect up to 12 questions in your active bank for ambiguities, difficulty suggestions, and missing explanations.</p>
          <button class="btn-arcade btn-arcade-emerald" onclick="handleAuditActiveBankAI()">🔍 Audit Active Bank</button>
          ${state.aiAuditResults ? `
            <div style="margin-top:12px; display:flex; flex-direction:column; gap:8px; max-height:260px; overflow-y:auto;">
              ${state.aiAuditResults.map(r => `
                <div style="padding:10px; border-radius:10px; background:var(--bg-inset); font-size:0.84rem;">
                  <span class="game-pill ${r.ambiguous?'pill-warn':'pill-practice'}">${r.ambiguous ? '⚠ Ambiguity Flag' : '✓ Clear'} · ${E.escapeHtml(r.suggestedDifficulty || 'medium')}</span>
                  <div style="margin-top:4px;">${E.escapeHtml(r.ambiguityNote || r.explanationMd || '')}</div>
                </div>`).join('')}
            </div>` : ''}
        </div>
      </div>
    `;
  }

  function onAiProvChange() {
    const prov = document.getElementById('aiProvSelect')?.value || 'none';
    const isOllama = prov === 'ollama';
    const cred = document.getElementById('aiCredInput');
    const btn = document.getElementById('aiTestOllamaBtn');
    if (cred) {
      cred.type = isOllama ? 'text' : 'password';
      cred.placeholder = isOllama ? 'http://localhost:11434' : 'Paste API key (stays in browser)';
    }
    if (btn) btn.style.display = isOllama ? 'inline-flex' : 'none';
  }

  function handleSaveAiConfig() {
    const prov = document.getElementById('aiProvSelect').value;
    const model = document.getElementById('aiModelInput').value.trim();
    const cred = document.getElementById('aiCredInput').value.trim();
    const rememberKey = document.getElementById('aiRememberChk').checked;
    AI.saveAiConfig({
      provider: prov,
      model,
      apiKey: prov === 'ollama' ? '' : cred,
      ollamaUrl: prov === 'ollama' ? cred : 'http://localhost:11434',
      rememberKey
    });
    renderAiStudioView();
    showToast(prov === 'none' ? 'AI disabled (Manual mode).' : `Saved ${prov.toUpperCase()} configuration locally.`);
  }

  async function handleTestOllama() {
    const url = document.getElementById('aiCredInput')?.value.trim() || 'http://localhost:11434';
    const res = await AI.testOllamaConnection(url);
    if (res.ok) showAppPrompt({ title: 'Ollama Connected!', message: `Models available: ${res.models.join(', ') || 'None pulled yet'}` });
    else showAppPrompt({ title: 'Ollama Connection Failed', message: res.error });
  }

  async function ensureExternalAiConsentIfNeeded() {
    const cfg = AI.loadAiConfig();
    if (cfg.provider === 'none') {
      await showAppPrompt({ title: 'Connect AI First', message: 'Select a Cloud BYOK key or Local Ollama above to use AI assistance.' });
      return false;
    }
    if (cfg.provider === 'ollama' || AI.hasExternalConsent()) return true;
    const ok = await showAppPrompt({
      kind: 'confirm',
      title: 'External AI Processing Disclosure',
      message: `Your prompt/source text will be sent directly from your browser to ${cfg.provider.toUpperCase()} using your own API key. Continue?`,
      confirmText: 'Consent & Proceed'
    });
    if (ok) AI.grantExternalConsent();
    return ok;
  }

  async function handleGenerateQuestionsAI() {
    if (!(await ensureExternalAiConsentIfNeeded())) return;
    const topic = document.getElementById('aiGenTopic').value.trim();
    const subject = document.getElementById('aiGenSubj').value.trim() || 'General';
    const difficulty = document.getElementById('aiGenDiff').value;
    const count = Number(document.getElementById('aiGenCount').value) || 5;
    const sourceText = document.getElementById('aiGenSource').value.trim();
    state.aiTopic = topic; state.aiSubject = subject; state.aiDraftsCount = count; state.aiSourceText = sourceText;
    if (!topic && !sourceText) return showAppPrompt({ title: 'Input Needed', message: 'Provide a topic or source excerpt.' });

    try {
      showToast('Generating AI question drafts...');
      const drafts = await AI.generateQuestionsWithAI({ topic, subject, difficulty, count, sourceText });
      state.reviewDrafts.unshift(...drafts);
      navigateTo('banks', 'import');
      showToast(`Generated ${drafts.length} drafts! Review and approve them below.`);
    } catch (err) {
      showAppPrompt({ title: 'AI Generation Error', message: err?.message || 'Failed to generate.' });
    }
  }

  async function handleAuditActiveBankAI() {
    if (!(await ensureExternalAiConsentIfNeeded())) return;
    const list = state.workspace.questionsByBank[state.selectedBankId] || [];
    if (!list.length) return showToast('Select a question bank with questions first.');
    try {
      showToast('Auditing questions with AI...');
      state.aiAuditResults = await AI.suggestExplanationsAndAuditsWithAI(list);
      renderAiStudioView();
    } catch (err) {
      showAppPrompt({ title: 'Audit Error', message: err?.message || 'Could not audit bank.' });
    }
  }

  // ========================================================================
  // 8. Seed Starter Data + Profile / Settings View
  // ========================================================================
  async function seedStarterIntoFirestore() {
    if (!state.user || state.user.isAnonymous) return openModal('authModal');
    const demo = FB.readLocalCache();
    showToast('Seeding starter STEM banks & quizzes to Cloud Firestore...');
    for (const b of demo.banks.slice(0, 2)) {
      const origQs = demo.questionsByBank[b.id] || [];
      const newBank = await FB.saveBankAndQuestions({
        bank: { title: b.title, subject: b.subject, description: b.description, questionCount: origQs.length },
        questions: origQs.map(q => ({ ...q, id: FB.genId('q') })),
        uid: state.user.uid,
        ownerName: state.profile.displayName
      });
      state.workspace.banks.push(newBank);
      state.workspace.questionsByBank[newBank.id] = await FB.loadBankQuestions(newBank.id, state.user.uid);
    }
    renderCurrentView();
    showToast('Starter STEM banks added to your Firestore account!');
  }

  function renderSettingsSection() {
    const hub = document.getElementById('settingsHub');
    const sub = document.getElementById('settingsSubView');
    if (!hub) return;
    if (sub && sub.style.display === 'block') return;
    const p = state.profile || {};
    const xp = p.xp || 0;
    const level = Math.floor(xp / 500) + 1;
    const levelPct = Math.round(((xp % 500) / 500) * 100);
    const name = p.nickname || state.user?.displayName || 'Player';
    const isGuest = !state.user || state.user.isAnonymous;
    const earnedBadges = computeEarnedBadges();

    hub.innerHTML = `
      <div class="settings-hub-grid">
        <div style="display:flex; flex-direction:column; gap:14px;">
          <div class="player-id-card">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:14px;">
              <span class="game-pill pill-warn">⚡ LEVEL ${level}</span>
              <span style="font-size:0.75rem; font-weight:800; opacity:0.8;">#${(p.uid || 'LOCAL').slice(0, 8).toUpperCase()}</span>
            </div>
            <div style="display:flex; align-items:center; gap:14px; margin-bottom:16px;">
              <input type="file" id="profileAvatarFile" accept="image/*" style="display:none;" onchange="handleProfileAvatarUpload(this.files[0]); this.value='';">
              ${p.profilePic ? `<img src="${E.escapeAttr(p.profilePic)}" class="player-avatar-circle" onclick="document.getElementById('profileAvatarFile').click()" alt="Avatar">` : `<div class="player-avatar-circle" onclick="document.getElementById('profileAvatarFile').click()">${E.escapeHtml(name.charAt(0).toUpperCase())}</div>`}
              <div>
                <h2 style="font-size:1.3rem;">${E.escapeHtml(name)}</h2>
                <p style="font-size:0.84rem; opacity:0.82;">${E.escapeHtml(p.institution || (isGuest ? 'Guest Player · Tap Sign In to Sync' : state.user?.email || 'Creator Studio'))}</p>
              </div>
            </div>
            <div style="font-size:0.78rem; font-weight:800; display:flex; justify-content:space-between; margin-bottom:5px;">
              <span>XP Progress (${xp} XP)</span><span>${xp % 500} / 500 to Lv.${level + 1}</span>
            </div>
            <div class="progress-track"><div class="progress-fill" style="width:${levelPct}%;"></div></div>
            <div style="display:flex; gap:8px; margin-top:14px;">
              <button class="btn-arcade btn-arcade-surface btn-sm-arcade" style="flex:1;" onclick="openEditProfileModal()">✏️ Edit Card</button>
              <button class="btn-arcade btn-arcade-gold btn-sm-arcade" style="flex:1;" onclick="openModal('authModal')">${isGuest ? '🔑 Sign In' : '👤 Account'}</button>
            </div>
          </div>

          <div class="game-card">
            <h3 style="font-size:1.05rem; margin-bottom:10px;">🏆 Unlocked Badges</h3>
            <div style="display:flex; flex-wrap:wrap; gap:8px;">
              ${earnedBadges.map(b => `<span class="game-pill ${b.earned ? 'pill-practice' : 'pill-neutral'}" style="${b.earned ? '' : 'opacity:0.45;'}">${b.icon} ${b.title}</span>`).join('')}
            </div>
          </div>
        </div>

        <div style="display:flex; flex-direction:column; gap:10px;">
          <button class="setting-row-btn" onclick="openModal('authModal')">
            <div><strong>🔑 Account &amp; Cloud Sync</strong><br><small style="color:var(--text-sub);">${isGuest ? 'Sign in with Google or Email to sync banks across devices' : 'Manage Firebase Auth session &amp; sign out'}</small></div>
            <span>›</span>
          </button>
          <button class="setting-row-btn" onclick="navigateTo('banks','ai')">
            <div><strong>✨ AI Studio &amp; BYOK Keys</strong><br><small style="color:var(--text-sub);">Configure Gemini, OpenAI, Groq, OpenRouter, or local Ollama</small></div>
            <span>›</span>
          </button>
          <button class="setting-row-btn" onclick="toggleDarkMode()">
            <div><strong>🎨 Arena Theme</strong><br><small style="color:var(--text-sub);">Switch between Midnight Arena (Dark) and Daylight Arena (Light)</small></div>
            <span>›</span>
          </button>
          <button class="setting-row-btn" onclick="toggleSoundFx()">
            <div><strong>🔊 Arcade Sound Effects</strong><br><small style="color:var(--text-sub);">Synthesized Web Audio clicks, chimes &amp; podium fanfare (${AI.isSoundEnabled() ? 'ON' : 'MUTED'})</small></div>
            <span>›</span>
          </button>
          <button class="setting-row-btn" onclick="toggleReadableMode()">
            <div><strong>🔤 Comfort Reading Mode (Lexend)</strong><br><small style="color:var(--text-sub);">Wider letter spacing font option for reading comfort</small></div>
            <span>›</span>
          </button>
          <button class="setting-row-btn" onclick="openModerationPanel()">
            <div><strong>🛡️ Moderation &amp; Abuse Reports</strong><br><small style="color:var(--text-sub);">Submit reports or manage queue (Admin role)</small></div>
            <span>›</span>
          </button>
          <button class="setting-row-btn" onclick="openModal('userManual')">
            <div><strong>📘 Player &amp; Host Guide</strong><br><small style="color:var(--text-sub);">Import, live hosting, proctoring telemetry &amp; exports overview</small></div>
            <span>›</span>
          </button>
        </div>
      </div>`;
  }

  function computeEarnedBadges() {
    const atts = state.workspace.attempts || [];
    const banks = state.workspace.banks || [];
    const quizzes = state.workspace.quizzes || [];
    return [
      { icon: '🎯', title: 'First Attempt', earned: atts.length >= 1 },
      { icon: '💯', title: 'Perfect Score', earned: atts.some(a => a.accuracyPct === 100) },
      { icon: '🔥', title: '5+ Streak', earned: (state.profile.streak || 0) >= 5 },
      { icon: '🏦', title: 'Bank Architect', earned: banks.some(b => !String(b.id).startsWith('demo_')) },
      { icon: '📡', title: 'Quiz Creator', earned: quizzes.some(q => !String(q.id).startsWith('demo_')) }
    ];
  }

  function handleProfileAvatarUpload(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = async () => {
        const c = document.createElement('canvas');
        c.width = 160; c.height = 160;
        const size = Math.min(img.width, img.height);
        c.getContext('2d').drawImage(img, (img.width - size) / 2, (img.height - size) / 2, size, size, 0, 0, 160, 160);
        const url = c.toDataURL('image/jpeg', 0.8);
        state.profile.profilePic = url;
        if (state.user) await FB.updateUserProfile(state.user.uid, { profilePic: url });
        renderSettingsSection();
        showToast('Avatar updated!');
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  }

  function openEditProfileModal() {
    openCustomModal(`
      <h2 style="font-size:1.3rem; margin-bottom:12px;">✏️ Edit Player ID Card</h2>
      <label class="field-label">Display Name / Nickname</label>
      <input id="profNick" class="arcade-input" style="margin-bottom:12px;" value="${E.escapeAttr(state.profile.nickname || state.profile.displayName || '')}">
      <label class="field-label">School / Institution / Team</label>
      <input id="profInst" class="arcade-input" style="margin-bottom:16px;" value="${E.escapeAttr(state.profile.institution || '')}" placeholder="e.g. NMIT Physics Dept">
      <button class="btn-arcade btn-arcade-indigo" style="width:100%;" onclick="saveProfileCardEdits()">Save Card</button>
    `);
  }

  async function saveProfileCardEdits() {
    const nickname = document.getElementById('profNick').value.trim();
    const institution = document.getElementById('profInst').value.trim();
    state.profile.nickname = nickname;
    state.profile.institution = institution;
    if (state.user) await FB.updateUserProfile(state.user.uid, { nickname, institution });
    forceCloseModal();
    updateHud();
    renderSettingsSection();
    showToast('Player card updated!');
  }

  async function openModerationPanel() {
    const hub = document.getElementById('settingsHub');
    const sub = document.getElementById('settingsSubView');
    const panel = document.getElementById('settingsPanel');
    hub.style.display = 'none'; sub.style.display = 'block';
    const isAdmin = state.profile.role === 'admin';
    let reports = [];
    if (isAdmin) reports = await FB.loadAdminReports().catch(() => []);
    panel.innerHTML = `
      <div class="game-card">
        <h3 style="font-size:1.25rem; margin-bottom:8px;">🛡️ Moderation &amp; Safety</h3>
        <p style="font-size:0.88rem; color:var(--text-sub); margin-bottom:14px;">Anyone can report abusive content or broken questions. Platform administrators can review reports below.</p>
        <button class="btn-arcade btn-arcade-crimson btn-sm-arcade" onclick="openModal('reportAbuse')">+ File New Abuse Report</button>
        ${isAdmin ? `
          <div style="margin-top:16px; display:flex; flex-direction:column; gap:10px;">
            ${reports.map(r => `
              <div style="padding:12px; border-radius:12px; background:var(--bg-inset); display:flex; justify-content:space-between; align-items:center; gap:10px;">
                <div><strong>${E.escapeHtml(r.targetId)}</strong><br><small style="color:var(--text-sub);">${E.escapeHtml(r.reason)}</small></div>
                ${r.status === 'open' ? `<button class="btn-arcade btn-arcade-emerald btn-sm-arcade" onclick="resolveReport('${E.escapeAttr(r.id)}')">Mark Resolved</button>` : `<span class="game-pill pill-practice">Resolved</span>`}
              </div>`).join('') || '<p style="margin-top:12px; color:var(--text-sub);">No reports in queue.</p>'}
          </div>` : `<p style="margin-top:14px; font-size:0.84rem; color:var(--text-muted);">Admin moderation inbox is restricted to administrator accounts.</p>`}
      </div>`;
  }

  async function resolveReport(id) {
    await FB.resolveAdminReport(id, 'resolved');
    openModerationPanel();
  }

  function showSettingsHub() {
    document.getElementById('settingsSubView').style.display = 'none';
    document.getElementById('settingsHub').style.display = 'block';
    renderSettingsSection();
  }

  function renderCurrentView() {
    if (state.activeTab === 'studio') renderStudioSection();
    else if (state.activeTab === 'banks') renderBanksSection();
    else if (state.activeTab === 'quizzes' && typeof root.renderQuizzesSection === 'function') root.renderQuizzesSection();
    else if (state.activeTab === 'settings') renderSettingsSection();
  }

  async function bootstrapAuthAndApp() {
    applyStoredPreferences();

    if (FB.auth) {
      FB.auth.onAuthStateChanged(async user => {
        state.user = user;
        if (user) {
          state.profile = await FB.loadOrCreateUserProfile(user);
          if (!user.isAnonymous) {
            try {
              const cloud = await FB.loadCreatorWorkspace(user.uid);
              // Merge starter demo quizzes alongside cloud workspace for instant preview
              const starter = FB.readLocalCache();
              state.workspace = {
                banks: cloud.banks,
                questionsByBank: cloud.questionsByBank || {},
                quizzes: [...cloud.quizzes, ...starter.quizzes.filter(sq => String(sq.id).startsWith('demo_'))],
                imports: cloud.imports,
                attempts: cloud.attempts
              };
            } catch (err) {
              console.warn('Firestore load warning:', err);
              state.workspace = FB.readLocalCache();
            }
          } else {
            state.workspace = FB.readLocalCache();
          }
        } else {
          state.profile = { uid: 'guest', displayName: 'Player', role: 'participant', xp: 0, streak: 0, badges: [] };
          state.workspace = FB.readLocalCache();
        }
        updateHud();
        renderCurrentView();
      });
    } else {
      updateHud();
      renderCurrentView();
    }

    // Support direct ?join=QP-4821 invite URLs
    const params = new URLSearchParams(window.location.search);
    const joinParam = params.get('join');
    if (joinParam) {
      setTimeout(() => openQuickJoinModal(joinParam.toUpperCase()), 250);
    }

    // Register Service Worker for offline PWA shell
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }

  // Expose public handlers cleanly for inline HTML events & arena-runner.js
  Object.assign(root, {
    state,
    S: state,
    AI,
    showToast,
    showAppPrompt,
    toggleMenu,
    switchTab,
    navigateTo,
    toggleDarkMode,
    toggleReadableMode,
    toggleSoundFx,
    updateHud,
    closeModal,
    forceCloseModal,
    openModal,
    openCustomModal,
    switchAuthMode,
    loginWithGoogle,
    loginWithEmail,
    registerWithEmail,
    logoutUser,
    handleSubmitAbuseReport,
    openQuickJoinModal,
    renderCurrentView,
    renderStudioSection,
    renderQuizCardHtml,
    renderBanksSection,
    selectBank,
    renderBanksRepo,
    openCreateBankModal,
    saveNewBank,
    openRenameBankModal,
    commitRenameBank,
    confirmDeleteBank,
    openQuestionEditorModal,
    toggleQeFields,
    saveEditedQuestion,
    deleteSingleQuestion,
    toggleQuestionSelect,
    bulkDeleteSelectedQuestions,
    runDuplicateScannerModal,
    exportBankCsv,
    exportBankJson,
    downloadBlob,
    renderImporterView,
    handleImportFiles,
    setDraftStatus,
    approveAllCleanDrafts,
    editDraftModal,
    saveDraftEdit,
    openDiagramCropper,
    closeSplitCropper,
    stepCropperPage,
    applySelectedCrop,
    commitApprovedDraftsToBanks,
    renderAiStudioView,
    onAiProvChange,
    handleSaveAiConfig,
    handleTestOllama,
    handleGenerateQuestionsAI,
    handleAuditActiveBankAI,
    seedStarterIntoFirestore,
    renderSettingsSection,
    handleProfileAvatarUpload,
    openEditProfileModal,
    saveProfileCardEdits,
    openModerationPanel,
    resolveReport,
    showSettingsHub,
    bootstrapAuthAndApp,
    formatAnswerKeySummary,
    CRASH_RECOVERY_KEY
  });
})(typeof globalThis !== 'undefined' ? globalThis : this);
