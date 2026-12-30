/* Signature Prayer Guard v2.0: Voice Calibration, Echo Cancellation, Sway Analytics & Permanent SQLite Logging */
const PrayerEngine = (() => {
  const TARGET_SEC = 60 * 60;
  const LAP_SEC = 15 * 60;

  let cfg = {
    mode: 'strict',
    sensitivity: 18,
    nudgeSec: 20,
    resetSec: 45,
    voicePrompt: true,
    useMic: true
  };

  let running = false;
  let elapsedSec = 0;
  let silenceSec = 0;
  let nudged = false;
  let resets = 0;
  let nudges = 0;
  let currentFocusSec = 0;
  let longestFocusSec = 0;
  let firstSwaySec = -1;
  let lastLevel = 0;
  let voiceMatched = false;
  let calibrated = false;
  let nativeCompletedHandled = false;

  const hasNative = () => !!(window.AndroidBridge && window.AndroidBridge.isNative());
  function el(id) { return document.getElementById(id); }

  function fmt(s) {
    const val = Math.max(0, Math.floor(s || 0));
    const m = Math.floor(val / 60);
    const sec = val % 60;
    return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  }

  function render() {
    el('prayTimer').textContent = fmt(elapsedSec);
    el('prayResetsBadge').textContent = `Nudges: ${nudges} | Resets: ${resets}`;
    const fp = el('prayFocusPill');
    if (fp) fp.textContent = `Focus: ${fmt(currentFocusSec)}`;
    const sp = el('praySwayPill');
    if (sp) sp.textContent = firstSwaySec > 0 ? `First sway: ${fmt(firstSwaySec)}` : 'First sway: --';

    const vmb = el('voiceMatchBadge');
    if (vmb) {
      if (running && voiceMatched) {
        vmb.textContent = calibrated ? 'Your Voice ✓' : 'Voice Active ✓';
        vmb.className = 'pill pill-emerald';
      } else if (calibrated) {
        vmb.textContent = 'My Voice Ready';
        vmb.className = 'pill pill-gold';
      } else {
        vmb.textContent = 'Standard Mic';
        vmb.className = 'pill';
      }
    }

    for (let i = 0; i < 4; i++) {
      const lapStart = i * LAP_SEC;
      const pct = Math.max(0, Math.min(100, ((elapsedSec - lapStart) / LAP_SEC) * 100));
      el(`lap${i}`).style.width = `${pct}%`;
    }
    el('micMeterFill').style.width = `${lastLevel}%`;
    el('micThreshLine').style.left = `${cfg.sensitivity}%`;
  }

  function setStatus(text, ringClass = '') {
    el('voiceStatus').textContent = text;
    const ring = el('voiceRing');
    ring.classList.remove('speaking', 'warning', 'reset-flash');
    if (ringClass) ring.classList.add(ringClass);
  }

  function refreshVoiceProfileUI() {
    if (!hasNative() || !window.AndroidBridge.getVoiceProfileJson) return;
    try {
      const p = JSON.parse(window.AndroidBridge.getVoiceProfileJson() || '{}');
      calibrated = !!p.calibrated;
      const pill = el('vpStatusPill');
      const resetBtn = el('btnResetVoice');
      const calBtn = el('btnCalibrateVoice');
      if (calibrated) {
        if (pill) { pill.textContent = 'Calibrated ✓'; pill.className = 'pill pill-emerald'; }
        if (resetBtn) resetBtn.classList.remove('hidden');
        if (calBtn) calBtn.textContent = 'Re-Calibrate My Voice';
      } else {
        if (pill) { pill.textContent = 'Not Calibrated'; pill.className = 'pill'; }
        if (resetBtn) resetBtn.classList.add('hidden');
        if (calBtn) calBtn.textContent = 'Calibrate My Voice (15s)';
      }
      render();
    } catch (_) {}
  }

  function startSession() {
    if (running) return;
    running = true;
    nativeCompletedHandled = false;
    el('btnPrayStart').textContent = 'Praying...';
    el('btnPrayStart').disabled = true;

    if (hasNative()) {
      setStatus('Listening (auto-saving)...', 'speaking');
      window.AndroidBridge.startPrayerGuard(
        cfg.mode,
        cfg.sensitivity,
        cfg.nudgeSec,
        cfg.resetSec,
        cfg.voicePrompt,
        cfg.useMic
      );
      return;
    }

    // Browser fallback timer
    setStatus('Timer running (install APK for live mic & voiceprint).', 'speaking');
    window._browserPrayTimer = setInterval(() => {
      elapsedSec += 1;
      currentFocusSec += 1;
      render();
    }, 1000);
  }

  function finishSession(completedGoal = false) {
    if (hasNative()) {
      try { window.AndroidBridge.stopPrayerGuard(); } catch (_) {}
    } else {
      clearInterval(window._browserPrayTimer);
    }
    running = false;
    el('btnPrayStart').textContent = 'Start Praying';
    el('btnPrayStart').disabled = false;
    setStatus(completedGoal ? '60-minute goal saved!' : 'Saved to permanent Ledger.', '');
    if (window.TrackerUI) setTimeout(() => TrackerUI.refresh(), 300);
    AppUI.toast(completedGoal ? '60 minutes completed and permanently saved!' : 'Prayer session saved to your permanent Ledger.');
  }

  async function saveCfg() {
    await AppDB.setKV('prayCfg', cfg);
    if (hasNative()) {
      try {
        window.AndroidBridge.updatePrayerConfig(
          cfg.mode,
          cfg.sensitivity,
          cfg.nudgeSec,
          cfg.resetSec,
          cfg.voicePrompt,
          cfg.useMic
        );
      } catch (_) {}
    }
  }

  window.onNativePrayerUpdate = (state) => {
    if (!state) return;
    elapsedSec = state.elapsedSec || 0;
    resets = state.resets || 0;
    nudges = state.nudges || 0;
    currentFocusSec = state.currentFocusSec || 0;
    longestFocusSec = state.longestFocusSec || 0;
    firstSwaySec = state.firstSwaySec !== undefined ? state.firstSwaySec : -1;
    lastLevel = state.level || 0;
    voiceMatched = !!state.voiceMatched;
    if (state.calibrated !== undefined) calibrated = !!state.calibrated;
    running = !!state.running;
    el('btnPrayStart').textContent = running ? 'Praying...' : 'Start Praying';
    el('btnPrayStart').disabled = running;
    setStatus(state.status || (running ? 'Listening...' : 'Ready to begin'), state.ringClass || '');
    render();
    if (state.completed && !nativeCompletedHandled) {
      nativeCompletedHandled = true;
      finishSession(true);
    }
  };

  window.onVoiceCalibrationProgress = (pct, msg) => {
    const wrap = el('vpProgressWrap');
    const fill = el('vpProgressFill');
    const txt = el('vpStatusMsg');
    if (wrap) wrap.classList.remove('hidden');
    if (fill) fill.style.width = `${pct}%`;
    if (txt) txt.textContent = msg;
  };

  window.onVoiceCalibrationDone = (ok, msg) => {
    const txt = el('vpStatusMsg');
    const btn = el('btnCalibrateVoice');
    if (btn) btn.disabled = false;
    if (txt) txt.textContent = msg;
    AppUI.toast(ok ? 'My Voice profile saved!' : 'Voice calibration needs another try.');
    refreshVoiceProfileUI();
  };

  async function init() {
    const saved = await AppDB.getKV('prayCfg', null);
    if (saved) cfg = { ...cfg, ...saved };

    el('micSensitivity').value = cfg.sensitivity;
    el('sensVal').textContent = cfg.sensitivity;
    el('nudgeSec').value = cfg.nudgeSec;
    el('resetSec').value = cfg.resetSec;
    el('chkVoicePrompt').checked = cfg.voicePrompt;
    el('chkUseMic').checked = cfg.useMic;

    document.querySelectorAll('#prayModeTabs .seg-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.mode === cfg.mode);
      b.addEventListener('click', () => {
        cfg.mode = b.dataset.mode;
        document.querySelectorAll('#prayModeTabs .seg-btn').forEach((x) => x.classList.toggle('active', x === b));
        saveCfg();
      });
    });

    el('micSensitivity').addEventListener('input', (e) => {
      cfg.sensitivity = Number(e.target.value);
      el('sensVal').textContent = cfg.sensitivity;
      el('micThreshLine').style.left = `${cfg.sensitivity}%`;
      saveCfg();
    });
    el('nudgeSec').addEventListener('change', (e) => { cfg.nudgeSec = Math.max(10, Number(e.target.value) || 20); saveCfg(); });
    el('resetSec').addEventListener('change', (e) => { cfg.resetSec = Math.max(20, Number(e.target.value) || 45); saveCfg(); });
    el('chkVoicePrompt').addEventListener('change', (e) => { cfg.voicePrompt = e.target.checked; saveCfg(); });
    el('chkUseMic').addEventListener('change', (e) => { cfg.useMic = e.target.checked; saveCfg(); });

    el('btnPrayStart').addEventListener('click', startSession);
    el('btnPrayGrace').addEventListener('click', () => {
      if (!running) return AppUI.toast('Start the prayer clock first.');
      if (hasNative()) window.AndroidBridge.pausePrayerGuard(60);
      AppUI.toast('60-second grace pause active.');
    });
    el('btnPrayStop').addEventListener('click', () => finishSession(false));
    el('btnNightAltar').addEventListener('click', () => {
      document.body.classList.toggle('night-altar');
      AppUI.toast(document.body.classList.contains('night-altar') ? 'Night Altar Mode ON' : 'Night Altar Mode OFF');
    });
    el('btnPrayConfDrawer').addEventListener('click', () => {
      if (window.BibleUI) BibleUI.openTodayConfModal();
    });

    el('btnCalibrateVoice')?.addEventListener('click', () => {
      if (!hasNative() || !window.AndroidBridge.startVoiceCalibration) {
        return AppUI.toast('Install the Android APK to calibrate your voice.');
      }
      if (running) return AppUI.toast('End the current prayer session before calibrating.');
      el('btnCalibrateVoice').disabled = true;
      el('vpProgressWrap').classList.remove('hidden');
      el('vpStatusMsg').textContent = 'Starting 15-second calibration...';
      window.AndroidBridge.startVoiceCalibration();
    });

    el('btnResetVoice')?.addEventListener('click', () => {
      if (hasNative() && window.AndroidBridge.clearVoiceProfile) {
        window.AndroidBridge.clearVoiceProfile();
      }
      calibrated = false;
      el('vpStatusMsg').textContent = 'Voice profile cleared.';
      refreshVoiceProfileUI();
    });

    refreshVoiceProfileUI();
    render();
  }

  return { init, startSession };
})();
