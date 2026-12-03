// Workflow Bridge, Output Files Management, and Studio Bridging (Transcribe -> Translation & Hardsub)
import { t, isolateLtr } from '../i18n/index';
import { showNotification } from './appModal';
import {
  openFileInEditor,
  getBasename,
  getParentDir,
  formatFileNameMiddleTruncate,
  getIsTranscribingActive,
  getIsBatchExtracting
} from './nativeWindow';
import { escapeHTML } from './logsController';
import { batchProcessor } from './batchProcessor';
import {
  flushPendingTranscriptEdits,
  hasPendingTranscriptEdits,
  hasTranscriptConfidenceData,
  isConfidenceHighlightingActive,
  toggleConfidenceHighlighting,
  syncConfidenceButtonAndReviewBar
} from './transcriptViewer';

if (typeof window === 'undefined') {
  (globalThis as any).window = globalThis;
}

declare global {
  interface Window {
    lastTranscribedVideoPath: string | null;
    lastTranscribedSubtitlePath: string | null;
    lastTranscribedOutputDir: string | null;
    lastTranscribedOutputFiles: any[];
    handleOutputFileButtonClick: (event?: any) => void;
    toggleOutputFilesDropdown: (forceClose?: boolean) => void;
    renderOutputFilesDropdown: () => void;
    handleSendToStudioButtonClick: (event?: Event | MouseEvent) => void;
    toggleWorkflowDropdown: (forceClose?: boolean) => void;
    updateTranscribeWorkflowButtons: () => void;
    updateTranscribeActionButtons: (running?: boolean) => void;
    sendTranscribeToTranslationStudio: () => Promise<void>;
    sendTranscribeToHardsubStudio: () => void;
    selectedMediaFile: string | null;
    wavPathForTranscription: string | null;
    transcriptLines: any[];
    isTranscribing: boolean;
    switchView: (view: string) => void;
    translationStudioController?: any;
    hardsubController?: any;
    formatFileNameMiddleTruncate: (filename: string, maxLength?: number) => string;
    openFileInEditor: (filePath: string) => Promise<void>;
  }
}

const getGlobal = (): any => (typeof window !== 'undefined' ? window : globalThis);

// ----------------- State Variables -----------------
export let lastTranscribedSubtitlePath: string | null = null;
export let lastTranscribedVideoPath: string | null = null;
export let lastTranscribedOutputDir: string | null = null;
export let lastTranscribedOutputFiles: any[] = [];

export function getLastTranscribedSubtitlePath(): string | null {
  return lastTranscribedSubtitlePath;
}

export function setLastTranscribedSubtitlePath(path: string | null): void {
  lastTranscribedSubtitlePath = typeof path === 'string' && path.trim() !== '' ? path.trim() : null;
}

export function getLastTranscribedVideoPath(): string | null {
  return lastTranscribedVideoPath;
}

export function setLastTranscribedVideoPath(path: string | null): void {
  lastTranscribedVideoPath = typeof path === 'string' && path.trim() !== '' ? path.trim() : null;
}

export function getLastTranscribedOutputDir(): string | null {
  return lastTranscribedOutputDir;
}

export function setLastTranscribedOutputDir(dir: string | null): void {
  lastTranscribedOutputDir = typeof dir === 'string' && dir.trim() !== '' ? dir.trim() : null;
}

export function getLastTranscribedOutputFiles(): any[] {
  return [...lastTranscribedOutputFiles];
}

export function setLastTranscribedOutputFiles(files: any[]): void {
  lastTranscribedOutputFiles = Array.isArray(files) ? [...files] : [];
}

// ----------------- Output Files Dropdown & Actions -----------------
export function handleOutputFileButtonClick(event?: any): void {
  event?.stopPropagation?.();
  if (typeof document === 'undefined') return;
  const btn = document.getElementById('btn-open-output-file') as HTMLButtonElement | null;
  if (!btn || btn.disabled) return;

  const files = getLastTranscribedOutputFiles();
  if (files.length <= 1) {
    toggleWorkflowDropdown(true);
    const targetPath = files.length === 1 ? files[0].path : getLastTranscribedSubtitlePath();
    if (targetPath) {
      const openTarget = () => {
        openFileInEditor(targetPath).catch((e: any) => {
          const msg = (e && (e.message || e.toString())) || String(e);
          showNotification(t('toasts.openFileError', { error: msg }) || msg, "error");
        });
      };
      if (hasPendingTranscriptEdits()) {
        void flushPendingTranscriptEdits().then(openTarget);
      } else {
        openTarget();
      }
    }
  } else {
    toggleOutputFilesDropdown();
  }
}

