// Native OS Controls, Titlebar Management, Taskbar Progress, Clipboard, and File Helpers
import { t, getLanguage, applyContentDirection, clearContentDirection } from '../i18n/index';
import { formatLocalizedNumber } from '../i18n/formatters';
import { showNotification, showConfirmModal } from './appModal';
import type { SettingsState } from './settingsManager';

if (typeof window === 'undefined') {
  (globalThis as any).window = globalThis;
}

declare global {
  interface Window {
    getBasename: (path: string) => string;
    getParentDir: (path: string) => string;
    splitFileNameAndExt: (filename: string) => { base: string; ext: string };
    formatFileNameMiddleTruncate: (filename: string, maxLength?: number) => string;
    updateMediaCardName: (path: string | null) => void;
    formatLocalizedTimeDuration: (secondsVal: number | string | null | undefined) => string;
    setTranscribeStatusBadge: (statusClass: string, text: string) => void;
    setTranscribeHudCancelling: (isBatch?: boolean) => TranscribeHudCancellingSnapshot | null;
    restoreTranscribeHudRunning: (isBatch?: boolean, snapshot?: TranscribeHudCancellingSnapshot | null) => void;
    showTranscribeCancelledHud: (isBatch?: boolean, autoHideMs?: number) => void;
    cancelPendingTranscribeHudHide: () => void;
    copyToClipboard: (text: any) => Promise<void>;
    openFileInEditor: (filePath: string) => Promise<void>;
    showInFolder: (filePath: string) => Promise<void>;
    isTranscriptionRunning: boolean;
    isTranslationRunning: boolean;
    isHardsubRunning: boolean;
    isDownloadingModelRunning: boolean;
    hasActiveBackgroundJob: () => boolean;
    updateTaskbarProgress: (progressFraction: number, active: boolean, statusType?: string) => void;
    setupTitlebar: () => void;
    flushPendingSettingsOnUnload?: () => Promise<void> | void;
    settingsState: SettingsState | null;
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

const invoke = async (cmd: string, args?: any): Promise<any> => {
  const inv = getTauriInvoke();
  if (inv) return inv(cmd, args);
  throw new Error(`Tauri invoke not available for ${cmd}`);
};

// ----------------- Path & File Name Helpers -----------------
export function getBasename(path: string): string {
  if (!path) return '';
  return path.replace(/\\/g, '/').split('/').pop() || '';
}

export function getParentDir(path: string): string {
  if (!path) return '';
  const clean = path.trim();
  const lastSlash = Math.max(clean.lastIndexOf('/'), clean.lastIndexOf('\\'));
  if (lastSlash === 0) return '/';
  if (clean.length >= 3 && clean[1] === ':' && lastSlash === 2) {
    return clean.substring(0, 3);
  }
  return lastSlash > 0 ? clean.substring(0, lastSlash) : '';
}

export function splitFileNameAndExt(filename: string): { base: string; ext: string } {
  if (!filename) return { base: '', ext: '' };
  const match = filename.match(/^(.+?)(\.[a-zA-Z]{2,5}\.[a-zA-Z0-9]{2,4}|\.[a-zA-Z0-9]{2,5})$/);
  if (match) {
    return { base: match[1], ext: match[2] };
  }
  const lastDot = filename.lastIndexOf('.');
  if (lastDot > 0) {
    return { base: filename.substring(0, lastDot), ext: filename.substring(lastDot) };
  }
  return { base: filename, ext: '' };
}

export function formatFileNameMiddleTruncate(filename: string, maxLength = 26): string {
  if (!filename || typeof filename !== 'string') return '';
  if (filename.length <= maxLength) return filename;

  const { base, ext } = splitFileNameAndExt(filename);
  
  if (ext && ext.length > 0 && ext.length <= 10) {
    const availableForBase = maxLength - ext.length - 1; // 1 char for ellipsis '…'
    if (availableForBase >= 4 && base.length > availableForBase) {
      const frontChars = Math.ceil(availableForBase * 0.6);
      const backChars = availableForBase - frontChars;
      return `${base.slice(0, frontChars)}…${base.slice(base.length - backChars)}${ext}`;
    }
  }

  const available = maxLength - 1;
  const frontChars = Math.ceil(available / 2);
  const backChars = available - frontChars;
  return `${filename.slice(0, frontChars)}…${filename.slice(filename.length - backChars)}`;
}

export function updateMediaCardName(path: string | null): void {
  if (typeof document === 'undefined') return;

  const nameEl = document.getElementById('lbl-file-name');
  if (!nameEl) return;
  if (path) {
    const name = getBasename(path);
    if (typeof nameEl.removeAttribute === 'function') {
      nameEl.removeAttribute('data-i18n');
    }
    nameEl.textContent = name;
    applyContentDirection(nameEl, name);
  } else {
    if (typeof nameEl.setAttribute === 'function') {
      nameEl.setAttribute('data-i18n', 'transcribe.noFileLoaded');
    }
    nameEl.textContent = t('transcribe.noFileLoaded');
    clearContentDirection(nameEl);
  }
}

// ----------------- Time Duration & Transcribe Status Badge -----------------
export function formatLocalizedTimeDuration(secondsVal: number | string | null | undefined): string {
  if (secondsVal === undefined || secondsVal === null || secondsVal === '') return '';
  const num = typeof secondsVal === 'number' ? secondsVal : parseFloat(secondsVal);
  if (!Number.isFinite(num) || num < 0) return '';

  const lang = getLanguage();

  if (num >= 59.95) {
    const totalSec = Math.round(num);
    const hours = Math.floor(totalSec / 3600);
    const minutes = Math.floor((totalSec % 3600) / 60);
    const seconds = totalSec % 60;

    if (hours > 0) {
      const hStr = formatLocalizedNumber(hours, lang, 0);
      const mStr = formatLocalizedNumber(minutes, lang, 0);
      if (minutes > 0 && seconds > 0) {
        const sStr = formatLocalizedNumber(seconds, lang, 0);
        return t('transcribe.durationHoursMinutesSeconds', { hours: hStr, minutes: mStr, seconds: sStr });
      } else if (minutes > 0) {
        return t('transcribe.durationHoursMinutes', { hours: hStr, minutes: mStr });
      }
      return t('transcribe.durationHours', { hours: hStr });
    }

    if (minutes > 0) {
      const mStr = formatLocalizedNumber(minutes, lang, 0);
      if (seconds > 0) {
        const sStr = formatLocalizedNumber(seconds, lang, 0);
        return t('transcribe.durationMinutesSeconds', { minutes: mStr, seconds: sStr });
      }
      return t('transcribe.durationMinutes', { minutes: mStr });
    }
  }

  // Under 60 seconds: whole numbers format without decimal; fractions format with 1 decimal
  const hasFraction = Math.abs(num - Math.round(num)) >= 0.05;
  const secStr = hasFraction
    ? formatLocalizedNumber(num, lang, 1)
    : formatLocalizedNumber(Math.round(num), lang, 0);

  return (
    t('transcribe.durationSeconds', { seconds: secStr }) ||
    t('common.durationSeconds', { seconds: secStr }) ||
    `${secStr}s`
  );
}

const TRANSCRIBE_CANCELLED_HUD_AUTO_HIDE_MS = 2500;
const NON_IDLE_HUD_BADGE_CLASSES = new Set(['active', 'complete', 'cancelled', 'warning']);
let _cancelledHudTimer: ReturnType<typeof setTimeout> | null = null;
let _cancelledHudSeq = 0;

export interface TranscribeHudCancellingSnapshot {
  msgText: string | null;
  msgI18nKey: string | null;
  hadIndeterminate: boolean;
}

function updateRadialHudMessage(i18nKey: string): void {
  if (typeof document === 'undefined') return;
  const msgEl = document.getElementById('lbl-radial-msg') as HTMLElement | null;
  if (!msgEl) return;
  if (msgEl.dataset) {
    delete (msgEl.dataset as any).batchSummarySuccess;
    delete (msgEl.dataset as any).batchSummaryTotal;
    delete (msgEl.dataset as any).batchSummarySkipped;
    delete (msgEl.dataset as any).statusCompleted;
  }
  if (typeof msgEl.setAttribute === 'function') {
    msgEl.setAttribute('data-i18n', i18nKey);
  }
  msgEl.textContent = t(i18nKey);
}

/**
 * Cancels any pending auto-hide timer for the cancelled telemetry HUD state.
 */
export function cancelPendingTranscribeHudHide(): void {
  _cancelledHudSeq++;
  if (_cancelledHudTimer !== null) {
    clearTimeout(_cancelledHudTimer);
    _cancelledHudTimer = null;
  }
}

export function setTranscribeStatusBadge(statusClass: string, i18nKey?: string, fallbackText?: string): void {
  if (NON_IDLE_HUD_BADGE_CLASSES.has(statusClass)) {
    cancelPendingTranscribeHudHide();
  }
  if (typeof document === 'undefined') return;

  const badge = document.getElementById('hud-status-badge');
  const textEl = document.getElementById('hud-status-text');
  const pulseDot = document.getElementById('hud-pulse-dot');
  if (badge) {
    badge.className = `transcribe-status-badge ${statusClass || ''}`.trim();
    if (badge.style) badge.style.display = 'inline-flex';
  }
  const localized = (i18nKey ? t(i18nKey) : '') || fallbackText || '';
  if (textEl) {
    if (i18nKey && typeof textEl.setAttribute === 'function') textEl.setAttribute('data-i18n', i18nKey);
    else if (typeof textEl.removeAttribute === 'function') textEl.removeAttribute('data-i18n');
    textEl.textContent = localized;
  } else if (badge) {
    if (i18nKey && typeof badge.setAttribute === 'function') badge.setAttribute('data-i18n', i18nKey);
    badge.textContent = localized;
  }
  if (pulseDot?.classList) {
    if (statusClass === 'active') {
      pulseDot.classList.add('active');
    } else {
      pulseDot.classList.remove('active');
    }
  }
}

/**
 * Switches the telemetry HUD immediately into an in-flight cancelling state
 * without emitting an intrusive toast notification, returning a snapshot so
 * a failed cancel request can restore the prior HUD state cleanly.
 */
export function setTranscribeHudCancelling(isBatch = false): TranscribeHudCancellingSnapshot | null {
  cancelPendingTranscribeHudHide();
  if (typeof document === 'undefined') return null;

  const fillBar = document.getElementById('progress-linear-fill');
  const hadIndeterminate = Boolean(fillBar?.classList?.contains?.('indeterminate'));
  if (fillBar?.classList) fillBar.classList.remove('indeterminate');

  const msgEl = document.getElementById('lbl-radial-msg') as HTMLElement | null;
  const snapshot: TranscribeHudCancellingSnapshot | null = msgEl
    ? {
        msgText: typeof msgEl.textContent === 'string' ? msgEl.textContent : null,
        msgI18nKey: typeof msgEl.getAttribute === 'function' ? msgEl.getAttribute('data-i18n') : null,
        hadIndeterminate
      }
    : hadIndeterminate
      ? { msgText: null, msgI18nKey: null, hadIndeterminate }
      : null;

  const key = isBatch ? 'transcribe.aborting' : 'transcribe.cancelling';
  setTranscribeStatusBadge('', key);
  updateRadialHudMessage(key);
  return snapshot;
}

function isHudElementInCancellingState(el: HTMLElement | null, cancellingKey: string): boolean {
  if (!el) return true;
  const currentI18n = typeof el.getAttribute === 'function' ? el.getAttribute('data-i18n') : null;
  return currentI18n !== null ? currentI18n === cancellingKey : el.textContent === t(cancellingKey);
}

/**
 * Restores the telemetry HUD back to an active running state if a cancel
 * invocation fails, avoiding overwriting newer progress updates received
 * while the cancel request was in flight.
 */
export function restoreTranscribeHudRunning(
  isBatch = false,
  snapshot?: TranscribeHudCancellingSnapshot | null
): void {
  const fallbackKey = isBatch ? 'transcribe.batchRunning' : 'transcribe.statusExtracting';
  const cancellingKey = isBatch ? 'transcribe.aborting' : 'transcribe.cancelling';
  if (typeof document === 'undefined') {
    setTranscribeStatusBadge('active', fallbackKey);
    return;
  }

  const msgEl = document.getElementById('lbl-radial-msg') as HTMLElement | null;
  const badgeStatusEl = (document.getElementById('hud-status-text') ||
    document.getElementById('hud-status-badge')) as HTMLElement | null;
  const isStillCancelling =
    isHudElementInCancellingState(msgEl, cancellingKey) &&
    isHudElementInCancellingState(badgeStatusEl, cancellingKey);

  if (!isStillCancelling) return;

  setTranscribeStatusBadge('active', fallbackKey);

  if (msgEl) {
    if (snapshot?.msgI18nKey && snapshot.msgI18nKey !== cancellingKey) {
      if (typeof msgEl.setAttribute === 'function') {
        msgEl.setAttribute('data-i18n', snapshot.msgI18nKey);
      }
      msgEl.textContent = snapshot.msgText || t(snapshot.msgI18nKey);
    } else if (snapshot && !snapshot.msgI18nKey && snapshot.msgText) {
      if (typeof msgEl.removeAttribute === 'function') {
        msgEl.removeAttribute('data-i18n');
      }
      msgEl.textContent = snapshot.msgText;
    } else {
      updateRadialHudMessage(fallbackKey);
    }
  }

  if (snapshot?.hadIndeterminate) {
    const fillBar = document.getElementById('progress-linear-fill');
    if (fillBar?.classList) fillBar.classList.add('indeterminate');
  }
}

/**
 * Displays a calm, inline cancelled state in the telemetry HUD for a short duration
 * before collapsing back to standing-by, replacing popup toast notifications.
 */
export function showTranscribeCancelledHud(
  isBatch = false,
  autoHideMs = TRANSCRIBE_CANCELLED_HUD_AUTO_HIDE_MS
): void {
  cancelPendingTranscribeHudHide();
  if (typeof document === 'undefined') return;

  const telemetryCard = document.getElementById('telemetry-hud-card');
  if (telemetryCard?.style) telemetryCard.style.display = 'block';

  const fillBar = document.getElementById('progress-linear-fill');
  if (fillBar) {
    if (fillBar.style) fillBar.style.width = '0%';
    if (fillBar.classList) fillBar.classList.remove('indeterminate');
  }

  const pctEl = document.getElementById('lbl-radial-pct');
  if (pctEl) {
    if (typeof pctEl.removeAttribute === 'function') pctEl.removeAttribute('data-i18n');
    pctEl.textContent = '0%';
  }

  const metricsEl = document.getElementById('transcribe-metrics');
  if (metricsEl?.style) metricsEl.style.display = 'none';

  setTranscribeStatusBadge('', 'transcribe.cancelled');
  updateRadialHudMessage(isBatch ? 'transcribe.batchExtractionCancelled' : 'transcribe.statusCancelled');

  if (autoHideMs <= 0) return;

  const seq = _cancelledHudSeq;
  _cancelledHudTimer = setTimeout(() => {
    _cancelledHudTimer = null;
    if (seq !== _cancelledHudSeq) return;
    if (getIsTranscribingActive() || getIsBatchExtracting() || getIsPreflightingActive()) return;
    if (typeof document === 'undefined') return;

    const card = document.getElementById('telemetry-hud-card');
    if (card?.style) card.style.display = 'none';
    setTranscribeStatusBadge('', 'transcribe.standingBy');
    updateRadialHudMessage('transcribe.standingBy');
  }, autoHideMs);
}

// ----------------- Native Clipboard & Editor Open -----------------
export async function copyToClipboard(text: any): Promise<void> {
  const cleanText = (text === null || text === undefined) ? '' : String(text);
  let lastError: any = null;

  // 1. Direct native Rust backend IPC
  try {
    const inv = getTauriInvoke();
    if (inv) {
      await inv('copy_to_clipboard', { text: cleanText });
      return;
    }
  } catch (err) {
    lastError = err;
    console.warn('[Clipboard] Native copy_to_clipboard command failed, trying plugin:', err);
  }

  // 2. Preferred Native IPC via Tauri Plugin Clipboard Manager
  try {
    const inv = getTauriInvoke();
    if (inv) {
      await inv('plugin:clipboard-manager|write_text', { text: cleanText });
      return;
    }
  } catch (err) {
    lastError = err;
    console.warn('[Clipboard] Tauri plugin IPC command failed, trying next provider:', err);
  }

  // 3. Global Tauri Plugin Object
  try {
    const win = getGlobal();
    const tauriClipboard = (win.__TAURI__ && win.__TAURI__.clipboardManager) || null;
    if (tauriClipboard && typeof tauriClipboard.writeText === 'function') {
      await tauriClipboard.writeText(cleanText);
      return;
    }
  } catch (err) {
    lastError = err;
    console.warn('[Clipboard] window.__TAURI__.clipboardManager failed:', err);
  }

  // 4. Web Navigator Clipboard API
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(cleanText);
      return;
    }
  } catch (err) {
    lastError = err;
    console.warn('[Clipboard] navigator.clipboard.writeText failed:', err);
  }

  // 5. Fallback: Hidden Textarea with document.execCommand('copy')
  try {
    if (typeof document !== 'undefined' && document.body) {
      const textarea = document.createElement('textarea');
      textarea.value = cleanText;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.top = '-9999px';
      textarea.style.left = '-9999px';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.focus();
      textarea.select();
      const successful = document.execCommand('copy');
      document.body.removeChild(textarea);
      if (successful) return;
    }
  } catch (err) {
    lastError = err;
    console.warn('[Clipboard] document.execCommand copy fallback failed:', err);
  }

  const errDetail = (lastError && (lastError.message || String(lastError))) || 'No clipboard provider available.';
  throw new Error(`Failed to copy to clipboard: ${errDetail}`);
}

