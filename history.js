// 負責：取得個股和大盤最近一年的每日收盤，用來畫曲線圖（資料來自 FinMind，不用金鑰也能用，每小時最多 300 次；設定 FINMIND_TOKEN 後是 600 次）
// FinMind 免費版只能用在非商業用途，畫面上要標示來源；平日約 17:30 更新當天收盤，比證交所的開放資料早
import { download } from './stock.js';

const API_URL = 'https://api.finmindtrade.com/api/v4/data';
export const MARKET = 'TAIEX'; // 大盤（加權指數）的代號
const MINUTE = 60 * 1000;
const login = () => (process.env.FINMIND_TOKEN ? { Authorization: `Bearer ${process.env.FINMIND_TOKEN}` } : {});
const DAY = 24 * 60 * MINUTE;

// 舊的日子排前面；盤中的大盤還沒有成交金額，不算收盤，要去掉
export function parseHistory({ data }) {
  const days = data
    .filter((row) => /^\d{4}-\d\d-\d\d$/.test(row.date) && row.close > 0 && row.Trading_money > 0)
    .map((row) => ({ date: row.date, price: row.close, change: row.spread, open: row.open, high: row.max, low: row.min, volume: row.Trading_Volume, money: row.Trading_money }))
    .sort((a, b) => a.date.localeCompare(b.date));
  if (days.length === 0) throw new Error('沒有歷史股價');
  return days;
}

const saved = new Map(); // 每檔留 30 分鐘，失敗的 1 分鐘後再試

export function getHistory(code) {
  const now = Date.now();
  for (const [key, { expires }] of saved) if (now > expires) saved.delete(key);
  if (!saved.has(code)) {
    const query = new URLSearchParams({ dataset: 'TaiwanStockPrice', data_id: code, start_date: new Date(now - 366 * DAY).toISOString().slice(0, 10) });
    const entry = { expires: now + 30 * MINUTE };
    entry.request = download(`${API_URL}?${query}`, 6_000, login()).then((res) => res.json()).then(parseHistory);
    entry.request.catch(() => { entry.expires = Date.now() + MINUTE; });
    saved.set(code, entry);
  }
  return saved.get(code).request;
}

// ===== 大盤的每分鐘、每小時 =====
// 免費資料只有大盤（每 5 秒一筆），個股的分鐘資料要付費；FinMind 也不能拿來顯示即時資料，所以當天的收盤後才拿
const HOURS = ['10:00', '11:00', '12:00', '13:00', '13:30'];
const HOUR_DAYS = 10; // 每小時的圖要看幾個交易日

// 一天的資料整理成：before 前一天收盤、minutes 每分鐘最後一筆、hours 每個整點；還沒收盤或沒開盤時回傳 null
export function parseIntraday({ data }) {
  const rows = data.filter((row) => row.TAIEX > 0).sort((a, b) => a.date.localeCompare(b.date));
  if (rows.length === 0 || rows.at(-1).date.slice(11) < '13:30:00') return null;
  const [first, ...trades] = rows; // 09:00:00 那一筆是前一天的收盤
  const minutes = [...new Map(trades.map(({ date, TAIEX }) => [date.slice(0, 16), TAIEX]))];
  const day = first.date.slice(0, 10);
  const hours = HOURS.map((time) => [`${day} ${time}`, trades.findLast(({ date }) => date.slice(11) <= `${time}:00`)?.TAIEX]).filter(([, value]) => value);
  return { before: first.TAIEX, minutes, hours };
}

const intradays = new Map(); // 收盤後的資料不會再變，每天只要下載一次

async function getIntradayOf(day) {
  if (!intradays.has(day)) {
    const query = new URLSearchParams({ dataset: 'TaiwanVariousIndicators5Seconds', start_date: day });
    const result = parseIntraday(await download(`${API_URL}?${query}`, 8_000, login()).then((res) => res.json()));
    if (!result) return null;
    intradays.set(day, result);
  }
  return intradays.get(day);
}

async function loadIntraday() {
  const days = (await getHistory(MARKET)).slice(-HOUR_DAYS).map(({ date }) => date);
  const now = new Date(Date.now() + 8 * 60 * MINUTE).toISOString(); // 台灣時間
  const today = now.slice(0, 10);
  if (now.slice(11, 16) >= '14:00' && !days.includes(today)) days.push(today);
  const wanted = days.slice(-HOUR_DAYS);
  for (const day of intradays.keys()) if (day < wanted[0]) intradays.delete(day);
  const results = (await Promise.all(wanted.map((day) => getIntradayOf(day).catch((err) => console.error('大盤盤中資料失敗：', day, err.message))))).filter(Boolean);
  if (results.length === 0) throw new Error('沒有大盤盤中資料');
  const { before, minutes } = results.at(-1);
  return { before, minutes, hours: results.flatMap(({ hours }) => hours) };
}

let intraday = { expires: 0 }; // 留 5 分鐘，失敗的 1 分鐘後再試

export function getIntraday() {
  if (Date.now() > intraday.expires) {
    const entry = { expires: Date.now() + 5 * MINUTE, request: loadIntraday() };
    entry.request.catch(() => { entry.expires = Date.now() + MINUTE; });
    intraday = entry;
  }
  return intraday.request;
}

// 歷史資料比較新時（例如傍晚已經有今天的收盤），換成新的價格；本益比那些還是舊的，就不顯示
export function withLatest(quote, days) {
  const last = days.at(-1);
  if (last.date <= quote.date) return quote;
  return { ...quote, ...last, percent: (last.change / (last.price - last.change)) * 100, pe: null, dividend: null, pb: null };
}

// 抓不到歷史資料時，直接用原本的
export const refreshQuote = (quote) =>
  getHistory(quote.code).then((days) => withLatest(quote, days)).catch((err) => {
    console.error('歷史股價失敗：', err.message);
    return quote;
  });