export function toggleOutputFilesDropdown(forceClose = false): void {
  if (typeof document === 'undefined') return;
  const dropdown = document.getElementById('transcribe-output-files-dropdown');
  const btn = document.getElementById('btn-open-output-file') as HTMLButtonElement | null;
  if (!dropdown) return;
  const isCurrentlyOpen = dropdown.style.display !== 'none';
  if (forceClose || isCurrentlyOpen) {
    dropdown.style.display = 'none';
    if (btn) btn.setAttribute('aria-expanded', 'false');
    return;
  }
  toggleWorkflowDropdown(true);
  renderOutputFilesDropdown();
  dropdown.style.display = 'flex';
  if (btn) btn.setAttribute('aria-expanded', 'true');
}

export function handleSendToStudioButtonClick(event?: Event | MouseEvent): void {
  event?.stopPropagation?.();
  if (typeof document === 'undefined') return;
  const btn = document.getElementById('btn-send-to-studio') as HTMLButtonElement | null;
  if (!btn || btn.disabled) return;
  toggleWorkflowDropdown();
}

export function toggleWorkflowDropdown(forceClose = false): void {
  if (typeof document === 'undefined') return;
  const dropdown = document.getElementById('transcribe-workflow-dropdown');
  const btn = document.getElementById('btn-send-to-studio') as HTMLButtonElement | null;
  if (!dropdown) return;
  const isCurrentlyOpen = dropdown.style.display !== 'none';
  if (forceClose || isCurrentlyOpen) {
    dropdown.style.display = 'none';
    if (btn) btn.setAttribute('aria-expanded', 'false');
    return;
  }
  toggleOutputFilesDropdown(true);
  dropdown.style.display = 'flex';
  if (btn) btn.setAttribute('aria-expanded', 'true');
}

export function renderOutputFilesDropdown(): void {
  if (typeof document === 'undefined') return;
  const dropdown = document.getElementById('transcribe-output-files-dropdown');
  if (!dropdown) return;
  dropdown.innerHTML = '';

  const files = getLastTranscribedOutputFiles();
  files.forEach(file => {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'transcribe-output-file-item';
    const displayName = formatFileNameMiddleTruncate ? formatFileNameMiddleTruncate(file.name, 24) : file.name;

    let badgeText = '';
    let badgeClass = 'file-badge';
    if (file.type === 'translated') {
      badgeText = t('transcribe.translatedSubtitle') || 'Translated';
      badgeClass += ' translated';
    } else if (file.type === 'original' || file.type === 'subtitle') {
      badgeText = t('transcribe.originalSubtitle') || 'Subtitle';
    } else if (file.type === 'text') {
      badgeText = t('transcribe.rawTranscriptText') || 'Text';
    } else if (file.type === 'json') {
      badgeText = 'JSON';
    } else if (file.type === 'csv') {
      badgeText = 'CSV';
    }

    item.innerHTML = `
      <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" style="flex-shrink:0;">
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
        <polyline points="14 2 14 8 20 8"/>
      </svg>
      <span class="file-name" title="${escapeHTML(file.path)}">${escapeHTML(displayName)}</span>
      ${badgeText ? `<span class="${badgeClass}">${escapeHTML(badgeText)}</span>` : ''}
    `;

    item.onclick = (e) => {
      e.stopPropagation();
      toggleOutputFilesDropdown(true);
      const openItem = () => {
        openFileInEditor(file.path).catch((err: any) => {
          const msg = (err && (err.message || err.toString())) || String(err);
          showNotification(t('toasts.openFileError', { error: msg }) || msg, "error");
        });
      };
      if (hasPendingTranscriptEdits()) {
        void flushPendingTranscriptEdits().then(openItem);
      } else {
        openItem();
      }
    };

    dropdown.appendChild(item);
  });
}

