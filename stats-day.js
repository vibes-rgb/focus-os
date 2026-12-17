window.FocusStatsDay = (() => {
  const MONTH_NAMES = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const DAY_NAMES = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];

  let ctx = {
    selectedDateKey: null,
    viewYear: null,
    viewMonth: null,
    showBreakTags: false,
    modalMode: 'study', // 'study' | 'break'
    editingItem: null   // { type: 'session'|'break'|'gap', id?, startTime, endTime, subjectId?, tag? }
  };

  function pad2(n) { return String(n).padStart(2, '0'); }

  function parseKey(key) {
    const [y, m, d] = key.split('-').map(Number);
    return { y, m, d };
  }

  function makeKey(y, m, d) {
    return `${y}-${pad2(m)}-${pad2(d)}`;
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

  function fmtDurCompact(ms) {
    const sec = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    if (h > 0) return `${h}h ${m}m`;
    if (m > 0) return `${m}m ${s}s`;
    return `${s}s`;
  }

  function fmtClock(ms) {
    const d = new Date(ms);
    const h = d.getHours();
    const m = d.getMinutes();
    const ap = h < 12 ? 'AM' : 'PM';
    const h12 = h % 12 || 12;
    return `${ap} ${h12}:${pad2(m)}`;
  }

  function toLocalInput(ms) {
    const d = new Date(ms);
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }

  function getClippedEntries(list, winStart, winEnd) {
    const out = [];
    for (const item of list) {
      const s = Math.max(item.startTime, winStart);
      const e = Math.min(item.endTime, winEnd);
      if (e > s) out.push({ ...item, startTime: s, endTime: e, durationMs: e - s });
    }
    return out.sort((a, b) => a.startTime - b.startTime);
  }

  function buildDailyTotalsMap(sessions, running, resetHour) {
    const map = {};
    const addSpan = (sMs, eMs) => {
      if (eMs <= sMs) return;
      let cursor = sMs;
      while (cursor < eMs) {
        const key = FocusDB.getStudyDateKey(cursor, resetHour);
        const { end } = getDayWindow(key, resetHour);
        const chunkEnd = Math.min(eMs, end);
        map[key] = (map[key] || 0) + (chunkEnd - cursor);
        cursor = chunkEnd;
      }
    };
    for (const s of sessions) addSpan(s.startTime, s.endTime);
    if (running && running.pomoPhase !== 'break') {
      addSpan(running.startTime, Date.now());
    }
    return map;
  }

  function getHeatLevel(ms) {
    const h = ms / 3600000;
    if (h >= 12) return 5;
    if (h >= 9)  return 4;
    if (h >= 6)  return 3;
    if (h >= 3)  return 2;
    if (h > 0)   return 1;
    return 0;
  }

  function renderCalendarHtml(dailyMap, todayKey) {
    const y = ctx.viewYear;
    const m = ctx.viewMonth;
    const firstDow = (new Date(y, m - 1, 1).getDay() + 6) % 7;
    const daysInMonth = new Date(y, m, 0).getDate();
    const prevMonthDays = new Date(y, m - 1, 0).getDate();

    let monthTotalMs = 0;
    for (let d = 1; d <= daysInMonth; d++) {
      monthTotalMs += dailyMap[makeKey(y, m, d)] || 0;
    }

    const cells = [];
    for (let i = firstDow - 1; i >= 0; i--) {
      cells.push(`<div class="cal-cell cal-other"><span class="cal-num">${prevMonthDays - i}</span></div>`);
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const key = makeKey(y, m, d);
      const ms = dailyMap[key] || 0;
      const lvl = getHeatLevel(ms);
      const isSel = key === ctx.selectedDateKey;
      const isToday = key === todayKey;
      cells.push(`
        <button class="cal-cell heat-${lvl} ${isSel ? 'selected' : ''} ${isToday ? 'today' : ''}" data-cal-key="${key}">
          <span class="cal-num">${d}</span>
          <span class="cal-hrs tabular">${ms > 0 ? fmtHM(ms) : ''}</span>
        </button>
      `);
    }
    const totalCells = Math.ceil(cells.length / 7) * 7;
    let nextD = 1;
    while (cells.length < totalCells) {
      cells.push(`<div class="cal-cell cal-other"><span class="cal-num">${nextD++}</span></div>`);
    }

    const totalH = Math.floor(monthTotalMs / 3600000);
    const totalM = Math.floor((monthTotalMs % 3600000) / 60000);

    return `
      <div class="hairline-panel day-cal-panel">
        <div class="cal-header">
          <button class="cal-nav-btn" data-cal-nav="-1">&lt;</button>
          <span class="cal-month-label">${MONTH_NAMES[m - 1]} ${y}</span>
          <button class="cal-nav-btn" data-cal-nav="1">&gt;</button>
        </div>
        <div class="cal-weekdays">
          <span>Mon</span><span>Tue</span><span>Wed</span><span>Thu</span><span>Fri</span><span>Sat</span><span>Sun</span>
        </div>
        <div class="cal-grid">${cells.join('')}</div>
        <div class="cal-footer">
          <div class="cal-legend">
            <span class="heat-chip heat-1">0+</span>
            <span class="heat-chip heat-2">3+</span>
            <span class="heat-chip heat-3">6+</span>
            <span class="heat-chip heat-4">9+</span>
            <span class="heat-chip heat-5">12+</span>
          </div>
          <span class="muted-xs tabular">${MONTH_NAMES[m - 1]}: ${totalH}H ${pad2(totalM)}M</span>
        </div>
      </div>
    `;
  }

  function computeCumulativeCurve(entries, winStart, bins = 24) {
    const binMs = 86400000 / bins;
    const perBin = new Array(bins).fill(0);
    for (const s of entries) {
      let c = s.startTime;
      while (c < s.endTime) {
        const idx = Math.min(bins - 1, Math.max(0, Math.floor((c - winStart) / binMs)));
        const binEnd = winStart + (idx + 1) * binMs;
        const stepEnd = Math.min(s.endTime, binEnd);
        perBin[idx] += stepEnd - c;
        c = stepEnd;
      }
    }
    const cum = [];
    let acc = 0;
    for (let i = 0; i < bins; i++) {
      acc += perBin[i];
      cum.push(acc);
    }
    return cum;
  }

  function sumStudiedUpTo(entries, cutoffMs) {
    let total = 0;
    for (const s of entries) {
      if (s.startTime < cutoffMs) {
        total += Math.min(s.endTime, cutoffMs) - s.startTime;
      }
    }
    return total;
  }

  function buildStepChartHtml(selCum, compPts, dotPt, maxVal, axisLabels, splitXPct = null) {
    const headRoom = 96;
    const yPct = (v) => Math.min(headRoom, Math.max(0, (v / maxVal) * headRoom));

    const n = Math.max(1, selCum.length);
    const stepW = 100 / n;
    let areaD = 'M 0 100';
    for (let i = 0; i < n; i++) {
      const x1 = (i * stepW).toFixed(3);
      const x2 = ((i + 1) * stepW).toFixed(3);
      const py = (100 - yPct(selCum[i])).toFixed(2);
      areaD += ` L ${x1} ${py} L ${x2} ${py}`;
    }
    areaD += ' L 100 100 Z';

    const clipId = `stepClip_${Math.random().toString(36).slice(2, 8)}`;
    const hasSplit = splitXPct !== null && splitXPct > 0 && splitXPct < 100;

    let lineD = '';
    if (compPts.length >= 2) {
      lineD = compPts.map((p, i) => {
        const x = p.xPct.toFixed(2);
        const y = (100 - yPct(p.val)).toFixed(2);
        return `${i === 0 ? 'M' : 'L'} ${x} ${y}`;
      }).join(' ');
    }

    const dotHtml = dotPt
      ? `<span class="step-dot-ring" style="left:${dotPt.xPct.toFixed(2)}%;bottom:${yPct(dotPt.val).toFixed(2)}%"></span>`
      : '';

    return `
      <div class="step-plot">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" shape-rendering="crispEdges" class="step-bars-svg">
          ${hasSplit ? `
            <defs>
              <clipPath id="${clipId}_l"><rect x="0" y="0" width="${splitXPct.toFixed(2)}" height="100"/></clipPath>
              <clipPath id="${clipId}_r"><rect x="${splitXPct.toFixed(2)}" y="0" width="${(100 - splitXPct).toFixed(2)}" height="100"/></clipPath>
            </defs>
            <path d="${areaD}" fill="#B8B8B8" clip-path="url(#${clipId}_l)"/>
            <path d="${areaD}" fill="#DCDCDC" clip-path="url(#${clipId}_r)"/>
          ` : `
            <path d="${areaD}" fill="#D4D4D4"/>
          `}
        </svg>
        <div class="step-baseline"></div>
        ${lineD ? `
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" class="step-line-svg">
            <path d="${lineD}" fill="none" stroke="#000000" stroke-width="6.5" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/>
            <path d="${lineD}" fill="none" stroke="#FFFFFF" stroke-width="3.2" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/>
          </svg>
        ` : ''}
        ${dotHtml}
      </div>
      <div class="step-axis">
        ${axisLabels.map((l) => `<span>${l}</span>`).join('')}
      </div>
    `;
  }

  function renderSummaryHtml(appState, daySessions, winStart, winEnd, todayKey) {
    const resetH = appState.settings.dayResetHour;
    const { y, m, d } = parseKey(ctx.selectedDateKey);
    const dateObj = new Date(y, m - 1, d);
    const titleStr = `${DAY_NAMES[dateObj.getDay()]}, ${MONTH_NAMES[m - 1]} ${d}`;

    let totalMs = 0;
    let maxFocusMs = 0;
    for (const s of daySessions) {
      totalMs += s.durationMs;
      if (s.durationMs > maxFocusMs) maxFocusMs = s.durationMs;
    }

    const startLabel = daySessions.length ? fmtClock(daySessions[0].startTime) : '—';
    const endLabel = daySessions.length ? fmtClock(daySessions[daySessions.length - 1].endTime) : '—';

    // Exact 24 hourly steps matching YPT's chunky staircase
    const bins = 24;
    const selCum = computeCumulativeCurve(daySessions, winStart, bins);

    let compLabel = 'Today';
    const now = Date.now();
    const todayWin = getDayWindow(todayKey, resetH);
    const nowOffMs = Math.min(86400000, Math.max(0, now - todayWin.start));
    const nowOffH = nowOffMs / 3600000;
    const nowXPct = (nowOffMs / 86400000) * 100;

    let compPts = [];
    let dotPt = null;
    let compareAtNow = 0;
    let maxCompVal = 0;

    if (ctx.selectedDateKey !== todayKey) {
      const todayAll = [...appState.sessions];
      if (appState.running && appState.running.pomoPhase !== 'break') {
        todayAll.push({ startTime: appState.running.startTime, endTime: now });
      }
      const todayEntries = getClippedEntries(todayAll, todayWin.start, todayWin.end);
      const todayCum = computeCumulativeCurve(todayEntries, todayWin.start, bins);

      compPts.push({ xPct: 0, val: 0 });
      const fullHours = Math.floor(nowOffH);
      for (let h = 1; h <= fullHours; h++) {
        compPts.push({ xPct: (h / 24) * 100, val: todayCum[h - 1] });
      }
      const todayExact = sumStudiedUpTo(todayEntries, todayWin.start + nowOffMs);
      const selExact = sumStudiedUpTo(daySessions, winStart + nowOffMs);
      if (nowOffMs > fullHours * 3600000 || compPts.length === 1) {
        compPts.push({ xPct: nowXPct, val: todayExact });
      }
      dotPt = { xPct: nowXPct, val: todayExact };
      maxCompVal = todayExact;
      compareAtNow = todayExact - selExact;
    } else {
      compLabel = '7d avg';
      let activeDays = 0;
      const sumBins = new Array(bins).fill(0);
      let avgAtNow = 0;
      for (let back = 1; back <= 7; back++) {
        const pWinStart = winStart - back * 86400000;
        const pEntries = getClippedEntries(appState.sessions, pWinStart, pWinStart + 86400000);
        if (pEntries.length > 0) {
          activeDays++;
          const c = computeCumulativeCurve(pEntries, pWinStart, bins);
          for (let i = 0; i < bins; i++) sumBins[i] += c[i];
          avgAtNow += sumStudiedUpTo(pEntries, pWinStart + nowOffMs);
        }
      }
      const avgCum = activeDays > 0 ? sumBins.map((v) => v / activeDays) : new Array(bins).fill(0);
      avgAtNow = activeDays > 0 ? avgAtNow / activeDays : 0;

      compPts.push({ xPct: 0, val: 0 });
      const fullHours = Math.floor(nowOffH);
      for (let h = 1; h <= fullHours; h++) {
        compPts.push({ xPct: (h / 24) * 100, val: avgCum[h - 1] });
      }
      if (nowOffMs > fullHours * 3600000 || compPts.length === 1) {
        compPts.push({ xPct: nowXPct, val: avgAtNow });
      }
      dotPt = { xPct: nowXPct, val: avgAtNow };
      maxCompVal = Math.max(avgAtNow, avgCum[Math.min(23, fullHours)]);
      compareAtNow = sumStudiedUpTo(daySessions, winStart + nowOffMs) - avgAtNow;
    }

    const maxVal = Math.max(3600000, selCum[bins - 1], maxCompVal);
    const sign = compareAtNow >= 0 ? '+' : '-';
    const midHour = (resetH + 12) % 24;
    const hrLabel = (h) => `${h}:00`;
    const curHourLabel = fmtClock(now);

    return `
      <div class="hairline-panel day-summary-panel">
        <div class="summary-date-title">${titleStr}</div>
        <div class="summary-metrics-grid">
          <div class="sum-metric">
            <div class="sum-label">Total study time</div>
            <div class="sum-val tabular">${fmtHMS(totalMs)}</div>
          </div>
          <div class="sum-metric">
            <div class="sum-label">Max focus time</div>
            <div class="sum-val tabular">${fmtHMS(maxFocusMs)}</div>
          </div>
          <div class="sum-metric">
            <div class="sum-label">Start time</div>
            <div class="sum-val tabular">${startLabel}</div>
          </div>
          <div class="sum-metric">
            <div class="sum-label">End time</div>
            <div class="sum-val tabular">${endLabel}</div>
          </div>
        </div>

        <div class="step-chart-row">
          <div class="step-meta">
            <div class="step-upto">Up to ${curHourLabel}</div>
            <div class="step-delta tabular">${sign}${fmtHMS(Math.abs(compareAtNow))}</div>
            <div class="step-legend">
              <div class="step-leg-row"><span>${compLabel}</span><span class="leg-line-dot"></span></div>
              <div class="step-leg-row"><span>${m}/${d}</span><span class="leg-box"></span></div>
            </div>
          </div>
          <div class="step-svg-wrap">
            ${buildStepChartHtml(selCum, compPts, dotPt, maxVal, [hrLabel(resetH), hrLabel(midHour), hrLabel(resetH)], nowXPct)}
          </div>
        </div>
      </div>
    `;
  }

  function renderTimetableHtml(appState, daySessions, winStart) {
    const resetH = appState.settings.dayResetHour;
    const { y, m, d } = parseKey(ctx.selectedDateKey);
    const dateObj = new Date(y, m - 1, d);
    const fullDate = `${DAY_NAMES[dateObj.getDay()]}, ${MONTH_NAMES[m - 1]} ${d}, ${y}`;

    const totalMs = daySessions.reduce((a, s) => a + s.durationMs, 0);
    const subjMap = Object.fromEntries(appState.subjects.map((s) => [s.id, s]));

    const rowsHtml = [];
    for (let hr = 0; hr < 24; hr++) {
      const displayHour = ((resetH + hr) % 12) || 12;
      const rowStart = winStart + hr * 3600000;
      const cellsHtml = [];

      for (let col = 0; col < 6; col++) {
        const cellStart = rowStart + col * 600000;
        const cellEnd = cellStart + 600000;
        const segs = [];

        for (const s of daySessions) {
          const ovS = Math.max(s.startTime, cellStart);
          const ovE = Math.min(s.endTime, cellEnd);
          if (ovE > ovS) {
            const leftPct = ((ovS - cellStart) / 600000) * 100;
            const widthPct = ((ovE - ovS) / 600000) * 100;
            const color = subjMap[s.subjectId]?.color || '#FFFFFF';
            segs.push(`<div class="tt-fill" style="left:${leftPct.toFixed(1)}%;width:${Math.max(widthPct, 4).toFixed(1)}%;background:${color}"></div>`);
          }
        }
        cellsHtml.push(`<div class="tt-cell">${segs.join('')}</div>`);
      }

      rowsHtml.push(`
        <div class="tt-row">
          <span class="tt-hr tabular">${displayHour}</span>
          <div class="tt-cells">${cellsHtml.join('')}</div>
        </div>
      `);
    }

    return `
      <div class="hairline-panel day-timetable-panel">
        <div class="tt-panel-title">${fullDate}</div>
        <div class="tt-split">
          <div class="tt-icon-col">
            <div class="tt-icon-svg">${FocusIcons.renderStudyIcon(totalMs / 1000)}</div>
            <div class="tt-total-time tabular">${fmtHMS(totalMs)}</div>
            <div class="muted-xs">${FocusIcons.getStudyTier(totalMs / 1000).label}</div>
          </div>
          <div class="tt-grid-col">
            ${rowsHtml.join('')}
          </div>
        </div>
      </div>
    `;
  }

  function buildThickDonutSvg(slices, monochrome) {
    const size = 124;
    const cx = 62, cy = 62, r = 40, strokeW = 24;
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

    const monoShades = ['#FFFFFF', '#9E9E9E', '#595959', '#333333', '#CFCFCF'];
    let offset = 0;
    let arcs = '';
    let labels = '';

    slices.forEach((sl, idx) => {
      if (sl.value <= 0) return;
      const frac = sl.value / total;
      const len = frac * circ;
      const color = monochrome ? (sl.monoColor || monoShades[idx % monoShades.length]) : sl.color;

      arcs += `
        <circle cx="${cx}" cy="${cy}" r="${r}" fill="none"
          stroke="${color}" stroke-width="${strokeW}"
          stroke-dasharray="${len.toFixed(2)} ${(circ - len).toFixed(2)}"
          stroke-dashoffset="${(-offset).toFixed(2)}"
          transform="rotate(-90 ${cx} ${cy})"/>
      `;

      const pct = Math.round(frac * 100);
      if (pct >= 9) {
        const midAngle = ((offset + len / 2) / circ) * 2 * Math.PI - Math.PI / 2;
        const lx = cx + r * Math.cos(midAngle);
        const ly = cy + r * Math.sin(midAngle) + 3.5;
        const isLight = color.toUpperCase() === '#FFFFFF' || color.toUpperCase() === '#CFCFCF' || color.toUpperCase() === '#F2C94C';
        labels += `<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="middle" fill="${isLight ? '#000000' : '#FFFFFF'}" font-size="9.5" font-weight="500">${pct}%</text>`;
      }
      offset += len;
    });

    return `<svg viewBox="0 0 ${size} ${size}" class="donut-svg">${arcs}${labels}</svg>`;
  }

  function renderDonutsHtml(appState, daySessions, dayBreaks) {
    const mono = Boolean(appState.settings.monochrome);
    const subjTotals = {};
    let studyMs = 0;

    for (const s of daySessions) {
      subjTotals[s.subjectId] = (subjTotals[s.subjectId] || 0) + s.durationMs;
      studyMs += s.durationMs;
    }

    const subjSlices = appState.subjects
      .map((s) => ({
        name: s.name,
        color: s.color,
        value: subjTotals[s.id] || 0
      }))
      .sort((a, b) => b.value - a.value);

    const subjLegendHtml = subjSlices.map((sl, i) => {
      const pct = studyMs > 0 ? Math.round((sl.value / studyMs) * 100) : 0;
      const monoShades = ['#FFFFFF', '#9E9E9E', '#595959', '#333333'];
      const barCol = mono ? monoShades[i % monoShades.length] : sl.color;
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

    let breakMs = 0;
    const tagTotals = {};
    for (const b of dayBreaks) {
      breakMs += b.durationMs;
      tagTotals[b.tag] = (tagTotals[b.tag] || 0) + b.durationMs;
    }

    const allEvents = [...daySessions, ...dayBreaks];
    let otherMs = 0;
    if (allEvents.length > 0) {
      const firstS = Math.min(...allEvents.map((e) => e.startTime));
      const lastE = Math.max(...allEvents.map((e) => e.endTime));
      otherMs = Math.max(0, (lastE - firstS) - studyMs - breakMs);
    }

    const ratioTotal = studyMs + breakMs + otherMs;
    const ratioSlices = [
      { name: 'Study', value: studyMs, color: '#FFFFFF', monoColor: '#FFFFFF' },
      { name: 'Break', value: breakMs, color: '#8A8A8A', monoColor: '#8A8A8A' },
      { name: 'Other', value: otherMs, color: '#383838', monoColor: '#383838' }
    ];

    const ratioLegendHtml = ratioSlices.map((sl) => {
      const pct = ratioTotal > 0 ? Math.round((sl.value / ratioTotal) * 100) : 0;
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

    let breakTagsHtml = '';
    if (ctx.showBreakTags) {
      const entries = Object.entries(tagTotals).sort((a, b) => b[1] - a[1]);
      breakTagsHtml = `
        <div class="break-tag-breakdown">
          ${entries.length === 0
            ? '<div class="muted-xs">No tagged breaks logged on this day.</div>'
            : entries.map(([tag, ms]) => {
                const p = breakMs > 0 ? Math.round((ms / breakMs) * 100) : 0;
                return `<div class="donut-leg-row"><span>${escapeHtml(tag)}</span><span class="tabular muted-xs">${fmtDurCompact(ms)} · ${p}%</span></div>`;
              }).join('')
          }
        </div>
      `;
    }

    return `
      <div class="hairline-panel day-donuts-panel">
        <div class="donut-block">
          <div class="donut-block-title">Subject ratio</div>
          <div class="donut-row">
            ${buildThickDonutSvg(subjSlices, mono)}
            <div class="donut-legend">${subjLegendHtml}</div>
          </div>
        </div>
        <div class="donut-divider"></div>
        <div class="donut-block">
          <div class="donut-block-head">
            <span class="donut-block-title">Study / break ratio</span>
            <button class="tiny-link-btn" id="btn-toggle-break-tags">${ctx.showBreakTags ? 'Hide tags' : 'Break time by tag'}</button>
          </div>
          <div class="donut-row">
            ${buildThickDonutSvg(ratioSlices, true)}
            <div class="donut-legend">${ratioLegendHtml}</div>
          </div>
          ${breakTagsHtml}
        </div>
      </div>
    `;
  }

  function renderTimelineHtml(appState, daySessions, dayBreaks, winStart, winEnd, todayKey) {
    const subjMap = Object.fromEntries(appState.subjects.map((s) => [s.id, s]));
    const items = [
      ...daySessions.map((s) => ({ kind: 'session', ...s })),
      ...dayBreaks.map((b) => ({ kind: 'break', ...b }))
    ].sort((a, b) => a.startTime - b.startTime);

    const endCap = ctx.selectedDateKey === todayKey ? Math.min(Date.now(), winEnd) : winEnd;
    const rows = [];
    let cursor = winStart;

    const pushGap = (gStart, gEnd) => {
      const dur = gEnd - gStart;
      if (dur < 60000) return;
      rows.push(`
        <div class="tl-gap-row">
          <span class="tl-time-col"></span>
          <div class="tl-gap-box">
            <span class="tl-gap-text tabular">${fmtClock(gStart)} ~ ${fmtClock(gEnd)} · ${fmtDurCompact(dur)}</span>
            <button class="tl-plus-btn" data-gap-start="${gStart}" data-gap-end="${gEnd}" aria-label="Log into gap">+</button>
          </div>
        </div>
      `);
    };

    for (const it of items) {
      if (it.startTime > cursor) pushGap(cursor, it.startTime);
      if (it.endTime > cursor) cursor = it.endTime;

      if (it.kind === 'session') {
        const subj = subjMap[it.subjectId];
        const color = appState.settings.monochrome ? '#FFFFFF' : (subj?.color || '#FFFFFF');
        rows.push(`
          <div class="tl-entry-row">
            <span class="tl-time-col tabular">${fmtClock(it.startTime)}</span>
            <div class="tl-card">
              <div class="tl-card-left">
                <span class="tl-vbar" style="background:${color}"></span>
                <div>
                  <div class="tl-subj">${escapeHtml(subj ? subj.name : 'Study')}</div>
                  <div class="tl-dur tabular">${fmtDurCompact(it.durationMs)}</div>
                  <div class="tl-span tabular">${fmtClock(it.startTime)} – ${fmtClock(it.endTime)}</div>
                </div>
              </div>
              <button class="tl-more-btn" data-edit-session="${it.id}" aria-label="Edit session">⋮</button>
            </div>
          </div>
        `);
      } else {
        rows.push(`
          <div class="tl-gap-row">
            <span class="tl-time-col tabular">${fmtClock(it.startTime)}</span>
            <div class="tl-gap-box tl-break-box">
              <span class="tl-gap-text tabular">${fmtClock(it.startTime)} ~ ${fmtClock(it.endTime)} · ${fmtDurCompact(it.durationMs)} · <strong class="tl-break-tag">${escapeHtml(it.tag)}</strong></span>
              <button class="tl-more-btn" data-edit-break="${it.id}" aria-label="Edit break">⋮</button>
            </div>
          </div>
        `);
      }
    }

    if (endCap > cursor) pushGap(cursor, endCap);

    return `
      <div class="hairline-panel day-timeline-panel">
        <div class="tl-header">
          <span>Timeline</span>
          <span class="muted-xs">${daySessions.length} sessions · ${dayBreaks.length} breaks</span>
        </div>
        <div class="tl-list">
          ${rows.length ? rows.join('') : '<div class="empty-state" style="padding:32px 0">No timeline entries for this day.</div>'}
        </div>
      </div>
    `;
  }

  function render(container, appState, callbacks) {
    const resetH = appState.settings.dayResetHour;
    const todayKey = FocusDB.getStudyDateKey(Date.now(), resetH);

    if (!ctx.selectedDateKey) {
      ctx.selectedDateKey = todayKey;
      const p = parseKey(todayKey);
      ctx.viewYear = p.y;
      ctx.viewMonth = p.m;
    }

    const { start: winStart, end: winEnd } = getDayWindow(ctx.selectedDateKey, resetH);
    const allSessions = [...appState.sessions];
    if (appState.running && appState.running.pomoPhase !== 'break') {
      allSessions.push({
        id: 'live',
        subjectId: appState.running.subjectId,
        startTime: appState.running.startTime,
        endTime: Date.now()
      });
    }

    const daySessions = getClippedEntries(allSessions, winStart, winEnd);
    const dayBreaks = getClippedEntries(appState.breaks, winStart, winEnd);
    const dailyMap = buildDailyTotalsMap(appState.sessions, appState.running, resetH);

    container.innerHTML = `
      <div class="day-dashboard-grid">
        <div class="day-col-left">
          ${renderCalendarHtml(dailyMap, todayKey)}
          ${renderTimetableHtml(appState, daySessions, winStart)}
        </div>
        <div class="day-col-right">
          ${renderSummaryHtml(appState, daySessions, winStart, winEnd, todayKey)}
          ${renderDonutsHtml(appState, daySessions, dayBreaks)}
          ${renderTimelineHtml(appState, daySessions, dayBreaks, winStart, winEnd, todayKey)}
        </div>
      </div>
    `;

    bindContainerEvents(container, appState, callbacks);
  }

  function bindContainerEvents(container, appState, callbacks) {
    container.querySelectorAll('[data-cal-nav]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const delta = parseInt(btn.dataset.calNav, 10);
        ctx.viewMonth += delta;
        if (ctx.viewMonth < 1) { ctx.viewMonth = 12; ctx.viewYear--; }
        if (ctx.viewMonth > 12) { ctx.viewMonth = 1; ctx.viewYear++; }
        render(container, appState, callbacks);
      });
    });

    container.querySelectorAll('[data-cal-key]').forEach((btn) => {
      btn.addEventListener('click', () => {
        ctx.selectedDateKey = btn.dataset.calKey;
        render(container, appState, callbacks);
      });
    });

    const toggleTagsBtn = container.querySelector('#btn-toggle-break-tags');
    if (toggleTagsBtn) {
      toggleTagsBtn.addEventListener('click', () => {
        ctx.showBreakTags = !ctx.showBreakTags;
        render(container, appState, callbacks);
      });
    }

    container.querySelectorAll('[data-gap-start]').forEach((btn) => {
      btn.addEventListener('click', () => {
        openGapModal(appState, callbacks, {
          type: 'gap',
          startTime: Number(btn.dataset.gapStart),
          endTime: Number(btn.dataset.gapEnd)
        });
      });
    });

    container.querySelectorAll('[data-edit-session]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.editSession;
        if (id === 'live') return;
        const found = appState.sessions.find((s) => s.id === id);
        if (found) openGapModal(appState, callbacks, { type: 'session', ...found });
      });
    });

    container.querySelectorAll('[data-edit-break]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.editBreak;
        const found = appState.breaks.find((b) => b.id === id);
        if (found) openGapModal(appState, callbacks, { type: 'break', ...found });
      });
    });
  }

  function openGapModal(appState, callbacks, item) {
    ctx.editingItem = item;
    ctx.modalMode = item.type === 'break' ? 'break' : 'study';

    const modal = document.getElementById('modal-gap-entry');
    const titleEl = document.getElementById('ge-title');
    const modeRow = document.getElementById('ge-mode-row');
    const subjWrap = document.getElementById('ge-subj-wrap');
    const tagWrap = document.getElementById('ge-tag-wrap');
    const subjSel = document.getElementById('ge-subject');
    const tagSel = document.getElementById('ge-tag');
    const startInp = document.getElementById('ge-start');
    const endInp = document.getElementById('ge-end');
    const delBtn = document.getElementById('ge-delete');

    subjSel.innerHTML = appState.subjects
      .map((s) => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join('');
    tagSel.innerHTML = appState.settings.breakTags
      .map((t) => `<option value="${escapeHtml(t)}">${escapeHtml(t)}</option>`).join('');

    if (item.subjectId) subjSel.value = item.subjectId;
    else subjSel.value = appState.settings.activeSubjectId;
    if (item.tag) tagSel.value = item.tag;

    startInp.value = toLocalInput(item.startTime);
    endInp.value = toLocalInput(item.endTime);

    const syncModeUi = () => {
      document.getElementById('ge-mode-study').classList.toggle('active', ctx.modalMode === 'study');
      document.getElementById('ge-mode-break').classList.toggle('active', ctx.modalMode === 'break');
      subjWrap.classList.toggle('hidden', ctx.modalMode !== 'study');
      tagWrap.classList.toggle('hidden', ctx.modalMode !== 'break');
    };

    if (item.type === 'gap') {
      titleEl.textContent = 'Log into timeline gap';
      modeRow.classList.remove('hidden');
      delBtn.classList.add('hidden');
    } else if (item.type === 'session') {
      titleEl.textContent = 'Edit study session';
      modeRow.classList.add('hidden');
      delBtn.classList.remove('hidden');
    } else {
      titleEl.textContent = 'Edit break log';
      modeRow.classList.add('hidden');
      delBtn.classList.remove('hidden');
    }
    syncModeUi();

    document.getElementById('ge-mode-study').onclick = () => { ctx.modalMode = 'study'; syncModeUi(); };
    document.getElementById('ge-mode-break').onclick = () => { ctx.modalMode = 'break'; syncModeUi(); };
    document.getElementById('ge-cancel').onclick = () => modal.classList.add('hidden');

    delBtn.onclick = async () => {
      if (item.type === 'session') await FocusDB.del('sessions', item.id);
      if (item.type === 'break') await FocusDB.del('breaks', item.id);
      modal.classList.add('hidden');
      await callbacks.onDataChanged();
    };

    document.getElementById('ge-save').onclick = async () => {
      const sMs = new Date(startInp.value).getTime();
      const eMs = new Date(endInp.value).getTime();
      if (isNaN(sMs) || isNaN(eMs) || eMs <= sMs) {
        alert('End time must be after Start time.');
        return;
      }
      if (ctx.modalMode === 'study') {
        await FocusDB.put('sessions', {
          id: item.type === 'session' ? item.id : `ses_${sMs}_${Date.now()}`,
          subjectId: subjSel.value,
          startTime: sMs,
          endTime: eMs,
          durationMs: eMs - sMs,
          mode: 'manual'
        });
      } else {
        await FocusDB.put('breaks', {
          id: item.type === 'break' ? item.id : `brk_${sMs}_${Date.now()}`,
          tag: tagSel.value,
          startTime: sMs,
          endTime: eMs,
          durationMs: eMs - sMs
        });
      }
      modal.classList.add('hidden');
      await callbacks.onDataChanged();
    };

    modal.classList.remove('hidden');
  }

  return { render };
})();
