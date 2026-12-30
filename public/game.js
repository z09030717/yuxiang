// 熊練等：打怪、升級、買裝備、打魔王。想調整難度或改怪物，改最上面這幾段就好
// 圖示放在 public/game 資料夾（微軟 Fluent Emoji，MIT 授權），icon 就是檔名

// hp 血量、atk 攻擊、def 防禦、exp 打贏給的經驗、gold 打贏給的金幣；level 是建議等級，只是提示
export const AREAS = [
  {
    name: '森林', level: 1, sky: '#8FC7E8', ground: '#5E8F4A',
    monsters: [
      { name: '生氣蘑菇', icon: 'mushroom', hp: 22, atk: 6, def: 0, exp: 6, gold: 6 },
      { name: '野蜂', icon: 'honeybee', hp: 16, atk: 8, def: 0, exp: 7, gold: 7 },
    ],
    boss: { name: '大野豬', icon: 'boar', hp: 110, atk: 13, def: 2, exp: 40, gold: 60 },
  },
  {
    name: '河邊', level: 6, sky: '#F2C48D', ground: '#3F7F93',
    monsters: [
      { name: '硬殼蟹', icon: 'crab', hp: 70, atk: 19, def: 5, exp: 18, gold: 14 },
      { name: '鱷魚', icon: 'crocodile', hp: 85, atk: 22, def: 3, exp: 22, gold: 17 },
    ],
    boss: { name: '八爪怪', icon: 'octopus', hp: 260, atk: 28, def: 6, exp: 120, gold: 200 },
  },
  {
    name: '洞穴', level: 12, sky: '#3B3550', ground: '#5B4A3E',
    monsters: [
      { name: '吸血蝙蝠', icon: 'bat', hp: 120, atk: 36, def: 8, exp: 45, gold: 32 },
      { name: '毒蜘蛛', icon: 'spider', hp: 150, atk: 40, def: 10, exp: 54, gold: 38 },
    ],
    boss: { name: '巨蟒', icon: 'snake', hp: 520, atk: 50, def: 14, exp: 300, gold: 500 },
  },
  {
    name: '雪山', level: 18, sky: '#9DB4CE', ground: '#E3EBF2',
    monsters: [
      { name: '雪狼', icon: 'wolf', hp: 210, atk: 56, def: 14, exp: 105, gold: 70 },
      { name: '壞雪人', icon: 'snowman', hp: 260, atk: 60, def: 18, exp: 125, gold: 80 },
    ],
    boss: { name: '長毛象', icon: 'mammoth', hp: 950, atk: 74, def: 24, exp: 700, gold: 1200 },
  },
  {
    name: '火山', level: 25, sky: '#5A1F1C', ground: '#2E2626',
    monsters: [
      { name: '火蠍', icon: 'scorpion', hp: 320, atk: 80, def: 22, exp: 220, gold: 130 },
      { name: '火焰怪', icon: 'fire', hp: 380, atk: 86, def: 26, exp: 260, gold: 150 },
    ],
    boss: { name: '火龍', icon: 'dragon', hp: 1200, atk: 90, def: 34, exp: 1500, gold: 3000 },
  },
];

// 裝備要照順序買；power 是加多少攻擊或防禦
export const WEAPONS = [
  { name: '熊掌', power: 0 }, { name: '木棒', power: 3, price: 40 }, { name: '石斧', power: 8, price: 180 },
  { name: '鐵爪', power: 15, price: 500 }, { name: '冰錘', power: 24, price: 1300 }, { name: '龍牙', power: 36, price: 3000 },
];
export const ARMORS = [
  { name: '熊毛', power: 0 }, { name: '樹皮', power: 2, price: 40 }, { name: '龜殼', power: 5, price: 180 },
  { name: '鐵甲', power: 10, price: 500 }, { name: '雪衣', power: 16, price: 1300 }, { name: '龍鱗', power: 24, price: 3000 },
];
export const HONEY = { price: 15, max: 5, heal: 0.5 }; // 一罐補一半的血，最多帶 5 罐
export const BOSS_WINS = 5; // 同一張地圖打贏幾隻小怪，才能挑戰魔王
export const RAGE = 3; // 普通攻擊幾次，才能用「重擊」
const MAX_LEVEL = 50;

// ===== 規則 =====
export const newHero = () => ({ level: 1, exp: 0, hp: 40, gold: 0, weapon: 0, armor: 0, honey: 2, wins: AREAS.map(() => 0), cleared: 0 });
export const needExp = (level) => Math.round(10 * level ** 1.5);
export const statsOf = ({ level, weapon, armor }) => ({
  maxHp: 40 + 10 * (level - 1),
  atk: 8 + 2 * (level - 1) + WEAPONS[weapon].power,
  def: level - 1 + ARMORS[armor].power,
});

