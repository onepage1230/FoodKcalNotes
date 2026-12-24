// 呼叫本機 API：寫入要求附上 CSRF token，錯誤轉成 Error（訊息由伺服器提供）。
// 伺服器回 renewSession（session 過期、伺服器重啟，或另一個分頁換了 session 使 CSRF 不符）時，要求還沒有被處理：
// 換新 session 後重送一次，畫面上未送出的照片與文字不受影響。其他失敗一律不重送。
// 讀取也附上 CSRF token：cookie 被換成別的 session 時（另一個分頁，或更新到一半斷線）伺服器會拒絕，不會直接回傳另一本日誌。
// locks（Web Locks）：同一個瀏覽器的分頁輪流更新，後面的分頁沿用前面取得的 session，不會互相覆寫 cookie；不支援時各自更新。
export function createApi({ csrf, onPairing, fetcher = fetch, locks = globalThis.navigator?.locks }) {
  let journal, moved = false; // journal：這個分頁所屬日誌的識別值（/api/status）；moved：日誌已換成另一本，重新載入前拒絕所有要求
  let renewing = null, renewals = 0; // 同時失敗的要求共用 renewing；renewals 分辨要求送出後是否已經換過 session
  const guard = () => { if (moved) throw new Error('日誌或登入身分已變更，請重新開啟首頁。'); };
  async function send(url, method, body, token = csrf.current, signal) {
    guard();
    const response = await fetcher(url, { signal, method, headers: { ...(body !== undefined || method === 'DELETE' ? { 'Content-Type': 'application/json' } : {}), ...(token ? { 'X-CSRF-Token': token } : {}) },
      ...(body !== undefined ? { body } : {}) });
    const data = await response.json(); guard();
    return { response, data };
  }
  // 第一次記住日誌，之後核對：換了 Tailscale 帳號、OWNER_LOGIN 或資料夾時，不能把原日誌的內容寫進另一本。未配對的狀態沒有 journal，由重送後的配對流程處理。
  function bind(data) {
    if (data.pairing) return;
    moved ||= journal !== undefined && data.journal !== journal; guard();
    journal = data.journal;
  }
  const failure = ({ response, data }) => Object.assign(new Error(data.error || `要求失敗 (${response.status})`), { status: response.status }); // status：條碼查詢要分辨 503（暫時無法查詢）
  async function renew() {
    await fetcher('/'); // 沒有有效 session 時，開首頁會取得新的
    const result = await send('/api/status', 'GET', undefined, ''); // 舊的 CSRF token 已失效，不附上
    if (!result.response.ok) throw failure(result);
    bind(result.data);
    csrf.current = result.data.csrf; renewals++;
  }
  // signal（可省略）：中止這個要求；重送時同樣有效，但不中止其他要求共用的 session 更新。
  return async function api(url, body, method = body !== undefined ? 'POST' : 'GET', signal) {
    const json = body !== undefined ? JSON.stringify(body) : undefined, before = renewals;
    let result = await send(url, method, json, undefined, signal);
    if (result.data.renewSession) {
      if (renewals === before) await (renewing ??= (locks ? locks.request('session-renewal', renew) : renew()).finally(() => { renewing = null; }));
      result = await send(url, method, json, undefined, signal);
    }
    const { response, data } = result;
    if (data.pairing) { onPairing(); throw new Error(data.error || '這個裝置尚未配對。'); } // 配對失效（換了配對碼）：回首頁顯示配對畫面
    if (!response.ok) throw failure(result);
    if (url === '/api/status') bind(data);
    return data;
  };
}
