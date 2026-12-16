import React, { useState } from 'react';
import { Alert, Button, Group } from '@mantine/core';
import { Icon, Tool, clock, durationOf, pad, speakerName } from './Controls';
import { labels, scaleLabels, ready, PlanSummary } from './Studio';
import VoiceDesk from './VoiceDesk';
import Player from './Player';

function Inspector({ shot, clip, index, last, busy, config, actions }) {
  const { edit, update, play, render, review } = actions;
  const locked = shot.locked;
  const disabled = busy || locked;
  const patch = values => update(index, { ...shot, ...values });
  const label = speakerName(shot.speaker);
  return <aside className="inspector" aria-label="镜头设置">
    <div className="row">
      <h2>镜头 {pad(index + 1)}</h2>
      <Tool label={locked ? '解锁镜头' : '锁定镜头'} icon={locked ? 'lock' : 'unlock'} aria-pressed={!!locked}
        disabled={busy || (!locked && !ready(shot))} onClick={() => patch({ locked: !locked })}>
        {locked ? '已锁定' : '锁定'}
      </Tool>
    </div>
    <div className="shot-detail" aria-live="polite">
      <h3>{shot.description || '未命名镜头'}</h3>
      <p className="metadata">{[shot.scene, scaleLabels[shot.scale]].filter(Boolean).join(' · ')}</p>
      {shot.shotStory !== shot.description && shot.shotStory && <p>{shot.shotStory}</p>}
    </div>
    <div className="shot-params">
      <label>剪辑方式<select disabled={disabled} value={shot.mode}
        onChange={e => patch({ mode: e.target.value, cutReason: undefined })}>
        {Object.entries(labels).filter(([key]) => (key !== 'flow' || !last) &&
          (key !== 'reference' || config?.videoProvider === 'minimax' || shot.mode === key))
          .map(([key, value]) => <option key={key} value={key}>{value}</option>)}
      </select></label>
      <label>时长<select disabled={disabled} value={shot.duration} onChange={e => patch({ duration: Number(e.target.value) })}>
        {[4, 6, 8].map(n => <option value={n} key={n}>{n} 秒</option>)}
      </select></label>
    </div>
    {shot.cutReason && <p className="metadata">{shot.cutReason}</p>}
    {clip && clip.duration !== shot.duration && <p className="metadata">模型将按 {clip.duration} 秒生成</p>}
    <section className="script-readout">
      <div className="row"><h4>台词</h4><span>{label}</span></div>
      <p className="shot-prompt">{shot.speaker === 'silent' ? '这一镜保持安静' : (shot.line ?? shot.description) || '暂无台词'}</p>
    </section>
    {shot.references?.length > 0 && <section className="cast">
      <h4>参考素材</h4>
      <div>{shot.references.map((ref, i) => <span key={i} title={ref.traits || ref.name}>
        <img src={ref.imageUrl} alt="" />{ref.name}
      </span>)}</div>
    </section>}
    <div className="inspector-actions">
      <Button leftSection={<Icon name="edit" />} disabled={disabled} onClick={() => edit(index)} variant="default">
        {ready(shot) ? '编辑镜头' : '编辑 / 上传图片'}</Button>
      {clip && (clip.videoPath ? <Button leftSection={<Icon name="play" />} variant="light" disabled={busy}
        onClick={() => play(clip.videoPath)}>播放片段</Button> :
        <Button disabled={busy || !clip.available} variant="light" onClick={() => render(index)}>
          {clip.status === 'pending' ? '继续生成' : clip.status === 'local' ? '生成定格' : '生成此段'}
        </Button>)}
    </div>
    {clip?.videoPath && shot.mode !== 'hold' && <Group mt="xs" gap="xs">
      {config?.review && <Button variant="subtle" disabled={busy} onClick={() => review(index)}>AI 审片</Button>}
      <Button variant="subtle" disabled={disabled} onClick={() => patch({ take: (shot.take || 0) + 1 })}>换一版</Button>
    </Group>}
  </aside>;
}

function ShotGrid({ board, clips, onSelect, edit, disabled }) {
  return <div className="shot-grid">
    {board.map((shot, i) => <article key={i} className="studio-shot">
      <button className="grid-thumb" onClick={() => onSelect(i)}>
        {ready(shot) ? <img src={shot.imageUrl} alt={shot.description} /> : <Icon name="photo" size={30} />}
        <span className="stage-number">{pad(i + 1)}</span>
      </button>
      <div className="row">
        <span className="metadata">{labels[shot.mode]} · {clips[i]?.duration || shot.duration} 秒</span>
        <Tool icon={shot.locked ? 'lock' : 'edit'} label={'编辑镜头 ' + (i + 1)} disabled={disabled || shot.locked} onClick={() => edit(i)} />
      </div>
      <h3>{shot.description}</h3>
      {shot.speaker !== 'silent' && <p>{speakerName(shot.speaker)} · {shot.line ?? shot.shotStory}</p>}
    </article>)}
  </div>;
}

