/**
 * Shared multilingual search normalization and safe DOM highlight helpers.
 * Supports Persian/Arabic character normalization, ZWNJ-insensitivity,
 * localized digit folding, and XSS-safe <mark> range highlighting.
 */

const ARABIC_CHAR_FOLD_MAP: Record<string, string> = {
  'ي': 'ی',
  'ى': 'ی',
  'ك': 'ک',
  'آ': 'ا',
  'أ': 'ا',
  'إ': 'ا',
  'ٱ': 'ا',
  'ة': 'ه',
  'ۀ': 'ه',
};

const COMBINING_MARK_RE = /^[\u0300-\u036f\u064B-\u065F\u0670]$/;

function isArabicBlockChar(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return (
    (code >= 0x0600 && code <= 0x06ff) ||
    (code >= 0x0750 && code <= 0x077f) ||
    (code >= 0x08a0 && code <= 0x08ff) ||
    (code >= 0xfb50 && code <= 0xfdff) ||
    (code >= 0xfe70 && code <= 0xfeff)
  );
}

function normalizeCharToken(rawChar: string): string {
  // Only NFD-decompose non-Arabic characters so Latin accents (e.g. İ -> i̇, é -> é)
  // fold cleanly without collapsing Arabic Hamza-above letters like ئ/ؤ into base ی/و.
  const prepared = isArabicBlockChar(rawChar) ? rawChar : rawChar.normalize('NFD');
  const lower = prepared.toLowerCase();
  let out = '';
  for (let i = 0; i < lower.length; i++) {
    const c = lower[i];
    if (
      c === '\u200C' ||
      c === '\u200B' ||
      c === '\u0640' ||
      (c >= '\u064B' && c <= '\u065F') ||
      c === '\u0670' ||
      (c >= '\u0300' && c <= '\u036f')
    ) {
      continue;
    }
    if (ARABIC_CHAR_FOLD_MAP[c]) out += ARABIC_CHAR_FOLD_MAP[c];
    else if (c >= '۰' && c <= '۹') out += String(c.charCodeAt(0) - 0x06f0);
    else if (c >= '٠' && c <= '٩') out += String(c.charCodeAt(0) - 0x0660);
    else out += c;
  }
  return out;
}

export function normalizeSearchText(str: string): string {
  if (!str) return '';
  let out = '';
  let inSpace = true;
  for (let i = 0; i < str.length; ) {
    const cp = str.codePointAt(i)!;
    const charLen = cp > 0xffff ? 2 : 1;
    const rawChar = str.slice(i, i + charLen);
    if (/\s/.test(rawChar)) {
      if (!inSpace) {
        out += ' ';
        inSpace = true;
      }
    } else {
      const norm = normalizeCharToken(rawChar);
      if (norm.length > 0) {
        out += norm;
        inSpace = false;
      }
    }
    i += charLen;
  }
  return out.endsWith(' ') ? out.slice(0, -1) : out;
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

function projectNormalizedChars(text: string): CharProjection[] {
  const projected: CharProjection[] = [];
  let inSpace = true; // Trim leading whitespace to match normalizeSearchText
  let lastMarkSpanEnd = -1;

  for (let i = 0; i < text.length; ) {
    const cp = text.codePointAt(i)!;
    const charLen = cp > 0xffff ? 2 : 1;
    const rawChar = text.slice(i, i + charLen);

    if (/\s/.test(rawChar)) {
      lastMarkSpanEnd = -1;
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
      lastMarkSpanEnd = i + charLen;
    } else if (!inSpace && rawChar === '\u0640' && lastMarkSpanEnd === i) {
      // Allow combining marks following a tatweel to attach to the preceding base letter.
      lastMarkSpanEnd = i + charLen;
    } else if (!inSpace && projected.length > 0 && COMBINING_MARK_RE.test(rawChar) && lastMarkSpanEnd === i) {
      // Keep trailing combining marks attached to their base letter
      // so <mark> wrapping never splits a diacritic from its letter.
      const tailStart = projected[projected.length - 1].start;
      for (let k = projected.length - 1; k >= 0 && projected[k].start === tailStart; k--) {
        projected[k].end = i + charLen;
      }
      lastMarkSpanEnd = i + charLen;
    } else {
      lastMarkSpanEnd = -1;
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
  const ranges = collectMatches(projected, query);

  const queryNoSpace = query.replace(/\s+/g, '');
  if (queryNoSpace.length >= 2 && (ranges.length === 0 || queryNoSpace !== query || text.includes('\u200C') || /\s/.test(text))) {
    const noSpaceProjected = projected.filter(p => p.ch !== ' ');
    const noSpaceRanges = collectMatches(noSpaceProjected, queryNoSpace);
    for (const r of noSpaceRanges) {
      ranges.push(r);
    }
  }

  if (ranges.length <= 1) return ranges;

  ranges.sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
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
