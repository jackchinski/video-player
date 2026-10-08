#!/bin/bash
# Creates a macOS .app bundle for Video Queue Manager
# Usage: bash scripts/create-app-bundle.sh

set -e

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"
APP_NAME="VideoQueue"
APP_DIR="$PROJECT_DIR/$APP_NAME.app"
CONTENTS_DIR="$APP_DIR/Contents"
MACOS_DIR="$CONTENTS_DIR/MacOS"
RESOURCES_DIR="$CONTENTS_DIR/Resources"

echo "🎬 Building $APP_NAME.app..."

# Clean previous build
rm -rf "$APP_DIR"

# Create directory structure
mkdir -p "$MACOS_DIR"
mkdir -p "$RESOURCES_DIR"

# ─── Create the launcher script ──────────────────────────────────────────────
cat > "$MACOS_DIR/launch" << 'LAUNCHER'
#!/bin/bash
# Video Queue Manager launcher
# Starts the Node.js server (if not already running) and opens the browser

# ─── Load Node.js environment ───────────────────────────────────────────────
# macOS .app bundles don't inherit shell environment, so we need to set it up
export HOME="$HOME"
if [ -z "$HOME" ]; then
  export HOME=~
fi

# Source nvm if available
export NVM_DIR="$HOME/.nvm"
if [ -s "$NVM_DIR/nvm.sh" ]; then
  source "$NVM_DIR/nvm.sh"
fi

# Fallback: add common Node.js paths
export PATH="$HOME/.nvm/versions/node/$(ls "$HOME/.nvm/versions/node/" 2>/dev/null | tail -1)/bin:/usr/local/bin:/opt/homebrew/bin:$PATH"

# Verify node is available
if ! command -v node &>/dev/null; then
  osascript -e 'display alert "Node.js not found" message "Please install Node.js to use Video Queue Manager." as critical'
  exit 1
fi

PROJECT_DIR="PROJECT_DIR_PLACEHOLDER"
PORT=3000
PID_FILE="$PROJECT_DIR/.server.pid"
LOG_FILE="$PROJECT_DIR/.server.log"

# Check if server is already running
is_running() {
  if [ -f "$PID_FILE" ]; then
    local pid=$(cat "$PID_FILE")
    if kill -0 "$pid" 2>/dev/null; then
      return 0
    fi
    rm -f "$PID_FILE"
  fi
  return 1
}

# Check if port is in use
port_in_use() {
  lsof -ti:$PORT >/dev/null 2>&1
}

if is_running; then
  echo "Server already running (PID $(cat $PID_FILE))"
else
  if port_in_use; then
    echo "Port $PORT already in use, assuming server is running"
  else
    echo "Starting server..."
    cd "$PROJECT_DIR"
    nohup node server.js > "$LOG_FILE" 2>&1 &
    echo $! > "$PID_FILE"
    # Wait for server to start
    sleep 2
  fi
fi

# Open browser
URL="http://localhost:$PORT"
# Arc ignores `open URL` (tab lands nowhere visible) when it's running with no
# windows, so drive it directly: ensure a window exists, add the tab, focus it.
if [ -d "/Applications/Arc.app" ] && osascript - "$URL" <<'APPLESCRIPT' 2>/dev/null
on run argv
  set theURL to item 1 of argv
  tell application "Arc"
    if (count of windows) is 0 then make new window
    tell front window to make new tab with properties {URL:theURL}
    activate
  end tell
end run
APPLESCRIPT
then
  :
else
  open "$URL"
fi
LAUNCHER

chmod +x "$MACOS_DIR/launch"

# Bake in the absolute project path so the app works from any location
sed -i '' "s|PROJECT_DIR_PLACEHOLDER|$PROJECT_DIR|g" "$MACOS_DIR/launch"

# ─── Create Info.plist ───────────────────────────────────────────────────────
cat > "$CONTENTS_DIR/Info.plist" << PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key>
  <string>$APP_NAME</string>
  <key>CFBundleDisplayName</key>
  <string>Video Queue</string>
  <key>CFBundleIdentifier</key>
  <string>com.videoqueue.app</string>
  <key>CFBundleVersion</key>
  <string>1.0.0</string>
  <key>CFBundleShortVersionString</key>
  <string>1.0</string>
  <key>CFBundleExecutable</key>
  <string>launch</string>
  <key>CFBundleIconFile</key>
  <string>AppIcon</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>LSMinimumSystemVersion</key>
  <string>10.15</string>
  <key>NSHighResolutionCapable</key>
  <true/>
  <key>LSUIElement</key>
  <false/>
