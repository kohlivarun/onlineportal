import { useEffect, useRef, useState } from 'react';
import { Empty, State } from './ui';
import { useResource } from './use-resource';
import { classroomApi, useAction } from './classroom-api';

const revisions = {
  NOT_STARTED: 'Not started', IN_PROGRESS: 'In progress', UNDERSTOOD: 'Understood',
  NEEDS_REVISION: 'Needs revision', REVISIT: 'Revisit',
};
const send = (path, body) => classroomApi(path, { method: 'POST', body });
const put = (path, body) => classroomApi(path, { method: 'PUT', body });

export function StudyNoteEditor({ path, initial, onSaved }) {
  const [note, setNote] = useState(initial.note || '');
  const [revision, setRevision] = useState(initial.revision);
  const [message, setMessage] = useState('');
  const action = useAction();

  return <form className="stack" onSubmit={event => {
    event.preventDefault();
    action.run(async () => {
      await put(path + '/study', { note, revision });
      setMessage('Study notes and revision status saved.');
      onSaved?.();
    });
  }}>
    <label>Private note<textarea maxLength="4000" rows="5" value={note}
      onChange={event => { setNote(event.target.value); setMessage(''); }} /></label>
    <label>Revision status<select value={revision} onChange={event => { setRevision(event.target.value); setMessage(''); }}>
      {Object.entries(revisions).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
    </select></label>
    <div className="row">
      <button className="button primary" disabled={action.busy}>Save study notes</button>
      <button type="button" className="button secondary" disabled={action.busy || !note} onClick={() => action.run(async () => {
        await put(path + '/note', { note: null });
        setNote('');
        setMessage('Note deleted.');
        onSaved?.();
      })}>Delete note</button>
    </div>
    {action.error && <p role="alert" className="error-text">{action.error}</p>}
    {message && <p role="status">{message}</p>}
  </form>;
}

export function LessonStudy({ path }) {
  const data = useResource(signal => classroomApi(path + '/study', { signal }), [path]);
  useEffect(() => {
    void send(path + '/visit').catch(() => {});
  }, [path]);
  return <section className="subsection" aria-label="Study notes">
    <h2>Study notes</h2>
    <State resource={data}>{initial => <StudyNoteEditor path={path} initial={initial} />}</State>
  </section>;
}

export function RevisionShelf({ enrollmentId, lessonHref }) {
  const data = useResource(signal => classroomApi('learning/enrollments/' + enrollmentId + '/study', { signal }), [enrollmentId]);
  const [filter, setFilter] = useState('');
  const [query, setQuery] = useState('');

  return <section className="panel subsection">
    <h2>Revision notebook</h2>
    <div className="row">
      <label>Find a lesson or note<input type="search" value={query} onChange={event => setQuery(event.target.value)} /></label>
      <label>Revision status<select value={filter} onChange={event => setFilter(event.target.value)}>
        <option value="">All statuses</option>
        {Object.entries(revisions).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select></label>
    </div>
    <State resource={data}>{rows => {
      const matches = rows.filter(item => (!filter || item.revision === filter) &&
        (item.title + ' ' + (item.note || '')).toLowerCase().includes(query.trim().toLowerCase()));
      return matches.length ? <div className="revision-results" role="region" aria-label="Revision notebook results" tabIndex={0}>
        <ul className="notes">{matches.map(item => <li key={item.id}>
          <a href={lessonHref(item.id)}>{item.title}</a>
          <p>{revisions[item.revision]}</p>
          {item.note && <p className="study-note-text">{item.note}</p>}
        </li>)}</ul>
      </div> : <Empty>No available lessons match your filters.</Empty>;
    }}</State>
  </section>;
}

export function ResumeLesson({ enrollmentId, lessonHref }) {
  const data = useResource(signal => classroomApi('learning/enrollments/' + enrollmentId + '/study', { signal }), [enrollmentId]);
  const latest = data.data?.filter(item => item.lastOpenedAt)
    .sort((left, right) => Date.parse(right.lastOpenedAt) - Date.parse(left.lastOpenedAt))[0];
  return latest ? <a className="button primary" href={lessonHref(latest.id)}>Resume {latest.title}</a> : null;
}

let videoScript;
function loadVideoSdk() {
  if (window.VdoPlayer) return Promise.resolve(window.VdoPlayer);
  videoScript ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://player.vdocipher.com/v2/api.js';
    script.onload = () => window.VdoPlayer ? resolve(window.VdoPlayer) : reject(new Error('Player API unavailable.'));
    script.onerror = () => reject(new Error('Player API unavailable.'));
    document.head.appendChild(script);
  }).catch(error => {
    videoScript = undefined;
    throw error;
  });
  return videoScript;
}

