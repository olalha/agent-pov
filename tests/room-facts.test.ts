// What the room just did, as facts: the narrator reads room events in plain words, and a prepared line that presupposes
// something about the room plays only when the room agrees (no "I should drink some water…" right after a sip).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ROOM_SAYS, roomSays, roomNeedHolds, breaksNeeds, isRoomNeed, DRINK_FRESH_S } from '../src/shared/room-facts.ts';
import { ROOM_NAME } from '../src/director/room.ts';
import { createTimeline } from '../src/director/compile.ts';
import { loadPhrases } from '../src/server/phrases.ts';
import type { Event } from '../src/types/events.ts';

test('the shared room events in plain words, each one the server takes as a room event', () => {
  for (const [name, says] of Object.entries(ROOM_SAYS)) { assert.match(says, ROOM_NAME, name); assert.notEqual(says, name); }
  assert.equal(roomSays('coffee'), 'a sip of coffee from the mug');
  assert.equal(roomSays('upstairs', 'a thump from the flat upstairs'), 'a thump from the flat upstairs');
  assert.equal(roomSays('something new'), 'something new');
});

test('no drink lately: a sip from the mug or a can breaks it for five minutes; other events don\'t', () => {
  assert.ok(isRoomNeed('no-drink') && !isRoomNeed('prior-ask'));
  assert.equal(roomNeedHolds('no-drink', [{ name: 'coffee', t: 100 }], 130), false);
  assert.equal(roomNeedHolds('no-drink', [{ name: 'can', t: 100 }], 100 + DRINK_FRESH_S - 1), false);
  assert.equal(roomNeedHolds('no-drink', [{ name: 'coffee', t: 100 }], 100 + DRINK_FRESH_S + 1), true);
  assert.equal(roomNeedHolds('no-drink', [{ name: 'sneeze', t: 100 }, { name: 'coffee', t: 200 }], 150), true, 'a sip still to come is no drink yet');
  assert.equal(breaksNeeds('coffee', ['no-drink']), true);
  assert.equal(breaksNeeds('knock', ['no-drink']), false);
  assert.equal(breaksNeeds('coffee', undefined), false);
});

test('the shipped notes: the water and coffee wishes presuppose no drink lately', () => {
  const lib = loadPhrases(), needs = (id: string) => lib.phrases.find(p => p.id === id)?.needs ?? [];
  for (const id of ['a16-02', 'a16-08', 'a16-21']) assert.ok(needs(id).includes('no-drink'), id);
});

test('a narrated sip, then "I should drink some water…": the line doesn\'t play; with no sip before, it does', () => {
  const evs = [{ key: 'u', t: 0, kind: 'user_msg', text: 'make the export' }, { key: 'f', t: 5, kind: 'agent_final', text: 'Done.' }] as unknown as Event[];
  const line = (id: string) => ({ id, text: 'I should drink some water…', speak: 'x', dur: 1.5, phrase: id });
  const needs = (id: string) => (id === 'water' ? ['no-drink'] : undefined);
  const wait = (beats: object[]) => {
    const tl = createTimeline(evs, { phrase: line, needs, improv: false });
    const c = { i: 0, t0: 0, t1: 5, events: evs.map((e, n) => ({ ...e, n })) as never };
    tl.addChunk(c, []);
    tl.addIdle(c, beats as never, 60);
    return tl;
  };
  const sipped = wait([{ at: 1, event: 'coffee' }, { at: 4, say: { text: '', phrase: 'water' } }]);
  assert.ok(sipped.cues.some(c => c.type === 'event' && (c as { name?: string }).name === 'coffee'), 'the sip happens');
  assert.equal(sipped.lines.length, 0, 'the water line waits for another time');
  const dry = wait([{ at: 4, say: { text: '', phrase: 'water' } }]);
  assert.equal(dry.lines.length, 1);
});
