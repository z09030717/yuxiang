// 製作並套用 LINE 圖文選單（聊天室最下方的大按鈕），內容在 texts.js 的 MENU、INVOICE_MENU 和 AI_MENU
// npm run menu:preview  只產生 richmenu 開頭的四張圖片，不會更動 LINE
// npm run menu          產生圖片並套用到 LINE
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { LineBotClient } from '@line/bot-sdk';
import { AI, INVOICE, MENU_NAMES, RAIL, WEATHER } from './mode.js';
import { AI_MENU, INVOICE_MENU, LIFF_ID, MENU, MENU_BAR } from './texts.js';

const WIDTH = 2500;
const TAB_HEIGHT = 236;

// 把寬度平均分成幾格
const split = (count, y, height) =>
  Array.from({ length: count }, (_, i) => {
    const x = Math.round((WIDTH * i) / count);
    return { x, y, width: Math.round((WIDTH * (i + 1)) / count) - x, height };
  });

const TABS = [
  { mode: WEATHER, icon: '🌤️', label: '查天氣', text: '查天氣' },
  { mode: RAIL, icon: '🚄', label: '台鐵高鐵', text: '台鐵高鐵' },
  { mode: INVOICE, icon: '🧾', label: '發票', text: '發票對獎' },
  { mode: AI, icon: '🤖', label: 'AI 問答', text: 'AI問答' },
];

// 只有一排按鈕的選單
function smallMenu(mode, image, items) {
  return { mode, image, height: 843, items, areas: split(items.length, 236, 607), styleOf: () => ['ask', '#1D3557'] };
}

// 台鐵高鐵的選單：畫成查詢表單的樣子。圖文選單只是圖片，不能直接選，點下去會打開選站網頁
const field = (name) => `<span class="field">${name}<em>▼</em></span>`;
const RAIL_MENU = {
  mode: RAIL,
  image: 'richmenu-rail.png',
  height: 843,
  items: [
    {
      label: '查台鐵',
      page: '?type=tra',
      html: `<b>台鐵</b><div class="fields"><div>起${field('縣市')}${field('站點')}</div><div>到${field('縣市')}${field('站點')}</div></div><span class="go">查詢</span>`,
    },
    { icon: '🚄', label: '切換高鐵', page: '?type=thsr' },
    { icon: '❓', label: '怎麼查', text: '怎麼查車次' },
  ],
  areas: [{ x: 0, y: 236, width: WIDTH, height: 400 }, ...split(2, 636, 207)],
  styleOf: (i) => [['form', 'wide thsr', 'wide'][i], '#1D3557'],
};

const BACKGROUNDS = { [WEATHER]: '#FFF6EC', [RAIL]: '#FDF0E6', [INVOICE]: '#EAF6EE', [AI]: '#EAF2FB' };

