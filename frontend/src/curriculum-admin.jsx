import { useState } from 'react';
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

function LessonEditor({ lesson, index, update }) {
  return <>
    <label>Lesson {index + 1} title<input required maxLength="180" value={lesson.title} onChange={event => update({ title: event.target.value })} /></label>
    <label>Type<select value={lesson.type} onChange={event => update({
      type: event.target.value, durationSeconds: null, ...(pendingAssessment(event.target.value) && { required: false }),
    })}>{lessonTypes.map(type => <option key={type} value={type}>{name(type)}</option>)}</select></label>
    <label>Lesson text<textarea maxLength="4000" value={lesson.description} onChange={event => update({ description: event.target.value })} /></label>
    {['VIDEO', 'PDF'].includes(lesson.type) && <label>{lesson.type === 'VIDEO' ? 'VdoCipher ID or YouTube video' : 'Private PDF object key'}
      <input maxLength="400" value={lesson.assetRef || ''} onChange={event => update({ assetRef: event.target.value })} />
    </label>}
    {['VIDEO', 'MCQ', 'CODING_QUESTION'].includes(lesson.type) && <label>{lesson.type === 'VIDEO' ? 'Video duration in seconds' : lesson.type === 'MCQ' ? 'Quiz duration in seconds' : 'Coding round duration in seconds (leave blank for an untimed assignment)'}<input type="number" min="1" max="28800" step="1"
      value={lesson.durationSeconds ?? ''} onChange={event => update({ durationSeconds: event.target.value ? Number(event.target.value) : null })} /></label>}
    <label><input type="checkbox" disabled={pendingAssessment(lesson.type)} checked={lesson.required}
      onChange={event => update({ required: event.target.checked })} /> Required for progression</label>
  </>;
}

