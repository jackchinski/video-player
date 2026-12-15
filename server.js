const express = require('express');
const path = require('path');
const fs = require('fs');
const { spawn, execSync } = require('child_process');
const http = require('http');
const chokidar = require('chokidar');
const { v4: uuidv4 } = require('uuid');

// ─── Config ─────────────────────────────────────────────────────────────────
const PORT = 3000;
const VLC_HTTP_PORT = 9090;
const VLC_HTTP_PASSWORD = 'vlcremote';
const VLC_PATH = '/Applications/VLC.app/Contents/MacOS/VLC';
// ~/Movies is used instead of ~/Desktop because macOS privacy protection (TCC)
// blocks the .app launcher from reading Desktop/Documents/Downloads.
const DEFAULT_WATCH_FOLDER = path.join(require('os').homedir(), 'Movies', 'dropZone');
const CONFIG_FILE = path.join(__dirname, 'config.json');
const LIBRARY_FILE = path.join(__dirname, 'library.json');
const POLL_INTERVAL_MS = 2000;

// ─── State ──────────────────────────────────────────────────────────────────
let library = []; // Array of video objects
let vlcProcess = null;
let vlcPolling = null;
let currentVideoId = null;
let sseClients = [];
let vlcGeneration = 0;  // Tracks which VLC instance we're on (prevents exit handler races)
let pollCount = 0;      // Throttle library saves
let vlcHasPlayed = false; // True once VLC has reported 'playing' state at least once
let stoppedPollCount = 0; // Consecutive polls where VLC reported 'stopped'
let vlcIsFullscreen = true; // Last known VLC fullscreen state (carried over to the next episode)
let watchFolder = DEFAULT_WATCH_FOLDER;
let folderWatcher = null; // chokidar watcher instance

// ─── Config Persistence ─────────────────────────────────────────────────────
function loadConfig() {
  try {
    if (fs.existsSync(CONFIG_FILE)) {
      const config = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf-8'));
      if (config.watchFolder) {
        watchFolder = config.watchFolder;
      }
    }
  } catch (e) {
    console.error('Failed to load config:', e.message);
  }
}

function saveConfig() {
  try {
    fs.writeFileSync(CONFIG_FILE, JSON.stringify({ watchFolder }, null, 2));
  } catch (e) {
    console.error('Failed to save config:', e.message);
  }
}

// ─── Library Persistence ────────────────────────────────────────────────────
function loadLibrary() {
  try {
    if (fs.existsSync(LIBRARY_FILE)) {
      library = JSON.parse(fs.readFileSync(LIBRARY_FILE, 'utf-8'));
      library.sort((a, b) => naturalCompare(a.fileName, b.fileName));
    }
  } catch (e) {
    console.error('Failed to load library:', e.message);
    library = [];
  }
}

function saveLibrary() {
  try {
    fs.writeFileSync(LIBRARY_FILE, JSON.stringify(library, null, 2));
  } catch (e) {
    console.error('Failed to save library:', e.message);
  }
}

function findVideoByPath(filePath) {
  return library.find(v => v.filePath === filePath);
}

function findVideoById(id) {
  return library.find(v => v.id === id);
}

// ─── Broadcast SSE ──────────────────────────────────────────────────────────
function broadcast(event, data) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  sseClients = sseClients.filter(res => {
    try {
      res.write(msg);
      return true;
    } catch {
      return false;
    }
  });
}

function broadcastFullState() {
  broadcast('library', {
    videos: library,
    currentVideoId,
    watchFolder,
    watchFolderExists: watchFolderExists(),
  });
}

// ─── Watch Folder ───────────────────────────────────────────────────────────
function ensureWatchFolder() {
  if (!fs.existsSync(watchFolder)) {
    fs.mkdirSync(watchFolder, { recursive: true });
    console.log(`Created watch folder: ${watchFolder}`);
  }
}

function watchFolderExists() {
  return fs.existsSync(watchFolder);
}

const VIDEO_EXTENSIONS = ['.mkv', '.m4v'];

function isVideoFile(filePath) {
  return VIDEO_EXTENSIONS.includes(path.extname(filePath).toLowerCase());
}

