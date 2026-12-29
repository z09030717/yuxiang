// 負責：產生要回覆給 LINE 使用者的訊息（台詞請到 texts.js 修改）
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { AI_BUSY, BUTTONS, CHATS, COMMENTS, ERROR, HELP, WEEK_COMMENTS } from './texts.js';

// 從清單中隨機挑一句
function pick(list) {
  return list[Math.floor(Math.random() * list.length)];
}

// 快速回覆按鈕（LINE 規定最多 13 個）
function buildQuickReply(buttons) {
  return {
    items: buttons.slice(0, 13).map(({ label, text }) => ({
      type: 'action',
      action: { type: 'message', label, text },
    })),
  };
}

// 查天氣的按鈕（內容在 texts.js 的 BUTTONS）
const quickReply = buildQuickReply([{ label: '🤖 AI 問答', text: 'AI問答' }, ...BUTTONS]);
const aiQuickReply = buildQuickReply([
  { label: '🌤️ 查天氣', text: '查天氣' },
  { label: '🧹 清除記憶', text: '清除記憶' },
]);

const WEATHER_TAB = { label: '🌤️ 查天氣', text: '查天氣' };
const RAIL_TAB = { label: '🚄 台鐵高鐵', text: '台鐵高鐵' };
const INVOICE_TAB = { label: '🧾 發票對獎', text: '發票對獎' };
const AI_TAB = { label: '🤖 AI 問答', text: 'AI問答' };

export function railTextMessage(text) {
  return { type: 'text', text, quickReply: buildQuickReply([WEATHER_TAB, INVOICE_TAB, AI_TAB]) };
}

export function invoiceMessage(text) {
  const buttons = [{ label: '🧾 中獎號碼', text: '中獎號碼' }, WEATHER_TAB, RAIL_TAB, AI_TAB];
  return { type: 'text', text, quickReply: buildQuickReply(buttons) };
}

export function textMessage(text) {
  return { type: 'text', text, quickReply };
}

export function aiMessage(text) {
  return { type: 'text', text, quickReply: aiQuickReply };
}

export function helpMessage() {
  return textMessage(pick(HELP));
}

export function busyMessage() {
  return aiMessage(pick(AI_BUSY));
}

export function errorMessage() {
  return textMessage(pick(ERROR));
}

// 產生影片訊息；影片、封面圖或公開網址少任何一個就回傳 null
// Render 會自動提供 RENDER_EXTERNAL_URL，也就是服務的公開網址
export function videoMessage(name, folder = join(import.meta.dirname, 'public')) {
  const baseUrl = process.env.RENDER_EXTERNAL_URL;
  const files = [`${name}.mp4`, `${name}.jpg`];
  if (!baseUrl || !files.every((file) => existsSync(join(folder, file)))) return null;
  const [originalContentUrl, previewImageUrl] = files.map(
    (file) => `${baseUrl}/${encodeURIComponent(file)}`,
  );
  return { type: 'video', originalContentUrl, previewImageUrl, quickReply };
}

// 找出符合關鍵字的聊天回覆（可能包含影片）；沒有符合的回傳 null
export function chatMessage(text) {
  const input = text.toLowerCase();
  const chat = CHATS.find(({ keywords }) => keywords.some((word) => input.includes(word)));
  if (!chat) return null;
  const video = chat.video ? videoMessage(chat.video) : null;
  const reply = textMessage(pick(chat.replies));
  return video ? [reply, video] : reply;
}

// 依照天氣狀況決定卡片下方那句話的種類
export function commentType({ weather, rain, min, max }) {
  const chance = Number(rain);
  if (chance >= 50) return weather.includes('雷') ? 'thunder' : 'rain';
  if (chance >= 30) return 'maybeRain';
  if (Number(max) >= 33) return 'hot';
  if (Number(min) <= 14) return 'cold';
  return weather.includes('晴') ? 'nice' : 'normal';
}

export function weatherIcon(weather) {
  if (weather.includes('雷')) return '⛈️';
  if (weather.includes('雪')) return '❄️';
  if (weather.includes('雨')) return '🌧️';
  if (weather.includes('晴')) return weather.includes('雲') ? '⛅' : '☀️';
  return '☁️';
}

