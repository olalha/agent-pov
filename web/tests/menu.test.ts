// The menu's newer pure parts: the skins and their contrast, the scene for a visit, the consent pop-up's words, the "Previously on…" card,
// Settings' Setup section, views in the picker and the still establishing shot.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SKINS, DEFAULT_SKIN, skinFor, skinVars, contrastReport, contrast } from '../src/home/skins.ts';
import { visitScene, FIRST_SCENE, heldScene, holdScene } from '../src/home/scene-pick.ts';
import { mulberry32 } from '../src/rng.ts';
import { readdirSync, readFileSync } from 'node:fs';
import { consentText, needsConsent } from '../src/consent.ts';
import { recapCard, since } from '../src/recap.ts';
import { setupView, hostingHTML, statusView, statusHTML } from '../src/home/setup-section.ts';
import { GROUPS } from '../src/settings-groups.ts';
import { actionsFor, metaLine } from '../src/home/sessions.ts';
import { menuPath, frameHero } from '../src/home/paths.ts';
import * as THREE from 'three';
import type { PublicSession } from '../../src/types/protocol.ts';
import type { ConsentInfo, SetupResponse } from '../../src/types/api.ts';

const SCENE_IDS = readdirSync(new URL('../src/scenes/', import.meta.url), { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name);

const S = (o: Partial<PublicSession>): PublicSession => ({ id: 'a', harness: 'claude', project: 'app', title: 't', mtime: 0, size: 1, state: 'ended', reason: null, ...o });

test('every menu skin is legible: each text colour ≥ 4.5:1 on what is behind it (text only sits on the band)', () => {
  assert.equal(Math.round(contrast('#000000', '#ffffff') * 10) / 10, 21);
  for (const [id, skin] of [['default', DEFAULT_SKIN], ...Object.entries(SKINS)] as const) {
    const low = contrastReport(skin).filter(r => r.ratio < 4.5);
    assert.deepEqual(low, [], `${id}: ${low.map(r => `${r.what} ${r.ratio}`).join(', ')}`);
  }
});

test('menu skins: a scene without its own skin gets the default; the tokens become CSS variables', () => {
  assert.equal(skinFor('nightshift'), SKINS.nightshift);
  assert.equal(skinFor('no-such-scene'), DEFAULT_SKIN);
  for (const id of Object.keys(SKINS)) assert.ok(SCENE_IDS.includes(id), `a skin for a real scene: ${id}`);
  for (const id of SCENE_IDS) assert.ok(SKINS[id], `every scene has its own skin: ${id}`);
  const v = skinVars(SKINS.nightshift!);
  assert.equal(v['--band'], '#140b20'); assert.match(v['--disp']!, /Press Start 2P/);
  for (const k of ['--pat75', '--pat50', '--pat25']) assert.match(v[k]!, /^url\("data:image\/svg\+xml,/);
});

test('the scene for a visit: one keeps the choice; a few and shuffle draw one per visit, not the last one again', () => {
  const ids = ['a', 'b', 'c', 'd'];
  assert.equal(visitScene(ids, 'one', 'c', []), 'c');
  assert.equal(visitScene(ids, 'one', 'gone', []), 'a', 'a removed scene falls back to the first');
  for (let i = 0; i < 40; i++) {
    const r = () => i / 40;
    assert.notEqual(visitScene(ids, 'shuffle', 'b', [], r), 'b', 'never the same scene twice in a row');
    assert.equal(visitScene(ids, 'some', 'c', ['a', 'c'], r), 'a', 'from the few, not the last');
  }
  assert.equal(visitScene(ids, 'some', 'c', ['c'], () => 0.9), 'c', 'one ticked scene: that one');
  assert.ok(ids.includes(visitScene(ids, 'some', 'a', [], () => 0.5)), 'none ticked: any');
});

const INFO: ConsentInfo = {
  id: 'claude:x', consented: false, provider: 'openrouter', model: 'z-ai/glm-5.3-flash',
  policy: "data_collection: deny (providers that don't keep or train on your data)",
  note: "The session's recent history once (to catch up), then each new step while you watch, redacted (secrets, keys, home paths, emails, host names); nothing while the tab is hidden or after you stop. Redaction isn't perfect: the provider may still see private things.",
  given: null,
};
test('consent: asked only with a narrator and no consent on record; names provider, model, what is sent, the caveat and the policy', () => {
  assert.equal(needsConsent(INFO), true);
  assert.equal(needsConsent({ ...INFO, consented: true }), false);
  assert.equal(needsConsent({ ...INFO, provider: null }), false, 'no narrator key: no pop-up, the screen plays locally');
  assert.equal(needsConsent(null), false);
  const t = consentText(INFO, 'fix the build', '~/code/shop');
  assert.equal(t.title, 'Narrate this session?', 'the question is plain; the session is named below it');
  assert.equal(t.which, 'fix the build · ~/code/shop');
  const md = consentText(INFO, '# Build brief: `think` — an agentic brainstorming canvas You are building a self-hosted web app for teams');
  assert.ok(!/[#`]/.test(md.which) && md.which.length <= 81 && md.which.endsWith('…'), md.which);
  assert.equal(t.provider, 'OpenRouter'); assert.equal(t.model, 'z-ai/glm-5.3-flash');
  assert.match(t.sent, /^The session's recent history once \(to catch up\), then each new step while you watch, redacted/);
  assert.match(t.caveat, /^Redaction isn't perfect: the provider may still see private things\.$/);
  assert.match(t.policy, /data_collection: deny/);
  const bare = consentText({ ...INFO, provider: 'custom', model: null, policy: null, note: '' });
  assert.equal(bare.provider, 'Your custom endpoint'); assert.equal(bare.model, 'its default model');
  assert.match(bare.caveat, /isn't perfect/); assert.match(bare.policy, /check the provider's terms/);
});

test('the recap card: a heading and two or three short lines ("Previously on…" when the episode follows an earlier one), read in time', () => {
  const now = 10 * 3600_000;
  const plain = recapCard({ text: 'The ask: “fix the totals” So far: 2 edits.', lines: ['The ask: “fix the totals”', 'So far: 2 edits.'], midTurn: true, waiting: false, events: 3 }, now);
  assert.deepEqual({ ...plain, readMs: 0 }, { previously: false, heading: 'Recap', lines: ['The ask: “fix the totals”', 'So far: 2 edits.'], meta: null, readMs: 0 });
  const local = recapCard({ text: '…', lines: ['A new ask: “add a test”', '3 edits.', 'Now waiting for the boss.'], midTurn: false, waiting: true, events: 9, previously: { since: now - 2 * 3600_000, newEvents: 7, source: 'local' } }, now);
  assert.equal(local.previously, true); assert.equal(local.heading, 'Previously on…');
  assert.deepEqual(local.lines, ['A new ask: “add a test”', '3 edits.', 'Now waiting for the boss.']);
  assert.equal(local.meta, 'Since you last watched, 2 h ago · 7 new events');
  // an older message without lines: its text, without the "Previously on…" the heading says
  const old = recapCard({ text: 'Previously on… The agent fixed the rounding bug.', lines: [], midTurn: false, waiting: true, events: 9, previously: { since: now - 60_000, newEvents: 1, source: 'summary' } }, now);
  assert.deepEqual(old.lines, ['The agent fixed the rounding bug.']); assert.equal(old.meta, 'Since you last watched, just now · 1 new event');
  // it stays long enough to read (6–14 s), longer for more words
  assert.ok(plain.readMs >= 6000 && local.readMs <= 14000, `${plain.readMs} / ${local.readMs}`);
  assert.ok(recapCard({ text: '', lines: Array(3).fill('word '.repeat(12).trim()), midTurn: true, waiting: false, events: 1 }, now).readMs > plain.readMs);
  // a summary on its way: "Catching up…", no countdown (the card waits for it)
  const wait = recapCard({ text: 'Catching up…', lines: ['Catching up…'], midTurn: true, waiting: false, events: 300, pending: true }, now);
  assert.equal(wait.pending, true); assert.deepEqual(wait.lines, ['Catching up…']); assert.equal(plain.pending, undefined);
  assert.equal(since(now - 3 * 86400_000, now), '3 days ago');
});

test("Settings' Setup checklist: each item with a mark, its state and next step; a step Settings does is a jump to that section, never a copy", () => {
  const r: SetupResponse = { ready: true, mode: 'repertoire', sessions: 4, items: [
    { id: 'harness.claude', label: 'Claude Code', state: 'ok', detail: 'Sessions from ~/.claude/projects', next: null },
    { id: 'harness.codex', label: 'Codex', state: 'info', detail: 'Not found', next: 'Start Codex once.' },
    { id: 'token', label: 'Access token', state: 'ok', detail: 'In use', next: null, data: { how: 'Open the link the server printed.' } },
    { id: 'keys', label: 'Keys and mode', state: 'ok', detail: 'Repertoire', next: 'Optional: add an ElevenLabs key in Settings for Improv, new lines voiced on the fly.' },
    { id: 'hooks', label: 'Hooks (optional, per project)', state: 'info', detail: 'No hook has posted.', next: 'Paste the snippet GET /api/hooks/snippet makes.' },
    { id: 'bind', label: 'Listening on', state: 'warn', detail: '0.0.0.0:4310', next: 'Put it behind your own authentication, never bare.' },
    { id: 'listing', label: 'Sessions listed', state: 'info', detail: 'Every local session.', next: null },
  ] };
  const v = setupView(r);
  assert.deepEqual(v.items.map(i => [i.id, i.mark, i.word]), [['harness.claude', '✓', 'ready'], ['harness.codex', 'i', 'optional'], ['token', '✓', 'ready'], ['keys', '✓', 'ready'], ['hooks', 'i', 'optional'], ['bind', '!', 'take care'], ['listing', 'i', 'optional']]);
  assert.equal(v.items[1]!.next, 'Start Codex once.');
  // Settings does these: a jump (Access, the narrator, Hidden folders, the hooks), and no words about doing it elsewhere;
  // a listening warning keeps its words (they are the point) and jumps to Access too
  assert.deepEqual(v.items.filter(i => i.jump).map(i => [i.id, i.jump!.group, i.jump!.block, i.next]), [['token', 'access', 'Access', null], ['keys', 'narrator', 'Narrator', null], ['hooks', 'watching', 'Exact states', null], ['bind', 'access', 'Access', 'Put it behind your own authentication, never bare.'], ['listing', 'watching', 'Hidden folders', null]]);
  // the voice turned off: the jump goes to the Voice block instead
  const off = setupView({ ...r, items: [{ id: 'keys', label: 'Keys and mode', state: 'ok', detail: 'Repertoire', next: 'The voice is off in Settings → Narrator & voice ("Speak the lines aloud"): turn it on to hear the dev.' }] });
  assert.deepEqual(off.items[0]!.jump, { group: 'narrator', block: 'Voice', to: 'Voice' });
  assert.equal(v.hosting.behindProxy, false); assert.equal(v.hosting.loopback, false);
  // the status at the top: one line, and only what needs doing (here the wide-open server); the rest waits in the checklist
  const st = statusView(v, { label: 'Anthropic' });
  assert.equal(st.line, '! Ready · 4 sessions found · narrator: Anthropic');
  assert.deepEqual(st.needs.map(i => i.id), ['bind']); assert.equal(st.ok, false); assert.equal(st.free, false);
  const calm = statusView(setupView({ ...r, items: r.items.filter(i => i.id !== 'bind') }), null);
  assert.equal(calm.line, '✓ Ready · 4 sessions found · prepared lines (no narrator)'); assert.deepEqual(calm.needs, []); assert.equal(calm.free, true);
  assert.match(statusHTML(calm), /data-reveal="narrator"[^>]*>Add a narrator →/, 'no narrator: one step to add one');
  assert.match(statusHTML(calm), /data-reveal="setup"/, 'the way to the full checklist');
  const none = statusView(setupView({ ready: false, mode: 'free', sessions: 0, items: [{ id: 'harness.claude', label: 'Claude Code', state: 'missing', detail: 'Not found', next: 'Start Claude Code once.' }] }), null);
  assert.equal(none.line, '✕ Not ready yet · no sessions found yet · prepared lines (no narrator)'); assert.equal(none.needs.length, 1);
  // the Settings groups the docs and messages name: viewer rows first, the checklist last
  assert.deepEqual(Object.values(GROUPS).filter(Boolean), ['Sound', 'The dev', 'Room & picture', 'Watching', 'Narrator & voice', 'Access', 'Advanced', 'Setup checklist']);
});

test('views in the picker: never counted; a saved session replays its last view', () => {
  assert.deepEqual(metaLine(S({ episodes: 2, mtime: 0 }), 10_000), ['Claude Code', 'app', 'just now']);
  assert.deepEqual(metaLine(S({ episodes: 0, mtime: 0 }), 10_000), ['Claude Code', 'app', 'just now']);
  assert.deepEqual(actionsFor(S({ state: 'ended', saved: true, episodes: 3 })).map(a => a.label), ['Replay']);
  assert.deepEqual(actionsFor(S({ state: 'waiting', saved: true, episodes: 2 })).map(a => a.label), ['Watch live', 'Replay']);
});

test('the live menu shot: the laptop framed clear of the panel; a small, slow drift; still with reduced motion or while the viewer works', () => {
  const shots = {
    back: { pos: [0, 1.2, 0.6], look: [0, 0.9, -1], hfov: [70, 60] },
    locked: { pos: [0, 1.1, 0.2], look: [-0.45, 0.85, -0.6], hfov: [50, 45] },
    desk: { pos: [0, 1.1, 0.3], look: [0.2, 0.75, -0.7], hfov: [60, 50] },
  } as never;
  const aspect = 16 / 9;
  // framing: the laptop (left of centre in the raw shot) lands about 40 % right of centre, the turn ≤ 12°
  const pos = new THREE.Vector3(0, 1.2, 0.6), look = new THREE.Vector3(0, 0.9, -1);
  const cam = new THREE.PerspectiveCamera(THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(35)) / aspect)), aspect, 0.01, 100);
  const ndcX = (at: THREE.Vector3, h: THREE.Vector3) => { cam.position.copy(pos); cam.lookAt(at); cam.updateMatrixWorld(); return h.clone().project(cam).x; };
  const turn = (a: THREE.Vector3) => THREE.MathUtils.radToDeg(a.clone().sub(pos).angleTo(look.clone().sub(pos)));
  const clear = new THREE.Vector3(0.3, 0.85, -0.8);
  assert.ok(frameHero(pos, look, clear, 70, aspect, false).distanceTo(look) < 1e-9, 'a laptop already clear of the panel: the shot stays as it was');
  const near = new THREE.Vector3(-0.05, 0.85, -0.8), framedNear = frameHero(pos, look, near, 70, aspect, false);
  assert.ok(Math.abs(ndcX(framedNear, near) - 0.3) < 0.05, `a laptop under the panel moves clear: NDC x ${ndcX(look, near).toFixed(2)} → ${ndcX(framedNear, near).toFixed(2)}`);
  const hero = new THREE.Vector3(-0.45, 0.85, -0.6), framed = frameHero(pos, look, hero, 70, aspect, false);
  assert.ok(turn(framed) <= 18.01 && ndcX(framed, hero) > ndcX(look, hero) + 0.3, `far left: turned ${turn(framed).toFixed(1)}° (at most 18), the laptop moved right`);
  // the drift: never more than ~6° off the framed look, the head barely moves; every pose is finite
  const ctl = { hold: 0, reduced: false }, p = menuPath(shots, false, aspect, ctl);
  const out = { pos: new THREE.Vector3(), look: new THREE.Vector3(), hfov: [0, 0] as [number, number] };
  let maxDeg = 0, maxPos = 0, moved = 0, prev: THREE.Vector3 | null = null;
  for (let t = 0; t < 120; t += 0.1) {
    p.pose(t, out);
    const d = THREE.MathUtils.radToDeg(out.look.clone().sub(out.pos).angleTo(framed.clone().sub(pos)));
    maxDeg = Math.max(maxDeg, d); maxPos = Math.max(maxPos, out.pos.distanceTo(pos));
    if (prev) moved = Math.max(moved, out.look.distanceTo(prev)); prev = out.look.clone();
  }
  assert.ok(maxDeg > 0.3 && maxDeg < 6, `it moves, a little: max ${maxDeg.toFixed(2)}°`);
  assert.ok(maxPos < 0.01, `the head stays put: ${maxPos.toFixed(4)}`);
  assert.ok(moved < 0.02, `slow: the look moves ${moved.toFixed(4)} per 0.1 s at most`);
  // reduced motion: still from the first frame
  const still = menuPath(shots, false, aspect, { hold: 0, reduced: true });
  still.pose(0, out); const a = out.look.clone(); still.pose(37.3, out);
  assert.ok(out.look.distanceTo(a) < 1e-9, 'reduced motion: no drift at all');
  // while the viewer works the drift settles toward the framed look
  ctl.hold = 1; for (let t = 120; t < 126; t += 0.1) p.pose(t, out);
  assert.ok(THREE.MathUtils.radToDeg(out.look.clone().sub(out.pos).angleTo(framed.clone().sub(pos))) < 0.5, 'settled while the viewer interacts');
});

test('the window changes while the menu shot plays (leaving Zen\'s full screen mid-tilt): it is framed again in place, one smooth move, never started over', () => {
  const shots = {
    back: { pos: [0.16, 1.32, 0.92], look: [-0.34, 0.98, -0.8], hfov: [72, 60] },
    locked: { pos: [0, 1.1, 0.2], look: [0, 0.867, -0.262], hfov: [50, 45] },
  } as never;
  // the laptop's screen (world), and the menu column's edge as the window draws it: further right in a narrower window
  const hero = new THREE.Vector3(0, 0.867, -0.262), at = (dx: number, dy: number) => hero.clone().add(new THREE.Vector3(dx, dy, 0));
  const clear = (edge: number) => ({ edge, left: at(-0.15, 0), right: at(0.15, 0), top: at(0, 0.1), bottom: at(0, -0.1) });
  const ctl = { hold: 1, reduced: true }, wide = menuPath(shots, false, 16 / 9, ctl, 1.8, clear(-0.5)), narrow = menuPath(shots, false, 1.3, ctl, 1.8, clear(0.3));
  const out = { pos: new THREE.Vector3(), look: new THREE.Vector3(), hfov: [0, 0] as [number, number] }, end = { ...out, look: new THREE.Vector3() };
  narrow.pose(0, end); const target = end.look.clone();
  wide.pose(0, out); const from = out.look.clone();
  assert.ok(from.distanceTo(target) > 0.01, 'the two framings differ');
  // half-way through the tilt the window narrows: the same path, reframed; the look glides there, no step
  let prev = from.clone(), step = 0;
  for (let t = 0; t <= 0.9; t += 1 / 30) { wide.pose(t, out); prev.copy(out.look); }
  wide.reframe(1.3, clear(0.3));
  for (let t = 0.9 + 1 / 30; t < 4; t += 1 / 30) { wide.pose(t, out); step = Math.max(step, out.look.distanceTo(prev)); prev.copy(out.look); }
  assert.ok(step < from.distanceTo(target) * 0.2, `no jump: at most ${step.toFixed(4)} a frame`);
  assert.ok(out.look.distanceTo(target) < 0.002, `framed for the new window: ${out.look.distanceTo(target).toFixed(4)} off`);
});

test('the menu shot at a narrow window: framed by the column as drawn; a laptop clear of it stays put', () => {
  const aspect = 1000 / 617, hf = 72;
  const pos = new THREE.Vector3(0.16, 1.32, 0.92), look = new THREE.Vector3(-0.34, 0.98, -0.8);
  const cam = new THREE.PerspectiveCamera(THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(hf / 2)) / aspect)), aspect, 0.01, 100);
  const ndcX = (at: THREE.Vector3, h: THREE.Vector3) => { cam.position.copy(pos); cam.lookAt(at); cam.updateMatrixWorld(); return h.clone().project(cam).x; };
  // a laptop screen 0.3 wide, centred on the hero
  const hero = new THREE.Vector3(0, 0.867, -0.262), left = hero.clone().add(new THREE.Vector3(-0.15, 0, 0)), right = hero.clone().add(new THREE.Vector3(0.15, 0, 0));
  const top = hero.clone().add(new THREE.Vector3(0, 0.1, 0)), bottom = hero.clone().add(new THREE.Vector3(0, -0.1, 0));
  const laptopLeft = (at: THREE.Vector3) => { const l = ndcX(at, left), r = ndcX(at, right); return Math.min(l, r) - Math.abs(r - l) * 0.12; };
  // the column's drawn edge (dither included) at 54 % of a 1000 px window, plus the margin: NDC 0.12
  const edge = 0.12, clear = { edge, left, right, top, bottom };
  assert.ok(laptopLeft(look) < edge, `the raw shot puts the laptop under the column: left edge ${laptopLeft(look).toFixed(2)}`);
  const framed = frameHero(pos, look, hero, hf, aspect, false, clear);
  assert.ok(laptopLeft(framed) >= edge, `framed by the column: the laptop's left edge ${laptopLeft(framed).toFixed(2)} ≥ ${edge}`);
  assert.ok(Math.abs(ndcX(framed, hero) - (edge + 1) / 2) < 0.03, `mid-way across the free room: ${ndcX(framed, hero).toFixed(2)}`);
  assert.ok(THREE.MathUtils.radToDeg(framed.clone().sub(pos).angleTo(look.clone().sub(pos))) <= 18.01, 'the turn stays within 18°');
  // a laptop low in the frame (its base under the frame's foot) is brought up whole, at most 12°
  const low = { edge: -0.5, left: left.clone().setY(0.62), right: right.clone().setY(0.62), top: top.clone().setY(0.72), bottom: bottom.clone().setY(0.52) };
  const lowHero = hero.clone().setY(0.62), ndcY = (at: THREE.Vector3, h: THREE.Vector3) => { cam.position.copy(pos); cam.lookAt(at); cam.updateMatrixWorld(); return h.clone().project(cam).y; };
  // the base: a slab in front of the lid (toward the viewer), as deep as the lid is tall: its front edge is the laptop's foot
  const base = (at: THREE.Vector3) => ndcY(at, low.bottom.clone().add(new THREE.Vector3(0, 0, low.top.distanceTo(low.bottom))));
  const up = frameHero(pos, look, lowHero, hf, aspect, false, low);
  assert.ok(base(look) < -0.82 && base(up) >= -0.84, `the base comes into the frame: ${base(look).toFixed(2)} → ${base(up).toFixed(2)}`);
  assert.ok(THREE.MathUtils.radToDeg(up.clone().sub(pos).angleTo(look.clone().sub(pos))) <= 12.01, 'a tilt of 12° at most');
  // a wide window: the column ends further left, the laptop is clear already: the author's shot stays
  assert.ok(frameHero(pos, look, hero, hf, aspect, false, { edge: -0.5, left, right, top, bottom }).distanceTo(look) < 1e-9, 'clear already: unchanged');
  // a phone (portrait) ignores the column measurement: the band and the view inset frame it
  assert.ok(frameHero(pos, look, hero, hf, 390 / 844, true, clear).distanceTo(frameHero(pos, look, hero, hf, 390 / 844, true)) < 1e-9, 'portrait: unchanged');
});

test('video export: MP4 (H.264) first, then WebM; an MP4 counts only if it holds a picture', async () => {
  const { recordingTypes, hasVideoTrack } = await import('../src/export.ts');
  assert.match(recordingTypes(() => true)[0]!, /^video\/mp4;codecs=avc1/);
  assert.deepEqual(recordingTypes((t) => t.startsWith('video/webm')).map(t => t.split(';')[0]), ['video/webm', 'video/webm', 'video/webm']);
  assert.deepEqual(recordingTypes(() => false), []);
  const box = (handler: string) => { const b = new Uint8Array(40); b.set([...'hdlr'].map(c => c.charCodeAt(0)), 10); b.set([...handler].map(c => c.charCodeAt(0)), 22); return b; };
  assert.equal(hasVideoTrack(box('vide')), true);
  assert.equal(hasVideoTrack(box('soun')), false, 'sound only: no picture');
});

test('a replay saved as a video is named by its title and who speaks: the demo by its own title, a saved view by its session\'s', async () => {
  const { videoTitle, videoFileName } = await import('../src/export.ts');
  const dir = new URL('../assets/demo/', import.meta.url);
  for (const f of readdirSync(dir).filter(f => f.endsWith('.json'))) {
    const { meta } = JSON.parse(readFileSync(new URL(f, dir), 'utf8')) as { meta: { label?: string; persona?: string } };
    const name = videoFileName(videoTitle(meta), 'video/mp4');
    assert.match(name, /^agent-pov demo - (Grumpy|Happy)\.mp4$/, `${f}: ${name}`);
  }
  assert.equal(videoFileName(videoTitle({ label: 'Fix the price card: phones', persona: 'happy' }), 'video/webm'), 'Fix the price card phones - Happy.webm');
  assert.equal(videoFileName(videoTitle({}), 'video/mp4'), 'agent-pov.mp4', 'no title: the app\'s name');
  assert.equal(videoFileName(videoTitle({ label: '???' }), 'video/mp4'), 'agent-pov.mp4', 'nothing left of the title: the app\'s name');
});

test('the tilt into an episode is one continuous move: it never stops at a key on the way', async () => {
  const { keyframePath } = await import('../src/camera.ts');
  // the shape of tiltDownPath: start, a middle key at 45 %, the laptop
  const p = keyframePath([
    { t: 0, pos: [0, 1.4, 1.2], look: [0, 1.0, 0], hfov: [70, 70] },
    { t: 0.81, pos: [0, 1.25, 0.8], look: [0, 0.85, 0.2], hfov: [62, 62] },
    { t: 1.8, pos: [0, 1.1, 0.5], look: [0, 0.8, 0.3], hfov: [55, 55] },
  ]);
  const out = { pos: new THREE.Vector3(), look: new THREE.Vector3(), hfov: [0, 0] as [number, number] };
  const at = (t: number) => { p.pose(t, out); return out.pos.clone(); };
  const dt = 1 / 120, speeds: number[] = [];
  for (let t = 0; t < 1.8 - dt; t += dt) speeds.push(at(t + dt).distanceTo(at(t)) / dt);
  const max = Math.max(...speeds), mid = speeds.slice(Math.round(speeds.length * 0.2), Math.round(speeds.length * 0.8));
  assert.ok(Math.min(...mid) > max * 0.35, `no stop mid-way: slowest ${(Math.min(...mid) / max).toFixed(2)} of the top speed`);
  assert.ok(speeds[0]! < max * 0.1 && speeds[speeds.length - 1]! < max * 0.1, 'it eases in and out once');
  p.pose(1.8, out); assert.deepEqual(out.pos.toArray().map(v => +v.toFixed(3)), [0, 1.1, 0.5], 'it ends on the last key');
});

test('music: a mood plays its tracks (too few: all of them); Auto follows the room and the light', async () => {
  const { playlistFor, autoMoods } = await import('../src/music-pick.ts');
  const T = (id: string, mood: string) => ({ id, mood, title: id, artist: 'a', album: '', file: '', duration: 1, licence: 'CC0', source: 's', page: '' });
  const tracks = [T('n1', 'night'), T('n2', 'night'), T('d1', 'day'), T('s1', 'space')];
  assert.deepEqual(playlistFor('night', [], tracks).map(t => t.id), ['n1', 'n2']);
  assert.deepEqual(playlistFor('day', [], tracks).map(t => t.id), ['d1'], 'a chosen mood plays even one track');
  assert.equal(playlistFor('auto', ['day'], tracks).length, 4, 'Auto with too few for the mood: all, so it never loops one track');
  assert.deepEqual(playlistFor('auto', ['space', 'night'], tracks).map(t => t.id), ['n1', 'n2', 's1']);
  assert.equal(playlistFor('all', [], tracks).length, 4);
  assert.deepEqual(autoMoods('orbital', 'day'), ['space', 'synthwave', 'night']);
  assert.deepEqual(autoMoods('closet', 'day'), ['day', 'cafe', 'focus']);
  assert.deepEqual(autoMoods('closet', 'evening'), ['night', 'cosy', 'focus']);
});

test('the very first visit opens in the Rented room; from then on the mode decides', () => {
  const ids = ['afterhours', 'nightshift', 'closet', 'orbital'];
  for (const mode of ['one', 'some', 'shuffle'] as const) assert.equal(visitScene(ids, mode, 'closet', ['orbital'], () => 0.99, true), FIRST_SCENE, `first visit, mode ${mode}`);
  assert.equal(visitScene(ids, 'one', 'closet', [], () => 0, false), 'closet', 'later: the chosen scene');
  assert.equal(visitScene(ids, 'some', 'closet', ['orbital'], () => 0, false), 'orbital', 'later: one of the few');
  assert.notEqual(visitScene(ids, 'shuffle', 'nightshift', [], () => 0, false), 'nightshift', 'later: shuffle, not the last one');
});

test('room events: a reaction only from the reviewed library, in the episode\'s voice and personality; none → the event waits', async () => {
  const { canReact, reaction } = await import('../src/reactions.ts');
  const lib = (await import('../../src/config/phrases.json', { with: { type: 'json' } })).default as { phrases: Array<{ reacts?: string; takes: Array<{ voice: string; fit: string }> }> };
  const knock = lib.phrases.find(p => p.reacts === 'knock' && p.takes.length);
  assert.ok(knock, 'the library has a reaction to a knock');
  const t = knock.takes[0]!, persona = t.fit === 'both' ? 'happy' : t.fit;
  assert.equal(canReact('knock', { persona, voice: t.voice, swear: 'on' }), true);
  const line = reaction('knock', { persona, voice: t.voice, swear: 'on' })!;
  assert.ok(line.audio && line.parts?.length === 1, 'its recording');
  assert.equal(canReact('knock', { persona, voice: null, swear: 'on' }), false, 'no voice for this episode: no reaction');
  assert.equal(canReact('not-a-room-event', { persona, voice: t.voice, swear: 'on' }), false, 'no reviewed reaction: the event waits');
});

test('the demo is one timeline per personality: the voice is applied at play time', async () => {
  const { demoFor } = await import('../src/demo-pick.ts');
  const v = { 'tinyshop-grumpy': '/g', 'tinyshop-happy': '/h' };
  assert.equal(demoFor(v, 'grumpy'), '/g');
  assert.equal(demoFor(v, 'calm'), '/h', 'a former id reads as its personality');
  assert.equal(demoFor(v, 'sarcastic'), '/g');
  assert.equal(demoFor({ 'tinyshop-grumpy': '/a' }, 'happy'), '/a', 'any telling before none');
  assert.equal(demoFor({}, 'happy'), null);
});

test('the menu corner: every icon chip has a name and a tooltip (the sound chip sets both as it changes)', () => {
  const src = readFileSync(new URL('../src/home/home.ts', import.meta.url), 'utf8');
  const corner = /<div class="corner">([\s\S]*?)<\/div>/.exec(src)![1]!;
  const chips = corner.match(/<button [^>]*>/g)!;
  assert.ok(chips.length >= 5);
  for (const c of chips) if (!c.includes('id="home-sound"')) assert.match(c, /aria-label="[^"]+"[^>]*title="[^"]+"/, c);
  assert.match(src, /'aria-label', 'Sound'\); b\.title = /);
});

