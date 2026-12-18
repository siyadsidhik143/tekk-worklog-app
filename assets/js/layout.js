/**
 * layout.js — application shells:
 *   - listing shell (top bar only) for the Project Listing landing page
 *   - workspace shell (sidebar + header + breadcrumb + project switcher)
 *   - global shell (same chrome, global navigation) for Attendance / Global Reports / Data
 */
OWT.layout = (() => {
  const U = OWT.utils;
  const ui = OWT.ui;
  const icon = OWT.icon;
  const esc = U.escapeHtml;
  const S = OWT.storage;

  const MODULES = [
    { key: 'overview', label: 'Project Overview', icon: 'dashboard' },
    { key: 'documents', label: 'Project Documents', icon: 'files' },
    { key: 'worklogs', label: 'Daily Work Log', icon: 'worklog' },
    { key: 'tasks', label: 'My Tickets', icon: 'tasks' },
    { key: 'notepad', label: 'Notepad', icon: 'notepad' },
    { key: 'credentials', label: 'Credentials', icon: 'key' },
    { key: 'settings', label: 'Project Settings', icon: 'settings' },
  ];
  const GLOBAL = [
    { key: 'attendance', label: 'Attendance', icon: 'calendar', path: '/attendance' },
    { key: 'global-reports', label: 'Global Reports', icon: 'activity', path: '/global-reports' },
    { key: 'data', label: 'Data & Backup', icon: 'hardDrive', path: '/data' },
  ];
  const moduleLabel = (k) => (MODULES.find((m) => m.key === k) || {}).label || k;

  const app = () => document.getElementById('app');

  /* ---------------- Theme ---------------- */
  function currentTheme() { return document.documentElement.getAttribute('data-theme') || 'light'; }
  function toggleTheme() {
    const next = currentTheme() === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    S.setPref('theme', next);
    document.querySelectorAll('[data-theme-toggle]').forEach((b) => { b.innerHTML = themeIcon(); });
  }
  const themeIcon = () => icon(currentTheme() === 'dark' ? 'sun' : 'moon', 18);
  const themeButton = () => `<button class="icon-btn" data-theme-toggle title="Toggle light/dark theme" aria-label="Toggle theme">${themeIcon()}</button>`;

  function wireCommon(root) {
    root.querySelectorAll('[data-theme-toggle]').forEach((b) => b.addEventListener('click', toggleTheme));
  }

  function storageBanner() {
    if (!S.isFallback) return '';
    return `<div class="banner banner-danger">${icon('alert', 18)}<span><strong>Storage unavailable.</strong> IndexedDB could not be opened (${esc(S.fallbackReason)}). Changes are kept in memory only and will be lost on refresh — export a backup before closing.</span></div>`;
  }

  /* ---------------- Attendance pill (global access) ---------------- */
  async function attendancePill() {
    const rec = await OWT.data.attendance.getByDate(U.todayStr());
    const m = OWT.data.attendance.metrics(rec);
    let text = 'Not checked in'; let tone = 'muted';
    if (rec && ['Leave', 'Holiday', 'Absent'].includes(rec.status)) { text = rec.status; tone = 'purple'; }
    else if (m.checkedOut) { text = `Checked out · ${U.minToHM(m.workMin)}`; tone = 'info'; }
    else if (m.onBreak) { text = 'On break'; tone = 'warning'; }
    else if (m.checkedIn) { text = `Checked in ${rec.checkIn}`; tone = 'success'; }
    return `<a href="#/attendance" class="att-pill tone-${tone}" title="Global attendance">${icon('clock', 15)}<span>${esc(text)}</span></a>`;
  }

  /* ---------------- Listing shell ---------------- */
  async function renderListingShell() {
    app().innerHTML = `
      <div class="listing-shell">
        <header class="listing-topbar">
          <a class="brand" href="#/projects" title="Personal Work Tracker" aria-label="Personal Work Tracker – Projects">${brandMark()}<span class="brand-name"><span>Personal</span> <span>Work Tracker</span></span></a>
          <nav class="listing-nav">
            ${GLOBAL.map((g) => `<a href="#${g.path}" class="nav-chip">${icon(g.icon, 16)}<span>${g.label}</span></a>`).join('')}
          </nav>
          <div class="topbar-right">${await attendancePill()}${themeButton()}</div>
        </header>
        ${storageBanner()}
        <main class="listing-main" id="view"></main>
      </div>`;
    wireCommon(app());
    return document.getElementById('view');
  }

  const brandMark = () => `<img class="brand-logo" src="assets/images/tekk_ai.png" alt="tekk.ai" width="495" height="167" />`;

  /* ---------------- Workspace / global shell ---------------- */
  async function renderShell({ project = null, active, crumbs }) {
    const projects = (await OWT.data.projects.list()).sort((a, b) => a.name.localeCompare(b.name));
    const collapsed = S.getPref('sidebarCollapsed', false);
    const activeProjects = projects.filter((p) => p.status !== 'Archived');
    const archived = projects.filter((p) => p.status === 'Archived');
    const switcher = `
      <label class="switcher" title="Switch project">
        <span class="sr-only">Switch project</span>
        <select class="input input-sm" data-switch-project>
          ${project ? '' : '<option value="">Open a project…</option>'}
          <optgroup label="Projects">${activeProjects.map((p) => `<option value="${p.id}" ${project && p.id === project.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</optgroup>
          ${archived.length ? `<optgroup label="Archived">${archived.map((p) => `<option value="${p.id}" ${project && p.id === project.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</optgroup>` : ''}
        </select>
      </label>`;

    app().innerHTML = `
      <div class="shell ${collapsed ? 'collapsed' : ''}">
        <aside class="sidebar" aria-label="Main navigation">
          <div class="sidebar-top">
            <a class="brand" href="#/projects" title="Personal Work Tracker" aria-label="Personal Work Tracker – Projects">${brandMark()}<span class="brand-name"><span>Personal</span> <span>Work Tracker</span></span></a>
          </div>
          ${project ? `
          <div class="sidebar-project" title="${esc(project.name)}">
            ${ui.projectLogo(project, 'md')}
            <div class="sidebar-project-text"><strong>${esc(project.name)}</strong>${ui.badge(project.status)}</div>
          </div>
          <nav class="nav-group">
            <p class="nav-title">Workspace</p>
            ${MODULES.map((m) => `<a href="#/project/${project.id}/${m.key}" class="nav-item ${active === m.key ? 'active' : ''}" title="${m.label}">${icon(m.icon, 18)}<span>${m.label}</span></a>`).join('')}
          </nav>` : ''}
          <nav class="nav-group">
            <p class="nav-title">Global</p>
            ${GLOBAL.map((g) => `<a href="#${g.path}" class="nav-item ${active === g.key ? 'active' : ''}" title="${g.label}">${icon(g.icon, 18)}<span>${g.label}</span></a>`).join('')}
          </nav>
          <div class="sidebar-bottom">
            <a href="#/projects" class="nav-item" title="Back to Projects">${icon('arrowLeft', 18)}<span>Back to Projects</span></a>
            <button class="nav-item collapse-btn" data-collapse title="Collapse sidebar">${icon('chevronLeft', 18)}<span>Collapse</span></button>
          </div>
        </aside>
        <div class="sidebar-overlay" data-close-sidebar></div>
        <div class="main">
          <header class="topbar">
            <button class="icon-btn menu-btn" data-open-sidebar aria-label="Open navigation">${icon('menu')}</button>
            ${project ? `<a class="topbar-project" href="#/project/${project.id}/overview">${ui.projectLogo(project, 'sm')}<strong>${esc(project.name)}</strong></a>` : ''}
            <nav class="breadcrumb" aria-label="Breadcrumb">
              ${crumbs.map((c, i) => (i < crumbs.length - 1 && c.href ? `<a href="${c.href}">${esc(c.label)}</a><span class="sep">${icon('chevronRight', 14)}</span>` : `<span class="${i === crumbs.length - 1 ? 'current' : ''}">${esc(c.label)}</span>${i < crumbs.length - 1 ? `<span class="sep">${icon('chevronRight', 14)}</span>` : ''}`)).join('')}
            </nav>
            <div class="topbar-right">
              ${switcher}
              ${await attendancePill()}
              ${themeButton()}
            </div>
          </header>
          ${storageBanner()}
          ${project && project.status === 'Archived' ? `<div class="banner banner-warning">${icon('archive', 18)}<span>This project is archived. You can still view and edit its records.</span><button class="btn btn-sm btn-secondary" data-restore-project>${icon('restore', 14)} Restore</button></div>` : ''}
          <main class="view" id="view" tabindex="-1"></main>
        </div>
      </div>`;

    const root = app();
    wireCommon(root);
    const shell = root.querySelector('.shell');
    root.querySelector('[data-collapse]').addEventListener('click', () => {
      shell.classList.toggle('collapsed');
      S.setPref('sidebarCollapsed', shell.classList.contains('collapsed'));
    });
    root.querySelector('[data-open-sidebar]').addEventListener('click', () => shell.classList.add('sidebar-open'));
    root.querySelector('[data-close-sidebar]').addEventListener('click', () => shell.classList.remove('sidebar-open'));
    root.querySelectorAll('.sidebar .nav-item[href]').forEach((a) => a.addEventListener('click', () => shell.classList.remove('sidebar-open')));
    root.querySelector('[data-switch-project]').addEventListener('change', (e) => {
      const id = e.target.value;
      if (!id) return;
      const mod = project && MODULES.some((m) => m.key === active) ? active : 'overview';
      OWT.router.navigate(`/project/${id}/${mod}`);
    });
    const restore = root.querySelector('[data-restore-project]');
    if (restore) restore.addEventListener('click', async () => {
      await OWT.data.projects.restore(project.id);
      ui.toast('Project restored.');
      OWT.router.refresh();
    });
    return document.getElementById('view');
  }

  async function renderWorkspace(project, moduleKey) {
    S.setPref('lastProjectId', project.id);
    return renderShell({
      project, active: moduleKey,
      crumbs: [{ label: 'Projects', href: '#/projects' }, { label: project.name, href: `#/project/${project.id}/overview` }, { label: moduleLabel(moduleKey) }],
    });
  }

  async function renderGlobal(key) {
    const g = GLOBAL.find((x) => x.key === key);
    const lastId = S.getPref('lastProjectId');
    const project = lastId ? await OWT.data.projects.get(lastId) : null;
    return renderShell({ project, active: key, crumbs: [{ label: 'Projects', href: '#/projects' }, { label: 'Global' }, { label: g.label }] });
  }

  /** Standard page header used by every module. */
  function pageHeader(title, subtitle = '', actions = '') {
    return `<div class="page-header">
      <div><h1 class="page-title">${esc(title)}</h1>${subtitle ? `<p class="page-subtitle">${subtitle}</p>` : ''}</div>
      <div class="page-actions">${actions}</div>
    </div>`;
  }

  return { MODULES, GLOBAL, moduleLabel, renderListingShell, renderWorkspace, renderGlobal, pageHeader, toggleTheme };
})();
