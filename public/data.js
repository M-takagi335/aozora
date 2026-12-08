export function randomIndex(length) {
  const buffer = new Uint32Array(1);
  const ceiling = 2 ** 32 - (2 ** 32 % length);
  do globalThis.crypto.getRandomValues(buffer);
  while (buffer[0] >= ceiling);
  return buffer[0] % length;
}

export function chooseWork(works, excludedId, pick = randomIndex) {
  const excluded = works.findIndex(work => work.id === excludedId);
  const index = pick(works.length - Number(excluded !== -1));
  return works[excluded !== -1 && index >= excluded ? index + 1 : index];
}

export function chooseSentence(work, pick = randomIndex) {
  const position = pick(work.sentences.length);
  return {
    id: work.metadata.id + ':' + position,
    position,
    text: work.sentences[position],
    metadata: work.metadata,
  };
}

async function readJson(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(12_000) });
  if (!response.ok) throw new Error('HTTP ' + response.status);
  return response.json();
}

export async function loadCatalog() {
  const works = await readJson('/data/index.json');
  if (!Array.isArray(works) || works.length < 2) throw new Error('作品一覧を読み込めません');
  return works;
}

export async function loadWork(reference) {
  const work = await readJson('/data/' + reference.key + '.json');
  if (work.metadata?.id !== reference.id || !work.sentences?.length) throw new Error('作品データを読み込めません');
  return work;
}

export const sameSentence = (a, b) => a.metadata.id === b.metadata.id && a.text === b.text;
