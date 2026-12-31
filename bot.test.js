// 執行方式：npm test（使用假資料，不需要金鑰）
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { findCity, findDate, findPlace, hoursOfDay, isWeatherQuestion, next24Hours, parseHourly, parseWeek } from './weather.js';
import { newsMessage, toolsMessage, commentType, quoteMessage, railMessage, railText, videoMessage, weatherIcon, weatherMessage, weatherText } from './messages.js';
import { chartSvg, toPng, weekSvg } from './chart.js';
import { createReply } from './bot.js';
import { checkNumber, claimable, parseInvoice } from './invoice.js';
import { Readable } from 'node:stream';
import { findFares, packFares, readFares, unpackFares } from './fares.js';
import { downloadStations, parseStations, parseWhen, searchTrains } from './rail.js';
import { netflixIsOld, parseCinema, parseNetflix } from './movies.js';
import { digestNow, parseArticle } from './digest.js';
import { getArticle, getArticles, getNewsTab, parseFeed } from './news.js';
import { parseHistory, parseIntraday, refreshQuote, withLatest } from './history.js';
import { matchQuote, parseQuotes, searchQuotes, unpackQuotes } from './quotes.js';
import { parseClose, parseStock } from './stock.js';
import { addDetails } from './tmdb.js';
import { toPlainText } from './ai.js';
import { AI, INVOICE, menuAlias, RAIL, setMode, WEATHER } from './mode.js';
import { AI_BUSY, AI_HELP, CARE, CHATS, INVOICE_HELP, NEWS_DONE, RAIL_HELP, RAIL_NOT_READY, TOOLS_TITLE, WEATHER_ONLY } from './texts.js';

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

const weekElement = (ElementName, key, values) => ({
  ElementName,
  Time: values.map((value, i) => ({
    StartTime: ['2026-12-29T18:00:00+08:00', '2026-12-30T06:00:00+08:00', '2026-12-30T18:00:00+08:00', '2027-01-02T06:00:00+08:00'][i],
    ElementValue: [{ [key]: value }],
  })),
});
const fakeWeek = {
  records: { Locations: [{ Location: [{
    LocationName: '臺南市',
    WeatherElement: [
      weekElement('天氣現象', 'Weather', ['多雲', '晴時多雲', '短暫雨', '晴天']),
      weekElement('12小時降雨機率', 'ProbabilityOfPrecipitation', ['10', '0', '60', '-']),
      weekElement('最低溫度', 'MinTemperature', ['15', '16', '9', '12']),
      weekElement('最高溫度', 'MaxTemperature', ['18', '24', '20', '22']),
    ],
  }] }] },
};

const hour = 3_600_000;
const iso = (time) => new Date(time).toISOString();
const fakeHourly = () => {
  const begin = Math.floor(Date.now() / hour) * hour - 2 * hour;
  return { records: { Locations: [{ Location: [{ WeatherElement: [
    { ElementName: '溫度', Time: Array.from({ length: 40 }, (_, i) => ({
      DataTime: iso(begin + i * hour), ElementValue: [{ Temperature: String(15 + (i % 10)) }],
    })) },
    { ElementName: '風速', Time: [{ DataTime: iso(begin), ElementValue: [{ BeaufortScale: '<= 1' }] }] },
    { ElementName: '相對濕度', Time: [0, 1, 2, 3].map((i) => ({ DataTime: iso(begin + i * hour), ElementValue: [{ RelativeHumidity: String(80 + i) }] })) },
    { ElementName: '天氣現象', Time: [{ StartTime: iso(begin), ElementValue: [{ Weather: '短暫雨' }] }] },
    { ElementName: '3小時降雨機率', Time: Array.from({ length: 13 }, (_, i) => ({
      StartTime: iso(begin + i * 3 * hour), EndTime: iso(begin + (i + 1) * 3 * hour),
      ElementValue: [{ ProbabilityOfPrecipitation: i === 12 ? '-' : '30' }],
    })) },
  ] }] }] } };
};

test('逐時預報只取未來 24 小時，並畫成 PNG', () => {
  const hourly = next24Hours(parseHourly(fakeHourly()));
  assert.equal(hourly.temps.length, 25);
  assert.ok(hourly.temps[0].time <= Date.now());
  assert.deepEqual(hourly.now, { temp: 17, rain: 30, weather: '短暫雨', humidity: '82', wind: '1' });
  assert.doesNotMatch(chartSvg(hourly), /NaN|undefined/);
  assert.equal(toPng(chartSvg(hourly)).subarray(1, 4).toString(), 'PNG');
  assert.throws(() => next24Hours({ temps: [], rains: [] }), /不足/);

  // 指定日期：要有 0 點到 24 點的資料才畫，不夠時改畫一週最高、最低溫
  const begin = Date.parse('2026-12-30T00:00:00+08:00');
  const temps = Array.from({ length: 30 }, (_, i) => ({ time: begin + i * hour, value: 20 }));
  assert.equal(hoursOfDay({ temps, rains: [] }, '2026-12-30').temps.length, 25);
  assert.equal(hoursOfDay({ temps, rains: [] }, '2026-12-31'), null);
  assert.equal(hoursOfDay(undefined, '2026-12-30'), null);
  const svg = weekSvg(parseWeek(fakeWeek).days, '2026-12-30');
  assert.match(svg, />24°<.*>16°<.*>12\/30</s);
  assert.doesNotMatch(svg, /NaN|undefined/);
});

test('天氣卡片：只傳一張，沒指定日期就是今天', async () => {
  process.env.RENDER_EXTERNAL_URL = 'https://example.com';
  mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-29T20:30:00+08:00') });
  try {
    let hourlyOk = true;
    const fetchMock = mock.method(globalThis, 'fetch', async (url) => {
      if (url.includes('F-D0047-091')) return Response.json(fakeWeek);
      return hourlyOk ? Response.json(fakeHourly()) : new Response('', { status: 500 });
    });
    const reply = await createReply(say('花蓮'));
    await createReply(say('花蓮', 'group'));
    assert.equal(fetchMock.mock.callCount(), 2); // 第二次使用快取
    const card = reply.contents;
    assert.equal(card.type, 'bubble');
    assert.match(card.hero.url, /^https:\/\/example\.com\/chart\/%E8%87%BA%E5%8D%97.*\.png\?v=\d+$/); // fakeWeek 是臺南市
    assert.match(JSON.stringify(card), /17°.*降雨機率 30%.*濕度 82%.*風力 1 級/);
    // 點卡片是打開互動版，不會送出文字
    assert.doesNotMatch(JSON.stringify(reply.contents), /"type":"message"/);
    assert.match(card.action.uri, /^https:\/\/liff\.line\.me\/.*\?type=weather&city=%E8.*&day=2026-12-29$/);

    // 指定日期：只傳那一天；超出範圍就傳今天
    const day = await createReply(say('花蓮 12/30 天氣'));
    assert.match(day.contents.hero.url, /\?day=2026-12-30&v=/);
    assert.match(JSON.stringify(day.contents), /24°.*降雨機率 60%.*12\/30 週三.*晴時多雲，晚雨/);
    assert.match(day.altText, /12\/30：晴時多雲，晚雨，16～24°C/);
    assert.match((await createReply(say('花蓮 1/20'))).altText, /12\/29：/);

    // 逐時資料失敗時，仍然顯示一週預報
    hourlyOk = false;
    assert.match(JSON.stringify((await createReply(say('宜蘭'))).contents), /12\/29 週二/);
  } finally {
    mock.timers.reset();
    delete process.env.RENDER_EXTERNAL_URL;
  }
});

