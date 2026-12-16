const { readFile } = require('node:fs/promises');
const { randomInt } = require('node:crypto');
const { setTimeout: sleep } = require('node:timers/promises');
const { fetch, FormData, Agent } = require('undici');
const localModels = new Agent();

// Only workflows selected by the server operator may run. Client inputs fill named slots.
async function comfyImage(prompt, parts) {
  const base = (process.env.COMFYUI_URL || 'http://127.0.0.1:8188').replace(/\/+$/, '');
  const file = parts.length && process.env.COMFYUI_REFERENCE_WORKFLOW || process.env.COMFYUI_WORKFLOW;
  if (!file) throw new Error('请配置 ComfyUI 的 API 格式工作流路径');
  const template = await readFile(file, 'utf8');
  if (!template.includes('{{prompt}}')) throw new Error('工作流未设置 {{prompt}}');
  const slots = [...new Set(template.match(/\{\{image[1-4]\}\}/g) || [])];
  if (slots.length !== parts.length || parts.some((_, i) => !slots.includes('{{image' + (i + 1) + '}}'))) {
    throw new Error('该 ComfyUI 工作流需要 ' + slots.length + ' 张参考图');
  }
  const request = async (route, options) => {
    const res = await fetch(base + route, { ...options,
      ...(['localhost', '127.0.0.1', '[::1]'].includes(new URL(base).hostname) ? { dispatcher: localModels } : {}),
      signal: AbortSignal.timeout(60000) });
    if (!res.ok) throw new Error('ComfyUI 请求失败 (' + res.status + ')');
    return res;
  };
  const values = { '{{prompt}}': prompt, '{{seed}}': randomInt(2 ** 31) };
  for (const [i, part] of parts.entries()) {
    const data = new FormData();
    data.set('image', new Blob([Buffer.from(part.data, 'base64')], { type: part.mimeType }),
      'storygen-' + i + '.' + part.mimeType.split('/')[1]);
    const uploaded = await (await request('/upload/image', { method: 'POST', body: data })).json();
    values['{{image' + (i + 1) + '}}'] = [uploaded.subfolder, uploaded.name].filter(Boolean).join('/');
  }
  const workflow = JSON.parse(template, (_, value) => {
    if (typeof value !== 'string') return value;
    if (Object.hasOwn(values, value)) return values[value];
    return value.replaceAll('{{prompt}}', () => prompt);
  });
  const job = await (await request('/prompt', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: workflow }),
  })).json();
  if (!job.prompt_id) throw new Error('ComfyUI 未接受工作流');
  for (let i = 0; i < 300; i++) {
    const history = await (await request('/history/' + encodeURIComponent(job.prompt_id))).json();
    const item = history[job.prompt_id];
    if (!item) { await sleep(2000); continue; }
    if (item.status?.status_str === 'error') throw new Error('ComfyUI 工作流执行失败');
    const images = Object.values(item.outputs || {}).flatMap(output => output.images || []);
    const image = images.find(entry => entry.type === 'output');
    if (!image) throw new Error('工作流没有保存输出图片，请添加 Save Image 节点');
    const query = new URLSearchParams({ type: 'output', filename: image.filename, subfolder: image.subfolder || '' });
    return Buffer.from(await (await request('/view?' + query)).arrayBuffer());
  }
  throw new Error('ComfyUI 任务等待超时');
}

module.exports = { comfyImage };
