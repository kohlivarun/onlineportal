import ContentNameEditor from './content-name-editor';
import { useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { classroomApi, useAction } from './classroom-api';
import { useResource } from './use-resource';
import { DataTable, Empty, Header, State } from './ui';
import CurriculumAdmin from './curriculum-admin';
import { adminHref } from './admin-navigation';

const directory = adminHref('courses');
const request = (path, options) => classroomApi('admin/curriculum/' + path, options);
const types = { CLASSROOM: 'Classroom', LIVE: 'Live', ONLINE: 'Online' };
const localDate = value => value?.slice(0, 16) ?? '';
const utc = value => value ? new Date(/[zZ]$/.test(value) ? value : value + 'Z').toISOString() : null;
const formDate = (value, original) => value === localDate(original) ? original : utc(value);
const date = (value, timeZone) => value ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone }).format(new Date(value)) : '—';

function batchLink(mode, id) {
  return directory + '&' + new URLSearchParams({ [mode]: id });
}

function EditBatch({ row, onSaved }) {
  const action = useAction();
  return <section className="panel subsection">
    <h2>Edit batch</h2>
    <p>{row.version.title}</p>
    <form className="stack" onSubmit={event => {
      event.preventDefault();
      const fields = new FormData(event.currentTarget);
      action.run(async () => {
        await request('batches/' + row.id, { method: 'PATCH', body: {
          name: fields.get('name'), delivery: fields.get('delivery') || undefined,
          startsAt: formDate(fields.get('start'), row.startsAt), endsAt: formDate(fields.get('end'), row.endsAt),
        } });
        onSaved();
      });
    }}>
      <label>Batch name<input name="name" required maxLength={180} defaultValue={row.name} /></label>
      <label>Delivery type<select name="delivery" defaultValue={row.delivery ?? ''}>
        <option value="">Not recorded</option>
        {Object.entries(types).map(([value,label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      <div className="admin-toolbar">
        <label>Start date/time (UTC)<input name="start" type="datetime-local" required defaultValue={localDate(row.startsAt)} /></label>
        <label>End date/time (UTC)<input name="end" type="datetime-local" required defaultValue={localDate(row.endsAt)} /></label>
      </div>
      {action.error && <p role="alert">{action.error}</p>}
      <div className="row"><button className="button primary" disabled={action.busy}>Save changes</button><a href={directory}>Cancel</a></div>
    </form>
  </section>;
}

function toDraft(batch) {
  return batch.modules.map(section => ({
    id: section.id, key: section.id, title: section.titleOverride ?? section.module.title,
    releasesAt: section.releasesAt, deadlineAt: section.deadlineAt,
    lessons: section.lessons.map(item => ({
      id: item.id, key: item.id, content: { ...item.lesson, title: item.titleOverride ?? item.lesson.title }, releasesAt: item.inheritsRelease ? '' : item.releasesAt,
      deadlineAt: item.deadlineAt,
    })),
  }));
}

function ContentEditor({ batch, reload, saved }) {
  const action = useAction();
  const [sections, setSections] = useState(() => toDraft(batch));
  const nameEndpoint = 'admin/curriculum/batches/' + batch.id + '/content-name';
  const [restricted, setRestricted] = useState(batch.restrictPrevious);
  const update = (key, patch) => setSections(current => current.map(section => section.key === key ? { ...section, ...patch } : section));
  return <>
    <Header title="Manage Content" subtitle={batch.version.title + ' · Version ' + batch.version.number + ' · ' + batch.name} />
    <p className="admin-editor-note">This batch inherits its content from the assigned course version. <a href={adminHref('content') + '&version=' + encodeURIComponent(batch.versionId)}>Edit sections and lessons or view version history</a>.</p>
    {saved && <p role="status">Batch content saved.</p>}
    <form className="stack" onSubmit={event => {
      event.preventDefault();
      action.run(async () => {
        await request('batches/' + batch.id + '/content', { method: 'PUT', body: {
          revision: batch.contentRevision, restrictPrevious: restricted === true,
          sections: sections.map(section => ({
            id: section.id, releasesAt: utc(section.releasesAt), deadlineAt: utc(section.deadlineAt),
            lessons: section.lessons.map(item => ({
              id: item.id, releasesAt: utc(item.releasesAt), deadlineAt: utc(item.deadlineAt),

            })),
          })),
        } });
        reload();
      });
    }}>
      <fieldset className="panel subsection">
        <legend>Restrict access if previous content is not covered</legend>
        <div className="row">
          <label><input type="radio" name="restriction" checked={restricted === true} onChange={() => setRestricted(true)} /> Yes</label>
          <label><input type="radio" name="restriction" checked={restricted === false} onChange={() => setRestricted(false)} /> No</label>
        </div>
        <p>{restricted === null ? 'This batch uses the original section progression rules. Select Yes or No before saving.'
          : 'Release and end dates apply in both modes. With Yes, students mark each item as covered to unlock the next.'}</p>
      </fieldset>
      <h2>Section and lesson dates</h2>
      {!sections.length && <Empty>No sections are scheduled for this batch.</Empty>}
      {sections.map(section => <section className="panel admin-panel-spacing" key={section.key}>
        <ContentNameEditor title={section.title} kind="section" id={section.id} endpoint={nameEndpoint} />
        <div className="admin-toolbar">
          <label>Section start (UTC)<input type="datetime-local" required value={localDate(section.releasesAt)}
            onChange={event => update(section.key, { releasesAt: event.target.value })} /></label>
          <label>Section end (UTC)<input type="datetime-local" required value={localDate(section.deadlineAt)}
            onChange={event => update(section.key, { deadlineAt: event.target.value })} /></label>
        </div>
        {section.lessons.map(item => {
          const updateItem = patch => update(section.key, { lessons: section.lessons.map(lesson => lesson.key === item.key ? { ...lesson, ...patch } : lesson) });
          return <div className="admin-content-entry admin-panel-spacing" key={item.key}>
            <ContentNameEditor title={item.content.title} kind="lesson" id={item.id} endpoint={nameEndpoint} />
            <span className="admin-pill">{item.content.type.toLowerCase().replaceAll('_', ' ')}</span>
            <div className="admin-toolbar">
              <label>Lesson start override (UTC)<input type="datetime-local" value={localDate(item.releasesAt)}
                onChange={event => updateItem({ releasesAt: event.target.value })} /></label>
              <label>Lesson end override (UTC)<input type="datetime-local" value={localDate(item.deadlineAt)}
                onChange={event => updateItem({ deadlineAt: event.target.value })} /></label>
            </div>
            <small>Leave either override blank to inherit the section date.</small>
          </div>;
        })}
      </section>)}
      {action.error && <p role="alert">{action.error}</p>}
      <button className="button primary align-start" disabled={action.busy || restricted === null}>Save content</button>
    </form>
  </>;
}

function BatchContent({ id }) {
  const [saved, setSaved] = useState(false);
  const resource = useResource(signal => request('batches/' + encodeURIComponent(id) + '/content', { signal }), [id]);
  return <State resource={resource}>{batch => <ContentEditor key={batch.contentRevision} batch={batch} saved={saved}
    reload={() => { setSaved(true); resource.reload(); }} />}</State>;
}

export default function AdminBatches() {
  const params = new URLSearchParams(location.search);
  const content = params.get('batchContent');
  const edit = params.get('edit');
  const manage = params.get('manage');
  const batches = useResource(signal => content || manage ? Promise.resolve([]) : request('batches/directory', { signal }), []);
  const [query, setQuery] = useState('');
  const back = <a className="workspace-back" href={directory}><ArrowLeft size={16} aria-hidden="true" /> Courses and Batches</a>;
  if (content) return <>{back}<BatchContent id={content} /></>;
  if (manage) return <>{back}<Header title="Manage Courses and Batches" subtitle="Create a course or schedule a batch from a published course version." />
    <div className="row"><a className="button secondary" href={directory + '&manage=course'} aria-current={manage === 'course' ? 'page' : undefined}>Manage courses</a>
      <a className="button secondary" href={directory + '&manage=batch'} aria-current={manage === 'batch' ? 'page' : undefined}>Manage batches</a></div>
    <CurriculumAdmin view={manage === 'batch' ? 'batches' : 'courses'} /></>;
  const manageLink = <a className="button primary" href={directory + '&manage=course'}>Manage Courses and Batches</a>;
  return <>
    <Header title="Courses and Batches" subtitle="Browse courses and manage each batch’s dates, delivery type, and content." action={manageLink} />
    <State resource={batches}>{data => {
      const rows = data.filter(row => (row.version.title + ' ' + (row.name ?? '')).toLowerCase().includes(query.trim().toLowerCase()));
      const editing = edit && data.find(row => row.id === edit);
      return <>
        {editing && <EditBatch row={editing} onSaved={() => location.assign(directory)} />}
        <section className="panel subsection admin-panel-spacing">
          <div className="admin-section-heading"><h2>Course and batch directory</h2>
            <label>Find a course or batch<input type="search" value={query} onChange={event => setQuery(event.target.value)} /></label></div>
          <DataTable rows={rows} columns={[
            ['Course', row => <strong>{row.version.title}</strong>], ['Batch', 'name'],
            ['Course created', row => date(row.version.course.createdAt, row.timezone)], ['Type', row => types[row.delivery] ?? '—'],
            ['Batch created', row => date(row.createdAt, row.timezone)], ['Start date', row => date(row.startsAt, row.timezone)],
            ['End date', row => date(row.endsAt, row.timezone)], ['Actions', row => row.id && <div className="admin-editor-actions directory-actions">
              <a className="button primary" href={batchLink('batchContent', row.id)}>Manage Content</a>
              <a className="button secondary" href={batchLink('edit', row.id)}>Edit</a>
            </div>],
          ]} empty="No courses or batches match." />
        </section>
      </>;
    }}</State>
    <div className="row">{manageLink}</div>
  </>;
}
