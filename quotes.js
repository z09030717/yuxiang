// 負責：用股票名稱或代號查個股（上市、上櫃和 ETF）最近一個交易日的收盤
// 資料來自證交所和櫃買中心的開放資料，不用金鑰，今天的收盤要晚一點或隔天清晨才會更新
import { download, toDate } from './stock.js';
import { STOCK_NICKNAMES } from './texts.js';

const TWSE = 'https://openapi.twse.com.tw/v1/exchangeReport';
const TPEX = 'https://www.tpex.org.tw/openapi/v1';
const NAMES_URL = 'https://api.finmindtrade.com/api/v4/data?dataset=TaiwanStockInfo';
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

// 證交所或櫃買中心連不上時的備援：FinMind 的股票清單只有名稱和代號，價格先留空白，查到那一檔時才補（refreshQuote）
export function parseNames({ data }) {
  const newest = data.map(({ date }) => date).filter((date) => /^\d{4}-/.test(date)).sort().at(-1) ?? '';
  const limit = Date.parse(newest) - 14 * 24 * 60 * MINUTE; // 下市的股票日期會停在以前
  const markets = { twse: '上市', tpex: '上櫃' };
  const empty = { date: '', price: null, change: null, open: null, high: null, low: null, volume: null, money: null, percent: null, pe: null, dividend: null, pb: null };
  const rows = data.filter(({ stock_id: code, type, date }) => markets[type] && isStock(code) && Date.parse(date) >= limit);
  // 同一檔可能列在好幾種產業
  return [...new Map(rows.map((row) => [row.stock_id, { market: markets[row.type], code: row.stock_id, name: row.stock_name.trim(), ...empty }])).values()];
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

async function loadQuotes() {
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
  const lost = ['上市', '上櫃'].filter((name) => !quotes.some(({ market }) => market === name));
  if (lost.length === 0) return { quotes, complete };
  const names = await download(NAMES_URL, 15_000).then((res) => res.json()).then(parseNames).catch((err) => {
    console.error('股票清單失敗：', err.message);
    return [];
  });
  return { quotes: [...quotes, ...names.filter(({ market }) => lost.includes(market))], complete: false };
}

let saved = { quotes: [], expires: 0, request: null };
const countPrices = (quotes) => quotes.filter(({ price }) => price !== null).length;

// 資料留 1 小時；過期時先用舊的，同時在背景更新，不用讓人等
export async function getQuotes() {
  if (Date.now() > saved.expires && !saved.request) {
    saved.request = loadQuotes().then(({ quotes, complete }) => {
      const old = saved.quotes;
      // 沒抓齊時，價格比較多的那一份比較好
      const isBetter = complete || old.length === 0 || countPrices(quotes) > countPrices(old);
      saved = { quotes: isBetter ? quotes : old, expires: Date.now() + (complete ? 60 : 5) * MINUTE, request: null };
    }).catch((err) => {
      console.error('個股資料整理失敗：', err.message);
      saved = { ...saved, expires: Date.now() + 5 * MINUTE, request: null };
    });
  }
  if (saved.quotes.length === 0) await saved.request;
  return saved.quotes;
}

export async function findQuote(text) {
  if (text.length > 25) return undefined; // 太長的一定是問題，直接交給 AI
  return matchQuote(await getQuotes(), text);
}
