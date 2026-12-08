// A recorded episode (WebM) → MP4 (H.264 + AAC) through /api/convert, when this machine has ffmpeg;
// the work folder is emptied afterwards; the route needs the token like every other.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmp, startServer, until } from './helpers.ts';

const ffmpeg = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0;

test('convert: a WebM upload comes back as an MP4 with H.264 and AAC; nothing stays behind', { skip: !ffmpeg && 'no ffmpeg here' }, async (t) => {
  const root = tmp(), webm = join(root, 'in.webm');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=30:duration=1', '-f', 'lavfi', '-i', 'sine=duration=1',
    '-c:v', 'libvpx', '-c:a', 'libopus', '-shortest', webm]);
  const s = await startServer(root);
  t.after(() => s.close());
  assert.deepEqual(await (await s.api('/api/convert')).json(), { ffmpeg: true });
  const r = await fetch(`${s.base}/api/convert`, { method: 'POST', headers: { ...s.headers, 'Content-Type': 'video/webm' }, body: readFileSync(webm) });
  assert.equal(r.status, 200, r.status === 200 ? '' : await r.text());
  assert.equal(r.headers.get('content-type'), 'video/mp4');
  const out = join(root, 'out.mp4');
  writeFileSync(out, Buffer.from(await r.arrayBuffer()));
  const probe = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name', '-of', 'csv=p=0', out]).toString().trim().split('\n').sort();
  assert.deepEqual(probe, ['aac', 'h264']);
  const work = join(root, 'data', 'work'), left = () => (existsSync(work) ? readdirSync(work) : []);
  await until(() => left().length === 0, 30000);
  assert.deepEqual(left(), [], 'the work folder is emptied');
  assert.equal((await fetch(`${s.base}/api/convert`, { method: 'POST', body: 'x' })).status, 401, 'needs the token');
});

test('convert: what is not a video is refused with a reason, and nothing stays behind', { skip: !ffmpeg && 'no ffmpeg here' }, async (t) => {
  const root = tmp();
  const s = await startServer(root);
  t.after(() => s.close());
  const r = await fetch(`${s.base}/api/convert`, { method: 'POST', headers: s.headers, body: 'not a video' });
  assert.equal(r.status, 500);
  assert.match((await r.json() as { error: string }).error, /^ffmpeg failed/);
  const work = join(root, 'data', 'work');
  assert.deepEqual(existsSync(work) ? readdirSync(work) : [], []);
});
