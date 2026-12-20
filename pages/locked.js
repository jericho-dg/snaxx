import { getState } from '../lib/state.js';

const start = document.getElementById('start-snacking');
const heading = document.getElementById('heading');
const lede = document.getElementById('lede');

let mode = 'locked';
start?.addEventListener('click', () => {
  if (mode === 'selecting') {
    location.href = 'https://www.youtube.com/';
    return;
  }
  location.href = chrome.runtime.getURL('pages/time-setup.html');
});

const state = await getState();
mode = state.mode;

if (state.mode === 'snacking') {
  location.replace(chrome.runtime.getURL('pages/snacking.html'));
} else if (state.mode === 'slicing' && state.slice?.videoId) {
  location.replace(`https://www.youtube.com/watch?v=${state.slice.videoId}`);
} else if (state.mode === 'selecting') {
  if (heading) heading.textContent = "You're still picking";
  if (lede) lede.textContent = 'The bowl is open on YouTube. Add videos there, then watch only those.';
  if (start) start.textContent = 'back to youtube';
}
