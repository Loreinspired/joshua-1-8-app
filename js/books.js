/* 2027 3-Track Books Hub, Public-Domain Built-In Reader + TTS, BYO Library & Paragraph Castles Studio */
const BooksUI = (() => {
  let booksData = [];
  let pdBooks = null;
  let activeTrack = 'ALL';
  let bookProgress = {};
  let readerBook = null;
  let readerChapIdx = 0;
  let readerTTS = false;
  let libSpeedIdx = 0;
  const speeds = [1.0, 1.25, 1.5, 0.75];
  let libSleepTimer = null;
  let currentLibUrl = null;

  function el(id) { return document.getElementById(id); }

  async function ensurePDBooks() {
    if (pdBooks) return pdBooks;
    const resp = await fetch('./data/pd_books.json');
    pdBooks = await resp.json();
    return pdBooks;
  }

  function renderHub() {
    const list = el('booksList');
    list.innerHTML = '';
    const filtered = activeTrack === 'ALL' ? booksData : booksData.filter((b) => b.track === activeTrack);
    filtered.forEach((b) => {
      const pct = bookProgress[b.id] || 0;
      const linksHtml = (b.links || []).map((l) => `<a class="store-link" href="${l.url}" target="_blank" rel="noopener">${l.label}</a>`).join('');
      const div = document.createElement('div');
      div.className = 'book-card';
      div.innerHTML = `
        <div class="card-header" style="margin-bottom:4px;">
          <span class="pill ${b.pd ? 'pill-emerald' : 'pill-gold'}">Track ${b.track} | ${b.pd ? 'Read & Listen Free' : b.quarter}</span>
          <span class="dim">${pct}%</span>
        </div>
        <div class="book-title">${b.title}</div>
        <div class="book-author">${b.author}</div>
        <div class="book-why">${b.why}</div>
        <div class="bar-bg"><div class="bar-fill" style="width:${pct}%"></div></div>
        <div class="store-links">
          ${b.pd ? `<button class="btn btn-sm btn-primary" data-open-pd="${b.id}">Read &amp; Listen</button>` : ''}
          ${linksHtml}
          <button class="store-link" data-bump="${b.id}">+10% Progress</button>
        </div>
      `;
      div.querySelector('[data-open-pd]')?.addEventListener('click', () => openPDReader(b.id));
      div.querySelector('[data-bump]')?.addEventListener('click', async () => {
        bookProgress[b.id] = Math.min(100, (bookProgress[b.id] || 0) + 10);
        await AppDB.setKV('bookProgress', bookProgress);
        renderHub();
      });
      list.appendChild(div);
    });
  }

  async function openPDReader(bookId) {
    const db = await ensurePDBooks();
    const book = db[bookId];
    if (!book) return AppUI.toast('Public-domain book not found.');
    readerBook = book;
    readerChapIdx = 0;
    showReader();
  }

  function showReader() {
    el('readerEyebrow').textContent = `TRACK ${readerBook.track || 'LIB'} | ${readerBook.author || 'MY LIBRARY'}`;
    el('readerTitle').textContent = readerBook.title;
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

  const isNative = () => !!(window.AndroidBridge && window.AndroidBridge.isNative());

  function nativeSpeak(text, rate = 0.94) {
    if (isNative()) {
      window.AndroidBridge.speakText(text, rate);
    } else if ('speechSynthesis' in window) {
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
    if (!isNative() && !('speechSynthesis' in window)) return AppUI.toast('Read-Aloud not supported here.');
    if (readerTTS) {
      stopReaderTTS();
      return;
    }
    const ch = readerBook.chapters[readerChapIdx];
    const full = `${ch.title}. ${ch.paragraphs.join(' ')}`;
    if (isNative()) {
      readerTTS = true;
      el('btnReaderListen').textContent = 'Stop';
      const rate = window.BibleUI ? BibleUI.getRate() : 1.0;
      window.AndroidBridge.speakText(full, rate);
      return;
    }
    const u = new SpeechSynthesisUtterance(full);
    u.rate = window.BibleUI ? BibleUI.getRate() : 1.0;
    u.onend = stopReaderTTS;
    u.onerror = stopReaderTTS;
    window.speechSynthesis.cancel();
    readerTTS = true;
    el('btnReaderListen').textContent = 'Stop';
    window.speechSynthesis.speak(u);
  }

  async function renderLibrary() {
    const all = (await AppDB.allFrom('media_blobs')).filter((m) => m.kind === 'library');
    const box = el('libItems');
    box.innerHTML = '';
    if (!all.length) {
      box.innerHTML = '<div class="card"><p class="muted">No personal books or audiobooks imported yet. Tap above to add your own MP3, M4B, TXT, MD, or PDF.</p></div>';
      return;
    }
    all.forEach((item) => {
      const div = document.createElement('div');
      div.className = 'timeline-item';
      div.innerHTML = `
        <div class="timeline-info">
          <div class="timeline-title">${item.name}</div>
          <div class="timeline-sub">${item.mime}</div>
        </div>
        <div class="btn-row" style="flex:0 0 auto;">
          <button class="btn btn-sm btn-primary" data-play="${item.id}">Open</button>
          <button class="btn btn-sm btn-danger" data-del="${item.id}">✕</button>
        </div>
      `;
      div.querySelector('[data-play]').addEventListener('click', () => openLibItem(item));
      div.querySelector('[data-del]').addEventListener('click', async () => {
        await AppDB.del('media_blobs', item.id);
        renderLibrary();
      });
      box.appendChild(div);
    });
  }

  async function openLibItem(item) {
    if (item.mime.startsWith('audio/') || item.name.toLowerCase().endsWith('.m4b')) {
      if (currentLibUrl) URL.revokeObjectURL(currentLibUrl);
      currentLibUrl = URL.createObjectURL(item.blob);
      el('libAudioTitle').textContent = item.name;
      el('libAudioPlayer').src = currentLibUrl;
      el('libAudioCard').classList.remove('hidden');
      el('libAudioPlayer').play().catch(() => {});
    } else if (item.name.toLowerCase().endsWith('.pdf')) {
      const url = URL.createObjectURL(item.blob);
      window.open(url, '_blank');
    } else {
      const text = await item.blob.text();
      const paras = text.split(/\r?\n\s*\r?\n/).map((p) => p.trim()).filter(Boolean);
      const chunks = [];
      for (let i = 0; i < paras.length; i += 25) {
        chunks.push({ title: `Section ${chunks.length + 1}`, paragraphs: paras.slice(i, i + 25) });
      }
      readerBook = { title: item.name, author: 'My Library', track: 'LIB', chapters: chunks.length ? chunks : [{ title: 'Full Text', paragraphs: [text] }] };
      readerChapIdx = 0;
      showReader();
    }
  }

  async function renderCastles() {
    const today = ScheduleEngine.getToday();
    if (today) {
      el('castlePromptEyebrow').textContent = `${today.day.label.toUpperCase()} | ${today.day.trackLabel.toUpperCase()}`;
      el('castlePromptText').textContent = today.day.writingPrompt;
    }
    const items = (await AppDB.allFrom('castles')).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    const vault = el('castleVault');
    if (!items.length) {
      vault.innerHTML = '<p class="muted">No saved paragraphs yet. Write Day 1 above.</p>';
      return;
    }
    vault.innerHTML = '';
    items.forEach((c) => {
      const div = document.createElement('div');
      div.className = 'book-card';
      div.innerHTML = `
        <div class="card-header" style="margin-bottom:4px;">
          <span class="pill pill-gold">${c.date} | Track ${c.track}</span>
          <span class="dim">${c.score}/5 checks</span>
        </div>
        <div class="book-title">${c.title}</div>
        <p class="serif mt-1" style="font-size:15.5px;line-height:1.65;">${c.text.replace(/\n/g, '<br>')}</p>
        <div class="store-links">
          <button class="store-link" data-copy>Copy</button>
          <button class="store-link" data-listen>Hear Aloud</button>
        </div>
      `;
      div.querySelector('[data-copy]').addEventListener('click', () => {
        navigator.clipboard?.writeText(c.text);
        AppUI.toast('Copied paragraph to clipboard.');
      });
      div.querySelector('[data-listen]').addEventListener('click', () => {
        nativeSpeak(c.text, 0.9);
      });
      vault.appendChild(div);
    });
  }

  function switchSub(sub) {
    document.querySelectorAll('#craftSubTabs .seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.sub === sub));
    el('craftHubPane').classList.toggle('hidden', sub !== 'hub');
    el('craftLibPane').classList.toggle('hidden', sub !== 'library');
    el('craftCastlesPane').classList.toggle('hidden', sub !== 'castles');
    if (sub === 'library') renderLibrary();
    if (sub === 'castles') renderCastles();
  }

  async function init() {
    bookProgress = await AppDB.getKV('bookProgress', {});
    const resp = await fetch('./data/books.json');
    const json = await resp.json();
    booksData = json.books || [];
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
    el('btnReaderPrev').addEventListener('click', () => { if (readerChapIdx > 0) { readerChapIdx--; el('readerChapterSelect').value = readerChapIdx; renderReaderChapter(); } });
    el('btnReaderNext').addEventListener('click', () => { if (readerBook && readerChapIdx < readerBook.chapters.length - 1) { readerChapIdx++; el('readerChapterSelect').value = readerChapIdx; renderReaderChapter(); } });
    el('btnReaderListen').addEventListener('click', toggleReaderTTS);

    el('libFileInput').addEventListener('change', async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      await AppDB.saveMedia({
        id: `lib:${Date.now()}`,
        kind: 'library',
        name: f.name,
        mime: f.type || 'application/octet-stream',
        blob: f,
        addedAt: new Date().toISOString()
      });
      AppUI.toast(`Added ${f.name} to My Library!`);
      renderLibrary();
    });
    el('btnLibSpeed').addEventListener('click', () => {
      libSpeedIdx = (libSpeedIdx + 1) % speeds.length;
      el('libAudioPlayer').playbackRate = speeds[libSpeedIdx];
      el('btnLibSpeed').textContent = `${speeds[libSpeedIdx]}x`;
    });
    el('btnLibSleep').addEventListener('click', () => {
      clearTimeout(libSleepTimer);
      libSleepTimer = setTimeout(() => { el('libAudioPlayer').pause(); AppUI.toast('Sleep timer paused audiobook.'); }, 15 * 60 * 1000);
      AppUI.toast('Audiobook sleep timer set for 15 minutes.');
    });

    el('btnHearParagraph').addEventListener('click', () => {
      const txt = el('castleBody').value.trim();
      if (!txt) return AppUI.toast('Write a paragraph first.');
      if (!isNative() && !('speechSynthesis' in window)) return AppUI.toast('Read-Aloud unavailable.');
      nativeSpeak(txt, 0.9);
    });

    el('btnSaveCastle').addEventListener('click', async () => {
      const title = el('castleTitle').value.trim() || 'Untitled Paragraph';
      const text = el('castleBody').value.trim();
      if (!text) return AppUI.toast('Write your paragraph first.');
      const checks = Array.from(document.querySelectorAll('.castle-chk'));
      const score = checks.filter((c) => c.checked).length;
      const today = ScheduleEngine.getToday();
      await AppDB.put('castles', {
        id: `castle:${Date.now()}`,
        date: today.wat.dateKey,
        track: today.day.track,
        title,
        text,
        score
      });
      const log = await AppDB.getLog(today.wat.dateKey);
      log.craftDone = true;
      await AppDB.saveLog(log);
      el('castleTitle').value = '';
      el('castleBody').value = '';
      checks.forEach((c) => { c.checked = false; });
      if (window.TrackerUI) TrackerUI.refresh();
      renderCastles();
      AppUI.toast('Saved to your private Paragraph Castle Vault!');
    });
  }

  return { init, switchSub };
})();
