// 負責：記住每個人現在使用哪個功能（查天氣或 AI 問答）
// 切換時會幫對方換上該功能的圖文選單；程式重新啟動後，從對方的選單就能知道是哪個功能
import { LineBotClient } from '@line/bot-sdk';

export const WEATHER = 'weather';
export const AI = 'ai';
export const MENU_NAMES = { [WEATHER]: '十三姨選單', [AI]: '十三姨選單-AI' };

const modes = new Map();

function getClient() {
  const channelAccessToken = process.env.LINE_CHANNEL_ACCESS_TOKEN;
  return channelAccessToken ? LineBotClient.fromChannelAccessToken({ channelAccessToken }) : null;
}

async function findAiMenuId(client) {
  const { richmenus } = await client.getRichMenuList();
  return richmenus.find(({ name }) => name === MENU_NAMES[AI])?.richMenuId;
}

export async function getMode(userId) {
  if (modes.has(userId)) return modes.get(userId);
  let mode = WEATHER;
  const client = getClient();
  if (client && userId) {
    try {
      const { richMenuId } = await client.getRichMenuIdOfUser(userId);
      if (richMenuId === (await findAiMenuId(client))) mode = AI;
    } catch {
      // 沒有個人選單（LINE 會回應 404），代表使用預設的查天氣
    }
  }
  modes.set(userId, mode);
  return mode;
}

export async function setMode(userId, mode) {
  modes.set(userId, mode);
  const client = getClient();
  if (!client || !userId) return;
  try {
    if (mode === WEATHER) {
      await client.unlinkRichMenuIdFromUser(userId); // 換回預設選單
    } else {
      const menuId = await findAiMenuId(client);
      if (menuId) await client.linkRichMenuIdToUser(userId, menuId);
    }
  } catch (err) {
    console.error('切換選單失敗：', err.message); // 選單沒換成功，功能還是會切換
  }
}
