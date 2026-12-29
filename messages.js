// 負責：產生要回覆給 LINE 使用者的訊息（台詞請到 texts.js 修改）
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { AI_BUSY, BUTTONS, CHATS, COMMENTS, ERROR, HELP } from './texts.js';

// 從清單中隨機挑一句
function pick(list) {
  return list[Math.floor(Math.random() * list.length)];
}

// 快速回覆按鈕（內容在 texts.js 的 BUTTONS，LINE 規定最多 13 個）
const quickReply = {
  items: BUTTONS.slice(0, 13).map(({ label, text }) => ({
    type: 'action',
    action: { type: 'message', label, text },
  })),
};

export function textMessage(text) {
  return { type: 'text', text, quickReply };
}

export function helpMessage() {
  return textMessage(pick(HELP));
}

export function busyMessage() {
  return textMessage(pick(AI_BUSY));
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
    footer: {
      type: 'box',
      layout: 'vertical',
      contents: [
        { type: 'text', text: '資料來源：中央氣象署', size: 'xxs', color: '#666666', align: 'end' },
      ],
    },
  };
}

// 把預報整理成文字，讓 AI 記得剛才回覆的天氣
export const FORECAST_MARK = '天氣預報（中央氣象署）';
export function forecastText({ city, periods }) {
  const lines = periods.map(
    (period) =>
      `${shortTime(period.start)}～${shortTime(period.end)}：${period.weather}，${period.min}～${period.max}°C，降雨機率 ${period.rain}%，${period.comfort}`,
  );
  return `${city}${FORECAST_MARK}\n${lines.join('\n')}`;
}

// 每個預報時段一張卡片，可左右滑動
export function forecastMessage({ city, periods }) {
  const first = periods[0];
  return {
    type: 'flex',
    altText: `${city}：${first.weather}，${first.min}～${first.max}°C，降雨機率 ${first.rain}%`,
    contents: { type: 'carousel', contents: periods.map((period) => bubble(city, period)) },
    quickReply,
  };
}
