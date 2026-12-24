// 錯誤紀錄函式本身（ADR 0016）：奇怪的值不能丟錯，也不能多出一行。從使用者看得到的結果測的部分在 app.test.js「錯誤紀錄」。
import test from 'node:test';
import assert from 'node:assert/strict';

// 每次呼叫都用同一個 where；回傳印出的內容，去掉時間與測試檔沒有的 at。
async function printed(t, ...errors) {
  const { logError } = await import('../server/error-log.js'), out = [];
  t.mock.method(process.stderr, 'write', chunk => { out.push(String(chunk)); return true; });
  try { for (const error of errors) logError('測試', error); } finally { t.mock.restoreAll(); }
  return out.join('').replace(/^\[錯誤\] \d{4}-\d\d-\d\d \d\d:\d\d:\d\d /gm, '');
}
const trap = new Proxy({}, { get() { throw new Error('getter'); }, has() { throw new Error('has'); }, getPrototypeOf() { throw new Error('proto'); } });

test('奇怪的值：null、字串、數字、symbol、會丟錯的 getter、凍結的物件、循環的 cause，都只印一行而且不丟錯', async t => {
  const loop = new Error('x'); loop.cause = loop;
  for (const value of [null, undefined, '字串\n[錯誤] 偽造', 42, Symbol('x'), () => {}, {}, trap, Object.create(null), Object.freeze(new TypeError('x')), loop, { name: {}, status: '500', code: trap, stack: trap, message: trap }]) {
    const text = await printed(t, value); assert.match(text, /^測試 type=\w+[^\n]*\n$/); assert.doesNotMatch(text, /偽造|字串/);
  }
  assert.equal(await printed(t, null), '測試 type=null\n'); assert.equal(await printed(t, '字串'), '測試 type=string\n');
  assert.equal(await printed(t, Object.freeze(new TypeError('x'))), '測試 type=TypeError\n');
});
test('同一個錯誤只記一次，包成新的錯誤（cause）也算同一個；凍結的物件一樣', async t => {
  const error = Object.freeze(new Error('x'));
  assert.equal(await printed(t, error, error, new Error('包裝', { cause: error }), new Error('再包', { cause: new Error('包裝', { cause: error }) })), '測試 type=Error\n');
});
test('at 只取專案 server/ 內的第一個位置：不取套件，也不取錯誤訊息裡寫的', async t => {
  const root = new URL('../', import.meta.url).href, error = new Error(`x\n    at ${root}server/fake.js:1:1`);
  error.stack = `Error: ${error.message}\n    at f (${root}node_modules/pkg/server/index.js:2:2)\n    at g (${root}server/journal.js:33:4)\n    at h (${root}server/app.js:5:6)`;
  assert.equal(await printed(t, error), '測試 type=Error at=server/journal.js:33\n');
});
test('at 不受訊息內容影響：訊息與後面的程式位置、安裝路徑有相同文字時仍在；訊息裡寫的位置（單行、多行）不算', async t => {
  const root = new URL('../', import.meta.url).href, frames = `\n    at f (${root}server/journal.js:33:4)\n    at next (${root}node_modules/express/lib/express.js:1:1)`, at = 'at=server/journal.js:33';
  const make = (message, header = `Error: ${message}`) => { const error = new Error(message); error.stack = header + frames; return error; };
  for (const message of ['', 'x', 'server', 'Error', 'r', '\n', '    at ', root, `${root}server/fake.js:1:1`, `    at ${root}server/fake.js:1:1`, `x\n    at ${root}server/fake.js:1:1`, `x\n    at a (${root}server/fake.js:1:1)\ny\n\n    at ${root}server/fake.js:2:2`])
    assert.equal(await printed(t, make(message)), `測試 type=Error ${at}\n`, JSON.stringify(message));
  assert.equal(await printed(t, make('server', 'TypeError [ERR_SERVER]: server')), `測試 type=Error ${at}\n`);
  // stack 讀過之後 message 才被改掉：stack 開頭仍是原本的訊息。
  for (const [before, after] of [['原本', 'x'], ['原本', 'server'], ['原本', '原本，再補充'], [`原本 ${root}server/fake.js:1:1`, '換掉'], [`原本    at ${root}server/fake.js:1:1`, '原本'], ['原本', 42]]) {
    const error = make(before); error.message = after; assert.equal(await printed(t, error), `測試 type=Error ${at}\n`, JSON.stringify([before, after]));
  }
  assert.equal(await printed(t, Object.assign(new Error('x'), { stack: 42 })), '測試 type=Error\n');
});
test('欄位只收固定格式：不是識別字的代碼、不合理的狀態碼都不印；代碼可取自 cause', async t => {
  const make = (extra, cause) => Object.assign(new Error('x', { cause }), extra);
  assert.equal(await printed(t, make({ code: 'a b', status: 99999 })), '測試 type=Error\n');
  assert.equal(await printed(t, make({ code: '4710088000011', status: '500' })), '測試 type=Error\n');
  assert.equal(await printed(t, make({ code: 23 }, make({}, make({ code: 'ECONNRESET' })))), '測試 type=Error code=ECONNRESET\n');
  assert.equal(await printed(t, make({}, new SyntaxError('x'))), '測試 type=Error code=SyntaxError\n');
});
