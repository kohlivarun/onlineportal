import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const backend = resolve(process.env.CLASSROOM_BACKEND_DIR ?? fileURLToPath(new URL('../../backend', import.meta.url)));
const requireBackend = createRequire(resolve(backend, 'package.json'));

export const { z } = requireBackend('zod');
export const { config } = await import(pathToFileURL(resolve(backend, 'dist/config.js')).href);
export const { db } = await import(pathToFileURL(resolve(backend, 'dist/db.js')).href);
