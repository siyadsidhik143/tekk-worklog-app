/**
 * attendance.js — GLOBAL attendance (not per project).
 * Check-in/out and breaks with sequence validation, manual entry/correction,
 * monthly calendar, monthly summary, history and CSV export. Each day is
 * compared with the work hours logged across all projects for that date.
 */
OWT.globalModules = OWT.globalModules || {};

OWT.globalModules.attendance = (() => {
  const U = OWT.utils;
  const ui = OWT.ui;
  const C = OWT.constants;
  const D = OWT.data;
  const icon = OWT.icon;
  const esc = U.escapeHtml;

  let month = OWT.pageState.restore('attendance', null, { month: U.todayStr().slice(0, 7) }).month;
  OWT.pageState.track('attendance', () => ({ state: { month } }));
  let timer = null;

  function openForm(rec = null, { date, onSaved } = {}) {
    const firstBreak = rec && rec.breaks && rec.breaks[0] ? rec.breaks[0] : { start: '', end: '' };
    const extra = rec && rec.breaks ? rec.breaks.slice(1) : [];
    const fields = [
      { name: 'date', label: 'Date', type: 'date', required: true },
      { name: 'status', label: 'Attendance Status', type: 'select', options: C.ATTENDANCE_STATUS, required: true },
      { name: 'checkIn', label: 'Check-In Time', type: 'time' },
      { name: 'checkOut', label: 'Check-Out Time', type: 'time' },
      { name: 'breakStart', label: 'Break Start', type: 'time' },
      { name: 'breakEnd', label: 'Break End', type: 'time' },
      ...(extra.length ? [{ type: 'html', html: `<p class="field-help">${extra.length} additional break(s) recorded (${extra.map((b) => `${b.start}–${b.end || '…'}`).join(', ')}) will be kept.</p>` }] : []),
      { name: 'notes', label: 'Notes', type: 'textarea', rows: 2, span: 2 },
      { type: 'html', html: '<p class="field-help">Times are cleared automatically for Absent, Leave and Holiday. Working hours and break duration are calculated automatically.</p>' },
    ];
    return ui.formModal({
      title: rec ? `Edit Attendance – ${U.fmtDate(rec.date)}` : 'Add Attendance Entry', fields, size: 'md',
      values: rec ? { ...rec, breakStart: firstBreak.start, breakEnd: firstBreak.end } : { date: date || U.todayStr(), status: 'Present', checkIn: '09:00', checkOut: '18:00' },
      onReady(f) {
        const el = f.el.elements;
        const sync = () => {
          const off = ['Absent', 'Leave', 'Holiday'].includes(el.status.value);
          ['checkIn', 'checkOut', 'breakStart', 'breakEnd'].forEach((n) => { el[n].disabled = off; });
        };
        el.status.addEventListener('change', sync); sync();
      },
      async onSubmit(v) {
        if (v.breakEnd && !v.breakStart) throw new OWT.validation.ValidationError({ breakStart: 'Enter the break start time.' });
        const breaks = [...(v.breakStart ? [{ start: v.breakStart, end: v.breakEnd || '' }] : []), ...extra];
        const { breakStart, breakEnd, ...rest } = v;
        if (['Absent', 'Leave', 'Holiday'].includes(rest.status)) { rest.checkIn = ''; rest.checkOut = ''; }
        await D.attendance.upsert(rec ? rec.id : null, { ...rest, breaks });
        ui.toast('Attendance saved.');
        if (onSaved) onSaved();
      },
    });
  }

  async function remove(rec) {
    const ok = await ui.confirm({ title: 'Delete attendance record?', message: `The attendance record for ${U.fmtDate(rec.date)} will be deleted.`, confirmText: 'Delete', danger: true });
    if (!ok) return false;
    await D.attendance.remove(rec.id);
    ui.toast('Attendance record deleted.');
    return true;
  }

  function todayCard(rec, loggedToday) {
    const m = D.attendance.metrics(rec);
    const off = rec && ['Leave', 'Holiday', 'Absent'].includes(rec.status);
    const canIn = !off && !(rec && rec.checkIn);
    const canBreak = m.checkedIn && !m.checkedOut && !m.onBreak;
    const canEndBreak = m.onBreak && !m.checkedOut;
    const canOut = m.checkedIn && !m.checkedOut && !m.onBreak;
    let state = 'Not checked in yet';
    if (off) state = `Marked as ${rec.status}`;
    else if (m.checkedOut) state = `Checked out at ${rec.checkOut}`;
    else if (m.onBreak) state = `On break since ${(rec.breaks.find((b) => !b.end) || {}).start}`;
    else if (m.checkedIn) state = `Working since ${rec.checkIn}`;
    return `<section class="card today-card">
      <div class="today-main">
        <p class="eyebrow">${U.fmtDate(U.todayStr(), { weekday: true })}</p>
        <h2>${esc(state)}</h2>
        <div class="today-metrics">
          <div><small>Check-in</small><strong>${rec && rec.checkIn ? rec.checkIn : '—'}</strong></div>
          <div><small>Check-out</small><strong>${rec && rec.checkOut ? rec.checkOut : '—'}</strong></div>
          <div><small>Breaks</small><strong>${U.minToHM(m.breakMin)}</strong></div>
          <div><small>Working time</small><strong data-live-work>${U.minToHM(m.workMin)}</strong></div>
          <div><small>Logged on projects</small><strong>${U.minToHM(loggedToday)}</strong></div>
        </div>
      </div>
      <div class="today-actions">
        <button class="btn btn-primary" data-action="check-in" ${canIn ? '' : 'disabled'}>${icon('logIn', 16)} Check In</button>
        <button class="btn btn-secondary" data-action="start-break" ${canBreak ? '' : 'disabled'}>${icon('coffee', 16)} Start Break</button>
        <button class="btn btn-secondary" data-action="end-break" ${canEndBreak ? '' : 'disabled'}>${icon('play', 16)} End Break</button>
        <button class="btn btn-danger" data-action="check-out" ${canOut ? '' : 'disabled'}>${icon('logOut', 16)} Check Out</button>
      </div>
    </section>`;
  }

  function calendar(byDate, logMinByDate) {
    const first = U.parseDate(`${month}-01`);
    const startPad = (first.getDay() + 6) % 7;
    const days = U.eachDay(`${month}-01`, U.endOfMonth(`${month}-01`));
    const today = U.todayStr();
    const cells = [];
    for (let i = 0; i < startPad; i++) cells.push('<div class="cal-cell empty"></div>');
    days.forEach((d) => {
      const r = byDate[d];
      const m = r ? D.attendance.metrics(r) : null;
      const weekend = U.isWeekend(d);
      cells.push(`<button class="cal-cell ${r ? `st-${ui.toneOf(r.status)}` : ''} ${weekend ? 'weekend' : ''} ${d === today ? 'today' : ''}" data-action="day" data-date="${d}" title="${U.fmtDate(d)}${r ? ' – ' + r.status : ''}">
        <span class="cal-day">${U.parseDate(d).getDate()}</span>
        ${r ? `<span class="cal-status">${esc(r.status)}</span>${m.workMin ? `<span class="cal-hours">${U.minToHM(m.workMin)}</span>` : ''}` : ''}
        ${logMinByDate[d] ? `<span class="cal-logged" title="Logged on projects">${icon('worklog', 10)} ${U.minToHM(logMinByDate[d])}</span>` : ''}
      </button>`);
    });
    return `<div class="calendar">
      ${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((w) => `<div class="cal-head">${w}</div>`).join('')}
      ${cells.join('')}
    </div>
    <div class="cal-legend">${C.ATTENDANCE_STATUS.map((s) => `<span><i class="dot tone-bg-${ui.toneOf(s)}"></i>${s}</span>`).join('')}</div>`;
  }

  function summarize(records, logMinByDate) {
    const count = (s) => records.filter((r) => r.status === s).length;
    const work = U.sum(records, (r) => D.attendance.metrics(r).workMin);
    const brk = U.sum(records, (r) => D.attendance.metrics(r).breakMin);
    const worked = records.filter((r) => ['Present', 'Half Day'].includes(r.status));
    const logged = U.sum(Object.values(logMinByDate));
    return { present: count('Present'), half: count('Half Day'), leave: count('Leave'), absent: count('Absent'), holiday: count('Holiday'), work, brk, avg: worked.length ? work / worked.length : 0, logged, days: worked.length };
  }

  async function render(view) {
    view.innerHTML = ui.loading();
    const [records, logs, projects] = await Promise.all([D.attendance.list(), D.workLogs.listAll(), D.projects.list()]);
    const byDate = Object.fromEntries(records.map((r) => [r.date, r]));
    const logMinByDate = {};
    logs.forEach((l) => { logMinByDate[l.date] = (logMinByDate[l.date] || 0) + (l.timeSpentMinutes || 0); });
    const from = `${month}-01`;
    const to = U.endOfMonth(from);
    const monthRecords = records.filter((r) => U.inRange(r.date, from, to));
    const monthLogs = Object.fromEntries(Object.entries(logMinByDate).filter(([d]) => U.inRange(d, from, to)));
    const s = summarize(monthRecords, monthLogs);
    const todayRec = byDate[U.todayStr()];
    const projName = Object.fromEntries(projects.map((p) => [p.id, p.name]));

    view.innerHTML = `
      ${OWT.layout.pageHeader('Attendance', 'Global attendance — shared across all projects. Compare attendance hours with hours logged on projects.', `
        <button class="btn btn-secondary" data-action="export">${icon('download', 16)}<span>Export CSV</span></button>
        <button class="btn btn-primary" data-action="add">${icon('plus', 16)}<span>Manual Entry</span></button>`)}
      <div data-today>${todayCard(todayRec, logMinByDate[U.todayStr()] || 0)}</div>

      <div class="period-bar">
        <div class="period-nav">
          <button class="icon-btn" data-action="month" data-dir="-1" aria-label="Previous month">${icon('chevronLeft')}</button>
          <strong>${U.fmtMonth(month)}</strong>
          <button class="icon-btn" data-action="month" data-dir="1" aria-label="Next month">${icon('chevronRight')}</button>
          <button class="btn btn-ghost btn-sm" data-action="month" data-dir="0">This month</button>
        </div>
      </div>

      <div class="stat-grid compact">
        <div class="stat-card tone-success"><div><strong>${s.present}</strong><span>Present days</span></div></div>
        <div class="stat-card tone-warning"><div><strong>${s.half}</strong><span>Half days</span></div></div>
        <div class="stat-card tone-purple"><div><strong>${s.leave}</strong><span>Leave</span></div></div>
        <div class="stat-card tone-danger"><div><strong>${s.absent}</strong><span>Absent</span></div></div>
        <div class="stat-card tone-teal"><div><strong>${s.holiday}</strong><span>Holidays</span></div></div>
        <div class="stat-card tone-primary"><div><strong>${U.minToHM(s.work)}</strong><span>Working hours</span></div></div>
        <div class="stat-card"><div><strong>${U.minToHM(s.avg)}</strong><span>Avg per working day</span></div></div>
        <div class="stat-card"><div><strong>${U.minToHM(s.logged)}</strong><span>Logged on projects</span></div></div>
      </div>

      <div class="grid-2 wide-left">
        <section class="card"><div class="card-head"><h2>Monthly calendar</h2><span class="muted small">Click a day to add or correct</span></div>${calendar(byDate, logMinByDate)}</section>
        <section class="card"><div class="card-head"><h2>Attendance vs logged work</h2></div>
          ${(() => { const data = U.eachDay(from, to).filter((d) => byDate[d] || monthLogs[d]).map((d) => ({ label: String(U.parseDate(d).getDate()), value: monthLogs[d] || 0, display: U.minToHM(monthLogs[d] || 0), compare: byDate[d] ? D.attendance.metrics(byDate[d]).workMin : 0, compareDisplay: byDate[d] ? U.minToHM(D.attendance.metrics(byDate[d]).workMin) : '0m' })); data.seriesLabel = 'Logged on projects'; return OWT.charts.columns(data, { compare: 'Attendance hours', empty: 'No attendance this month.' }); })()}
          <p class="muted small">Utilisation: <strong>${s.work ? Math.round((s.logged / s.work) * 100) : 0}%</strong> of attendance hours are logged against projects. Breaks this month: ${U.minToHM(s.brk)}.</p>
        </section>
      </div>

      <section class="card">
        <div class="card-head"><h2>Attendance history – ${U.fmtMonth(month)}</h2></div>
        ${ui.table({
          rows: monthRecords, empty: 'No attendance records for this month.',
          columns: [
            { label: 'Date', className: 'nowrap', render: (r) => U.fmtDate(r.date, { weekday: true }) },
            { label: 'Status', render: (r) => ui.badge(r.status) },
            { label: 'Check-in', render: (r) => r.checkIn || '—' },
            { label: 'Check-out', render: (r) => r.checkOut || (r.checkIn && r.date === U.todayStr() ? '<span class="muted">working…</span>' : '—') },
            { label: 'Breaks', render: (r) => ((r.breaks || []).length ? (r.breaks || []).map((b) => `${b.start}–${b.end || '…'}`).join(', ') : '—') },
            { label: 'Break total', className: 'num', render: (r) => U.minToHM(D.attendance.metrics(r).breakMin) },
            { label: 'Working hrs', className: 'num', render: (r) => `<strong>${U.minToHM(D.attendance.metrics(r).workMin)}</strong>` },
            { label: 'Logged (projects)', className: 'num', render: (r) => {
              const dayLogs = logs.filter((l) => l.date === r.date);
              const by = U.groupBy(dayLogs, (l) => l.projectId);
              const tip = Object.entries(by).map(([pid, ls]) => `${projName[pid] || 'Unknown'}: ${U.minToHM(D.metrics.logMinutes(ls))}`).join('\n');
              return `<span title="${esc(tip)}">${U.minToHM(logMinByDate[r.date] || 0)}</span>`;
            } },
            { label: 'Notes', render: (r) => esc(r.notes || '') },
            { label: '', className: 'actions', render: (r) => ui.rowActions(r.id, [{ action: 'edit', icon: 'edit', label: 'Edit' }, { action: 'delete', icon: 'trash', label: 'Delete', danger: true }]) },
          ],
        })}
      </section>`;

    const rerender = () => render(view);
    const run = (fn, msg) => async () => { try { await fn(); ui.toast(msg); rerender(); } catch (e) { ui.error(e); } };
    ui.delegate(view, {
      'check-in': run(D.attendance.checkIn, 'Checked in. Have a productive day!'),
      'start-break': run(D.attendance.startBreak, 'Break started.'),
      'end-break': run(D.attendance.endBreak, 'Break ended. Welcome back!'),
      'check-out': async () => {
        const ok = await ui.confirm({ title: 'Check out for today?', message: 'Your working hours for today will be finalised. You can still correct the record later.', confirmText: 'Check Out' });
        if (ok) await run(D.attendance.checkOut, 'Checked out. See you tomorrow!')();
      },
      add: () => openForm(null, { onSaved: rerender }),
      edit: (el) => openForm(records.find((r) => r.id === el.dataset.id), { onSaved: rerender }),
      delete: async (el) => { if (await remove(records.find((r) => r.id === el.dataset.id))) rerender(); },
      day: (el) => { const r = byDate[el.dataset.date]; openForm(r || null, { date: el.dataset.date, onSaved: rerender }); },
      month: (el) => {
        const dir = Number(el.dataset.dir);
        if (!dir) month = U.todayStr().slice(0, 7);
        else { const d = U.parseDate(`${month}-01`); d.setMonth(d.getMonth() + dir); month = U.toDateStr(d).slice(0, 7); }
        rerender();
      },
      export: () => exportCsv(records, logMinByDate),
    });

    // Live working-time counter while checked in.
    clearInterval(timer);
    if (todayRec && todayRec.checkIn && !todayRec.checkOut) {
      timer = setInterval(() => {
        const el = view.querySelector('[data-live-work]');
        if (!el) { clearInterval(timer); return; }
        el.textContent = U.minToHM(D.attendance.metrics(todayRec).workMin);
      }, 30000);
    }
    OWT.router.onLeave(() => clearInterval(timer));
  }

  function exportCsv(records, logMinByDate) {
    const rows = U.sortBy(records, (r) => r.date);
    const csv = U.toCSV(rows, [
      { label: 'Date', get: (r) => r.date }, { label: 'Status', get: (r) => r.status },
      { label: 'Check-In', get: (r) => r.checkIn }, { label: 'Check-Out', get: (r) => r.checkOut },
      { label: 'Breaks', get: (r) => (r.breaks || []).map((b) => `${b.start}-${b.end}`).join(' | ') },
      { label: 'Break Hours', get: (r) => U.minToHours(D.attendance.metrics(r).breakMin) },
      { label: 'Working Hours', get: (r) => U.minToHours(D.attendance.metrics(r).workMin) },
      { label: 'Logged Project Hours', get: (r) => U.minToHours(logMinByDate[r.date] || 0) },
      { label: 'Notes', get: (r) => r.notes },
    ]);
    U.downloadFile(`attendance-${U.todayStr()}.csv`, csv, 'text/csv');
    ui.toast(`Exported ${rows.length} attendance record(s).`);
  }

  return { render, exportCsv };
})();
