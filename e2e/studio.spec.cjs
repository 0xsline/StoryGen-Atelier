const { test, expect } = require('@playwright/test');
const path = require('node:path');
const photo = n => path.resolve(__dirname, '../frontend/public/images/shot' + n + '.jpg');

test('script to local film and portable project round trip', async ({ page }, info) => {
  await page.goto('/');
  await page.getByRole('button', { name: '手写分镜' }).click();
  await page.getByRole('textbox').first().fill('出发｜旁白｜今天出发。\n抵达｜无台词｜');
  await expect(page.locator('.count-readout')).toContainText('2 镜');
  await page.getByRole('button', { name: '创建分镜' }).click();
  await expect(page.locator('.filmstrip button')).toHaveCount(2);
  await expect(page.locator('.missing-note')).toContainText('还缺 2 张画面');
  const assemble = page.getByRole('button', { name: '合成成片' });
  await expect(assemble).toBeDisabled();
  for (let i = 1; i <= 2; i++) {
    await page.locator('.filmstrip button').nth(i - 1).click();
    await page.locator('.is-draft').click();
    const editor = page.getByRole('dialog');
    await editor.locator('label').filter({ hasText: '上传替换' }).locator('input').setInputFiles(photo(i));
    await expect(editor.locator('.editor-frame')).toBeVisible();
    await editor.getByText('保存修改').click();
  }
  await expect(assemble).toBeEnabled();
  const downloading = page.waitForEvent('download');
  await page.getByText('导出项目', { exact: true }).click();
  const file = info.outputPath('project.json');
  await (await downloading).saveAs(file);
  await assemble.click();
  const movie = page.getByRole('dialog').locator('video');
  await expect(movie).toBeVisible({ timeout: 60000 });
  await expect.poll(() => movie.evaluate(v => v.videoWidth)).toBe(1920);
  expect(await movie.evaluate(v => v.duration)).toBeCloseTo(12, 1);
  await page.keyboard.press('Escape');
  await page.reload();
  await page.locator('input[accept=".json"]').setInputFiles(file);
  await expect(page.locator('.filmstrip img')).toHaveCount(2);
  await expect(page.locator('.plan-summary')).toContainText('复用 2 段');
  await expect(page.locator('.shot-prompt').first()).toContainText('今天出发。');
});

test('optional live director keeps a solo shot distinct from a two-shot', async ({ page }) => {
  test.skip(process.env.TEST_OLLAMA !== '1', 'Requires a running Ollama server and downloaded model');
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'AI 分镜' })).toHaveAttribute('aria-pressed', 'true');
  const form = page.locator('form');
  await form.locator('details summary').click();
  for (let i = 1; i <= 2; i++) {
    await form.locator('input[type=file]').setInputFiles(photo(i));
    await form.getByLabel('角色名称 ' + i).fill(i === 1 ? '小橙' : '小蓝');
  }
  await form.locator('textarea').fill('二人发现一封信。｜旁白｜来信了。\n只有小蓝展开信纸。｜小蓝｜是一颗星！');
  await form.locator('.mantine-NumberInput-input').fill('2');
  const reply = page.waitForResponse(r => r.url().endsWith('/storyboard/generate'));
  await form.getByText('生成分镜草稿').click();
  const result = await (await reply).json();
  expect(result.status, result.error).toBe('draft');
  expect(result.storyboard.map(s => s.references.map(r => r.name))).toEqual([['小橙', '小蓝'], ['小蓝']]);
  expect(result.storyboard[0].mode).not.toBe('flow');
  await page.getByRole('button', { name: '下一镜' }).click();
  await expect(page.locator('.script-readout')).toContainText('小蓝');
  await expect(page.locator('.script-readout')).toContainText('是一颗星！');
  await expect(page.locator('.filmstrip button')).toHaveCount(2);
  await expect(page.locator('.missing-note')).toContainText('还缺 2 张画面');
});

async function openSample(page) {
  await page.goto('/');
  await page.getByRole('button', { name: '示例项目', exact: true }).click();
  await page.getByRole('button', { name: '载入示例分镜' }).click();
  await expect(page.locator('.filmstrip img')).toHaveCount(4);
  await expect(page.locator('.plan-summary')).toContainText('共 20 秒');
}

test('keyboard, playback, alternate views, discarded edits and leaving an unsaved board', async ({ page }) => {
  await openSample(page);
  const frame = page.locator('.filmstrip button').nth(1);
  await page.locator('.filmstrip button').first().press('ArrowRight');
  await expect(frame).toBeFocused();
  await expect(page.locator('.inspector')).toContainText('交给你');
  await page.getByRole('button', { name: '播放预演' }).click();
  await expect(page.locator('.transport .time').first()).toHaveText('00:05');
  await page.locator('.transport').getByRole('button', { name: '暂停预演' }).click();
  await page.getByRole('button', { name: '网格视图' }).click();
  await expect(page.locator('.studio-shot')).toHaveCount(4);
  await page.locator('.grid-thumb').nth(2).click();
  const edit = page.getByRole('button', { name: '编辑镜头' });
  await edit.click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('台词', { exact: true }).fill('不应保留');
  await page.keyboard.press('Escape');
  await dialog.getByText('放弃修改').click();
  await expect(edit).toBeFocused();
  await expect(page.locator('.script-readout')).not.toContainText('不应保留');
  await page.getByRole('button', { name: '锁定镜头', exact: true }).click();
  await expect(edit).toBeDisabled();
  await page.getByRole('button', { name: '解锁镜头' }).click();
  await expect(edit).toBeEnabled();
  await page.getByRole('button', { name: '返回项目首页' }).click();
  await dialog.getByText('取消').click();
  await expect(page.locator('.inspector')).toContainText('镜头 03');
  await page.getByRole('button', { name: '返回项目首页' }).click();
  await dialog.getByText('放弃改动').click();
  await expect(page.getByRole('heading', { name: '新建项目' })).toBeVisible();
});

