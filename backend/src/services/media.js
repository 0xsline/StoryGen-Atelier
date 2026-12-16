const fs = require('node:fs/promises');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { randomUUID } = require('node:crypto');
const { hash, assetDir, videoDir, publicUrl } = require('./assets');

const run = promisify(execFile);
const bundled = require('ffmpeg-static');
const ffmpeg = process.env.FFMPEG_PATH || (bundled && require('node:fs').existsSync(bundled) ? bundled : 'ffmpeg');
const options = { cwd: videoDir, timeout: 600000, maxBuffer: 1024 * 1024 };

async function encode(args) {
  await run(ffmpeg, ['-nostdin', '-y', '-loglevel', 'error', ...args], options);
}

async function probe(file) {
  // ffmpeg-static bundles ffmpeg only. Decode the first frame and inspect its stream information.
  const { stderr } = await run(ffmpeg, ['-nostdin', '-hide_banner', '-i', file, '-frames:v', '1',
    '-an', '-f', 'null', '-'], options);
  const input = stderr.split('Output #')[0];
  const video = input.match(/Video: .+/)?.[0];
  const audio = input.match(/Audio: .+/)?.[0];
  const dimensions = video?.match(/(?:^|, )(\d{2,5})x(\d{2,5})/);
  if (!dimensions) throw new Error('无法读取视频画面');
  const stamp = input.match(/Duration: (\d+):(\d+):([\d.]+)/);
  if (!stamp) throw new Error('无法读取片段时长');
  const duration = Number(stamp[1]) * 3600 + Number(stamp[2]) * 60 + Number(stamp[3]);
  return { video, audio, duration, width: +dimensions[1], height: +dimensions[2] };
}

async function hold(assetId, seconds, output) {
  await encode(['-loop', '1', '-framerate', '24', '-i', path.join(assetDir, assetId),
    '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', String(seconds),
    '-vf', 'scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2,setsar=1',
    '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', output]);
}

function clipName(url) {
  if (typeof url !== 'string') throw new Error('无效视频地址');
  const name = path.basename(url);
  if (!/^clip_[\w-]+\.mp4$/.test(name)) throw new Error('只能拼接本项目生成的片段');
  return name;
}

