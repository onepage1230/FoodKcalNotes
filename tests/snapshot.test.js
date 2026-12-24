import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { DatabaseSync } from 'node:sqlite';
import { createJournal } from '../server/journal.js';
import { createSnapshots } from '../server/snapshot.js';

const DAY = 864e5, DATE = '2026-01-01', FRIEND = 'friends/meals-0123456789abcdef.sqlite';
const PHOTO = 'data:image/jpeg;base64,' + 'A'.repeat(300_000);
const save = (journal, name, photo = '') => journal.saveMeal({ day: DATE, time: '12:00', name, photo, items: [{ name: '白飯', grams: 100, kcalPer100g: 183 }] });
// t.after 依註冊順序執行，所以用同一個 hook 先關閉再刪除：Windows 不能刪除仍開著的檔案。
const temp = (t, close = () => {}) => { const dir = fs.mkdtempSync(path.join(tmpdir(), 'snapshot-test-')); t.after(() => { close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); }); return dir; };
function setup(t, { friend = false } = {}) {
  const open = []; const dir = temp(t, () => open.forEach(j => j.close()));
  const journal = createJournal(path.join(dir, 'meals.sqlite')); open.push(journal);
  if (friend) { fs.mkdirSync(path.join(dir, 'friends')); open.push(createJournal(path.join(dir, FRIEND), { foods: journal, photoLimit: 100 })); }
  const clock = { time: Date.parse('2026-01-01T03:00:00Z') }; const logs = [], errors = [];
  const make = options => { const s = createSnapshots({ dataDirectory: dir, now: () => clock.time, log: line => logs.push(line), error: line => errors.push(line), ...options }); open.push({ close: s.stop }); return s; };
  return { dir, journal, friend: open[1], clock, logs, errors, make, backup: name => path.join(dir, 'backups', name) };
}
const files = dir => fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter(e => e.isFile()).map(e => path.relative(dir, path.join(e.parentPath, e.name)).replaceAll('\\', '/')).sort() : [];
// 只複製快照這一個檔案到空資料夾再打開，證明不需要 -wal。
function openAlone(t, file) {
  const copy = path.join(temp(t), 'meals.sqlite'); fs.copyFileSync(file, copy);
  const db = new DatabaseSync(copy);
  try { return { check: db.prepare('PRAGMA integrity_check').get().integrity_check, names: db.prepare('SELECT name FROM meals ORDER BY rowid').all().map(r => r.name) }; } finally { db.close(); }
}

test('快照：寫入進行中拍的快照可單獨打開、通過完整性檢查，且包含開始前的所有餐點', async t => {
  const { dir, journal, make, backup, logs, errors } = setup(t);
  const before = Array.from({ length: 40 }, (_, i) => `之前${i}`); before.forEach(name => save(journal, name, PHOTO));
  let during = 0; const writer = setInterval(() => save(journal, `期間${during++}`, PHOTO), 1);
  try { await make().run(); } finally { clearInterval(writer); }
  assert.ok(during >= 5, `快照期間只寫入 ${during} 餐，測不到並行寫入`);
  const { check, names } = openAlone(t, backup('meals.sqlite'));
  assert.equal(check, 'ok'); assert.deepEqual(names.slice(0, 40), before);
  assert.deepEqual(files(path.join(dir, 'backups')), ['meals.sqlite']);
  assert.equal(logs.length, 1); assert.deepEqual(errors, []);
});

test('快照：包含每位朋友的日誌並沿用原本的檔案位置，不複製憑證與其他檔案', async t => {
  const { dir, journal, friend, make, backup } = setup(t, { friend: true });
  save(journal, '主日誌'); save(friend, '朋友');
  for (const name of ['credentials.json', 'owner.token', 'master.key', 'meals-backup-1.sqlite', 'friends/notes.sqlite']) fs.writeFileSync(path.join(dir, name), 'x');
  await make().run();
  assert.deepEqual(files(path.join(dir, 'backups')), [FRIEND, 'meals.sqlite']);
  assert.deepEqual(openAlone(t, backup('meals.sqlite')).names, ['主日誌']);
  assert.deepEqual(openAlone(t, backup(FRIEND)).names, ['朋友']);
});

test('快照：未滿 24 小時略過，滿 24 小時更新', async t => {
  const { journal, clock, make, backup, logs } = setup(t);
  save(journal, '第一餐'); await make().run();
  save(journal, '第二餐'); clock.time += DAY - 1; await make().run();
  assert.deepEqual(openAlone(t, backup('meals.sqlite')).names, ['第一餐']); assert.equal(logs.length, 1);
  clock.time += 1; await make().run();
  assert.deepEqual(openAlone(t, backup('meals.sqlite')).names, ['第一餐', '第二餐']); assert.equal(logs.length, 2);
});

