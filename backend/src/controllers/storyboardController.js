const director = require('../services/director');
const speech = require('../services/speech');
const llm = require('../services/llmService');
const images = require('../services/imageGenService');
const media = require('../services/media');
const video = require('../services/videoService');
const logs = require('../services/storyboardLogStore');
const { importImage, resolveAsset } = require('../services/assets');
const { models } = require('../services/models');
const { validText } = require('../services/shotSchema');

exports.config = (_req, res) => {
  const config = models();
  res.json({ ...config, voice: speech.config(), text: llm.getConfiguredTextModel(config.text), demo: !llm.hasConfiguredTextApiKey() });
};

exports.upload = (req, res) => {
  try { res.json(importImage(req.body?.image)); }
  catch (error) { res.status(400).json({ error: error.message }); }
};

exports.generateStoryboard = async (req, res) => {
  const { sentence, shotCount = 6, style, references = [], planOnly, targetDuration, manual } = req.body || {};
  if (!validText(sentence) || !Number.isInteger(shotCount) || shotCount < 2 || shotCount > 12) {
    return res.status(400).json({ error: '请输入故事并选择 2 至 12 个分镜' });
  }
  if (targetDuration != null && (!Number.isInteger(targetDuration) || targetDuration % 2 ||
      targetDuration < shotCount * 4 || targetDuration > shotCount * 8)) {
    return res.status(400).json({ error: '目标总时长无效' });
  }
  let refs;
  try {
    refs = images.referencesFor(references);
    const names = refs.filter(r => r.kind === 'character').map(r => r.name);
    if (names.some(n => ['', 'silent', 'narrator'].includes(n)) || new Set(names).size < names.length) throw new Error('请为每个角色设置不同的名称');
  }
  catch (error) { return res.status(400).json({ error: error.message }); }
  const start = Date.now();
  const id = logs.createLog({ sentence, requestedShots: shotCount, style,
    model: manual ? 'manual' : llm.getConfiguredTextModel(models().text) });
  try {
    const prompts = manual ? director.manual(sentence, shotCount, refs, targetDuration) :
      await llm.generatePrompts(sentence, shotCount, style, refs, targetDuration);
    const storyboard = [];
    for (const [i, shot] of prompts.entries()) {
      const first = storyboard[0];
      const selected = refs.length ? (shot.references || refs) : !first?.assetId || shot.demo ||
        models().imageProvider === 'comfyui' ? [] :
        [{ kind: 'character', name: '首镜人物', assetId: first.assetId, imageUrl: first.imageUrl }];
      if ((manual || planOnly) && !shot.demo) {
        storyboard.push({ ...shot, references: selected, status: 'draft', autoReference: !manual && !refs.length });
        continue;
      }
      try {
        const asset = shot.demo ? resolveAsset(shot) : await images.generateImage({
          prompt: shot.prompt, scale: shot.scale, previousStyleHint: prompts[i - 1]?.mode === 'flow' ? prompts[i - 1].prompt : '',
          heroSubject: prompts[0].heroSubject, style, references: selected,
        });
        storyboard.push({ ...shot, ...asset, status: 'ready', references: selected });
      } catch (error) {
        storyboard.push({ ...shot, references: selected, status: 'failed', error: error.message });
      }
    }
    const generatedShots = storyboard.filter(s => s.status === 'ready').length;
    const status = storyboard.every(s => s.status === 'draft') ? 'draft' : generatedShots === shotCount ? 'completed' : generatedShots ? 'partial' : 'error';
    logs.updateLog(id, { status, storyboard, generatedShots, duration: Date.now() - start,
      errorMessage: status !== 'draft' && generatedShots < shotCount ? (shotCount - generatedShots) + ' 张图片生成失败' : null });
    res.json({ storyboard, generatedShots, status });
  } catch (error) {
    logs.updateLog(id, { status: 'error', errorMessage: error.message, duration: Date.now() - start });
    res.status(502).json({ error: error.message });
  }
};

exports.regenerateShotImage = async (req, res) => {
  const { shot, style, referenceImageBase64, heroSubject, previousStyleHint } = req.body || {};
  if (!validText(shot?.prompt) || shot.locked) return res.status(400).json({ error: '请解锁分镜并填写画面提示词' });
  try {
    const references = shot.references || (referenceImageBase64
      ? [importImage('data:image/png;base64,' + referenceImageBase64)] : []);
    res.json(await images.generateImage({ prompt: shot.prompt, scale: shot.scale, style, references, previousStyleHint, heroSubject }));
  } catch (error) {
    res.status(502).json({ error: error.message });
  }
};

exports.preview = (req, res) => {
  try { res.json({ clips: video.preview(req.body?.storyboard) }); }
  catch (error) { res.status(400).json({ error: error.message }); }
};

exports.generateVideoFromStoryboard = async (req, res) => {
  const { storyboard, index, expectedKeys } = req.body || {};
  try { res.json(await video.render(storyboard, { index, expectedKeys })); }
  catch (error) {
    res.status(error instanceof video.InvalidPlan ? 400 : 502).json({ error: error.message });
  }
};

exports.planChunks = exports.generateVideosForSegments = (_req, res) =>
  res.status(410).json({ error: 'Use /generate-video or /preview.' });

exports.stitchVideos = async (req, res) => {
  try { res.json({ stitchedUrl: await video.stitchVideos(req.body?.videoUrls) }); }
  catch (error) { res.status(400).json({ error: error.message }); }
};

exports.review = async (req, res) => {
  const { storyboard, index, key } = req.body || {};
  try { res.json(await video.review(storyboard, index, key)); }
  catch (error) { res.status(error instanceof video.InvalidPlan ? 400 : 502).json({ error: error.message }); }
};

exports.uploadAudio = async (req, res) => {
  try { res.json({ id: await media.storeAudio(req.body) }); }
  catch (error) { res.status(400).json({ error: error.message }); }
};

exports.mix = async (req, res) => {
  const { url, tracks, sourceGain } = req.body || {};
  try { res.json({ url: await media.mix(url, tracks, sourceGain) }); }
  catch (error) { res.status(400).json({ error: error.message }); }
};

exports.dub = async (req, res) => {
  const { shots, mapping, allowPaid } = req.body || {};
  try { res.json(await speech.dub(shots, mapping, allowPaid)); }
  catch (error) { res.status(400).json({ error: error.message }); }
};
