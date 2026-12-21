# CLAUDE.md

需要 Node.js 24 以上。`npm test` 跑全部測試，`npm run build` 建置前端。

程式註解、錯誤訊息、UI 文字一律繁體中文；`README.md` 與 `README.en.md` 修改時兩份同步。ES modules，程式碼風格偏緊湊，沿用既有風格。

判斷原則：準確優先，其次省 token。設計決定記在 `docs/decisions/`（ADR）與 `docs/specs/`，改到相關行為時一併更新。

安全模型依賴「經 Tailscale serve 的請求才是遠端」：不要加入其他反向代理或 Funnel（前提見 README「安全前提」）。在 `index.html` 加 inline 腳本或樣式前，先確認 `app.js` 的 `contentSecurityPolicy`。
