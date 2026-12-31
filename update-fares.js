// 更新台鐵票價：台鐵調整票價後執行 npm run fares，再上傳 fares.bin.gz
import { downloadFares } from './rail.js';

try {
  const { source, ids } = await downloadFares();
  console.log(`票價已更新：${ids.length} 個車站，資料時間 ${source}`);
} catch (err) {
  console.error('更新票價失敗：', err.message);
  process.exitCode = 1;
}
