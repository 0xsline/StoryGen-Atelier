const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

const dataDir = path.resolve(process.env.STORYGEN_DATA_DIR || path.join(__dirname, '../../data'));
const assetDir = path.join(dataDir, 'assets');
const videoDir = path.join(dataDir, 'videos');
for (const dir of [assetDir, videoDir]) fs.mkdirSync(dir, { recursive: true });
const hash = value => createHash('sha256').update(value).digest('hex');
const origin = () => (process.env.PUBLIC_API_ORIGIN || 'http://localhost:' + (process.env.PORT || 3005)).replace(/\/$/, '');
const publicUrl = (folder, file) => origin() + '/' + folder + '/' + file;
const assetPattern = /^[a-f0-9]{64}\.(png|jpeg|webp)$/;

function storeImage(bytes) {
  if (!bytes.length || bytes.length > 16 * 1024 * 1024) throw new Error('图片为空或超过 16 MiB');
  let ext;
  if (bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) ext = 'png';
  else if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) ext = 'jpeg';
  else if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') ext = 'webp';
  else throw new Error('请使用 PNG、JPEG 或 WebP 图片');
  const assetId = hash(bytes) + '.' + ext;
  const file = path.join(assetDir, assetId);
  if (!fs.existsSync(file)) fs.writeFileSync(file, bytes);
  return { assetId, imageUrl: publicUrl('assets', assetId) };
}

function importImage(data) {
  if (typeof data !== 'string' || !/^data:image\/(png|jpe?g|webp);base64,/i.test(data)) {
    throw new Error('无效图片');
  }
  return storeImage(Buffer.from(data.slice(data.indexOf(',') + 1), 'base64'));
}

// Old galleries used data URIs and localhost demo URLs. Never read arbitrary client paths.
function resolveAsset(shot) {
  const { assetId, imageUrl } = shot || {};
  if (typeof imageUrl === 'string' && imageUrl.startsWith('data:')) return importImage(imageUrl);
  if (typeof imageUrl === 'string' && /^https?:\/\/localhost:5180\/images\/shot[1-4]\.jpg$/.test(imageUrl)) {
    return demoImage(Number(imageUrl.match(/shot(\d)/)[1]));
  }
  const id = assetId || (typeof imageUrl === 'string' && imageUrl.split('/assets/')[1]);
  if (typeof id !== 'string' || !assetPattern.test(id) || !fs.existsSync(path.join(assetDir, id))) {
    throw new Error('素材缺失，请重新上传或重绘');
  }
  return { assetId: id, imageUrl: publicUrl('assets', id) };
}

function readImage(asset) {
  const { assetId } = resolveAsset(asset);
  return { data: fs.readFileSync(path.join(assetDir, assetId), 'base64'), mimeType: 'image/' + assetId.split('.')[1] };
}

function demoImage(index) {
  return storeImage(fs.readFileSync(path.join(__dirname, '../../../frontend/public/images/shot' + index + '.jpg')));
}

function compactShot(shot) {
  if (!shot.assetId && !shot.imageUrl) return shot;
  try { return { ...shot, ...resolveAsset(shot) }; }
  catch { return { ...shot, status: 'failed', assetId: null, imageUrl: null }; }
}

module.exports = { dataDir, assetDir, videoDir, publicUrl, hash, readImage, resolveAsset, storeImage, importImage, compactShot, demoImage };
