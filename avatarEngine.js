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
    // Male (13)
    { id: 'messy_quiff', name: 'Messy Quiff', gender: 'male', rarity: 'COMMON' },
    { id: 'middle_part_curtains', name: 'Curtain Flow', gender: 'male', rarity: 'EPIC' },
    { id: 'messy_fringe', name: 'Fluffy Fringe', gender: 'male', rarity: 'RARE' },
    { id: 'curly_taper_fade', name: 'Curly Taper Fade', gender: 'male', rarity: 'EPIC' },
    { id: 'curly_fringe_fade', name: 'Curly Fringe Fade', gender: 'male', rarity: 'LEGENDARY' },
    { id: 'wavy_surfer_curls', name: 'Wavy Surfer Curls', gender: 'male', rarity: 'RARE' },
    { id: 'curly_mullet_fade', name: 'Curly Mullet Fade', gender: 'male', rarity: 'LEGENDARY' },
    { id: 'textured_crop', name: 'Textured Crop', gender: 'male', rarity: 'RARE' },
    { id: 'faux_hawk', name: 'Faux Hawk Fade', gender: 'male', rarity: 'EPIC' },
    { id: 'swept_back', name: 'Slick Pompadour', gender: 'male', rarity: 'EPIC' },
    { id: 'man_bun', name: 'Top Knot Fade', gender: 'male', rarity: 'LEGENDARY' },
    { id: 'side_part_fade', name: 'Hard Part Fade', gender: 'male', rarity: 'COMMON' },
    { id: 'buzz_fade', name: 'Skin Fade Buzz', gender: 'male', rarity: 'COMMON' },
    // Female (10)
    { id: 'soft_waves', name: 'Curtain Waves', gender: 'female', rarity: 'RARE' },
    { id: 'long_layered', name: 'Long Layered', gender: 'female', rarity: 'EPIC' },
    { id: 'half_up_claw', name: 'Half-Up Waves', gender: 'female', rarity: 'EPIC' },
    { id: 'high_ponytail', name: 'High Ponytail', gender: 'female', rarity: 'RARE' },
    { id: 'space_buns', name: 'Space Buns', gender: 'female', rarity: 'LEGENDARY' },
    { id: 'hime_cut', name: 'Layered Shag', gender: 'female', rarity: 'EPIC' },
    { id: 'high_puff_braids', name: 'Box Braids', gender: 'female', rarity: 'LEGENDARY' },
    { id: 'sleek_bob', name: 'Glass Bob', gender: 'female', rarity: 'COMMON' },
    { id: 'side_braid', name: 'Side Braid', gender: 'female', rarity: 'RARE' },
    { id: 'low_bun', name: 'Messy Low Bun', gender: 'female', rarity: 'COMMON' },
    // Unisex (3)
    { id: 'wolf_cut', name: 'Wolf Cut', gender: 'unisex', rarity: 'EPIC' },
    { id: 'curly_puff', name: 'Curly Afro Fade', gender: 'unisex', rarity: 'EPIC' },
    { id: 'beanie_hair', name: 'Ribbed Beanie', gender: 'unisex', rarity: 'LEGENDARY' }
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
    // Modern Casual / Graphic
    { id: 'cozy_hoodie', name: 'Cozy Hoodie', gender: 'unisex', category: 'casual', rarity: 'COMMON', defaultPrimary: '#334155', defaultAccent: '#F1F5F9' },
    { id: 'oversized_graphic_tee', name: 'Oversized Graphic Tee', gender: 'unisex', category: 'casual', rarity: 'RARE', defaultPrimary: '#1E293B', defaultAccent: '#FF6B4A' },
    { id: 'zip_hoodie_layer', name: 'Zip Hoodie Over Tee', gender: 'unisex', category: 'casual', rarity: 'RARE', defaultPrimary: '#2A324D', defaultAccent: '#F1F5F9' },
    // Flannel / Layered
    { id: 'denim_jacket', name: 'Denim Over Tee', gender: 'unisex', category: 'casual', rarity: 'RARE', defaultPrimary: '#3B6496', defaultAccent: '#F1F5F9' },
    { id: 'flannel_over_tee', name: 'Plaid Flannel Shirt', gender: 'unisex', category: 'casual', rarity: 'RARE', defaultPrimary: '#991B1B', defaultAccent: '#111827' },
    { id: 'overalls', name: 'Studio Overalls', gender: 'unisex', category: 'casual', rarity: 'EPIC', defaultPrimary: '#335C85', defaultAccent: '#F1F5F9' },
    { id: 'cropped_denim_top', name: 'Cropped Denim Jacket', gender: 'female', category: 'casual', rarity: 'EPIC', defaultPrimary: '#3B6496', defaultAccent: '#EC4899' },
    // Streetwear
    { id: 'varsity_bomber', name: 'Varsity Bomber', gender: 'unisex', category: 'streetwear', rarity: 'RARE', defaultPrimary: '#1E3A8A', defaultAccent: '#F8FAFC' },
    { id: 'puffer_vest', name: 'Street Puffer Vest', gender: 'unisex', category: 'streetwear', rarity: 'EPIC', defaultPrimary: '#1E293B', defaultAccent: '#F1F5F9' },
    { id: 'colorblock_windbreaker', name: 'Colorblock Windbreaker', gender: 'unisex', category: 'streetwear', rarity: 'EPIC', defaultPrimary: '#1E3A8A', defaultAccent: '#10B981' },
    // Smart Casual
    { id: 'striped_sweater', name: 'Striped Sweater', gender: 'unisex', category: 'smart', rarity: 'COMMON', defaultPrimary: '#1E3A8A', defaultAccent: '#F8FAFC' },
    { id: 'casual_polo', name: 'Casual Polo', gender: 'unisex', category: 'smart', rarity: 'COMMON', defaultPrimary: '#0F766E', defaultAccent: '#F8FAFC' },
    { id: 'classic_blazer', name: 'Classic Blazer', gender: 'unisex', category: 'smart', rarity: 'LEGENDARY', defaultPrimary: '#1E293B', defaultAccent: '#B91C1C' },
    { id: 'knit_collar_combo', name: 'Knit Sweater + Shirt', gender: 'male', category: 'smart', rarity: 'RARE', defaultPrimary: '#1E3A8A', defaultAccent: '#FBBF24' },
    { id: 'cardigan_blouse', name: 'Soft Cardigan + Collar', gender: 'female', category: 'smart', rarity: 'RARE', defaultPrimary: '#9D174D', defaultAccent: '#F8FAFC' },
    // Sporty / Athleisure
    { id: 'esports_jersey', name: 'Esports Jersey', gender: 'unisex', category: 'sporty', rarity: 'EPIC', defaultPrimary: '#1E293B', defaultAccent: '#FF6B4A' },
    { id: 'track_jacket', name: 'Retro Track Jacket', gender: 'unisex', category: 'sporty', rarity: 'RARE', defaultPrimary: '#1E3A8A', defaultAccent: '#FFFFFF' },
    // Traditional (2 per gender)
    { id: 'festive_kurta', name: 'Festive Kurta', gender: 'male', category: 'traditional', rarity: 'LEGENDARY', defaultPrimary: '#7C2D12', defaultAccent: '#FBBF24' },
    { id: 'nehru_jacket', name: 'Nehru Jacket + Kurta', gender: 'male', category: 'traditional', rarity: 'LEGENDARY', defaultPrimary: '#1E3A8A', defaultAccent: '#FAF6EE' },
    { id: 'silk_saree', name: 'Silk Saree + Gold Border', gender: 'female', category: 'traditional', rarity: 'LEGENDARY', defaultPrimary: '#991B1B', defaultAccent: '#0F766E' },
    { id: 'kurta_dupatta', name: 'Kurta + Dupatta Set', gender: 'female', category: 'traditional', rarity: 'LEGENDARY', defaultPrimary: '#0F766E', defaultAccent: '#F59E0B' }
  ];

  const BACK_GEAR = [
    { id: 'none', name: 'None', gender: 'unisex', rarity: 'COMMON' },
    { id: 'round_glasses', name: 'Round Glasses', gender: 'unisex', rarity: 'RARE' },
    { id: 'wayfarers', name: 'Wayfarer Shades', gender: 'unisex', rarity: 'EPIC' },
    { id: 'headphones', name: 'Over-Ear Headphones', gender: 'unisex', rarity: 'LEGENDARY' },
    { id: 'baseball_cap', name: 'Baseball Cap', gender: 'unisex', rarity: 'RARE' },
    { id: 'freckles_bandage', name: 'Freckles + Bandage', gender: 'unisex', rarity: 'COMMON' },
    { id: 'crossbody_bag', name: 'Crossbody Bag', gender: 'unisex', rarity: 'RARE' },
    { id: 'campus_lanyard', name: 'Campus Lanyard', gender: 'unisex', rarity: 'COMMON' },
    { id: 'knit_scarf', name: 'Knit Scarf', gender: 'unisex', rarity: 'RARE' },
    { id: 'light_stubble', name: 'Light Stubble', gender: 'male', rarity: 'COMMON' },
    { id: 'neat_beard', name: 'Neat Beard', gender: 'male', rarity: 'RARE' },
    { id: 'bindi_jhumka', name: 'Bindi + Jhumka', gender: 'female', rarity: 'EPIC' },
    { id: 'hair_clip', name: 'Minimal Hair Clip', gender: 'female', rarity: 'COMMON' }
  ];

  const BACKDROP_AURAS = [
    { id: 'sky_pop', name: 'Sky Pop', hex: '#3B82F6', rgb: '59, 130, 246', rarity: 'COMMON' },
    { id: 'sunny_coral', name: 'Sunny Coral', hex: '#FF6B4A', rgb: '255, 107, 74', rarity: 'EPIC' },
    { id: 'mint_pop', name: 'Mint Pop', hex: '#10B981', rgb: '16, 185, 129', rarity: 'RARE' },
    { id: 'solar_gold', name: 'Marigold Gold', hex: '#FBBF24', rgb: '251, 191, 36', rarity: 'LEGENDARY' },
    { id: 'berry_pop', name: 'Berry Punch', hex: '#EC4899', rgb: '236, 72, 153', rarity: 'RARE' },
    { id: 'twilight_indigo', name: 'Cozy Twilight', hex: '#6366F1', rgb: '99, 102, 241', rarity: 'EPIC' }
  ];

  const GENDER_DEFAULTS = {
    male: { headStyle: 'messy_quiff', outfitStyle: 'cozy_hoodie', backGear: 'none' },
    female: { headStyle: 'soft_waves', outfitStyle: 'cozy_hoodie', backGear: 'none' }
  };

  const DEFAULT_AVATAR_CONFIG = {
    gender: 'male',
    skinTone: 'sand',
    eyeColor: '#4B2E1E',
    headStyle: 'messy_quiff',
    hairColor: '#271C19',
    faceStyle: 'warm_smile',
    outfitStyle: 'cozy_hoodie',
    outfitPrimary: '#334155',
    outfitAccent: '#F1F5F9',
    backGear: 'none',
    backdropAura: 'sky_pop'
  };

  function normalizeGender(val) {
    return val === 'female' ? 'female' : 'male';
  }

  function isItemCompatibleWithGender(item, gender) {
    if (!item || !item.gender || item.gender === 'unisex') return true;
    return item.gender === normalizeGender(gender);
  }

  function filterItemsForGender(list, gender) {
    const g = normalizeGender(gender);
    return (Array.isArray(list) ? list : []).filter(item => isItemCompatibleWithGender(item, g));
  }

  function applyGenderSwitch(rawConfig, targetGender) {
    const base = sanitizeAvatarConfig(rawConfig);
    const g = normalizeGender(targetGender);
    const fallback = GENDER_DEFAULTS[g];
    const headItem = HEAD_STYLES.find(x => x.id === base.headStyle);
    const outfitItem = OUTFIT_STYLES.find(x => x.id === base.outfitStyle);
    const gearItem = BACK_GEAR.find(x => x.id === base.backGear);
    return {
      ...base,
      gender: g,
      headStyle: isItemCompatibleWithGender(headItem, g) ? base.headStyle : fallback.headStyle,
      outfitStyle: isItemCompatibleWithGender(outfitItem, g) ? base.outfitStyle : fallback.outfitStyle,
      backGear: isItemCompatibleWithGender(gearItem, g) ? base.backGear : fallback.backGear
    };
  }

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
      gender: normalizeGender(c.gender),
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

  function randomAvatarConfig(genderArg) {
    const pick = arr => arr[Math.floor(Math.random() * arr.length)];
    const gender = genderArg === 'male' || genderArg === 'female' ? genderArg : pick(['male', 'female']);
    const outfit = pick(filterItemsForGender(OUTFIT_STYLES, gender));
    return {
      gender,
      skinTone: pick(SKIN_TONES).id,
      eyeColor: pick(EYE_COLORS).hex,
      headStyle: pick(filterItemsForGender(HEAD_STYLES, gender)).id,
      hairColor: pick(HAIR_COLORS).hex,
      faceStyle: pick(FACE_STYLES).id,
      outfitStyle: outfit.id,
      outfitPrimary: outfit.defaultPrimary || pick(OUTFIT_PRIMARIES).hex,
      outfitAccent: outfit.defaultAccent || pick(OUTFIT_ACCENTS).hex,
      backGear: pick(filterItemsForGender(BACK_GEAR, gender)).id,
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
    const gender = next(['male', 'female']);
    const outfit = next(filterItemsForGender(OUTFIT_STYLES, gender));
    return {
      gender,
      skinTone: next(SKIN_TONES).id,
      eyeColor: next(EYE_COLORS).hex,
      headStyle: next(filterItemsForGender(HEAD_STYLES, gender)).id,
      hairColor: next(HAIR_COLORS).hex,
      faceStyle: next(FACE_STYLES).id,
      outfitStyle: outfit.id,
      outfitPrimary: outfit.defaultPrimary || next(OUTFIT_PRIMARIES).hex,
      outfitAccent: outfit.defaultAccent || next(OUTFIT_ACCENTS).hex,
      backGear: next(filterItemsForGender(BACK_GEAR, gender)).id,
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

  function warmHairHex(hex, mode = 'hi') {
    const clean = safeHex(hex, '#271C19').slice(1);
    const num = parseInt(clean, 16);
    const clamp = v => Math.max(0, Math.min(255, Math.round(v)));
    let r = (num >> 16) & 255;
    let g = (num >> 8) & 255;
    let b = num & 255;
    if (mode === 'hi') {
      r = clamp(r * 1.48 + 30);
      g = clamp(g * 1.38 + 20);
      b = clamp(b * 1.2 + 10);
    } else if (mode === 'mid') {
      r = clamp(r * 1.22 + 12);
      g = clamp(g * 1.18 + 8);
      b = clamp(b * 1.1 + 4);
    } else if (mode === 'dark') {
      r = clamp(r * 0.72);
      g = clamp(g * 0.68);
      b = clamp(b * 0.64);
    } else {
      r = clamp(r * 0.48);
      g = clamp(g * 0.44);
      b = clamp(b * 0.42);
    }
    return `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1)}`;
  }

  function buildHairDefs(gid, cfg) {
    const hc = cfg.hairColor;
    const hcHi = warmHairHex(hc, 'hi');
    const hcMid = warmHairHex(hc, 'mid');
    const hcDark = warmHairHex(hc, 'dark');
    const hcDeep = warmHairHex(hc, 'deep');
    return `
      <linearGradient id="${gid}_hairMain" x1="22%" y1="0%" x2="78%" y2="100%">
        <stop offset="0%" stop-color="${hcMid}"/>
        <stop offset="45%" stop-color="${hc}"/>
        <stop offset="100%" stop-color="${hcDark}"/>
      </linearGradient>
      <linearGradient id="${gid}_hairLit" x1="15%" y1="0%" x2="80%" y2="100%">
        <stop offset="0%" stop-color="${hcHi}"/>
        <stop offset="55%" stop-color="${hcMid}"/>
        <stop offset="100%" stop-color="${hc}"/>
      </linearGradient>
      <linearGradient id="${gid}_hairBack" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="${hcDark}"/>
        <stop offset="65%" stop-color="${hcDeep}"/>
        <stop offset="100%" stop-color="${hcDeep}"/>
      </linearGradient>
      <radialGradient id="${gid}_hairOrb" cx="38%" cy="28%" r="70%">
        <stop offset="0%" stop-color="${hcHi}"/>
        <stop offset="52%" stop-color="${hcMid}"/>
        <stop offset="100%" stop-color="${hcDark}"/>
      </radialGradient>
      <linearGradient id="${gid}_hairSheen" x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stop-color="${hcHi}" stop-opacity="0"/>
        <stop offset="30%" stop-color="${hcHi}" stop-opacity="0.48"/>
        <stop offset="50%" stop-color="#FFF7ED" stop-opacity="0.28"/>
        <stop offset="70%" stop-color="${hcHi}" stop-opacity="0.46"/>
        <stop offset="100%" stop-color="${hcHi}" stop-opacity="0"/>
      </linearGradient>
      <radialGradient id="${gid}_fadeL" cx="35%" cy="15%" r="85%">
        <stop offset="0%" stop-color="${hc}" stop-opacity="0.72"/>
        <stop offset="58%" stop-color="${hc}" stop-opacity="0.24"/>
        <stop offset="100%" stop-color="${hc}" stop-opacity="0"/>
      </radialGradient>
      <radialGradient id="${gid}_fadeR" cx="65%" cy="15%" r="85%">
        <stop offset="0%" stop-color="${hc}" stop-opacity="0.72"/>
        <stop offset="58%" stop-color="${hc}" stop-opacity="0.24"/>
        <stop offset="100%" stop-color="${hc}" stop-opacity="0"/>
      </radialGradient>
      <linearGradient id="${gid}_skinFadeV" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="${hc}" stop-opacity="0.82"/>
        <stop offset="58%" stop-color="${hc}" stop-opacity="0.28"/>
        <stop offset="100%" stop-color="${hc}" stop-opacity="0"/>
      </linearGradient>
      <pattern id="${gid}_buzzTex" width="3" height="3" patternUnits="userSpaceOnUse">
        <circle cx="1" cy="1" r="0.42" fill="rgba(0,0,0,0.18)"/>
      </pattern>`;
  }

  /* Smooth chunky Snapchat Bitmoji-style soft curl puff clump (zero worm squiggles!) */
  function renderBitmojiPuffShading(lobes, gid, hcDark, hcHi) {
    return lobes.map(([d, tone]) =>
      tone === 'shadow'
        ? `<path d="${d}" fill="none" stroke="${hcDark}" stroke-width="2.6" opacity="0.52" stroke-linecap="round"/>`
        : tone === 'fill'
          ? `<path d="${d}" fill="url(#${gid}_hairLit)" opacity="0.52"/>`
          : `<path d="${d}" fill="none" stroke="${hcHi}" stroke-width="3.2" opacity="0.46" stroke-linecap="round"/>`
    ).join('');
  }

  function renderCurvedHairGloss(gid, y = 41, spread = 30) {
    return `<path d="M${120 - spread} ${y + 6} Q120 ${y - 8} ${120 + spread} ${y + 6}" fill="none" stroke="url(#${gid}_hairSheen)" stroke-width="7.2" stroke-linecap="round"/>`;
  }

  function renderBackHairLayer(cfg, gid = 'av0') {
    const hc = cfg.hairColor;
    const hcDark = adjustHex(hc, -24);
    const hcDeep = adjustHex(hc, -38);
    const hcHi = adjustHex(hc, 32);
    switch (cfg.headStyle) {
      case 'soft_waves':
        return `
          <g fill="url(#${gid}_hairBack)">
            <path d="M62 76 Q50 112 62 140 Q56 158 76 164 Q94 162 96 136 L144 136 Q146 162 164 164 Q184 158 178 140 Q190 112 178 76 Q170 26 120 24 Q70 26 62 76 Z"/>
            <path d="M65 108 Q74 128 67 148 M175 108 Q166 128 173 148" fill="none" stroke="${hcDeep}" stroke-width="2" stroke-linecap="round"/>
          </g>`;
      case 'half_up_claw':
        return `
          <g>
            <path d="M62 76 Q50 128 64 180 Q84 186 92 146 L148 146 Q156 186 176 180 Q190 128 178 76 Q170 26 120 24 Q70 26 62 76 Z" fill="url(#${gid}_hairBack)"/>
            <path d="M66 122 Q76 142 68 166 M174 122 Q164 142 172 166" fill="none" stroke="${hcDeep}" stroke-width="2" stroke-linecap="round"/>
          </g>`;
      case 'high_ponytail':
        return `
          <g>
            <path d="M138 30 Q176 18 188 54 Q194 84 178 118 Q170 124 165 114 Q174 88 166 64 Q158 46 138 44 Z" fill="url(#${gid}_hairMain)" stroke="${hcDeep}" stroke-width="1.1"/>
            <path d="M158 34 Q178 52 174 96" fill="none" stroke="${hcHi}" stroke-width="2.4" opacity="0.45" stroke-linecap="round"/>
            <path d="M162 42 Q180 68 170 110" fill="none" stroke="${hcDeep}" stroke-width="1.5" opacity="0.55" stroke-linecap="round"/>
          </g>`;
      case 'space_buns':
        return `
          <g>
            <circle cx="84" cy="40" r="16" fill="url(#${gid}_hairOrb)" stroke="${hcDeep}" stroke-width="1"/>
            <path d="M75 34 Q84 26 93 36" fill="none" stroke="${hcHi}" stroke-width="2" opacity="0.45" stroke-linecap="round"/>
            <circle cx="156" cy="40" r="16" fill="url(#${gid}_hairOrb)" stroke="${hcDeep}" stroke-width="1"/>
            <path d="M147 34 Q156 26 165 36" fill="none" stroke="${hcHi}" stroke-width="2" opacity="0.45" stroke-linecap="round"/>
            <ellipse cx="93" cy="50" rx="6.5" ry="3.2" transform="rotate(-38 93 50)" fill="${cfg.outfitAccent}"/>
            <ellipse cx="147" cy="50" rx="6.5" ry="3.2" transform="rotate(38 147 50)" fill="${cfg.outfitAccent}"/>
          </g>`;
      case 'man_bun':
        return `
          <g>
            <circle cx="120" cy="30" r="11.5" fill="url(#${gid}_hairOrb)" stroke="${hcDeep}" stroke-width="1"/>
            <path d="M113 27 Q120 20 127 27" fill="none" stroke="${hcHi}" stroke-width="1.8" opacity="0.45" stroke-linecap="round"/>
            <rect x="111" y="36" width="18" height="4" rx="2" fill="#1E293B"/>
          </g>`;
      case 'wavy_surfer_curls':
        return `
          <g>
            <path d="M62 76 Q50 100 60 120 Q56 134 72 138 Q86 140 92 128 L148 128 Q154 140 168 138 Q184 134 180 120 Q190 100 178 76 Q170 24 120 22 Q70 24 62 76 Z" fill="url(#${gid}_hairBack)" stroke="${hcDeep}" stroke-width="1.2"/>
            <path d="M62 110 Q72 124 66 134 M178 110 Q168 124 174 134" fill="none" stroke="${hcDark}" stroke-width="2" stroke-linecap="round"/>
          </g>`;
      case 'curly_mullet_fade':
        return `
          <g>
            <path d="M68 92 Q58 114 68 132 Q62 146 78 152 Q92 150 102 142 Q112 152 120 146 Q128 152 138 142 Q148 150 162 152 Q178 146 172 132 Q182 114 172 92 Z" fill="url(#${gid}_hairBack)" stroke="${hcDeep}" stroke-width="1.2"/>
            <path d="M72 122 Q82 136 92 126 M168 122 Q158 136 148 126" fill="none" stroke="${hcHi}" stroke-width="2" opacity="0.26" stroke-linecap="round"/>
          </g>`;
      case 'curly_puff':
        return `
          <g>
            <path d="M62 76 Q52 54 64 38 Q74 22 96 20 Q118 14 144 20 Q166 22 176 38 Q188 54 178 76 Q174 90 162 92 L78 92 Q66 90 62 76 Z" fill="url(#${gid}_hairBack)" stroke="${hcDeep}" stroke-width="1.2"/>
            <path d="M68 48 Q82 28 104 28 M136 28 Q158 28 172 48" fill="none" stroke="${hcHi}" stroke-width="2.4" opacity="0.28" stroke-linecap="round"/>
          </g>`;
      case 'high_puff_braids':
        return `
          <g>
            <path d="M68 74 L60 190 Q66 196 71 190 L76 112 Z" fill="url(#${gid}_hairBack)" stroke="${hcDeep}" stroke-width="1"/>
            <path d="M78 78 L72 198 Q78 204 83 198 L87 118 Z" fill="url(#${gid}_hairMain)" stroke="${hcDeep}" stroke-width="1"/>
            <path d="M172 74 L180 190 Q174 196 169 190 L164 112 Z" fill="url(#${gid}_hairBack)" stroke="${hcDeep}" stroke-width="1"/>
            <path d="M162 78 L168 198 Q162 204 157 198 L153 118 Z" fill="url(#${gid}_hairMain)" stroke="${hcDeep}" stroke-width="1"/>
            <!-- Delicate gold braid cuffs -->
            <rect x="61.5" y="170" width="8.5" height="5" rx="1.5" fill="url(#${gid}_zari)"/>
            <rect x="73.5" y="178" width="8.5" height="5" rx="1.5" fill="url(#${gid}_zari)"/>
            <rect x="170" y="170" width="8.5" height="5" rx="1.5" fill="url(#${gid}_zari)"/>
            <rect x="158" y="178" width="8.5" height="5" rx="1.5" fill="url(#${gid}_zari)"/>
            <path d="M70 76 Q66 118 82 132 L158 132 Q174 118 170 76 Q164 32 120 30 Q76 32 70 76 Z" fill="url(#${gid}_hairBack)"/>
          </g>`;
      case 'sleek_bob':
        return `
          <g>
            <path d="M68 74 Q61 112 72 134 Q82 138 90 128 L150 128 Q158 138 168 134 Q179 112 172 74 Q166 32 120 30 Q74 32 68 74 Z" fill="url(#${gid}_hairBack)"/>
            <path d="M68 118 Q74 130 82 132 M172 118 Q166 130 158 132" fill="none" stroke="${hcDeep}" stroke-width="1.6"/>
          </g>`;
      case 'hime_cut':
        return `
          <g>
            <path d="M67 74 L62 184 Q78 190 90 180 L90 132 L150 132 L150 180 Q162 190 178 184 L173 74 Q166 32 120 30 Q74 32 67 74 Z" fill="url(#${gid}_hairBack)"/>
            <path d="M65 156 L84 156 M156 156 L175 156" stroke="${hcHi}" stroke-width="2" opacity="0.24"/>
          </g>`;
      case 'wolf_cut':
        return `
          <g fill="url(#${gid}_hairBack)">
            <path d="M64 74 Q54 102 64 118 Q52 132 62 146 Q74 148 82 134 Q84 150 96 150 L144 150 Q156 150 158 134 Q166 148 178 146 Q188 132 176 118 Q186 102 176 74 Q168 24 120 22 Q72 24 64 74 Z"/>
            <path d="M64 124 Q74 134 78 142 M176 124 Q166 134 162 142" fill="none" stroke="${hcDeep}" stroke-width="2" stroke-linecap="round"/>
          </g>`;
      case 'long_layered':
        return `
          <g>
            <path d="M64 74 Q54 128 62 198 Q82 206 90 166 L150 166 Q158 206 178 198 Q186 128 176 74 Q168 30 120 28 Q72 30 64 74 Z" fill="url(#${gid}_hairBack)"/>
            <path d="M64 134 Q74 156 68 188 M176 134 Q166 156 172 188" fill="none" stroke="${hcDeep}" stroke-width="2" stroke-linecap="round"/>
            <path d="M68 106 Q62 134 68 158 M172 106 Q178 134 172 158" fill="none" stroke="${hcHi}" stroke-width="2" opacity="0.28" stroke-linecap="round"/>
          </g>`;
      case 'side_braid':
        return `
          <g>
            <path d="M68 76 Q64 114 78 130 L162 130 Q176 114 172 76 Q166 32 120 30 Q74 32 68 76 Z" fill="url(#${gid}_hairBack)"/>
            <!-- Sculpted 3D braided chain -->
            <ellipse cx="152" cy="122" rx="10" ry="8" transform="rotate(-18 152 122)" fill="${hcDark}" stroke="${hcDeep}" stroke-width="1"/>
            <ellipse cx="156" cy="134" rx="9.5" ry="7.5" transform="rotate(18 156 134)" fill="url(#${gid}_hairMain)" stroke="${hcDeep}" stroke-width="1"/>
            <ellipse cx="151" cy="147" rx="9" ry="7.5" transform="rotate(-18 151 147)" fill="${hcDark}" stroke="${hcDeep}" stroke-width="1"/>
            <ellipse cx="156" cy="160" rx="8.5" ry="7" transform="rotate(18 156 160)" fill="url(#${gid}_hairMain)" stroke="${hcDeep}" stroke-width="1"/>
            <ellipse cx="152" cy="173" rx="7.5" ry="6.5" transform="rotate(-16 152 173)" fill="${hcDark}" stroke="${hcDeep}" stroke-width="1"/>
            <rect x="146" y="179" width="12" height="5" rx="2.5" fill="${cfg.outfitAccent}"/>
            <path d="M148 184 Q152 198 156 184 Z" fill="${hc}"/>
          </g>`;
      case 'low_bun':
        return `
          <g>
            <circle cx="154" cy="112" r="20" fill="url(#${gid}_hairOrb)" stroke="${hcDeep}" stroke-width="1.2"/>
            <path d="M144 106 Q156 98 164 110" fill="none" stroke="${hcHi}" stroke-width="2" opacity="0.38" stroke-linecap="round"/>
            <path d="M72 74 Q68 114 86 126 L154 126 Q172 114 168 74 Q164 32 120 30 Q76 32 72 74 Z" fill="url(#${gid}_hairBack)"/>
          </g>`;
      default:
        return '';
    }
  }

  const TORSO_PATH = 'M71 151 Q72 132 95 127 L145 127 Q168 132 169 151 L162 229 Q120 236 78 229 Z';
  const KURTA_PATH = 'M71 151 Q72 132 95 127 L145 127 Q168 132 169 151 L165 247 Q144 252 120 252 Q96 252 75 247 Z';
  const ARM_L_PATH = 'M76 141 Q53 153 48 197 L47 210 Q48 218 59 219 Q69 218 71 206 L74 185 L81 162 Z';
  const ARM_R_PATH = 'M164 141 Q187 153 192 197 L193 210 Q192 218 181 219 Q171 218 169 206 L166 185 L159 162 Z';

  function buildOutfitDefs(gid, cfg, skin) {
    const p = cfg.outfitPrimary;
    const pLight = adjustHex(p, 22);
    const pDark = adjustHex(p, -26);
    const pDeep = adjustHex(p, -44);
    const a = cfg.outfitAccent;
    const aLight = adjustHex(a, 18);
    const aDark = adjustHex(a, -22);
    const armSkinDark = adjustHex(skin.shadow, -10);

    return `
      <clipPath id="${gid}_torsoClip"><path d="${TORSO_PATH}"/></clipPath>
      <clipPath id="${gid}_kurtaClip"><path d="${KURTA_PATH}"/></clipPath>
      <clipPath id="${gid}_armLClip"><path d="${ARM_L_PATH}"/></clipPath>
      <clipPath id="${gid}_armRClip"><path d="${ARM_R_PATH}"/></clipPath>
      <clipPath id="${gid}_sareeSkirtClip"><path d="M77 190 L163 190 L168 272 L72 272 Z"/></clipPath>

      <linearGradient id="${gid}_garment" x1="15%" y1="0%" x2="88%" y2="100%">
        <stop offset="0%" stop-color="${pLight}"/>
        <stop offset="38%" stop-color="${p}"/>
        <stop offset="100%" stop-color="${pDark}"/>
      </linearGradient>
      <linearGradient id="${gid}_garmentDark" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="${adjustHex(p, -8)}"/>
        <stop offset="55%" stop-color="${pDark}"/>
        <stop offset="100%" stop-color="${pDeep}"/>
      </linearGradient>
      <linearGradient id="${gid}_garmentCenter" x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stop-color="${pDark}"/>
        <stop offset="22%" stop-color="${p}"/>
        <stop offset="48%" stop-color="${pLight}"/>
        <stop offset="78%" stop-color="${p}"/>
        <stop offset="100%" stop-color="${pDark}"/>
      </linearGradient>
      <linearGradient id="${gid}_accent" x1="12%" y1="0%" x2="90%" y2="100%">
        <stop offset="0%" stop-color="${aLight}"/>
        <stop offset="45%" stop-color="${a}"/>
        <stop offset="100%" stop-color="${aDark}"/>
      </linearGradient>
      <linearGradient id="${gid}_accentCenter" x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stop-color="${aDark}"/>
        <stop offset="30%" stop-color="${a}"/>
        <stop offset="52%" stop-color="${aLight}"/>
        <stop offset="76%" stop-color="${a}"/>
        <stop offset="100%" stop-color="${aDark}"/>
      </linearGradient>
      <linearGradient id="${gid}_cottonWhite" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#FFFFFF"/>
        <stop offset="55%" stop-color="#F1F5F9"/>
        <stop offset="100%" stop-color="#CBD5E1"/>
      </linearGradient>
      <linearGradient id="${gid}_sleeveL" x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stop-color="${pDeep}"/>
        <stop offset="38%" stop-color="${p}"/>
        <stop offset="70%" stop-color="${pDark}"/>
        <stop offset="100%" stop-color="${pDeep}"/>
      </linearGradient>
      <linearGradient id="${gid}_sleeveR" x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stop-color="${pDeep}"/>
        <stop offset="30%" stop-color="${pDark}"/>
        <stop offset="62%" stop-color="${p}"/>
        <stop offset="100%" stop-color="${pDeep}"/>
      </linearGradient>
      <linearGradient id="${gid}_sleeveLA" x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stop-color="${adjustHex(a, -36)}"/>
        <stop offset="42%" stop-color="${a}"/>
        <stop offset="100%" stop-color="${aDark}"/>
      </linearGradient>
      <linearGradient id="${gid}_sleeveRA" x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stop-color="${aDark}"/>
        <stop offset="58%" stop-color="${a}"/>
        <stop offset="100%" stop-color="${adjustHex(a, -36)}"/>
      </linearGradient>
      <linearGradient id="${gid}_armSkinL" x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stop-color="${armSkinDark}"/>
        <stop offset="45%" stop-color="${skin.base}"/>
        <stop offset="85%" stop-color="${skin.shadow}"/>
      </linearGradient>
      <linearGradient id="${gid}_armSkinR" x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="15%" stop-color="${skin.shadow}"/>
        <stop offset="55%" stop-color="${skin.base}"/>
        <stop offset="100%" stop-color="${armSkinDark}"/>
      </linearGradient>
      <linearGradient id="${gid}_jeans" x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stop-color="#1A2233"/>
        <stop offset="28%" stop-color="#32415E"/>
        <stop offset="50%" stop-color="#1A2233"/>
        <stop offset="72%" stop-color="#32415E"/>
        <stop offset="100%" stop-color="#151C2B"/>
      </linearGradient>
      <linearGradient id="${gid}_chinos" x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stop-color="#222732"/>
        <stop offset="26%" stop-color="#3E4656"/>
        <stop offset="50%" stop-color="#1F242F"/>
        <stop offset="74%" stop-color="#3E4656"/>
        <stop offset="100%" stop-color="#1B1F29"/>
      </linearGradient>
      <linearGradient id="${gid}_ivory" x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stop-color="#D8CCB4"/>
        <stop offset="30%" stop-color="#FAF6EE"/>
        <stop offset="50%" stop-color="#DDD1BA"/>
        <stop offset="72%" stop-color="#FAF6EE"/>
        <stop offset="100%" stop-color="#CBBFA7"/>
      </linearGradient>
      <linearGradient id="${gid}_zari" x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stop-color="#B45309"/>
        <stop offset="26%" stop-color="#FDE68A"/>
        <stop offset="52%" stop-color="#D97706"/>
        <stop offset="78%" stop-color="#FEF08A"/>
        <stop offset="100%" stop-color="#92400E"/>
      </linearGradient>
      <linearGradient id="${gid}_zipper" x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stop-color="#475569"/>
        <stop offset="50%" stop-color="#F1F5F9"/>
        <stop offset="100%" stop-color="#334155"/>
      </linearGradient>
      <linearGradient id="${gid}_shadeV" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="rgba(15,23,42,0.28)"/>
        <stop offset="100%" stop-color="rgba(15,23,42,0)"/>
      </linearGradient>
      <pattern id="${gid}_plaid" width="20" height="20" patternUnits="userSpaceOnUse">
        <rect width="20" height="20" fill="${p}"/>
        <rect x="0" y="6" width="20" height="6" fill="${pDeep}" opacity="0.48"/>
        <rect x="6" y="0" width="6" height="20" fill="${pDeep}" opacity="0.48"/>
        <rect x="0" y="8.5" width="20" height="1.5" fill="${a}" opacity="0.72"/>
        <rect x="8.5" y="0" width="1.5" height="20" fill="${a}" opacity="0.72"/>
        <line x1="0" y1="16" x2="20" y2="16" stroke="rgba(255,255,255,0.22)" stroke-width="0.9"/>
        <line x1="16" y1="0" x2="16" y2="20" stroke="rgba(255,255,255,0.22)" stroke-width="0.9"/>
      </pattern>
      <pattern id="${gid}_rib" width="5" height="12" patternUnits="userSpaceOnUse">
        <rect width="2" height="12" fill="rgba(15,23,42,0.16)"/>
        <rect x="2" width="1" height="12" fill="rgba(255,255,255,0.08)"/>
      </pattern>
      <pattern id="${gid}_zariDots" width="10" height="10" patternUnits="userSpaceOnUse">
        <polygon points="5,1.5 7.5,5 5,8.5 2.5,5" fill="#FDE68A" opacity="0.65"/>
        <circle cx="5" cy="5" r="0.9" fill="#92400E" opacity="0.55"/>
      </pattern>`;
  }

  function renderHands(skin) {
    const sh = skin.shadow;
    return `
      <!-- Natural contoured hands with thumb silhouette -->
      <g>
        <path d="M51 215 Q47 224 51 232 Q55 237 62 234 Q68 231 67 222 Q68 219 64 216 Q60 213 56 213 Z" fill="${skin.base}" stroke="${sh}" stroke-width="1"/>
        <path d="M62 217 Q67 219 66 225" fill="none" stroke="${sh}" stroke-width="1" stroke-linecap="round"/>
        <path d="M189 215 Q193 224 189 232 Q185 237 178 234 Q172 231 173 222 Q172 219 176 216 Q180 213 184 213 Z" fill="${skin.base}" stroke="${sh}" stroke-width="1"/>
        <path d="M178 217 Q173 219 174 225" fill="none" stroke="${sh}" stroke-width="1" stroke-linecap="round"/>
      </g>`;
  }

  function renderBottoms(gid, style, cfg) {
    const p = cfg.outfitPrimary;
    const pDark = adjustHex(p, -26);
    const a = cfg.outfitAccent;
    switch (style) {
      case 'saree_skirt':
        return `
          <g>
            <path d="M77 190 L163 190 L169 272 L71 272 Z" fill="url(#${gid}_garmentCenter)" stroke="${pDark}" stroke-width="1.2"/>
            <g clip-path="url(#${gid}_sareeSkirtClip)">
              <!-- Graceful pleated saree drapes -->
              <path d="M89 190 Q86 232 82 272" stroke="rgba(15,23,42,0.28)" stroke-width="3" fill="none"/>
              <path d="M101 190 Q99 232 97 272" stroke="rgba(255,255,255,0.2)" stroke-width="2" fill="none"/>
              <path d="M111 190 Q110 232 109 272" stroke="rgba(15,23,42,0.32)" stroke-width="3.2" fill="none"/>
              <path d="M122 190 Q122 232 122 272" stroke="rgba(255,255,255,0.22)" stroke-width="2.2" fill="none"/>
              <path d="M132 190 Q133 232 135 272" stroke="rgba(15,23,42,0.3)" stroke-width="3" fill="none"/>
              <path d="M144 190 Q146 232 149 272" stroke="rgba(255,255,255,0.16)" stroke-width="2" fill="none"/>
              <path d="M153 190 Q157 232 162 272" stroke="rgba(15,23,42,0.28)" stroke-width="3" fill="none"/>
              <!-- Center waist tuck shadow -->
              <rect x="74" y="190" width="92" height="14" fill="url(#${gid}_shadeV)"/>
              <!-- Woven metallic gold zari bottom border -->
              <rect x="70" y="248" width="100" height="24" fill="url(#${gid}_zari)"/>
              <rect x="70" y="253" width="100" height="12" fill="url(#${gid}_zariDots)"/>
              <line x1="70" y1="248" x2="170" y2="248" stroke="#92400E" stroke-width="1.2"/>
              <line x1="70" y1="243" x2="170" y2="243" stroke="${a}" stroke-width="3"/>
              <line x1="70" y1="266" x2="170" y2="266" stroke="#92400E" stroke-width="1.4"/>
            </g>
          </g>`;
      case 'churidar':
        return `
          <g>
            <path d="M84 226 L156 226 L154 272 L125 272 L120 245 L115 272 L86 272 Z" fill="url(#${gid}_ivory)" stroke="#B8AC96" stroke-width="1.1"/>
            <path d="M87 262 Q100 265 114 262 M126 262 Q140 265 153 262" fill="none" stroke="rgba(120,113,108,0.32)" stroke-width="1.2"/>
          </g>`;
      case 'palazzo':
        return `
          <g>
            <path d="M82 226 L158 226 L163 272 L125 272 L120 244 L115 272 L77 272 Z" fill="url(#${gid}_ivory)" stroke="#B8AC96" stroke-width="1.1"/>
            <path d="M77 265 L115 265 M125 265 L163 265" stroke="#D97706" stroke-width="1.8" opacity="0.65"/>
            <path d="M97 238 L94 270 M143 238 L146 270" stroke="rgba(120,113,108,0.22)" stroke-width="1.3"/>
          </g>`;
      case 'chinos':
        return `
          <g>
            <path d="M82 224 L158 224 L156 272 L125 272 L120 244 L115 272 L84 272 Z" fill="url(#${gid}_chinos)" stroke="#111827" stroke-width="1.2"/>
            <line x1="100" y1="234" x2="99" y2="271" stroke="rgba(255,255,255,0.08)" stroke-width="1.2"/>
            <line x1="140" y1="234" x2="141" y2="271" stroke="rgba(255,255,255,0.08)" stroke-width="1.2"/>
            <path d="M120 244 L120 272" stroke="#0F172A" stroke-width="2.4"/>
          </g>`;
      case 'high_waist':
        return `
          <g>
            <path d="M80 202 L160 202 L159 272 L125 272 L120 244 L115 272 L81 272 Z" fill="url(#${gid}_jeans)" stroke="#111827" stroke-width="1.2"/>
            <rect x="79" y="202" width="82" height="10" rx="2" fill="#1E293B" stroke="#0F172A" stroke-width="1"/>
            <line x1="120" y1="212" x2="120" y2="244" stroke="rgba(15,23,42,0.55)" stroke-width="1.6"/>
            <circle cx="120" cy="207" r="2.2" fill="#D4AF37" stroke="#78350F" stroke-width="0.7"/>
            <path d="M84 214 Q92 222 97 215 M156 214 Q148 222 143 215" fill="none" stroke="rgba(255,255,255,0.16)" stroke-width="1.2"/>
            <rect x="94" y="201" width="3" height="11" fill="#334155"/>
            <rect x="143" y="201" width="3" height="11" fill="#334155"/>
            <line x1="100" y1="226" x2="99" y2="270" stroke="rgba(255,255,255,0.07)" stroke-width="1.2"/>
            <line x1="140" y1="226" x2="141" y2="270" stroke="rgba(255,255,255,0.07)" stroke-width="1.2"/>
          </g>`;
      case 'joggers':
        return `
          <g>
            <path d="M82 224 L158 224 L155 272 L126 272 L120 245 L114 272 L85 272 Z" fill="url(#${gid}_chinos)" stroke="#111827" stroke-width="1.2"/>
            <path d="M86 244 Q98 247 110 244 M130 244 Q142 247 154 244" fill="none" stroke="rgba(255,255,255,0.08)" stroke-width="1.2"/>
            <path d="M83 226 L88 242 M157 226 L152 242" stroke="rgba(255,255,255,0.14)" stroke-width="1.1"/>
          </g>`;
      case 'overalls_legs':
        return `
          <g>
            <path d="M81 220 L159 220 L157 272 L125 272 L120 244 L115 272 L83 272 Z" fill="url(#${gid}_garmentCenter)" stroke="${pDark}" stroke-width="1.2"/>
            <line x1="120" y1="226" x2="120" y2="245" stroke="rgba(15,23,42,0.35)" stroke-width="1.6"/>
            <line x1="100" y1="228" x2="99" y2="270" stroke="rgba(255,255,255,0.12)" stroke-width="1.2" stroke-dasharray="3 2"/>
            <line x1="140" y1="228" x2="141" y2="270" stroke="rgba(255,255,255,0.12)" stroke-width="1.2" stroke-dasharray="3 2"/>
          </g>`;
      case 'jeans':
      default:
        return `
          <g>
            <path d="M82 224 L158 224 L156 272 L125 272 L120 244 L115 272 L84 272 Z" fill="url(#${gid}_jeans)" stroke="#111827" stroke-width="1.2"/>
            <path d="M85 227 Q92 236 98 228 M155 227 Q148 236 142 228" fill="none" stroke="rgba(255,255,255,0.16)" stroke-width="1.2"/>
            <line x1="120" y1="225" x2="120" y2="272" stroke="#0F172A" stroke-width="2"/>
            <path d="M97 238 Q95 256 98 270 M143 238 Q145 256 142 270" fill="none" stroke="rgba(255,255,255,0.06)" stroke-width="2"/>
          </g>`;
    }
  }

  function renderArms(gid, style, cfg, skin) {
    const p = cfg.outfitPrimary;
    const pDark = adjustHex(p, -26);
    const a = cfg.outfitAccent;
    const aDark = adjustHex(a, -22);
    const strokeP = adjustHex(p, -34);

    switch (style) {
      case 'short_tee':
        return `
          <g>
            <path d="${ARM_L_PATH}" fill="url(#${gid}_armSkinL)" stroke="${skin.shadow}" stroke-width="0.9"/>
            <path d="${ARM_R_PATH}" fill="url(#${gid}_armSkinR)" stroke="${skin.shadow}" stroke-width="0.9"/>
            <!-- Soft sleeve shadow cast onto bare biceps -->
            <path d="M51 178 Q62 183 75 180 L76 186 Q62 189 50 184 Z" fill="rgba(15,23,42,0.18)"/>
            <path d="M189 178 Q178 183 165 180 L164 186 Q178 189 190 184 Z" fill="rgba(15,23,42,0.18)"/>
            <!-- Relaxed fitted short sleeves -->
            <path d="M77 137 Q54 148 50 179 Q62 184 75 180 L81 160 Z" fill="url(#${gid}_sleeveL)" stroke="${strokeP}" stroke-width="1.1"/>
            <path d="M163 137 Q186 148 190 179 Q178 184 165 180 L159 160 Z" fill="url(#${gid}_sleeveR)" stroke="${strokeP}" stroke-width="1.1"/>
            <path d="M52 175 Q63 179 74 176 M188 175 Q177 179 166 176" fill="none" stroke="rgba(255,255,255,0.2)" stroke-width="1" stroke-dasharray="2 2"/>
          </g>`;
      case 'short_tee_accent':
        return `
          <g>
            <path d="${ARM_L_PATH}" fill="url(#${gid}_armSkinL)" stroke="${skin.shadow}" stroke-width="0.9"/>
            <path d="${ARM_R_PATH}" fill="url(#${gid}_armSkinR)" stroke="${skin.shadow}" stroke-width="0.9"/>
            <path d="M51 176 Q62 181 75 178 L76 184 Q62 187 50 182 Z" fill="rgba(15,23,42,0.18)"/>
            <path d="M189 176 Q178 181 165 178 L164 184 Q178 187 190 182 Z" fill="rgba(15,23,42,0.18)"/>
            <path d="M77 137 Q54 148 50 177 Q62 182 75 178 L81 160 Z" fill="url(#${gid}_sleeveLA)" stroke="${aDark}" stroke-width="1.1"/>
            <path d="M163 137 Q186 148 190 177 Q178 182 165 178 L159 160 Z" fill="url(#${gid}_sleeveRA)" stroke="${aDark}" stroke-width="1.1"/>
          </g>`;
      case 'short_raglan':
        return `
          <g>
            <path d="${ARM_L_PATH}" fill="url(#${gid}_armSkinL)" stroke="${skin.shadow}" stroke-width="0.9"/>
            <path d="${ARM_R_PATH}" fill="url(#${gid}_armSkinR)" stroke="${skin.shadow}" stroke-width="0.9"/>
            <path d="M77 136 Q54 147 50 178 Q62 183 75 179 L81 159 Z" fill="url(#${gid}_sleeveL)" stroke="${strokeP}" stroke-width="1.1"/>
            <path d="M163 136 Q186 147 190 178 Q178 183 165 179 L159 159 Z" fill="url(#${gid}_sleeveR)" stroke="${strokeP}" stroke-width="1.1"/>
            <path d="M51 174 Q62 179 75 175 M189 174 Q178 179 165 175" fill="none" stroke="${a}" stroke-width="3.2"/>
          </g>`;
      case 'short_blouse':
        return `
          <g>
            <path d="${ARM_L_PATH}" fill="url(#${gid}_armSkinL)" stroke="${skin.shadow}" stroke-width="0.9"/>
            <path d="${ARM_R_PATH}" fill="url(#${gid}_armSkinR)" stroke="${skin.shadow}" stroke-width="0.9"/>
            <!-- Delicate gold bangles on bare wrists -->
            <path d="M50 207 Q59 211 69 208 M50 211 Q59 215 68 212" fill="none" stroke="url(#${gid}_zari)" stroke-width="2.1" stroke-linecap="round"/>
            <path d="M190 207 Q181 211 171 208 M190 211 Q181 215 172 212" fill="none" stroke="url(#${gid}_zari)" stroke-width="2.1" stroke-linecap="round"/>
            <!-- Fitted silk elbow-sleeve blouse + zari border -->
            <path d="M77 136 Q54 148 49 184 Q62 189 74 185 L81 160 Z" fill="url(#${gid}_sleeveLA)" stroke="${aDark}" stroke-width="1.1"/>
            <path d="M163 136 Q186 148 191 184 Q178 189 166 185 L159 160 Z" fill="url(#${gid}_sleeveRA)" stroke="${aDark}" stroke-width="1.1"/>
            <path d="M50 180 Q62 185 74 181" fill="none" stroke="url(#${gid}_zari)" stroke-width="3.6"/>
            <path d="M190 180 Q178 185 166 181" fill="none" stroke="url(#${gid}_zari)" stroke-width="3.6"/>
          </g>`;
      case 'long_rolled':
        return `
          <g>
            <path d="${ARM_L_PATH}" fill="url(#${gid}_armSkinL)" stroke="${skin.shadow}" stroke-width="0.9"/>
            <path d="${ARM_R_PATH}" fill="url(#${gid}_armSkinR)" stroke="${skin.shadow}" stroke-width="0.9"/>
            <g clip-path="url(#${gid}_armLClip)">
              <rect x="44" y="136" width="42" height="58" fill="url(#${gid}_plaid)"/>
              <rect x="44" y="136" width="42" height="58" fill="url(#${gid}_shadeV)" opacity="0.4"/>
            </g>
            <g clip-path="url(#${gid}_armRClip)">
              <rect x="154" y="136" width="42" height="58" fill="url(#${gid}_plaid)"/>
              <rect x="154" y="136" width="42" height="58" fill="url(#${gid}_shadeV)" opacity="0.4"/>
            </g>
            <path d="M49 187 Q62 192 73 189 L72 196 Q61 199 48 194 Z" fill="${pDark}" stroke="${adjustHex(p, -38)}" stroke-width="1"/>
            <path d="M191 187 Q178 192 167 189 L168 196 Q179 199 192 194 Z" fill="${pDark}" stroke="${adjustHex(p, -38)}" stroke-width="1"/>
          </g>`;
      case 'long_accent':
        return `
          <g>
            <path d="${ARM_L_PATH}" fill="url(#${gid}_sleeveLA)" stroke="${aDark}" stroke-width="1.1"/>
            <path d="${ARM_R_PATH}" fill="url(#${gid}_sleeveRA)" stroke="${aDark}" stroke-width="1.1"/>
            <path d="M56 179 Q63 183 70 181 M184 179 Q177 183 170 181" fill="none" stroke="rgba(15,23,42,0.18)" stroke-width="1.4" stroke-linecap="round"/>
            <path d="M47 208 Q59 213 70 209 L69 217 Q58 221 48 216 Z" fill="${pDark}" stroke="${strokeP}" stroke-width="0.9"/>
            <path d="M193 208 Q181 213 170 209 L171 217 Q182 221 192 216 Z" fill="${pDark}" stroke="${strokeP}" stroke-width="0.9"/>
          </g>`;
      case 'long_accent_varsity':
        return `
          <g>
            <path d="${ARM_L_PATH}" fill="url(#${gid}_sleeveLA)" stroke="${aDark}" stroke-width="1.1"/>
            <path d="${ARM_R_PATH}" fill="url(#${gid}_sleeveRA)" stroke="${aDark}" stroke-width="1.1"/>
            <path d="M56 179 Q63 183 70 181 M184 179 Q177 183 170 181" fill="none" stroke="rgba(15,23,42,0.16)" stroke-width="1.5" stroke-linecap="round"/>
            <path d="M47 207 Q59 212 70 208 L69 218 Q58 221 48 216 Z" fill="${pDark}" stroke="${strokeP}" stroke-width="0.9"/>
            <path d="M193 207 Q181 212 170 208 L171 218 Q182 221 192 216 Z" fill="${pDark}" stroke="${strokeP}" stroke-width="0.9"/>
            <path d="M48 212 Q59 216 70 213 M192 212 Q181 216 170 213" fill="none" stroke="#FFFFFF" stroke-width="1.8"/>
          </g>`;
      case 'long_striped':
        return `
          <g>
            <path d="${ARM_L_PATH}" fill="url(#${gid}_sleeveL)" stroke="${strokeP}" stroke-width="1.1"/>
            <path d="${ARM_R_PATH}" fill="url(#${gid}_sleeveR)" stroke="${strokeP}" stroke-width="1.1"/>
            <g clip-path="url(#${gid}_armLClip)">
              <path d="M72 141 Q53 162 50 216" fill="none" stroke="${a}" stroke-width="2.6"/>
              <path d="M76 144 Q58 164 55 216" fill="none" stroke="${a}" stroke-width="2.2" opacity="0.9"/>
            </g>
            <g clip-path="url(#${gid}_armRClip)">
              <path d="M168 141 Q187 162 190 216" fill="none" stroke="${a}" stroke-width="2.6"/>
              <path d="M164 144 Q182 164 185 216" fill="none" stroke="${a}" stroke-width="2.2" opacity="0.9"/>
            </g>
            <path d="M47 208 Q59 213 70 209 L69 217 Q58 221 48 216 Z" fill="${pDark}"/>
            <path d="M193 208 Q181 213 170 209 L171 217 Q182 221 192 216 Z" fill="${pDark}"/>
          </g>`;
      case 'long_shirt_peek':
        return `
          <g>
            <path d="${ARM_L_PATH}" fill="url(#${gid}_sleeveL)" stroke="${strokeP}" stroke-width="1.1"/>
            <path d="${ARM_R_PATH}" fill="url(#${gid}_sleeveR)" stroke="${strokeP}" stroke-width="1.1"/>
            <path d="M55 178 Q63 182 70 180 M185 178 Q177 182 170 180" fill="none" stroke="rgba(15,23,42,0.22)" stroke-width="1.4" stroke-linecap="round"/>
            <path d="M48 205 Q59 210 70 206 L69 212 Q58 216 48 212 Z" fill="${pDark}"/>
            <path d="M192 205 Q181 210 170 206 L171 212 Q182 216 192 212 Z" fill="${pDark}"/>
            <path d="M48 212 Q59 216 69 213 L68 218 Q58 221 49 217 Z" fill="#F8FAFC" stroke="#CBD5E1" stroke-width="0.7"/>
            <path d="M192 212 Q181 216 171 213 L172 218 Q182 221 191 217 Z" fill="#F8FAFC" stroke="#CBD5E1" stroke-width="0.7"/>
          </g>`;
      case 'long_zari':
        return `
          <g>
            <path d="${ARM_L_PATH}" fill="url(#${gid}_sleeveL)" stroke="${strokeP}" stroke-width="1.1"/>
            <path d="${ARM_R_PATH}" fill="url(#${gid}_sleeveR)" stroke="${strokeP}" stroke-width="1.1"/>
            <path d="M55 180 Q63 184 71 182 M185 180 Q177 184 169 182" fill="none" stroke="rgba(15,23,42,0.18)" stroke-width="1.4" stroke-linecap="round"/>
            <path d="M47 207 Q59 212 70 208 L69 216 Q58 220 48 215 Z" fill="url(#${gid}_zari)"/>
            <path d="M193 207 Q181 212 170 208 L171 216 Q182 220 192 215 Z" fill="url(#${gid}_zari)"/>
          </g>`;
      case 'long_zari_ivory':
        return `
          <g>
            <path d="${ARM_L_PATH}" fill="url(#${gid}_ivory)" stroke="#C2B59D" stroke-width="1.1"/>
            <path d="${ARM_R_PATH}" fill="url(#${gid}_ivory)" stroke="#C2B59D" stroke-width="1.1"/>
            <path d="M55 180 Q63 184 71 182 M185 180 Q177 184 169 182" fill="none" stroke="rgba(120,113,108,0.22)" stroke-width="1.4" stroke-linecap="round"/>
            <path d="M47 208 Q59 213 70 209 L69 216 Q58 219 48 215 Z" fill="url(#${gid}_zari)"/>
            <path d="M193 208 Q181 213 170 209 L171 216 Q182 219 192 215 Z" fill="url(#${gid}_zari)"/>
          </g>`;
      case 'long_ribbed':
        return `
          <g>
            <path d="${ARM_L_PATH}" fill="url(#${gid}_sleeveL)" stroke="${strokeP}" stroke-width="1.1"/>
            <path d="${ARM_R_PATH}" fill="url(#${gid}_sleeveR)" stroke="${strokeP}" stroke-width="1.1"/>
            <path d="M55 178 Q63 182 70 180 M185 178 Q177 182 170 180" fill="none" stroke="rgba(15,23,42,0.22)" stroke-width="1.5" stroke-linecap="round"/>
            <path d="M47 206 Q59 211 70 207 L69 217 Q58 221 48 216 Z" fill="${pDark}"/>
            <path d="M193 206 Q181 211 170 207 L171 217 Q182 221 192 216 Z" fill="${pDark}"/>
            <path d="M47 206 Q59 211 70 207 L69 217 Q58 221 48 216 Z" fill="url(#${gid}_rib)"/>
            <path d="M193 206 Q181 211 170 207 L171 217 Q182 221 192 216 Z" fill="url(#${gid}_rib)"/>
          </g>`;
      case 'long_cuffed_denim':
        return `
          <g>
            <path d="${ARM_L_PATH}" fill="url(#${gid}_sleeveL)" stroke="${strokeP}" stroke-width="1.1"/>
            <path d="${ARM_R_PATH}" fill="url(#${gid}_sleeveR)" stroke="${strokeP}" stroke-width="1.1"/>
            <path d="M55 178 Q63 182 70 180 M185 178 Q177 182 170 180" fill="none" stroke="rgba(15,23,42,0.24)" stroke-width="1.5" stroke-linecap="round"/>
            <path d="M47 205 Q59 210 70 206 L69 216 Q58 220 48 215 Z" fill="${adjustHex(p, 14)}" stroke="${pDark}" stroke-width="1"/>
            <path d="M193 205 Q181 210 170 206 L171 216 Q182 220 192 215 Z" fill="${adjustHex(p, 14)}" stroke="${pDark}" stroke-width="1"/>
            <circle cx="58" cy="211" r="1.6" fill="#D97706"/>
            <circle cx="182" cy="211" r="1.6" fill="#D97706"/>
          </g>`;
      case 'long':
      default:
        return `
          <g>
            <path d="${ARM_L_PATH}" fill="url(#${gid}_sleeveL)" stroke="${strokeP}" stroke-width="1.1"/>
            <path d="${ARM_R_PATH}" fill="url(#${gid}_sleeveR)" stroke="${strokeP}" stroke-width="1.1"/>
            <path d="M55 178 Q63 182 70 180 M185 178 Q177 182 170 180" fill="none" stroke="rgba(15,23,42,0.2)" stroke-width="1.4" stroke-linecap="round"/>
            <path d="M47 207 Q59 212 70 208 L69 216 Q58 220 48 215 Z" fill="${pDark}"/>
            <path d="M193 207 Q181 212 170 208 L171 216 Q182 220 192 215 Z" fill="${pDark}"/>
          </g>`;
    }
  }

  function renderOutfitLayer(cfg, skin, gid = 'av0') {
    const p = cfg.outfitPrimary;
    const pLight = adjustHex(p, 22);
    const pDark = adjustHex(p, -26);
    const pDeep = adjustHex(p, -44);
    const a = cfg.outfitAccent;
    const aDark = adjustHex(a, -22);

    const torsoBase = (fill = `url(#${gid}_garmentCenter)`, pathD = TORSO_PATH) =>
      `<path d="${pathD}" fill="${fill}" stroke="${pDeep}" stroke-width="1.15"/>`;
    const bodyFolds = `
      <path d="M84 152 Q86 164 82 178 M156 152 Q154 164 158 178" fill="none" stroke="rgba(15,23,42,0.16)" stroke-width="1.8" stroke-linecap="round"/>
      <path d="M82 140 Q96 130 107 132" fill="none" stroke="rgba(255,255,255,0.22)" stroke-width="2" stroke-linecap="round"/>
      <path d="M133 132 Q144 130 158 140" fill="none" stroke="rgba(255,255,255,0.18)" stroke-width="1.8" stroke-linecap="round"/>`;

    const build = (armsStyle, bottomsStyle, backBody, collarFront = '') => ({
      back: `
        <g class="av-body-human">
          ${renderHands(skin)}
          ${renderArms(gid, armsStyle, cfg, skin)}
          ${renderBottoms(gid, bottomsStyle, cfg)}
          ${backBody}
        </g>`,
      front: collarFront ? `<g class="av-collar-front">${collarFront}</g>` : ''
    });

    switch (cfg.outfitStyle) {
      case 'varsity_bomber':
        return build(
          'long_accent_varsity',
          'jeans',
          `
            ${torsoBase()}
            <g clip-path="url(#${gid}_torsoClip)">
              ${bodyFolds}
              <!-- Center snap placket + metallic snaps -->
              <rect x="116" y="138" width="8" height="90" fill="${pDark}" opacity="0.55"/>
              <line x1="120" y1="138" x2="120" y2="226" stroke="${pDeep}" stroke-width="1.2"/>
              <circle cx="120" cy="154" r="2.2" fill="#F8FAFC" stroke="#475569" stroke-width="0.7"/>
              <circle cx="120" cy="172" r="2.2" fill="#F8FAFC" stroke="#475569" stroke-width="0.7"/>
              <circle cx="120" cy="190" r="2.2" fill="#F8FAFC" stroke="#475569" stroke-width="0.7"/>
              <circle cx="120" cy="208" r="2.2" fill="#F8FAFC" stroke="#475569" stroke-width="0.7"/>
              <!-- Raglan shoulder seam -->
              <path d="M96 127 Q82 146 76 168 M144 127 Q158 146 164 168" fill="none" stroke="rgba(255,255,255,0.22)" stroke-width="1.4"/>
              <!-- Varsity felt chest patch -->
              <circle cx="98" cy="166" r="10.5" fill="${a}" stroke="#FBBF24" stroke-width="1.8"/>
              <text x="98" y="170.5" text-anchor="middle" font-size="11" font-weight="900" font-family="sans-serif" fill="${pDeep}">Q</text>
              <!-- Slanted leather-trimmed welt pockets -->
              <line x1="84" y1="194" x2="96" y2="210" stroke="${a}" stroke-width="3.6" stroke-linecap="round"/>
              <line x1="156" y1="194" x2="144" y2="210" stroke="${a}" stroke-width="3.6" stroke-linecap="round"/>
              <!-- Striped ribbed bottom hem -->
              <rect x="70" y="218" width="100" height="17" fill="${pDark}"/>
              <rect x="70" y="218" width="100" height="17" fill="url(#${gid}_rib)"/>
              <line x1="70" y1="225" x2="170" y2="225" stroke="${a}" stroke-width="2.4"/>
            </g>`,
          `
            <path d="M99 125 Q120 144 141 125 L144 132 Q120 151 96 132 Z" fill="${pDark}" stroke="${pDeep}" stroke-width="1"/>
            <path d="M99 128 Q120 147 141 128" fill="none" stroke="${a}" stroke-width="2"/>`
        );

      case 'striped_sweater':
        return build(
          'long_ribbed',
          'jeans',
          `
            ${torsoBase()}
            <g clip-path="url(#${gid}_torsoClip)">
              <!-- Gently curved clipped breton stripes -->
              <path d="M68 156 Q120 163 172 156" fill="none" stroke="url(#${gid}_accent)" stroke-width="7"/>
              <path d="M68 175 Q120 182 172 175" fill="none" stroke="url(#${gid}_accent)" stroke-width="7"/>
              <path d="M68 194 Q120 201 172 194" fill="none" stroke="url(#${gid}_accent)" stroke-width="7"/>
              <path d="M68 213 Q120 220 172 213" fill="none" stroke="url(#${gid}_accent)" stroke-width="5"/>
              <rect x="70" y="128" width="100" height="106" fill="url(#${gid}_rib)" opacity="0.4"/>
              ${bodyFolds}
              <!-- Ribbed knit waist hem -->
              <rect x="70" y="220" width="100" height="14" fill="${pDark}"/>
              <rect x="70" y="220" width="100" height="14" fill="url(#${gid}_rib)"/>
            </g>`,
          `
            <path d="M98 124 Q120 141 142 124 L144 131 Q120 149 96 131 Z" fill="${pDark}" stroke="${pDeep}" stroke-width="1"/>
            <path d="M98 124 Q120 141 142 124 L144 131 Q120 149 96 131 Z" fill="url(#${gid}_rib)"/>`
        );

      case 'denim_jacket':
        return build(
          'long_cuffed_denim',
          'chinos',
          `
            ${torsoBase()}
            <g clip-path="url(#${gid}_torsoClip)">
              <!-- Recessed inner crewneck tee + cast shadows -->
              <rect x="103" y="128" width="34" height="106" fill="url(#${gid}_accentCenter)"/>
              <rect x="99" y="128" width="5" height="106" fill="rgba(15,23,42,0.24)"/>
              <rect x="136" y="128" width="5" height="106" fill="rgba(15,23,42,0.24)"/>
              <!-- Denim shoulder yoke & princess seams with amber topstitching -->
              <path d="M72 152 Q88 158 103 154 M168 152 Q152 158 137 154" fill="none" stroke="#F59E0B" stroke-width="1" stroke-dasharray="2.5 2"/>
              <line x1="88" y1="154" x2="88" y2="226" stroke="${pDeep}" stroke-width="1.3"/>
              <line x1="152" y1="154" x2="152" y2="226" stroke="${pDeep}" stroke-width="1.3"/>
              <!-- Pointed buttoned flap chest pockets -->
              <path d="M78 164 L99 164 L99 175 L88.5 180 L78 175 Z" fill="${pLight}" stroke="${pDeep}" stroke-width="1.1"/>
              <circle cx="88.5" cy="173" r="1.9" fill="#F59E0B" stroke="#78350F" stroke-width="0.6"/>
              <path d="M141 164 L162 164 L162 175 L151.5 180 L141 175 Z" fill="${pLight}" stroke="${pDeep}" stroke-width="1.1"/>
              <circle cx="151.5" cy="173" r="1.9" fill="#F59E0B" stroke="#78350F" stroke-width="0.6"/>
              <!-- Open front button placket with brass shank buttons -->
              <rect x="100" y="128" width="5" height="106" fill="${pDark}"/>
              <rect x="135" y="128" width="5" height="106" fill="${pDark}"/>
              <circle cx="102.5" cy="160" r="1.9" fill="#FBBF24" stroke="#78350F" stroke-width="0.6"/>
              <circle cx="102.5" cy="182" r="1.9" fill="#FBBF24" stroke="#78350F" stroke-width="0.6"/>
              <circle cx="102.5" cy="204" r="1.9" fill="#FBBF24" stroke="#78350F" stroke-width="0.6"/>
              <!-- Bottom hem band -->
              <rect x="70" y="220" width="100" height="12" fill="${pDark}"/>
            </g>`,
          `
            <path d="M97 125 Q120 140 143 125 L141 131 Q120 144 99 131 Z" fill="url(#${gid}_accentCenter)"/>
            <path d="M94 125 L108 144 L96 150 L87 132 Z" fill="${pLight}" stroke="${pDeep}" stroke-width="1.1"/>
            <path d="M146 125 L132 144 L144 150 L153 132 Z" fill="${pLight}" stroke="${pDeep}" stroke-width="1.1"/>`
        );

      case 'esports_jersey':
        return build(
          'short_raglan',
          'joggers',
          `
            ${torsoBase()}
            <g clip-path="url(#${gid}_torsoClip)">
              <!-- Sleek modern curved side/shoulder athletic panels -->
              <path d="M68 126 Q98 158 70 232 L66 126 Z" fill="url(#${gid}_accent)" opacity="0.92"/>
              <path d="M172 126 Q142 158 170 232 L174 126 Z" fill="url(#${gid}_accent)" opacity="0.92"/>
              <path d="M74 186 Q120 202 166 186 L166 196 Q120 212 74 196 Z" fill="${pDeep}" opacity="0.5"/>
              <path d="M74 196 Q120 212 166 196" fill="none" stroke="${a}" stroke-width="2"/>
              <!-- Clean chest crest badge -->
              <path d="M94 154 L106 154 L106 164 L100 169 L94 164 Z" fill="#0F172A" stroke="${a}" stroke-width="1.4"/>
              <circle cx="100" cy="160" r="2.2" fill="${a}"/>
              <rect x="118" y="160" width="28" height="4" rx="2" fill="rgba(255,255,255,0.85)"/>
              <rect x="122" y="167" width="20" height="2.6" rx="1.3" fill="${a}" opacity="0.85"/>
              ${bodyFolds}
            </g>`,
          `
            <path d="M99 125 L120 147 L141 125 L138 134 L120 153 L102 134 Z" fill="${pDark}" stroke="${pDeep}" stroke-width="1"/>
            <path d="M100 126 L120 148 L140 126" fill="none" stroke="${a}" stroke-width="2.4" stroke-linejoin="round"/>`
        );

      case 'casual_polo':
        return build(
          'short_tee',
          'chinos',
          `
            ${torsoBase()}
            <g clip-path="url(#${gid}_torsoClip)">
              ${bodyFolds}
              <!-- Narrow stitched pique placket + 2 buttons -->
              <rect x="115" y="136" width="10" height="32" rx="2" fill="${pDark}" stroke="${pDeep}" stroke-width="0.9"/>
              <circle cx="120" cy="148" r="2" fill="#F8FAFC" stroke="#475569" stroke-width="0.6"/>
              <circle cx="120" cy="159" r="2" fill="#F8FAFC" stroke="#475569" stroke-width="0.6"/>
              <!-- Subtle embroidered chest emblem -->
              <circle cx="141" cy="161" r="4" fill="none" stroke="${a}" stroke-width="1.5"/>
              <circle cx="141" cy="161" r="1.4" fill="${a}"/>
              <!-- Soft waist hem double-stitch -->
              <line x1="72" y1="224" x2="168" y2="224" stroke="rgba(255,255,255,0.16)" stroke-width="1.2" stroke-dasharray="3 2"/>
            </g>`,
          `
            <path d="M98 124 L120 144 L104 148 L92 132 Z" fill="${pLight}" stroke="${pDeep}" stroke-width="1.1"/>
            <path d="M142 124 L120 144 L136 148 L148 132 Z" fill="${pLight}" stroke="${pDeep}" stroke-width="1.1"/>
            <path d="M96 127 L107 143 M144 127 L133 143" stroke="${a}" stroke-width="1.5" opacity="0.8"/>`
        );

      case 'overalls':
        return build(
          'short_tee_accent',
          'overalls_legs',
          `
            ${torsoBase(`url(#${gid}_accentCenter)`)}
            <g clip-path="url(#${gid}_torsoClip)">
              <!-- Fitted inner tee shadows under straps -->
              <rect x="86" y="128" width="14" height="44" fill="rgba(15,23,42,0.18)"/>
              <rect x="140" y="128" width="14" height="44" fill="rgba(15,23,42,0.18)"/>
              <!-- Structured denim shoulder straps -->
              <rect x="88" y="126" width="12" height="46" rx="2" fill="url(#${gid}_garment)" stroke="${pDeep}" stroke-width="1"/>
              <rect x="140" y="126" width="12" height="46" rx="2" fill="url(#${gid}_garment)" stroke="${pDeep}" stroke-width="1"/>
              <!-- Denim chest bib + front seam pocket -->
              <path d="M84 166 L156 166 L160 202 L166 232 L74 232 L80 202 Z" fill="url(#${gid}_garmentCenter)" stroke="${pDeep}" stroke-width="1.2"/>
              <path d="M86 169 L154 169" stroke="#FBBF24" stroke-width="1" stroke-dasharray="3 2"/>
              <path d="M104 179 L136 179 L136 199 Q120 205 104 199 Z" fill="${pDark}" stroke="${pDeep}" stroke-width="1"/>
              <line x1="106" y1="183" x2="134" y2="183" stroke="#FBBF24" stroke-width="1" stroke-dasharray="2.5 2"/>
              <!-- Brass clasp buckles & hip buttons -->
              <rect x="89" y="162" width="10" height="10" rx="2" fill="none" stroke="#FBBF24" stroke-width="2"/>
              <circle cx="94" cy="172" r="2.8" fill="#FBBF24" stroke="#78350F" stroke-width="0.7"/>
              <rect x="141" y="162" width="10" height="10" rx="2" fill="none" stroke="#FBBF24" stroke-width="2"/>
              <circle cx="146" cy="172" r="2.8" fill="#FBBF24" stroke="#78350F" stroke-width="0.7"/>
              <circle cx="80" cy="204" r="2.5" fill="#FBBF24" stroke="#78350F" stroke-width="0.7"/>
              <circle cx="160" cy="204" r="2.5" fill="#FBBF24" stroke="#78350F" stroke-width="0.7"/>
            </g>`,
          `
            <path d="M98 124 Q120 140 142 124 L141 130 Q120 145 99 130 Z" fill="${aDark}"/>`
        );

      case 'classic_blazer':
        return build(
          'long_shirt_peek',
          'chinos',
          `
            ${torsoBase()}
            <g clip-path="url(#${gid}_torsoClip)">
              <!-- Crisp white dress shirt opening -->
              <polygon points="103,128 137,128 120,192" fill="url(#${gid}_cottonWhite)"/>
              <!-- Slim tailored silk tie with knot highlight -->
              <polygon points="116,138 124,138 126,174 120,187 114,174" fill="url(#${gid}_accent)" stroke="${aDark}" stroke-width="0.8"/>
              <polygon points="115,131 125,131 123,139 117,139" fill="${a}" stroke="${aDark}" stroke-width="0.8"/>
              <line x1="120" y1="142" x2="120" y2="178" stroke="rgba(255,255,255,0.28)" stroke-width="1.4"/>
              <!-- Cast shadow under lapels -->
              <path d="M101 128 L88 158 L120 194 L152 158 L139 128" fill="none" stroke="rgba(15,23,42,0.25)" stroke-width="5"/>
              <!-- Structured notched lapels -->
              <path d="M103 128 L93 142 L99 147 L92 154 L120 192 L113 158 Z" fill="${pLight}" stroke="${pDeep}" stroke-width="1"/>
              <path d="M137 128 L147 142 L141 147 L148 154 L120 192 L127 158 Z" fill="${pLight}" stroke="${pDeep}" stroke-width="1"/>
              <!-- Front jacket center seam & 2 horn buttons -->
              <line x1="120" y1="192" x2="120" y2="230" stroke="${pDeep}" stroke-width="1.3"/>
              <circle cx="120" cy="200" r="2.6" fill="#1E293B" stroke="#94A3B8" stroke-width="0.7"/>
              <circle cx="120" cy="215" r="2.6" fill="#1E293B" stroke="#94A3B8" stroke-width="0.7"/>
              <!-- Welted breast pocket + crisp folded pocket square -->
              <polygon points="140,164 146,156 151,164" fill="#FFFFFF" stroke="#CBD5E1" stroke-width="0.7"/>
              <rect x="137" y="164" width="18" height="4" rx="1" fill="${pDark}" stroke="${pDeep}" stroke-width="0.8"/>
              <!-- Hip flap pockets -->
              <rect x="82" y="206" width="22" height="5" rx="1" fill="${pDark}" stroke="${pDeep}" stroke-width="0.8"/>
              <rect x="136" y="206" width="22" height="5" rx="1" fill="${pDark}" stroke="${pDeep}" stroke-width="0.8"/>
            </g>`,
          `
            <path d="M103 125 L118 138 L107 141 Z" fill="#FFFFFF" stroke="#CBD5E1" stroke-width="0.8"/>
            <path d="M137 125 L122 138 L133 141 Z" fill="#FFFFFF" stroke="#CBD5E1" stroke-width="0.8"/>
            <path d="M98 125 L103 128 L101 135 L95 130 Z" fill="${pLight}" stroke="${pDeep}" stroke-width="0.9"/>
            <path d="M142 125 L137 128 L139 135 L145 130 Z" fill="${pLight}" stroke="${pDeep}" stroke-width="0.9"/>`
        );

      case 'oversized_graphic_tee':
        return build(
          'short_tee',
          'jeans',
          `
            ${torsoBase()}
            <g clip-path="url(#${gid}_torsoClip)">
              ${bodyFolds}
              <!-- Modern minimalist graphic print -->
              <rect x="96" y="156" width="48" height="36" rx="6" fill="rgba(15,23,42,0.22)" stroke="${a}" stroke-width="1.4"/>
              <circle cx="120" cy="171" r="9" fill="${a}" opacity="0.9"/>
              <path d="M96 177 Q110 169 120 176 Q131 183 144 174 L144 192 L96 192 Z" fill="${pDeep}" opacity="0.85"/>
              <line x1="104" y1="184" x2="136" y2="184" stroke="${a}" stroke-width="1.8" stroke-linecap="round"/>
              <line x1="110" y1="188.5" x2="130" y2="188.5" stroke="rgba(255,255,255,0.75)" stroke-width="1.3" stroke-linecap="round"/>
              <line x1="72" y1="224" x2="168" y2="224" stroke="rgba(255,255,255,0.18)" stroke-width="1.2" stroke-dasharray="3 2"/>
            </g>`,
          `
            <path d="M97 124 Q120 142 143 124 L144 131 Q120 149 96 131 Z" fill="${pDark}" stroke="${pDeep}" stroke-width="1"/>`
        );

      case 'zip_hoodie_layer':
        return build(
          'long_ribbed',
          'joggers',
          `
            ${torsoBase()}
            <g clip-path="url(#${gid}_torsoClip)">
              <!-- Recessed inner crewneck tee -->
              <rect x="106" y="128" width="28" height="106" fill="url(#${gid}_cottonWhite)"/>
              <rect x="102" y="128" width="5" height="106" fill="rgba(15,23,42,0.22)"/>
              <rect x="133" y="128" width="5" height="106" fill="rgba(15,23,42,0.22)"/>
              <!-- Metallic zipper tooth tracks + pull tab -->
              <line x1="105" y1="132" x2="105" y2="224" stroke="url(#${gid}_zipper)" stroke-width="2.6" stroke-dasharray="2.5 1.5"/>
              <line x1="135" y1="132" x2="135" y2="224" stroke="url(#${gid}_zipper)" stroke-width="2.6" stroke-dasharray="2.5 1.5"/>
              <rect x="103" y="162" width="4" height="7" rx="1.5" fill="#E2E8F0" stroke="#334155" stroke-width="0.6"/>
              <!-- Split kangaroo pockets -->
              <path d="M77 192 L99 192 L99 220 L77 220 Z" fill="${pDark}" opacity="0.55" stroke="rgba(255,255,255,0.12)" stroke-width="1"/>
              <path d="M141 192 L163 192 L163 220 L141 220 Z" fill="${pDark}" opacity="0.55" stroke="rgba(255,255,255,0.12)" stroke-width="1"/>
              <!-- Ribbed bottom hem -->
              <rect x="70" y="219" width="100" height="15" fill="${pDark}"/>
              <rect x="70" y="219" width="100" height="15" fill="url(#${gid}_rib)"/>
            </g>`,
          `
            <path d="M88 124 Q120 144 152 124 L154 134 Q120 156 86 134 Z" fill="${pDark}" stroke="${pDeep}" stroke-width="1.1"/>
            <path d="M106 126 Q120 140 134 126" fill="none" stroke="#E2E8F0" stroke-width="2.4"/>
            <path d="M103 139 L101 169 M137 139 L139 169" stroke="${a}" stroke-width="2.4" stroke-linecap="round"/>
            <rect x="99.6" y="167" width="2.8" height="5" rx="1" fill="#CBD5E1"/>
            <rect x="137.6" y="167" width="2.8" height="5" rx="1" fill="#CBD5E1"/>`
        );

      case 'flannel_over_tee':
        return build(
          'long_rolled',
          'jeans',
          `
            ${torsoBase(`url(#${gid}_plaid)`)}
            <g clip-path="url(#${gid}_torsoClip)">
              <!-- Open inner white/crewneck tee + soft edge shadow -->
              <rect x="106" y="128" width="28" height="106" fill="url(#${gid}_cottonWhite)"/>
              <rect x="101" y="128" width="6" height="106" fill="rgba(15,23,42,0.22)"/>
              <rect x="133" y="128" width="6" height="106" fill="rgba(15,23,42,0.22)"/>
              <!-- Left shirt placket + tiny dark buttons -->
              <rect x="100" y="128" width="6" height="104" fill="${pDark}" opacity="0.72"/>
              <circle cx="103" cy="156" r="1.6" fill="#0F172A"/>
              <circle cx="103" cy="176" r="1.6" fill="#0F172A"/>
              <circle cx="103" cy="196" r="1.6" fill="#0F172A"/>
              <!-- Flannel chest flap pocket -->
              <path d="M141 164 L161 164 L161 178 L141 178 Z" fill="url(#${gid}_plaid)" stroke="${pDeep}" stroke-width="1"/>
              <line x1="141" y1="168" x2="161" y2="168" stroke="${pDeep}" stroke-width="1"/>
              ${bodyFolds}
            </g>`,
          `
            <path d="M105 125 Q120 138 135 125 L134 130 Q120 142 106 130 Z" fill="#CBD5E1"/>
            <path d="M95 125 L107 143 L94 148 L87 132 Z" fill="url(#${gid}_plaid)" stroke="${pDeep}" stroke-width="1"/>
            <path d="M145 125 L133 143 L146 148 L153 132 Z" fill="url(#${gid}_plaid)" stroke="${pDeep}" stroke-width="1"/>`
        );

      case 'cropped_denim_top':
        return build(
          'long_cuffed_denim',
          'high_waist',
          `
            <!-- Ribbed high-waisted inner top visible beneath cropped jacket -->
            <path d="M77 184 L163 184 L161 205 L79 205 Z" fill="url(#${gid}_accentCenter)" stroke="${aDark}" stroke-width="1"/>
            <path d="M77 184 L163 184 L161 205 L79 205 Z" fill="url(#${gid}_rib)" opacity="0.5"/>
            <!-- Soft jacket bottom shadow onto inner top -->
            <rect x="75" y="188" width="90" height="8" fill="url(#${gid}_shadeV)"/>
            <g clip-path="url(#${gid}_torsoClip)">
              <path d="M71 127 L169 127 L169 189 L71 189 Z" fill="url(#${gid}_garmentCenter)" stroke="${pDeep}" stroke-width="1.2"/>
              <rect x="106" y="128" width="28" height="62" fill="url(#${gid}_accentCenter)"/>
              <rect x="106" y="128" width="28" height="62" fill="url(#${gid}_rib)" opacity="0.4"/>
              <rect x="101" y="128" width="5" height="62" fill="rgba(15,23,42,0.22)"/>
              <rect x="134" y="128" width="5" height="62" fill="rgba(15,23,42,0.22)"/>
              <!-- Cropped denim flap pockets & topstitching -->
              <path d="M79 156 L98 156 L98 166 L88.5 170 L79 166 Z" fill="${pLight}" stroke="${pDeep}" stroke-width="1"/>
              <circle cx="88.5" cy="164" r="1.6" fill="#FBBF24"/>
              <path d="M142 156 L161 156 L161 166 L151.5 170 L142 166 Z" fill="${pLight}" stroke="${pDeep}" stroke-width="1"/>
              <circle cx="151.5" cy="164" r="1.6" fill="#FBBF24"/>
              <rect x="70" y="181" width="100" height="9" fill="${pDark}"/>
              <line x1="72" y1="184" x2="168" y2="184" stroke="#F59E0B" stroke-width="0.9" stroke-dasharray="2.5 2"/>
            </g>`,
          `
            <path d="M104 124 Q120 137 136 124" fill="none" stroke="${aDark}" stroke-width="2.6"/>
            <path d="M94 125 L107 142 L95 147 L87 131 Z" fill="${pLight}" stroke="${pDeep}" stroke-width="1"/>
            <path d="M146 125 L133 142 L145 147 L153 131 Z" fill="${pLight}" stroke="${pDeep}" stroke-width="1"/>`
        );

      case 'puffer_vest':
        return build(
          'long_accent',
          'jeans',
          `
            ${torsoBase()}
            <g clip-path="url(#${gid}_torsoClip)">
              <!-- Realistic quilted puffy horizontal baffles with highlight & recessed seam -->
              <rect x="70" y="149" width="100" height="2" fill="${pDeep}" opacity="0.55"/>
              <path d="M74 140 Q120 144 166 140" fill="none" stroke="rgba(255,255,255,0.22)" stroke-width="4" stroke-linecap="round"/>
              <rect x="70" y="170" width="100" height="2.4" fill="${pDeep}" opacity="0.55"/>
              <path d="M74 160 Q120 165 166 160" fill="none" stroke="rgba(255,255,255,0.2)" stroke-width="4.2" stroke-linecap="round"/>
              <rect x="70" y="191" width="100" height="2.4" fill="${pDeep}" opacity="0.55"/>
              <path d="M74 181 Q120 186 166 181" fill="none" stroke="rgba(255,255,255,0.2)" stroke-width="4.2" stroke-linecap="round"/>
              <rect x="70" y="212" width="100" height="2.4" fill="${pDeep}" opacity="0.55"/>
              <path d="M74 202 Q120 207 166 202" fill="none" stroke="rgba(255,255,255,0.18)" stroke-width="4" stroke-linecap="round"/>
              <!-- Center metallic zipper track + slanted side pockets -->
              <line x1="120" y1="130" x2="120" y2="230" stroke="url(#${gid}_zipper)" stroke-width="2.8" stroke-dasharray="2.5 1.2"/>
              <rect x="118.2" y="146" width="3.6" height="6" rx="1" fill="#F8FAFC" stroke="#334155" stroke-width="0.6"/>
              <line x1="86" y1="196" x2="95" y2="210" stroke="${pDeep}" stroke-width="2.4" stroke-linecap="round"/>
              <line x1="154" y1="196" x2="145" y2="210" stroke="${pDeep}" stroke-width="2.4" stroke-linecap="round"/>
              <!-- Clean curved armhole shadow rim -->
              <path d="M77 128 Q84 152 74 176 M163 128 Q156 152 166 176" fill="none" stroke="${pDeep}" stroke-width="2.6"/>
            </g>`,
          `
            <path d="M97 123 L143 123 L141 136 Q120 144 99 136 Z" fill="${pDark}" stroke="${pDeep}" stroke-width="1"/>
            <path d="M104 123 Q120 132 136 123" fill="none" stroke="${a}" stroke-width="3.2"/>
            <line x1="120" y1="126" x2="120" y2="140" stroke="url(#${gid}_zipper)" stroke-width="2.4"/>`
        );

      case 'colorblock_windbreaker':
        return build(
          'long',
          'joggers',
          `
            ${torsoBase()}
            <g clip-path="url(#${gid}_torsoClip)">
              <!-- Clean 90s chevron colorblock shell with crisp piping -->
              <path d="M68 124 L172 124 L172 152 L120 179 L68 152 Z" fill="url(#${gid}_accent)"/>
              <path d="M68 152 L120 179 L172 152" fill="none" stroke="#FFFFFF" stroke-width="2.6" stroke-linejoin="round"/>
              <rect x="68" y="191" width="104" height="14" fill="${pDeep}" opacity="0.62"/>
              <line x1="68" y1="191" x2="172" y2="191" stroke="rgba(255,255,255,0.4)" stroke-width="1.2"/>
              <!-- Half-zip nylon placket + zipper pull -->
              <line x1="120" y1="128" x2="120" y2="179" stroke="url(#${gid}_zipper)" stroke-width="2.5"/>
              <circle cx="120" cy="158" r="2.6" fill="#F8FAFC" stroke="#334155" stroke-width="0.7"/>
              <!-- Subtle front kangaroo storm flap -->
              <rect x="102" y="185" width="36" height="5" rx="2" fill="${pDark}" stroke="rgba(255,255,255,0.25)" stroke-width="0.8"/>
              <rect x="70" y="221" width="100" height="12" fill="${pDark}"/>
            </g>`,
          `
            <path d="M98 122 L142 122 L140 135 Q120 144 100 135 Z" fill="url(#${gid}_accent)" stroke="${aDark}" stroke-width="1"/>
            <line x1="120" y1="123" x2="120" y2="138" stroke="url(#${gid}_zipper)" stroke-width="2.2"/>`
        );

      case 'knit_collar_combo':
        return build(
          'long_shirt_peek',
          'chinos',
          `
            ${torsoBase()}
            <g clip-path="url(#${gid}_torsoClip)">
              <!-- Fine knit vertical texture -->
              <rect x="70" y="128" width="100" height="104" fill="url(#${gid}_rib)" opacity="0.6"/>
              <!-- Subtle V-neck inner shirt + sweater trim -->
              <polygon points="103,128 137,128 120,160" fill="url(#${gid}_cottonWhite)"/>
              <path d="M100 128 L120 162 L140 128" fill="none" stroke="${pDark}" stroke-width="5.2" stroke-linejoin="round"/>
              <path d="M101 128 L120 161 L139 128" fill="none" stroke="${a}" stroke-width="1.6" stroke-linejoin="round" opacity="0.8"/>
              ${bodyFolds}
              <!-- Ribbed knit waist hem -->
              <rect x="70" y="218" width="100" height="16" fill="${pDark}"/>
              <rect x="70" y="218" width="100" height="16" fill="url(#${gid}_rib)"/>
            </g>`,
          `
            <path d="M101 124 L119 139 L106 144 L97 130 Z" fill="#FFFFFF" stroke="#CBD5E1" stroke-width="0.9"/>
            <path d="M139 124 L121 139 L134 144 L143 130 Z" fill="#FFFFFF" stroke="#CBD5E1" stroke-width="0.9"/>`
        );

      case 'cardigan_blouse':
        return build(
          'long_ribbed',
          'high_waist',
          `
            ${torsoBase()}
            <g clip-path="url(#${gid}_torsoClip)">
              <rect x="70" y="128" width="100" height="104" fill="url(#${gid}_rib)" opacity="0.45"/>
              <!-- Cream blouse center panel + subtle vertical shadow -->
              <rect x="106" y="128" width="28" height="104" fill="url(#${gid}_cottonWhite)"/>
              <rect x="102" y="128" width="5" height="104" fill="rgba(15,23,42,0.18)"/>
              <rect x="133" y="128" width="5" height="104" fill="rgba(15,23,42,0.18)"/>
              <!-- Ribbed front cardigan plackets + tortoiseshell buttons -->
              <rect x="98" y="128" width="8" height="104" fill="${pDark}"/>
              <rect x="134" y="128" width="8" height="104" fill="${pDark}"/>
              <circle cx="102" cy="158" r="2.6" fill="#78350F" stroke="#FDE68A" stroke-width="0.6"/>
              <circle cx="102" cy="178" r="2.6" fill="#78350F" stroke="#FDE68A" stroke-width="0.6"/>
              <circle cx="102" cy="198" r="2.6" fill="#78350F" stroke="#FDE68A" stroke-width="0.6"/>
              <!-- Soft patch pockets -->
              <rect x="77" y="190" width="17" height="19" rx="3" fill="${pDark}" opacity="0.6" stroke="rgba(255,255,255,0.15)" stroke-width="0.8"/>
              <rect x="146" y="190" width="17" height="19" rx="3" fill="${pDark}" opacity="0.6" stroke="rgba(255,255,255,0.15)" stroke-width="0.8"/>
              <rect x="70" y="220" width="100" height="12" fill="${pDark}"/>
            </g>`,
          `
            <path d="M100 124 Q108 139 118 136 Q110 144 98 137 Z" fill="#FFFFFF" stroke="#CBD5E1" stroke-width="0.9"/>
            <path d="M140 124 Q132 139 122 136 Q130 144 142 137 Z" fill="#FFFFFF" stroke="#CBD5E1" stroke-width="0.9"/>`
        );

      case 'track_jacket':
        return build(
          'long_striped',
          'joggers',
          `
            ${torsoBase()}
            <g clip-path="url(#${gid}_torsoClip)">
              ${bodyFolds}
              <!-- Classic athletic twin vertical chest piping & center zip -->
              <line x1="120" y1="128" x2="120" y2="226" stroke="url(#${gid}_zipper)" stroke-width="2.5"/>
              <circle cx="120" cy="144" r="2.3" fill="#F8FAFC" stroke="#334155" stroke-width="0.7"/>
              <path d="M84 156 Q96 159 108 156 M132 156 Q144 159 156 156" fill="none" stroke="${a}" stroke-width="2.2" opacity="0.9"/>
              <circle cx="141" cy="169" r="4" fill="#0F172A" stroke="${a}" stroke-width="1.3"/>
              <!-- Slanted zip welt pockets -->
              <line x1="85" y1="192" x2="94" y2="210" stroke="${pDeep}" stroke-width="2.2" stroke-linecap="round"/>
              <line x1="155" y1="192" x2="146" y2="210" stroke="${pDeep}" stroke-width="2.2" stroke-linecap="round"/>
              <!-- Striped ribbed bottom band -->
              <rect x="70" y="219" width="100" height="15" fill="${pDark}"/>
              <rect x="70" y="219" width="100" height="15" fill="url(#${gid}_rib)"/>
              <line x1="70" y1="226" x2="170" y2="226" stroke="${a}" stroke-width="2"/>
            </g>`,
          `
            <path d="M98 122 L142 122 L140 135 Q120 144 100 135 Z" fill="${pDark}" stroke="${pDeep}" stroke-width="1"/>
            <path d="M99 128 Q120 137 141 128" fill="none" stroke="${a}" stroke-width="2"/>`
        );

      case 'festive_kurta':
        return build(
          'long_zari',
          'churidar',
          `
            ${torsoBase(`url(#${gid}_garmentCenter)`, KURTA_PATH)}
            <g clip-path="url(#${gid}_kurtaClip)">
              <!-- Subtle brocade texture on silk kurta -->
              <rect x="70" y="128" width="100" height="125" fill="url(#${gid}_zariDots)" opacity="0.22"/>
              <!-- Soft vertical silk drape shadows -->
              <path d="M90 158 Q88 206 86 248 M150 158 Q152 206 154 248" fill="none" stroke="rgba(15,23,42,0.16)" stroke-width="2.2"/>
              <!-- Tailored side slits at lower hem -->
              <path d="M77 224 L77 250 M163 224 L163 250" stroke="rgba(15,23,42,0.32)" stroke-width="1.8"/>
              <!-- Embroidered zari placket + metallic gold buttons -->
              <rect x="113.5" y="132" width="13" height="52" rx="3" fill="${pDark}" stroke="url(#${gid}_zari)" stroke-width="1.4"/>
              <circle cx="120" cy="147" r="2.2" fill="url(#${gid}_zari)" stroke="#78350F" stroke-width="0.5"/>
              <circle cx="120" cy="159" r="2.2" fill="url(#${gid}_zari)" stroke="#78350F" stroke-width="0.5"/>
              <circle cx="120" cy="171" r="2.2" fill="url(#${gid}_zari)" stroke="#78350F" stroke-width="0.5"/>
              <!-- Gold zari hemline border -->
              <rect x="72" y="241" width="96" height="6" fill="url(#${gid}_zari)"/>
            </g>`,
          `
            <path d="M99 124 L141 124 L139 134 Q120 142 101 134 Z" fill="${pDark}" stroke="url(#${gid}_zari)" stroke-width="1.6"/>`
        );

      case 'nehru_jacket':
        return build(
          'long_zari_ivory',
          'churidar',
          `
            <!-- Ivory full-length kurta peeking below sleeveless Nehru jacket -->
            <path d="${KURTA_PATH}" fill="url(#${gid}_ivory)" stroke="#B8AC96" stroke-width="1.1"/>
            <rect x="74" y="242" width="92" height="5" fill="url(#${gid}_zari)" opacity="0.85"/>
            <!-- Tailored sleeveless Nehru waistcoat -->
            <g clip-path="url(#${gid}_torsoClip)">
              <path d="${TORSO_PATH}" fill="url(#${gid}_garmentCenter)" stroke="${pDeep}" stroke-width="1.2"/>
              <rect x="70" y="128" width="100" height="106" fill="url(#${gid}_zariDots)" opacity="0.2"/>
              <!-- Curved sleeveless armhole trims -->
              <path d="M77 128 Q84 152 74 176 M163 128 Q156 152 166 176" fill="none" stroke="${pDeep}" stroke-width="2.2"/>
              <!-- Vertical center closure + antique gold buttons -->
              <line x1="120" y1="132" x2="120" y2="232" stroke="${pDeep}" stroke-width="1.6"/>
              <circle cx="120" cy="149" r="2.5" fill="url(#${gid}_zari)" stroke="#78350F" stroke-width="0.6"/>
              <circle cx="120" cy="166" r="2.5" fill="url(#${gid}_zari)" stroke="#78350F" stroke-width="0.6"/>
              <circle cx="120" cy="183" r="2.5" fill="url(#${gid}_zari)" stroke="#78350F" stroke-width="0.6"/>
              <circle cx="120" cy="200" r="2.5" fill="url(#${gid}_zari)" stroke="#78350F" stroke-width="0.6"/>
              <!-- Welted breast pocket + crisp folded pocket square -->
              <polygon points="139,157 146,149 152,157" fill="#FAF6EE" stroke="#CBD5E1" stroke-width="0.7"/>
              <rect x="136" y="157" width="18" height="4" rx="1" fill="url(#${gid}_zari)" stroke="#92400E" stroke-width="0.6"/>
              <!-- Waistcoat lower hem shadow -->
              <rect x="70" y="224" width="100" height="9" fill="url(#${gid}_shadeV)"/>
            </g>`,
          `
            <path d="M99 123 L141 123 L139 135 Q120 142 101 135 Z" fill="${pDark}" stroke="url(#${gid}_zari)" stroke-width="1.6"/>`
        );

      case 'silk_saree':
        return build(
          'short_blouse',
          'saree_skirt',
          `
            <!-- Fitted contrast silk blouse -->
            <g clip-path="url(#${gid}_torsoClip)">
              <path d="M71 127 L169 127 L169 194 L71 194 Z" fill="url(#${gid}_accentCenter)" stroke="${aDark}" stroke-width="1.1"/>
              <!-- Delicate princess darts & soft skin waist glimpse -->
              <path d="M96 154 Q93 176 92 192 M144 154 Q147 176 148 192" fill="none" stroke="rgba(15,23,42,0.18)" stroke-width="1.3"/>
              <!-- Short silk saree blouse hem trim -->
              <rect x="72" y="185" width="96" height="5" fill="url(#${gid}_zari)"/>
              <!-- Soft cast shadow underneath the diagonal pallu -->
              <path d="M76 128 Q106 164 166 206 L160 220 Q98 182 70 156 Z" fill="rgba(15,23,42,0.24)"/>
              <!-- Sweeping pleated silk pallu draped over LEFT shoulder to right waist -->
              <path d="M75 127 L106 127 Q128 164 166 196 L157 224 Q102 188 70 158 Z" fill="url(#${gid}_garment)" stroke="${pDeep}" stroke-width="1.1"/>
              <!-- Parallel pallu pleat crease folds -->
              <path d="M84 128 Q112 162 163 203" fill="none" stroke="rgba(255,255,255,0.26)" stroke-width="1.6"/>
              <path d="M92 128 Q118 162 161 210" fill="none" stroke="rgba(15,23,42,0.24)" stroke-width="1.8"/>
              <path d="M99 128 Q123 162 159 216" fill="none" stroke="rgba(255,255,255,0.2)" stroke-width="1.4"/>
              <!-- Metallic gold zari borders on both edges of the pallu -->
              <path d="M75 127 Q108 165 166 196" fill="none" stroke="url(#${gid}_zari)" stroke-width="4.2"/>
              <path d="M106 127 Q126 162 157 224" fill="none" stroke="url(#${gid}_zari)" stroke-width="4.2"/>
              <path d="M70 158 Q102 188 157 224" fill="none" stroke="url(#${gid}_zari)" stroke-width="3.6"/>
            </g>`,
          `
            <!-- Sweetheart / round zari-trimmed blouse neckline + dainty gold necklace -->
            <path d="M100 125 Q120 145 140 125" fill="none" stroke="url(#${gid}_zari)" stroke-width="2.2"/>
            <path d="M106 124 Q120 138 134 124" fill="none" stroke="#FDE68A" stroke-width="1.6"/>
            <circle cx="120" cy="133" r="2" fill="#F59E0B" stroke="#92400E" stroke-width="0.6"/>
            <!-- Neat pleated pallu shoulder wrap crossing collarbone -->
            <path d="M84 127 L107 125 L108 135 L80 137 Z" fill="url(#${gid}_garment)" stroke="url(#${gid}_zari)" stroke-width="1.8"/>`
        );

      case 'kurta_dupatta':
        return build(
          'long_zari',
          'palazzo',
          `
            <!-- Tailored side-slit silk kurta -->
            <path d="${KURTA_PATH}" fill="url(#${gid}_garmentCenter)" stroke="${pDeep}" stroke-width="1.15"/>
            <g clip-path="url(#${gid}_kurtaClip)">
              <rect x="70" y="128" width="100" height="125" fill="url(#${gid}_zariDots)" opacity="0.18"/>
              <path d="M90 166 Q88 206 86 248 M150 166 Q152 206 154 248" fill="none" stroke="rgba(15,23,42,0.16)" stroke-width="2"/>
              <rect x="72" y="241" width="96" height="6" fill="url(#${gid}_zari)"/>
              <!-- Soft embroidered front kurta motif -->
              <line x1="120" y1="138" x2="120" y2="162" stroke="url(#${gid}_zari)" stroke-width="2.2"/>
              <circle cx="120" cy="146" r="1.8" fill="#FDE68A"/>
              <circle cx="120" cy="155" r="1.8" fill="#FDE68A"/>
              <!-- Soft shadow under graceful front dupatta swag -->
              <path d="M74 134 Q120 198 166 134 Q166 154 120 212 Q74 154 74 134 Z" fill="rgba(15,23,42,0.2)"/>
              <!-- Flowing sheer/silk dupatta draped gracefully across chest -->
              <path d="M73 130 Q120 194 167 130 Q168 150 120 207 Q72 150 73 130 Z" fill="url(#${gid}_accentCenter)" opacity="0.92" stroke="${aDark}" stroke-width="0.9"/>
              <path d="M76 138 Q120 198 164 138" fill="none" stroke="rgba(255,255,255,0.32)" stroke-width="1.6"/>
              <path d="M74 146 Q120 204 166 146" fill="none" stroke="url(#${gid}_zari)" stroke-width="2.8"/>
              <!-- Draped side ends resting gently over shoulders -->
              <path d="M74 134 L69 224 L86 221 L91 154 Z" fill="url(#${gid}_accent)" opacity="0.9" stroke="${aDark}" stroke-width="0.9"/>
              <path d="M69 220 L86 218" stroke="url(#${gid}_zari)" stroke-width="2.8"/>
              <path d="M166 134 L171 224 L154 221 L149 154 Z" fill="url(#${gid}_accent)" opacity="0.9" stroke="${aDark}" stroke-width="0.9"/>
              <path d="M154 218 L171 220" stroke="url(#${gid}_zari)" stroke-width="2.8"/>
            </g>`,
          `
            <path d="M100 124 Q120 144 140 124" fill="none" stroke="url(#${gid}_zari)" stroke-width="2.4"/>
            <path d="M79 128 Q90 132 95 142 M161 128 Q150 132 145 142" fill="none" stroke="url(#${gid}_zari)" stroke-width="2"/>`
        );

      case 'cozy_hoodie':
      default:
        return build(
          'long_ribbed',
          'jeans',
          `
            ${torsoBase()}
            <g clip-path="url(#${gid}_torsoClip)">
              ${bodyFolds}
              <!-- Curved kangaroo pocket with side hand-warmer openings & soft shadows -->
              <path d="M90 186 L150 186 Q155 198 158 214 L82 214 Q85 198 90 186 Z" fill="${pDark}" opacity="0.45" stroke="rgba(255,255,255,0.12)" stroke-width="1"/>
              <path d="M88 189 Q84 200 84 212 M152 189 Q156 200 156 212" fill="none" stroke="rgba(15,23,42,0.34)" stroke-width="2.2" stroke-linecap="round"/>
              <line x1="92" y1="186" x2="148" y2="186" stroke="rgba(255,255,255,0.14)" stroke-width="1" stroke-dasharray="3 2"/>
              <!-- Soft vertical hoodie chest crease -->
              <path d="M100 158 Q103 170 98 182 M140 158 Q137 170 142 182" fill="none" stroke="rgba(15,23,42,0.12)" stroke-width="1.6"/>
              <!-- Ribbed bottom hem -->
              <rect x="70" y="218" width="100" height="16" fill="${pDark}"/>
              <rect x="70" y="218" width="100" height="16" fill="url(#${gid}_rib)"/>
            </g>`,
          `
            <!-- Plump layered hood cowl with recessed neck shadow & metal-aglet drawstrings -->
            <path d="M86 125 Q120 150 154 125 Q150 146 120 152 Q90 146 86 125 Z" fill="${pDark}" stroke="${pDeep}" stroke-width="1.1"/>
            <path d="M98 126 Q120 142 142 126" fill="none" stroke="${pDeep}" stroke-width="2.6" opacity="0.65"/>
            <circle cx="110" cy="144" r="2.2" fill="#334155"/>
            <circle cx="130" cy="144" r="2.2" fill="#334155"/>
            <path d="M110 145 Q109 162 110 176" fill="none" stroke="${a}" stroke-width="2.6" stroke-linecap="round"/>
            <path d="M130 145 Q131 162 130 176" fill="none" stroke="${a}" stroke-width="2.6" stroke-linecap="round"/>
            <rect x="108.5" y="173" width="3" height="5.5" rx="1" fill="#CBD5E1"/>
            <rect x="128.5" y="173" width="3" height="5.5" rx="1" fill="#CBD5E1"/>`
        );
    }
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

  function renderFrontHairLayer(cfg, gid = 'av0', skin = SKIN_TONES[2]) {
    const hc = cfg.hairColor;
    const hcDark = warmHairHex(hc, 'dark');
    const hcDeep = warmHairHex(hc, 'deep');
    const hcLight = warmHairHex(hc, 'hi');

    // Clean Bitmoji barbershop taper fade
    const fadeSides = `
      <g>
        <path d="M77 80 Q77 56 88 45 L93 52 Q85 66 82 82 Z" fill="url(#${gid}_fadeL)"/>
        <path d="M163 80 Q163 56 152 45 L147 52 Q155 66 158 82 Z" fill="url(#${gid}_fadeR)"/>
        <path d="M77 80 Q77 56 88 45 L93 52 Q85 66 82 82 Z" fill="url(#${gid}_buzzTex)" opacity="0.28"/>
        <path d="M163 80 Q163 56 152 45 L147 52 Q155 66 158 82 Z" fill="url(#${gid}_buzzTex)" opacity="0.28"/>
      </g>`;

    const sculpt = (d, fill = `url(#${gid}_hairMain)`) =>
      `<path d="${d}" fill="${fill}" stroke="${hcDeep}" stroke-width="1.25" stroke-linejoin="round"/>`;

    switch (cfg.headStyle) {
      /* ---------------- BITMOJI MALE CURLY (4 ICONIC CLEAN PUFF STYLES) ---------------- */
      case 'curly_taper_fade': {
        // Bold smooth plush Snapchat Bitmoji curly puff + clean high taper fade
        const crown = 'M82 57 Q74 44 84 35 Q88 24 102 25 Q111 17 123 19 Q136 18 143 27 Q156 27 159 38 Q168 47 158 58 Q144 50 120 53 Q96 50 82 57 Z';
        return `
          <g class="av-hair-front">
            ${fadeSides}
            ${sculpt(crown)}
            ${renderBitmojiPuffShading([
              ['M88 44 Q98 30 116 32 Q128 24 144 33 Q152 40 148 48 Q134 42 120 46 Q104 42 88 44 Z', 'fill'],
              ['M90 36 Q101 26 113 31', 'hi'],
              ['M120 27 Q133 23 144 32', 'hi'],
              ['M96 47 Q108 53 120 46', 'shadow'],
              ['M124 47 Q136 53 148 46', 'shadow']
            ], gid, hcDark, hcLight)}
          </g>`;
      }

      case 'curly_fringe_fade': {
        // Iconic Snapchat Bitmoji gen-Z curly fringe overhanging upper forehead cleanly
        const crown = 'M78 62 Q70 46 81 35 Q86 23 101 23 Q111 17 124 19 Q137 18 145 27 Q159 29 162 40 Q171 50 162 63 Q152 57 143 62 Q132 56 121 63 Q109 56 97 63 Q87 58 78 62 Z';
        return `
          <g class="av-hair-front">
            ${fadeSides}
            ${sculpt(crown)}
            ${renderBitmojiPuffShading([
              ['M85 48 Q95 30 116 31 Q130 22 146 34 Q158 43 154 53 Q138 46 121 51 Q104 46 85 48 Z', 'fill'],
              ['M88 37 Q100 25 113 30', 'hi'],
              ['M123 26 Q137 24 148 34', 'hi'],
              ['M92 54 Q102 62 112 53', 'shadow'],
              ['M118 54 Q128 62 138 53', 'shadow'],
              ['M138 52 Q147 59 156 52', 'shadow'],
              ['M96 48 Q106 42 116 48', 'hi']
            ], gid, hcDark, hcLight)}
          </g>`;
      }

      case 'wavy_surfer_curls': {
        // Relaxed voluminous Bitmoji surfer wave curtains billowing softly past ears
        const crown = 'M64 84 Q56 42 88 26 Q108 17 120 26 Q132 17 152 26 Q184 42 176 84 Q165 72 158 58 Q144 46 121 47 Q96 46 82 58 Q75 72 64 84 Z';
        return `
          <g class="av-hair-front">
            ${sculpt(crown)}
            <path d="M120 27 Q98 33 82 56 Q80 68 92 67 Q101 51 119 45 Z" fill="url(#${gid}_hairLit)"/>
            <path d="M120 27 Q142 33 158 56 Q160 68 148 67 Q139 51 121 45 Z" fill="url(#${gid}_hairLit)"/>
            <path d="M120 25 L120 44" stroke="${hcDeep}" stroke-width="1.8" stroke-linecap="round"/>
            ${renderBitmojiPuffShading([
              ['M82 40 Q94 27 110 31', 'hi'],
              ['M130 31 Q146 27 158 40', 'hi'],
              ['M72 64 Q77 52 86 58', 'shadow'],
              ['M168 64 Q163 52 154 58', 'shadow']
            ], gid, hcDark, hcLight)}
          </g>`;
      }

      case 'curly_mullet_fade': {
        // Bold smooth Bitmoji curly crown + clean burst fade + bouncy mullet waves behind neck
        const crown = 'M82 56 Q74 43 85 34 Q90 23 104 24 Q113 18 124 19 Q136 18 144 26 Q155 27 158 37 Q166 46 158 57 Q144 50 120 53 Q96 50 82 56 Z';
        return `
          <g class="av-hair-front">
            ${fadeSides}
            ${sculpt(crown)}
            ${renderBitmojiPuffShading([
              ['M88 43 Q99 28 118 30 Q131 23 146 33 Q153 40 150 47 Q136 42 120 45 Q104 42 88 43 Z', 'fill'],
              ['M91 34 Q102 25 114 30', 'hi'],
              ['M122 26 Q135 23 145 32', 'hi'],
              ['M98 46 Q110 52 122 45', 'shadow'],
              ['M124 46 Q136 52 148 45', 'shadow']
            ], gid, hcDark, hcLight)}
          </g>`;
      }

      /* ---------------- BITMOJI MALE ---------------- */
      case 'middle_part_curtains':
        return `
          <g class="av-hair-front">
            <!-- Iconic Snapchat Bitmoji e-boy middle-part curtains -->
            ${sculpt('M68 88 Q58 38 94 22 Q112 16 120 26 Q128 16 146 22 Q182 38 172 88 Q160 72 155 56 Q142 45 121 44 L120 31 L119 44 Q98 45 85 56 Q80 72 68 88 Z')}
            <path d="M120 27 Q98 32 82 57 Q78 68 90 70 Q100 50 119 43 Z" fill="url(#${gid}_hairLit)"/>
            <path d="M120 27 Q142 32 158 57 Q162 68 150 70 Q140 50 121 43 Z" fill="url(#${gid}_hairLit)"/>
            <path d="M120 24 L120 43" stroke="${hcDeep}" stroke-width="1.8" stroke-linecap="round"/>
            ${renderCurvedHairGloss(gid, 38, 34)}
          </g>`;

      case 'messy_fringe':
        return `
          <g class="av-hair-front">
            ${fadeSides}
            ${sculpt('M73 74 Q66 36 94 22 Q114 15 136 20 Q159 24 167 46 Q171 62 165 74 Q157 62 146 58 Q134 55 122 61 Q109 54 96 61 Q83 58 73 74 Z')}
            <path d="M79 52 Q86 67 98 60 Q95 45 88 38 Z" fill="url(#${gid}_hairLit)" opacity="0.82"/>
            <path d="M98 46 Q107 67 120 60 Q116 40 108 35 Z" fill="url(#${gid}_hairLit)" opacity="0.82"/>
            <path d="M120 45 Q130 68 142 60 Q137 40 128 35 Z" fill="url(#${gid}_hairLit)" opacity="0.82"/>
            ${renderCurvedHairGloss(gid, 34, 30)}
          </g>`;

      case 'textured_crop':
        return `
          <g class="av-hair-front">
            ${fadeSides}
            ${sculpt('M75 70 Q70 32 104 22 Q130 18 156 30 Q168 42 165 70 Q155 56 143 56 Q128 53 116 58 Q103 53 91 57 Q81 58 75 70 Z')}
            <path d="M84 48 Q92 63 106 56 Q102 42 94 37 Z" fill="url(#${gid}_hairLit)" opacity="0.72"/>
            <path d="M108 44 Q118 64 132 56 Q128 40 119 35 Z" fill="url(#${gid}_hairLit)" opacity="0.72"/>
            ${renderCurvedHairGloss(gid, 35, 29)}
          </g>`;

      case 'faux_hawk':
        return `
          <g class="av-hair-front">
            ${fadeSides}
            ${sculpt('M89 56 Q91 26 112 19 Q129 15 144 26 Q150 36 151 56 Q135 45 120 46 Q105 45 89 56 Z')}
            <path d="M97 44 Q110 23 130 24 Q140 28 143 42 Q128 36 112 40 Z" fill="url(#${gid}_hairLit)" opacity="0.78"/>
            ${renderCurvedHairGloss(gid, 30, 18)}
          </g>`;

      case 'swept_back':
        return `
          <g class="av-hair-front">
            ${fadeSides}
            ${sculpt('M76 74 Q68 28 98 17 Q128 14 158 29 Q170 43 164 74 L156 52 Q134 38 100 44 Q84 48 76 74 Z')}
            <path d="M86 42 Q112 22 146 31 Q154 38 156 48 Q134 36 102 42 Z" fill="url(#${gid}_hairLit)" opacity="0.58"/>
            ${renderCurvedHairGloss(gid, 29, 29)}
          </g>`;

      case 'man_bun':
        return `
          <g class="av-hair-front">
            ${fadeSides}
            ${sculpt('M84 60 Q85 33 120 31 Q155 33 156 60 Q138 48 120 48 Q102 48 84 60 Z')}
            ${renderCurvedHairGloss(gid, 40, 22)}
          </g>`;

      case 'side_part_fade':
        return `
          <g class="av-hair-front">
            ${fadeSides}
            ${sculpt('M75 74 Q70 28 104 20 Q144 17 166 39 Q170 55 165 74 L156 56 Q134 42 98 50 L82 64 Z')}
            <path d="M97 29 L102 48" stroke="${skin.shadow}" stroke-width="1.3" opacity="0.82" stroke-linecap="round"/>
            ${renderCurvedHairGloss(gid, 32, 28)}
          </g>`;

      case 'buzz_fade':
        return `
          <g class="av-hair-front">
            <path d="M78 72 Q78 38 120 36 Q162 38 162 72 Q158 58 148 54 L92 54 Q82 58 78 72 Z" fill="url(#${gid}_skinFadeV)"/>
            <path d="M78 72 Q78 38 120 36 Q162 38 162 72 Q158 58 148 54 L92 54 Q82 58 78 72 Z" fill="url(#${gid}_buzzTex)" opacity="0.62"/>
            ${renderCurvedHairGloss(gid, 46, 26)}
          </g>`;

      /* ---------------- BITMOJI FEMALE ---------------- */
      case 'soft_waves':
        return `
          <g class="av-hair-front">
            ${sculpt('M64 88 Q57 28 119 21 L120 44 Q93 49 76 88 Z')}
            ${sculpt('M176 88 Q183 28 121 21 L120 44 Q147 49 164 88 Z')}
            <path d="M119 25 Q96 34 82 60 Q95 48 119 42 Z" fill="url(#${gid}_hairLit)"/>
            <path d="M121 25 Q144 34 158 60 Q145 48 121 42 Z" fill="url(#${gid}_hairLit)"/>
            <path d="M74 82 Q65 108 81 124 Q72 104 81 82 Z" fill="${hcDark}"/>
            <path d="M166 82 Q175 108 159 124 Q168 104 159 82 Z" fill="${hcDark}"/>
            ${renderCurvedHairGloss(gid, 37, 34)}
          </g>`;

      case 'long_layered':
        return `
          <g class="av-hair-front">
            ${sculpt('M62 90 Q57 26 119 20 L120 44 Q94 50 76 96 Z')}
            ${sculpt('M178 90 Q183 26 121 20 L120 44 Q146 50 164 96 Z')}
            <path d="M119 25 Q95 36 82 62 Q96 48 119 43 Z" fill="url(#${gid}_hairLit)"/>
            <path d="M121 25 Q145 36 158 62 Q144 48 121 43 Z" fill="url(#${gid}_hairLit)"/>
            <path d="M68 90 Q59 118 72 144 Q73 116 82 92 Z" fill="${hcDark}"/>
            <path d="M172 90 Q181 118 168 144 Q167 116 158 92 Z" fill="${hcDark}"/>
            ${renderCurvedHairGloss(gid, 37, 35)}
          </g>`;

      case 'half_up_claw':
        return `
          <g class="av-hair-front">
            ${sculpt('M66 84 Q63 27 119 23 L120 44 Q95 49 79 82 Z')}
            ${sculpt('M174 84 Q177 27 121 23 L120 44 Q145 49 161 82 Z')}
            <rect x="108" y="20" width="24" height="7" rx="3.5" fill="${cfg.outfitAccent}" stroke="#1E293B" stroke-width="1"/>
            ${renderCurvedHairGloss(gid, 38, 31)}
          </g>`;

      case 'high_ponytail':
        return `
          <g class="av-hair-front">
            ${sculpt('M72 78 Q71 27 120 23 Q169 27 168 78 Q144 48 120 48 Q96 48 72 78 Z')}
            <path d="M78 74 Q72 96 82 112" fill="none" stroke="${hc}" stroke-width="3.4" stroke-linecap="round"/>
            <path d="M162 74 Q168 96 158 112" fill="none" stroke="${hc}" stroke-width="3.4" stroke-linecap="round"/>
            <ellipse cx="146" cy="36" rx="9" ry="7" transform="rotate(-24 146 36)" fill="${cfg.outfitAccent}" stroke="#1E293B" stroke-width="1"/>
            ${renderCurvedHairGloss(gid, 37, 29)}
          </g>`;

      case 'space_buns':
        return `
          <g class="av-hair-front">
            ${sculpt('M71 80 Q71 31 119 27 L120 46 Q95 50 81 78 Z')}
            ${sculpt('M169 80 Q169 31 121 27 L120 46 Q145 50 159 78 Z')}
            <path d="M78 74 Q71 94 82 108 M162 74 Q169 94 158 108" fill="none" stroke="${hc}" stroke-width="3.2" stroke-linecap="round"/>
            ${renderCurvedHairGloss(gid, 39, 28)}
          </g>`;

      case 'hime_cut':
        return `
          <g class="av-hair-front">
            ${sculpt('M69 114 L68 68 Q68 27 120 23 Q172 27 172 68 L171 114 L156 114 L156 62 Q144 55 135 62 Q124 54 113 62 Q102 55 91 62 Q86 57 84 62 L84 114 Z')}
            ${renderCurvedHairGloss(gid, 40, 32)}
          </g>`;

      case 'high_puff_braids':
        return `
          <g class="av-hair-front">
            ${sculpt('M71 78 Q70 29 119 25 L120 48 Q94 52 78 78 Z', `url(#${gid}_hairLit)`)}
            ${sculpt('M169 78 Q170 29 121 25 L120 48 Q146 52 162 78 Z', `url(#${gid}_hairLit)`)}
            <path d="M119 26 L120 49" stroke="${skin.shadow}" stroke-width="1.6" stroke-linecap="round"/>
            <path d="M106 31 Q92 42 84 60 M113 34 Q101 44 93 62 M134 31 Q148 42 156 60 M127 34 Q139 44 147 62" fill="none" stroke="${hcDeep}" stroke-width="2" stroke-dasharray="4 2.2" opacity="0.82" stroke-linecap="round"/>
          </g>`;

      case 'sleek_bob':
        return `
          <g class="av-hair-front">
            ${sculpt('M68 88 Q66 27 118 23 Q172 25 172 88 L159 74 Q142 46 112 50 Q92 54 80 78 Z')}
            ${renderCurvedHairGloss(gid, 38, 34)}
          </g>`;

      case 'side_braid':
        return `
          <g class="av-hair-front">
            ${sculpt('M71 82 Q69 27 118 23 Q171 27 169 82 Q146 48 104 52 Q88 56 71 82 Z')}
            <path d="M78 74 Q72 96 82 112" fill="none" stroke="${hc}" stroke-width="3" stroke-linecap="round"/>
            ${renderCurvedHairGloss(gid, 38, 31)}
          </g>`;

      case 'low_bun':
        return `
          <g class="av-hair-front">
            ${sculpt('M72 78 Q71 29 120 26 Q169 29 168 78 Q144 48 120 48 Q96 48 72 78 Z')}
            <path d="M79 74 Q72 94 82 108 M161 74 Q168 94 158 108" fill="none" stroke="${hc}" stroke-width="2.8" stroke-linecap="round"/>
            ${renderCurvedHairGloss(gid, 38, 29)}
          </g>`;

      /* ---------------- BITMOJI UNISEX ---------------- */
      case 'wolf_cut':
        return `
          <g class="av-hair-front">
            ${sculpt('M65 86 Q59 29 102 21 Q122 17 146 23 Q177 35 175 86 Q164 66 152 56 Q138 54 126 59 Q112 52 98 59 Q83 60 72 74 Z')}
            <path d="M80 48 Q89 65 106 58 Q99 42 91 38 Z" fill="url(#${gid}_hairLit)" opacity="0.82"/>
            <path d="M108 44 Q117 64 132 57 Q125 40 116 36 Z" fill="url(#${gid}_hairLit)" opacity="0.82"/>
            <path d="M134 46 Q143 64 157 56 Q150 42 141 38 Z" fill="url(#${gid}_hairLit)" opacity="0.82"/>
            <path d="M72 72 Q62 92 77 112 Q71 92 81 74 Z" fill="${hcDark}"/>
            <path d="M168 72 Q178 92 163 112 Q169 92 159 74 Z" fill="${hcDark}"/>
            ${renderCurvedHairGloss(gid, 35, 32)}
          </g>`;

      case 'curly_puff': {
        // Iconic smooth plush Snapchat Bitmoji full curly afro puff
        const crown = 'M68 70 Q58 55 68 41 Q71 26 89 26 Q101 16 121 18 Q141 16 151 27 Q169 27 172 41 Q182 55 172 70 Q158 56 144 55 Q131 51 120 55 Q107 51 94 55 Q80 56 68 70 Z';
        return `
          <g>
            ${fadeSides}
            ${sculpt(crown)}
            ${renderBitmojiPuffShading([
              ['M76 52 Q88 30 116 32 Q132 22 152 34 Q166 44 162 56 Q142 46 120 50 Q96 46 76 52 Z', 'fill'],
              ['M80 42 Q94 27 112 31', 'hi'],
              ['M122 25 Q139 23 156 36', 'hi'],
              ['M84 52 Q98 59 112 50', 'shadow'],
              ['M124 51 Q138 59 154 51', 'shadow'],
              ['M96 42 Q112 35 128 42', 'hi']
            ], gid, hcDark, hcLight)}
          </g>`;
      }

      case 'beanie_hair':
        return `
          <g class="av-hair-front">
            ${sculpt('M73 78 Q79 58 120 56 Q161 58 167 78 L156 68 L144 64 L120 62 L96 64 L84 68 Z')}
            <path d="M72 60 Q73 20 120 19 Q167 20 168 60 Z" fill="url(#${gid}_garment)" stroke="${adjustHex(cfg.outfitPrimary, -32)}" stroke-width="1.2"/>
            <path d="M72 60 Q73 20 120 19 Q167 20 168 60 Z" fill="url(#${gid}_rib)" opacity="0.5"/>
            <rect x="69" y="50" width="102" height="17" rx="8.5" fill="${adjustHex(cfg.outfitPrimary, -16)}" stroke="${adjustHex(cfg.outfitPrimary, -36)}" stroke-width="1.2"/>
            <rect x="69" y="50" width="102" height="17" rx="8.5" fill="url(#${gid}_rib)" opacity="0.65"/>
            <rect x="136" y="54" width="16" height="9" rx="2" fill="${cfg.outfitAccent}" stroke="#1E293B" stroke-width="0.8"/>
          </g>`;

      case 'messy_quiff':
      default:
        return `
          <g class="av-hair-front">
            ${fadeSides}
            ${sculpt('M75 74 Q68 35 94 23 Q112 15 135 21 Q150 17 162 35 Q169 51 165 74 L156 56 Q138 46 118 52 Q96 52 82 64 Z')}
            <path d="M90 38 Q112 19 142 28 Q150 34 152 48 Q134 40 116 44 Q100 44 90 50 Z" fill="url(#${gid}_hairLit)" opacity="0.72"/>
            ${renderCurvedHairGloss(gid, 30, 28)}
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
      case 'crossbody_bag':
        return `
          <g class="av-accessory">
            <path d="M84 132 L156 210" stroke="#1E293B" stroke-width="7.5" stroke-linecap="round"/>
            <path d="M84 132 L156 210" stroke="${cfg.outfitAccent}" stroke-width="2" stroke-dasharray="6 6" opacity="0.75"/>
            <rect x="142" y="200" width="24" height="22" rx="6" fill="#1E293B" stroke="${cfg.outfitAccent}" stroke-width="1.8"/>
            <rect x="148" y="206" width="12" height="4" rx="2" fill="${cfg.outfitAccent}"/>
          </g>`;
      case 'campus_lanyard':
        return `
          <g class="av-accessory">
            <path d="M106 128 L120 174 L134 128" fill="none" stroke="${cfg.outfitAccent}" stroke-width="4.2" stroke-linecap="round" stroke-linejoin="round"/>
            <rect x="111" y="172" width="18" height="24" rx="3" fill="#FFFFFF" stroke="#1E293B" stroke-width="1.6"/>
            <rect x="115" y="177" width="10" height="7" rx="1.5" fill="${cfg.outfitPrimary}"/>
            <line x1="115" y1="188" x2="125" y2="188" stroke="#64748B" stroke-width="1.6"/>
            <line x1="115" y1="192" x2="122" y2="192" stroke="#94A3B8" stroke-width="1.4"/>
          </g>`;
      case 'knit_scarf':
        return `
          <g class="av-accessory">
            <rect x="92" y="118" width="56" height="20" rx="10" fill="${cfg.outfitAccent}" stroke="${adjustHex(cfg.outfitAccent, -24)}" stroke-width="1.6"/>
            <path d="M126 134 L144 134 L148 186 L130 186 Z" fill="${cfg.outfitAccent}" stroke="${adjustHex(cfg.outfitAccent, -24)}" stroke-width="1.4"/>
            <line x1="100" y1="128" x2="140" y2="128" stroke="${cfg.outfitPrimary}" stroke-width="2" stroke-dasharray="4 4" opacity="0.65"/>
            <path d="M132 186 L132 193 M139 186 L139 193 M146 186 L146 193" stroke="${adjustHex(cfg.outfitAccent, -24)}" stroke-width="2" stroke-linecap="round"/>
          </g>`;
      case 'light_stubble':
        return `
          <g class="av-accessory" fill="${cfg.hairColor}" opacity="0.28">
            <path d="M84 96 Q88 122 120 124 Q152 122 156 96 Q146 114 120 116 Q94 114 84 96 Z"/>
            <path d="M106 100 Q120 96 134 100 Q128 103 120 102 Q112 103 106 100 Z"/>
          </g>`;
      case 'neat_beard':
        return `
          <g class="av-accessory">
            <path d="M81 94 Q80 124 120 127 Q160 124 159 94 L152 96 Q148 114 120 116 Q92 114 88 96 Z" fill="${cfg.hairColor}" opacity="0.9"/>
            <path d="M105 100 Q120 95 135 100 Q128 105 120 103 Q112 105 105 100 Z" fill="${cfg.hairColor}" opacity="0.9"/>
          </g>`;
      case 'bindi_jhumka':
        return `
          <g class="av-accessory">
            <circle cx="120" cy="67" r="2.6" fill="#DC2626" stroke="#FBBF24" stroke-width="0.9"/>
            <circle cx="77" cy="98" r="2.5" fill="#FBBF24"/>
            <path d="M72 104 Q77 98 82 104 L81 107 L73 107 Z" fill="#FBBF24" stroke="#B45309" stroke-width="0.9"/>
            <circle cx="163" cy="98" r="2.5" fill="#FBBF24"/>
            <path d="M158 104 Q163 98 168 104 L167 107 L159 107 Z" fill="#FBBF24" stroke="#B45309" stroke-width="0.9"/>
          </g>`;
      case 'hair_clip':
        return `
          <g class="av-accessory">
            <rect x="80" y="54" width="18" height="6" rx="3" transform="rotate(-18 89 57)" fill="${cfg.outfitAccent}" stroke="#1E293B" stroke-width="1.2"/>
            <circle cx="84" cy="59" r="2" fill="#FFFFFF" opacity="0.85"/>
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
    const outfitLayers = renderOutfitLayer(cfg, skin, gid);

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
          ${buildOutfitDefs(gid, cfg, skin)}
          ${buildHairDefs(gid, cfg)}
        </defs>

        <circle cx="120" cy="${mode === 'portrait' ? 88 : 132}" r="${mode === 'portrait' ? 66 : 98}" fill="url(#${gid}_auraGrad)"/>
        ${renderBackHairLayer(cfg, gid)}
        ${outfitLayers.back}

        <!-- Natural curved neck + soft under-jaw shadow -->
        <path d="M107 108 L133 108 L134 132 Q120 142 106 132 Z" fill="${skin.base}"/>
        <path d="M107 112 Q120 124 133 112 L133 121 Q120 129 107 121 Z" fill="${skin.shadow}" opacity="0.65"/>

        ${outfitLayers.front}

        <!-- Rounded ears -->
        <ellipse cx="77" cy="87" rx="7.5" ry="10.5" fill="${skin.shadow}"/>
        <ellipse cx="163" cy="87" rx="7.5" ry="10.5" fill="${skin.base}"/>

        <!-- Soft, rounded human jawline and head silhouette -->
        <path d="M78 78 Q78 38 120 38 Q162 38 162 78 Q162 106 144 117 Q132 124 120 124 Q108 124 96 117 Q78 106 78 78 Z" fill="url(#${gid}_skinGrad)"/>

        ${renderFaceLayer(cfg, skin)}
        ${renderFrontHairLayer(cfg, gid, skin)}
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
    if (tab === 'outfit') {
      mock.outfitStyle = item.id;
      if (item.defaultPrimary) mock.outfitPrimary = item.defaultPrimary;
      if (item.defaultAccent) mock.outfitAccent = item.defaultAccent;
    }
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

    const items = activeTab === 'colors'
      ? []
      : activeTab === 'eyes'
        ? (listMap[activeTab] || [])
        : filterItemsForGender(listMap[activeTab] || [], draft.gender);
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
          <div class="aaa-gender-row">
            <span class="aaa-gender-label">STYLE</span>
            <div class="aaa-gender-toggle" role="group" aria-label="Avatar gender style">
              <button type="button" class="aaa-gender-btn ${draft.gender === 'male' ? 'active' : ''}" aria-pressed="${draft.gender === 'male'}" data-locker-gender="male">Male</button>
              <button type="button" class="aaa-gender-btn ${draft.gender === 'female' ? 'active' : ''}" aria-pressed="${draft.gender === 'female'}" data-locker-gender="female">Female</button>
            </div>
          </div>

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
                      <span class="aaa-tile-rarity-tag">${item.category === 'traditional' ? 'TRADITIONAL' : item.rarity}</span>
                      <strong class="aaa-tile-name">${item.name}</strong>
                    </div>
                  </button>
                `).join('')}
              </div>
            `}
          </div>
        </div>
      </div>`;

    container.querySelectorAll('[data-locker-gender]').forEach(btn => {
      btn.onclick = () => {
        const target = normalizeGender(btn.dataset.lockerGender);
        if (target === draft.gender) return;
        const next = applyGenderSwitch(draft, target);
        if (options.onChange) options.onChange(next, { equipped: true });
      };
    });
    container.querySelectorAll('[data-locker-tab]').forEach(btn => {
      btn.onclick = () => { if (options.onTabChange) options.onTabChange(btn.dataset.lockerTab); };
    });
    container.querySelectorAll('[data-locker-prop]').forEach(btn => {
      btn.onclick = () => {
        const prop = btn.dataset.lockerProp;
        const val = btn.dataset.lockerVal;
        const next = { ...draft, [prop]: val };
        if (prop === 'outfitStyle') {
          const outfit = OUTFIT_STYLES.find(o => o.id === val);
          if (outfit && outfit.defaultPrimary) next.outfitPrimary = outfit.defaultPrimary;
          if (outfit && outfit.defaultAccent) next.outfitAccent = outfit.defaultAccent;
        }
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
    normalizeGender,
    filterItemsForGender,
    applyGenderSwitch,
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
