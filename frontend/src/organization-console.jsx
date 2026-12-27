import ContentNameEditor from './content-name-editor';
import { useState } from 'react';
import { useResource } from './use-resource';
import { classroomApi, useAction } from './classroom-api';
import { DataTable, Empty, Header, State } from './ui';

import { AttendanceTrends } from './attendance-workbooks';
import { LectureConsole } from './lectures';

const settings = (path = '', options) => classroomApi('admin/organizations' + path, options);
const organization = (path = '', options) => classroomApi('organizations' + path, options);
const format = (value, timeZone) => new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium', timeStyle: 'short', timeZone,
}).format(new Date(value));
const actionOptions = body => ({ method: 'POST', body });

function ActionError({ error }) {
  return error ? <p className="error-text" role="alert">{error}</p> : null;
}

function MemberList({ selected, data, refresh }) {
  const action = useAction();
  const [notice, setNotice] = useState('');
  return <section className="panel subsection">
    <h3>Authorized people</h3>
    <form className="stack" onSubmit={event => {
      event.preventDefault();
      const form = event.currentTarget;
      const email = new FormData(form).get('email');
      action.run(async () => {
        await settings('/' + selected + '/members', actionOptions({ email }));
        form.reset();
        setNotice('Membership saved.');
        refresh();
      });
    }}>
      <label>Existing learner or institution administrator email<input name="email" type="email" required maxLength="254" /></label>
      <button className="button primary align-start" disabled={action.busy}>Add member</button>
    </form>
    <ActionError error={action.error} />
    {notice && <p role="status">{notice}</p>}
    <ul className="notes">{data.members.map(member => <li key={member.userId}>
      <p>{member.user.displayName} · {member.user.role === 'ORG_ADMIN' ? 'Institution administrator' : 'Learner'}{member.revokedAt && ' · Revoked'}</p>
      {!member.revokedAt && <button className="button secondary" disabled={action.busy} onClick={() => action.run(async () => {
        await settings('/' + selected + '/members/' + member.userId, { method: 'DELETE' });
        setNotice('Membership and institution access revoked.');
        refresh();
      })}>Revoke membership and institution access</button>}
    </li>)}</ul>
  </section>;
}

function QuotaSettings({ selected, data, batches, refresh }) {
  const action = useAction();
  const [batchId, setBatchId] = useState('');
  const [notice, setNotice] = useState('');
  const current = data.batches.find(grant => grant.batchId === batchId);
  return <section className="panel subsection">
    <h3>Batch quotas</h3>
    <State resource={batches}>{rows => rows.length ? <form className="stack" onSubmit={event => {
      event.preventDefault();
      const quota = Number(new FormData(event.currentTarget).get('quota'));
      action.run(async () => {
        await settings('/' + selected + '/batches/' + batchId + '/quota', { method: 'PUT', body: { quota } });
        setNotice('Batch quota saved.');
        refresh();
      });
    }}>
      <label>Batch<select value={batchId} onChange={event => setBatchId(event.target.value)} required>
        <option value="">Choose a batch</option>
        {rows.map(batch => <option key={batch.id} value={batch.id}>{batch.version.title} · {batch.name}</option>)}
      </select></label>
      <label>Allocated seats<input key={batchId + ':' + current?.quota} name="quota" type="number" min="0" max="100000" step="1"
        defaultValue={current?.quota} required /></label>
      <button className="button primary align-start" disabled={action.busy || !batchId}>Save quota</button>
    </form> : <Empty>Create a batch before allocating seats.</Empty>}</State>
    <ActionError error={action.error} />
    {notice && <p role="status">{notice}</p>}
    <ul className="notes">{data.batches.map(grant => <li key={grant.batchId}>
      {grant.batch.version.title} · {grant.batch.name} · {grant.quota} seats
    </li>)}</ul>
  </section>;
}

