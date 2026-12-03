// Shared Auto-Follow, Coalesced Append Scroll, and Jump-Pill Controller for Scrollable Viewports

export const DEFAULT_APPEND_SCROLL_COALESCE_MS = 80;
export const DEFAULT_JUMP_PILL_THRESHOLD_PX = 140;
export const DEFAULT_SCROLL_UP_DISENGAGE_THRESHOLD_PX = 16;

const PROGRAMMATIC_SCROLL_LOCK_MS = 1200;
const PROGRAMMATIC_SCROLL_MAX_MS = 6000;

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

export type FollowChangeReason = 'wheel' | 'scroll' | 'key' | 'programmatic';

export interface ViewportScrollControllerConfig {
  viewportId: string;
  pillId: string;
  bottomReengageThresholdPx: number;
  appendCoalesceMs?: number;
  jumpPillThresholdPx?: number;
  scrollUpDisengageThresholdPx?: number;
  isFollowing: () => boolean;
  setFollowing: (following: boolean, reason: FollowChangeReason) => void;
  shouldShowJumpPill: (viewport: HTMLElement, distanceFromBottom: number, isScrollable: boolean) => boolean;
  shouldPauseAppendScroll?: (viewport: HTMLElement) => boolean;
  onBeforeScrollToBottom?: () => void;
  onBottomReengaged?: (viewport: HTMLElement) => void;
}

export interface ViewportScrollController {
  cancelPendingScrollRaf: () => void;
  cancelPendingAppendScroll: () => void;
  cancelProgrammaticBottomScroll: () => void;
  resetScrollState: () => void;
  syncLastScrollTop: (scrollTop: number) => void;
  armProgrammaticBottomScroll: (durationMs?: number, disengageIfIncomplete?: boolean) => void;
  isProgrammaticBottomScrollActive: () => boolean;
  updateJumpPillVisibility: () => void;
  scheduleAppendAutoScroll: (viewport: HTMLElement) => void;
  scrollToBottom: (smooth?: boolean) => void;
  attachViewportListeners: () => HTMLElement | null;
}

function isUpwardNavigationKey(e: KeyboardEvent): boolean {
  const key = e.key;
  if (key !== 'ArrowUp' && key !== 'PageUp' && key !== 'Home' && !(key === ' ' && e.shiftKey)) {
    return false;
  }
  const target = e.target as HTMLElement | null;
  if (target) {
    const isEditable =
      target.tagName === 'TEXTAREA' || target.tagName === 'INPUT' || Boolean(target.isContentEditable);
    if (isEditable && key !== 'PageUp') {
      return false;
    }
  }
  return true;
}

/**
 * Creates a reusable viewport auto-scroll controller with coalesced live-append scrolling,
 * upward-scroll / pointer / keyboard disengagement, smooth programmatic bottom scrolling,
 * and jump-to-bottom pill visibility management.
 */
