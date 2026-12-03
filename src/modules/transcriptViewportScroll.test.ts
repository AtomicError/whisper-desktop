import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  resetTranscriptScrollState,
  setTranscriptLiveStreaming,
  isTranscriptAutoFollowActive,
  hasUserDetachedFromTranscriptFollow,
  scrollTranscriptToBottom,
  setupTranscriptScrollControls
} from './transcriptViewportScroll';
import {
  appendTranscriptLine,
  clearTranscriptLines,
  filterTranscriptLines,
  loadTranscriptFromJsonData,
  renderTranscriptLines
} from './transcriptViewer';

function createMockTranscriptDom() {
  const listeners: Record<string, Function[]> = {};
  const pillClasses = new Set<string>();
  const rafQueue: FrameRequestCallback[] = [];

  const makeNode = (tag = 'div'): any => {
    const node: any = {
      tagName: tag.toUpperCase(),
      className: '',
      value: '',
      textContent: '',
      dataset: {} as Record<string, string>,
      style: {},
      children: [] as any[],
      attributes: new Map<string, string>(),
      classList: {
        add: (...cls: string[]) => cls.forEach(c => node._classes.add(c)),
        remove: (...cls: string[]) => cls.forEach(c => node._classes.delete(c)),
        toggle: (c: string, force?: boolean) => {
          if (force === undefined) {
            if (node._classes.has(c)) node._classes.delete(c);
            else node._classes.add(c);
          } else if (force) node._classes.add(c);
          else node._classes.delete(c);
        },
        contains: (c: string) => node._classes.has(c),
      },
      _classes: new Set<string>(),
      setAttribute: (k: string, v: string) => node.attributes.set(k, v),
      getAttribute: (k: string) => node.attributes.get(k) ?? null,
      removeAttribute: (k: string) => node.attributes.delete(k),
      appendChild: (c: any) => {
        node.children.push(c);
        return c;
      },
      querySelector: (sel: string) => {
        if (sel === '.transcript-text-input') {
          return findFirst(node, n => n._classes?.has('transcript-text-input') || n.className?.split(/\s+/).includes('transcript-text-input'));
        }
        return null;
      },
      querySelectorAll: (sel: string) => {
        if (sel === '.transcript-text-input') {
          return findAll(node, n => n._classes?.has('transcript-text-input') || n.className?.split(/\s+/).includes('transcript-text-input'));
        }
        return [];
      },
      contains: (target: any): boolean => {
        if (!target) return false;
        if (target === node) return true;
        return node.children.some((c: any) => c === target || (typeof c.contains === 'function' && c.contains(target)));
      },
    };
    return node;
  };

  function findFirst(root: any, pred: (n: any) => boolean): any {
    for (const c of root.children || []) {
      if (pred(c)) return c;
      const nested = findFirst(c, pred);
      if (nested) return nested;
    }
    return null;
  }

  function findAll(root: any, pred: (n: any) => boolean, acc: any[] = []): any[] {
    for (const c of root.children || []) {
      if (pred(c)) acc.push(c);
      findAll(c, pred, acc);
    }
    return acc;
  }

  const viewport: any = makeNode('div');
  viewport.id = 'transcript-viewport';
  viewport.scrollTop = 0;
  viewport.scrollHeight = 100;
  viewport.clientHeight = 300;
  viewport.appendChild = (c: any) => {
    viewport.children.push(c);
    viewport.scrollHeight += 80;
    return c;
  };
  Object.defineProperty(viewport, 'innerHTML', {
    set(v: string) {
      if (v === '') viewport.children = [];
    }
  });
  viewport.addEventListener = (ev: string, fn: Function) => {
    listeners[ev] = [...(listeners[ev] || []), fn];
  };
  viewport.scrollTo = vi.fn((opts: any) => {
    if (opts && typeof opts.top === 'number') {
      viewport.scrollTop = opts.top;
    }
  });

  const pill: any = {
    classList: {
      add: (c: string) => pillClasses.add(c),
      remove: (c: string) => pillClasses.delete(c),
      contains: (c: string) => pillClasses.has(c),
    }
  };

  const doc: any = {
    activeElement: null,
    getElementById: (id: string) =>
      id === 'transcript-viewport' ? viewport : id === 'btn-transcript-jump-bottom' ? pill : null,
    querySelectorAll: () => [],
    createElement: (tag: string) => makeNode(tag),
    createDocumentFragment: () => makeNode('fragment'),
    createTextNode: (txt: string) => ({ textContent: txt }),
  };

  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    rafQueue.push(cb);
    return rafQueue.length;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => {
    if (id >= 1 && id <= rafQueue.length) rafQueue[id - 1] = () => {};
  });
  vi.stubGlobal('document', doc);
  vi.stubGlobal('window', {
    matchMedia: () => ({ matches: false }),
    getSelection: () => ({ isCollapsed: true, toString: () => '' }),
  });

  return {
    viewport,
    pillClasses,
    listeners,
    doc,
    flushRaf: () => {
      while (rafQueue.length > 0) {
        const fn = rafQueue.shift()!;
        fn(0);
      }
    }
  };
}