// Natural sort: "Episode 2" before "Episode 10"
function naturalCompare(a, b) {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

function scanFolder() {
  if (!watchFolderExists()) return;

  let files;
  try {
    files = fs.readdirSync(watchFolder).filter(f => isVideoFile(f)).sort(naturalCompare);
  } catch (e) {
    console.error(`Cannot read watch folder: ${e.message}`);
    return;
  }
  let added = 0;
  for (const file of files) {
    const fullPath = path.join(watchFolder, file);
    if (!findVideoByPath(fullPath)) {
      library.push({
        id: uuidv4(),
        filePath: fullPath,
        fileName: file,
        status: 'unwatched',
        currentTime: 0,
        duration: 0,
        addedAt: new Date().toISOString(),
        lastPlayedAt: null,
        missing: false,
      });
      added++;
    }
  }

  // Drop entries whose files no longer exist (deleted by the user).
  // Safe because we returned early above if the watch folder itself is gone.
  const before = library.length;
  library = library.filter(video => {
    if (fs.existsSync(video.filePath)) {
      video.missing = false;
      return true;
    }
    if (video.id === currentVideoId) currentVideoId = null;
    return false;
  });
  const removed = before - library.length;

  if (added > 0 || removed > 0) {
    library.sort((a, b) => naturalCompare(a.fileName, b.fileName));
    saveLibrary();
    broadcastFullState();
    console.log(`Scanned folder: added ${added}, removed ${removed} video(s)`);
  }
}

function stopWatcher() {
  if (folderWatcher) {
    folderWatcher.close();
    folderWatcher = null;
  }
}

function startWatcher() {
  stopWatcher();

  // First run: no config file exists yet → create folder and save config
  if (!fs.existsSync(CONFIG_FILE)) {
    ensureWatchFolder();
    saveConfig();
  }

  // If the configured folder doesn't exist, don't silently recreate it.
  // The frontend will show a "folder missing" state with relocate options.
  if (!watchFolderExists()) {
    console.log(`Watch folder missing: ${watchFolder}`);
    console.log('  Waiting for user to locate or choose a new folder...');
    return;
  }

  scanFolder();

  try {
    folderWatcher = chokidar.watch(watchFolder, {
      ignored: /(^|[\/\\])\.\./, // ignore dotfiles
      persistent: true,
      ignoreInitial: true,
      awaitWriteFinish: {
        stabilityThreshold: 2000,
        pollInterval: 500,
      },
    });
  } catch (e) {
    console.error(`Cannot watch folder: ${e.message}`);
    return;
  }

  folderWatcher.on('add', filePath => {
    if (!isVideoFile(filePath)) return;
    if (findVideoByPath(filePath)) return;

    console.log(`New video detected: ${path.basename(filePath)}`);
    library.push({
      id: uuidv4(),
      filePath,
      fileName: path.basename(filePath),
      status: 'unwatched',
      currentTime: 0,
      duration: 0,
      addedAt: new Date().toISOString(),
      lastPlayedAt: null,
      missing: false,
    });
    library.sort((a, b) => naturalCompare(a.fileName, b.fileName));
    saveLibrary();
    broadcastFullState();
  });

  folderWatcher.on('unlink', filePath => {
    const video = findVideoByPath(filePath);
    if (video) {
      library = library.filter(v => v !== video);
      if (currentVideoId === video.id) currentVideoId = null;
      saveLibrary();
      broadcastFullState();
      console.log(`Video file removed: ${video.fileName}`);
    }
  });

  console.log(`Watching folder: ${watchFolder}`);
}

// ─── VLC Control ────────────────────────────────────────────────────────────
function vlcHttpRequest(path) {
  return new Promise((resolve, reject) => {
    const options = {
      hostname: '127.0.0.1',
      port: VLC_HTTP_PORT,
      path,
      auth: `:${VLC_HTTP_PASSWORD}`,
      timeout: 2000,
    };

    const req = http.get(options, res => {
      let data = '';
      res.on('data', chunk => (data += chunk));
      res.on('end', () => {
        try {
          resolve(JSON.parse(data));
        } catch {
          resolve(null);
        }
      });
    });

    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('VLC HTTP request timed out'));
    });
  });
}

// VLC's status.json reports fullscreen as a boolean or 0/1 depending on version
function parseVlcFullscreen(value) {
  return value === true || value === 1 || value === '1' || value === 'true';
}

