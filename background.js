import {
  addSlice,
  beginLiveSlice,
  beginSelecting,
  beginSlice,
  cancelSlice,
  lockLiveSlice,
  decide,
  DEFAULT_STATE,
  getState,
  isYoutubeUrl,
  lockedPageUrl,
  saveState,
  slicePageUrl,
  snackingPageUrl,
  STORAGE_KEY,
  toggleVideo,
  usedSeconds,
} from './lib/state.js';

/** @type {Promise<void>} */
let queue = Promise.resolve();

/** @param {() => Promise<unknown>} task */
function enqueue(task) {
  const run = queue.then(task, task);
  queue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

const EMBED_REFERRER_RULE_ID = 1;

async function installEmbedReferrerRule() {
  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: [EMBED_REFERRER_RULE_ID],
    addRules: [
      {
        id: EMBED_REFERRER_RULE_ID,
        priority: 1,
        action: {
          type: 'modifyHeaders',
          requestHeaders: [{ header: 'Referer', operation: 'set', value: 'https://example.com/' }],
        },
        condition: {
          regexFilter: '^https://([a-z0-9-]+\\.)?(youtube\\.com|youtube-nocookie\\.com)/embed/',
          resourceTypes: ['sub_frame'],
        },
      },
    ],
  });
}

const YOUTUBE_TABS = [
  '*://*.youtube.com/*',
  '*://youtube.com/*',
  '*://*.youtube-nocookie.com/*',
  '*://youtube-nocookie.com/*',
  '*://youtu.be/*',
];

function pages() {
  return {
    locked: lockedPageUrl(),
    snacking: snackingPageUrl(),
    slice: (video) => slicePageUrl(video.videoId),
  };
}

/** @param {import('./lib/state.js').SnaxxState} state */
async function paintBadge(state) {
  let text = '';
  if (state.mode === 'selecting' || state.mode === 'slicing') {
    const left = Math.max(0, state.timeLimitSeconds - usedSeconds(state.bowl));
    text = left >= 3600 ? `${Math.floor(left / 3600)}h` : `${Math.ceil(left / 60)}m`;
  } else if (state.mode === 'snacking') {
    text = String(state.bowl.length);
  }
  await chrome.action.setBadgeText({ text });
  await chrome.action.setBadgeBackgroundColor({ color: '#e8a317' });
  if (chrome.action.setBadgeTextColor) {
    await chrome.action.setBadgeTextColor({ color: '#1a1208' });
  }
  const title =
    state.mode === 'selecting'
      ? 'snaxx: filling the bowl'
      : state.mode === 'slicing'
        ? 'snaxx: slicing a video'
        : state.mode === 'snacking'
          ? 'snaxx: snacking'
          : 'snaxx: locked in';
  await chrome.action.setTitle({ title });
}

/**
 * @param {number} tabId
 * @param {string} url
 */
async function enforce(tabId, url) {
  if (!url || !isYoutubeUrl(url)) return;
  const state = await getState();
  const action = decide(state, url, pages());
  if (action.type === 'allow' || action.type === 'ignore') return;

  if (action.type === 'redirect') {
    if (!action.url || url === action.url) return;
    try {
      await chrome.tabs.update(tabId, { url: action.url });
    } catch {
      /* tab already closed */
    }
    return;
  }

  if (action.type === 'close') {
    try {
      await chrome.tabs.remove(tabId);
    } catch {
      try {
        await chrome.tabs.update(tabId, { url: pages().snacking });
      } catch {
        /* tab already gone */
      }
    }
  }
}

async function enforceOpenYoutubeTabs() {
  const tabs = await chrome.tabs.query({ url: YOUTUBE_TABS });
  for (const tab of tabs) {
    if (tab.id && tab.url) await enforce(tab.id, tab.url);
  }
}

/**
 * @param {number | undefined} tabId
 * @param {string} url
 */
async function openIn(tabId, url) {
  if (tabId) await chrome.tabs.update(tabId, { url });
  else await chrome.tabs.create({ url });
}

/**
 * @param {chrome.runtime.MessageSender} sender
 */
async function finishSnacking(sender) {
  const state = await saveState({ mode: 'locked', timeLimitSeconds: 0, bowl: [] });
  await paintBadge(state);
  await enforceOpenYoutubeTabs();
  if (!isYoutubeUrl(sender.tab?.url || '')) await openIn(sender.tab?.id, lockedPageUrl());
  return { ok: true, state };
}

/**
 * @param {any} message
 * @param {chrome.runtime.MessageSender} sender
 */
