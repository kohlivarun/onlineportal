import { useState } from 'react';
import { Pencil } from 'lucide-react';
import { classroomApi, useAction } from './classroom-api';

export default function ContentNameEditor({ title, kind, id, endpoint }) {
  const [saved, setSaved] = useState(null);
  const [draft, setDraft] = useState(null);
  const action = useAction();
  const name = saved ?? title;

  function save() {
    const title = draft.trim();
    if (!title || action.busy) return;
    action.run(async () => {
      const result = await classroomApi(endpoint, { method: 'PUT', body: { id, kind, title } });
      setSaved(result.title);
      setDraft(null);
    });
  }

  return <div className="row">
    {draft === null ? <>
      <strong>{name}</strong>
      <button type="button" className="button secondary content-name-edit" aria-label={'Edit ' + kind + ' name: ' + name}
        onClick={() => { action.clearError(); setDraft(name); }}><Pencil size={15} aria-hidden="true" /></button>
    </> : <>
      <label>{kind === 'section' ? 'Section' : 'Lesson'} name<input value={draft} maxLength={180} autoFocus
        onChange={event => setDraft(event.target.value)} onKeyDown={event => {
          if (event.key === 'Enter') { event.preventDefault(); save(); }
        }} /></label>
      <button type="button" className="button primary" disabled={action.busy || !draft.trim()} onClick={save}>Save name</button>
      <button type="button" className="button secondary" disabled={action.busy} onClick={() => setDraft(null)}>Cancel</button>
    </>}
    {action.error && <p role="alert">{action.error}</p>}
  </div>;
}
