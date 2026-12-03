// Transcription Pipeline, Media Probing, Single/Batch Drag & Drop, and Whisper Task Execution
import { t, getLanguage, isolateLtr } from '../i18n/index';
import { showNotification } from './appModal';
import {
  openFileInEditor,
  showInFolder,
  getBasename,
  getParentDir,
  updateMediaCardName,
  formatLocalizedTimeDuration,
  setTranscribeStatusBadge,
  setTranscribeHudCancelling,
  restoreTranscribeHudRunning,
  showTranscribeCancelledHud,
  cancelPendingTranscribeHudHide,
  copyToClipboard
} from './nativeWindow';
import { isUserCancellationError } from './transcribeConfigHelpers';
import {
  getSettingsState,
  saveCurrentSettings,
  validateExecutionEnginesPreflight,
  localScannedTransModels,
  resetTranscribeTimeRange,
  updateTranscribeRangeVisibility,
  validateAndApplyQuickTimeRange,
  syncQuickTimeRangeUI,
  updateDeckScrollCue
} from './settingsManager';
import { batchProcessor, addBatchFiles } from './batchProcessor';
import { escapeHTML, logsController } from './logsController';
import { loadTranscriptFromFile, loadTranscriptFromFileWithScrollOption, loadTranscriptFromJsonData, transcriptViewer, clearTranscriptLines, flushPendingTranscriptEdits } from './transcriptViewer';
import {
  resetTranscriptScrollState,
  setTranscriptLiveStreaming,
  hasUserDetachedFromTranscriptFollow,
  cancelPendingTranscriptAppendScroll,
  syncLastTranscriptScrollTop
} from './transcriptViewportScroll';
import { loadMediaIntoCompanionPlayer } from './companionPlayer';
import {
  workflowBridge,
  updateTranscribeWorkflowButtons,
  updateTranscribeActionButtons,
  sendTranscribeToTranslationStudio,
  setLastTranscribedOutputDir,
  setLastTranscribedSubtitlePath,
  setLastTranscribedVideoPath,
  setLastTranscribedOutputFiles
} from './workflowBridge';
import { formatLocalizedNumber } from '../i18n/formatters';
import { MEDIA_ICON_SVGS } from './mediaIcons';
export { MEDIA_ICON_SVGS };

export interface ProbedMediaMetadata {
  exists?: boolean;
  format?: string;
  size?: string;
  durationSec?: number;
  recommendation?: string;
  [key: string]: any;
}

if (typeof window === 'undefined') {
  (globalThis as any).window = globalThis;
}

declare global {
  interface Window {
    selectedMediaFile: string | null;
    probedMetadata: ProbedMediaMetadata | null;
    wavPathForTranscription: string | null;
    isTranscribing: boolean;
    toggleWizardAccordion: (stepNum: number) => void;
    openWizardStep: (stepNum: number) => void;
    setWizardStepCompleted: (stepNum: number, isCompleted: boolean) => void;
    clearSingleMediaFile: () => void;
    browseMediaFile: () => Promise<void>;
    renderMediaMetadata: (meta: any) => void;
    probeSelectedFile: () => Promise<void>;
    toggleTelemetryHudCollapse: () => void;
    runWhisperTranscription: () => Promise<void>;
    abortTranscription: () => Promise<void>;
    copyMainTranscriptToClipboard: () => Promise<void>;
    openOutputFolder: () => Promise<void>;
    copyTranscriptToClipboard: () => Promise<void>;
    setupTranscribeDragAndDrop: () => void;
    handleDroppedFiles: (rawFiles: string[]) => Promise<void>;
    switchView: (view: string) => void;
    listen?: (event: string, handler: (e: any) => void) => Promise<() => void>;
    transcribePipeline?: TranscribePipeline;
    __TAURI__?: any;
  }
}

const getGlobal = (): any => (typeof window !== 'undefined' ? window : globalThis);

const getTauriInvoke = (): ((cmd: string, args?: any) => Promise<any>) | null => {
  const win = getGlobal();
  const tauri = win.__TAURI__;
  if (tauri && tauri.core && tauri.core.invoke) {
    return tauri.core.invoke;
  }
  return win.invoke || null;
};

const invoke = async <T = any>(cmd: string, args?: any): Promise<T> => {
  const inv = getTauriInvoke();
  if (inv) return inv(cmd, args);
  throw new Error(`Tauri invoke not available for ${cmd}`);
};

const getTauriListen = (): ((event: string, handler: (e: any) => void) => Promise<() => void>) | null => {
  const win = getGlobal();
  const tauri = win.__TAURI__;
  if (tauri && tauri.event && tauri.event.listen) {
    return tauri.event.listen;
  }
  return win.listen || null;
};

const listen = (event: string, handler: (e: any) => void): Promise<() => void> => {
  const lis = getTauriListen();
  if (lis) return lis(event, handler);
  return Promise.resolve(() => {});
};

// ----------------- State Variables -----------------
export let selectedMediaFile: string | null = null;
export let probedMetadata: ProbedMediaMetadata | null = null;
export let wavPathForTranscription: string | null = null;
export let isTranscribing: boolean = false;
export let isTranscriptionCancelActive: boolean = false;
let isPreflightingTranscription: boolean = false;

export function getSelectedMediaFile(): string | null {
  return selectedMediaFile;
}

export function setSelectedMediaFile(path: string | null): void {
  selectedMediaFile = typeof path === 'string' && path.trim() !== '' ? path.trim() : null;
}

export function getProbedMetadata(): ProbedMediaMetadata | null {
  return probedMetadata;
}

export function setProbedMetadata(meta: ProbedMediaMetadata | null): void {
  probedMetadata = meta && typeof meta === 'object' && !Array.isArray(meta) ? meta : null;
}

export function getWavPathForTranscription(): string | null {
  return wavPathForTranscription;
}

export function setWavPathForTranscription(path: string | null): void {
  wavPathForTranscription = typeof path === 'string' && path.trim() !== '' ? path.trim() : null;
}

export function getIsTranscribing(): boolean {
  return isTranscribing;
}

export function getIsPreflightingTranscription(): boolean {
  return isPreflightingTranscription;
}

function isBatchBusy(): boolean {
  return Boolean(
    batchProcessor.getIsExtracting() ||
    (typeof (batchProcessor as any).getIsPreflighting === 'function' && (batchProcessor as any).getIsPreflighting())
  );
}

function isSingleOrBatchBusy(): boolean {
  return getIsTranscribing() || isPreflightingTranscription || isBatchBusy();
}

export function setIsTranscribing(val: boolean): void {
  isTranscribing = Boolean(val);
  if (!isTranscribing) {
    isTranscriptionCancelActive = false;
  }
}

export function getIsTranscriptionCancelActive(): boolean {
  return isTranscriptionCancelActive;
}

export function setIsTranscriptionCancelActive(val: boolean): void {
  isTranscriptionCancelActive = Boolean(val);
}

// ----------------- Accordion Wizard Controls -----------------
export function toggleWizardAccordion(stepNum: number): void {
  if (typeof document === 'undefined') return;
  const stepEl = document.getElementById(`wizard-step-${stepNum}`);
  if (!stepEl) return;

  const isCurrentlyActive = stepEl.classList.contains('active');

  // Collapse all steps
  for (let i = 1; i <= 3; i++) {
    const s = document.getElementById(`wizard-step-${i}`);
    if (s) {
      s.classList.remove('active');
      const chevron = document.getElementById(`wizard-chevron-${i}`);
      if (chevron) chevron.textContent = '▼';
    }
  }

  // Toggle active class
  if (!isCurrentlyActive) {
    stepEl.classList.add('active');
    const chevron = document.getElementById(`wizard-chevron-${stepNum}`);
    if (chevron) chevron.textContent = '▲';
  }
}

