import { lazy, Suspense, useRef, useState } from 'react';
import Markdown from 'react-markdown';
import { ArrowLeft, ArrowRight, Bell, BookOpen, Bookmark, ChevronDown, ChevronRight, CircleCheck, CodeXml, Download, FileText, ListChecks, LockKeyhole, NotebookPen, PanelRight, Paperclip, Play, Search, Share2, UserRound } from 'lucide-react';
import { useResource } from './use-resource';
import { Empty, Header, State } from './ui';
import { classroomApi, useAction } from './classroom-api';
import { Announcements, calendarUrl } from './engagement';
import { LessonStudy, ProtectedVideo, ResumeLesson, RevisionShelf } from './lesson-study';
import { ClassroomBrand } from './workspace';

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

const lessonTypes = {
  VIDEO: { label: 'Video', icon: Play },
  PDF: { label: 'PDF', icon: FileText },
  NOTES: { label: 'Notes', icon: NotebookPen },
  CODING_QUESTION: { label: 'Coding problem', icon: CodeXml },
  MCQ: { label: 'Quiz', icon: ListChecks },
  DATA_SCIENCE_ASSIGNMENT: { label: 'Assignment', icon: ListChecks },
};

function lessonMeta(item) {
  const { label } = lessonTypes[item.type] ?? { label: 'Lesson' };
  return item.durationSeconds > 0 ? label + ' · ' + minutes(item.durationSeconds) : label;
}

const minutes = seconds => Math.max(1, Math.round(seconds / 60)) + ' min';

const lessonTabs = [
  ['Overview', FileText], ['Resources', Paperclip], ['Notes', NotebookPen], ['Announcements', Bell],
];

