/**
 * Unified subtitle layout engine shared by the Canvas preview and the ASS burn-in script.
 *
 * Both preview and export execute in the same high-precision coordinate space
 * (`ASS_PLAY_RES_Y = 1152`, 4× the logical 288p style units) so line wrapping, balanced
 * breaks, orientation-aware safe margins, box padding, and vertical clamping are
 * geometrically identical between what the user sees and what FFmpeg/libass burns.
 *
 * The preview draws a cue line run by run, because each style run needs its own font,
 * colour and outline and a canvas can only set those per `fillText` call. Laying those
 * runs out left to right is only correct for a line that reads left to right: a
 * right-to-left line puts its first run — the words the sentence starts with — at the
 * right edge of the line box and walks left.
 *
 * That is the order the bidi algorithm gives the line, and it is the order libass
 * renders when a line stays a single run. Mixed-style lines split libass shaping runs
 * on override tag boundaries, so `orderVisualLineSpans` below resolves run-level UAX #9
 * ordering (including mixed-script spans, European digits after LTR runs, and neutral
 * boundary whitespace/punctuation) once for both the Canvas preview and ASS export.
 */

export const LOGICAL_PLAY_RES_Y = 288;
export const ASS_RES_MULTIPLIER = 4;
export const ASS_PLAY_RES_Y = LOGICAL_PLAY_RES_Y * ASS_RES_MULTIPLIER;
export const DEFAULT_HARDSUB_FONT_SIZE = 14;
export const DEFAULT_HARDSUB_OUTLINE_SIZE = 1;

/**
 * Maps the user-facing outline slider value (`0..8`, `0.5` steps) and active `fontSize`
 * into logical 288p ASS outline units.
 *
 * - Keeps `0 -> 0` and `1 -> 1.0` at the reference `14px` font size (4 units at 1152p).
 * - Uses a sub-linear curve below `1` (`outline^0.62`, so `0.5 -> ~0.65`) and a gentle
 *   linear ramp above `1` (`1 + (outline - 1) * 0.35`, so `2 -> 1.35`, `8 -> 3.45`),
 *   preventing `2+` from ballooning into thick black blobs.
 * - Scales gently with `(fontSize / 14)^0.75` so small captions stay un-choked while
 *   large headings retain proportional edge separation.
 */
export function resolveLogicalOutlineSize(
  outlineSize: number,
  fontSize: number = DEFAULT_HARDSUB_FONT_SIZE,
): number {
  if (!Number.isFinite(outlineSize) || outlineSize <= 0) {
    return 0;
  }
  const clampedOutline = Math.min(8, outlineSize);
  const baseOutline =
    clampedOutline <= 1
      ? Math.pow(clampedOutline, 0.62)
      : 1 + (clampedOutline - 1) * 0.35;
  const safeFontSize =
    Number.isFinite(fontSize) && fontSize > 0 ? fontSize : DEFAULT_HARDSUB_FONT_SIZE;
  const fontScale = Math.pow(safeFontSize / DEFAULT_HARDSUB_FONT_SIZE, 0.75);
  return Math.round(baseOutline * fontScale * 10000) / 10000;
}

export type VideoOrientation = 'portrait' | 'square' | 'landscape';

export interface FontMetricsData {
  scale: number;
  ascentRatio: number;
  descentRatio: number;
}

export interface ScriptResolution {
  width: number;
  height: number;
  aspect: number;
  orientation: VideoOrientation;
  scaleFactor: number;
}

/**
 * Classifies video orientation from its display aspect ratio.
 */
export function classifyVideoOrientation(width: number, height: number): VideoOrientation {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return 'landscape';
  }
  const aspect = width / height;
  if (aspect < 0.85) return 'portrait';
  if (aspect <= 1.15) return 'square';
  return 'landscape';
}

/**
 * Returns the automatic per-side horizontal safe margin ratio (fraction of frame width)
 * tailored to video orientation:
 * - Portrait (9:16, 4:5, etc.): 4% per side (92% max outer box width, maximizes readable line length)
 * - Square (1:1): 4.5% per side (91% max outer box width)
 * - Landscape (16:9, 21:9, etc.): 5% per side (90% max outer box width)
 */
export function getOrientationSafeMarginRatio(width: number, height: number): number {
  const orientation = classifyVideoOrientation(width, height);
  if (orientation === 'portrait') return 0.04;
  if (orientation === 'square') return 0.045;
  return 0.05;
}

/**
 * Computes the shared script coordinate space dimensions for a given video display geometry.
 */
export function getScriptResolution(
  videoWidth: number,
  videoHeight: number,
  targetHeight: number = ASS_PLAY_RES_Y,
): ScriptResolution {
  const safeW = Number.isFinite(videoWidth) && videoWidth > 0 ? videoWidth : 16;
  const safeH = Number.isFinite(videoHeight) && videoHeight > 0 ? videoHeight : 9;
  const aspect = safeW / safeH;
  const height = Math.max(1, Math.round(targetHeight));
  const width = Math.max(1, Math.round(height * aspect));
  return {
    width,
    height,
    aspect,
    orientation: classifyVideoOrientation(safeW, safeH),
    scaleFactor: height / LOGICAL_PLAY_RES_Y,
  };
}

/**
 * Left edge of every run on a line, in logical (not visual) order.
 *
 * `widths` are the measured widths of the runs as they are drawn, and `startX` is the
 * left edge of the whole line box, which the alignment has already placed. Every run
 * is returned exactly once, and the runs together cover `[startX, startX + total]`
 * with no gap or overlap in either direction.
 */
export function spanOrigins(
  widths: number[],
  startX: number,
  direction: 'rtl' | 'ltr',
): number[] {
  if (direction === 'ltr') {
    const origins: number[] = [];
    let x = startX;
    for (const width of widths) {
      origins.push(x);
      x += width;
    }
    return origins;
  }

  const origins = new Array<number>(widths.length);
  let x = startX + widths.reduce((total, width) => total + width, 0);
  for (let i = 0; i < widths.length; i++) {
    x -= widths[i];
    origins[i] = x;
  }
  return origins;
}

