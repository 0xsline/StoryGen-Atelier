const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const undici = require('undici');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'storygen-wanyou-'));
for (const key of Object.keys(process.env)) {
  if (/^(WANYOU_|XAI_|MINIMAX_|GEMINI_|VERTEX_|LLM_|IMAGE_|VIDEO_|COMFYUI_)/.test(key)) {
    delete process.env[key];
  }
}
process.env.STORYGEN_DATA_DIR = temp;
const originalFetch = undici.fetch;
let respond;
undici.fetch = (url, opts) => respond(String(url), opts);
after(() => {
  undici.fetch = originalFetch;
  try {
    fs.rmSync(temp, { recursive: true, force: true });
  } catch {
    // Windows keeps open SQLite handles until process exit.
  }
});

const wanyouClient = require('../src/services/wanyouClient');
const wanyouVideo = require('../src/services/wanyouVideoService');
const { TerminalFailure } = require('../src/services/videoErrors');
const { models } = require('../src/services/models');
const images = require('../src/services/imageGenService');
const video = require('../src/services/videoService');
const media = require('../src/services/media');
const { storeImage, videoDir } = require('../src/services/assets');

const frameBytes = (i) => fs.readFileSync(path.join(__dirname, '../../frontend/public/images/shot' + i + '.jpg'));
const first = storeImage(frameBytes(1));
const last = storeImage(frameBytes(2));
const board = [
  { ...first, mode: 'flow', motion: 'Slow dolly in toward lighthouse', duration: 4 },
  { ...last, mode: 'hold', duration: 4 },
];
const rawFrame = (data) => ({ bytesBase64Encoded: data, mimeType: 'image/png' });

test('wanyouClient resolves defaults, custom overrides, and API key checks', () => {
  const defaults = wanyouClient.getConfig({});
  assert.equal(defaults.baseUrl, 'https://lxmone.xyz/v1');
  assert.equal(defaults.imageModel, 'gpt-image-2.6-flare');
  assert.equal(defaults.videoModel, 'seedance-2.5-flash');

  const custom = wanyouClient.getConfig({
    WANYOU_API_KEY: 'sk-custom',
    WANYOU_BASE_URL: 'https://lxmone.xyz/v1/',
    WANYOU_IMAGE_MODEL: 'seedream-5.5',
    WANYOU_VIDEO_MODEL: 'kling-4.0-flash',
  });
  assert.equal(custom.baseUrl, 'https://lxmone.xyz/v1');
  assert.equal(custom.imageModel, 'seedream-5.5');
  assert.equal(custom.videoModel, 'kling-4.0-flash');

  assert.equal(wanyouClient.hasApiKey({}), false);
  assert.equal(wanyouClient.hasApiKey({ WANYOU_API_KEY: '   ' }), false);
  assert.equal(wanyouClient.hasApiKey({ WANYOU_API_KEY: 'your_wanyou_key' }), false);
  assert.equal(wanyouClient.hasApiKey({ WANYOU_API_KEY: 'sk-live-test' }), true);
});

test('WanYou is strictly opt-in per stage and does not change defaults or leak keys', () => {
  process.env.WANYOU_API_KEY = 'fixture-secret-key';
  delete process.env.IMAGE_PROVIDER;
  delete process.env.VIDEO_PROVIDER;

  assert.equal(models().imageProvider, 'gemini');
  assert.equal(models().videoProvider, 'vertex');

  process.env.IMAGE_PROVIDER = 'wanyou';
  assert.equal(models().imageProvider, 'wanyou');
  assert.equal(models().image, 'gpt-image-2.6-flare');
  assert.equal(models().imageAvailable, true);
  assert.equal(models().videoProvider, 'vertex');

  delete process.env.WANYOU_API_KEY;
  process.env.VIDEO_PROVIDER = 'wanyou';
  assert.equal(models().imageAvailable, false);
  assert.equal(video.preview(board)[0].available, false);

  process.env.WANYOU_API_KEY = 'fixture-secret-key';
  assert.equal(video.preview(board)[0].available, true);
  assert.equal(video.preview(board)[0].model, 'seedance-2.5-flash');
  assert.doesNotMatch(JSON.stringify([models(), video.preview(board)]), /fixture-secret-key/);

  delete process.env.IMAGE_PROVIDER;
  delete process.env.VIDEO_PROVIDER;
  delete process.env.WANYOU_API_KEY;
});

