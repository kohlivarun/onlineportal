import { useState } from 'react';
import { ArrowRight, ClipboardList, FileText, LockKeyhole } from 'lucide-react';
import { classroomApi } from './classroom-api';
import { courseHref } from './assigned-classroom';
import { State } from './ui';
import { useResource } from './use-resource';
import './learner-assessments.css';

const screens = {
  tests: { title: 'My Tests', icon: ClipboardList, action: 'Open test' },
  assignments: { title: 'My Assignments', icon: FileText, action: 'Open assignment' },
};

function assessmentType(lesson, kind) {
  if (kind === 'tests') {
    if (lesson.type === 'MCQ') return 'Quiz (MCQ)';
    if (lesson.type === 'CODING_QUESTION' && lesson.durationSeconds) return 'Coding round';
  } else {
    if (lesson.type === 'CODING_QUESTION' && !lesson.durationSeconds) return 'Coding assignment';
    if (lesson.type === 'WEB_ASSIGNMENT') return 'Web assignment';
    if (lesson.type === 'DATA_SCIENCE_ASSIGNMENT') return 'Data science assignment';
  }
  return null;
}

function ScheduleTime({ value, timezone }) {
  if (!value) return 'Not scheduled';
  return <time dateTime={value}>{new Intl.DateTimeFormat(undefined, {
    year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
    timeZone: timezone, timeZoneName: 'short',
  }).format(new Date(value))}</time>;
}

function duration(seconds) {
  if (!seconds) return 'Not configured';
  return [Math.floor(seconds / 60) && Math.floor(seconds / 60) + ' min',
    seconds % 60 && seconds % 60 + ' sec'].filter(Boolean).join(' ');
}

function status(lesson) {
  if (lesson.completedAt) return 'Completed';
  if (!lesson.open) return 'Locked';
  return 'Available';
}

export default function LearnerAssessments({ kind }) {
  const { title, icon: Icon, action } = screens[kind];
  const [enrollment, setEnrollment] = useState('');
  const [filter, setFilter] = useState('All');
  const courses = useResource(async signal => (await classroomApi('learning/enrollments', { signal }))
    .filter(batch => ['ACTIVE', 'UPCOMING'].includes(batch.status)));
  return <div className="assessment-page">
    <header><h1>{title}</h1><p>{kind === 'tests' ? 'Timed MCQ quizzes and coding rounds.' : 'Untimed coding, web, and data science assignments.'}</p></header>
    <State resource={courses}>{batches => <>
      <div className="assessment-toolbar">
        <div role="group" aria-label="Filter by status">{['All', 'Available', 'Locked', 'Completed'].map(label =>
          <button key={label} type="button" aria-pressed={filter === label} onClick={() => setFilter(label)}>{label}</button>)}</div>
        <label>Course and batch<select value={enrollment} onChange={event => setEnrollment(event.target.value)}>
          <option value="">All courses and batches</option>
          {batches.map(batch => <option key={batch.id} value={batch.id}>{batch.title} · {batch.name}</option>)}
        </select></label>
      </div>
      <AssessmentList key={enrollment} batches={batches} enrollment={enrollment} filter={filter} kind={kind} Icon={Icon} action={action} />
    </>}</State>
  </div>;
}

function AssessmentList({ batches, enrollment, filter, kind, Icon, action }) {
  const resource = useResource(async signal => {
    const selected = batches.filter(batch => !enrollment || enrollment === batch.id);
    const rows = [];
    for (let index = 0; index < selected.length; index += 5) {
      const group = await Promise.all(selected.slice(index, index + 5).map(async batch => {
        try {
          const result = await classroomApi('learning/enrollments/' + batch.id, { signal });
          return result.modules.flatMap(module => module.lessons.flatMap(lesson => {
            const type = assessmentType(lesson, kind);
            return type ? [{ ...lesson, batch, type, module: module.title, deadlineAt: lesson.deadlineAt ?? module.deadlineAt,
              timezone: result.timezone }] : [];
          }));
        } catch (error) {
          if (error.status === 403 || error.status === 404) return [];
          throw error;
        }
      }));
      rows.push(...group.flat());
    }
    return rows;
  }, [batches, enrollment, kind]);
  return <State resource={resource}>{rows => {
    const matches = rows.filter(row => filter === 'All' || filter === status(row));
    return <section className="panel assessment-list" aria-label="Assigned work">
      <h2>Assigned work <small>{matches.length}</small></h2>
      {matches.length ? <div className="assessment-table-scroll" tabIndex={0} role="region" aria-label="Assessment schedule">
        <table className="assessment-table">
          <thead><tr><th scope="col">{kind === 'tests' ? 'Test' : 'Assignment'}</th>
            <th scope="col">Start date/time</th><th scope="col">End date/time</th>
            {kind === 'tests' && <th scope="col">Duration</th>}
            <th scope="col">Status</th><th scope="col">Action</th></tr></thead>
          <tbody>{matches.map(row => <tr key={row.batch.id + ':' + row.id}>
            <th scope="row"><div className="assessment-name">
              <span className="assessment-icon"><Icon size={19} aria-hidden="true" /></span>
              <div><small>{row.type}</small><h3>{row.title}</h3><p>{row.batch.title} · {row.batch.name} · {row.module}</p>
                {row.awaitingProvider && <small>Grading unavailable</small>}</div>
            </div></th>
            <td><ScheduleTime value={row.releasesAt} timezone={row.timezone} /></td>
            <td><ScheduleTime value={row.deadlineAt} timezone={row.timezone} /></td>
            {kind === 'tests' && <td>{duration(row.durationSeconds)}</td>}
            <td><span className="assessment-status" data-status={status(row)}>{status(row)}</span></td>
            <td>{row.open ? <a href={courseHref(row.batch.id, row.id)}>{action}<ArrowRight size={16} aria-hidden="true" /></a>
              : <span className="assessment-locked"><LockKeyhole size={15} aria-hidden="true" /> Access restricted</span>}</td>
          </tr>)}</tbody>
        </table>
      </div> : <p>No items match the selected filters.</p>}
    </section>;
  }}</State>;
}
