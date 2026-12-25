export const bucketSeconds = 5;

export function watchCoverage(buckets: number, duration: number | null) {
  const watchedSeconds = buckets * bucketSeconds;
  return {
    estimatedWatchedSeconds: watchedSeconds,
    estimatedCoverage: duration ? Math.min(100, Math.floor(100 * watchedSeconds / duration)) : null,
  };
}
