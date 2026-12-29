// 負責：判斷縣市名稱、向中央氣象署開放資料平臺取得天氣預報

// 資料集 F-C0032-001：一般天氣預報－今明 36 小時天氣預報
const API_URL = 'https://opendata.cwa.gov.tw/api/v1/rest/datastore/F-C0032-001';
const CACHE_MS = 10 * 60 * 1000; // 同一縣市 10 分鐘內不重複呼叫 API
const cache = new Map();

export const CITIES = [
  '基隆市', '臺北市', '新北市', '桃園市', '新竹市', '新竹縣',
  '苗栗縣', '臺中市', '彰化縣', '南投縣', '雲林縣', '嘉義市',
  '嘉義縣', '臺南市', '高雄市', '屏東縣', '宜蘭縣', '花蓮縣',
  '臺東縣', '澎湖縣', '金門縣', '連江縣',
];

// 統一寫法，方便比對
function normalize(text) {
  return text.replace(/\s/g, '').replaceAll('台', '臺').replaceAll('馬祖', '連江');
}

// 句子裡有這些字，就算是在問天氣
const WEATHER_WORDS =
  /天氣|氣象|氣溫|溫度|幾度|預報|下雨|降雨|雨嗎|帶傘|出太陽|[會很好]冷|[會很好]熱|冷嗎|熱嗎|冷不冷|熱不熱|穿什麼|穿多少/;
// 去掉縣市後只剩這些字，也算是在問天氣，例如「台中明天」「高雄怎麼樣」
const FILLER_WORDS =
  /今天|明天|後天|今晚|明晚|明早|早上|下午|晚上|現在|這兩天|怎麼樣|如何|查詢|請問|我要查|我要|查|那|的|呢|嗎|啊|呀|喔|[?？!！。，,~～]/g;

// 只有單純輸入縣市或提到天氣才算，「台北平均薪資」這種不算
export function isWeatherQuestion(text, city) {
  const input = normalize(text);
  if (WEATHER_WORDS.test(input)) return true;
  const rest = input.replace(new RegExp(`${city.slice(0, 2)}[市縣]?`, 'g'), '');
  return rest.replace(FILLER_WORDS, '') === '';
}

// 「那高雄呢」這種接續前一句的問法
export function isFollowUp(text) {
  return /^那|呢[?？]?$/.test(text.trim());
}

// 從使用者的文字找出縣市，例如「台中天氣」→「臺中市」；找不到回傳 null
export function findCity(text) {
  const input = normalize(text);
  return (
    CITIES.find((city) => input.includes(city)) ??
    // 沒寫「市／縣」時用前兩個字比對；新竹、嘉義會取到「市」
    CITIES.find((city) => input.includes(city.slice(0, 2))) ??
    null
  );
}

// 把氣象署的 JSON 整理成好用的格式
export function parseForecast(data) {
  const location = data?.records?.location?.[0];
  if (!location) throw new Error('氣象署回傳的資料中沒有這個縣市');

  const elements = Object.fromEntries(
    location.weatherElement.map((element) => [element.elementName, element.time]),
  );

  return {
    city: location.locationName,
    periods: elements.Wx.map((wx, i) => ({
      start: wx.startTime, // 例：2026-12-28 18:00:00（臺灣時間）
      end: wx.endTime,
      weather: wx.parameter.parameterName, // 天氣現象
      rain: elements.PoP[i].parameter.parameterName, // 降雨機率 %
      min: elements.MinT[i].parameter.parameterName, // 最低溫
      max: elements.MaxT[i].parameter.parameterName, // 最高溫
      comfort: elements.CI[i].parameter.parameterName, // 舒適度
    })),
  };
}

export async function getForecast(city) {
  const cached = cache.get(city);
  if (cached && Date.now() - cached.time < CACHE_MS) return cached.forecast;

  const params = new URLSearchParams({
    Authorization: process.env.CWA_API_KEY,
    locationName: city,
  });
  const res = await fetch(`${API_URL}?${params}`, { signal: AbortSignal.timeout(10_000) });
  if (res.status === 401) throw new Error('氣象署授權碼錯誤，請檢查 .env 的 CWA_API_KEY');
  if (!res.ok) throw new Error(`氣象署 API 回應錯誤：${res.status}`);

  const forecast = parseForecast(await res.json());
  cache.set(city, { time: Date.now(), forecast });
  return forecast;
}
