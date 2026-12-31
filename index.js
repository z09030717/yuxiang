// 程式進入點：啟動伺服器並接收 LINE 的 Webhook
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import express from 'express';
import { LineBotClient, middleware, SignatureValidationFailed, JSONParseError } from '@line/bot-sdk';
import { createReply } from './bot.js';
import { chartSvg, toPng, weekSvg } from './chart.js';
import { getHistory, getIntraday, MARKET, refreshQuote, withLatest } from './history.js';
import { getLatestInvoices } from './invoice.js';
import { getMovies, keepNetflixFresh } from './movies.js';
import { getQuotes, searchQuotes } from './quotes.js';
import { hasRailKey, keepRailReady, searchTrains, STATIONS } from './rail.js';
import { getStock, keepStockFresh } from './stock.js';
import { BOOKING, railMessage, railText, toolsMessage, toolsText, weatherMessage, weatherText } from './messages.js';
import { getArticle, getArticles, getFreshNews, getNewsList, getNewsTab, keepNewsFresh, peekNewsList } from './news.js';
import { LIFF_ID, RAIL_ERROR, TOOLS, TOOLS_NOTE, TOOLS_TITLE } from './texts.js';
import { CITIES, getHourly, getWeekForecast, hoursOfDay, isPlace, next24Hours, TOWNS } from './weather.js';

const { LINE_CHANNEL_SECRET, LINE_CHANNEL_ACCESS_TOKEN, PORT = 3000 } = process.env;

const missing = ['LINE_CHANNEL_SECRET', 'LINE_CHANNEL_ACCESS_TOKEN', 'CWA_API_KEY'].filter(
  (name) => !process.env[name],
);
if (missing.length > 0) {
  console.error(`缺少設定：${missing.join('、')}\n請將 .env.example 複製為 .env 並填入金鑰。`);
  process.exit(1);
}

const client = LineBotClient.fromChannelAccessToken({
  channelAccessToken: LINE_CHANNEL_ACCESS_TOKEN,
});
const app = express();

// 上拉視窗 public/rail.html：縣市、車站這些資料直接寫進網頁一起送出，手機不用再多問一次
const PAGE = join(import.meta.dirname, 'public', 'rail.html');
const SHARE_PAGE = join(import.meta.dirname, 'public', 'share.html');
let basicId; // 官方帳號的 ID（@ 開頭），用來回到聊天室

async function loadBasicId() {
  try {
    basicId ??= (await client.getBotInfo()).basicId;
  } catch (err) {
    console.error('取得官方帳號 ID 失敗：', err.message);
  }
}

// 每個人看到的都一樣的資料，在背景先準備好；打開上拉視窗時直接跟網頁一起送出，手機不用再多問一次
const getChart = async (code) => ({ days: (await getHistory(code)).map(({ date, price }) => [date, price]), latest: null });
const SHARED = {
  stock: { '/stock': getStock, [`/history/${MARKET}`]: () => getChart(MARKET), '/intraday': getIntraday },
  movie: { '/movies': getMovies },
  invoice: { '/invoices': getLatestInvoices },
};
const WARM_MS = 3 * 60 * 1000;
const ready = new Map(); // 網址 → { data, time }

async function keepReady() {
  await Promise.all(Object.values(SHARED).flatMap(Object.entries).map(async ([url, load]) => {
    try {
      ready.set(url, { data: await load(), time: Date.now() });
    } catch (err) {
      console.error(`準備 ${url} 失敗：`, err.message);
    }
  }));
  setTimeout(keepReady, WARM_MS).unref();
}

// 用 LIFF 打開時，網址的參數會放在 liff.state 裡
const pageQuery = (query) => (query.type ? new URLSearchParams(query) : new URLSearchParams(String(query['liff.state'] ?? '').split('?')[1]));

// 太舊的（一直更新失敗）就不附上，讓網頁自己來問
function readyFor(type, path) {
  if (type === 'news' && path) { // 從卡片直接打開一則
    const url = articleUrl(path);
    const article = getArticles([url])[url];
    return article ? { [`/article?path=${path}`]: article } : {};
  }
  if (type === 'news') return peekNewsList() ? { '/news': peekNewsList() } : {};
  const urls = Object.hasOwn(SHARED, type) ? Object.keys(SHARED[type]) : [];
  return Object.fromEntries(urls.filter((url) => Date.now() - ready.get(url)?.time < 3 * WARM_MS).map((url) => [url, ready.get(url).data]));
}

const toJson = (data) => JSON.stringify(data).replaceAll('<', '\\u003c');