export interface VisualLineRun<T extends WrappableSpan> {
  span: T;
  direction: 'rtl' | 'ltr';
}

interface BidiPiece<T extends WrappableSpan> {
  span: T;
  strong: 'rtl' | 'ltr' | null;
  isEn: boolean;
}

const BIDI_JOINER_OR_MARK_REGEX = /^[\p{M}\u200C\u200D]$/u;
const ASCII_DIGIT_REGEX = /^[0-9]$/;
const EN_SEPARATOR_REGEX = /^[.,:]$/;

/**
 * Splits a single styled span into maximal strong-RTL, strong-LTR, European-number (`EN`),
 * and neutral sub-pieces when the span mixes scripts or contains ASCII digits that may
 * participate in UAX #9 W7 (`L` + `EN` -> `L`). Combining marks and ZWNJ/ZWJ stay glued
 * to their preceding strong run so Persian/Arabic word shaping is never disrupted.
 */
function tokenizeBidiPieces<T extends WrappableSpan>(
  span: T,
  getStrongDirection: (text: string) => 'rtl' | 'ltr' | null,
): BidiPiece<T>[] {
  const chars = Array.from(span.text);
  const out: BidiPiece<T>[] = [];
  let i = 0;

  while (i < chars.length) {
    const ch = chars[i];
    const dir = getStrongDirection(ch);
    if (dir !== null) {
      let end = i + 1;
      while (end < chars.length) {
        const next = chars[end];
        if (getStrongDirection(next) === dir || BIDI_JOINER_OR_MARK_REGEX.test(next)) {
          end++;
        } else {
          break;
        }
      }
      out.push({ span: { ...span, text: chars.slice(i, end).join('') }, strong: dir, isEn: false });
      i = end;
      continue;
    }

    if (ASCII_DIGIT_REGEX.test(ch)) {
      let end = i + 1;
      while (end < chars.length) {
        const next = chars[end];
        if (ASCII_DIGIT_REGEX.test(next)) {
          end++;
        } else if (
          EN_SEPARATOR_REGEX.test(next) &&
          end + 1 < chars.length &&
          ASCII_DIGIT_REGEX.test(chars[end + 1])
        ) {
          end += 2;
        } else {
          break;
        }
      }
      out.push({ span: { ...span, text: chars.slice(i, end).join('') }, strong: null, isEn: true });
      i = end;
      continue;
    }

    let end = i + 1;
    while (end < chars.length) {
      const next = chars[end];
      if (getStrongDirection(next) !== null || ASCII_DIGIT_REGEX.test(next)) {
        break;
      }
      end++;
    }
    out.push({ span: { ...span, text: chars.slice(i, end).join('') }, strong: null, isEn: false });
    i = end;
  }

  return out;
}

/**
 * Reorders a wrapped cue line's styled spans into visual left-to-right order using
 * UAX #9 run-level BiDi rules (W7 European numbers after LTR + N1/N2 neutral resolution
 * + L2 level reversal), shared by both the Canvas preview and mixed-style ASS export.
 *
 * - Splits mixed-script spans (e.g. `<b>سلام</b> Whisper دنیا` or `<b>توجه:</b> API فارسی است.`)
 *   at strong-direction transitions before resolution, then re-coalesces adjacent same-style,
 *   same-direction pieces so plain runs stay intact without fragmenting Arabic shaping.
 * - Detaches leading/trailing whitespace from opposite-direction spans so spaces
 *   placed inside tags (e.g. `سلام<b> Whisper</b> دنیا`) stay on the logical boundary
 *   instead of flipping to the far side of the embedded phrase.
 * - Resolves European numbers (`0-9`) following a strong LTR run to `'ltr'` (UAX #9 W7),
 *   and resolves neutral spans (spaces/punctuation) between identical strong directions
 *   to that direction, and between opposite directions to `lineDirection`.
 * - Reverses top-level runs for RTL lines while keeping contiguous LTR runs (e.g.
 *   `سلام <b>Whisper</b> <i>Desktop</i> است` or `<b>README</b>.<b>md</b>`) in natural
 *   left-to-right reading order, and reverses contiguous RTL runs embedded in LTR lines.
 */