// ----------------- Transcribe Workflow Buttons State -----------------
export function getTranslatableOutputPath(): string | null {
  const subtitlePath = getLastTranscribedSubtitlePath();
  if (subtitlePath) return subtitlePath;

  const files = getLastTranscribedOutputFiles();
  const timedFile = files.find(f => {
    const lower = (f.name || f.path || '').toLowerCase();
    return lower.endsWith('.srt') || lower.endsWith('.vtt') || lower.endsWith('.lrc');
  });
  if (timedFile?.path) return timedFile.path;

  const txtFile = files.find(f => {
    const lower = (f.name || f.path || '').toLowerCase();
    return f.type === 'text' || lower.endsWith('.txt');
  });
  return txtFile?.path || null;
}

export function updateTranscribeWorkflowButtons(): void {
  if (typeof document === 'undefined') return;
  const btnOpenFolder = document.getElementById('btn-open-output-folder') as HTMLButtonElement | null;
  const btnOpenFile = document.getElementById('btn-open-output-file') as HTMLButtonElement | null;
  const chevronOpenFile = document.getElementById('chevron-open-output-file');
  const btnSendTranslate = document.getElementById('btn-send-to-translation') as HTMLButtonElement | null;
  const btnSendHardsub = document.getElementById('btn-transcribe-send-to-hardsub') as HTMLButtonElement | null;
  const btnCopy = document.getElementById('btn-copy-transcript') as HTMLButtonElement | null;

  const win = getGlobal();
  const isRunning = getIsTranscribingActive() || getIsBatchExtracting();

  const explicitOutputDir = getLastTranscribedOutputDir();
  const subtitlePath = getLastTranscribedSubtitlePath();
  const translatablePath = getTranslatableOutputPath();
  const outputFiles = getLastTranscribedOutputFiles();
  const effectiveOutputDir = explicitOutputDir || (subtitlePath ? getParentDir(subtitlePath) : (outputFiles[0]?.path ? getParentDir(outputFiles[0].path) : null));
  const hasOutputDir = !isRunning && Boolean(effectiveOutputDir);
  const hasSubtitle = !isRunning && Boolean(subtitlePath);
  const hasTranslatable = !isRunning && Boolean(translatablePath);
  const hasFiles = !isRunning && (outputFiles.length > 0 || Boolean(subtitlePath) || Boolean(translatablePath));
  const transcriptLines = win?.transcriptLines || [];
  const hasTranscript = !isRunning && Boolean((Array.isArray(transcriptLines) && transcriptLines.length > 0) || Boolean(subtitlePath) || Boolean(translatablePath));

  if (btnCopy) {
    btnCopy.disabled = !hasTranscript;
  }

  if (btnOpenFile) {
    btnOpenFile.disabled = !hasFiles;
    if (!hasFiles) {
      btnOpenFile.setAttribute('aria-expanded', 'false');
    }
    if (hasFiles && outputFiles.length > 1) {
      if (chevronOpenFile) chevronOpenFile.style.display = 'inline-block';
      btnOpenFile.title = '';
      btnOpenFile.removeAttribute?.('title');
      btnOpenFile.removeAttribute?.('data-i18n-title');
    } else if (hasFiles) {
      if (chevronOpenFile) chevronOpenFile.style.display = 'none';
      const fallbackPath = subtitlePath || translatablePath;
      const singleName =
        outputFiles.length === 1
          ? (
              outputFiles[0].name ||
              (outputFiles[0].path ? getBasename(outputFiles[0].path) : '') ||
              (fallbackPath ? getBasename(fallbackPath) : '')
            )
          : (fallbackPath ? getBasename(fallbackPath) : '');
      if (singleName) {
        btnOpenFile.title = `${t('transcribe.openFile')}: ${singleName}`;
      } else {
        btnOpenFile.title = '';
        btnOpenFile.removeAttribute?.('title');
      }
      btnOpenFile.removeAttribute('data-i18n-title');
    } else {
      if (chevronOpenFile) chevronOpenFile.style.display = 'none';
      btnOpenFile.setAttribute('title', t('transcribe.noSubGeneratedYet') || 'No generated subtitle yet');
      btnOpenFile.setAttribute('data-i18n-title', 'transcribe.noSubGeneratedYet');
    }
  }

  if (btnOpenFolder) {
    btnOpenFolder.disabled = !hasOutputDir;
    if (hasOutputDir && effectiveOutputDir) {
      btnOpenFolder.title = isolateLtr(effectiveOutputDir);
      btnOpenFolder.removeAttribute('data-i18n-title');
    } else {
      btnOpenFolder.setAttribute('title', t('transcribe.noOutputDirYet') || 'No output folder available yet');
      btnOpenFolder.setAttribute('data-i18n-title', 'transcribe.noOutputDirYet');
    }
  }

  if (btnSendTranslate) {
    btnSendTranslate.disabled = !hasTranslatable;
    if (hasTranslatable) {
      btnSendTranslate.removeAttribute('title');
      btnSendTranslate.removeAttribute('data-i18n-title');
    } else {
      btnSendTranslate.setAttribute('title', t('transcribe.noSubGeneratedYet') || 'No generated subtitle yet');
      btnSendTranslate.setAttribute('data-i18n-title', 'transcribe.noSubGeneratedYet');
    }
  }

  if (btnSendHardsub) {
    btnSendHardsub.disabled = !hasSubtitle;
    if (hasSubtitle) {
      btnSendHardsub.removeAttribute('title');
      btnSendHardsub.removeAttribute('data-i18n-title');
    } else if (hasTranslatable) {
      btnSendHardsub.setAttribute(
        'title',
        t('transcribe.hardsubRequiresTimedSub') || 'Hardsub Studio requires timed subtitles (.srt, .vtt, .lrc)'
      );
      btnSendHardsub.setAttribute('data-i18n-title', 'transcribe.hardsubRequiresTimedSub');
    } else {
      btnSendHardsub.setAttribute('title', t('transcribe.noSubGeneratedYet') || 'No generated subtitle yet');
      btnSendHardsub.setAttribute('data-i18n-title', 'transcribe.noSubGeneratedYet');
    }
  }

  const btnSendStudio = document.getElementById('btn-send-to-studio') as HTMLButtonElement | null;
  if (btnSendStudio) {
    btnSendStudio.disabled = !hasTranslatable;
    if (!hasTranslatable) {
      btnSendStudio.setAttribute('aria-expanded', 'false');
    }
    if (hasTranslatable) {
      btnSendStudio.removeAttribute('title');
      btnSendStudio.removeAttribute('data-i18n-title');
    } else {
      btnSendStudio.setAttribute('title', t('transcribe.noSubGeneratedYet') || 'No generated subtitle yet');
      btnSendStudio.setAttribute('data-i18n-title', 'transcribe.noSubGeneratedYet');
    }
  }

  const btnConfidence = document.getElementById('btn-toggle-confidence') as HTMLButtonElement | null;
  if (btnConfidence) {
    const windowLinesHaveWords =
      Array.isArray(transcriptLines) &&
      transcriptLines.some((l: any) => Array.isArray(l?.words) && l.words.length > 0);
    const hideConfidenceBadge = () => {
      const btnBadge = document.getElementById('confidence-btn-badge');
      if (btnBadge) {
        btnBadge.textContent = '';
        btnBadge.style.display = 'none';
        btnBadge.classList.remove('is-critical');
      }
    };
    if (isRunning) {
      if (isConfidenceHighlightingActive()) {
        toggleConfidenceHighlighting(false);
      }
      btnConfidence.disabled = true;
      hideConfidenceBadge();
    } else if (hasTranscriptConfidenceData()) {
      syncConfidenceButtonAndReviewBar();
    } else if (windowLinesHaveWords) {
      syncConfidenceButtonAndReviewBar(transcriptLines);
    } else {
      if (isConfidenceHighlightingActive()) {
        toggleConfidenceHighlighting(false);
      }
      btnConfidence.disabled = true;
      hideConfidenceBadge();
      btnConfidence.title =
        t('transcribe.confidenceUnavailableTooltip') ||
        'Word-level confidence data is unavailable for this transcript';
    }
  }
}

