(function () {
  if (window.__snaxxWatchMinimal) return;
  window.__snaxxWatchMinimal = true;
  if (location.hostname === 'studio.youtube.com') return;

  let state = { mode: 'locked', bowl: [] };
  let bar = null;
  let sliceBar = null;
  let finishArmed = false;
  let finishTimer = 0;
  let draft = { start: 0, end: 0 };
  let draftFor = '';

  function videoIdFromLocation() {
    try {
      const parsed = new URL(location.href);
      const watchId = parsed.searchParams.get('v');
      if (watchId && /^[A-Za-z0-9_-]{11}$/.test(watchId)) return watchId;
      const embed = parsed.pathname.match(/^\/embed\/([A-Za-z0-9_-]{11})/);
      return embed ? embed[1] : null;
    } catch {
      return null;
    }
  }

  function allowedHere() {
    const id = videoIdFromLocation();
    const video = id ? state.bowl?.find((item) => item.videoId === id) : null;
    if (!video) return false;
    const duration = Number(video.durationSeconds) || 0;
    let start = Number(video.startSeconds);
    let end = Number(video.endSeconds);
    if (!Number.isFinite(start) || start < 0) start = 0;
    if (!Number.isFinite(end) || end <= 0) end = duration;
    const sliced = start > 0 || end < duration;
    if (!sliced) return location.pathname === '/watch';
    try {
      const parsed = new URL(location.href);
      return (
        parsed.pathname === `/embed/${id}` &&
        parsed.searchParams.get('start') === String(start) &&
        parsed.searchParams.get('end') === String(end)
      );
    } catch {
      return false;
    }
  }

  function slicingHere() {
    const id = videoIdFromLocation();
    return Boolean(state.mode === 'slicing' && id && state.slice?.videoId === id);
  }

  function formatClock(seconds) {
    const total = Math.max(0, Math.round(Number(seconds) || 0));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const mm = h > 0 ? String(m).padStart(2, '0') : String(m);
    return h > 0 ? `${h}:${mm}:${String(s).padStart(2, '0')}` : `${mm}:${String(s).padStart(2, '0')}`;
  }

  function parseSliceClock(text) {
    const match = /^(\d+):(\d{2})(?::(\d{2}))?$/.exec(String(text || '').trim());
    if (!match) return null;
    const head = Number(match[1]);
    const mid = Number(match[2]);
    if (match[3] != null) {
      const tail = Number(match[3]);
      if (mid > 59 || tail > 59) return null;
      return head * 3600 + mid * 60 + tail;
    }
    if (mid > 59) return null;
    return head * 60 + mid;
  }

  function bowlSeconds(video) {
    const duration = Number(video?.durationSeconds) || 0;
    let start = Number(video?.startSeconds);
    let end = Number(video?.endSeconds);
    if (!Number.isFinite(start) || start < 0) start = 0;
    if (video?.live) {
      if (!Number.isFinite(end) || end <= start) end = start + 1;
      return Math.max(1, end - start);
    }
    if (!Number.isFinite(end) || end <= 0) end = duration;
    if (end - start < 1) {
      start = 0;
      end = duration;
    }
    return Math.max(1, end - start);
  }

  function playerVideo() {
    return document.querySelector('video');
  }

  function activeSlice() {
    if (!slicingHere()) return null;
    return { start: draft.start, end: draft.end };
  }

  function applyPlayback() {
    const slice = activeSlice();
    const video = playerVideo();
    if (!slice || !video || video.readyState < 1) return;
    if (video.currentTime + 0.25 < slice.start) video.currentTime = slice.start;
    if (slice.end > 0 && video.currentTime >= slice.end - 0.05) {
      const live = Boolean(state.slice?.live);
      const edge = Number.isFinite(video.duration) ? video.duration : video.currentTime;
      if (live && edge + 0.4 < slice.end) return;
      video.pause();
      if (video.currentTime > slice.end) video.currentTime = slice.end;
    }
  }

  function remainingForDraft() {
    const used = (state.bowl || []).reduce((sum, video) => sum + bowlSeconds(video), 0);
    const existing = state.bowl?.find((video) => video.videoId === state.slice?.videoId);
    const freed = existing ? bowlSeconds(existing) : 0;
    return (Number(state.timeLimitSeconds) || 0) - used + freed;
  }

  function draftSeconds() {
    return Math.max(1, draft.end - draft.start);
  }

  function syncSliceBar() {
    if (!sliceBar) return;
    const startInput = sliceBar.querySelector('[data-slice="start"]');
    const endInput = sliceBar.querySelector('[data-slice="end"]');
    if (startInput && document.activeElement !== startInput) startInput.value = formatClock(draft.start);
    if (endInput && document.activeElement !== endInput) endInput.value = formatClock(draft.end);
    const meter = sliceBar.querySelector('.meter');
    const cost = draftSeconds();
    const left = remainingForDraft();
    if (meter) meter.textContent = `${formatClock(cost)} in the bowl · ${formatClock(Math.max(0, left - cost))} left`;
    const add = sliceBar.querySelector('.add');
    if (add) add.disabled = cost > left || draft.end - draft.start < 1;
  }

  function readSliceInputs() {
    const startInput = sliceBar?.querySelector('[data-slice="start"]');
    const endInput = sliceBar?.querySelector('[data-slice="end"]');
    const start = parseSliceClock(startInput?.value);
    const end = parseSliceClock(endInput?.value);
    const duration = Number(state.slice?.durationSeconds) || 0;
    const live = Boolean(state.slice?.live);
    if (start == null || end == null || start < 0 || end - start < 1 || (!live && end > duration)) {
      toast(live ? 'Use a slice that starts at 0 or later.' : 'Use a slice inside the video.');
      syncSliceBar();
      return false;
    }
    draft.start = start;
    draft.end = end;
    applyPlayback();
    syncSliceBar();
    return true;
  }

  function ensureSliceBar() {
    const id = videoIdFromLocation();
    if (!slicingHere()) {
      sliceBar?.remove();
      sliceBar = null;
      draftFor = '';
      if (!allowedHere() || state.mode !== 'snacking') {
        document.documentElement.style.removeProperty('--snaxx-watch-bar');
      }
      return;
    }
    document.documentElement.classList.add('snaxx-watch-minimal');
    if (draftFor !== id) {
      const source = state.slice || {};
      const duration = Number(source.durationSeconds) || 0;
      const live = Boolean(source.live);
      draft = {
        start: Number(source.startSeconds) || 0,
        end: Number(source.endSeconds) > 0 ? Number(source.endSeconds) : live ? 60 : duration,
      };
      draftFor = id;
    }
    if (!document.body) return;
    if (!sliceBar) {
      sliceBar = document.createElement('div');
      sliceBar.id = 'snaxx-slice-bar';

      const back = document.createElement('button');
      back.type = 'button';
      back.textContent = 'back to selection';
      back.addEventListener('click', () => {
        chrome.runtime.sendMessage({ type: 'SNAXX_CANCEL_SLICE' });
      });
      sliceBar.append(back);

      const startLabel = document.createElement('span');
      startLabel.textContent = 'start';
      const startInput = document.createElement('input');
      startInput.dataset.slice = 'start';
      startInput.setAttribute('aria-label', 'Slice start');
      startInput.addEventListener('change', readSliceInputs);
      const startHere = document.createElement('button');
      startHere.type = 'button';
      startHere.textContent = 'start here';
      startHere.addEventListener('click', () => {
        const video = playerVideo();
        if (!video) return;
        draft.start = Math.max(0, Math.floor(video.currentTime));
        if (draft.start >= draft.end) {
          const duration = Number(state.slice?.durationSeconds) || 0;
          draft.end = state.slice?.live ? draft.start + 1 : Math.min(duration || draft.start + 1, draft.start + 1);
        }
        syncSliceBar();
      });

      const endLabel = document.createElement('span');
      endLabel.textContent = 'end';
      const endInput = document.createElement('input');
      endInput.dataset.slice = 'end';
      endInput.setAttribute('aria-label', 'Slice end');
      endInput.addEventListener('change', readSliceInputs);
      const endHere = document.createElement('button');
      endHere.type = 'button';
      endHere.textContent = 'end here';
      endHere.addEventListener('click', () => {
        const video = playerVideo();
        if (!video) return;
        const duration = Number(state.slice?.durationSeconds) || 0;
        const nextEnd = Math.max(draft.start + 1, Math.ceil(video.currentTime));
        draft.end = state.slice?.live ? nextEnd : Math.min(duration, nextEnd);
        syncSliceBar();
        applyPlayback();
      });

      const meter = document.createElement('span');
      meter.className = 'meter';
      const add = document.createElement('button');
      add.type = 'button';
      add.className = 'add primary';
      add.textContent = 'add to bowl';
      add.addEventListener('click', () => {
        if (!readSliceInputs()) return;
        if (add.disabled) {
          toast("That still doesn't fit.");
          return;
        }
        chrome.runtime.sendMessage(
          {
            type: 'SNAXX_ADD_SLICE',
            change: { startSeconds: draft.start, endSeconds: draft.end },
          },
          (result) => {
            if (result?.reason === 'too-long') toast("That still doesn't fit.");
            else if (!result?.ok) toast('Reload the snaxx extension and try again.');
          },
        );
      });

      sliceBar.append(startLabel, startInput, startHere, endLabel, endInput, endHere, meter, add);
      document.documentElement.append(sliceBar);
    }
    const height = Math.ceil(sliceBar.getBoundingClientRect().height) || 48;
    document.documentElement.style.setProperty('--snaxx-watch-bar', `${height}px`);
    syncSliceBar();
    applyPlayback();
  }

  function resetFinish(button) {
    finishArmed = false;
    button.textContent = 'finish snacking';
    button.classList.remove('is-armed');
  }

  function ensureBar() {
    ensureSliceBar();
    if (state.mode !== 'snacking' || !allowedHere()) {
      bar?.remove();
      bar = null;
      if (!slicingHere()) document.documentElement.classList.remove('snaxx-watch-minimal');
      return;
    }

    document.documentElement.classList.add('snaxx-watch-minimal');
    if (!document.body) return;
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'snaxx-watch-bar';

      const bowl = document.createElement('button');
      bowl.type = 'button';
      bowl.textContent = 'bowl';
      bowl.addEventListener('click', () => {
        chrome.runtime.sendMessage({ type: 'SNAXX_OPEN_PAGE', target: 'snacking' });
      });

      const finish = document.createElement('button');
      finish.type = 'button';
      finish.className = 'finish';
      finish.textContent = 'finish snacking';
      finish.addEventListener('click', () => {
        if (!finishArmed) {
          finishArmed = true;
          finish.textContent = 'empty the bowl?';
          finish.classList.add('is-armed');
          clearTimeout(finishTimer);
          finishTimer = window.setTimeout(() => resetFinish(finish), 2500);
          return;
        }
        chrome.runtime.sendMessage({ type: 'SNAXX_FINISH' });
      });

      bar.append(bowl, finish);
      document.documentElement.append(bar);
    }
    suppressAutoplay();
  }

  let lastAutonav = 0;

  function suppressAutoplay() {
    const now = Date.now();
    if (now - lastAutonav < 3000) return;
    const button = document.querySelector('.ytp-autonav-toggle-button[aria-checked="true"]');
    if (!button) return;
    lastAutonav = now;
    button.click();
  }

  function hideExtras() {
    const selectors = [
      '.ytp-endscreen-content',
      '.ytp-ce-element',
      '.ytp-pause-overlay',
      '.ytp-suggestion-set',
      '.ytp-next-button',
      '.ytp-prev-button',
    ];
    const stack = [document];
    while (stack.length) {
      const root = stack.pop();
      if (!root?.querySelectorAll) continue;
      for (const selector of selectors) {
        root.querySelectorAll(selector).forEach((el) => {
          el.style.setProperty('display', 'none', 'important');
        });
      }
      root.querySelectorAll('*').forEach((el) => {
        if (el.shadowRoot) stack.push(el.shadowRoot);
      });
    }
  }

  function toast(text) {
    let el = document.getElementById('snaxx-toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'snaxx-toast';
      document.documentElement.append(el);
    }
    el.textContent = text;
    el.classList.add('is-on');
    clearTimeout(el._hide);
    el._hide = setTimeout(() => el.classList.remove('is-on'), 1700);
  }

  function onActivate(event) {
    if (state.mode !== 'snacking') return;
    if (event.composedPath().some((node) => node?.id === 'snaxx-watch-bar' || node?.id === 'snaxx-slice-bar' || node?.id === 'snaxx-toast')) {
      return;
    }
    for (const node of event.composedPath()) {
      if (!(node instanceof HTMLAnchorElement)) continue;
      let id = null;
      try {
        const parsed = new URL(node.href, location.origin);
        const host = parsed.hostname.replace(/^www\./, '');
        if (host === 'youtu.be') id = parsed.pathname.split('/').filter(Boolean)[0];
        else if (/^\/shorts\/([^/?#]+)/.test(parsed.pathname)) id = parsed.pathname.split('/')[2];
        else if (parsed.pathname === '/watch') id = parsed.searchParams.get('v');
      } catch {
        id = null;
      }
      if (!id || !/^[A-Za-z0-9_-]{11}$/.test(id)) continue;
      if (state.bowl?.some((video) => video.videoId === id)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      toast('Not in the bowl');
      return;
    }
  }

  document.addEventListener('click', onActivate, true);
  document.addEventListener('auxclick', onActivate, true);
  document.addEventListener('fullscreenchange', () => {
    document.documentElement.classList.toggle('snaxx-fs', Boolean(document.fullscreenElement));
  });
  document.addEventListener('yt-navigate-finish', () => ensureBar());

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes.snaxxState) return;
    state = changes.snaxxState.newValue || state;
    ensureBar();
  });

  chrome.storage.local.get('snaxxState', (data) => {
    state = data.snaxxState || state;
    ensureBar();
  });

  const observer = new MutationObserver(() => {
    if (
      (state.mode === 'snacking' && allowedHere() && !document.getElementById('snaxx-watch-bar')) ||
      (slicingHere() && !document.getElementById('snaxx-slice-bar'))
    ) {
      ensureBar();
    }
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });

  window.setInterval(() => {
    if ((state.mode === 'snacking' && allowedHere()) || slicingHere()) {
      suppressAutoplay();
      hideExtras();
      if (slicingHere()) ensureSliceBar();
    }
  }, 1000);

  window.setInterval(() => {
    if (slicingHere()) applyPlayback();
  }, 200);
})();