test('找出鄉鎮市區，並用該縣市的資料查詢', async () => {
  const cases = {
    新北市三重區: '新北市三重區', 新北三重: '新北市三重區', 三重區: '新北市三重區', 三重天氣: '新北市三重區', 三重明天天氣: '新北市三重區',
    台北中山區: '臺北市中山區', 基隆市中山區: '基隆市中山區', 中山區: '臺北市中山區', 台中北區: '臺中市北區', 台中市中區: '臺中市中區',
    桃園: '桃園市', 桃園市桃園區: '桃園市桃園區', 台東縣台東市: '臺東縣臺東市', 新竹竹北: '新竹縣竹北市', 新竹東區: '新竹市東區', 嘉義太保: '嘉義縣太保市',
    台中: '臺中市', 高雄天氣: '高雄市', 台北平均薪資: '臺北市', 三重: null, 成功: null, 你好: null,
  };
  for (const [text, place] of Object.entries(cases)) assert.equal(findPlace(text), place, text);
  assert.equal(isWeatherQuestion('新北市三重區', '新北市三重區'), true);
  assert.equal(isWeatherQuestion('台中市中區', '臺中市中區'), true);
  assert.equal(isWeatherQuestion('三重區房價', '新北市三重區'), false);

  const urls = [];
  mock.method(globalThis, 'fetch', async (url) => {
    urls.push(decodeURIComponent(url));
    return Response.json(url.includes('F-D0047-071') ? fakeWeek : fakeHourly());
  });
  const reply = await createReply(say('新北三重'));
  assert.match(reply.altText, /^新北市三重區/);
  assert.ok(urls.some((url) => /F-D0047-071.*三重區/.test(url)) && urls.some((url) => /F-D0047-069.*三重區/.test(url)));
});

test('半夜查詢：今天的高低溫仍然用白天的預報', () => {
  const starts = ['00', '06', '18'].map((time) => `2026-12-31T${time}:00:00+08:00`);
  const element = (ElementName, key, values) => ({ ElementName, Time: values.map((value, i) => ({ StartTime: starts[i], ElementValue: [{ [key]: value }] })) });
  const [day] = parseWeek({ records: { Locations: [{ Location: [{ LocationName: '泰山區', WeatherElement: [
    element('天氣現象', 'Weather', ['陰天', '多雲', '短暫雨']), element('最低溫度', 'MinTemperature', ['15', '17', '14']), element('最高溫度', 'MaxTemperature', ['16', '22', '17']),
  ] }] }] } }).days;
  assert.deepEqual([day.weather, day.min, day.max, day.nightOnly], ['多雲，晚雨', 17, 22, false]);
});

test('一週預報整理成一天一筆', () => {
  const days = parseWeek(fakeWeek).days;
  assert.deepEqual(days.map(({ uv, feels, humidity, ...day }) => day), [
    { date: '2026-12-29', nightOnly: true, weather: '多雲', rain: 10, min: 15, max: 18 },
    { date: '2026-12-30', nightOnly: false, weather: '晴時多雲，晚雨', rain: 60, min: 16, max: 24 },
    { date: '2027-01-02', nightOnly: false, weather: '晴天', rain: null, min: 12, max: 22 },
  ]);
});

