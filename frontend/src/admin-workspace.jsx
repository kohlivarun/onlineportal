import { ArrowRight, Bell, BookOpen, CalendarDays, ChartNoAxesColumnIncreasing, GraduationCap, Layers3, Users } from 'lucide-react';
import { adminHref } from './admin-navigation';
import { useState } from 'react';
import { classroomApi, useAction } from './classroom-api';
import { useResource } from './use-resource';
import { DataTable, Header, State } from './ui';
import { BatchEvents } from './engagement';
import { lectureCategories } from './lectures';

const roles = { STUDENT: 'Student', ADMIN: 'Admin', SUPER_ADMIN: 'Super Admin', ORG_ADMIN: 'Organization admin' };
const dateTime = (time, timeZone) => new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium', timeStyle: 'short', timeZone,
}).format(new Date(time));

export function AdminDashboard() {
  const resource = useResource(signal => classroomApi('admin/overview', { signal }));
  return <><Header title="Admin overview" subtitle="Monitor learner activity, manage curriculum, and coordinate upcoming classes." />
    <section className="admin-grid" aria-label="Quick actions">
      {[[BookOpen, 'Manage courses', 'courses'], [CalendarDays, 'Schedule a lecture', 'lectures'],
        [Bell, 'Send a notification', 'notifications'], [ChartNoAxesColumnIncreasing, 'Review batch progress', 'batch-progress']]
        .map(([Icon, label, tab]) => <a key={tab} className="panel admin-quick-link" href={adminHref(tab)}>
          <Icon size={19} aria-hidden="true" />{label}<ArrowRight size={16} aria-hidden="true" /></a>)}
    </section>
    <State resource={resource}>{data => <>
      <dl className="admin-metrics">{[
        ['Learners', data.students, Users], ['Courses', data.courses, BookOpen], ['Active batches', data.activeBatches, Layers3],
        ['Active enrollments', data.activeEnrollments, GraduationCap], ['Learner sign-ins · 14 days', data.engagement, ChartNoAxesColumnIncreasing],
      ].map(([label, value, Icon]) => <div className="panel" key={label}><dt><span className="admin-metric-icon"><Icon size={18} aria-hidden="true" /></span>{label}</dt><dd>{value.toLocaleString()}</dd></div>)}</dl>
      <section className="panel subsection"><h2>Daily learner sign-ins</h2>
        <ol className="admin-activity">{data.activity.map(row => <li key={row.day}>
          <time dateTime={row.day}>{row.day.slice(5)}</time>
          <meter aria-label={row.day + ' learner sign-ins'} value={row.learners} min={0}
            max={Math.max(1, ...data.activity.map(item => item.learners))} />
          <span>{row.learners}</span>
        </li>)}</ol>
      </section>
      <section className="panel subsection"><h2>Upcoming lectures</h2>
        <DataTable rows={data.upcoming} columns={[
          ['Lecture', row => <a href={'/app/admin?tab=lectures&lecture=' + row.id}>{row.title}</a>],
          ['Starts', row => dateTime(row.startsAt, row.timezone)], ['Delivery', row => row.type === 'ONLINE' ? 'Online' : 'Classroom'],
        ]} empty="No upcoming lectures." />
      </section>
    </>}</State>
  </>;
}

function BatchSelect({ rows, value, onChange, all = false }) {
  return <label>Batch<select aria-label="Batch" value={value} onChange={event => onChange(event.target.value)}>
    <option value="">{all ? 'All batches' : 'Choose a batch'}</option>
    {rows.map(batch => <option value={batch.id} key={batch.id}>{batch.version.title} · {batch.name}</option>)}
  </select></label>;
}

export function AdminNotifications() {
  const batches = useResource(signal => classroomApi('admin/curriculum/batches', { signal }));
  const [selected, setBatch] = useState('');
  const batch = selected || batches.data?.[0]?.id || '';
  return <><Header title="Notifications" subtitle="Publish announcements to a batch, an organization, or an individual learner." />
    <State resource={batches}>{rows => rows.length ? <BatchSelect rows={rows} value={batch} onChange={setBatch} /> : <p>No batches are available.</p>}</State>
    {batch && <BatchEvents id={batch} key={batch} defaultKind="ANNOUNCEMENT" />}
  </>;
}

function monthRange(month, offset = 0) {
  const [year, number] = month.split('-').map(Number);
  return new Date(Date.UTC(year, number - 1 + offset, 1));
}

