// 負責：依照收到的事件決定要回覆什麼
import { chatWithAI, lastReply, remember } from './ai.js';
import { CARE, CARE_KEYWORDS, HELP_KEYWORDS } from './texts.js';
import { findCity, getForecast, isFollowUp, isWeatherQuestion } from './weather.js';
import {
  busyMessage,
  chatMessage,
  errorMessage,
  FORECAST_MARK,
  forecastMessage,
  forecastText,
  helpMessage,
  textMessage,
} from './messages.js';

// 判斷要不要回天氣卡片：有縣市，而且是在問天氣
function wantsWeather(text, city, userId) {
  if (!city || !isWeatherQuestion(text, city)) return false;
  // 前一句在聊別的（例如薪水），「那高雄呢」就是接續那個話題，不是問天氣
  const previous = lastReply(userId);
  const onlyCity = !text.includes('天氣') && isFollowUp(text);
  return !(onlyCity && previous && !previous.includes(FORECAST_MARK));
}

// 回傳要回覆的訊息；不需要回覆時回傳 null
export async function createReply(event) {
  if (event.type === 'follow' || event.type === 'join') return helpMessage();
  if (event.type !== 'message' || event.message.type !== 'text') return null;

  const text = event.message.text.trim();
  const isPrivate = event.source.type === 'user'; // 只記住一對一聊天，不記群組
  const city = findCity(text);
  if (!wantsWeather(text, city, event.source.userId)) {
    // 在群組裡聊天時不要每句話都回覆，只有一對一聊天才聊天或顯示說明
    if (!isPrivate) return null;
    if (HELP_KEYWORDS.includes(text.toLowerCase())) return helpMessage();
    const chat = chatMessage(text);
    if (chat) {
      remember(event.source.userId, text, [chat].flat()[0].text);
      return chat;
    }
    // 沒有符合的關鍵字就交給 AI；沒設定金鑰時顯示說明
    if (!process.env.GEMINI_API_KEY) return helpMessage();
    const answer = await chatWithAI(event.source.userId, text);
    if (answer) return textMessage(answer);
    return CARE_KEYWORDS.some((word) => text.includes(word)) ? textMessage(CARE) : busyMessage();
  }

  try {
    const forecast = await getForecast(city);
    if (isPrivate) remember(event.source.userId, text, forecastText(forecast));
    return forecastMessage(forecast);
  } catch (err) {
    console.error('查詢天氣失敗：', err.message);
    return errorMessage();
  }
}
