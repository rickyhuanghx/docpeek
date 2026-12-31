#!/bin/bash
# copy.sh DIR NAME : a copy of the mod under another name and command, so a test never touches the settings of the one in use.
here=$(cd "$(dirname "$0")" && pwd); mod=$(dirname "$here"); mkdir -p "$1"
mkdir -p "$1/.claude-plugin"; cp "$mod/.claude-plugin/plugin.json" "$1/.claude-plugin/"; cp -R "$mod/hooks" "$mod/types" "$mod/tools" "$mod/tsconfig.json" "$1/"
sed -i '' "s/\"name\": \"docpeek\"/\"name\": \"$2\"/" "$1/.claude-plugin/plugin.json"
sed -i '' "s/^    docpeek: {/    '$2': {/" "$1/types/index.d.ts"
sed -i '' "s/plugin: 'docpeek'/plugin: '$2'/; s/name: 'peek',/name: 'peektest',/; s/command: 'peek' }/command: 'peektest' }/" "$1/hooks/register.tsx"
sed -i '' "s#^OPEN = '/usr/bin/open'#OPEN = '$1/opener'#" "$1/tools/peek.py"
sed -i '' "s#^const QUICK_LOOK = '/usr/bin/qlmanage'#const QUICK_LOOK = '$1/opener'#" "$1/hooks/register.tsx"
# Without both of these a test would start real apps, so there is no copy without them.
grep -q "^OPEN = '$1/opener'" "$1/tools/peek.py" && grep -q "^const QUICK_LOOK = '$1/opener'" "$1/hooks/register.tsx" || { echo 'the stand-in for `open` was not put in place' >&2; rm -f "$1/.claude-plugin/plugin.json"; exit 1; }
printf '#!/bin/bash\necho "$@" >> "%s/opened.txt"\n' "$1" > "$1/opener"; chmod +x "$1/opener"; : > "$1/opened.txt"
