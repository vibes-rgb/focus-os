window.FocusIcons = (() => {
  const UI = {
    gear: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c0 .66.39 1.26 1 1.51.2.09.42.14.65.14H21a2 2 0 1 1 0 4h-.09c-.66 0-1.26.39-1.51 1z"/></svg>`,
    play: `<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><polygon points="7,4 20,12 7,20"/></svg>`,
    pause: `<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>`
  };

  const PACKS = [
    { id: 'knight',        name: 'Knight',         src: './studycon-knight.webp?v=8',        frames: 10 },
    { id: 'general',       name: 'General',        src: './studycon-general.webp?v=8',       frames: 10 },
    { id: 'hamster-white', name: 'White Hamster',  src: './studycon-hamster-white.webp?v=8', frames: 10 },
    { id: 'dragon',        name: 'Blue Dragon',    src: './studycon-dragon.webp?v=8',        frames: 10 },
    { id: 'hamster-gold',  name: 'Golden Hamster', src: './studycon-hamster-gold.webp?v=8',  frames: 10 },
    { id: 'line',          name: 'Minimal Line',   src: null,                                frames: 6  }
  ];

  function getPack(packId) {
    return PACKS.find((p) => p.id === packId) || PACKS[0];
  }

  // Exact 10-stage ladder (0:00–0:59 -> stage 0, 1h -> 1, ..., 8h -> 8, 10h+ -> 9)
  // Minimal Line retains its 6-stage vector desk ladder
  function getStudyTier(totalSeconds, packId = 'knight') {
    const pack = getPack(packId);
    const h = Math.max(0, totalSeconds) / 3600;

    if (pack.src) {
      if (h >= 10) return { level: 9, label: '10h+' };
      if (h >= 8)  return { level: 8, label: '8h+' };
      if (h >= 7)  return { level: 7, label: '7h+' };
      if (h >= 6)  return { level: 6, label: '6h+' };
      if (h >= 5)  return { level: 5, label: '5h+' };
      if (h >= 4)  return { level: 4, label: '4h+' };
      if (h >= 3)  return { level: 3, label: '3h+' };
      if (h >= 2)  return { level: 2, label: '2h+' };
      if (h >= 1)  return { level: 1, label: '1h+' };
      return { level: 0, label: '0h+' };
    }

    if (h >= 12) return { level: 5, label: '12h+ · On Fire' };
    if (h >= 10) return { level: 4, label: '10h+ · Locked In' };
    if (h >= 7)  return { level: 3, label: '7h+ · Deep Work' };
    if (h >= 4)  return { level: 2, label: '4h+ · Focused' };
    if (h >= 1)  return { level: 1, label: '1h+ · Started' };
    return { level: 0, label: '0h · Idle' };
  }

  function renderLineSvg(level) {
    const deskAndLamp = `
      <line x1="12" y1="54" x2="68" y2="54"/>
      <line x1="16" y1="54" x2="16" y2="70"/>
      <line x1="64" y1="54" x2="64" y2="70"/>
      <line x1="16" y1="60" x2="64" y2="60"/>
      <path d="M56 54 L56 42 L51 34 L62 34 L58 42"/>
    `;

    if (level === 0) {
      return `<svg viewBox="0 0 80 80" fill="none" stroke="currentColor" stroke-opacity="0.45" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${deskAndLamp}</svg>`;
    }

    const personBase = `
      <circle cx="34" cy="31" r="7.5"/>
      <path d="M21 54 C21 44 26 40 34 40 C42 40 47 44 47 54"/>
    `;
    const lampGlow = `
      <line x1="48" y1="44" x2="45" y2="47"/>
      <line x1="53" y1="45" x2="52" y2="49"/>
    `;
    const headband = `
      <line x1="26.5" y1="29" x2="41.5" y2="29"/>
      <path d="M26.5 29 L21 26 M26.5 29 L20 31.5"/>
    `;
    const sparks = `
      <line x1="16" y1="20" x2="19" y2="23"/>
      <line x1="49" y1="20" x2="46" y2="23"/>
      <line x1="34" y1="13" x2="34" y2="17"/>
    `;
    const flameSmall = `<path d="M29 22 C28 17 32 14 34 10 C36 14 40 17 39 22"/>`;
    const flameBlaze = `
      <path d="M24 26 C21 19 25 14 27 16 C28 11 32 7 34 4 C36 8 40 11 40 16 C43 14 46 19 43 26"/>
      <path d="M31 21 C31 17 33 15 34 12 C35 15 37 17 37 21"/>
    `;

    let extra = '';
    if (level >= 1) extra += personBase + lampGlow;
    if (level >= 2) extra += headband;
    if (level === 3) extra += sparks;
    if (level === 4) extra += flameSmall;
    if (level >= 5) extra += flameBlaze;

    return `<svg viewBox="0 0 80 80" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${deskAndLamp}${extra}</svg>`;
  }

  function renderStudyIcon(totalSeconds, packId = 'knight', overrideStage = null) {
    const pack = getPack(packId);
    const tier = getStudyTier(totalSeconds, pack.id);
    const stage = overrideStage !== null ? overrideStage : tier.level;

    if (!pack.src) {
      return renderLineSvg(Math.min(5, Math.max(0, stage)));
    }

    const clamped = Math.min(pack.frames - 1, Math.max(0, stage));
    const posPct = ((clamped / (pack.frames - 1)) * 100).toFixed(4);
    return `<div class="studycon-sprite" style="background-image:url('${pack.src}');background-position:${posPct}% 0;" role="img" aria-label="${pack.name} stage ${clamped + 1}"></div>`;
  }

  return { UI, PACKS, getPack, getStudyTier, renderStudyIcon };
})();