test('快照：某本日誌失敗時保留它上一份好的快照、記下檔名與原因，其他日誌照常更新', async t => {
  const { dir, journal, friend, clock, make, backup, errors } = setup(t, { friend: true });
  save(journal, '主1'); save(friend, '友1'); await make().run();
  save(journal, '主2'); clock.time += DAY;
  friend.close(); friend.close = () => {}; fs.writeFileSync(path.join(dir, FRIEND), 'x'.repeat(8192));
  await make().run();
  assert.deepEqual(openAlone(t, backup(FRIEND)), { check: 'ok', names: ['友1'] });
  assert.deepEqual(openAlone(t, backup('meals.sqlite')).names, ['主1', '主2']);
  assert.equal(errors.length, 1); assert.match(errors[0], /快照失敗.*friends\/meals-0123456789abcdef\.sqlite.*not a database/);
  assert.deepEqual(files(path.join(dir, 'backups')), [FRIEND, 'meals.sqlite']);
});

test('快照：複製成功但完整性檢查不通過時，不取代上一份', async t => {
  const { dir, journal, clock, make, backup, errors } = setup(t);
  save(journal, '好的'); await make().run();
  const db = new DatabaseSync(path.join(dir, 'meals.sqlite'));
  db.exec('CREATE TABLE broken (n INTEGER CHECK (n > 0)); PRAGMA ignore_check_constraints=ON; INSERT INTO broken VALUES (-1);'); db.close();
  clock.time += DAY; save(journal, '壞掉之後'); await make().run();
  assert.deepEqual(openAlone(t, backup('meals.sqlite')), { check: 'ok', names: ['好的'] });
  assert.equal(errors.length, 1); assert.match(errors[0], /meals\.sqlite.*完整性/);
});

test('快照：備份資料夾無法建立時只記錄錯誤，不丟例外', async t => {
  const { dir, make, errors } = setup(t);
  fs.writeFileSync(path.join(dir, 'backups'), '');
  await make().run();
  assert.equal(errors.length, 1); assert.match(errors[0], /快照失敗/);
});

test('快照：清掉上次當機留下的暫存檔，即使快照仍在 24 小時內', async t => {
  const { dir, journal, make } = setup(t, { friend: true });
  save(journal, '一'); await make().run();
  for (const name of ['meals.sqlite.old.tmp', 'meals.sqlite.old.tmp-journal', FRIEND + '.old.tmp']) fs.writeFileSync(path.join(dir, 'backups', name), 'x');
  await make().run();
  assert.deepEqual(files(path.join(dir, 'backups')), [FRIEND, 'meals.sqlite']);
});

test('快照：清不掉的暫存檔每次只各記一行錯誤，所有日誌照常更新', async t => {
  const { dir, make, logs, errors } = setup(t, { friend: true });
  const stuck = ['backups/meals.sqlite.old.tmp', `backups/${FRIEND}.old.tmp`]; // 同名資料夾：rmSync 不加 recursive 一定失敗
  for (const name of stuck) fs.mkdirSync(path.join(dir, name), { recursive: true });
  await make().run();
  assert.deepEqual(files(path.join(dir, 'backups')), [FRIEND, 'meals.sqlite']); assert.equal(logs.length, 1);
  assert.equal(errors.length, 2); stuck.forEach((name, i) => assert.ok(errors[i].includes(path.join(dir, name)), errors[i]));
});

test('快照：backups/friends 是一般檔案時，只有朋友的日誌失敗', async t => {
  const { dir, make, backup, errors } = setup(t, { friend: true });
  fs.mkdirSync(backup('')); fs.writeFileSync(backup('friends'), '');
  await make().run();
  assert.deepEqual(files(path.join(dir, 'backups')), ['friends', 'meals.sqlite']);
  assert.equal(errors.length, 1); assert.match(errors[0], /快照失敗.*friends\/meals-0123456789abcdef\.sqlite/);
});

test('快照：來源的 friends 無法讀取時，主日誌照常更新', async t => {
  const { dir, make, errors } = setup(t);
  fs.writeFileSync(path.join(dir, 'friends'), '');
  await make().run();
  assert.deepEqual(files(path.join(dir, 'backups')), ['meals.sqlite']); assert.equal(errors.length, 1);
});

