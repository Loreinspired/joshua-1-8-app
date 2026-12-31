/* NRCC Sermon Player: Native MediaPlayer Service (exact pause/resume), HTML5 fallback & Observe-to-Do Journal */
const MessagesUI = (() => {
  let msgData = null;
  let customThemes = [];
  let activeThemeId = 'jan-2027';
  let activeId = 'prayer-catalyst';
  let activePart = 1;
  let lastResolvedDateKey = '';
  let speeds = [1.0, 1.25, 1.5, 1.75, 2.0, 0.75];
  let speedIdx = 0;
  let currentBlobUrl = null;
  let loadedHtmlId = '';
  let positions = {};
  let useNativePlayer = false;
  let playMode = 'playlist'; // playlist | loop_one | loop_part
  let activePartStart = 0;
  let activePartEnd = 0;
  let nativePlaying = false;
  let nativeDurSec = 0;
  let nativeCurSec = 0;
  let scrubbing = false;

  const LIVE_CATALOG_URL = 'https://loreinspired.github.io/joshua-1-8-app/data/messages.json';
  const hasNative = () => !!(window.AndroidBridge && window.AndroidBridge.isNative() && window.AndroidBridge.sermonPlayOrResume);
  function el(id) { return document.getElementById(id); }

  function fmt(sec) {
    const s = Math.max(0, Math.floor(sec || 0));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  }

  function getAllThemes() {
    const builtIn = (msgData && Array.isArray(msgData.themes)) ? msgData.themes : [];
    const merged = [...builtIn, ...customThemes];
    if (!merged.length && msgData && Array.isArray(msgData.sermons)) {
      return [{
        id: 'all',
        name: 'All Available Messages',
        month: 'All',
        description: 'All messages in your catalogue.',
        sermonIds: msgData.sermons.map((s) => s.id)
      }];
    }
    return merged;
  }

  function getActiveTheme() {
    const all = getAllThemes();
    return all.find((t) => t.id === activeThemeId) || all[0] || null;
  }

  function isCustomTheme(id) {
    return customThemes.some((t) => t.id === id);
  }

  function getShortlistedSermons() {
    if (!msgData || !Array.isArray(msgData.sermons)) return [];
    const theme = getActiveTheme();
    if (!theme || !Array.isArray(theme.sermonIds) || !theme.sermonIds.length) {
      return msgData.sermons;
    }
    const byId = new Map(msgData.sermons.map((s) => [s.id, s]));
    const list = [];
    const seen = new Set();
    theme.sermonIds.forEach((id) => {
      if (byId.has(id) && !seen.has(id)) {
        list.push(byId.get(id));
        seen.add(id);
      }
    });
    // Always include direct Telegram/phone-shared audio items
    msgData.sermons.forEach((s) => {
      if (String(s.id).startsWith('shared_') && !seen.has(s.id)) {
        list.unshift(s);
        seen.add(s.id);
      }
    });
    return list.length ? list : msgData.sermons;
  }

  function syncThemeToNative() {
    const theme = getActiveTheme();
    if (!theme) return;
    if (hasNative() && window.AndroidBridge.setActiveMessageTheme) {
      const ids = getShortlistedSermons().map((s) => s.id).join(',');
      try { window.AndroidBridge.setActiveMessageTheme(theme.id, ids); } catch (_) {}
    }
  }

  function renderThemeSelect() {
    const sel = el('msgThemeSelect');
    if (!sel) return;
    const all = getAllThemes();
    sel.innerHTML = '';
    all.forEach((t) => {
      const opt = document.createElement('option');
      opt.value = t.id;
      const count = Array.isArray(t.sermonIds) ? t.sermonIds.length : 0;
      opt.textContent = `${t.name} (${count})`;
      sel.appendChild(opt);
    });
    const active = getActiveTheme();
    if (active) {
      activeThemeId = active.id;
      sel.value = active.id;
    }
  }

  function pickDefaultSermon() {
    if (!msgData || !Array.isArray(msgData.sermons) || !msgData.sermons.length) return;
    const todayKey = ScheduleEngine.getWATNow().dateKey;
    lastResolvedDateKey = todayKey;

    const shortlisted = getShortlistedSermons();
    const playable = shortlisted.filter((s) => s.audioUrl);
    const pool = playable.length ? playable : shortlisted;
    const defaultId = (msgData && msgData.defaultThemeId) || 'jan-2027';

    if (activeThemeId === defaultId) {
      const matched = pool.find((s) => s.startDate && s.endDate && todayKey >= s.startDate && todayKey <= s.endDate);
      if (matched) {
        activeId = matched.id;
        return;
      }
    }

    if (pool.length) {
      const epochStr = msgData.rotationEpoch || '2026-12-30';
      const epochMs = Date.parse(`${epochStr}T00:00:00Z`);
      const todayMs = Date.parse(`${todayKey}T00:00:00Z`);
      if (!isNaN(epochMs) && !isNaN(todayMs)) {
        const dayDiff = Math.floor((todayMs - epochMs) / 86400000);
        const idx = ((dayDiff % pool.length) + pool.length) % pool.length;
        activeId = pool[idx].id;
        return;
      }
      activeId = pool[0].id;
      return;
    }
    activeId = msgData.sermons[0].id;
  }

  function focusTodayMessage(forceSwitch = false) {
    if (!msgData || !Array.isArray(msgData.sermons) || !msgData.sermons.length) return false;
    const todayKey = ScheduleEngine.getWATNow().dateKey;
    const dateChanged = todayKey !== lastResolvedDateKey;
    if (forceSwitch || dateChanged) {
      pickDefaultSermon();
      activePart = 1;
      const eyebrow = el('msgDayEyebrow');
      if (eyebrow) eyebrow.textContent = `TODAY'S MESSAGE (${todayKey})`;
      renderActive();
    }
    return dateChanged;
  }

  async function loadCatalogData() {
    // 1. Android native cached catalog (updated in background by SermonSyncService)
    if (hasNative() && window.AndroidBridge.getCachedCatalogJson) {
      try {
        const cached = window.AndroidBridge.getCachedCatalogJson();
        if (cached && cached.length > 50) {
          const parsed = JSON.parse(cached);
          if (parsed && Array.isArray(parsed.sermons) && parsed.sermons.length) {
            return parsed;
          }
        }
      } catch (_) {}
    }
    // 2. Live GitHub Pages catalog when in browser
    if (!hasNative()) {
      try {
        const liveResp = await fetch(`${LIVE_CATALOG_URL}?t=${Date.now()}`, { cache: 'no-store' });
        if (liveResp.ok) {
          const parsed = await liveResp.json();
          if (parsed && Array.isArray(parsed.sermons) && parsed.sermons.length) {
            return parsed;
          }
        }
      } catch (_) {}
    }
    // 3. Bundled fallback
    const resp = await fetch('./data/messages.json');
    return await resp.json();
  }

  function savePosLocal(id, sec) {
    positions[id] = Math.floor(sec || 0);
    try { localStorage.setItem('j18_pos_' + id, String(positions[id])); } catch (_) {}
    AppDB.setKV('msgPositions', positions);
  }

  function getSavedPos(id) {
    if (hasNative()) {
      try {
        const nativeSec = window.AndroidBridge.sermonGetSavedPos(id);
        if (nativeSec > 0) return nativeSec;
      } catch (_) {}
    }
    const ls = parseInt(localStorage.getItem('j18_pos_' + id) || '0', 10);
    return Math.max(positions[id] || 0, isNaN(ls) ? 0 : ls);
  }

  function updateSegmentHighlights() {
    const sermon = msgData.sermons.find((s) => s.id === activeId) || msgData.sermons[0];
    document.querySelectorAll('#msgSegments .seg-card').forEach((btn, idx) => {
      btn.classList.toggle('active', idx + 1 === activePart);
    });
    if (sermon) {
      el('msgActiveTitle').textContent = sermon.title;
      el('msgActiveMeta').textContent = `${sermon.speaker} | ${sermon.source} | ${sermon.dates}`;
    }
  }

  async function loadAudioFor(sermon) {
    const audio = el('nrccAudio');
    const nativeBox = el('nativePlayerBox');
    const saveBtn = el('btnMsgSaveOffline');
    if (currentBlobUrl) {
      URL.revokeObjectURL(currentBlobUrl);
      currentBlobUrl = null;
    }

    const isOfflineNative = hasNative() && window.AndroidBridge.hasOfflineSermon(sermon.id);
    const stored = await AppDB.getMedia(`sermon:${sermon.id}`);

    // Use native MediaPlayer foreground service for cloud or offline-downloaded sermons (exact pause/resume!)
    if (hasNative() && (isOfflineNative || sermon.audioUrl)) {
      useNativePlayer = true;
      audio.classList.add('hidden');
      nativeBox.classList.remove('hidden');
      const saved = getSavedPos(sermon.id);
      nativeCurSec = saved;
      nativeDurSec = sermon.durationSec || 0;
      nativePlaying = false;
      el('btnMsgPlayPause').textContent = saved > 3 ? `Resume (${fmt(saved)})` : 'Play Sermon';
      el('msgPlayerStateLabel').textContent = isOfflineNative ? 'OFFLINE READY (ZERO DATA)' : 'READY TO STREAM';
      el('msgTimeLabel').textContent = `${fmt(saved)} / ${fmt(nativeDurSec)}`;
      el('msgScrubber').max = String(nativeDurSec || 100);
      el('msgScrubber').value = String(saved);

      if (isOfflineNative) {
        el('msgImportStatus').textContent = 'Saved offline on your Redmi A3 (zero data).';
        saveBtn.textContent = 'Saved Offline';
        saveBtn.disabled = true;
      } else {
        el('msgImportStatus').textContent = 'Ready to stream with exact pause & resume. Tap Save Offline to keep on phone.';
        saveBtn.textContent = 'Save Offline';
        saveBtn.disabled = false;
      }
      return;
    }

    // Fallback HTML5 player for browser or local IndexedDB-imported blobs
    useNativePlayer = false;
    nativeBox.classList.add('hidden');
    audio.classList.remove('hidden');

    if (stored && stored.blob) {
      currentBlobUrl = URL.createObjectURL(stored.blob);
      audio.src = currentBlobUrl;
      loadedHtmlId = sermon.id;
      el('msgImportStatus').textContent = `Loaded offline from phone: ${stored.name}`;
      saveBtn.textContent = 'Saved Offline';
      saveBtn.disabled = true;
    } else if (sermon.audioUrl) {
      if (loadedHtmlId !== sermon.id || !audio.getAttribute('src')) {
        audio.src = sermon.audioUrl;
        loadedHtmlId = sermon.id;
      }
      el('msgImportStatus').textContent = 'Ready to stream.';
      saveBtn.textContent = 'Save Offline';
      saveBtn.disabled = false;
    } else {
      audio.removeAttribute('src');
      audio.load();
      loadedHtmlId = '';
      el('msgImportStatus').textContent = msgData.savedHint;
      saveBtn.textContent = 'No Cloud Audio';
      saveBtn.disabled = true;
    }

    const savedTime = getSavedPos(sermon.id);
    if (savedTime > 3) {
      const applySeek = () => {
        if (audio.duration && savedTime < audio.duration - 5) {
          audio.currentTime = savedTime;
        }
      };
      if (audio.readyState >= 1) applySeek();
      else audio.addEventListener('loadedmetadata', applySeek, { once: true });
    }
  }

  function renderActive() {
    if (!msgData) return;
    const todayKey = ScheduleEngine.getWATNow().dateKey;
    const eyebrow = el('msgDayEyebrow');
    if (eyebrow) eyebrow.textContent = `TODAY'S MESSAGE (${todayKey})`;
    const sermon = msgData.sermons.find((s) => s.id === activeId) || msgData.sermons[0];
    el('msgActiveTitle').textContent = sermon.title;
    el('msgActiveMeta').textContent = `${sermon.speaker} | ${sermon.source} | ${sermon.dates}`;
    const segBox = el('msgSegments');
    segBox.innerHTML = '';
    sermon.segments.forEach((seg) => {
      const btn = document.createElement('button');
      btn.className = 'seg-card' + (seg.part === activePart ? ' active' : '');
      btn.innerHTML = `<strong>Part ${seg.part}</strong><br><span class="dim">${seg.label.replace(/^Part \d+\s*/, '')}</span>`;
      btn.addEventListener('click', () => {
        activePart = seg.part;
        activePartStart = seg.startSec || 0;
        activePartEnd = seg.endSec || 0;
        updateSegmentHighlights();
        if (useNativePlayer) {
          if (playMode === 'loop_part' && window.AndroidBridge.sermonSetPlaybackMode) {
            window.AndroidBridge.sermonSetPlaybackMode('loop_part', activePartStart, activePartEnd);
          }
          window.AndroidBridge.sermonPlayOrResume(sermon.id, sermon.title, sermon.audioUrl || '', seg.startSec, speeds[speedIdx]);
        } else {
          const audio = el('nrccAudio');
          if (audio.src) {
            audio.currentTime = seg.startSec;
            savePosLocal(sermon.id, seg.startSec);
            audio.play().catch(() => {});
          }
        }
      });
      segBox.appendChild(btn);
    });
    loadAudioFor(sermon);
    renderList();
  }

  function renderList() {
    const box = el('msgList');
    box.innerHTML = '';
    const theme = getActiveTheme();
    const list = getShortlistedSermons();

    const heading = el('msgListHeading');
    if (heading) heading.textContent = theme ? `SHORTLIST: ${theme.name.toUpperCase()}` : 'SHORTLISTED FOR THIS MONTH';
    const countEl = el('msgListCount');
    if (countEl) countEl.textContent = `${list.length} ${list.length === 1 ? 'message' : 'messages'}`;
    const descEl = el('msgThemeDesc');
    if (descEl) descEl.textContent = (theme && theme.description) ? theme.description : '';

    list.forEach((s) => {
      const div = document.createElement('div');
      const isToday = s.id === activeId;
      div.className = 'timeline-item' + (isToday ? ' is-now' : '');
      const badge = isToday ? 'Today' : (s.audioUrl ? 'Ready' : 'Import');
      const badgeCls = isToday ? 'pill-gold' : (s.audioUrl ? 'pill-emerald' : '');
      div.innerHTML = `<div class="timeline-info"><div class="timeline-title">${s.title}</div><div class="timeline-sub">${s.speaker} | ${s.dates}</div></div><span class="pill ${badgeCls}">${badge}</span>`;
      div.addEventListener('click', () => {
        if (activeId !== s.id) {
          activeId = s.id;
          activePart = 1;
          renderActive();
        }
        el('msgActiveTitle').scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
      box.appendChild(div);
    });
  }

  function openThemeModal() {
    const dlg = el('themeDialog');
    if (!dlg) return;
    el('newThemeName').value = '';
    el('newThemeMonth').value = '';
    const checklist = el('themeSermonChecklist');
    const active = getActiveTheme();
    const activeSet = new Set(active && Array.isArray(active.sermonIds) ? active.sermonIds : []);
    checklist.innerHTML = '';
    (msgData.sermons || []).forEach((s) => {
      const lbl = document.createElement('label');
      lbl.className = 'check-item';
      lbl.innerHTML = `<input type="checkbox" class="theme-sermon-chk" value="${s.id}" ${activeSet.has(s.id) ? 'checked' : ''}><span><strong>${s.title}</strong><br><span class="dim">${s.speaker}</span></span>`;
      checklist.appendChild(lbl);
    });
    const delBtn = el('btnDeleteCustomTheme');
    if (delBtn) delBtn.classList.toggle('hidden', !isCustomTheme(activeThemeId));
    dlg.showModal();
  }

  // Live state from SermonAudioService.kt
  window.onNativeSermonState = (st) => {
    if (!st || !useNativePlayer) return;
    if (st.sermonId && st.sermonId !== activeId) return;
    nativePlaying = !!st.playing;
    if (st.durationSec > 0) nativeDurSec = st.durationSec;
    if (!scrubbing) nativeCurSec = st.currentSec || 0;

    el('msgTimeLabel').textContent = `${fmt(nativeCurSec)} / ${fmt(nativeDurSec)}`;
    if (!scrubbing) {
      el('msgScrubber').max = String(nativeDurSec || 100);
      el('msgScrubber').value = String(nativeCurSec);
    }

    if (st.error) {
      el('msgPlayerStateLabel').textContent = 'PLAYBACK ERROR';
      el('msgImportStatus').textContent = st.error;
      el('btnMsgPlayPause').textContent = `Retry (${fmt(nativeCurSec)})`;
    } else if (st.buffering) {
      el('msgPlayerStateLabel').textContent = 'BUFFERING...';
      el('btnMsgPlayPause').textContent = 'Loading...';
    } else if (nativePlaying) {
      el('msgPlayerStateLabel').textContent = 'PLAYING (BACKGROUND READY)';
      el('btnMsgPlayPause').textContent = 'Pause';
    } else {
      el('msgPlayerStateLabel').textContent = 'PAUSED (POSITION SAVED)';
      el('btnMsgPlayPause').textContent = nativeCurSec > 3 ? `Resume (${fmt(nativeCurSec)})` : 'Play Sermon';
    }
  };

  window.onSermonDownloadProgress = (sermonId, pct, done, errorMsg) => {
    if (sermonId !== activeId) return;
    const saveBtn = el('btnMsgSaveOffline');
    if (errorMsg) {
      saveBtn.disabled = false;
      saveBtn.textContent = 'Retry Save';
      el('msgImportStatus').textContent = `Download failed: ${errorMsg}. Check internet and try again.`;
      return;
    }
    if (done) {
      saveBtn.disabled = true;
      saveBtn.textContent = 'Saved Offline';
      el('msgImportStatus').textContent = 'Saved offline on your Redmi A3 (zero data).';
      el('msgPlayerStateLabel').textContent = 'OFFLINE READY (ZERO DATA)';
      AppUI.toast('Sermon saved offline!');
      return;
    }
    saveBtn.disabled = true;
    saveBtn.textContent = `Saving ${pct}%...`;
  };

  async function initJournal() {
    const dateKey = ScheduleEngine.getWATNow().dateKey;
    const all = await AppDB.allFrom('journals');
    const todayEntry = all.find((x) => x.id === dateKey);
    if (todayEntry) {
      el('jTruth').value = todayEntry.truth || '';
      el('jConf').value = todayEntry.confession || '';
      el('jObed').value = todayEntry.obedience || '';
    }
    el('btnSaveJournal').addEventListener('click', async () => {
      const truth = el('jTruth').value.trim();
      const confession = el('jConf').value.trim();
      const obedience = el('jObed').value.trim();
      if (!truth && !confession && !obedience) return AppUI.toast('Write at least one line first.');
      const wat = ScheduleEngine.getWATNow();
      await AppDB.put('journals', {
        id: wat.dateKey,
        sermonId: activeId,
        truth,
        confession,
        obedience,
        updatedAt: new Date().toISOString()
      });
      if (confession) {
        await AppDB.setKV('pinnedConf', confession);
        el('dailyAnchorLine').textContent = `"${confession}"`;
      }
      const log = await AppDB.getLog(wat.dateKey);
      log.wordMins = Math.max(log.wordMins || 0, 60);
      await AppDB.saveLog(log);
      if (window.TrackerUI) TrackerUI.refresh();
      AppUI.toast('Saved Observe-to-Do note & logged Hour 2!');
    });
  }

  window.onNativeSyncStatus = async (st) => {
    if (!st) return;
    const statusEl = el('msgSyncStatus');
    if (statusEl && st.status) statusEl.textContent = st.status;
    const syncBtn = el('btnSyncNow');
    if (syncBtn) syncBtn.textContent = st.downloading ? 'Syncing...' : 'Sync Sermons Now';
    if (st.catalogUpdated) {
      try {
        msgData = await loadCatalogData();
        renderThemeSelect();
        renderActive();
      } catch (_) {}
    }
    if (st.newlyDownloadedTitle) {
      renderActive();
      AppUI.toast(`Ready offline: ${st.newlyDownloadedTitle}`);
    }
  };

  window.onNativeSharedAudio = (fileId, displayName, localUrl) => {
    if (!msgData) return;
    const cleanTitle = (displayName || 'Shared Telegram Sermon').replace(/\.(mp3|m4a|ogg|wav)$/i, '');
    const existing = msgData.sermons.find((s) => s.id === fileId);
    if (!existing) {
      msgData.sermons.unshift({
        id: fileId,
        title: cleanTitle,
        speaker: 'Imported Audio',
        source: 'Direct Share',
        dates: ScheduleEngine.getWATNow().dateKey,
        durationSec: 0,
        audioUrl: localUrl,
        segments: [{ part: 1, label: 'Part 1 (Start)', startSec: 0, endSec: 0 }]
      });
    }
    activeId = fileId;
    activePart = 1;
    renderActive();
    if (window.AppUI) {
      AppUI.switchTab('word');
      if (window.BibleUI) BibleUI.switchSub('messages');
      AppUI.toast(`Imported: ${cleanTitle}`);
    }
  };

  async function init() {
    positions = await AppDB.getKV('msgPositions', {});
    customThemes = await AppDB.getKV('customMsgThemes', []);
    if (!Array.isArray(customThemes)) customThemes = [];
    msgData = await loadCatalogData();
    let savedTheme = await AppDB.getKV('activeMsgTheme', '');
    if (!savedTheme && hasNative() && window.AndroidBridge.getActiveMessageThemeId) {
      try { savedTheme = window.AndroidBridge.getActiveMessageThemeId() || ''; } catch (_) {}
    }
    activeThemeId = savedTheme || (msgData && msgData.defaultThemeId) || 'jan-2027';
    renderThemeSelect();
    pickDefaultSermon();
    syncThemeToNative();

    const audio = el('nrccAudio');
    audio.addEventListener('timeupdate', () => {
      if (!useNativePlayer && audio.currentTime > 0 && Math.floor(audio.currentTime) % 2 === 0) {
        savePosLocal(activeId, audio.currentTime);
      }
    });
    audio.addEventListener('pause', () => { if (!useNativePlayer && audio.currentTime > 0) savePosLocal(activeId, audio.currentTime); });
    audio.addEventListener('seeked', () => { if (!useNativePlayer) savePosLocal(activeId, audio.currentTime); });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden' && !useNativePlayer && audio.currentTime > 0) {
        savePosLocal(activeId, audio.currentTime);
      } else if (document.visibilityState === 'visible') {
        const changed = focusTodayMessage(false);
        if (changed && window.AppUI) {
          AppUI.switchTab('word');
          if (window.BibleUI) BibleUI.switchSub('messages');
        }
      }
    });

    el('btnMsgPlayPause').addEventListener('click', () => {
      if (!useNativePlayer) return;
      const sermon = msgData.sermons.find((s) => s.id === activeId);
      if (!sermon) return;
      if (nativePlaying) {
        window.AndroidBridge.sermonPause();
      } else {
        window.AndroidBridge.sermonPlayOrResume(sermon.id, sermon.title, sermon.audioUrl || '', -1, speeds[speedIdx]);
      }
    });

    const scrubber = el('msgScrubber');
    scrubber.addEventListener('input', () => {
      scrubbing = true;
      el('msgTimeLabel').textContent = `${fmt(Number(scrubber.value))} / ${fmt(nativeDurSec)}`;
    });
    scrubber.addEventListener('change', () => {
      const target = Math.floor(Number(scrubber.value) || 0);
      nativeCurSec = target;
      scrubbing = false;
      if (useNativePlayer) window.AndroidBridge.sermonSeek(target);
    });

    el('btnMsgBack').addEventListener('click', () => {
      if (useNativePlayer) window.AndroidBridge.sermonSeekBy(-15);
      else audio.currentTime = Math.max(0, audio.currentTime - 15);
    });
    el('btnMsgFwd').addEventListener('click', () => {
      if (useNativePlayer) window.AndroidBridge.sermonSeekBy(15);
      else audio.currentTime = Math.min(audio.duration || 0, audio.currentTime + 15);
    });
    el('btnMsgSpeed').addEventListener('click', () => {
      speedIdx = (speedIdx + 1) % speeds.length;
      const sp = speeds[speedIdx];
      el('btnMsgSpeed').textContent = `${sp}x`;
      if (useNativePlayer) window.AndroidBridge.sermonSetSpeed(sp);
      else audio.playbackRate = sp;
    });

    el('btnMsgSaveOffline').addEventListener('click', () => {
      const sermon = msgData.sermons.find((s) => s.id === activeId);
      if (!sermon || !sermon.audioUrl) return AppUI.toast('Use Import MP3 for this message.');
      if (hasNative()) {
        el('btnMsgSaveOffline').disabled = true;
        el('btnMsgSaveOffline').textContent = 'Starting...';
        window.AndroidBridge.downloadSermonAudio(sermon.id, sermon.audioUrl);
      } else {
        window.open(sermon.audioUrl, '_blank');
      }
    });

    el('msgFileInput').addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      el('msgImportStatus').textContent = 'Saving MP3 offline inside app...';
      await AppDB.saveMedia({
        id: `sermon:${activeId}`,
        kind: 'sermon',
        name: file.name,
        mime: file.type || 'audio/mpeg',
        blob: file,
        addedAt: new Date().toISOString()
      });
      await loadAudioFor(msgData.sermons.find((s) => s.id === activeId));
      AppUI.toast(`Attached ${file.name} offline!`);
    });

    const btRow = el('btAutoPlayRow');
    const btChk = el('chkBtAutoPlay');
    if (btRow && btChk) {
      if (hasNative() && window.AndroidBridge.getBluetoothAutoPlay) {
        btRow.classList.remove('hidden');
        try { btChk.checked = !!window.AndroidBridge.getBluetoothAutoPlay(); } catch (_) {}
        btChk.addEventListener('change', () => {
          try { window.AndroidBridge.setBluetoothAutoPlay(btChk.checked); } catch (_) {}
          AppUI.toast(btChk.checked ? 'Bluetooth auto-play enabled.' : 'Bluetooth auto-play turned off.');
        });
      } else {
        btRow.classList.add('hidden');
      }
    }

    const syncRow = el('autoSyncRow');
    const syncChk = el('chkAutoSync');
    const syncBtn = el('btnSyncNow');
    const syncStatusEl = el('msgSyncStatus');
    if (hasNative() && window.AndroidBridge.getAutoSyncEnabled) {
      if (syncRow) syncRow.classList.remove('hidden');
      if (syncBtn) syncBtn.classList.remove('hidden');
      try { syncChk.checked = !!window.AndroidBridge.getAutoSyncEnabled(); } catch (_) {}
      try {
        const last = window.AndroidBridge.getLastSyncStatus();
        if (syncStatusEl && last) syncStatusEl.textContent = last;
      } catch (_) {}
      syncChk.addEventListener('change', () => {
        try { window.AndroidBridge.setAutoSyncEnabled(syncChk.checked); } catch (_) {}
        AppUI.toast(syncChk.checked ? 'Auto-sync enabled (Wi-Fi or mobile data).' : 'Auto-sync paused.');
      });
      syncBtn.addEventListener('click', () => {
        syncBtn.textContent = 'Syncing...';
        try { window.AndroidBridge.syncSermonsNow(); } catch (_) {}
        AppUI.toast('Checking for today\'s & tomorrow\'s sermons...');
      });
    } else {
      if (syncRow) syncRow.classList.add('hidden');
      if (syncBtn) syncBtn.classList.add('hidden');
      if (syncStatusEl) syncStatusEl.textContent = 'Live catalogue active.';
    }

    document.querySelectorAll('#msgPlayModePills .pill').forEach((p) => {
      p.addEventListener('click', () => {
        playMode = p.dataset.playmode;
        document.querySelectorAll('#msgPlayModePills .pill').forEach((x) => x.classList.toggle('active', x === p));
        const sermon = msgData.sermons.find((s) => s.id === activeId);
        if (sermon && sermon.segments) {
          const seg = sermon.segments.find((sg) => sg.part === activePart) || sermon.segments[0];
          if (seg) { activePartStart = seg.startSec || 0; activePartEnd = seg.endSec || 0; }
        }
        if (hasNative() && window.AndroidBridge.sermonSetPlaybackMode) {
          window.AndroidBridge.sermonSetPlaybackMode(playMode, activePartStart, activePartEnd);
        }
        const labels = { playlist: 'Play All (Continuous Playlist)', loop_one: 'Loop Current Sermon', loop_part: `Loop Part ${activePart}` };
        AppUI.toast(labels[playMode] || playMode);
      });
    });

    el('msgThemeSelect')?.addEventListener('change', async (e) => {
      activeThemeId = e.target.value;
      await AppDB.setKV('activeMsgTheme', activeThemeId);
      syncThemeToNative();
      focusTodayMessage(true);
      const t = getActiveTheme();
      const count = getShortlistedSermons().length;
      if (t) AppUI.toast(`Theme: ${t.name} (${count} ${count === 1 ? 'message' : 'messages'})`);
    });

    el('btnManageThemes')?.addEventListener('click', openThemeModal);
    el('btnCloseTheme')?.addEventListener('click', () => el('themeDialog')?.close());
    el('btnSaveCustomTheme')?.addEventListener('click', async () => {
      const name = el('newThemeName').value.trim();
      const month = el('newThemeMonth').value.trim() || 'Custom Month';
      const checked = Array.from(document.querySelectorAll('.theme-sermon-chk:checked')).map((c) => c.value);
      if (!name) return AppUI.toast('Enter a theme name first.');
      if (!checked.length) return AppUI.toast('Select at least 1 message for this theme.');
      const newTheme = {
        id: `custom_${Date.now()}`,
        name,
        month,
        description: `${month}: ${checked.length} shortlisted ${checked.length === 1 ? 'message' : 'messages'}.`,
        sermonIds: checked
      };
      customThemes.push(newTheme);
      await AppDB.setKV('customMsgThemes', customThemes);
      activeThemeId = newTheme.id;
      await AppDB.setKV('activeMsgTheme', activeThemeId);
      renderThemeSelect();
      syncThemeToNative();
      focusTodayMessage(true);
      el('themeDialog')?.close();
      AppUI.toast(`Created theme: ${name}`);
    });
    el('btnDeleteCustomTheme')?.addEventListener('click', async () => {
      if (!isCustomTheme(activeThemeId)) return;
      customThemes = customThemes.filter((t) => t.id !== activeThemeId);
      await AppDB.setKV('customMsgThemes', customThemes);
      activeThemeId = (msgData && msgData.defaultThemeId) || 'jan-2027';
      await AppDB.setKV('activeMsgTheme', activeThemeId);
      renderThemeSelect();
      syncThemeToNative();
      focusTodayMessage(true);
      el('themeDialog')?.close();
      AppUI.toast('Custom theme deleted.');
    });

    await initJournal();
    renderActive();
  }

  return { init, focusTodayMessage };
})();
