/**
 * @typedef {object} BowlVideo
 * @property {string} videoId
 * @property {string} title
 * @property {number} durationSeconds
 * @property {string} [author]
 * @property {number} [viewCount]
 * @property {string} [published]
 * @property {string} [avatar]
 * @property {number} [startSeconds]
 * @property {number} [endSeconds]
 * @property {boolean} [live]
 */

/** @typedef {'locked' | 'selecting' | 'snacking' | 'slicing'} SnaxxMode */

/**
 * @typedef {object} SnaxxState
 * @property {SnaxxMode} mode
 * @property {number} timeLimitSeconds
 * @property {BowlVideo[]} bowl
 * @property {BowlVideo} [slice]
 */

export const STORAGE_KEY = 'snaxxState';

export const MIN_LIMIT_SECONDS = 60;

/** @type {SnaxxState} */
export const DEFAULT_STATE = {
  mode: 'locked',
  timeLimitSeconds: 0,
  bowl: [],
};

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const DESKTOP_HOSTS = new Set(['www.youtube.com', 'youtube.com']);

/** @param {string} hostname */
export function isYoutubeHost(hostname) {
  const host = String(hostname || '')
    .toLowerCase()
    .replace(/\.$/, '');
  if (host === 'studio.youtube.com') return false;
  if (host === 'youtu.be') return true;
  if (host === 'youtube.com' || host.endsWith('.youtube.com')) return true;
  if (host === 'youtube-nocookie.com' || host.endsWith('.youtube-nocookie.com')) return true;
  return false;
}

/** @param {string | null | undefined} id */
export function isVideoId(id) {
  return typeof id === 'string' && VIDEO_ID.test(id);
}

/** @param {unknown} raw */
export function normalizeState(raw) {
  const rawMode = raw && typeof raw === 'object' ? raw.mode : '';
  const mode =
    rawMode === 'modifying'
      ? 'slicing'
      : rawMode === 'locked' || rawMode === 'selecting' || rawMode === 'snacking' || rawMode === 'slicing'
        ? rawMode
        : 'locked';

  if (mode === 'locked') return { mode: 'locked', timeLimitSeconds: 0, bowl: [] };

  let timeLimitSeconds = Math.round(Number(raw.timeLimitSeconds) || 0);
  if (!Number.isFinite(timeLimitSeconds) || timeLimitSeconds < 0) timeLimitSeconds = 0;

  /** @type {BowlVideo[]} */
  const bowl = [];
  const seen = new Set();
  const items = Array.isArray(raw.bowl) ? raw.bowl : [];
  for (const item of items) {
    if (!item || !isVideoId(item.videoId) || seen.has(item.videoId)) continue;
    const durationSeconds = storedDuration(item);
    if (durationSeconds == null) continue;
    seen.add(item.videoId);
    bowl.push(bowlVideo(item, durationSeconds));
  }

  if (mode === 'slicing') {
    const source =
      raw.slice && typeof raw.slice === 'object'
        ? raw.slice
        : raw.modify && typeof raw.modify === 'object'
          ? raw.modify
          : null;
    const durationSeconds = source ? storedDuration(source) : null;
    if (source && isVideoId(source.videoId) && durationSeconds != null) {
      return { mode, timeLimitSeconds, bowl, slice: bowlVideo(source, durationSeconds) };
    }
    return { mode: 'selecting', timeLimitSeconds, bowl };
  }

  return { mode, timeLimitSeconds, bowl };
}

/**
 * @param {{ videoId?: string, title?: string, durationSeconds?: number, author?: string, viewCount?: number, published?: string, avatar?: string }} item
 * @param {number} durationSeconds
 * @returns {BowlVideo}
 */
