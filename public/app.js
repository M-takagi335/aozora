import { chooseWork, chooseSentence, loadCatalog, loadWork, randomIndex, sameSentence } from './data.js';
import { setupPageSound, unlockPageSound, playPageSound } from './page-sound.js';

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
const settings = byId('settings');
const saved = byId('saved');
const returnButton = byId('return');
const retry = byId('retry');
const message = byId('message');
const mode = byId('reading-mode');
const inlineDetails = byId('inline-details');
setupPageSound(byId('page-turn-sound'), byId('page-turn-volume'), byId('page-turn-volume-value'));
byId('open-settings').onclick = () => settings.showModal();
const collections = {
  bookmarks: { label: 'ブックマーク', key: 'hitofumi.bookmarks.v1', matches: sameSentence, items: [] },
  reading: { label: '読みたい', key: 'hitofumi.reading-list.v1', matches: (a, b) => a.metadata.id === b.metadata.id, items: [] },
};
const appearance = matchMedia('(prefers-color-scheme: dark)');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

let works, pending, retryAction, animation;
let history = [], cursor = -1, savedPage = null;
let playback = null, detailPage = false, homeDetail = false;
let activeCollection = collections.bookmarks;
let busy = false, overrideTheme;

for (const collection of Object.values(collections)) {
  try {
    const stored = JSON.parse(localStorage.getItem(collection.key));
    if (Array.isArray(stored)) collection.items = stored;
  } catch { /* The other list can still be loaded. */ }
}
try {
  overrideTheme = localStorage.getItem('hitofumi.theme');
  if (localStorage.getItem('hitofumi.reading-mode') === 'alternate') mode.value = 'alternate';
} catch { /* Use the default appearance and reading mode. */ }

function current() {
  return playback?.pages[playback.index] || savedPage || history[cursor];
}

mode.onchange = () => {
  if (mode.value === 'sentence') detailPage = homeDetail = false;
  try { localStorage.setItem('hitofumi.reading-mode', mode.value); } catch { /* Use for this visit. */ }
  paint();
};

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
  const marked = page && collections.bookmarks.items.some(item => sameSentence(item, page));
  const alternate = mode.value === 'alternate';
  previous.hidden = next.hidden = Boolean(savedPage && !alternate);
  returnButton.hidden = !(savedPage || playback);
  returnButton.querySelector('span').textContent = playback ? 'ホームに戻る' : '一覧に戻る';
  previous.disabled = busy || (!detailPage && (savedPage || (playback ? playback.index === 0 : cursor <= 0)));
  const canShowDetails = alternate && !detailPage;
  next.disabled = busy || !page || Boolean(!canShowDetails &&
    (savedPage || (playback && playback.index === playback.pages.length - 1 && !playback.collection.items.length)));
  openDetails.disabled = !page || detailPage;
  save.disabled = !page;
  byId('open-saved').disabled = busy;
  save.setAttribute('aria-pressed', String(Boolean(marked)));
  const label = marked ? 'ブックマークを解除' : 'ブックマークに保存';
  save.setAttribute('aria-label', label);
  save.title = label;
}

function paint(direction = 0) {
  const page = current();
  sentence.hidden = detailPage;
  sentence.textContent = page?.text || '';
  inlineDetails.hidden = !detailPage;
  if (detailPage && page) renderDetails(inlineDetails, page, false);
  else inlineDetails.replaceChildren();
  scroll.setAttribute('aria-label', detailPage ? '一文の出典' : '本文');
  scroll.scrollTop = 0;
  animation?.cancel();
  if (direction) playPageSound();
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

function turnPage(direction) {
  unlockPageSound();
  advance(direction);
}

async function advance(direction) {
  if (busy || details.open || saved.open || settings.open) return;
  const alternate = mode.value === 'alternate';
  if (alternate && current() && (direction > 0 ? !detailPage : detailPage)) {
    detailPage = !detailPage;
    status();
    paint(direction);
    return;
  }
  if (savedPage) return;
  if (playback) {
    const index = playback.index + direction;
    if (index === playback.pages.length && playback.collection.items.length) {
      playback.pages.push(...shuffleCollection(playback.collection, current()));
    }
    if (index < 0 || index >= playback.pages.length) return;
    playback.index = index;
    detailPage = alternate && direction < 0;
    status();
    paint(direction);
    return;
  }
  const index = cursor + direction;
  if (index < 0) return;
  status();
  if (index < history.length) {
    cursor = index;
    detailPage = alternate && direction < 0;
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
    detailPage = false;
    pending = prepare(result.page.metadata.id);
    status();
    paint(cursor ? direction : 0);
  } catch {
    // Keep the chosen work across network retries so availability cannot bias the draw.
    if (pending) pending.result = null;
    status('一文を読み込めませんでした。', () => turnPage(direction));
  } finally {
    busy = false;
    syncControls();
  }
}
previous.onclick = () => turnPage(-1);
next.onclick = () => turnPage(1);

function add(parent, tag, value, className) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.textContent = value;
  parent.append(element);
  return element;
}

