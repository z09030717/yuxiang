// 負責：在背景讀中央社的全文，請 AI 整理成幾段重點，先存起來，打開新聞時就不用等（整理規則請到 texts.js 的 DIGEST_RULE 修改）
// 只存 AI 整理的結果，不存全文
import { askJson } from './ai.js';
import { DIGEST_RULE } from './texts.js';

const BATCH = 5; // 一次請 AI 整理幾則，比一則一則問省額度
const MAX_CHARS = 2500; // 每則全文最多給 AI 看幾個字
const MAX_LENGTH = 400; // 請 AI 最多寫幾個字，它通常會多寫兩三成，成品大約 500 字；原文比較短時，是原文的八成，再多就會開始亂編
const DAILY_BACKGROUND = 200; // 背景一天最多問幾次 AI
const DAILY_TOTAL = 260; // 加上使用者點開時才整理的，一天最多幾次；其他額度留給 AI 問答
const GAP_MS = 4_000; // 每次之間休息一下，不要超過每分鐘的次數限制

const SCHEMA = {
  type: 'ARRAY',
  items: {
    type: 'OBJECT',
    properties: { id: { type: 'INTEGER' }, paragraphs: { type: 'ARRAY', items: { type: 'STRING' } } },
    required: ['id', 'paragraphs'],
  },
};

const digests = new Map(); // 網址 → 整理好的文字
const waiting = new Map(); // 網址 → 正在整理的那一次
const tries = new Map(); // 網址 → 失敗幾次，2 次就放棄
let used = { day: '', count: 0 };

export const getDigest = (url) => digests.get(url);

// 太舊的新聞已經不在列表上，跟著忘記
export function forgetDigests(isKept) {
  for (const map of [digests, tries]) for (const url of map.keys()) if (!isKept(url)) map.delete(url);
}

function canAsk(limit) {
  const day = new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10); // 臺灣日期
  if (used.day !== day) used = { day, count: 0 };
  return used.count < limit;
}

// 從中央社的網頁取出內文，去掉廣告、標籤和最後的編輯姓名
export function parseArticle(html) {
  const start = html.indexOf('class="paragraph"');
  if (start < 0) return '';
  const body = html.slice(start).split(/class=["'](?:articlekeywordGroup|paragraph appDownload)/)[0];
  return [...body.matchAll(/<p>([\s\S]*?)<\/p>/g)]
    .map(([, text]) => text.replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
    .replace(/^（中央社[^）]*）/, '')
    .replace(/（(編輯|編譯|譯者)[^）]*）\d*$/, '')
    .trim();
}

async function readFull(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(8_000) });
  if (!res.ok) throw new Error(`中央社回應 ${res.status}`);
  const text = parseArticle(await res.text());
  if (!text) throw new Error('找不到內文');
  return text;
}

async function digestAll(items) {
  const read = await Promise.all(items.map((item) => readFull(item.url).then((text) => ({ ...item, text }), (err) => {
    console.error('讀新聞全文失敗：', err.message);
    return null;
  })));
  const list = read.filter(Boolean);
  if (!list.length) return;
  used.count += 1;
  const text = list.map(({ title, text }, i) => {
    const length = Math.min(Math.round((text.length * 0.8) / 10) * 10, MAX_LENGTH);
    return `【新聞 ${i}】${title}（寫 ${Math.max(Math.round(length / 90), 2)} 段，大約 ${length} 個字）\n${text.slice(0, MAX_CHARS)}`;
  }).join('\n\n');
  for (const { id, paragraphs } of await askJson(DIGEST_RULE, text, SCHEMA, { isBackground: true })) {
    const digest = paragraphs.map((line) => line.trim()).filter(Boolean).join('\n\n');
    if (list[id] && digest) digests.set(list[id].url, digest.slice(0, 1000));
  }
}

function startDigest(items) {
  const work = digestAll(items)
    .catch((err) => console.error('整理新聞失敗：', err.message))
    .finally(() => {
      for (const { url } of items) {
        waiting.delete(url);
        if (!digests.has(url)) tries.set(url, (tries.get(url) ?? 0) + 1);
      }
    });
  for (const { url } of items) waiting.set(url, work);
  return work;
}

// 使用者點開還沒整理好的新聞：馬上整理這一則；做不到時回傳 undefined
export async function digestNow(item) {
  if (!digests.has(item.url)) {
    if (waiting.has(item.url)) await waiting.get(item.url);
    else if (process.env.GEMINI_API_KEY && canAsk(DAILY_TOTAL) && !(tries.get(item.url) >= 2)) await startDigest([item]);
  }
  return digests.get(item.url);
}

let isRunning = false;

// 在背景一批一批整理；getItems 回傳全部的新聞，重要的在前面，每一批都重新問，才會先做最新的
export async function prepareDigests(getItems) {
  if (isRunning) return;
  isRunning = true;
  try {
    for (let failed = 0; failed < 2 && canAsk(DAILY_BACKGROUND);) {
      const items = getItems().filter(({ url }) => !digests.has(url) && !waiting.has(url) && !(tries.get(url) >= 2)).slice(0, BATCH);
      if (!items.length) return;
      await startDigest(items);
      failed = items.some(({ url }) => digests.has(url)) ? 0 : failed + 1; // 連續失敗就先停，下次更新新聞時再試
      await new Promise((done) => setTimeout(done, GAP_MS).unref());
    }
  } finally {
    isRunning = false;
  }
}
