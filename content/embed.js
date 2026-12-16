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
    return;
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
    if (allowed) guard();
    else block();
    const mark = document.createElement('meta');
    mark.id = 'snaxx-embed-applied';
    document.documentElement.append(mark);
  }

  chrome.storage.local.get('snaxxState', (data) => {
    apply(data.snaxxState || { mode: 'locked', bowl: [] });
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes.snaxxState) return;
    const next = changes.snaxxState.newValue;
    const nextAllowed = Boolean(
      next?.mode === 'snacking' && next.bowl?.some((video) => video.videoId === id),
    );
    if (nextAllowed !== allowed) location.reload();
  });
})();