export function hit(atk, def, times = 1, random = Math.random) {
  const lucky = random() < 0.1; // 一成機會爆擊
  const damage = Math.max(1, atk - def) * times * (0.85 + random() * 0.3) * (lucky ? 1.8 : 1);
  return { damage: Math.max(1, Math.round(damage)), lucky };
}

// 打贏：拿經驗和金幣，回傳升了幾級
export function win(hero, area, monster, isBoss) {
  hero.gold += monster.gold;
  hero.exp += monster.exp;
  if (isBoss) hero.cleared = Math.max(hero.cleared, area + 1);
  else hero.wins[area] += 1;
  let ups = 0;
  while (hero.level < MAX_LEVEL && hero.exp >= needExp(hero.level)) {
    hero.exp -= needExp(hero.level);
    hero.level += 1;
    ups += 1;
  }
  if (ups) hero.hp = statsOf(hero).maxHp; // 升級會補滿血
  return ups;
}

// 打輸：掉兩成金幣，回家補滿血，經驗不會少
export function lose(hero) {
  const lost = Math.floor(hero.gold * 0.2);
  hero.gold -= lost;
  hero.hp = statsOf(hero).maxHp;
  return lost;
}

export function buy(hero, kind) {
  if (kind === 'honey') {
    if (hero.honey >= HONEY.max || hero.gold < HONEY.price) return false;
    hero.gold -= HONEY.price;
    hero.honey += 1;
    return true;
  }
  const next = (kind === 'weapon' ? WEAPONS : ARMORS)[hero[kind] + 1];
  if (!next || hero.gold < next.price) return false;
  hero.gold -= next.price;
  hero[kind] += 1;
  return true;
}

export function eatHoney(hero) {
  const { maxHp } = statsOf(hero);
  if (hero.honey < 1 || hero.hp >= maxHp) return 0;
  const before = hero.hp;
  hero.hp = Math.min(maxHp, hero.hp + Math.round(maxHp * HONEY.heal));
  hero.honey -= 1;
  return hero.hp - before;
}

