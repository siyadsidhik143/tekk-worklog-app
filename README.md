# Personal Work Tracker

A personal, multi-project work tracker that runs entirely in your browser. Pick a project first, then manage its work logs, tasks, notes, credential references and documents in that project's own workspace. Attendance is tracked globally, across all projects.

- **No backend, no build step, no install.** Plain HTML, CSS and JavaScript (ES6+).
- **Works offline.** It needs no CDNs. The icons and charts are bundled locally.
- **Persistent.** Data lives in IndexedDB. LocalStorage holds only preferences.

---

## 1. Getting started

### Option A: open the file (simplest)

Double-click `index.html`. Any recent Chrome, Edge or Firefox works.

### Option B: serve it locally (recommended for daily use)

Some browsers treat each `file://` page as a separate origin. Serving from `localhost` keeps your data under one stable origin.

```bash
# from the project folder
python -m http.server 8080
# or
npx serve .
```

Then open <http://localhost:8080>.

> Your data belongs to the browser profile **and** the origin (`file://` vs `http://localhost:8080`). If you switch between them, use **Data & Backup → Export / Import** to move your data.

On first launch the app loads **sample data**: 5 projects with tasks, work logs, notes, releases, dummy credentials and about a month of attendance. You can edit or delete all of it. To start clean, go to **Data & Backup → Reset all data**.

---

## 2. Folder structure

```
office-work-tracker/
├── index.html                  App shell; loads CSS and JS in dependency order
├── README.md
├── sample-data/
│   └── sample-backup.json      The same sample data as an importable backup
└── assets/
    ├── css/
    │   ├── styles.css          Design tokens (light/dark), base, app shells
    │   ├── components.css      Buttons, inputs, forms, modals, toasts, badges, tables
    │   ├── dashboard.css       Feature styles (cards, charts, timeline, notepad, calendar…)
    │   ├── documents.css       Project Documents (library, upload panel, preview)
    │   └── responsive.css      Tablet/mobile layouts, print, reduced motion
    ├── images/
    │   ├── tekk_ai.png         App logo (header and sidebar)
    │   ├── favicon-16.png      Browser-tab icons, made from the tekk.ai circuit emblem
    │   ├── favicon-32.png
    │   ├── apple-touch-icon.png  Home-screen icon (180×180)
    │   └── default-project-logo.svg
    └── js/
        ├── utils.js            Dates, durations, formatting, CSV, files, clipboard
        ├── constants.js        Enumerations (statuses, categories, environments…) and document limits
        ├── file-types.js       Supported document types (configurable): groups, MIME types, previews, validation
        ├── zip.js              Dependency-free ZIP writer/reader (bulk download, full backup, ZIP preview)
        ├── icons.js            Inline SVG icon set (Lucide style)
        ├── storage.js          IndexedDB adapter (+ in-memory fallback), LocalStorage prefs
        ├── file-store.js       Storage abstraction for document file contents (IndexedDB now; backend later)
        ├── page-state.js       Keeps per-page UI state + scroll across a refresh (sessionStorage)
        ├── secret-store.js     Credential secret abstraction (session / AES-GCM vault)
        ├── validation.js       Entity schemas and validators (forms + import)
        ├── data.js             Domain services: CRUD, history, activity, metrics, backup
        ├── document-service.js Documents, folders and categories services (upload pipeline, duplicates, moves)
        ├── seed.js             First-run sample data
        ├── ui.js               Modal, confirm, prompt, toast, form builder, table, markdown
        ├── charts.js           Dependency-free bar / column / donut charts
        ├── router.js           Hash router
        ├── layout.js           Listing shell, workspace shell, sidebar, breadcrumb, switcher
        ├── projects.js         Project Listing (landing) + project CRUD dialogs
        ├── dashboard.js        Project Overview
        ├── documents.js        Project Documents
        ├── work-logs.js        Daily Work Log
        ├── tasks.js            My Tickets (card + table views)
        ├── notepad.js          Notepad
        ├── credentials.js      Credentials
        ├── project-settings.js Project Settings
        ├── attendance.js       Global Attendance
        ├── reports.js          Global Reports
        ├── data-management.js  Data & Backup (import/export/reset)
        └── app.js              Bootstrap & route registration
```

---

## 3. Architecture

```
 UI modules (projects, dashboard, work-logs, tasks, notepad, …)
        │  render(view, project) · use OWT.ui components
        ▼
 Service layer  ── data.js (OWT.data) ──  validation.js · secret-store.js
        │  projects / workLogs / tasks / notes / credentials / releases /
        │  attendance / activity / metrics / backup
        ▼
 Storage adapter ── storage.js (OWT.storage) ── IndexedDB (fallback: memory)
```

