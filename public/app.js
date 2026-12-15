// ─── State ──────────────────────────────────────────────────────────────────
let videos = [];
let currentVideoId = null;
let contextMenuVideoId = null;
let isWatchFolderMissing = false;
let currentWatchFolder = '';

// ─── DOM Refs ───────────────────────────────────────────────────────────────
const videoListEl = document.getElementById('video-list');
const emptyStateEl = document.getElementById('empty-state');
const folderMissingEl = document.getElementById('folder-missing-state');
const subtitleEl = document.getElementById('subtitle');
const nowPlayingEl = document.getElementById('now-playing');
const nowPlayingTitle = document.getElementById('now-playing-title');
const nowPlayingTime = document.getElementById('now-playing-time');
const nowPlayingProgress = document.getElementById('now-playing-progress');
const contextMenuEl = document.getElementById('context-menu');
const btnContinue = document.getElementById('btn-continue');
const continueEpisodeEl = document.getElementById('continue-episode');

// ─── Helpers ────────────────────────────────────────────────────────────────
function formatTime(seconds) {
  if (!seconds || seconds <= 0) return '0:00';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (h > 0) {
    return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  }
  return `${m}:${s.toString().padStart(2, '0')}`;
}

function timeAgo(dateStr) {
  if (!dateStr) return '';
  const diff = Date.now() - new Date(dateStr).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return 'yesterday';
  return `${days}d ago`;
}

// Find the best video to "Continue Watching"
// Priority: most recently played partial video, then first unwatched in queue
function getContinueVideo() {
  // First, look for partial videos — pick the one with the most recent lastPlayedAt
  const partials = videos
    .filter(v => v.status === 'partial' && !v.missing)
    .sort((a, b) => new Date(b.lastPlayedAt || 0) - new Date(a.lastPlayedAt || 0));
  if (partials.length > 0) return partials[0];

  // Otherwise, find the first unwatched video in queue order
  const firstUnwatched = videos.find(v => v.status === 'unwatched' && !v.missing);
  if (firstUnwatched) return firstUnwatched;

  return null;
}

function updateContinueButton() {
  const video = getContinueVideo();
  if (video) {
    btnContinue.classList.remove('disabled');
    continueEpisodeEl.textContent = cleanFileName(video.fileName);
    btnContinue.dataset.videoId = video.id;
  } else {
    btnContinue.classList.add('disabled');
    continueEpisodeEl.textContent = 'All caught up!';
    btnContinue.dataset.videoId = '';
  }
}

function cleanFileName(name) {
  // Remove video extension and clean up common patterns
  return name.replace(/\.(mkv|m4v)$/i, '');
}

function getProgressPercent(video) {
  if (video.duration <= 0) return 0;
  return Math.min(100, Math.round((video.currentTime / video.duration) * 100));
}

