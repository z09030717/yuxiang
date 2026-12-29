// 執行方式：npm test（使用假資料，不需要金鑰）
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { findCity, isWeatherQuestion } from './weather.js';
import { commentType, videoMessage, weatherIcon } from './messages.js';
import { createReply } from './bot.js';
import { toPlainText } from './ai.js';
import { AI, setMode } from './mode.js';
import { AI_BUSY, AI_HELP, CARE, CHATS, WEATHER_ONLY } from './texts.js';

const element = (elementName, ...values) => ({
  elementName,
  time: values.map((parameterName, i) => ({
    startTime: `2026-12-2${8 + i} 18:00:00`,
    endTime: `2026-12-2${9 + i} 06:00:00`,
    parameter: { parameterName },
  })),
});
const fakeData = (locationName) => ({
  records: {
    location: [{
      locationName,
      weatherElement: [
        element('Wx', '多雲短暫雨', '晴時多雲'),
        element('PoP', '70', '10'),
        element('MinT', '15', '16'),
        element('CI', '稍有寒意', '舒適'),
        element('MaxT', '19', '24'),
      ],
    }],
  },
});
const say = (text, type = 'user') => ({
  type: 'message', message: { type: 'text', text }, source: { type },
});

beforeEach(() => {
  mock.restoreAll();
  mock.method(console, 'error', () => {});
  delete process.env.GEMINI_API_KEY;
  delete process.env.TAVILY_API_KEY;
});

test('辨識縣市名稱', () => {
  assert.equal(findCity('台中天氣'), '臺中市');
  assert.equal(findCity('新竹縣'), '新竹縣');
  assert.equal(findCity('嘉義'), '嘉義市');
  assert.equal(findCity('馬祖'), '連江縣');
  assert.equal(findCity('你好'), null);
});

test('有縣市但不是問天氣時，不回天氣卡片', () => {
  const ask = (text) => isWeatherQuestion(text, findCity(text));
  for (const text of ['台中', '臺北市天氣', '台中明天', '高雄怎麼樣？', '新竹縣', '台北會下雨嗎', '馬祖', '花蓮冷不冷']) {
    assert.equal(ask(text), true, text);
  }
  for (const text of ['台北平均薪資', '台中熱門景點', '高雄市長是誰', '花蓮地震', '台南美食', '台北冷氣維修']) {
    assert.equal(ask(text), false, text);
  }
});

test('天氣圖示', () => {
  assert.equal(weatherIcon('晴天'), '☀️');
  assert.equal(weatherIcon('晴時多雲'), '⛅');
  assert.equal(weatherIcon('多雲短暫陣雨或雷雨'), '⛈️');
});

test('查詢縣市會回覆預報卡片，且第二次使用快取', async () => {
  const fetchMock = mock.method(globalThis, 'fetch', async () => Response.json(fakeData('臺中市')));
  const reply = await createReply(say('台中'));
  await createReply(say('台中'));
  assert.equal(fetchMock.mock.callCount(), 1);
  assert.equal(reply.type, 'flex');
  assert.equal(reply.altText, '臺中市：多雲短暫雨，15～19°C，降雨機率 70%');
  assert.equal(reply.contents.contents.length, 2);
  assert.match(JSON.stringify(reply.contents.contents[0]), /記得帶傘/);
  assert.doesNotMatch(JSON.stringify(reply.contents.contents[1]), /記得帶傘/);
});

test('API 失敗時回覆道歉訊息', async () => {
  mock.method(globalThis, 'fetch', async () => new Response('', { status: 500 }));
  assert.match((await createReply(say('高雄'))).text, /無法取得/);
});

test('卡片台詞依天氣決定', () => {
  const type = (weather, rain, min, max) => commentType({ weather, rain, min, max });
  assert.equal(type('多雲短暫陣雨或雷雨', '60', '25', '34'), 'thunder');
  assert.equal(type('陰短暫雨', '30', '12', '16'), 'maybeRain');
  assert.equal(type('晴天', '0', '27', '35'), 'hot');
  assert.equal(type('晴天', '0', '10', '20'), 'cold');
  assert.equal(type('晴時多雲', '10', '20', '26'), 'nice');
  assert.equal(type('多雲', '10', '20', '26'), 'normal');
});

