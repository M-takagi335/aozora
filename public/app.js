import { chooseWork, chooseSentence, loadCatalog, loadWork, sameSentence } from './data.js';

const byId = id => document.getElementById(id);
const reader = byId('reader');
const sheet = byId('sheet');
const sentence = byId('sentence');
const scroll = byId('scroll');
const previous = byId('previous');
const next = byId('next');
const save = byId('save');
const openDetails = byId('info-button');
const details = byId('details');
const saved = byId('saved');
const returnButton = byId('return');
const retry = byId('retry');
const message = byId('message');
const storageKey = 'hitofumi.bookmarks.v1';
const appearance = matchMedia('(prefers-color-scheme: dark)');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

let works, pending, retryAction, animation;
let history = [], cursor = -1, savedPage = null;
let bookmarks = [], busy = false, overrideTheme;

try {
  bookmarks = JSON.parse(localStorage.getItem(storageKey) || '[]');
  if (!Array.isArray(bookmarks)) bookmarks = [];
  overrideTheme = localStorage.getItem('hitofumi.theme');
} catch {
  bookmarks = [];
}

function current() {
  return savedPage || history[cursor];
}

function applyTheme() {
  const theme = overrideTheme || (appearance.matches ? 'dark' : 'light');
  document.documentElement.dataset.theme = theme;
  byId('theme').querySelector('use').setAttribute('href', theme === 'dark' ? '#sun' : '#moon');
  document.querySelector('meta[name=theme-color]').content = theme === 'dark' ? '#1c2427' : '#f7f4ed';
}
appearance.addEventListener('change', applyTheme);
byId('theme').onclick = () => {
  overrideTheme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  try { localStorage.setItem('hitofumi.theme', overrideTheme); } catch { /* Keep the choice for this visit. */ }
  applyTheme();
};
applyTheme();

function syncControls() {
  const page = current();
  const marked = page && bookmarks.some(item => sameSentence(item, page));
  previous.hidden = next.hidden = Boolean(savedPage);
  returnButton.hidden = !savedPage;
  previous.disabled = busy || cursor <= 0;
  next.disabled = busy || !page;
  openDetails.disabled = save.disabled = !page;
  save.setAttribute('aria-pressed', String(Boolean(marked)));
  const label = marked ? 'ブックマークを解除' : 'ブックマークに保存';
  save.setAttribute('aria-label', label);
  save.title = label;
}

function paint(direction = 0) {
  sentence.textContent = current()?.text || '';
  scroll.scrollTop = 0;
  animation?.cancel();
  if (direction && !reducedMotion.matches) {
    animation = sheet.animate([
      { transform: 'perspective(1200px) translateX(' + (direction * 24) + 'px) rotateY(' + (direction * 7) + 'deg)', opacity: .18 },
      { transform: 'perspective(1200px) translateX(0) rotateY(0)', opacity: 1 },
    ], { duration: 280, easing: 'cubic-bezier(.16,1,.3,1)' });
  }
  syncControls();
}

function status(text = '', action = null) {
  message.textContent = text;
  retryAction = action;
  retry.hidden = !action;
}
retry.onclick = () => retryAction?.();

function requestWork(reference) {
  return loadWork(reference).then(work => chooseSentence(work)).then(page => ({ page }), error => ({ error }));
}

function prepare(excludedId) {
  const reference = chooseWork(works, excludedId);
  return { reference, result: requestWork(reference) };
}

async function advance(direction) {
  if (busy || savedPage || details.open || saved.open) return;
  const index = cursor + direction;
  if (index < 0) return;
  status();
  if (index < history.length) {
    cursor = index;
    paint(direction);
    return;
  }
  busy = true;
  syncControls();
  if (!current()) status('一文を読み込んでいます…');
  try {
    works ??= await loadCatalog();
    pending ??= prepare(current()?.metadata.id);
    pending.result ??= requestWork(pending.reference);
    const result = await pending.result;
    if (result.error) throw result.error;
    history.push(result.page);
    cursor = index;
    pending = prepare(result.page.metadata.id);
    status();
    paint(cursor ? direction : 0);
  } catch {
    // Keep the chosen work across network retries so availability cannot bias the draw.
    if (pending) pending.result = null;
    status('一文を読み込めませんでした。', () => advance(direction));
  } finally {
    busy = false;
    syncControls();
  }
}
previous.onclick = () => advance(-1);
next.onclick = () => advance(1);

function add(parent, tag, value, className) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.textContent = value;
  parent.append(element);
  return element;
}

