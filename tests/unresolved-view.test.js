import test from 'node:test';
import assert from 'node:assert/strict';
import { isUnresolved, unresolvedCount, kcalTotal, kcalText, remainingText } from '../client/unresolved.js';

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
