// Focus OS v9
(() => {
  const SWATCH_COLORS = [
    '#E84A7F', '#4CAF70', '#5C8DF6', '#F2994A',
    '#BB6BD9', '#56CCF2', '#F2C94C', '#EB5757'
  ];

  const STEP_LINE_COLORS = [
    '#FF6B1A', '#FFFFFF', '#E84A7F', '#4CAF70',
    '#5C8DF6', '#F2C94C', '#BB6BD9', '#56CCF2'
  ];

  const ACTIVE_TIMER_KEY = 'focus_os_active_timer';

  let state = {
    view: 'events',
    prevView: 'events',
    eventTab: 'active',
    statsTab: 'day',
    settings: null,
    subjects: [],
    events: [],
    sessions: [],
    breaks: [],
    timerMode: 'stopwatch', // 'stopwatch' | 'pomodoro'
    pomoPhase: 'work',      // 'work' | 'break'
    running: null,          // { subjectId, startTime, mode, pomoPhase, targetMs }
    pendingBreak: null,     // { startTime, endTime, durationMs }
    focusEventId: null,
    focusFormat: 0,         // 0: D:H:M:S, 1: Total Hours, 2: Centiseconds
    wakeLock: null,
    wakeRequested: false,
    rafId: null,
    tickInterval: null
  };

  const $ = (id) => document.getElementById(id);

  // ---------- INIT ----------
  async function init() {
    if ('serviceWorker' in navigator) {
      let refreshing = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (refreshing) return;
        refreshing = true;
        window.location.reload();
      });
      navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' })
        .then((reg) => { reg.update().catch(() => {}); })
        .catch(() => {});
    }
    if (navigator.storage && navigator.storage.persist) {
      navigator.storage.persist().catch(() => {});
    }

    await FocusDB.open();
    await reloadAll();

    const savedActive = localStorage.getItem(ACTIVE_TIMER_KEY);
    if (savedActive) {
      try {
        const parsed = JSON.parse(savedActive);
        if (parsed && parsed.startTime) {
          state.running = parsed;
          state.timerMode = parsed.mode || 'stopwatch';
          state.pomoPhase = parsed.pomoPhase || 'work';
        }
      } catch (_) {}
    }

    initIconsAndControls();
    bindEvents();
    applyTheme();
    renderAll();
    startClockLoop();
  }

  async function reloadAll() {
    const [settings, subjects, events, sessions, breaks] = await Promise.all([
      FocusDB.getSettings(),
      FocusDB.getAll('subjects'),
      FocusDB.getAll('events'),
      FocusDB.getAll('sessions'),
      FocusDB.getAll('breaks')
    ]);
    state.settings = settings;
    state.subjects = subjects;
    state.events = events;
    state.sessions = sessions;
    state.breaks = breaks;

    if (!state.subjects.find((s) => s.id === state.settings.activeSubjectId) && state.subjects[0]) {
      state.settings.activeSubjectId = state.subjects[0].id;
    }
  }

  function initIconsAndControls() {
    $('btn-open-settings').innerHTML = FocusIcons.UI.gear;
    const sel = $('set-reset-hour');
    sel.innerHTML = '';
    for (let h = 0; h < 24; h++) {
      const opt = document.createElement('option');
      opt.value = h;
      const suffix = h < 12 ? 'AM' : 'PM';
      const hr12 = h % 12 === 0 ? 12 : h % 12;
      opt.textContent = `${hr12}:00 ${suffix}`;
      sel.appendChild(opt);
    }
  }

  function hexToGlow(hex) {
    const clean = (hex || '#FF6B1A').replace('#', '');
    if (clean.length !== 6) return 'rgba(255, 107, 26, 0.35)';
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, 0.35)`;
  }

  function applyTheme() {
    const isMono = Boolean(state.settings.monochrome);
    document.body.classList.toggle('monochrome', isMono);
    const activeCol = isMono ? '#FFFFFF' : (state.settings.stepLineColor || '#FF6B1A');
    document.documentElement.style.setProperty('--step-line', activeCol);
    document.documentElement.style.setProperty('--step-line-glow', hexToGlow(activeCol));
    document.body.classList.toggle('step-line-white', activeCol.toUpperCase() === '#FFFFFF');
  }

  // ---------- NAVIGATION ----------
  const MAIN_VIEWS = ['events', 'timer', 'stats'];

  function switchView(viewName) {
    if (viewName === state.view) return;
    const oldIdx = MAIN_VIEWS.indexOf(state.view);
    const newIdx = MAIN_VIEWS.indexOf(viewName);
    const dirClass = (oldIdx !== -1 && newIdx !== -1)
      ? (newIdx > oldIdx ? 'slide-from-right' : 'slide-from-left')
      : null;

    if (viewName !== 'settings') state.prevView = viewName;
    state.view = viewName;

    document.querySelectorAll('.view').forEach((el) => {
      el.classList.remove('active', 'slide-from-right', 'slide-from-left');
    });

    const targetEl = $(`view-${viewName}`);
    targetEl.classList.add('active');
    if (dirClass) {
      // Force reflow so rapid back-and-forth swipes retrigger smoothly
      void targetEl.offsetWidth;
      targetEl.classList.add(dirClass);
    }

    document.querySelectorAll('.nav-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === viewName);
    });
    $('btn-open-settings').classList.toggle('active', viewName === 'settings');

    window.scrollTo(0, 0);

    if (viewName === 'events') renderEvents();
    if (viewName === 'timer') renderTimerStatic();
    if (viewName === 'stats') renderStats();
    if (viewName === 'settings') renderSettings();
  }

  function bindSwipeNavigation() {
    let startX = 0;
    let startY = 0;
    let startT = 0;
    let tracking = false;

    const hasOpenModal = () =>
      Boolean(state.focusEventId) ||
      Boolean(document.querySelector('.modal-backdrop:not(.hidden)'));

    const isBlockedTarget = (el) => {
      if (!el) return false;
      if (el.closest('input, select, textarea, option, label')) return true;
      let node = el;
      while (node && node !== document.body) {
        if (node.scrollWidth > node.clientWidth + 4) {
          const ovx = getComputedStyle(node).overflowX;
          if (ovx === 'auto' || ovx === 'scroll') return true;
        }
        node = node.parentElement;
      }
      return false;
    };

    document.addEventListener('touchstart', (e) => {
      tracking = false;
      if (e.touches.length !== 1) return;
      if (!MAIN_VIEWS.includes(state.view)) return;
      if (hasOpenModal()) return;

      const t = e.touches[0];
      // Leave a 24px buffer on left/right edges for Android system Back gesture
      if (t.clientX < 24 || t.clientX > window.innerWidth - 24) return;
      if (isBlockedTarget(e.target)) return;

      startX = t.clientX;
      startY = t.clientY;
      startT = Date.now();
      tracking = true;
    }, { passive: true });

    document.addEventListener('touchmove', (e) => {
      if (!tracking) return;
      if (e.touches.length !== 1) {
        tracking = false;
        return;
      }
      const t = e.touches[0];
      const dx = t.clientX - startX;
      const dy = t.clientY - startY;
      // Cancel immediately if user is scrolling vertically
      if (Math.abs(dy) > 16 && Math.abs(dy) > Math.abs(dx)) {
        tracking = false;
      }
    }, { passive: true });

    document.addEventListener('touchcancel', () => {
      tracking = false;
    }, { passive: true });

    document.addEventListener('touchend', (e) => {
      if (!tracking) return;
      tracking = false;
      if (e.changedTouches.length !== 1) return;
      if (!MAIN_VIEWS.includes(state.view) || hasOpenModal()) return;

      const t = e.changedTouches[0];
      const dx = t.clientX - startX;
      const dy = t.clientY - startY;
      const dt = Date.now() - startT;

      if (dt > 650) return;
      if (Math.abs(dx) <= Math.abs(dy) * 1.4) return;

      const minDist = dt < 220 ? 36 : 54;
      if (Math.abs(dx) < minDist) return;

      const curIdx = MAIN_VIEWS.indexOf(state.view);
      if (dx < 0 && curIdx < MAIN_VIEWS.length - 1) {
        switchView(MAIN_VIEWS[curIdx + 1]);
      } else if (dx > 0 && curIdx > 0) {
        switchView(MAIN_VIEWS[curIdx - 1]);
      }
    }, { passive: true });
  }

  // ---------- WAKE LOCK ----------
  async function setWakeLock(enable) {
    state.wakeRequested = enable;
    if (enable) {
      if ('wakeLock' in navigator) {
        try {
          state.wakeLock = await navigator.wakeLock.request('screen');
          state.wakeLock.addEventListener('release', () => {
            state.wakeLock = null;
            updateAwakeLabels();
          });
        } catch (_) {}
      }
    } else if (state.wakeLock) {
      try { await state.wakeLock.release(); } catch (_) {}
      state.wakeLock = null;
    }
    updateAwakeLabels();
  }

  function updateAwakeLabels() {
    const on = Boolean(state.wakeLock || state.wakeRequested);
    $('timer-btn-awake').textContent = `Awake: ${on ? 'On' : 'Off'}`;
    $('timer-btn-awake').classList.toggle('muted', !on);
    $('ef-btn-awake').textContent = `Keep Awake: ${on ? 'On' : 'Off'}`;
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.wakeRequested && !state.wakeLock) {
      setWakeLock(true);
    }
  });

  // ---------- FORMATTERS ----------
  function fmtHMS(totalSec) {
    const s = Math.max(0, Math.floor(totalSec));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  }

  function fmtShortDur(ms) {
    const sec = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    if (h > 0) return `${h}h ${m}m`;
    if (m > 0) return `${m}m ${s}s`;
    return `${s}s`;
  }

  function fmtDateShort(ms) {
    const d = new Date(ms);
    return d.toLocaleString('en-US', {
      month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'
    });
  }

  function fmtClockTime(ms) {
    return new Date(ms).toLocaleTimeString('en-US', {
      hour: 'numeric', minute: '2-digit'
    });
  }

  function toDatetimeLocal(ms) {
    const d = new Date(ms);
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  // ---------- EVENTS ENGINE ----------
  function getStudiedMsInRange(startMs, endMs) {
    const now = Date.now();
    const capEnd = Math.min(endMs, now);
    let total = 0;
    for (const s of state.sessions) {
      const ov = Math.min(s.endTime, capEnd) - Math.max(s.startTime, startMs);
      if (ov > 0) total += ov;
    }
    if (state.running && state.running.pomoPhase !== 'break') {
      const ov = Math.min(now, capEnd) - Math.max(state.running.startTime, startMs);
      if (ov > 0) total += ov;
    }
    return total;
  }

  function renderEvents() {
    const now = Date.now();
    const listEl = $('events-list');
    const filtered = state.events
      .filter((ev) => (state.eventTab === 'active' ? ev.endTime > now : ev.endTime <= now))
      .sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || a.endTime - b.endTime);

    if (filtered.length === 0) {
      listEl.innerHTML = `<div class="empty-state">${
        state.eventTab === 'active'
          ? 'No active events. Tap + to track an exam or deadline.'
          : 'Completed events will appear here automatically.'
      }</div>`;
      return;
    }

    listEl.innerHTML = filtered.map((ev) => {
      const totalSpan = Math.max(1, ev.endTime - ev.startTime);
      const elapsed = Math.min(totalSpan, Math.max(0, now - ev.startTime));
      const pct = (elapsed / totalSpan) * 100;
      const studiedMs = getStudiedMsInRange(ev.startTime, ev.endTime);
      const rem = Math.max(0, ev.endTime - now);
      const d = Math.floor(rem / 86400000);
      const h = Math.floor((rem % 86400000) / 3600000);
      const m = Math.floor((rem % 3600000) / 60000);
      const s = Math.floor((rem % 60000) / 1000);

      const cdHtml = state.eventTab === 'active'
        ? `${String(d).padStart(2, '0')}<span class="unit">d</span>${String(h).padStart(2, '0')}<span class="unit">h</span>${String(m).padStart(2, '0')}<span class="unit">m</span>${String(s).padStart(2, '0')}<span class="unit">s</span>`
        : `Completed`;

      return `
        <article class="event-card" data-ev-id="${ev.id}">
          <div class="event-card-top">
            <div>
              <div class="event-title">${escapeHtml(ev.title)}</div>
              <div class="event-range">${fmtDateShort(ev.startTime)} → ${fmtDateShort(ev.endTime)}</div>
            </div>
            <div class="event-card-actions">
              <button class="tiny-icon-btn ${ev.pinned ? 'pinned' : ''}" data-action="pin" data-id="${ev.id}">${ev.pinned ? 'Pinned' : 'Pin'}</button>
              <button class="tiny-icon-btn" data-action="edit" data-id="${ev.id}">Edit</button>
            </div>
          </div>
          <div class="event-countdown tabular" data-cd-id="${ev.id}">${cdHtml}</div>
          <div class="event-footer">
            <div class="hairline-track">
              <div class="hairline-fill" data-bar-id="${ev.id}" style="width:${pct.toFixed(2)}%"></div>
            </div>
            <span class="event-studied" data-st-id="${ev.id}">${fmtShortDur(studiedMs)} studied</span>
          </div>
        </article>
      `;
    }).join('');
  }

  function updateEventTicks() {
    const now = Date.now();
    let rolledOver = false;

    for (const ev of state.events) {
      const cdEl = document.querySelector(`[data-cd-id="${ev.id}"]`);
      if (!cdEl) continue;
      const rem = ev.endTime - now;
      if (rem <= 0 && state.eventTab === 'active') {
        rolledOver = true;
        continue;
      }
      if (rem > 0) {
        const d = Math.floor(rem / 86400000);
        const h = Math.floor((rem % 86400000) / 3600000);
        const m = Math.floor((rem % 3600000) / 60000);
        const s = Math.floor((rem % 60000) / 1000);
        cdEl.innerHTML = `${String(d).padStart(2, '0')}<span class="unit">d</span>${String(h).padStart(2, '0')}<span class="unit">h</span>${String(m).padStart(2, '0')}<span class="unit">m</span>${String(s).padStart(2, '0')}<span class="unit">s</span>`;

        const barEl = document.querySelector(`[data-bar-id="${ev.id}"]`);
        if (barEl) {
          const totalSpan = Math.max(1, ev.endTime - ev.startTime);
          const pct = Math.min(100, Math.max(0, ((now - ev.startTime) / totalSpan) * 100));
          barEl.style.width = `${pct.toFixed(2)}%`;
        }
      }
    }
    if (rolledOver) renderEvents();
  }

  // ---------- EVENT FOCUS MODE ----------
  function openEventFocus(evId) {
    const ev = state.events.find((e) => e.id === evId);
    if (!ev) return;
    state.focusEventId = evId;
    $('ef-title').textContent = ev.title;
    $('ef-start').textContent = fmtDateShort(ev.startTime);
    $('ef-end').textContent = fmtDateShort(ev.endTime);
    $('ef-controls').classList.remove('faded');
    $('event-focus-overlay').classList.remove('hidden');
    updateEventFocusTick();
    if (state.focusFormat === 2) startFocusRaf();
  }

  function closeEventFocus() {
    state.focusEventId = null;
    if (state.rafId) {
      cancelAnimationFrame(state.rafId);
      state.rafId = null;
    }
    $('event-focus-overlay').classList.add('hidden');
  }

  function startFocusRaf() {
    if (state.rafId) cancelAnimationFrame(state.rafId);
    const step = () => {
      if (!state.focusEventId || state.focusFormat !== 2) return;
      updateEventFocusTick();
      state.rafId = requestAnimationFrame(step);
    };
    state.rafId = requestAnimationFrame(step);
  }

  function updateEventFocusTick() {
    if (!state.focusEventId) return;
    const ev = state.events.find((e) => e.id === state.focusEventId);
    if (!ev) return;
    const now = Date.now();
    const rem = Math.max(0, ev.endTime - now);
    const totalSpan = Math.max(1, ev.endTime - ev.startTime);
    const pct = Math.min(100, Math.max(0, ((now - ev.startTime) / totalSpan) * 100));

    const d = Math.floor(rem / 86400000);
    const h = Math.floor((rem % 86400000) / 3600000);
    const m = Math.floor((rem % 3600000) / 60000);
    const s = Math.floor((rem % 60000) / 1000);
    const cs = Math.floor((rem % 1000) / 10);

    const unitsEl = $('ef-units');
    if (state.focusFormat === 0) {
      $('ef-digits').textContent = `${String(d).padStart(2, '0')} : ${String(h).padStart(2, '0')} : ${String(m).padStart(2, '0')} : ${String(s).padStart(2, '0')}`;
      unitsEl.innerHTML = '<span>DAYS</span><span>HRS</span><span>MIN</span><span>SEC</span>';
      unitsEl.classList.remove('hidden');
      $('ef-btn-format').textContent = 'Format: D:H:M:S';
    } else if (state.focusFormat === 1) {
      const totalH = Math.floor(rem / 3600000);
      $('ef-digits').textContent = `${totalH}h ${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`;
      unitsEl.classList.add('hidden');
      $('ef-btn-format').textContent = 'Format: Total Hrs';
    } else {
      $('ef-digits').textContent = `${String(d).padStart(2, '0')}:${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
      unitsEl.classList.add('hidden');
      $('ef-btn-format').textContent = 'Format: Centisec';
    }

    $('ef-progress-fill').style.width = `${pct.toFixed(2)}%`;
    $('ef-pct').textContent = `${pct.toFixed(1)}% elapsed`;
    $('ef-studied').textContent = `${fmtShortDur(getStudiedMsInRange(ev.startTime, ev.endTime))} logged since start`;
  }

  // ---------- EVENT MODAL ----------
  function openEventModal(evId = null) {
    const now = Date.now();
    if (evId) {
      const ev = state.events.find((e) => e.id === evId);
      if (!ev) return;
      $('ev-modal-title').textContent = 'Edit Event';
      $('ev-input-id').value = ev.id;
      $('ev-input-title').value = ev.title;
      $('ev-input-start').value = toDatetimeLocal(ev.startTime);
      $('ev-input-end').value = toDatetimeLocal(ev.endTime);
      $('ev-input-pin').checked = Boolean(ev.pinned);
      $('ev-btn-delete').classList.remove('hidden');
    } else {
      $('ev-modal-title').textContent = 'New Event';
      $('ev-input-id').value = '';
      $('ev-input-title').value = '';
      $('ev-input-start').value = toDatetimeLocal(now);
      $('ev-input-end').value = toDatetimeLocal(now + 7 * 86400000);
      $('ev-input-pin').checked = state.events.length === 0;
      $('ev-btn-delete').classList.add('hidden');
    }
    $('modal-event').classList.remove('hidden');
  }

  async function saveEventFromModal() {
    const title = $('ev-input-title').value.trim();
    const startMs = new Date($('ev-input-start').value).getTime();
    const endMs = new Date($('ev-input-end').value).getTime();
    const pin = $('ev-input-pin').checked;
    if (!title || isNaN(startMs) || isNaN(endMs) || endMs <= startMs) {
      alert('Enter a title and ensure End time is after Start time.');
      return;
    }

    const existingId = $('ev-input-id').value;
    if (pin) {
      for (const e of state.events) {
        if (e.pinned && e.id !== existingId) {
          e.pinned = false;
          await FocusDB.put('events', e);
        }
      }
    }

    const ev = {
      id: existingId || `ev_${Date.now()}`,
      title,
      startTime: startMs,
      endTime: endMs,
      pinned: pin,
      createdAt: Date.now()
    };
    await FocusDB.put('events', ev);
    await reloadAll();
    $('modal-event').classList.add('hidden');
    renderEvents();
    renderTimerStatic();
  }

  // ---------- TIMER ENGINE ----------
  function getTodayTotals() {
    const now = Date.now();
    const todayKey = FocusDB.getStudyDateKey(now, state.settings.dayResetHour);
    let todaySec = 0;
    let subjectSec = 0;
    const activeSubj = state.settings.activeSubjectId;

    for (const s of state.sessions) {
      if (FocusDB.getStudyDateKey(s.startTime, state.settings.dayResetHour) === todayKey) {
        const sec = s.durationMs / 1000;
        todaySec += sec;
        if (s.subjectId === activeSubj) subjectSec += sec;
      }
    }

    if (state.running && state.running.pomoPhase !== 'break') {
      const liveSec = Math.max(0, (now - state.running.startTime) / 1000);
      todaySec += liveSec;
      if (state.running.subjectId === activeSubj) subjectSec += liveSec;
    }

    return { todaySec, subjectSec, todayKey };
  }

  function renderTimerStatic() {
    const pinned = state.events.find((e) => e.pinned && e.endTime > Date.now())
      || state.events.filter((e) => e.endTime > Date.now()).sort((a, b) => a.endTime - b.endTime)[0];

    if (pinned) {
      const daysLeft = Math.ceil((pinned.endTime - Date.now()) / 86400000);
      $('timer-d-day').textContent = `D-${daysLeft} · ${pinned.title}`;
    } else {
      $('timer-d-day').textContent = 'D-?';
    }

    $('timer-mode-stopwatch').classList.toggle('active', state.timerMode === 'stopwatch');
    $('timer-mode-pomo').classList.toggle('active', state.timerMode === 'pomodoro');
    $('timer-btn-reset-pomo').classList.toggle('hidden', state.timerMode !== 'pomodoro');

    const subj = state.subjects.find((s) => s.id === state.settings.activeSubjectId) || state.subjects[0];
    if (subj) {
      $('timer-subject-name').textContent = subj.name;
      $('timer-subject-dot').style.backgroundColor = subj.color;
    }

    $('timer-btn-toggle').innerHTML = state.running ? FocusIcons.UI.pause : FocusIcons.UI.play;
    updateAwakeLabels();
    updateTimerTick();
  }

  function updateTimerTick() {
    const now = Date.now();
    const { todaySec, subjectSec } = getTodayTotals();

    if (state.running) {
      const elapsedMs = Math.max(0, now - state.running.startTime);
      if (state.running.mode === 'pomodoro') {
        const remMs = state.running.targetMs - elapsedMs;
        if (remMs <= 0) {
          handlePomodoroComplete();
          return;
        }
        $('timer-state-label').textContent = state.running.pomoPhase === 'work' ? 'Focusing · Pomodoro' : 'Break · Pomodoro';
        $('timer-display').textContent = fmtHMS(Math.ceil(remMs / 1000));
      } else {
        $('timer-state-label').textContent = 'Focusing';
        $('timer-display').textContent = fmtHMS(elapsedMs / 1000);
      }
    } else {
      if (state.timerMode === 'pomodoro') {
        const mins = state.pomoPhase === 'work' ? state.settings.pomoWorkMin : state.settings.pomoBreakMin;
        $('timer-state-label').textContent = state.pomoPhase === 'work' ? 'Pomodoro Ready' : 'Break Ready';
        $('timer-display').textContent = fmtHMS(mins * 60);
      } else {
        $('timer-state-label').textContent = 'Ready';
        $('timer-display').textContent = '0:00:00';
      }
    }

    $('timer-subject-total').textContent = fmtHMS(subjectSec);
    $('timer-today-total').textContent = fmtHMS(todaySec);

    const packId = state.settings.studyconPack || 'knight';
    const tier = FocusIcons.getStudyTier(todaySec, packId);
    const cacheKey = `${packId}:${tier.level}`;
    if ($('timer-icon-slot').dataset.level !== cacheKey) {
      $('timer-icon-slot').innerHTML = FocusIcons.renderStudyIcon(todaySec, packId);
      $('timer-icon-slot').dataset.level = cacheKey;
      $('timer-tier-label').textContent = tier.label;
    }
  }

  function playSoftChime() {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(528, ctx.currentTime);
      gain.gain.setValueAtTime(0.08, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.9);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.9);
    } catch (_) {}
  }

  async function handlePomodoroComplete() {
    playSoftChime();
    const finished = state.running;
    await stopCurrentSession(false);

    if (finished.pomoPhase === 'work') {
      state.pomoPhase = 'break';
    } else {
      state.pomoPhase = 'work';
    }
    renderTimerStatic();
  }

  async function startSession(skipBreakCheck = false) {
    const now = Date.now();
    const lastEnd = state.settings.lastSessionEnd;
    const resetH = state.settings.dayResetHour;

    if (
      !skipBreakCheck &&
      state.pomoPhase === 'work' &&
      lastEnd &&
      FocusDB.getStudyDateKey(lastEnd, resetH) === FocusDB.getStudyDateKey(now, resetH)
    ) {
      const gapMs = now - lastEnd;
      if (gapMs >= state.settings.breakMinSec * 1000) {
        state.pendingBreak = { startTime: lastEnd, endTime: now, durationMs: gapMs };
        openBreakLogModal(state.pendingBreak);
      }
    }

    const targetMs = state.timerMode === 'pomodoro'
      ? (state.pomoPhase === 'work' ? state.settings.pomoWorkMin : state.settings.pomoBreakMin) * 60 * 1000
      : null;

    state.running = {
      subjectId: state.settings.activeSubjectId,
      startTime: now,
      mode: state.timerMode,
      pomoPhase: state.timerMode === 'pomodoro' ? state.pomoPhase : 'work',
      targetMs
    };
    localStorage.setItem(ACTIVE_TIMER_KEY, JSON.stringify(state.running));

    if (state.settings.keepAwake) setWakeLock(true);
    renderTimerStatic();
  }

  async function stopCurrentSession(updateLastEnd = true) {
    if (!state.running) return;
    const now = Date.now();
    const active = state.running;
    const durationMs = Math.max(0, now - active.startTime);

    state.running = null;
    localStorage.removeItem(ACTIVE_TIMER_KEY);

    if (durationMs >= 2000) {
      if (active.pomoPhase === 'break') {
        await FocusDB.put('breaks', {
          id: `brk_${active.startTime}`,
          tag: '#rest',
          startTime: active.startTime,
          endTime: now,
          durationMs
        });
      } else {
        await FocusDB.put('sessions', {
          id: `ses_${active.startTime}`,
          subjectId: active.subjectId,
          startTime: active.startTime,
          endTime: now,
          durationMs,
          mode: active.mode
        });
        if (updateLastEnd) {
          state.settings.lastSessionEnd = now;
          await FocusDB.saveSettings(state.settings);
        }
      }
      await reloadAll();
    }
    renderTimerStatic();
  }

  // ---------- BREAK LOG MODAL ----------
  function openBreakLogModal(brk) {
    $('bl-title').textContent = `Break log ${fmtShortDur(brk.durationMs)}`;
    $('bl-range').textContent = `${fmtClockTime(brk.startTime)} → ${fmtClockTime(brk.endTime)}`;
    const grid = $('bl-tags-grid');
    grid.innerHTML = state.settings.breakTags.map((tag) =>
      `<button class="break-tag-item" data-btag="${escapeHtml(tag)}">${escapeHtml(tag)}</button>`
    ).join('');
    $('modal-break-log').classList.remove('hidden');
  }

  async function commitBreakLog(tag) {
    if (state.pendingBreak && tag) {
      await FocusDB.put('breaks', {
        id: `brk_${state.pendingBreak.startTime}`,
        tag,
        startTime: state.pendingBreak.startTime,
        endTime: state.pendingBreak.endTime,
        durationMs: state.pendingBreak.durationMs
      });
      await reloadAll();
    }
    state.pendingBreak = null;
    $('modal-break-log').classList.add('hidden');
    if (state.view === 'stats') renderStats();
  }

  // ---------- STATS ROUTER (ALL TABS LIVE) ----------
  function renderStats() {
    const container = $('stats-content');
    const callbacks = {
      onDataChanged: async () => {
        await reloadAll();
        renderAll();
      }
    };
    if (state.statsTab === 'day' && window.FocusStatsDay) {
      window.FocusStatsDay.render(container, state, callbacks);
    } else if (state.statsTab === 'week' && window.FocusStatsMacro) {
      window.FocusStatsMacro.renderWeek(container, state);
    } else if (state.statsTab === 'month' && window.FocusStatsMacro) {
      window.FocusStatsMacro.renderMonth(container, state);
    } else if (state.statsTab === 'period' && window.FocusStatsMacro) {
      window.FocusStatsMacro.renderPeriod(container, state);
    }
  }

  // ---------- SETTINGS ----------
  function renderSettings() {
    $('set-reset-hour').value = state.settings.dayResetHour;
    $('set-monochrome').textContent = state.settings.monochrome ? 'Pure Monochrome' : 'Subject Colors';
    $('set-keep-awake').textContent = state.settings.keepAwake ? 'On' : 'Off';
    $('set-pomo-work').value = state.settings.pomoWorkMin;
    $('set-pomo-break').value = state.settings.pomoBreakMin;
    $('set-break-min').value = state.settings.breakMinSec;

    $('set-subjects-list').innerHTML = state.subjects.map((s) => `
      <div class="settings-row">
        <div class="picker-row-left">
          <span class="subject-dot" style="background:${s.color}"></span>
          <span class="settings-key">${escapeHtml(s.name)}</span>
        </div>
        <button class="text-action muted" data-edit-subj="${s.id}">Edit</button>
      </div>
    `).join('');

    $('set-tags-preview').innerHTML = state.settings.breakTags
      .map((t) => `<span>${escapeHtml(t)}</span>`).join('');

    const curLineCol = (state.settings.stepLineColor || '#FF6B1A').toUpperCase();
    const stepWrap = $('set-step-colors');
    if (stepWrap) {
      stepWrap.innerHTML = STEP_LINE_COLORS.map((c) => `
        <button class="line-swatch ${c.toUpperCase() === curLineCol ? 'selected' : ''}" data-step-col="${c}" style="background:${c}" aria-label="Line color ${c}"></button>
      `).join('') + `
        <label class="custom-color-label" title="Custom color">+<input type="color" class="custom-color-input" id="set-step-custom" value="${curLineCol.toLowerCase()}" /></label>
      `;
    }

    const curPack = state.settings.studyconPack || 'knight';
    const scGrid = $('set-studycon-grid');
    if (scGrid && FocusIcons.PACKS) {
      scGrid.innerHTML = FocusIcons.PACKS.map((p) => {
        const previewStage = p.src ? 9 : 5;
        return `
          <button class="studycon-option ${p.id === curPack ? 'selected' : ''}" data-studycon-pack="${p.id}">
            <div class="studycon-thumb">${FocusIcons.renderStudyIcon(0, p.id, previewStage)}</div>
            <span class="studycon-name">${escapeHtml(p.name)}</span>
          </button>
        `;
      }).join('');
    }
  }

  function openSubjectPicker() {
    $('subject-picker-list').innerHTML = state.subjects.map((s) => `
      <button class="picker-row ${s.id === state.settings.activeSubjectId ? 'selected' : ''}" data-pick-subj="${s.id}">
        <span class="picker-row-left">
          <span class="subject-dot" style="background:${s.color}"></span>
          <span>${escapeHtml(s.name)}</span>
        </span>
        <span>${s.id === state.settings.activeSubjectId ? 'Active' : ''}</span>
      </button>
    `).join('');
    $('modal-subject-picker').classList.remove('hidden');
  }

  let selectedSwatchColor = SWATCH_COLORS[0];
  function openSubjectEdit(subjId = null) {
    const subj = subjId ? state.subjects.find((s) => s.id === subjId) : null;
    $('se-title').textContent = subj ? 'Edit subject' : 'Add subject';
    $('se-id').value = subj ? subj.id : '';
    $('se-name').value = subj ? subj.name : '';
    selectedSwatchColor = subj ? subj.color : SWATCH_COLORS[state.subjects.length % SWATCH_COLORS.length];
    $('se-delete').classList.toggle('hidden', !subj || state.subjects.length <= 1);
    renderSwatches();
    $('modal-subject-edit').classList.remove('hidden');
  }

  function renderSwatches() {
    $('se-swatches').innerHTML = SWATCH_COLORS.map((c) => `
      <button class="swatch ${c === selectedSwatchColor ? 'selected' : ''}" data-swatch="${c}" style="background:${c}"></button>
    `).join('');
  }

  function openTagsEditor() {
    renderTagsEditorList();
    $('te-input').value = '';
    $('modal-tags-edit').classList.remove('hidden');
  }

  function renderTagsEditorList() {
    $('te-list').innerHTML = state.settings.breakTags.map((t, idx) => `
      <div class="picker-row">
        <span>${escapeHtml(t)}</span>
        <button class="text-action muted" data-del-tag="${idx}">Remove</button>
      </div>
    `).join('');
  }

  // ---------- CLOCK LOOP ----------
  function startClockLoop() {
    if (state.tickInterval) clearInterval(state.tickInterval);
    state.tickInterval = setInterval(() => {
      if (state.view === 'events') updateEventTicks();
      if (state.view === 'timer') updateTimerTick();
      if (state.focusEventId && state.focusFormat !== 2) updateEventFocusTick();
    }, 1000);
  }

  function renderAll() {
    renderEvents();
    renderTimerStatic();
    renderStats();
    renderSettings();
  }

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, (m) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[m]));
  }

  // ---------- EVENT BINDINGS ----------
  function bindEvents() {
    bindSwipeNavigation();
    document.querySelectorAll('.nav-tab').forEach((btn) => {
      btn.addEventListener('click', () => switchView(btn.dataset.view));
    });
    $('btn-open-settings').addEventListener('click', () => {
      switchView(state.view === 'settings' ? state.prevView : 'settings');
    });
    $('btn-settings-back').addEventListener('click', () => switchView(state.prevView));

    $('ev-tab-active').addEventListener('click', () => {
      state.eventTab = 'active';
      $('ev-tab-active').classList.add('active');
      $('ev-tab-past').classList.remove('active');
      renderEvents();
    });
    $('ev-tab-past').addEventListener('click', () => {
      state.eventTab = 'past';
      $('ev-tab-past').classList.add('active');
      $('ev-tab-active').classList.remove('active');
      renderEvents();
    });
    $('btn-new-event').addEventListener('click', () => openEventModal());

    $('events-list').addEventListener('click', async (e) => {
      const actionBtn = e.target.closest('[data-action]');
      if (actionBtn) {
        e.stopPropagation();
        const id = actionBtn.dataset.id;
        if (actionBtn.dataset.action === 'edit') {
          openEventModal(id);
        } else if (actionBtn.dataset.action === 'pin') {
          for (const ev of state.events) {
            ev.pinned = ev.id === id ? !ev.pinned : false;
            await FocusDB.put('events', ev);
          }
          await reloadAll();
          renderEvents();
          renderTimerStatic();
        }
        return;
      }
      const card = e.target.closest('.event-card');
      if (card) openEventFocus(card.dataset.evId);
    });

    $('ev-btn-cancel').addEventListener('click', () => $('modal-event').classList.add('hidden'));
    $('ev-btn-save').addEventListener('click', saveEventFromModal);
    $('ev-btn-delete').addEventListener('click', async () => {
      const id = $('ev-input-id').value;
      if (id) {
        await FocusDB.del('events', id);
        await reloadAll();
        $('modal-event').classList.add('hidden');
        renderEvents();
        renderTimerStatic();
      }
    });

    $('ef-btn-exit').addEventListener('click', (e) => { e.stopPropagation(); closeEventFocus(); });
    $('ef-btn-awake').addEventListener('click', (e) => { e.stopPropagation(); setWakeLock(!state.wakeRequested); });
    const cycleFormat = (e) => {
      e.stopPropagation();
      state.focusFormat = (state.focusFormat + 1) % 3;
      updateEventFocusTick();
      if (state.focusFormat === 2) startFocusRaf();
    };
    $('ef-btn-format').addEventListener('click', cycleFormat);
    $('ef-digits').addEventListener('click', cycleFormat);
    $('event-focus-overlay').addEventListener('click', () => {
      $('ef-controls').classList.toggle('faded');
    });

    $('timer-mode-stopwatch').addEventListener('click', () => {
      if (state.running) return;
      state.timerMode = 'stopwatch';
      state.pomoPhase = 'work';
      renderTimerStatic();
    });
    $('timer-mode-pomo').addEventListener('click', () => {
      if (state.running) return;
      state.timerMode = 'pomodoro';
      state.pomoPhase = 'work';
      renderTimerStatic();
    });
    $('timer-btn-toggle').addEventListener('click', () => {
      if (state.running) stopCurrentSession(true);
      else startSession(false);
    });
    $('timer-btn-awake').addEventListener('click', () => setWakeLock(!state.wakeRequested));
    $('timer-btn-reset-pomo').addEventListener('click', async () => {
      if (state.running) await stopCurrentSession(true);
      state.pomoPhase = 'work';
      renderTimerStatic();
    });
    $('timer-d-day').addEventListener('click', () => switchView('events'));
    $('timer-subject-btn').addEventListener('click', openSubjectPicker);

    $('sp-btn-close').addEventListener('click', () => $('modal-subject-picker').classList.add('hidden'));
    $('subject-picker-list').addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-pick-subj]');
      if (!btn) return;
      const newSubjId = btn.dataset.pickSubj;
      const wasRunning = Boolean(state.running);
      if (wasRunning && state.running.subjectId !== newSubjId) {
        await stopCurrentSession(false);
      }
      state.settings.activeSubjectId = newSubjId;
      await FocusDB.saveSettings(state.settings);
      $('modal-subject-picker').classList.add('hidden');
      if (wasRunning) await startSession(true);
      else renderTimerStatic();
    });

    $('bl-tags-grid').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-btag]');
      if (btn) commitBreakLog(btn.dataset.btag);
    });
    $('bl-btn-skip').addEventListener('click', () => commitBreakLog(null));
    $('bl-btn-edit').addEventListener('click', () => openTagsEditor());

    // Stats subtabs
    document.querySelectorAll('.stats-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.statsTab = btn.dataset.stab;
        document.querySelectorAll('.stats-tab').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        renderStats();
      });
    });

    // Settings
    $('set-reset-hour').addEventListener('change', async (e) => {
      state.settings.dayResetHour = parseInt(e.target.value, 10);
      await FocusDB.saveSettings(state.settings);
      renderTimerStatic();
    });
    $('set-monochrome').addEventListener('click', async () => {
      state.settings.monochrome = !state.settings.monochrome;
      await FocusDB.saveSettings(state.settings);
      applyTheme();
      renderSettings();
      renderStats();
    });

    const stepColorWrap = $('set-step-colors');
    if (stepColorWrap) {
      stepColorWrap.addEventListener('click', async (e) => {
        const btn = e.target.closest('[data-step-col]');
        if (!btn) return;
        state.settings.stepLineColor = btn.dataset.stepCol;
        await FocusDB.saveSettings(state.settings);
        applyTheme();
        renderSettings();
        renderStats();
      });
      stepColorWrap.addEventListener('input', async (e) => {
        if (e.target.id !== 'set-step-custom') return;
        state.settings.stepLineColor = e.target.value.toUpperCase();
        await FocusDB.saveSettings(state.settings);
        applyTheme();
        renderStats();
      });
      stepColorWrap.addEventListener('change', () => renderSettings());
    }

    const scGrid = $('set-studycon-grid');
    if (scGrid) {
      scGrid.addEventListener('click', async (e) => {
        const btn = e.target.closest('[data-studycon-pack]');
        if (!btn) return;
        state.settings.studyconPack = btn.dataset.studyconPack;
        await FocusDB.saveSettings(state.settings);
        $('timer-icon-slot').dataset.level = '';
        renderSettings();
        renderTimerStatic();
        if (state.view === 'stats') renderStats();
      });
    }
    $('set-keep-awake').addEventListener('click', async () => {
      state.settings.keepAwake = !state.settings.keepAwake;
      await FocusDB.saveSettings(state.settings);
      renderSettings();
    });
    const bindNum = (id, key, min, max) => {
      $(id).addEventListener('change', async (e) => {
        const val = Math.min(max, Math.max(min, parseInt(e.target.value, 10) || min));
        e.target.value = val;
        state.settings[key] = val;
        await FocusDB.saveSettings(state.settings);
        renderTimerStatic();
      });
    };
    bindNum('set-pomo-work', 'pomoWorkMin', 1, 180);
    bindNum('set-pomo-break', 'pomoBreakMin', 1, 60);
    bindNum('set-break-min', 'breakMinSec', 5, 3600);

    $('btn-add-subject').addEventListener('click', () => openSubjectEdit(null));
    $('set-subjects-list').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-edit-subj]');
      if (btn) openSubjectEdit(btn.dataset.editSubj);
    });
    $('se-swatches').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-swatch]');
      if (!btn) return;
      selectedSwatchColor = btn.dataset.swatch;
      renderSwatches();
    });
    $('se-cancel').addEventListener('click', () => $('modal-subject-edit').classList.add('hidden'));
    $('se-save').addEventListener('click', async () => {
      const name = $('se-name').value.trim();
      if (!name) return;
      const id = $('se-id').value || `subj_${Date.now()}`;
      await FocusDB.put('subjects', { id, name, color: selectedSwatchColor });
      await reloadAll();
      $('modal-subject-edit').classList.add('hidden');
      renderSettings();
      renderTimerStatic();
    });
    $('se-delete').addEventListener('click', async () => {
      const id = $('se-id').value;
      if (!id || state.subjects.length <= 1) return;
      await FocusDB.del('subjects', id);
      await reloadAll();
      $('modal-subject-edit').classList.add('hidden');
      renderSettings();
      renderTimerStatic();
    });

    $('btn-edit-tags-settings').addEventListener('click', openTagsEditor);
    $('te-list').addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-del-tag]');
      if (!btn) return;
      state.settings.breakTags.splice(parseInt(btn.dataset.delTag, 10), 1);
      await FocusDB.saveSettings(state.settings);
      renderTagsEditorList();
      renderSettings();
    });
    $('te-add').addEventListener('click', async () => {
      let val = $('te-input').value.trim();
      if (!val) return;
      if (!val.startsWith('#')) val = `#${val}`;
      if (!state.settings.breakTags.includes(val)) {
        state.settings.breakTags.push(val);
        await FocusDB.saveSettings(state.settings);
        renderTagsEditorList();
        renderSettings();
      }
      $('te-input').value = '';
    });
    $('te-close').addEventListener('click', () => {
      $('modal-tags-edit').classList.add('hidden');
      if (state.pendingBreak) openBreakLogModal(state.pendingBreak);
    });

    $('btn-export-json').addEventListener('click', async () => {
      const data = await FocusDB.exportAll();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `focus-os-backup-${FocusDB.getStudyDateKey(Date.now(), state.settings.dayResetHour)}.json`;
      a.click();
      URL.revokeObjectURL(url);
    });
    $('btn-import-json').addEventListener('click', () => $('input-import-file').click());
    $('input-import-file').addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      try {
        const parsed = JSON.parse(await file.text());
        await FocusDB.importAll(parsed);
        await reloadAll();
        applyTheme();
        renderAll();
        alert('Backup restored.');
      } catch (err) {
        alert('Could not import file: ' + err.message);
      }
      e.target.value = '';
    });

    const forceBtn = $('btn-force-refresh');
    if (forceBtn) {
      forceBtn.addEventListener('click', async () => {
        try {
          if ('caches' in window) {
            const keys = await caches.keys();
            await Promise.all(keys.map((k) => caches.delete(k)));
          }
          if ('serviceWorker' in navigator) {
            const regs = await navigator.serviceWorker.getRegistrations();
            await Promise.all(regs.map((r) => r.unregister()));
          }
        } catch (_) {}
        window.location.replace(`./index.html?refresh=${Date.now()}`);
      });
    }
  }

  init();
})();
