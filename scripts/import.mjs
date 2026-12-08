import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { unzipSync } from 'fflate';
import { parseText, readCsv } from './parse.mjs';

const catalogUrl = 'https://www.aozora.gr.jp/index_pages/list_person_all_extended_utf8.zip';
const { values: options } = parseArgs({ options: {
  catalog: { type: 'string' },
  mirror: { type: 'string' },
  cache: { type: 'string', default: '.cache/aozora' },
  out: { type: 'string', default: 'public/data' },
  limit: { type: 'string' },
  'fetch-missing': { type: 'boolean' },
} });
const limit = options.limit === undefined ? Infinity : Number(options.limit);
if (limit !== Infinity && (!Number.isSafeInteger(limit) || limit < 2)) throw new Error('--limit は2以上の整数です');

const utf8 = new TextDecoder('utf-8', { fatal: true });
const sjis = new TextDecoder('shift_jis', { fatal: true });
const sha = value => createHash('sha256').update(value).digest('hex');
const out = resolve(options.out);
const log = { excluded: {}, failures: [], imported: 0, sentences: 0, authors: 0 };

async function download(url) {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
      if (response.ok) return new Uint8Array(await response.arrayBuffer());
      if (response.status < 500 && response.status !== 429) throw Object.assign(new Error('HTTP ' + response.status), { permanent: true });
      throw new Error('HTTP ' + response.status);
    } catch (error) {
      if (attempt === 2 || error.permanent) throw error;
      await new Promise(resolve => setTimeout(resolve, 500 * (2 ** attempt)));
    }
  }
}

function unpack(bytes, extension) {
  const entries = Object.entries(unzipSync(new Uint8Array(bytes), {
    filter: entry => entry.name.toLowerCase().endsWith(extension),
  }));
  if (entries.length !== 1) throw new Error('ZIP内の対象ファイルを一意に特定できません');
  return entries[0][1];
}

function sourcePath(value, type) {
  const url = new URL(value);
  if (!['www.aozora.gr.jp', 'aozora.gr.jp'].includes(url.hostname) || !type.test(url.pathname)) {
    throw new Error('青空文庫のURL形式を確認できません');
  }
  return new URL(url.pathname, 'https://www.aozora.gr.jp');
}

async function readWork(url) {
  if (options.mirror) {
    const stem = url.pathname.slice(1, -4);
    const basename = stem.split('/').at(-1);
    try {
      return await readFile(join(options.mirror, stem, basename + '.txt'));
    } catch (error) {
      if (error.code !== 'ENOENT' || !options['fetch-missing']) throw error;
    }
  }
  const cacheFile = join(options.cache, url.pathname.slice(1));
  let zip;
  try {
    zip = await readFile(cacheFile);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    zip = await download(url);
    await mkdir(dirname(cacheFile), { recursive: true });
    await writeFile(cacheFile, zip);
  }
  return unpack(zip, '.txt');
}

const catalogFile = options.catalog ? await readFile(options.catalog) : await download(catalogUrl);
const csv = options.catalog?.toLowerCase().endsWith('.csv') ? catalogFile : unpack(catalogFile, '.csv');
const works = Map.groupBy(readCsv(utf8.decode(csv)), row => row['作品ID']);
const candidates = [];
for (const [id, rows] of works) {
  let reason;
  if (!/^\d{6}$/.test(id) || rows.some(row => row['作品著作権フラグ'] !== 'なし')) reason = '著作権情報';
  else if (!rows[0]['テキストファイルURL']) reason = '本文ZIPなし';
  if (reason) log.excluded[reason] = (log.excluded[reason] || 0) + 1;
  else candidates.push({ id, rows, order: sha(id) });
}
// A bounded deployment is a deterministic sample across the complete catalog.
candidates.sort((a, b) => a.order.localeCompare(b.order));
await mkdir(out, { recursive: true });
const manifest = [];
const authors = new Set();

async function importWork({ id, rows }) {
  const row = rows[0];
  const textUrl = sourcePath(row['テキストファイルURL'], /^\/cards\/\d+\/files\/[\w.-]+\.zip$/i);
  const card = sourcePath(row['図書カードURL'], /^\/cards\/\d+\/card\d+\.html$/i);
  const reader = row['XHTML/HTMLファイルURL']
    ? sourcePath(row['XHTML/HTMLファイルURL'], /^\/cards\/\d+\/files\/[\w.-]+\.html?$/i)
    : card;
  const people = role => [...new Set(rows.filter(person => person['役割フラグ'] === role)
    .map(person => [person['姓'], person['名']].filter(Boolean).join(' ')).filter(Boolean))];
  const encoding = row['テキストファイル符号化方式'].toLowerCase();
  if (!['shiftjis', 'shift_jis', 'utf-8', 'utf8'].includes(encoding)) throw new Error('未対応の文字コード ' + encoding);
  const raw = (encoding.startsWith('utf') ? utf8 : sjis).decode(await readWork(textUrl));
  const { sentences, credits } = parseText(raw, row['作品名'], row['副題']);
  const metadata = {
    id, title: row['作品名'], subtitle: row['副題'],
    authors: people('著者'), translators: people('翻訳者'),
    people: rows.map(person => ({
      role: person['役割フラグ'], name: [person['姓'], person['名']].filter(Boolean).join(' '),
    })),
    cardUrl: card.href, readerUrl: reader.href, textUrl: textUrl.href,
    copyright: '著作権保護期間満了（青空文庫の作品著作権フラグ「なし」）',
    editions: Object.fromEntries(Object.entries(row).filter(([key, value]) => value && /^(?:底本|入力に使用|校正に使用)/u.test(key))),
    input: row['入力者'], proofreading: row['校正者'], credits,
    notation: row['文字遣い種別'], published: row['公開日'], revised: row['テキストファイル最終更新日'],
  };
  const content = JSON.stringify({ metadata, sentences });
  const key = id + '-' + sha(content).slice(0, 16);
  await writeFile(join(out, key + '.json'), content);
  manifest.push({ id, key });
  metadata.authors.forEach(author => authors.add(author));
  log.sentences += sentences.length;
}

let offset = 0;
while (offset < candidates.length && manifest.length < limit) {
  const size = Math.min(options.mirror && !options['fetch-missing'] ? 32 : 4, limit - manifest.length);
  const batch = candidates.slice(offset, offset + size);
  await Promise.all(batch.map(async work => {
    try {
      await importWork(work);
    } catch (error) {
      log.failures.push({ id: work.id, title: work.rows[0]['作品名'], reason: error.code === 'ENOENT' ? 'ミラーに該当する版がありません' : error.message });
    }
  }));
  offset += batch.length;
}
log.imported = manifest.length;
log.authors = authors.size;
log.candidates = candidates.length;
log.attempted = offset;
log.catalog = catalogUrl;
log.catalogSha256 = sha(csv);
await mkdir(options.cache, { recursive: true });
await writeFile(join(options.cache, 'import-report.json'), JSON.stringify(log, null, 2) + '\n');
if (manifest.length < 2) throw new Error('公開に必要な2作品を確保できませんでした');
manifest.sort((a, b) => a.id.localeCompare(b.id));
const manifestFile = join(out, 'index.json');
await writeFile(manifestFile + '.tmp', JSON.stringify(manifest));
await rename(manifestFile + '.tmp', manifestFile);
console.log(JSON.stringify({ ...log, failures: log.failures.length }));
