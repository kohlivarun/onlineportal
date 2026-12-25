import { constants } from 'node:fs';
import { open, realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { Request, Response } from 'express';
import { ApiError } from '../errors.js';

const missing = () => new ApiError(404, 'FILE_UNAVAILABLE', 'This file is not available.');
export const privateFilesUnavailable = () => new ApiError(503, 'DELIVERY_PENDING', 'Protected file delivery is not configured yet.');
export type PrivateAsset = { key: string; title: string; type: 'PDF' | 'ZIP' };

const formats = {
  PDF: { mime: 'application/pdf', extension: 'pdf', prefixes: [Buffer.from('%PDF-')] },
  ZIP: { mime: 'application/zip', extension: 'zip', prefixes: [Buffer.from([0x50, 0x4b, 3, 4]), Buffer.from([0x50, 0x4b, 5, 6])] },
};

export async function sendPrivateFile(req: Request, res: Response, directory: string | undefined, asset: PrivateAsset) {
  if (!directory) throw privateFilesUnavailable();
  const segments = asset.key.split('/');
  if (!/^[A-Za-z0-9][A-Za-z0-9._/-]{0,399}$/.test(asset.key) ||
    segments.some(segment => !segment || segment === '.' || segment === '..')) throw missing();

  const root = await realpath(directory).catch(() => { throw privateFilesUnavailable(); });
  const path = await realpath(resolve(root, asset.key)).catch(() => { throw missing(); });
  const within = relative(root, path);
  if (!within || isAbsolute(within) || within === '..' || within.startsWith('..' + sep)) throw missing();

  const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW).catch(() => { throw missing(); });
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size < 5 || info.size > 100 * 1024 * 1024) throw missing();
    const signature = Buffer.alloc(5);
    const { bytesRead } = await file.read(signature, 0, signature.length, 0);
    const format = formats[asset.type];
    if (!format.prefixes.some(prefix => bytesRead >= prefix.length && signature.subarray(0, prefix.length).equals(prefix))) throw missing();

    const name = asset.title.replace(/[\x00-\x1F\x7F/\\]/gu, '').trim() || 'classroom-file';
    res.attachment(name + '.' + format.extension).type(format.mime).set({
      'Cache-Control': 'private, no-store', 'Content-Length': String(info.size),
      'Cross-Origin-Resource-Policy': 'same-origin', 'X-Content-Type-Options': 'nosniff',
    });
    if (req.method === 'HEAD') res.end();
    else await pipeline(file.createReadStream({ start: 0, autoClose: false }), res);
  } finally {
    await file.close();
  }
}
