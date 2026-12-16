import React, { useState } from 'react';
import { Alert, Button, Group, Text } from '@mantine/core';
import { dubApi } from './api';

export const voiceTimeline = (board, clips) => board.map((shot, i) => ({
  line: shot.line ?? shot.description ?? '',
  speaker: shot.speaker || 'narrator',
  duration: clips[i]?.duration ?? shot.duration,
}));

export default function VoiceDesk({ config, timeline, saved, disabled, onSave, onBusy, picks, setPicks }) {
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  const roles = [...new Set(timeline.filter(row => row.line.trim() && row.speaker !== 'silent')
    .map(row => row.speaker))];
  const cast = roles.filter(r => r !== 'narrator');
  const mapping = Object.fromEntries(roles.map(name => [name, Object.hasOwn(picks, name) ? picks[name] :
    name === 'narrator' ? 0 : 1 + cast.indexOf(name) % 4]));
  const current = saved && roles.every(name => saved.mapping?.[name] === mapping[name]);
  const makeVoice = async () => {
    if (disabled || working) return;
    setError('');
    setWorking(true);
    onBusy(true);
    try {
      const audio = await dubApi(timeline, mapping, config.paid);
      await onSave({ ...audio, mapping, key: JSON.stringify(timeline) });
    } catch (e) { setError(e.message); }
    finally { setWorking(false); onBusy(false); }
  };
  if (!config.available && !saved) return <Text size="sm" mb="md" c="dimmed">
    自动配音未启用。可在成片播放窗口上传旁白和音乐。
  </Text>;
  return <section className="voice-desk">
    <Group justify="space-between" gap="sm">
      <div>
        <Text fw={600} size="sm">分角色配音 · {timeline.reduce((n, row) => n + row.duration, 0)} 秒</Text>
        <Text size="xs" c="dimmed">
          {config.paid ? '生成时会把台词发给 MiniMax，按服务商规则计费。' : '使用 macOS 本地语音。'}
          可在各镜头中调整台词，合成后在播放窗口加入配音。
        </Text>
      </div>
      {config.available && <Button variant="default" loading={working}
        disabled={disabled || !roles.length} onClick={makeVoice}>
        {config.paid ? '使用 MiniMax 付费配音' : '生成配音与字幕'}
      </Button>}
    </Group>
    {config.available && <Group mt="xs" gap="sm">
      {roles.map(name => <label key={name}>{name === 'narrator' ? '旁白' : name}
        <select value={mapping[name]} disabled={disabled} onChange={e => setPicks({ ...picks, [name]: +e.target.value })}>
          {config.voices.map((v, i) => <option key={v} value={i}>
            {v.replace(' (Chinese (China mainland))', '').replace('Chinese (Mandarin)_', '')}
          </option>)}
        </select>
      </label>)}
    </Group>}
    {error && <Alert color="red" mt="xs">{error}</Alert>}
    {saved && <Group gap="md" mt="sm">
      <audio controls src={saved.url} aria-label="配音试听" />
      <a href={saved.url} download target="_blank" rel="noreferrer">配音 WAV</a>
      <a href={saved.subtitleUrl} download target="_blank" rel="noreferrer">字幕 SRT</a>
      {!current && <Text size="xs" c="yellow">音色已调整，重新生成后替换当前配音。</Text>}
    </Group>}
  </section>;
}
