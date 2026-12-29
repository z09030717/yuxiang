// 負責：用 Tavily 上網搜尋（免費方案每月 1,000 次）
const API_URL = 'https://api.tavily.com/search';
const USER_DAILY_LIMIT = 20; // 每個人每天最多查幾次
const TOTAL_DAILY_LIMIT = 60; // 全部的人每天合計最多查幾次
const CACHE_MS = 60 * 60 * 1000; // 同樣的搜尋一小時內不重查

// 不採用社群貼文和轉載網站，避免把網友的說法當成事實；想排除別的網站就加在這裡
const EXCLUDE_DOMAINS = [
  'threads.com', 'threads.net', 'facebook.com', 'instagram.com', 'x.com', 'twitter.com',
  'tiktok.com', 'youtube.com', 'ptt.cc', 'dcard.tw', '163.com', 'sohu.com', 'baidu.com', 'probe.tw',
];

// 只存在記憶體裡，程式重新啟動後會重新計算
const cache = new Map();
let usage = { day: '', total: 0, users: new Map() };

function todayUsage() {
  const day = new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10); // 臺灣日期
  if (usage.day !== day) usage = { day, total: 0, users: new Map() };
  return usage;
}

export function canSearch(userId) {
  const { total, users } = todayUsage();
  return (
    Boolean(process.env.TAVILY_API_KEY) &&
    total < TOTAL_DAILY_LIMIT &&
    (users.get(userId) ?? 0) < USER_DAILY_LIMIT
  );
}

// 回傳 [{ title, url, content }]
export async function searchWeb(userId, query) {
  const now = Date.now();
  for (const [key, saved] of cache) if (now - saved.time > CACHE_MS) cache.delete(key);
  if (cache.has(query)) return cache.get(query).results;

  const today = todayUsage();
  today.total += 1;
  today.users.set(userId, (today.users.get(userId) ?? 0) + 1);

  const res = await fetch(API_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${process.env.TAVILY_API_KEY}`,
    },
    signal: AbortSignal.timeout(8_000),
    body: JSON.stringify({
      query,
      search_depth: 'basic',
      max_results: 8,
      exclude_domains: EXCLUDE_DOMAINS,
      // 問今天的新聞時，只找最近一天的臺灣網站
      ...(/(今天|今日).*新聞/.test(query) && { time_range: 'day', country: 'taiwan' }),
    }),
  });
  if (!res.ok) throw new Error(`Tavily 回應錯誤：${res.status}`);

  const data = await res.json();
  const results = (data.results ?? [])
    .filter(({ url }) => /^https?:\/\//.test(url))
    .map(({ title, url, content }) => ({ title, url, content: (content ?? '').slice(0, 1500) }));
  cache.set(query, { time: now, results });
  return results;
}
