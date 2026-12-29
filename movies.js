// 負責：取得 Netflix 台灣每週排行，和電影院票房排行（兩個都會自動更新，不用金鑰；中文片名和分類來自 tmdb.js）
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { addDetails } from './tmdb.js';

// Netflix 官方提供下載的每週排行，檔案約 34 MB，所以每週只抓一次
const NETFLIX_URL = 'https://www.netflix.com/tudum/top10/data/all-weeks-countries.tsv';
// 國家電影及視聽文化中心的全國電影票房統計（政府開放資料），每週更新
const CINEMA_URL = 'https://boxofficetw.tfai.org.tw/OpenData/statistic/since2016';
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const RECENT_DAYS = 60; // 票房排行只算最近幾天內上映的電影
const NETFLIX_SIZE = 50; // Netflix 電影、影集各顯示幾部
const CINEMA_SIZE = 30; // 電影院顯示幾部

// Netflix 每週只公布前 10 名，所以 11 名以後用前幾週上過榜的片補到 50 部（week 是上榜的那一週，place 是當週名次）
function buildChart(rows) {
  const titles = new Set();
  return rows
    .toSorted((a, b) => b.week.localeCompare(a.week) || a.place - b.place)
    .filter(({ title }) => !titles.has(title) && titles.add(title)) // 同一部片只留最近一次
    .slice(0, NETFLIX_SIZE)
    .map((item, i) => ({ rank: i + 1, ...item }));
}

// 從檔案裡找出台灣的排行；檔案照國家排好，同一個國家從最新一週往前排，湊滿 50 部就停
export async function parseNetflix(chunks) {
  const decoder = new TextDecoder();
  const rows = { films: [], shows: [] };
  let week = '';
  let columns;
  let rest = '';
  const read = (line) => {
    const cells = line.replace(/\r$/, '').split('\t');
    if (!columns) {
      columns = cells;
      return false;
    }
    const item = Object.fromEntries(columns.map((name, i) => [name, cells[i]]));
    if (item.country_iso2 !== 'TW') return week !== '';
    if (item.week !== week) {
      if (Object.values(rows).every((list) => new Set(list.map(({ title }) => title)).size >= NETFLIX_SIZE)) return true;
      week = item.week;
    }
    const season = /: (Season|Part) (\d+)$/.exec(item.season_title);
    (item.category === 'TV' ? rows.shows : rows.films).push({
      week: item.week,
      place: Number(item.weekly_rank),
      title: item.show_title,
      season: season ? `第 ${season[2]} ${season[1] === 'Season' ? '季' : '部'}` : '',
      weeks: Number(item.cumulative_weeks_in_top_10),
    });
    return false;
  };
  const finish = () => {
    const [films, shows] = [buildChart(rows.films), buildChart(rows.shows)];
    if (!films.length || !shows.length || !/^\d{4}-\d{2}-\d{2}$/.test(films[0].week)) {
      throw new Error('Netflix 排行的格式和預期不同');
    }
    return { week: films[0].week, films, shows };
  };
  for await (const chunk of chunks) {
    const lines = (rest + decoder.decode(chunk, { stream: true })).split('\n');
    rest = lines.pop();
    if (lines.some(read)) return finish();
  }
  if (rest) read(rest);
  return finish();
}

export async function downloadNetflix() {
  const res = await fetch(NETFLIX_URL, { signal: AbortSignal.timeout(5 * 60 * 1000) });
  if (!res.ok) throw new Error(`Netflix 回應 ${res.status}`);
  return parseNetflix(res.body);
}

// netflix.json 是上傳時附的排行，機器人剛啟動、還沒抓到新的之前先用它
let netflix = JSON.parse(readFileSync(join(import.meta.dirname, 'netflix.json'), 'utf8'));

// 排行算到星期日，隔週二左右公布，所以那週結束 9 天後才需要抓新的
export const netflixIsOld = (week, now = Date.now()) => now > Date.parse(week) + 9 * DAY;

async function updateNetflix() {
  if (!netflixIsOld(netflix.week)) return;
  try {
    netflix = await downloadNetflix();
    console.log(`Netflix 排行已更新到 ${netflix.week}`);
  } catch (err) {
    console.error('Netflix 排行更新失敗，先用舊的：', err.message);
  }
}

// 伺服器啟動時檢查一次，之後每 6 小時檢查一次有沒有新的一週
export function keepNetflixFresh() {
  updateNetflix().then(getMovies); // 先查好中文片名和分類，第一個人打開時就不用等
  setInterval(updateNetflix, 6 * HOUR).unref();
}

export function parseCinema({ End, List }) {
  const until = End.slice(0, 10);
  const since = new Date(Date.parse(until) - RECENT_DAYS * DAY).toISOString().slice(0, 10);
  const films = List.map((film) => ({
    title: film.Name, date: film.ReleaseDate?.slice(0, 10) ?? '', money: film.TotalAmounts,
    country: film.Country ?? '', company: film.Issue ?? '', theaters: film.TheaterCount, tickets: film.TotalTickets,
  }))
    .filter(({ title, date, money }) => title && date >= since && date <= until && money > 0)
    .sort((a, b) => b.money - a.money)
    .slice(0, CINEMA_SIZE);
  if (films.length === 0) throw new Error('沒有取得票房資料');
  return { until, films };
}

let cinema = { expires: 0, request: null };

async function downloadCinema() {
  const res = await fetch(CINEMA_URL, { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`票房資料回應 ${res.status}`);
  return parseCinema(await res.json());
}

function getCinema() {
  if (Date.now() > cinema.expires) {
    const request = downloadCinema();
    cinema = { expires: Date.now() + 6 * HOUR, request };
    request.catch(() => { cinema.expires = Date.now() + 10 * 60 * 1000; }); // 失敗時 10 分鐘後再試
  }
  return cinema.request;
}

export async function getMovies() {
  const box = await getCinema().catch((err) => console.error('票房排行失敗：', err.message));
  const [films, shows, inCinema] = await Promise.all([
    addDetails('movie', netflix.films, 'en-US'),
    addDetails('tv', netflix.shows, 'en-US'),
    addDetails('movie', box?.films ?? [], 'zh-TW'),
  ]);
  return { netflix: { ...netflix, films, shows }, cinema: box ? { ...box, films: inCinema } : null };
}
