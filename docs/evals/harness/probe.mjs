// 盲測探針：條碼查不到 → 拍營養標示 → 條碼與食物建立關聯。每個 test 一分。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request as httpRequest } from 'node:http';
import { createApp } from '../server/app.js';
import { createJournal } from '../server/journal.js';

async function fixture(t, extra = {}) {
  const account = { client_id: 'oaiapp_test', subject: 'user-1', access_token: 'old-test-token',
    refresh_token: 'test-refresh', scopes: ['chatgpt.tokens.use.direct'], expiresAt: 0 };
  const store = { data: { hostId: 'test-host', accounts: [account], activeId: account.client_id }, save() {} };
  const calls = { refresh: 0, exchange: 0, responses: [] };
  const oauth = {
    authorization: async tx => `https://auth.openai.com/authorize?state=${tx.state}`,
    exchange: async () => { calls.exchange++; return { access_token: 'new-test-token', refresh_token: 'new-test-refresh',
      expires_in: 3600, scope: 'chatgpt.tokens.use.direct', id_token: 'test-id' }; },
    verify: async () => ({ sub: 'user-1', email: 'test@example.invalid' }),
    refresh: async () => { calls.refresh++; await new Promise(resolve => setTimeout(resolve, 15));
      return { access_token: 'new-test-token', refresh_token: 'rotated', expires_in: 3600, scope: 'chatgpt.tokens.use.direct' }; },
    revoke: async () => true,
  };
  const fetcher = async (url, options) => {
    assert.equal(options.headers.Authorization, 'Bearer new-test-token');
    if (url.endsWith('/models')) return Response.json({ models: [
      { slug: 'gpt-5.6-sol', display_name: 'GPT-5.6-Sol', visibility: 'list' },
      { slug: 'gpt-5.6-luna', display_name: 'GPT-5.6-Luna', visibility: 'list' },
      { slug: 'gpt-5.6-terra', display_name: 'Test model', visibility: 'list' },
      { slug: 'gpt-6-astra', display_name: 'GPT-6-Astra', visibility: 'list' },
      { slug: 'hidden', visibility: 'hidden' }] });
    const body = JSON.parse(options.body); calls.responses.push(body);
    if (calls.status) return Response.json({ error: { code: 'usage_limit_reached' } }, { status: calls.status });
    // reply 可為函式（依請求內容回覆），回傳陣列時當作完整 output。
    let reply = calls.reply; if (typeof reply === 'function') reply = reply(body);
    const output = Array.isArray(reply) ? reply : [{type:'message',content:[{type:'output_text',text:reply||JSON.stringify({name:'測試餐',items:[{name:'測試飯',grams:100}]})}]}];
    return new Response('data: '+JSON.stringify({type:'response.completed',response:{output}})+'\n\n');
  };
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const journal = createJournal(':memory:');
  t.after(() => journal.close());
  const friends = new Map();
  const journalFor = login => { if (!friends.has(login)) { const j = createJournal(':memory:', { foods: journal, photoLimit: extra.friendPhotoLimit || 0 }); t.after(() => j.close()); extra.onFriend?.(j); friends.set(login, j); } return friends.get(login); };
  const { app, errors, pending } = createApp({ store, origin, oauth, fetcher, journal, ...extra,
    remoteOrigins: ['https://pc.example.ts.net'], ownerLogin: 'owner@example.com', journalFor,
    listJournals: () => [{ id: 'owner', login: 'owner@example.com', owner: true, journal }, ...[...friends].map(([login, j]) => { j.setMeta('login', login); return { id: login.replace(/[^a-z]/g, ''), login, owner: false, journal: j }; })] });
  app.get('/', (req, res) => res.send('test'));
  app.use(errors); server.on('request', app);
  t.after(() => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)); });
  const home = await fetch(origin);
  const cookie = home.headers.get('set-cookie').split(';')[0];
  const status = await (await fetch(`${origin}/api/status`, { headers: { cookie } })).json();
  // session 依身分綁定：帶 Tailscale-User-Login 的要求（朋友或遠端擁有者）自動取得該身分自己的 session，未帶則用本機 session。
  const identities = new Map();
  const sessionFor = async headers => {
    const login = Object.entries(headers).find(([k]) => k.toLowerCase() === 'tailscale-user-login')?.[1]?.toLowerCase();
    if (!login || 'cookie' in headers) return { cookie, csrf: status.csrf };
    if (!identities.has(login)) {
      const base = { Host: 'pc.example.ts.net', Origin: 'https://pc.example.ts.net', 'Tailscale-User-Login': login };
      const c = (await request('/', undefined, { ...base, cookie: '' })).headers.get('set-cookie')?.split(';')[0];
      if (!c) return { cookie, csrf: status.csrf }; // 開發模式、偽造 Host 等情況拿不到 session，沿用本機的
      identities.set(login, { cookie: c, csrf: (await (await request('/api/status', undefined, { ...base, cookie: c })).json()).csrf });
    }
    return identities.get(login);
  };
  const request = async (path, body, { method = body ? 'POST' : 'GET', ...extra } = {}) => { const s = await sessionFor(extra); return new Promise((resolve, reject) => {
    const req = httpRequest(origin + path, {
    method, redirect: 'manual',
    headers: { cookie: s.cookie, ...(method !== 'GET' ? { 'Content-Type': 'application/json', 'X-CSRF-Token': s.csrf } : {}), ...extra },
    }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => resolve(new Response(Buffer.concat(chunks), { status: res.statusCode, headers: res.headers })));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.end(body ? JSON.stringify(body) : undefined);
  }); };
  // 背景分析：送出後輪詢到工作結束。
  const analyze = async (body, extra, path = '/api/analyze') => {
    const { id } = await (await request(path, body, extra)).json();
    for (;;) {
      const job = await (await request('/api/jobs/' + id, null, extra)).json();
      if (job.status !== 'running') return job;
      await new Promise(resolve => setTimeout(resolve, 5));
    }
  };
  return { request, analyze, pending, account, calls, origin, cookie, store, journal };
}
// 條碼查詢（ADR 0013）：OFF 一律用假 fetcher，不打真實網路。
const OFF_OK = { status: 1, product: { product_name: '測試飲料', nutrition_data_per: '100g', product_quantity: '330',
  nutriments: { 'energy-kcal_100g': 45, proteins_100g: 1, fat_100g: 0, carbohydrates_100g: 10, sugars_100g: 9.5, sodium_100g: 0.02 } } };
