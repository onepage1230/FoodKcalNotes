import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createJournal } from '../server/journal.js';
import { analyzeMeal } from '../server/food-analysis.js';
import { repeatCandidates } from '../server/repeat-candidates.js';

const answer = data => ({ text: typeof data === 'string' ? data : JSON.stringify(data), searched: false, citations: [] });
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const isRecognition = body => Array.isArray(body.input[0].content);
const foodOf = body => JSON.parse(body.input[0].content).food;
const names = n => '甲乙丙丁戊己庚辛'.slice(0, n).split('').map(c => '測試' + c);
const recognition = list => answer({ name: '測試餐', items: list.map((name, k) => ({ name, grams: 100 + k, aliases: [] })) });
// lookup(food, signal, body)：每一項查熱量時的回覆；辨識固定回傳 list。
async function run(t, list, lookup, options = {}) {
  const journal = createJournal(':memory:'); t.after(() => journal.close()); options.setup?.(journal);
  return analyzeMeal({ text: '測試餐', photo: '', fallback: options.fallback || 'llm', signal: options.signal, journal, emit() {},
    infer: async (body, signal) => isRecognition(body) ? recognition(list) : lookup(foodOf(body), signal, body) });
}
const estimate = { kcalPer100g: 150, notes: '估算' };
// 餐點裡的待填項目（保存後的樣子）；其他欄位故意帶著會觸發食物庫寫入的值。
const pending = (extra = {}) => ({ name: '測試謎', grams: 80, kcalPer100g: null, unresolved: true, ...extra });
const known = { name: '測試飯', grams: 200, kcalPer100g: 130, source: 'manual' };
const meal = (items, extra) => ({ name: '測試餐', day: '2026-10-02', time: '12:30', photo: '', items, ...extra });

