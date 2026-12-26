import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import test from 'node:test';
import { chromium } from 'playwright-core';
import { createApp } from '../dist/app.js';
import { config } from '../dist/config.js';
import { db } from '../dist/db.js';
import { learningActivity } from '../dist/engagement/activity.js';

test('calendar, staff publication, announcement receipts and reviewed activity', async t => {
  const target = new URL(config.DATABASE_URL);
  assert.equal(target.hostname, '127.0.0.1');
  assert.equal(target.pathname, '/classroom_test');
  const server = createApp({ providers: {} }).listen(config.PORT, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await db.$disconnect();
  });

  async function actor(displayName, role = 'STUDENT', mfa = false) {
    const user = await db.user.create({ data: { displayName, role, verifiedAt: new Date() } });
    const token = randomBytes(32).toString('base64url');
    await db.session.create({ data: {
      userId: user.id, tokenDigest: createHash('sha256').update(token).digest('hex'),
      expiresAt: new Date(Date.now() + 300_000), mfaAt: mfa ? new Date() : null,
    } });
    return { id: user.id, token };
  }
  const learner = await actor('Calendar learner');
  const institutionLearner = await actor('Calendar institution learner');
  const outsider = await actor('Calendar outsider');
  const staff = await actor('Calendar staff', 'ADMIN', true);
  const pendingStaff = await actor('Staff without MFA', 'ADMIN');

  async function request(path, expected, user, method = 'GET', body, origin = config.APP_ORIGIN) {
    const response = await fetch(config.APP_ORIGIN + path, {
      method, redirect: 'manual',
      headers: { Origin: origin, ...(user && { Cookie: 'classroom_session=' + user.token }),
        ...(body !== undefined && { 'Content-Type': 'application/json' }) },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    const data = response.headers.get('content-type')?.includes('application/json') ? await response.json() : null;
    assert.equal(response.status, expected, method + ' ' + path + ': ' + JSON.stringify(data));
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return data;
  }

  const now = Date.now();
  const at = hours => new Date(now + hours * 3_600_000);
  const course = await db.course.create({ data: {
    slug: 'engagement-test-course',
    versions: { create: {
      title: 'Calendar fixture course', description: '', number: 1, publishedAt: at(-100),
      modules: { create: {
        title: 'Calendar module', position: 0, lessons: { create: [
          { title: 'First calendar lesson', position: 0, description: 'Protected fixture text', type: 'NOTES', required: true },
          { title: 'Second calendar lesson', position: 1, description: '', type: 'NOTES', required: true },
        ] },
      } },
    } },
  }, include: { versions: { include: { modules: { include: { lessons: { orderBy: { position: 'asc' } } } } } } } });
  const [version] = course.versions;
  const [module] = version.modules;
  const batch = await db.batch.create({ data: {
    versionId: version.id, name: 'Calendar fixture batch', timezone: 'Asia/Kolkata', startsAt: at(-96), endsAt: at(96),
  } });
  const plan = await db.batchModule.create({ data: {
    batchId: batch.id, versionId: version.id, moduleId: module.id, releasesAt: at(-84), deadlineAt: at(-1),
  } });
  const scheduled = [];
  for (const lesson of module.lessons) {
    scheduled.push(await db.batchLesson.create({ data: {
      batchId: batch.id, batchModuleId: plan.id, moduleId: module.id, lessonId: lesson.id, releasesAt: at(-72),
    } }));
  }
  const organization = await db.organization.create({ data: { name: 'Calendar institution', slug: 'calendar-fixture' } });
  await db.organizationMember.create({ data: { organizationId: organization.id, userId: institutionLearner.id } });
  await db.organizationBatch.create({ data: { organizationId: organization.id, batchId: batch.id, quota: 2 } });
  await db.organizationLessonRelease.create({ data: {
    organizationId: organization.id, batchId: batch.id, batchLessonId: scheduled[0].id, releasesAt: at(-48),
  } });
  const enrollment = await db.enrollment.create({
    data: { userId: learner.id, batchId: batch.id, grantedAt: at(-90) },
  });
  const institutionEnrollment = await db.enrollment.create({
    data: { userId: institutionLearner.id, batchId: batch.id, organizationId: organization.id, grantedAt: at(-90) },
  });

  const learning = '/api/v1/learning';
  const calendar = learning + '/calendar?' + new URLSearchParams({ from: at(-120).toISOString(), to: at(120).toISOString() });
  const learnerCalendar = calendar + '&enrollmentId=' + enrollment.id;
  const learnerPath = learning + '/enrollments/' + enrollment.id;
  const institutionPath = learning + '/enrollments/' + institutionEnrollment.id;
  const events = '/api/v1/admin/engagement/batches/' + batch.id + '/events';
  const atEvent = (path, event) => path + '/events/' + event.id;
  const future = { kind: 'WEBINAR', title: 'Future webinar', description: 'Class details',
    startsAt: at(1).toISOString(), endsAt: at(2).toISOString(), meetingUrl: 'https://example.test/meeting' };

  const servesFrontend = Boolean(process.env.CLASSROOM_SITE_DIR);
  if (servesFrontend) {
    await request('/app/calendar', 303);
    await request('/app/calendar', 200, learner);
  }
  await request(learnerCalendar, 401);
  await request(learnerCalendar, 404, outsider);
  await request(calendar + '&enrollmentId=invalid', 400, learner);
  await request(learning + '/calendar?from=' + at(-2000).toISOString() + '&to=' + at(120).toISOString(), 400, learner);
  assert.deepEqual((await request(calendar, 200, outsider)).entries, []);
  const general = (await request(learnerCalendar, 200, learner)).entries;
  const institution = (await request(calendar, 200, institutionLearner)).entries;
  const firstRelease = items => items.find(item => item.lessonId === scheduled[0].id);
  assert.equal(firstRelease(general).at, at(-72).toISOString());
  assert.equal(firstRelease(institution).at, at(-48).toISOString());
  assert.equal(firstRelease(general).canOpen, true);
  assert.equal(general.find(item => item.kind === 'MODULE_DEADLINE').state, 'OVERDUE');
  assert.doesNotMatch(JSON.stringify(general), /Protected fixture text|assetRef/);

  await request(events, 403, learner, 'POST', future);
  await request(events, 401, pendingStaff, 'POST', future);
  await request(events, 403, staff, 'POST', future, 'https://example.test');
  await request(events, 400, staff, 'POST', { ...future, meetingUrl: 'http://example.test' });
  await request(events, 400, staff, 'POST', { ...future, endsAt: at(100).toISOString() });
  const scheduledEvent = await request(events, 201, staff, 'POST', future);
  assert.equal(scheduledEvent.publishedAt, null);
  assert.equal((await request(events, 200, staff)).events[0].title, future.title);
  await request(atEvent(learnerPath, scheduledEvent), 404, learner);
  const published = await request(events + '/' + scheduledEvent.id + '/publish', 200, staff, 'POST');
  assert.equal((await request(events + '/' + scheduledEvent.id + '/publish', 200, staff, 'POST')).publishedAt, published.publishedAt);
  assert.equal((await request(atEvent(learnerPath, scheduledEvent), 200, learner)).meetingUrl, null);
  const webinarEntry = (await request(learnerCalendar, 200, learner)).entries.find(item => item.eventId === scheduledEvent.id);
  assert.equal(webinarEntry.title, future.title);
  assert.equal(webinarEntry.meetingUrl, undefined);
  assert.equal(webinarEntry.description, undefined);

  const liveEvent = await request(events, 201, staff, 'POST', {
    ...future, title: 'Live webinar', startsAt: at(-1).toISOString(),
  });
  await request(events + '/' + liveEvent.id + '/publish', 200, staff, 'POST');
  assert.equal((await request(atEvent(learnerPath, liveEvent), 200, learner)).meetingUrl, future.meetingUrl);
  await request(atEvent(learnerPath, liveEvent), 404, outsider);
  await request(events + '/' + liveEvent.id + '/cancel', 200, staff, 'POST');
  await request(atEvent(learnerPath, liveEvent), 404, learner);
  await request(events + '/' + liveEvent.id + '/publish', 409, staff, 'POST');

  const notice = { kind: 'ANNOUNCEMENT', title: 'Course announcement', description: 'Review the reading list.',
    startsAt: at(-1).toISOString(), endsAt: at(3).toISOString() };
  await request(events, 400, staff, 'POST', { ...notice, meetingUrl: future.meetingUrl });
  const announcement = await request(events, 201, staff, 'POST', notice);
  const delayed = await request(events, 201, staff, 'POST', { ...notice, startsAt: at(1).toISOString() });
  for (const event of [announcement, delayed]) await request(events + '/' + event.id + '/publish', 200, staff, 'POST');
  assert.deepEqual((await request(learnerPath + '/announcements', 200, learner)).announcements.map(item => item.id), [announcement.id]);
  await request(atEvent(learnerPath, delayed), 404, learner);
  await request(atEvent(learnerPath, announcement) + '/read', 404, outsider, 'POST');
  await request(atEvent(learnerPath, delayed) + '/read', 404, learner, 'POST');
  const receipt = await request(atEvent(learnerPath, announcement) + '/read', 200, learner, 'POST');
  assert.deepEqual(await request(atEvent(learnerPath, announcement) + '/read', 200, learner, 'POST'), receipt);
  assert.equal((await request(institutionPath + '/announcements', 200, institutionLearner)).announcements[0].readAt, null);

  const personal = await request(events, 201, staff, 'POST', {
    ...notice, title: 'Private learner notice', targetEnrollmentId: enrollment.id,
  });
  const institutional = await request(events, 201, staff, 'POST', {
    ...notice, title: 'Private institution notice', targetOrganizationId: organization.id,
  });
  await request(events, 400, staff, 'POST', { ...future, targetEnrollmentId: enrollment.id });
  await request(events, 400, staff, 'POST', {
    ...notice, targetOrganizationId: organization.id, targetEnrollmentId: enrollment.id,
  });
  for (const target of [personal, institutional]) {
    await request(events + '/' + target.id + '/publish', 200, staff, 'POST');
  }
  await request(atEvent(learnerPath, institutional), 404, learner);
  await request(atEvent(institutionPath, personal) + '/read', 404, institutionLearner, 'POST');
  await request(atEvent(institutionPath, institutional) + '/read', 200, institutionLearner, 'POST');
  const mine = await request(learning + '/notifications', 200, learner);
  assert.ok(mine.announcements.some(item => item.id === personal.id));
  assert.ok(!mine.announcements.some(item => item.id === institutional.id));
  const institutionInbox = await request(learning + '/notifications', 200, institutionLearner);
  assert.equal(institutionInbox.announcements.find(item => item.id === institutional.id).enrollmentId, institutionEnrollment.id);
  assert.ok(!institutionInbox.announcements.some(item => item.id === personal.id));
  assert.ok(!(await request(calendar, 200, learner)).entries.some(item => item.eventId === institutional.id));

  const unselected = await db.enrollment.create({ data: { userId: outsider.id, batchId: batch.id } });
  const unselectedPath = learning + '/enrollments/' + unselected.id;
  const group = await request(events, 201, staff, 'POST', {
    ...notice, title: 'Selected learner announcement', targetEnrollmentIds: [enrollment.id, institutionEnrollment.id],
  });
  assert.equal(group.recipients.length, 2);
  await request(events + '/' + group.id + '/publish', 200, staff, 'POST');
  for (const [path, student] of [[learnerPath, learner], [institutionPath, institutionLearner]]) {
    assert.ok((await request(learning + '/notifications', 200, student)).announcements.some(item => item.id === group.id));
    await request(atEvent(path, group) + '/read', 200, student, 'POST');
  }
  assert.ok(!(await request(learning + '/notifications', 200, outsider)).announcements.some(item => item.id === group.id));
  await request(atEvent(unselectedPath, group), 404, outsider);
  await request(atEvent(unselectedPath, group) + '/read', 404, outsider, 'POST');

  await db.lessonStudy.create({ data: { enrollmentId: enrollment.id, batchLessonId: scheduled[0].id,
    batchId: batch.id, firstOpenedAt: at(-1), lastOpenedAt: at(-1) } });
  assert.equal((await request(learning + '/activity', 200, learner)).current, 0);
  assert.equal(config.CLASSROOM_ACTIVITY_TIMEZONE, 'Asia/Kolkata');
  const localMidnight = new Date(at(-24).toISOString().slice(0, 10) + 'T18:30:00Z');
  for (const [index, lesson] of scheduled.entries()) {
    await db.lessonCompletion.create({ data: {
      enrollmentId: enrollment.id, batchId: batch.id, batchLessonId: lesson.id,
      reviewerId: staff.id, completedAt: new Date(localMidnight.getTime() + (index ? 30_000 : -30_000)),
    } });
  }
  const activity = await learningActivity(learner.id, new Date(localMidnight.getTime() + 60_000));
  assert.equal(activity.current, 2, JSON.stringify(activity.days.slice(-2)));
  assert.equal(activity.longest, 2);
  assert.deepEqual(activity.days.slice(-2).map(item => item.completed), [1, 1]);
  assert.equal((await request(learning + '/activity', 200, institutionLearner)).current, 0);

  const browserAvailable = servesFrontend && Boolean(process.env.CHROMIUM_EXECUTABLE);
  await t.test('learner can switch views and open a lesson from a calendar entry', { skip: !browserAvailable }, async () => {
    const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE });
    try {
      const context = await browser.newContext({ viewport: { width: 1366, height: 900 } });
      await context.addCookies([{ name: 'classroom_session', value: learner.token, url: config.APP_ORIGIN }]);
      const page = await context.newPage();
      page.setDefaultTimeout(8_000);
      await page.goto(config.APP_ORIGIN + '/app/calendar?enrollment=' + enrollment.id);
      await page.getByRole('heading', { name: 'Calendar', exact: true }).waitFor();
      await page.getByRole('combobox', { name: /^View/ }).selectOption('agenda');
      await page.getByLabel('Event type').selectOption('WEBINAR');
      await page.getByText('Future webinar', { exact: true }).waitFor();
      await page.getByRole('button', { name: 'Show details' }).click();
      await page.getByText('Class details', { exact: true }).waitFor();
      assert.equal(await page.getByRole('link', { name: 'Join meeting' }).count(), 0);
      await page.getByRole('combobox', { name: /^View/ }).selectOption('month');
      await page.getByLabel('Event type').selectOption('LESSON_RELEASE');
      await page.getByRole('button', { name: 'Previous month' }).waitFor();
      const courseLink = page.getByRole('link', { name: 'First calendar lesson' });
      if (!await courseLink.count()) {
        await page.getByRole('button', { name: 'Previous month' }).click();
      }
      await courseLink.click();
      await page.getByRole('heading', { name: 'First calendar lesson', exact: true }).waitFor();
    } finally {
      await browser.close();
    }
  });

  const upcoming = await db.batch.create({ data: {
    versionId: version.id, name: 'Later batch', timezone: 'America/New_York', startsAt: at(24), endsAt: at(72),
  } });
  const upcomingEnrollment = await db.enrollment.create({ data: { userId: learner.id, batchId: upcoming.id } });
  const upcomingPath = learning + '/enrollments/' + upcomingEnrollment.id;
  const upcomingAdmin = '/api/v1/admin/engagement/batches/' + upcoming.id + '/events';
  const upcomingEvent = await request(upcomingAdmin, 201, staff, 'POST', {
    ...future, startsAt: at(25).toISOString(), endsAt: at(26).toISOString(),
  });
  await request(upcomingAdmin + '/' + upcomingEvent.id + '/publish', 200, staff, 'POST');
  const upcomingCalendar = await request(calendar + '&enrollmentId=' + upcomingEnrollment.id, 200, learner);
  assert.equal(upcomingCalendar.timezone, 'America/New_York');
  assert.equal(upcomingCalendar.entries.find(item => item.eventId === upcomingEvent.id).canViewEvent, false);
  await request(atEvent(upcomingPath, upcomingEvent), 403, learner);

  await db.enrollment.update({ where: { id: enrollment.id }, data: { revokedAt: new Date() } });
  await request(learnerCalendar, 403, learner);
  assert.ok((await request(calendar, 200, learner)).entries.every(item => item.enrollmentId === upcomingEnrollment.id));
  await request(learnerPath + '/announcements', 403, learner);
});
