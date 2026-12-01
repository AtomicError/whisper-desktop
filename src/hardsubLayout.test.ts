import { describe, expect, it } from 'vitest';
import {
  ASS_PLAY_RES_Y,
  ASS_RES_MULTIPLIER,
  DEFAULT_HARDSUB_FONT_SIZE,
  DEFAULT_HARDSUB_OUTLINE_SIZE,
  LOGICAL_PLAY_RES_Y,
  resolveLogicalOutlineSize,
  spanOrigins,
  orderVisualLineSpans,
  protectRtlPunctuation,
  classifyVideoOrientation,
  getOrientationSafeMarginRatio,
  getScriptResolution,
  computeOpticalFontMetrics,
  calculateSubtitleBoxPadding,
  computeSubtitleFrameConstraints,
  calculateSubtitleLineLayout,
  calculateSubtitleBoxGeometry,
  coalesceSameStyleSpans,
  wrapSpansBalanced,
  escapeAssDialogueText,
  formatAssSpanText,
  isBundledLatinOnlyFont,
  hasArabicScript,
  isArabicScriptFont,
  resolveEffectiveFont,
  toAssFontName,
} from './hardsubLayout';

/**
 * The canvas preview draws a cue line one style run at a time, so this function
 * decides the visual order of those runs. A right-to-left line must place its first
 * run at the right edge; reversing that is invisible in the DOM and only shows up as
 * mirrored Persian in the preview, which is why it is pinned here.
 */

describe('spanOrigins', () => {
  it('lays runs out from the left for a left-to-right line', () => {
    expect(spanOrigins([10, 20, 30], 100, 'ltr')).toEqual([100, 110, 130]);
  });

  it('lays runs out from the right for a right-to-left line', () => {
    // First run rightmost, last run ending on the left edge of the line box.
    expect(spanOrigins([10, 20, 30], 100, 'rtl')).toEqual([150, 130, 100]);
  });

  it('covers the line box exactly, with no gap or overlap, in either direction', () => {
    const widths = [7, 13, 5, 40];
    const total = widths.reduce((sum, width) => sum + width, 0);
    for (const direction of ['ltr', 'rtl'] as const) {
      const origins = spanOrigins(widths, 40, direction);
      const boxes = origins
        .map((x, i) => [x, x + widths[i]] as [number, number])
        .sort((a, b) => a[0] - b[0]);
      expect(boxes[0][0]).toBe(40);
      expect(boxes[boxes.length - 1][1]).toBe(40 + total);
      for (let i = 1; i < boxes.length; i++) {
        expect(boxes[i][0]).toBe(boxes[i - 1][1]);
      }
    }
  });

  it('walks leftwards for rtl and rightwards for ltr', () => {
    const widths = [10, 20, 30];
    const rtl = spanOrigins(widths, 0, 'rtl');
    const ltr = spanOrigins(widths, 0, 'ltr');
    expect(rtl[0]).toBeGreaterThan(rtl[1]);
    expect(rtl[1]).toBeGreaterThan(rtl[2]);
    expect(ltr[0]).toBeLessThan(ltr[1]);
    expect(ltr[1]).toBeLessThan(ltr[2]);
  });

  it('is identical in both directions for a single run, which is why one run never showed the bug', () => {
    expect(spanOrigins([42], 12, 'ltr')).toEqual([12]);
    expect(spanOrigins([42], 12, 'rtl')).toEqual([12]);
  });

  it('returns nothing for a line with no runs', () => {
    expect(spanOrigins([], 100, 'ltr')).toEqual([]);
    expect(spanOrigins([], 100, 'rtl')).toEqual([]);
  });
});

