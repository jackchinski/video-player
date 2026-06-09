// ─── State ──────────────────────────────────────────────────────────────────
let videos = [];
let currentVideoId = null;
let contextMenuVideoId = null;
let dragSrcId = null;

// ─── DOM Refs ───────────────────────────────────────────────────────────────
const videoListEl = document.getElementById('video-list');
const emptyStateEl = document.getElementById('empty-state');
const subtitleEl = document.getElementById('subtitle');
const nowPlayingEl = document.getElementById('now-playing');
const nowPlayingTitle = document.getElementById('now-playing-title');
const nowPlayingTime = document.getElementById('now-playing-time');
const nowPlayingProgress = document.getElementById('now-playing-progress');
const contextMenuEl = document.getElementById('context-menu');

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

function cleanFileName(name) {
  // Remove .mkv extension and clean up common patterns
  return name.replace(/\.mkv$/i, '');
}

function getProgressPercent(video) {
  if (video.duration <= 0) return 0;
  return Math.min(100, Math.round((video.currentTime / video.duration) * 100));
}

// ─── Rendering ──────────────────────────────────────────────────────────────
function renderVideoList() {
  if (videos.length === 0) {
    videoListEl.innerHTML = '';
    emptyStateEl.style.display = 'flex';
    subtitleEl.textContent = 'Waiting for videos...';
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
           draggable="true"
           ondragstart="onDragStart(event)"
           ondragover="onDragOver(event)"
           ondrop="onDrop(event)"
           ondragend="onDragEnd(event)"
           onclick="onVideoClick('${video.id}')"
           oncontextmenu="onContextMenu(event, '${video.id}')">
        <div class="drag-handle">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
            <circle cx="9" cy="6" r="1.5"></circle><circle cx="15" cy="6" r="1.5"></circle>
            <circle cx="9" cy="12" r="1.5"></circle><circle cx="15" cy="12" r="1.5"></circle>
            <circle cx="9" cy="18" r="1.5"></circle><circle cx="15" cy="18" r="1.5"></circle>
          </svg>
        </div>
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

// ─── Drag & Drop Reorder ────────────────────────────────────────────────────
function onDragStart(e) {
  dragSrcId = e.currentTarget.dataset.id;
  e.currentTarget.classList.add('is-dragging');
  e.dataTransfer.effectAllowed = 'move';
}

function onDragOver(e) {
  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';

  // Clear all drag-over classes
  document.querySelectorAll('.video-item').forEach(el => el.classList.remove('drag-over'));
  e.currentTarget.classList.add('drag-over');
}

function onDrop(e) {
  e.preventDefault();
  const targetId = e.currentTarget.dataset.id;

  document.querySelectorAll('.video-item').forEach(el => el.classList.remove('drag-over'));

  if (dragSrcId && dragSrcId !== targetId) {
    // Reorder: move dragSrcId before targetId
    const ids = videos.map(v => v.id);
    const srcIdx = ids.indexOf(dragSrcId);
    const tgtIdx = ids.indexOf(targetId);

    if (srcIdx !== -1 && tgtIdx !== -1) {
      ids.splice(srcIdx, 1);
      ids.splice(tgtIdx, 0, dragSrcId);
      api('POST', '/videos/reorder', { orderedIds: ids });
    }
  }
}

function onDragEnd(e) {
  dragSrcId = null;
  document.querySelectorAll('.video-item').forEach(el => {
    el.classList.remove('is-dragging', 'drag-over');
  });
}

// ─── Header Actions ─────────────────────────────────────────────────────────
document.getElementById('btn-scan').addEventListener('click', () => {
  api('POST', '/scan');
});

document.getElementById('btn-stop').addEventListener('click', () => {
  api('POST', '/vlc/stop');
});

document.getElementById('btn-next').addEventListener('click', () => {
  api('POST', '/vlc/next');
});

document.getElementById('btn-open-folder').addEventListener('click', () => {
  // Can't open Finder from browser, but we can tell the user
  alert('Open Finder and navigate to:\n~/Desktop/dropZone\n\nDrop your .mkv files there!');
});

// ─── SSE (Server-Sent Events) ───────────────────────────────────────────────
function connectSSE() {
  const evtSource = new EventSource('/api/events');

  evtSource.addEventListener('library', (e) => {
    const data = JSON.parse(e.data);
    videos = data.videos;
    currentVideoId = data.currentVideoId;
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
    // Reconnect after 3 seconds
    setTimeout(connectSSE, 3000);
  };
}

// ─── Init ───────────────────────────────────────────────────────────────────
connectSSE();

// Make drag functions globally accessible (used in inline handlers)
window.onDragStart = onDragStart;
window.onDragOver = onDragOver;
window.onDrop = onDrop;
window.onDragEnd = onDragEnd;
window.onVideoClick = onVideoClick;
window.onContextMenu = onContextMenu;