export function openWizardStep(stepNum: number): void {
  if (typeof document === 'undefined') return;
  for (let i = 1; i <= 3; i++) {
    const s = document.getElementById(`wizard-step-${i}`);
    if (s) {
      s.classList.remove('active');
      const chevron = document.getElementById(`wizard-chevron-${i}`);
      if (chevron) chevron.textContent = '▼';
    }
  }

  const targetStep = document.getElementById(`wizard-step-${stepNum}`);
  if (targetStep) {
    targetStep.classList.add('active');
    const chevron = document.getElementById(`wizard-chevron-${stepNum}`);
    if (chevron) chevron.textContent = '▲';
  }
}

export function setWizardStepCompleted(stepNum: number, isCompleted: boolean): void {
  if (typeof document === 'undefined') return;
  const stepEl = document.getElementById(`wizard-step-${stepNum}`);
  const iconEl = document.getElementById(`wizard-icon-${stepNum}`);
  if (!stepEl || !iconEl) return;

  if (isCompleted) {
    stepEl.classList.add('completed');
    iconEl.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" style="width:14px;height:14px;color:var(--color-green);"><path d="M20 6 9 17l-5-5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  } else {
    stepEl.classList.remove('completed');
    iconEl.textContent = String(stepNum);
  }
}

// ----------------- Media File Selection & Reset -----------------
export function clearSingleMediaFile(): void {
  if (typeof document === 'undefined') return;
  if (isSingleOrBatchBusy()) {
    showNotification(
      isBatchBusy()
        ? t('toasts.batchActiveSelectBlocked')
        : t('toasts.taskRunningWarning'),
      "info"
    );
    return;
  }
  void (transcriptViewer.flushEdits ? transcriptViewer.flushEdits() : flushPendingTranscriptEdits());
  setSelectedMediaFile(null);
  batchProcessor.resetQueueState();
  setWavPathForTranscription(null);
  setProbedMetadata(null);

  const win = getGlobal();
  if (typeof win.unloadCompanionPlayer === 'function') {
    win.unloadCompanionPlayer();
  }

  const dropZone = document.getElementById('transcribe-drop-zone');
  if (dropZone) {
    dropZone.classList.remove('has-file');
    dropZone.classList.remove('is-batch-summary');
    if (dropZone.dataset) {
      delete dropZone.dataset.filePath;
    }
    if (typeof dropZone.removeAttribute === 'function') {
      dropZone.removeAttribute('title');
      dropZone.removeAttribute('data-i18n-title');
    } else {
      dropZone.title = '';
    }
  }

  const fileNameEl = document.getElementById('lbl-file-name');
  if (fileNameEl) {
    fileNameEl.style.display = 'block';
    updateMediaCardName(null);
  }
  const filePathEl = document.getElementById('lbl-file-path');
  if (filePathEl) {
    if (typeof filePathEl.setAttribute === 'function') {
      filePathEl.setAttribute('data-i18n', 'transcribe.selectFilePrompt');
    }
    filePathEl.textContent = t('transcribe.selectFilePrompt');
    filePathEl.style.display = 'block';
    filePathEl.removeAttribute('title');
  }

  const clearBtn = document.getElementById('btn-clear-media');
  if (clearBtn) clearBtn.style.display = 'none';

  const metaBox = document.getElementById('media-meta-box');
  if (metaBox) metaBox.style.display = 'none';

  const batchSpecsBox = document.getElementById('batch-specs-box');
  if (batchSpecsBox) batchSpecsBox.style.display = 'none';

  const batchQueueContainer = document.getElementById('batch-queue-container');
  if (batchQueueContainer) batchQueueContainer.style.display = 'none';
  if (typeof batchProcessor.renderTable === 'function') {
    batchProcessor.renderTable();
  }
  const sortSelect = document.getElementById('batch-sort-select') as HTMLSelectElement | null;
  if (sortSelect) {
    sortSelect.value = '';
    if (win && win.customSelectsMap && typeof win.customSelectsMap.get === 'function' && win.customSelectsMap.get('batch-sort-select')) {
      win.customSelectsMap.get('batch-sort-select').syncSelectedValue();
    }
  }
  const setupDeckBody =
    typeof document.querySelector === 'function'
      ? (document.querySelector('#transcribe-unified-deck .transcribe-deck-body') as HTMLElement | null)
      : null;
  if (setupDeckBody) setupDeckBody.style.display = 'flex';
  if (win && typeof win.showTranscribeSetupDeck === 'function') {
    win.showTranscribeSetupDeck();
  } else if (win && typeof win.syncTranscribeDeckTabsUI === 'function') {
    win.syncTranscribeDeckTabsUI();
  }

  const nextStepBtn = document.getElementById('btn-next-step-2');
  if (nextStepBtn) nextStepBtn.textContent = t('transcribe.continueToTranscription');

  const batchControlsBox = document.getElementById('batch-controls-box');
  if (batchControlsBox) batchControlsBox.style.display = 'none';

  const singleActions = document.getElementById('single-transcribe-actions');
  if (singleActions) singleActions.style.display = 'flex';

  const btnRun = document.getElementById('btn-run-transcribe');
  if (btnRun) btnRun.style.display = 'inline-flex';
  const btnCancel = document.getElementById('btn-cancel-transcribe');
  if (btnCancel) btnCancel.style.display = 'none';

  setWizardStepCompleted(1, false);
  setWizardStepCompleted(2, false);
  setWizardStepCompleted(3, false);

  const mediaIcon = document.getElementById('transcribe-media-icon');
  if (mediaIcon) {
    mediaIcon.innerHTML = MEDIA_ICON_SVGS.video;
  }
  const typeText = document.getElementById('meta-type-text');
  if (typeText) {
    typeText.textContent = '-';
  } else {
    const typeEl = document.getElementById('meta-type');
    if (typeEl) typeEl.textContent = '-';
  }

  const durEl = document.getElementById('meta-duration');
  const durText = document.getElementById('meta-duration-text');
  if (durText) {
    durText.textContent = '-';
  } else if (durEl) {
    durEl.textContent = '-';
  }
  if (durEl) durEl.removeAttribute('title');

  resetTranscribeTimeRange(false);
  updateTranscribeRangeVisibility(false);
  updateDeckScrollCue();

  const currentSettings = getSettingsState();
  if (currentSettings) {
    currentSettings.inputFile = '';
    saveCurrentSettings();
  }

  resetTelemetryHud();

  setLastTranscribedSubtitlePath(null);
  setLastTranscribedVideoPath(null);
  setLastTranscribedOutputDir(null);
  setLastTranscribedOutputFiles([]);
  resetTranscriptViewport();

  updateTranscribeWorkflowButtons();
  updateTranscribeActionButtons(false);
}

export function resetTelemetryHud(): void {
  cancelPendingTranscribeHudHide();
  if (typeof document === 'undefined') return;
  const telemetryCard = document.getElementById('telemetry-hud-card');
  if (telemetryCard) telemetryCard.style.display = 'none';

  setTranscribeStatusBadge('', 'transcribe.standingBy');

  const fillBar = document.getElementById('progress-linear-fill');
  if (fillBar) {
    fillBar.style.width = '0%';
    fillBar.classList.remove('indeterminate');
  }

  const pctEl = document.getElementById('lbl-radial-pct');
  if (pctEl) {
    pctEl.removeAttribute('data-i18n');
    pctEl.textContent = '0%';
  }

  const badgeEl = document.getElementById('hud-status-badge');
  if (badgeEl) badgeEl.style.display = 'none';

  const metricsEl = document.getElementById('transcribe-metrics');
  if (metricsEl) metricsEl.style.display = 'none';

  const analyticTimeEl = document.getElementById('analytic-time') as HTMLElement | null;
  if (analyticTimeEl) delete (analyticTimeEl.dataset as any).elapsedSeconds;

  const msgEl = document.getElementById('lbl-radial-msg') as HTMLElement | null;
  if (msgEl) {
    delete (msgEl.dataset as any).batchSummarySuccess;
    delete (msgEl.dataset as any).batchSummaryTotal;
    delete (msgEl.dataset as any).batchSummarySkipped;
    delete (msgEl.dataset as any).statusCompleted;
    msgEl.setAttribute('data-i18n', 'transcribe.standingBy');
    msgEl.textContent = t('transcribe.standingBy');
  }
}