- **Module pattern.** Each file registers itself on one `window.OWT` namespace (`OWT.data`, `OWT.ui`, `OWT.modules.tasks`, …). Ordinary script tags are used on purpose so the app runs from `file://`. Browsers block ES-module imports from `file://`.
- **UI modules never touch IndexedDB.** They only call `OWT.data.*`. To move to a backend, re-implement `storage.js` (or the services in `data.js`) against a REST or GraphQL API. The UI stays unchanged.
- **Migrating to React or Next.js.** `constants.js`, `validation.js`, `utils.js` and the services in `data.js` hold no DOM code, so they port directly. Each feature module maps one-to-one to a page component.

### Navigation flow

```
#/projects  (shown when the app is opened without a route)
   └─ click a project card
      └─ #/project/:projectId/:module
           overview | worklogs | tasks | notepad | credentials | settings
Global pages: #/attendance · #/global-reports · #/data
```

- The workspace keeps the project's **logo and name** in the sidebar, which shows on mobile as a compact header label. It also has a **breadcrumb** (`Projects › Tekk Console › Daily Work Log`), a **project switcher** that keeps the current module, **Back to Projects**, and an **attendance status pill** linking to Global Attendance.
- The last opened project is remembered (`lastProjectId` in LocalStorage), and so is your preferred My Tickets view (`ticketsView`). The listing offers a **Continue where you left off** shortcut.
- **Refresh and direct links keep your place.** Reloading the browser, or opening a link such as `#/project/<id>/tasks`, reopens that exact page. Per-page UI state also comes back after a refresh: search, filters, sort, card/table view, the selected note, the report range, the attendance month and the scroll position. It's kept in `sessionStorage` (this browser tab only) and never includes credential secrets. An unknown project link falls back to the listing, and a project link without a module opens its Overview.

---

## 4. Data model

All records have a unique `id` (prefixed, e.g. `tsk_…`), plus `createdAt` and `updatedAt` timestamps in ISO format.

| Store | Key fields | Relationship |
|---|---|---|
| `projects` | name, description, logo (data URL) / icon, techStack[], status, startDate, repoUrl, notes, lastActivityAt, archivedFromStatus | root |
| `workLogs` | **projectId**, date, module, ticketId, taskId?, title, category, description, implementation, startTime, endTime, timeSpentMinutes, status, environment, branch, prUrl, notes | → project, → task (optional) |
| `tasks` (My Tickets) | **projectId**, ticketId (unique per project), title, module, type, priority, status, assignedDate, dueDate, completionDate, branch, commitSha, prUrl, devNotes, notes | → project |
| `taskHistory` | **projectId**, taskId, action (`created`/`status`/`updated`/`note`), from, to, note, at | → task |
| `notes` | **projectId**, title, category, content (Markdown-lite), ticketId, tags[], priority, pinned, favourite, demo{…}, review{…} | → project |
| `credentials` | **projectId**, name, service, environment, username, hostname, port, url, description, notes, hasSecret | → project (secret stored separately) |
| `releases` | **projectId**, name, module, ticketId, taskId?, version, environment, releaseDate, branch, commitSha, prUrl, status, verificationNotes, releaseNotes | → project, → task (optional) |
| `activity` | **projectId**, type, action, title, refId, at | project timeline |
| `documents` | **projectId**, folderId?, name, originalName, extension, mimeType, size, storage {provider, ref}, contentHash (SHA-256), category, tags[], description, favourite, pinned, thumbnailRef?, width?, height?, lastOpenedAt | → project, → folder (optional) |
| `documentBlobs` | id = storage ref, blob (the original file, never modified) | internal; only in the full .zip backup |
| `documentThumbs` | id, blob (≤ 320 px image thumbnail) | internal |
| `documentFolders` | **projectId**, parentId?, name | nested folders |
| `documentCategories` | name | custom categories, **shared by all projects** (built-ins are in `constants.js`) |
| `attendance` | date (one per day), checkIn, checkOut, breaks[{start,end}], status, notes, totalBreakMinutes, totalWorkMinutes | **global, no projectId** |
| `secrets` | id = credentialId, iv, ct (AES-GCM ciphertext) | internal, never exported |
| `meta` | `seeded`, `vault` (salt + verifier) | internal |

The `releases` store is kept so that release records from earlier versions stay in your data and backups. The Release Management and Reports & Analytics sections have been removed from the app.

**Naming.** The UI calls these records *tickets* (**My Tickets**). Internally the store, route (`#/project/:id/tasks`) and field names keep the `task` naming, so existing data and backups still work unchanged.

