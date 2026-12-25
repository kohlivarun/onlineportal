import { ArrowRight, BookOpen, CalendarDays, ChartNoAxesColumnIncreasing, RotateCcw } from 'lucide-react';
import { courseHref } from './assigned-classroom';
import { classroomApi } from './classroom-api';
import { calendarUrl } from './engagement';
import { State } from './ui';
import { useResource } from './use-resource';
import './student-dashboard.css';

const allCourses = '/app/classroom';
const shortDate = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });
const weekday = new Intl.DateTimeFormat(undefined, { weekday: 'narrow', timeZone: 'UTC' });
const words = ['lesson completed', 'lessons completed'];
const displayCount = value => value.toLocaleString();
const load = (path, signal) => classroomApi('learning/' + path, { signal });
const lessonLink = lesson => courseHref(lesson.enrollmentId, lesson.lessonId);

function PanelHeader({ title, icon: Icon, children }) {
  return <div className="dashboard-panel-header">
    <h2><span className="dashboard-panel-icon"><Icon size={17} aria-hidden="true" /></span>{title}</h2>
    {children}
  </div>;
}

const progressOf = course => course?.totalLessons ? Math.min(100, Math.round(100 * course.completedLessons / course.totalLessons)) : 0;

function OverviewMetrics({ courses, activity, attendance }) {
  const active = courses.data?.filter(course => course.status === 'ACTIVE');
  const cards = [
    ['Active courses', active ? displayCount(new Set(active.map(row => row.courseId ?? row.title)).size) : '—',
      active ? 'Across ' + active.length + (active.length === 1 ? ' batch' : ' batches') : 'Enrolled batches'],
    ['Learning streak', activity.data ? activity.data.current + (activity.data.current === 1 ? ' day' : ' days') : '—',
      activity.data ? 'Personal best: ' + activity.data.longest + ' days' : 'Reviewed lesson completions'],
    ['Attendance', attendance.data?.percent == null ? '—' : attendance.data.percent + '%',
      attendance.error ? 'Attendance unavailable' : attendance.data?.percent == null ? 'No marked lectures yet' : 'Across recorded lectures'],
    ['Problems solved', '—', 'Graded submissions unavailable'],
  ];
  return <dl className="dashboard-metrics">{cards.map(([label, value, detail]) => <div className="dashboard-panel" key={label}>
    <dt>{label}</dt><dd>{value}<small>{detail}</small></dd>
  </div>)}</dl>;
}

function ContinueLearning({ study, courses }) {
  const firstCourse = courses.data?.find(course => course.status === 'ACTIVE');
  const resume = study.data?.resume;
  const current = courses.data?.find(course => course.id === resume?.enrollmentId) ?? firstCourse;
  const title = resume?.title ?? firstCourse?.title;
  const target = resume ? lessonLink(resume) : firstCourse ? courseHref(firstCourse.id) : allCourses;
  const remaining = resume?.durationSeconds == null ? null : Math.ceil((resume.durationSeconds - resume.resumeSecond) / 60);
  const progress = remaining != null ? Math.round(100 * resume.resumeSecond / resume.durationSeconds) : progressOf(current);
  return <section className="dashboard-resume" aria-labelledby="dashboard-resume-title">
    <div>
      <div className="dashboard-resume-kicker">Pick up where you left off</div>
      <h2 id="dashboard-resume-title">{title ?? 'Your next lesson'}</h2>
      <p>{resume ? [resume.courseTitle, resume.batchName, remaining > 0 && remaining + ' min remaining'].filter(Boolean).join(' · ')
        : firstCourse?.name ?? (courses.pending ? 'Loading your courses…' : 'Find your assigned courses and pick a lesson.')}</p>
      {current && <progress value={progress} max={100} aria-label={remaining != null ? 'Video progress' : 'Course progress'} />}
      {study.error && <button className="dashboard-resume-retry" type="button" onClick={study.reload}>Retry loading your recent lesson</button>}
    </div>
    <a className="button primary" href={target}>{resume ? 'Resume lesson' : firstCourse ? 'Open course' : 'Go to My courses'}
      <ArrowRight size={17} aria-hidden="true" />
    </a>
  </section>;
}

