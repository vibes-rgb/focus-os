window.FocusStatsMacro = (() => {
  const MONTH_NAMES = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const WEEKDAYS = ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
  const MONO_SHADES = ['#FFFFFF', '#A6A6A6', '#666666', '#3B3B3B', '#D4D4D4', '#858585'];

  let ctx = {
    // Week state
    weekQuarterYear: null,
    weekQuarter: null,     // 1..4
    selectedWeekStartKey: null, // Monday YYYY-MM-DD
    showWeekBreakTags: false,
    // Month state
    monthViewYear: null,
    selectedMonthKey: null, // YYYY-MM
    showMonthBreakTags: false,
    // Period state
    periodRange: '12m',    // '12m' | '6m' | '3m' | '30d'
    periodSubject: 'all',  // 'all' or subjectId
    selectedPeriodDay: null
  };

  function pad2(n) { return String(n).padStart(2, '0'); }

  function parseKey(key) {
    const [y, m, d] = key.split('-').map(Number);
    return { y, m, d };
  }

  function makeKey(y, m, d) {
    return `${y}-${pad2(m)}-${pad2(d)}`;
  }

  function dateFromKey(key) {
    const { y, m, d } = parseKey(key);
    return new Date(y, m - 1, d, 12, 0, 0, 0);
  }

  function addDaysKey(key, delta) {
    const dt = dateFromKey(key);
    dt.setDate(dt.getDate() + delta);
    return makeKey(dt.getFullYear(), dt.getMonth() + 1, dt.getDate());
  }

  function getMondayKey(key) {
    const dt = dateFromKey(key);
    const dow = (dt.getDay() + 6) % 7; // Mon=0..Sun=6
    dt.setDate(dt.getDate() - dow);
    return makeKey(dt.getFullYear(), dt.getMonth() + 1, dt.getDate());
  }

  function getDayWindow(dateKey, resetHour) {
    const { y, m, d } = parseKey(dateKey);
    const start = new Date(y, m - 1, d, resetHour, 0, 0, 0).getTime();
    return { start, end: start + 86400000 };
  }

  function fmtHMS(ms) {
    const s = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    return `${h}:${pad2(m)}:${pad2(sec)}`;
  }

  function fmtHM(ms) {
    const totalMin = Math.floor(Math.max(0, ms) / 60000);
    const h = Math.floor(totalMin / 60);
    const m = totalMin % 60;
    return `${h}:${pad2(m)}`;
  }

  function fmtCompact(ms) {
    const sec = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    if (h > 0 && m > 0) return `${h}h ${m}m`;
    if (h > 0) return `${h}h`;
    return `${m}m`;
  }

  // Convert hours-since-dayResetHour (0..24) to readable AM/PM time
  function fmtOffsetClock(offH, resetHour) {
    const totalMin = Math.round(((resetHour + offH) % 24) * 60);
    const h24 = Math.floor(totalMin / 60) % 24;
    const m = totalMin % 60;
    const ap = h24 < 12 ? 'AM' : 'PM';
    const h12 = h24 % 12 || 12;
    return `${ap} ${h12}:${pad2(m)}`;
  }

  function fmtOffset24(offH, resetHour) {
    const totalMin = Math.round((resetHour + offH) * 60);
    const h = Math.floor(totalMin / 60);
    const m = totalMin % 60;
    return `${h}:${pad2(m)}`;
  }

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }

  function subjColor(subjectId, subjects, monochrome) {
    const idx = Math.max(0, subjects.findIndex((s) => s.id === subjectId));
    if (monochrome) return MONO_SHADES[idx % MONO_SHADES.length];
    return subjects[idx]?.color || '#FFFFFF';
  }

  // ---------- CORE DATA AGGREGATOR (PER STUDY-DAY) ----------
  function buildDayIndex(appState, subjectFilter = 'all') {
    const resetH = appState.settings.dayResetHour;
    const map = {}; // key -> { totalMs, bySubj: {}, firstOffH, lastOffH, breakMs, breakByTag: {}, hourlyMs: Float64Array(24) }

    const ensure = (key) => {
      if (!map[key]) {
        map[key] = {
          key,
          totalMs: 0,
          bySubj: {},
          firstStartMs: null,
          lastEndMs: null,
          firstOffH: null,
          lastOffH: null,
          breakMs: 0,
          breakByTag: {},
          hourlyMs: new Array(24).fill(0)
        };
      }
      return map[key];
    };

    const allSessions = [...appState.sessions];
    if (appState.running && appState.running.pomoPhase !== 'break') {
      allSessions.push({
        subjectId: appState.running.subjectId,
        startTime: appState.running.startTime,
        endTime: Date.now()
      });
    }

    for (const s of allSessions) {
      if (subjectFilter !== 'all' && s.subjectId !== subjectFilter) continue;
      if (s.endTime <= s.startTime) continue;
      let cursor = s.startTime;
      while (cursor < s.endTime) {
        const key = FocusDB.getStudyDateKey(cursor, resetH);
        const { start: winStart, end: winEnd } = getDayWindow(key, resetH);
        const chunkEnd = Math.min(s.endTime, winEnd);
        const dur = chunkEnd - cursor;
        if (dur > 0) {
          const rec = ensure(key);
          rec.totalMs += dur;
          rec.bySubj[s.subjectId] = (rec.bySubj[s.subjectId] || 0) + dur;
          if (rec.firstStartMs === null || cursor < rec.firstStartMs) {
            rec.firstStartMs = cursor;
            rec.firstOffH = (cursor - winStart) / 3600000;
          }
          if (rec.lastEndMs === null || chunkEnd > rec.lastEndMs) {
            rec.lastEndMs = chunkEnd;
            rec.lastOffH = (chunkEnd - winStart) / 3600000;
          }
          // Hourly distribution relative to resetHour
          let hCur = cursor;
          while (hCur < chunkEnd) {
            const hrIdx = Math.min(23, Math.max(0, Math.floor((hCur - winStart) / 3600000)));
            const hrEnd = winStart + (hrIdx + 1) * 3600000;
            const hStep = Math.min(chunkEnd, hrEnd);
            rec.hourlyMs[hrIdx] += hStep - hCur;
            hCur = hStep;
          }
        }
        cursor = chunkEnd;
      }
    }

    for (const b of appState.breaks) {
      if (b.endTime <= b.startTime) continue;
      let cursor = b.startTime;
      while (cursor < b.endTime) {
        const key = FocusDB.getStudyDateKey(cursor, resetH);
        const { end: winEnd } = getDayWindow(key, resetH);
        const chunkEnd = Math.min(b.endTime, winEnd);
        const dur = chunkEnd - cursor;
        if (dur > 0) {
          const rec = ensure(key);
          rec.breakMs += dur;
          rec.breakByTag[b.tag] = (rec.breakByTag[b.tag] || 0) + dur;
        }
        cursor = chunkEnd;
      }
    }

    return map;
  }

  function getEmptyRec(key) {
    return {
      key, totalMs: 0, bySubj: {}, firstStartMs: null, lastEndMs: null,
      firstOffH: null, lastOffH: null, breakMs: 0, breakByTag: {},
      hourlyMs: new Array(24).fill(0)
    };
  }

  function heatLevel(ms, thresholdsH) {
    const h = ms / 3600000;
    if (h <= 0) return 0;
    for (let i = thresholdsH.length - 1; i >= 0; i--) {
      if (h >= thresholdsH[i]) return i + 1;
    }
    return 1;
  }

  // ---------- SHARED YPT-SHAPE SVG CHARTS ----------

  // 1. Thick Donut Chart (matching Day view)
  function buildThickDonutSvg(slices, monochrome) {
    const size = 124, cx = 62, cy = 62, r = 40, strokeW = 24;
    const circ = 2 * Math.PI * r;
    const total = slices.reduce((acc, s) => acc + s.value, 0);

    if (total <= 0) {
      return `
        <svg viewBox="0 0 ${size} ${size}" class="donut-svg">
          <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="rgba(255,255,255,0.1)" stroke-width="${strokeW}"/>
          <text x="${cx}" y="${cy + 4}" text-anchor="middle" fill="#707070" font-size="11">0%</text>
        </svg>
      `;
    }

    let offset = 0, arcs = '', labels = '';
    slices.forEach((sl, idx) => {
      if (sl.value <= 0) return;
      const frac = sl.value / total;
      const len = frac * circ;
      const color = monochrome ? (sl.monoColor || MONO_SHADES[idx % MONO_SHADES.length]) : sl.color;
      arcs += `
        <circle cx="${cx}" cy="${cy}" r="${r}" fill="none"
          stroke="${color}" stroke-width="${strokeW}"
          stroke-dasharray="${len.toFixed(2)} ${(circ - len).toFixed(2)}"
          stroke-dashoffset="${(-offset).toFixed(2)}"
          transform="rotate(-90 ${cx} ${cy})"/>
      `;
      const pct = Math.round(frac * 100);
      if (pct >= 9) {
        const mid = ((offset + len / 2) / circ) * 2 * Math.PI - Math.PI / 2;
        const lx = cx + r * Math.cos(mid);
        const ly = cy + r * Math.sin(mid) + 3.5;
        const isLight = ['#FFFFFF', '#D4D4D4', '#A6A6A6', '#F2C94C'].includes(color.toUpperCase());
        labels += `<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="middle" fill="${isLight ? '#000000' : '#FFFFFF'}" font-size="9.5" font-weight="500">${pct}%</text>`;
      }
      offset += len;
    });

    return `<svg viewBox="0 0 ${size} ${size}" class="donut-svg">${arcs}${labels}</svg>`;
  }

  // 2. Subject Ratio Panel
  function renderSubjectDonutPanel(title, recs, appState) {
    const mono = Boolean(appState.settings.monochrome);
    const totals = {};
    let grandTotal = 0;
    for (const r of recs) {
      for (const [sid, ms] of Object.entries(r.bySubj)) {
        totals[sid] = (totals[sid] || 0) + ms;
        grandTotal += ms;
      }
    }
    const slices = appState.subjects
      .map((s) => ({ id: s.id, name: s.name, color: s.color, value: totals[s.id] || 0 }))
      .sort((a, b) => b.value - a.value);

    const legend = slices.map((sl, i) => {
      const pct = grandTotal > 0 ? Math.round((sl.value / grandTotal) * 100) : 0;
      const barCol = mono ? MONO_SHADES[i % MONO_SHADES.length] : sl.color;
      return `
        <div class="donut-leg-row">
          <div class="donut-leg-left">
            <span class="leg-pill" style="background:${barCol}"></span>
            <span class="donut-leg-name">${escapeHtml(sl.name)}</span>
          </div>
          <span class="donut-leg-val tabular">${fmtHM(sl.value)} · ${pct}%</span>
        </div>
      `;
    }).join('');

    return `
      <div class="hairline-panel">
        <div class="panel-title">${title}</div>
        <div class="donut-row">
          ${buildThickDonutSvg(slices, mono)}
          <div class="donut-legend">${legend}</div>
        </div>
      </div>
    `;
  }

  // 3. Study / Break / Other Ratio Panel
  function renderStudyBreakDonutPanel(recs, showTags, toggleId) {
    let studyMs = 0, breakMs = 0, otherMs = 0;
    const tagTotals = {};

    for (const r of recs) {
      studyMs += r.totalMs;
      breakMs += r.breakMs;
      for (const [t, ms] of Object.entries(r.breakByTag)) {
        tagTotals[t] = (tagTotals[t] || 0) + ms;
      }
      if (r.firstStartMs !== null && r.lastEndMs !== null) {
        const span = r.lastEndMs - r.firstStartMs;
        otherMs += Math.max(0, span - r.totalMs - r.breakMs);
      }
    }

    const total = studyMs + breakMs + otherMs;
    const slices = [
      { name: 'Study', value: studyMs, color: '#FFFFFF', monoColor: '#FFFFFF' },
      { name: 'Break', value: breakMs, color: '#8A8A8A', monoColor: '#8A8A8A' },
      { name: 'Other', value: otherMs, color: '#383838', monoColor: '#383838' }
    ];

    const legend = slices.map((sl) => {
      const pct = total > 0 ? Math.round((sl.value / total) * 100) : 0;
      return `
        <div class="donut-leg-row">
          <div class="donut-leg-left">
            <span class="leg-pill" style="background:${sl.color}"></span>
            <span class="donut-leg-name">${sl.name}</span>
          </div>
          <span class="donut-leg-val tabular">${fmtHM(sl.value)} · ${pct}%</span>
        </div>
      `;
    }).join('');

    let tagsHtml = '';
    if (showTags) {
      const entries = Object.entries(tagTotals).sort((a, b) => b[1] - a[1]);
      tagsHtml = `
        <div class="break-tag-breakdown">
          ${entries.length === 0
            ? '<div class="muted-xs">No tagged breaks in this range.</div>'
            : entries.map(([t, ms]) => {
                const p = breakMs > 0 ? Math.round((ms / breakMs) * 100) : 0;
                return `<div class="donut-leg-row"><span>${escapeHtml(t)}</span><span class="tabular muted-xs">${fmtCompact(ms)} · ${p}%</span></div>`;
              }).join('')
          }
        </div>
      `;
    }

    return `
      <div class="hairline-panel">
        <div class="donut-block-head" style="margin-bottom:14px">
          <span class="panel-title" style="margin:0">Study/break ratio</span>
          <button class="tiny-link-btn" id="${toggleId}">${showTags ? 'Hide tags' : 'Break time by tag'}</button>
        </div>
        <div class="donut-row">
          ${buildThickDonutSvg(slices, true)}
          <div class="donut-legend">${legend}</div>
        </div>
        ${tagsHtml}
      </div>
    `;
  }

  // 4. Start/End Time Overlay Bar Chart (exact YPT Week/Month left-middle shape)
  function renderStartEndBarPanel(recs, xLabels, resetHour) {
    const W = 320, H = 138, padT = 18, padB = 20, padL = 8, padR = 8;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const n = recs.length;
    const maxStudyMs = Math.max(3600000, ...recs.map((r) => r.totalMs));
    const slotW = plotW / Math.max(1, n);
    const barW = Math.max(2.5, slotW * (n <= 7 ? 0.72 : 0.68));

    let bars = '';
    const startPts = [];
    const endPts = [];

    recs.forEach((r, i) => {
      const cx = padL + (i + 0.5) * slotW;
      const bh = (r.totalMs / maxStudyMs) * plotH;
      const by = padT + plotH - bh;
      if (r.totalMs > 0) {
        bars += `<rect x="${(cx - barW / 2).toFixed(1)}" y="${by.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" fill="rgba(255,255,255,0.88)"/>`;
      }
      if (r.firstOffH !== null) {
        // Map offset hour (0..24) onto plot height (bottom=0h after reset, top=24h after reset)
        const sy = padT + plotH - (Math.min(24, r.firstOffH) / 24) * plotH;
        const ey = padT + plotH - (Math.min(24, r.lastOffH) / 24) * plotH;
        startPts.push({ x: cx, y: sy, offH: r.firstOffH, idx: i });
        endPts.push({ x: cx, y: ey, offH: r.lastOffH, idx: i });
      }
    });

    const makePolyline = (pts, stroke, dash) => {
      if (pts.length < 2) return '';
      const d = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
      return `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="1.2" ${dash ? `stroke-dasharray="${dash}"` : ''}/>`;
    };

    const showAllLabels = n <= 7;
    let dotsAndLabels = '';
    const pickIndices = new Set();
    if (!showAllLabels && endPts.length > 0) {
      let maxE = endPts[0], minS = startPts[0];
      endPts.forEach((p) => { if (p.offH > maxE.offH) maxE = p; });
      startPts.forEach((p) => { if (p.offH < minS.offH) minS = p; });
      pickIndices.add(maxE.idx);
      pickIndices.add(minS.idx);
      pickIndices.add(endPts[0].idx);
      pickIndices.add(endPts[endPts.length - 1].idx);
    }

    endPts.forEach((p) => {
      dotsAndLabels += `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="2.2" fill="#FFFFFF" stroke="#000000" stroke-width="0.8"/>`;
      if (showAllLabels || pickIndices.has(p.idx)) {
        dotsAndLabels += `<text x="${p.x.toFixed(1)}" y="${Math.max(10, p.y - 5).toFixed(1)}" text-anchor="middle" fill="#CFCFCF" font-size="7.5">${fmtOffsetClock(p.offH, resetHour)}</text>`;
      }
    });

    startPts.forEach((p) => {
      dotsAndLabels += `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="2.2" fill="#888888" stroke="#000000" stroke-width="0.8"/>`;
      if (showAllLabels || pickIndices.has(p.idx)) {
        dotsAndLabels += `<text x="${p.x.toFixed(1)}" y="${Math.min(H - 19, p.y + 10).toFixed(1)}" text-anchor="middle" fill="#8A8A8A" font-size="7.5">${fmtOffsetClock(p.offH, resetHour)}</text>`;
      }
    });

    let xAxisHtml = '';
    if (n <= 7) {
      xAxisHtml = xLabels.map((lbl, i) => {
        const cx = padL + (i + 0.5) * slotW;
        return `<text x="${cx.toFixed(1)}" y="${H - 4}" text-anchor="middle" fill="#707070" font-size="8.5">${lbl}</text>`;
      }).join('');
    } else {
      const idxs = [0, Math.floor((n - 1) / 2), n - 1];
      xAxisHtml = idxs.map((idx) => {
        const cx = padL + (idx + 0.5) * slotW;
        const anchor = idx === 0 ? 'start' : idx === n - 1 ? 'end' : 'middle';
        return `<text x="${cx.toFixed(1)}" y="${H - 4}" text-anchor="${anchor}" fill="#707070" font-size="8.5">${xLabels[idx]}</text>`;
      }).join('');
    }

    return `
      <div class="hairline-panel">
        <div class="chart-legend-top">
          <span><i class="dot-sm" style="background:#888888"></i> Start time</span>
          <span><i class="dot-sm" style="background:#FFFFFF"></i> End time</span>
        </div>
        <svg viewBox="0 0 ${W} ${H}" class="macro-svg">
          <line x1="${padL}" y1="${padT + plotH}" x2="${W - padR}" y2="${padT + plotH}" stroke="rgba(255,255,255,0.16)" stroke-width="1"/>
          ${bars}
          ${makePolyline(endPts, '#FFFFFF', '')}
          ${makePolyline(startPts, '#8A8A8A', '2,2')}
          ${dotsAndLabels}
          ${xAxisHtml}
        </svg>
      </div>
    `;
  }

  // 5. Stacked Subject Daily Vertical Bars (exact YPT Week/Month/Period shape)
  function renderStackedSubjectBarsPanel(title, recs, xLabels, appState, showDailyMax = false) {
    const mono = Boolean(appState.settings.monochrome);
    const W = 320, H = 126, padT = 8, padB = 20, padL = 6, padR = 6;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const n = recs.length;
    const maxDayMs = Math.max(0, ...recs.map((r) => r.totalMs));
    const scaleMax = Math.max(3600000, maxDayMs);
    const slotW = plotW / Math.max(1, n);
    const barW = Math.max(2.2, slotW * (n <= 7 ? 0.68 : 0.76));

    // Stable subject order
    const subjs = appState.subjects;
    let bars = '';
    recs.forEach((r, i) => {
      const x = padL + (i + 0.5) * slotW - barW / 2;
      let curY = padT + plotH;
      subjs.forEach((s) => {
        const ms = r.bySubj[s.id] || 0;
        if (ms <= 0) return;
        const h = (ms / scaleMax) * plotH;
        curY -= h;
        const col = subjColor(s.id, subjs, mono);
        bars += `<rect x="${x.toFixed(1)}" y="${curY.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" fill="${col}"/>`;
      });
    });

    let xAxisHtml = '';
    if (n <= 10) {
      xAxisHtml = xLabels.map((lbl, i) => {
        const cx = padL + (i + 0.5) * slotW;
        return `<text x="${cx.toFixed(1)}" y="${H - 4}" text-anchor="middle" fill="#707070" font-size="8.5">${lbl}</text>`;
      }).join('');
    } else {
      const step = Math.max(1, Math.floor(n / 6));
      for (let i = 0; i < n; i += step) {
        const cx = padL + (i + 0.5) * slotW;
        xAxisHtml += `<text x="${cx.toFixed(1)}" y="${H - 4}" text-anchor="middle" fill="#707070" font-size="8">${xLabels[i]}</text>`;
      }
    }

    const legend = subjs.map((s) => {
      const col = subjColor(s.id, subjs, mono);
      return `<span class="inline-leg-item"><i class="sq-sm" style="background:${col}"></i>${escapeHtml(s.name)}</span>`;
    }).join('');

    return `
      <div class="hairline-panel">
        <div class="panel-title-row">
          <span class="panel-title" style="margin:0">${title}</span>
          ${showDailyMax ? `<span class="muted-xs tabular">Daily max: ${fmtCompact(maxDayMs)}</span>` : ''}
        </div>
        <svg viewBox="0 0 ${W} ${H}" class="macro-svg">
          <line x1="${padL}" y1="${padT + plotH}" x2="${W - padR}" y2="${padT + plotH}" stroke="rgba(255,255,255,0.16)" stroke-width="1"/>
          ${bars}
          ${xAxisHtml}
        </svg>
        <div class="inline-legend">${legend}</div>
      </div>
    `;
  }

  // 6. Stacked Cumulative Subject Area Chart (exact YPT Week/Month/Period shape)
  function renderCumulativeAreaPanel(title, recs, xLabels, appState) {
    const mono = Boolean(appState.settings.monochrome);
    const subjs = appState.subjects;
    const n = recs.length;
    const W = 320, H = 122, padT = 8, padB = 20, padL = 6, padR = 6;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    // Cumulative series per subject
    const running = {};
    subjs.forEach((s) => { running[s.id] = 0; });
    const stacks = []; // per point: array of { sid, y0, y1 }
    let maxCum = 0;

    recs.forEach((r) => {
      let acc = 0;
      const layer = [];
      subjs.forEach((s) => {
        running[s.id] += (r.bySubj[s.id] || 0);
        const y0 = acc;
        acc += running[s.id];
        layer.push({ sid: s.id, y0, y1: acc });
      });
      if (acc > maxCum) maxCum = acc;
      stacks.push(layer);
    });

    const scaleMax = Math.max(3600000, maxCum);
    const xAt = (i) => padL + (n <= 1 ? plotW / 2 : (i / (n - 1)) * plotW);
    const yAt = (v) => padT + plotH - (v / scaleMax) * plotH;

    let areas = '';
    if (n >= 2 && maxCum > 0) {
      subjs.forEach((s, sIdx) => {
        const hasAny = running[s.id] > 0;
        if (!hasAny) return;
        let d = '';
        for (let i = 0; i < n; i++) {
          const p = stacks[i][sIdx];
          d += `${i === 0 ? 'M' : 'L'} ${xAt(i).toFixed(1)} ${yAt(p.y1).toFixed(1)} `;
        }
        for (let i = n - 1; i >= 0; i--) {
          const p = stacks[i][sIdx];
          d += `L ${xAt(i).toFixed(1)} ${yAt(p.y0).toFixed(1)} `;
        }
        d += 'Z';
        areas += `<path d="${d}" fill="${subjColor(s.id, subjs, mono)}" fill-opacity="0.92"/>`;
      });
    }

    const tickIdxs = n <= 7
      ? [...Array(n).keys()]
      : [0, Math.floor((n - 1) * 0.25), Math.floor((n - 1) * 0.5), Math.floor((n - 1) * 0.75), n - 1];

    const xAxisHtml = tickIdxs.map((idx) => {
      const anchor = idx === 0 ? 'start' : idx === n - 1 ? 'end' : 'middle';
      return `<text x="${xAt(idx).toFixed(1)}" y="${H - 4}" text-anchor="${anchor}" fill="#707070" font-size="8.5">${xLabels[idx]}</text>`;
    }).join('');

    const legend = subjs.map((s) =>
      `<span class="inline-leg-item"><i class="sq-sm" style="background:${subjColor(s.id, subjs, mono)}"></i>${escapeHtml(s.name)}</span>`
    ).join('');

    return `
      <div class="hairline-panel">
        <div class="panel-title">${title}</div>
        <svg viewBox="0 0 ${W} ${H}" class="macro-svg">
          <line x1="${padL}" y1="${padT + plotH * 0.5}" x2="${W - padR}" y2="${padT + plotH * 0.5}" stroke="rgba(255,255,255,0.08)" stroke-width="1"/>
          <line x1="${padL}" y1="${padT + plotH}" x2="${W - padR}" y2="${padT + plotH}" stroke="rgba(255,255,255,0.16)" stroke-width="1"/>
          ${areas}
          ${xAxisHtml}
        </svg>
        <div class="inline-legend">${legend}</div>
      </div>
    `;
  }

  // 7. Consistency / Start-End Distribution Scatter Plot (exact YPT crosshair shape)
  function renderConsistencyScatterPanel(title, recs, resetHour) {
    const active = recs.filter((r) => r.totalMs > 0 && r.firstOffH !== null);
    const W = 320, H = 134, padL = 42, padR = 12, padT = 10, padB = 30;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    let avgStudyMs = 0, avgStartH = 0, avgEndH = 0;
    if (active.length > 0) {
      avgStudyMs = active.reduce((a, r) => a + r.totalMs, 0) / active.length;
      avgStartH = active.reduce((a, r) => a + r.firstOffH, 0) / active.length;
      avgEndH = active.reduce((a, r) => a + r.lastOffH, 0) / active.length;
    }

    const maxStudyMs = Math.max(3600000, ...active.map((r) => r.totalMs));
    const xAt = (offH) => padL + (Math.min(24, Math.max(0, offH)) / 24) * plotW;
    const yAt = (ms) => padT + plotH - (ms / maxStudyMs) * plotH;

    let dots = '';
    for (const r of active) {
      const y = yAt(r.totalMs).toFixed(1);
      dots += `<circle cx="${xAt(r.firstOffH).toFixed(1)}" cy="${y}" r="2.8" fill="#FFFFFF" fill-opacity="0.9"/>`;
      dots += `<circle cx="${xAt(r.lastOffH).toFixed(1)}" cy="${y}" r="2.8" fill="#7A7A7A" fill-opacity="0.9"/>`;
    }

    const avgY = active.length ? yAt(avgStudyMs) : padT + plotH / 2;
    const avgSX = active.length ? xAt(avgStartH) : padL + plotW * 0.25;
    const avgEX = active.length ? xAt(avgEndH) : padL + plotW * 0.72;

    return `
      <div class="hairline-panel">
        <div class="panel-title">${title}</div>
        <svg viewBox="0 0 ${W} ${H}" class="macro-svg">
          <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + plotH}" stroke="rgba(255,255,255,0.16)" stroke-width="1"/>
          <line x1="${padL}" y1="${padT + plotH}" x2="${W - padR}" y2="${padT + plotH}" stroke="rgba(255,255,255,0.16)" stroke-width="1"/>
          ${active.length ? `
            <line x1="${padL}" y1="${avgY.toFixed(1)}" x2="${W - padR}" y2="${avgY.toFixed(1)}" stroke="rgba(255,255,255,0.22)" stroke-width="1" stroke-dasharray="2,3"/>
            <line x1="${avgSX.toFixed(1)}" y1="${padT}" x2="${avgSX.toFixed(1)}" y2="${padT + plotH}" stroke="rgba(255,255,255,0.22)" stroke-width="1" stroke-dasharray="2,3"/>
            <line x1="${avgEX.toFixed(1)}" y1="${padT}" x2="${avgEX.toFixed(1)}" y2="${padT + plotH}" stroke="rgba(255,255,255,0.16)" stroke-width="1" stroke-dasharray="2,3"/>
          ` : ''}
          ${dots}
          <text x="${padL - 6}" y="${(avgY - 6).toFixed(1)}" text-anchor="end" fill="#707070" font-size="8">Study</text>
          <text x="${padL - 6}" y="${(avgY + 3).toFixed(1)}" text-anchor="end" fill="#707070" font-size="7.5">(avg)</text>
          <text x="${padL - 6}" y="${(avgY + 13).toFixed(1)}" text-anchor="end" fill="#CFCFCF" font-size="8.5">${active.length ? fmtHM(avgStudyMs) : '—'}</text>

          <text x="${avgSX.toFixed(1)}" y="${H - 14}" text-anchor="middle" fill="#707070" font-size="8">Avg start</text>
          <text x="${avgSX.toFixed(1)}" y="${H - 4}" text-anchor="middle" fill="#FFFFFF" font-size="8.5">${active.length ? fmtOffset24(avgStartH, resetHour) : '—'}</text>

          <text x="${avgEX.toFixed(1)}" y="${H - 14}" text-anchor="middle" fill="#707070" font-size="8">Avg end</text>
          <text x="${avgEX.toFixed(1)}" y="${H - 4}" text-anchor="middle" fill="#9E9E9E" font-size="8.5">${active.length ? fmtOffset24(avgEndH, resetHour) : '—'}</text>
        </svg>
      </div>
    `;
  }

  // 8. Summary + Cumulative Step-Area Comparison (shared by Week & Month, YPT bold geometry)
  function renderMacroSummaryPanel(headerTitle, selRecs, compRecs, selLegend, compLegend, upToIdx, upToLabel, axisLabels) {
    const totalMs = selRecs.reduce((a, r) => a + r.totalMs, 0);
    const activeDays = selRecs.filter((r) => r.totalMs > 0).length;
    const avgMs = activeDays > 0 ? totalMs / activeDays : 0;

    const n = selRecs.length;
    const selCum = [];
    const compCum = [];
    let sAcc = 0, cAcc = 0;
    for (let i = 0; i < n; i++) {
      sAcc += selRecs[i].totalMs;
      cAcc += (compRecs[i]?.totalMs || 0);
      selCum.push(sAcc);
      compCum.push(cAcc);
    }

    const maxVal = Math.max(3600000, selCum[n - 1] || 0, compCum[n - 1] || 0);
    const headRoom = 96;
    const yPct = (v) => Math.min(headRoom, Math.max(0, (v / maxVal) * headRoom));

    const stepW = 100 / Math.max(1, n);
    let areaD = 'M 0 100';
    for (let i = 0; i < n; i++) {
      const x1 = (i * stepW).toFixed(3);
      const x2 = ((i + 1) * stepW).toFixed(3);
      const py = (100 - yPct(selCum[i])).toFixed(2);
      areaD += ` L ${x1} ${py} L ${x2} ${py}`;
    }
    areaD += ' L 100 100 Z';

    const cLim = Math.min(n, Math.max(1, upToIdx + 1));
    const compPts = [{ xPct: 0, val: 0 }];
    for (let i = 0; i < cLim; i++) {
      compPts.push({ xPct: ((i + 1) / n) * 100, val: compCum[i] });
    }
    const lineD = compPts.map((p, i) =>
      `${i === 0 ? 'M' : 'L'} ${p.xPct.toFixed(2)} ${(100 - yPct(p.val)).toFixed(2)}`
    ).join(' ');
    const dotX = (cLim / n) * 100;
    const dotY = yPct(compCum[cLim - 1] || 0);

    const clipId = `mStepClip_${Math.random().toString(36).slice(2, 8)}`;
    const hasSplit = dotX > 0 && dotX < 100;

    const deltaMs = (compCum[cLim - 1] || 0) - (selCum[cLim - 1] || 0);
    const sign = deltaMs >= 0 ? '+' : '-';

    return `
      <div class="hairline-panel">
        <div class="summary-date-title">${headerTitle}</div>
        <div class="summary-metrics-grid" style="margin-bottom:16px">
          <div class="sum-metric">
            <div class="sum-label">Total time</div>
            <div class="sum-val tabular">${fmtHMS(totalMs)}</div>
          </div>
          <div class="sum-metric">
            <div class="sum-label">Daily average</div>
            <div class="sum-val tabular">${fmtHMS(avgMs)}</div>
          </div>
        </div>
        <div class="step-chart-row">
          <div class="step-meta">
            <div class="step-upto">Up to ${upToLabel}</div>
            <div class="step-delta tabular">${sign}${fmtHMS(Math.abs(deltaMs))}</div>
            <div class="step-legend">
              <div class="step-leg-row"><span>${compLegend}</span><span class="leg-line-dot"></span></div>
              <div class="step-leg-row"><span>${selLegend}</span><span class="leg-box"></span></div>
            </div>
          </div>
          <div class="step-svg-wrap">
            <div class="step-plot">
              <svg viewBox="0 0 100 100" preserveAspectRatio="none" shape-rendering="crispEdges" class="step-bars-svg">
                ${hasSplit ? `
                  <defs>
                    <clipPath id="${clipId}_l"><rect x="0" y="0" width="${dotX.toFixed(2)}" height="100"/></clipPath>
                    <clipPath id="${clipId}_r"><rect x="${dotX.toFixed(2)}" y="0" width="${(100 - dotX).toFixed(2)}" height="100"/></clipPath>
                  </defs>
                  <path d="${areaD}" fill="#B8B8B8" clip-path="url(#${clipId}_l)"/>
                  <path d="${areaD}" fill="#DCDCDC" clip-path="url(#${clipId}_r)"/>
                ` : `
                  <path d="${areaD}" fill="#D4D4D4"/>
                `}
              </svg>
              <div class="step-baseline"></div>
              <svg viewBox="0 0 100 100" preserveAspectRatio="none" class="step-line-svg">
                <path d="${lineD}" fill="none" stroke="#000000" stroke-width="6.5" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/>
                <path d="${lineD}" fill="none" stroke="#FFFFFF" stroke-width="3.2" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/>
              </svg>
              <span class="step-dot-ring" style="left:${dotX.toFixed(2)}%;bottom:${dotY.toFixed(2)}%"></span>
            </div>
            <div class="step-axis">
              ${axisLabels.map((l) => `<span>${l}</span>`).join('')}
            </div>
          </div>
        </div>
      </div>
    `;
  }

  // ==================== WEEK VIEW ====================
  function getQuarterWeeks(year, quarter) {
    const startMonth = (quarter - 1) * 3; // 0, 3, 6, 9
    const qStart = new Date(year, startMonth, 1, 12, 0, 0);
    const qEnd = new Date(year, startMonth + 3, 0, 12, 0, 0);
    const firstMonKey = getMondayKey(makeKey(qStart.getFullYear(), qStart.getMonth() + 1, qStart.getDate()));
    const weeks = [];
    let cur = firstMonKey;
    while (dateFromKey(cur) <= qEnd) {
      weeks.push(cur);
      cur = addDaysKey(cur, 7);
    }
    return weeks;
  }

  function renderWeek(container, appState) {
    const resetH = appState.settings.dayResetHour;
    const todayKey = FocusDB.getStudyDateKey(Date.now(), resetH);
    const curWeekMon = getMondayKey(todayKey);

    if (!ctx.selectedWeekStartKey) {
      ctx.selectedWeekStartKey = curWeekMon;
      const p = parseKey(todayKey);
      ctx.weekQuarterYear = p.y;
      ctx.weekQuarter = Math.floor((p.m - 1) / 3) + 1;
    }

    const dayIdx = buildDayIndex(appState);
    const qWeeks = getQuarterWeeks(ctx.weekQuarterYear, ctx.weekQuarter);

    // Build selector grid (5 cols × 3 rows)
    const weekTilesHtml = qWeeks.map((monKey) => {
      let wMs = 0;
      for (let i = 0; i < 7; i++) wMs += (dayIdx[addDaysKey(monKey, i)]?.totalMs || 0);
      const { m, d } = parseKey(monKey);
      const lvl = heatLevel(wMs, [1, 15, 35, 55, 75]);
      const isSel = monKey === ctx.selectedWeekStartKey;
      return `
        <button class="sel-tile heat-${lvl} ${isSel ? 'selected' : ''}" data-week-key="${monKey}">
          <span class="sel-tile-label">${m}/${d}~</span>
          <span class="sel-tile-val tabular">${wMs > 0 ? fmtHMS(wMs) : ''}</span>
        </button>
      `;
    }).join('');

    // Selected week 7 day records
    const selKeys = [...Array(7).keys()].map((i) => addDaysKey(ctx.selectedWeekStartKey, i));
    const selRecs = selKeys.map((k) => dayIdx[k] || getEmptyRec(k));
    const selDateLabels = selKeys.map((k) => { const p = parseKey(k); return `${p.m}/${p.d}`; });

    // Current week (for comparison)
    const curKeys = [...Array(7).keys()].map((i) => addDaysKey(curWeekMon, i));
    const curRecs = curKeys.map((k) => dayIdx[k] || getEmptyRec(k));
    const todayDow = (dateFromKey(todayKey).getDay() + 6) % 7;

    const pS = parseKey(selKeys[0]);
    const pE = parseKey(selKeys[6]);
    const headerTitle = `Mon, ${MONTH_NAMES[pS.m - 1]} ${pS.d} ~ Sun, ${MONTH_NAMES[pE.m - 1]} ${pE.d}`;

    container.innerHTML = `
      <div class="day-dashboard-grid">
        <div class="day-col-left">
          <div class="hairline-panel">
            <div class="cal-header">
              <button class="cal-nav-btn" data-q-nav="-1">&lt;</button>
              <span class="cal-month-label">${ctx.weekQuarterYear} Q${ctx.weekQuarter}</span>
              <button class="cal-nav-btn" data-q-nav="1">&gt;</button>
            </div>
            <div class="week-sel-grid">${weekTilesHtml}</div>
          </div>
          ${renderStartEndBarPanel(selRecs, WEEKDAYS, resetH)}
          ${renderSubjectDonutPanel('Ratio by subject', selRecs, appState)}
          ${renderCumulativeAreaPanel('Cumulative study time', selRecs, WEEKDAYS, appState)}
        </div>

        <div class="day-col-right">
          ${renderMacroSummaryPanel(
            headerTitle, selRecs, curRecs, `${pS.m}/${pS.d}`, 'This week',
            todayDow, WEEKDAYS[todayDow], WEEKDAYS
          )}
          ${renderConsistencyScatterPanel('Study start/end time distribution', selRecs, resetH)}
          ${renderStackedSubjectBarsPanel('Study time by subject', selRecs, selDateLabels, appState)}
          ${renderStudyBreakDonutPanel(selRecs, ctx.showWeekBreakTags, 'btn-week-break-tags')}
        </div>
      </div>
    `;

    container.querySelectorAll('[data-q-nav]').forEach((btn) => {
      btn.addEventListener('click', () => {
        ctx.weekQuarter += parseInt(btn.dataset.qNav, 10);
        if (ctx.weekQuarter < 1) { ctx.weekQuarter = 4; ctx.weekQuarterYear--; }
        if (ctx.weekQuarter > 4) { ctx.weekQuarter = 1; ctx.weekQuarterYear++; }
        renderWeek(container, appState);
      });
    });

    container.querySelectorAll('[data-week-key]').forEach((btn) => {
      btn.addEventListener('click', () => {
        ctx.selectedWeekStartKey = btn.dataset.weekKey;
        renderWeek(container, appState);
      });
    });

    const bt = container.querySelector('#btn-week-break-tags');
    if (bt) bt.addEventListener('click', () => {
      ctx.showWeekBreakTags = !ctx.showWeekBreakTags;
      renderWeek(container, appState);
    });
  }

  // ==================== MONTH VIEW ====================
  function renderMonth(container, appState) {
    const resetH = appState.settings.dayResetHour;
    const todayKey = FocusDB.getStudyDateKey(Date.now(), resetH);
    const todayP = parseKey(todayKey);

    if (!ctx.selectedMonthKey) {
      ctx.monthViewYear = todayP.y;
      ctx.selectedMonthKey = `${todayP.y}-${pad2(todayP.m)}`;
    }

    const dayIdx = buildDayIndex(appState);

    // 4×3 Month Selector Grid for monthViewYear
    const monthTilesHtml = MONTH_NAMES.map((mName, idx) => {
      const mNum = idx + 1;
      const daysInM = new Date(ctx.monthViewYear, mNum, 0).getDate();
      let mMs = 0;
      for (let d = 1; d <= daysInM; d++) {
        mMs += (dayIdx[makeKey(ctx.monthViewYear, mNum, d)]?.totalMs || 0);
      }
      const mKey = `${ctx.monthViewYear}-${pad2(mNum)}`;
      const lvl = heatLevel(mMs, [1, 40, 100, 180, 260]);
      const isSel = mKey === ctx.selectedMonthKey;
      return `
        <button class="sel-tile month-tile heat-${lvl} ${isSel ? 'selected' : ''}" data-month-key="${mKey}">
          <span class="sel-tile-label">${mName}</span>
          <span class="sel-tile-val tabular">${mMs > 0 ? fmtHMS(mMs) : ''}</span>
        </button>
      `;
    }).join('');

    const [selY, selM] = ctx.selectedMonthKey.split('-').map(Number);
    const daysInSel = new Date(selY, selM, 0).getDate();
    const selKeys = [...Array(daysInSel).keys()].map((i) => makeKey(selY, selM, i + 1));
    const selRecs = selKeys.map((k) => dayIdx[k] || getEmptyRec(k));
    const dayLabels = selKeys.map((_, i) => `${selM}/${i + 1}`);
    const shortNums = selKeys.map((_, i) => String(i + 1));

    // Current month for comparison
    const curMonthRecs = [...Array(daysInSel).keys()].map((i) => {
      const k = makeKey(todayP.y, todayP.m, i + 1);
      return dayIdx[k] || getEmptyRec(k);
    });
    const upToIdx = Math.min(daysInSel - 1, todayP.d - 1);

    container.innerHTML = `
      <div class="day-dashboard-grid">
        <div class="day-col-left">
          <div class="hairline-panel">
            <div class="cal-header">
              <button class="cal-nav-btn" data-y-nav="-1">&lt;</button>
              <span class="cal-month-label">${ctx.monthViewYear}</span>
              <button class="cal-nav-btn" data-y-nav="1">&gt;</button>
            </div>
            <div class="month-sel-grid">${monthTilesHtml}</div>
          </div>
          ${renderStartEndBarPanel(selRecs, dayLabels, resetH)}
          ${renderSubjectDonutPanel('Ratio by subject', selRecs, appState)}
          ${renderCumulativeAreaPanel('Cumulative study time', selRecs, shortNums, appState)}
        </div>

        <div class="day-col-right">
          ${renderMacroSummaryPanel(
            `${MONTH_NAMES[selM - 1]} ${selY}`, selRecs, curMonthRecs,
            MONTH_NAMES[selM - 1], 'This mo', upToIdx, `day ${todayP.d}`,
            ['1', String(Math.floor(daysInSel / 2)), String(daysInSel)]
          )}
          ${renderConsistencyScatterPanel('Study start/end time distribution', selRecs, resetH)}
          ${renderStackedSubjectBarsPanel('Study time by subject', selRecs, dayLabels, appState)}
          ${renderStudyBreakDonutPanel(selRecs, ctx.showMonthBreakTags, 'btn-month-break-tags')}
        </div>
      </div>
    `;

    container.querySelectorAll('[data-y-nav]').forEach((btn) => {
      btn.addEventListener('click', () => {
        ctx.monthViewYear += parseInt(btn.dataset.yNav, 10);
        renderMonth(container, appState);
      });
    });

    container.querySelectorAll('[data-month-key]').forEach((btn) => {
      btn.addEventListener('click', () => {
        ctx.selectedMonthKey = btn.dataset.monthKey;
        renderMonth(container, appState);
      });
    });

    const bt = container.querySelector('#btn-month-break-tags');
    if (bt) bt.addEventListener('click', () => {
      ctx.showMonthBreakTags = !ctx.showMonthBreakTags;
      renderMonth(container, appState);
    });
  }

  // ==================== PERIOD VIEW (12-MONTH MACRO) ====================
  function buildPeriodKeys(todayKey, rangeCode) {
    const daysMap = { '12m': 365, '6m': 182, '3m': 90, '30d': 30 };
    const totalDays = daysMap[rangeCode] || 365;
    const keys = [];
    for (let i = totalDays - 1; i >= 0; i--) {
      keys.push(addDaysKey(todayKey, -i));
    }
    return keys;
  }

  // Exact YPT 14-column multi-month compact heatmap matrix
  function renderMultiMonthHeatmap(periodKeys, dayIdx, todayKey) {
    const startP = parseKey(periodKeys[0]);
    const endP = parseKey(periodKeys[periodKeys.length - 1]);

    // Group months spanning startP .. endP
    const months = [];
    let cy = startP.y, cm = startP.m;
    while (cy < endP.y || (cy === endP.y && cm <= endP.m)) {
      months.push({ y: cy, m: cm });
      cm++;
      if (cm > 12) { cm = 1; cy++; }
    }

    const startSet = new Set(periodKeys);
    const monthBlocks = months.map(({ y, m }) => {
      const daysInM = new Date(y, m, 0).getDate();
      const firstDow = (new Date(y, m - 1, 1).getDay() + 6) % 7; // 0..6
      let mTotal = 0, mActive = 0;
      const cells = [];

      // Leading blanks to align day 1 to weekday column
      for (let b = 0; b < firstDow; b++) cells.push('<span class="pm-cell pm-blank"></span>');

      for (let d = 1; d <= daysInM; d++) {
        const k = makeKey(y, m, d);
        const inRange = startSet.has(k);
        const ms = inRange ? (dayIdx[k]?.totalMs || 0) : 0;
        if (ms > 0) { mTotal += ms; mActive++; }
        const lvl = inRange ? heatLevel(ms, [0.01, 3, 6, 9, 12]) : -1;
        const isToday = k === todayKey;
        const isSel = k === ctx.selectedPeriodDay;
        if (!inRange) {
          cells.push(`<span class="pm-cell pm-out">${d}</span>`);
        } else {
          cells.push(`<button class="pm-cell heat-${lvl} ${isToday ? 'today' : ''} ${isSel ? 'selected' : ''}" data-pday="${k}">${d}</button>`);
        }
      }

      const avgMs = mActive > 0 ? mTotal / mActive : 0;
      const footer = mTotal > 0
        ? `<div class="pm-month-foot tabular">Average ${fmtCompact(avgMs)}, total ${fmtCompact(mTotal)}</div>`
        : '';

      return `
        <div class="pm-month-row">
          <div class="pm-month-num">${m}</div>
          <div class="pm-month-body">
            <div class="pm-grid-14">${cells.join('')}</div>
            ${footer}
          </div>
        </div>
      `;
    }).join('');

    let selectedInfo = '';
    if (ctx.selectedPeriodDay) {
      const rec = dayIdx[ctx.selectedPeriodDay] || getEmptyRec(ctx.selectedPeriodDay);
      selectedInfo = `
        <div class="pm-selected-strip">
          <span class="tabular">${ctx.selectedPeriodDay} · ${fmtHMS(rec.totalMs)}</span>
          <button class="text-action muted" id="btn-pday-clear">×</button>
        </div>
      `;
    }

    return `
      <div class="hairline-panel pm-heatmap-panel">
        <div class="pm-head-14">
          <span></span>
          <div class="pm-grid-14 pm-wd-labels">
            <span>M</span><span>T</span><span>W</span><span>T</span><span>F</span><span>S</span><span>S</span>
            <span>M</span><span>T</span><span>W</span><span>T</span><span>F</span><span>S</span><span>S</span>
          </div>
        </div>
        <div class="pm-months-scroll">${monthBlocks}</div>
        ${selectedInfo}
      </div>
    `;
  }

  // Avg focus time per weekday (Mon-Sun vertical bars matching 1000058075.jpg)
  function renderWeekdayAvgPanel(recs) {
    const sums = new Array(7).fill(0);
    const counts = new Array(7).fill(0);
    for (const r of recs) {
      const dow = (dateFromKey(r.key).getDay() + 6) % 7;
      sums[dow] += r.totalMs;
      counts[dow] += 1;
    }
    const avgs = sums.map((s, i) => (counts[i] > 0 ? s / counts[i] : 0));
    const maxAvg = Math.max(60000, ...avgs);

    const W = 320, H = 128, padT = 18, padB = 20, padL = 8, padR = 8;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const slotW = plotW / 7;
    const barW = slotW * 0.78;

    const bars = avgs.map((ms, i) => {
      const cx = padL + (i + 0.5) * slotW;
      const bh = (ms / maxAvg) * plotH;
      const by = padT + plotH - bh;
      const intensity = 0.28 + 0.72 * (ms / maxAvg);
      return `
        <rect x="${(cx - barW / 2).toFixed(1)}" y="${by.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" fill="rgba(255,255,255,${ms > 0 ? intensity.toFixed(2) : '0.08'})"/>
        <text x="${cx.toFixed(1)}" y="${Math.max(11, by - 4).toFixed(1)}" text-anchor="middle" fill="#9E9E9E" font-size="8.5">${fmtHM(ms)}</text>
        <text x="${cx.toFixed(1)}" y="${H - 4}" text-anchor="middle" fill="#707070" font-size="9">${WEEKDAYS[i]}</text>
      `;
    }).join('');

    return `
      <div class="hairline-panel">
        <div class="panel-title">Avg. focus time per day</div>
        <svg viewBox="0 0 ${W} ${H}" class="macro-svg">
          <line x1="${padL}" y1="${padT + plotH}" x2="${W - padR}" y2="${padT + plotH}" stroke="rgba(255,255,255,0.16)" stroke-width="1"/>
          ${bars}
        </svg>
      </div>
    `;
  }

  // Start/End per weekday dot-and-dashed-line chart (matching 1000058075.jpg bottom-left)
  function renderWeekdayStartEndPanel(recs, resetHour) {
    const startSums = new Array(7).fill(0);
    const endSums = new Array(7).fill(0);
    const cnts = new Array(7).fill(0);
    for (const r of recs) {
      if (r.totalMs > 0 && r.firstOffH !== null) {
        const dow = (dateFromKey(r.key).getDay() + 6) % 7;
        startSums[dow] += r.firstOffH;
        endSums[dow] += r.lastOffH;
        cnts[dow]++;
      }
    }

    const W = 320, H = 134, padT = 16, padB = 20, padL = 16, padR = 16;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const slotW = plotW / 7;

    const sPts = [], ePts = [];
    for (let i = 0; i < 7; i++) {
      if (cnts[i] > 0) {
        const cx = padL + (i + 0.5) * slotW;
        const avgS = startSums[i] / cnts[i];
        const avgE = endSums[i] / cnts[i];
        sPts.push({ x: cx, y: padT + plotH - (avgS / 24) * plotH, offH: avgS });
        ePts.push({ x: cx, y: padT + plotH - (avgE / 24) * plotH, offH: avgE });
      }
    }

    const pathOf = (pts, stroke) => pts.length < 2 ? '' :
      `<path d="${pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ')}" fill="none" stroke="${stroke}" stroke-width="1" stroke-dasharray="2,3"/>`;

    const dotsOf = (pts, fill, dy) => pts.map((p) => `
      <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="2.6" fill="${fill}"/>
      <text x="${p.x.toFixed(1)}" y="${(p.y + dy).toFixed(1)}" text-anchor="middle" fill="#8A8A8A" font-size="7.5">${fmtOffset24(p.offH, resetHour)}</text>
    `).join('');

    const labels = WEEKDAYS.map((w, i) =>
      `<text x="${(padL + (i + 0.5) * slotW).toFixed(1)}" y="${H - 4}" text-anchor="middle" fill="#707070" font-size="9">${w}</text>`
    ).join('');

    return `
      <div class="hairline-panel">
        <div class="panel-title">Start/end per day</div>
        <svg viewBox="0 0 ${W} ${H}" class="macro-svg">
          <line x1="${padL}" y1="${padT + plotH}" x2="${W - padR}" y2="${padT + plotH}" stroke="rgba(255,255,255,0.16)" stroke-width="1"/>
          ${pathOf(ePts, 'rgba(255,255,255,0.35)')}
          ${pathOf(sPts, 'rgba(255,255,255,0.2)')}
          ${dotsOf(ePts, '#FFFFFF', -6)}
          ${dotsOf(sPts, '#7A7A7A', 11)}
          ${labels}
        </svg>
      </div>
    `;
  }

  // 24-Hour Smooth Focus Curve (exact YPT 'Total focus time (min)' shape in 1000058075.jpg)
  function renderHourlyFocusCurvePanel(recs, resetHour) {
    const hourlyMin = new Array(24).fill(0);
    for (const r of recs) {
      for (let h = 0; h < 24; h++) hourlyMin[h] += r.hourlyMs[h] / 60000;
    }
    const maxMin = Math.max(10, ...hourlyMin);
    const W = 320, H = 128, padT = 12, padB = 20, padL = 8, padR = 8;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    const pts = hourlyMin.map((v, i) => ({
      x: padL + (i / 23) * plotW,
      y: padT + plotH - (v / maxMin) * plotH
    }));

    // Smooth cubic Catmull-Rom / midpoint Bezier curve
    let lineD = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i], p1 = pts[i + 1];
      const mx = ((p0.x + p1.x) / 2).toFixed(1);
      lineD += ` C ${mx} ${p0.y.toFixed(1)}, ${mx} ${p1.y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
    }
    const areaD = `${lineD} L ${pts[23].x.toFixed(1)} ${(padT + plotH).toFixed(1)} L ${pts[0].x.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`;

    const hourTicks = [];
    for (let i = 0; i < 24; i += 2) {
      const hr = (resetHour + i) % 24;
      hourTicks.push(`<text x="${pts[i].x.toFixed(1)}" y="${H - 4}" text-anchor="middle" fill="#707070" font-size="7.5">${hr}</text>`);
    }

    return `
      <div class="hairline-panel">
        <div class="panel-title">Total focus time (min)</div>
        <svg viewBox="0 0 ${W} ${H}" class="macro-svg">
          <defs>
            <linearGradient id="focusAreaGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.34"/>
              <stop offset="100%" stop-color="#FFFFFF" stop-opacity="0.03"/>
            </linearGradient>
          </defs>
          <path d="${areaD}" fill="url(#focusAreaGrad)"/>
          <path d="${lineD}" fill="none" stroke="#FFFFFF" stroke-width="1.4"/>
          <line x1="${padL}" y1="${padT + plotH}" x2="${W - padR}" y2="${padT + plotH}" stroke="rgba(255,255,255,0.16)" stroke-width="1"/>
          ${hourTicks.join('')}
        </svg>
      </div>
    `;
  }

  function renderPeriod(container, appState) {
    const resetH = appState.settings.dayResetHour;
    const todayKey = FocusDB.getStudyDateKey(Date.now(), resetH);
    const periodKeys = buildPeriodKeys(todayKey, ctx.periodRange);
    const dayIdx = buildDayIndex(appState, ctx.periodSubject);
    const periodRecs = periodKeys.map((k) => dayIdx[k] || getEmptyRec(k));

    const totalMs = periodRecs.reduce((a, r) => a + r.totalMs, 0);
    const activeDays = periodRecs.filter((r) => r.totalMs > 0).length;
    const dailyAvgMs = activeDays > 0 ? totalMs / activeDays : 0;

    const pStart = parseKey(periodKeys[0]);
    const pEnd = parseKey(periodKeys[periodKeys.length - 1]);
    const rangeSub = `${pStart.m}/${pStart.d}/${pStart.y} ~ ${pEnd.m}/${pEnd.d}/${pEnd.y} (${periodKeys.length}d)`;

    // Last 30 days for daily subject bar readability
    const barRecs = periodRecs.slice(-30);
    const barLabels = barRecs.map((r) => { const p = parseKey(r.key); return `${p.m}/${p.d}`; });

    // Downsample cumulative area to max 60 points for smooth fast SVG
    const step = Math.max(1, Math.floor(periodRecs.length / 60));
    const cumRecs = [];
    const cumLabels = [];
    for (let i = 0; i < periodRecs.length; i += step) {
      const slice = periodRecs.slice(i, i + step);
      const merged = getEmptyRec(slice[slice.length - 1].key);
      for (const r of slice) {
        merged.totalMs += r.totalMs;
        for (const [sid, ms] of Object.entries(r.bySubj)) {
          merged.bySubj[sid] = (merged.bySubj[sid] || 0) + ms;
        }
      }
      cumRecs.push(merged);
      const p = parseKey(merged.key);
      cumLabels.push(`${p.m}/${p.d}`);
    }

    const subjOptions = [
      `<option value="all" ${ctx.periodSubject === 'all' ? 'selected' : ''}>All</option>`,
      ...appState.subjects.map((s) =>
        `<option value="${s.id}" ${ctx.periodSubject === s.id ? 'selected' : ''}>${escapeHtml(s.name)}</option>`
      )
    ].join('');

    container.innerHTML = `
      <div class="day-dashboard-grid">
        <div class="day-col-left">
          <div class="hairline-panel period-filter-panel">
            <select class="period-select" id="sel-period-range">
              <option value="12m" ${ctx.periodRange === '12m' ? 'selected' : ''}>Last 12 months</option>
              <option value="6m" ${ctx.periodRange === '6m' ? 'selected' : ''}>Last 6 months</option>
              <option value="3m" ${ctx.periodRange === '3m' ? 'selected' : ''}>Last 3 months</option>
              <option value="30d" ${ctx.periodRange === '30d' ? 'selected' : ''}>Last 30 days</option>
            </select>
            <div class="muted-xs tabular" style="margin-top:4px">${rangeSub}</div>
          </div>

          ${renderMultiMonthHeatmap(periodKeys, dayIdx, todayKey)}
          ${renderWeekdayAvgPanel(periodRecs)}
          ${renderWeekdayStartEndPanel(periodRecs, resetH)}
        </div>

        <div class="day-col-right">
          <div class="hairline-panel period-subj-bar">
            <span class="settings-key">Subjects</span>
            <select class="embedded-select" id="sel-period-subj">${subjOptions}</select>
          </div>

          <div class="hairline-panel">
            <div class="summary-metrics-grid" style="margin-bottom:0">
              <div class="sum-metric">
                <div class="sum-label">Total time</div>
                <div class="sum-val tabular">${fmtHMS(totalMs)}</div>
                <div class="muted-xs" style="margin-top:3px">${activeDays} active ${activeDays === 1 ? 'day' : 'days'}</div>
              </div>
              <div class="sum-metric">
                <div class="sum-label">Daily average</div>
                <div class="sum-val tabular">${fmtHMS(dailyAvgMs)}</div>
                <div class="muted-xs" style="margin-top:3px">on studied days</div>
              </div>
            </div>
          </div>

          ${renderSubjectDonutPanel('Subject ratio', periodRecs, appState)}
          ${renderStackedSubjectBarsPanel('Subject time per day', barRecs, barLabels, appState, true)}
          ${renderCumulativeAreaPanel('Cumulative time by subject', cumRecs, cumLabels, appState)}
          ${renderHourlyFocusCurvePanel(periodRecs, resetH)}
          ${renderConsistencyScatterPanel('Consistency', periodRecs, resetH)}
        </div>
      </div>
    `;

    container.querySelector('#sel-period-range').addEventListener('change', (e) => {
      ctx.periodRange = e.target.value;
      renderPeriod(container, appState);
    });
    container.querySelector('#sel-period-subj').addEventListener('change', (e) => {
      ctx.periodSubject = e.target.value;
      renderPeriod(container, appState);
    });
    container.querySelectorAll('[data-pday]').forEach((btn) => {
      btn.addEventListener('click', () => {
        ctx.selectedPeriodDay = btn.dataset.pday;
        renderPeriod(container, appState);
      });
    });
    const clr = container.querySelector('#btn-pday-clear');
    if (clr) clr.addEventListener('click', () => {
      ctx.selectedPeriodDay = null;
      renderPeriod(container, appState);
    });
  }

  return { renderWeek, renderMonth, renderPeriod };
})();