export function OrganizationSettings() {
  const list = useResource(signal => settings('', { signal }));
  const batches = useResource(signal => classroomApi('admin/curriculum/batches', { signal }));
  const [selected, setSelected] = useState('');
  const detail = useResource(signal => selected ? settings('/' + selected, { signal }) : Promise.resolve(null), [selected]);
  const action = useAction();
  return <>
    <Header title="Organizations and quotas" action={<a href="/app/admin">Administration</a>} />
    <details><summary>Create organization</summary>
      <form className="stack" onSubmit={event => {
        event.preventDefault();
        const form = event.currentTarget;
        const fields = Object.fromEntries(new FormData(form));
        if (!fields.contactEmail) delete fields.contactEmail;
        action.run(async () => {
          const created = await settings('', actionOptions(fields));
          form.reset();
          setSelected(created.id);
          list.reload();
        });
      }}>
        <label>Name<input name="name" maxLength="180" required /></label>
        <label>Slug<input name="slug" pattern="[a-z0-9]+(-[a-z0-9]+)*" maxLength="100" required /></label>
        <label>Contact email<input name="contactEmail" type="email" maxLength="254" /></label>
        <button className="button primary align-start" disabled={action.busy}>Create organization</button>
      </form>
    </details>
    <ActionError error={action.error} />
    <State resource={list}>{rows => rows.length ? <label>Organization<select value={selected} onChange={event => setSelected(event.target.value)}>
      <option value="">Choose an organization</option>
      {rows.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
    </select></label> : <Empty>No organizations yet.</Empty>}</State>
    <State resource={detail}>{data => data && <>
      <MemberList key={selected} selected={selected} data={data} refresh={detail.reload} />
      <QuotaSettings key={selected + ':quota'} selected={selected} data={data} batches={batches} refresh={detail.reload} />
    </>}</State>
  </>;
}

const loginLabels = { ACTIVE: 'Active', INACTIVE: 'Inactive', NEVER: 'Never signed in' };
const optionalDate = (value, timezone) => value ? format(value, timezone) : '—';

function LearnerProgress({ path }) {
  const result = useResource(signal => organization(path + '/progress', { signal }), [path]);
  return <State resource={result}>{data => <div className="subsection">
    {data.activity.loginStatus && <p>{loginLabels[data.activity.loginStatus]} · Last sign-in {optionalDate(data.activity.lastLogin, data.timezone)}</p>}
    <p>{data.activity.reviewedRequired}/{data.activity.totalRequired} required lessons reviewed · Dates in {data.timezone}</p>
    {data.modules.map(module => <section key={module.id} className="subsection">
      <h4>{module.title}</h4>
      <p>{module.state.toLowerCase().replaceAll('_', ' ')} · {module.doneCount}/{module.requiredCount} required</p>
      <DataTable columns={[
        ['Lesson', lesson => <><strong>{lesson.title}</strong><br />{lesson.type.toLowerCase().replaceAll('_', ' ')}</>],
        ['Release', lesson => optionalDate(lesson.releasesAt, data.timezone)],
        ['First opened', lesson => optionalDate(lesson.firstOpenedAt, data.timezone)],
        ['Last opened', lesson => optionalDate(lesson.lastOpenedAt, data.timezone)],
        ['Completion', lesson => lesson.completedAt ? 'Reviewed' : 'Pending'],
        ['Estimated video coverage', lesson => lesson.estimatedCoverage == null ? '—' : lesson.estimatedCoverage + '%'],
      ]} rows={module.lessons} />
    </section>)}
  </div>}</State>;
}

function BatchActivity({ resource, timezone }) {
  return <section className="panel subsection">
    <h3>Daily activity</h3>
    <p>Unique learners each day in {timezone}. Learning counts reviewed lesson completions.</p>
    <State resource={resource}>{({ days }) => {
      const maximum = Math.max(1, ...days.flatMap(row => [row.login, row.learning]));
      return <DataTable columns={[
        ['Date', row => row.date],
        ['Signed in', row => <span className="institution-activity-count"><meter min={0} max={maximum} value={row.login}
          aria-label={row.date + ' sign-ins'} /> {row.login}</span>],
        ['Reviewed learning', row => <span className="institution-activity-count"><meter min={0} max={maximum} value={row.learning}
          aria-label={row.date + ' learners with reviewed completions'} /> {row.learning}</span>],
      ]} rows={[...days].reverse().map(row => ({ ...row, id: row.date }))} />;
    }}</State>
  </section>;
}

async function downloadReport(path, filename) {
  const response = await fetch('/api/v1/organizations' + path, {
    method: 'POST', credentials: 'same-origin',
  });
  if (!response.ok) {
    const error = await response.json();
    throw new Error(error.message);
  }
  const url = URL.createObjectURL(await response.blob());
  const download = document.createElement('a');
  download.href = url;
  download.download = filename;
  download.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function ReleaseEditor({ data, path, refresh }) {
  const action = useAction();
  const [selected, setSelected] = useState('');
  const item = data.lessons.find(lesson => lesson.id === selected);
  return <section className="panel subsection">
    <h3>Institution lesson releases</h3>
    <p>Only future lesson releases can be delayed. Changes apply to this institution’s learners.</p>
    <ul className="notes">{data.lessons.map(lesson => <li key={lesson.id}>
      {lesson.title} · {format(lesson.releasesAt, data.batch.timezone)}
    </li>)}</ul>
    <form className="stack" onSubmit={event => {
      event.preventDefault();
      const form = event.currentTarget;
      const value = new FormData(form).get('release');
      action.run(async () => {
        await organization(path + '/lessons/' + selected + '/release', {
          method: 'PUT', body: { releasesAt: new Date(value + 'Z').toISOString() },
        });
        form.reset();
        refresh();
      });
    }}>
      <label>Scheduled lesson<select value={selected} onChange={event => setSelected(event.target.value)} required>
        <option value="">Choose a future lesson</option>
        {data.lessons.filter(lesson => lesson.editable).map(lesson => <option key={lesson.id} value={lesson.id}>{lesson.title}</option>)}
      </select></label>
      {item && <p>Earliest release {format(item.baseRelease, data.batch.timezone)} · Module deadline {format(item.deadline, data.batch.timezone)} ({data.batch.timezone})</p>}
      <label>New release (UTC)<input name="release" type="datetime-local" step="1" required /></label>
      <button className="button primary align-start" disabled={action.busy || !selected}>Save release</button>
    </form>
    <ActionError error={action.error} />
  </section>;
}

function PageControls({ result, label, onPage }) {
  const pages = Math.max(1, Math.ceil(result.total / result.pageSize));
  return <nav className="row" aria-label={label}>
    <button type="button" className="button secondary" disabled={result.page <= 1}
      onClick={() => onPage(result.page - 1)}>Previous</button>
    <span>Page {result.page} of {pages} · {result.total} learners</span>
    <button type="button" className="button secondary" disabled={result.page >= pages}
      onClick={() => onPage(result.page + 1)}>Next</button>
  </nav>;
}

function Roster({ path, refreshDashboard }) {
  const trend = useResource(signal => organization(path + '/activity', { signal }), [path]);
  const [filters, setFilters] = useState({ q: '', eligibleQ: '', status: 'all', page: 1, eligiblePage: 1 });
  const query = new URLSearchParams({ ...filters, pageSize: 25 }).toString();
  const resource = useResource(signal => organization(path + '?' + query, { signal }), [path, query]);
  const action = useAction();
  const [progress, setProgress] = useState('');
  const [attendanceVersion, setAttendanceVersion] = useState(0);
  function refresh() {
    resource.reload();
    trend.reload();
    refreshDashboard();
  }
  return <State resource={resource}>{data => <>
    <section className="panel subsection">
      <h3>{data.batch.name}</h3>
      <p>{data.active} enrolled · {data.revoked} revoked · {data.consumed}/{data.quota} seats used · {data.remaining} available</p>
      <button className="button secondary" disabled={action.busy} onClick={() => action.run(() => downloadReport(path + '/roster-export', 'institution-batch-roster.csv'))}>
        Download roster CSV
      </button>
      <div className="subsection">
        <h4>Grant access</h4>
        <form className="row" onSubmit={event => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          setFilters(current => ({ ...current, eligibleQ: form.get('eligibleQ'), eligiblePage: 1 }));
        }}>
          <label>Find an eligible learner <input type="search" name="eligibleQ" maxLength={120} defaultValue={filters.eligibleQ} /></label>
          <button className="button secondary">Search eligible learners</button>
        </form>
      </div>
      <form className="stack" onSubmit={event => {
        event.preventDefault();
        const form = event.currentTarget;
        const learnerId = new FormData(form).get('learnerId');
        action.run(async () => {
          await organization(path + '/enrollments', actionOptions({ learnerId }));
          form.reset();
          refresh();
        });
      }}>
        <label>Eligible learner<select name="learnerId" required>
          <option value="">Choose a learner</option>
          {data.eligible.map(learner => <option key={learner.id} value={learner.id}>{learner.displayName} {learner.email && '· ' + learner.email}</option>)}
        </select></label>
        <button className="button primary align-start" disabled={action.busy || !data.remaining || !data.eligible.length}>Grant batch access</button>
      </form>
      <PageControls result={data.eligiblePage} label="Eligible learner pages"
        onPage={eligiblePage => setFilters(current => ({ ...current, eligiblePage }))} />
      <ActionError error={action.error} />
      <h4>Batch roster</h4>
      <form className="row" onSubmit={event => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        setProgress('');
        setFilters(current => ({ ...current, q: form.get('q'), status: form.get('status'), page: 1 }));
      }}>
        <label>Find a roster learner <input type="search" name="q" maxLength={120} defaultValue={filters.q} /></label>
        <label>Enrollment status <select name="status" defaultValue={filters.status}>
          <option value="all">All enrollments</option><option value="enrolled">Enrolled</option><option value="revoked">Revoked</option>
        </select></label>
        <button className="button secondary">Search roster</button>
      </form>
      {!data.enrollments.length && <Empty>No enrollments match this search.</Empty>}
      <ul className="notes">{data.enrollments.map(enrollment => {
        const enrollmentPath = path + '/enrollments/' + enrollment.id;
        return <li key={enrollment.id}>
          <p>{enrollment.user.displayName}{enrollment.revokedAt && ' · Revoked'}</p>
          <div className="row">
            <button className="button secondary" onClick={() => setProgress(progress === enrollment.id ? '' : enrollment.id)}>View progress</button>
            <button className="button secondary" disabled={action.busy} onClick={() => action.run(() =>
              downloadReport(enrollmentPath + '/progress-export', 'institution-learner-progress.csv'))}>Download progress CSV</button>
            {!enrollment.revokedAt && <button className="button secondary" disabled={action.busy} onClick={() => action.run(async () => {
              await organization(enrollmentPath + '/revoke', actionOptions());
              refresh();
            })}>Revoke access</button>}
          </div>
          {progress === enrollment.id && <LearnerProgress path={enrollmentPath} />}
        </li>;
      })}</ul>
      <PageControls result={data.enrolledPage} label="Roster pages"
        onPage={page => { setProgress(''); setFilters(current => ({ ...current, page })); }} />
    </section>
    <section className="panel subsection"><LectureConsole path={'organizations' + path + '/lectures'}
      onAttendanceChange={() => setAttendanceVersion(value => value + 1)} /></section>
    <AttendanceTrends timezone={data.batch.timezone} version={attendanceVersion} path={'organizations' + path + '/lecture-attendance-trend'} />
    <BatchActivity resource={trend} timezone={data.batch.timezone} />
    <ReleaseEditor data={data} path={path} refresh={resource.reload} />
  </>}</State>;
}

