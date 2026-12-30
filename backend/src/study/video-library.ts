import { z } from 'zod';
import { config } from '../config.js';
import { ApiError } from '../errors.js';
import { videoReference } from './video.js';

export const libraryVideoId = z.string().trim().refine(value => videoReference(value)?.provider === 'vdocipher');
export const libraryQuery = z.object({
  q: z.string().trim().max(120).default(''),
  page: z.coerce.number().int().min(1).max(500).default(1),
}).strict();

const providerVideo = z.object({
  id: libraryVideoId,
  title: z.string().nullish(),
  length: z.number().finite().nonnegative().nullish(),
  status: z.string().nullish(),
}).transform(video => ({
  id: video.id,
  title: video.title?.trim().slice(0, 255) || 'Untitled video',
  durationSeconds: video.length ? Math.round(video.length) : null,
  status: video.status ?? null,
}));
const providerList = z.object({ count: z.number().int().nonnegative(), rows: z.array(providerVideo).max(40) });
const limit = 20;
const cache = new Map<string, { expires: number; value: z.output<typeof providerList> }>();

async function providerRequest<T>(path: string, schema: z.ZodType<T>, detail = false) {
  if (!config.VDOCIPHER_API_SECRET) {
    throw new ApiError(503, 'VIDEO_LIBRARY_UNAVAILABLE', 'VdoCipher is not configured for this environment.');
  }
  try {
    const response = await fetch('https://dev.vdocipher.com/api/videos' + path, {
      headers: { Accept: 'application/json', Authorization: 'Apisecret ' + config.VDOCIPHER_API_SECRET },
      signal: AbortSignal.timeout(8000), redirect: 'error',
    });
    if (detail && response.status === 404) throw new ApiError(404, 'VIDEO_NOT_FOUND', 'No video with that ID was found in the configured VdoCipher library.');
    if (response.status === 429) throw new ApiError(429, 'VIDEO_LIBRARY_RATE_LIMITED', 'VdoCipher is busy. Try again shortly.');
    if (!response.ok) throw new Error('Video library request failed.');
    return schema.parse(await response.json());
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(503, 'VIDEO_LIBRARY_UNAVAILABLE', 'Could not reach the VdoCipher library. Try again shortly.');
  }
}

export async function searchVideoLibrary({ q, page }: z.output<typeof libraryQuery>) {
  const query = new URLSearchParams({ page: String(page), limit: String(limit), ...(q && { q }) }).toString();
  const cached = cache.get(query);
  if (cached && cached.expires > Date.now()) {
    return { ...cached.value, hasNext: page < 500 && page * limit < cached.value.count };
  }
  const value = await providerRequest('?' + query, providerList);
  if (cache.size >= 100) {
    const oldest = cache.keys().next().value;
    if (oldest) cache.delete(oldest);
  }
  cache.set(query, { value, expires: Date.now() + 120_000 });
  return { ...value, hasNext: page < 500 && page * limit < value.count };
}

export async function verifyLibraryVideo(id: string) {
  const video = await providerRequest('/' + encodeURIComponent(id), providerVideo, true);
  if (video.id !== id) throw new ApiError(503, 'VIDEO_LIBRARY_UNAVAILABLE', 'The video library returned an unexpected reference.');
  return video;
}
