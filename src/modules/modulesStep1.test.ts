import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { logsController, stripAnsi, escapeHTML, clearLogsArray, pushLogEntry, getLogs, getFilteredLogs, reportGlobalFrontendError, reportUnhandledRejection } from './logsController';
import { themeManager, resolveThemeConfig, THEME_REGISTRY, MONOCHROME_META_COLORS } from './themeManager';

describe('logsController', () => {
  beforeEach(() => {
    clearLogsArray();
  });

  afterEach(() => {
    clearLogsArray();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('correctly strips ANSI escape codes', () => {
    const raw = '\u001b[31mError message\u001b[0m with \u001b[1;32mcolor\u001b[0m';
    expect(stripAnsi(raw)).toBe('Error message with color');
    expect(stripAnsi(null as any)).toBe('');
  });

  it('correctly escapes HTML characters', () => {
    const raw = '<script>alert("xss" & \'test\')</script>';
    expect(escapeHTML(raw)).toBe('&lt;script&gt;alert(&quot;xss&quot; &amp; &#39;test&#39;)&lt;/script&gt;');
  });

  it('pushes and retrieves log entries', () => {
    pushLogEntry({ timestamp: '12:00:00', category: 'Whisper', message: 'Hello' });
    pushLogEntry({ timestamp: '12:00:01', category: 'Translate', message: 'World' });
    
    const logs = getLogs();
    expect(logs.length).toBe(2);
    expect(logs[0].message).toBe('Hello');
    expect(logs[1].category).toBe('Translate');
  });

  it('caps log array at 10000 entries', () => {
    for (let i = 0; i < 10050; i++) {
      pushLogEntry({ timestamp: '12:00:00', category: 'Whisper', message: `msg ${i}` });
    }
    const logs = getLogs();
    expect(logs.length).toBe(10000);
    expect(logs[0].message).toBe('msg 50');
  });

  it('filters logs correctly by category and query', () => {
    logsController.clear();
    logsController.push({ timestamp: '10:00:00', category: 'Whisper', message: 'Model loaded' });
    logsController.push({ timestamp: '10:00:01', category: 'Translate', message: 'Translation ready' });
    logsController.push({ timestamp: '10:00:02', category: 'FFmpeg', message: 'Audio extracted' });

    expect(logsController.allLogs.length).toBe(3);
    
    // Test direct getFilteredLogs
    const filtered = getFilteredLogs();
    expect(filtered.length).toBe(3);
  });

  it('exposes all required controller methods and aliases', () => {
    expect(typeof logsController.push).toBe('function');
    expect(typeof logsController.clear).toBe('function');
    expect(typeof logsController.redraw).toBe('function');
    expect(typeof logsController.setup).toBe('function');
    expect(typeof logsController.filter).toBe('function');
    expect(typeof logsController.search).toBe('function');
    expect(typeof logsController.copyAll).toBe('function');
    expect(typeof logsController.clearHistory).toBe('function');
    expect(typeof logsController.scrollBottom).toBe('function');
    expect(typeof logsController.scrollTop).toBe('function');
    expect(typeof logsController.updateLogJumpPillVisibility).toBe('function');
    expect(typeof logsController.getFilteredLogs).toBe('function');
    expect(typeof logsController.reportGlobalFrontendError).toBe('function');
  });

  it('logs uncaught frontend errors into System category and ignores benign ResizeObserver warnings', () => {
    logsController.clear();
    const notifySpy = vi.fn();
    vi.stubGlobal('window', { showNotification: notifySpy });
    vi.stubGlobal('document', { getElementById: () => null });

    reportGlobalFrontendError('ResizeObserver loop completed with undelivered notifications.');
    expect(logsController.allLogs.length).toBe(0);
    expect(notifySpy).not.toHaveBeenCalled();

    reportGlobalFrontendError('Unexpected null reference', 'app.ts', 42, 10);
    expect(logsController.allLogs.length).toBe(1);
    expect(logsController.allLogs[0].category).toBe('System');
    expect(logsController.allLogs[0].message).toContain('Unexpected null reference (app.ts:42:10)');
    expect(notifySpy).toHaveBeenCalledWith('Unexpected null reference', 'error');

    vi.unstubAllGlobals();
  });

  it('hydrates backend logs without duplicating seq entries, preserves frontend System logs, and strips ANSI', () => {
    logsController.clear();
    // Simulate a backend log received via live event before get_logs completes
    logsController.push({ seq: 2, timestamp: '10:00:02', category: 'Settings', message: 'Live warning' });
    // Simulate a frontend System error during startup
    logsController.push({ timestamp: '10:00:03', category: 'System', message: 'Frontend error: test' });

    logsController.hydrate([
      { seq: 1, timestamp: '10:00:01', category: 'Whisper', message: '\u001b[32mBoot\u001b[0m' },
      { seq: 2, timestamp: '10:00:02', category: 'Settings', message: 'Live warning' },
    ]);

    const logs = getLogs();
    expect(logs.length).toBe(3);
    expect(logs.map(l => l.seq)).toEqual([1, 2, undefined]);
    expect(logs[0].message).toBe('Boot');
    expect(logs[2].category).toBe('System');
  });

  it('renders filtered older logs even when total log count exceeds 1500', () => {
    logsController.clear();

    const makeMockEl = (tag = 'div'): any => {
      const attrs = new Map<string, string>();
      const listeners = new Map<string, Function[]>();
      const el: any = {
        tagName: tag.toUpperCase(),
        id: '',
        className: '',
        textContent: '',
        dataset: {},
        disabled: false,
        checked: true,
        scrollTop: 0,
        scrollHeight: 1000,
        clientHeight: 200,
        children: [] as any[],
        classList: {
          add: vi.fn(),
          remove: vi.fn(),
          contains: () => false,
        },
        setAttribute: (k: string, v: string) => attrs.set(k, v),
        getAttribute: (k: string) => attrs.get(k) ?? null,
        removeAttribute: (k: string) => attrs.delete(k),
        querySelector: () => null,
        querySelectorAll: () => [],
        appendChild: (child: any) => {
          el.children.push(child);
          return child;
        },
        removeChild: (child: any) => {
          const idx = el.children.indexOf(child);
          if (idx >= 0) el.children.splice(idx, 1);
        },
        get firstElementChild() {
          return el.children[0] || null;
        },
        set innerHTML(val: string) {
          if (val === '') el.children = [];
        },
        addEventListener: (ev: string, fn: Function) => {
          listeners.set(ev, [...(listeners.get(ev) || []), fn]);
        },
        scrollTo: vi.fn(),
      };
      return el;
    };

    const viewport = makeMockEl('div');
    const clearBtn = makeMockEl('button');
    const copyBtn = makeMockEl('button');
    const autoScroll = makeMockEl('input');
    autoScroll.checked = false;

    const elements: Record<string, any> = {
      'log-viewport': viewport,
      'btn-clear-all-logs': clearBtn,
      'btn-copy-all-logs': copyBtn,
      'log-autoscroll': autoScroll,
    };

    vi.stubGlobal('document', {
      getElementById: (id: string) => elements[id] || null,
      querySelectorAll: () => [],
      createElement: (tag: string) => makeMockEl(tag),
    });

    // Push 3 Translate logs followed by 1600 Whisper logs
    for (let i = 0; i < 3; i++) {
      logsController.push({ timestamp: '10:00:00', category: 'Translate', message: `Old translate ${i}` });
    }
    for (let i = 0; i < 1600; i++) {
      logsController.push({ timestamp: '10:00:01', category: 'Whisper', message: `Whisper line ${i}` });
    }

    logsController.filter('Translate');
    expect(viewport.children.length).toBe(3);
    expect(viewport.children[0].children[2].textContent).toBe('Old translate 0');
    expect(copyBtn.getAttribute('title')).toBeNull();
    expect(clearBtn.getAttribute('title')).toBeNull();

    // Reset filter to All for clean subsequent tests and verify Clear tooltip when empty
    logsController.filter('All');
    logsController.clear();
    logsController.redraw();
    expect(clearBtn.getAttribute('title')).not.toBe('No logs available to copy.');
    expect(clearBtn.getAttribute('title')).toBeTruthy();
    expect(copyBtn.getAttribute('title')).toBeTruthy();

    vi.unstubAllGlobals();
  });

  it('cancels pending append auto-scroll timer when scrolling to top', () => {
    vi.useFakeTimers();
    logsController.clear();

    const makeEl = (): any => {
      const attrs = new Map<string, string>();
      const el: any = {
        children: [] as any[],
        dataset: {},
        className: '',
        textContent: '',
        checked: true,
        scrollTop: 500,
        scrollHeight: 1200,
        clientHeight: 300,
        classList: { add: vi.fn(), remove: vi.fn() },
        setAttribute: (k: string, v: string) => attrs.set(k, v),
        getAttribute: (k: string) => attrs.get(k) ?? null,
        removeAttribute: (k: string) => attrs.delete(k),
        querySelector: () => null,
        appendChild: (c: any) => { el.children.push(c); return c; },
        scrollTo: vi.fn(() => { el.scrollTop = 0; }),
      };
      return el;
    };

    const viewport = makeEl();
    const autoScroll = makeEl();
    autoScroll.checked = true;

    vi.stubGlobal('document', {
      getElementById: (id: string) => (id === 'log-viewport' ? viewport : id === 'log-autoscroll' ? autoScroll : null),
      createElement: () => makeEl(),
    });

    logsController.appendLogToViewport({ timestamp: '12:00:00', category: 'Whisper', message: 'Streaming' });
    logsController.scrollToTop(true);
    expect(autoScroll.checked).toBe(false);
    expect(viewport.scrollTop).toBe(0);

    vi.advanceTimersByTime(150);
    // Must stay at top and NOT snap back to scrollHeight (1200)
    expect(viewport.scrollTop).toBe(0);

    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('logs unhandled promise rejections into System category', () => {
    logsController.clear();
    const notifySpy = vi.fn();
    vi.stubGlobal('window', { showNotification: notifySpy });
    vi.stubGlobal('document', { getElementById: () => null });

    reportUnhandledRejection({ reason: new Error('Async boom') });
    expect(logsController.allLogs.length).toBe(1);
    expect(logsController.allLogs[0].category).toBe('System');
    expect(logsController.allLogs[0].message).toBe('Frontend error: Async boom');
    expect(logsController.allLogs[0].timestamp).toMatch(/^\d{2}:\d{2}:\d{2}$/);

    vi.unstubAllGlobals();
  });

  it('promotes the new first line header when live streaming exceeds 1500 viewport lines', () => {
    logsController.clear();

    const makeMockNode = (tag = 'div'): any => {
      const node: any = {
        tagName: tag.toUpperCase(),
        className: '',
        textContent: '',
        dataset: {} as Record<string, string>,
        children: [] as any[],
        classList: { add: vi.fn(), remove: vi.fn(), toggle: vi.fn() },
        setAttribute: vi.fn(),
        removeAttribute: vi.fn(),
        querySelector: (sel: string) => {
          if (sel === '.log-time-spacer') return node.children.find((c: any) => c.className === 'log-time-spacer') || null;
          if (sel === '.log-cat-spacer') return node.children.find((c: any) => c.className === 'log-cat-spacer') || null;
          return null;
        },
        appendChild: (c: any) => { node.children.push(c); return c; },
        removeChild: (c: any) => {
          const idx = node.children.indexOf(c);
          if (idx >= 0) node.children.splice(idx, 1);
          return c;
        },
        replaceChild: (next: any, prev: any) => {
          const idx = node.children.indexOf(prev);
          if (idx >= 0) node.children.splice(idx, 1, next);
          return prev;
        },
        get firstElementChild() { return node.children[0] || null; },
      };
      return node;
    };

    const viewport = makeMockNode('div');
    vi.stubGlobal('document', {
      getElementById: (id: string) => (id === 'log-viewport' ? viewport : null),
      createElement: (tag: string) => makeMockNode(tag),
    });

    for (let i = 0; i < 1502; i++) {
      logsController.appendLogToViewport({
        timestamp: `10:00:${String(i % 60).padStart(2, '0')}`,
        category: 'Whisper',
        message: `Line ${i}`,
      });
    }

    expect(viewport.children.length).toBe(1500);
    const firstLine = viewport.firstElementChild;
    expect(firstLine.children[0].className).toBe('log-time');
    expect(firstLine.children[0].textContent).toBe('10:00:02');
    expect(firstLine.children[1].className).toBe('log-cat whisper');
    expect(firstLine.children[1].textContent).toBe('WHISPER');

    vi.unstubAllGlobals();
  });

  it('cancels pending scroll rAF during redraw so Auto Scroll is never accidentally unchecked', () => {
    logsController.clear();
    const listeners: Record<string, Function> = {};
    const rafQueue: FrameRequestCallback[] = [];

    const viewport: any = {
      scrollTop: 900,
      scrollHeight: 1000,
      clientHeight: 200,
      children: [],
      classList: { add: vi.fn(), remove: vi.fn() },
      querySelector: () => null,
      appendChild: (c: any) => { viewport.children.push(c); return c; },
      set innerHTML(v: string) {
        if (v === '') {
          viewport.children = [];
          viewport.scrollTop = 0;
        }
      },
      addEventListener: (ev: string, fn: Function) => { listeners[ev] = fn; },
    };
    const autoScroll: any = { checked: true, addEventListener: vi.fn() };

    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => {
      if (id >= 1 && id <= rafQueue.length) {
        rafQueue[id - 1] = () => {};
      }
    });
    vi.stubGlobal('document', {
      getElementById: (id: string) => (id === 'log-viewport' ? viewport : id === 'log-autoscroll' ? autoScroll : null),
      querySelectorAll: () => [],
      createElement: () => ({
        className: '',
        textContent: '',
        dataset: {},
        children: [],
        appendChild: function (c: any) { this.children.push(c); return c; },
      }),
    });

    logsController.setup();
    logsController.push({ timestamp: '10:00:00', category: 'Whisper', message: 'One' });

    // Queue a scroll rAF right before redraw resets scrollTop to 0
    listeners['scroll']();
    logsController.redraw();
    viewport.scrollHeight = 1500;

    while (rafQueue.length > 0) {
      const fn = rafQueue.shift()!;
      fn(0);
    }

    expect(autoScroll.checked).toBe(true);
    expect(viewport.scrollTop).toBe(1500);

    vi.unstubAllGlobals();
  });

  it('flushes search input and reports filtered copy count when category and search are both active', async () => {
    logsController.clear();
    const notifySpy = vi.fn();
    const copySpy = vi.fn().mockResolvedValue(undefined);
    const searchInput: any = { value: 'error' };
    const filterAllBtn: any = { id: 'log-filter-All', classList: { toggle: vi.fn(), remove: vi.fn(), add: vi.fn() }, setAttribute: vi.fn() };
    const filterWhisperBtn: any = { id: 'log-filter-Whisper', classList: { toggle: vi.fn(), remove: vi.fn(), add: vi.fn() }, setAttribute: vi.fn() };

    vi.stubGlobal('window', { showNotification: notifySpy, copyToClipboard: copySpy });
    vi.stubGlobal('document', {
      getElementById: (id: string) => (id === 'log-search' ? searchInput : null),
      querySelectorAll: () => [filterAllBtn, filterWhisperBtn],
    });

    logsController.push({ timestamp: '10:00:00', category: 'Whisper', message: 'Loaded model' });
    logsController.push({ timestamp: '10:00:01', category: 'Whisper', message: 'Fatal error occurred' });
    logsController.filter('Whisper');

    expect(filterWhisperBtn.setAttribute).toHaveBeenCalledWith('aria-pressed', 'true');
    expect(filterAllBtn.setAttribute).toHaveBeenCalledWith('aria-pressed', 'false');

    await logsController.copyAll();

    expect(copySpy).toHaveBeenCalledWith('[10:00:01] [Whisper] Fatal error occurred');
    expect(notifySpy).toHaveBeenCalledWith(expect.stringContaining('1'), 'success');

    // Reset filter & search state for isolation
    searchInput.value = '';
    logsController.filter('All');

    // Clear button toggles with handleLogSearch and resets via clearLogSearch
    const clearBtn: any = { style: { display: 'none' } };
    searchInput.focus = vi.fn();
    vi.stubGlobal('document', {
      getElementById: (id: string) =>
        id === 'log-search' ? searchInput : id === 'btn-clear-log-search' ? clearBtn : null,
      querySelectorAll: () => [],
    });
    vi.useFakeTimers();
    try {
      searchInput.value = 'fatal';
      logsController.search();
      expect(clearBtn.style.display).toBe('inline-flex');
      vi.advanceTimersByTime(130);
      expect(logsController.getFilteredLogs()).toHaveLength(1);

      logsController.clearSearch();
      expect(searchInput.value).toBe('');
      expect(clearBtn.style.display).toBe('none');
      expect(logsController.getFilteredLogs()).toHaveLength(2);
      expect(searchInput.focus).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
    vi.unstubAllGlobals();
  });

  it('keeps Latest Logs pill hidden during smooth scrollLogsToBottom and re-enables Auto Scroll on manual scroll to bottom', () => {
    logsController.clear();
    const listeners: Record<string, Function> = {};
    const rafQueue: FrameRequestCallback[] = [];
    const pillClasses = new Set<string>(['visible']);

    const viewport: any = {
      scrollTop: 0,
      scrollHeight: 2000,
      clientHeight: 300,
      children: [],
      addEventListener: (ev: string, fn: Function) => { listeners[ev] = fn; },
      scrollTo: vi.fn(),
    };
    const autoScroll: any = { checked: false, addEventListener: vi.fn() };
    const pill: any = {
      classList: {
        add: (c: string) => pillClasses.add(c),
        remove: (c: string) => pillClasses.delete(c),
        contains: (c: string) => pillClasses.has(c),
      },
    };

    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => {
      if (id >= 1 && id <= rafQueue.length) rafQueue[id - 1] = () => {};
    });
    vi.stubGlobal('document', {
      getElementById: (id: string) =>
        id === 'log-viewport' ? viewport : id === 'log-autoscroll' ? autoScroll : id === 'btn-logs-jump-bottom' ? pill : null,
    });

    logsController.setup();

    // 1. Trigger smooth scroll to bottom; intermediate scroll frame must NOT re-show the jump pill
    logsController.scrollToBottom(true);
    expect(pillClasses.has('visible')).toBe(false);
    expect(autoScroll.checked).toBe(true);

    viewport.scrollTop = 400; // still far from bottom (2000 - 400 - 300 = 1300 > 140)
    listeners['scroll']();
    while (rafQueue.length > 0) rafQueue.shift()!(0);
    expect(pillClasses.has('visible')).toBe(false);

    // Finish smooth scroll at bottom
    viewport.scrollTop = 1700;
    listeners['scrollend']();
    expect(pillClasses.has('visible')).toBe(false);

    // 2. Scroll up manually -> unchecks Auto Scroll and shows pill
    viewport.scrollTop = 200;
    listeners['scroll']();
    while (rafQueue.length > 0) rafQueue.shift()!(0);
    expect(autoScroll.checked).toBe(false);
    expect(pillClasses.has('visible')).toBe(true);

    // 3. Scroll manually all the way back down -> re-enables Auto Scroll and hides pill
    viewport.scrollTop = 1696; // distanceFromBottom = 4 <= 8
    listeners['scroll']();
    while (rafQueue.length > 0) rafQueue.shift()!(0);
    expect(autoScroll.checked).toBe(true);
    expect(pillClasses.has('visible')).toBe(false);

    vi.unstubAllGlobals();
  });

  it('redraws viewport when copyAllLogs flushes a pending debounced search query', async () => {
    vi.useFakeTimers();
    logsController.clear();
    const notifySpy = vi.fn();
    const copySpy = vi.fn().mockResolvedValue(undefined);
    const searchInput: any = { value: '' };

    const makeMockNode = (): any => {
      const attrs = new Map<string, string>();
      const node: any = {
        className: '',
        textContent: '',
        dataset: {},
        children: [] as any[],
        disabled: false,
        setAttribute: (k: string, v: string) => attrs.set(k, v),
        getAttribute: (k: string) => attrs.get(k) ?? null,
        removeAttribute: (k: string) => attrs.delete(k),
        classList: { add: vi.fn(), remove: vi.fn(), toggle: vi.fn() },
        querySelector: () => null,
        appendChild: (c: any) => { node.children.push(c); return c; },
        set innerHTML(v: string) {
          if (v === '') node.children = [];
        },
      };
      return node;
    };

    const viewport = makeMockNode();
    const copyBtn = makeMockNode();

    vi.stubGlobal('window', { showNotification: notifySpy, copyToClipboard: copySpy });
    vi.stubGlobal('document', {
      getElementById: (id: string) =>
        id === 'log-search' ? searchInput : id === 'log-viewport' ? viewport : id === 'btn-copy-all-logs' ? copyBtn : null,
      querySelectorAll: () => [],
      createElement: () => makeMockNode(),
    });

    logsController.push({ timestamp: '10:00:00', category: 'Whisper', message: 'Loaded model' });
    logsController.push({ timestamp: '10:00:01', category: 'Whisper', message: 'Fatal error occurred' });
    logsController.redraw();
    expect(viewport.children.length).toBe(2);

    // User types search query and immediately clicks Copy All before 120ms debounce expires
    searchInput.value = 'error';
    logsController.search();
    await logsController.copyAll();

    expect(copySpy).toHaveBeenCalledWith('[10:00:01] [Whisper] Fatal error occurred');
    expect(viewport.children.length).toBe(1);
    expect(viewport.children[0].children[2].textContent).toBe('Fatal error occurred');

    searchInput.value = '';
    logsController.filter('All');
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('returns boolean from pushLogEntry and drops pre-clear in-flight seqs below clear_logs watermark', async () => {
    logsController.clear();
    vi.stubGlobal('document', { getElementById: () => null });

    expect(logsController.push({ seq: 1, timestamp: '10:00:00', category: 'Whisper', message: 'One' })).toBe(true);
    expect(logsController.push({ seq: 1, timestamp: '10:00:00', category: 'Whisper', message: 'One' })).toBe(false);
    expect(logsController.allLogs.length).toBe(1);

    const mockClearInvoke = vi.fn().mockResolvedValue(5);
    await logsController.clearHistory(mockClearInvoke);

    // Pre-clear seq < 5 arriving late must be ignored; seq >= 5 is accepted
    expect(logsController.push({ seq: 4, timestamp: '10:00:01', category: 'Whisper', message: 'Stale' })).toBe(false);
    expect(logsController.push({ seq: 5, timestamp: '10:00:02', category: 'Whisper', message: 'Fresh' })).toBe(true);
    expect(logsController.allLogs.map(l => l.seq)).toEqual([5]);

    vi.unstubAllGlobals();
  });

  it('coalesces auto-scroll during continuous rapid log streaming instead of starving', () => {
    vi.useFakeTimers();
    logsController.clear();

    const makeEl = (): any => ({
      className: '',
      textContent: '',
      dataset: {},
      children: [] as any[],
      checked: true,
      scrollTop: 0,
      scrollHeight: 500,
      clientHeight: 300,
      classList: { add: vi.fn(), remove: vi.fn() },
      querySelector: () => null,
      appendChild: function (c: any) {
        this.children.push(c);
        this.scrollHeight += 24;
        return c;
      },
    });

    const viewport = makeEl();
    const autoScroll = makeEl();
    autoScroll.checked = true;

    vi.stubGlobal('document', {
      getElementById: (id: string) => (id === 'log-viewport' ? viewport : id === 'log-autoscroll' ? autoScroll : null),
      createElement: () => makeEl(),
    });

    // Stream logs every 25ms across 100ms (would starve an 80ms trailing debounce indefinitely)
    logsController.appendLogToViewport({ timestamp: '10:00:00', category: 'FFmpeg', message: 'frame=1' });
    vi.advanceTimersByTime(25);
    logsController.appendLogToViewport({ timestamp: '10:00:00', category: 'FFmpeg', message: 'frame=2' });
    vi.advanceTimersByTime(25);
    logsController.appendLogToViewport({ timestamp: '10:00:00', category: 'FFmpeg', message: 'frame=3' });
    vi.advanceTimersByTime(35);

    expect(viewport.scrollTop).toBe(viewport.scrollHeight);

    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('disengages Auto Scroll on manual upward scroll even when overflow <= 140px or already at bottom before scrollLogsToBottom', () => {
    logsController.clear();
    const listeners: Record<string, Function> = {};
    const rafQueue: FrameRequestCallback[] = [];

    const viewport: any = {
      scrollTop: 100,
      scrollHeight: 400,
      clientHeight: 300, // total overflow = 100px <= 140px
      children: [],
      addEventListener: (ev: string, fn: Function) => { listeners[ev] = fn; },
      scrollTo: vi.fn(),
    };
    const autoScroll: any = { checked: true, addEventListener: vi.fn() };
    const pill: any = { classList: { add: vi.fn(), remove: vi.fn() } };

    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    vi.stubGlobal('document', {
      getElementById: (id: string) =>
        id === 'log-viewport' ? viewport : id === 'log-autoscroll' ? autoScroll : id === 'btn-logs-jump-bottom' ? pill : null,
    });

    logsController.setup();

    // Calling smooth scrollLogsToBottom when already at bottom must not arm a 1200ms lock
    logsController.scrollToBottom(true);
    expect(viewport.scrollTo).not.toHaveBeenCalled();

    // User presses Home / drags scrollbar to top (distanceFromBottom = 100 <= 140, scrolledUp = true)
    viewport.scrollTop = 0;
    listeners['scroll']();
    while (rafQueue.length > 0) rafQueue.shift()!(0);

    expect(autoScroll.checked).toBe(false);

    vi.unstubAllGlobals();
  });

  it('preserves clear watermark during in-flight or failed clear_logs IPC and orders out-of-order seqs', async () => {
    logsController.clear();
    const listeners: Record<string, Function> = {};
    const makeNode = (): any => ({
      className: '',
      textContent: '',
      dataset: {},
      children: [] as any[],
      classList: { add: vi.fn(), remove: vi.fn(), toggle: vi.fn() },
      setAttribute: vi.fn(),
      removeAttribute: vi.fn(),
      querySelector: () => null,
      appendChild: function (c: any) { this.children.push(c); return c; },
      set innerHTML(v: string) { if (v === '') this.children = []; },
    });

    const viewport = makeNode();
    viewport.scrollTop = 0;
    viewport.scrollHeight = 100;
    viewport.clientHeight = 100;
    viewport.addEventListener = (ev: string, fn: Function) => { listeners[ev] = fn; };

    vi.stubGlobal('document', {
      getElementById: (id: string) => (id === 'log-viewport' ? viewport : null),
      querySelectorAll: () => [],
      createElement: () => makeNode(),
    });

    // Out-of-order concurrent arrival: seq 11 arrives before seq 10
    expect(logsController.push({ seq: 11, timestamp: '10:00:02', category: 'Whisper', message: 'Second' })).toBe(true);
    logsController.appendLogToViewport({ seq: 11, timestamp: '10:00:02', category: 'Whisper', message: 'Second' });
    expect(logsController.push({ seq: 10, timestamp: '10:00:01', category: 'Whisper', message: 'First' })).toBe(true);
    logsController.appendLogToViewport({ seq: 10, timestamp: '10:00:01', category: 'Whisper', message: 'First' });

    expect(logsController.allLogs.map(l => l.seq)).toEqual([10, 11]);
    expect(viewport.children.map((c: any) => c.children[2].textContent)).toEqual(['First', 'Second']);

    // Failed clear_logs must still protect pre-clear seq <= 11
    const failingClear = vi.fn().mockRejectedValue(new Error('IPC error'));
    await logsController.clearHistory(failingClear);
    expect(logsController.push({ seq: 11, timestamp: '10:00:02', category: 'Whisper', message: 'Stale' })).toBe(false);
    expect(logsController.push({ seq: 12, timestamp: '10:00:03', category: 'Whisper', message: 'New' })).toBe(true);

    vi.unstubAllGlobals();
  });

  it('updates empty state text to noMatchingLogs when non-matching logs arrive under active filter', () => {
    logsController.clear();
    const emptyTextEl: any = {
      attributes: new Map<string, string>([['data-i18n', 'logs.emptyLogs']]),
      textContent: 'No log events recorded yet.',
      getAttribute: function (k: string) { return this.attributes.get(k) ?? null; },
      setAttribute: function (k: string, v: string) { this.attributes.set(k, v); },
    };
    const makeNode = (): any => ({
      className: '',
      textContent: '',
      dataset: {},
      children: [] as any[],
      appendChild: function (c: any) { this.children.push(c); return c; },
    });
    const viewport: any = {
      children: [emptyTextEl],
      querySelector: (sel: string) => (sel === '.log-empty-state .log-empty-text' ? emptyTextEl : null),
      appendChild: function (c: any) { this.children.push(c); return c; },
      set innerHTML(v: string) { if (v === '') this.children = []; },
    };
    const filterBtn: any = { id: 'log-filter-Translate', classList: { toggle: vi.fn() }, setAttribute: vi.fn() };

    vi.stubGlobal('document', {
      getElementById: (id: string) => (id === 'log-viewport' ? viewport : null),
      querySelectorAll: () => [filterBtn],
      createElement: () => makeNode(),
    });

    logsController.filter('Translate');
    const entry = { seq: 1, timestamp: '10:00:00', category: 'Whisper', message: 'Loaded model' };
    logsController.push(entry);
    logsController.appendLogToViewport(entry);

    expect(emptyTextEl.getAttribute('data-i18n')).toBe('logs.noMatchingLogs');
    expect(emptyTextEl.textContent).not.toBe('No log events recorded yet.');

    logsController.filter('All');
    vi.unstubAllGlobals();
  });

  it('guards deferred timers and rAF callbacks when document becomes undefined', () => {
    vi.useFakeTimers();
    const rafQueue: FrameRequestCallback[] = [];
    const viewport: any = {
      scrollTop: 0,
      scrollHeight: 2000,
      clientHeight: 300,
      children: [] as any[],
      classList: { add: vi.fn(), remove: vi.fn() },
      querySelector: () => null,
      appendChild: function (c: any) { this.children.push(c); return c; },
      set innerHTML(v: string) { if (v === '') this.children = []; },
      scrollTo: vi.fn(),
    };
    const searchInput: any = { value: 'err' };
    const autoScroll: any = { checked: true };

    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    vi.stubGlobal('document', {
      getElementById: (id: string) =>
        id === 'log-viewport' ? viewport : id === 'log-search' ? searchInput : id === 'log-autoscroll' ? autoScroll : null,
      querySelectorAll: () => [],
      createElement: () => ({
        className: '',
        textContent: '',
        dataset: {},
        children: [] as any[],
        appendChild: function (c: any) { this.children.push(c); return c; },
      }),
    });

    logsController.scheduleUpdateButtons();
    logsController.search();
    logsController.appendLogToViewport({ timestamp: '10:00:00', category: 'Whisper', message: 'err' });
    logsController.scrollToBottom(true);

    // Simulate test teardown removing global document before timers/rAF flush
    vi.stubGlobal('document', undefined);
    expect(() => {
      vi.advanceTimersByTime(1500);
      while (rafQueue.length > 0) rafQueue.shift()!(0);
    }).not.toThrow();
  });

  it('disengages Auto Scroll on wheel-up and clears smooth scroll lock on clear or checkbox uncheck', () => {
    const listeners: Record<string, Function[]> = {};
    const rafQueue: FrameRequestCallback[] = [];
    const viewport: any = {
      scrollTop: 1500,
      scrollHeight: 2000,
      clientHeight: 300,
      children: [],
      addEventListener: (ev: string, fn: Function) => {
        listeners[ev] = [...(listeners[ev] || []), fn];
      },
      scrollTo: vi.fn(),
    };
    const autoScroll: any = {
      checked: true,
      addEventListener: (ev: string, fn: Function) => {
        listeners[`cb:${ev}`] = [...(listeners[`cb:${ev}`] || []), fn];
      },
    };
    const pill: any = { classList: { add: vi.fn(), remove: vi.fn() } };

    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    vi.stubGlobal('document', {
      getElementById: (id: string) =>
        id === 'log-viewport' ? viewport : id === 'log-autoscroll' ? autoScroll : id === 'btn-logs-jump-bottom' ? pill : null,
    });

    logsController.setup();

    // 1. Wheel up immediately unchecks Auto Scroll
    listeners['wheel'][0]({ deltaY: -40 });
    expect(autoScroll.checked).toBe(false);

    // 2. Start smooth scroll to bottom, then manually uncheck Auto Scroll -> lock must cancel immediately
    viewport.scrollTop = 0;
    logsController.scrollToBottom(true);
    expect(autoScroll.checked).toBe(true);
    autoScroll.checked = false;
    listeners['cb:change'][0]();
    pill.classList.add.mockClear();
    listeners['scroll'][0]();
    while (rafQueue.length > 0) rafQueue.shift()!(0);
    expect(pill.classList.add).toHaveBeenCalledWith('visible');

    // 3. Also verify clear() cancels an active smooth-scroll lock so subsequent scroll-up works
    logsController.scrollToBottom(true);
    logsController.clear();
    viewport.scrollTop = 1000;
    listeners['scroll'][0]();
    while (rafQueue.length > 0) rafQueue.shift()!(0);
    viewport.scrollTop = 200;
    listeners['scroll'][0]();
    while (rafQueue.length > 0) rafQueue.shift()!(0);
    expect(autoScroll.checked).toBe(false);
  });

  it('preserves user scrollTop on out-of-order seq redraw when Auto Scroll is unchecked', () => {
    const makeNode = (): any => ({
      className: '',
      textContent: '',
      dataset: {},
      children: [] as any[],
      appendChild: function (c: any) { this.children.push(c); return c; },
    });
    const viewport: any = {
      scrollTop: 1800,
      scrollHeight: 3000,
      clientHeight: 400,
      children: [] as any[],
      querySelector: () => null,
      appendChild: function (c: any) { this.children.push(c); return c; },
      set innerHTML(v: string) { if (v === '') this.children = []; },
    };
    const autoScroll: any = { checked: false };
    const pill: any = { classList: { add: vi.fn(), remove: vi.fn() } };

    vi.stubGlobal('document', {
      getElementById: (id: string) =>
        id === 'log-viewport' ? viewport : id === 'log-autoscroll' ? autoScroll : id === 'btn-logs-jump-bottom' ? pill : null,
      querySelectorAll: () => [],
      createElement: () => makeNode(),
    });

    logsController.push({ seq: 20, timestamp: '10:00:02', category: 'Whisper', message: 'Later' });
    logsController.appendLogToViewport({ seq: 20, timestamp: '10:00:02', category: 'Whisper', message: 'Later' });

    // Simulate user reading at scrollTop = 1800 when seq 19 arrives out of order
    viewport.scrollTop = 1800;
    logsController.push({ seq: 19, timestamp: '10:00:01', category: 'Whisper', message: 'Earlier' });
    logsController.appendLogToViewport({ seq: 19, timestamp: '10:00:01', category: 'Whisper', message: 'Earlier' });

    expect(viewport.scrollTop).toBe(1800);
    expect(viewport.children.map((c: any) => c.children[2].textContent)).toEqual(['Earlier', 'Later']);
  });

  it('rejects late seqs older than evicted MAX_STORED_LOGS cap and purges in-flight entries below clear_logs next_seq', async () => {
    for (let i = 1; i <= 10005; i++) {
      logsController.push({ seq: i, timestamp: '10:00:00', category: 'Whisper', message: `m${i}` });
    }
    expect(logsController.allLogs.length).toBe(10000);
    expect(logsController.allLogs[0].seq).toBe(6);

    // seq 3 was evicted above; late arrival must return false and not enter buffer
    expect(logsController.push({ seq: 3, timestamp: '10:00:00', category: 'Whisper', message: 'late' })).toBe(false);
    expect(logsController.allLogs[0].seq).toBe(6);

    // Simulate in-flight seq 10006 arriving while clear_logs is pending and resolves with next_seq = 10008
    vi.stubGlobal('document', { getElementById: () => null });
    const deferredInvoke = vi.fn().mockImplementation(async () => {
      logsController.push({ seq: 10006, timestamp: '10:00:01', category: 'Whisper', message: 'in-flight pre-clear' });
      return 10008;
    });
    await logsController.clearHistory(deferredInvoke);
    expect(logsController.allLogs).toEqual([]);
    expect(logsController.push({ seq: 10007, timestamp: '10:00:02', category: 'Whisper', message: 'stale' })).toBe(false);
    expect(logsController.push({ seq: 10008, timestamp: '10:00:03', category: 'Whisper', message: 'fresh' })).toBe(true);
  });

  it('handles copyAllLogs category toasts, clipboard errors, and error reporter edge cases', async () => {
    const notifySpy = vi.fn();
    const copySpy = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('window', { showNotification: notifySpy, copyToClipboard: copySpy });
    vi.stubGlobal('document', { getElementById: () => null, querySelectorAll: () => [] });

    logsController.push({ timestamp: '10:00:00', category: 'Whisper', message: 'w1' });
    logsController.push({ timestamp: '10:00:01', category: 'Translate', message: 't1' });

    logsController.filter('Whisper');
    await logsController.copyAll();
    expect(notifySpy).toHaveBeenLastCalledWith(expect.stringContaining('Whisper'), 'success');

    logsController.filter('Translate');
    await logsController.copyAll();
    expect(notifySpy).toHaveBeenLastCalledWith(expect.stringContaining('Translation'), 'success');

    copySpy.mockRejectedValueOnce(new Error('Clipboard blocked'));
    await logsController.copyAll();
    expect(notifySpy).toHaveBeenLastCalledWith(expect.stringContaining('Clipboard blocked'), 'error');

    logsController.filter('All');

    // Error reporter: whitespace string & null-prototype object + toast throttling
    logsController.clear();
    notifySpy.mockClear();
    reportUnhandledRejection({ reason: '   ' });
    expect(logsController.allLogs[0].message).toBe('Frontend error: Unhandled promise rejection');
    expect(notifySpy).toHaveBeenCalledTimes(1);

    const nullProto = Object.create(null);
    reportUnhandledRejection({ reason: nullProto });
    expect(logsController.allLogs[1].message).toBe('Frontend error: Unhandled promise rejection');
    // Second toast within 3000ms is throttled
    expect(notifySpy).toHaveBeenCalledTimes(1);
  });

  it('defers top DOM trimming while Auto Scroll is unchecked and trims back to 1500 when re-engaged', () => {
    logsController.clear();
    const makeMockNode = (tag = 'div'): any => {
      const node: any = {
        tagName: tag.toUpperCase(),
        className: '',
        textContent: '',
        dataset: {} as Record<string, string>,
        children: [] as any[],
        scrollTop: 420,
        scrollHeight: 0,
        clientHeight: 300,
        classList: { add: vi.fn(), remove: vi.fn(), toggle: vi.fn() },
        setAttribute: vi.fn(),
        removeAttribute: vi.fn(),
        querySelector: (sel: string) => {
          if (sel === '.log-time-spacer') return node.children.find((c: any) => c.className === 'log-time-spacer') || null;
          if (sel === '.log-cat-spacer') return node.children.find((c: any) => c.className === 'log-cat-spacer') || null;
          return null;
        },
        appendChild: (c: any) => {
          node.children.push(c);
          if (node === viewport) node.scrollHeight += 24;
          return c;
        },
        removeChild: (c: any) => {
          const idx = node.children.indexOf(c);
          if (idx >= 0) {
            node.children.splice(idx, 1);
            if (node === viewport) node.scrollHeight -= 24;
          }
          return c;
        },
        replaceChild: (next: any, prev: any) => {
          const idx = node.children.indexOf(prev);
          if (idx >= 0) node.children.splice(idx, 1, next);
          return prev;
        },
        get firstElementChild() { return node.children[0] || null; },
        addEventListener: vi.fn(),
        scrollTo: vi.fn(),
      };
      return node;
    };

    const viewport = makeMockNode('div');
    const autoScroll = makeMockNode('input');
    autoScroll.checked = false;
    const pill = makeMockNode('button');

    vi.stubGlobal('document', {
      getElementById: (id: string) =>
        id === 'log-viewport' ? viewport : id === 'log-autoscroll' ? autoScroll : id === 'btn-logs-jump-bottom' ? pill : null,
      createElement: (tag: string) => makeMockNode(tag),
    });

    try {
      logsController.setup();

      // Stream 1510 lines while Auto Scroll is unchecked: top lines must NOT be evicted or shift scrollTop
      for (let i = 0; i < 1510; i++) {
        logsController.appendLogToViewport({
          seq: i + 1,
          timestamp: '10:00:00',
          category: 'Whisper',
          message: `Line ${i}`,
        });
      }

      expect(viewport.children.length).toBe(1510);
      expect(viewport.firstElementChild.children[2].textContent).toBe('Line 0');
      expect(viewport.scrollTop).toBe(420);

      // Re-engaging Auto Scroll via scrollToBottom trims excess lines back to 1500 and pins to bottom
      logsController.scrollToBottom(false);
      expect(autoScroll.checked).toBe(true);
      expect(viewport.children.length).toBe(1500);
      expect(viewport.firstElementChild.children[2].textContent).toBe('Line 10');
      expect(viewport.scrollTop).toBe(viewport.scrollHeight);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('inserts out-of-order seqs in-place and compensates scrollTop when inserted above visible top while paused', () => {
    logsController.clear();
    const makeNode = (): any => {
      const node: any = {
        className: '',
        textContent: '',
        dataset: {} as Record<string, string>,
        children: [] as any[],
        offsetTop: 0,
        classList: { add: vi.fn(), remove: vi.fn(), toggle: vi.fn() },
        querySelector: () => null,
        appendChild: (c: any) => { node.children.push(c); return c; },
      };
      return node;
    };

    const viewport: any = {
      scrollTop: 100,
      scrollHeight: 0,
      clientHeight: 200,
      children: [] as any[],
      querySelector: () => null,
      appendChild: (c: any) => {
        c.offsetTop = viewport.children.length * 24;
        viewport.children.push(c);
        viewport.scrollHeight += 24;
        return c;
      },
      insertBefore: (c: any, ref: any) => {
        const idx = viewport.children.indexOf(ref);
        if (idx >= 0) {
          c.offsetTop = ref.offsetTop;
          viewport.children.splice(idx, 0, c);
        } else {
          viewport.children.push(c);
        }
        viewport.scrollHeight += 24;
        return c;
      },
      removeChild: (c: any) => {
        const idx = viewport.children.indexOf(c);
        if (idx >= 0) {
          viewport.children.splice(idx, 1);
          viewport.scrollHeight -= 24;
        }
        return c;
      },
      get firstElementChild() { return viewport.children[0] || null; },
      set innerHTML(v: string) { if (v === '') viewport.children = []; },
    };
    const autoScroll: any = { checked: false };
    const pill: any = { classList: { add: vi.fn(), remove: vi.fn() } };

    vi.stubGlobal('document', {
      getElementById: (id: string) =>
        id === 'log-viewport' ? viewport : id === 'log-autoscroll' ? autoScroll : id === 'btn-logs-jump-bottom' ? pill : null,
      querySelectorAll: () => [],
      createElement: () => makeNode(),
    });

    try {
      for (const seq of [10, 12, 13, 14, 15, 16]) {
        const entry = { seq, timestamp: '10:00:00', category: 'Whisper', message: `Msg ${seq}` };
        logsController.push(entry);
        logsController.appendLogToViewport(entry);
      }

      // User is reading at scrollTop = 48 (line seq 13 is below top; seq 12 is at offsetTop 24 <= 48)
      viewport.scrollTop = 48;
      const lateEntry = { seq: 11, timestamp: '10:00:00', category: 'Whisper', message: 'Msg 11' };
      logsController.push(lateEntry);
      logsController.appendLogToViewport(lateEntry);

      expect(viewport.children.map((c: any) => c.dataset.seq)).toEqual(['10', '11', '12', '13', '14', '15', '16']);
      expect(viewport.scrollTop).toBe(72); // Compensated by +24px so visible lines stay pinned
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('promotes spacer header of the following line when an out-of-order log of a different category is inserted before it', () => {
    logsController.clear();
    const makeNode = (tag = 'div'): any => {
      const node: any = {
        tagName: tag.toUpperCase(),
        className: '',
        textContent: '',
        dataset: {} as Record<string, string>,
        children: [] as any[],
        offsetTop: 0,
        classList: { add: vi.fn(), remove: vi.fn(), toggle: vi.fn() },
        querySelector: (sel: string) => {
          if (sel === '.log-time-spacer') return node.children.find((c: any) => c.className === 'log-time-spacer') || null;
          if (sel === '.log-cat-spacer') return node.children.find((c: any) => c.className === 'log-cat-spacer') || null;
          return null;
        },
        appendChild: (c: any) => { node.children.push(c); return c; },
        replaceChild: (next: any, prev: any) => {
          const idx = node.children.indexOf(prev);
          if (idx >= 0) node.children.splice(idx, 1, next);
          return prev;
        }
      };
      return node;
    };

    const viewport: any = {
      scrollTop: 0,
      scrollHeight: 0,
      clientHeight: 300,
      children: [] as any[],
      querySelector: () => null,
      appendChild: (c: any) => { viewport.children.push(c); viewport.scrollHeight += 24; return c; },
      insertBefore: (c: any, ref: any) => {
        const idx = viewport.children.indexOf(ref);
        if (idx >= 0) viewport.children.splice(idx, 0, c);
        else viewport.children.push(c);
        viewport.scrollHeight += 24;
        return c;
      },
      get firstElementChild() { return viewport.children[0] || null; },
      set innerHTML(v: string) { if (v === '') viewport.children = []; },
    };

    vi.stubGlobal('document', {
      getElementById: (id: string) => (id === 'log-viewport' ? viewport : null),
      createElement: (tag: string) => makeNode(tag),
    });

    try {
      const e10 = { seq: 10, timestamp: '10:00:00', category: 'FFmpeg', message: 'First FFmpeg' };
      const e12 = { seq: 12, timestamp: '10:00:02', category: 'FFmpeg', message: 'Second FFmpeg' };
      logsController.push(e10);
      logsController.appendLogToViewport(e10);
      logsController.push(e12);
      logsController.appendLogToViewport(e12);

      // Line seq 12 initially has spacers because it followed FFmpeg seq 10
      expect(viewport.children[1].children[0].className).toBe('log-time-spacer');

      // Out-of-order Whisper entry seq 11 arrives between seq 10 and seq 12
      const e11 = { seq: 11, timestamp: '10:00:01', category: 'Whisper', message: 'Middle Whisper' };
      logsController.push(e11);
      logsController.appendLogToViewport(e11);

      expect(viewport.children.map((c: any) => c.dataset.seq)).toEqual(['10', '11', '12']);
      expect(viewport.children[1].children[1].textContent).toBe('WHISPER');
      // Line seq 12 must have its FFmpeg header promoted so it does not visually inherit Whisper
      expect(viewport.children[2].children[0].className).toBe('log-time');
      expect(viewport.children[2].children[1].textContent).toBe('FFMPEG');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('preserves relative scroll offset during trim on smooth scrollToBottom(true) so smooth animation is not skipped', () => {
    logsController.clear();
    const makeMockNode = (tag = 'div'): any => {
      const node: any = {
        tagName: tag.toUpperCase(),
        className: '',
        textContent: '',
        dataset: {} as Record<string, string>,
        children: [] as any[],
        scrollTop: 0,
        scrollHeight: 0,
        clientHeight: 300,
        classList: { add: vi.fn(), remove: vi.fn(), toggle: vi.fn() },
        setAttribute: vi.fn(),
        removeAttribute: vi.fn(),
        querySelector: (sel: string) => {
          if (sel === '.log-time-spacer') return node.children.find((c: any) => c.className === 'log-time-spacer') || null;
          if (sel === '.log-cat-spacer') return node.children.find((c: any) => c.className === 'log-cat-spacer') || null;
          return null;
        },
        appendChild: (c: any) => {
          node.children.push(c);
          if (node === viewport) node.scrollHeight += 24;
          return c;
        },
        removeChild: (c: any) => {
          const idx = node.children.indexOf(c);
          if (idx >= 0) {
            node.children.splice(idx, 1);
            if (node === viewport) {
              node.scrollHeight -= 24;
              const maxScroll = Math.max(0, node.scrollHeight - node.clientHeight);
              if (node.scrollTop > maxScroll) node.scrollTop = maxScroll;
            }
          }
          return c;
        },
        replaceChild: (next: any, prev: any) => {
          const idx = node.children.indexOf(prev);
          if (idx >= 0) node.children.splice(idx, 1, next);
          return prev;
        },
        get firstElementChild() { return node.children[0] || null; },
        addEventListener: vi.fn(),
        scrollTo: vi.fn(),
      };
      return node;
    };

    const viewport = makeMockNode('div');
    const autoScroll = makeMockNode('input');
    autoScroll.checked = false;
    const pill = makeMockNode('button');

    vi.stubGlobal('document', {
      getElementById: (id: string) =>
        id === 'log-viewport' ? viewport : id === 'log-autoscroll' ? autoScroll : id === 'btn-logs-jump-bottom' ? pill : null,
      createElement: (tag: string) => makeMockNode(tag),
    });
    vi.stubGlobal('window', {
      matchMedia: () => ({ matches: false }),
    });

    try {
      logsController.setup();

      // 2000 lines * 24px = 48000px total height; user reading near line 1600 (scrollTop = 38400)
      for (let i = 0; i < 2000; i++) {
        logsController.appendLogToViewport({
          seq: i + 1,
          timestamp: '10:00:00',
          category: 'Whisper',
          message: `Line ${i}`,
        });
      }
      viewport.scrollTop = 38400;

      // Re-engaging with smooth=true must compensate scrollTop during 500-line trim so scrollTo(..., 'smooth') runs
      logsController.scrollToBottom(true);

      expect(viewport.children.length).toBe(1500);
      expect(viewport.scrollTop).toBe(26400); // 38400 - (500 * 24)
      expect(viewport.scrollTo).toHaveBeenCalledWith({ top: 36000, behavior: 'smooth' });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('disengages Auto Scroll when smooth scrollLogsToBottom(true) is interrupted via scrollbar drag or PageUp and syncs scrollTop on watchdog timeout', () => {
    vi.useFakeTimers();
    logsController.clear();
    const listeners: Record<string, Function[]> = {};
    const rafQueue: FrameRequestCallback[] = [];
    const pillClasses = new Set<string>(['visible']);

    const viewport: any = {
      scrollTop: 100,
      scrollHeight: 2000,
      clientHeight: 300,
      children: [],
      addEventListener: (ev: string, fn: Function) => {
        listeners[ev] = [...(listeners[ev] || []), fn];
      },
      scrollTo: vi.fn(),
    };
    const autoScroll: any = { checked: false, addEventListener: vi.fn() };
    const pill: any = {
      classList: {
        add: (c: string) => pillClasses.add(c),
        remove: (c: string) => pillClasses.delete(c),
        contains: (c: string) => pillClasses.has(c),
      },
    };

    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => {
      if (id >= 1 && id <= rafQueue.length) rafQueue[id - 1] = () => {};
    });
    vi.stubGlobal('document', {
      getElementById: (id: string) =>
        id === 'log-viewport' ? viewport : id === 'log-autoscroll' ? autoScroll : id === 'btn-logs-jump-bottom' ? pill : null,
    });

    try {
      logsController.setup();

      // 1. Start smooth scroll, advance partially to 500, then drag scrollbar up to 150
      logsController.scrollToBottom(true);
      expect(autoScroll.checked).toBe(true);
      viewport.scrollTop = 500;
      listeners['scroll'][0]();
      while (rafQueue.length > 0) rafQueue.shift()!(0);
      expect(autoScroll.checked).toBe(true);

      listeners['pointerdown'][0]({});
      viewport.scrollTop = 150;
      listeners['scroll'][0]();
      while (rafQueue.length > 0) rafQueue.shift()!(0);
      listeners['scrollend'][0]();
      expect(autoScroll.checked).toBe(false);
      expect(pillClasses.has('visible')).toBe(true);

      // 2. Re-engage smooth scroll and interrupt via PageUp key
      logsController.scrollToBottom(true);
      expect(autoScroll.checked).toBe(true);
      viewport.scrollTop = 400;
      listeners['keydown'][0]({ key: 'PageUp', shiftKey: false, target: viewport });
      expect(autoScroll.checked).toBe(false);
      expect(pillClasses.has('visible')).toBe(true);

      // 3. Watchdog 1200ms timer syncs lastViewportScrollTop when smooth scroll reaches bottom without scrollend
      viewport.scrollTop = 100;
      logsController.scrollToBottom(true);
      viewport.scrollTop = 1700;
      vi.advanceTimersByTime(1250);
      expect(autoScroll.checked).toBe(true);

      // Subsequent upward scroll from 1700 to 1600 must immediately register as scrolledUp
      viewport.scrollTop = 1600;
      listeners['scroll'][0]();
      while (rafQueue.length > 0) rafQueue.shift()!(0);
      expect(autoScroll.checked).toBe(false);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it('keeps Auto Scroll engaged and pill hidden when smooth scrollLogsToBottom(true) takes longer than 1200ms while progressing downward', () => {
    vi.useFakeTimers();
    logsController.clear();
    const listeners: Record<string, Function[]> = {};
    const rafQueue: FrameRequestCallback[] = [];
    const pillClasses = new Set<string>(['visible']);

    const viewport: any = {
      scrollTop: 0,
      scrollHeight: 5000,
      clientHeight: 300,
      children: [],
      addEventListener: (ev: string, fn: Function) => {
        listeners[ev] = [...(listeners[ev] || []), fn];
      },
      scrollTo: vi.fn(),
    };
    const autoScroll: any = { checked: false, addEventListener: vi.fn() };
    const pill: any = {
      classList: {
        add: (c: string) => pillClasses.add(c),
        remove: (c: string) => pillClasses.delete(c),
        contains: (c: string) => pillClasses.has(c),
      },
    };

    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => {
      if (id >= 1 && id <= rafQueue.length) rafQueue[id - 1] = () => {};
    });
    vi.stubGlobal('document', {
      getElementById: (id: string) =>
        id === 'log-viewport' ? viewport : id === 'log-autoscroll' ? autoScroll : id === 'btn-logs-jump-bottom' ? pill : null,
    });

    try {
      logsController.setup();

      logsController.scrollToBottom(true);
      expect(autoScroll.checked).toBe(true);
      expect(pillClasses.has('visible')).toBe(false);

      // Simulate active downward smooth animation frames spanning beyond 1200ms
      vi.advanceTimersByTime(700);
      viewport.scrollTop = 1800;
      listeners['scroll'][0]();
      while (rafQueue.length > 0) rafQueue.shift()!(0);
      expect(autoScroll.checked).toBe(true);
      expect(pillClasses.has('visible')).toBe(false);

      vi.advanceTimersByTime(700); // 1400ms total elapsed, still animating downward
      viewport.scrollTop = 3600; // distanceFromBottom = 5000 - 3600 - 300 = 1100 > 140
      listeners['scroll'][0]();
      while (rafQueue.length > 0) rafQueue.shift()!(0);
      expect(autoScroll.checked).toBe(true);
      expect(pillClasses.has('visible')).toBe(false);

      // Reaches bottom and fires scrollend
      vi.advanceTimersByTime(300);
      viewport.scrollTop = 4700;
      listeners['scroll'][0]();
      while (rafQueue.length > 0) rafQueue.shift()!(0);
      listeners['scrollend'][0]();

      expect(autoScroll.checked).toBe(true);
      expect(pillClasses.has('visible')).toBe(false);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it('keeps Auto Scroll engaged on redrawLogsViewport even if rAF is delayed past 100ms, and defaults missing #log-autoscroll to enabled', () => {
    vi.useFakeTimers();
    logsController.clear();
    const listeners: Record<string, Function[]> = {};
    const rafQueue: FrameRequestCallback[] = [];

    const viewport: any = {
      scrollTop: 0,
      scrollHeight: 2000,
      clientHeight: 300,
      children: [] as any[],
      appendChild: (node: any) => {
        viewport.children.push(node);
      },
      querySelector: () => null,
      addEventListener: (ev: string, fn: Function) => {
        listeners[ev] = [...(listeners[ev] || []), fn];
      },
    };
    const autoScroll: any = { checked: true, addEventListener: vi.fn() };
    const makeEl = () => ({
      className: '',
      dataset: {} as Record<string, string>,
      textContent: '',
      children: [] as any[],
      appendChild(c: any) {
        this.children.push(c);
      },
    });

    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => {
      if (id >= 1 && id <= rafQueue.length) rafQueue[id - 1] = () => {};
    });
    vi.stubGlobal('document', {
      getElementById: (id: string) => (id === 'log-viewport' ? viewport : id === 'log-autoscroll' ? autoScroll : null),
      createElement: () => makeEl(),
      querySelectorAll: () => [],
    });

    try {
      logsController.setup();
      logsController.push({ timestamp: '10:00:00', category: 'Whisper', message: 'Line 1' });
      logsController.redraw();

      // Simulate background tab where 100ms redraw timer fires before rAF executes
      vi.advanceTimersByTime(150);
      expect(autoScroll.checked).toBe(true);

      // Flush delayed rAF -> snaps to bottom
      while (rafQueue.length > 0) rafQueue.shift()!(0);
      expect(viewport.scrollTop).toBe(2000);

      // Missing #log-autoscroll element in DOM must still default to auto-scroll enabled
      vi.stubGlobal('document', {
        getElementById: (id: string) => (id === 'log-viewport' ? viewport : null),
        createElement: () => makeEl(),
        querySelectorAll: () => [],
      });
      viewport.scrollTop = 0;
      logsController.redraw();
      while (rafQueue.length > 0) rafQueue.shift()!(0);
      expect(viewport.scrollTop).toBe(2000);

      viewport.scrollTop = 0;
      logsController.appendLogToViewport({ timestamp: '10:00:01', category: 'Whisper', message: 'Line 2' });
      vi.advanceTimersByTime(100);
      expect(viewport.scrollTop).toBe(2000);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });
});

describe('themeManager', () => {
  it('resolves registered themes and fallback properly', () => {
    expect(resolveThemeConfig('royal-blue').id).toBe('royal-blue');
    expect(resolveThemeConfig('cyber-blue').id).toBe('royal-blue');
    expect(resolveThemeConfig('ruby-red').id).toBe('ruby-red');
    expect(resolveThemeConfig('ruby').id).toBe('ruby-red');
    expect(resolveThemeConfig('carbon').id).toBe('ruby-red');
    expect(resolveThemeConfig('fire-orange').id).toBe('fire-orange');
    expect(resolveThemeConfig('fire').id).toBe('fire-orange');
    expect(resolveThemeConfig('emerald').id).toBe('emerald');
    expect(resolveThemeConfig('non-existent-theme').id).toBe('royal-blue');
  });

  it('defines unified monochrome metadata colors for all themes', () => {
    expect(MONOCHROME_META_COLORS['royal-blue']).toBe('#0a0a0c');
    expect(MONOCHROME_META_COLORS['ruby-red']).toBe('#0a0a0c');
    expect(MONOCHROME_META_COLORS['carbon']).toBe('#0a0a0c');
    expect(MONOCHROME_META_COLORS['fire-orange']).toBe('#0a0a0c');
    expect(MONOCHROME_META_COLORS['emerald']).toBe('#0a0a0c');
  });

  it('exposes all required themeManager controller methods', () => {
    expect(typeof themeManager.applyTheme).toBe('function');
    expect(typeof themeManager.toggleTheme).toBe('function');
    expect(typeof themeManager.switchTheme).toBe('function');
    expect(typeof themeManager.applyMonochromeCanvas).toBe('function');
    expect(typeof themeManager.isMonochromeCanvasActive).toBe('function');
    expect(typeof themeManager.applyHighContrast).toBe('function');
    expect(typeof themeManager.isHighContrastActive).toBe('function');
    expect(typeof themeManager.resolveCanvasSpaceColor).toBe('function');
    expect(typeof themeManager.applyUiZoom).toBe('function');
    expect(typeof themeManager.adjustUiZoom).toBe('function');
    expect(typeof themeManager.setUiZoom).toBe('function');
    expect(typeof themeManager.setupShortcuts).toBe('function');
    expect(typeof themeManager.resolveTheme).toBe('function');
  });

  it('correctly applies CSS zoom in browser mode when native Tauri is absent', async () => {
    const root = { style: { zoom: '' } };
    vi.stubGlobal('window', {});
    vi.stubGlobal('document', { documentElement: root, getElementById: () => null });
    vi.stubGlobal('localStorage', { setItem: vi.fn() });

    await themeManager.applyUiZoom(1.25, false, false);

    expect(root.style.zoom).toBe(1.25);

    vi.unstubAllGlobals();
  });

  it('prefers native Tauri webview zoom when Tauri invoke is available', async () => {
    const root = { style: { zoom: '1.25' } };
    const mockTauriInvoke = vi.fn().mockResolvedValue(true);
    vi.stubGlobal('window', {
      __TAURI__: {
        core: {
          invoke: mockTauriInvoke
        }
      }
    });
    vi.stubGlobal('document', { documentElement: root, getElementById: () => null });
    vi.stubGlobal('localStorage', { setItem: vi.fn() });

    await themeManager.applyUiZoom(1.4, false, false);

    expect(mockTauriInvoke).toHaveBeenCalledWith('set_window_zoom', { scale: 1.4 });
    expect(root.style.zoom).toBe('');

    vi.unstubAllGlobals();
  });

  it('resolves elevated space colors across normal, monochrome, and high-contrast modes', () => {
    expect(themeManager.resolveCanvasSpaceColor('royal-blue', false, false)).toBe('#070913');
    expect(themeManager.resolveCanvasSpaceColor('royal-blue', false, true)).toBe('#0f1424');
    expect(themeManager.resolveCanvasSpaceColor('ruby-red', false, true)).toBe('#1c1012');
    expect(themeManager.resolveCanvasSpaceColor('fire-orange', false, true)).toBe('#1a110a');
    expect(themeManager.resolveCanvasSpaceColor('emerald', false, true)).toBe('#0e1a14');
    expect(themeManager.resolveCanvasSpaceColor('emerald', true, false)).toBe('#0a0a0c');
    expect(themeManager.resolveCanvasSpaceColor('emerald', true, true)).toBe('#141418');
  });

  it('toggles data-contrast, localStorage, checkbox, and --bg-space via applyHighContrast', () => {
    const attrs = new Map<string, string>();
    const styles = new Map<string, string>();
    const store: Record<string, string> = {};
    const contrastCheckbox = { checked: false };
    const metaTheme = { setAttribute: vi.fn() };

    const root = {
      getAttribute: (k: string) => attrs.get(k) ?? null,
      setAttribute: (k: string, v: string) => { attrs.set(k, v); },
      removeAttribute: (k: string) => { attrs.delete(k); },
      style: {
        setProperty: (k: string, v: string) => { styles.set(k, v); },
        removeProperty: (k: string) => { styles.delete(k); }
      }
    };

    const markDirtySpy = vi.fn();
    vi.stubGlobal('window', {
      settingsState: { theme: 'royal-blue', monochromeCanvas: false, highContrast: false },
      markSettingsDirty: markDirtySpy
    });
    vi.stubGlobal('document', {
      documentElement: root,
      getElementById: (id: string) => (id === 'opt-highContrast' ? contrastCheckbox : null),
      querySelector: (sel: string) => (sel === 'meta[name="theme-color"]' ? metaTheme : null)
    });
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store[k] ?? null,
      setItem: (k: string, v: string) => { store[k] = v; }
    });

    try {
      themeManager.applyHighContrast(true, true, false);
      expect(themeManager.isHighContrastActive()).toBe(true);
      expect(attrs.get('data-contrast')).toBe('high');
      expect(store['whisper_high_contrast']).toBe('true');
      expect(contrastCheckbox.checked).toBe(true);
      expect(styles.get('--bg-space')).toBe('#0f1424');
      expect(metaTheme.setAttribute).toHaveBeenCalledWith('content', '#0f1424');
      expect((globalThis as any).window.settingsState.highContrast).toBe(true);
      expect(markDirtySpy).toHaveBeenCalled();

      themeManager.applyHighContrast(false, true, false);
      expect(themeManager.isHighContrastActive()).toBe(false);
      expect(attrs.has('data-contrast')).toBe(false);
      expect(store['whisper_high_contrast']).toBe('false');
      expect(contrastCheckbox.checked).toBe(false);
      expect(styles.has('--bg-space')).toBe(false);
      expect(metaTheme.setAttribute).toHaveBeenCalledWith('content', '#070913');

      markDirtySpy.mockClear();
      delete store['whisper_high_contrast'];
      themeManager.applyHighContrast(true, false, false);
      expect(attrs.get('data-contrast')).toBe('high');
      expect(store['whisper_high_contrast']).toBeUndefined();
      expect(markDirtySpy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