export async function openFileInEditor(filePath: string): Promise<void> {
  if (!filePath) return;
  try {
    await invoke('open_file_in_editor', { filePath });
  } catch (err) {
    console.warn("open_file_in_editor fallback to opener plugin:", err);
    try {
      await invoke('plugin:opener|open_path', { path: filePath });
    } catch (e2) {
      const msg = (err && ((err as any).message || (err as any).toString())) || String(err);
      showNotification(t('toasts.openFileError', { error: msg }), "error");
    }
  }
}

export async function showInFolder(filePath: string): Promise<void> {
  if (!filePath) return;
  try {
    await invoke('show_in_folder', { filePath });
  } catch (err) {
    console.warn("show_in_folder fallback to opener / openFileInEditor:", err);
    try {
      await invoke('plugin:opener|reveal_item_in_dir', { path: filePath });
    } catch {
      const parentDir = getParentDir(filePath);
      await openFileInEditor(parentDir || filePath);
    }
  }
}

// ----------------- Background Job Tracking & Taskbar Progress -----------------
let isTranscriptionRunningState = false;
let isTranslationRunningState = false;
let isHardsubRunningState = false;
let isDownloadingModelRunningState = false;

export function getIsTranscriptionRunning(): boolean {
  return isTranscriptionRunningState;
}

