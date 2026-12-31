// 負責：台鐵全部車站之間的票價，存在 fares.bin.gz，查車次時就不用再問 TDX
// 台鐵調整票價後執行 npm run fares 更新；還沒更新時 rail.js 會自動改用 TDX 的票價
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createGunzip, gunzipSync, gzipSync } from 'node:zlib';

const FILE = join(import.meta.dirname, 'fares.bin.gz');
// 車種代碼分成四種價錢：自強（1 太魯閣、2 普悠瑪、3 自強、11 新自強）、莒光、復興和區間、普快
const TIERS = [['3', '1', '2', '11'], ['4'], ['6', '5', '10'], ['7']];
const tierOf = Object.fromEntries(TIERS.flatMap((types, tier) => types.map((type) => [type, tier])));

// 檔案內容：第一行是 { source, ids }，後面是每個「起站、訖站、方向、價錢種類」的全票票價，沒有的是 0
export function packFares({ source, ids, prices }) {
  return gzipSync(Buffer.concat([Buffer.from(`${JSON.stringify({ source, ids })}\n`), Buffer.from(prices.buffer)]), { level: 9 });
}

export function unpackFares(file) {
  const data = gunzipSync(file);
  const end = data.indexOf('\n');
  const { source, ids } = JSON.parse(data.subarray(0, end));
  return { source, ids: new Map(ids.map((id, i) => [id, i])), prices: new Uint16Array(new Uint8Array(data.subarray(end + 1)).buffer) };
}

const place = (size, from, to, direction, tier) => ((from * size + to) * 2 + direction) * TIERS.length + tier;

// 回傳 { '車種-方向': 價格 }，格式和 rail.js 的 parseFares 一樣；沒有這個車站時回傳 null
export function findFares({ ids, prices }, from, to) {
  const [start, end] = [ids.get(from), ids.get(to)];
  if (start === undefined || end === undefined) return null;
  const found = Object.entries(tierOf).flatMap(([type, tier]) =>
    [0, 1].map((direction) => [`${type}-${direction}`, prices[place(ids.size, start, end, direction, tier)] || null]));
  return found.some(([, price]) => price) ? Object.fromEntries(found) : null;
}

let saved; // 第一次用到才讀檔案
export function loadFares() {
  if (saved === undefined) {
    try {
      saved = unpackFares(readFileSync(FILE));
    } catch (err) {
      console.error('讀取台鐵票價失敗：', err.message);
      saved = null;
    }
  }
  return saved;
}

// TDX 的票價檔解壓後有 600 多 MB，一邊讀一邊整理，不要整個放進記憶體
export async function readFares(stream) {
  const rows = [];
  let source = '';
  let rest = '';
  const read = (item) => {
    const from = /"OriginStationID":"(\w+)"/.exec(item)?.[1];
    const to = /"DestinationStationID":"(\w+)"/.exec(item)?.[1];
    const type = /"TrainType":(\d+)/.exec(item)?.[1];
    const way = /"Direction":(?:"([^"]*)"|(\d))/.exec(item);
    const price = Number(/"TicketType":1,"FareClass":1,"CabinClass":1,"Price":(\d+)/.exec(item)?.[1]);
    if (!from || !to || !type || !way || !price) return;
    if (!(type in tierOf)) throw new Error(`沒看過的車種代碼 ${type}，請更新 TIERS`);
    const name = way[1] && JSON.parse(`"${way[1]}"`);
    if (name && !['順行', '逆行'].includes(name)) throw new Error(`沒看過的方向 ${name}`);
    rows.push([from, to, name ? Number(name === '逆行') : Number(way[2]), tierOf[type], price]);
  };
  for await (const chunk of stream.setEncoding('utf8')) {
    const items = (rest + chunk).split(/(?=\{"OriginStationID")/); // 切開後，每一筆的開頭還在
    source ||= /"SrcUpdateTime":"([^"]+)"/.exec(items[0])?.[1] ?? '';
    rest = items.pop(); // 最後一筆可能還沒讀完，留到下次
    items.forEach(read);
  }
  read(rest);
  const ids = [...new Set(rows.flatMap(([from, to]) => [from, to]))].sort();
  const index = new Map(ids.map((id, i) => [id, i]));
  const prices = new Uint16Array(ids.length ** 2 * 2 * TIERS.length);
  for (const [from, to, direction, tier, price] of rows) {
    const at = place(ids.length, index.get(from), index.get(to), direction, tier);
    if (prices[at] && prices[at] !== price) throw new Error(`${from} 到 ${to} 同一種價錢有兩個票價，請更新 TIERS`);
    prices[at] = price;
  }
  return { source: source.replaceAll('\\u002B', '+'), ids, prices, count: rows.length };
}

export async function updateFares(stream) {
  const fares = await readFares(stream.pipe(createGunzip()));
  if (fares.ids.length < 200) throw new Error('票價資料不完整，沒有更新檔案');
  writeFileSync(FILE, packFares(fares));
  return fares;
}
