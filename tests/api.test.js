import test from 'node:test';
import assert from 'node:assert/strict';
import { createApi } from '../client/api.js';

const missing = () => Response.json({ error: '請重新開啟首頁。', renewSession: true }, { status: 401 });
const ok = data => Response.json(data);
// 假的伺服器：routes[路徑] 依序回應（用完沿用最後一個）；sent 記錄實際送出的要求。
function client(routes) {
  const sent = [], csrf = { current: 'old' };
  const fetcher = async (url, options = {}) => {
    sent.push(`${options.method || 'GET'} ${url} ${options.headers?.['X-CSRF-Token'] || ''}`.trim());
    const list = routes[url]; return (list.length > 1 ? list.shift() : list[0])();
  };
  return { sent, csrf, api: createApi({ csrf, onPairing: () => sent.push('配對畫面'), fetcher, locks: null }) };
}
const renewed = { '/': [() => new Response('<html>')], '/api/status': [() => ok({ csrf: 'new', user: '' })] };

test('session 不存在：取得新 session 與 CSRF 後，原要求只重送一次', async () => {
  const c = client({ ...renewed, '/api/meals': [missing, () => ok({ id: 'm1' })] });
  assert.deepEqual(await c.api('/api/meals', { name: '飯' }), { id: 'm1' });
  assert.deepEqual(c.sent, ['POST /api/meals old', 'GET /', 'GET /api/status', 'POST /api/meals new']);
});
test('重送後仍說 session 不存在：顯示錯誤，不再重試', async () => {
  const c = client({ ...renewed, '/api/meals': [missing] });
  await assert.rejects(c.api('/api/meals', {}), { status: 401 });
  assert.deepEqual(c.sent, ['POST /api/meals old', 'GET /', 'GET /api/status', 'POST /api/meals new']);
});
test('取不到新 session（例如瀏覽器擋 cookie）：顯示錯誤，不重送；之後的要求會再試一次更新', async () => {
  const c = client({ '/': [() => new Response('')], '/api/status': [missing, () => ok({ csrf: 'new', user: '' })], '/api/meals': [missing, missing, () => ok({ id: 'm1' })] });
  await assert.rejects(c.api('/api/meals', {}), { status: 401 });
  assert.equal(c.sent.filter(x => x.startsWith('POST')).length, 1);
  assert.deepEqual(await c.api('/api/meals', {}), { id: 'm1' });
});
test('同時失敗的要求共用一次更新；更新完成後才收到的 401 直接重送，不再更新', async () => {
  let late; const slow = new Promise(resolve => { late = () => resolve(missing()); });
  const c = client({ ...renewed, '/api/a': [missing, () => ok('a')], '/api/b': [missing, () => ok('b')], '/api/c': [() => slow, () => ok('c')] });
  const last = c.api('/api/c');
  assert.deepEqual(await Promise.all([c.api('/api/a'), c.api('/api/b')]), ['a', 'b']);
  late(); assert.equal(await last, 'c');
  assert.equal(c.sent.filter(x => x === 'GET /').length, 1);
});
test('其他失敗都不更新也不重送：AI 服務未登入 401、配對 401、403、500、斷線', async () => {
  for (const [reply, expected] of [[() => Response.json({ error: '請先登入 ChatGPT。' }, { status: 401 }), { status: 401 }],
    [() => Response.json({ error: '請使用終端機顯示的 127.0.0.1 網址。' }, { status: 403 }), { status: 403 }],
    [() => Response.json({ error: '錯誤' }, { status: 500 }), { status: 500 }], [() => { throw new TypeError('斷線'); }, TypeError]]) {
    const c = client({ ...renewed, '/api/analyze': [reply] });
    await assert.rejects(c.api('/api/analyze', {}), expected); assert.deepEqual(c.sent, ['POST /api/analyze old']);
  }
  const c = client({ ...renewed, '/api/meals': [() => Response.json({ error: '這個裝置尚未配對。', pairing: true }, { status: 401 })] });
  await assert.rejects(c.api('/api/meals', {}), /尚未配對/); assert.deepEqual(c.sent, ['POST /api/meals old', '配對畫面']);
});
test('中止訊號：原要求與換 session 後重送的要求都能中止；共用的 session 更新不受影響', async () => {
  const stop = new AbortController(), seen = [];
  const hang = signal => new Promise((_, reject) => signal?.addEventListener('abort', () => reject(signal.reason), { once: true }));
  let tries = 0;
  const fetcher = async (url, { signal } = {}) => { seen.push([url, signal === stop.signal]);
    if (url === '/') return new Response('<html>'); if (url === '/api/status') return ok({ csrf: 'new', journal: 'owner' });
    if (!tries++) return missing(); setImmediate(() => stop.abort()); return Promise.race([hang(signal), new Promise(r => setTimeout(r, 200, ok({ late: true })))]); };
  const api = createApi({ csrf: { current: 'old' }, onPairing() {}, fetcher, locks: null });
  await assert.rejects(api('/api/estimate', {}, 'POST', stop.signal), { name: 'AbortError' });
  assert.deepEqual(seen, [['/api/estimate', true], ['/', false], ['/api/status', false], ['/api/estimate', true]]);
});
