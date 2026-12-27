import { useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { classroomApi } from './classroom-api';
import { useResource } from './use-resource';
import { DataTable, Header, State } from './ui';
import { LearnerProgress } from './curriculum-admin';

const endpoint = 'admin/running-batches';
const batchPage = id => '/app/admin?' + new URLSearchParams({ tab: 'running-batch', batch: id });
const date = (value, timeZone) => value ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone }).format(new Date(value)) : '—';

export function RunningBatches() {
  const resource = useResource(signal => classroomApi(endpoint, { signal }));
  return <section className="panel subsection admin-panel-spacing">
    <h2>Course and batches running currently</h2>
    <State resource={resource}>{data => <>
      <p>Active students are assigned students who signed in within the last {data.activityDays} days.</p>
      <div className="admin-running-table" role="region" aria-label="Running batches" tabIndex={0}>
        <DataTable rows={data.batches.map((row, index) => ({ ...row, number: index + 1 }))} columns={[
          ['S.No', 'number'], ['Course', 'course'], ['Batch', 'name'],
          ['Start date', row => date(row.startsAt, row.timezone)], ['End date', row => date(row.endsAt, row.timezone)],
          ['Assigned students', 'assigned'], ['Active students', 'active'],
          ['Actions', row => <a className="button secondary" href={batchPage(row.id)} aria-label={'Details for ' + row.name}>Details</a>],
        ]} empty="No batches are currently running." />
      </div>
    </>}</State>
  </section>;
}

function StudentDetails({ batchId, enrollmentId, roster, rosterPage }) {
  const resource = useResource(signal => classroomApi(endpoint + '/' + encodeURIComponent(batchId) +
    '/students/' + encodeURIComponent(enrollmentId), { signal }), [batchId, enrollmentId]);
  return <>
    <a className="workspace-back" href={batchPage(roster) + '&page=' + encodeURIComponent(rosterPage)}>
      <ArrowLeft size={16} aria-hidden="true" />Back to batch details</a>
    <State resource={resource}>{data => {
      const { batch } = data;
      return <>
        <Header title={data.name} subtitle={batch.version.title + ' · ' + batch.name} />
        <section className="panel admin-panel-spacing subsection">
          <div className="admin-section-heading"><h2>Student and enrollment details</h2>
            <label>Course and batch<select aria-label="Course and batch" value={enrollmentId} onChange={event => {
              const next = data.enrollments.find(row => row.id === event.target.value);
              if (next) location.assign(batchPage(next.batchId) + '&' + new URLSearchParams({
                student: next.id, roster, page: rosterPage,
              }));
            }}>
              {data.enrollments.map(row => <option key={row.id} value={row.id}>
                {row.course} · {row.batch} ({row.status.toLowerCase()})
              </option>)}
            </select></label>
          </div>
          <dl className="admin-grid admin-batch-metadata">{[
            ['Student', data.name], ['Email', data.email ?? '—'], ['Course', batch.version.title],
            ['Batch', batch.name], ['Course version', batch.version.number], ['Access status', data.status.toLowerCase()],
            ['Batch start', date(batch.startsAt, batch.timezone)], ['Batch end', date(batch.endsAt, batch.timezone)],
            ['Assigned on', date(data.grantedAt, batch.timezone)], ['Access until', date(data.accessEndsAt, batch.timezone)],
            ['Last sign-in', date(data.lastSignIn, batch.timezone)], ['Delivery', batch.delivery?.toLowerCase() ?? '—'],
          ].map(([label,value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        </section>
        <section className="panel admin-panel-spacing subsection" aria-label="Progress for selected enrollment">
          <h2>Student progress</h2>
          <LearnerProgress key={enrollmentId} enrollmentId={enrollmentId} showSummary />
        </section>
      </>;
    }}</State>
  </>;
}

export default function RunningBatchDetails() {
  const params = new URLSearchParams(location.search);
  const id = params.get('batch');
  const studentId = params.get('student');
  const [page, setPage] = useState(() => Math.max(1, Number(params.get('page')) || 1));
  const resource = useResource(signal => studentId ? Promise.resolve(null) : classroomApi(endpoint + '/' + encodeURIComponent(id) + '?' + new URLSearchParams({ page }), { signal }), [id, page]);
  if (studentId) return <StudentDetails batchId={id} enrollmentId={studentId}
    roster={params.get('roster') || id} rosterPage={params.get('page') || '1'} />;
  return <State resource={resource}>{data => {
    const { batch } = data;
    return <>
      <a className="workspace-back" href="/app/admin"><ArrowLeft size={16} aria-hidden="true" />Back to dashboard</a>
        <Header title={batch.name} subtitle={batch.version.title + ' · Course version ' + batch.version.number} />
        <section className="panel admin-panel-spacing">
          <h2>Course and batch details</h2>
          <dl className="admin-grid admin-batch-metadata">{[
            ['Course', batch.version.title], ['Batch', batch.name], ['Delivery', batch.delivery ? batch.delivery.toLowerCase() : '—'],
            ['Course created', date(batch.version.course.createdAt, batch.timezone)], ['Batch created', date(batch.createdAt, batch.timezone)],
            ['Start date', date(batch.startsAt, batch.timezone)], ['End date', date(batch.endsAt, batch.timezone)], ['Timezone', batch.timezone],
          ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        </section>
        <dl className="admin-metrics">{[['Total assigned students', data.assigned], ['Active students', data.active], ['Inactive students', data.inactive]].map(([label,value]) =>
          <div className="panel" key={label}><dt>{label}</dt><dd>{value.toLocaleString()}</dd></div>)}</dl>
        <section className="panel admin-panel-spacing">
          <h2>Students</h2>
          <p>Active means signed in within the last {data.activityDays} days.</p>
          <DataTable rows={data.students} columns={[
            ['S.No', 'number'], ['Student name', 'name'],
            ['Status', row => <span className="admin-pill" data-tone={row.active ? 'positive' : undefined}>{row.active ? 'Active' : 'Inactive'}</span>],
            ['Actions', row => <a className="button secondary" href={batchPage(id) + '&' + new URLSearchParams({ student: row.id, page })}
              aria-label={'Details for ' + row.name}>Details</a>],
          ]} empty="No students are currently assigned." />
          {(page > 1 || data.hasNext) && <nav className="row" aria-label="Student pages">
            <button className="button secondary" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button>
            <span>Page {page}</span>
            <button className="button secondary" disabled={!data.hasNext} onClick={() => setPage(page + 1)}>Next</button>
          </nav>}
        </section>
    </>;
  }}</State>;
}
