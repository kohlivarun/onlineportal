import { ArrowRight, BookOpen, CalendarDays, ChartNoAxesColumnIncreasing, Play, RotateCcw } from 'lucide-react';
import { courseHref } from './assigned-classroom';
import { classroomApi } from './classroom-api';
import { calendarUrl } from './engagement';
import { State } from './ui';
import { useResource } from './use-resource';
import './student-dashboard.css';

const upcomingKinds = {
  LECTURE: 'Lecture', WEBINAR: 'Webinar', TEST: 'Test', GENERAL: 'Event',
  MODULE_DEADLINE: 'Deadline', BATCH_END: 'Access ends',
};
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

function ContinueLearning({ study, courses }) {
  const firstCourse = courses.data?.find(course => course.status === 'ACTIVE');
  const resume = study.data?.resume;
  const title = resume?.title ?? firstCourse?.title;
  const target = resume ? lessonLink(resume) : firstCourse ? courseHref(firstCourse.id) : allCourses;
  return <section className="dashboard-resume" aria-labelledby="dashboard-resume-title">
    <div className="dashboard-resume-kicker"><Play size={16} aria-hidden="true" /> Continue learning</div>
    <div className="dashboard-resume-body">
      <h2 id="dashboard-resume-title">{title ?? 'Your next lesson'}</h2>
      <p>{resume ? [resume.courseTitle, resume.batchName].filter(Boolean).join(' · ')
        : firstCourse?.name ?? (courses.pending ? 'Loading your courses…' : 'Find your assigned courses and pick a lesson.')}</p>
    </div>
    <a className="button primary" href={target}>{resume ? 'Resume lesson' : firstCourse ? 'Open course' : 'Go to My courses'}
      <ArrowRight size={17} aria-hidden="true" />
    </a>
    {study.error && <button className="dashboard-resume-retry" type="button" onClick={study.reload}>Retry loading your recent lesson</button>}
  </section>;
}

function Upcoming({ schedule }) {
  return <section className="dashboard-panel dashboard-upcoming" aria-label="Coming up">
    <PanelHeader title="Coming up" icon={CalendarDays}>
      <a href={calendarUrl()}>Calendar <ArrowRight size={15} aria-hidden="true" /></a>
    </PanelHeader>
    <State resource={schedule}>{data => {
      const entries = data.entries.filter(entry => Object.hasOwn(upcomingKinds, entry.kind)).slice(0, 4);
      return entries.length ? <ul className="dashboard-events">{entries.map(entry => <li key={entry.id}>
        <time dateTime={entry.at}>{new Intl.DateTimeFormat(undefined, {
          timeZone: entry.timezone ?? data.timezone, day: 'numeric', month: 'short',
        }).format(new Date(entry.at))}</time>
        <div><strong>{entry.title}</strong><small>{upcomingKinds[entry.kind]} · {entry.courseTitle}</small></div>
      </li>)}</ul> : <p className="dashboard-empty">No sessions or deadlines in the next 14 days.</p>;
    }}</State>
  </section>;
}

function Courses({ resource, resume }) {
  return <section className="dashboard-courses" aria-label="Your courses">
    <PanelHeader title="Your courses" icon={BookOpen}>
      <a href={allCourses}>All courses <ArrowRight size={15} aria-hidden="true" /></a>
    </PanelHeader>
    <State resource={resource}>{rows => {
      const active = rows.filter(row => row.status === 'ACTIVE');
      const upcoming = rows.filter(row => row.status === 'UPCOMING');
      const recent = active.find(row => row.id === resume?.enrollmentId);
      const ordered = recent ? [recent, ...active.filter(row => row.id !== recent.id), ...upcoming] : [...active, ...upcoming];
      if (!ordered.length) return <p className="dashboard-panel dashboard-empty">No active or upcoming courses. Visit My courses to see your enrollment history.</p>;
      return <ul className="dashboard-course-list">{ordered.slice(0, 4).map(row => <li className="dashboard-panel dashboard-course" key={row.id}>
        <span className="dashboard-course-icon" aria-hidden="true"><BookOpen size={20} /></span>
        <div><h3><a href={courseHref(row.id)}>{row.title} <ArrowRight size={15} aria-hidden="true" /></a></h3>
          <p>{row.name}{row.status === 'UPCOMING' && <> · Starts <time dateTime={row.startsAt}>{shortDate.format(new Date(row.startsAt))}</time></>}</p></div>
        <div className="dashboard-course-progress">
          <progress aria-label={row.title + ' progress'} value={row.completedLessons} max={Math.max(1, row.totalLessons)} />
          <small>{displayCount(row.completedLessons)} of {displayCount(row.totalLessons)} lessons completed</small>
        </div>
      </li>)}</ul>;
    }}</State>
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
  return <section className="dashboard-panel" aria-label="Worth revisiting">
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
  const schedule = useResource(signal => {
    const now = Date.now();
    return load('calendar?' + new URLSearchParams({
      from: new Date(now).toISOString(), to: new Date(now + 14 * 86_400_000).toISOString(),
    }), signal);
  });
  const givenName = user.displayName.trim().split(/\s+/)[0];
  return <div className="learner-dashboard">
    <header className="dashboard-heading"><h1>Welcome, {givenName}</h1>
      <time dateTime={new Date().toISOString()}>{new Intl.DateTimeFormat(undefined, {
        weekday: 'long', day: 'numeric', month: 'long',
      }).format(new Date())}</time>
    </header>
    <div className="dashboard-lead"><ContinueLearning study={study} courses={courses} /><Upcoming schedule={schedule} /></div>
    <Courses resource={courses} resume={study.data?.resume} />
    <div className="dashboard-insights"><Activity activity={activity} /><Revision study={study} /></div>
  </div>;
}