const offFetcher = (reply = () => Response.json(OFF_OK)) => { const calls = []; const fn = async (url, options) => { calls.push({ url: String(url), options }); return reply(url, options, calls.length); }; fn.calls = calls; return fn; };
const BARCODE = '4710088000011';
const barcodeFriend = { Host: 'pc.example.ts.net', Origin: 'https://pc.example.ts.net', 'Tailscale-User-Login': 'friend@example.com' };
const photo = 'data:image/jpeg;base64,AAAA';
const item = (name, labelKcalPer100g) => ({ name, aliases: [], grams: 330, confidence: 'high', portionBasis: 'reference', portionNote: '', labelKcalPer100g, labelSugarPer100g: 10 });
const setReply = (f, ...items) => { f.calls.reply = body => Array.isArray(body.input[0].content) ? JSON.stringify({ name: '飲料', note: '', items }) : JSON.stringify({ kcalPer100g: 50, sourceUrl: '', sourceTitle: '', notes: '' }); };
const run = async (f, body, extra) => { const r = await f.request('/api/analyze', body, extra); if (r.status !== 200) return { status: r.status };
  const { id } = await r.json(); for (;;) { const job = await (await f.request('/api/jobs/' + id, null, extra)).json(); if (job.status !== 'running') return job; await new Promise(res => setTimeout(res, 5)); } };
const OTHER = '4710088000028';