async function pollVlcStatus() {
  if (!currentVideoId) return;

  // Capture generation at start of poll — if it changes mid-poll, discard results
  const pollGeneration = vlcGeneration;

  try {
    const status = await vlcHttpRequest('/requests/status.json');
    if (!status) return;

    // If generation changed while we were waiting for HTTP response, ignore this poll
    if (pollGeneration !== vlcGeneration) {
      console.log(`  Ignoring stale poll result (gen ${pollGeneration}, current ${vlcGeneration})`);
      return;
    }

    const video = findVideoById(currentVideoId);
    if (!video) return;

    const position = Math.floor(status.time || 0);
    const duration = Math.floor(status.length || 0);

    // Track that VLC has actually started playing
    if (status.state === 'playing' || status.state === 'paused') {
      vlcHasPlayed = true;
      stoppedPollCount = 0;
      // Remember fullscreen state only while actively playing — VLC may drop out of
      // fullscreen once it stops, which would wrongly disable fullscreen for the next episode.
      vlcIsFullscreen = parseVlcFullscreen(status.fullscreen);
    }

    // ── Handle VLC 'stopped' state ──────────────────────────────────────────
    // VLC reports 'stopped' for BOTH "video ended naturally" and "user closed window".
    // We differentiate by checking where we were in the video (last known position).
    // Also handle case where vlcHasPlayed was never set (user skipped to end before first poll).
    if (status.state === 'stopped') {
      stoppedPollCount++;
    }

    const shouldHandleStopped = status.state === 'stopped' && (
      vlcHasPlayed ||          // Normal case: we saw 'playing' before
      stoppedPollCount >= 3    // Fallback: stuck in 'stopped' for 6+ seconds
    );

    if (shouldHandleStopped) {
      const lastPos = video.currentTime; // Last position from previous poll
      const lastDur = video.duration;

      // Was the video near the end? (≥90% watched OR within last 30s)
      const nearEnd = lastDur > 0 && (
        lastPos >= lastDur - 30 ||
        (lastPos / lastDur) >= 0.90
      );

      if (nearEnd) {
        // Video ended naturally → mark watched, auto-play next
        console.log(`Video ended naturally (was at ${lastPos}s / ${lastDur}s) → playing next`);
        video.status = 'watched';
        video.currentTime = 0;
        video.lastPlayedAt = new Date().toISOString();
        const finishedId = currentVideoId;
        saveLibrary();
        broadcastFullState();
        stopPolling();
        currentVideoId = null;
        vlcHasPlayed = false;
        setTimeout(() => playNext(finishedId), 1000);
      } else {
        // User closed VLC window → save progress as partial
        console.log(`VLC stopped (user closed window) — saving progress at ${lastPos}s`);
        if (lastPos > 0) {
          video.status = 'partial';
        }
        video.lastPlayedAt = new Date().toISOString();
        saveLibrary();
        broadcastFullState();
        stopPolling();
        currentVideoId = null;
        vlcHasPlayed = false;
      }
      return;
    }

    // ── Update position from live playback ──────────────────────────────────
    // Cap position at duration to handle arrow-key skip overshooting
    if (duration > 0 && position > duration) {
      video.currentTime = duration;
    } else {
      video.currentTime = position;
    }
    if (duration > 0) video.duration = duration;

    // Check if video is at the very end while still "playing" (catches it before 'stopped')
    if (duration > 0 && position >= duration - 2) {
      video.status = 'watched';
      video.currentTime = 0;
      video.lastPlayedAt = new Date().toISOString();
      const finishedId = currentVideoId;
      saveLibrary();
      broadcastFullState();
      stopPolling();
      currentVideoId = null;

      // Auto-play next in sequence
      setTimeout(() => playNext(finishedId), 1000);
      return;
    }

    // Update status
    if (position > 0 && duration > 0) {
      const pct = position / duration;
      video.status = pct >= 0.95 ? 'watched' : 'partial';
    }

    video.lastPlayedAt = new Date().toISOString();

    // Only save to disk periodically (every ~20s) to avoid excessive I/O
    pollCount++;
    if (pollCount % 10 === 0) {
      saveLibrary();
    }

    // Send lightweight playback update (frontend won't re-render the full list)
    broadcast('playback', {
      videoId: currentVideoId,
      currentTime: position,
      duration,
      state: status.state,
    });
  } catch {
    // VLC might not be ready yet or was closed
  }
}

