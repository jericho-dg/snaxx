(function () {
  if (window.__snaxxSelectLoaded) return;
  window.__snaxxSelectLoaded = true;

  const holdStyle = document.createElement('style');
  holdStyle.textContent =
    'html.snaxx-hold,html.snaxx-hold body{background:#140e09!important}html.snaxx-hold body{visibility:hidden!important}';
  document.documentElement.append(holdStyle);
  document.documentElement.classList.add('snaxx-hold');
  document.documentElement.style.background = '#140e09';

  const CARD_SELECTOR = [
    'ytd-rich-item-renderer',
    'ytd-video-renderer',
    'ytd-grid-video-renderer',
    'ytd-compact-video-renderer',
    'ytd-playlist-video-renderer',
    'ytd-reel-item-renderer',
    'ytd-rich-grid-media',
    'yt-lockup-view-model',
  ].join(',');

  const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'YTD-COMMENTS', 'YTD-LIVE-CHAT-FRAME']);

  let state = { mode: 'locked', timeLimitSeconds: 0, bowl: [] };
  let ready = false;
  let hud = null;
  let meterEl = null;
  let fillEl = null;
  let watchBtn = null;
  let barObserver = null;
  let observing = false;
  let scanTimer = 0;
  const marked = new Set();
  const pointed = new Set();
  const memory = new Map();
  const pending = new Set();
  let lastIntent = { id: '', at: 0 };
  let openingSlice = '';

  function setHold(on) {
    document.documentElement.classList.toggle('snaxx-hold', on);
    document.documentElement.style.background = on ? '#140e09' : '';
  }

  function parseClock(text) {
    const match = /^(\d{1,3}):(\d{2})(?::(\d{2}))?$/.exec(String(text || '').trim());
    if (!match) return null;
    const head = Number(match[1]);
    const mid = Number(match[2]);
    if (match[3] != null) {
      const tail = Number(match[3]);
      if (mid > 59 || tail > 59) return null;
      const seconds = head * 3600 + mid * 60 + tail;
      return seconds > 0 ? seconds : null;
    }
    if (mid > 59) return null;
    const seconds = head * 60 + mid;
    return seconds > 0 ? seconds : null;
  }

  function parseAriaDuration(label) {
    if (!label) return null;
    const text = String(label).replace(/\s+/g, ' ').trim();
    const patterns = [
      [/(\d+)\s+hours?[, ]+(\d+)\s+minutes?[, ]+(\d+)\s+seconds?$/i, (m) => +m[1] * 3600 + +m[2] * 60 + +m[3]],
      [/(\d+)\s+hours?[, ]+(\d+)\s+minutes?$/i, (m) => +m[1] * 3600 + +m[2] * 60],
      [/(\d+)\s+hours?[, ]+(\d+)\s+seconds?$/i, (m) => +m[1] * 3600 + +m[2]],
      [/(\d+)\s+hours?$/i, (m) => +m[1] * 3600],
      [/(\d+)\s+minutes?[, ]+(\d+)\s+seconds?$/i, (m) => +m[1] * 60 + +m[2]],
      [/(\d+)\s+minutes?$/i, (m) => +m[1] * 60],
      [/(\d+)\s+seconds?$/i, (m) => +m[1]],
    ];
    for (const [re, pick] of patterns) {
      const match = text.match(re);
      if (!match) continue;
      const seconds = pick(match);
      if (seconds > 0 && seconds <= 24 * 60 * 60) return seconds;
    }
    return null;
  }

  function formatClock(seconds) {
    const total = Math.max(0, Math.round(Number(seconds) || 0));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const mm = h > 0 ? String(m).padStart(2, '0') : String(m);
    return h > 0 ? `${h}:${mm}:${String(s).padStart(2, '0')}` : `${mm}:${String(s).padStart(2, '0')}`;
  }

  function bowlSeconds(video) {
    const { start, end } = sliceBounds(video);
    return Math.max(1, end - start);
  }

  function sliceBounds(video) {
    const duration = Number(video?.durationSeconds) || 0;
    let start = Number(video?.startSeconds);
    let end = Number(video?.endSeconds);
    if (!Number.isFinite(start) || start < 0) start = 0;
    if (video?.live) {
      if (!Number.isFinite(end) || end <= start) end = start + 1;
      return { start, end };
    }
    if (!Number.isFinite(end) || end <= 0) end = duration;
    if (start >= duration) start = 0;
    if (end > duration) end = duration;
    if (end - start < 1) {
      start = 0;
      end = duration;
    }
    return { start, end };
  }

  function sliceEmbedUrl(video) {
    const { start, end } = sliceBounds(video);
    return `https://www.youtube.com/embed/${video.videoId}?start=${start}&end=${end}`;
  }

  function isSliceEmbed(url, video) {
    try {
      const parsed = new URL(url);
      const { start, end } = sliceBounds(video);
      return (
        parsed.pathname === `/embed/${video.videoId}` &&
        parsed.searchParams.get('start') === String(start) &&
        parsed.searchParams.get('end') === String(end)
      );
    } catch {
      return false;
    }
  }

  function usedSeconds(bowl) {
    return (bowl || []).reduce((sum, video) => sum + bowlSeconds(video), 0);
  }

  function isVideoId(id) {
    return typeof id === 'string' && /^[A-Za-z0-9_-]{11}$/.test(id);
  }

  function extractVideoId(href) {
    try {
      const parsed = new URL(href, location.origin);
      const host = parsed.hostname.replace(/^www\./, '');
      if (host === 'studio.youtube.com') return null;
      if (host === 'youtu.be') {
        const id = parsed.pathname.split('/').filter(Boolean)[0];
        return isVideoId(id) ? id : null;
      }
      const fromPath = parsed.pathname.match(/^\/(?:shorts|embed|live|v)\/([A-Za-z0-9_-]{11})/);
      if (fromPath) return fromPath[1];
      if (parsed.pathname === '/watch' || parsed.pathname.startsWith('/watch/')) {
        const id = parsed.searchParams.get('v');
        return isVideoId(id) ? id : null;
      }
    } catch {
      /* ignore */
    }
    return null;
  }

  function isVideoPage(url) {
    try {
      const parsed = new URL(url, location.origin);
      const host = parsed.hostname.replace(/^www\./, '');
      if (host === 'youtu.be') return Boolean(extractVideoId(url));
      return /^\/(watch|shorts|embed|live|v)(\/|$)/.test(parsed.pathname) && Boolean(extractVideoId(url));
    } catch {
      return false;
    }
  }

  function isCleanWatch(url, id) {
    try {
      const parsed = new URL(url);
      return (
        parsed.hostname === 'www.youtube.com' &&
        parsed.pathname === '/watch' &&
        parsed.searchParams.get('v') === id &&
        !parsed.searchParams.has('list') &&
        !parsed.searchParams.has('start_radio')
      );
    } catch {
      return false;
    }
  }

  function walk(root, visit) {
    const stack = [root];
    while (stack.length) {
      const node = stack.pop();
      if (!node) continue;
      if (node.nodeType === 1) {
        if (SKIP_TAGS.has(node.tagName)) continue;
        visit(node);
        if (node.shadowRoot) stack.push(node.shadowRoot);
        for (let i = node.children.length - 1; i >= 0; i -= 1) stack.push(node.children[i]);
      } else if (node.nodeType === 11) {
        for (let i = node.children.length - 1; i >= 0; i -= 1) stack.push(node.children[i]);
      }
    }
  }

  function hrefOf(el) {
    if (el instanceof HTMLAnchorElement && el.href) return el.href;
    return el.getAttribute?.('href') || '';
  }

  function readTiming(root, anchor) {
    let duration = 0;
    let live = false;
    let upcoming = false;
    walk(root, (el) => {
      const overlay = el.getAttribute?.('overlay-style');
      if (overlay === 'LIVE') live = true;
      if (overlay === 'UPCOMING') upcoming = true;
      const shortLabel = el.getAttribute?.('aria-label');
      if (shortLabel && shortLabel.length <= 48) {
        const aria = parseAriaDuration(shortLabel);
        if (aria) duration = Math.max(duration, aria);
        if (/^(live|premiere)/i.test(shortLabel)) live = true;
        if (/^upcoming$/i.test(shortLabel)) upcoming = true;
      }
      if (el.childElementCount > 0) return;
      const text = (el.textContent || '').trim();
      if (text && text.length <= 14 && /^(live|premiere|premiering)$/i.test(text)) live = true;
      if (text && text.length <= 14 && /^upcoming$/i.test(text)) upcoming = true;
      if (text && text.length <= 8) {
        const clock = parseClock(text);
        if (clock) duration = Math.max(duration, clock);
      }
    });
    const linkLabel = anchor?.getAttribute?.('aria-label') || '';
    if (/started streaming|streaming now|\blive now\b|premiering now/i.test(linkLabel)) live = true;
    if (!duration) {
      const fromLink = parseAriaDuration(linkLabel);
      if (fromLink) duration = fromLink;
    }
    return { duration: duration || null, live, upcoming };
  }

  function usefulTitle(value) {
    const title = String(value || '').replace(/\s+/g, ' ').trim();
    if (!title || title.length > 180) return '';
    if (/^(watch|shorts|play|video)$/i.test(title)) return '';
    if (isOnlyDuration(title)) return '';
    return title;
  }

  function isOnlyDuration(value) {
    const text = String(value || '').replace(/\s+/g, ' ').trim();
    if (!text) return false;
    if (parseClock(text)) return true;
    return [
      /^\d+\s+hours?(?:,\s*|\s+)\d+\s+minutes?(?:,\s*|\s+)\d+\s+seconds?$/i,
      /^\d+\s+hours?(?:,\s*|\s+)\d+\s+minutes?$/i,
      /^\d+\s+hours?(?:,\s*|\s+)\d+\s+seconds?$/i,
      /^\d+\s+hours?$/i,
      /^\d+\s+minutes?(?:,\s*|\s+)\d+\s+seconds?$/i,
      /^\d+\s+minutes?$/i,
      /^\d+\s+seconds?$/i,
    ].some((pattern) => pattern.test(text));
  }

  function inDurationBadge(el) {
    let node = el;
    while (node && node !== document.documentElement) {
      const tag = node.tagName || '';
      if (
        tag === 'YTD-THUMBNAIL' ||
        tag === 'YTD-THUMBNAIL-OVERLAY-TIME-STATUS-RENDERER' ||
        tag === 'YT-THUMBNAIL-VIEW-MODEL' ||
        tag === 'BADGE-SHAPE'
      ) {
        return true;
      }
      const cls = typeof node.className === 'string' ? node.className : '';
      if (/yt-badge-shape|thumbnail-overlay|time-status|content-image/.test(cls)) return true;
      if (node.id === 'overlays' || node.id === 'thumbnail') return true;
      node = node.parentElement || node.getRootNode?.()?.host || null;
    }
    return false;
  }

  function titleFromLink(link) {
    if (link && inDurationBadge(link)) return '';
    const fromTitle = usefulTitle(link?.getAttribute?.('title'));
    if (fromTitle) return stripCardMeta(fromTitle);
    const label = (link?.getAttribute?.('aria-label') || '').replace(/\s+/g, ' ').trim();
    const fromLabel = stripCardMeta(label);
    if (fromLabel) return fromLabel;
    return stripCardMeta(link?.textContent || '');
  }

  function stripCardMeta(value) {
    let text = String(value || '')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^\d{1,3}:\d{2}(?::\d{2})?(?:\s+|(?=\S))/, '');
    text = text.replace(
      /\s*[\d,.]+(?:\.\d+)?\s*[KMB]?(?:\s+views?)?\s+\d+\s*(?:mo|seconds?|minutes?|hours?|days?|weeks?|months?|years?|s|m|h|d|w|y)\s+ago$/i,
      '',
    );
    text = text.replace(/\s+\d[\d,.]*\s*[KMB]?\s+views?\b.*$/i, '');
    text = text.replace(/\s+\d+\s+(?:hours?|minutes?|seconds?)\b.*$/i, '');
    return usefulTitle(text);
  }

  function readTitle(root, anchor) {
    let best = '';
    let bestScore = 0;
    const consider = (score, value) => {
      if (score < bestScore) return;
      const cleaned = stripCardMeta(value);
      if (!cleaned) return;
      bestScore = score;
      best = cleaned;
    };
    walk(root, (el) => {
      if (inDurationBadge(el)) return;
      if (el.id === 'video-title' || el.id === 'video-title-link') {
        consider(100, el.getAttribute('title'));
        consider(90, el.textContent);
      }
      const cls = typeof el.className === 'string' ? el.className : '';
      if (/metadata/.test(cls) && /title/i.test(cls)) {
        consider(80, el.getAttribute('title') || el.getAttribute('aria-label') || el.textContent);
      }
      if (el.tagName === 'H3' || el.tagName === 'H4') consider(70, el.textContent);
    });
    if (!best) {
      walk(root, (el) => {
        if (el.tagName !== 'A' || !extractVideoId(hrefOf(el)) || inDurationBadge(el)) return;
        consider(50, el.getAttribute('title') || el.getAttribute('aria-label'));
        consider(40, el.textContent);
      });
    }
    if (best) return best.slice(0, 180);
    const fromAnchor = titleFromLink(anchor);
    return (fromAnchor || 'Untitled video').slice(0, 180);
  }

  function compactCount(num, suffix) {
    const value = Number(String(num).replace(/,/g, ''));
    if (!Number.isFinite(value)) return null;
    const scale = { k: 1e3, m: 1e6, b: 1e9 }[String(suffix || '').toLowerCase()] || 1;
    return Math.round(value * scale);
  }

  function readByline(root) {
    let author = '';
    let viewCount = null;
    walk(root, (el) => {
      if (!author && el.tagName === 'A') {
        const href = hrefOf(el);
        if (/\/@|\/channel\/|\/c\//.test(href)) {
          const name = usefulTitle(el.textContent);
          if (name) author = name;
        }
      }
      if (el.childElementCount > 0) return;
      const text = `${el.textContent || ''} ${el.getAttribute?.('aria-label') || ''}`.replace(/\s+/g, ' ');
      if (viewCount == null) {
        const views = text.match(/([\d,.]+)\s*([KMB])?\s+views?/i);
        if (views) viewCount = compactCount(views[1], views[2]);
      }
    });
    return { author, viewCount, avatar: readAvatar(root) };
  }

  function readAvatar(root) {
    let url = '';
    walk(root, (el) => {
      if (url || el.tagName !== 'IMG') return;
      const src = el.getAttribute('src') || '';
      if (/^https:\/\/yt3\.(?:ggpht|googleusercontent)\.com\//.test(src)) url = src;
    });
    return url;
  }

  function cardFrom(node) {
    let current = node;
    while (current) {
      if (current.nodeType === 1 && current.matches?.(CARD_SELECTOR)) return current;
      if (current.parentElement) current = current.parentElement;
      else if (current.parentNode?.host) current = current.parentNode.host;
      else break;
    }
    return null;
  }

  function collectIds(root) {
    const ids = new Set();
    walk(root, (el) => {
      if (el.tagName !== 'A') return;
      const id = extractVideoId(hrefOf(el));
      if (id) ids.add(id);
    });
    return ids;
  }

  function forEachCard(visit) {
    const stack = [document.documentElement];
    const seen = new Set();
    while (stack.length) {
      const node = stack.pop();
      if (!node || seen.has(node)) continue;
      seen.add(node);
      if (node.nodeType === 1) {
        if (SKIP_TAGS.has(node.tagName)) continue;
        if (node.matches?.(CARD_SELECTOR)) visit(node);
        if (node.shadowRoot) stack.push(node.shadowRoot);
        for (let i = node.children.length - 1; i >= 0; i -= 1) stack.push(node.children[i]);
      } else if (node.nodeType === 11) {
        for (let i = node.children.length - 1; i >= 0; i -= 1) stack.push(node.children[i]);
      }
    }
  }

  function remember(id, timing) {
    if (!id || !timing) return;
    if (timing.live) memory.set(id, { live: true, upcoming: false, duration: 0 });
    else if (timing.upcoming) memory.set(id, { live: false, upcoming: true, duration: 0 });
    else if (timing.duration) memory.set(id, { live: false, upcoming: false, duration: timing.duration });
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
    el._hide = setTimeout(() => el.classList.remove('is-on'), 2200);
  }

  function ensureHud() {
    if (hud) return;
    hud = document.createElement('div');
    hud.id = 'snaxx-hud';
    const shadow = hud.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = [
      ':host{display:block}',
      '.bar{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px 12px;min-height:48px;padding:8px 12px;background:#140e09;color:#f6ead8;border-bottom:1px solid rgba(232,163,23,.35);font:600 13px/1 system-ui,sans-serif;box-sizing:border-box}',
      '.lead{display:flex;align-items:center;gap:10px;flex:1 1 180px;min-width:0}',
      '.mark{color:#e8a317;letter-spacing:.08em;flex:none}',
      '.track{position:relative;width:72px;height:4px;flex:none;border-radius:999px;background:rgba(246,234,216,.16);overflow:hidden}',
      '.fill{display:block;height:100%;width:0;background:#e8a317}',
      '.meter{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-variant-numeric:tabular-nums}',
      '.actions{display:flex;align-items:center;justify-content:flex-end;gap:8px;flex:1 1 auto}',
      'button{all:unset;box-sizing:border-box;flex:none;height:28px;padding:0 12px;border-radius:999px;border:1px solid rgba(246,234,216,.2);color:#f6ead8;font:600 13px/28px system-ui,sans-serif;cursor:pointer}',
      'button.primary{background:#e8a317;border-color:#e8a317;color:#1a1208;font-weight:700}',
      'button.is-empty{opacity:.45;cursor:default}',
    ].join('');
    const bar = document.createElement('div');
    bar.className = 'bar';
    const lead = document.createElement('div');
    lead.className = 'lead';
    const mark = document.createElement('span');
    mark.className = 'mark';
    mark.textContent = 'snaxx';
    mark.title = 'Click anywhere on a video to pour it in. Click it again to pour it back.';
    const track = document.createElement('span');
    track.className = 'track';
    fillEl = document.createElement('span');
    fillEl.className = 'fill';
    track.append(fillEl);
    meterEl = document.createElement('span');
    meterEl.className = 'meter';
    meterEl.setAttribute('aria-live', 'polite');
    lead.append(mark, track, meterEl);
    const actions = document.createElement('div');
    actions.className = 'actions';
    const mindBtn = document.createElement('button');
    mindBtn.type = 'button';
    mindBtn.textContent = 'changed my mind';
    mindBtn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      chrome.runtime.sendMessage({ type: 'SNAXX_FINISH' });
    });
    const bowlBtn = document.createElement('button');
    bowlBtn.type = 'button';
    bowlBtn.textContent = 'bowl';
    bowlBtn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      chrome.runtime.sendMessage({ type: 'SNAXX_OPEN_PAGE', target: 'snacking' });
    });
    watchBtn = document.createElement('button');
    watchBtn.type = 'button';
    watchBtn.className = 'primary';
    watchBtn.textContent = 'watch these';
    watchBtn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (!state.bowl.length) {
        toast('Add a video first.');
        return;
      }
      chrome.runtime.sendMessage({ type: 'SNAXX_BEGIN_SNACKING' });
    });
    actions.append(mindBtn, bowlBtn, watchBtn);
    bar.append(lead, actions);
    shadow.append(style, bar);
    hud.addEventListener('pointerdown', (event) => event.stopPropagation());
    barObserver = new ResizeObserver(() => syncBarOffset());
    barObserver.observe(hud);
  }

  function syncBarOffset() {
    if (!hud) return;
    const height = Math.ceil(hud.getBoundingClientRect().height) || 48;
    document.documentElement.style.setProperty('--snaxx-bar-height', `${height}px`);
  }

  function clearSelectingChrome() {
    barObserver?.disconnect();
    barObserver = null;
    hud?.remove();
    hud = null;
    meterEl = null;
    fillEl = null;
    watchBtn = null;
    document.documentElement.classList.remove('snaxx-selecting');
    document.documentElement.style.removeProperty('--snaxx-bar-height');
  }

  function updateHud() {
    if (!meterEl || !fillEl || !watchBtn) return;
    const used = usedSeconds(state.bowl);
    const limit = state.timeLimitSeconds || 0;
    const left = Math.max(0, limit - used);
    const label = `${formatClock(used)} in the bowl · ${formatClock(left)} left`;
    if (meterEl.textContent !== label) meterEl.textContent = label;
    meterEl.title = label;
    fillEl.style.width = limit > 0 ? `${Math.min(100, Math.round((used / limit) * 100))}%` : '0%';
    watchBtn.classList.toggle('is-empty', state.bowl.length === 0);
  }

  function placeHud() {
    if (!hud) return;
    if (!hud.isConnected) document.documentElement.append(hud);
    document.documentElement.classList.add('snaxx-selecting');
    syncBarOffset();
  }

  function applyMarkStyle(card, kind) {
    if (kind === 'in') {
      card.style.setProperty('outline', '3px solid #e8a317', 'important');
      card.style.setProperty('outline-offset', '2px', 'important');
      card.style.removeProperty('box-shadow');
      card.style.setProperty('border-radius', '12px', 'important');
      card.style.removeProperty('filter');
    } else if (kind === 'long' || kind === 'live') {
      card.style.setProperty('filter', 'grayscale(1) brightness(0.72)', 'important');
      card.style.removeProperty('outline');
      card.style.removeProperty('outline-offset');
      card.style.removeProperty('box-shadow');
    } else {
      for (const prop of ['outline', 'outline-offset', 'box-shadow', 'filter', 'border-radius', 'cursor']) {
        card.style.removeProperty(prop);
      }
    }
  }

  function setMark(card, kind) {
    const current = card.dataset.snaxxMark || '';
    if (current !== kind) {
      card.classList.toggle('snaxx-in-bowl', kind === 'in');
      card.classList.toggle('snaxx-too-long', kind === 'long' || kind === 'live');
      if (kind) card.dataset.snaxxMark = kind;
      else delete card.dataset.snaxxMark;
    }
    applyMarkStyle(card, kind);
  }

  function clearMarks() {
    for (const card of marked) {
      if (card.isConnected) setMark(card, '');
    }
    marked.clear();
    for (const card of pointed) {
      if (card.isConnected) card.style.removeProperty('cursor');
    }
    pointed.clear();
  }

  function markCards() {
    const remain = state.timeLimitSeconds - usedSeconds(state.bowl);
    const inBowl = new Set(state.bowl.map((video) => video.videoId));
    const next = new Set();
    const nextPointed = new Set();
    forEachCard((card) => {
      const ids = collectIds(card);
      if (ids.size !== 1) {
        if (card.dataset.snaxxMark) setMark(card, '');
        return;
      }
      const id = [...ids][0];
      const timing = readTiming(card);
      remember(id, timing);
      const known = memory.get(id);
      const duration = timing.duration || known?.duration || 0;
      let kind = '';
      if (inBowl.has(id)) kind = 'in';
      else if (timing.live || timing.upcoming || known?.live || known?.upcoming) kind = 'live';
      else if (duration && duration > remain) kind = 'long';
      setMark(card, kind);
      card.style.setProperty('cursor', 'pointer', 'important');
      nextPointed.add(card);
      if (kind) next.add(card);
    });
    for (const card of marked) {
      if (!next.has(card) && card.isConnected) setMark(card, '');
    }
    for (const card of pointed) {
      if (!nextPointed.has(card) && card.isConnected) card.style.removeProperty('cursor');
    }
    marked.clear();
    pointed.clear();
    for (const card of next) marked.add(card);
    for (const card of nextPointed) pointed.add(card);
  }

  function render() {
    if (state.mode !== 'selecting') {
      clearSelectingChrome();
      clearMarks();
      return;
    }
    ensureHud();
    updateHud();
    placeHud();
    markCards();
  }

  function singleVideoId(card) {
    const ids = collectIds(card);
    if (ids.size !== 1) return null;
    return [...ids][0];
  }

  function cardNearPoint(x, y) {
    const pad = 10;
    let best = null;
    let bestArea = Infinity;
    forEachCard((card) => {
      const rect = card.getBoundingClientRect();
      if (rect.width < 8 || rect.height < 8) return;
      const inside =
        x >= rect.left - pad &&
        x <= rect.right + pad &&
        y >= rect.top - pad &&
        y <= rect.bottom + pad;
      if (!inside) return;
      const id = singleVideoId(card);
      if (!id) return;
      const area = rect.width * rect.height;
      if (area < bestArea) {
        bestArea = area;
        best = { node: card, id };
      }
    });
    return best;
  }

  function videoHit(event) {
    const path = event.composedPath().filter((node) => node instanceof Element);
    for (const node of path) {
      if (node.tagName !== 'A') continue;
      const id = extractVideoId(hrefOf(node));
      if (id) return { node, id };
    }
    const menu = path.some((node) => {
      const tag = node.tagName;
      if (
        tag === 'YT-ICON-BUTTON' ||
        tag === 'YTD-MENU-RENDERER' ||
        tag === 'YTD-MENU-POPUP-RENDERER' ||
        tag === 'TP-YT-PAPER-LISTBOX' ||
        tag === 'TP-YT-PAPER-ITEM'
      ) {
        return true;
      }
      if (tag !== 'BUTTON') return false;
      const label = `${node.getAttribute('aria-label') || ''} ${node.getAttribute('title') || ''}`.toLowerCase();
      return /menu|more action|more option/.test(label);
    });
    if (menu) return null;

    let best = null;
    let bestArea = Infinity;
    for (const node of path) {
      if (!node.matches?.(CARD_SELECTOR)) continue;
      const id = singleVideoId(node);
      if (!id) continue;
      const rect = node.getBoundingClientRect();
      const area = rect.width * rect.height;
      if (area > 0 && area < bestArea) {
        bestArea = area;
        best = { node, id };
      }
    }
    if (best) return best;

    const start = path[0];
    if (start) {
      const card = cardFrom(start);
      const id = card ? singleVideoId(card) : null;
      if (card && id) return { node: card, id };
    }
    if (event.type !== 'keydown' && Number.isFinite(event.clientX)) {
      return cardNearPoint(event.clientX, event.clientY);
    }
    return null;
  }

  function isSnaxxUi(event) {
    return event.composedPath().some((node) => {
      const id = node && node.id;
      return id === 'snaxx-hud' || id === 'snaxx-toast' || id === 'snaxx-watch-bar' || id === 'snaxx-menu';
    });
  }

  function isTyping(event) {
    return event.composedPath().some((node) => {
      if (!(node instanceof Element)) return false;
      return node.tagName === 'INPUT' || node.tagName === 'TEXTAREA' || node.isContentEditable;
    });
  }

  async function fetchDuration(id) {
    const response = await fetch(`https://www.youtube.com/watch?v=${id}`, { credentials: 'include' });
    if (!response.ok) return null;
    const html = await response.text();
    const idx = html.indexOf('"videoDetails"');
    if (idx < 0) return null;
    const head = html.slice(idx, idx + 20000);
    const live = /"isLive"\s*:\s*true/.test(head);
    const upcoming = /"isUpcoming"\s*:\s*true/.test(head);
    const length = /"lengthSeconds":"(\d+)"/.exec(head);
    const titleMatch = /"title":"((?:\\.|[^"\\])*)"/.exec(head);
    const authorMatch = /"author":"((?:\\.|[^"\\])*)"/.exec(head);
    const views = /"viewCount":"(\d+)"/.exec(head);
    const published = /"publishDate":"(\d{4}-\d{2}-\d{2})/.exec(html) || /"uploadDate":"(\d{4}-\d{2}-\d{2})/.exec(html);
    const ownerAt = html.indexOf('"videoOwnerRenderer":{');
    const avatarMatch =
      ownerAt >= 0
        ? /"url":"(https:\/\/yt3\.ggpht\.com\/[^"]+)"/.exec(html.slice(ownerAt, ownerAt + 900))
        : null;
    const durationSeconds = length ? Number(length[1]) : 0;
    if (!durationSeconds && !live && !upcoming) return null;
    const decode = (raw) => {
      if (!raw) return '';
      try {
        return JSON.parse(`"${raw}"`);
      } catch {
        return raw;
      }
    };
    return {
      live,
      upcoming,
      durationSeconds,
      title: decode(titleMatch?.[1]).replace(/\s+/g, ' ').trim(),
      author: decode(authorMatch?.[1]).replace(/\s+/g, ' ').trim(),
      viewCount: views ? Number(views[1]) : null,
      published: published ? published[1] : '',
      avatar: avatarMatch ? avatarMatch[1].replace(/=s\d+/, '=s88') : '',
    };
  }

  async function toggleFrom(hit) {
    if (pending.has(hit.id)) return;
    pending.add(hit.id);
    try {
      const card = cardFrom(hit.node) || hit.node;
      const timing = readTiming(card, hit.node);
      remember(hit.id, timing);
      const inBowl = state.bowl.some((video) => video.videoId === hit.id);
      let duration = timing.duration || (!memory.get(hit.id)?.live ? memory.get(hit.id)?.duration : 0) || 0;
      let live = timing.live || Boolean(memory.get(hit.id)?.live);
      let upcoming = timing.upcoming || Boolean(memory.get(hit.id)?.upcoming);
      let title = readTitle(card, hit.node);
      if (isOnlyDuration(title) || title === 'Untitled video') title = '';
      const byline = readByline(card);
      let author = byline.author;
      let viewCount = byline.viewCount;
      let published = '';
      let avatar = byline.avatar;

      if (!inBowl && (!duration || !title || live || upcoming)) {
        const needLength = !duration;
        toast(needLength || live || upcoming ? 'Checking the length…' : 'Checking the title…');
        const meta = await fetchDuration(hit.id);
        if (needLength && !meta && !live && !upcoming) {
          toast("Couldn't read the length");
          return;
        }
        if (meta?.live) live = true;
        if (meta?.upcoming) upcoming = true;
        if (meta?.durationSeconds && !duration) {
          duration = meta.durationSeconds;
          memory.set(hit.id, { live, duration });
        }
        if (meta?.title && !isOnlyDuration(meta.title)) title = meta.title;
        if (meta?.author) author = meta.author;
        if (meta?.viewCount != null) viewCount = meta.viewCount;
        if (meta?.published) published = meta.published;
        if (meta?.avatar) avatar = meta.avatar;
      }
      if (!title || isOnlyDuration(title)) title = 'Untitled video';

      if (!inBowl && (live || upcoming)) {
        setMark(card, 'live');
        toast(live ? 'Use live slice to add a live stream.' : 'That stream has not started.');
        return;
      }

      const left = Math.max(0, state.timeLimitSeconds - usedSeconds(state.bowl));
      if (!inBowl && !duration) {
        toast("Couldn't read the length");
        return;
      }
      if (!inBowl && duration > left) {
        setMark(card, 'long');
        toast(`That's ${formatClock(duration)}. ${formatClock(left)} left in the bowl.`);
        return;
      }

      const result = await chrome.runtime.sendMessage({
        type: 'SNAXX_TOGGLE_VIDEO',
        video: {
          videoId: hit.id,
          title,
          durationSeconds: duration || 0,
          live,
          author,
          viewCount,
          published,
          avatar,
        },
      });
      if (!result) {
        toast('Reload the snaxx extension and try again.');
        return;
      }
      if (result.state) {
        state = {
          mode: result.state.mode || state.mode,
          timeLimitSeconds: result.state.timeLimitSeconds || 0,
          bowl: result.state.bowl || [],
        };
        render();
      }
      if (result.reason === 'added') toast('In the bowl');
      else if (result.reason === 'removed') toast('Poured back');
      else if (result.reason === 'too-long') {
        const remain = Math.max(0, state.timeLimitSeconds - usedSeconds(state.bowl));
        toast(`That's ${formatClock(duration)}. ${formatClock(remain)} left in the bowl.`);
      } else if (result.reason === 'no-duration') toast("Couldn't read the length");
    } catch {
      toast('Reload the snaxx extension and try again.');
    } finally {
      pending.delete(hit.id);
    }
  }

  let menu = null;

  function hideMenu(event) {
    if (event && menu && event.composedPath().includes(menu)) return;
    menu?.remove();
    menu = null;
  }

  function cardLive(hit) {
    const card = cardFrom(hit.node) || hit.node;
    const timing = readTiming(card, hit.node);
    remember(hit.id, timing);
    const known = memory.get(hit.id);
    return Boolean(timing.live || known?.live);
  }

  function showMenu(x, y, hit) {
    hideMenu();
    const live = cardLive(hit);
    menu = document.createElement('div');
    menu.id = 'snaxx-menu';
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = live ? 'live slice' : 'slice';
    button.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      const chosen = hit;
      hideMenu();
      if (live) startLiveSlice(chosen);
      else startSlice(chosen);
    });
    menu.append(button);
    document.documentElement.append(menu);
    const width = menu.offsetWidth || 120;
    const height = menu.offsetHeight || 40;
    menu.style.left = `${Math.max(8, Math.min(x, window.innerWidth - width - 8))}px`;
    menu.style.top = `${Math.max(8, Math.min(y, window.innerHeight - height - 8))}px`;
  }

  async function startLiveSlice(hit) {
    if (pending.has(hit.id)) {
      toast('Still checking that video.');
      return;
    }
    pending.add(hit.id);
    try {
      const card = cardFrom(hit.node) || hit.node;
      const timing = readTiming(card, hit.node);
      remember(hit.id, timing);
      let live = timing.live || Boolean(memory.get(hit.id)?.live);
      let upcoming = timing.upcoming || Boolean(memory.get(hit.id)?.upcoming);
      let title = readTitle(card, hit.node);
      if (isOnlyDuration(title) || title === 'Untitled video') title = '';
      const byline = readByline(card);
      let author = byline.author;
      let viewCount = byline.viewCount;
      let published = '';
      let avatar = byline.avatar;
      if (!live || !title) {
        toast('Checking the stream…');
        const meta = await fetchDuration(hit.id);
        if (meta?.live) live = true;
        if (meta?.upcoming) upcoming = true;
        if (meta?.title && !isOnlyDuration(meta.title)) title = meta.title;
        if (meta?.author) author = meta.author;
        if (meta?.viewCount != null) viewCount = meta.viewCount;
        if (meta?.published) published = meta.published;
        if (meta?.avatar) avatar = meta.avatar;
      }
      if (!live) {
        toast(upcoming ? 'That stream has not started.' : 'That video is not live.');
        return;
      }
      const result = await chrome.runtime.sendMessage({
        type: 'SNAXX_LIVE_SLICE',
        video: {
          videoId: hit.id,
          title: title || 'Untitled video',
          durationSeconds: 0,
          live: true,
          author,
          viewCount,
          published,
          avatar,
        },
      });
      if (!result?.ok) {
        toast('Reload the snaxx extension and try again.');
        return;
      }
      if (result.state) adopt(result.state);
    } catch {
      toast('Reload the snaxx extension and try again.');
    } finally {
      pending.delete(hit.id);
    }
  }

  async function startSlice(hit) {
    if (pending.has(hit.id)) {
      toast('Still checking that video.');
      return;
    }
    pending.add(hit.id);
    openingSlice = hit.id;
    try {
      const card = cardFrom(hit.node) || hit.node;
      const timing = readTiming(card, hit.node);
      remember(hit.id, timing);
      let duration = timing.duration || memory.get(hit.id)?.duration || 0;
      let live = timing.live || Boolean(memory.get(hit.id)?.live);
      let title = readTitle(card, hit.node);
      if (isOnlyDuration(title) || title === 'Untitled video') title = '';
      const byline = readByline(card);
      let author = byline.author;
      let viewCount = byline.viewCount;
      let published = '';
      let avatar = byline.avatar;
      if (!duration || !title || live) {
        toast(!duration || live ? 'Checking the length…' : 'Checking the title…');
        const meta = await fetchDuration(hit.id);
        if (!duration && !meta && !live) {
          toast("Couldn't read the length");
          openingSlice = '';
          return;
        }
        if (meta?.live) live = true;
        if (meta?.durationSeconds && !duration) duration = meta.durationSeconds;
        if (meta?.title && !isOnlyDuration(meta.title)) title = meta.title;
        if (meta?.author) author = meta.author;
        if (meta?.viewCount != null) viewCount = meta.viewCount;
        if (meta?.published) published = meta.published;
        if (meta?.avatar) avatar = meta.avatar;
      }
      if (live) {
        openingSlice = '';
        pending.delete(hit.id);
        await startLiveSlice(hit);
        return;
      }
      if (!duration) {
        toast("Couldn't read the length");
        openingSlice = '';
        return;
      }
      const result = await chrome.runtime.sendMessage({
        type: 'SNAXX_BEGIN_SLICE',
        video: {
          videoId: hit.id,
          title: title || 'Untitled video',
          durationSeconds: duration,
          live,
          author,
          viewCount,
          published,
          avatar,
        },
      });
      if (!result?.ok) {
        openingSlice = '';
        toast('Reload the snaxx extension and try again.');
        return;
      }
      if (result.state) adopt(result.state);
      location.assign(`https://www.youtube.com/watch?v=${hit.id}`);
    } catch {
      openingSlice = '';
      toast('Reload the snaxx extension and try again.');
    } finally {
      pending.delete(hit.id);
    }
  }

  function onContextMenu(event) {
    if (!ready || state.mode !== 'selecting') return;
    if (isSnaxxUi(event)) return;
    const hit = videoHit(event);
    if (!hit) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    showMenu(event.clientX, event.clientY, hit);
  }

  function onActivate(event) {
    if (!ready || state.mode !== 'selecting') return;
    if (event.type === 'keydown') {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      if (isTyping(event)) return;
    } else if (event.button !== 0 && event.button !== 1) {
      return;
    }
    if (isSnaxxUi(event)) return;
    const hit = videoHit(event);
    if (!hit) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const now = Date.now();
    if (lastIntent.id === hit.id && now - lastIntent.at < 400) return;
    lastIntent = { id: hit.id, at: now };
    toggleFrom(hit);
  }

  function go(url) {
    if (location.href === url) return;
    setHold(true);
    location.replace(url);
  }

  function openExtensionPage(target) {
    setHold(true);
    chrome.runtime.sendMessage({ type: 'SNAXX_OPEN_PAGE', target });
  }

  function gate() {
    const id = extractVideoId(location.href);
    const videoPage = isVideoPage(location.href);
    if (state.mode !== 'selecting') clearSelectingChrome();

    if (state.mode === 'locked') {
      openExtensionPage('locked');
      return;
    }

    if (state.mode === 'slicing') {
      const sliceId = state.slice?.videoId;
      openingSlice = '';
      if (!sliceId) {
        go('https://www.youtube.com/');
        return;
      }
      if (id !== sliceId || !isCleanWatch(location.href, sliceId)) {
        go(`https://www.youtube.com/watch?v=${sliceId}`);
        return;
      }
      setHold(false);
      return;
    }

    if (state.mode === 'selecting') {
      document.documentElement.classList.remove('snaxx-watch-minimal');
      if (videoPage && openingSlice && id === openingSlice) {
        setHold(false);
        return;
      }
      if (videoPage) {
        go('https://www.youtube.com/');
        return;
      }
      setHold(false);
      render();
      syncObserver();
      return;
    }

    if (state.mode === 'snacking') {
      const chosen = id ? state.bowl.find((video) => video.videoId === id) : null;
      const allowed = Boolean(chosen);
      const pendingLive = state.bowl.length === 1 && state.bowl[0]?.live && !(Number(state.bowl[0].endSeconds) > 0);
      if (videoPage && id && !allowed) {
        setHold(true);
        chrome.runtime.sendMessage({ type: 'SNAXX_CLOSE_TAB' });
        return;
      }
      if (!allowed) {
        document.documentElement.classList.remove('snaxx-watch-minimal');
        if (pendingLive) {
          setHold(true);
          chrome.runtime.sendMessage({
            type: 'SNAXX_OPEN_PAGE',
            target: 'slice',
            videoId: state.bowl[0].videoId,
          });
          return;
        }
        openExtensionPage('snacking');
        return;
      }
      setHold(true);
      chrome.runtime.sendMessage({ type: 'SNAXX_OPEN_PAGE', target: 'slice', videoId: chosen.videoId });
      return;
    }
  }

  function adopt(raw) {
    const next = raw && typeof raw === 'object' ? raw : {};
    const mode = next.mode === 'modifying' ? 'slicing' : next.mode;
    state = {
      mode: mode === 'selecting' || mode === 'snacking' || mode === 'slicing' ? mode : 'locked',
      timeLimitSeconds: Number(next.timeLimitSeconds) || 0,
      bowl: Array.isArray(next.bowl) ? next.bowl : [],
      slice:
        next.slice && typeof next.slice === 'object'
          ? next.slice
          : next.modify && typeof next.modify === 'object'
            ? next.modify
            : null,
    };
  }

  function navigateUrl(event) {
    const detail = event?.detail || {};
    const raw = typeof detail.url === 'string' ? detail.url : typeof detail.href === 'string' ? detail.href : '';
    if (raw) {
      try {
        return new URL(raw, location.origin).href;
      } catch {
        return '';
      }
    }
    const id = detail.endpoint?.watchEndpoint?.videoId || detail.navigationEndpoint?.watchEndpoint?.videoId;
    return isVideoId(id) ? `https://www.youtube.com/watch?v=${id}` : '';
  }

  const observer = new MutationObserver(() => {
    if (state.mode !== 'selecting' || scanTimer) return;
    scanTimer = window.setTimeout(() => {
      scanTimer = 0;
      if (state.mode === 'selecting') {
        markCards();
        placeHud();
      }
    }, 400);
  });

  function syncObserver() {
    const want = state.mode === 'selecting';
    if (want && !observing) {
      observer.observe(document.documentElement, { childList: true, subtree: true });
      observing = true;
    } else if (!want && observing) {
      observer.disconnect();
      observing = false;
    }
  }

  document.addEventListener('click', onActivate, true);
  document.addEventListener('auxclick', onActivate, true);
  document.addEventListener('pointerdown', onActivate, true);
  document.addEventListener('keydown', onActivate, true);
  document.addEventListener('contextmenu', onContextMenu, true);
  document.addEventListener('click', hideMenu, true);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') hideMenu();
  });
  document.addEventListener(
    'yt-navigate-start',
    (event) => {
      if (!ready) return;
      const url = navigateUrl(event);
      if (!url || !isVideoPage(url)) return;
      if (openingSlice && extractVideoId(url) === openingSlice) return;
      if (state.mode === 'slicing' && extractVideoId(url) === state.slice?.videoId) return;
      if (state.mode !== 'selecting') return;
      event.preventDefault();
      event.stopImmediatePropagation();
    },
    true,
  );
  document.addEventListener('yt-navigate-finish', () => {
    if (ready) gate();
  });

  window.setInterval(() => {
    if (state.mode === 'selecting') {
      placeHud();
      markCards();
    }
  }, 1500);

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes.snaxxState) return;
    adopt(changes.snaxxState.newValue);
    if (ready) gate();
  });

  chrome.storage.local.get('snaxxState', (data) => {
    if (chrome.runtime.lastError) {
      openExtensionPage('locked');
      return;
    }
    adopt(data.snaxxState);
    ready = true;
    gate();
  });
})();
