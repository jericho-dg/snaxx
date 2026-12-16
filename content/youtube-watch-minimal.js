(function () {
  if (window.__snaxxWatchMinimal) return;
  window.__snaxxWatchMinimal = true;
  if (location.hostname === 'studio.youtube.com') return;

  let state = { mode: 'locked', bowl: [] };
  let bar = null;
  let finishArmed = false;
  let finishTimer = 0;

  function videoIdFromLocation() {
    try {
      const parsed = new URL(location.href);
      const id = parsed.searchParams.get('v');
      return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
    } catch {
      return null;
    }
  }

  function allowedHere() {
    const id = videoIdFromLocation();
    return Boolean(id && state.bowl?.some((video) => video.videoId === id));
  }

  function resetFinish(button) {
    finishArmed = false;
    button.textContent = 'finish snacking';
    button.classList.remove('is-armed');
  }

  function ensureBar() {
    if (state.mode !== 'snacking' || !allowedHere()) {
      bar?.remove();
      bar = null;
      document.documentElement.classList.remove('snaxx-watch-minimal');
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
    if (event.composedPath().some((node) => node?.id === 'snaxx-watch-bar' || node?.id === 'snaxx-toast')) {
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
    if (state.mode === 'snacking' && allowedHere() && !document.getElementById('snaxx-watch-bar')) {
      ensureBar();
    }
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });

  window.setInterval(() => {
    if (state.mode === 'snacking' && allowedHere()) {
      suppressAutoplay();
      hideExtras();
    }
  }, 1000);
})();
