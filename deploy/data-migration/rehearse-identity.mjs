import { readFile } from 'node:fs/promises';
import { config, db } from './classroom.mjs';
import { rehearseOneAuthImport } from './import-oneauth.mjs';

try {
  const [file, action] = process.argv.slice(2);
  if (!file || (action && action !== '--apply')) throw new Error('Pass a JSON fixture and optionally --apply.');
  const target = new URL(config.DATABASE_URL);
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname) &&
    target.pathname.startsWith('/classroom_');
  const staging = target.hostname === 'db' && target.pathname === '/classroom_stage' &&
    target.username === 'classroom_stage_app';
  if (!local && !staging) throw new Error('Rehearsal requires an isolated Classroom database.');
  if (staging) {
    const [connected] = await db.$queryRaw`
      SELECT current_database() AS database, current_user AS role
    `;
    if (connected.database !== 'classroom_stage' || connected.role !== 'classroom_stage_app') {
      throw new Error('Staging identity connection is misconfigured.');
    }
  }
  const maxBytes = 512_000;
  let json;
  if (file === '-') {
    const chunks = [];
    let size = 0;
    for await (const value of process.stdin) {
      const chunk = Buffer.from(value);
      size += chunk.length;
      if (size > maxBytes) throw new Error('Fixture is too large.');
      chunks.push(chunk);
    }
    json = Buffer.concat(chunks).toString('utf8');
  } else {
    const bytes = await readFile(file);
    if (bytes.length > maxBytes) throw new Error('Fixture is too large.');
    json = bytes.toString('utf8');
  }
  const result = await rehearseOneAuthImport(JSON.parse(json), action === '--apply');
  console.log(JSON.stringify(result));
  if (result.conflicts) process.exitCode = 1;
} catch {
  console.error('Identity rehearsal failed. Check the input and the isolated Classroom database.');
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
