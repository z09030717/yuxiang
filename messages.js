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
