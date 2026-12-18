/**
 * projects.js — Project Listing (landing screen) and project CRUD dialogs.
 * The add/edit form, archive and delete flows are reused by Project Settings.
 */
OWT.projectsUI = (() => {
  const U = OWT.utils;
  const ui = OWT.ui;
  const C = OWT.constants;
  const D = OWT.data;
  const icon = OWT.icon;
  const esc = U.escapeHtml;

  const state = OWT.pageState.restore('projects', null, { q: '', sort: 'activity' });
  OWT.pageState.track('projects', () => ({ state: { q: state.q, sort: state.sort } }));

  /* ---------------- Add / edit form ---------------- */
  function logoPicker(p) {
    return `<div class="logo-picker" data-logo-picker>
      <div class="logo-preview" data-logo-preview>${ui.projectLogo(p || { name: 'New', icon: 'folder' }, 'lg')}</div>
      <div class="logo-controls">
        <div class="logo-buttons">
          <label class="btn btn-secondary btn-sm">${icon('upload', 14)} Upload image<input type="file" accept="image/*" data-logo-file hidden /></label>
          <button type="button" class="btn btn-ghost btn-sm" data-logo-remove>${icon('x', 14)} Remove image</button>
        </div>
        <p class="field-help">Or choose an icon:</p>
        <div class="icon-choices">${C.PROJECT_ICONS.map((n) => `<button type="button" class="icon-choice ${p && p.icon === n ? 'selected' : ''}" data-icon-choice="${n}" title="${n}">${icon(n, 18)}</button>`).join('')}</div>
      </div>
    </div>`;
  }

  /** Wires upload / remove / icon choice for a rendered logoPicker inside formEl. */
  function wireLogoPicker(formEl, draft) {
    const preview = formEl.querySelector('[data-logo-preview]');
    const refresh = () => {
      const name = formEl.elements.name.value || 'New';
      preview.innerHTML = ui.projectLogo({ name, logo: draft.logo, icon: draft.icon }, 'lg');
      formEl.querySelectorAll('[data-icon-choice]').forEach((b) => b.classList.toggle('selected', !draft.logo && b.dataset.iconChoice === draft.icon));
    };
    formEl.querySelector('[data-logo-file]').addEventListener('change', async (e) => {
      const file = e.target.files[0];
      e.target.value = '';
      if (!file) return;
      if (file.size > 5 * 1024 * 1024) { ui.toast('Image is too large (max 5 MB).', 'error'); return; }
      try { draft.logo = await U.resizeImage(file, 256); refresh(); } catch (err) { ui.error(err); }
    });
    formEl.querySelector('[data-logo-remove]').addEventListener('click', () => { draft.logo = null; refresh(); });
    formEl.querySelectorAll('[data-icon-choice]').forEach((b) => b.addEventListener('click', () => { draft.icon = b.dataset.iconChoice; draft.logo = null; refresh(); }));
    formEl.elements.name.addEventListener('input', U.debounce(refresh, 200));
    refresh();
  }

  function projectFields(project) {
    return [
      { name: 'name', label: 'Project Name', required: true, span: 2, placeholder: 'e.g. Tekk Console' },
      { name: 'description', label: 'Project Description', type: 'textarea', rows: 2, span: 2 },
      { type: 'html', html: `<div class="field"><span class="field-label">Project Logo</span>${logoPicker(project)}</div>` },
      { name: 'techStack', label: 'Technology Stack', type: 'tags', span: 2, placeholder: 'React, Next.js, Node.js, PostgreSQL', help: 'Comma-separated.' },
      { name: 'status', label: 'Project Status', type: 'select', options: C.PROJECT_STATUS, required: true },
      { name: 'startDate', label: 'Start Date', type: 'date' },
      { name: 'repoUrl', label: 'Repository URL', type: 'url', span: 2, placeholder: 'https://github.com/org/repo' },
      { name: 'notes', label: 'Project Notes', type: 'textarea', rows: 3, span: 2 },
    ];
  }

  function openForm(project = null, { onSaved } = {}) {
    const isEdit = !!project;
    const draft = { logo: project ? project.logo : null, icon: project ? project.icon || 'folder' : 'folder' };
    const fields = projectFields(project);
    const values = project ? { ...project } : { status: 'Active', startDate: U.todayStr() };

    return ui.formModal({
      title: isEdit ? `Edit Project – ${project.name}` : 'Add New Project',
      fields, values, submitText: isEdit ? 'Save Changes' : 'Create Project',
      onReady(f) { wireLogoPicker(f.el, draft); },
      async onSubmit(v) {
        const payload = { ...v, logo: draft.logo, icon: draft.icon };
        const saved = isEdit ? await D.projects.update(project.id, payload) : await D.projects.create(payload);
        ui.toast(isEdit ? 'Project updated.' : 'Project created.');
        if (onSaved) onSaved(saved);
      },
    });
  }

  async function viewDetails(project) {
    const stats = await D.projects.stats(project.id);
    const body = `
      <div class="detail-hero">${ui.projectLogo(project, 'lg')}<div><h3>${esc(project.name)}</h3>${ui.badge(project.status)}</div></div>
      ${ui.details([
        { label: 'Description', value: esc(project.description), full: true },
        { label: 'Technology Stack', value: (project.techStack || []).map((t) => `<span class="chip">${esc(t)}</span>`).join(' '), full: true },
        { label: 'Start Date', value: U.fmtDate(project.startDate) },
        { label: 'Repository', value: ui.link(project.repoUrl) },
        { label: 'Created', value: U.fmtDateTime(project.createdAt) },
        { label: 'Last Updated', value: U.fmtDateTime(project.updatedAt) },
        { label: 'Last Activity', value: U.fmtDateTime(project.lastActivityAt) },
        { label: 'Records', value: `${stats.tasks} tickets · ${stats.workLogs} work logs · ${stats.notes} notes · ${stats.credentials} credentials`, full: true },
        { label: 'Notes', value: ui.multiline(project.notes), full: true },
      ])}`;
    ui.modal({
      title: 'Project Details', body, size: 'md',
      actions: [
        { label: 'Edit', icon: 'edit', onClick: (m) => { m.close(); openForm(project, { onSaved: () => OWT.router.refresh() }); } },
        { label: 'Open Workspace', variant: 'primary', icon: 'arrowRight', onClick: (m) => { m.close(); OWT.router.navigate(`/project/${project.id}/overview`); } },
      ],
    });
  }

  async function archive(project) {
    const ok = await ui.confirm({
      title: 'Archive project?',
      message: `"${project.name}" will be moved to the archive. All of its records are kept and you can restore it at any time.`,
      confirmText: 'Archive',
    });
    if (!ok) return false;
    await D.projects.archive(project.id);
    ui.toast('Project archived.');
    return true;
  }

  async function restore(project) {
    await D.projects.restore(project.id);
    ui.toast('Project restored.');
    return true;
  }

  /** Shows the full impact of deleting and requires typing the project name. */
  async function confirmDelete(project) {
    const s = await D.projects.stats(project.id);
    const total = Object.values(s).reduce((a, b) => a + b, 0);
    const details = `
      <div class="impact">
        <p><strong>This permanently deletes the project and all of its associated records:</strong></p>
        <ul>
          <li>${s.workLogs} work log(s)</li><li>${s.tasks} ticket(s) and ${s.taskHistory} history entries</li>
          <li>${s.notes} note(s)</li><li>${s.credentials} credential reference(s)</li>
          <li>${s.releases} release record(s)</li><li>${s.documents} document(s) and ${s.documentFolders} folder(s), including the stored files</li><li>${s.activity} activity timeline entries</li>
        </ul>
        <p class="muted">Global attendance is not affected. Consider exporting a JSON backup or archiving instead.</p>
      </div>`;
    const ok = await ui.confirm({
      title: 'Delete project permanently?',
      message: total ? `"${project.name}" contains ${total} related record(s).` : `"${project.name}" has no related records.`,
      details, confirmText: 'Delete Project', danger: true, requireText: project.name,
    });
    if (!ok) return false;
    await D.projects.remove(project.id);
    ui.toast('Project and related records deleted.');
    return true;
  }

  /* ---------------- Listing page ---------------- */
  async function render() {
    const view = await OWT.layout.renderListingShell();
    view.innerHTML = ui.loading('Loading projects…');

    const [projects, tasks] = await Promise.all([D.projects.list(), D.tasks.listAll()]);
    const tasksBy = U.groupBy(tasks, (t) => t.projectId);
    const lastId = OWT.storage.getPref('lastProjectId');
    const last = projects.find((p) => p.id === lastId);

    // Single-row header: title · search · continue · sort · add (wraps responsively, see dashboard.css).
    view.innerHTML = `
      <header class="listing-header">
        <div class="lh-title">
          <h1 class="page-title">Projects <span class="lh-count" data-count title="Projects shown">${projects.length}</span></h1>
          <p class="page-subtitle">Select a project to open its workspace</p>
        </div>
        <div class="lh-controls">
          <div class="search-box lh-search">${icon('search', 16)}<input class="input" type="search" placeholder="Search projects, descriptions or tech…" data-search value="${esc(state.q)}" aria-label="Search projects" /></div>
          ${last ? `<a class="continue-card" href="#/project/${last.id}/overview" title="Continue where you left off: ${esc(last.name)}">${ui.projectLogo(last, 'sm')}<span><small>Continue</small><strong>${esc(last.name)}</strong></span>${icon('arrowRight', 16)}</a>` : ''}
          <select class="input lh-sort" data-sort aria-label="Sort projects">
            <option value="activity" ${state.sort === 'activity' ? 'selected' : ''}>Sort: Last activity</option>
            <option value="name" ${state.sort === 'name' ? 'selected' : ''}>Sort: Project name</option>
          </select>
          <button class="btn btn-primary lh-add" data-action="add" title="Add Project">${icon('plus', 16)}<span>Add Project</span></button>
        </div>
      </header>
      <section class="project-grid" data-grid></section>`;

    const grid = view.querySelector('[data-grid]');

    function card(p) {
      const t = tasksBy[p.id] || [];
      const archived = p.status === 'Archived';
      return `<article class="project-card ${archived ? 'archived' : ''}" data-action="open" data-id="${p.id}" tabindex="0" aria-label="Open ${esc(p.name)}">
        <div class="pc-head">
          ${ui.projectLogo(p, 'lg')}
          <div class="pc-title"><h3>${esc(p.name)}</h3>${ui.badge(p.status)}</div>
          <div class="pc-menu">
            <button class="icon-btn" data-action="view" data-id="${p.id}" title="View details" aria-label="View details">${icon('eye', 16)}</button>
            <button class="icon-btn" data-action="edit" data-id="${p.id}" title="Edit" aria-label="Edit">${icon('edit', 16)}</button>
            ${archived
              ? `<button class="icon-btn" data-action="restore" data-id="${p.id}" title="Restore" aria-label="Restore">${icon('restore', 16)}</button>`
              : `<button class="icon-btn" data-action="archive" data-id="${p.id}" title="Archive" aria-label="Archive">${icon('archive', 16)}</button>`}
            <button class="icon-btn danger" data-action="delete" data-id="${p.id}" title="Delete" aria-label="Delete">${icon('trash', 16)}</button>
          </div>
        </div>
        <p class="pc-desc">${esc(p.description || 'No description yet.')}</p>
        <div class="chips">${(p.techStack || []).slice(0, 5).map((s) => `<span class="chip">${esc(s)}</span>`).join('')}${(p.techStack || []).length > 5 ? `<span class="chip">+${p.techStack.length - 5}</span>` : ''}</div>
        <div class="pc-stats">
          <div><strong>${t.length}</strong><small>Tickets</small></div>
          <div><strong>${t.filter((x) => !C.TASK_CLOSED_STATUS.includes(x.status)).length}</strong><small>Pending</small></div>
          <div><strong>${t.filter((x) => C.TASK_CLOSED_STATUS.includes(x.status)).length}</strong><small>Done</small></div>
        </div>
        <div class="pc-foot">
          <span title="Start date">${icon('calendar', 14)} ${U.fmtDate(p.startDate)}</span>
          <span title="Last activity">${icon('activity', 14)} ${U.relTime(p.lastActivityAt)}</span>
        </div>
      </article>`;
    }

    function draw() {
      const q = state.q.toLowerCase();
      let list = projects.filter((p) => {
        if (!q) return true;
        return [p.name, p.description, (p.techStack || []).join(' ')].join(' ').toLowerCase().includes(q);
      });
      list = state.sort === 'name' ? U.sortBy(list, (p) => p.name.toLowerCase()) : U.sortBy(list, (p) => p.lastActivityAt || '', 'desc');
      // Archived projects stay visible (so they can be restored) but are listed last.
      list = [...list.filter((p) => p.status !== 'Archived'), ...list.filter((p) => p.status === 'Archived')];
      view.querySelector('[data-count]').textContent = String(list.length);
      if (!projects.length) {
        grid.innerHTML = ui.emptyState({ icon: 'folder', title: 'No projects yet', text: 'Create your first project to start tracking work.', action: `<button class="btn btn-primary" data-action="add">${icon('plus', 16)} Add Project</button>` });
      } else if (!list.length) {
        grid.innerHTML = ui.emptyState({ icon: 'search', title: 'No matching projects', text: 'Try a different search.' });
      } else {
        grid.innerHTML = list.map(card).join('') + `<button class="project-card add-card" data-action="add">${icon('plus', 28)}<span>Add New Project</span></button>`;
      }
    }
    draw();

    const byId = (id) => projects.find((p) => p.id === id);
    const reload = () => render();
    view.querySelector('[data-search]').addEventListener('input', U.debounce((e) => { state.q = e.target.value; draw(); }, 150));
    view.querySelector('[data-sort]').addEventListener('change', (e) => { state.sort = e.target.value; draw(); });
    view.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target.matches('.project-card[data-id]')) OWT.router.navigate(`/project/${e.target.dataset.id}/overview`);
    });
    ui.delegate(view, {
      add: () => openForm(null, { onSaved: (p) => OWT.router.navigate(`/project/${p.id}/overview`) }),
      open: (el) => OWT.router.navigate(`/project/${el.dataset.id}/overview`),
      view: (el) => viewDetails(byId(el.dataset.id)),
      edit: (el) => openForm(byId(el.dataset.id), { onSaved: reload }),
      archive: async (el) => { if (await archive(byId(el.dataset.id))) reload(); },
      restore: async (el) => { if (await restore(byId(el.dataset.id))) reload(); },
      delete: async (el) => { if (await confirmDelete(byId(el.dataset.id))) reload(); },
    });
  }

  return { render, openForm, viewDetails, archive, restore, confirmDelete, projectFields, wireLogoPicker };
})();