test('fetchModelCatalog parses live public /api/v1/docs/model-catalog without auth', async () => {
  let captured;
  const videoModels = await wanyouClient.fetchModelCatalog({
    purpose: 'video',
    fetchImpl: async (url, opts) => {
      captured = { url, opts };
      return Response.json({
        code: 0,
        message: 'success',
        data: {
          models: [
            { name: 'seedance-2.5-flash', purpose: 'video', protocol_id: 'async-video-videos', available: true },
            { name: 'offline-model', purpose: 'video', protocol_id: 'async-video-videos', available: false },
            { name: 'seedream-5.5', purpose: 'image', protocol_id: 'openai-images', available: true },
          ],
        },
      });
    },
  });
  assert.equal(captured.url, 'https://lxmone.xyz/api/v1/docs/model-catalog');
  assert.equal(captured.opts.headers, undefined);
  assert.deepEqual(videoModels.map((m) => m.name), ['seedance-2.5-flash']);
});

test('WanYou image generation uses /images/generations and /images/edits with references', async () => {
  process.env.IMAGE_PROVIDER = 'wanyou';
  process.env.WANYOU_API_KEY = 'sk-img-test';
  for (const references of [[], [first], [first, last]]) {
    respond = (url, opts) => {
      assert.equal(opts.headers.Authorization, 'Bearer sk-img-test');
      const body = JSON.parse(opts.body);
      assert.equal(url, 'https://lxmone.xyz/v1/images/' + (references.length ? 'edits' : 'generations'));
      assert.equal(body.model, 'gpt-image-2.6-flare');
      assert.equal(body.response_format, 'b64_json');
      if (references.length) {
        assert.equal(body.images.length, references.length);
        assert.ok(body.images[0].startsWith('data:image/jpeg;base64,'));
      } else {
        assert.equal(body.images, undefined);
      }
      return Response.json({ data: [{ b64_json: frameBytes(1).toString('base64') }] });
    };
    assert.deepEqual(await images.generateImage({ prompt: 'Lighthouse dusk', references }), first);
  }
  delete process.env.IMAGE_PROVIDER;
  delete process.env.WANYOU_API_KEY;
});

test('wanyouClient.download enforces SSRF rules and strips auth on cross-origin redirects', async () => {
  for (const bad of [
    'http://cdn.example.com/clip.mp4',
    'https://localhost/clip.mp4',
    'https://127.0.0.1/clip.mp4',
    'https://169.254.169.254/latest/meta-data',
    'https://10.0.0.5/private.mp4',
    'https://192.168.1.10/private.mp4',
  ]) {
    await assert.rejects(
      wanyouClient.download(bad, { env: { WANYOU_API_KEY: 'sk-test' }, fetchImpl: async () => new Response('x') }),
      /媒体地址/
    );
  }

  const seen = [];
  const data = await wanyouClient.download('https://lxmone.xyz/v1/videos/vid_1/content', {
    env: { WANYOU_API_KEY: 'sk-test' },
    authenticated: true,
    fetchImpl: async (url, opts) => {
      seen.push({ url, auth: opts.headers?.Authorization });
      if (url.startsWith('https://lxmone.xyz/')) {
        return new Response(null, {
          status: 302,
          headers: { location: 'https://cdn.example.net/signed/vid_1.mp4?sig=abc' },
        });
      }
      return new Response(Buffer.from('mp4-bytes'));
    },
  });
  assert.equal(data.toString(), 'mp4-bytes');
  assert.deepEqual(seen, [
    { url: 'https://lxmone.xyz/v1/videos/vid_1/content', auth: 'Bearer sk-test' },
    { url: 'https://cdn.example.net/signed/vid_1.mp4?sig=abc', auth: undefined },
  ]);
});

