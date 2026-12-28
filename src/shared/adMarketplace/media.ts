/** Only HTTPS-hosted MP4/WebM files are accepted as ad video creatives. */
export function isSafeAdVideoUrl(value: unknown): boolean {
  if (typeof value !== 'string' || value.length > 500) return false;
  try {
    const url = new URL(value.trim());
    return url.protocol === 'https:' && !url.username && !url.password && /\\.(mp4|webm)$/i.test(url.pathname);
  } catch {
    return false;
  }
}

/** Poster URLs for video campaigns must be hosted over HTTPS. */
export function isSafeAdPosterUrl(value: unknown): boolean {
  if (typeof value !== 'string' || value.length > 500) return false;
  try {
    const url = new URL(value.trim());
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch {
    return false;
  }
}