</dict>
</plist>
PLIST

# ─── Create a simple app icon ───────────────────────────────────────────────
# Use macOS sips to create a basic icon from a PNG
# First create a simple icon using Python (available on all Macs)
python3 -c "
import struct, zlib

def create_png(width, height, pixels):
    def make_chunk(chunk_type, data):
        chunk = chunk_type + data
        return struct.pack('>I', len(data)) + chunk + struct.pack('>I', zlib.crc32(chunk) & 0xffffffff)

    header = b'\x89PNG\r\n\x1a\n'
    ihdr = make_chunk(b'IHDR', struct.pack('>IIBBBBB', width, height, 8, 6, 0, 0, 0))

    raw = b''
    for y in range(height):
        raw += b'\x00'
        for x in range(width):
            raw += bytes(pixels(x, y, width, height))
    idat = make_chunk(b'IDAT', zlib.compress(raw))
    iend = make_chunk(b'IEND', b'')
    return header + ihdr + idat + iend

def pixel(x, y, w, h):
    cx, cy = w/2, h/2
    dx, dy = x - cx, y - cy
    dist = (dx*dx + dy*dy) ** 0.5
    radius = w * 0.42

    if dist > radius:
        return (0, 0, 0, 0)

    # Gradient background: purple to indigo
    t = y / h
    r = int(108 + (168 - 108) * t)
    g = int(92 + (85 - 92) * t)
    b = int(231 + (247 - 231) * t)

    # Play triangle
    tx, ty = cx + w * 0.03, cy
    tw, th = w * 0.18, h * 0.22
    # Check if point is inside triangle
    px = (x - (tx - tw * 0.4))
    py = abs(y - ty)
    if px > 0 and px < tw and py < th * (1 - px / tw):
        return (255, 255, 255, 230)

    if dist > radius - 2:
        return (r, g, b, 128)

    return (r, g, b, 255)

png = create_png(256, 256, pixel)
with open('$RESOURCES_DIR/AppIcon.png', 'wb') as f:
    f.write(png)
" 2>/dev/null || echo "Icon generation skipped (non-critical)"

# Convert PNG to icns if possible
if [ -f "$RESOURCES_DIR/AppIcon.png" ]; then
  ICONSET_DIR="$RESOURCES_DIR/AppIcon.iconset"
  mkdir -p "$ICONSET_DIR"
  sips -z 16 16 "$RESOURCES_DIR/AppIcon.png" --out "$ICONSET_DIR/icon_16x16.png" 2>/dev/null
  sips -z 32 32 "$RESOURCES_DIR/AppIcon.png" --out "$ICONSET_DIR/icon_16x16@2x.png" 2>/dev/null
  sips -z 32 32 "$RESOURCES_DIR/AppIcon.png" --out "$ICONSET_DIR/icon_32x32.png" 2>/dev/null
  sips -z 64 64 "$RESOURCES_DIR/AppIcon.png" --out "$ICONSET_DIR/icon_32x32@2x.png" 2>/dev/null
  sips -z 128 128 "$RESOURCES_DIR/AppIcon.png" --out "$ICONSET_DIR/icon_128x128.png" 2>/dev/null
  sips -z 256 256 "$RESOURCES_DIR/AppIcon.png" --out "$ICONSET_DIR/icon_128x128@2x.png" 2>/dev/null
  sips -z 256 256 "$RESOURCES_DIR/AppIcon.png" --out "$ICONSET_DIR/icon_256x256.png" 2>/dev/null
  iconutil -c icns "$ICONSET_DIR" -o "$RESOURCES_DIR/AppIcon.icns" 2>/dev/null
  rm -rf "$ICONSET_DIR" "$RESOURCES_DIR/AppIcon.png"
fi

echo ""
echo "✅ $APP_NAME.app created successfully!"
echo ""
echo "To use it:"
echo "  1. Double-click $APP_NAME.app to launch"
echo "  2. Or drag it to your Desktop/Dock"
echo ""
echo "Location: $APP_DIR"
