/**
 * router.js — minimal hash router.
 *   #/projects                       Project listing (landing screen)
 *   #/project/:projectId/:module     Project workspace module
 *   #/attendance | #/global-reports | #/data   Global pages
 */
OWT.router = (() => {
  const routes = [];
  const leaveHooks = [];
  let fallback = '/projects';
  let navToken = 0;
  let firstResolve = true;

  function register(pattern, handler) {
    const keys = [];
    const re = new RegExp('^' + pattern.replace(/\/:([^/]+)/g, (_, k) => { keys.push(k); return '/([^/]+)'; }) + '/?$');
    routes.push({ re, keys, handler });
  }

  const current = () => decodeURI(location.hash.replace(/^#/, '')) || fallback;

  function navigate(path, { replace = false } = {}) {
    const target = '#' + path;
    if (location.hash === target) { resolve(); return; }
    if (replace) { history.replaceState(null, '', target); resolve(); } else location.hash = target;
  }

  /** Register a callback that runs once before the next route change (e.g. flush autosave). */
  const onLeave = (fn) => leaveHooks.push(fn);

  async function resolve() {
    const token = ++navToken;
    while (leaveHooks.length) {
      try { await leaveHooks.shift()(); } catch (e) { console.warn('[router] leave hook failed'); }
    }
    const path = current();
    for (const r of routes) {
      const m = path.match(r.re);
      if (!m) continue;
      const params = {};
      r.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });
      try {
        await r.handler(params, { isCurrent: () => token === navToken });
      } catch (err) {
        console.error('[router] render failed:', err && err.message);
        OWT.ui.error(err, 'Could not open this page.');
      }
      const y = firstResolve ? OWT.pageState.takeScroll() : null;
      firstResolve = false;
      window.scrollTo(0, y || 0);
      return;
    }
    navigate(fallback, { replace: true });
  }

  function start({ initial } = {}) {
    window.addEventListener('hashchange', resolve);
    if (initial) navigate(initial, { replace: true }); else resolve();
  }

  return { register, navigate, current, start, onLeave, refresh: resolve, setFallback: (p) => { fallback = p; } };
})();