// 每張選單：上面是四個功能的分頁，下面是各自的按鈕（areas 是每一格的位置與大小）
const MENUS = [
  {
    mode: WEATHER,
    image: 'richmenu.png',
    height: 1686,
    items: MENU,
    areas: [
      { x: 0, y: 236, width: 1640, height: 900 },
      { x: 1640, y: 236, width: 860, height: 450 },
      { x: 1640, y: 686, width: 860, height: 450 },
      ...split(MENU.length - 3, 1136, 550),
    ],
    styleOf: (i) => (i === 0 ? ['big', '#FFE9C2'] : i < 3 ? [`side side${i}`, '#3A1410'] : ['city', '#A3182B']),
  },
  RAIL_MENU,
  smallMenu(INVOICE, 'richmenu-invoice.png', INVOICE_MENU),
  smallMenu(AI, 'richmenu-ai.png', AI_MENU),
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

async function buildHtml({ mode, height, items, areas, styleOf }) {
  const icons = await Promise.all(items.map(({ icon }, i) => (icon ? iconHtml(icon, styleOf(i)[1]) : '')));
  const box = ({ x, y, width, height: h }, kind, content) =>
    `<div class="cell" style="left:${x}px;top:${y}px;width:${width}px;height:${h}px"><div class="${kind}">${content}</div></div>`;
  const tabs = split(TABS.length, 0, TAB_HEIGHT).map((area, i) =>
    box(area, `tab ${TABS[i].mode === mode ? `on-${mode}` : ''}`, `<i>${TABS[i].icon}</i><b>${TABS[i].label}</b>`),
  );
  const cells = items.map(({ label, note, html }, i) =>
    box(
      areas[i],
      styleOf(i)[0],
      html ?? `${icons[i]}<b>${escapeHtml(label)}</b>${note ? `<small>${escapeHtml(note)}</small>` : ''}`,
    ),
  );
  return `<!doctype html><meta charset="utf-8"><style>
    * { box-sizing: border-box; margin: 0; }
    body { width: ${WIDTH}px; height: ${height}px; position: relative; overflow: hidden;
      background: ${BACKGROUNDS[mode]}; font-family: "Microsoft JhengHei", sans-serif; }
    .cell { position: absolute; padding: 20px; }
    .cell > div { width: 100%; height: 100%; display: flex; flex-direction: column;
      align-items: center; justify-content: center; border-radius: 48px; white-space: nowrap; }
    i { font-style: normal; font-family: "Segoe UI Emoji"; line-height: 1.2; }
    i img { display: block; width: 1em; height: 1em; margin: 0.1em 0; }
    b { font-weight: 700; }
    .tab { flex-direction: row !important; gap: 20px; background: #DAD5CE; color: #4A4540; }
    .tab i { font-size: 100px; } .tab b { font-size: 96px; }
    .on-weather { background: #A3182B; color: #FFF6EC; }
    .on-rail { background: #B8480E; color: #FFFFFF; }
    .on-invoice { background: #1E6B45; color: #FFFFFF; }
    .on-ai { background: #1D4E89; color: #FFFFFF; }
    .ask { background: #FFFFFF; color: #1D3557; }
    .ask i { font-size: 220px; } .ask b { font-size: 104px; margin-top: 30px; }
    .form { flex-direction: row !important; gap: 50px; background: #FFFFFF; color: #1D3557; padding: 0 40px; }
    .form > b { font-size: 120px; color: #1F4E8C; }
    .fields { display: grid; gap: 24px; font-size: 96px; font-weight: 700; }
    .fields > div { display: flex; align-items: center; gap: 28px; }
    .field { display: flex; justify-content: space-between; align-items: center; width: 600px; height: 144px; padding: 0 40px;
      font-size: 84px; font-weight: 400; color: #5A6675; border: 6px solid #9AA8BA; border-radius: 28px; }
    .field em { font-style: normal; font-size: 48px; color: #1F4E8C; }
    .go { padding: 84px 60px; font-size: 110px; font-weight: 700; color: #FFFFFF; background: #A3182B; border-radius: 40px; }
    .wide { flex-direction: row !important; gap: 30px; background: #FFFFFF; color: #1D3557; }
    .wide i { font-size: 100px; } .wide b { font-size: 96px; }
    .thsr { background: #B8480E; color: #FFFFFF; }
    .big { background: #A3182B; color: #FFE9C2; border: 14px solid #E0A83C; }
    .big i { font-size: 340px; } .big b { font-size: 180px; }
    .big small { font-size: 80px; margin-top: 10px; }
    .side { flex-direction: row !important; gap: 36px; color: #3A1410; }
    .side i { font-size: 200px; } .side b { font-size: 112px; }
    .side1 { background: #FFD166; } .side2 { background: #BFE3DD; }
    .city i { font-size: 200px; }
    .city b { margin-top: 28px; width: 100%; max-width: 330px; padding: 14px 0; text-align: center;
      font-size: 104px; color: #FFF6EC; background: #A3182B; border-radius: 40px; }
  </style>${tabs.join('')}${cells.join('')}`;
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

  const png = readFileSync(image);
  const size = `${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`;
  if (size !== `${WIDTH}x${menu.height}`) throw new Error(`圖片尺寸不正確：${size}`);
  if (png.length > 1024 * 1024) throw new Error('圖片超過 LINE 規定的 1 MB');
  return png;
}

// 按鈕是傳送文字，或打開 public 裡的網頁（有 page 時）
async function pageBase(client) {
  if (LIFF_ID) return `https://liff.line.me/${LIFF_ID}`;
  const { endpoint } = await client.getWebhookEndpoint(); // 網頁和 Webhook 在同一個伺服器
  return new URL('/rail.html', endpoint).href;
}

async function createMenu(client, menu, png) {
  const base = menu.items.some((item) => item.page) && (await pageBase(client));
  const toArea = (bounds, item) => ({
    bounds,
    action: item.page
      ? { type: 'uri', label: item.label, uri: `${base}${item.page}` }
      : { type: 'message', label: item.label, text: item.text },
  });
  const { richMenuId } = await client.createRichMenu({
    size: { width: WIDTH, height: menu.height },
    selected: true, // 打開聊天室時自動展開
    name: MENU_NAMES[menu.mode],
    chatBarText: MENU_BAR,
    areas: [
      ...split(TABS.length, 0, TAB_HEIGHT).map((bounds, i) => toArea(bounds, TABS[i])),
      ...menu.items.map((item, i) => toArea(menu.areas[i], item)),
    ],
  });
  await client.setRichMenuImage(richMenuId, new Blob([png], { type: 'image/png' }));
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
    await client.setDefaultRichMenu(ids[0]); // 預設是查天氣
  } catch (err) {
    for (const id of ids) await client.deleteRichMenu(id);
    throw err;
  }
  // 新選單成功後，才刪除這支程式以前建立的舊選單
  for (const old of oldMenus.filter(({ name }) => Object.values(MENU_NAMES).includes(name))) {
    await client.deleteRichMenu(old.richMenuId);
  }
}

try {
  if (MENU.length < 7 || MENU.length > 11) throw new Error(`MENU 要有 7～11 格，現在是 ${MENU.length} 格`);
  if (AI_MENU.length !== 4) throw new Error(`AI_MENU 要剛好 4 格，現在是 ${AI_MENU.length} 格`);
  for (const [name, items] of Object.entries({ INVOICE_MENU })) {
    if (items.length < 3 || items.length > 5) throw new Error(`${name} 要有 3～5 格，現在是 ${items.length} 格`);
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
