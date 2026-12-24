// 呼叫本機 API：寫入要求附上 CSRF token，錯誤轉成 Error（訊息由伺服器提供）。
export function createApi({ csrf, onPairing, fetcher = fetch }) {
  return async function api(url, body, method) {
    const response = await fetcher(url, { method: method || (body !== undefined ? 'POST' : 'GET'),
      headers: body !== undefined || method === 'DELETE' ? { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf.current } : {},
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    const data = await response.json();
    if (data.pairing && response.status === 401) { onPairing(); throw new Error(data.error); } // 配對失效（換了配對碼）：回首頁顯示配對畫面
    if (!response.ok) throw Object.assign(new Error(data.error || `要求失敗 (${response.status})`), { status: response.status }); // status：條碼查詢要分辨 503（暫時無法查詢）
    return data;
  };
}
