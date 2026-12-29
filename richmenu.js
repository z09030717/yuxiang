// 製作並套用 LINE 圖文選單（聊天室最下方的大按鈕），內容在 texts.js 的 MENU、INVOICE_MENU 和 AI_MENU
// npm run menu:preview  只產生 richmenu 開頭的四張圖片，不會更動 LINE
// npm run menu          產生圖片並套用到 LINE
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { LineBotClient } from '@line/bot-sdk';
import { ART, artSvg, PLAIN } from './art.js';
import { AI, INVOICE, menuAlias, MENU_NAMES, RAIL, WEATHER } from './mode.js';
import { AI_INPUT, AI_MENU, AI_MENU_BAR, INVOICE_MENU, LIFF_ID, MENU, MENU_BAR } from './texts.js';

const WIDTH = 2500;
const TAB_HEIGHT = 236;

// 把寬度平均分成幾格
const split = (count, y, height) =>
  Array.from({ length: count }, (_, i) => {
    const x = Math.round((WIDTH * i) / count);
    return { x, y, width: Math.round((WIDTH * (i + 1)) / count) - x, height };
  });

// 分頁：點了會直接切換選單，不會在聊天室送出文字
const TABS = [
  { mode: WEATHER, label: '查天氣' },
  { mode: RAIL, label: '台鐵高鐵' },
  { mode: INVOICE, label: '發票' },
  { mode: AI, label: 'AI 問答' },
];

// 每張選單：上面是四個功能的分頁，下面是一排按鈕（areas 是每一格的位置與大小）
const menuOf = (mode, image, items) => ({ mode, image, height: 843, items, areas: split(items.length, 236, 607) });

const MENUS = [
  menuOf(WEATHER, 'richmenu.jpg', MENU),
  // 台鐵高鐵：點下去會打開選站視窗 public/rail.html
  menuOf(RAIL, 'richmenu-rail.jpg', [
    { icon: 'art:tra', label: '查台鐵', note: '選車站、時間', page: '?type=tra' },
    { icon: 'art:thsr', label: '查高鐵', note: '選車站、時間', page: '?type=thsr' },
  ]),
  menuOf(INVOICE, 'richmenu-invoice.jpg', INVOICE_MENU),
  // AI 問答：上面多一條輸入框，點了會打開鍵盤
  {
    ...menuOf(AI, 'richmenu-ai.jpg', [{ ...AI_INPUT, keyboard: true }, ...AI_MENU]),
    areas: [{ x: 0, y: 236, width: WIDTH, height: 214 }, ...split(AI_MENU.length, 450, 393)],
    small: true,
  },
];

// 分頁列的配色；每一格的底色和圖案在 art.js
const COLORS = { ink: '#1D1B19', paper: '#FFFFFF', muted: '#CFCBC2' };

const escapeHtml = (text) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;');

