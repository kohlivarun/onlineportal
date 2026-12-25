import { lazy, Suspense, useState } from 'react';
import Markdown from 'react-markdown';
import { ArrowLeft, ArrowRight, BookOpen, ChevronLeft, ChevronRight, CircleCheck, FileText, LockKeyhole, Play, Search } from 'lucide-react';
import { useResource } from './use-resource';
import { Empty, Header, State } from './ui';
import { classroomApi } from './classroom-api';
import { Announcements, calendarUrl } from './engagement';
import { LessonStudy, ProtectedVideo, ResumeLesson, RevisionShelf } from './lesson-study';

const CodingWorkspace = lazy(() => import('./coding-workspace'));

const statuses = {
  ACTIVE: 'Active', ENDED: 'Ended', REVOKED: 'Access revoked', UPCOMING: 'Upcoming',
  LOCKED: 'Locked by a prerequisite', OVERDUE: 'Deadline missed',
  AVAILABLE: 'Available', IN_PROGRESS: 'In progress', COMPLETED_ON_TIME: 'Completed on time',
};

const date = (value, timeZone) => new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium', timeStyle: 'short', ...(timeZone && { timeZone }),
}).format(new Date(value));

export const courseHref = (id, lesson) => '/app/classroom?' + new URLSearchParams({ enrollment: id, ...(lesson && { lesson }) });
const link = courseHref;

function Resources({ enrollment, items }) {
  const [resource, setResource] = useState(null);
  const [pending, setPending] = useState(false);
  async function lookUp(item) {
    setPending(true);
    setResource(null);
    try { setResource(await classroomApi('learning/enrollments/' + enrollment + '/resources/' + item.id)); }
    catch (error) { setResource({ error: error.message }); }
    finally { setPending(false); }
  }
  if (!items.length) return null;
  return <section className="panel subsection">
    <h2>Course resources</h2>
    <ul className="notes">{items.map(item => <li key={item.id}>
      <button className="button secondary" onClick={() => lookUp(item)} disabled={pending}>{item.title}</button>
    </li>)}</ul>
    {resource?.url && (resource.download ?
      <a href={resource.url}>Download {resource.title}</a> :
      <a href={resource.url} target="_blank" rel="noreferrer">Open {resource.title}</a>)}
    {resource?.error && <p role="alert" className="error-text">{resource.error}</p>}
  </section>;
}

function LessonTools({ enrollment, item, lessonPath, resources, isActive }) {
  const [tab, setTab] = useState('Notes');
  return <section className="panel lesson-tools" aria-label="Lesson tools">
    <div className="lesson-tool-switcher" role="group" aria-label="Show lesson information">
      {['Overview', 'Notes', 'Resources', 'Announcements'].map(name => <button
        key={name} type="button" aria-pressed={tab === name} aria-controls="lesson-tool-panel" onClick={() => setTab(name)}>{name}</button>)}
    </div>
    <div className="lesson-tool-panel" id="lesson-tool-panel">
      <div hidden={tab !== 'Notes'}>
        <LessonStudy path={lessonPath} />
        {isActive && <RevisionShelf enrollmentId={enrollment} lessonHref={id => link(enrollment, id)} />}
      </div>
      {tab === 'Overview' && <section><h2>Lesson overview</h2>
        <div className="lesson-markdown">{item.type === 'VIDEO' && item.description ? <Markdown>{item.description}</Markdown> : <p>{item.title}</p>}</div>
      </section>}
      {tab === 'Resources' && (resources.length ? <Resources enrollment={enrollment} items={resources} /> : <p>No course resources are available.</p>)}
      {tab === 'Announcements' && (isActive ? <Announcements enrollmentId={enrollment} /> : <p>No announcements are available.</p>)}
    </div>
  </section>;
}

