/* Permanent SQLite Ledger, Weekly Direction Report, Carryover & Google Sheets Sync */
const TrackerUI = (() => {
  const DEFAULT_SHEET_URL = 'https://docs.google.com/spreadsheets/d/1BVOI41I9E_uVCZlKPdHsRUbbkBe5NJIs-HpZlvsS070/edit';
  const hasNative = () => !!(window.AndroidBridge && window.AndroidBridge.isNative() && window.AndroidBridge.getLedgerDashboardJson);
  function el(id) { return document.getElementById(id); }

  function fmtSec(sec) {
    const s = Math.max(0, Math.floor(sec || 0));
    if (s <= 0) return '--';
    const m = Math.floor(s / 60);
    const r = s % 60;
    return m > 0 ? `${m}m ${r}s` : `${r}s`;
  }

  function barRow(label, actual, target) {
    const pct = Math.min(100, Math.round((actual / target) * 100));
    const color = pct >= 80 ? 'var(--emerald)' : (pct >= 45 ? 'var(--gold)' : 'var(--danger)');
    return `
      <div class="budget-row">
        <div class="budget-head"><span>${label}</span><span>${actual}m / ${target}m (${pct}%)</span></div>
        <div class="bar-bg"><div class="bar-fill" style="width:${pct}%;background:${color};"></div></div>
      </div>
    `;
  }

  function heatClass(pct, total) {
    if (total === 0) return '';
    if (pct >= 80) return 'lvl-high';
    if (pct >= 45) return 'lvl-mid';
    return 'lvl-low';
  }

  async function loadDashboard() {
    if (hasNative()) {
      try {
        return JSON.parse(window.AndroidBridge.getLedgerDashboardJson());
      } catch (_) {}
    }
    // Lightweight browser fallback
    const today = ScheduleEngine.getWATNow().dateKey;
    const log = await AppDB.getLog(today);
    const tm = log.tonguesMins || 0;
    const wm = log.wordMins || 0;
    const cm = log.craftDone ? 45 : 0;
    return {
      today: { date: today, tonguesMins: tm, wordMins: wm, craftMins: cm, longestFocusSec: 0, firstSwaySec: -1, nudges: 0, resets: 0 },
      carryover: { tongues: 0, word: 0, craft: 0, summary: '' },
      week: { tonguesMin: tm, wordMin: wm, craftMin: cm, totalMin: tm + wm + cm, targetMin: 1155, pct: Math.round(((tm + wm + cm) / 1155) * 100), avgFirstSwaySec: 0, bestFocusSec: 0, totalNudges: 0, directionStatus: 'Browser Preview', directionNote: 'Install the Android APK for permanent SQLite logging and voiceprint sway telemetry.' },
      heatmap14: [],
      recentSessions: [],
      unsyncedCount: 0
    };
  }

  async function refresh() {
    const d = await loadDashboard();
    if (!d) return;

    // 1. Today tab auto-tracked bars
    const t = d.today;
    const todayPct = Math.min(100, Math.round(((Math.min(60, t.tonguesMins) + Math.min(60, t.wordMins) + Math.min(45, t.craftMins)) / 165) * 100));
    const badge = el('todayRealismBadge');
    if (badge) {
      badge.textContent = `${todayPct}% today`;
      badge.className = 'pill ' + (todayPct >= 80 ? 'pill-emerald' : (todayPct >= 45 ? 'pill-gold' : 'pill-danger'));
    }
    const barsEl = el('todayAutoBars');
    if (barsEl) {
      barsEl.innerHTML = [
        barRow('Hour 1: Tongues', t.tonguesMins, 60),
        barRow('Hour 2: Word & NRCC', t.wordMins, 60),
        barRow('Craft Reading', t.craftMins, 45)
      ].join('');
    }

    const coBox = el('carryoverBox');
    if (coBox) {
      if (d.carryover && d.carryover.summary) {
        coBox.classList.remove('hidden');
        coBox.innerHTML = `<div class="eyebrow" style="font-size:10px;">CARRYOVER PRIORITY</div><div class="muted mt-1">${d.carryover.summary}. Prioritised ahead of optional tasks today.</div>`;
      } else {
        coBox.classList.add('hidden');
      }
    }

    // 2. Ledger tab weekly direction
    const w = d.week;
    if (el('ledgerDirTitle')) el('ledgerDirTitle').textContent = `${w.directionStatus} (${w.pct}%)`;
    if (el('ledgerDirNote')) el('ledgerDirNote').textContent = w.directionNote;
    if (el('ledgerWeekGrid')) {
      el('ledgerWeekGrid').innerHTML = `
        <div class="streak-box"><div class="streak-val">${(w.tonguesMin / 60).toFixed(1)}h</div><div class="streak-lbl">Tongues</div></div>
        <div class="streak-box"><div class="streak-val">${(w.wordMin / 60).toFixed(1)}h</div><div class="streak-lbl">Word</div></div>
        <div class="streak-box"><div class="streak-val">${(w.craftMin / 60).toFixed(1)}h</div><div class="streak-lbl">Craft</div></div>
        <div class="streak-box"><div class="streak-val">${fmtSec(w.avgFirstSwaySec)}</div><div class="streak-lbl">Avg Sway</div></div>
      `;
    }

    // 3. 14-day heatmap
    const hm = el('ledgerHeatmap');
    if (hm) {
      hm.innerHTML = (d.heatmap14 || []).map((day) => {
        const cls = heatClass(day.pct, day.totalMins);
        return `<div class="heat-cell ${cls}" title="${day.date}: ${day.totalMins}m (${day.pct}%)">${day.dayNum}</div>`;
      }).join('');
    }

    // 4. Recent prayer sessions with sway analytics
    const sList = el('ledgerSessionsList');
    if (sList) {
      const rows = d.recentSessions || [];
      if (!rows.length) {
        sList.innerHTML = '<p class="muted">No recorded prayer sessions yet. Start Praying and every 10 seconds will save permanently here.</p>';
      } else {
        sList.innerHTML = rows.map((r) => `
          <div class="reality-log-item">
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <strong>${r.date} | ${r.startWat}-${r.endWat}</strong>
              <span class="pill ${r.synced ? 'pill-emerald' : 'pill-gold'}" style="padding:2px 8px;font-size:10px;">${(r.durationSec / 60).toFixed(1)}m</span>
            </div>
            <div class="dim mt-1">First sway: ${fmtSec(r.firstSwaySec)} | Best focus: ${fmtSec(r.longestFocusSec)} | Nudges: ${r.nudges} | Resets: ${r.resets}</div>
          </div>
        `).join('');
      }
    }

    // 5. Sync badge
    const syncBadge = el('ledgerSyncBadge');
    if (syncBadge) {
      syncBadge.textContent = d.unsyncedCount > 0 ? `${d.unsyncedCount} Pending` : 'All Synced';
      syncBadge.className = 'pill ' + (d.unsyncedCount > 0 ? 'pill-gold' : 'pill-emerald');
    }
  }

  window.onLedgerSyncResult = (ok, msg) => {
    const msgEl = el('ledgerSyncMsg');
    if (msgEl) msgEl.textContent = msg;
    AppUI.toast(ok ? 'Synced to Google Sheets!' : msg);
    refresh();
  };

  async function init() {
    if (hasNative()) {
      const batBtn = el('btnAndroidBattery');
      const alarmBtn = el('btnAndroidAlarms');
      if (batBtn) {
        batBtn.classList.remove('hidden');
        batBtn.addEventListener('click', () => window.AndroidBridge.openAppSettings());
      }
      if (alarmBtn) {
        alarmBtn.classList.remove('hidden');
        alarmBtn.addEventListener('click', () => window.AndroidBridge.openExactAlarmSettings());
      }
      if (window.AndroidBridge.getSheetsSyncUrl) {
        el('sheetsUrlInput').value = window.AndroidBridge.getSheetsSyncUrl() || '';
      }
    }

    el('btnSaveSheetsUrl')?.addEventListener('click', () => {
      const url = el('sheetsUrlInput').value.trim();
      if (hasNative()) {
        window.AndroidBridge.setSheetsSyncUrl(url);
        window.AndroidBridge.syncLedgerToSheetsNow();
      } else {
        AppUI.toast('Install the Android APK for automatic Google Sheets sync.');
      }
    });

    el('btnOpenGoogleSheet')?.addEventListener('click', () => {
      const link = (hasNative() && window.AndroidBridge.getGoogleSheetLink) ? window.AndroidBridge.getGoogleSheetLink() : DEFAULT_SHEET_URL;
      window.open(link, '_blank', 'noopener');
    });

    el('btnExportCsv')?.addEventListener('click', () => {
      const csv = hasNative() ? window.AndroidBridge.exportLedgerCsv() : 'Type,Date,Minutes\n';
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `joshua18-ledger-${ScheduleEngine.getWATNow().dateKey}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      AppUI.toast('Ledger CSV exported.');
    });

    el('btnEnableNotif')?.addEventListener('click', async () => {
      if (hasNative()) {
        window.AndroidBridge.scheduleAlarms();
        AppUI.toast('Weekly alarms & smart catch-up nudges refreshed!');
        return;
      }
      if ('Notification' in window) {
        const perm = await Notification.requestPermission();
        AppUI.toast(perm === 'granted' ? 'Notifications enabled.' : 'Notifications declined.');
      }
    });

    el('btnExportBackup')?.addEventListener('click', async () => {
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

    el('importBackupInput')?.addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      try {
        await AppDB.importJSON(JSON.parse(await file.text()));
        refresh();
        AppUI.toast('Backup restored!');
      } catch (_) {
        AppUI.toast('Could not restore backup.');
      }
    });

    await refresh();
  }

  return { init, refresh, openRealityReview: () => AppUI.switchTab('ledger') };
})();
