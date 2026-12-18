/**
 * reports.js — Global Reports (all projects + attendance): OWT.globalModules['global-reports'].
 * Date-range presets, CSV and JSON export. No credential data is used.
 */
OWT.modules = OWT.modules || {};
OWT.globalModules = OWT.globalModules || {};

OWT.reports = (() => {
  const U = OWT.utils;
  const ui = OWT.ui;
  const icon = OWT.icon;

  const PRESETS = [
    ['thisWeek', 'This week'], ['lastWeek', 'Last week'], ['thisMonth', 'This month'], ['lastMonth', 'Last month'],
    ['last30', 'Last 30 days'], ['thisYear', 'This year'], ['custom', 'Custom range'],
  ];

  function presetRange(key) {
    const t = U.todayStr();
    switch (key) {
      case 'thisWeek': return [U.startOfWeek(t), U.endOfWeek(t)];
      case 'lastWeek': { const s = U.addDays(U.startOfWeek(t), -7); return [s, U.addDays(s, 6)]; }
      case 'lastMonth': { const d = U.parseDate(U.startOfMonth(t)); d.setMonth(d.getMonth() - 1); const s = U.toDateStr(d); return [s, U.endOfMonth(s)]; }
      case 'last30': return [U.addDays(t, -29), t];
      case 'thisYear': return [`${t.slice(0, 4)}-01-01`, `${t.slice(0, 4)}-12-31`];
      case 'thisMonth':
      default: return [U.startOfMonth(t), U.endOfMonth(t)];
    }
  }

  /** Renders the range toolbar; calls onChange(range) when it changes. */
  function rangeBar(state) {
    return `<div class="filters range-bar">
      <div class="seg wrap">${PRESETS.map(([k, l]) => `<button class="seg-btn ${state.preset === k ? 'active' : ''}" data-action="preset" data-preset="${k}">${l}</button>`).join('')}</div>
      <label class="filter"><span>From</span><input class="input input-sm" type="date" data-range="from" value="${state.from}" /></label>
      <label class="filter"><span>To</span><input class="input input-sm" type="date" data-range="to" value="${state.to}" /></label>
    </div>`;
  }

  function wireRange(view, state, rerender) {
    view.querySelectorAll('[data-range]').forEach((el) => el.addEventListener('change', () => {
      if (!el.value) return;
      state[el.dataset.range] = el.value;
      state.preset = 'custom';
      if (state.from > state.to) { ui.toast('"From" date must be before "To" date.', 'warning'); return; }
      rerender();
    }));
  }

  function applyPreset(state, key) {
    state.preset = key;
    if (key !== 'custom') [state.from, state.to] = presetRange(key);
  }

  const weekKey = (d) => U.startOfWeek(d);
  const monthKey = (d) => d.slice(0, 7);

  function exportButtons() {
    return `<button class="btn btn-secondary" data-action="csv">${icon('download', 16)}<span>CSV</span></button>
      <button class="btn btn-secondary" data-action="json">${icon('download', 16)}<span>JSON</span></button>`;
  }

  return { PRESETS, presetRange, rangeBar, wireRange, applyPreset, weekKey, monthKey, exportButtons };
})();

