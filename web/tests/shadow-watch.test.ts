// Shadow maps are redrawn only when what they show changed (src/shadow-watch.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { ShadowWatch } from '../src/shadow-watch.ts';

function room() {
  const scene = new THREE.Scene(), mat = new THREE.MeshBasicMaterial();
  const lamp = new THREE.SpotLight(0xffffff, 1); lamp.castShadow = true; lamp.position.set(0, 2, 0); scene.add(lamp, lamp.target);
  const shelf = new THREE.Group(); scene.add(shelf);
  const mug = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), mat); mug.castShadow = true; shelf.add(mug);
  const poster = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat); scene.add(poster); // casts no shadow
  const cable = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(1, 0, 0)]), new THREE.LineBasicMaterial()); cable.castShadow = true; scene.add(cable);
  return { scene, lamp, shelf, mug, poster, cable };
}
const T = THREE.PCFShadowMap;

test('the first frame draws the maps; a still room never again', () => {
  const r = room(), w = new ShadowWatch();
  assert.equal(w.changed(r.scene, T), true);
  for (let k = 0; k < 5; k++) assert.equal(w.changed(r.scene, T), false);
});

test('a caster that moves (or its parent), shows, hides or changes shape redraws them on that frame', () => {
  const r = room(), w = new ShadowWatch(); w.changed(r.scene, T);
  r.mug.position.x = 0.2; assert.equal(w.changed(r.scene, T), true, 'moved'); assert.equal(w.changed(r.scene, T), false);
  r.shelf.rotation.y = 0.3; assert.equal(w.changed(r.scene, T), true, 'its parent turned'); assert.equal(w.changed(r.scene, T), false);
  r.shelf.visible = false; assert.equal(w.changed(r.scene, T), true, 'hidden with its parent'); assert.equal(w.changed(r.scene, T), false);
  r.shelf.visible = true; assert.equal(w.changed(r.scene, T), true, 'shown again');
  // a new position attribute (version 0 again) with other points: the shape changed
  r.cable.geometry.setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 1, 0)]); assert.equal(w.changed(r.scene, T), true, 'new points');
  r.cable.geometry.attributes.position!.needsUpdate = true; assert.equal(w.changed(r.scene, T), true, 'points edited in place');
  assert.equal(w.changed(r.scene, T), false);
});

test('what casts no shadow may move freely', () => {
  const r = room(), w = new ShadowWatch(); w.changed(r.scene, T);
  r.poster.position.y = 3; r.poster.rotation.z = 1;
  assert.equal(w.changed(r.scene, T), false);
});

test('the light: moved, re-aimed, its map freed (a quality change) or another shadow type redraws them', () => {
  const r = room(), w = new ShadowWatch(); w.changed(r.scene, T);
  r.lamp.position.x = 1; assert.equal(w.changed(r.scene, T), true, 'moved'); w.changed(r.scene, T);
  r.lamp.target.position.z = -1; assert.equal(w.changed(r.scene, T), true, 'aimed elsewhere'); w.changed(r.scene, T);
  r.lamp.angle = 0.4; assert.equal(w.changed(r.scene, T), true, 'a wider cone'); w.changed(r.scene, T);
  r.lamp.shadow.mapSize.set(256, 256); assert.equal(w.changed(r.scene, T), true, 'a smaller map'); w.changed(r.scene, T);
  r.lamp.shadow.map = new THREE.WebGLRenderTarget(1, 1); w.changed(r.scene, T);
  r.lamp.shadow.map = null; assert.equal(w.changed(r.scene, T), true, 'map freed');
  assert.equal(w.changed(r.scene, THREE.BasicShadowMap), true, 'another shadow type');
  r.lamp.intensity = 0.2; r.lamp.color.set(0xff0000); w.changed(r.scene, THREE.BasicShadowMap);
  assert.equal(w.changed(r.scene, THREE.BasicShadowMap), false, 'brightness and colour are not in the map');
});

test('another room (a scene swap) redraws them', () => {
  const a = room(), b = room(), w = new ShadowWatch();
  w.changed(a.scene, T); w.changed(a.scene, T);
  assert.equal(w.changed(b.scene, T), true);
  assert.equal(w.changed(b.scene, T), false);
});

test('due(): asked only for frames that are drawn, a change is drawn on the next drawn frame, never used up by one left out', () => {
  const r = room(), w = new ShadowWatch();
  assert.equal(w.due(r.scene, T), true, 'the first drawn frame draws the maps');
  assert.equal(w.due(r.scene, T), false, 'a still room: not again');
  // a panel over the room: this frame is left out (due() isn't asked); the mug moved in it and then stays put
  r.mug.position.x = 0.3;
  assert.equal(w.due(r.scene, T), true, 'the next drawn frame shows the move');
  assert.equal(w.due(r.scene, T), false);
});

test('due(): at low quality at most every other drawn frame, and a change waits for its turn instead of being lost', () => {
  const r = room(), w = new ShadowWatch();
  assert.equal(w.due(r.scene, T, 2), true);
  r.mug.position.x = 0.4; assert.equal(w.due(r.scene, T, 2), false, 'not its turn');
  assert.equal(w.due(r.scene, T, 2), true, 'its turn: the move is drawn although nothing changed since');
  assert.equal(w.due(r.scene, T, 2), false);
  // a moving caster: every other drawn frame
  const seen: boolean[] = []; for (let k = 0; k < 6; k++) { r.mug.position.x += 0.01; seen.push(w.due(r.scene, T, 2)); }
  assert.equal(seen.filter(Boolean).length, 3); assert.ok(seen.every((v, i) => i === 0 || v !== seen[i - 1]), String(seen));
});

test('a light switched off keeps casting (the programs stay the same) with no shadow and no map drawn; switched on, its map is redrawn', async () => {
  const { shadowOn } = await import('../src/shadow-light.ts');
  const r = room(), w = new ShadowWatch(); w.changed(r.scene, T);
  shadowOn(r.lamp, false);
  assert.equal(r.lamp.castShadow, true); assert.equal(r.lamp.shadow.intensity, 0); assert.equal(r.lamp.shadow.autoUpdate, false);
  assert.equal(w.changed(r.scene, T), true, 'off is a change'); w.changed(r.scene, T);
  shadowOn(r.lamp, true);
  assert.equal(r.lamp.shadow.intensity, 1); assert.equal(r.lamp.shadow.needsUpdate, true);
  assert.equal(w.changed(r.scene, T), true, 'on: the maps are drawn again');
});
