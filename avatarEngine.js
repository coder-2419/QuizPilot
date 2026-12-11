/* ==========================================================================
   QuizPilot Expressive Stylized Human Avatar Engine (avatarEngine.js)
   - 100% local inline SVG rendering: zero external image URLs or API calls
   - Natural human proportions, sclera + iris + catchlights + CSS eyeBlink
   - Dual modes: "full" (head-to-thighs) & "portrait" (head-and-shoulders)
   - Persistence: Firestore users/{uid}.avatarConfig + localStorage mirror
   ========================================================================== */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) {
    root.QuizPilotAvatar = api;
    root.AvatarEngine = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const AVATAR_LOCAL_KEY = 'quizpilot_avatar_config_v3';
  let renderSeq = 0;

  const SKIN_TONES = [
    { id: 'porcelain', name: 'Porcelain', base: '#FCE1D2', shadow: '#E7BA9F', blush: '#F48C8C', rim: '#FFF2EA' },
    { id: 'peach', name: 'Warm Peach', base: '#F5CBAF', shadow: '#DDA382', blush: '#F07F7F', rim: '#FFE4D2' },
    { id: 'sand', name: 'Golden Sand', base: '#E9B98E', shadow: '#C89263', blush: '#E57A6D', rim: '#FAD4B2' },
    { id: 'olive', name: 'Honey Olive', base: '#D49E6A', shadow: '#AF7846', blush: '#D97264', rim: '#EAB98A' },
    { id: 'caramel', name: 'Caramel', base: '#B8784E', shadow: '#8F5632', blush: '#C96356', rim: '#CF936B' },
    { id: 'chestnut', name: 'Chestnut', base: '#965D3B', shadow: '#703F24', blush: '#B45349', rim: '#AE7653' },
    { id: 'umber', name: 'Rich Umber', base: '#75432B', shadow: '#522B19', blush: '#99463E', rim: '#8D5940' },
    { id: 'espresso', name: 'Deep Espresso', base: '#512E1F', shadow: '#361C12', blush: '#7D3B35', rim: '#69412F' }
  ];

  const EYE_COLORS = [
    { id: 'brown', name: 'Warm Brown', hex: '#4B2E1E' },
    { id: 'hazel', name: 'Hazel', hex: '#7C582B' },
    { id: 'amber', name: 'Amber Honey', hex: '#B4691E' },
    { id: 'ocean', name: 'Ocean Blue', hex: '#2563EB' },
    { id: 'sky', name: 'Sky Blue', hex: '#38BDF8' },
    { id: 'emerald', name: 'Forest Green', hex: '#059669' },
    { id: 'charcoal', name: 'Deep Slate', hex: '#1E293B' },
    { id: 'plum', name: 'Soft Violet', hex: '#7C3AED' }
  ];

  const HAIR_COLORS = [
    { id: 'espresso', name: 'Soft Espresso', hex: '#271C19' },
    { id: 'chestnut', name: 'Chestnut', hex: '#5A3222' },
    { id: 'auburn', name: 'Copper Auburn', hex: '#B44B28' },
    { id: 'honey', name: 'Warm Honey', hex: '#D99B26' },
    { id: 'platinum', name: 'Cloud Blonde', hex: '#EAE2D0' },
    { id: 'coral', name: 'Coral Dyed', hex: '#FF6B4A' },
    { id: 'cobalt', name: 'Sky Dyed', hex: '#3B82F6' },
    { id: 'mint', name: 'Mint Dyed', hex: '#10B981' }
  ];

  const OUTFIT_PRIMARIES = [
    { id: 'coral', name: 'Sunny Coral', hex: '#FF6B4A' },
    { id: 'sky', name: 'Sky Blue', hex: '#3B82F6' },
    { id: 'mint', name: 'Mint Pop', hex: '#10B981' },
    { id: 'marigold', name: 'Marigold', hex: '#F59E0B' },
    { id: 'navy', name: 'Varsity Navy', hex: '#1E3A8A' },
    { id: 'charcoal', name: 'Game Night', hex: '#2A324D' },
    { id: 'cream', name: 'Cloud Cream', hex: '#F1F5F9' },
    { id: 'denim', name: 'Classic Denim', hex: '#475569' }
  ];

  const OUTFIT_ACCENTS = [
    { id: 'white', name: 'Crisp White', hex: '#FFFFFF' },
    { id: 'gold', name: 'Marigold', hex: '#FBBF24' },
    { id: 'coral', name: 'Sunny Coral', hex: '#FF6B4A' },
    { id: 'sky', name: 'Sky Pop', hex: '#3B82F6' },
    { id: 'mint', name: 'Mint Pop', hex: '#10B981' },
    { id: 'navy', name: 'Deep Navy', hex: '#1E293B' },
    { id: 'crimson', name: 'Berry Red', hex: '#EF4444' },
    { id: 'plum', name: 'Soft Berry', hex: '#EC4899' }
  ];

  const HEAD_STYLES = [
    { id: 'messy_quiff', name: 'Messy Quiff', rarity: 'COMMON' },
    { id: 'soft_waves', name: 'Soft Waves', rarity: 'RARE' },
    { id: 'side_part_fade', name: 'Side Part Fade', rarity: 'COMMON' },
    { id: 'high_ponytail', name: 'High Ponytail', rarity: 'RARE' },
    { id: 'curly_puff', name: 'Curly Puff', rarity: 'EPIC' },
    { id: 'sleek_bob', name: 'Sleek Bob', rarity: 'COMMON' },
    { id: 'wolf_cut', name: 'Wolf Cut', rarity: 'EPIC' },
    { id: 'beanie_hair', name: 'Beanie + Hair', rarity: 'LEGENDARY' }
  ];

  const FACE_STYLES = [
    { id: 'warm_smile', name: 'Warm Smile', rarity: 'COMMON' },
    { id: 'cheerful_grin', name: 'Cheerful Grin', rarity: 'COMMON' },
    { id: 'focused', name: 'Focused', rarity: 'RARE' },
    { id: 'playful_smirk', name: 'Playful Smirk', rarity: 'RARE' },
    { id: 'surprised', name: 'Surprised', rarity: 'EPIC' },
    { id: 'cool_chill', name: 'Cool Chill', rarity: 'LEGENDARY' }
  ];

  const OUTFIT_STYLES = [
    { id: 'cozy_hoodie', name: 'Cozy Hoodie', rarity: 'COMMON' },
    { id: 'varsity_bomber', name: 'Varsity Bomber', rarity: 'RARE' },
    { id: 'striped_sweater', name: 'Striped Sweater', rarity: 'COMMON' },
    { id: 'denim_jacket', name: 'Denim Over Tee', rarity: 'RARE' },
    { id: 'esports_jersey', name: 'Esports Jersey', rarity: 'EPIC' },
    { id: 'casual_polo', name: 'Casual Polo', rarity: 'COMMON' },
    { id: 'overalls', name: 'Studio Overalls', rarity: 'EPIC' },
    { id: 'classic_blazer', name: 'Classic Blazer', rarity: 'LEGENDARY' }
  ];

  const BACK_GEAR = [
    { id: 'none', name: 'None', rarity: 'COMMON' },
    { id: 'round_glasses', name: 'Round Glasses', rarity: 'RARE' },
    { id: 'wayfarers', name: 'Wayfarer Shades', rarity: 'EPIC' },
    { id: 'headphones', name: 'Over-Ear Headphones', rarity: 'LEGENDARY' },
    { id: 'baseball_cap', name: 'Baseball Cap', rarity: 'RARE' },
    { id: 'freckles_bandage', name: 'Freckles + Bandage', rarity: 'COMMON' }
  ];

  const BACKDROP_AURAS = [
    { id: 'sky_pop', name: 'Sky Pop', hex: '#3B82F6', rgb: '59, 130, 246', rarity: 'COMMON' },
    { id: 'sunny_coral', name: 'Sunny Coral', hex: '#FF6B4A', rgb: '255, 107, 74', rarity: 'EPIC' },
    { id: 'mint_pop', name: 'Mint Pop', hex: '#10B981', rgb: '16, 185, 129', rarity: 'RARE' },
    { id: 'solar_gold', name: 'Marigold Gold', hex: '#FBBF24', rgb: '251, 191, 36', rarity: 'LEGENDARY' },
    { id: 'berry_pop', name: 'Berry Punch', hex: '#EC4899', rgb: '236, 72, 153', rarity: 'RARE' },
    { id: 'twilight_indigo', name: 'Cozy Twilight', hex: '#6366F1', rgb: '99, 102, 241', rarity: 'EPIC' }
  ];

  const DEFAULT_AVATAR_CONFIG = {
    skinTone: 'sand',
    eyeColor: '#4B2E1E',
    headStyle: 'messy_quiff',
    hairColor: '#271C19',
    faceStyle: 'warm_smile',
    outfitStyle: 'cozy_hoodie',
    outfitPrimary: '#3B82F6',
    outfitAccent: '#FFFFFF',
    backGear: 'none',
    backdropAura: 'sky_pop'
  };

  function safeHex(val, fallback) {
    return /^#[0-9a-fA-F]{6}$/.test(String(val || '')) ? String(val) : fallback;
  }

  function mapLegacyKey(val, list, legacyMap, fallback) {
    if (list.some(item => item.id === val)) return val;
    if (val && legacyMap[val]) return legacyMap[val];
    return fallback;
  }

  function sanitizeAvatarConfig(raw) {
    const c = raw && typeof raw === 'object' ? raw : {};
    const headLegacy = {
      tactical_fade: 'side_part_fade',
      spiky_anime: 'wolf_cut',
      sleek_bob: 'sleek_bob',
      cyber_visor_helmet: 'messy_quiff',
      stealth_hood: 'beanie_hair',
      esports_headset: 'messy_quiff',
      crown: 'high_ponytail',
      beanie: 'beanie_hair'
    };
    const faceLegacy = {
      focused: 'focused',
      smirk: 'playful_smirk',
      cyber_ar_visor: 'cool_chill',
      tactical_shades: 'cool_chill',
      holo_monocle: 'playful_smirk',
      glowing_eyes: 'cheerful_grin'
    };
    const outfitLegacy = {
      techwear_jacket: 'varsity_bomber',
      neon_hoodie: 'cozy_hoodie',
      esports_jersey: 'esports_jersey',
      varsity_letterman: 'varsity_bomber',
      oxford_blazer: 'classic_blazer',
      lab_coat: 'classic_blazer',
      streetwear_bomber: 'denim_jacket',
      flight_suit: 'overalls',
      cyberpunk_armor: 'esports_jersey',
      graduation_gown: 'classic_blazer',
      stealth_tactician: 'cozy_hoodie',
      royal_cloak: 'classic_blazer',
      astronaut_eva: 'cozy_hoodie',
      cyber_samurai: 'varsity_bomber'
    };
    const gearLegacy = {
      none: 'none',
      holo_wings: 'headphones',
      companion_drone: 'round_glasses',
      tactical_cape: 'baseball_cap',
      dual_blades: 'wayfarers',
      aura_ring: 'freckles_bandage'
    };
    const auraLegacy = {
      cryo_cyan: 'sky_pop',
      solar_gold: 'solar_gold',
      crimson_apex: 'sunny_coral',
      emerald_surge: 'mint_pop',
      void_violet: 'twilight_indigo',
      obsidian_pulse: 'sky_pop'
    };

    return {
      skinTone: SKIN_TONES.some(s => s.id === c.skinTone) ? c.skinTone : DEFAULT_AVATAR_CONFIG.skinTone,
      eyeColor: safeHex(c.eyeColor, DEFAULT_AVATAR_CONFIG.eyeColor),
      headStyle: mapLegacyKey(c.headStyle, HEAD_STYLES, headLegacy, DEFAULT_AVATAR_CONFIG.headStyle),
      hairColor: safeHex(c.hairColor, DEFAULT_AVATAR_CONFIG.hairColor),
      faceStyle: mapLegacyKey(c.faceStyle, FACE_STYLES, faceLegacy, DEFAULT_AVATAR_CONFIG.faceStyle),
      outfitStyle: mapLegacyKey(c.outfitStyle, OUTFIT_STYLES, outfitLegacy, DEFAULT_AVATAR_CONFIG.outfitStyle),
      outfitPrimary: safeHex(c.outfitPrimary, DEFAULT_AVATAR_CONFIG.outfitPrimary),
      outfitAccent: safeHex(c.outfitAccent, DEFAULT_AVATAR_CONFIG.outfitAccent),
      backGear: mapLegacyKey(c.backGear, BACK_GEAR, gearLegacy, DEFAULT_AVATAR_CONFIG.backGear),
      backdropAura: mapLegacyKey(c.backdropAura, BACKDROP_AURAS, auraLegacy, DEFAULT_AVATAR_CONFIG.backdropAura)
    };
  }

  function loadLocalAvatarConfig() {
    try {
      const saved = JSON.parse(localStorage.getItem(AVATAR_LOCAL_KEY) || localStorage.getItem('quizpilot_avatar_config_v2') || 'null');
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

  function randomAvatarConfig() {
    const pick = arr => arr[Math.floor(Math.random() * arr.length)];
    return {
      skinTone: pick(SKIN_TONES).id,
      eyeColor: pick(EYE_COLORS).hex,
      headStyle: pick(HEAD_STYLES).id,
      hairColor: pick(HAIR_COLORS).hex,
      faceStyle: pick(FACE_STYLES).id,
      outfitStyle: pick(OUTFIT_STYLES).id,
      outfitPrimary: pick(OUTFIT_PRIMARIES).hex,
      outfitAccent: pick(OUTFIT_ACCENTS).hex,
      backGear: pick(BACK_GEAR).id,
      backdropAura: pick(BACKDROP_AURAS).id
    };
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
      eyeColor: next(EYE_COLORS).hex,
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
    const clean = safeHex(hex, '#3B82F6').slice(1);
    const num = parseInt(clean, 16);
    const clamp = v => Math.max(0, Math.min(255, v));
    const r = clamp(((num >> 16) & 255) + amt);
    const g = clamp(((num >> 8) & 255) + amt);
    const b = clamp((num & 255) + amt);
    return `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1)}`;
  }

  function renderBackHairLayer(cfg) {
    const hc = cfg.hairColor;
    const hcDark = adjustHex(hc, -22);
    switch (cfg.headStyle) {
      case 'soft_waves':
        return `<path d="M68 78 Q62 126 74 156 Q90 162 92 126 L148 126 Q150 162 166 156 Q178 126 172 78 Q166 36 120 34 Q74 36 68 78 Z" fill="${hcDark}"/>`;
      case 'high_ponytail':
        return `<path d="M142 36 Q182 28 186 78 Q184 114 164 118 Q168 82 146 60 Z" fill="${hcDark}" stroke="${adjustHex(hc, -34)}" stroke-width="1.4"/>`;
      case 'curly_puff':
        return `
          <g fill="${hcDark}">
            <circle cx="80" cy="54" r="22"/><circle cx="104" cy="40" r="24"/>
            <circle cx="136" cy="40" r="24"/><circle cx="160" cy="54" r="22"/>
            <circle cx="72" cy="78" r="18"/><circle cx="168" cy="78" r="18"/>
          </g>`;
      case 'sleek_bob':
        return `<path d="M70 76 Q66 118 76 134 L94 128 L146 128 L164 134 Q174 118 170 76 Q164 36 120 34 Q76 36 70 76 Z" fill="${hcDark}"/>`;
      case 'wolf_cut':
        return `<path d="M66 84 L58 134 L78 128 L82 146 L158 146 L162 128 L182 134 L174 84 Q166 34 120 32 Q74 34 66 84 Z" fill="${hcDark}"/>`;
      default:
        return '';
    }
  }

  function renderHumanArmsAndBody(cfg, skin, outfitExtras) {
    const p = cfg.outfitPrimary;
    const pDark = adjustHex(p, -22);
    const a = cfg.outfitAccent;
    return `
      <g class="av-body-human">
        <!-- Relaxed natural arms & hands -->
        <path d="M74 146 Q52 162 49 206 Q48 220 60 222 Q70 220 73 202 L80 166 Z" fill="${pDark}"/>
        <path d="M166 146 Q188 162 191 206 Q192 220 180 222 Q170 220 167 202 L160 166 Z" fill="${pDark}"/>
        <ellipse cx="58" cy="224" rx="9.5" ry="10.5" fill="${skin.base}" stroke="${skin.shadow}" stroke-width="1"/>
        <ellipse cx="182" cy="224" rx="9.5" ry="10.5" fill="${skin.base}" stroke="${skin.shadow}" stroke-width="1"/>
        <!-- Lower casual trousers / legs for full body -->
        <path d="M84 228 L156 228 L158 272 L126 272 L120 242 L114 272 L82 272 Z" fill="#2A324D"/>
        <line x1="120" y1="242" x2="120" y2="272" stroke="#1E2438" stroke-width="2"/>
        <!-- Soft rounded torso silhouette -->
        <path d="M72 146 Q74 130 98 128 L142 128 Q166 130 168 146 L162 232 Q120 238 78 232 Z" fill="${p}" stroke="${adjustHex(p, -28)}" stroke-width="1.4"/>
        <!-- Subtle shoulder highlight & fabric fold lines -->
        <path d="M78 145 Q96 132 104 134" fill="none" stroke="rgba(255,255,255,0.22)" stroke-width="2.2" stroke-linecap="round"/>
        <path d="M136 134 Q144 132 162 145" fill="none" stroke="rgba(255,255,255,0.22)" stroke-width="2.2" stroke-linecap="round"/>
        ${outfitExtras(p, pDark, a)}
      </g>`;
  }

  function renderOutfitLayer(cfg, skin) {
    return renderHumanArmsAndBody(cfg, skin, (p, pDark, a) => {
      switch (cfg.outfitStyle) {
        case 'varsity_bomber':
          return `
            <path d="M74 146 Q52 162 49 206 L72 204 L79 166 Z" fill="${a}"/>
            <path d="M166 146 Q188 162 191 206 L168 204 L161 166 Z" fill="${a}"/>
            <path d="M98 130 Q120 144 142 130 L138 142 Q120 152 102 142 Z" fill="${pDark}"/>
            <line x1="120" y1="145" x2="120" y2="232" stroke="${a}" stroke-width="2.5"/>
            <circle cx="102" cy="170" r="8.5" fill="${a}" opacity="0.9"/>
            <rect x="78" y="220" width="84" height="11" rx="5" fill="${pDark}"/>`;
        case 'striped_sweater':
          return `
            <path d="M76 164 L164 164 M78 184 L162 184 M78 204 L162 204" stroke="${a}" stroke-width="6.5" opacity="0.92"/>
            <path d="M98 128 Q120 142 142 128" fill="none" stroke="${pDark}" stroke-width="6" stroke-linecap="round"/>`;
        case 'denim_jacket':
          return `
            <rect x="103" y="130" width="34" height="102" fill="${a}" rx="4"/>
            <path d="M96 130 L106 176 L92 178 Z" fill="${adjustHex(p, 16)}" stroke="${pDark}" stroke-width="1.2"/>
            <path d="M144 130 L134 176 L148 178 Z" fill="${adjustHex(p, 16)}" stroke="${pDark}" stroke-width="1.2"/>
            <rect x="82" y="176" width="16" height="16" rx="3" fill="${adjustHex(p, -10)}" stroke="rgba(255,255,255,0.28)" stroke-width="1"/>
            <rect x="142" y="176" width="16" height="16" rx="3" fill="${adjustHex(p, -10)}" stroke="rgba(255,255,255,0.28)" stroke-width="1"/>`;
        case 'esports_jersey':
          return `
            <path d="M84 136 L114 170 L82 198 Z" fill="${a}" opacity="0.88"/>
            <path d="M156 136 L126 170 L158 198 Z" fill="${a}" opacity="0.88"/>
            <path d="M100 128 L120 146 L140 128" fill="none" stroke="${a}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
            <rect x="108" y="160" width="24" height="10" rx="5" fill="#1E293B"/>`;
        case 'casual_polo':
          return `
            <path d="M96 128 L116 146 L104 150 Z" fill="${a}" stroke="${pDark}" stroke-width="1"/>
            <path d="M144 128 L124 146 L136 150 Z" fill="${a}" stroke="${pDark}" stroke-width="1"/>
            <rect x="116" y="144" width="8" height="28" rx="3" fill="${a}"/>
            <circle cx="120" cy="153" r="2" fill="${pDark}"/>
            <circle cx="120" cy="163" r="2" fill="${pDark}"/>`;
        case 'overalls':
          return `
            <rect x="78" y="128" width="84" height="104" rx="14" fill="${a}" opacity="0.22"/>
            <rect x="90" y="130" width="12" height="44" rx="4" fill="${pDark}"/>
            <rect x="138" y="130" width="12" height="44" rx="4" fill="${pDark}"/>
            <path d="M84 168 L156 168 L160 232 L80 232 Z" fill="${p}" stroke="${pDark}" stroke-width="1.5"/>
            <circle cx="96" cy="174" r="3" fill="#FBBF24"/>
            <circle cx="144" cy="174" r="3" fill="#FBBF24"/>
            <rect x="104" y="184" width="32" height="24" rx="6" fill="${pDark}" stroke="rgba(255,255,255,0.22)" stroke-width="1"/>`;
        case 'classic_blazer':
          return `
            <polygon points="104,130 136,130 120,192" fill="#FFFFFF"/>
            <polygon points="116,132 124,132 125,176 120,186 115,176" fill="${a}"/>
            <path d="M104 130 L92 174 L120 194 L148 174 L136 130" fill="none" stroke="${pDark}" stroke-width="3"/>
            <rect x="136" y="168" width="16" height="4" rx="2" fill="${a}"/>`;
        case 'cozy_hoodie':
        default:
          return `
            <path d="M90 128 Q120 150 150 128 Q138 148 120 150 Q102 148 90 128 Z" fill="${pDark}"/>
            <path d="M111 146 L111 178" stroke="${a}" stroke-width="3" stroke-linecap="round"/>
            <path d="M129 146 L129 178" stroke="${a}" stroke-width="3" stroke-linecap="round"/>
            <circle cx="111" cy="179" r="2.6" fill="${a}"/>
            <circle cx="129" cy="179" r="2.6" fill="${a}"/>
            <path d="M94 196 L146 196 L152 224 L88 224 Z" fill="${pDark}" opacity="0.65" stroke="rgba(255,255,255,0.14)" stroke-width="1"/>`;
      }
    });
  }

  function renderHumanEyePair(cfg, skin, variant = 'normal') {
    const iris = cfg.eyeColor || '#4B2E1E';
    if (variant === 'cool') {
      return `
        <g class="av-eye-blink">
          <path d="M91 84 Q101 80 110 84" fill="none" stroke="#1E293B" stroke-width="3" stroke-linecap="round"/>
          <path d="M130 84 Q139 80 149 84" fill="none" stroke="#1E293B" stroke-width="3" stroke-linecap="round"/>
        </g>`;
    }
    const rY = variant === 'wide' ? 8.5 : variant === 'focused' ? 6.2 : 7.5;
    return `
      <g class="av-eye-blink">
        <!-- Left eye with sclera, colored iris, dark pupil, upper lash arc & white specular catchlights -->
        <ellipse cx="101" cy="83" rx="8.2" ry="${rY}" fill="#FFFFFF"/>
        <circle cx="102" cy="83.5" r="5" fill="${iris}"/>
        <circle cx="102" cy="83.5" r="2.6" fill="#0F172A"/>
        <circle cx="104" cy="81" r="1.8" fill="#FFFFFF"/>
        <circle cx="99.5" cy="85.5" r="0.9" fill="#FFFFFF" opacity="0.85"/>
        <path d="M92.5 80 Q101 74.5 109.5 80" fill="none" stroke="#1E293B" stroke-width="2.4" stroke-linecap="round"/>

        <!-- Right eye -->
        <ellipse cx="139" cy="83" rx="8.2" ry="${rY}" fill="#FFFFFF"/>
        <circle cx="138" cy="83.5" r="5" fill="${iris}"/>
        <circle cx="138" cy="83.5" r="2.6" fill="#0F172A"/>
        <circle cx="140" cy="81" r="1.8" fill="#FFFFFF"/>
        <circle cx="135.5" cy="85.5" r="0.9" fill="#FFFFFF" opacity="0.85"/>
        <path d="M130.5 80 Q139 74.5 147.5 80" fill="none" stroke="#1E293B" stroke-width="2.4" stroke-linecap="round"/>
      </g>`;
  }

  function renderFaceLayer(cfg, skin) {
    const brow = adjustHex(cfg.hairColor, -10);
    const cheeksAndNose = `
      <ellipse cx="89" cy="94" rx="7.5" ry="4.2" fill="${skin.blush}" opacity="0.34"/>
      <ellipse cx="151" cy="94" rx="7.5" ry="4.2" fill="${skin.blush}" opacity="0.34"/>
      <path d="M119 87 Q117 94 121.5 95.5" fill="none" stroke="${skin.shadow}" stroke-width="2" stroke-linecap="round"/>`;

    switch (cfg.faceStyle) {
      case 'cheerful_grin':
        return `
          <g class="av-face">
            ${cheeksAndNose}
            <path d="M91 71 Q101 66 110 71 M130 71 Q139 66 149 71" fill="none" stroke="${brow}" stroke-width="2.8" stroke-linecap="round"/>
            ${renderHumanEyePair(cfg, skin, 'normal')}
            <path d="M107 102 Q120 115 133 102 Z" fill="#FFFFFF" stroke="#8C423A" stroke-width="2" stroke-linejoin="round"/>
          </g>`;
      case 'focused':
        return `
          <g class="av-face">
            ${cheeksAndNose}
            <path d="M91 72 L110 75 M149 72 L130 75" fill="none" stroke="${brow}" stroke-width="2.9" stroke-linecap="round"/>
            ${renderHumanEyePair(cfg, skin, 'focused')}
            <path d="M111 104 Q120 106 129 104" fill="none" stroke="#8C423A" stroke-width="2.4" stroke-linecap="round"/>
          </g>`;
      case 'playful_smirk':
        return `
          <g class="av-face">
            ${cheeksAndNose}
            <path d="M91 73 Q101 69 110 72 M130 70 Q139 65 149 70" fill="none" stroke="${brow}" stroke-width="2.7" stroke-linecap="round"/>
            ${renderHumanEyePair(cfg, skin, 'normal')}
            <path d="M110 104 Q121 108 132 100" fill="none" stroke="#8C423A" stroke-width="2.5" stroke-linecap="round"/>
          </g>`;
      case 'surprised':
        return `
          <g class="av-face">
            ${cheeksAndNose}
            <path d="M91 68 Q101 62 110 68 M130 68 Q139 62 149 68" fill="none" stroke="${brow}" stroke-width="2.6" stroke-linecap="round"/>
            ${renderHumanEyePair(cfg, skin, 'wide')}
            <ellipse cx="120" cy="105" rx="5.5" ry="6.5" fill="#B94A48" stroke="#8C423A" stroke-width="1.8"/>
          </g>`;
      case 'cool_chill':
        return `
          <g class="av-face">
            ${cheeksAndNose}
            <path d="M91 72 Q101 69 110 72 M130 72 Q139 69 149 72" fill="none" stroke="${brow}" stroke-width="2.7" stroke-linecap="round"/>
            ${renderHumanEyePair(cfg, skin, 'cool')}
            <path d="M109 103 Q120 110 131 103" fill="none" stroke="#8C423A" stroke-width="2.5" stroke-linecap="round"/>
          </g>`;
      case 'warm_smile':
      default:
        return `
          <g class="av-face">
            ${cheeksAndNose}
            <path d="M91 72 Q101 67 110 72 M130 72 Q139 67 149 72" fill="none" stroke="${brow}" stroke-width="2.7" stroke-linecap="round"/>
            ${renderHumanEyePair(cfg, skin, 'normal')}
            <path d="M108 102 Q120 111 132 102" fill="none" stroke="#8C423A" stroke-width="2.6" stroke-linecap="round"/>
          </g>`;
    }
  }

  function renderFrontHairLayer(cfg) {
    const hc = cfg.hairColor;
    const hcDark = adjustHex(hc, -24);
    const hcLight = adjustHex(hc, 28);

    switch (cfg.headStyle) {
      case 'soft_waves':
        return `
          <g class="av-hair-front">
            <path d="M74 78 Q74 34 120 32 Q166 34 166 78 Q154 58 124 54 Q94 56 74 78 Z" fill="${hc}" stroke="${hcDark}" stroke-width="1.2"/>
            <path d="M94 45 Q122 37 148 47" fill="none" stroke="${hcLight}" stroke-width="2.6" opacity="0.55" stroke-linecap="round"/>
          </g>`;
      case 'side_part_fade':
        return `
          <g class="av-hair-front">
            <path d="M76 76 Q76 34 122 31 Q164 34 164 76 L158 60 Q136 48 102 55 L82 66 Z" fill="${hc}" stroke="${hcDark}" stroke-width="1.2"/>
            <path d="M100 42 Q126 36 146 44" fill="none" stroke="${hcLight}" stroke-width="2.2" opacity="0.5" stroke-linecap="round"/>
          </g>`;
      case 'high_ponytail':
        return `
          <g class="av-hair-front">
            <circle cx="144" cy="36" r="8" fill="${cfg.outfitAccent}"/>
            <path d="M76 76 Q76 35 120 32 Q164 35 164 76 Q142 54 120 55 Q98 54 76 76 Z" fill="${hc}" stroke="${hcDark}" stroke-width="1.2"/>
            <path d="M92 44 Q120 36 146 44" fill="none" stroke="${hcLight}" stroke-width="2.4" opacity="0.5" stroke-linecap="round"/>
          </g>`;
      case 'curly_puff':
        return `
          <g class="av-hair-front" fill="${hc}">
            <circle cx="90" cy="54" r="14"/><circle cx="110" cy="46" r="16"/>
            <circle cx="132" cy="46" r="16"/><circle cx="150" cy="54" r="14"/>
          </g>`;
      case 'sleek_bob':
        return `
          <g class="av-hair-front">
            <path d="M74 82 Q74 34 120 32 Q166 34 166 82 L156 76 Q138 52 120 54 Q102 52 84 76 Z" fill="${hc}" stroke="${hcDark}" stroke-width="1.2"/>
            <path d="M92 44 Q120 38 148 44" fill="none" stroke="${hcLight}" stroke-width="2.5" opacity="0.5" stroke-linecap="round"/>
          </g>`;
      case 'wolf_cut':
        return `
          <g class="av-hair-front">
            <path d="M72 80 Q72 34 120 30 Q168 34 168 80 L154 66 L142 52 L130 68 L118 50 L104 68 L92 54 L80 68 Z" fill="${hc}" stroke="${hcDark}" stroke-width="1.2"/>
            <path d="M95 40 Q122 33 146 42" fill="none" stroke="${hcLight}" stroke-width="2.2" opacity="0.45" stroke-linecap="round"/>
          </g>`;
      case 'beanie_hair':
        return `
          <g class="av-hair-front">
            <path d="M76 74 Q82 54 120 52 Q158 54 164 74 Q142 60 120 60 Q98 60 76 74 Z" fill="${hc}"/>
            <path d="M74 64 Q76 24 120 24 Q164 24 166 64 Z" fill="${cfg.outfitPrimary}" stroke="${adjustHex(cfg.outfitPrimary, -20)}" stroke-width="1.4"/>
            <rect x="72" y="54" width="96" height="16" rx="8" fill="${adjustHex(cfg.outfitPrimary, -14)}" stroke="${cfg.outfitAccent}" stroke-width="1.5"/>
          </g>`;
      case 'messy_quiff':
      default:
        return `
          <g class="av-hair-front">
            <path d="M76 78 Q72 44 96 34 Q112 20 132 30 Q154 24 162 46 Q168 62 164 78 Q150 56 124 54 Q96 56 76 78 Z" fill="${hc}" stroke="${hcDark}" stroke-width="1.2"/>
            <path d="M96 38 Q120 30 144 38" fill="none" stroke="${hcLight}" stroke-width="2.5" opacity="0.52" stroke-linecap="round"/>
          </g>`;
    }
  }

  function renderAccessoryLayer(cfg) {
    switch (cfg.backGear) {
      case 'round_glasses':
        return `
          <g class="av-accessory">
            <circle cx="101" cy="83" r="13.5" fill="rgba(255,255,255,0.14)" stroke="#1E293B" stroke-width="2.4"/>
            <circle cx="139" cy="83" r="13.5" fill="rgba(255,255,255,0.14)" stroke="#1E293B" stroke-width="2.4"/>
            <path d="M114.5 83 Q120 80 125.5 83" fill="none" stroke="#1E293B" stroke-width="2.4"/>
            <line x1="78" y1="82" x2="87.5" y2="83" stroke="#1E293B" stroke-width="2"/>
            <line x1="152.5" y1="83" x2="162" y2="82" stroke="#1E293B" stroke-width="2"/>
          </g>`;
      case 'wayfarers':
        return `
          <g class="av-accessory">
            <rect x="85" y="73" width="30" height="20" rx="6" fill="#1E293B" stroke="#0F172A" stroke-width="2"/>
            <rect x="125" y="73" width="30" height="20" rx="6" fill="#1E293B" stroke="#0F172A" stroke-width="2"/>
            <line x1="115" y1="78" x2="125" y2="78" stroke="#0F172A" stroke-width="3"/>
            <line x1="90" y1="77" x2="98" y2="87" stroke="rgba(255,255,255,0.35)" stroke-width="2" stroke-linecap="round"/>
            <line x1="130" y1="77" x2="138" y2="87" stroke="rgba(255,255,255,0.35)" stroke-width="2" stroke-linecap="round"/>
          </g>`;
      case 'headphones':
        return `
          <g class="av-accessory">
            <path d="M68 82 Q68 24 120 24 Q172 24 172 82" fill="none" stroke="#1E293B" stroke-width="7" stroke-linecap="round"/>
            <path d="M68 82 Q68 24 120 24 Q172 24 172 82" fill="none" stroke="${cfg.outfitAccent}" stroke-width="2.2" stroke-linecap="round"/>
            <rect x="61" y="70" width="14" height="28" rx="7" fill="${cfg.outfitPrimary}" stroke="#1E293B" stroke-width="2"/>
            <rect x="165" y="70" width="14" height="28" rx="7" fill="${cfg.outfitPrimary}" stroke="#1E293B" stroke-width="2"/>
          </g>`;
      case 'baseball_cap':
        return `
          <g class="av-accessory">
            <path d="M74 60 Q78 24 120 24 Q162 24 166 60 Z" fill="${cfg.outfitPrimary}" stroke="${adjustHex(cfg.outfitPrimary, -20)}" stroke-width="1.5"/>
            <path d="M76 58 Q128 48 182 62 Q152 68 80 62 Z" fill="${adjustHex(cfg.outfitPrimary, -16)}"/>
            <circle cx="120" cy="40" r="6" fill="${cfg.outfitAccent}"/>
          </g>`;
      case 'freckles_bandage':
        return `
          <g class="av-accessory">
            <circle cx="88" cy="92" r="1.2" fill="#A65E4E" opacity="0.65"/>
            <circle cx="93" cy="95" r="1.2" fill="#A65E4E" opacity="0.65"/>
            <circle cx="85" cy="96" r="1.1" fill="#A65E4E" opacity="0.65"/>
            <rect x="136" y="88" width="18" height="7" rx="3.5" transform="rotate(-10 145 91)" fill="#FEF3C7" stroke="#D97706" stroke-width="1"/>
          </g>`;
      case 'none':
      default:
        return '';
    }
  }

  function renderAvatarSvg(rawConfig, opts = {}) {
    const cfg = sanitizeAvatarConfig(rawConfig);
    const mode = opts.mode === 'portrait' ? 'portrait' : 'full';
    const skin = SKIN_TONES.find(s => s.id === cfg.skinTone) || SKIN_TONES[2];
    const aura = BACKDROP_AURAS.find(a => a.id === cfg.backdropAura) || BACKDROP_AURAS[0];
    const gid = `av${++renderSeq}`;
    const viewBox = mode === 'portrait' ? '48 16 144 138' : '0 0 240 280';

    return `
      <svg class="avatar-svg mode-${mode}" viewBox="${viewBox}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Player Avatar">
        <defs>
          <radialGradient id="${gid}_auraGrad" cx="50%" cy="44%" r="52%">
            <stop offset="0%" stop-color="${aura.hex}" stop-opacity="0.34"/>
            <stop offset="70%" stop-color="${aura.hex}" stop-opacity="0.08"/>
            <stop offset="100%" stop-color="${aura.hex}" stop-opacity="0"/>
          </radialGradient>
          <radialGradient id="${gid}_skinGrad" cx="44%" cy="38%" r="62%">
            <stop offset="0%" stop-color="${skin.rim}"/>
            <stop offset="55%" stop-color="${skin.base}"/>
            <stop offset="100%" stop-color="${skin.shadow}"/>
          </radialGradient>
        </defs>

        <circle cx="120" cy="${mode === 'portrait' ? 88 : 132}" r="${mode === 'portrait' ? 66 : 98}" fill="url(#${gid}_auraGrad)"/>
        ${renderBackHairLayer(cfg)}
        ${renderOutfitLayer(cfg, skin)}

        <!-- Natural curved neck + soft under-jaw shadow -->
        <path d="M107 108 L133 108 L134 132 Q120 142 106 132 Z" fill="${skin.base}"/>
        <path d="M107 112 Q120 124 133 112 L133 121 Q120 129 107 121 Z" fill="${skin.shadow}" opacity="0.65"/>

        <!-- Rounded ears -->
        <ellipse cx="77" cy="87" rx="7.5" ry="10.5" fill="${skin.shadow}"/>
        <ellipse cx="163" cy="87" rx="7.5" ry="10.5" fill="${skin.base}"/>

        <!-- Soft, rounded human jawline and head silhouette -->
        <path d="M78 78 Q78 38 120 38 Q162 38 162 78 Q162 106 144 117 Q132 124 120 124 Q108 124 96 117 Q78 106 78 78 Z" fill="url(#${gid}_skinGrad)"/>

        ${renderFaceLayer(cfg, skin)}
        ${renderFrontHairLayer(cfg)}
        ${renderAccessoryLayer(cfg)}
      </svg>`;
  }

  function renderAvatarHtml(rawConfig, opts = {}) {
    const mode = opts.mode === 'portrait' ? 'portrait' : 'full';
    const interactive = Boolean(opts.interactive);
    const cls = [
      'avatar-renderer',
      `avatar-mode-${mode}`,
      opts.animate !== false && mode === 'full' ? 'avatar-idle-float' : '',
      interactive ? 'is-interactive-avatar' : '',
      opts.className || ''
    ].filter(Boolean).join(' ');
    const clickAttr = interactive ? ` onclick="triggerAvatarJoyReaction(this)" title="Tap to say hi!"` : '';
    return `<div class="${cls}"${clickAttr}>${renderAvatarSvg(rawConfig, opts)}</div>`;
  }

  const RARITY_LIST = {
    COMMON: '#64748B',
    RARE: '#3B82F6',
    EPIC: '#FF6B4A',
    LEGENDARY: '#FBBF24'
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
    const activeTab = options.activeTab || 'head';
    const draft = sanitizeAvatarConfig(options.draftConfig || loadLocalAvatarConfig());
    const playerName = options.playerName || 'Player';
    const level = options.level || 1;
    const aura = getAuraMeta(draft);

    const tabs = [
      { id: 'head', label: 'HAIR' },
      { id: 'eyes', label: 'FACE' },
      { id: 'outfit', label: 'OUTFIT' },
      { id: 'gear', label: 'EXTRAS' },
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
        <div class="aaa-locker-stage party-card" style="--stage-aura-rgb:${aura.rgb}; --stage-aura-hex:${aura.hex};">
          <div class="aaa-locker-stage-head">
            <div>
              <span class="aaa-kicker">AVATAR STUDIO · LV.${level}</span>
              <h2 class="aaa-display-title" style="font-size:1.75rem; margin-top:2px;">${String(playerName).replace(/[<>&"]/g, '')}</h2>
            </div>
            <span class="aaa-rarity-pill" style="background:${aura.hex}18; border-color:${aura.hex}; color:${aura.hex};">${aura.name}</span>
          </div>

          <div class="aaa-hologram-showcase">
            <div class="avatar-bubble-anchor" data-avatar-bubble-anchor></div>
            <div class="aaa-locker-avatar-mount ${options.equipBounce ? 'is-equip-hop' : ''}">
              ${renderAvatarHtml(draft, { mode: 'full', animate: true, interactive: true })}
            </div>
            <div class="tb-studio-disc" aria-hidden="true"></div>
          </div>

          <div class="aaa-locker-stage-actions">
            <button type="button" class="btn-party btn-party-sky" data-locker-action="randomize">🎲 Randomize</button>
            <button type="button" class="btn-party btn-party-coral" data-locker-action="save">✓ Save Avatar</button>
            ${isModal ? `<button type="button" class="btn-party btn-party-subtle" data-locker-action="close">Back to Lobby</button>` : ''}
          </div>
        </div>

        <div class="aaa-locker-drawer party-card">
          <div class="aaa-locker-tabs" role="tablist">
            ${tabs.map(t => `
              <button type="button" role="tab" aria-selected="${activeTab === t.id}" class="aaa-locker-tab ${activeTab === t.id ? 'active' : ''}" data-locker-tab="${t.id}">
                ${t.label}
              </button>`).join('')}
          </div>

          <div class="aaa-locker-drawer-body">
            ${activeTab === 'colors' ? `
              <div class="aaa-color-section">
                <div class="aaa-color-group">
                  <div class="aaa-color-label">SKIN TONE (8)</div>
                  <div class="aaa-swatch-grid">
                    ${SKIN_TONES.map(s => `
                      <button type="button" class="aaa-swatch-btn ${draft.skinTone === s.id ? 'active' : ''}" title="${s.name}" style="background:${s.base};" data-locker-prop="skinTone" data-locker-val="${s.id}"></button>
                    `).join('')}
                  </div>
                </div>

                <div class="aaa-color-group">
                  <div class="aaa-color-label">EYE COLOR (8)</div>
                  <div class="aaa-swatch-grid">
                    ${EYE_COLORS.map(e => `
                      <button type="button" class="aaa-swatch-btn ${draft.eyeColor.toLowerCase() === e.hex.toLowerCase() ? 'active' : ''}" title="${e.name}" style="background:${e.hex};" data-locker-prop="eyeColor" data-locker-val="${e.hex}"></button>
                    `).join('')}
                  </div>
                </div>

                <div class="aaa-color-group">
                  <div class="aaa-color-label">HAIR COLOR (8)</div>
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
                  <div class="aaa-color-label">STAGE AURA (6)</div>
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
                  <button type="button" class="aaa-wardrobe-tile ${currentVal === item.id ? 'active' : ''}" data-locker-prop="${currentFieldMap[activeTab]}" data-locker-val="${item.id}" style="--tile-rarity:${RARITY_LIST[item.rarity] || '#64748B'};">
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

    container.querySelectorAll('[data-locker-tab]').forEach(btn => {
      btn.onclick = () => { if (options.onTabChange) options.onTabChange(btn.dataset.lockerTab); };
    });
    container.querySelectorAll('[data-locker-prop]').forEach(btn => {
      btn.onclick = () => {
        const next = { ...draft, [btn.dataset.lockerProp]: btn.dataset.lockerVal };
        if (options.onChange) options.onChange(next, { equipped: true });
      };
    });
    container.querySelectorAll('[data-locker-color]').forEach(inp => {
      inp.oninput = () => {
        const next = { ...draft, [inp.dataset.lockerColor]: inp.value };
        if (options.onChange) options.onChange(next, { equipped: false });
      };
    });
    const randBtn = container.querySelector('[data-locker-action="randomize"]');
    if (randBtn) randBtn.onclick = () => options.onRandomize && options.onRandomize();
    const saveBtn = container.querySelector('[data-locker-action="save"]');
    if (saveBtn) saveBtn.onclick = () => options.onSave && options.onSave(draft);
    const closeBtn = container.querySelector('[data-locker-action="close"]');
    if (closeBtn) closeBtn.onclick = () => options.onClose && options.onClose();
  }

  return {
    AVATAR_LOCAL_KEY,
    SKIN_TONES,
    EYE_COLORS,
    HAIR_COLORS,
    OUTFIT_PRIMARIES,
    OUTFIT_ACCENTS,
    HEAD_STYLES,
    FACE_STYLES,
    OUTFIT_STYLES,
    BACK_GEAR,
    BACKDROP_AURAS,
    DEFAULT_AVATAR_CONFIG,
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
