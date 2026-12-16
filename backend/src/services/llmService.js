const { models, gemini, hasKey } = require('./models');
const { readImage, demoImage } = require('./assets');
const director = require('./director');
const { fetch, Agent } = require('undici');
const localModels = new Agent();
const { validateShots, validText, transitionSchema, durations } = require('./shotSchema');
const miniMaxTextService = require('./minimaxTextService');
const grokTextService = require('./grokTextService');
const { log } = require('../utils/logger');
const fs = require('fs');
const path = require('path');

// Shared visual style to keep frames consistent (also mirrored in imageGenService).
const BASE_IMAGE_STYLE = process.env.GEMINI_IMAGE_STYLE || "Cinematic neon-noir, teal-magenta palette, volumetric rain and fog, soft bloom, anamorphic lens, shallow depth of field, subtle film grain, 16:9 composition";

// The four bundled photographs are available without any model credentials.
const demoShots = [
  ['城市仰角', '白色建筑的线条向天空延伸，旅程从城市出发。', 'Looking up at the stacked balconies of a white building.'],
  ['山间星轨', '夜幕降临，群星绕着山脊上方的夜空缓慢旋转。', 'Star trails above the silhouette of a mountain ridge.'],
  ['破晓的海面', '天色渐亮，一道晨光从海浪上掠过。', 'Water-level view of rolling waves under a pale sunrise.'],
  ['湖边远眺', '旅人停在湖畔，望向映在水中的群山。', 'A traveler at the edge of a mountain lake, seen from behind.'],
];

function demoStoryboard(count) {
  return Array.from({ length: count }, (_, i) => {
    const n = i % demoShots.length;
    const [description, shotStory, prompt] = demoShots[n];
    return { shot: i + 1, duration: 6, mode: 'hold', demo: true, description, shotStory, prompt,
      ...demoImage(n + 1) };
  });
}

const retry = async (fn, attempts = 2, delayMs = 400) => {
  let lastErr;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (i < attempts - 1) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
  }
  throw lastErr;
};

const textProvider = () => process.env.LLM_PROVIDER?.trim().toLowerCase() || 'gemini';

function hasConfiguredTextApiKey() {
  switch (textProvider()) {
    case 'ollama': return true;
    case 'grok': return grokTextService.hasApiKey();
    case 'minimax': return miniMaxTextService.hasApiKey();
    case 'gemini': return hasKey(process.env.GEMINI_API_KEY);
    default: return false;
  }
}

function getConfiguredTextModel(fallbackModel = '') {
  switch (textProvider()) {
    case 'ollama': return process.env.OLLAMA_MODEL || 'qwen3:4b-instruct';
    case 'grok': return grokTextService.getModel();
    case 'minimax': return miniMaxTextService.getModel();
    case 'gemini': return fallbackModel;
    default: return null;
  }
}

const generateTextContent = async (promptParts, model, schema) => {
  if (textProvider() === 'ollama') {
    const host = (process.env.OLLAMA_URL || 'http://127.0.0.1:11434').replace(/\/+$/, '');
    const content = promptParts.map(p => p.text || '').join('\n');
    const images = promptParts.filter(p => p.inlineData).map(p => p.inlineData.data);
    const res = await fetch(host + '/api/chat', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(1200000),
      ...(['localhost', '127.0.0.1', '[::1]'].includes(new URL(host).hostname) ? { dispatcher: localModels } : {}),
      body: JSON.stringify({ model: getConfiguredTextModel(), stream: true, format: schema,
        messages: [{ role: 'user', content, ...(images.length ? { images } : {}) }],
        options: { temperature: 0.25, num_ctx: 8192 } }),
    });
    if (!res.ok) throw new Error('Ollama 请求失败 (' + res.status + ')，请检查服务和本地模型');
    // Streaming avoids a long wait for response headers during CPU-only inference.
    const lines = (await res.text()).trim().split('\n').map(line => JSON.parse(line));
    if (lines.some(row => row.error) || !lines.at(-1)?.done) throw new Error('Ollama 返回不完整，请检查本地服务');
    return lines.map(row => row.message?.content || '').join('');
  }
  if (textProvider() === 'grok') return grokTextService.generateContent(promptParts, { schema });
  if (textProvider() === 'minimax') return miniMaxTextService.generateContent(promptParts);
  const response = await gemini(model, promptParts, {
    responseMimeType: 'application/json', responseJsonSchema: schema,
  });
  return response.text || '';
};

const stripReasoning = (text) => String(text).replace(/<think>[\s\S]*?<\/think>/gi, '').trim();

exports.getConfiguredTextModel = getConfiguredTextModel;