export function setIsTranscriptionRunning(val: boolean): void {
  isTranscriptionRunningState = Boolean(val);
}

export function getIsTranslationRunning(): boolean {
  return isTranslationRunningState;
}

export function setIsTranslationRunning(val: boolean): void {
  isTranslationRunningState = Boolean(val);
}

export function getIsHardsubRunning(): boolean {
  return isHardsubRunningState;
}

export function setIsHardsubRunning(val: boolean): void {
  isHardsubRunningState = Boolean(val);
}

export function getIsDownloadingModelRunning(): boolean {
  return isDownloadingModelRunningState;
}

export function setIsDownloadingModelRunning(val: boolean): void {
  isDownloadingModelRunningState = Boolean(val);
}

export function getIsBatchExtracting(): boolean {
  const win = getGlobal();
  return Boolean(
    win && (
      win.isBatchExtracting ||
      (win.batchProcessor && typeof win.batchProcessor.getIsExtracting === 'function' && win.batchProcessor.getIsExtracting())
    )
  );
}

export function getIsTranscribingActive(): boolean {
  const win = getGlobal();
  return Boolean(
    win && (
      (typeof win.getIsTranscribing === 'function' ? win.getIsTranscribing() : false) ||
      win.isTranscribing ||
      (win.transcribePipeline && typeof win.transcribePipeline.getIsTranscribing === 'function' && win.transcribePipeline.getIsTranscribing())
    )
  );
}

