// 不透過 LINE，直接在終端機測試天氣查詢：npm run weather 臺中，或 npm run weather 新北三重
import { findPlace, getWeekForecast } from './weather.js';

const city = findPlace(process.argv[2] ?? '臺北');
if (!city) {
  console.error('找不到這個地點');
} else if (!process.env.CWA_API_KEY) {
  console.error('請先在 .env 填入 CWA_API_KEY');
} else {
  try {
    const { days } = await getWeekForecast(city);
    console.log(city);
    console.table(days);
  } catch (err) {
    console.error('查詢失敗：', err.message);
  }
}
