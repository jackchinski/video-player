# 🎬 VideoQueue

A local video queue manager for macOS. Drop `.mkv` or `.m4v` files into a folder and binge-watch them in order — VideoQueue tracks your progress, auto-advances to the next episode, and picks up right where you left off.

![macOS](https://img.shields.io/badge/macOS-000?logo=apple&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-339933?logo=node.js&logoColor=white)
![VLC](https://img.shields.io/badge/VLC-FF8800?logo=vlcmediaplayer&logoColor=white)

## Features

- **Drop zone** — Watches `~/Movies/dropZone` for new `.mkv` or `.m4v` files and auto-adds them to your queue
- **Smart playback tracking** — Saves your position in each video, resumes where you left off
- **Auto-advance** — Finishes an episode? The next one starts automatically
- **Web UI** — Clean dashboard at `localhost:3000` with progress rings, status indicators, and real-time updates via SSE
- **VLC integration** — Controls VLC via its HTTP interface for reliable playback management
- **Continue watching** — One-click to resume your most recent partial episode
- **Context menu** — Right-click any video to play, reset, mark watched, or remove

## Quick Start

### Option 1: Desktop App (recommended)

Build the macOS app bundle once, then just double-click to launch — no terminal needed.

```bash
# Install dependencies
npm install

# Build the .app
bash scripts/create-app-bundle.sh
```

This creates `VideoQueue.app` in the project folder. Drag it to your **Desktop** or **Dock** for easy access. Double-clicking it will:
1. Start the Node.js server in the background (if not already running)
2. Open the web UI in your default browser

That's it — just double-click and watch.

### Option 2: Manual (CLI)

```bash
npm install
node server.js
# Open http://localhost:3000
```

---

Drop your `.mkv` or `.m4v` files into `~/Movies/dropZone` and start watching.

## Requirements

- macOS
- [VLC](https://www.videolan.org/) installed at `/Applications/VLC.app`
- Node.js 18+

## Tech Stack

- **Backend:** Express, Chokidar (file watching), VLC HTTP API (playback control)
- **Frontend:** Vanilla HTML/CSS/JS, Server-Sent Events for real-time updates
- **Persistence:** JSON file (`library.json`)
