// 專案層級的規則檢查：原本寫在 CLAUDE.md 的文字規則，改由測試把關。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import * as analysis from '../server/food-analysis.js';

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const serverFiles = readdirSync(new URL('../server/', import.meta.url)).filter(f => f.endsWith('.js')).map(f => 'server/' + f);

test('伺服器只綁 127.0.0.1：安全模型依賴「經 Tailscale serve 才算遠端」，不可改綁 0.0.0.0', () => {
  const src = read('server/server.js');
  assert.match(src, /\.listen\(port, '127\.0\.0\.1'/);
  for (const file of serverFiles) assert.doesNotMatch(read(file), /0\.0\.0\.0|'::'|"::"/, file);
});

test('容器設定 TZ：日期、用餐時段與連勝的「今天」都用伺服器本地時間', () => {
  assert.match(read('docker-compose.yml'), /^\s+TZ:\s*\S+/m);
});

test('模型的結構化輸出不含總熱量：熱量 = 克數 × 每100g熱量 ÷ 100，由程式計算', () => {
  const schemas = Object.entries(analysis).filter(([name]) => name.endsWith('_SCHEMA'));
  assert.ok(schemas.length >= 3);
  const keys = node => !node || typeof node !== 'object' ? [] : [...Object.keys(node.properties || {}), ...Object.values(node).flatMap(keys)];
  for (const [name, { schema }] of schemas) for (const key of keys(schema))
    assert.ok(!/kcal|calorie|energy/i.test(key) || /Per100g$/.test(key), `${name} 的 ${key} 不是每100g的值`);
});

test('伺服器錯誤訊息一律繁體中文', () => {
  for (const file of serverFiles) for (const [, message] of read(file).matchAll(/error: '([^']*)'/g))
    assert.match(message, /\p{Script=Han}/u, `${file}：${message}`);
});

test('README 中英兩份同步：標題層級與程式碼區塊數量相同', () => {
  const shape = text => ({ headings: text.match(/^#{1,6} /gm).map(h => h.trim()), fences: text.match(/^```/gm).length });
  assert.deepEqual(shape(read('README.en.md')), shape(read('README.md')));
});

test('ADR 索引列出每一份 ADR，沒有多也沒有少', () => {
  const files = readdirSync(new URL('../docs/decisions/', import.meta.url)).filter(f => /^\d{4}-.*\.md$/.test(f)).sort();
  const listed = [...new Set(read('docs/decisions/README.md').match(/\d{4}-[\w-]+\.md/g))].sort();
  assert.deepEqual(listed, files);
});

test('文件提到的 npm 指令都存在；CLAUDE.md 提到的檔案路徑都存在', () => {
  const { scripts } = JSON.parse(read('package.json'));
  for (const file of ['CLAUDE.md', 'README.md', 'README.en.md', 'server/README.md'])
    for (const [, name] of read(file).matchAll(/npm run ([\w-]+)/g)) assert.ok(name in scripts, `${file}：npm run ${name}`);
  for (const [, file] of read('CLAUDE.md').matchAll(/`((?:server|client|docs|scripts|tests|data)\/[\w./-]+\.\w+)`/g))
    assert.ok(existsSync(new URL('../' + file, import.meta.url)), file);
});

test('「今天」用伺服器本地日期，不是 UTC：在 UTC+14 的時區，UTC 中午已是隔天', async () => {
  const { localDay } = await import('../server/repeat-candidates.js');
  const tz = process.env.TZ; process.env.TZ = 'Pacific/Kiritimati';
  try { assert.equal(localDay(new Date('2026-01-01T12:00:00Z')), '2026-01-02'); } finally { if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz; }
});