test('wanyouVideoService selects Protocol A (/v1/videos) and Protocol B (/v1/videos/generations)', () => {
  assert.equal(wanyouVideo.endpointForModel('seedance-2.5-flash'), '/videos');
  assert.equal(wanyouVideo.endpointForModel('kling-4.0-flash'), '/videos');
  assert.equal(wanyouVideo.endpointForModel('wan3.0-video'), '/videos');
  assert.equal(wanyouVideo.endpointForModel('seedance-2-5-hc'), '/videos/generations');
  assert.equal(wanyouVideo.endpointForModel('minimax-h3-b'), '/videos/generations');

  const bodyA = wanyouVideo.buildRequestBody(
    { prompt: 'Pan across harbor', firstFrame: rawFrame('QQ=='), lastFrame: rawFrame('Qg=='), durationSeconds: 6 },
    { WANYOU_VIDEO_MODEL: 'seedance-2.5-flash', WANYOU_VIDEO_RESOLUTION: '720p' }
  );
  assert.deepEqual(bodyA, {
    model: 'seedance-2.5-flash',
    prompt: 'Pan across harbor',
    reference_images: ['data:image/png;base64,QQ==', 'data:image/png;base64,Qg=='],
    duration: 6,
    aspect_ratio: '16:9',
    resolution: '720p',
  });

  const bodyB = wanyouVideo.buildRequestBody(
    { prompt: 'Ocean tide', firstFrame: rawFrame('QQ=='), durationSeconds: 50 },
    { WANYOU_VIDEO_MODEL: 'seedance-2-5-hc', WANYOU_VIDEO_GENERATE_AUDIO: 'true' }
  );
  assert.equal(bodyB.duration_seconds, 30);
  assert.equal(bodyB.duration, undefined);
  assert.equal(bodyB.generate_audio, true);
  assert.throws(() => wanyouVideo.buildRequestBody({ prompt: '   ' }, {}), /prompt/i);
});

test('WanYou video workflow retains task ID across transient poll failures and downloads via /content fallback', async () => {
  process.env.VIDEO_PROVIDER = 'wanyou';
  process.env.WANYOU_API_KEY = 'sk-video-test';
  const localFile = await media.renderClip({ mode: 'hold', first, duration: 4 });
  const clipBytes = fs.readFileSync(path.join(videoDir, localFile));
  let submissions = 0;
  let polls = 0;
  let downloads = 0;

  respond = (url, opts) => {
    if (opts.method === 'POST') {
      assert.equal(url, 'https://lxmone.xyz/v1/videos');
      assert.equal(opts.headers.Authorization, 'Bearer sk-video-test');
      const body = JSON.parse(opts.body);
      assert.equal(body.model, 'seedance-2.5-flash');
      assert.equal(body.reference_images.length, 2);
      submissions++;
      return Response.json({ id: 'vid_task_001', status: 'queued' });
    }
    if (url === 'https://lxmone.xyz/v1/videos/vid_task_001') {
      assert.equal(opts.headers.Authorization, 'Bearer sk-video-test');
      if (++polls === 1) return new Response('temporary outage', { status: 503 });
      return Response.json({ id: 'vid_task_001', status: 'completed' });
    }
    if (url === 'https://lxmone.xyz/v1/videos/vid_task_001/content') {
      assert.equal(opts.headers.Authorization, 'Bearer sk-video-test');
      downloads++;
      return new Response(clipBytes);
    }
    throw new Error('Unexpected URL: ' + url);
  };

  await assert.rejects(video.render(board, { index: 0 }), /503/);
  assert.equal(video.preview(board)[0].status, 'pending');
  const result = await video.render(board, { index: 0 });
  assert.equal(result.clips[0].status, 'completed');
  // Re-rendering the completed shot reuses cache without submitting again.
  await video.render(board, { index: 0 });
  assert.deepEqual([submissions, polls, downloads], [1, 2, 1]);

  delete process.env.VIDEO_PROVIDER;
  delete process.env.WANYOU_API_KEY;
});

test('WanYou treats failed as TerminalFailure and preserves task ID on unverified', async () => {
  await assert.rejects(
    wanyouVideo.pollUntilDone('vid_fail', {
      env: { WANYOU_API_KEY: 'sk-test' },
      pollDelayMs: 0,
      fetchImpl: async () => Response.json({ id: 'vid_fail', status: 'failed', error: { message: 'policy' } }),
    }),
    (err) => err instanceof TerminalFailure && /failed/.test(err.message)
  );

  await assert.rejects(
    wanyouVideo.pollUntilDone('vid_unverified', {
      env: { WANYOU_API_KEY: 'sk-test' },
      pollDelayMs: 0,
      fetchImpl: async () => Response.json({ id: 'vid_unverified', status: 'unverified' }),
    }),
    (err) => !(err instanceof TerminalFailure) && /unverified/i.test(err.message)
  );
});
