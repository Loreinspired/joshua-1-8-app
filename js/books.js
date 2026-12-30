/* 100% In-App Craft Library (Built-In Classics + Native PDF/TXT Reader + Share from WhatsApp/Telegram) & Auto-Tracking */
const BooksUI = (() => {
  let booksData = [];
  let pdBooks = null;
  let activeTrack = 'ALL';
  let readerBook = null;
  let readerChapIdx = 0;
  let readerPdfId = null;
  let readerPdfPage = 0;
  let readerPdfTotal = 0;
  let readerTTS = false;
  let autoCraftSec = 0;
  let libSpeedIdx = 0;
  const speeds = [1.0, 1.25, 1.5, 0.75];
  let libSleepTimer = null;
  let currentLibUrl = null;

  const isNative = () => !!(window.AndroidBridge && window.AndroidBridge.isNative());
  function el(id) { return document.getElementById(id); }

  async function ensurePDBooks() {
    if (pdBooks) return pdBooks;
    pdBooks = await (await fetch('./data/pd_books.json')).json();
    return pdBooks;
  }

  function startAutoCraftTimer() {
    setInterval(() => {
      const dlgOpen = el('readerDialog')?.open;
      const libAudio = el('libAudioPlayer');
      const audioPlaying = libAudio && !libAudio.paused && !libAudio.ended;
      if (!dlgOpen && !audioPlaying) return;
      autoCraftSec += 1;
      if (autoCraftSec >= 60) {
        autoCraftSec = 0;
        const activeTitle = dlgOpen
          ? (el('readerTitle').textContent || 'Craft Book')
          : (el('libAudioTitle').textContent || 'Craft Audiobook');
        if (isNative() && window.AndroidBridge.logAutoCraftMinutes) {
          window.AndroidBridge.logAutoCraftMinutes(activeTitle, 1, audioPlaying ? 'Audio' : 'Read');
        }
      }
    }, 1000);
  }

  function renderImportedBooks() {
    const box = el('importedBooksSection');
    if (!box) return;
    if (!isNative() || !window.AndroidBridge.listImportedBooksJson) {
      box.innerHTML = '';
      return;
    }
    let items = [];
    try { items = JSON.parse(window.AndroidBridge.listImportedBooksJson() || '[]'); } catch (_) {}
    if (!items.length) { box.innerHTML = ''; return; }
    box.innerHTML = `<div class="eyebrow mb-2">YOUR SHARED BOOKS (IN-APP)</div>`;
    items.forEach((b) => {
      const div = document.createElement('div');
      div.className = 'timeline-item';
      div.innerHTML = `
        <div class="timeline-info">
          <div class="timeline-title">${b.title}</div>
          <div class="timeline-sub">${(b.ext || '').toUpperCase().replace('.', '')} | Added ${b.addedAt || ''}</div>
        </div>
        <div class="btn-row" style="flex:0 0 auto;">
          <button class="btn btn-sm btn-primary" data-open>Read</button>
          <button class="btn btn-sm btn-danger" data-del>✕</button>
        </div>
      `;
      div.querySelector('[data-open]').addEventListener('click', () => openNativeBook(b));
      div.querySelector('[data-del]').addEventListener('click', () => {
        window.AndroidBridge.deleteImportedBook(b.id);
        renderImportedBooks();
      });
      box.appendChild(div);
    });
  }

  function openNativeBook(b) {
    if (b.ext === '.pdf') {
      readerBook = null;
      readerPdfId = b.id;
      readerPdfPage = 0;
      readerPdfTotal = window.AndroidBridge.getPdfPageCount(b.id);
      if (readerPdfTotal <= 0) return AppUI.toast('Could not open PDF.');
      el('readerEyebrow').textContent = 'IN-APP PDF READER (AUTO-TRACKED)';
      el('readerTitle').textContent = b.title;
      el('readerTextControls').classList.add('hidden');
      el('readerSpeedPills').classList.add('hidden');
      el('readerContent').classList.add('hidden');
      el('readerPdfWrap').classList.remove('hidden');
      renderPdfPage();
      if (!el('readerDialog').open) el('readerDialog').showModal();
    } else {
      const text = window.AndroidBridge.readImportedBookText(b.id) || '';
      const paras = text.split(/\r?\n\s*\r?\n/).map((p) => p.trim()).filter(Boolean);
      const chunks = [];
      for (let i = 0; i < paras.length; i += 25) {
        chunks.push({ title: `Section ${chunks.length + 1}`, paragraphs: paras.slice(i, i + 25) });
      }
      readerPdfId = null;
      readerBook = { title: b.title, author: 'Imported Book', track: 'LIB', chapters: chunks.length ? chunks : [{ title: 'Full Text', paragraphs: [text] }] };
      readerChapIdx = 0;
      showTextReader();
    }
  }

  function renderPdfPage() {
    if (!readerPdfId || !isNative()) return;
    const dataUrl = window.AndroidBridge.renderPdfPageBase64(readerPdfId, readerPdfPage);
    el('readerPdfPageLabel').textContent = `Page ${readerPdfPage + 1} of ${readerPdfTotal}`;
    if (dataUrl) el('readerPdfImg').src = dataUrl;
  }

  function renderHub() {
    const list = el('booksList');
    list.innerHTML = '';
    const filtered = activeTrack === 'ALL' ? booksData : booksData.filter((b) => b.track === activeTrack);
    filtered.forEach((b) => {
      const div = document.createElement('div');
      div.className = 'book-card';
      div.innerHTML = `
        <div class="card-header" style="margin-bottom:4px;">
          <span class="pill ${b.pd ? 'pill-emerald' : 'pill-gold'}">Track ${b.track} | ${b.pd ? 'Ready In-App' : b.quarter}</span>
        </div>
        <div class="book-title">${b.title}</div>
        <div class="book-author">${b.author}</div>
        <div class="book-why">${b.why}</div>
        ${b.pd ? `<div class="btn-row mt-2"><button class="btn btn-sm btn-primary" data-open-pd="${b.id}">Read &amp; Listen</button></div>` : `<p class="dim mt-1">Share this book's PDF or audio from WhatsApp/Telegram to open it right here.</p>`}
      `;
      div.querySelector('[data-open-pd]')?.addEventListener('click', () => openPDReader(b.id));
      list.appendChild(div);
    });
  }

  async function openPDReader(bookId) {
    const db = await ensurePDBooks();
    const book = db[bookId];
    if (!book) return AppUI.toast('Book not found.');
    readerPdfId = null;
    readerBook = book;
    readerChapIdx = 0;
    showTextReader();
  }

  function showTextReader() {
    el('readerEyebrow').textContent = `TRACK ${readerBook.track || 'LIB'} | ${readerBook.author || 'MY LIBRARY'}`;
    el('readerTitle').textContent = readerBook.title;
    el('readerTextControls').classList.remove('hidden');
    el('readerSpeedPills').classList.remove('hidden');
    el('readerContent').classList.remove('hidden');
    el('readerPdfWrap').classList.add('hidden');
    const sel = el('readerChapterSelect');
    sel.innerHTML = '';
    readerBook.chapters.forEach((c, i) => {
      const opt = document.createElement('option');
      opt.value = i;
      opt.textContent = c.title;
      sel.appendChild(opt);
    });
    sel.value = readerChapIdx;
    renderReaderChapter();
    if (window.BibleUI && BibleUI.renderAllSpeedPills) BibleUI.renderAllSpeedPills();
    if (!el('readerDialog').open) el('readerDialog').showModal();
  }

  function renderReaderChapter() {
    stopReaderTTS();
    const ch = readerBook.chapters[readerChapIdx];
    el('readerContent').innerHTML = `<h4>${ch.title}</h4><div class="mt-1">${ch.paragraphs.map((p) => `<p>${p}</p>`).join('')}</div>`;
  }

  function nativeSpeak(text, rate = 0.94) {
    if (isNative()) window.AndroidBridge.speakText(text, rate);
    else if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.rate = rate;
      window.speechSynthesis.speak(u);
    }
  }

  function stopReaderTTS() {
    if (isNative()) window.AndroidBridge.stopSpeech();
    else if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    readerTTS = false;
    el('btnReaderListen').textContent = 'Listen';
  }

  function toggleReaderTTS() {
    if (!readerBook) return;
    if (readerTTS) { stopReaderTTS(); return; }
    const ch = readerBook.chapters[readerChapIdx];
    const full = `${ch.title}. ${ch.paragraphs.join(' ')}`;
    const rate = window.BibleUI ? BibleUI.getRate() : 1.0;
    if (isNative()) {
      readerTTS = true;
      el('btnReaderListen').textContent = 'Stop';
      window.AndroidBridge.speakText(full, rate);
    } else if ('speechSynthesis' in window) {
      const u = new SpeechSynthesisUtterance(full);
      u.rate = rate;
      u.onend = stopReaderTTS;
      window.speechSynthesis.cancel();
      readerTTS = true;
      el('btnReaderListen').textContent = 'Stop';
      window.speechSynthesis.speak(u);
    }
  }

  window.onNativeSharedBook = (bookId, displayName, ext) => {
    renderImportedBooks();
    AppUI.switchTab('books');
    switchSub('hub');
    AppUI.toast(`Added to Craft Library: ${displayName}`);
    openNativeBook({ id: bookId, title: displayName.replace(/\.(pdf|txt|md)$/i, ''), ext });
  };

  async function renderCastles() {
    const today = ScheduleEngine.getToday();
    if (today) {
      el('castlePromptEyebrow').textContent = `${today.day.label.toUpperCase()} | ${today.day.trackLabel.toUpperCase()}`;
      el('castlePromptText').textContent = today.day.writingPrompt;
    }
    const items = (await AppDB.allFrom('castles')).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    const vault = el('castleVault');
    if (!items.length) { vault.innerHTML = '<p class="muted">No saved paragraphs yet. Write your first above.</p>'; return; }
    vault.innerHTML = '';
    items.forEach((c) => {
      const div = document.createElement('div');
      div.className = 'book-card';
      div.innerHTML = `
        <div class="card-header" style="margin-bottom:4px;"><span class="pill pill-gold">${c.date} | Track ${c.track}</span></div>
        <div class="book-title">${c.title}</div>
        <p class="serif mt-1" style="font-size:15.5px;line-height:1.65;">${c.text.replace(/\n/g, '<br>')}</p>
        <div class="btn-row mt-1">
          <button class="btn btn-sm" data-copy>Copy</button>
          <button class="btn btn-sm" data-listen>Hear Aloud</button>
        </div>
      `;
      div.querySelector('[data-copy]').addEventListener('click', () => { navigator.clipboard?.writeText(c.text); AppUI.toast('Copied.'); });
      div.querySelector('[data-listen]').addEventListener('click', () => nativeSpeak(c.text, 0.9));
      vault.appendChild(div);
    });
  }

  function switchSub(sub) {
    document.querySelectorAll('#craftSubTabs .seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.sub === sub));
    el('craftHubPane').classList.toggle('hidden', sub !== 'hub');
    el('craftCastlesPane').classList.toggle('hidden', sub !== 'castles');
    if (sub === 'castles') renderCastles();
  }

  async function init() {
    const json = await (await fetch('./data/books.json')).json();
    booksData = json.books || [];
    renderImportedBooks();
    renderHub();
    renderCastles();

    document.querySelectorAll('#craftSubTabs .seg-btn').forEach((b) => b.addEventListener('click', () => switchSub(b.dataset.sub)));
    document.querySelectorAll('#bookTrackPills .pill').forEach((p) => {
      p.addEventListener('click', () => {
        activeTrack = p.dataset.track;
        document.querySelectorAll('#bookTrackPills .pill').forEach((x) => x.classList.toggle('active', x === p));
        renderHub();
      });
    });

    el('btnCloseReader').addEventListener('click', () => { stopReaderTTS(); el('readerDialog').close(); });
    el('readerChapterSelect').addEventListener('change', (e) => { readerChapIdx = Number(e.target.value); renderReaderChapter(); });
    el('btnReaderPrev').addEventListener('click', () => {
      if (readerPdfId) { if (readerPdfPage > 0) { readerPdfPage--; renderPdfPage(); } return; }
      if (readerChapIdx > 0) { readerChapIdx--; el('readerChapterSelect').value = readerChapIdx; renderReaderChapter(); }
    });
    el('btnReaderNext').addEventListener('click', () => {
      if (readerPdfId) { if (readerPdfPage < readerPdfTotal - 1) { readerPdfPage++; renderPdfPage(); } return; }
      if (readerBook && readerChapIdx < readerBook.chapters.length - 1) { readerChapIdx++; el('readerChapterSelect').value = readerChapIdx; renderReaderChapter(); }
    });
    el('btnReaderListen').addEventListener('click', toggleReaderTTS);

    el('libFileInput').addEventListener('change', async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      if (f.type.startsWith('audio/') || f.name.toLowerCase().endsWith('.m4b')) {
        if (currentLibUrl) URL.revokeObjectURL(currentLibUrl);
        currentLibUrl = URL.createObjectURL(f);
        el('libAudioTitle').textContent = f.name;
        el('libAudioPlayer').src = currentLibUrl;
        el('libAudioCard').classList.remove('hidden');
        el('libAudioPlayer').play().catch(() => {});
        AppUI.toast(`Playing ${f.name} (auto-tracking active)`);
      } else {
        const text = await f.text();
        const paras = text.split(/\r?\n\s*\r?\n/).map((p) => p.trim()).filter(Boolean);
        const chunks = [];
        for (let i = 0; i < paras.length; i += 25) chunks.push({ title: `Section ${chunks.length + 1}`, paragraphs: paras.slice(i, i + 25) });
        readerPdfId = null;
        readerBook = { title: f.name, author: 'My Library', track: 'LIB', chapters: chunks.length ? chunks : [{ title: 'Full Text', paragraphs: [text] }] };
        readerChapIdx = 0;
        showTextReader();
      }
    });

    el('btnLibSpeed').addEventListener('click', () => {
      libSpeedIdx = (libSpeedIdx + 1) % speeds.length;
      el('libAudioPlayer').playbackRate = speeds[libSpeedIdx];
      el('btnLibSpeed').textContent = `${speeds[libSpeedIdx]}x`;
    });
    el('btnLibSleep').addEventListener('click', () => {
      clearTimeout(libSleepTimer);
      libSleepTimer = setTimeout(() => { el('libAudioPlayer').pause(); AppUI.toast('Sleep timer paused audiobook.'); }, 15 * 60 * 1000);
      AppUI.toast('Sleep timer set for 15 minutes.');
    });

    el('btnHearParagraph').addEventListener('click', () => {
      const txt = el('castleBody').value.trim();
      if (!txt) return AppUI.toast('Write a paragraph first.');
      nativeSpeak(txt, 0.9);
    });
    el('btnSaveCastle').addEventListener('click', async () => {
      const title = el('castleTitle').value.trim() || 'Untitled Paragraph';
      const text = el('castleBody').value.trim();
      if (!text) return AppUI.toast('Write your paragraph first.');
      const today = ScheduleEngine.getToday();
      await AppDB.put('castles', { id: `castle:${Date.now()}`, date: today.wat.dateKey, track: today.day.track, title, text });
      if (isNative() && window.AndroidBridge.logAutoCraftMinutes) {
        window.AndroidBridge.logAutoCraftMinutes(`Paragraph Castle: ${title}`, 10, 'Writing');
      }
      el('castleTitle').value = '';
      el('castleBody').value = '';
      renderCastles();
      if (window.TrackerUI) TrackerUI.refresh();
      AppUI.toast('Saved to your Paragraph Castle Vault!');
    });

    startAutoCraftTimer();
  }

  return { init, switchSub };
})();