export function getIsPreflightingActive(): boolean {
  const win = getGlobal();
  return Boolean(
    win && (
      (win.transcribePipeline && typeof win.transcribePipeline.getIsPreflighting === 'function' && win.transcribePipeline.getIsPreflighting()) ||
      (win.batchProcessor && typeof win.batchProcessor.getIsPreflighting === 'function' && win.batchProcessor.getIsPreflighting())
    )
  );
}

export function hasActiveBackgroundJob(): boolean {
  return !!(
    getIsTranscriptionRunning() ||
    getIsTranscribingActive() ||
    getIsPreflightingActive() ||
    getIsTranslationRunning() ||
    getIsHardsubRunning() ||
    getIsDownloadingModelRunning() ||
    getIsBatchExtracting()
  );
}

let _taskbarErrorResetTimer: ReturnType<typeof setTimeout> | null = null;

export function updateTaskbarProgress(progressFraction: number, active: boolean, statusType = 'normal'): void {
  if (_taskbarErrorResetTimer !== null) {
    clearTimeout(_taskbarErrorResetTimer);
    _taskbarErrorResetTimer = null;
  }

  const win = getGlobal();
  if (win.__TAURI__ && win.__TAURI__.window) {
    try {
      const { getCurrentWindow } = win.__TAURI__.window;
      const appWin = getCurrentWindow();
      if (!appWin || typeof appWin.setProgressBar !== 'function') return;

      if (statusType === 'error') {
        appWin.setProgressBar({ status: 'error', progress: 100 }).catch(() => {});
        _taskbarErrorResetTimer = setTimeout(() => {
          _taskbarErrorResetTimer = null;
          appWin.setProgressBar({ status: 'none' }).catch(() => {});
        }, 4000);
      } else if (active) {
        const pct = Math.min(100, Math.max(0, Math.round((progressFraction || 0) * 100)));
        if (pct <= 0) {
          appWin.setProgressBar({ status: 'indeterminate' }).catch(() => {});
        } else {
          appWin.setProgressBar({ status: 'normal', progress: pct }).catch(() => {});
        }
      } else {
        appWin.setProgressBar({ status: 'none' }).catch(() => {});
      }
    } catch (e) {
      console.warn("Taskbar progress update failed:", e);
    }
  }
}