openDetails.onclick = () => {
  const { metadata, text } = current();
  const panel = byId('detail-content');
  panel.replaceChildren();
  add(panel, 'blockquote', text, 'detail-quote');
  const rows = add(panel, 'dl', '');
  const field = (label, value) => {
    add(rows, 'dt', label);
    return add(rows, 'dd', value);
  };
  field('作品名', [metadata.title, metadata.subtitle].filter(Boolean).join('　'));
  field('作者', metadata.authors.join('、') || '青空文庫の書誌に記載なし');
  if (metadata.translators.length) field('翻訳', metadata.translators.join('、'));
  const others = metadata.people.filter(person => person.name && !['著者', '翻訳者'].includes(person.role));
  if (others.length) field('その他の関係者', others.map(person => person.role + ' ' + person.name).join('、'));
  const source = field('出典', '');
  const card = add(source, 'a', '青空文庫で作品を読む');
  card.href = metadata.readerUrl || metadata.cardUrl;
  card.target = '_blank';
  card.rel = 'noopener noreferrer';
  const provenance = add(panel, 'details', '');
  add(provenance, 'summary', '底本・入力・校正と利用情報');
  add(provenance, 'p', metadata.copyright);
  add(provenance, 'p', metadata.credits, 'credits');
  const sourceRecord = add(provenance, 'a', '青空文庫の図書カード');
  sourceRecord.href = metadata.cardUrl;
  add(provenance, 'p', '本文は青空文庫のテキストをUTF-8に変換し、ルビ・編集用注記を除いて一文ずつ表示しています。書誌情報の提供元は青空文庫です。');
  const license = add(provenance, 'a', '書誌情報のライセンス（CC BY 4.0）');
  license.href = 'https://creativecommons.org/licenses/by/4.0/deed.ja';
  details.showModal();
  details.scrollTop = 0;
};

save.onclick = () => {
  const page = current();
  const index = bookmarks.findIndex(item => sameSentence(item, page));
  const updated = index < 0
    ? [{ ...page, savedAt: new Date().toISOString() }, ...bookmarks]
    : bookmarks.filter((_, i) => i !== index);
  try {
    localStorage.setItem(storageKey, JSON.stringify(updated));
    bookmarks = updated;
    if (!retryAction) status(index < 0 ? 'ブックマークに保存しました' : 'ブックマークを解除しました');
    syncControls();
  } catch {
    if (!retryAction) status('端末にブックマークを保存できませんでした。');
  }
};

function showBookmarks() {
  const panel = byId('saved-list');
  panel.replaceChildren();
  if (!bookmarks.length) add(panel, 'p', 'ブックマークはまだありません。');
  else {
    const list = add(panel, 'ul', '', 'saved-items');
    const format = new Intl.DateTimeFormat('ja-JP', { dateStyle: 'medium', timeStyle: 'short' });
    for (const item of [...bookmarks].sort((a, b) => b.savedAt.localeCompare(a.savedAt))) {
      const button = add(add(list, 'li', ''), 'button', '', 'saved-item');
      add(button, 'span', item.text);
      add(button, 'time', format.format(new Date(item.savedAt))).dateTime = item.savedAt;
      button.onclick = () => {
        savedPage = item;
        saved.close();
        status();
        paint();
        scroll.focus();
      };
    }
  }
  saved.showModal();
  saved.scrollTop = 0;
}

byId('open-saved').onclick = showBookmarks;
returnButton.onclick = () => {
  savedPage = null;
  status();
  paint();
  showBookmarks();
};

document.addEventListener('keydown', event => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.repeat || saved.open || details.open || savedPage) return;
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  advance(event.key === 'ArrowLeft' ? -1 : 1);
});

let gesture;
reader.addEventListener('touchstart', event => {
  const touch = event.touches[0];
  gesture = event.touches.length === 1 && !event.target.closest('button')
    ? { x: touch.clientX, y: touch.clientY, id: touch.identifier } : null;
}, { passive: true });
reader.addEventListener('touchcancel', () => { gesture = null; });
reader.addEventListener('touchend', event => {
  if (!gesture) return;
  const touch = Array.from(event.changedTouches).find(point => point.identifier === gesture.id);
  if (touch && !event.touches.length) {
    const x = touch.clientX - gesture.x;
    const y = touch.clientY - gesture.y;
    if (Math.abs(x) >= 42 && Math.abs(x) > 1.45 * Math.abs(y)) advance(x < 0 ? 1 : -1);
  }
  gesture = null;
}, { passive: true });

advance(1);
