import { useState } from 'react';
import { DataTable, Empty, Header, State } from './ui';
import { classroomApi } from './classroom-api';
import { useResource } from './use-resource';
import { LearnerProgress } from './curriculum-admin';

const statusLabels = { ACTIVE: 'Active', UPCOMING: 'Upcoming', ENDED: 'Ended', REVOKED: 'Revoked' };
const curriculum = (path, signal) => classroomApi('admin/curriculum/' + path, { signal });

function ProgressResults({ query }) {
  const resource = useResource(signal => curriculum('progress?' + query, signal), [query]);
  const [selection, setSelection] = useState(null);
  return <State resource={resource}>{data => {
    const completed = data.rows.reduce((total, row) => total + row.completed, 0);
    const assigned = data.rows.reduce((total, row) => total + row.total, 0);
    return <>
    {!!data.rows.length && <dl className="admin-metrics" aria-label="Progress for displayed enrollments">
      <div className="panel"><dt>Enrollments shown</dt><dd>{data.rows.length}</dd></div>
      <div className="panel"><dt>Lessons completed</dt><dd>{completed.toLocaleString()}</dd></div>
      <div className="panel"><dt>Completion for displayed enrollments</dt><dd>{assigned ? Math.round(100 * completed / assigned) + '%' : '—'}</dd></div>
    </dl>}
    <section className="panel subsection">
      <div className="admin-section-heading"><h2>Enrollment progress</h2><span className="admin-pill">{data.rows.length} shown</span></div>
      <DataTable rows={data.rows} columns={[
        ['Student', 'learner'], ['Course', 'course'], ['Batch', 'batch'],
        ['Completed lessons', row => <span className="admin-progress-cell">
          <progress aria-label={row.learner + ' completion'} value={row.completed} max={row.total || 1} />
          {row.completed} / {row.total}</span>],
        ['Access', row => <span className="admin-pill" data-tone={row.status === 'ACTIVE' ? 'positive' : undefined}>{statusLabels[row.status]}</span>],
        ['Details', row => <button className="button secondary" aria-expanded={selection?.id === row.id} onClick={() =>
          setSelection(current => current?.id === row.id ? null : row)}>{selection?.id === row.id ? 'Close' : 'View progress'}</button>],
      ]} empty="No enrollments match these filters." />
      {data.truncated && <p>Showing the 100 newest matching enrollments. Narrow your filters to find more.</p>}
    </section>
    {selection && <section className="panel subsection" aria-label="Student progress details">
      <h2>{selection.learner}</h2><p>{selection.course} · {selection.batch}</p>
      <LearnerProgress key={selection.id} enrollmentId={selection.id} />
    </section>}
  </>; }}</State>;
}

export default function AdminProgress({ student }) {
  const courses = useResource(signal => curriculum('courses', signal));
  const batches = useResource(signal => curriculum('batches', signal));
  const [course, setCourse] = useState('');
  const [batch, setBatch] = useState('');
  const [search, setSearch] = useState('');
  const query = new URLSearchParams({ ...(course && { course }), ...(batch && { batch }), ...(search && { q: search }) }).toString();
  return <>
    <Header title={student ? 'Student progress' : 'Batch progress'} subtitle={student
      ? 'Find a learner and review their progress across enrollments.'
      : 'Track lesson completion by course and batch, then review individual enrollments.'} />
    <section className="panel admin-toolbar" aria-label="Progress filters">
      <State resource={courses}>{rows => <label>Course<select aria-label="Course" value={course} onChange={event => { setCourse(event.target.value); setBatch(''); }}>
        <option value="">All courses</option>
        {rows.map(item => <option key={item.id} value={item.id}>{item.versions[0]?.title ?? item.slug}</option>)}
      </select></label>}</State>
      <State resource={batches}>{rows => <label>Batch<select aria-label="Batch" value={batch} onChange={event => setBatch(event.target.value)}>
        <option value="">All batches</option>
        {rows.filter(item => !course || item.version.courseId === course).map(item =>
          <option key={item.id} value={item.id}>{item.version.title} · {item.name}</option>)}
      </select></label>}</State>
      {student && <form className="admin-toolbar" onSubmit={event => {
        event.preventDefault();
        setSearch(String(new FormData(event.currentTarget).get('q')).trim());
      }}><label>Student name or OneAuth ID<input type="search" name="q" maxLength={100} /></label>
        <button className="button primary">Search</button>
      </form>}
    </section>
    {query || !student ? <ProgressResults key={query} query={query} /> : <Empty>Search for a student or select a course or batch.</Empty>}
  </>;
}
