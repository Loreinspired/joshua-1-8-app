/* NRCC Sermon Player with Direct Streaming, Native Offline Download, 3-Part Segments & Observe-to-Do Journal */
const MessagesUI = (() => {
  let msgData = null;
  let activeId = 'prayer-catalyst';
  let activePart = 1;
  let speeds = [1.0, 1.25, 1.5, 1.75, 0.75];
  let speedIdx = 0;
  let currentBlobUrl = null;
  let positions = {};

  const hasNative = () => !!(window.AndroidBridge && window.AndroidBridge.isNative());
  function el(id) { return document.getElementById(id); }

  function pickDefaultSermon() {
    if (!msgData) return;
    const todayKey = ScheduleEngine.getWATNow().dateKey;
    if (todayKey <= '2027-01-01') activeId = 'prayer-catalyst';
    else if (todayKey <= '2027-01-04') activeId = 'men-of-like-passion';
    else if (todayKey <= '2027-01-07') activeId = 'dynamic-works-of-prayer';
    else if (todayKey <= '2027-01-10') activeId = 'enlargement-1';
    else if (todayKey <= '2027-01-13') activeId = 'enlargement-2';
    else if (todayKey <= '2027-01-16') activeId = 'be-strong-1';
    else if (todayKey <= '2027-01-19') activeId = 'be-strong-2';
    else if (todayKey <= '2027-01-22') activeId = 'be-strong-3';
    else if (todayKey <= '2027-01-25') activeId = 'pressures-and-burdens';
    else activeId = 'prayer-catalyst';
  }

  async function loadAudioFor(sermon) {
    const audio = el('nrccAudio');
    const saveBtn = el('btnMsgSaveOffline');
    if (currentBlobUrl) {
      URL.revokeObjectURL(currentBlobUrl);
      currentBlobUrl = null;
    }

    if (hasNative() && window.AndroidBridge.hasOfflineSermon(sermon.id)) {
      audio.src = `https://appassets.androidplatform.net/sermons/${sermon.id}.mp3`;
      el('msgImportStatus').textContent = 'Saved offline on your Redmi A3 (zero data).';
      saveBtn.textContent = 'Saved Offline';
      saveBtn.disabled = true;
    } else {
      const stored = await AppDB.getMedia(`sermon:${sermon.id}`);
      if (stored && stored.blob) {
        currentBlobUrl = URL.createObjectURL(stored.blob);
        audio.src = currentBlobUrl;
        el('msgImportStatus').textContent = `Loaded offline from phone: ${stored.name}`;
        saveBtn.textContent = 'Saved Offline';
        saveBtn.disabled = true;
      } else if (sermon.audioUrl) {
        audio.src = sermon.audioUrl;
        el('msgImportStatus').textContent = 'Ready to stream. Tap Save Offline to keep on phone.';
        saveBtn.textContent = 'Save Offline';
        saveBtn.disabled = false;
      } else {
        audio.removeAttribute('src');
        audio.load();
        el('msgImportStatus').textContent = msgData.savedHint;
        saveBtn.textContent = 'No Cloud Audio';
        saveBtn.disabled = true;
      }
    }

    const savedTime = positions[sermon.id] || 0;
    audio.addEventListener('loadedmetadata', function restore() {
      if (savedTime > 5 && savedTime < audio.duration - 10) {
        audio.currentTime = savedTime;
      }
      audio.removeEventListener('loadedmetadata', restore);
    });
  }

  function renderActive() {
    if (!msgData) return;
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
        const audio = el('nrccAudio');
        if (audio.src) {
          audio.currentTime = seg.startSec;
          audio.play().catch(() => {});
        }
        renderActive();
      });
      segBox.appendChild(btn);
    });
    loadAudioFor(sermon);
    renderList();
  }

  function renderList() {
    const box = el('msgList');
    box.innerHTML = '';
    msgData.sermons.forEach((s) => {
      const div = document.createElement('div');
      div.className = 'timeline-item' + (s.id === activeId ? ' is-now' : '');
      const badge = s.audioUrl ? 'Stream' : 'Import';
      div.innerHTML = `<div class="timeline-info"><div class="timeline-title">${s.title}</div><div class="timeline-sub">${s.speaker} | ${s.dates}</div></div><span class="pill ${s.audioUrl ? 'pill-emerald' : ''}">${badge}</span>`;
      div.addEventListener('click', () => {
        activeId = s.id;
        activePart = 1;
        renderActive();
        el('msgActiveTitle').scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
      box.appendChild(div);
    });
  }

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
      el('nrccAudio').src = `https://appassets.androidplatform.net/sermons/${sermonId}.mp3`;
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

  async function init() {
    positions = await AppDB.getKV('msgPositions', {});
    const resp = await fetch('./data/messages.json');
    msgData = await resp.json();
    pickDefaultSermon();

    const audio = el('nrccAudio');
    audio.addEventListener('timeupdate', () => {
      positions[activeId] = Math.floor(audio.currentTime);
      if (positions[activeId] % 5 === 0) AppDB.setKV('msgPositions', positions);
    });
    audio.addEventListener('waiting', () => { el('msgImportStatus').textContent = 'Buffering sermon...'; });
    audio.addEventListener('playing', () => {
      el('msgImportStatus').textContent = hasNative() && window.AndroidBridge.hasOfflineSermon(activeId)
        ? 'Playing offline (zero data).'
        : 'Playing sermon.';
    });
    audio.addEventListener('error', () => {
      if (audio.getAttribute('src')) {
        el('msgImportStatus').textContent = 'Could not load audio. Check internet, tap Save Offline, or Import MP3.';
      }
    });

    el('btnMsgBack').addEventListener('click', () => { audio.currentTime = Math.max(0, audio.currentTime - 15); });
    el('btnMsgFwd').addEventListener('click', () => { audio.currentTime = Math.min(audio.duration || 0, audio.currentTime + 15); });
    el('btnMsgSpeed').addEventListener('click', () => {
      speedIdx = (speedIdx + 1) % speeds.length;
      audio.playbackRate = speeds[speedIdx];
      el('btnMsgSpeed').textContent = `${speeds[speedIdx]}x`;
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

    await initJournal();
    renderActive();
  }

  return { init };
})();
