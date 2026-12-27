import { adminGroups, adminHref } from './admin-navigation';
import './admin-workspace.css';
import { Bell, BookOpen, Building2, CalendarDays, ChartNoAxesColumnIncreasing, CircleHelp, ClipboardCheck, ClipboardList, FileText, GraduationCap, LayoutDashboard, RotateCcw, Search } from 'lucide-react';

const learnerLinks = [
  ['Overview', '/app/dashboard', LayoutDashboard],
  ['My courses', '/app/classroom', BookOpen],
  ['My schedule', '/app/calendar', CalendarDays],
  ['Attendance', '/app/attendance', ClipboardCheck],
  ['Batch progress', '/app/batch-progress', ChartNoAxesColumnIncreasing],
  ['My Tests', '/app/tests', ClipboardList],
  ['My Assignments', '/app/assignments', FileText],
  ['Revision notebook', '/app/revision', RotateCcw],
  ['Notifications', '/app/notifications', Bell],
  ['Help & support', 'mailto:support@codingblocks.com', CircleHelp],
];

export function ClassroomBrand() {
  return <a className="classroom-brand" href="/" aria-label="Coding Blocks Classroom home">
    <img src="/cb-brand/coding-blocks-icon.png" width="34" height="34" alt="" />
    <span>Coding Blocks <strong>Classroom</strong></span>
  </a>;
}

function StudentWorkspace({ user, path, children }) {
  const isLesson = path === '/app/classroom' && new URLSearchParams(location.search).has('lesson');
  if (isLesson) return <main className="student-lesson-page" id="main">{children}</main>;
  const initials = user.displayName.trim().split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase();
  const dashboard = path === '/app/dashboard';
  return <div className="student-workspace">
    <a href="#main" className="student-skip-link">Skip to content</a>
    <div className="student-workspace-grid">
      <aside className="student-sidebar">
        <a className="student-brand" href="/app/dashboard" aria-label="Coding Blocks Classroom dashboard">
          <img src="/cb-brand/coding-blocks-icon.png" width="36" height="36" alt="" />
          <span className="student-brand-label"><strong>Coding Blocks</strong><small>Classroom</small></span>
        </a>
        <nav className="student-navigation" aria-label="Student navigation">
          {learnerLinks.map(([label, href, Icon]) => <a href={href} key={href} aria-current={path === href ? 'page' : undefined} title={label}>
            <span className="student-nav-icon"><Icon size={18} aria-hidden="true" /></span><span className="student-nav-label">{label}</span>
          </a>)}
        </nav>
        <a href="/app/account" className="student-sidebar-account" aria-label="Student account">
          <span className="student-avatar" aria-hidden="true">{initials}</span>
          <span className="student-nav-label"><strong>{user.displayName}</strong><small>Student account</small></span>
        </a>
      </aside>
      <div className="student-body">
        <header className="student-topbar">
          <div className="student-topbar-inner">
            <strong>{dashboard ? 'Student dashboard' : path === '/app/batch-progress' ? 'Batch progress' : 'Classroom'}</strong>
            <div className="student-topbar-actions">
              {dashboard && <form className="student-course-search" action="/app/dashboard#dashboard-courses">
                <Search size={16} aria-hidden="true" />
                <input name="q" type="search" aria-label="Search your courses" placeholder="Search your courses…" maxLength={150}
                  defaultValue={new URLSearchParams(location.search).get('q') ?? ''} />
              </form>}
              <details className="student-menu">
                <summary aria-label="Account menu"><span className="student-avatar" aria-hidden="true">{initials}</span></summary>
                <div><a href="/app/account">Account</a><a href="/app/calendar">Calendar</a><a href="/app/attendance">My attendance</a></div>
              </details>
            </div>
          </div>
        </header>
        <main className="student-workspace-content" id="main">{children}</main>
      </div>
    </div>
  </div>;
}

export default function Workspace({ user, path, children }) {
  if (user.role === 'STUDENT') return <StudentWorkspace user={user} path={path}>{children}</StudentWorkspace>;
  const institution = user.role === 'ORG_ADMIN';
  const nav = new URLSearchParams(location.search).get('tab');
  const groups = institution ? [['Workspace', [['Institution dashboard', '/app/organizations', Building2]]]] :
    adminGroups.map(([group, entries]) => [group, entries
      .filter(([, , , master]) => !master || user.role === 'SUPER_ADMIN')
      .map(([label, tab, Icon]) => [label, adminHref(tab), Icon])]);
  const activeHref = path === '/app/admin' && nav && nav !== 'running-batch' ? path + '?tab=' + nav : path;
  const activeLabel = groups.flatMap(([, links]) => links).find(([, href]) => href === activeHref)?.[0] ?? 'Account';
  const title = institution ? 'Institution administration' : user.role === 'SUPER_ADMIN' ? 'Super Admin' : 'Administrator';
  const initials = user.displayName.trim().split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase();

  return <div className="classroom-workspace admin-shell">
    <a href="#main" className="student-skip-link">Skip to content</a>
    <aside className="workspace-sidebar">
      <ClassroomBrand />
      <nav aria-label="Staff navigation">
        {groups.map(([group, links]) => <section key={group} aria-label={group}>
          <h2>{group}</h2>
          {links.map(([label, href, Icon]) => <a key={href} href={href} aria-current={activeHref === href ? 'page' : undefined}>
            <Icon size={17} aria-hidden="true" />{label}
          </a>)}
        </section>)}
      </nav>
    </aside>
    <div className="workspace-body">
      <header className="workspace-topbar">
        <span><GraduationCap size={20} aria-hidden="true" /> Administration <span aria-hidden="true">/</span> <strong>{activeLabel}</strong></span>
        <a className="admin-account" href="/app/account"><span className="admin-avatar" aria-hidden="true">{initials}</span>
          <span>{user.displayName}<small>{title}</small></span>
        </a>
      </header>
      <main className="workspace-main" id="main">{children}</main>
    </div>
  </div>;
}