async function stitchVideos(urls) {
  if (!Array.isArray(urls) || !urls.length || urls.length > 12) throw new Error('请选择 1 至 12 个片段');
  const names = urls.map(clipName);
  const key = hash(JSON.stringify(names));
  const output = 'full_story_' + key + '.mp4';
  const finalPath = path.join(videoDir, output);
  if ((await fs.stat(finalPath).catch(() => null))?.size) return publicUrl('videos', output);
  const work = await fs.mkdtemp(path.join(videoDir, '.join-'));
  const temp = path.join(work, 'result.mp4');
  try {
    const streams = [];
    for (const name of names) streams.push(await probe(name));
    const signature = s => [s.video, s.audio].map(v => v?.replace(/, \d+ kb\/s/g, '')).join('|');
    const sources = names.map(name => path.join(videoDir, name));
    if (streams.some(s => signature(s) !== signature(streams[0]))) {
      const { width, height } = streams.reduce((a, b) => a.width > b.width ? a : b);
      const size = width + ':' + height;
      for (const [i, source] of names.entries()) {
        const dest = path.join(work, i + '.mp4');
        await encode(['-i', source,
          ...(streams[i].audio ? [] : ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo']),
          '-map', '0:v:0', '-map', streams[i].audio ? '0:a:0' : '1:a:0',
          '-vf', 'scale=' + size + ':force_original_aspect_ratio=decrease,pad=' + size + ':(ow-iw)/2:(oh-ih)/2,setsar=1,fps=24',
          '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p',
          '-c:a', 'aac', '-ar', '48000', '-ac', '2', '-af', 'apad', '-t', String(streams[i].duration), dest]);
        sources[i] = dest;
      }
    }
    const list = path.join(work, 'list.txt');
    await fs.writeFile(list, sources.map(file => "file '" + file.replaceAll("'", "'\\''") + "'").join('\n'));
    await encode(['-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', '-movflags', '+faststart', temp]);
    await fs.rename(temp, finalPath);
    return publicUrl('videos', output);
  } finally {
    await fs.rm(work, { recursive: true, force: true });
  }
}

async function renderClip(plan, getBytes) {
  const output = 'clip_' + randomUUID() + '.mp4';
  const file = path.join(videoDir, output);
  try {
    if (plan.mode === 'hold') await hold(plan.first.assetId, plan.duration, file);
    else {
      await fs.writeFile(file, await getBytes());
      await probe(file);
    }
    return output;
  } catch (error) {
    await fs.rm(file, { force: true });
    throw error;
  }
}

// Keep the reviewed copy small; never transmit the full resolution project.
const reviewParts = async (file, assetId) => {
  const folder = await fs.mkdtemp(path.join(videoDir, '.review-'));
  try {
    const sample = path.join(folder, 'preview.mp4');
    const still = path.join(folder, 'frame.jpg');
    await encode(['-i', clipName(file), '-vf', 'scale=640:-2,fps=6', '-t', '15',
      '-c:v', 'libx264', '-crf', '25', '-c:a', 'aac', '-b:a', '64k', sample]);
    await encode(['-i', path.join(assetDir, assetId), '-vf', 'scale=640:-2', '-frames:v', '1', still]);
    return [
      { inlineData: { mimeType: 'image/jpeg', data: await fs.readFile(still, 'base64') } },
      { inlineData: { mimeType: 'video/mp4', data: await fs.readFile(sample, 'base64') } },
    ];
  } finally {
    await fs.rm(folder, { recursive: true, force: true });
  }
};

// Only accept local stills and video outputs in the editor. Audio files are referenced by content hash.
const storeAudio = async bytes => {
  if (!Buffer.isBuffer(bytes) || bytes.length < 12) throw new Error('空音频');
  let ext;
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WAVE') ext = 'wav';
  else if (bytes.toString('ascii', 0, 3) === 'ID3' || (bytes[0] === 255 && (bytes[1] & 224) === 224)) ext = 'mp3';
  else throw new Error('请使用 MP3 或 WAV 音频');
  const id = hash(bytes) + '.' + ext;
  const file = path.join(assetDir, id);
  await fs.writeFile(file, bytes);
  try {
    await encode(['-f', ext, '-i', file, '-map', '0:a:0', '-t', '0.1', '-f', 'null', '-']);
  } catch {
    await fs.rm(file, { force: true });
    throw new Error('音频无法解码');
  }
  return id;
};

const mix = async (url, tracks, sourceGain) => {
  const source = path.basename(String(url));
  if (!/^full_story_[a-f0-9]{64}\.mp4$/.test(source) || !Array.isArray(tracks) || !tracks.length || tracks.length > 2)
    throw new Error('请选择成片和音轨');
  const gain = n => {
    if (!Number.isFinite(n) || n < 0 || n > 1) throw new Error('音量超出范围');
    return n;
  };
  const args = ['-i', source];
  const filters = [];
  const info = await probe(source);
  if (info.audio) filters.push('[0:a]volume=' + gain(sourceGain) + '[orig]');
  for (const [i, track] of tracks.entries()) {
    if (!/^[a-f0-9]{64}\.(mp3|wav)$/.test(track.id)) throw new Error('无效音轨');
    args.push('-f', track.id.split('.')[1], '-i', path.join(assetDir, track.id));
    filters.push('[' + (i + 1) + ':a]volume=' + gain(track.gain) + '[track' + i + ']');
  }
  const subtitles = [];
  if (tracks[0].subtitleId != null) {
    const id = tracks[0].subtitleId;
    if (!/^[a-f0-9]{64}\.srt$/.test(id)) throw new Error('字幕无效');
    args.push('-f', 'srt', '-i', path.join(assetDir, id));
    subtitles.push('-map', (tracks.length + 1) + ':s:0', '-c:s', 'mov_text',
      '-metadata:s:s:0', 'language=zho', '-disposition:s:0', 'default');
  }
  const inputs = filters.map(f => f.slice(f.lastIndexOf('['))).join('');
  const graph = filters.join(';') + ';' + inputs + 'amix=inputs=' + filters.length + ':normalize=0,alimiter=limit=0.95,apad[mix]';
  const output = 'mix_' + randomUUID() + '.mp4';
  const target = path.join(videoDir, output);
  try {
    await encode([...args, '-filter_complex', graph, '-map', '0:v:0', '-map', '[mix]', ...subtitles,
      '-c:v', 'copy', '-c:a', 'aac', '-ar', '48000', '-ac', '2', '-t', String(info.duration), '-movflags', '+faststart', target]);
    return publicUrl('videos', output);
  } catch {
    await fs.rm(target, { force: true });
    throw new Error('音轨合成失败，请检查素材');
  }
};

module.exports = { ffmpeg, encode, renderClip, stitchVideos, reviewParts, storeAudio, mix };
