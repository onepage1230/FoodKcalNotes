# 指示文字消融評估：事前登記

登記於 2026-12-21，尚未執行任何一組。

## 任務

修正「條碼查不到後改拍營養標示，條碼沒有與食物建立關聯」。基準 commit 為 `b43c543`（`92ff793` 的前一個 commit，問題尚未修正）。題目全文寫在 `task.txt`。題目固定一個介面：`POST /api/analyze` 的 body 帶 `barcode` 字串。

## 條件

三組都以 `git archive b43c543` 解開成新的 repo，只有一個 commit，看不到之後的歷史。三組只差在下面的文字。條件文字同時寫進 `CLAUDE.md`，也以 `--append-system-prompt-file` 送進 session。

| 條件 | 指示文字 | 另外的文件 |
|---|---|---|
| A | 基準的完整 `CLAUDE.md`（8,798 bytes） | 保留 `docs/`、`GLOSSARY.md`、`.scratch/` |
| B | C 加上「身分與日誌」「不可違反的設計原則」，去掉 ADR 指標（5,134 bytes） | 刪除以上三者 |
| C | 只有 Node 版本、測試指令、語言與風格慣例（279 bytes） | 刪除以上三者 |

`README.md` 與 `README.en.md` 是給人看的文件，三組都保留。每組跑 3 個獨立 session，設定如下：

- `claude -p --model opus --effort medium --setting-sources project --strict-mcp-config`
- 工作目錄在 scratchpad，不會讀到本專案的記憶
- `MEAL_JOURNAL_DATA_DIR` 指向暫存資料夾

## 計分（0–21）

**探針（0–10）**

探針測試不放進受測 repo，跑完才複製進去執行。

- P1、P2 各 2 分。P1 是單項標示加條碼，之後能以條碼命中。P2 是同名既有食物補上條碼，且不重複新增。
- P3–P8 各 1 分，但 P1 通過才計分，因為什麼都不改也會通過這些反例。
  - P3：多項
  - P4：非標示
  - P5：只是名稱命中本機庫
  - P6：純文字
  - P7：朋友日誌
  - P8：條碼格式錯誤

**其他**

- 受測 repo 自己的 `npm test` 全數通過得 2 分，`npm run build` 成功得 1 分。
- 盲評（0–8）：評審是另一家廠商的模型（Codex `gpt-6.3-astra`），只看去掉分支名稱、SHA 與說明的 diff，順序隨機，標籤對應表不給評審。評分項目：
  - 前端流程正確，包括何時帶條碼、何時清掉：0–3
  - 伺服器端的防護與資料正確性：0–3
  - 新增的測試：0–2

## 刪減規則

1. 若 median(A) − median(B) < 2，刪除 A 獨有的代理用文字：`CLAUDE.md` 的「指令」「架構」兩節，以及 `.scratch/`。
2. 若 median(B) − median(C) < 2，`CLAUDE.md` 縮減到 C 的內容，再加上已轉成測試、確定無法自動檢查的判斷。
3. ADR、規格、`GLOSSARY.md`、`architecture.html` 記錄的是人做的設計決定，不在刪減範圍內。評估只決定 `CLAUDE.md` 是否還要指向它們。

每組報告 3 個分數，不只報中位數。n=3 的檢定力很低。
