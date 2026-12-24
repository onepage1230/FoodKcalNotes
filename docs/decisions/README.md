# 設計決策紀錄（ADR）

架構決策紀錄（Architecture Decision Record，ADR）記下一個重要設計決定的背景、考慮過的選項、最後的選擇與代價，讓之後的人知道「為什麼這樣做」，以及什麼情況下該重新檢討。

## 實作前決策

| 編號 | 標題 | 狀態 |
| --- | --- | --- |
| [0001](0001-kcal-computed-by-program.md) | 熱量不讓 AI 給，由程式計算 | 已採用 |
| [0002](0002-citation-verification.md) | 出處網址驗證，防止編造引用 | 已採用 |
| [0003](0003-exclusive-words.md) | 互斥詞硬規則 | 已採用 |
| [0004](0004-food-library-caching.md) | 快取策略：什麼可以存進本機食物庫 | 已採用 |
| [0005](0005-tiered-ai-calls.md) | 省 token 的分層呼叫設計 | 已採用 |
| [0006](0006-no-rag-or-llm-wiki.md) | 不採用 RAG／LLM wiki | 已決定：不採用 |

## 實作後細化決策

| 編號 | 標題 | 狀態 |
| --- | --- | --- |
| [0007](0007-structured-output-search-step.md) | 辨識與估算用 JSON Schema 結構化輸出，搜尋步驟維持自由文字 JSON | 已採用 |
| [0008](0008-meal-time-context.md) | 辨識提示詞加入用餐時段 | 已採用 |
| [0009](0009-chatgpt-first-for-recognition.md) | 辨識預設由 ChatGPT 優先，Claude 為可選備援 | 已採用 |

## 功能擴充決策

| 編號 | 標題 | 狀態 |
| --- | --- | --- |
| [0010](0010-nutrients.md) | 加入五項營養素，以及估算營養素的快取例外 | 已採用（分三階段實作） |
| [0011](0011-repeat-meals.md) | 重複記錄：用「常見時間」找候選餐點，不替餐點加餐別欄位 | 已採用 |
| [0012](0012-protein-floor-during-deficit.md) | 減重期蛋白質下限：不隨體重下降，倍率提高到 1.4 g/kg | 已採用 |
| [0013](0013-barcode-lookup.md) | 條碼查詢：來源 `barcode`、使用者確認後才寫入、AI 查條碼為使用者觸發 | 已採用（尚未實作） |
| [0014](0014-dynamic-model-lists.md) | AI 模型清單：由服務的模型 API 動態取得，依回報的能力帶參數 | 已採用 |
| [0015](0015-daily-snapshots.md) | 每日快照：由服務產生可還原的日誌複本，在子程序執行 `VACUUM INTO` | 已採用 |
| [0016](0016-error-log.md) | 錯誤紀錄：一個錯誤一行寫到 stderr，只記固定欄位，不記訊息原文 | 已採用 |

所有決定都依同一個判斷原則：**準確優先，其次省 token；兩者衝突時，選準確。**