// icon 可以是 art.js 裡的圖案（例如 art:sun）、表情符號，或 Iconify 圖示名稱（例如 solar:add-circle-outline）
async function iconHtml(icon, color) {
  const match = /^([a-z0-9-]+):([a-z0-9-]+)$/.exec(icon);
  if (!match) return `<i class="plain">${escapeHtml(icon)}</i>`;
  if (match[1] === 'art') {
    if (!ART[match[2]]) throw new Error(`art.js 裡沒有這個圖案：${match[2]}`);
    return `<i>${artSvg(match[2])}</i>`;
  }
  const url = `https://api.iconify.design/${match[1]}/${match[2]}.svg?color=${encodeURIComponent(color)}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`找不到圖示：${icon}`);
  const svg = Buffer.from(await res.arrayBuffer()).toString('base64');
  return `<i class="plain"><img src="data:image/svg+xml;base64,${svg}"></i>`;
}

// 兩格之間像票券的撕線：上下各一個半圓缺口，中間一排圓點
function tearLine({ x, y, height }) {
  const dots = Array.from({ length: Math.floor((height - 100) / 40) }, (_, i) => `<circle cx="${x}" cy="${y + 70 + i * 40}" r="8"/>`);
  return `<path d="M${x - 34} ${y}a34 34 0 0 0 68 0z"/>${dots.join('')}<circle cx="${x}" cy="${y + height}" r="34"/>`;
}

async function buildHtml({ mode, height, items, areas, small }) {
  const place = ({ x, y, width, height: h }) => `left:${x}px;top:${y}px;width:${width}px;height:${h}px`;
  const tabs = split(TABS.length, 0, TAB_HEIGHT).map((area, i) =>
    `<div class="tab ${TABS[i].mode === mode ? 'on' : ''}" style="${place(area)}">${TABS[i].label}</div>`,
  );
  const size = small ? 'small' : items.length === 2 ? 'large' : '';
  const cells = await Promise.all(items.map(async ({ icon, label, note, keyboard }, i) => {
    if (keyboard) return `<div class="input" style="${place(areas[i])}"><span></span>${escapeHtml(label)}</div>`;
    const { back, text } = ART[icon.replace('art:', '')] ?? PLAIN[i % PLAIN.length];
    return `<div class="cell ${size}" style="${place(areas[i])};background:${back};color:${text}">${await iconHtml(icon, text)}<b>${escapeHtml(label)}</b>${note ? `<small>${escapeHtml(note)}</small>` : ''}</div>`;
  }));
  const tears = areas.filter(({ x }) => x > 0).map(tearLine).join('');
  return `<!doctype html><meta charset="utf-8"><style>
    * { box-sizing: border-box; margin: 0; }
    body { width: ${WIDTH}px; height: ${height}px; position: relative; overflow: hidden; background: ${COLORS.ink};
      font-family: "Noto Sans TC", "Microsoft JhengHei", sans-serif; }
    body > * { position: absolute; }
    .tab { display: flex; align-items: center; justify-content: center; font-size: 92px; font-weight: 700; color: ${COLORS.muted}; }
    .on { background: ${COLORS.paper}; color: ${COLORS.ink}; }
    .cell { overflow: hidden; padding: 44px 60px; white-space: nowrap; }
    .cell b { position: relative; display: block; font: 900 128px/1.25 "Noto Serif TC", "Microsoft JhengHei", serif; }
    .cell small { position: relative; display: block; margin-top: 10px; font-size: 64px; font-weight: 500; }
    .cell i { position: absolute; right: 0; bottom: -30px; width: 400px; height: 400px; font-style: normal; }
    .cell svg { display: block; width: 100%; height: 100%; font-family: "Noto Serif TC", serif; font-weight: 900; }
    .cell .plain { display: flex; align-items: flex-end; justify-content: flex-end; bottom: 40px; right: 50px; font: 220px/1.1 "Segoe UI Emoji"; }
    .cell .plain img { width: 1em; height: 1em; }
    .large b { font-size: 156px; }
    .large i { right: 0; bottom: -30px; width: 440px; height: 440px; }
    .small { padding: 26px 44px; }
    .small b { font-size: 104px; }
    .small i { right: 12px; bottom: -24px; width: 230px; height: 230px; }
    .small .plain { bottom: 24px; right: 40px; font-size: 140px; }
    .input { display: flex; align-items: center; gap: 28px; padding: 0 60px; background: ${COLORS.paper}; color: #6A665F; font-size: 92px; border-bottom: 14px solid ${COLORS.ink}; }
    .input span { width: 10px; height: 104px; background: #C8322B; }
    .tears { left: 0; top: 0; fill: ${COLORS.ink}; }
  </style>${tabs.join('')}${cells.join('')}<svg class="tears" width="${WIDTH}" height="${height}">${tears}</svg>`;
}

async function renderImage(menu) {
  const image = join(import.meta.dirname, menu.image);
  const browser = [
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
  ].find((path) => existsSync(path));
  if (!browser) throw new Error('找不到 Edge 或 Chrome，無法產生圖片');

  const folder = mkdtempSync(join(tmpdir(), 'richmenu-'));
  try {
    const page = join(folder, 'menu.html');
    writeFileSync(page, await buildHtml(menu));
    execFileSync(browser, [
      '--headless', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1',
      `--user-data-dir=${join(folder, 'profile')}`, `--window-size=${WIDTH},${menu.height}`,
      `--screenshot=${image}`, pathToFileURL(page).href,
    ], { stdio: 'ignore', timeout: 60_000 });
  } finally {
    rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  }

  const photo = readFileSync(image);
  const frame = photo.indexOf(Buffer.from([0xff, 0xc0])); // JPG 裡記錄圖片高、寬的位置
  const size = `${photo.readUInt16BE(frame + 7)}x${photo.readUInt16BE(frame + 5)}`;
  if (size !== `${WIDTH}x${menu.height}`) throw new Error(`圖片尺寸不正確：${size}`);
  if (photo.length > 1024 * 1024) throw new Error('圖片超過 LINE 規定的 1 MB');
  return photo;
}

async function pageBase(client) {
  if (LIFF_ID) return `https://liff.line.me/${LIFF_ID}`;
  const { endpoint } = await client.getWebhookEndpoint(); // 網頁和 Webhook 在同一個伺服器
  return new URL('/rail.html', endpoint).href;
}

const tabArea = (bounds, { mode, label }) => ({
  bounds,
  action: { type: 'richmenuswitch', label, richMenuAliasId: menuAlias(mode), data: mode },
});

async function createMenu(client, menu, photo) {
  const base = menu.items.some((item) => item.page) && (await pageBase(client));
  // 按鈕有三種：打開鍵盤、打開 public 裡的網頁（有 page 時）、傳送文字
  const actionOf = ({ label, text, page, keyboard }) => {
    if (keyboard) return { type: 'postback', label, data: 'keyboard', inputOption: 'openKeyboard' };
    if (page) return { type: 'uri', label, uri: `${base}${page}` };
    return { type: 'message', label, text };
  };
  const toArea = (bounds, item) => ({ bounds, action: actionOf(item) });
  const { richMenuId } = await client.createRichMenu({
    size: { width: WIDTH, height: menu.height },
    selected: true, // 打開聊天室時自動展開
    name: MENU_NAMES[menu.mode],
    chatBarText: menu.mode === AI ? AI_MENU_BAR : MENU_BAR,
    areas: [
      ...split(TABS.length, 0, TAB_HEIGHT).map((bounds, i) => tabArea(bounds, TABS[i])),
      ...menu.items.map((item, i) => toArea(menu.areas[i], item)),
    ],
  });
  await client.setRichMenuImage(richMenuId, new Blob([photo], { type: 'image/jpeg' }));
  return richMenuId;
}

async function applyMenus(images) {
  const client = LineBotClient.fromChannelAccessToken({
    channelAccessToken: process.env.LINE_CHANNEL_ACCESS_TOKEN,
  });
  const { richmenus: oldMenus } = await client.getRichMenuList();
  const ids = [];
  try {
    for (const [i, menu] of MENUS.entries()) ids.push(await createMenu(client, menu, images[i]));
  } catch (err) {
    for (const id of ids) await client.deleteRichMenu(id);
    throw err;
  }
  // 把分頁的代號指向新選單
  const { aliases } = await client.getRichMenuAliasList();
  for (const [i, { mode }] of MENUS.entries()) {
    const richMenuAliasId = menuAlias(mode);
    if (aliases.some((item) => item.richMenuAliasId === richMenuAliasId)) {
      await client.updateRichMenuAlias(richMenuAliasId, { richMenuId: ids[i] });
    } else {
      await client.createRichMenuAlias({ richMenuAliasId, richMenuId: ids[i] });
    }
  }
  await client.setDefaultRichMenu(ids[0]); // 預設是查天氣
  // 新選單成功後，才刪除這支程式以前建立的舊選單
  for (const old of oldMenus.filter(({ name }) => Object.values(MENU_NAMES).includes(name))) {
    await client.deleteRichMenu(old.richMenuId);
  }
}

try {
  for (const [name, items] of Object.entries({ MENU, INVOICE_MENU, AI_MENU })) {
    if (items.length < 2 || items.length > 4) throw new Error(`${name} 要有 2～4 格，現在是 ${items.length} 格`);
  }
  const images = await Promise.all(MENUS.map(renderImage));
  console.log('圖片已產生：' + MENUS.map(({ image }) => image).join('、'));
  if (!process.argv.includes('--preview')) {
    if (!process.env.LINE_CHANNEL_ACCESS_TOKEN) throw new Error('請先在 .env 填入 LINE_CHANNEL_ACCESS_TOKEN');
    await applyMenus(images);
    console.log('圖文選單已套用！請關閉聊天室再重新打開。');
  }
} catch (err) {
  console.error('失敗：', err.message, err.body ?? '');
  process.exitCode = 1;
}
