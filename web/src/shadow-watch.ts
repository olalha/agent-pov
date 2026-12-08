// Shadow maps are drawn again only when what they show has changed.
//
// A shadow map is a depth picture of the room taken from a light. It depends only on that light (where it
// is, where it points, its shadow camera and map size) and on the things that cast shadows (where they are,
// their shape, whether they show). In most rooms none of that moves for minutes, yet three redraws the maps
// on every frame by default: up to half of a frame's draw calls. Each frame the stage draws, it lists those inputs as numbers
// and compares them with the last drawn frame's; the maps are redrawn only when the lists differ, so a moving
// caster (a fan, a cat, the sun at another hour) still updates them on the very frame it moves.
import type * as THREE from 'three';

let nextId = 1;
const ids = new WeakMap<object, number>();
/** A stable number for an object (an attribute or a map can be replaced by a new object with the same version). */
const idOf = (o: object | null | undefined): number => { if (!o) return -1; let n = ids.get(o); if (n === undefined) ids.set(o, n = nextId++); return n; };

type Caster = THREE.Mesh & { isInstancedMesh?: boolean; instanceMatrix?: THREE.BufferAttribute; count?: number; isPoints?: boolean; isLine?: boolean };
type ShadowLight = THREE.Light & { isLight: true; target?: THREE.Object3D; angle?: number; distance?: number; shadow: THREE.LightShadow & { focus?: number; camera: THREE.Camera & Record<string, unknown> } };
const CAM = ['near', 'far', 'left', 'right', 'top', 'bottom', 'fov', 'zoom', 'aspect'] as const;

export class ShadowWatch {
  private cur: number[] = []; private prev: number[] = [];
  private pending = false; private turn = 0;

  /**
   * For a frame about to be drawn: draw its shadow maps again? Yes when something they show changed since they were
   * last drawn; with `every` > 1 (low quality) on every `every`-th such frame, a change waiting for its turn. Ask
   * only for frames that are drawn: a frame left out (a panel open over the room draws every other one) never uses
   * a change up, so the next drawn frame shows it.
   */
  due(scene: THREE.Scene, type: number, every = 1): boolean {
    if (this.changed(scene, type)) this.pending = true;
    if (!this.pending || this.turn++ % every !== 0) return false;
    this.pending = false;
    return true;
  }

  /** Has anything a shadow map shows changed since the last call? (true on the first call and after a scene swap) */
  changed(scene: THREE.Scene, type: number): boolean {
    const s = this.cur; s.length = 0; s.push(type);
    // the renderer brings world matrices up to date when it draws; do it first so this frame's moves count now
    scene.updateMatrixWorld();
    scene.traverseVisible((o) => {
      const l = o as unknown as ShadowLight;
      if (l.isLight) {
        if (!l.castShadow || !l.shadow) return;
        s.push(-2, idOf(l), l.layers.mask, idOf(l.shadow.map), l.shadow.mapSize.x, l.shadow.mapSize.y, l.angle ?? 0, l.distance ?? 0, l.shadow.focus ?? 1, l.shadow.autoUpdate ? 1 : 0, l.shadow.needsUpdate ? 1 : 0);
        push16(s, l.matrixWorld.elements);
        if (l.target) push16(s, l.target.matrixWorld.elements);
        for (const k of CAM) s.push(Number(l.shadow.camera[k] ?? 0));
        return;
      }
      const m = o as Caster;
      if (!m.castShadow || !(m.isMesh || m.isPoints || m.isLine)) return;
      const g = m.geometry, pos = g?.attributes?.position as (THREE.BufferAttribute & { version?: number }) | undefined;
      s.push(-1, idOf(m), m.layers.mask, idOf(g), idOf(pos), pos?.version ?? -1, idOf(g?.index), g?.index?.version ?? -1, g?.drawRange.start ?? 0, g?.drawRange.count ?? 0);
      for (const mat of Array.isArray(m.material) ? m.material : [m.material]) s.push(idOf(mat), mat ? mat.version + (mat.visible ? 0 : 0.5) : -1);
      if (m.isInstancedMesh) s.push(m.count ?? 0, idOf(m.instanceMatrix), m.instanceMatrix?.version ?? -1);
      if (m.morphTargetInfluences) s.push(...m.morphTargetInfluences);
      push16(s, m.matrixWorld.elements);
    });
    const a = this.cur, b = this.prev;
    this.cur = b; this.prev = a;
    if (a.length !== b.length) return true;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return true;
    return false;
  }
}

function push16(s: number[], e: ArrayLike<number>): void { for (let i = 0; i < 16; i++) s.push(e[i]!); }