function bowlVideo(item, durationSeconds) {
  /** @type {BowlVideo} */
  const video = {
    videoId: item.videoId,
    title: cleanBowlTitle(item.title, item.author),
    durationSeconds,
  };
  const author = String(item.author || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  if (author) video.author = author;
  const viewCount = Math.round(Number(item.viewCount));
  if (Number.isFinite(viewCount) && viewCount >= 0 && item.viewCount != null && item.viewCount !== '') {
    video.viewCount = viewCount;
  }
  const published = String(item.published || '');
  if (/^\d{4}-\d{2}-\d{2}$/.test(published)) video.published = published;
  const avatar = creatorAvatar(item.avatar);
  if (avatar) video.avatar = avatar;
  if (item.live) {
    video.live = true;
    const start = Math.round(Number(item.startSeconds));
    const end = Math.round(Number(item.endSeconds));
    const sliceStart = Number.isFinite(start) && start > 0 ? start : 0;
    if (Number.isFinite(end) && end > sliceStart) {
      if (sliceStart > 0) video.startSeconds = sliceStart;
      video.endSeconds = end;
      video.durationSeconds = Math.max(durationSeconds, end, 1);
    }
  } else {
    const slice = sliceBounds(item, durationSeconds);
    if (slice.start > 0) video.startSeconds = slice.start;
    if (slice.end < durationSeconds) video.endSeconds = slice.end;
  }
  return video;
}

/** @param {{ live?: boolean, durationSeconds?: number, endSeconds?: number }} item */
function storedDuration(item) {
  const durationSeconds = Math.round(Number(item?.durationSeconds));
  if (item?.live) {
    const end = Math.round(Number(item.endSeconds));
    const known = Number.isFinite(durationSeconds) && durationSeconds > 0 ? durationSeconds : 0;
    const sliced = Number.isFinite(end) && end > 0 ? end : 0;
    return Math.max(known, sliced, 1);
  }
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0 || durationSeconds > 24 * 60 * 60) return null;
  return durationSeconds;
}

/** @param {BowlVideo | null | undefined} video */
export function isSliced(video) {
  if (!video) return false;
  if (video.live) return Number(video.endSeconds) > 0;
  const duration = Math.round(Number(video.durationSeconds) || 0);
  const { start, end } = sliceBounds(video, duration);
  return start > 0 || end < duration;
}

/**
 * @param {{ startSeconds?: number, endSeconds?: number, live?: boolean }} item
 * @param {number} durationSeconds
 */
export function sliceBounds(item, durationSeconds) {
  let start = Math.round(Number(item?.startSeconds));
  let end = Math.round(Number(item?.endSeconds));
  if (!Number.isFinite(start) || start < 0) start = 0;
  if (item?.live) {
    if (!Number.isFinite(end) || end <= start) end = start + 1;
    return { start, end };
  }
  if (!Number.isFinite(end) || end <= 0) end = durationSeconds;
  if (start >= durationSeconds) start = 0;
  if (end > durationSeconds) end = durationSeconds;
  if (end - start < 1) {
    start = 0;
    end = durationSeconds;
  }
  return { start, end };
}

/** Seconds this video takes out of the bowl after a slice. */
export function bowlSeconds(video) {
  const duration = Math.round(Number(video?.durationSeconds) || 0);
  const { start, end } = sliceBounds(video || {}, duration);
  return Math.max(1, end - start);
}

