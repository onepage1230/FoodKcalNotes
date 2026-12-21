# 執行 Claude 模型探測腳本

**目的**：確認 Claude 模型的能力旗標與種子清單一致（[ADR 0014](decisions/0014-dynamic-model-lists.md)）。

**何時執行**：

- 第一次設定 Claude API key 之後。
- Anthropic 推出新模型之後。
- Claude 分析回傳 HTTP 400 之後。

沒有設定 Claude API key 時，不需要執行。

## 前提

- 已設定 Claude API key。
- 部署的版本包含 `scripts/probe-claude-models.mjs`。

## 在 Docker 容器內執行（NAS）

### 步驟一：登入 NAS

1. 在 Mac 開啟終端機。
2. 執行下列指令：

   ```sh
   ssh -p 1230 <帳號>@<NAS 的 Tailscale IP>
   ```

### 步驟二：在容器內執行探測腳本

3. 進入 `docker-compose.yml` 所在的資料夾：

   ```sh
   cd <docker-compose.yml 所在的資料夾>
   ```

4. 執行下列指令：

   ```sh
   sudo docker-compose exec foodkcal node scripts/probe-claude-models.mjs
   ```

5. 若系統要求密碼，輸入 NAS 帳號的密碼。

### 步驟三：登出 NAS

6. 檢查輸出（見「檢查輸出」）。
7. 執行 `exit`，登出 NAS。

## 在本機執行（Mac）

1. 進入專案資料夾。
2. 執行下列指令：

   ```sh
   npm run probe-claude-models
   ```

## 檢查輸出

1. 找到「與種子清單比對」之後的三行。
2. 檢查每一行的結果：
   - 三行都顯示「一致」：驗證完成。
   - 任一行顯示「不一致」：記錄輸出，修正 `server/claude.js` 的能力判斷。
   - 任一行顯示「不在清單」：確認該模型是否已淘汰。
   - 輸出顯示「設定中沒有 Claude API key」：先設定 Claude API key，再執行一次。

輸出不包含 Claude API key。
