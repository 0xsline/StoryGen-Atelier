const grok = require('./grokClient');
const imagineArt = require('./imagineArtClient');
const { comfyImage } = require('./comfyImage');
const { fetch } = require('undici');
const { models, hasKey, gemini } = require('./models');
const { storeImage, readImage, resolveAsset } = require('./assets');

const baseStyle = process.env.GEMINI_IMAGE_STYLE || 'Cinematic neon-noir, teal-magenta palette, volumetric rain and fog, soft bloom, anamorphic lens, shallow depth of field, subtle film grain';

function referencesFor(items = []) {
  if (!Array.isArray(items) || items.length > 4) throw new Error('每镜最多选择 4 张参考图');
  const refs = items.map(item => ({
    ...resolveAsset(item),
    kind: ['character', 'scene', 'prop'].includes(item.kind) ? item.kind : 'character',
    name: String(item.name || item.kind || '角色').trim().slice(0, 80),
    traits: String(item.traits || '').trim().slice(0, 180),
  }));
  const { imageProvider, image } = models();
  if (imageProvider === 'imagineart' && refs.length > 3) {
    throw new Error('ImagineArt 每镜最多使用 3 张参考图');
  }
  if (imageProvider === 'minimax' && !/^MiniMax-H3-Image/i.test(image)
      && (refs.length > 1 || refs.some(r => r.kind !== 'character'))) {
    throw new Error('image-01 只支持一张人物参考图，多图或场景参考请使用 H3-Image 或 Gemini');
  }
  return refs;
}

const dataUri = part => 'data:' + part.mimeType + ';base64,' + part.data;

async function miniMaxImage(model, prompt, parts) {
  const apiKey = process.env.MINIMAX_API_KEY;
  if (!hasKey(apiKey)) throw new Error('请先配置 MiniMax 图片密钥');
  const base = process.env.MINIMAX_IMAGE_API_HOST?.trim() ||
    (process.env.MINIMAX_API_REGION === 'cn_zh' ? 'https://api.minimaxi.com/v1' : 'https://api.minimax.io/v1');
  const h3 = /^MiniMax-H3-Image/i.test(model);
  const asUrl = process.env.MINIMAX_IMAGE_RESPONSE_FORMAT === 'url';
  const body = { model, prompt, aspect_ratio: '16:9', n: 1,
    response_format: asUrl ? 'url' : h3 ? 'b64_json' : 'base64' };
  let endpoint = '/image_generation';
  if (h3) {
    endpoint = parts.length ? '/images/edits' : '/images/generations';
    body.area = '1K';
    if (parts.length) body.images = parts.map(part => ({ image_url: dataUri(part) }));
  } else {
    if (parts.length) body.subject_reference = [{ type: 'character', image_file: dataUri(parts[0]) }];
    if (process.env.MINIMAX_PROMPT_OPTIMIZER === 'true') body.prompt_optimizer = true;
  }
  const res = await fetch(base.replace(/\/+$/, '') + endpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error('MiniMax 生图请求失败 (' + res.status + ')');
  const json = await res.json();
  if (json.base_resp?.status_code) throw new Error('MiniMax 生图失败 (' + json.base_resp.status_code + ')');
  const value = h3 ? json.data?.[0]?.[body.response_format] :
    json.data?.[asUrl ? 'image_urls' : 'image_base64']?.[0];
  if (!value) throw new Error('MiniMax 未返回图片');
  if (!asUrl) return Buffer.from(value.replace(/^data:[^,]+,/, ''), 'base64');
  const image = await fetch(value);
  if (!image.ok) throw new Error('下载生成的图片失败');
  return Buffer.from(await image.arrayBuffer());
}

async function grokImage(model, prompt, parts) {
  const images = parts.map(part => ({ type: 'image_url', url: dataUri(part) }));
  const input = images.length === 1 ? { image: images[0] } : images.length ? { images } : {};
  const json = await grok.request(images.length ? '/images/edits' : '/images/generations', {
    method: 'POST',
    body: JSON.stringify({
      model, prompt, ...input, n: 1, aspect_ratio: '16:9',
      resolution: process.env.XAI_IMAGE_RESOLUTION?.trim() || '1k', response_format: 'b64_json',
    }),
  });
  const result = json.data?.[0];
  if (result?.respect_moderation === false) throw new Error('Grok 图片未通过内容审核');
  if (result?.b64_json) return Buffer.from(result.b64_json.replace(/^data:[^,]+,/, ''), 'base64');
  if (result?.url) return grok.download(result.url);
  throw new Error('Grok 未返回图片');
}

async function imagineArtImage(model, prompt, parts) {
  imagineArt.assertPromptLength(prompt);
  const { imageEditModel } = imagineArt.getConfig();
  const input = { prompt, aspect_ratio: '16:9' };
  let selected = model;
  if (parts.length) {
    selected = imageEditModel;
    input.image_urls = [];
    for (const part of parts) input.image_urls.push(await imagineArt.uploadImage(part));
  }
  const generation = await imagineArt.generate('image', selected, input);
  const url = generation.images?.[0]?.url;
  if (!url) throw new Error('ImagineArt 未返回图片');
  return imagineArt.download(url);
}

async function generateImage({ prompt, previousStyleHint, style, references, heroSubject, scale }) {
  const { imageProvider, image } = models();
  const refs = referencesFor(references);
  const parts = refs.map(readImage);
  const text = [
    'Create a single cinematic 16:9 storyboard frame without captions or text.',
    'Style: ' + (style?.trim() || baseStyle),
    scale && 'Shot scale: ' + scale,
    refs.length && 'Use each reference solely for its assigned identity, setting or object. Never blend identities or duplicate a subject. Keep identifying clothing, colors and proportions distinct.',
    heroSubject && 'Keep the identity of the main character when visible: ' + heroSubject,
    previousStyleHint && 'Previous shot for context, not the composition: ' + previousStyleHint,
    ...refs.map((ref, i) => 'Image ' + (i + 1) + ' is a ' + ref.kind + ' reference: ' + ref.name + ' ' + ref.traits),
    'Frame: ' + prompt,
  ].filter(Boolean).join('\n');
  if (imageProvider === 'imagineart') return storeImage(await imagineArtImage(image, text, parts));
  if (imageProvider === 'grok') return storeImage(await grokImage(image, text, parts));
  if (imageProvider === 'comfyui') return storeImage(await comfyImage(text, parts));
  if (imageProvider === 'minimax') return storeImage(await miniMaxImage(image, text, parts));
  if (imageProvider !== 'gemini' || !hasKey(process.env.GEMINI_API_KEY)) throw new Error('请先配置图片模型和密钥');
  const response = await gemini(image, [...parts.map(inlineData => ({ inlineData })), { text }], {
    responseModalities: ['TEXT', 'IMAGE'], imageConfig: { aspectRatio: '16:9' },
  });
  const data = response.candidates?.flatMap(c => c.content?.parts || [])
    .find(part => !part.thought && part.inlineData?.data)?.inlineData.data;
  if (!data) throw new Error('Gemini 未返回图片');
  return storeImage(Buffer.from(data, 'base64'));
}

module.exports = { generateImage, referencesFor };
