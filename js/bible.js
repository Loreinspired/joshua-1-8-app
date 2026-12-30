/* Offline KJV Bible Reader, Search, Read-Aloud TTS & Male-Edition Faith Confessions */
const BibleUI = (() => {
  let kjv = null;
  let conf = null;
  let curBookIdx = 5; // Joshua
  let curChapIdx = 0; // Chapter 1
  let curModId = 'cardinal';
  let highlights = {};
  let readingTTS = false;

  const BOOK_ALIASES = {
    psalm: 'Psalms',
    psalms: 'Psalms',
    gen: 'Genesis',
    duet: 'Deuteronomy',
    deut: 'Deuteronomy',
    proverb: 'Proverbs',
    '1 corithians': '1 Corinthians',
    '1corithians': '1 Corinthians',
    '1 peter': '1 Peter',
    '2 peter': '2 Peter',
    '1 john': '1 John',
    '1 corinthians': '1 Corinthians',
    '2 corinthians': '2 Corinthians',
    '1 timothy': '1 Timothy',
    '2 timothy': '2 Timothy',
    '2 chronicles': '2 Chronicles',
    col: 'Colossians'
  };

  function el(id) { return document.getElementById(id); }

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
    const chaps = kjv[curBookIdx].chapters;
    chaps.forEach((_, idx) => {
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
    await ensureKJV();
    if (!kjv) return;
    const m = refStr.trim().match(/^((?:[123]\s+)?[A-Za-z]+)\s+(\d+)(?::(\d+))?/);
    if (!m) return AppUI.toast(`Could not parse ${refStr}`);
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
    renderChapter(m[3] ? parseInt(m[3], 10) : 0);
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
    const isNative = !!(window.AndroidBridge && window.AndroidBridge.isNative());
    if (!isNative && !('speechSynthesis' in window)) {
      return AppUI.toast('Read-Aloud voice is not available on this device.');
    }
    if (!kjv) return;
    if (readingTTS) {
      if (isNative) window.AndroidBridge.stopSpeech();
      else window.speechSynthesis.cancel();
      readingTTS = false;
      btn.textContent = 'Listen Chapter';
      return;
    }
    const book = kjv[curBookIdx];
    const verses = book.chapters[curChapIdx] || [];
    const text = `${book.name}, chapter ${curChapIdx + 1}. ` + verses.join(' ');
    if (isNative) {
      readingTTS = true;
      btn.textContent = 'Stop Audio';
      window.AndroidBridge.speakText(text, 0.94);
      return;
    }
    const u = new SpeechSynthesisUtterance(text);
    u.rate = 0.94;
    u.onend = () => { readingTTS = false; btn.textContent = 'Listen Chapter'; };
    u.onerror = () => { readingTTS = false; btn.textContent = 'Listen Chapter'; };
    window.speechSynthesis.cancel();
    readingTTS = true;
    btn.textContent = 'Stop Audio';
    window.speechSynthesis.speak(u);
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

  function openTodayConfModal() {
    if (!conf) return;
    const today = ScheduleEngine.getToday();
    const ids = today ? today.day.confessionModules : ['cardinal', 'ministry', 'body'];
    el('confModalTitle').textContent = `${today ? today.day.label : 'Today'}: Speak Aloud`;
    const body = el('confModalBody');
    body.innerHTML = ids.map((id) => {
      const m = conf.modules.find((x) => x.id === id);
      if (!m) return '';
      return `<div class="mb-2"><div class="eyebrow">${m.title}</div><div class="mt-1">${m.paragraphs.map((p) => `<p>${p}</p>`).join('')}</div></div>`;
    }).join('<hr style="border-color:var(--border);margin:14px 0;">');
    el('confDialog').showModal();
  }

  async function init() {
    highlights = await AppDB.getKV('bibleHighlights', {});
    const resp = await fetch('./data/confessions.json');
    conf = await resp.json();
    renderConfPills();
    renderConfModule();

    document.querySelectorAll('#wordSubTabs .seg-btn').forEach((b) => {
      b.addEventListener('click', () => switchSub(b.dataset.sub));
    });

    el('bibleBook').addEventListener('change', (e) => {
      curBookIdx = Number(e.target.value);
      curChapIdx = 0;
      populateChapters();
      renderChapter();
    });
    el('bibleChapter').addEventListener('change', (e) => {
      curChapIdx = Number(e.target.value);
      renderChapter();
    });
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
    el('btnCloseConf').addEventListener('click', () => el('confDialog').close());

    await ensureKJV();
    renderChapter();
  }

  return { init, switchSub, openTodayConfModal, jumpToRef };
})();