export function orderVisualLineSpans<T extends WrappableSpan>(
  spans: T[],
  lineDirection: 'rtl' | 'ltr',
  getStrongDirection: (text: string) => 'rtl' | 'ltr' | null,
): VisualLineRun<T>[] {
  if (spans.length === 0) return [];
  if (spans.length === 1) {
    const dir = getStrongDirection(spans[0].text) ?? lineDirection;
    return [{ span: spans[0], direction: dir }];
  }

  // Step 1: Partition mixed-script / numeric spans and detach boundary whitespace on
  // opposite-direction spans so every directional boundary participates in UAX #9 rules.
  const pieces: BidiPiece<T>[] = [];
  for (const span of spans) {
    if (!span.text) continue;
    let hasRtl = false;
    let hasLtr = false;
    let hasAsciiDigit = false;
    for (const ch of span.text) {
      const chDir = getStrongDirection(ch);
      if (chDir === 'rtl') hasRtl = true;
      else if (chDir === 'ltr') hasLtr = true;
      else if (ASCII_DIGIT_REGEX.test(ch)) hasAsciiDigit = true;
      if (hasRtl && hasLtr && hasAsciiDigit) break;
    }

    if ((hasRtl && hasLtr) || hasAsciiDigit) {
      pieces.push(...tokenizeBidiPieces(span, getStrongDirection));
      continue;
    }

    const strong: 'rtl' | 'ltr' | null = hasRtl ? 'rtl' : hasLtr ? 'ltr' : null;
    if (strong !== null && strong !== lineDirection) {
      const match = /^(\s*)([\s\S]*?)(\s*)$/.exec(span.text);
      if (match && (match[1] || match[3])) {
        if (match[1]) pieces.push({ span: { ...span, text: match[1] }, strong: null, isEn: false });
        if (match[2]) pieces.push({ span: { ...span, text: match[2] }, strong, isEn: false });
        if (match[3]) pieces.push({ span: { ...span, text: match[3] }, strong: null, isEn: false });
        continue;
      }
    }
    pieces.push({ span, strong, isEn: false });
  }

  if (pieces.length === 0) return [];

  // Step 2a: UAX #9 W7 — European numbers (`EN`) following a strong LTR run take `'ltr'`.
  let lastStrong: 'rtl' | 'ltr' = lineDirection;
  for (const piece of pieces) {
    if (piece.strong !== null) {
      lastStrong = piece.strong;
    } else if (piece.isEn && lastStrong === 'ltr') {
      piece.strong = 'ltr';
    }
  }

  // Step 2b: Resolve neutral pieces (UAX #9 N1/N2) using neighboring strong directions,
  // with sos/eos defaulting to `lineDirection`.
  const resolved: VisualLineRun<T>[] = pieces.map((piece) => ({
    span: piece.span,
    direction: piece.strong ?? lineDirection,
  }));

  let idx = 0;
  while (idx < pieces.length) {
    if (pieces[idx].strong !== null) {
      idx++;
      continue;
    }
    const start = idx;
    while (idx < pieces.length && pieces[idx].strong === null) {
      idx++;
    }
    const end = idx - 1;
    const prevStrong = start > 0 ? pieces[start - 1].strong! : lineDirection;
    const nextStrong = end + 1 < pieces.length ? pieces[end + 1].strong! : lineDirection;
    const neutralDir: 'rtl' | 'ltr' = prevStrong === nextStrong ? prevStrong : lineDirection;
    for (let k = start; k <= end; k++) {
      resolved[k].direction = neutralDir;
    }
  }

  // Step 2c: Re-coalesce adjacent pieces that share both style metadata and resolved
  // direction so split mixed-script / numeric spans merge cleanly into minimal shaping runs.
  const coalesced: VisualLineRun<T>[] = [];
  for (const run of resolved) {
    if (!run.span.text) continue;
    const prev = coalesced[coalesced.length - 1];
    if (prev && prev.direction === run.direction && sameStyleTemplate(prev.span, run.span)) {
      coalesced[coalesced.length - 1] = {
        span: { ...prev.span, text: prev.span.text + run.span.text },
        direction: prev.direction,
      };
    } else {
      coalesced.push(run);
    }
  }

  // Step 3: UAX #9 L2 visual reordering.
  // - LTR base (level 0): RTL spans are level 1 -> reverse each maximal RTL run.
  // - RTL base (level 1): LTR spans are level 2 -> reverse each maximal LTR run,
  //   then reverse the whole line so LTR runs stay left-to-right inside the RTL line.
  const oppositeDir: 'rtl' | 'ltr' = lineDirection === 'rtl' ? 'ltr' : 'rtl';
  const reordered = [...coalesced];

  let r = 0;
  while (r < reordered.length) {
    if (reordered[r].direction !== oppositeDir) {
      r++;
      continue;
    }
    const runStart = r;
    while (r < reordered.length && reordered[r].direction === oppositeDir) {
      r++;
    }
    let lo = runStart;
    let hi = r - 1;
    while (lo < hi) {
      const tmp = reordered[lo];
      reordered[lo] = reordered[hi];
      reordered[hi] = tmp;
      lo++;
      hi--;
    }
  }

  if (lineDirection === 'rtl') {
    reordered.reverse();
  }

  return reordered;
}

/**
 * Protects neutral punctuation (., !, ?, :, -, (), quotes, etc.) at span boundaries in RTL text
 * by anchoring them with Unicode Right-to-Left Marks (\u200F).
 */
export function protectRtlPunctuation(text: string, direction: 'rtl' | 'ltr'): string {
  if (direction !== 'rtl' || !text) return text;
  let res = text;
  if (/[\p{P}\p{S}]$/u.test(res)) {
    res = res + '\u200F';
  }
  if (/^[\p{P}\p{S}]/u.test(res)) {
    res = '\u200F' + res;
  }
  return res;
}

export interface OpticalFontMetrics {
  /** Exact libass GDI cell ascent (usWinAscent) used for `{\an8}{\pos(X, baseline - libassAscent)}`. */
  libassAscent: number;
  /** Exact libass GDI cell descent (usWinDescent). */
  libassDescent: number;
  /** Balanced optical glyph ascent above baseline used for symmetrical background boxes & vertical bounds. */
  visualAscent: number;
  /** Balanced optical glyph descent below baseline used for symmetrical background boxes & vertical bounds. */
  visualDescent: number;
  /** Baseline-to-baseline line height. */
  lineHeight: number;
}

/**
 * Computes both libass GDI cell metrics (for exact baseline alignment in FFmpeg) and
 * optically balanced glyph metrics (so fonts with tall OpenType diacritic headroom
 * like Inter or Vazirmatn still produce crisp, symmetrical background boxes).
 */
export function computeOpticalFontMetrics(
  fontSize: number,
  fontMetrics: FontMetricsData,
  isArabicScript: boolean = false,
): OpticalFontMetrics {
  const safeScale = fontMetrics.scale > 0 && Number.isFinite(fontMetrics.scale) ? fontMetrics.scale : 1;
  const totalFontHeight = fontSize / safeScale;
  const libassAscent = totalFontHeight * fontMetrics.ascentRatio;
  const libassDescent = totalFontHeight * fontMetrics.descentRatio;

  const maxVisualAscent = fontSize * (isArabicScript ? 0.88 : 0.85);
  const minVisualAscent = fontSize * 0.72;
  const visualAscent = Math.max(minVisualAscent, Math.min(libassAscent, maxVisualAscent));

  const maxVisualDescent = fontSize * (isArabicScript ? 0.38 : 0.28);
  const minVisualDescent = fontSize * (isArabicScript ? 0.28 : 0.22);
  const visualDescent = Math.max(minVisualDescent, Math.min(libassDescent, maxVisualDescent));

  const lineHeight = fontSize * (isArabicScript ? 1.42 : 1.35);

  return {
    libassAscent,
    libassDescent,
    visualAscent,
    visualDescent,
    lineHeight,
  };
}

