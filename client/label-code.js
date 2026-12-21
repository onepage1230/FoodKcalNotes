// 條碼查不到改拍營養標示（ADR 0013 §7）：決定下一次分析要帶哪個條碼（'' 表示不帶）。
// 已建立的工作在伺服器記著自己的條碼，重試時從工作讀回，不經這裡。
const EVENTS = {
  label: (code, event) => event.code, // 條碼畫面按「拍營養標示」
  home: () => '', // 回首頁（含相機、條碼畫面按返回）
  manual: () => '', // 改成手動輸入
  newPhoto: () => '', // 首頁另開相機或相簿，拍的是別的東西
  analyze: () => '', // 送出分析：條碼已放進這次的請求
};
export const LABEL_EVENTS = Object.keys(EVENTS);

export function labelCode(code, event) {
  if (!Object.hasOwn(EVENTS, event.type)) throw new Error(`未知的條碼事件：${event.type}`);
  return EVENTS[event.type](code, event);
}