function OrganizationContentNames({ path }) {
  const endpoint = 'organizations' + path + '/content-names';
  const resource = useResource(signal => classroomApi(endpoint, { signal }), [endpoint]);
  return <section className="panel subsection admin-panel-spacing">
    <h2>Section and lesson names</h2>
    <p>Name changes apply to this institution’s learners in the selected batch.</p>
    <State resource={resource}>{sections => sections.length ? sections.map(section =>
      <div className="admin-content-entry admin-panel-spacing" key={section.id}>
        <ContentNameEditor title={section.title} kind="section" id={section.id} endpoint={endpoint} />
        {section.lessons.map(lesson => <ContentNameEditor key={lesson.id} title={lesson.title}
          kind="lesson" id={lesson.id} endpoint={endpoint} />)}
      </div>) : <Empty>No sections in this batch.</Empty>}</State>
  </section>;
}

export function OrganizationConsole() {
  const list = useResource(signal => organization('', { signal }));
  const [selected, setSelected] = useState('');
  const [batchId, setBatchId] = useState('');
  const dashboard = useResource(signal => selected ? organization('/' + selected, { signal }) : Promise.resolve(null), [selected]);
  return <>
    <Header title="Institution dashboard" action={<a href="/app/account">Account</a>} />
    <State resource={list}>{rows => rows.length ? <label>Institution<select value={selected} onChange={event => {
      setSelected(event.target.value);
      setBatchId('');
    }}>
      <option value="">Choose an institution</option>
      {rows.map(row => <option value={row.id} key={row.id}>{row.name}</option>)}
    </select></label> : <Empty>No institutions have been assigned to this account.</Empty>}</State>
    <State resource={dashboard}>{data => data?.id === selected && (data.batches.length ? <section className="subsection">
      <h2>Batch overview</h2>
      <p>Active learners signed in within the last {data.loginWindowDays} days. Today's activity follows each batch timezone.</p>
      {data.truncated && <p>Showing the 100 most recently started or scheduled batches.</p>}
      <DataTable columns={[
        ['Batch', ({ batch, status }) => <><strong>{batch.name}</strong><br />{batch.version.title} · {status.toLowerCase()}
          <br />{format(batch.startsAt, batch.timezone)} – {format(batch.endsAt, batch.timezone)} ({batch.timezone})</>],
        ['Enrolled', row => row.metrics.enrolled],
        ['Active', row => row.metrics.active],
        ['Inactive', row => row.metrics.inactive],
        ['Never signed in', row => row.metrics.never],
        ['Signed in today', row => row.metrics.dailyLogin],
        ['Reviewed learning today', row => row.metrics.dailyLearning],
        ['Required lessons completed', row => row.metrics.completionPercent == null ? '—' : row.metrics.completionPercent + '%'],
        ['Seats used', row => row.consumed + '/' + row.quota],
      ]} rows={data.batches.map(row => ({ ...row, id: row.batch.id }))} />
      <label>Authorized batch<select value={batchId} onChange={event => setBatchId(event.target.value)}>
        <option value="">Choose a batch</option>
        {data.batches.map(({ batch, remaining }) => <option value={batch.id} key={batch.id}>{batch.version.title} · {batch.name} · {remaining} seats left</option>)}
      </select></label>
    </section> : <Empty>No batches have been assigned to this institution.</Empty>)}</State>
    {selected && batchId && <>
      <OrganizationContentNames key={selected + batchId} path={'/' + selected + '/batches/' + batchId} />
      <Roster key={selected + batchId} path={'/' + selected + '/batches/' + batchId} refreshDashboard={dashboard.reload} />
    </>}
  </>;
}
