import { z } from 'zod';
import { config } from '../config.js';
import { ApiError } from '../errors.js';

export type PlaybackProvider = (videoId: string, ttl: number) => Promise<{ otp: string; playbackInfo: string }>;
const response = z.object({ otp: z.string().min(1).max(2048), playbackInfo: z.string().min(1).max(8192) });

export function videoReference(value: string) {
  const youtube = /^youtube\/([A-Za-z0-9_-]{11})$/.exec(value);
  if (youtube) return { provider: 'youtube', videoId: youtube[1] } as const;
  if (/^[A-Za-z0-9_-]{8,100}$/.test(value)) return { provider: 'vdocipher', videoId: value } as const;
  return null;
}

export function configuredVideo(): PlaybackProvider | undefined {
  const secret = config.VDOCIPHER_API_SECRET;
  if (!secret) return undefined;
  return async (id, ttl) => {
    try {
      const result = await fetch('https://dev.vdocipher.com/api/videos/' + encodeURIComponent(id) + '/otp', {
        method: 'POST', signal: AbortSignal.timeout(8000), redirect: 'error',
        headers: { Authorization: 'Apisecret ' + secret, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ttl }),
      });
      if (!result.ok) throw new Error('Playback provider refused the request.');
      return response.parse(await result.json());
    } catch {
      throw new ApiError(503, 'PLAYBACK_UNAVAILABLE', 'Video playback is temporarily unavailable.');
    }
  };
}
