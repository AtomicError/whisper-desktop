import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import {
  getActiveView,
  setActiveView,
  switchView,
  applyDynamicDirection,
  refreshDynamicDirectionInputs,
  setupDynamicDirectionInputs,
  setupResponsiveMenuFadeIn,
  setupSearchShortcuts,
  setupVerticalTabKeyboardNavigation,
  getCurrentSourceMediaFile
} from './appNavigation';
import { customSelectsMap } from './customSelect';
import { batchProcessor } from './batchProcessor';
import * as transcribePipeline from './transcribePipeline';
import { modelHub } from './modelHub';
import { scrambleBatch, cancelActiveScramble } from '../i18n/textScramble';
import { setLanguage, t } from '../i18n/index';
import {
  resetTranscriptScrollState,
  setTranscriptLiveStreaming
} from './transcriptViewportScroll';

class MockElement {
  public tagName: string;
  public id = '';
  public className = '';
  public value = '';
  public style: Record<string, string> = {};
  public children: MockElement[] = [];
  public parentElement: MockElement | null = null;
  public parentNode: MockElement | null = null;
  public textContent = '';
  public dataset: Record<string, string> = {};
  public eventListeners: Record<string, ((e: any) => void)[]> = {};
  public classList = {
    add: (cls: string) => { if (!this.className.includes(cls)) this.className = `${this.className} ${cls}`.trim(); },
    remove: (cls: string) => { this.className = this.className.replace(cls, '').trim(); },
    contains: (cls: string) => this.className.includes(cls),
    toggle: (cls: string, force?: boolean) => {
      const exists = this.className.includes(cls);
      const shouldHave = force !== undefined ? force : !exists;
      if (shouldHave) this.classList.add(cls);
      else this.classList.remove(cls);
      return shouldHave;
    }
  };
  private attributes: Map<string, string> = new Map();

  constructor(tag = 'DIV') {
    this.tagName = tag.toUpperCase();
  }

  setAttribute(name: string, value: string) {
    this.attributes.set(name, value);
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) || null;
  }

  removeAttribute(name: string) {
    this.attributes.delete(name);
  }

  appendChild(child: MockElement) {
    child.parentElement = this;
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  querySelector(selector: string): MockElement | null {
    return this.children.find(c => selector.includes(c.id) || selector.includes(c.className)) || null;
  }

  querySelectorAll(selector: string): MockElement[] {
    return this.children.filter(c => selector.includes(c.className) || selector.includes(c.tagName.toLowerCase()));
  }

  addEventListener(type: string, cb: (e: any) => void) {
    this.eventListeners[type] = this.eventListeners[type] || [];
    this.eventListeners[type].push(cb);
  }

  removeEventListener(type: string, cb: (e: any) => void) {
    if (this.eventListeners[type]) {
      this.eventListeners[type] = this.eventListeners[type].filter(f => f !== cb);
    }
  }

  dispatchEvent(event: any) {
    const list = this.eventListeners[event.type] || [];
    list.forEach(cb => cb(event));
    return true;
  }

  click() {
    this.dispatchEvent({ type: 'click' });
  }

  focus() {}
}