// ----------------- Titlebar Window Controls Binding -----------------
export function setupTitlebar(): void {
  if (typeof document === 'undefined') return;

  const minimizeBtn = document.getElementById('titlebar-minimize');
  const maximizeBtn = document.getElementById('titlebar-maximize');
  const closeBtn = document.getElementById('titlebar-close');

  if (!minimizeBtn || !maximizeBtn || !closeBtn) return;

  const win = getGlobal();
  if (win.__TAURI__ && win.__TAURI__.window) {
    try {
      const { getCurrentWindow } = win.__TAURI__.window;
      const appWindow = getCurrentWindow();

      minimizeBtn.addEventListener('click', () => {
        appWindow.minimize().catch((err: any) => console.error("Failed to minimize window:", err));
      });

      maximizeBtn.addEventListener('click', () => {
        appWindow.toggleMaximize().catch((err: any) => console.error("Failed to toggle maximize window:", err));
      });

      // Double-click titlebar to toggle maximize
      const titlebar = document.querySelector('.titlebar');
      if (titlebar) {
        titlebar.addEventListener('dblclick', (e: any) => {
          if (!e.target.closest('button')) {
            appWindow.toggleMaximize().catch((err: any) => console.error("Failed to toggle maximize window:", err));
          }
        });
      }

      const flushPendingSettingsBeforeExit = async (): Promise<void> => {
        if (typeof win.flushPendingSettingsOnUnload === 'function') {
          try {
            await win.flushPendingSettingsOnUnload();
          } catch (err) {
            console.warn('Failed to flush pending settings before exit:', err);
          }
        }
      };

      const requestSafeExit = async () => {
        const settingsState = win.settingsState || null;
        if (settingsState && settingsState.closeToTray) {
          await flushPendingSettingsBeforeExit();
          try {
            await invoke('hide_to_tray');
          } catch {
            appWindow.hide().catch((err: any) => console.error("Failed to hide window to tray:", err));
          }
          return;
        }

        if (hasActiveBackgroundJob()) {
          const confirmed = await showConfirmModal(
            t('modals.confirmExitTitle'),
            t('modals.confirmExitDesc'),
            t('modals.confirmExitBtn')
          );
          if (confirmed) {
            await flushPendingSettingsBeforeExit();
            try {
              await invoke('exit_app');
            } catch {
              appWindow.destroy().catch(() => appWindow.close());
            }
          }
        } else {
          await flushPendingSettingsBeforeExit();
          try {
            await invoke('exit_app');
          } catch {
            appWindow.close().catch((err: any) => console.error("Failed to close window:", err));
          }
        }
      };

      closeBtn.addEventListener('click', (e: MouseEvent) => {
        e.preventDefault();
        requestSafeExit();
      });

      if (typeof appWindow.onCloseRequested === 'function') {
        appWindow.onCloseRequested(async (event: any) => {
          event.preventDefault();
          requestSafeExit();
        });
      }
    } catch (e) {
      console.error("Failed to setup native Tauri window controls:", e);
    }
  } else {
    // Browser Mock / Fallback
    minimizeBtn.addEventListener('click', () => {
      showNotification("Minimize (Fallback Mock)", "info");
    });
    maximizeBtn.addEventListener('click', () => {
      showNotification("Toggle Maximize (Fallback Mock)", "info");
    });
    closeBtn.addEventListener('click', () => {
      showNotification("Close Application (Fallback Mock)", "info");
    });
  }
}

