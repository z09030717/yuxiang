// 負責：依照收到的事件決定要回覆什麼
// 一對一聊天分成四個互不相通的功能：查天氣（預設）、台鐵高鐵、發票對獎和 AI 問答；群組裡只能查天氣
import { chatWithAI, forget, remember } from './ai.js';
import { checkNumber, getInvoices } from './invoice.js';
import { AI, getMode, INVOICE, modeOfAlias, RAIL, setMode, WEATHER } from './mode.js';
import { getNews } from './news.js';
import { hasRailKey, searchTrains } from './rail.js';
import { refreshQuote } from './history.js';
import { findQuote } from './quotes.js';
import { getStock } from './stock.js';
import {
  AI_HELP,
  AI_KEYWORDS,
  CARE,
  CARE_KEYWORDS,
  FORGET_DONE,
  FORGET_KEYWORDS,
  HELP_KEYWORDS,
  INVOICE_ERROR,
  INVOICE_HELP,
  INVOICE_KEYWORDS,
  INVOICE_NUMBERS_KEYWORDS,
  INVOICE_PRIZE_KEYWORDS,
  INVOICE_PRIZES,
  MENU_CARD,
  MENU_KEYWORDS,
  NEWS_DONE,
  NEWS_KEYWORDS,
  TOOLS_KEYWORDS,
  RAIL_ERROR,
  RAIL_HELP,
  RAIL_HELP_KEYWORDS,
  RAIL_KEYWORDS,
  RAIL_NOT_READY,
  STOCK_KEYWORDS,
  WEATHER_KEYWORDS,
  WEATHER_ONLY,
} from './texts.js';
import { findDate, findPlace, getHourly, getWeekForecast, isWeatherQuestion } from './weather.js';
import {
  busyMessage,
  chatMessage,
  errorMessage,
  helpMessage,
  invoiceNumbersMessage,
  invoiceResultMessage,
  MENU_TAP,
  menuMessage,
  NEWS_MORE,
  newsMessage,
  TOOLS_TAP,
  toolsMessage,
  quoteMessage,
  quoteText,
  railMessage,
  stockMessage,
  textMessage,
  weatherMessage,
} from './messages.js';

// 整句剛好是關鍵字才算，忽略空格和大小寫
function isCommand(text, keywords) {
  return keywords.includes(text.replace(/\s/g, '').toLowerCase());
}

const needsCare = (text) => CARE_KEYWORDS.some((word) => text.includes(word));

async function weatherCard(city, text) {
  try {
    const [week, hourly] = await Promise.all([
      getWeekForecast(city),
      // 沒有逐時資料時，還是可以顯示一週預報
      getHourly(city).catch((err) => console.error('逐時預報失敗：', err.message)),
    ]);
    return weatherMessage(week, hourly, findDate(text));
  } catch (err) {
    console.error('查詢天氣失敗：', err.message);
    return errorMessage();
  }
}

async function replyInWeatherMode(text) {
  const city = findPlace(text);
  if (city && isWeatherQuestion(text, city)) return weatherCard(city, text);
  if (needsCare(text)) return textMessage(CARE);
  if (isCommand(text, HELP_KEYWORDS)) return helpMessage();
  return chatMessage(text) ?? textMessage(WEATHER_ONLY);
}

async function replyInRailMode(text) {
  if (needsCare(text)) return textMessage(CARE);
  if (isCommand(text, [...HELP_KEYWORDS, ...RAIL_HELP_KEYWORDS])) return textMessage(RAIL_HELP);
  if (!hasRailKey()) return textMessage(RAIL_NOT_READY);
  try {
    const trip = await searchTrains(text);
    return trip ? railMessage(trip) : textMessage(RAIL_HELP);
  } catch (err) {
    console.error('查詢車次失敗：', err.message);
    return textMessage(RAIL_ERROR);
  }
}

async function replyInInvoiceMode(text) {
  if (needsCare(text)) return textMessage(CARE);
  if (isCommand(text, INVOICE_PRIZE_KEYWORDS)) return textMessage(INVOICE_PRIZES);
  const numbers = text.normalize('NFKC').match(/\d+/g) ?? [];
  const wantsNumbers = isCommand(text, INVOICE_NUMBERS_KEYWORDS);
  if (!wantsNumbers && (numbers.length === 0 || !numbers.every(({ length }) => length === 3 || length === 8))) {
    return textMessage(INVOICE_HELP);
  }
  try {
    const periods = await getInvoices();
    if (wantsNumbers) return invoiceNumbersMessage(periods);
    const results = [...new Set(numbers)].slice(0, 30).map((number) => ({
      number,
      wins: periods.flatMap((period) => {
        const win = checkNumber(number, period);
        return win ? [{ ...win, period }] : [];
      }),
    }));
    return invoiceResultMessage(results, periods);
  } catch (err) {
    console.error('發票對獎失敗：', err.message);
    return textMessage(INVOICE_ERROR);
  }
}

// 今日新聞：每次給這個人還沒看過的一批；抓不到時回傳 null
async function replyNews(userId) {
  try {
    const page = await getNews(userId);
    if (page.news.length === 0) return textMessage(NEWS_DONE);
    // 記住這幾則，對方才能接著問「第 2 則詳細說明」
    remember(userId, '今日新聞', page.news.map(({ no, title, summary }) => `${no}. ${title}：${summary}`).join('\n'));
    return newsMessage(page);
  } catch (err) {
    console.error('今日新聞失敗：', err.message);
    return null;
  }
}

