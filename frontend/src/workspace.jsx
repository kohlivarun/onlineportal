import { Bell, BookOpen, Building2, CalendarDays, ChartNoAxesColumnIncreasing, CircleHelp, ClipboardCheck, ClipboardList, FileText, GraduationCap, LayoutDashboard, RotateCcw, Search, Settings, UserRound, Users } from 'lucide-react';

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
  const links = institution ? [['Institution dashboard', '/app/organizations', Building2]] : [
    ['Dashboard', '/app/admin', LayoutDashboard],
    ['Courses and batches', '/app/admin?tab=courses', BookOpen],
    ['Notifications', '/app/admin?tab=notifications', Bell],
    ['Lectures and attendance', '/app/admin?tab=lectures', ClipboardCheck],
    ['Lecture calendar', '/app/admin?tab=calendar', CalendarDays],
    ...(user.role === 'SUPER_ADMIN' ? [
      ['Users', '/app/admin?tab=users', Users],
      ['Organizations and quotas', '/app/admin?tab=organizations', Building2],
    ] : []),
  ];
  links.push(['Account', '/app/account', Settings]);
  const activeHref = path === '/app/admin' && nav ? path + '?tab=' + nav : path;
  const title = institution ? 'Institution administration' : user.role === 'SUPER_ADMIN' ? 'Super Admin' : 'Administration';

  return <div className="classroom-workspace">
    <aside className="workspace-sidebar">
      <ClassroomBrand />
      <nav aria-label="Staff navigation">
        {links.map(([label, href, Icon]) => <a key={href} href={href} aria-current={activeHref === href ? 'page' : undefined}>
          <Icon size={17} aria-hidden="true" />{label}
        </a>)}
      </nav>
    </aside>
    <div className="workspace-body">
      <header className="workspace-topbar">
        <span><GraduationCap size={20} aria-hidden="true" />{title}</span>
        <a href="/app/account"><UserRound size={18} aria-hidden="true" />{user.displayName}</a>
      </header>
      <main className="workspace-main" id="main">{children}</main>
    </div>
  </div>;
}
