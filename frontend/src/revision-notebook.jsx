import { useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { courseHref } from './assigned-classroom';
import { classroomApi } from './classroom-api';
import { StudyNoteEditor } from './lesson-study';
import { State } from './ui';
import { useResource } from './use-resource';
import './revision-notebook.css';

const labels = { NOT_STARTED: 'Not started', IN_PROGRESS: 'In progress', UNDERSTOOD: 'Understood', NEEDS_REVISION: 'Needs revision', REVISIT: 'Revisit' };
const filters = [['', 'All'], ['NEEDS_REVISION', 'Needs revision'], ['REVISIT', 'Revisit'], ['notes', 'With notes']];
const enrollmentPath = id => 'learning/enrollments/' + id;
const keyOf = entry => entry.batch.id + ':' + entry.id;

function Notebook({ batches }) {
  const [batchId, setBatchId] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('');
  const [selected, setSelected] = useState('');
  const [editing, setEditing] = useState(false);
  const [sort, setSort] = useState('recent');
  const resource = useResource(async signal => {
    const visible = batches.filter(batch => !batchId || batch.id === batchId);
    const entries = [];
    for (let index = 0; index < visible.length; index += 5) {
      const group = await Promise.all(visible.slice(index, index + 5).map(async batch => {
        try {
          const lessons = await classroomApi(enrollmentPath(batch.id) + '/study', { signal });
          return lessons.filter(item => item.note || item.revision !== 'NOT_STARTED').map(item => ({ ...item, batch }));
        } catch (error) {
          if (error.status === 403 || error.status === 404) return [];
          throw error;
        }
      }));
      entries.push(...group.flat());
    }
    return entries;
  }, [batchId, batches]);
  const needle = query.trim().toLowerCase();
  return <>
    <div className="panel notebook-controls">
      <label>Search<input type="search" value={query} placeholder="Search notes or lesson titles" onChange={event => { setQuery(event.target.value); setEditing(false); }} /></label>
      <label>Course and batch<select value={batchId} onChange={event => { setBatchId(event.target.value); setEditing(false); }}>
        <option value="">All courses and batches</option>
        {batches.map(batch => <option key={batch.id} value={batch.id}>{batch.title} · {batch.name}</option>)}
      </select></label>
      <label>Sort<select value={sort} onChange={event => setSort(event.target.value)}><option value="recent">Recently updated first</option><option value="title">Lesson title</option></select></label>
    </div>
    <div className="notebook-filters" role="group" aria-label="Revision filters">{filters.map(([value, label]) =>
      <button type="button" key={value} aria-pressed={filter === value} onClick={() => { setFilter(value); setEditing(false); }}>{label}</button>)}</div>
    <State resource={resource}>{entries => {
      const rows = entries.filter(item => (!filter || (filter === 'notes' ? item.note : item.revision === filter))
        && (item.title + ' ' + (item.note ?? '')).toLowerCase().includes(needle))
        .sort((a, b) => sort === 'title' ? a.title.localeCompare(b.title)
          : (b.noteUpdatedAt ?? b.lastOpenedAt ?? '').localeCompare(a.noteUpdatedAt ?? a.lastOpenedAt ?? ''));
      const item = rows.find(entry => keyOf(entry) === selected) ?? rows[0];
      const path = item && enrollmentPath(item.batch.id) + '/lessons/' + item.id;
      return <div className="notebook-grid">
        <section className="panel"><h2>Saved lessons</h2><p>{rows.length} {rows.length === 1 ? 'lesson' : 'lessons'}</p>
          {rows.length ? <ul className="notebook-list">{rows.map(entry => <li key={keyOf(entry)}>
            <button type="button" aria-current={entry === item ? 'true' : undefined} onClick={() => { setSelected(keyOf(entry)); setEditing(false); }}>
              <strong>{entry.title}</strong><small>{entry.batch.title} · {entry.batch.name}</small><span>{labels[entry.revision]}</span>
            </button></li>)}</ul> : <p>No saved lessons match your filters.</p>}
        </section>
        <section className="panel notebook-detail" aria-label="Selected lesson">
          {item ? <>
            <p>{item.batch.title} · {item.batch.name}</p><h2>{item.title}</h2>
            <div className="notebook-detail-meta"><span>{labels[item.revision]}</span>
              <small>{item.noteUpdatedAt && 'Updated ' + new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(item.noteUpdatedAt))}</small>
            </div>
            <h3>My notes <small>Private</small></h3>
            {editing ? <StudyNoteEditor key={keyOf(item)} path={path} initial={item} onSaved={() => { setEditing(false); resource.reload(); }} />
              : <div className="notebook-note">{item.note || 'No note saved for this lesson yet.'}</div>}
            <div className="notebook-actions"><a className="button primary" href={courseHref(item.batch.id, item.id)}>Open lesson <ArrowRight size={16} aria-hidden="true" /></a>
              <button className="button secondary" type="button" onClick={() => setEditing(value => !value)}>{editing ? 'Cancel editing' : 'Edit note'}</button>
            </div>
          </> : <p>Save a note or mark a lesson for revision to see it here.</p>}
        </section>
      </div>;
    }}</State>
  </>;
}

export default function RevisionNotebook() {
  const courses = useResource(signal => classroomApi('learning/enrollments', { signal }));
  return <div className="revision-notebook"><header><h1>Revision notebook</h1><p>Find your private notes and pick a lesson to revisit.</p></header>
    <State resource={courses}>{rows => <Notebook batches={rows.filter(row => row.status === 'ACTIVE')} />}</State>
  </div>;
}
