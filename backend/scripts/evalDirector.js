// Opt-in real model test. No image, video or speech endpoints are called.
const fs = require('node:fs');
const path = require('node:path');
process.env.LLM_PROVIDER = 'ollama';
const llm = require('../src/services/llmService');
const cases = {
  solo: [
    '阿禾独自推开木门。阿禾抬起提灯。阿禾照亮楼梯。阿禾登上阁楼。',
    '阿禾弯腰系鞋带。阿禾起身。阿禾跨过水洼。阿禾站在路灯下。',
    '阿禾捧起杯子。阿禾吹散热气。阿禾尝了一口茶。阿禾放下杯子。',
  ],
  reverse: [
    '二人在码头见面。只有阿禾，举起车票。只有阿林，点头。二人一起登船。',
    '二人整理书架。只有阿林，举起旧书。只有阿禾，接过旧书。二人一同看书。',
    '二人隔桌对坐。只有阿禾，推过信封。只有阿林，拆开信封。二人相视而笑。',
  ],
  change: [
    '阿禾独自在走廊穿上雨衣。阿禾走进雨中的花园。阿禾返回门廊。阿禾脱掉雨衣。',
    '阿禾在办公室合上笔记本。阿禾在车站等车。阿禾坐在车窗边。阿禾走出新车站。',
    '阿禾在家戴上红帽。阿禾在河边散步。阿禾在树下摘帽。阿禾回家挂好帽子。',
  ],
  product: [
    '空镜，蓝色杯子摆在桌面。仅拍道具，杯沿有一颗水珠。仅拍道具，杯柄上的波纹。空镜，杯子在窗边。',
    '空镜，黑色唱片在转动。仅拍道具，唱针缓缓落下。仅拍道具，光线扫过纹路。空镜，唱片机静止。',
    '空镜，黄铜怀表放在丝绒上。仅拍道具，表盖打开。仅拍道具，秒针在走动。空镜，表盖合上。',
  ],
};
const roles = [
  { name: '阿禾', kind: 'character', assetId: 'fixture-a', traits: '长发，绿色围巾' },
  { name: '阿林', kind: 'character', assetId: 'fixture-b', traits: '短发，蓝色背包' },
];

async function evaluate() {
  const report = { model: llm.getConfiguredTextModel(), results: [] };
  for (const [category, examples] of Object.entries(cases)) {
    if (process.argv[2] && category !== process.argv[2]) continue;
    for (const input of examples) {
      const started = Date.now();
      const test = { category, input };
      try {
        const refs = category === 'reverse' ? roles : roles.slice(0, 1);
        const board = await llm.generatePrompts(input, 4, '写实电影', refs, 20);
        const expected = { solo: '1111', reverse: '2112', change: '1111', product: '0000' }[category];
        test.checks = {
          ordered: board.map(s => s.description).join('') === input,
          duration: board.reduce((n, s) => n + s.duration, 0) === 20,
          cast: board.map(s => s.references.length).join('') === expected && board.every(s =>
            refs.every(r => (s.description.includes('二人') || s.description.includes(r.name)) ===
              s.references.some(ref => ref.name === r.name))),
          // Each change fixture leaves its opening location after the first shot.
          locationChange: category !== 'change' || board[0].mode !== 'flow',
          cuts: board.every((s, i) => s.mode !== 'flow' || (board[i + 1]?.scene === s.scene &&
            s.references.map(r => r.name).join() === board[i + 1].references.map(r => r.name).join())),
        };
        test.board = board;
        test.pass = Object.values(test.checks).every(Boolean);
      } catch (error) {
        test.error = error.message;
        test.pass = false;
      }
      test.elapsedMs = Date.now() - started;
      report.results.push(test);
      fs.writeFileSync(path.join(process.env.STORYGEN_DATA_DIR || path.resolve(__dirname, '../data'),
        'director-eval.json'), JSON.stringify(report, null, 2));
      console.log(category, report.results.length, test.pass ? 'PASS' : 'FAIL', test.elapsedMs);
    }
  }
  if (!report.results.length) throw new Error('Choose solo, reverse, change or product');
  if (report.results.some(test => !test.pass)) process.exitCode = 1;
}

evaluate().catch(error => { console.error(error.message); process.exitCode = 1; });
