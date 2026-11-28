import { t, APP_NAME, applyTextDirection, cancelScrambleForElement } from '../i18n/index';
import { customSelectsMap } from './customSelect';
import { logsController } from './logsController';
import { modelHub } from './modelHub';
import { transcriptViewer } from './transcriptViewer';
import { batchProcessor } from './batchProcessor';
import { getSelectedMediaFile } from './transcribePipeline';

declare global {
  interface Window {
    activeView?: string;
    hardsubController?: any;
    translationStudioController?: any;
    getCurrentSourceMediaFile?: () => string | null;
    onTranscribeViewActivated?: () => void;
    wakeCompanionPlayerSurface?: () => void;
    unloadCompanionPlayer?: () => void;
    getActiveMediaInfo?: () => unknown;
    highlightActiveTranscriptSegment?: (currentSec: number, forcedLineId?: number) => void;
  }
}

let activeView = 'transcribe';
let isCurrentlyCollapsed: boolean | null = null;

export function getActiveView(): string {
  return activeView;
}

export function setActiveView(view: string): void {
  activeView = view;
  if (typeof window !== 'undefined') {
    window.activeView = view;
  }
}

/**
 * Returns the currently authoritative media file across batch or single-mode
 */
export function getCurrentSourceMediaFile(): string | null {
  if (
    batchProcessor.getIsBatchMode() &&
    batchProcessor.getActiveViewerIndex() >= 0 &&
    batchProcessor.getItems()[batchProcessor.getActiveViewerIndex()]
  ) {
    return batchProcessor.getItems()[batchProcessor.getActiveViewerIndex()].path;
  }
  const batchFiles = batchProcessor.getSelectedFiles();
  const singleMedia = getSelectedMediaFile();
  const fallbackSettings = typeof window !== 'undefined' ? (window as any).settingsState?.inputFile : null;
  return singleMedia || (batchFiles && batchFiles.length > 0 ? batchFiles[0] : null) || fallbackSettings || null;
}

if (typeof window !== 'undefined') {
  window.getCurrentSourceMediaFile = getCurrentSourceMediaFile;
}

/**
 * Switch Active View Panel and update navigation state & accessibility
 */
export function switchView(viewName: string): void {
  setActiveView(viewName);

  // Pause companion player when navigating away from transcribe view
  if (viewName !== 'transcribe') {
    const win = typeof window !== 'undefined' ? (window as any) : null;
    if (win && typeof win.pauseCompanionPlayer === 'function') {
      try {
        win.pauseCompanionPlayer();
      } catch (_) {}
    }
  }

  // Close any open custom dropdowns cleanly via their lifecycle method
  if (customSelectsMap) {
    customSelectsMap.forEach(cs => {
      if (cs && cs.isOpen && typeof cs.close === 'function') {
        cs.close();
      }
    });
  }

  // Update nav link active states and accessibility (never mutate frozen theme-wipe clone)
  const navItems = document.querySelectorAll('.nav-item');
  navItems.forEach(item => {
    if (typeof item.closest === 'function' && item.closest('#theme-wipe-overlay')) return;
    const isTarget = (item as HTMLElement).dataset.view === viewName;
    if (isTarget) {
      item.classList.add('active');
      item.setAttribute('aria-selected', 'true');
      item.setAttribute('tabindex', '0');
    } else {
      item.classList.remove('active');
      item.setAttribute('aria-selected', 'false');
      item.setAttribute('tabindex', '-1');
    }
  });

  // Update view panel active states (never mutate frozen theme-wipe clone)
  const panels = document.querySelectorAll('.view-panel');
  panels.forEach(panel => {
    if (typeof panel.closest === 'function' && panel.closest('#theme-wipe-overlay')) return;
    panel.classList.remove('active');
  });

  const targetPanel = document.getElementById(`panel-${viewName}`);
  if (targetPanel) {
    targetPanel.classList.add('active');
    if (viewName === 'transcribe') {
      requestAnimationFrame(() => {
        if (typeof (transcriptViewer as any).flushPendingLanguageRefresh === 'function') {
          (transcriptViewer as any).flushPendingLanguageRefresh();
        }
        const viewport = document.getElementById('transcript-viewport');
        if (viewport) {
          viewport.querySelectorAll('.transcript-text-input').forEach(el => {
            transcriptViewer.autoResize(el as HTMLElement);
          });
        }
        const win = typeof window !== 'undefined' ? (window as any) : null;
        if (win && typeof win.onTranscribeViewActivated === 'function') {
          try {
            win.onTranscribeViewActivated();
          } catch (_) {}
        }
      });
    } else if (viewName === 'logs') {
      requestAnimationFrame(() => {
        const viewport = document.getElementById('log-viewport');
        const autoScroll = document.getElementById('log-autoscroll') as HTMLInputElement | null;
        if (viewport && (!autoScroll || autoScroll.checked)) {
          logsController.scrollToBottom(false);
        } else {
          logsController.updateLogJumpPillVisibility();
        }
      });
    }
  }

  // Authoritative hardsub page state management
  if (typeof window !== 'undefined' && window.hardsubController && typeof window.hardsubController.setPageActive === 'function') {
    window.hardsubController.setPageActive(viewName === 'hardsub');
  }

  // Update Header Title with transition (detach any active language scramble so stale title never overwrites it)
  const localizedViewTitle = t(`nav.${viewName}`) || APP_NAME;
  const titleEl = document.getElementById('current-view-title');
  if (titleEl) {
    cancelScrambleForElement(titleEl);
    titleEl.style.opacity = '0.7';
    titleEl.textContent = localizedViewTitle;
    requestAnimationFrame(() => {
      titleEl.style.opacity = '1';
    });
  }

  if (viewName === 'models') {
    modelHub.loadStatuses(true);
  }

  if (viewName === 'translate') {
    if (typeof window !== 'undefined' && window.translationStudioController) {
      window.translationStudioController.syncFromGlobalSettings();
      window.translationStudioController.refreshLocalization();
    }
  } else if (viewName === 'settings') {
    const win = typeof window !== 'undefined' ? (window as any) : null;
    if (win && typeof win.syncTranslationSettingsViewIfVisible === 'function') {
      win.syncTranslationSettingsViewIfVisible();
    }
  }
}

