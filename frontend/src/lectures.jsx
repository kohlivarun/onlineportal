import { useEffect, useState } from 'react';
import { useResource } from './use-resource';
import { classroomApi, useAction } from './classroom-api';
import { DataTable, Empty, Header, State } from './ui';

import { AttendanceTrends, AttendanceWorkbook } from './attendance-workbooks';

const categories = { NOT_MARKED: 'Not marked', PRESENT: 'Present', ABSENT: 'Absent', LATE: 'Late', EXCUSED: 'Excused' };
const lectureStatus = { SCHEDULED: 'Scheduled', COMPLETED: 'Completed', CANCELLED: 'Cancelled' };
export const lectureCategories = { LECTURE: 'Lecture', DOUBT_SESSION: 'Doubt session', EXPERT_SESSION: 'Expert session', WORKSHOP: 'Workshop', OTHER: 'Other' };
const formDate = value => new Date(value + 'Z').toISOString();
const date = (value, timeZone) => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone }).format(new Date(value));

function MarkForm({ row, path, refresh }) {
  const action = useAction();
  if (!row.canMark) return <span>{categories[row.status]}</span>;
  return <form className="stack" onSubmit={event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    action.run(async () => {
      await classroomApi(path + '/' + row.userId, { method: 'PUT', body: {
        revision: row.revision, status: form.get('status'), remarks: form.get('remarks') || null,
      } });
      refresh();
    });
  }}>
    <select name="status" defaultValue={row.status} aria-label={'Attendance for ' + row.displayName}>
      {Object.entries(categories).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
    </select>
    <input name="remarks" defaultValue={row.remarks || ''} maxLength={1000} aria-label={'Staff remarks for ' + row.displayName} />
    <button className="button secondary align-start" disabled={action.busy}>Save attendance</button>
    {action.error && <><p role="alert">{action.error}</p><button className="button secondary" type="button" onClick={refresh}>Reload roster</button></>}
  </form>;
}

function Roster({ path, master, refreshList, onAttendanceChange }) {
  const [importBatch, setImportBatch] = useState('');
  const [cursors, setCursors] = useState([]);
  const cursor = cursors.at(-1);
  const rosterPath = path + '/roster';
  const resource = useResource(signal => classroomApi(rosterPath + (cursor ? '?' + new URLSearchParams({ after: cursor }) : ''), { signal }), [rosterPath, cursor]);
  const action = useAction();
  const [lectureInfo, setLectureInfo] = useState(null);
  useEffect(() => {
    if (resource.data) setLectureInfo(resource.data.lecture);
  }, [resource.data]);
  function refreshAttendance() {
    resource.reload();
    onAttendanceChange?.();
  }
  function change(status) {
    action.run(async () => {
      await classroomApi(path + '/' + status, { method: 'POST' });
      refreshAttendance();
      refreshList();
    });
  }
  return <><State resource={resource}>{data => <section className="panel subsection">
    <h3>{data.lecture.title}</h3>
    <p>{date(data.lecture.startsAt, data.lecture.timezone)} · {lectureStatus[data.lecture.status]}</p>
    <p>{[lectureCategories[data.lecture.category], data.lecture.subject, data.lecture.topic, data.lecture.instructor].filter(Boolean).join(' · ')}</p>
    {master && <>
      {data.lecture.batches?.length > 0 && <p>{data.lecture.batches.map(({ batch }) => batch.version.title + ' · ' + batch.name).join(', ')}</p>}
      {data.lecture.status === 'SCHEDULED' && <div className="row">
        {!data.lecture.rosterFrozenAt && <button className="button secondary" disabled={action.busy || new Date(data.lecture.startsAt) > new Date()}
          onClick={() => change('freeze')}>Freeze roster</button>}
        <button className="button primary" disabled={action.busy || new Date(data.lecture.endsAt) > new Date()}
          onClick={() => change('complete')}>Complete lecture</button>
        <button className="button secondary" disabled={action.busy} onClick={() => {
          if (window.confirm('Cancel this lecture? Its attendance will be excluded from reports.')) change('cancel');
        }}>Cancel lecture</button>
      </div>}
    </>}
    {action.error && <p role="alert">{action.error}</p>}
    {data.lecture.rosterFrozenAt ? <>
      <p>{Object.entries(categories).map(([key, label]) => label + ' ' + (data.counts[key] ?? 0)).join(' · ')}</p>
      <DataTable columns={[
        ['Learner', row => row.displayName],
        ['Attendance', row => <MarkForm key={row.revision} row={row} path={rosterPath} refresh={refreshAttendance} />],
        ['Last marked', row => row.markedAt ? date(row.markedAt, data.lecture.timezone) : '—'],
      ]} rows={data.rows.map(row => ({ ...row, id: row.userId }))} empty="No learners on this roster." />
      <div className="row">
        {cursor && <button className="button secondary" onClick={() => setCursors(cursors.slice(0, -1))}>Previous page</button>}
        {data.next && <button className="button secondary" onClick={() => setCursors([...cursors, data.next])}>Next page</button>}
      </div>
    </> : <Empty>The roster has not been frozen.</Empty>}
  </section>}</State>
    {lectureInfo?.rosterFrozenAt && lectureInfo.status !== 'CANCELLED' && <>
      {master && <label>Batch for Excel attendance <select value={importBatch} onChange={event => setImportBatch(event.target.value)}>
        <option value="">Choose a batch</option>
        {lectureInfo.batches.map(({ batch }) => <option value={batch.id} key={batch.id}>{batch.version.title} · {batch.name}</option>)}
      </select></label>}
      {(!master || importBatch) && <AttendanceWorkbook key={master ? importBatch : path}
        path={master ? path + '/batches/' + importBatch : path} refresh={refreshAttendance} />}
    </>}
  </>;
}

