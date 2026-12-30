/* WAT (Africa/Lagos) schedule resolver & daily Day 1-31 NRCC position */
const ScheduleEngine = (() => {
  let data = null;

  async function init() {
    const resp = await fetch('./data/schedule.json');
    data = await resp.json();
    return data;
  }

  function getWATNow() {
    const now = new Date();
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Africa/Lagos',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false
    }).formatToParts(now);

    const map = {};
    for (const p of parts) map[p.type] = p.value;
    const h = map.hour === '24' ? 0 : parseInt(map.hour, 10);
    const m = parseInt(map.minute, 10);
    const dayKey = map.weekday.toLowerCase().slice(0, 3);
    const dateKey = `${map.year}-${map.month}-${map.day}`;
    return {
      dateKey,
      dayKey,
      hour: h,
      minute: m,
      minsNow: h * 60 + m,
      clockLabel: `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')} WAT`
    };
  }

  function toMins(hhmm) {
    const [h, m] = hhmm.split(':').map(Number);
    return h * 60 + m;
  }

  function formatTime(hhmm) {
    const [h, m] = hhmm.split(':').map(Number);
    const ampm = h >= 12 ? 'PM' : 'AM';
    const h12 = h % 12 === 0 ? 12 : h % 12;
    return `${h12}:${String(m).padStart(2, '0')} ${ampm}`;
  }

  function getToday() {
    if (!data) return null;
    const wat = getWATNow();
    const day = data.days[wat.dayKey] || data.days.wed;
    const blocks = day.blocks.map((b) => ({
      ...b,
      startMins: toMins(b.start),
      endMins: toMins(b.end),
      rangeLabel: `${formatTime(b.start)} - ${formatTime(b.end)}`
    }));

    let active = null;
    let next = null;
    for (const b of blocks) {
      if (wat.minsNow >= b.startMins && wat.minsNow < b.endMins) {
        active = b;
        break;
      }
      if (wat.minsNow < b.startMins && !next) {
        next = b;
      }
    }

    const focus = active || next || blocks[0];
    const isNow = !!active;
    let countdown = '';
    if (active) {
      countdown = `${active.endMins - wat.minsNow} min left`;
    } else if (next) {
      const diff = next.startMins - wat.minsNow;
      countdown = diff >= 60 ? `In ${Math.floor(diff / 60)}h ${diff % 60}m` : `In ${diff} min`;
    } else {
      countdown = `Lights out ${formatTime(day.lightsOut)}`;
    }

    return { wat, day, blocks, active, next, focus, isNow, countdown };
  }

  function getTomorrow() {
    if (!data) return null;
    const now = new Date(Date.now() + 86400000);
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Africa/Lagos',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      weekday: 'short'
    }).formatToParts(now);
    const map = {};
    for (const p of parts) map[p.type] = p.value;
    const dayKey = map.weekday.toLowerCase().slice(0, 3);
    const dateKey = `${map.year}-${map.month}-${map.day}`;
    const day = data.days[dayKey] || data.days.thu;
    const blocks = day.blocks.map((b) => ({
      ...b,
      startMins: toMins(b.start),
      endMins: toMins(b.end),
      rangeLabel: `${formatTime(b.start)} - ${formatTime(b.end)}`
    }));
    const isWeekday = !['sat', 'sun'].includes(dayKey);
    const plannedMins = blocks.reduce((acc, b) => acc + Math.max(0, b.endMins - b.startMins), 0);
    return { dateKey, dayKey, day, blocks, isWeekday, plannedMins };
  }

  return { init, getWATNow, getToday, getTomorrow, formatTime };
})();