// ===== 畫面 =====
const SAVE = 'bear-game';
const CSS = `
  #game { gap: 12px; padding-top: 14px; }
  #game img { display: block; }
  #game .card { padding: 12px 14px; border-radius: 12px; background: rgb(24 20 16 / .82); }
  #game .hero { display: grid; grid-template-columns: 56px 1fr; gap: 4px 12px; align-items: center; padding: 12px 14px; }
  #game .hero > img { width: 56px; grid-row: span 3; }
  #game .row { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
  #game .hero b { font-size: 19px; }
  #game .gold { display: flex; align-items: center; gap: 5px; font-weight: 700; color: #FFD23F; }
  #game .gold img { width: 18px; }
  #game .bar { position: relative; height: 16px; border-radius: 4px; background: rgb(0 0 0 / .55); overflow: hidden; }
  #game .bar i { position: absolute; inset: 0 auto 0 0; background: var(--fill); transition: width .25s; }
  #game .bar span { position: absolute; inset: 0; font-size: 11px; line-height: 16px; text-align: center; color: #FFF; text-shadow: 0 1px 2px #000; font-variant-numeric: tabular-nums; }
  #game .shop { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; }
  #game .shop button { display: grid; justify-items: center; gap: 2px; padding: 10px 2px; border-radius: 12px; background: rgb(24 20 16 / .82); color: #FFF; font-size: 14px; line-height: 1.35; }
  #game .shop img { width: 30px; height: 30px; }
  #game .shop small { font-size: 12px; font-weight: 400; color: #D8D0C4; }
  #game .shop .ready small { font-weight: 700; color: #FFD23F; }
  #game .area { display: grid; grid-template-columns: 44px 1fr auto auto; align-items: center; gap: 10px; padding: 9px 12px; border-left: 6px solid var(--ground); }
  #game .area > img { width: 44px; }
  #game .area b { display: block; font-size: 17px; line-height: 1.3; } #game .area small { font-size: 12px; color: #D8D0C4; }
  #game .area button { padding: 9px 13px; border-radius: 9px; font-size: 15px; background: #FFB067; color: #221608; }
  #game .area .boss { background: #D8453A; color: #FFF; }
  #game .locked { grid-template-columns: 44px 1fr; opacity: .6; } #game .locked > img { width: 28px; margin: 0 8px; }
  #game .scene { position: relative; height: 300px; border-radius: 14px; overflow: hidden; background: linear-gradient(var(--sky) 0 58%, var(--ground) 58%); }
  #game .side { position: absolute; width: 46%; padding: 7px 10px; border-radius: 8px; background: rgb(24 20 16 / .85); font-size: 14px; font-weight: 700; line-height: 1.5; }
  #game .foe { top: 12px; left: 12px; } #game .me { right: 12px; bottom: 12px; }
  #game .body { position: absolute; }
  #game .body::before { content: ""; position: absolute; inset: auto -8% -6%; height: 18%; border-radius: 50%; background: rgb(0 0 0 / .28); }
  #game .body img { position: relative; width: 100%; }
  #game .enemy { right: 28px; top: 62px; width: 104px; } #game .enemy.big { right: 14px; top: 30px; width: 142px; }
  #game .player { left: 26px; bottom: 22px; width: 112px; }
  #game .hurt img { animation: hurt .3s; } #game .player.go img { animation: right .25s; } #game .enemy.go img { animation: left .25s; }
  #game .out img { transition: .35s; transform: translateY(40px); opacity: 0; }
  @keyframes hurt { 25% { transform: translateX(-7px); opacity: .4; } 75% { transform: translateX(7px); opacity: .7; } }
  @keyframes right { 50% { transform: translate(34px, -20px); } }
  @keyframes left { 50% { transform: translate(-34px, 20px); } }
  #game .pop { position: absolute; left: 0; right: 0; top: -6px; z-index: 2; text-align: center; font-size: 26px; font-weight: 800; color: #FFF; text-shadow: 0 0 4px #000, 0 2px 3px #000; animation: pop .8s forwards; pointer-events: none; }
  #game .pop.lucky { font-size: 34px; color: #FFD23F; } #game .pop.heal { color: #7BE38B; }
  @keyframes pop { to { transform: translateY(-34px); opacity: 0; } }
  #game .log { min-height: 50px; display: grid; place-items: center; text-align: center; font-size: 16px; }
  #game .acts { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  #game .acts button { padding: 14px 6px; font-size: 17px; background: rgb(24 20 16 / .88); color: #FFF; }
  #game .acts .main { background: #FFB067; color: #221608; } #game .acts .hot { background: #D8453A; }
  #game .acts .on { background: #FFD23F; color: #221608; }
  #game .tail { font-size: 14px; background: none; color: #F0E9DE; padding: 4px; }
  @media (prefers-reduced-motion: reduce) { #game * { animation-duration: .01s !important; transition: none !important; } #game .pop { animation-duration: .8s !important; } }
`;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function make(tag, props = {}, ...children) {
  const { style, ...rest } = props;
  const element = Object.assign(document.createElement(tag), rest);
  if (style) element.style.cssText = style;
  element.append(...children);
  return element;
}
const icon = (name) => make('img', { src: `game/${name}.svg`, alt: '' });
const bar = (value, max, fill, text = `${value}／${max}`) =>
  make('div', { className: 'bar', style: `--fill:${fill}` }, make('i', { style: `width:${Math.min(100, (value / max) * 100)}%` }), make('span', { textContent: text }));
const button = (text, onclick, props = {}) => make('button', { type: 'button', textContent: text, onclick, ...props });

function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(SAVE));
    if (saved?.level >= 1 && saved.wins?.length === AREAS.length) return { ...newHero(), ...saved };
  } catch {}
  return newHero();
}

