// 執行方式：npm test（使用假資料，不需要金鑰）
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { findCity } from './weather.js';
import { commentType, videoMessage, weatherIcon } from './messages.js';
import { createReply } from './bot.js';
import { CHATS } from './texts.js';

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
});

test('辨識縣市名稱', () => {
  assert.equal(findCity('台中天氣'), '臺中市');
  assert.equal(findCity('新竹縣'), '新竹縣');
  assert.equal(findCity('嘉義'), '嘉義市');
  assert.equal(findCity('馬祖'), '連江縣');
  assert.equal(findCity('你好'), null);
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

test('不認識的文字：一對一顯示說明，群組不回覆', async () => {
  assert.match((await createReply(say('阿巴阿巴'))).text, /新竹縣/);
  assert.equal(await createReply(say('你好', 'group')), null);
});