export default function Workspace({ board, config, clips, actions, videos, busy, voice, timeline, processing, startAt, paused,
  planError, renderIndex, videoLoading }) {
  const [section, setSection] = useState('shots');
  const [grid, setGrid] = useState(false);
  const [picks, setPicks] = useState(board[0].dub?.mapping || {});
  const [index, setIndex] = useState(startAt);
  const missing = board.filter(s => !ready(s)).length;
  const canRender = clips.length && !missing && !planError && clips.every(c => c.available);
  const generated = clips.filter(c => c.videoPath).length;
  const paid = clips.some(c => c.status === 'new');
  const viewShot = i => { setSection('shots'); setGrid(false); setIndex(i); };
  const shot = board[index];
  const total = durationOf(timeline);
  const tabs = [['shots', 'film', '分镜', board.length], ['voice', 'voice', '配音'], ['versions', 'layers', '成片', videos.length]];

  return <main className="workspace">
    <div className="workspace-head row">
      <nav aria-label="项目工作区">
        {tabs.map(([value, icon, label, num]) => <button type="button" key={value} aria-current={value === section ? 'page' : undefined}
          onClick={() => setSection(value)}><Icon name={icon} />{label}{num > 0 && <span>{num}</span>}</button>)}
      </nav>
      <div className="workspace-actions">
        <span className="metadata"><Icon name="clock" size={16} />{clock(total)}</span>
        {section === 'shots' && grid && <Tool icon="board" onClick={() => setGrid(false)}>单镜视图</Tool>}
        <Button className="primary" disabled={busy || !canRender} loading={videoLoading && renderIndex === undefined}
          onClick={() => actions.render()} leftSection={<Icon name="film" />}>
          {paid ? '生成并合成' : '合成成片'}
        </Button>
      </div>
    </div>
    {videoLoading && <div className="progress-note" role="status">
      {renderIndex !== undefined ? '正在处理镜头 ' + pad(renderIndex + 1) : generated === clips.length ? '正在合成视频…' :
        '已完成 ' + generated + ' / ' + clips.length + ' 段'}<progress value={generated} max={clips.length || 1} />
    </div>}
    {planError && <Alert color="red">{planError}</Alert>}
    {missing > 0 && <div className="missing-note row">
      <span>{processing !== null ? '正在生成镜头 ' + pad(processing + 1) : '还缺 ' + missing + ' 张画面，补齐后可以合成。'}</span>
      <Group gap="xs">
        <Tool onClick={() => viewShot(board.findIndex(s => !ready(s)))}>定位缺图</Tool>
        {config?.imageAvailable && <Button variant="light" disabled={busy} onClick={actions.fill}>
          生成缺图{config.imageProvider === 'comfyui' ? '' : '（可能计费）'}</Button>}
      </Group>
    </div>}
    {clips.some(c => !c.available) && <div className="missing-note row">
      视频模型未配置，可以使用本地定格。
      <Tool disabled={busy} onClick={actions.hold}>未锁定镜头改为定格</Tool>
    </div>}
    {paid && <PlanSummary clips={clips} />}
    {section === 'shots' && <>
      {grid ? <ShotGrid board={board} clips={clips} onSelect={viewShot} edit={actions.edit} disabled={busy} /> :
        <div className="edit-layout">
          <Player board={board} clips={clips} voice={voice} index={index} select={setIndex} disabled={busy || paused}
            processing={processing} onGrid={() => setGrid(true)} onZoom={actions.zoom} edit={() => actions.edit(index)} />
          <Inspector shot={shot} clip={clips[index]} index={index} last={index === board.length - 1}
            busy={busy} config={config} actions={actions} />
        </div>}
      {!paid && clips.length > 0 && <PlanSummary clips={clips} />}
    </>}
    {section === 'voice' && <div className="audio-layout">
      <div className="lines">
        <h2>台词与时间轴</h2>
        {timeline.map((row, i) => <button key={i} type="button" className="line-row" disabled={busy || board[i].locked}
          onClick={() => actions.edit(i, true)}>
          {ready(board[i]) ? <img src={board[i].imageUrl} alt="" /> : <Icon name="photo" />}
          <span className="line-info">{speakerName(row.speaker)}<small>{clock(durationOf(timeline.slice(0, i)))} · {row.duration} 秒</small></span>
          <span className="shot-prompt">{row.speaker === 'silent' ? '无台词' : row.line || '添加台词'}</span>
          <Icon name={board[i].locked ? 'lock' : 'edit'} size={16} />
        </button>)}
      </div>
      {config?.voice && <VoiceDesk config={config.voice} picks={picks} setPicks={setPicks} timeline={timeline} saved={voice}
        disabled={busy} onBusy={actions.saving} onSave={actions.dub} />}
    </div>}
    {section === 'versions' && (videos.length > 0 ? <div className="shot-grid">
      {videos.map((video, i) => <article key={video.url} className="studio-shot">
        <button type="button" className="grid-thumb" aria-label={'播放视频 ' + (i + 1)} disabled={busy} onClick={() => actions.play(video.url)}>
          <img src={video.poster || board[0].imageUrl} alt="" /><span className="big-play"><Icon name="play" size={23} /></span>
        </button>
        <div className="row">
          <h3>{video.url.includes('/mix_') ? '混音版本' : '合成视频'} #{i + 1}</h3>
          <a className="tool" href={video.url} target="_blank" rel="noreferrer" download><Icon name="download" />MP4</a>
        </div>
        <p className="metadata">{new Date(video.createdAt).toLocaleString()}</p>
      </article>)}
    </div> : <div className="empty-versions">
      <Icon name="film" size={36} /><h2>还没有成片</h2>
      <p>{missing ? '补齐分镜画面，再合成你的第一版视频。' : '点击「合成成片」生成第一版视频，之后可以加入配音和音乐。'}</p>
      <button type="button" className="secondary" onClick={() => setSection('shots')}>返回分镜</button>
    </div>)}
  </main>;
}
