// 負責：記住每個人現在使用哪個功能（查天氣、台鐵高鐵、發票對獎或 AI 問答）
// 切換時會幫對方換上該功能的圖文選單；程式重新啟動後，從對方的選單就能知道是哪個功能
import { LineBotClient } from '@line/bot-sdk';

export const WEATHER = 'weather';
export const RAIL = 'rail';
export const INVOICE = 'invoice';
export const AI = 'ai';
export const MENU_NAMES = {
  [WEATHER]: '十三姨選單',
  [RAIL]: '十三姨選單-火車',
  [INVOICE]: '十三姨選單-發票',
  [AI]: '十三姨選單-AI',
};

// 分頁按鈕用這個代號切換選單，LINE 切換後會用同一個代號通知機器人（只能用英文、數字、- 和 _）
export const menuAlias = (mode) => `menu-${mode}`;
export const modeOfAlias = (alias) => Object.keys(MENU_NAMES).find((mode) => menuAlias(mode) === alias);

const modes = new Map();

function getClient() {
  const channelAccessToken = process.env.LINE_CHANNEL_ACCESS_TOKEN;
  return channelAccessToken ? LineBotClient.fromChannelAccessToken({ channelAccessToken }) : null;
}

async function getMenus(client) {
  return (await client.getRichMenuList()).richmenus;
}

export async function getMode(userId) {
  if (modes.has(userId)) return modes.get(userId);
  let mode = WEATHER;
  const client = getClient();
  if (client && userId) {
    try {
      const { richMenuId } = await client.getRichMenuIdOfUser(userId);
      const menu = (await getMenus(client)).find((item) => item.richMenuId === richMenuId);
      mode = Object.keys(MENU_NAMES).find((key) => MENU_NAMES[key] === menu?.name) ?? WEATHER;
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
    const menus = await getMenus(client);
    if (modes.get(userId) !== mode) return; // 等待時又切到別的分頁了，不要把選單換回來
    if (mode === WEATHER) {
      await client.unlinkRichMenuIdFromUser(userId); // 換回預設選單
    } else {
      const menuId = menus.find(({ name }) => name === MENU_NAMES[mode])?.richMenuId;
      if (menuId) await client.linkRichMenuIdToUser(userId, menuId);
    }
  } catch (err) {
    console.error('切換選單失敗：', err.message); // 選單沒換成功，功能還是會切換
  }
}
