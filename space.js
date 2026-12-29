// 圖文選單的星空背景，每個分頁一顆不同的星球（只有 richmenu.js 會用到）
import { AI, INVOICE, RAIL, WEATHER } from './mode.js';

// sky 是星空的深淺兩色，glow 是星雲；planet 由亮到暗；x、y、r 是星球的位置與大小
// texture 是表面花紋的粗細：橫向小、直向大就會變成一條一條的橫紋
const SCENES = {
  // 地球：藍色海洋、綠色陸地和白雲
  [WEATHER]: { sky: ['#123A6B', '#050B1C'], glow: '#2F8FE0', planet: ['#6FC3FF', '#1C6FD0', '#062257'], x: 1250, y: 610, r: 400, texture: '0.004 0.006', land: '#4FA65B', clouds: true },
  // 土星：有環和橫紋
  [RAIL]: { sky: ['#40246B', '#0D0620'], glow: '#A45CE0', planet: ['#FFE3AE', '#D99A55', '#4F2A1C'], x: 1250, y: 540, r: 270, texture: '0.0008 0.022', land: '#A8632F', ring: '#F0CF98' },
  // 月球：灰白色和隕石坑
  [INVOICE]: { sky: ['#0F4A4A', '#04141A'], glow: '#2FBF9B', planet: ['#F4F1E6', '#B9B5A8', '#3B3D40'], x: 1667, y: 560, r: 350, texture: '0.007 0.007', land: '#8B887E', craters: true },
  // 火星：紅色
  [AI]: { sky: ['#5A1F3A', '#16060F'], glow: '#F0605A', planet: ['#FFB183', '#D2552F', '#4A130F'], x: 1250, y: 580, r: 360, texture: '0.003 0.010', land: '#8A2C1B' },
};

// 固定的亂數，每次產生的星星位置都一樣
function randomFrom(seed) {
  let value = seed;
  return () => (value = (value * 16807) % 2147483647) / 2147483647;
}

function stars(random, width, height) {
  return Array.from({ length: 170 }, (_, i) => {
    const [x, y] = [random() * width, random() * height].map(Math.round);
    const opacity = (0.35 + random() * 0.65).toFixed(2);
    if (i % 17) return `<circle cx="${x}" cy="${y}" r="${(1.2 + random() * 2.8).toFixed(1)}" fill="#fff" opacity="${opacity}"/>`;
    const s = 14 + random() * 14; // 少數幾顆畫成十字星，放在分頁和圖示之間，才不會壓到字
    const top = Math.round(225 + random() * 65);
    return `<path d="M${x} ${top - s}Q${x} ${top} ${x + s} ${top}Q${x} ${top} ${x} ${top + s}Q${x} ${top} ${x - s} ${top}Q${x} ${top} ${x} ${top - s}Z" fill="#fff"/>`;
  }).join('');
}

function craters(random, { x, y, r }) {
  return Array.from({ length: 16 }, () => {
    const angle = random() * Math.PI * 2;
    const distance = Math.sqrt(random()) * r * 0.88;
    const size = r * (0.04 + random() * 0.1);
    const [cx, cy] = [x + Math.cos(angle) * distance, y + Math.sin(angle) * distance];
    return `<circle cx="${cx}" cy="${cy}" r="${size}" fill="#fff" opacity=".35"/><circle cx="${cx - size * 0.12}" cy="${cy - size * 0.12}" r="${size * 0.9}" fill="#77756E" opacity=".75"/>`;
  }).join('');
}

export function spaceSvg(mode, width, height) {
  const scene = SCENES[mode];
  const { sky, glow, planet, x, y, r, texture, land, clouds, ring } = scene;
  const random = randomFrom(2026 + x + r);
  // 花紋：把雲霧狀的雜訊變成一塊一塊的顏色
  const pattern = (id, frequency, color, seed, cut) => `<filter id="${id}" x="0" y="0" width="1" height="1">
    <feTurbulence type="fractalNoise" baseFrequency="${frequency}" numOctaves="4" seed="${seed}"/>
    <feColorMatrix values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  7 0 0 0 ${cut}" result="shape"/>
    <feFlood flood-color="${color}"/><feComposite in2="shape" operator="in"/></filter>`;
  const surface = (id) => `<rect x="${x - r}" y="${y - r}" width="${r * 2}" height="${r * 2}" filter="url(#${id})"/>`;
  // 土星環分成前後兩半，後半在星球後面
  const halfRing = (sweep) => !ring ? '' : `<g transform="rotate(-14 ${x} ${y})" fill="none" stroke="${ring}">${[[2.35, 26, 0.55], [2.1, 44, 0.85], [1.8, 60, 0.6], [1.52, 24, 0.35]]
    .map(([k, w, o]) => `<path d="M${x - r * k} ${y}A${r * k} ${r * k * 0.24} 0 0 ${sweep} ${x + r * k} ${y}" stroke-width="${w * 0.6}" opacity="${o}"/>`).join('')}</g>`;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" style="position:absolute;left:0;top:0">
  <defs>
    <radialGradient id="sky" cx=".5" cy=".6" r=".75"><stop stop-color="${sky[0]}"/><stop offset="1" stop-color="${sky[1]}"/></radialGradient>
    <radialGradient id="glow"><stop stop-color="${glow}" stop-opacity=".5"/><stop offset="1" stop-color="${glow}" stop-opacity="0"/></radialGradient>
    <radialGradient id="air"><stop offset=".8" stop-color="${planet[0]}" stop-opacity=".6"/><stop offset="1" stop-color="${planet[0]}" stop-opacity="0"/></radialGradient>
    <radialGradient id="body" cx=".32" cy=".25" r=".9"><stop stop-color="${planet[0]}"/><stop offset=".5" stop-color="${planet[1]}"/><stop offset="1" stop-color="${planet[2]}"/></radialGradient>
    <radialGradient id="shade" cx=".32" cy=".25" r=".9"><stop offset=".35" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".8"/></radialGradient>
    <clipPath id="disc"><circle cx="${x}" cy="${y}" r="${r}"/></clipPath>
    ${pattern('land', texture, land, 8, -3.4)}${clouds ? pattern('clouds', '0.004 0.014', '#FFFFFF', 21, -3.9) : ''}
  </defs>
  <rect width="${width}" height="${height}" fill="url(#sky)"/>
  <ellipse cx="380" cy="640" rx="800" ry="420" fill="url(#glow)"/><ellipse cx="2200" cy="180" rx="750" ry="380" fill="url(#glow)"/>
  ${stars(random, width, height)}
  ${halfRing(1)}
  <circle cx="${x}" cy="${y}" r="${r * 1.15}" fill="url(#air)"/>
  <circle cx="${x}" cy="${y}" r="${r}" fill="url(#body)"/>
  <g clip-path="url(#disc)"><g opacity=".8">${surface('land')}</g>${clouds ? `<g opacity=".75">${surface('clouds')}</g>` : ''}${scene.craters ? craters(random, scene) : ''}</g>
  <circle cx="${x}" cy="${y}" r="${r}" fill="url(#shade)"/>
  ${halfRing(0)}
  <circle cx="${x}" cy="${y}" r="${r}" fill="${sky[1]}" opacity=".28"/>
</svg>`;
}
