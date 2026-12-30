import VideoLessonPicker from './video-lesson-picker';
import { Pencil } from 'lucide-react';
import CourseContentHistory, { ContentOutline } from './course-content-history';
import { useRef, useState } from 'react';
import { useResource } from './use-resource';
import { Empty, Header, State } from './ui';
import { classroomApi, useAction } from './classroom-api';

const request = (path, options) => classroomApi('admin/curriculum/' + path, options);
const lessonTypes = ['NOTES', 'VIDEO', 'PDF', 'CODING_QUESTION', 'MCQ', 'WEB_ASSIGNMENT', 'DATA_SCIENCE_ASSIGNMENT'];
const pendingAssessment = type => ['CODING_QUESTION', 'MCQ'].includes(type);
const name = value => value.toLowerCase().replaceAll('_', ' ');
const utc = value => new Date(value + 'Z').toISOString();

function editItem(list, index, patch) {
  return list.map((item, at) => at === index ? { ...item, ...patch } : item);
}

function changeOrder(list, index, delta) {
  const result = [...list];
  [result[index], result[index + delta]] = [result[index + delta], result[index]];
  return result;
}

function OrderButtons({ list, index, update }) {
  return <div className="row">
    <button type="button" className="button secondary" disabled={!index} onClick={() => update(changeOrder(list, index, -1))}>Move up</button>
    <button type="button" className="button secondary" disabled={index === list.length - 1} onClick={() => update(changeOrder(list, index, 1))}>Move down</button>
    <button type="button" className="button secondary" onClick={() => update(list.filter((_, at) => at !== index))}>Remove</button>
  </div>;
}

function DraftName({ label, title, onChange }) {
  const field = useRef(null);
  return <div className="row">
    <label>{label}<input ref={field} required maxLength={180} value={title}
      onChange={event => onChange(event.target.value)} /></label>
    <button type="button" className="button secondary content-name-edit" aria-label={'Edit ' + label.toLowerCase()}
      onClick={() => { field.current?.focus(); field.current?.select(); }}><Pencil size={15} aria-hidden="true" /></button>
  </div>;
}

export function LessonEditor({ lesson, index, update, view }) {
  return <>
    <DraftName label={'Lesson ' + (index + 1) + ' title'} title={lesson.title} onChange={title => update({ title })} />
    {view && <p className="admin-pill">{lesson.type === 'MCQ' ? 'MCQ quiz' : lesson.type === 'CODING_QUESTION'
      ? view === 'tests' ? 'Coding round' : 'Coding assignment' : name(lesson.type)}</p>}
    {!view && <label>Type<select value={lesson.type} onChange={event => update({
      type: event.target.value, durationSeconds: null, ...(pendingAssessment(event.target.value) && { required: false }),
    })}>{lessonTypes.map(type => <option key={type} value={type}>{name(type)}</option>)}</select></label>}
    <label>Lesson text<textarea maxLength="4000" value={lesson.description} onChange={event => update({ description: event.target.value })} /></label>
    {lesson.type === 'VIDEO' && <VideoLessonPicker reference={lesson.assetRef || ''} update={update} />}
    {lesson.type === 'PDF' && <label>Private PDF object key
      <input maxLength="400" value={lesson.assetRef || ''} onChange={event => update({ assetRef: event.target.value })} />
    </label>}
    {view !== 'assignments' && ['VIDEO', 'MCQ', 'CODING_QUESTION'].includes(lesson.type) && <label>{lesson.type === 'VIDEO' ? 'Video duration in seconds' : lesson.type === 'MCQ' ? 'Quiz duration in seconds' : 'Coding round duration in seconds (leave blank for an untimed assignment)'}<input type="number" min="1" max="28800" step="1" required={view === 'tests'}
      value={lesson.durationSeconds ?? ''} onChange={event => update({ durationSeconds: event.target.value ? Number(event.target.value) : null })} /></label>}
    <label><input type="checkbox" disabled={pendingAssessment(lesson.type)} checked={lesson.required}
      onChange={event => update({ required: event.target.checked })} /> Required for progression</label>
  </>;
}

