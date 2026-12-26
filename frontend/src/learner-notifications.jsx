import { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, CalendarDays, CheckCheck, Megaphone } from 'lucide-react';
import { classroomApi, useAction } from './classroom-api';
import { useResource } from './use-resource';
import { DataTable, State, Empty } from './ui';
import './learner-notifications.css';

const inbox = '/app/notifications';
const eventPath = (enrollment, id) => 'learning/enrollments/' + encodeURIComponent(enrollment) + '/events/' + encodeURIComponent(id);
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function NotificationTime({ value }) {
  return <time dateTime={value}>{dateFormat.format(new Date(value))}</time>;
}

const calendarTime = value => new Date(value).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
const calendarText = value => value.replaceAll('\\', '\\\\').replace(/\r\n|\r|\n/g, '\\n').replaceAll(';', '\\;').replaceAll(',', '\\,');

function foldCalendarLine(line) {
  const encoder = new TextEncoder();
  let output = '';
  let bytes = 0;
  for (const character of line) {
    const length = encoder.encode(character).length;
    if (bytes + length > 75) {
      output += '\r\n ';
      bytes = 1;
    }
    output += character;
    bytes += length;
  }
  return output;
}

function addToCalendar(event) {
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Coding Blocks//Classroom//EN',
    'BEGIN:VEVENT', 'UID:' + event.id + '@classroom.codingblocks.com',
    'DTSTAMP:' + calendarTime(event.publishedAt ?? event.startsAt),
    'DTSTART:' + calendarTime(event.startsAt), 'DTEND:' + calendarTime(event.endsAt),
    'SUMMARY:' + calendarText(event.title), 'DESCRIPTION:' + calendarText(event.description ?? ''),
    'END:VEVENT', 'END:VCALENDAR',
  ];
  const blob = new Blob([lines.map(foldCalendarLine).join('\r\n') + '\r\n'], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'classroom-' + event.id + '.ics';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function AnnouncementDetail({ item, enrollment }) {
  const action = useAction();
  useEffect(() => {
    action.run(() => classroomApi(eventPath(enrollment, item.id) + '/read', { method: 'POST' }));
  }, [enrollment, item.id]);

  return <article className="panel notification-detail">
    <div className="notification-meta">
      <span className="notification-icon"><Megaphone size={20} aria-hidden="true" /></span>
      <div><strong>Announcement</strong><p><NotificationTime value={item.publishedAt ?? item.startsAt} /></p></div>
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
  const [calendarMessage, setCalendarMessage] = useState('');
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
      const notifications = [...data.announcements, ...(data.events ?? [])].sort((a, b) =>
        Date.parse(b.publishedAt ?? b.startsAt) - Date.parse(a.publishedAt ?? a.startsAt));
      const batches = new Map(notifications.map(item => [item.enrollmentId, item.courseTitle + ' · ' + item.batchName]));
      const scoped = notifications.filter(item => !batch || item.enrollmentId === batch);
      const unread = scoped.filter(item => item.kind === 'ANNOUNCEMENT' && !item.readAt);
      const unreadCount = unread.length;
      const items = unreadOnly ? unread : scoped;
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
        {data.truncated && <p className="notification-note">Showing the latest available notifications.</p>}
        {calendarMessage && <p role="status">{calendarMessage}</p>}
        <DataTable rows={items.map((item, index) => ({ ...item, number: index + 1 }))} columns={[
          ['S.No', 'number'],
          ['Notification', item => <div className="notification-copy"><strong>{item.title}</strong>
            <small>{item.courseTitle} · {item.batchName}{item.kind === 'ANNOUNCEMENT' && !item.readAt && ' · Unread'}</small></div>],
          ['Date and time', item => <NotificationTime value={item.publishedAt ?? item.startsAt} />],
          ['Type', item => item.kind === 'ANNOUNCEMENT' ? 'Announcement' : 'Event'],
          ['Start date/time', item => item.kind === 'ANNOUNCEMENT' ? '' : <NotificationTime value={item.startsAt} />],
          ['End date/time', item => item.kind === 'ANNOUNCEMENT' ? '' : <NotificationTime value={item.endsAt} />],
          ['Actions', item => item.kind === 'ANNOUNCEMENT'
            ? <a className="notification-link" href={inbox + '?' + new URLSearchParams({ enrollment: item.enrollmentId, announcement: item.id })}>
              View announcement <ArrowRight size={16} aria-hidden="true" /></a>
            : <button type="button" className="button secondary notification-action" onClick={() => {
              addToCalendar(item);
              setCalendarMessage('Open the downloaded calendar file in your calendar app to add ' + item.title + '.');
            }}><CalendarDays size={16} aria-hidden="true" /> Add to calendar</button>],
        ]} empty={unreadOnly ? 'No unread announcements.' : 'No notifications yet.'} />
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