/* =================================================================== */
OWT.globalModules['global-reports'] = (() => {
  const U = OWT.utils;
  const ui = OWT.ui;
  const C = OWT.constants;
  const D = OWT.data;
  const R = OWT.reports;
  const icon = OWT.icon;
  const esc = U.escapeHtml;

  const state = OWT.pageState.restore('global-reports', null, { preset: 'thisMonth', from: '', to: '' });
  if (state.preset !== 'custom' || !state.from || !state.to) R.applyPreset(state, state.preset === 'custom' ? 'thisMonth' : state.preset);
  OWT.pageState.track('global-reports', () => ({ state }));

  async function render(view) {
    view.innerHTML = ui.loading();
    const [projects, allLogs, attendance, tasks] = await Promise.all([D.projects.list(), D.workLogs.listAll(), D.attendance.list(), D.tasks.listAll()]);
    const { from, to } = state;
    const logs = allLogs.filter((l) => U.inRange(l.date, from, to));
    const att = attendance.filter((a) => U.inRange(a.date, from, to));
    const attMin = (a) => D.attendance.metrics(a).workMin;
    const logged = D.metrics.logMinutes(logs);
    const attTotal = U.sum(att, attMin);
    const count = (s) => att.filter((a) => a.status === s).length;
    const attDays = att.filter((a) => ['Present', 'Half Day'].includes(a.status)).length;
    const projName = Object.fromEntries(projects.map((p) => [p.id, p.name]));

    const byProject = projects.map((p) => {
      const pl = logs.filter((l) => l.projectId === p.id);
      return { project: p, minutes: D.metrics.logMinutes(pl), entries: pl.length, tickets: new Set(pl.map((l) => l.ticketId).filter(Boolean)).size };
    }).filter((x) => x.entries).sort((a, b) => b.minutes - a.minutes);

    const months = [...new Set([...logs.map((l) => l.date.slice(0, 7)), ...att.map((a) => a.date.slice(0, 7))])].sort().reverse();
    const monthly = months.map((m) => {
      const ml = logs.filter((l) => l.date.startsWith(m));
      const ma = att.filter((a) => a.date.startsWith(m));
      const aMin = U.sum(ma, attMin);
      const lMin = D.metrics.logMinutes(ml);
      const mFrom = `${m}-01`; const mTo = U.endOfMonth(mFrom);
      return {
        month: m, attendanceDays: ma.filter((a) => ['Present', 'Half Day'].includes(a.status)).length, leaveDays: ma.filter((a) => a.status === 'Leave').length,
        attendanceMinutes: aMin, loggedMinutes: lMin, utilisation: aMin ? Math.round((lMin / aMin) * 100) : 0,
        tasksCompleted: tasks.filter((t) => C.TASK_CLOSED_STATUS.includes(t.status) && U.inRange(t.completionDate, mFrom, mTo)).length,
        projects: new Set(ml.map((l) => l.projectId)).size,
      };
    });

    const totals = {
      attendanceDays: attDays, workingMinutes: attTotal, workingHours: U.minToHours(attTotal), leaveDays: count('Leave'), absentDays: count('Absent'),
      halfDays: count('Half Day'), holidays: count('Holiday'), loggedMinutes: logged, loggedHours: U.minToHours(logged),
      utilisation: attTotal ? Math.round((logged / attTotal) * 100) : 0, projectsWorkedOn: byProject.length,
    };

    view.innerHTML = `
      ${OWT.layout.pageHeader('Global Reports', `Across all projects · ${U.fmtDate(from)} – ${U.fmtDate(to)}`, R.exportButtons())}
      ${R.rangeBar(state)}
      <div class="stat-grid">
        ${[['Attendance days', totals.attendanceDays, 'calendar', 'success'], ['Total working hours', U.minToHM(attTotal), 'clock', 'primary'],
          ['Leave days', totals.leaveDays, 'coffee', 'purple'], ['Absent days', totals.absentDays, 'xCircle', 'danger'],
          ['Holidays', totals.holidays, 'star', 'teal'], ['Work hours across projects', U.minToHM(logged), 'worklog', 'info'],
          ['Utilisation', `${totals.utilisation}%`, 'target', 'warning'], ['Projects worked on', totals.projectsWorkedOn, 'folder', 'primary']]
          .map(([l, v, ic, tone]) => `<div class="stat-card tone-${tone}"><span class="stat-icon">${icon(ic, 20)}</span><div><strong>${v}</strong><span>${l}</span></div></div>`).join('')}
      </div>

      <div class="grid-2">
        <section class="card"><div class="card-head"><h2>Project-wise time distribution</h2></div>
          ${OWT.charts.donut(byProject.map((x) => ({ label: x.project.name, value: x.minutes, display: U.minToHM(x.minutes) })), { centerValue: U.minToHM(logged), centerLabel: 'logged' })}
        </section>
        <section class="card"><div class="card-head"><h2>Project breakdown</h2></div>
          ${ui.table({ rows: byProject, empty: 'No work logged in this range.', columns: [
            { label: 'Project', render: (x) => `<a class="link" href="#/project/${x.project.id}/overview">${esc(x.project.name)}</a>` },
            { label: 'Entries', className: 'num', render: (x) => x.entries },
            { label: 'Tickets', className: 'num', render: (x) => x.tickets },
            { label: 'Time', className: 'num', render: (x) => `<strong>${U.minToHM(x.minutes)}</strong>` },
            { label: 'Share', className: 'num', render: (x) => `${logged ? Math.round((x.minutes / logged) * 100) : 0}%` },
          ] })}
        </section>
      </div>

      <section class="card"><div class="card-head"><h2>Monthly productivity summary</h2></div>
        ${ui.table({ rows: monthly, empty: 'No data in this range.', columns: [
          { label: 'Month', render: (m) => U.fmtMonth(m.month) },
          { label: 'Attendance days', className: 'num', render: (m) => m.attendanceDays },
          { label: 'Leave', className: 'num', render: (m) => m.leaveDays },
          { label: 'Attendance hrs', className: 'num', render: (m) => U.minToHM(m.attendanceMinutes) },
          { label: 'Logged hrs', className: 'num', render: (m) => U.minToHM(m.loggedMinutes) },
          { label: 'Utilisation', className: 'num', render: (m) => `${m.utilisation}%` },
          { label: 'Projects', className: 'num', render: (m) => m.projects },
          { label: 'Tickets completed', className: 'num', render: (m) => m.tasksCompleted },
        ] })}
      </section>

      <section class="card"><div class="card-head"><h2>Daily: attendance vs logged hours</h2></div>
        ${(() => {
          const days = U.eachDay(from, to > U.todayStr() ? U.todayStr() : to).filter((d) => att.some((a) => a.date === d) || logs.some((l) => l.date === d)).slice(-31);
          const data = days.map((d) => { const a = att.find((x) => x.date === d); const lm = D.metrics.logMinutes(logs.filter((l) => l.date === d)); return { label: String(U.parseDate(d).getDate()), value: lm, display: U.minToHM(lm), compare: a ? attMin(a) : 0, compareDisplay: a ? U.minToHM(attMin(a)) : '0m' }; });
          data.seriesLabel = 'Logged on projects';
          return OWT.charts.columns(data, { compare: 'Attendance hours', empty: 'No data in this range.' });
        })()}
      </section>`;

    const rerender = () => render(view);
    R.wireRange(view, state, rerender);
    ui.delegate(view, {
      preset: (el) => { R.applyPreset(state, el.dataset.preset); if (el.dataset.preset !== 'custom') rerender(); else view.querySelector('[data-range="from"]').focus(); },
      csv: () => {
        const csv = U.toCSV(monthly, [
          { label: 'Month', get: (m) => m.month }, { label: 'Attendance Days', get: (m) => m.attendanceDays }, { label: 'Leave Days', get: (m) => m.leaveDays },
          { label: 'Attendance Hours', get: (m) => U.minToHours(m.attendanceMinutes) }, { label: 'Logged Hours', get: (m) => U.minToHours(m.loggedMinutes) },
          { label: 'Utilisation %', get: (m) => m.utilisation }, { label: 'Projects', get: (m) => m.projects },
          { label: 'Tickets Completed', get: (m) => m.tasksCompleted },
        ]);
        U.downloadFile(`global-monthly-summary-${from}-to-${to}.csv`, csv, 'text/csv');
        const csv2 = U.toCSV(byProject, [
          { label: 'Project', get: (x) => x.project.name }, { label: 'Entries', get: (x) => x.entries }, { label: 'Tickets', get: (x) => x.tickets },
          { label: 'Hours', get: (x) => U.minToHours(x.minutes) }, { label: 'Share %', get: (x) => (logged ? Math.round((x.minutes / logged) * 100) : 0) },
        ]);
        U.downloadFile(`global-project-distribution-${from}-to-${to}.csv`, csv2, 'text/csv');
        ui.toast('Global report exported (2 CSV files).');
      },
      json: () => {
        const out = {
          report: 'global', generatedAt: U.nowIso(), range: { from, to }, totals,
          projectDistribution: byProject.map((x) => ({ project: x.project.name, projectId: x.project.id, entries: x.entries, tickets: x.tickets, minutes: x.minutes, hours: U.minToHours(x.minutes) })),
          monthly,
          attendance: att.map((a) => ({ date: a.date, status: a.status, checkIn: a.checkIn, checkOut: a.checkOut, workMinutes: attMin(a), loggedMinutes: D.metrics.logMinutes(logs.filter((l) => l.date === a.date)) })),
          projectNames: projName,
        };
        U.downloadFile(`global-report-${from}-to-${to}.json`, JSON.stringify(out, null, 2), 'application/json');
        ui.toast('Global report exported as JSON.');
      },
    });
  }

  return { render };
})();
