/**
 * documents.js — Project Documents (per-project file library, File Explorer style).
 *
 * Layout: toolbar (Upload, New folder, actions on the selection, Search) · address bar
 * (Back, Up, path) · folder tree with Quick access (Pinned, Favourites, Recent) · details
 * list (Name, Date modified, Type, Size; click headers to sort) · status bar.
 * Click selects (Ctrl/Shift for several), double-click or the name opens, right-click
 * shows actions; Enter / F2 / Delete / Backspace keyboard shortcuts. Drag files onto the
 * list or onto a folder to upload. Uploads, duplicates and previews are handled below.
 *
 * Data access goes through OWT.data.documents / docFolders / docCategories; file
 * contents through OWT.fileStore — the UI never touches IndexedDB directly.
 */
OWT.modules = OWT.modules || {};

OWT.modules.documents = (() => {
  const U = OWT.utils;
  const ui = OWT.ui;
  const C = OWT.constants;
  const D = OWT.data;
  const FT = OWT.fileTypes;
  const icon = OWT.icon;
  const esc = U.escapeHtml;
  const size = FT.formatSize;

  const SORT_KEYS = ['name', 'updatedAt', 'type', 'size'];
  const QUICK = { pinned: ['Pinned', 'pin'], favourites: ['Favourites', 'star'], recent: ['Recent', 'clock'] };

  const fresh = () => ({ q: '', sort: { key: 'name', dir: 'asc' }, scope: 'folder', folderId: null });
  let state = fresh();
  let stateProject = null;
  OWT.pageState.track('documents', () => (stateProject ? { projectId: stateProject, state } : null));

  const selected = new Set(); // item keys: "d:<docId>" or "f:<folderId>"
  const thumbUrls = new Map(); // thumbnailRef → object URL (revoked when leaving the page)
  const typeInfo = (d) => FT.groupOf(d.extension);
  function fileIcon(d, sz = 22) {
    const g = typeInfo(d);
    return `<span class="doc-icon tone-${g.tone}">${icon(g.icon, sz)}</span>`;
  }

  /* ================================================================
   * Upload manager (shared panel, sequential queue)
   * ================================================================ */
  const uploads = { items: [], running: false, panel: null, collapsed: false, onDone: null, dupChoice: null };

  function drawPanel() {
    if (!uploads.items.length) { if (uploads.panel) { uploads.panel.remove(); uploads.panel = null; } return; }
    if (!uploads.panel) {
      uploads.panel = ui.h('<section class="upload-panel" aria-live="polite" aria-label="Uploads"></section>');
      document.body.appendChild(uploads.panel);
      uploads.panel.addEventListener('click', (e) => {
        const b = e.target.closest('[data-up]');
        if (!b) return;
        if (b.dataset.up === 'toggle') { uploads.collapsed = !uploads.collapsed; drawPanel(); }
        if (b.dataset.up === 'close') { uploads.items = []; drawPanel(); }
      });
    }
    const done = uploads.items.filter((i) => ['done', 'failed', 'skipped'].includes(i.status));
    const ok = uploads.items.filter((i) => i.status === 'done').length;
    const failed = uploads.items.filter((i) => i.status === 'failed').length;
    const finished = done.length === uploads.items.length;
    const title = finished
      ? `${ok} uploaded${failed ? ` · ${failed} failed` : ''}${uploads.items.length - ok - failed ? ` · ${uploads.items.length - ok - failed} skipped` : ''}`
      : `Uploading ${Math.min(done.length + 1, uploads.items.length)} of ${uploads.items.length}`;
    const label = { queued: 'Waiting…', reading: 'Reading…', checking: 'Checking…', saving: 'Saving…', done: 'Uploaded', failed: 'Failed', skipped: 'Skipped' };
    uploads.panel.className = `upload-panel ${uploads.collapsed ? 'collapsed' : ''} ${finished ? (failed ? 'has-errors' : 'complete') : ''}`;
    uploads.panel.innerHTML = `
      <header>
        ${icon(finished ? (failed ? 'alert' : 'checkCircle') : 'uploadCloud', 18)}
        <strong>${esc(title)}</strong>
        <button class="icon-btn" data-up="toggle" aria-label="${uploads.collapsed ? 'Expand' : 'Collapse'} uploads">${icon('chevronDown', 16, uploads.collapsed ? 'flip' : '')}</button>
        ${finished ? `<button class="icon-btn" data-up="close" aria-label="Close uploads">${icon('x', 16)}</button>` : ''}
      </header>
      <ul>${uploads.items.map((i) => `
        <li class="up-item st-${i.status}">
          <div class="up-row"><span class="up-name" title="${esc(i.file.name)}">${esc(i.file.name)}</span><span class="up-size">${size(i.file.size)}</span></div>
          <div class="up-bar"><span style="width:${Math.round((i.status === 'done' ? 1 : i.progress) * 100)}%"></span></div>
          <div class="up-status">${esc(i.error || i.note || label[i.status])}</div>
        </li>`).join('')}</ul>`;
  }

  /** Asks how to handle a duplicate. Resolves 'keep' | 'replace' | 'skip'. */
  function askDuplicate(file, dup) {
    if (uploads.dupChoice) {
      const v = uploads.dupChoice.value; // "replace" only applies to same-name duplicates
      return Promise.resolve(v === 'replace' && !dup.sameName ? 'keep' : v);
    }
    return new Promise((resolve) => {
      let choice = 'skip';
      const msg = dup.sameName
        ? `A document named "${dup.sameName.name}" already exists in this folder.${dup.sameContent && dup.sameContent.id === dup.sameName.id ? ' Its content is identical.' : ''}`
        : `An identical file already exists as "${dup.sameContent.name}".`;
      const body = ui.h(`<div class="confirm-body"><div class="confirm-icon">${icon('files', 24)}</div><div>
        <p><strong>${esc(file.name)}</strong></p><p>${esc(msg)}</p>
        <label class="checkbox"><input type="checkbox" data-all /> <span>Do this for the remaining duplicates</span></label></div></div>`);
      const pick = (v) => (m) => { choice = v; if (body.querySelector('[data-all]').checked) uploads.dupChoice = { value: v, sameName: !!dup.sameName }; m.close(); };
      const actions = [{ label: 'Skip', onClick: pick('skip') }, { label: dup.sameName ? 'Keep both' : 'Upload anyway', variant: dup.sameName ? 'secondary' : 'primary', onClick: pick('keep') }];
      if (dup.sameName) actions.push({ label: 'Replace', variant: 'primary', onClick: pick('replace') });
      ui.modal({ title: 'Duplicate file', body, size: 'sm', actions, onClose: () => resolve(choice) });
    });
  }

  async function runQueue() {
    if (uploads.running) return;
    uploads.running = true;
    let persistAsked = false;
    for (const item of uploads.items) {
      if (item.status !== 'queued') continue;
      const setP = (status, p) => { item.status = status; if (p != null) item.progress = p; drawPanel(); };
      try {
        setP('checking', 0);
        const check = await FT.validate(item.file, C.DOCUMENTS.MAX_FILE_SIZE);
        if (!check.ok) throw new Error(check.error);
        setP('reading', 0.05);
        const { hash } = await D.documents.prepare(item.file, (p) => setP('reading', p));
        const dup = await D.documents.findDuplicates(item.projectId, item.file.name, item.folderId, hash);
        let replaceId = null; let name = item.file.name;
        if (dup.sameName || dup.sameContent) {
          const c = await askDuplicate(item.file, dup);
          if (c === 'skip') { item.status = 'skipped'; item.note = 'Skipped (duplicate)'; drawPanel(); continue; }
          if (c === 'replace' && dup.sameName) replaceId = dup.sameName.id;
          else if (dup.sameName) name = await D.documents.uniqueName(item.projectId, item.folderId, item.file.name);
        }
        setP('saving', 0.75);
        await D.documents.upload(item.projectId, item.file, { ...item.opts, folderId: item.folderId, hash, name, replaceId, onProgress: (p) => setP('saving', Math.max(0.75, p)) });
        item.status = 'done'; item.note = replaceId ? 'Replaced existing file' : (name !== item.file.name ? `Saved as "${name}"` : '');
        if (!persistAsked) { persistAsked = true; OWT.fileStore.requestPersistence(); }
      } catch (err) {
        item.status = 'failed';
        item.error = (err && err.message) || 'Upload failed.';
      }
      drawPanel();
      if (uploads.onDone) uploads.onDone(false);
    }
    uploads.running = false;
    uploads.dupChoice = null;
    const ok = uploads.items.filter((i) => i.status === 'done').length;
    const failed = uploads.items.filter((i) => i.status === 'failed').length;
    if (ok) ui.toast(`${ok} file${ok === 1 ? '' : 's'} uploaded.`);
    if (failed) ui.toast(`${failed} file${failed === 1 ? '' : 's'} failed to upload — see the upload panel.`, 'error', 6000);
    if (uploads.onDone) uploads.onDone(true);
  }

  /** Uploads straight into the target folder; invalid files are reported in the upload panel. */
  function startUpload(project, fileList, folderId, onDone) {
    const files = [...fileList].filter((f) => f && f.name);
    if (!files.length) return;
    if (!uploads.running) uploads.items = uploads.items.filter((i) => !['done', 'failed', 'skipped'].includes(i.status));
    files.forEach((file) => uploads.items.push({ file, projectId: project.id, folderId, opts: {}, status: 'queued', progress: 0 }));
    uploads.collapsed = false;
    uploads.onDone = onDone;
    drawPanel();
    runQueue();
  }

  /* ================================================================
   * Previews
   * ================================================================ */
  function parseCsv(text, maxRows) {
    const rows = []; let row = []; let cell = ''; let q = false;
    for (let i = 0; i < text.length && rows.length < maxRows; i++) {
      const ch = text[i];
      if (q) {
        if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch;
      } else if (ch === '"') q = true;
      else if (ch === ',') { row.push(cell); cell = ''; }
      else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
      else cell += ch;
    }
    if ((cell || row.length) && rows.length < maxRows) { row.push(cell); rows.push(row); }
    return rows;
  }

  async function renderPreview(stage, doc, blob, urls) {
    const type = FT.get(doc.extension) || { preview: 'none' };
    const limit = C.DOCUMENTS.TEXT_PREVIEW_LIMIT;
    const truncNote = blob.size > limit ? `<p class="pv-note">${icon('info', 14)} Showing the first ${size(limit)} of ${size(blob.size)}. Download the file to see everything.</p>` : '';
    const objUrl = () => { const u = URL.createObjectURL(blob); urls.push(u); return u; };
    switch (type.preview) {
      case 'image': {
        stage.innerHTML = `<div class="pv-image fit" data-pv-image><img src="${objUrl()}" alt="${esc(doc.name)}" /></div>`;
        return [{ label: 'Fit', act: () => stage.querySelector('[data-pv-image]').classList.add('fit'), active: true }, { label: 'Actual size', act: () => stage.querySelector('[data-pv-image]').classList.remove('fit') }];
      }
      case 'pdf':
        stage.innerHTML = `<iframe class="pv-pdf" src="${objUrl()}" title="${esc(doc.name)}"></iframe>`;
        return [];
      case 'text': {
        const text = await blob.slice(0, limit).text();
        stage.innerHTML = `${truncNote}<pre class="pv-text"></pre>`;
        stage.querySelector('pre').textContent = text || '(empty file)';
        return [];
      }
      case 'markdown': {
        const text = await blob.slice(0, limit).text();
        stage.innerHTML = `${truncNote}<div class="pv-md md">${ui.renderMarkdown(text)}</div><pre class="pv-text hidden"></pre>`;
        stage.querySelector('pre').textContent = text;
        const show = (raw) => { stage.querySelector('.pv-md').classList.toggle('hidden', raw); stage.querySelector('pre').classList.toggle('hidden', !raw); };
        return [{ label: 'Rendered', act: () => show(false), active: true }, { label: 'Raw', act: () => show(true) }];
      }
      case 'csv': {
        const text = await blob.slice(0, limit).text();
        const rows = parseCsv(text, C.DOCUMENTS.CSV_PREVIEW_ROWS + 1);
        if (!rows.length) { stage.innerHTML = '<p class="pv-note">The file has no rows.</p>'; return []; }
        const [head, ...body] = rows;
        const cut = body.length > C.DOCUMENTS.CSV_PREVIEW_ROWS || blob.size > limit;
        stage.innerHTML = `${cut ? `<p class="pv-note">${icon('info', 14)} Showing the first ${Math.min(body.length, C.DOCUMENTS.CSV_PREVIEW_ROWS)} rows.</p>` : ''}
          <div class="pv-table"><table class="table compact"><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead>
          <tbody>${body.slice(0, C.DOCUMENTS.CSV_PREVIEW_ROWS).map((r) => `<tr>${head.map((_, i) => `<td>${esc(r[i] ?? '')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
        return [];
      }
      case 'zip': {
        try {
          const entries = (await OWT.zip.list(blob)).filter((e) => !e.dir);
          stage.innerHTML = `<p class="pv-note">${icon('fileArchive', 14)} ${entries.length} file(s) in this archive · ${size(U.sum(entries, (e) => e.size))} uncompressed. Contents are listed, not extracted.</p>
            <div class="pv-table"><table class="table compact"><thead><tr><th>Name</th><th class="num">Size</th><th class="num">Compressed</th></tr></thead>
            <tbody>${entries.slice(0, 1000).map((e) => `<tr><td>${esc(e.name)}</td><td class="num">${size(e.size)}</td><td class="num">${size(e.compressedSize)}</td></tr>`).join('')}</tbody></table></div>`;
        } catch (e) {
          stage.innerHTML = `<div class="pv-none">${icon('alert', 36)}<p>${esc(e.message)}</p></div>`;
        }
        return [];
      }
      default:
        stage.innerHTML = `<div class="pv-none">${fileIcon(doc, 40)}<h3>Preview isn't available for .${esc(doc.extension)} files</h3>
          <p>Browsers can't display ${esc(typeInfo(doc).label)} files offline. Download the file to open it in its application.</p>
          <button class="btn btn-primary" data-pv-download>${icon('download', 16)} Download</button></div>`;
        return [];
    }
  }

  /* ================================================================
   * Page — Windows File Explorer–style layout
   *   toolbar (upload, new folder, actions on the selection, search)
   *   address bar (back, up, path) · folder tree + Quick access · details list · status bar
   * ================================================================ */
  async function render(view, project) {
    if (stateProject !== project.id) {
      state = OWT.pageState.restore('documents', project.id, fresh());
      if (!SORT_KEYS.includes(state.sort && state.sort.key)) state.sort = fresh().sort;
      if (state.scope !== 'folder' && !QUICK[state.scope]) state.scope = 'folder';
      stateProject = project.id; selected.clear();
    }
    const fileInput = ui.h(`<input type="file" multiple hidden accept="${FT.acceptAttr()}" />`);
    let docs = []; let folders = []; let usage = null;
    let items = []; let anchorKey = null;
    const history = [];

    view.innerHTML = `
      ${OWT.layout.pageHeader('Project Documents', `Files and folders for <strong>${esc(project.name)}</strong>. Drag files here to upload.`)}
      <div class="explorer">
        <div class="ex-toolbar" role="toolbar" aria-label="File actions">
          <button class="ex-btn primary" data-action="upload" title="Upload files">${icon('upload', 16)}<span>Upload</span></button>
          <button class="ex-btn" data-action="new-folder" title="New folder">${icon('folderPlus', 16)}<span>New folder</span></button>
          <span class="ex-sep" aria-hidden="true"></span>
          <button class="ex-btn" data-action="open" data-needs="one" title="Open (Enter)">${icon('eye', 16)}<span>Open</span></button>
          <button class="ex-btn" data-action="download" data-needs="any" title="Download">${icon('download', 16)}<span>Download</span></button>
          <button class="ex-btn" data-action="rename" data-needs="one" title="Rename (F2)">${icon('edit', 16)}<span>Rename</span></button>
          <button class="ex-btn" data-action="move" data-needs="files" title="Move to folder">${icon('folderMove', 16)}<span>Move</span></button>
          <button class="ex-btn danger" data-action="delete" data-needs="any" title="Delete (Del)">${icon('trash', 16)}<span>Delete</span></button>
          <div class="search-box ex-search">${icon('search', 15)}<input class="input" type="search" data-search placeholder="Search" value="${esc(state.q)}" aria-label="Search documents" /></div>
        </div>
        <div class="ex-address">
          <button class="icon-btn" data-action="back" title="Back" aria-label="Back">${icon('arrowLeft', 17)}</button>
          <button class="icon-btn" data-action="up" title="Up one level (Backspace)" aria-label="Up one level">${icon('chevronDown', 17, 'flip')}</button>
          <nav class="ex-path" data-path aria-label="Current location"></nav>
          <select class="input ex-jump" data-jump aria-label="Go to folder"></select>
        </div>
        <div class="ex-body">
          <aside class="ex-tree" data-tree aria-label="Folders"></aside>
          <section class="ex-main" data-drop tabindex="0" aria-label="Files and folders">
            <table class="ex-table">
              <thead><tr data-head></tr></thead>
              <tbody data-rows></tbody>
            </table>
            <div class="ex-empty" data-empty hidden></div>
            <div class="drop-overlay" aria-hidden="true"><div>${icon('uploadCloud', 40)}<strong>Drop files to upload</strong><span data-drop-target></span></div></div>
          </section>
        </div>
        <footer class="ex-status" data-status></footer>
      </div>`;
    view.appendChild(fileInput);

    const $ = (sel) => view.querySelector(sel);
    const main = $('[data-drop]');
    const folderIds = () => new Set(folders.map((f) => f.id));
    const folderOf = (d) => (d.folderId && folderIds().has(d.folderId) ? d.folderId : null);
    const folderById = (id) => folders.find((f) => f.id === id);
    const pathNames = (fid) => D.docFolders.pathOf(folders, fid).map((f) => f.name);
    const locationLabel = () => (state.scope === 'folder' ? (state.folderId ? (folderById(state.folderId) || {}).name : 'Documents') : QUICK[state.scope][0]);
    const uploadTarget = () => (state.scope === 'folder' ? state.folderId : null);

    async function load() {
      [docs, folders] = await Promise.all([D.documents.listByProject(project.id), D.docFolders.listByProject(project.id)]);
      if (state.scope === 'folder' && state.folderId && !folderIds().has(state.folderId)) state.folderId = null;
      const keys = new Set([...docs.map((d) => `d:${d.id}`), ...folders.map((f) => `f:${f.id}`)]);
      [...selected].forEach((k) => { if (!keys.has(k)) selected.delete(k); });
    }

    /* ---------- items in the current location ---------- */
    function buildItems() {
      const q = state.q.trim().toLowerCase();
      const fileMatch = (d) => !q || [d.name, d.originalName, (d.tags || []).join(' '), d.description].join(' ').toLowerCase().includes(q);
      let fs = []; let ds = [];
      if (state.scope === 'folder') {
        if (q) { // search this folder and everything below it
          const scope = state.folderId ? D.docFolders.descendants(folders, state.folderId) : null;
          const inScope = (fid) => !scope || scope.has(fid);
          fs = folders.filter((f) => f.id !== state.folderId && inScope(f.id) && f.name.toLowerCase().includes(q));
          ds = docs.filter((d) => inScope(folderOf(d)) && fileMatch(d));
        } else {
          fs = folders.filter((f) => (f.parentId || null) === (state.folderId || null));
          ds = docs.filter((d) => folderOf(d) === (state.folderId || null));
        }
      } else {
        ds = docs.filter((d) => (state.scope === 'favourites' ? d.favourite : state.scope === 'pinned' ? d.pinned : true) && fileMatch(d));
        if (state.scope === 'recent') {
          ds = U.sortBy(ds, (d) => (d.lastOpenedAt && d.lastOpenedAt > d.createdAt ? d.lastOpenedAt : d.createdAt), 'desc').slice(0, C.DOCUMENTS.RECENT_LIMIT);
        }
      }
      const showLoc = !!q || state.scope !== 'folder';
      const { key, dir } = state.sort;
      const folderSort = { name: (f) => f.name.toLowerCase(), updatedAt: (f) => f.updatedAt, type: (f) => f.name.toLowerCase(), size: (f) => f.name.toLowerCase() }[key];
      const fileSort = { name: (d) => d.name.toLowerCase(), updatedAt: (d) => d.updatedAt, type: (d) => `${FT.typeLabel(d.extension)} ${d.name.toLowerCase()}`, size: (d) => d.size }[key];
      const sortedFolders = U.sortBy(fs, folderSort, key === 'size' || key === 'type' ? 'asc' : dir);
      const sortedFiles = state.scope === 'recent' ? ds : U.sortBy(ds, fileSort, dir);
      // Folders always come first, as in File Explorer.
      return [
        ...sortedFolders.map((f) => ({ kind: 'folder', key: `f:${f.id}`, id: f.id, name: f.name, modified: f.updatedAt, f, loc: showLoc ? ['Documents', ...pathNames(f.parentId)].join(' / ') : '' })),
        ...sortedFiles.map((d) => ({ kind: 'file', key: `d:${d.id}`, id: d.id, name: d.name, modified: d.updatedAt, d, loc: showLoc ? ['Documents', ...pathNames(folderOf(d))].join(' / ') : '' })),
      ];
    }
    const files = () => items.filter((i) => i.kind === 'file');
    const selItems = () => items.filter((i) => selected.has(i.key));

    /* ---------- tree, address bar ---------- */
    function treeHtml(parentId, depth) {
      const openPath = state.scope === 'folder' ? new Set(D.docFolders.pathOf(folders, state.folderId).map((f) => f.id)) : new Set();
      return U.sortBy(folders.filter((f) => (f.parentId || null) === parentId), (f) => f.name.toLowerCase()).map((f) => `
        <button class="ex-node ${state.scope === 'folder' && state.folderId === f.id ? 'active' : ''}" style="--depth:${depth}" data-action="go-folder" data-folder="${f.id}" data-drop-folder="${f.id}" title="${esc(f.name)}">
          ${icon(openPath.has(f.id) ? 'folderOpen' : 'folder', 16)}<span>${esc(f.name)}</span></button>${treeHtml(f.id, depth + 1)}`).join('');
    }
    function flatFolders(parentId = null, depth = 1) {
      return U.sortBy(folders.filter((f) => (f.parentId || null) === parentId), (f) => f.name.toLowerCase()).flatMap((f) => [{ ...f, depth }, ...flatFolders(f.id, depth + 1)]);
    }
    function drawNav() {
      $('[data-tree]').innerHTML = `
        <p class="ex-tree-title">Quick access</p>
        ${Object.entries(QUICK).map(([k, [label, ic]]) => `<button class="ex-node ${state.scope === k ? 'active' : ''}" style="--depth:0" data-action="go-quick" data-scope="${k}">${icon(ic, 16)}<span>${label}</span></button>`).join('')}
        <p class="ex-tree-title">Folders</p>
        <button class="ex-node ${state.scope === 'folder' && !state.folderId ? 'active' : ''}" style="--depth:0" data-action="go-folder" data-folder="" data-drop-folder="">${icon('folderOpen', 16)}<span>Documents</span></button>
        ${treeHtml(null, 1)}`;
      const crumbs = state.scope === 'folder'
        ? [{ id: '', name: 'Documents' }, ...D.docFolders.pathOf(folders, state.folderId)]
        : [{ quick: true, name: QUICK[state.scope][0] }];
      $('[data-path]').innerHTML = `${icon(state.scope === 'folder' ? 'folder' : QUICK[state.scope][1], 15)}${crumbs.map((c, i) => `${i ? `<span class="sep">${icon('chevronRight', 13)}</span>` : ''}${c.quick || i === crumbs.length - 1
        ? `<strong>${esc(c.name)}</strong>` : `<button class="link-btn" data-action="go-folder" data-folder="${c.id}">${esc(c.name)}</button>`}`).join('')}
        ${state.q ? `<span class="sep">${icon('chevronRight', 13)}</span><span class="muted">Search results for “${esc(state.q)}”</span>` : ''}`;
      $('[data-jump]').innerHTML = ui.options([{ value: 'f:', label: 'Documents' }, ...flatFolders().map((f) => ({ value: `f:${f.id}`, label: `${'  '.repeat(f.depth)}└ ${f.name}` })),
        ...Object.entries(QUICK).map(([k, [l]]) => ({ value: `q:${k}`, label: `★ ${l}` }))], state.scope === 'folder' ? `f:${state.folderId || ''}` : `q:${state.scope}`);
      $('[data-action="up"]').disabled = !(state.scope === 'folder' && state.folderId) && state.scope === 'folder';
      $('[data-action="back"]').disabled = !history.length;
      $('[data-drop-target]').textContent = `into ${uploadTarget() ? (folderById(uploadTarget()) || {}).name : 'Documents'}`;
    }

    /* ---------- details list ---------- */
    function iconHtml(it) {
      if (it.kind === 'folder') return `<span class="ex-ico folder">${icon('folder', 20)}</span>`;
      if (it.d.thumbnailRef) return `<span class="ex-ico thumb"><img data-thumb="${it.d.thumbnailRef}" alt="" /></span>`;
      const g = FT.groupOf(it.d.extension);
      return `<span class="ex-ico tone-${g.tone}">${icon(g.icon, 19)}</span>`;
    }
    function drawHead() {
      const th = (label, key, cls = '') => `<th class="${cls}" ${key ? `data-sort="${key}" aria-sort="${state.sort.key === key ? (state.sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}" tabindex="0"` : ''}>${label}${key && state.sort.key === key ? `<span class="sort-ind">${state.sort.dir === 'asc' ? '▲' : '▼'}</span>` : ''}</th>`;
      const allSel = items.length && items.every((i) => selected.has(i.key));
      $('[data-head]').innerHTML = `<th class="ex-chk"><input type="checkbox" data-check-all ${allSel ? 'checked' : ''} aria-label="Select all" /></th>
        ${th('Name', state.scope === 'recent' ? '' : 'name', 'ex-col-name')}${th('Date modified', state.scope === 'recent' ? '' : 'updatedAt', 'ex-col-date')}${th('Type', state.scope === 'recent' ? '' : 'type', 'ex-col-type')}${th('Size', state.scope === 'recent' ? '' : 'size', 'ex-col-size')}<th class="ex-col-more"><span class="sr-only">Actions</span></th>`;
    }
    function rowHtml(it) {
      const isFile = it.kind === 'file';
      const d = it.d;
      return `<tr class="ex-row ${selected.has(it.key) ? 'selected' : ''}" data-key="${it.key}" ${!isFile ? `data-drop-folder="${it.id}"` : ''} aria-selected="${selected.has(it.key)}">
        <td class="ex-chk"><input type="checkbox" data-check="${it.key}" ${selected.has(it.key) ? 'checked' : ''} aria-label="Select ${esc(it.name)}" /></td>
        <td class="ex-col-name"><div class="ex-name">${iconHtml(it)}<div class="ex-name-text">
          <button class="ex-link" data-open="${it.key}" title="${esc(it.name)}">${esc(it.name)}</button>
          ${isFile && (d.pinned || d.favourite) ? `<span class="ex-flags">${d.pinned ? `<span class="flag-pin" title="Pinned">${icon('pin', 12)}</span>` : ''}${d.favourite ? `<span class="flag-fav" title="Favourite">${icon('star', 12)}</span>` : ''}</span>` : ''}
          ${it.loc ? `<small class="ex-loc">${esc(it.loc)}</small>` : ''}</div></div></td>
        <td class="ex-col-date">${U.fmtDateTime(it.modified)}</td>
        <td class="ex-col-type">${isFile ? esc(FT.typeLabel(d.extension)) : 'File folder'}</td>
        <td class="ex-col-size">${isFile ? size(d.size) : ''}</td>
        <td class="ex-col-more"><button class="icon-btn" data-more="${it.key}" aria-label="More actions for ${esc(it.name)}" aria-haspopup="menu">${icon('more', 16)}</button></td>
      </tr>`;
    }
    function drawRows() {
      items = buildItems();
      drawHead();
      const empty = $('[data-empty]');
      $('[data-rows]').innerHTML = items.map(rowHtml).join('');
      if (!items.length) {
        empty.hidden = false;
        empty.innerHTML = state.q
          ? `${icon('search', 30)}<p>No items match “${esc(state.q)}”.</p>`
          : state.scope !== 'folder'
            ? `${icon(QUICK[state.scope][1], 30)}<p>${state.scope === 'recent' ? 'Files you upload or open appear here.' : `Nothing here yet. Right-click a file and choose ${state.scope === 'pinned' ? 'Pin' : 'Add to favourites'}.`}</p>`
            : `${icon('uploadCloud', 34)}<p><strong>This folder is empty.</strong></p><p>Drag files here, or <button class="link-btn" data-action="upload">upload files</button>.</p>`;
      } else empty.hidden = true;
      fillThumbs();
      drawStatus();
      syncToolbar();
    }
    async function fillThumbs() {
      for (const img of $('[data-rows]').querySelectorAll('img[data-thumb]')) {
        const ref = img.dataset.thumb;
        let url = thumbUrls.get(ref);
        if (!url) {
          const blob = await OWT.fileStore.getThumb(ref);
          if (!blob) { const it = items.find((i) => i.d && i.d.thumbnailRef === ref); if (it && img.parentElement) img.parentElement.outerHTML = `<span class="ex-ico tone-teal">${icon('fileImage', 19)}</span>`; continue; }
          url = URL.createObjectURL(blob);
          thumbUrls.set(ref, url);
        }
        if (img.isConnected) img.src = url;
      }
    }
    async function drawStatus() {
      const sel = selItems();
      const selFiles = sel.filter((i) => i.kind === 'file');
      const used = U.sum(docs, (d) => d.size);
      const est = usage || (usage = await OWT.fileStore.estimate());
      const el = $('[data-status]');
      if (!el) return;
      el.innerHTML = `<span>${items.length} item${items.length === 1 ? '' : 's'}</span>
        ${sel.length ? `<span class="sep">|</span><span>${sel.length} selected${selFiles.length ? ` · ${size(U.sum(selFiles, (i) => i.d.size))}` : ''}</span>` : ''}
        <span class="ex-status-right">
          <span title="All files in this project">${docs.length} file${docs.length === 1 ? '' : 's'} · ${size(used)}</span>
          ${est.usage != null && est.quota ? `<span class="sep">|</span><span title="All data stored by this app in this browser">Storage ${size(est.usage)} of ${size(est.quota)}</span>` : ''}
          ${est.persisted === false ? `<span class="sep">|</span><span class="warn" title="Browsers may clear non-persistent storage when the disk is nearly full. Run the app from http://localhost so the browser can protect it, and keep full (.zip) backups.">${icon('alert', 12)} Not protected from cleanup</span>` : ''}
          ${est.persisted === true ? `<span class="sep">|</span><span class="ok">${icon('shield', 12)} Protected</span>` : ''}
        </span>`;
    }
    function syncSelection() {
      $('[data-rows]').querySelectorAll('tr[data-key]').forEach((tr) => {
        const on = selected.has(tr.dataset.key);
        tr.classList.toggle('selected', on);
        tr.setAttribute('aria-selected', on);
        const cb = tr.querySelector('[data-check]');
        if (cb) cb.checked = on;
      });
      const all = $('[data-check-all]');
      if (all) all.checked = items.length > 0 && items.every((i) => selected.has(i.key));
      drawStatus();
      syncToolbar();
    }
    function syncToolbar() {
      const sel = selItems();
      const rules = { one: sel.length === 1, any: sel.length > 0, files: sel.length > 0 && sel.every((i) => i.kind === 'file') };
      view.querySelectorAll('.ex-toolbar [data-needs]').forEach((b) => { b.disabled = !rules[b.dataset.needs]; });
    }

    function draw() { drawNav(); drawRows(); }
    async function reload() {
      try { await load(); usage = null; draw(); } catch (err) {
        $('[data-rows]').innerHTML = '';
        const empty = $('[data-empty]');
        empty.hidden = false;
        empty.innerHTML = `${icon('alert', 30)}<p>Could not load documents: ${esc((err && err.message) || 'storage error')}</p><button class="btn btn-secondary btn-sm" data-action="retry">Retry</button>`;
      }
    }

    /* ---------- navigation ---------- */
    function navigate(scope, folderId = null, { push = true } = {}) {
      if (push) history.push({ scope: state.scope, folderId: state.folderId });
      if (history.length > 50) history.shift();
      state.scope = scope; state.folderId = scope === 'folder' ? folderId || null : null;
      state.q = ''; $('[data-search]').value = '';
      selected.clear(); anchorKey = null;
      draw();
      main.focus({ preventScroll: true });
    }
    function goUp() {
      if (state.scope !== 'folder') { navigate('folder', null); return; }
      if (!state.folderId) return;
      const f = folderById(state.folderId);
      navigate('folder', f ? f.parentId : null);
    }
    function goBack() {
      const prev = history.pop();
      if (prev) navigate(prev.scope, prev.folderId, { push: false });
    }

    /* ---------- selection ---------- */
    function selectRow(key, e) {
      const keys = items.map((i) => i.key);
      if (e && e.shiftKey && anchorKey && keys.includes(anchorKey)) {
        const [a, b] = [keys.indexOf(anchorKey), keys.indexOf(key)].sort((x, y) => x - y);
        if (!(e.ctrlKey || e.metaKey)) selected.clear();
        keys.slice(a, b + 1).forEach((k) => selected.add(k));
      } else if (e && (e.ctrlKey || e.metaKey)) {
        if (selected.has(key)) selected.delete(key); else selected.add(key);
        anchorKey = key;
      } else {
        selected.clear(); selected.add(key); anchorKey = key;
      }
      syncSelection();
    }
    const itemByKey = (k) => items.find((i) => i.key === k);

    /* ---------- actions ---------- */
    async function openItem(it) {
      if (!it) return;
      if (it.kind === 'folder') navigate('folder', it.id);
      else preview(it.id);
    }
    async function downloadFile(d) {
      const blob = await D.documents.getBlob(d);
      if (!blob) { ui.toast('The file content isn\'t available in this browser. Restore it from a full (.zip) backup.', 'error', 6000); return; }
      U.downloadFile(d.name, blob, d.mimeType);
      D.documents.touchOpened(d.id);
    }
    /** One file → direct download; several files and/or folders → one .zip (paths kept). */
    async function downloadItems(list) {
      if (list.length === 1 && list[0].kind === 'file') { await downloadFile(list[0].d); return; }
      const base = state.scope === 'folder' ? pathNames(state.folderId).length : 0;
      const wanted = new Map();
      list.forEach((it) => {
        if (it.kind === 'file') wanted.set(it.d.id, it.d);
        else { const sub = D.docFolders.descendants(folders, it.id); docs.filter((d) => sub.has(folderOf(d))).forEach((d) => wanted.set(d.id, d)); }
      });
      const entries = []; const used = new Set(); let missing = 0;
      for (const d of wanted.values()) {
        const blob = await D.documents.getBlob(d);
        if (!blob) { missing++; continue; }
        const path = pathNames(folderOf(d)).slice(state.scope === 'folder' ? base : 0);
        let name = [...path, d.name].join('/');
        for (let i = 2; used.has(name.toLowerCase()); i++) name = [...path, d.name.replace(/(\.[^.]+)$/, ` (${i})$1`)].join('/');
        used.add(name.toLowerCase());
        entries.push({ name, data: blob, date: new Date(d.updatedAt) });
      }
      if (!entries.length) { ui.toast(missing ? 'None of the selected files are available to download.' : 'There are no files in the selection.', 'warning'); return; }
      ui.toast(`Preparing ${entries.length} file(s)…`, 'info', 2000);
      const zip = await OWT.zip.create(entries);
      const label = list.length === 1 ? list[0].name : `${U.slug(project.name)}-${U.slug(locationLabel())}`;
      U.downloadFile(`${U.slug(label)}-${U.todayStr()}.zip`, zip, 'application/zip');
      ui.toast(`Downloaded ${entries.length} file(s) as a .zip${missing ? ` (${missing} unavailable)` : ''}.`, missing ? 'warning' : 'success');
    }
    function selectNameBase(el) {
      const dot = el.value.lastIndexOf('.');
      setTimeout(() => { el.focus(); el.setSelectionRange(0, dot > 0 ? dot : el.value.length); }, 40);
    }
    function renameItem(it) {
      if (!it) return;
      const isFile = it.kind === 'file';
      ui.formModal({
        title: isFile ? 'Rename file' : 'Rename folder', size: 'sm', submitText: 'Rename',
        fields: [{ name: 'name', label: 'Name', required: true, span: 2, help: isFile ? `The .${it.d.extension} extension is kept.` : '' }],
        values: { name: it.name },
        onReady(f) { if (isFile) selectNameBase(f.el.elements.name); },
        async onSubmit(v) {
          if (isFile) await D.documents.update(it.id, { name: v.name }); else await D.docFolders.rename(it.id, v.name);
          ui.toast('Renamed.');
          await reload();
        },
      });
    }
    async function editProperties(d) {
      const cats = await D.docCategories.names();
      if (!cats.includes(d.category)) cats.push(d.category);
      const m = ui.formModal({
        title: 'Properties', size: 'md',
        fields: [
          { type: 'html', html: `<div class="ex-props">${iconHtml({ kind: 'file', d })}<div><strong>${esc(d.name)}</strong><span class="muted small">${esc(FT.typeLabel(d.extension))} · ${size(d.size)} · ${esc(['Documents', ...pathNames(folderOf(d))].join(' / '))}</span>
            <span class="muted small">Uploaded ${U.fmtDateTime(d.createdAt)} · Modified ${U.fmtDateTime(d.updatedAt)}</span></div></div>` },
          { name: 'name', label: 'File name', required: true, span: 2, help: `The .${d.extension} extension is kept.` },
          { name: 'category', label: 'Category', type: 'select', options: cats, span: 2 },
          { name: 'tags', label: 'Tags', type: 'tags', placeholder: 'comma, separated', span: 2 },
          { name: 'description', label: 'Description / notes', type: 'textarea', rows: 3, span: 2 },
          { name: 'favourite', label: 'Favourite', type: 'checkbox' },
          { name: 'pinned', label: 'Pinned to Quick access', type: 'checkbox' },
        ],
        values: d,
        extraActions: [{ label: 'Manage categories', icon: 'tag', variant: 'ghost', onClick: () => manageCategories(async () => {
          const sel = m.el.querySelector('[name="category"]');
          const cur = sel.value;
          sel.innerHTML = ui.options(await D.docCategories.names(), cur);
        }) }],
        async onSubmit(v) { await D.documents.update(d.id, v); ui.toast('Properties saved.'); await reload(); },
      });
    }
    function folderOptions() {
      return [{ value: '', label: 'Documents' }, ...flatFolders().map((f) => ({ value: f.id, label: `${'— '.repeat(f.depth)}${f.name}` }))];
    }
    function moveItems(list) {
      const fileItems = list.filter((i) => i.kind === 'file');
      if (!fileItems.length || fileItems.length !== list.length) { ui.toast('Only files can be moved. Select files (not folders) and try again.', 'warning'); return; }
      ui.formModal({
        title: fileItems.length === 1 ? `Move "${fileItems[0].name}"` : `Move ${fileItems.length} files`, size: 'sm', submitText: 'Move',
        fields: [{ name: 'folderId', label: 'Move to', type: 'select', options: folderOptions(), span: 2, help: 'If a file with the same name exists there, the moved file is renamed.' }],
        values: { folderId: fileItems.length === 1 ? folderOf(fileItems[0].d) || '' : '' },
        async onSubmit(v) {
          const n = await D.documents.move(fileItems.map((i) => i.id), v.folderId || null);
          ui.toast(n ? `${n} file${n === 1 ? '' : 's'} moved to ${v.folderId ? folderById(v.folderId).name : 'Documents'}.` : 'Nothing to move — already in that folder.', n ? 'success' : 'info');
          selected.clear(); await reload();
        },
      });
    }
    async function deleteItems(list) {
      if (!list.length) return false;
      const fileItems = list.filter((i) => i.kind === 'file');
      const folderItems = list.filter((i) => i.kind === 'folder');
      const names = list.map((i) => i.name);
      const parts = [];
      if (fileItems.length) parts.push(`${fileItems.length} file${fileItems.length === 1 ? '' : 's'} (${size(U.sum(fileItems, (i) => i.d.size))}) will be permanently deleted.`);
      if (folderItems.length) parts.push(`${folderItems.length === 1 ? 'The folder is' : `${folderItems.length} folders are`} removed; anything inside ${folderItems.length === 1 ? 'it' : 'them'} moves up one level.`);
      const ok = await ui.confirm({
        title: list.length === 1 ? `Delete "${names[0]}"?` : `Delete ${list.length} items?`,
        message: parts.join(' '),
        details: list.length > 1 ? `<ul class="confirm-list">${names.slice(0, 8).map((n) => `<li>${esc(n)}</li>`).join('')}${names.length > 8 ? `<li>…and ${names.length - 8} more</li>` : ''}</ul>` : '',
        confirmText: 'Delete', danger: true,
      });
      if (!ok) return false;
      if (fileItems.length) await D.documents.removeMany(fileItems.map((i) => i.id));
      for (const f of folderItems) {
        if (state.folderId === f.id) state.folderId = f.f.parentId || null;
        await D.docFolders.remove(f.id);
      }
      selected.clear();
      ui.toast(list.length === 1 ? 'Deleted.' : `${list.length} items deleted.`);
      await reload();
      return true;
    }
    function newFolder(parentId = state.scope === 'folder' ? state.folderId : null) {
      ui.formModal({
        title: 'New folder', size: 'sm', submitText: 'Create',
        fields: [{ type: 'html', html: `<p class="field-help">In: <strong>${esc(['Documents', ...pathNames(parentId)].join(' / '))}</strong></p>` }, { name: 'name', label: 'Folder name', required: true, span: 2 }],
        values: { name: 'New folder' },
        onReady(f) { setTimeout(() => f.el.elements.name.select(), 40); },
        async onSubmit(v) {
          const f = await D.docFolders.create(project.id, v.name, parentId);
          ui.toast(`Folder "${f.name}" created.`);
          await reload();
          if (state.scope === 'folder' && (state.folderId || null) === (parentId || null)) { selected.clear(); selected.add(`f:${f.id}`); syncSelection(); }
        },
      });
    }
    async function copyDetails(d) {
      const text = [`Name: ${d.name}`, `Project: ${project.name}`, `Folder: ${['Documents', ...pathNames(folderOf(d))].join(' / ')}`, `Type: ${FT.typeLabel(d.extension)} (${d.mimeType})`,
        `Size: ${size(d.size)}`, `Category: ${d.category}`, d.tags && d.tags.length ? `Tags: ${d.tags.join(', ')}` : null, d.description ? `Description: ${d.description}` : null,
        `Uploaded: ${U.fmtDateTime(d.createdAt)}`, `Last modified: ${U.fmtDateTime(d.updatedAt)}`, `Original file name: ${d.originalName}`, `Document ID: ${d.id}`].filter(Boolean).join('\n');
      const ok = await U.copyText(text);
      ui.toast(ok ? 'Details copied.' : 'Copy failed.', ok ? 'success' : 'error');
    }
    async function toggleFlag(d, field) {
      await D.documents.update(d.id, { [field]: !d[field] }, { silent: true });
      ui.toast(field === 'favourite' ? (d[field] ? 'Removed from favourites.' : 'Added to favourites.') : (d[field] ? 'Unpinned from Quick access.' : 'Pinned to Quick access.'), 'info');
      await reload();
    }

    function manageCategories(onClose) {
      const m = ui.modal({ title: 'Document categories', size: 'md', body: ui.loading(), onClose: () => onClose && onClose() });
      async function paint() {
        const custom = await D.docCategories.listCustom();
        const counts = Object.fromEntries(await Promise.all(custom.map(async (c) => [c.id, await D.docCategories.usage(c.name)])));
        m.body.innerHTML = `
          <form class="cat-add" data-add><input class="input" name="name" placeholder="New category name" maxlength="80" aria-label="New category name" /><button class="btn btn-primary" type="submit">${icon('plus', 16)} Add</button></form>
          <p class="ex-tree-title">Custom categories (shared by all projects)</p>
          ${custom.length ? `<ul class="cat-list">${custom.map((c) => `<li><span class="nm">${esc(c.name)}</span><small>${counts[c.id]} document(s)</small>
            <button class="icon-btn" data-cat-rename="${c.id}" title="Rename" aria-label="Rename ${esc(c.name)}">${icon('edit', 15)}</button>
            <button class="icon-btn danger" data-cat-delete="${c.id}" title="Delete" aria-label="Delete ${esc(c.name)}">${icon('trash', 15)}</button></li>`).join('')}</ul>` : '<p class="muted">No custom categories yet.</p>'}
          <p class="ex-tree-title">Built-in categories</p>
          <div class="chips">${C.DOCUMENT_CATEGORIES.map((c) => `<span class="chip">${esc(c)}</span>`).join('')}</div>`;
        m.body.querySelector('[data-add]').addEventListener('submit', async (e) => {
          e.preventDefault();
          try { const c = await D.docCategories.create(e.target.elements.name.value); ui.toast(`Category "${c.name}" added.`); await paint(); } catch (err) { ui.error(err); }
        });
        m.body.querySelectorAll('[data-cat-rename]').forEach((b) => b.addEventListener('click', () => {
          const c = custom.find((x) => x.id === b.dataset.catRename);
          ui.formModal({ title: 'Rename category', size: 'sm', submitText: 'Rename', fields: [{ name: 'name', label: 'Category name', required: true, span: 2, help: 'Documents using it are updated in every project.' }], values: { name: c.name },
            async onSubmit(v) { const r = await D.docCategories.rename(c.id, v.name); ui.toast(`Category renamed${r.updated ? ` (${r.updated} document(s) updated)` : ''}.`); await paint(); await reload(); } });
        }));
        m.body.querySelectorAll('[data-cat-delete]').forEach((b) => b.addEventListener('click', async () => {
          const c = custom.find((x) => x.id === b.dataset.catDelete);
          const ok = await ui.confirm({ title: `Delete category "${c.name}"?`, message: counts[c.id] ? `${counts[c.id]} document(s) using it (in any project) will move to "Other".` : 'No documents use it.', confirmText: 'Delete', danger: true });
          if (!ok) return;
          await D.docCategories.remove(c.id);
          ui.toast('Category deleted.');
          await paint(); await reload();
        }));
      }
      paint();
    }

    /* ---------- context menus ---------- */
    let ctxAnchor = document.getElementById('ex-ctx-anchor');
    if (!ctxAnchor) { ctxAnchor = ui.h('<span id="ex-ctx-anchor" class="ex-ctx-anchor" aria-hidden="true"></span>'); document.body.appendChild(ctxAnchor); }
    function menuAt(x, y, menuItems) {
      ui.closeMenu();
      Object.assign(ctxAnchor.style, { left: `${x}px`, top: `${y}px` });
      ui.menu(ctxAnchor, menuItems);
    }
    function itemMenu(it) {
      const sel = selItems();
      if (sel.length > 1) {
        const allFiles = sel.every((i) => i.kind === 'file');
        return [
          { label: `Download ${sel.length} items (.zip)`, icon: 'download', onClick: () => downloadItems(sel) },
          ...(allFiles ? [{ label: 'Move to…', icon: 'folderMove', onClick: () => moveItems(sel) }] : []),
          { divider: true },
          { label: `Delete ${sel.length} items`, icon: 'trash', danger: true, onClick: () => deleteItems(sel) },
        ];
      }
      if (it.kind === 'folder') {
        return [
          { label: 'Open', icon: 'folderOpen', onClick: () => openItem(it) },
          { label: 'Download as .zip', icon: 'download', onClick: () => downloadItems([it]) },
          { label: 'New folder inside', icon: 'folderPlus', onClick: () => newFolder(it.id) },
          { label: 'Rename', icon: 'edit', onClick: () => renameItem(it) },
          { divider: true },
          { label: 'Delete', icon: 'trash', danger: true, onClick: () => deleteItems([it]) },
        ];
      }
      const d = it.d;
      return [
        { label: 'Open', icon: 'eye', onClick: () => openItem(it) },
        { label: 'Download', icon: 'download', onClick: () => downloadFile(d) },
        { label: 'Rename', icon: 'edit', onClick: () => renameItem(it) },
        { label: 'Move to…', icon: 'folderMove', onClick: () => moveItems([it]) },
        { label: d.pinned ? 'Unpin from Quick access' : 'Pin to Quick access', icon: 'pin', onClick: () => toggleFlag(d, 'pinned') },
        { label: d.favourite ? 'Remove from favourites' : 'Add to favourites', icon: 'star', onClick: () => toggleFlag(d, 'favourite') },
        { label: 'Copy details', icon: 'copy', onClick: () => copyDetails(d) },
        { label: 'Properties', icon: 'info', onClick: () => editProperties(d) },
        { divider: true },
        { label: 'Delete', icon: 'trash', danger: true, onClick: () => deleteItems([it]) },
      ];
    }
    const backgroundMenu = () => [
      { label: 'Upload files', icon: 'upload', onClick: () => fileInput.click() },
      { label: 'New folder', icon: 'folderPlus', onClick: () => newFolder() },
      { label: 'Select all', icon: 'checkSquare', onClick: () => { items.forEach((i) => selected.add(i.key)); syncSelection(); } },
      { label: 'Refresh', icon: 'refresh', onClick: reload },
    ];

    /* ---------- preview (opens on double-click / Open) ---------- */
    async function preview(id) {
      const list = files().map((i) => i.d);
      let idx = list.findIndex((d) => d.id === id);
      if (idx < 0) { const d = docs.find((x) => x.id === id); if (!d) return; list.splice(0, list.length, d); idx = 0; }
      let urls = [];
      const m = ui.modal({ title: 'Preview', size: 'xl', className: 'doc-preview-modal', body: ui.loading(), onClose: () => { urls.forEach((u) => URL.revokeObjectURL(u)); urls = []; } });
      async function show() {
        urls.forEach((u) => URL.revokeObjectURL(u)); urls = [];
        const d = await D.documents.get(list[idx].id);
        if (!d) { m.close(); return; }
        m.el.querySelector('.modal-title').textContent = d.name;
        m.body.innerHTML = `
          <div class="pv-layout">
            <div class="pv-main">
              <div class="pv-toolbar">
                <button class="icon-btn" data-pv="prev" ${idx <= 0 ? 'disabled' : ''} aria-label="Previous file">${icon('chevronLeft', 18)}</button>
                <span class="muted small">${idx + 1} of ${list.length}</span>
                <button class="icon-btn" data-pv="next" ${idx >= list.length - 1 ? 'disabled' : ''} aria-label="Next file">${icon('chevronRight', 18)}</button>
                <div class="seg small pv-modes" data-pv-modes></div>
              </div>
              <div class="pv-stage" data-stage>${ui.loading('Loading preview…')}</div>
            </div>
            <aside class="pv-side">
              <div class="pv-title">${iconHtml({ kind: 'file', d: { ...d, thumbnailRef: null } })}<strong title="${esc(d.name)}">${esc(d.name)}</strong></div>
              ${ui.details([
                { label: 'Type', value: esc(FT.typeLabel(d.extension)) },
                { label: 'Size', value: size(d.size) },
                d.width ? { label: 'Dimensions', value: `${d.width} × ${d.height}px` } : null,
                { label: 'Location', value: esc(['Documents', ...pathNames(folderOf(d))].join(' / ')), full: true },
                { label: 'Date modified', value: U.fmtDateTime(d.updatedAt) },
                { label: 'Uploaded', value: U.fmtDateTime(d.createdAt) },
                { label: 'Category', value: esc(d.category), full: true },
                { label: 'Tags', value: (d.tags || []).map((t) => `<span class="chip">${esc(t)}</span>`).join(' '), full: true },
                { label: 'Description', value: ui.multiline(d.description), full: true },
              ])}
              <div class="pv-actions">
                <button class="btn btn-primary" data-pv="download">${icon('download', 16)} Download</button>
                <button class="btn btn-secondary" data-pv="props">${icon('info', 16)} Properties</button>
                <button class="btn btn-secondary" data-pv="rename">${icon('edit', 16)} Rename</button>
                <button class="btn btn-ghost-danger" data-pv="delete">${icon('trash', 16)} Delete</button>
              </div>
            </aside>
          </div>`;
        D.documents.touchOpened(d.id);
        const stage = m.body.querySelector('[data-stage]');
        const blob = await D.documents.getBlob(d);
        let modes = [];
        if (!blob) stage.innerHTML = `<div class="pv-none">${icon('alert', 36)}<h3>File content not available</h3><p>Only this file's details are stored in this browser (for example after importing a JSON backup). Restore a full (.zip) backup to bring the file back.</p></div>`;
        else {
          try { modes = await renderPreview(stage, d, blob, urls); } catch (err) { stage.innerHTML = `<div class="pv-none">${icon('alert', 36)}<h3>Couldn't preview this file</h3><p>${esc((err && err.message) || '')}</p></div>`; }
        }
        const modesEl = m.body.querySelector('[data-pv-modes]');
        modesEl.innerHTML = modes.map((mo, i) => `<button class="seg-btn ${mo.active ? 'active' : ''}" data-mode="${i}">${esc(mo.label)}</button>`).join('');
        modesEl.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => { modesEl.querySelectorAll('.seg-btn').forEach((x) => x.classList.toggle('active', x === b)); modes[Number(b.dataset.mode)].act(); }));
        const dl = stage.querySelector('[data-pv-download]');
        if (dl) dl.addEventListener('click', () => downloadFile(d));
        m.body.querySelectorAll('[data-pv]').forEach((b) => b.addEventListener('click', async () => {
          const a = b.dataset.pv;
          if (a === 'prev' && idx > 0) { idx--; show(); }
          if (a === 'next' && idx < list.length - 1) { idx++; show(); }
          if (a === 'download') downloadFile(d);
          if (a === 'props') editProperties(d);
          if (a === 'rename') { m.close(); renameItem({ kind: 'file', id: d.id, name: d.name, d }); }
          if (a === 'delete') { if (await deleteItems([{ kind: 'file', key: `d:${d.id}`, id: d.id, name: d.name, d }])) m.close(); }
        }));
      }
      m.el.addEventListener('keydown', (e) => {
        if (e.target.matches('input, textarea, select')) return;
        if (e.key === 'ArrowLeft' && idx > 0) { idx--; show(); }
        if (e.key === 'ArrowRight' && idx < list.length - 1) { idx++; show(); }
      });
      show();
    }

    /* ---------- events ---------- */
    const onUploadProgress = () => { if (view.isConnected) reload(); };
    fileInput.addEventListener('change', () => { const list = [...fileInput.files]; fileInput.value = ''; startUpload(project, list, uploadTarget(), onUploadProgress); });
    $('[data-search]').addEventListener('input', U.debounce((e) => { state.q = e.target.value; selected.clear(); drawNav(); drawRows(); }, 150));
    $('[data-jump]').addEventListener('change', (e) => {
      const [kind, val] = e.target.value.split(':');
      if (kind === 'q') navigate(val); else navigate('folder', val || null);
    });

    const rows = $('[data-rows]');
    rows.addEventListener('click', (e) => {
      const tr = e.target.closest('tr[data-key]');
      if (!tr) return;
      const key = tr.dataset.key;
      const cb = e.target.closest('[data-check]');
      if (cb) { if (cb.checked) selected.add(key); else selected.delete(key); anchorKey = key; syncSelection(); return; }
      if (e.target.closest('[data-open]')) { openItem(itemByKey(key)); return; }
      const more = e.target.closest('[data-more]');
      if (more) { if (!selected.has(key)) { selected.clear(); selected.add(key); anchorKey = key; syncSelection(); } ui.menu(more, itemMenu(itemByKey(key))); return; }
      selectRow(key, e);
    });
    rows.addEventListener('dblclick', (e) => {
      const tr = e.target.closest('tr[data-key]');
      if (tr && !e.target.closest('[data-check], [data-more]')) openItem(itemByKey(tr.dataset.key));
    });
    main.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const tr = e.target.closest('tr[data-key]');
      if (tr) {
        if (!selected.has(tr.dataset.key)) { selected.clear(); selected.add(tr.dataset.key); anchorKey = tr.dataset.key; syncSelection(); }
        menuAt(e.clientX, e.clientY, itemMenu(itemByKey(tr.dataset.key)));
      } else menuAt(e.clientX, e.clientY, backgroundMenu());
    });
    main.addEventListener('click', (e) => { if (!e.target.closest('tr[data-key], thead, button, input, .link-btn') && selected.size) { selected.clear(); syncSelection(); } });
    $('[data-head]').addEventListener('click', (e) => {
      if (e.target.closest('[data-check-all]')) {
        const on = e.target.checked;
        items.forEach((i) => (on ? selected.add(i.key) : selected.delete(i.key)));
        syncSelection(); return;
      }
      const th = e.target.closest('[data-sort]');
      if (!th) return;
      const k = th.dataset.sort;
      state.sort = { key: k, dir: state.sort.key === k && state.sort.dir === 'asc' ? 'desc' : 'asc' };
      drawRows();
    });
    $('[data-head]').addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[data-sort]')) { e.preventDefault(); e.target.click(); } });

    main.addEventListener('keydown', (e) => {
      if (e.target.matches('input, textarea, select')) return;
      const keys = items.map((i) => i.key);
      const cur = anchorKey && keys.includes(anchorKey) ? keys.indexOf(anchorKey) : -1;
      const sel = selItems();
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!keys.length) return;
        const next = e.key === 'ArrowDown' ? Math.min(keys.length - 1, cur + 1) : Math.max(0, cur - 1);
        selectRow(keys[next], e.shiftKey ? { shiftKey: true } : null);
        anchorKey = e.shiftKey ? anchorKey : keys[next];
        const tr = rows.querySelector(`tr[data-key="${keys[next]}"]`);
        if (tr) tr.scrollIntoView({ block: 'nearest' });
      } else if (e.key === 'Enter' && sel.length === 1) { e.preventDefault(); openItem(sel[0]); }
      else if (e.key === 'Delete' && sel.length) { e.preventDefault(); deleteItems(sel); }
      else if (e.key === 'F2' && sel.length === 1) { e.preventDefault(); renameItem(sel[0]); }
      else if (e.key === 'Backspace' || (e.altKey && e.key === 'ArrowUp')) { e.preventDefault(); goUp(); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') { e.preventDefault(); items.forEach((i) => selected.add(i.key)); syncSelection(); }
      else if (e.key === 'Escape' && selected.size) { selected.clear(); syncSelection(); }
    });

    // Drag & drop upload: onto the list (current folder) or onto a folder row / tree node.
    let depth = 0;
    const hasFiles = (e) => e.dataTransfer && [...(e.dataTransfer.types || [])].includes('Files');
    const dropFolderEl = (e) => e.target.closest('[data-drop-folder]');
    const clearHover = () => view.querySelectorAll('.drop-hover').forEach((x) => x.classList.remove('drop-hover'));
    view.querySelector('.ex-body').addEventListener('dragenter', (e) => { if (!hasFiles(e)) return; e.preventDefault(); depth++; main.classList.add('dragging'); });
    view.querySelector('.ex-body').addEventListener('dragover', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault(); e.dataTransfer.dropEffect = 'copy';
      clearHover();
      const fEl = dropFolderEl(e);
      if (fEl) fEl.classList.add('drop-hover');
      const target = fEl ? (fEl.dataset.dropFolder ? (folderById(fEl.dataset.dropFolder) || {}).name : 'Documents') : (uploadTarget() ? (folderById(uploadTarget()) || {}).name : 'Documents');
      $('[data-drop-target]').textContent = `into ${target}`;
    });
    view.querySelector('.ex-body').addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) { main.classList.remove('dragging'); clearHover(); } });
    view.querySelector('.ex-body').addEventListener('drop', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault(); depth = 0; main.classList.remove('dragging'); clearHover();
      const fEl = dropFolderEl(e);
      startUpload(project, e.dataTransfer.files, fEl ? fEl.dataset.dropFolder || null : uploadTarget(), onUploadProgress);
    });
    const blockWindowDrop = (e) => { if (hasFiles(e) && !view.querySelector('.ex-body').contains(e.target)) { e.preventDefault(); if (e.type === 'drop') ui.toast('Drop files onto the file list to upload them.', 'info'); } };
    window.addEventListener('dragover', blockWindowDrop);
    window.addEventListener('drop', blockWindowDrop);
    OWT.router.onLeave(() => {
      window.removeEventListener('dragover', blockWindowDrop);
      window.removeEventListener('drop', blockWindowDrop);
      ui.closeMenu();
      thumbUrls.forEach((u) => URL.revokeObjectURL(u)); thumbUrls.clear();
    });

    ui.delegate(view, {
      upload: () => fileInput.click(),
      'new-folder': () => newFolder(),
      retry: reload,
      back: goBack,
      up: goUp,
      'go-folder': (el) => navigate('folder', el.dataset.folder || null),
      'go-quick': (el) => navigate(el.dataset.scope),
      open: () => { const s = selItems(); if (s.length === 1) openItem(s[0]); },
      download: () => downloadItems(selItems()),
      rename: () => { const s = selItems(); if (s.length === 1) renameItem(s[0]); },
      move: () => moveItems(selItems()),
      delete: () => deleteItems(selItems()),
    });

    await reload();
  }

  return { render };
})();
