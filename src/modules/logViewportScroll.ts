// Scroll, Auto-Scroll Coalescing, and Jump-Pill State for the Activity Log Viewport
import { createViewportScrollController, prefersReducedMotion } from './viewportAutoScrollShared';

const BOTTOM_REENGAGE_THRESHOLD_PX = 8;

const attachedAutoScrollInputs = new WeakSet<object>();

let _redrawScrollRafId: number | null = null;
let _onAutoScrollReengaged: (() => void) | null = null;

function getAutoScrollInput(): HTMLInputElement | null {
  if (typeof document === 'undefined') return null;
  return document.getElementById('log-autoscroll') as HTMLInputElement | null;
}

const logScrollController = createViewportScrollController({
  viewportId: 'log-viewport',
  pillId: 'btn-logs-jump-bottom',
  bottomReengageThresholdPx: BOTTOM_REENGAGE_THRESHOLD_PX,
  isFollowing: () => getAutoScrollInput()?.checked ?? true,
  setFollowing: (following) => {
    const autoScrollEl = getAutoScrollInput();
    if (autoScrollEl) {
      autoScrollEl.checked = following;
    }
  },
  shouldShowJumpPill: (_viewport, distanceFromBottom, isScrollable) =>
    isScrollable && distanceFromBottom > 140,
  onBeforeScrollToBottom: () => {
    if (_onAutoScrollReengaged) {
      _onAutoScrollReengaged();
    }
  },
  onBottomReengaged: (viewport) => {
    if (_onAutoScrollReengaged) {
      _onAutoScrollReengaged();
      viewport.scrollTop = viewport.scrollHeight;
      logScrollController.syncLastScrollTop(viewport.scrollTop);
    }
  }
});

export function cancelPendingScrollRaf(): void {
  logScrollController.cancelPendingScrollRaf();
  if (typeof cancelAnimationFrame !== 'function') {
    _redrawScrollRafId = null;
    return;
  }
  if (_redrawScrollRafId !== null) {
    cancelAnimationFrame(_redrawScrollRafId);
    _redrawScrollRafId = null;
  }
}

export function cancelPendingAppendScroll(): void {
  logScrollController.cancelPendingAppendScroll();
}

export function cancelProgrammaticBottomScroll(): void {
  logScrollController.cancelProgrammaticBottomScroll();
}

export function resetLogScrollState(): void {
  cancelPendingScrollRaf();
  logScrollController.resetScrollState();
}

export function syncLastViewportScrollTop(scrollTop: number): void {
  logScrollController.syncLastScrollTop(scrollTop);
}

export function armRedrawProgrammaticBottomScroll(): void {
  logScrollController.armProgrammaticBottomScroll(100);
}

export function scheduleRedrawBottomScroll(viewport: HTMLElement): void {
  const commitBottomScroll = () => {
    _redrawScrollRafId = null;
    if (typeof document === 'undefined') {
      cancelProgrammaticBottomScroll();
      return;
    }
    viewport.scrollTop = viewport.scrollHeight;
    logScrollController.syncLastScrollTop(viewport.scrollTop);
    cancelProgrammaticBottomScroll();
    updateLogJumpPillVisibility();
  };
  if (typeof requestAnimationFrame === 'function') {
    _redrawScrollRafId = requestAnimationFrame(commitBottomScroll);
  } else {
    commitBottomScroll();
  }
}

export function scheduleAppendAutoScroll(viewport: HTMLElement): void {
  logScrollController.scheduleAppendAutoScroll(viewport);
}

export function updateLogJumpPillVisibility(): void {
  logScrollController.updateJumpPillVisibility();
}

export function scrollLogsToBottom(smooth = false): void {
  logScrollController.scrollToBottom(smooth);
}

export function scrollLogsToTop(smooth = false): void {
  if (typeof document === 'undefined') return;
  const viewport = document.getElementById('log-viewport');
  if (!viewport) return;
  cancelPendingAppendScroll();
  cancelPendingScrollRaf();
  cancelProgrammaticBottomScroll();

  const effectiveSmooth = smooth && !prefersReducedMotion() && typeof viewport.scrollTo === 'function';
  if (effectiveSmooth) {
    viewport.scrollTo({ top: 0, behavior: 'smooth' });
  } else {
    viewport.scrollTop = 0;
    logScrollController.syncLastScrollTop(viewport.scrollTop);
  }
  const autoScroll = getAutoScrollInput();
  if (autoScroll) {
    autoScroll.checked = false;
  }
  updateLogJumpPillVisibility();
}

export interface LogsScrollControlOptions {
  onAutoScrollReengaged?: () => void;
}

export function setupLogsControls(options?: LogsScrollControlOptions): void {
  if (options && typeof options.onAutoScrollReengaged === 'function') {
    _onAutoScrollReengaged = options.onAutoScrollReengaged;
  }
  if (typeof document === 'undefined') return;
  logScrollController.attachViewportListeners();

  const autoScrollEl = getAutoScrollInput();
  if (autoScrollEl && !attachedAutoScrollInputs.has(autoScrollEl)) {
    attachedAutoScrollInputs.add(autoScrollEl);
    autoScrollEl.addEventListener('change', () => {
      if (autoScrollEl.checked) {
        scrollLogsToBottom(true);
      } else {
        cancelPendingAppendScroll();
        cancelProgrammaticBottomScroll();
      }
    });
  }
}