describe('orderVisualLineSpans', () => {
  const strongDir = (text: string): 'rtl' | 'ltr' | null => {
    for (const ch of text) {
      if (!/\p{L}/u.test(ch)) continue;
      return /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/.test(ch) ? 'rtl' : 'ltr';
    }
    return null;
  };

  it('keeps multi-span LTR phrases in left-to-right order inside an RTL line', () => {
    const spans = [
      { text: 'سلام ', bold: false },
      { text: 'Whisper', bold: true },
      { text: ' ', bold: false },
      { text: 'Desktop', bold: false, italic: true },
      { text: ' است', bold: false },
    ];
    const visual = orderVisualLineSpans(spans, 'rtl', strongDir);
    expect(visual.map((r) => [r.span.text, r.direction])).toEqual([
      [' است', 'rtl'],
      ['Whisper', 'ltr'],
      [' ', 'ltr'],
      ['Desktop', 'ltr'],
      ['سلام ', 'rtl'],
    ]);
  });

  it('keeps dotted LTR identifiers like README.md intact across style tags in an RTL line', () => {
    const spans = [
      { text: 'فایل ', bold: false },
      { text: 'README', bold: true },
      { text: '.', bold: false },
      { text: 'md', bold: true },
      { text: ' را باز کنید', bold: false },
    ];
    const visual = orderVisualLineSpans(spans, 'rtl', strongDir);
    expect(visual.map((r) => r.span.text)).toEqual([' را باز کنید', 'README', '.', 'md', 'فایل ']);
  });

  it('detaches boundary whitespace from LTR spans in RTL lines so spaces stay between Persian and English words', () => {
    const leadingSpace = [
      { text: 'سلام', bold: false },
      { text: ' Whisper', bold: true },
      { text: ' دنیا', bold: false },
    ];
    const visualLeading = orderVisualLineSpans(leadingSpace, 'rtl', strongDir);
    expect(visualLeading.map((r) => [r.span.text, r.direction])).toEqual([
      [' دنیا', 'rtl'],
      ['Whisper', 'ltr'],
      [' ', 'rtl'],
      ['سلام', 'rtl'],
    ]);

    const trailingSpace = [
      { text: 'سلام ', bold: false },
      { text: 'Whisper ', bold: true },
      { text: 'دنیا', bold: false },
    ];
    const visualTrailing = orderVisualLineSpans(trailingSpace, 'rtl', strongDir);
    expect(visualTrailing.map((r) => [r.span.text, r.direction])).toEqual([
      ['دنیا', 'rtl'],
      [' ', 'rtl'],
      ['Whisper', 'ltr'],
      ['سلام ', 'rtl'],
    ]);
  });

  it('reverses contiguous RTL spans embedded inside an LTR line', () => {
    const spans = [
      { text: 'Hello ', bold: false },
      { text: 'سلام', bold: true },
      { text: ' ', bold: false },
      { text: 'دنیا', italic: true },
      { text: '!', bold: false },
    ];
    const visual = orderVisualLineSpans(spans, 'ltr', strongDir);
    expect(visual.map((r) => [r.span.text, r.direction])).toEqual([
      ['Hello ', 'ltr'],
      ['دنیا', 'rtl'],
      [' ', 'rtl'],
      ['سلام', 'rtl'],
      ['!', 'ltr'],
    ]);
  });

  it('keeps single-span lines intact without splitting', () => {
    const single = [{ text: 'نرم‌افزار Whisper Desktop عالی است.', bold: true }];
    expect(orderVisualLineSpans(single, 'rtl', strongDir)).toEqual([
      { span: single[0], direction: 'rtl' },
    ]);
  });

  it('splits mixed RTL+LTR spans in multi-span RTL lines so Persian words and punctuation stay in reading order', () => {
    // <b>سلام</b> Whisper دنیا
    const mixed1 = [
      { text: 'سلام', bold: true },
      { text: ' Whisper دنیا', bold: false },
    ];
    expect(orderVisualLineSpans(mixed1, 'rtl', strongDir).map((r) => [r.span.text, r.direction])).toEqual([
      [' دنیا', 'rtl'],
      ['Whisper', 'ltr'],
      [' ', 'rtl'],
      ['سلام', 'rtl'],
    ]);

    // <b>توجه:</b> API فارسی است.
    const mixed2 = [
      { text: 'توجه:', bold: true },
      { text: ' API فارسی است.', bold: false },
    ];
    expect(orderVisualLineSpans(mixed2, 'rtl', strongDir).map((r) => [r.span.text, r.direction])).toEqual([
      [' فارسی است.', 'rtl'],
      ['API', 'ltr'],
      [' ', 'rtl'],
      ['توجه:', 'rtl'],
    ]);

    // Multi-word LTR inside mixed span keeps ZWNJ words intact and coalesces same-direction runs
    const mixed3 = [
      { text: 'سلام', bold: true },
      { text: ' Whisper Desktop نرم‌افزار عالی', bold: false },
    ];
    expect(orderVisualLineSpans(mixed3, 'rtl', strongDir).map((r) => [r.span.text, r.direction])).toEqual([
      [' نرم‌افزار عالی', 'rtl'],
      ['Whisper Desktop', 'ltr'],
      [' ', 'rtl'],
      ['سلام', 'rtl'],
    ]);
  });

  it('applies UAX #9 W7 so European digits following an LTR run stay LTR in RTL lines while standalone digits stay RTL', () => {
    // نسخه <b>Beta</b> <i>2.0</i> منتشر شد -> Beta 2.0 stays LTR
    const afterLtr = [
      { text: 'نسخه ', bold: false },
      { text: 'Beta', bold: true },
      { text: ' ', bold: false },
      { text: '2.0', italic: true },
      { text: ' منتشر شد', bold: false },
    ];
    expect(orderVisualLineSpans(afterLtr, 'rtl', strongDir).map((r) => [r.span.text, r.direction])).toEqual([
      [' منتشر شد', 'rtl'],
      ['Beta', 'ltr'],
      [' ', 'ltr'],
      ['2.0', 'ltr'],
      ['نسخه ', 'rtl'],
    ]);

    // Unstyled digits right after styled LTR span: نسخه <b>Beta</b> 2.0 منتشر شد
    const unstyledAfterLtr = [
      { text: 'نسخه ', bold: false },
      { text: 'Beta', bold: true },
      { text: ' 2.0 منتشر شد', bold: false },
    ];
    expect(orderVisualLineSpans(unstyledAfterLtr, 'rtl', strongDir).map((r) => [r.span.text, r.direction])).toEqual([
      [' منتشر شد', 'rtl'],
      ['Beta', 'ltr'],
      [' 2.0', 'ltr'],
      ['نسخه ', 'rtl'],
    ]);

    // Standalone digits after RTL stay inside RTL order: نسخه <b>2.0</b> منتشر شد
    const afterRtl = [
      { text: 'نسخه ', bold: false },
      { text: '2.0', bold: true },
      { text: ' منتشر شد', bold: false },
    ];
    expect(orderVisualLineSpans(afterRtl, 'rtl', strongDir).map((r) => [r.span.text, r.direction])).toEqual([
      [' منتشر شد', 'rtl'],
      ['2.0', 'rtl'],
      ['نسخه ', 'rtl'],
    ]);
  });

  it('preserves embedded RTL phrases inside mixed spans on an LTR base line', () => {
    const spans = [
      { text: 'Hello', bold: true },
      { text: ' سلام دنیا world', bold: false },
    ];
    expect(orderVisualLineSpans(spans, 'ltr', strongDir).map((r) => [r.span.text, r.direction])).toEqual([
      ['Hello', 'ltr'],
      [' ', 'ltr'],
      ['سلام دنیا', 'rtl'],
      [' world', 'ltr'],
    ]);
  });
});