async function handle(message, sender) {
  const state = await getState();

  if (message?.type === 'SNAXX_GET_STATE') return state;

  if (message?.type === 'SNAXX_BEGIN_SELECTING') {
    const result = beginSelecting(state, message.timeLimitSeconds);
    if (!result.ok) return result;
    const next = await saveState(result.state);
    await paintBadge(next);
    await enforceOpenYoutubeTabs();
    await openIn(sender.tab?.id, 'https://www.youtube.com/');
    return { ok: true, state: next };
  }

  if (message?.type === 'SNAXX_TOGGLE_VIDEO') {
    const result = toggleVideo(state, message.video || {});
    if (result.ok && (result.reason === 'added' || result.reason === 'removed')) {
      result.state = await saveState(result.state);
      await paintBadge(result.state);
    }
    return result;
  }

  if (message?.type === 'SNAXX_LIVE_SLICE') {
    const result = beginLiveSlice(state, message.video || {});
    if (!result.ok) return result;
    const next = await saveState(result.state);
    await paintBadge(next);
    const id = next.bowl[0]?.videoId;
    if (id) await openIn(sender.tab?.id, slicePageUrl(id));
    await enforceOpenYoutubeTabs();
    return { ok: true, state: next };
  }

  if (message?.type === 'SNAXX_LOCK_LIVE_SLICE') {
    const result = lockLiveSlice(state, message.videoId, message.startSeconds);
    if (!result.ok) return result;
    const next = await saveState(result.state);
    await paintBadge(next);
    return { ok: true, state: next };
  }

  if (message?.type === 'SNAXX_BEGIN_SLICE') {
    const result = beginSlice(state, message.video || {});
    if (!result.ok) return result;
    const next = await saveState(result.state);
    await paintBadge(next);
    const id = next.slice?.videoId;
    if (id) await openIn(sender.tab?.id, `https://www.youtube.com/watch?v=${id}`);
    return { ok: true, state: next };
  }

  if (message?.type === 'SNAXX_CANCEL_SLICE') {
    const result = cancelSlice(state);
    if (!result.ok) return result;
    const next = await saveState(result.state);
    await paintBadge(next);
    await openIn(sender.tab?.id, 'https://www.youtube.com/');
    return { ok: true, state: next };
  }

  if (message?.type === 'SNAXX_ADD_SLICE') {
    const result = addSlice(state, message.change || {});
    if (!result.ok) return result;
    const next = await saveState(result.state);
    await paintBadge(next);
    await enforceOpenYoutubeTabs();
    await openIn(sender.tab?.id, 'https://www.youtube.com/');
    return { ok: true, state: next };
  }

  if (message?.type === 'SNAXX_BEGIN_SNACKING') {
    if (state.mode !== 'selecting') return { ok: false, reason: 'not-selecting', state };
    if (state.bowl.length === 0) return { ok: false, reason: 'empty', state };
    const next = await saveState({ ...state, mode: 'snacking' });
    await paintBadge(next);
    await enforceOpenYoutubeTabs();
    await openIn(sender.tab?.id, snackingPageUrl());
    return { ok: true, state: next };
  }

  if (message?.type === 'SNAXX_OPEN_PAGE') {
    const url =
      message.target === 'snacking'
        ? snackingPageUrl()
        : message.target === 'slice' && message.videoId
          ? slicePageUrl(message.videoId)
          : lockedPageUrl();
    await openIn(sender.tab?.id, url);
    return { ok: true };
  }

  if (message?.type === 'SNAXX_CLOSE_TAB') {
    if (sender.tab?.id) {
      try {
        await chrome.tabs.remove(sender.tab.id);
      } catch {
        /* already closed */
      }
    }
    return { ok: true };
  }

  if (message?.type === 'SNAXX_FINISH') return finishSnacking(sender);

  return { ok: false, reason: 'unknown', state };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  enqueue(() => handle(message, sender))
    .then((result) => sendResponse(result))
    .catch((error) => sendResponse({ ok: false, reason: 'error', message: String(error) }));
  return true;
});

function onNavigation(details) {
  if (details.frameId !== 0) return;
  enqueue(() => enforce(details.tabId, details.url));
}

chrome.webNavigation.onCommitted.addListener(onNavigation);
chrome.webNavigation.onHistoryStateUpdated.addListener(onNavigation);

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (!changeInfo.url && changeInfo.status !== 'loading') return;
  const url = changeInfo.url || tab.url;
  if (!url) return;
  enqueue(() => enforce(tabId, url));
});

chrome.action.onClicked.addListener((tab) => {
  enqueue(async () => {
    const state = await getState();
    const url =
      state.mode === 'snacking'
        ? snackingPageUrl()
        : state.mode === 'slicing' && state.slice?.videoId
          ? `https://www.youtube.com/watch?v=${state.slice.videoId}`
          : state.mode === 'selecting'
            ? 'https://www.youtube.com/'
            : lockedPageUrl();
    const current = tab?.url || '';
    const ownPage = current.startsWith(chrome.runtime.getURL(''));
    if (tab?.id && (isYoutubeUrl(current) || ownPage)) await chrome.tabs.update(tab.id, { url });
    else await chrome.tabs.create({ url });
  });
});

chrome.runtime.onInstalled.addListener((details) => {
  enqueue(async () => {
    await installEmbedReferrerRule();
    if (details.reason === 'install') await saveState(DEFAULT_STATE);
    const state = await getState();
    await paintBadge(state);
    await enforceOpenYoutubeTabs();
  });
});

enqueue(async () => {
  await installEmbedReferrerRule();
  const stored = await chrome.storage.local.get(STORAGE_KEY);
  if (!stored[STORAGE_KEY]) await saveState(DEFAULT_STATE);
  const state = await getState();
  await paintBadge(state);
  await enforceOpenYoutubeTabs();
});
