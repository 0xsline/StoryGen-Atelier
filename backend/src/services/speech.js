const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const fs = require('node:fs/promises');
const path = require('node:path');
const { fetch } = require('undici');
const { assetDir, publicUrl, hash } = require('./assets');
const { hasKey } = require('./models');
const { ffmpeg, encode, storeAudio } = require('./media');

const run = promisify(execFile);
const rate = 24000;
const voices = {
  macos: ['Tingting', 'Reed', 'Flo', 'Rocko', 'Shelley'].map(name => name + ' (Chinese (China mainland))'),
  minimax: ['News_Anchor', 'Gentleman', 'Warm_Bestie', 'Reliable_Executive', 'Sweet_Lady']
    .map(name => 'Chinese (Mandarin)_' + name),
};
const pending = new Map();

function config() {
  const provider = process.env.TTS_PROVIDER || (process.platform === 'darwin' ? 'macos' : 'off');
  const available = (provider === 'macos' && process.platform === 'darwin') ||
    (provider === 'minimax' && hasKey(process.env.MINIMAX_API_KEY));
  return { provider, available, voices: voices[provider] || [], paid: provider === 'minimax' };
}

function timecode(ms) {
  return new Date(ms).toISOString().slice(11, 23).replace('.', ',');
}

function timeline(shots, options = {}) {
  if (!Array.isArray(shots) || !shots.length || shots.length > 12) throw new Error('请选择 1 至 12 个镜头');
  let offset = 0;
  const assigned = new Map();
  const rows = [];
  for (const [i, shot] of shots.entries()) {
    const seconds = shot.duration;
    if (!Number.isInteger(seconds) || seconds < 4 || seconds > 15) throw new Error('分镜时长无效');
    const text = String(shot.line || '').replace(/\s+/g, ' ').trim();
    const name = String(shot.speaker || 'narrator').trim();
    if (text.length > 120 || name.length > 80 || /[\u0000-\u001f]|\[\[|\]\]/.test(text)) throw new Error('第 ' + (i + 1) + ' 镜的台词格式或长度有误');
    if (text && name !== 'silent') {
      if (!assigned.has(name)) {
        const defaultIndex = name === 'narrator' ? 0 : 1 + [...assigned.keys()].filter(v => v !== 'narrator').length % 4;
        const selected = Object.hasOwn(options, name) ? options[name] : defaultIndex;
        if (!Number.isInteger(selected) || selected < 0 || selected > 4) throw new Error('音色编号无效');
        assigned.set(name, selected);
      }
      rows.push({ i, text, speaker: name, voice: assigned.get(name), start: offset + 180, end: offset + seconds * 1000 - 120 });
    }
    offset += seconds * 1000;
  }
  if (!rows.length) throw new Error('请至少填写一句旁白或对白');
  return { rows, duration: offset };
}

async function miniMax(text, voice, model) {
  const base = process.env.MINIMAX_API_REGION === 'cn_zh' ? 'https://api.minimaxi.com' : 'https://api.minimax.io';
  const res = await fetch(base + '/v1/t2a_v2', {
    method: 'POST', signal: AbortSignal.timeout(120000),
    headers: { Authorization: 'Bearer ' + process.env.MINIMAX_API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, text, stream: false, output_format: 'hex',
      voice_setting: { voice_id: voice, speed: 1 }, audio_setting: { format: 'mp3', sample_rate: rate, channel: 1 } }),
  });
  if (!res.ok) throw new Error('MiniMax 语音请求失败 (' + res.status + ')');
  const json = await res.json();
  if (json.base_resp?.status_code || !json.data?.audio) throw new Error('MiniMax 未返回语音，请检查音色与配额');
  return Buffer.from(json.data.audio, 'hex');
}

async function synthesize(text, voice, provider, folder) {
  const model = provider === 'macos' ? 'say' : process.env.MINIMAX_SPEECH_MODEL || 'speech-2.8-turbo';
  const key = hash(JSON.stringify([model, provider, voice, text]));
  const file = path.join(assetDir, key + '.pcm');
  try { return await fs.readFile(file); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (pending.has(key)) return pending.get(key);
  const work = (async () => {
    const source = path.join(folder, key + (provider === 'macos' ? '.aiff' : '.mp3'));
    if (provider === 'macos') {
      const script = path.join(folder, key + '.txt');
      await fs.writeFile(script, text);
      await run('/usr/bin/say', ['-v', voice, '-o', source, '-f', script], { timeout: 60000 });
    } else {
      await fs.writeFile(source, await miniMax(text, voice, model));
    }
    const local = path.join(folder, key + '.pcm');
    await encode(['-i', source, '-ar', String(rate), '-ac', '1', '-f', 's16le', local]);
    const pcm = await fs.readFile(local);
    if (!pcm.length) throw new Error('音轨为空');
    await fs.rename(local, file);
    return pcm;
  })();
  pending.set(key, work);
  try { return await work; } finally { pending.delete(key); }
}

async function dub(shots, mapping, allowPaid) {
  const { provider, available, paid, voices: catalog } = config();
  if (!available) throw new Error('请在 macOS 上使用本地配音，或配置 MiniMax 语音');
  if (paid && allowPaid !== true) throw new Error('请确认使用付费的 MiniMax 语音服务');
  const { rows, duration } = timeline(shots, mapping);
  const folder = await fs.mkdtemp(path.join(assetDir, '.speech-'));
  try {
    const mix = Buffer.alloc(duration * rate / 1000 * 2);
    const srt = [];
    for (const row of rows) {
      let audio = await synthesize(row.text, catalog[row.voice], provider, folder);
      const limit = (row.end - row.start) * rate / 1000 * 2;
      if (audio.length > limit) {
        const factor = audio.length / limit;
        if (factor > 1.4) throw new Error('第 ' + (row.i + 1) + ' 镜台词过长，请缩短台词或延长镜头');
        await fs.writeFile(path.join(folder, 'voice.pcm'), audio);
        const result = await run(ffmpeg, ['-loglevel', 'error', '-ar', String(rate), '-ac', '1', '-f', 's16le',
          '-i', path.join(folder, 'voice.pcm'), '-af', 'atempo=' + (factor * 1.025), '-f', 's16le', '-'],
          { encoding: 'buffer', maxBuffer: 4 * 1024 * 1024, timeout: 30000 });
        audio = result.stdout;
        if (audio.length > limit) throw new Error('第 ' + (row.i + 1) + ' 镜台词仍然过长，请缩短');
      }
      audio.copy(mix, row.start * rate / 1000 * 2);
      const end = Math.min(row.end, row.start + Math.max(1050, Math.round(audio.length * 500 / rate) + 120));
      srt.push([srt.length + 1, timecode(row.start) + ' --> ' + timecode(end), row.text].join('\n'));
    }
    const raw = path.join(folder, 'track.pcm');
    const wave = path.join(folder, 'track.wav');
    await fs.writeFile(raw, mix);
    await encode(['-f', 's16le', '-ar', String(rate), '-ac', '1', '-i', raw, wave]);
    const id = await storeAudio(await fs.readFile(wave));
    const subtitles = srt.join('\n\n') + '\n';
    const subtitleFile = hash(subtitles) + '.srt';
    await fs.writeFile(path.join(assetDir, subtitleFile), subtitles);
    return { id, url: publicUrl('assets', id), subtitleId: subtitleFile, subtitleUrl: publicUrl('assets', subtitleFile),
      seconds: duration / 1000, provider };
  } finally {
    await fs.rm(folder, { recursive: true, force: true });
  }
}

module.exports = { config, timeline, dub };