describe('protectRtlPunctuation', () => {
  it('anchors trailing period on Persian text with RLM', () => {
    expect(protectRtlPunctuation('می‌شود.', 'rtl')).toBe('می‌شود.\u200F');
  });

  it('anchors leading dash on Persian text with RLM', () => {
    expect(protectRtlPunctuation('- سلام بر شما', 'rtl')).toBe('\u200F- سلام بر شما');
  });

  it('anchors quotes surrounding Persian text with RLM on both sides', () => {
    expect(protectRtlPunctuation('«سلام دنیا»', 'rtl')).toBe('\u200F«سلام دنیا»\u200F');
  });

  it('anchors exclamation mark and question mark on Persian text', () => {
    expect(protectRtlPunctuation('خیلی عالیه!', 'rtl')).toBe('خیلی عالیه!\u200F');
    expect(protectRtlPunctuation('آیا مطمئنی؟', 'rtl')).toBe('آیا مطمئنی؟\u200F');
    expect(protectRtlPunctuation('چطور؟', 'rtl')).toBe('چطور؟\u200F');
  });

  it('leaves Persian text without punctuation untouched', () => {
    expect(protectRtlPunctuation('سلام دنیا', 'rtl')).toBe('سلام دنیا');
  });

  it('never modifies left-to-right (English) text, even with punctuation', () => {
    expect(protectRtlPunctuation('This is a test.', 'ltr')).toBe('This is a test.');
    expect(protectRtlPunctuation('"Hello world!"', 'ltr')).toBe('"Hello world!"');
    expect(protectRtlPunctuation('- item', 'ltr')).toBe('- item');
  });

  it('safely handles empty string', () => {
    expect(protectRtlPunctuation('', 'rtl')).toBe('');
    expect(protectRtlPunctuation('', 'ltr')).toBe('');
  });
});

describe('orientation detection and script resolution', () => {
  it('classifies portrait, square, and landscape dimensions accurately', () => {
    expect(classifyVideoOrientation(1080, 1920)).toBe('portrait');
    expect(classifyVideoOrientation(1080, 1350)).toBe('portrait');
    expect(classifyVideoOrientation(1080, 1080)).toBe('square');
    expect(classifyVideoOrientation(1920, 1080)).toBe('landscape');
    expect(classifyVideoOrientation(2560, 1080)).toBe('landscape');
    expect(classifyVideoOrientation(0, 0)).toBe('landscape');
  });

  it('assigns compact safe margin ratios tuned for portrait, square, and landscape frames', () => {
    const portraitRatio = getOrientationSafeMarginRatio(1080, 1920);
    const squareRatio = getOrientationSafeMarginRatio(1080, 1080);
    const landscapeRatio = getOrientationSafeMarginRatio(1920, 1080);

    expect(portraitRatio).toBeCloseTo(0.04, 4);
    expect(squareRatio).toBeCloseTo(0.045, 4);
    expect(landscapeRatio).toBeCloseTo(0.05, 4);
    // Portrait keeps at least 83% usable text width at default fontSize=14 with bgBox enabled
    const portraitRes = getScriptResolution(1080, 1920, ASS_PLAY_RES_Y);
    const constraints = computeSubtitleFrameConstraints({
      frameWidth: portraitRes.width,
      frameHeight: portraitRes.height,
      fontSize: 14 * portraitRes.scaleFactor,
      outlineSize: 2 * portraitRes.scaleFactor,
      bgBox: true,
      bgBoxRadius: 8,
      alignment: 'center',
      scaleFactor: portraitRes.scaleFactor,
    });
    expect(constraints.maxTextWidth / portraitRes.width).toBeGreaterThanOrEqual(0.83);
  });

  it('computes exact high-precision script resolutions at 4x logical 288p scale', () => {
    expect(ASS_PLAY_RES_Y).toBe(LOGICAL_PLAY_RES_Y * ASS_RES_MULTIPLIER);

    const portrait = getScriptResolution(1080, 1920);
    expect(portrait.width).toBe(648);
    expect(portrait.height).toBe(1152);
    expect(portrait.orientation).toBe('portrait');
    expect(portrait.scaleFactor).toBe(4);

    const landscape = getScriptResolution(1920, 1080);
    expect(landscape.width).toBe(2048);
    expect(landscape.height).toBe(1152);
    expect(landscape.orientation).toBe('landscape');
    expect(landscape.scaleFactor).toBe(4);
  });
});

