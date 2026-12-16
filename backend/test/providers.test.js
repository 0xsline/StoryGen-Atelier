const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { GoogleAuth } = require('google-auth-library');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'storygen-provider-'));
for (const key of Object.keys(process.env)) {
  if (/^(MINIMAX_|GEMINI_|VERTEX_|LLM_|IMAGE_|VIDEO_|COMFYUI_)/.test(key)) delete process.env[key];
}
process.env.STORYGEN_DATA_DIR = temp;
const { storeImage } = require('../src/services/assets');
const bytes = fs.readFileSync(path.join(__dirname, '../../frontend/public/images/shot1.jpg'));
const first = storeImage(bytes);
const last = storeImage(fs.readFileSync(path.join(__dirname, '../../frontend/public/images/shot2.jpg')));
const frame = { ...first, kind: 'character' };
const requests = [];
let respond;
const undici = require('undici');
const original = undici.fetch;
undici.fetch = async (url, options) => {
  requests.push(String(url));
  if (!respond) throw Error('Unexpected provider call');
  return respond(String(url), options);
};
const models = require('../src/services/models');
let generate;
const originalGemini = models.gemini;
models.gemini = (...args) => generate(...args);
const images = require('../src/services/imageGenService');
const providers = require('../src/services/videoProviders');
const llm = require('../src/services/llmService');
after(() => {
  fs.rmSync(temp, { recursive: true, force: true });
  undici.fetch = original;
  models.gemini = originalGemini;
});

test('Vertex create and poll use the same configured endpoint and operation name', async t => {
  process.env.VERTEX_PROJECT_ID = 'test';
  process.env.VERTEX_VEO_MODEL = 'veo-3.1-fast-generate-001';
  process.env.VERTEX_VEO_MODEL_ID = 'old';
  t.mock.method(GoogleAuth.prototype, 'getClient', async () => ({ getAccessToken: async () => 'mock' }));
  const plan = { ...providers.settings(), first, last, duration: 4, prompt: 'Pan' };
  respond = (url, opts) => {
    const body = JSON.parse(opts.body);
    assert.ok(url.includes('/models/veo-3.1-fast-generate-001:'));
    if (url.endsWith(':predictLongRunning')) {
      assert.equal(body.instances[0].lastFrame.mimeType, 'image/jpeg');
      return Response.json({ name: 'operation' });
    }
    assert.ok(url.endsWith(':fetchPredictOperation'));
    assert.equal(body.operationName, 'operation');
    return Response.json({ done: true, response: { videos: [{ bytesBase64Encoded: 'aGk=' }] } });
  };
  const op = await providers.submit(plan);
  const buffer = await providers.download(plan, op);
  assert.equal(buffer.toString(), 'hi');
  assert.equal(requests.length, 2);
});

test('Gemini structured draft repairs a short response once and excludes invented asset URLs', async () => {
  process.env.GEMINI_API_KEY = 'mock';
  let attempts = 0;
  generate = async (model, parts, config) => {
    assert.equal(model, 'gemini-3.8-flash');
    assert.equal(config.responseJsonSchema.properties.shots.minItems, 2);
    attempts++;
    const item = { shot: 1, duration: 4, description: '起', shotStory: '起', prompt: 'A', motion: 'pan',
      mode: 'flow', imageUrl: 'untrusted' };
    return { text: JSON.stringify(attempts === 1 ? [item] : [item, { ...item, prompt: 'B', shot: 2, mode: 'cut' }]) };
  };
  const board = await llm.generatePrompts('test', 2);
  assert.equal(board.length, 2);
  assert.equal(attempts, 2);
  assert.equal(board[0].imageUrl, undefined);
});

test('Gemini uses real MIME for multiple references and skips thinking parts', async () => {
  process.env.GEMINI_API_KEY = 'mock';
  process.env.IMAGE_PROVIDER = 'gemini';
  generate = async (model, parts, config) => {
    assert.equal(model, 'gemini-3-pro-image');
    assert.equal(config.imageConfig.aspectRatio, '16:9');
    assert.equal(parts.length, 3);
    assert.equal(parts[1].inlineData.mimeType, 'image/jpeg');
    return { candidates: [{ content: { parts: [
      { thought: true, inlineData: { data: 'fake' } }, { inlineData: { data: bytes.toString('base64') } },
    ] } }] };
  };
  assert.deepEqual(await images.generateImage({ prompt: 'test', references: [frame, last] }), first);
});

