(function () {
  if (window === window.top) return;
  if (!/\/embed\/[A-Za-z0-9_-]{11}/.test(location.pathname)) return;

  // A video embedded on some other site can play. The lock only applies when the
  // surrounding page is YouTube itself.
  try {
    const host = window.top.location.hostname.replace(/\.$/, '').replace(/^www\./, '').toLowerCase();
    const onYoutube =
      host === 'youtu.be' ||
      host === 'youtube.com' ||
      host.endsWith('.youtube.com') ||
      host === 'youtube-nocookie.com' ||
      host.endsWith('.youtube-nocookie.com');
    if (!onYoutube) return;
  } catch {
    const origins = location.ancestorOrigins ? [...location.ancestorOrigins] : [];
    const fromExtension = origins.some((origin) => origin.startsWith('chrome-extension://'));
    if (!fromExtension) return;
  }

  const id = location.pathname.split('/')[2];
  let allowed = false;

  function videoIdFrom(href) {
    try {
      const parsed = new URL(href, location.origin);
      const fromPath = parsed.pathname.match(/^\/(?:embed|shorts|live|v)\/([A-Za-z0-9_-]{11})/);
      if (fromPath) return fromPath[1];
      if (parsed.hostname === 'youtu.be') {
        const shortId = parsed.pathname.split('/').filter(Boolean)[0];
        return /^[A-Za-z0-9_-]{11}$/.test(shortId || '') ? shortId : null;
      }
      if (parsed.pathname === '/watch') {
        const watchId = parsed.searchParams.get('v');
        return /^[A-Za-z0-9_-]{11}$/.test(watchId || '') ? watchId : null;
      }
    } catch {
      /* ignore */
    }
    return null;
  }

  function block() {
    const style = document.createElement('style');
    style.textContent =
      'html,body{background:#140e09!important}video,audio{display:none!important;visibility:hidden!important}';
    document.documentElement.append(style);
    const note = document.createElement('div');
    note.textContent = 'Not in the bowl.';
    note.style.cssText =
      'position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;background:#140e09;color:#f6ead8;text-align:center;padding:12px;font:600 13px/1.4 system-ui,sans-serif';
    document.documentElement.append(note);
    let busy = false;
    const kill = () => {
      if (busy) return;
      busy = true;
      if (!note.isConnected) document.documentElement.append(note);
      document.querySelectorAll('video, audio').forEach((node) => {
        try {
          node.pause();
          node.removeAttribute('src');
          node.load();
        } catch {
          /* player already gone */
        }
      });
      busy = false;
    };
    kill();
    new MutationObserver(kill).observe(document.documentElement, { childList: true, subtree: true });
  }

  function sliceFor(state) {
    const video = state?.bowl?.find((item) => item.videoId === id);
    if (!video) return null;
    const duration = Math.round(Number(video.durationSeconds) || 0);
    let start = Math.round(Number(video.startSeconds));
    let end = Math.round(Number(video.endSeconds));
    if (!Number.isFinite(start) || start < 0) start = 0;
    if (video.live) {
      const pending = !Number.isFinite(end) || end <= start;
      if (pending) return { start: 0, end: 0, live: true, pending: true };
      return { start, end, live: true, pending: false };
    }
    if (!Number.isFinite(end) || end <= 0) end = duration;
    if (duration > 0 && start >= duration) start = 0;
    if (duration > 0 && end > duration) end = duration;
    if (end - start < 1) {
      start = 0;
      end = duration;
    }
    return { start, end: end > start ? end : start + 1, live: false };
  }

  function playerVideo() {
    return document.querySelector('video');
  }

  function hideYoutubeProgress() {
    if (document.getElementById('snaxx-slice-style')) return;
    const style = document.createElement('style');
    style.id = 'snaxx-slice-style';
    style.textContent = [
      'yt-progress-bar,.ytPlayerProgressBarHost,.ytPlayerProgressBarDragContainer,.ytPlayerProgressBarProgressBar,',
      'yt-progress-bar-line,yt-progress-bar-playhead,yt-progress-bar-heatseeker,yt-player-storyboard,',
      'player-time-display,.ytwPlayerTimeDisplayHost,',
      '.ytp-progress-bar-container,.ytp-progress-bar,.ytp-scrubber-container,.ytp-scrubber-button,.ytp-time-display,.ytp-chapter-hover-container',
      '{display:none!important;pointer-events:none!important}',
    ].join('');
    document.documentElement.append(style);
  }

  function liveEdge(video) {
    const published = document.documentElement.dataset.snaxxLiveEdge;
    const edge = Number(published);
    if (published != null && published !== '' && Number.isFinite(edge) && edge >= 0) return edge;
    return null;
  }

  function setBlank(on) {
    let blank = document.getElementById('snaxx-blank');
    if (!on) {
      blank?.remove();
      return;
    }
    if (blank) return;
    blank = document.createElement('div');
    blank.id = 'snaxx-blank';
    blank.style.cssText = 'position:fixed;inset:0;z-index:2147483646;background:#000;pointer-events:none';
    document.documentElement.append(blank);
  }

  let futureAt = null;
  let followLive = false;

  function clampSlice(slice) {
    const video = playerVideo();
    if (!video) return;
    if (slice.pending) {
      setBlank(false);
      return;
    }
    const edge = slice.live ? liveEdge(video) : null;
    if (slice.live && futureAt != null) {
      if (edge != null && edge + 0.4 >= futureAt) {
        const target = futureAt;
        futureAt = null;
        setBlank(false);
        if (video.readyState >= 1) video.currentTime = target;
        video.play?.();
      } else {
        setBlank(true);
        reportSlice(slice);
        return;
      }
    } else {
      setBlank(false);
    }
    if (video.readyState < 1) return;
    if (followLive && slice.live) {
      if (edge != null && edge + 0.05 >= slice.end && video.currentTime >= slice.end - 0.05) {
        video.pause();
        if (edge + 0.05 >= slice.end) video.currentTime = slice.end;
      }
      return;
    }
    if (slice.live && edge != null && edge + 0.4 < slice.start) {
      futureAt = slice.start;
      setBlank(true);
      return;
    }
    if (video.currentTime < slice.start - 0.35) video.currentTime = slice.start;
    const endReady = !slice.live || (edge != null && edge + 0.4 >= slice.end);
    if (endReady && video.currentTime >= slice.end - 0.05) {
      video.pause();
      if (video.currentTime !== slice.end && (!slice.live || (edge != null && edge + 0.05 >= slice.end))) {
        video.currentTime = slice.end;
      }
    }
  }

  function reportSlice(slice) {
    const video = playerVideo();
    const edge = slice.live ? liveEdge(video) : null;
    const current = futureAt != null ? futureAt : video ? video.currentTime : slice.start;
    window.parent.postMessage(
      {
        type: 'SNAXX_SLICE_TIME',
        current,
        start: slice.start,
        end: slice.end,
        live: Boolean(slice.live),
        pending: Boolean(slice.pending),
        edge,
        future: futureAt != null,
      },
      '*',
    );
  }

  let sliceWatch = 0;
  let activeSlice = null;
  function watchSlice(slice) {
    activeSlice = slice;
    hideYoutubeProgress();
    clampSlice(activeSlice);
    reportSlice(activeSlice);
    if (sliceWatch) return;
    sliceWatch = window.setInterval(() => {
      if (!activeSlice) return;
      hideYoutubeProgress();
      clampSlice(activeSlice);
      reportSlice(activeSlice);
    }, 200);
    window.addEventListener('message', (event) => {
      if (event.source !== window.parent) return;
      const video = playerVideo();
      if (!video || !activeSlice) return;
      if (event.data?.type === 'SNAXX_SLICE_BOUNDS' && activeSlice.live) {
        const start = Math.round(Number(event.data.start));
        const end = Math.round(Number(event.data.end));
        if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
          activeSlice = { start, end, live: true, pending: false };
          clampSlice(activeSlice);
          reportSlice(activeSlice);
        }
        return;
      }
      if (event.data?.type === 'SNAXX_GO_LIVE' && activeSlice.live) {
        followLive = true;
        futureAt = null;
        setBlank(false);
        document.dispatchEvent(new Event('snaxx-go-live'));
        video.play?.();
        reportSlice(activeSlice);
        return;
      }
      if (event.data?.type !== 'SNAXX_SLICE_SEEK') return;
      const seconds = Number(event.data.seconds);
      if (!Number.isFinite(seconds)) return;
      followLive = false;
      const slice = activeSlice;
      if (slice.pending) return;
      const target = Math.min(slice.end, Math.max(slice.start, seconds));
      const edge = slice.live ? liveEdge(video) : null;
      if (slice.live && edge != null && target > edge + 0.75) {
        futureAt = target;
        setBlank(true);
        reportSlice(slice);
        return;
      }
      futureAt = null;
      setBlank(false);
      video.currentTime = target;
      reportSlice(slice);
    });
  }

  function guard() {
    const style = document.createElement('style');
    style.textContent =
      '.ytp-endscreen-content,.ytp-ce-element,.ytp-pause-overlay,.ytp-suggestion-set,.ytp-next-button{display:none!important}';
    document.documentElement.append(style);
    document.addEventListener(
      'click',
      (event) => {
        for (const node of event.composedPath()) {
          if (!(node instanceof HTMLAnchorElement)) continue;
          const next = videoIdFrom(node.href);
          if (next && next !== id) {
            event.preventDefault();
            event.stopImmediatePropagation();
            return;
          }
        }
      },
      true,
    );
  }

  function apply(state) {
    const nextAllowed = Boolean(
      state?.mode === 'snacking' && state.bowl?.some((video) => video.videoId === id),
    );
    if (nextAllowed === allowed && document.getElementById('snaxx-embed-applied')) return;
    allowed = nextAllowed;
    if (allowed) {
      guard();
      const slice = sliceFor(state);
      if (slice) watchSlice(slice);
      else hideYoutubeProgress();
    } else block();
    const mark = document.createElement('meta');
    mark.id = 'snaxx-embed-applied';
    document.documentElement.append(mark);
  }

  const start = () => {
    chrome.storage.local.get('snaxxState', (data) => {
      apply(data.snaxxState || { mode: 'locked', bowl: [] });
    });
  };
  // Touching the embed document before the player boots can leave it buffering.
  if (document.readyState === 'complete') start();
  else window.addEventListener('load', start, { once: true });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes.snaxxState) return;
    const next = changes.snaxxState.newValue;
    const nextAllowed = Boolean(
      next?.mode === 'snacking' && next.bowl?.some((video) => video.videoId === id),
    );
    if (nextAllowed !== allowed) location.reload();
    else if (allowed && activeSlice) {
      const slice = sliceFor(next);
      if (slice && !slice.pending) activeSlice = slice;
    }
  });
})();
