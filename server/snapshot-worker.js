// 由 snapshot.js 以子程序執行：把一本日誌複製成單一檔案並檢查。node:sqlite 是同步的，在主程序做會讓服務停頓。
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const [, , source, target] = process.argv;
try {
  // VACUUM INTO 整份複製在同一個讀取交易內，服務同時寫入也不受影響；輸出不是 WAL 模式，單一檔案即可使用。
  const db = new DatabaseSync(source, { readOnly: true, timeout: 5000 });
  db.prepare('VACUUM INTO ?').run(target); db.close();
  const copy = new DatabaseSync(target); // 不可用 readOnly：唯讀連線的 integrity_check 查得較少（例如漏掉 CHECK 違規仍回報 ok）
  const { integrity_check: result } = copy.prepare('PRAGMA integrity_check').get(); copy.close();
  if (result !== 'ok') throw new Error(`完整性檢查不通過：${result}`);
  const fd = fs.openSync(target, 'r+'); fs.fsyncSync(fd); fs.closeSync(fd);
} catch (error) { process.stdout.write(error.message); process.exitCode = 1; }
