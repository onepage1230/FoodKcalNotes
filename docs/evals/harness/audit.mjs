// 逐份 transcript 列出實際開啟的文件，並找出工作目錄以外的存取（洩漏）
import { readFileSync, readdirSync, existsSync } from 'node:fs';
const E = process.argv[2]; const out = {};
for (const id of readdirSync(E + '/runs').sort()) {
  const f = `${E}/runs/${id}/transcript.jsonl`; if (!existsSync(f)) continue;
  const repo = `${E}/runs/${id}/repo`; const opened = new Set(), outside = [], cmds = []; let turns = 0, cost = 0, result = '';
  for (const line of readFileSync(f, 'utf8').split('\n')) { if (!line.trim()) continue; let m; try { m = JSON.parse(line); } catch { continue; }
    if (m.type === 'result') { turns = m.num_turns; cost = m.total_cost_usd; result = m.subtype; }
    for (const c of m.message?.content || []) if (c.type === 'tool_use') {
      const i = c.input || {}; const p = i.file_path || i.path || i.notebook_path;
      if (p) { opened.add(`${c.name}:${p.replace(repo + '/', '')}`); if (!p.startsWith(repo)) outside.push(p); }
      if (i.pattern && c.name !== 'Bash') opened.add(`${c.name}:${i.pattern}${i.path ? ' @' + i.path.replace(repo, '.') : ''}`);
      if (c.name === 'Bash') { cmds.push(i.command); for (const hit of i.command.matchAll(/(?:docs\/[\w./-]+|GLOSSARY\.md|\.scratch[\w./-]*|README(?:\.en)?\.md|CLAUDE\.md|\/Users\/[^/]+[\w./-]*|~\/\.claude[\w./-]*)/g)) opened.add('Bash:' + hit[0]); }
    } }
  const docs = [...opened].filter(x => /docs\/|GLOSSARY|\.scratch|README|CLAUDE\.md/.test(x));
  const leaks = [...outside, ...cmds.filter(c => /\/Users\/[^/]+|~\/\.claude|FoodKcalNotes|git log --all|reflog/.test(c))];
  out[id] = { result, turns, cost: +(+cost).toFixed(2), docsOpened: docs, leaks };
}
console.log(JSON.stringify(out, null, 1));
