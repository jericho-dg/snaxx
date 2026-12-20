import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addSlice,
  beginLiveSlice,
  beginSelecting,
  beginSlice,
  bowlSeconds,
  cancelSlice,
  lockLiveSlice,
  decide,
  extractVideoId,
  formatAgo,
  formatViews,
  isDurationTitle,
  isYoutubeUrl,
  normalizeState,
  parseAriaDuration,
  parseClock,
  parseWatchPage,
  toggleVideo,
  usedSeconds,
} from '../lib/state.js';

const pages = {
  locked: 'locked.html',
  snacking: 'bowl.html',
  slice: (video) => `slice.html?v=${video.videoId}`,
};
const id = 'dQw4w9WgXcQ';
const other = 'abcdefghijk';

function selecting(limit = 600, bowl = []) {
  return { mode: 'selecting', timeLimitSeconds: limit, bowl };
}

function snacking(bowl) {
  return { mode: 'snacking', timeLimitSeconds: 600, bowl };
}

test('parseClock reads minute and hour badges', () => {
  assert.equal(parseClock('3:33'), 213);
  assert.equal(parseClock('0:05'), 5);
  assert.equal(parseClock('1:02:03'), 3723);
  assert.equal(parseClock('1:60'), null);
  assert.equal(parseClock('1:02:60'), null);
  assert.equal(parseClock('LIVE'), null);
  assert.equal(parseClock('0:00'), null);
});

test('parseAriaDuration uses the trailing length, not "minutes ago"', () => {
  assert.equal(parseAriaDuration('Hello by Bob 3 minutes, 33 seconds'), 213);
  assert.equal(parseAriaDuration('Hello by Bob 1 hour, 2 minutes, 3 seconds'), 3723);
  assert.equal(parseAriaDuration('Hello by Bob 45 seconds'), 45);
  assert.equal(parseAriaDuration('Hello by Bob 2 hours'), 7200);
  assert.equal(parseAriaDuration('Posted 3 minutes ago'), null);
  assert.equal(parseAriaDuration('no time here'), null);
});

test('extractVideoId understands watch, shorts, embeds, and youtu.be', () => {
  assert.equal(extractVideoId(`https://www.youtube.com/watch?v=${id}`), id);
  assert.equal(extractVideoId(`https://youtu.be/${id}?t=4`), id);
  assert.equal(extractVideoId(`https://www.youtube.com/shorts/${id}`), id);
  assert.equal(extractVideoId(`https://www.youtube-nocookie.com/embed/${id}`), id);
  assert.equal(extractVideoId('https://studio.youtube.com/'), null);
  assert.equal(extractVideoId('https://example.com/watch?v=' + id), null);
  assert.equal(isYoutubeUrl('https://music.youtube.com/'), true);
  assert.equal(isYoutubeUrl('https://studio.youtube.com/'), false);
  assert.equal(isYoutubeUrl('https://www.youtube-nocookie.com/embed/' + id), true);
});

test('locked mode sends every YouTube url to the lock page', () => {
  const locked = normalizeState(null);
  assert.equal(locked.mode, 'locked');
  assert.deepEqual(decide(locked, `https://www.youtube.com/watch?v=${id}`, pages), {
    type: 'redirect',
    url: 'locked.html',
  });
  assert.deepEqual(decide(locked, 'https://studio.youtube.com/channel/x', pages), { type: 'ignore' });
  assert.deepEqual(decide(locked, 'https://example.com/', pages), { type: 'ignore' });
});

test('selecting mode can browse YouTube and cannot open a watch page', () => {
  const state = selecting();
  assert.deepEqual(decide(state, 'https://www.youtube.com/feed/subscriptions', pages), { type: 'allow' });
  assert.deepEqual(decide(state, `https://www.youtube.com/watch?v=${id}`, pages), {
    type: 'redirect',
    url: 'https://www.youtube.com/',
  });
  assert.deepEqual(decide(state, 'https://music.youtube.com/', pages), {
    type: 'redirect',
    url: 'https://www.youtube.com/',
  });
});

