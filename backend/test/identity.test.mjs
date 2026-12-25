import assert from 'node:assert/strict';
import { once } from 'node:events';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { Secret, TOTP } from 'otpauth';
import { chromium } from 'playwright-core';
import { createApp } from '../dist/app.js';
import { config } from '../dist/config.js';
import { db } from '../dist/db.js';

const origin = config.APP_ORIGIN;
const password = 'example-only-password';
const newPassword = 'different-fixture-password';
const mails = [];
let callbackIdentity;
const fixtureProvider = {
  async authorize(state, redirect) {
    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    url.search = new URLSearchParams({ state, redirect_uri: redirect }).toString();
    return { url };
  },
  async exchange(_attempt, callback) {
    assert.equal(callback.searchParams.get('code'), 'fixture-code');
    return callbackIdentity;
  },
};

test('Classroom identity against migrated PostgreSQL', async t => {
  const database = new URL(config.DATABASE_URL);
  assert.equal(database.pathname, '/classroom_test');
  assert.equal(database.hostname, '127.0.0.1');
  const server = createApp({
    mail: async (email, type, token) => { mails.push({ email, type, token }); },
    providers: { GOOGLE: fixtureProvider, ONEAUTH: fixtureProvider },
  }).listen(config.PORT, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await db.$disconnect();
  });

  let base = 'http://127.0.0.1:' + server.address().port;
  async function send(path, { method = 'GET', body, cookie, suppliedOrigin = origin } = {}) {
    return fetch(base + path, {
      method, redirect: 'manual',
      headers: {
        Origin: suppliedOrigin,
        ...(body && { 'Content-Type': 'application/json' }),
        ...(cookie && { Cookie: cookie }),
      },
      ...(body && { body: JSON.stringify(body) }),
    });
  }
  const api = '/api/v1/auth/';
  const post = (path, body, cookie) => send(api + path, { method: 'POST', body, cookie });
  const cookieFrom = (response, name) => response.headers.getSetCookie().find(line => line.startsWith(name + '='))?.split(';')[0];
  async function exchange(provider, identity) {
    callbackIdentity = identity;
    const start = await post('oauth/' + provider);
    assert.equal(start.status, 303);
    const state = new URL(start.headers.get('Location')).searchParams.get('state');
    const callback = api + 'oauth/' + provider + '/callback?code=fixture-code&state=' + state;
    const oauth = cookieFrom(start, 'classroom_oauth');
    assert.equal((await send(callback)).headers.get('location'), '/sign-in?auth=invalid');
    const result = await send(callback, { cookie: oauth });
    assert.equal((await send(callback, { cookie: oauth })).headers.get('location'), '/sign-in?auth=invalid');
    return result;
  }

  const ready = await send('/health/ready');
  assert.equal(ready.status, 200);
  assert.equal((await send('/')).status, process.env.CLASSROOM_SITE_DIR ? 200 : 404);
  if (process.env.CLASSROOM_SITE_DIR) {
    const home = await send('/');
    assert.match(await home.text(), /Coding Blocks Classroom/);
    assert.equal((await send('/sign-in')).status, 200);
    assert.equal((await send('/app/account')).headers.get('location'), '/sign-in');
  }
  assert.equal((await send(api + 'me')).status, 401);
  assert.equal((await send('/api/v1/checkout', { method: 'POST', body: {} })).status, 404);

  const email = 'fixture@example.test';
  assert.equal((await send(api + 'register', { method: 'POST', body: { email }, suppliedOrigin: 'https://other.example.test' })).status, 403);
  assert.equal((await post('register', { email: ' Fixture@Example.Test ' })).status, 202);
  assert.equal(await db.user.count({ where: { email } }), 0);
  const signup = mails.find(mail => mail.type === 'signup');
  assert.equal(signup.email, email);
  const registration = { token: signup.token, displayName: 'Test learner', password };
  const results = await Promise.all([post('verify', registration), post('verify', registration)]);
  assert.deepEqual(results.map(response => response.status).sort(), [201, 400]);
  const first = results.find(response => response.status === 201);
  const user = await first.json();
  assert.equal(user.role, 'STUDENT');
  const firstCookie = cookieFrom(first, 'classroom_session');
  assert.match(first.headers.get('set-cookie'), /HttpOnly/);
  assert.equal((await send(api + 'me', { cookie: firstCookie })).status, 200);
  assert.equal((await send('/api/v1/admin/session', { cookie: firstCookie })).status, 403);
  const firstSession = (await (await send(api + 'sessions', { cookie: firstCookie })).json()).find(row => row.current);
  if (process.env.CLASSROOM_SITE_DIR) assert.equal((await send('/app/account', { cookie: firstCookie })).status, 200);

  assert.equal((await post('login', { email, password: 'wrong' })).status, 401);
  const second = await post('login', { email, password });
  assert.equal(second.status, 200);
  const secondCookie = cookieFrom(second, 'classroom_session');
  const secondSession = (await (await send(api + 'sessions', { cookie: secondCookie })).json()).find(row => row.current);
  assert.equal((await send(api + 'sessions/' + secondSession.id, { method: 'DELETE', cookie: firstCookie })).status, 204);
  assert.equal((await send(api + 'me', { cookie: secondCookie })).status, 401);

  const rejected = await exchange('google', { subject: 'already-exists', verifiedEmail: email });
  assert.equal(rejected.headers.get('location'), '/sign-in?auth=unlinked');
  assert.equal(await db.authIdentity.count({ where: { provider: 'GOOGLE', subject: 'already-exists' } }), 0);
  const google = await exchange('google', {
    subject: 'new-google-subject', verifiedEmail: 'google@example.test', displayName: 'Google learner',
  });
  assert.equal(google.headers.get('location'), '/app/dashboard');
  const googleCookie = cookieFrom(google, 'classroom_session');
  assert.ok(googleCookie);
  assert.equal((await send(api + 'sessions/' + firstSession.id, { method: 'DELETE', cookie: googleCookie })).status, 404);

  assert.equal((await post('reset', { email })).status, 202);
  const reset = mails.find(mail => mail.type === 'reset');
  assert.equal((await post('reset/confirm', { token: reset.token, password: newPassword })).status, 204);
  assert.equal((await post('reset/confirm', { token: reset.token, password: newPassword })).status, 400);
  assert.equal((await send(api + 'me', { cookie: firstCookie })).status, 401);
  assert.equal((await post('login', { email, password })).status, 401);
  const current = await post('login', { email, password: newPassword });
  assert.equal(current.status, 200);
  const staffSecret = new Secret({ size: 20 });
  const directory = await mkdtemp(join(tmpdir(), 'classroom-staff-fixture-'));
  try {
    const file = join(directory, 'provision.json');
    await writeFile(file, JSON.stringify({
      email, role: 'ADMIN', operator: 'synthetic-fixture', authenticatorSecret: staffSecret.base32,
    }), { mode: 0o600 });
    await promisify(execFile)(process.execPath, ['dist/provision-staff.js', file]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
  assert.equal((await send(api + 'me', { cookie: cookieFrom(current, 'classroom_session') })).status, 401);
  assert.equal((await post('login', { email, password: newPassword })).status, 403);
  const otp = new TOTP({ secret: staffSecret }).generate();
  const staff = await post('login', { email, password: newPassword, otp });
  assert.equal(staff.status, 200);
  const staffCookie = cookieFrom(staff, 'classroom_session');
  assert.equal((await send('/api/v1/admin/session', { cookie: staffCookie })).status, 200);
  assert.equal((await post('login', { email, password: newPassword, otp })).status, 403);

  await db.user.create({ data: {
    displayName: 'OneAuth learner', verifiedAt: new Date(),
    identities: { create: { provider: 'ONEAUTH', subject: '456' } },
  } });
  const oneauth = await exchange('oneauth', { subject: '456' });
  assert.equal(oneauth.headers.get('location'), '/app/dashboard');
  const oneauthCookie = cookieFrom(oneauth, 'classroom_session');
  assert.match((await (await send(api + 'me', { cookie: oneauthCookie })).json()).displayName, /OneAuth/);
  callbackIdentity = { subject: 'verified-linked-profile', verifiedEmail: 'linked@example.test' };
  const link = await post('oauth/google?link=google', undefined, oneauthCookie);
  assert.equal(link.status, 303);
  const linkState = new URL(link.headers.get('Location')).searchParams.get('state');
  const combinedCookie = oneauthCookie + '; ' + cookieFrom(link, 'classroom_oauth');
  const linkResult = await send(api + 'oauth/google/callback?code=fixture-code&state=' + linkState, { cookie: combinedCookie });
  assert.equal(linkResult.headers.get('location'), '/app/account');
  assert.ok((await (await send(api + 'me', { cookie: oneauthCookie })).json()).identities.includes('GOOGLE'));
  assert.equal((await post('logout', undefined, oneauthCookie)).status, 204);
  assert.equal((await send(api + 'me', { cookie: oneauthCookie })).status, 401);

  if (process.env.CHROMIUM_EXECUTABLE && process.env.CLASSROOM_SITE_DIR) {
    const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE });
    try {
      const page = await browser.newPage({ viewport: { width: 400, height: 850 } });
      await page.goto(base + '/');
      await page.getByRole('link', { name: 'Create an account', exact: true }).last().click();
      await page.getByLabel('Email').fill('browser@example.test');
      await page.getByRole('button', { name: 'Send email' }).click();
      await page.getByRole('status').filter({ hasText: 'Check your inbox' }).waitFor();
      const browserEmail = mails.find(mail => mail.email === 'browser@example.test');
      await page.goto(base + '/sign-in#signup=' + browserEmail.token);
      await page.getByLabel('Name').fill('Browser learner');
      await page.getByLabel('Password', { exact: true }).fill(password);
      await page.getByRole('button', { name: 'Finish setting up your account' }).click();
      await page.waitForURL('**/app/dashboard');
      await page.getByRole('heading', { name: 'Welcome, Browser' }).waitFor();
      await page.locator('.student-menu summary').click();
      await page.getByRole('link', { name: 'Account', exact: true }).click();
      await page.getByRole('button', { name: 'Sign out' }).click();
      await page.waitForURL('**/sign-in');
      assert.ok(await page.getByRole('heading', { name: 'Sign in' }).isVisible());
      const intro = page.getByRole('region', { name: 'About Classroom' });
      const form = page.getByRole('region', { name: 'Classroom sign-in' });
      assert.ok((await intro.boundingBox()).y < (await form.boundingBox()).y);
      await page.setViewportSize({ width: 1366, height: 850 });
      const introDesktop = await intro.boundingBox();
      assert.ok(introDesktop.x + introDesktop.width <= (await form.boundingBox()).x);
      await page.route('https://accounts.google.com/**', route => route.abort());
      const authorization = page.waitForRequest(request =>
        request.isNavigationRequest() && request.url().startsWith('https://accounts.google.com/o/oauth2/v2/auth?'));
      await page.getByRole('button', { name: 'Continue with Google' }).click();
      assert.match(new URL((await authorization).url()).searchParams.get('state'), /^[A-Za-z0-9_-]{43}$/);
    } finally {
      await browser.close();
    }
  }

  await t.test('OneAuth with linked Google sign-in preserves enrollments and requires staff MFA', async t => {
    const oneAuthServer = createApp({ oneAuthOnly: true, providers: { ONEAUTH: fixtureProvider, GOOGLE: fixtureProvider } })
      .listen(0, '127.0.0.1');
    await once(oneAuthServer, 'listening');
    t.after(() => new Promise(resolve => oneAuthServer.close(resolve)));
    base = 'http://127.0.0.1:' + oneAuthServer.address().port;
    assert.deepEqual(await (await send(api + 'options')).json(), { local: false, email: false, google: true, oneauth: true });
    assert.equal((await post('login', { email, password: newPassword })).status, 403);
    assert.equal((await post('register', { email })).status, 403);

    const linked = await db.authIdentity.findUniqueOrThrow({ where: { provider_subject: { provider: 'ONEAUTH', subject: '456' } } });
    const now = Date.now();
    const version = await db.courseVersion.create({ data: {
      course: { create: { slug: 'fixture-oneauth-migrated' } }, number: 1, title: 'Migrated course', description: '', publishedAt: new Date(now),
    } });
    const batch = await db.batch.create({ data: {
      versionId: version.id, name: 'Migrated batch', timezone: 'UTC', startsAt: new Date(now - 60_000), endsAt: new Date(now + 600_000),
    } });
    const enrollment = await db.enrollment.create({ data: { userId: linked.userId, batchId: batch.id } });
    const linkedResponse = await exchange('oneauth', { subject: '456' });
    const linkedCookie = cookieFrom(linkedResponse, 'classroom_session');
    const access = await send('/api/v1/learning/enrollments', { cookie: linkedCookie });
    assert.equal(access.status, 200);
    const enrollments = await access.json();
    assert.ok(enrollments.some(row => row.id === enrollment.id && row.status === 'ACTIVE'));

    const googleLogin = await exchange('google', { subject: 'verified-linked-profile', verifiedEmail: 'linked@example.test' });
    assert.equal(googleLogin.headers.get('location'), '/app/dashboard');
    const googleSession = cookieFrom(googleLogin, 'classroom_session');
    assert.equal((await (await send(api + 'me', { cookie: googleSession })).json()).id, linked.userId);
    assert.deepEqual(await (await send('/api/v1/learning/enrollments', { cookie: googleSession })).json(), enrollments);

    const unlinkedGoogle = await exchange('google', { subject: 'unlinked-google', verifiedEmail: 'unlinked@example.test' });
    assert.equal(unlinkedGoogle.headers.get('location'), '/sign-in?auth=unlinked');
    assert.equal(await db.user.count({ where: { email: 'unlinked@example.test' } }), 0);

    const firstSignIn = await exchange('oneauth', { subject: '610400', verifiedEmail: email, displayName: 'Another OneAuth user' });
    const firstSignInCookie = cookieFrom(firstSignIn, 'classroom_session');
    const newLearner = await (await send(api + 'me', { cookie: firstSignInCookie })).json();
    assert.equal(newLearner.role, 'STUDENT');
    assert.equal(newLearner.email, null);
    assert.notEqual(newLearner.id, user.id);
    assert.deepEqual(await (await send('/api/v1/learning/enrollments', { cookie: firstSignInCookie })).json(), []);
    assert.equal((await exchange('oneauth', { subject: '610400' })).headers.get('location'), '/app/dashboard');
    assert.equal(await db.authIdentity.count({ where: { provider: 'ONEAUTH', subject: '610400' } }), 1);

    const oneAuthStaffSecret = new Secret({ size: 20 });
    const staffDirectory = await mkdtemp(join(tmpdir(), 'classroom-oneauth-staff-fixture-'));
    try {
      const file = join(staffDirectory, 'provision.json');
      await writeFile(file, JSON.stringify({
        oneauthSubject: '610400', role: 'ADMIN', operator: 'synthetic-fixture', authenticatorSecret: oneAuthStaffSecret.base32,
      }), { mode: 0o600 });
      await promisify(execFile)(process.execPath, ['dist/provision-staff.js', file]);
    } finally {
      await rm(staffDirectory, { recursive: true, force: true });
    }
    const staffResponse = await exchange('oneauth', { subject: '610400' });
    assert.equal(staffResponse.headers.get('location'), '/sign-in?mode=staff-code');
    assert.equal(cookieFrom(staffResponse, 'classroom_session'), undefined);
    const challengeCookie = cookieFrom(staffResponse, 'classroom_staff_oauth');
    const staffCode = new TOTP({ secret: oneAuthStaffSecret }).generate();
    assert.equal((await post('staff-code', { otp: staffCode })).status, 403);
    assert.equal((await post('staff-code', { otp: staffCode === '000000' ? '000001' : '000000' }, challengeCookie)).status, 403);
    const staffSignIn = await post('staff-code', { otp: staffCode }, challengeCookie);
    assert.equal(staffSignIn.status, 200);
    const adminCookie = cookieFrom(staffSignIn, 'classroom_session');
    assert.equal((await send('/api/v1/admin/session', { cookie: adminCookie })).status, 200);
    assert.equal((await post('staff-code', { otp: staffCode }, challengeCookie)).status, 400);
  });
});
