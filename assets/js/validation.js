/**
 * validation.js — entity schemas and validators.
 * Used by forms (before save) and by JSON import (to reject corrupt records).
 */
OWT.validation = (() => {
  const C = OWT.constants;
  const U = OWT.utils;

  const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !!U.parseDate(v) && !isNaN(U.parseDate(v));
  const isTime = (v) => /^([01]?\d|2[0-3]):[0-5]\d$/.test(v);
  const isUrl = (v) => {
    try { const u = new URL(v); return ['http:', 'https:'].includes(u.protocol); } catch (e) { return false; }
  };

  /**
   * Rule keys: required, type ('string'|'date'|'time'|'url'|'number'|'enum'|'array'|'boolean'),
   * values (for enum), max (string length), min (number).
   */
  const SCHEMAS = {
    projects: {
      name: { required: true, type: 'string', max: 120 },
      description: { type: 'string', max: 1000 },
      status: { required: true, type: 'enum', values: C.PROJECT_STATUS },
      startDate: { type: 'date' },
      repoUrl: { type: 'url' },
      techStack: { type: 'array' },
    },
    workLogs: {
      projectId: { required: true, type: 'string' },
      date: { required: true, type: 'date' },
      title: { required: true, type: 'string', max: 200 },
      category: { required: true, type: 'enum', values: C.WORK_CATEGORIES },
      status: { required: true, type: 'enum', values: C.WORK_STATUS },
      environment: { type: 'enum', values: C.ENVIRONMENTS },
      startTime: { type: 'time' },
      endTime: { type: 'time' },
      timeSpentMinutes: { type: 'number', min: 0 },
      prUrl: { type: 'url' },
      ticketId: { type: 'string', max: 60 },
    },
    tasks: {
      projectId: { required: true, type: 'string' },
      ticketId: { required: true, type: 'string', max: 60 },
      title: { required: true, type: 'string', max: 200 },
      type: { required: true, type: 'enum', values: C.TASK_TYPES },
      priority: { required: true, type: 'enum', values: C.PRIORITIES },
      status: { required: true, type: 'enum', values: C.TASK_STATUS },
      assignedDate: { type: 'date' },
      dueDate: { type: 'date' },
      completionDate: { type: 'date' },
      prUrl: { type: 'url' },
    },
    taskHistory: {
      projectId: { required: true, type: 'string' },
      taskId: { required: true, type: 'string' },
    },
    notes: {
      projectId: { required: true, type: 'string' },
      title: { required: true, type: 'string', max: 200 },
      category: { required: true, type: 'enum', values: C.NOTE_CATEGORIES },
      priority: { type: 'enum', values: C.NOTE_PRIORITIES },
      tags: { type: 'array' },
      pinned: { type: 'boolean' },
      favourite: { type: 'boolean' },
    },
    credentials: {
      projectId: { required: true, type: 'string' },
      name: { required: true, type: 'string', max: 120 },
      environment: { required: true, type: 'enum', values: C.CREDENTIAL_ENVIRONMENTS },
      url: { type: 'url' },
      port: { type: 'number', min: 0 },
    },
    releases: {
      projectId: { required: true, type: 'string' },
      name: { required: true, type: 'string', max: 200 },
      environment: { required: true, type: 'enum', values: C.ENVIRONMENTS },
      releaseDate: { required: true, type: 'date' },
      status: { required: true, type: 'enum', values: C.DEPLOY_STATUS },
      prUrl: { type: 'url' },
    },
    attendance: {
      date: { required: true, type: 'date' },
      status: { required: true, type: 'enum', values: C.ATTENDANCE_STATUS },
      checkIn: { type: 'time' },
      checkOut: { type: 'time' },
      breaks: { type: 'array' },
    },
    activity: {
      projectId: { required: true, type: 'string' },
      type: { required: true, type: 'string' },
    },
    documents: {
      projectId: { required: true, type: 'string' },
      name: { required: true, type: 'string', max: 255 },
      extension: { required: true, type: 'string', max: 20 },
      size: { required: true, type: 'number', min: 0 },
      category: { required: true, type: 'string', max: 80 },
      tags: { type: 'array' },
      description: { type: 'string', max: 2000 },
      favourite: { type: 'boolean' },
      pinned: { type: 'boolean' },
    },
    documentFolders: {
      projectId: { required: true, type: 'string' },
      name: { required: true, type: 'string', max: 120 },
    },
    documentCategories: {
      name: { required: true, type: 'string', max: 80 },
    },
  };

  const LABELS = {
    name: 'Name', title: 'Title', date: 'Date', projectId: 'Project', ticketId: 'Ticket ID',
    status: 'Status', category: 'Category', type: 'Type', priority: 'Priority', environment: 'Environment',
    releaseDate: 'Release date', repoUrl: 'Repository URL', prUrl: 'Pull request URL', url: 'URL',
    startTime: 'Start time', endTime: 'End time', checkIn: 'Check-in', checkOut: 'Check-out',
    dueDate: 'Due date', assignedDate: 'Assigned date', completionDate: 'Completion date',
  };
  const label = (f) => LABELS[f] || f;

  function checkField(field, rule, value) {
    const empty = value == null || value === '' || (Array.isArray(value) && !value.length);
    if (empty) return rule.required ? `${label(field)} is required.` : null;
    switch (rule.type) {
      case 'string': if (typeof value !== 'string') return `${label(field)} must be text.`;
        if (rule.max && value.length > rule.max) return `${label(field)} must be at most ${rule.max} characters.`;
        break;
      case 'date': if (!isDate(value)) return `${label(field)} must be a valid date.`; break;
      case 'time': if (!isTime(value)) return `${label(field)} must be a valid time (HH:MM).`; break;
      case 'url': if (!isUrl(value)) return `${label(field)} must be a valid http(s) URL.`; break;
      case 'number': if (typeof value !== 'number' || isNaN(value)) return `${label(field)} must be a number.`;
        if (rule.min != null && value < rule.min) return `${label(field)} must be ≥ ${rule.min}.`;
        break;
      case 'enum': if (!rule.values.includes(value)) return `${label(field)} has an invalid value.`; break;
      case 'array': if (!Array.isArray(value)) return `${label(field)} must be a list.`; break;
      case 'boolean': if (typeof value !== 'boolean') return `${label(field)} must be true/false.`; break;
      default: break;
    }
    return null;
  }

  /** Entity-specific cross-field rules. */
  const CROSS = {
    workLogs(r, e) {
      if (r.startTime && r.endTime && r.startTime === r.endTime) e.endTime = 'End time must differ from start time.';
      if (!r.timeSpentMinutes && !(r.startTime && r.endTime)) e.timeSpentMinutes = 'Enter a start/end time or the time spent.';
      if (r.timeSpentMinutes > 24 * 60) e.timeSpentMinutes = 'Time spent cannot exceed 24 hours.';
    },
    tasks(r, e) {
      if (r.assignedDate && r.dueDate && r.dueDate < r.assignedDate) e.dueDate = 'Due date cannot be before the assigned date.';
      if (r.assignedDate && r.completionDate && r.completionDate < r.assignedDate) e.completionDate = 'Completion date cannot be before the assigned date.';
    },
    documents(r, e) {
      if (r.name && /[\\/:*?"<>|]/.test(r.name)) e.name = 'The file name can\'t contain \\ / : * ? " < > |';
      if (r.name && !OWT.fileTypes.get(OWT.fileTypes.extOf(r.name))) e.name = `The name must end with a supported extension (e.g. .${r.extension}).`;
    },
    documentFolders(r, e) {
      if (r.name && /[\\/:*?"<>|]/.test(r.name)) e.name = 'Folder names can\'t contain \\ / : * ? " < > |';
    },
    attendance(r, e) {
      const ci = U.timeToMin(r.checkIn), co = U.timeToMin(r.checkOut);
      if (co != null && ci == null) e.checkOut = 'Check-out requires a check-in time.';
      if (ci != null && co != null && co <= ci) e.checkOut = 'Check-out must be after check-in.';
      (r.breaks || []).forEach((b, i) => {
        const bs = U.timeToMin(b.start), be = U.timeToMin(b.end);
        const f = i === 0 ? 'breakStart' : 'checkIn';
        if (bs == null) { e[f] = 'Break start time is invalid.'; return; }
        if (ci != null && bs < ci) e[f] = 'Break cannot start before check-in.';
        if (be != null && be < bs) e[i === 0 ? 'breakEnd' : 'checkIn'] = 'Break end must be after break start.';
        if (co != null && be != null && be > co) e[i === 0 ? 'breakEnd' : 'checkOut'] = 'Break must end before check-out.';
      });
      if (['Absent', 'Leave', 'Holiday'].includes(r.status) && r.checkIn) e.status = `A "${r.status}" day should not have a check-in time.`;
    },
  };

  /** Returns an object of field → message. Empty object means valid. */
  function validate(store, record) {
    const schema = SCHEMAS[store];
    const errors = {};
    if (!record || typeof record !== 'object') return { _record: 'Invalid record.' };
    if (schema) {
      for (const [field, rule] of Object.entries(schema)) {
        const msg = checkField(field, rule, record[field]);
        if (msg) errors[field] = msg;
      }
    }
    if (CROSS[store]) CROSS[store](record, errors);
    return errors;
  }

  const isValid = (store, record) => Object.keys(validate(store, record)).length === 0;

  class ValidationError extends Error {
    constructor(errors) {
      super(Object.values(errors)[0] || 'Validation failed');
      this.errors = errors;
    }
  }

  function assertValid(store, record) {
    const errors = validate(store, record);
    if (Object.keys(errors).length) throw new ValidationError(errors);
  }

  return { validate, isValid, assertValid, ValidationError, isDate, isTime, isUrl, SCHEMAS };
})();
