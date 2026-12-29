// 負責：依照收到的事件決定要回覆什麼
// 一對一聊天分成四個互不相通的功能：查天氣（預設）、台鐵高鐵、發票對獎和 AI 問答；群組裡只能查天氣
import { chatWithAI, forget } from './ai.js';
import { checkNumber, getInvoices } from './invoice.js';
import { AI, getMode, INVOICE, RAIL, setMode, WEATHER } from './mode.js';
import { hasRailKey, searchTrains } from './rail.js';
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
  RAIL_ERROR,
  RAIL_HELP,
  RAIL_HELP_KEYWORDS,
  RAIL_KEYWORDS,
  RAIL_NOT_READY,
  WEATHER_KEYWORDS,
  WEATHER_ONLY,
} from './texts.js';
import { findCity, getForecast, getHourly, getWeekForecast, isWeatherQuestion, isWeekQuestion } from './weather.js';
import {
  aiMessage,
  busyMessage,
  chartMessage,
  chatMessage,
  errorMessage,
  forecastMessage,
  helpMessage,
  invoiceMessage,
  invoiceNumbersText,
  invoiceResultText,
  railMessage,
  railTextMessage,
  textMessage,
  weekMessage,
} from './messages.js';

// 整句剛好是關鍵字才算，忽略空格和大小寫
function isCommand(text, keywords) {
  return keywords.includes(text.replace(/\s/g, '').toLowerCase());
}

const needsCare = (text) => CARE_KEYWORDS.some((word) => text.includes(word));

async function weatherCard(city, text) {
  try {
    if (isWeekQuestion(text)) return weekMessage(await getWeekForecast(city));
    const [forecast, hourly] = await Promise.all([
      getForecast(city),
      // 曲線圖需要公開網址；沒有網址或抓不到逐時資料時，改用原本的三張卡片
      process.env.RENDER_EXTERNAL_URL
        ? getHourly(city).catch((err) => console.error('逐時預報失敗：', err.message))
        : null,
    ]);
    return hourly ? chartMessage(forecast, hourly) : forecastMessage(forecast);
  } catch (err) {
    console.error('查詢天氣失敗：', err.message);
    return errorMessage();
  }
}

async function replyInWeatherMode(text) {
  const city = findCity(text);
  if (city && isWeatherQuestion(text, city)) return weatherCard(city, text);
  if (needsCare(text)) return textMessage(CARE);
  if (isCommand(text, HELP_KEYWORDS)) return helpMessage();
  return chatMessage(text) ?? textMessage(WEATHER_ONLY);
}

async function replyInRailMode(text) {
  if (needsCare(text)) return railTextMessage(CARE);
  if (isCommand(text, [...HELP_KEYWORDS, ...RAIL_HELP_KEYWORDS])) return railTextMessage(RAIL_HELP);
  if (!hasRailKey()) return railTextMessage(RAIL_NOT_READY);
  try {
    const trip = await searchTrains(text);
    return trip ? railMessage(trip) : railTextMessage(RAIL_HELP);
  } catch (err) {
    console.error('查詢車次失敗：', err.message);
    return railTextMessage(RAIL_ERROR);
  }
}

async function replyInInvoiceMode(text) {
  if (needsCare(text)) return invoiceMessage(CARE);
  if (isCommand(text, INVOICE_PRIZE_KEYWORDS)) return invoiceMessage(INVOICE_PRIZES);
  const numbers = text.normalize('NFKC').match(/\d+/g) ?? [];
  const wantsNumbers = isCommand(text, INVOICE_NUMBERS_KEYWORDS);
  if (!wantsNumbers && (numbers.length === 0 || !numbers.every(({ length }) => length === 3 || length === 8))) {
    return invoiceMessage(INVOICE_HELP);
  }
  try {
    const periods = await getInvoices();
    if (wantsNumbers) return invoiceMessage(invoiceNumbersText(periods));
    const results = [...new Set(numbers)].slice(0, 30).map((number) => ({
      number,
      wins: periods.flatMap((period) => {
        const win = checkNumber(number, period);
        return win ? [{ ...win, period }] : [];
      }),
    }));
    return invoiceMessage(invoiceResultText(results, periods));
  } catch (err) {
    console.error('發票對獎失敗：', err.message);
    return invoiceMessage(INVOICE_ERROR);
  }
}

async function replyInAiMode(userId, text) {
  if (isCommand(text, HELP_KEYWORDS)) return aiMessage(AI_HELP);
  if (isCommand(text, FORGET_KEYWORDS)) {
    forget(userId);
    return aiMessage(FORGET_DONE);
  }
  const answer = await chatWithAI(userId, text);
  if (answer) return aiMessage(answer);
  return needsCare(text) ? aiMessage(CARE) : busyMessage();
}

// 回傳要回覆的訊息；不需要回覆時回傳 null
export async function createReply(event) {
  if (event.type === 'follow' || event.type === 'join') return helpMessage();
  if (event.type !== 'message' || event.message.type !== 'text') return null;

  const text = event.message.text.trim();
  if (event.source.type !== 'user') {
    // 在群組裡只有真的問天氣才回覆
    const city = findCity(text);
    return city && isWeatherQuestion(text, city) ? weatherCard(city, text) : null;
  }

  const { userId } = event.source;
  if (isCommand(text, WEATHER_KEYWORDS)) {
    await setMode(userId, WEATHER);
    return helpMessage();
  }
  if (isCommand(text, RAIL_KEYWORDS)) {
    await setMode(userId, RAIL);
    return railTextMessage(RAIL_HELP);
  }
  if (isCommand(text, INVOICE_KEYWORDS)) {
    await setMode(userId, INVOICE);
    return invoiceMessage(INVOICE_HELP);
  }
  if (isCommand(text, AI_KEYWORDS)) {
    await setMode(userId, AI);
    return aiMessage(AI_HELP);
  }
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
