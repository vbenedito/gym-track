/** Percent (0 to 100, whole number) of the file read. The text can be shorter than the file in bytes, so it is clamped. */
export function percentRead(chars: number, fileSize: number): number {
  if (!(fileSize > 0)) return 0;
  return Math.max(0, Math.min(100, Math.floor((chars / fileSize) * 100)));
}

/** Posts at most one progress message per `minIntervalMs`, and only when the percent changed. */
export function createProgressThrottle(minIntervalMs = 100) {
  let lastPercent = -1;
  let lastAt = Number.NEGATIVE_INFINITY;
  return function shouldPost(percent: number, nowMs: number): boolean {
    if (percent === lastPercent || nowMs - lastAt < minIntervalMs) return false;
    lastPercent = percent;
    lastAt = nowMs;
    return true;
  };
}
