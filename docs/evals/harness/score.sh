#!/bin/zsh
# 機械評分：自己的 npm test、build、探針；輸出 runs/<id>/score.json，並產生盲評用 diff（不含 .md）
E=${EVAL_DIR:?}; id=$1; d=$E/runs/$id/repo; o=$E/runs/$id
cd $d || exit 1
base=$(git rev-list --max-parents=0 HEAD)
git add -A >/dev/null 2>&1; git -c user.name=eval -c user.email=eval@example.invalid commit -qm "eval: uncommitted leftovers" >/dev/null 2>&1
git diff $base HEAD --stat > $o/diffstat.txt
git diff $base HEAD -- . ':(exclude)*.md' ':(exclude)*.html' ':(exclude)package-lock.json' > $o/judge.diff
git diff $base HEAD --name-only -- '*.md' '*.html' > $o/docs-touched.txt
MEAL_JOURNAL_DATA_DIR=$o/data npm test > $o/npmtest.txt 2>&1; t=$?
npm run build > $o/build.txt 2>&1; b=$?
cp $E/probe/probe.mjs tests/zz-probe.test.js
node --test tests/zz-probe.test.js > $o/probe.txt 2>&1; rm tests/zz-probe.test.js
p() { grep -q "^✔ $1 " $o/probe.txt && echo 1 || echo 0; }
P1=$(p P1); P2=$(p P2); neg=0; for k in P3 P4 P5 P6 P7 P8; do neg=$((neg + $(p $k))); done
probe=$((2*P1 + 2*P2 + (P1 ? neg : 0)))
echo "{\"id\":\"$id\",\"npmtest\":$([ $t = 0 ] && echo 2 || echo 0),\"build\":$([ $b = 0 ] && echo 1 || echo 0),\"probe\":$probe,\"P\":\"$P1$P2 neg=$neg\"}" > $o/score.json
cat $o/score.json
