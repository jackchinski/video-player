#!/bin/bash
# Uninstalls the Video Queue LaunchAgent.
#
# Usage: bash scripts/uninstall-launchagent.sh

set -e

LABEL="com.videoqueue.server"
PLIST_PATH="$HOME/Library/LaunchAgents/$LABEL.plist"

if [ ! -f "$PLIST_PATH" ]; then
  echo "ℹ️  LaunchAgent not installed (no plist at $PLIST_PATH)"
  exit 0
fi

echo "🛑 Unloading LaunchAgent..."
launchctl unload "$PLIST_PATH" 2>/dev/null || true

echo "🗑️  Removing plist..."
rm -f "$PLIST_PATH"

echo ""
echo "✅ LaunchAgent uninstalled. The server will no longer start automatically."