function LessonTools({ enrollment, item, lessonPath, resources, isActive }) {
  const [tab, setTab] = useState('Overview');
  const description = item.description?.trim();
  const objectiveHeading = description?.match(/^#{1,6}[ 	]+(?:learning objectives|what you[’']ll learn)[ 	]*$/im);
  const intro = objectiveHeading ? description.slice(0, objectiveHeading.index).trim() : description;
  const objectives = objectiveHeading ? description.slice(objectiveHeading.index + objectiveHeading[0].length).trim() : '';
  return <section className="lesson-tools" aria-label="Lesson tools">
    <div className="lesson-tool-switcher" role="group" aria-label="Show lesson information">
      {lessonTabs.map(([name, Icon]) => <button
        key={name} type="button" aria-pressed={tab === name} aria-controls="lesson-tool-panel" onClick={() => setTab(name)}>
        <Icon size={17} aria-hidden="true" />{name}
      </button>)}
    </div>
    <div className="lesson-tool-panel" id="lesson-tool-panel">
      <div hidden={tab !== 'Notes'}>
        <LessonStudy path={lessonPath} />
        {isActive && <RevisionShelf enrollmentId={enrollment} lessonHref={id => link(enrollment, id)} />}
      </div>
      {tab === 'Overview' && <div className="lesson-overview-grid">
        <section><h2>Lesson overview</h2>
          <div className="lesson-markdown">
            {item.type === 'VIDEO' && intro ? <Markdown>{intro}</Markdown> : <p>{item.title}</p>}
          </div>
        </section>
        {item.type === 'VIDEO' && objectives && <section className="lesson-objectives"><h2>What you’ll learn</h2>
          <div className="lesson-markdown"><Markdown>{objectives}</Markdown></div>
        </section>}
      </div>}
      {tab === 'Resources' && (resources.length ? <Resources enrollment={enrollment} items={resources} /> : <p>No course resources are available.</p>)}
      {tab === 'Announcements' && (isActive ? <Announcements enrollmentId={enrollment} /> : <p>No announcements are available.</p>)}
    </div>
  </section>;
}

function CourseProgress({ done, total, compact = false }) {
  const percent = total ? Math.round(100 * done / total) : 0;
  return <div className={'lesson-course-progress' + (compact ? ' lesson-course-progress-compact' : '')}>
    {!compact && <span>{done} of {total} completed</span>}
    <strong>{percent}%{compact && ' completed'}</strong>
    <progress aria-label={compact ? 'Overall course progress' : 'Course progress'} value={done} max={Math.max(1, total)} />
  </div>;
}

function LessonHeader({ course, total, done, sidebarOpen, toggleSidebar, toggleRef, displayName }) {
  const initials = displayName?.trim().split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase();
  return <header className="student-player-header">
    <div className="lesson-player-course">
      <ClassroomBrand />
      <a className="lesson-course-back" href={link(course.id)} aria-label="Course overview"><ArrowLeft size={20} aria-hidden="true" /></a>
      <div><strong>{course.title}</strong><small>{course.name}</small></div>
    </div>
    <div className="lesson-player-actions">
      <CourseProgress done={done} total={total} compact />
      <button className="lesson-icon-button" type="button" aria-label={sidebarOpen ? 'Hide course content' : 'Show course content'}
        ref={toggleRef} title={sidebarOpen ? 'Hide course content' : 'Show course content'} aria-controls="lesson-chapters" aria-expanded={sidebarOpen} onClick={toggleSidebar}>
        <PanelRight size={18} aria-hidden="true" />
      </button>
      {sidebarOpen && <a className="lesson-sidebar-jump" href="#lesson-chapters">Course content</a>}
      <a className="lesson-icon-button" href="/app/notifications" aria-label="Notifications" title="Notifications"><Bell size={18} aria-hidden="true" /></a>
      <a className="lesson-icon-button lesson-account" href="/app/account" aria-label="Account" title="Account">
        {initials || <UserRound size={18} aria-hidden="true" />}
      </a>
    </div>
  </header>;
}

function LessonHeading({ course, module, item, number, bookmark, onBookmark, file, lessonUrl }) {
  const [feedback, setFeedback] = useState('');
  const [shareFallback, setShareFallback] = useState('');
  const { label, icon: Icon } = lessonTypes[item.type] ?? { label: 'Lesson', icon: FileText };
  async function share() {
    const address = new URL(lessonUrl, location.origin).href;
    try {
      await navigator.clipboard.writeText(address);
      setShareFallback('');
      setFeedback('Lesson link copied.');
    } catch {
      setShareFallback(address);
      setFeedback('Copy the lesson link below.');
    }
  }
  return <div className="lesson-page-heading">
    <nav className="lesson-breadcrumb" aria-label="Lesson breadcrumb">
      <a href="/app/classroom">My courses</a><ChevronRight size={14} aria-hidden="true" />
      <a href={link(course.id)}>{course.title}</a>
      {module && <><ChevronRight size={14} aria-hidden="true" /><span>{module.title}</span></>}
    </nav>
    <div className="lesson-heading-row">
      <div><h1 id="player-lesson-title">{item.title}</h1>
        <div className="lesson-type-meta">
          <span className="lesson-type-chip" data-type={item.type}><Icon size={15} aria-hidden="true" />{label}</span>
          <span>Lesson {number}</span>
          {item.durationSeconds > 0 && <span>{minutes(item.durationSeconds)}</span>}
          {item.completedAt && <span className="lesson-completed"><CircleCheck size={15} aria-hidden="true" />Completed</span>}
        </div>
      </div>
      <div className="lesson-heading-actions">
        <button type="button" className="lesson-icon-button" aria-label="Bookmark lesson in this browser" aria-pressed={bookmark}
          title="Bookmark lesson in this browser" onClick={() => setFeedback(onBookmark())}>
          <Bookmark fill={bookmark ? 'currentColor' : 'none'} size={18} aria-hidden="true" />
        </button>
        {file && <a className="lesson-icon-button" href={file} aria-label="Download lesson PDF" title="Download lesson PDF"><Download size={18} aria-hidden="true" /></a>}
        <button type="button" className="lesson-icon-button" aria-label="Copy lesson link" title="Copy lesson link" onClick={share}><Share2 size={18} aria-hidden="true" /></button>
      </div>
    </div>
    {feedback && <p className="lesson-action-feedback" role="status">{feedback}</p>}
    {shareFallback && <label className="lesson-share-fallback">Lesson link<input value={shareFallback} readOnly onFocus={event => event.target.select()} /></label>}
  </div>;
}

function MarkCovered({ path, onCovered }) {
  const action = useAction();
  return <div className="row">
    <button className="button primary" disabled={action.busy} onClick={() => action.run(async () => {
      await classroomApi(path + '/covered', { method: 'POST' });
      onCovered();
    })}>Mark as covered</button>
    {action.error && <p role="alert">{action.error}</p>}
  </div>;
}

function LessonNavigation({ enrollment, previous, next, completed }) {
  if (!previous && !next) return null;
  return <nav className="lesson-footer-nav" aria-label="Lesson navigation">
    {previous && <a className="button secondary" href={link(enrollment, previous.id)} aria-label="Previous lesson">
      <ArrowLeft size={18} aria-hidden="true" /><span>Previous: {previous.title}</span>
    </a>}
    {next && <a className="button primary lesson-next" href={link(enrollment, next.id)} aria-label="Next lesson">
      <span>{completed ? 'Continue to next lesson' : 'Next lesson'}</span><ArrowRight size={18} aria-hidden="true" />
    </a>}
  </nav>;
}

function Curriculum({ course, current, modules, total, done, search, onSearch, hidden, toggleSidebar, bookmarks, onlyBookmarks, toggleBookmarks }) {
  return <aside className="panel lesson-sidebar" id="lesson-chapters" aria-label="Chapters" hidden={hidden}>
    <div className="chapter-heading">
      <div className="chapter-heading-row">
        <h2>{current ? 'Course content' : 'Chapters'}</h2>
        {current && <button className="lesson-icon-button" type="button" aria-label="Hide curriculum pane" onClick={toggleSidebar}><PanelRight size={17} aria-hidden="true" /></button>}
      </div>
      {current ? <>
        <CourseProgress done={done} total={total} />
        <div className="lesson-curriculum-filters">
          <label className="student-player-search"><Search size={16} aria-hidden="true" />
            <input type="search" aria-label="Search content" placeholder="Find a lesson in this course…" value={search} onChange={event => onSearch(event.target.value)} />
          </label>
          <button className="lesson-icon-button" type="button" aria-pressed={onlyBookmarks} aria-label="Show bookmarked lessons"
            title="Show bookmarked lessons" onClick={toggleBookmarks}><Bookmark size={17} aria-hidden="true" /></button>
        </div>
      </> : <small>{modules.length} {modules.length === 1 ? 'chapter' : 'chapters'}</small>}
    </div>
    <div className="chapter-list" role="region" aria-label="Chapter list" tabIndex={0}>
      {modules.length ? modules.map(module => {
        const active = module.lessons.some(item => item.id === current);
        const locked = Boolean(module.reason);
        const ChapterIcon = locked ? LockKeyhole : module.completed === module.total && module.total ? CircleCheck : BookOpen;
        return <details key={module.id} className="chapter" data-current={active || undefined} data-locked={locked || undefined}
          open={!current || Boolean(search.trim()) || onlyBookmarks || active}>
          <summary>
            <ChapterIcon className="chapter-summary-icon" size={18} aria-hidden="true" />
            <div><span className="chapter-title">{module.title}</span>
              {locked && <small>{module.reason === 'RELEASE_NOT_REACHED' ? 'Opens ' + date(module.releasesAt, course.timezone) : statuses[module.state] ?? 'Locked'}</small>}
            </div>
            <small className="chapter-count" aria-label={module.completed + ' of ' + module.total + ' completed'}>{module.completed} / {module.total}</small>
            <ChevronDown size={15} className="chapter-chevron" aria-hidden="true" />
          </summary>
          <small className="chapter-dates">Release {date(module.releasesAt, course.timezone)} · Deadline {date(module.deadlineAt, course.timezone)} ({course.timezone})</small>
          <ul className="chapter-lessons">{module.lessons.map(item => {
            const Icon = !item.open ? LockKeyhole : item.completedAt ? CircleCheck : lessonTypes[item.type]?.icon ?? FileText;
            const label = <><Icon className={item.completedAt && item.open ? 'chapter-lesson-complete' : undefined} size={17} aria-hidden="true" />
              <span>{item.title}<small>{lessonMeta(item)}{!item.open && (Date.parse(item.releasesAt) > Date.now()
                ? ' · Opens ' + date(item.releasesAt, course.timezone) : ' · Locked')}</small></span>
              {bookmarks.includes(item.id) && <Bookmark className="chapter-bookmark" size={14} aria-label="Bookmarked" />}
            </>;
            return <li key={item.id}>{item.open
              ? <a className="chapter-lesson" href={link(course.id, item.id)} aria-label={item.title}
                aria-description={lessonMeta(item)} aria-current={current === item.id ? 'page' : undefined}>{label}</a>
              : <span className="chapter-lesson is-locked">{label}</span>}</li>;
          })}</ul>
        </details>;
      }) : <p>{onlyBookmarks ? 'No bookmarked lessons match.' : search.trim() ? 'No lessons match your search.' : 'No chapters available yet.'}</p>}
    </div>
  </aside>;
}

function Course({ id, lessonId, learnerId, displayName }) {
  const [search, setSearch] = useState('');
  const [sidebarOpen, setSidebarOpen] = useState(null);
  const [onlyBookmarks, setOnlyBookmarks] = useState(false);
  const toggleRef = useRef(null);
  const bookmarkKey = 'classroom:bookmarks:' + learnerId + ':' + id;
  const [bookmarks, setBookmarks] = useState(() => {
    try {
      const stored = JSON.parse(localStorage.getItem(bookmarkKey));
      return Array.isArray(stored) ? stored : [];
    } catch { return []; }
  });
  const course = useResource(signal => classroomApi('learning/enrollments/' + id, { signal }), [id]);
  const lessonPath = 'learning/enrollments/' + id + '/lessons/' + lessonId;
  const lesson = useResource(signal => lessonId
    ? classroomApi(lessonPath, { signal }) : Promise.resolve(null), [id, lessonId]);
  function toggleBookmark() {
    const saved = bookmarks.includes(lessonId);
    const next = saved ? bookmarks.filter(bookmark => bookmark !== lessonId) : [...bookmarks, lessonId];
    try {
      localStorage.setItem(bookmarkKey, JSON.stringify(next));
      setBookmarks(next);
      return saved ? 'Bookmark removed.' : 'Lesson bookmarked in this browser.';
    } catch { return 'This browser could not save the bookmark.'; }
  }
  return <State resource={course}>{data => {
    const lessons = data.modules.flatMap(module => module.lessons);
    const module = data.modules.find(module => module.lessons.some(item => item.id === lessonId));
    const current = lessons.find(item => item.id === lessonId);
    const open = lessons.filter(item => item.open);
    const position = open.findIndex(item => item.id === lessonId);
    const previous = position > 0 ? open[position - 1] : undefined;
    const next = position >= 0 ? open[position + 1] : undefined;
    const coding = current?.type === 'CODING_QUESTION';
    const showSidebar = !lessonId || (sidebarOpen ?? !coding);
    const toggleSidebar = () => {
      if (showSidebar) toggleRef.current?.focus();
      setSidebarOpen(!showSidebar);
    };
    const done = lessons.filter(item => item.completedAt).length;
    const needle = search.trim().toLowerCase();
    const chapters = data.modules.map(module => ({ ...module,
      completed: module.lessons.filter(item => item.completedAt).length,
      total: module.lessons.length,
      lessons: module.lessons.filter(item => (!onlyBookmarks || bookmarks.includes(item.id))
        && (!needle || module.title.toLowerCase().includes(needle) || item.title.toLowerCase().includes(needle))),
    })).filter(module => module.lessons.length || (!needle && !onlyBookmarks));
    return <>
      {lessonId ? <LessonHeader course={data} total={lessons.length} done={done} sidebarOpen={showSidebar}
        toggleSidebar={toggleSidebar} toggleRef={toggleRef} displayName={displayName} /> : <>
        <a className="workspace-back" href="/app/classroom"><ArrowLeft size={16} aria-hidden="true" /> Classroom</a>
        <Header title={data.title} subtitle={data.name} action={<a className="button secondary" href={calendarUrl(id)}>Batch calendar</a>} />
      </>}
      <div className={'curriculum-reader lesson-workspace' + (coding ? ' coding-course' : '') + (showSidebar ? '' : ' curriculum-collapsed')}>
        <div className="lesson-column">
          <section className="panel lesson-pane" aria-labelledby={lessonId && current ? 'player-lesson-title' : !lessonId ? 'phase-lesson' : undefined}>
            {lessonId && current && <LessonHeading course={data} module={module} item={current}
              number={lessons.findIndex(item => item.id === lessonId) + 1} bookmark={bookmarks.includes(lessonId)}
              onBookmark={toggleBookmark} lessonUrl={link(id, lessonId)}
              file={lesson.data?.canDownload ? '/api/v1/' + lessonPath + '/file' : null} />}
            {lessonId ? <State resource={lesson}>{item => item && <>
              {coding ? <Suspense fallback={<p className="lesson-reading" role="status">Loading code editor…</p>}>
                <CodingWorkspace key={lessonPath} title={item.title} description={item.description}
                  draftScope={'classroom:code:' + learnerId + ':' + id + ':' + lessonId} />
              </Suspense> : <div className="lesson-reading">
                {item.type !== 'VIDEO' && item.description && <div className="lesson-markdown"><Markdown>{item.description}</Markdown></div>}
                {item.awaitingProvider && <p>Assessment unavailable until its evaluation provider is connected.</p>}
                {item.type === 'VIDEO' && <ProtectedVideo key={lessonPath} path={lessonPath} title={item.title} />}
                {item.type === 'PDF' && item.canDownload && <p>Open the protected PDF using the download control above.</p>}
                {item.type === 'PDF' && !item.canDownload && <p>The lesson PDF is unavailable.</p>}
                {item.type === 'NOTES' && !item.description && <p>No lesson notes have been added.</p>}
              </div>}
              <LessonTools key={lessonId} enrollment={id} item={item} lessonPath={lessonPath} resources={data.resources} isActive={data.status === 'ACTIVE'} />
              {current?.restrictPrevious && !current.covered && <MarkCovered path={lessonPath} onCovered={course.reload} />}
              <LessonNavigation enrollment={id} previous={previous} next={next} completed={item.completedAt} />
            </>}</State> : <div className="student-course-overview">
              <h2 id="phase-lesson">Course Progress</h2>
              <CourseProgress total={lessons.length} done={done} />
              {open.length > 0 && <a className="button primary" href={link(id, open[0].id)}>Open first lesson <ArrowRight size={16} aria-hidden="true" /></a>}
              {data.status === 'ACTIVE' && <a className="button secondary" href="#course-library">Course Library</a>}
            </div>}
          </section>
        </div>
        <Curriculum course={data} current={lessonId} modules={chapters} total={lessons.length} done={done} hidden={!showSidebar}
          search={search} onSearch={setSearch} toggleSidebar={toggleSidebar} bookmarks={bookmarks}
          onlyBookmarks={onlyBookmarks} toggleBookmarks={() => setOnlyBookmarks(value => !value)} />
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

export default function AssignedClassroom({ learnerId, displayName }) {
  const params = new URLSearchParams(location.search);
  const id = params.get('enrollment');
  const courses = useResource(signal => id ? Promise.resolve([]) : classroomApi('learning/enrollments', { signal }), [id]);
  if (id) return <Course key={id} id={id} lessonId={params.get('lesson')} learnerId={learnerId} displayName={displayName} />;
  return <>
    <Header title="My courses" subtitle="Open an assigned course to continue learning or review your progress." />
    <section className="student-enrollments" aria-labelledby="assigned-courses">
      <div className="student-section-heading"><h2 id="assigned-courses">Assigned courses</h2></div>
      <State resource={courses}>{rows => {
        if (!rows.length) return <EnrollmentCards rows={rows} compact />;
        const active = rows.filter(row => row.status === 'ACTIVE');
        const other = rows.filter(row => row.status !== 'ACTIVE');
        return <>
          {active.length > 0 && <section className="subsection" aria-labelledby="active-courses">
            <h3 id="active-courses">Active courses</h3>
            <EnrollmentCards rows={active} compact />
          </section>}
          {other.length > 0 && <section className="subsection" aria-labelledby="other-courses">
            <h3 id="other-courses">Other courses</h3>
            <EnrollmentCards rows={other} compact />
          </section>}
        </>;
      }}</State>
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