function renderDetails(panel, page, modal) {
  const { metadata, text } = page;
  panel.replaceChildren();
  const title = [metadata.title, metadata.subtitle].filter(Boolean).join('　');
  if (modal) add(panel, 'blockquote', text, 'detail-quote');
  else add(panel, 'h1', title);
  const rows = add(panel, 'dl', '');
  const field = (label, value) => {
    add(rows, 'dt', label);
    return add(rows, 'dd', value);
  };
  if (modal) field('作品名', title);
  field('作者', metadata.authors.join('、') || '青空文庫の書誌に記載なし');
  if (metadata.translators.length) field('翻訳', metadata.translators.join('、'));
  const others = metadata.people.filter(person => person.name && !['著者', '翻訳者'].includes(person.role));
  if (others.length) field('その他の関係者', others.map(person => person.role + ' ' + person.name).join('、'));
  const source = field('出典', '');
  const card = add(source, 'a', '青空文庫で作品を読む');
  card.href = metadata.readerUrl || metadata.cardUrl;
  card.target = '_blank';
  card.rel = 'noopener noreferrer';
  const reading = collections.reading;
  const readingButton = add(panel, 'button', '読みたい', 'save-reading');
  readingButton.setAttribute('aria-label', '読みたい');
  let marked = reading.items.some(item => reading.matches(item, page));
  const updateReadingButton = () => {
    readingButton.setAttribute('aria-pressed', String(marked));
    readingButton.textContent = marked ? '✓ 読みたい' : '読みたい';
  };
  updateReadingButton();
  const readingStatus = add(panel, 'span', '', 'reading-status');
  readingStatus.setAttribute('role', 'status');
  readingButton.onclick = () => {
    const result = toggleSaved(reading, page);
    if (result !== null) marked = result;
    updateReadingButton();
    readingStatus.textContent = result === null ? '端末に保存できませんでした。'
      : result ? '読みたいに追加しました。' : '読みたいから外しました。';
  };
  const provenance = add(panel, 'details', '');
  add(provenance, 'summary', '底本・入力・校正と利用情報');
  add(provenance, 'p', metadata.copyright);
  add(provenance, 'p', metadata.credits, 'credits');
  const sourceRecord = add(provenance, 'a', '青空文庫の図書カード');
  sourceRecord.href = metadata.cardUrl;
  add(provenance, 'p', '本文は青空文庫のテキストをUTF-8に変換し、ルビ・編集用注記を除いて一文ずつ表示しています。書誌情報の提供元は青空文庫です。');
  const license = add(provenance, 'a', '書誌情報のライセンス（CC BY 4.0）');
  license.href = 'https://creativecommons.org/licenses/by/4.0/deed.ja';
}

openDetails.onclick = () => {
  renderDetails(byId('detail-content'), current(), true);
  details.showModal();
  details.scrollTop = 0;
};

function toggleSaved(collection, page) {
  const index = collection.items.findIndex(item => collection.matches(item, page));
  const updated = index < 0
    ? [{ ...page, savedAt: new Date().toISOString() }, ...collection.items]
    : collection.items.filter((_, i) => i !== index);
  try {
    localStorage.setItem(collection.key, JSON.stringify(updated));
  } catch {
    return null;
  }
  collection.items = updated;
  if (playback?.collection === collection && index >= 0) {
    playback.pages = playback.pages.filter((item, position) => position <= playback.index || !collection.matches(item, page));
  }
  syncControls();
  return index < 0;
}

save.onclick = () => {
  const result = toggleSaved(collections.bookmarks, current());
  if (!retryAction) status(result === null ? '端末にブックマークを保存できませんでした。'
    : result ? 'ブックマークに保存しました' : 'ブックマークを解除しました');
};

