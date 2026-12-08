// The menu and Zen draw at most REST_FPS frames a second while the head is still (src/rest.ts), and the quality
// governor never reads those slow-on-purpose frames as a slow device (src/quality.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { headStill, RestPacer, REST_FPS } from '../src/rest.ts';
import { Governor } from '../src/quality.ts';

const D = Math.PI / 180;
const pose = (yawDeg: number, x = 0, fov = 50) => ({ q: new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yawDeg * D, 0)), p: new THREE.Vector3(x, 1.2, 0), fov });

test('breathing and sway are still; a glance, a lean or a zoom is not', () => {
  assert.equal(headStill(pose(0), pose(0.01), 1 / 60), true, '0.6°/s: breathing');
  assert.equal(headStill(pose(0), pose(0.04), 1 / 60), true, '2.4°/s: the menu\'s slow look round');
  assert.equal(headStill(pose(0), pose(1), 1 / 60), false, '60°/s: a glance');
  assert.equal(headStill(pose(0), pose(0, 0.005), 1 / 60), false, '30 cm/s: leaning');
  assert.equal(headStill(pose(0), pose(0, 0, 49.9), 1 / 60), false, 'a zoom');
  assert.equal(headStill(pose(0), pose(0), 0), false, 'no time passed: no reading');
  assert.equal(headStill(pose(0), pose(0), 2), false, 'a long stall says nothing');
});

test('at rest a 60, 120 and 144 Hz display all draw about REST_FPS frames a second; moving or uncapped, every refresh', () => {
  for (const hz of [60, 120, 144]) {
    const p = new RestPacer(); let drawn = 0;
    for (let k = 0; k < hz * 10; k++) if (!p.skip(k * 1000 / hz, true, REST_FPS)) drawn++;
    assert.ok(Math.abs(drawn / 10 - 30) <= 2, `${hz} Hz: ${drawn / 10} frames a second`);
  }
  const p = new RestPacer(); let drawn = 0;
  for (let k = 0; k < 120; k++) if (!p.skip(k * 1000 / 120, k >= 60, k < 90 ? REST_FPS : 0)) drawn++;
  assert.equal(drawn, 60 + 7 + 30, 'a moving head, then 30 refreshes at rest (every fourth drawn, the first four after the last moving one), then no cap');
});

test('the governor drops quality on a slow device, but never for frames drawn slow on purpose', () => {
  let drops = 0;
  const slow = new Governor({ onDrop: () => drops++ });
  for (let t = 0; t < 10000; t += 50) slow.sample(t); // 20 fps for 10 s
  assert.equal(drops, 1);
  const rest = new Governor({ onDrop: () => drops++ });
  for (let t = 0; t < 60000; t += 40) rest.sample(t, true); // 25 fps under the rest cap for a minute
  for (let t = 60000; t < 62000; t += 16) rest.sample(t); // then 2 s at full speed
  assert.equal(drops, 1, 'no drop for capped frames');
});

test('the rest cap paces evenly: every display draws one frame per the same whole number of refreshes, even with timer jitter', () => {
  // a refresh's timestamp may land up to ±0.6 ms off its slot; a missed vsync on a busy page shifts the slot onward
  for (const spread of [0, 1.2, 2]) {
    let seed = 7; const jitter = () => { seed = (seed * 16807) % 2147483647; return (seed / 2147483647 - 0.5) * spread; };
    for (const hz of [50, 60, 75, 90, 100, 120, 144, 165, 240]) {
      const slot = 1000 / hz, gaps = new Set<number>(), p = new RestPacer();
      let lastK = -1;
      for (let k = 0; k < hz * 20; k++) if (!p.skip(k * slot + jitter(), k > 10, REST_FPS)) { if (lastK > 10) gaps.add(k - lastK); lastK = k; }
      assert.equal(gaps.size, 1, `${hz} Hz, jitter ±${spread / 2} ms: the frames drawn are ${[...gaps].join(' or ')} refreshes apart (uneven pacing judders)`);
      const fps = hz / [...gaps][0]!;
      assert.ok(fps >= 23 && fps <= 38, `${hz} Hz: ${fps.toFixed(1)} frames a second at rest`);
    }
  }
});