function Upcoming({ schedule }) {
  return <section className="dashboard-panel dashboard-upcoming" aria-label="Upcoming lectures">
    <PanelHeader title="Upcoming lectures" icon={CalendarDays}>
      <a href={calendarUrl()}>Calendar <ArrowRight size={15} aria-hidden="true" /></a>
    </PanelHeader>
    <State resource={schedule}>{data => {
      const entries = data.entries.filter(entry => entry.kind === 'LECTURE' || entry.kind === 'WEBINAR').slice(0, 4);
      return entries.length ? <ul className="dashboard-events">{entries.map(entry => {
        const at = new Date(entry.at);
        const timeZone = entry.timezone ?? data.timezone;
        const date = new Intl.DateTimeFormat(undefined, { timeZone, day: 'numeric', month: 'short' }).formatToParts(at);
        const time = new Intl.DateTimeFormat(undefined, { timeZone, weekday: 'short', hour: 'numeric', minute: '2-digit' }).format(at);
        const delivery = entry.delivery === 'CLASSROOM' ? 'Classroom' : entry.delivery === 'ONLINE' || entry.kind === 'WEBINAR' ? 'Online' : null;
        return <li key={entry.id}>
          <time dateTime={entry.at}><strong>{date.find(part => part.type === 'day')?.value}</strong>{date.find(part => part.type === 'month')?.value}</time>
          <div><strong>{entry.title}</strong><small>{time} · {entry.courseTitle}</small>
            {delivery && <span className="dashboard-lecture-type" data-delivery={delivery}>{delivery}</span>}</div>
        </li>;
      })}</ul> : <p className="dashboard-empty">No upcoming lectures in the next 14 days.</p>;
    }}</State>
  </section>;
}

function Courses({ resource, resume, search }) {
  return <section className="dashboard-courses" aria-label="My courses" id="dashboard-courses">
    <PanelHeader title="My courses" icon={BookOpen}>
      <a href={allCourses}>View all <ArrowRight size={15} aria-hidden="true" /></a>
    </PanelHeader>
    <State resource={resource}>{rows => {
      const active = rows.filter(row => row.status === 'ACTIVE');
      const upcoming = rows.filter(row => row.status === 'UPCOMING');
      const recent = active.find(row => row.id === resume?.enrollmentId);
      const ordered = recent ? [recent, ...active.filter(row => row.id !== recent.id), ...upcoming] : [...active, ...upcoming];
      const matches = search ? ordered.filter(row => (row.title + ' ' + row.name).toLowerCase().includes(search.toLowerCase())) : ordered.slice(0, 3);
      if (!matches.length) return <p className="dashboard-panel dashboard-empty">{search
        ? 'No active or upcoming courses match this search.'
        : 'No active or upcoming courses. Visit My courses to see your enrollment history.'}</p>;
      return <ul className="dashboard-course-list">{matches.map(row => <li className="dashboard-panel dashboard-course" key={row.id}>
        <span className="dashboard-course-icon" aria-hidden="true"><BookOpen size={20} /></span>
        <div><h3>{row.title}</h3><p>{row.name}{row.status === 'UPCOMING' && <> · Starts <time dateTime={row.startsAt}>{shortDate.format(new Date(row.startsAt))}</time></>}</p></div>
        <div className="dashboard-course-progress">
          <strong>{progressOf(row)}%</strong><small>{displayCount(row.completedLessons)} of {displayCount(row.totalLessons)} lessons completed</small>
          <progress aria-label={row.title + ' progress'} value={progressOf(row)} max={100} />
        </div>
        <a className="dashboard-continue" href={courseHref(row.id)} aria-label={(row.status === 'UPCOMING' ? 'View ' : 'Continue ') + row.title}>
          {row.status === 'UPCOMING' ? 'View batch' : 'Continue course'} <ArrowRight size={15} aria-hidden="true" />
        </a>
      </li>)}</ul>;
    }}</State>
  </section>;
}

function ProgressRing({ value, label, benchmark }) {
  return <div className="dashboard-progress-ring" data-benchmark={benchmark || undefined}>
    <span className="dashboard-ring-track" style={{ '--ring-progress': (value ?? 0) + '%' }}><span>{value == null ? '—' : value + '%'}</span></span>
    <small>{label}</small>
  </div>;
}