if (typeof window !== 'undefined') {
  window.switchView = switchView;
}

/**
 * Dynamically updates text direction (ltr vs rtl) of an input/textarea
 * based on its text content, independent of the overall app UI language.
 */
export function applyDynamicDirection(el: HTMLElement, defaultDir: 'ltr' | 'rtl' | null = null): void {
  applyTextDirection(el, defaultDir);
}

if (typeof window !== 'undefined') {
  window.applyDynamicDirection = applyDynamicDirection;
}

/**
 * Setup responsive sidebar collapse via matchMedia + class toggle
 */
export function setupResponsiveMenuFadeIn(): void {
  if (typeof window === 'undefined' || !window.matchMedia) return;

  const sidebarMql = window.matchMedia('(max-width: 960px)');

  const handler = (e: MediaQueryList | MediaQueryListEvent) => {
    const tablists = document.querySelectorAll('.settings-categories[role="tablist"]');
    tablists.forEach(tl => {
      tl.setAttribute('aria-orientation', e.matches ? 'horizontal' : 'vertical');
    });

    const sidebar = document.querySelector('sidebar');
    if (!sidebar) return;

    if (e.matches) {
      if (isCurrentlyCollapsed === true) return;
      isCurrentlyCollapsed = true;
      sidebar.classList.add('sidebar-collapsed');
    } else {
      if (isCurrentlyCollapsed === false) return;
      isCurrentlyCollapsed = false;
      sidebar.classList.remove('sidebar-collapsed');
    }
  };

  if (sidebarMql.addEventListener) {
    sidebarMql.addEventListener('change', handler);
  } else if ((sidebarMql as any).addListener) {
    (sidebarMql as any).addListener(handler);
  }

  handler(sidebarMql);
}

/**
 * Horizontal mouse-wheel scroll on tab bars for narrow windows
 */
export function setupHorizontalTabScroll(): void {
  const scrollWheel = (e: WheelEvent) => {
    const container = e.currentTarget as HTMLElement;
    const maxScroll = container.scrollWidth - container.clientWidth;
    if (maxScroll > 0) {
      const isRtl = typeof document !== 'undefined' && document.documentElement?.getAttribute('dir') === 'rtl';
      const step = e.deltaY ? (isRtl ? -e.deltaY : e.deltaY) : e.deltaX;
      container.scrollLeft += step;
      e.preventDefault();
    }
  };

  const containers = document.querySelectorAll('.settings-categories, .compact-outputs');
  containers.forEach(el => {
    el.addEventListener('wheel', scrollWheel as EventListener, { passive: false });
  });
}

/**
 * Vertical tablist keyboard navigation (WAI-ARIA Roving Tabindex, automatic activation)
 */