// ─── Rendering ──────────────────────────────────────────────────────────────
function renderVideoList() {
  // Folder missing state
  if (isWatchFolderMissing) {
    videoListEl.innerHTML = '';
    emptyStateEl.style.display = 'none';
    folderMissingEl.style.display = 'flex';
    subtitleEl.textContent = 'Watch folder missing';
    document.getElementById('missing-folder-path').textContent = currentWatchFolder;
    return;
  }

  folderMissingEl.style.display = 'none';
  document.getElementById('locate-results').style.display = 'none';
  document.getElementById('locate-results-list').innerHTML = '';

  if (videos.length === 0) {
    videoListEl.innerHTML = '';
    emptyStateEl.style.display = 'flex';
    subtitleEl.textContent = 'Waiting for videos...';
    // Update the welcome text dynamically based on actual folder path
    const folderName = currentWatchFolder.split('/').pop() || 'dropZone';
    const parentPath = currentWatchFolder.split('/').slice(0, -1).join('/');
    const shortParent = parentPath.replace(/^\/Users\/[^/]+/, '~');
    document.getElementById('folder-path').textContent = currentWatchFolder;
    document.querySelector('#empty-state h2').textContent = `Welcome to Video Queue`;
    document.querySelector('#empty-state > p').innerHTML = 
      `A <strong>${folderName}</strong> folder has been created at <strong>${shortParent}</strong>.<br>Drop your <code>.mkv</code> or <code>.m4v</code> video files in there to get started.`;
    return;
  }

  emptyStateEl.style.display = 'none';

  const unwatched = videos.filter(v => v.status === 'unwatched').length;
  const partial = videos.filter(v => v.status === 'partial').length;
  const watched = videos.filter(v => v.status === 'watched').length;

  const parts = [];
  if (unwatched > 0) parts.push(`${unwatched} unwatched`);
  if (partial > 0) parts.push(`${partial} in progress`);
  if (watched > 0) parts.push(`${watched} watched`);
  subtitleEl.textContent = `${videos.length} video${videos.length !== 1 ? 's' : ''} · ${parts.join(' · ')}`;

  updateContinueButton();

  videoListEl.innerHTML = videos.map((video, index) => {
    const isPlaying = video.id === currentVideoId;
    const pct = getProgressPercent(video);
    const circumference = 2 * Math.PI * 14;
    const dashOffset = circumference - (pct / 100) * circumference;

    let statusIcon = '';
    if (video.status === 'unwatched') {
      statusIcon = `
        <div class="status-indicator unwatched">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <polygon points="5 3 19 12 5 21 5 3"></polygon>
          </svg>
        </div>`;
    } else if (video.status === 'partial') {
      statusIcon = `
        <div class="status-indicator partial">
          <svg class="progress-ring" viewBox="0 0 36 36">
            <circle class="ring-bg" cx="18" cy="18" r="14"></circle>
            <circle class="ring-fill" cx="18" cy="18" r="14"
              stroke-dasharray="${circumference}"
              stroke-dashoffset="${dashOffset}"></circle>
          </svg>
          <span style="font-size:11px;font-weight:700;z-index:1">${pct}%</span>
        </div>`;
    } else {
      statusIcon = `
        <div class="status-indicator watched">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
            <polyline points="20 6 9 17 4 12"></polyline>
          </svg>
        </div>`;
    }

    let metaParts = [];
    if (video.status === 'partial' && video.duration > 0) {
      metaParts.push(`${formatTime(video.currentTime)} / ${formatTime(video.duration)}`);
    } else if (video.status === 'watched' && video.duration > 0) {
      metaParts.push(formatTime(video.duration));
    }
    if (video.lastPlayedAt) {
      metaParts.push(timeAgo(video.lastPlayedAt));
    } else {
      metaParts.push(`Added ${timeAgo(video.addedAt) || 'recently'}`);
    }
    if (video.missing) {
      metaParts = ['⚠ File missing'];
    }

    const progressBar = video.status === 'partial' && video.duration > 0
      ? `<div class="video-progress-bar"><div class="video-progress-fill" style="width:${pct}%"></div></div>`
      : '';

    return `
      <div class="video-item ${isPlaying ? 'is-playing' : ''} ${video.missing ? 'is-missing' : ''}"
           data-id="${video.id}"
           onclick="onVideoClick('${video.id}')"
           oncontextmenu="onContextMenu(event, '${video.id}')">
        <span class="video-index">${index + 1}</span>
        ${statusIcon}
        <div class="video-info">
          <div class="video-name" title="${video.fileName}">${cleanFileName(video.fileName)}</div>
          <div class="video-meta">
            ${metaParts.map((p, i) => i > 0 ? `<span class="dot"></span>${p}` : p).join('')}
          </div>
        </div>
        ${progressBar}
      </div>`;
  }).join('');
}

function updateNowPlaying(playbackData) {
  if (!currentVideoId) {
    nowPlayingEl.style.display = 'none';
    return;
  }

  const video = videos.find(v => v.id === currentVideoId);
  if (!video) {
    nowPlayingEl.style.display = 'none';
    return;
  }

  nowPlayingEl.style.display = 'block';
  nowPlayingTitle.textContent = cleanFileName(video.fileName);

  if (playbackData) {
    nowPlayingTime.textContent = `${formatTime(playbackData.currentTime)} / ${formatTime(playbackData.duration)}`;
    const pct = playbackData.duration > 0
      ? (playbackData.currentTime / playbackData.duration) * 100
      : 0;
    nowPlayingProgress.style.width = `${pct}%`;
  } else {
    nowPlayingTime.textContent = video.duration > 0
      ? `${formatTime(video.currentTime)} / ${formatTime(video.duration)}`
      : 'Starting...';
    nowPlayingProgress.style.width = '0%';
  }
}