// 「2026-12-28 18:00:00」→「12/28 18:00」
function shortTime(time) {
  return time.slice(5, 16).replace('-', '/');
}

function row(label, value) {
  return {
    type: 'box',
    layout: 'horizontal',
    contents: [
      { type: 'text', text: label, size: 'sm', color: '#666666', flex: 2 },
      { type: 'text', text: value, size: 'sm', color: '#222222', flex: 3, wrap: true, align: 'end' },
    ],
  };
}

// 卡片最下面的按鈕和資料來源
function footer(label, text) {
  return {
    type: 'box',
    layout: 'vertical',
    spacing: 'sm',
    contents: [
      { type: 'button', style: 'secondary', height: 'sm', action: { type: 'message', label, text } },
      { type: 'text', text: '資料來源：中央氣象署', size: 'xxs', color: '#666666', align: 'end' },
    ],
  };
}

function bubble(city, period) {
  return {
    type: 'bubble',
    size: 'kilo',
    header: {
      type: 'box',
      layout: 'vertical',
      backgroundColor: '#1F6FB2',
      contents: [
        { type: 'text', text: city, color: '#FFFFFF', size: 'xl', weight: 'bold' },
        {
          type: 'text',
          text: `${shortTime(period.start)} ～ ${shortTime(period.end)}`,
          color: '#FFFFFF',
          size: 'xs',
        },
      ],
    },
    body: {
      type: 'box',
      layout: 'vertical',
      spacing: 'md',
      contents: [
        {
          type: 'text',
          text: `${weatherIcon(period.weather)} ${period.weather}`,
          size: 'lg',
          weight: 'bold',
          wrap: true,
        },
        row('溫度', `${period.min}～${period.max}°C`),
        row('降雨機率', `${period.rain}%`),
        row('舒適度', period.comfort),
        {
          type: 'text',
          text: pick(COMMENTS[commentType(period)]),
          size: 'sm',
          color: '#B3420F',
          wrap: true,
        },
      ],
    },
    footer: footer('📅 看一週', `${city}一週`),
  };
}

// 「2026-12-29 18:00:00」→「12/29 晚上」
function periodName({ start }) {
  const hour = Number(start.slice(11, 13));
  const name = hour >= 18 ? '晚上' : hour >= 6 ? '白天' : '凌晨';
  return `${Number(start.slice(5, 7))}/${Number(start.slice(8, 10))} ${name}`;
}

// 曲線圖卡片：未來 24 小時的氣溫和降雨，下面列出今明各時段
// 圖片由 index.js 的 /chart 產生；網址每 10 分鐘會變，LINE 才不會一直顯示舊圖
export function chartMessage(forecast, { temps }) {
  const { city, periods } = forecast;
  const values = temps.map(({ value }) => value);
  const version = Math.floor(Date.now() / (10 * 60 * 1000));
  const url = `${process.env.RENDER_EXTERNAL_URL}/chart/${encodeURIComponent(city)}.png?v=${version}`;
  return {
    type: 'flex',
    altText: forecastMessage(forecast).altText,
    contents: {
      type: 'bubble',
      size: 'mega',
      header: {
        type: 'box',
        layout: 'vertical',
        backgroundColor: '#1F6FB2',
        contents: [
          { type: 'text', text: city, color: '#FFFFFF', size: 'xl', weight: 'bold' },
          {
            type: 'text',
            text: `未來 24 小時 ${Math.min(...values)}～${Math.max(...values)}°C`,
            color: '#FFFFFF',
            size: 'sm',
          },
        ],
      },
      hero: {
        type: 'image',
        url,
        size: 'full',
        aspectRatio: '1000:600',
        aspectMode: 'fit',
        action: { type: 'uri', label: '放大圖片', uri: url },
      },
      body: {
        type: 'box',
        layout: 'vertical',
        spacing: 'md',
        paddingTop: 'none',
        contents: [
          { type: 'text', text: '橘線：氣溫　藍柱：降雨機率', size: 'xxs', color: '#666666', align: 'center' },
          { type: 'separator' },
          ...periods.map((period) => forecastRow({ ...period, name: periodName(period) })),
          { type: 'separator' },
          { type: 'text', text: pick(COMMENTS[commentType(periods[0])]), size: 'sm', color: '#B3420F', wrap: true },
        ],
      },
      footer: footer('📅 看一週', `${city}一週`),
    },
    quickReply,
  };
}

