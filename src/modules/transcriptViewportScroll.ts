// Smart Auto-Follow Scroll and Jump-to-Bottom Pill State for the Live Transcript Viewport
const APPEND_SCROLL_COALESCE_MS = 80;
const JUMP_PILL_THRESHOLD_PX = 140;
const SCROLL_UP_DISENGAGE_THRESHOLD_PX = 16;
const BOTTOM_REENGAGE_THRESHOLD_PX = 16;

const attachedScrollViewports = new WeakSet<object>();

let _autoFollow = true;
let _userDetachedDuringLive = false;
let _isLiveStreaming = false;
let _lastViewportScrollTop = 0;
let _isProgrammaticBottomScroll = false;
let _programmaticBottomScrollTimer: ReturnType<typeof setTimeout> | null = null;
let _appendScrollDebounceTimer: ReturnType<typeof setTimeout> | null = null;
let _scrollRafId: number | null = null;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

export function cancelPendingTranscriptScrollRaf(): void {
  if (typeof cancelAnimationFrame !== 'function') {
    _scrollRafId = null;
    return;
  }
  if (_scrollRafId !== null) {
    cancelAnimationFrame(_scrollRafId);
    _scrollRafId = null;
  }
}

export function cancelPendingTranscriptAppendScroll(): void {
  if (_appendScrollDebounceTimer !== null) {
    clearTimeout(_appendScrollDebounceTimer);
    _appendScrollDebounceTimer = null;
  }
}

export function cancelTranscriptProgrammaticBottomScroll(): void {
  _isProgrammaticBottomScroll = false;
  if (_programmaticBottomScrollTimer !== null) {
    clearTimeout(_programmaticBottomScrollTimer);
    _programmaticBottomScrollTimer = null;
  }
}

export function resetTranscriptScrollState(autoFollow = true): void {
  _autoFollow = autoFollow;
  _userDetachedDuringLive = !autoFollow;
  _lastViewportScrollTop = 0;
  cancelPendingTranscriptAppendScroll();
  cancelPendingTranscriptScrollRaf();
  cancelTranscriptProgrammaticBottomScroll();
  updateTranscriptJumpPillVisibility();
}

export function syncLastTranscriptScrollTop(scrollTop: number): void {
  _lastViewportScrollTop = Math.max(0, scrollTop || 0);
}

export function setTranscriptLiveStreaming(active: boolean): void {
  _isLiveStreaming = active;
  if (!active) {
    cancelPendingTranscriptAppendScroll();
  }
  updateTranscriptJumpPillVisibility();
}

export function isTranscriptLiveStreaming(): boolean {
  return _isLiveStreaming;
}

export function isTranscriptAutoFollowActive(): boolean {
  return _autoFollow;
}

export function hasUserDetachedFromTranscriptFollow(): boolean {
  return _userDetachedDuringLive || !_autoFollow;
}

function isUserEditingOrSelectingInViewport(viewport: HTMLElement): boolean {
  if (typeof document !== 'undefined') {
    const activeEl = document.activeElement as HTMLElement | null;
    if (activeEl) {
      const isInputTag = activeEl.tagName === 'TEXTAREA' || activeEl.tagName === 'INPUT' || activeEl.isContentEditable;
      const inViewport =
        (typeof viewport.contains === 'function' && viewport.contains(activeEl)) ||
        Boolean(activeEl.classList?.contains?.('transcript-text-input')) ||
        Boolean(activeEl.classList?.contains?.('transcript-word'));
      if (inViewport && (isInputTag || activeEl.classList?.contains?.('transcript-word'))) {
        return true;
      }
    }
  }

  if (typeof window !== 'undefined' && typeof window.getSelection === 'function') {
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) {
      if (typeof viewport.contains === 'function' && sel.anchorNode) {
        if (viewport.contains(sel.anchorNode)) {
          return true;
        }
      } else {
        return true;
      }
    }
  }

  return false;
}

export function updateTranscriptJumpPillVisibility(): void {
  if (typeof document === 'undefined') return;
  const viewport = document.getElementById('transcript-viewport');
  const pill = document.getElementById('btn-transcript-jump-bottom');
  if (!viewport || !pill) return;

  const distanceFromBottom = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight;
  const isScrollable = viewport.scrollHeight > viewport.clientHeight + 60;
  const isDetachedOrEditing = !_autoFollow || isUserEditingOrSelectingInViewport(viewport);

  if (_isLiveStreaming && isScrollable && isDetachedOrEditing && distanceFromBottom > JUMP_PILL_THRESHOLD_PX) {
    pill.classList.add('visible');
  } else {
    pill.classList.remove('visible');
  }
}

