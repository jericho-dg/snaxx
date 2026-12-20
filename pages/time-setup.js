import { getState, MIN_LIMIT_SECONDS } from '../lib/state.js';

const form = document.getElementById('time-form');
const minutesInput = document.getElementById('minutes');
const error = document.getElementById('error');
const note = document.getElementById('note');
const choices = [...document.querySelectorAll('.choice')];

function selectMinutes(minutes) {
  if (minutesInput) minutesInput.value = String(minutes);
  for (const choice of choices) {
    choice.setAttribute('aria-pressed', choice.dataset.minutes === String(minutes) ? 'true' : 'false');
  }
}

for (const choice of choices) {
  choice.addEventListener('click', () => {
    selectMinutes(Number(choice.dataset.minutes));
    if (error) error.textContent = '';
  });
}

minutesInput?.addEventListener('input', () => {
  const minutes = Number(minutesInput.value);
  for (const choice of choices) {
    choice.setAttribute('aria-pressed', Number(choice.dataset.minutes) === minutes ? 'true' : 'false');
  }
});

let sending = false;
form?.addEventListener('submit', (event) => {
  event.preventDefault();
  if (sending) return;
  const minutes = Number(minutesInput?.value);
  const seconds = Math.round(minutes * 60);
  if (!Number.isFinite(seconds) || seconds < MIN_LIMIT_SECONDS) {
    if (error) error.textContent = 'Pick at least 1 minute.';
    return;
  }
  if (error) error.textContent = '';
  sending = true;
  chrome.runtime.sendMessage({ type: 'SNAXX_BEGIN_SELECTING', timeLimitSeconds: seconds }, (response) => {
    sending = false;
    if (chrome.runtime.lastError || !response?.ok) {
      if (error) error.textContent = 'Could not open YouTube. Try again.';
    }
  });
});

const state = await getState();
if (state.mode === 'snacking') location.replace(chrome.runtime.getURL('pages/snacking.html'));
if (state.mode === 'slicing' && state.slice?.videoId) {
  location.replace(`https://www.youtube.com/watch?v=${state.slice.videoId}`);
}
if (state.mode === 'selecting' && note) {
  note.textContent = 'Choosing a new limit empties the bowl you have open.';
}