test('MiniMax character, multi-image edit, and H3 video references use separate request shapes', async () => {
  process.env.MINIMAX_API_KEY = 'mock';
  process.env.IMAGE_PROVIDER = 'minimax';
  process.env.VIDEO_PROVIDER = 'minimax';
  respond = (url, opts) => {
    const body = JSON.parse(opts.body);
    if (url.endsWith('/image_generation')) {
      assert.ok(body.subject_reference[0].image_file.startsWith('data:image/jpeg;base64,'));
      return Response.json({ data: { image_base64: [bytes.toString('base64')] } });
    }
    if (url.endsWith('/images/edits')) {
      assert.equal(body.images.length, 2);
      return Response.json({ data: [{ b64_json: bytes.toString('base64') }] });
    }
    assert.ok(url.endsWith('/video_generation'));
    assert.deepEqual(body.content.slice(1).map(i => i.role), ['reference_image', 'reference_image']);
    return Response.json({ task_id: 'task' });
  };
  assert.deepEqual(await images.generateImage({ prompt: 'test', references: [frame] }), first);
  assert.throws(() => images.referencesFor([first, last]), /image-01/);
  process.env.MINIMAX_IMAGE_MODEL = 'MiniMax-H3-Image';
  assert.deepEqual(await images.generateImage({ prompt: 'test', references: [first, last] }), first);
  const task = await providers.submit({ ...providers.settings(), first, references: [last], mode: 'reference',
    prompt: 'Pan', duration: 4 });
  assert.equal(task, 'task');
});

test('ComfyUI passes prompt, integer seed and uploaded filename to the configured API graph', async () => {
  process.env.IMAGE_PROVIDER = 'comfyui';
  process.env.COMFYUI_WORKFLOW = path.join(temp, 'workflow.json');
  fs.writeFileSync(process.env.COMFYUI_WORKFLOW, JSON.stringify({
    1: { inputs: { text: '{{prompt}}', seed: '{{seed}}', image: '{{image1}}' } },
  }));
  respond = (url, opts) => {
    if (url.endsWith('/upload/image')) {
      assert.equal(opts.body.get('image').type, 'image/jpeg');
      return Response.json({ name: 'a.jpg' });
    }
    if (url.endsWith('/prompt')) {
      const { inputs } = JSON.parse(opts.body).prompt[1];
      assert.equal(inputs.image, 'a.jpg');
      assert.ok(Number.isInteger(inputs.seed));
      assert.ok(inputs.text.includes('a "quoted" story'));
      return Response.json({ prompt_id: 'id' });
    }
    if (url.endsWith('/history/id')) {
      return Response.json({ id: { outputs: { 2: { images: [{ filename: 'result.png', type: 'output' }] } } } });
    }
    assert.ok(url.includes('/view?'));
    return new Response(bytes);
  };
  assert.deepEqual(await images.generateImage({ prompt: 'a "quoted" story', references: [first] }), first);
  await assert.rejects(images.generateImage({ prompt: 'no reference' }), /参考图/);
});

test('local Ollama uses a schema and reconstructs the response from streamed JSON lines', async () => {
  process.env.LLM_PROVIDER = 'ollama';
  process.env.OLLAMA_URL = 'http://127.0.0.1:11434';
  respond = (url, options) => {
    const payload = JSON.parse(options.body);
    assert.ok(url.endsWith('/api/chat'));
    assert.equal(payload.format.properties.shots.maxItems, 2);
    assert.equal(payload.stream, true);
    const shot = { scene: '1', scale: 'medium', camera: 'push', duration: 4, mode: 'flow', speaker: 'silent', line: '' };
    const json = JSON.stringify({ shots: [shot, shot] });
    return new Response([json.slice(0, 40), json.slice(40)].map((content, i) =>
      JSON.stringify({ message: { content }, done: i === 1 })).join('\n') + '\n');
  };
  const result = await llm.generatePrompts('出发。到达。', 2);
  assert.deepEqual(result.map(s => s.mode), ['flow', 'cut']);
  assert.equal(result[1].description, '到达。');
});

test('confirmed cloud voice uses the selected speaker and reuses repeated audio across shots', async () => {
  const { execFileSync } = require('node:child_process');
  const { ffmpeg } = require('../src/services/media');
  const speech = require('../src/services/speech');
  process.env.TTS_PROVIDER = 'minimax';
  process.env.MINIMAX_API_KEY = 'mock';
  const audio = execFileSync(ffmpeg, ['-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=duration=0.5', '-f', 'mp3', '-']);
  let calls = 0;
  respond = (url, options) => {
    calls++;
    assert.ok(url.endsWith('/v1/t2a_v2'));
    const req = JSON.parse(options.body);
    assert.equal(req.voice_setting.voice_id, speech.config().voices[2]);
    assert.equal(req.text, '晚上好');
    return Response.json({ base_resp: { status_code: 0 }, data: { audio: audio.toString('hex') } });
  };
  const shot = { duration: 4, line: '晚上好', speaker: '灯塔' };
  const output = await speech.dub([shot, shot], { 灯塔: 2 }, true);
  assert.equal(calls, 1);
  assert.equal(output.seconds, 8);
  assert.match(output.id, /\.wav$/);
  const subtitles = fs.readFileSync(path.join(temp, 'assets', output.subtitleId), 'utf8');
  assert.match(subtitles, /00:00:04,180/);
  assert.equal(subtitles.match(/晚上好/g).length, 2);
});
