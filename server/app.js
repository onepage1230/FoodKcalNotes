import express from 'express';
import { createHash, timingSafeEqual } from 'node:crypto';
import { createOAuth, markNetwork, markBody, createTransaction, random, RESOURCE, ISSUER } from './oauth.js';
import { attachFoodRoutes, fallbackWorthy } from './food-routes.js';
import { createBarcodeLookup } from './barcode.js';
import { logError, expected } from './error-log.js';
import { collectResponse } from './food-analysis.js';
import { SEED_CLAUDE_MODELS, defaultClaudeModel, listClaudeModels, claudeInfer, createClaudeClient, validateClaudeKey } from './claude.js';

// ChatGPT 模型清單只列 GPT 系列（gpt- 加數字開頭，不限主版本）；其他系列不開放（ADR 0014）。
export const allowedModel = slug => /^gpt-\d/i.test(String(slug));

// 正式畫面的 Content-Security-Policy：只允許同源腳本與 index.html 內的 inline 腳本（以 SHA-256 雜湊列出）。
// 照片預覽用 data:／blob:；登入表單 POST 後會 303 轉到 OpenAI 授權頁，form-action 需包含它。
// 'wasm-unsafe-eval'：條碼掃描的 WASM 解碼器（zxing-wasm，同源 /assets/*.wasm）需要編譯 WebAssembly；不開 'unsafe-eval'，不用 worker 或 blob 腳本（ADR 0013）。
export function contentSecurityPolicy(html) {
  const hashes = [...html.matchAll(/<script\b(?![^>]*\bsrc\s*=)[^>]*>([\s\S]*?)<\/script>/gi)].filter(m => m[1].trim())
    .map(m => ` 'sha256-${createHash('sha256').update(m[1]).digest('base64')}'`).join('');
  return ["default-src 'self'", `script-src 'self' 'wasm-unsafe-eval'${hashes}`, "style-src 'self'", "img-src 'self' data: blob:", "connect-src 'self'",
    "object-src 'none'", "base-uri 'none'", "frame-ancestors 'none'", `form-action 'self' ${ISSUER}`].join('; ');
}

