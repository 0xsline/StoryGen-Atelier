import React, { useEffect, useRef, useState } from 'react';
import { Icon, Tool, clock, pad } from './Controls';
import { ready } from './Studio';

export default function Player({ board, clips = [], voice, index, select, preview, edit, autoPlay = false,
  disabled = false, onZoom, onGrid, processing }) {
  const selected = useRef(null);
  const sound = useRef(null);
  const [playing, setPlaying] = useState(autoPlay);
  const [elapsed, setElapsed] = useState(0);
  const [muted, setMuted] = useState(false);
  const [audioError, setAudioError] = useState(false);
  const durations = board.map((s, i) => clips[i]?.duration || Number(s.duration) || 6);
  const starts = [];
  let total = 0;
  for (const seconds of durations) {
    starts.push(total);
    total += seconds;
  }
  const shot = board[index];
  const start = starts[index];
  const duration = durations[index];
  const position = start + Math.min(elapsed, duration);
  const playable = board.every(ready);
  const canPlay = playable && !disabled;
  const voiceUrl = voice?.url;
  useEffect(() => {
    const button = selected.current;
    if (!button) return;
    const strip = button.parentElement;
    const shift = button.offsetLeft - strip.scrollLeft;
    if (shift < 0 || shift + button.offsetWidth > strip.clientWidth)
      strip.scrollLeft = button.offsetLeft - (strip.clientWidth - button.offsetWidth) / 2;
  }, [index]);

  useEffect(() => {
    if (!canPlay) setPlaying(false);
    if (!playing || !canPlay) return;
    const player = sound.current;
    const started = performance.now();
    const offset = Math.min(elapsed, duration);
    let active = true;
    if (player) {
      player.currentTime = start + offset;
      player.play().catch(() => { if (active) setAudioError(true); });
    }
    const id = setInterval(() => {
      const value = player && !player.paused && !player.ended
        ? player.currentTime - start : offset + (performance.now() - started) / 1000;
      if (value < duration) return setElapsed(Math.max(0, value));
      setElapsed(0);
      if (index + 1 === board.length) { setPlaying(false); select(0); }
      else select(index + 1);
    }, 80);
    return () => { active = false; clearInterval(id); player?.pause(); };
    // elapsed is a clock output. Only start a new clock on transport or shot changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, index, start, duration, board.length, select, canPlay, voiceUrl]);
  const seek = i => {
    setPlaying(false);
    setElapsed(0);
    select(i);
  };
  const navigate = e => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    const n = e.key === 'Home' ? 0 : e.key === 'End' ? board.length - 1 : index + (e.key === 'ArrowLeft' ? -1 : 1);
    seek(Math.min(board.length - 1, Math.max(0, n)));
    requestAnimationFrame(() => selected.current?.focus({ preventScroll: true }));
  };
  return <section className="player" aria-label="画面预览">
    {voiceUrl && <audio preload="metadata" ref={sound} muted={muted} src={voiceUrl} />}
    <div className="stage">
      {ready(shot) ? <button type="button" className="stage-frame" aria-label={playing ? '暂停画面' : onZoom ? '放大当前画面' : '继续预演'}
        onClick={() => playing ? setPlaying(false) : onZoom ? onZoom(shot, index) : setPlaying(canPlay)}>
        <img src={shot.imageUrl} alt={shot.description} />
      </button> : <button type="button" className="empty-shot is-draft" disabled={disabled || shot.locked} onClick={edit}>
        <span><Icon name="photo" size={32} /></span>
        <strong>{processing === index ? '正在生成画面…' : '添加镜头画面'}</strong>
        <span>{shot.error || '点击编辑分镜或上传图片'}</span>
      </button>}
      <span className="stage-number">{pad(index + 1)} / {pad(board.length)}</span>
      {playing && shot.speaker !== 'silent' && shot.line && <span className="subtitle">{shot.line}</span>}
      {onZoom && ready(shot) && <Tool className="stage-zoom" label="放大画面" icon="expand"
        onClick={() => { setPlaying(false); onZoom(shot, index); }} />}
    </div>
    <div className="transport">
      <Tool icon="left" label="上一镜" disabled={!index} onClick={() => seek(index - 1)} />
      <Tool label={playing ? '暂停预演' : '播放预演'} icon={playing ? 'pause' : 'play'} disabled={!canPlay}
        className="play-button" onClick={() => setPlaying(v => !v)} />
      <Tool icon="forward" label="下一镜" disabled={index === board.length - 1} onClick={() => seek(index + 1)} />
      <span className="time">{clock(position)}</span>
      <input type="range" min={0} max={total} step={0.1} value={position} aria-label="预演进度"
        aria-valuetext={clock(position)} style={{ '--progress': (position / total * 100) + '%' }}
        onChange={e => {
          const p = Number(e.target.value);
          const n = starts.findLastIndex(t => t <= p);
          seek(n);
          setElapsed(p - starts[n]);
        }} />
      <span className="time end">{clock(total)}</span>
      {voice && <Tool label={muted ? '开启配音' : '关闭配音'} icon="voice" aria-pressed={!muted} onClick={() => setMuted(v => !v)} />}
    </div>
    {audioError && <p className="issue">配音未能播放，请检查音轨或重新生成配音。</p>}
    <div className="row strip-title"><strong>镜头序列</strong>
      {onGrid && <Tool icon="grid" onClick={onGrid}>网格视图</Tool>}
    </div>
    <div className="filmstrip" role="group" aria-label="镜头序列" onKeyDown={navigate}>
      {board.map((s, i) => <button type="button" key={i} ref={index === i ? selected : null}
        className="frame" aria-label={'镜头 ' + (i + 1) + '，' + durations[i] + ' 秒，' + s.description}
        aria-pressed={index === i} tabIndex={index === i ? 0 : -1} onClick={() => seek(i)}>
        {ready(s) ? <img src={s.imageUrl} alt="" /> : <Icon name="photo" size={23} />}
        {s.locked && <span className="frame-lock"><Icon name="lock" size={14} /></span>}
        <span className="frame-label"><b>{pad(i + 1)}</b><span>{durations[i]}s</span></span>
      </button>)}
    </div>
    {preview && <p>{shot.description}</p>}
  </section>;
}
