/* 100% In-App Bible Reader, Church Reading Plan, Studio AI Male Voice Confessions & Call-and-Response Coach */
const BibleUI = (() => {
  let kjv = null;
  let conf = null;
  let readingPlan = null;
  let curBookIdx = 5; // Joshua
  let curChapIdx = 0; // Chapter 1
  let curModId = 'cardinal';
  let highlights = {};
  let readingTTS = false;
  let confPlayingAI = false;
  let ttsRate = 1.0;
  let autoBibleSec = 0;
  const SPEEDS = [0.8, 1.0, 1.2, 1.4, 1.6];

  // Coach state
  let coachLines = [];
  let coachTitle = '';
  let coachIdx = 0;
  let coachActive = false;
  let coachUttCounter = 0;
  let coachManualMode = false;
  let coachAdvanceTimer = null;

  const BOOK_ALIASES = {
    psalm: 'Psalms', psalms: 'Psalms', gen: 'Genesis', duet: 'Deuteronomy', deut: 'Deuteronomy',
    proverb: 'Proverbs', '1 corithians': '1 Corinthians', '1corithians': '1 Corinthians',
    '1 peter': '1 Peter', '2 peter': '2 Peter', '1 john': '1 John', '1 corinthians': '1 Corinthians',
    '2 corinthians': '2 Corinthians', '1 timothy': '1 Timothy', '2 timothy': '2 Timothy',
    '2 chronicles': '2 Chronicles', col: 'Colossians'
  };

  const hasNative = () => !!(window.AndroidBridge && window.AndroidBridge.isNative());
  function el(id) { return document.getElementById(id); }

  function renderAllSpeedPills() {
    ['bibleSpeedPills', 'confSpeedPills', 'coachSpeedPills', 'readerSpeedPills'].forEach((boxId) => {
      const box = el(boxId);
      if (!box) return;
      box.innerHTML = '';
      SPEEDS.forEach((s) => {
        const b = document.createElement('button');
        b.className = 'pill' + (Math.abs(s - ttsRate) < 0.01 ? ' active' : '');
        b.textContent = `${s.toFixed(1)}x`;
        b.addEventListener('click', () => setRate(s));
        box.appendChild(b);
      });
    });
  }

  async function setRate(rate) {
    ttsRate = rate;
    await AppDB.setKV('ttsRate', ttsRate);
    const aiAudio = el('confAiAudio');
    if (aiAudio) aiAudio.playbackRate = ttsRate;
    renderAllSpeedPills();
    AppUI.toast(`Speed: ${ttsRate.toFixed(1)}x`);
  }

  function getRate() { return ttsRate; }

  function switchSub(sub) {
    document.querySelectorAll('#wordSubTabs .seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.sub === sub));
    el('wordMsgPane')?.classList.toggle('hidden', sub !== 'messages');
    el('wordConfPane')?.classList.toggle('hidden', sub !== 'confessions');
    el('wordBiblePane')?.classList.toggle('hidden', sub !== 'bible');
  }

  function startAutoBibleTimer() {
    setInterval(() => {
      const wordView = el('view-word');
      const biblePane = el('wordBiblePane');
      const isVisible = document.visibilityState === 'visible' &&
        wordView && wordView.classList.contains('active') &&
        biblePane && !biblePane.classList.contains('hidden');
      if (!isVisible) return;
      autoBibleSec += 1;
      if (autoBibleSec >= 60) {
        autoBibleSec = 0;
        const bookName = kjv ? `${kjv[curBookIdx].name} ${curChapIdx + 1}` : 'Bible Reading';
        if (hasNative() && window.AndroidBridge.logAutoWordMinutes) {
          window.AndroidBridge.logAutoWordMinutes('Bible', bookName, 1);
          const b = el('bibleAutoBadge');
          if (b) b.textContent = 'Saved ✓';
        }
      }
    }, 1000);
  }

  function coachChime(freq = 640, dur = 0.16) {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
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

  function normaliseTokens(str) {
    const map = { unto: 'to', thee: 'you', thy: 'your', thine: 'your', ye: 'you', hath: 'has', doth: 'does', shalt: 'shall' };
    return (str || '')
      .toLowerCase()
      .replace(/[^a-z0-9\s']/g, ' ')
      .split(/\s+/)
      .map((w) => w.replace(/^'+|'+$/g, ''))
      .filter((w) => w.length >= 2)
      .map((w) => map[w] || w);
  }

  function matchSpokenLine(target, alternatives) {
    const targetTokens = normaliseTokens(target);
    if (!targetTokens.length) return 100;
    const alts = Array.isArray(alternatives) ? alternatives : [String(alternatives || '')];
    let bestPct = 0;
    for (const alt of alts) {
      const spokenTokens = normaliseTokens(alt);
      if (!spokenTokens.length) continue;
      let matched = 0;
      for (const tw of targetTokens) {
        if (spokenTokens.some((sw) => sw === tw || (tw.length >= 5 && sw.length >= 4 && (sw.startsWith(tw.slice(0, 4)) || tw.startsWith(sw.slice(0, 4)))))) {
          matched++;
        }
      }
      const pct = Math.round((matched / targetTokens.length) * 100);
      if (pct > bestPct) bestPct = pct;
    }
    return bestPct;
  }

  function splitIntoLines(mod) {
    const lines = [];
    (mod.paragraphs || []).forEach((p) => {
      p.replace(/\s+/g, ' ').trim().split(/(?<=[.!?])\s+/).forEach((s) => {
        const clean = s.trim();
        if (clean.length > 3) lines.push(clean);
      });
    });
    (mod.bullets || []).forEach((b) => {
      const clean = b.trim();
      if (clean.length > 3) lines.push(clean);
    });
    return lines;
  }

  function updateCoachUI(status, statusClass = 'pill-gold', heard = null) {
    el('coachTitle').textContent = coachTitle;
    el('coachCounter').textContent = `Line ${Math.min(coachIdx + 1, coachLines.length)} of ${coachLines.length}`;
    el('coachProgress').style.width = `${coachLines.length ? Math.round((coachIdx / coachLines.length) * 100) : 0}%`;
    el('coachLineText').textContent = coachLines[coachIdx] || 'Confession complete. Amen!';
    const st = el('coachStatus');
    st.className = `pill ${statusClass}`;
    st.textContent = status;
    if (heard !== null) el('coachHeardText').textContent = heard;
  }

  function speakCurrentCoachLine() {
    if (!coachActive) return;
    clearTimeout(coachAdvanceTimer);
    if (coachIdx >= coachLines.length) {
      el('coachProgress').style.width = '100%';
      updateCoachUI('Completed! Amen.', 'pill-emerald', 'You finished every line of this confession.');
      coachChime(780, 0.3);
      return;
    }
    const line = coachLines[coachIdx];
    updateCoachUI('Coach speaking...', 'pill-gold', 'Listen carefully, then repeat aloud...');
    coachUttCounter += 1;
    const uttId = `coach_${coachUttCounter}`;
    if (hasNative()) {
      window.AndroidBridge.stopSpeechConfirm();
      window.AndroidBridge.speakCoachLine(line, ttsRate, uttId);
    } else if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(line);
      u.rate = ttsRate;
      u.onend = () => onCoachLineSpoken();
      u.onerror = () => onCoachLineSpoken();
      window.speechSynthesis.speak(u);
    } else {
      onCoachLineSpoken();
    }
  }

  function onCoachLineSpoken() {
    if (!coachActive) return;
    if (coachManualMode || !hasNative()) {
      updateCoachUI('Your turn: Repeat aloud', 'pill-emerald', 'Say the line aloud, then tap "I Said It".');
      return;
    }
    updateCoachUI('Your turn: Repeat aloud!', 'pill-emerald', 'Listening for your voice...');
    coachChime(520, 0.12);
    window.AndroidBridge.startSpeechConfirm();
  }

  function handleConfirmed(pct, bestText) {
    if (!coachActive) return;
    if (hasNative()) window.AndroidBridge.stopSpeechConfirm();
    if (navigator.vibrate) navigator.vibrate([120, 60, 120]);
    coachChime(720, 0.2);
    updateCoachUI(`Confirmed (${pct}%)`, 'pill-emerald', bestText || 'Verified! Moving to next line...');
    clearTimeout(coachAdvanceTimer);
    coachAdvanceTimer = setTimeout(() => {
      coachIdx += 1;
      speakCurrentCoachLine();
    }, 900);
  }

  function startCoachForModules(mods, title) {
    coachLines = [];
    mods.forEach((m) => coachLines.push(...splitIntoLines(m)));
    if (!coachLines.length) return AppUI.toast('No confession lines found.');
    coachTitle = title;
    coachIdx = 0;
    coachActive = true;
    renderAllSpeedPills();
    if (el('confDialog').open) el('confDialog').close();
    if (!el('coachDialog').open) el('coachDialog').showModal();
    speakCurrentCoachLine();
  }

  function stopCoach(closeModal = false) {
    coachActive = false;
    clearTimeout(coachAdvanceTimer);
    if (hasNative()) {
      window.AndroidBridge.stopSpeech();
      window.AndroidBridge.stopSpeechConfirm();
    } else if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    if (closeModal && el('coachDialog').open) el('coachDialog').close();
  }

  window.onNativeTtsDone = (uttId) => {
    if (coachActive && String(uttId).startsWith('coach_')) onCoachLineSpoken();
  };
  window.onNativeSpeechPartial = (text) => { if (coachActive) el('coachHeardText').textContent = text; };
  window.onNativeSpeechResult = (alternatives) => {
    if (!coachActive) return;
    const pct = matchSpokenLine(coachLines[coachIdx] || '', alternatives);
    const best = Array.isArray(alternatives) && alternatives.length ? alternatives[0] : '';
    if (pct >= 55) {
      handleConfirmed(pct, best);
    } else {
      coachChime(320, 0.2);
      updateCoachUI(`Repeat line (${pct}% matched)`, 'pill-danger', `"${best || 'Not clear'}" - try again.`);
      clearTimeout(coachAdvanceTimer);
      coachAdvanceTimer = setTimeout(() => {
        if (coachActive && !coachManualMode && hasNative()) window.AndroidBridge.startSpeechConfirm();
      }, 1100);
    }
  };
  window.onNativeSpeechError = (code) => {
    if (!coachActive) return;
    updateCoachUI('Tap "I Said It" after repeating', 'pill-gold', `Speech check paused (code ${code}).`);
  };

  async function ensureKJV() {
    if (kjv) return kjv;
    const resp = await fetch('./data/kjv.json');
    kjv = await resp.json();
    populateBookSelect();
    return kjv;
  }

  function populateBookSelect() {
    const sel = el('bibleBook');
    sel.innerHTML = '';
    kjv.forEach((b, idx) => {
      const opt = document.createElement('option');
      opt.value = idx;
      opt.textContent = b.name;
      sel.appendChild(opt);
    });
    sel.value = curBookIdx;
    populateChapters();
  }

  function populateChapters() {
    const sel = el('bibleChapter');
    sel.innerHTML = '';
    kjv[curBookIdx].chapters.forEach((_, idx) => {
      const opt = document.createElement('option');
      opt.value = idx;
      opt.textContent = `Ch ${idx + 1}`;
      sel.appendChild(opt);
    });
    sel.value = curChapIdx;
  }

  function renderChapter(scrollVerse = 0) {
    if (!kjv) return;
    const book = kjv[curBookIdx];
    const verses = book.chapters[curChapIdx] || [];
    el('bibleChapHeading').textContent = `${book.name} ${curChapIdx + 1}`;
    const container = el('bibleVerses');
    container.innerHTML = '';
    verses.forEach((text, i) => {
      const vnum = i + 1;
      const key = `${book.name} ${curChapIdx + 1}:${vnum}`;
      const p = document.createElement('p');
      p.className = 'verse' + (highlights[key] ? ' highlighted' : '');
      p.id = `v-${vnum}`;
      p.innerHTML = `<span class="vnum">${vnum}</span>${text}`;
      p.addEventListener('click', async () => {
        highlights[key] = !highlights[key];
        p.classList.toggle('highlighted', !!highlights[key]);
        await AppDB.setKV('bibleHighlights', highlights);
        if (highlights[key]) AppUI.toast(`Highlighted ${key}`);
      });
      container.appendChild(p);
    });
    if (scrollVerse > 0) {
      const target = document.getElementById(`v-${scrollVerse}`);
      if (target) {
        target.classList.add('highlighted');
        setTimeout(() => target.scrollIntoView({ behavior: 'smooth', block: 'center' }), 120);
      }
    }
  }

  // Always opens 100% INSIDE the app!
  async function jumpToRef(refStr) {
    const m = refStr.trim().match(/^((?:[123]\s+)?[A-Za-z]+)\s+(\d+)(?::(\d+(?:-\d+)?))?/);
    if (!m) return AppUI.toast(`Could not parse ${refStr}`);
    await ensureKJV();
    if (!kjv) return;
    let bookName = m[1].toLowerCase().trim();
    bookName = BOOK_ALIASES[bookName] ? BOOK_ALIASES[bookName].toLowerCase() : bookName;
    const idx = kjv.findIndex((b) => b.name.toLowerCase() === bookName || b.name.toLowerCase().startsWith(bookName));
    if (idx === -1) return AppUI.toast(`Book not found: ${m[1]}`);
    curBookIdx = idx;
    curChapIdx = Math.max(0, Math.min(kjv[idx].chapters.length - 1, parseInt(m[2], 10) - 1));
    el('bibleBook').value = curBookIdx;
    populateChapters();
    el('bibleChapter').value = curChapIdx;
    switchSub('bible');
    AppUI.switchTab('word');
    const firstVerse = m[3] ? parseInt(m[3].split('-')[0], 10) : 0;
    renderChapter(firstVerse);
  }

  function doSearch(q) {
    const box = el('bibleSearchResults');
    const query = q.trim().toLowerCase();
    if (!kjv || query.length < 3) {
      box.classList.add('hidden');
      return;
    }
    const hits = [];
    for (let b = 0; b < kjv.length && hits.length < 25; b++) {
      const book = kjv[b];
      for (let c = 0; c < book.chapters.length && hits.length < 25; c++) {
        const verses = book.chapters[c];
        for (let v = 0; v < verses.length && hits.length < 25; v++) {
          if (verses[v].toLowerCase().includes(query)) hits.push({ b, c, v: v + 1, name: book.name, text: verses[v] });
        }
      }
    }
    box.classList.remove('hidden');
    if (!hits.length) { box.innerHTML = '<p class="muted">No matching verses found.</p>'; return; }
    box.innerHTML = `<div class="eyebrow mb-2">${hits.length} MATCHES</div>`;
    hits.forEach((h) => {
      const div = document.createElement('div');
      div.className = 'timeline-item';
      div.innerHTML = `<div class="timeline-info"><div class="timeline-title">${h.name} ${h.c + 1}:${h.v}</div><div class="timeline-sub">${h.text}</div></div>`;
      div.addEventListener('click', () => {
        curBookIdx = h.b; curChapIdx = h.c;
        el('bibleBook').value = curBookIdx; populateChapters(); el('bibleChapter').value = curChapIdx;
        box.classList.add('hidden'); renderChapter(h.v);
      });
      box.appendChild(div);
    });
  }

  function toggleReadAloud() {
    const btn = el('btnReadChapAudio');
    if (!kjv) return;
    if (readingTTS) {
      if (hasNative()) window.AndroidBridge.stopSpeech();
      else if ('speechSynthesis' in window) window.speechSynthesis.cancel();
      readingTTS = false;
      btn.textContent = 'Listen Chapter';
      return;
    }
    const book = kjv[curBookIdx];
    const text = `${book.name}, chapter ${curChapIdx + 1}. ` + (book.chapters[curChapIdx] || []).join(' ');
    if (hasNative()) {
      readingTTS = true;
      btn.textContent = 'Stop Audio';
      window.AndroidBridge.speakText(text, ttsRate);
    } else if ('speechSynthesis' in window) {
      const u = new SpeechSynthesisUtterance(text);
      u.rate = ttsRate;
      u.onend = () => { readingTTS = false; btn.textContent = 'Listen Chapter'; };
      window.speechSynthesis.cancel();
      readingTTS = true;
      btn.textContent = 'Stop Audio';
      window.speechSynthesis.speak(u);
    }
  }

  function toggleConfAI() {
    const btn = el('btnListenConfModule');
    const audio = el('confAiAudio');
    if (!conf) return;
    const mod = conf.modules.find((m) => m.id === curModId) || conf.modules[0];

    if (confPlayingAI) {
      audio.pause();
      if (hasNative()) window.AndroidBridge.stopSpeech();
      else if ('speechSynthesis' in window) window.speechSynthesis.cancel();
      confPlayingAI = false;
      btn.textContent = 'Play AI Voice';
      return;
    }

    // Prefer studio AI male narration MP3 (cached offline or streamed!)
    const localOffline = hasNative() && window.AndroidBridge.hasOfflineVoice && window.AndroidBridge.hasOfflineVoice(mod.id);
    const src = localOffline ? `https://appassets.androidplatform.net/voices/${mod.id}.mp3` : (mod.aiAudioUrl || '');
    if (src) {
      audio.src = src;
      audio.playbackRate = ttsRate;
      audio.classList.remove('hidden');
      audio.play().then(() => {
        confPlayingAI = true;
        btn.textContent = 'Pause AI Voice';
      }).catch(() => {
        fallbackSpeakConf(mod, btn);
      });
      if (!localOffline && hasNative() && window.AndroidBridge.downloadConfessionVoice && mod.aiAudioUrl) {
        window.AndroidBridge.downloadConfessionVoice(mod.id, mod.aiAudioUrl);
      }
      return;
    }
    fallbackSpeakConf(mod, btn);
  }

  function fallbackSpeakConf(mod, btn) {
    const text = `${mod.title}. ${splitIntoLines(mod).join(' ')}`;
    if (hasNative()) {
      confPlayingAI = true;
      btn.textContent = 'Stop Voice';
      window.AndroidBridge.speakText(text, ttsRate);
    } else if ('speechSynthesis' in window) {
      const u = new SpeechSynthesisUtterance(text);
      u.rate = ttsRate;
      u.onend = () => { confPlayingAI = false; btn.textContent = 'Play AI Voice'; };
      window.speechSynthesis.cancel();
      confPlayingAI = true;
      btn.textContent = 'Stop Voice';
      window.speechSynthesis.speak(u);
    }
  }

  function renderReadingPlan() {
    if (!readingPlan || !Array.isArray(readingPlan.days)) return;
    el('planTitle').textContent = readingPlan.planName || 'CHURCH BIBLE READING PLAN';
    const todayKey = ScheduleEngine.getWATNow().dateKey;
    const entry = readingPlan.days.find((d) => d.date === todayKey) || readingPlan.days[0];
    el('planNote').textContent = entry.focusNote || readingPlan.note || '';
    const box = el('planPassages');
    box.innerHTML = '';
    (entry.passages || []).forEach((p) => {
      const b = document.createElement('button');
      b.className = 'pill pill-gold';
      b.textContent = p;
      b.addEventListener('click', () => jumpToRef(p));
      box.appendChild(b);
    });
  }

  function renderConfPills() {
    if (!conf) return;
    const pills = el('confModulePills');
    pills.innerHTML = '';
    conf.modules.forEach((m) => {
      const b = document.createElement('button');
      b.className = 'pill' + (m.id === curModId ? ' active' : '');
      b.textContent = m.title;
      b.addEventListener('click', () => {
        curModId = m.id;
        confPlayingAI = false;
        el('btnListenConfModule').textContent = 'Play AI Voice';
        el('confAiAudio').pause();
        renderConfPills();
        renderConfModule();
      });
      pills.appendChild(b);
    });
  }

  function renderConfModule() {
    if (!conf) return;
    const mod = conf.modules.find((m) => m.id === curModId) || conf.modules[0];
    const card = el('confModuleCard');
    const scHtml = mod.scriptures.length
      ? `<div class="pill-row">${mod.scriptures.map((s) => `<button class="pill pill-gold" data-ref="${s}">${s}</button>`).join('')}</div>`
      : '';
    const paras = mod.paragraphs.map((p) => `<p>${p}</p>`).join('');
    const buls = mod.bullets && mod.bullets.length ? `<ul>${mod.bullets.map((b) => `<li>${b}</li>`).join('')}</ul>` : '';
    card.innerHTML = `<div class="eyebrow">${mod.title}</div>${scHtml}<div class="mt-2">${paras}${buls}</div>`;
    card.querySelectorAll('[data-ref]').forEach((btn) => btn.addEventListener('click', () => jumpToRef(btn.dataset.ref)));
  }

  function getTodayModules() {
    if (!conf) return [];
    const today = ScheduleEngine.getToday();
    const ids = today ? today.day.confessionModules : ['cardinal', 'ministry', 'body'];
    return ids.map((id) => conf.modules.find((x) => x.id === id)).filter(Boolean);
  }

  function openTodayConfModal() {
    if (!conf) return;
    const today = ScheduleEngine.getToday();
    const mods = getTodayModules();
    el('confModalTitle').textContent = `${today ? today.day.label : 'Today'}: Male Confessions`;
    el('confModalBody').innerHTML = mods.map((m) =>
      `<div class="mb-2"><div class="eyebrow">${m.title}</div><div class="mt-1">${m.paragraphs.map((p) => `<p>${p}</p>`).join('')}</div></div>`
    ).join('<hr style="border-color:var(--border);margin:14px 0;">');
    el('confDialog').showModal();
  }

  async function init() {
    highlights = await AppDB.getKV('bibleHighlights', {});
    ttsRate = await AppDB.getKV('ttsRate', 1.0);
    coachManualMode = await AppDB.getKV('coachManualMode', false);

    // Load live-cached confessions or bundled fallback
    if (hasNative() && window.AndroidBridge.getCachedConfessionsJson) {
      try {
        const cRaw = window.AndroidBridge.getCachedConfessionsJson();
        if (cRaw && cRaw.length > 50) conf = JSON.parse(cRaw);
      } catch (_) {}
    }
    if (!conf) conf = await (await fetch('./data/confessions.json')).json();

    // Load live-cached Church Reading Plan or bundled fallback
    if (hasNative() && window.AndroidBridge.getCachedReadingPlanJson) {
      try {
        const pRaw = window.AndroidBridge.getCachedReadingPlanJson();
        if (pRaw && pRaw.length > 30) readingPlan = JSON.parse(pRaw);
      } catch (_) {}
    }
    if (!readingPlan) {
      try { readingPlan = await (await fetch('./data/reading_plan.json')).json(); } catch (_) {}
    }

    renderConfPills();
    renderConfModule();
    renderReadingPlan();
    renderAllSpeedPills();

    el('confAiAudio').addEventListener('ended', () => {
      confPlayingAI = false;
      el('btnListenConfModule').textContent = 'Play AI Voice';
    });

    document.querySelectorAll('#wordSubTabs .seg-btn').forEach((b) => b.addEventListener('click', () => switchSub(b.dataset.sub)));
    el('bibleBook').addEventListener('change', (e) => { curBookIdx = Number(e.target.value); curChapIdx = 0; populateChapters(); renderChapter(); });
    el('bibleChapter').addEventListener('change', (e) => { curChapIdx = Number(e.target.value); renderChapter(); });
    el('btnPrevChap').addEventListener('click', () => {
      if (!kjv) return;
      if (curChapIdx > 0) curChapIdx--;
      else if (curBookIdx > 0) { curBookIdx--; curChapIdx = kjv[curBookIdx].chapters.length - 1; el('bibleBook').value = curBookIdx; populateChapters(); }
      el('bibleChapter').value = curChapIdx;
      renderChapter();
    });
    el('btnNextChap').addEventListener('click', () => {
      if (!kjv) return;
      if (curChapIdx < kjv[curBookIdx].chapters.length - 1) curChapIdx++;
      else if (curBookIdx < kjv.length - 1) { curBookIdx++; curChapIdx = 0; el('bibleBook').value = curBookIdx; populateChapters(); }
      el('bibleChapter').value = curChapIdx;
      renderChapter();
    });
    el('btnReadChapAudio').addEventListener('click', toggleReadAloud);
    el('bibleSearch').addEventListener('input', (e) => doSearch(e.target.value));

    el('btnStartConfCoach').addEventListener('click', () => {
      const mod = conf.modules.find((m) => m.id === curModId) || conf.modules[0];
      startCoachForModules([mod], mod.title);
    });
    el('btnListenConfModule').addEventListener('click', toggleConfAI);
    el('btnModalStartCoach').addEventListener('click', () => {
      const today = ScheduleEngine.getToday();
      startCoachForModules(getTodayModules(), `${today ? today.day.label : 'Today'}'s Confessions`);
    });
    el('btnCloseConf').addEventListener('click', () => el('confDialog').close());

    el('btnCloseCoach').addEventListener('click', () => stopCoach(true));
    el('btnCoachStop').addEventListener('click', () => stopCoach(true));
    el('btnCoachReplay').addEventListener('click', speakCurrentCoachLine);
    el('btnCoachListenAgain').addEventListener('click', () => {
      if (coachActive && hasNative()) {
        updateCoachUI('Your turn: Repeat aloud!', 'pill-emerald', 'Listening for your voice...');
        window.AndroidBridge.startSpeechConfirm();
      }
    });
    el('btnCoachConfirmManual').addEventListener('click', () => handleConfirmed(100, 'Confirmed manually.'));
    el('btnCoachSkip').addEventListener('click', () => { clearTimeout(coachAdvanceTimer); coachIdx += 1; speakCurrentCoachLine(); });
    el('chkCoachManualMode').checked = coachManualMode;
    el('chkCoachManualMode').addEventListener('change', async (e) => { coachManualMode = e.target.checked; await AppDB.setKV('coachManualMode', coachManualMode); });
    el('coachDialog').addEventListener('close', () => stopCoach(false));

    await ensureKJV();
    renderChapter();
    startAutoBibleTimer();
  }

  return { init, switchSub, openTodayConfModal, jumpToRef, getRate, renderAllSpeedPills };
})();
