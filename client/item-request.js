// 「記一餐」草稿的單項 AI 要求（AI 估算、重新查詢）與食物庫選取：結果要放到哪一項。純函式，App.jsx 使用。

// AI 回覆抵達：asked 是送出要求時的項目，reply 是取代它的項目（重新查詢一項，AI 估算可能拆成多項）。
export const applyReply = (items, asked, reply) => items.flatMap(i => i.id !== asked.id ? [i] : reply);
// 從食物庫選了 food：picking 是待填項目的 id（保留克數，不學別名），或 true（「＋ 從食物庫選」，加成新項目）。
export function placeFood(items, picking, food) {
  const picked = { ...food, foodId: food.id, matched: true, cache: false };
  return items.some(i => i.id === picking) ? items.map(i => i.id === picking ? { ...i, ...picked, id: i.id, nutrientsEdited: false, recognizedName: '', similar: [] } : i)
    : [...items, { ...picked, id: crypto.randomUUID(), grams: 100 }];
}
