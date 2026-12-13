#!/usr/bin/env bash
# 把主仓库（YinXue-Milayer）的前端同步到 ui/，并重做桌面版专属改动。
# 用法： scripts/sync-ui.sh /path/to/github-milayer
set -euo pipefail

SRC="${1:?用法: scripts/sync-ui.sh <前端仓库目录>}"
[ -f "$SRC/index.html" ] || { echo "× $SRC 里没有 index.html"; exit 1; }

HERE="$(cd "$(dirname "$0")/.." && pwd)"
UI="$HERE/ui"

echo "→ 同步 $SRC → $UI"
# 这四个是桌面专属文件，主仓库没有，必须挡住 --delete 否则每次同步都会被删掉
rsync -a --delete \
  --exclude '.git' \
  --exclude 'js1/desktop-tray.js' \
  --exclude 'js1/window-controls.js' \
  --exclude 'css/desktop.css' \
  --exclude 'tray-menu.html' \
  "$SRC"/ "$UI"/

echo "→ 打补丁 1：接口地址指向内置后端"
python3 - "$UI/js1/core.js" <<'PY'
import re, sys
p = sys.argv[1]
s = open(p, encoding='utf-8').read()
s2 = re.sub(r"var DEFAULT_API_BASE = '[^']*';",
            "var DEFAULT_API_BASE = 'http://127.0.0.1:17890';", s)
open(p, 'w', encoding='utf-8').write(s2)
print('   core.js:', 'ok' if s2 != s or "127.0.0.1:17890" in s2 else 'FAILED')
PY

echo "→ 打补丁 2：cookie 一律拼进 query"
python3 - "$UI/js1/api.js" <<'PY'
import sys
p = sys.argv[1]
s = open(p, encoding='utf-8').read()
s = s.replace('if (userCookie && !this.isNewApi()) {', 'if (userCookie) {')
open(p, 'w', encoding='utf-8').write(s)
print('   api.js: ok')
PY

echo "→ 打补丁 3：加载托盘脚本"
python3 - "$UI/index.html" <<'PY'
import sys
p = sys.argv[1]
s = open(p, encoding='utf-8').read()
tag = '<script src="js1/desktop-tray.js?v=1"></script>'
if 'desktop-tray.js' not in s:
    s = s.replace('<script src="js1/boot.js', tag + '\n<script src="js1/boot.js', 1)
    open(p, 'w', encoding='utf-8').write(s)
print('   index.html: ok')
PY

[ -f "$UI/js1/desktop-tray.js" ] || echo " ! js1/desktop-tray.js 缺失，请从 git 恢复"

echo "→ 打补丁 4：挂上桌面专属样式"
python3 - "$UI/index.html" <<'PY'
import sys, re
p = sys.argv[1]
s = open(p, encoding='utf-8').read()
if 'css/desktop.css' not in s:
    s = re.sub(r'(<link rel="stylesheet" href="css/main\.css[^"]*">)',
               r'\1\n  <link rel="stylesheet" href="css/desktop.css?v=1">', s, count=1)
    open(p, 'w', encoding='utf-8').write(s)
print('   index.html desktop.css:', 'ok' if 'css/desktop.css' in s else 'FAILED')
PY

echo "→ 打补丁 5：加载窗口按钮脚本"
python3 - "$UI/index.html" <<'PY'
import sys
p = sys.argv[1]
s = open(p, encoding='utf-8').read()
tag = '<script src="js1/window-controls.js?v=3"></script>'
if 'window-controls.js' not in s:
    s = s.replace('<script src="js1/boot.js', tag + '\n<script src="js1/boot.js', 1)
    open(p, 'w', encoding='utf-8').write(s)
print('   index.html window-controls:', 'ok' if 'window-controls.js' in s else 'FAILED')
PY

echo "√ 完成。检查：grep -n 127.0.0.1:17890 ui/js1/core.js"
