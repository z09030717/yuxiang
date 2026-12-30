// 更新車站清單 stations.json 和地圖上的車站位置 public/taiwan.json：npm run stations（有新車站時才需要，需要 TDX 金鑰）
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { downloadStations, STATIONS_FILE } from './rail.js';

// 地圖的縣市形狀（內政部資料，taiwan-atlas 整理）和車站用同一種座標：1 大約是 1.1 公里，往右是東、往下是南
const MAP_FILE = join(import.meta.dirname, 'public', 'taiwan.json');
const toMap = ({ PositionLon: lon, PositionLat: lat }) => [(lon - 120) * Math.cos((23.7 * Math.PI) / 180) * 100, (25.35 - lat) * 100].map((value) => Math.round(value * 100) / 100);

try {
  const [tra, thsr] = await Promise.all([downloadStations('tra'), downloadStations('thsr')]);
  if (tra.length < 200 || thsr.length < 12) throw new Error('車站數量太少，沒有更新');
  const lines = (list) => list.map(({ position, ...station }) => `    ${JSON.stringify(station)}`).join(',\n');
  const places = (list) => Object.fromEntries(list.filter(({ position }) => position).map(({ id, position }) => [id, toMap(position)]));
  const { counties } = JSON.parse(readFileSync(MAP_FILE, 'utf8'));
  writeFileSync(STATIONS_FILE, `{\n  "tra": [\n${lines(tra)}\n  ],\n  "thsr": [\n${lines(thsr)}\n  ]\n}\n`);
  writeFileSync(MAP_FILE, JSON.stringify({ counties, stations: { tra: places(tra), thsr: places(thsr) } }));
  console.log(`已更新：台鐵 ${tra.length} 站、高鐵 ${thsr.length} 站`);
} catch (err) {
  console.error('更新失敗：', err.message);
  process.exitCode = 1;
}