// ----------------- Synchronize Window Bindings -----------------
export function syncNativeWindowBindings(): void {
  const win = getGlobal();
  if (!win) return;

  win.getBasename = getBasename;
  win.getParentDir = getParentDir;
  win.splitFileNameAndExt = splitFileNameAndExt;
  win.formatFileNameMiddleTruncate = formatFileNameMiddleTruncate;
  win.updateMediaCardName = updateMediaCardName;
  win.formatLocalizedTimeDuration = formatLocalizedTimeDuration;
  win.setTranscribeStatusBadge = setTranscribeStatusBadge;
  win.setTranscribeHudCancelling = setTranscribeHudCancelling;
  win.restoreTranscribeHudRunning = restoreTranscribeHudRunning;
  win.showTranscribeCancelledHud = showTranscribeCancelledHud;
  win.cancelPendingTranscribeHudHide = cancelPendingTranscribeHudHide;
  win.copyToClipboard = copyToClipboard;
  win.openFileInEditor = openFileInEditor;
  win.showInFolder = showInFolder;
  win.hasActiveBackgroundJob = hasActiveBackgroundJob;
  win.getIsBatchExtracting = getIsBatchExtracting;
  win.getIsTranscribingActive = getIsTranscribingActive;
  win.getIsPreflightingActive = getIsPreflightingActive;
  win.updateTaskbarProgress = updateTaskbarProgress;
  win.setupTitlebar = setupTitlebar;

  try {
    Object.defineProperties(win, {
      isTranscriptionRunning: {
        get() { return isTranscriptionRunningState; },
        set(val: boolean) { isTranscriptionRunningState = Boolean(val); },
        configurable: true
      },
      isTranslationRunning: {
        get() { return isTranslationRunningState; },
        set(val: boolean) { isTranslationRunningState = Boolean(val); },
        configurable: true
      },
      isHardsubRunning: {
        get() { return isHardsubRunningState; },
        set(val: boolean) { isHardsubRunningState = Boolean(val); },
        configurable: true
      },
      isDownloadingModelRunning: {
        get() { return isDownloadingModelRunningState; },
        set(val: boolean) { isDownloadingModelRunningState = Boolean(val); },
        configurable: true
      }
    });
  } catch {
    win.isTranscriptionRunning = isTranscriptionRunningState;
    win.isTranslationRunning = isTranslationRunningState;
    win.isHardsubRunning = isHardsubRunningState;
    win.isDownloadingModelRunning = isDownloadingModelRunningState;
  }
}

