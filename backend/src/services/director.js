const { validText, durations, modes } = require('./shotSchema');

// S1–S4 are production slots, independent of asset filenames and model-generated names.
const scales = ['wide', 'medium', 'close', 'detail'];
const slot = i => 'S' + (i + 1);
const label = ref => ref.name || ref.kind;

const cameras = {
  still: 'Hold a steady composition', push: 'Dolly slowly toward the subject',
  pull: 'Pull back to reveal the surroundings', pan: 'Pan gently with the action',
  focus: 'Shift focus from foreground to subject',
};

// A script with one beat per shot has an authoritative order. Never let a small model
// omit, combine or invent events when the author already supplied that structure.
function beats(sentence, count) {
  const lines = sentence.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  if (lines.length === count) return lines;
  const parts = sentence.split(/(?<=[。！？])\s*|(?<=[.!?])\s+/u).map(s => s.trim()).filter(Boolean);
  return parts.length === count ? parts : [];
}

// The optional suffix is authoritative, and must never leak into image/video prompts.
function parseBeat(raw) {
  const match = raw?.match(/^(.+?)\s*[|｜]\s*([^|｜]{1,80}?)\s*[|｜]\s*(.*)$/u);
  if (!match) return { beat: raw };
  const name = match[2].trim();
  const speaker = name === '旁白' ? 'narrator' : name === '无台词' ? 'silent' : name;
  const line = speaker === 'silent' ? '' : match[3].trim();
  if (!speaker || !match[1].trim() || line.length > 120) throw new Error('请检查镜头描述、说话人和台词长度');
  return { beat: match[1].trim(), speaker, line };
}

const emptyFrame = beat => /空镜|无人物|无人出镜|仅拍道具|no characters/i.test(beat);

function castFor(beat, refs, ids) {
  const roles = refs.map((r, i) => ({ ...r, id: slot(i) })).filter(r => r.kind === 'character');
  const background = ids.filter(id => !roles.some(r => r.id === id));
  if (emptyFrame(beat)) return background;
  const named = roles.filter(r => r.name && beat.includes(r.name));
  const solo = /独自|独处|单独|只剩|只有|仅有|单人|alone\b/i.test(beat);
  const pair = roles.length === 2 && /二人|两人|两位|他们一起|她们一起|both\b/i.test(beat);
  const fixed = solo && named.length === 1 ? named : pair ? roles : [];
  if (fixed.length) return [...background, ...fixed.map(r => r.id)];
  return [...new Set([...ids, ...named.map(r => r.id)])];
}

function directSchema(count, refs, anchored = false) {
  const ids = refs.map((_, i) => slot(i));
  const characters = ids.filter((_, i) => refs[i].kind === 'character');
  const fields = {
    scene: { type: 'string', description: '当前镜头所在的地点与时段。同场逐字复用，地点或时间变化时必须改名。' },
    scale: { type: 'string', enum: scales },
    ...(anchored ? { camera: { type: 'string', enum: Object.keys(cameras) } } :
      { description: { type: 'string' }, prompt: { type: 'string' }, motion: { type: 'string' } }),
    duration: { type: 'integer', enum: durations }, mode: { type: 'string', enum: modes },
    speaker: { type: 'string', enum: ['narrator', ...characters, 'silent'] },
    line: { type: 'string' },
  };
  if (ids.length) fields.slots = { type: 'array', items: { type: 'string', enum: ids }, maxItems: ids.length };
  return { type: 'object', required: ['shots'], properties: {
    shots: { type: 'array', minItems: count, maxItems: count,
      items: { type: 'object', properties: fields, required: Object.keys(fields), additionalProperties: false } },
  }, additionalProperties: false };
}