function Player({ title, path, ticket, onRestart }) {
  const frame = useRef(null);
  const [trackingError, setTrackingError] = useState('');
  const [stopped, setStopped] = useState(false);
  useEffect(() => {
    let disposed = false;
    let video;
    let lastSent = 0;
    let sequence = 0;
    let inFlight = false;
    let playing = false;
    let continuous = false;
    let resumed = false;
    const handlers = new Map();
    const end = new AbortController();

    async function collect(force = false) {
      if (disposed || inFlight || !video || (!force && Date.now() - lastSent < 6500)) return;
      inFlight = true;
      try {
        const current = Number(await video.currentTime);
        if (!Number.isFinite(current) || current < 0 || disposed) return;
        const position = Math.min(28800, ticket.durationSeconds ?? 28800, Math.floor(current));
        const uninterrupted = continuous;
        continuous = playing;
        lastSent = Date.now();
        await classroomApi(path + '/playback/sample', {
          method: 'POST', signal: end.signal,
          body: { playbackId: ticket.playbackId, sequence: ++sequence, position, continuous: uninterrupted },
        });
      } catch (error) {
        if (!disposed && [401, 403, 409].includes(error.status)) {
          setTrackingError(error.message);
          if (error.status !== 409) setStopped(true);
          disposed = true;
        }
      } finally {
        inFlight = false;
      }
    }
    function restore() {
      if (resumed) return;
      resumed = true;
      if (ticket.resumeSecond > 0) video.currentTime = ticket.resumeSecond;
    }

    void loadVideoSdk().then(async sdk => {
      if (disposed || !frame.current) return;
      video = sdk.getInstance(frame.current).video;
      handlers.set('loadedmetadata', restore);
      handlers.set('playing', () => { playing = true; void collect(true); });
      handlers.set('seeking', () => { continuous = false; });
      handlers.set('waiting', () => { continuous = false; playing = false; });
      handlers.set('pause', () => { playing = false; void collect(true); });
      handlers.set('ended', () => { playing = false; void collect(true); });
      handlers.set('timeupdate', () => { if (playing) void collect(); });
      handlers.forEach((handler, event) => video.addEventListener(event, handler));
      if (Number(await video.readyState) >= 1 && !disposed) restore();
    }).catch(() => {
      if (!disposed) setTrackingError('Playback position cannot be saved right now.');
    });
    return () => {
      disposed = true;
      end.abort();
      if (video) handlers.forEach((handler, event) => video.removeEventListener(event, handler));
    };
  }, [path, ticket]);

  const url = 'https://player.vdocipher.com/v2/?' + new URLSearchParams({ otp: ticket.otp, playbackInfo: ticket.playbackInfo });
  return <>
    {!stopped && <iframe ref={frame} className="study-video" src={url} title={title}
      referrerPolicy="strict-origin-when-cross-origin" allow="encrypted-media; fullscreen" allowFullScreen />}
    {trackingError && <div role="status"><p>{trackingError}</p>
      <button type="button" className="button secondary" onClick={onRestart}>Try playback again</button></div>}
  </>;
}

export function ProtectedVideo({ path, title }) {
  const playback = useResource(signal => classroomApi(path + '/playback', { method: 'POST', signal }), [path]);
  const study = useResource(signal => classroomApi(path + '/study', { signal }), [path]);
  const ticket = playback.data;

  if (ticket?.provider === 'youtube') return <iframe className="study-video"
    src={'https://www.youtube-nocookie.com/embed/' + encodeURIComponent(ticket.videoId)}
    title={title} referrerPolicy="strict-origin-when-cross-origin" allow="encrypted-media; fullscreen" allowFullScreen />;

  if (ticket) return <>
    <Player key={ticket.playbackId} path={path} ticket={ticket} title={title} onRestart={playback.reload} />
    {study.data?.estimatedCoverage > 0 && <p>Estimated watched coverage {study.data.estimatedCoverage}%</p>}
  </>;

  return <div className="study-video study-video-placeholder" aria-busy={playback.pending}>
    {playback.error ? <div>
      <p role="alert">{playback.error.message}</p>
      <button type="button" className="button secondary" onClick={playback.reload}>Retry loading video</button>
    </div> : <p role="status">Loading video…</p>}
  </div>;
}