test('一項查不到：其他項目照留，這一項標為待填（名稱、克數保留、沒有熱量）並在警告點名', async t => {
  const failures = { 無可用估計: () => answer({ kcalPer100g: null }), 格式錯誤: () => answer('我不知道'), 'JSON 不是物件': () => answer('null'), 超出範圍: () => answer({ kcalPer100g: 5000 }),
    拒絕: () => { throw new Error('Claude 拒絕處理這個要求，請改寫描述或手動新增。'); }, 逾時: () => { throw Object.assign(new Error('timeout'), { timeout: true }); },
    這一項的要求不被接受: () => { throw Object.assign(new Error('要求失敗（HTTP 400）'), { status: 400 }); } };
  for (const [reason, fail] of Object.entries(failures)) {
    const result = await run(t, names(3), food => food === '測試乙' ? fail() : answer(estimate));
    assert.deepEqual(result.items.map(i => [i.name, i.grams, i.kcalPer100g, !!i.unresolved]),
      [['測試甲', 100, 150, false], ['測試乙', 101, null, true], ['測試丙', 102, 150, false]], reason);
    assert.equal(result.warnings.filter(w => w.includes('測試乙') && w.includes('待填')).length, 1, reason);
  }
});
test('先搜尋再估算都失敗：待填那項只有待填警告，不會同時說「改用 LLM 估算」', async t => {
  const { warnings } = await run(t, names(2), food => answer({ kcalPer100g: food === '測試乙' ? null : 150 }), { fallback: 'web' });
  const about = name => warnings.filter(w => w.includes(name));
  assert.equal(about('測試乙').length, 1); assert.match(about('測試乙')[0], /待填/); assert.match(about('測試甲')[0], /改用 LLM 估算/);
});
test('待填項目不送去補估營養素；其他缺營養素的項目照常補估', async t => {
  const fills = []; const journal = createJournal(':memory:'); t.after(() => journal.close());
  journal.putFood({ name: '測試甲', kcalPer100g: 130, source: 'manual' });
  await analyzeMeal({ text: '測試餐', photo: '', fallback: 'llm', journal, emit() {}, infer: async body => {
    if (isRecognition(body)) return recognition(names(2));
    const content = JSON.parse(body.input[0].content);
    if (content.items) { fills.push(content.items.map(i => i.name)); return answer({ items: [] }); }
    return answer({ kcalPer100g: null });
  } });
  assert.deepEqual(fills, [['測試甲']]);
});
test('整體服務錯誤：保留原錯誤、不再開始新的查詢、中止進行中的查詢，全部結束後才回報', async t => {
  const errors = [401, 403, 429, 500, 529].map(status => Object.assign(new Error(`要求失敗（HTTP ${status}）`), { status }));
  errors.push(new Error('模型分析未完成（usage_limit_reached），請檢查額度或重試。'), Object.assign(new Error('Claude 連線失敗'), { network: true }),
    Object.assign(new Error('Claude 要求失敗（HTTP 400）：Your credit balance is too low to access the Anthropic API.'), { status: 400 }));
  for (const failure of errors) {
    let calls = 0, active = 0, aborted = 0;
    const promise = run(t, names(8), async (food, signal) => {
      calls++; active++;
      try {
        await wait(food === '測試乙' ? 5 : 20);
        if (food === '測試乙') throw failure;
        if (signal?.aborted) { aborted++; throw new DOMException('Aborted', 'AbortError'); }
        return answer(estimate);
      } finally { active--; }
    });
    await assert.rejects(promise, error => error === failure);
    const atFailure = calls; assert.equal(active, 0, failure.message);
    await wait(60);
    assert.deepEqual([atFailure, calls, aborted], [3, 3, 2], failure.message);
  }
});
// 搜尋（帶 tools）與估算分開回覆，記錄每次呼叫的種類。
async function searchThen(t, failure, kcalPer100g = 150) {
  const kinds = []; const result = run(t, names(2), (food, signal, body) => { if (food !== '測試乙') return answer(estimate);
    kinds.push(body.tools ? '搜尋' : '估算'); if (body.tools) throw failure; return answer({ kcalPer100g }); }, { fallback: 'web' });
  return { kinds, result };
}
test('搜尋時遇到額度或限流錯誤：不再多花一次估算，整餐失敗並保留原訊息', async t => {
  const failures = [401, 402, 429].map(status => Object.assign(new Error(`要求失敗（HTTP ${status}）`), { status }));
  failures.push(Object.assign(new Error('Claude 要求失敗（HTTP 400）：Your credit balance is too low to access the Anthropic API.'), { status: 400 }),
    Object.assign(new Error('OpenAI 要求失敗（HTTP 403 / usage_limit_reached）。'), { status: 403 }),
    ...['usage_limit_reached', 'rate_limit_exceeded', 'insufficient_quota'].map(code => new Error(`模型分析未完成（${code}），請檢查額度或重試。`)));
  for (const failure of failures) for (const kcal of [150, null]) {
    const { kinds, result } = await searchThen(t, failure, kcal);
    await assert.rejects(result, error => error === failure, failure.message); assert.deepEqual(kinds, ['搜尋'], failure.message);
  }
});
test('搜尋時遇到 403、5xx、400 或逾時：照舊降級為估算（ADR 0005）', async t => {
  const failures = [[400, 'invalid_request'], [403, 'insufficient_permissions'], [500, 'server_error'], [529, 'overloaded']].map(([status, code]) => Object.assign(new Error(`要求失敗（HTTP ${status} / ${code}）`), { status }));
  for (const failure of [...failures, Object.assign(new Error('timeout'), { timeout: true }), new Error('模型分析未完成（server_error），請檢查額度或重試。')]) {
    const { kinds, result } = await searchThen(t, failure);
    assert.deepEqual((await result).items.map(i => [i.kcalPer100g, i.source]), [[150, 'llm'], [150, 'llm']], failure.message); assert.deepEqual(kinds, ['搜尋', '估算'], failure.message);
  }
});
test('每一項都查不到：整個分析失敗並說明；只有一項時保留原本的錯誤', async t => {
  await assert.rejects(run(t, names(3), () => answer({ kcalPer100g: null })), /測試甲、測試乙、測試丙/);
  await assert.rejects(run(t, names(1), () => answer({ kcalPer100g: null })), /無法估計「測試甲」/);
  await assert.rejects(run(t, names(2), () => { throw Object.assign(new Error('timeout'), { timeout: true }); }), error => error.timeout);
});
test('使用者中止：整餐中止，不會變成待填', async t => {
  const controller = new AbortController(); let calls = 0;
  await assert.rejects(run(t, names(8), async () => { calls++; controller.abort(); throw new DOMException('Aborted', 'AbortError'); }, { signal: controller.signal }), { name: 'AbortError' });
  const atAbort = calls; await wait(20); assert.equal(calls, atAbort); assert.ok(calls <= 3);
});