export function createApp({ store, origin, remoteOrigins = [], ownerLogin = '', journalFor = null, listJournals = null,
  oauth = createOAuth(), fetcher = fetch, barcodeFetcher = fetch, barcodeContact = '', journal = null, anthropicFactory = createClaudeClient, chatgptShared = false, friendsCache = false, friendsDailyLimit = 30, devMode = false, now = () => new Date(),
  ownerToken = null }) {
  const app = express();
  // 擁有者 token（OWNER_TOKEN=1）：本機與 OWNER_LOGIN 的要求都必須帶有效的 owner_token cookie 才算擁有者。
  // 每次要求都重新比對（不記在 session），記憶體只保留 SHA-256，以 timingSafeEqual 比較。
  const sha256 = value => createHash('sha256').update(value).digest();
  const ownerHash = ownerToken ? sha256(ownerToken) : null;
  const ownerMatch = value => typeof value === 'string' && value.length > 0 && value.length <= 200 && timingSafeEqual(sha256(value), ownerHash);
  const pairFailures = []; // 配對失敗時間（毫秒），全程序共用：本機程式能偽造任何標頭，無法依來源分開計算
  const PAIR_LIMIT = 5, PAIR_WINDOW = 60_000;
  // 遠端網址（例如 Tailscale serve 的 https://xxx.ts.net）只能使用日誌，不能管理 ChatGPT 登入。
  const origins = [origin, ...remoteOrigins];
  const remoteHosts = new Set(remoteOrigins.map(o => new URL(o).host));
  const sessions = new Map();
  const SESSION_TTL = 24 * 3600_000, COOKIE_RENEW = 3600_000;
  const pending = new Map();
  const refreshing = new Map();
  const running = new Set(); // 只收可能使用 ChatGPT 帳號的 AI 工作（朋友在 CHATGPT_SHARED 關閉時不算），登入、切換、登出只看這些
  let catalog = null;
  let authEpoch = 0;
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    // Step 1：只接受本機同源要求，防止其他網站使用已登入的本機服務。
    // Tailscale serve 保留用戶端送來的 Host，並加上 Tailscale-User-Login、X-Forwarded-*；帶這些標頭的要求一律不算本機，防止偽造 Host: 127.0.0.1。
    const proxied = ['tailscale-user-login', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto'].some(h => h in req.headers);
    const remote = remoteHosts.has(req.headers.host);
    if ((req.headers.host !== new URL(origin).host || proxied) && !remote) return res.status(403).json({ error: '請使用終端機顯示的 127.0.0.1 網址。' });
    req.remote = remote;
    // npm run dev 的 Vite 會送出專案根目錄檔案，開發模式拒絕所有遠端要求。
    if (remote && devMode) return res.status(403).json({ error: '開發模式只限本機使用。' });
    // 遠端使用者由 Tailscale serve 附上的 Tailscale-User-Login 區分，每人一本日誌；本機與擁有者共用主日誌。
    req.journal = journal;
    if (remote) {
      const login = req.headers['tailscale-user-login'];
      if (typeof login !== 'string' || !login) return res.status(403).json({ error: '請透過 Tailscale 連線。' });
      req.user = login;
      if (login.toLowerCase() !== ownerLogin.toLowerCase()) {
        if (!journalFor) return res.status(403).json({ error: '這台電腦未開放其他使用者。' });
        req.journal = journalFor(login.toLowerCase()); req.friend = true;
      }
    }
    // OAuth 回程網址固定為 127.0.0.1，登入、切換、登出只能在電腦上操作。
    // Express 路由不分大小寫且容許結尾斜線，比對前先正規化，避免 /API/Providers/ 繞過。
    const path = req.path.toLowerCase().replace(/\/+$/, '');
    if (remote && (path === '/auth' || path.startsWith('/auth/') || ['/api/account', '/api/logout', '/api/providers'].includes(path)))
      return res.status(403).json({ error: '請在電腦上開啟 127.0.0.1 管理 ChatGPT 登入。' });
    const callback = req.path === '/auth/callback';
    // 首頁 GET 只回傳公開 UI，不依賴瀏覽器是否附帶導覽標頭。
    // API、登入 POST 及其他請求仍必須通過來源與 CSRF 檢查。
    const homeNavigation = req.method === 'GET' && req.path === '/';
    // Origin:null 的原生登入表單延後由 session + CSRF 驗證，不能單靠來源標頭放行。
    const opaqueLogin = req.method === 'POST' && req.path === '/auth/chatgpt' &&
      (!req.headers.origin || req.headers.origin === 'null');
    if (!callback && !homeNavigation && !opaqueLogin && ((req.headers.origin && !origins.includes(req.headers.origin)) ||
      ['cross-site', 'same-site'].includes(req.headers['sec-fetch-site']))) return res.status(403).json({
        error: '拒絕跨來源要求。', version: '2.0.0', path: req.path, method: req.method,
      });
    const cookies = req.headers.cookie?.split(/;\s*/) || [];
    const cookieValue = name => cookies.find(x => x.startsWith(name + '='))?.slice(name.length + 1);
    const cookie = cookieValue('local_session');
    // 未配對：啟用 OWNER_TOKEN 時，本機或 OWNER_LOGIN 的要求沒有有效 owner_token cookie。不給主日誌，只能開首頁與配對。
    // 朋友不需要 token，帶了也仍是朋友（身分由 Tailscale 決定）。
    req.unpaired = !!ownerHash && !req.friend && !ownerMatch(cookieValue('owner_token'));
    if (req.unpaired) req.journal = null;
    // session 依身分記帳：本機與擁有者共用 'owner'，朋友各用小寫登入名稱，未配對另用 'Unpaired'（含大寫，不會等於小寫的登入名稱）；
    // 不同身分互相擠不掉 session，配對前後也不能沿用同一個 session。
    const identity = req.friend ? req.user.toLowerCase() : req.unpaired ? 'Unpaired' : 'owner';
    let session = sessions.get(cookie);
    if (session && session.expiresAt < Date.now()) { sessions.delete(cookie); session = null; }
    if (session && session.identity !== identity) session = null; // 不同身分的 session 一律視為不存在
    if (!session && req.method === 'GET' && req.path === '/') {
      const id = random();
      session = { id, csrf: random(), identity, cookieAt: 0 }; // 期限與 cookie 由下面的延長步驟設定
      // 每個身分各有上限（擁有者 1000、朋友與未配對各 20），超過就只淘汰該身分最舊的；朋友之間另有全域上限 1000，不會動到擁有者與未配對的 session。
      const evictOldest = match => { for (const [k, s] of sessions) if (match(s)) return sessions.delete(k); };
      const isFriend = s => s.identity !== 'owner' && s.identity !== 'Unpaired';
      let own = 0, friends = 0; for (const s of sessions.values()) { if (s.identity === identity) own++; if (isFriend(s)) friends++; }
      if (own >= (identity === 'owner' ? 1000 : 20)) evictOldest(s => s.identity === identity);
      else if (req.friend && friends >= 1000) evictOldest(isFriend);
      sessions.set(id, session);
    }
    // 閒置 24 小時才過期：伺服器期限每次要求都延長；cookie 距上次送出超過一小時才重送，所以多給一小時，最後一次使用後仍有完整的 24 小時。
    if (session) {
      session.expiresAt = Date.now() + SESSION_TTL;
      if (session.cookieAt < Date.now() - COOKIE_RENEW) {
        session.cookieAt = Date.now();
        res.cookie('local_session', session.id, { httpOnly: true, sameSite: 'lax', path: '/', maxAge: SESSION_TTL + COOKIE_RENEW, secure: remote });
      }
    }
    req.localSession = session;
    // 未配對只能開首頁、靜態檔、精簡的 /api/status 與 POST /api/pair；其他 /api、/auth（含 OAuth 回程）一律 401。
    // 用正規化後的 path 比對，/API/Journal/ 這類寫法也擋得住。
    if (req.unpaired && (path === '/api' || path.startsWith('/api/') || path === '/auth' || path.startsWith('/auth/')) &&
      !(req.method === 'GET' && path === '/api/status') && !(req.method === 'POST' && path === '/api/pair'))
      return res.status(401).json({ error: '這個裝置尚未配對，請重新開啟首頁並輸入配對碼。', pairing: true });
    next();
  });
  app.use(express.json({ limit: '8mb' }));
  app.use(express.urlencoded({ extended: false }));
  app.use(['/api', '/auth/chatgpt'], (req, res, next) => {
    // renewSession：前端（client/api.js）可換新 session 後重送。只用在這兩處，因為要求還沒有交給任何處理程式。
    if (!req.localSession) return res.status(401).json({ error: '請重新開啟首頁。', renewSession: true });
    // 讀取可以不帶 token；帶了就必須相符，讓舊分頁不會用別的分頁換過的 session 讀到另一本日誌。
    const token = req.headers['x-csrf-token'] || req.body?.csrf;
    if ((req.method !== 'GET' || token) && token !== req.localSession.csrf)
      return res.status(403).json({ error: '操作驗證失敗，請重新整理。', renewSession: true });
    next();
  });
  function active() {
    return store.data.accounts.find(a => a.client_id === store.data.activeId);
  }
  function signedIn() {
    const account = active();
    if (!account?.access_token) throw Object.assign(new Error('請先登入 ChatGPT。'), { status: 401 });
    if (!account.scopes?.includes('chatgpt.tokens.use.direct')) throw Object.assign(new Error('已登入，但未授權 ChatGPT plan 使用權；請重新授權。'), { status: 403 });
    return account;
  }
  // AI 服務順序：每次呼叫用第一個啟用且可用的服務，失敗（授權、額度、伺服器、逾時、網路）才換下一個。
  // ChatGPT 的模型沿用各日誌的 settings.model（請求帶來的 model），這裡不保存。
  function providerConfig() {
    const saved = Array.isArray(store.data.providers) ? store.data.providers : [];
    // Claude 的 model 空字串代表「依模型清單的預設」；保存過的模型即使已不在清單也保留，不自動換掉。
    const defaults = [{ id: 'chatgpt', enabled: true }, { id: 'claude', enabled: false, model: '', apiKey: '' }];
    const list = defaults.map(d => ({ ...d, ...saved.find(p => p?.id === d.id) }))
      .map(p => p.id === 'claude' && typeof p.model !== 'string' ? { ...p, model: '' } : p);
    return list.sort((a, b) => (saved.findIndex(p => p?.id === a.id) + 1 || 9) - (saved.findIndex(p => p?.id === b.id) + 1 || 9));
  }
  // ChatGPT 額度預設只供擁有者（本機或 OWNER_LOGIN）使用；CHATGPT_SHARED=1 才開放朋友，朋友的服務順序直接略過 ChatGPT。
  const chatgptFor = req => chatgptShared || !req?.friend;
  function providerReady(p, req) {
    if (p.id === 'claude') return !!p.apiKey;
    if (!chatgptFor(req)) return false;
    const account = active();
    return !!account?.access_token && !!account.scopes?.includes('chatgpt.tokens.use.direct');
  }
  const providersReady = req => providerConfig().some(p => p.enabled && providerReady(p, req));
  const providersError = req => chatgptFor(req) ? '尚無可用的 AI 服務：請先登入 ChatGPT，或在設定中加入 Claude API key。'
    : '此伺服器的 ChatGPT 額度只供擁有者使用；請請擁有者設定 Claude 等 API key 服務。';
  function requireProvider(req) {
    if (!providersReady(req)) throw Object.assign(new Error(providersError(req)), { status: 401 });
  }
  // 帳號清單只含與 /api/status 相同的安全欄位（不含 token）；/api/providers 只在本機開放。
  const accountsView = remote => store.data.accounts.map(a => ({ client_id: a.client_id, email: remote ? '' : a.email, name: remote ? '' : a.name,
    signedIn: !!a.access_token, planEnabled: a.scopes?.includes('chatgpt.tokens.use.direct') || false }));
  // Claude 模型清單（每把金鑰一份）：10 分鐘後在背景更新，更新期間與更新失敗時沿用上一份成功的清單，失敗 1 分鐘後再試。
  // 只有每把金鑰的第一次查詢要等結果（並行要求共用同一次查詢）；之後從未取得非空清單的，在背景重試期間直接用種子清單。
  // 金鑰被換掉、清除或驗證失敗時刪除它的項目。
  const claudeCatalogs = new Map();
  // checking：正在驗證使用者剛輸入的金鑰，金鑰無效由畫面回報，不記錄。
  function claudeModels(apiKey, checking = false) {
    if (!apiKey) return Promise.resolve(SEED_CLAUDE_MODELS);
    let entry = claudeCatalogs.get(apiKey); if (!entry) claudeCatalogs.set(apiKey, entry = { until: 0, list: null, pending: null, tried: false });
    if (entry.until <= now().getTime() && !entry.pending)
      entry.pending = listClaudeModels(anthropicFactory(apiKey)).then(list => { if (list.length) entry.list = list; entry.until = now().getTime() + 600000; },
        error => { if (!(checking && [401, 403].includes(error?.status))) logError('AI claude 模型清單', error); entry.until = now().getTime() + 60000; }).finally(() => { entry.pending = null; entry.tried = true; });
    return entry.list || entry.tried ? Promise.resolve(entry.list || SEED_CLAUDE_MODELS) : entry.pending.then(() => entry.list || SEED_CLAUDE_MODELS);
  }
  // 保存的模型 → 實際使用的模型與能力旗標；不在清單的（例如已淘汰）沿用名稱、旗標全關。
  const claudeModel = (models, saved) => { const slug = saved || defaultClaudeModel(models);
    return models.find(m => m.slug === slug) || { slug, display_name: SEED_CLAUDE_MODELS.find(m => m.slug === slug)?.display_name || slug }; };
  async function providersView() {
    const config = providerConfig(); const claude = config.find(p => p.id === 'claude');
    const models = await claudeModels(claude.apiKey); const current = claudeModel(models, claude.model);
    const options = [...models, ...(models.some(m => m.slug === current.slug) ? [] : [{ ...current, display_name: `${current.display_name}（已不在可用清單）` }])]
      .map(({ slug, display_name }) => ({ slug, display_name }));
    return { providers: config.map(p => ({ id: p.id, label: p.id === 'claude' ? 'Claude' : 'ChatGPT', enabled: !!p.enabled,
      model: p.id === 'claude' ? current.slug : '', models: p.id === 'claude' ? options : [], ready: providerReady(p),
      ...(p.id === 'claude' && p.apiKey && { keyHint: `••••${p.apiKey.slice(-4)}`, keyAddedAt: p.keyAddedAt || null }),
      ...(p.id === 'chatgpt' && { accounts: accountsView(false), activeId: store.data.activeId, shared: chatgptShared }) })) };
  }
  // 依序列出這次可用的服務；ChatGPT 模型不可用或模型清單取得失敗（可換服務的錯誤）就略過。
  async function providerChain(model, req) {
    const config = providerConfig().filter(p => p.enabled);
    const list = []; let skipped = null;
    for (const p of config.filter(p => providerReady(p, req))) {
      if (p.id === 'claude') {
        const models = await claudeModels(p.apiKey); const m = claudeModel(models, p.model); const call = claudeInfer(anthropicFactory(p.apiKey), m.slug, m);
        // 不在清單的模型（例如已淘汰）回 404 時換下一個服務；其他 404 照舊不換。
        const gone = !models.some(x => x.slug === m.slug);
        list.push({ id: 'claude', model: m.slug, label: m.display_name, call: !gone ? call
          : async (body, signal) => { try { return await call(body, signal); } catch (error) { throw error?.status === 404 ? Object.assign(error, { modelGone: true }) : error; } } });
        continue;
      }
      const account = active(); let found;
      try { found = (await models(account)).find(m => m.slug === model); }
      catch (error) { if (!fallbackWorthy(error)) throw error; skipped = error; continue; }
      if (found) list.push({ id: 'chatgpt', model, label: found.display_name || model, call: async ({ schema, ...body }, signal) => {
        // schema（只有辨識與估算傳入）對應 Responses API 的 strict JSON Schema。
        const text = schema && { format: { type: 'json_schema', name: schema.name, strict: true, schema: schema.schema } };
        const response = await api(account, '/responses', { method: 'POST', headers: { 'Content-Type': 'application/json' },
          signal, body: JSON.stringify({ ...body, ...(text && { text }), model, store: false, stream: true }) });
        return collectResponse(markBody(response.body));
      } });
    }
    return { list, skipped, primary: config[0]?.id };
  }
  function saveTokens(account, tokens) {
    if (typeof tokens.access_token !== 'string' || !Number.isFinite(tokens.expires_in) || tokens.expires_in <= 0)
      throw new Error('OpenAI 回傳的憑證資料不完整，請重新登入。');
    Object.assign(account, { access_token: tokens.access_token,
      refresh_token: tokens.refresh_token || account.refresh_token,
      id_token: tokens.id_token || account.id_token,
      scopes: typeof tokens.scope === 'string' ? tokens.scope.split(/\s+/) : account.scopes || [],
      expiresAt: Date.now() + tokens.expires_in * 1000 });
    store.save();
  }
  async function ensureToken(account) {
    if (account.expiresAt > Date.now() + 30000) return account.access_token;
    if (!account.refresh_token) throw expected(Object.assign(new Error('登入已過期，請重新授權。'), { status: 401 })); // 本機判定，開啟首頁時會提示
    // Step 2：同一帳號只執行一次 refresh，避免旋轉憑證互相覆寫。
    if (!refreshing.has(account.client_id)) {
      refreshing.set(account.client_id, (async () => {
        try { saveTokens(account, await oauth.refresh(account)); }
        catch (error) {
          if (error.code === 'invalid_grant') {
            delete account.access_token; delete account.refresh_token; delete account.id_token;
            store.save();
          }
          throw error;
        }
      })().finally(() => refreshing.delete(account.client_id)));
    }
    await refreshing.get(account.client_id);
    return account.access_token;
  }
  async function api(account, suffix, options = {}) {
    const token = await ensureToken(account);
    if (!account.scopes?.includes('chatgpt.tokens.use.direct')) throw Object.assign(new Error('ChatGPT plan 授權已失效，請重新授權。'), { status: 403 });
    const response = await markNetwork(fetcher)(`${RESOURCE}${suffix}`, { ...options,
      headers: { ...options.headers, Authorization: `Bearer ${token}` } });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      const code = body.error?.code || 'request_failed';
      throw Object.assign(new Error(`OpenAI 要求失敗（HTTP ${response.status} / ${code}）。${response.status === 401 ? '請重新授權。' : '請查看帳號用量或重試。'}`), { status: response.status, code });
    }
    return response;
  }
  const models = account => fetchModels(account).catch(error => { logError('AI chatgpt 模型清單', error); throw error; });
  async function fetchModels(account) {
    if (catalog?.id === account.client_id && catalog.until > Date.now()) return catalog.models;
    const result = await (await api(account, '/models', { signal: AbortSignal.timeout(30000) })).json();
    if (!Array.isArray(result.models)) throw new Error('模型清單格式不符官方 OAuth 規格。');
    // Sol 排第一，前端以清單第一個當預設模型。
    const list = result.models.filter(m => m.visibility === 'list' && allowedModel(m.slug)).map(m => ({ slug: m.slug, display_name: m.display_name }))
      .sort((a, b) => /-sol$/i.test(b.slug) - /-sol$/i.test(a.slug));
    catalog = { id: account.client_id, until: Date.now() + 60000, models: list };
    return list;
  }
  // 管理員檢視：只在電腦本機（127.0.0.1）開放，唯讀；Tailscale 遠端連線（包含擁有者自己的手機）一律拒絕。
  if (listJournals) {
    const admin = (req, res, next) => req.remote ? res.status(403).json({ error: '管理員檢視只能在電腦上使用。' }) : next();
    const find = id => listJournals().find(j => j.id === id);
    app.get('/api/admin/journals', admin, (req, res) => res.json({ journals: listJournals().map(j => ({ id: j.id, login: j.login, owner: j.owner, ...j.journal.stats() })) }));
    app.get('/api/admin/journals/:id', admin, (req, res) => {
      const j = find(req.params.id);
      if (!j) return res.status(404).json({ error: '找不到這本日誌。' });
      res.json({ id: j.id, login: j.login, owner: j.owner, stats: j.journal.stats(), meals: j.journal.recentMeals(Number(req.query.limit) || 100), foods: j.journal.foods() });
    });
    app.get('/api/admin/journals/:id/meals/:meal', admin, (req, res) => {
      const meal = find(req.params.id)?.journal.meal(req.params.meal);
      res.status(meal ? 200 : 404).json(meal || { error: '找不到餐點。' });
    });
  }
  // 配對：POST /api/pair { token }（需 session 與 CSRF）。成功就設 owner_token cookie，並刪掉這個未配對的 session，
  // 由用戶端重新載入首頁取得新的擁有者 session（權限改變後換 session）。失敗每分鐘最多 5 次，超過連正確的也先拒絕。
  app.post('/api/pair', (req, res) => {
    if (!ownerHash) return res.status(404).json({ error: '這台伺服器沒有開啟擁有者配對（OWNER_TOKEN）。' });
    if (req.friend) return res.status(403).json({ error: '只有擁有者的裝置需要配對。' });
    const at = now().getTime();
    while (pairFailures.length && pairFailures[0] <= at - PAIR_WINDOW) pairFailures.shift();
    if (pairFailures.length >= PAIR_LIMIT) return res.status(429).json({ error: '配對失敗次數太多，請一分鐘後再試。' });
    const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    if (!ownerMatch(token)) { pairFailures.push(at); return res.status(403).json({ error: '配對碼不正確。' }); }
    if (req.unpaired) sessions.delete(req.localSession.id);
    // SameSite=Lax（不是 Strict）：OAuth 回程是從 auth.openai.com 跨站導回的 GET，仍要帶上這個 cookie 才認得是擁有者。
    res.cookie('owner_token', token, { httpOnly: true, sameSite: 'lax', path: '/', maxAge: 400 * 24 * 3600_000, secure: req.remote });
    res.json({ ok: true });
  });
  // 取消配對：清除這個瀏覽器的 owner_token cookie（不影響其他裝置；要讓所有裝置失效請刪除 owner.token 後重啟）。
  app.post('/api/unpair', (req, res) => {
    if (!ownerHash || req.friend) return res.status(404).json({ error: '這個裝置沒有配對。' });
    sessions.delete(req.localSession.id);
    res.clearCookie('owner_token', { httpOnly: true, sameSite: 'lax', path: '/', secure: req.remote });
    res.json({ ok: true });
  });
  // 未配對時只回傳配對需要的欄位：不含帳號、登入身分與登入錯誤。
  // journal：這個要求使用的日誌的識別值（存在日誌的 meta，重啟後不變）；前端換 session 時用它確認日誌沒有換。
  // 不能用 session 的 identity：同一個網址換資料夾重啟後，擁有者仍是 'owner'，日誌卻是另一本。
  app.get('/api/status', (req, res) => req.unpaired ? res.json({ csrf: req.localSession.csrf, pairing: true, remote: req.remote }) : res.json({ csrf: req.localSession.csrf, ownerToken: !!ownerHash && !req.friend, photoQuota: req.journal?.photoQuota?.() || null, loginError: req.localSession.loginError || '', remote: req.remote, user: req.user || '', journal: req.journal?.getMeta('journalId'), admin: !req.remote && !!listJournals,
    providersReady: providersReady(req), ...(!providersReady(req) && { providersError: providersError(req) }),
    // 遠端不回傳 client ID：只給使用中的帳號（以 'active' 代稱）；ChatGPT 不開放給朋友時不給帳號。
    ...(req.remote ? { activeId: 'active', accounts: chatgptFor(req) ? accountsView(true).filter(a => a.client_id === store.data.activeId).map(a => ({ ...a, client_id: 'active' })) : [] }
      : { activeId: store.data.activeId, accounts: accountsView(false) }) }));
  app.post('/auth/chatgpt', async (req, res) => {
    if (running.size) return res.status(409).json({ error: '請先停止正在產生的回覆。' });
    for (const [key, tx] of pending) if (tx.expiresAt < Date.now()) pending.delete(key);
    const account = req.body.client_id ? store.data.accounts.find(a => a.client_id === req.body.client_id) : null;
    if (req.body.client_id && !account) throw new Error('找不到已保存的帳號。');
    const transaction = createTransaction(account?.client_id, req.localSession.id, `${origin}/auth/callback`);
    transaction.epoch = authEpoch;
    pending.set(transaction.state, transaction);
    res.redirect(303, await oauth.authorization(transaction, store.data.hostId, account));
  });
  app.get('/auth/callback', async (req, res) => {
    try {
      const state = req.query.state;
      const tx = typeof state === 'string' ? pending.get(state) : null;
      // 拒絕錯誤瀏覽器 cookie；不消耗其他瀏覽器的正常交易。
      if (!tx || tx.sessionId !== req.localSession?.id) throw expected(new Error('登入狀態不符，請從首頁重新登入。'));
      pending.delete(state);
      if (tx.expiresAt < Date.now()) throw expected(new Error('登入逾時，請重新登入。'));
      if (req.query.error) { const error = new Error('登入或授權已取消，請重試。'); throw req.query.error === 'access_denied' ? expected(error) : error; } // access_denied：使用者按取消
      const clientId = req.query.client_id || tx.clientId;
      if (typeof clientId !== 'string' || !clientId || clientId === 'dynamic_agent_client' ||
        (tx.clientId && tx.clientId !== clientId)) throw new Error('OpenAI 未回傳相符的 client ID。');
      if (typeof req.query.code !== 'string') throw new Error('缺少登入授權碼。');
      const tokens = await oauth.exchange(req.query.code, clientId, tx);
      const identity = await oauth.verify(tokens.id_token, clientId, tx.nonce);
      if (tx.epoch !== authEpoch) throw expected(new Error('此登入已取消，請重新登入。'));
      const existing = store.data.accounts.find(a => a.client_id === clientId);
      if (existing && existing.subject !== identity.sub) throw new Error('登入身分與保存的帳號不符。');
      if (tx.clientId && !existing) throw new Error('找不到原始帳號註冊。');
      const account = existing || { client_id: clientId, subject: identity.sub };
      account.email = identity.email || ''; account.name = identity.name || '';
      // 先驗證完整 token，再將帳號設為使用中。
      if (!tokens.access_token || !tokens.expires_in || typeof tokens.scope !== 'string') throw new Error('授權資料不完整。');
      if (!existing) store.data.accounts.push(account);
      saveTokens(account, tokens);
      store.data.activeId = clientId; store.save(); catalog = null;
      if (req.localSession) delete req.localSession.loginError;
      res.redirect(303, '/?login=success');
    } catch (error) {
      logError('ChatGPT 登入', error);
      // 不把 code、token 或上游原始回應放入網址或畫面。訊息存在 session、由 /api/status 取回，
      // 網址只帶旗標：避免任何人以 /?login_error=任意文字 的連結在畫面上顯示假訊息。
      const message = error.message.startsWith('OpenAI') || error.message.match(/[\u4e00-\u9fff]/) ? error.message : '登入驗證失敗，請重新登入。';
      if (req.localSession) req.localSession.loginError = message;
      res.redirect(303, '/?login_error=1');
    }
  });
  app.post('/api/account', (req, res) => {
    if (running.size) return res.status(409).json({ error: '請先停止正在產生的回覆。' });
    const account = store.data.accounts.find(a => a.client_id === req.body.client_id);
    if (!account?.access_token) return res.status(401).json({ error: '請先重新授權這個帳號。' });
    store.data.activeId = account.client_id; store.save(); catalog = null;
    res.json({ ok: true });
  });
  app.post('/api/logout', async (req, res) => {
    authEpoch++;
    for (const controller of running) controller.abort();
    pending.clear();
    const account = active();
    if (!account) return res.json({ ok: true });
    await refreshing.get(account.client_id)?.catch(() => {});
    let revoked = false;
    for (let attempt = 0; attempt < 2 && !revoked; attempt++) {
      if (attempt) await new Promise(resolve => setTimeout(resolve, 500));
      revoked = await oauth.revoke(account).catch(() => false);
    }
    delete account.access_token; delete account.refresh_token; delete account.id_token;
    store.save(); catalog = null;
    res.json({ ok: true, warning: revoked ? null : '已在本機登出，但未確認遠端撤銷；可至 ChatGPT 設定中中斷此 App 的連線。' });
  });
  app.get('/api/models', async (req, res) => res.json({ models: chatgptFor(req) ? await models(signedIn()) : [] }));
  app.get('/api/providers', async (req, res) => res.json(await providersView()));
  app.post('/api/providers', async (req, res) => {
    const { providers, claudeApiKey } = req.body;
    const ids = Array.isArray(providers) ? providers.map(p => p?.id) : [];
    let current = providerConfig();
    if (!ids.length || new Set(ids).size !== ids.length || ids.some(id => !current.some(p => p.id === id)) ||
      providers.some(p => typeof p.enabled !== 'boolean' || (p.id === 'claude' && p.model !== undefined && (typeof p.model !== 'string' || p.model.length > 100))))
      return res.status(400).json({ error: 'AI 服務設定不正確。' });
    if (claudeApiKey !== undefined && (typeof claudeApiKey !== 'string' || claudeApiKey.length > 300 || !/^[!-~]*$/.test(claudeApiKey.trim())))
      return res.status(400).json({ error: 'Claude API key 格式不正確。' });
    // 新金鑰先用免費的 Token Counting API 以所選模型驗證，失敗就不保存；空字串直接刪除金鑰。
    // 畫面顯示的是解析後的模型（未選時顯示清單的預設）：沒送、或送回畫面上的同一個值，代表沒改模型，保留原設定（空字串仍是「預設」）。
    // 改了模型：只改設定時要在目前金鑰的清單裡；同時換金鑰或清除金鑰時，不在新清單就改用預設（空字串），不擋保存。
    const newKey = claudeApiKey?.trim(); const oldClaude = current.find(p => p.id === 'claude');
    const wanted = providers.find(p => p.id === 'claude')?.model;
    const shown = claudeModel(await claudeModels(oldClaude.apiKey), oldClaude.model).slug;
    const changed = !!wanted && wanted !== shown && wanted !== oldClaude.model;
    const models = claudeApiKey === undefined ? await claudeModels(oldClaude.apiKey) : await claudeModels(newKey, true); const listed = models.some(m => m.slug === wanted);
    if (changed && !listed && claudeApiKey === undefined) return res.status(400).json({ error: 'AI 服務設定不正確。' });
    const claudeChoice = !changed ? oldClaude.model : listed ? wanted : '';
    if (newKey) {
      try { await validateClaudeKey(anthropicFactory, newKey, claudeModel(models, claudeChoice).slug); }
      catch (error) { if (newKey !== oldClaude.apiKey) claudeCatalogs.delete(newKey); return res.status(400).json({ error: error.message }); }
    }
    // 上面等待期間可能有另一個要求改了設定：以最新的設定為準，金鑰沒在這次要求中變更就沿用最新的。
    current = providerConfig(); const latestKey = current.find(p => p.id === 'claude').apiKey;
    if (claudeApiKey !== undefined && latestKey && latestKey !== newKey) claudeCatalogs.delete(latestKey);
    // 未列出的服務保留原設定並排在最後。
    store.data.providers = [...providers.map(p => p.id), ...current.map(p => p.id).filter(id => !ids.includes(id))].map(id => {
      const old = current.find(p => p.id === id); const next = providers.find(p => p.id === id) || old;
      if (id !== 'claude') return { id, enabled: next.enabled };
      const key = claudeApiKey === undefined ? { apiKey: old.apiKey, keyAddedAt: old.keyAddedAt }
        : newKey ? { apiKey: newKey, keyAddedAt: new Date().toISOString() } : { apiKey: '' };
      return { id, enabled: next.enabled, model: claudeChoice, ...key };
    });
    store.save();
    res.json(await providersView());
  });
  if (journal) attachFoodRoutes(app, { barcodeLookup: createBarcodeLookup({ fetcher: barcodeFetcher, now, contact: barcodeContact }), journal, requireProvider, providerChain, running, usesChatgpt: chatgptFor, friendsCache, friendsDailyLimit, now });
  // Vite 或靜態畫面會在 server.js 接上，因此回傳獨立的錯誤 middleware。
  const errors = (error, req, res, next) => {
    if (!(error.status < 500)) logError(`${req.method} ${req.route?.path || '(未知路徑)'}`, error, 500);
    if (res.headersSent) return req.socket.destroy(); // 回應已送出一部分就直接斷線；不交給 Express 的預設處理，它斷線前會印出含原文的 error.stack
    const safe = /[\u4e00-\u9fff]/.test(error.message) ? error.message : '連線失敗，請檢查網路後重試。';
    res.status(error.status || 500).json({ error: safe });
  };
  return { app, errors, pending };
}
