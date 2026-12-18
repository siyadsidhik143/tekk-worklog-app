/**
 * work-logs.js — Daily Work Log module.
 * One sortable table (Date, Ticket ID, Title, Module / Feature, Category, Description,
 * Comments, Start, End, Time Spent, Status, Actions) with only two filters: Search and
 * Date (presets or a custom range). Long Description/Comments are clamped with
 * "Show more". Ticket drill-down, duplicate and CSV export are kept.
 * Weekly/monthly summaries live in Reports & Analytics.
 */
OWT.modules = OWT.modules || {};

OWT.modules.worklogs = (() => {
  const U = OWT.utils;
  const ui = OWT.ui;
  const C = OWT.constants;
  const D = OWT.data;
  const icon = OWT.icon;
  const esc = U.escapeHtml;

  const DATE_PRESETS = [['', 'All dates'], ['today', 'Today'], ['yesterday', 'Yesterday'], ['thisWeek', 'This week'], ['lastWeek', 'Last week'],
    ['thisMonth', 'This month'], ['lastMonth', 'Last month'], ['custom', 'Custom range…']];
  const fresh = () => ({ q: '', date: '', from: '', to: '', sort: { key: 'date', dir: 'desc' } });
  let state = fresh();
  let stateProject = null;
  // Keep filters/search/view across a browser refresh (sessionStorage, this tab only).
  OWT.pageState.track('worklogs', () => (stateProject ? { projectId: stateProject, state } : null));

  /* ---------------- Form ---------------- */
  async function openForm(project, log = null, { onSaved, preset = {} } = {}) {
    const [tasks, logs] = await Promise.all([D.tasks.listByProject(project.id), D.workLogs.listByProject(project.id)]);
    const modules = [...new Set([...tasks.map((t) => t.module), ...logs.map((l) => l.module)].filter(Boolean))].sort();
    const isEdit = !!(log && log.id);
    const values = log
      ? { ...log, timeSpentHours: log.timeSpentMinutes ? U.minToHours(log.timeSpentMinutes) : '' }
      : { date: U.todayStr(), category: 'Frontend Development', status: 'In Progress', ...preset };

    const fields = [
      { type: 'html', span: 2, html: `<div class="context-line">${ui.projectLogo(project, 'sm')} <span>Project: <strong>${esc(project.name)}</strong></span></div>` },
      { name: 'date', label: 'Date', type: 'date', required: true },
      { name: 'taskId', label: 'Related Ticket', type: 'select', emptyOption: '— None —', options: U.sortBy(tasks, (t) => t.ticketId).map((t) => ({ value: t.id, label: `${t.ticketId} – ${t.title}` })) },
      { name: 'ticketId', label: 'Ticket ID', placeholder: 'e.g. WAT-I2859' },
      { name: 'module', label: 'Module / Feature', attrs: 'list="wl-modules"' },
      { type: 'html', span: 2, html: `<datalist id="wl-modules">${modules.map((m) => `<option value="${esc(m)}">`).join('')}</datalist>` },
      { name: 'title', label: 'Work Title', required: true, span: 2 },
      { name: 'category', label: 'Work Category', type: 'select', options: C.WORK_CATEGORIES, required: true },
      { name: 'status', label: 'Work Status', type: 'select', options: C.WORK_STATUS, required: true },
      { name: 'startTime', label: 'Start Time', type: 'time' },
      { name: 'endTime', label: 'End Time', type: 'time' },
      { name: 'timeSpentHours', label: 'Time Spent (hours)', type: 'number', attrs: 'min="0" max="24" step="0.25"', help: 'Calculated automatically from start/end time, or enter manually.' },
      { name: 'environment', label: 'Environment', type: 'select', emptyOption: '— Not applicable —', options: C.ENVIRONMENTS },
      { name: 'description', label: 'Work Description', type: 'textarea', rows: 3, span: 2 },
      { name: 'implementation', label: 'Technical Implementation Details', type: 'textarea', rows: 3, span: 2 },
      { name: 'branch', label: 'Related Git Branch', placeholder: 'feature/…' },
      { name: 'prUrl', label: 'Related Pull Request URL', type: 'url', placeholder: 'https://…' },
      { name: 'notes', label: 'Comments', type: 'textarea', rows: 2, span: 2, placeholder: 'Follow-ups, blockers, review remarks…' },
    ];

    return ui.formModal({
      title: isEdit ? 'Edit Work Log' : 'Add Work Log', fields, values, size: 'lg',
      onReady(f) {
        const el = f.el.elements;
        const calc = () => {
          if (el.startTime.value && el.endTime.value) el.timeSpentHours.value = U.minToHours(U.diffMinutes(el.startTime.value, el.endTime.value));
        };
        el.startTime.addEventListener('change', calc);
        el.endTime.addEventListener('change', calc);
        el.taskId.addEventListener('change', () => {
          const t = tasks.find((x) => x.id === el.taskId.value);
          if (!t) return;
          el.ticketId.value = t.ticketId;
          if (!el.module.value) el.module.value = t.module || '';
          if (!el.title.value) el.title.value = t.title;
        });
      },
      async onSubmit(v) {
        const payload = { ...v, timeSpentMinutes: v.timeSpentHours ? Math.round(Number(v.timeSpentHours) * 60) : 0 };
        delete payload.timeSpentHours;
        if (isEdit) await D.workLogs.update(log.id, payload); else await D.workLogs.create(project.id, payload);
        ui.toast(isEdit ? 'Work log updated.' : 'Work log added.');
        if (onSaved) onSaved();
      },
    });
  }

  /* ---------------- Details ---------------- */
  async function viewLog(project, id, { onChange } = {}) {
    const l = await D.workLogs.get(id);
    if (!l || l.projectId !== project.id) { ui.toast('Work log not found.', 'error'); return; }
    const task = l.taskId ? await D.tasks.get(l.taskId) : null;
    const body = ui.details([
      { label: 'Date', value: U.fmtDate(l.date, { weekday: true }) },
      { label: 'Project', value: esc(project.name) },
      { label: 'Ticket ID', value: l.ticketId ? `<span class="mono">${esc(l.ticketId)}</span>` : '' },
      { label: 'Related Ticket', value: task ? esc(`${task.ticketId} – ${task.title}`) : '' },
      { label: 'Module / Feature', value: esc(l.module) },
      { label: 'Category', value: ui.badge(l.category, 'primary') },
      { label: 'Status', value: ui.badge(l.status) },
      { label: 'Environment', value: l.environment ? ui.badge(l.environment) : '' },
      { label: 'Time', value: `${l.startTime && l.endTime ? `${l.startTime} – ${l.endTime} · ` : ''}<strong>${U.minToHM(l.timeSpentMinutes)}</strong>` },
      { label: 'Git Branch', value: l.branch ? `<span class="mono">${esc(l.branch)}</span>` : '' },
      { label: 'Pull Request', value: ui.link(l.prUrl) },
      { label: 'Work Description', value: ui.multiline(l.description), full: true },
      { label: 'Technical Implementation Details', value: ui.multiline(l.implementation), full: true },
      { label: 'Comments', value: ui.multiline(l.notes), full: true },
      { label: 'Created / Updated', value: `${U.fmtDateTime(l.createdAt)} · ${U.fmtDateTime(l.updatedAt)}`, full: true },
    ]);
    ui.modal({
      title: l.title, body, size: 'md',
      actions: [
        { label: 'Delete', variant: 'ghost-danger', icon: 'trash', onClick: async (m) => { if (await remove(l)) { m.close(); onChange && onChange(); } } },
        { label: 'Duplicate', icon: 'copy', onClick: async (m) => { await D.workLogs.duplicate(l.id); ui.toast('Work log duplicated for today.'); m.close(); onChange && onChange(); } },
        { label: 'Edit', variant: 'primary', icon: 'edit', onClick: (m) => { m.close(); openForm(project, l, { onSaved: onChange }); } },
      ],
    });
  }

  async function remove(l) {
    const ok = await ui.confirm({ title: 'Delete work log?', message: `"${l.title}" (${U.fmtDate(l.date)}) will be permanently deleted.`, confirmText: 'Delete', danger: true });
    if (!ok) return false;
    await D.workLogs.remove(l.id);
    ui.toast('Work log deleted.');
    return true;
  }

  /** All work logs for a ticket (linked by task or by matching ticket ID). */
  async function ticketLogs(project, ticketId) {
    const task = await D.tasks.findByTicket(project.id, ticketId);
    const logs = task
      ? await D.workLogs.listByTask(task)
      : (await D.workLogs.listByProject(project.id)).filter((l) => (l.ticketId || '').toLowerCase() === ticketId.toLowerCase());
    const total = D.metrics.logMinutes(logs);
    ui.modal({
      title: `Work logs for ${ticketId}`, size: 'lg',
      body: `${task ? `<p class="muted">${esc(task.title)} · ${ui.badge(task.status)}</p>` : ''}
        <p><strong>${logs.length}</strong> entries · <strong>${U.minToHM(total)}</strong> total</p>
        ${ui.table({
          rows: U.sortBy(logs, (l) => l.date, 'desc'),
          columns: [
            { label: 'Date', render: (l) => U.fmtDate(l.date) },
            { label: 'Title', render: (l) => esc(l.title) },
            { label: 'Category', render: (l) => esc(l.category) },
            { label: 'Status', render: (l) => ui.badge(l.status) },
            { label: 'Time', className: 'num', render: (l) => U.minToHM(l.timeSpentMinutes) },
          ],
          empty: 'No work logs for this ticket.',
        })}`,
    });
  }

  /* ---------------- Filtering (search + date only) ---------------- */
  function dateRange() {
    const t = U.todayStr();
    switch (state.date) {
      case 'today': return [t, t];
      case 'yesterday': { const y = U.addDays(t, -1); return [y, y]; }
      case 'thisWeek': return [U.startOfWeek(t), U.endOfWeek(t)];
      case 'lastWeek': { const s = U.addDays(U.startOfWeek(t), -7); return [s, U.addDays(s, 6)]; }
      case 'thisMonth': return [U.startOfMonth(t), U.endOfMonth(t)];
      case 'lastMonth': { const d = U.parseDate(U.startOfMonth(t)); d.setMonth(d.getMonth() - 1); const s = U.toDateStr(d); return [s, U.endOfMonth(s)]; }
      case 'custom': return [state.from || '', state.to || ''];
      default: return ['', ''];
    }
  }

  const SORT_GET = {
    date: (l) => `${l.date} ${l.startTime || '99:99'}`,
    ticketId: (l) => (l.ticketId || '').toLowerCase() || null,
    title: (l) => l.title.toLowerCase(),
    module: (l) => (l.module || '').toLowerCase() || null,
    category: (l) => l.category,
    startTime: (l) => l.startTime || null,
    endTime: (l) => l.endTime || null,
    time: (l) => l.timeSpentMinutes || 0,
    status: (l) => l.status,
  };

  function applyFilters(logs) {
    const q = state.q.trim().toLowerCase();
    const [from, to] = dateRange();
    const rows = logs.filter((l) => {
      if (from && l.date < from) return false;
      if (to && l.date > to) return false;
      if (q && ![l.title, l.ticketId, l.description, l.implementation, l.notes, l.module, l.category].join(' ').toLowerCase().includes(q)) return false;
      return true;
    });
    const key = SORT_GET[state.sort.key] ? state.sort.key : 'date';
    return U.sortBy(rows, SORT_GET[key], state.sort.dir);
  }

  /** Long text cell: 2-line clamp with "Show more" to read everything inline. */
  function longText(text) {
    if (!text) return '<span class="muted">—</span>';
    const long = text.length > 80 || text.includes('\n');
    return `<div class="wl-text ${long ? 'clamp' : ''}" title="${esc(text)}">${esc(text)}</div>${long ? '<button class="link-btn wl-more" data-action="toggle-text" aria-expanded="false">Show more</button>' : ''}`;
  }

  /* ---------------- Page ---------------- */
  async function render(view, project) {
    if (stateProject !== project.id) {
      state = OWT.pageState.restore('worklogs', project.id, fresh());
      if (!DATE_PRESETS.some(([k]) => k === state.date)) state.date = '';
      if (!state.sort || !SORT_GET[state.sort.key]) state.sort = fresh().sort;
      stateProject = project.id;
    }
    view.innerHTML = ui.loading();
    const [logs, attendance] = await Promise.all([D.workLogs.listByProject(project.id), D.attendance.list()]);
    const attendanceByDate = Object.fromEntries(attendance.map((a) => [a.date, a]));
    const today = U.todayStr();
    const todayMin = D.metrics.logMinutes(logs.filter((l) => l.date === today));
    const weekMin = D.metrics.logMinutes(logs.filter((l) => U.inRange(l.date, U.startOfWeek(today), today)));
    const monthMin = D.metrics.logMinutes(logs.filter((l) => U.inRange(l.date, U.startOfMonth(today), today)));

    view.innerHTML = `
      ${OWT.layout.pageHeader('Daily Work Log', `Today <strong>${U.minToHM(todayMin)}</strong> · This week <strong>${U.minToHM(weekMin)}</strong> · This month <strong>${U.minToHM(monthMin)}</strong>`, `
        <button class="btn btn-secondary" data-action="export">${icon('download', 16)}<span>CSV</span></button>
        <button class="btn btn-primary" data-action="add">${icon('plus', 16)}<span>Add Work Log</span></button>`)}
      <div class="filters wl-filters">
        <div class="search-box">${icon('search', 16)}<input class="input" type="search" data-search placeholder="Search title, ticket, description or comments…" value="${esc(state.q)}" aria-label="Search work logs" /></div>
        <label class="filter"><span>${icon('calendar', 15)}</span><select class="input input-sm" data-date aria-label="Date filter">${ui.options(DATE_PRESETS.map(([value, label]) => ({ value, label })), state.date)}</select></label>
        <span class="wl-custom ${state.date === 'custom' ? '' : 'hidden'}" data-custom>
          <input class="input input-sm" type="date" data-from value="${state.from}" aria-label="From date" />
          <span class="muted">to</span>
          <input class="input input-sm" type="date" data-to value="${state.to}" aria-label="To date" />
        </span>
        <button class="btn btn-ghost btn-sm ${state.q || state.date ? '' : 'hidden'}" data-action="reset" data-reset>Clear</button>
      </div>
      <p class="result-count wl-summary" data-count></p>
      <div class="wl-table" data-body></div>`;

    const body = view.querySelector('[data-body]');
    const rerender = () => render(view, project);

    function draw() {
      const rows = applyFilters(logs);
      const [from, to] = dateRange();
      const total = D.metrics.logMinutes(rows);
      let att = '';
      if (from && from === to) {
        const a = attendanceByDate[from];
        att = a ? ` · Attendance on ${U.fmtDate(from)}: <strong>${['Present', 'Half Day'].includes(a.status) ? U.minToHM(D.attendance.metrics(a).workMin) : esc(a.status)}</strong>` : ` · No attendance recorded for ${U.fmtDate(from)}`;
      }
      view.querySelector('[data-count]').innerHTML = `${rows.length} of ${logs.length} entries · <strong>${U.minToHM(total)}</strong> logged${att}`;
      view.querySelector('[data-reset]').classList.toggle('hidden', !(state.q || state.date));
      if (!logs.length) {
        body.innerHTML = ui.emptyState({ icon: 'worklog', title: 'No work logs yet', text: 'Record what you worked on, with ticket, time spent and comments.', action: `<button class="btn btn-primary" data-action="add">${icon('plus', 16)} Add Work Log</button>` });
        return;
      }
      body.innerHTML = ui.table({
        rows, sort: state.sort, empty: 'No work logs match the search or date filter.',
        columns: [
          { label: 'Date', sortKey: 'date', className: 'nowrap wl-date', render: (l) => U.fmtDate(l.date) },
          { label: 'Ticket ID', sortKey: 'ticketId', className: 'nowrap', render: (l) => (l.ticketId ? `<button class="link-btn mono" data-action="ticket" data-ticket="${esc(l.ticketId)}" title="All logs for this ticket">${esc(l.ticketId)}</button>` : '<span class="muted">—</span>') },
          { label: 'Title', sortKey: 'title', className: 'wl-title', render: (l) => `<button class="link-btn strong" data-action="view" data-id="${l.id}" title="View details">${esc(l.title)}</button>` },
          { label: 'Module / Feature', sortKey: 'module', className: 'wl-module', render: (l) => (l.module ? esc(l.module) : '<span class="muted">—</span>') },
          { label: 'Category', sortKey: 'category', className: 'wl-cat', render: (l) => esc(l.category) },
          { label: 'Description', className: 'wl-long', render: (l) => longText(l.description) },
          { label: 'Comments', className: 'wl-long', render: (l) => longText(l.notes) },
          { label: 'Start Time', sortKey: 'startTime', className: 'nowrap', render: (l) => l.startTime || '<span class="muted">—</span>' },
          { label: 'End Time', sortKey: 'endTime', className: 'nowrap', render: (l) => l.endTime || '<span class="muted">—</span>' },
          { label: 'Time Spent', sortKey: 'time', className: 'num', render: (l) => `<strong>${U.minToHM(l.timeSpentMinutes)}</strong>` },
          { label: 'Status', sortKey: 'status', className: 'nowrap', render: (l) => ui.badge(l.status) },
          // View = click the title; keeps the Actions column compact.
          { label: 'Actions', className: 'actions', render: (l) => ui.rowActions(l.id, [
            { action: 'edit', icon: 'edit', label: 'Edit' }, { action: 'duplicate', icon: 'copy', label: 'Duplicate' },
            { action: 'delete', icon: 'trash', label: 'Delete', danger: true },
          ]) },
        ],
      });
    }
    draw();

    view.querySelector('[data-search]').addEventListener('input', U.debounce((e) => { state.q = e.target.value; draw(); }, 150));
    view.querySelector('[data-date]').addEventListener('change', (e) => {
      state.date = e.target.value;
      view.querySelector('[data-custom]').classList.toggle('hidden', state.date !== 'custom');
      if (state.date === 'custom' && !state.from && !state.to) { state.from = U.startOfMonth(today); state.to = today; view.querySelector('[data-from]').value = state.from; view.querySelector('[data-to]').value = state.to; }
      draw();
    });
    ['from', 'to'].forEach((k) => view.querySelector(`[data-${k}]`).addEventListener('change', (e) => {
      state[k] = e.target.value;
      if (state.from && state.to && state.from > state.to) { ui.toast('"From" must be on or before "To".', 'warning'); return; }
      draw();
    }));

    const byId = (id) => logs.find((l) => l.id === id);
    ui.delegate(view, {
      add: () => openForm(project, null, { onSaved: rerender }),
      view: (el) => viewLog(project, el.dataset.id, { onChange: rerender }),
      edit: (el) => openForm(project, byId(el.dataset.id), { onSaved: rerender }),
      duplicate: async (el) => { await D.workLogs.duplicate(el.dataset.id); ui.toast('Work log duplicated for today.'); rerender(); },
      delete: async (el) => { if (await remove(byId(el.dataset.id))) rerender(); },
      ticket: (el) => ticketLogs(project, el.dataset.ticket),
      sort: (el) => { const k = el.dataset.key; state.sort = { key: k, dir: state.sort.key === k && state.sort.dir === 'asc' ? 'desc' : 'asc' }; draw(); },
      'toggle-text': (el) => {
        const text = el.previousElementSibling;
        const open = text.classList.toggle('expanded');
        el.textContent = open ? 'Show less' : 'Show more';
        el.setAttribute('aria-expanded', open);
      },
      reset: () => {
        state.q = ''; state.date = ''; state.from = ''; state.to = '';
        view.querySelector('[data-search]').value = '';
        view.querySelector('[data-date]').value = '';
        view.querySelector('[data-custom]').classList.add('hidden');
        draw();
      },
      export: () => exportCsv(project, applyFilters(logs)),
    });
  }

  function exportCsv(project, rows, filename) {
    const csv = U.toCSV(U.sortBy(rows, (l) => l.date), [
      { label: 'Date', get: (l) => l.date }, { label: 'Project', get: () => project.name }, { label: 'Module', get: (l) => l.module },
      { label: 'Ticket ID', get: (l) => l.ticketId }, { label: 'Title', get: (l) => l.title }, { label: 'Category', get: (l) => l.category },
      { label: 'Description', get: (l) => l.description }, { label: 'Implementation Details', get: (l) => l.implementation },
      { label: 'Start', get: (l) => l.startTime }, { label: 'End', get: (l) => l.endTime }, { label: 'Hours', get: (l) => U.minToHours(l.timeSpentMinutes) },
      { label: 'Status', get: (l) => l.status }, { label: 'Environment', get: (l) => l.environment }, { label: 'Branch', get: (l) => l.branch },
      { label: 'PR URL', get: (l) => l.prUrl }, { label: 'Comments', get: (l) => l.notes },
    ]);
    U.downloadFile(filename || `${U.slug(project.name)}-work-logs-${U.todayStr()}.csv`, csv, 'text/csv');
    ui.toast(`Exported ${rows.length} work log(s).`);
  }

  return { render, openForm, viewLog, ticketLogs, exportCsv };
})();