describe('transcriptViewportScroll & smart live transcript following', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    clearTranscriptLines();
    resetTranscriptScrollState(true);
    setTranscriptLiveStreaming(false);
  });

  afterEach(() => {
    clearTranscriptLines();
    resetTranscriptScrollState(true);
    setTranscriptLiveStreaming(false);
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('follows bottom on new segments until user scrolls up, then pauses auto-follow and shows jump pill', () => {
    const { viewport, pillClasses, listeners, flushRaf } = createMockTranscriptDom();
    setupTranscriptScrollControls();

    // Stream enough segments to overflow viewport (100 + 8*80 = 740 > 300)
    for (let i = 0; i < 8; i++) {
      appendTranscriptLine(`[00:00:0${i} --> 00:00:0${i + 1}]`, `Segment ${i}`);
    }
    vi.advanceTimersByTime(100);
    expect(isTranscriptAutoFollowActive()).toBe(true);
    expect(viewport.scrollTop).toBe(viewport.scrollHeight);

    // User scrolls up with wheel to read earlier segments
    listeners['wheel'][0]({ deltaY: -40 });
    viewport.scrollTop = 120;
    listeners['scroll'][0]();
    flushRaf();

    expect(isTranscriptAutoFollowActive()).toBe(false);
    expect(hasUserDetachedFromTranscriptFollow()).toBe(true);
    expect(pillClasses.has('visible')).toBe(true);

    // New segments arrive while user is reading above: scrollTop must NOT jump to bottom
    appendTranscriptLine('[00:00:08 --> 00:00:09]', 'Segment 8');
    appendTranscriptLine('[00:00:09 --> 00:00:10]', 'Segment 9');
    vi.advanceTimersByTime(120);
    expect(viewport.scrollTop).toBe(120);

    // Clicking the Jump-to-Bottom pill re-engages auto-follow and scrolls back down
    scrollTranscriptToBottom(true);
    expect(isTranscriptAutoFollowActive()).toBe(true);
    expect(hasUserDetachedFromTranscriptFollow()).toBe(false);
    expect(pillClasses.has('visible')).toBe(false);
    expect(viewport.scrollTo).toHaveBeenCalledWith({ top: viewport.scrollHeight, behavior: 'smooth' });
  });

  it('re-engages auto-follow when user manually scrolls all the way back to bottom', () => {
    const { viewport, pillClasses, listeners, flushRaf } = createMockTranscriptDom();
    setupTranscriptScrollControls();

    for (let i = 0; i < 8; i++) {
      appendTranscriptLine(`[00:00:0${i} --> 00:00:0${i + 1}]`, `Line ${i}`);
    }
    vi.advanceTimersByTime(100);

    // Scroll up manually
    viewport.scrollTop = 80;
    listeners['scroll'][0]();
    flushRaf();
    expect(isTranscriptAutoFollowActive()).toBe(false);
    expect(pillClasses.has('visible')).toBe(true);

    // Manually scroll back down within 16px of bottom (scrollHeight=740, clientHeight=300 => max=440)
    viewport.scrollTop = 432;
    listeners['scroll'][0]();
    flushRaf();
    expect(isTranscriptAutoFollowActive()).toBe(true);
    expect(hasUserDetachedFromTranscriptFollow()).toBe(false);
    expect(pillClasses.has('visible')).toBe(false);
  });

  it('does not hijack scroll while user is editing a transcript field or selecting text', () => {
    const { viewport, doc } = createMockTranscriptDom();
    setupTranscriptScrollControls();

    for (let i = 0; i < 6; i++) {
      appendTranscriptLine(`[00:00:0${i} --> 00:00:0${i + 1}]`, `Line ${i}`);
    }
    vi.advanceTimersByTime(100);
    viewport.scrollTop = 100;

    // 1. User focuses a textarea inside the viewport
    const firstTextarea = viewport.children[0].querySelector('.transcript-text-input');
    doc.activeElement = firstTextarea;
    appendTranscriptLine('[00:00:06 --> 00:00:07]', 'Line 6');
    vi.advanceTimersByTime(100);
    expect(viewport.scrollTop).toBe(100);

    // 2. Blur textarea, but user has active text selection inside viewport
    doc.activeElement = null;
    vi.stubGlobal('window', {
      matchMedia: () => ({ matches: false }),
      getSelection: () => ({
        isCollapsed: false,
        toString: () => 'selected words',
        anchorNode: viewport.children[0],
      }),
    });
    appendTranscriptLine('[00:00:07 --> 00:00:08]', 'Line 7');
    vi.advanceTimersByTime(100);
    expect(viewport.scrollTop).toBe(100);
  });

  it('preserves reading scrollTop on final JSON reload when preserveScroll=true, and resets to 0 when preserveScroll=false', async () => {
    const { viewport } = createMockTranscriptDom();
    const jsonPayload = JSON.stringify({
      transcription: [
        { timestamps: { from: '00:00:00,000', to: '00:00:02,000' }, text: 'First line' },
        { timestamps: { from: '00:00:02,000', to: '00:00:04,000' }, text: 'Second line' },
        { timestamps: { from: '00:00:04,000', to: '00:00:06,000' }, text: 'Third line' },
      ]
    });

    viewport.scrollTop = 180;
    await loadTranscriptFromJsonData(jsonPayload, true, true);
    expect(viewport.scrollTop).toBe(180);

    viewport.scrollTop = 180;
    await loadTranscriptFromJsonData(jsonPayload, true, false);
    expect(viewport.scrollTop).toBe(0);
  });

  it('hides jump-to-bottom pill when renderTranscriptLines([]) or filterTranscriptLines() collapses viewport overflow', () => {
    const { viewport, pillClasses, listeners, flushRaf } = createMockTranscriptDom();
    setupTranscriptScrollControls();

    for (let i = 0; i < 8; i++) {
      appendTranscriptLine(`[00:00:0${i} --> 00:00:0${i + 1}]`, `Line ${i}`);
    }
    vi.advanceTimersByTime(100);

    // Detach by scrolling up so pill becomes visible
    listeners['wheel'][0]({ deltaY: -40 });
    viewport.scrollTop = 60;
    listeners['scroll'][0]();
    flushRaf();
    expect(pillClasses.has('visible')).toBe(true);

    // Filtering reduces scrollHeight below clientHeight -> pill must hide
    viewport.scrollHeight = 120;
    viewport.scrollTop = 0;
    filterTranscriptLines();
    expect(pillClasses.has('visible')).toBe(false);

    // Restore overflow and detach again, then render empty list -> pill must hide
    viewport.scrollHeight = 740;
    viewport.scrollTop = 60;
    listeners['scroll'][0]();
    flushRaf();
    expect(pillClasses.has('visible')).toBe(true);

    viewport.scrollHeight = 100;
    viewport.scrollTop = 0;
    renderTranscriptLines([]);
    expect(pillClasses.has('visible')).toBe(false);
  });

  it('disengages auto-follow when smooth scrollTranscriptToBottom(true) is interrupted via scrollbar drag or PageUp', () => {
    const { viewport, pillClasses, listeners, flushRaf } = createMockTranscriptDom();
    // Simulate async smooth scrolling where scrollTo does not jump to bottom synchronously
    viewport.scrollTo = vi.fn();
    setupTranscriptScrollControls();

    for (let i = 0; i < 8; i++) {
      appendTranscriptLine(`[00:00:0${i} --> 00:00:0${i + 1}]`, `Segment ${i}`);
    }
    vi.advanceTimersByTime(100);

    // Detach first so jump pill click triggers smooth scroll
    viewport.scrollTop = 60;
    listeners['scroll'][0]();
    flushRaf();
    expect(isTranscriptAutoFollowActive()).toBe(false);

    // Start smooth scroll from 60 toward bottom (740), progressing partially to 240
    scrollTranscriptToBottom(true);
    expect(isTranscriptAutoFollowActive()).toBe(true);
    viewport.scrollTop = 240;
    listeners['scroll'][0]();
    flushRaf();
    expect(isTranscriptAutoFollowActive()).toBe(true);

    // User grabs scrollbar thumb and drags upward before smooth scroll finishes
    listeners['pointerdown'][0]({});
    viewport.scrollTop = 100;
    listeners['scroll'][0]();
    flushRaf();
    listeners['scrollend'][0]();

    expect(isTranscriptAutoFollowActive()).toBe(false);
    expect(hasUserDetachedFromTranscriptFollow()).toBe(true);
    expect(pillClasses.has('visible')).toBe(true);

    // Incoming live segment must NOT yank user back down
    appendTranscriptLine('[00:00:08 --> 00:00:09]', 'Segment 8');
    vi.advanceTimersByTime(100);
    expect(viewport.scrollTop).toBe(100);

    // Re-engage smooth scroll and interrupt via PageUp key
    scrollTranscriptToBottom(true);
    viewport.scrollTop = 200;
    listeners['keydown'][0]({ key: 'PageUp', shiftKey: false, target: viewport });
    expect(isTranscriptAutoFollowActive()).toBe(false);
    expect(pillClasses.has('visible')).toBe(true);

    // ArrowUp inside an editable textarea must NOT falsely disengage via keydown
    scrollTranscriptToBottom(true);
    const textarea = viewport.children[0].querySelector('.transcript-text-input');
    listeners['keydown'][0]({ key: 'ArrowUp', shiftKey: false, target: textarea });
    expect(isTranscriptAutoFollowActive()).toBe(true);
  });

  it('treats active editing/selection away from bottom as detached on completion and syncs scrollTop on empty render', () => {
    const { viewport, doc, listeners, flushRaf } = createMockTranscriptDom();
    setupTranscriptScrollControls();

    // Stream 4 lines (scrollHeight = 420, clientHeight = 300 => realistic bottom scrollTop = 120)
    for (let i = 0; i < 4; i++) {
      appendTranscriptLine(`[00:00:0${i} --> 00:00:0${i + 1}]`, `Segment ${i}`);
    }
    vi.advanceTimersByTime(100);
    viewport.scrollTop = 120;
    listeners['scroll'][0]();
    flushRaf();
    expect(isTranscriptAutoFollowActive()).toBe(true);

    // Focus a textarea at scrollTop=120 while 4 more segments stream in (scrollHeight grows to 740)
    const targetTextarea = viewport.children[2].querySelector('.transcript-text-input');
    doc.activeElement = targetTextarea;
    for (let i = 4; i < 8; i++) {
      appendTranscriptLine(`[00:00:0${i} --> 00:00:0${i + 1}]`, `Segment ${i}`);
    }
    vi.advanceTimersByTime(100);
    expect(viewport.scrollTop).toBe(120);
    expect(hasUserDetachedFromTranscriptFollow()).toBe(true);

    // Slight downward scroll while paused must NOT disengage _autoFollow
    viewport.scrollTop = 160;
    listeners['scroll'][0]();
    flushRaf();
    expect(isTranscriptAutoFollowActive()).toBe(true);

    // Clearing via renderTranscriptLines([], true) must sync lastViewportScrollTop back to 0
    doc.activeElement = null;
    viewport.scrollHeight = 100;
    renderTranscriptLines([], true);
    expect(viewport.scrollTop).toBe(0);

    // After empty render, scrolling down from 0 to 80 must not falsely trigger scrolledUp against stale 160
    viewport.scrollHeight = 400;
    viewport.scrollTop = 80;
    listeners['scroll'][0]();
    flushRaf();
    expect(isTranscriptAutoFollowActive()).toBe(true);
  });

  it('disengages auto-follow and shows jump pill if smooth scrollTranscriptToBottom(true) hits 6000ms cap short of bottom without pointerdown', () => {
    const { viewport, pillClasses, listeners, flushRaf } = createMockTranscriptDom();
    viewport.scrollTo = vi.fn();
    setupTranscriptScrollControls();

    for (let i = 0; i < 8; i++) {
      appendTranscriptLine(`[00:00:0${i} --> 00:00:0${i + 1}]`, `Segment ${i}`);
    }
    vi.advanceTimersByTime(100);
    viewport.scrollHeight = 5000;
    viewport.scrollTop = 100;
    listeners['scroll'][0]();
    flushRaf();
    expect(isTranscriptAutoFollowActive()).toBe(false);

    scrollTranscriptToBottom(true);
    expect(isTranscriptAutoFollowActive()).toBe(true);
    expect(pillClasses.has('visible')).toBe(false);

    // Advance downward every 900ms until past the 6000ms cap while still far from bottom
    for (let step = 1; step <= 7; step++) {
      vi.advanceTimersByTime(900);
      viewport.scrollTop = 100 + step * 300; // max 2200; distanceFromBottom = 2500 > 140
      listeners['scroll'][0]();
      flushRaf();
    }
    // Wait out final watchdog slice so finishProgrammaticBottomScroll fires
    vi.advanceTimersByTime(1250);

    expect(isTranscriptAutoFollowActive()).toBe(false);
    expect(hasUserDetachedFromTranscriptFollow()).toBe(true);
    expect(pillClasses.has('visible')).toBe(true);
  });
});
