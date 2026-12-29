// 圖文選單的圖案：平塗色塊，像老戲院海報（只有 richmenu.js 會用到）
// 在 texts.js 用 icon: "art:名稱" 選圖案；back 是那一格的底色，text 是字的顏色，draw 是 400x400 的圖
const INK = '#1D1B19';
const WHITE = '#FFFFFF';
const RED = '#C8322B';
const YELLOW = '#F4B81C';
const BLUE = '#1F56A5';

const rect = (x, y, w, h, fill, more = '') => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}" ${more}/>`;
const circle = (x, y, r, fill) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}"/>`;
const path = (d, fill, more = '') => `<path d="${d}" fill="${fill}" ${more}/>`;

// 中間有方孔的古錢
const coin = (x, y, r) => circle(x, y, r, YELLOW) + `<circle cx="${x}" cy="${y}" r="${r * 0.82}" fill="none" stroke="${INK}" stroke-width="6"/>` + rect(x - r * 0.26, y - r * 0.26, r * 0.52, r * 0.52, INK);
// K 線：中心 x、影線上下、實體上下
const candle = (x, top, bottom, high, low, fill) => rect(x - 4, top, 8, bottom - top, fill) + rect(x - 24, high, 48, low - high, fill);

export const ART = {
  // 太陽、雲和雨
  sun: { back: BLUE, text: WHITE, draw: circle(255, 150, 130, YELLOW)
    + path('M60 300a62 62 0 0 1 20-121a88 88 0 0 1 164-22a72 72 0 0 1 98 62a42 42 0 0 1-6 81z', WHITE)
    + [90, 165, 240, 315].map((x) => path(`M${x} 325h16l-26 62h-16z`, WHITE)).join('') },
  // 一把傘，下面躲兩個人
  umbrella: { back: RED, text: WHITE, draw: rect(110, 190, 84, 130, INK, 'rx="26"') + rect(206, 190, 84, 130, YELLOW, 'rx="26"')
    + [122, 160].map((x) => rect(x, 310, 22, 80, INK)).join('') + [218, 256].map((x) => rect(x, 310, 22, 80, WHITE)).join('')
    + [112, 150].map((x) => rect(x, 380, 36, 16, INK)).join('') + [214, 252].map((x) => rect(x, 380, 36, 16, INK)).join('')
    + rect(196, 20, 8, 200, INK)
    + path('M20 212A180 172 0 0 1 380 212Q350 178 320 212Q290 178 260 212Q230 178 200 212Q170 178 140 212Q110 178 80 212Q50 178 20 212z', WHITE)
    + path('M200 40Q132 90 140 212Q170 178 200 212z', '#E9E3D8') },
  // 台鐵車頭正面
  tra: { back: '#174B7D', text: WHITE, draw: path('M70 400V120Q70 40 150 40H250Q330 40 330 120V400z', WHITE)
    + path('M94 210V130Q94 66 156 66H244Q306 66 306 130V210z', INK) + rect(196, 66, 8, 144, WHITE)
    + rect(70, 232, 260, 46, YELLOW) + circle(116, 318, 20, YELLOW) + circle(284, 318, 20, YELLOW) + rect(150, 302, 100, 32, RED) + rect(70, 360, 260, 40, INK) },
  // 高鐵車頭側面
  thsr: { back: '#EE7B1B', text: INK, draw: path('M400 120H270Q170 126 92 214Q40 272 28 316Q26 330 44 330H400z', WHITE)
    + path('M400 246H78Q52 276 40 300H400z', INK) + path('M400 262H70L56 284H400z', RED)
    + path('M246 150Q196 164 158 206H236Q246 206 246 196z', INK) + rect(286, 156, 50, 50, INK, 'rx="10"') + rect(354, 156, 50, 50, INK, 'rx="10"')
    + rect(0, 346, 400, 12, INK) },
  // 數字鍵盤
  keypad: { back: '#1B7A5A', text: WHITE, draw: [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n, i) => {
    const [x, y] = [28 + (i % 3) * 122, 28 + Math.floor(i / 3) * 122];
    return rect(x, y, 104, 104, n === 5 ? YELLOW : WHITE) + `<text x="${x + 52}" y="${y + 76}" text-anchor="middle" font-size="68" fill="${INK}">${n}</text>`;
  }).join('') },
  // 一張發票
  receipt: { back: YELLOW, text: INK, draw: `<g transform="rotate(7 200 200)">${path('M80 20H320V372L300 352L280 372L260 352L240 372L220 352L200 372L180 352L160 372L140 352L120 372L100 352L80 372z', WHITE)}`
    + rect(110, 56, 180, 30, INK) + rect(110, 110, 120, 12, INK) + rect(110, 138, 180, 12, INK)
    + `<text x="200" y="240" text-anchor="middle" font-size="84" fill="${RED}">888</text>` + rect(110, 272, 180, 12, INK) + rect(110, 300, 90, 12, INK) + '</g>' },
  // 古錢
  coins: { back: RED, text: WHITE, draw: coin(270, 120, 96) + coin(130, 250, 112) + coin(318, 300, 84) },
  // 報紙
  news: { back: '#E4E6E3', text: INK, draw: `<g transform="rotate(-7 200 200)">${rect(40, 50, 330, 330, INK)}${rect(28, 38, 330, 330, WHITE)}${rect(52, 62, 282, 54, RED)}${rect(52, 136, 130, 110, INK)}`
    + [136, 164, 192, 220].map((y) => rect(202, y, 132, 14, INK)).join('') + [268, 296, 324].map((y) => rect(52, y, 282, 14, INK)).join('') + '</g>' },
  // K 線（紅漲綠跌）
  stock: { back: '#23272E', text: WHITE, draw: candle(60, 220, 390, 260, 360, '#E5483F') + candle(130, 170, 330, 200, 300, '#E5483F') + candle(200, 190, 340, 220, 310, '#37A36B') + candle(270, 90, 280, 120, 250, '#E5483F') + candle(340, 20, 190, 50, 160, '#E5483F') },
  // 場記板
  film: { back: YELLOW, text: INK, draw: `<g transform="rotate(-14 50 150)">${rect(40, 84, 330, 62, INK)}${[70, 150, 230, 310].map((x) => path(`M${x} 84h38l-30 62h-38z`, WHITE)).join('')}</g>`
    + rect(40, 158, 330, 222, INK) + rect(66, 226, 278, 8, WHITE) + rect(66, 296, 278, 8, WHITE) + rect(200, 234, 8, 62, WHITE) + path('M184 180l40 0l-20 28z', WHITE) },
  // 橡皮擦
  eraser: { back: '#E89AAB', text: INK, draw: path('M20 330Q120 280 220 330T400 320V372Q300 400 210 372T20 380z', WHITE)
    + `<g transform="rotate(-32 210 200)">${rect(70, 130, 280, 130, WHITE)}${rect(160, 130, 190, 130, BLUE)}${rect(196, 130, 22, 130, WHITE)}</g>` },
};

// 不是用上面的圖案時（例如表情符號），依照位置輪流用這些底色
export const PLAIN = [[BLUE, WHITE], [YELLOW, INK], ['#1B7A5A', WHITE], [RED, WHITE]].map(([back, text]) => ({ back, text }));

export const artSvg = (name) => `<svg viewBox="0 0 400 400">${ART[name].draw}</svg>`;