describe('computeSubtitleFrameConstraints & background box safe-area guarantees', () => {
  it('keeps background boxes strictly inside orientation safe margins across all aspect ratios, alignments, font sizes, and radii', () => {
    const videos: Array<[number, number]> = [
      [1080, 1920], // 9:16 Reels / Shorts / TikTok
      [1080, 1350], // 4:5 Portrait
      [900, 2000],  // Ultra-tall 9:20
      [1080, 1080], // 1:1 Square
      [1920, 1080], // 16:9 Landscape
      [2560, 1080], // 21:9 Ultrawide
    ];
    const alignments: Array<'left' | 'center' | 'right'> = ['left', 'center', 'right'];
    const fontSizes = [6, 9, 11, 14, 24, 40, 64];
    const radii = [0, 8, 16, 24];

    for (const [vw, vh] of videos) {
      const res = getScriptResolution(vw, vh, ASS_PLAY_RES_Y);
      for (const alignment of alignments) {
        for (const logicalFont of fontSizes) {
          for (const radius of radii) {
            const scriptFont = logicalFont * res.scaleFactor;
            const scriptOutline = 2 * res.scaleFactor;
            const constraints = computeSubtitleFrameConstraints({
              frameWidth: res.width,
              frameHeight: res.height,
              fontSize: scriptFont,
              outlineSize: scriptOutline,
              bgBox: true,
              bgBoxRadius: radius,
              alignment,
              scaleFactor: res.scaleFactor,
            });

            // Simulate worst-case line that fills 100% of maxTextWidth
            const box = calculateSubtitleBoxGeometry({
              firstBaselineY: res.height * 0.8,
              lastBaselineY: res.height * 0.85,
              maxLineWidth: constraints.maxTextWidth,
              fontSize: scriptFont,
              anchorX: constraints.anchorX,
              alignment,
              bgBoxRadius: radius,
              scaleFactor: res.scaleFactor,
              outlineSize: scriptOutline,
              paddingH: constraints.paddingH,
              paddingV: constraints.paddingV,
              frameWidth: res.width,
              frameHeight: res.height,
            });

            expect(box.boxX).toBeGreaterThanOrEqual(constraints.safeMarginX - 0.05);
            expect(box.boxX + box.boxWidth).toBeLessThanOrEqual(res.width - constraints.safeMarginX + 0.05);
            expect(box.boxWidth).toBeLessThanOrEqual(constraints.maxBoxWidth + 0.05);
          }
        }
      }
    }
  });

  it('scales box padding proportionally with fontSize and outlineSize rather than staying fixed', () => {
    const small = calculateSubtitleBoxPadding({ fontSize: 9, bgBoxRadius: 0, outlineSize: 0 });
    const medium = calculateSubtitleBoxPadding({ fontSize: 14, bgBoxRadius: 0, outlineSize: 2 });
    const large = calculateSubtitleBoxPadding({ fontSize: 32, bgBoxRadius: 0, outlineSize: 6 });

    expect(small.paddingH).toBeLessThan(medium.paddingH);
    expect(medium.paddingH).toBeLessThan(large.paddingH);
    expect(small.paddingV).toBeLessThan(medium.paddingV);
    expect(medium.paddingV).toBeLessThan(large.paddingV);
  });

  it('dynamically increases horizontal padding when corner radius increases to clear curves', () => {
    const rectPad = calculateSubtitleBoxPadding({ fontSize: 14, bgBoxRadius: 0, outlineSize: 0 });
    const roundedPad = calculateSubtitleBoxPadding({ fontSize: 14, bgBoxRadius: 20, outlineSize: 0 });
    expect(roundedPad.paddingH).toBeGreaterThan(rectPad.paddingH);
  });

  it('keeps anchorPadV and horizontal text constraints independent of outline changes within safe margins', () => {
    const res = getScriptResolution(1080, 1920, ASS_PLAY_RES_Y);
    const noBoxZero = computeSubtitleFrameConstraints({
      frameWidth: res.width,
      frameHeight: res.height,
      fontSize: 14 * res.scaleFactor,
      outlineSize: 0,
      bgBox: false,
      bgBoxRadius: 0,
      alignment: 'left',
      scaleFactor: res.scaleFactor,
    });
    const noBoxThick = computeSubtitleFrameConstraints({
      frameWidth: res.width,
      frameHeight: res.height,
      fontSize: 14 * res.scaleFactor,
      outlineSize: 3.45 * res.scaleFactor,
      bgBox: false,
      bgBoxRadius: 0,
      alignment: 'left',
      scaleFactor: res.scaleFactor,
    });

    expect(noBoxZero.anchorPadV).toBe(0);
    expect(noBoxThick.anchorPadV).toBe(0);
    expect(noBoxThick.outerPadV).toBeCloseTo(3.45 * res.scaleFactor, 2);
    expect(noBoxThick.maxTextWidth).toBe(noBoxZero.maxTextWidth);
    expect(noBoxThick.anchorX).toBe(noBoxZero.anchorX);

    // Extreme stroke beyond safeMarginX still clamps inward to avoid clipping frame edges
    const extremeOutline = computeSubtitleFrameConstraints({
      frameWidth: res.width,
      frameHeight: res.height,
      fontSize: 64 * res.scaleFactor,
      outlineSize: 12 * res.scaleFactor,
      bgBox: false,
      bgBoxRadius: 0,
      alignment: 'left',
      scaleFactor: res.scaleFactor,
    });
    expect(extremeOutline.outerInsetX).toBeGreaterThan(0);
    expect(extremeOutline.anchorX).toBeGreaterThanOrEqual(extremeOutline.outerInsetX);

    // With bgBox enabled, anchorPadV tracks base box padding (outline=0) while outerPadV includes outline
    const boxZero = computeSubtitleFrameConstraints({
      frameWidth: res.width,
      frameHeight: res.height,
      fontSize: 14 * res.scaleFactor,
      outlineSize: 0,
      bgBox: true,
      bgBoxRadius: 8,
      alignment: 'center',
      scaleFactor: res.scaleFactor,
    });
    const boxThick = computeSubtitleFrameConstraints({
      frameWidth: res.width,
      frameHeight: res.height,
      fontSize: 14 * res.scaleFactor,
      outlineSize: 3.45 * res.scaleFactor,
      bgBox: true,
      bgBoxRadius: 8,
      alignment: 'center',
      scaleFactor: res.scaleFactor,
    });
    expect(boxThick.anchorPadV).toBe(boxZero.anchorPadV);
    expect(boxThick.outerPadV).toBeGreaterThan(boxZero.outerPadV);
  });
});

