// Grok Imagine video generation (POST /v1/videos/generations + polling
// GET /v1/videos/{request_id}). Clips are generated image-to-video from the
// storyboard frame, optionally pinning the next frame as `last_frame` so each
// transition lands exactly on the following shot.
const grokClient = require('./grokClient');
const { TerminalFailure } = require('./videoErrors');

const MIN_DURATION = 1;
const MAX_DURATION = 15;
const DEFAULT_DURATION = 6;
const DEFAULT_RESOLUTION = '720p';
const DEFAULT_POLL_DELAY_MS = 5000;
const DEFAULT_MAX_ATTEMPTS = 120; // 10 minutes at the default poll interval

const toDataUri = (frame) => (
  frame && frame.bytesBase64Encoded
    ? `data:${frame.mimeType || 'image/png'};base64,${frame.bytesBase64Encoded}`
    : null
);

const normalizeDuration = (value) => {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isInteger(parsed)) return DEFAULT_DURATION;
  return Math.min(MAX_DURATION, Math.max(MIN_DURATION, parsed));
};

function settings(env = process.env) {
  const { videoModel, baseUrl } = grokClient.getConfig(env);
  const resolution = env.XAI_VIDEO_RESOLUTION?.trim().toLowerCase() || DEFAULT_RESOLUTION;
  const ratio = env.XAI_VIDEO_ASPECT_RATIO?.trim() || '16:9';
  return {
    model: videoModel, resolution, ratio, region: baseUrl,
    generateAudio: env.XAI_VIDEO_GENERATE_AUDIO?.trim().toLowerCase() !== 'false',
    ready: grokClient.hasApiKey(env),
    supported: ['480p', '720p', '1080p'].includes(resolution) &&
      ['16:9', '9:16', '1:1', '4:3', '3:4', '3:2', '2:3', '21:9', '5:2'].includes(ratio) &&
      !(videoModel === 'grok-imagine-video' && resolution === '1080p'),
  };
}

const buildRequestBody = ({ prompt, firstFrame, lastFrame, durationSeconds }, env = process.env, plan = settings(env)) => {
  const text = (prompt || '').trim();
  if (!text) throw new Error('A prompt is required for Grok video generation');
  const { model, resolution, ratio, generateAudio } = plan;
  const first = toDataUri(firstFrame);
  const last = toDataUri(lastFrame);
  return {
    model, prompt: text,
    ...(first ? { image: { url: first } } : {}),
    ...(last ? { last_frame: { url: last } } : {}),
    duration: normalizeDuration(durationSeconds),
    aspect_ratio: ratio, resolution, generate_audio: generateAudio,
  };
};

// Return immediately so the shared clip store can persist this ID before polling.
async function submit(params, { env = process.env, fetchImpl, plan } = {}) {
  const started = await grokClient.request('/videos/generations', {
    method: 'POST', env, fetchImpl, body: JSON.stringify(buildRequestBody(params, env, plan)),
  });
  const id = started.request_id || started.id;
  if (typeof id !== 'string' || !id.trim()) throw new Error('Grok did not return a video request_id');
  return id;
}

async function pollUntilDone(requestId, options = {}) {
  const { env, fetchImpl, pollDelayMs = DEFAULT_POLL_DELAY_MS, maxAttempts = DEFAULT_MAX_ATTEMPTS } = options;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const json = await grokClient.request('/videos/' + encodeURIComponent(requestId), {
      method: 'GET', env, fetchImpl, videoPoll: true,
    });
    const status = String(json.status || '').toLowerCase();
    if (['failed', 'expired', 'cancelled', 'canceled'].includes(status)) {
      throw new TerminalFailure('Grok video generation ' + status);
    }
    if (json.error || !status) throw new Error('Grok 视频查询未返回任务状态');
    if (['done', 'completed', 'succeeded'].includes(status)) {
      if (json.video?.respect_moderation === false) throw new TerminalFailure('Grok 视频未通过内容审核');
      if (!json.video?.url) throw new Error('Grok 未返回视频地址');
      return json.video.url;
    }
    if (pollDelayMs > 0 && attempt + 1 < maxAttempts) await new Promise(resolve => setTimeout(resolve, pollDelayMs));
  }
  throw new Error('Grok video generation timed out');
}

module.exports = { settings, buildRequestBody, submit, pollUntilDone };
