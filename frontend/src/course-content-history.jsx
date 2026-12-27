import { useState } from 'react';
import { classroomApi } from './classroom-api';
import { useResource } from './use-resource';
import { State } from './ui';

const time = value => value ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) : 'Date not recorded';

export function ContentOutline({ item }) {
  return <>
    {item.description && <p>{item.description}</p>}
    {item.modules.map(module => <details key={module.id} className="admin-content-entry">
      <summary>{module.title} · {module.lessons.length} {module.lessons.length === 1 ? 'lesson' : 'lessons'}</summary>
      <ul className="notes">{module.lessons.map(lesson => <li key={lesson.id}>
        <strong>{lesson.title}</strong> · {lesson.type.toLowerCase().replaceAll('_', ' ')}
        {lesson.description && <p className="calendar-description">{lesson.description}</p>}
        {lesson.assetRef && <p>Reference: {lesson.assetRef}</p>}
        {lesson.durationSeconds && <p>Duration: {lesson.durationSeconds} seconds</p>}
      </li>)}</ul>
    </details>)}
    {item.resources.length > 0 && <details className="admin-content-entry"><summary>Supplementary course resources</summary><ul className="notes">{item.resources.map(resource =>
      <li key={resource.id}>{resource.title} · {resource.reference}</li>)}</ul></details>}
  </>;
}

function HistoryEntries({ version }) {
  const path = 'admin/curriculum/versions/' + version.id + '/content-history';
  const history = useResource(signal => classroomApi(path, { signal }), [path, version.revision]);
  const [selected, setSelected] = useState('');
  const snapshot = useResource(signal => selected === '' ? Promise.resolve(null)
    : classroomApi(path + '/' + selected, { signal }), [path, selected]);
  return <State resource={history}>{data => <>
    {data.publishedAt && <p>Published {time(data.publishedAt)}</p>}
    {data.entries.length ? <label>Saved revision<select value={selected} onChange={event => setSelected(event.target.value)}>
      <option value="">Choose a revision</option>
      {data.entries.map(entry => <option key={entry.revision} value={entry.revision}>Revision {entry.revision} · {time(entry.editedAt)}</option>)}
    </select></label> : <p>No dated draft saves are recorded for this version.</p>}
    <State resource={snapshot}>{entry => entry && <>
      <h4>{entry.snapshot.title}</h4><p>Revision {entry.revision} · {time(entry.editedAt)}</p>
      <ContentOutline item={entry.snapshot} />
    </>}</State>
  </>}</State>;
}

export default function CourseContentHistory({ version }) {
  const [open, setOpen] = useState(false);
  return <details className="admin-content-entry" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Version {version.number} edit history</summary>
    {open && <HistoryEntries version={version} />}
  </details>;
}
