// 負責：判斷縣市和鄉鎮市區名稱、向中央氣象署開放資料平臺取得天氣預報
// 地點有兩種寫法：整個縣市「新北市」，或加上鄉鎮市區「新北市三重區」
import TOWN_DATA from './towns.json' with { type: 'json' }; // id 是氣象署的資料編號，逐時預報用 id，一週預報用 id + 2

const API_URL = 'https://opendata.cwa.gov.tw/api/v1/rest/datastore';
const DATASET_HOURLY = 'F-D0047-089'; // 全臺各縣市未來 3 天逐時天氣預報
const DATASET_WEEK = 'F-D0047-091'; // 全臺各縣市未來 1 週天氣預報
const CACHE_MS = 10 * 60 * 1000; // 同一縣市 10 分鐘內不重複呼叫 API
const OLD_MS = 60 * 60 * 1000; // 一小時內的先拿來用，同時在背景更新（氣象署約 6 小時才更新一次預報）
const cache = new Map();
const loading = new Map(); // 正在抓的，同時有很多人問也只抓一次

export const CITIES = [
  '基隆市', '臺北市', '新北市', '桃園市', '新竹市', '新竹縣',
  '苗栗縣', '臺中市', '彰化縣', '南投縣', '雲林縣', '嘉義市',
  '嘉義縣', '臺南市', '高雄市', '屏東縣', '宜蘭縣', '花蓮縣',
  '臺東縣', '澎湖縣', '金門縣', '連江縣',
];

// 每個縣市有哪些鄉鎮市區：{ 新北市: ['三重區', ...], ... }
export const TOWNS = Object.fromEntries(CITIES.map((city) => [city, TOWN_DATA[city].towns]));

// 「新北市三重區」→ ['新北市', '三重區']；整個縣市的話，後面是空字串
const splitPlace = (place) => [place.slice(0, 3), place.slice(3)];

export function isPlace(place) {
  const [city, town] = splitPlace(place);
  return CITIES.includes(city) && (!town || TOWNS[city].includes(town));
}

// 統一寫法，方便比對
function normalize(text) {
  return text.replace(/\s/g, '').replaceAll('台', '臺').replaceAll('馬祖', '連江');
}

// 句子裡有這些字，就算是在問天氣
const WEATHER_WORDS =
  /天氣|氣象|氣溫|溫度|幾度|預報|下雨|降雨|雨嗎|帶傘|出太陽|[會很好]冷|[會很好]熱|冷嗎|熱嗎|冷不冷|熱不熱|穿什麼|穿多少/;
// 說到一週、週末、星期幾也算在問天氣，例如「台中這週」
const WEEK_WORDS =
  /(?:未來|這|本|下|一)?(?:個)?(?:[週周][一二三四五六日天末]|星期[一二三四五六日天]|禮拜[一二三四五六日天]|[週周]|星期|禮拜)|(?:未來)?[七7]天|後天/;
// 去掉縣市後只剩這些字，也算是在問天氣，例如「台中明天」「高雄怎麼樣」
const FILLER_WORDS =
  /今天|明天|後天|今晚|明晚|明早|早上|下午|晚上|現在|這兩天|怎麼樣|如何|查詢|請問|我要查|我要|查|\d{1,2}[/月]\d{1,2}日?|那|的|呢|嗎|啊|呀|喔|[?？!！。，,~～]/g;

// 只有單純輸入縣市或提到天氣才算，「台北平均薪資」這種不算
export function isWeatherQuestion(text, place) {
  const input = normalize(text);
  if (WEATHER_WORDS.test(input)) return true;
  const [city, town] = splitPlace(place);
  let rest = input.replace(new RegExp(`${city.slice(0, 2)}[市縣]?`), '');
  if (town) rest = rest.replace(town, '').replace(shortName(town), '');
  return rest.replace(new RegExp(WEEK_WORDS, 'g'), '').replace(FILLER_WORDS, '') === '';
}

