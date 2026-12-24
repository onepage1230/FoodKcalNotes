// 候選餐點歸納（spec repeat-meals「候選的選取與顯示規則」、ADR 0011）。純函式：不碰資料庫與時鐘，「現在」由呼叫端傳入。
import { normalize, kcal } from './journal.js';
import { unresolvedCount } from '../client/unresolved.js';

export const RANGE_DAYS = 30; // 今天往前第 1～30 天計入，第 31 天起不計；今天自己的餐點不歸納，只用來判斷是否已記
const WINDOW_MINUTES = 90; // 兩筆時間相差 90 分鐘內（含）視為同一餐的時段
const LIMIT = 5;
const WEEKDAY_MIN_COUNT = 2;

const pad = n => String(n).padStart(2, '0');
export const localDay = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const localTime = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`; // 伺服器本地時分 HH:MM
export const shiftDay = (day, n) => { const d = new Date(day + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const weekday = day => new Date(day + 'T12:00:00Z').getUTCDay(); // 0 週日～6 週六
const isWeekday = day => weekday(day) >= 1 && weekday(day) <= 5;
const toMinutes = time => { const [h, m] = time.split(':').map(Number); return h * 60 + m; };
const toTime = minutes => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
const DAY = 1440, MIDNIGHT_GAP = 360;
// 常見時間：各次時分的中位數；偶數筆取中間兩筆的平均，四捨五入到分鐘。
// 跨午夜（圓周、模 1440 分鐘）：先依時分排序，看最晚一筆繞過午夜到最早一筆的距離（wrap）。
// - wrap 超過 6 小時：視為一般時間軸，從午夜切開，結果與不考慮圓周時完全相同（例如早餐叢集加一筆 23:00 仍算最晚的一筆）。
// - wrap 在 6 小時內：表示時間叢集在午夜前後，改從圓周上「相鄰兩筆最大的空檔」切開（即涵蓋所有點的最小弧），
//   把弧起點之前的時間加 1440 接到後面，在弧內取中位數，最後取模 1440。空檔一樣大時保留午夜切法。
//   例：23:50 與 00:10 → 1430、1450 → 1440 → 00:00。
export function medianTime(times) {
  let list = times.map(toMinutes).sort((a, b) => a - b);
  const wrap = list[0] + DAY - list[list.length - 1];
  if (list.length > 1 && wrap <= MIDNIGHT_GAP) {
    let cut = 0, widest = wrap; // cut：最大空檔之後的第一筆
    for (let i = 1; i < list.length; i++) if (list[i] - list[i - 1] > widest) { widest = list[i] - list[i - 1]; cut = i; }
    list = [...list.slice(cut), ...list.slice(0, cut).map(m => m + DAY)];
  }
  const mid = list.length >> 1;
  return toTime((list.length % 2 ? list[mid] : Math.round((list[mid - 1] + list[mid]) / 2)) % DAY);
}
const itemNames = meal => new Set(meal.items.map(i => normalize(i.name ?? '')).filter(Boolean));
// 合併鍵：項目名稱正規化後的集合（忽略順序、重複與克數）；正規化為空的名稱不參與，全部為空回傳 ''（不成為候選）。
export const candidateKey = meal => [...itemNames(meal)].sort().join('|');
const later = (a, b) => a.day !== b.day ? a.day > b.day : a.time > b.time; // a 是否比 b 晚

const near = (a, b) => Math.abs(toMinutes(a.time) - toMinutes(b.time)) <= WINDOW_MINUTES;
const shareItem = (a, b) => !itemNames(a).isDisjointFrom(itemNames(b));
// 今天附近已有餐點 t 時，候選 c 是否仍待記（同一餐分開記，例如三明治與豆漿各一筆）：沒有共同項目，且過去曾在同一天、同一時段與含 t 任一項目的餐點分開記過。
const stillPending = (c, t, past) => !shareItem(c.latest, t) && c.meals.some(a => past.some(b => b.day === a.day && near(a, b) && shareItem(b, t)));

// 兩種日子共用的收尾：ranked 為已排好優先順序的 { latest, meals, time }，past 為統計範圍內的餐點。先過濾（不晚於現在、今天附近每一筆餐點都不擋），再取前 5 個，最後依時間由早到晚。
function finalize(ranked, past, todays, nowMinutes) {
  return ranked.filter(c => toMinutes(c.time) <= nowMinutes && todays.every(t => !near(t, c) || stillPending(c, t, past)))
    .slice(0, LIMIT).sort((a, b) => toMinutes(a.time) - toMinutes(b.time))
    .map(({ latest: m, meals, time }) => { const unresolved = unresolvedCount(m.items); // 待填項數，有才回傳：總熱量要標「至少」
      return { mealId: m.id, name: m.name, items: m.items.map(i => ({ name: i.name, grams: i.grams })),
        kcal: m.items.reduce((s, i) => s + kcal(i), 0), ...(unresolved && { unresolved }), time, count: meals.length }; });
}
// 依合併鍵分組；每組記錄最近一次（latest）與所有出現的餐點（meals）。
function group(meals) {
  const groups = new Map();
  for (const m of meals) {
    const key = candidateKey(m); if (!key) continue;
    const g = groups.get(key); if (!g) groups.set(key, { latest: m, meals: [m] });
    else { g.meals.push(m); if (later(m, g.latest)) g.latest = m; } // 同日同時刻（later 比不出先後）以先出現者為準，只有這種情況需要呼叫端依新到舊傳入
  }
  return [...groups.values()];
}
const byLatest = (a, b) => later(a.latest, b.latest) ? -1 : later(b.latest, a.latest) ? 1 : 0;

// meals：仍存在的餐點（含 id、day、time、name、items）；now：伺服器本地的「現在」。回傳依時間由早到晚的候選清單。
export function repeatCandidates(meals, now) {
  const today = localDay(now), from = shiftDay(today, -RANGE_DAYS), nowMinutes = now.getHours() * 60 + now.getMinutes();
  const todays = meals.filter(m => m.day === today);
  const past = meals.filter(m => m.day >= from && m.day < today);
  if (!isWeekday(today)) { // 假日：30 天內所有日子，不要求次數；依最近一次由近到遠；時間用最近一次實際的時間
    const ranked = group(past).map(g => ({ ...g, time: g.latest.time })).sort(byLatest);
    return finalize(ranked, past, todays, nowMinutes);
  }
  // 平日：只算過去的平日、至少 2 次；依次數多到少（同次數最近的優先）；時間用中位數
  const weekdays = past.filter(m => isWeekday(m.day));
  const ranked = group(weekdays).filter(g => g.meals.length >= WEEKDAY_MIN_COUNT)
    .map(g => ({ ...g, time: medianTime(g.meals.map(m => m.time)) })).sort((a, b) => b.meals.length - a.meals.length || byLatest(a, b));
  return finalize(ranked, weekdays, todays, nowMinutes);
}