test('Setup, Listening on: on this machine only a calm line, no alarm; beyond it the warning', () => {
  assert.doesNotMatch(hostingHTML({ loopback: true, behindProxy: false }), /callout warn/);
  assert.match(hostingHTML({ loopback: true, behindProxy: false }), /^<p class="small">Only this computer can open it\./);
  assert.match(hostingHTML({ loopback: false, behindProxy: false }), /callout warn/);
});

test('Pick the dev: Start is pinned at the foot of the panel on every screen (not only inside the phone rules)', () => {
  const css = readFileSync(new URL('../src/home/home.css', import.meta.url), 'utf8');
  const outside = css.slice(0, css.indexOf('@media (max-width: 640px), (max-aspect-ratio: 4/5)'));
  assert.match(outside, /#home \.col\.setup \.start \{[^}]*position: sticky;[^}]*bottom: 0;[^}]*background: var\(--band\)/);
  assert.match(outside, /#home \.col\.setup \.inner\.more::after \{ display: none; \}/, 'the sticky "more below" line would paint over Start');
});

test('a live follow asks for consent whatever form its id was opened with (a deep link by the bare id): the check after the lookup is "still this follow", never the ids compared', () => {
  const src = readFileSync(new URL('../src/watch.ts', import.meta.url), 'utf8');
  const ask = src.slice(src.indexOf('private async askNarration'), src.indexOf('status(text: string, warn = false)'));
  assert.ok(ask.length > 100);
  assert.doesNotMatch(ask, /this\.live\?\.id\s*!==/, 'hello names the listed id; a deep link may hold the bare one');
  assert.match(ask, /this\.live !== live/);
});

test('a session named by its ID: found at once, found on a quiet retry, or the last answer after ~10 s; signed out and a server away answer at once; a newer pick stops the look', async () => {
  const { lookUpSession, cantFollow, CANT_FOLLOW } = await import('../src/home/sessions.ts');
  const answers = (list: number[]) => { let i = 0; return () => { const st = list[Math.min(i++, list.length - 1)]!; return Promise.resolve(st === 200 ? { ok: true as const, data: 'info' } : { ok: false as const, status: st, error: `e${st}` }); }; };
  const slept: number[] = [], sleep = (ms: number) => { slept.push(ms); return Promise.resolve(); };
  assert.deepEqual(await lookUpSession({ get: answers([200]), sleep, stopped: () => false }), { ok: true, data: 'info' });
  let retries = 0;
  assert.deepEqual(await lookUpSession({ get: answers([404, 404, 200]), sleep, stopped: () => false, onRetry: () => retries++ }), { ok: true, data: 'info' }, 'a brand-new session turns up');
  assert.equal(retries, 2);
  slept.length = 0;
  const gone = await lookUpSession({ get: answers([404]), sleep, stopped: () => false });
  assert.equal(gone && !gone.ok && gone.status, 404, 'a typo: the 404, never "go on"');
  assert.equal(slept.reduce((a, b) => a + b, 0), 9000, 'looked for about ten seconds');
  for (const st of [401, 0, 500]) { slept.length = 0; const r = await lookUpSession({ get: answers([st]), sleep, stopped: () => false }); assert.equal(r && !r.ok && r.status, st); assert.equal(slept.length, 0, `${st}: no retry`); }
  assert.equal((await lookUpSession({ get: answers([404]), sleep, stopped: () => false, tries: 1 }) as { status: number }).status, 404, 'one try for a remembered session');
  let stop = false;
  assert.equal(await lookUpSession({ get: answers([404]), sleep: async () => { stop = true; }, stopped: () => stop }), null, 'another pick took over');
  assert.equal(cantFollow(404), 'missing'); assert.equal(cantFollow(0), 'away'); assert.equal(cantFollow(401), 'signed-out'); assert.equal(cantFollow(403), 'signed-out'); assert.equal(cantFollow(200), null); assert.equal(cantFollow(500), null);
  assert.match(CANT_FOLLOW.missing, /No session with that ID/); assert.match(CANT_FOLLOW.away, /npm start/);
});

test('Pick the dev: Back, Esc and Backspace all return to where it was opened from (the demo and Continue: the menu; a session: the picker)', () => {
  const src = readFileSync(new URL('../src/home/home.ts', import.meta.url), 'utf8');
  assert.match(src, /if \(this\.state === 'setup'\) this\.backFromSetup\(\)/, 'the keys');
  assert.match(src, /\$\('\[data-act=back\]'\)\.onclick = \(\) => this\.backFromSetup\(\)/, 'the Back button');
  assert.match(src, /const from = this\.state === 'picker' \? 'picker' : 'main'/);
  assert.match(src, /private backFromSetup\(\): void \{ if \(this\.target\?\.from === 'picker'\) void this\.showPicker\(\); else this\.showMain\(\); \}/);
});

test('a refused key reads as refused: its row, the Narrator line and the Setup headline (a key not checked yet stays plain)', async () => {
  const { checkWord, refusedNames, keyTrouble } = await import('../src/home/server-settings.ts');
  const { setupHeadline } = await import('../src/home/setup-section.ts');
  assert.deepEqual(checkWord({ set: true, check: null }), { text: '', bad: false });
  assert.deepEqual(checkWord({ set: true, check: { ok: false, refused: true, status: 401, at: 1 } }), { text: 'refused', bad: true });
  assert.deepEqual(checkWord({ set: true, check: { ok: false, refused: true, status: 402, at: 1 } }), { text: 'no credit left', bad: true });
  assert.deepEqual(checkWord({ set: true, check: { ok: true, refused: false, at: 1 } }), { text: 'works', bad: false });
  assert.deepEqual(checkWord({ set: false, check: { ok: false, refused: true, status: 401, at: 1 } }), { text: '', bad: false }, 'a removed key has no verdict');
  assert.match(keyTrouble(401, 'openrouter'), /check you copied all of it.*passed over/);
  assert.match(keyTrouble(402, 'openrouter'), /no credit left.*Test/);
  const d = { keys: { openrouter: { set: true, hint: '…', source: 'file' }, anthropic: { set: false, hint: null, source: null } }, options: { providers: [{ id: 'openrouter', label: 'OpenRouter', key: 'openrouter', refused: true }, { id: 'anthropic', label: 'Anthropic', key: 'anthropic', refused: true }] } };
  assert.deepEqual(refusedNames(d as never), ['OpenRouter']);
  const it = (state: string) => ({ id: state, label: '', state, mark: '', word: '', detail: '', next: null, jump: null }) as never;
  assert.equal(setupHeadline({ ready: true, items: [it('ok'), it('info')] }), '✓ Ready to follow your sessions');
  assert.equal(setupHeadline({ ready: true, items: [it('ok'), it('missing')] }), '✓ Ready to follow your sessions · one item needs a look (marked ✕ or !)');
  assert.equal(setupHeadline({ ready: false, items: [it('missing')] }), '✕ Not ready yet: see the items marked ✕');
});

test('Settings opening asks the server again: a server that stopped reads as away (every block says so, Setup offers Retry); the same answer redraws nothing', async () => {
  const { ServerSettings } = await import('../src/home/server-settings.ts');
  const { SERVER_AWAY } = await import('../src/home/forms.ts');
  const { api } = await import('../src/home/api.ts');
  const real = globalThis.fetch;
  const answer = { settings: { stillWatching: 10, blinking: true, volumes: { voice: 1, effects: 1, ambience: 1, music: 1 } }, keys: {}, narrator: null, overridden: [], options: { providers: [] } };
  let down = false;
  globalThis.fetch = (async () => { if (down) throw new TypeError('fetch failed'); return new Response(JSON.stringify(answer), { status: 200, headers: { 'Content-Type': 'application/json' } }); }) as typeof fetch;
  try {
    const s = new ServerSettings(), seen: unknown[] = [];
    s.onChange(d => seen.push(d));
    const setup = s.extras().find(x => x.title === 'Status')!;
    assert.equal(typeof setup.onOpen, 'function', 'the status at the top hears Settings open');
    assert.equal(s.extras().filter(x => x.onOpen).length, 1, 'one block asks for all');
    await s.refresh();
    assert.equal(s.status, 200); assert.equal(seen.length, 1);
    await s.refresh();
    assert.equal(seen.length, 1, 'the same answer: nothing drawn anew');
    down = true;
    await s.refresh();
    assert.equal(s.status, 0); assert.equal(s.data, null); assert.deepEqual(seen.at(-1), null);
    const r = await api('/api/setup');
    assert.deepEqual(r, { ok: false, status: 0, error: SERVER_AWAY });
    assert.match(SERVER_AWAY, /Start it again \(npm start, or docker compose up\)/);
  } finally { globalThis.fetch = real; }
});

test('Settings tells its blocks it opened (shell.ts), and the picker hides pairing and the ID box while the server is away', () => {
  const shell = readFileSync(new URL('../src/shell.ts', import.meta.url), 'utf8');
  assert.match(shell.slice(shell.indexOf('function open()'), shell.indexOf('function close()')), /for \(const b of blocks\) b\.onOpen\?\.\(\);/);
  const home = readFileSync(new URL('../src/home/home.ts', import.meta.url), 'utf8');
  assert.match(home, /for \(const q of \['#pair-box', '#byid'\]\) \{ const e = this\.card\.querySelector<HTMLElement>\(q\); if \(e\) e\.hidden = away; \}/);
  const css = readFileSync(new URL('../src/home/home.css', import.meta.url), 'utf8');
  assert.match(css, /#home #pair-box\[hidden\], #home #byid\[hidden\] \{ display: none; \}/, 'their display rules would beat [hidden]');
});

test('the first start: Settings never opens by itself; the menu shows Start here until Got it or anything starts', () => {
  const src = readFileSync(new URL('../src/home/home.ts', import.meta.url), 'utf8');
  const doze = src.slice(src.indexOf('private doze(): void'), src.indexOf('/** The first gesture'));
  assert.doesNotMatch(doze, /panel\.(open|reveal)\(/, 'waking never opens Settings');
  assert.doesNotMatch(src, /setTimeout\([^)]*panel\.(open|reveal)/, 'nor does a timer');
  const main = src.slice(src.indexOf('showMain({ fromWake = false } = {}): void'), src.indexOf('// ------------------------------------------------------------ Start here'));
  assert.match(main, /\$\{!setupSeen\(\) \? `<div class="start-here"/, 'a first visit gets Start here under the menu');
  const start = src.slice(src.indexOf('async start(route: Route, title: string)'), src.indexOf('/** One of the viewer\'s own voices'));
  assert.match(start, /markSetupSeen\(\);/, 'anything started ends the first visit');
  const card = src.slice(src.indexOf('private startHereHTML(): string'), src.indexOf('private wireStartHere'));
  assert.match(card, /Watch the demo: about four minutes, nothing to set up\./);
  assert.match(card, /addKey = !out && !!s\.data && !s\.data\.narrator/, 'the key line only when there is no narrator');
});

test('first paint: the page is dark before its code arrives, and the menu hides the watch view\'s chrome before the room is built', async () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /<style>html, body \{ margin: 0; background: #07060b;/);
  const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
  const hide = main.indexOf("document.body.classList.add('in-menu')"), mount = main.indexOf('await WatchView.mount(');
  assert.ok(hide > 0 && hide < mount, 'in-menu is set before WatchView.mount draws the bar and Watch');
  assert.match(main, /if \(menu \|\| route\.kind === 'demo'\) document\.body\.classList\.add\('in-menu'\);/, 'deep links to a follow or a replay keep their bar');
});

test('signed out: a refused link says so first; the steps name both token files and a new token by the server (Settings needs signing in)', async () => {
  const { tokenHTML } = await import('../src/home/api.ts');
  const plain = tokenHTML(true, false), refused = tokenHTML(true, true);
  assert.doesNotMatch(plain, /was refused/);
  assert.match(refused, /That link's token was refused\.<\/b> It may be an old one: a new token was made since\. Use the newest link the server printed\./);
  for (const h of [plain, refused]) {
    assert.doesNotMatch(h, /Settings → Access/, 'Access is locked while signed out');
    assert.match(h, /~\/\.config\/agent-pov\/token/); assert.match(h, /with Docker .*\.\/data\/config\/token/);
    assert.match(h, /start the server with .*--new-token/);
  }
});

test('Enter a session ID says where the ID is, and every form it names passes the field\'s own check', async () => {
  const { ID_WHERE } = await import('../src/home/sessions.ts');
  const { SESSION_ID } = await import('../src/home/route.ts');
  assert.match(ID_WHERE, /file's name/); assert.match(ID_WHERE, /whole path/);
  for (const id of ['c0c0c0c0-1111-4222-8333-444444444444', 'ses_abc123', '/home/you/.claude/projects/-home-you-app/c0c0c0c0-1111-4222-8333-444444444444.jsonl']) assert.ok(SESSION_ID.test(id), id);
});

test('a scene picked by hand holds for the tab: a reload or a link opened in it keeps the room; a fresh tab draws again', () => {
  const ids = ['a', 'b', 'c'], tab = new Map<string, string>();
  const store = { getItem: (k: string) => tab.get(k) ?? null, setItem: (k: string, v: string) => void tab.set(k, v) };
  assert.equal(heldScene(store), null);
  holdScene('b', store);
  for (let k = 0; k < 20; k++) assert.equal(visitScene(ids, 'shuffle', 'b', [], mulberry32(k), false, heldScene(store)), 'b', 'shuffle keeps the hand pick in this tab');
  assert.equal(visitScene(ids, 'some', 'b', ['a', 'c'], () => 0, false, 'b'), 'b');
  assert.notEqual(visitScene(ids, 'shuffle', 'b', [], () => 0, false, null), 'b', 'a fresh tab (nothing held) draws another');
  assert.equal(visitScene(ids, 'shuffle', 'b', [], () => 0, false, 'gone'), 'a', 'a held scene that no longer exists is passed over');
  const broken = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
  assert.equal(heldScene(broken), null); holdScene('a', broken);
});

test("Settings' search finds a row by its group's title and note as well as its own words, and a button row by its words ('clock' finds Time of day)", async () => {
  const { searchWords, rowMatches } = await import('../src/set-search.ts');
  const room = { title: 'Room & time', note: 'The time of day: the clock at the top.' };
  assert.equal(rowMatches(searchWords('clock'), 'Blinking lights On Off', room), true, 'a word of the note');
  assert.equal(rowMatches(searchWords('Clock  blinking'), 'Blinking lights On Off', room), true, 'note and row words together');
  assert.equal(rowMatches(searchWords('room'), 'Blinking lights', room), true, 'the title');
  assert.equal(rowMatches(searchWords('clock'), 'Subtitles On Off', { title: 'Voice & speech' }), false);
  assert.equal(rowMatches(searchWords(''), 'anything', room), true, 'no words: everything');
  const watch = readFileSync(new URL('../src/watch.ts', import.meta.url), 'utf8');
  assert.match(watch, /type: 'button', key: 'open-time', label: 'Time of day', action: 'Set the time…', keywords: '[^']*clock/, 'Time of day is found by "clock"');
  const shell = readFileSync(new URL('../src/shell.ts', import.meta.url), 'utf8');
  assert.match(shell, /rowMatches\(words, text, g\)/, 'the panel filters with the group');
});

test("Settings' words are the viewer's: no code names ('director'), no '(as text)', '(dev list)' or a block's code title in what it shows", () => {
  for (const f of ['../src/watch.ts', '../src/main.ts', '../src/shell.ts', '../src/home/server-settings.ts', '../src/home/setup-section.ts']) {
    const src = readFileSync(new URL(f, import.meta.url), 'utf8').split('\n').filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
    const shown = [...src.matchAll(/(['`])((?:(?!\1)[^\\\n]|\\.)*)\1/g)].map(m => m[2]!).filter(t => /\s/.test(t));
    for (const t of shown) assert.doesNotMatch(t, /\bdirector\b|\(as text\)|\(dev list\)|\(Voice and the boss\)/i, `${f}: "${t}"`);
  }
});

test('Settings open on a wide screen: the menu\'s top bar moves left of the panel, by the panel\'s own width', () => {
  const home = readFileSync(new URL('../src/home/home.css', import.meta.url), 'utf8'), shell = readFileSync(new URL('../src/shell.css', import.meta.url), 'utf8');
  const panelW = /#settings \{[^}]*\bwidth: (clamp\([^)]*\))/.exec(shell)?.[1];
  assert.ok(panelW, 'the panel has its width');
  const rule = /body\.settings-open #home \.corner \{([^}]*)\}/.exec(home)?.[1] ?? '';
  assert.ok(rule.includes(`--setw: ${panelW}`), 'the bar uses the same width as the panel');
  assert.match(rule, /right: calc\(var\(--setw\) \+ 24px\)/);
  assert.match(rule, /width: calc\([^;]*- var\(--setw\)\)/, 'and gives up that much room, so it never reaches the column');
});

test('a phone held sideways: the controls at the screen edges keep out of the notch (safe-area insets)', async () => {
  const css = (readFileSync(new URL('../src/shell.css', import.meta.url), 'utf8') + readFileSync(new URL('../src/home/home.css', import.meta.url), 'utf8')).replace(/\/\*[\s\S]*?\*\//g, '');
  const rule = (sel: string) => [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].filter(m => m[1]!.trim() === sel).map(m => m[2]!).join(';');
  assert.match(rule('#back'), /left: max\(10px, env\(safe-area-inset-left\)\)/, 'the ‹ back button');
  assert.match(rule('#bar'), /env\(safe-area-inset-left\)/, 'the bar');
  assert.match(rule('#home .col'), /padding:[^;]*env\(safe-area-inset-left\)/, 'the menu column');
  assert.match(rule('#home .col.wide'), /padding-left: calc\(48px \+ env\(safe-area-inset-left\)\)/);
  assert.match(rule('#home .corner'), /right: max\(\d+px, env\(safe-area-inset-right\)\)/, 'the top bar');
  // every pop-up is placed by its button (pop.ts), never pinned to one side of the screen in CSS
  for (const s of ['#scene-pop', '#episode-pop', '#music-pop', '#time-pop, #sound-pop, #who-pop, #clip-pop']) assert.doesNotMatch(rule(s), /(^|;)\s*(left|right|bottom|top):/, s);
  assert.match(rule(':root'), /--sal: env\(safe-area-inset-left/); assert.match(rule(':root'), /--sar: env\(safe-area-inset-right/);
  for (const s of ['#settings .set-head', '#settings .set-body']) assert.match(rule(s), /calc\(16px \+ env\(safe-area-inset-right\)\)/, s);
  const { popLeft } = await import('../src/pop.ts');
  // a button in the right half: the pop-up's right edge lines up with the button's
  assert.equal(popLeft(844, { left: 760, right: 800 }, 300), 500, 'over its button, right edges lined up');
  assert.equal(popLeft(844, { left: 800, right: 840 }, 300), 536, 'never past the right edge');
  assert.equal(popLeft(844, { left: 800, right: 840 }, 300, { right: 47 }), 489, 'nor into a notch on the right');
  // a button in the left half (Zen's Scenes, the first in its bar): the left edges line up, the pop-up opens over it
  assert.equal(popLeft(1280, { left: 12, right: 56 }, 360), 12, 'over its button, left edges lined up');
  assert.equal(popLeft(844, { left: 4, right: 48 }, 300, { left: 47 }), 55, 'clear of a notch on the left');
  assert.equal(popLeft(390, { left: 300, right: 380 }, 400), 8, 'wider than the room: the left edge wins');
  for (const [w, l, r, pw] of [[390, 10, 54, 300], [390, 200, 244, 300], [1280, 600, 644, 300], [1280, 1200, 1240, 340], [844, 60, 104, 360]] as const) {
    const x = popLeft(w, { left: l, right: r }, pw);
    assert.ok(x >= 8 && x + pw <= w - 8 + 1e-9, `inside the screen: ${w} ${l}`);
    assert.ok(x <= (l + r) / 2 && x + pw >= (l + r) / 2, `over its button's centre: ${w} ${l}`);
  }
});

test('the Library on a phone: one sheet height for every tab (the tab row never jumps)', () => {
  const css = readFileSync(new URL('../src/home/home.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const phone = css.slice(css.indexOf('@media (max-width: 640px), (max-aspect-ratio: 4/5) {'));
  const rule = /#home \.col\.wide\.library \{([^}]*)\}/.exec(phone)?.[1] ?? '';
  const h = /(?:^|;)\s*height: ([^;]+);/.exec(rule)?.[1]?.trim();
  assert.ok(h, 'a fixed height, not only a max');
  assert.match(rule, new RegExp(`max-height: ${h!.replace(/[()]/g, '\\$&')}`), 'the same as its max');
  const home = readFileSync(new URL('../src/home/home.ts', import.meta.url), 'utf8');
  assert.match(home, /this\.screen\('wide library'/, 'the Library screen carries the class');
});
