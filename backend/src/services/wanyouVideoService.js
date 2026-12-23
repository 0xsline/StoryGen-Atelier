// WanYou (lxmone.xyz) async video generation:
// - Protocol A (`async-video-videos`, default): POST /v1/videos
// - Protocol B (`async-video-generations`, -hc & minimax-h3-b/c): POST /v1/videos/generations
// - Poll & download (both protocols): GET /v1/videos/{id} and GET /v1/videos/{id}/content
const wanyouClient = require('./wanyouClient');
const { TerminalFailure } = require('./videoErrors');

const MIN_DURATION = 4;
const MAX_DURATION = 30;
const DEFAULT_DURATION = 6;
const DEFAULT_RESOLUTION = '720p';
const DEFAULT_POLL_DELAY_MS = 10000;
const DEFAULT_MAX_ATTEMPTS = 90; // 15 minutes at 10s poll interval

const SUPPORTED_RESOLUTIONS = new Set(['480p', '720p', '1080p', '2k', '4k']);
const SUPPORTED_RATIOS = new Set(['16:9', '9:16', '1:1', '4:3', '3:4', '3:2', '2:3', '21:9', 'auto']);

const toDataUri = (frame) => (
  frame && frame.bytesBase64Encoded
    ? `data:${frame.mimeType || 'image/png'};base64,${frame.bytesBase64Encoded}`
    : null
);

const endpointForModel = (model) => {
  const id = String(model || '').trim();
  if (/-hc$/i.test(id) || /^minimax-h3-[bc]$/i.test(id)) {
    return '/videos/generations';
  }
  return '/videos';
};

const normalizeDuration = (value) => {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isInteger(parsed)) return DEFAULT_DURATION;
  return Math.min(MAX_DURATION, Math.max(MIN_DURATION, parsed));
};

function settings(env = process.env) {
  const { videoModel, baseUrl } = wanyouClient.getConfig(env);
  const resolution = env.WANYOU_VIDEO_RESOLUTION?.trim().toLowerCase() || DEFAULT_RESOLUTION;
  const ratio = env.WANYOU_VIDEO_ASPECT_RATIO?.trim() || '16:9';
  return {
    model: videoModel,
    resolution,
    ratio,
    region: baseUrl,
    generateAudio: env.WANYOU_VIDEO_GENERATE_AUDIO?.trim().toLowerCase() === 'true',
    ready: wanyouClient.hasApiKey(env),
    supported: SUPPORTED_RESOLUTIONS.has(resolution) && SUPPORTED_RATIOS.has(ratio.toLowerCase()),
  };
}

const buildRequestBody = ({ prompt, firstFrame, lastFrame, durationSeconds }, env = process.env, plan = settings(env)) => {
  const text = (prompt || '').trim();
  if (!text) throw new Error('A prompt is required for WanYou video generation');
  const { model, resolution, ratio, generateAudio } = plan;
  const refs = [toDataUri(firstFrame), toDataUri(lastFrame)].filter(Boolean);
  const duration = normalizeDuration(durationSeconds);
  const isProtocolB = endpointForModel(model) === '/videos/generations';
  return {
    model,
    prompt: text,
    ...(refs.length ? { reference_images: refs } : {}),
    ...(isProtocolB ? { duration_seconds: duration } : { duration }),
    aspect_ratio: ratio,
    resolution,
    ...(generateAudio ? { generate_audio: true } : {}),
  };
};

// Submit once and return immediately so the shared clip store persists the task ID before polling.
// Never retry POST submission automatically to prevent duplicate billable jobs.
async function submit(params, { env = process.env, fetchImpl, plan } = {}) {
  const activePlan = plan || settings(env);
  const endpoint = endpointForModel(activePlan.model);
  const started = await wanyouClient.request(endpoint, {
    method: 'POST',
    env,
    fetchImpl,
    body: JSON.stringify(buildRequestBody(params, env, activePlan)),
  });
  const id = started.id || started.task_id || started.request_id;
  if (typeof id !== 'string' || !id.trim()) {
    throw new Error('WanYou did not return a video task id');
  }
  return id;
}

const extractDirectUrl = (json) => (
  json?.video_url ||
  json?.url ||
  json?.video?.url ||
  json?.metadata?.direct_url ||
  json?.data?.video_url ||
  json?.data?.url ||
  null
);

async function pollUntilDone(taskId, options = {}) {
  const {
    env = process.env,
    fetchImpl,
    pollDelayMs = DEFAULT_POLL_DELAY_MS,
    maxAttempts = DEFAULT_MAX_ATTEMPTS,
  } = options;
  const { baseUrl } = wanyouClient.getConfig(env);

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const json = await wanyouClient.request('/videos/' + encodeURIComponent(taskId), {
      method: 'GET',
      env,
      fetchImpl,
      videoPoll: true,
    });
    const status = String(json.status || json.data?.status || '').toLowerCase();
    if (['failed', 'expired', 'cancelled', 'canceled'].includes(status)) {
      throw new TerminalFailure('WanYou video generation ' + status);
    }
    if (status === 'unverified') {
      // Outcome pending verification: retain the stored task ID and never resubmit automatically.
      throw new Error('WanYou video task is unverified; retain task ID and check provider dashboard');
    }
    if (json.error || !status) {
      throw new Error('WanYou 视频查询未返回任务状态');
    }
    if (['done', 'completed', 'succeeded'].includes(status)) {
      const directUrl = extractDirectUrl(json);
      if (typeof directUrl === 'string' && directUrl.trim()) {
        return { url: directUrl.trim(), authenticated: false };
      }
      return {
        url: `${baseUrl}/videos/${encodeURIComponent(taskId)}/content`,
        authenticated: true,
      };
    }
    if (pollDelayMs > 0 && attempt + 1 < maxAttempts) {
      await new Promise((resolve) => setTimeout(resolve, pollDelayMs));
    }
  }
  throw new Error('WanYou video generation timed out');
}

async function downloadClip(taskId, options = {}) {
  const result = await pollUntilDone(taskId, options);
  return wanyouClient.download(result.url, {
    env: options.env,
    fetchImpl: options.fetchImpl,
    authenticated: result.authenticated,
  });
}

module.exports = {
  endpointForModel,
  settings,
  buildRequestBody,
  submit,
  pollUntilDone,
  downloadClip,
};
