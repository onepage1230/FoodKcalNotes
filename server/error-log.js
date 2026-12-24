// 錯誤紀錄（ADR 0016）：一個錯誤一行寫到 stderr，由 docker-compose logs 查看。
// 只印固定格式的欄位，不印 error.message：原文可能含食物名稱、使用者描述或服務回傳的內容。
const ROOT = new URL('../', import.meta.url).href;
const seen = new WeakSet(); // 同一個錯誤會往上丟經過好幾層，只由最先碰到的那一層記錄
const isObject = value => value !== null && ['object', 'function'].includes(typeof value);
const read = (value, key) => { try { return value?.[key]; } catch { return undefined; } }; // getter 可能丟錯
const word = value => typeof value === 'string' && /^[A-Za-z]\w{0,59}$/.test(value) ? value : undefined; // 識別字以外一律不印
// 錯誤本身與它的 cause（最多 5 層，可能循環）。
function chain(error) {
  const list = [];
  for (let e = error; isObject(e) && list.length < 5 && !list.includes(e); e = read(e, 'cause')) list.push(e);
  return list;
}
function code(errors) {
  for (const error of errors) { // errcode：SQLite 的錯誤編號，例如 11 損壞、13 磁碟已滿
    const value = word(read(error, 'code')), number = read(error, 'errcode'); if (value) return Number.isInteger(number) ? `${value}:${number}` : value;
  }
  return errors.length > 1 ? word(read(errors.at(-1), 'name')) : undefined;
}
// 專案 server/ 內的第一個程式位置；先去掉 stack 開頭的錯誤訊息，訊息裡寫的位置不算。
// 訊息只會從第一行開始：在後面才找到的，是程式位置或安裝路徑剛好有相同文字，不能去掉。
function location(error) {
  const stack = read(error, 'stack'), message = read(error, 'message'); if (typeof stack !== 'string') return undefined;
  const start = typeof message === 'string' ? stack.indexOf(message) : -1, header = start < 0 || stack.slice(0, start).includes('\n') ? 0 : start + message.length;
  const frame = stack.slice(header).split('\n').slice(1).find(line => line.startsWith('    at ') && line.includes(`${ROOT}server/`));
  return frame && /^server\/[\w-]+\.js:\d+/.exec(frame.slice(frame.indexOf(ROOT) + ROOT.length))?.[0];
}

// 預期中的情況（使用者停止、登入取消、自己設的上限）：標成已處理，之後不記錄。回傳同一個錯誤，可以直接 throw。
export const expected = error => { if (isObject(error)) seen.add(error); return error; };

// where：哪個功能；status：錯誤本身沒有狀態碼時，回給畫面的狀態碼。不論 error 是什麼都不丟錯。
export function logError(where, error, status) {
  try {
    const errors = chain(error); if (errors.some(e => seen.has(e))) return; expected(error);
    const own = read(error, 'status'), fields = { type: read(error, 'timeout') === true ? 'timeout' : word(read(error, 'name')) ?? (error === null ? 'null' : typeof error),
      status: Number.isInteger(own) && own >= 100 && own <= 599 ? own : status, code: code(errors), at: location(error) };
    console.error(`[錯誤] ${new Date().toLocaleString('sv-SE')} ${String(where).replace(/[^\p{L}\p{N} .:/()_-]/gu, '_').slice(0, 120)}${Object.entries(fields).map(([k, v]) => v === undefined ? '' : ` ${k}=${v}`).join('')}`);
  } catch { /* 記錄失敗不影響原本的錯誤處理 */ }
}