// ─── API Calls ──────────────────────────────────────────────────────────────
async function api(method, path, body) {
  const opts = {
    method,
    headers: { 'Content-Type': 'application/json' },
  };
  if (body) opts.body = JSON.stringify(body);
  const res = await fetch(`/api${path}`, opts);
  return res.json();
}

// ─── Event Handlers ─────────────────────────────────────────────────────────
function onVideoClick(id) {
  const video = videos.find(v => v.id === id);
  if (!video || video.missing) return;
  api('POST', `/videos/${id}/play`);
}

function onContextMenu(e, id) {
  e.preventDefault();
  e.stopPropagation();
  contextMenuVideoId = id;

  const video = videos.find(v => v.id === id);
  if (!video) return;

  // Position menu
  const x = Math.min(e.clientX, window.innerWidth - 200);
  const y = Math.min(e.clientY, window.innerHeight - 200);
  contextMenuEl.style.left = `${x}px`;
  contextMenuEl.style.top = `${y}px`;
  contextMenuEl.style.display = 'block';
}

function hideContextMenu() {
  contextMenuEl.style.display = 'none';
  contextMenuVideoId = null;
}

document.addEventListener('click', hideContextMenu);
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') hideContextMenu();
});

// Context menu actions
contextMenuEl.querySelectorAll('.context-item').forEach(btn => {
  btn.addEventListener('click', async (e) => {
    e.stopPropagation();
    const action = btn.dataset.action;
    if (!contextMenuVideoId) return;

    switch (action) {
      case 'play':
        api('POST', `/videos/${contextMenuVideoId}/play`);
        break;
      case 'reset':
        api('POST', `/videos/${contextMenuVideoId}/reset`);
        break;
      case 'watched':
        api('POST', `/videos/${contextMenuVideoId}/watched`);
        break;
      case 'remove':
        api('DELETE', `/videos/${contextMenuVideoId}`);
        break;
    }
    hideContextMenu();
  });
});

// ─── Header Actions ─────────────────────────────────────────────────────────
document.getElementById('btn-scan').addEventListener('click', () => {
  api('POST', '/scan');
});

document.getElementById('btn-header-open-folder').addEventListener('click', () => {
  api('POST', '/open-folder');
});

// ─── Quit (stop server) ─────────────────────────────────────────────────────
let serverStopped = false;
const quitDialog = document.getElementById('quit-dialog');

document.getElementById('btn-quit').addEventListener('click', () => {
  quitDialog.returnValue = '';
  quitDialog.showModal();
});

// Clicking the backdrop closes the dialog
quitDialog.addEventListener('click', (e) => {
  if (e.target === quitDialog) quitDialog.close('cancel');
});

quitDialog.addEventListener('close', async () => {
  if (quitDialog.returnValue !== 'confirm') return;
  serverStopped = true;
  try {
    await api('POST', '/shutdown');
  } catch {
    // Server may drop the connection while exiting — that's fine
  }
  document.getElementById('stopped-screen').hidden = false;
  document.title = 'Video Queue (stopped)';
});

document.getElementById('btn-stop').addEventListener('click', () => {
  api('POST', '/vlc/stop');
});

document.getElementById('btn-next').addEventListener('click', () => {
  api('POST', '/vlc/next');
});

btnContinue.addEventListener('click', () => {
  const videoId = btnContinue.dataset.videoId;
  if (videoId) {
    api('POST', `/videos/${videoId}/play`);
  }
});

document.getElementById('btn-open-folder').addEventListener('click', () => {
  api('POST', '/open-folder');
});

// ─── Folder Missing Actions ─────────────────────────────────────────────────
document.getElementById('btn-locate-folder').addEventListener('click', async () => {
  const btn = document.getElementById('btn-locate-folder');
  btn.textContent = 'Searching...';
  btn.disabled = true;

  try {
    const result = await api('POST', '/locate-folder');
    const resultsEl = document.getElementById('locate-results');
    const listEl = document.getElementById('locate-results-list');

    if (result.folders && result.folders.length > 0) {
      resultsEl.style.display = 'block';
      listEl.innerHTML = result.folders.map(folder => `
        <button class="locate-result-item" onclick="selectFolder('${folder.replace(/'/g, "\\'")}')"
                title="${folder}">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path>
          </svg>
          <span>${folder}</span>
        </button>
      `).join('');
    } else {
      resultsEl.style.display = 'block';
      listEl.innerHTML = '<p class="no-results">No folders found. Try choosing a new folder instead.</p>';
    }
  } catch (e) {
    console.error('Locate failed:', e);
  } finally {
    btn.innerHTML = `
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <circle cx="11" cy="11" r="8"></circle>
        <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
      </svg>
      Locate Folder`;
    btn.disabled = false;
  }
});

