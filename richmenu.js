// 製作並套用 LINE 圖文選單（聊天室最下方的大按鈕），內容在 texts.js 的 MENU
// npm run menu:preview  只產生圖片 richmenu.png，不會更動 LINE
// npm run menu          產生圖片並套用到 LINE
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { LineBotClient } from '@line/bot-sdk';
import { MENU, MENU_BAR } from './texts.js';

const NAME = '十三姨選單';
const WIDTH = 2500;
const HEIGHT = 1686;
const IMAGE = join(import.meta.dirname, 'richmenu.png');

// 每一格的位置與大小（像素），順序和 MENU 相同
// 最下面一排會依照格數自動平均分配寬度
const BOTTOM_COUNT = MENU.length - 3;
const bottomX = (i) => Math.round((WIDTH * i) / BOTTOM_COUNT);
const AREAS = [
  { x: 0, y: 0, width: 1640, height: 1086 },
  { x: 1640, y: 0, width: 860, height: 543 },
  { x: 1640, y: 543, width: 860, height: 543 },
  ...MENU.slice(3).map((_, i) => ({
    x: bottomX(i), y: 1086, width: bottomX(i + 1) - bottomX(i), height: 600,
  })),
];

const escapeHtml = (text) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;');

// icon 可以是表情符號，或 Iconify 圖示名稱（例如 solar:add-circle-outline）
async function iconHtml(icon, color) {
  const match = /^([a-z0-9-]+):([a-z0-9-]+)$/.exec(icon);
  if (!match) return `<i>${escapeHtml(icon)}</i>`;
  const url = `https://api.iconify.design/${match[1]}/${match[2]}.svg?color=${encodeURIComponent(color)}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`找不到圖示：${icon}`);
  const svg = Buffer.from(await res.arrayBuffer()).toString('base64');
  return `<i><img src="data:image/svg+xml;base64,${svg}"></i>`;
}

async function buildHtml() {
  const icons = await Promise.all(
    MENU.map(({ icon }, i) => iconHtml(icon, i === 0 ? '#FFE9C2' : i < 3 ? '#3A1410' : '#A3182B')),
  );
  const cells = MENU.map(({ label, note }, i) => {
    const { x, y, width, height } = AREAS[i];
    const kind = i === 0 ? 'big' : i < 3 ? `side side${i}` : 'city';
    return `<div class="cell" style="left:${x}px;top:${y}px;width:${width}px;height:${height}px">
      <div class="${kind}">${icons[i]}<b>${escapeHtml(label)}</b>${
        note ? `<small>${escapeHtml(note)}</small>` : ''
      }</div></div>`;
  }).join('');
  return `<!doctype html><meta charset="utf-8"><style>
    * { box-sizing: border-box; margin: 0; }
    body { width: ${WIDTH}px; height: ${HEIGHT}px; position: relative; overflow: hidden;
      background: #FFF6EC; font-family: "Microsoft JhengHei", sans-serif; }
    .cell { position: absolute; padding: 20px; }
    .cell > div { width: 100%; height: 100%; display: flex; flex-direction: column;
      align-items: center; justify-content: center; border-radius: 48px; white-space: nowrap; }
    i { font-style: normal; font-family: "Segoe UI Emoji"; line-height: 1.2; }
    i img { display: block; width: 1em; height: 1em; margin: 0.1em 0; }
    b { font-weight: 700; }
    .big { background: #A3182B; color: #FFE9C2; border: 14px solid #E0A83C; }
    .big i { font-size: 420px; } .big b { font-size: 200px; }
    .big small { font-size: 88px; margin-top: 16px; }
    .side { flex-direction: row !important; gap: 36px; color: #3A1410; }
    .side i { font-size: 200px; } .side b { font-size: 112px; }
    .side1 { background: #FFD166; } .side2 { background: #BFE3DD; }
    .city i { font-size: 210px; }
    .city b { margin-top: 28px; width: 100%; max-width: 330px; padding: 14px 0; text-align: center;
      font-size: 104px; color: #FFF6EC; background: #A3182B; border-radius: 40px; }
  </style>${cells}`;
}

async function renderImage() {
  const browser = [
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
  ].find((path) => existsSync(path));
  if (!browser) throw new Error('找不到 Edge 或 Chrome，無法產生圖片');

  const folder = mkdtempSync(join(tmpdir(), 'richmenu-'));
  try {
    const page = join(folder, 'menu.html');
    writeFileSync(page, await buildHtml());
    execFileSync(browser, [
      '--headless', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1',
      `--user-data-dir=${join(folder, 'profile')}`, `--window-size=${WIDTH},${HEIGHT}`,
      `--screenshot=${IMAGE}`, pathToFileURL(page).href,
    ], { stdio: 'ignore', timeout: 60_000 });
  } finally {
    rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  }

  const png = readFileSync(IMAGE);
  const size = `${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`;
  if (size !== `${WIDTH}x${HEIGHT}`) throw new Error(`圖片尺寸不正確：${size}`);
  if (png.length > 1024 * 1024) throw new Error('圖片超過 LINE 規定的 1 MB');
  return png;
}

async function applyMenu(png) {
  const client = LineBotClient.fromChannelAccessToken({
    channelAccessToken: process.env.LINE_CHANNEL_ACCESS_TOKEN,
  });
  const menu = {
    size: { width: WIDTH, height: HEIGHT },
    selected: true, // 打開聊天室時自動展開
    name: NAME,
    chatBarText: MENU_BAR,
    areas: MENU.map(({ label, text }, i) => ({
      bounds: AREAS[i],
      action: { type: 'message', label, text },
    })),
  };

  const { richmenus: oldMenus } = await client.getRichMenuList();
  const { richMenuId } = await client.createRichMenu(menu);
  try {
    await client.setRichMenuImage(richMenuId, new Blob([png], { type: 'image/png' }));
    await client.setDefaultRichMenu(richMenuId);
  } catch (err) {
    await client.deleteRichMenu(richMenuId);
    throw err;
  }
  // 新選單成功後，才刪除這支程式以前建立的舊選單
  for (const old of oldMenus.filter(({ name }) => name === NAME)) {
    await client.deleteRichMenu(old.richMenuId);
  }
}

try {
  if (MENU.length < 7 || MENU.length > 11) throw new Error(`MENU 要有 7～11 格，現在是 ${MENU.length} 格`);
  const png = await renderImage();
  console.log('圖片已產生：richmenu.png');
  if (!process.argv.includes('--preview')) {
    if (!process.env.LINE_CHANNEL_ACCESS_TOKEN) throw new Error('請先在 .env 填入 LINE_CHANNEL_ACCESS_TOKEN');
    await applyMenu(png);
    console.log('圖文選單已套用！請關閉聊天室再重新打開。');
  }
} catch (err) {
  console.error('失敗：', err.message, err.body ?? '');
  process.exitCode = 1;
}
