// How the 3D canvas's drawing context is made. Pure: tested in web/tests/gl-options.test.ts.
//
// - The drawing buffer is not kept after the page shows a frame (preserveDrawingBuffer off): keeping it costs a
//   full-frame copy on many GPUs and spoils phones' tile-based GPUs' fast path, for a room that is drawn ~30–60
//   times a second for hours. So nothing reads the canvas later: whatever needs its pixels (a still, a clip, the
//   video export) reads them right after a frame is drawn, in the same task (Stage.capture renders one and reads
//   it; Stage.rendered runs a reader after each frame the loop draws).
// - The browser picks the GPU (no 'high-performance'): that wakes a laptop's second, discrete GPU (fan, heat,
//   battery) for a room meant to idle for hours.
export function glOptions(antialias: boolean): WebGLContextAttributes {
  return { antialias, preserveDrawingBuffer: false, powerPreference: 'default' };
}