export interface SubtitleBoxPaddingInput {
  fontSize: number;
  bgBoxRadius: number;
  outlineSize?: number;
  scaleFactor?: number;
  maxBoxWidth?: number;
  frameHeight?: number;
}

export interface SubtitleBoxPadding {
  paddingH: number;
  paddingV: number;
  radius: number;
}

/**
 * Computes proportional horizontal and vertical box padding that scales naturally with
 * font size, outline stroke width, and corner radius while capping horizontal padding
 * on narrow portrait frames so text retains ample readable width.
 */
export function calculateSubtitleBoxPadding(input: SubtitleBoxPaddingInput): SubtitleBoxPadding {
  const scale = input.scaleFactor ?? 1;
  const fontSize = Math.max(1, input.fontSize);
  const outline = Math.max(0, input.outlineSize ?? 0);
  const radius = Math.max(0, input.bgBoxRadius * scale);

  const rawPaddingV = Math.max(
    Math.max(1.5 * scale, fontSize * 0.22) + outline * 0.45,
    outline + 1.5 * scale,
  );
  const maxAllowedPaddingV = input.frameHeight
    ? Math.max(1.5 * scale, input.frameHeight * 0.06)
    : rawPaddingV;
  const paddingV = Math.round(Math.min(rawPaddingV, maxAllowedPaddingV) * 100) / 100;

  const desiredPaddingH = Math.max(
    fontSize * 0.38 + outline * 0.45,
    outline + 2.5 * scale,
    paddingV * 1.25,
    fontSize * 0.24 + radius * 0.28 + outline * 0.35,
  );
  const maxAllowedPaddingH = input.maxBoxWidth
    ? Math.max(2 * scale, input.maxBoxWidth * 0.09)
    : desiredPaddingH;
  const paddingH = Math.round(Math.min(desiredPaddingH, maxAllowedPaddingH) * 100) / 100;

  return { paddingH, paddingV, radius };
}

export interface SubtitleFrameConstraintsInput {
  frameWidth: number;
  frameHeight: number;
  fontSize: number;
  outlineSize: number;
  bgBox: boolean;
  bgBoxRadius: number;
  alignment: 'left' | 'center' | 'right';
  scaleFactor?: number;
}

export interface SubtitleFrameConstraints {
  orientation: VideoOrientation;
  safeMarginRatio: number;
  safeMarginX: number;
  maxBoxWidth: number;
  maxTextWidth: number;
  paddingH: number;
  paddingV: number;
  radius: number;
  outerInsetX: number;
  /** Nominal vertical anchor offset from `marginV` (base box padding when bgBox is on, 0 otherwise). */
  anchorPadV: number;
  /** Full outer vertical clearance (including outline or box padding) used for frame-edge clamping. */
  outerPadV: number;
  anchorX: number;
}

/**
 * Computes the orientation-aware horizontal safe area, maximum text wrap width,
 * box padding, and horizontal anchor so the outer edge of the subtitle (including
 * background box padding and outline stroke) never collides with or clips past
 * the video frame edges on portrait, square, or landscape videos.
 */
export function computeSubtitleFrameConstraints(
  input: SubtitleFrameConstraintsInput,
): SubtitleFrameConstraints {
  const scale = input.scaleFactor ?? (input.frameHeight / LOGICAL_PLAY_RES_Y);
  const orientation = classifyVideoOrientation(input.frameWidth, input.frameHeight);
  const safeMarginRatio = getOrientationSafeMarginRatio(input.frameWidth, input.frameHeight);
  const safeMarginX = Math.round(input.frameWidth * safeMarginRatio * 100) / 100;
  const maxBoxWidth = Math.max(1, Math.round((input.frameWidth - safeMarginX * 2) * 100) / 100);
  const outline = Math.max(0, input.outlineSize);

  const boxPadding = calculateSubtitleBoxPadding({
    fontSize: input.fontSize,
    bgBoxRadius: input.bgBoxRadius,
    outlineSize: outline,
    scaleFactor: scale,
    maxBoxWidth,
    frameHeight: input.frameHeight,
  });
  const baseBoxPadding = input.bgBox
    ? calculateSubtitleBoxPadding({
        fontSize: input.fontSize,
        bgBoxRadius: input.bgBoxRadius,
        outlineSize: 0,
        scaleFactor: scale,
        maxBoxWidth,
        frameHeight: input.frameHeight,
      })
    : null;

  // Keep outline changes from shifting text wrapping or horizontal alignment unless
  // an extreme stroke would actually spill past the orientation safe margin.
  const outerInsetX = input.bgBox ? boxPadding.paddingH : Math.max(0, outline - safeMarginX);
  const anchorPadV = baseBoxPadding ? baseBoxPadding.paddingV : 0;
  const outerPadV = input.bgBox ? boxPadding.paddingV : outline;
  const maxTextWidth = Math.max(
    Math.min(maxBoxWidth, input.fontSize),
    Math.round((maxBoxWidth - outerInsetX * 2) * 100) / 100,
  );

  let anchorX: number;
  if (input.alignment === 'left') {
    anchorX = safeMarginX + outerInsetX;
  } else if (input.alignment === 'right') {
    anchorX = input.frameWidth - safeMarginX - outerInsetX;
  } else {
    anchorX = input.frameWidth / 2;
  }
  anchorX = Math.round(anchorX * 100) / 100;

  return {
    orientation,
    safeMarginRatio,
    safeMarginX,
    maxBoxWidth,
    maxTextWidth,
    paddingH: boxPadding.paddingH,
    paddingV: boxPadding.paddingV,
    radius: boxPadding.radius,
    outerInsetX,
    anchorPadV,
    outerPadV,
    anchorX,
  };
}

