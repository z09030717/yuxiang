// 負責：取得財政部統一發票中獎號碼並對獎
const API_URL = 'https://invoice.etax.nat.gov.tw/invoice.xml';
const CACHE_MS = 30 * 60 * 1000;

let cached = { time: 0, periods: [] };

// 頭獎號碼末幾碼相同 → 獎別與獎金
const PRIZES = {
  8: ['頭獎', 200_000],
  7: ['二獎', 40_000],
  6: ['三獎', 10_000],
  5: ['四獎', 4_000],
  4: ['五獎', 1_000],
  3: ['六獎', 200],
};

// 開獎後次月 6 日起可領 3 個月，例如 9～10 月的發票領到隔年 3 月 5 日
function claimDeadline(rocYear, lastMonth) {
  return new Date(Date.UTC(rocYear + 1911, lastMonth + 4, 5)).toISOString().slice(0, 10);
}

export function parseInvoice(xml) {
  const periods = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(([, item]) => {
    const title = /(\d+)年\s*(\d+)\s*[~～-]\s*(\d+)月/.exec(item);
    const read = (name) =>
      new RegExp(`<p>${name}：([^<]*)</p>`).exec(item)?.[1].match(/\d+/g) ?? [];
    const period = {
      name: title ? `${title[1]}年${Number(title[2])}～${Number(title[3])}月` : '',
      deadline: title ? claimDeadline(Number(title[1]), Number(title[3])) : '',
      special: read('特別獎')[0],
      grand: read('特獎')[0],
      first: read('頭獎'),
    };
    const numbers = [period.special, period.grand, ...period.first];
    // 號碼不完整時寧可報錯，也不要對錯獎
    if (!title || period.first.length === 0 || !numbers.every((number) => /^\d{8}$/.test(number ?? ''))) {
      throw new Error('發票中獎號碼的格式和預期不同');
    }
    return period;
  });
  if (periods.length === 0) throw new Error('沒有取得發票中獎號碼');
  return periods;
}

// 只留下還能領獎的期別，最新的在前面
export function claimable(periods, now = Date.now()) {
  const today = new Date(now + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
  return periods.filter(({ deadline }) => deadline >= today);
}

async function loadInvoices() {
  if (Date.now() - cached.time > CACHE_MS) {
    const res = await fetch(API_URL, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`財政部回應錯誤：${res.status}`);
    cached = { time: Date.now(), periods: parseInvoice(await res.text()) };
  }
  return cached.periods;
}

// 對獎用：只對還能領獎的期別
export const getInvoices = async () => claimable(await loadInvoices());

// 上拉視窗用：固定給最新兩期，open 是還能不能領獎
export async function getLatestInvoices() {
  const periods = (await loadInvoices()).slice(0, 2);
  const open = claimable(periods);
  return periods.map((period) => ({ ...period, open: open.includes(period) }));
}

// 對一個號碼（末三碼或完整 8 碼）；沒中回傳 null
// maybe 代表末三碼相同，要看完整號碼才知道是什麼獎
export function checkNumber(number, period) {
  if (number.length === 3) {
    if (period.first.some((first) => first.endsWith(number))) return { prize: '六獎', amount: 200, maybe: true };
    if ([period.special, period.grand].some((winning) => winning.endsWith(number))) {
      return { prize: '', amount: 0, maybe: true };
    }
    return null;
  }
  if (number === period.special) return { prize: '特別獎', amount: 10_000_000 };
  if (number === period.grand) return { prize: '特獎', amount: 2_000_000 };
  for (let digits = 8; digits >= 3; digits -= 1) {
    if (period.first.some((first) => first.slice(-digits) === number.slice(-digits))) {
      return { prize: PRIZES[digits][0], amount: PRIZES[digits][1] };
    }
  }
  return null;
}
