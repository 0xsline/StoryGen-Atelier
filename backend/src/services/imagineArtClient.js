// Shared ImagineArt API client: config, key detection, authenticated JSON
// requests, asset uploads for local frames, and generation polling.
// Docs: https://platform.imagine.art/docs
const { fetch } = require('undici');

const DEFAULT_BASE_URL = 'https://api.imagine.art/v1';
const DEFAULT_IMAGE_MODEL = 'imagineart-2.0';
const DEFAULT_IMAGE_EDIT_MODEL = 'imagineart-2.0-edit';
const DEFAULT_VIDEO_MODEL = 'happy-wan-frames';
const MAX_PROMPT_LENGTH = 2000;

const clean = (value) => (value || '').trim();

const getConfig = (env = process.env) => ({
  apiKey: clean(env.IMAGINE_API_KEY),
  baseUrl: (clean(env.IMAGINE_BASE_URL) || DEFAULT_BASE_URL).replace(/\/+$/, ''),
  imageModel: clean(env.IMAGINE_IMAGE_MODEL) || DEFAULT_IMAGE_MODEL,
  imageEditModel: clean(env.IMAGINE_IMAGE_EDIT_MODEL) || DEFAULT_IMAGE_EDIT_MODEL,
  videoModel: clean(env.IMAGINE_VIDEO_MODEL) || DEFAULT_VIDEO_MODEL,
});

const hasApiKey = (env = process.env) => {
  const { apiKey } = getConfig(env);
  return apiKey !== '' && !apiKey.startsWith('your_');
};

// Perform a JSON request against the ImagineArt API and unwrap `data`.
// Never include provider response bodies in surfaced errors.
const request = async (pathSuffix, options = {}) => {
  const { env = process.env, fetchImpl = fetch, ...rest } = options;
  const { apiKey, baseUrl } = getConfig(env);
  if (!hasApiKey(env)) {
    throw new Error('IMAGINE_API_KEY is required for ImagineArt requests');
  }
  const res = await fetchImpl(`${baseUrl}${pathSuffix}`, {
    signal: AbortSignal.timeout(300000),
    redirect: 'error',
    ...rest,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
      ...(rest.headers || {}),
    },
  });
  if (!res.ok) {
    // Error bodies can echo credentials, prompts, or inline media.
    await res.body?.cancel();
    const error = new Error('ImagineArt request failed (HTTP ' + res.status + ')');
    error.status = res.status;
    throw error;
  }
  const json = await res.json();
  if (!json || json.status === 'error') throw new Error('ImagineArt request failed');
  return json.data ?? json;
};

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

// URL inputs only accept public https URLs, so local storyboard frames go
// through the asset upload flow first: create, PUT the bytes to the signed
// URL (without the API key), then wait until processing finishes.
async function uploadImage(part, options = {}) {
  const { env = process.env, fetchImpl = fetch, pollDelayMs = 2000, maxAttempts = 30 } = options;
  const bytes = Buffer.from(part.data || part.bytesBase64Encoded || '', 'base64');
  const mimeType = part.mimeType || 'image/png';
  if (!bytes.length) throw new Error('ImagineArt 上传的图片为空');
  const upload = await request('/assets/files/uploads', {
    method: 'POST', env, fetchImpl,
    body: JSON.stringify({ content_type: mimeType, content_length: bytes.length }),
  });
  if (!upload?.id || !upload?.upload_url) throw new Error('ImagineArt 未返回上传地址');
  const put = await fetchImpl(upload.upload_url, {
    method: 'PUT',
    headers: { 'Content-Type': mimeType },
    body: bytes,
    redirect: 'error',
    signal: AbortSignal.timeout(180000),
  });
  if (!put.ok) {
    await put.body?.cancel();
    throw new Error('ImagineArt 图片上传失败 (' + put.status + ')');
  }
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      const asset = await request('/assets/files/' + encodeURIComponent(upload.id) + '/status',
        { method: 'GET', env, fetchImpl });
      if (asset.status === 'finished') return 'https://asset.imagine.art/processed/' + upload.id;
      if (asset.status === 'error') throw new Error('ImagineArt 图片处理失败');
    } catch (error) {
      // A still-processing asset can briefly answer 500, and status polls
      // count toward the rate limit; either way keep polling.
      if (error.status !== 429 && error.status !== 500) throw error;
    }
    if (pollDelayMs > 0 && attempt + 1 < maxAttempts) await sleep(pollDelayMs);
  }
  throw new Error('ImagineArt 图片上传超时');
}

