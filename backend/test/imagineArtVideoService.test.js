const test = require('node:test');
const assert = require('node:assert/strict');
const imagineArtVideo = require('../src/services/imagineArtVideoService');
const { TerminalFailure } = require('../src/services/videoErrors');

const frame = (data) => ({ bytesBase64Encoded: data, mimeType: 'image/png' });
const env = { IMAGINE_API_KEY: 'imagine-test' };

// Mock the asset upload flow plus generation submit/poll in one fetch.
function mockFetch({ generationStatus = 'completed' } = {}) {
  const calls = [];
  let uploads = 0;
  const fetchImpl = async (target, options = {}) => {
    calls.push({ target, options });
    if (target.endsWith('/assets/files/uploads')) {
      uploads += 1;
      return { ok: true, status: 200, json: async () => ({ status: 'success', data: { id: 'asset-' + uploads, upload_url: 'https://storage.example/put-' + uploads } }) };
    }
    if (target.startsWith('https://storage.example/')) return { ok: true, status: 200 };
    if (target.includes('/assets/files/')) {
      return { ok: true, status: 200, json: async () => ({ status: 'success', data: { status: 'finished' } }) };
    }
    if (target.endsWith('/video/generate')) {
      return { ok: true, status: 202, json: async () => ({ status: 'success', data: { id: 'gen-1', status: 'pending' } }) };
    }
    return { ok: true, status: 200, json: async () => ({ status: 'success', data: { id: 'gen-1', status: generationStatus, videos: [{ url: 'https://cdn.imagine.art/clip.mp4' }] } }) };
  };
  return { calls, fetchImpl };
}

test('settings default to happy-wan frames at 720P and gate unsupported config', () => {
  assert.deepEqual(imagineArtVideo.settings(env), {
    model: 'happy-wan-frames', resolution: '720P', ratio: '16:9',
    region: 'https://api.imagine.art/v1', ready: true, supported: true,
  });
  assert.equal(imagineArtVideo.settings({ ...env, IMAGINE_VIDEO_RESOLUTION: '1080p' }).resolution, '1080P');
  assert.equal(imagineArtVideo.settings({ ...env, IMAGINE_VIDEO_RESOLUTION: '4K' }).supported, false);
  assert.equal(imagineArtVideo.settings({ ...env, IMAGINE_VIDEO_MODEL: 'kling-4.5-frames' }).supported, false);
  assert.equal(imagineArtVideo.settings({}).ready, false);
});

test('builds exact declared inputs and clamps duration', () => {
  const plan = imagineArtVideo.settings(env);
  assert.deepEqual(
    imagineArtVideo.buildInput(
      { prompt: ' slow dolly in ', imageUrl: 'https://asset.imagine.art/processed/a', endImageUrl: 'https://asset.imagine.art/processed/b', durationSeconds: 6 },
      plan
    ),
    {
      image_url: 'https://asset.imagine.art/processed/a',
      prompt: 'slow dolly in',
      resolution: '720P',
      aspect_ratio: '16:9',
      duration: 6,
      end_image_url: 'https://asset.imagine.art/processed/b',
    }
  );
  const closing = imagineArtVideo.buildInput(
    { prompt: 'hold', imageUrl: 'https://asset.imagine.art/processed/a', durationSeconds: 40 }, plan);
  assert.equal(closing.end_image_url, undefined);
  assert.equal(closing.duration, 30);
  assert.throws(() => imagineArtVideo.buildInput({ prompt: '  ', imageUrl: 'x' }, plan), /prompt/i);
});

test('uploads both frames, submits, polls, and returns the video URL', async () => {
  const { calls, fetchImpl } = mockFetch();
  const id = await imagineArtVideo.submit(
    { prompt: 'pan right', firstFrame: frame('QQ=='), lastFrame: frame('Qg=='), durationSeconds: 4 },
    { env, fetchImpl }
  );
  assert.equal(id, 'gen-1');
  const submit = calls.find(call => call.target.endsWith('/video/generate'));
  assert.deepEqual(JSON.parse(submit.options.body), {
    model: 'happy-wan-frames',
    input: {
      image_url: 'https://asset.imagine.art/processed/asset-1',
      prompt: 'pan right',
      resolution: '720P',
      aspect_ratio: '16:9',
      duration: 4,
      end_image_url: 'https://asset.imagine.art/processed/asset-2',
    },
  });
  const url = await imagineArtVideo.pollUntilDone(id, { env, fetchImpl, pollDelayMs: 0 });
  assert.equal(url, 'https://cdn.imagine.art/clip.mp4');
});

test('failed generations are terminal and a missing first frame is rejected', async () => {
  const { fetchImpl } = mockFetch({ generationStatus: 'failed' });
  await assert.rejects(
    imagineArtVideo.pollUntilDone('gen-1', { env, fetchImpl, pollDelayMs: 0 }),
    error => error instanceof TerminalFailure
  );
  await assert.rejects(
    imagineArtVideo.submit({ prompt: 'x', durationSeconds: 4 }, { env, fetchImpl }),
    /首帧/
  );
});
