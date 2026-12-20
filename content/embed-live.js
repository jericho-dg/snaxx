(function () {
  if (window === window.top) return;
  if (!/\/embed\/[A-Za-z0-9_-]{11}/.test(location.pathname)) return;

  function moviePlayer() {
    return window.movie_player || document.getElementById('movie_player');
  }

  function publish() {
    const player = moviePlayer();
    const video = document.querySelector('video');
    const progress = player?.getProgressState?.();
    let edge = null;
    if (progress && Number.isFinite(progress.seekableEnd) && Number.isFinite(progress.offset)) {
      edge = Math.max(0, progress.seekableEnd - progress.offset);
    } else if (player?.isAtLiveHead?.() && Number.isFinite(video?.currentTime)) {
      edge = video.currentTime;
    }
    // A live clock of 0 means the player has not reported the live head yet.
    if (edge != null && Number.isFinite(edge) && edge >= 1) {
      document.documentElement.dataset.snaxxLiveEdge = String(edge);
    }
    if (typeof player?.isAtLiveHead === 'function') {
      document.documentElement.dataset.snaxxAtLiveHead = player.isAtLiveHead() ? '1' : '0';
    }
  }

  function goLive() {
    const player = moviePlayer();
    const video = document.querySelector('video');
    if (typeof player?.seekToLiveHead === 'function') {
      player.seekToLiveHead();
    } else {
      const edge = Number(document.documentElement.dataset.snaxxLiveEdge);
      if (video && Number.isFinite(edge)) video.currentTime = edge;
    }
    player?.playVideo?.();
    video?.play?.();
    publish();
  }

  document.addEventListener('snaxx-go-live', goLive);
  window.setInterval(publish, 200);
  publish();
})();