export function resetTranscriptViewport(): void {
  clearTranscriptLines();
  const win = getGlobal();
  if (win) {
    win.transcriptLines = [];
  }
  if (typeof document === 'undefined') return;
  const viewport = document.getElementById('transcript-viewport');
  if (viewport) {
    viewport.innerHTML = `
      <div class="transcript-placeholder" id="transcript-placeholder">
        <svg class="transcript-empty-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
          <polyline points="14 2 14 8 20 8"></polyline>
          <line x1="16" y1="13" x2="8" y2="13"></line>
          <line x1="16" y1="17" x2="8" y2="17"></line>
          <polyline points="10 9 9 9 8 9"></polyline>
        </svg>
        <div class="transcript-empty-title" data-i18n="transcribe.liveViewerTitle">${escapeHTML(t('transcribe.liveViewerTitle') || 'Live Transcript Viewer')}</div>
        <div class="transcript-empty-desc" data-i18n="transcribe.streamNotice">${escapeHTML(t('transcribe.streamNotice') || 'Start transcription to stream live text preview.')}</div>
      </div>
    `;
  }
  const searchInput = document.getElementById('transcript-search') as HTMLInputElement | null;
  if (searchInput) {
    searchInput.value = '';
    if (typeof window !== 'undefined' && typeof (window as any).applyDynamicDirection === 'function') {
      (window as any).applyDynamicDirection(searchInput);
    }
  }
  const clearSearchBtn = document.getElementById('btn-clear-transcript-search') as HTMLElement | null;
  if (clearSearchBtn) clearSearchBtn.style.display = 'none';
}

export function applySingleFileSelectedUI(filePath: string): void {
  if (typeof document === 'undefined') return;
  const dropZone = document.getElementById('transcribe-drop-zone');
  if (dropZone) {
    dropZone.classList.add('has-file');
    dropZone.classList.remove('is-batch-summary');
    if (dropZone.dataset) {
      dropZone.dataset.filePath = filePath;
    }
    if (typeof dropZone.removeAttribute === 'function') {
      dropZone.removeAttribute('title');
      dropZone.removeAttribute('data-i18n-title');
    } else {
      dropZone.title = '';
    }
  }

  // Update UI for Single-file Mode
  const fileNameEl = document.getElementById('lbl-file-name');
  const filePathEl = document.getElementById('lbl-file-path');
  if (fileNameEl) fileNameEl.style.display = 'block';
  if (filePathEl) filePathEl.style.display = 'block';
  updateMediaCardName(filePath);
  if (filePathEl) {
    if (typeof filePathEl.removeAttribute === 'function') {
      filePathEl.removeAttribute('data-i18n');
    }
    filePathEl.textContent = filePath;
    filePathEl.title = isolateLtr(filePath);
  }

  const clearBtn = document.getElementById('btn-clear-media');
  if (clearBtn) clearBtn.style.display = 'inline-flex';

  const batchQueueContainer = document.getElementById('batch-queue-container');
  if (batchQueueContainer) batchQueueContainer.style.display = 'none';
  const setupDeckBody =
    typeof document.querySelector === 'function'
      ? (document.querySelector('#transcribe-unified-deck .transcribe-deck-body') as HTMLElement | null)
      : null;
  if (setupDeckBody) setupDeckBody.style.display = 'flex';
  const win = getGlobal();
  if (win && typeof win.showTranscribeSetupDeck === 'function') {
    win.showTranscribeSetupDeck();
  } else if (win && typeof win.syncTranscribeDeckTabsUI === 'function') {
    win.syncTranscribeDeckTabsUI();
  }

  const metaBox = document.getElementById('media-meta-box');
  if (metaBox) metaBox.style.display = 'flex';
  const batchSpecsBox = document.getElementById('batch-specs-box');
  if (batchSpecsBox) batchSpecsBox.style.display = 'none';

  const nextStepBtn = document.getElementById('btn-next-step-2');
  if (nextStepBtn) nextStepBtn.textContent = t('transcribe.continueToTranscription');

  const batchControlsBox = document.getElementById('batch-controls-box');
  if (batchControlsBox) batchControlsBox.style.display = 'none';
  const singleActions = document.getElementById('single-transcribe-actions');
  if (singleActions) singleActions.style.display = 'flex';
  const runBtn = document.getElementById('btn-run-transcribe');
  if (runBtn) runBtn.style.display = 'inline-flex';
  const cancelBtn = document.getElementById('btn-cancel-transcribe');
  if (cancelBtn) cancelBtn.style.display = 'none';
  updateDeckScrollCue();
}

async function selectSingleMediaFile(filePath: string, hadPriorMedia: boolean): Promise<void> {
  if (transcriptViewer.hasPendingEdits()) {
    void (transcriptViewer.flushEdits ? transcriptViewer.flushEdits() : flushPendingTranscriptEdits());
  }
  // Invalidate any in-flight batch probes and clear stale batch items before entering single-file mode
  batchProcessor.resetQueueState();
  batchProcessor.setSelectedFiles([filePath]);

  // Unload companion player and reset previous session state before loading new file
  const win = getGlobal();
  if (typeof win.unloadCompanionPlayer === 'function') {
    win.unloadCompanionPlayer();
  }

  setSelectedMediaFile(filePath);
  applySingleFileSelectedUI(filePath);

  setWavPathForTranscription(null);
  setProbedMetadata(null);
  setLastTranscribedSubtitlePath(null);
  setLastTranscribedVideoPath(null);
  setLastTranscribedOutputDir(null);
  setLastTranscribedOutputFiles([]);
  resetTranscriptViewport();
  resetTelemetryHud();
  if (hadPriorMedia) {
    resetTranscribeTimeRange(false);
  } else {
    syncQuickTimeRangeUI();
  }
  updateTranscribeRangeVisibility(false);
  updateTranscribeWorkflowButtons();
  updateTranscribeActionButtons(false);

  const currentSettings = getSettingsState();
  if (currentSettings) {
    currentSettings.inputFile = filePath;
    saveCurrentSettings();
  }

  setWizardStepCompleted(1, true);
  await probeSelectedFile();
  const probed = getProbedMetadata();
  if (probed?.exists && getSelectedMediaFile() === filePath) {
    void loadMediaIntoCompanionPlayer(filePath, false, probed.durationSec);
  }
}

export async function browseMediaFile(): Promise<void> {
  if (isSingleOrBatchBusy()) {
    showNotification(
      isBatchBusy()
        ? t('toasts.batchActiveSelectBlocked')
        : t('toasts.taskRunningWarning'),
      "info"
    );
    return;
  }
  const rawFiles = await invoke('select_files');
  if (isSingleOrBatchBusy()) {
    return;
  }
  const files = Array.isArray(rawFiles)
    ? Array.from(new Set(rawFiles.map(f => (typeof f === 'string' ? f.trim() : '')).filter(f => f.length > 0)))
    : [];
  if (files.length > 0) {
    if (batchProcessor.getIsBatchMode() && batchProcessor.getItems().length > 0) {
      await addBatchFiles(files);
      return;
    }

    const hadPriorMedia = Boolean(
      getSelectedMediaFile() || batchProcessor.getIsBatchMode() || batchProcessor.getItems().length > 0
    );
    batchProcessor.setSelectedFiles(files);

    if (files.length === 1) {
      await selectSingleMediaFile(files[0], hadPriorMedia);
    } else {
      const win = getGlobal();
      if (typeof win.unloadCompanionPlayer === 'function') {
        win.unloadCompanionPlayer();
      }
      await addBatchFiles(files);
    }
  }
}