test('看懂一週和指定日期的問法', () => {
  for (const text of ['台南一週', '台南這週天氣', '台南週末', '台南星期六會下雨嗎', '台南未來七天', '台南後天', '台南下週呢', '台南 12/30']) {
    assert.equal(isWeatherQuestion(text, '臺南市'), true, text);
  }
  for (const text of ['台南週末美食', '台南一週行程']) assert.equal(isWeatherQuestion(text, '臺南市'), false, text);
  const now = Date.parse('2026-12-29T10:00:00+08:00');
  assert.equal(findDate('台南明天', now), '2026-12-30');
  assert.equal(findDate('臺南市 1/2 天氣', now), '2027-01-02');
  assert.equal(findDate('台南 12/29', now), null);
  assert.equal(findDate('台南', now), null);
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

test('聊天關鍵字會回覆對應台詞，台詞空白時用基本回覆', async () => {
  const chat = { keywords: ['測試台詞'], replies: ['收到'] };
  CHATS.unshift(chat);
  try {
    assert.equal((await createReply(say('測試台詞'))).text, '收到');
    chat.replies = [];
    assert.equal((await createReply(say('測試台詞'))).text, WEATHER_ONLY);
  } finally {
    CHATS.shift();
  }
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

test('大盤盤中：整理成每分鐘和每小時，還沒收盤不顯示', () => {
  const row = (time, TAIEX) => ({ date: `2026-12-28 ${time}`, TAIEX });
  const data = [row('09:00:00', 100), row('09:00:05', 101), row('09:00:55', 102), row('09:01:00', 103), row('10:00:00', 104), row('10:00:05', 105), row('13:30:00', 106)];
  const { before, minutes, hours } = parseIntraday({ data });
  assert.equal(before, 100);
  assert.deepEqual(minutes, [['2026-12-28 09:00', 102], ['2026-12-28 09:01', 103], ['2026-12-28 10:00', 105], ['2026-12-28 13:30', 106]]);
  assert.deepEqual([hours[0], hours[1], hours.at(-1)], [['2026-12-28 10:00', 104], ['2026-12-28 11:00', 105], ['2026-12-28 13:30', 106]]);
  assert.equal(parseIntraday({ data: data.slice(0, -1) }), null);
  assert.equal(parseIntraday({ data: [] }), null);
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
    if (String(url).includes('cwa.gov.tw')) return Response.json(fakeWeek);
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
  assert.equal((await createReply(sayAs('H', '看熊熊'))).text, '回答');
  assert.deepEqual(asked.map((contents) => contents.length), [1, 3]);
  await createReply(sayAs('H', '清除記憶'));
  await createReply(sayAs('H', '你好'));
  assert.equal(asked.at(-1).length, 1);
  // 切回查天氣；不影響其他人
  await createReply(sayAs('H', '查天氣'));
  assert.equal((await createReply(sayAs('H', '屏東'))).type, 'flex');
  assert.equal((await createReply(sayAs('J', '台北平均薪資'))).text, WEATHER_ONLY);
});

test('點分頁會切換功能，但不回覆訊息', async () => {
  const tap = (mode, status = 'SUCCESS') => createReply({
    type: 'postback', source: { type: 'user', userId: 'T' },
    postback: { data: mode, params: status === 'SUCCESS' ? { newRichMenuAliasId: menuAlias(mode), status } : { status } },
  });
  assert.equal(await tap(INVOICE), null);
  assert.equal((await createReply(sayAs('T', '你好'))).text, INVOICE_HELP);
  assert.equal(await tap(AI), null);
  assert.equal((await createReply(sayAs('T', '說明'))).text, AI_HELP);
  assert.equal(await tap(RAIL), null);
  assert.equal((await createReply(sayAs('T', '說明'))).text, RAIL_HELP);
  assert.equal(await tap(INVOICE, 'FAILED'), null); // LINE 沒切換成功，功能也不切換
  assert.equal((await createReply(sayAs('T', '說明'))).text, RAIL_HELP);
  // 點 AI 分頁的「輸入問題」只會打開鍵盤，不回覆也不換功能
  assert.equal(await createReply({ type: 'postback', source: { type: 'user', userId: 'T' }, postback: { data: 'keyboard' } }), null);
  assert.equal((await createReply(sayAs('T', '說明'))).text, RAIL_HELP);
  assert.equal(await tap(WEATHER), null);
  assert.equal((await createReply(sayAs('T', '台北平均薪資'))).text, WEATHER_ONLY);
});

test('電腦版選單：輸入「選單」給按鈕卡片，點了會切換功能', async () => {
  process.env.RENDER_EXTERNAL_URL = 'https://example.com';
  try {
    const card = await createReply(sayAs('P', ' 選單 '));
    const actions = card.contents.body.contents.slice(1).flatMap(({ contents }) => contents).map(({ action }) => action);
    assert.equal(actions.length, 8);
    const tap = (label) => createReply({
      type: 'postback', source: { type: 'user', userId: 'P' }, postback: { data: actions.find((action) => action.label.includes(label)).data },
    });
    // 視窗在手機用 LIFF、在電腦用瀏覽器打開
    const invoice = actions.find(({ label }) => label.includes('發票'));
    assert.match(invoice.uri, /liff\.line\.me.*type=invoice$/);
    assert.equal(invoice.altUri.desktop, 'https://example.com/rail.html?type=invoice');
    assert.match(actions.find(({ label }) => label.includes('高鐵')).altUri.desktop, /type=thsr$/);
    await tap('AI');
    assert.equal((await createReply(sayAs('P', '說明'))).text, AI_HELP);
    assert.match((await tap('天氣')).text, /臺中/);
    assert.equal((await createReply(sayAs('P', '台北平均薪資'))).text, WEATHER_ONLY);
    assert.equal(await createReply(say('選單', 'group')), null); // 群組不回覆
  } finally {
    delete process.env.RENDER_EXTERNAL_URL;
  }
});

test('Netflix 排行：台灣最新一週，再用前幾週補滿，檔案被切成小段也能讀', async () => {
  const row = (iso, week, category, rank, title, season = 'N/A', weeks = 1) => [iso, iso, week, category, rank, title, season, weeks].join('\t');
  const text = [
    'country_name\tcountry_iso2\tweek\tcategory\tweekly_rank\tshow_title\tseason_title\tcumulative_weeks_in_top_10',
    row('JP', '2026-12-20', 'Films', 1, '日本片'),
    row('TW', '2026-12-20', 'Films', 2, 'V', 'N/A', 3), row('TW', '2026-12-20', 'Films', 1, '功夫'),
    row('TW', '2026-12-20', 'TV', 1, 'Our Blues', 'Our Blues: Season 1', 3), row('TW', '2026-12-20', 'TV', 2, 'Gift', 'Gift: Limited Series'),
    row('TW', '2026-12-13', 'Films', 1, 'V', 'N/A', 2), row('TW', '2026-12-13', 'Films', 4, '上週的片'),
    ...Array.from({ length: 60 }, (_, i) => row('TW', '2026-12-06', 'Films', i + 1, `舊片${i + 1}`)), row('US', '2026-12-20', 'Films', 1, '美國片'),
  ].join('\n');
  const bytes = new TextEncoder().encode(text);
  const chunks = Array.from({ length: Math.ceil(bytes.length / 7) }, (_, i) => bytes.slice(i * 7, i * 7 + 7));
  const { week, films, shows } = await parseNetflix(chunks);
  assert.equal(week, '2026-12-20');
  assert.equal(films.length, 50);
  assert.deepEqual(films.slice(0, 4).map(({ rank, title, weeks, week: from, place }) => [rank, title, weeks, from, place]), [
    [1, '功夫', 1, '2026-12-20', 1], [2, 'V', 3, '2026-12-20', 2], [3, '上週的片', 1, '2026-12-13', 4], [4, '舊片1', 1, '2026-12-06', 1],
  ]);
  assert.equal(films.some(({ title }) => title === '美國片'), false);
  assert.deepEqual(shows.map(({ title, season }) => [title, season]), [['Our Blues', '第 1 季'], ['Gift', '']]);
  await assert.rejects(parseNetflix([new TextEncoder().encode('<html>')]));
  assert.equal(netflixIsOld('2026-12-20', Date.parse('2026-12-28T12:00:00Z')), false);
  assert.equal(netflixIsOld('2026-12-20', Date.parse('2026-12-29T12:00:00Z')), true);
});

test('票房排行：只算最近上映的電影，依累計票房排序', () => {
  const film = (Name, date, TotalAmounts) => ({ Name, ReleaseDate: `${date}T00:00:00`, TotalAmounts });
  const { until, films } = parseCinema({ End: '2026-12-27T00:00:00', List: [
    film('小片', '2026-12-20', 100), film('大片', '2026-12-15', 900), film('舊片', '2026-01-01', 9999), film('還沒上映', '2027-01-01', 50),
  ] });
  assert.equal(until, '2026-12-27');
  assert.deepEqual(films.map(({ title }) => title), ['大片', '小片']);
});

test('今日新聞：抓中央社、由 AI 挑選，標題用原文，每次換一批沒看過的', async () => {
  process.env.GEMINI_API_KEY = 'test';
  const item = (title, id, hours = 1) => `<item><title>${title}</title><link>https://www.cna.com.tw/news/${id}.aspx</link><pubDate>${new Date(Date.now() - hours * 36e5).toUTCString()}</pubDate><description><![CDATA[（中央社記者某某新北29日電）內容${id}]]></description></item>`;
  let asked = 0;
  mock.method(globalThis, 'fetch', async (url, options) => {
    if (String(url).includes('rsscna/social')) return new Response(item('潑飲料　A &amp; B', 1) + item('昨天的舊聞', 2, 30) + Array.from({ length: 9 }, (_, i) => item(`新聞${i + 1}`, 10 + i)).join(''));
    if (String(url).includes('rsscna')) return new Response(item('潑飲料　A &amp; B', 1));
    if (String(url).includes('news.google')) return new Response('壞掉', { status: 500 });
    asked += 1;
    assert.doesNotMatch(JSON.parse(options.body).contents[0].parts[0].text, /舊聞|中央社記者/);
    return aiReply(JSON.stringify([{ id: 0, summary: '店員被潑飲料' }, { id: 0, summary: '重複' }, { id: 99, summary: '不存在' }, ...Array.from({ length: 9 }, (_, i) => ({ id: i + 1, summary: '摘要' }))]));
  });
  await Promise.all([setMode('N', AI), setMode('O', AI)]);
  const card = JSON.stringify(await createReply(sayAs('N', '今日新聞')));
  assert.match(card, /潑飲料 A & B/);
  assert.match(card, /店員被潑飲料/);
  assert.doesNotMatch(card, /重複|不存在/);
  assert.match(card, /新聞7/);
  assert.doesNotMatch(card, /新聞8/);
  // 換一批：只有沒看過的，編號接著算；看完會提醒，再按就從頭開始
  const more = () => createReply({ type: 'postback', source: { type: 'user', userId: 'N' }, postback: { data: 'news-more' } });
  const second = JSON.stringify(await more());
  assert.match(second, /"text":"9".*新聞8.*"text":"10".*新聞9/);
  assert.doesNotMatch(second, /新聞7|潑飲料/);
  assert.equal((await more()).text, NEWS_DONE);
  assert.match(JSON.stringify(await more()), /潑飲料/);
  // 別人看過的不影響自己，也不用再問一次 AI
  assert.match(JSON.stringify(await createReply(sayAs('O', '今日新聞'))), /潑飲料/);
  assert.equal(asked, 1);
  assert.equal(parseFeed('<html>').length, 0);
  // 上拉視窗只給標題和開頭那一段
  const article = await getArticle('https://www.cna.com.tw/news/1.aspx');
  assert.deepEqual([article.title, article.content], ['潑飲料 A & B', '內容1']);
  assert.equal(await getArticle('https://www.cna.com.tw/news/none.aspx'), null);
  assert.deepEqual(Object.keys(getArticles(['https://www.cna.com.tw/news/1.aspx', 'https://www.cna.com.tw/news/none.aspx'])), ['https://www.cna.com.tw/news/1.aspx']);
  // 小分頁：不用 AI，新的在前面，包含 3 天內的
  const local = await getNewsTab('local');
  assert.deepEqual([local.news.length, local.news.at(-1).title, local.news[0].summary], [11, '昨天的舊聞', '內容1']);
  assert.deepEqual((await getNewsTab('fun')).news.map(({ title }) => title), ['潑飲料 A & B']);
  assert.equal(await getNewsTab('constructor'), null);
  // 刷新：1 分鐘內抓過的不再抓
  const calls = fetch.mock.callCount();
  assert.equal((await getNewsTab('fun', true)).news.length, 1);
  assert.equal(fetch.mock.callCount(), calls);
  assert.equal(asked, 1);
});

test('重點挑選失敗：1 分鐘內一直按刷新，也不會再問 AI', async () => {
  process.env.GEMINI_API_KEY = 'test';
  const { getFreshNews } = await import('./news.js?failed'); // 重新載入一份，才沒有前面測試挑好的
  let isBroken = true;
  let asked = 0;
  mock.method(globalThis, 'fetch', async (url) => {
    if (String(url).includes('rsscna')) return new Response(`<item><title>標題</title><link>https://www.cna.com.tw/news/a/1.aspx</link><pubDate>${new Date().toUTCString()}</pubDate><description>內容</description></item>`);
    if (String(url).includes('news.google')) return new Response('');
    asked += 1;
    return isBroken ? new Response('', { status: 503 }) : aiReply(JSON.stringify([{ id: 0, summary: '摘要' }]));
  });
  await assert.rejects(getFreshNews());
  const count = asked;
  assert.ok(count > 0);
  for (let i = 0; i < 5; i++) await assert.rejects(getFreshNews());
  assert.equal(asked, count);
  isBroken = false;
  const now = Date.now();
  mock.method(Date, 'now', () => now + 61_000); // 過了 1 分鐘可以再試
  assert.equal((await getFreshNews()).news.length, 1);
});

test('新聞全文整理：去掉廣告和編輯，整理過的不再問 AI', async () => {
  const html = '<p>選單</p><div class="paragraph"><p>（中央社記者<a>某某</a>台北31日電）第一段</p><div><p class="ad">廣告</p></div><p>第二段。（編輯：某某）1151231</p><div class=\'articlekeywordGroup\'></div></div><div class="paragraph appDownload"><p>小額贊助</p></div>';
  assert.equal(parseArticle(html), '第一段\n第二段。');
  assert.equal(parseArticle('<p>改版了</p>'), '');
  process.env.GEMINI_API_KEY = 'test';
  let asked = 0;
  mock.method(globalThis, 'fetch', async (url) => {
    if (String(url).includes('cna.com.tw')) return new Response(String(url).includes('gone') ? '' : html);
    asked += 1;
    return aiReply(JSON.stringify([{ id: 0, paragraphs: ['整理一', ' 整理二 '] }, { id: 9, paragraphs: ['不存在'] }]));
  });
  const item = { title: '標題', url: 'https://www.cna.com.tw/news/d/1.aspx' };
  assert.deepEqual(await Promise.all([digestNow(item), digestNow(item)]), ['整理一\n\n整理二', '整理一\n\n整理二']);
  assert.equal(await digestNow({ title: '沒了', url: 'https://www.cna.com.tw/news/d/gone.aspx' }), undefined);
  assert.equal(asked, 1);
});

test('工具分享：點選單直接回覆 6 個工具的卡片，分享給朋友的沒有分享按鈕', async () => {
  const card = await createReply({ type: 'postback', source: { type: 'user', userId: 'T' }, postback: { data: 'tools' } });
  assert.equal(card.contents.size, 'kilo');
  const text = JSON.stringify(card);
  for (const type of ['weather', 'tra', 'invoice', 'news', 'stock', 'movie']) assert.match(text, new RegExp(`liff\\.line\\.me[^"]*\\?type=${type}"`));
  assert.match(text, /type=tools&share=tools/);
  assert.ok(text.includes(TOOLS_TITLE));
  assert.doesNotMatch(text, /加到桌面/); // 不知道公開網址時不能加
  process.env.RENDER_EXTERNAL_URL = 'https://example.com';
  assert.match(JSON.stringify(toolsMessage({ isShared: true })), /example\.com\/tools\?openExternalBrowser=1/);
  delete process.env.RENDER_EXTERNAL_URL;
  assert.deepEqual(await createReply(sayAs('T', '工具分享')), card);
  const shared = JSON.stringify(toolsMessage({ isShared: true }));
  assert.match(shared, /type=weather&friend=1/);
  assert.match(decodeURIComponent(JSON.stringify(toolsMessage({ isShared: true, basicId: '@bear' }))), /oaMessage\/@bear\/\?工具分享"/);
  assert.doesNotMatch(shared, /傳到聊天室/); // 不知道官方帳號的 ID 時不顯示
  assert.doesNotMatch(shared, /share=|"type":"(message|postback)"/);
});

test('新聞原文：中央社在上拉視窗打開，其他網址照原本的方式', () => {
  const uri = (url) => JSON.stringify(newsMessage({ news: [{ no: 1, title: '標題', url, summary: '' }], time: 0 }));
  assert.match(uri('https://www.cna.com.tw/news/aipl/202612300047.aspx'), /liff\.line\.me[^"]*type=news&path=aipl\/202612300047"/);
  assert.match(uri('https://example.com/a'), /"uri":"https:\/\/example\.com\/a"/);
});

test('台股行情：今天的消息用中央社，前幾天用證交所，抓不到時改問 AI', async () => {
  const day = (Date, TAIEX, Change) => ({ Date, TAIEX, Change, TradeValue: '546716153171' });
  const rows = [day('1151224', '38040.02', '768.89'), day('1151228', '37870.34', '-169.68')];
  assert.throws(() => parseStock([]));
  const time = Date.parse('2026-12-29T13:46:00+08:00');
  assert.equal(parseClose({ content: '台股盤中最高來到38724.18點，上漲853.84點。', time }), null);
  const down = parseClose({ content: '台北股市今天開低震盪，收盤跌169.68點，為37870.34點，跌幅0.45%，成交金額新台幣5283.6億元。', time });
  assert.deepEqual([down.date, down.index, down.change, down.percent.toFixed(2), Math.round(down.money / 1e8)], ['2026-12-29', 37870.34, -169.68, '-0.45', 5284]);

  process.env.GEMINI_API_KEY = 'test';
  mock.timers.enable({ apis: ['Date'], now: time - 3 * 36e5 });
  const ask = () => createReply({ type: 'message', source: { type: 'user', userId: 'S' }, message: { type: 'text', text: '台股最近行情如何' } });
  await setMode('S', AI);
  mock.method(globalThis, 'fetch', async () => { throw new Error('斷線'); });
  assert.notEqual((await ask()).type, 'flex');

  const item = (title, id, when, content) => `<item><title>${title}</title><link>https://www.cna.com.tw/news/${id}.aspx</link><pubDate>${new Date(when).toUTCString()}</pubDate><description>${content}</description></item>`;
  let feed = item('台股盤中漲逾800點', 1, time - 3 * 36e5, '盤中最高來到38724.18點。') + item('台股跌169.68點', 0, time - 24 * 36e5, '收盤跌169.68點，為37870.34點，成交金額新台幣5283.6億元。');
  mock.method(globalThis, 'fetch', async (url) => {
    if (String(url).includes('rsscna/finance')) return new Response(feed);
    assert.match(String(url), /openapi\.twse\.com\.tw/); // 不會用到 AI
    return Response.json(rows);
  });
  const during = await ask();
  assert.equal(during.altText, '台股盤中漲逾800點'); // 還沒收盤：顯示今天最新的消息，不用昨天的收盤快訊
  assert.match(JSON.stringify(during), /今天 12\/29 10:46/);

  mock.timers.setTime(time);
  feed = item('台股漲904.10點', 2, time, '台北股市今天開高走高，收盤漲904.10點，為38774.44點，漲幅2.39%，成交金額新台幣5271.72億元。');
  const closed = await ask();
  assert.equal(closed.altText, '台股 12/29 收盤 38,774.44 ▲ 904.10（2.39%）');
  mock.timers.setTime(time + 6 * 36e5);
  feed = ''; // 晚上快訊已經不在清單裡，還是記得
  assert.equal((await ask()).altText, closed.altText);
  mock.timers.setTime(time + 12 * 36e5); // 隔天清晨、證交所還沒更新：仍顯示昨天的收盤
  assert.equal((await ask()).altText, closed.altText);
  mock.timers.reset();
});

test('個股：用名稱或代號查，問句仍交給 AI', () => {
  const listed = (Code, Name, ClosingPrice = '2120.00', Change = '-10.0000') => ({ Date: '1151228', Code, Name, ClosingPrice, Change, OpeningPrice: '2100.00', HighestPrice: '2135.00', LowestPrice: '2090.00', TradeVolume: '19343792', TradeValue: '40952143831' });
  const otc = (SecuritiesCompanyCode, CompanyName, Close, Change) => ({ Date: '1151228', SecuritiesCompanyCode, CompanyName, Close, Change, Open: '1', High: '1', Low: '1', TradingShares: '1000', TransactionAmount: '9000000' });
  const quotes = parseQuotes(
    [listed('2330', '台積電'), listed('1101', '台泥'), listed('4148', '全宇生技-KY'), listed('2881', '富邦金'), listed('00625K', '沒成交', '')],
    [otc('6488', '環球晶', '532.00', '+8.00'), otc('5007', '三星', '50.00', '除息 '), otc('712345', '某某權證', '1.00', '0.00')],
    [{ Code: '2330', PEratio: '21.58', DividendYield: '1.04', PBratio: '7.86' }],
  );
  assert.equal(quotes.length, 6); // 沒成交的和權證不算
  const find = (text) => matchQuote(quotes, text)?.code;
  for (const text of ['台積電', '臺積電', '2330', '２３３０', '台積', 'TSMC', '2330 台積電', '台積電(2330)', '台積電股價', '台積電今天行情如何？', '2330 多少錢']) assert.equal(find(text), '2330', text);
  assert.deepEqual(['環球晶', '全宇生技', '富邦金控'].map(find), ['6488', '4148', '2881']);
  for (const text of ['台積電可以買嗎', '台積電是什麼公司', '9999', '股價', '多少', '你好']) assert.equal(find(text), undefined, text);
  // 上拉視窗：打一部分也能列出來
  const search = (text) => { const { exact, others } = searchQuotes(quotes, text); return [exact?.code, others.map(({ code }) => code)]; };
  assert.deepEqual(search('台'), [undefined, ['1101', '2330']]);
  assert.deepEqual(search('23'), [undefined, ['2330']]);
  assert.deepEqual(search('台泥'), ['1101', []]);
  assert.deepEqual(search(' '), [undefined, []]);
  const card = quoteMessage(matchQuote(quotes, '2330'));
  assert.equal(card.altText, '台積電（2330）12/28 收盤 2,120.00 ▼ 10.00（0.47%）');
  assert.match(JSON.stringify(card), /19,344 張.*409\.52 億.*21\.58/);
  assert.match(JSON.stringify(card), /liff\.line\.me[^"]*quote=2330\.TW"/);
  assert.match(JSON.stringify(quoteMessage(matchQuote(quotes, '環球晶'))), /liff\.line\.me[^"]*quote=6488\.TWO"/);
  assert.match(quoteMessage(matchQuote(quotes, '三星')).altText, /50\.00 除權息日/);
});

test('個股備援：證交所連不上時，用專案裡存的收盤，太舊的只用名稱', async () => {
  mock.method(globalThis, 'fetch', async (url) => {
    if (String(url).includes('daily_close_quotes')) return Response.json([{ Date: '1151230', SecuritiesCompanyCode: '6488', CompanyName: '環球晶', Close: '578.00', Change: '+8.00' }]);
    throw new Error('連不上');
  });
  const { getQuotes } = await import('./quotes.js?backup'); // 重新載入一份，才不會用到前面測試記住的資料
  const quotes = await getQuotes();
  assert.equal(matchQuote(quotes, '台積電').code, '2330');
  assert.deepEqual(quotes.filter(({ market }) => market === '上櫃').map(({ code, price }) => [code, price]), [['6488', 578]]);

  const file = { keys: ['market', 'code', 'name', 'date', 'price', 'pe'], rows: [['上市', '2330', '台積電', '2026-12-29', 2140, 21.78]] };
  assert.equal(unpackQuotes(file, Date.parse('2026-12-31'))[0].price, 2140);
  const [old] = unpackQuotes(file, Date.parse('2027-02-01'));
  assert.deepEqual([old.name, old.date, old.price, old.pe], ['台積電', '', null, null]);
  assert.equal((await refreshQuote(old)).price, null); // 還是連不上
  const days = parseHistory({ data: [{ date: '2027-02-01', close: 2150, spread: 10, open: 1, max: 1, min: 1, Trading_Volume: 1, Trading_money: 1 }] });
  assert.match(quoteMessage(withLatest(old, days)).altText, /2,150\.00 ▲ 10\.00/);
});

test('歷史股價：去掉還沒收盤的，有更新的收盤就換上', () => {
  const row = (date, close, spread, Trading_money = 9e8) => ({ date, stock_id: '2408', Trading_Volume: 1000, Trading_money, open: 1, max: 2, min: 1, close, spread });
  const days = parseHistory({ data: [row('2026-12-29', 283.5, 13.5), row('2026-12-28', 270, 0), row('2026-12-30', 290, 0, 0)] });
  assert.deepEqual(days.map(({ date }) => date), ['2026-12-28', '2026-12-29']);
  assert.throws(() => parseHistory({ data: [] }));
  const quote = { code: '2408', name: '南亞科', date: '2026-12-28', price: 270, pe: 5.32 };
  const latest = withLatest(quote, days);
  assert.deepEqual([latest.name, latest.date, latest.price, latest.percent.toFixed(2), latest.pe], ['南亞科', '2026-12-29', 283.5, '5.00', null]);
  assert.equal(withLatest(quote, days.slice(0, 1)), quote);
});

test('分享天氣：分享卡片上的那一天，朋友收到的沒有分享按鈕', () => {
  const day = (date, rain) => ({ date, weather: '晴天', rain, min: 15, max: 20 });
  const week = { city: '新北市三重區', days: [day('2026-12-31', 10), day('2027-01-01', null)] };
  const shares = [undefined, '2027-01-01'].map((date) => new URL(/"uri":"([^"]*&share=[^"]*)"/.exec(JSON.stringify(weatherMessage(week, null, date)))[1]).searchParams.get('share'));
  assert.deepEqual(shares, ['新北市三重區 2026-12-31', '新北市三重區 2027-01-01']);
  const shared = weatherMessage(week, null, '2027-01-01', { isShared: true });
  const mini = weatherMessage(week, null, '2027-01-01', { isShared: true, isMini: true }).contents;
  assert.deepEqual([shared.contents.size, mini.size, mini.hero], ['giga', 'mega', undefined]);
  assert.match(JSON.stringify(mini), /查其他天氣/);
  assert.match(shared.contents.action.uri, /&day=2027-01-01&friend=1$/);
  assert.match(JSON.stringify(shared.contents.body), /&day=2027-01-01&friend=1".*查其他天氣/);
  assert.doesNotMatch(JSON.stringify(shared), /分享|share=/);
  const withChat = weatherMessage(week, null, '2027-01-01', { isShared: true, basicId: '@bear' });
  assert.ok(JSON.stringify(withChat).includes(`oaMessage/%40bear/?${encodeURIComponent('新北市三重區 1/1 天氣')}"`));
  assert.equal(weatherText(week, '2027-01-01'), '新北市三重區天氣\n1/1 週五 ☀️ 晴天 15～20°C\n資料：中央氣象署');
});

test('分享：卡片只留網址按鈕，沒有班次就不能轉傳', () => {
  const train = { type: '自強', no: '110', depart: '11:00', arrive: '13:03', minutes: 123, price: 375, delay: 0 };
  const trip = (trains) => ({ from: '臺北', to: '臺中', date: '2026-12-31', time: '10:44', results: [{ system: 'tra', name: '台鐵', from: '臺北', to: '臺中', live: '10:40', hasMore: true, trains }] });
  const card = JSON.stringify(railMessage(trip([train])));
  const share = /"uri":"([^"]*&share=[^"]*)"/.exec(card)[1];
  assert.equal(new URL(share).searchParams.get('share'), '台鐵 臺北到臺中 12/31 10:44');
  assert.match(card, /更晚班次/);
  const shared = JSON.stringify(railMessage(trip([train]), { isShared: true }));
  assert.doesNotMatch(shared, /"type":"(message|postback)"|"分享"/);
  const open = new URL(/"uri":"([^"]*&from=[^"]*)"/.exec(shared)[1]).searchParams;
  assert.deepEqual(['type', 'from', 'to', 'day', 'friend'].map((name) => open.get(name)), ['tra', '臺北', '臺中', '12/31', '1']);
  assert.match(card, /&from=/);
  assert.doesNotMatch(card, /friend=1/);
  assert.match(shared, /railway\.gov\.tw/);
  assert.match(railText(trip([train])), /^台鐵 臺北 → 臺中\n12\/31 10:44 後\n11:00→13:03 {2}自強 110 {2}\$375\n訂票：https/);
  assert.doesNotMatch(JSON.stringify(railMessage(trip([]))), /分享/);
  // 高鐵有狀況時才顯示公告
  const delayed = trip([train]);
  Object.assign(delayed.results[0], { system: 'thsr', name: '高鐵', notice: { ok: false, text: '部分列車延誤' } });
  assert.match(JSON.stringify(railMessage(delayed)), /⚠️ 部分列車延誤.*看公告/);
  // 精簡版每班一行，車程自己一欄
  const compact = JSON.stringify(railMessage(trip([train]), { isShared: true, isCompact: true }));
  assert.match(compact, /"車程".*"自強 110".*"11:00→13:03".*"2:03".*"\$375".*"準點"/);
  assert.match(compact, /查其他班次/);
  // 精簡分享：小卡片，只列 3 班，但是要有狀態
  const mini = railMessage(trip(Array(6).fill(train)), { isShared: true, isMini: true }).contents.contents[0];
  assert.deepEqual([mini.size, mini.body.contents.length], ['kilo', 3]);
  assert.match(JSON.stringify(mini), /準點.*查其他班次.*訂票.*liff\.line\.me[^"]*type=tra&book=1/);
  assert.match(JSON.stringify(mini), /"自強".*"110".*"11:00 → 13:03".*"2 小時 3 分"/); // 詳細版型
  const miniCompact = JSON.stringify(railMessage(trip([train]), { isShared: true, isCompact: true, isMini: true }));
  assert.match(miniCompact, /"自強 110".*"11:00→13:03".*"2:03".*"準點"/);
  assert.equal(railText(trip(Array(6).fill(train)), true).match(/自強 110/g).length, 3);
  // 台鐵左營站要用「舊城」查，不然會變成新左營
  const zuoying = trip([train]);
  zuoying.results[0].from = '左營';
  const text = decodeURIComponent(JSON.stringify(railMessage(zuoying)));
  assert.match(text, /share=台鐵 舊城到臺中/);
  assert.match(text, /from=舊城&to=臺中/);
  assert.match(text, /"text":"台鐵 舊城到臺中/);
});

test('分享卡片的「傳到聊天室」：不管對方在哪個功能都查得到', async () => {
  const train = { type: '自強', no: '110', depart: '11:00', arrive: '13:03', minutes: 123, price: 375, delay: 0 };
  const trip = { from: '臺北', to: '臺中', date: '2026-12-31', time: '10:44', results: [{ system: 'tra', name: '台鐵', from: '臺北', to: '臺中', trains: [train] }] };
  for (const isMini of [false, true]) {
    const card = decodeURIComponent(JSON.stringify(railMessage(trip, { isShared: true, isMini, basicId: '@bear' })));
    assert.match(card, /oaMessage\/@bear\/\?台鐵 臺北到臺中 12\/31 10:44"/);
  }
  const ask = async (text) => JSON.stringify(await createReply(sayAs('chat-friend', text)));
  const other = await ask('隨便說說');
  assert.notEqual(await ask('台鐵 臺北到臺中 12/31 10:44'), other); // 預設是查天氣，也會去查車次
});

test('台鐵票價檔：邊讀邊整理，存起來再讀要一樣', async () => {
  const item = (from, to, way, type, price) => JSON.stringify({ OriginStationID: from, OriginStationName: {}, DestinationStationID: to, Direction: way, TrainType: type, Fares: [{ TicketType: 1, FareClass: 3, CabinClass: 1, Price: 1 }, { TicketType: 1, FareClass: 1, CabinClass: 1, Price: price }] });
  const items = [item('1000', '3300', '逆行', 11, 500), item('1000', '3300', '順行', 3, 1741), item('3300', '1000', '順行', 6, 322)];
  const text = `{"SrcUpdateTime":"2026-10-03T05:19:22\\u002B08:00","ODFares":[${items}]}`;
  for (const size of [7, 100, 5000]) { // 不管從哪裡切開都要一樣
    const parts = text.match(new RegExp(`[^]{1,${size}}`, 'g'));
    const fares = await readFares(Readable.from(parts, { objectMode: false, encoding: 'utf8' }));
    const saved = unpackFares(packFares(fares));
    assert.deepEqual([fares.count, saved.source], [3, '2026-10-03T05:19:22+08:00']);
    const found = findFares(saved, '1000', '3300');
    assert.deepEqual([found['3-1'], found['1-0'], found['6-1']], [500, 1741, null]);
    assert.equal(findFares(saved, '3300', '1000')['5-0'], 322);
    assert.equal(findFares(saved, '1000', '9999'), null);
  }
  await assert.rejects(readFares(Readable.from([`{"ODFares":[${item('1', '2', '順行', 99, 5)}]}`])), /車種代碼/);
});

test('電影的中文片名和分類：同名才採用，查不到就保留原名', async () => {
  const list = [{ title: 'V' }, { title: 'Gift' }, { title: 'Nobody Knows' }];
  assert.equal(await addDetails('movie', list, 'en-US'), list); // 沒有金鑰時跳過
  process.env.TMDB_API_KEY = 'test';
  try {
    mock.method(globalThis, 'fetch', async (input) => {
      const url = new URL(input);
      if (url.pathname.endsWith('/movie/1')) return Response.json({ title: '復仇' });
      if (url.pathname.endsWith('/movie/2')) return Response.json({ title: 'ギフト' });
      const found = {
        V: [{ id: 9, title: 'V for Victory', popularity: 99, genre_ids: [35] }, { id: 1, title: 'V', popularity: 5, genre_ids: [27, 53] }],
        Gift: [{ id: 2, title: 'Gift', popularity: 1, genre_ids: [10765] }],
        '名偵探柯南 第30號殺人事件': [{ id: 3, title: '名偵探柯南：第30號', release_date: '2026-04-10', popularity: 9, genre_ids: [16] }],
      }[url.searchParams.get('query')];
      return Response.json({ results: found ?? [{ id: 8, title: 'Other', popularity: 9, genre_ids: [18] }] });
    });
    const result = await addDetails('movie', list, 'en-US');
    assert.deepEqual(result.map(({ title, name, genres }) => [title, name, genres]), [
      ['V', '復仇', ['恐怖', '驚悚']], ['Gift', '', ['科幻', '奇幻']], ['Nobody Knows', '', []],
    ]);
    const [conan] = await addDetails('movie', [{ title: '名偵探柯南 第30號殺人事件', date: '2026-11-06' }], 'zh-TW');
    assert.deepEqual(conan.genres, ['動畫']);
  } finally {
    delete process.env.TMDB_API_KEY;
  }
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
  assert.match((await createReply(say('說明'))).text, /臺中一週/);
  assert.equal((await createReply(say('我不想活了'))).text, CARE);
  assert.equal(await createReply(say('AI問答', 'group')), null);
  assert.equal(await createReply(say('你好', 'group')), null);
});

const invoiceXml = (first = '02096005、28745017、76740352') => `<rss><channel><title><![CDATA[統一發票中獎號碼]]></title>
<item><title><![CDATA[115年 09~10月]]></title><description><![CDATA[<p>特別獎：97606522</p><p>特獎：76160702</p><p>頭獎：${first}</p>]]></description></item>
<item><title><![CDATA[115年 07~08月]]></title><description><![CDATA[<p>特別獎：89996565</p><p>特獎：91098182</p><p>頭獎：54348835、44991397、06595111</p>]]></description></item>
<item><title><![CDATA[115年 05~06月]]></title><description><![CDATA[<p>特別獎：38548029</p><p>特獎：10138845</p><p>頭獎：24121106、28589937、83663333</p>]]></description></item>
</channel></rss>`;

test('發票：解析號碼、領獎期限與各獎別', () => {
  const periods = parseInvoice(invoiceXml());
  assert.deepEqual(periods.map(({ name, deadline }) => [name, deadline]), [
    ['115年9～10月', '2027-03-05'], ['115年7～8月', '2027-01-05'], ['115年5～6月', '2026-11-05'],
  ]);
  const count = (time) => claimable(periods, Date.parse(time)).length;
  assert.equal(count('2027-01-05T23:59:00+08:00'), 2);
  assert.equal(count('2027-01-06T00:01:00+08:00'), 1);
  const prize = (number) => checkNumber(number, periods[0])?.prize ?? null;
  assert.equal(prize('97606522'), '特別獎');
  assert.equal(prize('76160702'), '特獎');
  assert.equal(prize('02096005'), '頭獎');
  assert.equal(prize('12096005'), '二獎');
  assert.equal(prize('11096005'), '三獎');
  assert.equal(prize('11196005'), '四獎');
  assert.equal(prize('11116005'), '五獎');
  assert.equal(prize('11111005'), '六獎');
  assert.equal(prize('17606522'), null); // 特別獎差一碼就沒有
  assert.equal(prize('005'), '六獎');
  assert.equal(prize('522'), ''); // 只和特別獎末三碼相同
  assert.equal(prize('123'), null);
  assert.throws(() => parseInvoice(invoiceXml('2096005')), /格式/);
});

test('發票分頁：對獎與說明，不會用到 AI', async () => {
  process.env.GEMINI_API_KEY = 'test';
  const fetchMock = mock.method(globalThis, 'fetch', async (url) => {
    assert.match(String(url), /etax/);
    return new Response(invoiceXml());
  });
  mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-29T10:00:00+08:00') });
  try {
    const ask = async (text) => (await createReply(sayAs('V', text))).text;
    assert.equal(await ask('發票對獎'), INVOICE_HELP);
    const card = async (text) => JSON.stringify(await createReply(sayAs('V', text)));
    const result = await card('005 １２３ 11111111');
    assert.match(result, /至少中這個獎.*"005".*六獎 200 元/);
    assert.match(result, /沒中".*"123"/);
    assert.match(result, /中獎了.*"11111111".*六獎 200 元.*7～8月.*7～8月領到 1\/5/);
    assert.match(await card('中獎號碼'), /"97606".*"522"/);
    assert.equal(await ask('1234'), INVOICE_HELP);
    assert.equal(await ask('台中'), INVOICE_HELP);
    assert.equal(fetchMock.mock.callCount(), 1);
  } finally {
    mock.timers.reset();
  }
});

test('火車：看懂日期時間和站名', () => {
  const now = Date.parse('2026-12-29T15:20:00+08:00');
  const when = (text) => Object.values(parseWhen(text, now)).join(' ');
  assert.equal(when('台北到台中'), '2026-12-29 15:20');
  assert.equal(when('台北到台中 18:05'), '2026-12-29 18:05');
  assert.equal(when('明天早上'), '2026-12-30 06:00');
  assert.equal(when('後天下午三點半'), '2026-12-31 15:30');
  assert.equal(when('今晚'), '2026-12-29 18:00');
  assert.equal(when('今天下午'), '2026-12-29 15:20');
  assert.equal(when('1/2 晚上8點'), '2027-01-02 20:00');
  assert.equal(when('12/29 21:01'), '2026-12-29 21:01');
  assert.equal(when('明天'), '2026-12-30 00:00');
  const names = ['臺中', '臺中港', '新竹', '中壢', '左營', '新左營', '竹中'];
  assert.deepEqual(parseStations('台中港到新左營', names), ['臺中港', '新左營']);
  assert.deepEqual(parseStations('新竹中壢', names), ['新竹', '中壢']);
  assert.deepEqual(parseStations('我在台中', names), ['臺中']);
});

test('火車分頁：同時查高鐵和台鐵，停駛與已開走的不列出', async () => {
  const ask = (text) => createReply(sayAs('T', text));
  assert.equal((await ask('台鐵高鐵')).text, RAIL_HELP);
  assert.equal((await ask('台北到高雄')).text, RAIL_NOT_READY);
  process.env.TDX_CLIENT_ID = 'id';
  process.env.TDX_CLIENT_SECRET = 'secret';
  const zh = (Zh_tw) => ({ Zh_tw });
  const tra = (TrainNo, depart, arrive, SuspendedFlag = 0) => ({
    TrainInfo: { TrainNo, TrainTypeName: zh(TrainNo === '9' ? '自強(3000)(EMU3000 型電車)' : '自強(推拉式自強號且無自行車車廂)'), TrainTypeCode: '3', Direction: 1, SuspendedFlag },
    StopTimes: [
      { StationID: '1000', DepartureTime: depart, ArrivalTime: depart, SuspendedFlag: 0 },
      { StationID: '4400', DepartureTime: arrive, ArrivalTime: arrive, SuspendedFlag: 0 },
    ],
  });
  const calls = [];
  let liveOk = true;
  let thsrOk = true;
  mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push(String(url));
    if (url.includes('/token')) return Response.json({ access_token: 'T', expires_in: 86400 });
    assert.equal(options.headers.Authorization, 'Bearer T');
    const fare = (Price, CabinClass = 1, FareClass = 1) => ({ TicketType: 1, FareClass, CabinClass, Price });
    if (url.includes('THSR/ODFare')) return Response.json([{ OriginStationID: '1070', DestinationStationID: '1000', Fares: [fare(1)] }, { OriginStationID: '1000', DestinationStationID: '1070', Fares: [fare(745, 1, 9), fare(1490), fare(1445, 3)] }]);
    if (url.includes('TRA/ODFare')) {
      if (url.includes('/7000')) return new Response('', { status: 429 });
      return Response.json({ ODFares: [{ TrainType: 3, Direction: 0, Fares: [fare(9999)] }, { TrainType: 3, Direction: 1, Fares: [fare(421, 1, 3), fare(843)] }] });
    }
    if (url.includes('AlertInfo')) return Response.json([{ Title: '全線營運正常(Normal)' }]);
    if (url.includes('TrainLiveBoard')) return liveOk ? Response.json({ SrcUpdateTime: '2026-12-30T23:20:00+08:00', TrainLiveBoards: [{ TrainNo: '9', DelayTime: 4 }, { TrainNo: '1', DelayTime: 0 }] }) : new Response('', { status: 429 });
    if (url.includes('THSR/Station')) return Response.json([{ StationID: '1000', StationName: zh('台北') }, { StationID: '1070', StationName: zh('左營') }]);
    if (url.includes('TRA/Station')) {
      return Response.json({ Stations: [['4400', '高雄', '807高雄市三民區'], ['4350', '左營(舊城)', '813高雄市左營區'], ['4340', '新左營', '813高雄市左營區'], ['1000', '臺北', '100台北市中正區'], ['7000', '花蓮', '970花蓮縣花蓮市']].map(([StationID, name, StationAddress]) => ({ StationID, StationName: zh(name), StationAddress })) });
    }
    if (url.includes('THSR/DailyTimetable')) {
      if (!thsrOk) return new Response('', { status: 429 });
      const stop = (StopSequence, StationID, time) => ({ StopSequence, StationID, ArrivalTime: time, DepartureTime: time });
      return Response.json([
        { DailyTrainInfo: { TrainNo: '0803' }, StopTimes: [stop(1, '1000', '18:26'), stop(2, '1040', '19:10'), stop(3, '1070', '20:00')] },
        { DailyTrainInfo: { TrainNo: '0804' }, StopTimes: [stop(1, '1070', '18:30'), stop(2, '1000', '20:10')] }, // 反方向
        { DailyTrainInfo: { TrainNo: '0805' }, StopTimes: [stop(1, '1000', '18:40'), stop(2, '1040', '19:40')] }, // 沒到左營
      ]);
    }
    return Response.json({ TrainTimetables: [tra('9', '23:30', '00:40'), tra('1', '17:00', '22:00'), tra('5', '19:00', '23:50', 1)] });
  });
  try {
    const reply = await ask('明天 台北到高雄 18:00');
    const [thsr, traCard] = reply.contents.contents.map((bubble) => JSON.stringify(bubble));
    assert.match(thsr, /高鐵.*臺北.*左營.*18:26 → 20:00.*1 小時 34 分.*\$1490.*自由座 \$1445/);
    assert.match(traCard, /台鐵.*臺北.*高雄.*"新自強".*"9".*23:30 → 00:40.*1 小時 10 分.*\$\d{3}/);
    assert.doesNotMatch(traCard, /17:00|19:00/);
    assert.match(thsr, /訂票.*liff\.line\.me[^"]*type=thsr&book=1/);
    assert.match(traCard, /訂票.*liff\.line\.me[^"]*type=tra&book=1/);
    // 高鐵一次拿整天的班次和全部票價，換別的車站、同時很多人查都不會再問
    const thsrCalls = () => calls.filter((url) => /THSR\/(DailyTimetable\/TrainDate\/\d{4}-\d\d-\d\d|ODFare)\?/.test(url)).length;
    assert.equal(thsrCalls(), 2);
    const trips = await Promise.all(['左營到台北', '台北到台中', '台中到左營'].map((pair) => searchTrains(`高鐵 ${pair} 明天`)));
    assert.deepEqual(trips.map(({ results: [{ trains }] }) => trains.map(({ no }) => no)), [['0804'], ['0803', '0805'], ['0803']]);
    assert.equal(thsrCalls(), 2);
    // 誤點只有查今天才有；明天的不查
    assert.ok(!calls.some((url) => /LiveBoard|AlertInfo/.test(url)));
    assert.match(traCard, /狀態.*－.*不含誤點/); // 「狀態」那格固定都在
    const live = JSON.stringify(await ask('台北到高雄 00:00'));
    assert.doesNotMatch(live, /全線營運正常/); // 正常時不佔版面
    assert.match(live, /18:26 → 20:00.*準點.*非個別列車.*"自強".*"1".*準點.*"新自強".*"9".*晚4分.*狀態是 23:20 的資料/);
    const none = JSON.stringify(await ask('台鐵 台北到高雄 23:59'));
    assert.match(none, /沒有班次了/);
    assert.doesNotMatch(none, /訂票/);
    // 還沒從起點站開出的車是「未發車」，有誤點資料的照常
    const evening = Date.parse(`${new Date(Date.now() + 8 * 36e5).toISOString().slice(0, 10)}T18:00:00+08:00`);
    mock.timers.enable({ apis: ['Date'], now: evening });
    const waiting = (await searchTrains('台鐵 台北到高雄 00:00', Infinity)).results[0].trains;
    mock.timers.reset();
    assert.deepEqual(waiting.map(({ no, isWaiting }) => [no, isWaiting]), [['1', false], ['9', true]]);
    const oneTrain = (train) => JSON.stringify(railMessage({ from: '臺北', to: '高雄', date: '2026-12-31', time: '18:00', results: [{ system: 'tra', name: '台鐵', from: '臺北', to: '高雄', live: '18:00', trains: [{ type: '自強', no: '9', depart: '23:30', arrive: '23:50', minutes: 20, price: 1, ...train }] }] }));
    assert.match(oneTrain({ delay: null, isWaiting: true }), /未發車/);
    assert.match(oneTrain({ delay: null, isWaiting: false }), /"－"/);
    assert.match(oneTrain({ delay: 0, isWaiting: true }), /準點/);
    // 誤點查不到時，車次照常顯示
    mock.timers.enable({ apis: ['Date'], now: Math.max(Date.now(), evening) + 90_000 }); // 上面存的狀態已經過期
    liveOk = false;
    const failed = JSON.stringify(await ask('台鐵 台北到高雄 00:00'));
    mock.timers.reset();
    assert.match(failed, /自強".*"9".*不含誤點/);
    assert.doesNotMatch(failed, /準點|晚4分|未發車/); // 抓不到時不可以寫未發車
    assert.equal((await ask('明天 高鐵 台北到高雄')).contents.contents.length, 1);
    // TDX 連不上時，高鐵先用上一份時刻表
    const target = new Date(Date.now() + 32 * 36e5);
    thsrOk = false;
    mock.timers.enable({ apis: ['Date'], now: Date.now() + 3 * 36e5 });
    const old = await searchTrains(`高鐵 台北到左營 ${target.getUTCMonth() + 1}/${target.getUTCDate()} 00:00`);
    mock.timers.reset();
    assert.equal(old.results[0].trains[0].no, '0803');
    assert.equal(reply.quickReply, undefined);
    // 票價查不到時仍然顯示卡片
    assert.equal((await ask('台北到花蓮')).contents.contents.length, 1);
    assert.match((await ask('高鐵 台北到花蓮')).text, /查不到/);
    // 上拉視窗要列出全部班次，聊天室的卡片才限制班數
    assert.equal((await searchTrains('台鐵 台北到高雄 明天', Infinity)).results[0].trains.length, 2);
    assert.equal((await searchTrains('台鐵 台北到高雄 明天', 1)).results[0].hasMore, true);
    assert.equal((await ask('台北')).text, RAIL_HELP);
    // 選站網頁：依縣市排列；選「左營(舊城)」要查到舊城站，不是新左營
    const stations = await downloadStations('tra');
    assert.deepEqual(stations.map(({ city }) => city), ['臺北市', '高雄市', '高雄市', '高雄市', '花蓮縣']);
    assert.equal(stations.find(({ name }) => name === '左營(舊城)').text, '舊城');
    assert.equal((await searchTrains('台鐵 臺北到舊城 明天')).results[0].to, '左營');
    assert.equal((await searchTrains('台鐵 臺北到左營 明天')).results[0].to, '新左營');
    // 台鐵也是一次拿整天，換車站不會再問；票價用檔案裡的
    assert.equal(calls.filter((url) => /TRA\/DailyTrainTimetable\/TrainDate\/\d{4}-\d\d-\d\d\?/.test(url)).length, new Set(calls.filter((url) => url.includes('TRA/DailyTrainTimetable'))).size);
    assert.ok(!calls.some((url) => url.includes('TRA/ODFare')));
    assert.equal(calls.filter((url) => url.includes('/token')).length, 1);
  } finally {
    delete process.env.TDX_CLIENT_ID;
    delete process.env.TDX_CLIENT_SECRET;
  }
});
