// The rented room's wall calendar shows the room's date, like the laptop's clock: the month on its page, its days in
// weeks, today marked; it turns the page when the room's date changes (never a month written in).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { calendarPage, drawCalendar, pageKey } from '../src/scenes/nightshift/calendar.ts';

test('the page for a date: its month, its days in weeks from Monday, today', () => {
  assert.deepEqual(calendarPage(new Date(2026, 11, 3, 23, 40)), { month: 'DEC', lead: 1, days: 31, today: 3 }); // 1 Dec 2026: a Tuesday
  assert.deepEqual(calendarPage(new Date(2027, 1, 14)), { month: 'FEB', lead: 0, days: 28, today: 14 });        // 1 Feb 2027: a Monday
  assert.deepEqual(calendarPage(new Date(2028, 1, 29)), { month: 'FEB', lead: 1, days: 29, today: 29 });        // a leap year
  assert.equal(calendarPage(new Date(2026, 10, 1)).lead, 6);                                                     // 1 Nov 2026: a Sunday
  assert.notEqual(pageKey(new Date(2026, 11, 31, 23, 59)), pageKey(new Date(2027, 0, 1, 0, 0)));
  assert.equal(pageKey(new Date(2026, 11, 3, 0, 1)), pageKey(new Date(2026, 11, 3, 23, 59)));
});

test('the drawn page: the month in its band, a mark for every day, today in red, all inside the 32 × 44 page', () => {
  const rects: Array<{ x: number; y: number; w: number; h: number; c: string }> = [], texts: string[] = [];
  const g = { fillStyle: '', font: '', fillRect(x: number, y: number, w: number, h: number) { rects.push({ x, y, w, h, c: this.fillStyle }); }, fillText(t: string) { texts.push(t); } };
  drawCalendar(g as unknown as CanvasRenderingContext2D, calendarPage(new Date(2026, 11, 3)));
  assert.deepEqual(texts, ['DEC']);
  const days = rects.slice(2);
  assert.equal(days.length, 31);
  assert.deepEqual(days.filter(r => r.c === '#a8302a').map(r => [r.x, r.y]), [[2 + 3 * 4, 12]]); // the 3rd: a Thursday, first week
  assert.ok(days.every(r => r.x >= 0 && r.y >= 10 && r.x + r.w <= 32 && r.y + r.h <= 44));
});

test('the room draws its calendar from the date and turns the page with the room\'s clock; no month is written in', () => {
  const room = readFileSync(new URL('../src/scenes/nightshift/room.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(room, /fillText\('(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)'/);
  assert.match(room, /drawCalendar\(g, calendarPage\(today\)\)/);
  assert.match(room, /if \(day !== R\.calendarDay\) \{[^}]*drawCalendar\([^}]*calendarPage\(clockDate\)\);[^}]*needsUpdate = true/);
});