describe('appNavigation module', () => {
  let navItems: MockElement[];
  let panels: MockElement[];
  let domMap: Map<string, MockElement>;

  beforeEach(() => {
    domMap = new Map();
    navItems = ['transcribe', 'translate', 'hardsub', 'models', 'settings', 'logs'].map(name => {
      const el = new MockElement('DIV');
      el.id = `nav-tab-${name}`;
      el.className = `nav-item ${name === 'transcribe' ? 'active' : ''}`;
      el.dataset.view = name;
      el.setAttribute('tabindex', name === 'transcribe' ? '0' : '-1');
      el.setAttribute('aria-selected', name === 'transcribe' ? 'true' : 'false');
      domMap.set(el.id, el);
      return el;
    });

    panels = ['transcribe', 'translate', 'hardsub', 'models', 'settings', 'logs'].map(name => {
      const el = new MockElement('DIV');
      el.id = `panel-${name}`;
      el.className = `view-panel ${name === 'transcribe' ? 'active' : ''}`;
      domMap.set(el.id, el);
      return el;
    });

    const titleEl = new MockElement('SPAN');
    titleEl.id = 'current-view-title';
    domMap.set('current-view-title', titleEl);

    (globalThis as any).window = globalThis;
    (globalThis as any).document = {
      body: new MockElement('BODY'),
      getElementById: (id: string) => domMap.get(id) || null,
      querySelector: (selector: string) => {
        if (selector === 'sidebar') return new MockElement('SIDEBAR');
        return null;
      },
      querySelectorAll: (selector: string) => {
        if (selector === '.nav-item') return navItems;
        if (selector === '.view-panel') return panels;
        return [];
      },
      createElement: (tag: string) => new MockElement(tag)
    };

    (globalThis as any).window.hardsubController = {
      setPageActive: vi.fn()
    };
    (globalThis as any).window.translationStudioController = {
      syncFromGlobalSettings: vi.fn(),
      refreshLocalization: vi.fn()
    };
    (globalThis as any).window.requestAnimationFrame = (cb: () => void) => cb();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('View State & switchView', () => {
    it('initializes and switches view cleanly', () => {
      setActiveView('transcribe');
      expect(getActiveView()).toBe('transcribe');

      switchView('translate');
      expect(getActiveView()).toBe('translate');

      const transTab = domMap.get('nav-tab-transcribe');
      const translateTab = domMap.get('nav-tab-translate');
      const transPanel = domMap.get('panel-transcribe');
      const translatePanel = domMap.get('panel-translate');

      expect(transTab?.classList.contains('active')).toBe(false);
      expect(transTab?.getAttribute('aria-selected')).toBe('false');
      expect(transTab?.getAttribute('tabindex')).toBe('-1');

      expect(translateTab?.classList.contains('active')).toBe(true);
      expect(translateTab?.getAttribute('aria-selected')).toBe('true');
      expect(translateTab?.getAttribute('tabindex')).toBe('0');

      expect(transPanel?.classList.contains('active')).toBe(false);
      expect(translatePanel?.classList.contains('active')).toBe(true);
    });

    it('informs hardsub controller of page active status', () => {
      switchView('hardsub');
      expect((window as any).hardsubController.setPageActive).toHaveBeenCalledWith(true);

      switchView('settings');
      expect((window as any).hardsubController.setPageActive).toHaveBeenCalledWith(false);
    });

    it('closes open custom dropdowns on view change', () => {
      const mockDropdown = {
        isOpen: true,
        close: vi.fn()
      };
      customSelectsMap.set('test-select', mockDropdown as any);

      switchView('logs');
      expect(mockDropdown.close).toHaveBeenCalled();

      customSelectsMap.delete('test-select');
    });

    it('never mutates .nav-item or .view-panel elements inside #theme-wipe-overlay', () => {
      const cloneNav = new MockElement('DIV');
      cloneNav.className = 'nav-item active';
      cloneNav.dataset.view = 'transcribe';
      (cloneNav as any).closest = (sel: string) => (sel === '#theme-wipe-overlay' ? { id: 'theme-wipe-overlay' } : null);

      const clonePanel = new MockElement('DIV');
      clonePanel.className = 'view-panel active';
      (clonePanel as any).closest = (sel: string) => (sel === '#theme-wipe-overlay' ? { id: 'theme-wipe-overlay' } : null);

      navItems.push(cloneNav);
      panels.push(clonePanel);

      switchView('settings');

      expect(domMap.get('nav-tab-transcribe')?.classList.contains('active')).toBe(false);
      expect(domMap.get('nav-tab-settings')?.classList.contains('active')).toBe(true);
      expect(cloneNav.classList.contains('active')).toBe(true);
      expect(clonePanel.classList.contains('active')).toBe(true);
    });

    it('detaches #current-view-title from an in-flight language scramble when switching views', () => {
      const rafQueue: FrameRequestCallback[] = [];
      vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
        rafQueue.push(cb);
        return rafQueue.length;
      });
      vi.stubGlobal('cancelAnimationFrame', vi.fn());

      try {
        setLanguage('en', false);
        switchView('settings');
        const titleEl = domMap.get('current-view-title')!;
        expect(titleEl.textContent).toBe(t('nav.settings'));

        // Simulate active language scramble targeting Settings title
        setLanguage('fa', false);
        const targetSettingsTitle = t('nav.settings');
        const targetTranscribeTitle = t('nav.transcribe');
        scrambleBatch([{ el: titleEl as any, targetText: targetSettingsTitle }], { duration: 800 });

        rafQueue[0](0);
        rafQueue[rafQueue.length - 1](200);
        expect(titleEl.classList.contains('text-scrambling')).toBe(true);

        // User switches view before the 800ms scramble completes
        switchView('transcribe');
        expect(titleEl.textContent).toBe(targetTranscribeTitle);
        expect(titleEl.classList.contains('text-scrambling')).toBe(false);

        // Completing the remaining scramble frames must not revert #current-view-title to Settings
        rafQueue[rafQueue.length - 1](850);
        expect(titleEl.textContent).toBe(targetTranscribeTitle);
      } finally {
        cancelActiveScramble();
        vi.unstubAllGlobals();
        setLanguage('en', false);
      }
    });

    it('scrolls #transcript-viewport to bottom on switchView("transcribe") when live auto-follow is active, and reveals jump pill when detached', () => {
      const viewport: any = new MockElement('DIV');
      viewport.id = 'transcript-viewport';
      viewport.scrollTop = 0;
      viewport.scrollHeight = 1200;
      viewport.clientHeight = 300;
      const pill = new MockElement('BUTTON');
      pill.id = 'btn-transcript-jump-bottom';
      domMap.set('transcript-viewport', viewport);
      domMap.set('btn-transcript-jump-bottom', pill);

      try {
        resetTranscriptScrollState(true);
        setTranscriptLiveStreaming(true);

        switchView('logs');
        switchView('transcribe');

        expect(viewport.scrollTop).toBe(1200);
        expect(pill.classList.contains('visible')).toBe(false);

        // User detached from live follow while reading earlier segments
        resetTranscriptScrollState(false);
        setTranscriptLiveStreaming(true);
        viewport.scrollTop = 150;

        switchView('settings');
        switchView('transcribe');

        expect(viewport.scrollTop).toBe(150);
        expect(pill.classList.contains('visible')).toBe(true);
      } finally {
        resetTranscriptScrollState(true);
        setTranscriptLiveStreaming(false);
      }
    });
  });

  describe('Dynamic Direction Helper', () => {
    it('applies RTL direction to Persian/Arabic inputs', () => {
      const input = new MockElement('INPUT');
      input.value = 'سلام دنیا این یک متن آزمایشی است';
      applyDynamicDirection(input as any);

      expect(input.getAttribute('dir')).toBe('rtl');
    });

    it('applies LTR direction to Latin inputs', () => {
      const input = new MockElement('INPUT');
      input.value = 'Hello world English transcription text';
      applyDynamicDirection(input as any);

      expect(input.getAttribute('dir')).toBe('ltr');
    });

    it('refreshDynamicDirectionInputs updates prompt and search inputs across the app', () => {
      const promptInput = new MockElement('INPUT');
      promptInput.id = 'opt-prompt';
      promptInput.value = 'این یک پرامپت فارسی برای مدل است';
      domMap.set('opt-prompt', promptInput);

      const searchInput = new MockElement('INPUT');
      searchInput.id = 'settings-search-input';
      searchInput.value = 'GPU acceleration';
      domMap.set('settings-search-input', searchInput);

      refreshDynamicDirectionInputs();

      expect(promptInput.getAttribute('dir')).toBe('rtl');
      expect(searchInput.getAttribute('dir')).toBe('ltr');
    });
  });

  describe('getCurrentSourceMediaFile', () => {
    it('prefers batch active item in batch mode', () => {
      vi.spyOn(batchProcessor, 'getIsBatchMode').mockReturnValue(true);
      vi.spyOn(batchProcessor, 'getActiveViewerIndex').mockReturnValue(0);
      vi.spyOn(batchProcessor, 'getItems').mockReturnValue([{ path: '/video/batch_item_1.mp4' }] as any);

      expect(getCurrentSourceMediaFile()).toBe('/video/batch_item_1.mp4');

      vi.restoreAllMocks();
    });

    it('falls back to single media file when not in batch mode', () => {
      vi.spyOn(batchProcessor, 'getIsBatchMode').mockReturnValue(false);
      vi.spyOn(transcribePipeline, 'getSelectedMediaFile').mockReturnValue('/video/single_sample.mp4');

      expect(getCurrentSourceMediaFile()).toBe('/video/single_sample.mp4');

      vi.restoreAllMocks();
    });
  });

  describe('Keyboard Navigation', () => {
    it('navigates vertical tablist with Arrow keys', () => {
      setupVerticalTabKeyboardNavigation();

      const firstTab = navItems[0];
      const secondTab = navItems[1];

      const clickSpy = vi.spyOn(secondTab, 'click');

      const arrowDownEvent = { key: 'ArrowDown', type: 'keydown', preventDefault: vi.fn() };
      firstTab.dispatchEvent(arrowDownEvent);

      expect(clickSpy).toHaveBeenCalled();
    });

    it('navigates settings category tabs vertically and provider tabs horizontally (respecting RTL)', () => {
      const settingsCats = ['app', 'transcription', 'gpu'].map((name, i) => {
        const el = new MockElement('BUTTON');
        el.id = `cat-btn-${name}`;
        el.className = `settings-cat-btn${i === 0 ? ' active' : ''}`;
        return el;
      });
      const providerTabs = ['auto', 'providers', 'general'].map((name, i) => {
        const el = new MockElement('BUTTON');
        el.id = `tab-btn-${name}`;
        el.className = `provider-tab-btn${i === 0 ? ' active' : ''}`;
        return el;
      });

      const origQsa = (globalThis as any).document.querySelectorAll;
      let mockDir = 'ltr';
      (globalThis as any).document.documentElement = {
        getAttribute: (attr: string) => (attr === 'dir' ? mockDir : null)
      };
      (globalThis as any).document.querySelectorAll = (selector: string) => {
        if (selector === '.settings-cat-btn') return settingsCats;
        if (selector === '.provider-tab-btn') return providerTabs;
        return origQsa(selector);
      };

      setupVerticalTabKeyboardNavigation();

      const catClickSpy = vi.spyOn(settingsCats[1], 'click');
      settingsCats[0].dispatchEvent({ key: 'ArrowDown', type: 'keydown', preventDefault: vi.fn() });
      expect(catClickSpy).toHaveBeenCalledTimes(1);

      const provNextSpy = vi.spyOn(providerTabs[1], 'click');
      providerTabs[0].dispatchEvent({ key: 'ArrowRight', type: 'keydown', preventDefault: vi.fn() });
      expect(provNextSpy).toHaveBeenCalledTimes(1);

      // In RTL, ArrowLeft advances forward from tab 0 to tab 1
      mockDir = 'rtl';
      providerTabs[0].dispatchEvent({ key: 'ArrowLeft', type: 'keydown', preventDefault: vi.fn() });
      expect(provNextSpy).toHaveBeenCalledTimes(2);
    });

    it('preserves Model Hub state on switchView("models") by refreshing statuses without resetting category', () => {
      const loadSpy = vi.spyOn(modelHub, 'loadStatuses').mockResolvedValue(undefined);
      const setCatSpy = vi.spyOn(modelHub, 'setCategory');

      switchView('models');

      expect(loadSpy).toHaveBeenCalledWith(true);
      expect(setCatSpy).not.toHaveBeenCalled();
    });

    it('switches .settings-categories keyboard orientation to horizontal on narrow viewports (<= 960px)', () => {
      const catTabs = ['recommended', 'tiny', 'base'].map((name, i) => {
        const el = new MockElement('BUTTON');
        el.id = `model-cat-${name}`;
        el.className = `settings-cat-btn${i === 0 ? ' active' : ''}`;
        (el as any).closest = (sel: string) => (sel.includes('.settings-categories') ? { id: 'model-categories-sidebar' } : null);
        return el;
      });

      const origQsa = (globalThis as any).document.querySelectorAll;
      (globalThis as any).document.documentElement = {
        getAttribute: (attr: string) => (attr === 'dir' ? 'ltr' : null)
      };
      (globalThis as any).document.querySelectorAll = (selector: string) => {
        if (selector === '.settings-cat-btn') return catTabs;
        return origQsa(selector);
      };
      (globalThis as any).window.matchMedia = (q: string) => ({ matches: q.includes('960px') });

      setupVerticalTabKeyboardNavigation();

      const nextClickSpy = vi.spyOn(catTabs[1], 'click');
      catTabs[0].dispatchEvent({ key: 'ArrowRight', type: 'keydown', preventDefault: vi.fn() });
      expect(nextClickSpy).toHaveBeenCalledTimes(1);
    });

    it('syncs aria-orientation on .settings-categories[role="tablist"] at the 960px breakpoint', () => {
      const tablist = new MockElement('DIV');
      tablist.id = 'model-categories-sidebar';
      tablist.setAttribute('aria-orientation', 'vertical');

      let changeHandler: ((e: any) => void) | null = null;
      const origQsa = (globalThis as any).document.querySelectorAll;
      (globalThis as any).document.querySelectorAll = (selector: string) => {
        if (selector === '.settings-categories[role="tablist"]') return [tablist];
        return origQsa(selector);
      };
      (globalThis as any).window.matchMedia = () => ({
        matches: true,
        addEventListener: (_ev: string, cb: (e: any) => void) => { changeHandler = cb; }
      });

      setupResponsiveMenuFadeIn();
      expect(tablist.getAttribute('aria-orientation')).toBe('horizontal');

      changeHandler?.({ matches: false });
      expect(tablist.getAttribute('aria-orientation')).toBe('vertical');
    });

    it('syncs .nav-item tooltips and aria-labels only when sidebar is collapsed at 960px breakpoint', () => {
      const sidebar = new MockElement('SIDEBAR');
      const cloneNav = new MockElement('DIV');
      cloneNav.className = 'nav-item';
      cloneNav.dataset.view = 'transcribe';
      (cloneNav as any).closest = (sel: string) => (sel === '#theme-wipe-overlay' ? new MockElement('DIV') : null);

      let changeHandler: ((e: any) => void) | null = null;
      const origQs = (globalThis as any).document.querySelector;
      const origQsa = (globalThis as any).document.querySelectorAll;
      (globalThis as any).document.querySelector = (selector: string) =>
        selector === 'sidebar' ? sidebar : origQs(selector);
      (globalThis as any).document.querySelectorAll = (selector: string) => {
        if (selector === '.nav-item') return [...navItems, cloneNav];
        return origQsa(selector);
      };
      (globalThis as any).window.matchMedia = () => ({
        matches: true,
        addEventListener: (_ev: string, cb: (e: any) => void) => { changeHandler = cb; }
      });

      try {
        setupResponsiveMenuFadeIn();
        expect(sidebar.classList.contains('sidebar-collapsed')).toBe(true);
        expect(navItems[0].getAttribute('data-i18n-title')).toBe('nav.transcribe');
        expect(navItems[0].getAttribute('title')).toBe(t('nav.transcribe'));
        expect(navItems[0].getAttribute('data-i18n-aria')).toBe('nav.transcribe');
        expect(navItems[0].getAttribute('aria-label')).toBe(t('nav.transcribe'));
        expect(cloneNav.getAttribute('title')).toBeNull();

        changeHandler?.({ matches: false });
        expect(sidebar.classList.contains('sidebar-collapsed')).toBe(false);
        expect(navItems[0].getAttribute('data-i18n-title')).toBeNull();
        expect(navItems[0].getAttribute('title')).toBeNull();
        expect(navItems[0].getAttribute('data-i18n-aria')).toBeNull();
        expect(navItems[0].getAttribute('aria-label')).toBeNull();
      } finally {
        (globalThis as any).document.querySelector = origQs;
        (globalThis as any).document.querySelectorAll = origQsa;
      }
    });

    it('does not steal keyboard focus to #hardsub-search-input while Hardsub player is in fullscreen', () => {
      const searchInput = new MockElement('INPUT') as any;
      searchInput.id = 'hardsub-search-input';
      searchInput.offsetParent = {};
      searchInput.focus = vi.fn();
      searchInput.select = vi.fn();
      domMap.set('hardsub-search-input', searchInput);

      const docListeners: Record<string, ((e: any) => void)[]> = {};
      const body = new MockElement('BODY');
      body.classList.add('hardsub-fullscreen-active');
      (globalThis as any).document.body = body;
      (globalThis as any).document.fullscreenElement = null;
      (globalThis as any).document.addEventListener = (type: string, cb: (e: any) => void) => {
        docListeners[type] = docListeners[type] || [];
        docListeners[type].push(cb);
      };

      setActiveView('hardsub');
      setupSearchShortcuts();

      const slashEvent = { key: '/', ctrlKey: false, metaKey: false, altKey: false, target: null, preventDefault: vi.fn() };
      const ctrlFEvent = { key: 'f', ctrlKey: true, metaKey: false, altKey: false, target: null, preventDefault: vi.fn() };
      (docListeners['keydown'] || []).forEach(cb => {
        cb(slashEvent);
        cb(ctrlFEvent);
      });
      expect(searchInput.focus).not.toHaveBeenCalled();

      body.classList.remove('hardsub-fullscreen-active');
      (docListeners['keydown'] || []).forEach(cb => cb(slashEvent));
      expect(searchInput.focus).toHaveBeenCalledTimes(1);
    });

    it('focuses #translate-search-input on Ctrl+F or / in translate view only when enabled', () => {
      const searchInput = new MockElement('INPUT') as any;
      searchInput.id = 'translate-search-input';
      searchInput.offsetParent = {};
      searchInput.disabled = true;
      searchInput.focus = vi.fn();
      searchInput.select = vi.fn();
      domMap.set('translate-search-input', searchInput);

      const docListeners: Record<string, ((e: any) => void)[]> = {};
      (globalThis as any).document.addEventListener = (type: string, cb: (e: any) => void) => {
        docListeners[type] = docListeners[type] || [];
        docListeners[type].push(cb);
      };

      setActiveView('translate');
      setupSearchShortcuts();

      const slashEvent = { key: '/', ctrlKey: false, metaKey: false, altKey: false, target: null, preventDefault: vi.fn() };
      const ctrlFEvent = { key: 'f', ctrlKey: true, metaKey: false, altKey: false, target: null, preventDefault: vi.fn() };
      (docListeners['keydown'] || []).forEach(cb => {
        cb(slashEvent);
        cb(ctrlFEvent);
      });
      expect(searchInput.focus).not.toHaveBeenCalled();

      searchInput.disabled = false;
      (docListeners['keydown'] || []).forEach(cb => cb(ctrlFEvent));
      expect(searchInput.focus).toHaveBeenCalledTimes(1);
      expect(searchInput.select).toHaveBeenCalledTimes(1);

      // '/' also focuses when enabled and no modal is open
      (docListeners['keydown'] || []).forEach(cb => cb(slashEvent));
      expect(searchInput.focus).toHaveBeenCalledTimes(2);

      // Ctrl+F works on non-Latin keyboard layouts (e.g. Persian layout with e.code === 'KeyF')
      const persianCtrlFEvent = { key: 'ب', code: 'KeyF', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, target: null, preventDefault: vi.fn() };
      (docListeners['keydown'] || []).forEach(cb => cb(persianCtrlFEvent));
      expect(searchInput.focus).toHaveBeenCalledTimes(3);

      // Ignores Dvorak/Colemak ASCII key collisions (e.g. Ctrl+U on Dvorak where code === 'KeyF') and modified Ctrl+Shift+F / Ctrl+Alt+F / Ctrl+/
      const dvorakCtrlU = { key: 'u', code: 'KeyF', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, target: null, preventDefault: vi.fn() };
      const ctrlShiftF = { key: 'F', code: 'KeyF', ctrlKey: true, metaKey: false, altKey: false, shiftKey: true, target: null, preventDefault: vi.fn() };
      const ctrlAltF = { key: 'f', code: 'KeyF', ctrlKey: true, metaKey: false, altKey: true, shiftKey: false, target: null, preventDefault: vi.fn() };
      const ctrlSlash = { key: '/', code: 'Slash', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, target: null, preventDefault: vi.fn() };
      (docListeners['keydown'] || []).forEach(cb => {
        cb(dvorakCtrlU);
        cb(ctrlShiftF);
        cb(ctrlAltF);
        cb(ctrlSlash);
      });
      expect(searchInput.focus).toHaveBeenCalledTimes(3);

      // Does not steal focus when a modal is open
      const origQs = (globalThis as any).document.querySelector;
      (globalThis as any).document.querySelector = (sel: string) =>
        sel.includes('shortcuts-modal-overlay') ? new MockElement('DIV') : origQs(sel);
      (docListeners['keydown'] || []).forEach(cb => cb(ctrlFEvent));
      expect(searchInput.focus).toHaveBeenCalledTimes(3);
    });

    it('clears #transcript-search and #log-search on first Escape and blurs on second Escape', () => {
      const transcriptInput = new MockElement('INPUT') as any;
      transcriptInput.id = 'transcript-search';
      transcriptInput.value = 'hello';
      transcriptInput.blur = vi.fn();
      domMap.set('transcript-search', transcriptInput);

      const logInput = new MockElement('INPUT') as any;
      logInput.id = 'log-search';
      logInput.value = 'ffmpeg';
      logInput.blur = vi.fn();
      domMap.set('log-search', logInput);

      const hardsubInput = new MockElement('INPUT') as any;
      hardsubInput.id = 'hardsub-search-input';
      hardsubInput.value = 'cue';
      hardsubInput.blur = vi.fn();
      domMap.set('hardsub-search-input', hardsubInput);

      const mgrModelsInput = new MockElement('INPUT') as any;
      mgrModelsInput.id = 'mgr-models-search';
      mgrModelsInput.value = 'gpt';
      mgrModelsInput.blur = vi.fn();
      domMap.set('mgr-models-search', mgrModelsInput);

      (globalThis as any).document.addEventListener = vi.fn();
      const clearTranscriptMock = vi.fn(() => { transcriptInput.value = ''; });
      const clearLogMock = vi.fn(() => { logInput.value = ''; });
      const clearMgrModelsMock = vi.fn(() => { mgrModelsInput.value = ''; });
      (window as any).clearTranscriptSearch = clearTranscriptMock;
      (window as any).clearLogSearch = clearLogMock;
      (window as any).clearModelsSearch = clearMgrModelsMock;

      setupSearchShortcuts();

      // IME composing Escape does not clear or blur
      transcriptInput.dispatchEvent({ type: 'keydown', key: 'Escape', isComposing: true, preventDefault: vi.fn(), stopPropagation: vi.fn() });
      expect(clearTranscriptMock).not.toHaveBeenCalled();
      expect(transcriptInput.blur).not.toHaveBeenCalled();

      transcriptInput.dispatchEvent({ type: 'keydown', key: 'Escape', isComposing: false, preventDefault: vi.fn(), stopPropagation: vi.fn() });
      expect(clearTranscriptMock).toHaveBeenCalledTimes(1);
      expect(transcriptInput.blur).not.toHaveBeenCalled();
      transcriptInput.dispatchEvent({ type: 'keydown', key: 'Escape', isComposing: false, preventDefault: vi.fn(), stopPropagation: vi.fn() });
      expect(transcriptInput.blur).toHaveBeenCalledTimes(1);

      logInput.dispatchEvent({ type: 'keydown', key: 'Escape', isComposing: false, preventDefault: vi.fn(), stopPropagation: vi.fn() });
      expect(clearLogMock).toHaveBeenCalledTimes(1);
      expect(logInput.blur).not.toHaveBeenCalled();
      logInput.dispatchEvent({ type: 'keydown', key: 'Escape', isComposing: false, preventDefault: vi.fn(), stopPropagation: vi.fn() });
      expect(logInput.blur).toHaveBeenCalledTimes(1);

      // Fallback path without clear helper dispatches input event on #hardsub-search-input
      const inputEvents: any[] = [];
      hardsubInput.addEventListener('input', (ev: any) => inputEvents.push(ev));
      hardsubInput.dispatchEvent({ type: 'keydown', key: 'Escape', isComposing: false, preventDefault: vi.fn(), stopPropagation: vi.fn() });
      expect(hardsubInput.value).toBe('');
      expect(inputEvents).toHaveLength(1);
      expect(hardsubInput.blur).not.toHaveBeenCalled();
      hardsubInput.dispatchEvent({ type: 'keydown', key: 'Escape', isComposing: false, preventDefault: vi.fn(), stopPropagation: vi.fn() });
      expect(hardsubInput.blur).toHaveBeenCalledTimes(1);

      // #mgr-models-search uses clearModelsSearch on first Escape and blurs on second Escape
      mgrModelsInput.dispatchEvent({ type: 'keydown', key: 'Escape', isComposing: false, preventDefault: vi.fn(), stopPropagation: vi.fn() });
      expect(clearMgrModelsMock).toHaveBeenCalledTimes(1);
      expect(mgrModelsInput.blur).not.toHaveBeenCalled();
      mgrModelsInput.dispatchEvent({ type: 'keydown', key: 'Escape', isComposing: false, preventDefault: vi.fn(), stopPropagation: vi.fn() });
      expect(mgrModelsInput.blur).toHaveBeenCalledTimes(1);
    });
  });
});
