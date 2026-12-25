// Run inside the isolated Classroom staging app container.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { promisify } from 'node:util';
import { Secret, TOTP } from 'otpauth';

const origin = 'http://127.0.0.1:18140';
const api = '/api/v1/auth/';
const { db } = await import('./dist/db.js');
const [target] = await db.$queryRaw`SELECT current_database() AS db, current_user AS role`;
assert.deepEqual(target, { db: 'classroom_stage', role: 'classroom_stage_app' });

async function request(path, status, { method = 'GET', body, cookie } = {}) {
  const response = await fetch(origin + path, {
    method,
    redirect: 'manual',
    headers: {
      Origin: origin,
      ...(body && { 'Content-Type': 'application/json' }),
      ...(cookie && { Cookie: cookie }),
    },
    ...(body && { body: JSON.stringify(body) }),
  });
  assert.equal(response.status, status, method + ' ' + path);
  return response;
}

async function signupToken(email) {
  for (let attempt = 0; attempt < 20; attempt++) {
    const response = await fetch('http://mail:8025/api/v1/messages?limit=50');
    assert.equal(response.status, 200);
    const { messages } = await response.json();
    const match = messages.find(message => message.To.some(recipient => recipient.Address === email));
    if (match) {
      const detail = await (await fetch('http://mail:8025/api/v1/message/' + match.ID)).json();
      const line = detail.Text.split('\n').find(value => value.startsWith(origin + '/sign-in#signup='));
      if (line) return new URLSearchParams(new URL(line.trim()).hash.slice(1)).get('signup');
    }
    await setTimeout(400);
  }
  throw new Error('Staging staff fixture did not receive its signup email.');
}

const cookieFrom = (response) => response.headers.getSetCookie()
  .find(value => value.startsWith('classroom_session='))?.split(';')[0];

async function verifyStaff() {
  const email = 'staff-smoke-' + randomBytes(7).toString('hex') + '@example.test';
  const password = randomBytes(24).toString('base64url');
  const authenticator = new Secret({ size: 20 });
  await request(api + 'register', 202, { method: 'POST', body: { email } });
  const token = await signupToken(email);
  const signup = await request(api + 'verify', 201, {
    method: 'POST', body: { token, displayName: 'Synthetic staging staff', password },
  });
  const previous = cookieFrom(signup);
  await request('/api/v1/admin/session', 403, { cookie: previous });

  const directory = await mkdtemp(join(tmpdir(), 'classroom-stage-staff-'));
  try {
    const file = join(directory, 'staff.json');
    await writeFile(file, JSON.stringify({
      email, role: 'ADMIN', operator: 'synthetic-staging-check', authenticatorSecret: authenticator.base32,
    }), { mode: 0o600 });
    await promisify(execFile)(process.execPath, ['dist/provision-staff.js', file]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }

  await request(api + 'me', 401, { cookie: previous });
  await request(api + 'login', 403, { method: 'POST', body: { email, password } });
  const otp = new TOTP({ secret: authenticator }).generate();
  const loggedIn = await request(api + 'login', 200, { method: 'POST', body: { email, password, otp } });
  const current = cookieFrom(loggedIn);
  const admin = await request('/api/v1/admin/session', 200, { cookie: current });
  assert.equal((await admin.json()).role, 'ADMIN');
  await request(api + 'login', 403, { method: 'POST', body: { email, password, otp } });
  await request(api + 'logout', 204, { method: 'POST', cookie: current });
  await request('/api/v1/admin/session', 401, { cookie: current });
  console.log('Staging staff provisioning, code replay denial and privileged-session revocation passed.');
}

try {
  await verifyStaff();
} finally {
  await db.$disconnect();
}
