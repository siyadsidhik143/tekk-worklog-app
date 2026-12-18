/**
 * notepad.js — per-project Notepad (demo prep, review points, meeting notes…).
 * Full-page note listing (search, sortable columns, pinned first) + a minimal popup
 * editor for new and existing notes: a heading, one formatting toolbar row (heading, bold,
 * italic, underline, lists, checklist, alignment, quote, code, clear) and a large rich-text
 * area that fill the window; Save / Cancel always visible (unsaved changes confirmed).
 */
OWT.modules = OWT.modules || {};

OWT.modules.notepad = (() => {
  const U = OWT.utils;
  const ui = OWT.ui;
  const C = OWT.constants;
  const D = OWT.data;
  const icon = OWT.icon;
  const esc = U.escapeHtml;

  const DEMO_FIELDS = [
    ['featureName', 'Feature Name', 1], ['sequence', 'Demo Sequence', 3], ['keyFunctionality', 'Key Functionality to Demonstrate', 3],
    ['talkingPoints', 'Important Talking Points', 3], ['limitations', 'Known Limitations', 2], ['questions', 'Questions or Clarifications to Discuss', 2],
  ];
  const REVIEW_FIELDS = [
    ['feedback', 'Review Feedback', 3], ['issues', 'Issues Identified', 3], ['changesRequested', 'Changes Requested', 2],
    ['actionItems', 'Action Items', 3], ['followUps', 'Follow-up Points', 2], ['relatedTickets', 'Related Ticket IDs', 1],
  ];

  const fresh = () => ({ q: '', sort: { key: 'updatedAt', dir: 'desc' } });
  let state = fresh();
  let stateProject = null;
  // Keep filters/search/view across a browser refresh (sessionStorage, this tab only).
  OWT.pageState.track('notepad', () => (stateProject ? { projectId: stateProject, state } : null));

  /* ---------------- Export helpers ---------------- */
  const hasStructure = (n) => n.category === 'Demo Preparation' || C.REVIEW_NOTE_CATEGORIES.includes(n.category);

  function noteToMarkdown(n) {
    const lines = [`# ${n.title}`, '', `- **Category:** ${n.category}`, `- **Priority:** ${n.priority}`];
    if (n.ticketId) lines.push(`- **Related Ticket:** ${n.ticketId}`);
    if ((n.tags || []).length) lines.push(`- **Tags:** ${n.tags.join(', ')}`);
    lines.push(`- **Created:** ${U.fmtDateTime(n.createdAt)}`, `- **Last Updated:** ${U.fmtDateTime(n.updatedAt)}`, '');
    if (n.content) lines.push(n.content, '');
    const section = (title, fields, obj) => {
      const filled = fields.filter(([k]) => obj && obj[k]);
      if (!filled.length) return;
      lines.push(`## ${title}`, '');
      filled.forEach(([k, label]) => lines.push(`### ${label}`, '', obj[k], ''));
    };
    if (n.category === 'Demo Preparation') section('Demo Preparation', DEMO_FIELDS, n.demo);
    if (C.REVIEW_NOTE_CATEGORIES.includes(n.category)) section('Review Points', REVIEW_FIELDS, n.review);
    return lines.join('\n');
  }

  function noteToText(n) {
    return noteToMarkdown(n)
      .replace(/^#{1,6}\s+(.*)$/gm, (_, t) => `${t}\n${'-'.repeat(Math.min(60, t.length))}`)
      .replace(/\*\*([^*]+)\*\*/g, '$1');
  }

  function exportNotes(project, notes, format) {
    if (!notes.length) { ui.toast('No notes to export.', 'warning'); return; }
    const sep = format === 'md' ? '\n\n---\n\n' : '\n\n==============================\n\n';
    const header = format === 'md' ? `# ${project.name} – Notes\n\nExported ${U.fmtDateTime(U.nowIso())}\n\n---\n\n` : `${project.name} – Notes\nExported ${U.fmtDateTime(U.nowIso())}\n\n`;
    const body = notes.map(format === 'md' ? noteToMarkdown : noteToText).join(sep);
    const name = notes.length === 1 ? `${U.slug(project.name)}-${U.slug(notes[0].title)}` : `${U.slug(project.name)}-notes-${U.todayStr()}`;
    U.downloadFile(`${name}.${format}`, notes.length === 1 ? body : header + body, format === 'md' ? 'text/markdown' : 'text/plain');
    ui.toast(`Exported ${notes.length} note(s) as ${format.toUpperCase()}.`);
  }


  /* ---------------- Listing: search + sort ---------------- */
  const PRIORITY_RANK = { Low: 1, Medium: 2, High: 3 };
  const SORT_GET = {
    title: (n) => n.title.toLowerCase(), category: (n) => n.category, priority: (n) => PRIORITY_RANK[n.priority] || 0,
    ticketId: (n) => (n.ticketId || '').toLowerCase() || null, createdAt: (n) => n.createdAt, updatedAt: (n) => n.updatedAt,
  };
  const snippetOf = (n) => (n.content || Object.values(n.demo || {}).join(' ') || Object.values(n.review || {}).join(' '))
    .replace(/[#*`>\-[\]]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140);

  function applyFilters(notes) {
    const q = state.q.trim().toLowerCase();
    const rows = notes.filter((n) => !q || [n.title, n.content, n.ticketId, n.category, (n.tags || []).join(' '), ...Object.values(n.demo || {}), ...Object.values(n.review || {})].join(' ').toLowerCase().includes(q));
    const key = SORT_GET[state.sort.key] ? state.sort.key : 'updatedAt';
    const sorted = U.sortBy(rows, SORT_GET[key], state.sort.dir);
    return [...sorted.filter((n) => n.pinned), ...sorted.filter((n) => !n.pinned)]; // pinned notes stay on top
  }

  /* ---------------- Popup editor (create + edit) ---------------- */

  /* ---------------- Rich text: sanitising + Markdown conversion ----------------
   * Notes keep two forms of the text:
   *   contentHtml — the formatted text shown in the editor (sanitised, allow-listed tags only)
   *   content     — a Markdown/plain mirror used for search, previews, copy and MD/TXT export
   * Older notes only have `content` (Markdown); they're converted when opened.
   */
  const RT_ALLOWED = new Set(['P', 'DIV', 'BR', 'STRONG', 'B', 'EM', 'I', 'U', 'CODE', 'PRE', 'H3', 'H4', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'A']);
  const RT_RENAME = { H1: 'H3', H2: 'H3', H5: 'H4', H6: 'H4' };
  const RT_DROP = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'IMG', 'SVG', 'VIDEO', 'AUDIO', 'CANVAS', 'FORM', 'INPUT', 'BUTTON', 'SELECT', 'TEXTAREA', 'LINK', 'META', 'TITLE', 'HEAD', 'NOSCRIPT', 'TEMPLATE']);
  const RT_ALIGN = ['left', 'center', 'right', 'justify'];

  function rtClean(src, dst) {
    for (const n of [...src.childNodes]) {
      if (n.nodeType === 3) { dst.appendChild(document.createTextNode(n.textContent)); continue; }
      if (n.nodeType !== 1) continue;
      const tag = RT_RENAME[n.tagName] || n.tagName;
      if (RT_DROP.has(tag) || n.classList.contains('md-box')) continue;
      if (!RT_ALLOWED.has(tag)) { rtClean(n, dst); continue; } // unknown tag → keep its text only
      let el;
      if (tag === 'A') {
        const href = n.getAttribute('href') || '';
        if (!/^(https?:|mailto:)/i.test(href)) { rtClean(n, dst); continue; }
        el = document.createElement('a');
        el.setAttribute('href', href); el.setAttribute('target', '_blank'); el.setAttribute('rel', 'noopener noreferrer');
      } else el = document.createElement(tag);
      const align = ((n.style && n.style.textAlign) || n.getAttribute('align') || '').toLowerCase();
      if (RT_ALIGN.includes(align) && /^(P|DIV|H3|H4|LI|BLOCKQUOTE)$/.test(tag)) el.style.textAlign = align;
      if (tag === 'UL' && n.classList.contains('checklist')) el.className = 'checklist';
      if (tag === 'LI' && n.classList.contains('done')) el.className = 'done';
      rtClean(n, el);
      dst.appendChild(el);
    }
  }
  /** Allow-list sanitiser: parses in an inert <template>, rebuilds only safe nodes. */
  function sanitizeHtml(html) {
    const t = document.createElement('template');
    t.innerHTML = String(html || '');
    const out = document.createElement('div');
    rtClean(t.content, out);
    return out.innerHTML;
  }
  /** Older Markdown notes → editor HTML (checklists keep their state). */
  function markdownToHtml(md) {
    const t = document.createElement('template');
    t.innerHTML = ui.renderMarkdown(md || '');
    t.content.querySelectorAll('li.md-check').forEach((li) => { if (li.parentElement) li.parentElement.classList.add('checklist'); });
    // The Markdown renderer maps ## → h4 and ### → h5; the editor uses h3/h4 for those (## / ###).
    t.content.querySelectorAll('h4').forEach((h) => { const n = document.createElement('h3'); n.append(...h.childNodes); h.replaceWith(n); });
    return sanitizeHtml(t.innerHTML);
  }
  function mdInline(node) {
    let s = '';
    for (const n of node.childNodes) {
      if (n.nodeType === 3) { s += n.textContent; continue; }
      if (n.nodeType !== 1) continue;
      const t = n.tagName; const inner = mdInline(n);
      if (t === 'STRONG' || t === 'B') s += inner.trim() ? `**${inner}**` : inner;
      else if (t === 'EM' || t === 'I') s += inner.trim() ? `*${inner}*` : inner;
      else if (t === 'CODE') s += `\`${n.textContent}\``;
      else if (t === 'BR') s += '\n';
      else if (t === 'A') s += inner || n.getAttribute('href');
      else if (/^(UL|OL|P|DIV|H3|H4|BLOCKQUOTE|PRE)$/.test(t)) s += `\n${mdBlocks(n).join('\n')}`;
      else s += inner; // U and anything else: plain text (Markdown has no underline)
    }
    return s;
  }
  function mdBlocks(root, depth = 0) {
    const out = []; let buf = '';
    const flush = () => { if (buf.trim()) out.push(...buf.split('\n')); buf = ''; };
    for (const n of root.childNodes) {
      if (n.nodeType === 3) { buf += n.textContent; continue; }
      if (n.nodeType !== 1) continue;
      const t = n.tagName;
      if (t === 'BR') { flush(); continue; }
      if (/^(STRONG|B|EM|I|U|CODE|A)$/.test(t)) { buf += mdInline({ childNodes: [n] }); continue; }
      flush();
      if (t === 'H3') out.push(`## ${mdInline(n).trim()}`);
      else if (t === 'H4') out.push(`### ${mdInline(n).trim()}`);
      else if (t === 'BLOCKQUOTE') mdBlocks(n).forEach((l) => out.push(`> ${l}`));
      else if (t === 'PRE') out.push('```', ...n.textContent.split('\n'), '```');
      else if (t === 'UL' || t === 'OL') {
        let i = 0;
        for (const li of n.children) {
          if (li.tagName !== 'LI') continue;
          i++;
          const nested = [...li.children].filter((c) => c.tagName === 'UL' || c.tagName === 'OL');
          const clone = li.cloneNode(true);
          [...clone.children].filter((c) => c.tagName === 'UL' || c.tagName === 'OL').forEach((c) => c.remove());
          const marker = t === 'OL' ? `${i}. ` : (n.classList.contains('checklist') ? (li.classList.contains('done') ? '- [x] ' : '- [ ] ') : '- ');
          out.push(`${'  '.repeat(depth)}${marker}${mdInline(clone).replace(/\n+/g, ' ').trim()}`);
          nested.forEach((sub) => out.push(...mdBlocks({ childNodes: [sub] }, depth + 1)));
        }
      } else out.push(...mdInline(n).replace(/^\n+/, '').split('\n'));
    }
    flush();
    return out;
  }
  /**
   * Browsers' editing commands sometimes nest lists/blocks inside a <p> or leave bare
   * text at the top level. Lift nested blocks out and wrap stray top-level text in <div>.
   */
  function normalizeBlocks(root) {
    const BLOCK = /^(UL|OL|BLOCKQUOTE|PRE|H3|H4|P|DIV)$/;
    [...root.querySelectorAll('p, div')].reverse().forEach((p) => {
      const inner = [...p.children].filter((c) => BLOCK.test(c.tagName));
      if (!inner.length) return;
      const frag = document.createDocumentFragment();
      let line = null;
      [...p.childNodes].forEach((n) => {
        if (n.nodeType === 1 && BLOCK.test(n.tagName)) { line = null; frag.appendChild(n); return; }
        if (n.nodeType === 3 && !n.textContent.trim()) return;
        if (n.nodeType === 1 && n.tagName === 'BR' && !line) return;
        if (!line) { line = document.createElement('div'); if (p.style.textAlign) line.style.textAlign = p.style.textAlign; frag.appendChild(line); }
        line.appendChild(n);
      });
      p.replaceWith(frag);
    });
    let line = null;
    [...root.childNodes].forEach((n) => {
      const inline = n.nodeType === 3 ? !!n.textContent.trim() : (n.nodeType === 1 && !BLOCK.test(n.tagName) && n.tagName !== 'BR');
      if (inline) { if (!line) { line = document.createElement('div'); root.insertBefore(line, n); } line.appendChild(n); } else line = null;
    });
  }
  function htmlToMarkdown(html) {
    const t = document.createElement('template');
    t.innerHTML = html;
    return mdBlocks(t.content).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  /* ---------------- Links ---------------- */
  const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>"'`]+/gi;
  const HAS_URL = /\b(?:https?:\/\/|www\.)\S/i;
  const SAFE_HREF = /^(https?:|mailto:)/i;
  /** Trims punctuation that usually ends a sentence rather than the URL ("see x.com/a)." → "x.com/a"). */
  function trimUrl(u) {
    let url = u.replace(/[.,;:!?'"]+$/, '');
    while (url.endsWith(')') && (url.match(/\(/g) || []).length < (url.match(/\)/g) || []).length) url = url.slice(0, -1).replace(/[.,;:!?'"]+$/, '');
    while (/[\]}]$/.test(url)) url = url.slice(0, -1);
    return url;
  }
  const hrefOf = (url) => (/^www\./i.test(url) ? `https://${url}` : url);
  function makeLink(href, text) {
    const a = document.createElement('a');
    a.setAttribute('href', href); a.setAttribute('target', '_blank'); a.setAttribute('rel', 'noopener noreferrer');
    a.textContent = text;
    return a;
  }
  /** Wraps plain-text web addresses in links (skips text already in a link or in code). Returns true if anything changed. */
  function linkify(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (n.parentElement && n.parentElement.closest('a, code, pre') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    const nodes = [];
    let changed = false;
    while (walker.nextNode()) if (HAS_URL.test(walker.currentNode.textContent)) nodes.push(walker.currentNode);
    nodes.forEach((node) => {
      const text = node.textContent;
      const frag = document.createDocumentFragment();
      let last = 0;
      text.replace(URL_RE, (m, idx) => {
        const url = trimUrl(m);
        if (!url || /^www\.$/i.test(url)) return m;
        if (idx > last) frag.appendChild(document.createTextNode(text.slice(last, idx)));
        frag.appendChild(makeLink(hrefOf(url), url));
        last = idx + url.length;
        return m;
      });
      if (!last) return;
      if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
      node.replaceWith(frag);
      changed = true;
    });
    return changed;
  }
  /** Opens a note link in a new browser tab; the app tab never navigates. */
  function openLink(a) {
    const href = a && a.getAttribute('href');
    if (!href || !SAFE_HREF.test(href)) return;
    const w = window.open(href, '_blank', 'noopener,noreferrer');
    if (w) w.opener = null;
  }

  /* ---------------- Popup editor ---------------- */
  const TOOLS = [
    ['heading', 'heading', 'Heading'], '|',
    ['bold', 'bold', 'Bold (Ctrl+B)'], ['italic', 'italic', 'Italic (Ctrl+I)'], ['underline', 'underline', 'Underline (Ctrl+U)'], '|',
    ['ul', 'list', 'Bulleted list'], ['ol', 'listOrdered', 'Numbered list'], ['check', 'listChecks', 'Checklist'], '|',
    ['left', 'alignLeft', 'Align left'], ['center', 'alignCenter', 'Align centre'], ['right', 'alignRight', 'Align right'], '|',
    ['quote', 'quote', 'Quote'], ['code', 'code', 'Code'], '|',
    ['clear', 'clearFormat', 'Clear formatting'],
  ];

  /**
   * Opens the note editor popup: heading, one-row formatting toolbar and a large
   * rich-text area, sized to the window (no inner scrolling except the text itself);
   * Save / Cancel stay fixed at the bottom. note = existing record, or null for a new note.
   * Only title and text are edited; every other field of an existing note is kept.
   * Ctrl/Cmd+S saves in place (popup stays open, footer shows Saving… → Saved and the
   * last-updated time); the Save button saves and closes.
   */
  async function openEditor(project, note, { onSaved } = {}) {
    const startedNew = !note;
    let current = note || null; // the stored record; set on the first save of a new note

    const body = ui.h(`<div class="ne">
      <div class="ne-head">
        <input class="ne-title" data-e="title" maxlength="200" placeholder="Heading" aria-label="Note heading" />
        <button type="button" class="icon-btn ne-close" data-e="close" title="Close" aria-label="Close">${icon('x', 18)}</button>
      </div>
      <div class="ne-toolbar" role="toolbar" aria-label="Text formatting">
        ${TOOLS.map((t) => (t === '|' ? '<span class="ne-sep" aria-hidden="true"></span>'
          : `<button type="button" class="ne-tool" data-cmd="${t[0]}" title="${t[2]}" aria-label="${t[2]}" aria-pressed="false">${icon(t[1], 16)}</button>`)).join('')}
      </div>
      <div class="ne-rich" data-e="content" contenteditable="true" role="textbox" aria-multiline="true" aria-label="Note text" data-placeholder="Write your note…" spellcheck="true"></div>
    </div>`);
    const title = body.querySelector('[data-e="title"]');
    const ed = body.querySelector('[data-e="content"]');
    title.value = note ? note.title : '';
    ed.innerHTML = note ? (note.contentHtml ? sanitizeHtml(note.contentHtml) : markdownToHtml(note.content)) : '';
    if (!ed.innerHTML.trim()) ed.innerHTML = '<div><br></div>'; // typing always starts inside a line block
    normalizeBlocks(ed);
    linkify(ed); // plain web addresses in older notes become links
    // Compare the sanitised HTML, so UI-only changes (e.g. a link's hover title) don't count as edits.
    const snapshot = () => JSON.stringify([title.value, sanitizeHtml(ed.innerHTML)]);
    let baseline = snapshot(); // content as last saved; edits since then make the note dirty
    const isDirty = () => snapshot() !== baseline;
    const syncEmpty = () => ed.classList.toggle('is-empty', !ed.textContent.trim() && !ed.querySelector('li, ol, ul'));
    syncEmpty();

    /* --- formatting commands (operate on the current selection) --- */
    const exec = (cmd, val = null) => document.execCommand(cmd, false, val);
    const blockOf = () => {
      const sel = window.getSelection();
      const n = sel && sel.anchorNode;
      const el = n && (n.nodeType === 1 ? n : n.parentElement);
      return el && ed.contains(el) ? el : null;
    };
    const inBlock = (tag) => { const el = blockOf(); return !!(el && el.closest(tag) && ed.contains(el.closest(tag))); };
    /** The top-level line (direct child of the editor) holding the caret; created if needed. */
    function currentLine() {
      let el = blockOf();
      if (!el || el === ed) {
        const sel = window.getSelection();
        const n = sel && sel.anchorNode;
        if (n && n.nodeType === 3 && n.parentNode === ed) { const d = document.createElement('div'); ed.insertBefore(d, n); d.appendChild(n); return d; }
        const d = document.createElement('div'); d.appendChild(document.createElement('br')); ed.appendChild(d); return d;
      }
      while (el.parentElement && el.parentElement !== ed) el = el.parentElement;
      return el;
    }
    function caretAtEnd(el) {
      const r = document.createRange(); r.selectNodeContents(el); r.collapse(false);
      const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(r);
    }
    /** Turns the current line into a new list (never merges into the list above). */
    function makeList(cls) {
      const line = currentLine();
      const ul = document.createElement('ul');
      if (cls) ul.className = cls;
      const li = document.createElement('li');
      if (/^(UL|OL)$/.test(line.tagName)) return;
      while (line.firstChild) li.appendChild(line.firstChild);
      if (!li.textContent.trim() && !li.querySelector('br')) li.appendChild(document.createElement('br'));
      ul.appendChild(li);
      line.replaceWith(ul);
      caretAtEnd(li);
    }
    function normalizeKeepCaret() {
      const sel = window.getSelection();
      const node = sel && sel.anchorNode; const off = sel ? sel.anchorOffset : 0;
      normalizeBlocks(ed);
      if (node && node.isConnected && ed.contains(node)) {
        const r = document.createRange();
        r.setStart(node, Math.min(off, node.nodeType === 3 ? node.length : node.childNodes.length));
        r.collapse(true); sel.removeAllRanges(); sel.addRange(r);
      }
    }
    function run(cmd) {
      ed.focus();
      switch (cmd) {
        case 'heading': exec('formatBlock', inBlock('h3') ? '<p>' : '<h3>'); break;
        case 'bold': case 'italic': case 'underline': exec(cmd); break;
        case 'ul': {
          const ul = blockOf() && blockOf().closest('ul');
          if (ul && ed.contains(ul)) { if (ul.classList.contains('checklist')) ul.classList.remove('checklist'); else exec('insertUnorderedList'); }
          else if (blockOf() && blockOf().closest('ol')) exec('insertOrderedList'); // leave the numbered list first
          else makeList('');
          break;
        }
        case 'ol': exec('insertOrderedList'); break;
        case 'check': {
          const ul = blockOf() && blockOf().closest('ul');
          if (ul && ed.contains(ul)) ul.classList.toggle('checklist');
          else makeList('checklist');
          break;
        }
        case 'left': exec('justifyLeft'); break;
        case 'center': exec('justifyCenter'); break;
        case 'right': exec('justifyRight'); break;
        case 'quote': exec('formatBlock', inBlock('blockquote') ? '<p>' : '<blockquote>'); break;
        case 'code': {
          const sel = window.getSelection();
          const text = sel ? sel.toString() : '';
          if (text && !text.includes('\n')) exec('insertHTML', `<code>${esc(text)}</code>`);
          else exec('formatBlock', inBlock('pre') ? '<p>' : '<pre>');
          break;
        }
        case 'clear':
          exec('removeFormat');
          if (inBlock('h3') || inBlock('h4') || inBlock('blockquote') || inBlock('pre')) exec('formatBlock', '<p>');
          break;
        default: break;
      }
      normalizeKeepCaret();
      syncEmpty();
      syncTools();
      onEdit();
    }
    function syncTools() {
      const el = blockOf();
      const state = (q) => { try { return document.queryCommandState(q); } catch (e) { return false; } };
      const ul = el && el.closest('ul');
      const align = el ? getComputedStyle(el.closest('p, div, h3, h4, li, blockquote, pre') || ed).textAlign : 'left';
      const on = {
        heading: inBlock('h3'), bold: state('bold'), italic: state('italic'), underline: state('underline'),
        ul: !!ul && !ul.classList.contains('checklist'), ol: !!(el && el.closest('ol')), check: !!(ul && ul.classList.contains('checklist')),
        left: ['left', 'start'].includes(align), center: align === 'center', right: ['right', 'end'].includes(align),
        quote: inBlock('blockquote'), code: inBlock('pre') || !!(el && el.closest('code')),
      };
      body.querySelectorAll('[data-cmd]').forEach((b) => { const v = !!on[b.dataset.cmd]; b.classList.toggle('on', v); b.setAttribute('aria-pressed', v); });
    }
    try { document.execCommand('defaultParagraphSeparator', false, 'div'); document.execCommand('styleWithCSS', false, false); } catch (e) { /* older browsers */ }
    body.querySelectorAll('[data-cmd]').forEach((b) => {
      b.addEventListener('mousedown', (e) => e.preventDefault()); // keep the text selection
      b.addEventListener('click', () => run(b.dataset.cmd));
    });
    ed.addEventListener('input', syncEmpty);
    ed.addEventListener('keyup', syncTools);
    ed.addEventListener('mouseup', syncTools);
    ed.addEventListener('focus', syncTools);
    // Paste: keep only safe formatting.
    ed.addEventListener('paste', (e) => {
      const cd = e.clipboardData;
      if (!cd) return;
      e.preventDefault();
      const html = cd.getData('text/html');
      if (html) exec('insertHTML', sanitizeHtml(html));
      else exec('insertText', cd.getData('text/plain'));
      syncEmpty();
    });
    /* --- links: auto-link typed / pasted addresses; click opens them in a new tab --- */
    function caretOffset() {
      const sel = window.getSelection();
      if (!sel || !sel.rangeCount || !ed.contains(sel.anchorNode)) return null;
      const r = document.createRange(); r.selectNodeContents(ed); r.setEnd(sel.anchorNode, sel.anchorOffset);
      return r.toString().length;
    }
    function setCaretOffset(pos) {
      const walker = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT);
      let n; let left = pos;
      while ((n = walker.nextNode())) {
        if (left <= n.length) {
          // at the very end of a link, put the caret just after it so typing doesn't extend the link
          let node = n; let off = left;
          const a = n.parentElement && n.parentElement.closest('a');
          if (a && off === n.length && n === a.lastChild) {
            let next = a.nextSibling;
            if (!next || next.nodeType !== 3) { next = document.createTextNode(''); a.after(next); }
            node = next; off = 0;
          }
          const r = document.createRange(); r.setStart(node, off); r.collapse(true);
          const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(r);
          return;
        }
        left -= n.length;
      }
    }
    function linkifyKeepCaret() {
      const pos = document.activeElement === ed ? caretOffset() : null;
      if (!linkify(ed)) return;
      if (pos !== null) setCaretOffset(pos);
    }
    ed.addEventListener('keyup', (e) => { if (e.key === ' ' || e.key === 'Enter' || e.key === 'Tab') { linkifyKeepCaret(); onEdit(); } });
    ed.addEventListener('paste', () => setTimeout(() => { linkifyKeepCaret(); onEdit(); }, 0));
    const linkAt = (e) => { const a = e.target.closest && e.target.closest('a[href]'); return a && ed.contains(a) ? a : null; };
    ed.addEventListener('click', (e) => {
      const a = linkAt(e);
      if (!a) return;
      e.preventDefault(); // never follow the link inside the app tab
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed && sel.toString().trim()) return; // selecting text across a link
      openLink(a);
    });
    ed.addEventListener('auxclick', (e) => { const a = linkAt(e); if (a && e.button === 1) { e.preventDefault(); openLink(a); } });
    ed.addEventListener('mouseover', (e) => { const a = linkAt(e); if (a && !a.title) a.title = `${a.getAttribute('href')} — opens in a new tab`; });
    // Checklist: click the box to tick / untick.
    ed.addEventListener('click', (e) => {
      const li = e.target.closest('ul.checklist > li');
      if (!li || !ed.contains(li)) return;
      if (e.clientX - li.getBoundingClientRect().left < 24) { li.classList.toggle('done'); e.preventDefault(); onEdit(); }
    });

    /* --- save status (footer): Saving… → Saved · Last updated … --- */
    const status = ui.h(`<span class="ne-status" role="status" aria-live="polite">
      <span class="ne-state" data-state="idle"></span><span class="ne-updated"></span><span class="ne-keys">Ctrl+S to save</span></span>`);
    const stateEl = status.querySelector('.ne-state');
    const updatedEl = status.querySelector('.ne-updated');
    const STATE_LABEL = { saving: 'Saving…', saved: 'Saved', dirty: 'Unsaved changes', error: 'Not saved' };
    const setState = (st) => {
      const label = STATE_LABEL[st] || '';
      stateEl.dataset.state = st;
      stateEl.innerHTML = label ? `${st === 'saved' ? icon('check', 13) : '<span class="ne-dot" aria-hidden="true"></span>'}${label}` : '';
    };
    const showUpdated = () => {
      updatedEl.textContent = current ? `Last updated: ${U.fmtDateTime(current.updatedAt)}` : '';
      updatedEl.title = current ? U.relTime(current.updatedAt) : '';
    };
    showUpdated();
    const onEdit = () => {
      const st = stateEl.dataset.state;
      if (st === 'saving') return;
      if (isDirty()) setState('dirty');
      else if (st === 'dirty') setState(current ? 'saved' : 'idle');
    };
    title.addEventListener('input', onEdit);
    ed.addEventListener('input', onEdit);

    let saving = null; // the save in progress (saves never overlap)
    /** Stores the note; the popup stays open. Returns the saved record, or null on failure. */
    async function persist() {
      if (saving) await saving.catch(() => {});
      const job = (async () => {
        setState('saving');
        const started = Date.now();
        linkifyKeepCaret();
        const html = sanitizeHtml(ed.innerHTML);
        const snap = snapshot();
        const data = { title: title.value.trim() || 'Untitled note', contentHtml: ed.textContent.trim() || /<(li|ul|ol)/.test(html) ? html : '', content: htmlToMarkdown(html) };
        const rec = current ? await D.notes.update(current.id, data) : await D.notes.create(project.id, data);
        await new Promise((res) => setTimeout(res, Math.max(0, 350 - (Date.now() - started)))); // keep "Saving…" readable
        current = rec;
        baseline = snap;
        showUpdated();
        setState(isDirty() ? 'dirty' : 'saved'); // typed more while saving → still unsaved
        if (onSaved) onSaved(rec);
        return rec;
      })();
      saving = job;
      try {
        return await job;
      } catch (err) {
        setState('error');
        ui.error(err, 'Could not save the note.');
        return null;
      } finally { if (saving === job) saving = null; }
    }
    /** Save button: save, then close the popup. */
    async function saveAndClose(m, btn) {
      if (btn) btn.disabled = true;
      const wasNew = !current;
      try {
        const rec = await persist();
        if (!rec) return;
        m.close(rec);
        ui.toast(wasNew ? 'Note created.' : 'Note saved.');
      } finally { if (btn) btn.disabled = false; }
    }
    const confirmDiscard = async () => !isDirty() || ui.confirm({
      title: 'Discard changes?', message: !current ? 'This new note has not been saved.' : 'Your changes to this note have not been saved.', confirmText: 'Discard', danger: true,
    });

    return new Promise((resolve) => {
      const m = ui.modal({
        title: startedNew ? 'New note' : 'Edit note', body, size: 'xl', className: 'note-modal', showHeader: false,
        actions: [
          { label: 'Cancel', onClick: (mm) => mm.requestClose() },
          { label: startedNew ? 'Create note' : 'Save', variant: 'primary', icon: 'check', onClick: saveAndClose },
        ],
        beforeClose: confirmDiscard,
        onClose: (r) => { activeEditor = null; resolve(r); },
      });
      const saveBtn = m.footer.querySelector('.btn-primary');
      body.querySelector('[data-e="close"]').addEventListener('click', () => m.requestClose());
      m.footer.prepend(status);
      // Once a new note is stored, the primary button becomes a plain "Save".
      const relabel = () => {
        if (!current) return;
        const label = [...saveBtn.childNodes].find((n) => /Create note/.test(n.textContent));
        if (label) label.textContent = label.textContent.replace('Create note', 'Save');
      };
      // Ctrl/Cmd+S: save in place; the popup stays open.
      m.el.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 's') {
          e.preventDefault(); e.stopPropagation();
          persist().then(relabel);
        }
      });
      title.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ed.focus(); } });
      activeEditor = { isDirty, save: () => saveAndClose(m, saveBtn), close: () => m.close() };
      setTimeout(() => (startedNew ? title : ed).focus(), 60);
    });
  }
  let activeEditor = null;

  /* ---------------- Page: full-page listing ---------------- */
  async function render(view, project) {
    if (stateProject !== project.id) {
      state = OWT.pageState.restore('notepad', project.id, fresh());
      if (!state.sort || !SORT_GET[state.sort.key]) state.sort = fresh().sort;
      stateProject = project.id;
    }
    view.innerHTML = ui.loading();
    let notes = await D.notes.listByProject(project.id);

    view.innerHTML = `
      ${OWT.layout.pageHeader('Notepad', 'Demo preparation, review points, meeting notes and references for this project.', `
        <button class="btn btn-secondary" data-action="export-all" aria-haspopup="menu">${icon('download', 16)}<span>Export</span></button>
        <button class="btn btn-primary" data-action="new">${icon('plus', 16)}<span>Create New Note</span></button>`)}
      <div class="filters">
        <div class="search-box np-search">${icon('search', 16)}<input class="input" type="search" data-search placeholder="Search titles, content, tags or tickets…" value="${esc(state.q)}" aria-label="Search notes" /></div>
      </div>
      <p class="result-count" data-count></p>
      <div class="np-table" data-body></div>`;

    const body = view.querySelector('[data-body]');
    const refresh = async () => { notes = await D.notes.listByProject(project.id); draw(); };

    function draw() {
      const rows = applyFilters(notes);
      view.querySelector('[data-count]').textContent = `${rows.length} of ${notes.length} note${notes.length === 1 ? '' : 's'}`;
      if (!notes.length) {
        body.innerHTML = ui.emptyState({ icon: 'notepad', title: 'No notes yet', text: 'Capture demo preparation, review feedback, meeting notes and references for this project.', action: `<button class="btn btn-primary" data-action="new">${icon('plus', 16)} Create New Note</button>` });
        return;
      }
      body.innerHTML = ui.table({
        rows, sort: state.sort, empty: 'No notes match your search.',
        rowAttrs: (n) => `class="np-row" data-action="open" data-id="${n.id}" tabindex="0"`,
        columns: [
          { label: 'Title', sortKey: 'title', className: 'np-col-title', render: (n) => `<div class="np-title-cell">
              <span class="np-title-line"><strong>${esc(n.title)}</strong>${n.pinned ? `<span class="flag-pin" title="Pinned">${icon('pin', 13)}</span>` : ''}${n.favourite ? `<span class="flag-fav" title="Favourite">${icon('star', 13)}</span>` : ''}</span>
              <span class="np-snippet">${esc(snippetOf(n)) || '<span class="muted">Empty note</span>'}</span></div>` },
          { label: 'Category', sortKey: 'category', className: 'nowrap', render: (n) => `<button type="button" class="np-pick" data-action="set-category" data-id="${n.id}" title="Change category" aria-haspopup="menu">${ui.badge(n.category, 'muted')}${icon('chevronDown', 13)}</button>` },
          { label: 'Priority', sortKey: 'priority', className: 'nowrap', render: (n) => `<button type="button" class="np-pick np-prio" data-action="set-priority" data-id="${n.id}" title="Change priority" aria-haspopup="menu"><span class="prio prio-${esc(n.priority)}"></span>${esc(n.priority)}${icon('chevronDown', 13)}</button>` },
          { label: 'Created', sortKey: 'createdAt', className: 'nowrap', render: (n) => U.fmtDate(U.toDateStr(new Date(n.createdAt))) },
          { label: 'Last updated', sortKey: 'updatedAt', className: 'nowrap', render: (n) => `<span title="${esc(U.fmtDateTime(n.updatedAt))}">${U.relTime(n.updatedAt)}</span>` },
          { label: '', className: 'actions', render: (n) => `<div class="row-actions"><button class="icon-btn" data-action="row-menu" data-id="${n.id}" aria-label="More actions for ${esc(n.title)}" aria-haspopup="menu">${icon('more', 16)}</button></div>` },
        ],
      });
    }
    draw();

    const byId = (id) => notes.find((n) => n.id === id);
    const open = (n) => openEditor(project, n, { onSaved: refresh });
    view.querySelector('[data-search]').addEventListener('input', U.debounce((e) => { state.q = e.target.value; draw(); }, 150));

    async function quickUpdate(n, patch, msg) {
      await D.notes.update(n.id, patch, { silent: true });
      ui.toast(msg, 'info');
      await refresh();
    }
    ui.delegate(view, {
      new: () => open(null),
      open: (el) => open(byId(el.dataset.id)),
      sort: (el) => { const k = el.dataset.key; state.sort = { key: k, dir: state.sort.key === k && state.sort.dir === 'asc' ? 'desc' : (['createdAt', 'updatedAt', 'priority'].includes(k) && state.sort.key !== k ? 'desc' : 'asc') }; draw(); },
      'export-all': (el) => ui.menu(el, [
        { label: `Markdown (.md) — ${applyFilters(notes).length} note(s)`, icon: 'file', onClick: () => exportNotes(project, applyFilters(notes), 'md') },
        { label: 'Plain text (.txt)', icon: 'file', onClick: () => exportNotes(project, applyFilters(notes), 'txt') },
      ]),
      'set-category': (el) => {
        const n = byId(el.dataset.id);
        ui.menu(el, C.NOTE_CATEGORIES.map((c) => ({ label: c, icon: c === n.category ? 'check' : null, onClick: () => c !== n.category && quickUpdate(n, { category: c }, `Category set to ${c}.`) })));
      },
      'set-priority': (el) => {
        const n = byId(el.dataset.id);
        ui.menu(el, C.NOTE_PRIORITIES.map((pr) => ({ label: pr, icon: pr === n.priority ? 'check' : null, onClick: () => pr !== n.priority && quickUpdate(n, { priority: pr }, `Priority set to ${pr}.`) })));
      },
      'row-menu': (el) => {
        const n = byId(el.dataset.id);
        ui.menu(el, [
          { label: 'Open', icon: 'edit', onClick: () => open(n) },
          { label: n.pinned ? 'Unpin' : 'Pin to top', icon: 'pin', onClick: () => quickUpdate(n, { pinned: !n.pinned }, n.pinned ? 'Note unpinned.' : 'Note pinned.') },
          { label: n.favourite ? 'Remove favourite' : 'Mark as favourite', icon: 'star', onClick: () => quickUpdate(n, { favourite: !n.favourite }, n.favourite ? 'Removed from favourites.' : 'Marked as favourite.') },
          { label: 'Copy content', icon: 'copy', onClick: async () => { const t = hasStructure(n) ? noteToText(n) : n.content; const ok = t && await U.copyText(t); ui.toast(ok ? 'Note content copied.' : 'Nothing to copy.', ok ? 'success' : 'warning'); } },
          { label: 'Export as Markdown', icon: 'file', onClick: () => exportNotes(project, [n], 'md') },
          { label: 'Export as text', icon: 'file', onClick: () => exportNotes(project, [n], 'txt') },
          { divider: true },
          { label: 'Delete', icon: 'trash', danger: true, onClick: async () => {
            const ok = await ui.confirm({ title: 'Delete note?', message: `"${n.title}" will be permanently deleted.`, confirmText: 'Delete', danger: true });
            if (!ok) return;
            await D.notes.remove(n.id);
            ui.toast('Note deleted.');
            await refresh();
          } },
        ]);
      },
    });

    // Leaving the page (link, back button) with an open, edited note: keep the work.
    OWT.router.onLeave(async () => {
      if (activeEditor) {
        if (activeEditor.isDirty()) await activeEditor.save(); else activeEditor.close();
      }
      window.onbeforeunload = null;
    });
    window.onbeforeunload = (e) => {
      if (!activeEditor || !activeEditor.isDirty()) return undefined;
      e.preventDefault(); e.returnValue = ''; return '';
    };

    if (OWT.modules.notepad.createOnOpen) {
      OWT.modules.notepad.createOnOpen = false;
      open(null);
    }
  }

  return { render, noteToMarkdown, createOnOpen: false };
})();
