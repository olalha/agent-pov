// The laptop's canvas is redrawn only when its picture changes (src/canvas-record.ts): stand-in contexts that
// keep their state like a 2D context and list what was drawn on them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CanvasRecorder } from '../src/canvas-record.ts';

class FakeGradient { stops: Array<[number, string]> = []; kind: string; args: number[]; constructor(kind: string, args: number[]) { this.kind = kind; this.args = args; } addColorStop(o: number, c: string) { this.stops.push([o, c]); } }
/** A stand-in 2D context: state with save/restore, a transform, and a list of what was drawn (with the state it was drawn in). */
class FakeCtx {
  fillStyle: unknown = '#000000'; strokeStyle: unknown = '#000000'; font = '10px sans-serif'; textAlign = 'start'; textBaseline = 'alphabetic';
  globalAlpha = 1; globalCompositeOperation = 'source-over'; lineWidth = 1; lineCap = 'butt'; lineJoin = 'miter'; miterLimit = 10; lineDashOffset = 0;
  imageSmoothingEnabled = true; shadowBlur = 0; shadowColor = 'rgba(0, 0, 0, 0)'; shadowOffsetX = 0; shadowOffsetY = 0; direction = 'ltr';
  t = [1, 0, 0, 1, 0, 0]; stack: unknown[] = []; drawn: string[] = []; measured = 0;
  private paint(what: string) { const f = this.fillStyle instanceof FakeGradient ? `grad(${this.fillStyle.args}|${this.fillStyle.stops})` : this.fillStyle; this.drawn.push(`${what} fill=${f} font=${this.font} align=${this.textAlign} t=${this.t}`); }
  save() { this.stack.push([this.fillStyle, this.font, this.textAlign, [...this.t]]); }
  restore() { const s = this.stack.pop() as [unknown, string, string, number[]] | undefined; if (s) [this.fillStyle, this.font, this.textAlign, this.t] = s; }
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number) { this.t = [a, b, c, d, e, f]; }
  getTransform() { const [a, b, c, d, e, f] = this.t as [number, number, number, number, number, number]; return { a, b, c, d, e, f }; }
  translate(x: number, y: number) { this.t = [this.t[0]!, this.t[1]!, this.t[2]!, this.t[3]!, this.t[4]! + x, this.t[5]! + y]; }
  beginPath() {} moveTo() {} lineTo() {}
  fillRect(x: number, y: number, w: number, h: number) { this.paint(`rect ${x},${y},${w},${h}`); }
  fillText(s: string, x: number, y: number) { this.paint(`text ${s} ${x},${y}`); }
  fill() { this.paint('fill'); }
  measureText(s: string) { this.measured++; return { width: s.length * (this.font.startsWith('bold') ? 7 : 6) }; }
  createLinearGradient(...a: number[]) { return new FakeGradient('linear', a); }
}
const pair = () => { const real = new FakeCtx(), probe = new FakeCtx(); return { real, probe, rec: new CanvasRecorder(real as unknown as CanvasRenderingContext2D, probe as unknown as CanvasRenderingContext2D) }; };
/** The same picture drawn straight onto a context (what the laptop did before): the reference. */
const direct = (paint: (g: CanvasRenderingContext2D) => void) => { const c = new FakeCtx(); paint(c as unknown as CanvasRenderingContext2D); return c.drawn; };

test('a frame like the last one is not drawn again; a changed one is drawn whole', () => {
  const { real, rec } = pair();
  const paint = (word: string) => (g: CanvasRenderingContext2D) => { g.fillStyle = '#141826'; g.fillRect(0, 0, 480, 300); g.font = 'bold 10px x'; g.fillText(word, 7, 8); };
  assert.equal(rec.frame(paint('Desktop')), true);
  assert.deepEqual(real.drawn, direct(paint('Desktop')));
  // the second frame starts from the colour and font the first one left (the first started from the defaults): once more
  assert.equal(rec.frame(paint('Desktop')), true);
  real.drawn = [];
  assert.equal(rec.frame(paint('Desktop')), false, 'the same picture from the same start: nothing drawn');
  assert.equal(rec.frame(paint('Desktop')), false);
  assert.deepEqual(real.drawn, []);
  assert.equal(rec.frame(paint('Terminal')), true, 'one word changed: drawn again');
  assert.deepEqual(real.drawn.slice(-1), direct(paint('Terminal')).slice(-1));
  assert.equal(rec.played, 3); assert.equal(rec.skipped, 2);
});

