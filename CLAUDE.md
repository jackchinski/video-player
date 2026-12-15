# CLAUDE.md

## Project Overview

VideoQueue is a local video queue manager for macOS. It watches a folder (`~/Movies/dropZone`) for `.mkv` or `.m4v` files, presents them in a web UI at `localhost:3000`, and plays them sequentially through VLC with full playback tracking.

## Architecture

```
┌─────────────┐       SSE        ┌──────────────┐     HTTP API      ┌─────────┐
│  Browser UI  │ ◄──────────────  │  Express      │ ──────────────►  │  VLC    │
│  (app.js)    │ ────────────────►│  Server       │   port 9090      │  Player │
│  port 3000   │   REST calls     │  (server.js)  │                  │         │
└─────────────┘                  └──────────────┘                  └─────────┘
                                       │
                                       ▼
                                 ┌──────────────┐
                                 │ library.json  │
                                 │ (persistence) │
                                 └──────────────┘
```

- **server.js** — Express server, VLC process management, file watcher (chokidar), SSE broadcasting, playback polling
- **public/app.js** — Frontend UI, SSE client, video list rendering, playback status display
- **public/style.css** — UI styling
- **public/index.html** — Single page shell
- **library.json** — Persistent video state (watch progress, status, timestamps)

## Key Design Decisions

### VLC Control via HTTP Interface
VLC is launched with `--extraintf http` which exposes a JSON status API on port 9090. The server polls `/requests/status.json` every 2 seconds to track playback position and state.

### Generation-Based VLC Process Management
Each VLC launch increments a `vlcGeneration` counter. This prevents race conditions where exit handlers or poll responses from an old VLC instance interfere with a newly spawned one. Both the `exit` handler and `pollVlcStatus` check their captured generation against the current one before acting.

### Playback End Detection
VLC reports `state: 'stopped'` for both "video ended naturally" and "user closed window". We differentiate by checking the last known playback position — if the video was ≥90% complete or within the last 30 seconds, it's treated as a natural ending (auto-advance to next). Otherwise it's a user close (save progress as partial).

## Recent Fixes (June 2025)

### 1. "Play Next" didn't advance to the correct episode
**Bug:** The `/api/vlc/next` endpoint set `currentVideoId = null` before calling `playNext()` without passing any argument. This meant `playNext()` couldn't determine which video just finished, so it fell back to finding the first unwatched/partial video in the library — which was often wrong.

**Fix:** Save `currentVideoId` into `finishedId` before nullifying, then pass it to `playNext(finishedId)`.

### 2. New episode immediately aborted after "Next"
**Bug:** `killVlc()` used `SIGTERM`, which on macOS doesn't reliably quit VLC — it often just closes the video window and shows VLC's library view while keeping the HTTP interface alive on port 9090. When the new VLC launched, it couldn't bind port 9090, so the polling code was still talking to the **old VLC's HTTP server** which reported `state: 'stopped'`. The polling code then concluded the new video had stopped and aborted playback.

**Fix:**
- Changed `SIGTERM` → `SIGKILL` for reliable VLC termination on macOS
- Added `pkill -9` fallback to catch orphaned VLC processes holding the port
- Added generation check inside `pollVlcStatus` to discard stale HTTP responses from old VLC instances
- Increased polling startup delay from 3s → 5s to give the new VLC time to start its HTTP interface

## Running

```bash
npm install
node server.js
# Open http://localhost:3000
# Drop .mkv or .m4v files into ~/Movies/dropZone
```

## Dependencies

- `express` — HTTP server
- `chokidar` — File system watcher
- `uuid` — Unique video IDs
- VLC must be installed at `/Applications/VLC.app`
