// The wake screen: the tap that wakes the dev opens nothing in the menu that appears under it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { eatWakeClick } from '../src/home/wake-tap.ts';

/** A page: the menu item's click handler comes after the eater (as the menu is drawn after the wake). */
function page() {
  const doc = new EventTarget(), opened: string[] = [];
  const wake = (type: string) => { const e = new Event(type); doc.dispatchEvent(e); eatWakeClick(e, doc); doc.addEventListener('click', () => opened.push('scenes')); return e; };
  const fire = (type: string) => doc.dispatchEvent(new Event(type, { cancelable: true }));
  return { doc, opened, wake, fire };
}

test("a phone's waking tap: its click (on whatever the menu put under the finger) opens nothing", () => {
  const p = page();
  p.wake('pointerdown'); p.fire('pointerup'); p.fire('click');
  assert.deepEqual(p.opened, []);
});

test('the next tap is the viewer’s own: it opens what it touches', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const p = page();
  p.wake('pointerdown'); p.fire('pointerup'); p.fire('click');
  p.fire('pointerdown'); p.fire('pointerup'); p.fire('click');
  assert.deepEqual(p.opened, ['scenes']);
  const q = page();
  q.wake('pointerdown'); q.fire('pointerup');
  t.mock.timers.tick(700); // no click came with the wake (a mouse on the scene): a moment later, a click is the viewer's own
  q.fire('click');
  assert.deepEqual(q.opened, ['scenes']);
});

test("a key that wakes: its release's click (Space on the focused first item) opens nothing either", () => {
  const p = page();
  p.wake('keydown'); p.fire('keyup'); p.fire('click');
  assert.deepEqual(p.opened, []);
  p.fire('keydown'); p.fire('click');
  assert.deepEqual(p.opened, ['scenes']);
});
