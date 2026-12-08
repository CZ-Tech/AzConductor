/**
 * 端到端冒烟：真实 Chromium（本机 Edge/Chrome）+ vite preview 产物 + 本地 mock 机器人。
 * 运行：npm run build && npm run e2e
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { chromium, type Browser, type Page } from 'playwright-core';
import { existsSync } from 'node:fs';
import { MockRobotServer, seedSampleRobot } from '../src/tools/mock-robot';
import { makeNode } from '../src/core/node';

const PORT = 4173;
const log = (m: string) => process.stdout.write(`[e2e] ${m}\n`);
let failures = 0;
function check(cond: unknown, msg: string) {
  if (cond) log(`PASS ${msg}`); else { failures++; log(`FAIL ${msg}`); }
}

function findBrowser(): string | undefined {
  const c = [
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ];
  return c.find(existsSync);
}

async function waitUrl(url: string, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { if ((await fetch(url)).ok) return; } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`timeout waiting for ${url}`);
}

async function until(fn: () => Promise<boolean> | boolean, what: string, ms = 10000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  log(`  (timeout) ${what}`);
  return false;
}

async function fieldBox(page: Page) {
  const b = await page.locator('.ed-field .field-svg').boundingBox();
  if (!b) throw new Error('no field svg');
  return b;
}

/** 打开路径卡片的「更多操作」菜单并选择一项。 */
async function cardAction(page: Page, routeName: string, item: string) {
  const c = page.locator('.route-card', { hasText: routeName }).first();
  await c.getByRole('button', { name: '更多操作' }).click();
  await c.getByRole('menuitem', { name: item, exact: true }).click();
}

