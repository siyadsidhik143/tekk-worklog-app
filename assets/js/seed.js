/**
 * seed.js — sample data loaded on first run (or on demand from Data & Backup).
 * Dates are generated relative to "today" so the dashboards look current.
 * All credentials are DUMMY values and are kept in session memory only.
 */
OWT.seed = (() => {
  const U = OWT.utils;
  const S = OWT.storage;

  const day = (n) => U.addDays(U.todayStr(), -n);
  /** Last N weekdays before today (most recent first). */
  function weekdaysBack(count) {
    const out = [];
    let n = 1;
    while (out.length < count) { const d = day(n); if (!U.isWeekend(d)) out.push(d); n++; }
    return out;
  }
  const iso = (dateStr, time = '10:00') => new Date(`${dateStr}T${time}:00`).toISOString();

  const PROJECTS = [
    {
      key: 'tekk', name: 'Tekk Console', icon: 'terminal', prefix: 'WAT-I', status: 'Active', start: 320,
      description: 'Internal admin console for managing company onboarding, documents and branding.',
      techStack: ['React', 'Next.js', 'Node.js', 'PostgreSQL'], repo: 'https://github.com/example/tekk-console',
      modules: ['Company Settings', 'Documents', 'User Management', 'Dashboard'],
      tasks: [
        ['2859', 'Company logo upload fails on document finalization', 'Bug', 'High', 'Released', 'Company Settings'],
        ['2861', 'Add bulk user invite via CSV', 'Feature', 'Medium', 'In Progress', 'User Management'],
        ['2864', 'Document preview slow for large PDFs', 'Bug', 'Critical', 'Awaiting QA Build', 'Documents'],
        ['2866', 'Refactor settings API client', 'Refactoring', 'Low', 'InReview', 'Company Settings'],
        ['2870', 'Dashboard KPI widgets', 'Feature', 'Medium', 'Todo', 'Dashboard'],
        ['2872', 'Date filter resets after pagination', 'Bug', 'Medium', 'QA Testing', 'Documents'],
      ],
    },
    {
      key: 'wealth', name: 'Wealth Assyst', icon: 'wallet', prefix: 'WA-', status: 'Active', start: 210,
      description: 'Wealth management platform for advisors with portfolio tracking and client reporting.',
      techStack: ['React', 'TypeScript', 'Node.js', 'MongoDB'], repo: 'https://github.com/example/wealth-assyst',
      modules: ['Portfolio', 'Reports', 'Client Onboarding'],
      tasks: [
        ['1402', 'Portfolio allocation chart', 'Feature', 'High', 'Ready for Release', 'Portfolio'],
        ['1405', 'Fix rounding in quarterly report totals', 'Bug', 'High', 'Done', 'Reports'],
        ['1409', 'KYC document upload step', 'Feature', 'Medium', 'Ready', 'Client Onboarding'],
        ['1411', 'Investigate slow report generation', 'Research', 'Medium', 'Blocked', 'Reports'],
      ],
    },
    {
      key: 'portal', name: 'Client Portal', icon: 'users', prefix: 'CP-', status: 'Active', start: 150,
      description: 'Customer-facing portal for invoices, support tickets and account settings.',
      techStack: ['Next.js', 'Tailwind CSS', 'Node.js', 'PostgreSQL'], repo: 'https://gitlab.com/example/client-portal',
      modules: ['Invoices', 'Support', 'Account'],
      tasks: [
        ['311', 'Invoice PDF download', 'Feature', 'Medium', 'Released', 'Invoices'],
        ['315', 'Password reset email not sent', 'Bug', 'Critical', 'Released', 'Account'],
        ['318', 'Support ticket attachments', 'Enhancement', 'Low', 'In Progress', 'Support'],
      ],
    },
    {
      key: 'cas', name: 'Cloud Assyst Services', icon: 'cloud', prefix: 'CAS-', status: 'On Hold', start: 400,
      description: 'Shared backend micro-services: auth, notifications and file storage.',
      techStack: ['Node.js', 'AWS Lambda', 'PostgreSQL', 'Redis'], repo: 'https://github.com/example/cloud-assyst-services',
      modules: ['Auth', 'Notifications', 'Storage'],
      tasks: [
        ['88', 'Rotate JWT signing keys', 'Technical Debt', 'High', 'Todo', 'Auth'],
        ['91', 'Email template service', 'Feature', 'Medium', 'Done', 'Notifications'],
      ],
    },
    {
      key: 'electron', name: 'Cloud Electron App', icon: 'monitor', prefix: 'CEA-', status: 'Completed', start: 540,
      description: 'Desktop companion app with offline sync and auto-update.',
      techStack: ['Electron', 'React', 'SQLite'], repo: 'https://github.com/example/cloud-electron-app',
      modules: ['Sync', 'Updater'],
      tasks: [
        ['21', 'Auto-update channel selection', 'Feature', 'Medium', 'Released', 'Updater'],
        ['24', 'Offline sync conflict resolution', 'Bug', 'High', 'Done', 'Sync'],
      ],
    },
  ];

  const CATEGORY_FOR_TYPE = { Bug: 'Bug Fix', Feature: 'New Feature', Enhancement: 'Enhancement', 'Technical Debt': 'Backend Development', Refactoring: 'Frontend Development', Research: 'Research' };
  const ENV_FLOW = { 'Awaiting QA Build': ['Dev'], 'QA Testing': ['Dev', 'QA'], 'Ready for Release': ['Dev', 'QA', 'UAT'], Released: ['Dev', 'QA', 'UAT', 'Production'], Done: ['Dev', 'QA', 'Production'] };

  function build() {
    const out = { projects: [], tasks: [], taskHistory: [], workLogs: [], releases: [], notes: [], credentials: [], activity: [], attendance: [] };
    const secrets = [];
    const workDays = weekdaysBack(22);
    const act = (projectId, type, action, title, refId, at) => out.activity.push({ id: U.uid('act'), projectId, type, action, title, refId, at });

    PROJECTS.forEach((p, pi) => {
      const pid = U.uid('prj');
      const created = iso(day(p.start));
      let last = created;
      out.projects.push({
        id: pid, name: p.name, description: p.description, logo: null, icon: p.icon, techStack: p.techStack,
        status: p.status, startDate: day(p.start), repoUrl: p.repo, notes: '', archivedFromStatus: null,
        createdAt: created, updatedAt: created, lastActivityAt: created,
      });
      act(pid, 'project', 'created', `Project "${p.name}" created`, pid, created);

      p.tasks.forEach(([num, title, type, priority, status, module], ti) => {
        const ticketId = p.prefix + num;
        const tid = U.uid('tsk');
        const assigned = day(18 - ti * 2 + pi * 3);
        const done = ['Released', 'Done'].includes(status);
        const tCreated = iso(assigned, '09:30');
        out.tasks.push({
          id: tid, projectId: pid, ticketId, title, module, type, description: `${title}.`, priority, status,
          assignedDate: assigned, dueDate: U.addDays(assigned, 10), completionDate: done ? U.addDays(assigned, 6) : '',
          branch: `${type === 'Bug' ? 'fix' : 'feature'}/${ticketId.toLowerCase()}`, commitSha: done || status.startsWith('QA') || status.startsWith('Ready') ? Math.random().toString(16).slice(2, 9) : '',
          prUrl: status === 'Todo' ? '' : `${p.repo}/pull/${100 + ti}`, devNotes: '', notes: '', createdAt: tCreated, updatedAt: tCreated,
        });
        out.taskHistory.push({ id: U.uid('th'), projectId: pid, taskId: tid, action: 'created', from: null, to: 'Todo', note: 'Ticket created', at: tCreated });
        act(pid, 'task', 'created', `Ticket added: ${ticketId} – ${title}`, tid, tCreated);
        if (status !== 'Todo') {
          const at = iso(U.addDays(assigned, 3), '15:00');
          out.taskHistory.push({ id: U.uid('th'), projectId: pid, taskId: tid, action: 'status', from: 'Todo', to: status, note: '', at });
          act(pid, 'task', 'status', `${ticketId}: Todo → ${status}`, tid, at);
          if (at > last) last = at;
        }

        // Work logs: two entries per task on recent working days.
        [0, 1].forEach((k) => {
          if (status === 'Todo' && k === 1) return;
          const date = workDays[(pi * 3 + ti * 2 + k) % workDays.length];
          const start = k === 0 ? '09:30' : '14:00';
          const end = k === 0 ? (ti % 2 ? '11:00' : '12:30') : (ti % 2 ? '17:30' : '16:00');
          const wid = U.uid('wl');
          const isExample = ticketId === 'WAT-I2859' && k === 0;
          out.workLogs.push({
            id: wid, projectId: pid, date, module, ticketId, taskId: tid,
            title: isExample ? 'Fixed the company logo upload issue' : (k === 0 ? `Implementation: ${title}` : `Follow-up & testing: ${title}`),
            category: k === 0 ? CATEGORY_FOR_TYPE[type] : (ti % 3 === 0 ? 'Code Review' : 'QA Support'),
            description: isExample ? 'Fixed the company logo upload issue.' : `Worked on ${title.toLowerCase()}.`,
            implementation: isExample ? 'Updated the document finalization flow and corrected the frontend API integration.' : '',
            startTime: isExample ? '10:00' : start, endTime: isExample ? '12:00' : end,
            timeSpentMinutes: U.diffMinutes(isExample ? '10:00' : start, isExample ? '12:00' : end),
            status: done || k === 1 ? 'Done' : (status === 'Blocked' ? 'Blocked' : 'In Progress'),
            environment: 'Dev', branch: `${type === 'Bug' ? 'fix' : 'feature'}/${ticketId.toLowerCase()}`, prUrl: '', notes: '',
            createdAt: iso(date, end), updatedAt: iso(date, end),
          });
          act(pid, 'worklog', 'created', `Work log added: ${ticketId} – ${k === 0 ? 'Implementation' : 'Follow-up'}`, wid, iso(date, end));
          if (iso(date, end) > last) last = iso(date, end);
        });

        // Releases along the environment pipeline.
        (ENV_FLOW[status] || []).forEach((env, ei) => {
          const rDate = U.addDays(assigned, 2 + ei * 2);
          const rid = U.uid('rel');
          const failed = status === 'QA Testing' && env === 'QA' && pi === 1;
          out.releases.push({
            id: rid, projectId: pid, name: title, module, ticketId, taskId: tid, version: `1.${pi + 2}.${ti}`,
            environment: env, releaseDate: rDate > U.todayStr() ? U.todayStr() : rDate,
            branch: env === 'Production' ? 'main' : (env === 'Dev' ? 'develop' : `release/1.${pi + 2}`),
            commitSha: Math.random().toString(16).slice(2, 9), prUrl: `${p.repo}/pull/${100 + ti}`,
            status: failed ? 'Failed' : 'Deployed', verificationNotes: failed ? 'Regression found on upload step.' : 'Smoke test passed.',
            releaseNotes: `${ticketId}: ${title}`, createdAt: iso(rDate, '18:00'), updatedAt: iso(rDate, '18:00'),
          });
          act(pid, 'release', 'created', `Release added: ${title} → ${env}`, rid, iso(rDate, '18:00'));
        });
      });

      // Notes
      const n1 = U.uid('note'); const n2 = U.uid('note'); const n3 = U.uid('note');
      const t0 = p.prefix + p.tasks[0][0];
      out.notes.push(
        {
          id: n1, projectId: pid, title: `Sprint demo – ${p.modules[0]}`, category: 'Demo Preparation', priority: 'High',
          content: `## Demo agenda\n- Quick recap of the sprint goal\n- Walk through **${p.tasks[0][1]}**\n- Q&A`, ticketId: t0, tags: ['demo', 'sprint'],
          pinned: true, favourite: false,
          demo: { featureName: p.tasks[0][1], sequence: '1. Login\n2. Open the module\n3. Show the fix end-to-end', keyFunctionality: 'Happy path + error handling', talkingPoints: 'Root cause and how it was resolved', limitations: 'Large files still take a few seconds', questions: 'Do we need audit logging?' },
          review: { feedback: '', issues: '', changesRequested: '', actionItems: '', followUps: '', relatedTickets: '' },
          createdAt: iso(day(3)), updatedAt: iso(day(1)),
        },
        {
          id: n2, projectId: pid, title: 'Code review feedback', category: 'Code Review Points', priority: 'Medium',
          content: 'Feedback from the latest PR review.', ticketId: p.prefix + (p.tasks[1] || p.tasks[0])[0], tags: ['review'],
          pinned: false, favourite: true,
          demo: { featureName: '', sequence: '', keyFunctionality: '', talkingPoints: '', limitations: '', questions: '' },
          review: { feedback: 'Good separation of concerns.', issues: 'Missing null checks in the API mapper.', changesRequested: 'Add unit tests for edge cases.', actionItems: '- [ ] Add tests\n- [x] Rename helpers', followUps: 'Re-request review after fixes.', relatedTickets: t0 },
          createdAt: iso(day(5)), updatedAt: iso(day(2)),
        },
        {
          id: n3, projectId: pid, title: 'Useful references', category: 'Important References', priority: 'Low',
          content: `- Repository: ${p.repo}\n- Staging URL: https://qa.example.com/${p.key}\n- Release checklist lives in the wiki`, ticketId: '', tags: ['links'],
          pinned: false, favourite: false,
          demo: { featureName: '', sequence: '', keyFunctionality: '', talkingPoints: '', limitations: '', questions: '' },
          review: { feedback: '', issues: '', changesRequested: '', actionItems: '', followUps: '', relatedTickets: '' },
          createdAt: iso(day(9)), updatedAt: iso(day(9)),
        },
      );
      [n1, n2, n3].forEach((id, i) => act(pid, 'note', 'created', `Note added: ${out.notes[out.notes.length - 3 + i].title}`, id, out.notes[out.notes.length - 3 + i].createdAt));

      // Dummy credentials (secret kept in session memory only)
      ['Dev', 'QA', 'Production'].forEach((env, ei) => {
        const cid = U.uid('cred');
        out.credentials.push({
          id: cid, projectId: pid, name: `${env} database`, service: 'PostgreSQL', environment: env, username: `${p.key}_${env.toLowerCase()}_user`,
          hostname: `${env.toLowerCase()}-db.example.internal`, port: 5432, url: '', description: 'DUMMY sample credential', notes: '', hasSecret: true,
          createdAt: created, updatedAt: created,
        });
        secrets.push([cid, `dummy-${env.toLowerCase()}-password-${ei + 1}`]);
      });
      const aid = U.uid('cred');
      out.credentials.push({
        id: aid, projectId: pid, name: 'Admin console login', service: 'Web App', environment: 'QA', username: 'qa.admin@example.com',
        hostname: '', port: null, url: `https://qa.example.com/${p.key}`, description: 'DUMMY sample credential', notes: '', hasSecret: true,
        createdAt: created, updatedAt: created,
      });
      secrets.push([aid, 'dummy-admin-password']);

      out.projects[out.projects.length - 1].lastActivityAt = last;
    });

    // Global attendance for recent weekdays
    workDays.forEach((date, i) => {
      let rec = { id: U.uid('att'), date, checkIn: '09:15', checkOut: '18:00', breaks: [{ start: '13:00', end: '13:45' }], status: 'Present', notes: '' };
      if (i === 6) rec = { ...rec, checkIn: '', checkOut: '', breaks: [], status: 'Leave', notes: 'Personal leave' };
      if (i === 13) rec = { ...rec, checkIn: '', checkOut: '', breaks: [], status: 'Holiday', notes: 'Public holiday' };
      if (i === 3) rec = { ...rec, checkIn: '09:30', checkOut: '13:30', breaks: [], status: 'Half Day' };
      if (i % 5 === 2 && rec.status === 'Present') rec.checkOut = '19:15';
      const m = OWT.data.attendance.metrics(rec);
      rec.totalBreakMinutes = m.breakMin; rec.totalWorkMinutes = m.workMin;
      rec.createdAt = iso(date, '09:15'); rec.updatedAt = iso(date, '18:00');
      out.attendance.push(rec);
    });

    return { out, secrets };
  }

  async function load() {
    const { out, secrets } = build();
    for (const [store, rows] of Object.entries(out)) await S.bulkPut(store, rows);
    secrets.forEach(([id, value]) => OWT.secrets.setSessionSecret(id, value));
    await S.put('meta', { id: 'seeded', at: U.nowIso() });
    return out.projects.length;
  }

  /** Seeds only on the very first run (not after the user deletes everything). */
  async function ensureInitialData() {
    const flag = await S.get('meta', 'seeded');
    if (flag) return false;
    const existing = await S.count('projects');
    if (existing) { await S.put('meta', { id: 'seeded', at: U.nowIso() }); return false; }
    await load();
    return true;
  }

  return { load, ensureInitialData };
})();