**Links.** A work log or release can link to a ticket by `taskId`. When only a ticket ID is typed, the service links it to the matching task in the same project automatically. A task's work logs are found by `taskId` **or** a matching ticket ID.

### Project data isolation

- Every project-scoped query goes through an IndexedDB **`projectId` index** (`getAllByIndex(store, 'projectId', id)`). No module loads another project's records and filters them on screen.
- On create, the service stamps `projectId` from the active workspace and checks that the project exists. On update, `projectId` can't be changed.
- Project reports use only that project's data. Global reports and Attendance combine data from all projects on purpose.
- Deleting a project removes all of its related records **only after** a dialog lists the impact and you type the project name.

---

## 5. Modules

| Module | Highlights |
|---|---|
| **Project Listing** | A single header row (title and project count, search, Continue, sort, Add Project) that stacks on tablets and phones. Card grid with logo, tech stack, status, dates, ticket and release counts. Every project is listed; archived ones are dimmed and shown last so they can be restored. Search; sort by name or last activity. Add, view, edit, archive, restore and delete. Upload an image logo (resized to 256 px) or pick an icon. |
| **Project Documents** | A per-project file library laid out like **Windows File Explorer**. **Toolbar:** Upload, New folder, then Open / Download / Rename / Move / Delete for the selected items, and Search. **Address bar:** Back, Up and a clickable path. **Left pane:** Quick access (Pinned, Favourites, Recent) and the folder tree. **Details list:** Name (file-type icon or image thumbnail), Date modified, Type and Size; click a header to sort; folders are listed first. **Status bar:** item count, selection size and storage. **Mouse and keyboard:** click to select (Ctrl/Shift for several), double-click or click the name to open, right-click for all actions; Enter opens, F2 renames, Delete deletes, Backspace goes up, Ctrl+A selects all, Esc clears. **Uploads:** several files at once, or drag them onto the list or onto a folder; they start right away into the current folder, with validation (type, signature, empty, max 50 MB) and duplicate handling (Keep both / Replace / Skip). Category, tags, description, pin and favourite are set under **Properties** (right-click), which also has Manage categories. Folders download as a .zip with their subfolders. **Previews:** images, PDF, TXT/LOG, Markdown, CSV and ZIP contents; Word, Excel and PowerPoint files are download-only. The only filter is Search, which looks in the current folder and its subfolders and shows each result's location. |
| **Project Overview** | 9 ticket-lifecycle metric cards (click to filter My Tickets), quick work-log entry, ticket status overview, hours over the last 7 days, recent work, activity timeline. The "Released" card counts tickets with status Released. |
| **Daily Work Log** | One table with columns Date, Ticket ID, Title, Module / Feature, Category, Description, Comments, Start Time, End Time, Time Spent, Status, Actions (Edit, Duplicate, Delete); click the title to view an entry, and click a header to sort. Long Description and Comments are cut to 2 lines with **Show more**. The only filters are **Search** (title, ticket, description, comments, module, category) and **Date** (All dates, Today, Yesterday, This week, Last week, This month, Last month, Custom range). A line under the filters shows the entry count and total time, plus attendance hours when the range is a single day. Click a ticket to see all its logs. "Comments" is the work log's notes field (shown as Additional Notes before). CSV export. |
| **My Tickets** | Ticket management modelled on Zoho Sprints. **Card View** (default): a compact card per ticket showing ID, title, type, priority (coloured edge and icon), status (changeable inline), project/module, created, assigned and due dates (overdue in red), short description and logged time. **Table View**: sortable columns for Ticket ID, Title, Type, Priority, Status, Module, Created Date, Due Date, Logged and Actions. Both views use the same records and share search, filters (status, priority, type, module) and sort, so switching keeps them. Your preferred view is remembered after a refresh. Ticket detail shows the Dev → QA → UAT → Prod pipeline, status history, linked work logs (with total time), linked releases, and quick "add work log" or "add release". The QA statuses are progress milestones only. CSV export. |
| **Notepad** | **Full-page listing:** a table of notes showing Title (with a one-line preview and pin/favourite markers), Category, Priority, Ticket, Created and Last updated; pinned notes stay on top, and you can click a column header to sort. Click a Category or Priority value to change it from a dropdown, without opening the note. It has Search, **Create New Note** and an Export menu (Markdown or text for the notes shown). Each row's ⋯ menu offers Pin, Favourite, Copy, Export and Delete. **Popup editor:** click a note, or Create New Note, to open a window-sized editor with no title bar. It has just a **Heading** and a large **rich-text area**, with one compact toolbar row: Font, Font size, Heading, **Bold**, *Italic*, Underline, Strikethrough, Text colour, Highlight, Bulleted list, Numbered list, Checklist (click the box to tick it), Align left/centre/right, Line spacing, Quote, Code and Clear formatting. Font, size, colour and highlight apply to the selected text (or to what you type next); line spacing applies to the selected lines. These styles are saved with the note; only the listed fonts, sizes 8–72px, plain colours and the listed line spacings are kept. Toolbar buttons highlight to match the text at the cursor, and the font and size buttons show the current values. Ctrl+B / I / U work. **Editor settings** (gear icon, saved in this browser for all notes): default font, default size, line spacing, text width (full or comfortable/centred) and spell check, with Reset to defaults. **Links:** web addresses (https://… or www.…) become clickable links when you type, paste or save them, and older notes are linked when opened. Clicking a link opens it in a new browser tab, so the app tab stays put. **Ctrl+S** (Cmd+S on Mac) saves without closing the popup, and the footer shows the save status (Saving… → Saved, or Unsaved changes) with the last-updated time. **Save** saves and closes. **Save** and **Cancel** are always visible at the bottom, and a close (X) button sits in the top-right corner. Closing with unsaved changes asks first. New notes are only stored when saved. The formatted text is stored as allow-listed HTML (`contentHtml`; pasted or imported HTML is cleaned and scripts, images and event handlers are removed), with a Markdown copy in `content` used for search, list previews, Copy and MD/TXT export. Older Markdown notes open already formatted. Saving changes only the heading and text, so category, priority, ticket, tags, pin, favourite and demo/review points stay as they were |
| **Credentials** | **Table:** Name (with the service under it), Environment (Local, Dev, QA, UAT or Production), Username (copy), Password (always masked; show/hide and copy), Host, URL, Updated and Actions (Edit, Delete). Click a header to sort. Search plus Service and Environment filters. No column grows wider than 500px; long values are shortened with "…" and the full value shows on hover, and Host and URL shrink first so the table fits without sideways scrolling. **Details modal:** click a row for a compact view of the name and environment, service, username, password, host and port, URL, description and notes. Each value has a Copy button, and empty fields are hidden. The password is masked every time the modal opens; use show/hide to reveal it. If the vault is locked or the secret isn't stored, the modal says so. Modal actions: Delete, Edit, Close. A slim warning banner and vault bar sit above the table. Secret storage is **session-only by default**, with an optional **encrypted vault** (see section 7). |
| **Project Settings** | Inline edit form (information, logo, tech stack, repo, status, notes), created and updated dates, per-project JSON backup, archive or restore, delete with impact warning. |
| **Global Attendance** | Check in, start and end break, check out. Duplicate check-ins and invalid sequences are blocked: no break before check-in, no check-out during a break, check-out must come after check-in. Live working-time counter. Manual entry and correction (click any calendar day). Monthly calendar, monthly summary, attendance vs logged-hours chart, utilisation %, history, CSV export. |
| **Global Reports** | Attendance days, working hours, leave, absent and holidays, project time split, monthly productivity (attendance vs logged hours, utilisation, tasks completed). CSV and JSON. |
| **Data & Backup** | Storage status. **Full JSON backup and import**: validated per record, merge (skip or overwrite duplicates) or replace. CSV exports for all projects (work logs, tasks, releases, attendance). All notes as MD/TXT. Load sample data. **Reset**: you must type `RESET`. |