function setupTablistKeyboardNavigation(
  selector: string,
  orientation: 'vertical' | 'horizontal'
): void {
  const items = Array.from(document.querySelectorAll(selector)) as HTMLElement[];
  if (!items.length) return;

  const getScopedItems = (item: HTMLElement): HTMLElement[] => {
    if (typeof item.closest === 'function') {
      const groupRoot = item.closest('[role="tablist"], .settings-categories, nav');
      if (groupRoot) {
        const scoped = items.filter(candidate => candidate.closest('[role="tablist"], .settings-categories, nav') === groupRoot);
        if (scoped.length > 0) return scoped;
      }
    }
    return items;
  };

  const getTargetIndex = (e: KeyboardEvent, item: HTMLElement, groupItems: HTMLElement[]): number => {
    const idx = groupItems.indexOf(item);
    if (idx < 0) return -1;

    if (e.key === 'Home') return 0;
    if (e.key === 'End') return groupItems.length - 1;

    const isResponsiveHorizontal = orientation === 'vertical'
      && typeof item.closest === 'function'
      && Boolean(item.closest('.settings-categories'))
      && typeof window !== 'undefined'
      && typeof window.matchMedia === 'function'
      && window.matchMedia('(max-width: 960px)').matches;
    const effectiveOrientation = isResponsiveHorizontal ? 'horizontal' : orientation;

    if (effectiveOrientation === 'vertical') {
      if (e.key === 'ArrowDown') return (idx + 1) % groupItems.length;
      if (e.key === 'ArrowUp') return (idx - 1 + groupItems.length) % groupItems.length;
      return -1;
    }

    const isRtl = typeof document !== 'undefined' && document.documentElement?.getAttribute('dir') === 'rtl';
    const nextKey = isRtl ? 'ArrowLeft' : 'ArrowRight';
    const prevKey = isRtl ? 'ArrowRight' : 'ArrowLeft';
    if (e.key === nextKey) return (idx + 1) % groupItems.length;
    if (e.key === prevKey) return (idx - 1 + groupItems.length) % groupItems.length;
    return -1;
  };

  items.forEach(item => {
    if ((item as any)._hasTabKeyNav) return;
    (item as any)._hasTabKeyNav = true;
    item.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        item.click();
        return;
      }

      const groupItems = getScopedItems(item);
      const targetIndex = getTargetIndex(e, item, groupItems);
      if (targetIndex >= 0 && groupItems[targetIndex]) {
        e.preventDefault();
        groupItems[targetIndex].focus();
        groupItems[targetIndex].click();
      }
    });
  });
}

export function setupVerticalTabKeyboardNavigation(): void {
  setupTablistKeyboardNavigation('.nav-item', 'vertical');
  setupTablistKeyboardNavigation('.settings-cat-btn', 'vertical');
  setupTablistKeyboardNavigation('.provider-tab-btn', 'horizontal');
}

/**
 * Global search shortcuts (Escape clears search, '/' or Ctrl+F focuses search in active view)
 */
