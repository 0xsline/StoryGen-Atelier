const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const undici = require('undici');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'storygen-grok-'));
for (const key of Object.keys(process.env)) {
  if (/^(XAI_|MINIMAX_|GEMINI_|VERTEX_|LLM_|IMAGE_|VIDEO_)/.test(key)) delete process.env[key];
}
process.env.STORYGEN_DATA_DIR = temp;
const original = undici.fetch;
let respond;
undici.fetch = (url, opts) => respond(url, opts);
after(() => {
  undici.fetch = original;
  fs.rmSync(temp, { recursive: true, force: true });
});

const grok = require('../src/services/grokClient');
const llm = require('../src/services/llmService');
const images = require('../src/services/imageGenService');
const video = require('../src/services/videoService');
const media = require('../src/services/media');
const { models } = require('../src/services/models');
const { storeImage, videoDir } = require('../src/services/assets');
const frame = i => fs.readFileSync(path.join(__dirname, '../../frontend/public/images/shot' + i + '.jpg'));
const first = storeImage(frame(1));
const last = storeImage(frame(2));
const board = [
  { ...first, mode: 'flow', motion: 'Dolly in', duration: 4 },
  { ...last, mode: 'hold', duration: 4 },
];

test('Grok is opt-in per stage and configuration does not expose credentials', () => {
  process.env.XAI_API_KEY = 'fixture-only';
  assert.equal(llm.hasConfiguredTextApiKey(), false);
  assert.equal(models().imageProvider, 'gemini');
  assert.equal(models().videoProvider, 'vertex');
  process.env.IMAGE_PROVIDER = 'grok';
  assert.equal(models().imageAvailable, true);
  assert.equal(llm.hasConfiguredTextApiKey(), false);
  assert.equal(models().videoProvider, 'vertex');
  delete process.env.XAI_API_KEY;
  process.env.GEMINI_API_KEY = 'other-provider';
  process.env.LLM_PROVIDER = process.env.VIDEO_PROVIDER = 'grok';
  assert.equal(models().imageAvailable, false);
  assert.equal(llm.hasConfiguredTextApiKey(), false);
  assert.equal(video.preview(board)[0].available, false);
  process.env.XAI_API_KEY = 'fixture-only';
  assert.equal(llm.hasConfiguredTextApiKey(), true);
  assert.equal(video.preview(board)[0].available, true);
  assert.doesNotMatch(JSON.stringify([models(), video.preview(board)]), /fixture-only/);
});

test('Grok receives the storyboard schema and real JPEG transition frames', async () => {
  process.env.LLM_PROVIDER = 'grok';
  process.env.XAI_API_KEY = 'fixture-only';
  respond = (url, opts) => {
    assert.equal(url, 'https://api.x.ai/v1/responses');
    const { input, text, store } = JSON.parse(opts.body);
    assert.equal(store, false);
    assert.equal(text.format.type, 'json_schema');
    assert.equal(text.format.strict, true);
    assert.equal(text.format.schema.additionalProperties, false);
    const { shots } = text.format.schema.properties;
    if (shots) {
      assert.equal(shots.minItems, 2);
      const shot = { scene: 'Room', scale: 'wide', camera: 'push', duration: 4, mode: 'cut', speaker: 'silent', line: '' };
      return Response.json({ output_text: JSON.stringify({ shots: [shot, shot] }) });
    }
    const parts = input[0].content.filter(p => p.type === 'input_image');
    assert.equal(parts.length, 2);
    assert.equal(parts[0].image_url, 'data:image/jpeg;base64,' + frame(1).toString('base64'));
    return Response.json({ output_text: '{"transition_prompt":"Pan","duration":4}' });
  };
  const shots = await llm.generatePrompts('A letter arrives.\nThe light fades.', 2);
  assert.equal(shots.length, 2);
  assert.equal((await llm.analyzeShotTransition(first, last)).transition_prompt, 'Pan');
});

