// 把 README「從快照還原」的指令原樣取出，只換掉資料夾後實際執行。sudo、docker-compose、npm 用替身，不會碰到真正的服務。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { createJournal } from '../server/journal.js';
import { createSnapshots } from '../server/snapshot.js';

const blocks = file => [...fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8').replaceAll('\r\n', '\n').split(/^#### .*(?:從快照還原|Restore from a snapshot)$/m)[1].split(/^## /m)[0].matchAll(/^```sh\n([^]*?)^```$/gm)].map(m => m[1]);
const [docker, local] = blocks('README.md'), OWNER = 'meals.sqlite', ALL = [OWNER, 'friends/meals-0123456789abcdef.sqlite', 'friends/meals-fedcba9876543210.sqlite'];
const shells = ['/bin/sh', '/bin/bash', '/bin/zsh'].filter(s => fs.existsSync(s));
const save = (journal, name) => journal.saveMeal({ day: '2026-01-01', time: '12:00', name, photo: '', items: [{ name: '白飯', grams: 100, kcalPer100g: 183 }] });
const names = file => { const db = new DatabaseSync(file); try { return db.prepare('SELECT name FROM meals').all().map(r => r.name); } finally { db.close(); } };

// 三本日誌都有尚未併回的 -wal（服務沒有正常結束），且比快照多一餐；快照是三天前的，服務一啟動就會重拍。
async function setup(t) {
  const root = fs.mkdtempSync(path.join(tmpdir(), 'restore test-')), source = path.join(root, 'source'), bin = path.join(root, 'bin'), log = path.join(root, 'log'), open = []; let count = 0;
  t.after(() => { open.forEach(j => j.close()); fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });
  for (const dir of [bin, path.join(source, 'friends')]) fs.mkdirSync(dir, { recursive: true });
  for (const name of ALL) { open.push(createJournal(path.join(source, name), open[0] && { foods: open[0] })); save(open.at(-1), '快照內'); }
  await createSnapshots({ dataDirectory: source, log() {} }).run(); for (const journal of open) save(journal, '快照後');
  const old = Date.now() / 1000 - 3 * 86400; for (const name of ALL) fs.utimesSync(path.join(source, 'backups', name), old, old);
  const copy = (from, to) => fs.cpSync(from, to, { recursive: true, preserveTimestamps: true }); copy(source, path.join(root, 'live'));
  const calls = () => fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : [];
  // 替身只寫一次，行為由環境變數決定（macOS 每次執行新寫的程式都要先檢查，很慢）。cp 失敗：寫到一半磁碟滿了。
  const real = name => `PATH=/usr/bin:/bin exec ${name} "$@"`, serve = `echo "$NAME $*" >> '${log}'
[ -z "$SERVE" ] || [ "$1" = stop ] || exec '${process.execPath}' --input-type=module -e 'import { createSnapshots } from "${new URL('../server/snapshot.js', import.meta.url)}"; await createSnapshots({ dataDirectory: process.argv[1], log() {} }).run();' "$SERVE"`;
  const bodies = { sudo: '[ -z "$GREEDY" ] || cat > /dev/null\nexec "$@"', chown: '', 'docker-compose': serve, npm: serve, ...Object.fromEntries(['ls', 'mkdir', 'cp', 'mv', 'rm'].map(name => [name, real(name)])) };
  for (const [name, body] of Object.entries(bodies)) fs.writeFileSync(path.join(bin, name), `#!/bin/sh
NAME=${name}; if [ "$FAIL" = ${name} ]; then case "$*" in *"$ON"*) ${name === 'cp' ? '/usr/bin/head -c 100 "$1" > "$2"; ' : ''}exit 1;; esac; fi
${body}
`, { mode: 0o755 });
  // files：要還原的日誌。fail：失敗的指令，on 限定只在處理某一本時失敗。serve：啟動服務時真的執行一次快照檢查。greedy：sudo 詢問密碼時讀掉後面貼上的內容。
  return { calls, live: () => { const dir = path.join(root, `case ${count++}`); copy(path.join(root, 'live'), dir); return dir; },
    run(shell, block, dir, { files = [OWNER], fail = '', on = '', serve = false, greedy = false } = {}) {
      fs.rmSync(log, { force: true });
      // zsh -f：不讀 ~/.zshenv，否則它改過的 PATH 可能讓真的 npm、docker-compose 蓋過替身。
      return spawnSync(shell, shell.endsWith('zsh') ? ['-f'] : [], { cwd: dir, input: block.replace(/^D=.*$/m, `D='${dir}'`).replace(/^set -- .*$/m, `set -- ${files.join(' ')}`),
        env: { PATH: `${bin}:/usr/bin:/bin`, FAIL: fail, ON: on, SERVE: serve ? dir : '', GREEDY: greedy ? '1' : '' }, encoding: 'utf8' });
    } };
}
const read = (dir, files = [OWNER]) => files.flatMap(name => [name, name + '-wal'].map(file => fs.readFileSync(path.join(dir, file))));
const snapshots = (dir, list = ALL) => list.map(name => fs.readFileSync(path.join(dir, 'backups', name)));

test('README 還原指令：中英一致；沒有 # 註解與 !（互動式 shell 會另外解讀），不會關掉使用者的終端機', () => {
  assert.deepEqual(blocks('README.en.md'), [docker, local]);
  for (const block of [docker, local]) { assert.doesNotMatch(block, /[#!]/); assert.doesNotMatch(block.replace(/^\(.*\)(?: &&)?$/gm, ''), /\b(?:exit|return|set -\w|exec)\b/); }
});

for (const [label, block, started] of [['Docker', docker, 'docker-compose up -d'], ['本機', local, 'npm start']]) {
  const skip = process.platform === 'win32', starts = calls => calls.filter(c => c === started).length;
  test(`README 還原指令（${label}）：還原成快照的內容並啟動；沒有快照時日誌不動、服務不停`, { skip }, async t => {
    const { live, run, calls } = await setup(t);
    for (const shell of shells) for (const files of [[OWNER], ALL]) {
      const dir = live(), result = run(shell, block, dir, { files }); assert.equal(result.status, 0, result.stderr);
      for (const name of ALL) { const restored = files.includes(name); assert.equal(fs.existsSync(path.join(dir, name + '-wal')), !restored); if (restored) assert.deepEqual(names(path.join(dir, name)), ['快照內']); }
      assert.equal(calls().at(-1), started); assert.equal(starts(calls()), 1); assert.deepEqual(fs.readdirSync(dir, { recursive: true }).filter(name => name.endsWith('.tmp')), []);
      const missing = live(), before = read(missing, files), rest = ALL.filter(name => name !== files.at(-1)), saved = snapshots(missing, rest); fs.rmSync(path.join(missing, 'backups', files.at(-1)));
      assert.notEqual(run(shell, block, missing, { files }).status, 0); assert.deepEqual(read(missing, files), before); assert.deepEqual(snapshots(missing, rest), saved); assert.deepEqual(calls(), []);
    }
  });

  test(`README 還原指令（${label}）：還原三本三天前的快照，全部換檔後才啟動，服務重拍時不會蓋掉還沒還原的快照`, { skip }, async t => {
    const { live, run, calls } = await setup(t);
    for (const shell of shells) { const dir = live(); run(shell, block, dir, { files: ALL, serve: true });
      for (const name of ALL) for (const file of [name, `backups/${name}`]) assert.deepEqual(names(path.join(dir, file)), ['快照內'], `${shell} ${file}`);
      assert.equal(starts(calls()), 1); }
  });

  test(`README 還原指令（${label}）：任何一步失敗都不啟動服務，換檔前日誌不變，快照不動，重跑就能完成`, { skip }, async t => {
    const { live, run, calls } = await setup(t);
    const steps = [...new Set([...block.split('\n').filter(line => line.endsWith('&&')).join('\n').matchAll(/(?:^|; do |&& )(?:sudo )?([\w-]+) /gm)].map(m => m[1]))]; assert.ok(steps.includes('cp') && steps.at(-1) === 'rm', steps.join());
    const cases = [...steps.map(fail => ({ files: [OWNER], fail })), ...['cp', 'mv', 'rm'].map(fail => ({ files: ALL, fail, on: ALL[1] }))];
    for (const shell of shells) for (const { files, fail, on } of cases) {
      const dir = live(), before = read(dir, files), saved = snapshots(dir), at = `${shell} ${fail} ${on || ''}`;
      assert.notEqual(run(shell, block, dir, { files, fail, on }).status, 0, at); assert.equal(starts(calls()), 0, at);
      if (!['mv', 'rm'].includes(fail) || (fail === 'mv' && files.length === 1)) assert.deepEqual(read(dir, files), before, at);
      assert.deepEqual(snapshots(dir), saved, at);
      assert.equal(run(shell, block, dir, { files }).status, 0, at); for (const name of files) assert.deepEqual(names(path.join(dir, name)), ['快照內'], at);
    }
  });

  test(`README 還原指令（${label}）：新機器只有 backups/ 也能一次還原全部日誌；sudo 讀掉後續貼上的內容不影響`, { skip }, async t => {
    const { live, run, calls } = await setup(t);
    for (const shell of shells) { const dir = live(); for (const name of fs.readdirSync(dir)) if (name !== 'backups') fs.rmSync(path.join(dir, name), { recursive: true });
      const result = run(shell, block, dir, { files: ALL, greedy: true }); assert.equal(result.status, 0, result.stderr); assert.equal(starts(calls()), 1);
      for (const name of ALL) assert.deepEqual(names(path.join(dir, name)), ['快照內']); assert.equal(fs.statSync(path.join(dir, 'friends')).mode & 0o777, 0o700); }
  });
}
