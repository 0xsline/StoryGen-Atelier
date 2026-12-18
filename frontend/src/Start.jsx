import React, { useState } from 'react';
import { Button, Group, Modal, NumberInput, Select, Skeleton, TextInput } from '@mantine/core';
import { uploadImage } from './api';
import { References, ready } from './Studio';
import { Icon, Tool, clock, durationOf, pad } from './Controls';

const example = [
  ['窗前的来信', '两个机器人在灯塔收到一封信。', 'narrator', '那天，灯塔收到了一封没有地址的信。', 'wide', 4],
  ['交给你', '小橙把信递给小蓝。', '小橙', '小蓝，你来拆吧。说不定，是星星寄来的呢。', 'medium', 6],
  ['信纸上的星光', '只有小蓝出镜，打开信纸看见一颗发光的星。', '小蓝', '小橙，快看！真的是一颗星星！', 'close', 6],
  ['回信', '两个机器人望向窗外的星星。', 'narrator', '原来，夜空也会给守灯人回信。', 'wide', 4],
];
const lighthouse = {
  title: '灯塔来信', style: '电影感手工微缩模型，旧黄铜与搪瓷，深蓝暮色，温暖灯光，16:9',
  storyboard: example.map(([description, prompt, speaker, line, scale, duration], i) => ({
    shot: i + 1, description, prompt, speaker, line, scale, duration, shotStory: prompt,
    scene: '灯塔', mode: 'hold', imageUrl: '/lighthouse/' + pad(i + 1) + '.webp', status: 'ready',
  })),
};
const landscape = {
  title: '山海之间',
  storyboard: ['城市仰角', '山间星轨', '破晓的海面', '湖边远眺'].map((description, i) => ({
    shot: i + 1, description, prompt: description, shotStory: description, line: '', speaker: 'silent', scale: 'wide', imageUrl: '/images/shot' + (i + 1) + '.jpg', duration: 6,
  })),
};

export async function exampleBoard(sample) {
  const storyboard = [];
  const uploads = new Map();
  for (const shot of sample.storyboard) {
    if (!uploads.has(shot.imageUrl)) {
      const response = await fetch(shot.imageUrl);
      if (!response.ok) throw new Error('示例图片读取失败，请刷新后重试');
      uploads.set(shot.imageUrl, await uploadImage(await response.blob()));
    }
    storyboard.push({ ...shot, ...uploads.get(shot.imageUrl), status: 'ready', mode: 'hold' });
  }
  if (sample === lighthouse) {
    const refs = [
      { name: '小橙', kind: 'character', traits: '仅取左侧高个子橙色机器人，双眼、白珠天线、绿围巾。' },
      { name: '小蓝', kind: 'character', traits: '蓝绿色方头机器人，单个琥珀镜头、圆铜耳。' },
    ].map((ref, i) => {
      const { assetId, imageUrl } = storyboard[i * 2];
      return { ...ref, assetId, imageUrl };
    });
    storyboard.forEach((shot, i) => { shot.references = i === 2 ? refs.slice(1) : refs; });
  }
  return { ...sample, storyboard };
}