function Draft({ version, reload, view }) {
  const action = useAction();
  const [draft, setDraft] = useState(() => ({
    revision: version.revision, title: version.title, description: version.description,
    modules: version.modules.map(module => ({
      key: module.id, title: module.title,
      lessons: module.lessons.map(({ id, title, description, type, required, assetRef, durationSeconds }) =>
        ({ key: id, title, description, type, required, assetRef, durationSeconds, visible: matchesView({ type, durationSeconds }, view) })),
    })),
    resources: version.resources.map(({ id, title, type, reference }) => ({ key: id, title, type, reference })),
  }));
  const setModules = modules => setDraft({ ...draft, modules });
  const setResources = resources => setDraft({ ...draft, resources });
  const addModule = () => setModules([...draft.modules, { key: crypto.randomUUID(), title: '', lessons: [] }]);
  const addResource = () => setResources([...draft.resources, {
    key: crypto.randomUUID(), title: '', type: 'LINK', reference: '',
  }]);

  async function submit(event) {
    event.preventDefault();
    const publish = event.nativeEvent.submitter?.value === 'publish';
    await action.run(async () => {
      const saved = await request('versions/' + version.id, { method: 'PUT', body: {
        ...draft,
        modules: draft.modules.map(({ title, lessons }) => ({
          title, lessons: lessons.map(({ key: _key, visible: _visible, assetRef, durationSeconds, ...lesson }) => ({
            ...lesson, assetRef: assetRef || undefined, durationSeconds: ['VIDEO', 'MCQ', 'CODING_QUESTION'].includes(lesson.type) ? durationSeconds ?? undefined : undefined,
          })),
        })),
        resources: draft.resources.map(({ key: _key, ...resource }) => resource),
      } });
      setDraft(previous => ({ ...previous, revision: saved.revision }));
      if (publish) await request('versions/' + version.id + '/publish', { method: 'POST', body: { revision: saved.revision } });
      reload();
    });
  }

  const assessmentView = view === 'tests' || view === 'assignments';
  const newItems = view === 'tests'
    ? [['Add MCQ quiz', 'MCQ', 900], ['Add coding round', 'CODING_QUESTION', 1800]]
    : view === 'assignments'
      ? [['Add coding assignment', 'CODING_QUESTION'], ['Add data science assignment', 'DATA_SCIENCE_ASSIGNMENT'], ['Add web assignment', 'WEB_ASSIGNMENT']]
      : [['Add lesson', 'NOTES']];
  return <form className="stack curriculum-editor" onSubmit={submit}>
    {view === 'content' && <div className="admin-content-entry admin-panel-spacing">
      <div className="admin-section-heading"><h3>Edit course content</h3><span className="admin-pill">Draft</span></div>
      <p>Add sections and organize lessons within each section.</p>
      <div className="admin-editor-actions">
        <button type="button" className="button primary" onClick={addModule}>Add section</button>
        {draft.modules.length > 0 && <label>Jump to a section<select value="" onChange={event => {
          const target = document.getElementById(event.target.value);
          target?.focus();
        }}><option value="">Choose a section</option>
          {draft.modules.map((module, index) => <option key={module.key} value={'module-' + module.key}>
            {module.title || 'Section ' + (index + 1)}</option>)}</select></label>}
      </div>
    </div>}
    <label>Course title<input required maxLength="180" value={draft.title} onChange={event => setDraft({ ...draft, title: event.target.value })} /></label>
    <label>Description<textarea maxLength="4000" value={draft.description} onChange={event => setDraft({ ...draft, description: event.target.value })} /></label>
    {draft.modules.map((module, index) => {
      const update = patch => setModules(editItem(draft.modules, index, patch));
      return <fieldset className="stack" key={module.key} id={'module-' + module.key} tabIndex={-1}>
        <legend>Section {index + 1}</legend>
        <DraftName label="Section title" title={module.title} onChange={title => update({ title })} />
        <OrderButtons list={draft.modules} index={index} update={setModules} />
        {module.lessons.map((lesson, at) => {
          if (assessmentView && !lesson.visible) return null;
          return <fieldset className="stack" key={lesson.key}>
          <legend>Lesson {at + 1}</legend>
          <LessonEditor view={assessmentView ? view : null} lesson={lesson} index={at} update={patch => update({ lessons: editItem(module.lessons, at, patch) })} />
          <OrderButtons list={module.lessons} index={at} update={lessons => update({ lessons })} />
        </fieldset>;
        })}
        <div className="admin-editor-actions">{newItems.map(([label, type, durationSeconds]) =>
          <button key={label} type="button" className="button secondary" onClick={() => update({ lessons: [...module.lessons, {
            key: crypto.randomUUID(), title: '', type, durationSeconds, visible: true, description: '', required: false,
          }] })}>{label}</button>)}</div>
      </fieldset>;
    })}
    {view !== 'content' && <button type="button" className="button secondary" onClick={addModule}>Add section</button>}
    {!assessmentView && <details className="admin-content-entry">
      <summary>Supplementary course resources</summary>
      <p>Optional files and links shared across the course. Add scheduled learning material as a lesson in a section.</p>
    {draft.resources.map((resource, index) => {
      const update = patch => setResources(editItem(draft.resources, index, patch));
      return <fieldset key={resource.key} className="stack">
        <legend>Resource {index + 1}</legend>
        <label>Title<input required maxLength="180" value={resource.title} onChange={event => update({ title: event.target.value })} /></label>
        <label>Type<select value={resource.type} onChange={event => update({ type: event.target.value })}>
          {['LINK', 'YOUTUBE', 'PDF', 'ZIP', 'VDOCIPHER'].map(type => <option key={type} value={type}>{name(type)}</option>)}</select></label>
        <label>Link or private reference<input required maxLength="2048" value={resource.reference} onChange={event => update({ reference: event.target.value })} /></label>
        <OrderButtons list={draft.resources} index={index} update={setResources} />
      </fieldset>;
    })}
      <button type="button" className="button secondary" onClick={addResource}>Add supplementary resource</button>
    </details>}
    {action.error && <p role="alert" className="error-text">{action.error}</p>}
    <div className="row">
      <button className="button secondary" value="save" disabled={action.busy}>Save draft</button>
      <button className="button primary" value="publish" disabled={action.busy}>Save and publish</button>
    </div>
  </form>;
}