function startPolling() {
  stopPolling();
  vlcPolling = setInterval(pollVlcStatus, POLL_INTERVAL_MS);
}

function stopPolling() {
  if (vlcPolling) {
    clearInterval(vlcPolling);
    vlcPolling = null;
  }
}

function launchVlc(filePath, startTime = 0, fullscreen = true) {
  // Kill existing VLC process if any
  killVlc();

  // Increment generation so old exit handlers know to ignore themselves
  vlcGeneration++;
  const myGeneration = vlcGeneration;
  pollCount = 0;
  vlcHasPlayed = false;
  stoppedPollCount = 0;
  vlcIsFullscreen = fullscreen;

  const args = [
    filePath,
    fullscreen ? '--fullscreen' : '--no-fullscreen',
    '--extraintf', 'http',
    '--http-password', VLC_HTTP_PASSWORD,
    '--http-port', String(VLC_HTTP_PORT),
    '--no-video-title-show',
  ];

  if (startTime > 0) {
    args.push('--start-time', String(Math.floor(startTime)));
  }

  console.log(`Launching VLC [gen ${myGeneration}]: ${path.basename(filePath)} @ ${startTime}s`);

  vlcProcess = spawn(VLC_PATH, args, {
    detached: true,
    stdio: 'ignore',
  });

  vlcProcess.on('error', err => {
    console.error('VLC launch error:', err.message);
    // Only handle if this is still the current generation
    if (myGeneration === vlcGeneration) {
      currentVideoId = null;
      broadcastFullState();
    }
  });

  vlcProcess.on('exit', (code) => {
    console.log(`VLC [gen ${myGeneration}] exited with code ${code}`);

    // CRITICAL: Only handle exit if this is still the current VLC instance.
    // If a new VLC was spawned, myGeneration will be stale — skip cleanup.
    if (myGeneration !== vlcGeneration) {
      console.log(`  Ignoring exit for old generation ${myGeneration} (current: ${vlcGeneration})`);
      return;
    }

    stopPolling();

    // Save final state — user closed VLC, so mark as partial if they had progress
    if (currentVideoId) {
      const video = findVideoById(currentVideoId);
      if (video && video.status !== 'watched') {
        if (video.currentTime > 0) {
          video.status = 'partial';
        }
        saveLibrary();
      }
      currentVideoId = null;
      broadcastFullState();
    }

    vlcProcess = null;
  });

  // Wait for old VLC to fully die and new VLC HTTP interface to be ready.
  // 5 seconds gives enough time for port 9090 to be released and rebound.
  setTimeout(startPolling, 5000);
}

function killVlc() {
  stopPolling();
  if (vlcProcess) {
    try {
      // Use SIGKILL for reliable termination on macOS.
      // SIGTERM often just closes VLC's video window without quitting the process,
      // leaving the HTTP interface alive on port 9090 and causing port conflicts.
      vlcProcess.kill('SIGKILL');
    } catch {}
    vlcProcess = null;
  }
  // Also kill any orphaned VLC processes that might hold port 9090
  try {
    execSync('pkill -9 -f "VLC.*--http-port 9090"', { stdio: 'ignore' });
  } catch {
    // No orphaned VLC processes, that's fine
  }
}

function playVideo(id, { fullscreen = true } = {}) {
  const video = findVideoById(id);
  if (!video) return { error: 'Video not found' };
  if (video.missing) return { error: 'Video file is missing' };
  if (!fs.existsSync(video.filePath)) {
    video.missing = true;
    saveLibrary();
    return { error: 'Video file not found on disk' };
  }

  currentVideoId = id;
  video.lastPlayedAt = new Date().toISOString();

  const startTime = video.status === 'partial' ? video.currentTime : 0;
  launchVlc(video.filePath, startTime, fullscreen);
  saveLibrary();
  broadcastFullState();

  return { success: true, startTime };
}

