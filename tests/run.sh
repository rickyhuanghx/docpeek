#!/bin/bash
# run.sh [live test names] : each test in its own real terminal, six at a time (AT_ONCE=3 on a busy Mac), on made-up files. No app is ever started.
# Work goes to a fresh temporary folder. The test copies keep small settings files, ~/.claude/plugins/store/peek-test-*.
here=$(cd "$(dirname "$0")" && pwd); work=$(mktemp -d); export PYTHONDONTWRITEBYTECODE=1
names=("$@"); [ $# -eq 0 ] && for f in "$here"/live/*.steps; do names+=("$(basename "$f" .steps)"); done
uv run -q --with openpyxl==3.1.5 --with python-pptx==1.0.2 --with python-docx==1.2.0 --with fpdf2==2.9.0 python "$here/fixtures.py" "$work/fx" || exit 1
one() {
  d=$work/$1; mkdir -p "$d/run"; bash "$here/copy.sh" "$d/m" "peek-test-$1" 2> "$work/$1.err" || return; read -r _ cols rows < "$here/live/$1.steps"
  sed -e 1d -e "s#^text /peek#text /peektest#; s#@FX@#$work/fx#g; s#@DIR@#$d/run#g; s#@MOD@#$d/m#g; s#@TESTS@#$here#g" "$here/live/$1.steps" |
    MOD=$d/m RUN_IN=$d/run uv run -q --with pyte==0.8.2 --with pillow==12.1.0 python "$here/drive.py" "$cols" "$rows" "$work/$1.log" 2>> "$work/$1.err"
}
k=0; for n in "${names[@]}"; do one "$n" & k=$((k+1)); [ $((k % ${AT_ONCE:-6})) -eq 0 ] && wait; done; wait
bad=0
for n in "${names[@]}"; do
  said=$(grep -E "^(\[.*must .*: False|must not .*: False|files identical: False|child ended|exited cleanly: False)|peek-test-[a-z-]*: .*(skipped|refused|threw|did not load)" "$work/$n.log"; cat "$work/$n.err")
  if [ -n "$said" ]; then bad=1; echo "FAIL $n"; echo "$said" | sed 's/^/     /'; else echo "ok   $n $(grep '^lag' "$work/$n.log" | tr '\n' ';')"; fi
done
echo "logs: $work"; exit $bad