/** @param {unknown} value */
function creatorAvatar(value) {
  const url = jsonString(String(value || ''))
    .replace(/\\u0026/g, '&')
    .replace(/\\+/g, '')
    .trim();
  if (!/^https:\/\/yt3\.(?:ggpht|googleusercontent)\.com\/[^\s"'<>]{8,}$/.test(url)) return '';
  return url.replace(/=s\d+(-|$)/, '=s88$1').slice(0, 500);
}

/**
 * Card text often glues the clock, title, creator, views, and date into one string.
 * @param {unknown} title
 * @param {unknown} author
 */
function cleanBowlTitle(title, author) {
  let text = String(title || '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\d{1,3}:\d{2}(?::\d{2})?(?:\s+|(?=\S))/, '');
  text = text.replace(
    /\s*[\d,.]+(?:\.\d+)?\s*[KMB]?(?:\s+views?)?\s+\d+\s*(?:mo|seconds?|minutes?|hours?|days?|weeks?|months?|years?|s|m|h|d|w|y)\s+ago$/i,
    '',
  );
  const name = String(author || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (name && text.length > name.length + 1) {
    const end = text.slice(-name.length);
    const before = text[text.length - name.length - 1];
    if (end.toLowerCase() === name.toLowerCase() && before && !/\s/.test(before)) {
      text = text.slice(0, -name.length);
    }
  }
  text = text.replace(/\s+/g, ' ').trim().slice(0, 180);
  return text || 'Untitled video';
}

/** A badge clock or a spoken length is not a video title. */
export function isDurationTitle(title) {
  const text = String(title || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text || /^untitled video$/i.test(text)) return true;
  if (/^\d{1,3}:\d{2}(?::\d{2})?$/.test(text)) return true;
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

/** @param {string} raw */
function jsonString(raw) {
  if (!raw) return '';
  try {
    return JSON.parse(`"${raw}"`);
  } catch {
    return raw;
  }
}

/**
 * Pull title, length, creator, views, and publish date out of a watch-page response.
 * @param {string} html
 */
export function parseWatchPage(html) {
  const text = String(html || '');
  const idx = text.indexOf('"videoDetails"');
  const head = idx >= 0 ? text.slice(idx, idx + 12000) : '';
  const live = /"isLive"\s*:\s*true/.test(head) || /"isUpcoming"\s*:\s*true/.test(head);
  const length = /"lengthSeconds":"(\d+)"/.exec(head);
  const views = /"viewCount":"(\d+)"/.exec(head);
  const published = /"publishDate":"(\d{4}-\d{2}-\d{2})/.exec(text) || /"uploadDate":"(\d{4}-\d{2}-\d{2})/.exec(text);
  return {
    live,
    durationSeconds: length ? Number(length[1]) : 0,
    title: jsonString((/"title":"((?:\\.|[^"\\])*)"/.exec(head) || [])[1] || '')
      .replace(/\s+/g, ' ')
      .trim(),
    author: jsonString((/"author":"((?:\\.|[^"\\])*)"/.exec(head) || [])[1] || '')
      .replace(/\s+/g, ' ')
      .trim(),
    viewCount: views ? Number(views[1]) : null,
    published: published ? published[1] : '',
    avatar: creatorAvatar(ownerAvatar(text)),
  };
}

/** @param {string} html */
function ownerAvatar(html) {
  const at = html.indexOf('"videoOwnerRenderer":{');
  if (at < 0) return '';
  const chunk = html.slice(at, at + 900);
  const match = /"url":"((?:\\.|[^"\\])*)"/.exec(chunk);
  return match ? match[1] : '';
}

/** @param {number} count */
export function formatViews(count) {
  const value = Number(count);
  if (!Number.isFinite(value) || value < 0) return '';
  const compact = (n, suffix) => {
    const rounded = n >= 10 ? Math.round(n) : Math.round(n * 10) / 10;
    return `${String(rounded).replace(/\.0$/, '')}${suffix}`;
  };
  if (value < 1000) return String(Math.round(value));
  if (value < 1_000_000) return compact(value / 1000, 'K');
  if (value < 1_000_000_000) return compact(value / 1_000_000, 'M');
  return compact(value / 1_000_000_000, 'B');
}

/**
 * @param {string} published YYYY-MM-DD
 * @param {number} [now]
 */
export function formatAgo(published, now = Date.now()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(published || '')) return '';
  const then = Date.parse(`${published}T00:00:00Z`);
  if (!Number.isFinite(then)) return '';
  const seconds = Math.max(0, (now - then) / 1000);
  const steps = [
    [31557600, 'y'],
    [2629800, 'mo'],
    [604800, 'w'],
    [86400, 'd'],
    [3600, 'h'],
    [60, 'm'],
  ];
  for (const [size, label] of steps) {
    const count = Math.floor(seconds / size);
    if (count >= 1) return `${count}${label} ago`;
  }
  return 'just now';
}

/** @returns {Promise<SnaxxState>} */
export function getState() {
  return new Promise((resolve) => {
    chrome.storage.local.get(STORAGE_KEY, (data) => {
      resolve(normalizeState(data[STORAGE_KEY]));
    });
  });
}

/** @param {SnaxxState} state */
export function saveState(state) {
  const next = normalizeState(state);
  return new Promise((resolve) => {
    chrome.storage.local.set({ [STORAGE_KEY]: next }, () => resolve(next));
  });
}