test('聊天關鍵字會回覆對應台詞', async () => {
  const thanks = CHATS.find((chat) => chat.keywords.includes('謝謝'));
  assert.ok(thanks.replies.includes((await createReply(say('謝謝你'))).text));
});

test('影片與封面圖都存在時才產生影片訊息', () => {
  const folder = mkdtempSync(join(tmpdir(), 'bot-'));
  process.env.RENDER_EXTERNAL_URL = 'https://example.com';
  try {
    writeFileSync(join(folder, 'a.mp4'), '');
    assert.equal(videoMessage('a', folder), null);
    writeFileSync(join(folder, 'a.jpg'), '');
    assert.equal(videoMessage('a', folder).originalContentUrl, 'https://example.com/a.mp4');
  } finally {
    delete process.env.RENDER_EXTERNAL_URL;
    rmSync(folder, { recursive: true });
  }
});

const sayAs = (userId, text) => ({ ...say(text), source: { type: 'user', userId } });
const aiReply = (text) => Response.json({ candidates: [{ content: { parts: [{ text }] } }] });

test('不認識的文字交給 AI，並記得前面的對話', async () => {
  process.env.GEMINI_API_KEY = 'test';
  const bodies = [];
  mock.method(globalThis, 'fetch', async (url, options) => {
    bodies.push(JSON.parse(options.body));
    return aiReply('姨在');
  });
  await Promise.all([setMode('A', AI), setMode('B', AI)]);
  assert.equal((await createReply(sayAs('A', '今天好累'))).text, '姨在');
  await createReply(sayAs('A', '然後呢'));
  await createReply(sayAs('B', '在嗎'));
  assert.deepEqual(bodies.map((body) => body.contents.length), [1, 3, 1]);
  assert.equal((await createReply(sayAs('A', '說明'))).text, AI_HELP);
  assert.equal(bodies.length, 3);
});

test('需要最新資料時會上網搜尋並附上來源，閒聊不搜尋', async () => {
  process.env.GEMINI_API_KEY = 'test';
  process.env.TAVILY_API_KEY = 'test';
  const calls = [];
  mock.method(globalThis, 'fetch', async (url, options) => {
    const body = JSON.parse(options.body);
    calls.push(url.includes('tavily') ? 'search' : body.tools ? 'decide' : 'answer');
    if (url.includes('tavily')) {
      return Response.json({ results: [{ title: '薪資網', url: 'https://example.com/a', content: '4 萬' }] });
    }
    if (!body.tools) return aiReply('約 4 萬');
    if (!body.contents.at(-1).parts[0].text.includes('薪水')) return aiReply('乖');
    return Response.json({
      candidates: [{ content: { parts: [{ functionCall: { name: 'web_search', args: { query: '薪水' } } }] } }],
    });
  });
  await Promise.all([setMode('E', AI), setMode('F', AI)]);
  const { text } = await createReply(sayAs('E', '前端薪水多少')); // 有「薪水」就直接搜尋
  assert.match(text, /約 4 萬[\s\S]*參考資料[\s\S]*https:\/\/example\.com\/a/);
  assert.equal((await createReply(sayAs('E', '好累'))).text, '乖');
  await createReply(sayAs('F', '前端薪水多少')); // 同樣的搜尋使用快取
  await createReply(sayAs('E', '那後端的薪水呢')); // 接續前面的問題，由 AI 決定搜尋什麼
  assert.deepEqual(calls, ['search', 'answer', 'decide', 'answer', 'decide', 'search', 'answer']);
});

