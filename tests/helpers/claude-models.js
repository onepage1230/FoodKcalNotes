// 測試用的 Models API 回應（BetaModelInfo）：預設具備本程式需要的全部能力。
// dynamicSearch 對應 capabilities.code_execution，fallbacks 對應 allowed_fallback_models，missing 可再拿掉某項能力。
const yes = { supported: true };
export function modelInfo(id, { line = null, lifecycle = 'active', dynamicSearch = true, fallbacks = ['claude-opus-5'], missing } = {}) {
  const capabilities = { structured_outputs: { ...yes }, image_input: { ...yes }, code_execution: { supported: dynamicSearch },
    server_tools: { supported: true, web_search: { ...yes }, code_execution: { ...yes } },
    thinking: { supported: true, types: { adaptive: { ...yes } } }, effort: { supported: true, medium: { ...yes } } };
  missing?.(capabilities);
  return { type: 'model', id, display_name: `${id} 名稱`, line, lifecycle, capabilities, allowed_fallback_models: fallbacks };
}