/** @param {BowlVideo[]} bowl */
export function usedSeconds(bowl) {
  return bowl.reduce((sum, video) => sum + bowlSeconds(video), 0);
}

/** @param {number} seconds */
export function formatClock(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m);
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** @param {string} text */
export function parseClock(text) {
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

/**
 * Duration at the end of a YouTube accessible name, such as "3 minutes, 33 seconds".
 * @param {string} label
 */
export function parseAriaDuration(label) {
  if (!label) return null;
  const text = String(label).replace(/\s+/g, ' ').trim();
  const patterns = [
    { re: /(\d+)\s+hours?[, ]+(\d+)\s+minutes?[, ]+(\d+)\s+seconds?$/i, pick: (m) => +m[1] * 3600 + +m[2] * 60 + +m[3] },
    { re: /(\d+)\s+hours?[, ]+(\d+)\s+minutes?$/i, pick: (m) => +m[1] * 3600 + +m[2] * 60 },
    { re: /(\d+)\s+hours?[, ]+(\d+)\s+seconds?$/i, pick: (m) => +m[1] * 3600 + +m[2] },
    { re: /(\d+)\s+hours?$/i, pick: (m) => +m[1] * 3600 },
    { re: /(\d+)\s+minutes?[, ]+(\d+)\s+seconds?$/i, pick: (m) => +m[1] * 60 + +m[2] },
    { re: /(\d+)\s+minutes?$/i, pick: (m) => +m[1] * 60 },
    { re: /(\d+)\s+seconds?$/i, pick: (m) => +m[1] },
  ];
  for (const pattern of patterns) {
    const match = text.match(pattern.re);
    if (!match) continue;
    const seconds = pattern.pick(match);
    if (seconds > 0 && seconds <= 24 * 60 * 60) return seconds;
  }
  return null;
}

/** @param {string} url */
export function extractVideoId(url) {
  try {
    const parsed = new URL(url);
    if (!isYoutubeHost(parsed.hostname)) return null;
    const host = parsed.hostname.replace(/^www\./, '');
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
    return null;
  } catch {
    return null;
  }
}

/** @param {string} url */
export function isYoutubeUrl(url) {
  try {
    return isYoutubeHost(new URL(url).hostname);
  } catch {
    return false;
  }
}

/** @param {string} url */
export function isWatchUrl(url) {
  if (!extractVideoId(url)) return false;
  try {
    const parsed = new URL(url);
    if (parsed.hostname === 'youtu.be') return true;
    return /^\/(watch|shorts|embed|live|v)(\/|$)/.test(parsed.pathname);
  } catch {
    return false;
  }
}

/**
 * @param {string} url
 * @param {string} id
 */
export function cleanWatchUrl(url, id) {
  let timestamp = '';
  try {
    const raw = new URL(url).searchParams.get('t');
    if (raw && /^[\dhmst]+$/.test(raw)) timestamp = `&t=${raw}`;
  } catch {
    /* ignore */
  }
  return `https://www.youtube.com/watch?v=${id}${timestamp}`;
}

/**
 * @param {string} url
 * @param {string} id
 */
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

/**
 * Where a YouTube navigation is allowed to go.
 * @param {SnaxxState} state
 * @param {string} url
 * @param {{ locked: string, snacking: string }} pages
 */
export function decide(state, url, pages) {
  if (!isYoutubeUrl(url)) return { type: 'ignore' };
  const current = normalizeState(state);

  if (current.mode === 'locked') return { type: 'redirect', url: pages.locked };

  if (current.mode === 'slicing') {
    const id = current.slice?.videoId;
    if (!id) return { type: 'redirect', url: 'https://www.youtube.com/' };
    if (extractVideoId(url) === id && isWatchUrl(url)) {
      if (!isCleanWatch(url, id)) return { type: 'redirect', url: cleanWatchUrl(url, id) };
      return { type: 'allow' };
    }
    return { type: 'redirect', url: `https://www.youtube.com/watch?v=${id}` };
  }

  if (current.mode === 'selecting') {
    if (isWatchUrl(url)) return { type: 'redirect', url: 'https://www.youtube.com/' };
    try {
      const host = new URL(url).hostname;
      if (!DESKTOP_HOSTS.has(host)) return { type: 'redirect', url: 'https://www.youtube.com/' };
    } catch {
      return { type: 'ignore' };
    }
    return { type: 'allow' };
  }

  const id = extractVideoId(url);
  const chosen = id ? current.bowl.find((video) => video.videoId === id) : null;
  if (chosen) {
    const target = typeof pages.slice === 'function' ? pages.slice(chosen) : pages.slice;
    return { type: 'redirect', url: target };
  }
  if (id && isWatchUrl(url)) return { type: 'close' };
  return { type: 'redirect', url: pages.snacking };
}

/**
 * @param {SnaxxState} state
 * @param {{ videoId?: string, title?: string, durationSeconds?: number, live?: boolean, author?: string, viewCount?: number, published?: string, avatar?: string }} video
 */
export function toggleVideo(state, video) {
  const current = normalizeState(state);
  if (current.mode !== 'selecting') return { ok: false, reason: 'not-selecting', state: current };

  const videoId = video?.videoId;
  if (!isVideoId(videoId)) return { ok: false, reason: 'bad-video', state: current };

  if (current.bowl.some((item) => item.videoId === videoId)) {
    return {
      ok: true,
      reason: 'removed',
      state: { ...current, bowl: current.bowl.filter((item) => item.videoId !== videoId) },
    };
  }

  if (video.live) return { ok: false, reason: 'live', state: current };

  const durationSeconds = Math.round(Number(video.durationSeconds));
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0 || durationSeconds > 24 * 60 * 60) {
    return { ok: false, reason: 'no-duration', state: current };
  }

  const remain = current.timeLimitSeconds - usedSeconds(current.bowl);
  if (bowlSeconds({ durationSeconds }) > remain) return { ok: false, reason: 'too-long', state: current };

  return {
    ok: true,
    reason: 'added',
    state: {
      ...current,
      bowl: [...current.bowl, bowlVideo({ ...video, videoId }, durationSeconds)],
    },
  };
}