function BatchProgress({ courses, study }) {
  const focus = courses.data?.find(course => course.id === study.data?.comparison?.enrollmentId)
    ?? courses.data?.find(course => course.status === 'ACTIVE');
  const benchmark = study.data?.comparison?.benchmark;
  return <section className="dashboard-panel" id="batch-progress" aria-label="Batch progress">
    <PanelHeader title="Your progress vs batch topper" icon={ChartNoAxesColumnIncreasing} />
    {focus ? <>
      <p className="dashboard-panel-subtitle">{focus.title} · {focus.name}</p>
      <div className="dashboard-progress-pair">
        <ProgressRing value={progressOf(focus)} label="Your progress" />
        <ProgressRing value={benchmark} label="Batch topper" benchmark />
      </div>
      {benchmark == null && <p className="dashboard-empty">Batch comparison is available when at least three other active learners are enrolled.</p>}
    </> : <p className="dashboard-empty">Batch progress appears once you have an active course.</p>}
  </section>;
}

function Activity({ activity }) {
  return <section className="dashboard-panel" aria-label="Learning activity">
    <PanelHeader title="Learning activity" icon={ChartNoAxesColumnIncreasing} />
    <State resource={activity}>{data => {
      const days = data.days.slice(-7);
      const total = days.reduce((sum, item) => sum + item.completed, 0);
      const max = Math.max(1, ...days.map(item => item.completed));
      return <>
        <p className="dashboard-activity-total"><strong>{displayCount(total)}</strong> {words[Number(total !== 1)]} <small>in the last 7 days</small></p>
        <ul className="dashboard-activity-chart" aria-label="Completions over the last seven days">
          {days.map(item => <li key={item.date} title={item.date + ' · ' + item.completed + ' completed'} aria-label={item.date + ': ' + item.completed + ' completed'}>
            <span>{item.completed}</span><span className="dashboard-activity-track" aria-hidden="true"><i style={{ '--bar-value': Math.round(item.completed / max * 100) + '%' }} /></span>
            <time dateTime={item.date}>{weekday.format(new Date(item.date + 'T00:00:00Z'))}</time>
          </li>)}
        </ul>
      </>;
    }}</State>
  </section>;
}

function Revision({ study }) {
  return <section className="dashboard-panel" id="revision" aria-label="Worth revisiting">
    <PanelHeader title="Worth revisiting" icon={RotateCcw} />
    <State resource={study}>{data => data.revision.length ? <ul className="dashboard-revision">{data.revision.map(item =>
      <li key={item.enrollmentId + ':' + item.lessonId}><a href={lessonLink(item)}>{item.title}<ArrowRight size={15} aria-hidden="true" /></a>
        <small>{item.courseTitle} · {item.revision === 'NEEDS_REVISION' ? 'Needs revision' : 'Marked to revisit'}</small></li>
    )}</ul> : <p className="dashboard-empty">Mark a lesson as “Needs revision” or “Revisit” in its study notes to see it here.</p>}</State>
  </section>;
}

export default function StudentDashboard({ user }) {
  const courses = useResource(signal => load('enrollments', signal));
  const study = useResource(signal => load('study/dashboard', signal));
  const activity = useResource(signal => load('activity', signal));
  const attendance = useResource(signal => load('attendance', signal));
  const schedule = useResource(signal => {
    const now = Date.now();
    return load('calendar?' + new URLSearchParams({
      from: new Date(now).toISOString(), to: new Date(now + 14 * 86_400_000).toISOString(),
    }), signal);
  });
  const givenName = user.displayName.trim().split(/\s+/)[0];
  const search = (new URLSearchParams(location.search).get('q') ?? '').trim().slice(0, 150);
  return <div className="learner-dashboard">
    <header className="dashboard-heading"><h1>Welcome, {givenName}</h1>
      <time dateTime={new Date().toISOString()}>{new Intl.DateTimeFormat(undefined, {
        weekday: 'long', day: 'numeric', month: 'long',
      }).format(new Date())}</time>
    </header>
    <OverviewMetrics courses={courses} activity={activity} attendance={attendance} />
    <ContinueLearning study={study} courses={courses} />
    <Courses resource={courses} resume={study.data?.resume} search={search} />
    <div className="dashboard-insights"><BatchProgress courses={courses} study={study} /><Upcoming schedule={schedule} /></div>
    <div className="dashboard-insights"><Activity activity={activity} /><Revision study={study} /></div>
  </div>;
}
