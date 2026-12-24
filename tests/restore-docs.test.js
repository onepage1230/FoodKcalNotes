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
const [docker, local] = blocks('README.md'), FRIEND = 'friends/meals-0123456789abcdef.sqlite';
const shells = ['/bin/sh', '/bin/bash', '/bin/zsh'].filter(s => fs.existsSync(s));
const save = (journal, name) => journal.saveMeal({ day: '2026-01-01', time: '12:00', name, photo: '', items: [{ name: '白飯', grams: 100, kcalPer100g: 183 }] });
const names = file => { const db = new DatabaseSync(file); try { return db.prepare('SELECT name FROM meals').all().map(r => r.name); } finally { db.close(); } };

// 「目前的日誌」有尚未併回的 -wal（服務沒有正常結束），且比快照多一餐。
async function setup(t) {
  const root = fs.mkdtempSync(path.join(tmpdir(), 'restore test-')), source = path.join(root, 'source'), bin = path.join(root, 'bin'), log = path.join(root, 'log'); let count = 0;
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const dir of [source, bin]) fs.mkdirSync(dir);
  const journal = createJournal(path.join(source, 'meals.sqlite')); save(journal, '快照內');
  await createSnapshots({ dataDirectory: source, log() {} }).run(); save(journal, '快照後');
  fs.cpSync(source, path.join(root, 'live'), { recursive: true }); journal.close();
  const stub = (name, body) => fs.writeFileSync(path.join(bin, name), '#!/bin/sh\n' + body, { mode: 0o755 });
  const calls = () => fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : [];
  return { calls, live: () => { const dir = path.join(root, `case ${count++}`); fs.cpSync(path.join(root, 'live'), dir, { recursive: true }); return dir; },
    run(shell, block, dir, { fail, file = 'meals.sqlite' } = {}) {
      fs.rmSync(bin, { recursive: true }); fs.mkdirSync(bin); fs.rmSync(log, { force: true });
      stub('sudo', 'exec "$@"'); stub('chown', ''); for (const name of ['docker-compose', 'npm']) stub(name, `echo "${name} $*" >> '${log}'`);
      // zsh -f：不讀 ~/.zshenv，否則它改過的 PATH 可能讓真的 npm、docker-compose 蓋過替身。
      if (fail) stub(fail, fail === 'cp' ? 'head -c 100 "$1" > "$2"; exit 1' : 'exit 1'); // cp：寫到一半磁碟滿了
      return spawnSync(shell, shell.endsWith('zsh') ? ['-f'] : [], { cwd: dir, input: block.replace(/^D=.*$/m, `D='${dir}'`).replace(/^F=.*$/m, `F=${file}`), env: { PATH: `${bin}:/usr/bin:/bin` }, encoding: 'utf8' });
    } };
}
const read = dir => ['meals.sqlite', 'meals.sqlite-wal'].map(name => fs.readFileSync(path.join(dir, name)));

test('README 還原指令：中英一致；沒有 # 註解（互動式 zsh 會把它當成指令或參數）', () => {
  assert.deepEqual(blocks('README.en.md'), [docker, local]);
  for (const block of [docker, local]) assert.doesNotMatch(block, /#/);
});

for (const [label, block, started] of [['Docker', docker, 'docker-compose up -d'], ['本機', local, 'npm start']]) {
  test(`README 還原指令（${label}）：還原成快照的內容並啟動；沒有快照時日誌不動、服務不停`, { skip: process.platform === 'win32' }, async t => {
    const { live, run, calls } = await setup(t);
    for (const shell of shells) {
      const dir = live(), result = run(shell, block, dir); assert.equal(result.status, 0, result.stderr);
      assert.deepEqual(fs.readdirSync(dir).sort(), ['backups', 'friends', 'meals.sqlite']); assert.deepEqual(names(path.join(dir, 'meals.sqlite')), ['快照內']); assert.equal(calls().at(-1), started);
      const missing = live(), before = read(missing); fs.rmSync(path.join(missing, 'backups/meals.sqlite'));
      assert.notEqual(run(shell, block, missing).status, 0); assert.deepEqual(read(missing), before); assert.deepEqual(calls(), []);
    }
  });

  test(`README 還原指令（${label}）：任何一步失敗都不啟動服務，換檔前日誌不變，重跑就能完成`, { skip: process.platform === 'win32' }, async t => {
    const { live, run, calls } = await setup(t);
    const steps = [...block.matchAll(/^(?:sudo )?([\w-]+) .*&&$/gm)].map(m => m[1]); assert.ok(steps.includes('cp') && steps.at(-1) === 'rm', steps.join());
    for (const shell of shells) for (const fail of steps) {
      const dir = live(), before = read(dir), snapshot = fs.readFileSync(path.join(dir, 'backups/meals.sqlite'));
      assert.notEqual(run(shell, block, dir, { fail }).status, 0, fail); assert.ok(!calls().includes(started), fail);
      if (fail !== 'rm') assert.deepEqual(read(dir), before, fail);
      assert.deepEqual(fs.readFileSync(path.join(dir, 'backups/meals.sqlite')), snapshot);
      assert.equal(run(shell, block, dir).status, 0, fail); assert.deepEqual(names(path.join(dir, 'meals.sqlite')), ['快照內'], fail);
    }
  });

  test(`README 還原指令（${label}）：新機器沒有 friends 資料夾也能還原其他身分的日誌`, { skip: process.platform === 'win32' }, async t => {
    const { live, run } = await setup(t); const dir = live();
    for (const name of fs.readdirSync(dir)) if (name !== 'backups') fs.rmSync(path.join(dir, name), { recursive: true });
    fs.mkdirSync(path.join(dir, 'backups/friends')); fs.renameSync(path.join(dir, 'backups/meals.sqlite'), path.join(dir, 'backups', FRIEND));
    const result = run(shells[0], block, dir, { file: FRIEND }); assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(names(path.join(dir, FRIEND)), ['快照內']); assert.equal(fs.statSync(path.join(dir, 'friends')).mode & 0o777, 0o700);
  });
}
