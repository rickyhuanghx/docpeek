#!/bin/bash
# shots.sh OUTDIR COLS ROWS FROM_COLUMN NAME STEPS_FILE [FIXTURES] : runs the steps in a real terminal; `shot x.png` lines leave pictures in OUTDIR
here=$(cd "$(dirname "$0")" && pwd); work=$(mktemp -d); out=$1; mkdir -p "$out" "$work/run" "$work/fx"; name=peek-shot-$5; [ -n "$7" ] && cp -R "$7/." "$work/fx/"
bash "$here/copy.sh" "$work/m" "$name" || exit 1
sed -e "s#^text /peek#text /peektest#; s#@FX@#$work/fx#g; s#@OUT@#$out#g; s#@MOD@#$work/m#g" "$6" |
  SHOT_FROM=$4 MOD=$work/m RUN_IN=$work/run uv run -q --with pyte==0.8.2 --with pillow==12.1.0 python "$here/drive.py" "$2" "$3" "$out/$5.log" 2> "$out/$5.err"
grep -E "must .*: False|skipped|refused|drawn up to|did not load|threw|child ended|exited" "$out/$5.log"; cat "$out/$5.err"; sed 's/^/opened: /' "$work/m/opened.txt"