function BatchForm({ version, onCreate }) {
  const action = useAction();
  async function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    await action.run(async () => {
      await request('batches', { method: 'POST', body: {
        versionId: version.id, name: form.get('name'), timezone: form.get('timezone'), delivery: form.get('delivery'),
        startsAt: utc(form.get('startsAt')), endsAt: utc(form.get('endsAt')),
        modules: version.modules.map(module => ({
          moduleId: module.id, releasesAt: utc(form.get(module.id + '-release')), deadlineAt: utc(form.get(module.id + '-deadline')),
          lessons: module.lessons.flatMap(lesson => form.get(lesson.id)
            ? [{ lessonId: lesson.id, releasesAt: utc(form.get(lesson.id)) }] : []),
        })),
      } });
      onCreate();
      event.target.reset();
    });
  }
  return <form className="stack curriculum-editor" onSubmit={submit}>
    <h3>Schedule a batch</h3>
    <label>Batch name<input name="name" maxLength="180" required /></label>
    <label>Delivery type<select name="delivery" defaultValue="ONLINE"><option value="ONLINE">Online</option><option value="LIVE">Live</option><option value="CLASSROOM">Classroom</option></select></label>
    <label>Display timezone<input name="timezone" defaultValue="Asia/Kolkata" required /></label>
    <label>Batch start (UTC)<input type="datetime-local" name="startsAt" required /></label>
    <label>Batch end (UTC)<input type="datetime-local" name="endsAt" required /></label>
    {version.modules.map(module => <fieldset key={module.id} className="stack">
      <legend>{module.title}</legend>
      <label>Section start (UTC)<input type="datetime-local" name={module.id + '-release'} required /></label>
      <label>Section end (UTC)<input type="datetime-local" name={module.id + '-deadline'} required /></label>
      <details><summary>Individual lesson releases</summary>{module.lessons.map(lesson => <label key={lesson.id}>{lesson.title} (UTC)
        <input type="datetime-local" name={lesson.id} /></label>)}</details>
    </fieldset>)}
    {action.error && <p className="error-text" role="alert">{action.error}</p>}
    <button className="button primary align-start" disabled={action.busy}>Create batch</button>
  </form>;
}

