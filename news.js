// 負責：中央社即時新聞的分頁，以及由 AI 挑出的「重點」（挑選規則請到 texts.js 的 NEWS_RULE 修改）
import { askJson } from './ai.js';
import { digestNow, forgetDigests, getDigest, prepareDigests } from './digest.js';
import { NEWS_RULE } from './texts.js';

// 中央社公開的即時新聞，每個分頁用哪幾類；「重點」是 AI 從國內和國際挑的，沒有娛樂和財經
const TABS = {
  local: ['politics', 'social', 'lifehealth', 'local'],
  world: ['intworld', 'mainland'],
  fun: ['stars'],
  money: ['finance', 'technology'],
};
const PICK_TABS = ['local', 'world'];
const feedUrl = (name) => `https://feeds.feedburner.com/rsscna/${name}`;
// Google 新聞首頁的標題，只用來讓 AI 知道現在大家在關注什麼
const HOT_URL = 'https://news.google.com/rss?hl=zh-TW&gl=TW&ceid=TW:zh-Hant';
const DAY = 24 * 60 * 60 * 1000;
const REFRESH_MS = 30 * 60 * 1000; // 每 30 分鐘在背景重新挑一次（一天約 48 次 Gemini），大家共用
const MAX_AGE_MS = 3 * 60 * 60 * 1000; // 更新失敗時，3 小時內的先拿來用
const FEED_MS = 10 * 60 * 1000; // 每 10 分鐘抓一次各分頁的新聞（不會用到 AI）
const FRESH_FEED_MS = 60 * 1000; // 按「刷新」時，1 分鐘內抓過的就不再抓
const FRESH_PICK_MS = 10 * 60 * 1000; // 「重點」要用 AI，10 分鐘內挑過的就不再挑
const RETRY_MS = 60 * 1000; // 挑選失敗後，1 分鐘內不再問 AI，一直按「刷新」也不會浪費額度
const MAX_TAB = 100; // 每個分頁最多幾則
const MAX_NEWS = 40; // 一次請 AI 挑幾則起來放
const PAGE_SIZE = 8; // 每按一次給幾則

const ENTITIES = { '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&apos;': "'", '&amp;': '&' };

export function parseFeed(xml) {
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(([, item]) => {
    const read = (tag) =>
      (new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(item)?.[1] ?? '')
        .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
        .replace(/&(lt|gt|quot|#39|apos|amp);/g, (entity) => ENTITIES[entity])
        .trim();
    return {
      title: read('title').replace(/\s+/g, ' '),
      url: read('link'),
      time: Date.parse(read('pubDate')),
      content: read('description').replace(/^（中央社[^）]*）/, ''),
    };
  });
}

async function fetchFeed(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(8_000) });
  if (!res.ok) throw new Error(`新聞來源回應 ${res.status}`);
  return parseFeed(await res.text());
}

const SCHEMA = {
  type: 'ARRAY',
  items: {
    type: 'OBJECT',
    properties: { id: { type: 'INTEGER' }, summary: { type: 'STRING' } },
    required: ['id', 'summary'],
  },
};

const articles = new Map(); // 網址 → 新聞和它在哪些分頁，記 3 天，所以會比中央社一次給的 20 則多
let fetchedAt = 0;

const fetchFeeds = (urls) =>
  Promise.all(
    urls.map((url) =>
      fetchFeed(url).catch((err) => {
        console.error('新聞來源失敗：', err.message);
        return [];
      }),
    ),
  );

// 抓全部的分頁並記住，回傳 { 分頁: 新聞 }
async function fetchNews() {
  const tabs = Object.keys(TABS);
  const lists = await Promise.all(tabs.map((tab) => fetchFeeds(TABS[tab].map(feedUrl))));
  fetchedAt = Date.now();
  for (const [url, { time }] of articles) if (time < Date.now() - 3 * DAY) articles.delete(url);
  forgetDigests((url) => articles.has(url));
  const found = {};
  tabs.forEach((tab, i) => {
    found[tab] = lists[i].flat().filter(({ title, url, time }) => title && time && url.startsWith('https://'));
    for (const item of found[tab]) articles.set(item.url, { ...item, tabs: new Set(articles.get(item.url)?.tabs).add(tab) });
  });
  if (isKeeping) prepareDigests(digestOrder);
  return found;
}

const plainText = (html) => html.replace(/<[^>]+>/g, '').trim();

// 上拉視窗的分頁：新的在前面，摘要是內文的開頭；沒有這個分頁時回傳 null。isFresh 是按了「刷新」
export async function getNewsTab(tab, isFresh = false) {
  if (!Object.hasOwn(TABS, tab)) return null;
  const find = () => [...articles.values()].filter(({ tabs }) => tabs.has(tab));
  // 剛啟動還沒抓過，或是要最新的
  if (!find().length || (isFresh && Date.now() - fetchedAt > FRESH_FEED_MS)) await fetchNews();
  const news = find().sort((a, b) => b.time - a.time).slice(0, MAX_TAB).map(({ title, url, time, content }) => {
    const text = plainText(content);
    return { title, url, time, summary: text.length > 45 ? `${text.slice(0, 45)}…` : text };
  });
  if (!news.length) throw new Error('沒有取得新聞');
  return { news, time: fetchedAt };
}

