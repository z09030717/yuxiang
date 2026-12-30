// 選站用的 3D 台灣地圖：畫在 canvas 上，點縣市會拉近，點車站就選好；按「地圖」時才會載入這個檔案
const COLOR = {
  land: '#6F9384', empty: '#4C6169', chosen: '#A9CDB4', dim: '#48635E', // 縣市：一般、沒有車站、選到的、拉近後旁邊的
  wall: '#2C453F', chosenWall: '#5F8571', border: 'rgb(13 27 36 / .55)', grid: 'rgb(150 205 230 / .1)',
  dot: '#FFF', line: '#FF9A3D', ink: '#14171D',
};
const THICK = 9; // 陸地的厚度（畫面上的像素）
const LIFT = 9; // 選到的縣市再浮起多少
const FOCAL = 620; // 數字越小，近大遠小越明顯
const STEEP = 65; // 最多可以斜到幾度，0 度是從正上方看
const TILT_KEY = 'map-tilt';
const FLY = 850; // 鏡頭移動的時間（毫秒）
const DEGREE = Math.PI / 180;
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const mix = (a, b, t) => a + (b - a) * t;
const ease = (t) => (t < .5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2);

export function createMap(canvas, { counties, stations: places }, { onCity, onStation, onAngle }) {
  const ctx = canvas.getContext('2d');
  // 每個縣市：rings 是 [x, y, x, y, …] 的外框（和中間的洞），side 是外框的方向，用來判斷哪一面朝前
  const shapes = Object.entries(counties).map(([name, rings]) => {
    const areas = rings.map((ring) => ring.reduce((sum, x, i) => (i % 2 ? sum : sum + x * ring[(i + 3) % ring.length] - ring[(i + 2) % ring.length] * ring[i + 1]), 0));
    const biggest = areas.reduce((a, b) => (Math.abs(b) > Math.abs(a) ? b : a));
    return { name, rings, side: Math.sign(biggest), main: rings[areas.indexOf(biggest)], lift: 0 };
  });
  const shapeOf = (name) => shapes.find((shape) => shape.name === name);
  const pointsOf = ({ main }) => main.flatMap((x, i) => (i % 8 ? [] : [[x, main[i + 1]]]));
  const island = shapes.filter(({ name }) => name !== '澎湖縣').flatMap(pointsOf);

  let width = 0;
  let height = 0;
  let camera = { x: 90, y: 175, zoom: 1, tilt: 40, turn: 0 }; // 看著哪裡、放大幾倍、傾斜幾度、轉了幾度
  let scene = { system: 'tra', stations: [], city: '', from: null, to: null };
  let view = 'all'; // all 全台、city 一個縣市、route 起訖兩站、free 自己拖過
  let lean = null; // 自己用兩指調過的傾斜角度，之後都照這個角度看
  try { lean = JSON.parse(localStorage.getItem(TILT_KEY)); } catch {}
  let flight = null; // 鏡頭正在飛：{ from, to, start }
  let arcStart = 0; // 起訖的弧線從什麼時候開始畫
  let frame = 0;

  // ----- 地圖座標和畫面座標互換；up 是離海面多高（像素） -----
  function lens(cam = camera) {
    const [flat, deep] = [Math.cos(cam.tilt * DEGREE), Math.sin(cam.tilt * DEGREE)];
    const [cos, sin] = [Math.cos(cam.turn * DEGREE), Math.sin(cam.turn * DEGREE)];
    const near = (deep * cam.zoom) / FOCAL;
    return {
      depth: (x, y) => 1 - ((x - cam.x) * sin + (y - cam.y) * cos) * near,
      project(x, y, up = 0) {
        const dx = (x - cam.x) * cos - (y - cam.y) * sin;
        const dy = (x - cam.x) * sin + (y - cam.y) * cos;
        const scale = cam.zoom / Math.max(1 - dy * near, .15); // 太靠近鏡頭的都在畫面外，不用太準
        return [width / 2 + dx * scale, height / 2 + dy * flat * scale - up * deep];
      },
      unproject(px, py, up = 0) {
        const v = (py + up * deep - height / 2) / cam.zoom;
        const dy = v / Math.max(flat + v * near, .05);
        const dx = ((px - width / 2) / cam.zoom) * (1 - dy * near);
        return [cam.x + dx * cos + dy * sin, cam.y - dx * sin + dy * cos];
      },
    };
  }

  // 找出能把這些點都放進畫面的鏡頭
  function fit(points, { tilt: usual, most, pad = [34, 26, 22, 26] }) {
    const tilt = lean ?? usual;
    const [top, right, bottom, left] = pad;
    const middle = (i) => (Math.min(...points.map((p) => p[i])) + Math.max(...points.map((p) => p[i]))) / 2;
    let cam;
    let [low, high] = [.2, most];
    for (let round = 0; round < 14; round++) {
      cam = { x: middle(0), y: middle(1), zoom: round === 13 ? low : (low + high) / 2, tilt, turn: 0 };
      let size;
      for (let i = 0; i < 4; i++) {
        const seen = points.map((p) => lens(cam).project(...p, THICK));
        const [xs, ys] = [seen.map((p) => p[0]), seen.map((p) => p[1])];
        const box = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
        size = [box[1] - box[0], box[3] - box[2]];
        const [x, y] = lens(cam).unproject((box[0] + box[1]) / 2 - (left - right) / 2, (box[2] + box[3]) / 2 - (top - bottom) / 2);
        cam = { ...cam, x, y };
      }
      if (size[0] <= width - left - right && size[1] <= height - top - bottom) low = cam.zoom;
      else high = cam.zoom;
    }
    return cam;
  }

  function target() {
    if (view === 'city') {
      const here = scene.stations.filter(({ city }) => city === scene.city).map(({ at }) => at);
      const angle = { tilt: 52 };
      const whole = fit(pointsOf(shapeOf(scene.city)), { ...angle, most: 14 });
      return here.length > 3 ? fit(here, { ...angle, most: whole.zoom * 2 }) : whole; // 不要近到看不出縣市的形狀
    }
    if (view === 'route') return fit([scene.from.at, scene.to.at], { tilt: 50, most: 7, pad: [80, 44, 40, 44] });
    return fit(island, { tilt: 40, most: 14, pad: [30, 12, 14, 12] });
  }

  function fly() {
    if (!width || view === 'free') return;
    const to = target();
    if (calm.matches) { camera = to; flight = null; } else flight = { from: camera, to, start: performance.now() };
    draw();
  }

  function move(now) {
    if (!flight) return;
    const t = Math.min((now - flight.start) / FLY, 1);
    const { from, to } = flight;
    const k = ease(Math.max(t, 0));
    const zoom = from.zoom * (to.zoom / from.zoom) ** k;
    // 拉近拉遠時，讓目的地穩定地靠近畫面中央，不會先飄走
    const ratio = to.zoom / from.zoom;
    const near = Math.abs(ratio - 1) < .05 ? k : (1 / zoom - 1 / from.zoom) / (1 / to.zoom - 1 / from.zoom);
    camera = { x: mix(from.x, to.x, near), y: mix(from.y, to.y, near), zoom, tilt: mix(from.tilt, to.tilt, k), turn: mix(from.turn, to.turn, k) };
    if (t === 1) flight = null;
  }

  // ----- 畫圖 -----
  function trace(rings, project, up) {
    ctx.beginPath();
    for (const ring of rings) {
      for (let i = 0; i < ring.length; i += 2) ctx[i ? 'lineTo' : 'moveTo'](...project(ring[i], ring[i + 1], up));
      ctx.closePath();
    }
  }

  // 只畫朝向鏡頭的側面
  function wall({ rings, side }, project, low, high, color) {
    ctx.beginPath();
    for (const ring of rings) {
      for (let i = 0; i < ring.length; i += 2) {
        const j = (i + 2) % ring.length;
        const a = project(ring[i], ring[i + 1], high);
        const b = project(ring[j], ring[j + 1], high);
        if ((b[0] - a[0]) * side >= 0) continue;
        const drop = project(ring[i], ring[i + 1], low)[1] - a[1];
        ctx.moveTo(...a);
        ctx.lineTo(...b);
        ctx.lineTo(b[0], b[1] + drop);
        ctx.lineTo(a[0], a[1] + drop);
        ctx.closePath();
      }
    }
    ctx.fillStyle = ctx.strokeStyle = color;
    ctx.lineWidth = .6;
    ctx.fill();
    ctx.stroke();
  }

  function sea({ project, depth }) {
    const step = camera.zoom > 4 ? 5 : 20;
    const reach = Math.ceil((Math.max(width, height) * 1.1) / camera.zoom / step);
    const [x0, y0] = [Math.round(camera.x / step), Math.round(camera.y / step)];
    ctx.beginPath();
    for (let i = -reach; i <= reach; i++) {
      for (let j = -reach; j <= reach; j++) {
        const [x, y] = [(x0 + i) * step, (y0 + j) * step];
        if (depth(x, y) < .2) continue;
        for (const [u, v] of [[x + step, y], [x, y + step]]) {
          if (depth(u, v) < .2) continue;
          ctx.moveTo(...project(x, y));
          ctx.lineTo(...project(u, v));
        }
      }
    }
    ctx.strokeStyle = COLOR.grid;
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  const heightAt = (city) => THICK + (shapeOf(city)?.lift ?? 0);

  function dot([x, y], radius, fill, ring) {
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, 7);
    ctx.fillStyle = fill;
    ctx.fill();
    if (!ring) return;
    ctx.strokeStyle = ring;
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  function arc(project, now) {
    const { from, to } = scene;
    if (!from || !to || from.id === to.id || scene.city) return false;
    const done = calm.matches ? 1 : Math.min(Math.max((now - arcStart) / 700, 0), 1);
    const [a, b] = [project(...from.at, THICK), project(...to.at, THICK)];
    const rise = Math.min(Math.hypot(b[0] - a[0], b[1] - a[1]) * .4, 90);
    for (const [up, color, size] of [[0, 'rgb(10 20 26 / .45)', 4], [rise, COLOR.line, 3.5]]) {
      ctx.beginPath();
      for (let i = 0; i <= 40 * done; i++) {
        const t = i / 40;
        ctx[i ? 'lineTo' : 'moveTo'](...project(mix(from.at[0], to.at[0], t), mix(from.at[1], to.at[1], t), THICK + Math.sin(t * Math.PI) * up));
      }
      ctx.strokeStyle = color;
      ctx.lineWidth = size;
      ctx.lineCap = ctx.lineJoin = 'round';
      ctx.stroke();
    }
    return done < 1;
  }

  const taken = []; // 已經放了字的地方，重疊的站名就不寫（右邊選單都有）
  function label(text, [x, y], { size = 12, bold = false, box = false, force = false }) {
    ctx.font = `${bold ? 700 : 500} ${size}px system-ui, "PingFang TC", "Microsoft JhengHei", sans-serif`;
    const wide = ctx.measureText(text).width + (box ? 14 : 2);
    const tall = size + (box ? 10 : 2);
    const spots = box ? [[x - wide / 2, y - tall - 10], [x - wide / 2, y + 10], [x + 10, y - tall / 2], [x - wide - 10, y - tall / 2]] : [[x + 8, y - tall / 2], [x - wide - 8, y - tall / 2], [x - wide / 2, y - tall - 6], [x - wide / 2, y + 7]];
    const free = ([left, top]) => left > 2 && top > 28 && left + wide < width - 2 && top + tall < height - 2
      && taken.every((it) => left > it[2] || left + wide < it[0] || top > it[3] || top + tall < it[1]);
    const spot = spots.find(free) ?? (force ? [Math.min(Math.max(x - wide / 2, 2), width - wide - 2), y - tall - 10] : null);
    if (!spot) return;
    const [left, top] = spot;
    taken.push([left - 2, top - 1, left + wide + 2, top + tall + 1]);
    ctx.textBaseline = 'middle';
    if (box) {
      ctx.beginPath();
      ctx.roundRect(left, top, wide, tall, 7);
      ctx.fillStyle = COLOR.line;
      ctx.fill();
      ctx.fillStyle = COLOR.ink;
    } else {
      ctx.lineWidth = 3;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgb(16 32 34 / .85)';
      ctx.strokeText(text, left + 1, top + tall / 2 + 1);
      ctx.fillStyle = '#FFF';
    }
    ctx.fillText(text, left + (box ? 7 : 1), top + tall / 2 + 1);
  }

  function paint(now) {
    frame = 0;
    if (!width) return;
    move(now);
    let moving = Boolean(flight);
    onAngle(flight?.to ?? camera, camera.turn);
    const chosen = scene.city && shapeOf(scene.city);
    for (const shape of shapes) {
      const goal = shape === chosen ? LIFT : 0;
      shape.lift = calm.matches || Math.abs(goal - shape.lift) < .2 ? goal : mix(shape.lift, goal, .16);
      if (shape.lift !== goal) moving = true;
    }
    const dense = canvas.width / width;
    ctx.setTransform(dense, 0, 0, dense, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const seen = lens();
    const { project } = seen;
    sea(seen);

    const open = new Set(scene.stations.map(({ city }) => city));
    const flatShapes = shapes.filter((shape) => !shape.lift);
    for (const shape of shapes) wall(shape, project, 0, THICK, COLOR.wall);
    ctx.lineWidth = 1;
    for (const shape of [...flatShapes, ...shapes.filter(({ lift }) => lift)]) {
      if (shape.lift) wall(shape, project, THICK, THICK + shape.lift, COLOR.chosenWall);
      trace(shape.rings, project, THICK + shape.lift);
      ctx.fillStyle = shape === chosen ? COLOR.chosen : !open.has(shape.name) ? COLOR.empty : chosen ? COLOR.dim : COLOR.land;
      ctx.fill('evenodd');
      ctx.strokeStyle = COLOR.border;
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // 車站：拉近的縣市畫大一點，其他的是小點，連起來就是鐵路的樣子
    taken.length = 0;
    const spots = scene.stations.map((station) => ({ station, spot: project(...station.at, heightAt(station.city)) }))
      .filter(({ spot: [x, y] }) => x > -20 && y > -20 && x < width + 20 && y < height + 20);
    const big = ({ city }) => (scene.city ? city === scene.city : camera.zoom > 4.5);
    for (const { station, spot } of spots) {
      if (big(station)) dot(spot, 4.5, COLOR.dot, '#24423B');
      else dot(spot, scene.system === 'thsr' ? 3 : 1.3, 'rgb(255 255 255 / .75)');
    }
    if (arc(project, now)) moving = true;
    for (const [station, name] of [[scene.from, '出發'], [scene.to, '到達']]) {
      if (!station) continue;
      const spot = project(...station.at, heightAt(station.city));
      if (spot[0] < 0 || spot[1] < 0 || spot[0] > width || spot[1] > height) continue;
      dot(spot, 6, COLOR.line, '#FFF');
      label(`${name} ${station.name}`, spot, { size: 13, bold: true, box: true, force: true });
    }
    if (!flight) { // 鏡頭停下來才寫站名，移動時比較順
      const main = ({ city, text }) => (city.startsWith(text) ? 0 : 1);
      for (const { station, spot: [x, y] } of spots) if (big(station)) taken.push([x - 5, y - 5, x + 5, y + 5]); // 站名不要蓋住別的站
      const names = spots.filter(({ station }) => big(station) && station.id !== scene.from?.id && station.id !== scene.to?.id);
      for (const { station, spot } of names.sort((a, b) => main(a.station) - main(b.station))) label(station.name, spot, { bold: main(station) === 0 });
      if (!scene.city && camera.zoom <= 4.5 && !(scene.from && scene.to)) for (const { name, main: ring } of shapes) {
        if (!open.has(name)) continue;
        const middle = (i) => (Math.min(...ring.filter((_, j) => j % 2 === i)) + Math.max(...ring.filter((_, j) => j % 2 === i))) / 2;
        const [x, y] = project(middle(0), middle(1), THICK);
        label(name.slice(0, 2), [x - 16, y], { size: 11 });
      }
    }
    if (moving) draw();
  }

  function draw() {
    frame ||= requestAnimationFrame(paint);
  }

  // ----- 手指操作：點一下選、一指拖、兩指開合縮放、兩指轉動旋轉、兩指一起上下滑改變傾斜（和 Google 地圖手機版一樣） -----
  const fingers = new Map();
  let dragged = false;
  let start = null; // 兩指剛放上去時的位置
  let last = null; // 兩指上一次的位置
  let gesture = ''; // 兩指在做什麼：tilt 改變傾斜、zoom 縮放和旋轉；剛放上去還不知道是空白
  let turned = 0; // 這次兩指轉了幾度，超過一點才開始轉，縮放時才不會跟著歪

  function tap(px, py) {
    const { project, unproject } = lens();
    const near = scene.stations
      .filter(({ city }) => (scene.city ? city === scene.city : camera.zoom > 4.5))
      .map((station) => { const [x, y] = project(...station.at, heightAt(station.city)); return { station, far: Math.hypot(x - px, y - py) }; })
      .sort((a, b) => a.far - b.far)[0];
    if (near?.far < 24) return onStation(near.station);
    const inside = ({ rings, lift }) => {
      const [x, y] = unproject(px, py, THICK + lift);
      let isIn = false;
      for (const ring of rings) {
        for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
          if ((ring[i + 1] > y) !== (ring[j + 1] > y) && x < ((ring[j] - ring[i]) * (y - ring[i + 1])) / (ring[j + 1] - ring[i + 1]) + ring[i]) isIn = !isIn;
        }
      }
      return isIn;
    };
    const hit = shapes.find((shape) => shape.lift && inside(shape)) ?? shapes.find(inside);
    if (hit && hit.name !== scene.city) onCity(hit.name);
  }

  function zoomAt(px, py, ratio) {
    const before = lens().unproject(px, py);
    camera = { ...camera, zoom: Math.min(Math.max(camera.zoom * ratio, .5), 30) };
    hold(before, px, py);
  }

  // 讓手指下面的那個地點，一直留在手指下面
  function hold([x, y], px, py) {
    const [u, v] = lens().unproject(px, py);
    camera = { ...camera, x: Math.min(Math.max(camera.x + x - u, 0), 190), y: Math.min(Math.max(camera.y + y - v, 0), 350) };
    view = 'free';
    flight = null;
    draw();
  }

  // 兩指一起往下滑會扶正（從正上方看），往上滑會變斜
  function tiltBy(pixels) {
    lean = Math.min(Math.max(camera.tilt - pixels * .5, 0), STEEP);
    flight = null;
    camera = view === 'free' ? { ...camera, tilt: lean } : target(); // 沒有自己拖過的話，邊滑邊對準畫面
    draw();
  }

  function saveTilt() {
    try { localStorage.setItem(TILT_KEY, JSON.stringify(lean === null ? null : Math.round(lean))); } catch {}
  }

  const spotOf = (event) => { const box = canvas.getBoundingClientRect(); return [event.clientX - box.left, event.clientY - box.top]; };
  const pair = () => {
    const [a, b] = [...fingers.values()];
    return { a, b, x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, gap: Math.hypot(a[0] - b[0], a[1] - b[1]), angle: Math.atan2(b[1] - a[1], b[0] - a[0]) / DEGREE };
  };

  // 看兩根手指各自往哪裡動：都往上或都往下是改變傾斜，其他的是縮放、旋轉、移動
  function readGesture(now) {
    const [a, b] = ['a', 'b'].map((finger) => [now[finger][0] - start[finger][0], now[finger][1] - start[finger][1]]);
    const [farA, farB] = [Math.hypot(...a), Math.hypot(...b)];
    if (Math.min(farA, farB) < 5) return Math.max(farA, farB) > 22 ? 'zoom' : ''; // 有一指還沒動，再等一下
    const upright = ([x, y]) => Math.abs(y) > Math.abs(x);
    return upright(a) && upright(b) && a[1] * b[1] > 0 ? 'tilt' : 'zoom';
  }

  function moveTwo() {
    const now = pair();
    if (!gesture) {
      gesture = readGesture(now);
      last = now;
      return;
    }
    if (gesture === 'tilt') tiltBy(now.y - last.y);
    else {
      const ground = lens().unproject(last.x, last.y);
      const step = ((now.angle - last.angle + 540) % 360) - 180;
      const before = Math.abs(turned);
      turned += step;
      const turn = Math.abs(turned) > 12 && before > 12 ? camera.turn + step : camera.turn;
      camera = { ...camera, turn: ((turn + 540) % 360) - 180, zoom: Math.min(Math.max((camera.zoom * now.gap) / Math.max(last.gap, 1), .5), 30) };
      hold(ground, now.x, now.y);
    }
    last = now;
  }

  function lift(event) {
    if (!fingers.delete(event.pointerId)) return;
    if (gesture === 'tilt') saveTilt();
    gesture = '';
  }

  canvas.onpointerdown = (event) => {
    if (fingers.size === 0) dragged = false;
    fingers.set(event.pointerId, spotOf(event));
    canvas.setPointerCapture?.(event.pointerId);
    if (fingers.size === 2) { dragged = true; start = last = pair(); gesture = ''; turned = 0; }
  };
  canvas.onpointermove = (event) => {
    const before = fingers.get(event.pointerId);
    if (!before) return;
    const now = spotOf(event);
    if (fingers.size === 1) {
      if (!dragged && Math.hypot(now[0] - before[0], now[1] - before[1]) < 8) return;
      if (dragged) hold(lens().unproject(...before), ...now);
      dragged = true;
      fingers.set(event.pointerId, now);
    } else if (fingers.size === 2) {
      fingers.set(event.pointerId, now);
      moveTwo();
    }
  };
  canvas.onpointerup = (event) => {
    const isTap = fingers.has(event.pointerId) && !dragged;
    lift(event);
    if (isTap) tap(...spotOf(event));
  };
  canvas.onpointercancel = lift;
  // 不讓 LINE 的視窗把上下滑動搶走
  for (const name of ['touchstart', 'touchmove']) canvas.addEventListener(name, (event) => event.preventDefault(), { passive: false });
  canvas.addEventListener('wheel', (event) => {
    event.preventDefault();
    zoomAt(...spotOf(event), Math.exp(-event.deltaY / 500));
  }, { passive: false });

  new ResizeObserver(() => {
    const first = !width;
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    if (!width) return;
    const dense = Math.min(devicePixelRatio || 1, 2.5);
    canvas.width = Math.round(width * dense);
    canvas.height = Math.round(height * dense);
    if (view !== 'free') {
      if (first && !calm.matches) { // 第一次打開：從高處慢慢靠近
        const to = target();
        camera = { ...to, zoom: to.zoom * .55, tilt: 0 };
        flight = { from: camera, to, start: performance.now() };
      } else {
        camera = target();
        flight = null;
      }
    }
    arcStart = performance.now() + (first ? FLY * .7 : 0);
    paint(performance.now());
  }).observe(canvas);

  return {
    // 指北針按鈕：斜的或轉過就扶正（正上方看、上面是北），已經是正的就變回 3D
    straighten() {
      const isFlat = camera.tilt < 1 && Math.abs(camera.turn) < 1;
      lean = isFlat ? null : 0;
      saveTilt();
      if (view === 'free') {
        const to = { ...camera, tilt: isFlat ? 45 : 0, turn: 0 };
        if (calm.matches) camera = to;
        else flight = { from: camera, to, start: performance.now() };
        draw();
      } else fly();
    },
    // 忘記自己調過的角度，下次 show 就會回到一開始的樣子
    resetAngle() {
      lean = null;
      saveTilt();
    },
    // 換要顯示的東西：stations 是這個車種全部的車站，city 是拉近的縣市（空白是全台），from、to 是起訖站
    show({ system, stations, city, from, to, isRoute }) {
      const at = (station) => station && { ...station, at: places[system][station.id] };
      scene = { system, stations: stations.map(at).filter((station) => station.at), city, from: at(from), to: at(to) };
      view = city ? 'city' : isRoute && from && to && from.id !== to.id ? 'route' : 'all';
      arcStart = performance.now() + (width ? FLY * .6 : 0);
      fly();
    },
  };
}
