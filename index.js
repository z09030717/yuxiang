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
import { hasRailKey, searchTrains, STATIONS } from './rail.js';
import { getStock, keepStockFresh } from './stock.js';
import { BOOKING } from './messages.js';
import { getArticle, getDetail } from './news.js';
import { LIFF_ID, RAIL_ERROR } from './texts.js';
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
let basicId; // 官方帳號的 ID（@ 開頭），用來回到聊天室

async function loadBasicId() {
  try {
    basicId ??= (await client.getBotInfo()).basicId;
  } catch (err) {
    console.error('取得官方帳號 ID 失敗：', err.message);
  }
}

app.get('/rail.html', async (req, res) => {
  const [html] = await Promise.all([readFile(PAGE, 'utf8'), loadBasicId()]);
  const options = { liffId: LIFF_ID, basicId, cities: CITIES, towns: TOWNS, booking: BOOKING, stations: hasRailKey() ? STATIONS : null };
  const json = JSON.stringify(options).replaceAll('<', '\\u003c');
  res.set('Cache-Control', 'no-cache').type('html').send(html.replace('/*OPTIONS*/ null', () => json));
});

// public 資料夾裡的檔案（影片、圖片）任何人都能用網址打開
app.use(express.static(join(import.meta.dirname, 'public'), {
  setHeaders(res, path) {
    // 背景照片先用手機裡存的，超過一小時會在背後換成新的
    if (/bg-[^/\\]+$/.test(path)) res.set('Cache-Control', 'public, max-age=3600, stale-while-revalidate=604800');
  },
}));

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
  if (quotes.length === 0) return res.status(503).type('text').send('🚧 目前無法取得個股資料，請稍後再試一次。');
  res.json(searchQuotes(quotes, String(req.query.q ?? '').slice(0, 25)));
});

// 自選股：codes 是「2330,0050」，依照順序回傳，最多 10 檔
app.get('/watch', async (req, res) => {
  const codes = String(req.query.codes ?? '').split(',').slice(0, 10);
  const [quotes, stock] = await Promise.all([getQuotes(), getStock().catch(() => null)]);
  const today = stock?.days[0].date ?? ''; // 最近一個交易日
  const found = codes.map((code) => quotes.find((item) => item.code === code)).filter(Boolean);
  // 已經是最新的收盤就直接用，比較舊的才去 FinMind 查，節省次數
  const latest = await Promise.all(found.map((quote) => (quote.date < today ? refreshQuote(quote) : quote)));
  res.json(latest.map(({ code, name, date, price, change, percent }) => ({ code, name, date, price, change, percent })));
});

// 曲線圖：最近一年每天的收盤；latest 是有更新的收盤時，換上新價格的個股資料
app.get('/history/:code', async (req, res) => {
  const { code } = req.params;
  const quote = (await getQuotes()).find((item) => item.code === code);
  if (code !== MARKET && !quote) return res.sendStatus(404);
  try {
    const days = await getHistory(code);
    const latest = quote && withLatest(quote, days);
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

// 上拉視窗的新聞：標題和開頭那一段
app.get('/article', async (req, res) => {
  const article = await getArticle(`https://www.cna.com.tw/news/${req.query.path}.aspx`);
  if (article) res.json(article);
  else res.sendStatus(404);
});

// 新聞的詳細內容，要等 AI 整理，所以和開頭分開載入
app.get('/article/detail', async (req, res) => {
  try {
    const detail = await getDetail(`https://www.cna.com.tw/news/${req.query.path}.aspx`);
    if (detail) res.json(detail);
    else res.sendStatus(404);
  } catch (err) {
    console.error('整理新聞失敗：', err.message);
    res.sendStatus(503);
  }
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
  getIntraday().catch((err) => console.error('大盤盤中資料失敗：', err.message));
  getQuotes(); // 先載入個股資料，第一個人查的時候就不用等
  console.log(`伺服器已啟動：http://localhost:${PORT}（Webhook 路徑：/webhook）`);
});