// ----------------- Transcribe & Batch Action Buttons State -----------------
export function updateTranscribeActionButtons(isTranscribingParam?: boolean): void {
  if (typeof document === 'undefined') return;
  const win = getGlobal();

  if (typeof isTranscribingParam === 'boolean') {
    win.isTranscribing = isTranscribingParam;
    if (!isTranscribingParam) {
      batchProcessor.setIsExtracting(false);
    } else if (batchProcessor.getIsBatchMode()) {
      batchProcessor.setIsExtracting(true);
    }
  }

  const isTranscribing = Boolean(win.isTranscribing);
  const btnRun = document.getElementById('btn-run-transcribe') as HTMLButtonElement | null;
  const btnBatch = document.getElementById('btn-run-batch') as HTMLButtonElement | null;
  const btnRunSpan = btnRun?.querySelector('span');
  const btnBatchSpan = btnBatch?.querySelector('span');
  const cancelBtn = document.getElementById('btn-cancel-transcribe');
  const cancelBatchBtn = document.getElementById('btn-cancel-batch');

  const hasSingleMedia = Boolean(win.selectedMediaFile || win.wavPathForTranscription);
  const hasBatchMedia = Array.isArray(batchProcessor.getItems()) && batchProcessor.getItems().length > 0;
  const isBatchExtracting = batchProcessor.getIsExtracting();
  const isPreflightingBatch =
    typeof batchProcessor.getIsPreflighting === 'function' && batchProcessor.getIsPreflighting();
  const isPreflightingSingle = Boolean(
    win.transcribePipeline &&
    typeof win.transcribePipeline.getIsPreflighting === 'function' &&
    win.transcribePipeline.getIsPreflighting()
  );

  if (btnRun) {
    const canRun = !isTranscribing && !isPreflightingSingle && hasSingleMedia;
    btnRun.disabled = !canRun;
    const isScramblingRun = Boolean(btnRunSpan?.classList?.contains('text-scrambling'));
    if (isTranscribing) {
      const transcribingText = t('transcribe.transcribingWithAi') || t('transcribe.statusExtracting');
      btnRun.title = '';
      btnRun.removeAttribute?.('title');
      btnRun.removeAttribute?.('data-i18n-title');
      if (btnRunSpan) {
        btnRunSpan.setAttribute('data-i18n', 'transcribe.transcribingWithAi');
        if (!isScramblingRun) {
          btnRunSpan.textContent = transcribingText;
        }
      }
    } else if (!hasSingleMedia) {
      btnRun.title = t('toasts.noFileSelected');
      btnRun.setAttribute('data-i18n-title', 'toasts.noFileSelected');
      if (btnRunSpan) {
        btnRunSpan.setAttribute('data-i18n', 'transcribe.startAiExtraction');
        if (!isScramblingRun) {
          btnRunSpan.textContent = t('transcribe.startAiExtraction');
        }
      }
    } else {
      btnRun.title = '';
      btnRun.removeAttribute?.('title');
      btnRun.removeAttribute?.('data-i18n-title');
      if (btnRunSpan) {
        btnRunSpan.setAttribute('data-i18n', 'transcribe.startAiExtraction');
        if (!isScramblingRun) {
          btnRunSpan.textContent = t('transcribe.startAiExtraction');
        }
      }
    }
  }

  if (btnBatch) {
    const canRunBatch = !isBatchExtracting && !isPreflightingBatch && hasBatchMedia;
    btnBatch.disabled = !canRunBatch;
    const isScramblingBatch = Boolean(btnBatchSpan?.classList?.contains('text-scrambling'));
    if (isBatchExtracting) {
      const batchRunningText = t('transcribe.transcribingWithAi') || t('transcribe.batchRunning');
      btnBatch.title = '';
      btnBatch.removeAttribute?.('title');
      btnBatch.removeAttribute?.('data-i18n-title');
      if (btnBatchSpan) {
        btnBatchSpan.setAttribute('data-i18n', 'transcribe.transcribingWithAi');
        if (!isScramblingBatch) {
          btnBatchSpan.textContent = batchRunningText;
        }
      }
    } else if (!hasBatchMedia) {
      btnBatch.title = t('toasts.noFileSelected');
      btnBatch.setAttribute('data-i18n-title', 'toasts.noFileSelected');
      if (btnBatchSpan) {
        btnBatchSpan.setAttribute('data-i18n', 'transcribe.startBatchAiExtraction');
        if (!isScramblingBatch) {
          btnBatchSpan.textContent = t('transcribe.startBatchAiExtraction');
        }
      }
    } else {
      btnBatch.title = '';
      btnBatch.removeAttribute?.('title');
      btnBatch.removeAttribute?.('data-i18n-title');
      if (btnBatchSpan) {
        btnBatchSpan.setAttribute('data-i18n', 'transcribe.startBatchAiExtraction');
        if (!isScramblingBatch) {
          btnBatchSpan.textContent = t('transcribe.startBatchAiExtraction');
        }
      }
    }
  }

  if (cancelBtn) {
    const cancelSpan = cancelBtn.querySelector('span');
    if (cancelSpan) {
      cancelSpan.setAttribute('data-i18n', 'transcribe.cancelTranscription');
      if (!cancelSpan.classList?.contains('text-scrambling')) {
        cancelSpan.textContent = t('transcribe.cancelTranscription');
      }
    }
  }
  if (cancelBatchBtn) {
    const cancelBatchSpan = cancelBatchBtn.querySelector('span');
    if (cancelBatchSpan) {
      cancelBatchSpan.setAttribute('data-i18n', 'transcribe.cancelBatch');
      if (!cancelBatchSpan.classList?.contains('text-scrambling')) {
        cancelBatchSpan.textContent = t('transcribe.cancelBatch');
      }
    }
  }
}

