// 呼叫本機 API：寫入要求附上 CSRF token，錯誤轉成 Error（訊息由伺服器提供）。
// 伺服器回 renewSession（session 過期、伺服器重啟，或另一個分頁換了 session 使 CSRF 不符）時，要求還沒有被處理：
// 換新 session 後重送一次，畫面上未送出的照片與文字不受影響。其他失敗一律不重送。
export function createApi({ csrf, onPairing, fetcher = fetch }) {
  let user, renewing = null, renewals = 0; // 同時失敗的要求共用 renewing；renewals 分辨要求送出後是否已經換過 session
  async function send(url, method, body) {
    const response = await fetcher(url, { method, headers: body !== undefined || method === 'DELETE' ? { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf.current } : {},
      ...(body !== undefined ? { body } : {}) });
    return { response, data: await response.json() };
  }
  const failure = ({ response, data }) => Object.assign(new Error(data.error || `要求失敗 (${response.status})`), { status: response.status }); // status：條碼查詢要分辨 503（暫時無法查詢）
  async function renew() {
    await fetcher('/'); // 沒有有效 session 時，開首頁會取得新的
    const result = await send('/api/status', 'GET');
    if (!result.response.ok) throw failure(result);
    // 同一個瀏覽器換了 Tailscale 帳號：不能把原帳號的內容寫進另一本日誌。未配對的狀態沒有 user，由重送後的配對流程處理。
    if (user !== undefined && !result.data.pairing && result.data.user !== user) throw new Error('登入身分已變更，請重新開啟首頁。');
    csrf.current = result.data.csrf; renewals++;
  }
  return async function api(url, body, method = body !== undefined ? 'POST' : 'GET') {
    const json = body !== undefined ? JSON.stringify(body) : undefined, before = renewals;
    let result = await send(url, method, json);
    if (result.data.renewSession) {
      if (renewals === before) await (renewing ??= renew().finally(() => { renewing = null; }));
      result = await send(url, method, json);
    }
    const { response, data } = result;
    if (data.pairing) { onPairing(); throw new Error(data.error || '這個裝置尚未配對。'); } // 配對失效（換了配對碼）：回首頁顯示配對畫面
    if (!response.ok) throw failure(result);
    if (url === '/api/status') user = data.user;
    return data;
  };
}