export function LearnerProgress({ enrollmentId, showSummary = false }) {
  const data = useResource(signal => request('enrollments/' + enrollmentId + '/progress', { signal }), [enrollmentId]);
  const action = useAction();
  return <State resource={data}>{progress => <>
    {showSummary && <p>{progress.modules.reduce((sum, section) => sum + section.doneCount, 0)} of {
      progress.modules.reduce((sum, section) => sum + section.requiredCount, 0)} required lessons completed</p>}
    {progress.modules.map(module => <section key={module.id} className="subsection">
      <h4>{module.title}</h4>
      <p>{name(module.state)} · {module.doneCount}/{module.requiredCount} required</p>
      <ul className="notes">{module.lessons.map(lesson => <li key={lesson.id}>
        {lesson.title} {lesson.completedAt ? '· Reviewed' : ''}
        {lesson.open && !lesson.completedAt && !lesson.awaitingProvider &&
          <button type="button" className="button secondary" disabled={action.busy} onClick={() => action.run(async () => {
            await request('enrollments/' + enrollmentId + '/lessons/' + lesson.id + '/review', { method: 'POST', body: {} });
            data.reload();
          })}>Record completed</button>}
      </li>)}</ul>
    </section>)}
    {action.error && <p className="error-text" role="alert">{action.error}</p>}
  </>}</State>;
}

function BatchLearners({ id }) {
  const batch = useResource(signal => request('batches/' + id + '/enrollments', { signal }), [id]);
  const action = useAction();
  const [review, setReview] = useState('');
  return <State resource={batch}>{data => <>
    <form className="stack" onSubmit={event => {
      event.preventDefault();
      const form = event.currentTarget;
      const learner = new FormData(form).get('learner');
      action.run(async () => {
        await request('batches/' + id + '/enrollments', { method: 'POST', body: { learner } });
        form.reset();
        batch.reload();
      });
    }}>
      <label>Learner OneAuth ID, Classroom ID, or email<input name="learner" maxLength="254" required /></label>
      <button className="button primary align-start" disabled={action.busy}>Grant access</button>
    </form>
    <ul className="notes">{data.learners.map(enrollment => <li key={enrollment.id}>
      <p>{enrollment.user.displayName} {enrollment.revokedAt && '· Revoked'}</p>
      <div className="row">
        <button className="button secondary" onClick={() => setReview(review === enrollment.id ? '' : enrollment.id)}>View progress</button>
        {!enrollment.revokedAt && <button className="button secondary" disabled={action.busy}
          onClick={() => action.run(async () => {
            await request('enrollments/' + enrollment.id + '/revoke', { method: 'POST' });
            batch.reload();
          })}>Revoke access</button>}
      </div>
      {review === enrollment.id && <LearnerProgress enrollmentId={enrollment.id} />}
    </li>)}</ul>
    {action.error && <p className="error-text" role="alert">{action.error}</p>}
  </>}</State>;
}

