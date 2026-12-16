import React from 'react';

const strokes = {
  back: 'M20 12H4m7-7-7 7 7 7',
  next: 'M4 12h16m-7-7 7 7-7 7',
  forward: 'm9 5 7 7-7 7',
  left: 'm15 5-7 7 7 7',
  down: 'm5 9 7 7 7-7',
  up: 'M12 16V3m-5 5 5-5 5 5M4 14v5a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5',
  download: 'M12 3v13m-5-5 5 5 5-5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4',
  save: 'M4 3h12l5 5v12H3V3h1ZM8 3v6h7V3m-8 17v-7h10v7',
  clock: 'M3 12a9 9 0 1 0 18 0 9 9 0 0 0-18 0Zm9-5v5l4 2',
  history: 'M3 5v5h5m-5 0a9 9 0 1 1 1 7m8-10v5l3.5 2',
  edit: 'm4 16 12-12a2 2 0 0 1 3 0l1 1a2 2 0 0 1 0 3L8 20l-5 1zm10-10 4 4M13 21h8',
  lock: 'M5 10h14v11H5zm3 0V7a4 4 0 1 1 8 0v3m-4 4v3',
  unlock: 'M5 10h14v11H5zm3 0V7a4 4 0 1 1 8 0m-4 7v3',
  trash: 'M3 6h18m-15 0 1 15h10l1-15m-9 0V3h6v3m-5 4v7m4-7v7',
  expand: 'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6',
  grid: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zm11 0h7v7h-7z',
  film: 'M3 4h18v16H3zM7 4v16M17 4v16M3 9h4m-4 6h4m10 0h4m-4-6h4',
  board: 'M3 4h18v16H3zM15 4v16M3 15h12',
  voice: 'M3 10v4m4-8v12M12 3v18m5-14v10m4-7v4',
  play: 'M6 4 20 12 6 20Z',
  pause: 'M6 4h4v16H6zm8 0h4v16h-4z',
  layers: 'm12 3 10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5',
  photo: 'M3 4h18v16H3zm0 13 5-5 4 4 3-3 6 6M14 9a1.5 1.5 0 1 0 3 0 1.5 1.5 0 0 0-3 0z',
  close: 'M6 6l12 12M18 6 6 18',
  check: 'm4 12 5 5L20 6',
  plus: 'M5 12h14M12 5v14',
  add: 'M4 6h9M4 12h8M4 18h6m3-1h8m-4-4v8',
  folder: 'M3 5h7l2 3h9v12H3z',
  settings: 'M3 7h4m4 0h10M3 17h10m4 0h4M7 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0m6 10a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
};

export function Icon({ name, size = 18 }) {
  const solid = name === 'play' || name === 'pause';
  return <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false"
    fill={solid ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={solid ? 1 : 1.7}
    strokeLinecap="round" strokeLinejoin="round"><path d={strokes[name]} /></svg>;
}

export function Tool({ icon, label, children, className = '', ...props }) {
  return <button type="button" className={'tool ' + className} aria-label={label} title={label} {...props}>
    {icon && <Icon name={icon} />}{children}
  </button>;
}

export const pad = n => String(n).padStart(2, '0');
export const clock = n => pad(Math.floor(n / 60)) + ':' + pad(Math.floor(n % 60));
export const durationOf = board => board.reduce((sum, shot) => sum + (Number(shot.duration) || 6), 0);
export const speakerName = name => name === 'silent' ? '无台词' : name && name !== 'narrator' ? name : '旁白';
export const imageName = (shot, index) => 'shot_' + pad(index + 1) + '.' + (shot.assetId?.split('.').pop() || 'png');
