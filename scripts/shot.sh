#!/bin/bash
# Screenshot the built game at a true phone size (inside a frame, because Chrome has a minimum
# window width). Usage: scripts/shot.sh "<query>" out.png [width height page]
# Needs a local server: python3 -m http.server 8765 --directory dist/client
Q="$1"; OUT="$2"; W="${3:-390}"; H="${4:-844}"; PAGE="${5:-game.html}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)/dist/client"
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
PROFILE="${CHROME_PROFILE:-${TMPDIR:-/tmp}/hundred-chrome}"
cat > "$ROOT/__shot.html" <<HTML
<!doctype html><html><body style="margin:0;background:#000">
<iframe src="$PAGE?$Q" style="border:0;position:absolute;left:calc(50% - ${W}px / 2);top:0;width:${W}px;height:${H}px"></iframe>
</body></html>
HTML
WW=$(( W < 520 ? 520 : W ))
if [ -n "${REALTIME:-}" ]; then TIMEFLAG="--timeout=$REALTIME"; else TIMEFLAG="--virtual-time-budget=${BUDGET:-8000}"; fi
# GL=1 renders WebGL (the 3D view) in software.
if [ -n "${GL:-}" ]; then GPUFLAGS="--use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist"; else GPUFLAGS="--disable-gpu"; fi
"$CHROME" --headless=new $GPUFLAGS --hide-scrollbars --no-first-run --no-default-browser-check \
  --user-data-dir="$PROFILE" --force-device-scale-factor=2 --window-size="$WW,$H" \
  $TIMEFLAG --enable-logging=stderr --v=0 \
  --screenshot="$OUT" "http://127.0.0.1:8765/__shot.html" 2>&1 | grep -E "CONSOLE|Uncaught" | grep -v "AudioContext\|vibrate" | head -${LOGLINES:-60}
if [ "$WW" != "$W" ]; then sips --cropToHeightWidth $((H*2)) $((W*2)) "$OUT" >/dev/null 2>&1 || true; fi
echo "saved $OUT"