app.get('/rail.html', async (req, res) => {
  const query = pageQuery(req.query);
  // 從卡片按「分享」：只送很小的網頁。卡片內容已經準備好就一起附上，還沒好也不等，網頁會趁使用者選大小時來拿
  if (query.has('share')) {
    const [html, share] = await Promise.all([
      readFile(SHARE_PAGE, 'utf8'),
      Promise.race([getShare(query.get('type'), query.get('share')).catch(() => null), new Promise((done) => setTimeout(done, 0, null))]),
    ]);
    const page = html.replace("/*LIFF_ID*/ ''", () => toJson(LIFF_ID)).replace('/*SHARE*/ null', () => toJson(share));
    return res.set('Cache-Control', 'no-store').type('html').send(page);
  }
  const [html] = await Promise.all([readFile(PAGE, 'utf8'), loadBasicId()]);
  const options = { liffId: LIFF_ID, basicId, cities: CITIES, towns: TOWNS, booking: BOOKING, stations: hasRailKey() ? STATIONS : null };
  const page = html.replace('/*OPTIONS*/ null', () => toJson(options)).replace('/*READY*/ {}', () => toJson(readyFor(query.get('type'), query.get('path'))));
  // 手機不可以存這個網頁，不然從訂票網頁返回時，會拿出以前存的舊版
  res.set('Cache-Control', 'no-store').type('html').send(page);
});

// public 資料夾裡的檔案（影片、圖片）任何人都能用網址打開
app.use(express.static(join(import.meta.dirname, 'public'), {
  setHeaders(res, path) {
    // 背景照片先用手機裡存的，超過一小時會在背後換成新的
    if (/bg-[^/\\]+$/.test(path)) res.set('Cache-Control', 'public, max-age=3600, stale-while-revalidate=604800');
  },
}));

// 工具首頁：可以加到手機桌面，內容和「工具分享」的卡片一樣
app.get('/tools', async (req, res) => {
  const html = await readFile(join(import.meta.dirname, 'public', 'tools.html'), 'utf8');
  const data = { title: TOOLS_TITLE, note: TOOLS_NOTE, tools: TOOLS };
  res.set('Cache-Control', 'no-cache').type('html').send(html.replace('/*TOOLS*/ {}', () => toJson(data)));
});

// 加到桌面後的名稱、圖示和打開的網頁
app.get('/tools.webmanifest', (req, res) => {
  res.type('application/manifest+json').send(JSON.stringify({
    name: TOOLS_TITLE,
    short_name: TOOLS_TITLE,
    id: '/tools',
    start_url: '/tools',
    scope: '/',
    display: 'standalone',
    background_color: '#10151F',
    theme_color: '#10151F',
    icons: [192, 512].map((size) => ({ src: `/home-${size}.png`, sizes: `${size}x${size}`, type: 'image/png', purpose: 'any maskable' })),
  }));
});

app.get('/', (req, res) => res.send('LINE 天氣機器人運作中'));

// 天氣卡片裡的曲線圖：/chart/臺中市.png 是未來 24 小時，加上 ?day=2026-12-31 是那一天
const charts = new Map(); // 畫好的圖留 10 分鐘，很多人看同一張時不用重畫

async function drawChart(city, day) {
  const hourly = await getHourly(city).catch(() => null);
  if (!day) return chartSvg(next24Hours(hourly));
  const hours = hoursOfDay(hourly, day);
  return hours ? chartSvg(hours) : weekSvg((await getWeekForecast(city)).days.slice(0, 7), day);
}

app.get('/chart/:file', async (req, res) => {
  const city = req.params.file.replace(/\.png$/, ''); // 臺中市，或加上地區的「新北市三重區」
  const day = /^\d{4}-\d{2}-\d{2}$/.test(req.query.day) ? req.query.day : '';
  if (!isPlace(city)) return res.sendStatus(404);
  try {
    const now = Date.now();
    for (const [key, chart] of charts) if (now > chart.expires) charts.delete(key);
    const key = city + day;
    if (!charts.has(key)) {
      const png = toPng(await drawChart(city, day));
      if (charts.size < 300) charts.set(key, { png, expires: now + 10 * 60 * 1000 });
      return res.set('Cache-Control', 'public, max-age=600').type('png').send(png);
    }
    res.set('Cache-Control', 'public, max-age=600').type('png').send(charts.get(key).png);
  } catch (err) {
    console.error('曲線圖失敗：', err.message);
    res.sendStatus(503);
  }
});