function Draft({ version, reload }) {
  const action = useAction();
  const [draft, setDraft] = useState(() => ({
    revision: version.revision, title: version.title, description: version.description,
    modules: version.modules.map(module => ({
      key: module.id, title: module.title,
      lessons: module.lessons.map(({ id, title, description, type, required, assetRef, durationSeconds }) =>
        ({ key: id, title, description, type, required, assetRef, durationSeconds })),
    })),
    resources: version.resources.map(({ id, title, type, reference }) => ({ key: id, title, type, reference })),
  }));
  const setModules = modules => setDraft({ ...draft, modules });
  const setResources = resources => setDraft({ ...draft, resources });

  async function submit(event) {
    event.preventDefault();
    const publish = event.nativeEvent.submitter?.value === 'publish';
    await action.run(async () => {
      const saved = await request('versions/' + version.id, { method: 'PUT', body: {
        ...draft,
        modules: draft.modules.map(({ title, lessons }) => ({
          title, lessons: lessons.map(({ key: _key, assetRef, durationSeconds, ...lesson }) => ({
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

  return <form className="stack curriculum-editor" onSubmit={submit}>
    <label>Course title<input required maxLength="180" value={draft.title} onChange={event => setDraft({ ...draft, title: event.target.value })} /></label>
    <label>Description<textarea maxLength="4000" value={draft.description} onChange={event => setDraft({ ...draft, description: event.target.value })} /></label>
    {draft.modules.map((module, index) => {
      const update = patch => setModules(editItem(draft.modules, index, patch));
      return <fieldset className="stack" key={module.key}>
        <legend>Module {index + 1}</legend>
        <label>Title<input required maxLength="180" value={module.title} onChange={event => update({ title: event.target.value })} /></label>
        <OrderButtons list={draft.modules} index={index} update={setModules} />
        {module.lessons.map((lesson, at) => <fieldset className="stack" key={lesson.key}>
          <legend>Lesson {at + 1}</legend>
          <LessonEditor lesson={lesson} index={at} update={patch => update({ lessons: editItem(module.lessons, at, patch) })} />
          <OrderButtons list={module.lessons} index={at} update={lessons => update({ lessons })} />
        </fieldset>)}
        <button type="button" className="button secondary" onClick={() => update({ lessons: [...module.lessons, {
          key: crypto.randomUUID(), title: '', type: 'NOTES', description: '', required: false,
        }] })}>Add lesson</button>
      </fieldset>;
    })}
    <button type="button" className="button secondary" onClick={() => setModules([...draft.modules, { key: crypto.randomUUID(), title: '', lessons: [] }])}>Add module</button>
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
    <button type="button" className="button secondary" onClick={() => setResources([...draft.resources, {
      key: crypto.randomUUID(), title: '', type: 'LINK', reference: '',
    }])}>Add resource</button>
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
        versionId: version.id, name: form.get('name'), timezone: form.get('timezone'),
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
    <label>Display timezone<input name="timezone" defaultValue="Asia/Kolkata" required /></label>
    <label>Batch start (UTC)<input type="datetime-local" name="startsAt" required /></label>
    <label>Batch end (UTC)<input type="datetime-local" name="endsAt" required /></label>
    {version.modules.map(module => <fieldset key={module.id} className="stack">
      <legend>{module.title}</legend>
      <label>Module release (UTC)<input type="datetime-local" name={module.id + '-release'} required /></label>
      <label>Module deadline (UTC)<input type="datetime-local" name={module.id + '-deadline'} required /></label>
      <details><summary>Individual lesson releases</summary>{module.lessons.map(lesson => <label key={lesson.id}>{lesson.title} (UTC)
        <input type="datetime-local" name={lesson.id} /></label>)}</details>
    </fieldset>)}
    {action.error && <p className="error-text" role="alert">{action.error}</p>}
    <button className="button primary align-start" disabled={action.busy}>Create batch</button>
  </form>;
}

function LearnerProgress({ enrollmentId }) {
  const data = useResource(signal => request('enrollments/' + enrollmentId + '/progress', { signal }), [enrollmentId]);
  const action = useAction();
  return <State resource={data}>{progress => <>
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

export default function CurriculumAdmin() {
  const staff = useResource(signal => classroomApi('admin/session', { signal }));
  const courses = useResource(signal => request('courses', { signal }));
  const batches = useResource(signal => request('batches', { signal }));
  const [selected, setSelected] = useState('');
  const [batch, setBatch] = useState('');
  const version = useResource(signal => selected ? request('versions/' + selected, { signal }) : Promise.resolve(null), [selected]);
  const action = useAction();
  const master = staff.data?.role === 'SUPER_ADMIN';
  function refresh() { version.reload(); courses.reload(); }
  return <>
    <Header title="Courses and batches" />
    <State resource={staff}>{() => <>
      <section className="panel subsection">
        <h2>Courses and curriculum</h2>
        {master && <details><summary>Create course</summary><form className="stack" onSubmit={event => {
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
            {item.title} · v{item.number} {item.archivedAt ? '(archived)' : item.publishedAt ? '' : '(draft)'}
          </option>))}
        </select></label> : <Empty>No courses yet.</Empty>}</State>
        <State resource={version}>{item => item && <>
          {!item.publishedAt && master && <Draft key={item.id} version={item} reload={refresh} />}
          {item.publishedAt && <details><summary>View course content</summary>
            {item.modules.map(module => <details key={module.id}><summary>{module.title} · {module.lessons.length} lessons</summary>
              <ul className="notes">{module.lessons.map(lesson => <li key={lesson.id}>{lesson.title} · {name(lesson.type)}</li>)}</ul>
            </details>)}
            {item.resources.length > 0 && <ul className="notes">{item.resources.map(resource => <li key={resource.id}>{resource.title} · {name(resource.type)}</li>)}</ul>}
          </details>}
          {item.publishedAt && !item.archivedAt && <details><summary>Schedule this version</summary><BatchForm key={item.id} version={item} onCreate={batches.reload} /></details>}
          {item.publishedAt && master && <button className="button secondary" disabled={action.busy}
            onClick={() => action.run(async () => {
              await request('versions/' + item.id + '/archive', { method: 'PUT', body: { archived: !item.archivedAt } });
              refresh();
            })}>{item.archivedAt ? 'Restore version' : 'Archive version'}</button>}
          {item.publishedAt && master && <button className="button secondary" disabled={action.busy}
            onClick={() => action.run(async () => {
              const draft = await request('courses/' + item.courseId + '/versions', { method: 'POST' });
              setSelected(draft.id);
              courses.reload();
            })}>Create next draft</button>}
        </>}</State>
        {action.error && <p className="error-text" role="alert">{action.error}</p>}
      </section>
      <section className="panel subsection">
        <h2>Batches and enrollment</h2>
        <State resource={batches}>{rows => rows.length ? <label>Batch<select value={batch} onChange={event => setBatch(event.target.value)}>
          <option value="">Select a batch</option>
          {rows.map(item => <option key={item.id} value={item.id}>{item.version.title} · {item.name}</option>)}
        </select></label> : <Empty>No batches yet.</Empty>}</State>
        {batch && <section key={batch}>
          <details className="subsection"><summary>Edit batch dates and lesson releases</summary>
            <BatchSchedule id={batch} refreshBatches={batches.reload} />
          </details>
          <h3>Manage enrollments</h3><BatchLearners id={batch} />
        </section>}
      </section>
    </>}</State>
  </>;
}
