import { assetUrl, importImage } from './api';

const limit = 128 * 1024 * 1024;
const text = (value, length = 4000) => typeof value === 'string' ? value.slice(0, length) : '';
const validId = id => typeof id === 'string' && /^[a-f0-9]{64}\.(png|jpeg|webp)$/.test(id);

// Only copy editable fields. Never request imported URLs or trust imported renders or voice files.
function cleanShot(shot, index, board) {
  if (!shot || !['cut', 'flow', 'hold', 'reference'].includes(shot.mode) ||
      (shot.mode === 'flow' && index === board.length - 1) || ![4, 6, 8].includes(shot.duration) ||
      !Array.isArray(shot.references ?? []) || shot.references?.length > 4) {
    throw new Error('请检查第 ' + (index + 1) + ' 镜的时长、剪辑方式或素材');
  }
  const description = text(shot.description);
  return {
    shot: index + 1, mode: shot.mode, duration: shot.duration, description,
    shotStory: text(shot.shotStory) || description, motion: text(shot.motion), prompt: text(shot.prompt) || description,
    scene: text(shot.scene, 80), scale: ['wide', 'medium', 'close', 'detail'].includes(shot.scale) ? shot.scale : 'medium',
    speaker: text(shot.speaker, 80) || 'narrator', line: text(shot.line ?? description, 120),
    heroSubject: text(shot.heroSubject), cutReason: text(shot.cutReason, 120), assetId: shot.assetId || undefined,
    autoReference: shot.autoReference === true, locked: Boolean(shot.assetId && shot.locked),
    references: (shot.references || []).map(ref => ({
      name: text(ref?.name, 80), traits: text(ref?.traits, 180), assetId: ref?.assetId,
      kind: ['character', 'prop', 'scene'].includes(ref?.kind) ? ref.kind : 'character',
    })),
  };
}

function collect(board) {
  const ids = new Set();
  for (const shot of board) {
    if (shot.assetId) ids.add(shot.assetId);
    for (const ref of shot.references) ids.add(ref.assetId);
  }
  if (![...ids].every(validId)) throw new Error('素材编号无效');
  return ids;
}

const readData = blob => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = () => reject(new Error('读取素材失败'));
  reader.readAsDataURL(blob);
});

export async function exportProject(title, style, board) {
  const storyboard = board.map(cleanShot);
  const assets = {};
  let sum = 0;
  for (const id of collect(storyboard)) {
    const response = await fetch(assetUrl(id));
    if (!response.ok) throw new Error('素材丢失，请重新上传');
    assets[id] = await readData(await response.blob());
    sum += assets[id].length;
    if (sum > limit) throw new Error('工程文件超过 128 MiB');
  }
  const project = { version: 2, title, style, storyboard, assets };
  const file = new Blob([JSON.stringify(project)], { type: 'application/json' });
  if (file.size > limit) throw new Error('工程文件超过 128 MiB');
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = 'storygen-project.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export async function importProject(file) {
  if (file.size > limit) throw new Error('工程文件超过 128 MiB');
  const project = JSON.parse(await file.text());
  const input = project?.storyboard;
  if (project?.version !== 2 || !Array.isArray(input) || input.length < 2 || input.length > 12) {
    throw new Error('请选择 StoryGen v2 工程文件（2 至 12 镜）');
  }
  const board = input.map(cleanShot);
  const assets = new Map();
  for (const id of collect(board)) {
    const image = project.assets?.[id];
    if (typeof image !== 'string' || !image.startsWith('data:image/')) throw new Error('工程缺少图片');
    const asset = await importImage(image);
    if (asset.assetId !== id) throw new Error('图片校验失败');
    assets.set(id, asset);
  }
  return {
    title: text(project.title) || '导入的分镜', style: text(project.style),
    storyboard: board.map(shot => ({
      ...shot, ...assets.get(shot.assetId), status: shot.assetId ? 'ready' : 'draft',
      references: shot.references.map(ref => ({ ...ref, ...assets.get(ref.assetId) })),
    })),
  };
}