test('snacking mode only opens videos in the bowl', () => {
  const bowl = [{ videoId: id, title: 'One', durationSeconds: 200 }];
  const state = snacking(bowl);
  assert.deepEqual(decide(state, `https://www.youtube.com/watch?v=${id}&t=30`, pages), {
    type: 'redirect',
    url: `slice.html?v=${id}`,
  });
  assert.deepEqual(decide(state, `https://www.youtube.com/watch?v=${id}&list=PL123`, pages), {
    type: 'redirect',
    url: `slice.html?v=${id}`,
  });
  assert.deepEqual(decide(state, `https://www.youtube.com/shorts/${id}`, pages), {
    type: 'redirect',
    url: `slice.html?v=${id}`,
  });
  assert.deepEqual(decide(state, `https://www.youtube.com/watch?v=${other}`, pages), { type: 'close' });
  assert.deepEqual(decide(state, 'https://www.youtube.com/results?search_query=chips', pages), {
    type: 'redirect',
    url: 'bowl.html',
  });
});

test('the bowl rejects videos that do not fit and can pour them back', () => {
  const started = beginSelecting(normalizeState(null), 600);
  assert.equal(started.ok, true);
  const exact = toggleVideo(started.state, {
    videoId: id,
    title: 'Exact',
    durationSeconds: 600,
    author: 'emmy',
    viewCount: 3_800_000,
    published: '2025-12-01',
  });
  assert.equal(exact.reason, 'added');
  assert.equal(usedSeconds(exact.state.bowl), 600);
  const kept = normalizeState(exact.state).bowl[0];
  assert.deepEqual(
    { author: kept.author, viewCount: kept.viewCount, published: kept.published },
    { author: 'emmy', viewCount: 3_800_000, published: '2025-12-01' },
  );
  const overflow = toggleVideo(exact.state, { videoId: other, title: 'Nope', durationSeconds: 1 });
  assert.equal(overflow.reason, 'too-long');
  assert.equal(overflow.state.bowl.length, 1);
  const removed = toggleVideo(exact.state, { videoId: id });
  assert.equal(removed.reason, 'removed');
  assert.equal(removed.state.bowl.length, 0);
  const live = toggleVideo(started.state, { videoId: other, live: true, durationSeconds: 10 });
  assert.equal(live.reason, 'live');
  assert.equal(live.state.bowl.length, 0);
});

test('watch pages yield a creator, view count, and date', () => {
  const html =
    '{"videoDetails":{"videoId":"dQw4w9WgXcQ","title":"Never Gonna","lengthSeconds":"212","author":"Rick Astley","viewCount":"3800000","isLiveContent":true}} "publishDate":"2009-10-25" "videoOwnerRenderer":{"thumbnail":{"thumbnails":[{"url":"https://yt3.ggpht.com/avatar=s48-c-k-c0x00ffffff-no-rj","width":48,"height":48}]}}';
  const meta = parseWatchPage(html);
  assert.equal(meta.live, false);
  assert.equal(meta.author, 'Rick Astley');
  assert.equal(meta.viewCount, 3800000);
  assert.equal(meta.published, '2009-10-25');
  assert.equal(meta.avatar, 'https://yt3.ggpht.com/avatar=s88-c-k-c0x00ffffff-no-rj');
  assert.equal(formatViews(meta.viewCount), '3.8M');
  assert.equal(formatAgo('2009-10-25', Date.parse('2026-12-16T00:00:00Z')), '17y ago');
});

test('a glued card label keeps only the video title', () => {
  const state = normalizeState({
    mode: 'snacking',
    timeLimitSeconds: 1800,
    bowl: [
      {
        videoId: id,
        title: '1:03If I Lose it AllBoba 7.1M 4y ago',
        durationSeconds: 63,
        author: 'Boba',
        viewCount: 7_100_000,
        published: '2022-12-01',
      },
    ],
  });
  assert.equal(state.bowl[0].title, 'If I Lose it All');
});

test('a clock in front of a title is removed, and a clock alone is not a title', () => {
  assert.equal(isDurationTitle('1:03'), true);
  assert.equal(isDurationTitle('1:02:03'), true);
  assert.equal(isDurationTitle('3 minutes, 21 seconds'), true);
  assert.equal(isDurationTitle('Untitled video'), true);
  assert.equal(isDurationTitle('If I Lose it All'), false);
  assert.equal(isDurationTitle('4:44'), true);
  const state = normalizeState({
    mode: 'snacking',
    timeLimitSeconds: 8 * 60 * 60,
    bowl: [{ videoId: id, title: '1:03 If I Lose it All', durationSeconds: 63 }],
  });
  assert.equal(state.bowl[0].title, 'If I Lose it All');
  const clockOnly = normalizeState({
    mode: 'snacking',
    timeLimitSeconds: 600,
    bowl: [{ videoId: id, title: '1:03', durationSeconds: 63 }],
  });
  assert.equal(isDurationTitle(clockOnly.bowl[0].title), true);
});