/** @param {number} seconds */
export function beginSelecting(state, seconds) {
  const timeLimitSeconds = Math.round(Number(seconds));
  if (!Number.isFinite(timeLimitSeconds) || timeLimitSeconds < MIN_LIMIT_SECONDS) {
    return { ok: false, reason: 'bad-limit', state: normalizeState(state) };
  }
  return {
    ok: true,
    reason: 'selecting',
    state: { mode: 'selecting', timeLimitSeconds, bowl: [] },
  };
}

/**
 * @param {SnaxxState} state
 * @param {{ videoId?: string, title?: string, durationSeconds?: number, live?: boolean, author?: string, viewCount?: number, published?: string, avatar?: string }} video
 */
export function beginSlice(state, video) {
  const current = normalizeState(state);
  if (current.mode !== 'selecting' && current.mode !== 'slicing') {
    return { ok: false, reason: 'not-selecting', state: current };
  }
  if (!isVideoId(video?.videoId)) return { ok: false, reason: 'bad-video', state: current };
  if (video.live) return { ok: false, reason: 'live', state: current };
  const durationSeconds = storedDuration(video);
  if (durationSeconds == null) return { ok: false, reason: 'no-duration', state: current };
  const existing = current.bowl.find((item) => item.videoId === video.videoId);
  const slice = bowlVideo({ ...(existing || {}), ...video, videoId: video.videoId }, durationSeconds);
  return {
    ok: true,
    reason: 'slicing',
    state: {
      mode: 'slicing',
      timeLimitSeconds: current.timeLimitSeconds,
      bowl: current.bowl,
      slice,
    },
  };
}

/** @param {SnaxxState} state */
export function cancelSlice(state) {
  const current = normalizeState(state);
  if (current.mode !== 'slicing') return { ok: false, reason: 'not-slicing', state: current };
  return {
    ok: true,
    reason: 'selecting',
    state: { mode: 'selecting', timeLimitSeconds: current.timeLimitSeconds, bowl: current.bowl },
  };
}

/**
 * @param {SnaxxState} state
 * @param {{ startSeconds?: number, endSeconds?: number }} change
 */