export function startGame(root) {
  document.head.append(make('style', { textContent: CSS }));
  let hero = load();
  let fight = null; // { area, monster, isBoss, hp, rage, busy, over }
  let auto = false;
  let message = '';
  const save = () => { try { localStorage.setItem(SAVE, JSON.stringify(hero)); } catch {} };

  // ===== 首頁 =====
  function showHome(text = '') {
    fight = null;
    auto = false;
    const { maxHp, atk, def } = statsOf(hero);
    const top = hero.level === MAX_LEVEL;
    const shopItem = (kind, name, image, now, list) => {
      const next = list[hero[kind] + 1];
      return button('', () => { if (buy(hero, kind)) { save(); showHome(`買到${next.name}，${name}＋${next.power - list[hero[kind] - 1].power}`); } }, {
        className: next && hero.gold >= next.price ? 'ready' : '', disabled: !next || hero.gold < next.price,
        ariaLabel: next ? `買${next.name}，${next.price} 金幣` : `${now}，已經是最好的`,
      }, image);
    };
    const fillShop = (item, image, title, note) => { item.append(icon(image), title, make('small', { textContent: note })); return item; };
    const gear = (kind, name, image, list) => {
      const next = list[hero[kind] + 1];
      return fillShop(shopItem(kind, name, image, list[hero[kind]].name, list), image, next?.name ?? list[hero[kind]].name, next ? `${next.price} 金幣` : '已最強');
    };
    const honeyFull = hero.honey >= HONEY.max;
    root.replaceChildren(
      make('section', { className: 'card hero' },
        icon('bear'),
        make('div', { className: 'row' }, make('b', { textContent: `Lv.${hero.level} 阿熊` }), make('span', { className: 'gold' }, icon('coin'), `${hero.gold}`)),
        bar(hero.hp, maxHp, '#D8453A', `血量 ${hero.hp}／${maxHp}`),
        bar(top ? 1 : hero.exp, top ? 1 : needExp(hero.level), '#3E8FD0', top ? '已經滿級' : `經驗 ${hero.exp}／${needExp(hero.level)}`),
      ),
      make('p', { style: 'text-align:center;font-size:14px;text-shadow:0 1px 4px #000', role: 'status', textContent: text || `攻擊 ${atk}（${WEAPONS[hero.weapon].name}）｜防禦 ${def}（${ARMORS[hero.armor].name}）` }),
      make('div', { className: 'shop' },
        gear('weapon', '攻擊', 'axe', WEAPONS),
        gear('armor', '防禦', 'shield', ARMORS),
        fillShop(button('', () => { if (buy(hero, 'honey')) { save(); showHome(); } }, { className: !honeyFull && hero.gold >= HONEY.price ? 'ready' : '', disabled: honeyFull || hero.gold < HONEY.price }), 'honey-pot', `蜂蜜 ${hero.honey}／${HONEY.max}`, honeyFull ? '帶滿了' : `${HONEY.price} 金幣`),
        fillShop(button('', () => { hero.hp = maxHp; save(); showHome('睡飽了，血量補滿'); }, { disabled: hero.hp >= maxHp, className: 'ready' }), 'zzz', '睡覺', '免費補滿'),
      ),
      ...AREAS.map((area, i) => {
        if (i > hero.cleared) return make('div', { className: 'card area locked', style: `--ground:${area.ground}` }, icon('locked'), make('div', {}, make('b', { textContent: area.name }), make('small', { textContent: `打敗${AREAS[i - 1].boss.name}才能進來` })));
        const left = BOSS_WINS - hero.wins[i];
        const note = i < hero.cleared ? '已通關' : left > 0 ? `再打 ${left} 隻，魔王出現` : `魔王：${area.boss.name}`;
        const row = make('div', { className: 'card area', style: `--ground:${area.ground}` }, icon(area.boss.icon), make('div', {}, make('b', { textContent: area.name }), make('small', { textContent: `建議 Lv.${area.level}　${note}` })));
        if (left <= 0) row.append(button('魔王', () => startFight(i, true), { className: 'boss' }));
        row.append(button('練等', () => startFight(i, false)));
        if (left > 0) row.style.gridTemplateColumns = '44px 1fr auto';
        return row;
      }),
      button('重新開始', () => { if (confirm('等級、金幣和裝備都會清空，確定重新開始嗎？')) { hero = newHero(); save(); showHome(); } }, { className: 'tail' }),
    );
  }

  // ===== 戰鬥 =====
  function startFight(area, isBoss) {
    const { monsters, boss } = AREAS[area];
    const monster = isBoss ? boss : monsters[Math.floor(Math.random() * monsters.length)];
    fight = { area, monster, isBoss, hp: monster.hp, rage: 0, busy: false, over: false };
    message = isBoss ? `魔王${monster.name}出現了！` : `${monster.name}出現了！`;
    showFight();
    if (auto) runAuto(fight);
  }

  function showFight() {
    const { area, monster, isBoss, hp, rage, busy, over } = fight;
    const { sky, ground, name } = AREAS[area];
    const { maxHp } = statsOf(hero);
    const lock = busy || auto;
    const scene = make('section', { className: 'scene', style: `--sky:${sky};--ground:${ground}` },
      make('div', { className: 'side foe' }, monster.name, bar(hp, monster.hp, '#D8453A')),
      make('div', { className: `body enemy ${isBoss ? 'big' : ''} ${over && hp === 0 ? 'out' : ''}` }, icon(monster.icon)),
      make('div', { className: 'body player' }, icon('bear')),
      make('div', { className: 'side me' }, `Lv.${hero.level} 阿熊`, bar(hero.hp, maxHp, '#3FA65A')),
    );
    const acts = over
      ? [button(isBoss ? '回地圖' : '下一隻', () => (isBoss ? showHome() : startFight(area, false)), { className: 'main' }), button('回地圖', () => showHome(), { hidden: isBoss })]
      : [
        button('攻擊', () => turn('attack'), { className: 'main', disabled: lock }),
        button(rage >= RAGE ? '重擊！' : `重擊 ${rage}／${RAGE}`, () => turn('smash'), { className: rage >= RAGE ? 'hot' : '', disabled: lock || rage < RAGE }),
        button(`吃蜂蜜 ×${hero.honey}`, () => turn('honey'), { disabled: lock || hero.honey < 1 || hero.hp >= maxHp }),
        button(auto ? '停止自動' : '自動打怪', toggleAuto, { className: auto ? 'on' : '', disabled: busy && !auto }),
      ];
    root.replaceChildren(
      make('div', { className: 'row' }, make('b', { textContent: name }), make('span', { className: 'gold' }, icon('coin'), `${hero.gold}`)),
      scene,
      make('div', { className: 'card log', role: 'status', textContent: message }),
      make('div', { className: 'acts' }, ...acts),
      button('逃跑回地圖', () => showHome(), { className: 'tail', hidden: over, disabled: busy && !auto }),
    );
  }

  // 動作和跳出來的數字；who 是 player 或 enemy
  function animate(who, className, text, style = '') {
    const body = root.querySelector(`.${who}`);
    body?.classList.add(className);
    if (text) body?.append(make('div', { className: `pop ${style}`, textContent: text }));
  }

  async function turn(action) {
    const current = fight;
    if (!current || current.busy || current.over) return;
    current.busy = true;
    const gone = () => fight !== current; // 中途按了逃跑
    const { monster } = current;
    if (action === 'honey') {
      const healed = eatHoney(hero);
      message = `吃了一罐蜂蜜，補了 ${healed} 點血`;
      showFight();
      animate('player', 'eat', `+${healed}`, 'heal');
    } else {
      const smash = action === 'smash';
      const { damage, lucky } = hit(statsOf(hero).atk, monster.def, smash ? 2.2 : 1);
      current.hp = Math.max(0, current.hp - damage);
      current.rage = smash ? 0 : Math.min(RAGE, current.rage + 1);
      message = `${lucky ? '爆擊！' : ''}${smash ? '用力一拍' : '阿熊攻擊'}，造成 ${damage} 點傷害`;
      showFight();
      animate('player', 'go');
      animate('enemy', 'hurt', `${damage}`, lucky ? 'lucky' : '');
    }
    await wait(480);
    if (gone()) return;

    if (current.hp === 0) {
      const ups = win(hero, current.area, monster, current.isBoss);
      const last = current.isBoss && current.area === AREAS.length - 1;
      const opened = current.isBoss && AREAS[current.area + 1];
      message = `打贏${monster.name}！經驗＋${monster.exp}，金幣＋${monster.gold}${ups ? `\n升到 Lv.${hero.level}，血量補滿` : ''}${last ? '\n恭喜通關，你是森林最強的熊！' : opened ? `\n${opened.name}可以去了` : ''}`;
      current.over = true;
      current.busy = false;
      save();
      showFight();
      root.querySelector('.log').style.whiteSpace = 'pre-line';
      return;
    }

    const { damage, lucky } = hit(monster.atk, statsOf(hero).def);
    hero.hp = Math.max(0, hero.hp - damage);
    message = `${monster.name}${lucky ? '爆擊' : '反擊'}，扣了 ${damage} 點血`;
    showFight();
    animate('enemy', 'go');
    animate('player', 'hurt', `${damage}`, lucky ? 'lucky' : '');
    await wait(420);
    if (gone()) return;
    if (hero.hp === 0) {
      const lost = lose(hero);
      save();
      showHome(`被${monster.name}打倒了，掉了 ${lost} 金幣，在家睡飽了`);
      return;
    }
    current.busy = false;
    showFight();
  }

  function toggleAuto() {
    auto = !auto;
    if (auto) runAuto(fight);
    else showFight();
  }

  // 自動打怪：有重擊就用，打贏換下一隻；血量剩三成就停下來讓玩家決定
  async function runAuto(current) {
    while (auto && fight === current && !current.over) {
      if (hero.hp < statsOf(hero).maxHp * 0.3) {
        auto = false;
        message = '血量太低，先停下來了';
        showFight();
        return;
      }
      await turn(current.rage >= RAGE ? 'smash' : 'attack');
      await wait(120);
    }
    if (!auto || fight !== current) return;
    if (current.isBoss) { auto = false; return; }
    await wait(700);
    if (auto && fight === current) startFight(current.area, false);
  }

  root.hidden = false;
  showHome();
}
