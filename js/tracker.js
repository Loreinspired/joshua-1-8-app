/* Streaks, Sleep Tracker, Notifications & JSON Backup/Restore */
const TrackerUI = (() => {
  function el(id) { return document.getElementById(id); }

  function last7Dates() {
    const out = [];
    const base = new Date();
    for (let i = 6; i >= 0; i--) {
      const d = new Date(base.getTime() - i * 86400000);
      out.push(d.toISOString().slice(0, 10));
    }
    return out;
  }

  async function refresh() {
    const dates = last7Dates();
    const logs = await Promise.all(dates.map((d) => AppDB.getLog(d)));
    const tonguesDays = logs.filter((l) => (l.tonguesMins || 0) >= 45).length;
    const wordDays = logs.filter((l) => (l.wordMins || 0) >= 30).length;
    const gymDays = logs.filter((l) => l.gymDone).length;
    const craftDays = logs.filter((l) => l.craftDone).length;
    const sleepLogs = logs.filter((l) => (l.sleepHrs || 0) > 0);
    const avgSleep = sleepLogs.length
      ? (sleepLogs.reduce((a, b) => a + b.sleepHrs, 0) / sleepLogs.length).toFixed(1)
      : '0.0';

    const grid = el('nowStreaks');
    grid.innerHTML = `
      <div class="streak-box"><div class="streak-val">${tonguesDays}/7</div><div class="streak-lbl">Tongues</div></div>
      <div class="streak-box"><div class="streak-val">${wordDays}/7</div><div class="streak-lbl">Word</div></div>
      <div class="streak-box"><div class="streak-val">${gymDays}/5</div><div class="streak-lbl">Gym</div></div>
      <div class="streak-box"><div class="streak-val">${craftDays}/7</div><div class="streak-lbl">Craft</div></div>
    `;

    const today = ScheduleEngine.getWATNow();
    const todayLog = await AppDB.getLog(today.dateKey);
    el('todaySleepLabel').textContent = todayLog.sleepHrs ? `Slept: ${todayLog.sleepHrs} hrs` : 'Target: 6.75 to 7.5 hrs';

    el('progressStats').innerHTML = `
      <div class="streak-grid">
        <div class="streak-box"><div class="streak-val">${tonguesDays}/7</div><div class="streak-lbl">Tongues</div></div>
        <div class="streak-box"><div class="streak-val">${wordDays}/7</div><div class="streak-lbl">Word</div></div>
        <div class="streak-box"><div class="streak-val">${gymDays}/5</div><div class="streak-lbl">Gym</div></div>
        <div class="streak-box"><div class="streak-val">${avgSleep}h</div><div class="streak-lbl">Avg Sleep</div></div>
      </div>
      <p class="muted mt-2">Today: ${todayLog.tonguesMins || 0}m tongues (${todayLog.tonguesResets || 0} resets) | ${todayLog.wordMins || 0}m Word/NRCC | Craft: ${todayLog.craftDone ? 'Done' : 'Pending'}</p>
    `;
  }

  async function init() {
    el('btnProgress').addEventListener('click', () => {
      refresh();
      el('progressDialog').showModal();
    });
    el('btnCloseProgress').addEventListener('click', () => el('progressDialog').close());
    el('btnLogSleep').addEventListener('click', () => {
      refresh();
      el('progressDialog').showModal();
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
      if (batBtn) {
        batBtn.classList.remove('hidden');
        batBtn.addEventListener('click', () => window.AndroidBridge.openAppSettings());
      }
      if (alarmBtn) {
        alarmBtn.classList.remove('hidden');
        alarmBtn.addEventListener('click', () => window.AndroidBridge.openExactAlarmSettings());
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

  return { init, refresh };
})();
