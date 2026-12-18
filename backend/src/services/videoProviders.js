const { fetch } = require('undici');
const { GoogleAuth } = require('google-auth-library');
const { log } = require('../utils/logger');
const { readImage } = require('./assets');
const { models, hasKey } = require('./models');

const { TerminalFailure } = require('./videoErrors');
const grok = require('./grokClient');
const grokVideo = require('./grokVideoService');
const imagineArt = require('./imagineArtClient');
const imagineArtVideo = require('./imagineArtVideoService');

const startVideoJobVertex = async ({ prompt, model, firstFrame, lastFrame, durationSeconds }) => {
  const projectId = process.env.VERTEX_PROJECT_ID;
  const location = process.env.VERTEX_LOCATION || 'us-central1';
  if (!projectId) throw new Error('VERTEX_PROJECT_ID is required for Vertex fallback');

  const modelId = model.startsWith('publishers/') ? model : `publishers/google/models/${model}`;
  const url = `https://${location}-aiplatform.googleapis.com/v1/projects/${projectId}/locations/${location}/${modelId}:predictLongRunning`;

  const auth = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/cloud-platform'] });
  const client = await auth.getClient();
  const token = await client.getAccessToken();

  const instance = {
    prompt: prompt,
  };

  // Construct image payload for Vertex REST API
  if (firstFrame) {
      instance.image = firstFrame;
  }
  if (lastFrame) {
      instance.lastFrame = lastFrame;
  }

  const body = {
    instances: [instance],
    parameters: {
        aspectRatio: "16:9",
        durationSeconds: durationSeconds,
        resolution: "1080p",
        personGeneration: "allow_all",
        enhancePrompt: true,
        generateAudio: true
    }
  };

  log('vertex_start_request', { url, modelId });

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token?.token || token}`,
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    throw new Error(`Failed to start vertex video job: ${res.status}`);
  }

  const json = await res.json();
  return json.name;
};

const pollOperationVertex = async (name, modelId, maxAttempts = 120, delayMs = 15000) => {
  const projectId = process.env.VERTEX_PROJECT_ID;
  const location = process.env.VERTEX_LOCATION || 'us-central1';
  const auth = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/cloud-platform'] });
  const client = await auth.getClient();
  const token = await client.getAccessToken();
  log('vertex_poll_auth_success', { location, projectId });


  const pollUrl = `https://${location}-aiplatform.googleapis.com/v1/projects/${projectId}/locations/${location}/publishers/google/models/${modelId}:fetchPredictOperation`;

  for (let i = 0; i < maxAttempts; i++) {
    const res = await fetch(pollUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token?.token || token}`
      },
      body: JSON.stringify({ operationName: name })
    });

    if (!res.ok) {
      if (res.status < 500 && res.status !== 429) throw new Error('Vertex 查询失败 (' + res.status + ')');
      await new Promise((r) => setTimeout(r, delayMs));
      continue;
    }

    const json = await res.json();
    if (json.error) throw new TerminalFailure(`Vertex operation error: ${json.error.message}`);

    if (json.done) {
        if (json.response && json.response.error) {
             throw new TerminalFailure(`Video generation failed: ${json.response.error.message}`);
        }
        return json;
    }

    await new Promise((r) => setTimeout(r, delayMs));
  }
  throw new Error('Vertex video generation timed out');
};

const MINIMAX_VIDEO_REGION_HOSTS = {
  global_en: 'https://api.minimax.io/v2',
  cn_zh: 'https://api.minimaxi.com/v2',
};

const MINIMAX_VIDEO_ROLES = new Set([
  'first_frame',
  'last_frame',
  'reference_image',
  'reference_video',
  'reference_audio',
]);

const getMiniMaxVideoBaseUrl = () => {
  const explicit = process.env.MINIMAX_VIDEO_API_HOST;
  if (explicit && explicit.trim() !== '') return explicit.trim().replace(/\/+$/, '');
  const region = (process.env.MINIMAX_API_REGION || 'global_en').trim();
  return MINIMAX_VIDEO_REGION_HOSTS[region] || MINIMAX_VIDEO_REGION_HOSTS.global_en;
};

const getMiniMaxVideoApiKey = () => {
  const apiKey = process.env.MINIMAX_API_KEY;
  if (!apiKey || apiKey.trim() === '') {
    throw new Error('MINIMAX_API_KEY is required for MiniMax video generation');
  }
  return apiKey.trim();
};

// Note: a plain substring test matches every MiniMax model name ("MiniMax").
const isMiniMaxH3Max = (model) => /-max$/i.test(String(model || '').trim());

const normalizeMiniMaxVideoDuration = (durationSeconds, model) => {
  const configured = Number.parseInt(process.env.MINIMAX_VIDEO_DURATION || '', 10);
  const requested = Number.parseInt(durationSeconds, 10);
  const duration = Number.isInteger(configured) ? configured : requested;
  if (!Number.isInteger(duration)) return 6;
  // H3 accepts 4-15s; H3-Max starts at 5s.
  return Math.min(15, Math.max(isMiniMaxH3Max(model) ? 5 : 4, duration));
};

const buildMiniMaxImageContent = (imageBytes, role) => {
  if (!imageBytes) return null;
  return {
    type: 'image_url',
    image_url: {
      url: `data:${imageBytes.mimeType};base64,${imageBytes.bytesBase64Encoded}`,
    },
    role,
  };
};

const buildMiniMaxVideoContent = ({ prompt, firstFrame, lastFrame, referenceMedia = [] }) => {
  const text = (prompt || '').trim();
  if (!text) throw new Error('A prompt is required for MiniMax video generation');

  const content = [{ type: 'text', text: text.slice(0, 7000) }];
  const references = Array.isArray(referenceMedia)
    ? referenceMedia.filter((item) => item && MINIMAX_VIDEO_ROLES.has(item.role))
    : [];
  const hasReferences = references.some((item) => item.role.startsWith('reference_'));

  if (hasReferences && (firstFrame || lastFrame)) {
    throw new Error('MiniMax reference media cannot be mixed with first or last frame inputs');
  }

  if (hasReferences) {
    for (const item of references) {
      if (item.role === 'reference_image') {
        content.push({ type: 'image_url', image_url: { url: item.url }, role: item.role });
      } else if (item.role === 'reference_video') {
        content.push({ type: 'video_url', video_url: { url: item.url }, role: item.role });
      } else if (item.role === 'reference_audio') {
        content.push({ type: 'audio_url', audio_url: { url: item.url }, role: item.role });
      }
    }
    return content;
  }

  const firstContent = buildMiniMaxImageContent(firstFrame, 'first_frame');
  const lastContent = buildMiniMaxImageContent(lastFrame, 'last_frame');
  if (firstContent) content.push(firstContent);
  if (lastContent) content.push(lastContent);

  return content;
};

const requestMiniMaxVideo = async (pathSuffix, options = {}) => {
  const baseUrl = getMiniMaxVideoBaseUrl();
  const res = await fetch(`${baseUrl}${pathSuffix}`, {
    ...options,
    headers: {
      ...(options.headers || {}),
      Authorization: `Bearer ${getMiniMaxVideoApiKey()}`,
    },
  });

  if (!res.ok) {
    throw new Error(`MiniMax video request failed: ${res.status}`);
  }

  return await res.json();
};

const createMiniMaxVideoTask = async ({ prompt, model, firstFrame, lastFrame, durationSeconds, referenceMedia, resolution }) => {
  const body = {
    model,
    content: buildMiniMaxVideoContent({ prompt, firstFrame, lastFrame, referenceMedia }),
    // H3 supports 768P/2K; H3-Max is limited to 480P/768P.
    resolution,
    duration: durationSeconds,
    ratio: process.env.MINIMAX_VIDEO_RATIO || 'adaptive',
  };

  if (process.env.MINIMAX_VIDEO_CALLBACK_URL) {
    body.callback_url = process.env.MINIMAX_VIDEO_CALLBACK_URL;
  }

  log('minimax_video_create_request', { model: body.model, duration: body.duration, resolution: body.resolution });
  const json = await requestMiniMaxVideo('/video_generation', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  if (!json.task_id) throw new Error('MiniMax did not return a task_id');
  return json.task_id;
};

const queryMiniMaxVideoTask = async (taskId) => {
  if (!taskId) throw new Error('task_id is required for MiniMax video query');
  return await requestMiniMaxVideo(`/query/video_generation/${encodeURIComponent(taskId)}`, { method: 'GET' });
};

const listMiniMaxVideoTasks = async (params = {}) => {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    if (Array.isArray(value)) {
      for (const item of value) query.append(key, item);
    } else {
      query.set(key, value);
    }
  }
  const suffix = query.toString() ? `/query/video_generation?${query.toString()}` : '/query/video_generation';
  return await requestMiniMaxVideo(suffix, { method: 'GET' });
};

const deleteMiniMaxVideoTask = async (taskId) => {
  if (!taskId) throw new Error('task_id is required for MiniMax video delete');
  return await requestMiniMaxVideo(`/video_generation/${encodeURIComponent(taskId)}`, { method: 'DELETE' });
};

const pollMiniMaxVideoTask = async (taskId, maxAttempts = 60, delayMs = 10000) => {
  for (let i = 0; i < maxAttempts; i++) {
    const json = await queryMiniMaxVideoTask(taskId);
    if (json.base_resp?.status_code || !json.task) throw new Error('MiniMax 查询未返回任务，请检查授权和任务有效期');
    const task = json.task;
    const status = String(task.status || '').toLowerCase();
    if (['succeeded', 'success', 'completed'].includes(status)) {
      const url = task?.content?.url || task?.content?.[0]?.url || task?.content?.[0]?.video_url?.url;
      if (!url) throw new TerminalFailure('MiniMax 未返回视频');
      return url;
    }
    if (['failed', 'fail', 'cancelled', 'canceled', 'expired', 'terminated'].includes(status)) {
      const message = task?.error?.message || task.status;
      throw new TerminalFailure(`MiniMax video generation failed: ${message}`);
    }
    await new Promise((r) => setTimeout(r, delayMs));
  }
  throw new Error('MiniMax video generation timed out');
};


function settings() {
  const { videoProvider: provider, video: model } = models();
  if (provider === 'imagineart') return { provider, ...imagineArtVideo.settings() };
  if (provider === 'grok') return { provider, ...grokVideo.settings() };
  if (provider === 'minimax') {
    const limited = isMiniMaxH3Max(model) || /-(lite|highspeed)$/i.test(model);
    const resolution = process.env.MINIMAX_VIDEO_RESOLUTION || (limited ? '768P' : '2K');
    return { provider, model, resolution, ratio: process.env.MINIMAX_VIDEO_RATIO || 'adaptive',
      region: getMiniMaxVideoBaseUrl(), ready: hasKey(process.env.MINIMAX_API_KEY),
      supported: (limited ? ['768P', '480P'] : ['768P', '2K']).includes(resolution) };
  }
  return { provider, model, resolution: '1080p', ratio: '16:9',
    region: [process.env.VERTEX_PROJECT_ID, process.env.VERTEX_LOCATION || 'us-central1'].join('/'),
    ready: Boolean(process.env.VERTEX_PROJECT_ID), supported: provider === 'vertex' };
}

function frame(shot) {
  if (!shot) return null;
  const { data, mimeType } = readImage(shot);
  return { mimeType, bytesBase64Encoded: data };
}

async function submit(plan) {
  const { first, last, provider, duration, model, prompt, resolution } = plan;
  const input = { prompt, model, durationSeconds: duration, resolution,
    firstFrame: frame(first), lastFrame: frame(last) };
  if (provider === 'imagineart') return imagineArtVideo.submit(input, { plan });
  if (provider === 'grok') return grokVideo.submit(input, { plan });
  if (provider === 'minimax' && plan.mode === 'reference') {
    input.referenceMedia = [first, ...plan.references].map(ref => {
      const part = readImage(ref);
      return { role: 'reference_image', url: 'data:' + part.mimeType + ';base64,' + part.data };
    });
    input.firstFrame = null;
  }
  const id = provider === 'minimax' ? await createMiniMaxVideoTask(input) : await startVideoJobVertex(input);
  if (!id) throw new Error('视频服务未返回任务 ID');
  return id;
}

async function download(plan, taskId) {
  if (plan.provider === 'imagineart') return imagineArt.download(await imagineArtVideo.pollUntilDone(taskId));
  if (plan.provider === 'grok') return grok.download(await grokVideo.pollUntilDone(taskId));
  if (plan.provider === 'minimax') {
    const url = await pollMiniMaxVideoTask(taskId);
    const res = await fetch(url);
    if (!res.ok) throw new Error('下载视频失败 (' + res.status + ')');
    return Buffer.from(await res.arrayBuffer());
  }
  const result = await pollOperationVertex(taskId, plan.model);
  const data = result.response?.videos?.[0]?.bytesBase64Encoded;
  if (!data) throw new TerminalFailure('Vertex 未返回视频数据，请检查内容过滤和存储配置');
  return Buffer.from(data, 'base64');
}

module.exports = {
  settings, submit, download, TerminalFailure, normalizeMiniMaxVideoDuration,
  queryMiniMaxVideoTask, listMiniMaxVideoTasks, deleteMiniMaxVideoTask,
};