document.getElementById('btn-choose-folder').addEventListener('click', async () => {
  const btn = document.getElementById('btn-choose-folder');
  btn.textContent = 'Opening...';
  btn.disabled = true;

  try {
    const result = await api('POST', '/choose-folder');
    if (result.success && result.folder) {
      await api('POST', '/set-folder', { folder: result.folder, createDropZone: true });
    }
  } catch (e) {
    console.error('Choose folder failed:', e);
  } finally {
    btn.innerHTML = `
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path>
        <line x1="12" y1="11" x2="12" y2="17"></line>
        <line x1="9" y1="14" x2="15" y2="14"></line>
      </svg>
      Choose New Folder`;
    btn.disabled = false;
  }
});

async function selectFolder(folderPath) {
  await api('POST', '/set-folder', { folder: folderPath });
}
window.selectFolder = selectFolder;

// ─── SSE (Server-Sent Events) ───────────────────────────────────────────────
function connectSSE() {
  const evtSource = new EventSource('/api/events');

  evtSource.addEventListener('library', (e) => {
    const data = JSON.parse(e.data);
    videos = data.videos;
    currentVideoId = data.currentVideoId;
    currentWatchFolder = data.watchFolder || '';
    isWatchFolderMissing = data.watchFolderExists === false;
    renderVideoList();
    updateNowPlaying();
  });

  evtSource.addEventListener('playback', (e) => {
    const data = JSON.parse(e.data);
    currentVideoId = data.videoId;
    updateNowPlaying(data);

    // Update the video in our local state
    const video = videos.find(v => v.id === data.videoId);
    if (video) {
      video.currentTime = data.currentTime;
      video.duration = data.duration;
      if (data.currentTime > 0 && data.duration > 0) {
        video.status = (data.currentTime / data.duration) >= 0.95 ? 'watched' : 'partial';
      }

      // Targeted DOM update — only update the specific video row, not full re-render
      const row = document.querySelector(`.video-item[data-id="${data.videoId}"]`);
      if (row) {
        const pct = getProgressPercent(video);
        const circumference = 2 * Math.PI * 14;
        const dashOffset = circumference - (pct / 100) * circumference;

        // Update progress ring
        const ringFill = row.querySelector('.ring-fill');
        if (ringFill) {
          ringFill.setAttribute('stroke-dashoffset', dashOffset);
        }
        const pctLabel = row.querySelector('.status-indicator span');
        if (pctLabel) {
          pctLabel.textContent = `${pct}%`;
        }

        // Update meta text
        const metaEl = row.querySelector('.video-meta');
        if (metaEl && video.duration > 0) {
          metaEl.innerHTML = `${formatTime(video.currentTime)} / ${formatTime(video.duration)}`;
        }

        // Update progress bar
        let progressBar = row.querySelector('.video-progress-bar');
        if (video.status === 'partial' && video.duration > 0) {
          if (!progressBar) {
            progressBar = document.createElement('div');
            progressBar.className = 'video-progress-bar';
            progressBar.innerHTML = `<div class="video-progress-fill" style="width:${pct}%"></div>`;
            row.appendChild(progressBar);
          } else {
            const fill = progressBar.querySelector('.video-progress-fill');
            if (fill) fill.style.width = `${pct}%`;
          }
        }

        // Add is-playing class if not already there
        if (!row.classList.contains('is-playing')) {
          // Remove is-playing from all others first
          document.querySelectorAll('.video-item.is-playing').forEach(el => el.classList.remove('is-playing'));
          row.classList.add('is-playing');
        }
      }
    }
  });

  evtSource.addEventListener('queue-complete', () => {
    currentVideoId = null;
    updateNowPlaying();
    renderVideoList();
  });

  evtSource.onerror = () => {
    evtSource.close();
    if (serverStopped) return; // intentionally shut down — don't reconnect
    // Reconnect after 3 seconds
    setTimeout(connectSSE, 3000);
  };
}

// ─── Init ───────────────────────────────────────────────────────────────────
connectSSE();

// Make event functions globally accessible (used in inline handlers)
window.onVideoClick = onVideoClick;
window.onContextMenu = onContextMenu;
