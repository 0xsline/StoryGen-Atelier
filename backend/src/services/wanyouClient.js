// Shared WanYou (lxmone.xyz) API client: opt-in config, key detection,
// authenticated JSON requests, live model catalog discovery, and SSRF-safe media download.
const net = require('node:net');
const undici = require('undici');

const DEFAULT_BASE_URL = 'https://lxmone.xyz/v1';
const DEFAULT_IMAGE_MODEL = 'gpt-image-2.6-flare';
const DEFAULT_VIDEO_MODEL = 'seedance-2.5-flash';
const CATALOG_PATH = '/api/v1/docs/model-catalog';

const FALLBACK_IMAGE_MODELS = Object.freeze([
  'gpt-image-2.6-flare',
  'gpt-image-2.6-sunburst',
  'seedream-5.5',
  'nano-banana-3',
]);

const FALLBACK_VIDEO_MODELS = Object.freeze([
  'seedance-2.5-flash',
  'seedance-2.0',
  'kling-4.0-flash',
  'kling-4.5-preview',
  'wan3.0-video',
  'minimax-h3-8s',
  'grok-imagine-video-1.5',
  'pixverse-v7',
]);

const clean = (value) => (value || '').trim();

const getConfig = (env = process.env) => ({
  apiKey: clean(env.WANYOU_API_KEY),
  baseUrl: (clean(env.WANYOU_BASE_URL) || DEFAULT_BASE_URL).replace(/\/+$/, ''),
  imageModel: clean(env.WANYOU_IMAGE_MODEL) || DEFAULT_IMAGE_MODEL,
  videoModel: clean(env.WANYOU_VIDEO_MODEL) || DEFAULT_VIDEO_MODEL,
});

const hasApiKey = (env = process.env) => {
  const { apiKey } = getConfig(env);
  return apiKey !== '' && !apiKey.startsWith('your_');
};

const isPrivateIp = (host) => {
  const bare = host.replace(/^\[|\]$/g, '');
  const version = net.isIP(bare);
  if (version === 4) {
    const [a, b] = bare.split('.').map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    );
  }
  if (version === 6) {
    const lower = bare.toLowerCase();
    return (
      lower === '::1' ||
      lower === '::' ||
      lower.startsWith('fc') ||
      lower.startsWith('fd') ||
      lower.startsWith('fe8') ||
      lower.startsWith('fe9') ||
      lower.startsWith('fea') ||
      lower.startsWith('feb') ||
      lower.startsWith('::ffff:127.') ||
      lower.startsWith('::ffff:10.') ||
      lower.startsWith('::ffff:192.168.') ||
      lower.startsWith('::ffff:169.254.')
    );
  }
  return false;
};

const isSafeDownloadUrl = (target, baseOrigin) => {
  if (target.origin === baseOrigin) return true;
  if (target.protocol !== 'https:') return false;
  const host = target.hostname.toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    return false;
  }
  return !isPrivateIp(host);
};

// Perform a JSON request against the WanYou API. `pathSuffix` is appended to
// the configured base URL. Never include provider response bodies in surfaced errors.
const request = async (pathSuffix, options = {}) => {
  const { env = process.env, fetchImpl = undici.fetch, videoPoll = false, ...rest } = options;
  const { apiKey, baseUrl } = getConfig(env);
  if (!hasApiKey(env)) {
    throw new Error('WANYOU_API_KEY is required for WanYou requests');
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
    await res.body?.cancel();
    throw new Error('WanYou request failed (HTTP ' + res.status + ')');
  }

  const json = await res.json();
  if (!json || (json.error && !videoPoll)) throw new Error('WanYou request failed');
  return json;
};

// Fetch the public live model catalog from /api/v1/docs/model-catalog (no API key required).
const fetchModelCatalog = async ({ env = process.env, fetchImpl = undici.fetch, purpose } = {}) => {
  const { baseUrl } = getConfig(env);
  const origin = new URL(baseUrl).origin;
  const res = await fetchImpl(`${origin}${CATALOG_PATH}`, {
    method: 'GET',
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) {
    await res.body?.cancel();
    throw new Error('WanYou model catalog request failed (HTTP ' + res.status + ')');
  }
  const json = await res.json();
  const list = Array.isArray(json?.data?.models) ? json.data.models : [];
  return list
    .filter((entry) => entry && entry.available === true && (!purpose || entry.purpose === purpose))
    .map((entry) => ({
      name: entry.name,
      purpose: entry.purpose,
      protocol_id: entry.protocol_id,
      capabilities: entry.capabilities || {},
    }));
};

// Download generated media safely. Only send the API bearer token to the
// configured WanYou origin when explicitly requested (e.g. /v1/videos/{id}/content);
// external pre-signed media URLs are fetched without credentials.
async function download(url, options = {}) {
  const { env = process.env, fetchImpl = undici.fetch, authenticated = false } = options;
  const { apiKey, baseUrl } = getConfig(env);
  const baseOrigin = new URL(baseUrl).origin;
  let target;
  try {
    target = new URL(url);
  } catch {
    throw new Error('WanYou 返回了无效的媒体地址');
  }
  if (!isSafeDownloadUrl(target, baseOrigin)) {
    throw new Error('WanYou 返回了不受信任的媒体地址');
  }

  const sendAuth = authenticated && target.origin === baseOrigin;
  if (sendAuth && !hasApiKey(env)) {
    throw new Error('WANYOU_API_KEY is required for authenticated WanYou media downloads');
  }
  const headers = sendAuth ? { Authorization: `Bearer ${apiKey}` } : undefined;
  let response = await fetchImpl(target.href, {
    redirect: sendAuth ? 'manual' : 'error',
    signal: AbortSignal.timeout(180000),
    ...(headers ? { headers } : {}),
  });

  if (sendAuth && [301, 302, 303, 307, 308].includes(response.status)) {
    const location = response.headers?.get?.('location');
    await response.body?.cancel();
    if (!location) throw new Error('WanYou 媒体重定向缺少目标地址');
    const redirected = new URL(location, target);
    if (!isSafeDownloadUrl(redirected, baseOrigin)) {
      throw new Error('WanYou 返回了不受信任的媒体地址');
    }
    response = await fetchImpl(redirected.href, {
      redirect: 'error',
      signal: AbortSignal.timeout(180000),
    });
  }

  if (!response.ok) {
    await response.body?.cancel();
    throw new Error('WanYou 媒体下载失败 (' + response.status + ')');
  }
  return Buffer.from(await response.arrayBuffer());
}

module.exports = {
  DEFAULT_BASE_URL,
  DEFAULT_IMAGE_MODEL,
  DEFAULT_VIDEO_MODEL,
  CATALOG_PATH,
  FALLBACK_IMAGE_MODELS,
  FALLBACK_VIDEO_MODELS,
  getConfig,
  hasApiKey,
  isSafeDownloadUrl,
  request,
  fetchModelCatalog,
  download,
};