function BatchSchedule({ id, refreshBatches }) {
  const schedule = useResource(signal => request('batches/' + id + '/schedule', { signal }), [id]);
  const action = useAction();
  const [message, setMessage] = useState('');
  const local = value => value?.slice(0, 16);
  function change(event, endpoint, method, format) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    setMessage('');
    void action.run(async () => {
      await request(endpoint, { method, body: format(fields) });
      setMessage('Schedule saved.');
      schedule.reload();
      refreshBatches();
    });
  }
  return <>
    {action.error && <p role="alert">{action.error}</p>}
    {message && <p role="status">{message}</p>}
    <State resource={schedule}>{data => <>
      <form className="stack" onSubmit={event => change(event, 'batches/' + id, 'PATCH', fields => ({
        name: fields.name, startsAt: utc(fields.startsAt), endsAt: utc(fields.endsAt),
      }))}>
        <label>Batch name<input name="name" required defaultValue={data.name} maxLength={180} /></label>
        <label>Batch start (UTC)<input name="startsAt" type="datetime-local" required defaultValue={local(data.startsAt)} /></label>
        <label>Batch end (UTC)<input name="endsAt" type="datetime-local" required defaultValue={local(data.endsAt)} /></label>
        <button className="button primary align-start" disabled={action.busy}>Save batch dates</button>
      </form>
      {data.modules.map(module => <details className="subsection" key={module.id}>
        <summary>{module.module.title} · {module.lessons.length} lessons</summary>
        {module.lessons.map(item => <form className="row" key={item.id} onSubmit={event => change(
          event, 'batches/' + id + '/lessons/' + item.id + '/release', 'PUT', fields => ({ releasesAt: utc(fields.release) }),
        )}>
          <label>{item.lesson.title} release (UTC)<input name="release" type="datetime-local" required defaultValue={local(item.releasesAt)} /></label>
          <button className="button secondary" disabled={action.busy}>Save release</button>
        </form>)}
      </details>)}
    </>}</State>
  </>;
}

const curriculumViews = {
  courses: ['Courses', 'Create courses, manage versions, and publish curriculum.'],
  batches: ['Batches', 'Schedule delivery, adjust release dates, and manage learner access.'],
  content: ['Course content', 'Organize sections and lessons. Lessons can be videos, PDFs, notes, quizzes, coding problems, or assignments.'],
  tests: ['Tests & quizzes', 'Author timed MCQ quizzes and coding rounds in a course draft.'],
  assignments: ['Assignments', 'Author untimed coding, web, and data science assignments in a course draft.'],
};
function matchesView(lesson, view) {
  if (view === 'tests') return lesson.type === 'MCQ' || (lesson.type === 'CODING_QUESTION' && Boolean(lesson.durationSeconds));
  if (view === 'assignments') return ['DATA_SCIENCE_ASSIGNMENT', 'WEB_ASSIGNMENT'].includes(lesson.type) ||
    (lesson.type === 'CODING_QUESTION' && !lesson.durationSeconds);
  return true;
}

