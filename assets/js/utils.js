/**
 * utils.js — framework-agnostic helpers (dates, formatting, files, CSV).
 * No DOM-rendering or storage logic lives here.
 */
window.OWT = window.OWT || {};

OWT.utils = (() => {
  const pad = (n) => String(n).padStart(2, '0');

  /** Unique, sortable-ish id with an entity prefix. */
  function uid(prefix = 'id') {
    const rand = (window.crypto && crypto.randomUUID)
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : Math.random().toString(36).slice(2, 14);
    return `${prefix}_${Date.now().toString(36)}${rand}`;
  }

  const nowIso = () => new Date().toISOString();

  /** Local date → 'YYYY-MM-DD' (never UTC-shifted). */
  function toDateStr(d = new Date()) {
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }
  const todayStr = () => toDateStr(new Date());

  function parseDate(s) {
    if (!s) return null;
    const [y, m, d] = String(s).slice(0, 10).split('-').map(Number);
    if (!y || !m || !d) return null;
    return new Date(y, m - 1, d);
  }

  function addDays(dateStr, n) {
    const d = parseDate(dateStr);
    d.setDate(d.getDate() + n);
    return toDateStr(d);
  }

  function currentTime() {
    const d = new Date();
    return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  function fmtDate(s, opts = {}) {
    const d = s instanceof Date ? s : parseDate(s);
    if (!d || isNaN(d)) return '—';
    const base = `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
    return opts.weekday ? `${WEEKDAYS[d.getDay()]}, ${base}` : base;
  }

  function fmtDateTime(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (isNaN(d)) return '—';
    return `${fmtDate(toDateStr(d))}, ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function fmtMonth(ym) {
    const [y, m] = ym.split('-').map(Number);
    return `${MONTHS_LONG[m - 1]} ${y}`;
  }

  function relTime(iso) {
    if (!iso) return '—';
    const diff = (Date.now() - new Date(iso).getTime()) / 1000;
    if (diff < 60) return 'just now';
    if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
    if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
    if (diff < 86400 * 7) return `${Math.floor(diff / 86400)}d ago`;
    return fmtDate(toDateStr(new Date(iso)));
  }

  /** 'HH:MM' → minutes since midnight (null if invalid). */
  function timeToMin(t) {
    if (!t || !/^\d{1,2}:\d{2}$/.test(t)) return null;
    const [h, m] = t.split(':').map(Number);
    return h * 60 + m;
  }

  /** Minutes between two 'HH:MM' values (supports crossing midnight). */
  function diffMinutes(start, end) {
    const s = timeToMin(start), e = timeToMin(end);
    if (s == null || e == null) return 0;
    return e >= s ? e - s : e + 1440 - s;
  }

  function minToHM(min) {
    min = Math.max(0, Math.round(Number(min) || 0));
    const h = Math.floor(min / 60), m = min % 60;
    if (!h) return `${m}m`;
    return m ? `${h}h ${m}m` : `${h}h`;
  }
  const minToHours = (min) => (Math.round(((Number(min) || 0) / 60) * 100) / 100);

  /** Monday-based week start. */
  function startOfWeek(dateStr) {
    const d = parseDate(dateStr);
    const day = (d.getDay() + 6) % 7;
    d.setDate(d.getDate() - day);
    return toDateStr(d);
  }
  const endOfWeek = (dateStr) => addDays(startOfWeek(dateStr), 6);
  const startOfMonth = (dateStr) => dateStr.slice(0, 7) + '-01';
  function endOfMonth(dateStr) {
    const d = parseDate(startOfMonth(dateStr));
    return toDateStr(new Date(d.getFullYear(), d.getMonth() + 1, 0));
  }
  function inRange(dateStr, from, to) {
    if (!dateStr) return false;
    const s = String(dateStr).slice(0, 10);
    if (from && s < from) return false;
    if (to && s > to) return false;
    return true;
  }
  function eachDay(from, to) {
    const out = [];
    for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
    return out;
  }
  const isWeekend = (dateStr) => [0, 6].includes(parseDate(dateStr).getDay());

  function escapeHtml(v) {
    if (v == null) return '';
    return String(v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function debounce(fn, wait = 300) {
    let t;
    const wrapped = (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), wait); };
    wrapped.flush = (...args) => { clearTimeout(t); fn(...args); };
    wrapped.cancel = () => clearTimeout(t);
    return wrapped;
  }

  function groupBy(arr, keyFn) {
    return arr.reduce((acc, item) => {
      const k = keyFn(item);
      (acc[k] = acc[k] || []).push(item);
      return acc;
    }, {});
  }
  const sum = (arr, fn = (x) => x) => arr.reduce((a, x) => a + (Number(fn(x)) || 0), 0);

  function sortBy(arr, keyFn, dir = 'asc') {
    const m = dir === 'desc' ? -1 : 1;
    return [...arr].sort((a, b) => {
      const x = keyFn(a), y = keyFn(b);
      if (x == null && y == null) return 0;
      if (x == null) return 1;
      if (y == null) return -1;
      return (x > y ? 1 : x < y ? -1 : 0) * m;
    });
  }

  function downloadFile(filename, content, mime = 'text/plain') {
    const blob = content instanceof Blob ? content : new Blob([content], { type: `${mime};charset=utf-8` });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function csvCell(v) {
    if (v == null) return '';
    const s = Array.isArray(v) ? v.join('; ') : String(v);
    // Neutralise spreadsheet formula injection.
    const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
    return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  }

  /** columns: [{ label, get: row => value }] */
  function toCSV(rows, columns) {
    const head = columns.map((c) => csvCell(c.label)).join(',');
    const body = rows.map((r) => columns.map((c) => csvCell(c.get(r))).join(','));
    return '﻿' + [head, ...body].join('\r\n');
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (e) { /* fall through */ }
    const ta = document.createElement('textarea');
    ta.value = text; ta.setAttribute('readonly', '');
    ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    ta.remove();
    return ok;
  }

  const readFileAsText = (file) => new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result); r.onerror = () => rej(r.error);
    r.readAsText(file);
  });

  /** Downscale an image to keep logos small inside IndexedDB. */
  function resizeImage(file, max = 256) {
    return new Promise((resolve, reject) => {
      if (!file.type.startsWith('image/')) return reject(new Error('Please choose an image file.'));
      const r = new FileReader();
      r.onerror = () => reject(new Error('Could not read the image.'));
      r.onload = () => {
        if (file.type === 'image/svg+xml') return resolve(r.result);
        const img = new Image();
        img.onerror = () => reject(new Error('Unsupported image.'));
        img.onload = () => {
          const scale = Math.min(1, max / Math.max(img.width, img.height));
          const c = document.createElement('canvas');
          c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          resolve(c.toDataURL('image/png'));
        };
        img.src = r.result;
      };
      r.readAsDataURL(file);
    });
  }

  const slug = (s) => String(s || 'export').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'export';

  function initials(name) {
    return String(name || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  }

  /** Deterministic colour from a string (used for logo placeholders). */
  function colorFor(str) {
    let h = 0;
    for (const ch of String(str)) h = (h * 31 + ch.charCodeAt(0)) % 360;
    return `hsl(${h}, 62%, 46%)`;
  }

  const clone = (o) => JSON.parse(JSON.stringify(o));

  return {
    uid, nowIso, toDateStr, todayStr, parseDate, addDays, currentTime,
    fmtDate, fmtDateTime, fmtMonth, relTime, timeToMin, diffMinutes, minToHM, minToHours,
    startOfWeek, endOfWeek, startOfMonth, endOfMonth, inRange, eachDay, isWeekend,
    escapeHtml, debounce, groupBy, sum, sortBy, downloadFile, toCSV, copyText,
    readFileAsText, resizeImage, slug, initials, colorFor, clone, MONTHS, MONTHS_LONG, WEEKDAYS,
  };
})();