test('快照：備份資料夾無法讀取時，修得好就修復權限並照常更新，與它無關的日誌不受影響', { skip: process.platform === 'win32' || process.getuid() === 0 }, async t => {
  const { dir, make, backup, logs, errors } = setup(t);
  fs.mkdirSync(backup('friends'), { recursive: true });
  fs.chmodSync(backup('friends'), 0); fs.chmodSync(backup(''), 0);
  try { await make().run(); } finally { for (const name of ['', 'friends']) fs.chmodSync(backup(name), 0o700); }
  assert.ok(fs.existsSync(backup('meals.sqlite'))); assert.equal(logs.length, 1);
  assert.equal(errors.length, 1); assert.ok(errors[0].includes(path.join(dir, 'backups', 'friends')), errors[0]);
});

test('快照：檔案 0600、資料夾 0700', { skip: process.platform === 'win32' }, async t => {
  const { dir, make } = setup(t, { friend: true });
  const umask = process.umask(0); try { await make().run(); } finally { process.umask(umask); }
  const mode = name => (fs.statSync(path.join(dir, name)).mode & 0o777).toString(8);
  assert.deepEqual(['backups', 'backups/friends', 'backups/meals.sqlite', 'backups/' + FRIEND].map(mode), ['700', '700', '600', '600']);
});

test('快照：同時要求多次只會拍一份', async t => {
  const { make, logs, errors } = setup(t);
  const snapshots = make(); await Promise.all([snapshots.run(), snapshots.run()]);
  assert.equal(logs.length, 1); assert.deepEqual(errors, []);
});

test('快照：拍到一半停止，保留上一份、不留暫存檔、不記錯誤', async t => {
  const { dir, journal, clock, make, backup, logs, errors } = setup(t);
  save(journal, '上一份'); await make().run();
  save(journal, '新的', PHOTO); clock.time += DAY;
  const snapshots = make(); const running = snapshots.run(); snapshots.stop(); await running;
  assert.deepEqual(openAlone(t, backup('meals.sqlite')).names, ['上一份']);
  assert.deepEqual(files(path.join(dir, 'backups')), ['meals.sqlite']);
  assert.equal(logs.length, 1); assert.deepEqual(errors, []);
});

test('快照：start 後不必重啟，過了一天會再拍', async t => {
  const { journal, clock, make, backup, logs } = setup(t);
  const until = async n => { for (let i = 0; i < 500 && logs.length < n; i++) await sleep(10); assert.equal(logs.length, n); };
  const snapshots = make({ interval: 10 });
  save(journal, '第一天'); snapshots.start(); await until(1);
  save(journal, '第二天'); clock.time += DAY; await until(2);
  assert.deepEqual(openAlone(t, backup('meals.sqlite')).names, ['第一天', '第二天']);
});

test('快照：定時器不會讓程序無法結束', t => {
  const { dir } = setup(t);
  const script = `import { createSnapshots } from ${JSON.stringify(new URL('../server/snapshot.js', import.meta.url).href)}; createSnapshots({ dataDirectory: ${JSON.stringify(dir)} }).start();`;
  execFileSync(process.execPath, ['--input-type=module', '-e', script], { timeout: 20_000, stdio: 'pipe' });
  assert.deepEqual(files(path.join(dir, 'backups')), ['meals.sqlite']);
});

test('伺服器啟動後自動產生快照，收到 SIGTERM 正常結束', async t => {
  let server; const dir = temp(t, () => server?.kill('SIGKILL'));
  const probe = net.createServer().listen(0, '127.0.0.1'); await once(probe, 'listening'); const { port } = probe.address(); probe.close(); await once(probe, 'close');
  const env = { ...process.env, PORT: String(port), MEAL_JOURNAL_DATA_DIR: dir, REMOTE_ORIGINS: '', OWNER_LOGIN: '', OWNER_TOKEN: '0' };
  server = spawn(process.execPath, [fileURLToPath(new URL('../server/server.js', import.meta.url)), '--dev'], { env, stdio: 'pipe' });
  let output = ''; for (const s of [server.stdout, server.stderr]) s.on('data', d => output += d);
  for (let i = 0; i < 1000 && server.exitCode === null && !/快照完成/.test(output); i++) await sleep(20);
  assert.match(output, /快照完成/); assert.deepEqual(files(path.join(dir, 'backups')), ['meals.sqlite']);
  server.kill('SIGTERM'); const [code] = await once(server, 'exit');
  if (process.platform !== 'win32') assert.equal(code, 0, output);
});