test('查天氣與 AI 問答互不相通', async () => {
  process.env.GEMINI_API_KEY = 'test';
  const asked = [];
  mock.method(globalThis, 'fetch', async (url, options) => {
    if (String(url).includes('cwa.gov.tw')) return Response.json(fakeData('屏東縣'));
    asked.push(JSON.parse(options.body).contents);
    return aiReply('回答');
  });
  // 預設是查天氣，不會用到 AI
  assert.equal((await createReply(sayAs('H', '台北平均薪資'))).text, WEATHER_ONLY);
  assert.equal((await createReply(sayAs('H', '屏東'))).type, 'flex');
  assert.equal(asked.length, 0);
  // AI 問答：縣市和台詞關鍵字都交給 AI，也看不到剛才查的天氣
  assert.equal((await createReply(sayAs('H', 'AI 問答'))).text, AI_HELP);
  assert.equal((await createReply(sayAs('H', '屏東'))).text, '回答');
  assert.equal((await createReply(sayAs('H', '偷人'))).text, '回答');
  assert.deepEqual(asked.map((contents) => contents.length), [1, 3]);
  await createReply(sayAs('H', '清除記憶'));
  await createReply(sayAs('H', '你好'));
  assert.equal(asked.at(-1).length, 1);
  // 切回查天氣；不影響其他人
  await createReply(sayAs('H', '查天氣'));
  assert.equal((await createReply(sayAs('H', '屏東'))).type, 'flex');
  assert.equal((await createReply(sayAs('J', '台北平均薪資'))).text, WEATHER_ONLY);
});

test('搜尋失敗時改用一般回答', async () => {
  process.env.GEMINI_API_KEY = 'test';
  process.env.TAVILY_API_KEY = 'test';
  mock.method(globalThis, 'fetch', async (url, options) => {
    if (url.includes('tavily')) return new Response('', { status: 432 });
    if (!JSON.parse(options.body).tools) return aiReply('憑記憶回答');
    return Response.json({
      candidates: [{ content: { parts: [{ functionCall: { name: 'web_search', args: { query: '股價' } } }] } }],
    });
  });
  await setMode('G', AI);
  assert.match((await createReply(sayAs('G', '股價'))).text, /沒有查到最新資料[\s\S]*憑記憶回答/);
});

test('第一個模型太慢時改用先回答的備用模型', async () => {
  process.env.GEMINI_API_KEY = 'test';
  const models = [];
  mock.method(globalThis, 'fetch', (url) => {
    models.push(url);
    return models.length === 1 ? new Promise((resolve) => setTimeout(resolve, 4000, aiReply('慢'))) : Promise.resolve(aiReply('快'));
  });
  await setMode('K', AI);
  assert.equal((await createReply(sayAs('K', '在嗎'))).text, '快');
  assert.equal(models.length, 2);
  assert.notEqual(models[0], models[1]);
});

test('AI 回覆的 Markdown 會轉成 LINE 看得懂的純文字', () => {
  assert.equal(toPlainText('## **症狀**\n* **刺痛**：像有沙\n- 流淚'), '【症狀】\n・刺痛：像有沙\n・流淚');
});

test('AI 失敗或超過每日次數時回覆忙線', async () => {
  process.env.GEMINI_API_KEY = 'test';
  const fail = mock.method(globalThis, 'fetch', async () => new Response('', { status: 429 }));
  await Promise.all([setMode('C', AI), setMode('D', AI)]);
  assert.ok(AI_BUSY.includes((await createReply(sayAs('C', '在嗎'))).text));
  assert.equal(fail.mock.callCount(), 3);
  assert.equal((await createReply(sayAs('C', '我不想活了'))).text, CARE);
  mock.restoreAll();
  const ok = mock.method(globalThis, 'fetch', async () => aiReply('好'));
  for (let i = 0; i < 101; i += 1) await createReply(sayAs('D', '在嗎'));
  assert.equal(ok.mock.callCount(), 100);
});

test('不認識的文字：一對一顯示說明，群組不回覆', async () => {
  assert.equal((await createReply(say('阿巴阿巴'))).text, WEATHER_ONLY);
  assert.match((await createReply(say('說明'))).text, /新竹縣/);
  assert.equal((await createReply(say('我不想活了'))).text, CARE);
  assert.equal(await createReply(say('AI問答', 'group')), null);
  assert.equal(await createReply(say('你好', 'group')), null);
});
