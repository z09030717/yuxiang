// 更新車站清單 stations.json：npm run stations（有新車站時才需要，需要 TDX 金鑰）
import { writeFileSync } from 'node:fs';
import { downloadStations, STATIONS_FILE } from './rail.js';

try {
  const [tra, thsr] = await Promise.all([downloadStations('tra'), downloadStations('thsr')]);
  if (tra.length < 200 || thsr.length < 12) throw new Error('車站數量太少，沒有更新');
  const lines = (list) => list.map((station) => `    ${JSON.stringify(station)}`).join(',\n');
  writeFileSync(STATIONS_FILE, `{\n  "tra": [\n${lines(tra)}\n  ],\n  "thsr": [\n${lines(thsr)}\n  ]\n}\n`);
  console.log(`已更新：台鐵 ${tra.length} 站、高鐵 ${thsr.length} 站`);
} catch (err) {
  console.error('更新失敗：', err.message);
  process.exitCode = 1;
}