// Read the Prompt Guide once
let PROMPT_GUIDE_CONTENT = "";
try {
  const guidePath = path.join(__dirname, '../../../guide/VideoGenerationPromptGuide.md');
  if (fs.existsSync(guidePath)) {
    PROMPT_GUIDE_CONTENT = fs.readFileSync(guidePath, 'utf-8');
  } else {
    console.warn("Warning: VideoGenerationPromptGuide.md not found at", guidePath);
  }
} catch (e) {
  console.warn("Failed to read VideoGenerationPromptGuide.md:", e);
}

exports.analyzeShotTransition = async (shotA, shotB) => {
  const geminiModel = models().transition;

  if (!hasConfiguredTextApiKey()) {
    throw new Error("No valid API key found for transition analysis.");
  }

  const imagePartA = { inlineData: readImage(shotA) };
  const imagePartB = { inlineData: readImage(shotB) };
  const shotAText = (typeof shotA === 'object' && shotA.shotStory) || '';
  const shotBText = (typeof shotB === 'object' && shotB.shotStory) || '';

  // Provide labeled frames + narratives so the model can align images with their shot stories.
  const promptParts = [
    { text: `
      Role: Expert Film Director and Cinematographer.
      Context: You are generating prompts for the configured video generation model.

      IMPORTANT SAFETY GUIDELINES:
      `
    },
    { text: PROMPT_GUIDE_CONTENT },
    { text: `Frame A (previous shot) image:` },
    imagePartA,
    { text: `Frame A description: ${shotAText || 'No narrative provided.'}` },
    { text: `Frame B (next shot) image:` },
    imagePartB,
    { text: `Frame B description: ${shotBText || 'No narrative provided.'}` },
    { text: `
      Task: Analyze these two sequential storyboard frames (Frame A -> Frame B).
      1. Using the "Frame A description" and "Frame B description" as your primary narrative reference (and the images as visual grounding), describe the specific camera movement and visual transition required to bridge these two shots seamlessly (e.g., "Slow dolly zoom in while panning right", "Focus pull from foreground to background").
      2. Determine the optimal duration for this transition to feel natural (MUST be 4, 6, or 8 seconds).

      Output ONLY a raw JSON object (no markdown):
      {
        "transition_prompt": "Detailed cinematic description, strictly following safety guidelines...",
        "duration": 4
      }
    `}
  ];

  const text = await retry(() => generateTextContent(promptParts, geminiModel, transitionSchema));
  const parsed = parseJson(text);
  if (!validText(parsed?.transition_prompt) || !durations.includes(parsed.duration)) {
    throw new Error('过渡分析无效，请手动填写运镜描述或重试');
  }
  return parsed;
};

function parseJson(text) {
  return JSON.parse(stripReasoning(text.replace(/```(?:json)?/gi, '')));
}

exports.hasConfiguredTextApiKey = hasConfiguredTextApiKey;
exports.generatePrompts = async (sentence, shotCount = 6, styleOverride, refs = [], target) => {
  const geminiTextModel = models().text;
  const configuredTextModel = getConfiguredTextModel(geminiTextModel);
  const appliedStyle = styleOverride && styleOverride.trim() !== '' ? styleOverride.trim() : BASE_IMAGE_STYLE;

  if (!hasConfiguredTextApiKey()) {
    log('storyboard_llm_fallback_no_key', { requestedShots: shotCount });
    return director.plan(demoStoryboard(shotCount), target);
  }

  log('storyboard_llm_start', { model: configuredTextModel, requestedShots: shotCount });

  const events = director.beats(sentence, shotCount);
  const schema = director.directSchema(shotCount, refs, !!events.length);
  const promptParts = [{ text: director.instructions(sentence, shotCount, appliedStyle, refs, events) }];
  for (let attempt = 0; attempt < 2; attempt++) {
    const text = await retry(() => generateTextContent(promptParts, geminiTextModel, schema));
    try {
      const output = parseJson(text);
      // Preserve custom text adapters which still return the legacy array format.
      if (Array.isArray(output)) return director.plan(validateShots(output, shotCount), target);
      const draft = director.adaptDraft(output, shotCount, refs, events);
      const planned = director.plan(draft, target);
      const verified = validateShots(planned, shotCount);
      return verified.map((shot, i) => {
        const { scene, scale, references, line, speaker, cutReason } = planned[i];
        return { ...shot, scene, scale, references, line, speaker, cutReason };
      });
    } catch (error) {
      if (attempt === 1) throw new Error('分镜校验未通过，请重新生成。' + error.message);
      promptParts.push({ text: '请修正并返回完整分镜。' + error.message + '\n前稿：' + text.slice(0, 10000) });
    }
  }
};