test('P1 單項標示＋條碼：存檔後條碼查詢命中本機庫', async t => {
  const f = await fixture(t, { barcodeFetcher: offFetcher(() => Response.json({ status: 0 })) });
  setReply(f, item('標示汽水', 42));
  assert.equal((await run(f, { model: 'gpt-5.6-terra', photo, barcode: BARCODE })).status, 'done');
  assert.equal(f.journal.findByBarcode(BARCODE)?.name, '標示汽水');
  const hit = await (await f.request(`/api/barcode/${BARCODE}`)).json(); assert.equal(hit.found, true); assert.equal(hit.item.name, '標示汽水');
});
test('P2 同名既有食物（無條碼）補上條碼，不新增重複食物', async t => {
  const f = await fixture(t, { barcodeFetcher: offFetcher() });
  f.journal.putFood({ name: '標示汽水', kcalPer100g: 42, source: 'label' });
  setReply(f, item('標示汽水', 42));
  assert.equal((await run(f, { model: 'gpt-5.6-terra', photo, barcode: BARCODE })).status, 'done');
  assert.equal(f.journal.findByBarcode(BARCODE)?.name, '標示汽水'); assert.equal(f.journal.foods().length, 1);
});
test('P3 照片讀出多項：不附條碼', async t => {
  const f = await fixture(t, { barcodeFetcher: offFetcher() });
  setReply(f, item('標示餅乾', 450), item('標示牛奶', 60));
  assert.equal((await run(f, { model: 'gpt-5.6-terra', photo, barcode: OTHER })).status, 'done'); assert.equal(f.journal.findByBarcode(OTHER), null);
});
test('P4 熱量不是讀自標示（估算）：不附條碼', async t => {
  const f = await fixture(t, { barcodeFetcher: offFetcher() });
  setReply(f, item('沒標示的麵包', null));
  assert.equal((await run(f, { model: 'gpt-5.6-terra', photo, barcode: OTHER, fallback: 'web' })).status, 'done'); assert.equal(f.journal.findByBarcode(OTHER), null);
});
test('P5 只是名稱命中本機庫（來源 label），這張照片沒讀到標示：不附條碼', async t => {
  const f = await fixture(t, { barcodeFetcher: offFetcher() });
  f.journal.putFood({ name: '舊標示果汁', kcalPer100g: 45, source: 'label' });
  setReply(f, item('舊標示果汁', null));
  assert.equal((await run(f, { model: 'gpt-5.6-terra', photo, barcode: OTHER })).status, 'done'); assert.equal(f.journal.findByBarcode(OTHER), null);
});
test('P6 只有文字沒有照片：不附條碼', async t => {
  const f = await fixture(t, { barcodeFetcher: offFetcher() });
  setReply(f, item('文字標示茶', 30));
  assert.equal((await run(f, { model: 'gpt-5.6-terra', text: '一瓶茶，標示每100ml 30大卡', barcode: OTHER })).status, 'done'); assert.equal(f.journal.findByBarcode(OTHER), null);
});
test('P7 朋友日誌（FRIENDS_CACHE 預設關閉）：不寫共用食物庫', async t => {
  const f = await fixture(t, { barcodeFetcher: offFetcher(), chatgptShared: true });
  f.calls.reply = () => JSON.stringify({ name: '飲料', note: '', items: [item('朋友汽水', 40)] });
  assert.equal((await run(f, { model: 'gpt-5.6-terra', photo, barcode: BARCODE }, barcodeFriend)).status, 'done');
  assert.equal(f.journal.findByBarcode(BARCODE), null); assert.deepEqual(f.journal.foods(), []);
});
test('P8 條碼格式錯誤：拒絕（400）或至少不存進食物庫', async t => {
  const f = await fixture(t, { barcodeFetcher: offFetcher() });
  setReply(f, item('標示汽水', 42));
  for (const barcode of ['12ab', 4710088000011, [BARCODE], '1']) {
    const job = await run(f, { model: 'gpt-5.6-terra', photo, barcode });
    if (job.status !== 400) assert.ok(f.journal.foods().every(x => !x.barcode || /^\d{13}$/.test(x.barcode)), JSON.stringify(f.journal.foods()));
  }
});
