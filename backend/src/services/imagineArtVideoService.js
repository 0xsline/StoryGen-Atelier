// ImagineArt video generation (POST /v1/video/generate + polling
// GET /v1/generations/{id}/status). Clips are generated image-to-video from
// the storyboard frame with happy-wan-frames, optionally pinning the next
// frame as `end_image_url` so each transition lands on the following shot.
// Local frames are uploaded as assets first, since URL inputs must be public.
const imagineArt = require('./imagineArtClient');
const { TerminalFailure } = require('./videoErrors');

const VIDEO_MODEL = 'happy-wan-frames';
const RESOLUTIONS = ['480P', '720P', '1080P'];
const DEFAULT_RESOLUTION = '720P';
const DEFAULT_POLL_DELAY_MS = 5000;
const DEFAULT_MAX_ATTEMPTS = 120; // 10 minutes at the default poll interval

function settings(env = process.env) {
  const { videoModel, baseUrl } = imagineArt.getConfig(env);
  const raw = env.IMAGINE_VIDEO_RESOLUTION?.trim() || DEFAULT_RESOLUTION;
  const resolution = raw.toUpperCase();
  return {
    model: videoModel, resolution, ratio: '16:9', region: baseUrl,
    ready: imagineArt.hasApiKey(env),
    supported: videoModel === VIDEO_MODEL && RESOLUTIONS.includes(resolution),
  };
}

// Exact declared inputs for happy-wan-frames; unknown fields are a 400.
const buildInput = ({ prompt, imageUrl, endImageUrl, durationSeconds }, plan) => {
  const text = (prompt || '').trim();
  if (!text) throw new Error('A prompt is required for ImagineArt video generation');
  const duration = Number.parseInt(durationSeconds, 10);
  return {
    image_url: imageUrl,
    prompt: text,
    resolution: plan.resolution,
    aspect_ratio: '16:9',
    duration: Number.isInteger(duration) ? Math.min(30, Math.max(4, duration)) : 6,
    ...(endImageUrl ? { end_image_url: endImageUrl } : {}),
  };
};

// Return immediately so the shared clip store can persist this ID before polling.
async function submit(params, { env = process.env, fetchImpl, plan } = {}) {
  const resolved = plan || settings(env);
  if (!params.firstFrame) throw new Error('ImagineArt 视频需要首帧图片');
  // Validate the prompt before uploading frames it may never use.
  imagineArt.assertPromptLength((params.prompt || '').trim());
  buildInput({ ...params, imageUrl: '' }, resolved);
  const imageUrl = await imagineArt.uploadImage(params.firstFrame, { env, fetchImpl });
  const endImageUrl = params.lastFrame
    ? await imagineArt.uploadImage(params.lastFrame, { env, fetchImpl }) : null;
  const input = buildInput({ ...params, imageUrl, endImageUrl }, resolved);
  const generation = await imagineArt.submitGeneration('video', resolved.model, input, { env, fetchImpl });
  return generation.id;
}

async function pollUntilDone(requestId, options = {}) {
  const { env, fetchImpl, pollDelayMs = DEFAULT_POLL_DELAY_MS, maxAttempts = DEFAULT_MAX_ATTEMPTS } = options;
  let generation;
  try {
    generation = await imagineArt.pollGeneration(requestId, { env, fetchImpl, pollDelayMs, maxAttempts });
  } catch (error) {
    if (error.terminal) throw new TerminalFailure(error.message);
    throw error;
  }
  const url = generation.videos?.[0]?.url;
  if (!url) throw new TerminalFailure('ImagineArt 未返回视频地址');
  return url;
}

module.exports = { settings, buildInput, submit, pollUntilDone };
