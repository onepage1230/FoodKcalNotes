import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { friendIds } from './storage.js';

const WORKER = fileURLToPath(new URL('./snapshot-worker.js', import.meta.url));
const MAX_AGE = 24 * 60 * 60 * 1000;
const STALE = /^meals.*\.sqlite\.[\w-]+\.tmp(-journal|-wal|-shm)?$/;

// 每日快照：外部備份工具在服務執行中複製 meals.sqlite 與 -wal，可能得到損壞的資料庫；backups/ 內的檔案才保證可還原。
// 每本日誌只留最新一份（沿用原本的檔案位置），歷史版本由外部備份保留。原因與量測見 docs/decisions/0015-daily-snapshots.md。
export function createSnapshots({ dataDirectory, now = Date.now, interval = 60 * 60 * 1000, log = console.log, error = console.error }) {
  const directory = path.join(dataDirectory, 'backups');
  let running = null, child = null, timer = null, stopped = false;
  const fail = (what, reason) => error(`日誌快照失敗：${what}（${reason.message.replace(/\s+/g, ' ')}）。服務不受影響，稍後會重試。`);
  const cleanup = () => { for (const folder of [directory, path.join(directory, 'friends')])
    if (fs.existsSync(folder)) for (const name of fs.readdirSync(folder)) if (STALE.test(name)) fs.rmSync(path.join(folder, name), { force: true }); };
  const copy = (source, target) => new Promise((resolve, reject) => {
    child = execFile(process.execPath, ['--disable-warning=ExperimentalWarning', WORKER, source, target], { windowsHide: true },
      (failure, stdout) => { child = null; if (failure) reject(new Error(stdout || failure.signal || failure.message)); else resolve(); });
  });
  // 先寫暫存檔、檢查通過才改名，所以正式檔名永遠是完整的快照；失敗時上一份不動。
  async function snapshot(name) {
    const target = path.join(directory, name); const temp = `${target}.${randomUUID()}.tmp`; const time = now();
    const age = time - fs.statSync(target, { throwIfNoEntry: false })?.mtimeMs;
    if (age >= 0 && age < MAX_AGE) return false;
    for (const folder of new Set([directory, path.dirname(target)])) { fs.mkdirSync(folder, { recursive: true, mode: 0o700 }); fs.chmodSync(folder, 0o700); }
    fs.writeFileSync(temp, '', { mode: 0o600 });
    await copy(path.join(dataDirectory, name), temp);
    if (stopped) return false;
    fs.utimesSync(temp, time / 1000, time / 1000); // 快照時間以開始複製的時間為準
    fs.renameSync(temp, target);
    return true;
  }
  async function runOnce() {
    try {
      cleanup(); const done = [];
      for (const name of ['meals.sqlite', ...friendIds(dataDirectory).map(id => `friends/meals-${id}.sqlite`)]) {
        if (stopped) break;
        try { if (await snapshot(name)) done.push(name); } catch (reason) { if (!stopped) fail(name, reason); }
      }
      if (done.length) log(`日誌快照完成：${done.length} 本，存於 ${directory}`);
      cleanup();
    } catch (reason) { if (!stopped) fail(directory, reason); }
  }
  const run = () => running ??= runOnce().finally(() => { running = null; });
  return { run,
    // 啟動時先檢查一次，之後每小時檢查，滿 24 小時的才重拍；失敗的下一小時重試。
    start() { run(); timer = setInterval(run, interval).unref(); },
    // 結束服務時直接終止子程序；它只寫暫存檔，不會留下不完整的快照。
    stop() { stopped = true; clearInterval(timer); child?.kill('SIGKILL'); try { cleanup(); } catch { /* 下次啟動再清 */ } } };
}
