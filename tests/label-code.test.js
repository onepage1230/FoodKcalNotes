import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { initialLabelCodes, labelCodes, LABEL_EVENTS } from '../client/label-code.js';

// 條碼查不到改拍營養標示的前端狀態（ADR 0013 §7）：每個事件之後，下一次分析帶哪個條碼、重試帶哪個條碼。
const CODE = '4710088000011';
const run = (...events) => events.reduce(labelCodes, initialLabelCodes);
const labeled = { type: 'label', code: CODE };

test('拍營養標示：記住條碼，下一次分析帶它；再按一次換成新的條碼', () => {
  assert.equal(run(labeled).pending, CODE);
  assert.equal(run(labeled, { type: 'label', code: '4710088000028' }).pending, '4710088000028');
  assert.equal(initialLabelCodes.pending, '');
});

for (const [type, why] of [['home', '回首頁'], ['manual', '改成手動輸入'], ['newPhoto', '首頁另開相機或相簿'], ['analyze', '送出分析後']]) {
  test(`${why}：清掉待帶的條碼，之後的分析不會帶到舊條碼`, () => {
    assert.equal(run(labeled, { type }).pending, '');
    assert.equal(run({ type }).pending, ''); // 本來就沒有條碼也不出錯
  });
}

test('工作建立：有帶條碼才記住，重試同一個工作時取回；不影響待帶的條碼', () => {
  const state = run(labeled, { type: 'analyze' }, { type: 'created', id: 'job-1', barcode: CODE }, { type: 'created', id: 'job-2', barcode: '' });
  assert.equal(state.jobs['job-1'], CODE); assert.equal(state.jobs['job-2'], undefined); assert.equal(state.pending, '');
  assert.equal(labelCodes(state, labeled).jobs['job-1'], CODE); // 之後再拍標示不改動已建立的工作
});

test('完整流程：拍標示 → 送出 → 回首頁拍別的，第二次分析不帶條碼，第一個工作重試仍帶條碼', () => {
  const state = run(labeled, { type: 'analyze' }, { type: 'created', id: 'job-1', barcode: CODE }, { type: 'home' }, { type: 'newPhoto' });
  assert.equal(state.pending, ''); assert.equal(state.jobs['job-1'], CODE);
});

test('未知事件直接丟錯，避免打錯事件名稱時悄悄沿用舊條碼', () => {
  assert.throws(() => labelCodes(initialLabelCodes, { type: 'camera' }), /未知的條碼事件/);
});

test('App.jsx 送出的事件剛好是表上的事件：不打錯名稱，也沒有漏接的事件', () => {
  const app = readFileSync(new URL('../client/App.jsx', import.meta.url), 'utf8');
  const used = new Set([...app.matchAll(/codeEvent\(\{type:'(\w+)'/g)].map(m => m[1]));
  assert.deepEqual([...used].sort(), [...LABEL_EVENTS].sort());
});
