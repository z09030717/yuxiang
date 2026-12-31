// 負責：產生要回覆給 LINE 使用者的訊息（台詞請到 texts.js 修改）
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { AI_BUSY, CHATS, COMMENTS, ERROR, HELP, LIFF_ID, MENU_CARD, TOOLS, TOOLS_NOTE, TOOLS_TITLE } from './texts.js';
import { hoursOfDay, next24Hours } from './weather.js';

// 從清單中隨機挑一句
function pick(list) {
  return list[Math.floor(Math.random() * list.length)];
}

// 只有文字的訊息（切換功能用圖文選單上方的分頁）
export function textMessage(text) {
  return { type: 'text', text };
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
  return { type: 'video', originalContentUrl, previewImageUrl };
}

// 找出符合關鍵字的聊天回覆（可能包含影片）；沒有符合的回傳 null
export function chatMessage(text) {
  const input = text.toLowerCase();
  const chat = CHATS.find(({ keywords }) => keywords.some((word) => input.includes(word)));
  if (!chat) return null;
  // 台詞留空白時只傳影片；連影片都沒有就回傳 null
  const line = pick(chat.replies);
  const reply = line ? textMessage(line) : null;
  const video = chat.video ? videoMessage(chat.video) : null;
  return reply && video ? [reply, video] : reply ?? video;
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

// 卡片下方的按鈕：同一排的每顆一樣寬
const cardButton = (text, action, color, backgroundColor) => ({
  type: 'box',
  layout: 'vertical',
  flex: 1,
  height: '42px',
  justifyContent: 'center',
  cornerRadius: '10px',
  backgroundColor,
  action,
  contents: [{ type: 'text', text, size: 'sm', weight: 'bold', align: 'center', color }],
});

// 天氣和班次的卡片照 LINE 最寬的大小（giga，寬 386）排版，送出前文字、方塊、間距一起縮：
// 自己聊天室的大約七成（mega，寬 300）；完整分享：天氣八成（一樣寬，但是矮一點）、班次的詳細版和自己聊天室的一樣、精簡版六成；
// 精簡分享內容先減少：天氣大約五成（mega）、班次三成（kilo，寬 260）
const NORMAL_CARD = { size: 'mega', text: 0.88, box: 0.88, space: 0.9 };
const WEATHER_SHARE = { size: 'giga', text: 0.86, box: 0.72, space: 0.35 };
const RAIL_COMPACT = { size: 'mega', text: 0.8, box: 0.78, space: 0.6 };
const WEATHER_MINI = { size: 'mega', text: 0.8, box: 0.75, space: 0.4 };
const RAIL_MINI = { size: 'kilo', text: 0.8, box: 0.8, space: 0.65 };
const TEXT_PX = { xxs: 11, xs: 13, sm: 14, md: 16, lg: 19, xl: 22, xxl: 29, '3xl': 35 }; // LINE 的文字大小
const SPACE_PX = { xs: 2, sm: 4, md: 8, lg: 12, xl: 16, xxl: 20 }; // LINE 的間距
const SPACE_KEYS = /^(padding|margin$|spacing$|height$|width$|offset)/;

function shrink(item, scale) {
  if (Array.isArray(item)) return item.map((child) => shrink(child, scale));
  if (typeof item !== 'object' || item === null) return item;
  return Object.fromEntries(Object.entries(item).map(([key, value]) => {
    if (key === 'action') return [key, value];
    if (key === 'size' && item.type === 'text') {
      const px = TEXT_PX[value ?? 'md'];
      return [key, `${Math.max(Math.round(px * scale.text), px < 13 ? 10 : 11)}px`]; // 再小就看不清楚了
    }
    if (SPACE_KEYS.test(key) && typeof value === 'string') {
      const px = SPACE_PX[value] ?? (/^\d+px$/.test(value) ? parseInt(value) : null);
      return [key, px === null ? value : `${Math.round(px * (/height|width/.test(key) ? scale.box : scale.space))}px`];
    }
    return [key, shrink(value, scale)];
  }));
}

const resizeCard = (bubble, scale) => ({ ...shrink(bubble, scale), size: scale.size });

const FRIEND = '&friend=1'; // 朋友從分享的卡片打開上拉視窗，「傳到聊天室」要改成到機器人的聊天室

// 分享的卡片上的「傳到聊天室」：朋友的聊天室裡沒有機器人，所以打開機器人的聊天室並填好文字，按傳送就會收到卡片
// 電腦版 LINE 不能填文字，改成打開加好友的網頁；不知道官方帳號的 ID 時不顯示
const CHAT_LABEL = '傳到聊天室';
const chatButtons = (basicId, text, ...style) => (basicId
  ? [cardButton(CHAT_LABEL, {
      type: 'uri',
      label: CHAT_LABEL,
      uri: `https://line.me/R/oaMessage/${encodeURIComponent(basicId)}/?${encodeURIComponent(text)}`,
      altUri: { desktop: `https://line.me/R/ti/p/${encodeURIComponent(basicId)}` },
    }, ...style)]
  : []);

// ===== 天氣卡片 =====
const DARK = '#202124';
const weekday = (date) => `週${'日一二三四五六'[new Date(date).getUTCDay()]}`;

function smallText(text, style) {
  return { type: 'text', text, size: 'xs', color: '#BDC1C6', ...style };
}

// 卡片最上面：圖示、氣溫、細項，右邊是地點、日期、天氣
function weatherHeader(city, day, { temp, weather, details }) {
  return {
    type: 'box',
    layout: 'horizontal',
    backgroundColor: DARK,
    paddingAll: '14px',
    paddingBottom: '4px',
    spacing: 'md',
    contents: [
      { type: 'text', text: weatherIcon(weather), size: '3xl', flex: 0, gravity: 'center' },
      { type: 'text', text: `${temp}°`, size: '3xl', color: '#FFFFFF', flex: 0, gravity: 'center' },
      {
        type: 'box',
        layout: 'vertical',
        flex: 5,
        justifyContent: 'center',
        contents: details.length ? details.map((text) => smallText(text)) : [{ type: 'filler' }],
      },
      {
        type: 'box',
        layout: 'vertical',
        flex: 5,
        justifyContent: 'center',
        contents: [
          smallText(city, { size: city.length > 3 ? 'sm' : 'md', weight: 'bold', color: '#FFFFFF', align: 'end', wrap: true }),
          smallText(`${monthDay(day.date)} ${weekday(day.date)}`, { align: 'end' }),
          smallText(weather, { align: 'end', wrap: true }),
        ],
      },
    ],
  };
}

// 最下面的一週：每天一欄，這張卡片的那一天有底色
function weekStrip(days, current, today) {
  return {
    type: 'box',
    layout: 'horizontal',
    margin: 'md',
    contents: days.map((day) => ({
      type: 'box',
      layout: 'vertical',
      paddingTop: '8px',
      paddingBottom: '8px',
      cornerRadius: 'md',
      ...(day === current && { backgroundColor: '#3C4043' }),
      contents: [
        smallText(day.date === today ? '今天' : weekday(day.date), { align: 'center', weight: 'bold', color: '#E8EAED' }),
        { type: 'text', text: weatherIcon(day.weather), size: 'xl', align: 'center' },
        smallText(`${day.max}°`, { align: 'center', weight: 'bold', color: '#E8EAED' }),
        smallText(`${day.min}°`, { align: 'center' }),
        smallText(day.rain === null ? '－' : `${day.rain}%`, { align: 'center', size: 'xxs', color: '#8AB4F8' }),
      ],
    })),
  };
}

// 天氣：只放一張卡片，start 是要顯示的日期，沒有指定或超出範圍就是今天；其他天點卡片到上拉視窗看
// 圖片由 index.js 的 /chart 產生；網址每 10 分鐘會變，LINE 才不會一直顯示舊圖
// isShared：分享給朋友的卡片，「分享」換成「查其他天氣」；isMini：精簡分享，只留曲線圖和一週預報
export function weatherMessage({ city, days: allDays }, hourly, start, { isShared = false, isMini = false, basicId } = {}) {
  const days = allDays.slice(0, 7);
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' });
  const version = Math.floor(Date.now() / (10 * 60 * 1000));
  const baseUrl = process.env.RENDER_EXTERNAL_URL;
  let now = null;
  try {
    if (hourly) now = next24Hours(hourly).now;
  } catch {
    // 逐時資料不足，今天改用整天的預報
  }

  const card = (day) => {
    const isNow = day.date === today && now;
    const info = isNow
      ? {
          temp: now.temp,
          weather: now.weather ?? day.weather,
          details: [
            now.rain !== null && `降雨機率 ${now.rain}%`,
            now.humidity && `濕度 ${now.humidity}%`,
            now.wind && `風力 ${now.wind} 級`,
          ],
        }
      : {
          temp: day.max,
          weather: day.weather,
          details: [
            day.rain !== null && `降雨機率 ${day.rain}%`,
            day.feels && `體感 ${day.feels}`,
            day.humidity && `濕度 ${day.humidity}%`,
            day.uv && `紫外線 ${day.uv}`,
          ],
        };
    const isHourly = isNow || hoursOfDay(hourly, day.date);
    const comment = pick(COMMENTS[commentType({ ...day, rain: day.rain ?? 0 })]); // 留空白就不顯示
    const open = popup(`type=weather&city=${encodeURIComponent(city)}&day=${day.date}${isShared ? FRIEND : ''}`);
    const share = popup(`type=weather&share=${encodeURIComponent(`${city} ${day.date}`)}`);
    const query = isNow ? `v=${version}` : `day=${day.date}&v=${version}`;
    return {
      type: 'bubble',
      size: 'giga', // LINE 最寬的卡片
      // 點卡片會滑出互動版，可以在曲線上拖曳看每小時的天氣
      ...(LIFF_ID && { action: { type: 'uri', label: '互動天氣', ...open } }),
      header: weatherHeader(city, day, { ...info, details: info.details.filter(Boolean) }),
      ...(baseUrl && {
        hero: {
          type: 'image',
          url: `${baseUrl}/chart/${encodeURIComponent(city)}.png?${query}`,
          size: 'full',
          aspectRatio: '1000:400',
          aspectMode: 'fit',
          backgroundColor: DARK,
        },
      }),
      body: {
        type: 'box',
        layout: 'vertical',
        backgroundColor: DARK,
        paddingAll: '10px',
        paddingTop: 'none',
        contents: [
          ...(isMini ? [] : [smallText(isHourly ? '黃線：氣溫　藍字：降雨機率' : '黃線：最高溫　藍線：最低溫', { size: 'xxs', align: 'center' })]),
          weekStrip(days, day, today),
          ...(comment && !isMini ? [smallText(comment, { size: 'sm', color: '#FDD663', align: 'center', wrap: true, margin: 'lg' })] : []),
          ...(share.uri ? [{
            type: 'box',
            layout: 'horizontal',
            margin: 'lg',
            spacing: 'sm',
            contents: isShared
              ? [
                  cardButton('查其他天氣', { type: 'uri', label: '查其他天氣', ...open }, '#FFFFFF', '#3C4043'),
                  ...chatButtons(basicId, `${city} ${monthDay(day.date)} 天氣`, '#FFFFFF', '#3C4043'),
                ]
              : [cardButton('分享', { type: 'uri', label: '分享', ...share }, '#FFFFFF', '#3C4043')],
          }] : []),
          ...(isMini ? [] : [smallText('點卡片看其他天和每小時｜中央氣象署', { size: 'xxs', align: 'center', color: '#9AA0A6', margin: 'md' })]),
        ],
      },
    };
  };

  const shown = days.find(({ date }) => date === start) ?? days[0];
  return {
    type: 'flex',
    altText: `${city} ${monthDay(shown.date)}：${shown.weather}，${shown.min}～${shown.max}°C`,
    contents: resizeCard(card(shown), isMini ? WEATHER_MINI : isShared ? WEATHER_SHARE : NORMAL_CARD),
  };
}

// 分享用的文字版，沒辦法傳卡片時用；從 start 那天開始
export function weatherText({ city, days: allDays }, start, isMini = false) {
  const days = allDays.slice(0, 7);
  const from = Math.max(days.findIndex(({ date }) => date === start), 0);
  return [
    `${city}天氣`,
    ...days.slice(from, isMini ? from + 1 : undefined).map(({ date, weather, min, max, rain }) =>
      `${monthDay(date)} ${weekday(date)} ${weatherIcon(weather)} ${weather} ${min}～${max}°C${rain === null ? '' : ` 降雨 ${rain}%`}`),
    '資料：中央氣象署',
  ].join('\n');
}

// ===== 台鐵高鐵 =====
// 「2026-12-30」→「12/30」
const monthDay = (date) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;

// 107 分鐘 → 1 小時 47 分
const duration = (minutes) => [minutes >= 60 && `${Math.floor(minutes / 60)} 小時`, minutes % 60 && `${minutes % 60} 分`].filter(Boolean).join(' ');

// 每班車的狀態；還沒從起點站開出是「未發車」，沒有資料（不是今天的車、查不到）顯示「－」
// 高鐵沒有每班車的誤點，用全線營運狀況 notice 代替：正常就顯示準點，有狀況就請對方看上面的公告
function trainStatus({ delay, isWaiting }, notice) {
  if (notice) return notice.ok ? ['準點', '#188038'] : ['看公告', '#D93025'];
  if (!Number.isInteger(delay)) return [isWaiting ? '未發車' : '－', '#999999'];
  return delay > 0 ? [`晚${delay}分`, '#D93025'] : ['準點', '#188038'];
}

// 一班車一列。詳細版 4 欄：車次、時間、票價、狀態，內容是 [大字, 小字] 時，小字放在下面一行；精簡版 5 欄，車程自己一欄
const FLEX = { detail: [14, 26, 12, 12], compact: [18, 21, 9, 11, 11], mini: [61, 68, 23, 35, 36] };

function trainRow(texts, flex, style = {}, cellStyles = []) {
  return {
    type: 'box',
    layout: 'horizontal',
    spacing: 'sm',
    paddingAll: '8px',
    cornerRadius: 'sm',
    ...style,
    alignItems: 'center',
    contents: texts.map((text, i) => {
      const [big, small] = [text].flat();
      const align = i === 0 ? 'start' : i === 1 && flex === FLEX.detail ? 'center' : i === 1 ? 'start' : 'end';
      const line = { type: 'text', text: big, size: 'sm', color: '#333333', align, adjustMode: 'shrink-to-fit', ...cellStyles[i] };
      if (!small) return { ...line, flex: flex[i] };
      return { type: 'box', layout: 'vertical', flex: flex[i], contents: [line, { type: 'text', text: small, size: 'xs', color: '#777777', align }] };
    }),
  };
}

// 官方訂票網頁：身分證和付款都在官網填，不會經過機器人；官網不能用網址帶入站名和日期
// 手機在上拉視窗打開：query 交給 public/rail.html，外部網頁會再轉過去；沒有設定 LIFF 時直接開 url
// 電腦版 LINE 沒有上拉視窗，直接用瀏覽器打開 url；沒有給 url 就是打開 public/rail.html
function popup(query, url) {
  const baseUrl = process.env.RENDER_EXTERNAL_URL;
  const desktop = url ?? (baseUrl && `${baseUrl}/rail.html?${query}`);
  return {
    uri: LIFF_ID ? `https://liff.line.me/${LIFF_ID}?${query}` : desktop,
    ...(desktop && { altUri: { desktop } }),
  };
}

// 電腦版的選單卡片：按鈕編號會放在 postback，由 bot.js 處理，不會在聊天室送出文字
export const MENU_TAP = 'menu-card-';

export function menuMessage() {
  const buttons = MENU_CARD.map(({ label, page }, i) => ({
    type: 'button',
    style: 'primary',
    color: '#3C4043',
    height: 'sm',
    action: page ? { type: 'uri', label, ...popup(page) } : { type: 'postback', label, data: `${MENU_TAP}${i}` },
  }));
  const rows = Array.from({ length: Math.ceil(buttons.length / 2) }, (_, i) => ({
    type: 'box',
    layout: 'horizontal',
    spacing: 'sm',
    contents: buttons.slice(i * 2, i * 2 + 2),
  }));
  return {
    type: 'flex',
    altText: '選單',
    contents: {
      type: 'bubble',
      body: {
        type: 'box',
        layout: 'vertical',
        backgroundColor: DARK,
        paddingAll: '14px',
        spacing: 'sm',
        contents: [{ type: 'text', text: '選單', size: 'lg', weight: 'bold', color: '#FFFFFF' }, ...rows],
      },
    },
  };
}

// 工具分享：上面是照片和標題，下面每個工具打開一個上拉視窗；isShared 是分享給朋友的，沒有「分享」按鈕
export const TOOLS_TAP = 'tools';

export function toolsMessage({ isShared = false, basicId } = {}) {
  const baseUrl = process.env.RENDER_EXTERNAL_URL;
  const banner = {
    type: 'box',
    layout: 'vertical',
    contents: [
      ...(baseUrl ? [{ type: 'image', url: `${baseUrl}/rail-card.jpg`, size: 'full', aspectRatio: '26:9', aspectMode: 'cover' }] : []),
      {
        type: 'box',
        layout: 'vertical',
        justifyContent: 'center',
        ...(baseUrl ? { position: 'absolute', offsetTop: '0px', offsetStart: '0px', width: '100%', height: '100%', backgroundColor: '#00000033' } : { paddingTop: '16px' }),
        contents: [
          { type: 'text', text: TOOLS_TITLE, size: 'xl', weight: 'bold', align: 'center', color: '#FFFFFF' },
          { type: 'text', text: TOOLS_NOTE, size: 'xs', align: 'center', color: '#E3E8F0' },
        ],
      },
    ],
  };
  const tools = TOOLS.map(({ label, page, image }) => ({
    type: 'box',
    layout: 'vertical',
    flex: 1,
    alignItems: 'center',
    action: { type: 'uri', label, ...popup(page + (isShared ? FRIEND : '')) },
    contents: [
      ...(baseUrl ? [{ type: 'image', url: `${baseUrl}/${image}`, size: '32px', aspectRatio: '1:1' }] : []),
      { type: 'text', text: label, size: 'xs', align: 'center', color: '#FFFFFF', margin: '4px' },
    ],
  }));
  const rows = [];
  for (let i = 0; i < tools.length; i += 3) rows.push({ type: 'box', layout: 'horizontal', spacing: '4px', contents: tools.slice(i, i + 3) });
  const share = popup('type=tools&share=tools');
  const button = (label, link) => cardButton(label, { type: 'uri', label, ...link }, '#FFFFFF', '#2A3342', '36px');
  const buttons = [
    ...(isShared || !share.uri ? [] : [button('分享給朋友', share)]),
    // LINE 裡面的網頁不能加到桌面，openExternalBrowser 會改用手機的瀏覽器打開
    ...(baseUrl ? [button('加到桌面', { uri: `${baseUrl}/tools?openExternalBrowser=1` })] : []),
    ...(isShared ? chatButtons(basicId, '工具分享', '#FFFFFF', '#2A3342', '36px') : []),
  ];
  return {
    type: 'flex',
    altText: `${TOOLS_TITLE}：${TOOLS.map(({ label }) => label).join('、')}`,
    contents: {
      type: 'bubble',
      size: 'kilo',
      body: {
        type: 'box',
        layout: 'vertical',
        backgroundColor: '#10151F',
        paddingAll: '0px',
        contents: [banner, { type: 'box', layout: 'vertical', paddingAll: '12px', spacing: '12px', contents: [...rows, ...(buttons.length ? [{ type: 'box', layout: 'horizontal', spacing: '8px', contents: buttons }] : [])] }],
      },
    },
  };
}

// 轉傳用的文字版，沒辦法傳卡片時用
export const toolsText = () => [TOOLS_TITLE, ...TOOLS.map(({ emoji, label, page }) => `${emoji} ${label}\n${popup(page + FRIEND).uri}`)].join('\n\n');

export const BOOKING = {
  tra: 'https://www.railway.gov.tw/tra-tip-web/tip/tip001/tip121/query',
  thsr: 'https://irs.thsrc.com.tw/IMINT/?locale=tw',
};

// 車次卡片最上面：照片背景 public/rail-card.jpg，兩個站名中間用一條線連起來
function railHeader({ system, name, from, to, notice }, when) {
  const accent = system === 'thsr' ? '#FF9A3D' : '#FFD23F'; // 高鐵橘、台鐵黃；照片是藍色的，不要用藍色
  const baseUrl = process.env.RENDER_EXTERNAL_URL;
  const station = (text) => ({ type: 'text', text, color: '#FFFFFF', size: text.length > 4 ? 'lg' : 'xxl', weight: 'bold', align: 'center', flex: 4, adjustMode: 'shrink-to-fit' });
  const dot = (style) => ({ type: 'box', layout: 'vertical', flex: 0, width: '11px', height: '11px', cornerRadius: '6px', borderWidth: '3px', borderColor: accent, contents: [], ...style });
  const photo = {
    type: 'box',
    layout: 'vertical',
    position: 'absolute',
    offsetTop: '0px',
    offsetStart: '0px',
    width: '100%',
    height: '100%',
    contents: [{ type: 'image', url: `${baseUrl}/rail-card.jpg`, size: 'full', aspectRatio: '26:10', aspectMode: 'cover' }],
  };
  return {
    type: 'box',
    layout: 'vertical',
    backgroundColor: '#10151F',
    paddingAll: '14px',
    contents: [
      ...(baseUrl ? [photo] : []),
      {
        type: 'box',
        layout: 'horizontal',
        alignItems: 'center',
        contents: [
          {
            type: 'box',
            layout: 'vertical',
            flex: 0,
            backgroundColor: accent,
            cornerRadius: '14px',
            paddingTop: '3px',
            paddingBottom: '3px',
            paddingStart: '12px',
            paddingEnd: '12px',
            contents: [{ type: 'text', text: name, color: '#10151F', size: 'sm', weight: 'bold' }],
          },
          { type: 'text', text: when, color: '#FFFFFF', size: 'sm', align: 'end' },
        ],
      },
      {
        type: 'box',
        layout: 'horizontal',
        alignItems: 'center',
        margin: 'md',
        contents: [
          station(from),
          {
            type: 'box',
            layout: 'horizontal',
            flex: 3,
            alignItems: 'center',
            contents: [dot(), { type: 'box', layout: 'vertical', flex: 1, height: '3px', backgroundColor: accent, contents: [] }, dot({ backgroundColor: accent })],
          },
          station(to),
        ],
      },
      // 高鐵全線正常時不用寫，有狀況才顯示公告
      ...(notice && !notice.ok ? [{ type: 'text', text: `⚠️ ${notice.text}`, color: '#FFD93D', size: 'sm', align: 'center', margin: 'md', wrap: true }] : []),
    ],
  };
}

// isShared：分享給朋友的卡片，LINE 規定只能放開網址的按鈕，所以「更晚班次」和「分享」換成「查其他班次」
// isMini：精簡分享，只列最近 3 班，沒有標題和說明；兩種大小都有詳細和精簡（isCompact）版型
const MINI_TRAINS = 3;

function railBubble({ system, name, from, to, trains: all, hasMore, freeSeat, live, notice }, { date, time, isShared, isCompact, isMini, basicId }) {
  const trains = isMini ? all.slice(0, MINI_TRAINS) : all;
  const flex = !isCompact ? FLEX.detail : isMini ? FLEX.mini : FLEX.compact;
  const last = trains.at(-1);
  const color = system === 'thsr' ? '#B8480E' : '#1F4E8C';
  const LIGHT = '#EEF2F7'; // 次要按鈕的底色
  const headings = Array(5).fill({ size: 'xs', color: '#777777' });
  const contents = trains.length
    ? [
        ...(isMini ? [] : [trainRow(isCompact ? ['車次', '時間', '車程', '全票', '狀態'] : ['車次', '時間／車程', '全票', '狀態'], flex, { paddingAll: '4px', paddingStart: '8px', paddingEnd: '8px' }, headings)]),
        ...trains.map((train, i) => {
          const { type, no, depart, arrive, minutes, price } = train;
          const [status, statusColor] = trainStatus(train, notice);
          return trainRow(
            [
              ...(isCompact
                ? [`${type} ${no}`, `${depart}→${arrive}`, `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`]
                : [[type, no], [`${depart} → ${arrive}`, duration(minutes)]]),
              price === null ? '－' : `$${price}`,
              status,
            ],
            flex,
            i % 2 ? {} : { backgroundColor: '#F3F6FA' },
            [
              ...(isCompact ? [{}, { weight: 'bold', color: '#111111' }, { color: '#666666' }] : [{ weight: 'bold' }, { size: 'md', weight: 'bold', color: '#111111' }]),
              { weight: 'bold', color }, { weight: 'bold', color: statusColor },
            ],
          );
        }),
      ]
    : [{ type: 'text', text: '這個時間以後沒有班次了，請改查隔天。', size: 'sm', color: '#444444', wrap: true, margin: 'md' }];
  const seats = system === 'thsr' ? `票價為標準座${freeSeat ? `，自由座 $${freeSeat}` : ''}｜` : '';
  const hasDelay = trains.some(({ delay }) => Number.isInteger(delay));
  const delayNote = notice ? '狀態依全線營運狀況，非個別列車' : hasDelay ? `狀態是 ${live} 的資料` : live && trains.length ? '列車開出後才有誤點資料' : '不含誤點';
  const note = { type: 'text', text: `${seats}${delayNote}｜資料：交通部 TDX`, size: 'xxs', color: '#777777', align: 'center', wrap: true };
  // 從最後一班的下一分鐘開始找
  const next = last && new Date(Date.parse(`${date}T${last.depart}:00Z`) + 60_000).toISOString().slice(11, 16);
  // 台鐵的「左營」會被當成新左營，要用別名「舊城」才查得到（見 rail.js）
  const [start, end] = [from, to].map((station) => (system === 'tra' && station === '左營' ? '舊城' : station));
  const question = `${name} ${start}到${end} ${monthDay(date)} ${time}`;
  const share = popup(`type=${system}&share=${encodeURIComponent(question)}`);
  // 打開上拉視窗，帶入一樣的車站和日期
  const pick = popup(`type=${system}&from=${encodeURIComponent(start)}&to=${encodeURIComponent(end)}&day=${monthDay(date)}${isShared ? FRIEND : ''}`);
  const later = { type: 'message', label: '更晚班次', text: `${name} ${start}到${end} ${monthDay(date)} ${next}` };
  return {
    type: 'bubble',
    size: 'giga', // LINE 最寬的卡片
    ...(pick.uri && { action: { type: 'uri', label: '查其他班次', ...pick } }), // 點卡片任何地方
    header: railHeader({ system, name, from, to, notice }, `${monthDay(date)} ${time} 後`),
    body: { type: 'box', layout: 'vertical', paddingAll: '8px', backgroundColor: '#FFFFFF', contents },
    footer: {
      type: 'box',
      layout: 'vertical',
      spacing: 'sm',
      contents: [
        ...(last ? [{
          type: 'box',
          layout: 'horizontal',
          spacing: 'sm',
          contents: [
            ...(hasMore && !isShared ? [cardButton('更晚班次', later, color, LIGHT)] : []),
            ...(share.uri && !isShared ? [cardButton('分享', { type: 'uri', label: '分享', ...share }, color, LIGHT)] : []),
            ...(pick.uri && isShared ? [cardButton('查其他班次', { type: 'uri', label: '查其他班次', ...pick }, color, LIGHT)] : []),
            ...(isShared ? chatButtons(basicId, question, color, LIGHT) : []),
            cardButton('訂票', { type: 'uri', label: '訂票', ...popup(`type=${system}&book=1`, BOOKING[system]) }, '#FFFFFF', color),
          ],
        }] : []),
        ...(isMini ? [] : [note]),
      ],
    },
  };
}

// 轉傳用的文字版，沒辦法傳卡片時用
export function railText({ date, time, results }, isMini = false) {
  return results.map(({ system, name, from, to, trains }) => [
    `${name} ${from} → ${to}`,
    `${monthDay(date)} ${time} 後`,
    ...trains.slice(0, isMini ? MINI_TRAINS : undefined).map(({ type, no, depart, arrive, price }) => `${depart}→${arrive}  ${type} ${no}${price === null ? '' : `  $${price}`}`),
    `訂票：${BOOKING[system]}`,
  ].join('\n')).join('\n\n');
}

// 高鐵和台鐵各一張卡片，可左右滑動；isCompact 是每班只有一行的版型
export function railMessage({ from, to, date, time, results }, { isShared = false, isCompact = false, isMini = false, basicId } = {}) {
  if (results.length === 0) {
    return textMessage(`查不到「${from}到${to}」可以直達的車種，請確認站名，或拿掉「高鐵」「台鐵」再查一次。`);
  }
  const firsts = results.map(({ name, trains }) => `${name} ${trains[0]?.depart ?? '沒有班次'}`);
  return {
    type: 'flex',
    altText: `${from}到${to}：${firsts.join('、')}`,
    contents: { type: 'carousel', contents: results.map((result) => railBubble(result, { date, time, isShared, isCompact, isMini, basicId })).map((card) => resizeCard(card, isMini ? RAIL_MINI : isCompact ? RAIL_COMPACT : NORMAL_CARD)) },
  };
}

// ===== 台股行情 =====
const upDown = (change) => (change > 0 ? '#FF6B6B' : change < 0 ? '#4CD07D' : '#FFFFFF'); // 台灣習慣紅漲綠跌
const arrow = (change) => (change > 0 ? '▲' : change < 0 ? '▼' : '－');
const points = (value) => Math.abs(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// 上面放今天的消息（還沒收盤）或最新收盤，下面列出最近幾天
export function stockMessage({ days, report }) {
  const [last] = days;
  const [today, clock] = report ? new Date(report.time + 8 * 60 * 60 * 1000).toISOString().split('T') : []; // 臺灣時間
  const change = (day) => `${arrow(day.change)} ${points(day.change)}（${points(day.percent)}%）`;
  const cell = (text, style) => smallText(text, { size: 'sm', color: '#FFFFFF', ...style });
  const top = report
    ? [
      { type: 'text', text: report.title, size: 'xl', weight: 'bold', wrap: true, color: upDown(/漲/.test(report.title) - /跌/.test(report.title)) },
      ...(report.content ? [cell(report.content.slice(0, 200), { wrap: true, margin: 'sm' })] : []),
    ]
    : [
      { type: 'text', text: points(last.index), size: '3xl', weight: 'bold', color: upDown(last.change) },
      { type: 'text', text: change(last), size: 'md', weight: 'bold', color: upDown(last.change) },
    ];
  return {
    type: 'flex',
    altText: report ? report.title : `台股 ${monthDay(last.date)} 收盤 ${points(last.index)} ${change(last)}`,
    contents: {
      type: 'bubble',
      size: 'giga',
      body: {
        type: 'box',
        layout: 'vertical',
        backgroundColor: DARK,
        paddingAll: '14px',
        spacing: 'sm',
        contents: [
          {
            type: 'box',
            layout: 'horizontal',
            contents: [
              { type: 'text', text: '台股加權指數', size: 'lg', weight: 'bold', color: '#FFFFFF' },
              smallText(report ? `今天 ${monthDay(today)} ${clock.slice(0, 5)}` : `${monthDay(last.date)} ${weekday(last.date)} 收盤`, { align: 'end', gravity: 'center' }),
            ],
          },
          ...top,
          { type: 'separator', color: '#3C4043', margin: 'md' },
          ...days.map((day) => ({
            type: 'box',
            layout: 'horizontal',
            contents: [
              cell(monthDay(day.date), { flex: 2 }),
              cell(points(day.index), { flex: 4, align: 'end' }),
              cell(`${arrow(day.change)} ${points(day.change)}`, { flex: 4, align: 'end', color: upDown(day.change) }),
              cell(`${Math.round(day.money / 1e8).toLocaleString('en-US')} 億`, { flex: 4, align: 'end' }),
            ],
          })),
          smallText('來源：中央社、臺灣證券交易所', { align: 'center', margin: 'md' }),
        ],
      },
    },
  };
}

// ===== 個股 =====
const quoteChange = ({ change, percent }) =>
  change === null ? '除權息日' : `${arrow(change)} ${points(change)}（${points(percent)}%）`;

// 卡片的文字版：給 AI 記住，也用在通知
export const quoteText = (quote) =>
  `${quote.name}（${quote.code}）${monthDay(quote.date)} 收盤 ${points(quote.price)} ${quoteChange(quote)}`;

export function quoteMessage(quote) {
  const { market, code, name, date, price, change, open, high, low, volume, money, pe, dividend, pb } = quote;
  const symbol = `${code}.${market === '上市' ? 'TW' : 'TWO'}`; // Yahoo 股市的代號
  const show = (value, text) => (value === null ? '－' : text(value));
  const moneyText = (value) => (value >= 1e8 ? `${points(value / 1e8)} 億` : `${Math.round(value / 1e4).toLocaleString('en-US')} 萬`);
  const cells = [
    ['開盤', show(open, points)], ['成交量', show(volume, (value) => `${Math.round(value / 1000).toLocaleString('en-US')} 張`)],
    ['最高', show(high, points)], ['成交金額', show(money, moneyText)],
    ['最低', show(low, points)], ['本益比', show(pe, points)],
    // ETF 沒有這兩項，就不列出來
    ...(dividend === null && pb === null ? [] : [['殖利率', show(dividend, (value) => `${points(value)}%`)], ['股價淨值比', show(pb, points)]]),
  ];
  const cell = ([label, value]) => ({
    type: 'box',
    layout: 'horizontal',
    flex: 1,
    contents: [
      smallText(label, { size: 'sm', flex: 0 }),
      smallText(value, { size: 'sm', color: '#FFFFFF', align: 'end' }),
    ],
  });
  const rows = Array.from({ length: cells.length / 2 }, (_, i) => ({
    type: 'box',
    layout: 'horizontal',
    spacing: 'xl',
    contents: [cell(cells[i * 2]), cell(cells[i * 2 + 1])],
  }));
  return {
    type: 'flex',
    altText: quoteText(quote),
    contents: {
      type: 'bubble',
      size: 'giga',
      body: {
        type: 'box',
        layout: 'vertical',
        backgroundColor: DARK,
        paddingAll: '14px',
        spacing: 'sm',
        contents: [
          {
            type: 'box',
            layout: 'horizontal',
            contents: [
              { type: 'text', text: `${name} ${code}`, size: 'lg', weight: 'bold', color: '#FFFFFF', flex: 3, adjustMode: 'shrink-to-fit' },
              smallText(`${monthDay(date)} ${weekday(date)} 收盤`, { align: 'end', gravity: 'center', flex: 2 }),
            ],
          },
          { type: 'text', text: points(price), size: '3xl', weight: 'bold', color: upDown(change) },
          { type: 'text', text: quoteChange(quote), size: 'md', weight: 'bold', color: upDown(change) },
          { type: 'separator', color: '#3C4043', margin: 'md' },
          ...rows,
          {
            type: 'button',
            style: 'primary',
            color: '#3C4043',
            height: 'sm',
            margin: 'md',
            // 卡片是最近一個交易日的收盤，當下的價格要到 Yahoo 股市看；上市代號加 .TW，上櫃加 .TWO
            action: { type: 'uri', label: '📈 看即時股價', ...popup(`type=stock&quote=${symbol}`, `https://tw.stock.yahoo.com/quote/${symbol}`) },
          },
          smallText(`${market}｜來源：${market === '上市' ? '證交所' : '櫃買中心'}、FinMind`, { align: 'center', margin: 'md' }),
        ],
      },
    },
  };
}

// ===== 今日新聞 =====
// 一則一列：標題和一句話摘要，點了會打開中央社的原文；「換一批」不會在聊天室送出文字
export const NEWS_MORE = 'news-more';

// 中央社的網址是 https://www.cna.com.tw/news/分類/編號.aspx，只把「分類/編號」帶進上拉視窗
const newsLink = (url) => {
  const path = url.match(/^https:\/\/www\.cna\.com\.tw\/news\/(\w+\/\w+)\.aspx$/)?.[1];
  return path ? popup(`type=news&path=${path}`, url) : { uri: url };
};

export function newsMessage({ news, time }) {
  const [date, clock] = new Date(time + 8 * 60 * 60 * 1000).toISOString().split('T'); // 臺灣時間
  const rows = news.map(({ no, title, url, summary }) => ({
    type: 'box',
    layout: 'horizontal',
    spacing: 'md',
    paddingTop: '10px',
    paddingBottom: '10px',
    action: { type: 'uri', label: '看新聞', ...newsLink(url) },
    contents: [
      { type: 'text', text: `${no}`, size: 'lg', weight: 'bold', color: '#FFCC00', flex: 0 },
      {
        type: 'box',
        layout: 'vertical',
        contents: [
          { type: 'text', text: title, size: 'md', weight: 'bold', color: '#FFFFFF', wrap: true },
          ...(summary ? [smallText(summary, { size: 'sm', wrap: true, margin: 'xs' })] : []),
        ],
      },
    ],
  }));
  return {
    type: 'flex',
    altText: `今日重大新聞：${news[0].title}`.slice(0, 400),
    contents: {
      type: 'bubble',
      size: 'giga',
      body: {
        type: 'box',
        layout: 'vertical',
        backgroundColor: DARK,
        paddingAll: '14px',
        contents: [
          {
            type: 'box',
            layout: 'horizontal',
            contents: [
              { type: 'text', text: '今日重大新聞', size: 'lg', weight: 'bold', color: '#FFFFFF' },
              smallText(`${monthDay(date)} ${clock.slice(0, 5)}`, { align: 'end', gravity: 'center' }),
            ],
          },
          ...rows.flatMap((row) => [{ type: 'separator', color: '#3C4043', margin: 'sm' }, row]),
          {
            type: 'button',
            style: 'primary',
            color: '#3C4043',
            height: 'sm',
            action: { type: 'postback', label: '🔄 換一批', data: NEWS_MORE },
          },
          smallText('點標題看原文｜新聞：中央社，摘要：AI 整理', { size: 'xxs', align: 'center', color: '#9AA0A6', margin: 'md' }),
        ],
      },
    },
  };
}

// ===== 發票對獎 =====
const claimText = ({ deadline }) => `${Number(deadline.slice(0, 4)) - 1911}/${monthDay(deadline)} 前可領獎`;
const shortName = ({ name }) => name.replace(/^\d+年/, ''); // 115年9～10月 → 9～10月

function invoiceCard(altText, title, note, contents) {
  return {
    type: 'flex',
    altText: altText.slice(0, 400),
    contents: {
      type: 'bubble',
      size: 'giga',
      body: {
        type: 'box',
        layout: 'vertical',
        backgroundColor: DARK,
        paddingAll: '14px',
        spacing: 'md',
        contents: [
          { type: 'text', text: title, size: 'lg', weight: 'bold', color: '#FFFFFF' },
          { type: 'separator', color: '#3C4043' },
          ...contents,
          { type: 'separator', color: '#3C4043' },
          smallText(note, { align: 'center' }),
        ],
      },
    },
  };
}

// 最新一期放右邊，和上拉視窗一樣；末三碼用黃色標出來
export function invoiceNumbersMessage(periods) {
  const number = (value) => ({
    type: 'text',
    size: 'lg',
    align: 'center',
    contents: [
      { type: 'span', text: value.slice(0, -3), color: '#FFFFFF' },
      { type: 'span', text: value.slice(-3), color: '#FFCC00', weight: 'bold' },
    ],
  });
  const label = (text) => smallText(text, { align: 'center', margin: 'md' });
  const columns = periods.toReversed().map((period) => ({
    type: 'box',
    layout: 'vertical',
    flex: 1,
    contents: [
      { type: 'text', text: period.name, size: 'md', weight: 'bold', color: '#FFFFFF', align: 'center' },
      label('特別獎 1,000 萬'), number(period.special),
      label('特獎 200 萬'), number(period.grand),
      label('頭獎 20 萬'), ...period.first.map(number),
      label(claimText(period)),
    ],
  }));
  return invoiceCard(`中獎號碼：${periods.map(({ name }) => name).join('、')}`, '統一發票中獎號碼', '來源：財政部', [
    { type: 'box', layout: 'horizontal', contents: columns },
  ]);
}

const prizeText = (amount) => (amount >= 1e4 ? `${(amount / 1e4).toLocaleString('en-US')} 萬元` : `${amount.toLocaleString('en-US')} 元`);

// 同一種結果放一組：上面一句說明，下面一個號碼一行（號碼、獎項、期別）
function prizeGroup(title, rows) {
  return {
    type: 'box',
    layout: 'vertical',
    spacing: 'sm',
    contents: [
      { type: 'text', text: title, size: 'sm', color: '#BDC1C6' },
      ...rows.map(([number, prize, period]) => ({
        type: 'box',
        layout: 'horizontal',
        contents: [
          { type: 'text', text: number, size: 'lg', weight: 'bold', color: '#FFCC00', flex: 6 },
          { type: 'text', text: prize, size: 'sm', color: '#FFFFFF', flex: 8, gravity: 'center' },
          { type: 'text', text: shortName(period), size: 'sm', color: '#FFFFFF', flex: 4, align: 'end', gravity: 'center' },
        ],
      })),
    ],
  };
}

// results：[{ number, wins: [{ prize, amount, maybe, period }] }]
export function invoiceResultMessage(results, periods) {
  const wins = results.flatMap(({ number, wins: list }) => list.map((win) => ({ number, ...win })));
  const losers = results.filter((result) => result.wins.length === 0).map(({ number }) => number);
  const row = ({ number, prize, amount, period }) => [number, `${prize} ${prizeText(amount)}`, period];
  // 只有末三碼和特別獎或特獎相同，還不算中獎
  const bigRow = ({ number, period }) => [number, period.special.endsWith(number) ? '特別獎 1,000 萬元' : '特獎 200 萬元', period];
  const groups = [
    ['🎉 中獎了', wins.filter(({ maybe }) => !maybe).map(row)],
    ['🎉 至少中這個獎，輸入 8 碼看有沒有更大獎', wins.filter(({ maybe, prize }) => maybe && prize).map(row)],
    ['👀 末三碼相同，8 碼全中才有獎', wins.filter(({ maybe, prize }) => maybe && !prize).map(bigRow)],
  ].filter(([, rows]) => rows.length > 0).map(([title, rows]) => prizeGroup(title, rows));
  if (losers.length > 0) {
    groups.push({
      type: 'box',
      layout: 'vertical',
      spacing: 'sm',
      contents: [
        { type: 'text', text: '❌ 沒中', size: 'sm', color: '#BDC1C6' },
        { type: 'text', text: losers.join('　'), size: 'md', color: '#FFFFFF', wrap: true },
      ],
    });
  }
  const summary = [
    wins.length && `🎉 ${[...new Set(wins.map(({ number }) => number))].join('、')} 對到獎`,
    losers.length && `❌ ${losers.join('、')} 沒中`,
  ].filter(Boolean).join('，');
  const deadlines = periods.toReversed().map((period) => `${shortName(period)}領到 ${monthDay(period.deadline)}`).join('｜');
  return invoiceCard(`對獎結果：${summary}`, '對獎結果', deadlines,
    groups.flatMap((group, i) => (i ? [{ type: 'separator', color: '#3C4043' }, group] : [group])));
}
