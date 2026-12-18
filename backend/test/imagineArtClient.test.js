const test = require('node:test');
const assert = require('node:assert/strict');
const imagineArt = require('../src/services/imagineArtClient');

test('resolves base URL and models from env with defaults', () => {
  const cfg = imagineArt.getConfig({});
  assert.equal(cfg.baseUrl, 'https://api.imagine.art/v1');
  assert.equal(cfg.imageModel, 'imagineart-2.0');
  assert.equal(cfg.imageEditModel, 'imagineart-2.0-edit');
  assert.equal(cfg.videoModel, 'happy-wan-frames');

  const custom = imagineArt.getConfig({
    IMAGINE_BASE_URL: 'https://proxy.test/v1/',
    IMAGINE_IMAGE_MODEL: 'imagineart-1.5',
    IMAGINE_VIDEO_MODEL: 'happy-wan-frames',
  });
  assert.equal(custom.baseUrl, 'https://proxy.test/v1');
  assert.equal(custom.imageModel, 'imagineart-1.5');
});

test('detects a usable API key', () => {
  assert.equal(imagineArt.hasApiKey({}), false);
  assert.equal(imagineArt.hasApiKey({ IMAGINE_API_KEY: '  ' }), false);
  assert.equal(imagineArt.hasApiKey({ IMAGINE_API_KEY: 'your_key_here' }), false);
  assert.equal(imagineArt.hasApiKey({ IMAGINE_API_KEY: 'imagine-test' }), true);
});

test('request adds bearer auth, unwraps data, and hides error bodies', async () => {
  let captured;
  const data = await imagineArt.request('/image/generate', {
    method: 'POST',
    body: JSON.stringify({ model: 'imagineart-2.0', input: { prompt: 'x' } }),
    env: { IMAGINE_API_KEY: 'imagine-test' },
    fetchImpl: async (url, options) => {
      captured = { url, options };
      return { ok: true, status: 202, json: async () => ({ status: 'success', data: { id: 'gen-1', status: 'pending' } }) };
    },
  });
  assert.deepEqual(data, { id: 'gen-1', status: 'pending' });
  assert.equal(captured.url, 'https://api.imagine.art/v1/image/generate');
  assert.equal(captured.options.headers.Authorization, 'Bearer imagine-test');

  await assert.rejects(
    imagineArt.request('/image/generate', {
      method: 'POST',
      env: { IMAGINE_API_KEY: 'imagine-test' },
      fetchImpl: async () => ({ ok: false, status: 401, body: { cancel: async () => {} } }),
    }),
    error => error.message.includes('401') && error.status === 401
  );
  await assert.rejects(
    imagineArt.request('/image/generate', { method: 'POST', env: {}, fetchImpl: async () => ({}) }),
    /IMAGINE_API_KEY/
  );
});

test('uploads a local frame without sending the API key to the signed URL', async () => {
  const calls = [];
  const url = await imagineArt.uploadImage(
    { data: Buffer.from('jpeg-bytes').toString('base64'), mimeType: 'image/jpeg' },
    {
      env: { IMAGINE_API_KEY: 'imagine-test' },
      pollDelayMs: 0,
      fetchImpl: async (target, options) => {
        calls.push({ target, options });
        if (target.endsWith('/assets/files/uploads')) {
          assert.deepEqual(JSON.parse(options.body), { content_type: 'image/jpeg', content_length: 10 });
          return { ok: true, status: 200, json: async () => ({ status: 'success', data: { id: 'asset-1', upload_url: 'https://storage.example/put' } }) };
        }
        if (target === 'https://storage.example/put') {
          assert.equal(options.method, 'PUT');
          assert.equal(options.headers.Authorization, undefined);
          assert.equal(options.body.toString(), 'jpeg-bytes');
          return { ok: true, status: 200 };
        }
        assert.ok(target.endsWith('/assets/files/asset-1/status'));
        return { ok: true, status: 200, json: async () => ({ status: 'success', data: { id: 'asset-1', status: 'finished' } }) };
      },
    }
  );
  assert.equal(url, 'https://asset.imagine.art/processed/asset-1');
  assert.equal(calls.length, 3);
});

test('polling waits through rate limits instead of abandoning a billed generation', async () => {
  let polls = 0;
  const generation = await imagineArt.pollGeneration('gen-429', {
    env: { IMAGINE_API_KEY: 'imagine-test' }, pollDelayMs: 0,
    fetchImpl: async () => {
      polls += 1;
      if (polls === 1) return { ok: false, status: 429, body: { cancel: async () => {} } };
      if (polls === 2) return { ok: false, status: 503, body: { cancel: async () => {} } };
      return { ok: true, status: 200, json: async () => ({ status: 'success', data: { id: 'gen-429', status: 'completed', images: [{ url: 'https://cdn.imagine.art/a.png' }] } }) };
    },
  });
  assert.equal(generation.status, 'completed');
  assert.equal(polls, 3);
});

test('generate submits exact inputs, polls to completion, and rejects long prompts', async () => {
  const calls = [];
  let polls = 0;
  const generation = await imagineArt.generate(
    'image', 'imagineart-2.0', { prompt: 'a letter', aspect_ratio: '16:9' },
    {
      env: { IMAGINE_API_KEY: 'imagine-test' },
      pollDelayMs: 0,
      fetchImpl: async (target, options) => {
        calls.push(target);
        if (options.method === 'POST') {
          assert.deepEqual(JSON.parse(options.body), {
            model: 'imagineart-2.0', input: { prompt: 'a letter', aspect_ratio: '16:9' },
          });
          return { ok: true, status: 202, json: async () => ({ status: 'success', data: { id: 'gen-1', status: 'pending' } }) };
        }
        polls += 1;
        const status = polls < 2 ? 'processing' : 'completed';
        return { ok: true, status: 200, json: async () => ({ status: 'success', data: { id: 'gen-1', status, images: [{ url: 'https://cdn.imagine.art/a.png' }] } }) };
      },
    }
  );
  assert.equal(generation.images[0].url, 'https://cdn.imagine.art/a.png');
  assert.equal(calls[1], 'https://api.imagine.art/v1/generations/gen-1/status');

  await assert.rejects(
    imagineArt.generate('image', 'imagineart-2.0', { prompt: 'x'.repeat(2001) },
      { env: { IMAGINE_API_KEY: 'imagine-test' }, fetchImpl: async () => { throw new Error('must not submit'); } }),
    /2000/
  );
  await assert.rejects(
    imagineArt.pollGeneration('gen-2', {
      env: { IMAGINE_API_KEY: 'imagine-test' }, pollDelayMs: 0,
      fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ status: 'success', data: { id: 'gen-2', status: 'failed' } }) }),
    }),
    error => error.terminal === true
  );
  await assert.rejects(imagineArt.download('https://untrusted.example/clip'), /媒体地址/);
});
