import test from 'node:test';
import assert from 'node:assert/strict';
import { applyReply, placeFood } from '../client/item-request.js';

const rice = { id: 'r', name: '白飯', grams: 200, kcalPer100g: 183 };
const asked = { id: 'a', name: '神秘豆腐', grams: 80, kcalPer100g: null, unresolved: true, similar: [] };
const draft = [rice, asked];
const food = { id: 'f1', name: '家常豆腐', aliases: [], kcalPer100g: 110, source: 'manual' };
const estimated = [{ id: 'n1', name: '神秘豆腐', grams: 150, kcalPer100g: 200, source: 'llm', proteinPer100g: 8, estimated: ['proteinPer100g'] }];
const split = [...estimated, { id: 'n2', name: '醬汁', grams: 30, kcalPer100g: 90, source: 'llm', estimated: [] }];
const relooked = [{ ...asked, unresolved: undefined, kcalPer100g: 200, source: 'web' }];
const edit = patch => draft.map(i => i.id === 'a' ? { ...i, ...patch } : i);
const view = items => items.map(i => [i.name, i.grams, i.kcalPer100g]);

test('沒動過的項目：AI 估算、重新查詢的回覆取代那一項，其他項目不變', () => {
  assert.deepEqual(view(applyReply(draft, asked, estimated)), [['白飯', 200, 183], ['神秘豆腐', 150, 200]]);
  assert.deepEqual(view(applyReply(draft, asked, split)), [['白飯', 200, 183], ['神秘豆腐', 150, 200], ['醬汁', 30, 90]]);
  assert.deepEqual(view(applyReply(edit({ kcalPer100g: '' }), asked, relooked)), [['白飯', 200, 183], ['神秘豆腐', 80, 200]]); // 清空輸入框仍是待填
});
test('估算先完成、之後才從食物庫選好：只有選的那一項（保留原本克數），不會多一筆', () => {
  for (const reply of [estimated, split]) assert.deepEqual(view(placeFood(applyReply(draft, asked, reply), 'a', food)), [['白飯', 200, 183], ['家常豆腐', 80, 110]]);
});
test('要求進行中使用者已經決定（選食物庫、同一種、填熱量含 0、改名）或移除：晚到的回覆不採用', () => {
  const choices = { 食物庫: placeFood(draft, 'a', food), 同一種: edit({ ...food, id: 'a', foodId: 'f1', matched: true }), 填熱量: edit({ kcalPer100g: '45' }), 填0: edit({ kcalPer100g: '0' }), 改名: edit({ name: '嫩豆腐' }), 移除: [rice] };
  for (const [choice, items] of Object.entries(choices)) for (const reply of [estimated, split, relooked]) assert.equal(applyReply(items, asked, reply), null, choice);
});
test('要求進行中改了克數或營養素：回覆只有一項時照樣採用熱量，但保留使用者改的欄位', () => {
  const [, item] = applyReply(edit({ grams: '95', proteinPer100g: '12', estimated: [], nutrientsEdited: true }), asked, estimated);
  assert.deepEqual([item.kcalPer100g, item.grams, item.proteinPer100g, item.estimated, item.nutrientsEdited], [200, '95', '12', [], true]);
});
test('「＋ 從食物庫選」（picking 為 true）才加新項目；待填項目已不在時不加', () => {
  const added = placeFood(draft, true, food); assert.deepEqual(view(added), [...view(draft), ['家常豆腐', 100, 110]]); assert.notEqual(added[2].id, food.id);
  assert.deepEqual(view(placeFood(draft, 'a', food)), [['白飯', 200, 183], ['家常豆腐', 80, 110]]);
  assert.deepEqual(placeFood([rice], 'a', food), [rice]);
});
