/** Weak ETag for view version (RFC 7232 style). */
export function etagForViewVersion(version: number): string {
  return `W/"v${version}"`;
}

export function ifNoneMatchSatisfied(
  header: string | undefined,
  etag: string,
): boolean {
  if (!header?.trim()) return false;
  for (const part of header.split(',')) {
    const p = part.trim();
    if (p === '*' || p === etag) return true;
  }
  return false;
}

/** True if the client's If-Modified-Since is at or after the resource time (second precision). */
export function ifModifiedSinceNotModified(
  header: string | undefined,
  updatedAt: Date | null | undefined,
): boolean {
  if (!header?.trim() || !updatedAt) return false;
  const since = new Date(header);
  if (Number.isNaN(since.getTime())) return false;
  const resSec = Math.floor(updatedAt.getTime() / 1000);
  const imsSec = Math.floor(since.getTime() / 1000);
  return resSec <= imsSec;
}
