// 負責：從中央社即時新聞挑出今天的重大新聞（挑選規則請到 texts.js 的 NEWS_RULE 修改）
import { askJson } from './ai.js';
import { NEWS_RULE } from './texts.js';

// 中央社公開的即時新聞：政治、社會、生活、地方、國際、兩岸（沒有抓財經、娛樂和體育）
const FEEDS = ['politics', 'social', 'lifehealth', 'local', 'intworld', 'mainland'];
const feedUrl = (name) => `https://feeds.feedburner.com/rsscna/${name}`;
// Google 新聞首頁的標題，只用來讓 AI 知道現在大家在關注什麼
const HOT_URL = 'https://news.google.com/rss?hl=zh-TW&gl=TW&ceid=TW:zh-Hant';
const DAY = 24 * 60 * 60 * 1000;
const CACHE_MS = 20 * 60 * 1000; // 挑好的新聞 20 分鐘內大家共用，不用每次問 AI
const MAX_NEWS = 8;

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

async function pickNews() {
  const [hot, ...feeds] = await Promise.all(
    [HOT_URL, ...FEEDS.map(feedUrl)].map((url) =>
      fetchFeed(url).catch((err) => {
        console.error('新聞來源失敗：', err.message);
        return [];
      }),
    ),
  );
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

// 回傳 { news: [{ title, url, summary }], time }
export function getNews() {
  if (Date.now() > saved.expires) {
    const current = { expires: Date.now() + CACHE_MS, request: pickNews() };
    saved = current;
    current.request.catch(() => { current.expires = 0; }); // 失敗時下次重新抓
  }
  return saved.request;
}
