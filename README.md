[English](README.en.md) | **繁體中文**

# 飲食日誌 · FoodKcalNotes

在自己電腦上執行的繁體中文飲食熱量日誌（PWA；Express + `node:sqlite` + React/Vite），針對台灣常見食物與份量設計。手機拍照或打字，AI 辨識食物與份量，熱量優先取自本機食物庫與可核對的來源，最後由程式計算。設計原則是**準確優先，其次才是少呼叫模型**。

架構細節（系統、辨識流程、資料庫）見 [`docs/architecture.html`](docs/architecture.html)。

> **授權：** 本專案以 [MIT License](LICENSE) 開源，可自由使用、修改、再發布（含商業用途）。**二次創作或再發布時，請保留原本的版權聲明與 MIT 授權全文。** `data/` 內的營養資料依各自來源授權，使用時請依 [`data/ATTRIBUTION.md`](data/ATTRIBUTION.md) 標示出處。

## 特色

<p align="center"><img src="docs/img/highlights.svg" alt="特色一覽" width="100%"></p>

- **越用越準、越用越省**：網路查到的資料與包裝營養標示，保存餐點時自動存進本機食物庫（同名不覆蓋，改過名稱或熱量的項目不存；有出處的資料之後還會取代食物庫裡估算的營養素）；下次記同樣的食物直接命中、不再呼叫模型，AI 判斷為同一種食物時會自動記下新的叫法，你也可以手動按「其實是同一種」教它認得。
- **框架完全免費開源，只需接入自己的 AI**：程式本身免費、以 MIT 授權開源；只要用自己的 ChatGPT 帳號 OAuth 登入（不需 OpenAI API key），或填自己的 Claude API key 即可使用，兩者可同時設定、依順序自動備援。AI 用量計入你自己的方案或帳戶。
- **連勝與減重目標**<br>`TDEE = (10 × 體重kg + 6.25 × 身高cm − 5 × 年齡 + 5〔男〕／−161〔女〕) × 活動係數`<br>設定每日熱量目標與減重計劃（依 Mifflin-St Jeor 公式推估每週減重與預計達成日）；從今天往回數，每天有記錄且不超過目標就累積連勝，首頁以火焰圖示顯示。
- **五項營養素與每日目標**：除了熱量，每項食物也記錄每 100g 的蛋白質、脂肪、碳水化合物、糖（總糖）與鈉，總量由程式計算。查不到的記為「未知」而不是 0，總計顯示「至少 X g」；AI 補估的數字標「估」。減重計劃會依國健署 DRIs 第八版帶出每日營養目標建議值，可逐項覆寫，首頁只在有把握時提示不足或超標。
- **體重紀錄與趨勢圖**：每天可記一筆體重（同一天再記就覆蓋，可補記、修改、刪除，不能記未來），沒有減重計劃也能用。設定頁的體重卡片顯示每日體重與 7 天移動平均的趨勢圖，有計劃時再加計劃線，並提示距離上次紀錄幾天；每本日誌各自一份。
- **份量估得有依據**：以照片中的筷子、飯碗、手機等常見物品比例估重量，並依你的身高推算拳頭大小，文字寫「飯一拳頭」也能換算。
- **拍包裝標示更準**：照片中的營養標示清楚可讀時，直接依標示換算，不必另外查資料。
- **拍完就能關 app**：分析在背景執行，完成後自動存成餐點，之後再慢慢修改；改名後「以新名稱重新查詢」只重查那一項。
- **煎炒煮炸分得清楚**：提示詞特別要求辨識時寫出看得到的烹調方式與油量（乾煎雞腿、炸雞排、油亮炒青菜、清燙、勾芡），查資料時烹調狀態也必須相符；程式另外擋下炸≠蒸、生≠熟、無糖≠含糖等互斥詞，茶葉蛋、滷蛋、水煮蛋也不會混為一談。互斥詞清單位於 `server/journal.js` 的 `EXCLUSIVE`，可依需求自行增修。
- **內建台灣在地資料**：附食藥署食品營養成分資料 137 筆（含蛋白質、脂肪、碳水、糖與鈉）、國健署「熱量知多少」22 筆，蛋餅、小籠包、蚵仔煎這類早餐與小吃開箱就查得到；也支援用 `npm run import-foods` 匯入自己整理的資料（格式同 data/*.json）。內建資料位於 `data/*.json`。
- **每一項都查得到出處**：逐項標示來源（營養標示／本機食物庫／網路資料／LLM 估算）；網路資料附可點開核對的引用，且引用網址必須真的出現在搜尋結果中才算數。

## 設計依據（研究）

- **份量是最大誤差來源，所以克數可隨時修正、熱量由程式即時重算**：研究顯示，提供各食材的正確重量後，多模態 LLM 的熱量誤差由約 51% 降到最低 29%（[Bhatambarekar, Virginia Tech 碩士論文, 2025](https://vtechworks.lib.vt.edu/items/b67c2a61-f283-41ba-9602-9798306b9529)）；ChatGPT-5 只看照片時熱量 MAPE 為 30.5%，加上詳細食材資訊後降到 13.9%（[Nutrients, 2025](https://pmc.ncbi.nlm.nih.gov/articles/PMC12655113/)）。本程式的克數仍由 AI 估計，但每 100g 熱量取自可核對的資料，改正克數就會立即重算，不需重新呼叫 AI。
- **提示詞加入用餐時段**：在提示詞加入時間、地點等情境資訊後，各模型的份量平均誤差約減少 53 g（[arXiv:2507.07048, 2025](https://arxiv.org/abs/2507.07048)）；本程式只加入時段，不使用位置。
- **預設使用 ChatGPT，Claude 為可選備援**：Nutrition5k 多食物餐點的單項克數誤差（PMAE），GPT-5.5 為 38.7%，Claude Opus 4.8 與 Fable 5 約為 51–53%（[arXiv:2607.16514, 2026](https://arxiv.org/abs/2607.16514)）；另一項研究中各模型都低估克數 12–37%，Haiku 5.5 約 −37%（[arXiv:2610.26538, 2026](https://arxiv.org/abs/2610.26538)）。順序可在設定中調整。
- **不做單目深度或 3D 重建**：單張照片的深度資訊在上述研究中未帶來改善（[arXiv:2607.16514, 2026](https://arxiv.org/abs/2607.16514)）；MetaFood 2025 單張照片體積估計中，最佳的 3D 重建方法 MAPE 為 0.21，GPT-5.2 直接估計為 0.34（[arXiv:2602.13041, 2026](https://arxiv.org/abs/2602.13041)）；3D 重建較準，但需另建一整套重建流程，本程式改以照片中的參照物比例估重。
- **不把舊照片當範例送給模型**：多模態 in-context learning 主要依賴文字，圖片幾乎沒有影響（[CVPR 2024 Workshop](https://arxiv.org/abs/2404.15736)）；在提示詞加入 5 筆最相近的資料庫餐點後，熱量 MAE 只從 120.38 變為 120.21（[SnappyMeal, 2025](https://arxiv.org/abs/2511.03907)）。

數字為原論文在其資料集上的結果，實際效果依使用情境而異。

設計決策紀錄（ADR）見 [`docs/decisions/`](docs/decisions/)。

## 功能

<p align="center">
  <img src="docs/img/screen-home.png" width="200" alt="首頁：當日餐點、總熱量、週條與連勝">
  <img src="docs/img/screen-result.png" width="200" alt="結果頁：品項、來源標籤、重量與每100g熱量">
  <img src="docs/img/screen-plan.png" width="200" alt="設定：每日目標與減重計劃">
</p>
<p align="center">
  <img src="docs/img/screen-foods.png" width="200" alt="本機食物庫">
  <img src="docs/img/screen-home-dark.png" width="200" alt="首頁（深色外觀）">
</p>
<p align="center"><sub>首頁 · 結果頁 · 每日目標與減重計劃 · 本機食物庫 · 深色外觀（皆為示範資料）</sub></p>

- **記錄**：拍照、選相簿照片，或輸入文字（例如「一碗滷肉飯，飯約150克」）。不設定 AI 也能手動記一餐。
- **掃條碼**：首頁輸入列的「條碼」用相機掃包裝條碼（iPhone Safari 用內建的 WASM 解碼器，相機需要 `127.0.0.1` 或 Tailscale 的 HTTPS 網址），也可以手動輸入 8～14 位條碼數字。先查本機食物庫，再查 [Open Food Facts](https://world.openfoodfacts.org)（資料以 ODbL 授權，由社群提供、**未經驗證**），命中後顯示品名、每 100g（或 100ml）熱量與營養素、警告與該商品的 OFF 頁連結，預設克數為整包淨重（沒有就一份），確認後才保存；改過名稱或熱量的不寫入食物庫，沒改過的連同條碼寫入，下次同一條碼通常直接命中本機庫（同名但熱量差很多的另一個商品不會被附上條碼，仍會再查一次）。查不到時可拍營養標示（照片只讀出一項標示時，自動存檔會把條碼連到這個食品，下次掃描直接命中）、手動新增，或按「用 AI 上網查這個條碼」找候選品名（只在按下時呼叫，找品名與查熱量各算一次 AI 用量）。條碼查詢本身不呼叫 AI。見 [ADR 0013](docs/decisions/0013-barcode-lookup.md)。
- **背景分析**：送出後在背景執行，可以關掉 app；完成後**自動存成餐點**（時間為送出當下），之後可再修改。某一項查不到熱量時，其他項目照常記錄，那一項標為「待填」，總熱量顯示「至少 X」，不會當成 0；填入數字、從食物庫選或重新查詢後就算完成。額度用完、授權失效或服務中斷時整餐不存，並停止後續查詢；每一項都查不到時也不存。
- **熱量來源**：包裝營養標示 → 本機食物庫 → 網路搜尋（須有可核對的引用）→ LLM 估算，每項都標示來源。熱量＝重量 × 每100g熱量 ÷ 100，由程式計算，不由模型給。
- **營養素**：每項記錄每 100g 的蛋白質、脂肪、碳水化合物、糖（總糖）與鈉，同樣由程式依克數計算，來源順序與熱量相同：包裝標示、食物庫、網路搜尋（只採用與熱量同一個被引用的來源）、AI 補估。來源缺少的營養素，同一餐合併成一次 AI 呼叫補估，只填營養素、不改熱量；估不出來的記為「未知」，不當作 0，所以餐點與每日總計會顯示「至少 X g（N 項未知）」。AI 估算的數字旁標「估」，手動改過就移除標記。每項預設收合營養素，點開查看與修改。
- **一致性提醒**：熱量與「蛋白質×4 + 碳水×4 + 脂肪×9」差距超過 25%（每 100g 熱量至少 50 kcal 才檢查）時顯示提醒，常見原因是把每份當成每 100g；只提醒，不擋下保存，也不自動修改。
- **每日營養目標**：減重計劃會依國健署 DRIs 第八版與國民飲食指標帶出建議值並附依據：蛋白質下限（維持期每公斤體重 1.1 g，71 歲以上 1.2 g；減重進行中提高到 1.4 g/kg，以起始與目前較大的體重計算，不隨減重下降，體重超過 BMI 25 對應體重的部分只計三分之一，且不低於維持期的下限；1.4 倍是間接依據，並提醒腎功能不佳者先諮詢醫師或營養師）、脂肪（熱量 20–30%）與碳水（50–65%）參考範圍、糖上限（熱量 10%，以添加糖標準比對，記錄的是總糖，可能高估）、鈉上限 2,300 mg。每項可覆寫，也可一鍵恢復建議值；沒覆寫的項目隨體重或每日熱量目標自動重算。首頁在熱量下方顯示五項進度，糖或鈉已知總量超過上限才提示「超標」，蛋白質不足且有未知項目時只說「可能不足」。目標從上線當天起算，之前的餐點不提示；連勝仍然只看熱量。
- **結果頁**：可改名稱、重量、每100g熱量、日期時間；「以新名稱重新查詢」只在背景重查單一項目；熱量為 0 或待填的項目可用「AI 估算」；「其實是同一種」把辨識名記成本機食物的同義名。
- **首頁**：每日餐點與總熱量、每週切換；連勝 🔥＝從今天往回數「有記錄且當日總熱量不超過目標」的連續天數；當天有待填項目、已知熱量又沒超標時還不能確定，不計入也不中斷。
- **重複記錄**：首頁在今天會列出「常吃、還沒記」的候選餐點（最多 5 個），點一下就以那餐的項目與最近一次的克數、該候選的時間存成今天的餐點，不呼叫 AI，存完可在詳情頁再修改。候選是從過去 30 天的紀錄即時歸納的（項目名稱相同就算同一種，克數不同也合併），不需要另外維護清單：平日只統計過去的平日，至少吃過 2 次才算，依次數排序，時間取各次時間的中位數（常見時間）；週末（週六、日，不看國定假日）則看最近吃過的，不分平日或週末，時間用最近一次實際的時間。只顯示時間不晚於現在、且今天前後 90 分鐘內還沒記餐點的候選；過去曾分開記的同一餐例外，例如三明治與豆漿常各記一筆，記了三明治後豆漿仍會留著。所以補記時 13:00 仍會看到 10:30 的早餐，一整天都沒記的話會一次列出早餐與午餐。詳情頁的「再記一次」可把任何既有餐點複製成今天、現在時間的新餐點。兩種方式都不複製照片，也不寫入食物庫、不補估營養素；每本日誌各自計算。
- **減重計劃**：基本資料 → 活動量 → 依每日目標估算每週減重與達成日。算法：1. 每日消耗 TDEE ＝ BMR（Mifflin-St Jeor）× 活動係數；2. 每週減重 ＝ (TDEE − 每日目標) × 7 ÷ 7,700 kcal，再推算達成日（目標低於建議最低攝取會提醒）。預計達成日與計劃線以起始體重、開始日與設定計劃當下的每日目標推算，之後記體重或改每日目標都不會改動；進度百分比用體重算（體重回升會下降），並顯示實際比計劃線高或低幾公斤；TDEE 與每週減重用目前體重（最新一筆體重紀錄）重算並另外顯示。改活動量、身高、年齡或目標體重會重新估算達成日；要以目前體重與今天重新開始，按「重新開始計劃」。
- **AI 服務**：ChatGPT 登入與 Claude API key 可同時設定，依順序使用並自動備援。
- **手機使用**：透過 Tailscale serve 從自己的手機開啟，與電腦使用同一本日誌。
- 淺色／深色外觀、匯出 JSON 備份。

## 架構概覽

### 系統架構

<p align="center"><img src="docs/img/architecture.svg" alt="系統架構圖" width="100%"></p>

伺服器只監聽 127.0.0.1；手機等裝置經 Tailscale serve 連回同一台電腦，共用同一本日誌與伺服器端憑證。

### 辨識與熱量流程

<p align="center"><img src="docs/img/recognition.svg" alt="辨識與熱量流程圖" width="100%"></p>

橘色步驟會呼叫模型，其餘由程式處理；營養標示與食物庫命中的項目不再另外呼叫模型（省 token）；熱量已有出處、但營養素有空白的項目，同一餐最多再合併補估一次。保存時，未經修改的「網路資料」與「營養標示」結果自動快取進食物庫；背景自動存檔的 LLM 估算與使用者改過的項目不快取（營養素的補值例外見「資料與食物庫」）。

## 快速開始

需要 **Node.js 24 以上**（使用 `node:sqlite`）。

**Windows**：雙擊專案根目錄的 `start.bat`。第一次會 `npm ci`，接著建置畫面、設定 Tailscale serve（有安裝時）、啟動服務並開啟 **http://127.0.0.1:3000**。已在執行時只會開網頁；關閉視窗或按 `Ctrl+C` 即停止。

**macOS／Linux**：

```sh
npm ci && npm run build && npm start
```

然後開啟 http://127.0.0.1:3000。連接埠預設 3000，可用環境變數 `PORT` 覆寫。

> 憑證保護：Windows 上憑證以 AES-256-GCM 加密，主金鑰由 Windows DPAPI 保護；macOS／Linux 沒有 DPAPI，`credentials.json` 是**明文**，只靠資料夾 0700、檔案 0600 權限保護。

## AI 服務

在電腦上開「設定 → AI 服務」設定。可以只用其中一種，也可以兩種都啟用。

ChatGPT 登入憑證與 Claude API key 只保存在電腦上的 `credentials.json`（Windows 上加密，見上方「憑證保護」），不會傳到瀏覽器或其他裝置；透過 Tailscale serve，你的多部裝置（手機、平板、其他電腦）都能連回這台電腦，使用同一份伺服器端憑證。ChatGPT 登入只限你自己的帳號使用，依 OpenAI 使用條款，請勿分享帳號或額度；Claude API 的用量計入該 API key 所屬的帳戶；其他 Tailscale 身分每天的 AI 分析次數有上限（`FRIENDS_DAILY_LIMIT`，見 [`server/README.md`](server/README.md)）。

- **ChatGPT（選用）**：按 Continue with ChatGPT 登入並授權，再選辨識模型（照片需要支援影像輸入的模型）。使用你 ChatGPT 方案的額度，不需要 OpenAI API key。登入、切換、登出**只能在電腦上**的 `http://127.0.0.1:3000` 進行，因為授權回程網址固定在本機。
- **Claude API**：到 [Claude Console](https://console.anthropic.com/) **在一個 Workspace（工作區）內**建立 API key，貼到設定中。保存前會先以免費的 Token Counting API（所選模型）驗證，無效就不保存；未綁定工作區的金鑰會被拒絕並提示原因；畫面只顯示末四碼。模型清單向 Models API 取得，只列出本程式需要的能力都具備的模型，新模型推出後不必更新程式；未選時預設 Haiku（最便宜）。保存的模型被淘汰時不會自動換掉，設定頁會標示「已不在可用清單」。見 [ADR 0014](docs/decisions/0014-dynamic-model-lists.md)。
- **順序與備援**：每次呼叫使用清單中第一個啟用且可用的服務；遇到授權失效、額度或限流、伺服器錯誤、逾時（已重試 1 次）、網路錯誤，或該服務不接受的要求（HTTP 400）時，自動改用下一個。每個 AI 處理的項目都會在備註註明實際處理的服務與模型（例如「（由 Claude Haiku 5.5 處理）」）。
- **費用**：ChatGPT 消耗方案額度；Claude API 依 Anthropic 的用量計費（按 token 計算，網路搜尋另計），請在 Console 設定用量上限。每餐固定 1 次辨識呼叫，本機食物庫命中的項目不再呼叫模型；營養素有空白時，每餐最多再多 1 次補估呼叫。

## 從手機使用（Tailscale）

服務只監聽 127.0.0.1。要從自己的手機使用，由 [Tailscale](https://tailscale.com/download) serve 把 `https://<電腦名稱>.<tailnet>.ts.net:8443` 轉到本機 3000，只有你的 tailnet 內連得到。電腦需開機並執行服務。沒有 Tailscale 時也可以只在本機使用。**不要**改用其他反向代理直接公開：伺服器信任 Tailscale 附上的身分標頭，其他代理下這個標頭可能被偽造。

1. 電腦與手機安裝 Tailscale，登入同一帳號。
2. 執行 `tailscale serve --https=8443 --bg 3000`（Windows 的 `start.bat` 會自動執行）。
3. 在專案根目錄建立 `start.local.bat`（已列入 `.gitignore`；macOS／Linux 改設環境變數）：

   ```bat
   set "REMOTE_ORIGINS=https://<電腦名稱>.<tailnet>.ts.net:8443"
   set "OWNER_LOGIN=<你的 Tailscale 登入帳號>"
   rem 選填：Tailscale 不在預設位置時
   rem set "TAILSCALE=C:\Program Files\Tailscale\tailscale.exe"
   rem 選填：擁有者配對（見下方「擁有者配對」）
   rem set "OWNER_TOKEN=1"
   ```

   `REMOTE_ORIGINS` 是手機開啟的網址；`OWNER_LOGIN` 是你的 Tailscale 登入帳號，讓手機與電腦使用同一本日誌。
4. 手機開啟 ts.net 網址，瀏覽器選「加入主畫面」。

**擁有者配對（`OWNER_TOKEN=1`）**：開啟後，只有用配對碼配對過的瀏覽器才算擁有者，本機其他程式或偽造的 Tailscale 標頭都拿不到主日誌。配對碼是啟動時產生、存在資料夾 `owner.token` 的隨機值，啟動訊息會印出配對碼與配對網址（`http://127.0.0.1:3000/?pair=…` 與每個 `REMOTE_ORIGINS` 的 `https://…/?pair=…`）。每個瀏覽器第一次開啟時會出現配對畫面：直接開配對網址，或貼上配對碼即可。電腦與手機要各配對一次（cookie 依網址分開）；iOS「加入主畫面」的 App 可能不和 Safari 共用 cookie，要在 App 裡再貼一次配對碼。設定頁可取消這個裝置的配對；刪除 `owner.token` 後重啟會換新配對碼，所有裝置都要重新配對。Windows 的 `start.bat` 預設不開啟，Docker 版預設開啟。

ChatGPT 登入與 AI 服務設定只能在電腦上操作；手機可以記錄、查看與修改餐點。

## Docker／群暉 NAS 部署

想讓服務常駐、不依賴筆電開機時，可以用 Docker 跑在 NAS 或 Linux 主機上。已在 Synology DS920+（DSM 7.1、`docker-compose` 1.28）實測。

1. 取得專案並建立設定：

   ```sh
   git clone https://github.com/<你的帳號>/FoodKcalNotes.git app && cd app
   cp .env.example .env        # 填 REMOTE_ORIGINS、OWNER_LOGIN、DATA_DIR
   sudo mkdir -p /volume1/docker/foodkcal/journal
   sudo chown 1000:1000 /volume1/docker/foodkcal/journal && sudo chmod 700 /volume1/docker/foodkcal/journal
   sudo docker-compose up -d --build
   sudo docker-compose logs --tail 20      # 看到「飲食日誌 … 已啟動」即成功，下方附配對碼與配對網址
   ```

2. 在主機上安裝 Tailscale，執行 `sudo tailscale serve --https=8443 --bg 3000`，手機開 `REMOTE_ORIGINS` 的網址（同上方「從手機使用」）。
3. 配對（Docker 版預設 `OWNER_TOKEN=1`，見上方「擁有者配對」）：
   - **手機**：開 `sudo docker-compose logs foodkcal` 印出的 `https://…ts.net…/?pair=…` 網址；或開 ts.net 網址後，在配對畫面貼上配對碼。加入主畫面的 App 若又出現配對畫面，在 App 裡再貼一次。
   - **電腦**（經 SSH 隧道，見下方）：開 `http://127.0.0.1:3000/?pair=…`，或在配對畫面貼上配對碼。
   - 配對碼也可以用 `sudo cat <DATA_DIR>/owner.token` 讀取。能讀 Docker 紀錄（`docker logs`）或資料夾的 NAS 管理員都看得到配對碼。紀錄寫滿後會刪掉最舊的內容，找不到啟動訊息時用這個方法。
4. 更新：`git pull && sudo docker-compose up -d --build`。配對碼不變，已配對的裝置不用重新配對。從沒有配對功能的舊版更新後，每個裝置第一次開啟會出現配對畫面，照第 3 步配對即可。要關閉配對，在 `.env` 設 `OWNER_TOKEN=0`（留空仍是開啟）。

注意事項：

- **`network_mode: host` 是必要的**：伺服器只監聽 127.0.0.1，一般的連接埠對應連不到。
- **時區**：餐點的日期、時間與用餐時段都用伺服器本地時間，容器預設是 UTC（台北會慢 8 小時）。`docker-compose.yml` 預設 `TZ=Asia/Taipei`，可在 `.env` 加 `TZ=...` 覆寫。
- **`DATA_DIR` 要指到獨立資料夾**，不能是專案內的 `data/`（那是內附的營養資料）；資料夾需由 uid 1000 擁有，否則啟動時 `chmod` 會報 `EPERM`。
- **ChatGPT 登入要在 `127.0.0.1:3000` 完成**。主機沒有瀏覽器時，在電腦上開 SSH 隧道：`ssh -L 3000:127.0.0.1:3000 使用者@主機 -p <port>`，再開 `http://127.0.0.1:3000`。登入完成即可關閉。Claude API key 同樣只能在 `127.0.0.1:3000` 設定（遠端連線看不到 AI 服務設定），也要透過這條隧道。
  - Synology 預設 `AllowTcpForwarding no`，需在 `/etc/ssh/sshd_config` **檔尾**加 `Match User <帳號>` 與 `AllowTcpForwarding yes`，先用 `sudo sshd -t` 檢查，再 `sudo synosystemctl restart sshd`。修改前先備份；DSM 更新或在介面改 SSH 設定時可能被覆寫。
  - sshd 重啟後，**既有的 SSH 連線仍沿用舊設定**，要關掉重連；本機 3000 若還被舊的 `ssh` 佔用，新的轉發會失敗（`lsof -nP -iTCP:3000 -sTCP:LISTEN` 檢查）。
  - 若 Mac 上有 Surge 等代理工具，連 127.0.0.1 出現怪狀時，用 `curl --noproxy '*'` 對照可以分辨是否被代理攔截。
- 備份：用外部工具每天複製 `DATA_DIR`，還原時只用裡面的 `backups/`。要備份哪些檔案、還原步驟見[資料位置與備份](#資料位置與備份)。

### 查看錯誤紀錄

服務出錯時，每個錯誤在紀錄裡佔一行。Docker 版執行 `sudo docker-compose logs foodkcal 2>&1 | grep '錯誤'`；用 `npm start` 或 `start.bat` 啟動時，直接顯示在終端機。

```text
[錯誤] 2026-12-24 20:10:01 AI chatgpt gpt-5.6-terra type=Error status=429 code=usage_limit_reached at=server/app.js:261
```

- **欄位**：時間、出錯的功能（這裡是呼叫 ChatGPT），接著是 `type` 錯誤類型、`status` HTTP 狀態碼、`code` 錯誤代碼、`at` 程式位置。沒有的欄位會省略。`type=timeout` 是 AI 逾時；`code=ERR_SQLITE_ERROR:11` 是資料庫損壞，`:13` 是磁碟已滿。
- **會記的例子**：AI 呼叫失敗（換備援服務後成功也會記）、某一項食物查不到而待填、網路搜尋沒有完成而改用估算、條碼資料庫連不上、資料庫錯誤。
- **不記個人內容**：這些行不含錯誤訊息原文、食物名稱、描述、照片、帳號、金鑰與條碼號碼。輸入錯誤、自己按停止或取消登入，以及有搜尋但查不到可用的來源，也不記。啟動訊息仍會印出配對碼，把整份紀錄貼給別人前要先刪掉。
- **保留多久**：`docker-compose.yml` 限制紀錄最多約 30 MB，滿了就刪最舊的。重新建立容器（包含每次更新）後，舊紀錄會消失；只是重新啟動則會保留。這個設定要重新建立容器才會生效：`sudo docker-compose up -d`。群暉 DSM 介面的「日誌」分頁可能因此不再顯示內容（尚未驗證），請改用上面的指令。

## 讓朋友使用

朋友不需要加入你的 tailnet：用 Tailscale 的[機器分享](https://tailscale.com/kb/1084/sharing)只分享執行服務的那台電腦或 NAS。朋友經 Tailscale serve 連入時帶著自己的登入身分，伺服器會給每個身分各自一本日誌（見 [`server/README.md`](server/README.md)），不需要配對碼。不要改用 Funnel 或其他反向代理公開（見「安全前提」）。

1. 朋友安裝 Tailscale，用自己的帳號登入。
2. 在 Tailscale 管理後台的 Machines 找到執行服務的機器，選 Share，把邀請連結傳給朋友。朋友接受後只看得到這一台機器。
3. 用 ACL 限制分享進來的使用者只能連 8443。預設的全開規則（`src: "*"`）也包含分享使用者，朋友會連得到這台機器的所有埠（SSH、DSM 等）。在 Access controls 把全開規則換成：

   ```jsonc
   "grants": [
     // 自己 tailnet 的成員：全開
     { "src": ["autogroup:member"], "dst": ["*"], "ip": ["*"] },
     // 分享進來的使用者：只開 Tailscale serve 的 8443
     { "src": ["autogroup:shared"], "dst": ["*"], "ip": ["8443"] }
   ]
   ```

   權限是所有規則的聯集，原本 `grants` 或 `acls` 裡的全開規則要刪掉，限制才有效；其他段落（tag、`group:`、`tests` 等）照舊保留。朋友只看得到被分享的機器，所以 `dst: "*"` 不會擴大範圍。朋友自己 tailnet 的政策也會套用。
4. 朋友開 `REMOTE_ORIGINS` 的同一個網址，可加入主畫面。
5. 確認：朋友能正常使用 8443，連這台機器的其他埠（例如 SSH、DSM 的 5000／5001）應該失敗。

**朋友的 AI 服務**：預設朋友不能使用你的 ChatGPT 登入（`CHATGPT_SHARED` 關閉；依 OpenAI 使用條款不可分享帳號或額度），朋友的要求會略過 ChatGPT，改用清單中下一個服務。所以要讓朋友使用 AI 分析，必須另外在「設定 → AI 服務」設定 Claude API key（Claude 訂閱不含 API 額度，要在 Claude Console 另外儲值，費用計入你的帳戶），否則朋友的分析會失敗。ChatGPT 排在第一位時，你自己仍用 ChatGPT，朋友改走 Claude。Claude 模型是全域設定，所有走 Claude 的要求都用同一個模型。

**朋友的限制**：每個身分每天最多 `FRIENDS_DAILY_LIMIT` 次 AI 要求（預設 30）、同時最多 2 個；照片最多保留 100 張；預設不寫入食物庫（`FRIENDS_CACHE`）。朋友不能登入 ChatGPT、不能改 AI 服務設定。

**收回權限**：在管理後台該機器的 Share 設定移除朋友。朋友的日誌檔仍留在資料夾的 `friends/` 內，不需要時可自行刪除。

## 資料與食物庫

- **本機食物庫**：存在日誌資料庫中；app 內唯讀，沒有新增／修改／刪除介面。
- **自動快取**：保存餐點時，未經修改的「網路資料」與「營養標示」結果自動寫入食物庫，同名不覆蓋。背景自動存檔的 LLM 估算一律不寫入；但使用者在結果頁按「AI 估算」並確認保存的結果會寫入。使用者改過名稱或熱量的項目不寫入。每餐保存當時的數值快照，食物庫之後更新不會改動舊餐點。
- **營養素的補值例外**：保存餐點時，已在食物庫的食物若營養素有空白，可用本餐的值補上（含 AI 估算值，並帶「估」標記存入）；標記為估算的營養素，之後只會被有出處的網路資料或營養標示取代；有出處的營養素永不覆蓋。熱量、名稱與來源一律不動。使用者改過營養素的項目不參與，朋友日誌預設也不參與。
- **內附資料**：`data/tfda-common.json`（食藥署食品營養成分資料集，137 筆，含五項營養素，數值取自原始資料集）與 `data/hpa-2018-dishes.json`（國健署「熱量知多少」2018，22 筆）。國健署資料原本只有整數公克的蛋白質、脂肪與醣類，沒有糖與鈉，精度過粗而不採用，只留熱量，營養素由 AI 補估。來源與授權見 [`data/ATTRIBUTION.md`](data/ATTRIBUTION.md)。
- **維護者匯入**：

  ```sh
  node scripts/import-foods.mjs data/tfda-common.json data/hpa-2018-dishes.json [--dry-run]
  ```

  也可用 `npm run import-foods -- data/xxx.json [--dry-run]`。加 `--dry-run` 只回報將新增、略過、無效的筆數，不寫入；正式匯入前自動備份資料庫（同資料夾的 `meals-backup-時間.sqlite`），名稱或別名已存在的項目略過、不覆蓋。品牌資料（連鎖餐飲的營養標示等）不隨專案發佈，可自行整理成相同格式匯入，並自行確認來源的使用條款；每筆可選填五項營養素（`proteinPer100g`、`fatPer100g`、`carbsPer100g`、`sugarPer100g`、`sodiumMgPer100g`），`--dry-run` 會一併回報含營養素的筆數。不得把「每份熱量」直接當成「每100g熱量」；不同品牌、烹調方式、生熟狀態請用不同名稱。

- **補齊既有食物庫的營養素**：升級前累積的食物庫沒有營養素，除了等第一次命中時補估，也可用內附資料一次補值：

  ```sh
  npm run fill-nutrients -- data/tfda-common.json [--dry-run]
  ```

  只處理名稱或別名對得上、且每 100g 熱量相同的食物，只填空白或標為估算的營養素（照上述補值規則），熱量與其他欄位不動、也不新增食物；`--dry-run` 只回報不寫入，正式執行前自動備份資料庫。Docker 部署要在容器內執行：`sudo docker-compose exec foodkcal npm run fill-nutrients -- data/tfda-common.json --dry-run`（確認後去掉 `--dry-run`）。

### 資料位置與備份

```text
~/.my-chatgpt-local/            （Windows：%USERPROFILE%\.my-chatgpt-local；可用 MEAL_JOURNAL_DATA_DIR 改位置）
  credentials.json              ChatGPT 登入憑證、Claude API key
  master.key                    加密主金鑰（僅 Windows，DPAPI 保護）
  owner.token                   擁有者配對碼（只在 OWNER_TOKEN=1 時產生）
  meals.sqlite                  日誌：餐點、照片、設定、背景工作、本機食物庫
  friends/                      其他 Tailscale 身分的日誌
  backups/                      每日快照：meals.sqlite 與 friends/ 的可還原複本
```

- 「設定 → 匯出日誌與食物備份」下載 JSON（不含憑證）。
- 服務每天把每本日誌各拍一份快照到 `backups/`：啟動時若沒有快照或已滿 24 小時就先拍一次，之後每小時檢查。檢查通過才取代上一份；失敗時保留上一份，並在服務紀錄印出「日誌快照失敗」與原因。
- **不要拿服務執行中複製的 `meals.sqlite` 來還原**：它和 `-wal` 不是同一瞬間複製的，資料庫可能損壞而沒有任何警告。快照是單一檔案，沒有這個問題。
- 要備份的檔案：`backups/`、`credentials.json`、`owner.token`（有開啟配對時）。後兩個在 macOS／Linux 是明文，備份目的地請選你信任的地方。不備份它們也可以，還原後重新登入 AI 服務、重新配對裝置即可。備份整個資料夾也行；想省空間可排除最外層的 `meals.sqlite*` 與 `friends/`。
- Windows 的 `credentials.json` 是加密的，要和 `master.key` 一起備份，或兩個都不備份、還原後重新登入；只有 `credentials.json` 時服務無法啟動。`master.key` 受 DPAPI 保護，只有原本那台電腦上的同一個 Windows 使用者解得開。
- 快照每本只留最新一份，磁碟用量約為日誌的兩倍；較舊的版本要靠外部備份工具保留。
- Windows 換電腦、換帳號或重灌後無法解開憑證：刪除 `credentials.json` 與 `master.key`，重新登入／設定 API key 即可，日誌不受影響。

#### 從快照還原

還原會用快照取代目前的日誌，快照之後的紀錄會消失。想保留目前的檔案，停止服務後先把它（連同 `-wal`，有的話）複製到別處。

換新機器時，還原完成前不要啟動服務：服務會建立空的新日誌並拍成快照，最快在啟動當下就取代 `backups/` 的那一份。已經啟動過的話，改用外部備份裡的快照。

從外部備份取回較舊的快照時，先停止服務再放進 `backups/`：服務執行中每小時會檢查，超過 24 小時的快照會被目前的日誌取代。

`set --` 那一行列出要還原的日誌，預設只有主日誌 `meals.sqlite`。要還原其他身分的日誌，**全部列在同一行、用空格隔開，一次還原**，例如 `set -- meals.sqlite friends/meals-0123456789abcdef.sqlite`（檔名見 `backups/friends/`）。不要一本一本分開執行：指令最後會啟動服務，服務會重拍超過 24 小時的快照，還沒還原的那幾份就被蓋掉了。

在專案資料夾貼上整段執行，每一步成功才會做下一步：先確認每一份快照都存在，全部複製好才開始換檔，全部換好才啟動服務。中途出現錯誤或中斷時**不要啟動服務**，排除原因後重新貼上整段即可。`mv` 或 `rm` 出錯時可能已經換了一部分，一定要重跑到完成；更早的步驟出錯時，目前的日誌都沒有改變，也可以放棄還原：刪除留下的 `.sqlite.tmp`（有的話），再啟動服務。`rm` 刪除的是舊日誌的 `-wal`，留著會破壞還原的檔案。

**Docker**（`D` 改成 `.env` 的 `DATA_DIR`）：

```sh
D=/volume1/docker/foodkcal/journal
set -- meals.sqlite
(for F in "$@"; do sudo ls -l "$D/backups/$F" || exit 1; done) &&
sudo docker-compose stop &&
sudo mkdir -p -m 700 "$D/friends" &&
(for F in "$@"; do sudo cp "$D/backups/$F" "$D/$F.tmp" || exit 1; done) &&
sudo chown -R 1000:1000 "$D" &&
(for F in "$@"; do sudo mv -f "$D/$F.tmp" "$D/$F" && sudo rm -f "$D/$F-wal" "$D/$F-shm" || exit 1; done) &&
sudo docker-compose up -d
```

**本機**（macOS／Linux；先在執行服務的視窗按 `Ctrl+C`）：

```sh
D=~/.my-chatgpt-local
set -- meals.sqlite
(for F in "$@"; do ls -l "$D/backups/$F" || exit 1; done) &&
mkdir -p -m 700 "$D/friends" &&
(for F in "$@"; do cp "$D/backups/$F" "$D/$F.tmp" || exit 1; done) &&
(for F in "$@"; do mv -f "$D/$F.tmp" "$D/$F" && rm -f "$D/$F-wal" "$D/$F-shm" || exit 1; done) &&
npm start
```

Windows 做同樣的事：關閉服務，把 `backups\meals.sqlite` 複製到上一層並命名為 `meals.sqlite.tmp`；要還原其他身分的日誌，同樣把 `backups\friends\` 裡的檔案複製到 `friends\` 並加上 `.tmp`。全部複製成功後，逐本刪除 `meals.sqlite`、`meals.sqlite-wal`、`meals.sqlite-shm`（沒有就略過），再把 `meals.sqlite.tmp` 改名為 `meals.sqlite`，其他身分的日誌也一樣。**要還原的日誌全部換好後才執行 `start.bat`**，原因同上。

新機器沒有 `friends/` 資料夾，指令會建立（權限 700，Docker 版由 uid 1000 擁有），Windows 請自行建立。

## 隱私

- 照片與描述會依你設定的服務送到 **OpenAI 或 Anthropic** 做辨識；網路搜尋只使用食物名稱與描述。條碼查詢由伺服器把條碼數字送到 Open Food Facts（User-Agent 預設只有專案名稱，不含個人資訊；可用 `BARCODE_CONTACT` 自行加上聯絡信箱）。其餘資料都留在你的電腦上。
- 憑證只存在後端，不放在瀏覽器；Windows 上加密保存，macOS／Linux 為 0600 明文。所有寫入都需要 HttpOnly session 與 CSRF token。
- 經 Tailscale 轉送的要求（帶 `Tailscale-User-Login` 或 `X-Forwarded-*` 標頭）一律視為遠端，偽造 `Host: 127.0.0.1` 也不會被當成本機。
- 預設本機連線不需登入：同一台電腦上的其他程式或其他作業系統使用者，也能以你的完整權限連到 `127.0.0.1:3000`。設 `OWNER_TOKEN=1` 後，要有配對過的 HttpOnly cookie 才是擁有者（Docker 版預設開啟）。
- `start.local.bat`、資料庫與憑證都不進 git。

## 安全前提

- 服務只綁 `127.0.0.1`。**`OWNER_TOKEN` 關閉時**（Windows `start.bat` 的預設），任何不帶代理標頭、連到 `127.0.0.1` 的要求都視為擁有者，擁有完整權限（檢視所有日誌、AI 服務設定、ChatGPT 登入）；同一台主機上的任何程式都被信任為擁有者，在群暉 NAS 使用 `network_mode: host` 時，包含其他 host 網路的容器／套件與其他系統帳號。這種環境請開啟 `OWNER_TOKEN=1`（Docker 版預設開啟）。
- **`OWNER_TOKEN=1` 時**，有效的配對 cookie（`owner_token`）是證明擁有者的唯一方式：本機要求與 `Tailscale-User-Login` 等於 `OWNER_LOGIN` 的要求都要帶它，每次要求都重新比對。本機程式或偽造的 `Host`／`Tailscale-User-Login` 拿不到主日誌、匯出、管理員檢視、AI 服務設定與 ChatGPT 登入。配對失敗每分鐘最多 5 次（全程序共用，超過時連正確的配對碼也暫時拒絕）。
- 即使開啟 `OWNER_TOKEN`，本機程式仍能偽造 `Host` 與 `Tailscale-User-Login` **冒充任何朋友**（讀寫朋友日誌、用朋友的額度呼叫 AI）；朋友的用量、session 與照片上限只擋得住經 Tailscale 連入的人。能讀資料資料夾（`owner.token`）或 Docker 紀錄的人也能取得配對碼，等同擁有者，請保護資料資料夾、備份、NAS 快照與 Docker 紀錄的存取權。
- Cookie 只依主機名稱區分、不分連接埠：同一個 ts.net 主機名稱上的其他網頁服務，或擁有者瀏覽器裡 `127.0.0.1` 其他連接埠的服務，在擁有者造訪時都會收到 `owner_token`。不要在同一個主機名稱上開其他不信任的網頁服務。
- 遠端身分完全依賴 Tailscale serve 加上 `Tailscale-User-Login`，並移除用戶端自行送來的同名標頭。不要對這個埠啟用 Tailscale Funnel、不要在前面再放其他反向代理、不要綁定 0.0.0.0。
- macOS／Linux 上 `credentials.json` 與 `owner.token` 是 0600 明文；請保護資料資料夾的備份與 NAS 快照。

## 開發

```sh
npm test          # 模擬 OAuth 與模型，不耗額度
npm run build
npm run dev
```

開發模式（`npm run dev`）會拒絕所有遠端（Tailscale）要求，只限本機使用。

測試其他 Tailscale 身分用的伺服器旗標（`CHATGPT_SHARED`、`FRIENDS_CACHE`、`FRIENDS_DAILY_LIMIT`）說明見 [`server/README.md`](server/README.md)。

## 免責聲明

ChatGPT 登入是選用功能，依 OpenAI「Sign in with ChatGPT」開源 app 文件（https://developers.openai.com/siwc/token-sharing-open-source）實作，只供使用者在自己的電腦用自己的帳號；須遵守 OpenAI 使用條款，不得分享帳號。本專案與 OpenAI、Anthropic 無關聯，亦未獲背書。本工具不提供醫療或營養建議，熱量為估計值，照片無法準確判斷份量、隱藏油量或完整配方，請在結果頁核對。

## 維護狀態

這是個人專案，不保證後續會持續維護，也不一定會回覆 issue 或合併 PR。歡迎自由 fork，依自己的需求修改。

## 授權

程式碼採 [MIT License](LICENSE)。`data/` 內的資料依各自來源授權，見 [`data/ATTRIBUTION.md`](data/ATTRIBUTION.md)。
