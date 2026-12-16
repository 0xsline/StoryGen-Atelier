const modes = ['flow', 'cut', 'hold'];
const durations = [4, 6, 8];
const text = { type: 'string' };
const transitionSchema = {
  type: 'object',
  properties: { transition_prompt: text, duration: { type: 'integer', enum: durations } },
  required: ['transition_prompt', 'duration'],
};
function validText(value) {
  return typeof value === 'string' && Boolean(value.trim());
}

function validateShots(shots, count) {
  if (!Array.isArray(shots) || shots.length !== count) throw new Error('分镜数量应为 ' + count);
  const prompts = new Set();
  return shots.map((item, i) => {
    if (!item || item.shot !== i + 1 || !durations.includes(item.duration)
        || !['prompt', 'description', 'shotStory', 'motion'].every(k => validText(item[k]))
        || !modes.includes(item.mode) || (i === count - 1 && item.mode === 'flow')) {
      throw new Error('第 ' + (i + 1) + ' 镜的序号、时长、动作或剪辑方式有误');
    }
    const key = item.prompt.trim().replace(/\s+/g, ' ').toLowerCase();
    if (prompts.has(key)) throw new Error('第 ' + (i + 1) + ' 镜重复');
    prompts.add(key);
    const { shot, prompt, duration, description, shotStory, mode, motion, heroSubject } = item;
    return { shot, prompt, duration, description, shotStory, mode, motion,
      ...(i === 0 && validText(heroSubject) ? { heroSubject } : {}) };
  });
}

module.exports = { transitionSchema, validateShots, durations, modes, validText };
