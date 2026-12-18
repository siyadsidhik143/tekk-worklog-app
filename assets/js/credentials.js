/**
 * credentials.js — Credentials (environment configuration references).
 * Table view (max column width 500px, truncated values with tooltips) and a compact
 * details modal (masked password with show/hide + copy, Edit, Delete).
 * Metadata is stored normally; secret values go through OWT.secrets
 * (session-only by default, or an AES-GCM encrypted vault). Secrets are
 * masked by default and never exported, logged or included in reports.
 */
OWT.modules = OWT.modules || {};

OWT.modules.credentials = (() => {
  const U = OWT.utils;
  const ui = OWT.ui;
  const C = OWT.constants;
  const D = OWT.data;
  const SEC = OWT.secrets;
  const icon = OWT.icon;
  const esc = U.escapeHtml;

  const fresh = () => ({ q: '', service: '', environment: '', sort: { key: 'name', dir: 'asc' } });
  let state = fresh();
  let stateProject = null;
  // Keep filters/search/view across a browser refresh (sessionStorage, this tab only).
  OWT.pageState.track('credentials', () => (stateProject ? { projectId: stateProject, state } : null));
  const revealed = new Set(); // ids currently shown in clear text (this view only)

  /* ---------------- Vault actions ---------------- */
  async function enableVault() {
    if (!SEC.supported()) { ui.toast('Encryption (Web Crypto) is not available in this browser context.', 'error'); return false; }
    const p1 = await ui.prompt({ title: 'Enable encrypted persistence', label: 'Create a vault passphrase', type: 'password', help: 'Minimum 8 characters. The passphrase is never stored — if you forget it, stored secrets cannot be recovered.', confirmText: 'Continue' });
    if (p1 == null) return false;
    if (p1.length < 8) { ui.toast('Passphrase must be at least 8 characters.', 'error'); return false; }
    const p2 = await ui.prompt({ title: 'Confirm passphrase', label: 'Re-enter the passphrase', type: 'password', confirmText: 'Enable' });
    if (p2 == null) return false;
    if (p1 !== p2) { ui.toast('Passphrases do not match.', 'error'); return false; }
    try { await SEC.setupVault(p1); ui.toast('Encrypted persistence enabled. Vault unlocked.'); return true; } catch (e) { ui.error(e); return false; }
  }

  async function unlockVault() {
    const p = await ui.prompt({ title: 'Unlock credential vault', label: 'Vault passphrase', type: 'password', confirmText: 'Unlock' });
    if (p == null) return false;
    try { await SEC.unlock(p); ui.toast('Vault unlocked.'); return true; } catch (e) { ui.error(e); return false; }
  }

  async function disableVault() {
    const ok = await ui.confirm({
      title: 'Disable secret persistence?',
      message: 'All stored (encrypted) secrets for every project will be permanently erased from this browser. Secrets already shown in this session stay available until you refresh.',
      confirmText: 'Disable & erase', danger: true,
    });
    if (!ok) return false;
    await SEC.disablePersistence();
    ui.toast('Secret persistence disabled. Stored secrets erased.');
    return true;
  }

  /** Fetch a secret, prompting to unlock if needed. Returns null when unavailable. */
  async function obtainSecret(cred) {
    const status = await SEC.status(cred.id);
    if (status === 'locked') { if (!(await unlockVault())) return null; }
    else if (status === 'missing') {
      ui.toast(cred.hasSecret && SEC.mode() === 'session'
        ? 'Secret not available: session-only secrets are cleared on refresh. Edit the credential to re-enter it.'
        : 'No secret stored for this credential.', 'warning', 5000);
      return null;
    }
    try { return await SEC.getSecret(cred.id); } catch (e) { ui.error(e); return null; }
  }

  /* ---------------- Form ---------------- */
  async function openForm(project, cred = null, { onSaved, services = [] } = {}) {
    const isEdit = !!cred;
    let currentSecret = '';
    if (isEdit && (await SEC.status(cred.id)) === 'available') currentSecret = (await SEC.getSecret(cred.id)) || '';
    const locked = SEC.mode() === 'encrypted' && !SEC.isUnlocked();
    const fields = [
      { type: 'html', html: `<div class="banner banner-warning compact">${icon('alert', 16)}<span>Use <strong>dummy or non-sensitive</strong> values only. This local app is not a password manager.</span></div>` },
      { name: 'name', label: 'Credential Name', required: true, span: 2 },
      { name: 'service', label: 'Service', attrs: 'list="cred-services"', placeholder: 'PostgreSQL, AWS, Admin portal…' },
      { name: 'environment', label: 'Environment', type: 'select', options: C.CREDENTIAL_ENVIRONMENTS, required: true },
      { type: 'html', span: 2, html: `<datalist id="cred-services">${services.map((s) => `<option value="${esc(s)}">`).join('')}</datalist>` },
      { name: 'username', label: 'Username', attrs: 'autocomplete="off" spellcheck="false"' },
      { name: 'secret', label: 'Password / Secret', type: 'password',
        placeholder: locked ? 'Vault locked — unlock to change' : isEdit && cred.hasSecret && !currentSecret ? 'Leave blank to keep current secret' : '',
        help: SEC.mode() === 'encrypted' ? 'Stored encrypted (AES-GCM) in this browser.' : 'Session only — cleared when you refresh. Enable encrypted persistence to keep it.',
        attrs: locked ? 'disabled' : '' },
      { name: 'hostname', label: 'Hostname', attrs: 'spellcheck="false"' },
      { name: 'port', label: 'Port', type: 'number', attrs: 'min="0" max="65535"' },
      { name: 'url', label: 'Related URL', type: 'url', span: 2, placeholder: 'https://…' },
      { name: 'description', label: 'Description', type: 'textarea', rows: 2, span: 2 },
      { name: 'notes', label: 'Additional Notes', type: 'textarea', rows: 2, span: 2 },
      ...(isEdit && cred.hasSecret ? [{ name: 'clearSecret', label: 'Remove the stored secret', type: 'checkbox', span: 2 }] : []),
    ];
    return ui.formModal({
      title: isEdit ? 'Edit Credential' : 'Add Credential', fields,
      values: isEdit ? { ...cred, secret: currentSecret } : { environment: 'Dev' },
      async onSubmit(v) {
        if (v.port != null && (v.port < 0 || v.port > 65535 || !Number.isInteger(v.port))) throw new OWT.validation.ValidationError({ port: 'Port must be a whole number between 0 and 65535.' });
        const payload = { ...v };
        if (!payload.secret || payload.secret === currentSecret) delete payload.secret;
        if (isEdit) await D.credentials.update(cred.id, payload); else await D.credentials.create(project.id, payload);
        revealed.delete(cred && cred.id);
        ui.toast(isEdit ? 'Credential updated.' : 'Credential added.');
        if (onSaved) onSaved();
      },
    });
  }

  async function remove(cred) {
    const ok = await ui.confirm({ title: 'Delete credential?', message: `"${cred.name}" (${cred.environment}) and its stored secret will be deleted.`, confirmText: 'Delete', danger: true });
    if (!ok) return false;
    await D.credentials.remove(cred.id);
    ui.toast('Credential deleted.');
    return true;
  }

  /* ---------------- Details modal ---------------- */
  /**
   * Compact details view. The password is always masked when the modal opens and is only
   * written via textContent (never as HTML). Empty fields are hidden.
   */
  async function viewDetails(project, cred, { onChange, services } = {}) {
    const st = cred.hasSecret ? await SEC.status(cred.id) : 'missing';
    const hostPort = [cred.hostname, cred.port != null ? cred.port : null].filter((x) => x !== null && x !== '').join(':');
    const copyBtn = (key, label) => `<button type="button" class="icon-btn" data-copy="${key}" title="Copy ${label}" aria-label="Copy ${label}">${icon('copy', 15)}</button>`;
    const row = (label, valueHtml, actions = '') => `<div class="cd-row"><dt>${label}</dt><dd><span class="cd-val">${valueHtml}</span>${actions ? `<span class="cd-acts">${actions}</span>` : ''}</dd></div>`;
    const secretHint = !cred.hasSecret ? '' : st === 'locked' ? `<span class="hint">${icon('lock', 12)} vault locked</span>`
      : st === 'missing' ? `<span class="hint warn">${icon('alert', 12)} not available — re-enter it via Edit</span>` : '';

    const body = ui.h(`<div class="cred-details">
      <dl>
        ${cred.service ? row('Service', esc(cred.service)) : ''}
        ${row('Environment', ui.badge(cred.environment))}
        ${cred.username ? row('Username', `<span class="mono">${esc(cred.username)}</span>`, copyBtn('username', 'username')) : ''}
        ${row('Password', cred.hasSecret ? `<span class="mono secret" data-secret>••••••••</span>${secretHint}` : '<span class="muted">Not stored</span>',
          cred.hasSecret ? `<button type="button" class="icon-btn" data-toggle title="Show password" aria-label="Show password" aria-pressed="false">${icon('eye', 15)}</button>${copyBtn('secret', 'password')}` : '')}
        ${hostPort ? row('Host', `<span class="mono">${esc(hostPort)}</span>`, copyBtn('host', 'host')) : ''}
        ${cred.url ? row('URL', ui.link(cred.url), copyBtn('url', 'URL')) : ''}
        ${cred.description ? row('Description', ui.multiline(cred.description)) : ''}
        ${cred.notes ? row('Notes', ui.multiline(cred.notes)) : ''}
      </dl>
      <p class="cd-meta muted small">Updated ${U.fmtDateTime(cred.updatedAt)}</p>
    </div>`);

    const m = ui.modal({
      title: cred.name, body, size: 'sm', className: 'cred-modal',
      actions: [
        { label: 'Delete', variant: 'ghost-danger', icon: 'trash', onClick: async (mm) => { if (await remove(cred)) { mm.close(); if (onChange) onChange(); } } },
        { label: 'Edit', icon: 'edit', onClick: (mm) => { mm.close(); openForm(project, cred, { onSaved: onChange, services }); } },
        { label: 'Close', variant: 'primary', onClick: (mm) => mm.close() },
      ],
    });
    m.el.querySelector('.modal-title').insertAdjacentHTML('beforeend', ` ${ui.badge(cred.environment)}`);

    let shown = false;
    const secretEl = body.querySelector('[data-secret]');
    const toggle = body.querySelector('[data-toggle]');
    if (toggle) toggle.addEventListener('click', async () => {
      if (shown) { secretEl.textContent = '••••••••'; shown = false; }
      else {
        const s = await obtainSecret(cred);
        if (s == null) return;
        secretEl.textContent = s; shown = true;
      }
      toggle.innerHTML = icon(shown ? 'eyeOff' : 'eye', 15);
      toggle.title = shown ? 'Hide password' : 'Show password';
      toggle.setAttribute('aria-label', toggle.title);
      toggle.setAttribute('aria-pressed', shown);
    });
    body.querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click', async () => {
      const k = b.dataset.copy;
      const value = k === 'secret' ? await obtainSecret(cred) : k === 'username' ? cred.username : k === 'host' ? hostPort : cred.url;
      if (value == null || value === '') return;
      const ok = await U.copyText(value);
      ui.toast(ok ? `${{ secret: 'Password', username: 'Username', host: 'Host', url: 'URL' }[k]} copied.` : 'Copy failed.', ok ? 'success' : 'error');
    }));
  }

  /* ---------------- Page: table ---------------- */
  const SORT_GET = {
    name: (c) => c.name.toLowerCase(), environment: (c) => C.CREDENTIAL_ENVIRONMENTS.indexOf(c.environment),
    username: (c) => (c.username || '').toLowerCase() || null, host: (c) => (c.hostname || '').toLowerCase() || null,
    updatedAt: (c) => c.updatedAt,
  };

  async function render(view, project) {
    if (stateProject !== project.id) {
      state = OWT.pageState.restore('credentials', project.id, fresh());
      if (!state.sort || !SORT_GET[state.sort.key]) state.sort = fresh().sort;
      stateProject = project.id; revealed.clear();
    }
    view.innerHTML = ui.loading();
    await SEC.loadMeta();
    const creds = await D.credentials.listByProject(project.id);
    const statuses = {};
    for (const c of creds) statuses[c.id] = c.hasSecret ? await SEC.status(c.id) : 'missing';
    const services = [...new Set(creds.map((c) => c.service).filter(Boolean))].sort();
    const mode = SEC.mode();
    const unlocked = SEC.isUnlocked();

    const vaultBar = mode === 'session'
      ? `<div class="vault-bar compact">${icon('unlock', 16)}<span><strong>Secrets: session only.</strong> Kept in memory and cleared when the page is refreshed.</span><button class="btn btn-secondary btn-sm" data-action="enable-vault">${icon('lock', 14)} Enable encrypted persistence</button></div>`
      : `<div class="vault-bar compact ${unlocked ? 'unlocked' : 'locked'}">${icon(unlocked ? 'unlock' : 'lock', 16)}<span><strong>Encrypted vault: ${unlocked ? 'unlocked' : 'locked'}.</strong> Secrets are encrypted with your passphrase.</span>
          ${unlocked ? `<button class="btn btn-secondary btn-sm" data-action="lock">${icon('lock', 14)} Lock</button>` : `<button class="btn btn-primary btn-sm" data-action="unlock">${icon('unlock', 14)} Unlock</button>`}
          <button class="btn btn-ghost-danger btn-sm" data-action="disable-vault">Disable persistence</button></div>`;

    view.innerHTML = `
      ${OWT.layout.pageHeader('Credentials', `Environment configuration references for <strong>${esc(project.name)}</strong>.`, `
        <button class="btn btn-primary" data-action="add">${icon('plus', 16)}<span>Add Credential</span></button>`)}
      <div class="banner banner-warning compact cred-warning">${icon('shield', 16)}<span><strong>Not suitable for real secrets.</strong> Store dummy or non-sensitive values only. Secrets are never included in exports, backups, reports or logs.</span></div>
      ${vaultBar}
      <div class="filters">
        <div class="search-box">${icon('search', 16)}<input class="input" type="search" data-f="q" placeholder="Search name, service, host or username…" value="${esc(state.q)}" aria-label="Search credentials" /></div>
        <select class="input input-sm" data-f="service" aria-label="Service">${ui.options(services, state.service, 'All services')}</select>
        <select class="input input-sm" data-f="environment" aria-label="Environment">${ui.options(C.CREDENTIAL_ENVIRONMENTS, state.environment, 'All environments')}</select>
      </div>
      <p class="result-count" data-count></p>
      <div class="cred-table" data-body></div>`;

    const body = view.querySelector('[data-body]');
    const cell = (text, cls = '') => (text ? `<span class="cell-trunc ${cls}" title="${esc(text)}">${esc(text)}</span>` : '<span class="muted">—</span>');

    function filtered() {
      const q = state.q.toLowerCase();
      const rows = creds.filter((c) => {
        if (state.service && c.service !== state.service) return false;
        if (state.environment && c.environment !== state.environment) return false;
        if (q && ![c.name, c.service, c.hostname, c.username, c.url, c.description].join(' ').toLowerCase().includes(q)) return false;
        return true;
      });
      return U.sortBy(rows, SORT_GET[state.sort.key], state.sort.dir);
    }

    async function draw() {
      const rows = filtered();
      view.querySelector('[data-count]').textContent = `${rows.length} of ${creds.length} credentials`;
      if (!creds.length) {
        body.innerHTML = ui.emptyState({ icon: 'key', title: 'No credentials yet', text: 'Add environment references such as database hosts, admin logins or service endpoints.', action: `<button class="btn btn-primary" data-action="add">${icon('plus', 16)} Add Credential</button>` });
        return;
      }
      body.innerHTML = ui.table({
        rows, sort: state.sort, empty: 'No credentials match the filters.',
        rowAttrs: (c) => `class="cred-row" data-action="details" data-id="${c.id}" tabindex="0"`,
        columns: [
          { label: 'Name', sortKey: 'name', render: (c) => `<span class="cell-trunc strong" title="${esc(c.name)}">${esc(c.name)}</span>${c.service ? `<span class="cell-trunc muted small" title="${esc(c.service)}">${esc(c.service)}</span>` : ''}` },
          { label: 'Environment', sortKey: 'environment', className: 'nowrap', render: (c) => ui.badge(c.environment) },
          { label: 'Username', sortKey: 'username', render: (c) => (c.username ? `<span class="cell-with-act">${cell(c.username, 'mono')}<button class="icon-btn" data-action="copy-user" data-id="${c.id}" title="Copy username" aria-label="Copy username">${icon('copy', 14)}</button></span>` : '<span class="muted">—</span>') },
          { label: 'Password', className: 'nowrap', render: (c) => {
            if (!c.hasSecret) return '<span class="muted">Not stored</span>';
            const show = revealed.has(c.id); const st = statuses[c.id];
            return `<span class="cell-with-act"><span class="mono secret cell-trunc" data-secret="${c.id}">${show ? '' : '••••••••'}</span>
              <button class="icon-btn" data-action="toggle" data-id="${c.id}" title="${show ? 'Hide' : 'Show'} password" aria-label="${show ? 'Hide' : 'Show'} password">${icon(show ? 'eyeOff' : 'eye', 14)}</button>
              <button class="icon-btn" data-action="copy-secret" data-id="${c.id}" title="Copy password" aria-label="Copy password">${icon('copy', 14)}</button>
              ${st === 'locked' ? `<span class="hint" title="Vault locked">${icon('lock', 12)}</span>` : st === 'missing' ? `<span class="hint warn" title="Not available (session-only secrets are cleared on refresh)">${icon('alert', 12)}</span>` : ''}</span>`;
          } },
          { label: 'Host', sortKey: 'host', className: 'cell-grow', render: (c) => cell([c.hostname, c.port != null ? c.port : null].filter((x) => x !== null && x !== '').join(':'), 'mono') },
          { label: 'URL', className: 'cell-grow', render: (c) => (c.url ? `<a class="cell-trunc link" href="${esc(c.url)}" target="_blank" rel="noopener noreferrer" title="${esc(c.url)}" data-stop>${esc(c.url)}</a>` : '<span class="muted">—</span>') },
          { label: 'Updated', sortKey: 'updatedAt', className: 'nowrap', render: (c) => U.fmtDate(U.toDateStr(new Date(c.updatedAt))) },
          { label: 'Actions', className: 'actions', render: (c) => ui.rowActions(c.id, [{ action: 'edit', icon: 'edit', label: 'Edit' }, { action: 'delete', icon: 'trash', label: 'Delete', danger: true }]) },
        ],
      });
      // Revealed secrets are filled via textContent (never as HTML).
      for (const id of revealed) {
        const el = body.querySelector(`[data-secret="${id}"]`);
        if (el) el.textContent = (await SEC.getSecret(id).catch(() => null)) || '••••••••';
      }
    }
    draw();

    const rerender = () => render(view, project);
    view.querySelectorAll('[data-f]').forEach((el) => {
      const handler = () => { state[el.dataset.f] = el.value; draw(); };
      el.addEventListener(el.dataset.f === 'q' ? 'input' : 'change', el.dataset.f === 'q' ? U.debounce(handler, 150) : handler);
    });
    // Links inside a row open normally without also opening the details modal.
    body.addEventListener('click', (e) => { if (e.target.closest('[data-stop]')) e.stopPropagation(); }, true);
    const byId = (id) => creds.find((c) => c.id === id);

    ui.delegate(view, {
      add: () => openForm(project, null, { onSaved: rerender, services }),
      details: (el) => viewDetails(project, byId(el.dataset.id), { onChange: rerender, services }),
      edit: (el) => openForm(project, byId(el.dataset.id), { onSaved: rerender, services }),
      delete: async (el) => { if (await remove(byId(el.dataset.id))) rerender(); },
      sort: (el) => { const k = el.dataset.key; state.sort = { key: k, dir: state.sort.key === k && state.sort.dir === 'asc' ? 'desc' : (k === 'updatedAt' && state.sort.key !== k ? 'desc' : 'asc') }; draw(); },
      'copy-user': async (el) => { const ok = await U.copyText(byId(el.dataset.id).username); ui.toast(ok ? 'Username copied.' : 'Copy failed.', ok ? 'success' : 'error'); },
      'copy-secret': async (el) => {
        const cred = byId(el.dataset.id);
        const wasLocked = statuses[cred.id] === 'locked';
        const s = await obtainSecret(cred);
        if (s == null) return;
        const ok = await U.copyText(s);
        ui.toast(ok ? 'Password copied to clipboard.' : 'Copy failed.', ok ? 'success' : 'error');
        if (wasLocked) rerender();
      },
      toggle: async (el) => {
        const cred = byId(el.dataset.id);
        if (revealed.has(cred.id)) { revealed.delete(cred.id); draw(); return; }
        const wasLocked = statuses[cred.id] === 'locked';
        const s = await obtainSecret(cred);
        if (s == null) return;
        revealed.add(cred.id);
        if (wasLocked) rerender(); else draw();
      },
      'enable-vault': async () => { if (await enableVault()) rerender(); },
      unlock: async () => { if (await unlockVault()) rerender(); },
      lock: () => { SEC.lock(); revealed.clear(); ui.toast('Vault locked.', 'info'); rerender(); },
      'disable-vault': async () => { if (await disableVault()) { revealed.clear(); rerender(); } },
    });
  }

  return { render };
})();
