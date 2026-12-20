import {
  bowlSeconds,
  formatAgo,
  formatClock,
  formatViews,
  getState,
  isDurationTitle,
  normalizeState,
  parseWatchPage,
  saveState,
  slicePageUrl,
} from '../lib/state.js';

const list = document.getElementById('video-list');
const summary = document.getElementById('summary');
const empty = document.getElementById('empty');
const finish = document.getElementById('finish');
const actions = document.getElementById('actions');
const keep = document.getElementById('keep');
const mind = document.getElementById('mind');
const watch = document.getElementById('watch');

function render(raw) {
  const state = normalizeState(raw);
  if (state.mode === 'locked') {
    location.replace(chrome.runtime.getURL('pages/locked.html'));
    return;
  }
  if (state.mode === 'slicing' && state.slice?.videoId) {
    location.replace(`https://www.youtube.com/watch?v=${state.slice.videoId}`);
    return;
  }

  const reviewing = state.mode === 'selecting';
  if (actions) actions.hidden = !reviewing;
  if (finish) finish.hidden = reviewing;
  if (watch) watch.disabled = state.bowl.length === 0;

  const count = state.bowl.length;
  if (summary) summary.textContent = `${count} ${count === 1 ? 'video' : 'videos'}`;

  list?.replaceChildren();
  if (!count) {
    if (empty) {
      empty.hidden = false;
      empty.textContent = reviewing ? 'Nothing poured yet.' : 'The bowl is empty.';
    }
    return;
  }
  if (empty) empty.hidden = true;

  for (const video of state.bowl) {
    const item = document.createElement('li');
    const body = reviewing ? document.createElement('div') : document.createElement('a');
    body.className = 'card';
    if (!reviewing) {
      body.href = slicePageUrl(video.videoId);
    }

    const thumb = document.createElement('span');
    thumb.className = 'thumb';
    const image = document.createElement('img');
    image.alt = '';
    image.src = `https://i.ytimg.com/vi/${encodeURIComponent(video.videoId)}/hqdefault.jpg`;
    image.referrerPolicy = 'no-referrer';
    const time = document.createElement('span');
    time.className = 'time';
    time.textContent = formatClock(bowlSeconds(video));
    thumb.append(image, time);

    const copy = document.createElement('div');
    copy.className = 'copy';
    if (video.avatar) {
      const avatar = document.createElement('img');
      avatar.className = 'avatar';
      avatar.alt = '';
      avatar.src = video.avatar;
      avatar.referrerPolicy = 'no-referrer';
      avatar.addEventListener('error', () => avatar.remove());
      copy.append(avatar);
    }

    const blurb = document.createElement('div');
    blurb.className = 'blurb';
    const title = document.createElement('h2');
    title.textContent = video.title;

    const meta = document.createElement('p');
    meta.className = 'meta';
    if (video.author) {
      const by = document.createElement('span');
      by.className = 'by';
      by.textContent = video.author;
      meta.append(by);
    }
    if (video.viewCount != null) {
      const views = document.createElement('span');
      views.className = 'views';
      views.textContent = formatViews(video.viewCount);
      meta.append(views);
    }
    const ago = formatAgo(video.published);
    if (ago) {
      const when = document.createElement('span');
      when.className = 'when';
      when.textContent = ago;
      meta.append(when);
    }
    blurb.append(title, meta);
    copy.append(blurb);

    body.append(thumb, copy);
    if (reviewing) {
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'remove';
      remove.textContent = 'remove';
      remove.addEventListener('click', () => {
        chrome.runtime.sendMessage({
          type: 'SNAXX_TOGGLE_VIDEO',
          video: { videoId: video.videoId },
        });
      });
      body.append(remove);
    }
    item.append(body);
    list?.append(item);
  }
}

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

keep?.addEventListener('click', () => {
  location.assign('https://www.youtube.com/');
});

mind?.addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'SNAXX_FINISH' });
});

watch?.addEventListener('click', () => {
  if (watch.disabled) return;
  chrome.runtime.sendMessage({ type: 'SNAXX_BEGIN_SNACKING' });
});

const tried = new Set();
let enriching = false;

async function enrich(state) {
  const missing = state.bowl.filter(
    (video) =>
      !tried.has(video.videoId) &&
      (isDurationTitle(video.title) || !video.author || video.viewCount == null || !video.published || !video.avatar),
  );
  if (!missing.length || enriching) return;
  enriching = true;
  try {
    const found = new Map();
    await Promise.all(
      missing.map(async (video) => {
        tried.add(video.videoId);
        try {
          const response = await fetch(`https://www.youtube.com/watch?v=${video.videoId}`);
          if (!response.ok) return;
          const meta = parseWatchPage(await response.text());
          if (!meta || meta.live) return;
          found.set(video.videoId, meta);
        } catch {
          /* leave the card with whatever we already stored */
        }
      }),
    );
    if (!found.size) return;
    const latest = await getState();
    let changed = false;
    const bowl = latest.bowl.map((video) => {
      const meta = found.get(video.videoId);
      if (!meta) return video;
      const next = { ...video };
      if (isDurationTitle(next.title) && meta.title && !isDurationTitle(meta.title)) {
        next.title = meta.title;
        changed = true;
      }
      if (!next.author && meta.author) {
        next.author = meta.author;
        changed = true;
      }
      if (next.viewCount == null && meta.viewCount != null) {
        next.viewCount = meta.viewCount;
        changed = true;
      }
      if (!next.published && meta.published) {
        next.published = meta.published;
        changed = true;
      }
      if (!next.avatar && meta.avatar) {
        next.avatar = meta.avatar;
        changed = true;
      }
      return next;
    });
    if (changed) await saveState({ ...latest, bowl });
  } finally {
    enriching = false;
  }
}

const initial = await getState();
render(initial);
enrich(initial);

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes.snaxxState) return;
  const next = normalizeState(changes.snaxxState.newValue);
  render(next);
  enrich(next);
});
