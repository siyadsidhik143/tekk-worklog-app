/**
 * dashboard.js — Project Overview: summary metrics, quick work-log entry,
 * recent work, task status overview and activity timeline.
 * Every value is calculated from the selected project's saved records.
 */
OWT.modules = OWT.modules || {};

OWT.modules.overview = (() => {
  const U = OWT.utils;
  const ui = OWT.ui;
  const C = OWT.constants;
  const D = OWT.data;
  const icon = OWT.icon;
  const esc = U.escapeHtml;

  const ACT_ICON = { worklog: 'worklog', task: 'tasks', note: 'notepad', release: 'rocket', credential: 'key', project: 'folder', document: 'files' };

  function timeline(items) {
    if (!items.length) return ui.emptyState({ icon: 'activity', title: 'No activity yet', text: 'Activities appear here as you add work logs, tickets and notes.' });
    let lastDay = '';
    return `<ol class="timeline">${items.map((a) => {
      const d = U.toDateStr(new Date(a.at));
      const head = d !== lastDay ? `<li class="tl-day">${U.fmtDate(d, { weekday: true })}</li>` : '';
      lastDay = d;
      return `${head}<li class="tl-item tl-${a.type}">
        <span class="tl-icon">${icon(ACT_ICON[a.type] || 'activity', 14)}</span>
        <div class="tl-body"><span>${esc(a.title)}</span><time>${new Date(a.at).toTimeString().slice(0, 5)}</time></div>
      </li>`;
    }).join('')}</ol>`;
  }

  async function render(view, project) {
    view.innerHTML = ui.loading();
    const pid = project.id;
    const [tasks, logs, notes, acts] = await Promise.all([
      D.tasks.listByProject(pid), D.workLogs.listByProject(pid), D.notes.listByProject(pid), D.activity.listByProject(pid),
    ]);
    const m = D.metrics.taskSummary(tasks, []);
    const today = U.todayStr();
    const weekStart = U.startOfWeek(today);
    const todayMin = D.metrics.logMinutes(logs.filter((l) => l.date === today));
    const weekMin = D.metrics.logMinutes(logs.filter((l) => l.date >= weekStart && l.date <= today));
    const recentLogs = U.sortBy(logs, (l) => l.date + (l.startTime || '') + l.createdAt, 'desc').slice(0, 6);
    const last7 = U.eachDay(U.addDays(today, -6), today).map((d) => {
      const min = D.metrics.logMinutes(logs.filter((l) => l.date === d));
      return { label: U.WEEKDAYS[U.parseDate(d).getDay()], value: min, display: U.minToHM(min) };
    });

    const cards = [
      ['Total Tickets', m.total, 'tasks', 'primary', 'all'],
      ['Todo', m.todo, 'target', 'muted', 'Todo'],
      ['Inprogress', m.inProgress, 'hourglass', 'primary', 'Inprogress'],
      ['Bugs Fixed', m.bugsFixed, 'bug', 'success', null],
      ['Features Implemented', m.featuresImplemented, 'sparkles', 'teal', null],
      ['Pending Tickets', m.pending, 'clock', 'warning', 'pending'],
      ['Awaiting QA Build', m.awaitingQaBuild, 'send', 'warning', 'Awaiting QA Build'],
      ['QA Testing', m.qaTesting, 'checkCircle', 'pink', 'QA Testing'],
      ['Released', tasks.filter((t) => t.status === 'Released').length, 'rocket', 'danger', 'Released'],
    ];

    view.innerHTML = `
      ${OWT.layout.pageHeader(`${project.name} – Overview`, `${esc(project.description || '')}`, `
        <button class="btn btn-secondary" data-action="add-task">${icon('plus', 16)}<span>Ticket</span></button>
        <button class="btn btn-secondary" data-action="add-note">${icon('plus', 16)}<span>Note</span></button>
        <button class="btn btn-primary" data-action="full-log">${icon('plus', 16)}<span>Work Log</span></button>`)}

      <section class="card quick-entry">
        <div class="card-head"><h2>${icon('zap', 18)} Quick work log</h2><span class="muted">Today: <strong>${U.minToHM(todayMin)}</strong> · This week: <strong>${U.minToHM(weekMin)}</strong></span></div>
        <form class="quick-form" data-quick novalidate>
          <input class="input" name="ticketId" placeholder="Ticket ID" list="qe-tickets" aria-label="Ticket ID" />
          <datalist id="qe-tickets">${tasks.map((t) => `<option value="${esc(t.ticketId)}">${esc(t.title)}</option>`).join('')}</datalist>
          <input class="input grow" name="title" placeholder="What did you work on?" required aria-label="Work title" />
          <select class="input" name="category" aria-label="Category">${ui.options(C.WORK_CATEGORIES, 'Bug Fix')}</select>
          <input class="input hours" name="hours" type="number" min="0.25" max="24" step="0.25" placeholder="Hours" required aria-label="Hours spent" />
          <select class="input" name="status" aria-label="Status">${ui.options(C.WORK_STATUS, 'Done')}</select>
          <button class="btn btn-primary" type="submit">${icon('plus', 16)} Add</button>
        </form>
      </section>

      <section class="stat-grid">
        ${cards.map(([label, value, ic, tone, filter]) => `
          <a class="stat-card tone-${tone}" href="#/project/${pid}/tasks" data-filter="${esc(filter || 'all')}">
            <span class="stat-icon">${icon(ic, 20)}</span>
            <div><strong>${value}</strong><span>${label}</span></div>
          </a>`).join('')}
      </section>

      <div class="grid-2">
        <section class="card">
          <div class="card-head"><h2>Ticket Status Overview</h2><a href="#/project/${pid}/tasks" class="link">View My Tickets</a></div>
          ${OWT.charts.bars(m.byStatus.map((s) => ({ ...s, keep: true, color: `var(--tone-${ui.toneOf(s.label)})` })), { empty: 'No tickets yet.' })}
        </section>
        <section class="card">
          <div class="card-head"><h2>Hours logged – last 7 days</h2><span class="muted">${U.minToHM(U.sum(last7, (d) => d.value))}</span></div>
          ${OWT.charts.columns(last7, { empty: 'No work logged in the last 7 days.' })}
        </section>
      </div>

      <div>
        <section class="card">
          <div class="card-head"><h2>Recent Work Activities</h2><a href="#/project/${pid}/worklogs" class="link">All work logs</a></div>
          ${recentLogs.length ? `<ul class="list">${recentLogs.map((l) => `
            <li class="list-item clickable" data-action="view-log" data-id="${l.id}" tabindex="0">
              <div class="li-main"><strong>${esc(l.title)}</strong><span class="muted">${U.fmtDate(l.date)}${l.ticketId ? ` · <span class="mono">${esc(l.ticketId)}</span>` : ''} · ${esc(l.category)}</span></div>
              <span class="li-side">${U.minToHM(l.timeSpentMinutes)}</span>
            </li>`).join('')}</ul>` : ui.emptyState({ icon: 'worklog', title: 'No work logged yet', text: 'Use the quick entry above to add your first log.' })}
        </section>
      </div>

      <section class="card">
        <div class="card-head"><h2>Activity Timeline</h2><span class="muted">${acts.length} events · ${notes.length} notes</span></div>
        <div data-timeline>${timeline(acts.slice(0, 15))}</div>
        ${acts.length > 15 ? `<div class="center"><button class="btn btn-ghost btn-sm" data-action="more-acts">Show full history (${acts.length})</button></div>` : ''}
      </section>`;

    // Pass the clicked summary-card filter to the Tasks module.
    view.querySelectorAll('.stat-card[data-filter]').forEach((a) => a.addEventListener('click', () => { OWT.modules.tasks.presetFilter = a.dataset.filter; }));

    const quick = view.querySelector('[data-quick]');
    quick.addEventListener('submit', async (e) => {
      e.preventDefault();
      const v = Object.fromEntries(new FormData(quick));
      if (!v.title.trim()) { ui.toast('Enter what you worked on.', 'warning'); quick.elements.title.focus(); return; }
      const hours = Number(v.hours);
      if (!hours || hours <= 0) { ui.toast('Enter the hours spent.', 'warning'); quick.elements.hours.focus(); return; }
      try {
        await D.workLogs.create(pid, { date: today, ticketId: v.ticketId, title: v.title, category: v.category, status: v.status, timeSpentMinutes: Math.round(hours * 60) });
        ui.toast('Work log added.');
        render(view, project);
      } catch (err) { ui.error(err); }
    });

    const rerender = () => render(view, project);
    ui.delegate(view, {
      'full-log': () => OWT.modules.worklogs.openForm(project, null, { onSaved: rerender }),
      'add-task': () => OWT.modules.tasks.openForm(project, null, { onSaved: rerender }),
      'add-note': () => { OWT.modules.notepad.createOnOpen = true; OWT.router.navigate(`/project/${pid}/notepad`); },
      'view-log': (el) => OWT.modules.worklogs.viewLog(project, el.dataset.id, { onChange: rerender }),
      'more-acts': (el) => { view.querySelector('[data-timeline]').innerHTML = timeline(acts); el.remove(); },
    });
  }

  return { render };
})();