export function createViewportScrollController(
  config: ViewportScrollControllerConfig
): ViewportScrollController {
  const appendCoalesceMs = config.appendCoalesceMs ?? DEFAULT_APPEND_SCROLL_COALESCE_MS;
  const jumpPillThresholdPx = config.jumpPillThresholdPx ?? DEFAULT_JUMP_PILL_THRESHOLD_PX;
  const scrollUpThresholdPx = config.scrollUpDisengageThresholdPx ?? DEFAULT_SCROLL_UP_DISENGAGE_THRESHOLD_PX;

  const attachedViewports = new WeakSet<object>();

  let lastViewportScrollTop = 0;
  let isProgrammaticBottomScroll = false;
  let userInteractedDuringProgrammaticScroll = false;
  let disengageIfIncompleteOnFinish = false;
  let programmaticBottomScrollTimer: ReturnType<typeof setTimeout> | null = null;
  let programmaticBottomScrollDurationMs = 100;
  let programmaticBottomScrollStartedAt = 0;
  let appendScrollDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  let scrollRafId: number | null = null;

  function getViewport(): HTMLElement | null {
    if (typeof document === 'undefined') return null;
    return document.getElementById(config.viewportId);
  }

  function cancelPendingScrollRaf(): void {
    if (typeof cancelAnimationFrame !== 'function') {
      scrollRafId = null;
      return;
    }
    if (scrollRafId !== null) {
      cancelAnimationFrame(scrollRafId);
      scrollRafId = null;
    }
  }

  function cancelPendingAppendScroll(): void {
    if (appendScrollDebounceTimer !== null) {
      clearTimeout(appendScrollDebounceTimer);
      appendScrollDebounceTimer = null;
    }
  }

  function cancelProgrammaticBottomScroll(): void {
    isProgrammaticBottomScroll = false;
    userInteractedDuringProgrammaticScroll = false;
    disengageIfIncompleteOnFinish = false;
    programmaticBottomScrollStartedAt = 0;
    if (programmaticBottomScrollTimer !== null) {
      clearTimeout(programmaticBottomScrollTimer);
      programmaticBottomScrollTimer = null;
    }
  }

  function syncLastScrollTop(scrollTop: number): void {
    lastViewportScrollTop = Math.max(0, scrollTop || 0);
  }

  function updateJumpPillVisibility(): void {
    if (typeof document === 'undefined') return;
    const viewport = document.getElementById(config.viewportId);
    const pill = document.getElementById(config.pillId);
    if (!viewport || !pill) return;

    const distanceFromBottom = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight;
    const isScrollable = viewport.scrollHeight > viewport.clientHeight + 60;

    if (config.shouldShowJumpPill(viewport, distanceFromBottom, isScrollable)) {
      pill.classList.add('visible');
    } else {
      pill.classList.remove('visible');
    }
  }

  function finishProgrammaticBottomScroll(viewport: HTMLElement): void {
    const interacted = userInteractedDuringProgrammaticScroll;
    const shouldDisengageIfIncomplete = disengageIfIncompleteOnFinish;
    syncLastScrollTop(viewport.scrollTop);
    cancelProgrammaticBottomScroll();

    const distanceFromBottom = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight;
    if (
      distanceFromBottom > jumpPillThresholdPx &&
      appendScrollDebounceTimer === null &&
      (shouldDisengageIfIncomplete || interacted || !config.isFollowing())
    ) {
      config.setFollowing(false, 'scroll');
    }
    updateJumpPillVisibility();
  }

  function scheduleProgrammaticBottomScrollTimer(durationMs: number): void {
    if (programmaticBottomScrollTimer !== null) {
      clearTimeout(programmaticBottomScrollTimer);
      programmaticBottomScrollTimer = null;
    }
    programmaticBottomScrollTimer = setTimeout(() => {
      programmaticBottomScrollTimer = null;
      const viewport = getViewport();
      if (viewport) {
        finishProgrammaticBottomScroll(viewport);
      } else {
        cancelProgrammaticBottomScroll();
      }
    }, durationMs);
  }

  function armProgrammaticBottomScroll(durationMs = 100, disengageIfIncomplete = false): void {
    cancelProgrammaticBottomScroll();
    isProgrammaticBottomScroll = true;
    disengageIfIncompleteOnFinish = disengageIfIncomplete;
    programmaticBottomScrollDurationMs = durationMs;
    programmaticBottomScrollStartedAt = Date.now();
    scheduleProgrammaticBottomScrollTimer(durationMs);
  }

  function extendProgrammaticBottomScrollWatchdog(): void {
    if (!isProgrammaticBottomScroll || userInteractedDuringProgrammaticScroll) return;
    const elapsed = Date.now() - programmaticBottomScrollStartedAt;
    const remainingCap = PROGRAMMATIC_SCROLL_MAX_MS - elapsed;
    if (remainingCap <= 0) return;
    scheduleProgrammaticBottomScrollTimer(Math.min(programmaticBottomScrollDurationMs, remainingCap));
  }

  function resetScrollState(): void {
    lastViewportScrollTop = 0;
    cancelPendingAppendScroll();
    cancelPendingScrollRaf();
    cancelProgrammaticBottomScroll();
  }

  function scheduleAppendAutoScroll(viewport: HTMLElement): void {
    if (!config.isFollowing() || config.shouldPauseAppendScroll?.(viewport)) {
      updateJumpPillVisibility();
      return;
    }
    // Coalesce rapid bursts without resetting the timer so live streaming stays pinned to bottom
    if (appendScrollDebounceTimer !== null) return;
    appendScrollDebounceTimer = setTimeout(() => {
      appendScrollDebounceTimer = null;
      if (typeof document === 'undefined') return;
      if (!config.isFollowing() || config.shouldPauseAppendScroll?.(viewport)) {
        updateJumpPillVisibility();
        return;
      }
      viewport.scrollTop = viewport.scrollHeight;
      syncLastScrollTop(viewport.scrollTop);
      updateJumpPillVisibility();
    }, appendCoalesceMs);
  }

  function scrollToBottom(smooth = false): void {
    const viewport = getViewport();
    if (!viewport) return;
    cancelPendingAppendScroll();
    cancelPendingScrollRaf();

    config.onBeforeScrollToBottom?.();
    config.setFollowing(true, 'programmatic');

    const pill = document.getElementById(config.pillId);
    if (pill) {
      pill.classList.remove('visible');
    }

    const distanceFromBottom = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight;
    const isScrollable = viewport.scrollHeight > viewport.clientHeight + 2;
    const effectiveSmooth =
      smooth &&
      isScrollable &&
      distanceFromBottom > 2 &&
      !prefersReducedMotion() &&
      typeof viewport.scrollTo === 'function';

    cancelProgrammaticBottomScroll();
    if (effectiveSmooth) {
      armProgrammaticBottomScroll(PROGRAMMATIC_SCROLL_LOCK_MS, true);
      viewport.scrollTo({ top: viewport.scrollHeight, behavior: 'smooth' });
    } else {
      viewport.scrollTop = viewport.scrollHeight;
      syncLastScrollTop(viewport.scrollTop);
      updateJumpPillVisibility();
    }
  }

  function attachViewportListeners(): HTMLElement | null {
    const viewport = getViewport();
    if (!viewport || attachedViewports.has(viewport)) {
      return viewport;
    }
    attachedViewports.add(viewport);
    syncLastScrollTop(viewport.scrollTop);

    if (typeof viewport.addEventListener !== 'function') {
      return viewport;
    }

    viewport.addEventListener(
      'wheel',
      (e: WheelEvent) => {
        if (e.deltaY < 0 && viewport.scrollHeight > viewport.clientHeight) {
          cancelPendingAppendScroll();
          cancelProgrammaticBottomScroll();
          config.setFollowing(false, 'wheel');
          updateJumpPillVisibility();
        }
      },
      { passive: true }
    );

    viewport.addEventListener(
      'pointerdown',
      () => {
        if (isProgrammaticBottomScroll) {
          userInteractedDuringProgrammaticScroll = true;
        }
      },
      { passive: true }
    );

    viewport.addEventListener(
      'keydown',
      (e: KeyboardEvent) => {
        if (viewport.scrollHeight <= viewport.clientHeight || !isUpwardNavigationKey(e)) {
          return;
        }
        if (isProgrammaticBottomScroll) {
          cancelProgrammaticBottomScroll();
        }
        cancelPendingAppendScroll();
        const distanceFromBottom = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight;
        if (distanceFromBottom > scrollUpThresholdPx || e.key === 'Home' || e.key === 'PageUp') {
          config.setFollowing(false, 'key');
          updateJumpPillVisibility();
        }
      },
      { passive: true }
    );

    viewport.addEventListener(
      'scroll',
      () => {
        const immediateDistance = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight;
        const immediateScrolledUp = viewport.scrollTop < lastViewportScrollTop;

        if (immediateScrolledUp && immediateDistance > scrollUpThresholdPx) {
          if (isProgrammaticBottomScroll) {
            cancelProgrammaticBottomScroll();
          }
          cancelPendingAppendScroll();
          config.setFollowing(false, 'scroll');
        }

        if (scrollRafId !== null || typeof requestAnimationFrame !== 'function') return;
        scrollRafId = requestAnimationFrame(() => {
          scrollRafId = null;
          if (typeof document === 'undefined') return;

          const currentScrollTop = viewport.scrollTop;
          const scrolledDown = currentScrollTop > lastViewportScrollTop;
          const scrolledUp = currentScrollTop < lastViewportScrollTop;
          syncLastScrollTop(currentScrollTop);

          const distanceFromBottom = viewport.scrollHeight - currentScrollTop - viewport.clientHeight;
          const isScrollable = viewport.scrollHeight > viewport.clientHeight + 2;

          if (isProgrammaticBottomScroll && distanceFromBottom <= 2) {
            cancelProgrammaticBottomScroll();
          } else if (
            isProgrammaticBottomScroll &&
            scrolledUp &&
            distanceFromBottom > scrollUpThresholdPx
          ) {
            cancelProgrammaticBottomScroll();
            config.setFollowing(false, 'scroll');
          } else if (isProgrammaticBottomScroll && scrolledDown) {
            extendProgrammaticBottomScrollWatchdog();
          } else if (
            !isProgrammaticBottomScroll &&
            ((distanceFromBottom > jumpPillThresholdPx && appendScrollDebounceTimer === null && !scrolledDown) ||
              (scrolledUp && distanceFromBottom > scrollUpThresholdPx))
          ) {
            config.setFollowing(false, 'scroll');
          } else if (
            !isProgrammaticBottomScroll &&
            isScrollable &&
            scrolledDown &&
            distanceFromBottom <= config.bottomReengageThresholdPx
          ) {
            if (!config.isFollowing()) {
              config.setFollowing(true, 'scroll');
              config.onBottomReengaged?.(viewport);
            }
          }

          if (!isProgrammaticBottomScroll) {
            updateJumpPillVisibility();
          }
        });
      },
      { passive: true }
    );

    viewport.addEventListener(
      'scrollend',
      () => {
        if (isProgrammaticBottomScroll) {
          finishProgrammaticBottomScroll(viewport);
        }
      },
      { passive: true }
    );

    return viewport;
  }

  return {
    cancelPendingScrollRaf,
    cancelPendingAppendScroll,
    cancelProgrammaticBottomScroll,
    resetScrollState,
    syncLastScrollTop,
    armProgrammaticBottomScroll,
    isProgrammaticBottomScrollActive: () => isProgrammaticBottomScroll,
    updateJumpPillVisibility,
    scheduleAppendAutoScroll,
    scrollToBottom,
    attachViewportListeners
  };
}