export function addSlice(state, change) {
  const current = normalizeState(state);
  if (current.mode !== 'slicing' || !current.slice) {
    return { ok: false, reason: 'not-slicing', state: current };
  }
  const duration = current.slice.durationSeconds;
  const start = Math.round(Number(change?.startSeconds));
  const end = Math.round(Number(change?.endSeconds));
  const live = Boolean(current.slice.live);
  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start < 0 ||
    end - start < 1 ||
    (!live && end > duration)
  ) {
    return { ok: false, reason: 'bad-slice', state: current };
  }
  const nextVideo = bowlVideo({ ...current.slice, startSeconds: start, endSeconds: end }, duration);
  const previous = current.bowl.find((item) => item.videoId === nextVideo.videoId);
  const used = usedSeconds(current.bowl) - (previous ? bowlSeconds(previous) : 0);
  if (bowlSeconds(nextVideo) > current.timeLimitSeconds - used) {
    return { ok: false, reason: 'too-long', state: current };
  }
  const bowl = previous
    ? current.bowl.map((item) => (item.videoId === nextVideo.videoId ? nextVideo : item))
    : [...current.bowl, nextVideo];
  return {
    ok: true,
    reason: 'added',
    state: { mode: 'selecting', timeLimitSeconds: current.timeLimitSeconds, bowl },
  };
}

/**
 * Start a live slice: empty the bowl and keep only this live stream.
 * The player fills in the start time from the current live head.
 * @param {SnaxxState} state
 * @param {{ videoId?: string, title?: string, durationSeconds?: number, live?: boolean, author?: string, viewCount?: number, published?: string, avatar?: string }} video
 */
export function beginLiveSlice(state, video) {
  const current = normalizeState(state);
  if (current.mode !== 'selecting') return { ok: false, reason: 'not-selecting', state: current };
  if (!isVideoId(video?.videoId)) return { ok: false, reason: 'bad-video', state: current };
  if (!video.live) return { ok: false, reason: 'not-live', state: current };
  const durationSeconds = storedDuration({ ...video, live: true });
  const slice = bowlVideo({ ...video, live: true, videoId: video.videoId }, durationSeconds);
  delete slice.startSeconds;
  delete slice.endSeconds;
  return {
    ok: true,
    reason: 'live-slice',
    state: {
      mode: 'snacking',
      timeLimitSeconds: current.timeLimitSeconds,
      bowl: [slice],
    },
  };
}

/**
 * Lock a live slice to the current live head. The window is the bowl size.
 * A slice that already has an end stays where it was locked.
 * @param {SnaxxState} state
 * @param {string} videoId
 * @param {number} startSeconds
 */
export function lockLiveSlice(state, videoId, startSeconds) {
  const current = normalizeState(state);
  if (current.mode !== 'snacking') return { ok: false, reason: 'not-snacking', state: current };
  const video = current.bowl.find((item) => item.videoId === videoId);
  if (!video?.live) return { ok: false, reason: 'not-live', state: current };
  if (Number(video.endSeconds) > Number(video.startSeconds || 0)) {
    return { ok: true, reason: 'locked', state: current };
  }
  const start = Math.max(0, Math.round(Number(startSeconds)));
  if (!Number.isFinite(start)) return { ok: false, reason: 'bad-slice', state: current };
  const end = start + current.timeLimitSeconds;
  if (end - start < 1) return { ok: false, reason: 'bad-slice', state: current };
  const locked = bowlVideo({ ...video, startSeconds: start, endSeconds: end }, Math.max(video.durationSeconds, end));
  return {
    ok: true,
    reason: 'locked',
    state: {
      ...current,
      bowl: current.bowl.map((item) => (item.videoId === videoId ? locked : item)),
    },
  };
}

/** @param {string} videoId */
export function slicePageUrl(videoId) {
  return `${chrome.runtime.getURL('pages/slice.html')}?v=${encodeURIComponent(videoId)}`;
}

export function lockedPageUrl() {
  return chrome.runtime.getURL('pages/locked.html');
}

export function snackingPageUrl() {
  return chrome.runtime.getURL('pages/snacking.html');
}
