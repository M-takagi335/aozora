const AudioContext = window.AudioContext || window.webkitAudioContext;
const key = 'hitofumi.page-turn-sound';
let context, buffer, source, resume;
let enabled = false;
let turn = 0;
const unlockWindow = 150;

function stop() {
  turn++;
  const previous = source;
  source = undefined;
  try { previous?.stop(); } catch { /* The source may already have ended. */ }
}

export function unlockPageSound() {
  if (!enabled || !context || context.state === 'running') return;
  try {
    resume = context.resume().catch(() => {});
  } catch { /* Audio is optional on this device. */ }
}

export function playPageSound() {
  if (!enabled || !buffer) return;
  stop();
  const requestedTurn = turn;
  const started = performance.now();
  function start() {
    // A slow autoplay unlock must not replay an old page turn.
    if (requestedTurn !== turn || context.state !== 'running' || performance.now() - started > unlockWindow) return;
    try {
      const player = context.createBufferSource();
      player.buffer = buffer;
      player.connect(context.destination);
      player.onended = () => {
        player.disconnect();
        if (source === player) source = undefined;
      };
      player.start();
      source = player;
    } catch { /* A playback error must not affect page navigation. */ }
  }
  if (context.state === 'running') start();
  else resume?.then(start);
}

export function setupPageSound(input) {
  try { enabled = localStorage.getItem(key) === 'on'; } catch { /* Default to off. */ }
  input.checked = enabled;
  input.onchange = () => {
    enabled = input.checked;
    if (!enabled) stop();
    else unlockPageSound();
    try { localStorage.setItem(key, enabled ? 'on' : 'off'); } catch { /* Keep the setting for this visit. */ }
  };
  if (!AudioContext) return;
  document.addEventListener('pointerdown', unlockPageSound, { capture: true, passive: true });
  document.addEventListener('click', unlockPageSound, { capture: true });
  try {
    context = new AudioContext();
    fetch('/mekurusound.wav').then(response => {
      if (!response.ok) throw new Error('Could not load the page sound');
      return response.arrayBuffer();
    }).then(bytes => context.decodeAudioData(bytes)).then(decoded => {
      buffer = decoded;
    }).catch(() => {});
  } catch { /* Browsing remains available if audio initialization fails. */ }
}
