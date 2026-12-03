// Smart Auto-Follow Scroll and Jump-to-Bottom Pill State for the Live Transcript Viewport
import {
  createViewportScrollController,
  DEFAULT_JUMP_PILL_THRESHOLD_PX
} from './viewportAutoScrollShared';

const BOTTOM_REENGAGE_THRESHOLD_PX = 16;

let _autoFollow = true;
let _userDetachedDuringLive = false;
let _isLiveStreaming = false;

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

const transcriptScrollController = createViewportScrollController({
  viewportId: 'transcript-viewport',
  pillId: 'btn-transcript-jump-bottom',
  bottomReengageThresholdPx: BOTTOM_REENGAGE_THRESHOLD_PX,
  isFollowing: () => _autoFollow,
  setFollowing: (following) => {
    _autoFollow = following;
    _userDetachedDuringLive = !following;
  },
  shouldPauseAppendScroll: isUserEditingOrSelectingInViewport,
  shouldShowJumpPill: (viewport, distanceFromBottom, isScrollable) => {
    const isDetachedOrEditing = !_autoFollow || isUserEditingOrSelectingInViewport(viewport);
    return _isLiveStreaming && isScrollable && isDetachedOrEditing && distanceFromBottom > DEFAULT_JUMP_PILL_THRESHOLD_PX;
  }
});

export function cancelPendingTranscriptScrollRaf(): void {
  transcriptScrollController.cancelPendingScrollRaf();
}

export function cancelPendingTranscriptAppendScroll(): void {
  transcriptScrollController.cancelPendingAppendScroll();
}

export function cancelTranscriptProgrammaticBottomScroll(): void {
  transcriptScrollController.cancelProgrammaticBottomScroll();
}

export function resetTranscriptScrollState(autoFollow = true): void {
  _autoFollow = autoFollow;
  _userDetachedDuringLive = !autoFollow;
  transcriptScrollController.resetScrollState();
  updateTranscriptJumpPillVisibility();
}

export function syncLastTranscriptScrollTop(scrollTop: number): void {
  transcriptScrollController.syncLastScrollTop(scrollTop);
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
  if (_userDetachedDuringLive || !_autoFollow) {
    return true;
  }
  if (_isLiveStreaming && typeof document !== 'undefined') {
    const viewport = document.getElementById('transcript-viewport');
    if (viewport && isUserEditingOrSelectingInViewport(viewport)) {
      const distanceFromBottom = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight;
      if (viewport.scrollTop > 0 && distanceFromBottom > BOTTOM_REENGAGE_THRESHOLD_PX) {
        return true;
      }
    }
  }
  return false;
}

export function updateTranscriptJumpPillVisibility(): void {
  transcriptScrollController.updateJumpPillVisibility();
}

export function scheduleTranscriptAppendAutoScroll(viewport: HTMLElement): void {
  transcriptScrollController.scheduleAppendAutoScroll(viewport);
}

export function scrollTranscriptToBottom(smooth = false): void {
  transcriptScrollController.scrollToBottom(smooth);
}

export function setupTranscriptScrollControls(): void {
  transcriptScrollController.attachViewportListeners();
}

if (typeof window !== 'undefined') {
  (window as any).scrollTranscriptToBottom = scrollTranscriptToBottom;
}
