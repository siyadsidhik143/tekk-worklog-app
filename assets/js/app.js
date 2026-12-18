/**
 * app.js — bootstrap: storage init, first-run sample data, routes, start.
 * Opening the app without a route shows the Project Listing; a refresh or a
 * direct link (e.g. #/project/<id>/tasks) reopens that exact page.
 */
(async () => {
  const { storage, secrets, seed, router, layout, ui } = OWT;

  // Another tab upgraded the database: this tab released its connection and must reload.
  window.addEventListener('owt:db-closed', () => {
    document.body.insertAdjacentHTML('afterbegin', `<div class="banner banner-warning db-closed-banner">${OWT.icon('refresh', 18)}<span>The app was updated in another tab. Reload this tab to keep working with your data.</span><button class="btn btn-primary btn-sm" onclick="location.reload()">Reload</button></div>`);
  });

  // Friendly global error reporting (never prints secret values).
  window.addEventListener('unhandledrejection', (e) => {
    console.error('[app] Unhandled error:', e.reason && e.reason.message);
    ui.error(e.reason, 'An unexpected error occurred.');
  });

  try {
    await storage.init();
    await secrets.loadMeta();
    const seeded = await seed.ensureInitialData();
    await OWT.data.migrateTicketStatuses(); // upgrade tickets saved with the previous status names
    if (seeded) setTimeout(() => ui.toast('Sample projects loaded. Edit or delete them any time.', 'info', 5000), 400);
  } catch (err) {
    console.error('[app] Initialisation failed:', err && err.message);
    document.getElementById('app').innerHTML = `<div class="fatal"><h1>Personal Work Tracker could not start</h1><p>${OWT.utils.escapeHtml(err && err.message)}</p><p>Try reloading the page. If the problem persists, your browser storage may be blocked or corrupted.</p></div>`;
    return;
  }

  const moduleKeys = layout.MODULES.map((m) => m.key);

  router.register('/projects', () => OWT.projectsUI.render());
  // A project link without a module opens its overview.
  router.register('/project/:projectId', ({ projectId }) => router.navigate(`/project/${projectId}/overview`, { replace: true }));

  router.register('/project/:projectId/:module', async ({ projectId, module }, nav) => {
    const project = await OWT.data.projects.get(projectId);
    if (!project) {
      if (storage.getPref('lastProjectId') === projectId) storage.setPref('lastProjectId', null);
      ui.toast('That project no longer exists.', 'warning');
      router.navigate('/projects', { replace: true });
      return;
    }
    if (!moduleKeys.includes(module)) { router.navigate(`/project/${projectId}/overview`, { replace: true }); return; }
    if (!nav.isCurrent()) return;
    const view = await layout.renderWorkspace(project, module);
    document.title = `${layout.moduleLabel(module)} · ${project.name} · ${OWT.constants.APP_NAME}`;
    await OWT.modules[module].render(view, project);
  });

  ['attendance', 'global-reports', 'data'].forEach((key) => {
    router.register(`/${key}`, async (_params, nav) => {
      if (!nav.isCurrent()) return;
      const view = await layout.renderGlobal(key);
      document.title = `${layout.GLOBAL.find((g) => g.key === key).label} · ${OWT.constants.APP_NAME}`;
      await OWT.globalModules[key].render(view);
    });
  });

  // Reset the title when returning to the listing.
  window.addEventListener('hashchange', () => { if (router.current() === '/projects') document.title = OWT.constants.APP_NAME; });

  // Keep the current page on refresh / direct URL; default to the Project Listing.
  router.start({ initial: location.hash.replace(/^#/, '') ? null : '/projects' });
})();