if (typeof window !== 'undefined') {
  syncNativeWindowBindings();
}

export const nativeWindow = {
  getBasename,
  getParentDir,
  splitFileNameAndExt,
  truncateFileName: formatFileNameMiddleTruncate,
  updateMediaCardName,
  formatDuration: formatLocalizedTimeDuration,
  setStatusBadge: setTranscribeStatusBadge,
  setHudCancelling: setTranscribeHudCancelling,
  restoreHudRunning: restoreTranscribeHudRunning,
  showCancelledHud: showTranscribeCancelledHud,
  cancelPendingHudHide: cancelPendingTranscribeHudHide,
  copyToClipboard,
  openFileInEditor,
  showInFolder,
  isTranscriptionRunning: getIsTranscriptionRunning,
  setIsTranscriptionRunning,
  isTranslationRunning: getIsTranslationRunning,
  setIsTranslationRunning,
  isHardsubRunning: getIsHardsubRunning,
  setIsHardsubRunning,
  isDownloadingModelRunning: getIsDownloadingModelRunning,
  setIsDownloadingModelRunning,
  getIsBatchExtracting,
  getIsTranscribingActive,
  getIsPreflightingActive,
  hasActiveJob: hasActiveBackgroundJob,
  updateTaskbarProgress,
  setupTitlebar,
  syncWindowBindings: syncNativeWindowBindings
};