// ----------------- Studio Bridging (Translation & Hardsub) -----------------
export const SUPPORTED_COMPANION_VIDEO_EXTENSIONS: string[] = [
  '.mp4', '.mkv', '.avi', '.mov', '.flv', '.webm', '.m4v', '.wmv',
  '.ts', '.mts', '.m2ts', '.3gp', '.3g2', '.mpeg', '.mpg', '.vob', '.ogv', '.f4v'
];

export function isSupportedVideoFile(filePath: string | null | undefined): boolean {
  if (!filePath || typeof filePath !== 'string') return false;
  const lower = filePath.trim().toLowerCase();
  return SUPPORTED_COMPANION_VIDEO_EXTENSIONS.some(ext => lower.endsWith(ext));
}

export async function sendTranscribeToTranslationStudio(): Promise<void> {
  toggleWorkflowDropdown(true);
  const subToLoad = getTranslatableOutputPath();
  if (!subToLoad) {
    showNotification(t('transcribe.noSubGeneratedYet') || 'No generated subtitle yet', 'error');
    return;
  }

  if (hasPendingTranscriptEdits()) {
    await flushPendingTranscriptEdits();
  }

  const win = getGlobal();
  const controller = win.translationStudioController;
  if (controller && (controller.state?.isTranslating || controller.isStartingTranslation)) {
    showNotification(t('translate.translating') || 'Translation is currently in progress.', 'info');
    if (typeof win.switchView === 'function') {
      win.switchView('translate');
    }
    return;
  }
  if (controller && typeof controller.loadSubtitleFile === 'function') {
    const loaded = await controller.loadSubtitleFile(subToLoad);
    const isLoaded = loaded !== false && (!controller.state || controller.state.subtitlePath === subToLoad);
    const videoToLoad = getLastTranscribedVideoPath();
    if (isLoaded && videoToLoad && typeof controller.setCompanionVideo === 'function') {
      if (isSupportedVideoFile(videoToLoad)) {
        controller.setCompanionVideo(videoToLoad);
      }
    }
  }

  if (typeof win.switchView === 'function') {
    win.switchView('translate');
  }
}

