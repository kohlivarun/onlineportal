import { Bell, BookOpen, Building2, CalendarDays, ClipboardCheck, GraduationCap, LayoutDashboard, Settings, UserRound, Users } from 'lucide-react';

const learnerLinks = [
  ['Dashboard', '/app/dashboard', LayoutDashboard],
  ['My courses', '/app/classroom', BookOpen],
  ['Calendar', '/app/calendar', CalendarDays],
  ['My attendance', '/app/attendance', ClipboardCheck],
  ['Notifications', '/app/notifications', Bell],
];

export function ClassroomBrand() {
  return <a className="classroom-brand" href="/" aria-label="Coding Blocks Classroom home">
    <img src="/cb-brand/coding-blocks-icon.png" width="34" height="34" alt="" />
    <span>Coding Blocks <strong>Classroom</strong></span>
  </a>;
}

function StudentWorkspace({ user, path, children }) {
  const primary = [learnerLinks[0], learnerLinks[1], learnerLinks.at(-1)];
  const isLesson = path === '/app/classroom' && new URLSearchParams(location.search).has('lesson');
  if (isLesson) return <main className="student-lesson-page" id="main">{children}</main>;
  return <div className="student-workspace">
    <a href="#main" className="student-skip-link">Skip to content</a>
    <header className="student-topbar">
      <div className="student-topbar-inner">
        <a className="student-brand" href="/app/dashboard" aria-label="Coding Blocks Classroom dashboard">
          <img src="/cb-brand/coding-blocks-icon.png" width="36" height="36" alt="" />
          <span><strong>Coding Blocks</strong><small>Classroom · learning portal</small></span>
        </a>
        <details className="student-menu">
          <summary><UserRound size={17} aria-hidden="true" />{user.displayName}</summary>
          <div><a href="/app/account">Account</a><a href="/app/calendar">Calendar</a><a href="/app/attendance">My attendance</a></div>
        </details>
      </div>
    </header>
    <div className="student-workspace-grid">
      <nav className="student-navigation" aria-label="Student navigation">
        {primary.map(([label, href, Icon]) => <a href={href} key={href} aria-current={path === href ? 'page' : undefined}>
          <span><Icon size={16} aria-hidden="true" /></span>{label}
        </a>)}
      </nav>
      <main className="student-workspace-content" id="main">{children}</main>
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