// 每個預報時段一張卡片，可左右滑動（沒辦法顯示曲線圖時使用）
export function forecastMessage({ city, periods }) {
  const first = periods[0];
  return {
    type: 'flex',
    altText: `${city}：${first.weather}，${first.min}～${first.max}°C，降雨機率 ${first.rain}%`,
    contents: { type: 'carousel', contents: periods.map((period) => bubble(city, period)) },
    quickReply,
  };
}

// 「2026-12-29」→「週二」；今天顯示「今天」或「今晚」
function dayName({ date, nightOnly }) {
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' });
  if (date === today) return nightOnly ? '今晚' : '今天';
  return `週${'日一二三四五六'[new Date(date).getUTCDay()]}`;
}

// 一列預報：名稱、圖示和溫度、降雨機率，下面是天氣現象
function forecastRow({ name, weather, min, max, rain, color = '#222222' }) {
  const cell = (text, flex, style) => ({ type: 'text', text, flex, size: 'sm', color: '#222222', ...style });
  return {
    type: 'box',
    layout: 'vertical',
    contents: [
      {
        type: 'box',
        layout: 'horizontal',
        contents: [
          cell(name, 5, { weight: 'bold', color }),
          cell(`${weatherIcon(weather)} ${min}～${max}°C`, 6),
          cell(rain === null ? '－' : `${rain}%`, 3, { align: 'end', color: '#1F6FB2' }),
        ],
      },
      { type: 'text', text: weather, size: 'xs', color: '#666666', wrap: true },
    ],
  };
}

function dayRow(day) {
  const isWeekend = [0, 6].includes(new Date(day.date).getUTCDay());
  return forecastRow({
    ...day,
    name: `${dayName(day)} ${Number(day.date.slice(5, 7))}/${Number(day.date.slice(8))}`,
    color: isWeekend ? '#C0392B' : '#222222',
  });
}

// 一週預報：一張卡片，每天一列
export function weekMessage({ city, days }) {
  const rainy = days.some(({ weather }) => weather.includes('雨'));
  return {
    type: 'flex',
    altText: `${city}一週預報：${Math.min(...days.map((day) => day.min))}～${Math.max(...days.map((day) => day.max))}°C`,
    contents: {
      type: 'bubble',
      header: {
        type: 'box',
        layout: 'vertical',
        backgroundColor: '#1F6FB2',
        contents: [
          { type: 'text', text: `${city}一週預報`, color: '#FFFFFF', size: 'xl', weight: 'bold' },
          { type: 'text', text: '右邊的 % 是降雨機率，「－」是還沒有資料', color: '#FFFFFF', size: 'xs', wrap: true },
        ],
      },
      body: {
        type: 'box',
        layout: 'vertical',
        spacing: 'md',
        contents: [
          ...days.map(dayRow),
          { type: 'separator' },
          { type: 'text', text: pick(WEEK_COMMENTS[rainy ? 'rain' : 'dry']), size: 'sm', color: '#B3420F', wrap: true },
        ],
      },
      footer: footer('🌤️ 看今明天氣', `${city}天氣`),
    },
    quickReply,
  };
}

// ===== 台鐵高鐵 =====
// 「2026-12-30」→「12/30」
const monthDay = (date) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;

function duration(minutes) {
  const hours = Math.floor(minutes / 60);
  return hours ? `${hours}小時${minutes % 60}分` : `${minutes}分`;
}

function trainRow({ no, type, towards, depart, arrive, minutes }) {
  return {
    type: 'box',
    layout: 'vertical',
    contents: [
      {
        type: 'box',
        layout: 'horizontal',
        contents: [
          { type: 'text', text: `${depart} → ${arrive}`, size: 'md', weight: 'bold', color: '#222222', flex: 3 },
          { type: 'text', text: duration(minutes), size: 'sm', color: '#444444', align: 'end', flex: 2 },
        ],
      },
      { type: 'text', text: `${type} ${no}・往${towards}`, size: 'xs', color: '#666666', wrap: true },
    ],
  };
}

