// 負責：取得台股大盤每日收盤（臺灣證券交易所的開放資料，不用金鑰，最新到前一個交易日）
// 盤中的即時報價證交所不開放程式下載和轉傳，所以卡片上放一個按鈕讓人直接去看
const DAILY_URL = 'https://openapi.twse.com.tw/v1/exchangeReport/FMTQIK';
const SHOW_DAYS = 5; // 卡片顯示最近幾個交易日
const CACHE_MS = 10 * 60 * 1000;

// 民國日期 1151228 → 2026-12-28
const toDate = (text) => `${Number(text.slice(0, -4)) + 1911}-${text.slice(-4, -2)}-${text.slice(-2)}`;

// 新的日子排前面；percent 是漲跌幅，money 是成交金額（元）
export function parseStock(rows) {
  const days = rows
    .map(({ Date: date, TAIEX, Change, TradeValue }) => {
      const [index, change, money] = [Number(TAIEX), Number(Change), Number(TradeValue)];
      return { date: toDate(date), index, change, percent: (change / (index - change)) * 100, money };
    })
    .filter(({ date, index, percent, money }) => /^\d{4}-\d\d-\d\d$/.test(date) && index > 0 && Number.isFinite(percent) && money > 0)
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, SHOW_DAYS);
  if (days.length === 0) throw new Error('沒有取得大盤資料');
  return days;
}

let saved = { expires: 0, days: null };

export async function getStock() {
  if (Date.now() > saved.expires) {
    const res = await fetch(DAILY_URL, { signal: AbortSignal.timeout(8_000) });
    if (!res.ok) throw new Error(`證交所回應 ${res.status}`);
    saved = { expires: Date.now() + CACHE_MS, days: parseStock(await res.json()) };
  }
  return saved.days;
}
