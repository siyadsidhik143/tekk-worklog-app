/**
 * constants.js — enumerations shared by forms, validation, filters and reports.
 */
OWT.constants = Object.freeze({
  APP_NAME: 'Personal Work Tracker',
  BACKUP_FORMAT: 'office-work-tracker-backup',
  BACKUP_VERSION: 1,

  PROJECT_STATUS: ['Active', 'On Hold', 'Completed', 'Archived'],
  ENVIRONMENTS: ['Dev', 'QA', 'UAT', 'Production'],
  CREDENTIAL_ENVIRONMENTS: ['Local', 'Dev', 'QA', 'UAT', 'Production'],

  WORK_CATEGORIES: [
    'Bug Fix', 'New Feature', 'Enhancement', 'Frontend Development', 'Backend Development',
    'API Integration', 'Code Review', 'QA Support', 'Deployment', 'Research',
    'Technical Discussion', 'Meeting', 'Other',
  ],
  WORK_STATUS: ['In Progress', 'Done', 'Blocked', 'On Hold'],

  TASK_TYPES: ['Bug', 'Feature', 'Enhancement', 'Technical Debt', 'Refactoring', 'Research'],
  PRIORITIES: ['Low', 'Medium', 'High', 'Critical'],
  /** Ticket lifecycle (Zoho Sprints style), in workflow order. */
  TASK_STATUS: [
    'Todo', 'Ready', 'Inprogress', 'InReview', 'Awaiting QA Build', 'QA Testing',
    'Blocked', 'Ready for Release', 'Released', 'Done',
  ],
  TASK_DEFAULT_STATUS: 'Todo',
  /** Statuses that mean the development work is finished (QA cleared). */
  TASK_DONE_STATUS: ['Ready for Release', 'Released', 'Done'],
  /** Statuses that mean the ticket needs no further action. */
  TASK_CLOSED_STATUS: ['Released', 'Done'],
  /** Migration of the previous status names (existing data and old backups). */
  TASK_STATUS_MIGRATION: {
    Open: 'Todo', 'In Progress': 'Inprogress', 'Code Review': 'InReview', 'Ready for QA': 'Awaiting QA Build',
    'QA Passed': 'Ready for Release', 'QA Failed': 'Inprogress', Closed: 'Done',
  },

  NOTE_CATEGORIES: [
    'Demo Preparation', 'Code Review Points', 'Sprint Review', 'Sprint Retrospective',
    'Technical Discussion', 'Meeting Notes', 'Important References', 'General Notes',
  ],
  NOTE_PRIORITIES: ['Low', 'Medium', 'High'],
  /** Categories that show the structured "review" section. */
  REVIEW_NOTE_CATEGORIES: ['Code Review Points', 'Sprint Review', 'Sprint Retrospective'],

  DEPLOY_STATUS: ['Pending', 'Deployed', 'Failed', 'Rolled Back'],
  ATTENDANCE_STATUS: ['Present', 'Absent', 'Half Day', 'Leave', 'Holiday'],

  /** Stores whose records carry a projectId (used for stats, project export and cascade delete). */
  PROJECT_STORES: ['workLogs', 'tasks', 'taskHistory', 'notes', 'credentials', 'releases', 'activity', 'documents', 'documentFolders'],

  /** Built-in document categories (custom ones live in the documentCategories store). */
  DOCUMENT_CATEGORIES: [
    'Technical Documentation', 'API Documentation', 'UI/UX Designs', 'Screenshots', 'Requirements & Specifications',
    'Architecture Documents', 'Database References', 'Deployment Documents', 'Bug References', 'Release Documents',
    'Meeting Documents', 'General References', 'Other',
  ],
  DOCUMENT_DEFAULT_CATEGORY: 'General References',
  /** Project Documents limits — adjust here. Supported file types are in file-types.js. */
  DOCUMENTS: {
    MAX_FILE_SIZE: 50 * 1024 * 1024,   // per file
    TEXT_PREVIEW_LIMIT: 1024 * 1024,   // TXT/LOG/MD preview reads at most this many bytes
    CSV_PREVIEW_ROWS: 500,
    THUMB_SIZE: 320,                   // px, longest side
    RECENT_LIMIT: 20,
  },

  PROJECT_ICONS: ['folder', 'terminal', 'wallet', 'users', 'cloud', 'monitor', 'database', 'rocket', 'layers', 'code', 'briefcase', 'shield'],
});
