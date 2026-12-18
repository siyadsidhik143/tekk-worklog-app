/**
 * tasks.js — "My Tickets" module (Zoho Sprints-style ticket management).
 *
 * Two presentations of the SAME ticket records (store: `tasks`):
 *   - Card View  (default) — compact ticket cards
 *   - Table View           — structured, sortable table
 * Search, filters and sort are shared state, so switching views keeps them.
 * The chosen view is remembered in LocalStorage (`ticketsView`).
 * Ticket history (TaskHistory) and linked work logs are preserved.
 */
OWT.modules = OWT.modules || {};

OWT.modules.tasks = (() => {
  const U = OWT.utils;
  const ui = OWT.ui;
  const C = OWT.constants;
  const D = OWT.data;
  const S = OWT.storage;
  const icon = OWT.icon;
  const esc = U.escapeHtml;

  const fresh = () => ({ q: '', status: '', priority: '', type: '', module: '', sort: { key: 'createdAt', dir: 'desc' } });
  let state = fresh();
  let stateProject = null;
  // Keep filters/search/view across a browser refresh (sessionStorage, this tab only).
  OWT.pageState.track('tasks', () => (stateProject ? { projectId: stateProject, state } : null));
  const PRIORITY_RANK = { Low: 1, Medium: 2, High: 3, Critical: 4 };
  const TYPE_ICON = { Bug: 'bug', Feature: 'sparkles', Enhancement: 'zap', 'Technical Debt': 'layers', Refactoring: 'code', Research: 'search' };
  const PRIORITY_ICON = { Low: 'chevronDown', Medium: 'menu', High: 'chevronDown', Critical: 'alert' };
  const SORTS = [
    ['createdAt', 'Created date'], ['assignedDate', 'Assigned date'], ['dueDate', 'Due date'], ['priority', 'Priority'],
    ['status', 'Status'], ['ticketId', 'Ticket ID'], ['title', 'Title'], ['type', 'Type'], ['module', 'Module'], ['logged', 'Time logged'],
  ];

  const getView = () => (S.getPref('ticketsView', 'card') === 'table' ? 'table' : 'card');
  const setView = (v) => S.setPref('ticketsView', v);
  const createdDate = (t) => (t.createdAt ? U.toDateStr(new Date(t.createdAt)) : '');
  const isOverdue = (t) => !!t.dueDate && t.dueDate < U.todayStr() && !C.TASK_CLOSED_STATUS.includes(t.status);
  const typeTag = (t) => `<span class="ticket-type type-${U.slug(t.type)}" title="${esc(t.type)}">${icon(TYPE_ICON[t.type] || 'tasks', 13)}<span>${esc(t.type)}</span></span>`;
  const priorityTag = (p) => `<span class="ticket-prio prio-${p.toLowerCase()}" title="${esc(p)} priority">${icon(PRIORITY_ICON[p] || 'menu', 13, p === 'High' ? 'flip' : '')}<span>${esc(p)}</span></span>`;

  /* ---------------- Form ---------------- */
  async function openForm(project, task = null, { onSaved } = {}) {
    const all = await D.tasks.listByProject(project.id);
    const modules = [...new Set(all.map((t) => t.module).filter(Boolean))].sort();
    const isEdit = !!task;
    const fields = [
      { type: 'html', span: 2, html: `<div class="context-line">${ui.projectLogo(project, 'sm')} <span>Project: <strong>${esc(project.name)}</strong></span></div>` },
      { name: 'ticketId', label: 'Ticket ID', required: true, placeholder: 'e.g. WAT-I2859' },
      { name: 'type', label: 'Ticket Type', type: 'select', options: C.TASK_TYPES, required: true },
      { name: 'title', label: 'Ticket Title', required: true, span: 2 },
      { name: 'module', label: 'Module', attrs: 'list="task-modules"' },
      { name: 'priority', label: 'Priority', type: 'select', options: C.PRIORITIES, required: true },
      { type: 'html', span: 2, html: `<datalist id="task-modules">${modules.map((m) => `<option value="${esc(m)}">`).join('')}</datalist>` },
      { name: 'status', label: 'Status', type: 'select', options: C.TASK_STATUS, required: true },
      { name: 'assignedDate', label: 'Assigned Date', type: 'date' },
      { name: 'dueDate', label: 'Due Date', type: 'date' },
      { name: 'completionDate', label: 'Completion Date', type: 'date', help: 'Set automatically when the ticket is Released or Done.' },
      { name: 'description', label: 'Description', type: 'textarea', rows: 3, span: 2 },
      { type: 'section', label: 'Source control' },
      { name: 'branch', label: 'Git Branch', placeholder: 'feature/…' },
      { name: 'commitSha', label: 'Commit SHA', attrs: 'spellcheck="false"' },
      { name: 'prUrl', label: 'Pull Request URL', type: 'url', span: 2, placeholder: 'https://…' },
      { type: 'section', label: 'Notes' },
      { name: 'devNotes', label: 'Development Notes', type: 'textarea', rows: 3, span: 2 },
      { name: 'notes', label: 'General Notes', type: 'textarea', rows: 2, span: 2 },
    ];
    return ui.formModal({
      title: isEdit ? `Edit Ticket – ${task.ticketId}` : 'New Ticket', fields,
      values: task || { type: 'Feature', priority: 'Medium', status: C.TASK_DEFAULT_STATUS, assignedDate: U.todayStr() },
      submitText: isEdit ? 'Save Ticket' : 'Create Ticket',
      async onSubmit(v) {
        const saved = isEdit ? await D.tasks.update(task.id, v) : await D.tasks.create(project.id, v);
        ui.toast(isEdit ? 'Ticket updated.' : 'Ticket created.');
        if (onSaved) onSaved(saved);
      },
    });
  }

  async function remove(task) {
    const logs = await D.workLogs.listByTask(task);
    const ok = await ui.confirm({
      title: 'Delete ticket?',
      message: `${task.ticketId} – "${task.title}" and its status history will be deleted.`,
      details: logs.length ? `<p class="muted">${logs.length} linked work log(s) are kept, but will no longer be linked to this ticket.</p>` : '',
      confirmText: 'Delete', danger: true,
    });
    if (!ok) return false;
    await D.tasks.remove(task.id);
    ui.toast('Ticket deleted.');
    return true;
  }

  /* ---------------- Ticket detail ---------------- */
  async function viewTask(project, id, { onChange } = {}) {
    let task = await D.tasks.get(id);
    if (!task || task.projectId !== project.id) { ui.toast('Ticket not found.', 'error'); return; }
    const m = ui.modal({ title: `${task.ticketId} – ${task.title}`, body: ui.loading(), size: 'xl', className: 'task-modal' });
    let tab = 'details';

    async function paint() {
      task = await D.tasks.get(id);
      if (!task) { m.close(); return; }
      m.el.querySelector('.modal-title').textContent = `${task.ticketId} – ${task.title}`;
      const [history, logs] = await Promise.all([D.tasks.history(id), D.workLogs.listByTask(task)]);
      const logged = D.metrics.logMinutes(logs);
      const overdue = isOverdue(task);

      m.body.innerHTML = `
        <div class="task-head">
          <div class="badges">${typeTag(task)} ${priorityTag(task.priority)} ${overdue ? ui.badge('Overdue', 'danger') : ''}</div>
          <label class="inline-status">Status
            <select class="input input-sm" data-status>${ui.options(C.TASK_STATUS, task.status)}</select>
          </label>
          <div class="task-head-actions">
            <button class="btn btn-secondary btn-sm" data-act="log">${icon('plus', 14)} Work log</button>
            <button class="btn btn-secondary btn-sm" data-act="edit">${icon('edit', 14)} Edit</button>
            <button class="btn btn-ghost-danger btn-sm" data-act="delete" title="Delete ticket">${icon('trash', 14)}</button>
          </div>
        </div>
        <div class="tabs underline">
          ${[['details', 'Details'], ['history', `History (${history.length})`], ['logs', `Work Logs (${logs.length} · ${U.minToHM(logged)})`]]
            .map(([k, l]) => `<button class="tab ${tab === k ? 'active' : ''}" data-tab="${k}">${l}</button>`).join('')}
        </div>
        <div class="tab-body">
          ${tab === 'details' ? ui.details([
            { label: 'Ticket ID', value: `<span class="mono">${esc(task.ticketId)}</span>` },
            { label: 'Project / Module', value: `${esc(project.name)}${task.module ? ` · ${esc(task.module)}` : ''}` },
            { label: 'Created', value: U.fmtDateTime(task.createdAt) },
            { label: 'Assigned', value: U.fmtDate(task.assignedDate) },
            { label: 'Due', value: task.dueDate ? `${U.fmtDate(task.dueDate)}${overdue ? ' <span class="text-danger">(overdue)</span>' : ''}` : '' },
            { label: 'Completed', value: task.completionDate ? U.fmtDate(task.completionDate) : '' },
            { label: 'Time Logged', value: `<strong>${U.minToHM(logged)}</strong>`, always: true },
            { label: 'Git Branch', value: task.branch ? `<span class="mono">${esc(task.branch)}</span>` : '' },
            { label: 'Commit SHA', value: task.commitSha ? `<span class="mono">${esc(task.commitSha)}</span> <button class="icon-btn" data-copy="${esc(task.commitSha)}" title="Copy">${icon('copy', 14)}</button>` : '' },
            { label: 'Pull Request', value: ui.link(task.prUrl), full: true },
            { label: 'Description', value: ui.multiline(task.description), full: true },
            { label: 'Development Notes', value: ui.multiline(task.devNotes), full: true },
            { label: 'General Notes', value: ui.multiline(task.notes), full: true },
            { label: 'Last Updated', value: U.fmtDateTime(task.updatedAt), full: true },
          ]) : ''}
          ${tab === 'history' ? (history.length ? `<ol class="timeline">${history.map((h) => `
            <li class="tl-item"><span class="tl-icon">${icon(h.action === 'status' ? 'arrowRight' : h.action === 'created' ? 'plus' : 'edit', 14)}</span>
              <div class="tl-body"><span>${h.action === 'status' ? `Status changed ${ui.badge(h.from)} → ${ui.badge(h.to)}` : esc(h.note || h.action)}</span><time>${U.fmtDateTime(h.at)}</time></div></li>`).join('')}</ol>`
            : ui.emptyState({ icon: 'activity', title: 'No history yet' })) : ''}
          ${tab === 'logs' ? ui.table({ rows: logs, empty: 'No work logs linked to this ticket.', columns: [
            { label: 'Date', render: (l) => U.fmtDate(l.date) },
            { label: 'Title', render: (l) => esc(l.title) },
            { label: 'Category', render: (l) => esc(l.category) },
            { label: 'Status', render: (l) => ui.badge(l.status) },
            { label: 'Time', className: 'num', render: (l) => U.minToHM(l.timeSpentMinutes) },
          ] }) : ''}
        </div>`;

      m.body.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => { tab = b.dataset.tab; paint(); }));
      m.body.querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click', async () => { if (await U.copyText(b.dataset.copy)) ui.toast('Copied.'); }));
      m.body.querySelector('[data-status]').addEventListener('change', async (e) => {
        try { await D.tasks.setStatus(id, e.target.value); ui.toast(`Status changed to ${e.target.value}.`); onChange && onChange(); paint(); } catch (err) { ui.error(err); }
      });
      const after = () => { onChange && onChange(); paint(); };
      m.body.querySelector('[data-act="log"]').addEventListener('click', () => OWT.modules.worklogs.openForm(project, null, { onSaved: after, preset: { taskId: task.id, ticketId: task.ticketId, module: task.module, title: task.title, category: task.type === 'Bug' ? 'Bug Fix' : 'New Feature' } }));
      m.body.querySelector('[data-act="edit"]').addEventListener('click', () => openForm(project, task, { onSaved: after }));
      m.body.querySelector('[data-act="delete"]').addEventListener('click', async () => { if (await remove(task)) { m.close(); onChange && onChange(); } });
    }
    paint();
  }

  /* ---------------- Filtering & sorting (shared by both views) ---------------- */
  function applyFilters(tasks, minutesByTask) {
    const q = state.q.toLowerCase();
    const rows = tasks.filter((t) => {
      if (state.status === 'pending') { if (C.TASK_CLOSED_STATUS.includes(t.status)) return false; }
      else if (state.status && t.status !== state.status) return false;
      if (state.priority && t.priority !== state.priority) return false;
      if (state.type && t.type !== state.type) return false;
      if (state.module && (t.module || '') !== state.module) return false;
      if (q && !`${t.ticketId} ${t.title} ${t.module} ${t.description}`.toLowerCase().includes(q)) return false;
      return true;
    });
    const getters = {
      ticketId: (t) => t.ticketId.toLowerCase(), title: (t) => t.title.toLowerCase(), createdAt: (t) => t.createdAt || '',
      assignedDate: (t) => t.assignedDate || null, dueDate: (t) => t.dueDate || null, priority: (t) => PRIORITY_RANK[t.priority],
      status: (t) => C.TASK_STATUS.indexOf(t.status), logged: (t) => minutesByTask[t.id] || 0, type: (t) => t.type,
      module: (t) => (t.module || '').toLowerCase() || null,
    };
    return U.sortBy(rows, getters[state.sort.key] || getters.createdAt, state.sort.dir);
  }

  /* ---------------- Card view ---------------- */
  function cardHtml(t, project, minutes) {
    const overdue = isOverdue(t);
    const desc = (t.description || '').replace(/\s+/g, ' ').trim();
    return `<article class="ticket-card prio-edge-${t.priority.toLowerCase()} ${C.TASK_CLOSED_STATUS.includes(t.status) ? 'is-closed' : ''}" data-action="view" data-id="${t.id}" tabindex="0" aria-label="${esc(`${t.ticketId} ${t.title}`)}">
      <header class="tc-head">
        ${typeTag(t)}
        <span class="tc-id mono">${esc(t.ticketId)}</span>
        <span class="tc-actions">
          <button class="icon-btn" data-action="edit" data-id="${t.id}" title="Edit" aria-label="Edit ticket">${icon('edit', 14)}</button>
          <button class="icon-btn danger" data-action="delete" data-id="${t.id}" title="Delete" aria-label="Delete ticket">${icon('trash', 14)}</button>
        </span>
      </header>
      <h3 class="tc-title">${esc(t.title)}</h3>
      <p class="tc-desc">${desc ? esc(desc) : '<span class="muted">No description</span>'}</p>
      <div class="tc-meta">
        <span class="tc-module" title="Project / Module">${icon('folder', 12)} ${esc(project.name)}${t.module ? ` <span class="sep">/</span> ${esc(t.module)}` : ''}</span>
      </div>
      <div class="tc-row">
        <select class="input input-xs status-select tone-${ui.toneOf(t.status)}" data-status-id="${t.id}" aria-label="Change status">${ui.options(C.TASK_STATUS, t.status)}</select>
        ${priorityTag(t.priority)}
      </div>
      <footer class="tc-foot">
        <span class="tc-date"><small>Created</small>${U.fmtDate(createdDate(t))}</span>
        <span class="tc-date"><small>Assigned</small>${t.assignedDate ? U.fmtDate(t.assignedDate) : '—'}</span>
        <span class="tc-date ${overdue ? 'text-danger strong' : ''}"><small>Due${overdue ? ' · overdue' : ''}</small>${t.dueDate ? U.fmtDate(t.dueDate) : '—'}</span>
        <span class="tc-date tc-logged" title="Time logged"><small>Logged</small>${U.minToHM(minutes)}</span>
      </footer>
    </article>`;
  }

  function cardView(rows, project, minutesByTask) {
    return `<div class="ticket-grid">${rows.map((t) => cardHtml(t, project, minutesByTask[t.id])).join('')}</div>`;
  }

  /* ---------------- Table view ---------------- */
  function tableView(rows, minutesByTask) {
    return ui.table({
      rows, sort: state.sort, empty: 'No tickets match the filters.',
      rowAttrs: (t) => `class="${isOverdue(t) ? 'row-overdue' : ''}"`,
      columns: [
        { label: 'Ticket ID', sortKey: 'ticketId', className: 'nowrap', render: (t) => `<button class="link-btn mono strong" data-action="view" data-id="${t.id}">${esc(t.ticketId)}</button>` },
        { label: 'Title', sortKey: 'title', render: (t) => `<button class="link-btn strong" data-action="view" data-id="${t.id}">${esc(t.title)}</button>` },
        { label: 'Type', sortKey: 'type', className: 'nowrap', render: (t) => typeTag(t) },
        { label: 'Priority', sortKey: 'priority', className: 'nowrap', render: (t) => priorityTag(t.priority) },
        { label: 'Status', sortKey: 'status', render: (t) => `<select class="input input-xs status-select tone-${ui.toneOf(t.status)}" data-status-id="${t.id}" aria-label="Change status">${ui.options(C.TASK_STATUS, t.status)}</select>` },
        { label: 'Module', sortKey: 'module', render: (t) => (t.module ? esc(t.module) : '<span class="muted">—</span>') },
        { label: 'Created Date', sortKey: 'createdAt', className: 'nowrap', render: (t) => U.fmtDate(createdDate(t)) },
        { label: 'Due Date', sortKey: 'dueDate', className: 'nowrap', render: (t) => (t.dueDate ? `<span class="${isOverdue(t) ? 'text-danger strong' : ''}">${U.fmtDate(t.dueDate)}</span>` : '<span class="muted">—</span>') },
        { label: 'Logged', sortKey: 'logged', className: 'num', render: (t) => U.minToHM(minutesByTask[t.id]) },
        { label: 'Actions', className: 'actions', render: (t) => ui.rowActions(t.id, [{ action: 'view', icon: 'eye', label: 'View' }, { action: 'edit', icon: 'edit', label: 'Edit' }, { action: 'delete', icon: 'trash', label: 'Delete', danger: true }]) },
      ],
    });
  }

  /* ---------------- Page ---------------- */
  async function render(view, project) {
    if (stateProject !== project.id) { state = OWT.pageState.restore('tasks', project.id, fresh()); stateProject = project.id; }
    if (OWT.modules.tasks.presetFilter) {
      const f = OWT.modules.tasks.presetFilter;
      state.status = f === 'all' ? '' : f;
      OWT.modules.tasks.presetFilter = null;
    }
    view.innerHTML = ui.loading();
    const [tasks, logs] = await Promise.all([D.tasks.listByProject(project.id), D.workLogs.listByProject(project.id)]);
    const minutesByTask = {};
    tasks.forEach((t) => {
      minutesByTask[t.id] = D.metrics.logMinutes(logs.filter((l) => l.taskId === t.id || (l.ticketId && l.ticketId.toLowerCase() === t.ticketId.toLowerCase())));
    });
    const modules = [...new Set(tasks.map((t) => t.module).filter(Boolean))].sort();
    const sm = D.metrics.taskSummary(tasks);
    const viewMode = getView();

    view.innerHTML = `
      ${OWT.layout.pageHeader('My Tickets', `${sm.total} tickets · ${sm.pending} pending · ${sm.bugsFixed} bugs fixed · ${sm.featuresImplemented} features implemented`, `
        <button class="btn btn-secondary" data-action="export">${icon('download', 16)}<span>CSV</span></button>
        <button class="btn btn-primary" data-action="add">${icon('plus', 16)}<span>New Ticket</span></button>`)}
    <!--  <div class="status-strip">
        <button class="status-chip ${state.status === '' ? 'active' : ''}" data-action="quick-status" data-status="">All <span>${tasks.length}</span></button>
        <button class="status-chip ${state.status === 'pending' ? 'active' : ''}" data-action="quick-status" data-status="pending">Pending <span>${sm.pending}</span></button>
        ${sm.byStatus.map((s) => `<button class="status-chip tone-${ui.toneOf(s.label)} ${state.status === s.label ? 'active' : ''}" data-action="quick-status" data-status="${esc(s.label)}">${esc(s.label)} <span>${s.value}</span></button>`).join('')}
      </div> -->
      <div class="filters">
        <div class="search-box">${icon('search', 16)}<input class="input" type="search" data-f="q" placeholder="Search ticket ID, title or description…" value="${esc(state.q)}" aria-label="Search tickets" /></div>
        <select class="input input-sm" data-f="status" aria-label="Status">${ui.options([{ value: 'pending', label: 'Pending (not Released/Done)' }, ...C.TASK_STATUS], state.status, 'All statuses')}</select>
        <select class="input input-sm" data-f="priority" aria-label="Priority">${ui.options(C.PRIORITIES, state.priority, 'All priorities')}</select>
        <select class="input input-sm" data-f="type" aria-label="Type">${ui.options(C.TASK_TYPES, state.type, 'All types')}</select>
        ${modules.length ? `<select class="input input-sm" data-f="module" aria-label="Module">${ui.options(modules, state.module, 'All modules')}</select>` : ''}
        <select class="input input-sm" data-sort aria-label="Sort">${SORTS.map(([k, l]) => `<option value="${k}" ${state.sort.key === k ? 'selected' : ''}>Sort: ${l}</option>`).join('')}</select>
        <button class="icon-btn" data-action="sort-dir" title="${state.sort.dir === 'asc' ? 'Ascending' : 'Descending'} — click to toggle" aria-label="Toggle sort direction" data-sort-dir>${icon('chevronDown', 16, state.sort.dir === 'asc' ? 'flip' : '')}</button>
        <button class="btn btn-ghost btn-sm" data-action="reset">Reset</button>
        <div class="seg view-toggle" role="tablist" aria-label="Ticket view">
          <button class="seg-btn ${viewMode === 'card' ? 'active' : ''}" data-action="view-mode" data-mode="card" role="tab" aria-selected="${viewMode === 'card'}">${icon('grid', 14)} Card View</button>
          <button class="seg-btn ${viewMode === 'table' ? 'active' : ''}" data-action="view-mode" data-mode="table" role="tab" aria-selected="${viewMode === 'table'}">${icon('list', 14)} Table View</button>
        </div>
      </div>
      <p class="result-count" data-count></p>
      <div data-body></div>`;

    const body = view.querySelector('[data-body]');
    const rerender = () => render(view, project);

    /** Redraws only the ticket list — used for filter, sort and view changes (no data reload). */
    function draw() {
      const rows = applyFilters(tasks, minutesByTask);
      const mode = getView();
      view.querySelector('[data-count]').textContent = `${rows.length} of ${tasks.length} tickets`;
      if (!tasks.length) {
        body.innerHTML = ui.emptyState({ icon: 'tasks', title: 'No tickets yet', text: 'Track bugs, features and other development tickets here.', action: `<button class="btn btn-primary" data-action="add">${icon('plus', 16)} New Ticket</button>` });
      } else if (!rows.length) {
        body.innerHTML = ui.emptyState({ icon: 'search', title: 'No tickets match the filters', text: 'Try adjusting the search or filters.' });
      } else {
        body.innerHTML = mode === 'card' ? cardView(rows, project, minutesByTask) : tableView(rows, minutesByTask);
      }
      body.querySelectorAll('[data-status-id]').forEach((sel) => {
        sel.addEventListener('click', (e) => e.stopPropagation()); // don't open the card
        sel.addEventListener('change', async () => {
          try { await D.tasks.setStatus(sel.dataset.statusId, sel.value); ui.toast(`Status changed to ${sel.value}.`); rerender(); } catch (err) { ui.error(err); }
        });
      });
    }
    draw();

    function syncControls() {
      view.querySelectorAll('.status-chip').forEach((c) => c.classList.toggle('active', c.dataset.status === state.status));
      view.querySelector('[data-f="status"]').value = state.status;
      view.querySelector('[data-sort]').value = state.sort.key;
      const dirBtn = view.querySelector('[data-sort-dir]');
      dirBtn.innerHTML = icon('chevronDown', 16, state.sort.dir === 'asc' ? 'flip' : '');
      dirBtn.title = `${state.sort.dir === 'asc' ? 'Ascending' : 'Descending'} — click to toggle`;
    }

    view.querySelectorAll('[data-f]').forEach((el) => {
      const handler = () => { state[el.dataset.f] = el.value; if (el.dataset.f === 'status') syncControls(); draw(); };
      el.addEventListener(el.dataset.f === 'q' ? 'input' : 'change', el.dataset.f === 'q' ? U.debounce(handler, 150) : handler);
    });
    view.querySelector('[data-sort]').addEventListener('change', (e) => {
      const k = e.target.value;
      state.sort = { key: k, dir: ['priority', 'createdAt', 'assignedDate', 'logged'].includes(k) ? 'desc' : 'asc' };
      syncControls(); draw();
    });
    view.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target.matches('.ticket-card[data-id]')) viewTask(project, e.target.dataset.id, { onChange: rerender });
    });

    const byId = (id) => tasks.find((t) => t.id === id);
    ui.delegate(view, {
      add: () => openForm(project, null, { onSaved: rerender }),
      view: (el) => viewTask(project, el.dataset.id, { onChange: rerender }),
      edit: (el) => openForm(project, byId(el.dataset.id), { onSaved: rerender }),
      delete: async (el) => { if (await remove(byId(el.dataset.id))) rerender(); },
      'quick-status': (el) => { state.status = el.dataset.status; syncControls(); draw(); },
      sort: (el) => { const k = el.dataset.key; state.sort = { key: k, dir: state.sort.key === k && state.sort.dir === 'asc' ? 'desc' : 'asc' }; syncControls(); draw(); },
      'sort-dir': () => { state.sort.dir = state.sort.dir === 'asc' ? 'desc' : 'asc'; syncControls(); draw(); },
      'view-mode': (el) => {
        setView(el.dataset.mode);
        view.querySelectorAll('[data-action="view-mode"]').forEach((b) => { const on = b === el; b.classList.toggle('active', on); b.setAttribute('aria-selected', on); });
        draw();
      },
      reset: () => { state = fresh(); rerender(); },
      export: () => exportCsv(project, applyFilters(tasks, minutesByTask), minutesByTask),
    });
  }

  function exportCsv(project, rows, minutesByTask = {}) {
    const csv = U.toCSV(rows, [
      { label: 'Ticket ID', get: (t) => t.ticketId }, { label: 'Title', get: (t) => t.title }, { label: 'Project', get: () => project.name },
      { label: 'Module', get: (t) => t.module }, { label: 'Type', get: (t) => t.type }, { label: 'Priority', get: (t) => t.priority },
      { label: 'Status', get: (t) => t.status }, { label: 'Created', get: (t) => createdDate(t) }, { label: 'Assigned', get: (t) => t.assignedDate },
      { label: 'Due', get: (t) => t.dueDate }, { label: 'Completed', get: (t) => t.completionDate }, { label: 'Hours Logged', get: (t) => U.minToHours(minutesByTask[t.id] || 0) },
      { label: 'Branch', get: (t) => t.branch }, { label: 'Commit SHA', get: (t) => t.commitSha }, { label: 'PR URL', get: (t) => t.prUrl },
      { label: 'Description', get: (t) => t.description }, { label: 'Development Notes', get: (t) => t.devNotes }, { label: 'Notes', get: (t) => t.notes },
    ]);
    U.downloadFile(`${U.slug(project.name)}-my-tickets-${U.todayStr()}.csv`, csv, 'text/csv');
    ui.toast(`Exported ${rows.length} ticket(s).`);
  }

  return { render, openForm, viewTask, exportCsv, presetFilter: null };
})();
