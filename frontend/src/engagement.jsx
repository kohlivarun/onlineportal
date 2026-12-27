import { useEffect, useRef, useState } from 'react';
import { useResource } from './use-resource';
import { classroomApi, useAction } from './classroom-api';
import { DataTable, Empty, Header, State } from './ui';

const eventTypes = { WEBINAR: 'Webinar', TEST: 'Test', GENERAL: 'Batch event', ANNOUNCEMENT: 'Announcement' };
const entryTypes = {
  BATCH_START: 'Batch starts', BATCH_END: 'Batch ends', MODULE_RELEASE: 'Module opens',
  MODULE_DEADLINE: 'Module deadline', LESSON_RELEASE: 'Lesson release', LECTURE: 'Lecture', ...eventTypes,
};
const states = {
  LOCKED: 'Locked', UPCOMING: 'Upcoming', OVERDUE: 'Overdue', AVAILABLE: 'Available',
  IN_PROGRESS: 'In progress', COMPLETED_ON_TIME: 'Completed on time',
};
const views = { week: 'Week', month: 'Month', agenda: 'Agenda' };
const day = 86_400_000;
const utcDate = key => new Date(key + 'T00:00:00Z');
const shift = (key, days) => new Date(utcDate(key).getTime() + days * day).toISOString().slice(0, 10);
const weekStart = key => shift(key, -((utcDate(key).getUTCDay() + 6) % 7));
const dayFormatter = timeZone => new Intl.DateTimeFormat('en-CA', {
  timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
});
function dayKey(formatter, instant) {
  const values = Object.fromEntries(formatter.formatToParts(new Date(instant)).map(part => [part.type, part.value]));
  return values.year + '-' + values.month + '-' + values.day;
}

const readableDate = (key, options) => new Intl.DateTimeFormat(undefined, { timeZone: 'UTC', ...options }).format(utcDate(key));
const dateTime = (instant, timeZone) => new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium', timeStyle: 'short', timeZone,
}).format(new Date(instant));
const enrollmentPath = id => 'learning/enrollments/' + id;
export const calendarUrl = id => '/app/calendar' + (id ? '?' + new URLSearchParams({ enrollment: id }) : '');

function EventDetails({ entry, timezone }) {
  const path = entry.lectureId ? 'learning/lectures/' + entry.lectureId :
    enrollmentPath(entry.enrollmentId) + '/events/' + entry.eventId;
  const event = useResource(signal => classroomApi(path, { signal }), [path]);
  return <State resource={event}>{item => <>
    <p>{dateTime(item.startsAt, timezone)} – {dateTime(item.endsAt, timezone)}</p>
    {item.instructor && <p>Instructor · {item.instructor}</p>}
    {item.venue && <p>Venue · {item.venue}</p>}
    {item.description && <p className="calendar-description">{item.description}</p>}
    {item.meetingUrl && <a href={item.meetingUrl} target="_blank" rel="noopener noreferrer">Join meeting</a>}
    {item.kind !== 'ANNOUNCEMENT' && new Date(item.startsAt) > new Date() &&
      <button className="button secondary" onClick={event.reload}>Refresh event details</button>}
  </>}</State>;
}

function CalendarEntry({ entry, timezone, detailed }) {
  const [open, setOpen] = useState(false);
  const time = new Intl.DateTimeFormat(undefined, { timeZone: timezone, hour: 'numeric', minute: '2-digit' });
  return <li className="calendar-entry">
    <time dateTime={entry.at}>{time.format(new Date(entry.at))}</time> <span>{entryTypes[entry.kind]}</span>
    <strong>{entry.canOpen ? <a href={'/app/classroom?' + new URLSearchParams({
      enrollment: entry.enrollmentId, lesson: entry.lessonId,
    })}>{entry.title}</a> : entry.title}</strong>
    {detailed && <small>{entry.courseTitle} · {entry.batchName}</small>}
    {entry.state && <small>{states[entry.state]}</small>}
    {entry.canViewEvent && <button type="button" aria-expanded={open} className="calendar-detail"
      onClick={() => setOpen(!open)}>{open ? 'Hide details' : 'Show details'}</button>}
    {open && <EventDetails entry={entry} timezone={timezone} />}
  </li>;
}

