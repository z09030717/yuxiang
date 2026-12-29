// 負責：依照收到的事件決定要回覆什麼
// 一對一聊天分成兩個互不相通的功能：查天氣（預設）和 AI 問答；群組裡只能查天氣
import { chatWithAI, forget } from './ai.js';
import { AI, getMode, setMode, WEATHER } from './mode.js';
import {
  AI_HELP,
  AI_KEYWORDS,
  CARE,
  CARE_KEYWORDS,
  FORGET_DONE,
  FORGET_KEYWORDS,
  HELP_KEYWORDS,
  WEATHER_KEYWORDS,
  WEATHER_ONLY,
} from './texts.js';
import { findCity, getForecast, isWeatherQuestion } from './weather.js';
import {
  aiMessage,
  busyMessage,
  chatMessage,
  errorMessage,
  forecastMessage,
  helpMessage,
  textMessage,
} from './messages.js';

// 整句剛好是關鍵字才算，忽略空格和大小寫
function isCommand(text, keywords) {
  return keywords.includes(text.replace(/\s/g, '').toLowerCase());
}

const needsCare = (text) => CARE_KEYWORDS.some((word) => text.includes(word));

async function weatherCard(city) {
  try {
    return forecastMessage(await getForecast(city));
  } catch (err) {
    console.error('查詢天氣失敗：', err.message);
    return errorMessage();
  }
}

async function replyInWeatherMode(text) {
  const city = findCity(text);
  if (city && isWeatherQuestion(text, city)) return weatherCard(city);
  if (needsCare(text)) return textMessage(CARE);
  if (isCommand(text, HELP_KEYWORDS)) return helpMessage();
  return chatMessage(text) ?? textMessage(WEATHER_ONLY);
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
    return city && isWeatherQuestion(text, city) ? weatherCard(city) : null;
  }

  const { userId } = event.source;
  if (isCommand(text, WEATHER_KEYWORDS)) {
    await setMode(userId, WEATHER);
    return helpMessage();
  }
  if (isCommand(text, AI_KEYWORDS)) {
    await setMode(userId, AI);
    return aiMessage(AI_HELP);
  }
  return (await getMode(userId)) === AI ? replyInAiMode(userId, text) : replyInWeatherMode(text);
}
