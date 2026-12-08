// Draw a canvas only when its picture changes.
//
// The laptop's screen is a big 2D canvas (1440×900 on a desktop) that the room samples as a texture. Its
// desktop is drawn whole on every frame, but the picture changes a few times a second at most (a word
// lands, a game moves a step, the minute turns); redrawing it and sending 5 MB to the graphics chip on
// every frame would be the largest avoidable cost per frame. So the drawing code paints onto a recorder:
//   - every command and its arguments goes into the frame's log, and runs on a 1×1 probe canvas, whose
//     context answers what the drawing code asks back (measureText, the font or colour set now) exactly as
//     the real one would;
//   - at the end of the frame the log is compared with the last one; only when they differ is the log
//     played onto the real canvas (and the caller uploads it). The same commands from the same starting
//     state make the same pixels, so nothing that changes the picture can be missed, and nothing needs to
//     say "I changed".
// The log starts with the state the frame starts from (colours, font, alignment, transform), so a frame
// that leans on a setting left by the one before compares and plays correctly. Gradients compare by what
// they are (kind, points, stops), not by object, and are made afresh on the real context when played.
// Pure: no DOM needed (tested with stand-in contexts in web/tests/canvas-record.test.ts).

type Ctx = CanvasRenderingContext2D;
type Any = Record<string | symbol, unknown>;
interface GradSpec { kind: 'createLinearGradient' | 'createRadialGradient'; args: number[]; stops: Array<[number, string]> }

/** The state a frame starts from, read from the probe and logged first (and set on the real context when played). */
const STATE = ['fillStyle', 'strokeStyle', 'font', 'textAlign', 'textBaseline', 'globalAlpha', 'globalCompositeOperation',
  'lineWidth', 'lineCap', 'lineJoin', 'miterLimit', 'lineDashOffset', 'imageSmoothingEnabled', 'shadowBlur', 'shadowColor', 'shadowOffsetX', 'shadowOffsetY', 'direction'] as const;
/** Calls that only read: answered by the probe, never logged. */
const READS = new Set(['measureText', 'getTransform', 'getLineDash', 'isPointInPath', 'isPointInStroke', 'getContextAttributes', 'getImageData']);
const SET = '=';

export class CanvasRecorder {
  /** Draw on this: a CanvasRenderingContext2D whose commands are logged (see above). */
  readonly ctx: Ctx;
  /** Frames drawn onto the real canvas, and frames that matched the last one (for measurements). */
  played = 0; skipped = 0;
  private real: Ctx; private probe: Ctx;
  private cur: unknown[] = []; private prev: unknown[] = [];
  private grads = new WeakMap<object, GradSpec>();
  private calls = new Map<string | symbol, (...a: unknown[]) => unknown>();
  private dirty = true;

  constructor(real: Ctx, probe: Ctx) {
    this.real = real; this.probe = probe;
    this.ctx = new Proxy(probe as unknown as Any, {
      get: (_t, k) => {
        const v = (probe as unknown as Any)[k];
        return typeof v === 'function' ? this.calls.get(k) ?? this.wrap(k) : v;
      },
      set: (_t, k, v) => { (probe as unknown as Any)[k] = v; this.cur.push(SET, k, v); return true; },
    }) as unknown as Ctx;
  }

  /** Play the next frame onto the real canvas even if it matches (the real canvas was changed from outside). */
  invalidate(): void { this.dirty = true; }

  /** One frame: paint(ctx) is logged; true when the real canvas was redrawn (the picture changed). */
  frame(paint: (g: Ctx) => void): boolean {
    const log = this.cur, p = this.probe as unknown as Any;
    log.length = 0;
    for (const k of STATE) log.push(SET, k, p[k]);
    const m = this.probe.getTransform();
    log.push('setTransform', 6, m.a, m.b, m.c, m.d, m.e, m.f, 'beginPath', 0);
    this.probe.beginPath();
    try { paint(this.ctx); } finally { this.cur = this.prev; this.prev = log; }
    if (!this.dirty && this.same(log, this.cur)) { this.skipped++; return false; }
    this.dirty = false; this.played++;
    this.play(log);
    return true;
  }

  private wrap(k: string | symbol): (...a: unknown[]) => unknown {
    const probe = this.probe as unknown as Any, name = String(k);
    let f: (...a: unknown[]) => unknown;
    if (READS.has(name)) f = (...a) => (probe[k] as (...x: unknown[]) => unknown).apply(probe, a);
    else if (name === 'createLinearGradient' || name === 'createRadialGradient') {
      f = (...a) => {
        const gr = (probe[k] as (...x: unknown[]) => { addColorStop(o: number, c: string): void }).apply(probe, a);
        const spec: GradSpec = { kind: name, args: a as number[], stops: [] }, add = gr.addColorStop;
        gr.addColorStop = (o: number, c: string) => { add.call(gr, o, c); spec.stops.push([o, c]); };
        this.grads.set(gr, spec);
        return gr;
      };
    } else f = (...a) => { const r = (probe[k] as (...x: unknown[]) => unknown).apply(probe, a); this.cur.push(name, a.length, ...a); return r; };
    this.calls.set(k, f);
    return f;
  }

  // two logs are the same frame: same commands, same arguments (gradients by what they are, arrays by content)
  private same(a: unknown[], b: unknown[]): boolean {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      const x = a[i], y = b[i];
      if (x === y) continue;
      if (typeof x !== 'object' || typeof y !== 'object' || x === null || y === null) return false;
      const gx = this.grads.get(x), gy = this.grads.get(y);
      if (gx || gy) { if (!gx || !gy || !sameSpec(gx, gy)) return false; continue; }
      if (!Array.isArray(x) || !Array.isArray(y) || x.length !== y.length || x.some((v, j) => v !== y[j])) return false;
    }
    return true;
  }

  private play(log: unknown[]): void {
    const r = this.real as unknown as Any, made = new Map<GradSpec, unknown>();
    const value = (v: unknown) => {
      const spec = typeof v === 'object' && v !== null ? this.grads.get(v) : undefined;
      if (!spec) return v;
      let g = made.get(spec) as { addColorStop(o: number, c: string): void } | undefined;
      if (!g) { g = (r[spec.kind] as (...a: number[]) => typeof g).apply(r, spec.args)!; for (const [o, c] of spec.stops) g.addColorStop(o, c); made.set(spec, g); }
      return g;
    };
    for (let i = 0; i < log.length;) {
      const name = log[i] as string | symbol;
      if (name === SET) { r[log[i + 1] as string] = value(log[i + 2]); i += 3; continue; }
      const n = log[i + 1] as number;
      (r[name] as (...a: unknown[]) => unknown).apply(r, log.slice(i + 2, i + 2 + n));
      i += 2 + n;
    }
  }
}

const sameSpec = (a: GradSpec, b: GradSpec) => a.kind === b.kind && a.args.length === b.args.length && a.args.every((v, i) => v === b.args[i])
  && a.stops.length === b.stops.length && a.stops.every(([o, c], i) => o === b.stops[i]![0] && c === b.stops[i]![1]);
