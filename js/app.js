/* Main App Coordinator v2.0: Decluttered One-Stop Sanctuary */
const AppUI = (() => {
  let deferredPrompt = null;

  function el(id) { return document.getElementById(id); }

  function toast(msg) {
    const t = el('toast');
    if (!t) return;
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(t._timer);
    t._timer = setTimeout(() => t.classList.remove('show'), 2800);
  }

  function switchTab(tab) {
    document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${tab}`));
    document.querySelectorAll('.nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
    if (tab === 'ledger' && window.TrackerUI) TrackerUI.refresh();
    if (tab === 'now' && window.TrackerUI) TrackerUI.refresh();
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
      if (focus.actionTab === 'messages') {
        switchTab('word');
        if (window.BibleUI) BibleUI.switchSub('messages');
      } else {
        switchTab(focus.actionTab || 'pray');
      }
    };

    const pinned = await AppDB.getKV('pinnedConf', '');
    if (pinned) el('dailyAnchorLine').textContent = `"${pinned}"`;

    const tl = el('todayTimeline');
    tl.innerHTML = '';
    today.blocks.forEach((b) => {
      const isNow = today.active && today.active.id === b.id;
      const item = document.createElement('div');
      item.className = 'timeline-item' + (isNow ? ' is-now' : '');
      item.innerHTML = `
        <div class="timeline-time">${ScheduleEngine.formatTime(b.start)}</div>
        <div class="timeline-info">
          <div class="timeline-title">${b.title}</div>
          <div class="timeline-sub">${b.rangeLabel}</div>
        </div>
        <span class="pill">Open</span>
      `;
      item.addEventListener('click', () => {
        if (b.actionTab === 'messages') {
          switchTab('word');
          if (window.BibleUI) BibleUI.switchSub('messages');
        } else {
          switchTab(b.actionTab || 'now');
        }
      });
      tl.appendChild(item);
    });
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
    switchTab('ledger');
  };

  window.onAppResume = () => {
    const changed = window.MessagesUI && MessagesUI.focusTodayMessage ? MessagesUI.focusTodayMessage(false) : false;
    if (changed) {
      switchTab('word');
      if (window.BibleUI) BibleUI.switchSub('messages');
      toast("Loaded today's NRCC message.");
    }
    renderNow();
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
    // Always open straight to today's NRCC message
    switchTab('word');
    if (window.BibleUI) BibleUI.switchSub('messages');
    if (window.MessagesUI && MessagesUI.focusTodayMessage) MessagesUI.focusTodayMessage(true);
    await renderNow();
    setInterval(renderNow, 30000);
  }

  document.addEventListener('DOMContentLoaded', init);
  return { switchTab, toast, renderNow };
})();
