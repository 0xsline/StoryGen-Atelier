const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { adaptDraft, plan, pace, beats, manual } = require('../src/services/director');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'storygen-voice-'));
process.env.STORYGEN_DATA_DIR = tmp;
const speech = require('../src/services/speech');
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const roles = [
  { name: '小橙', kind: 'character', assetId: 'a' },
  { name: '小蓝', kind: 'character', assetId: 'b' },
  { name: '灯塔', kind: 'scene', assetId: 'c' },
];
const shot = {
  scene: '1', scale: 'medium', slots: ['S1', 'S2', 'S3'], camera: 'push',
  speaker: 'narrator', line: '有一封信。', mode: 'flow', duration: 6,
};

test('one event per sentence anchors story order, sole appearances, direction and final cut', () => {
  const events = beats('二人收到信。小橙把信交给小蓝。只剩小蓝。二人一起看海。', 4);
  const shots = [shot, { ...shot, speaker: 'S2', line: '小蓝把信交给小橙。' }, shot, { ...shot, slots: ['S1'] }];
  const story = plan(adaptDraft({ shots }, 4, roles, events), 20);
  assert.deepEqual(story.map(s => s.description), events);
  assert.deepEqual(story.map(s => s.references.filter(r => r.kind === 'character').length), [2, 2, 1, 2]);
  assert.deepEqual(story[2].references, roles.slice(1));
  assert.deepEqual(story.map(s => s.mode), ['flow', 'cut', 'cut', 'cut']);
  assert.equal(story[1].line, '小橙把信交给小蓝。');
  assert.equal(story[1].speaker, 'narrator');
  assert.equal(story.reduce((n, s) => n + s.duration, 0), 20);
  assert.match(story[1].cutReason, /人物/);
});

test('scene or scale jumps cannot interpolate, and a requested edit must fit 4/6/8 second slots', () => {
  const board = [shot, { ...shot, scale: 'wide' }, { ...shot, scale: 'detail' }, { ...shot, scene: '2' }];
  const planned = plan(board);
  assert.match(planned[1].cutReason, /景别/);
  assert.match(planned[2].cutReason, /场次/);
  for (let n = 2; n <= 12; n++) {
    const shots = Array(n).fill(shot);
    for (let t = n * 4; t <= n * 8; t += 2) {
      const values = pace(shots, t);
      assert.equal(values.reduce((a, b) => a + b), t);
      assert.ok(values.every(v => [4, 6, 8].includes(v)));
    }
    assert.throws(() => pace(shots, 4 * n + 1));
    assert.throws(() => pace(shots, 8 * n + 2));
  }
});

test('reject invented references, absent speakers and scene references used as speakers', () => {
  const check = changes => adaptDraft({ shots: [{ ...shot, ...changes }] }, 1, roles, ['小橙独自看海。']);
  assert.throws(() => check({ slots: ['S9'] }), /编号/);
  assert.throws(() => check({ speaker: 'S2' }), /出镜/);
  assert.throws(() => check({ speaker: 'S3' }), /角色/);
  assert.equal(check({ speaker: 'S1' })[0].speaker, '小橙');
  assert.equal(check({ speaker: 'silent' })[0].line, '');
});

test('manual and AI-assisted scripts preserve authored lines without adding them to visual prompts', () => {
  const script = '小蓝抬头｜小蓝｜是星星！\n二人望向大海|无台词|';
  const events = beats(script, 2);
  const outputs = [manual(script, 2, roles, 8), adaptDraft({ shots: [shot, shot] }, 2, roles, events)];
  for (const rows of outputs) {
    assert.equal(rows[0].line, '是星星！');
    assert.equal(rows[0].speaker, '小蓝');
    assert.doesNotMatch(rows[0].prompt + rows[0].motion, /星星/);
    assert.equal(rows[1].speaker, 'silent');
    assert.equal(rows[1].line, '');
  }
  assert.throws(() => manual(script, 4, roles, 20), /行数/);
  assert.deepEqual(beats('一个简短故事。', 5), []);
});

test('speech uses stable voices, silent gaps and bounded durations', () => {
  const rows = ['narrator', '小蓝', 'silent', '小橙', '小蓝'].map(speaker =>
    ({ line: '你好', duration: 4, speaker }));
  const timeline = speech.timeline(rows, { 小橙: 4 });
  assert.equal(timeline.duration, 20000);
  assert.deepEqual(timeline.rows.map(r => r.voice), [0, 1, 4, 1]);
  assert.deepEqual(timeline.rows.map(r => r.start), [180, 4180, 12180, 16180]);
  assert.throws(() => speech.timeline([{ ...rows[0], duration: -1 }]));
  assert.throws(() => speech.timeline([{ ...rows[0], line: '[[rate 600]]' }]));
  assert.throws(() => speech.timeline(rows, { 小蓝: 9 }));
  assert.throws(() => speech.timeline([rows[2]]));
});

test('disabled or unconfirmed paid speech is rejected before synthesis', async () => {
  process.env.TTS_PROVIDER = 'off';
  await assert.rejects(speech.dub([shot]), /macOS/);
  process.env.TTS_PROVIDER = 'minimax';
  process.env.MINIMAX_API_KEY = 'mock';
  await assert.rejects(speech.dub([shot], {}, false), /付费/);
  await assert.rejects(speech.dub([shot], {}, 'true'), /付费/);
});

test('transition cues in the script override a stale scene label without breaking continuous action', () => {
  const scenes = ['阿禾在走廊穿上雨衣。', '阿禾扣好纽扣。', '阿禾走进雨中的花园。', '次日，她看着窗外。'];
  const board = plan(scenes.map(description => ({ ...shot, scene: '走廊·晨', description })));
  assert.deepEqual(board.map(s => s.mode), ['flow', 'cut', 'cut', 'cut']);
  assert.match(board[1].cutReason, /地点或时间/);
  const change = plan([{ ...shot, scene: '办公室·午', description: '他在办公室看手表。' },
    { ...shot, scene: '办公室·午', description: '他在车站等车。' }]);
  assert.equal(change[0].mode, 'cut');
});

test('explicit empty frames drop invented on-screen dialogue but retain an authored voiceover', () => {
  const shots = [shot, shot].map(s => ({ ...s, speaker: 'S1', line: '我在这里' }));
  const board = adaptDraft({ shots }, 2, roles, ['空镜，唱片机。', '仅拍道具，唱针落下。｜旁白｜音乐响起。']);
  assert.deepEqual(board.map(s => s.speaker), ['silent', 'narrator']);
  assert.deepEqual(board.map(s => s.line), ['', '音乐响起。']);
  assert.ok(board.every(s => s.references.length === 1 && s.references[0].kind === 'scene'));
});
