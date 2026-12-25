import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import test from 'node:test';
import { chromium } from 'playwright-core';
import { createApp } from '../dist/app.js';
import { config } from '../dist/config.js';
import { db } from '../dist/db.js';

const learning = '/api/v1/learning/enrollments/';
const admin = '/api/v1/admin/curriculum/enrollments/';
const testVideo = 'fixture-video-0123456789';

test('private study data, secure playback and estimated video resume', async t => {
  const target = new URL(config.DATABASE_URL);
  assert.equal(target.hostname, '127.0.0.1');
  assert.equal(target.pathname, '/classroom_test');
  const issued = [];
  let beforeProviderReturns;
  const server = createApp({
    providers: {},
    video: async (videoId, ttl) => {
      issued.push({ videoId, ttl });
      await beforeProviderReturns?.();
      return { otp: 'synthetic-one-time-ticket', playbackInfo: 'synthetic-playback-info' };
    },
  }).listen(config.PORT, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await db.$disconnect();
  });

  async function actor(name, role = 'STUDENT') {
    const user = await db.user.create({ data: { displayName: name, role, verifiedAt: new Date() } });
    const token = randomBytes(32).toString('base64url');
    await db.session.create({ data: {
      userId: user.id, tokenDigest: createHash('sha256').update(token).digest('hex'),
      expiresAt: new Date(Date.now() + 120_000), mfaAt: role === 'STUDENT' ? null : new Date(),
    } });
    return { ...user, token };
  }
  const [learner, other, staff] = await Promise.all([
    actor('Study learner'), actor('Other study learner'), actor('Study staff', 'ADMIN'),
  ]);

  async function request(path, expected, user, method = 'GET', body, origin = config.APP_ORIGIN) {
    const response = await fetch(config.APP_ORIGIN + path, {
      method, redirect: 'manual',
      headers: { Origin: origin, ...(user && { Cookie: 'classroom_session=' + user.token }),
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    const data = response.headers.get('content-type')?.includes('application/json') ? await response.json() : null;
    assert.equal(response.status, expected, method + ' ' + path + ': ' + JSON.stringify(data));
    if (data) assert.equal(response.headers.get('cache-control'), 'no-store');
    return data;
  }

  const now = Date.now();
  const at = minutes => new Date(now + minutes * 60_000);
  const course = await db.course.create({ data: {
    slug: 'study-phase-reference',
    versions: { create: {
      title: 'Study fixture', description: '', number: 1, publishedAt: at(-180),
      modules: { create: [
        { title: 'Introduction', position: 0, lessons: { create: [
          { title: 'First video', description: 'Video description', position: 0, type: 'VIDEO', required: true, assetRef: testVideo, durationSeconds: 90 },
          { title: 'First reading', description: 'Learning text', position: 1, type: 'NOTES', required: false },
          { title: 'YouTube lesson', description: '', position: 2, type: 'VIDEO', required: false, assetRef: 'youtube/abcdefghijk' },
        ] } },
        { title: 'Next module', position: 1, lessons: { create: [
          { title: 'Locked video', description: 'Private text', position: 0, type: 'VIDEO', required: true, assetRef: 'second-fixture-video', durationSeconds: 95 },
        ] } },
      ] },
    } },
  }, include: { versions: { include: { modules: { orderBy: { position: 'asc' }, include: { lessons: { orderBy: { position: 'asc' } } } } } } } });
  const version = course.versions[0];
  const batch = await db.batch.create({ data: {
    versionId: version.id, name: 'Study batch', timezone: 'Asia/Kolkata', startsAt: at(-120), endsAt: at(120),
  } });
  const scheduled = [];
  for (const module of version.modules) {
    const plan = await db.batchModule.create({ data: {
      batchId: batch.id, versionId: version.id, moduleId: module.id, releasesAt: at(-90), deadlineAt: at(90),
    } });
    for (const lesson of module.lessons) {
      scheduled.push(await db.batchLesson.create({ data: {
        batchId: batch.id, batchModuleId: plan.id, moduleId: module.id, lessonId: lesson.id, releasesAt: at(-80),
      } }));
    }
  }
  const [video, reading, youtube, locked] = scheduled;
  const enrollment = await db.enrollment.create({ data: { userId: learner.id, batchId: batch.id, grantedAt: at(-100) } });
  const resource = learning + enrollment.id;
  const videoRoute = resource + '/lessons/' + video.id;
  const noteRoute = resource + '/lessons/' + reading.id;
  const lockedRoute = resource + '/lessons/' + locked.id;

  await request(noteRoute + '/study', 401, null);
  await request(noteRoute + '/study', 404, other);
  await request(noteRoute + '/study', 404, staff);
  await request(lockedRoute + '/note', 403, learner, 'PUT', { note: 'Forbidden' });
  await request(noteRoute + '/note', 403, learner, 'PUT', { note: 'Wrong origin' }, 'https://other.example.test');
  await request(noteRoute + '/note', 400, learner, 'PUT', { note: 'x'.repeat(4001) });
  await request(noteRoute + '/visit', 204, learner, 'POST');
  const note = '<img src=x onerror=alert(1)>Private fixture notes';
  await request(noteRoute + '/study', 200, learner, 'PUT', { note, revision: 'NEEDS_REVISION' });
  await request(noteRoute + '/study', 400, learner, 'PUT', { note: 'should not persist', revision: 'COMPLETE' });
  const details = await request(noteRoute + '/study', 200, learner);
  assert.equal(details.note, note);
  assert.equal(details.revision, 'NEEDS_REVISION');
  assert.ok(details.firstOpenedAt && details.lastOpenedAt);
  const shelf = await request(resource + '/study', 200, learner);
  assert.equal(shelf.find(item => item.id === reading.id).note, note);
  assert.equal(shelf.some(item => item.id === locked.id), false);
  const dashboardPath = '/api/v1/learning/study/dashboard';
  await request(dashboardPath, 401, null);
  const studyDashboard = await request(dashboardPath, 200, learner);
  assert.equal(studyDashboard.resume.lessonId, reading.id);
  assert.equal(studyDashboard.revision[0].revision, 'NEEDS_REVISION');
  assert.equal('note' in studyDashboard.revision[0], false);
  assert.deepEqual(studyDashboard.comparison, { enrollmentId: enrollment.id, benchmark: null });
  assert.deepEqual(await request(dashboardPath, 200, other), { resume: null, revision: [], comparison: null });
  const staffView = await request(admin + enrollment.id + '/progress', 200, staff);
  assert.equal(JSON.stringify(staffView).includes('Private fixture notes'), false);

  const dto = await request(videoRoute, 200, learner);
  assert.equal('assetRef' in dto, false);
  assert.equal(dto.durationSeconds, 90);
  assert.equal(JSON.stringify(await request(resource, 200, learner)).includes(testVideo), false);
  await request(videoRoute + '/revision', 200, learner, 'PUT', { revision: 'UNDERSTOOD' });
  await request(lockedRoute + '/playback', 403, learner, 'POST');
  await request(videoRoute + '/playback', 404, other, 'POST');
  await request(noteRoute + '/playback', 503, learner, 'POST');
  const youtubeRoute = resource + '/lessons/' + youtube.id + '/playback';
  await request(youtubeRoute, 404, other, 'POST');
  assert.deepEqual(await request(youtubeRoute, 200, learner, 'POST'), { provider: 'youtube', videoId: 'abcdefghijk' });
  assert.deepEqual(issued, []);
  const ticket = await request(videoRoute + '/playback', 200, learner, 'POST');
  assert.deepEqual(issued, [{ videoId: testVideo, ttl: 120 }]);
  assert.equal(ticket.otp, 'synthetic-one-time-ticket');
  assert.equal('videoId' in ticket, false);
  const sample = (sequence, position, continuous) =>
    request(videoRoute + '/playback/sample', 204, learner, 'POST', { playbackId: ticket.playbackId, sequence, position, continuous });
  const ageSample = () => db.lessonStudy.update({
    where: { enrollmentId_batchLessonId: { enrollmentId: enrollment.id, batchLessonId: video.id } },
    data: { lastSampleAt: at(-0.1) },
  });
  await sample(1, 0, false);
  await ageSample();
  await sample(2, 6, true);
  await sample(2, 17, true);
  await ageSample();
  await sample(3, 11, true);
  await sample(4, 50, false);
  const tracking = await request(videoRoute + '/study', 200, learner);
  assert.equal(tracking.estimatedWatchedSeconds, 10);
  assert.equal(tracking.videoSecond, 50);
  assert.equal(await db.lessonCompletion.count({ where: { enrollmentId: enrollment.id } }), 0);
  await request(lockedRoute, 403, learner);
  await request(videoRoute + '/playback/sample', 422, learner, 'POST', {
    playbackId: ticket.playbackId, sequence: 5, position: 91, continuous: true,
  });
  const again = await request(videoRoute + '/playback', 200, learner, 'POST');
  assert.equal(again.resumeSecond, 50);
  await request(videoRoute + '/playback/sample', 409, learner, 'POST', {
    playbackId: ticket.playbackId, sequence: 5, position: 51, continuous: true,
  });

  if (process.env.CHROMIUM_EXECUTABLE && process.env.CLASSROOM_SITE_DIR) {
    const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE });
    try {
      const context = await browser.newContext({ viewport: { width: 420, height: 900 } });
      await context.addCookies([{ name: 'classroom_session', value: learner.token, url: config.APP_ORIGIN }]);
      const page = await context.newPage();
      const courseUrl = config.APP_ORIGIN + '/app/classroom?enrollment=' + enrollment.id;
      await page.goto(courseUrl + '&lesson=' + reading.id);
      const player = page.locator('.student-lesson-page');
      await player.waitFor();
      assert.equal(await player.evaluate(element => getComputedStyle(element).colorScheme), 'light');
      await page.getByRole('heading', { name: 'First reading', exact: true }).waitFor();
      const chapters = page.getByRole('complementary', { name: 'Chapters' });
      const searchContent = chapters.getByRole('searchbox', { name: 'Search content' });
      await searchContent.fill('YouTube');
      await chapters.getByRole('link', { name: 'YouTube lesson' }).waitFor();
      assert.equal(await chapters.getByRole('link', { name: 'First reading' }).count(), 0);
      await searchContent.clear();
      const bookmark = page.getByRole('button', { name: 'Bookmark lesson in this browser' });
      await bookmark.click();
      await page.getByText('Lesson bookmarked in this browser.').waitFor();
      await page.reload();
      await bookmark.waitFor();
      assert.equal(await bookmark.getAttribute('aria-pressed'), 'true');
      const savedOnly = chapters.getByRole('button', { name: 'Show bookmarked lessons' });
      await savedOnly.click();
      await chapters.getByRole('link', { name: 'First reading' }).waitFor();
      assert.equal(await chapters.getByRole('link', { name: 'YouTube lesson' }).count(), 0);
      await savedOnly.click();
      await page.getByRole('button', { name: 'Overview', exact: true }).click();
      await page.getByRole('heading', { name: 'Lesson overview', exact: true }).waitFor();
      await page.getByRole('button', { name: 'Notes', exact: true }).click();
      await page.getByLabel('Private note').fill('Browser study note');
      await page.getByLabel('Revision status').first().selectOption('REVISIT');
      await page.getByRole('button', { name: 'Save study notes' }).click();
      await page.getByRole('status').filter({ hasText: 'Study notes and revision status saved' }).waitFor();
      await page.setViewportSize({ width: 1366, height: 900 });
      const readingBounds = await page.locator('.lesson-pane').boundingBox();
      const chapterBounds = await page.getByRole('complementary', { name: 'Chapters' }).boundingBox();
      assert.ok(chapterBounds.x >= readingBounds.x + readingBounds.width);
      await page.goto(config.APP_ORIGIN + '/app/dashboard');
      const resume = page.getByRole('link', { name: 'Resume lesson' });
      await resume.waitFor();
      assert.equal(await resume.getAttribute('href'), '/app/classroom?enrollment=' + enrollment.id + '&lesson=' + reading.id);
      await page.getByRole('region', { name: 'Worth revisiting' }).getByRole('link', { name: 'First reading' }).waitFor();
      await page.getByRole('region', { name: 'Learning activity' }).getByRole('list').waitFor();
      const studentNav = page.getByRole('navigation', { name: 'Student navigation' });
      const main = page.getByRole('main');
      assert.equal(await studentNav.getByRole('link', { name: 'Overview' }).getAttribute('aria-current'), 'page');
      assert.ok((await studentNav.boundingBox()).x < (await main.boundingBox()).x);
      await page.getByRole('region', { name: 'Batch progress' }).getByText(/at least three other active learners/).waitFor();
      const search = page.getByRole('searchbox', { name: 'Search your courses' });
      await search.fill('no such course');
      await search.press('Enter');
      await page.getByText('No active or upcoming courses match this search.').waitFor();
      await page.setViewportSize({ width: 420, height: 900 });
      assert.ok((await studentNav.boundingBox()).x < (await main.boundingBox()).x);
      assert.ok(await studentNav.getByRole('link', { name: 'My schedule' }).isVisible());
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth === window.innerWidth), true);
      await page.goto(courseUrl);
      await page.getByRole('link', { name: 'Resume First reading' }).waitFor();
      await page.getByLabel('Find a lesson or note').fill('Browser study note');
      await page.getByText('Browser study note', { exact: true }).waitFor();

      await page.route('https://player.vdocipher.com/**', route => route.abort());
      await page.goto(courseUrl + '&lesson=' + video.id);
      const iframe = page.locator('iframe[title="First video"]');
      await iframe.waitFor();
      const src = new URL(await iframe.getAttribute('src'));
      assert.equal(src.origin, 'https://player.vdocipher.com');
      assert.equal(src.searchParams.get('otp'), 'synthetic-one-time-ticket');
      assert.equal(await page.getByRole('button', { name: /^(Play|Resume) video$/ }).count(), 0);

      await page.route('https://www.youtube-nocookie.com/**', route => route.abort());
      await page.getByRole('complementary', { name: 'Chapters' }).getByRole('link', { name: 'YouTube lesson' }).click();
      const nextFrame = page.locator('iframe[title="YouTube lesson"]');
      await nextFrame.waitFor();
      const youtubeSrc = new URL(await nextFrame.getAttribute('src'));
      assert.equal(youtubeSrc.href, 'https://www.youtube-nocookie.com/embed/abcdefghijk');
      assert.equal(await iframe.count(), 0);
    } finally {
      await browser.close();
    }
  }

  await request(noteRoute + '/note', 200, learner, 'PUT', { note: null });
  assert.equal((await request(noteRoute + '/study', 200, learner)).note, null);
  const peers = await Promise.all(['Peer one', 'Peer two', 'Peer three'].map(name => actor(name)));
  const peerEnrollments = await db.enrollment.createManyAndReturn({
    data: peers.map(peer => ({ userId: peer.id, batchId: batch.id, grantedAt: at(-100) })),
  });
  await db.lessonCompletion.createMany({ data: [video.id, reading.id].map(batchLessonId => ({
    enrollmentId: peerEnrollments[0].id, batchLessonId, batchId: batch.id, reviewerId: staff.id, completedAt: at(-1),
  })) });
  assert.deepEqual((await request(dashboardPath, 200, learner)).comparison, { enrollmentId: enrollment.id, benchmark: 50 });
  beforeProviderReturns = async () => {
    await db.enrollment.update({ where: { id: enrollment.id }, data: { revokedAt: new Date() } });
  };
  await request(videoRoute + '/playback', 403, learner, 'POST');
  await request(videoRoute + '/playback', 403, learner, 'POST');
  await request(noteRoute + '/study', 403, learner);
});
