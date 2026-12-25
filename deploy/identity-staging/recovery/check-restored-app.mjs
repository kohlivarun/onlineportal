import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createApp } from './dist/app.js';
import { tokenPattern } from './dist/auth/tokens.js';
import { config } from './dist/config.js';
import { db } from './dist/db.js';

const { REHEARSAL_PROBE_TOKEN: token, REHEARSAL_PROBE_ID: probeId, REHEARSAL_STEP: step } = process.env;
assert.match(token ?? '', tokenPattern);
assert.match(probeId ?? '', /^[a-f0-9]{12}$/);
assert.ok(['candidate', 'rollback', 'roll-forward'].includes(step));
assert.equal(config.APP_ORIGIN, 'http://127.0.0.1:18148');
const target = new URL(config.DATABASE_URL);
assert.equal(target.hostname, '127.0.0.1');
assert.equal(target.pathname, '/classroom_stage');
assert.equal(target.username, 'classroom_stage_app');

async function get(path, status, cookie) {
  const response = await fetch(config.APP_ORIGIN + path, {
    redirect: 'manual', headers: cookie ? { Cookie: cookie } : {}, signal: AbortSignal.timeout(5000),
  });
  assert.equal(response.status, status, path);
  assert.ok(response.headers.get('x-request-id'), path + ' has a request ID');
  const json = response.headers.get('content-type')?.includes('application/json');
  return { headers: response.headers, json: json ? await response.json() : (await response.text(), null) };
}

let server;
try {
  const [role] = await db.$queryRaw`
    SELECT current_user AS username, current_database() AS database,
      has_schema_privilege(current_user, 'public', 'CREATE') AS can_create_schema_objects,
      has_table_privilege(current_user, 'public._prisma_migrations', 'SELECT') AS can_read_migration_history,
      has_table_privilege(current_user, 'public."Enrollment"', 'SELECT') AS can_read_enrollments
  `;
  assert.deepEqual(role, {
    username: 'classroom_stage_app', database: 'classroom_stage',
    can_create_schema_objects: false, can_read_migration_history: false, can_read_enrollments: true,
  });

  const displayName = 'Synthetic restore probe ' + probeId;
  if (step === 'candidate') {
    const fixture = await db.user.create({ data: { displayName, verifiedAt: new Date() } });
    await db.session.create({ data: {
      userId: fixture.id, tokenDigest: createHash('sha256').update(token).digest('hex'),
      expiresAt: new Date(Date.now() + 120_000),
    } });
  }
  server = createApp({ providers: {} }).listen(config.PORT, '127.0.0.1');
  await once(server, 'listening');

  assert.deepEqual((await get('/health/ready', 200)).json, { status: 'ready' });
  const homepage = await get('/', 200);
  assert.ok(homepage.headers.get('content-security-policy'));
  assert.equal((await get('/app/classroom', 303)).headers.get('location'), '/sign-in');
  const cookie = 'classroom_session=' + token;
  await get('/app/classroom', 200, cookie);
  assert.deepEqual((await get('/api/v1/learning/enrollments', 200, cookie)).json, []);
  await get('/api/v1/admin/session', 403, cookie);
  const restored = await db.user.findFirstOrThrow({ where: { displayName }, select: { role: true } });
  assert.equal(restored.role, 'STUDENT');
  console.log(step + ': restored database readiness, retained session, learner access and runtime restrictions passed');
} finally {
  if (server) await new Promise(resolve => server.close(resolve));
  await db.$disconnect();
}
