// 程式進入點：啟動伺服器並接收 LINE 的 Webhook
import { join } from 'node:path';
import express from 'express';
import { LineBotClient, middleware, SignatureValidationFailed, JSONParseError } from '@line/bot-sdk';
import { createReply } from './bot.js';
import { chartPng } from './chart.js';
import { hasRailKey, listStations } from './rail.js';
import { LIFF_ID, RAIL_ERROR, RAIL_NOT_READY } from './texts.js';
import { CITIES, getHourly } from './weather.js';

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

// public 資料夾裡的檔案（影片、圖片）任何人都能用網址打開
app.use(express.static(join(import.meta.dirname, 'public')));

app.get('/', (req, res) => res.send('LINE 天氣機器人運作中'));

// 天氣卡片裡的曲線圖，例如 /chart/臺中市.png
app.get('/chart/:file', async (req, res) => {
  const city = CITIES.find((name) => req.params.file === `${name}.png`);
  if (!city) return res.sendStatus(404);
  try {
    const png = chartPng(await getHourly(city));
    res.set('Cache-Control', 'public, max-age=600').type('png').send(png);
  } catch (err) {
    console.error('曲線圖失敗：', err.message);
    res.sendStatus(503);
  }
});

// 選站網頁 public/rail.html 需要的資料
let basicId; // 官方帳號的 ID（@ 開頭），用來回到聊天室
app.get('/rail/options', async (req, res) => {
  if (!hasRailKey()) return res.status(503).type('text').send(RAIL_NOT_READY);
  try {
    const [tra, thsr] = await Promise.all([
      listStations('tra'),
      listStations('thsr'),
      (async () => (basicId ??= (await client.getBotInfo()).basicId))(),
    ]);
    res.json({ liffId: LIFF_ID, basicId, stations: { tra, thsr } });
  } catch (err) {
    console.error('車站清單失敗：', err.message);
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
  console.log(`伺服器已啟動：http://localhost:${PORT}（Webhook 路徑：/webhook）`);
});
