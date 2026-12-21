// 維護者用：用已保存的 Claude API key 查 Models API，比對能力旗標與種子清單（ADR 0014）。只印模型 id 與旗標，不印金鑰。
// 用法：node scripts/probe-claude-models.mjs（MEAL_JOURNAL_DATA_DIR 可覆寫資料夾）；步驟見 docs/probe-claude-models.md。
import os from 'node:os';
import path from 'node:path';
import { createStore } from '../server/storage.js';
import { createClaudeClient, listClaudeModels, SEED_CLAUDE_MODELS } from '../server/claude.js';

const store = createStore(process.env.MEAL_JOURNAL_DATA_DIR || path.join(os.homedir(), '.my-chatgpt-local'));
const key = store.data.providers?.find(p => p.id === 'claude')?.apiKey;
if (!key) { console.log('設定中沒有 Claude API key。'); process.exit(1); }
const client = createClaudeClient(key);
console.log('Models API 回傳：');
for await (const m of client.beta.models.list({ limit: 1000, betas: ['server-side-fallback-2026-07-01'] }))
  console.log(' ', m.id, m.lifecycle, 'code_execution=' + m.capabilities?.code_execution?.supported, 'fallbacks=' + JSON.stringify(m.allowed_fallback_models));
const list = await listClaudeModels(client);
console.log('\n本程式會列出：'); for (const m of list) console.log(' ', m.slug, 'dynamicSearch=' + m.dynamicSearch, 'fallback=' + m.fallback);
console.log('\n與種子清單比對：');
for (const seed of SEED_CLAUDE_MODELS) {
  const m = list.find(x => x.slug === seed.slug);
  console.log(' ', seed.slug, !m ? '不在清單' : m.dynamicSearch === seed.dynamicSearch && m.fallback === seed.fallback ? '一致' : `不一致（API：dynamicSearch=${m.dynamicSearch} fallback=${m.fallback}）`);
}
