/**
 * page-state.js — keeps per-page UI state (search, filters, view mode,
 * selected note, report range…) across a browser refresh.
 *
 * Uses sessionStorage, so the state belongs to the current tab only and is
 * dropped when the tab is closed. Nothing sensitive is stored here
 * (revealed credential secrets are deliberately never tracked).
 *
 * Usage inside a module:
 *   OWT.pageState.track('tasks', () => ({ projectId: stateProject, state }));
 *   state = OWT.pageState.restore('tasks', project.id, fresh());
 */
OWT.pageState = (() => {
  const KEY = 'owt.pageState';
  const SCROLL_KEY = 'owt.scroll';
  const trackers = new Map();
  let saved = {};
  try { saved = JSON.parse(sessionStorage.getItem(KEY) || '{}') || {}; } catch (e) { saved = {}; }

  /** Register a getter that returns { projectId, state } (or null) when the page is unloaded. */
  function track(key, getter) { trackers.set(key, getter); }

  /**
   * Returns the saved state for `key` merged over `defaults`, if it was saved for the
   * same project. Each saved entry is used once (only right after a refresh).
   */
  function restore(key, projectId, defaults) {
    const entry = saved[key];
    delete saved[key];
    if (!entry || (entry.projectId || null) !== (projectId || null) || !entry.state || typeof entry.state !== 'object') return defaults;
    return { ...defaults, ...entry.state };
  }

  function persist() {
    const out = {};
    for (const [key, getter] of trackers) {
      try {
        const v = getter();
        if (v && v.state) out[key] = { projectId: v.projectId || null, state: v.state };
      } catch (e) { /* ignore a broken tracker */ }
    }
    try {
      sessionStorage.setItem(KEY, JSON.stringify(out));
      sessionStorage.setItem(SCROLL_KEY, JSON.stringify({ hash: location.hash, y: Math.round(window.scrollY) }));
    } catch (e) { /* storage blocked — state simply isn't kept */ }
  }

  /** Scroll position saved for the current hash before the refresh (once). */
  function takeScroll() {
    try {
      const s = JSON.parse(sessionStorage.getItem(SCROLL_KEY) || 'null');
      sessionStorage.removeItem(SCROLL_KEY);
      return s && s.hash === location.hash ? s.y : null;
    } catch (e) { return null; }
  }

  window.addEventListener('pagehide', persist);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') persist(); });

  return { track, restore, persist, takeScroll };
})();
