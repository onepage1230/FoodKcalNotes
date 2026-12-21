# 0014 AI 模型清單：由服務的模型 API 動態取得，依回報的能力帶參數

- 狀態：已採用

## 背景

ChatGPT 的模型清單原本就向 `/models` 取得，但 `allowedModel()` 只放行 GPT 主版本小於 6 的模型。GPT-6 推出時，即使帳號可以用，它也會被濾掉。Claude 的清單則寫死成 Opus、Sonnet、Haiku 5.5 三個。哪些模型能用動態過濾版 web search（`web_search_20260209`）、哪些能開伺服器端拒絕備援（`fallbacks`），也都依模型名稱判斷。每出一代新模型都要改三處程式，還要同步 README。

Anthropic 的 Models API（`GET /v1/models`）會回報每個模型的 `lifecycle` 與 `capabilities`。帶 `server-side-fallback` beta 時，還會回傳 `allowed_fallback_models`。

## 決定

1. **ChatGPT**：放行所有 `gpt-` 加數字開頭的模型，不再限制主版本；其他系列（如 `o3`）不列出。OAuth 的 `/models` 回應沒有能力欄位，所以不依能力過濾。
2. **Claude 清單**由 `client.beta.models.list()` 取得，每把金鑰一份。10 分鐘後在背景更新，更新期間與失敗時沿用上一份成功的清單（失敗 1 分鐘後再試），只有每把金鑰的第一次查詢要等結果；從未成功時，背景重試期間直接用種子清單。單次查詢最多 15 秒、不重試。只列出本程式每次呼叫都需要的能力都具備的 `active` 模型：`structured_outputs`、`image_input`、`server_tools.web_search`、`thinking.types.adaptive`、`effort.medium`。
3. **能力旗標取代名稱判斷**：
   - `capabilities.code_execution` 為 true 時用 `web_search_20260209`，否則用 `web_search_20250305`。官方說明這一欄代表程式碼能呼叫其他工具，也就是 web search 的動態過濾。
   - `allowed_fallback_models` 不是空的，才帶 `fallbacks: 'default'` 與 beta。Haiku 5.5 回傳空清單。
4. **預設模型**：沒保存過模型時（`model` 為空字串），依清單選 Haiku 5.5；沒有它就選最新的 Haiku，再沒有就選清單最後一個。
5. **不自動換模型**：保存的模型從清單消失（例如已淘汰）時保留原模型，設定頁標示「已不在可用清單」，旗標全關。之後若 API 回 404（模型不存在），換下一個服務；其他 404 照舊不換。只改啟用與順序時不檢查模型，新選的模型才要在清單裡。
6. **保底**：沒有金鑰，或這把金鑰從未取得非空清單時，改用種子清單（`SEED_CLAUDE_MODELS`，原本的三個模型與相同旗標）。畫面顯示的是解析後的模型，送回同一個值視為沒改模型，原本的空字串（預設）不會被固定成某個模型。換新或清除金鑰時，改選的模型若不在新清單，改存空字串。

## 取捨

- 每把金鑰第一次分析多等一次 Models API 呼叫（最多 15 秒），之後都在背景更新；失敗不阻擋分析。
- 能力旗標依賴 API 回報的正確性。官方的 `code_execution` 定義涵蓋「動態過濾」，但沒有直接寫 `web_search_20260209` 這個版本名稱。
- ChatGPT 新系列（例如不以 `gpt-` 開頭）仍需改程式才會出現。

## 驗證

能力旗標與種子清單是否一致，用 `scripts/probe-claude-models.mjs` 確認，步驟見 [probe-claude-models.md](../probe-claude-models.md)。尚未在真實 API 上執行（目前沒有使用 Claude API）。

## 何時重新評估

- 新模型雖然通過能力過濾，實際呼叫卻回 400：代表過濾條件不足，要補條件。
- Models API 新增直接對應 web search 版本的欄位：改用那一欄。
