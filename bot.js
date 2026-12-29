// 負責：依照收到的事件決定要回覆什麼
import { chatWithAI } from './ai.js';
import { CARE, CARE_KEYWORDS, HELP_KEYWORDS } from './texts.js';
import { findCity, getForecast } from './weather.js';
import { busyMessage, chatMessage, errorMessage, forecastMessage, helpMessage, textMessage } from './messages.js';

// 回傳要回覆的訊息；不需要回覆時回傳 null
export async function createReply(event) {
  if (event.type === 'follow' || event.type === 'join') return helpMessage();
  if (event.type !== 'message' || event.message.type !== 'text') return null;

  const city = findCity(event.message.text);
  if (!city) {
    // 在群組裡聊天時不要每句話都回覆，只有一對一聊天才聊天或顯示說明
    if (event.source.type !== 'user') return null;
    const text = event.message.text.trim();
    if (HELP_KEYWORDS.includes(text.toLowerCase())) return helpMessage();
    const chat = chatMessage(text);
    if (chat) return chat;
    // 沒有符合的關鍵字就交給 AI；沒設定金鑰時顯示說明
    if (!process.env.GEMINI_API_KEY) return helpMessage();
    const answer = await chatWithAI(event.source.userId, text);
    if (answer) return textMessage(answer);
    return CARE_KEYWORDS.some((word) => text.includes(word)) ? textMessage(CARE) : busyMessage();
  }

  try {
    return forecastMessage(await getForecast(city));
  } catch (err) {
    console.error('查詢天氣失敗：', err.message);
    return errorMessage();
  }
}
