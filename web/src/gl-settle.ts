// "The graphics driver has finished the programs issued so far", waited for without ever blocking the page (see
// compile-steps.ts for why asking too early freezes it). Where the browser has KHR_parallel_shader_compile, each
// program's own completion status; otherwise a fence placed after them, its status read between tasks.
import type * as THREE from 'three';
import { until } from './compile-steps.ts';

const tick = () => new Promise<void>(ok => setTimeout(ok, 8));

/** Resolves once the driver has finished every program `r` has issued so far (`skip`: programs known to be done). */
export async function driverDone(r: THREE.WebGLRenderer, skip?: { has(p: object): boolean }): Promise<void> {
  const gl = r.getContext() as WebGL2RenderingContext;
  if (gl.isContextLost()) return;
  if (r.extensions.has('KHR_parallel_shader_compile')) {
    const open = ((r.info.programs ?? []) as unknown as Array<{ isReady(): boolean }>).filter(p => !skip?.has(p));
    await until(() => open.every(p => p.isReady()), tick);
    return;
  }
  const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0); gl.flush();
  if (!sync) return;
  try { await until(() => gl.isContextLost() || gl.getSyncParameter(sync, gl.SYNC_STATUS) === gl.SIGNALED, tick); } finally { gl.deleteSync(sync); }
}