export interface SubtitleLineLayoutInput {
  lineCount: number;
  lineHeight: number;
  verticalAlign: 'top' | 'middle' | 'bottom';
  marginV: number;
  canvasHeight: number;
  textAscent: number;
  textDescent: number;
  /** Extra outer padding above the first line's visual top for nominal anchor placement. */
  outerPadTop?: number;
  /** Extra outer padding below the last line's visual bottom for nominal anchor placement. */
  outerPadBottom?: number;
  /**
   * Extra outer clearance above the first line enforced by `clampToFrame` (e.g. outline stroke
   * or full bgBox padding). Defaults to `outerPadTop`.
   */
  clampPadTop?: number;
  /**
   * Extra outer clearance below the last line enforced by `clampToFrame` (e.g. outline stroke
   * or full bgBox padding). Defaults to `outerPadBottom`.
   */
  clampPadBottom?: number;
  /** Keep the full visual block (including outer padding) inside [0, canvasHeight]. Defaults to true. */
  clampToFrame?: boolean;
}

export interface SubtitleLineLayout {
  firstBaselineY: number;
  lastBaselineY: number;
  baselineYs: number[];
}

/**
 * Computes baseline Y coordinates for each wrapped line of a subtitle cue so the
 * Canvas preview and generated ASS script share identical vertical positioning.
 *
 * - Top (`7,8,9`): nominal top (`baseline - textAscent - outerPadTop`) starts at `marginV`.
 * - Middle (`4,5,6`): nominal visual block midpoint sits at `canvasHeight / 2`.
 * - Bottom (`1,2,3`): nominal bottom (`baseline + textDescent + outerPadBottom`) rests at `canvasHeight - marginV`
 *   and preceding lines stack upward.
 * - When `clampToFrame` is enabled (default), shifts the block back inside `[0, canvasHeight]`
 *   accounting for `clampPadTop`/`clampPadBottom` if a multi-line cue, thick outline, or
 *   extreme `marginV` would otherwise clip off the top or bottom edge.
 */
export function calculateSubtitleLineLayout(input: SubtitleLineLayoutInput): SubtitleLineLayout {
  const count = Math.max(0, input.lineCount);
  const span = Math.max(0, count - 1) * input.lineHeight;
  const padTop = Math.max(0, input.outerPadTop ?? 0);
  const padBottom = Math.max(0, input.outerPadBottom ?? 0);
  const clampTop = Math.max(padTop, input.clampPadTop ?? padTop);
  const clampBottom = Math.max(padBottom, input.clampPadBottom ?? padBottom);

  let firstBaselineY: number;
  if (input.verticalAlign === 'top') {
    firstBaselineY = input.marginV + padTop + input.textAscent;
  } else if (input.verticalAlign === 'middle') {
    firstBaselineY =
      input.canvasHeight / 2 -
      span / 2 +
      (input.textAscent - input.textDescent + padTop - padBottom) / 2;
  } else {
    const lastBaselineY = input.canvasHeight - input.marginV - padBottom - input.textDescent;
    firstBaselineY = lastBaselineY - span;
  }

  if (count > 0 && input.clampToFrame !== false && input.canvasHeight > 0) {
    const outerTop = firstBaselineY - input.textAscent - clampTop;
    const outerBottom = firstBaselineY + span + input.textDescent + clampBottom;
    const totalBlockHeight = outerBottom - outerTop;

    if (totalBlockHeight >= input.canvasHeight) {
      // Block taller than frame: anchor symmetrically around vertical center
      firstBaselineY =
        input.canvasHeight / 2 -
        span / 2 +
        (input.textAscent - input.textDescent + clampTop - clampBottom) / 2;
    } else if (outerTop < 0) {
      firstBaselineY += -outerTop;
    } else if (outerBottom > input.canvasHeight) {
      firstBaselineY -= outerBottom - input.canvasHeight;
    }
  }

  const baselineYs: number[] = [];
  for (let i = 0; i < count; i++) {
    baselineYs.push(Math.round((firstBaselineY + i * input.lineHeight) * 100) / 100);
  }
  const resolvedFirst = count > 0 ? baselineYs[0] : Math.round(firstBaselineY * 100) / 100;
  const resolvedLast = count > 0 ? baselineYs[count - 1] : resolvedFirst;

  return {
    firstBaselineY: resolvedFirst,
    lastBaselineY: resolvedLast,
    baselineYs,
  };
}

export interface SubtitleBoxGeometry {
  boxX: number;
  boxY: number;
  boxWidth: number;
  boxHeight: number;
  radius: number;
  paddingH: number;
  paddingV: number;
}

export interface SubtitleBoxInput {
  firstBaselineY: number;
  lastBaselineY: number;
  maxLineWidth: number;
  fontSize: number;
  anchorX: number;
  alignment: 'left' | 'center' | 'right';
  bgBoxRadius: number;
  scaleFactor?: number;
  textAscent?: number;
  textDescent?: number;
  outlineSize?: number;
  paddingH?: number;
  paddingV?: number;
  frameWidth?: number;
  frameHeight?: number;
}

/**
 * Computes balanced geometry for subtitle background boxes (both Canvas preview and ASS vector shape).
 *
 * Ensures:
 * 1. Proportional horizontal & vertical padding scaled to font size, outline stroke, and corner radius.
 * 2. Symmetrical visual vertical padding anchored to optical typography metrics.
 * 3. Hard horizontal & vertical clamping to `[0, frameWidth] × [0, frameHeight]` when frame bounds
 *    are provided so the box can never clip past the video edges.
 */
