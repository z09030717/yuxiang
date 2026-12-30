// 負責：用股票名稱或代號查個股（上市、上櫃和 ETF）最近一個交易日的收盤
// 資料來自證交所和櫃買中心的開放資料，不用金鑰，今天的收盤要晚一點或隔天清晨才會更新
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { download, toDate } from './stock.js';
import { STOCK_NICKNAMES } from './texts.js';

const TWSE = 'https://openapi.twse.com.tw/v1/exchangeReport';
const TPEX = 'https://www.tpex.org.tw/openapi/v1';
// 專案裡存的一份收盤，證交所或櫃買中心連不上時用；更新：npm run stocks
export const STOCKS_FILE = join(import.meta.dirname, 'stocks.json');
const FIRST_WAIT_MS = 1_500;
const MAX_AGE_DAYS = 7; // 存的收盤超過幾天就只用名稱，不顯示舊價格
const MINUTE = 60 * 1000;

const toNumber = (text) => (/\d/.test(text ?? '') ? Number(text) : null); // 沒有成交時是空白或 ---，除權息日是「除息」
const isStock = (code) => /^(\d{4}|00[0-9A-Z]{2,4})$/.test(code); // 一般股票和 ETF，不含權證

// 兩邊的欄位名稱不同，整理成一樣的；change 是漲跌（除權息日沒有），volume 是股數，money 是成交金額（元）
export function parseQuotes(twse, tpex, ratios = []) {
  const ratioOf = new Map(ratios.map((item) => [item.Code ?? item.SecuritiesCompanyCode, item]));
  const rows = [
    ...twse.map((x) => ({ market: '上市', code: x.Code, name: x.Name, date: x.Date, price: x.ClosingPrice, change: x.Change, open: x.OpeningPrice, high: x.HighestPrice, low: x.LowestPrice, volume: x.TradeVolume, money: x.TradeValue })),
    ...tpex.map((x) => ({ market: '上櫃', code: x.SecuritiesCompanyCode, name: x.CompanyName, date: x.Date, price: x.Close, change: x.Change, open: x.Open, high: x.High, low: x.Low, volume: x.TradingShares, money: x.TransactionAmount })),
  ];
  return rows.filter(({ code, price }) => isStock(code) && toNumber(price)).map((row) => {
    const ratio = ratioOf.get(row.code);
    const quote = { market: row.market, code: row.code, name: row.name.trim(), date: toDate(row.date) };
    for (const key of ['price', 'change', 'open', 'high', 'low', 'volume', 'money']) quote[key] = toNumber(row[key]);
    quote.percent = quote.change === null ? null : (quote.change / (quote.price - quote.change)) * 100;
    quote.pe = toNumber(ratio?.PEratio ?? ratio?.PriceEarningRatio); // 本益比，虧損的公司沒有
    quote.dividend = toNumber(ratio?.DividendYield ?? ratio?.YieldRatio); // 殖利率 %
    quote.pb = toNumber(ratio?.PBratio ?? ratio?.PriceBookRatio); // 股價淨值比
    return quote;
  });
}

// stocks.json 為了省空間，keys 是欄位名稱，rows 每一列是一檔股票；太舊的價格留空白，查到那一檔時才補（refreshQuote）
export function unpackQuotes({ keys, rows }, now = Date.now()) {
  const oldest = new Date(now - MAX_AGE_DAYS * 24 * 60 * MINUTE).toISOString().slice(0, 10);
  return rows.map((row) => {
    const quote = Object.fromEntries(keys.map((key, i) => [key, row[i]]));
    if (quote.date >= oldest) return quote;
    return Object.fromEntries(keys.map((key) => [key, ['market', 'code', 'name'].includes(key) ? quote[key] : key === 'date' ? '' : null]));
  });
}

