// The room always shows the viewer's own time (and, in some rooms, its own weather), and bundled words play at any
// hour, on any day: no bundled line, introduction, pastime, demo line or menu text names a time or a time of day,
// a meal, a weekday, today, yesterday or tomorrow, or the weather.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');
/** Allowed on purpose: a line whose day or weather is not the viewer's, each with its reason. */
const ALLOWED: RegExp[] = [
  /^Oh, perfect\. Just PERFECT\. Exactly what I needed today\.$/, // a recorded line: "today" is whatever day it plays on
  /^And it's out\. Until tomorrow's quick change\.$/, // a recorded line: tomorrow, from any day
  /^Sometime between Monday and Friday$/, // the landlord's week, not the viewer's day
  /^Missed bin day because I thought it was Tuesday\. It was Tuesday\.$/, // a stranger's past
  /^Stand-up update: yesterday I worked on it, today I'll work on it, blockers: it\.$/, // the stand-up's own form
];
const TIME = /\b(\d{1,2} ?[ap]\.?m\b|\d{1,2}:\d{2}|tonight|midnight|morning|evening|afternoon|late[- ]night|night shift|small hours|o'clock|still up|asleep|bedtime|dawn|sunrise|sunset|all night)\b/i;
/** The day and the weather: meals, weekdays, today and its neighbours, rain and sun (the room may be dry, or in orbit). */
const DAY = /\b(breakfast|brunch|lunch(time)?|dinner|supper|monday|tuesday|wednesday|thursday|friday|saturday|sunday|weekends?|weekdays?|today'?s?|tomorrow'?s?|yesterday'?s?|weather|rain(ing|y)?|sunny|snow(ing|y)?)\b/i;

test('time-neutral: the phrase library, the blurbs, pastimes, the demo\'s lines and the menu name no time of day, meal, weekday, day or weather', () => {
  const texts: Array<[string, string]> = [];
  for (const [id, p] of Object.entries((JSON.parse(read('web/src/home/previews.json')) as { personas: Record<string, { blurb: string; blurbSwearing?: string }> }).personas)) texts.push([`blurb ${id}`, `${p.blurb} ${p.blurbSwearing ?? ''}`]);
  for (const p of (JSON.parse(read('src/config/phrases.json')) as { phrases: Array<{ id: string; caption: string }> }).phrases) texts.push([`phrase ${p.id}`, p.caption]);
  type Note = string | { text: string };
  const acts = JSON.parse(read('web/src/pastimes/content.json')) as { threads: Array<{ m: string[] }>; posts: Array<string | { text?: string; poll?: unknown[][] }>; typing: string[]; orders: string[]; orderNotes: Note[]; orderDone: Note[] };
  for (const th of acts.threads) for (const m of th.m) texts.push(['texts', m.slice(1)]);
  for (const f of acts.posts) texts.push(['feed', typeof f === 'string' ? f.slice(f.indexOf('|') + 1) : [f.text ?? '', ...(f.poll ?? []).map(o => String(o[0]))].join(' ')]);
  for (const f of [...acts.typing, ...acts.orders, ...acts.orderNotes, ...acts.orderDone]) texts.push(['pastime', typeof f === 'string' ? f : f.text]);
  for (const f of readdirSync(join(ROOT, 'web/assets/demo')).filter(f => f.endsWith('.json'))) {
    const tl = JSON.parse(read(`web/assets/demo/${f}`)) as { lines?: Array<{ id: string; text: string }>; timeline?: { lines: Array<{ id: string; text: string }> } };
    for (const l of (tl.timeline ?? tl).lines ?? []) texts.push([`demo ${f} ${l.id}`, l.text]);
  }
  for (const m of read('web/src/home/home.ts').matchAll(/item\('[\w-]+', '([^']*)', '([^']*)'\)/g)) texts.push(['menu', `${m[1]} ${m[2]}`]);
  assert.ok(texts.length > 100, 'the content was found');
  assert.deepEqual(texts.filter(([, t]) => (TIME.test(t) || DAY.test(t)) && !ALLOWED.some(a => a.test(t))).map(([w, t]) => `${w}: ${t}`), []);
  // every exception is still in use (a stale one would let a slip through later)
  for (const a of ALLOWED) assert.ok(texts.some(([, t]) => a.test(t)), `unused exception ${a}`);
});
