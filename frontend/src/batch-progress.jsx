import { useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { courseHref } from './assigned-classroom';
import { classroomApi } from './classroom-api';
import { State } from './ui';
import { useResource } from './use-resource';
import './batch-progress.css';

function BatchDetails({ batch }) {
  const path = 'learning/enrollments/' + batch.id;
  const outline = useResource(signal => classroomApi(path, { signal }));
  const study = useResource(signal => classroomApi('learning/study/dashboard?' + new URLSearchParams({ enrollmentId: batch.id }), { signal }));
  return <State resource={outline}>{data => {
    const lessons = data.modules.flatMap(module => module.lessons);
    const done = lessons.filter(lesson => lesson.completedAt).length;
    const percent = lessons.length ? Math.round(done / lessons.length * 100) : 0;
    const benchmark = study.data?.comparison?.benchmark;
    const resume = study.data?.resume;
    const first = lessons.find(lesson => lesson.open && !lesson.completedAt);
    const next = resume ?? first;
    return <>
      <dl className="batch-progress-metrics">
        {[
          ['Your progress', percent + '%', done + ' of ' + lessons.length + ' lessons completed'],
          ['Batch topper', benchmark == null ? '—' : benchmark + '%', 'Highest completion in your batch'],
          ['Remaining lessons', lessons.length - done, 'Lessons left to complete'],
        ].map(([label, value, detail]) => <div className="panel" key={label}><dt>{label}</dt><dd>{value}<small>{detail}</small></dd></div>)}
      </dl>
      <div className="batch-progress-summary">
        <section className="panel"><h2>Your progress vs batch topper</h2>
          <p>Completion across {lessons.length} lessons in {batch.name}</p>
          <div className="batch-progress-track"><label htmlFor="batch-own-progress">You</label><strong>{percent}%</strong><progress id="batch-own-progress" value={percent} max={100} /></div>
          <State resource={study}>{() => benchmark == null ? <p>Comparison is available when at least three other learners have active access.</p>
            : <div className="batch-progress-track"><label htmlFor="batch-top-progress">Batch topper</label><strong>{benchmark}%</strong><progress id="batch-top-progress" value={benchmark} max={100} /></div>}</State>
        </section>
        <section className="panel batch-progress-resume"><h2>Continue learning</h2>
          <p>{next?.title ?? batch.title}</p>
          <a className="button primary" href={courseHref(batch.id, resume?.lessonId ?? first?.id)}>
            {resume ? 'Resume lesson' : first ? 'Open next lesson' : 'View course'} <ArrowRight size={16} aria-hidden="true" />
          </a>
        </section>
      </div>
      <section className="panel"><h2>Module progress</h2>
        {data.modules.length ? <ul className="batch-progress-modules">{data.modules.map(module => {
          const completed = module.lessons.filter(lesson => lesson.completedAt).length;
          const total = module.lessons.length;
          const open = module.lessons.find(lesson => lesson.open && !lesson.completedAt) ?? module.lessons.find(lesson => lesson.open);
          const status = total && completed === total ? 'Completed' : module.state === 'UPCOMING' ? 'Upcoming'
            : module.reason ? 'Locked' : completed ? 'In progress' : 'Available';
          return <li key={module.id}><strong>{module.title}</strong><span>{completed} / {total}</span>
            <span className="batch-module-status" data-status={status}>{status}</span>
            {open ? <a href={courseHref(batch.id, open.id)}>View lessons <ArrowRight size={14} aria-hidden="true" /></a>
              : <small>{module.reason === 'PREREQUISITE_INCOMPLETE' ? 'Prerequisite pending' : module.state === 'UPCOMING'
                ? 'Opens ' + new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: data.timezone }).format(new Date(module.releasesAt)) : 'No open lessons'}</small>}
          </li>;
        })}</ul> : <p>No modules have been scheduled for this batch.</p>}
      </section>
    </>;
  }}</State>;
}

export default function BatchProgressPage() {
  const courses = useResource(signal => classroomApi('learning/enrollments', { signal }));
  const [selected, setSelected] = useState(() => new URLSearchParams(location.search).get('enrollment') ?? '');
  return <div className="batch-progress-page"><State resource={courses}>{rows => {
    const batches = rows.filter(row => row.status === 'ACTIVE' || row.status === 'UPCOMING');
    const batch = batches.find(row => row.id === selected) ?? batches[0];
    return <>
      <header className="batch-progress-heading"><div><h1>Batch progress</h1>{batch && <p>{batch.title} · {batch.name}</p>}</div>
        {batch && <label>Batch<select value={batch.id} onChange={event => setSelected(event.target.value)}>
          {batches.map(item => <option value={item.id} key={item.id}>{item.title} · {item.name}</option>)}
        </select></label>}
      </header>
      {batch ? <BatchDetails key={batch.id} batch={batch} /> : <p className="panel">Batch progress appears when you have an active or upcoming enrollment.</p>}
    </>;
  }}</State></div>;
}
