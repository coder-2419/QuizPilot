/* ==========================================================================
   QuizPilot AAA Customizable Vector Avatar Engine & Locker Studio (avatar.js)
   - Zero external image URLs: pure layered vector SVG with dynamic shading
   - Modes: "full" (floating upper/full character) & "portrait" (head/shoulders)
   - Persistence: Firestore users/{uid}.avatarConfig + localStorage mirror
   ========================================================================== */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) {
    root.QuizPilotAvatar = api;
    root.getAvatarUrl = api.getAvatarUrl;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const AVATAR_LOCAL_KEY = 'quizpilot_avatar_config_v2';
  let renderSeq = 0;

  const SKIN_TONES = [
    { id: 'porcelain', name: 'Porcelain', base: '#F8D8C6', shadow: '#DCAE96', rim: '#FFF0E6' },
    { id: 'sand', name: 'Sand', base: '#EBC19F', shadow: '#C89874', rim: '#FBE0C8' },
    { id: 'olive', name: 'Olive', base: '#D49A6E', shadow: '#AA724B', rim: '#EAB991' },
    { id: 'bronze', name: 'Bronze', base: '#B0734B', shadow: '#845030', rim: '#CA916B' },
    { id: 'umber', name: 'Umber', base: '#814E33', shadow: '#5B311D', rim: '#9F6A4C' },
    { id: 'onyx', name: 'Onyx', base: '#513123', shadow: '#351D13', rim: '#6D4837' }
  ];

  const HAIR_COLORS = [
    { id: 'obsidian', name: 'Charcoal', hex: '#18181B' },
    { id: 'espresso', name: 'Espresso', hex: '#3D271E' },
    { id: 'copper', name: 'Bronze', hex: '#B45309' },
    { id: 'gold', name: 'Muted Brass', hex: '#D4A72C' },
    { id: 'platinum', name: 'Warm Bone', hex: '#ECE8E1' },
    { id: 'cyan', name: 'Steel Slate', hex: '#71717A' },
    { id: 'crimson', name: 'Signal Red', hex: '#FF4655' },
    { id: 'violet', name: 'Tactical Olive', hex: '#3D4A3A' }
  ];

  const OUTFIT_PRIMARIES = [
    { id: 'slate', name: 'Matte Black', hex: '#18181B' },
    { id: 'carbon', name: 'Void Charcoal', hex: '#111114' },
    { id: 'cobalt', name: 'Tactical Navy', hex: '#1D3557' },
    { id: 'crimson', name: 'Broadcast Red', hex: '#7F1D1D' },
    { id: 'emerald', name: 'Field Olive', hex: '#3D4A3A' },
    { id: 'violet', name: 'Ochre Tan', hex: '#78350F' },
    { id: 'steel', name: 'Gunmetal', hex: '#3F3F46' },
    { id: 'ivory', name: 'Studio Bone', hex: '#ECE8E1' }
  ];

  const OUTFIT_ACCENTS = [
    { id: 'gold', name: 'Muted Brass', hex: '#D4A72C' },
    { id: 'white', name: 'Studio Bone', hex: '#ECE8E1' },
    { id: 'cyan', name: 'Steel Grey', hex: '#A1A1AA' },
    { id: 'crimson', name: 'Signal Red', hex: '#FF4655' },
    { id: 'emerald', name: 'Tactical Green', hex: '#22C55E' },
    { id: 'violet', name: 'Field Olive', hex: '#4D5D48' },
    { id: 'amber', name: 'Amber Ochre', hex: '#B45309' },
    { id: 'rose', name: 'Crimson Trim', hex: '#EF4444' }
  ];

  const HEAD_STYLES = [
    { id: 'tactical_fade', name: 'Tactical Fade', rarity: 'COMMON' },
    { id: 'spiky_anime', name: 'Spiky Anime', rarity: 'RARE' },
    { id: 'sleek_bob', name: 'Sleek Bob', rarity: 'COMMON' },
    { id: 'cyber_visor_helmet', name: 'Cyber Visor Helm', rarity: 'EPIC' },
    { id: 'stealth_hood', name: 'Stealth Hood', rarity: 'RARE' },
    { id: 'esports_headset', name: 'Pro Headset', rarity: 'RARE' },
    { id: 'crown', name: 'Apex Crown', rarity: 'LEGENDARY' },
    { id: 'beanie', name: 'Street Beanie', rarity: 'COMMON' }
  ];

  const FACE_STYLES = [
    { id: 'focused', name: 'Focused', rarity: 'COMMON' },
    { id: 'smirk', name: 'Confident Smirk', rarity: 'COMMON' },
    { id: 'cyber_ar_visor', name: 'Cyber AR Visor', rarity: 'EPIC' },
    { id: 'tactical_shades', name: 'Tactical Shades', rarity: 'RARE' },
    { id: 'holo_monocle', name: 'Holo Monocle', rarity: 'EPIC' },
    { id: 'glowing_eyes', name: 'Overdrive Eyes', rarity: 'LEGENDARY' }
  ];

  const OUTFIT_STYLES = [
    { id: 'techwear_jacket', name: 'Techwear Jacket', rarity: 'RARE' },
    { id: 'neon_hoodie', name: 'Neon Hoodie', rarity: 'COMMON' },
    { id: 'esports_jersey', name: 'Esports Pro Jersey', rarity: 'COMMON' },
    { id: 'varsity_letterman', name: 'Varsity Letterman', rarity: 'COMMON' },
    { id: 'oxford_blazer', name: 'Oxford Debate Blazer', rarity: 'RARE' },
    { id: 'lab_coat', name: 'Quantum Lab Coat', rarity: 'RARE' },
    { id: 'streetwear_bomber', name: 'Streetwear Bomber', rarity: 'COMMON' },
    { id: 'flight_suit', name: 'Orbital Flight Suit', rarity: 'RARE' },
    { id: 'cyberpunk_armor', name: 'Cyberpunk Armor', rarity: 'EPIC' },
    { id: 'graduation_gown', name: 'Valedictorian Regalia', rarity: 'EPIC' },
    { id: 'stealth_tactician', name: 'Stealth Tactician', rarity: 'EPIC' },
    { id: 'royal_cloak', name: 'Royal Cloak', rarity: 'LEGENDARY' },
    { id: 'astronaut_eva', name: 'Deep-Space EVA Suit', rarity: 'LEGENDARY' },
    { id: 'cyber_samurai', name: 'Cyber Ronin Haori', rarity: 'LEGENDARY' }
  ];

  const BACK_GEAR = [
    { id: 'none', name: 'None', rarity: 'COMMON' },
    { id: 'holo_wings', name: 'Holo Wings', rarity: 'LEGENDARY' },
    { id: 'companion_drone', name: 'Companion Drone', rarity: 'EPIC' },
    { id: 'tactical_cape', name: 'Tactical Cape', rarity: 'RARE' },
    { id: 'dual_blades', name: 'Dual Blades', rarity: 'EPIC' },
    { id: 'aura_ring', name: 'Energy Aura Ring', rarity: 'LEGENDARY' }
  ];

  const BACKDROP_AURAS = [
    { id: 'obsidian_pulse', name: 'Studio Bone', hex: '#ECE8E1', rgb: '236, 232, 225', rarity: 'COMMON' },
    { id: 'solar_gold', name: 'Muted Brass', hex: '#D4A72C', rgb: '212, 167, 44', rarity: 'LEGENDARY' },
    { id: 'crimson_apex', name: 'Signal Red', hex: '#FF4655', rgb: '255, 70, 85', rarity: 'EPIC' },
    { id: 'emerald_surge', name: 'Tactical Green', hex: '#22C55E', rgb: '34, 197, 94', rarity: 'RARE' },
    { id: 'cryo_cyan', name: 'Steel Slate', hex: '#A1A1AA', rgb: '161, 161, 170', rarity: 'RARE' },
    { id: 'void_violet', name: 'Field Olive', hex: '#65785E', rgb: '101, 120, 94', rarity: 'EPIC' }
  ];

  const DEFAULT_DICEBEAR = {
    seed: 'player-1',
    top: 'shortFlat',
    accessories: 'prescription02',
    clothing: 'hoodie',
    clothesColor: '262e33',
    skinColor: 'edb98a'
  };

  const DICEBEAR_TOPS = [
    { id: 'shortFlat', name: 'Tactical Cut' },
    { id: 'shortCurly', name: 'Curly Crop' },
    { id: 'shortRound', name: 'Clean Trim' },
    { id: 'theCaesar', name: 'Caesar' },
    { id: 'sides', name: 'Operator Undercut' },
    { id: 'bob', name: 'Sleek Bob' },
    { id: 'bun', name: 'Tactical Bun' },
    { id: 'curly', name: 'Voluminous' },
    { id: 'straight01', name: 'Straight' },
    { id: 'dreads01', name: 'Locs' },
    { id: 'winterHat02', name: 'Field Beanie' },
    { id: 'hat', name: 'Spec Cap' }
  ];

  const DICEBEAR_ACCESSORIES = [
    { id: 'none', name: 'None' },
    { id: 'prescription02', name: 'Tactical Frames' },
    { id: 'sunglasses', name: 'Stealth Shades' },
    { id: 'wayfarers', name: 'Wayfarers' },
    { id: 'round', name: 'Round Lenses' },
    { id: 'kurt', name: 'Visor Frames' }
  ];

  const DICEBEAR_CLOTHING = [
    { id: 'hoodie', name: 'Field Hoodie' },
    { id: 'blazerAndShirt', name: 'Director Blazer' },
    { id: 'collarAndSweater', name: 'Tactical Collar' },
    { id: 'graphicShirt', name: 'Team Jersey' },
    { id: 'overall', name: 'Flight Rig' },
    { id: 'shirtCrewNeck', name: 'Crew Tee' }
  ];

  const DICEBEAR_CLOTHES_COLORS = [
    { id: '262e33', name: 'Matte Slate' },
    { id: '1d3557', name: 'Tactical Navy' },
    { id: '7f1d1d', name: 'Signal Crimson' },
    { id: '3d4a3a', name: 'Field Olive' },
    { id: 'ece8e1', name: 'Warm Bone' },
    { id: 'b45309', name: 'Muted Brass' }
  ];

  const DICEBEAR_SKIN_COLORS = [
    { id: 'ffdbb4', name: 'Fair' },
    { id: 'edb98a', name: 'Sand' },
    { id: 'd08b5b', name: 'Olive' },
    { id: 'ae5d29', name: 'Bronze' },
    { id: '614335', name: 'Umber' }
  ];

  const DEFAULT_AVATAR_CONFIG = {
    skinTone: 'sand',
    headStyle: 'tactical_fade',
    hairColor: '#18181B',
    faceStyle: 'focused',
    outfitStyle: 'techwear_jacket',
    outfitPrimary: '#18181B',
    outfitAccent: '#FF4655',
    backGear: 'none',
    backdropAura: 'obsidian_pulse',
    avatarEngine: 'vector',
    seed: DEFAULT_DICEBEAR.seed,
    top: DEFAULT_DICEBEAR.top,
    accessories: DEFAULT_DICEBEAR.accessories,
    clothing: DEFAULT_DICEBEAR.clothing,
    clothesColor: DEFAULT_DICEBEAR.clothesColor,
    skinColor: DEFAULT_DICEBEAR.skinColor
  };

  function safeHex(val, fallback) {
    return /^#[0-9a-fA-F]{6}$/.test(String(val || '')) ? String(val) : fallback;
  }

  function safeBareHex(val, fallback) {
    const clean = String(val || '').replace(/^#/, '').toLowerCase();
    return /^[0-9a-f]{6}$/.test(clean) ? clean : fallback;
  }

  function sanitizeAvatarConfig(raw) {
    const c = raw && typeof raw === 'object' ? raw : {};
    const out = {
      skinTone: SKIN_TONES.some(s => s.id === c.skinTone) ? c.skinTone : DEFAULT_AVATAR_CONFIG.skinTone,
      headStyle: HEAD_STYLES.some(h => h.id === c.headStyle) ? c.headStyle : DEFAULT_AVATAR_CONFIG.headStyle,
      hairColor: safeHex(c.hairColor, DEFAULT_AVATAR_CONFIG.hairColor),
      faceStyle: FACE_STYLES.some(f => f.id === c.faceStyle) ? c.faceStyle : DEFAULT_AVATAR_CONFIG.faceStyle,
      outfitStyle: OUTFIT_STYLES.some(o => o.id === c.outfitStyle) ? c.outfitStyle : DEFAULT_AVATAR_CONFIG.outfitStyle,
      outfitPrimary: safeHex(c.outfitPrimary, DEFAULT_AVATAR_CONFIG.outfitPrimary),
      outfitAccent: safeHex(c.outfitAccent, DEFAULT_AVATAR_CONFIG.outfitAccent),
      backGear: BACK_GEAR.some(g => g.id === c.backGear) ? c.backGear : DEFAULT_AVATAR_CONFIG.backGear,
      backdropAura: BACKDROP_AURAS.some(a => a.id === c.backdropAura) ? c.backdropAura : DEFAULT_AVATAR_CONFIG.backdropAura
    };
    if (c.avatarEngine === 'dicebear') out.avatarEngine = 'dicebear';
    else if (c.avatarEngine === 'vector') out.avatarEngine = 'vector';
    if (typeof c.seed === 'string' && c.seed.trim()) out.seed = c.seed.trim().slice(0, 48);
    if (DICEBEAR_TOPS.some(t => t.id === c.top)) out.top = c.top;
    if (DICEBEAR_ACCESSORIES.some(a => a.id === c.accessories)) out.accessories = c.accessories;
    if (DICEBEAR_CLOTHING.some(cl => cl.id === c.clothing)) out.clothing = c.clothing;
    if (c.clothesColor) out.clothesColor = safeBareHex(c.clothesColor, DEFAULT_DICEBEAR.clothesColor);
    if (c.skinColor) out.skinColor = safeBareHex(c.skinColor, DEFAULT_DICEBEAR.skinColor);
    return out;
  }

  function getAvatarUrl(config = DEFAULT_DICEBEAR) {
    const c = config && typeof config === 'object' ? config : DEFAULT_DICEBEAR;
    const acc = c.accessories && DICEBEAR_ACCESSORIES.some(a => a.id === c.accessories) ? c.accessories : DEFAULT_DICEBEAR.accessories;
    const params = new URLSearchParams({
      seed: String(c.seed || DEFAULT_DICEBEAR.seed).slice(0, 48),
      top: DICEBEAR_TOPS.some(t => t.id === c.top) ? c.top : DEFAULT_DICEBEAR.top,
      accessories: acc === 'none' ? 'prescription02' : acc,
      accessoriesProbability: acc === 'none' ? '0' : '100',
      clothing: DICEBEAR_CLOTHING.some(cl => cl.id === c.clothing) ? c.clothing : DEFAULT_DICEBEAR.clothing,
      clothesColor: safeBareHex(c.clothesColor || c.outfitPrimary, DEFAULT_DICEBEAR.clothesColor),
      skinColor: safeBareHex(c.skinColor, DEFAULT_DICEBEAR.skinColor)
    });
    return `https://api.dicebear.com/9.x/avataaars/svg?${params.toString()}`;
  }

  function loadLocalAvatarConfig() {
    try {
      const saved = JSON.parse(localStorage.getItem(AVATAR_LOCAL_KEY) || 'null');
      return saved ? sanitizeAvatarConfig(saved) : { ...DEFAULT_AVATAR_CONFIG };
    } catch {
      return { ...DEFAULT_AVATAR_CONFIG };
    }
  }

  function saveLocalAvatarConfig(cfg) {
    const clean = sanitizeAvatarConfig(cfg);
    try { localStorage.setItem(AVATAR_LOCAL_KEY, JSON.stringify(clean)); } catch {}
    return clean;
  }

  function getAuraMeta(cfg) {
    const clean = sanitizeAvatarConfig(cfg);
    return BACKDROP_AURAS.find(a => a.id === clean.backdropAura) || BACKDROP_AURAS[0];
  }

  function randomAvatarConfig(preserveEngine) {
    const pick = arr => arr[Math.floor(Math.random() * arr.length)];
    const cfg = {
      skinTone: pick(SKIN_TONES).id,
      headStyle: pick(HEAD_STYLES).id,
      hairColor: pick(HAIR_COLORS).hex,
      faceStyle: pick(FACE_STYLES).id,
      outfitStyle: pick(OUTFIT_STYLES).id,
      outfitPrimary: pick(OUTFIT_PRIMARIES).hex,
      outfitAccent: pick(OUTFIT_ACCENTS).hex,
      backGear: pick(BACK_GEAR).id,
      backdropAura: pick(BACKDROP_AURAS).id
    };
    if (preserveEngine === 'dicebear') {
      cfg.avatarEngine = 'dicebear';
      cfg.seed = `op-${Math.floor(1000 + Math.random() * 9000)}`;
      cfg.top = pick(DICEBEAR_TOPS).id;
      cfg.accessories = pick(DICEBEAR_ACCESSORIES).id;
      cfg.clothing = pick(DICEBEAR_CLOTHING).id;
      cfg.clothesColor = pick(DICEBEAR_CLOTHES_COLORS).id;
      cfg.skinColor = pick(DICEBEAR_SKIN_COLORS).id;
    }
    return cfg;
  }

  function generateBotAvatarConfig(seedStr = 'bot') {
    let h = 2166136261;
    const str = String(seedStr || 'bot');
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    const next = arr => {
      h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
      return arr[h % arr.length];
    };
    return {
      skinTone: next(SKIN_TONES).id,
      headStyle: next(HEAD_STYLES).id,
      hairColor: next(HAIR_COLORS).hex,
      faceStyle: next(FACE_STYLES).id,
      outfitStyle: next(OUTFIT_STYLES).id,
      outfitPrimary: next(OUTFIT_PRIMARIES).hex,
      outfitAccent: next(OUTFIT_ACCENTS).hex,
      backGear: next(BACK_GEAR).id,
      backdropAura: next(BACKDROP_AURAS).id
    };
  }

  function adjustHex(hex, amt) {
    const clean = safeHex(hex, '#1E2536').slice(1);
    const num = parseInt(clean, 16);
    const clamp = v => Math.max(0, Math.min(255, v));
    const r = clamp(((num >> 16) & 255) + amt);
    const g = clamp(((num >> 8) & 255) + amt);
    const b = clamp((num & 255) + amt);
    return `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1)}`;
  }

  function renderBackGearLayer(cfg, auraHex, gid) {
    switch (cfg.backGear) {
      case 'holo_wings':
        return `
          <g class="av-back-gear" opacity="0.95">
            <path d="M98 136 L34 86 L46 118 L72 138 L44 146 L68 164 L96 154 Z" fill="url(#${gid}_auraGrad)" stroke="${auraHex}" stroke-width="1.5" opacity="0.82"/>
            <path d="M142 136 L206 86 L194 118 L168 138 L196 146 L172 164 L144 154 Z" fill="url(#${gid}_auraGrad)" stroke="${auraHex}" stroke-width="1.5" opacity="0.82"/>
            <path d="M94 140 L54 104 M146 140 L186 104" stroke="#F8FAFC" stroke-width="1.2" opacity="0.7"/>
          </g>`;
      case 'companion_drone':
        return `
          <g class="av-back-gear">
            <line x1="158" y1="126" x2="188" y2="90" stroke="${auraHex}" stroke-width="1" stroke-dasharray="3 3" opacity="0.5"/>
            <g transform="translate(188,82)">
              <polygon points="0,-18 18,4 0,14 -18,4" fill="#181C28" stroke="${auraHex}" stroke-width="1.8"/>
              <circle cx="0" cy="-1" r="5" fill="${auraHex}"/>
              <circle cx="0" cy="-1" r="2" fill="#F8FAFC"/>
              <rect x="-14" y="5" width="7" height="3" rx="1.5" fill="${cfg.outfitAccent}"/>
              <rect x="7" y="5" width="7" height="3" rx="1.5" fill="${cfg.outfitAccent}"/>
            </g>
          </g>`;
      case 'tactical_cape':
        return `
          <g class="av-back-gear">
            <path d="M80 128 L52 246 L120 236 L188 246 L160 128 Z" fill="${adjustHex(cfg.outfitPrimary, -24)}" stroke="${cfg.outfitAccent}" stroke-width="1.4"/>
            <path d="M84 134 L70 232 M156 134 L170 232" stroke="rgba(255,255,255,0.12)" stroke-width="1.5"/>
          </g>`;
      case 'dual_blades':
        return `
          <g class="av-back-gear">
            <g transform="rotate(-34 120 142)">
              <rect x="116" y="42" width="8" height="150" rx="2" fill="#2A3042" stroke="#94A3B8" stroke-width="1"/>
              <rect x="112" y="64" width="16" height="5" rx="2" fill="${cfg.outfitAccent}"/>
              <rect x="117" y="40" width="6" height="24" rx="2" fill="#0F172A"/>
              <line x1="120" y1="69" x2="120" y2="185" stroke="${auraHex}" stroke-width="1.8" opacity="0.85"/>
            </g>
            <g transform="rotate(34 120 142)">
              <rect x="116" y="42" width="8" height="150" rx="2" fill="#2A3042" stroke="#94A3B8" stroke-width="1"/>
              <rect x="112" y="64" width="16" height="5" rx="2" fill="${cfg.outfitAccent}"/>
              <rect x="117" y="40" width="6" height="24" rx="2" fill="#0F172A"/>
              <line x1="120" y1="69" x2="120" y2="185" stroke="${auraHex}" stroke-width="1.8" opacity="0.85"/>
            </g>
          </g>`;
      case 'aura_ring':
        return `
          <g class="av-back-gear">
            <circle cx="120" cy="118" r="70" fill="none" stroke="${auraHex}" stroke-width="2.5" stroke-dasharray="16 8 6 8" opacity="0.72"/>
            <circle cx="120" cy="118" r="59" fill="none" stroke="#F8FAFC" stroke-width="1" stroke-dasharray="4 10" opacity="0.45"/>
            <polygon points="120,42 124,50 116,50" fill="${auraHex}"/>
            <polygon points="120,194 124,186 116,186" fill="${auraHex}"/>
          </g>`;
      default:
        return '';
    }
  }

  function renderOutfitLayer(cfg, skin, auraHex) {
    const pri = cfg.outfitPrimary;
    const priDark = adjustHex(pri, -24);
    const priLight = adjustHex(pri, 18);
    const acc = cfg.outfitAccent;

    const lowerSilhouette = `
      <path d="M88 214 L84 264 L108 264 L118 224 L122 224 L132 264 L156 264 L152 214 Z" fill="#131622"/>
      <path d="M82 256 L109 256 L111 268 L80 268 Z" fill="#0B0D14" stroke="${acc}" stroke-width="1.2"/>
      <path d="M131 256 L158 256 L160 268 L129 268 Z" fill="#0B0D14" stroke="${acc}" stroke-width="1.2"/>
      <rect x="85" y="210" width="70" height="9" rx="3" fill="#181C29" stroke="rgba(255,255,255,0.16)" stroke-width="1"/>
      <rect x="113" y="209" width="14" height="11" rx="2" fill="${acc}"/>
    `;

    const armsBase = `
      <path d="M76 132 L54 178 L64 206 L78 202 L72 178 L86 148 Z" fill="${priDark}" stroke="rgba(255,255,255,0.1)" stroke-width="1"/>
      <path d="M164 132 L186 178 L176 206 L162 202 L168 178 L154 148 Z" fill="${priDark}" stroke="rgba(255,255,255,0.1)" stroke-width="1"/>
      <circle cx="70" cy="208" r="8" fill="${skin.base}"/>
      <circle cx="170" cy="208" r="8" fill="${skin.base}"/>
    `;

    let torso = '';
    switch (cfg.outfitStyle) {
      case 'neon_hoodie':
        torso = `
          ${lowerSilhouette}${armsBase}
          <path d="M74 132 Q120 120 166 132 L158 214 L82 214 Z" fill="${pri}" stroke="rgba(255,255,255,0.12)" stroke-width="1.2"/>
          <path d="M88 130 Q120 156 152 130 L144 146 Q120 162 96 146 Z" fill="${priDark}" stroke="${acc}" stroke-width="1.5"/>
          <line x1="112" y1="146" x2="112" y2="174" stroke="${acc}" stroke-width="2" stroke-linecap="round"/>
          <line x1="128" y1="146" x2="128" y2="174" stroke="${acc}" stroke-width="2" stroke-linecap="round"/>
          <path d="M95 190 L145 190 L148 210 L92 210 Z" fill="${priDark}" opacity="0.65"/>`;
        break;
      case 'esports_jersey':
        torso = `
          ${lowerSilhouette}${armsBase}
          <path d="M74 130 L166 130 L156 214 L84 214 Z" fill="${pri}"/>
          <path d="M74 130 L102 130 L120 154 L138 130 L166 130 L158 156 L120 176 L82 156 Z" fill="${priLight}"/>
          <polygon points="104,132 120,152 136,132 129,132 120,144 111,132" fill="${acc}"/>
          <path d="M98 180 L120 192 L142 180" fill="none" stroke="${acc}" stroke-width="3" stroke-linecap="round"/>`;
        break;
      case 'cyberpunk_armor':
        torso = `
          ${lowerSilhouette}
          <path d="M74 132 L50 144 L54 182 L66 206 L80 202 L75 174 L86 148 Z" fill="${pri}" stroke="${acc}" stroke-width="1.5"/>
          <path d="M166 132 L190 144 L186 182 L174 206 L160 202 L165 174 L154 148 Z" fill="${pri}" stroke="${acc}" stroke-width="1.5"/>
          <circle cx="70" cy="208" r="8" fill="#181C28" stroke="${acc}" stroke-width="1.2"/>
          <circle cx="170" cy="208" r="8" fill="#181C28" stroke="${acc}" stroke-width="1.2"/>
          <path d="M74 128 L166 128 L156 214 L84 214 Z" fill="${priDark}" stroke="rgba(255,255,255,0.18)" stroke-width="1.2"/>
          <polygon points="86,136 154,136 144,174 96,174" fill="${pri}" stroke="${acc}" stroke-width="1.4"/>
          <circle cx="120" cy="154" r="9" fill="#0B0F1A" stroke="${auraHex}" stroke-width="2"/>
          <circle cx="120" cy="154" r="4.5" fill="${auraHex}"/>`;
        break;
      case 'flight_suit':
        torso = `
          ${lowerSilhouette}${armsBase}
          <path d="M76 130 L164 130 L154 214 L86 214 Z" fill="${pri}" stroke="rgba(255,255,255,0.14)" stroke-width="1.2"/>
          <ellipse cx="120" cy="134" rx="22" ry="8" fill="#0F172A" stroke="${acc}" stroke-width="2"/>
          <line x1="120" y1="142" x2="120" y2="212" stroke="${acc}" stroke-width="2"/>
          <path d="M90 140 L102 182 L102 212 M150 140 L138 182 L138 212" fill="none" stroke="rgba(255,255,255,0.22)" stroke-width="1.6"/>`;
        break;
      case 'streetwear_bomber':
        torso = `
          ${lowerSilhouette}
          <path d="M74 132 L52 178 L63 206 L79 202 L72 176 L86 146 Z" fill="${acc}" stroke="rgba(255,255,255,0.12)" stroke-width="1"/>
          <path d="M166 132 L188 178 L177 206 L161 202 L168 176 L154 146 Z" fill="${acc}" stroke="rgba(255,255,255,0.12)" stroke-width="1"/>
          <circle cx="70" cy="208" r="8" fill="${skin.base}"/>
          <circle cx="170" cy="208" r="8" fill="${skin.base}"/>
          <path d="M74 130 L166 130 L158 214 L82 214 Z" fill="${pri}"/>
          <rect x="108" y="132" width="24" height="80" fill="#F8FAFC" opacity="0.92"/>
          <path d="M108 132 L100 212 M132 132 L140 212" stroke="${acc}" stroke-width="2.5"/>`;
        break;
      case 'royal_cloak':
        torso = `
          ${lowerSilhouette}${armsBase}
          <path d="M72 128 L168 128 L158 216 L82 216 Z" fill="${priDark}"/>
          <path d="M70 126 L120 156 L170 126 L164 198 L120 176 L76 198 Z" fill="${pri}" stroke="#F59E0B" stroke-width="2.2"/>
          <circle cx="96" cy="144" r="5" fill="#F59E0B"/>
          <circle cx="144" cy="144" r="5" fill="#F59E0B"/>
          <line x1="96" y1="144" x2="144" y2="144" stroke="#FDE68A" stroke-width="1.5" stroke-dasharray="3 2"/>`;
        break;
      case 'lab_coat':
        torso = `
          ${lowerSilhouette}
          <path d="M76 132 L54 178 L65 206 L79 202 L72 178 L86 146 Z" fill="#E2E8F0"/>
          <path d="M164 132 L186 178 L175 206 L161 202 L168 178 L154 146 Z" fill="#E2E8F0"/>
          <circle cx="70" cy="208" r="8" fill="${skin.base}"/>
          <circle cx="170" cy="208" r="8" fill="${skin.base}"/>
          <path d="M74 130 L166 130 L162 224 L132 224 L126 168 L114 168 L108 224 L78 224 Z" fill="#F1F5F9" stroke="#CBD5E1" stroke-width="1.2"/>
          <polygon points="106,130 134,130 128,176 112,176" fill="${pri}"/>
          <rect x="136" y="158" width="16" height="8" rx="2" fill="${acc}"/>`;
        break;
      case 'varsity_letterman':
        torso = `
          ${lowerSilhouette}
          <path d="M74 132 L52 178 L63 206 L79 202 L72 176 L86 146 Z" fill="#F1F5F9" stroke="${acc}" stroke-width="1.4"/>
          <path d="M166 132 L188 178 L177 206 L161 202 L168 176 L154 146 Z" fill="#F1F5F9" stroke="${acc}" stroke-width="1.4"/>
          <circle cx="70" cy="208" r="8" fill="${skin.base}"/>
          <circle cx="170" cy="208" r="8" fill="${skin.base}"/>
          <path d="M74 130 L166 130 L158 214 L82 214 Z" fill="${pri}" stroke="rgba(255,255,255,0.14)" stroke-width="1.2"/>
          <path d="M98 130 L120 144 L142 130" fill="none" stroke="${acc}" stroke-width="3"/>
          <line x1="120" y1="144" x2="120" y2="212" stroke="#F8FAFC" stroke-width="2" stroke-dasharray="2 8" stroke-linecap="round"/>
          <polygon points="136,154 144,154 140,166" fill="${acc}"/>
          <rect x="82" y="204" width="76" height="8" rx="2" fill="${priDark}" stroke="${acc}" stroke-width="1.2"/>`;
        break;
      case 'oxford_blazer':
        torso = `
          ${lowerSilhouette}${armsBase}
          <path d="M74 130 L166 130 L158 216 L82 216 Z" fill="${pri}" stroke="rgba(255,255,255,0.16)" stroke-width="1.2"/>
          <polygon points="104,130 136,130 120,174" fill="#F8FAFC"/>
          <polygon points="116,134 124,134 122,168 120,174 118,168" fill="${acc}"/>
          <path d="M96 130 L114 166 M144 130 L126 166" stroke="${priLight}" stroke-width="2.5"/>
          <rect x="134" y="160" width="14" height="5" rx="1.5" fill="${acc}"/>`;
        break;
      case 'graduation_gown':
        torso = `
          ${lowerSilhouette}${armsBase}
          <path d="M70 130 L170 130 L166 232 L74 232 Z" fill="${priDark}" stroke="rgba(255,255,255,0.14)" stroke-width="1.2"/>
          <path d="M94 128 L108 228 L118 228 L108 128 Z" fill="${acc}" stroke="#FDE68A" stroke-width="1"/>
          <path d="M146 128 L132 228 L122 228 L132 128 Z" fill="${acc}" stroke="#FDE68A" stroke-width="1"/>
          <polygon points="120,148 127,156 120,164 113,156" fill="#F59E0B" stroke="#FDE68A" stroke-width="1.2"/>`;
        break;
      case 'stealth_tactician':
        torso = `
          ${lowerSilhouette}${armsBase}
          <path d="M74 130 L166 130 L158 214 L82 214 Z" fill="#141824" stroke="rgba(255,255,255,0.12)" stroke-width="1.2"/>
          <polygon points="84,138 156,138 150,188 90,188" fill="${pri}" stroke="${acc}" stroke-width="1.4"/>
          <rect x="96" y="148" width="18" height="22" rx="3" fill="#0B0E17" stroke="${acc}" stroke-width="1.2"/>
          <rect x="126" y="148" width="18" height="22" rx="3" fill="#0B0E17" stroke="${acc}" stroke-width="1.2"/>
          <line x1="120" y1="138" x2="120" y2="206" stroke="${auraHex}" stroke-width="2.4"/>`;
        break;
      case 'astronaut_eva':
        torso = `
          ${lowerSilhouette}
          <path d="M74 132 L50 178 L62 206 L78 202 L72 176 L86 146 Z" fill="#E2E8F0" stroke="${acc}" stroke-width="1.4"/>
          <path d="M166 132 L190 178 L178 206 L162 202 L168 176 L154 146 Z" fill="#E2E8F0" stroke="${acc}" stroke-width="1.4"/>
          <circle cx="70" cy="208" r="8" fill="#334155"/>
          <circle cx="170" cy="208" r="8" fill="#334155"/>
          <path d="M72 130 L168 130 L160 214 L80 214 Z" fill="#F1F5F9" stroke="#CBD5E1" stroke-width="1.4"/>
          <ellipse cx="120" cy="133" rx="24" ry="8" fill="#0F172A" stroke="${auraHex}" stroke-width="2.2"/>
          <rect x="98" y="148" width="44" height="34" rx="5" fill="#1E293B" stroke="${acc}" stroke-width="1.6"/>
          <circle cx="110" cy="164" r="4.5" fill="${auraHex}"/>
          <rect x="120" y="158" width="16" height="4" rx="2" fill="${acc}"/>
          <rect x="120" y="166" width="12" height="4" rx="2" fill="#10B981"/>`;
        break;
      case 'cyber_samurai':
        torso = `
          ${lowerSilhouette}${armsBase}
          <path d="M70 130 L170 130 L164 224 L76 224 Z" fill="${pri}" stroke="${acc}" stroke-width="1.6"/>
          <path d="M88 128 L120 176 L152 128 L142 128 L120 160 L98 128 Z" fill="${acc}"/>
          <rect x="80" y="190" width="80" height="16" rx="2" fill="${priDark}" stroke="${auraHex}" stroke-width="1.5"/>
          <circle cx="120" cy="198" r="5" fill="${auraHex}"/>`;
        break;
      case 'techwear_jacket':
      default:
        torso = `
          ${lowerSilhouette}${armsBase}
          <path d="M72 130 L168 130 L158 214 L82 214 Z" fill="${pri}" stroke="rgba(255,255,255,0.14)" stroke-width="1.2"/>
          <path d="M94 126 L120 144 L146 126 L142 148 L98 148 Z" fill="${priDark}" stroke="${acc}" stroke-width="1.6"/>
          <line x1="120" y1="146" x2="120" y2="212" stroke="${acc}" stroke-width="2"/>
          <path d="M84 162 L156 162" stroke="#0F172A" stroke-width="5"/>
          <rect x="112" y="157" width="16" height="10" rx="2" fill="${acc}"/>`;
        break;
    }
    return `<g class="av-outfit">${torso}</g>`;
  }

  function renderFaceLayer(cfg, auraHex) {
    switch (cfg.faceStyle) {
      case 'smirk':
        return `
          <g class="av-face">
            <path d="M93 74 Q101 70 109 74" fill="none" stroke="#181A24" stroke-width="2.6" stroke-linecap="round"/>
            <path d="M131 73 Q139 68 147 73" fill="none" stroke="#181A24" stroke-width="2.6" stroke-linecap="round"/>
            <ellipse cx="101" cy="83" rx="5.5" ry="6" fill="#0F172A"/>
            <ellipse cx="139" cy="83" rx="5.5" ry="6" fill="#0F172A"/>
            <circle cx="103" cy="81" r="2" fill="#FFFFFF"/>
            <circle cx="141" cy="81" r="2" fill="#FFFFFF"/>
            <path d="M111 103 Q124 108 133 99" fill="none" stroke="#3F221A" stroke-width="2.4" stroke-linecap="round"/>
          </g>`;
      case 'cyber_ar_visor':
        return `
          <g class="av-face">
            <path d="M84 74 L156 74 L152 92 Q120 97 88 92 Z" fill="rgba(12, 18, 32, 0.85)" stroke="${auraHex}" stroke-width="2"/>
            <line x1="92" y1="82" x2="114" y2="82" stroke="${auraHex}" stroke-width="2.5" stroke-linecap="round"/>
            <line x1="126" y1="82" x2="148" y2="82" stroke="#F8FAFC" stroke-width="2" stroke-linecap="round" opacity="0.8"/>
            <path d="M112 104 L128 104" stroke="#47281F" stroke-width="2.2" stroke-linecap="round"/>
          </g>`;
      case 'tactical_shades':
        return `
          <g class="av-face">
            <polygon points="85,74 117,74 114,91 89,90" fill="#0B0E17" stroke="#94A3B8" stroke-width="1.6"/>
            <polygon points="123,74 155,74 151,90 126,91" fill="#0B0E17" stroke="#94A3B8" stroke-width="1.6"/>
            <rect x="115" y="77" width="10" height="3" fill="#94A3B8"/>
            <line x1="91" y1="77" x2="104" y2="87" stroke="#F8FAFC" stroke-width="1.8" opacity="0.55"/>
            <line x1="129" y1="77" x2="142" y2="87" stroke="#F8FAFC" stroke-width="1.8" opacity="0.55"/>
            <path d="M112 104 Q120 106 129 102" fill="none" stroke="#47281F" stroke-width="2.2" stroke-linecap="round"/>
          </g>`;
      case 'holo_monocle':
        return `
          <g class="av-face">
            <path d="M93 74 Q101 70 109 75" fill="none" stroke="#181A24" stroke-width="2.5" stroke-linecap="round"/>
            <path d="M131 74 Q139 70 147 74" fill="none" stroke="#181A24" stroke-width="2.5" stroke-linecap="round"/>
            <ellipse cx="101" cy="83" rx="5.5" ry="6" fill="#0F172A"/>
            <circle cx="103" cy="81" r="2" fill="#FFFFFF"/>
            <circle cx="139" cy="83" r="11" fill="rgba(6,182,212,0.22)" stroke="${auraHex}" stroke-width="2"/>
            <circle cx="139" cy="83" r="4" fill="${auraHex}"/>
            <path d="M113 104 L128 103" fill="none" stroke="#47281F" stroke-width="2.2" stroke-linecap="round"/>
          </g>`;
      case 'glowing_eyes':
        return `
          <g class="av-face">
            <path d="M92 73 L110 77 M148 73 L130 77" stroke="#181A24" stroke-width="2.6" stroke-linecap="round"/>
            <ellipse cx="101" cy="83" rx="7" ry="4.5" fill="${auraHex}"/>
            <ellipse cx="139" cy="83" rx="7" ry="4.5" fill="${auraHex}"/>
            <circle cx="101" cy="83" r="2.2" fill="#FFFFFF"/>
            <circle cx="139" cy="83" r="2.2" fill="#FFFFFF"/>
            <path d="M113 104 L127 104" stroke="#47281F" stroke-width="2.2" stroke-linecap="round"/>
          </g>`;
      case 'focused':
      default:
        return `
          <g class="av-face">
            <path d="M93 74 L109 76 M147 74 L131 76" stroke="#181A24" stroke-width="2.6" stroke-linecap="round"/>
            <ellipse cx="101" cy="83" rx="5.5" ry="6" fill="#0F172A"/>
            <ellipse cx="139" cy="83" rx="5.5" ry="6" fill="#0F172A"/>
            <circle cx="103" cy="81" r="2" fill="#FFFFFF"/>
            <circle cx="141" cy="81" r="2" fill="#FFFFFF"/>
            <path d="M113 104 L127 104" stroke="#47281F" stroke-width="2.2" stroke-linecap="round"/>
          </g>`;
    }
  }

  function renderHeadgearLayer(cfg, auraHex, gid) {
    const hc = cfg.hairColor;
    const hcDark = adjustHex(hc, -25);
    const hcLight = adjustHex(hc, 25);

    switch (cfg.headStyle) {
      case 'spiky_anime':
        return `
          <g class="av-headgear">
            <path d="M74 82 Q70 50 94 36 L86 24 L112 34 L126 18 L138 36 L160 28 L154 48 Q170 58 166 82 L156 64 L144 54 L132 68 L120 48 L106 68 L94 54 Z" fill="${hc}" stroke="${hcDark}" stroke-width="1.4"/>
            <path d="M96 42 L112 34 L126 26 L138 40" fill="none" stroke="${hcLight}" stroke-width="2" opacity="0.55" stroke-linecap="round"/>
          </g>`;
      case 'sleek_bob':
        return `
          <g class="av-headgear">
            <path d="M72 86 Q68 38 120 32 Q172 38 168 86 L166 116 L154 114 L156 76 Q138 56 120 56 Q96 58 84 78 L86 114 L74 116 Z" fill="${hc}" stroke="${hcDark}" stroke-width="1.4"/>
            <path d="M92 48 Q120 40 148 48" fill="none" stroke="${hcLight}" stroke-width="2.5" opacity="0.45" stroke-linecap="round"/>
          </g>`;
      case 'cyber_visor_helmet':
        return `
          <g class="av-headgear">
            <path d="M72 90 Q70 28 120 26 Q170 28 168 90 L164 112 L148 118 L92 118 L76 112 Z" fill="url(#${gid}_helmGrad)" stroke="${auraHex}" stroke-width="1.8"/>
            <path d="M84 72 L156 72 L150 96 Q120 102 90 96 Z" fill="#070A12" stroke="${auraHex}" stroke-width="2"/>
            <line x1="94" y1="84" x2="146" y2="84" stroke="${auraHex}" stroke-width="2.8" stroke-linecap="round" opacity="0.9"/>
            <rect x="114" y="30" width="12" height="24" rx="4" fill="${cfg.outfitAccent}"/>
          </g>`;
      case 'stealth_hood':
        return `
          <g class="av-headgear">
            <path d="M68 128 Q64 32 120 26 Q176 32 172 128 L156 132 L158 76 Q120 52 82 76 L84 132 Z" fill="${adjustHex(cfg.outfitPrimary, -16)}" stroke="${cfg.outfitAccent}" stroke-width="1.6"/>
            <path d="M86 58 Q120 44 154 58" fill="none" stroke="rgba(255,255,255,0.18)" stroke-width="1.8"/>
          </g>`;
      case 'esports_headset':
        return `
          <g class="av-headgear">
            <path d="M78 76 Q78 38 120 36 Q162 38 162 76 Q142 56 120 58 Q98 56 78 76 Z" fill="${hc}"/>
            <path d="M71 78 Q72 28 120 26 Q168 28 169 78" fill="none" stroke="#1E2536" stroke-width="6" stroke-linecap="round"/>
            <path d="M71 78 Q72 28 120 26 Q168 28 169 78" fill="none" stroke="${cfg.outfitAccent}" stroke-width="1.8" stroke-linecap="round"/>
            <rect x="64" y="68" width="14" height="28" rx="6" fill="#0F172A" stroke="${cfg.outfitAccent}" stroke-width="1.6"/>
            <rect x="162" y="68" width="14" height="28" rx="6" fill="#0F172A" stroke="${cfg.outfitAccent}" stroke-width="1.6"/>
            <path d="M70 92 Q78 106 106 108" fill="none" stroke="#94A3B8" stroke-width="2.4" stroke-linecap="round"/>
            <circle cx="108" cy="108" r="3" fill="${auraHex}"/>
          </g>`;
      case 'crown':
        return `
          <g class="av-headgear">
            <path d="M78 76 Q78 38 120 36 Q162 38 162 76 Q142 56 120 58 Q98 56 78 76 Z" fill="${hc}"/>
            <polygon points="88,46 84,22 104,35 120,16 136,35 156,22 152,46" fill="#F59E0B" stroke="#FDE68A" stroke-width="1.8"/>
            <circle cx="120" cy="36" r="3.5" fill="${auraHex}"/>
          </g>`;
      case 'beanie':
        return `
          <g class="av-headgear">
            <path d="M76 68 Q78 28 120 28 Q162 28 164 68 Z" fill="${cfg.outfitPrimary}" stroke="rgba(255,255,255,0.16)" stroke-width="1.2"/>
            <rect x="74" y="58" width="92" height="16" rx="6" fill="${adjustHex(cfg.outfitPrimary, -18)}" stroke="${cfg.outfitAccent}" stroke-width="1.4"/>
            <rect x="108" y="62" width="24" height="8" rx="2" fill="${cfg.outfitAccent}"/>
          </g>`;
      case 'tactical_fade':
      default:
        return `
          <g class="av-headgear">
            <path d="M78 78 Q76 34 120 30 Q164 34 162 78 L156 62 Q132 50 96 58 L82 68 Z" fill="${hc}" stroke="${hcDark}" stroke-width="1.2"/>
            <path d="M92 42 Q122 34 146 44" fill="none" stroke="${hcLight}" stroke-width="2.4" opacity="0.5" stroke-linecap="round"/>
          </g>`;
    }
  }

  function renderAvatarSvg(rawConfig, opts = {}) {
    const cfg = sanitizeAvatarConfig(rawConfig);
    const mode = opts.mode === 'portrait' ? 'portrait' : 'full';
    const skin = SKIN_TONES.find(s => s.id === cfg.skinTone) || SKIN_TONES[1];
    const aura = BACKDROP_AURAS.find(a => a.id === cfg.backdropAura) || BACKDROP_AURAS[0];
    const gid = `av${++renderSeq}`;
    const viewBox = mode === 'portrait' ? '46 18 148 134' : '0 0 240 280';

    const backGearSvg = mode === 'full' ? renderBackGearLayer(cfg, aura.hex, gid) : '';
    const isHelmetFullCover = cfg.headStyle === 'cyber_visor_helmet';

    return `
      <svg class="avatar-svg mode-${mode}" viewBox="${viewBox}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Player Avatar">
        <defs>
          <radialGradient id="${gid}_auraGrad" cx="50%" cy="42%" r="54%">
            <stop offset="0%" stop-color="${aura.hex}" stop-opacity="0.46"/>
            <stop offset="65%" stop-color="${aura.hex}" stop-opacity="0.1"/>
            <stop offset="100%" stop-color="#08090C" stop-opacity="0"/>
          </radialGradient>
          <linearGradient id="${gid}_helmGrad" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stop-color="#334155"/>
            <stop offset="100%" stop-color="#0F172A"/>
          </linearGradient>
          <linearGradient id="${gid}_skinGrad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stop-color="${skin.rim}"/>
            <stop offset="45%" stop-color="${skin.base}"/>
            <stop offset="100%" stop-color="${skin.shadow}"/>
          </linearGradient>
        </defs>

        <circle cx="120" cy="${mode === 'portrait' ? 88 : 132}" r="${mode === 'portrait' ? 68 : 96}" fill="url(#${gid}_auraGrad)"/>
        ${backGearSvg}
        ${renderOutfitLayer(cfg, skin, aura.hex)}
        <rect x="108" y="108" width="24" height="24" rx="8" fill="${skin.shadow}"/>
        <circle cx="78" cy="88" r="8" fill="${skin.shadow}"/>
        <circle cx="162" cy="88" r="8" fill="${skin.base}"/>
        <path d="M80 76 Q80 42 120 42 Q160 42 160 76 L156 102 Q148 118 120 120 Q92 118 84 102 Z" fill="url(#${gid}_skinGrad)"/>
        ${isHelmetFullCover ? '' : renderFaceLayer(cfg, aura.hex)}
        ${renderHeadgearLayer(cfg, aura.hex, gid)}
      </svg>`;
  }

  function renderAvatarHtml(rawConfig, opts = {}) {
    const cfg = sanitizeAvatarConfig(rawConfig);
    const mode = opts.mode === 'portrait' ? 'portrait' : 'full';
    const cls = ['avatar-renderer', `avatar-mode-${mode}`, opts.animate !== false && mode === 'full' ? 'avatar-idle-float' : '', opts.className || ''].filter(Boolean).join(' ');
    if (cfg.avatarEngine === 'dicebear') {
      const url = getAvatarUrl(cfg).replace(/"/g, '&quot;');
      return `<div class="${cls}"><img class="avatar-svg mode-${mode}" src="${url}" alt="Player Avatar" loading="lazy" style="object-fit:contain;" onerror="this.style.display='none'; if(this.nextElementSibling) this.nextElementSibling.style.display='block';"><span style="display:none; width:100%; height:100%;">${renderAvatarSvg(cfg, opts)}</span></div>`;
    }
    return `<div class="${cls}">${renderAvatarSvg(cfg, opts)}</div>`;
  }

  const RARITY_LIST = {
    COMMON: '#71717A',
    RARE: '#ECE8E1',
    EPIC: '#FF4655',
    LEGENDARY: '#D4A72C'
  };

  function getMiniPreviewTileHtml(tab, item, draft) {
    const mock = { ...draft };
    if (tab === 'outfit') mock.outfitStyle = item.id;
    if (tab === 'head') mock.headStyle = item.id;
    if (tab === 'eyes') mock.faceStyle = item.id;
    if (tab === 'gear') mock.backGear = item.id;
    return renderAvatarSvg(mock, { mode: tab === 'head' || tab === 'eyes' ? 'portrait' : 'full' });
  }

  function renderAvatarLockerUi(container, options = {}) {
    if (!container) return;
    const isModal = Boolean(options.isModal);
    const draft = sanitizeAvatarConfig(options.draftConfig || loadLocalAvatarConfig());
    const activeEngine = draft.avatarEngine === 'dicebear' ? 'dicebear' : 'vector';
    const activeTab = activeEngine === 'dicebear' ? 'dicebear' : (options.activeTab === 'dicebear' ? 'outfit' : (options.activeTab || 'outfit'));
    const playerName = options.playerName || 'OPERATOR';
    const level = options.level || 1;
    const aura = getAuraMeta(draft);

    const tabs = activeEngine === 'dicebear'
      ? [{ id: 'dicebear', label: 'DICEBEAR AVATAR' }]
      : [
          { id: 'outfit', label: 'OUTFIT' },
          { id: 'head', label: 'HEAD' },
          { id: 'eyes', label: 'EYES' },
          { id: 'gear', label: 'GEAR' },
          { id: 'colors', label: 'COLORS' }
        ];

    const listMap = {
      outfit: OUTFIT_STYLES,
      head: HEAD_STYLES,
      eyes: FACE_STYLES,
      gear: BACK_GEAR
    };

    const currentFieldMap = {
      outfit: 'outfitStyle',
      head: 'headStyle',
      eyes: 'faceStyle',
      gear: 'backGear'
    };

    const items = listMap[activeTab] || [];
    const currentVal = draft[currentFieldMap[activeTab]];

    container.innerHTML = `
      <div class="aaa-locker-shell ${isModal ? 'is-modal-locker' : ''}">
        <div class="aaa-locker-stage hud-panel" data-augmented-ui="tl-clip br-clip border" style="--stage-aura-rgb:${aura.rgb}; --stage-aura-hex:${aura.hex};">
          <div class="aaa-locker-stage-head">
            <div>
              <span class="aaa-kicker">IDENTITY LOADOUT · LV.${level}</span>
              <h2 class="aaa-display-title" style="font-size:1.85rem; margin-top:2px;">${String(playerName).replace(/[<>&"]/g, '')}</h2>
            </div>
            <span class="aaa-rarity-pill" style="border-color:${aura.hex}; color:${aura.hex};">${activeEngine === 'dicebear' ? 'DICEBEAR API' : `${aura.name} Aura`}</span>
          </div>

          <div class="aaa-hologram-showcase">
            <div class="aaa-locker-avatar-mount">
              ${renderAvatarHtml(draft, { mode: 'full', animate: true })}
            </div>
            <div class="tb-studio-disc" aria-hidden="true"></div>
          </div>

          <div class="aaa-locker-stage-actions">
            <button type="button" class="btn-tier-2" data-locker-action="randomize">RANDOMIZE</button>
            <button type="button" class="btn-mission" data-augmented-ui="tl-clip br-clip exe" data-locker-action="save">SAVE LOADOUT</button>
            ${isModal ? `<button type="button" class="btn-tier-3" data-locker-action="close">RETURN TO LOBBY</button>` : ''}
          </div>
        </div>

        <div class="aaa-locker-drawer">
          <div style="padding:12px 14px; border-bottom:1px solid var(--line-subtle);">
            <div class="tb-segmented" role="group" aria-label="Avatar Engine">
              <button type="button" class="${activeEngine === 'vector' ? 'active' : ''}" data-locker-engine="vector">TACTICAL VECTOR</button>
              <button type="button" class="${activeEngine === 'dicebear' ? 'active' : ''}" data-locker-engine="dicebear">DICEBEAR API</button>
            </div>
          </div>
          <div class="aaa-locker-tabs" role="tablist">
            ${tabs.map(t => `
              <button type="button" role="tab" aria-selected="${activeTab === t.id}" class="aaa-locker-tab ${activeTab === t.id ? 'active' : ''}" data-locker-tab="${t.id}">
                ${t.label}
              </button>`).join('')}
          </div>

          <div class="aaa-locker-drawer-body">
            ${activeEngine === 'dicebear' ? `
              <div class="aaa-color-section">
                <div class="aaa-color-group">
                  <div class="aaa-color-label">PLAYER SEED</div>
                  <div style="display:flex; gap:8px;">
                    <input type="text" id="dicebearSeedInput" class="arcade-input" value="${String(draft.seed || 'player-1').replace(/"/g, '&quot;')}" placeholder="player-1">
                    <button type="button" class="btn-tier-2 btn-tier-sm" data-locker-action="apply-seed">APPLY</button>
                  </div>
                </div>
                <div class="aaa-color-group">
                  <div class="aaa-color-label">HAIR / HEADWEAR</div>
                  <div class="aaa-aura-grid">
                    ${DICEBEAR_TOPS.map(t => `
                      <button type="button" class="aaa-aura-tile ${(draft.top || DEFAULT_DICEBEAR.top) === t.id ? 'active' : ''}" data-locker-prop="top" data-locker-val="${t.id}">${t.name}</button>
                    `).join('')}
                  </div>
                </div>
                <div class="aaa-color-group">
                  <div class="aaa-color-label">EYEWEAR / ACCESSORIES</div>
                  <div class="aaa-aura-grid">
                    ${DICEBEAR_ACCESSORIES.map(a => `
                      <button type="button" class="aaa-aura-tile ${(draft.accessories || DEFAULT_DICEBEAR.accessories) === a.id ? 'active' : ''}" data-locker-prop="accessories" data-locker-val="${a.id}">${a.name}</button>
                    `).join('')}
                  </div>
                </div>
                <div class="aaa-color-group">
                  <div class="aaa-color-label">OUTFIT</div>
                  <div class="aaa-aura-grid">
                    ${DICEBEAR_CLOTHING.map(cl => `
                      <button type="button" class="aaa-aura-tile ${(draft.clothing || DEFAULT_DICEBEAR.clothing) === cl.id ? 'active' : ''}" data-locker-prop="clothing" data-locker-val="${cl.id}">${cl.name}</button>
                    `).join('')}
                  </div>
                </div>
                <div class="aaa-color-group">
                  <div class="aaa-color-label">CLOTHES COLOR</div>
                  <div class="aaa-swatch-grid">
                    ${DICEBEAR_CLOTHES_COLORS.map(c => `
                      <button type="button" class="aaa-swatch-btn ${(draft.clothesColor || DEFAULT_DICEBEAR.clothesColor) === c.id ? 'active' : ''}" title="${c.name}" style="background:#${c.id};" data-locker-prop="clothesColor" data-locker-val="${c.id}"></button>
                    `).join('')}
                  </div>
                </div>
                <div class="aaa-color-group">
                  <div class="aaa-color-label">SKIN TONE</div>
                  <div class="aaa-swatch-grid">
                    ${DICEBEAR_SKIN_COLORS.map(s => `
                      <button type="button" class="aaa-swatch-btn ${(draft.skinColor || DEFAULT_DICEBEAR.skinColor) === s.id ? 'active' : ''}" title="${s.name}" style="background:#${s.id};" data-locker-prop="skinColor" data-locker-val="${s.id}"></button>
                    `).join('')}
                  </div>
                </div>
              </div>
            ` : activeTab === 'colors' ? `
              <div class="aaa-color-section">
                <div class="aaa-color-group">
                  <div class="aaa-color-label">SKIN TONE (6)</div>
                  <div class="aaa-swatch-grid">
                    ${SKIN_TONES.map(s => `
                      <button type="button" class="aaa-swatch-btn ${draft.skinTone === s.id ? 'active' : ''}" title="${s.name}" style="background:${s.base};" data-locker-prop="skinTone" data-locker-val="${s.id}"></button>
                    `).join('')}
                  </div>
                </div>

                <div class="aaa-color-group">
                  <div class="aaa-color-label">HAIR COLOR</div>
                  <div class="aaa-swatch-grid">
                    ${HAIR_COLORS.map(h => `
                      <button type="button" class="aaa-swatch-btn ${draft.hairColor.toLowerCase() === h.hex.toLowerCase() ? 'active' : ''}" title="${h.name}" style="background:${h.hex};" data-locker-prop="hairColor" data-locker-val="${h.hex}"></button>
                    `).join('')}
                  </div>
                </div>

                <div class="aaa-color-group">
                  <div class="aaa-color-label">OUTFIT PRIMARY COLOR</div>
                  <div class="aaa-swatch-grid">
                    ${OUTFIT_PRIMARIES.map(p => `
                      <button type="button" class="aaa-swatch-btn ${draft.outfitPrimary.toLowerCase() === p.hex.toLowerCase() ? 'active' : ''}" title="${p.name}" style="background:${p.hex};" data-locker-prop="outfitPrimary" data-locker-val="${p.hex}"></button>
                    `).join('')}
                    <label class="aaa-color-picker-chip" title="Custom Primary">
                      <span>+</span>
                      <input type="color" value="${draft.outfitPrimary}" data-locker-color="outfitPrimary">
                    </label>
                  </div>
                </div>

                <div class="aaa-color-group">
                  <div class="aaa-color-label">OUTFIT ACCENT COLOR</div>
                  <div class="aaa-swatch-grid">
                    ${OUTFIT_ACCENTS.map(a => `
                      <button type="button" class="aaa-swatch-btn ${draft.outfitAccent.toLowerCase() === a.hex.toLowerCase() ? 'active' : ''}" title="${a.name}" style="background:${a.hex};" data-locker-prop="outfitAccent" data-locker-val="${a.hex}"></button>
                    `).join('')}
                    <label class="aaa-color-picker-chip" title="Custom Accent">
                      <span>+</span>
                      <input type="color" value="${draft.outfitAccent}" data-locker-color="outfitAccent">
                    </label>
                  </div>
                </div>

                <div class="aaa-color-group">
                  <div class="aaa-color-label">BACKDROP AURA (6)</div>
                  <div class="aaa-aura-grid">
                    ${BACKDROP_AURAS.map(a => `
                      <button type="button" class="aaa-aura-tile ${draft.backdropAura === a.id ? 'active' : ''}" data-locker-prop="backdropAura" data-locker-val="${a.id}" style="--tile-rarity:${RARITY_LIST[a.rarity]};">
                        <span class="aaa-aura-dot" style="background:${a.hex};"></span>
                        <span>${a.name}</span>
                      </button>
                    `).join('')}
                  </div>
                </div>
              </div>
            ` : `
              <div class="aaa-wardrobe-grid">
                ${items.map(item => `
                  <button type="button" class="aaa-wardrobe-tile ${currentVal === item.id ? 'active' : ''}" data-locker-prop="${currentFieldMap[activeTab]}" data-locker-val="${item.id}" style="--tile-rarity:${RARITY_LIST[item.rarity] || '#94A3B8'};">
                    <span class="aaa-tile-rarity-bar"></span>
                    <div class="aaa-tile-preview">${getMiniPreviewTileHtml(activeTab, item, draft)}</div>
                    <div class="aaa-tile-meta">
                      <span class="aaa-tile-rarity-tag">${item.rarity}</span>
                      <strong class="aaa-tile-name">${item.name}</strong>
                    </div>
                  </button>
                `).join('')}
              </div>
            `}
          </div>
        </div>
      </div>`;

    container.querySelectorAll('[data-locker-engine]').forEach(btn => {
      btn.onclick = () => {
        const next = { ...draft, avatarEngine: btn.dataset.lockerEngine };
        if (options.onChange) options.onChange(next);
      };
    });
    const seedBtn = container.querySelector('[data-locker-action="apply-seed"]');
    const seedInp = container.querySelector('#dicebearSeedInput');
    if (seedBtn && seedInp) {
      const applySeed = () => {
        const val = (seedInp.value || '').trim() || 'player-1';
        if (options.onChange) options.onChange({ ...draft, seed: val });
      };
      seedBtn.onclick = applySeed;
      seedInp.onkeydown = e => { if (e.key === 'Enter') applySeed(); };
    }
    container.querySelectorAll('[data-locker-tab]').forEach(btn => {
      btn.onclick = () => { if (options.onTabChange) options.onTabChange(btn.dataset.lockerTab); };
    });
    container.querySelectorAll('[data-locker-prop]').forEach(btn => {
      btn.onclick = () => {
        const next = { ...draft, [btn.dataset.lockerProp]: btn.dataset.lockerVal };
        if (options.onChange) options.onChange(next);
      };
    });
    container.querySelectorAll('[data-locker-color]').forEach(inp => {
      inp.oninput = () => {
        const next = { ...draft, [inp.dataset.lockerColor]: inp.value };
        if (options.onChange) options.onChange(next);
      };
    });
    const randBtn = container.querySelector('[data-locker-action="randomize"]');
    if (randBtn) randBtn.onclick = () => options.onRandomize && options.onRandomize(activeEngine);
    const saveBtn = container.querySelector('[data-locker-action="save"]');
    if (saveBtn) saveBtn.onclick = () => options.onSave && options.onSave(draft);
    const closeBtn = container.querySelector('[data-locker-action="close"]');
    if (closeBtn) closeBtn.onclick = () => options.onClose && options.onClose();
  }

  return {
    AVATAR_LOCAL_KEY,
    DEFAULT_DICEBEAR,
    SKIN_TONES,
    HAIR_COLORS,
    OUTFIT_PRIMARIES,
    OUTFIT_ACCENTS,
    HEAD_STYLES,
    FACE_STYLES,
    OUTFIT_STYLES,
    BACK_GEAR,
    BACKDROP_AURAS,
    DEFAULT_AVATAR_CONFIG,
    getAvatarUrl,
    sanitizeAvatarConfig,
    loadLocalAvatarConfig,
    saveLocalAvatarConfig,
    getAuraMeta,
    randomAvatarConfig,
    generateBotAvatarConfig,
    renderAvatarSvg,
    renderAvatarHtml,
    renderAvatarLockerUi
  };
});