// 上拉視窗的互動天氣：一週預報加逐時預報
app.get('/weather/:city', async (req, res) => {
  const { city } = req.params;
  if (!isPlace(city)) return res.sendStatus(404);
  try {
    const [week, hourly] = await Promise.all([getWeekForecast(city), getHourly(city).catch(() => null)]);
    res.json({ days: week.days.slice(0, 7), hourly });
  } catch (err) {
    console.error('互動天氣失敗：', err.message);
    res.status(503).type('text').send('🚧 目前無法取得天氣資料，請稍後再試一次。');
  }
});

// 上拉視窗的發票中獎號碼：最新兩期
app.get('/invoices', async (req, res) => {
  try {
    res.json(await getLatestInvoices());
  } catch (err) {
    console.error('中獎號碼失敗：', err.message);
    res.status(503).type('text').send('🚧 目前無法取得中獎號碼，請稍後再試一次。');
  }
});

// 上拉視窗直接對獎，用的是同一份對獎規則（裡面沒有密碼，可以公開）
app.get('/invoice.js', (req, res) => res.sendFile('invoice.js', { root: import.meta.dirname }));

// 上拉視窗的台股：大盤，和用名稱或代號找個股
app.get('/stock', async (req, res) => {
  try {
    res.json(await getStock());
  } catch (err) {
    console.error('台股大盤失敗：', err.message);
    res.status(503).type('text').send('🚧 目前無法取得大盤資料，請稍後再試一次。');
  }
});

app.get('/quotes', async (req, res) => {
  const quotes = await getQuotes();
  const failed = () => res.status(503).type('text').send('🚧 目前無法取得個股資料，請稍後再試一次。');
  if (quotes.length === 0) return failed();
  const { exact, others } = searchQuotes(quotes, String(req.query.q ?? '').slice(0, 25));
  if (exact?.price !== null) return res.json({ exact, others });
  const quote = await refreshQuote(exact); // 備援的清單沒有價格，這時才查
  if (quote.price === null) return failed();
  res.json({ exact: quote, others });
});

// 曲線圖：最近一年每天的收盤；latest 是有更新的收盤時，換上新價格的個股資料
app.get('/history/:code', async (req, res) => {
  const { code } = req.params;
  try {
    if (code === MARKET) return res.json(await getChart(MARKET));
    const quote = (await getQuotes()).find((item) => item.code === code);
    if (!quote) return res.sendStatus(404);
    const days = await getHistory(code);
    const latest = withLatest(quote, days);
    res.json({ days: days.map(({ date, price }) => [date, price]), latest: latest === quote ? null : latest });
  } catch (err) {
    console.error('歷史股價失敗：', err.message);
    res.sendStatus(503);
  }
});

// 大盤的每分鐘、每小時曲線圖
app.get('/intraday', async (req, res) => {
  try {
    res.json(await getIntraday());
  } catch (err) {
    console.error('大盤盤中資料失敗：', err.message);
    res.sendStatus(503);
  }
});

// 上拉視窗的新聞列表：沒有 tab 是「重點」，其他分頁見 news.js 的 TABS；fresh 是按了「刷新」
app.get('/news', async (req, res) => {
  try {
    const { tab, fresh } = req.query;
    const list = await (tab !== undefined ? getNewsTab(tab, Boolean(fresh)) : fresh ? getFreshNews() : getNewsList());
    if (list) res.json(list);
    else res.sendStatus(404);
  } catch (err) {
    console.error('新聞列表失敗：', err.message);
    res.status(503).type('text').send('🚧 目前無法取得新聞，請稍後再試一次。');
  }
});

const articleUrl = (path) => `https://www.cna.com.tw/news/${path}.aspx`;

// 上拉視窗的新聞：標題、開頭那一段和 AI 整理的內容；wait 是等 AI 整理好
app.get('/article', async (req, res) => {
  const article = await getArticle(articleUrl(req.query.path), Boolean(req.query.wait));
  if (article) res.json(article);
  else res.sendStatus(404);
});

// 列表上的新聞一次拿好，paths 用逗號分開
app.get('/articles', (req, res) => {
  const paths = String(req.query.paths ?? '').split(',').slice(0, 20);
  const found = getArticles(paths.map(articleUrl));
  res.json(Object.fromEntries(paths.filter((path) => found[articleUrl(path)]).map((path) => [path, found[articleUrl(path)]])));
});

// 上拉視窗的電影排行：Netflix 台灣排行和電影院票房
app.get('/movies', async (req, res) => res.json(await getMovies()));

