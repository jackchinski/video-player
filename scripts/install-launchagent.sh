#!/bin/bash
# Installs a macOS LaunchAgent so the Video Queue server
# starts automatically on login and stops on logout.
#
# Usage: bash scripts/install-launchagent.sh

set -e

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"
LABEL="com.videoqueue.server"
PLIST_PATH="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG_DIR="$PROJECT_DIR/logs"

# ─── Resolve Node path ──────────────────────────────────────────────────────
NODE_PATH="$(which node 2>/dev/null || true)"

if [ -z "$NODE_PATH" ]; then
  # Try common install locations
  for candidate in \
    "$HOME/.nvm/versions/node/$(ls "$HOME/.nvm/versions/node/" 2>/dev/null | sort -V | tail -1)/bin/node" \
    "/opt/homebrew/bin/node" \
    "/usr/local/bin/node"; do
    if [ -x "$candidate" ]; then
      NODE_PATH="$candidate"
      break
    fi
  done
fi

if [ -z "$NODE_PATH" ]; then
  echo "❌ Could not find node. Please install Node.js first."
  exit 1
fi

echo "🔍 Using Node.js at: $NODE_PATH"

# ─── Create log directory ───────────────────────────────────────────────────
mkdir -p "$LOG_DIR"

# ─── Unload existing agent if present ────────────────────────────────────────
if launchctl list "$LABEL" &>/dev/null; then
  echo "♻️  Unloading existing LaunchAgent..."
  launchctl unload "$PLIST_PATH" 2>/dev/null || true
fi

# ─── Write the plist ─────────────────────────────────────────────────────────
mkdir -p "$HOME/Library/LaunchAgents"

cat > "$PLIST_PATH" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>$LABEL</string>

  <key>ProgramArguments</key>
  <array>
    <string>$NODE_PATH</string>
    <string>$PROJECT_DIR/server.js</string>
  </array>

  <key>WorkingDirectory</key>
  <string>$PROJECT_DIR</string>

  <key>RunAtLoad</key>
  <true/>

  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>

  <key>StandardOutPath</key>
  <string>$LOG_DIR/server.stdout.log</string>

  <key>StandardErrorPath</key>
  <string>$LOG_DIR/server.stderr.log</string>

  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin</string>
  </dict>
</dict>
</plist>
PLIST

echo "📄 Wrote plist to: $PLIST_PATH"

# ─── Load the agent ─────────────────────────────────────────────────────────
launchctl load "$PLIST_PATH"

echo ""
echo "✅ LaunchAgent installed and started!"
echo ""
echo "   The server will now:"
echo "   • Start automatically when you log in"
echo "   • Restart automatically if it crashes"
echo "   • Stop when you log out"
echo ""
echo "   Useful commands:"
echo "   • Check status:  launchctl list $LABEL"
echo "   • Stop server:   launchctl unload $PLIST_PATH"
echo "   • Start server:  launchctl load $PLIST_PATH"
echo "   • View logs:     tail -f $LOG_DIR/server.stdout.log"
echo ""
echo "   To uninstall:    bash scripts/uninstall-launchagent.sh"
