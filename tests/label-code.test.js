import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { labelCode, LABEL_EVENTS } from '../client/label-code.js';

// 條碼查不到改拍營養標示的前端狀態（ADR 0013 §7）：每個事件之後，下一次分析帶哪個條碼。
const CODE = '4710088000011';
const run = (...events) => events.reduce(labelCode, '');
const labeled = { type: 'label', code: CODE };

test('拍營養標示：記住條碼，下一次分析帶它；再按一次換成新的條碼', () => {
  assert.equal(run(labeled), CODE);
  assert.equal(run(labeled, { type: 'label', code: '4710088000028' }), '4710088000028');
});

for (const [type, why] of [['home', '回首頁'], ['manual', '改成手動輸入'], ['newPhoto', '首頁另開相機或相簿'], ['analyze', '送出分析後']]) {
  test(`${why}：清掉待帶的條碼，之後的分析不會帶到舊條碼`, () => {
    assert.equal(run(labeled, { type }), '');
    assert.equal(run({ type }), ''); // 本來就沒有條碼也不出錯
  });
}

test('未知事件直接丟錯（含物件原型上的名稱），避免打錯事件名稱時悄悄沿用舊條碼', () => {
  for (const type of ['camera', 'constructor', 'toString', '__proto__']) assert.throws(() => labelCode(CODE, { type }), /未知的條碼事件/, type);
});

test('App.jsx 接線：每個入口送出該有的事件，事件名稱都在表上', () => {
  const app = readFileSync(new URL('../client/App.jsx', import.meta.url), 'utf8');
  const used = [...app.matchAll(/codeEvent\(\{type:'([^']+)'/g)].map(m => m[1]);
  assert.deepEqual([...new Set(used)].sort(), [...LABEL_EVENTS].sort());
  // 首頁的相機與相簿是兩個入口，各自都要清掉舊條碼。
  assert.match(app, /className="camera-button"[^>]*onClick=\{\(\)=>\{codeEvent\(\{type:'newPhoto'\}\)/);
  assert.match(app, /className="album-button" onClick=\{\(\)=>\{codeEvent\(\{type:'newPhoto'\}\);[^}]*album\.current\.click\(\)/);
  assert.match(app, /function goHome\(\)\{[^}]*codeEvent\(\{type:'home'\}\)/);
  assert.match(app, /function manualDraft\(\)\{codeEvent\(\{type:'manual'\}\)/);
  assert.match(app, /onLabel=\{code=>\{codeEvent\(\{type:'label',code\}\)/);
  // 重試從伺服器的工作紀錄讀回條碼。
  assert.match(app, /async function retryJob\(id\)\{[^\n]*barcode:j\.barcode/);
});
