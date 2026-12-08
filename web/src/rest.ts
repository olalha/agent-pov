// The rest cap: the menu and Zen can stay open for hours. While the head is still (it breathes and sways, but
// turns slower than REST_TURN degrees a second, leans slower than REST_LEAN metres a second and doesn't zoom)
// they draw about REST_FPS frames a second instead of on every display refresh (60, 120 or more). A still
// picture looks the same at 30 frames a second; a glance or a tilt runs at the full rate from its next frame.
// Pure (three.js maths only): tested in web/tests/rest.test.ts.
import type * as THREE from 'three';

export const REST_FPS = 30, REST_TURN = 3, REST_LEAN = 0.02, REST_ZOOM = 0.5;

/** Where the eye was: orientation, position, vertical fov (degrees). */
export interface Pose { q: THREE.Quaternion; p: THREE.Vector3; fov: number }

/** Did the head stay still between two poses `dt` seconds apart (see above)? A long gap (a stall, a hidden tab) says nothing: no. */
export function headStill(a: Pose, b: Pose, dt: number): boolean {
  if (!(dt > 0 && dt < 0.5)) return false;
  const turn = 2 * Math.acos(Math.min(1, Math.abs(a.q.dot(b.q)))) * 180 / Math.PI;
  return turn / dt < REST_TURN && a.p.distanceTo(b.p) / dt < REST_LEAN && Math.abs(a.fov - b.fov) / dt < REST_ZOOM;
}

/**
 * The pacing at rest: one frame every n-th display refresh, n the whole number of refreshes nearest a REST_FPS frame
 * (60 Hz: 2, 100 Hz: 3, 120 Hz: 4, 144 Hz: 5, 240 Hz: 8), so the frames drawn are always evenly spaced. Refreshes are
 * counted, not milliseconds: a timestamp's jitter can't tip one frame early and the next late (a 3-4-3 cadence, which
 * judders, on a 100, 165 or 240 Hz display). The refresh interval is the mean of the last gaps between refreshes
 * (a frame the page dropped left out: a gap half as long again as their median, or more), and n sticks until the display's rate clearly
 * calls for another (a rate halfway between two, 75 or 165 Hz, never flips between them).
 */
export class RestPacer {
  private gaps: number[] = []; private last = -Infinity; private since = 0; private n = 0;
  /** A display refresh at `now` (each requestAnimationFrame): leave it out? `fps` 0: no cap. */
  skip(now: number, atRest: boolean, fps: number): boolean {
    const d = now - this.last; this.last = now;
    if (d > 0 && d < 100) { this.gaps.push(d); if (this.gaps.length > 30) this.gaps.shift(); }
    if (!(fps > 0 && atRest)) { this.since = 0; return false; }
    if (++this.since < this.every(fps)) return true;
    this.since = 0; return false;
  }
  /** Refreshes per frame drawn at rest. */
  every(fps: number): number {
    const x = 1000 / fps / this.refreshMs();
    if (!this.n || Math.abs(x - this.n) > 0.8) this.n = Math.max(1, Math.round(x));
    return this.n;
  }
  /** The display's refresh interval (ms): the mean of the last gaps, dropped frames left out (60 Hz until there are a few). */
  refreshMs(): number {
    if (this.gaps.length < 3) return 1000 / 60;
    const med = [...this.gaps].sort((a, b) => a - b)[this.gaps.length >> 1]!, kept = this.gaps.filter(g => g < med * 1.5);
    return kept.reduce((a, b) => a + b, 0) / kept.length;
  }
}