describe('computeOpticalFontMetrics', () => {
  it('preserves exact libass usWinAscent while normalizing bloated OpenType headroom for optical boxes', () => {
    // Vazirmatn has 1/scale = 1.709, winAscent = 1.075*em, winDescent = 0.634*em
    const vazir = computeOpticalFontMetrics(40, { scale: 0.5851, ascentRatio: 0.629, descentRatio: 0.371 }, true);
    expect(vazir.libassAscent).toBeCloseTo((40 / 0.5851) * 0.629, 2);
    expect(vazir.visualAscent).toBeLessThan(vazir.libassAscent);
    expect(vazir.visualDescent).toBeLessThan(vazir.libassDescent);
    expect(vazir.lineHeight).toBeCloseTo(40 * 1.42, 2);

    // Inter has 1/scale = 1.4302, winAscent = 1.108*em
    const inter = computeOpticalFontMetrics(40, { scale: 0.6992, ascentRatio: 0.775, descentRatio: 0.225 }, false);
    expect(inter.libassAscent).toBeCloseTo((40 / 0.6992) * 0.775, 2);
    expect(inter.visualAscent).toBeCloseTo(40 * 0.85, 2);
    expect(inter.lineHeight).toBeCloseTo(40 * 1.35, 2);
  });
});

describe('calculateSubtitleBoxGeometry', () => {
  it('correctly aligns horizontal position for center, left, and right alignments', () => {
    const baseInput = {
      firstBaselineY: 100,
      lastBaselineY: 100,
      maxLineWidth: 200,
      fontSize: 16,
      anchorX: 100,
      bgBoxRadius: 0,
    };

    const center = calculateSubtitleBoxGeometry({ ...baseInput, alignment: 'center' });
    expect(center.boxX).toBeCloseTo(100 - center.boxWidth / 2, 2);

    const left = calculateSubtitleBoxGeometry({ ...baseInput, alignment: 'left' });
    expect(left.boxX).toBeCloseTo(100 - center.paddingH, 2);

    const right = calculateSubtitleBoxGeometry({ ...baseInput, alignment: 'right' });
    expect(right.boxX).toBeCloseTo(100 - center.boxWidth + center.paddingH, 2);
  });

  it('clamps corner radius so it cannot exceed half the box height or width', () => {
    const geo = calculateSubtitleBoxGeometry({
      firstBaselineY: 100,
      lastBaselineY: 100,
      maxLineWidth: 50,
      fontSize: 10,
      anchorX: 100,
      alignment: 'center',
      bgBoxRadius: 50,
    });

    expect(geo.radius).toBeLessThanOrEqual(geo.boxHeight / 2);
    expect(geo.radius).toBeLessThanOrEqual(geo.boxWidth / 2);
  });

  it('clamps degenerate oversized boxes cleanly inside [0, frameWidth] and [0, frameHeight]', () => {
    const geo = calculateSubtitleBoxGeometry({
      firstBaselineY: 10,
      lastBaselineY: 300,
      maxLineWidth: 500,
      fontSize: 40,
      anchorX: 50,
      alignment: 'left',
      bgBoxRadius: 8,
      frameWidth: 200,
      frameHeight: 288,
    });

    expect(geo.boxX).toBeGreaterThanOrEqual(0);
    expect(geo.boxX + geo.boxWidth).toBeLessThanOrEqual(200);
    expect(geo.boxY).toBeGreaterThanOrEqual(0);
    expect(geo.boxY + geo.boxHeight).toBeLessThanOrEqual(288);
  });
});

