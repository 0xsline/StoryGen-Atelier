// StoryGenApp/frontend/src/api.js
const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:3005/api';

const storyboardRequest = async (route, data) => {
  const response = await fetch(API_BASE_URL + '/storyboard/' + route, data === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || '请求失败 (' + response.status + ')');
  return result;
};

export const loadConfig = () => storyboardRequest('config');
export const generateStoryboardApi = async (sentence, shotCount, style, references, planOnly, targetDuration, manual) =>
  (await storyboardRequest('generate', { sentence, shotCount, style, references, planOnly, targetDuration, manual })).storyboard;
export const previewApi = async storyboard => (await storyboardRequest('preview', { storyboard })).clips;
export const generateVideoApi = (storyboard, index, expectedKeys) =>
  storyboardRequest('generate-video', { storyboard, index, expectedKeys });
export const regenerateShotImageApi = data => storyboardRequest('regenerate-shot', data);
export const reviewApi = (storyboard, index, key) => storyboardRequest('review', { storyboard, index, key });
export const importImage = image => storyboardRequest('asset', { image });
export const assetUrl = id => new URL('/assets/' + id, new URL(API_BASE_URL, window.location.href)).href;
export const uploadImage = async file => {
  if (file.size > 14 * 1024 * 1024) throw new Error('请选择小于 14 MiB 的图片');
  const image = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.readAsDataURL(file);
  });
  return importImage(image);
};

// Gallery APIs
export const listGalleryApi = async () => {
  const response = await fetch(`${API_BASE_URL}/gallery`);
  if (!response.ok) throw new Error('项目库读取失败，请重试。');
  const data = await response.json();
  return data.stories || [];
};

export const saveGalleryApi = async (story) => {
  const response = await fetch(`${API_BASE_URL}/gallery`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(story),
  });
  if (!response.ok) throw new Error('保存失败，改动仍在当前页面。请检查连接后再次保存。');
  const data = await response.json();
  return data.story;
};

export const deleteGalleryApi = async (id) => {
  const response = await fetch(`${API_BASE_URL}/gallery/${id}`, { method: 'DELETE' });
  if (!response.ok) throw new Error('删除项目失败，请重试。');
  const data = await response.json();
  return data.stories || [];
};

// Video Logs APIs
export const listVideoLogsApi = async () => {
  const response = await fetch(`${API_BASE_URL}/video-logs`);
  if (!response.ok) throw new Error('读取视频日志失败，请重试。');
  const data = await response.json();
  return data.logs || [];
};

export const getVideoLogApi = async (id) => {
  const response = await fetch(`${API_BASE_URL}/video-logs/${id}`);
  if (!response.ok) throw new Error('读取视频日志失败，请重试。');
  const data = await response.json();
  return data.log;
};

export const deleteVideoLogApi = async (id) => {
  const response = await fetch(`${API_BASE_URL}/video-logs/${id}`, { method: 'DELETE' });
  if (!response.ok) throw new Error('删除视频日志失败，请重试。');
  return true;
};

export const clearVideoLogsApi = async () => {
  const response = await fetch(`${API_BASE_URL}/video-logs`, { method: 'DELETE' });
  if (!response.ok) throw new Error('清空视频日志失败，请重试。');
  return true;
};

// Storyboard Logs APIs
export const listStoryboardLogsApi = async () => {
  const response = await fetch(`${API_BASE_URL}/storyboard-logs`);
  if (!response.ok) throw new Error('读取分镜日志失败，请重试。');
  const data = await response.json();
  return data.logs || [];
};

export const getStoryboardLogApi = async (id) => {
  const response = await fetch(`${API_BASE_URL}/storyboard-logs/${id}`);
  if (!response.ok) throw new Error('读取分镜日志失败，请重试。');
  const data = await response.json();
  return data.log;
};

export const deleteStoryboardLogApi = async (id) => {
  const response = await fetch(`${API_BASE_URL}/storyboard-logs/${id}`, { method: 'DELETE' });
  if (!response.ok) throw new Error('删除项目失败，请重试。board log');
  return true;
};

export const clearStoryboardLogsApi = async () => {
  const response = await fetch(`${API_BASE_URL}/storyboard-logs`, { method: 'DELETE' });
  if (!response.ok) throw new Error('清空分镜日志失败，请重试。');
  return true;
};

export const dubApi = (shots, mapping, allowPaid) => storyboardRequest('dub', { shots, mapping, allowPaid });

export async function mixApi(url, tracks, sourceGain, narration) {
  const uploads = narration ? [narration] : [];
  for (const { file, gain } of tracks) {
    if (!file) continue;
    if (file.size > 32 * 1024 ** 2) throw new Error('音轨大小上限为 32 MiB');
    const res = await fetch(API_BASE_URL + '/storyboard/audio', {
      method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file,
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    uploads.push({ id: data.id, gain });
  }
  return storyboardRequest('mix', { url, tracks: uploads, sourceGain });
}
