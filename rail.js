// 負責：用交通部 TDX 查台鐵和高鐵時刻表和票價；查今天的車時，再加上台鐵每班車的誤點和高鐵的營運狀況
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CITIES } from './weather.js';

const TOKEN_URL = 'https://tdx.transportdata.tw/auth/realms/TDXConnect/protocol/openid-connect/token';
const API_URL = 'https://tdx.transportdata.tw/api/basic';
const MINUTE = 60 * 1000;
const TIMETABLE_CACHE = 2 * 60 * MINUTE; // TDX 免費會員每分鐘只能查 5 次，同路線同日期 2 小時內不重查
const FARE_CACHE = 24 * 60 * MINUTE;
const LIVE_CACHE = MINUTE; // 誤點資料大約每分鐘更新
const SHOW = 6; // 一次列出幾班車

// 大家習慣的講法 → 實際站名
const SYSTEMS = {
  thsr: { name: '高鐵', words: /高鐵/, alias: { 高雄: '左營', 新左營: '左營' } },
  tra: { name: '台鐵', words: /臺鐵|火車|自強|莒光|區間|普悠瑪|太魯閣/, alias: { 左營: '新左營', 舊城: '左營' } },
};

// 統一寫法：全形轉半形、台→臺、「左營(舊城)」→「左營」
const normalize = (text) => text.normalize('NFKC').replaceAll('台', '臺');
const stationKey = (name) => normalize(name).replace(/\(.*\)/, '').trim();

export const hasRailKey = () => Boolean(process.env.TDX_CLIENT_ID && process.env.TDX_CLIENT_SECRET);

let token = { value: '', expires: 0 };
let pendingToken = null; // 同時有好幾個查詢時，只要一次金鑰
const cache = new Map();

function getToken() {
  if (Date.now() < token.expires) return token.value;
  pendingToken ??= requestToken().finally(() => {
    pendingToken = null;
  });
  return pendingToken;
}

async function requestToken() {
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: process.env.TDX_CLIENT_ID,
      client_secret: process.env.TDX_CLIENT_SECRET,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`TDX 金鑰驗證失敗：${res.status}，請檢查 TDX_CLIENT_ID 和 TDX_CLIENT_SECRET`);
  const data = await res.json();
  token = { value: data.access_token, expires: Date.now() + (data.expires_in - 60) * 1000 };
  return token.value;
}

async function callTdx(path, cacheMs) {
  const now = Date.now();
  for (const [key, saved] of cache) if (now > saved.expires) cache.delete(key);
  if (cache.has(path)) return cache.get(path).data;

  const res = await fetch(`${API_URL}${path}?%24format=JSON`, {
    headers: { Authorization: `Bearer ${await getToken()}` },
    signal: AbortSignal.timeout(10_000),
  });
  if (res.status === 401) token = { value: '', expires: 0 }; // 下次重新取得
  if (!res.ok) throw new Error(`TDX 回應錯誤：${res.status}`);
  const data = await res.json();
  cache.set(path, { data, expires: now + cacheMs });
  return data;
}

// 車站清單存在 stations.json，格式是 { tra: [{ id, city, name, text }], thsr: [...] }
// 車站很少變動，存成檔案可以省下 TDX 的查詢次數；有新車站時執行 npm run stations 更新
export const STATIONS_FILE = join(import.meta.dirname, 'stations.json');
export const STATIONS = JSON.parse(readFileSync(STATIONS_FILE, 'utf8'));

// 從 TDX 下載車站清單，依縣市由北到南排列；name 是顯示的站名，text 是查詢時使用的站名，position 是經緯度
export async function downloadStations(system) {
  const { alias } = SYSTEMS[system];
  const data = await callTdx(system === 'thsr' ? '/v2/Rail/THSR/Station' : '/v3/Rail/TRA/Station', 0);
  const stations = (data.Stations ?? data).map((station) => {
    const name = normalize(station.StationName.Zh_tw);
    const key = stationKey(name);
    // 「左營」會被當成新左營，所以真正的左營站要用別名「舊城」
    const text = alias[key] ? Object.keys(alias).find((word) => alias[word] === key) : key;
    const place = normalize(`${station.LocationCity ?? ''} ${station.StationAddress ?? ''}`);
    return { id: station.StationID, city: CITIES.find((city) => place.includes(city)) ?? '其他', name, text, position: station.StationPosition };
  });
  const order = [...CITIES, '其他'];
  return stations.sort((a, b) => order.indexOf(a.city) - order.indexOf(b.city));
}

// 回傳 { 站名: 站代碼 }
const stationIds = (system) =>
  Object.fromEntries(STATIONS[system].map(({ name, id }) => [stationKey(name), id]));