describe('calculateSubtitleLineLayout', () => {
  it('stacks multi-line bottom-aligned subtitles upward without overflowing bottom edge', () => {
    const layout = calculateSubtitleLineLayout({
      lineCount: 3,
      lineHeight: 20,
      verticalAlign: 'bottom',
      marginV: 10,
      canvasHeight: 288,
      textAscent: 15,
      textDescent: 5,
    });

    expect(layout.lastBaselineY + 5).toBe(278); // 288 - marginV(10)
    expect(layout.baselineYs).toEqual([233, 253, 273]);
    expect(layout.firstBaselineY).toBe(233);
  });

  it('keeps outer background box inside frame even when marginV is 0 or excessively large', () => {
    const bottomAtZero = calculateSubtitleLineLayout({
      lineCount: 2,
      lineHeight: 20,
      verticalAlign: 'bottom',
      marginV: 0,
      canvasHeight: 288,
      textAscent: 14,
      textDescent: 5,
      outerPadTop: 8,
      outerPadBottom: 8,
    });
    expect(bottomAtZero.lastBaselineY + 5 + 8).toBeLessThanOrEqual(288);

    const topAtZero = calculateSubtitleLineLayout({
      lineCount: 2,
      lineHeight: 20,
      verticalAlign: 'top',
      marginV: 0,
      canvasHeight: 288,
      textAscent: 14,
      textDescent: 5,
      outerPadTop: 8,
      outerPadBottom: 8,
    });
    expect(topAtZero.firstBaselineY - 14 - 8).toBeGreaterThanOrEqual(0);

    const bottomPushedHigh = calculateSubtitleLineLayout({
      lineCount: 4,
      lineHeight: 24,
      verticalAlign: 'bottom',
      marginV: 250,
      canvasHeight: 288,
      textAscent: 14,
      textDescent: 5,
      outerPadTop: 8,
      outerPadBottom: 8,
    });
    expect(bottomPushedHigh.firstBaselineY - 14 - 8).toBeGreaterThanOrEqual(0);
    expect(bottomPushedHigh.lastBaselineY + 5 + 8).toBeLessThanOrEqual(288);
  });

  it('centers the visual text block vertically in middle alignment', () => {
    const layout = calculateSubtitleLineLayout({
      lineCount: 2,
      lineHeight: 20,
      verticalAlign: 'middle',
      marginV: 30,
      canvasHeight: 288,
      textAscent: 15,
      textDescent: 5,
    });

    const visualTop = layout.firstBaselineY - 15;
    const visualBottom = layout.lastBaselineY + 5;
    expect((visualTop + visualBottom) / 2).toBeCloseTo(144, 5);
  });

  it('keeps baseline position fixed when clampPad increases at normal marginV, while still clamping at frame edges', () => {
    const thinBottom = calculateSubtitleLineLayout({
      lineCount: 1,
      lineHeight: 20,
      verticalAlign: 'bottom',
      marginV: 30,
      canvasHeight: 288,
      textAscent: 12,
      textDescent: 4,
      outerPadTop: 0,
      outerPadBottom: 0,
      clampPadTop: 0,
      clampPadBottom: 0,
    });
    const thickBottom = calculateSubtitleLineLayout({
      lineCount: 1,
      lineHeight: 20,
      verticalAlign: 'bottom',
      marginV: 30,
      canvasHeight: 288,
      textAscent: 12,
      textDescent: 4,
      outerPadTop: 0,
      outerPadBottom: 0,
      clampPadTop: 6,
      clampPadBottom: 6,
    });
    expect(thickBottom.lastBaselineY).toBe(thinBottom.lastBaselineY);

    const thinTop = calculateSubtitleLineLayout({
      lineCount: 1,
      lineHeight: 20,
      verticalAlign: 'top',
      marginV: 30,
      canvasHeight: 288,
      textAscent: 12,
      textDescent: 4,
      outerPadTop: 0,
      outerPadBottom: 0,
      clampPadTop: 0,
      clampPadBottom: 0,
    });
    const thickTop = calculateSubtitleLineLayout({
      lineCount: 1,
      lineHeight: 20,
      verticalAlign: 'top',
      marginV: 30,
      canvasHeight: 288,
      textAscent: 12,
      textDescent: 4,
      outerPadTop: 0,
      outerPadBottom: 0,
      clampPadTop: 6,
      clampPadBottom: 6,
    });
    expect(thickTop.firstBaselineY).toBe(thinTop.firstBaselineY);

    // At marginV = 0, clampPad still keeps the outer stroke strictly inside [0, canvasHeight]
    const bottomEdgeClamped = calculateSubtitleLineLayout({
      lineCount: 1,
      lineHeight: 20,
      verticalAlign: 'bottom',
      marginV: 0,
      canvasHeight: 288,
      textAscent: 12,
      textDescent: 4,
      outerPadTop: 0,
      outerPadBottom: 0,
      clampPadTop: 6,
      clampPadBottom: 6,
    });
    expect(bottomEdgeClamped.lastBaselineY + 4 + 6).toBeLessThanOrEqual(288);

    const topEdgeClamped = calculateSubtitleLineLayout({
      lineCount: 1,
      lineHeight: 20,
      verticalAlign: 'top',
      marginV: 0,
      canvasHeight: 288,
      textAscent: 12,
      textDescent: 4,
      outerPadTop: 0,
      outerPadBottom: 0,
      clampPadTop: 6,
      clampPadBottom: 6,
    });
    expect(topEdgeClamped.firstBaselineY - 12 - 6).toBeGreaterThanOrEqual(0);
  });
});

