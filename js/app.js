/* Main App Coordinator: Navigation, Guided Now Dashboard, Theme, Install Prompt & Service Worker */
const AppUI = (() => {
  let deferredPrompt = null;
  let lastNotifiedBlock = '';

  function el(id) { return document.getElementById(id); }

  function toast(msg) {
    const t = el('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(t._timer);
    t._timer = setTimeout(() => t.classList.remove('show'), 2800);
  }

  function switchTab(tab) {
    document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${tab}`));
    document.querySelectorAll('.nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  async function renderNow() {
    const today = ScheduleEngine.getToday();
    if (!today) return;
    el('topClock').textContent = `${today.day.label} | ${today.wat.clockLabel}`;
    el('todayDayLabel').textContent = today.day.sleepTarget;

    const focus = today.focus;
    el('nowBadge').textContent = today.isNow ? 'RIGHT NOW (WAT)' : 'NEXT UP (WAT)';
    el('nowCountdown').textContent = today.countdown;
    el('nowTitle').textContent = focus.title;
    el('nowSubtitle').textContent = `${focus.rangeLabel} | ${today.day.trackLabel}`;

    const stepsEl = el('nowSteps');
    stepsEl.innerHTML = focus.steps.map((s, i) => `<li class="step-item"><span class="step-num">${i + 1}</span><span>${s}</span></li>`).join('');

    const actBtn = el('nowActionBtn');
    actBtn.textContent = focus.actionLabel;
    actBtn.onclick = () => {
      if (focus.type === 'gym') markBlockDone(focus);
      else switchTab(focus.actionTab || 'pray');
    };

    const log = await AppDB.getLog(today.wat.dateKey);
    const doneSet = new Set(log.doneBlocks || []);

    el('nowDoneBtn').textContent = doneSet.has(focus.id) ? 'Completed' : 'Mark Complete';
    el('nowDoneBtn').onclick = () => markBlockDone(focus);

    // Pinned 1-line daily confession
    const pinned = await AppDB.getKV('pinnedConf', '');
    if (pinned) el('dailyAnchorLine').textContent = `"${pinned}"`;

    // Timeline
    const tl = el('todayTimeline');
    tl.innerHTML = '';
    today.blocks.forEach((b) => {
      const isNow = today.active && today.active.id === b.id;
      const isDone = doneSet.has(b.id);
      const item = document.createElement('div');
      item.className = 'timeline-item' + (isNow ? ' is-now' : '') + (isDone ? ' is-done' : '');
      item.innerHTML = `
        <div class="timeline-time">${ScheduleEngine.formatTime(b.start)}</div>
        <div class="timeline-info">
          <div class="timeline-title">${b.title}</div>
          <div class="timeline-sub">${b.rangeLabel}</div>
        </div>
        <button class="pill ${isDone ? 'pill-emerald' : ''}">${isDone ? 'Done' : 'Open'}</button>
      `;
      item.addEventListener('click', () => switchTab(b.actionTab || 'now'));
      tl.appendChild(item);
    });

    // Notify once when entering a new block (if permission granted)
    if (today.active && lastNotifiedBlock !== today.active.id && 'Notification' in window && Notification.permission === 'granted') {
      lastNotifiedBlock = today.active.id;
      new Notification(today.active.title, {
        body: today.active.steps[0] || 'Open Joshua 1:8 Command to begin.',
        icon: './icons/icon-192.png'
      });
    }
  }

  async function markBlockDone(block) {
    const wat = ScheduleEngine.getWATNow();
    const log = await AppDB.getLog(wat.dateKey);
    const set = new Set(log.doneBlocks || []);
    set.add(block.id);
    log.doneBlocks = Array.from(set);
    if (block.type === 'gym') log.gymDone = true;
    if (block.type === 'craft') log.craftDone = true;
    if (block.type === 'word') log.wordMins = Math.max(log.wordMins || 0, 30);
    if (block.type === 'pray') log.tonguesMins = Math.max(log.tonguesMins || 0, 60);
    await AppDB.saveLog(log);
    toast(`Completed: ${block.title}`);
    await renderNow();
    if (window.TrackerUI) TrackerUI.refresh();
  }

  async function initTheme() {
    const saved = await AppDB.getKV('theme', 'dark');
    document.documentElement.setAttribute('data-theme', saved);
    el('btnTheme').textContent = saved === 'light' ? '🌙' : '☀️';
    el('btnTheme').addEventListener('click', async () => {
      const cur = document.documentElement.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
      document.documentElement.setAttribute('data-theme', cur);
      el('btnTheme').textContent = cur === 'light' ? '🌙' : '☀️';
      await AppDB.setKV('theme', cur);
    });
  }

  function initPWA() {
    if (window.AndroidBridge && window.AndroidBridge.isNative()) {
      el('btnInstall').hidden = true;
      return;
    }
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredPrompt = e;
      el('btnInstall').hidden = false;
    });
    el('btnInstall').addEventListener('click', async () => {
      if (!deferredPrompt) return;
      deferredPrompt.prompt();
      await deferredPrompt.userChoice;
      deferredPrompt = null;
      el('btnInstall').hidden = true;
    });
  }

  window.handleAndroidBack = () => {
    const openDlg = Array.from(document.querySelectorAll('dialog')).find((d) => d.open);
    if (openDlg) {
      openDlg.close();
      return true;
    }
    const activeView = document.querySelector('.view.active');
    if (activeView && activeView.id !== 'view-now') {
      switchTab('now');
      return true;
    }
    return false;
  };

  window.openRealityReview = () => {
    if (window.TrackerUI && TrackerUI.openRealityReview) {
      TrackerUI.openRealityReview();
    }
  };

  async function init() {
    document.querySelectorAll('.nav-btn').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)));
    el('btnOpenTodayConf').addEventListener('click', () => BibleUI.openTodayConfModal());

    await initTheme();
    initPWA();
    await ScheduleEngine.init();
    await PrayerEngine.init();
    await BibleUI.init();
    await MessagesUI.init();
    await BooksUI.init();
    await TrackerUI.init();
    await renderNow();
    setInterval(renderNow, 30000);
  }

  document.addEventListener('DOMContentLoaded', init);
  return { switchTab, toast, renderNow };
})();
