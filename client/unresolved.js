// 待填（GLOSSARY、ADR 0005）：查不到每 100g 熱量的項目，unresolved 為 true 且 kcalPer100g 為 null（未知，不等於 0）。伺服器與前端共用。
// 輸入框清空是空字串，仍算待填；填入任何數字（含 0）就不是，保存時伺服器移除標記。
export const isUnresolved = item => !!item?.unresolved && (item.kcalPer100g ?? '') === '';
export const unresolvedCount = items => items.filter(isUnresolved).length;

const fmt = n => Math.round(n).toLocaleString('en-US');
// 熱量總計：kcal 是已知項目的加總；有待填就加「至少」，全部待填顯示「—」（同營養素總計）。
export const kcalTotal = (kcal, unresolved, count) => unresolved && unresolved >= count ? { prefix: '', value: '—' } : { prefix: unresolved ? '至少' : '', value: fmt(kcal) };
export function kcalText(kcal, unresolved, count) { const { prefix, value } = kcalTotal(kcal, unresolved, count); return prefix ? `${prefix} ${value}` : value; }
export const remainingText = (goal, kcal, unresolved) => goal >= kcal ? `距離目標${unresolved ? '最多' : ''} ${fmt(goal - kcal)}` : `超過目標${unresolved ? '至少' : ''} ${fmt(kcal - goal)}`;
// 歷史頁：可見的日子（開始記錄日到今天）與各日總計、本週平均的顯示文字；平均的熱量、待填數與項目數都只算這些日子。
export function weekSummary(week, since, today) {
  const days = week.filter(h => h.day <= today && h.day >= since), sum = key => days.reduce((n, h) => n + h[key], 0);
  return { days: days.map(h => ({ ...h, text: kcalText(h.kcal, h.unresolved, h.items) })),
    average: kcalText(sum('kcal') / (days.length || 1), sum('unresolved'), sum('items')) };
}