export function setupSearchShortcuts(): void {
  const settingsSearchInput = document.getElementById('settings-search-input') as (HTMLInputElement & { _hasSearchEscListener?: boolean }) | null;
  if (settingsSearchInput && !settingsSearchInput._hasSearchEscListener) {
    settingsSearchInput._hasSearchEscListener = true;
    settingsSearchInput.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (typeof window !== 'undefined' && typeof (window as any).clearSettingsSearch === 'function') {
          (window as any).clearSettingsSearch();
        }
      }
    });
  }

  const modelSearchInput = document.getElementById('model-search') as (HTMLInputElement & { _hasSearchEscListener?: boolean }) | null;
  if (modelSearchInput && !modelSearchInput._hasSearchEscListener) {
    modelSearchInput._hasSearchEscListener = true;
    modelSearchInput.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (modelSearchInput.value) {
          e.preventDefault();
          if (typeof window !== 'undefined' && typeof (window as any).clearModelSearch === 'function') {
            (window as any).clearModelSearch();
          }
        } else {
          modelSearchInput.blur();
        }
      }
    });
  }

  const hardsubSearchInput = document.getElementById('hardsub-search-input') as (HTMLInputElement & { _hasSearchEscListener?: boolean }) | null;
  if (hardsubSearchInput && !hardsubSearchInput._hasSearchEscListener) {
    hardsubSearchInput._hasSearchEscListener = true;
    hardsubSearchInput.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (hardsubSearchInput.value) {
          e.preventDefault();
          hardsubSearchInput.value = '';
          hardsubSearchInput.dispatchEvent(new Event('input', { bubbles: true }));
        }
        hardsubSearchInput.blur();
      }
    });
  }

  const logSearchInput = document.getElementById('log-search') as (HTMLInputElement & { _hasSearchEscListener?: boolean }) | null;
  if (logSearchInput && !logSearchInput._hasSearchEscListener) {
    logSearchInput._hasSearchEscListener = true;
    logSearchInput.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (logSearchInput.value) {
          e.preventDefault();
          logSearchInput.value = '';
          logSearchInput.dispatchEvent(new Event('input', { bubbles: true }));
        }
        logSearchInput.blur();
      }
    });
  }

  document.addEventListener('keydown', (e: KeyboardEvent) => {
    const target = e.target as HTMLElement | null;
    const isEditing = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);

    if ((e.key === '?' || e.key === '؟') && !isEditing && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const shortcutsOverlay = document.getElementById('shortcuts-modal-overlay');
      if (shortcutsOverlay && (shortcutsOverlay.classList.contains('show') || shortcutsOverlay.style.display === 'flex')) {
        if (typeof (window as any).closeShortcutsModal === 'function') {
          e.preventDefault();
          (window as any).closeShortcutsModal();
          return;
        }
      } else {
        const isOtherModalOpen = Boolean(document.querySelector('.modal-overlay.show'));
        if (!isOtherModalOpen && typeof (window as any).openShortcutsModal === 'function') {
          e.preventDefault();
          (window as any).openShortcutsModal();
          return;
        }
      }
    }

    const keyLower = (e.key || '').toLowerCase();
    const isFindShortcut =
      (e.ctrlKey || e.metaKey) &&
      !e.altKey &&
      !e.shiftKey &&
      (keyLower === 'f' || (e.code === 'KeyF' && !/^[a-z]$/i.test(e.key || '')));
    if ((e.key === '/' && !isEditing && !e.ctrlKey && !e.metaKey && !e.altKey) || isFindShortcut) {
      if (activeView === 'settings') {
        const input = document.getElementById('settings-search-input') as HTMLInputElement | null;
        if (input) {
          e.preventDefault();
          input.focus();
          input.select();
        }
      } else if (activeView === 'models') {
        const input = document.getElementById('model-search') as HTMLInputElement | null;
        if (input) {
          e.preventDefault();
          input.focus();
          input.select();
        }
      } else if (activeView === 'transcribe') {
        const input = document.getElementById('transcript-search') as HTMLInputElement | null;
        if (input && input.offsetParent !== null) {
          e.preventDefault();
          input.focus();
          input.select();
        }
      } else if (activeView === 'translate') {
        const hasOpenModal = Boolean(
          document.querySelector?.('.modal-overlay.show, #app-modal-overlay:not([style*="display: none"]), #shortcuts-modal-overlay.show')
        );
        const input = document.getElementById('translate-search-input') as HTMLInputElement | null;
        if (!hasOpenModal && input && !input.disabled && input.offsetParent !== null) {
          e.preventDefault();
          input.focus();
          input.select();
        }
      } else if (activeView === 'hardsub') {
        const isHardsubFullscreen = Boolean(
          document.body?.classList?.contains('hardsub-fullscreen-active') || document.fullscreenElement
        );
        const input = document.getElementById('hardsub-search-input') as HTMLInputElement | null;
        if (!isHardsubFullscreen && input && input.offsetParent !== null) {
          e.preventDefault();
          input.focus();
          input.select();
        }
      } else if (activeView === 'logs') {
        const input = document.getElementById('log-search') as HTMLInputElement | null;
        if (input && input.offsetParent !== null) {
          e.preventDefault();
          input.focus();
          input.select();
        }
      }
    }
  });
}

/**
 * Re-evaluates content-based direction on prompt and search inputs across the app
 */
export function refreshDynamicDirectionInputs(): void {
  const promptInput = document.getElementById('opt-prompt') as HTMLElement | null;
  if (promptInput) {
    applyDynamicDirection(promptInput);
  }

  const appSearchIds = [
    'settings-search-input',
    'mgr-models-search',
    'model-search',
    'transcript-search',
    'translate-search-input',
    'log-search',
    'hardsub-search-input'
  ];

  appSearchIds.forEach(id => {
    const input = document.getElementById(id) as HTMLElement | null;
    if (input) {
      applyDynamicDirection(input);
    }
  });
}

/**
 * Attach dynamic content direction listeners to inputs & search bars across the app
 */
export function setupDynamicDirectionInputs(): void {
  refreshDynamicDirectionInputs();

  const promptInput = document.getElementById('opt-prompt') as ((HTMLInputElement | HTMLTextAreaElement) & { _hasDynamicDirListener?: boolean }) | null;
  if (promptInput && !promptInput._hasDynamicDirListener) {
    promptInput._hasDynamicDirListener = true;
    promptInput.addEventListener('input', () => applyDynamicDirection(promptInput));
  }

  const appSearchIds = [
    'settings-search-input',
    'mgr-models-search',
    'model-search',
    'transcript-search',
    'translate-search-input',
    'log-search',
    'hardsub-search-input'
  ];

  appSearchIds.forEach(id => {
    const input = document.getElementById(id) as (HTMLInputElement & { _hasDynamicDirListener?: boolean }) | null;
    if (input && !input._hasDynamicDirListener) {
      input._hasDynamicDirListener = true;
      input.addEventListener('input', () => applyDynamicDirection(input));
    }
  });
}