export function LearningActivity() {
  const activity = useResource(signal => classroomApi('learning/activity', { signal }), []);
  return <section className="panel subsection" aria-labelledby="activity-title">
    <h2 id="activity-title">Learning activity</h2>
    <State resource={activity}>{data => <>
      <div className="calendar-streaks">
        <p><strong>{data.current}</strong> day current streak</p>
        <p><strong>{data.longest}</strong> day longest streak in the past {data.windowDays} days</p>
      </div>
      <p>Days with reviewed lesson completions over the past five weeks ({data.timezone}).</p>
      <ul className="calendar-activity" aria-label="Daily lesson completions">{data.days.map(item => {
        const label = readableDate(item.date, { dateStyle: 'medium' }) + ' · ' + item.completed + ' completed';
        return <li key={item.date} data-active={item.completed > 0} title={label} aria-label={label}
          aria-current={item.date === data.today ? 'date' : undefined} />;
      })}</ul>
    </>}</State>
  </section>;
}

function AnnouncementList({ resource, enrollmentId }) {
  const action = useAction();
  return <State resource={resource}>{data => {
    const unread = data.announcements.filter(item => !item.readAt).length;
    return data.announcements.length ? <>
      <p>{unread} unread{data.truncated && ' in the latest results'}</p>
      {action.error && <p role="alert">{action.error}</p>}
      <ul className="notes">{data.announcements.map(item => <li key={item.id}>
        <h3>{item.title}</h3>
        {item.courseTitle && <p>{item.courseTitle} · {item.batchName}</p>}
        <p className="calendar-description">{item.description}</p>
        {!item.readAt && <button className="button secondary" disabled={action.busy}
          onClick={() => action.run(async () => {
            await classroomApi(enrollmentPath(enrollmentId || item.enrollmentId) + '/events/' + item.id + '/read', { method: 'POST' });
            resource.reload();
          })}>Mark as read</button>}
      </li>)}</ul>
    </> : <Empty>No announcements yet.</Empty>;
  }}</State>;
}

export function Announcements({ enrollmentId, title = 'Announcements' }) {
  const path = enrollmentPath(enrollmentId);
  const resource = useResource(signal => classroomApi(path + '/announcements', { signal }), [path]);
  return <section className="panel subsection" aria-label={title}>
    <h2>{title}</h2>
    <AnnouncementList resource={resource} enrollmentId={enrollmentId} />
  </section>;
}

export { default as LearnerNotifications } from './learner-notifications';