describe('wrapSpansBalanced', () => {
  const charMeasure = (s: { text: string }) => s.text.length * 10;

  it('balances 2-line captions evenly instead of packing line 1 to max width with an orphan word', () => {
    const text = 'and turn into acid, which makes you cry as you chop.';
    // Total length = 52 chars = 520px; maxWidth = 360px -> minLines = 2
    const lines = wrapSpansBalanced([{ text }], 360, charMeasure);
    expect(lines).toHaveLength(2);
    const l1 = lines[0].map((s) => s.text).join('');
    const l2 = lines[1].map((s) => s.text).join('');
    expect(l1.length * 10).toBeLessThanOrEqual(360);
    expect(l2.length * 10).toBeLessThanOrEqual(360);
    // Balanced split puts ~25-27 chars on each line instead of 35 + 16
    expect(Math.abs(l1.length - l2.length)).toBeLessThanOrEqual(6);
  });

  it('keeps mid-word styled spans glued together on the same line', () => {
    const spans = [
      { text: 'Hello ', bold: false },
      { text: 'wor', bold: true },
      { text: 'ld', bold: false },
    ];
    // "Hello " (60) + "world" (50) = 110 > 80 -> must break before "world", NOT between "wor" and "ld"
    const lines = wrapSpansBalanced(spans, 80, charMeasure);
    expect(lines).toHaveLength(2);
    expect(lines[0].map((s) => s.text).join('')).toBe('Hello');
    expect(lines[1].map((s) => s.text).join('')).toBe('world');
    expect(lines[1]).toEqual([
      { text: 'wor', bold: true },
      { text: 'ld', bold: false },
    ]);
  });

  it('safely breaks unbreakable long URLs and space-less CJK strings so nothing overflows maxTextWidth', () => {
    const url = 'https://example.com/very/long/path/without/spaces';
    const urlLines = wrapSpansBalanced([{ text: url }], 150, charMeasure);
    expect(urlLines.length).toBeGreaterThan(2);
    for (const line of urlLines) {
      const width = line.reduce((sum, s) => sum + charMeasure(s), 0);
      expect(width).toBeLessThanOrEqual(150);
    }
    expect(urlLines.map((l) => l.map((s) => s.text).join('')).join('')).toBe(url);
  });

  it('returns empty array for whitespace-only input', () => {
    expect(wrapSpansBalanced([{ text: '   ' }], 200, charMeasure)).toEqual([]);
  });

  it('coalesces consecutive same-style spans so plain lines stay one span and mixed-style RTL runs keep internal word order', () => {
    type StyledSpan = { text: string; bold: boolean; italic: boolean };
    // Plain Persian line with multi-word English phrase stays a single span (no word-by-word fragmentation)
    const plainInput: StyledSpan[] = [
      { text: 'نرم‌افزار Whisper Desktop عالی است', bold: true, italic: false },
    ];
    const plainLines = wrapSpansBalanced<StyledSpan>(plainInput, 800, charMeasure);
    expect(plainLines).toHaveLength(1);
    expect(plainLines[0]).toEqual([
      { text: 'نرم‌افزار Whisper Desktop عالی است', bold: true, italic: false },
    ]);

    // Mixed-style Persian line merges adjacent same-style words into minimal style runs
    const mixedInput: StyledSpan[] = [
      { text: 'سلام خوب هستی ', bold: true, italic: false },
      { text: 'دوست عزیز', bold: true, italic: true },
      { text: ' من', bold: true, italic: false },
    ];
    const mixedLines = wrapSpansBalanced<StyledSpan>(mixedInput, 800, charMeasure);
    expect(mixedLines).toHaveLength(1);
    expect(mixedLines[0]).toEqual([
      { text: 'سلام خوب هستی ', bold: true, italic: false },
      { text: 'دوست عزیز', bold: true, italic: true },
      { text: ' من', bold: true, italic: false },
    ]);

    // orderVisualLineSpans reverses only the 3 distinct style runs, never the words inside each run
    const strongDir = (text: string): 'rtl' | 'ltr' | null => {
      for (const ch of text) {
        if (!/\p{L}/u.test(ch)) continue;
        return /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/.test(ch) ? 'rtl' : 'ltr';
      }
      return null;
    };
    const ordered = orderVisualLineSpans(mixedLines[0], 'rtl', strongDir);
    expect(ordered.map((r) => r.span.text)).toEqual([' من', 'دوست عزیز', 'سلام خوب هستی ']);
  });

  it('coalesceSameStyleSpans drops empty spans and merges adjacent identical styles immutably', () => {
    const input = [
      { text: 'Hello', bold: false },
      { text: '', bold: false },
      { text: ' ', bold: false },
      { text: 'world', bold: false },
      { text: '!', bold: true },
    ];
    expect(coalesceSameStyleSpans(input)).toEqual([
      { text: 'Hello world', bold: false },
      { text: '!', bold: true },
    ]);
  });
});

describe('escapeAssDialogueText', () => {
  it('escapes override braces and neutralizes \\N, \\n, and \\h sequences without altering ordinary backslashes', () => {
    expect(escapeAssDialogueText('{music} C:\\NewFolder\\notes\\home')).toBe(
      '\\{music\\} C:\\\u2060NewFolder\\\u2060notes\\\u2060home',
    );
    expect(escapeAssDialogueText('C:\\Users\\Alice')).toBe('C:\\Users\\Alice');
  });
});

describe('formatAssSpanText', () => {
  it('wraps RTL spans in RLE/PDF and anchors boundary punctuation and spaces with RLM for libass', () => {
    expect(formatAssSpanText('نرم‌افزار Whisper Desktop عالی است.', 'rtl')).toBe(
      '\u202Bنرم‌افزار Whisper Desktop عالی است.\u200F\u202C',
    );
    expect(formatAssSpanText('سلام خوب هستی ', 'rtl')).toBe('\u202Bسلام خوب هستی \u200F\u202C');
    expect(formatAssSpanText(' من', 'rtl')).toBe('\u202B\u200F من\u202C');
    expect(formatAssSpanText('.', 'rtl')).toBe('\u202B\u200F.\u200F\u202C');
  });

  it('escapes LTR spans without adding RTL BiDi controls and handles empty text', () => {
    expect(formatAssSpanText('Whisper {v2} C:\\New', 'ltr')).toBe('Whisper \\{v2\\} C:\\\u2060New');
    expect(formatAssSpanText('', 'rtl')).toBe('');
    expect(formatAssSpanText('', 'ltr')).toBe('');
  });
});