export function scheduleTranscriptAppendAutoScroll(viewport: HTMLElement): void {
  if (!_autoFollow || isUserEditingOrSelectingInViewport(viewport)) {
    updateTranscriptJumpPillVisibility();
    return;
  }
  // Coalesce rapid segment bursts without resetting the timer so live streaming stays pinned cleanly
  if (_appendScrollDebounceTimer !== null) return;
  _appendScrollDebounceTimer = setTimeout(() => {
    _appendScrollDebounceTimer = null;
    if (typeof document === 'undefined') return;
    if (!_autoFollow || isUserEditingOrSelectingInViewport(viewport)) {
      updateTranscriptJumpPillVisibility();
      return;
    }
    viewport.scrollTop = viewport.scrollHeight;
    _lastViewportScrollTop = viewport.scrollTop;
    updateTranscriptJumpPillVisibility();
  }, APPEND_SCROLL_COALESCE_MS);
}

export function scrollTranscriptToBottom(smooth = false): void {
  if (typeof document === 'undefined') return;
  const viewport = document.getElementById('transcript-viewport');
  if (!viewport) return;
  cancelPendingTranscriptAppendScroll();
  cancelPendingTranscriptScrollRaf();

  _autoFollow = true;
  _userDetachedDuringLive = false;

  const pill = document.getElementById('btn-transcript-jump-bottom');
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

  cancelTranscriptProgrammaticBottomScroll();
  if (effectiveSmooth) {
    _isProgrammaticBottomScroll = true;
    _programmaticBottomScrollTimer = setTimeout(() => {
      _isProgrammaticBottomScroll = false;
      _programmaticBottomScrollTimer = null;
      _lastViewportScrollTop = viewport.scrollTop;
      updateTranscriptJumpPillVisibility();
    }, 1200);
    viewport.scrollTo({ top: viewport.scrollHeight, behavior: 'smooth' });
  } else {
    viewport.scrollTop = viewport.scrollHeight;
    _lastViewportScrollTop = viewport.scrollTop;
    updateTranscriptJumpPillVisibility();
  }
}

function attachTranscriptViewportListeners(viewport: HTMLElement): void {
  attachedScrollViewports.add(viewport);
  _lastViewportScrollTop = viewport.scrollTop || 0;

  if (typeof viewport.addEventListener !== 'function') return;

  viewport.addEventListener('wheel', (e: WheelEvent) => {
    if (e.deltaY < 0 && viewport.scrollHeight > viewport.clientHeight) {
      cancelPendingTranscriptAppendScroll();
      cancelTranscriptProgrammaticBottomScroll();
      _autoFollow = false;
      _userDetachedDuringLive = true;
      updateTranscriptJumpPillVisibility();
    }
  }, { passive: true });

  viewport.addEventListener('scroll', () => {
    const immediateDistance = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight;
    const immediateScrolledUp = viewport.scrollTop < _lastViewportScrollTop;

    if (
      !_isProgrammaticBottomScroll &&
      immediateScrolledUp &&
      immediateDistance > SCROLL_UP_DISENGAGE_THRESHOLD_PX
    ) {
      cancelPendingTranscriptAppendScroll();
      _autoFollow = false;
      _userDetachedDuringLive = true;
    }

    if (_scrollRafId !== null || typeof requestAnimationFrame !== 'function') return;
    _scrollRafId = requestAnimationFrame(() => {
      _scrollRafId = null;
      if (typeof document === 'undefined') return;
      const currentScrollTop = viewport.scrollTop;
      const scrolledDown = currentScrollTop > _lastViewportScrollTop;
      const scrolledUp = currentScrollTop < _lastViewportScrollTop;
      _lastViewportScrollTop = currentScrollTop;

      const distanceFromBottom = viewport.scrollHeight - currentScrollTop - viewport.clientHeight;
      const isScrollable = viewport.scrollHeight > viewport.clientHeight + 2;

      if (_isProgrammaticBottomScroll && distanceFromBottom <= 2) {
        cancelTranscriptProgrammaticBottomScroll();
      } else if (
        !_isProgrammaticBottomScroll &&
        ((distanceFromBottom > JUMP_PILL_THRESHOLD_PX && _appendScrollDebounceTimer === null) ||
          (scrolledUp && distanceFromBottom > SCROLL_UP_DISENGAGE_THRESHOLD_PX))
      ) {
        _autoFollow = false;
        _userDetachedDuringLive = true;
      } else if (
        !_isProgrammaticBottomScroll &&
        isScrollable &&
        scrolledDown &&
        distanceFromBottom <= BOTTOM_REENGAGE_THRESHOLD_PX
      ) {
        _autoFollow = true;
        _userDetachedDuringLive = false;
      }

      if (!_isProgrammaticBottomScroll) {
        updateTranscriptJumpPillVisibility();
      }
    });
  }, { passive: true });

  viewport.addEventListener('scrollend', () => {
    if (_isProgrammaticBottomScroll) {
      _lastViewportScrollTop = viewport.scrollTop;
      cancelTranscriptProgrammaticBottomScroll();
      updateTranscriptJumpPillVisibility();
    }
  }, { passive: true });
}

export function setupTranscriptScrollControls(): void {
  if (typeof document === 'undefined') return;
  const viewport = document.getElementById('transcript-viewport');
  if (viewport && !attachedScrollViewports.has(viewport)) {
    attachTranscriptViewportListeners(viewport);
  }
}

if (typeof window !== 'undefined') {
  (window as any).scrollTranscriptToBottom = scrollTranscriptToBottom;
}