// 找出文字裡指定的日期（明天、後天、大後天或 12/31），回傳 2026-12-31；沒有指定或就是今天時回傳 null
export function findDate(text, now = Date.now()) {
  const today = new Date(now + 8 * 60 * 60 * 1000); // 用 getUTC… 讀出來就是臺灣時間
  const day = new Date(today);
  const written = /(\d{1,2})[/月](\d{1,2})/.exec(text);
  if (written) {
    day.setUTCMonth(written[1] - 1, Number(written[2]));
    if (day < today) day.setUTCFullYear(day.getUTCFullYear() + 1); // 12 月查 1/2，是指明年
  } else {
    const offset = /大後天/.test(text) ? 3 : /後天/.test(text) ? 2 : /明天|明日/.test(text) ? 1 : 0;
    day.setUTCDate(day.getUTCDate() + offset);
  }
  const date = day.toISOString().slice(0, 10);
  return date === today.toISOString().slice(0, 10) ? null : date;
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

// 「三重區」→「三重」；「東區」這種去掉後只剩一個字，就不能省略
const shortName = (town) => (town.length > 2 ? town.slice(0, -1) : town);

// 從文字找出地點，例如「新北三重」→「新北市三重區」、「台中」→「臺中市」；找不到回傳 null
export function findPlace(text) {
  const input = normalize(text);
  const city = findCity(text);
  if (city) {
    const prefix = city.slice(0, 2);
    const rest = input.replace(new RegExp(`${prefix}[市縣]?`), '');
    // 只寫「新竹」「嘉義」時，市和縣的地區都找
    const cities = input.includes(city) ? [city] : [city, ...CITIES.filter((name) => name !== city && name.startsWith(prefix))];
    for (const nameOf of [(town) => town, shortName]) {
      for (const name of cities) {
        const town = TOWNS[name].find((item) => rest.includes(nameOf(item)));
        if (town) return name + town;
      }
    }
    return city;
  }
  // 沒寫縣市：名稱要寫完整（三重區），或是「三重天氣」這種有提到天氣的
  const words = input.replace(WEATHER_WORDS, '').replace(new RegExp(WEEK_WORDS, 'g'), '').replace(FILLER_WORDS, '');
  const asked = WEATHER_WORDS.test(input);
  const places = CITIES.flatMap((name) =>
    TOWNS[name].filter((town) => town.length > 2 && (input.includes(town) || (asked && words === shortName(town)))).map((town) => name + town));
  // 好幾個縣市都有同名的地區時（例如中山區），選臺北市；臺北市沒有就請對方寫清楚
  return places.length === 1 ? places[0] : (places.find((place) => place.startsWith('臺北市')) ?? null);
}

// 把一週預報（每 12 小時一段）整理成一天一筆
export function parseWeek(data) {
  const location = data?.records?.Locations?.[0]?.Location?.[0];
  if (!location) throw new Error('氣象署回傳的資料中沒有這個縣市');

  // 用開始時間對照各項資料；氣象署沒提供的數值會是「-」
  const read = (name, key) => {
    const element = location.WeatherElement.find(({ ElementName }) => ElementName === name);
    return new Map((element?.Time ?? []).map((time) => [time.StartTime, time.ElementValue[0][key]]));
  };
  const weather = read('天氣現象', 'Weather');
  const rain = read('12小時降雨機率', 'ProbabilityOfPrecipitation');
  const min = read('最低溫度', 'MinTemperature');
  const max = read('最高溫度', 'MaxTemperature');
  const feelsMin = read('最低體感溫度', 'MinApparentTemperature');
  const feelsMax = read('最高體感溫度', 'MaxApparentTemperature');
  const humidity = read('平均相對濕度', 'RelativeHumidity');
  const uv = read('紫外線指數', 'UVIndex');

  const days = Map.groupBy(weather.keys(), (start) => start.slice(0, 10));
  return {
    city: location.LocationName,
    days: [...days].map(([date, starts]) => {
      const hourOf = (start) => Number(start.slice(11, 13));
      const isNight = (start) => hourOf(start) >= 18 || hourOf(start) < 6; // 半夜查詢時，第一段可能從 0 點開始
      const daytime = starts.find((start) => !isNight(start));
      const night = starts.findLast(isNight);
      const main = daytime ?? night; // 和氣象署網站一樣用白天（6 點到 18 點）的預報，只剩晚上時才用晚上的
      const chances = starts.map((start) => rain.get(start)).filter((value) => /^\d+$/.test(value));
      const nightRain = daytime && night && !weather.get(daytime).includes('雨') && weather.get(night).includes('雨');
      return {
        date, // 例：2026-12-29
        nightOnly: !daytime, // 傍晚以後查詢，今天就只剩晚上
        weather: weather.get(main) + (nightRain ? '，晚雨' : ''),
        rain: chances.length ? Math.max(...chances.map(Number)) : null, // 沒有資料時是 null
        min: Number(min.get(main)),
        max: Number(max.get(main)),
        uv: uv.get(daytime) ?? null,
        humidity: humidity.get(main) ?? null,
        feels: feelsMin.size ? `${feelsMin.get(main)}～${feelsMax.get(main)}°` : null,
      };
    }),
  };
}

// 逐時預報：每小時氣溫和每 3 小時降雨機率，時間都轉成毫秒
export function parseHourly(data) {
  const location = data?.records?.Locations?.[0]?.Location?.[0];
  if (!location) throw new Error('氣象署回傳的資料中沒有這個縣市');
  const read = (name) => location.WeatherElement.find((element) => element.ElementName === name)?.Time ?? [];
  // 其他資料只需要目前的數值，轉成 [{ time, value }]
  const series = (name, key) =>
    read(name).map((time) => ({ time: Date.parse(time.DataTime ?? time.StartTime), value: time.ElementValue[0][key] }));
  return {
    weather: series('天氣現象', 'Weather'),
    humidity: series('相對濕度', 'RelativeHumidity'),
    wind: series('風速', 'BeaufortScale'),
    temps: read('溫度').map((time) => ({
      time: Date.parse(time.DataTime),
      value: Number(time.ElementValue[0].Temperature),
    })),
    rains: read('3小時降雨機率')
      .map((time) => ({
        start: Date.parse(time.StartTime),
        end: Date.parse(time.EndTime),
        value: Number(time.ElementValue[0].ProbabilityOfPrecipitation),
      }))
      .filter(({ value }) => Number.isFinite(value)),
  };
}

// 只留下從這個小時開始的 24 小時；now 是這個小時的天氣
export function next24Hours({ temps, rains, ...others }, now = Date.now()) {
  const begin = Math.floor(now / 3_600_000) * 3_600_000;
  const finish = begin + 24 * 3_600_000;
  const result = {
    temps: temps.filter(({ time }) => time >= begin && time <= finish),
    rains: rains.filter(({ start, end }) => end > begin && start < finish),
  };
  if (result.temps.length < 8) throw new Error('逐時預報資料不足');
  const current = (list = []) => (list.findLast(({ time }) => time <= begin) ?? list[0])?.value ?? null;
  result.now = {
    temp: result.temps[0].value,
    rain: result.rains[0]?.value ?? null,
    weather: current(others.weather),
    humidity: current(others.humidity),
    wind: current(others.wind)?.replace(/\D/g, '') ?? null, // 「<= 1」→「1」
  };
  return result;
}

// 取出某一天 0 點到 24 點的逐時資料；氣象署只提供約 3 天，資料不夠時回傳 null
export function hoursOfDay(hourly, date) {
  const begin = Date.parse(`${date}T00:00:00+08:00`);
  const finish = begin + 24 * 3_600_000;
  const temps = hourly?.temps.filter(({ time }) => time >= begin && time <= finish) ?? [];
  if (temps.length < 8 || temps[0].time !== begin || temps.at(-1).time < finish - 3 * 3_600_000) return null;
  return { temps, rains: hourly.rains.filter(({ start, end }) => end > begin && start < finish) };
}

async function downloadForecast(key, dataset, query, parse) {
  const params = new URLSearchParams({ Authorization: process.env.CWA_API_KEY, ...query });
  const res = await fetch(`${API_URL}/${dataset}?${params}`, { signal: AbortSignal.timeout(10_000) });
  if (res.status === 401) throw new Error('氣象署授權碼錯誤，請檢查 .env 的 CWA_API_KEY');
  if (!res.ok) throw new Error(`氣象署 API 回應錯誤：${res.status}`);

  const forecast = parse(await res.json());
  cache.set(key, { time: Date.now(), forecast });
  return forecast;
}

async function fetchForecast(dataset, query, parse) {
  const key = `${dataset} ${Object.values(query)[0]}`;
  const cached = cache.get(key);
  const age = cached ? Date.now() - cached.time : Infinity;
  if (age < CACHE_MS) return cached.forecast;
  if (!loading.has(key)) loading.set(key, downloadForecast(key, dataset, query, parse).finally(() => loading.delete(key)));
  if (age > OLD_MS) return loading.get(key);
  loading.get(key).catch((err) => console.error('天氣更新失敗，先用剛才的：', err.message));
  return cached.forecast;
}

const townDataset = (city, offset) => `F-D0047-${String(TOWN_DATA[city].id + offset).padStart(3, '0')}`;

export function getWeekForecast(place) {
  const [city, town] = splitPlace(place);
  if (!town) return fetchForecast(DATASET_WEEK, { LocationName: city }, parseWeek);
  // 氣象署只回傳「三重區」，補上縣市才分得出是哪裡
  return fetchForecast(townDataset(city, 2), { LocationName: town }, (data) => ({ ...parseWeek(data), city: place }));
}

export function getHourly(place) {
  const [city, town] = splitPlace(place);
  return fetchForecast(town ? townDataset(city, 0) : DATASET_HOURLY, { LocationName: town || city }, parseHourly);
}