### How some metrics are defined

- **Ticket statuses** (in workflow order): `Todo`, `Ready`, `Inprogress`, `InReview`, `Awaiting QA Build`, `QA Testing`, `Blocked`, `Ready for Release`, `Released`, `Done`. Tickets saved with the earlier status names, and older backups, are migrated automatically: Open→Todo, In Progress→Inprogress, Code Review→InReview, Ready for QA→Awaiting QA Build, QA Passed→Ready for Release, QA Failed→Inprogress, Closed→Done.
- **Bugs fixed / Features implemented**: tickets of type Bug (or Feature/Enhancement) whose current status is `Ready for Release`, `Released` or `Done`. Date-range reports use the date the ticket last moved into one of those statuses.
- **Pending**: any status other than `Released` or `Done`.
- **Released**: tickets with status `Released`.
- **Attendance working hours**: (check-out − check-in) − total break time.

---

## 6. Backup, import and export

- **JSON backup** (`Data & Backup`) contains every store except `secrets`, `meta` and the document file stores. Credential records hold metadata only, and documents are included as details only.
- **Full backup (.zip)** contains `backup.json` plus every document file (`files/<ref>`) and thumbnail (`thumbs/<ref>`). The app shows the total size before exporting. Importing the .zip restores the data **and** the files. Importing a JSON backup that lists documents shows a warning, and those documents show "File content not available" until a full backup is restored.
- **Import** checks the file format and version, validates every record against the entity schemas, and rejects records that point to a missing project. Duplicate IDs inside the file are dropped. Duplicates of existing IDs, or an existing attendance date, are skipped or overwritten (your choice). **Replace** wipes everything first and needs a typed confirmation.
- `sample-data/sample-backup.json` contains the sample data. Import it at any time.
- **CSV** files are UTF-8 with a BOM so Excel reads them correctly. Values starting with `= + - @` are escaped to prevent spreadsheet formula injection.