function Course({ id, lessonId, learnerId }) {
  const [search, setSearch] = useState('');
  const [showChapters, setShowChapters] = useState(false);
  const course = useResource(signal => classroomApi('learning/enrollments/' + id, { signal }), [id]);
  const lessonPath = 'learning/enrollments/' + id + '/lessons/' + lessonId;
  const lesson = useResource(signal => lessonId
    ? classroomApi(lessonPath, { signal }) : Promise.resolve(null), [id, lessonId]);
  return <State resource={course}>{data => {
    const open = data.modules.flatMap(module => module.lessons).filter(item => item.open);
    const position = open.findIndex(item => item.id === lessonId);
    const previous = position > 0 ? open[position - 1] : undefined;
    const next = position >= 0 ? open[position + 1] : undefined;
    const coding = position >= 0 && open[position].type === 'CODING_QUESTION';
    const navigation = (previous || next) ? <nav className={coding ? 'coding-lesson-navigation' : 'lesson-arrows'} aria-label="Lesson navigation">
      {previous && <a className="lesson-arrow previous" href={link(id, previous.id)} aria-label="Previous lesson" title={previous.title}><ChevronLeft size={22} aria-hidden="true" /></a>}
      {next && <a className="lesson-arrow next" href={link(id, next.id)} aria-label="Next lesson" title={next.title}><ChevronRight size={22} aria-hidden="true" /></a>}
    </nav> : null;
    const lessons = data.modules.flatMap(module => module.lessons);
    const done = lessons.filter(item => item.completedAt).length;
    const percent = lessons.length ? Math.round(100 * done / lessons.length) : 0;
    const needle = search.trim().toLowerCase();
    const chapters = needle ? data.modules.map(module => ({ ...module,
      lessons: module.lessons.filter(item => item.title.toLowerCase().includes(needle)),
    })).filter(module => module.lessons.length) : data.modules;
    return <>
      {coding ? <header className="student-player-header coding-course-header">
        <div className="coding-breadcrumb">
          <a className="workspace-back" href={link(id)}><ArrowLeft size={16} aria-hidden="true" /> Course overview</a>
          <span aria-hidden="true">/</span>
          <h1 id="player-lesson-title">{data.title}</h1>
        </div>
        <button type="button" className="button secondary" aria-controls="lesson-chapters" aria-expanded={showChapters}
          onClick={() => setShowChapters(value => !value)}><BookOpen size={16} aria-hidden="true" /> Course content</button>
        {navigation}
      </header> : lessonId ? <header className="student-player-header">
        <h1 id="player-lesson-title">{lesson.data?.title ?? data.title}</h1>
        <label className="student-player-search"><Search size={17} aria-hidden="true" /><input type="search" aria-label="Search content" placeholder="Search content" value={search} onChange={event => { setSearch(event.target.value); }} /></label>
        <div className="workspace-course-progress"><span>Course progress</span><strong>{percent}%</strong>
          <progress aria-label="Course progress" value={percent} max="100" />
        </div>
        <a className="button secondary" href={link(id)}>Course overview</a>
        <a className="student-player-chapters" href="#lesson-chapters">Course content</a>
      </header> : <>
        <a className="workspace-back" href="/app/classroom"><ArrowLeft size={16} aria-hidden="true" /> Classroom</a>
        <Header title={data.title} subtitle={data.name} action={<a className="button secondary" href={calendarUrl(id)}>Batch calendar</a>} />
      </>}
      <div className={'curriculum-reader lesson-workspace' + (coding ? ' coding-course' : '')}>
        <div className="lesson-column">
          <section className="panel lesson-pane" aria-labelledby={lessonId ? 'player-lesson-title' : 'phase-lesson'}>
            {lessonId ? <State resource={lesson}>{item => item && (coding ? <Suspense fallback={<p role="status">Loading code editor…</p>}>
              <CodingWorkspace key={lessonPath} title={item.title} description={item.description}
                draftScope={'classroom:code:' + learnerId + ':' + id + ':' + lessonId} />
            </Suspense> : <div className="lesson-reading">
              {item.type !== 'VIDEO' && <div className="lesson-markdown"><Markdown>{item.description}</Markdown></div>}
              {item.awaitingProvider && <p>Assessment unavailable until its evaluation provider is connected.</p>}
              {item.type === 'VIDEO' && <ProtectedVideo key={lessonPath} path={lessonPath} title={item.title} />}
              {item.type === 'PDF' && item.canDownload && <p><a href={'/api/v1/' + lessonPath + '/file'}>Download lesson PDF</a></p>}
              {item.type === 'PDF' && !item.canDownload && <p>The lesson PDF is unavailable.</p>}
              {navigation}
            </div>)}</State> : <div className="student-course-overview">
              <h2 id="phase-lesson">Course Progress</h2>
              <div className="workspace-course-progress"><span>Lessons completed</span><strong>{percent}%</strong>
                <progress aria-label="Course progress" value={percent} max="100" />
              </div>
              <p>{lessons.length ? `${done} of ${lessons.length} lessons completed` : 'No lessons available yet'}</p>
              {open.length > 0 && <a className="button primary" href={link(id, open[0].id)}>Open first lesson <ArrowRight size={16} aria-hidden="true" /></a>}
              {data.status === 'ACTIVE' && <a className="button secondary" href="#course-library">Course Library</a>}
            </div>}
          </section>
          {lesson.data && <LessonTools key={lessonId} enrollment={id} item={lesson.data} lessonPath={lessonPath} resources={data.resources} isActive={data.status === 'ACTIVE'} />}
        </div>
        <aside className="panel lesson-sidebar" id="lesson-chapters" aria-label="Chapters" hidden={coding && !showChapters}>
          <div className="chapter-heading"><h2>{lessonId ? 'Course content' : 'Chapters'}</h2><small>{data.modules.length} {data.modules.length === 1 ? 'chapter' : 'chapters'}</small></div>
          {coding && <label className="student-player-search coding-course-search">
            <Search size={17} aria-hidden="true" />
            <input type="search" aria-label="Search content" placeholder="Search content" value={search} onChange={event => setSearch(event.target.value)} />
          </label>}
          <div className="chapter-list" role="region" aria-label="Chapter list" tabIndex={0}>{chapters.length ? chapters.map(module => <details key={module.id} className="chapter"
            open={!lessonId || Boolean(needle) || module.lessons.some(item => item.id === lessonId)}>
            <summary><span className="chapter-title">{module.title}</span>
              <small>{statuses[module.state]} · {module.doneCount}/{module.requiredCount} required</small></summary>
            <small className="chapter-dates">Release {date(module.releasesAt, data.timezone)} · Deadline {date(module.deadlineAt, data.timezone)} ({data.timezone})</small>
            <ul className="chapter-lessons">{module.lessons.map(item => {
              const Icon = !item.open ? LockKeyhole : item.completedAt ? CircleCheck : item.type === 'VIDEO' ? Play : FileText;
              return <li key={item.id}>
                {item.open ? <a className="chapter-lesson" href={link(id, item.id)} aria-current={lessonId === item.id ? 'page' : undefined}><Icon size={16} aria-hidden="true" />{item.title}</a> :
                  <span className="chapter-lesson is-locked"><Icon size={16} aria-hidden="true" />{item.title} · Locked</span>}
              </li>;
            })}</ul>
          </details>) : <p>{needle ? 'No lessons match your search.' : 'No chapters available yet.'}</p>}</div>
        </aside>
      </div>
      {!lessonId && data.status === 'ACTIVE' && <div id="course-library" className="student-course-library">
        <h2>Course Library</h2>
        <ResumeLesson enrollmentId={id} lessonHref={item => link(id, item)} />
        <Announcements enrollmentId={id} />
        <RevisionShelf enrollmentId={id} lessonHref={item => link(id, item)} />
      </div>}
      {!lessonId && <Resources enrollment={id} items={data.resources} />}
    </>;
  }}</State>;
}