export function AdminLectureCalendar() {
  const [month, setMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [batch, setBatch] = useState('');
  const batches = useResource(signal => classroomApi('admin/lectures/batches', { signal }));
  const resource = useResource(signal => classroomApi('admin/lectures/calendar?' + new URLSearchParams({
    from: monthRange(month).toISOString(), to: monthRange(month, 1).toISOString(), ...(batch && { batch }),
  }), { signal }), [month, batch]);
  const changeMonth = offset => setMonth(monthRange(month, offset).toISOString().slice(0, 7));
  return <><Header title="Lecture calendar" subtitle="Review scheduled sessions across batches by month." />
    <div className="row">
      <button className="button secondary" onClick={() => changeMonth(-1)}>Previous month</button>
      <label>Month<input type="month" value={month} onChange={event => { if (event.target.value) setMonth(event.target.value); }} /></label>
      <button className="button secondary" onClick={() => changeMonth(1)}>Next month</button>
      <State resource={batches}>{rows => <BatchSelect rows={rows} value={batch} onChange={setBatch} all />}</State>
    </div>
    <section className="panel subsection"><h2>Scheduled lectures</h2>
      <State resource={resource}>{data => <>
        <DataTable rows={data.lectures} columns={[
          ['Lecture', row => <a href={'/app/admin?tab=lectures&lecture=' + row.id}>{row.title}</a>],
          ['Starts', row => dateTime(row.startsAt, row.timezone)], ['Ends', row => dateTime(row.endsAt, row.timezone)],
          ['Teacher', 'instructor'], ['Subject', 'subject'], ['Topic', 'topic'], ['Session type', row => lectureCategories[row.category]],
          ['Batches', row => row.batches.map(({ batch: item }) => `${item.version.title} · ${item.name}`).join(', ')],
          ['Status', row => row.status.toLowerCase()],
        ]} empty="No lectures for this month and batch selection." />
        {data.truncated && <p>Showing 500 lectures. Select a batch to narrow the list.</p>}
      </>}</State>
    </section>
  </>;
}

export function AdminUsers() {
  const [query, setQuery] = useState('');
  const resource = useResource(signal => classroomApi('admin/users?' + new URLSearchParams({ q: query }), { signal }), [query]);
  const action = useAction();
  const [created, setCreated] = useState(null);
  return <><Header title="Users" subtitle="Find Classroom accounts, create student profiles, and manage staff access." />
    <details className="panel subsection admin-content-entry"><summary>Create student</summary>
      <p>Use a student’s existing OneAuth ID. They activate their Classroom profile at their first Coding Blocks sign-in.</p>
      <form className="stack" onSubmit={event => {
        event.preventDefault();
        const form = event.currentTarget;
        const body = Object.fromEntries(new FormData(form));
        setCreated(null);
        void action.run(async () => {
          const student = await classroomApi('admin/users', { method: 'POST', body });
          setCreated(student);
          setQuery(body.oneauthSubject);
          resource.reload();
          form.reset();
        });
      }}>
        <label>Full name<input name="displayName" required maxLength={100} /></label>
        <label>OneAuth ID<input name="oneauthSubject" required inputMode="numeric" pattern="[1-9][0-9]{0,18}" /></label>
        <button className="button primary align-start" disabled={action.busy}>Create student</button>
        {action.error && <p role="alert">{action.error}</p>}
        {created && <p role="status">Created {created.displayName}. Use OneAuth ID {created.identities[0].subject} to enroll them in a batch.</p>}
      </form>
    </details>
    <section className="panel subsection"><h2>User directory</h2>
      <label>Search name or OneAuth ID<input type="search" value={query} maxLength={100} onChange={event => setQuery(event.target.value)} /></label>
      <State resource={resource}>{rows => <DataTable rows={rows} columns={[
        ['Name', 'displayName'], ['Role', row => roles[row.role]], ['OneAuth ID', row => row.identities[0]?.subject],
        ['Status', row => row.suspendedAt ? 'Suspended' : row.verifiedAt ? 'Active' : 'Awaiting first sign-in'],
        ['Staff access', row => row.role !== 'SUPER_ADMIN' && row.verifiedAt && !row.suspendedAt && row.identities.length > 0
          ? <StaffRoleForm key={row.role} user={row} onSave={resource.reload} /> : '—'],
      ]} empty="No matching users." />}</State>
    </section>
  </>;
}

function StaffRoleForm({ user, onSave }) {
  const [role, setRole] = useState(user.role === 'STUDENT' ? 'ADMIN' : user.role);
  const action = useAction();
  return <details><summary>Manage staff access</summary>
    <form className="stack" onSubmit={event => {
      event.preventDefault();
      const form = event.currentTarget;
      const fields = new FormData(form);
      if (!window.confirm(`Set ${user.displayName}'s role to ${roles[role]}? They will need to sign in again.`)) return;
      void action.run(async () => {
        await classroomApi('admin/users/' + user.id + '/role', { method: 'PUT', body: {
          role, ...(role !== 'STUDENT' && { authenticatorSecret: fields.get('authenticatorSecret').trim().toUpperCase() }),
        } });
        form.reset();
        onSave();
      });
    }}>
      <label>Classroom role<select value={role} onChange={event => setRole(event.target.value)}>
        <option value="ADMIN">Admin</option><option value="ORG_ADMIN">Organization admin</option>
        {user.role !== 'STUDENT' && <option value="STUDENT">Student · remove staff access</option>}
      </select></label>
      {role !== 'STUDENT' && <label>New authenticator setup key<input name="authenticatorSecret" type="password" autoComplete="off" required minLength={32} maxLength={128} /></label>}
      <button className="button secondary" disabled={action.busy}>Save role</button>
      {action.error && <p role="alert">{action.error}</p>}
    </form>
  </details>;
}
