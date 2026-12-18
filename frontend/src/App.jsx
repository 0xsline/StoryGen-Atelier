import React, { useEffect, useState } from 'react';
import { generateStoryboardApi, generateVideoApi, listGalleryApi, saveGalleryApi, deleteGalleryApi,
  regenerateShotImageApi, loadConfig, previewApi } from './api';
import { ShotEditor, ClipReview, MixPanel, ready } from './Studio';
import { exportProject, importProject } from './project';
import { voiceTimeline } from './VoiceDesk';
import VideoLogs from './VideoLogs';
import { Alert, Button, Group, Modal, Stack, TextInput, Textarea } from '@mantine/core';
import { Icon, Tool, imageName } from './Controls';
import Start, { exampleBoard } from './Start';
import Workspace from './Workspace';
import Player from './Player';

const initialDraft = {
  mode: 'manual', source: '', count: 6, sampleCount: 4, sampleDuration: '6', target: '', style: 'filmic', custom: '', refs: [], planOnly: true, sample: 'lighthouse',
};
const stylePresets = [
    { value: 'cyberpunk', label: '赛博朋克/霓虹', text: 'Cinematic neon-noir, teal-magenta palette, volumetric rain and fog, soft bloom, anamorphic lens, shallow depth of field, film grain' },
    { value: 'filmic', label: '电影写实', text: 'Filmic realism, natural lighting, soft bokeh, 35mm lens, muted colors, subtle grain' },
    { value: 'watercolor', label: '水彩画', text: 'Watercolor illustration, soft edges, pastel palette, paper texture, gentle gradients' },
    { value: 'anime', label: '动漫风', text: 'Anime cinematic style, vibrant colors, clean lines, dramatic lighting, expressive characters' },
    { value: 'noir', label: '黑白胶片', text: 'Black and white film noir, high contrast, strong shadows, rim lighting, grainy texture' },
    { value: 'ghibli', label: '吉卜力风', text: 'Studio Ghibli style, hand-painted backgrounds, soft lighting, whimsical atmosphere, lush nature, dreamy clouds' },
    { value: 'oilpainting', label: '油画风', text: 'Classical oil painting style, rich textures, dramatic chiaroscuro lighting, Renaissance composition, visible brushstrokes' },
    { value: 'pixar', label: '皮克斯3D', text: 'Pixar 3D animation style, vibrant saturated colors, soft global illumination, expressive characters, detailed textures' },
    { value: 'inkwash', label: '水墨国风', text: 'Chinese ink wash painting, minimalist composition, flowing brushstrokes, misty mountains, traditional aesthetics, monochrome with subtle color accents' },
    { value: 'scifi', label: '科幻未来', text: 'Futuristic sci-fi, sleek metallic surfaces, holographic displays, blue and orange color scheme, epic scale, lens flares' },
    { value: 'fantasy', label: '奇幻魔法', text: 'Epic fantasy style, magical glowing elements, dramatic lighting, mythical creatures, rich jewel tones, cinematic composition' },
    { value: 'retro', label: '复古怀旧', text: 'Vintage retro aesthetic, warm sepia tones, film grain, light leaks, 1970s color palette, nostalgic mood' },
    { value: 'comic', label: '美漫风', text: 'American comic book style, bold outlines, halftone dots, dynamic action poses, vibrant primary colors, dramatic shadows' },
    { value: 'minimalist', label: '极简主义', text: 'Minimalist design, clean geometric shapes, limited color palette, negative space, modern aesthetics, subtle gradients' },
    { value: 'steampunk', label: '蒸汽朋克', text: 'Steampunk aesthetic, brass and copper machinery, Victorian architecture, gears and clockwork, warm amber lighting, industrial fog' },
    { value: 'custom', label: '自定义', text: '' },
  ];


