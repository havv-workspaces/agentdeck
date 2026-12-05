import type { Snapshot } from "../shared/protocol";

/**
 * Content fingerprint of a snapshot: everything except the fields that change on every build
 * regardless of data: generatedAt (the build clock) and hardware (a fresh sample each time).
 * Those are refreshed on a heartbeat instead (see shouldPost).
 */
export function snapshotKey(s: Snapshot): string {
  const { generatedAt: _g, hardware: _h, ...rest } = s;
  return JSON.stringify(rest);
}

/**
 * Post when forced (new/visible webview, user refresh), when the content changed, or when the heartbeat
 * elapsed so hardware stats, the CPU sparkline and the "x ago" labels (derived from generatedAt) stay fresh.
 */
export function shouldPost(
  last: { key: string; at: number } | undefined,
  key: string,
  now: number,
  heartbeatMs: number,
  force = false,
): boolean {
  return force || !last || last.key !== key || now - last.at >= heartbeatMs;
}