export function calculateSubtitleBoxGeometry(input: SubtitleBoxInput): SubtitleBoxGeometry {
  const scale = input.scaleFactor ?? 1;
  const computedPadding = calculateSubtitleBoxPadding({
    fontSize: input.fontSize,
    bgBoxRadius: input.bgBoxRadius,
    outlineSize: input.outlineSize,
    scaleFactor: scale,
    maxBoxWidth: input.frameWidth ? input.frameWidth * 0.9 : undefined,
    frameHeight: input.frameHeight,
  });

  const paddingV = input.paddingV ?? computedPadding.paddingV;
  const paddingH = input.paddingH ?? computedPadding.paddingH;
  const radius = computedPadding.radius;

  let boxWidth = Math.round((input.maxLineWidth + paddingH * 2) * 100) / 100;
  const ascent = input.textAscent ?? input.fontSize * 0.85;
  const descent = input.textDescent ?? input.fontSize * 0.28;
  let boxTop = input.firstBaselineY - ascent - paddingV;
  let boxBottom = input.lastBaselineY + descent + paddingV;

  if (input.frameHeight && input.frameHeight > 0) {
    boxTop = Math.max(0, boxTop);
    boxBottom = Math.min(input.frameHeight, boxBottom);
  }

  const boxHeight = Math.max(0, Math.round((boxBottom - boxTop) * 100) / 100);
  const boxY = Math.round(boxTop * 100) / 100;

  let boxX = 0;
  if (input.alignment === 'left') {
    boxX = input.anchorX - paddingH;
  } else if (input.alignment === 'right') {
    boxX = input.anchorX - boxWidth + paddingH;
  } else {
    boxX = input.anchorX - boxWidth / 2;
  }

  if (input.frameWidth && input.frameWidth > 0) {
    if (boxWidth > input.frameWidth) {
      boxWidth = Math.round(input.frameWidth * 100) / 100;
      boxX = 0;
    } else {
      boxX = Math.max(0, Math.min(input.frameWidth - boxWidth, boxX));
    }
  }
  boxX = Math.round(boxX * 100) / 100;

  const clampedRadius = Math.round(Math.min(radius, boxWidth / 2, boxHeight / 2) * 100) / 100;

  return {
    boxX,
    boxY,
    boxWidth,
    boxHeight,
    radius: clampedRadius,
    paddingH,
    paddingV,
  };
}

export interface WrappableSpan {
  text: string;
}

function segmentGraphemes(text: string): string[] {
  const IntlWithSegmenter = Intl as typeof Intl & {
    Segmenter?: new (
      locales?: string | string[],
      options?: { granularity?: 'grapheme' | 'word' | 'sentence' },
    ) => { segment(input: string): Iterable<{ segment: string }> };
  };
  if (typeof IntlWithSegmenter.Segmenter === 'function') {
    const segmenter = new IntlWithSegmenter.Segmenter(undefined, { granularity: 'grapheme' });
    const out: string[] = [];
    for (const seg of segmenter.segment(text)) {
      out.push(seg.segment);
    }
    return out;
  }
  return Array.from(text);
}

interface AtomicUnit<T extends WrappableSpan> {
  spans: T[];
  isWhitespace: boolean;
  width: number;
}

function splitOverwideWordUnit<T extends WrappableSpan>(
  unit: AtomicUnit<T>,
  maxTextWidth: number,
  measureSpanWidth: (span: T) => number,
): AtomicUnit<T>[] {
  if (unit.width <= maxTextWidth || maxTextWidth <= 0) {
    return [unit];
  }

  // Flatten styled characters so inline formatting inside a long word/URL is preserved
  const styledChars: Array<{ template: T; ch: string }> = [];
  for (const span of unit.spans) {
    for (const ch of segmentGraphemes(span.text)) {
      styledChars.push({ template: span, ch });
    }
  }
  if (styledChars.length <= 1) {
    return [unit];
  }

  const chunks: AtomicUnit<T>[] = [];
  let currentSpans: T[] = [];
  let currentWidth = 0;

  const pushCharToSpans = (target: T[], template: T, ch: string) => {
    const last = target[target.length - 1];
    if (last && sameStyleTemplate(last, template)) {
      target[target.length - 1] = { ...last, text: last.text + ch };
    } else {
      target.push({ ...template, text: ch });
    }
  };

  for (const item of styledChars) {
    const candidateSpans = currentSpans.map((s) => ({ ...s }));
    pushCharToSpans(candidateSpans, item.template, item.ch);
    const candidateWidth = candidateSpans.reduce((sum, s) => sum + measureSpanWidth(s), 0);

    if (candidateWidth > maxTextWidth && currentSpans.length > 0) {
      chunks.push({ spans: currentSpans, isWhitespace: false, width: currentWidth });
      const singleSpan = { ...item.template, text: item.ch };
      currentSpans = [singleSpan];
      currentWidth = measureSpanWidth(singleSpan);
    } else {
      currentSpans = candidateSpans;
      currentWidth = candidateWidth;
    }
  }

  if (currentSpans.length > 0) {
    chunks.push({ spans: currentSpans, isWhitespace: false, width: currentWidth });
  }

  return chunks;
}

function sameStyleTemplate<T extends WrappableSpan>(a: T, b: T): boolean {
  const keysA = Object.keys(a) as Array<keyof T>;
  const keysB = Object.keys(b) as Array<keyof T>;
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    if (key === 'text') continue;
    if (a[key] !== b[key]) return false;
  }
  return true;
}

/**
 * Merges consecutive spans that share identical style metadata into a single span.
 * Preserves native BiDi/shaping for plain runs on Canvas and keeps `orderVisualLineSpans`
 * operating on minimal style runs instead of fragmenting words.
 */
export function coalesceSameStyleSpans<T extends WrappableSpan>(spans: T[]): T[] {
  const merged: T[] = [];
  for (const span of spans) {
    if (!span.text) continue;
    const prev = merged[merged.length - 1];
    if (prev && sameStyleTemplate(prev, span)) {
      merged[merged.length - 1] = { ...prev, text: prev.text + span.text };
    } else {
      merged.push({ ...span });
    }
  }
  return merged;
}