function Feature({ story, sample, useTemplate, onOpen, onRemove, onPreview, busy }) {
  const [active, setActive] = useState(0);
  const shots = story.storyboard;
  const index = Math.min(active, shots.length - 1);
  const shot = shots[index];
  const playable = shots.every(ready);
  return <section className="feature" aria-label={sample ? '示例预览' : '最近项目'}>
    <div className="row heading-row">
      <h2>{sample ? '示例预览' : '最近项目'}</h2>
      {!sample && <Tool icon="trash" label={'删除项目 ' + story.title} disabled={busy} onClick={() => onRemove(story)} />}
    </div>
    <div className="cover">
      {ready(shot) ? <img src={shot.imageUrl} alt={shot.description || '项目封面'} /> :
        <div className="placeholder"><Icon name="photo" size={32} />待添加画面</div>}
      <div className="cover-footer">
        {playable && <Tool icon="play" label="预演项目" onClick={() => onPreview(shots)}>预演</Tool>}
        <span>{pad(index + 1)} / {pad(shots.length)}</span>
      </div>
    </div>
    <div className="cover-strip" aria-label="选择预览镜头">
      {shots.map((s, i) => <button type="button" key={i} aria-label={'预览镜头 ' + (i + 1)} aria-pressed={i === index}
        onClick={() => setActive(i)}>{ready(s) ? <img src={s.imageUrl} alt="" /> : pad(i + 1)}</button>)}
    </div>
    <div className="row feature-footer">
      <div className="shrink">
        <h3 title={story.title}>{story.title}</h3>
        <div className="metadata">{shots.length} 镜 · {clock(durationOf(shots))}
          {story.videos?.length ? ' · ' + story.videos.length + ' 版成片' : ''}</div>
      </div>
      {(!sample || useTemplate) && <button type="button" className="secondary continue" disabled={busy} onClick={() => onOpen(story, index)}>
        {sample ? '使用示例' : '继续编辑'} <Icon name="next" size={16} /></button>}
    </div>
  </section>;
}