// 比對名稱時忽略空格、全形、大小寫、「臺／台」和名稱後面的 -KY、*
const plain = (text) => text.normalize('NFKC').toLowerCase().replace(/[\s?？!！。]/g, '').replaceAll('臺', '台').replace(/-ky\*?$|\*$/, '');
// 名稱後面可以加的字，例如「台積電股價多少」「2330 今天行情」
const EXTRA = /(的|今天|今日|最近|現在|目前|股價|股票|行情|走勢|價格|收盤價|收盤|多少錢|多少|如何|怎麼樣|怎樣|呢|嗎)+$/;

// 整句就是一檔股票才算，找不到回傳 undefined
export function matchQuote(quotes, text) {
  const full = plain(text);
  for (const word of new Set([full, full.replace(EXTRA, '')])) {
    const wanted = plain(STOCK_NICKNAMES[word] ?? word).replace(/金控$/, '金');
    const quote = wanted && quotes.find(({ code, name }) => {
      const [id, title] = [code.toLowerCase(), plain(name)];
      return [id, title, id + title, title + id, `${title}(${id})`].includes(wanted);
    });
    if (quote) return quote;
  }
  return undefined;
}

// 上拉視窗邊打邊找：exact 是完全符合的那一檔，others 是名稱或代號有包含這些字的其他股票
export function searchQuotes(quotes, text, limit = 12) {
  const exact = matchQuote(quotes, text) ?? null;
  const word = plain(text);
  const rank = ({ code, name }) => (code.toLowerCase().startsWith(word) || plain(name).startsWith(word) ? 0 : 1);
  const others = !word ? [] : quotes
    .filter((quote) => quote !== exact && (quote.code.toLowerCase().startsWith(word) || plain(quote.name).includes(word)))
    .sort((a, b) => rank(a) - rank(b) || a.code.length - b.code.length || a.code.localeCompare(b.code))
    .slice(0, limit);
  return { exact, others };
}

export async function loadQuotes() {
  let complete = true;
  const get = (url) => download(url, 20_000).then((res) => res.json()).catch((err) => {
    console.error('個股資料失敗：', err.message);
    complete = false;
    return [];
  });
  const [twse, tpex, ...ratios] = await Promise.all([
    get(`${TWSE}/STOCK_DAY_ALL`), get(`${TPEX}/tpex_mainboard_daily_close_quotes`),
    get(`${TWSE}/BWIBBU_ALL`), get(`${TPEX}/tpex_mainboard_peratio_analysis`),
  ]);
  const quotes = parseQuotes(twse, tpex, ratios.flat());
  return { quotes, complete };
}

let saved = { quotes: [], expires: 0, request: null };

// 整個市場都沒抓到時，先用記憶體裡的，沒有才用專案裡存的那一份
function fillMissing(quotes, old) {
  const of = (list, name) => list.filter(({ market }) => market === name);
  let backup;
  return ['上市', '上櫃'].flatMap((name) => {
    if (of(quotes, name).length > 0) return of(quotes, name);
    if (of(old, name).length > 0) return of(old, name);
    backup ??= unpackQuotes(JSON.parse(readFileSync(STOCKS_FILE, 'utf8')));
    return of(backup, name);
  });
}

// 資料留 1 小時；過期時先用舊的，同時在背景更新，不用讓人等
export async function getQuotes() {
  if (Date.now() > saved.expires && !saved.request) {
    saved.request = loadQuotes().then(({ quotes, complete }) => {
      saved = { quotes: fillMissing(quotes, saved.quotes), expires: Date.now() + (complete ? 60 : 5) * MINUTE, request: null };
    }).catch((err) => {
      console.error('個股資料整理失敗：', err.message);
      saved = { ...saved, expires: Date.now() + 5 * MINUTE, request: null };
    });
  }
  if (saved.quotes.length === 0) {
    // 剛啟動時最多等一下下，還沒好就先用專案裡存的那一份
    await Promise.race([saved.request, new Promise((resolve) => { setTimeout(resolve, FIRST_WAIT_MS).unref(); })]);
    if (saved.quotes.length === 0) saved.quotes = fillMissing([], []);
  }
  return saved.quotes;
}

export async function findQuote(text) {
  if (text.length > 25) return undefined; // 太長的一定是問題，直接交給 AI
  return matchQuote(await getQuotes(), text);
}