---

## 7. Known limitations (please read)

### Credentials are not a password manager

- This is a local, browser-based tool. **Store dummy or non-sensitive values only.**
- **Default: session-only.** Secret values are kept in memory and are **lost when the page is refreshed**. Persistence is effectively off. This also applies to the sample dummy passwords, so after a refresh they show "not available".
- **Optional: encrypted persistence.** Credentials → *Enable encrypted persistence*. Secrets are then encrypted with AES-GCM-256 using a key derived from your passphrase (PBKDF2-SHA-256, 250,000 iterations) and stored as ciphertext in IndexedDB. The passphrase and key are never stored; you unlock the vault each session. **If you forget the passphrase, the secrets can't be recovered.** Anyone with access to your unlocked browser session can still see the secrets.
- **Disable persistence** at any time. This erases all stored ciphertext.
- Secrets are **never** written to LocalStorage, never written to IndexedDB as plain text, and never included in JSON backups, CSV exports, reports, console logs or error messages.
- `secret-store.js` is the integration point for a real vault (a backend secrets service, 1Password or Bitwarden CLI, and so on).

### General

- Data lives in a single browser profile and origin. Clearing site data deletes it, so **export backups regularly**. The Data page shows when you last backed up.
- If IndexedDB can't be opened (some private-browsing modes, blocked storage), the app falls back to **in-memory** storage and shows a red banner. Export before closing the tab.
- One user only. There is no sync between devices or browsers (use backup and import).
- Charts are lightweight built-in SVG and HTML, not Chart.js, so the app works fully offline. Swapping in Chart.js later would only touch `charts.js`.
- Attendance supports one shift per day. Shifts that cross midnight aren't supported (check-out must be after check-in on the same date).
- Logo images are stored as data URLs inside IndexedDB, downscaled to at most 256 px.

### Project Documents
- Files are stored in this browser's IndexedDB. The limit is a share of free disk space (often many GB), shown on the Documents page. Browsers may clear stored data when the disk is nearly full unless the site has *persistent storage*. The app requests it after the first upload; Chrome usually grants it on `http://localhost` but may refuse it for a double-clicked `file://` page. **For important documents, run the app from localhost and export full (.zip) backups regularly.**
- Maximum 50 MB per file, set in `constants.js` (`DOCUMENTS.MAX_FILE_SIZE`). A file is read fully into memory while it uploads.
- Word, Excel and PowerPoint (DOC/DOCX, XLS/XLSX, PPT/PPTX) can't be previewed offline in a browser, so they're download-only. Adding local preview libraries for DOCX and XLSX is a possible next step.
- Supported types live in `file-types.js`: add one entry to support a new format. Validation is by extension plus a file-signature check for PNG, JPG, GIF, WebP, PDF, Office and ZIP files. Browsers often report no MIME type for `.md`/`.log`, so missing MIME types are accepted.
- "Replace" overwrites the stored file; there's no version history yet. Folders can be renamed and deleted (their contents move up a level) but not moved.
- The .zip archives are uncompressed ("stored") and limited to 4 GB.
- **Moving to a backend:** implement `OWT.fileStore` (`put`, `get`, `exists`, `remove`, thumbnails, `estimate`) against your API or bucket. Document records keep `storage: { provider, ref }`, so the UI and document records stay unchanged.

---

## 8. Extending to a backend

1. Implement a REST client with the same method names as `OWT.storage` (`getAll`, `getAllByIndex`, `get`, `put`, `remove`, …). Alternatively, replace the services in `data.js` with API calls (for example `GET /projects/:id/tasks`).
2. Move `validation.js` schemas to the server, or share them, and keep them on the client for instant form feedback.
3. Replace `secret-store.js` with calls to a real secret manager.
4. Add authentication. The `projectId` scoping already matches a tenant-style API (`/projects/:projectId/...`).
