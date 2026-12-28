// 不透過 LINE，直接在終端機測試天氣查詢：npm run weather 臺中
import { findCity, getForecast } from './weather.js';

const city = findCity(process.argv[2] ?? '臺北');
if (!city) {
  console.error('找不到這個縣市');
} else if (!process.env.CWA_API_KEY) {
  console.error('請先在 .env 填入 CWA_API_KEY');
} else {
  try {
    const { periods } = await getForecast(city);
    console.log(city);
    console.table(periods);
  } catch (err) {
    console.error('查詢失敗：', err.message);
  }
}
