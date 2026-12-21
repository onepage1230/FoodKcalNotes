# CLAUDE.md

需要 Node.js 24 以上。`npm test` 跑全部測試，`npm run build` 建置前端。

程式註解、錯誤訊息、UI 文字一律繁體中文；`README.md` 與 `README.en.md` 修改時兩份同步。ES modules，程式碼風格偏緊湊，沿用既有風格。

## 身分與日誌

- 經 Tailscale serve 的請求（帶 `Tailscale-User-Login` 或 `X-Forwarded-*`）一律視為遠端，即使 `Host` 是 127.0.0.1。安全模型依賴這點，**不要**加入其他反向代理或改綁 0.0.0.0。
- 安全前提（`OWNER_TOKEN` 關閉時本機要求即擁有者、Funnel／其他反向代理的禁忌、憑證明文）寫在 README「安全前提」。
- `OWNER_TOKEN=1`（Docker 預設；`createApp` 的 `ownerToken` 預設 null，測試與 `start.bat` 不受影響）：本機與 `OWNER_LOGIN` 都必須帶與資料夾 `owner.token` 相符的 `owner_token` cookie（每次要求比對，不記在 session）才是擁有者；否則為未配對（session 身分 `'Unpaired'`、`req.journal = null`），只能開首頁、靜態檔、精簡 `/api/status` 與 `POST /api/pair`。朋友不需要 token。配對成功會刪掉未配對的 session，由用戶端（`client/Pairing.jsx`）重新載入首頁取得擁有者 session。
- 本機與 `OWNER_LOGIN` 共用主日誌 `meals.sqlite`；其他登入身分各自一本 `friends/meals-<sha256前16碼>.sqlite`，食物庫共用主日誌。
- ChatGPT 登入、切換、登出、`/api/providers`、管理員檢視都只限本機，因為 OAuth 回程網址固定是 `http://127.0.0.1:<PORT>`。
- 朋友（非擁有者身分）的 AI 要求有並行（2）與每日（`FRIENDS_DAILY_LIMIT`）上限，在 `food-routes.js` 的 `claim`；擁有者不受限。朋友日誌最多保留 100 張照片（`journal.js` 的 `photoLimit`／`trimPhotos`，依存入順序清掉最早的照片、餐點保留，並用 incremental auto_vacuum 回收空間）。
- 登入失敗訊息存在 session，由 `/api/status` 的 `loginError` 取回，網址只帶 `?login_error=1`，前端不顯示網址裡的文字。
- 正式模式（`npm start`）送出 CSP，inline 腳本的雜湊由 `dist/index.html` 算出（`app.js` 的 `contentSecurityPolicy`）；在 `index.html` 加 inline 腳本或樣式前先確認 CSP。開發模式不送 CSP。

## 不可違反的設計原則

判斷原則：**準確優先，其次省 token。**

- 熱量 = 克數 × 每100g熱量 ÷ 100，由程式計算（`journal.js` 的 `kcal`、前端 `energy`），模型只給克數與每100g熱量，不給總熱量。
- 每項都有 `source`：`label`／本機庫（`matched`）／`web`／`llm`／`barcode`（條碼資料庫，社群資料、營養素等級低於 `web`／`label`）。只有引用經驗證的才能標 `web`。
- 食物庫快取：未經修改的 `web` 與 `label` 結果保存時寫入，同名不覆蓋；背景自動存檔的 `llm` 估算與使用者改過的項目不寫入；朋友日誌預設不寫入。`barcode` 結果保存時寫入（含條碼）；條碼只在熱量與同名食物相近（max(5 kcal, 15%)）時才附到既有食物；使用者確認品名並保存的項目不論來源（含 `llm` 估算）都附條碼。
- 營養素（蛋白質、脂肪、碳水、糖、鈉，每 100g）：`null` 是未知，不等於 0；總計回傳已知總量與未知數（顯示「至少」）。補估呼叫只填營養素、不改熱量，補的欄位列入 `estimated`（畫面標「估」）。`web` 的營養素只取與熱量同一個被引用的來源；引用驗證失敗降級為 `llm` 時，回應中的營養素全部捨棄。
- 營養素的食物庫快取例外（`journal.js` 的 `mergeNutrients`）：庫裡 `null` 的欄位可被補上；`estimated` 的欄位只能被有出處（非命中的 `web`／`label`）的值覆蓋；有出處的永不覆蓋；熱量、名稱、來源不動。使用者改過營養素的項目（`nutrientsEdited`）與預設的朋友日誌不寫入。連勝只看熱量，不看營養素。
- 重複記錄：候選餐點每次由既有紀錄即時歸納，不儲存、不新增欄位（餐點仍沒有餐別）。「再記一次」與點候選一律 `shareFoods:false`：不寫食物庫、不補營養素、不複製照片，與 `FRIENDS_CACHE` 無關。
- 體重紀錄：每本日誌每天一筆（同日覆蓋），與減重計劃獨立。目前體重 = 最新一筆紀錄，沒有紀錄才用計劃的 `weight`；計劃的 `weight` 語意是起始體重，只在設定或重新開始計劃時寫入，不隨紀錄改變。計劃另存 `startDate` 與 `startGoal`（起點每日目標，舊計劃缺欄位時退回目前每日目標，不遷移、讀取不補寫），預計達成日、總天數與計劃線以它們推算，記體重或改每日目標都不會改動；絕不自動修改每日熱量目標。赤字期（有計劃且目前體重 > 目標）蛋白質下限為 `max(1.4 × 基準體重, RDA 倍率 × max(起始, 目前體重))`；計劃線算法只在 `client/plan-line.js` 一份。
- 日期、時間、用餐時段（`mealTimeContext`）、連勝的「今天」都用**伺服器本地時間**，容器內必須設 `TZ`。