function LectureForm({ batches, onCreated }) {
  const [type, setType] = useState('CLASSROOM');
  const action = useAction();
  return <form className="stack" onSubmit={event => {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    action.run(async () => {
      const result = await classroomApi('admin/lectures', { method: 'POST', body: {
        title: values.get('title'), description: values.get('description'), type, category: values.get('category'),
        ...(values.get('subject') && { subject: values.get('subject') }), ...(values.get('topic') && { topic: values.get('topic') }),
        timezone: values.get('timezone'),
        startsAt: formDate(values.get('start')), endsAt: formDate(values.get('end')),
        batchIds: values.getAll('batch'), ...(values.get('instructor') && { instructor: values.get('instructor') }),
        ...(type === 'CLASSROOM' && { venue: values.get('venue') }),
        ...(type === 'ONLINE' && values.get('meeting') && { meetingUrl: values.get('meeting') }),
      } });
      form.reset();
      onCreated(result.id);
    });
  }}>
    <label>Lecture title <input name="title" maxLength={180} required /></label>
    <label>Description <textarea name="description" maxLength={4000} /></label>
    <label>Teacher <input name="instructor" maxLength={120} /></label>
    <label>Subject <input name="subject" maxLength={120} /></label>
    <label>Topic <input name="topic" maxLength={180} /></label>
    <label>Session type <select name="category">{Object.entries(lectureCategories).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
    <label>Delivery <select value={type} onChange={event => setType(event.target.value)}>
      <option value="CLASSROOM">Classroom</option><option value="ONLINE">Online</option>
    </select></label>
    {type === 'CLASSROOM' ? <label>Venue <input name="venue" maxLength={240} required /></label> :
      <label>Meeting URL (HTTPS) <input name="meeting" type="url" maxLength={2048} /></label>}
    <label>Starts at (UTC) <input name="start" type="datetime-local" required /></label>
    <label>Ends at (UTC) <input name="end" type="datetime-local" required /></label>
    <label>Display timezone <input name="timezone" defaultValue="Asia/Kolkata" maxLength={80} required /></label>
    <fieldset className="lecture-batches"><legend>Participating batches</legend>
      {batches.map(batch => <label key={batch.id}>
        <input type="checkbox" name="batch" value={batch.id} /> {batch.version.title} · {batch.name}
      </label>)}
    </fieldset>
    <button className="button primary align-start" disabled={action.busy || !batches.length}>Schedule lecture</button>
    {action.error && <p role="alert">{action.error}</p>}
  </form>;
}

export function LectureConsole({ path = 'admin/lectures', master = false, onAttendanceChange }) {
  const list = useResource(signal => classroomApi(path, { signal }), [path]);
  const batches = useResource(signal => master ? classroomApi('admin/lectures/batches', { signal }) : Promise.resolve([]), [master]);
  const [lecture, setLecture] = useState(() => master ? new URLSearchParams(location.search).get('lecture') ?? '' : '');
  const [reportBatch, setReportBatch] = useState('');
  const [attendanceVersion, setAttendanceVersion] = useState(0);
  const report = batches.data?.find(batch => batch.id === reportBatch);
  function attendanceChanged() {
    setAttendanceVersion(value => value + 1);
    onAttendanceChange?.();
  }
  return <>
    {master && <Header title="Lectures & attendance" subtitle="Schedule sessions, manage batch rosters, and record attendance." action={<a href="/app/admin?tab=calendar">Open lecture calendar</a>} />}
    {!master && <h3>Lectures and attendance</h3>}
    {master && <details className="panel subsection"><summary>Schedule a shared lecture</summary>
      <State resource={batches}>{rows => <LectureForm batches={rows} onCreated={id => { setLecture(id); list.reload(); }} />}</State>
    </details>}
    <State resource={list}>{data => data.lectures.length ? <>
      <label>Lecture <select value={lecture} onChange={event => setLecture(event.target.value)}>
        <option value="">Choose a lecture</option>
        {data.lectures.map(item => <option value={item.id} key={item.id}>
          {item.title} · {date(item.startsAt, item.timezone)} · {lectureStatus[item.status]}
        </option>)}
      </select></label>
      {data.truncated && <p>Showing the latest 100 lectures.</p>}
    </> : <Empty>No lectures have been scheduled.</Empty>}</State>
    {lecture && <Roster key={lecture} master={master} path={path + '/' + lecture} refreshList={list.reload} onAttendanceChange={attendanceChanged} />}
    {master && <section className="subsection">
      <h2>Batch attendance reports</h2>
      <State resource={batches}>{rows => <label>Batch for attendance trends <select value={reportBatch}
        onChange={event => setReportBatch(event.target.value)}>
        <option value="">Choose a batch</option>
        {rows.map(batch => <option value={batch.id} key={batch.id}>{batch.version.title} · {batch.name}</option>)}
      </select></label>}</State>
      {report && <AttendanceTrends key={report.id} timezone={report.timezone} version={attendanceVersion}
        path={'admin/lectures/batches/' + report.id + '/attendance-trend'} />}
    </section>}
  </>;
}

export function LearnerAttendance() {
  const resource = useResource(signal => classroomApi('learning/attendance', { signal }), []);
  return <>
    <Header title="My attendance" action={<a href="/app/calendar">Calendar</a>} />
    <State resource={resource}>{data => <>
      <p>{data.percent == null ? 'No completed lectures with attendance yet.' : 'Attendance · ' + data.percent + '%'}</p>
      <p>Present and late count as attended. Excused, unmarked and cancelled lectures are excluded.</p>
      <DataTable columns={[
        ['Lecture', row => row.lecture.title],
        ['Date', row => date(row.lecture.startsAt, row.lecture.timezone)],
        ['Status', row => lectureStatus[row.lecture.status]],
        ['Attendance', row => row.lecture.status === 'CANCELLED' ? '—' : categories[row.status]],
      ]} rows={data.history.map(row => ({ ...row, id: row.lecture.id }))} empty="No lecture attendance records yet." />
      {data.truncated && <p>Showing the latest 100 lectures.</p>}
    </>}</State>
  </>;
}
