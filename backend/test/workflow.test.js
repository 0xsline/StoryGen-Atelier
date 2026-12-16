const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'storygen-test-'));
process.env.STORYGEN_DATA_DIR = temp;
for (const key of Object.keys(process.env)) {
  if (/^(MINIMAX_|GEMINI_|VERTEX_|LLM_|IMAGE_|VIDEO_)/.test(key)) delete process.env[key];
}
Object.assign(process.env, { VIDEO_PROVIDER: 'vertex', VERTEX_PROJECT_ID: 'test', VIDEO_CONCURRENCY: '2' });

const { storeImage, readImage, resolveAsset } = require('../src/services/assets');
const { validateShots } = require('../src/services/shotSchema');
const { models } = require('../src/services/models');
const llm = require('../src/services/llmService');
const images = require('../src/services/imageGenService');
const video = require('../src/services/videoService');
const providers = require('../src/services/videoProviders');
const media = require('../src/services/media');
const logs = require('../src/services/videoLogStore');
const storyboardLogs = require('../src/services/storyboardLogStore');
const app = require('../src/app');
const frame = i => storeImage(fs.readFileSync(path.join(__dirname, '../../frontend/public/images/shot' + i + '.jpg')));
const story = (name = 'story') => Array.from({ length: 6 }, (_, i) => ({
  shot: i + 1, prompt: 'Image ' + i, motion: name + i, duration: 4, description: '画面 ' + i,
  shotStory: '故事 ' + i, mode: i === 5 ? 'cut' : 'flow', ...frame(i % 4 + 1), status: 'ready',
}));
let server;
let origin;
before(async () => {
  await new Promise(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
  origin = 'http://127.0.0.1:' + server.address().port + '/api/storyboard/';
});
after(async () => {
  await new Promise(resolve => server.close(resolve));
  fs.rmSync(temp, { recursive: true, force: true });
});
const post = (route, data) => fetch(origin + route, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
});

test('short, repeated or invalid output cannot be padded into a valid draft', () => {
  const shots = story();
  assert.equal(validateShots(shots, 6).length, 6);
  assert.throws(() => validateShots(shots.slice(0, 2), 6), /数量/);
  shots[1].prompt = shots[0].prompt;
  assert.throws(() => validateShots(shots, 6), /重复/);
  shots[0].motion = '';
  assert.throws(() => validateShots(shots, 6), /动作/);
});

test('upload de-duplicates images, preserves MIME, and rejects unknown data', async () => {
  const asset = frame(1);
  const part = readImage(asset);
  assert.equal(part.mimeType, 'image/jpeg');
  const res = await post('asset', { image: 'data:image/jpeg;base64,' + part.data });
  assert.deepEqual(await res.json(), asset);
  assert.equal((await post('asset', { image: 'data:image/png;base64,aW1n' })).status, 400);
  assert.throws(() => resolveAsset({ imageUrl: 'missing.png' }));
  assert.ok(JSON.stringify(story()).length < 5000);
});

test('all image failures are recorded as zero and blocked before any video task', async t => {
  t.mock.method(llm, 'generatePrompts', async () => validateShots(story(), 6));
  t.mock.method(images, 'generateImage', async () => { throw Error('render failed'); });
  const submit = t.mock.method(providers, 'submit', async () => assert.fail('invalid task'));
  const res = await post('generate', { sentence: 'test' });
  const { storyboard, status, generatedShots } = await res.json();
  assert.equal(status, 'error');
  assert.equal(generatedShots, 0);
  assert.equal(storyboardLogs.getLogs()[0].generatedShots, 0);
  assert.equal((await post('generate-video', { storyboard })).status, 400);
  assert.equal((await post('generate-video', { storyboard: story().map(s => ({ ...s, imageUrl: 'https://placehold.co/test' })) })).status, 400);
  assert.equal(submit.mock.callCount(), 0);
});

test('demo has local, ready frames and never submits paid work', async () => {
  const { storyboard } = await (await post('generate', { sentence: 'test', shotCount: 2 })).json();
  assert.ok(storyboard.every(s => s.demo && s.assetId && s.mode === 'hold'));
  const { clips } = await (await post('preview', { storyboard })).json();
  assert.ok(clips.every(c => c.status === 'local'));
});

