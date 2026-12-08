import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { chooseWork, chooseSentence, sameSentence, randomIndex } from '../public/data.js';
import { parseText, readCsv, splitSentences } from '../scripts/parse.mjs';

test('作品は現作品を除いた各候補に一対一で対応し、文は作品内の位置から選ぶ', () => {
  const works = ['a', 'b', 'c'].map(id => ({ id }));
  assert.deepEqual([0, 1].map(index => chooseWork(works, 'b', size => {
    assert.equal(size, 2);
    return index;
  }).id), ['a', 'c']);
  assert.deepEqual([0, 1, 2].map(index => chooseWork(works, undefined, () => index).id), ['a', 'b', 'c']);
  const metadata = { id: 'b' };
  const selected = chooseSentence({ metadata, sentences: ['短。', '長い文。'] }, size => size - 1);
  assert.deepEqual(selected, { id: 'b:1', metadata, text: '長い文。', position: 1 });
  assert.ok(sameSentence(selected, { ...selected, id: 'b:7', position: 7 }));
  assert.equal(randomIndex(1), 0);
});

test('句読点・閉じ括弧を維持し、句点のない段落と旧字旧仮名を保持する', () => {
  assert.deepEqual(splitSentences('「本當か？！」次の文。\n\n句点のない詩'), ['「本當か？！」', '次の文。', '句点のない詩']);
  assert.deepEqual(splitSentences('「さうだ。」と云つた。次の文。'), ['「さうだ。」と云つた。', '次の文。']);
  const raw = ['作品名', '作者名', '', '--------------------', '【テキスト中に現れる記号について】',
    '--------------------', '', '　｜國《くに》。［＃注記］「さう？！」', '', '底本：原書', '入力：甲', '校正：乙'].join('\r\n');
  assert.deepEqual(parseText(raw, '作品名', ''), { sentences: ['國。', '「さう？！」'], credits: '底本：原書\n入力：甲\n校正：乙' });
  assert.throws(() => parseText('作品名\n作者\n\n本文。', '作品名', ''), /底本/);
  assert.throws(() => parseText(raw, '別作品', ''), /一致/);
});

test('CSVは引用符・改行・カンマを含むフィールドを保持する', () => {
  assert.deepEqual(readCsv('作品ID,作品名\r\n"001","A,""B""\nC"\r\n'), [{ 作品ID: '001', 作品名: 'A,"B"\nC' }]);
});

test('全公開データに書誌情報と本文があり、すべての作品参照が解決する', async () => {
  const folder = new URL('../public/data/', import.meta.url);
  const works = JSON.parse(await readFile(new URL('index.json', folder), 'utf8'));
  const files = new Set(await readdir(folder));
  assert.ok(works.length >= 2);
  assert.equal(new Set(works.map(work => work.id)).size, works.length);
  for (const { id, key } of works) {
    assert.match(key, /^\d{6}-[a-f0-9]{16}$/);
    assert.ok(files.has(key + '.json'));
    const work = JSON.parse(await readFile(new URL(key + '.json', folder), 'utf8'));
    assert.equal(work.metadata.id, id);
    assert.match(work.metadata.cardUrl, /^https:\/\/www\.aozora\.gr\.jp\/cards\//);
    assert.match(work.metadata.copyright, /保護期間満了/);
    assert.match(work.metadata.credits, /^底本[：:]/);
    assert.ok(work.sentences.length);
    assert.ok(work.sentences.every(sentence => sentence.trim() && !sentence.includes('［＃')));
  }
});
