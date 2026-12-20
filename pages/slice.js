import { formatClock, getState, sliceBounds } from '../lib/state.js';

const player = document.getElementById('player');
const bowl = document.getElementById('bowl');
const finish = document.getElementById('finish');
const seek = document.getElementById('slice-seek');
const elapsed = document.getElementById('slice-elapsed');
const length = document.getElementById('slice-length');
const liveButton = document.getElementById('slice-live');
const blank = document.getElementById('slice-blank');

const id = new URLSearchParams(location.search).get('v') || '';
let sliceStart = 0;
let sliceEnd = 0;
let dragging = false;

bowl?.addEventListener('click', () => {
  location.assign(chrome.runtime.getURL('pages/snacking.html'));
});

let armed = false;
let timer = 0;
finish?.addEventListener('click', () => {
  if (!armed) {
    armed = true;
    finish.textContent = 'empty the bowl?';
    finish.classList.add('is-armed');
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      armed = false;
      finish.textContent = 'finish snacking';
      finish.classList.remove('is-armed');
    }, 2500);
    return;
  }
  chrome.runtime.sendMessage({ type: 'SNAXX_FINISH' });
});

function sliceLength() {
  return Math.max(1, sliceEnd - sliceStart);
}

function paint(current) {
  const offset = Math.min(sliceLength(), Math.max(0, current - sliceStart));
  if (elapsed) elapsed.textContent = formatClock(offset);
  if (length) length.textContent = formatClock(sliceLength());
  if (seek && !dragging) seek.value = String(Math.round((offset / sliceLength()) * 1000));
}

function tell(message) {
  player?.contentWindow?.postMessage(message, 'https://www.youtube.com');
}

seek?.addEventListener('pointerdown', () => {
  dragging = true;
});
seek?.addEventListener('pointerup', () => {
  dragging = false;
});
seek?.addEventListener('input', () => {
  const offset = (Number(seek.value) / 1000) * sliceLength();
  paint(sliceStart + offset);
  tell({ type: 'SNAXX_SLICE_SEEK', seconds: sliceStart + offset });
});

liveButton?.addEventListener('click', () => {
  tell({ type: 'SNAXX_GO_LIVE' });
});

let lockingLive = false;

async function lockLiveWindow(edge) {
  if (lockingLive || sliceEnd > sliceStart) return;
  const start = Math.round(Number(edge));
  if (!Number.isFinite(start) || start < 1) return;
  lockingLive = true;
  try {
    const result = await chrome.runtime.sendMessage({
      type: 'SNAXX_LOCK_LIVE_SLICE',
      videoId: id,
      startSeconds: start,
    });
    const video = result?.state?.bowl?.find((item) => item.videoId === id);
    if (!video) return;
    const bounds = sliceBounds(video, video.durationSeconds);
    sliceStart = bounds.start;
    sliceEnd = bounds.end;
    paint(sliceStart);
    tell({ type: 'SNAXX_SLICE_BOUNDS', start: sliceStart, end: sliceEnd });
  } finally {
    lockingLive = false;
  }
}

window.addEventListener('message', (event) => {
  if (event.origin !== 'https://www.youtube.com' && event.origin !== 'https://www.youtube-nocookie.com') return;
  if (event.source !== player?.contentWindow) return;
  if (event.data?.type !== 'SNAXX_SLICE_TIME') return;
  if (event.data.pending && Number(event.data.edge) >= 1) {
    lockLiveWindow(event.data.edge);
  }
  paint(Number(event.data.current) || sliceStart);
  if (blank) blank.hidden = !event.data.future;
  if (liveButton && event.data.live) liveButton.hidden = false;
});

const state = await getState();
if (state.mode === 'locked') {
  location.replace(chrome.runtime.getURL('pages/locked.html'));
} else if (state.mode === 'slicing' && state.slice?.videoId) {
  location.replace(`https://www.youtube.com/watch?v=${state.slice.videoId}`);
} else if (state.mode !== 'snacking') {
  location.replace('https://www.youtube.com/');
} else {
  const video = state.bowl.find((item) => item.videoId === id);
  if (!video) {
    location.replace(chrome.runtime.getURL('pages/snacking.html'));
  } else if (player) {
    const bounds = sliceBounds(video, video.durationSeconds);
    const pendingLive = Boolean(video.live) && !(Number(video.endSeconds) > Number(video.startSeconds || 0));
    sliceStart = pendingLive ? 0 : bounds.start;
    sliceEnd = pendingLive ? 0 : bounds.end;
    if (!pendingLive) paint(sliceStart);
    if (liveButton) liveButton.hidden = !video.live;
    const src = new URL(`https://www.youtube.com/embed/${encodeURIComponent(video.videoId)}`);
    src.searchParams.set('autoplay', '1');
    src.searchParams.set('rel', '0');
    player.src = src.toString();
  }
}