// 先整理「重點」，再來每個分頁輪流從最新的開始；只整理列表上看得到的
function digestOrder() {
  const top = (pool?.news ?? []).map(({ url }) => articles.get(url)).filter(Boolean);
  const lists = Object.keys(TABS).map((tab) => [...articles.values()].filter(({ tabs }) => tabs.has(tab)).sort((a, b) => b.time - a.time).slice(0, MAX_TAB));
  return [...new Set([...top, ...Array.from({ length: MAX_TAB }, (_, i) => lists.map((list) => list[i])).flat().filter(Boolean)])];
}

const toArticle = ({ title, url, content, time }) => ({ title, content: plainText(content), time, digest: getDigest(url) });

// 上拉視窗的列表一次拿好幾則，點進去就不用等：{ 網址: 新聞 }，不認得的就沒有
export const getArticles = (urls) => Object.fromEntries(urls.filter((url) => articles.has(url)).map((url) => [url, toArticle(articles.get(url))]));

// 上拉視窗的新聞：{ title, content, time, digest }，找不到時回傳 null；content 是開頭那一段，digest 是 AI 整理的
// 還沒整理好時沒有 digest；isWaiting 是馬上整理這一則，好了才回傳
export async function getArticle(url, isWaiting = false) {
  // 程式重新啟動後會忘記，要重新抓；5 分鐘內不重複抓
  if (!articles.has(url) && Date.now() > fetchedAt + 5 * 60 * 1000) await fetchNews();
  const article = articles.get(url);
  if (!article) return null;
  if (isWaiting) await digestNow(article);
  return toArticle(article);
}

async function pickNews() {
  const [[hot], found] = await Promise.all([fetchFeeds([HOT_URL]), fetchNews()]);
  const urls = new Set();
  const list = PICK_TABS.flatMap((tab) => found[tab]).filter(({ url, time }) => {
    // 同一則新聞可能出現在兩個分類
    if (time < Date.now() - DAY || urls.has(url)) return false;
    return urls.add(url);
  });
  if (list.length === 0) throw new Error('沒有取得今天的新聞');

  const text = `【候選新聞】\n${list.map(({ title, content }, i) => `${i}. ${title}\n${content.slice(0, 200)}`).join('\n')}

【目前各媒體的熱門標題，只用來判斷大家在關注什麼】\n${hot.map(({ title }) => title).join('\n')}`;
  const picked = await askJson(NEWS_RULE, text, SCHEMA);
  const ids = new Set();
  const news = picked
    .filter(({ id }) => list[id] && !ids.has(id) && ids.add(id))
    .slice(0, MAX_NEWS)
    // 標題和連結用中央社的原文，只有一句話摘要是 AI 寫的
    .map(({ id, summary }) => ({ title: list[id].title, url: list[id].url, time: list[id].time, summary: summary.trim().slice(0, 80) }));
  if (news.length === 0) throw new Error('AI 沒有挑出新聞');
  return { news, time: Date.now() };
}

let pool = null; // 挑好的新聞 { news, time }
let request = null; // 正在挑的那一次，同時有很多人問也只挑一次

let failedAt = 0; // 上次挑選失敗的時間

function updatePool() {
  if (!request && Date.now() - failedAt < RETRY_MS) return Promise.reject(new Error('剛剛才失敗，稍後再試'));
  request ??= pickNews()
    .then((result) => (pool = result), (err) => {
      failedAt = Date.now();
      throw err;
    })
    .finally(() => { request = null; });
  return request;
}

// 有準備好的就直接給，不用等；比較舊的話同時在背景更新
async function getPool() {
  const age = pool ? Date.now() - pool.time : Infinity;
  if (age > MAX_AGE_MS) return updatePool();
  if (age > REFRESH_MS + 5 * 60 * 1000) updatePool().catch((err) => console.error('新聞更新失敗：', err.message));
  return pool;
}

// 按「刷新」時的「重點」：重新挑一次，失敗就給原本的
export async function getFreshNews() {
  if (!pool || Date.now() - pool.time > FRESH_PICK_MS) {
    await updatePool().catch((err) => console.error('新聞更新失敗：', err.message));
  }
  return getPool();
}

// 上拉視窗的「重點」：全部列出來；peekNewsList 是已經準備好的，沒有時是 null（不用等）
export { getPool as getNewsList };
export const peekNewsList = () => (pool && Date.now() - pool.time < MAX_AGE_MS ? pool : null);

let isKeeping = false;

// 啟動時先挑好，之後定時更新，按「今日新聞」時就不用等 AI；每次抓到新的新聞，就在背景整理全文
export function keepNewsFresh() {
  isKeeping = true;
  const update = () => updatePool().catch((err) => console.error('新聞更新失敗：', err.message));
  update();
  setInterval(update, REFRESH_MS).unref();
  setInterval(fetchNews, FEED_MS).unref(); // 每個來源失敗時會自己記錄，不會中斷
}

const seen = new Map(); // 每個人今天看過哪些，程式重新啟動後會重新計算

// 回傳這個人還沒看過的下一批：{ news: [{ no, title, url, summary }], time }；全部看完時 news 是空的
export async function getNews(userId) {
  const { news, time } = await getPool();
  const today = new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10); // 臺灣日期
  for (const [id, { day }] of seen) if (day !== today) seen.delete(id);
  const urls = seen.get(userId)?.urls ?? new Set();
  const page = news.filter(({ url }) => !urls.has(url)).slice(0, PAGE_SIZE);
  if (page.length === 0) {
    seen.delete(userId); // 下次從頭開始
    return { news: [], time };
  }
  const numbered = page.map((item, i) => ({ ...item, no: urls.size + i + 1 }));
  for (const { url } of page) urls.add(url);
  seen.set(userId, { day: today, urls });
  return { news: numbered, time };
}