function playNext(finishedVideoId, fullscreen = vlcIsFullscreen) {
  // Find the video that just finished and play the next one in queue order
  let nextIndex = -1;

  if (finishedVideoId) {
    const finishedIndex = library.findIndex(v => v.id === finishedVideoId);
    if (finishedIndex !== -1) {
      nextIndex = finishedIndex + 1;
    }
  }

  // If we couldn't determine position (e.g. "Next" button with no context),
  // fall back to first unwatched/partial video
  if (nextIndex === -1 || nextIndex >= library.length) {
    const fallback = library.findIndex(v => !v.missing && (v.status === 'unwatched' || v.status === 'partial'));
    if (fallback !== -1) {
      nextIndex = fallback;
    } else {
      console.log('Queue complete — no more videos to play');
      broadcast('queue-complete', {});
      return;
    }
  }

  const next = library[nextIndex];
  if (next && !next.missing) {
    console.log(`Auto-playing next: ${next.fileName} (fullscreen: ${fullscreen})`);
    playVideo(next.id, { fullscreen });
  } else {
    console.log('Queue complete — no more videos to play');
    broadcast('queue-complete', {});
  }
}

// ─── Express App ────────────────────────────────────────────────────────────
const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// --- API Routes ---

// Get all videos
app.get('/api/videos', (req, res) => {
  res.json({ videos: library, currentVideoId });
});

// Remove a video from library
app.delete('/api/videos/:id', (req, res) => {
  const idx = library.findIndex(v => v.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Not found' });

  if (currentVideoId === req.params.id) {
    killVlc();
    currentVideoId = null;
  }

  library.splice(idx, 1);
  saveLibrary();
  broadcastFullState();
  res.json({ success: true });
});

// Play a video
app.post('/api/videos/:id/play', (req, res) => {
  const result = playVideo(req.params.id);
  if (result.error) return res.status(400).json(result);
  res.json(result);
});

// Reset watch progress
app.post('/api/videos/:id/reset', (req, res) => {
  const video = findVideoById(req.params.id);
  if (!video) return res.status(404).json({ error: 'Not found' });

  video.status = 'unwatched';
  video.currentTime = 0;
  video.duration = 0;
  video.lastPlayedAt = null;
  saveLibrary();
  broadcastFullState();
  res.json({ success: true });
});

// Mark as watched
app.post('/api/videos/:id/watched', (req, res) => {
  const video = findVideoById(req.params.id);
  if (!video) return res.status(404).json({ error: 'Not found' });

  video.status = 'watched';
  video.currentTime = 0;
  video.lastPlayedAt = new Date().toISOString();
  saveLibrary();
  broadcastFullState();
  res.json({ success: true });
});

// Stop VLC
app.post('/api/vlc/stop', (req, res) => {
  killVlc();
  if (currentVideoId) {
    const video = findVideoById(currentVideoId);
    if (video && video.currentTime > 0) video.status = 'partial';
    saveLibrary();
    currentVideoId = null;
    broadcastFullState();
  }
  res.json({ success: true });
});

// Play next
app.post('/api/vlc/next', async (req, res) => {
  // Grab VLC's current fullscreen state right before killing it (falls back to last polled value)
  if (currentVideoId) {
    try {
      const status = await vlcHttpRequest('/requests/status.json');
      if (status && (status.state === 'playing' || status.state === 'paused')) {
        vlcIsFullscreen = parseVlcFullscreen(status.fullscreen);
      }
    } catch {}
  }
  killVlc();
  const finishedId = currentVideoId;
  if (currentVideoId) {
    const video = findVideoById(currentVideoId);
    if (video && video.currentTime > 0) video.status = 'partial';
    saveLibrary();
    currentVideoId = null;
  }
  playNext(finishedId);
  res.json({ success: true });
});

// Open watch folder in Finder
app.post('/api/open-folder', (req, res) => {
  try {
    execSync(`open "${watchFolder}"`);
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: 'Failed to open folder' });
  }
});

// Locate moved dropZone folder using Spotlight
app.post('/api/locate-folder', (req, res) => {
  try {
    // Use mdfind (Spotlight) to search for folders named "dropZone"
    const folderName = path.basename(watchFolder);
    const results = execSync(
      `mdfind "kMDItemFSName == '${folderName}' && kMDItemContentType == 'public.folder'"`,
      { encoding: 'utf-8', timeout: 10000 }
    ).trim();

    const folders = results
      .split('\n')
      .filter(p => p.length > 0 && fs.existsSync(p))
      // Exclude the current configured path if it doesn't exist
      .filter(p => p !== watchFolder || fs.existsSync(p));

    res.json({ success: true, folders });
  } catch (e) {
    res.json({ success: true, folders: [] });
  }
});