// ----------------- Metadata Probing & Display -----------------
export function renderMediaMetadata(meta: any): void {
  if (typeof document === 'undefined' || !meta || !meta.exists) return;

  const typeEl = document.getElementById('meta-type');
  const typeText = document.getElementById('meta-type-text');
  const durEl = document.getElementById('meta-duration');
  const durText = document.getElementById('meta-duration-text');

  const lang = getLanguage();

  // 1. File Type (Localized without emoji, with SVG Lucide icon)
  const rawFmt = meta.format || '';
  const isVideo = rawFmt.includes('Video') || (meta.path && /\.(mp4|mkv|mov|avi|webm|flv|wmv|m4v)$/i.test(meta.path));
  const isAudio = !isVideo && (rawFmt.includes('Audio') || (meta.path && /\.(mp3|wav|m4a|aac|ogg|flac|wma|opus)$/i.test(meta.path)));
  const localizedType = isVideo ? t('transcribe.formatVideo') : isAudio ? t('transcribe.formatAudio') : (rawFmt.includes('File') ? t('transcribe.formatFile') : (rawFmt || '-'));

  if (typeText) {
    typeText.textContent = localizedType;
  } else if (typeEl) {
    typeEl.textContent = localizedType;
  }

  const mediaIcon = document.getElementById('transcribe-media-icon');
  const iconSvg = isVideo
    ? MEDIA_ICON_SVGS.video
    : isAudio
    ? MEDIA_ICON_SVGS.audio
    : MEDIA_ICON_SVGS.file;

  if (mediaIcon) {
    mediaIcon.innerHTML = iconSvg;
  }

  // 2. Duration (Human conversational localized format + digital timecode tooltip)
  if (durText || durEl) {
    const dur = Math.round(meta.durationSec || 0);
    const hours = Math.floor(dur / 3600);
    const minutes = Math.floor((dur % 3600) / 60);
    const seconds = Math.floor(dur % 60);
    const digitalTimecode = `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;

    if (dur <= 0) {
      if (durText) durText.textContent = '-';
      else if (durEl) durEl.textContent = '-';
      if (durEl) durEl.removeAttribute('title');
    } else {
      const hStr = formatLocalizedNumber(hours, lang, 0);
      const mStr = formatLocalizedNumber(minutes, lang, 0);
      const sStr = formatLocalizedNumber(seconds, lang, 0);

      let text = '';
      if (hours > 0) {
        if (minutes > 0 && seconds > 0) {
          text = t('transcribe.durationHoursMinutesSeconds', { hours: hStr, minutes: mStr, seconds: sStr });
        } else if (minutes > 0) {
          text = t('transcribe.durationHoursMinutes', { hours: hStr, minutes: mStr });
        } else {
          text = t('transcribe.durationHours', { hours: hStr });
        }
      } else if (minutes > 0) {
        if (seconds > 0) {
          text = t('transcribe.durationMinutesSeconds', { minutes: mStr, seconds: sStr });
        } else {
          text = t('transcribe.durationMinutes', { minutes: mStr });
        }
      } else {
        text = t('transcribe.durationSeconds', { seconds: sStr });
      }

      if (durText) durText.textContent = text;
      else if (durEl) durEl.textContent = text;

      if (durEl) durEl.title = t('transcribe.timecodeTooltip', { timecode: digitalTimecode });
    }
  }
}

export async function probeSelectedFile(): Promise<void> {
  const currentMedia = getSelectedMediaFile();
  if (!currentMedia) return;

  try {
    const meta = await invoke('probe_media_file', { filePath: currentMedia });
    if (getSelectedMediaFile() !== currentMedia) return;
    setProbedMetadata(meta);

    if (meta.exists) {
      if (typeof document !== 'undefined') {
        const metaBox = document.getElementById('media-meta-box');
        if (metaBox) metaBox.style.display = 'flex';
        renderMediaMetadata(meta);

        setWizardStepCompleted(2, true);
        openWizardStep(2);
        syncQuickTimeRangeUI();
        const currentSettings = getSettingsState();
        if (currentSettings && (Number(currentSettings.offsetT || 0) > 0 || Number(currentSettings.duration || 0) > 0)) {
          validateAndApplyQuickTimeRange(true);
        }

        const fillBar = document.getElementById('progress-linear-fill');
        if (fillBar) fillBar.style.width = '0%';
        const pctEl = document.getElementById('lbl-radial-pct');
        if (pctEl) {
          pctEl.removeAttribute('data-i18n');
          pctEl.textContent = '0%';
        }
        const msgEl = document.getElementById('lbl-radial-msg') as HTMLElement | null;
        if (msgEl) {
          delete (msgEl.dataset as any).batchSummarySuccess;
          delete (msgEl.dataset as any).batchSummaryTotal;
          delete (msgEl.dataset as any).batchSummarySkipped;
          msgEl.setAttribute('data-i18n', 'transcribe.readyForTranscription');
          msgEl.textContent = t('transcribe.readyForTranscription');
        }

        setWizardStepCompleted(3, false);
        updateDeckScrollCue();
      }
    } else {
      showNotification(t('toasts.fileNotFoundOrInvalid'), "error");
      clearSingleMediaFile();
    }
  } catch (e) {
    if (getSelectedMediaFile() !== currentMedia) return;
    console.error("Probing failed:", e);
    showNotification(t('toasts.metaReadError'), "error");
    clearSingleMediaFile();
  }
}

export function toggleTelemetryHudCollapse(): void {
  if (typeof document === 'undefined') return;
  const card = document.getElementById('telemetry-hud-card');
  const btn = document.getElementById('hud-collapse-btn');
  if (card && btn) {
    const isCollapsed = card.classList.toggle('collapsed');
    btn.classList.toggle('collapsed', isCollapsed);
  }
}

// ----------------- Whisper Transcription Engine -----------------
export async function runWhisperTranscription(): Promise<void> {
  if (typeof document === 'undefined') return;
  if (isSingleOrBatchBusy()) {
    showNotification(t('toasts.taskRunningWarning'), "info");
    return;
  }
  const win = getGlobal();

  const btn = document.getElementById('btn-run-transcribe') as HTMLButtonElement | null;
  const btnSpan = btn?.querySelector('span');
  const cancelBtn = document.getElementById('btn-cancel-transcribe') as HTMLButtonElement | null;
  const cancelBtnSpan = cancelBtn?.querySelector('span');
  const fillBar = document.getElementById('progress-linear-fill') as HTMLElement | null;
  const pctEl = document.getElementById('lbl-radial-pct') as HTMLElement | null;
  const msgEl = document.getElementById('lbl-radial-msg') as HTMLElement | null;
  const pulseDot = document.getElementById('hud-pulse-dot') as HTMLElement | null;

  const currentMedia = getSelectedMediaFile();
  let currentWav = getWavPathForTranscription();

  if (!currentMedia && !currentWav) {
    showNotification(t('toasts.noFileSelected'), "info");
    return;
  }

  if (!validateAndApplyQuickTimeRange(true)) {
    showNotification(
      t('transcribe.rangeErrorInvalidAction') || 'Please fix the custom time range before transcribing.',
      'error'
    );
    return;
  }

  const liveSettings = getSettingsState();
  const currentSettings = liveSettings ? { ...liveSettings } : null;
  const backend = currentSettings?.selectedBackend || 'Standard';

  // Hold re-entrancy guard before awaiting async preflight so double-clicks cannot start concurrent runs.
  isPreflightingTranscription = true;
  if (btn) btn.disabled = true;
  try {
    if (!(await validateExecutionEnginesPreflight(backend))) {
      return;
    }

    const scannedModels = localScannedTransModels.length > 0 ? localScannedTransModels : (win.localScannedTransModels || []);
    const modelExists = scannedModels.includes(currentSettings?.modelPath);
    if (!modelExists) {
      showNotification(t('toasts.noModelFound'), "error");
      if (!scannedModels || scannedModels.length === 0) {
        if (typeof win.switchView === 'function') win.switchView('models');
      }
      return;
    }

    setIsTranscribing(true);
    setIsTranscriptionCancelActive(false);
    updateTranscribeActionButtons(true);
  } finally {
    isPreflightingTranscription = false;
    if (!getIsTranscribing()) {
      updateTranscribeActionButtons(false);
    }
  }
  if (typeof win.pauseCompanionPlayer === 'function') {
    win.pauseCompanionPlayer();
  }

  cancelPendingTranscribeHudHide();
  const telemetryCard = document.getElementById('telemetry-hud-card');
  if (telemetryCard) telemetryCard.style.display = 'block';
  setTranscribeStatusBadge('active', 'transcribe.statusExtracting');
  const metricsEl = document.getElementById('transcribe-metrics');
  if (metricsEl) metricsEl.style.display = 'none';
  const analyticTimeEl = document.getElementById('analytic-time') as HTMLElement | null;
  if (analyticTimeEl) delete (analyticTimeEl.dataset as any).elapsedSeconds;
  if (msgEl) delete (msgEl.dataset as any).statusCompleted;

  // Clear transcript preview
  transcriptViewer.lines = [];
  win.transcriptLines = [];
  resetTranscriptScrollState(true);
  setTranscriptLiveStreaming(true);
  setLastTranscribedSubtitlePath(null);
  setLastTranscribedVideoPath(null);
  setLastTranscribedOutputDir(null);
  setLastTranscribedOutputFiles([]);
  updateTranscribeWorkflowButtons();

  const viewport = document.getElementById('transcript-viewport');
  if (viewport) {
    viewport.innerHTML = `
      <div id="transcript-placeholder" class="transcript-initializing-state">
        <div class="transcript-spinner"></div>
        <div class="transcript-initializing-text" data-i18n="transcribe.aiModelInitializing">${escapeHTML(t('transcribe.aiModelInitializing'))}</div>
      </div>
    `;
  }

  try {
    // Phase 1: Auto-convert to WAV if not already done
    if (cancelBtn) {
      cancelBtn.style.display = 'inline-flex';
      cancelBtn.disabled = false;
      if (cancelBtnSpan) {
        cancelBtnSpan.setAttribute('data-i18n', 'transcribe.cancelTranscription');
        cancelBtnSpan.textContent = t('transcribe.cancelTranscription');
      } else {
        cancelBtn.textContent = t('transcribe.cancelTranscription');
      }
    }

    if (!currentWav) {
      if (btnSpan) {
        btnSpan.setAttribute('data-i18n', 'transcribe.convertingToWav');
        btnSpan.textContent = t('transcribe.convertingToWav');
      } else if (btn) {
        btn.textContent = t('transcribe.convertingToWav');
      }
      if (msgEl) {
        msgEl.setAttribute('data-i18n', 'transcribe.convertingAudio16k');
        msgEl.textContent = t('transcribe.convertingAudio16k');
      }
      if (fillBar) {
        fillBar.style.width = '50%';
        fillBar.classList.add('indeterminate');
      }
      if (pctEl) {
        pctEl.setAttribute('data-i18n', 'transcribe.convertingProgress');
        pctEl.textContent = t('transcribe.convertingProgress');
      }

      currentWav = await invoke('convert_media_file', {
        filePath: currentMedia,
        diarize: Boolean(currentSettings?.diarize)
      });
      setWavPathForTranscription(currentWav);

      if (fillBar) fillBar.classList.remove('indeterminate');
      if (msgEl) {
        msgEl.setAttribute('data-i18n', 'transcribe.wavReadyTranscribing');
        msgEl.textContent = t('transcribe.wavReadyTranscribing');
      }
    }

    if (isTranscriptionCancelActive) {
      throw new Error('Process was cancelled by the user');
    }

    // Phase 2: Run Whisper transcription
    if (cancelBtn) {
      cancelBtn.style.display = 'inline-flex';
      if (cancelBtnSpan) {
        cancelBtnSpan.setAttribute('data-i18n', 'transcribe.cancelTranscription');
        cancelBtnSpan.textContent = t('transcribe.cancelTranscription');
      } else {
        cancelBtn.textContent = t('transcribe.cancelTranscription');
      }
    }
    const transcribingText = t('transcribe.statusExtracting') || 'Extracting...';
    if (btnSpan) {
      btnSpan.setAttribute('data-i18n', 'transcribe.statusExtracting');
      btnSpan.textContent = transcribingText;
    } else if (btn) {
      btn.textContent = transcribingText;
    }

    const currentProbed = getProbedMetadata();
    const result = await invoke('start_transcription_task', {
      settings: currentSettings,
      wavPath: currentWav,
      durationSec: currentProbed ? currentProbed.durationSec : 60.0
    });

    // Load final transcript from the text file
    const rawOutputDir = result.outputDir || ((currentSettings && currentSettings.outputDirMode === 'custom' && currentSettings.outputDirPath) ? currentSettings.outputDirPath : getParentDir(currentSettings?.inputFile || currentMedia));
    const outputDir = (rawOutputDir && (rawOutputDir.endsWith('/') || rawOutputDir.endsWith('\\'))) ? rawOutputDir.slice(0, -1) : rawOutputDir;
    const sep = outputDir && outputDir.includes('\\') && !outputDir.includes('/') ? '\\' : '/';
    setLastTranscribedOutputDir(outputDir);

    const generatedOutputFiles: any[] = [];
    if (result.generatedFiles && result.generatedFiles.length > 0) {
      result.generatedFiles.forEach((f: string) => {
        let type = 'other';
        if (f.endsWith('.srt') || f.endsWith('.vtt') || f.endsWith('.lrc')) {
          type = 'subtitle';
        } else if (f.endsWith('.txt')) {
          type = 'text';
        } else if (f.endsWith('.json')) {
          type = 'json';
        } else if (f.endsWith('.csv')) {
          type = 'csv';
        }
        generatedOutputFiles.push({
          path: `${outputDir}${sep}${f}`,
          name: f,
          type
        });
      });
      setLastTranscribedOutputFiles(generatedOutputFiles);

      // Preserve reading position if user intentionally scrolled away from live auto-follow
      const shouldPreserveReadingPosition = hasUserDetachedFromTranscriptFollow();

      // Populate transcript lines with exact word-level timestamps & confidence from internal JSON
      let loadedFromInternalJson = false;
      try {
        const sessionJson = await invoke<string>('get_transcript_session_data', {
          sessionFile: result.internalJsonPath || null
        });
        if (sessionJson) {
          const parsedLines = await loadTranscriptFromJsonData(sessionJson, true, shouldPreserveReadingPosition);
          if (parsedLines && parsedLines.length > 0) {
            loadedFromInternalJson = true;
          }
        }
      } catch (jsonErr) {
        console.warn('Could not load internal session JSON:', jsonErr);
      }

      // Fallback: If transcriptLines was not populated via live events or internal JSON, load from generated subtitle/text file
      if (!loadedFromInternalJson && (!transcriptViewer.lines || transcriptViewer.lines.length === 0) && result.generatedFiles && result.generatedFiles.length > 0) {
        const subFile = result.generatedFiles.find((f: string) => f.endsWith('.srt')) ||
                        result.generatedFiles.find((f: string) => f.endsWith('.vtt')) ||
                        result.generatedFiles.find((f: string) => f.endsWith('.lrc')) ||
                        result.generatedFiles.find((f: string) => f.endsWith('.txt'));
        if (subFile) {
          await loadTranscriptFromFileWithScrollOption(`${outputDir}${sep}${subFile}`, true, shouldPreserveReadingPosition);
        }
      }

      setTranscriptLiveStreaming(false);

      // Initialize Companion Media Console Player in left deck
      const mediaToPlay = currentMedia || (currentSettings ? currentSettings.inputFile : null);
      if (mediaToPlay) {
        try {
          await loadMediaIntoCompanionPlayer(mediaToPlay, true, currentProbed?.durationSec);
        } catch (playerErr) {
          console.warn('Could not load media into companion player:', playerErr);
        }
      }

      // Scroll transcript viewer to top when user stayed in auto-follow, or keep their manual reading scroll position
      const viewport = document.getElementById('transcript-viewport') as any;
      if (viewport) {
        cancelPendingTranscriptAppendScroll();
        if (viewport._scrollDebounce) {
          clearTimeout(viewport._scrollDebounce);
          delete viewport._scrollDebounce;
        }
        if (!shouldPreserveReadingPosition) {
          viewport.scrollTop = 0;
          syncLastTranscriptScrollTop(0);
        } else {
          syncLastTranscriptScrollTop(viewport.scrollTop);
        }
      }
      const firstLine = transcriptViewer.lines && transcriptViewer.lines.length > 0 ? transcriptViewer.lines[0] : null;
      const firstStartMs =
        typeof firstLine?.startMs === 'number' && firstLine.startMs >= 0
          ? firstLine.startMs
          : Math.max(0, Number(currentSettings?.offsetT || 0));
      if (typeof win.seekCompanionPlayer === 'function') {
        if (shouldPreserveReadingPosition) {
          win.seekCompanionPlayer(firstStartMs, false, firstLine?.id, true, true);
        } else {
          win.seekCompanionPlayer(firstStartMs, false, firstLine?.id);
        }
      } else if (typeof win.highlightActiveTranscriptSegment === 'function') {
        if (shouldPreserveReadingPosition) {
          win.highlightActiveTranscriptSegment(0, firstLine?.id, true);
        } else {
          win.highlightActiveTranscriptSegment(0, firstLine?.id);
        }
      }
    }

    const elapsedVal = result.durationMs ? (result.durationMs / 1000) : 0;
    const speedFactor = (result.speedFactor || 0).toFixed(1);
    const analyticTimeEl = document.getElementById('analytic-time') as HTMLElement | null;
    const analyticSpeedEl = document.getElementById('analytic-speed') as HTMLElement | null;
    if (analyticTimeEl) {
      (analyticTimeEl.dataset as any).elapsedSeconds = String(elapsedVal);
      analyticTimeEl.textContent = formatLocalizedTimeDuration(elapsedVal);
    }
    if (analyticSpeedEl) {
      (analyticSpeedEl.dataset as any).speedFactor = speedFactor;
      analyticSpeedEl.textContent = `${speedFactor}x`;
    }

    // Mark Step 3 as completed and notify user immediately when transcription succeeds
    setWizardStepCompleted(3, true);
    showNotification(t('toasts.transcriptionComplete', { time: formatLocalizedTimeDuration(elapsedVal) }), "success");

    setTranscribeStatusBadge('complete', 'transcribe.statusComplete');
    if (metricsEl) metricsEl.style.display = 'inline-flex';

    if (msgEl) {
      delete (msgEl.dataset as any).batchSummarySuccess;
      delete (msgEl.dataset as any).batchSummaryTotal;
      delete (msgEl.dataset as any).batchSummarySkipped;
      (msgEl.dataset as any).statusCompleted = 'true';
      msgEl.setAttribute('data-i18n', 'transcribe.progressComplete');
      msgEl.textContent = t('transcribe.progressComplete');
    }

    // Find generated subtitle file (.srt, .vtt, or .lrc) and update workflow bridging
    const subFile = result.generatedFiles?.find((f: string) => f.endsWith('.srt')) ||
                    result.generatedFiles?.find((f: string) => f.endsWith('.vtt')) ||
                    result.generatedFiles?.find((f: string) => f.endsWith('.lrc'));
    if (subFile) {
      setLastTranscribedSubtitlePath(`${outputDir}${sep}${subFile}`);
    }
    setLastTranscribedVideoPath(currentMedia || (currentSettings ? currentSettings.inputFile : null));
    setIsTranscribing(false);
    updateTranscribeWorkflowButtons();

    // Auto-Transfer to Translation Studio if enabled
    const autoTransferEnabled = Boolean(currentSettings?.autoTransferToTranslate ?? currentSettings?.translateAiEnabled);
    const transferTarget = workflowBridge.getTranslatableOutputPath?.() || workflowBridge.getLastTranscribedSubtitlePath();
    if (autoTransferEnabled && transferTarget) {
      await sendTranscribeToTranslationStudio();
    }
  } catch (e: any) {
    setLastTranscribedOutputDir(null);
    setLastTranscribedSubtitlePath(null);
    setLastTranscribedVideoPath(null);
    setLastTranscribedOutputFiles([]);
    const errMsg = (typeof e === 'string') ? e : (e && e.toString ? e.toString() : '');
    setWizardStepCompleted(3, false);
    const isCancelled = isUserCancellationError(e, isTranscriptionCancelActive);
    if (isCancelled) {
      showTranscribeCancelledHud(false);
      const viewport = document.getElementById('transcript-viewport');
      if (viewport && viewport.querySelector('.transcript-initializing-state')) {
        resetTranscriptViewport();
      }
    } else {
      cancelPendingTranscribeHudHide();
      showNotification(t('toasts.transcriptionError', { error: errMsg }), "error");
      setTranscribeStatusBadge('cancelled', 'transcribe.statusFailed');
      if (msgEl) {
        delete (msgEl.dataset as any).batchSummarySuccess;
        delete (msgEl.dataset as any).batchSummaryTotal;
        delete (msgEl.dataset as any).batchSummarySkipped;
        delete (msgEl.dataset as any).statusCompleted;
        msgEl.setAttribute('data-i18n', 'transcribe.taskFailed');
        msgEl.textContent = t('transcribe.taskFailed');
      }
    }
  } finally {
    setTranscriptLiveStreaming(false);
    setIsTranscribing(false);
    setIsTranscriptionCancelActive(false);
    setWavPathForTranscription(null);
    updateTranscribeActionButtons(false);
    updateTranscribeWorkflowButtons();
    if (fillBar) fillBar.classList.remove('indeterminate');
    if (pulseDot) pulseDot.classList.remove('active');
    if (cancelBtn) {
      cancelBtn.disabled = false;
      if (cancelBtnSpan) {
        cancelBtnSpan.setAttribute('data-i18n', 'transcribe.cancelTranscription');
        cancelBtnSpan.textContent = t('transcribe.cancelTranscription');
      } else {
        cancelBtn.textContent = t('transcribe.cancelTranscription');
      }
      cancelBtn.style.display = 'none';
    }
  }
}

export async function abortTranscription(): Promise<void> {
  if (!getIsTranscribing() || isTranscriptionCancelActive) return;
  setIsTranscriptionCancelActive(true);

  const doc = typeof document !== 'undefined' ? document : null;
  const cancelBtn = doc ? (doc.getElementById('btn-cancel-transcribe') as HTMLButtonElement | null) : null;
  const cancelBtnSpan = cancelBtn?.querySelector('span');
  if (cancelBtn) {
    cancelBtn.disabled = true;
    if (cancelBtnSpan) {
      cancelBtnSpan.setAttribute('data-i18n', 'transcribe.cancelling');
      cancelBtnSpan.textContent = t('transcribe.cancelling');
    } else {
      cancelBtn.textContent = t('transcribe.cancelling');
    }
  }
  const hudSnapshot = setTranscribeHudCancelling(false);

  try {
    await invoke('cancel_transcription');
  } catch (e: any) {
    setLastTranscribedOutputDir(null);
    setLastTranscribedSubtitlePath(null);
    setLastTranscribedVideoPath(null);
    setLastTranscribedOutputFiles([]);
    const errMsg = (typeof e === 'string') ? e : (e && e.toString ? e.toString() : '');
    const isNoActiveSession = errMsg.includes("No active transcription or translation session");

    if (isNoActiveSession) {
      // Backend had no active Whisper process (e.g. was converting audio or already stopped).
      // Keep isTranscriptionCancelActive = true so the pipeline aborts cleanly and does not start Whisper!
      return;
    }

    setIsTranscriptionCancelActive(false);
    restoreTranscribeHudRunning(false, hudSnapshot);
    showNotification(t('toasts.cancelProcessError', { error: errMsg }), "error");
    if (cancelBtn) {
      cancelBtn.disabled = false;
      if (cancelBtnSpan) {
        cancelBtnSpan.setAttribute('data-i18n', 'transcribe.cancelTranscription');
        cancelBtnSpan.textContent = t('transcribe.cancelTranscription');
      } else {
        cancelBtn.textContent = t('transcribe.cancelTranscription');
      }
    }
  }
}

export async function copyMainTranscriptToClipboard(): Promise<void> {
  const copyBtn = document.getElementById('btn-copy-main-transcript') as any;

  const triggerFeedback = () => {
    if (copyBtn) {
      if (!copyBtn._origHtml) {
        copyBtn._origHtml = copyBtn.innerHTML;
      }
      copyBtn.innerHTML = `
        <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.5" style="margin-inline-end:5px; color:#4ade80;"><polyline points="20 6 9 17 4 12"/></svg>
        ${t('transcribe.copied')}
      `;
      clearTimeout(copyBtn._copyFeedbackTimer);
      copyBtn._copyFeedbackTimer = setTimeout(() => {
        if (copyBtn && copyBtn._origHtml) {
          copyBtn.innerHTML = copyBtn._origHtml;
          copyBtn._origHtml = null;
        }
      }, 2000);
    }
  };

  // 1. Prefer live/edited transcript lines in memory if available
  const liveLines = transcriptViewer.getLines();
  if (Array.isArray(liveLines) && liveLines.length > 0) {
    const textToCopy = liveLines.map(l => l.text).join('\n');
    try {
      await copyToClipboard(textToCopy);
      triggerFeedback();
      showNotification(t('toasts.liveTranscriptCopied') || t('toasts.fileCopied'), "success");
    } catch (err: any) {
      const msg = (err && (err.message || err.toString())) || String(err);
      showNotification(t('toasts.copyTranscriptError', { error: msg }), "error");
    }
    return;
  }

  // 2. Collect candidate output files from workflowBridge and currentMedia
  const currentMedia = getSelectedMediaFile();
  const outputFiles = workflowBridge.getLastTranscribedOutputFiles();
  const lastSubPath = workflowBridge.getLastTranscribedSubtitlePath();
  const lastOutputDir = workflowBridge.getLastTranscribedOutputDir();

  if (!currentMedia && outputFiles.length === 0 && !lastSubPath) {
    showNotification(t('toasts.noMediaOrTranscribe'), "info");
    return;
  }

  const candidatePaths: string[] = [];
  const pushUnique = (p: string | null | undefined) => {
    if (typeof p === 'string' && p.trim() && !candidatePaths.includes(p.trim())) {
      candidatePaths.push(p.trim());
    }
  };

  // Prefer .txt outputs first, then subtitle/structured outputs from workflowBridge
  outputFiles.forEach((f: any) => {
    if (f && (f.type === 'text' || String(f.path || '').toLowerCase().endsWith('.txt'))) {
      pushUnique(f.path);
    }
  });
  pushUnique(lastSubPath);
  outputFiles.forEach((f: any) => {
    if (f && f.path) pushUnique(f.path);
  });

  if (currentMedia) {
    const mediaName = getBasename(currentMedia);
    const stem = mediaName.lastIndexOf('.') > 0 ? mediaName.substring(0, mediaName.lastIndexOf('.')) : mediaName;
    if (lastOutputDir) {
      const sep = lastOutputDir.includes('\\') && !lastOutputDir.includes('/') ? '\\' : '/';
      pushUnique(`${lastOutputDir}${sep}${stem}.txt`);
      pushUnique(`${lastOutputDir}${sep}${stem}.srt`);
      pushUnique(`${lastOutputDir}${sep}${stem}.vtt`);
    }
    const base = currentMedia.lastIndexOf('.') > 0 ? currentMedia.substring(0, currentMedia.lastIndexOf('.')) : currentMedia;
    pushUnique(`${base}.txt`);
    pushUnique(`${base}.srt`);
    pushUnique(`${base}.vtt`);
  }

  let lastError: any = null;
  for (const filePath of candidatePaths) {
    const ext = (filePath.split('.').pop() || '').toLowerCase();
    try {
      if (ext === 'txt') {
        const content = await invoke('read_text_file_content', { filePath });
        if (typeof content === 'string' && content.trim().length > 0) {
          await copyToClipboard(content);
          triggerFeedback();
          showNotification(t('toasts.fileCopied'), "success");
          return;
        }
      } else {
        const parsed = await loadTranscriptFromFile(filePath, false);
        if (Array.isArray(parsed) && parsed.length > 0) {
          const textToCopy = parsed.map(l => l.text).join('\n');
          await copyToClipboard(textToCopy);
          triggerFeedback();
          showNotification(t('toasts.fileCopied'), "success");
          return;
        }
      }
    } catch (e) {
      lastError = e;
    }
  }

  if (lastError) {
    const msg = (lastError && (lastError.message || lastError.toString())) || String(lastError);
    showNotification(t('toasts.copyTranscriptError', { error: msg }), "error");
  } else {
    showNotification(t('toasts.noTranscriptToCopy'), "info");
  }
}

export async function openOutputFolder(): Promise<void> {
  const currentMedia = getSelectedMediaFile();
  const currentSettings = getSettingsState();
  const targetFile = workflowBridge.getLastTranscribedSubtitlePath() ||
    (workflowBridge.getLastTranscribedOutputFiles()[0]?.path);
  const dir = workflowBridge.getLastTranscribedOutputDir() ||
    (currentSettings && currentSettings.inputFile ? getParentDir(currentSettings.inputFile) : (currentMedia ? getParentDir(currentMedia) : null));

  const target = targetFile || dir;
  if (target) {
    try {
      await showInFolder(target);
    } catch (e: any) {
      const msg = (e && (e.message || e.toString())) || String(e);
      showNotification(t('toasts.openFolderError', { error: msg }), "error");
    }
  } else {
    showNotification(t('toasts.noOutputDirFound'), "info");
  }
}

export async function copyTranscriptToClipboard(): Promise<void> {
  await copyMainTranscriptToClipboard();
}

// ----------------- Drag & Drop Event Listeners -----------------
export function setupTranscribeDragAndDrop(): void {
  if (typeof document === 'undefined') return;
  const transZone = document.getElementById('transcribe-drop-zone');
  if (!transZone) return;
  const batchZone = document.getElementById('batch-queue-container');

  transZone.addEventListener('click', (e: any) => {
    if (e.target && e.target.closest && e.target.closest('button')) return;
    if (batchProcessor.getIsBatchMode() && batchProcessor.getItems().length > 0) {
      const win = getGlobal();
      if (win && typeof win.showTranscribeFilesDeck === 'function') {
        win.showTranscribeFilesDeck();
      }
      return;
    }
    if (getSelectedMediaFile()) return;
    browseMediaFile();
  });

  // HTML5 Standard drag-drop events
  transZone.addEventListener('dragover', (e: any) => {
    e.preventDefault();
    e.stopPropagation();
    transZone.classList.add('drag-over');
  });

  transZone.addEventListener('dragleave', (e: any) => {
    e.preventDefault();
    e.stopPropagation();
    if (e && e.relatedTarget && typeof transZone.contains === 'function' && transZone.contains(e.relatedTarget)) {
      return;
    }
    transZone.classList.remove('drag-over');
  });

  transZone.addEventListener('drop', async (e: any) => {
    e.preventDefault();
    e.stopPropagation();
    transZone.classList.remove('drag-over');

    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      const files = Array.from(e.dataTransfer.files).map((f: any) => f.path || f.name);
      await handleDroppedFiles(files);
    }
  });

  if (batchZone) {
    batchZone.addEventListener('dragover', (e: any) => {
      e.preventDefault();
      e.stopPropagation();
      batchZone.classList.add('drag-over');
    });

    batchZone.addEventListener('dragleave', (e: any) => {
      e.preventDefault();
      e.stopPropagation();
      if (e && e.relatedTarget && typeof batchZone.contains === 'function' && batchZone.contains(e.relatedTarget)) {
        return;
      }
      batchZone.classList.remove('drag-over');
    });

    batchZone.addEventListener('drop', async (e: any) => {
      e.preventDefault();
      e.stopPropagation();
      batchZone.classList.remove('drag-over');

      if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        const files = Array.from(e.dataTransfer.files).map((f: any) => f.path || f.name);
        await handleDroppedFiles(files);
      }
    });
  }

  const isPointInRect = (el: HTMLElement | null, x: number, y: number): boolean => {
    if (!el || typeof el.getBoundingClientRect !== 'function') return false;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
  };

  // Native Tauri drag-drop events
  const win = getGlobal();
  if (win.__TAURI__) {
    try {
      let _lastDragOverTime = 0;
      listen('tauri://drag-over', (event: any) => {
        const now = performance.now();
        if (now - _lastDragOverTime < 35) return;
        _lastDragOverTime = now;

        const ratio = win.devicePixelRatio || 1;
        const x = event.payload.position.x / ratio;
        const y = event.payload.position.y / ratio;

        if (isPointInRect(transZone, x, y)) {
          transZone.classList.add('drag-over');
        } else {
          transZone.classList.remove('drag-over');
        }

        if (batchZone) {
          if (isPointInRect(batchZone, x, y)) {
            batchZone.classList.add('drag-over');
          } else {
            batchZone.classList.remove('drag-over');
          }
        }
      });

      listen('tauri://drag-leave', () => {
        transZone.classList.remove('drag-over');
        if (batchZone) batchZone.classList.remove('drag-over');
      });

      listen('tauri://drag-drop', async (event: any) => {
        transZone.classList.remove('drag-over');
        if (batchZone) batchZone.classList.remove('drag-over');

        const ratio = win.devicePixelRatio || 1;
        const x = event.payload.position.x / ratio;
        const y = event.payload.position.y / ratio;

        if (isPointInRect(transZone, x, y) || isPointInRect(batchZone, x, y)) {
          const files = event.payload.paths;
          if (files && files.length > 0) {
            await handleDroppedFiles(files);
          }
        }
      });
    } catch (err) {
      console.error("Failed to setup native Tauri drag-drop listeners:", err);
    }
  }
}

export async function handleDroppedFiles(rawFiles: string[]): Promise<void> {
  if (isSingleOrBatchBusy()) {
    showNotification(
      isBatchBusy()
        ? t('toasts.batchActiveDropBlocked')
        : t('toasts.taskRunningWarning'),
      "info"
    );
    return;
  }

  const files = Array.isArray(rawFiles)
    ? Array.from(new Set(rawFiles.map(f => (typeof f === 'string' ? f.trim() : '')).filter(f => f.length > 0)))
    : [];
  if (files.length === 0) return;

  const win = getGlobal();
  if (batchProcessor.getIsBatchMode() && batchProcessor.getItems().length > 0) {
    await addBatchFiles(files);
    if (typeof win.switchView === 'function') {
      win.switchView('transcribe');
    }
    return;
  }

  const hadPriorMedia = Boolean(
    getSelectedMediaFile() || batchProcessor.getIsBatchMode() || batchProcessor.getItems().length > 0
  );
  batchProcessor.setSelectedFiles(files);

  if (files.length === 1) {
    await selectSingleMediaFile(files[0], hadPriorMedia);
  } else {
    await addBatchFiles(files);
  }

  if (typeof win.switchView === 'function') {
    win.switchView('transcribe');
  }
}

export const transcribePipeline = {
  getSelectedMediaFile,
  setSelectedMediaFile,
  getProbedMetadata,
  setProbedMetadata,
  getWavPathForTranscription,
  setWavPathForTranscription,
  getIsTranscribing,
  getIsPreflighting: getIsPreflightingTranscription,
  setIsTranscribing,
  getIsTranscriptionCancelActive,
  setIsTranscriptionCancelActive,
  toggleWizardAccordion,
  openWizardStep,
  setWizardStepCompleted,
  applySingleFileSelectedUI,
  clearSingleMediaFile,
  browseMediaFile,
  renderMediaMetadata,
  probeSelectedFile,
  toggleTelemetryHudCollapse,
  runWhisperTranscription,
  abortTranscription,
  copyMainTranscriptToClipboard,
  openOutputFolder,
  copyTranscriptToClipboard,
  setupTranscribeDragAndDrop,
  handleDroppedFiles,
  resetTranscriptViewport,
  resetTelemetryHud,
  syncWindowBindings: syncTranscribePipelineWindowBindings
};

export type TranscribePipeline = typeof transcribePipeline;

// ----------------- Window Global Bindings -----------------
export function syncTranscribePipelineWindowBindings(): void {
  const win = getGlobal();
  if (!win) return;

  try {
    Object.defineProperties(win, {
      selectedMediaFile: {
        get() { return selectedMediaFile; },
        set(val: string | null) { setSelectedMediaFile(val); },
        configurable: true
      },
      probedMetadata: {
        get() { return probedMetadata; },
        set(val: any) { setProbedMetadata(val); },
        configurable: true
      },
      wavPathForTranscription: {
        get() { return wavPathForTranscription; },
        set(val: string | null) { setWavPathForTranscription(val); },
        configurable: true
      },
      isTranscribing: {
        get() { return isTranscribing; },
        set(val: boolean) { setIsTranscribing(val); },
        configurable: true
      }
    });
  } catch {
    win.selectedMediaFile = selectedMediaFile;
    win.probedMetadata = probedMetadata;
    win.wavPathForTranscription = wavPathForTranscription;
    win.isTranscribing = isTranscribing;
  }
  win.toggleWizardAccordion = toggleWizardAccordion;
  win.openWizardStep = openWizardStep;
  win.setWizardStepCompleted = setWizardStepCompleted;
  win.applySingleFileSelectedUI = applySingleFileSelectedUI;
  win.clearSingleMediaFile = clearSingleMediaFile;
  win.browseMediaFile = browseMediaFile;
  win.renderMediaMetadata = renderMediaMetadata;
  win.probeSelectedFile = probeSelectedFile;
  win.toggleTelemetryHudCollapse = toggleTelemetryHudCollapse;
  win.runWhisperTranscription = runWhisperTranscription;
  win.abortTranscription = abortTranscription;
  win.copyMainTranscriptToClipboard = copyMainTranscriptToClipboard;
  win.openOutputFolder = openOutputFolder;
  win.copyTranscriptToClipboard = copyTranscriptToClipboard;
  win.setupTranscribeDragAndDrop = setupTranscribeDragAndDrop;
  win.handleDroppedFiles = handleDroppedFiles;
  win.resetTranscriptViewport = resetTranscriptViewport;
  win.resetTelemetryHud = resetTelemetryHud;
  win.getIsTranscribing = getIsTranscribing;
  win.setIsTranscribing = setIsTranscribing;
  win.transcribePipeline = transcribePipeline;
}

if (typeof window !== 'undefined') {
  syncTranscribePipelineWindowBindings();
}

export default transcribePipeline;