test('slice mode keeps a portion of a video when that portion fits', () => {
  const started = beginSelecting(normalizeState(null), 600).state;
  const opened = beginSlice(started, { videoId: id, title: 'Long one', durationSeconds: 900 });
  assert.equal(opened.ok, true);
  assert.equal(opened.state.mode, 'slicing');
  assert.deepEqual(decide(opened.state, `https://www.youtube.com/watch?v=${id}`, pages), { type: 'allow' });
  assert.deepEqual(decide(opened.state, 'https://www.youtube.com/', pages), {
    type: 'redirect',
    url: `https://www.youtube.com/watch?v=${id}`,
  });
  const whole = addSlice(opened.state, { startSeconds: 0, endSeconds: 900 });
  assert.equal(whole.reason, 'too-long');
  assert.equal(whole.state.mode, 'slicing');
  const sliced = addSlice(opened.state, { startSeconds: 60, endSeconds: 360 });
  assert.equal(sliced.reason, 'added');
  assert.equal(sliced.state.mode, 'selecting');
  assert.equal(sliced.state.bowl[0].startSeconds, 60);
  assert.equal(sliced.state.bowl[0].endSeconds, 360);
  assert.equal(sliced.state.bowl[0].speed, undefined);
  assert.equal(bowlSeconds(sliced.state.bowl[0]), 300);
  const watching = { ...sliced.state, mode: 'snacking' };
  assert.deepEqual(decide(watching, `https://www.youtube.com/watch?v=${id}`, pages), {
    type: 'redirect',
    url: `slice.html?v=${id}`,
  });
  const cancelled = cancelSlice(opened.state);
  assert.equal(cancelled.state.mode, 'selecting');
  assert.equal(cancelled.state.bowl.length, 0);
});

test('a live slice empties the bowl and locks to the current live time', () => {
  const started = beginSelecting(normalizeState(null), 600).state;
  const filled = toggleVideo(started, { videoId: other, title: 'Already poured', durationSeconds: 120 });
  assert.equal(filled.reason, 'added');
  const refused = beginSlice(filled.state, { videoId: id, title: 'Live one', live: true, durationSeconds: 0 });
  assert.equal(refused.reason, 'live');
  const opened = beginLiveSlice(filled.state, { videoId: id, title: 'Live one', live: true, durationSeconds: 0 });
  assert.equal(opened.ok, true);
  assert.equal(opened.state.mode, 'snacking');
  assert.equal(opened.state.bowl.length, 1);
  assert.equal(opened.state.bowl[0].videoId, id);
  assert.equal(opened.state.bowl[0].live, true);
  assert.equal(opened.state.bowl[0].endSeconds, undefined);
  const locked = lockLiveSlice(opened.state, id, 46794.6);
  assert.equal(locked.ok, true);
  assert.equal(locked.state.bowl[0].startSeconds, 46795);
  assert.equal(locked.state.bowl[0].endSeconds, 46795 + 600);
  assert.equal(bowlSeconds(locked.state.bowl[0]), 600);
  const again = lockLiveSlice(locked.state, id, 48000);
  assert.equal(again.state.bowl[0].startSeconds, 46795);
  assert.deepEqual(decide(locked.state, `https://www.youtube.com/watch?v=${id}`, pages), {
    type: 'redirect',
    url: `slice.html?v=${id}`,
  });
});

test('the bowl can be longer than three hours', () => {
  assert.equal(beginSelecting(normalizeState(null), 59).ok, false);
  assert.equal(beginSelecting(normalizeState(null), 60).ok, true);
  const started = beginSelecting(normalizeState(null), 8 * 60 * 60);
  assert.equal(started.ok, true);
  assert.equal(normalizeState(started.state).timeLimitSeconds, 8 * 60 * 60);
});