test('flow depends on both frames, cuts only on the current frame, and model changes invalidate cache keys', () => {
  const board = story();
  const keys = () => video.preview(board).map(c => c.key);
  const prev = keys();
  Object.assign(board[2], frame(4));
  assert.deepEqual(keys().map((k, i) => k !== prev[i]), [false, true, true, false, false, false]);
  board[1].mode = 'cut';
  const cut = keys()[1];
  Object.assign(board[2], frame(2));
  assert.equal(keys()[1], cut);
  process.env.VERTEX_VEO_MODEL = 'publishers/google/models/veo-3.1-fast-generate-001';
  try {
    assert.equal(models().video, 'veo-3.1-fast-generate-001');
    assert.notEqual(keys()[1], cut);
  } finally { delete process.env.VERTEX_VEO_MODEL; }
});

function fakeRender(t) {
  t.mock.method(media, 'renderClip', async (plan, download) => {
    await download();
    const file = 'clip_' + plan.key + '.mp4';
    fs.writeFileSync(path.join(temp, 'videos', file), 'synthetic');
    return file;
  });
  t.mock.method(media, 'stitchVideos', async urls => {
    assert.equal(urls.length, 6);
    return 'output.mp4';
  });
}

test('five successes survive one terminal failure, then only the failed clip is submitted again', async t => {
  fakeRender(t);
  const board = story('failure');
  const submit = t.mock.method(providers, 'submit', async p => 'task' + p.index);
  let first = true;
  let active = 0;
  let peak = 0;
  t.mock.method(providers, 'download', async (_, id) => {
    peak = Math.max(peak, ++active);
    await new Promise(resolve => setImmediate(resolve));
    active--;
    if (first && id === 'task2') { first = false; throw new providers.TerminalFailure('failed'); }
  });
  await assert.rejects(video.render(board), /第 3 段/);
  assert.equal(peak, 2);
  assert.equal(logs.getLogs().find(row => row.status === 'error').clipResults.length, 5);
  assert.equal(video.preview(board).filter(c => c.status === 'completed').length, 5);
  assert.equal((await video.render(board)).videoUrl, 'output.mp4');
  assert.equal(submit.mock.callCount(), 7);
  assert.equal(submit.mock.calls.at(-1).arguments[0].index, 2);
});

test('interrupted polling survives module reload, duplicate clicks and reassembly', async t => {
  fakeRender(t);
  const board = story('resume');
  const submit = t.mock.method(providers, 'submit', async () => 'op');
  let interrupted = true;
  t.mock.method(providers, 'download', async (_, id) => {
    assert.equal(id, 'op');
    if (interrupted) { interrupted = false; throw Error('offline'); }
  });
  await assert.rejects(video.render(board, { index: 2 }), /offline/);
  assert.equal(video.preview(board)[2].status, 'pending');
  delete require.cache[require.resolve('../src/services/videoService')];
  delete require.cache[require.resolve('../src/services/clipStore')];
  const resumed = require('../src/services/videoService');
  await Promise.all([resumed.render(board, { index: 2 }), resumed.render(board, { index: 2 })]);
  assert.equal(submit.mock.callCount(), 1);
  await resumed.render(board);
  await resumed.render(board);
  assert.equal(submit.mock.callCount(), 6);
  await assert.rejects(resumed.render(board, { expectedKeys: ['outdated'] }), /变动/);
});

