// 負責：產生要回覆給 LINE 使用者的訊息

// 快速回覆按鈕（LINE 規定最多 13 個）
const QUICK_CITIES = [
  '臺北市', '新北市', '桃園市', '新竹市', '臺中市', '彰化縣', '嘉義市',
  '臺南市', '高雄市', '屏東縣', '宜蘭縣', '花蓮縣', '臺東縣',
];

const quickReply = {
  items: QUICK_CITIES.map((city) => ({
    type: 'action',
    action: { type: 'message', label: city, text: `${city}天氣` },
  })),
};

export function textMessage(text) {
  return { type: 'text', text, quickReply };
}

export function helpMessage() {
  return textMessage(
    '☀️ 天氣小幫手\n\n請輸入縣市名稱，例如：\n・臺中\n・高雄天氣\n・新竹縣\n\n也可以直接點下方按鈕查詢 👇',
  );
}

export function weatherIcon(weather) {
  if (weather.includes('雷')) return '⛈️';
  if (weather.includes('雪')) return '❄️';
  if (weather.includes('雨')) return '🌧️';
  if (weather.includes('晴')) return weather.includes('雲') ? '⛅' : '☀️';
  return '☁️';
}

// 「2026-12-28 18:00:00」→「12/28 18:00」
function shortTime(time) {
  return time.slice(5, 16).replace('-', '/');
}

function row(label, value) {
  return {
    type: 'box',
    layout: 'horizontal',
    contents: [
      { type: 'text', text: label, size: 'sm', color: '#666666', flex: 2 },
      { type: 'text', text: value, size: 'sm', color: '#222222', flex: 3, wrap: true, align: 'end' },
    ],
  };
}

function bubble(city, period) {
  return {
    type: 'bubble',
    size: 'kilo',
    header: {
      type: 'box',
      layout: 'vertical',
      backgroundColor: '#1F6FB2',
      contents: [
        { type: 'text', text: city, color: '#FFFFFF', size: 'xl', weight: 'bold' },
        {
          type: 'text',
          text: `${shortTime(period.start)} ～ ${shortTime(period.end)}`,
          color: '#FFFFFF',
          size: 'xs',
        },
      ],
    },
    body: {
      type: 'box',
      layout: 'vertical',
      spacing: 'md',
      contents: [
        {
          type: 'text',
          text: `${weatherIcon(period.weather)} ${period.weather}`,
          size: 'lg',
          weight: 'bold',
          wrap: true,
        },
        row('溫度', `${period.min}～${period.max}°C`),
        row('降雨機率', `${period.rain}%`),
        row('舒適度', period.comfort),
        ...(Number(period.rain) >= 50
          ? [{ type: 'text', text: '☂️ 記得帶傘！', size: 'sm', color: '#B3420F' }]
          : []),
      ],
    },
    footer: {
      type: 'box',
      layout: 'vertical',
      contents: [
        { type: 'text', text: '資料來源：中央氣象署', size: 'xxs', color: '#666666', align: 'end' },
      ],
    },
  };
}

// 每個預報時段一張卡片，可左右滑動
export function forecastMessage({ city, periods }) {
  const first = periods[0];
  return {
    type: 'flex',
    altText: `${city}：${first.weather}，${first.min}～${first.max}°C，降雨機率 ${first.rain}%`,
    contents: { type: 'carousel', contents: periods.map((period) => bubble(city, period)) },
    quickReply,
  };
}