function buildAtomicUnits<T extends WrappableSpan>(
  spans: T[],
  maxTextWidth: number,
  measureSpanWidth: (span: T) => number,
): AtomicUnit<T>[] {
  // Group contiguous non-whitespace spans into a single word unit so mid-word
  // style changes (e.g. `<b>Hel</b>lo`) are never split across lines.
  const rawUnits: AtomicUnit<T>[] = [];
  for (const span of spans) {
    const pieces = span.text.split(/(\s+)/).filter((p) => p.length > 0);
    for (const piece of pieces) {
      const isWhitespace = /^\s+$/.test(piece);
      const pieceSpan: T = { ...span, text: piece };
      const width = measureSpanWidth(pieceSpan);
      const prev = rawUnits[rawUnits.length - 1];
      if (prev && prev.isWhitespace === isWhitespace) {
        prev.spans.push(pieceSpan);
        prev.width += width;
      } else {
        rawUnits.push({ spans: [pieceSpan], isWhitespace, width });
      }
    }
  }

  // Trim leading and trailing pure-whitespace units
  while (rawUnits.length > 0 && rawUnits[0].isWhitespace) {
    rawUnits.shift();
  }
  while (rawUnits.length > 0 && rawUnits[rawUnits.length - 1].isWhitespace) {
    rawUnits.pop();
  }

  // Break any over-wide non-whitespace unit (e.g. long URL or CJK string without spaces)
  const units: AtomicUnit<T>[] = [];
  for (const unit of rawUnits) {
    if (!unit.isWhitespace && unit.width > maxTextWidth && maxTextWidth > 0) {
      units.push(...splitOverwideWordUnit(unit, maxTextWidth, measureSpanWidth));
    } else {
      units.push(unit);
    }
  }
  return units;
}

/**
 * Wraps styled text spans within `maxTextWidth` using optimal balanced line wrapping:
 * 1. Keeps the exact minimum number of lines required to fit within `maxTextWidth`.
 * 2. Distributes words evenly across those lines (avoiding awkward orphan words and
 *    preventing the first line from unnecessarily stretching background boxes to the edge).
 * 3. Safely breaks unbreakable long tokens (URLs, hashtags, CJK) at grapheme boundaries
 *    so text can never overflow past the safe area.
 */
export function wrapSpansBalanced<T extends WrappableSpan>(
  spans: T[],
  maxTextWidth: number,
  measureSpanWidth: (span: T) => number,
): T[][] {
  const units = buildAtomicUnits(spans, maxTextWidth, measureSpanWidth);
  if (units.length === 0) return [];

  const totalWidth = units.reduce((sum, u) => sum + u.width, 0);
  if (maxTextWidth <= 0 || totalWidth <= maxTextWidth) {
    return [coalesceSameStyleSpans(units.flatMap((u) => u.spans))];
  }

  // Extract word units and the optional separator preceding each word (index > 0)
  const words: AtomicUnit<T>[] = [];
  const sepBefore: Array<AtomicUnit<T> | null> = [];
  let pendingSep: AtomicUnit<T> | null = null;
  for (const unit of units) {
    if (unit.isWhitespace) {
      pendingSep = unit;
    } else {
      words.push(unit);
      sepBefore.push(words.length > 1 ? pendingSep : null);
      pendingSep = null;
    }
  }

  const n = words.length;
  if (n === 0) return [];

  // Prefix sums for O(1) line width queries:
  // width of line words[i..j] (inclusive) = sum of word widths i..j + sum of sepBefore (i+1)..j
  const wordPrefix = new Array<number>(n + 1).fill(0);
  const sepPrefix = new Array<number>(n + 1).fill(0);
  for (let i = 0; i < n; i++) {
    wordPrefix[i + 1] = wordPrefix[i] + words[i].width;
    sepPrefix[i + 1] = sepPrefix[i] + (sepBefore[i]?.width ?? 0);
  }
  const rangeWidth = (i: number, j: number): number =>
    (wordPrefix[j + 1] - wordPrefix[i]) + (sepPrefix[j + 1] - sepPrefix[i + 1]);

  // Fast greedy pass: computes minimum line count and serves as fallback for very long blocks
  const greedyBreaks: Array<[number, number]> = [];
  let lineStart = 0;
  for (let i = 1; i < n; i++) {
    if (rangeWidth(lineStart, i) > maxTextWidth) {
      greedyBreaks.push([lineStart, i - 1]);
      lineStart = i;
    }
  }
  greedyBreaks.push([lineStart, n - 1]);

  const minLines = greedyBreaks.length;

  const materialize = (ranges: Array<[number, number]>): T[][] =>
    ranges.map(([start, end]) => {
      const lineSpans: T[] = [];
      for (let idx = start; idx <= end; idx++) {
        if (idx > start && sepBefore[idx]) {
          lineSpans.push(...sepBefore[idx]!.spans);
        }
        lineSpans.push(...words[idx].spans);
      }
      return coalesceSameStyleSpans(lineSpans);
    });

  // Only run balanced DP for typical subtitle cues (<= 80 words and >= 2 lines)
  if (minLines <= 1 || n > 80) {
    return materialize(greedyBreaks);
  }

  const targetWidth = totalWidth / minLines;
  const INF = Number.POSITIVE_INFINITY;

  // dp[k][j] = minimum badness to partition words[0..j-1] into k lines
  const dp: number[][] = Array.from({ length: minLines + 1 }, () => new Array<number>(n + 1).fill(INF));
  const prevIdx: number[][] = Array.from({ length: minLines + 1 }, () => new Array<number>(n + 1).fill(-1));
  const lastWidth: number[][] = Array.from({ length: minLines + 1 }, () => new Array<number>(n + 1).fill(0));
  dp[0][0] = 0;

  for (let k = 1; k <= minLines; k++) {
    for (let end = k; end <= n - (minLines - k); end++) {
      for (let start = end - 1; start >= k - 1; start--) {
        const w = rangeWidth(start, end - 1);
        // Allow a single word on a line even if its single-grapheme width slightly exceeds maxTextWidth
        if (w > maxTextWidth && end - start > 1) {
          break;
        }
        const prevCost = dp[k - 1][start];
        if (!Number.isFinite(prevCost)) continue;

        const diff = w - targetWidth;
        // Slight preference for balanced / bottom-heavy pyramid shape on ties
        const pyramidPenalty =
          k > 1 && lastWidth[k - 1][start] > w
            ? 0.05 * (lastWidth[k - 1][start] - w) * (lastWidth[k - 1][start] - w)
            : 0;
        const cost = prevCost + diff * diff + pyramidPenalty;

        if (cost < dp[k][end]) {
          dp[k][end] = cost;
          prevIdx[k][end] = start;
          lastWidth[k][end] = w;
        }
      }
    }
  }

  if (!Number.isFinite(dp[minLines][n])) {
    return materialize(greedyBreaks);
  }

  const ranges: Array<[number, number]> = [];
  let cursor = n;
  for (let k = minLines; k >= 1; k--) {
    const start = prevIdx[k][cursor];
    if (start < 0) return materialize(greedyBreaks);
    ranges.push([start, cursor - 1]);
    cursor = start;
  }
  ranges.reverse();
  return materialize(ranges);
}

