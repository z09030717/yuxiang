// 負責：取得台股大盤，今天的消息來自中央社財經新聞，前幾天的收盤來自證交所開放資料（都不用金鑰）
// 證交所的開放資料要隔天清晨才有，所以今天的收盤先用中央社下午 2 點左右發布的快訊
import { getHistory, MARKET } from './history.js';
import { parseFeed } from './news.js';

const DAILY_URL = 'https://openapi.twse.com.tw/v1/exchangeReport/FMTQIK';
const NEWS_URL = 'https://feeds.feedburner.com/rsscna/finance';
const BACKUP_MS = 1_500; // 證交所超過這麼久沒回應，就同時問備援
const SHOW_DAYS = 5; // 卡片顯示最近幾個交易日
const MINUTE = 60 * 1000;

const taiwanDate = (time) => new Date(time + 8 * 60 * MINUTE).toISOString().slice(0, 10);
// 民國日期 1151228 → 2026-12-28
export const toDate = (text) => `${Number(text.slice(0, -4)) + 1911}-${text.slice(-4, -2)}-${text.slice(-2)}`;
const toDay = (date, index, change, money) => ({ date, index, change, percent: (change / (index - change)) * 100, money });

// 證交所每日收盤，新的日子排前面；percent 是漲跌幅，money 是成交金額（元）
export function parseStock(rows) {
  const days = rows
    .map(({ Date: date, TAIEX, Change, TradeValue }) => toDay(toDate(date), Number(TAIEX), Number(Change), Number(TradeValue)))
    .filter(({ date, index, percent, money }) => /^\d{4}-\d\d-\d\d$/.test(date) && index > 0 && Number.isFinite(percent) && money > 0)
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, SHOW_DAYS);
  if (days.length === 0) throw new Error('沒有取得大盤資料');
  return days;
}

// 中央社收盤快訊，例如「收盤跌169.68點，為37870.34點，跌幅0.45%，成交金額新台幣5283.6億元」；不是收盤快訊時回傳 null
export function parseClose({ content, time }) {
  const text = content.replace(/,/g, '');
  const match = /收盤(漲|跌)([\d.]+)點，(?:加權股價指數)?為([\d.]+)點/.exec(text);
  const money = /成交金額新台幣([\d.]+)億/.exec(text);
  if (!match || !money) return null;
  return toDay(taiwanDate(time), Number(match[3]), Number(match[2]) * (match[1] === '跌' ? -1 : 1), Number(money[1]) * 1e8);
}

// 證交所連不上時的備援：FinMind 的大盤每日收盤
async function getBackupDays() {
  const days = (await getHistory(MARKET)).slice(-SHOW_DAYS).reverse();
  return days.map(({ date, price, change, money }) => toDay(date, price, change, money));
}

export async function download(url, timeout = 8_000, headers = {}) {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(timeout) });
  if (!res.ok) throw new Error(`台股資料回應 ${res.status}`);
  return res;
}

let reports = []; // 今天的台股新聞；中央社只列最新 20 則，所以看過的要留著

async function updateReports() {
  const items = parseFeed(await (await download(NEWS_URL)).text());
  const urls = new Set();
  reports = [...items, ...reports]
    .filter(({ title, url, time }) => title.startsWith('台股') && taiwanDate(time) === taiwanDate(Date.now()) && !urls.has(url) && urls.add(url))
    .sort((a, b) => b.time - a.time);
}

let lastClose = null; // 最近一次的收盤快訊，證交所還沒更新前先用它
let saved = { expires: 0, stock: null };

// days 是最近幾天的收盤；report 是今天還沒收盤時最新的一則消息 { title, content, time }，沒有就是 null
export async function getStock() {
  return Date.now() < saved.expires ? saved.stock : updateStock();
}

const failed = (err) => console.error('台股資料失敗：', err.message);

// 證交所失敗或太慢時改用備援，誰先成功就用誰
function getDays() {
  const main = download(DAILY_URL).then((res) => res.json()).then(parseStock);
  const backup = new Promise((resolve, reject) => {
    const start = () => getBackupDays().then(resolve, reject);
    const timer = setTimeout(start, BACKUP_MS);
    main.then(() => clearTimeout(timer), (err) => {
      clearTimeout(timer);
      failed(err);
      start();
    });
  });
  return Promise.any([main, backup]);
}

let updating = null; // 同時有很多人問也只抓一次

function updateStock() {
  updating ??= loadStock().finally(() => { updating = null; });
  return updating;
}

async function loadStock() {
  const [days = []] = await Promise.all([
    getDays().catch(failed),
    updateReports().catch(failed),
  ]);
  const today = taiwanDate(Date.now());
  const news = reports.filter(({ time }) => taiwanDate(time) === today);
  lastClose = news.map(parseClose).find(Boolean) ?? lastClose;
  if (lastClose && lastClose.date > (days[0]?.date ?? '')) days.unshift(lastClose);
  const report = days[0]?.date === today ? null : news[0] ?? null;
  if (days.length === 0) throw new Error('沒有取得大盤資料');
  saved = { expires: Date.now() + 5 * MINUTE, stock: { days: days.slice(0, SHOW_DAYS), report } };
  return saved.stock;
}

// 每 3 分鐘先抓好，打開台股時就不用等，也不會漏掉下午的收盤快訊
export function keepStockFresh() {
  const update = () => updateStock().catch((err) => console.error('台股更新失敗：', err.message));
  update();
  setInterval(update, 3 * MINUTE).unref();
}
