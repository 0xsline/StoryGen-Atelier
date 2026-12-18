const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const undici = require('undici');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'storygen-imagineart-'));
for (const key of Object.keys(process.env)) {
  if (/^(IMAGINE_|XAI_|MINIMAX_|GEMINI_|VERTEX_|LLM_|IMAGE_|VIDEO_)/.test(key)) delete process.env[key];
}
process.env.STORYGEN_DATA_DIR = temp;
const original = undici.fetch;
let respond;
undici.fetch = (url, opts) => respond(String(url), opts || {});
after(() => {
  undici.fetch = original;
  fs.rmSync(temp, { recursive: true, force: true });
});

const images = require('../src/services/imageGenService');
const providers = require('../src/services/videoProviders');
const { models } = require('../src/services/models');
const { storeImage } = require('../src/services/assets');
const frame = i => fs.readFileSync(path.join(__dirname, '../../frontend/public/images/shot' + i + '.jpg'));
const first = storeImage(frame(1));
const last = storeImage(frame(2));

// One mock for the whole ImagineArt surface: asset uploads, generation
// submit/poll, and signed output downloads (which must carry no API key).
function mockImagineArt({ onSubmit } = {}) {
  let uploads = 0;
  return (url, opts) => {
    if (url.endsWith('/assets/files/uploads')) {
      uploads += 1;
      return Response.json({ status: 'success', data: { id: 'asset-' + uploads, upload_url: 'https://storage.example/put-' + uploads } });
    }
    if (url.startsWith('https://storage.example/')) {
      assert.equal(opts.headers.Authorization, undefined);
      return new Response(null, { status: 200 });
    }
    if (url.includes('/assets/files/')) {
      return Response.json({ status: 'success', data: { status: 'finished' } });
    }
    if (url.endsWith('/image/generate') || url.endsWith('/video/generate')) {
      assert.equal(opts.headers.Authorization, 'Bearer imagine-test');
      onSubmit?.(url, JSON.parse(opts.body));
      return Response.json({ status: 'success', data: { id: 'gen-1', status: 'pending' } }, { status: 202 });
    }
    if (url.endsWith('/generations/gen-1/status')) {
      return Response.json({ status: 'success', data: {
        id: 'gen-1', status: 'completed',
        images: [{ url: 'https://cdn.imagine.art/frame.jpg' }],
        videos: [{ url: 'https://cdn.imagine.art/clip.mp4' }],
      } });
    }
    if (url.startsWith('https://cdn.imagine.art/')) {
      assert.equal(opts.headers?.Authorization, undefined);
      return new Response(url.endsWith('.mp4') ? Buffer.from('clip-bytes') : frame(1));
    }
    throw new Error('Unexpected provider call: ' + url);
  };
}

test('ImagineArt is opt-in per stage and configuration does not expose credentials', () => {
  process.env.IMAGINE_API_KEY = 'imagine-test';
  assert.equal(models().imageProvider, 'gemini');
  assert.equal(models().videoProvider, 'vertex');
  process.env.IMAGE_PROVIDER = 'imagineart';
  assert.equal(models().image, 'imagineart-2.0');
  assert.equal(models().imageAvailable, true);
  assert.equal(models().videoProvider, 'vertex');
  process.env.VIDEO_PROVIDER = 'imagineart';
  assert.equal(models().video, 'happy-wan-frames');
  assert.equal(providers.settings().supported, true);
  assert.doesNotMatch(JSON.stringify(models()), /imagine-test/);
});

test('frames use imagineart-2.0, references switch to the edit model, four references are rejected', async () => {
  process.env.IMAGE_PROVIDER = 'imagineart';
  process.env.IMAGINE_API_KEY = 'imagine-test';
  const submissions = [];
  respond = mockImagineArt({ onSubmit: (url, body) => submissions.push(body) });
  assert.deepEqual(await images.generateImage({ prompt: 'A letter', references: [] }), first);
  assert.equal(submissions[0].model, 'imagineart-2.0');
  assert.equal(submissions[0].input.aspect_ratio, '16:9');
  assert.equal(submissions[0].input.image_urls, undefined);

  assert.deepEqual(await images.generateImage({ prompt: 'A letter', references: [first, last] }), first);
  assert.equal(submissions[1].model, 'imagineart-2.0-edit');
  assert.deepEqual(submissions[1].input.image_urls, [
    'https://asset.imagine.art/processed/asset-1',
    'https://asset.imagine.art/processed/asset-2',
  ]);
  assert.throws(() => images.referencesFor([first, last, first, last]), /3 张参考图/);
});

test('video flow uploads first and last frames and downloads the finished clip', async () => {
  process.env.VIDEO_PROVIDER = 'imagineart';
  process.env.IMAGINE_API_KEY = 'imagine-test';
  let submitted;
  respond = mockImagineArt({ onSubmit: (url, body) => { submitted = body; } });
  const plan = { ...providers.settings(), first, last, duration: 4, prompt: 'Dolly in' };
  const taskId = await providers.submit(plan);
  assert.equal(taskId, 'gen-1');
  assert.deepEqual(submitted, {
    model: 'happy-wan-frames',
    input: {
      image_url: 'https://asset.imagine.art/processed/asset-1',
      prompt: 'Dolly in',
      resolution: '720P',
      aspect_ratio: '16:9',
      duration: 4,
      end_image_url: 'https://asset.imagine.art/processed/asset-2',
    },
  });
  const buffer = await providers.download(plan, taskId);
  assert.equal(buffer.toString(), 'clip-bytes');
});