/**
 * Escapes literal ASS override braces and neutralizes backslash escape sequences
 * (`\N`, `\n`, `\h`) with a zero-width word joiner so literal backslashes in cues
 * (e.g. `C:\NewFolder`) never trigger unintended line breaks in libass.
 */
export function escapeAssDialogueText(text: string): string {
  return text
    .replace(/\{/g, '\\{')
    .replace(/\}/g, '\\}')
    .replace(/\\([Nnh])/g, '\\\u2060$1');
}

/**
 * Prepares a styled span's text for an ASS Dialogue line so libass renders it
 * identically to the Canvas preview:
 * - Escapes ASS override braces and neutralizes `\N`, `\n`, `\h` sequences.
 * - For RTL spans, anchors boundary punctuation and leading/trailing spaces with
 *   RLM (`\u200F`) so libass never collapses inter-run spaces when spans are written
 *   in visual order, and wraps the run in RLE/PDF (`\u202B...\u202C`) so FriBidi sets
 *   RTL embedding level 1 instead of scrambling Persian+English runs under libass's
 *   default LTR base paragraph direction.
 */
export function formatAssSpanText(text: string, direction: 'rtl' | 'ltr'): string {
  if (!text) return '';
  let formatted = protectRtlPunctuation(text, direction);
  if (direction === 'rtl') {
    if (/^\s/.test(formatted)) {
      formatted = `\u200F${formatted}`;
    }
    if (/\s$/.test(formatted)) {
      formatted = `${formatted}\u200F`;
    }
    return `\u202B${escapeAssDialogueText(formatted)}\u202C`;
  }
  return escapeAssDialogueText(formatted);
}

const BUNDLED_LATIN_ONLY_FONTS = new Set([
  'inter',
  'inter 24pt',
  'roboto',
  'outfit',
  'jetbrains mono',
  'jetbrainsmono',
  'lora',
  'montserrat',
]);

/**
 * Returns true if the font is one of the bundled Latin-only fonts that lack Arabic/Persian glyphs.
 */
export function isBundledLatinOnlyFont(fontName: string): boolean {
  return BUNDLED_LATIN_ONLY_FONTS.has(fontName.trim().toLowerCase());
}

/**
 * Detects if a text contains Arabic/Persian Unicode characters.
 */
export function hasArabicScript(text: string): boolean {
  return /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/u.test(text);
}

/**
 * Checks if a font name is a font designed for Arabic/Persian script.
 */
export function isArabicScriptFont(fontName: string): boolean {
  const arabicFonts = [
    'vazirmatn',
    'vazir',
    'shabnam',
    'samim',
    'sahel',
    'iransans',
    'iran sans',
    'iranyekan',
    'yekan',
    'estedad',
    'mikhak',
    'dana',
    'peyda',
    'lalezar',
    'parastoo',
    'tanha',
    'gandom',
    'nahid',
    'nazanin',
    'mitra',
    'roya',
    'titr',
    'zar',
    'nastaliq',
    'naskh',
    'arabic',
    'farsi',
    'persian',
    'cairo',
    'amiri',
    'tajawal',
    'almarai',
    'scheherazade',
    'lateef',
    'harmattan',
    'markazi',
    'geeza',
    'dubai',
    'tahoma',
  ];
  const clean = fontName.trim().toLowerCase();
  return arabicFonts.some((f) => clean.includes(f));
}

/**
 * Resolves the effective font for rendering and metrics calculation.
 * - Bundled Latin-only fonts always fall back to 'Vazirmatn' when Arabic/Persian script
 *   is present so missing glyphs never cause mismatched fallback metrics.
 * - Explicitly chosen system fonts (`allowCustomSystemFont = true`) are preserved so
 *   users can render Persian/Arabic subtitles with any installed Arabic-capable system font.
 */
export function resolveEffectiveFont(
  selectedFont: string,
  text: string,
  allowCustomSystemFont = false,
): string {
  if (!hasArabicScript(text)) {
    return selectedFont;
  }
  if (isBundledLatinOnlyFont(selectedFont)) {
    return 'Vazirmatn';
  }
  if (isArabicScriptFont(selectedFont) || allowCustomSystemFont) {
    return selectedFont;
  }
  return 'Vazirmatn';
}

/**
 * Maps display font names to their internal OpenType Font Family (Name ID 1)
 * required by libass / Fontconfig.
 */
export function toAssFontName(fontName: string): string {
  const clean = fontName.replace(/,/g, '').replace(/['"]/g, '').trim();
  if (clean.toLowerCase() === 'inter') {
    return 'Inter 24pt';
  }
  return clean;
}
