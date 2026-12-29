// 負責：依照收到的事件決定要回覆什麼
import { chatWithAI, remember } from './ai.js';
import { CARE, CARE_KEYWORDS, HELP_KEYWORDS } from './texts.js';
import { findCity, getForecast } from './weather.js';
import {
  busyMessage,
  chatMessage,
  errorMessage,
  forecastMessage,
  forecastText,
  helpMessage,
  textMessage,
} from './messages.js';

// 回傳要回覆的訊息；不需要回覆時回傳 null
export async function createReply(event) {
  if (event.type === 'follow' || event.type === 'join') return helpMessage();
  if (event.type !== 'message' || event.message.type !== 'text') return null;

  const text = event.message.text.trim();
  const isPrivate = event.source.type === 'user'; // 只記住一對一聊天，不記群組
  const city = findCity(text);
  if (!city) {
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
