export function readCsv(csv) {
  const rows = [];
  let row = [], field = '', quoted = false;
  for (let i = 0; i < csv.length; i++) {
    const char = csv[i];
    if (char === '"') {
      if (quoted && csv[i + 1] === '"') {
        field += '"';
        i++;
      } else quoted = !quoted;
    } else if (!quoted && (char === ',' || char === '\n')) {
      row.push(field);
      field = '';
      if (char === '\n') {
        rows.push(row);
        row = [];
      }
    } else if (char !== '\r' || quoted) field += char;
  }
  if (quoted) throw new Error('CSVの引用符が閉じていません');
  if (row.length || field) rows.push([...row, field]);
  const header = rows.shift();
  return rows.filter(row => row.length === header.length)
    .map(row => Object.fromEntries(header.map((key, i) => [key, row[i]])));
}

export function splitSentences(body) {
  // Keep punctuation clusters and trailing quotation/bracket marks together.
  const ending = /[。？！!?]+[」』）】〕〉》］｝〗〙〟”’）)\]»]*/gu;
  const sentences = [];
  for (const paragraph of body.split(/\n[ \t\u3000]*\n+/)) {
    let start = 0;
    for (const match of paragraph.matchAll(ending)) {
      const end = match.index + match[0].length;
      // A quoted sentence followed immediately by a reporting clause is one sentence.
      if (/[」』”’]$/u.test(match[0]) && /^(?:と(?:[言い云曰答尋訊叫呟思話書述聞囁語応続つさ大小声口彼私僕]|、)|って)/u.test(paragraph.slice(end))) continue;
      const sentence = paragraph.slice(start, end).trim();
      if (sentence) sentences.push(sentence);
      start = end;
    }
    const remaining = paragraph.slice(start).trim();
    if (remaining) sentences.push(remaining);
  }
  return sentences;
}

export function parseText(raw, title, subtitle) {
  const source = raw.replace(/^\uFEFF/u, '').replace(/\r\n?/g, '\n').trim();
  const footer = source.search(/^[ \t\u3000]*底本[：:]/m);
  if (footer < 0) throw new Error('底本情報の境界を確認できません');
  const credits = source.slice(footer).trim();
  let body = source.slice(0, footer).trim();
  const first = body.split('\n')[0].trim();
  if (first !== title && first !== (title + '　' + subtitle)) {
    throw new Error('本文冒頭の作品名が書誌と一致しません');
  }
  const separator = /^[ \t]*-{10,}[ \t]*$/gm;
  const dividers = Array.from(body.matchAll(separator));
  if (dividers.length >= 2 && /【.*記号(?:の説明|について).*】/u.test(body.slice(dividers[0].index, dividers[1].index))) {
    body = body.slice(dividers[1].index + dividers[1][0].length);
  } else {
    const blank = body.search(/\n[ \t\u3000]*\n/u);
    if (blank < 0 || dividers[0]?.index < blank) throw new Error('見出しと本文の境界を確認できません');
    body = body.slice(blank);
  }
  body = body
    .replace(/※［＃[^］]*?U\+([0-9A-F]{4,6})[^］]*］/giu, (whole, hex) => {
      const point = Number.parseInt(hex, 16);
      return point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff) ? String.fromCodePoint(point) : whole;
    })
    .replace(/［＃[^］]*］/gu, '')
    .replace(/《[^》\n]*》/gu, '')
    .replace(/｜/gu, '')
    .replace(/[\x00-\x09\x0B-\x1F\x7F]/gu, '')
    .replace(/^[ \t\u3000]+|[ \t\u3000]+$/gm, '');
  if (/［＃|�/u.test(body)) throw new Error('解釈できない注記または置換文字があります');
  const sentences = splitSentences(body);
  if (!sentences.length) throw new Error('本文が空です');
  return { sentences, credits };
}