export default function Start({ config, configFailed, stories, galleryLoading, busy, loading, onCreate, onOpen, onRemove,
  onPreview, onSample, library, single, referenceLimit, presets, draft, setDraft }) {
  const [uploading, setUploading] = useState(false);
  const [allOpen, setAllOpen] = useState(false);
  const [search, setSearch] = useState('');
  const update = changes => setDraft(prev => ({ ...prev, ...changes }));
  const { source, mode, count, target, style, custom, refs, planOnly, sample } = draft;
  const manual = mode === 'manual';
  const demo = mode === 'sample';
  const lines = source.split(/\r?\n/).filter(s => s.trim()).length;
  const n = manual ? lines : count;
  const validCount = n >= 2 && n <= 12;
  const selected = sample === 'landscape' ? landscape : lighthouse;
  const { sampleCount, sampleDuration } = draft;
  const customSample = demo && selected === landscape;
  const sampleValid = !customSample || (sampleCount >= 2 && sampleCount <= 12);
  const template = customSample && sampleValid ? {
    ...landscape,
    storyboard: Array.from({ length: sampleCount }, (_, i) => ({
      ...landscape.storyboard[i % landscape.storyboard.length], shot: i + 1, duration: Number(sampleDuration),
    })),
  } : selected;
  const recent = !demo && stories[0];
  const featured = recent || template;
  const error = manual && source.trim() && !validCount ? '请写 2 至 12 行，每行对应一个镜头。' : '';
  const submit = event => {
    event.preventDefault();
    if (busy || uploading || !config) return;
    if (demo) return sampleValid && onSample(template);
    if (validCount && source.trim()) onCreate(n);
  };
  const fill = () => update({ source: manual ? example.map(([, beat, name, line]) =>
    beat + '｜' + (name === 'narrator' ? '旁白' : name) + '｜' + line).join('\n') : '小橙和小蓝在灯塔里收到一封来自星星的信。', target: '' });
  const selectedStyle = presets.find(p => p.value === style);
  const modes = config?.demo ? [] : [['ai', 'AI 分镜']];
  modes.push(['manual', '手写分镜'], ['sample', '示例项目']);
  return <>
    <div className="launch" data-empty={!source.trim() && !demo}>
      <section className="composer">
        {recent && <button type="button" className="quick-open" disabled={busy || !config}
          onClick={() => onOpen(recent)} aria-label={'打开最近项目 ' + recent.title}>
          {ready(recent.storyboard[0]) ? <img src={recent.storyboard[0].imageUrl} alt="" /> : <Icon name="film" />}
          <span><small>最近项目 · {recent.storyboard.length} 镜</small><strong>{recent.title}</strong></span>
          <span>继续编辑<Icon name="next" size={16} /></span>
        </button>}
        <div className="row heading-row">
          <h1>新建项目</h1>
          {stories.length > 0 && <Tool icon="folder" onClick={() => setAllOpen(true)} disabled={busy || !config}>项目库 · {stories.length}</Tool>}
        </div>
        {config ? <form onSubmit={submit}>
          <fieldset disabled={busy}>
            <div className="segmented" role="group" aria-label="创作方式">
              {modes.map(([value, label]) => <button type="button" key={value} aria-pressed={mode === value}
                onClick={() => update({ mode: value, target: '' })}>{label}</button>)}
            </div>
            {demo ? <div className="examples">
              {[lighthouse, landscape].map((item, i) => <button type="button" key={item.title} aria-pressed={item === selected}
                onClick={() => update({ sample: i === 0 ? 'lighthouse' : 'landscape' })}>
                <img src={item.storyboard[0].imageUrl} alt="" />
                <span>{item.title}<small>{item === landscape ? '4 张画面 · 可循环' : '4 镜 · ' + clock(durationOf(item.storyboard))}</small></span>
                {item === selected && <Icon name="check" />}
              </button>)}
              {customSample && <div className="form-controls">
                <NumberInput label="镜头数量" allowDecimal={false} min={2} max={12} value={sampleCount}
                  onChange={value => update({ sampleCount: value })} />
                <Select label="单镜时长" value={sampleDuration} allowDeselect={false} disabled={busy}
                  data={['4', '6', '8'].map(value => ({ value, label: value + ' 秒' }))}
                  onChange={value => update({ sampleDuration: value })} />
              </div>}
              <p>从现有画面开始，自由修改镜头、配音和剪辑。示例不会覆盖已保存的项目。</p>
            </div> : <>
              <div className="compose-text">
                <div className="row field-head">
                  <label htmlFor="script">{manual ? '分镜脚本' : '故事描述'}</label>
                  {!source.trim() && <button type="button" className="text-action" onClick={fill}>填入示例</button>}
                  {source.trim() && <span>{manual ? lines + ' 镜' : source.trim().length + ' 字'}</span>}
                </div>
                <textarea id="script" required aria-describedby="script-help" aria-invalid={!!error} rows={6}
                  placeholder={manual ? '每行一个镜头，例如\n雨停了，码头的灯依次亮起。\n女孩撑起透明伞，向远处的船挥手。' :
                    '写下一个故事，或按镜头分行，让 AI 安排景别、运镜与台词。'}
                  value={source} onChange={e => update({ source: e.target.value,
                    ...(manual && e.target.value.split(/\r?\n/).filter(s => s.trim()).length !== lines ? { target: '' } : {}) })} />
                <p id="script-help" className={error ? 'issue' : ''}>
                  {error || (manual ? '每行一镜，支持「画面｜角色｜台词」，可写 2 到 12 镜。' : '每行一镜且行数和镜头数相同时，保留事件顺序。')}
                </p>
              </div>
              <div className="form-controls">
                {manual ? <div className="count-readout">镜头数量<strong>{lines || '自动识别'}{lines ? ' 镜' : ''}</strong></div> :
                  <NumberInput label="镜头数量" allowDecimal={false} min={2} max={12} value={count}
                    onChange={val => update({ count: val, target: '' })} />}
                <Select label="目标总时长" value={target || 'auto'} allowDeselect={false} disabled={busy || !validCount}
                  onChange={val => update({ target: val === 'auto' ? '' : val })}
                  data={[{ value: 'auto', label: '自动分配' }, ...Array.from({ length: validCount ? n * 2 + 1 : 0 },
                    (_, i) => ({ value: String(n * 4 + i * 2), label: (n * 4 + i * 2) + ' 秒' }))]} />
              </div>
              <details className="options">
                <summary><Icon name="settings" />画面风格与参考图
                  <span>{selectedStyle?.label}{refs.length ? ' · ' + refs.length + ' 张' : ''}</span><Icon name="down" size={16} /></summary>
                <div className="option-fields">
                  <Select label="画面风格" data={presets.map(p => ({ value: p.value, label: p.label }))} value={style}
                    allowDeselect={false} disabled={busy} onChange={val => update({ style: val })} />
                  {style === 'custom' && <TextInput label="风格描述" value={custom} onChange={e => update({ custom: e.target.value })} />}
                  <References define onBusy={setUploading} value={refs} onChange={v => update({ refs: v })} library={library} single={single} referenceLimit={referenceLimit} disabled={busy} />
                </div>
              </details>
              {!manual && config.imageAvailable && <label className="inline-check"><input type="checkbox" checked={planOnly}
                onChange={e => update({ planOnly: e.target.checked })} /> 先审剧本，暂不生图</label>}
            </>}
            <div className="submit-row">
              <span className="metadata" role="status">{loading
                ? (demo ? '正在载入示例…' : manual ? '正在创建分镜…' : '正在生成分镜，请保持页面打开…')
                : (manual ? '手写模式 · 本地创建' : demo ? '内置素材 · 无需密钥' : config.text)}</span>
              <Button type="submit" className="primary" size="md" loading={loading}
                disabled={busy || uploading || !sampleValid || (!demo && (!source.trim() || !validCount))} rightSection={<Icon name="next" />}>
                {demo ? '载入示例分镜' : manual ? '创建分镜' : planOnly || !config.imageAvailable ? '生成分镜草稿' : '生成分镜和图片（可能计费）'}
              </Button>
            </div>
          </fieldset>
        </form> : configFailed ? <div className="compose-text">
          <div className="field-head"><label htmlFor="offline-script">分镜脚本</label></div>
          <textarea id="offline-script" rows={6} placeholder="每行一个镜头" aria-describedby="offline-help"
            value={source} onChange={e => update({ source: e.target.value, mode: 'manual', target: '' })} />
          <p id="offline-help">可以先写脚本，重新连接后再创建分镜。文字暂存在当前页面，请勿刷新。</p>
        </div> : <Skeleton h={330} />}
      </section>
      {galleryLoading ? <Skeleton h={400} /> : <Feature key={featured.id || featured.title} story={featured} sample={!featured.id} useTemplate={!demo}
        busy={busy || !config} onOpen={(story, i) => story.id ? onOpen(story, i) : onSample(story, i)} onPreview={onPreview} onRemove={onRemove} />}
    </div>
    <Modal opened={allOpen} title="项目库" onClose={() => setAllOpen(false)} size="lg" centered>
      <TextInput aria-label="搜索项目" placeholder="按项目名搜索" value={search} onChange={e => setSearch(e.target.value)} mb="sm" />
      {stories.filter(s => s.title.toLowerCase().includes(search.trim().toLowerCase())).map(s =>
        <div className="project-entry" key={s.id}>
          <button type="button" className="entry-main" onClick={() => onOpen(s)} disabled={busy}>
            {ready(s.storyboard[0]) ? <img src={s.storyboard[0].imageUrl} alt="" /> : <Icon name="film" />}
            <span>{s.title}<small>{s.shotCount} 镜 · {clock(durationOf(s.storyboard))} · {new Date(s.createdAt).toLocaleDateString()}</small></span>
          </button>
          <Group gap={4}>
            {s.storyboard.every(ready) && <Tool label={'预演 ' + s.title} icon="play" onClick={() => onPreview(s.storyboard)} />}
            <Tool icon="trash" label={'删除项目 ' + s.title} onClick={() => onRemove(s)} disabled={busy} />
          </Group>
        </div>)}
      {!stories.some(s => s.title.toLowerCase().includes(search.trim().toLowerCase())) && <p>没有匹配的项目</p>}
    </Modal>
  </>;
}