// 台股大盤；抓不到時回傳 null
async function replyStock(userId) {
  try {
    const stock = await getStock();
    // 記住這些數字，對方才能接著問「為什麼跌」
    const closes = stock.days.map(({ date, index, change }) => `${date} 加權指數收盤 ${index}，漲跌 ${change}`);
    remember(userId, '台股行情', [stock.report && `今天最新：${stock.report.title}。${stock.report.content}`, ...closes].filter(Boolean).join('\n'));
    return stockMessage(stock);
  } catch (err) {
    console.error('台股行情失敗：', err.message);
    return null;
  }
}

async function replyInAiMode(userId, text) {
  if (isCommand(text, HELP_KEYWORDS)) return textMessage(AI_HELP);
  if (isCommand(text, FORGET_KEYWORDS)) {
    forget(userId);
    return textMessage(FORGET_DONE);
  }
  if (isCommand(text, NEWS_KEYWORDS)) {
    const news = await replyNews(userId);
    if (news) return news; // 失敗時改用下面的上網搜尋
  }
  if (isCommand(text.replace(/[?？]$/, ''), STOCK_KEYWORDS)) {
    const stock = await replyStock(userId);
    if (stock) return stock;
  }
  const found = await findQuote(text);
  if (found) {
    const quote = await refreshQuote(found);
    if (quote.price === null) return busyMessage(); // 證交所和備援都連不上
    remember(userId, text, quoteText(quote)); // 對方才能接著問「為什麼跌」
    return quoteMessage(quote);
  }
  const answer = await chatWithAI(userId, text);
  if (answer) return textMessage(answer);
  return needsCare(text) ? textMessage(CARE) : busyMessage();
}

// 點了「選單」卡片上的按鈕
async function replyMenuTap(userId, data) {
  const item = MENU_CARD[Number(data.slice(MENU_TAP.length))];
  if (!item) return menuMessage(); // 舊卡片上已經沒有的按鈕，給新的
  if (item.page) { // 以前送出的舊卡片，「今日新聞」還是按鈕訊息
    await setMode(userId, AI); // 看完新聞可以接著問「第 2 則詳細說明」
    return (await replyNews(userId)) ?? busyMessage();
  }
  await setMode(userId, item.mode);
  return textMessage(item.reply);
}

// 「傳到聊天室」送出的文字，例如「台鐵 臺北到臺中 12/31 10:44」「臺北市 12/31 天氣」：
// 朋友從分享的卡片過來時，不一定剛好在那個功能，所以在哪個功能都要能查；其他文字回傳 null
const RAIL_CARD = /^(台鐵|高鐵) \S+到\S+( \d{1,2}\/\d{1,2})?( \d{2}:\d{2})?$/;
const WEATHER_CARD = /^(\S+?[縣市]\S*?)( \d{1,2}\/\d{1,2} )?天氣$/;

function replyCardText(text) {
  if (RAIL_CARD.test(text)) return replyInRailMode(text);
  const place = WEATHER_CARD.exec(text)?.[1];
  return place && findPlace(text) === place ? weatherCard(place, text) : null;
}

// 回傳要回覆的訊息；不需要回覆時回傳 null
export async function createReply(event) {
  if (event.type === 'follow' || event.type === 'join') return helpMessage();
  if (event.type === 'postback') {
    // 新聞卡片下面的「換一批」
    if (event.postback.data === NEWS_MORE) return (await replyNews(event.source.userId)) ?? busyMessage();
    if (event.postback.data === TOOLS_TAP) return toolsMessage(); // 選單的「工具分享」
    if (event.postback.data.startsWith(MENU_TAP)) return replyMenuTap(event.source.userId, event.postback.data);
    // 點了選單上方的分頁：LINE 已經換好選單，這裡只要跟著切換功能，不回覆訊息
    const mode = modeOfAlias(event.postback.params?.newRichMenuAliasId);
    if (mode && event.source.type === 'user') await setMode(event.source.userId, mode);
    return null;
  }
  if (event.type !== 'message' || event.message.type !== 'text') return null;

  const text = event.message.text.trim();
  if (event.source.type !== 'user') {
    // 在群組裡只有真的問天氣才回覆
    const city = findPlace(text);
    return city && isWeatherQuestion(text, city) ? weatherCard(city, text) : null;
  }

  const { userId } = event.source;
  if (isCommand(text, MENU_KEYWORDS)) return menuMessage();
  if (isCommand(text, TOOLS_KEYWORDS)) return toolsMessage();
  if (isCommand(text, WEATHER_KEYWORDS)) {
    await setMode(userId, WEATHER);
    return helpMessage();
  }
  if (isCommand(text, RAIL_KEYWORDS)) {
    await setMode(userId, RAIL);
    return textMessage(RAIL_HELP);
  }
  if (isCommand(text, INVOICE_KEYWORDS)) {
    await setMode(userId, INVOICE);
    return textMessage(INVOICE_HELP);
  }
  if (isCommand(text, AI_KEYWORDS)) {
    await setMode(userId, AI);
    return textMessage(AI_HELP);
  }
  const card = await replyCardText(text);
  if (card) return card;
  switch (await getMode(userId)) {
    case RAIL:
      return replyInRailMode(text);
    case INVOICE:
      return replyInInvoiceMode(text);
    case AI:
      return replyInAiMode(userId, text);
    default:
      return replyInWeatherMode(text);
  }
}
