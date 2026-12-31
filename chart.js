// 負責：把逐時預報畫成曲線圖（PNG），黃線是氣溫，最下面的藍字是降雨機率
// 圖片裡只放數字，中文說明放在 LINE 卡片上，這樣不用附上很大的中文字型
import { createRequire } from 'node:module';
import { Resvg } from '@resvg/resvg-js';

const FONT = createRequire(import.meta.url).resolve('dejavu-fonts-ttf/ttf/DejaVuSans.ttf');
const HOUR = 60 * 60 * 1000;

// 圖片大小和各區塊的位置，單位是像素
export const WIDTH = 1000;
export const HEIGHT = 400;
const LEFT = 50;
const RIGHT = 950;
const TEMP_TOP = 90;
const TEMP_BOTTOM = 200;
const AREA_BOTTOM = 270;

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

  temps.forEach(({ time, value }, i) => {
    const date = taiwan(time);
    if (date.getUTCHours() === 0 && i > 0 && i < temps.length - 1) {
      // 跨日的分隔線
      parts.push(
        `<line x1="${points[i].x}" x2="${points[i].x}" y1="44" y2="${AREA_BOTTOM}" stroke="#5F6368" stroke-width="2" stroke-dasharray="6 6"/>`,
        text(points[i].x, 32, `${date.getUTCMonth() + 1}/${date.getUTCDate()}`, 26, '#9AA0A6'),
      );
    }
    if ((time - begin) % (3 * HOUR) !== 0) return;
    const rain = rains.find(({ start, end }) => time >= start && time < end);
    parts.push(
      text(points[i].x, points[i].y - 18, `${value}°`, 32, '#E8EAED', 'stroke="#202124" stroke-width="6" paint-order="stroke"'),
      text(points[i].x, 316, `${String(date.getUTCHours()).padStart(2, '0')}:00`, 26, '#BDC1C6'),
    );
    if (rain) parts.push(text(points[i].x, 366, `${rain.value}%`, 28, '#8AB4F8'));
  });

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" font-family="DejaVu Sans">
<rect width="100%" height="100%" fill="#202124"/>
<path d="${line} L${RIGHT},${AREA_BOTTOM} L${LEFT},${AREA_BOTTOM} Z" fill="#FFCC00" fill-opacity="0.25"/>
<path d="${line}" fill="none" stroke="#FFCC00" stroke-width="5" stroke-linecap="round"/>
${parts.join('\n')}
</svg>`;
}

// 一週最高溫（黃線）和最低溫（藍線），並標出 date 那一天
export function weekSvg(days, date) {
  const x = (i) => 90 + (i * 820) / (days.length - 1);
  const all = days.flatMap(({ min, max }) => [min, max]);
  const low = Math.min(...all);
  const range = Math.max(Math.max(...all) - low, 6);
  const y = (value) => 270 - ((value - low) / range) * 180;
  const line = (key, color) =>
    `<path d="${curve(days.map((day, i) => ({ x: x(i), y: y(day[key]) })))}" fill="none" stroke="${color}" stroke-width="5" stroke-linecap="round"/>`;
  const parts = days.flatMap((day, i) => {
    const active = day.date === date;
    return [
      text(x(i), y(day.max) - 18, `${day.max}°`, active ? 38 : 30, active ? '#FFCC00' : '#E8EAED'),
      text(x(i), y(day.min) + 40, `${day.min}°`, active ? 38 : 30, active ? '#8AB4F8' : '#9AA0A6'),
      text(x(i), 368, `${Number(day.date.slice(5, 7))}/${Number(day.date.slice(8))}`, 26, active ? '#FFFFFF' : '#9AA0A6'),
    ];
  });
  const active = days.findIndex((day) => day.date === date);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" font-family="DejaVu Sans">
<rect width="100%" height="100%" fill="#202124"/>
${active < 0 ? '' : `<rect x="${x(active) - 58}" y="20" width="116" height="364" rx="16" fill="#3C4043"/>`}
${line('max', '#FFCC00')}
${line('min', '#8AB4F8')}
${parts.join('\n')}
</svg>`;
}

// isBig：卡片縮小時，圖裡的字要放大才看得清楚；時間只寫「03」，不然會擠在一起
export function toPng(svg, isBig = false) {
  if (isBig) svg = svg.replace(/font-size="(\d+)"/g, (_, size) => `font-size="${Math.round(size * 1.35)}"`).replace(/>(\d\d):00</g, '>$1<');
  const font = { fontFiles: [FONT], loadSystemFonts: false, defaultFontFamily: 'DejaVu Sans' };
  return new Resvg(svg, { font }).render().asPng();
}