test('Grok uploads only selected references and stores generated, edited and multi-image results', async () => {
  process.env.IMAGE_PROVIDER = 'grok';
  process.env.XAI_API_KEY = 'fixture-only';
  for (const references of [[], [first], [first, last]]) {
    respond = (url, opts) => {
      const body = JSON.parse(opts.body);
      assert.equal(url, 'https://api.x.ai/v1/images/' + (references.length ? 'edits' : 'generations'));
      assert.equal(body.response_format, 'b64_json');
      assert.equal(Boolean(body.image), references.length === 1);
      assert.equal(Boolean(body.images), references.length > 1);
      const parts = body.images || (body.image ? [body.image] : []);
      assert.equal(parts.length, references.length);
      for (const [i, item] of parts.entries()) {
        assert.equal(item.type, 'image_url');
        assert.ok(item.url === 'data:image/jpeg;base64,' + frame(i + 1).toString('base64'));
      }
      return Response.json({ data: [{ b64_json: frame(1).toString('base64') }] });
    };
    assert.deepEqual(await images.generateImage({ prompt: 'A letter', references }), first);
  }
  await assert.rejects(grok.download('https://untrusted.example/clip'), /媒体地址/);
});

test('Grok flow retains a submitted job across a poll failure and downloads without API credentials', async () => {
  process.env.VIDEO_PROVIDER = 'grok';
  process.env.XAI_API_KEY = 'fixture-only';
  const file = await media.renderClip({ mode: 'hold', first, duration: 4 });
  const clip = fs.readFileSync(path.join(videoDir, file));
  let submissions = 0;
  let polls = 0;
  let downloads = 0;
  respond = (url, opts) => {
    if (url === 'https://vidgen.x.ai/sample.mp4') {
      assert.equal(opts.headers?.Authorization, undefined);
      downloads++;
      return new Response(clip);
    }
    assert.equal(opts.headers.Authorization, 'Bearer fixture-only');
    if (opts.method === 'POST') {
      const body = JSON.parse(opts.body);
      assert.ok(body.last_frame.url.startsWith('data:image/jpeg;base64,'));
      assert.ok(body.image.url.startsWith('data:image/jpeg;base64,'));
      submissions++;
      return Response.json({ request_id: 'task-1' });
    }
    assert.equal(url, 'https://api.x.ai/v1/videos/task-1');
    if (++polls === 1) return new Response('unavailable', { status: 503 });
    return Response.json({ status: 'done', video: { url: 'https://vidgen.x.ai/sample.mp4' } });
  };
  const key = video.preview(board)[0].key;
  await assert.rejects(video.render(board, { index: 0 }), /503/);
  assert.equal(video.preview(board)[0].status, 'pending');
  const result = await video.render(board, { index: 0 });
  assert.equal(result.clips[0].status, 'completed');
  await video.render(board, { index: 0 });
  assert.deepEqual([submissions, polls, downloads], [1, 2, 1]);
  process.env.XAI_VIDEO_GENERATE_AUDIO = 'false';
  assert.notEqual(video.preview(board)[0].key, key);
  process.env.XAI_VIDEO_RESOLUTION = '1080p';
  assert.throws(() => video.preview(board), /首尾帧/);
  assert.equal(video.preview([{ ...board[0], mode: 'cut' }, board[1]])[0].resolution, '1080p');
  delete process.env.XAI_VIDEO_RESOLUTION;
  delete process.env.XAI_VIDEO_GENERATE_AUDIO;
});

test('Grok terminal outcomes clear the job ID without downloading rejected media', async () => {
  process.env.VIDEO_PROVIDER = 'grok';
  process.env.XAI_API_KEY = 'fixture-only';
  const rejected = [{ ...board[0], mode: 'cut', motion: 'A different shot' }, board[1]];
  let jobs = 0;
  respond = (url, opts) => {
    if (opts.method === 'POST') {
      assert.equal(JSON.parse(opts.body).last_frame, undefined);
      return Response.json({ request_id: 'rejected-' + ++jobs });
    }
    assert.ok(url.endsWith('/videos/rejected-' + jobs));
    if (jobs === 1) return Response.json({ status: 'failed', error: { message: 'private details' } });
    return Response.json({ status: 'done', video: { respect_moderation: false, url: 'https://vidgen.x.ai/rejected.mp4' } });
  };
  await assert.rejects(video.render(rejected, { index: 0 }), /generation failed$/);
  assert.equal(video.preview(rejected)[0].status, 'new');
  await assert.rejects(video.render(rejected, { index: 0 }), /未通过内容审核/);
  assert.equal(video.preview(rejected)[0].status, 'new');
  assert.equal(jobs, 2);
});
