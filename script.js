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
  const Sfx = root.QuizPilotSound;
  const Av = root.QuizPilotAvatar;

  const READABLE_KEY = 'quizpilot_readable_v2';
  const THEME_KEY = 'quizpilot_theme_v3';
  const CRASH_RECOVERY_KEY = 'quizpilot_active_attempt_v2';
  const PAUSED_LIVE_KEY = 'quizpilot_paused_live_v1';

  const initialAvatar = Av ? Av.loadLocalAvatarConfig() : null;

  const state = {
    user: null,
    profile: { uid: 'guest', displayName: '', role: 'participant', xp: 0, streak: 0, badges: [], avatarConfig: initialAvatar },
    appRoleMode: 'player', // 'player' | 'creator'
    entryGateStep: 'choose', // 'choose' | 'enter_choice' | 'done'
    pendingEntryIntent: null, // 'create' | 'enter' | null
    authMode: 'signin', // 'signin' | 'register'
    activeTab: 'studio', // 'studio' | 'locker' | 'leaderboard' | 'banks' | 'quizzes' | 'settings'
    lockerTab: 'outfit',
    lockerDraft: initialAvatar ? { ...initialAvatar } : null,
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
    aiUploadedFiles: [],
    aiStudioTab: 'generate', // 'generate' | 'fetch' | 'audit' | 'provider'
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
          <div class="app-prompt-icon" aria-hidden="true">${danger ? '!' : kind === 'confirm' ? '?' : 'i'}</div>
          <h2 style="font-size:1.25rem; margin-bottom:8px;">${E.escapeHtml(title)}</h2>
          <p style="font-size:0.9rem; color:var(--text-sub); line-height:1.55; margin-bottom:20px;">${E.escapeHtml(message)}</p>
          <div style="display:flex; justify-content:flex-end; gap:10px;">
            ${kind === 'confirm' ? `<button type="button" class="btn-tier-2 btn-tier-sm" id="qpPromptCancel">${E.escapeHtml(cancelText)}</button>` : ''}
            <button type="button" class="btn-tier-1 btn-tier-sm" id="qpPromptOk">${E.escapeHtml(confirmText)}</button>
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
    const readable = localStorage.getItem(READABLE_KEY) === 'true';
    document.body.classList.toggle('readable-font', readable);
    const savedTheme = localStorage.getItem('qp_theme');
    const prefersDarkMq = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
    const theme = savedTheme ? (savedTheme === 'dark' ? 'dark' : 'light') : (prefersDarkMq?.matches ? 'dark' : 'light');
    document.documentElement.setAttribute('data-theme', theme);
    document.body.classList.toggle('dark-theme', theme === 'dark');
    if (prefersDarkMq?.addEventListener && !prefersDarkMq._qpBound) {
      prefersDarkMq._qpBound = true;
      prefersDarkMq.addEventListener('change', ev => {
        if (!localStorage.getItem('qp_theme')) {
          const next = ev.matches ? 'dark' : 'light';
          document.documentElement.setAttribute('data-theme', next);
          document.body.classList.toggle('dark-theme', next === 'dark');
          updateHud();
        }
      });
    }
    updateHud();
  }

  function toggleStudioTheme() {
    const cur = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
    const next = cur === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    document.body.classList.toggle('dark-theme', next === 'dark');
    try { localStorage.setItem('qp_theme', next); } catch {}
    if (Sfx) Sfx.click();
    updateHud();
    showToast(next === 'dark' ? 'Cozy Game Night theme active.' : 'Sunny Playground theme active.');
  }

  function triggerAvatarJoyReaction(el, customText) {
    if (!el) return;
    if (Sfx) Sfx.emote();
    el.classList.remove('is-jumping');
    void el.offsetWidth;
    el.classList.add('is-jumping');
    setTimeout(() => el.classList.remove('is-jumping'), 680);

    const lines = ["Let's play!", 'Ready!', '👋', "Let's win!", 'Trivia time!'];
    const msg = customText || lines[Math.floor(Math.random() * lines.length)];
    const host = el.closest('.tb-avatar-hero-wrap, .aaa-hologram-showcase, .aaa-pedestal-slot') || el.parentElement;
    if (!host) return;
    const anchor = host.querySelector('[data-avatar-bubble-anchor]') || host;
    const old = anchor.querySelector('.avatar-speech-bubble');
    if (old) old.remove();
    const bubble = document.createElement('div');
    bubble.className = 'avatar-speech-bubble';
    bubble.textContent = msg;
    anchor.appendChild(bubble);
    setTimeout(() => bubble.remove(), 1650);
  }

  function applyAmbientAuraRgb() {
    // Tactical Broadcast uses matte solid surfaces without glowing ambient orbs
  }

  function toggleReadableMode() {
    const next = !document.body.classList.contains('readable-font');
    document.body.classList.toggle('readable-font', next);
    localStorage.setItem(READABLE_KEY, next ? 'true' : 'false');
    showToast(next ? 'Comfort Reading (Lexend) enabled.' : 'AAA Display typography restored.');
  }

  function toggleSoundFx() {
    const next = Sfx ? Sfx.toggleSound() : !AI.isSoundEnabled();
    if (!Sfx) {
      AI.setSoundEnabled(next);
      if (next) AI.gameSounds.click();
    }
    updateHud();
    showToast(next ? 'Audio FX enabled.' : 'Audio FX muted.');
  }

  function getPlayerLevelInfo(xpVal = 0) {
    const xp = Math.max(0, Number(xpVal) || 0);
    const level = Math.floor(xp / 500) + 1;
    const within = xp % 500;
    const pct = Math.round((within / 500) * 100);
    return { xp, level, within, pct };
  }

  function updateHud() {
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    const tIcon = document.getElementById('themeToggleIcon');
    if (tIcon) tIcon.textContent = isDark ? '🌙' : '☀️';
    const soundOn = Sfx ? Sfx.isSoundEnabled() : AI.isSoundEnabled();
    const sIcon = document.getElementById('soundToggleIcon');
    const sLabel = document.getElementById('drawerSoundLabel');
    if (sIcon) sIcon.textContent = soundOn ? '🔊' : '🔇';
    if (sLabel) sLabel.textContent = soundOn ? 'Audio FX: ON' : 'Audio FX: MUTED';

    const avCfg = state.profile?.avatarConfig || (Av ? Av.loadLocalAvatarConfig() : null);
    if (Av && avCfg) {
      applyAmbientAuraRgb(Av.getAuraMeta(avCfg).rgb);
      const portEl = document.getElementById('hudAvatarPortrait');
      if (portEl) portEl.innerHTML = Av.renderAvatarHtml(avCfg, { mode: 'portrait', animate: false });
    }

    const { xp, level, pct } = getPlayerLevelInfo(state.profile?.xp || 0);
    const rawDisplay = state.profile?.nickname || state.user?.displayName || (state.user?.email || '').split('@')[0] || '';
    const callsign = rawDisplay && rawDisplay.toLowerCase() !== 'player' ? rawDisplay : 'GUEST';
    const nameEl = document.getElementById('hudPlayerName');
    const lvlEl = document.getElementById('hudLevelBadge');
    const xpFill = document.getElementById('hudXpFill');
    const xpVal = document.getElementById('hudXpVal');
    const streakVal = document.getElementById('hudStreakVal');
    if (nameEl) nameEl.textContent = callsign.toUpperCase();
    if (lvlEl) lvlEl.textContent = `LV.${level}`;
    if (xpFill) xpFill.style.width = `${pct}%`;
    if (xpVal) xpVal.textContent = `${xp} XP`;
    if (streakVal) streakVal.textContent = String(state.profile?.streak || 0);

    const hAuth = document.getElementById('headerAuthBtn');
    const mAuth = document.getElementById('authMenuItem');
    if (state.user && !state.user.isAnonymous) {
      if (hAuth) hAuth.textContent = 'ACCOUNT';
      if (mAuth) mAuth.textContent = `${callsign} (Signed In)`;
    } else if (state.user && state.user.isAnonymous) {
      if (hAuth) hAuth.textContent = 'SIGN IN';
      if (mAuth) mAuth.textContent = 'Sign In / Sync Account';
    } else {
      if (hAuth) hAuth.textContent = 'SIGN IN';
      if (mAuth) mAuth.textContent = 'Sign In / Creator Account';
    }
  }

  // ========================================================================
  // 2. Navigation, Sliding Indicator & Drawers
  // ========================================================================
  function toggleMenu(forceState) {
    const sb = document.getElementById('sidebar');
    const ov = document.getElementById('menuOverlay');
    const open = typeof forceState === 'boolean' ? forceState : !sb.classList.contains('open');
    sb.classList.toggle('open', open);
    ov.classList.toggle('active', open);
    const btn = document.getElementById('menuToggleBtn');
    if (btn) btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  const TAB_ORDER = { studio: 0, locker: 1, leaderboard: 2, banks: 3, quizzes: 3, settings: 3 };
  let currentTabIndex = 0;

  function isCreatorMode() {
    return state.appRoleMode === 'creator' && Boolean(state.user && !state.user.isAnonymous);
  }

  function syncRoleUiVisibility() {
    const creator = isCreatorMode();
    if (document.body?.classList) {
      document.body.classList.toggle('role-player-only', !creator);
    }
    if (!creator && (state.activeTab === 'banks' || state.activeTab === 'quizzes')) {
      state.activeTab = 'studio';
    }
    updateTopNavHighlight();
  }

  function renderEntryGate() {
    const ov = document.getElementById('entryGateOverlay');
    const card = document.getElementById('entryGateCard');
    if (!ov || !card) return;
    if (state.entryGateStep === 'enter_choice') {
      const pendingPinHtml = state.pendingJoinCode
        ? `<div class="game-pill pill-exam" style="margin-bottom:8px;">JOINING PIN: ${E.escapeHtml(state.pendingJoinCode)}</div>`
        : '';
      card.innerHTML = `
        <span class="aaa-kicker">JOIN A QUIZ</span>
        <div style="margin-top:6px;">${pendingPinHtml}</div>
        <h1 id="entryGateTitle" style="font-size:2rem; margin:6px 0 6px;">Continue as Guest or Sign In?</h1>
        <p style="font-size:0.92rem; color:var(--text-secondary);"><strong>Tip:</strong> Signing in preserves your quiz progress, scores, XP &amp; avatar across devices.</p>
        <div class="entry-choice-grid">
          <button type="button" class="entry-choice-card" onclick="enterPlayWithSignIn()">
            <span class="entry-choice-emoji">🔐</span>
            <span class="entry-choice-title">Sign In &amp; Continue</span>
            <span class="entry-choice-desc">Login preserves your quiz progress, scores, custom avatar &amp; XP across devices.</span>
          </button>
          <button type="button" class="entry-choice-card" onclick="enterAsGuest()">
            <span class="entry-choice-emoji">⚡</span>
            <span class="entry-choice-title">Continue as Guest</span>
            <span class="entry-choice-desc">Enter immediately with a Room PIN — no account needed (progress stays on this browser only).</span>
          </button>
        </div>
        <div style="margin-top:16px;">
          <button type="button" class="btn-tier-3" onclick="state.entryGateStep='choose'; renderEntryGate();">← Back to Choice</button>
        </div>
      `;
    } else {
      card.innerHTML = `
        <span class="aaa-kicker">WELCOME TO QUIZPILOT</span>
        <h1 id="entryGateTitle" style="font-size:2.1rem; margin:8px 0 6px;">What would you like to do today?</h1>
        <p style="font-size:0.92rem; color:var(--text-secondary);">Choose whether you want to join a live quiz or create &amp; host your own.</p>
        <div class="entry-choice-grid">
          <button type="button" class="entry-choice-card" onclick="chooseEntryIntent('enter')">
            <span class="entry-choice-emoji">🎯</span>
            <span class="entry-choice-title">Enter a Quiz</span>
            <span class="entry-choice-desc">Join a quiz or exam with a Room PIN — sign in or enter as guest.</span>
          </button>
          <button type="button" class="entry-choice-card is-create" onclick="chooseEntryIntent('create')">
            <span class="entry-choice-emoji">🎨</span>
            <span class="entry-choice-title">Create a Quiz</span>
            <span class="entry-choice-desc">Build MCQs, auto-pick by difficulty, import PDFs &amp; host live rooms (login required).</span>
          </button>
        </div>
      `;
    }
  }

  function openEntryGate(step = 'choose') {
    state.entryGateStep = step;
    renderEntryGate();
    const ov = document.getElementById('entryGateOverlay');
    if (ov) {
      ov.classList.add('active');
      ov.setAttribute('aria-hidden', 'false');
    }
  }

  function closeEntryGate() {
    const ov = document.getElementById('entryGateOverlay');
    if (ov) {
      ov.classList.remove('active');
      ov.setAttribute('aria-hidden', 'true');
    }
  }

  function chooseEntryIntent(intent) {
    if (Sfx) Sfx.click();
    state.pendingEntryIntent = intent;
    const isSignedIn = Boolean(state.user && !state.user.isAnonymous);
    if (intent === 'create') {
      if (isSignedIn) {
        state.appRoleMode = 'creator';
        state.entryGateStep = 'done';
        state.pendingEntryIntent = null;
        closeEntryGate();
        syncRoleUiVisibility();
        navigateTo('quizzes', 'manual');
        return;
      }
      closeEntryGate();
      openModal('authModal', { requireCreatorLogin: true });
      return;
    }
    if (isSignedIn) {
      state.appRoleMode = 'player';
      state.entryGateStep = 'done';
      state.pendingEntryIntent = null;
      closeEntryGate();
      syncRoleUiVisibility();
      switchTab('studio');
      return;
    }
    openEntryGate('enter_choice');
  }

  function enterPlayWithSignIn() {
    if (Sfx) Sfx.click();
    state.pendingEntryIntent = 'enter';
    closeEntryGate();
    openModal('authModal', { requireCreatorLogin: false });
  }

  function enterAsGuest() {
    if (Sfx) Sfx.click();
    state.appRoleMode = 'player';
    state.pendingEntryIntent = null;
    state.entryGateStep = 'done';
    closeEntryGate();
    syncRoleUiVisibility();
    switchTab('studio');
    if (state.pendingJoinCode) {
      const pin = state.pendingJoinCode;
      state.pendingJoinCode = null;
      setTimeout(() => openQuickJoinModal(pin), 120);
      return;
    }
    showToast('Entered as Guest! Type a Room PIN to join.');
  }

  function switchToCreatorMode() {
    if (Sfx) Sfx.click();
    if (state.user && !state.user.isAnonymous) {
      state.appRoleMode = 'creator';
      state.entryGateStep = 'done';
      syncRoleUiVisibility();
      renderCurrentView();
      showToast('Creator Studio unlocked!');
    } else {
      chooseEntryIntent('create');
    }
  }

  function persistLastView() {
    try {
      localStorage.setItem('quizpilot_last_view_v1', JSON.stringify({
        tab: state.activeTab,
        banksSubTab: state.banksSubTab,
        quizzesSubTab: state.quizzesSubTab,
        aiStudioTab: state.aiStudioTab,
        lockerTab: state.lockerTab
      }));
    } catch {}
  }

  function restoreLastView() {
    try {
      const raw = localStorage.getItem('quizpilot_last_view_v1');
      if (!raw) return false;
      const saved = JSON.parse(raw);
      if (!saved || !saved.tab) return false;
      const validTabs = ['studio', 'locker', 'leaderboard', 'banks', 'quizzes', 'settings'];
      let targetTab = validTabs.includes(saved.tab) ? saved.tab : 'studio';
      if (!isCreatorMode() && (targetTab === 'banks' || targetTab === 'quizzes')) {
        targetTab = 'studio';
      }
      if (saved.banksSubTab) state.banksSubTab = saved.banksSubTab;
      if (saved.quizzesSubTab) state.quizzesSubTab = saved.quizzesSubTab;
      if (saved.aiStudioTab) state.aiStudioTab = saved.aiStudioTab;
      if (saved.lockerTab) state.lockerTab = saved.lockerTab;
      if (targetTab === 'studio') return false;
      state.activeTab = targetTab;
      ALL_SECTIONS.forEach(k => {
        const sec = document.getElementById(`${k}Section`);
        if (sec) sec.style.display = k === targetTab ? 'flex' : 'none';
        const nav = document.getElementById(`nav-${k}`);
        if (nav) nav.classList.toggle('active', k === targetTab);
      });
      const studioMob = document.getElementById('nav-quizzes');
      if (studioMob) studioMob.classList.toggle('active', targetTab === 'quizzes' || targetTab === 'banks');
      updateTopNavHighlight();
      return true;
    } catch {
      return false;
    }
  }

  function switchTab(tab) {
    if ((tab === 'banks' || tab === 'quizzes') && !isCreatorMode()) {
      chooseEntryIntent('create');
      showToast('Please sign in to create or manage quizzes.');
      return;
    }
    const nextIdx = TAB_ORDER[tab] ?? 0;
    const dirClass = nextIdx >= currentTabIndex ? 'anim-slide-right' : 'anim-slide-left';
    currentTabIndex = nextIdx;
    if (Sfx && state.activeTab !== tab) {
      if (typeof Sfx.tabSwitch === 'function') Sfx.tabSwitch();
      else Sfx.click();
    }
    state.activeTab = tab;
    const map = {
      studio: 'studioSection',
      locker: 'lockerSection',
      leaderboard: 'leaderboardSection',
      banks: 'banksSection',
      quizzes: 'quizzesSection',
      settings: 'settingsSection'
    };
    Object.entries(map).forEach(([k, id]) => {
      const sec = document.getElementById(id);
      if (sec) {
        sec.style.display = k === tab ? 'flex' : 'none';
        sec.classList.remove('anim-slide-left', 'anim-slide-right', 'jelly-cascade');
        if (k === tab) {
          void sec.offsetWidth;
          sec.classList.add(dirClass, 'jelly-cascade');
        }
      }
      const nav = document.getElementById(`nav-${k}`);
      if (nav) nav.classList.toggle('active', k === tab);
    });
    const studioMob = document.getElementById('nav-quizzes');
    if (studioMob) studioMob.classList.toggle('active', tab === 'quizzes' || tab === 'banks');
    updateTopNavHighlight();
    persistLastView();
    renderCurrentView();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function navigateTo(tab, subTab) {
    if (tab === 'banks' && subTab) state.banksSubTab = subTab;
    if (tab === 'quizzes' && subTab) state.quizzesSubTab = subTab;
    switchTab(tab);
  }

  function updateTopNavHighlight() {
    const navBar = document.getElementById('topGameNav');
    const indicator = document.getElementById('topNavIndicator');
    document.querySelectorAll('.top-nav-pill').forEach(b => b.classList.remove('active'));
    let id = 'top-nav-play';
    if (state.activeTab === 'locker') id = 'top-nav-locker';
    else if (state.activeTab === 'leaderboard') id = 'top-nav-leaderboard';
    else if (state.activeTab === 'banks' || state.activeTab === 'quizzes') id = 'top-nav-creator';
    const activeBtn = document.getElementById(id);
    if (activeBtn) {
      activeBtn.classList.add('active');
      if (indicator && navBar && activeBtn.offsetWidth > 0) {
        indicator.style.width = `${activeBtn.offsetWidth}px`;
        indicator.style.transform = `translateX(${activeBtn.offsetLeft}px)`;
      }
    }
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
    if (state.entryGateStep !== 'done' && !isCreatorMode() && ov) {
      openEntryGate('choose');
    }
  }

  function openCustomModal(html, extraClass = '') {
    const ov = document.getElementById('modalOverlay');
    const mc = document.getElementById('modalContent');
    if (!ov || !mc) return;
    mc.className = `modal-content ${extraClass}`.trim();
    mc.innerHTML = `<button class="close-btn" onclick="forceCloseModal()" aria-label="Close">×</button>${html}`;
    ov.classList.add('active');
    document.body.classList.add('scroll-locked');
  }

  // ========================================================================
  // 3. Modals: Auth (Google + Email + Anonymous Info), Quick Join, Help, Report
  // ========================================================================
  function openModal(type, opts = {}) {
    toggleMenu(false);
    if (type === 'authModal') {
      const requireCreator = Boolean(opts?.requireCreatorLogin || state.pendingEntryIntent === 'create');
      if (state.user && !state.user.isAnonymous) {
        openCustomModal(`
          <div style="text-align:center;">
            <div class="auth-brand-badge">👤</div>
            <h2 style="font-size:1.5rem; margin-bottom:4px;">${E.escapeHtml(state.profile.nickname || state.user.displayName || 'Creator')}</h2>
            <p style="color:var(--text-sub); font-size:0.9rem; margin-bottom:14px;">${E.escapeHtml(state.user.email || '')}</p>
            <span class="game-pill ${state.profile.role === 'admin' ? 'pill-live' : 'pill-exam'}" style="margin-bottom:16px;">
              ${state.profile.role === 'admin' ? 'PLATFORM ADMIN' : 'SIGNED-IN ACCOUNT'}
            </span>
            <p style="font-size:0.86rem; color:var(--text-sub); margin-bottom:16px;">Banks, Quizzes, Live Sessions &amp; Attempts sync in real-time via Cloud Firestore.</p>
            <div style="display:flex; flex-direction:column; gap:8px;">
              ${!isCreatorMode() ? `<button class="btn-party btn-party-coral" style="width:100%;" onclick="forceCloseModal(); switchToCreatorMode();">🎨 SWITCH TO CREATOR STUDIO</button>` : ''}
              <button class="btn-tier-1" style="width:100%;" onclick="logoutUser()">SIGN OUT</button>
            </div>
          </div>
        `, 'auth-modal-card');
        return;
      }
      const isReg = state.authMode === 'register';
      openCustomModal(`
        <span class="aaa-kicker">${requireCreator ? 'CREATOR ACCOUNT REQUIRED' : 'QUIZPILOT // SIGN IN'}</span>
        <h2 style="font-size:1.75rem; margin:6px 0 4px;">${isReg ? 'CREATE CREATOR ACCOUNT' : requireCreator ? 'SIGN IN TO CREATE QUIZZES' : 'PLAYER SIGN IN'}</h2>
        <p style="color:var(--text-sub); font-size:0.86rem; margin-bottom:20px;">
          ${requireCreator ? 'Sign in with Google or Email to build questions, auto-pick by difficulty &amp; host live quizzes.' : isReg ? 'Create a free account to save XP and host quizzes' : 'Sign in to save your XP, streaks &amp; stats'}
        </p>
        <button class="btn-google-oauth" onclick="loginWithGoogle()">
          <svg width="18" height="18" viewBox="0 0 18 18"><path fill="#4285F4" d="M17.64 9.2c0-.63-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.71v2.26h2.92a8.78 8.78 0 0 0 2.68-6.61z"/><path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.27c-.8.54-1.83.87-3.04.87-2.34 0-4.32-1.58-5.03-3.71H.96v2.33A8.99 8.99 0 0 0 9 18z"/><path fill="#FBBC05" d="M3.97 10.71A5.41 5.41 0 0 1 3.69 9c0-.6.1-1.18.28-1.71V4.96H.96A8.99 8.99 0 0 0 0 9c0 1.45.35 2.82.96 4.04l3.01-2.33z"/><path fill="#EA4335" d="M9 3.58c1.32 0 2.51.45 3.44 1.35l2.58-2.59C13.46.89 11.43 0 9 0A8.99 8.99 0 0 0 .96 4.96l3.01 2.33c.71-2.13 2.69-3.71 5.03-3.71z"/></svg>
          CONTINUE WITH GOOGLE
        </button>
        <div class="auth-divider"><span>OR CONTINUE WITH EMAIL</span></div>
        ${isReg ? `<div style="margin-bottom:12px;"><label class="field-label">Display Name</label><input id="authName" class="arcade-input" placeholder="e.g. Prof. Nova"></div>` : ''}
        <div style="margin-bottom:12px;"><label class="field-label">Email Address</label><input type="email" id="authEmail" class="arcade-input" placeholder="you@college.edu" autocomplete="email"></div>
        <div style="margin-bottom:16px;"><label class="field-label">Password</label><input type="password" id="authPassword" class="arcade-input" placeholder="Enter password" autocomplete="current-password"></div>
        <button class="btn-tier-1" style="width:100%;" onclick="${isReg ? 'registerWithEmail()' : 'loginWithEmail()'}">${isReg ? 'CREATE ACCOUNT' : 'SIGN IN'}</button>
        <div style="margin-top:16px; text-align:center; font-size:0.84rem; color:var(--text-sub);">
          ${isReg ? `Already have an account? <a style="color:var(--text-main); font-weight:700; cursor:pointer; text-decoration:underline;" onclick="switchAuthMode('signin')">Sign In</a>` : `New to QuizPilot? <a style="color:var(--text-main); font-weight:700; cursor:pointer; text-decoration:underline;" onclick="switchAuthMode('register')">Sign Up Free</a>`}
        </div>
        <div style="margin-top:14px; padding-top:14px; border-top:1px solid var(--border-color); text-align:center;">
          ${requireCreator
            ? `<button type="button" class="btn-tier-2 btn-tier-sm" style="width:100%;" onclick="state.pendingEntryIntent=null; state.entryGateStep='choose'; forceCloseModal(); openEntryGate('choose');">← BACK TO ENTER / CREATE CHOICE</button>`
            : `<button type="button" class="btn-tier-2 btn-tier-sm" style="width:100%;" onclick="state.entryGateStep='done'; forceCloseModal(); enterAsGuest();">CONTINUE AS GUEST INSTEAD</button>`}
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
      state.entryGateStep = 'done';
      state.appRoleMode = state.pendingEntryIntent === 'enter' ? 'player' : 'creator';
      const user = await FB.signInWithGoogle();
      closeEntryGate();
      forceCloseModal();
      syncRoleUiVisibility();
      showToast(`Welcome to QuizPilot, ${user.displayName || user.email}!`);
    } catch (err) {
      const code = err?.code || '';
      const host = window.location?.hostname || 'this domain';
      const msg = code === 'auth/unauthorized-domain'
        ? `Google OAuth is not authorized for "${host}" yet. Add "${host}" in Firebase Console -> Authentication -> Settings -> Authorized domains, open https://quizpilot-2419.web.app, or sign in with Email & Password below.`
        : (err?.message || 'Could not complete Google Sign-In.');
      showAppPrompt({ title: 'Google Sign-In Issue', message: msg });
    }
  }

  async function loginWithEmail() {
    const email = document.getElementById('authEmail')?.value.trim() || '';
    const pass = document.getElementById('authPassword')?.value || '';
    if (!email || !pass) return showAppPrompt({ title: 'Missing Fields', message: 'Enter both email and password.' });
    try {
      state.entryGateStep = 'done';
      state.appRoleMode = state.pendingEntryIntent === 'enter' ? 'player' : 'creator';
      await FB.signInWithEmail(email, pass);
      closeEntryGate();
      forceCloseModal();
      syncRoleUiVisibility();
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
      state.entryGateStep = 'done';
      state.appRoleMode = state.pendingEntryIntent === 'enter' ? 'player' : 'creator';
      await FB.registerWithEmail(email, pass, name || email.split('@')[0]);
      closeEntryGate();
      forceCloseModal();
      syncRoleUiVisibility();
      showToast('Creator account ready!');
    } catch (err) {
      showAppPrompt({ title: 'Registration Error', message: err?.message || 'Could not register account.' });
    }
  }

  async function logoutUser() {
    await FB.signOut();
    state.appRoleMode = 'player';
    state.pendingEntryIntent = null;
    state.entryGateStep = 'choose';
    forceCloseModal();
    syncRoleUiVisibility();
    switchTab('studio');
    openEntryGate('choose');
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

  function getSavedNicknameValue() {
    const nick = E.sanitizeInput(state.profile?.nickname || '', 50).trim();
    if (nick && nick.toLowerCase() !== 'player') return nick;
    const disp = E.sanitizeInput(state.profile?.displayName || '', 50).trim();
    if (disp && disp.toLowerCase() !== 'player') return disp;
    return '';
  }

  function openQuickJoinModal(prefill = '') {
    openCustomModal(`
      <div style="text-align:center; margin-bottom:16px;">
        <span class="game-pill pill-live" style="margin-bottom:8px;">⚡ INSTANT MATCH ENTRY</span>
        <h2 style="font-size:1.7rem;">Join Squad Lobby or Exam</h2>
        <p style="color:var(--text-sub); font-size:0.88rem; margin-top:4px;">Enter the Room PIN shared by your match host.</p>
      </div>
      <label class="field-label">Room PIN</label>
      <input id="quickJoinPin" class="pin-input-arcade" value="${E.escapeAttr(prefill)}" placeholder="QP-4821" style="margin-bottom:12px;">
      <label class="field-label" for="quickJoinName">Nickname <span style="color:var(--wrong);">*</span></label>
      <input id="quickJoinName" class="arcade-input" minlength="5" maxlength="50" value="${E.escapeAttr(getSavedNicknameValue())}" placeholder="Enter your nickname (min 5 chars)" style="margin-bottom:16px;" onkeydown="if(event.key==='Enter') joinQuizByPin(document.getElementById('quickJoinPin').value, document.getElementById('quickJoinName').value)">
      <button class="btn-aaa btn-aaa-gold" style="width:100%;" onclick="joinQuizByPin(document.getElementById('quickJoinPin').value, document.getElementById('quickJoinName').value)">🚀 Enter Match Lobby</button>
    `);
  }

  // ========================================================================
  // 4. Play Command Lobby (`studioSection`), Avatar Locker & Leaderboard
  // ========================================================================
  function computeStudentMasteryStats() {
    const attempts = state.workspace.attempts || [];
    if (!attempts.length) return { avg: 0, total: 0, streakDays: 0 };
    const sum = attempts.reduce((acc, a) => acc + (Number(a.accuracyPct) || 0), 0);
    return { avg: Math.round(sum / attempts.length), total: attempts.length, streakDays: Math.min(attempts.length, 7) };
  }

  async function persistAvatarConfig(cfg) {
    if (!Av) return cfg;
    const clean = Av.saveLocalAvatarConfig(cfg);
    state.profile.avatarConfig = clean;
    state.lockerDraft = { ...clean };
    if (state.user && !state.user.isAnonymous) {
      await FB.updateUserProfile(state.user.uid, { avatarConfig: clean }).catch(() => {});
    }
    if (state.runner?.type === 'live' && FB.db && !state.runner.isSimulated) {
      await FB.updateLiveParticipantState(state.runner.code, state.runner.uid, { avatarConfig: clean }).catch(() => {});
    }
    updateHud();
    if (state.runner?.type === 'live' && typeof root.renderLiveParticipantOverlay === 'function') {
      root.renderLiveParticipantOverlay();
    }
    if (state.activeTab === 'studio') renderStudioSection();
    return clean;
  }

  function renderLockerSection() {
    const sec = document.getElementById('lockerSection');
    if (!sec || !Av) return;
    if (!state.lockerDraft) {
      state.lockerDraft = { ...(state.profile.avatarConfig || Av.loadLocalAvatarConfig()) };
    }
    const { level } = getPlayerLevelInfo(state.profile?.xp || 0);
    const callsign = state.profile?.nickname || state.profile?.displayName || 'OPERATOR';

    const renderLocker = (equipBounce = false) => {
      Av.renderAvatarLockerUi(sec, {
        isModal: false,
        activeTab: state.lockerTab || 'head',
        draftConfig: state.lockerDraft,
        playerName: callsign,
        level,
        equipBounce,
        onTabChange: tab => {
          if (Sfx) Sfx.click();
          state.lockerTab = tab;
          renderLocker(false);
        },
        onChange: (nextCfg, meta = {}) => {
          if (meta.equipped && Sfx && Sfx.emote) Sfx.emote();
          else if (Sfx) Sfx.hover();
          state.lockerDraft = nextCfg;
          if (meta.equipped && typeof AI.triggerVictoryBurst === 'function') {
            AI.triggerVictoryBurst({ particleCount: 18, spread: 45, origin: { x: 0.28, y: 0.45 } });
          }
          renderLocker(Boolean(meta.equipped));
        },
        onRandomize: () => {
          if (Sfx) Sfx.emote ? Sfx.emote() : Sfx.click();
          state.lockerDraft = Av.randomAvatarConfig(state.lockerDraft?.gender);
          renderLocker(true);
        },
        onSave: async finalCfg => {
          if (Sfx) Sfx.saveLoadout();
          await persistAvatarConfig(finalCfg);
          if (typeof AI.triggerVictoryBurst === 'function') AI.triggerVictoryBurst({ particleCount: 28, spread: 55, origin: { x: 0.28, y: 0.48 } });
          showToast('Avatar saved & ready!');
        }
      });
    };
    renderLocker(false);
  }

  function openAvatarEditModal(onCloseRefresh) {
    if (!Av) return;
    state.lockerDraft = { ...(state.profile.avatarConfig || Av.loadLocalAvatarConfig()) };
    const { level } = getPlayerLevelInfo(state.profile?.xp || 0);
    const callsign = state.profile?.nickname || state.profile?.displayName || 'OPERATOR';
    openCustomModal('<div id="lockerModalMount"></div>', 'locker-modal-card');
    const mount = document.getElementById('lockerModalMount');
    const redraw = () => {
      Av.renderAvatarLockerUi(mount, {
        isModal: true,
        activeTab: state.lockerTab || 'outfit',
        draftConfig: state.lockerDraft,
        playerName: callsign,
        level,
        onTabChange: tab => {
          if (Sfx) Sfx.click();
          state.lockerTab = tab;
          redraw();
        },
        onChange: async nextCfg => {
          if (Sfx) Sfx.hover();
          state.lockerDraft = nextCfg;
          await persistAvatarConfig(nextCfg);
          redraw();
          if (onCloseRefresh) onCloseRefresh();
        },
        onRandomize: async () => {
          if (Sfx) Sfx.click();
          state.lockerDraft = Av.randomAvatarConfig(state.lockerDraft?.gender);
          await persistAvatarConfig(state.lockerDraft);
          redraw();
          if (onCloseRefresh) onCloseRefresh();
        },
        onSave: async finalCfg => {
          if (Sfx) Sfx.saveLoadout();
          await persistAvatarConfig(finalCfg);
          forceCloseModal();
          if (onCloseRefresh) onCloseRefresh();
          showToast('Avatar loadout updated in squad lobby!');
        },
        onClose: () => {
          forceCloseModal();
          if (onCloseRefresh) onCloseRefresh();
        }
      });
    };
    redraw();
  }

  function renderLeaderboardSection() {
    const sec = document.getElementById('leaderboardSection');
    if (!sec) return;
    const attempts = state.workspace.attempts || [];
    const { xp, level, within, pct } = getPlayerLevelInfo(state.profile?.xp || 0);
    const callsign = state.profile?.nickname || state.profile?.displayName || 'PLAYER';
    const avCfg = state.profile?.avatarConfig || (Av ? Av.loadLocalAvatarConfig() : null);

    // Group real recorded attempts by participant for career leaderboard
    const byPlayer = {};
    attempts.forEach(a => {
      const key = a.participantUid || a.participantName || 'player';
      if (!byPlayer[key]) {
        byPlayer[key] = {
          uid: key,
          name: a.participantName || 'Player',
          totalScore: 0,
          bestAccuracy: 0,
          matches: 0,
          streak: 0,
          avatarConfig: key === (state.user?.uid || 'guest') ? avCfg : (Av ? Av.generateBotAvatarConfig(key) : null)
        };
      }
      const p = byPlayer[key];
      p.matches += 1;
      p.totalScore += Math.round(Number(a.score) || 0);
      p.bestAccuracy = Math.max(p.bestAccuracy, Number(a.accuracyPct) || 0);
      if (a.passed) p.streak += 1;
    });

    const standings = Object.values(byPlayer).sort((a, b) => b.totalScore - a.totalScore || b.bestAccuracy - a.bestAccuracy);

    sec.innerHTML = `
      <div class="game-card aaa-career-banner">
        <div style="display:grid; place-items:center;">
          ${Av ? Av.renderAvatarHtml(avCfg, { mode: 'full', animate: true }) : ''}
        </div>
        <div>
          <span class="aaa-kicker">CAREER PROGRESSION · SEASON 01</span>
          <h1 style="font-size:2.2rem; margin:6px 0 4px;">${E.escapeHtml(callsign)} · LEVEL ${level}</h1>
          <p style="color:var(--text-sub); font-size:0.9rem; margin-bottom:14px;">Ranked matches played: ${attempts.length} · Best Streak: ${state.profile?.streak || 0}x</p>
          <div style="display:flex; justify-content:space-between; font-size:0.8rem; font-weight:700; margin-bottom:6px; color:var(--gold);">
            <span>TOTAL XP: ${xp}</span><span>${within} / 500 TO LV.${level + 1}</span>
          </div>
          <div class="progress-track"><div class="progress-fill" style="width:${pct}%;"></div></div>
        </div>
      </div>

      <div class="game-card">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:14px;">
          <div>
            <h2 style="font-size:1.6rem;">🏆 Career Match Standings</h2>
            <p style="color:var(--text-sub); font-size:0.86rem;">Aggregated strictly from your recorded quiz and examination attempts.</p>
          </div>
          <button type="button" class="btn-aaa btn-aaa-gold btn-sm-aaa" onclick="switchTab('studio')">Play Match</button>
        </div>

        ${standings.length ? `
          <div class="aaa-leaderboard-table">
            ${standings.map((row, idx) => `
              <div class="aaa-lb-row ${row.uid === (state.user?.uid || 'guest') ? 'is-self' : ''}">
                <strong style="font-family:var(--font-display); font-size:1.15rem; color:${idx === 0 ? 'var(--gold)' : 'var(--text-main)'};">#${idx + 1}</strong>
                <div class="aaa-lb-portrait">${Av ? Av.renderAvatarHtml(row.avatarConfig, { mode: 'portrait', animate: false }) : ''}</div>
                <div>
                  <div style="font-weight:700;">${E.escapeHtml(row.name)}</div>
                  <div style="font-size:0.76rem; color:var(--text-sub);">${row.matches} match${row.matches === 1 ? '' : 'es'}</div>
                </div>
                <span class="aaa-lb-col-hide-sm" style="font-size:0.84rem; color:var(--text-sub);">${row.bestAccuracy}% BEST</span>
                <span class="aaa-lb-col-hide-sm" style="font-size:0.84rem; color:var(--gold); font-weight:700;">🔥 ${row.streak}</span>
                <strong style="font-family:var(--font-display); font-size:1.15rem; text-align:right;">${row.totalScore} PTS</strong>
              </div>
            `).join('')}
          </div>
        ` : `
          <div style="text-align:center; padding:32px 16px; color:var(--text-sub);">
            <p style="margin-bottom:14px;">No match results recorded yet. Import a question bank or build a quiz to compete.</p>
            <button type="button" class="btn-aaa btn-aaa-primary btn-sm-aaa" onclick="navigateTo('banks','import')">Import Question Bank</button>
          </div>
        `}
      </div>`;
  }

  function setHubPlayMode(mode) {
    state.hubPlayMode = mode === 'solo' ? 'solo' : 'multiplayer';
    if (Sfx) Sfx.click();
    renderStudioSection();
  }

  function selectHubQuiz(quizId) {
    state.selectedHubQuizId = quizId;
    if (Sfx) Sfx.click();
    renderStudioSection();
  }

  function launchHubMission() {
    const pinVal = document.getElementById('heroPinInput')?.value?.trim();
    const nameVal = document.getElementById('heroNameInput')?.value?.trim();
    if (!isCreatorMode()) {
      if (!pinVal) return showToast('Enter a Room PIN shared by your host.');
      return joinQuizByPin(pinVal, nameVal);
    }
    const mode = state.hubPlayMode || 'multiplayer';
    if (mode === 'multiplayer' && pinVal) {
      return joinQuizByPin(pinVal, nameVal);
    }
    const quizzes = state.workspace.quizzes || [];
    const selected = quizzes.find(q => q.id === state.selectedHubQuizId) || quizzes[0];
    if (!selected) {
      return openQuizBuilderModal();
    }
    if (mode === 'multiplayer') {
      return hostLiveQuiz(selected.id);
    }
    return startQuizParticipant(selected.id, selected.mode === 'exam' ? 'exam' : 'practice');
  }

  function renderStudioSection() {
    const sec = document.getElementById('studioSection');
    if (!sec) return;
    const creator = isCreatorMode();
    const banks = state.workspace.banks || [];
    const quizzes = state.workspace.quizzes || [];
    const totalQuestions = banks.reduce((sum, b) => sum + (b.questionCount || 0), 0);
    const stats = computeStudentMasteryStats();
    const isGuest = !state.user || state.user.isAnonymous;
    const { xp, level } = getPlayerLevelInfo(state.profile?.xp || 0);
    const callsign = state.profile?.nickname || state.profile?.displayName || 'PLAYER';
    const avCfg = state.profile?.avatarConfig || (Av ? Av.loadLocalAvatarConfig() : null);
    const hubMode = state.hubPlayMode || 'multiplayer';
    if (!state.selectedHubQuizId && quizzes.length) state.selectedHubQuizId = quizzes[0].id;
    const selectedQuiz = quizzes.find(q => q.id === state.selectedHubQuizId) || quizzes[0] || null;

    if (!creator) {
      let recovery = null;
      let pausedLive = null;
      try { recovery = JSON.parse(localStorage.getItem(CRASH_RECOVERY_KEY) || 'null'); } catch {}
      try { pausedLive = JSON.parse(localStorage.getItem(PAUSED_LIVE_KEY) || 'null'); } catch {}
      sec.innerHTML = `
        <div class="tb-hub-layout">
          <div class="tb-stage-center">
            <div class="tb-stage-header-meta">
              <div>
                <span class="aaa-kicker">PLAYER LOBBY</span>
                <div style="font-family:var(--font-mono); font-size:0.76rem; color:var(--text-secondary); margin-top:6px;">
                  ${isGuest ? 'Guest Player' : 'Signed-In Player'} · Enter a Room PIN to join
                </div>
              </div>
              <span class="game-pill pill-warn">🔥 STREAK ${state.profile?.streak || 0}</span>
            </div>

            <div class="tb-avatar-hero-wrap">
              <div class="avatar-bubble-anchor" data-avatar-bubble-anchor></div>
              ${Av ? Av.renderAvatarHtml(avCfg, { mode: 'full', animate: true, interactive: true }) : ''}
              <div class="tb-studio-disc" aria-hidden="true"></div>
              <div class="tb-nameplate">
                <div>
                  <div class="tb-nameplate-title">${E.escapeHtml(callsign)}</div>
                  <div class="tb-nameplate-meta">LV.${level} · ${xp} XP · Tap character to say hi!</div>
                </div>
                <button type="button" class="btn-tier-3" onclick="switchTab('locker')">Customize</button>
              </div>
            </div>

            <div style="display:flex; justify-content:space-between; align-items:center; gap:12px; flex-wrap:wrap; width:100%; border-top:2px solid var(--border-soft); padding-top:12px; font-size:0.78rem; font-family:var(--font-mono); color:var(--text-secondary);">
              <span>PREVIEW: JOIN A QUIZ</span>
              <span>TYPE ROOM PIN &amp; JUMP IN</span>
            </div>
          </div>

          <aside class="tb-command-dock">
            <div class="tb-frame" style="padding:20px; display:flex; flex-direction:column; gap:14px; flex:1; justify-content:space-between;">
              <div style="display:flex; flex-direction:column; gap:14px;">
                <div class="tb-dock-header">
                  <span class="aaa-kicker">JOIN A QUIZ</span>
                  <span class="game-pill pill-neutral">${isGuest ? 'GUEST' : 'SIGNED IN'}</span>
                </div>
                <p style="font-size:0.86rem; color:var(--text-secondary); line-height:1.5;">
                  Enter the Room PIN shared by your quiz host to join the squad lobby or timed exam immediately.
                </p>
                <div>
                  <label class="field-label" for="heroPinInput">ROOM PIN</label>
                  <input id="heroPinInput" class="pin-input-arcade" style="width:100%; font-size:1.25rem; padding:12px;" placeholder="QP-XXXX" onkeydown="if(event.key==='Enter') joinQuizByPin(this.value, document.getElementById('heroNameInput').value)">
                </div>
                <div>
                  <label class="field-label" for="heroNameInput">YOUR NICKNAME <span style="color:var(--wrong);">*</span></label>
                  <input id="heroNameInput" class="arcade-input" minlength="5" maxlength="50" value="${E.escapeAttr(getSavedNicknameValue())}" placeholder="Enter your nickname (min 5 chars)">
                </div>
                ${recovery ? `
                  <div class="qp-resume-card">
                    <div style="font-size:0.82rem; font-weight:700; margin-bottom:6px;">⏱ Resume: ${E.escapeHtml(recovery.quizTitle)}</div>
                    <div style="display:flex; gap:8px; flex-wrap:wrap;">
                      <button type="button" class="btn-party btn-party-mint btn-tier-sm" onclick="resumeSavedExam()">Resume Attempt</button>
                      <button type="button" class="btn-party btn-party-subtle btn-tier-sm" onclick="localStorage.removeItem('${CRASH_RECOVERY_KEY}'); renderCurrentView();">Discard</button>
                    </div>
                  </div>` : ''}
                ${pausedLive ? `
                  <div class="qp-resume-card">
                    <div style="font-size:0.82rem; font-weight:700; margin-bottom:6px;">⏸ Resume Live: ${E.escapeHtml(pausedLive.quizTitle || pausedLive.code)} <span style="opacity:0.75;">(Q${(pausedLive.viewIndex || 0) + 1} · ${Object.keys(pausedLive.answersByIdx || {}).length} answered)</span></div>
                    <div style="display:flex; gap:8px; flex-wrap:wrap;">
                      <button type="button" class="btn-party btn-party-mint btn-tier-sm" onclick="resumePausedLiveQuiz()">Continue Quiz</button>
                      <button type="button" class="btn-party btn-party-subtle btn-tier-sm" onclick="localStorage.removeItem('${PAUSED_LIVE_KEY}'); renderCurrentView();">Discard</button>
                    </div>
                  </div>` : ''}
              </div>

              <div style="display:flex; flex-direction:column; gap:10px; border-top:2px solid var(--border-soft); padding-top:14px;">
                <button type="button" class="btn-party btn-party-coral" style="width:100%;" onclick="launchHubMission()">
                  🚀 JOIN QUIZ
                </button>
                <button type="button" class="btn-party btn-party-subtle btn-tier-sm" style="width:100%;" onclick="switchToCreatorMode()">
                  ${isGuest ? '🎨 Want to create a quiz? Sign In' : '🎨 Switch to Creator Studio'}
                </button>
              </div>
            </div>
          </aside>
        </div>
      `;
      return;
    }

    sec.innerHTML = `
      <div class="tb-hub-layout">
        <div class="tb-stage-center">
          <div class="tb-stage-header-meta">
            <div>
              <span class="aaa-kicker">QUIZ STUDIO</span>
              <div style="font-family:var(--font-mono); font-size:0.76rem; color:var(--text-secondary); margin-top:6px;">
                ${banks.length} Banks · ${totalQuestions} Questions · ${stats.avg}% Avg Accuracy
              </div>
            </div>
            <span class="game-pill pill-warn">🔥 STREAK ${state.profile?.streak || 0}</span>
          </div>

          <div class="tb-avatar-hero-wrap">
            <div class="avatar-bubble-anchor" data-avatar-bubble-anchor></div>
            ${Av ? Av.renderAvatarHtml(avCfg, { mode: 'full', animate: true, interactive: true }) : ''}
            <div class="tb-studio-disc" aria-hidden="true"></div>
            <div class="tb-nameplate">
              <div>
                <div class="tb-nameplate-title">${E.escapeHtml(callsign)}</div>
                <div class="tb-nameplate-meta">LV.${level} · ${xp} XP · Tap character to say hi!</div>
              </div>
              <button type="button" class="btn-tier-3" onclick="switchTab('locker')">Customize</button>
            </div>
          </div>

          <div style="display:flex; justify-content:space-between; align-items:center; gap:12px; flex-wrap:wrap; width:100%; border-top:2px solid var(--border-soft); padding-top:12px; font-size:0.78rem; font-family:var(--font-mono); color:var(--text-secondary);">
            <span>MODE: ${hubMode === 'multiplayer' ? 'MULTIPLAYER PARTY' : 'SOLO PRACTICE / EXAM'}</span>
            <span>${selectedQuiz ? `READY: ${E.escapeHtml(selectedQuiz.title)}` : 'PICK OR CREATE A QUIZ'}</span>
          </div>
        </div>

        <aside class="tb-command-dock">
          <div class="tb-frame" style="padding:20px; display:flex; flex-direction:column; gap:14px; flex:1; justify-content:space-between;">
            <div style="display:flex; flex-direction:column; gap:14px;">
              <div class="tb-dock-header">
                <span class="aaa-kicker">PLAY HUB</span>
                <button type="button" class="btn-tier-3" onclick="navigateTo('quizzes','manual')">+ Create Quiz</button>
              </div>

              <div class="tb-segmented" role="tablist" aria-label="Play Mode">
                <button type="button" class="${hubMode === 'multiplayer' ? 'active' : ''}" onclick="setHubPlayMode('multiplayer')">MULTIPLAYER</button>
                <button type="button" class="${hubMode === 'solo' ? 'active' : ''}" onclick="setHubPlayMode('solo')">SOLO</button>
              </div>

              <div>
                <div class="field-label" style="margin-bottom:6px;">SELECT QUIZ (${quizzes.length})</div>
                <div class="tb-quiz-select-list">
                  ${quizzes.length ? quizzes.map(q => `
                    <button type="button" class="tb-quiz-row ${selectedQuiz && selectedQuiz.id === q.id ? 'active' : ''}" onclick="selectHubQuiz('${E.escapeAttr(q.id)}')">
                      <div>
                        <div class="tb-quiz-row-title">${E.escapeHtml(q.title)}</div>
                        <div class="tb-quiz-row-meta">${q.questionCount} QS · ${Number(q.durationMinutes) === 0 ? 'UNLIMITED' : `${q.durationMinutes} MIN`} · ${(q.mode || 'live').toUpperCase()}</div>
                      </div>
                      <span class="game-pill pill-neutral">${E.escapeHtml(q.joinCode)}</span>
                    </button>
                  `).join('') : `
                    <div style="padding:14px; border:2px dashed var(--border-soft); border-radius:var(--radius-input); text-align:center;">
                      <div style="font-size:0.84rem; color:var(--text-secondary); margin-bottom:10px;">No quizzes created yet!</div>
                      <div style="display:flex; gap:8px; justify-content:center; flex-wrap:wrap;">
                        <button type="button" class="btn-party btn-party-sky btn-tier-sm" onclick="navigateTo('quizzes','manual')">✍️ Type Quiz</button>
                        <button type="button" class="btn-party btn-party-subtle btn-tier-sm" onclick="navigateTo('banks','import')">📥 Import PDF</button>
                      </div>
                    </div>
                  `}
                </div>
              </div>

              ${hubMode === 'multiplayer' ? `
                <div style="border-top:2px solid var(--border-soft); padding-top:12px;">
                  <div class="field-label" style="margin-bottom:6px;">JOIN WITH CODE</div>
                  <div style="display:grid; grid-template-columns:1fr auto; gap:8px;">
                    <input id="heroPinInput" class="pin-input-arcade" style="font-size:1.1rem; padding:10px;" placeholder="QP-XXXX" onkeydown="if(event.key==='Enter') joinQuizByPin(this.value, document.getElementById('heroNameInput').value)">
                    <button type="button" class="btn-party btn-party-sky" onclick="joinQuizByPin(document.getElementById('heroPinInput').value, document.getElementById('heroNameInput').value)">JOIN</button>
                  </div>
                  <input id="heroNameInput" class="arcade-input" minlength="5" maxlength="50" style="margin-top:8px;" value="${E.escapeAttr(getSavedNicknameValue())}" placeholder="Enter your nickname (min 5 chars)">
                </div>
              ` : `
                <div style="border-top:2px solid var(--border-soft); padding-top:12px; font-size:0.84rem; color:var(--text-secondary); line-height:1.5;">
                  Play at your own pace or take a timed exam with instant score feedback.
                </div>
              `}
            </div>

            <div style="display:flex; flex-direction:column; gap:8px; border-top:2px solid var(--border-soft); padding-top:14px;">
              ${hubMode === 'multiplayer' ? `
                <button type="button" class="btn-party btn-party-subtle" style="width:100%;" onclick="${selectedQuiz ? `hostLiveQuiz('${E.escapeAttr(selectedQuiz.id)}')` : `navigateTo('quizzes','manual')`}">
                  ${selectedQuiz ? 'Create Room From Selected' : '✍️ Create Quiz Manually'}
                </button>
              ` : `
                <button type="button" class="btn-party btn-party-subtle" style="width:100%;" onclick="navigateTo('banks','repo')">
                  Question Banks (${banks.length})
                </button>
              `}
              <button type="button" class="btn-party btn-party-coral" style="width:100%;" onclick="launchHubMission()">
                ${hubMode === 'multiplayer' ? (selectedQuiz ? 'ENTER LOBBY' : 'CREATE & HOST') : (selectedQuiz ? 'PLAY NOW' : 'CREATE QUIZ')}
              </button>
            </div>
          </div>
        </aside>
      </div>
    `;
  }

  function renderQuizCardHtml(q) {
    const modePill = q.mode === 'live'
      ? `<span class="game-pill pill-live">LIVE ROOM</span>`
      : q.mode === 'exam'
        ? `<span class="game-pill pill-exam">TIMED EXAM</span>`
        : `<span class="game-pill pill-practice">PRACTICE</span>`;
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
            ${q.questionCount} Qs · ${Number(q.durationMinutes) === 0 ? 'Unlimited' : `${q.durationMinutes} min`} · Pass ${q.passingPercent}%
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
  function renderCreatorHubSwitcherHtml(activeGroup) {
    return `
      <div class="game-card" style="padding:12px 16px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
        <span class="aaa-kicker">CREATOR STUDIO COMMAND BAR</span>
        <div class="arena-subtabs">
          <button type="button" class="arena-subtab-btn ${activeGroup==='banks_repo'?'active':''}" onclick="navigateTo('banks','repo')">🏦 Banks (${(state.workspace.banks||[]).length})</button>
          <button type="button" class="arena-subtab-btn ${activeGroup==='banks_import'?'active':''}" onclick="navigateTo('banks','import')">📥 Import (${state.reviewDrafts.length})</button>
          <button type="button" class="arena-subtab-btn ${activeGroup==='banks_ai'?'active':''}" onclick="navigateTo('banks','ai')">✨ AI Studio</button>
          <button type="button" class="arena-subtab-btn ${activeGroup==='quizzes_manual'?'active':''}" onclick="navigateTo('quizzes','manual')">✍️ Create Manually</button>
          <button type="button" class="arena-subtab-btn ${activeGroup==='quizzes_builder'?'active':''}" onclick="navigateTo('quizzes','builder')">⚡ Quizzes (${(state.workspace.quizzes||[]).length})</button>
          <button type="button" class="arena-subtab-btn ${activeGroup==='quizzes_live'?'active':''}" onclick="navigateTo('quizzes','live')">📡 Host Squad Lobby</button>
          <button type="button" class="arena-subtab-btn ${activeGroup==='quizzes_analytics'?'active':''}" onclick="navigateTo('quizzes','analytics')">📊 Analytics</button>
        </div>
      </div>`;
  }

  function renderBanksSection() {
    const sec = document.getElementById('banksSection');
    if (!sec) return;
    const key = state.banksSubTab === 'import' ? 'banks_import' : state.banksSubTab === 'ai' ? 'banks_ai' : 'banks_repo';
    sec.innerHTML = `
      ${renderCreatorHubSwitcherHtml(key)}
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
    const activeBank = state.selectedBankId ? (banks.find(b => b.id === state.selectedBankId) || null) : null;
    if (activeBank && !state.workspace.questionsByBank[activeBank.id] && state.user && !String(activeBank.id).startsWith('demo_')) {
      FB.loadBankQuestions(activeBank.id, state.user.uid).then(qs => {
        state.workspace.questionsByBank[activeBank.id] = qs;
        if (state.activeTab === 'banks' && state.banksSubTab === 'repo') renderBanksRepo();
      });
    }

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
      ${!activeBank ? `
        <div class="game-card">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:16px;">
            <div>
              <h2 style="font-size:1.35rem;">Question Bank Vault</h2>
              <p style="font-size:0.86rem; color:var(--text-sub);">Tap any question bank tile below to inspect, edit, or export its questions.</p>
            </div>
            <div style="display:flex; gap:8px; flex-wrap:wrap;">
              <button class="btn-arcade btn-arcade-indigo btn-sm-arcade" onclick="openCreateBankModal()">+ New Bank</button>
              <button class="btn-arcade btn-arcade-surface btn-sm-arcade" onclick="navigateTo('banks','import')">📥 Import File</button>
            </div>
          </div>

          ${banks.length ? `
            <div class="cards-grid-2">
              ${banks.map(b => `
                <button type="button" class="quiz-deck-card" style="text-align:left; cursor:pointer; width:100%;" onclick="selectBank('${E.escapeAttr(b.id)}')">
                  <div>
                    <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:8px;">
                      <span class="game-pill pill-exam">${E.escapeHtml(b.subject || 'General')}</span>
                      <span class="game-pill pill-neutral">${b.questionCount ?? 0} Questions</span>
                    </div>
                    <h3 style="font-size:1.2rem; margin-bottom:4px; color:var(--text-primary);">${E.escapeHtml(b.title)}</h3>
                    <p style="font-size:0.84rem; color:var(--text-secondary);">${E.escapeHtml(b.description || 'Tap to view & manage questions')}</p>
                  </div>
                  <div style="display:flex; justify-content:space-between; align-items:center; padding-top:10px; border-top:2px solid var(--border-soft); font-size:0.8rem; font-weight:700; color:var(--sky);">
                    <span>${b.visibility === 'public' ? 'Public Bank' : 'Private Bank'}</span>
                    <span>Open Questions →</span>
                  </div>
                </button>
              `).join('')}
            </div>
          ` : '<p style="color:var(--text-sub);">No banks yet. Create one or import a paper.</p>'}
        </div>
      ` : `
        <div class="game-card">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:12px;">
            <div style="display:flex; align-items:center; gap:12px; flex-wrap:wrap;">
              <button type="button" class="btn-party btn-party-subtle btn-tier-sm" onclick="state.selectedBankId=null; renderBanksRepo();">← All Banks</button>
              <div>
                <h3 style="font-size:1.25rem;">${E.escapeHtml(activeBank.title)}</h3>
                <p style="font-size:0.84rem; color:var(--text-sub);">${E.escapeHtml(activeBank.subject)} · ${allQs.length} questions loaded · ${activeBank.visibility === 'public' ? 'Public' : 'Private'}</p>
              </div>
            </div>
            <div style="display:flex; gap:6px; flex-wrap:wrap;">
              <button class="btn-arcade btn-arcade-emerald btn-sm-arcade" onclick="openQuestionEditorModal(null)">+ Add Question</button>
              <button class="btn-arcade btn-arcade-gold btn-sm-arcade" onclick="autoSortActiveBankDifficulty()">✨ Sort Easy/Med/Hard</button>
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
                ${E.sanitizeImageDataUrl(q.cropDataUrl) ? `<img src="${E.sanitizeImageDataUrl(q.cropDataUrl)}" class="crop-thumb" style="margin-bottom:10px;" alt="Question figure">` : ''}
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
      `}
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
      <div class="qp-grid-2" style="margin-bottom:12px;">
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

      <div class="qp-grid-3" style="margin-bottom:12px;">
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
    const easyCount = state.reviewDrafts.filter(d => d.difficulty === 'easy').length;
    const medCount = state.reviewDrafts.filter(d => d.difficulty === 'medium').length;
    const hardCount = state.reviewDrafts.filter(d => d.difficulty === 'hard').length;
    const filteredDrafts = state.reviewDrafts.filter(d => {
      if (state.reviewFilter === 'pending') return d.status === 'pending';
      if (state.reviewFilter === 'approved') return d.status === 'approved';
      if (state.reviewFilter === 'warnings') return (d.warnings || []).length > 0;
      if (['easy', 'medium', 'hard'].includes(state.reviewFilter)) return d.difficulty === state.reviewFilter;
      return true;
    });

    wrap.innerHTML = `
      <div class="game-card tb-frame">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:14px;">
          <div>
            <span class="aaa-kicker">MCQ-ONLY IMPORTER</span>
            <h2 style="font-size:1.45rem; margin-top:6px;">Universal MCQ Question Bank Import</h2>
            <p style="font-size:0.86rem; color:var(--text-sub);">Upload PDFs, Word (.docx), images, CSV, or JSON. Automatically extracts <strong>only MCQ questions</strong>—or generate MCQs from study notes with zero API keys!</p>
          </div>
          <div style="display:flex; gap:8px;">
            <button type="button" class="btn-party ${state.importMode==='exact'?'btn-party-sky':'btn-party-subtle'} btn-tier-sm" onclick="state.importMode='exact'; renderImporterView();">MCQ Extractor</button>
            <button type="button" class="btn-party btn-party-gold btn-tier-sm" onclick="navigateTo('banks','ai')">Notes-to-Quiz Studio</button>
          </div>
        </div>

        <div class="import-dropzone" onclick="document.getElementById('multiFileUploadInput').click()" ondragover="event.preventDefault(); this.classList.add('is-dragover')" ondragleave="this.classList.remove('is-dragover')" ondrop="event.preventDefault(); this.classList.remove('is-dragover'); handleImportFiles(event.dataTransfer.files)">
          <input type="file" id="multiFileUploadInput" multiple accept=".pdf,.docx,.png,.jpg,.jpeg,.webp,.txt,.csv,.json,.doc" style="display:none;" onchange="handleImportFiles(this.files); this.value='';">
          <span class="aaa-kicker">MULTI-FILE UPLOAD</span>
          <h3 style="font-size:1.25rem; margin:2px 0;">Drop Question Papers or Study Notes Here</h3>
          <p style="font-size:0.84rem; color:var(--text-sub); max-width:560px;">Extracts true MCQs (PDF, DOCX, Images OCR, CSV, JSON). Study notes without MCQs can be turned into MCQs locally without any API key!</p>
          <button type="button" class="btn-party btn-party-coral btn-tier-sm" style="margin-top:6px;" onclick="event.stopPropagation(); document.getElementById('multiFileUploadInput').click();">SELECT FILES TO UPLOAD</button>
        </div>

        <div style="display:flex; gap:10px; flex-wrap:wrap; align-items:center; margin-top:12px;">
          <label style="display:inline-flex; align-items:center; gap:8px; font-size:0.84rem; font-weight:700;">
            <span>Reader:</span>
            <select id="impOcrMode" class="arcade-select" style="width:auto; min-width:215px; padding:7px 10px;" onchange="setImporterOcrMode(this.value)">
              ${(() => {
                const curMode = getImporterOcrMode();
                return `
                  <option value="auto" ${curMode==='auto'?'selected':''}>Auto (AI Vision → Local OCR)</option>
                  <option value="vision" ${curMode==='vision'?'selected':''}>AI Vision First (Best Accuracy)</option>
                  <option value="local" ${curMode==='local'?'selected':''}>Offline / Local OCR Only</option>
                  <option value="off" ${curMode==='off'?'selected':''}>Digital Text Only (No OCR)</option>`;
              })()}
            </select>
          </label>
          <input id="impDefSubj" class="arcade-input" style="flex:1 1 180px; min-width:160px; padding:7px 10px;" placeholder="Default Subject (optional)">
          <input id="impDefTopic" class="arcade-input" style="flex:1 1 180px; min-width:160px; padding:7px 10px;" placeholder="Default Topic (optional)">
        </div>

        ${(() => {
          const aiCfg = AI.loadAiConfig();
          const hasAnyAi = aiCfg.provider !== 'none';
          const hasRawFiles = state.importFiles.some(f => f.rawText && f.rawText.trim().length > 20);
          return `
            <div style="margin-top:14px; padding:14px 16px; border:2px solid var(--border-soft); border-radius:var(--radius-input); background:var(--surface-subtle); display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
              <div>
                <div class="aaa-kicker">${hasAnyAi ? `AI CONNECTED · ${E.escapeHtml(aiCfg.provider.toUpperCase())}` : 'ZERO-KEY SMART GENERATOR'}</div>
                <div style="font-size:0.84rem; color:var(--text-sub); margin-top:4px;">
                  ${hasRawFiles
                    ? 'Want more questions from uploaded lecture-note PDFs? Generate MCQs right here—no API key required!'
                    : 'Upload PDFs or lecture notes above to generate extra MCQs automatically (zero API keys needed).'}
                </div>
              </div>
              <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
                ${hasRawFiles ? `
                  <button type="button" class="btn-party btn-party-mint btn-tier-sm" onclick="runGeminiImportPass('generate')">⚡ Generate MCQs From Notes (No Key Needed)</button>
                  ${hasAnyAi ? `<button type="button" class="btn-party btn-party-sky btn-tier-sm" onclick="runGeminiImportPass('extract')">AI: Extract Missed MCQs</button>` : ''}
                ` : `<button type="button" class="btn-party btn-party-subtle btn-tier-sm" onclick="navigateTo('quizzes','manual')">✍️ Or Type Quiz Manually</button>`}
              </div>
            </div>`;
        })()}

        ${state.importFiles.length ? `
          <div style="margin-top:16px; display:flex; flex-direction:column; gap:10px;">
            ${state.importFiles.map((f, fIdx) => `
              <div class="game-card" style="background:var(--bg-inset); padding:12px 14px;">
                <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:6px;">
                  <strong>${E.escapeHtml(f.name)} <small style="color:var(--text-sub);">(${E.escapeHtml(f.stage || f.status)})</small></strong>
                  <div style="display:flex; gap:6px; flex-wrap:wrap; align-items:center;">
                    ${f.sourceSummary ? `<span class="game-pill pill-neutral" style="font-size:0.7rem;">${E.escapeHtml(f.sourceSummary)}</span>` : ''}
                    ${(f.status === 'done' && f._file && /\.(pdf|png|jpe?g|webp)$/i.test(f.name || '')) ? `<button type="button" class="btn-tier-3" style="min-height:28px; padding:2px 10px; font-size:0.72rem;" onclick="rereadFileWithVision(${fIdx})">✨ Re-read w/ AI Vision</button>` : ''}
                    <span class="game-pill ${f.status==='error'?'pill-live':f.status==='done'?'pill-practice':'pill-exam'}">${f.status === 'done' ? `${f.extractedCount} Qs` : f.status}</span>
                  </div>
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
              <button class="btn-party btn-party-sky btn-tier-sm" onclick="openAddImportedDraftModal()">+ Add Question</button>
              <button class="btn-arcade btn-arcade-gold btn-sm-arcade" onclick="autoSortDraftsDifficulty()">✨ AI Sort Easy/Med/Hard</button>
              <button class="btn-arcade btn-arcade-emerald btn-sm-arcade" onclick="approveAllCleanDrafts()">✓ Approve All With Keys</button>
              <button class="btn-arcade btn-arcade-surface btn-sm-arcade" onclick="state.reviewDrafts=[]; state.importFiles=[]; renderImporterView();">Clear Queue</button>
            </div>
          </div>

          <div class="game-card" style="margin-bottom:14px; background:var(--bg-elevated);">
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

          <div class="arena-subtabs" style="margin-bottom:14px;">
            <button class="arena-subtab-btn ${state.reviewFilter==='all'?'active':''}" onclick="state.reviewFilter='all'; renderImporterView();">All (${state.reviewDrafts.length})</button>
            <button class="arena-subtab-btn ${state.reviewFilter==='pending'?'active':''}" onclick="state.reviewFilter='pending'; renderImporterView();">Pending (${pendingCount})</button>
            <button class="arena-subtab-btn ${state.reviewFilter==='easy'?'active':''}" onclick="state.reviewFilter='easy'; renderImporterView();">Easy (${easyCount})</button>
            <button class="arena-subtab-btn ${state.reviewFilter==='medium'?'active':''}" onclick="state.reviewFilter='medium'; renderImporterView();">Medium (${medCount})</button>
            <button class="arena-subtab-btn ${state.reviewFilter==='hard'?'active':''}" onclick="state.reviewFilter='hard'; renderImporterView();">Hard (${hardCount})</button>
            <button class="arena-subtab-btn ${state.reviewFilter==='warnings'?'active':''}" onclick="state.reviewFilter='warnings'; renderImporterView();">⚠ Warnings (${state.reviewDrafts.filter(d => (d.warnings || []).length > 0).length})</button>
            <button class="arena-subtab-btn ${state.reviewFilter==='approved'?'active':''}" onclick="state.reviewFilter='approved'; renderImporterView();">✓ Approved (${approvedCount})</button>
          </div>
          ${(() => {
            const dupNums = Array.from(new Set(
              state.reviewDrafts
                .filter(d => (d.warnings || []).includes('duplicate_question_number') && d.questionNumber != null)
                .map(d => d.questionNumber)
            )).sort((a, b) => a - b);
            if (!dupNums.length) return '';
            return `<div class="game-pill pill-warn" style="display:inline-flex; margin-bottom:12px;">⚠ Duplicate question number(s) found in file: ${dupNums.map(n => `Q${n}`).join(', ')} — verify before approving.</div>`;
          })()}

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
                      <span class="game-pill ${d.difficulty==='hard'?'pill-live':d.difficulty==='easy'?'pill-practice':'pill-warn'}">${E.escapeHtml((d.difficulty || 'medium').toUpperCase())}</span>
                      <span class="game-pill pill-exam">Conf: ${Math.round((d.confidence || 0.8) * 100)}%</span>
                      ${d.autoAnswered ? `<span class="game-pill ${d.autoAnswerConfidence === 'low' ? 'pill-live' : 'pill-warn'}">${d.autoAnswerConfidence === 'low' ? '⚠ Low-Conf Guess (Check)' : `🤖 ${d.autoAnswerSource === 'gemini' ? 'Gemini AI' : d.autoAnswerSource === 'ai-70b' ? 'AI Solved (70B)' : d.autoAnswerSource === 'wikipedia' ? 'Wikipedia Solved' : 'Auto-Answered'} (Verify)`}</span>` : ''}
                      ${(d.warnings || []).map(w => {
                        const labels = {
                          duplicate_question_number: 'Duplicate Q# (verify)',
                          duplicate_content: 'Duplicate Question',
                          invalid_answer_key: 'Unmatched Answer Key',
                          missing_answer_key: 'Missing Answer Key',
                          low_confidence: 'Low Confidence',
                          unparsed_math: 'Check Math',
                          multi_column_uncertain: 'Check Columns',
                          vision_ocr_fallback: 'Vision Fallback → Local',
                          oversized_crop_stripped: 'Image Too Large'
                        };
                        return `<span class="game-pill pill-warn">⚠ ${E.escapeHtml(labels[w] || w)}</span>`;
                      }).join('')}
                    </div>
                    <div style="display:flex; gap:6px; flex-wrap:wrap;">
                      <a class="btn-arcade btn-arcade-surface btn-sm-arcade" style="text-decoration:none;" href="https://www.google.com/search?q=${encodeURIComponent(d.stemMd + ' ' + (d.options || []).map(o => o.textMd).join(' '))}" target="_blank" rel="noopener noreferrer">🔍 Google</a>
                      ${canCrop ? `<button class="btn-arcade btn-arcade-surface btn-sm-arcade" onclick="openDiagramCropper(${realIdx})">📐 Crop Diagram</button>` : ''}
                      <button class="btn-arcade btn-sm-arcade ${d.status==='approved'?'btn-arcade-emerald':'btn-arcade-surface'}" onclick="setDraftStatus(${realIdx},'approved')">✓ Approve</button>
                      <button class="btn-arcade btn-arcade-surface btn-sm-arcade" onclick="editDraftModal(${realIdx})">✏️ Edit</button>
                      <button class="btn-arcade btn-sm-arcade ${d.status==='rejected'?'btn-arcade-crimson':'btn-arcade-surface'}" onclick="setDraftStatus(${realIdx},'rejected')">✕ Reject</button>
                    </div>
                  </div>
                  <div style="font-size:0.96rem; margin-bottom:8px;">${E.renderMathHtml(d.stemMd)}</div>
                  ${E.sanitizeImageDataUrl(d.cropDataUrl) ? `<img src="${E.sanitizeImageDataUrl(d.cropDataUrl)}" class="crop-thumb" style="margin-bottom:8px;" alt="Cropped figure">` : ''}
                  ${d.options?.length ? `<div style="font-size:0.86rem; color:var(--text-sub);">${d.options.map((o, k) => `<span style="margin-right:14px;"><strong>${String.fromCharCode(65+k)})</strong> ${E.renderMathHtml(o.textMd, true)}</span>`).join('')}</div>` : ''}
                  <div style="font-size:0.84rem; margin-top:6px; font-weight:700; color:${d.answerKey ? 'var(--emerald)' : 'var(--gold)'};">
                    Answer Key: ${E.escapeHtml(formatAnswerKeySummary(d))}
                  </div>
                </div>`;
            }).join('')}
          </div>
        </div>` : ''}
    `;
  }

  function getImporterOcrMode() {
    try {
      const saved = localStorage.getItem('quizpilot_ocr_mode_v1');
      if (['auto', 'vision', 'local', 'off'].includes(saved)) return saved;
    } catch {}
    return 'auto';
  }

  function setImporterOcrMode(mode) {
    const clean = ['auto', 'vision', 'local', 'off'].includes(mode) ? mode : 'auto';
    try { localStorage.setItem('quizpilot_ocr_mode_v1', clean); } catch {}
    showToast(
      clean === 'vision' ? 'Reader set to AI Vision First (best accuracy).'
        : clean === 'local' ? 'Reader set to Offline / Local OCR only.'
        : clean === 'off' ? 'OCR disabled — digital text only.'
        : 'Reader set to Auto (AI Vision → Local OCR fallback).'
    );
  }

  function summarizePageSources(pageSources) {
    if (!Array.isArray(pageSources) || !pageSources.length) return '';
    const counts = { native: 0, vision: 0, tesseract: 0 };
    pageSources.forEach(p => {
      if (p?.source === 'vision') counts.vision++;
      else if (p?.source === 'tesseract') counts.tesseract++;
      else if (p?.source === 'native') counts.native++;
    });
    const parts = [];
    if (counts.vision) parts.push(`AI Vision ${counts.vision}p`);
    if (counts.tesseract) parts.push(`Local OCR ${counts.tesseract}p`);
    if (counts.native) parts.push(`Native ${counts.native}p`);
    return parts.join(' · ');
  }

  async function resolveVisionOcrRunner(ocrEngine) {
    if (ocrEngine === 'local' || ocrEngine === 'off') return null;
    if (typeof AI.hasVisionOcrAvailable !== 'function' || !AI.hasVisionOcrAvailable()) return null;
    const cfg = AI.loadAiConfig();
    if (cfg.provider === 'platform') {
      if (!state.user || state.user.isAnonymous) return null;
    } else if (!['ollama', 'platform'].includes(cfg.provider)) {
      const ok = await ensureExternalAiConsentIfNeeded();
      if (!ok) return null;
    }
    return payload => AI.transcribeImageWithVision(payload, cfg);
  }

  async function rereadFileWithVision(fileIdx) {
    const rec = state.importFiles[fileIdx];
    if (!rec || !rec._file) return showToast('Original file is no longer in memory — re-upload to re-read.');
    const visionOcrFn = await resolveVisionOcrRunner('vision');
    if (!visionOcrFn) {
      return showAppPrompt({
        title: 'AI Vision Unavailable',
        message: 'Sign in with a Creator account (Platform AI) or connect a Gemini / Groq / OpenAI key in AI Studio to use AI Vision OCR.'
      });
    }
    const defaultSubject = document.getElementById('impDefSubj')?.value.trim() || null;
    const defaultTopic = document.getElementById('impDefTopic')?.value.trim() || null;
    rec.status = 'processing';
    rec.progress = 10;
    rec.stage = 'Re-reading every page with AI Vision...';
    rec.error = null;
    renderImporterView();
    try {
      const res = await E.extractFileInBrowser(rec._file, {
        fileId: rec.fileId,
        ocrEngine: 'vision',
        forceOcrAllPages: true,
        visionOcrFn,
        defaultSubject,
        defaultTopic
      }, p => {
        rec.progress = Math.min(95, Math.round(p.progress || 0));
        rec.stage = p.stage;
        renderImporterView();
      });
      state.reviewDrafts = state.reviewDrafts.filter(d => d.sourceFileId !== rec.fileId);
      state.reviewDrafts.push(...res.drafts);
      rec.status = 'done';
      rec.progress = 100;
      rec.stage = `${res.pageCount} page(s) re-read`;
      rec.extractedCount = res.drafts.length;
      rec.rawText = res.rawText || '';
      rec.pagePreviews = res.pagePreviews || rec.pagePreviews || [];
      rec.sourceSummary = summarizePageSources(res.pageSources);
      renderImporterView();
      if ((res.warnings || []).includes('vision_ocr_fallback')) {
        showToast(`AI Vision hit a limit on ${rec.name} — used Local OCR fallback on those pages.`);
      } else {
        showToast(`AI Vision re-read complete: ${res.drafts.length} MCQ(s) extracted!`);
      }
    } catch (err) {
      rec.status = 'error';
      rec.progress = 100;
      rec.stage = 'Re-read failed';
      rec.error = err?.message || 'AI Vision re-read failed.';
      renderImporterView();
    }
  }

  async function handleImportFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    const ocrEngine = document.getElementById('impOcrMode')?.value || getImporterOcrMode();
    const visionOcrFn = await resolveVisionOcrRunner(ocrEngine);
    const ocrEnabled = ocrEngine !== 'off';
    const defaultSubject = document.getElementById('impDefSubj')?.value.trim() || null;
    const defaultTopic = document.getElementById('impDefTopic')?.value.trim() || null;

    let totalAutoAnswered = 0;
    for (const file of files) {
      const fileId = FB.genId('file');
      const rec = { fileId, name: file.name, status: 'processing', progress: 10, stage: 'Reading bytes...', extractedCount: 0, error: null, pagePreviews: [], sourceSummary: '', _file: file };
      state.importFiles.push(rec);
      renderImporterView();

      try {
        let lastRenderProgress = -10;
        let lastRenderAt = 0;
        const res = await E.extractFileInBrowser(file, {
          fileId,
          ocrEnabled,
          ocrEngine: (ocrEngine === 'vision' && !visionOcrFn) ? 'auto' : ocrEngine,
          visionOcrFn,
          defaultSubject,
          defaultTopic
        }, p => {
          rec.progress = Math.min(75, Math.round((p.progress || 0) * 0.75));
          rec.stage = p.stage === 'Complete' ? 'Parsed document · Checking answers...' : p.stage;
          const now = Date.now();
          if (p.progress >= 100 || p.progress - lastRenderProgress >= 8 || now - lastRenderAt >= 150) {
            lastRenderProgress = p.progress;
            lastRenderAt = now;
            renderImporterView();
          }
        });
        const hasMissingMcqKeys = () => res.drafts.some(
          d => d && Array.isArray(d.options) && d.options.length >= 2 && !d.answerKey
        );
        if (hasMissingMcqKeys() && typeof AI.autoAnswerMissingMcqKeysLocal === 'function') {
          const autoRes = AI.autoAnswerMissingMcqKeysLocal(res.drafts, res.rawText || '');
          totalAutoAnswered += autoRes.answeredCount || 0;
        }
        let aiSolved = 0;
        const needsAiOrWeb = () => res.drafts.some(
          d => d && Array.isArray(d.options) && d.options.length >= 2 && (!d.answerKey || (d.autoAnswered && d.autoAnswerConfidence === 'low'))
        );
        if (needsAiOrWeb() && typeof AI.autoAnswerMissingMcqKeysWithAI === 'function' && AI.loadAiConfig().provider !== 'none') {
          rec.stage = `AI solving answers (${res.drafts.length} Qs)...`;
          rec.progress = 78;
          renderImporterView();
          const aiRes = await AI.autoAnswerMissingMcqKeysWithAI(res.drafts, res.rawText || '', p => {
            rec.stage = `AI solving answers (${p.processed}/${p.total})...`;
            rec.progress = 78 + Math.round((p.processed / Math.max(1, p.total)) * 18);
            renderImporterView();
          });
          aiSolved = aiRes?.answeredCount || 0;
          if (aiSolved === 0 && aiRes?.error) {
            console.warn('Edge AI auto-answer fallback:', aiRes.error);
            showToast(`AI Proxy note: ${aiRes.error}`);
          }
        }
        if (aiSolved === 0 && needsAiOrWeb() && typeof AI.autoAnswerMissingMcqKeysWithWeb === 'function') {
          rec.stage = 'Checking Wikipedia for missing keys...';
          rec.progress = 96;
          renderImporterView();
          await AI.autoAnswerMissingMcqKeysWithWeb(res.drafts);
        }
        rec.status = 'done';
        rec.progress = 100;
        rec.stage = `${res.pageCount} page(s) parsed`;
        rec.extractedCount = res.drafts.length;
        rec.rawText = res.rawText || '';
        rec.pagePreviews = res.pagePreviews || [];
        rec.sourceSummary = summarizePageSources(res.pageSources);
        state.reviewDrafts.push(...res.drafts);
        if ((res.warnings || []).includes('vision_ocr_fallback')) {
          showToast(`AI Vision hit a limit on ${file.name} — switched seamlessly to hardened Local OCR for those pages.`);
        }
      } catch (err) {
        rec.status = 'error';
        rec.progress = 100;
        rec.stage = 'Failed';
        rec.error = err?.message || 'Could not parse file.';
      }
      renderImporterView();
    }
    if (state.reviewDrafts.length) {
      await autoSortDraftsDifficulty(true);
      if (totalAutoAnswered > 0) {
        showToast(`Auto-answered ${totalAutoAnswered} MCQ(s) missing answer keys — verify & approve!`);
      }
    }
  }

  function openAddImportedDraftModal() {
    openCustomModal(`
      <h2 style="font-size:1.3rem; margin-bottom:12px;">➕ Add Question to Import Queue</h2>
      <label class="field-label">Question Prompt</label>
      <textarea id="addImpStem" class="arcade-textarea" rows="3" style="margin-bottom:10px;" placeholder="Type your MCQ question..."></textarea>
      <div class="qp-grid-2" style="margin-bottom:10px;">
        <div>
          <label class="field-label">Difficulty</label>
          <select id="addImpDiff" class="arcade-select">
            <option value="easy">Easy</option>
            <option value="medium" selected>Medium</option>
            <option value="hard">Hard</option>
          </select>
        </div>
        <div>
          <label class="field-label">Topic</label>
          <input id="addImpTopic" class="arcade-input" value="General" placeholder="Topic">
        </div>
      </div>
      <label class="field-label">Options (A–D)</label>
      <input id="addImpOptA" class="arcade-input" style="margin-bottom:6px;" placeholder="Option A (required)">
      <input id="addImpOptB" class="arcade-input" style="margin-bottom:6px;" placeholder="Option B (required)">
      <input id="addImpOptC" class="arcade-input" style="margin-bottom:6px;" placeholder="Option C (optional)">
      <input id="addImpOptD" class="arcade-input" style="margin-bottom:10px;" placeholder="Option D (optional)">
      <label class="field-label">Correct Answer Letter</label>
      <select id="addImpCorrect" class="arcade-select" style="margin-bottom:10px;">
        <option value="a">A</option>
        <option value="b">B</option>
        <option value="c">C</option>
        <option value="d">D</option>
      </select>
      <label class="field-label">Explanation (Optional)</label>
      <input id="addImpExp" class="arcade-input" style="margin-bottom:14px;" placeholder="Brief explanation...">
      <button class="btn-party btn-party-mint" style="width:100%;" onclick="saveNewImportedDraft()">✓ Add &amp; Approve Question</button>
    `);
  }

  function saveNewImportedDraft() {
    const stem = document.getElementById('addImpStem')?.value.trim() || '';
    if (!stem) return showToast('Enter a question prompt.');
    const optTexts = [
      document.getElementById('addImpOptA')?.value.trim() || '',
      document.getElementById('addImpOptB')?.value.trim() || '',
      document.getElementById('addImpOptC')?.value.trim() || '',
      document.getElementById('addImpOptD')?.value.trim() || ''
    ];
    const letters = ['a', 'b', 'c', 'd'];
    const options = optTexts
      .map((t, i) => (t ? { id: letters[i], textMd: t } : null))
      .filter(Boolean);
    if (options.length < 2) return showToast('Fill at least 2 answer options.');
    const corr = document.getElementById('addImpCorrect')?.value || 'a';
    const validCorr = options.some(o => o.id === corr) ? corr : options[0].id;
    const draft = {
      tempId: `manual_imp_${Date.now()}`,
      sourceFileId: state.importFiles[0]?.fileId || 'manual_add',
      sourceFilename: state.importFiles[0]?.name || 'Manual Addition',
      sourcePage: 1,
      stimulusMd: null,
      cropDataUrl: null,
      type: 'single_mcq',
      stemMd: stem,
      options,
      answerKey: { type: 'single_mcq', correctOptionId: validCorr },
      shortAnswerRules: null,
      explanationMd: document.getElementById('addImpExp')?.value.trim() || null,
      difficulty: document.getElementById('addImpDiff')?.value || 'medium',
      subject: document.getElementById('impDefSubj')?.value.trim() || 'General',
      topic: document.getElementById('addImpTopic')?.value.trim() || 'General',
      marks: 1,
      negativeMarks: 0,
      extractionMode: 'manual',
      confidence: 1,
      warnings: [],
      status: 'approved'
    };
    state.reviewDrafts.unshift(draft);
    forceCloseModal();
    renderImporterView();
    showToast('Question added & approved in your import queue!');
  }

  function connectGeminiQuick(inputId) {
    const key = E.sanitizeInput(document.getElementById(inputId)?.value || '', 300);
    if (!key) return showToast('Paste your Google Gemini API key first.');
    AI.saveAiConfig({
      provider: 'gemini',
      model: 'gemini-2.5-flash',
      apiKey: key,
      ollamaUrl: 'http://localhost:11434',
      platformUrl: '',
      rememberKey: true
    });
    AI.grantExternalConsent();
    showToast('Google Gemini connected!');
    if (state.banksSubTab === 'import') renderImporterView();
    else renderAiStudioView();
  }

  async function runGeminiImportPass(mode = 'extract') {
    const cfg = AI.loadAiConfig();
    if (cfg.provider !== 'none' && !(await ensureExternalAiConsentIfNeeded())) return;
    const filesWithText = state.importFiles.filter(f => f.rawText && f.rawText.trim().length > 20);
    if (!filesWithText.length) return showToast('Upload PDF/DOCX/text files first.');
    const defaultSubject = document.getElementById('impDefSubj')?.value.trim() || 'General';
    const defaultTopic = document.getElementById('impDefTopic')?.value.trim() || 'General';
    const existingStems = state.reviewDrafts.map(d => d.stemMd);
    let added = 0;

    for (const f of filesWithText) {
      showToast(`${cfg.provider === 'none' ? 'Smart Note Synthesizer' : 'AI'} (${mode}) running on ${f.name}...`);
      try {
        const drafts = await AI.extractQuestionsWithGemini({
          rawText: f.rawText,
          sourceFilename: f.name,
          defaultSubject,
          defaultTopic,
          mode,
          existingStems
        });
        if (drafts.length) {
          state.reviewDrafts.push(...drafts);
          drafts.forEach(d => existingStems.push(d.stemMd));
          f.extractedCount = (f.extractedCount || 0) + drafts.length;
          added += drafts.length;
        }
      } catch (err) {
        showAppPrompt({ title: 'Generation Error', message: err?.message || `Failed on ${f.name}` });
        break;
      }
    }
    renderImporterView();
    showToast(added ? `Generated ${added} new MCQ(s) into Review Queue!` : 'No additional unique questions found.');
  }

  async function handleTestGemini() {
    const key = document.getElementById('aiCredInput')?.value.trim() || '';
    const model = document.getElementById('aiModelInput')?.value.trim() || 'gemini-2.5-flash';
    const res = await AI.testGeminiConnection(key, model);
    if (res.ok) showAppPrompt({ title: 'Gemini Connected!', message: `Verified Google Gemini model: ${res.model}` });
    else showAppPrompt({ title: 'Gemini Test Failed', message: res.error });
  }

  async function autoSortDraftsDifficulty(silent = false) {
    if (!state.reviewDrafts.length) return;
    if (!silent) showToast('Sorting uploaded questions into Easy / Medium / Hard...');
    const { results, source } = await AI.classifyQuestionsBatch(state.reviewDrafts);
    state.reviewDrafts.forEach((d, idx) => {
      const id = String(d.id || d.tempId || idx);
      const hit = results[id];
      if (hit) {
        d.difficulty = hit.difficulty || d.difficulty;
        if (hit.topic && (!d.topic || d.topic === 'General')) d.topic = hit.topic;
        d.difficultyReason = hit.difficultyReason || '';
        d.cognitiveLevel = hit.cognitiveLevel || '';
      }
    });
    renderImporterView();
    if (!silent) showToast(`Sorted ${state.reviewDrafts.length} questions (${source === 'local' ? 'Local Classifier' : source.toUpperCase()}).`);
  }

  async function autoSortActiveBankDifficulty() {
    const bank = state.workspace.banks.find(b => b.id === state.selectedBankId);
    const list = state.workspace.questionsByBank[state.selectedBankId] || [];
    if (!bank || !list.length) return showToast('Select a bank with questions first.');
    showToast('Classifying bank questions into Easy / Medium / Hard...');
    const { results, source } = await AI.classifyQuestionsBatch(list);
    const updated = [];
    list.forEach(q => {
      const hit = results[String(q.id)];
      if (hit) {
        q.difficulty = hit.difficulty || q.difficulty;
        if (hit.topic && (!q.topic || q.topic === 'General')) q.topic = hit.topic;
        updated.push(q);
      }
    });
    if (updated.length) {
      await FB.saveBankAndQuestions({ bank, questions: updated, uid: state.user?.uid || 'local', ownerName: state.profile.displayName });
    }
    renderBanksRepo();
    showToast(`Sorted ${updated.length} questions (${source === 'local' ? 'Local Classifier' : source.toUpperCase()}).`);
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
      <div class="qp-grid-2" style="margin-bottom:12px;">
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

  function showSavingBufferPrompt(title = 'Saving Approved Questions to Cloud...', message = 'Uploading your reviewed questions and updating bank metadata. Please wait.') {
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

  function hideSavingBufferPrompt() {
    const ov = document.getElementById('appPromptOverlay');
    if (!ov) return;
    ov.classList.remove('active');
    ov.setAttribute('aria-hidden', 'true');
  }

  function showSavedToCloudConfirmation({ savedCount, targetBankNames = [] }) {
    const uniqueBanks = [...new Set(targetBankNames.filter(Boolean))];
    const bankListHtml = uniqueBanks.length
      ? `<div style="margin:12px 0 18px; padding:10px 12px; border-radius:12px; background:var(--surface-soft, rgba(99,102,241,0.08)); border:1px solid var(--border-soft); text-align:left;">
          <div style="font-size:0.75rem; font-weight:700; text-transform:uppercase; letter-spacing:0.04em; color:var(--text-sub); margin-bottom:6px;">Target Question Bank${uniqueBanks.length > 1 ? 's' : ''}</div>
          <div style="display:flex; flex-wrap:wrap; gap:6px;">
            ${uniqueBanks.map(name => `<span class="badge-pill" style="font-size:0.82rem; padding:4px 10px;">🏦 ${E.escapeHtml(name)}</span>`).join('')}
          </div>
        </div>`
      : '';

    openCustomModal(`
      <div style="text-align:center;">
        <div style="font-size:2.2rem; margin-bottom:8px;" aria-hidden="true">✅</div>
        <h2 style="font-size:1.35rem; margin-bottom:6px;">Saved to Cloud!</h2>
        <p style="font-size:0.92rem; color:var(--text-sub); line-height:1.5; margin-bottom:4px;">
          Successfully saved <strong>${savedCount}</strong> approved question${savedCount === 1 ? '' : 's'} to Cloud Firestore.
        </p>
        ${bankListHtml}
        <div style="display:flex; gap:10px; justify-content:center; flex-wrap:wrap; margin-top:6px;">
          <button type="button" class="btn-tier-2" onclick="forceCloseModal()">Continue</button>
          <button type="button" class="btn-arcade btn-arcade-indigo" onclick="forceCloseModal(); navigateTo('banks', 'repo');">View Question Bank</button>
        </div>
      </div>
    `);
  }

  async function commitApprovedDraftsToBanks() {
    if (state._savingApprovedDrafts) return;
    const approved = state.reviewDrafts.filter(d => d.status === 'approved');
    if (!approved.length) return;
    const uid = state.user && !state.user.isAnonymous ? state.user.uid : 'local_creator';

    state._savingApprovedDrafts = true;
    showSavingBufferPrompt(
      `Saving ${approved.length} Approved Question${approved.length === 1 ? '' : 's'} to Cloud...`,
      'Uploading your reviewed questions and updating bank metadata. Please wait.'
    );

    const targetBankNames = [];
    const failedTempIds = new Set();
    let totalSavedCount = 0;
    let totalFailedCount = 0;
    let firstSaveError = '';
    try {
      if (state.orgMode === 'combined') {
        const selId = document.getElementById('impTargetBank')?.value || '__new__';
        let targetBank = state.workspace.banks.find(b => b.id === selId);
        if (!targetBank) {
          const title = document.getElementById('impNewBankTitle')?.value.trim() || `Imported Bank (${new Date().toLocaleDateString()})`;
          targetBank = await FB.saveBankAndQuestions({ bank: { title, subject: approved[0].subject || 'General', questionCount: approved.length }, questions: approved, uid, ownerName: state.profile.displayName });
          const savedQs = Array.isArray(targetBank._savedQuestions) ? targetBank._savedQuestions : approved;
          const failedQs = Array.isArray(targetBank._failedQuestions) ? targetBank._failedQuestions : [];
          totalSavedCount += savedQs.length;
          totalFailedCount += failedQs.length;
          failedQs.forEach(f => {
            if (f.tempId) failedTempIds.add(f.tempId);
            if (!firstSaveError && f.error) firstSaveError = f.error;
          });
          if (savedQs.length === 0 && approved.length > 0 && failedQs.length > 0) {
            throw new Error(firstSaveError || 'All questions failed cloud validation.');
          }
          state.workspace.banks.unshift(targetBank);
          state.workspace.questionsByBank[targetBank.id] = savedQs;
        } else {
          const existing = state.workspace.questionsByBank[targetBank.id] || await FB.loadBankQuestions(targetBank.id, uid);
          const updatedBank = await FB.saveBankAndQuestions({ bank: targetBank, questions: approved, uid, ownerName: state.profile.displayName });
          const savedQs = Array.isArray(updatedBank._savedQuestions) ? updatedBank._savedQuestions : approved;
          const failedQs = Array.isArray(updatedBank._failedQuestions) ? updatedBank._failedQuestions : [];
          totalSavedCount += savedQs.length;
          totalFailedCount += failedQs.length;
          failedQs.forEach(f => {
            if (f.tempId) failedTempIds.add(f.tempId);
            if (!firstSaveError && f.error) firstSaveError = f.error;
          });
          if (savedQs.length === 0 && approved.length > 0 && failedQs.length > 0) {
            throw new Error(firstSaveError || 'All questions failed cloud validation.');
          }
          const merged = [...savedQs, ...existing];
          targetBank.questionCount = updatedBank.questionCount ?? merged.length;
          state.workspace.questionsByBank[targetBank.id] = merged;
        }
        state.selectedBankId = targetBank.id;
        targetBankNames.push(targetBank.title);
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
          const savedQs = Array.isArray(newB._savedQuestions) ? newB._savedQuestions : qs;
          const failedQs = Array.isArray(newB._failedQuestions) ? newB._failedQuestions : [];
          totalSavedCount += savedQs.length;
          totalFailedCount += failedQs.length;
          failedQs.forEach(f => {
            if (f.tempId) failedTempIds.add(f.tempId);
            if (!firstSaveError && f.error) firstSaveError = f.error;
          });
          if (savedQs.length === 0 && qs.length > 0 && failedQs.length > 0) {
            throw new Error(firstSaveError || `All questions in ${cleanTitle} failed cloud validation.`);
          }
          state.workspace.banks.unshift(newB);
          state.workspace.questionsByBank[newB.id] = savedQs;
          state.selectedBankId = newB.id;
          targetBankNames.push(newB.title);
        }
      }

      await FB.logImportBatch({
        title: `Import ${new Date().toLocaleDateString()}`,
        mode: state.importMode,
        organizationMode: state.orgMode,
        files: state.importFiles.map(f => ({ filename: f.name, status: f.status, extractedCount: f.extractedCount, approvedCount: approved.filter(d => d.sourceFileId === f.fileId).length }))
      }, uid);

      state.reviewDrafts = state.reviewDrafts.filter(d => d.status !== 'approved' || (d.tempId && failedTempIds.has(d.tempId)));
      if (!state.reviewDrafts.length) state.importFiles = [];
      renderImporterView();
      hideSavingBufferPrompt();
      if (Sfx) Sfx.correct(2);
      showSavedToCloudConfirmation({ savedCount: totalSavedCount, targetBankNames });
      if (totalFailedCount > 0) {
        showToast(`Saved ${totalSavedCount} question(s); ${totalFailedCount} failed (${firstSaveError || 'check console'}) and stayed in review.`);
      } else {
        showToast(`Saved ${totalSavedCount} reviewed questions to Cloud Firestore!`);
      }
    } catch (err) {
      hideSavingBufferPrompt();
      console.error('commitApprovedDraftsToBanks error:', err);
      showToast(`Failed to save questions: ${err?.message || 'Cloud save error'}`);
    } finally {
      state._savingApprovedDrafts = false;
      hideSavingBufferPrompt();
    }
  }

  // ========================================================================
  // 7. Optional AI Studio View (`ai`)
  // ========================================================================
  function setAiStudioTab(tab) {
    state.aiStudioTab = tab;
    if (Sfx) Sfx.click();
    renderAiStudioView();
  }

  function renderAiStudioView() {
    const wrap = document.getElementById('banksSubContainer');
    if (!wrap) return;
    const cfg = AI.loadAiConfig();
    const cors = AI.getOllamaCorsInstructions();
    const banks = state.workspace.banks || [];
    const fetchResult = state.aiFetchResult || null;
    const activeTab = state.aiStudioTab || 'generate';
    const provLabel = cfg.provider === 'none'
      ? 'Local Zero-Cost Engine'
      : `${cfg.provider.toUpperCase()}${cfg.model ? ` · ${cfg.model}` : ''}`;

    wrap.innerHTML = `
      <div class="game-card ai-studio-shell">
        <div class="ai-studio-header">
          <div>
            <span class="aaa-kicker">OPTIONAL AI WORKSPACE · ZERO-COST FIRST</span>
            <h2 style="font-size:1.55rem; margin-top:4px;">✨ AI Studio</h2>
            <p style="font-size:0.86rem; color:var(--text-sub); margin-top:2px;">Generate draft questions, smart-fetch by difficulty from your files, or audit existing banks.</p>
          </div>
          <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
            <span class="game-pill ${cfg.provider === 'none' ? 'pill-neutral' : 'pill-practice'}">● ${E.escapeHtml(provLabel)}</span>
            <button type="button" class="btn-aaa btn-aaa-ghost btn-sm-aaa" onclick="setAiStudioTab('provider')">⚙ Provider Settings</button>
          </div>
        </div>

        <div class="ai-studio-tabs" role="tablist" aria-label="AI Studio Tools">
          <button type="button" role="tab" aria-selected="${activeTab === 'generate'}" class="ai-studio-tab ${activeTab === 'generate' ? 'active' : ''}" onclick="setAiStudioTab('generate')">
            <span>🪄 Generate Questions</span>
            <small>Topic or notes → Review Queue</small>
          </button>
          <button type="button" role="tab" aria-selected="${activeTab === 'fetch'}" class="ai-studio-tab ${activeTab === 'fetch' ? 'active' : ''}" onclick="setAiStudioTab('fetch')">
            <span>🎯 Smart Fetch</span>
            <small>Pull Easy / Med / Hard sets</small>
          </button>
          <button type="button" role="tab" aria-selected="${activeTab === 'audit'}" class="ai-studio-tab ${activeTab === 'audit' ? 'active' : ''}" onclick="setAiStudioTab('audit')">
            <span>🔬 Audit Bank</span>
            <small>Check clarity &amp; explanations</small>
          </button>
          <button type="button" role="tab" aria-selected="${activeTab === 'provider'}" class="ai-studio-tab ${activeTab === 'provider' ? 'active' : ''}" onclick="setAiStudioTab('provider')">
            <span>⚙ AI Provider</span>
            <small>Proxy, BYOK, or Ollama</small>
          </button>
        </div>
      </div>

      ${activeTab === 'generate' ? `
        <div class="game-card">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:14px;">
            <div>
              <h3 style="font-size:1.3rem;">🪄 Generate Draft Questions</h3>
              <p style="font-size:0.84rem; color:var(--text-sub);">All generated drafts go to your Mandatory Review Queue before entering any bank.</p>
            </div>
            ${state.reviewDrafts.length ? `<button type="button" class="btn-aaa btn-aaa-ghost btn-sm-aaa" onclick="navigateTo('banks','import')">📥 Review Queue (${state.reviewDrafts.length})</button>` : ''}
          </div>

          <div class="ai-form-grid">
            <div>
              <label class="field-label">Topic</label>
              <input id="aiGenTopic" class="arcade-input" value="${E.escapeAttr(state.aiTopic)}" placeholder="e.g. Newton's Laws of Motion">
            </div>
            <div>
              <label class="field-label">Subject</label>
              <input id="aiGenSubj" class="arcade-input" value="${E.escapeAttr(state.aiSubject)}" placeholder="Physics / CS">
            </div>
            <div>
              <label class="field-label">Difficulty</label>
              <select id="aiGenDiff" class="arcade-select">
                <option value="easy" ${state.aiDifficulty === 'easy' ? 'selected' : ''}>Easy</option>
                <option value="medium" ${state.aiDifficulty === 'medium' ? 'selected' : ''}>Medium</option>
                <option value="hard" ${state.aiDifficulty === 'hard' ? 'selected' : ''}>Hard</option>
              </select>
            </div>
            <div>
              <label class="field-label">Count</label>
              <input id="aiGenCount" type="number" min="1" max="20" class="arcade-input" value="${state.aiDraftsCount}">
            </div>
          </div>

          <div style="margin:12px 0;">
            <label class="field-label">Question Types</label>
            <div style="display:flex; gap:14px; flex-wrap:wrap; font-size:0.86rem;">
              <label style="display:inline-flex; align-items:center; gap:6px;"><input type="checkbox" class="ai-type-chk" value="single_mcq" checked> Single MCQ</label>
              <label style="display:inline-flex; align-items:center; gap:6px;"><input type="checkbox" class="ai-type-chk" value="multi_mcq"> Multi MCQ</label>
              <label style="display:inline-flex; align-items:center; gap:6px;"><input type="checkbox" class="ai-type-chk" value="true_false" checked> True / False</label>
              <label style="display:inline-flex; align-items:center; gap:6px;"><input type="checkbox" class="ai-type-chk" value="short_answer" checked> Short Answer</label>
            </div>
          </div>

          <div class="ai-upload-box">
            <input type="file" id="aiStudioFileInput" multiple accept=".pdf,.docx,.txt,.csv,.json,.png,.jpg,.jpeg,.webp" style="display:none;" onchange="handleAiStudioFileUpload(this.files); this.value='';">
            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
              <div>
                <strong style="font-size:0.92rem;">Upload Study Material / Question Paper</strong>
                <div style="font-size:0.8rem; color:var(--text-sub);">Supports PDF, DOCX, TXT, CSV, JSON, PNG, JPG — extracted directly in your browser.</div>
              </div>
              <div style="display:flex; gap:8px; flex-wrap:wrap;">
                <button type="button" class="btn-aaa btn-aaa-primary btn-sm-aaa" onclick="document.getElementById('aiStudioFileInput').click()">Upload Files</button>
                ${state.aiUploadedFiles?.length ? `<button type="button" class="btn-aaa btn-aaa-ghost btn-sm-aaa" onclick="clearAiUploadedFiles()">Clear Files</button>` : ''}
              </div>
            </div>
            ${state.aiUploadedFiles?.length ? `
              <div style="display:flex; gap:8px; flex-wrap:wrap; margin-top:10px;">
                ${state.aiUploadedFiles.map(f => `<span class="game-pill pill-practice">${E.escapeHtml(f.name)} · ${f.draftCount} Qs / ${f.chars} chars</span>`).join('')}
              </div>` : ''}
          </div>

          <label class="field-label" style="margin-top:12px;">Source Text / Notes (Auto-filled from uploaded files or paste manually)</label>
          <textarea id="aiGenSource" class="arcade-textarea" rows="4" placeholder="Paste lecture notes, syllabus, or upload a file above...">${E.escapeHtml(state.aiSourceText)}</textarea>

          <div style="display:flex; justify-content:flex-end; gap:10px; margin-top:14px; flex-wrap:wrap;">
            ${cfg.provider === 'none' ? `<span class="game-pill pill-practice">✓ Zero-Key Local Generator Ready</span>` : ''}
            <button type="button" class="btn-party btn-party-coral" onclick="handleGenerateQuestionsAI()">⚡ Generate Drafts → Review Queue</button>
          </div>
        </div>
      ` : activeTab === 'fetch' ? `
        <div class="game-card surface-3d">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:12px;">
            <div>
              <h3 style="font-size:1.3rem;">Smart Fetch Questions From Your Files</h3>
              <p style="font-size:0.84rem; color:var(--text-sub);">Upload a file here or pick an existing Bank/Queue, then pull exact Easy / Medium / Hard counts.</p>
            </div>
            <input type="file" id="aiFetchFileInput" multiple accept=".pdf,.docx,.txt,.csv,.json,.png,.jpg,.jpeg,.webp" style="display:none;" onchange="handleAiStudioFileUpload(this.files); this.value='';">
            <button type="button" class="btn-aaa btn-aaa-ghost btn-sm-aaa" onclick="document.getElementById('aiFetchFileInput').click()">+ Upload File</button>
          </div>

          <div class="ai-fetch-top-grid">
            <div>
              <label class="field-label">Requirement / Focus</label>
              <input id="aiFetchReq" class="arcade-input" value="${E.escapeAttr(state.aiFetchReq || '')}" placeholder="e.g. Kinematics numericals and conceptual MCQs">
            </div>
            <div>
              <label class="field-label">Question Source</label>
              <select id="aiFetchSource" class="arcade-select">
                <option value="__drafts__">Uploaded Review Queue (${state.reviewDrafts.length} Qs)</option>
                ${banks.map(b => `<option value="${E.escapeAttr(b.id)}">Bank: ${E.escapeHtml(b.title)} (${b.questionCount || 0})</option>`).join('')}
              </select>
            </div>
          </div>

          <div class="ai-form-grid" style="margin-bottom:14px;">
            <div><label class="field-label">Easy Count</label><input id="aiFetchEasy" type="number" min="0" max="50" class="arcade-input" value="${state.aiFetchEasy ?? 3}"></div>
            <div><label class="field-label">Medium Count</label><input id="aiFetchMed" type="number" min="0" max="50" class="arcade-input" value="${state.aiFetchMed ?? 4}"></div>
            <div><label class="field-label">Hard Count</label><input id="aiFetchHard" type="number" min="0" max="50" class="arcade-input" value="${state.aiFetchHard ?? 2}"></div>
            <div style="display:flex; align-items:flex-end;"><button type="button" class="btn-aaa btn-aaa-gold" style="width:100%;" onclick="handleSmartFetchQuestions()">🎯 Fetch Matches</button></div>
          </div>

          ${fetchResult ? `
            <div style="padding:14px; border-radius:12px; background:var(--bg-inset); border:var(--glass-border);">
              <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:10px;">
                <div>
                  <strong>Found ${fetchResult.selected.length} matching question(s)</strong>
                  <span class="game-pill pill-neutral" style="margin-left:6px;">${E.escapeHtml(fetchResult.source || 'local')}</span>
                  <div style="font-size:0.82rem; color:var(--gold); margin-top:4px;">${E.escapeHtml(fetchResult.gapReport || '')}</div>
                </div>
                ${fetchResult.selected.length ? `<button type="button" class="btn-aaa btn-aaa-emerald btn-sm-aaa" onclick="launchQuizBuilderWithFetched()">⚡ Build Quiz From Fetched</button>` : ''}
              </div>
              <div style="display:flex; flex-direction:column; gap:6px; max-height:260px; overflow-y:auto;">
                ${fetchResult.selected.map((q, i) => `
                  <div style="padding:8px 10px; border-radius:8px; background:rgba(255,255,255,0.03); font-size:0.84rem; display:flex; justify-content:space-between; gap:8px;">
                    <span><strong>#${i+1} [${E.escapeHtml((q.difficulty || 'medium').toUpperCase())}]</strong> ${E.escapeHtml(String(q.stemMd || '').slice(0, 110))}</span>
                    <span style="color:var(--text-sub); white-space:nowrap;">${E.escapeHtml(fetchResult.matchReasons?.[q.id || q.tempId] || '')}</span>
                  </div>`).join('')}
              </div>
            </div>` : ''}
        </div>
      ` : activeTab === 'audit' ? `
        <div class="game-card">
          <h3 style="font-size:1.3rem; margin-bottom:4px;">🔬 Audit Bank &amp; Apply Explanations</h3>
          <p style="font-size:0.84rem; color:var(--text-sub); margin-bottom:14px;">Detect ambiguous phrasing, verify suggested difficulty, and apply missing explanations.</p>
          <div style="display:flex; gap:10px; flex-wrap:wrap; align-items:center;">
            <select id="aiAuditBankSelect" class="arcade-select" style="flex:1 1 260px;" onchange="state.selectedBankId=this.value;">
              <option value="">-- Choose Question Bank --</option>
              ${banks.map(b => `<option value="${E.escapeAttr(b.id)}" ${b.id === state.selectedBankId ? 'selected' : ''}>${E.escapeHtml(b.title)} (${b.questionCount || 0})</option>`).join('')}
            </select>
            <button type="button" class="btn-aaa btn-aaa-emerald" onclick="handleAuditActiveBankAI()">🔍 Audit Selected Bank</button>
          </div>
          ${state.aiAuditResults ? `
            <div style="margin-top:14px; display:flex; flex-direction:column; gap:8px; max-height:320px; overflow-y:auto;">
              ${state.aiAuditResults.map((r, rIdx) => `
                <div style="padding:12px; border-radius:10px; background:var(--bg-inset); border:var(--glass-border); font-size:0.86rem;">
                  <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
                    <span class="game-pill ${r.ambiguous ? 'pill-warn' : 'pill-practice'}">${r.ambiguous ? '⚠ Ambiguity Flag' : '✓ Clear'} · ${E.escapeHtml(r.suggestedDifficulty || 'medium')}</span>
                    <button type="button" class="btn-aaa btn-aaa-ghost btn-sm-aaa" onclick="applyAuditFixToQuestion(${rIdx})">Apply Fix</button>
                  </div>
                  <div style="margin-top:6px; color:var(--text-sub);">${E.escapeHtml(r.ambiguityNote || r.explanationMd || '')}</div>
                </div>`).join('')}
            </div>` : ''}
        </div>
      ` : `
        <div class="game-card">
          <h3 style="font-size:1.3rem; margin-bottom:4px;">⚙ AI Provider &amp; Keys</h3>
          <p style="font-size:0.84rem; color:var(--text-sub); margin-bottom:14px;">Use the free Local Engine, connect a Cloudflare Worker Owner Proxy, add your own BYOK key (browser-only), or run Local Ollama.</p>

          <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(210px, 1fr)); gap:10px; margin-bottom:14px;">
            <div>
              <label class="field-label">AI Provider</label>
              <select id="aiProvSelect" class="arcade-select" onchange="onAiProvChange()">
                <option value="gemini" ${cfg.provider === 'gemini' ? 'selected' : ''}>Google Gemini (Recommended · BYOK)</option>
                <option value="none" ${cfg.provider === 'none' ? 'selected' : ''}>Local Zero-Cost Engine (No Key)</option>
                <option value="platform" ${cfg.provider === 'platform' ? 'selected' : ''}>QuizPilot Platform Proxy (Owner AI)</option>
                <option value="openai" ${cfg.provider === 'openai' ? 'selected' : ''}>OpenAI (BYOK)</option>
                <option value="groq" ${cfg.provider === 'groq' ? 'selected' : ''}>Groq Free Tier (BYOK)</option>
                <option value="openrouter" ${cfg.provider === 'openrouter' ? 'selected' : ''}>OpenRouter (BYOK)</option>
                <option value="ollama" ${cfg.provider === 'ollama' ? 'selected' : ''}>Local Ollama (Offline / Zero Cost)</option>
              </select>
            </div>
            <div>
              <label class="field-label">Model (Optional)</label>
              <input id="aiModelInput" class="arcade-input" value="${E.escapeAttr(cfg.model)}" placeholder="e.g. gemini-2.5-flash / llama3.2">
            </div>
            <div id="aiKeyCol">
              <label class="field-label" id="aiCredLabel">${cfg.provider === 'platform' ? 'Cloudflare Worker URL' : cfg.provider === 'ollama' ? 'Ollama Base URL' : 'BYOK API Key'}</label>
              <input id="aiCredInput" type="${cfg.provider === 'ollama' || cfg.provider === 'platform' ? 'text' : 'password'}" class="arcade-input" value="${E.escapeAttr(cfg.provider === 'platform' ? cfg.platformUrl : cfg.provider === 'ollama' ? cfg.ollamaUrl : cfg.apiKey)}" placeholder="${cfg.provider === 'platform' ? 'https://quizpilot-ai-proxy.example.workers.dev' : cfg.provider === 'ollama' ? 'http://localhost:11434' : 'Paste API key (browser only)'}">
            </div>
          </div>

          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
            <label style="font-size:0.84rem; display:inline-flex; align-items:center; gap:6px;"><input type="checkbox" id="aiRememberChk" ${cfg.rememberKey ? 'checked' : ''}> Remember key in localStorage (otherwise session-only)</label>
            <div style="display:flex; gap:8px; flex-wrap:wrap;">
              <button id="aiTestGeminiBtn" class="btn-tier-2 btn-tier-sm" style="display:${cfg.provider === 'gemini' ? 'inline-flex' : 'none'};" onclick="handleTestGemini()">TEST GEMINI KEY</button>
              <button id="aiTestProxyBtn" class="btn-aaa btn-aaa-ghost btn-sm-aaa" style="display:${cfg.provider === 'platform' ? 'inline-flex' : 'none'};" onclick="handleTestPlatformProxy()">🔌 Test Proxy</button>
              <button id="aiTestOllamaBtn" class="btn-aaa btn-aaa-ghost btn-sm-aaa" style="display:${cfg.provider === 'ollama' ? 'inline-flex' : 'none'};" onclick="handleTestOllama()">🔌 Test Ollama</button>
              <button class="btn-aaa btn-aaa-gold btn-sm-aaa" onclick="handleSaveAiConfig()">SAVE PROVIDER</button>
              ${cfg.provider !== 'none' ? `<button class="btn-aaa btn-aaa-crimson btn-sm-aaa" onclick="AI.disconnectAiProvider(); renderAiStudioView(); showToast('AI disconnected.');">Disconnect</button>` : ''}
            </div>
          </div>

          ${cfg.provider === 'ollama' ? `
            <div style="margin-top:14px; padding:12px; border-radius:12px; background:var(--bg-inset); font-size:0.82rem; color:var(--text-sub);">
              <strong>Browser Ollama CORS Setup:</strong> Run <code>${E.escapeHtml(cors.windows)}</code> (PowerShell) or <code>${E.escapeHtml(cors.linux)}</code> so Ollama allows requests from <code>${E.escapeHtml(cors.origin)}</code>.
            </div>` : ''}
        </div>
      `}
    `;
  }

  function onAiProvChange() {
    const prov = document.getElementById('aiProvSelect')?.value || 'none';
    const isOllama = prov === 'ollama';
    const isPlatform = prov === 'platform';
    const lbl = document.getElementById('aiCredLabel');
    const cred = document.getElementById('aiCredInput');
    const oBtn = document.getElementById('aiTestOllamaBtn');
    const pBtn = document.getElementById('aiTestProxyBtn');
    const gBtn = document.getElementById('aiTestGeminiBtn');
    if (lbl) lbl.textContent = isPlatform ? 'Cloudflare Worker URL' : isOllama ? 'Ollama Base URL' : 'BYOK API Key';
    if (cred) {
      cred.type = (isOllama || isPlatform) ? 'text' : 'password';
      cred.placeholder = isPlatform ? 'https://quizpilot-ai-proxy.example.workers.dev' : isOllama ? 'http://localhost:11434' : 'Paste API key (stays in browser)';
    }
    if (oBtn) oBtn.style.display = isOllama ? 'inline-flex' : 'none';
    if (pBtn) pBtn.style.display = isPlatform ? 'inline-flex' : 'none';
    if (gBtn) gBtn.style.display = prov === 'gemini' ? 'inline-flex' : 'none';
  }

  function handleSaveAiConfig() {
    const prov = document.getElementById('aiProvSelect').value;
    const model = E.sanitizeInput(document.getElementById('aiModelInput').value, 80);
    const cred = E.sanitizeInput(document.getElementById('aiCredInput').value, 300);
    const rememberKey = document.getElementById('aiRememberChk').checked;
    AI.saveAiConfig({
      provider: prov,
      model,
      apiKey: (prov === 'ollama' || prov === 'platform') ? '' : cred,
      ollamaUrl: prov === 'ollama' ? cred : 'http://localhost:11434',
      platformUrl: prov === 'platform' ? cred : '',
      rememberKey
    });
    renderAiStudioView();
    showToast(prov === 'none' ? 'Local zero-cost classifier active.' : `Saved ${prov.toUpperCase()} configuration.`);
  }

  async function handleTestPlatformProxy() {
    const url = document.getElementById('aiCredInput')?.value.trim() || '';
    const res = await AI.testPlatformProxy(url);
    if (res.ok) showAppPrompt({ title: 'Platform AI Proxy Online!', message: `Configured providers on server: Gemini=${res.providers.gemini ? 'YES' : 'NO'}, Groq=${res.providers.groq ? 'YES' : 'NO'}` });
    else showAppPrompt({ title: 'Proxy Connection Failed', message: res.error });
  }

  async function handleAiStudioFileUpload(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    showToast(`Extracting ${files.length} file(s) in browser...`);
    const extractedChunks = [];
    const newDrafts = [];
    for (const file of files) {
      try {
        const res = await E.extractFileInBrowser(file, {});
        const drafts = (res.drafts || []).map(d => ({ ...d, status: 'pending' }));
        if (drafts.length) newDrafts.push(...drafts);
        const text = String(res.rawText || drafts.map(d => d.stemMd).join('\n') || '').trim();
        if (text) extractedChunks.push(`--- ${file.name} ---\n${text}`);
        state.aiUploadedFiles.push({ name: file.name, chars: text.length, draftCount: drafts.length });
      } catch (err) {
        showToast(`Could not read ${file.name}: ${err?.message || 'Unsupported file'}`);
      }
    }
    if (newDrafts.length) {
      const { results } = await AI.classifyQuestionsBatch(newDrafts);
      newDrafts.forEach((d, idx) => {
        const hit = results[String(d.id || d.tempId || idx)];
        if (hit) {
          d.difficulty = hit.difficulty || d.difficulty;
          if (hit.topic && (!d.topic || d.topic === 'General')) d.topic = hit.topic;
        }
      });
      state.reviewDrafts.unshift(...newDrafts);
    }
    if (extractedChunks.length) {
      const merged = [state.aiSourceText, ...extractedChunks].filter(Boolean).join('\n\n');
      state.aiSourceText = E.sanitizeInput(merged, 9000);
    }
    renderAiStudioView();
    showToast(`Loaded ${files.length} file(s): ${newDrafts.length} questions added to Review Queue & source text ready!`);
  }

  function clearAiUploadedFiles() {
    state.aiUploadedFiles = [];
    state.aiSourceText = '';
    renderAiStudioView();
  }

  async function handleSmartFetchQuestions() {
    const requirement = E.sanitizeInput(document.getElementById('aiFetchReq')?.value || '', 400);
    const sourceId = document.getElementById('aiFetchSource')?.value || '__drafts__';
    const easyCount = Number(document.getElementById('aiFetchEasy')?.value) || 0;
    const mediumCount = Number(document.getElementById('aiFetchMed')?.value) || 0;
    const hardCount = Number(document.getElementById('aiFetchHard')?.value) || 0;
    state.aiFetchReq = requirement;
    state.aiFetchEasy = easyCount;
    state.aiFetchMed = mediumCount;
    state.aiFetchHard = hardCount;

    let candidates = [];
    if (sourceId === '__drafts__') {
      candidates = state.reviewDrafts;
    } else {
      if (!state.workspace.questionsByBank[sourceId]) {
        state.workspace.questionsByBank[sourceId] = await FB.loadBankQuestions(sourceId, state.user?.uid);
      }
      candidates = state.workspace.questionsByBank[sourceId] || [];
    }
    if (!candidates.length) return showToast('Selected source has no questions yet.');
    showToast('Fetching matching questions...');
    state.aiFetchResult = await AI.fetchQuestionsByRequirements({
      requirement, easyCount, mediumCount, hardCount, candidates
    });
    renderAiStudioView();
  }

  async function launchQuizBuilderWithFetched() {
    const sel = state.aiFetchResult?.selected || [];
    if (!sel.length) return;
    // Save fetched questions into a temporary/dedicated bank if from drafts, or open Quiz Builder directly
    const withKeys = sel.filter(q => q.answerKey || q.type);
    if (!withKeys.length) return showToast('No valid questions in selection.');
    const bank = await FB.saveBankAndQuestions({
      bank: { title: `Smart Fetch (${new Date().toLocaleDateString()})`, subject: withKeys[0].subject || 'General', questionCount: withKeys.length },
      questions: withKeys.map(q => ({ ...q, id: q.id || FB.genId('q') })),
      uid: state.user?.uid || 'local',
      ownerName: state.profile.displayName
    });
    state.workspace.banks.unshift(bank);
    state.workspace.questionsByBank[bank.id] = await FB.loadBankQuestions(bank.id, state.user?.uid);
    state.selectedBankId = bank.id;
    if (typeof root.openQuizBuilderModal === 'function') root.openQuizBuilderModal();
  }

  async function applyAuditFixToQuestion(resultIdx) {
    const r = state.aiAuditResults?.[resultIdx];
    const bank = state.workspace.banks.find(b => b.id === state.selectedBankId);
    const list = state.workspace.questionsByBank[state.selectedBankId] || [];
    if (!r || !bank) return;
    const q = list.find(x => String(x.id) === String(r.id));
    if (!q) return showToast('Question not found in active bank.');
    if (r.suggestedDifficulty && ['easy', 'medium', 'hard'].includes(r.suggestedDifficulty)) q.difficulty = r.suggestedDifficulty;
    if (r.explanationMd) q.explanationMd = r.explanationMd;
    await FB.saveBankAndQuestions({ bank, questions: [q], uid: state.user?.uid || 'local', ownerName: state.profile.displayName });
    showToast('Applied difficulty & explanation to bank question!');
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
      await showAppPrompt({ title: 'Connect AI First', message: 'Select QuizPilot Platform AI Proxy, a Cloud BYOK key, or Local Ollama above.' });
      return false;
    }
    if (cfg.provider === 'ollama' || cfg.provider === 'platform' || AI.hasExternalConsent()) return true;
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
    const cfg = AI.loadAiConfig();
    if (cfg.provider !== 'none' && !(await ensureExternalAiConsentIfNeeded())) return;
    const topic = document.getElementById('aiGenTopic').value.trim();
    const subject = document.getElementById('aiGenSubj').value.trim() || 'General';
    const difficulty = document.getElementById('aiGenDiff').value;
    const count = Number(document.getElementById('aiGenCount').value) || 5;
    const sourceText = E.sanitizeInput(document.getElementById('aiGenSource').value, 9000);
    const allowedTypes = Array.from(document.querySelectorAll('.ai-type-chk:checked')).map(c => c.value);
    state.aiTopic = topic; state.aiSubject = subject; state.aiDraftsCount = count; state.aiSourceText = sourceText;
    if (!topic && !sourceText) return showAppPrompt({ title: 'Input Needed', message: 'Upload a study file or paste lecture notes above so questions can be synthesized.' });

    try {
      showToast(cfg.provider === 'none' ? 'Synthesizing MCQs locally (no API key needed)...' : 'Generating AI question drafts...');
      const drafts = await AI.generateQuestionsWithAI({ topic, subject, difficulty, count, sourceText, allowedTypes: allowedTypes.length ? allowedTypes : ['single_mcq'] });
      if (!drafts.length) {
        return showAppPrompt({ title: 'More Source Detail Needed', message: 'Paste structured study notes, definitions, or tables (or connect optional AI) to synthesize questions.' });
      }
      state.reviewDrafts.unshift(...drafts);
      navigateTo('banks', 'import');
      showToast(`Generated ${drafts.length} drafts! Review and approve them below.`);
    } catch (err) {
      showAppPrompt({ title: 'Generation Error', message: err?.message || 'Failed to generate.' });
    }
  }

  async function handleAuditActiveBankAI() {
    if (!(await ensureExternalAiConsentIfNeeded())) return;
    if (state.selectedBankId && !state.workspace.questionsByBank[state.selectedBankId]) {
      state.workspace.questionsByBank[state.selectedBankId] = await FB.loadBankQuestions(state.selectedBankId, state.user?.uid);
    }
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
  // 8. Profile & Settings View
  // ========================================================================
  function renderSettingsSection() {
    const hub = document.getElementById('settingsHub');
    const sub = document.getElementById('settingsSubView');
    if (!hub) return;
    if (sub && sub.style.display === 'block') return;
    const p = state.profile || {};
    const { xp, level, within, pct } = getPlayerLevelInfo(p.xp || 0);
    const name = p.nickname || state.user?.displayName || 'Player';
    const isGuest = !state.user || state.user.isAnonymous;
    const earnedBadges = computeEarnedBadges();
    const avCfg = p.avatarConfig || (Av ? Av.loadLocalAvatarConfig() : null);

    hub.innerHTML = `
      <div class="settings-hub-grid">
        <div style="display:flex; flex-direction:column; gap:14px;">
          <div class="player-id-card">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:14px;">
              <span class="game-pill pill-warn">⚡ LEVEL ${level}</span>
              <span style="font-size:0.75rem; font-weight:800; opacity:0.8;">#${(p.uid || 'LOCAL').slice(0, 8).toUpperCase()}</span>
            </div>
            <div style="display:flex; align-items:center; gap:14px; margin-bottom:16px;">
              <div style="width:68px; height:68px; border-radius:12px; overflow:hidden; background:#08090C; border:1px solid rgba(255,255,255,0.2); cursor:pointer;" onclick="switchTab('locker')">
                ${Av ? Av.renderAvatarHtml(avCfg, { mode: 'portrait', animate: false }) : ''}
              </div>
              <div>
                <h2 style="font-size:1.45rem;">${E.escapeHtml(name)}</h2>
                <p style="font-size:0.84rem; opacity:0.82;">${E.escapeHtml(p.institution || (isGuest ? 'Guest Operator · Sign In to Sync' : state.user?.email || 'Creator Studio'))}</p>
              </div>
            </div>
            <div style="font-size:0.78rem; font-weight:700; display:flex; justify-content:space-between; margin-bottom:5px;">
              <span>XP Progress (${xp} XP)</span><span>${within} / 500 to Lv.${level + 1}</span>
            </div>
            <div class="progress-track"><div class="progress-fill" style="width:${pct}%;"></div></div>
            <div style="display:flex; gap:8px; margin-top:14px; flex-wrap:wrap;">
              <button class="btn-aaa btn-aaa-gold btn-sm-aaa" style="flex:1;" onclick="switchTab('locker')">🛡️ Edit Avatar</button>
              <button class="btn-aaa btn-aaa-ghost btn-sm-aaa" style="flex:1;" onclick="openEditProfileModal()">✏️ Callsign</button>
              <button class="btn-aaa btn-aaa-ghost btn-sm-aaa" style="flex:1;" onclick="openModal('authModal')">${isGuest ? '🔑 Sign In' : '👤 Account'}</button>
            </div>
          </div>

          <div class="game-card">
            <h3 style="font-size:1.15rem; margin-bottom:10px;">🏆 Unlocked Badges</h3>
            <div style="display:flex; flex-wrap:wrap; gap:8px;">
              ${earnedBadges.map(b => `<span class="game-pill ${b.earned ? 'pill-practice' : 'pill-neutral'}" style="${b.earned ? '' : 'opacity:0.45;'}">${b.icon} ${b.title}</span>`).join('')}
            </div>
          </div>
        </div>

        <div style="display:flex; flex-direction:column; gap:10px;">
          <button class="setting-row-btn" onclick="openModal('authModal')">
            <div><strong>🔑 Account &amp; Cloud Sync</strong><br><small style="color:var(--text-sub);">${isGuest ? 'Sign in with Google or Email to sync avatars, banks &amp; scores' : 'Manage Firebase Auth session &amp; sign out'}</small></div>
            <span>›</span>
          </button>
          <button class="setting-row-btn" onclick="switchTab('locker')">
            <div><strong>🛡️ Avatar Locker Studio</strong><br><small style="color:var(--text-sub);">Customize armor, headgear, eyewear, back gear &amp; aura</small></div>
            <span>›</span>
          </button>
          <button class="setting-row-btn" onclick="navigateTo('banks','ai')">
            <div><strong>✨ AI Studio &amp; BYOK Keys</strong><br><small style="color:var(--text-sub);">Configure Gemini, OpenAI, Groq, OpenRouter, or local Ollama</small></div>
            <span>›</span>
          </button>
          <button class="setting-row-btn" onclick="toggleSoundFx()">
            <div><strong>🔊 Web Audio Synthesizer</strong><br><small style="color:var(--text-sub);">UI hovers, mechanical ready lock-in, countdown &amp; podium cues (${(Sfx ? Sfx.isSoundEnabled() : AI.isSoundEnabled()) ? 'ON' : 'MUTED'})</small></div>
            <span>›</span>
          </button>
          <button class="setting-row-btn" onclick="toggleReadableMode()">
            <div><strong>🔤 Comfort Reading Mode (Lexend)</strong><br><small style="color:var(--text-sub);">Switch body copy to dyslexic-friendly wider spacing</small></div>
            <span>›</span>
          </button>
          ${p.role === 'admin' ? `
            <button class="setting-row-btn" onclick="openModerationPanel()">
              <div><strong>🛡️ Admin Moderation Queue</strong><br><small style="color:var(--text-sub);">Review and resolve platform abuse reports</small></div>
              <span>›</span>
            </button>` : `
            <button class="setting-row-btn" onclick="openModal('reportAbuse')">
              <div><strong>🛡️ Report Issue / Abuse</strong><br><small style="color:var(--text-sub);">Flag inappropriate content or broken questions</small></div>
              <span>›</span>
            </button>`}
          <button class="setting-row-btn" onclick="openModal('userManual')">
            <div><strong>📘 Client &amp; Host Guide</strong><br><small style="color:var(--text-sub);">Import, squad lobby hosting, exam telemetry &amp; exports</small></div>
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
      { icon: '🏦', title: 'Bank Architect', earned: banks.length >= 1 },
      { icon: '📡', title: 'Quiz Creator', earned: quizzes.length >= 1 }
    ];
  }

  function openEditProfileModal() {
    openCustomModal(`
      <h2 style="font-size:1.3rem; margin-bottom:12px;">✏️ Edit Player ID Card</h2>
      <label class="field-label">Display Name / Nickname</label>
      <input id="profNick" class="arcade-input" minlength="5" maxlength="50" placeholder="Min 5 characters" style="margin-bottom:12px;" value="${E.escapeAttr(state.profile.nickname || state.profile.displayName || '')}">
      <label class="field-label">School / Institution / Team</label>
      <input id="profInst" class="arcade-input" style="margin-bottom:16px;" value="${E.escapeAttr(state.profile.institution || '')}" placeholder="e.g. NMIT Physics Dept">
      <button class="btn-arcade btn-arcade-indigo" style="width:100%;" onclick="saveProfileCardEdits()">Save Card</button>
    `);
  }

  async function saveProfileCardEdits() {
    const nickname = E.sanitizeInput(document.getElementById('profNick').value, 50).trim();
    const institution = E.sanitizeInput(document.getElementById('profInst').value, 80);
    if (!nickname || nickname.toLowerCase() === 'player' || nickname.length < 5) {
      showToast(nickname.toLowerCase() === 'player'
        ? 'Please choose a personal nickname instead of "Player".'
        : 'Player name must be at least 5 characters long.');
      const inp = document.getElementById('profNick');
      if (inp && typeof inp.focus === 'function') inp.focus();
      return;
    }
    state.profile.nickname = nickname;
    state.profile.institution = institution;
    if (state.user && !state.user.isAnonymous) await FB.updateUserProfile(state.user.uid, { nickname, institution }).catch(() => {});
    forceCloseModal();
    updateHud();
    renderCurrentView();
    showToast('Player card updated!');
  }

  async function openModerationPanel() {
    if (!state.user || state.user.isAnonymous || state.profile?.role !== 'admin') {
      return showToast('Unauthorized: Admin access required.');
    }
    const hub = document.getElementById('settingsHub');
    const sub = document.getElementById('settingsSubView');
    const panel = document.getElementById('settingsPanel');
    hub.style.display = 'none'; sub.style.display = 'block';
    const reports = await FB.loadAdminReports().catch(() => []);
    panel.innerHTML = `
      <div class="game-card">
        <h3 style="font-size:1.25rem; margin-bottom:8px;">🛡️ Admin Moderation Queue</h3>
        <p style="font-size:0.88rem; color:var(--text-sub); margin-bottom:14px;">Review and resolve flagged content reports.</p>
        <div style="margin-top:16px; display:flex; flex-direction:column; gap:10px;">
          ${reports.map(r => `
            <div style="padding:12px; border-radius:12px; background:var(--bg-inset); display:flex; justify-content:space-between; align-items:center; gap:10px;">
              <div><strong>${E.escapeHtml(r.targetId)}</strong><br><small style="color:var(--text-sub);">${E.escapeHtml(r.reason)}</small></div>
              ${r.status === 'open' ? `<button class="btn-arcade btn-arcade-emerald btn-sm-arcade" onclick="resolveReport('${E.escapeAttr(r.id)}')">Mark Resolved</button>` : `<span class="game-pill pill-practice">Resolved</span>`}
            </div>`).join('') || '<p style="margin-top:12px; color:var(--text-sub);">No reports in queue.</p>'}
        </div>
      </div>`;
  }

  async function resolveReport(id) {
    if (!state.user || state.user.isAnonymous || state.profile?.role !== 'admin') {
      return showToast('Unauthorized: Admin access required.');
    }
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
    else if (state.activeTab === 'locker') renderLockerSection();
    else if (state.activeTab === 'leaderboard') renderLeaderboardSection();
    else if (state.activeTab === 'banks') renderBanksSection();
    else if (state.activeTab === 'quizzes' && typeof root.renderQuizzesSection === 'function') root.renderQuizzesSection();
    else if (state.activeTab === 'settings') renderSettingsSection();
  }

  function finishBootLoader() {
    const loader = document.getElementById('aaaBootLoader');
    if (!loader || loader.dataset.done) return;
    loader.dataset.done = '1';
    const bar = document.getElementById('aaaBootBarFill');
    const txt = document.getElementById('aaaBootStatus');
    if (bar) bar.style.width = '100%';
    if (txt) txt.textContent = 'SYSTEMS READY';
    setTimeout(() => {
      loader.classList.add('is-dismissed');
      setTimeout(() => loader.remove(), 420);
    }, 280);
  }

  async function bootstrapAuthAndApp() {
    const bootStartedAt = Date.now();
    const bar = document.getElementById('aaaBootBarFill');
    const txt = document.getElementById('aaaBootStatus');
    if (bar) setTimeout(() => { if (!document.getElementById('aaaBootLoader')?.dataset.done) bar.style.width = '64%'; }, 140);
    if (txt) setTimeout(() => { if (!document.getElementById('aaaBootLoader')?.dataset.done) txt.textContent = 'SYNCING QUIZ WORKSPACE & AVATAR...'; }, 240);

    // Hard failsafe so offline/slow networks never trap user on loading page
    const failsafeTimer = setTimeout(finishBootLoader, 3200);
    const dismissWithMinBeat = () => {
      clearTimeout(failsafeTimer);
      const elapsed = Date.now() - bootStartedAt;
      const wait = Math.max(0, 680 - elapsed);
      setTimeout(finishBootLoader, wait);
    };

    applyStoredPreferences();
    syncRoleUiVisibility();
    window.addEventListener('resize', updateTopNavHighlight);

    const urlParams = new URLSearchParams(window.location.search);
    const initialJoinParam = urlParams.get('join');
    const hostRoomParam = urlParams.get('hostRoom');
    const hostQuizParam = urlParams.get('quizId');
    if (initialJoinParam) {
      state.pendingJoinCode = initialJoinParam.toUpperCase();
      state.appRoleMode = 'player';
    }
    if (hostRoomParam) {
      state.entryGateStep = 'done';
      state.appRoleMode = 'creator';
    }

    const maybeOpenGate = () => {
      if (state.entryGateStep !== 'done' && !isCreatorMode()) {
        const startStep = state.pendingJoinCode ? 'enter_choice' : 'choose';
        setTimeout(() => openEntryGate(startStep), 260);
      } else if (state.pendingJoinCode && isCreatorMode()) {
        const pin = state.pendingJoinCode;
        state.pendingJoinCode = null;
        setTimeout(() => openQuickJoinModal(pin), 200);
      }
    };

    if (FB.auth) {
      let firstAuthResolved = false;
      let restoredHostsForUid = null;
      FB.auth.onAuthStateChanged(async user => {
        state.user = user;
        if (user) {
          state.profile = await FB.loadOrCreateUserProfile(user);
          state.lockerDraft = state.profile.avatarConfig ? { ...state.profile.avatarConfig } : null;
          if (!user.isAnonymous) {
            if (state.pendingEntryIntent === 'enter') {
              state.appRoleMode = 'player';
            } else {
              state.appRoleMode = 'creator';
            }
            state.pendingEntryIntent = null;
            state.entryGateStep = 'done';
            closeEntryGate();
            if (state.pendingJoinCode && firstAuthResolved) {
              const pin = state.pendingJoinCode;
              state.pendingJoinCode = null;
              setTimeout(() => openQuickJoinModal(pin), 160);
            }
            try {
              const cloud = await FB.loadCreatorWorkspace(user.uid);
              state.workspace = {
                banks: cloud.banks || [],
                questionsByBank: cloud.questionsByBank || {},
                quizzes: cloud.quizzes || [],
                imports: cloud.imports || [],
                attempts: cloud.attempts || []
              };
              if (Array.isArray(cloud._partialErrors) && cloud._partialErrors.length) {
                showToast(`Synced quizzes/banks (some items delayed: ${cloud._partialErrors.join(', ')}).`);
              }
            } catch (err) {
              console.warn('Firestore load warning:', err);
              state.workspace = FB.readLocalCache();
              showToast('Could not reach cloud — showing cached workspace. Tap Sync to retry.');
            }
          } else {
            state.appRoleMode = 'player';
            state.workspace = FB.readLocalCache();
          }
        } else {
          state.appRoleMode = 'player';
          restoredHostsForUid = null;
          state.profile = {
            uid: 'guest',
            displayName: '',
            role: 'participant',
            xp: 0,
            streak: 0,
            badges: [],
            avatarConfig: Av ? Av.loadLocalAvatarConfig() : null
          };
          state.lockerDraft = state.profile.avatarConfig ? { ...state.profile.avatarConfig } : null;
          state.workspace = FB.readLocalCache();
        }
        syncRoleUiVisibility();
        if (!firstAuthResolved && !hostRoomParam && !initialJoinParam) {
          restoreLastView();
        }
        updateHud();
        updateTopNavHighlight();
        renderCurrentView();
        const signedInUid = (user && !user.isAnonymous) ? user.uid : null;
        const shouldRestoreHosts = !firstAuthResolved || (signedInUid && restoredHostsForUid !== signedInUid);
        if (!firstAuthResolved) {
          firstAuthResolved = true;
          dismissWithMinBeat();
          if (state.activeTab === 'studio' || initialJoinParam) maybeOpenGate();
        }
        if (shouldRestoreHosts && typeof root.restoreHostedRoomsOnBoot === 'function') {
          if (signedInUid) restoredHostsForUid = signedInUid;
          await root.restoreHostedRoomsOnBoot();
          updateHud();
          renderCurrentView();
        }
        if (hostRoomParam && !state._bootedHostRoom && typeof root.bootHostedSquadLobbyTab === 'function') {
          state._bootedHostRoom = true;
          root.bootHostedSquadLobbyTab(hostRoomParam, hostQuizParam);
        }
      });
    } else {
      syncRoleUiVisibility();
      if (!hostRoomParam && !initialJoinParam) {
        restoreLastView();
      }
      updateHud();
      updateTopNavHighlight();
      renderCurrentView();
      dismissWithMinBeat();
      if (state.activeTab === 'studio' || initialJoinParam) maybeOpenGate();
      if (typeof root.restoreHostedRoomsOnBoot === 'function') {
        await root.restoreHostedRoomsOnBoot();
      }
      if (hostRoomParam && !state._bootedHostRoom && typeof root.bootHostedSquadLobbyTab === 'function') {
        state._bootedHostRoom = true;
        root.bootHostedSquadLobbyTab(hostRoomParam, hostQuizParam);
      }
    }

    // Support direct ?join=QP-4821 invite URLs (only auto-open modal after Guest/Login choice resolves)
    if (initialJoinParam && state.user && !state.user.isAnonymous && state.pendingJoinCode) {
      const pin = state.pendingJoinCode;
      state.pendingJoinCode = null;
      setTimeout(() => openQuickJoinModal(pin), 250);
    }

    // Register Service Worker for offline PWA shell
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }

  async function syncCreatorStudioNow() {
    const uid = state.user && !state.user.isAnonymous ? state.user.uid : null;
    if (!uid) {
      showToast('Sign in to sync your quizzes and live hosts across devices.');
      return;
    }
    showToast('Syncing quizzes & live rooms from cloud...');
    try {
      const cloud = await FB.loadCreatorWorkspace(uid);
      state.workspace = {
        banks: cloud.banks || [],
        questionsByBank: cloud.questionsByBank || {},
        quizzes: cloud.quizzes || [],
        imports: cloud.imports || [],
        attempts: cloud.attempts || []
      };
      if (typeof root.restoreHostedRoomsOnBoot === 'function') {
        await root.restoreHostedRoomsOnBoot();
      }
      updateHud();
      renderCurrentView();
      const hostCount = Object.keys(state.liveHosts || {}).length;
      showToast(`Synced ${state.workspace.quizzes.length} quiz(zes) & ${hostCount} active live room(s).`);
    } catch (err) {
      console.warn('syncCreatorStudioNow error:', err);
      showToast('Cloud sync failed — check your connection and try again.');
    }
  }

  // Expose public handlers cleanly for inline HTML events & arena-runner.js
  Object.assign(root, {
    state,
    S: state,
    AI,
    Sfx,
    Av,
    showToast,
    showAppPrompt,
    isCreatorMode,
    syncRoleUiVisibility,
    openEntryGate,
    closeEntryGate,
    renderEntryGate,
    chooseEntryIntent,
    enterPlayWithSignIn,
    enterAsGuest,
    switchToCreatorMode,
    toggleMenu,
    switchTab,
    navigateTo,
    toggleReadableMode,
    toggleStudioTheme,
    triggerAvatarJoyReaction,
    toggleSoundFx,
    getPlayerLevelInfo,
    applyAmbientAuraRgb,
    persistAvatarConfig,
    openAvatarEditModal,
    renderLockerSection,
    renderLeaderboardSection,
    renderCreatorHubSwitcherHtml,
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
    setHubPlayMode,
    selectHubQuiz,
    launchHubMission,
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
    setImporterOcrMode,
    rereadFileWithVision,
    setDraftStatus,
    approveAllCleanDrafts,
    editDraftModal,
    saveDraftEdit,
    openAddImportedDraftModal,
    saveNewImportedDraft,
    openDiagramCropper,
    closeSplitCropper,
    stepCropperPage,
    applySelectedCrop,
    commitApprovedDraftsToBanks,
    renderAiStudioView,
    setAiStudioTab,
    handleAiStudioFileUpload,
    clearAiUploadedFiles,
    onAiProvChange,
    handleSaveAiConfig,
    handleTestOllama,
    handleTestPlatformProxy,
    handleTestGemini,
    connectGeminiQuick,
    runGeminiImportPass,
    handleSmartFetchQuestions,
    launchQuizBuilderWithFetched,
    applyAuditFixToQuestion,
    autoSortDraftsDifficulty,
    autoSortActiveBankDifficulty,
    handleGenerateQuestionsAI,
    handleAuditActiveBankAI,
    renderSettingsSection,
    openEditProfileModal,
    saveProfileCardEdits,
    openModerationPanel,
    resolveReport,
    showSettingsHub,
    bootstrapAuthAndApp,
    syncCreatorStudioNow,
    formatAnswerKeySummary,
    CRASH_RECOVERY_KEY,
    PAUSED_LIVE_KEY
  });
})(typeof globalThis !== 'undefined' ? globalThis : this);
