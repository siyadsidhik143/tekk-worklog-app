/**
 * project-settings.js — per-project settings: edit information & logo,
 * metadata, project backup, archive/restore and delete (with impact warning).
 */
OWT.modules = OWT.modules || {};

OWT.modules.settings = (() => {
  const U = OWT.utils;
  const ui = OWT.ui;
  const D = OWT.data;
  const icon = OWT.icon;
  const esc = U.escapeHtml;

  async function render(view, project) {
    view.innerHTML = ui.loading();
    const stats = await D.projects.stats(project.id);
    const archived = project.status === 'Archived';
    const draft = { logo: project.logo, icon: project.icon || 'folder' };
    const f = ui.form(OWT.projectsUI.projectFields(project), project);

    view.innerHTML = `
      ${OWT.layout.pageHeader('Project Settings', `Manage information for <strong>${esc(project.name)}</strong>.`)}
      <div class="settings-layout">
        <section class="card">
          <div class="card-head"><h2>Project information</h2></div>
          <div data-form></div>
          <div class="form-actions">
            <button class="btn btn-secondary" data-action="revert">Discard changes</button>
            <button class="btn btn-primary" data-action="save">${icon('check', 16)} Save changes</button>
          </div>
        </section>
        <aside class="settings-side">
          <section class="card">
            <div class="card-head"><h2>Details</h2></div>
            ${ui.details([
              { label: 'Project ID', value: `<span class="mono small">${esc(project.id)}</span>`, full: true },
              { label: 'Created', value: U.fmtDateTime(project.createdAt), full: true },
              { label: 'Last Updated', value: U.fmtDateTime(project.updatedAt), full: true },
              { label: 'Last Activity', value: U.fmtDateTime(project.lastActivityAt), full: true },
              { label: 'Records', value: `${stats.tasks} tickets · ${stats.workLogs} work logs · ${stats.notes} notes · ${stats.credentials} credentials`, full: true },
            ])}
            <button class="btn btn-secondary btn-block" data-action="export">${icon('download', 16)} Export project backup (JSON)</button>
          </section>
          <section class="card">
            <div class="card-head"><h2>${archived ? 'Restore project' : 'Archive project'}</h2></div>
            <p class="muted">${archived ? 'Restore this project to make it visible in the main project list again.' : 'Hide this project from the main list. All records are kept and can be restored at any time.'}</p>
            <button class="btn btn-secondary btn-block" data-action="${archived ? 'restore' : 'archive'}">${icon(archived ? 'restore' : 'archive', 16)} ${archived ? 'Restore project' : 'Archive project'}</button>
          </section>
          <section class="card danger-zone">
            <div class="card-head"><h2>${icon('alert', 18)} Danger zone</h2></div>
            <p class="muted">Deleting removes the project together with all of its work logs, tickets, notes, credentials, releases and activity history. This cannot be undone.</p>
            <button class="btn btn-danger btn-block" data-action="delete">${icon('trash', 16)} Delete project…</button>
          </section>
        </aside>
      </div>`;

    view.querySelector('[data-form]').appendChild(f.el);
    OWT.projectsUI.wireLogoPicker(f.el, draft);

    const save = async () => {
      if (f.setErrors(f.checkRequired())) return;
      try {
        await D.projects.update(project.id, { ...f.getValues(), logo: draft.logo, icon: draft.icon });
        ui.toast('Project settings saved.');
        OWT.router.refresh();
      } catch (err) {
        if (err.errors) f.setErrors(err.errors); else ui.error(err);
      }
    };
    f.el.addEventListener('submit', (e) => { e.preventDefault(); save(); });

    ui.delegate(view, {
      save,
      revert: () => OWT.router.refresh(),
      export: async () => {
        const data = await D.backup.exportProject(project.id);
        U.downloadFile(`${U.slug(project.name)}-backup-${U.todayStr()}.json`, JSON.stringify(data, null, 2), 'application/json');
        ui.toast('Project backup exported (credential secrets excluded).');
      },
      archive: async () => { if (await OWT.projectsUI.archive(project)) OWT.router.refresh(); },
      restore: async () => { if (await OWT.projectsUI.restore(project)) OWT.router.refresh(); },
      delete: async () => { if (await OWT.projectsUI.confirmDelete(project)) OWT.router.navigate('/projects'); },
    });
  }

  return { render };
})();
