#!/bin/bash
# Opens Social Autopilot on macOS: starts src/server.mjs (fixed port 46283) and opens it in the default browser as a normal tab.
#   ./start-app.command          internal network (0.0.0.0), login always required; the browser opens on the machine's IP
#   ./start-app.command --local  this computer only (127.0.0.1)
cd "$(dirname "$0")" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.dotnet/tools:$PATH"
if ! command -v node >/dev/null || ! command -v pwsh >/dev/null; then bash core/setup/setup-mac.sh || { read -r -p "Chưa cài xong. Nhấn Enter để đóng."; exit 1; }; fi
port="${SA_PORT:-46283}"
[ "$1" = "--local" ] && export SA_LOCAL=1   # this computer only; the default is the internal network, the login is always required
if ! curl -fs "http://127.0.0.1:$port/api/root" >/dev/null 2>&1; then
  logs=workspace/logs
  mkdir -p "$logs"
  log="$logs/mac-server.log"
  [ -f "$log" ] && [ "$(wc -c < "$log")" -gt 1048576 ] && mv "$log" "$logs/mac-server.old.log"
  nohup node src/server.mjs >>"$log" 2>&1 &
  disown
  for _ in $(seq 1 40); do curl -fs "http://127.0.0.1:$port/api/root" >/dev/null 2>&1 && break; sleep 0.25; done
  curl -fs "http://127.0.0.1:$port/api/root" >/dev/null 2>&1 || { read -r -p "Không mở được Social Autopilot: cổng $port đang bị chương trình khác dùng (xem $log). Nhấn Enter để đóng."; exit 1; }
fi
ip="$(ipconfig getifaddr "$(route -n get default 2>/dev/null | awk '/interface:/{print $2}')" 2>/dev/null)"
url="http://127.0.0.1:$port/"
[ -n "$ip" ] && curl -fs "http://$ip:$port/api/root" >/dev/null 2>&1 && url="http://$ip:$port/"
echo "Social Autopilot: $url"
open "$url"
# The app keeps running on its own; close this Terminal window once the script has ended.
nohup /bin/bash -c 'sleep 1; osascript -e "tell application \"Terminal\" to close (every window whose name contains \"start-app.command\")"' >/dev/null 2>&1 &
exit 0
