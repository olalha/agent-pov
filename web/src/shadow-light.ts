// A light's shadow switched on or off without changing what the room's programs are compiled for. three compiles the
// number of shadow-casting lights into every lit program, so turning `castShadow` off and on (a sun that sets, a lamp
// at night) would recompile the whole room in the middle of a frame: a freeze of seconds on a slow GPU. Instead the light
// keeps casting; "off" makes its shadow have no effect (`shadow.intensity` 0, a uniform: the picture is exactly that of
// an unshadowed light) and its map is no longer drawn (`autoUpdate` off); "on" draws it again on the next shadow pass.
import type * as THREE from 'three';

export function shadowOn(light: THREE.Light & { shadow?: THREE.LightShadow }, on: boolean): void {
  const s = light.shadow; if (!s) return;
  if (s.autoUpdate === on && s.intensity === (on ? 1 : 0)) return;
  s.intensity = on ? 1 : 0; s.autoUpdate = on; if (on) s.needsUpdate = true;
}
