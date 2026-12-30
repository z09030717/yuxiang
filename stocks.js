// 更新專案裡存的收盤 stocks.json（證交所連不上時的備援）：npm run stocks，更新後要 git push，不用金鑰
import { writeFileSync } from 'node:fs';
import { loadQuotes, STOCKS_FILE } from './quotes.js';

const { quotes, complete } = await loadQuotes();
if (!complete || quotes.length < 1500) {
  console.error('更新失敗：股票資料沒有抓齊，請稍後再試');
  process.exitCode = 1;
} else {
  const keys = Object.keys(quotes[0]);
  const rows = quotes.map((quote) => JSON.stringify(keys.map((key) => (key === 'percent' && quote.percent !== null ? Number(quote.percent.toFixed(4)) : quote[key]))));
  writeFileSync(STOCKS_FILE, `{"keys":${JSON.stringify(keys)},"rows":[\n${rows.join(',\n')}\n]}\n`);
  console.log(`已更新：${quotes.length} 檔`);
}