function App() {
  const [draft, setDraft] = useState(initialDraft);
  const [title, setTitle] = useState('');
  const [style, setStyle] = useState('');
  const [settings, setSettings] = useState(null);
  const [dirty, setDirty] = useState(false);
  const [notice, setNotice] = useState('');
  const [leaving, setLeaving] = useState(false);
  const [removing, setRemoving] = useState(null);
  const [startAt, setStartAt] = useState(0);
  const [focusVoice, setFocusVoice] = useState(false);
  const [previewBoard, setPreviewBoard] = useState(null);
  const [previewIndex, setPreviewIndex] = useState(0);
  const [connect, setConnect] = useState(0);
  const [configFailed, setConfigFailed] = useState(false);
  const [galleryFailed, setGalleryFailed] = useState(false);
  const [storyboard, setStoryboard] = useState(null);
  const [loading, setLoading] = useState(false);
  const [videoLoading, setVideoLoading] = useState(false);
  const [videos, setVideos] = useState([]);
  const [fullscreenVideo, setFullscreenVideo] = useState(null);
  const [currentStoryId, setCurrentStoryId] = useState(null);
  const [previewImage, setPreviewImage] = useState(null);
  const [error, setError] = useState(null);
  const [savedStories, setSavedStories] = useState([]);
  const [galleryLoading, setGalleryLoading] = useState(false);
  const [showLogs, setShowLogs] = useState(false);
  const [config, setConfig] = useState(null);
  const [references, setReferences] = useState([]);
  const [clips, setClips] = useState([]);
  const [editing, setEditing] = useState(null);
  const [reviewIndex, setReviewIndex] = useState(null);
  const [renderIndex, setRenderIndex] = useState(null);
  const [planError, setPlanError] = useState('');
  const [saving, setSaving] = useState(false);
  const [processing, setProcessing] = useState(null);
  const timeline = storyboard ? voiceTimeline(storyboard, clips) : [];
  const voice = storyboard?.[0]?.dub?.key === JSON.stringify(timeline) ? storyboard[0].dub : undefined;
  const matchesVideo = clips.length > 0 && videos.some(v => v.url === fullscreenVideo &&
    JSON.stringify(v.clipKeys) === JSON.stringify(clips.map(c => c.key)));
  const busy = loading || videoLoading || saving;
  const single = config?.imageProvider === 'minimax' && !/^MiniMax-H3-Image/i.test(config.image);
  const referenceLimit = single ? 1 : config?.imageProvider === 'imagineart' ? 3 : 4;
  const complete = storyboard?.every(ready);
  const library = React.useMemo(() => {
    const assets = new Map();
    for (const shot of [...(storyboard || []), ...savedStories.flatMap(s => s.storyboard)]) {
      for (const ref of shot.references || []) if (ref.assetId) assets.set(ref.assetId, ref);
      if (shot.assetId && !assets.has(shot.assetId)) {
        const { assetId, imageUrl, description } = shot;
        assets.set(assetId, { assetId, imageUrl, name: description || '已存分镜' });
      }
    }
    return [...assets.values()];
  }, [storyboard, savedStories]);
  const installBoard = board => {
    setStoryboard(board);
    setClips([]);
    setPlanError('');
  };
  useEffect(() => {
    let active = true;
    setGalleryLoading(true);
    setError(null);
    loadConfig().then(data => {
      if (!active) return;
      setConfig(data);
      setConfigFailed(false);
      setDraft(prev => {
        if (data.demo && prev.mode === 'ai') return { ...prev, mode: 'manual' };
        if (connect > 0 && (prev.source.trim() || prev.mode === 'sample')) return prev;
        return { ...prev, mode: data.demo ? 'manual' : 'ai' };
      });
    }).catch(() => { if (active) setConfigFailed(true); });
    listGalleryApi().then(stories => {
      if (!active) return;
      setGalleryFailed(false);
      setSavedStories(stories);
    }).catch(() => { if (active) setGalleryFailed(true); })
      .finally(() => { if (active) setGalleryLoading(false); });
    return () => { active = false; };
  }, [connect]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 3200);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (!dirty && !busy && (storyboard || !draft.source.trim())) return;
    const protect = e => { e.preventDefault(); e.returnValue = true; };
    window.addEventListener('beforeunload', protect);
    return () => window.removeEventListener('beforeunload', protect);
  }, [dirty, busy, storyboard, draft.source]);

  const editingBoard = Boolean(storyboard);
  useEffect(() => {
    window.scrollTo(0, 0);
    if (editingBoard) document.getElementById('project-title')?.focus({ preventScroll: true });
  }, [editingBoard]);

  useEffect(() => {
    if (!complete) return;
    let active = true;
    const refresh = () => previewApi(storyboard)
      .then(items => { if (active) { setClips(items); setPlanError(''); } })
      .catch(err => { if (active) setPlanError(err.message); });
    refresh();
    const timer = videoLoading && setInterval(refresh, 2500);
    return () => { active = false; clearInterval(timer); };
  }, [storyboard, videoLoading, complete]);

  const returnTarget = React.useRef(null);
  useEffect(() => {
    if (editing !== null || busy || !returnTarget.current) return;
    const frame = requestAnimationFrame(() => {
      returnTarget.current?.focus({ preventScroll: true });
      returnTarget.current = null;
    });
    return () => cancelAnimationFrame(frame);
  }, [editing, busy]);

  const resetHome = () => {
    setDraft(prev => prev.mode === 'sample' ? { ...prev, mode: config?.demo ? 'manual' : 'ai' } : prev);
    setLeaving(false);
    setDirty(false);
    setReferences([]);
    setTitle('');
    installBoard(null);
    setVideos([]);
    setError(null);
    setNotice('');
    setCurrentStoryId(null);
  };

  const home = () => {
    if (busy) return;
    if (dirty) setLeaving(true);
    else resetHome();
  };

  const open = (project, initial = 0) => {
    setStartAt(initial);
    const book = project.storyboard.map((shot, index) => ({
      ...shot, mode: shot.mode || (index < project.storyboard.length - 1 ? 'flow' : 'cut'),
      duration: [4, 6, 8].includes(Number(shot.duration)) ? Number(shot.duration) : 6,
    }));
    setNotice('');
    setTitle(project.title);
    setStyle(project.style || '');
    setCurrentStoryId(project.id || null);
    setDirty(!project.id);
    setVideos(project.videos || []);
    setReferences(book.flatMap(shot => shot.references || []));
    setError(null);
    installBoard(book);
  };

  const handleSubmit = async count => {
    if (busy || !config) return;
    setLoading(true);
    setError(null);
    try {
      const script = draft.source.trim();
      const visualStyle = draft.style === 'custom' ? draft.custom : stylePresets.find(p => p.value === draft.style)?.text;
      const board = await generateStoryboardApi(script, count, visualStyle, draft.refs, draft.planOnly || !config.imageAvailable,
        draft.target ? Number(draft.target) : undefined, draft.mode === 'manual');
      const name = script.split(/[|｜\n]/)[0].trim().replace(/[。！.]$/, '').slice(0, 40);
      open({ title: name || '未命名项目', style: visualStyle, storyboard: board });
      setReferences(draft.refs);
    } catch (err) { setError(err.message); }
    finally { setLoading(false); }
  };

  const startSample = async (sample, initial = 0) => {
    if (busy) return;
    setLoading(true);
    try { open(await exampleBoard(sample), initial); }
    catch (err) { setError(err.message); }
    finally { setLoading(false); }
  };

  const persist = async (board = storyboard, nextVideos = videos, id = currentStoryId) => {
    const saved = await saveGalleryApi({
      id: id || undefined, title,
      createdAt: savedStories.find(s => s.id === id)?.createdAt || new Date().toISOString(),
      shotCount: board.length, storyboard: board, style, videos: nextVideos,
    });
    setSavedStories(prev => [saved, ...prev.filter(s => s.id !== saved.id)]);
    setCurrentStoryId(saved.id);
    setDirty(false);
    return saved.id;
  };

  const handleSaveStory = async (leave = false) => {
    if (!storyboard || busy) return;
    setSaving(true);
    setError(null);
    try {
      await persist();
      if (leave) resetHome();
      else setNotice('项目已保存');
    }
    catch (err) { setError(err.message); }
    finally { setSaving(false); }
  };

  const handleGenerateVideo = async index => {
    if (!complete || !clips.length || busy) return;
    setVideoLoading(true);
    setRenderIndex(index);
    setError(null);
    try {
      const id = await persist();
      const result = await generateVideoApi(storyboard, index, clips.map(c => c.key));
      setClips(result.clips);
      if (result.videoUrl && !videos.some(v => v.url === result.videoUrl)) {
        const updated = [...videos, { url: result.videoUrl, clipKeys: result.clips.map(c => c.key), poster: storyboard[0].imageUrl, createdAt: new Date().toISOString() }];
        setDirty(true);
        setVideos(updated);
        await persist(storyboard, updated, id);
      }
      setFullscreenVideo(result.videoUrl || result.clips[index].videoPath);
    } catch (err) {
      setError(err.message);
    } finally {
      setVideoLoading(false);
      setRenderIndex(null);
    }
  };

  const saveChanges = async updated => {
    setDirty(true);
    installBoard(updated);
    setEditing(null);
    setError(null);
    if (currentStoryId) {
      setSaving(true);
      try { await persist(updated); }
      catch (err) { setError(err.message); }
      finally { setSaving(false); }
    }
  };

  const updateShot = (index, shot) => saveChanges(storyboard.map((prev, i) => i === index ? shot : prev));

  const redraw = (shot, index = editing) => regenerateShotImageApi({
    shot, style, heroSubject: storyboard[0]?.heroSubject || '',
    previousStyleHint: storyboard[index - 1]?.mode === 'flow' ? storyboard[index - 1].prompt : '',
  });

  const fillMissing = async () => {
    if (busy) return;
    setSaving(true);
    setError(null);
    const board = storyboard.slice();
    const useFirst = config?.imageProvider !== 'comfyui' && !references.length;
    try {
      for (const [i, shot] of board.entries()) {
        if (shot.locked || ready(shot)) continue;
        setProcessing(i);
        const refs = useFirst && shot.autoReference && !shot.references?.length && i && board[0].assetId
          ? [{ kind: 'character', name: '首镜人物', assetId: board[0].assetId, imageUrl: board[0].imageUrl }]
          : shot.references;
        const frame = { ...shot, references: refs };
        try {
          const asset = await redraw(frame, i);
          board[i] = { ...frame, ...asset, status: 'ready', error: null, demo: false };
        } catch (e) {
          board[i] = { ...frame, status: 'failed', error: e.message };
        }
        setDirty(true);
        installBoard(board.slice());
      }
      if (currentStoryId) await persist(board);
    } catch (e) { setError(e.message); }
    finally { setSaving(false); setProcessing(null); }
  };

  const openProject = async event => {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file || busy) return;
    setSaving(true);
    try { open(await importProject(file)); }
    catch (err) { setError(err instanceof SyntaxError ? '无法解析工程，请选择有效的 StoryGen JSON 文件。' : err.message); }
    finally { setSaving(false); }
  };

  const downloadProject = async () => {
    setSaving(true);
    setError(null);
    try { await exportProject(title, style, storyboard); setNotice('已导出分镜、素材和台词，成片请单独下载'); }
    catch (err) { setError(err.message); }
    finally { setSaving(false); }
  };

  const deleteStory = async () => {
    setSaving(true);
    try {
      setSavedStories(await deleteGalleryApi(removing.id));
      setNotice('已删除项目');
    } catch (err) { setError(err.message); }
    finally { setSaving(false); setRemoving(null); }
  };

  const actions = {
    edit: (i, voice = false) => {
      returnTarget.current = document.activeElement;
      setFocusVoice(voice);
      setEditing(i);
    },
    play: setFullscreenVideo, update: updateShot, render: handleGenerateVideo,
    review: setReviewIndex, saving: setSaving, fill: fillMissing,
    zoom: (shot, index) => setPreviewImage({ url: shot.imageUrl, name: imageName(shot, index), alt: shot.description }),
    hold: () => saveChanges(storyboard.map(s => s.locked ? s : { ...s, mode: 'hold', cutReason: undefined })),
    dub: dub => updateShot(0, { ...storyboard[0], dub }),
  };

  const saveRef = React.useRef();
  saveRef.current = handleSaveStory;
  useEffect(() => {
    if (!editingBoard) return;
    const key = e => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (!document.querySelector('[role=dialog]')) saveRef.current();
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [editingBoard]);

  return <div className="app-shell">
    <header className="topbar">
      <div className="top-inner row">
        {storyboard ? <div className="title-group">
          <Tool icon="back" label="返回项目首页" disabled={busy} onClick={home} />
          <button type="button" id="project-title" disabled={busy} title="编辑项目名称与风格"
            onClick={() => setSettings({ title, style })}><span>{title}</span><Icon name="edit" size={15} /></button>
          <span className="save-state" role="status">{saving ? '处理中…' : dirty ? '未保存' : '已保存'}</span>
        </div> : <div className="brand"><img src="/storygen.svg" alt="" />StoryGen <em>Atelier</em></div>}
        <div className="header-actions">
          {storyboard ? <>
            <Tool icon="save" disabled={busy} label="保存项目" onClick={() => handleSaveStory()}>保存{dirty && <i className="dirty-dot" aria-hidden="true" />}</Tool>
            <Tool icon="download" disabled={busy} label="导出项目" onClick={downloadProject}><span>导出项目</span></Tool>
          </> : <label className="tool asset-upload"><Icon name="up" />导入分镜
            <input type="file" accept=".json" aria-label="导入分镜" onChange={openProject} disabled={busy || !config} />
          </label>}
          <Tool icon="history" label="生成日志" onClick={() => setShowLogs(true)}><span>生成日志</span></Tool>
        </div>
      </div>
    </header>
    <div className="body-wrap">
      {notice && <div role="status" className="notice"><Icon name="check" />{notice}</div>}
      {!storyboard && (configFailed || galleryFailed) && <Alert color="red" role="alert" mb="md">
        {configFailed ? '工作台连接失败，请检查后端服务。' : '项目库读取失败，请检查连接。'}
        <Button variant="subtle" size="compact-sm" disabled={busy || galleryLoading} onClick={() => setConnect(n => n + 1)}>重新连接</Button>
      </Alert>}
      {error && <Alert color="red" role="alert" withCloseButton closeButtonLabel="关闭提示" onClose={() => setError(null)} mb="md">
        {error === 'Failed to fetch' || error === 'Load failed' ? '连接中断，请检查后端服务后重试。' : error}
      </Alert>}
      {storyboard ? <Workspace board={storyboard} startAt={startAt}
        paused={!!(settings || fullscreenVideo || showLogs || editing !== null || leaving || previewImage || reviewIndex !== null)} timeline={timeline} voice={voice} config={config} clips={clips}
        videos={videos} processing={processing} busy={busy} actions={actions} planError={planError}
        renderIndex={renderIndex} videoLoading={videoLoading} /> :
        <main><Start config={config} configFailed={configFailed} stories={savedStories} galleryLoading={galleryLoading} busy={busy} loading={loading}
          onCreate={handleSubmit} onOpen={open} onRemove={setRemoving} onSample={startSample}
          onPreview={shots => { setPreviewIndex(0); setPreviewBoard(shots); }}
          library={library} single={single} referenceLimit={referenceLimit} presets={stylePresets} draft={draft} setDraft={setDraft} /></main>}
    </div>
    {editing !== null && <ShotEditor focusVoice={focusVoice} shot={storyboard[editing]} index={editing} last={editing === storyboard.length - 1}
      config={config} single={single} referenceLimit={referenceLimit} library={library} onSave={shot => updateShot(editing, shot)}
      onClose={() => setEditing(null)} onRedraw={redraw} />}
    {reviewIndex !== null && clips[reviewIndex] && <ClipReview storyboard={storyboard} index={reviewIndex}
      clip={clips[reviewIndex]} model={config.review} onClose={() => setReviewIndex(null)} />}
    <Modal opened={!!previewBoard} title="静帧预演" size="xl" centered onClose={() => setPreviewBoard(null)}>
      {previewBoard && <Player board={previewBoard} select={setPreviewIndex} index={previewIndex} autoPlay preview />}
    </Modal>
    <Modal opened={!!settings} onClose={() => setSettings(null)} title="项目设置" centered>
      {settings && <form onSubmit={e => {
        e.preventDefault();
        if (!settings.title.trim()) return;
        if (title !== settings.title.trim() || style !== settings.style) setDirty(true);
        setTitle(settings.title.trim());
        setStyle(settings.style);
        setSettings(null);
      }}>
        <Stack>
          <TextInput label="项目名称" data-autofocus value={settings.title} required
            onChange={e => setSettings({ ...settings, title: e.target.value })} />
          <Textarea label="画面风格" description="下次生成或重绘图片时生效。" value={settings.style}
            onChange={e => setSettings({ ...settings, style: e.target.value })} autosize minRows={2} maxRows={6} />
          <Button type="submit" className="primary" disabled={!settings.title.trim()}>应用修改</Button>
        </Stack>
      </form>}
    </Modal>
    <Modal opened={leaving} centered onClose={() => setLeaving(false)} title="保存后再离开？">
      <p>「{title}」还有未保存的改动。</p>
      <Group mt="lg" justify="flex-end">
        <Button variant="subtle" data-intent="danger" onClick={resetHome}>放弃改动</Button>
        <Button variant="default" data-autofocus onClick={() => setLeaving(false)}>取消</Button>
        <Button className="primary" onClick={() => { setLeaving(false); handleSaveStory(true); }}>保存并返回</Button>
      </Group>
    </Modal>
    <Modal opened={!!removing} centered onClose={() => setRemoving(null)} title="删除项目？">
      <p>将从项目库删除「{removing?.title}」。此操作无法撤销，已导出的文件不受影响。</p>
      <Group mt="lg" justify="flex-end">
        <Button data-autofocus variant="default" disabled={busy} onClick={() => setRemoving(null)}>取消</Button>
        <Button data-intent="danger" loading={saving} onClick={deleteStory}>确认删除</Button>
      </Group>
    </Modal>
      <Modal
        opened={showLogs}
        onClose={() => setShowLogs(false)}
        fullScreen
        radius={0}
        transitionProps={{ transition: 'fade', duration: 200 }}
      >
        <VideoLogs onBack={() => setShowLogs(false)} />
      </Modal>

      <Modal
        opened={!!fullscreenVideo} title="视频预览"
        onClose={() => setFullscreenVideo(null)}
        size="xl"
        radius="lg"
        centered
        padding="md"
        withCloseButton
        classNames={{ body: 'video-modal-body' }}
      >
        {fullscreenVideo && <Stack gap="sm">
          <video src={fullscreenVideo} controls autoPlay style={{ width: '100%', maxHeight: '60vh' }} />
          <Group justify="space-between" px="md" pb="md">
            <a href={fullscreenVideo} target="_blank" rel="noreferrer" download>打开 / 下载 MP4</a>
          </Group>
          {fullscreenVideo.includes('/full_story_') && <MixPanel key={fullscreenVideo} voice={matchesVideo ? voice : undefined} url={fullscreenVideo} onSave={async mix => {
            const updated = [...videos, { url: mix.url, poster: videos.find(v => v.url === fullscreenVideo)?.poster, createdAt: new Date().toISOString() }];
            await persist(storyboard, updated);
            setVideos(updated);
            setFullscreenVideo(mix.url);
          }} />}
        </Stack>}
      </Modal>

    <Modal opened={!!previewImage} onClose={() => setPreviewImage(null)} size="85vw"
      title="查看画面" centered>
      {previewImage && <>
        <img className="large-image" src={previewImage.url} alt={previewImage.alt} />
        <a className="tool" href={previewImage.url} target="_blank" rel="noreferrer" download={previewImage.name}>
          <Icon name="download" /> 打开 / 下载图片
        </a>
      </>}
    </Modal>
  </div>;
}

export default App;
