const cache = new Map();

export function bitmapText(element, value) {
  const text = String(value ?? '').toLowerCase();
  if (cache.get(element) === text) return;
  cache.set(element, text);
  const fragment = document.createDocumentFragment();
  for (const character of text) {
    const span = document.createElement('span');
    const code = character.codePointAt(0);
    span.className = `character character-${code}`;
    span.textContent = character;
    fragment.appendChild(span);
  }
  element.replaceChildren(fragment);
  element.setAttribute('aria-label', String(value ?? ''));
}

export function setDigits(elements, seconds, remaining = false, duration = 0) {
  let value = remaining ? Math.max(0, duration - seconds) : seconds;
  value = Math.max(0, Math.floor(Number.isFinite(value) ? value : 0));
  const minutes = Math.min(99, Math.floor(value / 60));
  const secs = value % 60;
  const digits = [Math.floor(minutes / 10), minutes % 10, Math.floor(secs / 10), secs % 10];
  elements.forEach((element, index) => {
    const digit = String(digits[index]);
    if (element.textContent === digit) return;
    element.className = `digit digit-${digits[index]}`;
    element.textContent = digit;
  });
}

export function formatTime(seconds, hours = false) {
  const whole = Math.max(0, Math.floor(Number(seconds) || 0));
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = whole % 60;
  if (hours || h) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function displayTitle(track) {
  if (!track) return 'W-Respin-Amp';
  const artist = String(track.artist || '').trim();
  const title = String(track.title || '').trim();
  if (artist && title) return `${artist} - ${title}`;
  if (title) return title;
  const name = String(track.path || 'Unknown').split(/[\\/]/).pop();
  return name?.replace(/\.mp3$/i, '').replaceAll('_', ' ') || 'Unknown';
}
