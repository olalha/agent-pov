// The 3D canvas keeps no copy of its last frame and lets the browser pick the GPU (src/gl-options.ts); whatever
// reads its pixels does so right after a frame is drawn (Stage.capture, Stage.rendered).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { glOptions } from '../src/gl-options.ts';

test('no kept drawing buffer, no high-performance GPU; MSAA as the room asks', () => {
  assert.deepEqual(glOptions(true), { antialias: true, preserveDrawingBuffer: false, powerPreference: 'default' });
  assert.equal(glOptions(false).antialias, false);
});

test('the page and its tools read the 3D canvas only right after a frame is drawn', () => {
  const dir = (d: string) => readdirSync(new URL(d, import.meta.url)).filter(f => /\.ts$/.test(f)).map(f => [`${d}${f}`, readFileSync(new URL(`${d}${f}`, import.meta.url), 'utf8')] as const);
  const files = [...dir('../src/'), ...dir('../tools/')];
  for (const [f, src] of files) {
    assert.doesNotMatch(src, /domElement\.(toDataURL|toBlob|captureStream)\(/, `${f}: reads the canvas outside capture()`);
    assert.doesNotMatch(src, /drawImage\([\w.]*renderer\.domElement/, `${f}: draws the canvas outside capture()`);
  }
  const exp = readFileSync(new URL('../src/export.ts', import.meta.url), 'utf8');
  assert.match(exp, /stage\.rendered\.add\(copy\)/, 'the video takes each frame as the stage draws it');
  const stage = readFileSync(new URL('../src/stage.ts', import.meta.url), 'utf8');
  assert.match(stage, /new THREE\.WebGLRenderer\(glOptions\(/);
});