// Open native macOS folder picker
app.post('/api/choose-folder', (req, res) => {
  try {
    const result = execSync(
      `osascript -e 'POSIX path of (choose folder with prompt "Choose where to create your dropZone folder")'`,
      { encoding: 'utf-8', timeout: 60000 }
    ).trim();

    // osascript returns path with trailing slash, remove it
    const chosenPath = result.replace(/\/$/, '');

    if (chosenPath && fs.existsSync(chosenPath)) {
      res.json({ success: true, folder: chosenPath });
    } else {
      res.status(400).json({ error: 'Invalid folder selected' });
    }
  } catch (e) {
    // User cancelled the dialog
    res.json({ success: false, cancelled: true });
  }
});

// Set watch folder to a new path
app.post('/api/set-folder', (req, res) => {
  const { folder, createDropZone } = req.body;
  if (!folder) return res.status(400).json({ error: 'No folder specified' });

  // If createDropZone is true, create a dropZone subfolder inside the chosen path
  if (createDropZone) {
    watchFolder = path.join(folder, 'dropZone');
  } else {
    watchFolder = folder;
  }

  saveConfig();

  // Ensure it exists
  ensureWatchFolder();

  // Preserve watch progress for videos with matching filenames.
  // Build a lookup of existing progress by filename so we can restore it
  // after scanning the new folder.
  const progressByName = {};
  for (const video of library) {
    progressByName[video.fileName] = {
      status: video.status,
      currentTime: video.currentTime,
      duration: video.duration,
      lastPlayedAt: video.lastPlayedAt,
    };
  }

  // Re-scan from new folder
  library = [];
  startWatcher();

  // Restore any matching progress
  let restored = 0;
  for (const video of library) {
    const prev = progressByName[video.fileName];
    if (prev) {
      video.status = prev.status;
      video.currentTime = prev.currentTime;
      video.duration = prev.duration;
      video.lastPlayedAt = prev.lastPlayedAt;
      restored++;
    }
  }

  if (restored > 0) {
    console.log(`  Restored watch progress for ${restored} video(s)`);
  }

  saveLibrary();
  broadcastFullState();

  console.log(`Watch folder changed to: ${watchFolder}`);
  res.json({ success: true, watchFolder });
});

// Force re-scan
app.post('/api/scan', (req, res) => {
  scanFolder();
  res.json({ success: true, count: library.length });
});

// Shut down the server (used by the "Quit" button in the UI)
app.post('/api/shutdown', (req, res) => {
  console.log('Shutdown requested from UI');
  killVlc();
  if (currentVideoId) {
    const video = findVideoById(currentVideoId);
    if (video && video.currentTime > 0 && video.status !== 'watched') video.status = 'partial';
    currentVideoId = null;
  }
  saveLibrary();
  stopWatcher();

  // Remove the launcher's PID file so the next launch starts fresh
  try { fs.unlinkSync(path.join(__dirname, '.server.pid')); } catch {}

  // Close SSE streams and exit once the response has been flushed
  res.on('finish', () => {
    for (const client of sseClients) client.end();
    setTimeout(() => process.exit(0), 100);
  });
  res.json({ success: true });
});

// SSE endpoint
app.get('/api/events', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');

  // Send initial state
  const initData = {
    videos: library,
    currentVideoId,
    watchFolder,
    watchFolderExists: watchFolderExists(),
  };
  const initMsg = `event: library\ndata: ${JSON.stringify(initData)}\n\n`;
  res.write(initMsg);

  sseClients.push(res);

  req.on('close', () => {
    sseClients = sseClients.filter(c => c !== res);
  });
});

// ─── Start ──────────────────────────────────────────────────────────────────
loadConfig();
loadLibrary();
startWatcher();

app.listen(PORT, () => {
  console.log(`\n  🎬 Video Queue Manager running at http://localhost:${PORT}`);
  console.log(`  📁 Watching folder: ${watchFolder}\n`);
});

// Graceful shutdown
process.on('SIGINT', () => {
  console.log('\nShutting down...');
  killVlc();
  saveLibrary();
  process.exit(0);
});

process.on('SIGTERM', () => {
  killVlc();
  saveLibrary();
  process.exit(0);
});
