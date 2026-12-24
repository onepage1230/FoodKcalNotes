// 每本日誌的識別值（/api/status 的 journal）：分頁換 session 時用它確認寫入的還是原本那本日誌。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { createApi } from '../client/api.js';

const day = '2026-01-01', meal = name => ({ day, time: '12:00', name, photo: '', items: [{ name: '白飯', grams: 100, kcalPer100g: 183 }] });

// 真的啟動 server.js（只連 127.0.0.1 與暫存資料夾）；start 換資料夾重啟，open 模擬一個記住 cookie 的分頁。
async function setup(t) {
  const root = fs.mkdtempSync(path.join(tmpdir(), 'journal-identity-')); let server;
  const stop = async () => { if (server?.exitCode !== null || server.signalCode) return; const exited = once(server, 'exit'); server.kill('SIGTERM'); await exited; };
  t.after(async () => { if (server) await stop(); fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });
  const probe = net.createServer().listen(0, '127.0.0.1'); await once(probe, 'listening'); const { port } = probe.address(); probe.close(); await once(probe, 'close');
  const folder = name => path.join(root, name), origin = `http://127.0.0.1:${port}`;
  async function start(name) {
    if (server) await stop();
    server = spawn(process.execPath, [fileURLToPath(new URL('../server/server.js', import.meta.url)), '--dev'], { stdio: 'pipe',
      env: { ...process.env, PORT: String(port), MEAL_JOURNAL_DATA_DIR: folder(name), REMOTE_ORIGINS: '', OWNER_LOGIN: '', OWNER_TOKEN: '0' } });
    let output = ''; const started = Promise.withResolvers(); server.on('exit', () => started.reject(new Error(output)));
    for (const s of [server.stdout, server.stderr]) s.on('data', d => { output += d; if (output.includes('已啟動')) started.resolve(); });
    await started.promise;
  }
  async function open() {
    let cookie = ''; const csrf = { current: '' };
    const fetcher = async (url, options = {}) => { const res = await fetch(origin + url, { ...options, headers: { ...options.headers, cookie } });
      for (const c of res.headers.getSetCookie()) if (c.startsWith('local_session=')) cookie = c.split(';')[0]; return res; };
    const api = createApi({ csrf, onPairing() {}, fetcher, locks: null });
    await fetcher('/'); csrf.current = (await api('/api/status')).csrf; return api;
  }
  const names = async () => (await (await open())(`/api/journal?day=${day}`)).meals.map(m => m.name).sort();
  return { folder, start, open, names };
}

test('開著的分頁：同一本日誌重啟後照常送出；同網址換成另一個資料夾、或資料夾變成空的新日誌，都不寫入', async t => {
  const { folder, start, open, names } = await setup(t);
  await start('A'); const tab = await open(); await tab('/api/meals', meal('第一餐'));
  await start('A'); await tab('/api/meals', meal('重啟後')); assert.deepEqual(await names(), ['第一餐', '重啟後'].sort());
  await start('B'); await assert.rejects(tab('/api/meals', meal('未送出')), /已變更/); assert.deepEqual(await names(), []);
  await start('A'); const again = await open(); await start('B');
  for (const name of fs.readdirSync(folder('A'))) fs.rmSync(path.join(folder('A'), name), { recursive: true });
  await start('A'); await assert.rejects(again('/api/meals', meal('未送出')), /已變更/); assert.deepEqual(await names(), []);
});
test('沒有識別值的舊日誌：升級後開啟的分頁，再次重啟仍認得同一本', async t => {
  const { folder, start, open, names } = await setup(t); await start('A'); await start('B');
  const old = new DatabaseSync(path.join(folder('A'), 'meals.sqlite')); old.exec('DELETE FROM meta'); old.close();
  await start('A'); const tab = await open(); await start('A'); await tab('/api/meals', meal('升級後')); assert.deepEqual(await names(), ['升級後']);
});
