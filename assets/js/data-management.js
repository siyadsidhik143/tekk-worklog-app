/**
 * data-management.js — global Data & Backup page:
 * JSON backup/restore (validated, duplicate handling), CSV exports,
 * notes export, storage status, sample data and full reset.
 */
OWT.globalModules = OWT.globalModules || {};

OWT.globalModules.data = (() => {
  const U = OWT.utils;
  const ui = OWT.ui;
  const D = OWT.data;
  const S = OWT.storage;
  const icon = OWT.icon;

  const LABELS = {
    projects: 'Projects', workLogs: 'Work logs', tasks: 'My Tickets', taskHistory: 'Ticket history', notes: 'Notes', credentials: 'Credentials (metadata)',
    releases: 'Releases', attendance: 'Attendance', activity: 'Activity timeline', documentCategories: 'Document categories', documentFolders: 'Document folders', documents: 'Documents',
  };
  const isZip = async (file) => /\.zip$/i.test(file.name) || (await file.slice(0, 2).text()) === 'PK';
  const MAX_JSON = 50 * 1024 * 1024;
  const MAX_ZIP = 4 * 1024 * 1024 * 1024 - 1;

  /** Full backup: backup.json + every document file (files/<ref>) and thumbnail (thumbs/<ref>). */
  async function exportFullBackup() {
    const data = await D.backup.exportAll();
    const docs = data.data.documents || [];
    const bytes = U.sum(docs, (d) => d.size);
    const ok = await ui.confirm({
      title: 'Export full backup (.zip)?',
      message: `The archive will contain all data plus ${docs.length} document file(s), about ${OWT.fileTypes.formatSize(bytes)} in total.`,
      details: '<p class="muted">Credential secrets are never included. Large archives can take a moment to prepare.</p>',
      confirmText: 'Export',
    });
    if (!ok) return;
    data.includesFiles = true;
    const entries = [{ name: 'backup.json', data: JSON.stringify(data, null, 2) }];
    let missing = 0;
    for (const d of docs) {
      const blob = await OWT.fileStore.get(d.storage && d.storage.ref);
      if (blob) entries.push({ name: `files/${d.storage.ref}`, data: blob, date: new Date(d.updatedAt) });
      else missing++;
      const thumb = await OWT.fileStore.getThumb(d.thumbnailRef);
      if (thumb) entries.push({ name: `thumbs/${d.thumbnailRef}`, data: thumb });
    }
    ui.toast('Preparing the backup archive…', 'info', 2500);
    try {
      const zip = await OWT.zip.create(entries);
      U.downloadFile(`personal-work-tracker-full-backup-${U.todayStr()}.zip`, zip, 'application/zip');
      S.setPref('lastBackupAt', U.nowIso());
      ui.toast(`Full backup exported (${OWT.fileTypes.formatSize(zip.size)})${missing ? ` — ${missing} document file(s) were not available` : ''}.`, missing ? 'warning' : 'success', 5000);
    } catch (e) { ui.error(e, 'Could not create the backup archive.'); }
  }

  /** After a .zip import: write the files of imported documents that aren't stored yet. */
  async function restoreFiles(zipBlob, entries, docs) {
    const byName = new Map(entries.map((e) => [e.name, e]));
    let restored = 0; let missing = 0;
    for (const d of docs || []) {
      const ref = d.storage && d.storage.ref;
      if (!ref) { missing++; continue; }
      if (!(await OWT.fileStore.exists(ref))) {
        const e = byName.get(`files/${ref}`);
        if (!e) { missing++; continue; }
        await OWT.fileStore.put(await OWT.zip.extract(zipBlob, e, d.mimeType), ref);
        restored++;
      }
      const te = d.thumbnailRef && byName.get(`thumbs/${d.thumbnailRef}`);
      if (te && !(await OWT.fileStore.getThumb(d.thumbnailRef))) await OWT.fileStore.putThumb(await OWT.zip.extract(zipBlob, te, 'image/webp'), d.thumbnailRef);
    }
    return { restored, missing };
  }

  async function exportBackup() {
    const data = await D.backup.exportAll();
    U.downloadFile(`personal-work-tracker-backup-${U.todayStr()}.json`, JSON.stringify(data, null, 2), 'application/json');
    S.setPref('lastBackupAt', U.nowIso());
    ui.toast('Backup exported. Credential secrets were excluded.');
  }

  async function importBackup(file, onDone) {
    if (!file) return;
    const zipped = await isZip(file);
    if (file.size > (zipped ? MAX_ZIP : MAX_JSON)) { ui.toast(`Backup file is too large (max ${zipped ? '4 GB' : '50 MB'}).`, 'error'); return; }
    let text; let zipEntries = null;
    try {
      if (zipped) {
        zipEntries = await OWT.zip.list(file);
        const manifest = zipEntries.find((e) => e.name === 'backup.json');
        if (!manifest) { ui.toast('This .zip is not a Work Tracker full backup (backup.json is missing).', 'error', 6000); return; }
        text = await (await OWT.zip.extract(file, manifest, 'application/json')).text();
      } else text = await U.readFileAsText(file);
    } catch (e) { ui.toast((e && e.message) || 'Could not read the file.', 'error'); return; }
    const analysis = await D.backup.analyze(text, 'merge');
    if (!analysis.ok) { ui.toast(analysis.error, 'error', 6000); return; }

    const rows = Object.entries(analysis.report).map(([store, r]) => `<tr><td>${LABELS[store]}</td><td class="num">${r.valid}</td><td class="num">${r.invalid + r.orphaned}</td><td class="num">${r.duplicateInFile}</td></tr>`).join('');
    const body = ui.h(`<div>
      <p>Backup from <strong>${analysis.exportedAt ? U.fmtDateTime(analysis.exportedAt) : 'unknown date'}</strong>${analysis.scope === 'project' ? ' (single project)' : ''}.</p>
      <div class="table-wrap"><table class="table compact"><thead><tr><th>Data</th><th class="num">Valid</th><th class="num">Rejected</th><th class="num">Duplicate IDs in file</th></tr></thead><tbody>${rows}</tbody></table></div>
      <p class="muted small">Rejected records failed validation or reference a project that does not exist. They will not be imported.</p>
      ${(analysis.report.documents || {}).valid ? (zipped
        ? `<p class="muted small">${icon('files', 13)} Document files are included in this archive and will be restored.</p>`
        : `<div class="banner banner-warning compact">${icon('alert', 16)}<span>This JSON backup has the details of ${analysis.report.documents.valid} document(s) but not their files. Import a full (.zip) backup to restore the files.</span></div>`) : ''}
      <div class="form-grid">
        <label class="field span-2"><span class="field-label">Import mode</span>
          <select class="input" data-mode>
            <option value="merge">Merge with existing data</option>
            <option value="replace">Replace ALL existing data</option>
          </select></label>
        <label class="field span-2" data-dup-wrap><span class="field-label">When a record already exists (same ID, or same attendance date)</span>
          <select class="input" data-dup>
            <option value="skip">Keep existing record (skip)</option>
            <option value="overwrite">Overwrite with backup record</option>
          </select></label>
      </div>
      <div class="banner banner-warning compact hidden" data-replace-warn>${icon('alert', 16)}<span>Replace deletes every project, record and stored secret currently in this browser before importing.</span></div>
    </div>`);
    const modeSel = body.querySelector('[data-mode]');
    modeSel.addEventListener('change', () => {
      const replace = modeSel.value === 'replace';
      body.querySelector('[data-dup-wrap]').classList.toggle('hidden', replace);
      body.querySelector('[data-replace-warn]').classList.toggle('hidden', !replace);
    });

    ui.modal({
      title: 'Import backup', body, size: 'md',
      actions: [
        { label: 'Cancel', onClick: (m) => m.close() },
        { label: 'Import', variant: 'primary', icon: 'upload', onClick: async (m, btn) => {
          const mode = modeSel.value;
          let a = analysis;
          if (mode === 'replace') {
            const ok = await ui.confirm({ title: 'Replace all data?', message: 'All current data will be permanently replaced by the backup.', confirmText: 'Replace', danger: true, requireText: 'REPLACE' });
            if (!ok) return;
            a = await D.backup.analyze(text, 'replace');
          }
          btn.disabled = true;
          try {
            const res = await D.backup.apply(a, { mode, onDuplicate: body.querySelector('[data-dup]').value });
            const files = zipped ? await restoreFiles(file, zipEntries, res.importedDocuments) : null;
            delete res.importedDocuments;
            const imported = U.sum(Object.values(res), (r) => r.imported);
            const skipped = U.sum(Object.values(res), (r) => r.skipped);
            m.close();
            ui.toast(`Import complete: ${imported} record(s) imported${skipped ? `, ${skipped} skipped` : ''}${files ? `, ${files.restored} file(s) restored${files.missing ? ` (${files.missing} missing from the archive)` : ''}` : ''}.`, files && files.missing ? 'warning' : 'success', 6000);
            onDone();
          } catch (e) {
            btn.disabled = false;
            ui.error(e, 'Import failed.');
          }
        } },
      ],
    });
  }

  async function exportAllCsv(kind) {
    const projects = await D.projects.list();
    const name = Object.fromEntries(projects.map((p) => [p.id, p.name]));
    let rows; let cols;
    if (kind === 'worklogs') {
      rows = U.sortBy(await D.workLogs.listAll(), (l) => l.date);
      cols = [['Date', (l) => l.date], ['Project', (l) => name[l.projectId]], ['Module', (l) => l.module], ['Ticket ID', (l) => l.ticketId], ['Title', (l) => l.title],
        ['Category', (l) => l.category], ['Description', (l) => l.description], ['Implementation', (l) => l.implementation], ['Start', (l) => l.startTime], ['End', (l) => l.endTime],
        ['Hours', (l) => U.minToHours(l.timeSpentMinutes)], ['Status', (l) => l.status], ['Environment', (l) => l.environment], ['Branch', (l) => l.branch], ['PR URL', (l) => l.prUrl], ['Notes', (l) => l.notes]];
    } else if (kind === 'tasks') {
      rows = U.sortBy(await D.tasks.listAll(), (t) => name[t.projectId] + t.ticketId);
      cols = [['Project', (t) => name[t.projectId]], ['Ticket ID', (t) => t.ticketId], ['Title', (t) => t.title], ['Module', (t) => t.module], ['Type', (t) => t.type],
        ['Priority', (t) => t.priority], ['Status', (t) => t.status], ['Assigned', (t) => t.assignedDate], ['Due', (t) => t.dueDate], ['Completed', (t) => t.completionDate],
        ['Branch', (t) => t.branch], ['Commit SHA', (t) => t.commitSha], ['PR URL', (t) => t.prUrl], ['Description', (t) => t.description]];
    } else if (kind === 'releases') {
      rows = U.sortBy(await D.releases.listAll(), (r) => r.releaseDate);
      cols = [['Release Date', (r) => r.releaseDate], ['Project', (r) => name[r.projectId]], ['Release Name', (r) => r.name], ['Version', (r) => r.version], ['Module', (r) => r.module],
        ['Ticket ID', (r) => r.ticketId], ['Environment', (r) => r.environment], ['Status', (r) => r.status], ['Branch', (r) => r.branch], ['Commit SHA', (r) => r.commitSha],
        ['PR URL', (r) => r.prUrl], ['Verification Notes', (r) => r.verificationNotes], ['Release Notes', (r) => r.releaseNotes]];
    } else if (kind === 'attendance') {
      const logs = await D.workLogs.listAll();
      const byDate = {};
      logs.forEach((l) => { byDate[l.date] = (byDate[l.date] || 0) + (l.timeSpentMinutes || 0); });
      OWT.globalModules.attendance.exportCsv(await D.attendance.list(), byDate);
      return;
    }
    const csv = U.toCSV(rows, cols.map(([label, get]) => ({ label, get })));
    U.downloadFile(`all-projects-${kind === 'tasks' ? 'my-tickets' : kind}-${U.todayStr()}.csv`, csv, 'text/csv');
    ui.toast(`Exported ${rows.length} row(s).`);
  }

  async function exportAllNotes(format) {
    const projects = await D.projects.list();
    const notes = await D.notes.listAll();
    if (!notes.length) { ui.toast('There are no notes to export.', 'warning'); return; }
    const parts = projects.map((p) => {
      const pn = notes.filter((n) => n.projectId === p.id);
      if (!pn.length) return '';
      return `# Project: ${p.name}\n\n${pn.map((n) => OWT.modules.notepad.noteToMarkdown(n).replace(/^(#{1,5}) /gm, '#$1 ')).join('\n\n---\n\n')}`;
    }).filter(Boolean).join('\n\n\n');
    const text = format === 'md' ? parts : parts.replace(/^#{1,6}\s+/gm, '').replace(/\*\*([^*]+)\*\*/g, '$1');
    U.downloadFile(`all-notes-${U.todayStr()}.${format}`, text, format === 'md' ? 'text/markdown' : 'text/plain');
    ui.toast(`Exported ${notes.length} note(s).`);
  }

  async function render(view) {
    view.innerHTML = ui.loading();
    const counts = {};
    for (const s of D.backup.STORES) counts[s] = await S.count(s);
    await OWT.secrets.loadMeta();
    const lastBackup = S.getPref('lastBackupAt');
    const hasProjects = counts.projects > 0;

    view.innerHTML = `
      ${OWT.layout.pageHeader('Data & Backup', 'Backup, restore, export and maintenance for all application data.')}
      <div class="grid-2">
        <section class="card">
          <div class="card-head"><h2>${icon('hardDrive', 18)} Storage status</h2></div>
          <ul class="kv">
            <li><span>Storage engine</span><strong>${S.isFallback ? `<span class="text-danger">In-memory fallback</span>` : 'IndexedDB (persistent)'}</strong></li>
            <li><span>Credential secrets</span><strong>${OWT.secrets.mode() === 'encrypted' ? 'Encrypted vault (AES-GCM)' : 'Session only (not persisted)'}</strong></li>
            <li><span>Last backup</span><strong>${lastBackup ? U.fmtDateTime(lastBackup) : 'Never'}</strong></li>
            ${Object.entries(counts).map(([k, v]) => `<li><span>${LABELS[k]}</span><strong>${v}</strong></li>`).join('')}
          </ul>
        </section>
        <section class="card">
          <div class="card-head"><h2>${icon('download', 18)} JSON backup & restore</h2></div>
          <p class="muted">The <strong>JSON backup</strong> contains every project, work log, ticket, note, release, attendance record, the activity history and document details. The <strong>full backup (.zip)</strong> also includes the document files. <strong>Credential secrets are never included.</strong></p>
          <div class="btn-row">
            <button class="btn btn-primary" data-action="backup">${icon('download', 16)} Export JSON backup</button>
            <button class="btn btn-secondary" data-action="backup-full">${icon('fileArchive', 16)} Export full backup (.zip)</button>
            <label class="btn btn-secondary">${icon('upload', 16)} Import backup…<input type="file" accept=".json,application/json,.zip,application/zip" data-import hidden /></label>
          </div>
          <p class="muted small">Imports are validated record-by-record. You can merge (skipping or overwriting duplicate IDs) or replace everything.</p>
        </section>
      </div>
      <div class="grid-2">
        <section class="card">
          <div class="card-head"><h2>${icon('file', 18)} CSV & notes exports (all projects)</h2></div>
          <div class="btn-grid">
            <button class="btn btn-secondary" data-action="csv" data-kind="worklogs">${icon('worklog', 16)} Work logs CSV</button>
            <button class="btn btn-secondary" data-action="csv" data-kind="tasks">${icon('tasks', 16)} My Tickets CSV</button>
            <button class="btn btn-secondary" data-action="csv" data-kind="releases">${icon('rocket', 16)} Releases CSV</button>
            <button class="btn btn-secondary" data-action="csv" data-kind="attendance">${icon('calendar', 16)} Attendance CSV</button>
            <button class="btn btn-secondary" data-action="notes" data-format="md">${icon('notepad', 16)} All notes (Markdown)</button>
            <button class="btn btn-secondary" data-action="notes" data-format="txt">${icon('notepad', 16)} All notes (TXT)</button>
          </div>
          <p class="muted small">Project-specific exports are also available inside each module.</p>
        </section>
        <section class="card">
          <div class="card-head"><h2>${icon('settings', 18)} Preferences & maintenance</h2></div>
          <div class="btn-row">
            <button class="btn btn-secondary" data-action="theme">${icon('moon', 16)} Toggle light/dark theme</button>
            <button class="btn btn-secondary" data-action="sample" ${hasProjects ? 'disabled title="Available only when there are no projects"' : ''}>${icon('sparkles', 16)} Load sample data</button>
          </div>
          <div class="danger-zone inner">
            <h3>${icon('alert', 16)} Reset application data</h3>
            <p class="muted">Permanently deletes all projects, records, attendance, stored secrets and preferences (except theme) from this browser. Export a backup first.</p>
            <button class="btn btn-danger" data-action="reset">${icon('trash', 16)} Reset all data…</button>
          </div>
        </section>
      </div>`;

    view.querySelector('[data-import]').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; importBackup(f, () => OWT.router.refresh()); });
    ui.delegate(view, {
      backup: exportBackup,
      'backup-full': exportFullBackup,
      csv: (el) => exportAllCsv(el.dataset.kind),
      notes: (el) => exportAllNotes(el.dataset.format),
      theme: () => OWT.layout.toggleTheme(),
      sample: async () => {
        await OWT.seed.load();
        ui.toast('Sample data loaded.');
        OWT.router.navigate('/projects');
      },
      reset: async () => {
        const ok = await ui.confirm({
          title: 'Reset all application data?',
          message: `This permanently deletes ${counts.projects} project(s), ${counts.workLogs} work log(s), ${counts.tasks} ticket(s), ${counts.notes} note(s), ${counts.releases} release(s), ${counts.attendance} attendance record(s) and all stored secrets.`,
          details: '<p class="muted">This cannot be undone. Export a backup first if you might need this data.</p>',
          confirmText: 'Reset everything', danger: true, requireText: 'RESET',
        });
        if (!ok) return;
        await D.resetAll();
        await S.put('meta', { id: 'seeded', at: U.nowIso() }); // don't auto-reseed after a deliberate reset
        ui.toast('All application data has been reset.');
        OWT.router.navigate('/projects');
      },
    });
  }

  return { render };
})();
