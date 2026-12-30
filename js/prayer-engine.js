/* Signature Prayer Accountability Engine: 100% On-Device Mic Silence-Nudge & Clock Reset */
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
  let pausedForGrace = false;
  let elapsedSec = 0;
  let silenceSec = 0;
  let nudged = false;
  let resets = 0;
  let tickTimer = null;
  let vadTimer = null;
  let audioCtx = null;
  let analyser = null;
  let micStream = null;
  let wakeLock = null;
  let graceUntil = 0;
  let lastLevel = 0;

  function el(id) { return document.getElementById(id); }

  function fmt(s) {
    const m = Math.floor(s / 60);
    const sec = Math.floor(s % 60);
    return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  }

  function beep(freq = 520, dur = 0.25) {
    try {
      const ctx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.08, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + dur);
    } catch (_) {}
  }

  function vibrate(pattern) {
    if (navigator.vibrate) navigator.vibrate(pattern);
  }

  function speakPrompt(text) {
    if (!cfg.voicePrompt || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.rate = 0.96;
      u.pitch = 0.95;
      u.volume = 0.85;
      window.speechSynthesis.speak(u);
    } catch (_) {}
  }

  async function requestWakeLock() {
    if ('wakeLock' in navigator) {
      try {
        wakeLock = await navigator.wakeLock.request('screen');
      } catch (_) {}
    }
  }

  function releaseWakeLock() {
    if (wakeLock) {
      wakeLock.release().catch(() => {});
      wakeLock = null;
    }
  }

  async function startMic() {
    if (!cfg.useMic) return false;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      el('micPrivacyNote').textContent = 'Mic unavailable in this browser. Running in manual timer mode.';
      return false;
    }
    try {
      micStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
      });
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      const src = audioCtx.createMediaStreamSource(micStream);
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 512;
      src.connect(analyser);
      el('micPrivacyNote').textContent = 'Mic active on-device only. Zero audio is recorded or uploaded.';
      return true;
    } catch (e) {
      el('micPrivacyNote').textContent = 'Mic permission blocked. Allow mic on HTTPS for voice nudges.';
      return false;
    }
  }

  function stopMic() {
    if (micStream) {
      micStream.getTracks().forEach((t) => t.stop());
      micStream = null;
    }
    if (audioCtx) {
      audioCtx.close().catch(() => {});
      audioCtx = null;
    }
    analyser = null;
    lastLevel = 0;
  }

  function sampleMic() {
    if (!analyser) return 0;
    const buf = new Uint8Array(analyser.fftSize);
    analyser.getByteTimeDomainData(buf);
    let sum = 0;
    for (let i = 0; i < buf.length; i++) {
      const v = (buf[i] - 128) / 128;
      sum += v * v;
    }
    const rms = Math.sqrt(sum / buf.length);
    return Math.min(100, Math.round(rms * 320));
  }

  function render() {
    el('prayTimer').textContent = fmt(elapsedSec);
    el('prayResetsBadge').textContent = `Resets: ${resets}`;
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

  function handleReset() {
    resets += 1;
    silenceSec = 0;
    nudged = false;
    vibrate([300, 120, 300, 120, 450]);
    beep(310, 0.45);
    if (cfg.mode === 'strict') {
      elapsedSec = 0;
      setStatus('Clock reset to 00:00. Rise and pray.', 'reset-flash');
      speakPrompt('Silence detected. Clock reset to zero. Rise and pray.');
      AppUI.toast('Strict Reset: Prayer clock reset to 00:00.');
    } else if (cfg.mode === 'lap') {
      const lapBase = Math.floor(elapsedSec / LAP_SEC) * LAP_SEC;
      elapsedSec = lapBase;
      setStatus(`Lap reset to ${fmt(lapBase)}. Keep going.`, 'reset-flash');
      speakPrompt('Current lap reset. Begin again in the Spirit.');
      AppUI.toast(`Lap Reset: Returned to ${fmt(lapBase)}.`);
    }
    render();
  }

  function onTick() {
    if (!running) return;
    if (Date.now() < graceUntil) {
      const left = Math.ceil((graceUntil - Date.now()) / 1000);
      setStatus(`Grace pause (${left}s left)`, '');
      return;
    }

    if (cfg.useMic && analyser) {
      const speaking = lastLevel >= cfg.sensitivity;
      if (speaking) {
        silenceSec = 0;
        nudged = false;
        pausedForGrace = false;
        elapsedSec += 1;
        setStatus('Hearing your voice. Keep praying.', 'speaking');
      } else {
        silenceSec += 1;
        if (cfg.mode === 'grace') {
          if (silenceSec >= cfg.nudgeSec && !nudged) {
            nudged = true;
            vibrate([180, 90, 180]);
            beep(520, 0.25);
            speakPrompt('Keep praying in the Spirit.');
          }
          if (silenceSec >= 30) {
            pausedForGrace = true;
            setStatus('Paused on silence. Speak to resume.', 'warning');
          } else {
            elapsedSec += 1;
            setStatus(`Quiet (${silenceSec}s)`, silenceSec >= cfg.nudgeSec ? 'warning' : '');
          }
        } else {
          elapsedSec += 1;
          if (silenceSec >= cfg.nudgeSec && !nudged) {
            nudged = true;
            vibrate([220, 100, 220]);
            beep(580, 0.28);
            speakPrompt('Keep praying in the Spirit.');
          }
          if (silenceSec >= cfg.nudgeSec) {
            setStatus(`Silence ${silenceSec}s / ${cfg.resetSec}s`, 'warning');
          } else {
            setStatus(`Listening (${silenceSec}s quiet)`, '');
          }
          if (silenceSec >= cfg.resetSec) {
            handleReset();
          }
        }
      }
    } else {
      elapsedSec += 1;
      setStatus('Manual prayer timer running', 'speaking');
    }

    if (elapsedSec >= TARGET_SEC) {
      finishSession(true);
      return;
    }
    render();
  }

  const hasNative = () => !!(window.AndroidBridge && window.AndroidBridge.isNative());
  let nativeCompletedHandled = false;

  async function startSession() {
    if (running) return;
    running = true;
    nativeCompletedHandled = false;
    silenceSec = 0;
    nudged = false;
    pausedForGrace = false;
    el('btnPrayStart').textContent = 'Praying...';
    el('btnPrayStart').disabled = true;

    if (hasNative()) {
      el('micPrivacyNote').textContent = 'Native screen-off Prayer Guard active (100% on-device RAM only).';
      setStatus('Listening (screen-off ready)...', 'speaking');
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

    await requestWakeLock();
    await startMic();
    vadTimer = setInterval(() => {
      if (analyser) lastLevel = sampleMic();
      el('micMeterFill').style.width = `${lastLevel}%`;
    }, 100);
    tickTimer = setInterval(onTick, 1000);
    setStatus('Listening...', 'speaking');
  }

  async function finishSession(completedGoal = false) {
    if (hasNative()) {
      try { window.AndroidBridge.stopPrayerGuard(); } catch (_) {}
    }
    running = false;
    clearInterval(tickTimer);
    clearInterval(vadTimer);
    stopMic();
    releaseWakeLock();
    el('btnPrayStart').textContent = 'Start Praying';
    el('btnPrayStart').disabled = false;

    const mins = Math.round(elapsedSec / 60);
    if (mins > 0 || resets > 0) {
      const wat = ScheduleEngine.getWATNow();
      const log = await AppDB.getLog(wat.dateKey);
      log.tonguesMins = (log.tonguesMins || 0) + mins;
      log.tonguesResets = (log.tonguesResets || 0) + resets;
      await AppDB.saveLog(log);
      if (completedGoal) {
        if (!hasNative()) {
          vibrate([250, 120, 250, 120, 500]);
          beep(660, 0.5);
          speakPrompt('One full hour of prayer completed. Well done.');
        }
        AppUI.toast('60-minute tongues goal completed and saved!');
      } else {
        AppUI.toast(`Saved ${mins} min of praying in tongues.`);
      }
      if (window.TrackerUI) TrackerUI.refresh();
    }
    elapsedSec = 0;
    resets = 0;
    silenceSec = 0;
    setStatus('Ready to begin', '');
    render();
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
    lastLevel = state.level || 0;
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

  async function init() {
    const saved = await AppDB.getKV('prayCfg', null);
    if (saved) cfg = { ...cfg, ...saved };

    // Hydrate controls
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
      if (hasNative()) {
        window.AndroidBridge.pausePrayerGuard(60);
      } else {
        graceUntil = Date.now() + 60000;
      }
      AppUI.toast('60-second grace pause active.');
    });
    el('btnPrayStop').addEventListener('click', () => finishSession(false));
    el('btnNightAltar').addEventListener('click', () => {
      document.body.classList.toggle('night-altar');
      AppUI.toast(document.body.classList.contains('night-altar') ? 'Dim Night Altar Mode ON' : 'Dim Night Altar Mode OFF');
    });
    el('btnPrayConfDrawer').addEventListener('click', () => {
      if (window.BibleUI) BibleUI.openTodayConfModal();
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && running) requestWakeLock();
    });

    render();
  }

  return { init, startSession };
})();