describe('hasArabicScript', () => {
  it('detects Persian and Arabic text correctly', () => {
    expect(hasArabicScript('مواد شیمیایی آزاد می‌کند')).toBe(true);
    expect(hasArabicScript('سلام دنیا!')).toBe(true);
    expect(hasArabicScript('Hello world!')).toBe(false);
    expect(hasArabicScript('12345')).toBe(false);
    expect(hasArabicScript('')).toBe(false);
  });
});

describe('isArabicScriptFont', () => {
  it('correctly classifies Arabic-supporting and Latin-only fonts', () => {
    expect(isArabicScriptFont('Vazirmatn')).toBe(true);
    expect(isArabicScriptFont('Shabnam')).toBe(true);
    expect(isArabicScriptFont('Samim')).toBe(true);
    expect(isArabicScriptFont('Sahel')).toBe(true);
    expect(isArabicScriptFont('IRANSans')).toBe(true);
    expect(isArabicScriptFont('Noto Sans Arabic')).toBe(true);
    expect(isArabicScriptFont('B Nazanin')).toBe(true);
    expect(isArabicScriptFont('Inter')).toBe(false);
    expect(isArabicScriptFont('Outfit')).toBe(false);
    expect(isArabicScriptFont('Roboto')).toBe(false);
    expect(isArabicScriptFont('JetBrains Mono')).toBe(false);
    expect(isBundledLatinOnlyFont('Inter')).toBe(true);
    expect(isBundledLatinOnlyFont('Montserrat')).toBe(true);
    expect(isBundledLatinOnlyFont('IRANSans')).toBe(false);
  });
});

describe('resolveEffectiveFont', () => {
  it('falls back to Vazirmatn if Persian text is used with a Latin-only font', () => {
    expect(resolveEffectiveFont('Outfit', 'مواد شیمیایی آزاد می‌کند')).toBe('Vazirmatn');
    expect(resolveEffectiveFont('Inter', 'سلام')).toBe('Vazirmatn');
    expect(resolveEffectiveFont('JetBrains Mono', 'تست')).toBe('Vazirmatn');
    // Even with allowCustomSystemFont=true, bundled Latin-only fonts must fall back
    expect(resolveEffectiveFont('Inter', 'سلام', true)).toBe('Vazirmatn');
  });

  it('keeps original font if text is English, font supports Arabic, or user explicitly chose a system font', () => {
    expect(resolveEffectiveFont('Outfit', 'Despite what you may think')).toBe('Outfit');
    expect(resolveEffectiveFont('JetBrains Mono', 'console.log("hello")')).toBe('JetBrains Mono');
    expect(resolveEffectiveFont('Shabnam', 'سلام دنیا')).toBe('Shabnam');
    expect(resolveEffectiveFont('Vazirmatn', 'سلام دنیا')).toBe('Vazirmatn');
    expect(resolveEffectiveFont('IRANSans', 'سلام دنیا')).toBe('IRANSans');
    expect(resolveEffectiveFont('MyCustomSystemFont', 'سلام دنیا', true)).toBe('MyCustomSystemFont');
  });
});

describe('toAssFontName', () => {
  it('maps fonts with internal OpenType naming quirks to their Name ID 1 family name', () => {
    expect(toAssFontName('Inter')).toBe('Inter 24pt');
  });

  it('preserves standard font names cleanly', () => {
    expect(toAssFontName('Outfit')).toBe('Outfit');
    expect(toAssFontName('JetBrains Mono')).toBe('JetBrains Mono');
    expect(toAssFontName('Roboto')).toBe('Roboto');
    expect(toAssFontName('Vazirmatn')).toBe('Vazirmatn');
    expect(toAssFontName('Lora')).toBe('Lora');
    expect(toAssFontName('Montserrat')).toBe('Montserrat');
  });

  it('cleans invalid characters', () => {
    expect(toAssFontName('"Montserrat",')).toBe('Montserrat');
    expect(toAssFontName("'Inter'")).toBe('Inter 24pt');
  });
});

describe('resolveLogicalOutlineSize', () => {
  it('preserves 0 and 1.0 at the default 14px font size while softening 2+ and scaling with font size', () => {
    expect(DEFAULT_HARDSUB_FONT_SIZE).toBe(14);
    expect(DEFAULT_HARDSUB_OUTLINE_SIZE).toBe(1);
    expect(resolveLogicalOutlineSize(0, 14)).toBe(0);
    expect(resolveLogicalOutlineSize(-2, 14)).toBe(0);
    expect(resolveLogicalOutlineSize(Number.NaN, 14)).toBe(0);

    // 1 remains exact (1.0 -> 4 units at 1152p), 0.5 offers a finer hairline, and 2 avoids doubling
    expect(resolveLogicalOutlineSize(0.5, 14)).toBeCloseTo(0.6507, 3);
    expect(resolveLogicalOutlineSize(1, 14)).toBe(1);
    expect(resolveLogicalOutlineSize(1.5, 14)).toBe(1.175);
    expect(resolveLogicalOutlineSize(2, 14)).toBe(1.35);
    expect(resolveLogicalOutlineSize(8, 14)).toBe(3.45);
    expect(resolveLogicalOutlineSize(20, 14)).toBe(3.45);

    // Proportional font-size scaling keeps small captions crisp and large titles balanced
    expect(resolveLogicalOutlineSize(1, 10)).toBeLessThan(1);
    expect(resolveLogicalOutlineSize(1, 24)).toBeCloseTo(1.5, 2);
  });
});