export function sendTranscribeToHardsubStudio(): Promise<void> | void {
  toggleWorkflowDropdown(true);
  const subToLoad = getLastTranscribedSubtitlePath();
  if (!subToLoad) {
    showNotification(t('transcribe.noSubGeneratedYet') || 'No generated subtitle yet', 'error');
    return;
  }

  const win = getGlobal();
  let videoToLoad = getLastTranscribedVideoPath() || '';
  if (videoToLoad && !isSupportedVideoFile(videoToLoad)) {
    videoToLoad = '';
  }

  const executeTransfer = () => {
    const controller = win.hardsubController;
    if (controller && typeof controller.prefillFilePaths === 'function') {
      controller.prefillFilePaths(videoToLoad, subToLoad);
    }

    if (typeof win.switchView === 'function') {
      win.switchView('hardsub');
    }
  };

  if (hasPendingTranscriptEdits()) {
    return flushPendingTranscriptEdits().then(executeTransfer);
  }
  executeTransfer();
}

// ----------------- Document Click Outside & Keydown Listeners -----------------
if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  document.addEventListener('click', (e) => {
    const fileGroup = document.getElementById('transcribe-output-file-group');
    if (fileGroup && !fileGroup.contains(e.target as Node)) {
      toggleOutputFilesDropdown(true);
    }
    const workflowGroup = document.getElementById('transcribe-workflow-group');
    if (workflowGroup && !workflowGroup.contains(e.target as Node)) {
      toggleWorkflowDropdown(true);
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      toggleOutputFilesDropdown(true);
      toggleWorkflowDropdown(true);
    }
  });
}

