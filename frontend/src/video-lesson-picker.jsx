import { useState } from 'react';
import { classroomApi, useAction } from './classroom-api';
import { useResource } from './use-resource';
import { State } from './ui';

const endpoint = 'admin/curriculum/video-library';
const validId = value => /^[A-Za-z0-9_-]{8,100}$/.test(value.trim());

function VideoLibrary({ selected, onSelect }) {
  const [input, setInput] = useState('');
  const [search, setSearch] = useState({ q: '', page: 1 });
  const request = useResource(signal => classroomApi(endpoint + '?' + new URLSearchParams(search), { signal }), [search]);
  const changePage = offset => setSearch({ ...search, page: search.page + offset });
  function submitSearch() {
    setSearch({ q: input.trim(), page: 1 });
  }
  return <>
    <div className="admin-toolbar">
      <label>Search by video title or ID<input type="search" maxLength={120} value={input}
        onChange={event => setInput(event.target.value)} onKeyDown={event => {
          if (event.key === 'Enter') { event.preventDefault(); submitSearch(); }
        }} /></label>
      <button type="button" className="button secondary" onClick={submitSearch}>Search</button>
    </div>
    <State resource={request}>{data => <>
      {data.rows.length ? <ul className="video-picker-results" aria-label="VdoCipher search results">
        {data.rows.map(video => <li key={video.id}>
          <button type="button" aria-pressed={selected === video.id} onClick={() => onSelect(video)}>
            <strong>{video.title}</strong><span>{video.id}</span>
            {video.status && video.status !== 'ready' && <small>{video.status}</small>}
          </button>
        </li>)}
      </ul> : <p>No videos found.</p>}
      {(search.page > 1 || data.hasNext) && <nav className="row" aria-label="Video result pages">
        <button type="button" className="button secondary" disabled={search.page === 1} onClick={() => changePage(-1)}>Previous</button>
        <span>Page {search.page}</span>
        <button type="button" className="button secondary" disabled={!data.hasNext} onClick={() => changePage(1)}>Next</button>
      </nav>}
    </>}</State>
  </>;
}

export default function VideoLessonPicker({ reference, update }) {
  const [mode, setMode] = useState(validId(reference) ? 'manual' : null);
  const [verified, setVerified] = useState(null);
  const action = useAction();
  const selected = verified?.id === reference.trim() ? verified : null;

  function select(video) {
    setVerified(video);
    update({ assetRef: video.id,
      ...(video.durationSeconds > 0 && video.durationSeconds <= 28800 && { durationSeconds: video.durationSeconds }) });
  }

  function verify() {
    action.run(async () => {
      const video = await classroomApi(endpoint + '/' + encodeURIComponent(reference.trim()));
      select(video);
    });
  }

  return <section className="admin-content-entry admin-panel-spacing" aria-label="Video source">
    <h4>Video source</h4>
    <div className="row" role="group" aria-label="Video selection method">
      <button type="button" className="button secondary" disabled={action.busy} aria-pressed={mode === 'library'} onClick={() => setMode('library')}>Search VdoCipher library</button>
      <button type="button" className="button secondary" disabled={action.busy} aria-pressed={mode === 'manual'} onClick={() => setMode('manual')}>Paste video ID or YouTube link</button>
    </div>
    {mode === 'library' && <VideoLibrary selected={reference} onSelect={select} />}
    {mode === 'manual' && <div className="admin-toolbar">
      <label>VdoCipher video ID or YouTube link<input maxLength={400} value={reference} disabled={action.busy}
        onChange={event => { action.clearError(); update({ assetRef: event.target.value }); }}
        onKeyDown={event => {
          if (event.key === 'Enter' && validId(reference)) { event.preventDefault(); if (!action.busy) verify(); }
        }} /></label>
      <button type="button" className="button secondary" disabled={action.busy || !validId(reference)}
        onClick={verify}>Verify ID</button>
    </div>}
    {mode === 'manual' && action.error && <p role="alert">{action.error}</p>}
    {selected ? <div className="video-picker-selection" role="status">
      <strong>{selected.title}</strong><span>{selected.id}</span>
      {selected.durationSeconds > 0 && <small>{Math.floor(selected.durationSeconds / 60)}:{String(selected.durationSeconds % 60).padStart(2, '0')}</small>}
      {selected.status && selected.status !== 'ready' && <small>VdoCipher status: {selected.status}</small>}
    </div> : reference && mode !== 'manual' ? <p>Linked reference: <code>{reference}</code></p> : null}
  </section>;
}
