import { createReadStream } from 'node:fs';
import { config, db } from './classroom.mjs';
import { reconcileAccess } from './reconcile-access.mjs';

try {
  const args = process.argv.slice(2);
  if (args.length !== 1) throw new Error('Provide one approved fixture file, or - for stdin.');
  const url = new URL(config.DATABASE_URL);
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) && /^\/classroom_[a-zA-Z0-9_]+$/.test(url.pathname);
  const staging = url.hostname === 'db' && url.pathname === '/classroom_stage' && url.username === 'classroom_stage_app';
  if (!local && !staging) throw new Error('Choose an isolated Classroom rehearsal database.');
  if (staging) {
    const [target] = await db.$queryRaw`SELECT current_database() AS name, current_user AS role`;
    if (target.name !== 'classroom_stage' || target.role !== 'classroom_stage_app') throw new Error('Unexpected staging database.');
  }
  const stream = args[0] === '-' ? process.stdin : createReadStream(args[0]);
  const chunks = [];
  let size = 0;
  for await (const chunk of stream) {
    const bytes = Buffer.from(chunk);
    size += bytes.length;
    if (size > 512_000) throw new Error('Fixture exceeds the byte limit.');
    chunks.push(bytes);
  }
  const report = await reconcileAccess(JSON.parse(Buffer.concat(chunks).toString('utf8')));
  console.log(JSON.stringify(report));
  if (report.matched !== report.checked) process.exitCode = 1;
} catch {
  console.error('Access rehearsal failed. Check the approved fixture and isolated target.');
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