export default function AssignedClassroom({ learnerId }) {
  const params = new URLSearchParams(location.search);
  const id = params.get('enrollment');
  const courses = useResource(signal => id ? Promise.resolve([]) : classroomApi('learning/enrollments', { signal }), [id]);
  if (id) return <Course id={id} lessonId={params.get('lesson')} learnerId={learnerId} />;
  return <>
    <Header title="My courses" subtitle="Open an assigned course to continue learning or review your progress." />
    <section className="student-enrollments" aria-labelledby="assigned-courses">
      <div className="student-section-heading"><h2 id="assigned-courses">Assigned courses</h2></div>
      <State resource={courses}>{rows => <EnrollmentCards rows={rows} compact />}</State>
    </section>
  </>;
}

export function EnrollmentCards({ rows, compact = false }) {
  return rows.length ? <ul className="workspace-course-grid">
    {rows.map(row => {
      const percent = row.totalLessons > 0 ? Math.round(100 * row.completedLessons / row.totalLessons) : 0;
      return <li key={row.id} className="panel workspace-course-card">
        <div className="workspace-course-card-top">
          <span className="workspace-course-icon"><BookOpen size={22} aria-hidden="true" /></span>
          <div><h3>{row.title}</h3><p>{row.name}</p></div>
          {row.status !== 'ACTIVE' && <span className="workspace-course-status" data-status={row.status}>{statuses[row.status]}</span>}
        </div>
        {!compact && <small>{date(row.startsAt)} – {date(row.endsAt)}</small>}
        <div className="workspace-course-progress"><span>Progress</span><strong>{percent}%</strong>
          <progress aria-label="Course progress" value={percent} max="100" />
        </div>
        {['ACTIVE', 'UPCOMING'].includes(row.status) && <a className="button primary" href={link(row.id)}>Open course <ArrowRight size={16} aria-hidden="true" /></a>}
      </li>;
    })}
  </ul> : <Empty>Your assigned courses will appear here.</Empty>;
}
