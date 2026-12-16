// Shared xAI (Grok) API client: config, key detection, and an authenticated
// JSON request helper. Every Grok service (text, image, video) goes through
// here so credentials and base URL live in one place.
const { fetch } = require('undici');

const DEFAULT_BASE_URL = 'https://api.x.ai/v1';
const DEFAULT_TEXT_MODEL = 'grok-4.7';
const DEFAULT_IMAGE_MODEL = 'grok-imagine-image-2.0';
const DEFAULT_VIDEO_MODEL = 'grok-imagine-video-1.5';

const clean = (value) => (value || '').trim();

const getConfig = (env = process.env) => ({
  apiKey: clean(env.XAI_API_KEY),
  baseUrl: (clean(env.XAI_BASE_URL) || DEFAULT_BASE_URL).replace(/\/+$/, ''),
  textModel: clean(env.XAI_TEXT_MODEL) || DEFAULT_TEXT_MODEL,
  imageModel: clean(env.XAI_IMAGE_MODEL) || DEFAULT_IMAGE_MODEL,
  videoModel: clean(env.XAI_VIDEO_MODEL) || DEFAULT_VIDEO_MODEL,
});

const hasApiKey = (env = process.env) => {
  const { apiKey } = getConfig(env);
  return apiKey !== '' && !apiKey.startsWith('your_');
};

// Perform a JSON request against the xAI API. `pathSuffix` is appended to the
// configured base URL. Never include provider response bodies in surfaced errors.
const request = async (pathSuffix, options = {}) => {
  const { env = process.env, fetchImpl = fetch, videoPoll = false, ...rest } = options;
  const { apiKey, baseUrl } = getConfig(env);
  if (!hasApiKey(env)) {
    throw new Error('XAI_API_KEY is required for Grok requests');
  }

  const res = await fetchImpl(`${baseUrl}${pathSuffix}`, {
    signal: AbortSignal.timeout(300000),
    redirect: 'error',
    ...rest,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
  });

  if (!res.ok) {
    // Error bodies can echo credentials, prompts, or inline media.
    await res.body?.cancel();
    throw new Error('Grok request failed (HTTP ' + res.status + ')');
  }

  const json = await res.json();
  // The video poller distinguishes terminal job failures from transient HTTP errors.
  if (!json || (json.error && !videoPoll)) throw new Error('Grok request failed');
  return json;
};

// Media links are signed separately. Never send the API bearer token to a download.
async function download(url, env = process.env) {
  const target = new URL(url);
  const trusted = target.origin === new URL(getConfig(env).baseUrl).origin;
  if (!trusted && (target.protocol !== 'https:' || !/\.(x\.ai|grok\.com)$/.test(target.hostname))) {
    throw new Error('Grok 返回了不受信任的媒体地址');
  }
  const response = await fetch(target.href, { redirect: 'error', signal: AbortSignal.timeout(180000) });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error('Grok 媒体下载失败 (' + response.status + ')');
  }
  return Buffer.from(await response.arrayBuffer());
}

module.exports = { getConfig, hasApiKey, request, download };