test('a frame that leans on the state the last one left draws with it (the start state is part of the frame)', () => {
  const { real, rec } = pair();
  // frame 1 leaves the alignment at right; frame 2 draws text without setting it
  rec.frame(g => { g.textAlign = 'right'; g.fillText('a', 1, 1); });
  rec.frame(g => { g.fillText('b', 2, 2); });
  assert.match(real.drawn.at(-1)!, /^text b .* align=right/);
  // the same commands again, now from a start where the alignment is right in both: no redraw
  real.drawn = [];
  assert.equal(rec.frame(g => { g.fillText('b', 2, 2); }), false);
  // a command that changes only what the next frame starts from still counts
  assert.equal(rec.frame(g => { g.fillText('b', 2, 2); g.textAlign = 'center'; }), true);
  assert.equal(rec.frame(g => { g.fillText('b', 2, 2); g.textAlign = 'center'; }), true, 'it starts from center now: a different frame');
  assert.match(real.drawn.at(-1)!, /align=center/);
});

test('what the drawing code reads back comes from the probe, as it would from the real context', () => {
  const { real, probe, rec } = pair();
  let width = 0, font = '';
  rec.frame(g => { g.font = 'bold 10px x'; width = g.measureText('abc').width; font = g.font; g.save(); g.font = '9px y'; g.restore(); font += '|' + g.font; });
  assert.equal(width, 21); assert.equal(font, 'bold 10px x|bold 10px x');
  assert.equal(probe.measured, 1); assert.equal(real.measured, 0, 'measuring never touches the real canvas');
});

test('gradients compare by what they are, and are made afresh on the real canvas', () => {
  const { real, rec } = pair();
  const paint = (top: string) => (g: CanvasRenderingContext2D) => { const gr = g.createLinearGradient(0, 0, 0, 300); gr.addColorStop(0, top); gr.addColorStop(1, '#141826'); g.fillStyle = gr; g.fillRect(0, 0, 480, 300); };
  assert.equal(rec.frame(paint('#1d2438')), true);
  assert.deepEqual(real.drawn, direct(paint('#1d2438')));
  rec.frame(paint('#1d2438')); // starts from the gradient the first frame left set
  assert.equal(rec.frame(paint('#1d2438')), false, 'a new gradient object with the same stops: the same picture');
  assert.equal(rec.frame(paint('#ff0000')), true, 'a different stop: drawn again');
  assert.match(real.drawn.at(-1)!, /grad\(0,0,0,300\|0,#ff0000,1,#141826\)/);
  // the next frame starts with that gradient still set: it compares by content too
  assert.equal(rec.frame(g => g.fillRect(1, 1, 1, 1)), true);
  assert.equal(rec.frame(g => g.fillRect(1, 1, 1, 1)), false);
  assert.match(real.drawn.at(-1)!, /^rect 1,1,1,1 fill=grad/);
});

test('the transform a frame starts from is part of it; invalidate() forces the next frame onto the canvas', () => {
  const { real, rec } = pair();
  rec.frame(g => { g.setTransform(3, 0, 0, 3, 0, 0); g.fillRect(0, 0, 1, 1); });
  rec.frame(g => { g.translate(5, 0); g.fillRect(0, 0, 1, 1); });
  assert.match(real.drawn.at(-1)!, /t=3,0,0,3,5,0/);
  real.drawn = [];
  rec.invalidate();
  assert.equal(rec.frame(g => { g.translate(5, 0); g.fillRect(0, 0, 1, 1); }), true);
  assert.match(real.drawn.at(-1)!, /t=3,0,0,3,10,0/);
});
