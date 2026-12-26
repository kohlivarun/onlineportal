import { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, CalendarDays, CheckCheck, Megaphone } from 'lucide-react';
import { classroomApi, useAction } from './classroom-api';
import { useResource } from './use-resource';
import { Empty, State } from './ui';
import './learner-notifications.css';

const inbox = '/app/notifications';
const eventPath = (enrollment, id) => 'learning/enrollments/' + encodeURIComponent(enrollment) + '/events/' + encodeURIComponent(id);
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function PublishedTime({ item }) {
  return <time dateTime={item.startsAt}>{dateFormat.format(new Date(item.startsAt))}</time>;
}

function AnnouncementDetail({ item, enrollment }) {
  const action = useAction();
  useEffect(() => {
    action.run(() => classroomApi(eventPath(enrollment, item.id) + '/read', { method: 'POST' }));
  }, [enrollment, item.id]);

  return <article className="panel notification-detail">
    <div className="notification-meta">
      <span className="notification-icon"><Megaphone size={20} aria-hidden="true" /></span>
      <div><strong>Announcement</strong><p><PublishedTime item={item} /></p></div>
      {item.batchName && <span className="notification-batch">{item.courseTitle} · {item.batchName}</span>}
    </div>
    <h1>{item.title}</h1>
    <div className="notification-message">{item.description}</div>
    {action.error && <p role="alert">Could not mark this announcement as read. {action.error}</p>}
    <a className="button primary notification-schedule" href={'/app/calendar?' + new URLSearchParams({ enrollment })}>
      <CalendarDays size={17} aria-hidden="true" /> View batch schedule
    </a>
  </article>;
}

function ViewAnnouncement({ enrollment, id }) {
  const resource = useResource(signal => classroomApi(eventPath(enrollment, id), { signal }), [enrollment, id]);
  return <div className="notification-page">
    <a className="notification-link" href={inbox}><ArrowLeft size={17} aria-hidden="true" /> Back to Notifications</a>
    <State resource={resource}>{item => item.kind === 'ANNOUNCEMENT'
      ? <AnnouncementDetail item={item} enrollment={enrollment} />
      : <Empty>Announcement unavailable.</Empty>}</State>
  </div>;
}

function NotificationInbox() {
  const resource = useResource(signal => classroomApi('learning/notifications', { signal }), []);
  const action = useAction();
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [batch, setBatch] = useState('');
  return <div className="notification-page">
    <header className="notification-heading">
      <div><h1>Notifications</h1><p>Announcements and updates from your courses and batches.</p></div>
      <State resource={resource}>{data => {
        const unread = data.announcements.filter(item => !item.readAt);
        return <button className="button secondary notification-action" disabled={action.busy || !unread.length}
          onClick={() => action.run(async () => {
            let failed = false;
            for (let start = 0; start < unread.length; start += 5) {
              const results = await Promise.allSettled(unread.slice(start, start + 5).map(item =>
                classroomApi(eventPath(item.enrollmentId, item.id) + '/read', { method: 'POST' })));
              failed ||= results.some(result => result.status === 'rejected');
            }
            resource.reload();
            if (failed) throw new Error('Some announcements could not be marked as read. Please try again.');
          })}><CheckCheck size={17} aria-hidden="true" /> {action.busy ? 'Marking as read…' : 'Mark all as read'}</button>;
      }}</State>
    </header>
    {action.error && <p role="alert">{action.error}</p>}
    <State resource={resource}>{data => {
      const batches = new Map(data.announcements.map(item => [item.enrollmentId, item.courseTitle + ' · ' + item.batchName]));
      const scoped = data.announcements.filter(item => !batch || item.enrollmentId === batch);
      const unreadCount = scoped.filter(item => !item.readAt).length;
      const items = unreadOnly ? scoped.filter(item => !item.readAt) : scoped;
      return <section className="panel notification-feed" aria-label="Notification inbox">
        <div className="notification-filters">
          <div role="group" aria-label="Read status">
            <button type="button" aria-pressed={!unreadOnly} onClick={() => setUnreadOnly(false)}>All</button>
            <button type="button" aria-pressed={unreadOnly} onClick={() => setUnreadOnly(true)}>Unread ({unreadCount})</button>
          </div>
          <select aria-label="Course and batch" value={batch} onChange={event => setBatch(event.target.value)}>
            <option value="">All courses and batches</option>
            {[...batches].map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </div>
        {data.truncated && <p className="notification-note">Showing the latest available announcements. Mark all as read applies to this inbox.</p>}
        {items.length ? <ul>{items.map(item => <li key={item.id} data-unread={!item.readAt}>
          <span className="notification-icon"><Megaphone size={20} aria-hidden="true" /></span>
          <div className="notification-copy">
            <small>Announcement{!item.readAt && ' · Unread'}</small>
            <h2>{item.title}</h2>
            <p>{item.description}</p>
            <small>{item.courseTitle} · {item.batchName}</small>
          </div>
          <div className="notification-row-action">
            <PublishedTime item={item} />
            <a className="notification-link" href={inbox + '?' + new URLSearchParams({ enrollment: item.enrollmentId, announcement: item.id })}>
              View announcement <ArrowRight size={16} aria-hidden="true" />
            </a>
          </div>
        </li>)}</ul> : <Empty>{unreadOnly ? 'No unread announcements.' : 'No announcements yet.'}</Empty>}
      </section>;
    }}</State>
  </div>;
}

export default function LearnerNotifications() {
  const params = new URLSearchParams(location.search);
  const id = params.get('announcement');
  const enrollment = params.get('enrollment');
  return id && enrollment ? <ViewAnnouncement id={id} enrollment={enrollment} /> : <NotificationInbox />;
}
