#!/bin/sh
# macOS: fetch new versions of the extension every hour; the extension then reloads itself. Run once, from your clone:
#   sh extension/auto-update.sh            (to stop: sh extension/auto-update.sh off)
# build.txt names the last commit that changed extension/; background.js reloads when it differs.
set -eu
dir=$(cd "$(dirname "$0")/.." && pwd)
label=com.cinecrab.extension-update
plist="$HOME/Library/LaunchAgents/$label.plist"

if [ "${1:-}" = pull ]; then
  git -C "$dir" fetch --quiet origin
  # Once the extension is in main, follow main: only from the branch it was first published on, never another one someone is
  # working on, and only if this copy has nothing main lacks.
  if [ "$(git -C "$dir" branch --show-current)" = claude/gracious-babbage-acqonk ] && git -C "$dir" cat-file -e origin/main:extension/auto-update.sh 2>/dev/null && git -C "$dir" merge-base --is-ancestor HEAD origin/main; then
    git -C "$dir" checkout --quiet main 2>/dev/null || git -C "$dir" checkout --quiet -b main --track origin/main
  fi
  git -C "$dir" pull --ff-only --quiet
  git -C "$dir" log -1 --format=%H -- extension > "$dir/extension/build.txt"
  exit
fi
launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || true
if [ "${1:-}" = off ]; then rm -f "$plist"; echo "Automatic updates are off."; exit; fi
sh "$dir/extension/auto-update.sh" pull
mkdir -p "$HOME/Library/LaunchAgents"
cat > "$plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$label</string>
  <key>ProgramArguments</key><array><string>/bin/sh</string><string>$dir/extension/auto-update.sh</string><string>pull</string></array>
  <key>StartInterval</key><integer>3600</integer>
  <key>RunAtLoad</key><true/>
</dict></plist>
EOF
launchctl bootstrap "gui/$(id -u)" "$plist"
echo "Automatic updates are on, from $dir."