// 上拉視窗的車次：q 是「台鐵 臺北到花蓮 12/30 08:00」這種文字，從那個時間到當天最後一班都列出來
app.get('/trains', async (req, res) => {
  try {
    const trip = hasRailKey() ? await searchTrains(String(req.query.q ?? '').slice(0, 50), Infinity) : null;
    if (trip) res.json(trip);
    else res.sendStatus(404);
  } catch (err) {
    console.error('查詢車次失敗：', err.message);
    res.status(503).type('text').send(RAIL_ERROR);
  }
});

// 分享給朋友，有兩種大小：full 完整分享、mini 精簡分享，各有卡片和文字版；查不到時回傳 null
// q 是「台鐵 臺北到臺中 12/31 10:44」或「新北市三重區 2026-12-31」；車次最後加上「精簡」，兩種卡片都用每班一行的版型
async function loadShare(type, q) {
  await loadBasicId(); // 「傳到聊天室」按鈕要用；拿到一次後就不用再等
  if (type === 'tools') return { full: { message: toolsMessage({ isShared: true, basicId }), text: toolsText() } }; // 只有一種大小
  if (type === 'weather') {
    const [city, date] = q.split(' ');
    if (!isPlace(city)) return null;
    const [week, hourly] = await Promise.all([getWeekForecast(city), getHourly(city).catch(() => null)]);
    const make = (isMini) => ({ message: weatherMessage(week, hourly, date, { isShared: true, isMini, basicId }), text: weatherText(week, date, isMini) });
    return { full: make(false), mini: make(true) };
  }
  const trip = hasRailKey() ? await searchTrains(q) : null;
  if (!trip?.results.some(({ trains }) => trains.length)) return null;
  const make = (isMini) => ({ message: railMessage(trip, { isShared: true, isCompact: q.endsWith('精簡'), isMini, basicId }), text: railText(trip, isMini) });
  return { full: make(false), mini: make(true) };
}

const SHARE_MS = 60 * 1000;
const shares = new Map(); // 一分鐘內同一張卡片不用重新準備；正在準備的也共用

function getShare(type, q) {
  const key = `${type} ${String(q ?? '').slice(0, 50)}`;
  const now = Date.now();
  for (const [old, { time }] of shares) if (now - time > SHARE_MS) shares.delete(old);
  if (!shares.has(key)) {
    const data = loadShare(type, key.slice(`${type} `.length));
    shares.set(key, { data, time: now });
    data.catch(() => shares.delete(key)); // 失敗的不要留著
  }
  return shares.get(key).data;
}

app.get('/share', async (req, res) => {
  try {
    const share = await getShare(req.query.type, req.query.q);
    if (share) res.json(share);
    else res.sendStatus(404);
  } catch (err) {
    console.error('分享失敗：', err.message);
    res.status(503).type('text').send(req.query.type === 'weather' ? '目前無法取得天氣，請稍後再試一次。' : RAIL_ERROR);
  }
});

// middleware 會驗證請求真的來自 LINE，前面不可以再加 express.json()
app.post('/webhook', middleware({ channelSecret: LINE_CHANNEL_SECRET }), (req, res) => {
  res.sendStatus(200); // 先回應 LINE，再慢慢處理，避免逾時
  for (const event of req.body.events) {
    handleEvent(event).catch((err) => console.error('回覆失敗：', err.message, err.body ?? ''));
  }
});

async function handleEvent(event) {
  if (!event.replyToken) return;
  if (event.source.type === 'user' && event.message?.type === 'text') {
    // 顯示「輸入中」動畫，收到回覆時會自動消失；失敗也不影響回覆
    client.showLoadingAnimation({ chatId: event.source.userId, loadingSeconds: 50 }).catch(() => {});
  }
  const message = await createReply(event);
  if (message) await client.replyMessage({ replyToken: event.replyToken, messages: [message].flat() });
}

app.use((err, req, res, next) => {
  if (err instanceof SignatureValidationFailed) return res.status(401).send('簽章驗證失敗');
  if (err instanceof JSONParseError) return res.status(400).send('內容格式錯誤');
  next(err);
});

app.listen(PORT, (err) => {
  if (err) {
    console.error('伺服器啟動失敗：', err.message);
    process.exit(1);
  }
  loadBasicId(); // 先準備好，第一個人打開上拉視窗時就不用等
  keepNetflixFresh();
  keepStockFresh();
  if (process.env.GEMINI_API_KEY) keepNewsFresh();
  keepReady();
  if (hasRailKey()) keepRailReady();
  getQuotes(); // 先載入個股資料，第一個人查的時候就不用等
  console.log(`伺服器已啟動：http://localhost:${PORT}（Webhook 路徑：/webhook）`);
});
