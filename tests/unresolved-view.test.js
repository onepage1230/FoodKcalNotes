import test from 'node:test';
import assert from 'node:assert/strict';
import { isUnresolved, unresolvedCount, kcalTotal, kcalText, remainingText, weekSummary } from '../client/unresolved.js';

const item = (kcalPer100g, unresolved) => ({ name: '測試', grams: 100, kcalPer100g, unresolved });
test('待填：有標記且還沒有熱量；輸入框打了數字（含 0）就不算，清空又回到待填', () => {
  assert.deepEqual([null, '', undefined].map(v => isUnresolved(item(v, true))), [true, true, true]);
  assert.deepEqual([45, '45', 0, '0'].map(v => isUnresolved(item(v, true))), [false, false, false, false]);
  assert.equal(isUnresolved(item('', false)), false); // 手動加項清空熱量不是待填
  assert.equal(unresolvedCount([item(null, true), item(0), item('3', true)]), 1);
});
test('熱量總計：有待填顯示「至少」，全部待填顯示「—」，沒有待填照舊', () => {
  assert.equal(kcalText(1234.4, 0, 3), '1,234'); assert.equal(kcalText(1234, 1, 3), '至少 1,234'); assert.equal(kcalText(0, 2, 2), '—'); assert.equal(kcalText(0, 0, 0), '0');
  assert.deepEqual(kcalTotal(500, 1, 2), { prefix: '至少', value: '500' }); assert.deepEqual(kcalTotal(500, 0, 2), { prefix: '', value: '500' });
});
test('距離目標：有待填時不說得像確定值', () => {
  assert.equal(remainingText(1800, 1500, 0), '距離目標 300'); assert.equal(remainingText(1800, 2000, 0), '超過目標 200');
  assert.equal(remainingText(1800, 1500, 1), '距離目標最多 300'); assert.equal(remainingText(1800, 2000, 1), '超過目標至少 200');
});
test('歷史頁：全部待填的日子顯示「—」；平均與待填只看可見的日子', () => {
  const at = (day, kcal, items, unresolved) => ({ day, kcal, count: items && 1, items, unresolved });
  const week = [at('2026-09-30', 0, 2, 2), at('2026-10-01', 600, 2, 0), at('2026-10-02', 0, 0, 0), at('2026-10-03', 0, 1, 1)]; // 10-03 是未來
  const texts = w => w.days.map(d => d.text);
  const all = weekSummary(week, '2026-09-30', '2026-10-02'); assert.deepEqual([texts(all), all.average], [['—', '600', '0'], '至少 200']);
  const later = weekSummary(week, '2026-10-01', '2026-10-02'); assert.deepEqual([texts(later), later.average], [['600', '0'], '300']);
  assert.equal(weekSummary(week, '2026-09-30', '2026-09-30').average, '—');
});