test('touch widths, project naming, save / reopen and delete confirmation', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openSample(page);
  const title = '夜航' + Date.now();
  await page.locator('#project-title').click();
  await page.getByLabel('项目名称').fill(title);
  await page.getByRole('button', { name: '应用修改' }).click();
  await page.getByRole('button', { name: '保存项目' }).click();
  await expect(page.locator('.save-state')).toHaveText('已保存');
  for (const width of [320, 390, 768, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
  await page.getByRole('button', { name: '返回项目首页' }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  const recent = page.getByRole('button', { name: '打开最近项目 ' + title });
  await expect(recent).toBeInViewport({ ratio: 1 });
  await recent.click();
  await expect(page.locator('#project-title')).toContainText(title);
  await page.getByRole('button', { name: '返回项目首页' }).click();
  await page.setViewportSize({ width: 1280, height: 844 });
  await page.getByRole('button', { name: '预览镜头 3' }).click();
  await page.getByRole('button', { name: '继续编辑' }).click();
  await expect(page.locator('.inspector')).toContainText('镜头 03');
  await page.getByRole('button', { name: '返回项目首页' }).click();
  const remove = page.getByRole('button', { name: '删除项目 ' + title });
  await remove.click();
  await page.getByRole('dialog').getByText('取消').click();
  await expect(remove).toBeVisible();
  await remove.click();
  await page.getByRole('dialog').getByText('确认删除').click();
  await expect(remove).toHaveCount(0);
});

test('failed writes keep the board recoverable and allow a retry', async ({ page }) => {
  await openSample(page);
  await page.route('**/api/gallery', route => route.fulfill({ status: 503, json: {} }), { times: 1 });
  await page.getByRole('button', { name: '保存项目' }).click();
  await expect(page.getByRole('alert')).toContainText('改动仍在当前页面');
  await expect(page.locator('.save-state')).toHaveText('未保存');
  await page.keyboard.press('Control+s');
  await expect(page.locator('.save-state')).toHaveText('已保存');
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('landscape sample can repeat frames, edit and use the selected duration', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: '示例项目', exact: true }).click();
  await page.getByRole('button', { name: /山海之间/ }).click();
  await page.getByLabel('镜头数量').fill('6');
  await page.getByRole('textbox', { name: '单镜时长' }).click();
  await page.getByRole('option', { name: '4 秒' }).click();
  await page.getByRole('button', { name: '载入示例分镜' }).click();
  await expect(page.locator('.filmstrip img')).toHaveCount(6);
  await expect(page.locator('.plan-summary')).toContainText('共 24 秒');
  await page.locator('.filmstrip button').first().press('End');
  await expect(page.locator('.filmstrip button').last()).toBeFocused();
  await page.getByRole('button', { name: '编辑镜头' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('镜头描述', { exact: true }).fill('夜里的星轨');
  await dialog.getByText('保存修改').click();
  await expect(page.locator('.inspector')).toContainText('夜里的星轨');
});

test.describe('touch with reduced motion', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });

  test('AI creation defaults to draft and keeps input when switching modes', async ({ page }) => {
    await page.route('**/api/storyboard/config', async route => {
      const original = await route.fetch();
      await route.fulfill({ response: original, json: { ...await original.json(), demo: false, text: 'fixture', imageAvailable: true } });
    });
    const requests = [];
    await page.route('**/api/storyboard/generate', route => {
      requests.push(route.request().postDataJSON());
      return route.fulfill({ json: { status: 'draft', storyboard: ['收信', '回信'].map((description, i) => ({
        shot: i + 1, description, prompt: description, mode: 'hold', duration: 4, speaker: 'silent', status: 'draft',
      })) } });
    });
    await page.goto('/');
    await expect(page.getByLabel('先审剧本，暂不生图')).toBeChecked();
    await page.getByLabel('故事描述').fill('两个机器人回信');
    await page.getByRole('button', { name: '手写分镜' }).tap();
    await expect(page.locator('#script')).toHaveValue('两个机器人回信');
    await expect(page.getByRole('button', { name: '创建分镜' })).toBeDisabled();
    await page.getByRole('button', { name: 'AI 分镜' }).tap();
    await page.getByLabel('镜头数量').fill('2');
    await page.getByRole('button', { name: '生成分镜草稿' }).tap();
    await expect(page.locator('.filmstrip button')).toHaveCount(2);
    expect(requests).toEqual([expect.objectContaining({ shotCount: 2, planOnly: true, manual: false, sentence: '两个机器人回信' })]);
    await page.getByRole('button', { name: '下一镜' }).tap();
    await expect(page.locator('.inspector')).toContainText('回信');
    await expect(page.locator('.stage')).toBeInViewport({ ratio: 1 });
    await expect(page.locator('.filmstrip')).toBeInViewport({ ratio: 1 });
  });
});

test('a connection failure still allows writing and reconnecting without losing the draft', async ({ page }) => {
  await page.route('**/api/storyboard/config', route => route.fulfill({ status: 503, json: {} }));
  await page.goto('/');
  await expect(page.getByRole('alert')).toContainText('工作台连接失败');
  const source = '灯亮了。\n星星也亮了。';
  await page.getByLabel('分镜脚本').fill(source);
  await page.unroute('**/api/storyboard/config');
  await page.getByRole('button', { name: '重新连接' }).click();
  await expect(page.locator('#script')).toHaveValue(source);
  await expect(page.getByRole('button', { name: '创建分镜' })).toBeEnabled();
  await expect(page.getByRole('alert')).toHaveCount(0);
});