test('待填標記存檔、重開後仍在；熱量只加總已知項目，營養素算未知', t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'unresolved-')), file = path.join(dir, 'test.sqlite'); let db = createJournal(file);
  t.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); }); // 先關閉再刪除：Windows 不能刪除仍開著的檔案
  const { id } = db.saveMeal(meal([known, pending()])); db.close(); db = createJournal(file);
  const saved = db.meal(id); assert.equal(saved.kcal, 260); assert.equal(saved.nutrients.protein.unknown, 2);
  assert.deepEqual(saved.items.map(i => [i.name, i.grams, i.kcalPer100g, !!i.unresolved]), [['測試飯', 200, 130, false], ['測試謎', 80, null, true]]);
  const again = db.saveMeal({ ...saved, name: '改名' }); assert.equal(again.items[1].unresolved, true); // 編輯別的欄位再存，標記不會不見
});
test('填入熱量（含 0）就清除待填；沒有標記的空熱量仍拒絕', t => {
  const db = createJournal(':memory:'); t.after(() => db.close());
  for (const kcalPer100g of [45, 0]) {
    const [item] = db.saveMeal(meal([pending({ kcalPer100g })])).items;
    assert.deepEqual([item.kcalPer100g, !!item.unresolved], [kcalPer100g, false]);
  }
  assert.throws(() => db.saveMeal(meal([{ ...known, kcalPer100g: null }])), /每 100g 熱量/);
});
test('空的項目：和其他無效項目一樣回報 400 驗證錯誤', t => {
  const db = createJournal(':memory:'); t.after(() => db.close());
  for (const item of [null, undefined, 0, '飯']) assert.throws(() => db.saveMeal(meal([item])), { status: 400 }, String(item));
});
test('待填項目不寫入食物庫、不加別名、不補營養素，即使帶著會觸發寫入的欄位', t => {
  const db = createJournal(':memory:'); t.after(() => db.close());
  const foodId = db.putFood({ name: '測試湯', kcalPer100g: 40, source: 'web' });
  db.saveMeal(meal([pending({ source: 'web', cache: true, barcode: '4711234567890' }),
    pending({ name: '測試湯', source: 'web', cache: true, matched: true, foodId, recognizedName: '謎之湯', proteinPer100g: 9 })]));
  assert.deepEqual(db.foods().map(f => [f.name, f.aliases, f.proteinPer100g, f.barcode]), [['測試湯', [], null, '']]);
  db.saveMeal(meal([{ ...known, name: '測試麵', source: 'web', cache: true }])); assert.ok(db.findFood(['測試麵'])); // 對照：有熱量的照常寫入
});
test('一週：有待填的日子回報待填項數與項目總數', t => {
  const db = createJournal(':memory:'); t.after(() => db.close());
  db.saveMeal(meal([known, pending()])); db.saveMeal(meal([pending()], { time: '18:00' })); db.saveMeal(meal([known], { day: '2026-10-01' }));
  assert.deepEqual(db.week('2026-10-02').filter(d => d.count).map(d => [d.day, d.kcal, d.unresolved, d.items]), [['2026-10-01', 260, 0, 1], ['2026-10-02', 260, 2, 3]]);
});
test('連勝：有待填且已知熱量未超標的日子不計入也不中斷；已知熱量已超標就中斷', t => {
  const db = createJournal(':memory:'); t.after(() => db.close()); db.updatePreferences({ goal: 1000 });
  const eat = (day, items) => db.saveMeal(meal(items, { day }));
  eat('2026-10-08', [known]); eat('2026-10-09', [known, pending()]); eat('2026-10-10', [known]);
  assert.equal(db.streak('2026-10-10'), 2);
  eat('2026-10-09', [{ ...known, grams: 1000 }]); assert.equal(db.streak('2026-10-10'), 1);
});
test('候選餐點：最近一次含待填項目時回報待填項數', () => {
  const at = (day, items) => ({ id: day, day, time: '08:00', name: '早餐', items });
  const [candidate] = repeatCandidates([at('2026-11-04', [known, pending()]), at('2026-11-03', [known, { ...known, name: '測試謎' }])], new Date(2026, 10, 5, 13, 0));
  assert.deepEqual([candidate.mealId, candidate.kcal, candidate.unresolved], ['2026-11-04', 260, 1]);
});
