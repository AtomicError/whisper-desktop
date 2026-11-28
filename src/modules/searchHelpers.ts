/**
 * Shared multilingual search normalization and safe DOM highlight helpers.
 * Supports Persian/Arabic character normalization, ZWNJ-insensitivity,
 * localized digit folding, and XSS-safe <mark> range highlighting.
 */

export function normalizeSearchText(str: string): string {
  return (str || '')
    .toLowerCase()
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[آأإ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/[\u200C\u200B]/g, '')
    .replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/\s+/g, ' ')
    .trim();
}

export function matchesNormalizedSearch(haystack: string, rawQuery: string): boolean {
  const query = normalizeSearchText(rawQuery);
  if (!query) return true;
  const normText = normalizeSearchText(haystack);
  if (normText.includes(query)) return true;
  const queryNoSpace = query.replace(/\s+/g, '');
  return queryNoSpace.length >= 2 && normText.replace(/\s+/g, '').includes(queryNoSpace);
}

interface CharProjection {
  ch: string;
  start: number;
  end: number;
}

function normalizeCharToken(rawChar: string): string {
  const lower = rawChar.toLowerCase();
  let out = '';
  for (let i = 0; i < lower.length; i++) {
    const c = lower[i];
    if (c === '\u200C' || c === '\u200B') continue;
    if (c === 'ي') out += 'ی';
    else if (c === 'ك') out += 'ک';
    else if (c === 'آ' || c === 'أ' || c === 'إ') out += 'ا';
    else if (c === 'ة') out += 'ه';
    else if (c >= '۰' && c <= '۹') out += String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c));
    else if (c >= '٠' && c <= '٩') out += String('٠١٢٣٤٥٦٧٨٩'.indexOf(c));
    else out += c;
  }
  return out;
}

function projectNormalizedChars(text: string): CharProjection[] {
  const projected: CharProjection[] = [];
  let inSpace = true; // Trim leading whitespace to match normalizeSearchText

  for (let i = 0; i < text.length; ) {
    const cp = text.codePointAt(i)!;
    const charLen = cp > 0xffff ? 2 : 1;
    const rawChar = text.slice(i, i + charLen);

    if (/\s/.test(rawChar)) {
      if (!inSpace) {
        projected.push({ ch: ' ', start: i, end: i + charLen });
        inSpace = true;
      }
      i += charLen;
      continue;
    }

    const norm = normalizeCharToken(rawChar);
    if (norm.length > 0) {
      inSpace = false;
      for (let j = 0; j < norm.length; j++) {
        projected.push({ ch: norm[j], start: i, end: i + charLen });
      }
    }
    i += charLen;
  }

  while (projected.length > 0 && projected[projected.length - 1].ch === ' ') {
    projected.pop();
  }
  return projected;
}

function collectMatches(
  items: CharProjection[],
  needle: string
): Array<[number, number]> {
  if (!needle || items.length === 0) return [];
  const hay = items.map(p => p.ch).join('');
  const ranges: Array<[number, number]> = [];
  let pos = 0;
  while (pos <= hay.length - needle.length) {
    const found = hay.indexOf(needle, pos);
    if (found === -1) break;
    const start = items[found].start;
    const end = items[found + needle.length - 1].end;
    ranges.push([start, end]);
    pos = found + needle.length;
  }
  return ranges;
}

export function findNormalizedMatchRanges(text: string, rawQuery: string): Array<[number, number]> {
  const query = normalizeSearchText(rawQuery);
  if (!query || !text) return [];

  const projected = projectNormalizedChars(text);
  let ranges = collectMatches(projected, query);

  if (ranges.length === 0) {
    const queryNoSpace = query.replace(/\s+/g, '');
    if (queryNoSpace.length >= 2) {
      const noSpaceProjected = projected.filter(p => p.ch !== ' ');
      ranges = collectMatches(noSpaceProjected, queryNoSpace);
    }
  }

  if (ranges.length <= 1) return ranges;

  const merged: Array<[number, number]> = [ranges[0]];
  for (let i = 1; i < ranges.length; i++) {
    const prev = merged[merged.length - 1];
    const curr = ranges[i];
    if (curr[0] <= prev[1]) {
      prev[1] = Math.max(prev[1], curr[1]);
    } else {
      merged.push(curr);
    }
  }
  return merged;
}

export function renderHighlightedText(
  el: HTMLElement,
  text: string,
  rawQuery: string,
  markClass = 'translate-search-mark'
): void {
  const ranges = findNormalizedMatchRanges(text, rawQuery);
  if (
    ranges.length === 0 ||
    typeof document === 'undefined' ||
    typeof document.createElement !== 'function' ||
    typeof document.createTextNode !== 'function' ||
    typeof el.appendChild !== 'function'
  ) {
    el.textContent = text;
    return;
  }

  const frag = typeof document.createDocumentFragment === 'function'
    ? document.createDocumentFragment()
    : null;
  const target: Node = frag || el;
  if (!frag) {
    if (typeof el.replaceChildren === 'function') el.replaceChildren();
    else el.innerHTML = '';
  }

  let cursor = 0;
  for (const [start, end] of ranges) {
    if (start > cursor) {
      target.appendChild(document.createTextNode(text.slice(cursor, start)));
    }
    const mark = document.createElement('mark');
    mark.className = markClass;
    mark.textContent = text.slice(start, end);
    target.appendChild(mark);
    cursor = end;
  }
  if (cursor < text.length) {
    target.appendChild(document.createTextNode(text.slice(cursor)));
  }

  if (frag) {
    if (typeof el.replaceChildren === 'function') {
      el.replaceChildren(frag);
    } else {
      el.innerHTML = '';
      el.appendChild(frag);
    }
  }
}