test('real FFmpeg exports, validates, mixes and prepares an on-demand review without provider traffic', async t => {
  const { execFileSync } = require('node:child_process');
  const ffmpeg = media.ffmpeg;
  const board = story('local').slice(0, 2).map(s => ({ ...s, mode: 'hold' }));
  const { videoUrl, clips } = await video.render(board);
  const local = url => path.join(temp, 'videos', path.basename(url));
  assert.ok(fs.statSync(local(videoUrl)).size > 0);
  const stitched = await post('stitch', { videoUrls: clips.map(c => c.videoPath) });
  assert.equal((await stitched.json()).stitchedUrl, videoUrl);
  const wav = execFileSync(ffmpeg, ['-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=duration=1', '-f', 'wav', '-']);
  const audio = await fetch(origin + 'audio', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: wav });
  assert.equal(audio.status, 200);
  const { id } = await audio.json();
  const subtitleId = 'a'.repeat(64) + '.srt';
  fs.writeFileSync(path.join(temp, 'assets', subtitleId), '1\n00:00:00,100 --> 00:00:01,100\nHello\n');
  const mixed = await post('mix', { url: videoUrl, tracks: [{ id, subtitleId, gain: 0.5 }], sourceGain: 0.5 });
  const { url } = await mixed.json();
  assert.notEqual(url, videoUrl);
  assert.match(execFileSync(ffmpeg, ['-loglevel', 'error', '-i', local(url), '-map', '0:s:0', '-f', 'srt', '-']).toString(), /Hello/);
  assert.ok(fs.statSync(local(url)).size > 0);
  assert.ok(fs.existsSync(local(videoUrl)));
  process.env.GEMINI_API_KEY = 'mock';
  t.mock.method(require('../src/services/models'), 'gemini', async (_model, parts) => {
    assert.equal(parts[1].inlineData.mimeType, 'video/mp4');
    assert.ok(parts[1].inlineData.data.length > 100);
    return { text: '[]' };
  });
  try {
    const res = await post('review', { storyboard: board, index: 0, key: clips[0].key });
    assert.deepEqual((await res.json()).issues, []);
  } finally { delete process.env.GEMINI_API_KEY; }
});

test('partial boards still return good assets and failed cards can be redrawn independently', async t => {
  t.mock.method(llm, 'generatePrompts', async () => validateShots(story(), 6));
  let i = 0;
  t.mock.method(images, 'generateImage', async ({ references }) => {
    if (++i === 3) throw new Error('one failed image');
    if (i > 1) assert.equal(references[0].assetId, frame(1).assetId);
    return frame(1);
  });
  const { storyboard, status, generatedShots } = await (await post('generate', { sentence: 'partial' })).json();
  assert.equal(status, 'partial');
  assert.equal(generatedShots, 5);
  assert.equal(storyboard[2].status, 'failed');
  const fixed = await post('regenerate-shot', { shot: storyboard[2] });
  assert.deepEqual(await fixed.json(), frame(1));
  const locked = await post('regenerate-shot', { shot: { ...storyboard[0], locked: true } });
  assert.equal(locked.status, 400);
  assert.equal(i, 7);
});

test('plan-only requests preserve explicit empty casts and never trigger an image request', async t => {
  const refs = [1, 2].map(n => ({ ...frame(n), name: '角色' + n, kind: 'character' }));
  const draft = t.mock.method(llm, 'generatePrompts', async (_text, _count, _style, cast, target) => {
    assert.equal(target, 10);
    return validateShots(story(), 6).slice(0, 2).map((shot, i) =>
      ({ ...shot, mode: 'cut', references: i === 0 ? [cast[1]] : [] }));
  });
  const draw = t.mock.method(images, 'generateImage', async () => assert.fail('unexpected render'));
  const body = { sentence: 'test', shotCount: 2, targetDuration: 10, planOnly: true, references: refs };
  const result = await (await post('generate', body)).json();
  assert.equal(result.status, 'draft');
  assert.equal(result.generatedShots, 0);
  assert.deepEqual(result.storyboard.map(s => s.references.map(r => r.name)), [['角色2'], []]);
  assert.ok(result.storyboard.every(s => !s.autoReference && !s.imageUrl));
  assert.equal((await post('generate', { ...body, targetDuration: 11 })).status, 400);
  assert.equal((await post('generate', { ...body, references: [refs[0], refs[0]] })).status, 400);
  const manual = await (await post('generate', { ...body, manual: true, sentence: '角色1写信。角色2看信。' })).json();
  assert.equal(manual.status, 'draft');
  assert.equal(draft.mock.callCount(), 1);
  assert.equal(draw.mock.callCount(), 0);
});

test('cross-site requests cannot submit local model work', async () => {
  const res = await fetch(origin + 'generate', { method: 'POST', headers: { Origin: 'https://external.invalid' } });
  assert.equal(res.status, 403);
});