function instructions(sentence, count, style, refs, events = []) {
  const cast = refs.map((ref, i) => [slot(i), ref.kind, label(ref), ref.traits].filter(Boolean).join(' / '));
  return [
    '你是分镜导演。将用户故事写成准确的 ' + count + ' 个镜头，返回 JSON 对象 {"shots":[...]}，严格按叙事顺序。',
    events.length ? '不得改写或合并，逐条规划以下镜头：' + events.map((e, i) => (i + 1) + '. ' + e).join('\n') : '故事：' + sentence, '视觉风格：' + style, '可用素材：' + (cast.join('；') || '无'),
    '仅创作虚构、适合全年龄的安全故事。人物仅限虚构成年人。保持衣着、体型、道具归属、动作方向，避免私密信息。',
    'scene 只写当前画面所在地点与时段，例如“书房·夜”，同场必须逐字复用，地点或时段变化必须改名。不得用编号或动作代替场景；scale 是 wide/medium/close/detail。',
    events.length ? 'camera 从 still 固定、push 推近、pull 拉远、pan 横摇、focus 转焦中选择。' :
    'description 为具体中文动作。prompt 是独立的英文静帧构图描述，写明主体、左右位置和道具去向。motion 是该镜英文运镜、动作和环境音，禁止多余语音。',
    'duration 为 4/6/8 秒。mode 从当前镜头往下一镜看：同场连续动作 flow，反打、跳时、换场 cut，刻意静止 hold。最后一镜用 cut 或 hold。',
    '只选确实在画面中的素材槽位 slots。指定独处时不能引入其他人。不要把角色的外形、配饰和台词互换。',
    'speaker 选 narrator 旁白、出镜角色槽位或 silent。line 是该人真实会说的一句中文，每秒最多 3 个字，不要人名前缀、括号或镜头说明。silent 留空。',
    '台词要有角色视角。示例：动作“阿禾打开窗，发现天亮了。”可写“天亮了，我们走吧！”；禁止复制动作句。没有台词时选 silent。切勿用场次编号代替素材编号。',
    '每镜都要有不同画面，保留原故事的事件因果、结局和台词，不要复述规则。只输出符合以下约束的 JSON。',
    JSON.stringify(directSchema(count, refs, !!events.length)),
  ].join('\n');
}

function adaptDraft(output, count, refs, events = []) {
  const shots = output?.shots;
  if (!Array.isArray(shots) || shots.length !== count) throw new Error('应有 ' + count + ' 个镜头');
  return shots.map((shot, i) => {
    if (!validText(shot?.scene) || !scales.includes(shot.scale) || !durations.includes(shot.duration)) throw new Error('请补充场次与景别');
    let ids = shot.slots ?? [];
    if (!Array.isArray(ids) || ids.some(id => !refs.some((_, n) => slot(n) === id))) {
      throw new Error('存在未定义的素材编号');
    }
    const { beat, speaker, line: scriptedLine } = parseBeat(events[i]);
    let visual = {};
    if (beat) {
      ids = castFor(beat, refs, ids);
      if (!Object.hasOwn(cameras, shot.camera)) throw new Error('运镜选项无效');
      visual = {
        description: beat, prompt: shot.scale + ' shot. ' + beat,
        motion: cameras[shot.camera] + '. ' + beat + ' Natural ambient sound only, no speech.',
      };
    }
    const selected = refs.filter((_, n) => ids.includes(slot(n)));
    if (speaker) {
      return { ...shot, ...visual, shot: i + 1, shotStory: beat, references: selected, speaker, line: scriptedLine };
    }
    const speakerIndex = refs.findIndex((_, n) => slot(n) === shot.speaker);
    // A product-only shot cannot have on-screen character dialogue. Keep authored
    // voiceovers (handled above), but drop invented dialogue instead of retrying the board.
    if (beat && emptyFrame(beat) && speakerIndex >= 0 && refs[speakerIndex].kind === 'character') {
      return { ...shot, ...visual, shot: i + 1, shotStory: beat, references: selected, speaker: 'silent', line: '' };
    }
    if (!['narrator', 'silent'].includes(shot.speaker) &&
      (speakerIndex < 0 || refs[speakerIndex].kind !== 'character' || !ids.includes(shot.speaker))) {
      throw new Error('第 ' + (i + 1) + ' 镜说话人必须出镜且为角色，画外音用 narrator');
    }
    if (shot.speaker !== 'silent' && (!validText(shot.line) || shot.line.length > 80))
      throw new Error('请提供简短台词');
    const line = shot.speaker === 'silent' ? '' : shot.line.trim();
    const action = beat || shot.description;
    if (!validText(action)) throw new Error('缺少画面描述');
    const repeat = line && line.replace(/[。！？.?!]/g, '') === action.replace(/[。！？.?!]/g, '');
    const shared = selected.filter(r => r.kind === 'character' && line.includes(r.name) && action.includes(r.name));
    // Small models sometimes swap the giver and recipient when paraphrasing the action.
    const reversed = shared.some(a => shared.some(b =>
      action.indexOf(a.name) < action.indexOf(b.name) && line.indexOf(a.name) > line.indexOf(b.name)));
    if (reversed && /把|递|交给|送给|还给|传给/.test(action)) {
      return { ...shot, ...visual, shot: i + 1, shotStory: action, references: selected,
        speaker: 'narrator', line: action };
    }
    // An action repeated verbatim in first-person dialogue sounds like a stage direction.
    const narrate = speakerIndex >= 0 && (repeat || line.startsWith(refs[speakerIndex].name));
    const stageDirection = repeat && /镜头|画面中|特写|转场/.test(line);
    return {
      ...shot, ...visual, shot: i + 1, shotStory: beat || shot.description, references: selected,
      speaker: stageDirection ? 'silent' : narrate ? 'narrator' :
        speakerIndex < 0 ? shot.speaker : refs[speakerIndex].name,
      line: stageDirection ? '' : line,
    };
  });
}

