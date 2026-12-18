/**
 * document-service.js — Project Documents domain services (extends OWT.data).
 *
 *   OWT.data.documents           metadata CRUD, upload pipeline, move, duplicates, usage
 *   OWT.data.docFolders          nested folders per project
 *   OWT.data.docCategories       built-in + custom (shared) categories
 *
 * File contents go through OWT.fileStore (swappable storage provider); only metadata
 * lives in the `documents` store. Every query is scoped by the projectId index.
 */
(() => {
  const S = OWT.storage;
  const U = OWT.utils;
  const V = OWT.validation;
  const C = OWT.constants;
  const FT = OWT.fileTypes;
  const FS = OWT.fileStore;
  const D = OWT.data;
  const log = (pid, action, title, refId = null) => D.logActivity(pid, 'document', action, title, refId);
  const lower = (s) => String(s || '').trim().toLowerCase();
  const splitName = (name) => {
    const ext = FT.extOf(name);
    return { base: ext ? name.slice(0, -(ext.length + 1)) : name, ext };
  };

  /* ================================================================
   * Categories (built-in + custom; custom ones are shared by all projects)
   * ================================================================ */
  const docCategories = {
    BUILT_IN: C.DOCUMENT_CATEGORIES,
    listCustom: async () => U.sortBy(await S.getAll('documentCategories'), (c) => c.name.toLowerCase()),
    async names() { return [...C.DOCUMENT_CATEGORIES, ...(await this.listCustom()).map((c) => c.name)]; },

    async assertUnique(name, exceptId) {
      const n = lower(name);
      if (!n) throw new V.ValidationError({ name: 'Enter a category name.' });
      if (C.DOCUMENT_CATEGORIES.some((b) => lower(b) === n)) throw new V.ValidationError({ name: 'That is a built-in category.' });
      if ((await S.getAll('documentCategories')).some((c) => c.id !== exceptId && lower(c.name) === n)) {
        throw new V.ValidationError({ name: 'A category with this name already exists.' });
      }
    },
    async create(name) {
      const now = U.nowIso();
      const rec = { id: U.uid('dcat'), name: String(name).trim(), createdAt: now, updatedAt: now };
      V.assertValid('documentCategories', rec);
      await this.assertUnique(rec.name);
      await S.put('documentCategories', rec);
      return rec;
    },
    /** Renames the category and re-labels every document (in all projects) that uses it. */
    async rename(id, name) {
      const old = await S.get('documentCategories', id);
      if (!old) throw new Error('Category not found.');
      const rec = { ...old, name: String(name).trim(), updatedAt: U.nowIso() };
      V.assertValid('documentCategories', rec);
      await this.assertUnique(rec.name, id);
      await S.put('documentCategories', rec);
      const docs = (await S.getAll('documents')).filter((d) => d.category === old.name);
      await S.bulkPut('documents', docs.map((d) => ({ ...d, category: rec.name })));
      return { rec, updated: docs.length };
    },
    /** Deletes the category; documents using it move to "Other". */
    async remove(id) {
      const old = await S.get('documentCategories', id);
      if (!old) return 0;
      const docs = (await S.getAll('documents')).filter((d) => d.category === old.name);
      await S.bulkPut('documents', docs.map((d) => ({ ...d, category: 'Other', updatedAt: U.nowIso() })));
      await S.remove('documentCategories', id);
      return docs.length;
    },
    async usage(name) { return (await S.getAll('documents')).filter((d) => d.category === name).length; },
  };

  /* ================================================================
   * Folders (nested via parentId)
   * ================================================================ */
  function descendants(folders, id) {
    const out = new Set([id]);
    let grew = true;
    while (grew) {
      grew = false;
      folders.forEach((f) => { if (f.parentId && out.has(f.parentId) && !out.has(f.id)) { out.add(f.id); grew = true; } });
    }
    return out;
  }
  function pathOf(folders, id) {
    const byId = Object.fromEntries(folders.map((f) => [f.id, f]));
    const path = [];
    let cur = byId[id];
    const seen = new Set();
    while (cur && !seen.has(cur.id)) { seen.add(cur.id); path.unshift(cur); cur = byId[cur.parentId]; }
    return path;
  }

  const docFolders = {
    listByProject: (pid) => S.getAllByIndex('documentFolders', 'projectId', pid),
    descendants, pathOf,

    async assertUnique(pid, parentId, name, exceptId) {
      const siblings = (await this.listByProject(pid)).filter((f) => (f.parentId || null) === (parentId || null) && f.id !== exceptId);
      if (siblings.some((f) => lower(f.name) === lower(name))) throw new V.ValidationError({ name: 'A folder with this name already exists here.' });
    },
    async create(pid, name, parentId = null) {
      const now = U.nowIso();
      const rec = { id: U.uid('dfol'), projectId: pid, parentId: parentId || null, name: String(name || '').trim(), createdAt: now, updatedAt: now };
      V.assertValid('documentFolders', rec);
      await this.assertUnique(pid, rec.parentId, rec.name);
      await S.put('documentFolders', rec);
      await log(pid, 'folder', `Folder created: ${rec.name}`, rec.id);
      return rec;
    },
    async rename(id, name) {
      const old = await S.get('documentFolders', id);
      if (!old) throw new Error('Folder not found.');
      const rec = { ...old, name: String(name || '').trim(), updatedAt: U.nowIso() };
      V.assertValid('documentFolders', rec);
      await this.assertUnique(old.projectId, old.parentId, rec.name, id);
      await S.put('documentFolders', rec);
      await log(old.projectId, 'folder', `Folder renamed: ${old.name} → ${rec.name}`, id);
      return rec;
    },
    /** Deletes the folder only — its documents and subfolders move up to the parent folder. */
    async remove(id) {
      const f = await S.get('documentFolders', id);
      if (!f) return;
      const parent = f.parentId || null;
      const docs = await S.getAllByIndex('documents', 'folderId', id);
      await S.bulkPut('documents', docs.map((d) => ({ ...d, folderId: parent, updatedAt: U.nowIso() })));
      const subs = (await this.listByProject(f.projectId)).filter((x) => x.parentId === id);
      await S.bulkPut('documentFolders', subs.map((x) => ({ ...x, parentId: parent, updatedAt: U.nowIso() })));
      await S.remove('documentFolders', id);
      await log(f.projectId, 'folder', `Folder deleted: ${f.name}`, null);
    },
  };

  /* ================================================================
   * Documents
   * ================================================================ */
  function readWithProgress(file, onProgress) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onprogress = (e) => { if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total); };
      r.onload = () => resolve(r.result);
      r.onerror = () => reject(new Error('Could not read the file.'));
      r.readAsArrayBuffer(file);
    });
  }

  async function sha256(buf) {
    try {
      if (!(window.crypto && crypto.subtle)) return null;
      const h = await crypto.subtle.digest('SHA-256', buf);
      return Array.from(new Uint8Array(h), (b) => b.toString(16).padStart(2, '0')).join('');
    } catch (e) { return null; }
  }

  /** Small preview image (≤ THUMB_SIZE px) for image files. Never fails the upload. */
  async function makeThumb(blob) {
    const url = URL.createObjectURL(blob);
    try {
      const img = new Image();
      img.decoding = 'async';
      img.src = url;
      await img.decode();
      const w = img.naturalWidth || C.DOCUMENTS.THUMB_SIZE;
      const h = img.naturalHeight || C.DOCUMENTS.THUMB_SIZE;
      const scale = Math.min(1, C.DOCUMENTS.THUMB_SIZE / Math.max(w, h));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(w * scale));
      c.height = Math.max(1, Math.round(h * scale));
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      const thumb = await new Promise((res) => c.toBlob(res, 'image/webp', 0.82));
      return thumb ? { thumb, width: img.naturalWidth || null, height: img.naturalHeight || null } : null;
    } catch (e) {
      return null;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async function assertProject(pid) {
    if (!pid || !(await S.get('projects', pid))) throw new Error('Select a valid project first.');
  }

  const documents = {
    listByProject: (pid) => S.getAllByIndex('documents', 'projectId', pid),
    get: (id) => S.get('documents', id),
    listAll: () => S.getAll('documents'),

    /** Same name in the same folder, and/or identical content anywhere in the project. */
    async findDuplicates(pid, name, folderId, hash) {
      const docs = await this.listByProject(pid);
      return {
        sameName: docs.find((d) => (d.folderId || null) === (folderId || null) && lower(d.name) === lower(name)) || null,
        sameContent: hash ? docs.find((d) => d.contentHash === hash) || null : null,
      };
    },

    /** "Report.pdf" → "Report (2).pdf" if the name is taken in that folder. */
    async uniqueName(pid, folderId, name) {
      const taken = new Set((await this.listByProject(pid)).filter((d) => (d.folderId || null) === (folderId || null)).map((d) => lower(d.name)));
      if (!taken.has(lower(name))) return name;
      const { base, ext } = splitName(name);
      for (let i = 2; i < 1000; i++) {
        const candidate = `${base} (${i})${ext ? '.' + ext : ''}`;
        if (!taken.has(lower(candidate))) return candidate;
      }
      return `${base} (${Date.now()})${ext ? '.' + ext : ''}`;
    },

    /** Reads + hashes a file (needed before duplicate detection). */
    async prepare(file, onProgress) {
      const buf = await readWithProgress(file, (p) => onProgress && onProgress(p * 0.7));
      const hash = await sha256(buf);
      return { hash };
    },

    /**
     * Stores a validated file. opts: { folderId, category, tags, description, name, hash,
     * replaceId (overwrite that document's file), onProgress(0..1) }.
     */
    async upload(pid, file, opts = {}) {
      await assertProject(pid);
      const check = await FT.validate(file, C.DOCUMENTS.MAX_FILE_SIZE);
      if (!check.ok) throw new Error(check.error);
      const type = check.type;
      const progress = opts.onProgress || (() => {});
      let hash = opts.hash;
      if (hash === undefined) hash = (await this.prepare(file, progress)).hash;
      progress(0.75);

      const blob = file.slice(0, file.size, type.mime); // stored as uploaded; only the label type is normalised
      const thumbInfo = type.preview === 'image' ? await makeThumb(blob) : null;
      progress(0.85);

      const now = U.nowIso();
      if (opts.replaceId) {
        const old = await S.get('documents', opts.replaceId);
        if (!old || old.projectId !== pid) throw new Error('The document to replace was not found.');
        const ref = await FS.put(blob);
        const thumbRef = thumbInfo ? await FS.putThumb(thumbInfo.thumb) : null;
        const rec = {
          ...old, originalName: file.name, extension: type.ext, mimeType: type.mime, size: file.size, contentHash: hash,
          storage: { provider: FS.PROVIDER, ref }, thumbnailRef: thumbRef,
          width: thumbInfo ? thumbInfo.width : null, height: thumbInfo ? thumbInfo.height : null, updatedAt: now,
        };
        V.assertValid('documents', rec);
        await S.put('documents', rec);
        await FS.remove(old.storage && old.storage.ref);
        await FS.removeThumb(old.thumbnailRef);
        progress(1);
        await log(pid, 'replaced', `Document replaced: ${rec.name}`, rec.id);
        return rec;
      }

      const name = opts.name || file.name;
      const ref = await FS.put(blob);
      const thumbRef = thumbInfo ? await FS.putThumb(thumbInfo.thumb) : null;
      const rec = {
        id: U.uid('doc'), projectId: pid, folderId: opts.folderId || null,
        name, originalName: file.name, extension: type.ext, mimeType: type.mime, size: file.size, contentHash: hash,
        storage: { provider: FS.PROVIDER, ref }, thumbnailRef: thumbRef,
        width: thumbInfo ? thumbInfo.width : null, height: thumbInfo ? thumbInfo.height : null,
        category: opts.category || C.DOCUMENT_DEFAULT_CATEGORY,
        tags: Array.isArray(opts.tags) ? opts.tags : String(opts.tags || '').split(',').map((t) => t.trim()).filter(Boolean),
        description: opts.description || '', favourite: false, pinned: false,
        createdAt: now, updatedAt: now, lastOpenedAt: null,
      };
      try {
        V.assertValid('documents', rec);
        await S.put('documents', rec);
      } catch (e) {
        await FS.remove(ref); await FS.removeThumb(thumbRef); // don't leave orphaned file contents
        throw e;
      }
      progress(1);
      await log(pid, 'uploaded', `Document uploaded: ${rec.name}`, rec.id);
      return rec;
    },

    /** Edit metadata: name, category, tags, description, favourite, pinned, folderId. */
    async update(id, patch, { silent = false } = {}) {
      const old = await S.get('documents', id);
      if (!old) throw new Error('Document not found.');
      const p = { ...patch };
      if ('tags' in p && !Array.isArray(p.tags)) p.tags = String(p.tags || '').split(',').map((t) => t.trim()).filter(Boolean);
      if ('name' in p) {
        p.name = String(p.name || '').trim();
        if (p.name && !FT.extOf(p.name)) p.name = `${p.name}.${old.extension}`;
        if (p.name && FT.extOf(p.name) !== old.extension) throw new V.ValidationError({ name: `Keep the .${old.extension} extension.` });
        const target = 'folderId' in p ? p.folderId : old.folderId;
        const clash = (await this.listByProject(old.projectId)).find((d) => d.id !== id && (d.folderId || null) === (target || null) && lower(d.name) === lower(p.name));
        if (clash) throw new V.ValidationError({ name: 'Another document in this folder already has this name.' });
      }
      const rec = { ...old, ...p, id, projectId: old.projectId, storage: old.storage, updatedAt: U.nowIso() };
      V.assertValid('documents', rec);
      await S.put('documents', rec);
      if (!silent) {
        const title = old.name !== rec.name ? `Document renamed: ${old.name} → ${rec.name}` : `Document updated: ${rec.name}`;
        await log(rec.projectId, 'updated', title, id);
      }
      return rec;
    },

    /** Marks a document as opened (for "Recent"). Does not change "last modified". */
    async touchOpened(id) {
      const d = await S.get('documents', id);
      if (d) { d.lastOpenedAt = U.nowIso(); await S.put('documents', d); }
    },

    /** Moves documents to a folder (null = root). Names are made unique in the target. */
    async move(ids, folderId) {
      let moved = 0; let pid = null;
      for (const id of ids) {
        const d = await S.get('documents', id);
        if (!d || (d.folderId || null) === (folderId || null)) continue;
        pid = d.projectId;
        const name = await this.uniqueName(d.projectId, folderId, d.name);
        await S.put('documents', { ...d, folderId: folderId || null, name, updatedAt: U.nowIso() });
        moved++;
      }
      if (moved && pid) await log(pid, 'moved', `${moved} document(s) moved`, null);
      return moved;
    },

    /** The original file, typed with the registry MIME type (safe for previews). Null if missing. */
    async getBlob(doc) {
      const blob = await FS.get(doc.storage && doc.storage.ref);
      if (!blob) return null;
      const type = FT.get(doc.extension);
      return blob.type === (type ? type.mime : blob.type) ? blob : blob.slice(0, blob.size, type ? type.mime : 'application/octet-stream');
    },
    getThumb: (doc) => FS.getThumb(doc.thumbnailRef),
    hasContent: (doc) => FS.exists(doc.storage && doc.storage.ref),

    async remove(id) { return this.removeMany([id]); },
    async removeMany(ids) {
      let pid = null; const names = [];
      for (const id of ids) {
        const d = await S.get('documents', id);
        if (!d) continue;
        pid = d.projectId; names.push(d.name);
        await S.remove('documents', id);
        await FS.remove(d.storage && d.storage.ref);
        await FS.removeThumb(d.thumbnailRef);
      }
      if (pid) await log(pid, 'deleted', names.length === 1 ? `Document deleted: ${names[0]}` : `${names.length} documents deleted`, null);
      return names.length;
    },

    /** Called before a project is deleted: removes file contents + thumbnails (metadata is removed by the caller). */
    async purgeProjectFiles(pid) {
      for (const d of await this.listByProject(pid)) {
        await FS.remove(d.storage && d.storage.ref);
        await FS.removeThumb(d.thumbnailRef);
      }
    },

    async usage(pid) {
      const docs = pid ? await this.listByProject(pid) : await S.getAll('documents');
      return { count: docs.length, bytes: U.sum(docs, (d) => d.size) };
    },
  };

  Object.assign(OWT.data, { documents, docFolders, docCategories });
})();
