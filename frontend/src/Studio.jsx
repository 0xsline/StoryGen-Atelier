import React, { useEffect, useState } from 'react';
import { Alert, Button, Group, Modal, Select, Stack, Text, Textarea } from '@mantine/core';
import { Icon } from './Controls';
import { uploadImage, reviewApi, mixApi } from './api';

export const scaleLabels = { wide: '全景', medium: '中景', close: '近景', detail: '特写' };
const kinds = { character: '角色', scene: '场景', prop: '道具' };
export const labels = { flow: '首尾帧', cut: '独立镜头', hold: '本地定格', reference: '参考生成' };
export const ready = shot => Boolean(shot?.imageUrl && !shot.imageUrl.includes('placehold.co')
  && (!shot.status || shot.status === 'ready'));

function Upload({ children, onUpload, disabled, onBusy }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const upload = async event => {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    setBusy(true);
    onBusy?.(true);
    setError('');
    try { onUpload(await uploadImage(file), file.name); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); onBusy?.(false); }
  };
  return <>
    <label className="asset-upload">
      {busy ? '上传中…' : children}
      <input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy || disabled} onChange={upload} />
    </label>
    {error && <Text c="red" size="sm">{error}</Text>}
  </>;
}

export function References({ value, onChange, disabled, single, referenceLimit = 4, library, define = false, onBusy }) {
  const [kind, setKind] = useState('character');
  const available = library.filter(item => !value.some(ref => ref.assetId === item.assetId));
  const choose = event => {
    const item = available.find(ref => ref.assetId === event.target.value);
    if (item) onChange([...value, { ...item, kind: single ? 'character' : kind }]);
  };
  const edit = (i, updates) => onChange(value.map((r, j) => j === i ? { ...r, ...updates } : r));
  return <><Group gap="xs" className="reference-bar">
    <Text size="sm">参考图</Text>
    {value.map((ref, i) => (
      <button type="button" className="reference-thumb" key={ref.assetId + i} title={'移除 ' + ref.name}
        disabled={disabled} onClick={() => onChange(value.filter((_, n) => n !== i))}>
        <img src={ref.imageUrl} alt={ref.name} />{kinds[ref.kind]}<Icon name="close" size={15} />
      </button>
    ))}
    {value.length < referenceLimit && <>
      {!single && <select aria-label="参考类型" value={kind} onChange={e => setKind(e.target.value)} disabled={disabled}>
        {Object.entries(kinds).map(([v, label]) => <option value={v} key={v}>{label}</option>)}
      </select>}
      {available.length > 0 && <select aria-label="从素材库添加" value="" disabled={disabled} onChange={choose} style={{ maxWidth: 160 }}>
        <option value="">从素材库添加</option>
        {available.map(ref => <option key={ref.assetId} value={ref.assetId}>{ref.name}</option>)}
      </select>}
      <Upload onBusy={onBusy} disabled={disabled} onUpload={(asset, name) =>
        onChange([...value, { ...asset, name, kind: single ? 'character' : kind }])}><Icon name="plus" size={15} />添加图片</Upload>
    </>}
    <Text size="xs" c="dimmed">{single ? '支持 1 张角色图' : '最多 ' + referenceLimit + ' 张，可选'}</Text>
  </Group>
  {define && value.map((ref, i) => <div className="asset-fields" key={ref.assetId + i}>
    <input aria-label={kinds[ref.kind] + '名称 ' + (i + 1)} placeholder="名称" disabled={disabled}
      value={ref.name || ''} maxLength={40} onChange={e => edit(i, { name: e.target.value })} />
    <input aria-label={'识别特征 ' + (i + 1)} placeholder="固定特征，例如橙色机身、双圆眼、绿色围巾" disabled={disabled}
      value={ref.traits || ''} maxLength={180} onChange={e => edit(i, { traits: e.target.value })} />
  </div>)}</>;
}