const DIGITS = { 十二: 12, 十一: 11, 十: 10, 兩: 2, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const pad = (number) => String(number).padStart(2, '0');

// 從文字找出日期和時間，例如「明天下午3點半」→ { date: '2026-12-30', time: '15:30' }
export function parseWhen(input, now = Date.now()) {
  const text = normalize(input).replace(/(十二|十一|十|[兩一二三四五六七八九])(?=點)/g, (word) => DIGITS[word]);
  const today = new Date(now + 8 * 60 * MINUTE); // 用 getUTC… 讀出來就是臺灣時間
  const day = new Date(today);
  const written = /(\d{1,2})(?:\/|月)(\d{1,2})/.exec(text);
  if (written) {
    day.setUTCMonth(written[1] - 1, Number(written[2]));
    if (day < today) day.setUTCFullYear(day.getUTCFullYear() + 1); // 12 月查 1/2，是指明年
  } else {
    const offset = /大後天/.test(text) ? 3 : /後天/.test(text) ? 2 : /明[天早晚]|明日/.test(text) ? 1 : 0;
    day.setUTCDate(day.getUTCDate() + offset);
  }
  const date = day.toISOString().slice(0, 10);
  const isToday = date === today.toISOString().slice(0, 10);

  const afternoon = /下午|傍晚|晚/.test(text);
  const clock = /(\d{1,2}):(\d{2})/.exec(text) ?? /(\d{1,2})點(半|\d{1,2})?/.exec(text);
  let time = isToday ? today.toISOString().slice(11, 16) : '00:00';
  if (clock) {
    const hour = Number(clock[1]) + (afternoon && clock[1] < 12 ? 12 : 0);
    const minute = clock[2] === '半' ? 30 : Number(clock[2] ?? 0);
    if (hour < 24 && minute < 60) time = `${pad(hour)}:${pad(minute)}`;
  } else {
    const start = /晚/.test(text) ? '18:00' : /下午|傍晚|中午/.test(text) ? '12:00' : /早|上午/.test(text) ? '06:00' : null;
    if (start && !(isToday && start < time)) time = start;
  }
  return { date, time };
}

// 找出文字裡的前兩個站名；names 是所有認得的站名
export function parseStations(input, names) {
  const pattern = new RegExp([...names].sort((a, b) => b.length - a.length).join('|'), 'g');
  return (normalize(input).match(pattern) ?? []).slice(0, 2);
}

// 「自強(3000)(EMU3000 型電車)」是新自強，其他自強號是舊型；「莒光(無身障座位)」這種只留前面的名稱
const trainType = (name) => (name.startsWith('自強(3000)') ? '新自強' : name.replace(/\(.*$/, ''));

const toMinutes = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

// 把兩種時刻表整理成同樣的格式，依發車時間排序
export function parseTrains(system, data, from, to) {
  const trains =
    system === 'thsr'
      ? data.map((train) => ({
          no: train.DailyTrainInfo.TrainNo,
          type: '高鐵',
          depart: train.OriginStopTime.DepartureTime,
          arrive: train.DestinationStopTime.ArrivalTime,
        }))
      : (data.TrainTimetables ?? []).flatMap(({ TrainInfo: info, StopTimes: stops }) => {
          const start = stops.find((stop) => stop.StationID === from);
          const end = stops.find((stop) => stop.StationID === to);
          // 停駛的車次不列出
          if (!start || !end || info.SuspendedFlag || start.SuspendedFlag || end.SuspendedFlag) return [];
          return {
            no: info.TrainNo,
            type: trainType(info.TrainTypeName.Zh_tw),
            fareKey: `${info.TrainTypeCode}-${info.Direction}`, // 台鐵票價依車種和方向計算
            depart: start.DepartureTime,
            arrive: end.ArrivalTime,
          };
        });
  return trains
    .map((train) => ({ ...train, minutes: (toMinutes(train.arrive) - toMinutes(train.depart) + 1440) % 1440 }))
    .sort((a, b) => a.depart.localeCompare(b.depart));
}

// 全票票價：高鐵回傳 { standard, free }，台鐵回傳 { '車種-方向': 價格 }
export function parseFares(system, data) {
  const price = (fares, cabin) =>
    fares?.find((fare) => fare.TicketType === 1 && fare.FareClass === 1 && fare.CabinClass === cabin)?.Price ?? null;
  if (system === 'thsr') return { standard: price(data[0]?.Fares, 1), free: price(data[0]?.Fares, 3) };
  return Object.fromEntries(
    (data.ODFares ?? []).map((fare) => [`${fare.TrainType}-${fare.Direction}`, price(fare.Fares, 1)]),
  );
}

// 查不到票價時，還是要能顯示車次
async function getFares(system, from, to) {
  const base = system === 'thsr' ? '/v2/Rail/THSR/ODFare' : '/v3/Rail/TRA/ODFare';
  try {
    return parseFares(system, await callTdx(`${base}/${from}/to/${to}`, FARE_CACHE));
  } catch (err) {
    console.error('查詢票價失敗：', err.message);
    return {};
  }
}

async function searchSystem(system, stations, [from, to], { date, time }, limit) {
  const { name, alias } = SYSTEMS[system];
  const start = alias[from] ?? from;
  const end = alias[to] ?? to;
  if (!stations[start] || !stations[end] || start === end) return null; // 這兩站之間沒有這種車
  const base = system === 'thsr' ? '/v2/Rail/THSR/DailyTimetable' : '/v3/Rail/TRA/DailyTrainTimetable';
  const [data, fares] = await Promise.all([
    callTdx(`${base}/OD/${stations[start]}/to/${stations[end]}/${date}`, TIMETABLE_CACHE),
    getFares(system, stations[start], stations[end]),
  ]);
  const trains = parseTrains(system, data, stations[start], stations[end])
    .filter(({ depart }) => depart >= time)
    .map((train) => ({ ...train, price: (system === 'thsr' ? fares.standard : fares[train.fareKey]) ?? null }));
  return { system, name, from: start, to: end, freeSeat: fares.free ?? null, trains: trains.slice(0, limit), hasMore: trains.length > limit };
}

// 查今天的車時，補上即時資料；抓不到就不補，車次照常顯示
// 台鐵：live 是資料時間，每班車的 delay 是晚幾分鐘（0 是準點），還沒開出或沒有資料的車是 null
// 高鐵：沒有每班車的誤點，只有全線的 notice，例如「全線營運正常」
async function addLive(result) {
  try {
    if (result.system === 'thsr') {
      const alerts = await callTdx('/v2/Rail/THSR/AlertInfo', LIVE_CACHE);
      const title = alerts.map(({ Title }) => Title?.replace(/\(.*$/, '').trim()).filter(Boolean).join('、');
      return title ? { ...result, notice: { text: title, ok: /正常/.test(title) && !/不正常|異常/.test(title) } } : result;
    }
    const board = await callTdx('/v3/Rail/TRA/TrainLiveBoard', LIVE_CACHE);
    const delays = new Map(board.TrainLiveBoards.map((train) => [train.TrainNo, train.DelayTime]));
    return { ...result, live: board.SrcUpdateTime.slice(11, 16), trains: result.trains.map((train) => ({ ...train, delay: delays.get(train.no) ?? null })) };
  } catch (err) {
    console.error('即時誤點失敗：', err.message);
    return result;
  }
}

// 兩種車一起查時會剛好超過 TDX 每分鐘的次數，所以先查比較有用的台鐵誤點
async function addLives(results) {
  const tra = results.find(({ system }) => system === 'tra');
  const traLive = tra && (await addLive(tra));
  return Promise.all(results.map((result) => (result === tra ? traLive : addLive(result))));
}

// 回傳 { from, to, date, time, results }；看不出起訖站時回傳 null。limit 是最多列幾班
export async function searchTrains(text, limit = SHOW) {
  const input = normalize(text);
  const wanted = Object.keys(SYSTEMS).filter((system) => SYSTEMS[system].words.test(input));
  const systems = wanted.length ? wanted : Object.keys(SYSTEMS);

  const stations = { thsr: stationIds('thsr'), tra: stationIds('tra') };
  const names = Object.keys({ ...stations.thsr, ...stations.tra, ...SYSTEMS.thsr.alias, ...SYSTEMS.tra.alias });
  const pair = parseStations(input, names);
  if (pair.length < 2 || pair[0] === pair[1]) return null;

  const when = parseWhen(input);
  const searches = await Promise.allSettled(
    systems.map((system) => searchSystem(system, stations[system], pair, when, limit)),
  );
  const failed = searches.filter(({ reason }) => reason);
  for (const { reason } of failed) console.error('查詢車次失敗：', reason.message);
  const results = searches.map(({ value }) => value).filter(Boolean);
  if (results.length === 0 && failed.length > 0) throw failed[0].reason;
  // 時刻表和票價都拿到後才查誤點，次數用完時才不會害車次查不到
  const isToday = when.date === new Date(Date.now() + 8 * 60 * MINUTE).toISOString().slice(0, 10);
  return { from: pair[0], to: pair[1], ...when, results: isToday ? await addLives(results) : results };
}
