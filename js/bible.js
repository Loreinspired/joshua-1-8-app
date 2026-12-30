/* Offline KJV Bible Reader, Search, YouVersion Integration, HD Voice Picker & Call-and-Response Confession Coach */
const BibleUI = (() => {
  let kjv = null;
  let conf = null;
  let curBookIdx = 5; // Joshua
  let curChapIdx = 0; // Chapter 1
  let curModId = 'cardinal';
  let highlights = {};
  let readingTTS = false;
  let confContinuousTTS = false;
  let ttsRate = 1.0;
  let ttsPitch = 0.95;
  let yvVersion = '116'; // NLT default
  let preferYouVersion = false;
  const SPEEDS = [0.8, 1.0, 1.2, 1.4, 1.6];

  // Coach state
  let coachLines = [];
  let coachTitle = '';
  let coachIdx = 0;
  let coachActive = false;
  let coachUttCounter = 0;
  let coachManualMode = false;
  let coachAdvanceTimer = null;

  // Complete 66-book USFM map for YouVersion deep links
  const USFM_BY_NAME = {
    'genesis': 'gen', 'exodus': 'exo', 'leviticus': 'lev', 'numbers': 'num', 'deuteronomy': 'deu',
    'joshua': 'jos', 'judges': 'jdg', 'ruth': 'rut', '1 samuel': '1sa', '2 samuel': '2sa',
    '1 kings': '1ki', '2 kings': '2ki', '1 chronicles': '1ch', '2 chronicles': '2ch', 'ezra': 'ezr',
    'nehemiah': 'neh', 'esther': 'est', 'job': 'job', 'psalms': 'psa', 'psalm': 'psa', 'proverbs': 'pro',
    'ecclesiastes': 'ecc', 'song of solomon': 'sng', 'isaiah': 'isa', 'jeremiah': 'jer',
    'lamentations': 'lam', 'ezekiel': 'ezk', 'daniel': 'dan', 'hosea': 'hos', 'joel': 'jol',
    'amos': 'amo', 'obadiah': 'oba', 'jonah': 'jon', 'micah': 'mic', 'nahum': 'nam',
    'habakkuk': 'hab', 'zephaniah': 'zep', 'haggai': 'hag', 'zechariah': 'zec', 'malachi': 'mal',
    'matthew': 'mat', 'mark': 'mrk', 'luke': 'luk', 'john': 'jhn', 'acts': 'act', 'romans': 'rom',
    '1 corinthians': '1co', '2 corinthians': '2co', 'galatians': 'gal', 'ephesians': 'eph',
    'philippians': 'php', 'colossians': 'col', '1 thessalonians': '1th', '2 thessalonians': '2th',
    '1 timothy': '1ti', '2 timothy': '2ti', 'titus': 'tit', 'philemon': 'phm', 'hebrews': 'heb',
    'james': 'jas', '1 peter': '1pe', '2 peter': '2pe', '1 john': '1jn', '2 john': '2jn',
    '3 john': '3jn', 'jude': 'jud', 'revelation': 'rev'
  };

  const BOOK_ALIASES = {
    psalm: 'Psalms', psalms: 'Psalms', gen: 'Genesis', duet: 'Deuteronomy', deut: 'Deuteronomy',
    proverb: 'Proverbs', '1 corithians': '1 Corinthians', '1corithians': '1 Corinthians',
    '1 peter': '1 Peter', '2 peter': '2 Peter', '1 john': '1 John', '1 corinthians': '1 Corinthians',
    '2 corinthians': '2 Corinthians', '1 timothy': '1 Timothy', '2 timothy': '2 Timothy',
    '2 chronicles': '2 Chronicles', col: 'Colossians'
  };

  const hasNative = () => !!(window.AndroidBridge && window.AndroidBridge.isNative());
  function el(id) { return document.getElementById(id); }

  function buildYouVersionUrl(bookName, chapNum, versePart = '') {
    const clean = (bookName || 'Joshua').toLowerCase().trim();
    const mapped = BOOK_ALIASES[clean] ? BOOK_ALIASES[clean].toLowerCase() : clean;
    const code = USFM_BY_NAME[mapped] || USFM_BY_NAME[Object.keys(USFM_BY_NAME).find((k) => k.startsWith(mapped))] || 'jos';
    const v = versePart ? `.${versePart.replace(/\s+/g, '')}` : '';
    return `https://www.bible.com/bible/${yvVersion}/${code}.${chapNum}${v}`;
  }

  function openInYouVersion(url) {
    if (hasNative() && window.AndroidBridge.openYouVersion) {
      window.AndroidBridge.openYouVersion(url);
    } else {
      window.open(url, '_blank', 'noopener');
    }
  }

  function openVoicePicker() {
    const dlg = el('voiceDialog');
    const sel = el('voiceSelect');
    sel.innerHTML = '';
    if (hasNative() && window.AndroidBridge.listEnglishVoices) {
      try {
        const list = JSON.parse(window.AndroidBridge.listEnglishVoices() || '[]');
        if (!list.length) {
          const opt = document.createElement('option');
          opt.value = '';
          opt.textContent = 'Default Android English Voice';
          sel.appendChild(opt);
        } else {
          list.forEach((v) => {
            const opt = document.createElement('option');
            opt.value = v.name;
            opt.textContent = v.label;
            if (v.active) opt.selected = true;
            sel.appendChild(opt);
          });
        }
        ttsPitch = window.AndroidBridge.getSavedPitch ? Number(window.AndroidBridge.getSavedPitch()) : ttsPitch;
      } catch (_) {}
    } else {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = 'Browser Default Voice';
      sel.appendChild(opt);
    }
    document.querySelectorAll('#pitchPills .pill').forEach((p) => {
      p.classList.toggle('active', Math.abs(parseFloat(p.dataset.pitch) - ttsPitch) < 0.03);
    });
    if (!dlg.open) dlg.showModal();
  }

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
    renderAllSpeedPills();
    AppUI.toast(`Read-aloud speed: ${ttsRate.toFixed(1)}x`);
  }

  function getRate() { return ttsRate; }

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
        const hit = spokenTokens.some((sw) => {
          if (sw === tw) return true;
          if (tw.length >= 5 && sw.length >= 4 && (sw.startsWith(tw.slice(0, 4)) || tw.startsWith(sw.slice(0, 4)))) return true;
          return false;
        });
        if (hit) matched++;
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
    const pct = coachLines.length ? Math.round((coachIdx / coachLines.length) * 100) : 0;
    el('coachProgress').style.width = `${pct}%`;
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
    if (coachManualMode) {
      updateCoachUI('Your turn: Repeat aloud', 'pill-emerald', 'Say the line aloud, then tap "I Said It".');
      return;
    }
    if (hasNative()) {
      updateCoachUI('Your turn: Repeat aloud!', 'pill-emerald', 'Listening for your voice...');
      coachChime(520, 0.12);
      window.AndroidBridge.startSpeechConfirm();
    } else {
      updateCoachUI('Your turn: Repeat aloud', 'pill-emerald', 'Say the line aloud, then tap "I Said It".');
    }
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

  window.onNativeSpeechPartial = (text) => {
    if (!coachActive) return;
    el('coachHeardText').textContent = text;
  };

  window.onNativeSpeechResult = (alternatives) => {
    if (!coachActive) return;
    const target = coachLines[coachIdx] || '';
    const pct = matchSpokenLine(target, alternatives);
    const best = Array.isArray(alternatives) && alternatives.length ? alternatives[0] : '';
    if (pct >= 55) {
      handleConfirmed(pct, best);
    } else {
      coachChime(320, 0.2);
      updateCoachUI(`Repeat line (${pct}% matched)`, 'pill-danger', `"${best || 'Not clear'}" - try again.`);
      clearTimeout(coachAdvanceTimer);
      coachAdvanceTimer = setTimeout(() => {
        if (coachActive && !coachManualMode && hasNative()) {
          window.AndroidBridge.startSpeechConfirm();
        }
      }, 1100);
    }
  };

  window.onNativeSpeechError = (code) => {
    if (!coachActive) return;
    if (code === 2 || code === 1) {
      updateCoachUI('Offline: Tap "I Said It" or enable manual mode', 'pill-danger', 'Speech recognition needs internet on this phone.');
    } else if (code === 6 || code === 7) {
      updateCoachUI('Did not catch that. Tap Listen Again', 'pill-gold', 'Speak clearly closer to your phone microphone.');
    } else {
      updateCoachUI('Mic/speech unavailable (use I Said It)', 'pill-gold', `Code ${code}: tap "I Said It" after repeating.`);
    }
  };

  async function ensureKJV() {
    if (kjv) return kjv;
    try {
      const resp = await fetch('./data/kjv.json');
      kjv = await resp.json();
    } catch (e) {
      el('bibleVerses').textContent = 'Offline KJV Bible could not load yet. Connect once to cache it.';
      return null;
    }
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
        if (highlights[key] && navigator.clipboard) {
          navigator.clipboard.writeText(`${text} (${key} KJV)`).catch(() => {});
          AppUI.toast(`Highlighted & copied ${key}`);
        }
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

  async function jumpToRef(refStr) {
    const m = refStr.trim().match(/^((?:[123]\s+)?[A-Za-z]+)\s+(\d+)(?::(\d+(?:-\d+)?))?/);
    if (!m) return AppUI.toast(`Could not parse ${refStr}`);

    if (preferYouVersion) {
      openInYouVersion(buildYouVersionUrl(m[1], m[2], m[3] || ''));
      return;
    }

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
          if (verses[v].toLowerCase().includes(query)) {
            hits.push({ b, c, v: v + 1, name: book.name, text: verses[v] });
          }
        }
      }
    }
    box.classList.remove('hidden');
    if (!hits.length) {
      box.innerHTML = '<p class="muted">No matching verses found.</p>';
      return;
    }
    box.innerHTML = `<div class="eyebrow mb-2">${hits.length} MATCH${hits.length > 1 ? 'ES' : ''}</div>`;
    hits.forEach((h) => {
      const div = document.createElement('div');
      div.className = 'timeline-item';
      div.innerHTML = `<div class="timeline-info"><div class="timeline-title">${h.name} ${h.c + 1}:${h.v}</div><div class="timeline-sub">${h.text}</div></div>`;
      div.addEventListener('click', () => {
        curBookIdx = h.b;
        curChapIdx = h.c;
        el('bibleBook').value = curBookIdx;
        populateChapters();
        el('bibleChapter').value = curChapIdx;
        box.classList.add('hidden');
        renderChapter(h.v);
      });
      box.appendChild(div);
    });
  }

  function toggleReadAloud() {
    const btn = el('btnReadChapAudio');
    if (!hasNative() && !('speechSynthesis' in window)) {
      return AppUI.toast('Read-Aloud voice is not available on this device.');
    }
    if (!kjv) return;
    if (readingTTS) {
      if (hasNative()) window.AndroidBridge.stopSpeech();
      else window.speechSynthesis.cancel();
      readingTTS = false;
      btn.textContent = 'Listen Chapter';
      return;
    }
    const book = kjv[curBookIdx];
    const verses = book.chapters[curChapIdx] || [];
    const text = `${book.name}, chapter ${curChapIdx + 1}. ` + verses.join(' ');
    if (hasNative()) {
      readingTTS = true;
      btn.textContent = 'Stop Audio';
      window.AndroidBridge.speakText(text, ttsRate);
      return;
    }
    const u = new SpeechSynthesisUtterance(text);
    u.rate = ttsRate;
    u.onend = () => { readingTTS = false; btn.textContent = 'Listen Chapter'; };
    u.onerror = () => { readingTTS = false; btn.textContent = 'Listen Chapter'; };
    window.speechSynthesis.cancel();
    readingTTS = true;
    btn.textContent = 'Stop Audio';
    window.speechSynthesis.speak(u);
  }

  function toggleConfContinuous() {
    const btn = el('btnListenConfModule');
    if (!conf) return;
    if (confContinuousTTS) {
      if (hasNative()) window.AndroidBridge.stopSpeech();
      else if ('speechSynthesis' in window) window.speechSynthesis.cancel();
      confContinuousTTS = false;
      btn.textContent = 'Listen Continuous';
      return;
    }
    const mod = conf.modules.find((m) => m.id === curModId) || conf.modules[0];
    const text = `${mod.title}. ${splitIntoLines(mod).join(' ')}`;
    if (hasNative()) {
      confContinuousTTS = true;
      btn.textContent = 'Stop Listening';
      window.AndroidBridge.speakText(text, ttsRate);
    } else if ('speechSynthesis' in window) {
      const u = new SpeechSynthesisUtterance(text);
      u.rate = ttsRate;
      u.onend = () => { confContinuousTTS = false; btn.textContent = 'Listen Continuous'; };
      window.speechSynthesis.cancel();
      confContinuousTTS = true;
      btn.textContent = 'Stop Listening';
      window.speechSynthesis.speak(u);
    }
  }

  function switchSub(sub) {
    document.querySelectorAll('#wordSubTabs .seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.sub === sub));
    el('wordBiblePane').classList.toggle('hidden', sub !== 'bible');
    el('wordConfPane').classList.toggle('hidden', sub !== 'confessions');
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
    const buls = mod.bullets && mod.bullets.length
      ? `<ul>${mod.bullets.map((b) => `<li>${b}</li>`).join('')}</ul>`
      : '';
    card.innerHTML = `<div class="eyebrow">${mod.title}</div>${scHtml}<div class="mt-2">${paras}${buls}</div>`;
    card.querySelectorAll('[data-ref]').forEach((btn) => {
      btn.addEventListener('click', () => jumpToRef(btn.dataset.ref));
    });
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
    el('confModalTitle').textContent = `${today ? today.day.label : 'Today'}: Speak Aloud`;
    el('confModalBody').innerHTML = mods.map((m) =>
      `<div class="mb-2"><div class="eyebrow">${m.title}</div><div class="mt-1">${m.paragraphs.map((p) => `<p>${p}</p>`).join('')}</div></div>`
    ).join('<hr style="border-color:var(--border);margin:14px 0;">');
    el('confDialog').showModal();
  }

  async function init() {
    highlights = await AppDB.getKV('bibleHighlights', {});
    ttsRate = await AppDB.getKV('ttsRate', 1.0);
    coachManualMode = await AppDB.getKV('coachManualMode', false);
    yvVersion = await AppDB.getKV('yvVersion', '116');
    preferYouVersion = await AppDB.getKV('preferYouVersion', false);

    const resp = await fetch('./data/confessions.json');
    conf = await resp.json();
    renderConfPills();
    renderConfModule();
    renderAllSpeedPills();

    el('yvVersion').value = yvVersion;
    el('yvVersion').addEventListener('change', async (e) => {
      yvVersion = e.target.value;
      await AppDB.setKV('yvVersion', yvVersion);
    });
    el('chkPreferYouVersion').checked = preferYouVersion;
    el('chkPreferYouVersion').addEventListener('change', async (e) => {
      preferYouVersion = e.target.checked;
      await AppDB.setKV('preferYouVersion', preferYouVersion);
    });
    el('btnOpenYouVersion').addEventListener('click', () => {
      const bookName = kjv ? kjv[curBookIdx].name : 'Joshua';
      openInYouVersion(buildYouVersionUrl(bookName, curChapIdx + 1));
    });

    // Voice picker wiring
    ['btnOpenVoicePickerBible', 'btnOpenVoicePickerConf', 'btnOpenVoicePickerSet'].forEach((id) => {
      el(id)?.addEventListener('click', openVoicePicker);
    });
    el('btnCloseVoice').addEventListener('click', () => el('voiceDialog').close());
    document.querySelectorAll('#pitchPills .pill').forEach((p) => {
      p.addEventListener('click', () => {
        ttsPitch = parseFloat(p.dataset.pitch);
        document.querySelectorAll('#pitchPills .pill').forEach((x) => x.classList.toggle('active', x === p));
      });
    });
    el('btnSaveVoice').addEventListener('click', () => {
      const vName = el('voiceSelect').value;
      if (hasNative() && window.AndroidBridge.setVoice) {
        window.AndroidBridge.setVoice(vName, ttsPitch);
      }
      el('voiceDialog').close();
      AppUI.toast('Voice and pitch saved!');
    });
    el('btnPreviewVoice').addEventListener('click', () => {
      const vName = el('voiceSelect').value;
      const sample = 'This book of the law shall not depart out of thy mouth; but thou shalt meditate therein day and night.';
      if (hasNative() && window.AndroidBridge.setVoice) {
        window.AndroidBridge.setVoice(vName, ttsPitch);
        window.AndroidBridge.speakText(sample, ttsRate);
      } else if ('speechSynthesis' in window) {
        window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(sample);
        u.rate = ttsRate;
        u.pitch = ttsPitch;
        window.speechSynthesis.speak(u);
      }
    });
    el('btnInstallHdVoices').addEventListener('click', () => {
      if (hasNative() && window.AndroidBridge.openTtsSettings) {
        window.AndroidBridge.openTtsSettings();
      } else {
        AppUI.toast('Open Android Settings > Text-to-speech to install HD voices.');
      }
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
    el('btnMarkWordRead').addEventListener('click', async () => {
      const wat = ScheduleEngine.getWATNow();
      const log = await AppDB.getLog(wat.dateKey);
      log.wordMins = (log.wordMins || 0) + 20;
      await AppDB.saveLog(log);
      if (window.TrackerUI) TrackerUI.refresh();
      AppUI.toast('Logged 20 mins of Bible reading!');
    });

    el('btnStartConfCoach').addEventListener('click', () => {
      const mod = conf.modules.find((m) => m.id === curModId) || conf.modules[0];
      startCoachForModules([mod], mod.title);
    });
    el('btnListenConfModule').addEventListener('click', toggleConfContinuous);
    el('btnModalStartCoach').addEventListener('click', () => {
      const today = ScheduleEngine.getToday();
      startCoachForModules(getTodayModules(), `${today ? today.day.label : 'Today'}'s Confessions`);
    });
    el('btnCloseConf').addEventListener('click', () => el('confDialog').close());

    el('btnCloseCoach').addEventListener('click', () => stopCoach(true));
    el('btnCoachStop').addEventListener('click', () => stopCoach(true));
    el('btnCoachReplay').addEventListener('click', speakCurrentCoachLine);
    el('btnCoachListenAgain').addEventListener('click', () => {
      if (!coachActive) return;
      if (hasNative()) {
        updateCoachUI('Your turn: Repeat aloud!', 'pill-emerald', 'Listening for your voice...');
        window.AndroidBridge.startSpeechConfirm();
      }
    });
    el('btnCoachConfirmManual').addEventListener('click', () => handleConfirmed(100, 'Confirmed manually.'));
    el('btnCoachSkip').addEventListener('click', () => {
      clearTimeout(coachAdvanceTimer);
      coachIdx += 1;
      speakCurrentCoachLine();
    });
    el('chkCoachManualMode').checked = coachManualMode;
    el('chkCoachManualMode').addEventListener('change', async (e) => {
      coachManualMode = e.target.checked;
      await AppDB.setKV('coachManualMode', coachManualMode);
    });
    el('coachDialog').addEventListener('close', () => stopCoach(false));

    await ensureKJV();
    renderChapter();
  }

  return { init, switchSub, openTodayConfModal, jumpToRef, getRate, renderAllSpeedPills };
})();
