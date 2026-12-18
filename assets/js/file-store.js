/**
 * file-store.js — storage abstraction for document file contents.
 *
 * The Documents UI and service only use this interface:
 *   put(blob, ref?) → ref       get(ref) → Blob | null      exists(ref) → bool
 *   remove(ref)                 putThumb / getThumb / removeThumb
 *   estimate() → { usage, quota, persisted }      requestPersistence() → bool
 *
 * Current provider: IndexedDB (stores `documentBlobs` and `documentThumbs`, which hold
 * Blobs directly — no base64 overhead). To move files to a backend or cloud bucket,
 * implement the same methods with fetch() calls and set PROVIDER accordingly; document
 * metadata keeps { storage: { provider, ref } } so both can coexist during a migration.
 */
OWT.fileStore = (() => {
  const S = OWT.storage;
  const PROVIDER = 'indexeddb';

  function friendlyError(err) {
    const name = err && err.name;
    if (name === 'QuotaExceededError' || /quota/i.test((err && err.message) || '')) {
      return new Error('Browser storage is full. Delete some documents or free up disk space, then try again.');
    }
    return new Error('Could not save the file to browser storage.');
  }

  async function put(blob, ref = OWT.utils.uid('blob')) {
    try { await S.put('documentBlobs', { id: ref, blob }); } catch (e) { throw friendlyError(e); }
    return ref;
  }
  async function get(ref) {
    const rec = await S.get('documentBlobs', ref);
    return rec && rec.blob instanceof Blob ? rec.blob : null;
  }
  // IndexedDB returns Blob handles lazily, so this doesn't read the file contents.
  const exists = async (ref) => !!(ref && (await S.get('documentBlobs', ref)));
  const remove = (ref) => (ref ? S.remove('documentBlobs', ref) : Promise.resolve());

  async function putThumb(blob, ref = OWT.utils.uid('thumb')) {
    try { await S.put('documentThumbs', { id: ref, blob }); } catch (e) { return null; } // thumbnails are optional
    return ref;
  }
  async function getThumb(ref) {
    if (!ref) return null;
    const rec = await S.get('documentThumbs', ref);
    return rec && rec.blob instanceof Blob ? rec.blob : null;
  }
  const removeThumb = (ref) => (ref ? S.remove('documentThumbs', ref) : Promise.resolve());

  async function estimate() {
    const out = { usage: null, quota: null, persisted: null };
    try {
      if (navigator.storage && navigator.storage.estimate) Object.assign(out, await navigator.storage.estimate());
      if (navigator.storage && navigator.storage.persisted) out.persisted = await navigator.storage.persisted();
    } catch (e) { /* not available in this context */ }
    return { usage: out.usage, quota: out.quota, persisted: out.persisted };
  }

  /** Ask the browser not to evict our data under storage pressure (may be refused). */
  async function requestPersistence() {
    try {
      if (navigator.storage && navigator.storage.persist) return await navigator.storage.persist();
    } catch (e) { /* ignore */ }
    return false;
  }

  return { PROVIDER, put, get, exists, remove, putThumb, getThumb, removeThumb, estimate, requestPersistence };
})();
