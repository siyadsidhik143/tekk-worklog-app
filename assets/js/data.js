/**
 * data.js — domain service layer.
 *
 * All reads/writes from UI modules go through these services. Each project-
 * scoped query uses the `projectId` index, so modules can never accidentally
 * load another project's records. This file is the seam to replace with API
 * calls when moving to a backend (e.g. Next.js + REST/GraphQL).
 */
OWT.data = (() => {
  const S = OWT.storage;
  const U = OWT.utils;
  const V = OWT.validation;
  const C = OWT.constants;

  const trim = (v) => (typeof v === 'string' ? v.trim() : v);
  function clean(obj) {
    const out = {};
    for (const [k, v] of Object.entries(obj || {})) {
      if (v === undefined) continue;
      out[k] = trim(v);
    }
    return out;
  }
  const toNum = (v) => (v === '' || v == null ? null : Number(v));
  const toList = (v) => (Array.isArray(v) ? v : String(v || '').split(',')).map((s) => String(s).trim()).filter(Boolean);
  const byNewest = (field = 'updatedAt') => (a, b) => String(b[field] || '').localeCompare(String(a[field] || ''));

  /* ================================================================
   * Activity history (project timeline)
   * ================================================================ */
  async function touchProject(projectId) {
    const p = await S.get('projects', projectId);
    if (p) { p.lastActivityAt = U.nowIso(); await S.put('projects', p); }
  }

  async function logActivity(projectId, type, action, title, refId = null) {
    if (!projectId) return;
    await S.put('activity', { id: U.uid('act'), projectId, type, action, title: String(title || ''), refId, at: U.nowIso() });
    await touchProject(projectId);
  }

  const activity = {
    async listByProject(projectId, limit = 0) {
      const rows = (await S.getAllByIndex('activity', 'projectId', projectId)).sort(byNewest('at'));
      return limit ? rows.slice(0, limit) : rows;
    },
  };

  /* ================================================================
   * Projects
   * ================================================================ */
  function normalizeProject(d) {
    const r = clean(d);
    if ('techStack' in r) r.techStack = toList(r.techStack);
    return r;
  }

  async function assertUniqueProjectName(name, exceptId) {
    const all = await S.getAll('projects');
    if (all.some((p) => p.id !== exceptId && p.name.toLowerCase() === String(name).trim().toLowerCase())) {
      throw new V.ValidationError({ name: 'A project with this name already exists.' });
    }
  }

  const projects = {
    list: () => S.getAll('projects'),
    get: (id) => S.get('projects', id),

    async create(data) {
      const now = U.nowIso();
      const rec = {
        id: U.uid('prj'), name: '', description: '', logo: null, icon: 'folder', techStack: [],
        status: 'Active', startDate: U.todayStr(), repoUrl: '', notes: '', archivedFromStatus: null,
        ...normalizeProject(data), createdAt: now, updatedAt: now, lastActivityAt: now,
      };
      V.assertValid('projects', rec);
      await assertUniqueProjectName(rec.name);
      await S.put('projects', rec);
      await logActivity(rec.id, 'project', 'created', `Project "${rec.name}" created`, rec.id);
      return rec;
    },

    async update(id, data) {
      const old = await S.get('projects', id);
      if (!old) throw new Error('Project not found.');
      const rec = { ...old, ...normalizeProject(data), id, createdAt: old.createdAt, updatedAt: U.nowIso() };
      if (rec.status === 'Archived' && old.status !== 'Archived') rec.archivedFromStatus = old.status;
      V.assertValid('projects', rec);
      await assertUniqueProjectName(rec.name, id);
      await S.put('projects', rec);
      await logActivity(id, 'project', 'updated', 'Project details updated', id);
      return rec;
    },

    async archive(id) {
      const p = await S.get('projects', id);
      if (!p || p.status === 'Archived') return p;
      p.archivedFromStatus = p.status;
      p.status = 'Archived';
      p.updatedAt = U.nowIso();
      await S.put('projects', p);
      await logActivity(id, 'project', 'archived', 'Project archived', id);
      return p;
    },

    async restore(id) {
      const p = await S.get('projects', id);
      if (!p || p.status !== 'Archived') return p;
      p.status = p.archivedFromStatus && p.archivedFromStatus !== 'Archived' ? p.archivedFromStatus : 'Active';
      p.archivedFromStatus = null;
      p.updatedAt = U.nowIso();
      await S.put('projects', p);
      await logActivity(id, 'project', 'restored', 'Project restored from archive', id);
      return p;
    },

    /** Record counts per related store — used for listing cards and delete warnings. */
    async stats(id) {
      const out = {};
      for (const store of C.PROJECT_STORES) out[store] = await S.count(store, 'projectId', id);
      return out;
    },

    /** Deletes the project and ALL associated records (UI must confirm first). */
    async remove(id) {
      // Document file contents/thumbnails aren't indexed by project — remove them first.
      if (OWT.data.documents) await OWT.data.documents.purgeProjectFiles(id);
      const creds = await S.getAllByIndex('credentials', 'projectId', id);
      for (const c of creds) await OWT.secrets.deleteSecret(c.id);
      for (const store of C.PROJECT_STORES) await S.removeByIndex(store, 'projectId', id);
      await S.remove('projects', id);
      if (S.getPref('lastProjectId') === id) S.setPref('lastProjectId', null);
    },
  };

  /* ================================================================
   * Generic project-scoped entity service
   * ================================================================ */
  function entityService(store, cfg) {
    const svc = {
      async listByProject(projectId) {
        if (!projectId) return [];
        return (await S.getAllByIndex(store, 'projectId', projectId)).sort(byNewest('createdAt'));
      },
      get: (id) => S.get(store, id),

      async create(projectId, data) {
        if (!projectId || !(await S.get('projects', projectId))) throw new Error('Select a valid project first.');
        const now = U.nowIso();
        let rec = { ...cfg.defaults(), ...cfg.normalize(clean(data)), id: U.uid(cfg.prefix), projectId, createdAt: now, updatedAt: now };
        if (cfg.beforeSave) rec = await cfg.beforeSave(rec, null);
        V.assertValid(store, rec);
        await S.put(store, rec);
        await logActivity(projectId, cfg.activityType, 'created', `${cfg.label} added: ${cfg.titleOf(rec)}`, rec.id);
        if (cfg.afterCreate) await cfg.afterCreate(rec);
        return rec;
      },

      async update(id, data, opts = {}) {
        const old = await S.get(store, id);
        if (!old) throw new Error(`${cfg.label} not found.`);
        let rec = { ...old, ...cfg.normalize(clean(data)), id, projectId: old.projectId, createdAt: old.createdAt, updatedAt: U.nowIso() };
        if (cfg.beforeSave) rec = await cfg.beforeSave(rec, old);
        V.assertValid(store, rec);
        await S.put(store, rec);
        if (cfg.afterUpdate) await cfg.afterUpdate(rec, old);
        if (!opts.silent) await logActivity(rec.projectId, cfg.activityType, 'updated', `${cfg.label} updated: ${cfg.titleOf(rec)}`, rec.id);
        else await touchProject(rec.projectId);
        return rec;
      },

      async remove(id) {
        const old = await S.get(store, id);
        if (!old) return;
        if (cfg.beforeRemove) await cfg.beforeRemove(old);
        await S.remove(store, id);
        await logActivity(old.projectId, cfg.activityType, 'deleted', `${cfg.label} deleted: ${cfg.titleOf(old)}`, null);
      },
    };
    return svc;
  }

  /** Fill ticketId from a linked task when the user picked a task but left the ticket blank. */
  async function syncTaskLink(rec) {
    if (rec.taskId) {
      const t = await S.get('tasks', rec.taskId);
      if (!t || t.projectId !== rec.projectId) rec.taskId = null;
      else if (!rec.ticketId) rec.ticketId = t.ticketId;
    }
    if (!rec.taskId && rec.ticketId) {
      const match = (await S.getAllByIndex('tasks', 'ticketId', rec.ticketId)).find((t) => t.projectId === rec.projectId);
      if (match) rec.taskId = match.id;
    }
    return rec;
  }

  /* ---------------- Work logs ---------------- */
  const workLogs = entityService('workLogs', {
    prefix: 'wl', label: 'Work log', activityType: 'worklog',
    titleOf: (r) => (r.ticketId ? `${r.ticketId} – ${r.title}` : r.title),
    defaults: () => ({
      date: U.todayStr(), module: '', ticketId: '', taskId: null, title: '', category: 'Frontend Development',
      description: '', implementation: '', startTime: '', endTime: '', timeSpentMinutes: 0, status: 'Done',
      environment: '', branch: '', prUrl: '', notes: '',
    }),
    normalize(d) {
      if ('timeSpentMinutes' in d) d.timeSpentMinutes = toNum(d.timeSpentMinutes) || 0;
      if ('timeSpentHours' in d) {
        const h = toNum(d.timeSpentHours);
        d.timeSpentMinutes = h ? Math.round(h * 60) : (d.timeSpentMinutes || 0);
        delete d.timeSpentHours;
      }
      if (d.taskId === '') d.taskId = null;
      return d;
    },
    async beforeSave(rec) {
      if (rec.startTime && rec.endTime) rec.timeSpentMinutes = U.diffMinutes(rec.startTime, rec.endTime);
      return syncTaskLink(rec);
    },
  });
  workLogs.duplicate = async (id) => {
    const src = await S.get('workLogs', id);
    if (!src) throw new Error('Work log not found.');
    const { id: _i, createdAt, updatedAt, projectId, ...rest } = src;
    return workLogs.create(projectId, { ...rest, date: U.todayStr(), title: `${rest.title} (copy)`, status: 'In Progress' });
  };
  workLogs.listByTask = async (task) => {
    const all = await S.getAllByIndex('workLogs', 'projectId', task.projectId);
    return all.filter((l) => l.taskId === task.id || (task.ticketId && l.ticketId && l.ticketId.toLowerCase() === task.ticketId.toLowerCase()))
      .sort((a, b) => b.date.localeCompare(a.date));
  };
  workLogs.listAll = () => S.getAll('workLogs');

  /* ---------------- Tasks ---------------- */
  async function addHistory(task, action, from, to, note = '') {
    await S.put('taskHistory', { id: U.uid('th'), projectId: task.projectId, taskId: task.id, action, from, to, note, at: U.nowIso() });
  }

  const TRACKED_TASK_FIELDS = ['title', 'type', 'priority', 'dueDate', 'branch', 'commitSha', 'prUrl', 'module'];

  const tasks = entityService('tasks', {
    prefix: 'tsk', label: 'Ticket', activityType: 'task',
    titleOf: (r) => `${r.ticketId} – ${r.title}`,
    defaults: () => ({
      ticketId: '', title: '', module: '', type: 'Feature', description: '', priority: 'Medium', status: C.TASK_DEFAULT_STATUS,
      assignedDate: U.todayStr(), dueDate: '', completionDate: '', branch: '', commitSha: '', prUrl: '',
      devNotes: '', notes: '',
    }),
    normalize: (d) => d,
    async beforeSave(rec, old) {
      const dup = (await S.getAllByIndex('tasks', 'projectId', rec.projectId))
        .find((t) => t.id !== rec.id && t.ticketId.toLowerCase() === String(rec.ticketId).toLowerCase());
      if (dup) throw new V.ValidationError({ ticketId: `Ticket ${rec.ticketId} already exists in this project.` });
      if (C.TASK_CLOSED_STATUS.includes(rec.status) && !rec.completionDate) rec.completionDate = U.todayStr();
      if (old && old.status !== rec.status && !C.TASK_CLOSED_STATUS.includes(rec.status) && C.TASK_CLOSED_STATUS.includes(old.status) && old.completionDate === rec.completionDate) {
        rec.completionDate = ''; // re-opened
      }
      return rec;
    },
    async afterCreate(rec) { await addHistory(rec, 'created', null, rec.status, 'Ticket created'); },
    async afterUpdate(rec, old) {
      if (old.status !== rec.status) {
        await addHistory(rec, 'status', old.status, rec.status);
        await logActivity(rec.projectId, 'task', 'status', `${rec.ticketId}: ${old.status} → ${rec.status}`, rec.id);
      }
      const changed = TRACKED_TASK_FIELDS.filter((f) => (old[f] || '') !== (rec[f] || ''));
      if (changed.length) await addHistory(rec, 'updated', null, null, `Updated ${changed.join(', ')}`);
      if ((old.devNotes || '') !== (rec.devNotes || '')) await addHistory(rec, 'note', null, null, 'Development notes updated');
    },
    async beforeRemove(task) {
      await S.removeByIndex('taskHistory', 'taskId', task.id);
      // Keep linked work logs & releases, just detach them (ticket ID text remains).
      for (const store of ['workLogs', 'releases']) {
        const linked = await S.getAllByIndex(store, 'taskId', task.id);
        for (const r of linked) { r.taskId = null; await S.put(store, r); }
      }
    },
  });
  tasks.setStatus = (id, status) => tasks.update(id, { status });
  tasks.historyByProject = (projectId) => S.getAllByIndex('taskHistory', 'projectId', projectId);
  tasks.history = async (taskId) => (await S.getAllByIndex('taskHistory', 'taskId', taskId)).sort((a, b) => b.at.localeCompare(a.at));
  tasks.findByTicket = async (projectId, ticketId) => {
    if (!ticketId) return null;
    return (await S.getAllByIndex('tasks', 'projectId', projectId)).find((t) => t.ticketId.toLowerCase() === ticketId.toLowerCase()) || null;
  };
  tasks.listAll = () => S.getAll('tasks');

  /* ---------------- Notes ---------------- */
  const notes = entityService('notes', {
    prefix: 'note', label: 'Note', activityType: 'note',
    titleOf: (r) => r.title,
    defaults: () => ({
      title: 'Untitled note', category: 'General Notes', content: '', ticketId: '', tags: [], priority: 'Medium',
      pinned: false, favourite: false,
      demo: { featureName: '', sequence: '', keyFunctionality: '', talkingPoints: '', limitations: '', questions: '' },
      review: { feedback: '', issues: '', changesRequested: '', actionItems: '', followUps: '', relatedTickets: '' },
    }),
    normalize(d) {
      if ('tags' in d) d.tags = toList(d.tags);
      if ('title' in d && !d.title) d.title = 'Untitled note';
      return d;
    },
  });
  notes.listAll = () => S.getAll('notes');

  /* ---------------- Credentials (metadata only; secrets via OWT.secrets) ---------------- */
  const credentialsBase = entityService('credentials', {
    prefix: 'cred', label: 'Credential', activityType: 'credential',
    titleOf: (r) => r.name,
    defaults: () => ({ name: '', service: '', environment: 'Dev', username: '', hostname: '', port: null, url: '', description: '', notes: '', hasSecret: false }),
    normalize(d) {
      delete d.secret; delete d.password; // defensive: secrets never touch this store
      if ('port' in d) d.port = toNum(d.port);
      return d;
    },
    async beforeRemove(c) { await OWT.secrets.deleteSecret(c.id); },
  });

  function assertVaultWritable(secret) {
    if (secret && OWT.secrets.mode() === 'encrypted' && !OWT.secrets.isUnlocked()) {
      throw new Error('Unlock the credential vault before saving a secret.');
    }
  }

  const credentials = {
    ...credentialsBase,
    async create(projectId, data) {
      const { secret, ...meta } = data;
      assertVaultWritable(secret);
      const rec = await credentialsBase.create(projectId, { ...meta, hasSecret: !!secret });
      if (secret) await OWT.secrets.setSecret(rec.id, secret);
      return rec;
    },
    /** `secret`: undefined/'' keeps current value; `clearSecret: true` removes it. */
    async update(id, data) {
      const { secret, clearSecret, ...meta } = data;
      assertVaultWritable(secret);
      if (clearSecret) { await OWT.secrets.deleteSecret(id); meta.hasSecret = false; }
      else if (secret) { await OWT.secrets.setSecret(id, secret); meta.hasSecret = true; }
      return credentialsBase.update(id, meta);
    },
  };

  /* ---------------- Releases ---------------- */
  const releases = entityService('releases', {
    prefix: 'rel', label: 'Release', activityType: 'release',
    titleOf: (r) => `${r.name}${r.version ? ' v' + r.version : ''} → ${r.environment} (${r.status})`,
    defaults: () => ({
      name: '', module: '', ticketId: '', taskId: null, version: '', environment: 'Dev', releaseDate: U.todayStr(),
      branch: '', commitSha: '', prUrl: '', status: 'Pending', verificationNotes: '', releaseNotes: '',
    }),
    normalize(d) { if (d.taskId === '') d.taskId = null; return d; },
    beforeSave: (rec) => syncTaskLink(rec),
  });
  releases.listAll = () => S.getAll('releases');

  /* ================================================================
   * Attendance (GLOBAL — no projectId)
   * ================================================================ */
  function attendanceMetrics(rec, nowTime = null) {
    if (!rec) return { breakMin: 0, workMin: 0, onBreak: false, checkedIn: false, checkedOut: false };
    const isToday = rec.date === U.todayStr();
    const now = nowTime || (isToday ? U.currentTime() : null);
    let breakMin = 0;
    let onBreak = false;
    for (const b of rec.breaks || []) {
      if (b.start && b.end) breakMin += U.diffMinutes(b.start, b.end);
      else if (b.start && !b.end) { onBreak = true; if (now && !rec.checkOut) breakMin += Math.max(0, U.timeToMin(now) - U.timeToMin(b.start)); }
    }
    let gross = 0;
    if (rec.checkIn && rec.checkOut) gross = Math.max(0, U.timeToMin(rec.checkOut) - U.timeToMin(rec.checkIn));
    else if (rec.checkIn && now) gross = Math.max(0, U.timeToMin(now) - U.timeToMin(rec.checkIn));
    return {
      breakMin, workMin: Math.max(0, gross - breakMin), onBreak,
      checkedIn: !!rec.checkIn, checkedOut: !!rec.checkOut, ongoing: !!rec.checkIn && !rec.checkOut && isToday,
    };
  }

  async function attendanceByDate(date) {
    return (await S.getAllByIndex('attendance', 'date', date))[0] || null;
  }

  async function saveAttendance(rec) {
    rec.updatedAt = U.nowIso();
    V.assertValid('attendance', rec);
    const m = attendanceMetrics(rec);
    rec.totalBreakMinutes = m.breakMin;
    rec.totalWorkMinutes = rec.checkOut ? m.workMin : 0;
    await S.put('attendance', rec);
    return rec;
  }

  const attendance = {
    list: async () => (await S.getAll('attendance')).sort((a, b) => b.date.localeCompare(a.date)),
    getByDate: attendanceByDate,
    metrics: attendanceMetrics,

    async checkIn() {
      const today = U.todayStr();
      const existing = await attendanceByDate(today);
      if (existing && existing.checkIn) throw new Error(`You already checked in today at ${existing.checkIn}.`);
      if (existing && ['Leave', 'Holiday', 'Absent'].includes(existing.status)) {
        throw new Error(`Today is marked as "${existing.status}". Edit the record to change it.`);
      }
      const now = U.nowIso();
      const rec = existing || { id: U.uid('att'), date: today, breaks: [], notes: '', createdAt: now };
      rec.checkIn = U.currentTime();
      rec.checkOut = '';
      rec.status = 'Present';
      return saveAttendance(rec);
    },

    async startBreak() {
      const rec = await attendanceByDate(U.todayStr());
      if (!rec || !rec.checkIn) throw new Error('Check in before starting a break.');
      if (rec.checkOut) throw new Error('You have already checked out today.');
      if ((rec.breaks || []).some((b) => !b.end)) throw new Error('A break is already in progress.');
      rec.breaks = [...(rec.breaks || []), { start: U.currentTime(), end: '' }];
      return saveAttendance(rec);
    },

    async endBreak() {
      const rec = await attendanceByDate(U.todayStr());
      const open = rec && (rec.breaks || []).find((b) => !b.end);
      if (!open) throw new Error('No break is in progress.');
      const end = U.currentTime();
      open.end = U.timeToMin(end) < U.timeToMin(open.start) ? open.start : end;
      return saveAttendance(rec);
    },

    async checkOut() {
      const rec = await attendanceByDate(U.todayStr());
      if (!rec || !rec.checkIn) throw new Error('You have not checked in today.');
      if (rec.checkOut) throw new Error(`You already checked out at ${rec.checkOut}.`);
      if ((rec.breaks || []).some((b) => !b.end)) throw new Error('End your current break before checking out.');
      const now = U.currentTime();
      if (U.timeToMin(now) <= U.timeToMin(rec.checkIn)) throw new Error('Check-out must be after check-in.');
      rec.checkOut = now;
      return saveAttendance(rec);
    },

    /** Manual create / correction. `data.breaks` replaces all breaks if supplied. */
    async upsert(id, data) {
      const dup = await attendanceByDate(data.date);
      if (dup && dup.id !== id) throw new V.ValidationError({ date: `An attendance record for ${U.fmtDate(data.date)} already exists.` });
      const old = id ? await S.get('attendance', id) : null;
      const now = U.nowIso();
      const rec = { breaks: [], notes: '', ...(old || { id: U.uid('att'), createdAt: now }), ...clean(data) };
      if (['Absent', 'Leave', 'Holiday'].includes(rec.status)) { rec.checkIn = ''; rec.checkOut = ''; rec.breaks = []; }
      return saveAttendance(rec);
    },

    remove: (id) => S.remove('attendance', id),
  };

  /* ================================================================
   * Metrics shared by dashboard and reports
   * ================================================================ */
  const metrics = {
    taskSummary(taskList, releaseList = []) {
      const by = (s) => taskList.filter((t) => t.status === s).length;
      const done = (t) => C.TASK_DONE_STATUS.includes(t.status);
      const prodTaskIds = new Set(releaseList.filter((r) => r.environment === 'Production' && r.status === 'Deployed' && r.taskId).map((r) => r.taskId));
      return {
        total: taskList.length,
        todo: by('Todo'),
        inProgress: by('Inprogress'),
        bugsFixed: taskList.filter((t) => t.type === 'Bug' && done(t)).length,
        featuresImplemented: taskList.filter((t) => ['Feature', 'Enhancement'].includes(t.type) && done(t)).length,
        pending: taskList.filter((t) => !C.TASK_CLOSED_STATUS.includes(t.status)).length,
        awaitingQaBuild: by('Awaiting QA Build'),
        qaTesting: by('QA Testing'),
        releasedToProd: taskList.filter((t) => t.status === 'Released' || prodTaskIds.has(t.id)).length,
        byStatus: C.TASK_STATUS.map((s) => ({ label: s, value: by(s) })),
      };
    },
    logMinutes: (logs) => U.sum(logs, (l) => l.timeSpentMinutes),

    /** Date (YYYY-MM-DD) a task first reached a "done" status, from history or completion date. */
    taskDoneDate(task, history = []) {
      if (!C.TASK_DONE_STATUS.includes(task.status)) return null; // only tasks that are currently done
      const hits = history.filter((h) => h.taskId === task.id && h.action === 'status' && C.TASK_DONE_STATUS.includes(h.to))
        .map((h) => U.toDateStr(new Date(h.at))).sort();
      if (hits.length) return hits[hits.length - 1];
      if (C.TASK_DONE_STATUS.includes(task.status)) return task.completionDate || (task.updatedAt ? U.toDateStr(new Date(task.updatedAt)) : null);
      return null;
    },
  };

  /* ================================================================
   * Backup / restore (JSON) — secrets are never included
   * ================================================================ */
  /** Maps legacy ticket status names to the current workflow (idempotent). */
  const migrateStatus = (s) => (s && C.TASK_STATUS_MIGRATION[s]) || s;
  function migrateTicketRecord(store, r) {
    if (store === 'tasks' && r.status) return { ...r, status: migrateStatus(r.status) };
    if (store === 'taskHistory') return { ...r, from: migrateStatus(r.from), to: migrateStatus(r.to) };
    return r;
  }

  /** Upgrades stored tickets/history saved with the previous status names. */
  async function migrateTicketStatuses() {
    let changed = 0;
    for (const store of ['tasks', 'taskHistory']) {
      const rows = await S.getAll(store);
      const updates = rows.map((r) => migrateTicketRecord(store, r)).filter((r, i) => JSON.stringify(r) !== JSON.stringify(rows[i]));
      if (updates.length) { await S.bulkPut(store, updates); changed += updates.length; }
    }
    return changed;
  }

  // Document *metadata* is included; file contents are only in the full (.zip) backup.
  const BACKUP_STORES = ['projects', 'workLogs', 'tasks', 'taskHistory', 'notes', 'credentials', 'releases', 'attendance', 'activity', 'documentCategories', 'documentFolders', 'documents'];
  const GLOBAL_STORES = ['projects', 'attendance', 'documentCategories']; // records without a projectId
  const SECRET_KEYS = ['secret', 'password', 'apiKey', 'token'];
  const stripSecrets = (r) => { const c = { ...r }; SECRET_KEYS.forEach((k) => delete c[k]); return c; };

  const backup = {
    STORES: BACKUP_STORES,

    async exportAll() {
      const data = {};
      for (const s of BACKUP_STORES) data[s] = (await S.getAll(s)).map(s === 'credentials' ? stripSecrets : (x) => x);
      return { format: C.BACKUP_FORMAT, version: C.BACKUP_VERSION, exportedAt: U.nowIso(), scope: 'all', data };
    },

    async exportProject(projectId) {
      const project = await S.get('projects', projectId);
      const data = { projects: project ? [project] : [] };
      for (const s of C.PROJECT_STORES) data[s] = (await S.getAllByIndex(s, 'projectId', projectId)).map(s === 'credentials' ? stripSecrets : (x) => x);
      return { format: C.BACKUP_FORMAT, version: C.BACKUP_VERSION, exportedAt: U.nowIso(), scope: 'project', data };
    },

    /** Parse & validate a backup file. Returns { ok, error, data, report }. */
    async analyze(text, mode = 'merge') {
      let json;
      try { json = JSON.parse(text); } catch (e) { return { ok: false, error: 'The file is not valid JSON.' }; }
      if (!json || typeof json !== 'object' || json.format !== C.BACKUP_FORMAT || !json.data || typeof json.data !== 'object') {
        return { ok: false, error: 'This file is not a Personal Work Tracker backup.' };
      }
      if (Number(json.version) > C.BACKUP_VERSION) return { ok: false, error: 'This backup was created by a newer version of the app.' };

      const existingProjectIds = mode === 'merge' ? new Set((await S.getAll('projects')).map((p) => p.id)) : new Set();
      const report = {};
      const data = {};
      const importedProjectIds = new Set();

      for (const store of BACKUP_STORES) {
        const rows = Array.isArray(json.data[store]) ? json.data[store] : [];
        const seen = new Set();
        const r = { total: rows.length, valid: 0, invalid: 0, duplicateInFile: 0, orphaned: 0 };
        data[store] = [];
        for (const raw of rows) {
          if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !raw.id) { r.invalid++; continue; }
          if (seen.has(raw.id)) { r.duplicateInFile++; continue; }
          const rec = migrateTicketRecord(store, store === 'credentials' ? stripSecrets(raw) : raw);
          if (!V.isValid(store, rec)) { r.invalid++; continue; }
          if (!GLOBAL_STORES.includes(store) && !importedProjectIds.has(rec.projectId) && !existingProjectIds.has(rec.projectId)) {
            r.orphaned++; continue;
          }
          seen.add(raw.id);
          data[store].push(rec);
          r.valid++;
          if (store === 'projects') importedProjectIds.add(rec.id);
        }
        report[store] = r;
      }
      return { ok: true, data, report, exportedAt: json.exportedAt, scope: json.scope };
    },

    /**
     * mode: 'merge' | 'replace'
     * onDuplicate (merge only): 'skip' keeps existing records, 'overwrite' replaces them.
     */
    async apply(analysis, { mode = 'merge', onDuplicate = 'skip' } = {}) {
      const result = {};
      if (mode === 'replace') {
        for (const s of BACKUP_STORES) await S.clear(s);
        await S.clear('documentBlobs');
        await S.clear('documentThumbs');
        await OWT.secrets.clearAll();
      }
      for (const store of BACKUP_STORES) {
        let rows = analysis.data[store] || [];
        let skipped = 0;
        if (mode === 'merge') {
          const existing = await S.getAll(store);
          const ids = new Set(existing.map((r) => r.id));
          const dates = store === 'attendance' ? new Map(existing.map((r) => [r.date, r.id])) : null;
          const keep = [];
          for (const r of rows) {
            const dupId = ids.has(r.id);
            const dupDate = dates && dates.has(r.date) && dates.get(r.date) !== r.id;
            if ((dupId || dupDate) && onDuplicate === 'skip') { skipped++; continue; }
            if (dupDate && onDuplicate === 'overwrite') await S.remove('attendance', dates.get(r.date));
            keep.push(r);
          }
          rows = keep;
        }
        if (store === 'credentials') rows = rows.map((r) => ({ ...r, hasSecret: false }));
        if (store === 'documentCategories') {
          // Same category name under a different id → keep the existing one.
          const names = new Set((await S.getAll(store)).map((c) => c.name.toLowerCase()));
          const before = rows.length;
          rows = rows.filter((c) => !names.has(c.name.toLowerCase()));
          skipped += before - rows.length;
        }
        if (store === 'documents' && mode === 'merge') {
          // Overwritten documents: drop the old file contents if they pointed elsewhere.
          for (const r of rows) {
            const old = await S.get('documents', r.id);
            if (old && old.storage && r.storage && old.storage.ref !== r.storage.ref) {
              await OWT.fileStore.remove(old.storage.ref);
              await OWT.fileStore.removeThumb(old.thumbnailRef);
            }
          }
        }
        await S.bulkPut(store, rows);
        result[store] = { imported: rows.length, skipped };
        if (store === 'documents') result.importedDocuments = rows;
      }
      return result;
    },
  };

  /* ================================================================
   * Maintenance
   * ================================================================ */
  async function resetAll() {
    await S.clearAll();
    await OWT.secrets.clearAll();
    const theme = S.getPref('theme');
    S.clearPrefs();
    if (theme) S.setPref('theme', theme);
  }

  return {
    projects, workLogs, tasks, notes, credentials, releases, attendance, activity,
    metrics, backup, resetAll, logActivity, migrateTicketStatuses,
  };
})();
