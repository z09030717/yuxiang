// 負責：用 TMDB 查中文片名、分類和劇情簡介（免費，要在 .env 和 Render 設定 TMDB_API_KEY；沒設定就跳過）
const API_URL = 'https://api.themoviedb.org/3';
const HOUR = 60 * 60 * 1000;
const MAX_REQUESTS = 6; // 同時最多查幾部

// TMDB 的分類編號；影集的「動作冒險」「科幻奇幻」拆成和電影一樣的名稱，才能一起篩選
const GENRES = {
  28: ['動作'], 12: ['冒險'], 16: ['動畫'], 35: ['喜劇'], 80: ['犯罪'], 99: ['紀錄片'], 18: ['劇情'], 10751: ['家庭'],
  14: ['奇幻'], 36: ['歷史'], 27: ['恐怖'], 10402: ['音樂'], 9648: ['懸疑'], 10749: ['愛情'], 878: ['科幻'], 53: ['驚悚'],
  10752: ['戰爭'], 37: ['西部'], 10759: ['動作', '冒險'], 10762: ['兒童'], 10764: ['實境'], 10765: ['科幻', '奇幻'],
  10767: ['脫口秀'], 10768: ['戰爭'],
};

const NOT_FOUND = { name: '', overview: '', genres: [] };
const saved = new Map(); // 查過的片保留一天，查詢失敗的 10 分鐘後再試

async function callTmdb(path, params) {
  const key = process.env.TMDB_API_KEY;
  const isShortKey = /^[0-9a-f]{32}$/i.test(key); // TMDB 有兩種金鑰，兩種都可以用
  const query = new URLSearchParams({ ...params, ...(isShortKey && { api_key: key }) });
  const res = await fetch(`${API_URL}${path}?${query}`, {
    headers: isShortKey ? {} : { Authorization: `Bearer ${key}` },
    signal: AbortSignal.timeout(6_000),
  });
  if (!res.ok) throw new Error(`TMDB 回應 ${res.status}`);
  return res.json();
}

// 比對片名時忽略大小寫、空格、標點，以及「劇場版」「(重映版)」這類附註
export const plainTitle = (title) =>
  title.normalize('NFKC').toLowerCase().replace(/\([^)]*\)|劇場版|電影版/g, '').replace(/[^\p{L}\p{N}]/gu, '');

const searchText = (title) => title.normalize('NFKC').replace(/\([^)]*\)|劇場版|電影版|[《》]/g, ' ').replace(/\s+/g, ' ').trim();
// 沒有中文翻譯時，TMDB 會給日文或韓文原名，這種就不用
const isChinese = (title) => /\p{Script=Han}/u.test(title) && !/[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(title);

const namesOf = (item) => [item.title, item.name, item.original_title, item.original_name].filter(Boolean);
const yearOf = (item) => Number((item.release_date ?? item.first_air_date ?? '').slice(0, 4));

async function lookUp(type, title, { language, date }) {
  const { results } = await callTmdb(`/search/${type}`, { query: searchText(title), language });
  const same = results.filter((item) => namesOf(item).some((name) => plainTitle(name) === plainTitle(title)));
  const year = Number(date?.slice(0, 4));
  // 片名完全相同才算；同名的片選最熱門的。知道上映日時，年份接近的第一筆也可以
  const near = (item) => Math.abs(yearOf(item) - year) <= 1;
  const byPopularity = same.sort((a, b) => b.popularity - a.popularity);
  const match = (year ? byPopularity.find(near) ?? results.find(near) : null) ?? byPopularity[0];
  if (!match) return NOT_FOUND;

  let name = match.title ?? match.name;
  let { overview } = match;
  if (language !== 'zh-TW') {
    const detail = await callTmdb(`/${type}/${match.id}`, { language: 'zh-TW' });
    name = detail.title ?? detail.name ?? '';
    overview = detail.overview;
  }
  return {
    name: isChinese(name) ? name : '',
    overview: isChinese(overview ?? '') ? overview : '',
    genres: [...new Set((match.genre_ids ?? []).flatMap((id) => GENRES[id] ?? []))],
  };
}

function find(type, title, options) {
  const key = `${type}/${title}`;
  if (!(Date.now() < saved.get(key)?.expires)) {
    const entry = { expires: Date.now() + 24 * HOUR };
    entry.request = lookUp(type, title, options).catch((err) => {
      console.error(`查詢「${title}」失敗：`, err.message);
      entry.expires = Date.now() + HOUR / 6;
      return NOT_FOUND;
    });
    saved.set(key, entry);
  }
  return saved.get(key).request;
}

// 幫清單的每部片加上中文片名 name、簡介 overview 和分類 genres；type 是 movie 或 tv
export async function addDetails(type, list, language) {
  if (!process.env.TMDB_API_KEY) return list;
  const result = [];
  let next = 0;
  const worker = async () => {
    while (next < list.length) {
      const i = next;
      next += 1;
      result[i] = { ...list[i], ...(await find(type, list[i].title, { language, date: list[i].date })) };
    }
  };
  await Promise.all(Array.from({ length: MAX_REQUESTS }, worker));
  return result;
}