function enterSavedReader(item, randomPlayback = null) {
  if (!savedPage && !playback) homeDetail = detailPage;
  savedPage = item;
  playback = randomPlayback;
  detailPage = false;
  saved.close();
  status();
  paint();
  scroll.focus();
}

function shuffleCollection(collection, lastPage) {
  const pages = [...collection.items];
  for (let i = pages.length - 1; i > 0; i--) {
    const j = randomIndex(i + 1);
    [pages[i], pages[j]] = [pages[j], pages[i]];
  }
  if (lastPage && pages.length > 1 && collection.matches(pages[0], lastPage)) {
    const index = 1 + randomIndex(pages.length - 1);
    [pages[0], pages[index]] = [pages[index], pages[0]];
  }
  return pages;
}

function paintCollection() {
  const collection = activeCollection;
  byId('bookmarks-tab').setAttribute('aria-pressed', String(collection === collections.bookmarks));
  byId('reading-tab').setAttribute('aria-pressed', String(collection === collections.reading));
  const panel = byId('saved-list');
  panel.replaceChildren();
  if (!collection.items.length) add(panel, 'p', collection === collections.reading
    ? '出典画面の「読みたい」から作品を追加できます。' : 'ブックマークはまだありません。');
  else {
    const random = add(panel, 'button', 'ランダムに読む', 'random-saved');
    random.type = 'button';
    random.onclick = () => enterSavedReader(null, { collection, pages: shuffleCollection(collection), index: 0 });
    const list = add(panel, 'ul', '', 'saved-items');
    const format = new Intl.DateTimeFormat('ja-JP', { dateStyle: 'medium', timeStyle: 'short' });
    for (const item of [...collection.items].sort((a, b) => b.savedAt.localeCompare(a.savedAt))) {
      const button = add(add(list, 'li', ''), 'button', '', 'saved-item');
      if (collection === collections.reading) {
        add(button, 'span', [item.metadata.title, item.metadata.subtitle].filter(Boolean).join('　'));
        add(button, 'small', item.metadata.authors.join('、'));
      } else add(button, 'span', item.text);
      add(button, 'time', format.format(new Date(item.savedAt))).dateTime = item.savedAt;
      button.onclick = () => enterSavedReader(item);
    }
  }
  saved.scrollTop = 0;
}

function showSavedList() {
  paintCollection();
  saved.showModal();
}

for (const [id, collection] of [['bookmarks-tab', collections.bookmarks], ['reading-tab', collections.reading]]) {
  byId(id).onclick = () => {
    activeCollection = collection;
    paintCollection();
  };
}

byId('open-saved').onclick = showSavedList;
returnButton.onclick = () => {
  const single = Boolean(savedPage);
  savedPage = null;
  playback = null;
  detailPage = homeDetail;
  status();
  paint();
  if (single) showSavedList();
  else byId('open-saved').focus();
  if (!current()) advance(1);
};

document.addEventListener('keydown', event => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.repeat || saved.open || details.open || settings.open || event.target === mode) return;
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  turnPage(event.key === 'ArrowLeft' ? -1 : 1);
});

let gesture;
function horizontalSwipe(touch) {
  const x = touch.clientX - gesture.x;
  const y = touch.clientY - gesture.y;
  return Math.abs(x) >= 42 && Math.abs(x) > 1.45 * Math.abs(y) ? x : 0;
}

reader.addEventListener('touchstart', event => {
  const touch = event.touches[0];
  gesture = event.touches.length === 1
    ? { x: touch.clientX, y: touch.clientY, id: touch.identifier } : null;
}, { passive: true });
reader.addEventListener('touchmove', event => {
  if (!gesture || event.touches.length !== 1) return;
  const touch = event.touches[0];
  if (touch.identifier === gesture.id && horizontalSwipe(touch) && event.cancelable) event.preventDefault();
}, { passive: false });
reader.addEventListener('touchcancel', () => { gesture = null; });
reader.addEventListener('touchend', event => {
  if (!gesture) return;
  const touch = Array.from(event.changedTouches).find(point => point.identifier === gesture.id);
  if (touch && !event.touches.length) {
    const x = horizontalSwipe(touch);
    if (x) {
      if (event.cancelable) event.preventDefault();
      turnPage(x < 0 ? 1 : -1);
    }
  }
  gesture = null;
}, { passive: false });

advance(1);
