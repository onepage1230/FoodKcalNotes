// 條碼查不到改拍營養標示（ADR 0013 §7）：決定哪一次分析要帶條碼。
// pending：下一次分析要帶的條碼（'' 表示不帶）；jobs：工作 id → 建立時帶的條碼，重試同一個工作時沿用。
export const initialLabelCodes = { pending: '', jobs: {} };

const clear = state => state.pending ? { ...state, pending: '' } : state;
const EVENTS = {
  label: (state, { code }) => ({ ...state, pending: code }), // 條碼畫面按「拍營養標示」
  home: clear, // 回首頁（含相機、條碼畫面按返回）
  manual: clear, // 改成手動輸入
  newPhoto: clear, // 首頁另開相機或相簿，拍的是別的東西
  analyze: clear, // 送出分析：條碼已放進這次的請求
  created: (state, { id, barcode }) => barcode ? { ...state, jobs: { ...state.jobs, [id]: barcode } } : state,
};
export const LABEL_EVENTS = Object.keys(EVENTS);

export function labelCodes(state, event) {
  const step = EVENTS[event.type];
  if (!step) throw new Error(`未知的條碼事件：${event.type}`);
  return step(state, event);
}
