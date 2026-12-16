const { GoogleGenAI } = require('@google/genai');

const retired = new Map([
  ['gemini-3-pro-preview', 'gemini-3.1-pro-preview'],
  ['gemini-3-pro-image-preview', 'gemini-3-pro-image'],
  ['gemini-2.5-flash', 'gemini-3.5-flash-lite'],
  ['veo-3.1-generate-preview', 'veo-3.1-generate-001'],
]);
function configured(name, fallback) {
  const value = process.env[name]?.trim() || fallback;
  return retired.get(value) || value;
}
const hasKey = key => Boolean(key?.trim() && !key.trim().startsWith('your_'));
const autoProvider = (name, fallback) => configured(name,
  hasKey(process.env.MINIMAX_API_KEY) ? 'minimax' : fallback).toLowerCase();

function models() {
  const imageProvider = autoProvider('IMAGE_PROVIDER', 'gemini');
  const videoProvider = autoProvider('VIDEO_PROVIDER', 'vertex');
  return {
    review: hasKey(process.env.GEMINI_API_KEY) ? configured('GEMINI_REVIEW_MODEL', 'gemini-3.8-flash') : null,
    text: configured('GEMINI_TEXT_MODEL', 'gemini-3.8-flash'),
    transition: configured('GEMINI_TRANSITION_MODEL', configured('GEMINI_MODEL', 'gemini-3.5-flash-lite')),
    imageProvider,
    imageAvailable: imageProvider === 'comfyui' ? Boolean(process.env.COMFYUI_WORKFLOW || process.env.COMFYUI_REFERENCE_WORKFLOW)
      : imageProvider === 'minimax' ? hasKey(process.env.MINIMAX_API_KEY) : hasKey(process.env.GEMINI_API_KEY),
    image: imageProvider === 'comfyui' ? 'ComfyUI' : imageProvider === 'minimax' ? configured('MINIMAX_IMAGE_MODEL', 'image-01')
      : configured('GEMINI_IMAGE_MODEL', 'gemini-3-pro-image'),
    videoProvider,
    video: videoProvider === 'minimax' ? configured('MINIMAX_VIDEO_MODEL', 'MiniMax-H3')
      : configured('VERTEX_VEO_MODEL', configured('VERTEX_VEO_MODEL_ID', 'veo-3.1-generate-001'))
        .replace(/^publishers\/google\/models\//, ''),
  };
}

async function gemini(model, parts, config) {
  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  try {
    return await ai.models.generateContent({ model, contents: [{ role: 'user', parts }], config });
  } catch (error) {
    throw new Error('Gemini 请求失败 (' + (error.status || '网络异常') + ')，请检查 ' + model + ' 的配置和配额');
  }
}

module.exports = { hasKey, models, gemini };
