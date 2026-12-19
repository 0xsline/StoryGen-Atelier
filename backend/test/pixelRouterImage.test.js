const { pixelRouterImage } = require('../src/services/pixelRouterImage');
const assert = require('node:assert/strict');
const { test } = require('node:test');
process.env.PIXELROUTER_API_KEY = 'pr_live_fixture';
test('polls without resubmitting and downloads without credentials', async (t) => {
  const job = { id: 'live_' + '1'.repeat(36), sandbox: false, status: 'pending', retry_after_seconds: 1 };
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    calls++;
    if (calls === 1) {
      assert.equal(opts.method, 'POST');
      assert.ok(new Headers(opts.headers).has('Idempotency-Key'));
      return Response.json(job);
    }
    if (calls === 2) {
      assert.ok(url.endsWith(job.id));
      return Response.json({
        ...job,
        status: 'completed',
        cost_usd: 0.05,
        model: 'test/img',
        type: 'image',
        output: 'https://example.org/img',
      });
    }
    assert.equal(opts.headers, undefined);
    return new Response(Buffer.from('89504e470d0a1a0a', 'hex'));
  });
  const bytes = await pixelRouterImage('auto', 'lake', []);
  assert.equal(bytes.length, 8);
  assert.equal(calls, 3);
});
test('rejects references without consent', async () => {
  delete process.env.PIXELROUTER_UPLOAD_REFERENCES;
  await assert.rejects(pixelRouterImage('auto', 'lake', [{}]), /UPLOAD_REFERENCES/);
});