export function ShotEditor({ shot, index, last, config, single, referenceLimit, library, onSave, onClose, onRedraw, focusVoice }) {
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState(shot);
  const [discard, setDiscard] = useState(false);
  const changed = JSON.stringify(shot) !== JSON.stringify(draft);
  const close = () => {
    if (busy) return;
    if (!changed) onClose();
    else setDiscard(v => !v);
  };
  useEffect(() => {
    if (!changed && !busy) return;
    const guard = e => { e.preventDefault(); e.returnValue = true; };
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, [changed, busy]);
  const [error, setError] = useState('');
  const change = data => setDraft(prev => ({ ...prev, ...data }));
  const [renderedPrompt, setRenderedPrompt] = useState(shot.prompt);
  const replace = asset => {
    const previous = ready(draft) ? { assetId: draft.assetId, imageUrl: draft.imageUrl, prompt: renderedPrompt } : null;
    setRenderedPrompt(asset.prompt || draft.prompt);
    change({ ...asset, demo: false, error: null, status: 'ready',
      previous: previous?.assetId !== asset.assetId ? previous : draft.previous });
  };
  const redraw = async () => {
    setBusy(true);
    setError('');
    try { replace(await onRedraw(draft)); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };
  const modes = Object.entries(labels).filter(([value]) =>
    (value !== 'flow' || !last) && (value !== 'reference' || config?.videoProvider === 'minimax'));
  return <Modal opened onClose={close} title={'编辑第 ' + (index + 1) + ' 镜'} size="lg" centered
    classNames={{ body: 'editor-body' }}>
    {discard ? <Stack>
      <p>这个镜头有未保存的修改，确定放弃吗？</p>
      <Group justify="flex-end">
        <Button data-intent="danger" variant="subtle" onClick={onClose}>放弃修改</Button>
        <Button autoFocus variant="default" onClick={() => setDiscard(false)}>继续编辑</Button>
      </Group>
    </Stack> :
    <Stack gap="sm">
      {ready(draft) && <img className="editor-frame" src={draft.imageUrl} alt="当前画面" />}
      {error && <Alert color="red">{error}</Alert>}
      <Textarea label="镜头描述" value={draft.description || ''} disabled={busy} autosize maxRows={3}
        onChange={e => change({ description: e.target.value, shotStory: e.target.value })} />
      <Group gap="sm">
        {config?.imageAvailable && <Button size="xs" variant="light" loading={busy} disabled={!draft.prompt?.trim()} onClick={redraw}>
          {ready(draft) ? '重绘图片' : '生成图片'}{config.imageProvider === 'comfyui' ? '' : '（可能计费）'}
        </Button>}
        <Upload onBusy={setBusy} disabled={busy} onUpload={replace}>上传替换</Upload>
        {draft.previous && <Button size="xs" disabled={busy} variant="subtle" onClick={() => replace(draft.previous)}>切换上一版</Button>}
      </Group>
      <Group grow align="flex-end">
        <Select label="剪辑方式" data={modes.map(([value, label]) => ({ value, label }))} value={draft.mode}
          disabled={busy} allowDeselect={false} onChange={mode => change({ mode, cutReason: undefined })} />
        <Select label="时长" value={String(draft.duration)} disabled={busy} allowDeselect={false}
          data={[4, 6, 8].map(n => ({ value: String(n), label: n + ' 秒' }))} onChange={n => change({ duration: Number(n) })} />
      </Group>
      {draft.mode !== 'hold' && <Textarea label="动作、运镜与声音" value={draft.motion || ''}
        disabled={busy} onChange={e => change({ motion: e.target.value })} autosize minRows={2} maxRows={4} />}
      <Group grow align="start">
        <Select label="景别" value={draft.scale || 'medium'} disabled={busy} allowDeselect={false}
          data={Object.entries(scaleLabels).map(([value, label]) => ({ value, label }))}
          onChange={scale => change({ scale })} />
        <label className="speaker-field">发声角色
          <input list="speaker-names" aria-label="发声角色" maxLength={80} placeholder="旁白，或输入角色名"
            disabled={busy} value={draft.speaker === 'silent' ? '无台词' : draft.speaker === 'narrator' ? '旁白' : draft.speaker || ''}
            onChange={e => change({ speaker: e.target.value === '无台词' ? 'silent' :
              e.target.value === '旁白' ? 'narrator' : e.target.value })} />
          <datalist id="speaker-names">
            <option value="旁白" /><option value="无台词" />
            {(draft.references || []).filter(r => r.kind === 'character').map((r, i) => <option key={i} value={r.name} />)}
          </datalist>
        </label>
      </Group>
      {draft.speaker !== 'silent' && <Textarea data-autofocus={focusVoice || undefined} label="台词" value={draft.line ?? draft.description ?? ''} maxLength={120}
        disabled={busy} onChange={e => change({ line: e.target.value })} autosize />}
      <Text size="xs" c="dimmed">{{
        hold: '本地生成静帧片段，不调用视频模型。',
        flow: '以本镜画面为起点，过渡到下一镜。修改本镜图片会影响相邻过渡。',
        cut: '从本镜图片独立生成动作，然后直接切到下一镜。',
        reference: '使用本镜图片和参考图引导 H3，不指定首尾帧。',
      }[draft.mode]}</Text>
      <details className="options editor-options" open={!!error}>
        <summary><Icon name="settings" />画面提示词与参考图<span>{draft.references?.length || 0} 张</span><Icon name="down" size={16} /></summary>
        <div className="option-fields">
          <Textarea label="画面提示词" description={config?.imageAvailable ? "修改提示词后可重绘，也可保存原图。" : "配置图片模型后可重绘，当前可上传图片。"} autosize maxRows={5}
            value={draft.prompt || ''} onChange={e => change({ prompt: e.target.value })} disabled={busy} />
          <References onBusy={setBusy} define library={library} value={draft.references || []} single={single} referenceLimit={referenceLimit} disabled={busy} onChange={references => change({ references, autoReference: false })} />
        </div>
      </details>
      <Group className="edit-footer" justify="flex-end">
        <Button variant="subtle" color="gray" disabled={busy} onClick={close}>取消</Button>
        <Button className="primary" disabled={busy || !draft.prompt?.trim()} onClick={() => onSave({ ...draft, speaker: draft.speaker?.trim() || 'narrator' })}>保存修改</Button>
      </Group>
    </Stack>}
  </Modal>;
}

export function PlanSummary({ clips }) {
  const fresh = new Map(clips.filter(c => c.status === 'new').map(c => [c.key, c]));
  const seconds = [...fresh.values()].reduce((total, c) => total + c.duration, 0);
  const rate = { 'MiniMax-H3': { '2K': 0.13, '768P': 0.08 }, 'MiniMax-H3-Lite': { '768P': 0.04, '480P': 0.025 },
    'MiniMax-H3-Highspeed': { '768P': 0.06, '480P': 0.04 } };
  const sample = [...fresh.values()][0];
  const price = rate[sample?.model]?.[sample?.resolution];
  const count = state => clips.filter(c => c.status === state).length;
  return <div className="plan-summary">
    <strong>共 {clips.reduce((s, c) => s + c.duration, 0)} 秒</strong>
    <span>复用 {count('completed')} 段</span><span>本地 {count('local')} 段</span>
    {count('pending') + count('generating') > 0 && <span>续跑 {count('pending') + count('generating')} 段</span>}
    <span>新生成 {seconds} 秒{price && ' · 约 $' + (seconds * price).toFixed(2)}</span>
    {price && <small>按国际站 2026-12-16 视频输出价估算，不含其他费用</small>}
  </div>;
}

export function ClipReview({ storyboard, index, clip, model, onClose }) {
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const player = React.useRef(null);
  const run = async () => {
    setBusy(true);
    setError('');
    try { setResult(await reviewApi(storyboard, index, clip.key)); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };
  return <Modal opened title={'审片 · 第 ' + (index + 1) + ' 镜'} onClose={onClose} size="lg" centered>
    <Stack gap="sm">
      <video controls ref={player} src={clip.videoPath} style={{ width: '100%' }} />
      {!result && <>
        <Text size="sm">开始后会把本镜参考图、压缩视频（含声音）和运镜说明发送给 {model}，可能产生费用。结果仅供复核，不会自动重绘。</Text>
        <Button onClick={run} loading={busy}>发送至 Gemini 审片</Button>
      </>}
      {error && <Alert color="red">{error}</Alert>}
      {result?.issues.length === 0 && <Text>模型没有发现明显问题，请自行复核。</Text>}
      {result?.issues.map((item, i) => <div key={i}>
        <Button size="compact-sm" variant="light" onClick={() => { player.current.currentTime = item.second; }}>
          {item.second} 秒
        </Button> {item.issue}
        <Text size="sm" c="dimmed">{item.suggestion}</Text>
      </div>)}
    </Stack>
  </Modal>;
}

export function MixPanel({ url, onSave, voice }) {
  const [useVoice, setUseVoice] = useState(Boolean(voice));
  const [tracks, setTracks] = useState([{ gain: 1 }, { gain: 0.2 }]);
  const [source, setSource] = useState(0.5);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const update = (i, data) => setTracks(prev => prev.map((t, n) => i === n ? { ...t, ...data } : t));
  const mix = async () => {
    setBusy(true);
    setError('');
    try {
      const generated = useVoice && voice;
      await onSave(await mixApi(url, generated ? tracks.slice(1) : tracks, source,
        generated ? { id: voice.id, subtitleId: voice.subtitleId, gain: tracks[0].gain } : null));
    }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };
  return <Stack px="md" pb="lg" gap="sm">
    <Text size="sm">本地混音 · 音轨从片头开始，按成片时长截取。每轨支持 MP3、WAV，最大 32 MiB。</Text>
    {voice && <label><input type="checkbox" checked={useVoice} disabled={busy}
      onChange={e => setUseVoice(e.target.checked)} /> 使用当前分镜的自动配音与字幕</label>}
    {['旁白', '音乐', '原声'].map((label, i) => <Group key={label} gap="sm">
      <Text size="sm">{label}</Text>
      {i < 2 && !(i === 0 && useVoice) && <input type="file" accept=".mp3,.wav" aria-label={label}
        disabled={busy} onChange={e => update(i, { file: e.target.files[0] })} />}
      <input aria-label={label + '音量'} type="range" min={0} max={1} step={0.05}
        value={i === 2 ? source : tracks[i].gain} disabled={busy}
        onChange={e => i === 2 ? setSource(+e.target.value) : update(i, { gain: +e.target.value })} />
      <Text size="xs">{Math.round(100 * (i === 2 ? source : tracks[i].gain))}%</Text>
    </Group>)}
    {error && <Alert color="red">{error}</Alert>}
    <Button loading={busy} disabled={!useVoice && !tracks.some(t => t.file)} onClick={mix}>另存混音版本</Button>
  </Stack>;
}
