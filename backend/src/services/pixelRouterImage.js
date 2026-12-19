const api = 'https://pixelrouter.ai/v1';
async function downloadImage(url) {
  const result = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(60000) });
  if (!result.ok || !result.body) throw Error('Download failed');
  const reader = result.body.getReader();
  let size = 0;
  const chunks = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if ((size += value.length) > 16 * 1024 * 1024) {
      await reader.cancel();
      throw Error('Image exceeds 16 MiB');
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

async function pixelRouterImage(model, prompt, parts) {
  const apiKey = process.env.PIXELROUTER_API_KEY?.trim() || '';
  const aspectRatio = '16:9';

  if (!apiKey.startsWith('pr_live_')) throw Error('请设置正式 PIXELROUTER_API_KEY');
  const headers = { Authorization: 'Bearer ' + apiKey };
  const request = crypto.randomUUID();
  const limit = 0.1;
  const body = { type: 'image', model, prompt, aspect_ratio: aspectRatio, max_cost: limit };
  if (parts.length) {
    if (process.env.PIXELROUTER_UPLOAD_REFERENCES !== 'true')
      throw Error('使用参考图需开启 PIXELROUTER_UPLOAD_REFERENCES');
    body.reference_images = [];
    for (const part of parts) {
      const data = Buffer.from(part.data, 'base64');
      if (data.length > 8388608) throw Error('参考图超过 8 MiB');
      const upload = await fetch(api + '/uploads', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': part.mimeType },
        body: data,
        redirect: 'error',
        signal: AbortSignal.timeout(60000),
      });
      if (!upload.ok) throw Error('上传参考图失败');
      const { url } = await upload.json();
      if (!url?.startsWith('https://pixelrouter.ai/v1/uploads/')) throw Error('参考图地址无效');
      body.reference_images.push(url);
    }
  }
  const deadline = Date.now() + 900000;
  let id;
  try {
    let response = await fetch(api + '/generations', {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json', 'Idempotency-Key': request },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(60000),
    });
    for (;;) {
      if (!response.ok) throw Error();
      const job = await response.json();
      if (!id && /^live_[a-f0-9-]{36}$/.test(job.id)) id = job.id;
      if (!id || job.id !== id || job.sandbox !== false) throw Error();
      if (job.status === 'completed') {
        if (
          job.type !== 'image' ||
          !job.model ||
          (model !== 'auto' && job.model !== model) ||
          typeof job.cost_usd !== 'number' ||
          job.cost_usd < 0 ||
          job.cost_usd > limit ||
          !job.output?.startsWith('https://')
        )
          throw Error();
        return await downloadImage(job.output);
      }
      if (!['pending', 'unknown'].includes(job.status)) throw Error();
      const ms =
        Math.max(1, Number(response.headers.get('Retry-After') || job.retry_after_seconds || 5)) * 1000;
      if (!Number.isFinite(ms) || Date.now() + ms >= deadline) throw Error();
      await new Promise((resolve) => setTimeout(resolve, ms));
      const left = deadline - Date.now();
      if (left <= 0) throw Error();
      response = await fetch(api + '/generations/' + id, {
        headers,
        redirect: 'error',
        signal: AbortSignal.timeout(Math.min(left, 60000)),
      });
    }
  } catch {
    throw Error('Check Pixel Router job ' + (id ?? request) + ' before retrying');
  }
}

module.exports = { pixelRouterImage };
