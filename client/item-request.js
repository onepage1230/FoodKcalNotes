import { NUTRIENT_KEYS } from './nutrients.js';

// 單項 AI 要求（AI 估算、重新查詢）與使用者自己的決定誰算數：使用者的決定優先，晚到的回覆不覆蓋。純函式，伺服器與前端共用。
const num = v => (v ?? '') === '' ? null : Number(v); // 輸入框的字串與存檔後的數字視為相同，空白是未知
// 送出要求（asked）之後，名稱、熱量或對應的食物變了，就代表使用者已經決定這一項，回覆不再適用。
export const settled = (asked, now) => asked.name.trim() !== now.name.trim() || num(asked.kcalPer100g) !== num(now.kcalPer100g) || (asked.foodId || '') !== (now.foodId || '');
// AI 回覆抵達：reply 是取代 asked 的項目（重新查詢一項，AI 估算可能拆成多項）；那一項已決定或移除就回傳 null（不採用）。
// 期間改過的克數與營養素，只有一項時保留；拆成多項時無法對應，用回覆的。replaced 留下原項目，供 placeFood 還原。
export function applyReply(items, asked, reply) {
  const now = items.find(i => i.id === asked.id); if (!now || settled(asked, now)) return null;
  const edited = reply.length === 1 ? ['grams', ...NUTRIENT_KEYS].filter(k => num(now[k]) !== num(asked[k])) : [];
  const landed = reply.map(r => ({ ...r, ...Object.fromEntries(edited.map(k => [k, now[k]])), ...(r.id !== now.id && { replaced: now }),
    ...(edited.some(k => k !== 'grams') && { estimated: (r.estimated || []).filter(k => !edited.includes(k)), cache: false, nutrientsEdited: true }) }));
  return items.flatMap(i => i === now ? landed : [i]);
}
// 從食物庫選了 food：picking 是待填項目的 id（保留克數，不學別名），或 true（「＋ 從食物庫選」，只有它才加新項目）。
// 食物庫開著時估算先完成，原項目已換成估算的項目：選的食物取代它們全部，不會重複計算。
export function placeFood(items, picking, food) {
  const picked = { ...food, foodId: food.id, matched: true, cache: false };
  if (picking === true) return [...items, { ...picked, id: crypto.randomUUID(), grams: 100 }];
  const same = i => i.id === picking || i.replaced?.id === picking, first = items.find(same);
  return items.flatMap(i => i === first ? [{ ...(i.id === picking ? i : i.replaced), ...picked, id: picking, nutrientsEdited: false, recognizedName: '', similar: [] }] : same(i) ? [] : [i]);
}