function railBubble({ system, name, from, to, trains, hasMore }, { date, time }) {
  const last = trains.at(-1);
  const contents = trains.length
    ? trains.map(trainRow)
    : [{ type: 'text', text: '這個時間以後沒有班次了，可以點下面的「隔天」再查。', size: 'sm', color: '#444444', wrap: true }];
  const note = { type: 'text', text: '表定時刻，不含誤點｜資料來源：交通部 TDX', size: 'xxs', color: '#666666', align: 'end', wrap: true };
  // 從最後一班的下一分鐘開始找
  const next = last && new Date(Date.parse(`${date}T${last.depart}:00Z`) + 60_000).toISOString().slice(11, 16);
  const later = { type: 'message', label: '更晚的班次', text: `${name} ${from}到${to} ${monthDay(date)} ${next}` };
  return {
    type: 'bubble',
    size: 'mega',
    header: {
      type: 'box',
      layout: 'vertical',
      backgroundColor: system === 'thsr' ? '#B8480E' : '#1F4E8C',
      contents: [
        { type: 'text', text: `${name} ${from} → ${to}`, color: '#FFFFFF', size: 'lg', weight: 'bold', wrap: true },
        { type: 'text', text: `${monthDay(date)} ${time} 以後`, color: '#FFFFFF', size: 'sm' },
      ],
    },
    body: { type: 'box', layout: 'vertical', spacing: 'md', contents },
    footer: {
      type: 'box',
      layout: 'vertical',
      spacing: 'sm',
      contents: [
        ...(hasMore ? [{ type: 'button', style: 'secondary', height: 'sm', action: later }] : []),
        note,
      ],
    },
  };
}

// 高鐵和台鐵各一張卡片，可左右滑動
export function railMessage({ from, to, date, time, results }) {
  if (results.length === 0) {
    return railTextMessage(`查不到「${from}到${to}」可以直達的車種，請確認站名，或拿掉「高鐵」「台鐵」再查一次。`);
  }
  const nextDay = new Date(Date.parse(date) + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const buttons = [
    { label: '🔁 回程', text: `${to}到${from} ${monthDay(date)}` },
    { label: '📅 隔天', text: `${from}到${to} ${monthDay(nextDay)}` },
    WEATHER_TAB,
    INVOICE_TAB,
    AI_TAB,
  ];
  const firsts = results.map(({ name, trains }) => `${name} ${trains[0]?.depart ?? '沒有班次'}`);
  return {
    type: 'flex',
    altText: `${from}到${to}：${firsts.join('、')}`,
    contents: { type: 'carousel', contents: results.map((result) => railBubble(result, { date, time })) },
    quickReply: buildQuickReply(buttons),
  };
}

// ===== 發票對獎 =====
const claimText = ({ deadline }) => `${Number(deadline.slice(0, 4)) - 1911}/${monthDay(deadline)} 前可領獎`;

export function invoiceNumbersText(periods) {
  const blocks = periods.map(
    (period) =>
      `【${period.name}】\n特別獎：${period.special}\n特獎：${period.grand}\n頭獎：${period.first.join('、')}\n${claimText(period)}`,
  );
  return `🧾 統一發票中獎號碼\n\n${blocks.join('\n\n')}\n\n直接輸入發票末三碼就能對獎。\n資料來源：財政部`;
}

// results：[{ number, wins: [{ prize, amount, maybe, period }] }]
export function invoiceResultText(results, periods) {
  const lines = results.map(({ number, wins }) => {
    if (wins.length === 0) return `❌ ${number} 沒中`;
    return wins
      .map(({ prize, amount, maybe, period }) => {
        if (!maybe) return `🎉 ${number} 中${prize}！${amount.toLocaleString('en-US')} 元\n　要是${period.name}的發票，${claimText(period)}`;
        return prize
          ? `🎉 ${number} 至少中${prize} ${amount} 元！\n　要是${period.name}的發票，請輸入完整 8 碼看是不是更大獎`
          : `👀 ${number} 和${period.name}的特別獎或特獎末三碼相同\n　要 8 碼全中才算，請輸入完整 8 碼確認`;
      })
      .join('\n');
  });
  const names = periods.map(({ name }) => name).join('、');
  return `${lines.join('\n')}\n\n對獎期別：${names}\n領獎前請以財政部公告為準。`;
}
