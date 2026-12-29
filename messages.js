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
const quickReply = buildQuickReply(BUTTONS);

// 只有文字、下方沒有按鈕（切換功能用圖文選單上方的分頁）
export function plainMessage(text) {
  return { type: 'text', text };
}

export function textMessage(text) {
  return { type: 'text', text, quickReply };
}

export function helpMessage() {
  return textMessage(pick(HELP));
}

export function busyMessage() {
  return plainMessage(pick(AI_BUSY));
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

// 卡片最上面的標題列
function weatherHeader(title, note) {
  return {
    type: 'box',
    layout: 'horizontal',
    backgroundColor: '#1F6FB2',
    paddingAll: '14px',
    contents: [
      { type: 'text', text: title, color: '#FFFFFF', size: 'lg', weight: 'bold', flex: 3, adjustMode: 'shrink-to-fit' },
      { type: 'text', text: note, color: '#FFFFFF', size: 'sm', align: 'end', gravity: 'center', flex: 4, adjustMode: 'shrink-to-fit' },
    ],
  };
}

const comment = (lines) => ({ type: 'text', text: pick(lines), size: 'sm', color: '#B3420F', wrap: true, margin: 'lg', align: 'center' });

// 今天的天氣卡片（深色）：目前天氣、未來 24 小時曲線圖、一週天氣
// 圖片由 index.js 的 /chart 產生；網址每 10 分鐘會變，LINE 才不會一直顯示舊圖
export function chartMessage({ city, days }, { now }) {
  const DARK = '#202124';
  const version = Math.floor(Date.now() / (10 * 60 * 1000));
  const url = `${process.env.RENDER_EXTERNAL_URL}/chart/${encodeURIComponent(city)}.png?v=dark${version}`;
  const today = days[0];
  const weather = now.weather ?? today.weather;
  const line = (text, style) => ({ type: 'text', text, size: 'xs', color: '#BDC1C6', ...style });
  const details = [
    now.rain !== null && `降雨機率 ${now.rain}%`,
    now.humidity !== null && `濕度 ${now.humidity}%`,
    now.wind && `風力 ${now.wind} 級`,
  ].filter(Boolean);
  // 點其中一天可以看當天的預報
  const dayColumn = (day, i) => ({
    type: 'box',
    layout: 'vertical',
    flex: 1,
    spacing: 'xs',
    paddingTop: '8px',
    paddingBottom: '8px',
    cornerRadius: 'md',
    ...(i === 0 && { backgroundColor: '#3C4043' }),
    action: { type: 'message', label: dayName(day), text: i === 0 ? `${city}天氣` : `${city} ${monthDay(day.date)} 天氣` },
    contents: [
      line(dayName(day), { align: 'center', weight: 'bold', color: '#E8EAED' }),
      { type: 'text', text: weatherIcon(day.weather), size: 'xl', align: 'center' },
      line(`${day.max}°`, { align: 'center', weight: 'bold', color: '#E8EAED', size: 'sm' }),
      line(`${day.min}°`, { align: 'center', color: '#9AA0A6', size: 'sm' }),
    ],
  });
  return {
    type: 'flex',
    altText: `${city}：${weather}，目前約 ${now.temp}°C`,
    contents: {
      type: 'bubble',
      size: 'giga', // LINE 最寬的卡片
      header: {
        type: 'box',
        layout: 'horizontal',
        backgroundColor: DARK,
        paddingAll: '14px',
        paddingBottom: '4px',
        spacing: 'md',
        contents: [
          { type: 'text', text: weatherIcon(weather), size: '3xl', flex: 0, gravity: 'center' },
          { type: 'text', text: `${now.temp}°`, size: '3xl', color: '#FFFFFF', flex: 0, gravity: 'center' },
          { type: 'box', layout: 'vertical', flex: 5, justifyContent: 'center', contents: details.length ? details.map((text) => line(text)) : [{ type: 'filler' }] },
          {
            type: 'box',
            layout: 'vertical',
            flex: 4,
            justifyContent: 'center',
            contents: [
              line(city, { size: 'md', weight: 'bold', color: '#FFFFFF', align: 'end' }),
              line(`${monthDay(today.date)} 週${'日一二三四五六'[new Date(today.date).getUTCDay()]}`, { align: 'end' }),
              line(weather, { align: 'end', wrap: true }),
            ],
          },
        ],
      },
      hero: {
        type: 'image',
        url,
        size: 'full',
        aspectRatio: '1000:400',
        aspectMode: 'fit',
        backgroundColor: DARK,
        action: { type: 'uri', label: '放大圖片', uri: url },
      },
      body: {
        type: 'box',
        layout: 'vertical',
        backgroundColor: DARK,
        paddingAll: '10px',
        paddingTop: 'none',
        contents: [
          line('黃線：氣溫　藍字：降雨機率', { size: 'xxs', align: 'center', color: '#9AA0A6' }),
          { type: 'box', layout: 'horizontal', margin: 'md', contents: days.slice(0, 7).map(dayColumn) },
          { ...comment(COMMENTS[commentType({ ...today, rain: today.rain ?? 0 })]), color: '#FDD663' },
          line('資料來源：中央氣象署', { size: 'xxs', align: 'center', color: '#9AA0A6', margin: 'md' }),
        ],
      },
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

// 一筆預報一行：時間、天氣、氣溫、降雨機率
function forecastRow({ name, weather, min, max, rain, color = '#222222' }, i) {
  const cell = (text, flex, style) => ({
    type: 'text', text, flex, size: 'sm', color: '#222222', gravity: 'center', adjustMode: 'shrink-to-fit', ...style,
  });
  return {
    type: 'box',
    layout: 'horizontal',
    spacing: 'sm',
    paddingAll: '8px',
    cornerRadius: 'sm',
    ...(i % 2 ? {} : { backgroundColor: '#F3F6FA' }),
    contents: [
      cell(name, 17, { weight: 'bold', color }),
      cell(`${weatherIcon(weather)} ${weather}`, 25),
      cell(`${min}～${max}°`, 13, { weight: 'bold', align: 'end' }),
      cell(rain === null ? '－' : `${rain}%`, 8, { align: 'end', color: '#1F6FB2' }),
    ],
  };
}

const forecastHeading = {
  type: 'box',
  layout: 'horizontal',
  spacing: 'sm',
  paddingStart: '8px',
  paddingEnd: '8px',
  contents: [['時間', 17], ['天氣', 25], ['氣溫', 13], ['降雨', 8]].map(([text, flex], i) => ({
    type: 'text', text, flex, size: 'xs', color: '#777777', align: i < 2 ? 'start' : 'end',
  })),
};

function dayRow(day, i) {
  const isWeekend = [0, 6].includes(new Date(day.date).getUTCDay());
  return forecastRow({
    ...day,
    name: `${dayName(day)} ${Number(day.date.slice(5, 7))}/${Number(day.date.slice(8))}`,
    color: isWeekend ? '#C0392B' : '#222222',
  }, i);
}

// 單日預報：白天、晚上各一行，加上體感、濕度、紫外線
export function dayMessage(city, day) {
  const range = (values) => [...new Set(values.filter(Boolean))].join('／');
  const feels = range(day.parts.map((part) => part.feels));
  const humidity = range(day.parts.map((part) => part.humidity && `${part.humidity}%`));
  const details = [feels && `體感 ${feels}`, humidity && `濕度 ${humidity}`, day.uv && `紫外線 ${day.uv}`].filter(Boolean);
  const title = `${dayName(day)} ${Number(day.date.slice(5, 7))}/${Number(day.date.slice(8))}`;
  return {
    type: 'flex',
    altText: `${city} ${title}：${day.weather}，${day.min}～${day.max}°C`,
    contents: {
      type: 'bubble',
      size: 'giga',
      header: weatherHeader(city, title),
      body: {
        type: 'box',
        layout: 'vertical',
        paddingAll: '8px',
        contents: [
          forecastHeading,
          ...day.parts.map(forecastRow),
          ...(details.length
            ? [{ type: 'text', text: details.join('｜'), size: 'xs', color: '#666666', align: 'center', wrap: true, margin: 'md' }]
            : []),
          comment(COMMENTS[commentType({ ...day, rain: day.rain ?? 0 })]),
        ],
      },
      footer: footer('📅 看一週', `${city}一週`),
    },
    quickReply,
  };
}

// 一週預報：一張卡片，每天一列
export function weekMessage({ city, days }) {
  const rainy = days.some(({ weather }) => weather.includes('雨'));
  return {
    type: 'flex',
    altText: `${city}一週預報：${Math.min(...days.map((day) => day.min))}～${Math.max(...days.map((day) => day.max))}°C`,
    contents: {
      type: 'bubble',
      size: 'giga',
      header: weatherHeader(`${city} 一週`, '－ 表示還沒有資料'),
      body: {
        type: 'box',
        layout: 'vertical',
        paddingAll: '8px',
        contents: [forecastHeading, ...days.map(dayRow), comment(WEEK_COMMENTS[rainy ? 'rain' : 'dry'])],
      },
      footer: footer('🌤️ 看今明天氣', `${city}天氣`),
    },
    quickReply,
  };
}

// ===== 台鐵高鐵 =====
// 「2026-12-30」→「12/30」
const monthDay = (date) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;

// 107 分鐘 → 1:47
const duration = (minutes) => `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`;

// 一班車一行：車次、時間、車程、票價
function trainRow(texts, style = {}, cellStyles = []) {
  const flex = [19, 20, 8, 10];
  return {
    type: 'box',
    layout: 'horizontal',
    spacing: 'sm',
    paddingAll: '8px',
    cornerRadius: 'sm',
    ...style,
    contents: texts.map((text, i) => ({
      type: 'text',
      text,
      size: 'sm',
      color: '#333333',
      flex: flex[i],
      align: i < 2 ? 'start' : 'end',
      gravity: 'center',
      adjustMode: 'shrink-to-fit',
      ...cellStyles[i],
    })),
  };
}

function railBubble({ system, name, from, to, trains, hasMore, freeSeat }, { date, time }) {
  const last = trains.at(-1);
  const color = system === 'thsr' ? '#B8480E' : '#1F4E8C';
  const headings = Array(4).fill({ size: 'xs', color: '#777777' });
  const contents = trains.length
    ? [
        trainRow(['車次', '時間', '車程', '全票'], { paddingAll: '4px', paddingStart: '8px', paddingEnd: '8px' }, headings),
        ...trains.map(({ type, no, depart, arrive, minutes, price }, i) =>
          trainRow(
            [`${type} ${no}`, `${depart}→${arrive}`, duration(minutes), price === null ? '－' : `$${price}`],
            i % 2 ? {} : { backgroundColor: '#F3F6FA' },
            [{}, { weight: 'bold', color: '#111111' }, { color: '#666666' }, { weight: 'bold', color }],
          ),
        ),
      ]
    : [{ type: 'text', text: '這個時間以後沒有班次了，請改查隔天。', size: 'sm', color: '#444444', wrap: true, margin: 'md' }];
  const seats = system === 'thsr' ? `票價為標準座${freeSeat ? `，自由座 $${freeSeat}` : ''}｜` : '';
  const note = { type: 'text', text: `${seats}不含誤點｜資料：交通部 TDX`, size: 'xxs', color: '#777777', align: 'center', wrap: true };
  // 從最後一班的下一分鐘開始找
  const next = last && new Date(Date.parse(`${date}T${last.depart}:00Z`) + 60_000).toISOString().slice(11, 16);
  const later = { type: 'message', label: '更晚的班次', text: `${name} ${from}到${to} ${monthDay(date)} ${next}` };
  return {
    type: 'bubble',
    size: 'giga', // LINE 最寬的卡片
    header: {
      type: 'box',
      layout: 'horizontal',
      backgroundColor: color,
      paddingAll: '14px',
      contents: [
        { type: 'text', text: `${name} ${from} → ${to}`, color: '#FFFFFF', size: 'md', weight: 'bold', flex: 3, adjustMode: 'shrink-to-fit' },
        { type: 'text', text: `${monthDay(date)} ${time} 後`, color: '#FFFFFF', size: 'sm', align: 'end', gravity: 'center', flex: 2 },
      ],
    },
    body: { type: 'box', layout: 'vertical', paddingAll: '8px', contents },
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
    return plainMessage(`查不到「${from}到${to}」可以直達的車種，請確認站名，或拿掉「高鐵」「台鐵」再查一次。`);
  }
  const firsts = results.map(({ name, trains }) => `${name} ${trains[0]?.depart ?? '沒有班次'}`);
  return {
    type: 'flex',
    altText: `${from}到${to}：${firsts.join('、')}`,
    contents: { type: 'carousel', contents: results.map((result) => railBubble(result, { date, time })) },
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