// ----------------- Window Global Bindings -----------------
export function syncWorkflowBridgeWindowBindings(): void {
  const win = getGlobal();
  if (!win) return;

  try {
    Object.defineProperties(win, {
      lastTranscribedSubtitlePath: {
        get() { return lastTranscribedSubtitlePath; },
        set(val: string | null) { setLastTranscribedSubtitlePath(val); },
        configurable: true
      },
      lastTranscribedVideoPath: {
        get() { return lastTranscribedVideoPath; },
        set(val: string | null) { setLastTranscribedVideoPath(val); },
        configurable: true
      },
      lastTranscribedOutputDir: {
        get() { return lastTranscribedOutputDir; },
        set(val: string | null) { setLastTranscribedOutputDir(val); },
        configurable: true
      },
      lastTranscribedOutputFiles: {
        get() { return [...lastTranscribedOutputFiles]; },
        set(val: any[]) { setLastTranscribedOutputFiles(val); },
        configurable: true
      }
    });
  } catch {
    win.lastTranscribedSubtitlePath = lastTranscribedSubtitlePath;
    win.lastTranscribedVideoPath = lastTranscribedVideoPath;
    win.lastTranscribedOutputDir = lastTranscribedOutputDir;
    win.lastTranscribedOutputFiles = lastTranscribedOutputFiles;
  }
  win.handleOutputFileButtonClick = handleOutputFileButtonClick;
  win.toggleOutputFilesDropdown = toggleOutputFilesDropdown;
  win.renderOutputFilesDropdown = renderOutputFilesDropdown;
  win.handleSendToStudioButtonClick = handleSendToStudioButtonClick;
  win.toggleWorkflowDropdown = toggleWorkflowDropdown;
  win.updateTranscribeWorkflowButtons = updateTranscribeWorkflowButtons;
  win.updateTranscribeActionButtons = updateTranscribeActionButtons;
  win.sendTranscribeToTranslationStudio = sendTranscribeToTranslationStudio;
  win.sendTranscribeToHardsubStudio = sendTranscribeToHardsubStudio;
}

if (typeof window !== 'undefined') {
  syncWorkflowBridgeWindowBindings();
}

export const workflowBridge = {
  getLastTranscribedSubtitlePath,
  setLastTranscribedSubtitlePath,
  getTranslatableOutputPath,
  getLastTranscribedVideoPath,
  setLastTranscribedVideoPath,
  getLastTranscribedOutputDir,
  setLastTranscribedOutputDir,
  getLastTranscribedOutputFiles,
  setLastTranscribedOutputFiles,
  handleOutputFileButtonClick,
  toggleOutputFilesDropdown,
  renderOutputFilesDropdown,
  handleSendToStudioButtonClick,
  toggleWorkflowDropdown,
  updateTranscribeWorkflowButtons,
  updateTranscribeActionButtons,
  sendTranscribeToTranslationStudio,
  sendTranscribeToHardsubStudio,
  SUPPORTED_COMPANION_VIDEO_EXTENSIONS,
  isSupportedVideoFile,
  syncWindowBindings: syncWorkflowBridgeWindowBindings
};

export default workflowBridge;
