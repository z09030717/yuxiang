// 負責：把逐時預報畫成曲線圖（PNG），橘線是氣溫，藍柱是降雨機率
// 圖片裡只放數字，中文說明放在 LINE 卡片上，這樣不用附上很大的中文字型
import { createRequire } from 'node:module';
import { Resvg } from '@resvg/resvg-js';

const FONT = createRequire(import.meta.url).resolve('dejavu-fonts-ttf/ttf/DejaVuSans.ttf');
const HOUR = 60 * 60 * 1000;

// 圖片大小和各區塊的位置，單位是像素
export const WIDTH = 1000;
export const HEIGHT = 600;
const LEFT = 50;
const RIGHT = 950;
const TEMP_TOP = 90;
const TEMP_BOTTOM = 330;
const RAIN_TOP = 420;
const RAIN_BOTTOM = 530;

// 平滑曲線，而且不會超過實際的最高、最低溫
function curve(points) {
  const slopes = points.slice(1).map((p, i) => (p.y - points[i].y) / (p.x - points[i].x));
  const tangents = points.map((_, i) => {
    const before = slopes[i - 1];
    const after = slopes[i];
    if (before === undefined || after === undefined || before * after <= 0) return 0;
    return (2 * before * after) / (before + after);
  });
  return points.slice(1).reduce((path, p, i) => {
    const from = points[i];
    const third = (p.x - from.x) / 3;
    return `${path} C${from.x + third},${from.y + tangents[i] * third} ${p.x - third},${p.y - tangents[i + 1] * third} ${p.x},${p.y}`;
  }, `M${points[0].x},${points[0].y}`);
}

const text = (x, y, content, size, color, extra = '') =>
  `<text x="${x}" y="${y}" font-size="${size}" fill="${color}" text-anchor="middle" ${extra}>${content}</text>`;

// temps：[{ time, value }]，rains：[{ start, end, value }]，時間都是毫秒
export function chartSvg({ temps, rains }) {
  const begin = temps[0].time;
  const finish = temps.at(-1).time;
  const x = (time) => LEFT + ((time - begin) / (finish - begin)) * (RIGHT - LEFT);

  const values = temps.map(({ value }) => value);
  const low = Math.min(...values);
  // 溫差很小時至少用 6 度當刻度，避免只差 1 度看起來像暴漲
  const range = Math.max(Math.max(...values) - low, 6);
  const y = (value) => TEMP_BOTTOM - ((value - low) / range) * (TEMP_BOTTOM - TEMP_TOP);

  const points = temps.map(({ time, value }) => ({ x: x(time), y: y(value) }));
  const line = curve(points);
  const taiwan = (time) => new Date(time + 8 * HOUR);
  const parts = [];

  for (const { start, end, value } of rains) {
    const from = x(Math.max(start, begin));
    const to = x(Math.min(end, finish));
    if (to - from < 20) continue;
    const height = (value / 100) * (RAIN_BOTTOM - RAIN_TOP);
    parts.push(
      `<rect x="${from + 4}" y="${RAIN_BOTTOM - height}" width="${to - from - 8}" height="${height}" rx="4" fill="#5BA4E6"/>`,
    );
    if (to - from >= 60) parts.push(text((from + to) / 2, RAIN_BOTTOM - height - 10, `${value}%`, 26, '#1F6FB2'));
  }

  temps.forEach(({ time, value }, i) => {
    const date = taiwan(time);
    if (date.getUTCHours() === 0) {
      // 跨日的分隔線
      parts.push(
        `<line x1="${points[i].x}" x2="${points[i].x}" y1="50" y2="${RAIN_BOTTOM}" stroke="#BBBBBB" stroke-width="2" stroke-dasharray="6 6"/>`,
        text(points[i].x, 36, `${date.getUTCMonth() + 1}/${date.getUTCDate()}`, 26, '#666666'),
      );
    }
    if (i % 3 !== 0) return;
    parts.push(
      `<circle cx="${points[i].x}" cy="${points[i].y}" r="7" fill="#FFFFFF" stroke="#E8743B" stroke-width="4"/>`,
      text(points[i].x, points[i].y - 20, `${value}°`, 30, '#B3420F', 'stroke="#FFFFFF" stroke-width="6" paint-order="stroke"'),
      text(points[i].x, 575, `${String(date.getUTCHours()).padStart(2, '0')}:00`, 24, '#444444'),
    );
  });

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" font-family="DejaVu Sans">
<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#F5A371" stop-opacity="0.55"/><stop offset="1" stop-color="#F5A371" stop-opacity="0.05"/></linearGradient></defs>
<rect width="100%" height="100%" fill="#FFFFFF"/>
<path d="${line} L${RIGHT},${TEMP_BOTTOM + 40} L${LEFT},${TEMP_BOTTOM + 40} Z" fill="url(#g)"/>
<line x1="${LEFT}" x2="${RIGHT}" y1="${RAIN_BOTTOM}" y2="${RAIN_BOTTOM}" stroke="#CCCCCC" stroke-width="2"/>
<path d="${line}" fill="none" stroke="#E8743B" stroke-width="6" stroke-linecap="round"/>
${parts.join('\n')}
</svg>`;
}

export function chartPng(hourly) {
  const font = { fontFiles: [FONT], loadSystemFonts: false, defaultFontFamily: 'DejaVu Sans' };
  return new Resvg(chartSvg(hourly), { font }).render().asPng();
}
