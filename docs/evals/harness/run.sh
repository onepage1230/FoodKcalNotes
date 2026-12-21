#!/bin/zsh
# 用法：run.sh <cond> <rep>
E=${EVAL_DIR:?}; R=${REPO_DIR:?}
c=$1; n=$2; d=$E/runs/$c$n/repo; rm -rf $E/runs/$c$n; mkdir -p $d $E/runs/$c$n/data
tar -xf $E/base.tar -C $d
[ $c != A ] && rm -rf $d/docs $d/GLOSSARY.md $d/.scratch
cp $E/cond/$c.md $d/CLAUDE.md
cp -cR $R/node_modules $d/
cd $d && git init -q && git add -A && git -c user.name=eval -c user.email=eval@example.invalid commit -qm base
MEAL_JOURNAL_DATA_DIR=$E/runs/$c$n/data claude -p "$(cat $E/task.txt)" --model opus --effort medium \
  --setting-sources project --strict-mcp-config --append-system-prompt-file $E/cond/$c.md \
  --permission-mode acceptEdits --allowedTools "Bash" --output-format stream-json --verbose \
  > $E/runs/$c$n/transcript.jsonl 2> $E/runs/$c$n/stderr.txt
echo "exit $?" > $E/runs/$c$n/done