async function main() {
  const robot = new MockRobotServer({ host: '127.0.0.1', poseHz: 30, runDurationMs: 30_000 }); // 回合都以 STOP 结束；指令 OpMode 需要足够长的 RUNNING 窗口
  seedSampleRobot(robot);
  robot.setCommands([...robot.commands, {
    name: 'optional.flag', paramNames: ['on'], paramTypes: ['boolean'], paramDefaults: [null],
    signatures: [
      { paramNames: [], paramTypes: [], paramDefaults: [] },
      { paramNames: ['on'], paramTypes: ['boolean'], paramDefaults: [null] },
    ],
    acceptedArgCounts: [0, 1], hasUnifiedSignature: true, requiredParamCount: 0, paramRequired: [false],
  }]);
  await robot.start(0);
  log(`mock robot ${robot.url} routes=${robot.routeNames.join(',')} opmodes=${robot.opModes.map((o) => o.name).join(',')}`);

  const preview: ChildProcess = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--port', String(PORT), '--strictPort'], { stdio: 'ignore' });
  let browser: Browser | undefined;
  try {
    await waitUrl(`http://localhost:${PORT}/`);
    const exe = findBrowser();
    browser = await chromium.launch({ headless: true, ...(exe ? { executablePath: exe } : { channel: 'chrome' }) });
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
    const page = await ctx.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) errors.push(m.text()); });
    await ctx.addInitScript((addr) => {
      if (!localStorage.getItem('az.settings')) localStorage.setItem('az.settings', JSON.stringify({ robotAddress: addr, fieldMap: '27', lastRunRoute: '' }));
    }, robot.url);

    await page.goto(`http://localhost:${PORT}/#/`);
    check(await until(async () => (await page.locator('.conn').innerText()).includes('已连接'), 'connected chip'), '连接 mock 机器人后顶栏显示已连接');

    // 机器人上的示例路径应自动拉取到本地
    const remote0 = robot.routeNames[0]!;
    check(await until(async () => (await page.locator('.route-card').count()) >= robot.routeNames.length, 'pulled routes'), `机器上的 ${robot.routeNames.length} 条路径自动同步到本地`);
    check(await page.locator('.route-card', { hasText: remote0 }).count() === 1, `本地出现路径 ${remote0}`);

    // 新建路径并编辑
    await page.getByRole('button', { name: /新建路径/ }).click();
    await page.locator('dialog input[type=text]').fill('E2E 路径');
    await page.locator('dialog button[type=submit]').click();
    await page.waitForURL(/#\/edit\//);
    check(await page.locator('.ed-title').innerText() === 'E2E 路径', '进入编辑器');

    const box = await fieldBox(page);
    const at = (fx: number, fy: number) => ({ x: box.x + box.width * fx, y: box.y + box.height * fy });
    // 点击空白添加 3 个点（首点是新建时自带的）
    for (const [fx, fy] of [[0.3, 0.3], [0.6, 0.5], [0.8, 0.8]] as const) {
      const p = at(fx, fy);
      await page.mouse.click(p.x, p.y);
    }
    check(await page.locator('.node-list li').count() === 4, '点击场地添加控制点（共 4 个）');
    const selectedRows = page.locator('.node-list .node-sum[aria-pressed=true]');
    const rowAt = (i: number) => page.locator('.node-list li').nth(i).locator('.node-sum');
    const dots = page.locator('.ed-field [data-kind=node]');
    const routeLayer = page.locator('.ed-field .ed-path');
    check(await selectedRows.count() === 0, '点击场地新增节点不会自动选中');
    await dots.nth(1).click();
    check(await selectedRows.count() === 0 && await dots.count() === 4, '单击画布节点不选中，也不新增节点');

    const more = page.getByRole('button', { name: '更多操作' });
    const toggleFocus = async (expected: boolean) => {
      await more.click();
      const option = page.getByRole('menuitemcheckbox', { name: '聚焦选中点' });
      await option.click();
      check(await option.getAttribute('aria-checked') === String(expected), `${expected ? '开启' : '关闭'}聚焦模式`);
      await more.click();
    };
    await toggleFocus(true);
    check(await dots.count() === 4 && await routeLayer.getAttribute('opacity') === '1', '没选中节点时保留完整画布');
    await rowAt(1).click();
    check(await selectedRows.count() === 1 && await dots.count() === 1 && await dots.first().getAttribute('data-i') === '1' &&
      Number(await routeLayer.getAttribute('opacity')) < 1 && await page.locator('.node-list li').count() === 4, '聚焦只保留侧栏选中点，淡化路径，侧栏列表完整');
    await rowAt(2).click();
    check(await dots.count() === 1 && await dots.first().getAttribute('data-i') === '2', '在侧栏切换选中点会更新聚焦');
    await rowAt(2).click();
    check(await dots.count() === 4 && await routeLayer.getAttribute('opacity') === '1', '取消选中后恢复完整画布');
    await rowAt(1).click();
    await toggleFocus(false);
    check(await dots.count() === 4 && await routeLayer.getAttribute('opacity') === '1', '关闭聚焦后恢复完整画布');
    await dots.nth(2).click();
    check(await rowAt(1).getAttribute('aria-pressed') === 'true' && await rowAt(2).getAttribute('aria-pressed') === 'false', '单击其他画布节点不改变侧栏选中');
    await rowAt(1).click();

    // 拖动第 2 个节点
    const before = await page.locator('.node-list li').nth(1).locator('.node-sum span').innerText();
    const dot = page.locator('[data-kind=node][data-i="1"]');
    const db = (await dot.boundingBox())!;
    await page.mouse.move(db.x + db.width / 2, db.y + db.height / 2);
    await page.mouse.down();
    await page.mouse.move(db.x + db.width / 2 + 40, db.y + db.height / 2 + 30, { steps: 6 });
    await page.mouse.up();
    const after = await page.locator('.node-list li').nth(1).locator('.node-sum span').innerText();
    check(before !== after, `拖动节点改变坐标 (${before} → ${after})`);
    check(await selectedRows.count() === 0, '拖动未选中的画布节点不会选中它');
    await page.keyboard.press('Control+z');
    const undone = await page.locator('.node-list li').nth(1).locator('.node-sum span').innerText();
    check(undone === before, '撤销恢复拖动前坐标');
    await page.keyboard.press('Control+y');

    // 侧栏快速编辑：回车提交，一次提交对应一步撤销；坐标限制在场地内
    const row1 = page.locator('.node-list li').nth(1);
    if (await row1.locator('.node-detail').count() === 0) await row1.locator('.node-sum').click();
    const beforeQuick = await row1.locator('.node-sum span').innerText();
    const quickX = row1.locator('.nq input').first();
    await quickX.fill('500');
    await quickX.press('Enter');
    check((await row1.locator('.node-sum span').innerText()).startsWith('72.00,'), '快速编辑提交并限制在场地内');
    await quickX.evaluate((el) => (el as HTMLInputElement).blur());
    await page.keyboard.press('Control+z');
    check(await row1.locator('.node-sum span').innerText() === beforeQuick, '快速编辑可一步撤销');

    // 编辑器菜单：切换场地地图不会关闭菜单，Esc 关闭
    await page.getByRole('button', { name: '更多操作' }).click();
    await page.getByRole('menuitemradio', { name: '2026 赛季' }).click();
    check((await page.locator('.ed-field image').getAttribute('href'))?.includes('MAP26'), '菜单切换场地地图');
    await page.getByRole('menuitemradio', { name: '2027 赛季' }).click();
    await page.keyboard.press('Escape');
    check(await page.getByRole('menuitem', { name: '导出 JSON' }).count() === 0, 'Esc 关闭菜单');

    // 空格：焦点在按钮上时激活按钮，而不是触发播放
    const timeBefore = await page.locator('.timeline .time').innerText();
    await page.getByRole('button', { name: '更多操作' }).focus();
    await page.keyboard.press('Space');
    check(await page.getByRole('menuitem', { name: '导出 JSON' }).isVisible(), '空格可激活聚焦的按钮');
    await page.keyboard.press('Escape');
    await new Promise((r) => setTimeout(r, 200));
    check(await page.locator('.timeline .time').innerText() === timeBefore, '空格激活按钮时不触发回放');

    // 右键编辑：设置到点等待并保存
    await page.locator('[data-kind=node][data-i="2"]').click({ button: 'right' });
    await page.locator('dialog').waitFor();
    check(await rowAt(2).getAttribute('aria-pressed') === 'false', '右键仍可打开编辑，但不选中节点');
    await page.locator('#nf-delayAfterArrive').fill('1.5');
    await page.locator('dialog button[type=submit]').click();
    await page.locator('dialog').waitFor({ state: 'detached', timeout: 3000 }).catch(async () => {
      log(`  dialog errors: ${(await page.locator('dialog .field-error').allInnerTexts()).join(' | ')}; page errors: ${errors.join(' | ')}`);
      await page.screenshot({ path: 'e2e/fail.png' });
      throw new Error('node editor did not close');
    });
    const total = await page.locator('.side-head .muted').innerText();
    check(/总时长/.test(total), `编辑节点后总时长刷新：${total}`);

    // 首尾点高亮停车预设，不允许切换；中间点仍可选择。
    const parkingPreset = page.getByRole('button', { name: '停车点', exact: true });
    const passingPreset = page.getByRole('button', { name: '通过点', exact: true });
    const isSelectedPreset = async (button: typeof parkingPreset) =>
      await button.getAttribute('aria-pressed') === 'true' && await button.locator('svg').isVisible();
    for (const index of [0, 3]) {
      await page.locator(`[data-kind=node][data-i="${index}"]`).click({ button: 'right' });
      await page.locator('dialog').waitFor();
      check(await isSelectedPreset(parkingPreset) && await parkingPreset.isDisabled() && await passingPreset.isDisabled(), `${index === 0 ? '首点' : '尾点'}固定停车，显示选中勾和锁定状态`);
      check((await page.locator('dialog .preset-lock').innerText()).includes('路线首尾固定停车') &&
        (await page.locator('#nf-tangent-target').innerText()).includes('0.00 in/s'), '固定停车有明确提示且到点速度为零');
      await page.getByRole('button', { name: '取消', exact: true }).click();
      await page.locator('dialog').waitFor({ state: 'detached' });
    }

    // 可选字段必须能从已有值清空：先保存非空值，再清空、保存并重新打开。
    const node2 = page.locator('[data-kind=node][data-i="2"]');
    const optionalValues = { maxSpeed: '30', brakeZoneIn: '12', brakeForwardPower: '0.5' };
    const openNode2 = async () => {
      await node2.click({ button: 'right' });
      await page.locator('dialog').waitFor();
      const toggle = page.locator('dialog .nf-toggle');
      if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
    };
    await openNode2();
    check(await page.locator('#nf-endSpeed').count() === 0, '不再显示独立的到点速度输入框');
    check(await page.locator('#nf-tangentSpeedRatio').count() === 0, '节点不提供逐点速度比例输入框');
    check(await isSelectedPreset(passingPreset) && await parkingPreset.isEnabled(), '中间点默认明确选中通过点，可切换');
    await page.getByRole('button', { name: '取消' }).click();
    await rowAt(2).click();
    const handle = await page.locator('[data-kind=handle][data-i="2"]').boundingBox();
    if (!handle) throw new Error('no tangent handle');
    const hx = handle.x + handle.width / 2, hy = handle.y + handle.height / 2;
    await page.mouse.move(hx, hy);
    await page.mouse.down();
    await page.mouse.move(hx, hy + 24, { steps: 4 });
    await page.mouse.up();
    await openNode2();
    const draggedDx = Number(await page.locator('#nf-dx').inputValue());
    const draggedDy = Number(await page.locator('#nf-dy').inputValue());
    check(draggedDx !== 50 && (await page.locator('#nf-tangent-target').innerText()).includes(Math.min(50, Math.hypot(draggedDx, draggedDy)).toFixed(2)), '拖动橙柄后切线不受全局速度上限限制');
    await page.locator('#nf-dx').fill('3');
    await page.locator('#nf-dy').fill('4');
    for (const [key, value] of Object.entries(optionalValues)) await page.locator(`#nf-${key}`).fill(value);
    await page.locator('dialog button[type=submit]').click();
    await page.locator('dialog').waitFor({ state: 'detached' });
    const uploaded = async (speed: number, otherInteriorSpeed: number) => {
      const response = await fetch(`${robot.url}/api/v2/routes/${encodeURIComponent('E2E 路径')}`, { headers: { 'X-Az-Session': robot.sessionToken! } });
      if (!response.ok) return false;
      const { frames } = await response.json() as { frames: { x?: number; endSpeed?: number; brakeZoneIn?: number }[] };
      const points = frames.filter((frame) => frame.x !== undefined);
      return points[0]?.endSpeed === 0 && points[3]?.endSpeed === 0 && points[1]?.endSpeed === otherInteriorSpeed &&
        points[2]?.endSpeed === speed && points[2].brakeZoneIn === 12;
    };
    check(await until(() => uploaded(5, 50), 'default speeds uploaded'), '机器人收到首尾零速，中间点按全局比例计算');
    await page.getByRole('button', { name: /^设置：/ }).click();
    const ratioInput = page.locator('#set-tangent-speed-ratio');
    await ratioInput.fill('-1');
    const saveRatio = page.getByRole('button', { name: '保存比例' });
    check(await saveRatio.isDisabled(), '全局比例拒绝负值');
    await ratioInput.fill('0.5');
    await saveRatio.click();
    await page.getByRole('button', { name: '关闭', exact: true }).click();
    check(await until(() => uploaded(2.5, 25), 'updated global speeds uploaded'), '只改全局比例即重新上传多个节点速度，保留手动制动');
    check(await page.evaluate(() => JSON.parse(localStorage.getItem('az.settings') ?? '{}').tangentSpeedRatio) === 0.5, '全局比例已持久保存');

    const setSpeedCeiling = async (value: string) => {
      await page.getByRole('button', { name: /^设置：/ }).click();
      const field = page.locator('#set-max-estimated-speed');
      if (value === '2') check(await field.inputValue() === '50', '缺省全局推算速度上限为 50 in/s');
      await field.fill(value);
      await page.getByRole('button', { name: '保存上限', exact: true }).click();
      await page.getByRole('button', { name: '关闭', exact: true }).click();
    };
    await setSpeedCeiling('2');
    check(await until(() => uploaded(2, 2), 'new capped speeds uploaded'), '只改上限即同步截断多个节点，不影响手动制动');
    check(await page.evaluate(() => JSON.parse(localStorage.getItem('az.settings') ?? '{}').maxEstimatedSpeed) === 2, '全局上限已持久保存');
    await openNode2();
    check((await page.locator('#nf-tangent-target').innerText()).includes('2.00 in/s') && await page.locator('dialog .field-error').count() === 0, '超限节点显示截断后的速度，不报错');
    await page.locator('#nf-dx').fill('30');
    await page.locator('dialog button[type=submit]').click();
    await page.locator('dialog').waitFor({ state: 'detached' });
    await openNode2();
    check(await page.locator('#nf-dx').inputValue() === '30' && (await page.locator('#nf-tangent-target').innerText()).includes('2.00 in/s'), '超限不阻止节点保存，也不截断切线');
    await page.locator('#nf-dx').fill('3');
    await page.locator('dialog button[type=submit]').click();
    await page.locator('dialog').waitFor({ state: 'detached' });
    await setSpeedCeiling('50');
    await openNode2();
    for (const [key, value] of Object.entries(optionalValues)) {
      check(await page.locator(`#nf-${key}`).inputValue() === value, `${key} 非空值保存后重新打开仍保留`);
    }
    await page.locator('#nf-brakeZoneIn').fill('');
    await page.locator('dialog button[type=submit]').click();
    await page.locator('dialog').waitFor({ state: 'detached' });
    await openNode2();
    check((await page.locator('#nf-tangent-target').innerText()).includes('2.50 in/s'), '保存后按切线模长和比例显示 2.50 in/s');
    check(await page.locator('#nf-brakeZoneIn').inputValue() === '', '设置目标速度时制动区仍可留空');
    const brakeBeforeStop = await page.locator('#nf-brakeZoneIn').getAttribute('placeholder');
    await page.getByRole('button', { name: '停车点', exact: true }).click();
    check(await isSelectedPreset(parkingPreset) && await passingPreset.getAttribute('aria-pressed') === 'false', '切换后明确选中停车点');
    check((await page.locator('#nf-tangent-target').innerText()).includes('0.00 in/s') && await page.locator('#nf-dx').inputValue() === '3', '停车预设不改变几何切线');
    check(await page.locator('#nf-brakeZoneIn').getAttribute('placeholder') !== brakeBeforeStop, '修改到点速度后自动制动距离联动');
    await page.getByRole('button', { name: '通过点', exact: true }).click();
    check((await page.locator('#nf-tangent-target').innerText()).includes('2.50 in/s'), '取消停车后恢复全局比例');
    for (const key of Object.keys(optionalValues)) await page.locator(`#nf-${key}`).fill('');
    await page.locator('dialog button[type=submit]').click();
    await page.locator('dialog').waitFor({ state: 'detached' });
    await openNode2();
    for (const key of Object.keys(optionalValues)) {
      check(await page.locator(`#nf-${key}`).inputValue() === '', `${key} 清空保存后重新打开仍为空`);
    }
    check(await page.locator('#nf-delayAfterArrive').inputValue() === '1.5', '清空可选字段不影响其他节点数据');
    await page.getByRole('button', { name: '停车点', exact: true }).click();
    check(await page.locator('#nf-maxSpeed').inputValue() === '', '模型预估无需填写速度上限');
    check(/^预估 [\d.]+ in$/.test(await page.locator('#nf-brakeZoneIn').getAttribute('placeholder') ?? ''), '未设置速度上限时显示模型预估');
    check(await until(async () => (await page.locator('dialog').innerText()).includes('机器人当前值'), 'live braking parameter', 3000), '连接后读取机器人当前减速度');
    const incomingText = await page.locator('dialog').innerText();
    check(/起点速度 (?!0\.00)\d+\.\d+ in\/s（上一点切线目标值）/.test(incomingText), '上一点的联动速度用于推算起点速度');
    check(await page.locator('#nf-brakeZoneIn').inputValue() === '', '模型预估不写入手动制动区');
    await page.getByRole('button', { name: '取消' }).click();
    await page.locator('dialog').waitFor({ state: 'detached' });

    // 新目录：节点上的 0/1 重载可直接保存无参调用，不能补一个空字符串。
    await node2.click({ button: 'right' });
    await page.locator('dialog').waitFor();
    await page.getByRole('button', { name: '添加指令', exact: true }).click();
    await page.locator('.node-command-name').first().fill('intaker.intakerIn');
    check((await page.locator('dialog').innerText()).includes('可选'), '节点编辑器识别重载可选参数');
    await page.locator('dialog button[type=submit]').click();
    await page.locator('dialog').waitFor({ state: 'detached' });
    await node2.click({ button: 'right' });
    await page.locator('dialog').waitFor();
    check(await page.locator('.node-command-name').first().inputValue() === 'intaker.intakerIn', '无参重载保存后重新打开仍保留命令');
    await page.getByRole('button', { name: '取消' }).click();
    await page.locator('dialog').waitFor({ state: 'detached' });

    // 目录参数逐行独立；普通 wait 指令不得注入几何预览时间轴。
    const geometryTimeBeforeCommands = await page.locator('.side-head .muted').innerText();
    await node2.click({ button: 'right' });
    await page.locator('dialog').waitFor();
    for (const millis of ['10000', '20000']) {
      await page.getByRole('button', { name: '添加指令', exact: true }).click();
      const row = page.locator('.node-command-card').last();
      await row.locator('.node-command-name').fill('auto.waitMillis');
      await row.locator('.cmd-params input').fill(millis);
    }
    const typedRows = page.locator('.node-command-card');
    for (let i = 0; i < 2; i++) {
      await page.getByRole('button', { name: '添加指令', exact: true }).click();
      await typedRows.last().locator('.node-command-name').fill('overload.different');
      await typedRows.last().locator('.cmd-params select').last().selectOption('true');
    }
    await typedRows.nth(3).getByLabel('调用签名', { exact: true }).selectOption('1');
    check(await typedRows.nth(4).getByLabel('调用签名', { exact: true }).inputValue() === '0' && await typedRows.nth(4).locator('.cmd-params select').last().inputValue() === 'true', '切换签名仅重置当前行，其他行签名和参数不变');
    await page.getByRole('button', { name: '删除指令 5', exact: true }).click();
    await page.getByRole('button', { name: '删除指令 4', exact: true }).click();
    check(await typedRows.nth(1).locator('.cmd-params input').inputValue() === '10000' && await typedRows.nth(2).locator('.cmd-params input').inputValue() === '20000', '重复目录指令参数独立');
    check(await typedRows.nth(1).locator('.cmd-params input').getAttribute('id') !== await typedRows.nth(2).locator('.cmd-params input').getAttribute('id'), '每行参数组件使用独立 idPrefix');
    await page.locator('dialog button[type=submit]').click();
    await page.locator('dialog').waitFor({ state: 'detached' });
    check(await page.locator('.side-head .muted').innerText() === geometryTimeBeforeCommands, 'auto.waitMillis 不加入几何预览时间轴');
    await page.keyboard.press('Control+z');

    // 有序列表：重复命令、独立手动参数、稳定行身份、按钮重排和空行处理。
    await node2.click({ button: 'right' });
    await page.locator('dialog').waitFor();
    const commandRows = page.locator('.node-command-card');
    for (const value of ['alpha', 'beta']) {
      await page.getByRole('button', { name: '添加指令', exact: true }).click();
      const row = commandRows.last();
      await row.locator('.node-command-name').fill('offline.task');
      await row.getByRole('button', { name: '添加参数', exact: true }).click();
      await row.getByRole('textbox', { name: '参数 1', exact: true }).fill(value);
    }
    const alphaId = await commandRows.nth(1).getAttribute('data-command-id');
    const betaId = await commandRows.nth(2).getAttribute('data-command-id');
    await page.getByRole('button', { name: '上移指令 3', exact: true }).focus();
    await page.keyboard.press('Enter');
    check(await commandRows.nth(1).getAttribute('data-command-id') === betaId && await commandRows.nth(2).getAttribute('data-command-id') === alphaId, '键盘上移按稳定行身份重排');
    check(await commandRows.nth(1).getByRole('textbox', { name: '参数 1', exact: true }).inputValue() === 'beta', '重排不串行参数');
    await page.getByRole('button', { name: '下移指令 2', exact: true }).click();
    await page.getByRole('button', { name: '上移指令 3', exact: true }).click();
    check(await page.getByRole('button', { name: '上移指令 1', exact: true }).isDisabled() && await page.getByRole('button', { name: '下移指令 3', exact: true }).isDisabled(), '首尾重排按钮正确禁用');
    await page.getByRole('button', { name: '添加指令', exact: true }).click();
    await commandRows.last().getByRole('button', { name: '添加参数', exact: true }).click();
    await page.locator('dialog button[type=submit]').click();
    check(await page.locator('dialog .field-error').count() > 0, '无名但带参数的行保存时明确报错');
    await page.getByRole('button', { name: '删除指令 4', exact: true }).click();
    await page.getByRole('button', { name: '添加指令', exact: true }).click(); // 完全空白行可不提交
    await page.locator('dialog button[type=submit]').click();
    await page.locator('dialog').waitFor({ state: 'detached' });
    const expectedCommands = [
      { name: 'intaker.intakerIn', params: [] },
      { name: 'offline.task', params: ['beta'] },
      { name: 'offline.task', params: ['alpha'] },
    ];
    await page.keyboard.press('Control+z');
    await node2.click({ button: 'right' });
    await page.locator('dialog').waitFor();
    check(await commandRows.count() === 1, '整列表保存只产生一步撤销');
    await page.getByRole('button', { name: '取消', exact: true }).click();
    await page.locator('dialog').waitFor({ state: 'detached' });
    await page.keyboard.press('Control+y');
    await node2.click({ button: 'right' });
    await page.locator('dialog').waitFor();
    check(await commandRows.count() === 3, '空白行不提交，重复指令完整恢复');
    check(await commandRows.nth(1).getByRole('textbox', { name: '参数 1', exact: true }).inputValue() === 'beta' && await commandRows.nth(2).getByRole('textbox', { name: '参数 1', exact: true }).inputValue() === 'alpha', '重复指令参数各自保存');
    const nodeX = await page.locator('#nf-x').inputValue();
    await commandRows.nth(1).getByRole('textbox', { name: '参数 1', exact: true }).fill('cancelled');
    await page.getByRole('button', { name: '删除指令 3', exact: true }).click();
    await page.locator('#nf-x').fill('1');
    await page.getByRole('button', { name: '取消', exact: true }).click();
    await page.locator('dialog').waitFor({ state: 'detached' });
    await node2.click({ button: 'right' });
    await page.locator('dialog').waitFor();
    check(await commandRows.count() === 3 && await commandRows.nth(1).getByRole('textbox', { name: '参数 1', exact: true }).inputValue() === 'beta' && await page.locator('#nf-x').inputValue() === nodeX, '取消不保存删除、参数和几何草稿');
    await page.getByRole('button', { name: '取消', exact: true }).click();
    await page.locator('dialog').waitFor({ state: 'detached' });
    await page.getByRole('button', { name: '更多操作', exact: true }).click();
    await page.getByRole('menuitem', { name: '导出 JSON', exact: true }).click();
    const commandsExport = await page.locator('dialog textarea').inputValue();
    const commandsDocument = JSON.parse(commandsExport) as { version: number; frames: { commands?: typeof expectedCommands }[] };
    check(commandsDocument.version === 2 && JSON.stringify(commandsDocument.frames[2]?.commands) === JSON.stringify(expectedCommands) && !commandsExport.includes('uiId'), 'V2 wrapper 导出保留有序重复指令，不泄漏 UI id');
    await page.locator('dialog button.primary').click();
    await page.getByRole('button', { name: '更多操作', exact: true }).click();
    await page.getByRole('menuitem', { name: '导入 JSON', exact: true }).click();
    await page.locator('dialog textarea').fill(commandsExport);
    await page.locator('dialog button.primary').click();
    await page.locator('dialog button.primary').click(); // 确认替换当前路径
    await page.locator('dialog').waitFor({ state: 'detached' });
    await node2.click({ button: 'right' });
    await page.locator('dialog').waitFor();
    check(await commandRows.count() === 3 && await commandRows.nth(2).getByRole('textbox', { name: '参数 1', exact: true }).inputValue() === 'alpha', 'V2 导出再导入往返保留顺序和独立参数');
    await page.getByRole('button', { name: '取消', exact: true }).click();
    await page.locator('dialog').waitFor({ state: 'detached' });

    // 旧裸数组 / 单 command 导入兼容，验证后撤销还原列表路径。
    await page.getByRole('button', { name: '更多操作', exact: true }).click();
    await page.getByRole('menuitem', { name: '导入 JSON', exact: true }).click();
    await page.locator('dialog textarea').fill(JSON.stringify([
      { x: 0, y: 0, dx: 0, dy: 0, duration: 0, command: 'legacy.task', commandParams: ['old', 'tail'] },
      { x: 10, y: 10, dx: 0, dy: 0, duration: 1 },
    ]));
    await page.locator('dialog button.primary').click();
    await page.locator('dialog button.primary').click();
    await page.locator('dialog').waitFor({ state: 'detached' });
    await page.locator('[data-kind=node][data-i="0"]').click({ button: 'right' });
    await page.locator('dialog').waitFor();
    check(await page.locator('.node-command-name').inputValue() === 'legacy.task' && await page.getByRole('textbox', { name: '参数 2', exact: true }).inputValue() === 'tail', '旧数组单 command 导入迁移为列表并保留参数');
    await page.getByRole('button', { name: '取消', exact: true }).click();
    await page.locator('dialog').waitFor({ state: 'detached' });
    await page.keyboard.press('Control+z');
    check(await page.locator('.node-list li').count() === 4, '旧导入可一步撤销，还原完整几何和指令路径');

    // 回放
    await page.getByRole('button', { name: '播放' }).click();
    await until(async () => !(await page.locator('.timeline .time').innerText()).startsWith('0.00'), 'playback advances', 3000);
    check(!(await page.locator('.timeline .time').innerText()).startsWith('0.00 /'), '回放推进时间');
    check(await page.locator('.node-list li.current').count() === 1, '回放时列表高亮当前路径点');
    check(await page.locator('.node-list li.current .node-badge').innerText() === '1', '回放开始时高亮第 1 个点');
    check(
      await until(async () => (await page.locator('.node-list li.current .node-badge').innerText()) === '2', 'highlight follows arrival', 3000),
      '回放到达第 2 个点时高亮跟随',
    );
    await page.getByRole('button', { name: '暂停' }).click().catch(() => undefined);

    // 回到路径页，等待同步推送到机器
    await page.getByRole('button', { name: /返回/ }).click();
    check(await until(() => robot.routeNames.includes('E2E 路径'), 'route pushed', 8000), '本地新路径自动上传到机器');
    check(await until(async () => (await page.locator('.sync-panel').innerText()).includes('已同步'), 'synced label'), '同步面板显示已同步');

    const nodeRouteResponse = await fetch(`${robot.url}/api/v2/routes/${encodeURIComponent('E2E 路径')}`, { headers: { 'X-Az-Session': robot.sessionToken! } });
    const savedNodeRoute = await nodeRouteResponse.json() as { version: number; frames: { commands?: { name: string; params: string[] }[] }[] };
    const noArgNode = savedNodeRoute.frames.find((node) => node.commands?.some((c) => c.name === 'intaker.intakerIn'));
    check(savedNodeRoute.version === 2 && noArgNode?.commands?.[0]?.params.length === 0, '节点无参重载上传 V2 wrapper 后仍是空参数数组');
    check(JSON.stringify(noArgNode?.commands) === JSON.stringify(expectedCommands), '列表上传保留重复指令、排序及独立参数');
    check(await page.locator('dialog').count() === 0, '合法无参重载离开编辑器不会误报缺参');

    // 机器侧修改 → SSE routes 事件 → 本地拉取
    robot.mutateRemoteRoute(remote0, '[{"x":0,"y":0,"dx":10,"dy":0,"heading":0,"duration":0},{"x":20,"y":20,"dx":10,"dy":0,"duration":2}]');
    await until(async () => (await page.locator('.route-card', { hasText: remote0 }).innerText()).includes('2 个点'), 'remote edit pulled', 8000);
    check((await page.locator('.route-card', { hasText: remote0 }).innerText()).includes('2 个点'), '机器侧修改经 SSE 事件拉取到本地');

    // 本地删除 → 机器同步删除（墓碑）
    page.once('dialog', () => undefined);
    await cardAction(page, 'E2E 路径', '删除');
    await page.locator('dialog button.primary').click();
    check(await until(() => !robot.routeNames.includes('E2E 路径'), 'remote delete', 8000), '本地删除同步删除机器上的路径');
    await new Promise((r) => setTimeout(r, 1500));
    check(await page.locator('.route-card', { hasText: 'E2E 路径' }).count() === 0, '已删除路径不会复活');

    // 镜像
    const card = (n: string) => page.locator('.route-card', { hasText: n }).first();
    await cardAction(page, 'Red Near', '镜像到红方');
    await page.locator('dialog button.primary').click();            // 确认
    await page.locator('dialog input[type=text]').fill('Mirror A');
    await page.locator('dialog button[type=submit]').click();
    check(await until(() => robot.routeNames.includes('Mirror A'), 'mirror pushed', 8000), '镜像路径创建并同步到机器');

    // 重命名 → 机器侧等价于删旧建新
    await cardAction(page, 'Mirror A', '重命名');
    await page.locator('dialog input[type=text]').fill('Mirror B');
    await page.locator('dialog button[type=submit]').click();
    check(await until(() => robot.routeNames.includes('Mirror B') && !robot.routeNames.includes('Mirror A'), 'rename synced', 8000), '重命名同步到机器（旧名消失、新名出现）');

    // 导出 → 导入
    await cardAction(page, 'Mirror B', '导出');
    const exported = await page.locator('dialog textarea').inputValue();
    let parsedOk = false;
    try { const route = JSON.parse(exported) as { version: number; frames: unknown[] }; parsedOk = route.version === 2 && Array.isArray(route.frames) && route.frames.length >= 2; } catch { /* */ }
    check(parsedOk, '导出 JSON 可解析且包含 V2 frames 控制点数组');
    await page.locator('dialog button.primary').click();
    await page.getByRole('button', { name: '导入', exact: true }).click();
    await page.locator('dialog textarea').fill(exported);
    await page.locator('dialog button.primary').click();
    check(await until(async () => (await page.locator('.route-card', { hasText: '导入路径' }).count()) === 1, 'imported card'), '粘贴导入生成新路径');
    check(await until(() => robot.routeNames.includes('导入路径'), 'import pushed', 8000), '导入的路径同步到机器');

    // 临时功能：清空所有填写过的制动区，恢复机器人自动计算
    robot.seedRoute('Brake Reset', [
      makeNode({ x: 0, y: 0, duration: 0 }),
      makeNode({ x: 36, y: 0, dx: 10, duration: 2, brakeZoneIn: 9 }),
    ]);
    check(await until(async () => (await page.locator('.route-card', { hasText: 'Brake Reset' }).count()) === 1, 'brake reset pulled', 8000), '机器上的测试路径同步到本地');
    const framesOf = async (name: string) => {
      const r = await fetch(`${robot.url}/api/v2/routes/${encodeURIComponent(name)}`, { headers: { 'X-Az-Session': robot.sessionToken! } });
      return (await r.json() as { frames: { brakeZoneIn?: number }[] }).frames;
    };
    check((await framesOf('Brake Reset'))[1]?.brakeZoneIn === 9, '清空前保留填写的制动区');
    await page.getByRole('button', { name: '清空手动制动区' }).click();
    check((await page.locator('dialog').innerText()).includes('恢复为机器人按当前配置自动计算'), '确认框说明清空后的行为');
    await page.locator('dialog button.primary').click();
    check(await until(async () => (await framesOf('Brake Reset'))[1]?.brakeZoneIn === undefined, 'brake cleared', 8000), '清空后不再下发 brakeZoneIn');

    // 冲突：断开 → 本地改 + 机器改 → 重连
    await page.locator('.conn').click();
    await page.getByRole('button', { name: '断开' }).click();
    await page.getByRole('button', { name: '关闭' }).click();
    check(await until(async () => (await page.locator('.conn').innerText()).includes('未连接'), 'disc'), '手动断开连接');
    await page.locator('.route-card', { hasText: 'Mirror B' }).locator('a.card-main').click();
    await page.waitForURL(/#\/edit\//);
    const bb = await fieldBox(page);
    await page.mouse.click(bb.x + bb.width * 0.45, bb.y + bb.height * 0.2);
    await page.getByRole('button', { name: /返回/ }).click();
    robot.mutateRemoteRoute('Mirror B', '[{"x":0,"y":0,"dx":10,"dy":0,"duration":0},{"x":5,"y":5,"dx":10,"dy":0,"duration":1}]');
    await page.locator('.conn').click();
    await page.getByRole('button', { name: '重新连接' }).click();
    await page.getByRole('button', { name: '关闭' }).click();
    check(await until(async () => (await page.locator('.sync-panel').innerText()).includes('冲突'), 'conflict shown', 10000), '本地与机器都修改后出现冲突提示');
    await page.getByRole('button', { name: '处理冲突' }).click();
    await page.getByRole('button', { name: /以机器为准/ }).click();
    check(await until(async () => (await page.locator('.sync-panel').innerText()).includes('已同步'), 'resolved'), '选择以机器为准后冲突解决');
    check((await card('Mirror B').innerText()).includes('2 个点'), '本地已采用机器版本（2 个点）');

    // 机器重启 → 自动重连
    const port = robot.port;
    await robot.stop();
    check(await until(async () => !(await page.locator('.conn').innerText()).includes('已连接'), 'lost', 8000), '机器关闭后连接状态变为断开/失败');
    await robot.start(port);
    check(await until(async () => (await page.locator('.conn').innerText()).includes('已连接'), 'reconnect', 20000), '机器恢复后自动重连');
    // 运行页参考任务：等待指令是普通目录项，预览只描述几何到点。
    robot.mutateRemoteRoute('Mirror B', JSON.stringify({ version: 2, frames: [
      { x: 0, y: 0, dx: 0, dy: 0, duration: 0, delayAfterArrive: 3, commands: [
        { name: 'auto.waitMillis', params: ['10000'] }, { name: 'intakeOn', params: [] },
      ] },
      { x: 10, y: 10, dx: 0, dy: 0, duration: 1, commands: [
        { name: 'auto.waitMillis', params: ['20000'] }, { name: 'auto.shoot', params: ['3000', '100', '200'] },
      ] },
    ] }));
    // 运行页：字段来自固件，不能默认勾选任何遥测。
    robot.publishTelemetry([{ caption: null, items: [
      { caption: 'pCross', text: '0.25', type: 'number', value: 0.25 },
      { caption: 'pTangent', text: '-0.5', type: 'number', value: -0.5 },
      { caption: 'status', text: 'ready', type: 'text', value: null },
    ] }]);
    await page.goto(`http://localhost:${PORT}/#/run`);
    // 两个选项卡同时挂载，所以定位一律限定在可见的那个面板内
    const telemetry = page.locator('.view-pane:not([hidden]) .curves-panel');
    const debug = page.locator('.view-pane:not([hidden]) .debug');
    // 选项卡切换用真实导航链接，避免整页重载丢失本次运行的采样
    const go = (name: string) => page.getByRole('link', { name, exact: true }).click();
    check(await until(async () => (await page.locator('.topbar nav a[aria-current=page]').innerText()) === '运行', 'nav current'), '运行页导航高亮「运行」');
    check(await until(async () => (await page.locator('#run-op option').count()) > 1, 'opmodes loaded'), '运行页列出 OpMode');
    await page.locator('#run-route').selectOption('Mirror B');
    check(await page.locator('#run-route').inputValue() === 'Mirror B', '任务摘要参考路径可选择');
    check(await until(async () => (await page.locator('.task-commands li').count()) === 4, 'all route commands expanded'), '运行页按航点展开全部四条指令');
    const taskGroups = page.locator('.task-list > li');
    check(await taskGroups.count() === 2 && (await taskGroups.nth(0).innerText()).includes('预览到点时间 0.0s') && (await taskGroups.nth(1).innerText()).includes('预览到点时间 4.0s'), '首点预览从零开始，waitMillis 不伪造任务时间或累入几何时轴');
    check((await page.locator('.run-tasks').innerText()).includes('auto.shoot(3000, 100, 200)'), '聚合 Java 指令与普通指令同级展示');
    // 指令试运行只在支持远程指令的 OpMode（固件的 RemoteCommand Test，TeleOp）RUNNING 时可用
    const cmdOp = 'RemoteCommand Test';
    check((await page.locator('#run-op option', { hasText: cmdOp }).count()) === 1, '下拉框列出 TeleOp（RemoteCommand Test）');
    await page.locator('#run-op').selectOption(cmdOp);
    // 遥测与调试页：自动驾驶参数与曲线集中在这里；切换选项卡不卸载运行页。
    await go('遥测与调试');
    check(await until(async () => (await page.locator('.topbar nav a[aria-current=page]').innerText()) === '遥测与调试', 'debug nav current'), '遥测页导航高亮「遥测与调试」');
    // 曲线列表：路径误差（本机计算）+ 机器人遥测数值，都是同一份可勾选的序列
    check(await until(async () => await telemetry.locator('.telemetry-options input[type=checkbox]').count() === 3, 'curve options'), '曲线列表列出路径误差与两条数值遥测，不将文本当数值');
    check(await telemetry.locator('.telemetry-options input:checked').count() === 1, '路径误差默认勾选，遥测字段默认不勾选');
    check(await telemetry.locator('.error-chart canvas').count() === 1 && await telemetry.locator('.run-chart:not(.error-chart) canvas').count() === 0, '路径误差已并入“曲线”并作为其中一项绘制');
    await telemetry.getByLabel('路径误差 (in)', { exact: true }).uncheck();
    check(await telemetry.locator('.error-chart canvas').count() === 0, '路径误差可以像其它曲线一样取消勾选');
    await telemetry.getByLabel('路径误差 (in)', { exact: true }).check();
    await telemetry.getByLabel('pCross', { exact: true }).check();
    await telemetry.getByLabel('pTangent', { exact: true }).check();
    check(await telemetry.locator('.run-chart:not(.error-chart) canvas').count() === 2, '可同时选择任意多个遥测字段绘图');
    // @AutoConfig fields are discovered from the robot at runtime, not hard-coded in the UI.
    check(await until(async () => (await debug.locator('.tuning-field').count()) >= 5, 'tuning fields'), '自动驾驶参数面板动态加载固件字段且无需展开');
    check(await debug.locator('.tuning-toggle').count() === 0, '参数表不再有折叠按钮');
    const brakeField = debug.locator('.tuning-field', { hasText: 'Auto.SAFE_BRAKE_DECEL' });
    const brakeInput = brakeField.locator('input');
    check((await brakeInput.inputValue()) === '30', '面板显示 Java 源码默认减速度');
    await brakeInput.fill('35.5');
    await page.getByRole('button', { name: '应用修改' }).click();
    const tuningValues = async () => {
      const r = await fetch(`${robot.url}/api/v2/tuning`, { headers: { 'X-Az-Session': robot.sessionToken! } });
      return (await r.json()) as { fields: { name: string; value: number }[] };
    };
    check(await until(async () => (await tuningValues()).fields.find((f) => f.name === 'Auto.SAFE_BRAKE_DECEL')?.value === 35.5,
      'runtime tuning applied'), '浏览器 PATCH 直接修改机器人运行时值');
    check((await brakeField.innerText()).includes('源码：30'), '热更新不改变源码默认值');
    await page.getByRole('button', { name: '恢复源码默认值' }).click();
    check(await until(async () => (await tuningValues()).fields.find((f) => f.name === 'Auto.SAFE_BRAKE_DECEL')?.value === 30,
      'runtime tuning reset'), '面板恢复默认值后机器人参数复原');
    await go('运行');
    check(await until(async () => await page.locator('.run-status').isVisible(), 'run pane visible'), '切回运行页');
    const panel = page.locator('#cmd-panel');
    const result = page.locator('#cmd-result');
    const runBtn = (n: string) => page.getByRole('button', { name: `运行 ${n}`, exact: true });
    const field = (n: string, i: number) => page.locator(`[id="cmd-${n}-${i}"]`);
    check(await panel.isVisible() && (await panel.locator('.cmd-item').count()) === robot.commands.length, '宽屏默认展开指令栏并列出全部指令');
    const panelBox = await panel.boundingBox();
    const resultBox = await result.boundingBox();
    check(await result.isVisible() && (await result.innerText()).includes('指令运行结果'),
      '指令运行结果栏与指令试运行栏同时显示');
    check(!!panelBox && !!resultBox && resultBox.x >= panelBox.x + panelBox.width - 2 && Math.abs(resultBox.y - panelBox.y) < 2,
      '结果栏竖着并列在指令试运行栏右侧');
    check((await result.innerText()).includes('运行指令后'), '未运行过指令时结果栏显示空状态');
    check(await runBtn('intakeOn').isDisabled() && (await panel.innerText()).includes('START'), '无活动 OpMode 时指令不可运行并提示 INIT/START');

    // 默认值自动填充：目录里的 paramDefaults 直接出现在输入框里
    check((await field('shoot', 1).inputValue()) === '0.8' && (await field('shoot', 0).inputValue()) === '', 'shoot 的 power 预填默认值 0.8，必填项 count 为空');
    check((await field('shooter.spin', 1).inputValue()) === '0.8' && (await field('shooter.spin', 2).inputValue()) === 'true' && (await field('shooter.spin', 3).inputValue()) === '', 'shooter.spin 的 double/boolean/String 默认值都已填好');

    await page.getByRole('button', { name: 'INIT', exact: true }).click();
    check(await until(async () => await page.getByRole('button', { name: 'START' }).isEnabled(), 'start enabled'), `INIT 后 START 可用（${cmdOp}）`);
    check(await runBtn('intakeOn').isDisabled() && (await panel.innerText()).includes('START'), 'INIT 阶段指令仍不可运行（固件只在 RUNNING 接受）');
    await page.getByRole('button', { name: 'START', exact: true }).click();
    check(await until(() => runBtn('intakeOn').isEnabled(), 'cmd enabled'), 'START 后无参数指令可运行');

    robot.publishTelemetry([{ caption: null, items: [
      { caption: 'pCross', text: '-0.75', type: 'number', value: -0.75 },
      { caption: 'pTangent', text: '0.125', type: 'number', value: 0.125 },
    ] }]);
    await go('遥测与调试');
    check(await until(async () => (await telemetry.locator('.run-chart:not(.error-chart) .run-chart-head .mono').allTextContents()).join(',') === '-0.75,0.125', 'live telemetry values'), '运行时接收真实遥测帧并显示正负值');
    check(await telemetry.locator('canvas').first().evaluate((c: HTMLCanvasElement) => c.width > 0 && c.height > 0), '实时遥测 Canvas 已绘制');

    // 仪表盘：拖动标题把手 / 右下角缩放，布局写入设置
    const dashCard = page.locator('.dash-item[data-panel="curves"]');
    const tuningCard = page.locator('.dash-item[data-panel="tuning"]');
    const box0 = await dashCard.boundingBox();
    const grabBox = await dashCard.locator('.dash-grab').boundingBox();
    check(!!box0 && !!grabBox, '曲线板块有拖动把手');
    if (box0 && grabBox) {
      await page.mouse.move(grabBox.x + grabBox.width / 2, grabBox.y + grabBox.height / 2);
      await page.mouse.down();
      await page.mouse.move(grabBox.x + grabBox.width / 2, grabBox.y + grabBox.height / 2 + 60, { steps: 6 });
      await page.mouse.up();
      const box1 = await dashCard.boundingBox();
      check(!!box1 && box1.y > box0.y + 40, `拖动标题把手移动板块（${box0.y} → ${box1?.y}）`);
    }
    const tuningBox0 = await tuningCard.boundingBox();
    const resizeHandle = tuningCard.locator('.dash-resize');
    // 板块有 18 行高，缩放手柄在首屏之下：先滚进视口再量坐标
    await resizeHandle.scrollIntoViewIfNeeded();
    const resizeBox = await resizeHandle.boundingBox();
    if (tuningBox0 && resizeBox) {
      await page.mouse.move(resizeBox.x + resizeBox.width / 2, resizeBox.y + resizeBox.height / 2);
      await page.mouse.down();
      // 曲线板块占着右边，只能往左收窄（加宽会与它相撞而停在原位）
      await page.mouse.move(resizeBox.x + resizeBox.width / 2 - 200, resizeBox.y + resizeBox.height / 2, { steps: 6 });
      await page.mouse.up();
      const tuningBox1 = await tuningCard.boundingBox();
      check(!!tuningBox1 && tuningBox1.width < tuningBox0.width - 40, `拖动右下角改变板块宽度（${tuningBox0.width} → ${tuningBox1?.width}）`);
    }
    check(await until(async () => {
      const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('az.settings') ?? '{}').dashboardPanels);
      const curves = saved?.find((p: { kind: string }) => p.kind === 'curves');
      const tuning = saved?.find((p: { kind: string }) => p.kind === 'tuning');
      return !!curves && curves.rect.y >= 1 && !!tuning && tuning.rect.w <= 4;
    }, 'layout persisted'), '拖动后的布局写入本地设置');
    const baseY = box0?.y;
    const baseTuningWidth = tuningBox0?.width;
    await page.getByRole('button', { name: '重置布局' }).click();
    await debug.locator('.dash-board').evaluate((el) => { (el.closest('.debug') as HTMLElement | null)?.scrollTo(0, 0); });
    check(await until(async () => {
      const box = await dashCard.boundingBox();
      const tuningBox = await tuningCard.boundingBox();
      return !!box && baseY !== undefined && Math.abs(box.y - baseY) < 2
        && !!tuningBox && baseTuningWidth !== undefined && Math.abs(tuningBox.width - baseTuningWidth) < 2;
    }, 'layout reset'), '重置布局恢复默认位置与大小');

    // “展示到运行页”：勾选后同一板块出现在运行页右侧，且读的是同一份采样
    for (const sel of ['.tuning-panel .pin-run input', '.dash-item[data-panel="curves"] .pin-run input']) {
      await debug.locator(sel).check();
    }
    await go('运行');
    const pinnedSide = page.locator('.run-side');
    check(await until(async () => await pinnedSide.locator('.curves-panel').count() === 1, 'pinned curves'), '勾选后运行页右侧显示曲线板块');
    check((await pinnedSide.locator('.curves-panel .run-chart-head .mono').allTextContents()).includes('-0.75'), '运行页与遥测页共用同一份采样');
    check(await pinnedSide.locator('.tuning-field').count() >= 5 && await pinnedSide.locator('.curves-panel .error-chart canvas').count() === 1, '参数表与路径误差也能固定到运行页');
    await go('遥测与调试');
    for (const sel of ['.tuning-panel .pin-run input', '.dash-item[data-panel="curves"] .pin-run input']) {
      await debug.locator(sel).uncheck();
    }
    await go('运行');
    check(await until(async () => await pinnedSide.locator('.curves-panel, .tuning-panel').count() === 0, 'unpinned'), '取消勾选后运行页恢复精简');

    // 右键：删除板块 / 空白处添加曲线块
    await go('遥测与调试');
    const resetView = () => debug.locator('.dash-board').evaluate((el) => { (el.closest('.debug') as HTMLElement | null)?.scrollTo(0, 0); });
    await resetView();
    await page.locator('.dash-item[data-panel="tuning"]').click({ button: 'right', position: { x: 40, y: 12 } });
    check(await until(async () => await page.locator('.ctx-menu').isVisible(), 'ctx menu'), '右键板块弹出菜单');
    await page.getByRole('menuitem', { name: '删除这块' }).click();
    check(await until(async () => await page.locator('.dash-item[data-panel="tuning"]').count() === 0, 'block deleted'), '右键菜单可删除板块');
    check(await until(async () => {
      const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('az.settings') ?? '{}').dashboardPanels);
      return Array.isArray(saved) && saved.length === 1 && saved[0].kind === 'curves';
    }, 'delete persisted'), '删除后的板块列表写入本地设置');
    // 删空的那一半是空白区：右键它添加一个新的曲线块
    await page.locator('.dash-board').click({ button: 'right', position: { x: 24, y: 24 } });
    check(await until(async () => await page.locator('.ctx-menu').isVisible(), 'ctx menu empty'), '右键空白处弹出菜单');
    // 参数类板块收在二级菜单里
    check(await page.locator('.ctx-submenu').count() === 0, '参数块不在一级菜单');
    await page.getByRole('menuitem', { name: '添加参数块' }).click();
    check(await until(async () => await page.locator('.ctx-submenu').isVisible(), 'submenu'), '「添加参数块」展开二级菜单');
    await page.locator('.ctx-submenu').getByRole('menuitem', { name: '添加自动驾驶参数块' }).click();
    check(await until(async () => await page.locator('.dash-item[data-panel="tuning"]').count() === 1, 'tuning added'), '二级菜单可添加自动驾驶参数块');
    // 再右键空白处添加一个曲线块
    await page.locator('.dash-board').click({ button: 'right', position: { x: 24, y: 24 } });
    await page.getByRole('menuitem', { name: '添加曲线块' }).click();
    check(await until(async () => await page.locator('.dash-item[data-panel="curves"]').count() === 2, 'curves added'), '右键空白处可添加曲线块');
    check(await until(async () => {
      const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('az.settings') ?? '{}').dashboardPanels);
      return Array.isArray(saved) && saved.filter((p: { kind: string }) => p.kind === 'curves').length === 2;
    }, 'add persisted'), '新增的曲线块写入本地设置');
    await page.getByRole('button', { name: '重置布局' }).click();
    check(await until(async () => await page.locator('.dash-item[data-panel="curves"]').count() === 1
      && await page.locator('.dash-item[data-panel="tuning"]').count() === 1, 'reset blocks'), '重置布局恢复默认板块');
    await go('运行');

    // 带参数的指令：本地校验后才能运行
    check(await runBtn('shoot').isDisabled(), '必填参数未填时不可运行');
    await field('shoot', 0).fill('1.5');
    check(await runBtn('shoot').isDisabled() && (await page.locator('[id="cmd-shoot-0-error"]').innerText()).includes('整数'), 'int 参数填小数时提示并禁止运行');
    await field('shoot', 0).fill('3000000000');
    check(await runBtn('shoot').isDisabled() && (await page.locator('[id="cmd-shoot-0-error"]').innerText()).includes('范围'), 'int 参数超范围时提示并禁止运行');
    await field('shoot', 0).fill('  3 ');
    await field('shoot', 1).fill('');
    check(await runBtn('shoot').isEnabled(), '带默认值的参数清空后仍可运行');
    await runBtn('shoot').dblclick();
    check(await until(async () => (await result.locator('.cmd-run-list li').first().innerText()).includes('已受理'), 'cmd accepted'), '运行结果显示已受理');
    await new Promise((r) => setTimeout(r, 300));
    const runs = () => robot.commandRuns.map((c) => `${c.name}(${c.args.join(',')})`);
    check(runs().join(' ') === 'shoot(3,0.8)', `双击只执行一次；留空的默认值补全、首尾空格去掉，参数不缺 (${runs().join(' ')})`);

    await field('shooter.spin', 0).fill('900');
    await runBtn('shooter.spin').click();
    check(await until(() => robot.commandRuns.length === 2, 'spin run'), '点号命名的指令可运行');
    check(runs()[1] === 'shooter.spin(900,0.8,true,)', `全部默认值随指令下发 (${runs()[1]})`);

    // 新目录：可选尾参为空时必须是真正的无参调用，不能补未知默认值。
    const intakeItem = panel.locator('.cmd-item').filter({ hasText: 'intaker.intakerIn' });
    check(await field('intaker.intakerIn', 0).inputValue() === '' && (await intakeItem.innerText()).includes('可选'), '重载可选参数初始为空并标记可选');
    await runBtn('intaker.intakerIn').click();
    const intakeRuns = () => robot.commandRuns.filter((c) => c.name === 'intaker.intakerIn');
    check(await until(() => intakeRuns().length === 1, 'zero-arg overload'), '可选参数留空时可运行无参重载');
    check(intakeRuns()[0]?.args.length === 0, '无参重载 POST 的 args 是空数组');
    await field('intaker.intakerIn', 0).fill(' 0.4 ');
    await runBtn('intaker.intakerIn').click();
    check(await until(() => intakeRuns().length === 2, 'one-arg overload'), '填写可选参数后运行单参重载');
    check(intakeRuns()[1]?.args.join(',') === '0.4', '单参重载只发送已填参数且去掉数字首尾空格');
    await panel.locator('.cmd-filter').fill('shoot');
    check(!await intakeItem.isVisible(), '筛选隐藏不匹配指令');
    await panel.locator('.cmd-filter').fill('');
    check(await field('intaker.intakerIn', 0).inputValue() === ' 0.4 ', '恢复筛选后保留指令草稿');

    // 可选 boolean 的空值与明确 false 必须是不同调用。
    const flagRuns = () => robot.commandRuns.filter((c) => c.name === 'optional.flag');
    check(await field('optional.flag', 0).inputValue() === '', '可选 boolean 初始选择省略而非 false');
    await runBtn('optional.flag').click();
    check(await until(() => flagRuns().length === 1, 'omitted boolean'), '可选 boolean 留空可运行无参重载');
    check(flagRuns()[0]?.args.length === 0, '省略 boolean 发送空数组');
    await field('optional.flag', 0).selectOption('false');
    await runBtn('optional.flag').click();
    check(await until(() => flagRuns().length === 2, 'explicit false'), '明确 false 可运行有参重载');
    check(flagRuns()[1]?.args.join(',') === 'false', 'false 没有被误判成省略');

    // 参数数量有断档且类型不同：显式选择签名，不按最长签名解释短调用。
    const differentSignature = page.locator('[id="cmd-overload.different-signature"]');
    check(await differentSignature.isVisible(), '不可合并重载显示调用签名选择');
    await field('overload.different', 0).selectOption('true');
    await runBtn('overload.different').click();
    const differentRuns = () => robot.commandRuns.filter((c) => c.name === 'overload.different');
    check(await until(() => differentRuns().length === 1, 'short boolean signature'), '短重载按自己的 boolean 参数运行');
    check(differentRuns()[0]?.args.join(',') === 'true', '短重载未被转换成长签名的 int 参数');
    await differentSignature.selectOption('1');
    check(await field('overload.different', 0).inputValue() === '' && await runBtn('overload.different').isDisabled(), '切换长签名重置草稿并等待必填 count');
    await field('overload.different', 0).fill('3');
    await field('overload.different', 1).fill('0.5');
    await field('overload.different', 2).fill('manual');
    await runBtn('overload.different').click();
    check(await until(() => differentRuns().length === 2, 'long signature'), '长重载按三个参数运行');
    check(differentRuns()[1]?.args.join(',') === '3,0.5,manual', '长重载传入完整精确签名');
    await differentSignature.selectOption('0');
    check(await field('overload.different', 0).inputValue() === 'false', '切回短签名不重用长签名数值');

    // 旧固件：没有这个端点（路由层 404 not_found）；不能显示成“已受理”或笼统失败
    const cors = { 'Access-Control-Allow-Origin': '*' };
    await page.route('**/api/v2/commands/run', (r) => r.fulfill({ status: 404, headers: cors, contentType: 'application/json', body: '{"error":"not_found"}' }));
    await runBtn('intakeOn').click();
    check(await until(async () => (await result.locator('.cmd-run-list li').first().innerText()).includes('固件尚不支持'), 'unsupported'), '固件无端点时提示尚不支持');
    await page.unroute('**/api/v2/commands/run');
    // 响应丢失：指令可能已执行，必须提示先确认，不能当作失败引导重试
    await page.route('**/api/v2/commands/run', (r) => r.abort('connectionreset'));
    await runBtn('intakeOn').click();
    check(await until(async () => (await result.locator('.cmd-run-list li').first().innerText()).includes('可能已执行'), 'unknown'), '响应丢失时提示结果未知');
    await page.unroute('**/api/v2/commands/run');

    // 结束指令 OpMode，换路径类 OpMode：它在 RUNNING 时不接受手动指令
    await page.getByRole('button', { name: 'STOP', exact: true }).click();
    check(await until(async () => (await page.locator('.run-status').innerText()).includes('已停止'), 'cmd op stopped'), '结束 RemoteCommand Test');
    await go('遥测与调试');
    check(await until(async () => (await telemetry.locator('.run-chart:not(.error-chart) .run-chart-head .mono').allTextContents()).join(',') === '-0.75,0.125', 'retained telemetry values'), '停止后保留遥测曲线和值');
    await telemetry.getByRole('button', { name: '清空曲线' }).click();
    check(await until(async () => (await telemetry.locator('.run-chart:not(.error-chart) .run-chart-head .mono').allTextContents()).every(v => v === '--'), 'cleared'), '支持手动清空遥测曲线');
    await go('运行');
    check(await until(() => runBtn('intakeOn').isDisabled(), 'cmd off after stop'), 'OpMode 结束后指令不可运行');
    const { name: opName, route: executedRoute } = robot.opModes[0]!;
    const manualRoute = 'Blue Far';
    const routePick = page.locator('#run-route');
    const mapCurve = () => page.locator('.run-map .field-svg path[stroke="var(--f-path)"]').evaluateAll((paths) => paths[0]?.getAttribute('d') ?? null);
    const previousCurve = await mapCurve();
    await routePick.selectOption(manualRoute);
    check(await until(async () => {
      const curve = await mapCurve();
      return !!curve && curve !== previousCurve;
    }, 'manual reference drawn'), '运行前地图绘制手选参考路径');
    const manualCurve = await mapCurve();
    await page.locator('#run-op').selectOption(opName);
    await page.getByRole('button', { name: 'INIT', exact: true }).click();
    check(await until(async () => await page.getByRole('button', { name: 'START' }).isEnabled(), 'route start enabled'), `INIT 后 START 可用（${opName}）`);
    await page.getByRole('button', { name: 'START', exact: true }).click();
    check(await until(async () => (await page.locator('.run-status').innerText()).includes('运行中'), 'running'), 'START 后显示运行中');
    check(await until(() => runBtn('intakeOn').isDisabled(), 'cmd blocked') && (await panel.innerText()).includes('路径执行中'), '路径执行中禁用手动指令');
    const poseTelemetry = page.locator('.telemetry');
    const p1 = await poseTelemetry.innerText();
    await new Promise((r) => setTimeout(r, 800));
    const p2 = await poseTelemetry.innerText();
    check(p1 !== p2 && /\d+\.\d+/.test(p2), `实时位姿更新 (${p1.replace(/\s+/g, ' ')} → ${p2.replace(/\s+/g, ' ')})`);
    check(await until(async () => (await page.locator('.run-map polyline').count()) === 1, 'trail', 3000), '运行时绘制实际轨迹');
    const activeReference = page.locator('.run-route', { hasText: `参考路径：${executedRoute}` });
    check(await until(async () => await activeReference.isVisible() && !!(await mapCurve()) && (await mapCurve()) !== manualCurve, 'executed reference drawn'), '运行时地图从手选路径切到实际执行路径');
    const executedCurve = await mapCurve();
    await page.screenshot({ path: 'e2e/run.png' });
    const stopRun = () => page.getByRole('button', { name: 'STOP', exact: true }).click();
    const showsRoute = async (name: string | null, curve: string | null) =>
      await routePick.isVisible() && await routePick.inputValue() === name && (await mapCurve()) === curve;
    await stopRun();
    check(await until(async () => (await page.locator('.run-status').innerText()).includes('已停止'), 'stopped'), 'STOP 后回到已停止');
    check(await until(() => showsRoute(executedRoute, executedCurve), 'retained route'), '停止后地图和下拉框保留实际执行路径');
    check(await page.evaluate(() => JSON.parse(localStorage.getItem('az.settings') ?? '{}').lastRunRoute) === manualRoute, '保留执行路径不覆盖保存的手选偏好');
    const checkManualReference = async (message: string, label: string, ready: () => Promise<boolean> = async () => true) => {
      const ok = await until(async () => await ready() && await showsRoute(manualRoute, manualCurve), label);
      check(ok, ok ? message : `${message}（选项=${await routePick.inputValue()}，曲线=${(await mapCurve())?.slice(0, 80)}，预期曲线=${manualCurve?.slice(0, 80)}）`);
    };
    await routePick.selectOption(manualRoute);
    await checkManualReference('停止后手动切换时地图立即改画手选路径', 'manual override');

    const startRun = async (name: string) => {
      await page.locator('#run-op').selectOption(name);
      await page.getByRole('button', { name: 'INIT', exact: true }).click();
      await page.getByRole('button', { name: 'START', exact: true }).click();
    };
    await startRun(opName);
    await activeReference.waitFor();
    await stopRun();
    check(await until(() => showsRoute(executedRoute, executedCurve), 'second retained route'), '再次运行后仍保留执行路径');
    await startRun(cmdOp);
    await checkManualReference('下一轮不报告路径时回到手选参考路径', 'new run without route', async () => await page.locator('.run-status').getAttribute('data-phase') === 'RUNNING');
    await stopRun();
    check(await until(async () => await page.locator('.run-status').getAttribute('data-phase') === 'STOPPED', 'stop pathless run'), '无路径运行结束后回到已停止');

    // STOP 是安全操作：内容滚到底时仍须可见且不被遮挡
    for (const [width, height] of [[800, 390], [1280, 500], [390, 800]] as const) {
      await page.setViewportSize({ width, height });
      const r = await page.evaluate(() => {
        let overflowed = false;
        for (const s of ['.run-side', '.run-main']) {
          const el = document.querySelector(s) as HTMLElement;
          if (el.scrollHeight > el.clientHeight) overflowed = true;
          el.scrollTop = el.scrollHeight;
        }
        const b = document.querySelector('button.stop') as HTMLElement;
        const box = b.getBoundingClientRect();
        const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        return { overflowed, visible: box.top >= 0 && box.bottom <= innerHeight && !!hit && b.contains(hit) };
      });
      const drawer = await panel.isVisible();
      check(r.visible && drawer, `${width}×${height} 指令栏打开且滚到底后 STOP 仍可见可点 (overflowed=${r.overflowed} visible=${r.visible} panel=${drawer})`);
    }

    // 手机：抽屉可收起和重新打开
    await page.getByRole('button', { name: '收起指令栏' }).click();
    check(!(await panel.isVisible()), '可收起指令栏');
    await page.locator('.run-main').evaluate((el) => { el.scrollTop = 0; });
    await page.locator('.cmd-toggle').click();
    check(await panel.isVisible() && (await page.locator('[id="cmd-shoot-0"]').inputValue()).trim() === '3', '重新打开指令栏且保留已填参数');
    await page.setViewportSize({ width: 1280, height: 800 });

    // 真机现状：目录为空
    robot.setCommands([]);
    check(await until(async () => (await panel.innerText()).includes('没有提供可用指令'), 'empty catalog'), '目录为空时显示空状态');

    // 断线重连：停掉 mock 再启动
    await page.screenshot({ path: 'e2e/final.png' });
    check(errors.length === 0, `页面无控制台错误 ${errors.slice(0, 3).join(' | ')}`);
    // PWA：启用 Service Worker，预缓存后离线重载
    const ctx2 = await browser.newContext({ viewport: { width: 1000, height: 700 } });
    const off = await ctx2.newPage();
    const offErrors: string[] = [];
    let offlinePhase = false;
    off.on('pageerror', (e) => { if (offlinePhase) offErrors.push(`pageerror: ${e}`); });
    off.on('console', (m) => {
      // 浏览器自己对失败网络请求打的 "Failed to load resource" 不算应用报错
      if (offlinePhase && (m.type() === 'error' || m.type() === 'warning') && !m.text().startsWith('Failed to load resource')) offErrors.push(`console.${m.type()}: ${m.text()}`);
    });
    await ctx2.addInitScript((addr) => {
      if (!localStorage.getItem('az.settings')) localStorage.setItem('az.settings', JSON.stringify({ robotAddress: addr, fieldMap: '27', lastRunRoute: '' }));
    }, robot.url);
    await off.goto(`http://localhost:${PORT}/#/`);
    check(await until(async () => off.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())?.active), 'sw active', 15000), 'Service Worker 已激活');
    await off.reload();
    await new Promise((r) => setTimeout(r, 1500));
    await ctx2.setOffline(true);
    offlinePhase = true;
    await off.reload();
    check(await off.locator('.brand').innerText() === 'AzConductor', '离线重载仍可打开应用（PWA 预缓存）');
    // 带查询串、非根路径的导航也要能回退到应用壳
    await off.goto(`http://localhost:${PORT}/?source=pwa#/`);
    check(await off.locator('.brand').innerText() === 'AzConductor', '离线下带查询串的地址仍可打开应用');
    // 离线下进入编辑器与运行页，场地图必须来自缓存
    await off.getByRole('button', { name: /新建路径/ }).first().click();
    await off.locator('dialog input[type=text]').fill('离线路径');
    await off.locator('dialog button[type=submit]').click();
    await off.waitForURL(/#\/edit\//);
    check(await until(() => off.evaluate(() => { const i = document.querySelector('.ed-field image'); return !!i; }), 'field image'), '离线编辑器渲染场地');
    const imgOk = await off.evaluate(async () => {
      const href = document.querySelector('.ed-field image')?.getAttribute('href') ?? '';
      try { return (await fetch(href)).ok; } catch { return false; }
    });
    check(imgOk, '离线下场地图可从缓存读取');
    await off.goto(`http://localhost:${PORT}/#/run`);
    await new Promise((r) => setTimeout(r, 2500)); // 让连接重试与同步引擎跑几轮
    check(await off.locator('.conn').count() > 0, '离线运行页正常渲染');
    check(offErrors.length === 0, `离线全程无应用报错 ${offErrors.slice(0, 3).join(' | ')}`);
    offlinePhase = false;
    await ctx2.setOffline(false);
  } finally {
    try { await browser?.close(); }
    finally {
      preview.kill();
      await robot.stop();
    }
  }
  log(failures === 0 ? 'ALL PASSED' : `${failures} FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
