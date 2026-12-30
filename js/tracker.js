/* Visual Reality Scorecard, 14-Day Heatmap, Nightly Check-In, Calendar Check & Backup */
const TrackerUI = (() => {
  let selectedRating = 'on_budget';

  function el(id) { return document.getElementById(id); }

  function lastNDates(n) {
    const out = [];
    const nowWat = new Date(new Date().toLocaleString('en-US', { timeZone: 'Africa/Lagos' }));
    for (let i = n - 1; i >= 0; i--) {
      const d = new Date(nowWat.getTime() - i * 86400000);
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      const isWeekday = d.getDay() !== 0 && d.getDay() !== 6;
      out.push({ key: `${y}-${m}-${day}`, dayNum: d.getDate(), isWeekday });
    }
    return out;
  }

  function scoreDay(log, isWeekday) {
    let earned = 0;
    const planned = isWeekday ? 230 : 180; // 60 tongues + 60 word + 60 craft + (50 gym on weekdays)
    earned += Math.min(60, log.tonguesMins || 0);
    earned += Math.min(60, log.wordMins || 0);
    earned += log.craftDone ? 60 : 0;
    if (isWeekday) earned += log.gymDone ? 50 : 0;
    const pct = Math.round((earned / planned) * 100);
    return { earned, planned, pct };
  }

  function levelClass(pct, hasActivity) {
    if (!hasActivity && pct === 0) return '';
    if (pct >= 80) return 'lvl-high';
    if (pct >= 50) return 'lvl-mid';
    return 'lvl-low';
  }

  function barRow(label, actual, target, unit) {
    const pct = Math.min(100, Math.round((actual / target) * 100));
    const color = pct >= 85 ? 'var(--emerald)' : (pct >= 50 ? 'var(--gold)' : 'var(--danger)');
    return `
      <div class="budget-row">
        <div class="budget-head"><span>${label}</span><span>${actual}${unit} / ${target}${unit} (${pct}%)</span></div>
        <div class="bar-bg"><div class="bar-fill" style="width:${pct}%;background:${color};"></div></div>
      </div>
    `;
  }

  function renderHeatmap(container, days14, logs14) {
    if (!container) return;
    container.innerHTML = days14.map((d, idx) => {
      const l = logs14[idx];
      const sc = scoreDay(l, d.isWeekday);
      const active = sc.earned > 0 || (l.sleepHrs || 0) > 0 || !!l.realityStatus;
      const cls = levelClass(sc.pct, active);
      return `<div class="heat-cell ${cls}" title="${d.key}: ${sc.pct}% (${sc.earned}/${sc.planned}m)">${d.dayNum}</div>`;
    }).join('');
  }

  function renderTomorrowPreview() {
    const box = el('tomorrowPreview');
    if (!box || !window.ScheduleEngine || !ScheduleEngine.getTomorrow) return;
    const tm = ScheduleEngine.getTomorrow();
    if (!tm) return;
    const hrs = (tm.plannedMins / 60).toFixed(1);
    const lines = tm.blocks.map((b) => `<div style="margin-top:4px;"><strong>${ScheduleEngine.formatTime(b.start)}</strong>: ${b.title}</div>`).join('');
    box.innerHTML = `
      <div><strong>${tm.day.label}</strong> (${tm.dateKey}) | Core budget: <strong>${hrs} hrs</strong> | Lights out: <strong>${ScheduleEngine.formatTime(tm.day.lightsOut)}</strong></div>
      <div class="mt-1">${lines}</div>
      <div class="dim mt-1">Tap below to check tomorrow's court dates, Clearwater matters, and external invites before bed.</div>
    `;
  }

  async function refresh() {
    const days14 = lastNDates(14);
    const logs14 = await Promise.all(days14.map((d) => AppDB.getLog(d.key)));
    const days7 = days14.slice(7);
    const logs7 = logs14.slice(7);

    const tonguesDays = logs7.filter((l) => (l.tonguesMins || 0) >= 45).length;
    const wordDays = logs7.filter((l) => (l.wordMins || 0) >= 30).length;
    const gymDays = logs7.filter((l) => l.gymDone).length;
    const craftDays = logs7.filter((l) => l.craftDone).length;

    const sleepLogs7 = logs7.filter((l) => (l.sleepHrs || 0) > 0);
    const avgSleep = sleepLogs7.length
      ? (sleepLogs7.reduce((a, b) => a + b.sleepHrs, 0) / sleepLogs7.length).toFixed(1)
      : '0.0';

    let planned7 = 0;
    let actual7 = 0;
    days7.forEach((d, idx) => {
      const sc = scoreDay(logs7[idx], d.isWeekday);
      planned7 += sc.planned;
      actual7 += sc.earned;
    });
    const realism7 = planned7 > 0 ? Math.round((actual7 / planned7) * 100) : 0;

    const todayMeta = days14[days14.length - 1];
    const todayLog = logs14[logs14.length - 1];
    const todayScore = scoreDay(todayLog, todayMeta.isWeekday);

    const badge = el('todayRealismBadge');
    if (badge) {
      badge.textContent = `${todayScore.pct}% today`;
      badge.className = 'pill ' + (todayScore.pct >= 80 ? 'pill-emerald' : (todayScore.pct >= 50 ? 'pill-gold' : 'pill-danger'));
    }

    const grid = el('nowStreaks');
    if (grid) {
      grid.innerHTML = `
        <div class="streak-box"><div class="streak-val">${tonguesDays}/7</div><div class="streak-lbl">Tongues</div></div>
        <div class="streak-box"><div class="streak-val">${wordDays}/7</div><div class="streak-lbl">Word</div></div>
        <div class="streak-box"><div class="streak-val">${gymDays}/5</div><div class="streak-lbl">Gym</div></div>
        <div class="streak-box"><div class="streak-val">${craftDays}/7</div><div class="streak-lbl">Craft</div></div>
      `;
    }

    const barsBox = el('todayBudgetBars');
    if (barsBox) {
      barsBox.innerHTML = [
        barRow('Hour 1: Tongues', todayLog.tonguesMins || 0, 60, 'm'),
        barRow('Hour 2: Word & NRCC', todayLog.wordMins || 0, 60, 'm'),
        todayMeta.isWeekday ? barRow('Weekday Gym', todayLog.gymDone ? 50 : 0, 50, 'm') : '',
        barRow('Personal Mastery Craft', todayLog.craftDone ? 60 : 0, 60, 'm'),
        barRow('Sleep Protection', todayLog.sleepHrs || 0, 7, 'h')
      ].join('');
    }

    renderHeatmap(el('nowHeatmap'), days14, logs14);
    renderHeatmap(el('modalHeatmap'), days14, logs14);

    const sleepLbl = el('todaySleepLabel');
    if (sleepLbl) {
      sleepLbl.textContent = todayLog.sleepHrs ? `Slept: ${todayLog.sleepHrs} hrs` : 'Target: 6.75 to 7.5 hrs';
    }

    const verdictBox = el('realityVerdictBox');
    if (verdictBox) {
      let verdict = 'On track: keep protecting your sleep and morning watch.';
      if (actual7 === 0) verdict = 'Day 1 baseline: log your blocks today to start measuring reality vs plans.';
      else if (realism7 >= 80) verdict = 'Realistic & faithful: your daily time budget matches your lived execution.';
      else if (realism7 >= 55) verdict = 'Slightly stretched: protect the Joshua 1:8 floor first and trim extra evening tasks.';
      else verdict = 'Overloaded budget: scale back non-core commitments so you finish well rather than chasing wishes.';

      verdictBox.innerHTML = `
        <div class="eyebrow" style="font-size:10px;">7-DAY TIME-BUDGET REALITY</div>
        <div style="font-size:16px;font-weight:700;margin-top:4px;">${(actual7 / 60).toFixed(1)}h actual / ${(planned7 / 60).toFixed(1)}h budgeted (${realism7}%)</div>
        <div class="muted mt-1">${verdict}</div>
      `;
    }

    const statsBox = el('progressStats');
    if (statsBox) {
      statsBox.innerHTML = `
        <div class="streak-grid">
          <div class="streak-box"><div class="streak-val">${tonguesDays}/7</div><div class="streak-lbl">Tongues</div></div>
          <div class="streak-box"><div class="streak-val">${wordDays}/7</div><div class="streak-lbl">Word</div></div>
          <div class="streak-box"><div class="streak-val">${gymDays}/5</div><div class="streak-lbl">Gym</div></div>
          <div class="streak-box"><div class="streak-val">${avgSleep}h</div><div class="streak-lbl">Avg Sleep</div></div>
        </div>
        <p class="muted mt-2">Today: ${todayLog.tonguesMins || 0}m tongues (${todayLog.tonguesResets || 0} resets) | ${todayLog.wordMins || 0}m Word/NRCC | Craft: ${todayLog.craftDone ? 'Done' : 'Pending'}</p>
      `;
    }

    // Sync nightly check-in inputs with today's saved entry
    if (todayLog.sleepHrs) el('sleepInput').value = String(todayLog.sleepHrs);
    if (todayLog.realityNote) el('realityNoteInput').value = todayLog.realityNote;
    if (todayLog.realityStatus) {
      selectedRating = todayLog.realityStatus;
      document.querySelectorAll('#realityRatingPills .pill').forEach((p) => {
        p.classList.toggle('active', p.dataset.rating === selectedRating);
      });
    }

    // Recent check-ins
    const historyEl = el('realityHistoryList');
    if (historyEl) {
      const recent = logs14
        .filter((l) => l.realityStatus || l.realityNote)
        .slice(-5)
        .reverse();
      if (!recent.length) {
        historyEl.innerHTML = '<div class="dim">No nightly reality check-ins saved yet. Start tonight before bed.</div>';
      } else {
        const labelMap = { on_budget: 'On Budget', stretched: 'Stretched', overloaded: 'Overloaded' };
        historyEl.innerHTML = recent.map((l) => `
          <div class="reality-log-item">
            <strong>${l.date}</strong> <span class="pill pill-gold" style="padding:2px 8px;font-size:10px;">${labelMap[l.realityStatus] || 'Checked'}</span>
            ${l.realityNote ? `<div class="muted mt-1">${l.realityNote}</div>` : ''}
          </div>
        `).join('');
      }
    }

    renderTomorrowPreview();
  }

  function openRealityReview() {
    refresh();
    el('progressDialog').showModal();
  }

  async function init() {
    el('btnProgress').addEventListener('click', openRealityReview);
    el('btnCloseProgress').addEventListener('click', () => el('progressDialog').close());
    el('btnLogSleep').addEventListener('click', openRealityReview);
    const openRevBtn = el('btnOpenRealityReview');
    if (openRevBtn) openRevBtn.addEventListener('click', openRealityReview);

    document.querySelectorAll('#realityRatingPills .pill').forEach((p) => {
      p.addEventListener('click', () => {
        selectedRating = p.dataset.rating;
        document.querySelectorAll('#realityRatingPills .pill').forEach((x) => {
          x.classList.toggle('active', x === p);
        });
      });
    });

    el('btnSaveSleep').addEventListener('click', async () => {
      const hrs = parseFloat(el('sleepInput').value) || 0;
      const wat = ScheduleEngine.getWATNow();
      const log = await AppDB.getLog(wat.dateKey);
      log.sleepHrs = hrs;
      await AppDB.saveLog(log);
      refresh();
      AppUI.toast(`Logged ${hrs} hrs of sleep.`);
    });

    const saveRevBtn = el('btnSaveRealityCheck');
    if (saveRevBtn) {
      saveRevBtn.addEventListener('click', async () => {
        const wat = ScheduleEngine.getWATNow();
        const log = await AppDB.getLog(wat.dateKey);
        log.realityStatus = selectedRating;
        log.realityNote = el('realityNoteInput').value.trim();
        const hrs = parseFloat(el('sleepInput').value);
        if (hrs > 0) log.sleepHrs = hrs;
        await AppDB.saveLog(log);
        refresh();
        AppUI.toast('Nightly Reality Check-In saved!');
      });
    }

    const gcalBtn = el('btnOpenGCal');
    if (gcalBtn) {
      gcalBtn.addEventListener('click', () => {
        if (window.AndroidBridge && window.AndroidBridge.openGoogleCalendar) {
          window.AndroidBridge.openGoogleCalendar();
        } else {
          window.open('https://calendar.google.com', '_blank', 'noopener');
        }
      });
    }

    el('btnEnableNotif').addEventListener('click', async () => {
      if (window.AndroidBridge && window.AndroidBridge.isNative()) {
        window.AndroidBridge.scheduleAlarms();
        AppUI.toast('Native weekly WAT alarms refreshed!');
        return;
      }
      if (!('Notification' in window)) return AppUI.toast('Notifications not supported on this browser.');
      const perm = await Notification.requestPermission();
      AppUI.toast(perm === 'granted' ? 'Block notifications enabled!' : 'Notifications declined.');
    });

    if (window.AndroidBridge && window.AndroidBridge.isNative()) {
      const batBtn = el('btnAndroidBattery');
      const alarmBtn = el('btnAndroidAlarms');
      const setSyncBtn = el('btnSettingsSyncNow');
      if (batBtn) {
        batBtn.classList.remove('hidden');
        batBtn.addEventListener('click', () => window.AndroidBridge.openAppSettings());
      }
      if (alarmBtn) {
        alarmBtn.classList.remove('hidden');
        alarmBtn.addEventListener('click', () => window.AndroidBridge.openExactAlarmSettings());
      }
      if (setSyncBtn) {
        setSyncBtn.classList.remove('hidden');
        setSyncBtn.addEventListener('click', () => {
          window.AndroidBridge.syncSermonsNow();
          AppUI.toast('Syncing NRCC sermons in background...');
        });
      }
    }

    el('btnExportBackup').addEventListener('click', async () => {
      const payload = await AppDB.exportJSON();
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `joshua18-backup-${ScheduleEngine.getWATNow().dateKey}.json`;
      a.click();
      URL.revokeObjectURL(url);
      AppUI.toast('Backup exported.');
    });

    el('importBackupInput').addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      try {
        const text = await file.text();
        await AppDB.importJSON(JSON.parse(text));
        refresh();
        AppUI.toast('Backup restored successfully!');
      } catch (err) {
        AppUI.toast('Could not restore backup file.');
      }
    });

    await refresh();
  }

  return { init, refresh, openRealityReview };
})();
