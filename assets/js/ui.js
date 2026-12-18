/**
 * ui.js — reusable UI components: modals, confirm dialogs, toasts,
 * declarative forms, tables, badges, empty states and event delegation.
 */
OWT.ui = (() => {
  const U = OWT.utils;
  const esc = U.escapeHtml;
  const icon = OWT.icon;

  /** Create a DOM element from an HTML string. */
  function h(html) {
    const t = document.createElement('template');
    t.innerHTML = String(html).trim();
    return t.content.firstElementChild;
  }

  /* ---------------- Badges ---------------- */
  const TONES = {
    Todo: 'muted', Ready: 'info', Inprogress: 'primary', InReview: 'purple', 'Awaiting QA Build': 'warning',
    'QA Testing': 'pink', 'Ready for Release': 'teal', Released: 'success', Blocked: 'danger',
    Open: 'info', 'In Progress': 'primary', Done: 'success', 'On Hold': 'warning', Active: 'success', Completed: 'info', Archived: 'muted',
    Pending: 'warning', Deployed: 'success', Failed: 'danger', 'Rolled Back': 'purple',
    Low: 'muted', Medium: 'info', High: 'warning', Critical: 'danger',
    Present: 'success', Absent: 'danger', 'Half Day': 'warning', Leave: 'purple', Holiday: 'teal',
    Local: 'teal', Dev: 'info', QA: 'warning', UAT: 'purple', Production: 'danger',
    Bug: 'danger', Feature: 'primary', Enhancement: 'teal', 'Technical Debt': 'warning', Refactoring: 'purple', Research: 'muted',
  };
  const badge = (text, tone) => (text ? `<span class="badge badge-${tone || TONES[text] || 'muted'}">${esc(text)}</span>` : '');
  const toneOf = (text) => TONES[text] || 'muted';

  /* ---------------- Toasts ---------------- */
  function toast(message, type = 'success', timeout = 3200) {
    const root = document.getElementById('toast-root');
    const ic = { success: 'checkCircle', error: 'xCircle', warning: 'alert', info: 'info' }[type] || 'info';
    const el = h(`<div class="toast toast-${type}" role="${type === 'error' ? 'alert' : 'status'}">${icon(ic, 18)}<span>${esc(message)}</span><button class="toast-close" aria-label="Dismiss">${icon('x', 14)}</button></div>`);
    const close = () => { el.classList.add('leaving'); setTimeout(() => el.remove(), 200); };
    el.querySelector('.toast-close').onclick = close;
    root.appendChild(el);
    setTimeout(close, timeout);
  }
  /** Show a friendly error message (never a raw stack or secret). */
  function error(err, fallback = 'Something went wrong.') {
    const msg = (err && err.message) || fallback;
    toast(msg, 'error', 5000);
  }

  /* ---------------- Modals ---------------- */
  const openModals = [];
  /** beforeClose: optional async () => boolean, asked when the user dismisses (Esc, ✕, backdrop, requestClose). */
  function modal({ title, body = '', size = 'md', actions = [], onClose, className = '', beforeClose = null, showHeader = true }) {
    const root = document.getElementById('modal-root');
    const el = h(`
      <div class="modal-backdrop">
        <div class="modal modal-${size} ${className} ${showHeader ? '' : 'no-header'}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
          <div class="modal-header">
            <h2 class="modal-title">${esc(title)}</h2>
            <button class="icon-btn" data-close aria-label="Close">${icon('x')}</button>
          </div>
          <div class="modal-body"></div>
          ${actions.length ? '<div class="modal-footer"></div>' : ''}
        </div>
      </div>`);
    const bodyEl = el.querySelector('.modal-body');
    if (typeof body === 'string') bodyEl.innerHTML = body; else if (body) bodyEl.appendChild(body);
    const prevFocus = document.activeElement;
    let closed = false;

    function close(result) {
      if (closed) return;
      closed = true;
      el.classList.add('leaving');
      document.removeEventListener('keydown', onKey);
      setTimeout(() => el.remove(), 150);
      openModals.splice(openModals.indexOf(api), 1);
      if (prevFocus && prevFocus.focus) prevFocus.focus();
      if (onClose) onClose(result);
    }
    function onKey(e) {
      if (openModals[openModals.length - 1] !== api) return;
      if (e.key === 'Escape') { e.preventDefault(); requestClose(); }
      if (e.key === 'Tab') { // simple focus trap
        const f = [...el.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter((x) => !x.disabled && x.offsetParent !== null);
        if (!f.length) return;
        if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
        else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
      }
    }

    const footer = el.querySelector('.modal-footer');
    actions.forEach((a) => {
      const b = h(`<button class="btn btn-${a.variant || 'secondary'}" type="${a.type || 'button'}">${a.icon ? icon(a.icon, 16) : ''}<span>${esc(a.label)}</span></button>`);
      if (a.form) b.setAttribute('form', a.form);
      if (a.onClick) b.addEventListener('click', () => a.onClick(api, b));
      footer.appendChild(b);
    });
    el.querySelector('[data-close]').onclick = () => requestClose();
    el.addEventListener('mousedown', (e) => { if (e.target === el) el.dataset.downOnBackdrop = '1'; else delete el.dataset.downOnBackdrop; });
    el.addEventListener('click', (e) => { if (e.target === el && el.dataset.downOnBackdrop) requestClose(); });
    document.addEventListener('keydown', onKey);
    root.appendChild(el);
    let asking = false;
    async function requestClose(result) {
      if (closed || asking) return;
      if (beforeClose) {
        asking = true;
        try { if (!(await beforeClose(result))) return; } finally { asking = false; }
      }
      close(result);
    }
    const api = { el, body: bodyEl, close, requestClose, footer };
    openModals.push(api);
    setTimeout(() => {
      const first = bodyEl.querySelector('input:not([type=hidden]):not([readonly]), select, textarea') || el.querySelector('.modal-footer .btn-primary') || el.querySelector('[data-close]');
      if (first) first.focus();
    }, 30);
    return api;
  }

  /**
   * Confirmation dialog. Resolves true/false.
   * requireText: user must type this exact text to enable the confirm button.
   */
  function confirm({ title = 'Are you sure?', message = '', details = '', confirmText = 'Confirm', danger = false, requireText = null }) {
    return new Promise((resolve) => {
      let ok = false;
      const body = h(`<div class="confirm-body">
        <div class="confirm-icon ${danger ? 'danger' : ''}">${icon(danger ? 'alert' : 'info', 24)}</div>
        <div><p>${esc(message)}</p>${details}${requireText ? `<label class="field"><span class="field-label">Type <strong>${esc(requireText)}</strong> to confirm</span><input class="input" data-confirm-input autocomplete="off" /></label>` : ''}</div>
      </div>`);
      const m = modal({
        title, body, size: 'sm',
        actions: [
          { label: 'Cancel', onClick: (api) => api.close() },
          { label: confirmText, variant: danger ? 'danger' : 'primary', onClick: (api) => { ok = true; api.close(); } },
        ],
        onClose: () => resolve(ok),
      });
      if (requireText) {
        const btn = m.footer.querySelector(`.btn-${danger ? 'danger' : 'primary'}`);
        const input = body.querySelector('[data-confirm-input]');
        btn.disabled = true;
        input.addEventListener('input', () => { btn.disabled = input.value.trim() !== requireText; });
        input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !btn.disabled) btn.click(); });
      }
    });
  }

  /** Prompt for a single value (e.g. passphrase). Resolves value or null. */
  function prompt({ title, label, type = 'text', placeholder = '', help = '', confirmText = 'OK' }) {
    return new Promise((resolve) => {
      let value = null;
      const body = h(`<form class="form" novalidate><label class="field"><span class="field-label">${esc(label)}</span><input class="input" type="${type}" placeholder="${esc(placeholder)}" autocomplete="off" required /></label>${help ? `<p class="field-help">${esc(help)}</p>` : ''}</form>`);
      const input = body.querySelector('input');
      const submit = (api) => { value = input.value; api.close(); };
      const m = modal({ title, body, size: 'sm', actions: [{ label: 'Cancel', onClick: (a) => a.close() }, { label: confirmText, variant: 'primary', onClick: submit }], onClose: () => resolve(value) });
      body.addEventListener('submit', (e) => { e.preventDefault(); submit(m); });
    });
  }

  /* ---------------- Declarative forms ---------------- */
  /**
   * fields: [{ name, label, type, options, required, placeholder, help, span: 1|2, rows, readonly, attrs, section }]
   * types: text, textarea, select, date, time, number, url, email, password, checkbox, tags, hidden, file, html
   */
  function renderField(f, value) {
    const id = `f_${f.name}_${Math.random().toString(36).slice(2, 7)}`;
    const v = value == null ? '' : value;
    const req = f.required ? 'required' : '';
    const ro = f.readonly ? 'readonly' : '';
    const ph = f.placeholder ? `placeholder="${esc(f.placeholder)}"` : '';
    const attrs = f.attrs || '';
    let control = '';
    switch (f.type) {
      case 'section':
        return `<div class="form-section span-2"><h3>${esc(f.label)}</h3>${f.help ? `<p>${esc(f.help)}</p>` : ''}</div>`;
      case 'html':
        return `<div class="span-${f.span || 2}">${f.html}</div>`;
      case 'hidden':
        return `<input type="hidden" name="${f.name}" value="${esc(v)}" />`;
      case 'textarea':
        control = `<textarea class="input" id="${id}" name="${f.name}" rows="${f.rows || 3}" ${req} ${ro} ${ph} ${attrs}>${esc(v)}</textarea>`; break;
      case 'select': {
        const opts = (f.options || []).map((o) => (typeof o === 'object' ? o : { value: o, label: o }));
        control = `<select class="input" id="${id}" name="${f.name}" ${req} ${f.readonly ? 'disabled' : ''} ${attrs}>
          ${f.emptyOption !== undefined ? `<option value="">${esc(f.emptyOption)}</option>` : ''}
          ${opts.map((o) => `<option value="${esc(o.value)}" ${String(o.value) === String(v) ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}
        </select>`;
        break;
      }
      case 'checkbox':
        return `<label class="checkbox span-${f.span || 1}"><input type="checkbox" name="${f.name}" ${v ? 'checked' : ''} ${attrs}/> <span>${esc(f.label)}</span></label>`;
      case 'tags':
        control = `<input class="input" id="${id}" name="${f.name}" value="${esc(Array.isArray(v) ? v.join(', ') : v)}" ${ph} ${attrs}/>`; break;
      case 'password':
        control = `<div class="input-group"><input class="input" type="password" id="${id}" name="${f.name}" value="${esc(v)}" autocomplete="new-password" ${ph} ${attrs}/><button type="button" class="icon-btn" data-toggle-pw aria-label="Show or hide">${icon('eye', 16)}</button></div>`; break;
      default:
        control = `<input class="input" type="${f.type || 'text'}" id="${id}" name="${f.name}" value="${esc(v)}" ${req} ${ro} ${ph} ${attrs}/>`;
    }
    return `<div class="field span-${f.span || 1}" data-field="${f.name}">
      <label class="field-label" for="${id}">${esc(f.label)}${f.required ? ' <span class="req">*</span>' : ''}</label>
      ${control}
      ${f.help ? `<p class="field-help">${esc(f.help)}</p>` : ''}
      <p class="field-error" aria-live="polite"></p>
    </div>`;
  }

  function form(fields, values = {}) {
    const el = h(`<form class="form form-grid" novalidate>${fields.map((f) => renderField(f, values[f.name])).join('')}<button type="submit" hidden></button></form>`);
    el.querySelectorAll('[data-toggle-pw]').forEach((b) => b.addEventListener('click', () => {
      const inp = b.previousElementSibling;
      inp.type = inp.type === 'password' ? 'text' : 'password';
      b.innerHTML = icon(inp.type === 'password' ? 'eye' : 'eyeOff', 16);
    }));

    function getValues() {
      const out = {};
      for (const f of fields) {
        if (['section', 'html'].includes(f.type) || !f.name) continue;
        const input = el.elements[f.name];
        if (!input) continue;
        if (f.type === 'checkbox') out[f.name] = input.checked;
        else if (f.type === 'number') out[f.name] = input.value === '' ? null : Number(input.value);
        else out[f.name] = input.value;
      }
      return out;
    }
    function setErrors(errors = {}) {
      el.querySelectorAll('.field').forEach((fe) => { fe.classList.remove('has-error'); const p = fe.querySelector('.field-error'); if (p) p.textContent = ''; });
      let first = null;
      for (const [name, msg] of Object.entries(errors)) {
        const fe = el.querySelector(`[data-field="${name}"]`);
        if (!fe) continue;
        fe.classList.add('has-error');
        fe.querySelector('.field-error').textContent = msg;
        if (!first) first = fe.querySelector('input, select, textarea');
      }
      if (first) first.focus();
      return Object.keys(errors).length;
    }
    function checkRequired() {
      const v = getValues();
      const errors = {};
      fields.forEach((f) => { if (f.required && (v[f.name] == null || String(v[f.name]).trim() === '')) errors[f.name] = `${f.label} is required.`; });
      return errors;
    }
    return { el, getValues, setErrors, checkRequired };
  }

  /**
   * Modal + form + async submit with inline validation errors.
   * onSubmit(values) may throw ValidationError (field errors) or Error (toast).
   */
  function formModal({ title, fields, values = {}, submitText = 'Save', size = 'lg', onSubmit, onReady, extraActions = [] }) {
    const f = form(fields, values);
    let busy = false;
    const submit = async (api, btn) => {
      if (busy) return;
      const req = f.checkRequired();
      if (f.setErrors(req)) return;
      busy = true; if (btn) btn.disabled = true;
      try {
        const ok = await onSubmit(f.getValues(), f);
        if (ok !== false) api.close(true);
      } catch (err) {
        if (err && err.errors) {
          const shown = f.setErrors(err.errors);
          const unmapped = Object.keys(err.errors).filter((k) => !f.el.querySelector(`[data-field="${k}"]`));
          if (!shown || unmapped.length) toast(err.errors[unmapped[0]] || err.message, 'error', 5000);
        } else error(err);
      } finally {
        busy = false; if (btn) btn.disabled = false;
      }
    };
    const m = modal({
      title, body: f.el, size,
      actions: [...extraActions, { label: 'Cancel', onClick: (a) => a.close() }, { label: submitText, variant: 'primary', icon: 'check', onClick: submit }],
    });
    f.el.addEventListener('submit', (e) => { e.preventDefault(); submit(m, m.footer.querySelector('.btn-primary')); });
    if (onReady) onReady(f, m);
    return m;
  }

  /** Read-only detail view: sections = [{ label, value (html), full: bool }] */
  function details(rows) {
    return `<dl class="details">${rows.filter((r) => r && (r.always || (r.value != null && r.value !== '' && r.value !== '—'))).map((r) => `
      <div class="detail ${r.full ? 'full' : ''}"><dt>${esc(r.label)}</dt><dd>${r.value}</dd></div>`).join('')}</dl>`;
  }

  /** Multi-line plain text → safe HTML with line breaks. */
  const multiline = (t) => (t ? `<div class="pre-wrap">${esc(t)}</div>` : '');
  const link = (url, text) => (url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer" class="link">${esc(text || url)} ${icon('externalLink', 12)}</a>` : '');

  /* ---------------- Tables ---------------- */
  /** columns: [{ label, render(row) → html, className, sortKey }] */
  function table({ columns, rows, rowAttrs = () => '', empty = 'No records found.', sort = null }) {
    if (!rows.length) return emptyState({ icon: 'search', title: empty, text: 'Try adjusting the filters or add a new record.' });
    return `<div class="table-wrap"><table class="table">
      <thead><tr>${columns.map((c) => {
        const sorted = sort && c.sortKey && sort.key === c.sortKey;
        return `<th class="${c.className || ''} ${c.sortKey ? 'sortable' : ''}" ${c.sortKey ? `data-action="sort" data-key="${c.sortKey}" tabindex="0" aria-sort="${sorted ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}"` : ''}>${esc(c.label)}${sorted ? `<span class="sort-ind">${sort.dir === 'asc' ? '▲' : '▼'}</span>` : ''}</th>`;
      }).join('')}</tr></thead>
      <tbody>${rows.map((r) => `<tr ${rowAttrs(r)}>${columns.map((c) => `<td class="${c.className || ''}" data-label="${esc(c.label)}">${c.render(r)}</td>`).join('')}</tr>`).join('')}</tbody>
    </table></div>`;
  }

  function emptyState({ icon: ic = 'folder', title, text = '', action = '' }) {
    return `<div class="empty-state">${icon(ic, 40)}<h3>${esc(title)}</h3>${text ? `<p>${esc(text)}</p>` : ''}${action}</div>`;
  }

  const loading = (text = 'Loading…') => `<div class="loading"><div class="spinner"></div><span>${esc(text)}</span></div>`;

  /** Row action icon buttons. actions: [{ action, icon, label, danger }] */
  function rowActions(id, actions) {
    return `<div class="row-actions">${actions.map((a) => `<button class="icon-btn ${a.danger ? 'danger' : ''}" data-action="${a.action}" data-id="${esc(id)}" title="${esc(a.label)}" aria-label="${esc(a.label)}">${icon(a.icon, 16)}</button>`).join('')}</div>`;
  }

  /**
   * Delegated click handling: handlers keyed by data-action.
   * Idempotent per root: re-rendering into the same element replaces the
   * handlers instead of stacking duplicate listeners.
   */
  function delegate(root, handlers) {
    root._owtHandlers = handlers;
    if (root._owtDelegated) return;
    root._owtDelegated = true;
    const listener = (e) => {
      const target = e.target.closest('[data-action]');
      if (!target || !root.contains(target)) return;
      const fn = root._owtHandlers[target.dataset.action];
      if (!fn) return;
      e.preventDefault();
      Promise.resolve(fn(target, e)).catch((err) => error(err));
    };
    root.addEventListener('click', listener);
    root.addEventListener('keydown', (e) => {
      if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[data-action]:not(button):not(a):not(input):not(select)')) listener(e);
    });
  }

  function options(list, selected, emptyLabel) {
    return `${emptyLabel != null ? `<option value="">${esc(emptyLabel)}</option>` : ''}${list.map((o) => {
      const v = typeof o === 'object' ? o.value : o; const l = typeof o === 'object' ? o.label : o;
      return `<option value="${esc(v)}" ${String(v) === String(selected ?? '') ? 'selected' : ''}>${esc(l)}</option>`;
    }).join('')}`;
  }

  /** Project logo (uploaded image, icon, or initials). */
  function projectLogo(p, size = 'md') {
    if (p && p.logo) return `<span class="project-logo logo-${size}"><img src="${esc(p.logo)}" alt="${esc(p.name)} logo" /></span>`;
    const color = U.colorFor(p ? p.name : '?');
    if (p && p.icon && OWT.icon.has(p.icon)) return `<span class="project-logo logo-${size}" style="--logo-color:${color}">${icon(p.icon, size === 'sm' ? 16 : size === 'lg' ? 30 : 22)}</span>`;
    return `<span class="project-logo logo-${size}" style="--logo-color:${color}">${esc(U.initials(p ? p.name : '?'))}</span>`;
  }

  /* ---------------- Popover menu ---------------- */
  let openMenu = null;
  function closeMenu() {
    if (!openMenu) return;
    openMenu.el.remove();
    document.removeEventListener('mousedown', openMenu.outside, true);
    document.removeEventListener('keydown', openMenu.key, true);
    window.removeEventListener('resize', closeMenu);
    window.removeEventListener('scroll', closeMenu, true);
    const anchor = openMenu.anchor;
    openMenu = null;
    if (anchor && anchor.isConnected) anchor.setAttribute('aria-expanded', 'false');
  }
  /** items: [{ label, icon, onClick, danger, divider }] — anchored dropdown, Esc/outside click closes. */
  function menu(anchor, items) {
    const reopen = openMenu && openMenu.anchor === anchor;
    closeMenu();
    if (reopen) return;
    // When some items have an icon, give the others an empty slot so all labels line up.
    const gap = items.some((it) => it.icon) ? '<span class="menu-icon-gap" aria-hidden="true"></span>' : '';
    const el = h(`<div class="menu-pop" role="menu">${items.map((it, i) => (it.divider ? '<div class="menu-sep" role="separator"></div>'
      : `<button class="menu-item ${it.danger ? 'danger' : ''}" role="menuitem" data-i="${i}">${it.icon ? icon(it.icon, 15) : gap}<span>${esc(it.label)}</span></button>`)).join('')}</div>`);
    document.body.appendChild(el);
    const r = anchor.getBoundingClientRect();
    const mw = el.offsetWidth; const mh = el.offsetHeight;
    el.style.left = `${Math.max(8, Math.min(window.innerWidth - mw - 8, r.right - mw))}px`;
    el.style.top = `${r.bottom + mh + 6 > window.innerHeight ? Math.max(8, r.top - mh - 6) : r.bottom + 6}px`;
    el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-i]');
      if (!b) return;
      const it = items[Number(b.dataset.i)];
      closeMenu();
      Promise.resolve(it.onClick && it.onClick()).catch((err) => error(err));
    });
    const outside = (e) => { if (!el.contains(e.target) && e.target !== anchor && !anchor.contains(e.target)) closeMenu(); };
    const key = (e) => {
      const btns = [...el.querySelectorAll('.menu-item')];
      const idx = btns.indexOf(document.activeElement);
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMenu(); anchor.focus(); }
      if (e.key === 'ArrowDown') { e.preventDefault(); (btns[idx + 1] || btns[0]).focus(); }
      if (e.key === 'ArrowUp') { e.preventDefault(); (btns[idx - 1] || btns[btns.length - 1]).focus(); }
    };
    document.addEventListener('mousedown', outside, true);
    document.addEventListener('keydown', key, true);
    window.addEventListener('resize', closeMenu);
    window.addEventListener('scroll', closeMenu, true);
    anchor.setAttribute('aria-expanded', 'true');
    openMenu = { el, anchor, outside, key };
    const first = el.querySelector('.menu-item');
    if (first) first.focus();
  }

  /** Minimal, safe Markdown-ish renderer for notes (escapes first). */
  function renderMarkdown(src) {
    const lines = esc(src || '').split('\n');
    let html = '';
    let inList = false; let inCode = false;
    const inline = (s) => s
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>')
      .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>');
    const closeList = () => { if (inList) { html += '</ul>'; inList = false; } };
    for (const line of lines) {
      if (line.trim().startsWith('```')) { closeList(); html += inCode ? '</pre>' : '<pre>'; inCode = !inCode; continue; }
      if (inCode) { html += line + '\n'; continue; }
      let m;
      if ((m = line.match(/^(#{1,3})\s+(.*)$/))) { closeList(); html += `<h${m[1].length + 2}>${inline(m[2])}</h${m[1].length + 2}>`; continue; }
      if ((m = line.match(/^\s*[-*]\s+\[( |x)\]\s+(.*)$/i))) {
        if (!inList) { html += '<ul class="md-list">'; inList = true; }
        html += `<li class="md-check ${m[1].toLowerCase() === 'x' ? 'done' : ''}"><span class="md-box">${m[1].toLowerCase() === 'x' ? '✓' : ''}</span>${inline(m[2])}</li>`; continue;
      }
      if ((m = line.match(/^\s*[-*]\s+(.*)$/)) || (m = line.match(/^\s*\d+\.\s+(.*)$/))) {
        if (!inList) { html += '<ul class="md-list">'; inList = true; }
        html += `<li>${inline(m[1])}</li>`; continue;
      }
      if ((m = line.match(/^&gt;\s?(.*)$/))) { closeList(); html += `<blockquote>${inline(m[1])}</blockquote>`; continue; }
      closeList();
      html += line.trim() ? `<p>${inline(line)}</p>` : '';
    }
    closeList();
    if (inCode) html += '</pre>';
    return html;
  }

  return {
    h, badge, toneOf, toast, error, modal, confirm, prompt, form, formModal, details, multiline, link,
    table, emptyState, loading, rowActions, delegate, options, projectLogo, renderMarkdown, esc, menu, closeMenu,
  };
})();
