// The phone's back gesture (the browser's Back): it closes the top layer, then the next, then leaves from the menu.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BackStack, type HistoryLike } from '../src/home/back-stack.ts';

/** A browser history in memory: entries, the index, and popstate delivered on the next turn (as a browser does). */
function fakeHistory() {
  const entries: Array<{ s: unknown; u: string }> = [{ s: null, u: '/start' }];
  let i = 0, left = false;
  const pops: Array<(s: unknown) => void> = [];
  const h: HistoryLike & { entries: typeof entries; at: () => number; url: () => string; left: () => boolean; onpop(f: (s: unknown) => void): void; userBack(): void } = {
    get state() { return entries[i]!.s; },
    pushState(s, _t, u) { entries.splice(i + 1); entries.push({ s, u: u ?? entries[i]!.u }); i++; },
    replaceState(s, _t, u) { entries[i] = { s, u: u ?? entries[i]!.u }; },
    back() { this.go(-1); },
    go(n) { const to = i + n; if (to < 0) { left = true; return; } i = Math.min(entries.length - 1, to); queueMicrotask(() => pops.forEach(f => f(entries[i]!.s))); },
    entries, at: () => i, url: () => entries[i]!.u, left: () => left, onpop(f) { pops.push(f); }, userBack() { this.back(); },
  };
  return h;
}
const tick = () => new Promise(r => setTimeout(r, 0));

test('Back closes Settings, then the episode, then leaves: the menu is the base entry', async () => {
  const h = fakeHistory(), s = new BackStack(h), closed: string[] = [];
  s.onBack = (l) => closed.push(l); h.onpop((st) => s.popped(st));
  s.start();
  s.open('episode', '/?demo'); s.open('settings');
  assert.deepEqual(s.layers, ['episode', 'settings']); assert.equal(h.entries.length, 3);
  h.userBack(); await tick();
  assert.deepEqual(closed, ['settings']); assert.equal(h.url(), '/?demo');
  h.userBack(); await tick();
  assert.deepEqual(closed, ['settings', 'episode']); assert.equal(h.url(), '/start');
  h.userBack(); await tick();
  assert.equal(h.left(), true, 'from the menu, Back leaves the app');
});

test('a layer closed in the app takes its entry (no dead entry left for Back); a layer opened meanwhile waits its turn', async () => {
  const h = fakeHistory(), s = new BackStack(h), closed: string[] = [];
  s.onBack = (l) => closed.push(l); h.onpop((st) => s.popped(st));
  s.start();
  s.open('screen'); s.open('settings');
  assert.equal(s.closed('settings'), true); // Esc
  s.open('settings'); // opened again before the browser has gone back
  await tick();
  assert.deepEqual(s.layers, ['screen', 'settings']); assert.equal(h.at(), 2); assert.equal(h.entries.length, 3);
  assert.deepEqual(closed, [], 'the app closed it itself: no second close');
  assert.equal(s.closed('episode'), false, 'not the top layer: nothing happens');
});

test('an episode started from a menu screen takes that screen\'s entry: Back from it goes to the main menu', async () => {
  const h = fakeHistory(), s = new BackStack(h), closed: string[] = [];
  s.onBack = (l) => closed.push(l); h.onpop((st) => s.popped(st));
  s.start();
  s.open('screen'); s.open('screen'); // the picker, then Pick the dev: one entry
  s.open('episode', '/live/abc');
  assert.deepEqual(s.layers, ['episode']); assert.equal(h.entries.length, 2); assert.equal(h.url(), '/live/abc');
  h.userBack(); await tick();
  assert.deepEqual(closed, ['episode']); assert.equal(h.at(), 0);
});

test('a deep link: the base entry becomes the menu, the link is the first layer\'s; Forward never brings a closed layer back', async () => {
  const h = fakeHistory(), s = new BackStack(h), closed: string[] = [];
  s.onBack = (l) => closed.push(l); h.onpop((st) => s.popped(st));
  s.start('/?replay=x');
  assert.equal(h.url(), '/');
  s.open('episode');
  assert.equal(h.url(), '/?replay=x'); assert.equal(h.entries.length, 2);
  h.userBack(); await tick();
  assert.deepEqual(closed, ['episode']); assert.equal(h.url(), '/');
  h.go(1); await tick(); await tick();
  assert.equal(h.at(), 0, 'Forward to a closed episode goes straight back to the menu');
  assert.deepEqual(closed, ['episode']);
});