// Submit a generation. Only the inputs GET /models declares for the model
// may be sent; any other field is a 400, so callers build exact inputs.
// Callers check this before uploading frames, so an over-long prompt fails
// before any asset upload instead of after it.
function assertPromptLength(prompt) {
  if (typeof prompt === 'string' && prompt.length > MAX_PROMPT_LENGTH) {
    throw new Error('ImagineArt 提示词不能超过 ' + MAX_PROMPT_LENGTH + ' 个字符，请缩短后再试');
  }
}

async function submitGeneration(kind, model, input, options = {}) {
  const { env = process.env, fetchImpl } = options;
  assertPromptLength(input?.prompt);
  const generation = await request('/' + kind + '/generate', {
    method: 'POST', env, fetchImpl,
    body: JSON.stringify({ model, input }),
  });
  if (typeof generation?.id !== 'string' || !generation.id.trim()) {
    throw new Error('ImagineArt did not return a generation id');
  }
  return generation;
}

async function pollGeneration(id, options = {}) {
  const { env = process.env, fetchImpl, pollDelayMs = 3000, maxAttempts = 200 } = options;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    let generation;
    try {
      generation = await request('/generations/' + encodeURIComponent(id) + '/status',
        { method: 'GET', env, fetchImpl });
    } catch (error) {
      // The generation is already submitted and billed; a rate-limited or
      // transiently failing status poll means wait, not abandon it.
      if (error.status !== 429 && !(error.status >= 500)) throw error;
      if (pollDelayMs > 0 && attempt + 1 < maxAttempts) await sleep(pollDelayMs);
      continue;
    }
    const status = String(generation?.status || '').toLowerCase();
    if (status === 'completed') return generation;
    if (status === 'failed') {
      const error = new Error('ImagineArt generation failed');
      error.terminal = true;
      throw error;
    }
    if (!['pending', 'processing'].includes(status)) {
      throw new Error('ImagineArt 查询未返回任务状态');
    }
    if (pollDelayMs > 0 && attempt + 1 < maxAttempts) await sleep(pollDelayMs);
  }
  throw new Error('ImagineArt generation timed out');
}

// Submit and wait, for stages that do not persist a job ID (images).
async function generate(kind, model, input, options = {}) {
  const submitted = await submitGeneration(kind, model, input, options);
  if (String(submitted.status || '').toLowerCase() === 'completed') return submitted;
  return pollGeneration(submitted.id, options);
}

// Output links are signed separately. Never send the API bearer token to a download.
async function download(url, env = process.env, fetchImpl = fetch) {
  const target = new URL(url);
  const trusted = target.origin === new URL(getConfig(env).baseUrl).origin;
  if (!trusted && (target.protocol !== 'https:' ||
      !(target.hostname === 'imagine.art' || target.hostname.endsWith('.imagine.art')))) {
    throw new Error('ImagineArt 返回了不受信任的媒体地址');
  }
  const response = await fetchImpl(target.href, { redirect: 'error', signal: AbortSignal.timeout(180000) });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error('ImagineArt 媒体下载失败 (' + response.status + ')');
  }
  return Buffer.from(await response.arrayBuffer());
}

module.exports = {
  getConfig, hasApiKey, request, uploadImage, assertPromptLength, submitGeneration, pollGeneration, generate, download,
};
