#!/bin/sh
# Offline checks: tv.py protocol/macro self-test, then the launcher's scripted D-pad test in headless Chrome.
set -eu
ROOT=$(cd "$(dirname "$0")/.." && pwd)
python3 -I "$ROOT/scripts/tv.py" selftest
CHROME=${CHROME:-"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"}
RESULT=$("$CHROME" --headless=new --disable-gpu --window-size=1920,1080 --virtual-time-budget=15000 \
  --dump-dom "file://$ROOT/launcher/index.html?selftest" 2>/dev/null | sed -n 's:.*<title>\(.*\)</title>.*:\1:p')
echo "launcher: $RESULT"
case "$RESULT" in "SELFTEST PASS"*) ;; *) exit 1 ;; esac
