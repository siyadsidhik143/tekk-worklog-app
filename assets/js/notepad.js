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
  const RT_ALLOWED = new Set(['P', 'DIV', 'BR', 'STRONG', 'B', 'EM', 'I', 'U', 'S', 'SPAN', 'CODE', 'PRE', 'H3', 'H4', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'A']);
  const RT_RENAME = { H1: 'H3', H2: 'H3', H5: 'H4', H6: 'H4', STRIKE: 'S', DEL: 'S', FONT: 'SPAN' };

  /* Text styling choices (toolbar + editor settings). Only these values survive sanitising. */
  const FONTS = [
    { key: 'sans', label: 'Sans serif', css: 'Inter, "Segoe UI", system-ui, sans-serif' },
    { key: 'serif', label: 'Serif', css: 'Georgia, "Times New Roman", serif' },
    { key: 'mono', label: 'Monospace', css: '"Cascadia Code", Consolas, monospace' },
    { key: 'arial', label: 'Arial', css: 'Arial, Helvetica, sans-serif' },
    { key: 'verdana', label: 'Verdana', css: 'Verdana, Geneva, sans-serif' },
    { key: 'tahoma', label: 'Tahoma', css: 'Tahoma, Geneva, sans-serif' },
    { key: 'trebuchet', label: 'Trebuchet MS', css: '"Trebuchet MS", sans-serif' },
    { key: 'times', label: 'Times New Roman', css: '"Times New Roman", Times, serif' },
    { key: 'garamond', label: 'Garamond', css: 'Garamond, "Palatino Linotype", serif' },
    { key: 'courier', label: 'Courier New', css: '"Courier New", Courier, monospace' },
    { key: 'comic', label: 'Comic Sans MS', css: '"Comic Sans MS", "Comic Sans", cursive' },
  ];
  const firstFamily = (css) => String(css || '').split(',')[0].replace(/["']/g, '').trim().toLowerCase();
  const fontByCss = (css) => FONTS.find((f) => firstFamily(f.css) === firstFamily(css));
  const SIZES = [10, 12, 13, 14, 15, 16, 18, 20, 24, 28, 32, 40, 48];
  const LINE_HEIGHTS = [['1', 'Single (1.0)'], ['1.15', '1.15'], ['1.5', '1.5'], ['1.7', 'Default (1.7)'], ['2', 'Double (2.0)'], ['2.5', '2.5']];
  const TEXT_COLORS = ['#dc2626', '#ea580c', '#d97706', '#16a34a', '#0d9488', '#0284c7', '#2563eb', '#7c3aed', '#c026d3', '#db2777', '#64748b', '#94a3b8'];
  const HIGHLIGHTS = ['rgba(250, 204, 21, 0.4)', 'rgba(249, 115, 22, 0.35)', 'rgba(34, 197, 94, 0.3)', 'rgba(20, 184, 166, 0.3)', 'rgba(59, 130, 246, 0.3)', 'rgba(139, 92, 246, 0.3)', 'rgba(236, 72, 153, 0.3)', 'rgba(148, 163, 184, 0.35)'];
  const SAFE_COLOR = /^(#[0-9a-f]{3,8}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(,\s*(0|1|0?\.\d+)\s*)?\))$/i;
  const LH_VALUES = LINE_HEIGHTS.map((l) => l[0]);
  /** Safe inline styles for a span: colour, highlight, size and one of the listed fonts. */
  function safeSpanStyle(n) {
    const out = {};
    const st = n.style || {};
    const color = st.color || (n.tagName === 'FONT' && n.getAttribute('color')) || '';
    if (SAFE_COLOR.test(color.trim())) out.color = color.trim();
    const bg = st.backgroundColor || '';
    if (SAFE_COLOR.test(bg.trim())) out['background-color'] = bg.trim();
    const size = parseFloat(st.fontSize || '');
    if (/px$/.test(st.fontSize || '') && size >= 8 && size <= 72) out['font-size'] = `${size}px`;
    const face = st.fontFamily || (n.tagName === 'FONT' && n.getAttribute('face')) || '';
    const f = face && fontByCss(face);
    if (f) out['font-family'] = f.css;
    return out;
  }
  const RT_DROP = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'IMG', 'SVG', 'VIDEO', 'AUDIO', 'CANVAS', 'FORM', 'INPUT', 'BUTTON', 'SELECT', 'TEXTAREA', 'LINK', 'META', 'TITLE', 'HEAD', 'NOSCRIPT', 'TEMPLATE']);
  const RT_ALIGN = ['left', 'center', 'right', 'justify'];

  function rtClean(src, dst) {
    for (const n of [...src.childNodes]) {
      if (n.nodeType === 3) { const t = n.textContent.replace(/\u200B/g, ''); if (t) dst.appendChild(document.createTextNode(t)); continue; }
      if (n.nodeType !== 1) continue;
      const tag = RT_RENAME[n.tagName] || n.tagName;
      if (RT_DROP.has(tag) || n.classList.contains('md-box')) continue;
      if (!RT_ALLOWED.has(tag)) { rtClean(n, dst); continue; } // unknown tag → keep its text only
      let el;
      if (tag === 'SPAN') {
        const st = safeSpanStyle(n);
        if (!Object.keys(st).length) { rtClean(n, dst); continue; } // a span without safe styling adds nothing
        el = document.createElement('span');
        Object.entries(st).forEach(([k, v]) => el.style.setProperty(k, v));
        rtClean(n, el);
        if (el.childNodes.length) dst.appendChild(el);
        continue;
      }
      if (tag === 'A') {
        const href = n.getAttribute('href') || '';
        if (!/^(https?:|mailto:)/i.test(href)) { rtClean(n, dst); continue; }
        el = document.createElement('a');
        el.setAttribute('href', href); el.setAttribute('target', '_blank'); el.setAttribute('rel', 'noopener noreferrer');
      } else el = document.createElement(tag);
      const align = ((n.style && n.style.textAlign) || n.getAttribute('align') || '').toLowerCase();
      if (RT_ALIGN.includes(align) && /^(P|DIV|H3|H4|LI|BLOCKQUOTE)$/.test(tag)) el.style.textAlign = align;
      const lh = (n.style && n.style.lineHeight) || '';
      if (LH_VALUES.includes(lh) && /^(P|DIV|H3|H4|LI|BLOCKQUOTE|UL|OL|PRE)$/.test(tag)) el.style.lineHeight = lh;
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
      else if (t === 'S' || t === 'STRIKE' || t === 'DEL') s += inner.trim() ? `~~${inner}~~` : inner;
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
      if (/^(STRONG|B|EM|I|U|S|STRIKE|DEL|SPAN|FONT|CODE|A)$/.test(t)) { buf += mdInline({ childNodes: [n] }); continue; }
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
    'font', 'size', '|',
    ['heading', 'heading', 'Heading'], '|',
    ['bold', 'bold', 'Bold (Ctrl+B)'], ['italic', 'italic', 'Italic (Ctrl+I)'], ['underline', 'underline', 'Underline (Ctrl+U)'], ['strike', 'strike', 'Strikethrough'],
    'color', 'hilite', '|',
    ['ul', 'list', 'Bulleted list'], ['ol', 'listOrdered', 'Numbered list'], ['check', 'listChecks', 'Checklist'], '|',
    ['left', 'alignLeft', 'Align left'], ['center', 'alignCenter', 'Align centre'], ['right', 'alignRight', 'Align right'], ['lh', 'lineHeight', 'Line spacing'], '|',
    ['quote', 'quote', 'Quote'], ['code', 'code', 'Code'], '|',
    ['clear', 'clearFormat', 'Clear formatting'], 'settings',
  ];
  function toolHtml(t) {
    if (t === '|') return '<span class="ne-sep" aria-hidden="true"></span>';
    const chev = icon('chevronDown', 12);
    if (t === 'font') return `<button type="button" class="ne-tool ne-drop ne-font" data-cmd="font" title="Font" aria-label="Font" aria-haspopup="menu"><span data-label>Font</span>${chev}</button>`;
    if (t === 'size') return `<button type="button" class="ne-tool ne-drop ne-size" data-cmd="size" title="Font size" aria-label="Font size" aria-haspopup="menu"><span data-label>15.5</span>${chev}</button>`;
    if (t === 'color') return `<button type="button" class="ne-tool ne-swatch-tool" data-cmd="color" title="Text colour" aria-label="Text colour" aria-haspopup="dialog">${icon('textColor', 16)}<span class="ne-bar" data-bar></span></button>`;
    if (t === 'hilite') return `<button type="button" class="ne-tool ne-swatch-tool" data-cmd="hilite" title="Highlight" aria-label="Highlight colour" aria-haspopup="dialog">${icon('highlighter', 16)}<span class="ne-bar" data-bar></span></button>`;
    if (t === 'settings') return `<span class="ne-spacer"></span><button type="button" class="ne-tool" data-cmd="settings" title="Editor settings" aria-label="Editor settings" aria-haspopup="dialog">${icon('settings', 16)}</button>`;
    return `<button type="button" class="ne-tool" data-cmd="${t[0]}" title="${t[2]}" aria-label="${t[2]}" aria-pressed="false">${icon(t[1], 16)}</button>`;
  }

  /* Editor settings (this browser only, applied to every note while editing). */
  const EDITOR_PREFS_KEY = 'noteEditor';
  const EDITOR_DEFAULTS = { font: '', size: '', lineHeight: '', width: 'full', spellcheck: true };
  const editorPrefs = () => ({ ...EDITOR_DEFAULTS, ...(OWT.storage.getPref(EDITOR_PREFS_KEY, {}) || {}) });
  function applyEditorPrefs(ed, prefs) {
    const f = FONTS.find((x) => x.key === prefs.font);
    ed.style.fontFamily = f ? f.css : '';
    ed.style.fontSize = SIZES.includes(Number(prefs.size)) ? `${prefs.size}px` : '';
    ed.style.lineHeight = LH_VALUES.includes(prefs.lineHeight) ? prefs.lineHeight : '';
    ed.classList.toggle('ne-narrow', prefs.width === 'comfortable');
    ed.spellcheck = prefs.spellcheck !== false;
  }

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
        ${TOOLS.map(toolHtml).join('')}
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
    applyEditorPrefs(ed, editorPrefs());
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
    /* --- selection memory: pickers take focus, so keep the last range inside the editor --- */
    let savedRange = null;
    document.addEventListener('selectionchange', () => {
      const sel = window.getSelection();
      if (sel && sel.rangeCount && ed.contains(sel.anchorNode)) savedRange = sel.getRangeAt(0).cloneRange();
    });
    function restoreRange() {
      ed.focus();
      if (savedRange && ed.contains(savedRange.startContainer)) {
        const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(savedRange);
      }
    }

    /* --- inline styles (font, size, colour, highlight) ---
     * The browser wraps the selection in <font face="owt-N">; we turn each marker into a
     * <span style="…">, and drop the same style from spans inside it so the new choice wins.
     * With no text selected, the marker applies to what is typed next. */
    const pendingStyles = {};
    let markerSeq = 0;
    let applying = false; // execCommand fires 'input' synchronously; applyInline converts the markers itself
    const dropStyle = (el, prop) => {
      el.style.removeProperty(prop);
      if (!el.getAttribute('style')) el.replaceWith(...el.childNodes);
    };
    /** Turns marker <font>s into styled spans; returns the text nodes they cover (to reselect them). */
    function materialize() {
      const covered = [];
      ed.querySelectorAll('font').forEach((fnt) => {
        const face = fnt.getAttribute('face') || '';
        const pend = pendingStyles[face];
        const span = document.createElement('span');
        if (pend) {
          fnt.querySelectorAll('span').forEach((inner) => dropStyle(inner, pend.prop)); // the new choice wins inside
          // the marker wraps all of an already-styled span → that span's old value goes too
          let up = fnt.parentElement;
          while (up && up !== ed && up.tagName === 'SPAN' && up.textContent === fnt.textContent) { const next = up.parentElement; if (up.style.getPropertyValue(pend.prop)) dropStyle(up, pend.prop); up = next; }
          if (pend.value) span.style.setProperty(pend.prop, pend.value);
        } else {
          Object.entries(safeSpanStyle(fnt)).forEach(([k, v]) => span.style.setProperty(k, v));
        }
        const kids = [...fnt.childNodes];
        span.append(...kids);
        if (span.getAttribute('style')) fnt.replaceWith(span); else fnt.replaceWith(...kids);
        covered.push(...kids);
      });
      return covered;
    }
    function applyInline(prop, value) {
      restoreRange();
      const sel = window.getSelection();
      if (!sel || !sel.rangeCount) return;
      if (sel.isCollapsed) {
        // Nothing selected: style what is typed next (an empty styled span holds the caret).
        if (!value) return;
        const span = document.createElement('span');
        span.style.setProperty(prop, value);
        const zw = document.createTextNode('\u200B');
        span.appendChild(zw);
        const r = sel.getRangeAt(0);
        r.insertNode(span);
        const c = document.createRange(); c.setStart(zw, 1); c.collapse(true);
        sel.removeAllRanges(); sel.addRange(c);
        syncTools();
        return;
      }
      const marker = `owt-${++markerSeq}`;
      pendingStyles[marker] = { prop, value };
      exec('styleWithCSS', false);
      applying = true;
      try { exec('fontName', marker); } finally { applying = false; }
      const covered = materialize().filter((n) => n.isConnected);
      if (covered.length) {
        // keep the restyled text selected, so the toolbar shows its new style
        const r = document.createRange();
        r.setStartBefore(covered[0]); r.setEndAfter(covered[covered.length - 1]);
        sel.removeAllRanges(); sel.addRange(r);
      }
      syncEmpty(); syncTools(); onEdit();
    }
    /** Line spacing applies to whole lines (the top-level blocks the selection touches). */
    function applyLineHeight(value) {
      restoreRange();
      const sel = window.getSelection();
      const range = sel && sel.rangeCount ? sel.getRangeAt(0) : null;
      const blocks = [...ed.children].filter((c) => (range ? range.intersectsNode(c) : false));
      (blocks.length ? blocks : [currentLine()]).forEach((b) => { b.style.lineHeight = value || ''; if (!b.getAttribute('style')) b.removeAttribute('style'); });
      afterChange();
    }
    function afterChange() {
      normalizeKeepCaret();
      syncEmpty();
      syncTools();
      onEdit();
    }
    ed.addEventListener('input', () => { if (!applying && ed.querySelector('font')) { const pos = caretOffset(); materialize(); if (pos !== null) setCaretOffset(pos); } });

    /** Small popover anchored to a toolbar button (colour palettes, editor settings). */
    let pop = null;
    function closePop() {
      if (!pop) return;
      pop.el.remove();
      document.removeEventListener('mousedown', pop.outside, true);
      document.removeEventListener('keydown', pop.key, true);
      pop.anchor.setAttribute('aria-expanded', 'false');
      pop = null;
    }
    function openPop(anchor, el) {
      const again = pop && pop.anchor === anchor;
      closePop(); ui.closeMenu();
      if (again) return null;
      el.classList.add('menu-pop', 'ne-pop');
      document.body.appendChild(el);
      const r = anchor.getBoundingClientRect();
      el.style.left = `${Math.max(8, Math.min(window.innerWidth - el.offsetWidth - 8, r.left))}px`;
      el.style.top = `${Math.min(r.bottom + 6, window.innerHeight - el.offsetHeight - 8)}px`;
      const outside = (e) => { if (!el.contains(e.target) && !anchor.contains(e.target)) closePop(); };
      const key = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closePop(); anchor.focus(); } };
      document.addEventListener('mousedown', outside, true);
      document.addEventListener('keydown', key, true);
      anchor.setAttribute('aria-expanded', 'true');
      pop = { el, anchor, outside, key };
      return el;
    }
    function palette(anchor, { colors, prop, label, current }) {
      const el = ui.h(`<div role="dialog" aria-label="${label}">
        <div class="ne-pal-title">${label}</div>
        <div class="ne-pal">${colors.map((c) => `<button type="button" class="ne-sw ${current === c ? 'on' : ''}" data-v="${c}" style="--sw:${c}" title="${c}" aria-label="${c}"></button>`).join('')}</div>
        <button type="button" class="menu-item" data-v="">${icon('x', 14)}<span>${prop === 'color' ? 'Default colour' : 'No highlight'}</span></button>
      </div>`);
      el.querySelectorAll('button').forEach((b) => b.addEventListener('mousedown', (e) => e.preventDefault()));
      el.addEventListener('click', (e) => {
        const b = e.target.closest('[data-v]');
        if (!b) return;
        closePop();
        applyInline(prop, b.dataset.v);
        if (b.dataset.v) anchor.querySelector('[data-bar]').style.background = b.dataset.v;
      });
      openPop(anchor, el);
    }
    function pickMenu(anchor, items, currentValue, onPick) {
      ui.menu(anchor, items.map(([v, l]) => ({ label: l, icon: String(v) === String(currentValue) ? 'check' : null, onClick: () => onPick(v) })));
    }
    function settings(anchor) {
      const prefs = editorPrefs();
      const opt = (list, val) => list.map(([v, l]) => `<option value="${v}" ${String(v) === String(val) ? 'selected' : ''}>${l}</option>`).join('');
      const el = ui.h(`<div role="dialog" aria-label="Editor settings" class="ne-settings">
        <div class="ne-pal-title">Editor settings <span class="muted">· this browser, all notes</span></div>
        <label>Default font<select class="input input-sm" data-p="font">${opt([['', 'App default'], ...FONTS.map((f) => [f.key, f.label])], prefs.font)}</select></label>
        <label>Default size<select class="input input-sm" data-p="size">${opt([['', 'Default (15.5)'], ...SIZES.map((x) => [x, `${x}px`])], prefs.size)}</select></label>
        <label>Line spacing<select class="input input-sm" data-p="lineHeight">${opt([['', 'Default (1.7)'], ...LINE_HEIGHTS.filter((l) => l[0] !== '1.7')], prefs.lineHeight)}</select></label>
        <label>Text width<select class="input input-sm" data-p="width">${opt([['full', 'Full width'], ['comfortable', 'Comfortable (centred)']], prefs.width)}</select></label>
        <label class="ne-check"><input type="checkbox" data-p="spellcheck" ${prefs.spellcheck !== false ? 'checked' : ''}/> Spell check</label>
        <div class="ne-settings-foot"><button type="button" class="btn btn-ghost btn-sm" data-reset>Reset to defaults</button></div>
      </div>`);
      const save = () => {
        const next = {};
        el.querySelectorAll('[data-p]').forEach((i) => { next[i.dataset.p] = i.type === 'checkbox' ? i.checked : i.value; });
        OWT.storage.setPref(EDITOR_PREFS_KEY, next);
        applyEditorPrefs(ed, { ...EDITOR_DEFAULTS, ...next });
        syncTools();
      };
      el.addEventListener('change', save);
      el.querySelector('[data-reset]').addEventListener('click', () => {
        OWT.storage.setPref(EDITOR_PREFS_KEY, null);
        el.querySelectorAll('[data-p]').forEach((i) => { const d = EDITOR_DEFAULTS[i.dataset.p]; if (i.type === 'checkbox') i.checked = d !== false; else i.value = d; });
        applyEditorPrefs(ed, EDITOR_DEFAULTS);
        syncTools();
      });
      openPop(anchor, el);
    }
    const cmdButton = (cmd) => body.querySelector(`[data-cmd="${cmd}"]`);
    function styleAtCaret() {
      const el = blockOf() || ed;
      const cs = getComputedStyle(el.nodeType === 1 ? el : ed);
      const line = el.closest ? el.closest('li, p, div, h3, h4, blockquote, pre, ul, ol') : null;
      return { font: fontByCss(cs.fontFamily), size: parseFloat(cs.fontSize), color: cs.color, lh: line && line !== ed && line.style.lineHeight };
    }

    function run(cmd) {
      if (['font', 'size', 'color', 'hilite', 'lh', 'settings'].includes(cmd)) {
        const at = styleAtCaret();
        const a = cmdButton(cmd);
        if (cmd === 'font') pickMenu(a, [['', 'Default'], ...FONTS.map((f) => [f.key, f.label])], at.font ? at.font.key : '', (k) => { const f = FONTS.find((x) => x.key === k); applyInline('font-family', f ? f.css : ''); });
        if (cmd === 'size') pickMenu(a, [['', 'Default'], ...SIZES.map((x) => [x, `${x}px`])], at.size, (v) => applyInline('font-size', v ? `${v}px` : ''));
        if (cmd === 'lh') pickMenu(a, [['', 'Default'], ...LINE_HEIGHTS.filter((l) => l[0] !== '1.7')], at.lh || '', (v) => applyLineHeight(v));
        if (cmd === 'color') palette(a, { colors: TEXT_COLORS, prop: 'color', label: 'Text colour' });
        if (cmd === 'hilite') palette(a, { colors: HIGHLIGHTS, prop: 'background-color', label: 'Highlight' });
        if (cmd === 'settings') settings(a);
        return;
      }
      ed.focus();
      switch (cmd) {
        case 'heading': exec('formatBlock', inBlock('h3') ? '<p>' : '<h3>'); break;
        case 'bold': case 'italic': case 'underline': exec(cmd); break;
        case 'strike': exec('strikeThrough'); break;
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
          ed.querySelectorAll('span').forEach((sp) => { const sel = window.getSelection(); if (sel && sel.rangeCount && sel.getRangeAt(0).intersectsNode(sp)) sp.replaceWith(...sp.childNodes); });
          [...ed.children].forEach((b) => { const sel = window.getSelection(); if (sel && sel.rangeCount && sel.getRangeAt(0).intersectsNode(b) && b.style.lineHeight) { b.style.lineHeight = ''; if (!b.getAttribute('style')) b.removeAttribute('style'); } });
          if (inBlock('h3') || inBlock('h4') || inBlock('blockquote') || inBlock('pre')) exec('formatBlock', '<p>');
          break;
        default: break;
      }
      // Inline toggles keep the caret untouched: re-placing it would drop the browser's pending bold/italic for the next typing.
      if (!['bold', 'italic', 'underline', 'strike'].includes(cmd)) normalizeKeepCaret();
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
        heading: inBlock('h3'), bold: state('bold'), italic: state('italic'), underline: state('underline'), strike: state('strikeThrough') || inBlock('s'),
        ul: !!ul && !ul.classList.contains('checklist'), ol: !!(el && el.closest('ol')), check: !!(ul && ul.classList.contains('checklist')),
        left: ['left', 'start'].includes(align), center: align === 'center', right: ['right', 'end'].includes(align),
        quote: inBlock('blockquote'), code: inBlock('pre') || !!(el && el.closest('code')),
      };
      body.querySelectorAll('.ne-tool[aria-pressed]').forEach((b) => { const v = !!on[b.dataset.cmd]; b.classList.toggle('on', v); b.setAttribute('aria-pressed', v); });
      // dropdown labels follow the text at the caret
      const at = styleAtCaret();
      cmdButton('font').querySelector('[data-label]').textContent = at.font ? at.font.label : 'Default font';
      cmdButton('size').querySelector('[data-label]').textContent = Number.isFinite(at.size) ? String(Math.round(at.size * 10) / 10) : '';
      cmdButton('lh').classList.toggle('on', !!at.lh);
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
        onClose: (r) => { closePop(); ui.closeMenu(); activeEditor = null; resolve(r); },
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
