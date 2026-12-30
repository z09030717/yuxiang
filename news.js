// 負責：從中央社即時新聞挑出今天的重大新聞（挑選規則請到 texts.js 的 NEWS_RULE 修改）
import { askJson } from './ai.js';
import { NEWS_DETAIL_RULE, NEWS_RULE } from './texts.js';

// 中央社公開的即時新聞：政治、社會、生活、地方、國際、兩岸（沒有抓財經、娛樂和體育）
const FEEDS = ['politics', 'social', 'lifehealth', 'local', 'intworld', 'mainland'];
const feedUrl = (name) => `https://feeds.feedburner.com/rsscna/${name}`;
// Google 新聞首頁的標題，只用來讓 AI 知道現在大家在關注什麼
const HOT_URL = 'https://news.google.com/rss?hl=zh-TW&gl=TW&ceid=TW:zh-Hant';
const DAY = 24 * 60 * 60 * 1000;
const CACHE_MS = 20 * 60 * 1000; // 挑好的新聞 20 分鐘內大家共用，不用每次問 AI
const MAX_NEWS = 32; // 一次請 AI 挑幾則起來放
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

const articles = new Map(); // 網址 → 新聞，給上拉視窗顯示開頭那一段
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

function remember(feeds) {
  fetchedAt = Date.now();
  for (const [url, { time }] of articles) if (time < Date.now() - 3 * DAY) articles.delete(url);
  for (const item of feeds.flat()) if (item.title && item.time) articles.set(item.url, { ...item, detail: articles.get(item.url)?.detail });
}

// 上拉視窗的新聞：{ title, content, time }，找不到時回傳 null
export async function getArticle(url) {
  // 程式重新啟動後會忘記，要重新抓；5 分鐘內不重複抓
  if (!articles.has(url) && Date.now() > fetchedAt + 5 * 60 * 1000) remember(await fetchFeeds(FEEDS.map(feedUrl)));
  const article = articles.get(url);
  if (!article) return null;
  const { title, content, time } = article;
  return { title, content: content.replace(/<[^>]+>/g, '').trim(), time };
}

const DETAIL_SCHEMA = {
  type: 'ARRAY',
  items: {
    type: 'OBJECT',
    properties: { title: { type: 'STRING' }, text: { type: 'STRING' } },
    required: ['title', 'text'],
  },
};

// 從中央社的網頁取出內文，去掉太短的（編輯署名、宣傳文字）
export function parseBody(html) {
  const [, body = ''] = html.split('class="paragraph"');
  return [...body.matchAll(/<p>([\s\S]*?)<\/p>/g)]
    .map(([, text]) => text.replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&(lt|gt|quot|#39|apos|amp);/g, (entity) => ENTITIES[entity]).trim())
    .filter((text) => text.length > 30)
    .join('\n');
}

async function writeDetail({ title, content, url }) {
  const res = await fetch(url, { signal: AbortSignal.timeout(8_000) });
  if (!res.ok) throw new Error(`中央社網頁回應 ${res.status}`);
  const body = parseBody(await res.text());
  if (body.length < content.length + 80) return []; // 原文就只有開頭那一段，沒有更多可以整理
  const parts = await askJson(NEWS_DETAIL_RULE, `【標題】${title}\n【讀者已經看過的開頭】${content}\n【新聞原文】\n${body.slice(0, 6000)}`, DETAIL_SCHEMA);
  return parts.map((part) => ({ title: part.title.trim(), text: part.text.trim() })).filter(({ text }) => text);
}

// 上拉視窗的詳細內容：AI 讀完原文後用自己的話整理，[{ title, text }]；同一則大家共用，只問一次 AI
export async function getDetail(url) {
  if (!(await getArticle(url))) return null;
  const article = articles.get(url);
  article.detail ??= writeDetail(article);
  article.detail.catch(() => { article.detail = null; }); // 失敗時下次重新整理
  return article.detail;
}

async function pickNews() {
  const [hot, ...feeds] = await fetchFeeds([HOT_URL, ...FEEDS.map(feedUrl)]);
  remember(feeds);
  const urls = new Set();
  const list = feeds.flat().filter(({ title, url, time }) => {
    // 同一則新聞可能出現在兩個分類
    if (!title || !url.startsWith('https://') || !(time > Date.now() - DAY) || urls.has(url)) return false;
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
    .map(({ id, summary }) => ({ title: list[id].title, url: list[id].url, summary: summary.trim().slice(0, 80) }));
  if (news.length === 0) throw new Error('AI 沒有挑出新聞');
  return { news, time: Date.now() };
}

let saved = { expires: 0, request: null };

function getPool() {
  if (Date.now() > saved.expires) {
    const current = { expires: Date.now() + CACHE_MS, request: pickNews() };
    saved = current;
    current.request.catch(() => { current.expires = 0; }); // 失敗時下次重新抓
  }
  return saved.request;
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
