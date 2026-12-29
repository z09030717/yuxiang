// 負責：用 Gemini 產生聊天回覆（個性請到 texts.js 的 PERSONA 修改）
import { PERSONA } from './texts.js';

// 依序嘗試，前面的模型失敗時才用下一個
const MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'];
const API_URL = 'https://generativelanguage.googleapis.com/v1beta/models';
const TIMEOUT_MS = 20_000;
const DAILY_LIMIT = 100; // 每個人每天最多聊幾句，避免免費額度被用完
const MAX_INPUT = 500; // 太長的訊息只取前面這些字
const HISTORY_SIZE = 12; // 記住最近幾則訊息（對方和十三姨各算一則）
const HISTORY_MS = 30 * 60 * 1000; // 超過 30 分鐘沒聊就忘記

// 只存在記憶體裡，程式重新啟動或 Render 休眠後會清空
const users = new Map();

function getUser(userId) {
  const now = Date.now();
  const today = new Date(now + 8 * 60 * 60 * 1000).toISOString().slice(0, 10); // 臺灣日期
  for (const [id, user] of users) if (user.day !== today) users.delete(id);

  const user = users.get(userId) ?? { day: today, count: 0, history: [], time: now };
  if (now - user.time > HISTORY_MS) user.history = [];
  user.time = now;
  users.set(userId, user);
  return user;
}

// LINE 不支援 Markdown，把殘留的符號換成純文字
export function toPlainText(text) {
  return text
    .replace(/^#{1,6}\s*(.+)$/gm, '【$1】')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/^\s*[*-]\s+/gm, '・')
    .replace(/【【(.+?)】】/g, '【$1】')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

async function askGemini(model, contents) {
  const res = await fetch(`${API_URL}/${model}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY },
    signal: AbortSignal.timeout(TIMEOUT_MS),
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: PERSONA }] },
      contents,
      // 回答前先思考，內容會比較準確（思考也會用到 token，所以上限要大一點）
      generationConfig: { maxOutputTokens: 5000, thinkingConfig: { thinkingLevel: 'medium' } },
      safetySettings: [
        { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_MEDIUM_AND_ABOVE' },
        { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_MEDIUM_AND_ABOVE' },
        { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_MEDIUM_AND_ABOVE' },
        // 一般的玩笑很容易被當成騷擾，所以只擋嚴重的
        { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_ONLY_HIGH' },
      ],
    }),
  });
  if (!res.ok) throw new Error(`Gemini 回應錯誤：${res.status}`);
  const data = await res.json();
  const text = data.candidates?.[0]?.content?.parts?.map((part) => part.text ?? '').join('').trim();
  if (!text) throw new Error('Gemini 沒有回覆內容（可能被安全機制擋下）');
  return toPlainText(text).slice(0, 4500); // LINE 一則訊息最多 5000 字
}

// 回傳 AI 的回覆文字；沒設定金鑰、超過次數或失敗時回傳 null
export async function chatWithAI(userId, message) {
  if (!process.env.GEMINI_API_KEY || !userId) return null;
  const user = getUser(userId);
  if (user.count >= DAILY_LIMIT) return null;
  user.count += 1;

  const question = { role: 'user', parts: [{ text: message.slice(0, MAX_INPUT) }] };
  for (const model of MODELS) {
    try {
      const answer = await askGemini(model, [...user.history, question]);
      user.history.push(question, { role: 'model', parts: [{ text: answer }] });
      user.history = user.history.slice(-HISTORY_SIZE);
      return answer;
    } catch (err) {
      console.error(`AI 聊天失敗（${model}）：`, err.message);
    }
  }
  return null;
}