// Distribute a requested running time in two-second steps, preferring the most under-budget shot.
function pace(shots, target) {
  if (target === undefined || target === null) return shots.map(s => s.duration);
  if (!Number.isInteger(target) || target % 2 || target < shots.length * 4 || target > shots.length * 8)
    throw new Error('目标时长应为每镜 4–8 秒范围内的偶数');
  const result = shots.map(() => 4);
  for (let left = target - shots.length * 4; left > 0; left -= 2) {
    const priority = shots.map((shot, i) => result[i] === 8 ? -Infinity :
      Math.max(shot.duration, (shot.line || '').length / 3) - result[i]);
    result[priority.indexOf(Math.max(...priority))] += 2;
  }
  return result;
}

const sameCast = (a, b) => {
  const ids = shot => (shot.references || []).filter(ref => ref.kind === 'character')
    .map(ref => ref.assetId).sort().join(',');
  return ids(a) === ids(b);
};

// Models sometimes repeat a scene label one shot past a doorway or a time jump.
function hasTransitionCue(from, to) {
  const action = to.description || '';
  if (/转场|切到|切至|第二天|次日|多年后|与此同时|走进|步入|走出|离开|返回|来到|抵达|回到|\b(?:next day|years later|cut to|enters|exits|arrives at)\b/i.test(action)) return true;
  const place = from.scene?.split('·')[0]?.trim();
  return Boolean(place && from.description?.includes(place) && !action.includes(place) &&
    /(?:在|位于|身处)[^，。！？\s]+/.test(action));
}

function plan(shots, target) {
  const seconds = pace(shots, target);
  return shots.map((shot, i) => {
    const next = shots[i + 1];
    let reason;
    if (shot.mode === 'flow') {
      if (!next) reason = '片尾独立收束';
      else if (next.scene !== shot.scene) reason = '场次变化，避免跨场插帧';
      else if (hasTransitionCue(shot, next)) reason = '脚本提示地点或时间变化，保留切镜';
      else if (!sameCast(shot, next)) reason = '出镜人物变化，避免角色变形';
      else if (Math.abs(scales.indexOf(shot.scale) - scales.indexOf(next.scale)) >= 2)
        reason = '景别跨度较大，改用切镜';
    }
    return { ...shot, duration: seconds[i], ...(reason ? { mode: 'cut', cutReason: reason } : {}) };
  });
}


function manual(sentence, count, refs, target) {
  const events = beats(sentence, count);
  if (!events.length) throw new Error('请为每个镜头写一行，行数应与分镜数量一致');
  const shots = events.map((event, i) => {
    const { beat, speaker, line } = parseBeat(event);
    const ids = castFor(beat, refs, refs.flatMap((ref, n) => ref.kind === 'character' ? [] : [slot(n)]));
    return {
      shot: i + 1, scene: '1', scale: i === 0 ? 'wide' : 'medium', description: beat, shotStory: beat,
      motion: '', mode: 'hold', duration: 6, prompt: beat, speaker: speaker || 'narrator', line: line ?? beat,
      references: refs.filter((_, n) => ids.includes(slot(n))),
    };
  });
  return plan(shots, target);
}

module.exports = { directSchema, instructions, adaptDraft, plan, pace, beats, manual };