export default function LearnerCalendar() {
  const [view, setView] = useState('month');
  const [selectedDay, setSelectedDay] = useState(null);
  const [type, setType] = useState('');
  const enrollmentId = new URLSearchParams(location.search).get('enrollment') || '';
  const courses = useResource(signal => classroomApi('learning/enrollments', { signal }), []);
  const initial = new Date().toISOString().slice(0, 10);
  const reference = selectedDay || initial;
  const first = view === 'month' ? weekStart(reference.slice(0, 7) + '-01') : view === 'week' ? weekStart(reference) : reference;
  const days = view === 'month' ? 42 : view === 'week' ? 7 : 14;
  const query = new URLSearchParams({
    from: utcDate(shift(first, -2)).toISOString(), to: utcDate(shift(first, days + 1)).toISOString(),
    ...(enrollmentId && { enrollmentId }),
  });
  const schedule = useResource(signal => classroomApi('learning/calendar?' + query, { signal }), [query.toString()]);
  useEffect(() => {
    if (selectedDay || !schedule.data) return;
    const today = dayKey(dayFormatter(schedule.data.timezone), new Date());
    if (today !== initial) setSelectedDay(today);
  }, [selectedDay, schedule.data, initial]);
  function move(direction, anchor) {
    const next = new Date(Date.UTC(utcDate(anchor).getUTCFullYear(), utcDate(anchor).getUTCMonth() + direction, 1));
    setSelectedDay(view === 'month' ? next.toISOString().slice(0, 10) : shift(anchor, days * direction));
  }
  return <>
    <Header title="Calendar" action={<a href="/app/classroom">My courses</a>} />
    <section className="panel subsection" aria-label="Schedule">
      <div className="calendar-controls">
        <label>View <select value={view} onChange={event => setView(event.target.value)}>
          {Object.entries(views).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select></label>
        <label>Course batch <select value={enrollmentId} onChange={event => location.assign(calendarUrl(event.target.value))}>
          <option value="">All my batches</option>
          {courses.data?.filter(row => ['ACTIVE', 'UPCOMING'].includes(row.status)).map(row =>
            <option key={row.id} value={row.id}>{row.title} · {row.name}</option>)}
        </select></label>
        <label>Event type <select value={type} onChange={event => setType(event.target.value)}>
          <option value="">All events</option>
          {Object.entries(entryTypes).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select></label>
      </div>
      <State resource={schedule}>{data => {
        const formattedDay = dayFormatter(data.timezone);
        const today = dayKey(formattedDay, new Date());
        const anchor = selectedDay || today;
        const actualFirst = view === 'month' ? weekStart(anchor.slice(0, 7) + '-01') : view === 'week' ? weekStart(anchor) : anchor;
        const period = Array.from({ length: days }, (_, index) => shift(actualFirst, index));
        const entries = new Map(period.map(key => [key, []]));
        for (const entry of data.entries) {
          if (!type || type === entry.kind) entries.get(dayKey(formattedDay, entry.at))?.push(entry);
        }
        const any = [...entries.values()].some(items => items.length);
        const title = view === 'month' ? readableDate(anchor, { month: 'long', year: 'numeric' }) :
          readableDate(period[0], { dateStyle: 'medium' }) + ' – ' + readableDate(period.at(-1), { dateStyle: 'medium' });
        return <>
          <div className="calendar-nav">
            <h2>{title}</h2>
            <div className="calendar-controls">
              <button type="button" className="button secondary" onClick={() => move(-1, anchor)}>Previous {views[view].toLowerCase()}</button>
              <button type="button" className="button secondary" onClick={() => setSelectedDay(today)}>Today</button>
              <button type="button" className="button secondary" onClick={() => move(1, anchor)}>Next {views[view].toLowerCase()}</button>
            </div>
          </div>
          <p>Times shown in {data.timezone}.</p>
          {data.truncated && <p>Some dates are hidden. Narrow the range or select one batch.</p>}
          {!any && <Empty>No events in this view.</Empty>}
          <ul className={view === 'agenda' ? 'calendar-agenda' : 'calendar-grid'}>
            {period.filter(key => view !== 'agenda' || entries.get(key).length).map(key =>
              <li key={key} className="calendar-day" data-outside={view === 'month' && key.slice(0, 7) !== anchor.slice(0, 7)}
                aria-current={key === today ? 'date' : undefined}>
                <h3><time dateTime={key}>{readableDate(key, { weekday: 'short', month: 'short', day: 'numeric' })}</time></h3>
                <ul>{entries.get(key).map(entry => <CalendarEntry key={entry.id} entry={entry}
                  timezone={data.timezone} detailed={view !== 'month'} />)}</ul>
              </li>)}
          </ul>
        </>;
      }}</State>
    </section>
    <LearningActivity />
  </>;
}

export function BatchEvents({ defaultKind = 'WEBINAR' }) {
  const [page, setPage] = useState(1);
  const [id, setBatch] = useState('');
  const batches = useResource(signal => classroomApi('admin/curriculum/batches', { signal }));
  const batch = batches.data?.find(item => item.id === id);
  const path = 'admin/engagement/batches/' + id + '/events';
  const resource = useResource(signal => classroomApi('admin/engagement/notifications?' + new URLSearchParams({ page }), { signal }), [page]);
  const action = useAction();
  const dialog = useRef(null);
  const [kind, setKind] = useState(defaultKind);
  const [audience, setAudience] = useState('batch');
  const [target, setTarget] = useState('');
  const [learners, setLearners] = useState([]);
  const [audienceSearch, setAudienceSearch] = useState('');
  const recipients = useResource(signal => id && kind === 'ANNOUNCEMENT' && audience !== 'batch' ?
    classroomApi('admin/engagement/batches/' + id + '/audience?' + new URLSearchParams({ q: audienceSearch }), { signal }) :
    Promise.resolve(null), [id, kind, audience, audienceSearch]);
  function submit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const formData = new FormData(form);
    action.run(async () => {
      await classroomApi(path + '?publish=true', { method: 'POST', body: {
        kind, title: formData.get('title'), description: formData.get('description'),
        startsAt: utcFormTime(formData.get('startsAt')), endsAt: utcFormTime(formData.get('endsAt')),
        ...(formData.get('meetingUrl') && { meetingUrl: formData.get('meetingUrl') }),
        ...(kind === 'ANNOUNCEMENT' && audience === 'institution' && { targetOrganizationId: target }),
        ...(kind === 'ANNOUNCEMENT' && audience === 'learner' && { targetEnrollmentIds: learners.map(learner => learner.id) }),
      } });
      dialog.current?.close();
      form.reset();
      setTarget('');
      setLearners([]);
      if (page === 1) resource.reload();
      else setPage(1);
    });
  }
  function remove(item) {
    if (!window.confirm('Delete “' + item.title + '” from Classroom notifications and calendars?')) return;
    action.run(async () => {
      await classroomApi('admin/engagement/batches/' + item.batch.id + '/events/' + item.id + '/cancel', { method: 'POST' });
      resource.reload();
    });
  }
  const create = () => {
    action.clearError();
    dialog.current?.showModal();
  };
  return <section className="panel subsection">
    <div className="admin-section-heading">
      <h2>Announcements and events</h2>
      <button type="button" className="button primary" onClick={create} disabled={resource.pending || Boolean(resource.error)}>Create Notification</button>
    </div>
    {action.error && <p role="alert">{action.error}</p>}
    <State resource={resource}>{data => <>
      <DataTable rows={data.events.map((item, index) => ({ ...item, number: (page - 1) * 50 + index + 1 }))} columns={[
        ['S.No', 'number'],
        ['Notification', item => <details><summary>{item.title}</summary>
          <p className="calendar-description">{item.description}</p>
          {item.kind === 'ANNOUNCEMENT' && <small>Audience · {item.recipients?.map(({ enrollment }) => enrollment.user.displayName).join(', ') || item.targetEnrollment?.user.displayName ||
            item.targetOrganization?.organization.name || 'Everyone in this batch'}</small>}
        </details>],
        ['Course', item => item.batch.version.title],
        ['Batches', item => item.batch.name],
        ['Date and time', item => dateTime(item.publishedAt ?? item.createdAt, item.batch.timezone)],
        ['Type', item => item.kind === 'ANNOUNCEMENT' ? 'Announcement' : 'Event'],
        ['Start date/time', item => item.kind === 'ANNOUNCEMENT' ? '' : dateTime(item.startsAt, item.batch.timezone)],
        ['End date/time', item => item.kind === 'ANNOUNCEMENT' ? '' : dateTime(item.endsAt, item.batch.timezone)],
        ['Status', item => <span className="admin-pill" data-tone={item.publishedAt && !item.canceledAt ? 'positive' : undefined}>
          {item.canceledAt ? 'Canceled' : item.publishedAt ? 'Published' : 'Draft'}</span>],
        ['Actions', item => <button className="button secondary" disabled={action.busy}
          onClick={() => remove(item)}>Delete</button>],
      ]} empty="No announcements or events on this page." />
      <div className="admin-section-heading subsection">
        <nav className="row" aria-label="Notification pages">
          <button type="button" className="button secondary" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button>
          <span>Page {page}</span>
          <button type="button" className="button secondary" disabled={!data.hasNext} onClick={() => setPage(page + 1)}>Next</button>
        </nav>
        <button type="button" className="button primary" onClick={create}>Create Notification</button>
      </div>
      <dialog ref={dialog} className="panel notification-compose" aria-labelledby="notification-compose-title">
        <div className="admin-section-heading"><h3 id="notification-compose-title">Create notification</h3>
          <button type="button" className="button secondary" onClick={() => dialog.current?.close()}>Close</button>
        </div>
        {action.error && <p role="alert">{action.error}</p>}
        {kind !== 'ANNOUNCEMENT' && <p>This event will appear in the batch’s Classroom calendar.</p>}
      <form className="stacked-form" onSubmit={submit}>
        <State resource={batches}>{rows => <label>Batch<select aria-label="Batch" required value={id} onChange={event => {
          setBatch(event.target.value);
          setTarget('');
          setLearners([]);
          setAudienceSearch('');
        }}>
          <option value="">Choose a batch</option>
          {rows.map(row => <option key={row.id} value={row.id}>{row.version.title} · {row.name}</option>)}
        </select></label>}</State>
        {batch && <small>Batch dates in UTC · {dateTime(batch.startsAt, 'UTC')} – {dateTime(batch.endsAt, 'UTC')}</small>}
        <label>Event type <select value={kind} onChange={event => setKind(event.target.value)}>
          {Object.entries(eventTypes).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </select></label>
        <label>Event title <input name="title" required maxLength={180} /></label>
        <label>Description <textarea name="description" maxLength={4000} /></label>
        <label>Starts at (UTC) <input name="startsAt" type="datetime-local" required /></label>
        <label>Ends at (UTC) <input name="endsAt" type="datetime-local" required /></label>
        {['WEBINAR', 'GENERAL'].includes(kind) && <label>Meeting URL (HTTPS)
          <input name="meetingUrl" type="url" maxLength={2048} />
        </label>}
        {kind === 'ANNOUNCEMENT' && <>
          <label>Audience <select aria-label="Audience" value={audience} onChange={event => {
            setAudience(event.target.value);
            setTarget('');
            setLearners([]);
            setAudienceSearch('');
          }}>
            <option value="batch">Everyone in this batch</option>
            <option value="institution">An institution in this batch</option>
            <option value="learner">Selected learners in this batch</option>
          </select></label>
          {audience === 'learner' && <div className="admin-content-entry">
            <strong>{learners.length} selected</strong>
            <div className="row">{learners.map(learner => <button key={learner.id} type="button" className="button secondary"
              aria-label={'Remove ' + learner.user.displayName}
              onClick={() => setLearners(current => current.filter(item => item.id !== learner.id))}>{learner.user.displayName} ×</button>)}</div>
          </div>}
          {audience !== 'batch' && <>
            <label>Search recipients <input type="search" value={audienceSearch} maxLength={120}
              onChange={event => { setAudienceSearch(event.target.value); setTarget(''); }} /></label>
            <State resource={recipients}>{data => data && <>
              {audience === 'institution' ? <label>Recipient <select value={target} required onChange={event => setTarget(event.target.value)}>
                <option value="">Choose a recipient</option>
                {data.organizations.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
              </select></label> : <fieldset>
                <legend>Select learners</legend>
                {!data.students.length && <p>No learners match this search.</p>}
                {data.students.map(row => {
                  const selected = learners.some(learner => learner.id === row.id);
                  return <label key={row.id}><input type="checkbox" checked={selected} disabled={!selected && learners.length >= 100}
                    onChange={() => setLearners(current => selected ? current.filter(learner => learner.id !== row.id) : [...current, row])} />
                    {' '}{row.user.displayName}{row.user.email ? ' · ' + row.user.email : ''}</label>;
                })}
              </fieldset>}
              {data.truncated && <small>Showing the first 50 matches. Search by name or learner email.</small>}
            </>}</State>
          </>}
        </>}
        <button className="button primary" disabled={action.busy || !id || kind === 'ANNOUNCEMENT' && (audience === 'learner' ? !learners.length : audience === 'institution' && !target)}>{kind === 'ANNOUNCEMENT' ? 'Create announcement' : 'Create event'}</button>
      </form></dialog>
    </>}</State>
  </section>;
}

const utcFormTime = value => new Date(value + 'Z').toISOString();