export default function CurriculumAdmin({ view = 'courses' }) {
  const [title, subtitle] = curriculumViews[view];
  const assessmentView = view === 'tests' || view === 'assignments';
  const staff = useResource(signal => classroomApi('admin/session', { signal }));
  const courses = useResource(signal => request('courses', { signal }));
  const batches = useResource(signal => view === 'batches' ? request('batches', { signal }) : Promise.resolve([]), [view]);
  const [selected, setSelected] = useState(() => new URLSearchParams(location.search).get('version') ?? '');
  const [batch, setBatch] = useState('');
  const version = useResource(signal => selected ? request('versions/' + selected, { signal }) : Promise.resolve(null), [selected]);
  const action = useAction();
  const master = staff.data?.role === 'SUPER_ADMIN';
  function refresh() { version.reload(); courses.reload(); }
  function editPublished(item) {
    action.run(async () => {
      const course = courses.data?.find(row => row.id === item.courseId);
      const existing = course?.versions.find(row => !row.publishedAt);
      const draft = existing ?? await request('courses/' + item.courseId + '/versions', { method: 'POST' });
      setSelected(draft.id);
      courses.reload();
    });
  }
  return <>
    <Header title={title} subtitle={subtitle} />
    <State resource={staff}>{() => <>
      {assessmentView && <p className="admin-editor-note">{view === 'tests'
        ? 'Set a duration for each quiz or coding round. Batch dates are managed under Batches.'
        : 'Set release times under Batches. Assignments have no per-attempt timer.'}</p>}
      <section className="panel admin-panel-spacing subsection">
        <h2>{view === 'batches' ? 'Schedule a new batch' : 'Course versions'}</h2>
        {master && view === 'courses' && <details className="admin-content-entry"><summary>Create course</summary><form className="stack" onSubmit={event => {
          event.preventDefault();
          const data = Object.fromEntries(new FormData(event.currentTarget));
          action.run(async () => {
            const created = await request('courses', { method: 'POST', body: data });
            setSelected(created.versions[0].id);
            courses.reload();
          });
        }}>
          <label>Course slug<input name="slug" required pattern="[a-z0-9]+(-[a-z0-9]+)*" maxLength="100" /></label>
          <label>Title<input name="title" required maxLength="180" /></label>
          <label>Description<textarea name="description" maxLength="4000" /></label>
          <button className="button primary align-start" disabled={action.busy}>Create course</button>
        </form></details>}
        <State resource={courses}>{rows => rows.length ? <label>Course version<select value={selected} onChange={event => setSelected(event.target.value)}>
          <option value="">Select a course version</option>
          {rows.flatMap(course => course.versions.map(item => <option key={item.id} value={item.id}>
            {item.title} · v{item.number} {item.publishedAt ? '· ' + new Date(item.publishedAt).toLocaleDateString() : ''} {item.archivedAt ? '(archived)' : item.publishedAt ? '' : '(draft)'}
          </option>))}
        </select></label> : <Empty>No courses yet.</Empty>}</State>
        <State resource={version}>{item => item?.id === selected && item ? <>
          {view === 'content' && <CourseContentHistory key={item.id} version={item} />}
          {view === 'content' && item.publishedAt && <div className="admin-content-entry admin-panel-spacing">
            <div className="admin-section-heading">
              <div><h3>{item.title}</h3><p>Published version {item.number}</p></div>
              {master && <button type="button" className="button primary" disabled={action.busy}
                onClick={() => editPublished(item)}>{action.busy ? 'Opening draft…' : 'Add or edit content'}</button>}
            </div>
            <p>{master ? 'This opens the editable draft or creates one from the latest published version. Existing batches stay on the version they currently use.'
              : 'Ask a Super Admin to add or edit course content.'}</p>
          </div>}
          {view === 'content' && !item.publishedAt && !master && <p>Only a Super Admin can edit a course draft.</p>}
          {!item.publishedAt && master && view !== 'batches' && <Draft key={item.id} version={item} reload={refresh} view={view} />}
          {item.publishedAt && view !== 'batches' && <details className="admin-content-entry" open={assessmentView || view === 'content'}><summary>View published {assessmentView ? title.toLowerCase() : 'course content'}</summary>
            {assessmentView ? <ContentOutline item={{ ...item, resources: [], modules: item.modules.map(module => ({
              ...module, lessons: module.lessons.filter(lesson => matchesView(lesson, view)),
            })) }} /> : <ContentOutline item={item} />}
          </details>}
          {item.publishedAt && view === 'batches' && !item.archivedAt && <details className="admin-content-entry" open><summary>Schedule this version</summary><BatchForm key={item.id} version={item} onCreate={batches.reload} /></details>}
          {item.publishedAt && master && view !== 'batches' && <button className="button secondary" disabled={action.busy}
            onClick={() => action.run(async () => {
              await request('versions/' + item.id + '/archive', { method: 'PUT', body: { archived: !item.archivedAt } });
              refresh();
            })}>{item.archivedAt ? 'Restore version' : 'Archive version'}</button>}
          {item.publishedAt && master && !['batches', 'content'].includes(view) && <button type="button" className="button secondary"
            disabled={action.busy} onClick={() => editPublished(item)}>Open or create draft</button>}
        </> : view === 'content' && !selected ? <p>Choose a course version to view or add content.</p> : null}</State>
        {action.error && <p className="error-text" role="alert">{action.error}</p>}
      </section>
      {view === 'batches' && <section className="panel subsection admin-panel-spacing">
        <h2>Batches and enrollment</h2>
        <State resource={batches}>{rows => rows.length ? <label>Batch<select aria-label="Batch" value={batch} onChange={event => setBatch(event.target.value)}>
          <option value="">Select a batch</option>
          {rows.map(item => <option key={item.id} value={item.id}>{item.version.title} · {item.name}</option>)}
        </select></label> : <Empty>No batches yet.</Empty>}</State>
        {batch && <section key={batch}>
          <details className="subsection"><summary>Edit batch dates and lesson releases</summary>
            <BatchSchedule id={batch} refreshBatches={batches.reload} />
          </details>
          <h3>Manage enrollments</h3><BatchLearners id={batch} />
        </section>}
      </section>}
    </>}</State>
  </>;
}
