// 負責：依照收到的事件決定要回覆什麼
import { findCity, getForecast } from './weather.js';
import { forecastMessage, helpMessage, textMessage } from './messages.js';

// 回傳要回覆的訊息；不需要回覆時回傳 null
export async function createReply(event) {
  if (event.type === 'follow' || event.type === 'join') return helpMessage();
  if (event.type !== 'message' || event.message.type !== 'text') return null;

  const city = findCity(event.message.text);
  if (!city) {
    // 在群組裡聊天時不要每句話都回覆，只有一對一聊天才顯示說明
    return event.source.type === 'user' ? helpMessage() : null;
  }

  try {
    return forecastMessage(await getForecast(city));
  } catch (err) {
    console.error('查詢天氣失敗：', err.message);
    return textMessage('抱歉，目前無法取得天氣資料，請稍後再試 🙏');
  }
}
