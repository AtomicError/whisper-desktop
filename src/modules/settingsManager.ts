// Settings Engine, Hardware Accelerators, Model Scanning, Number Steppers, and Output Directory Management
import { t, getLanguage, setLanguage, isolateLtr, applyTextDirection } from '../i18n/index';
import { showNotification, showConfirmModal } from './appModal';
import { getBasename, openFileInEditor } from './nativeWindow';
import { applyMonochromeCanvas, applyHighContrast, applyTheme, switchTheme, applyUiZoom, clearPendingUiZoomSave } from './themeManager';
import { initLanguageSelects } from '../languageSelect';
import { invalidateModelStatusesCache } from './modelHub';
import type { ProviderConfig } from './translationProviders';
import type { ProbedMediaMetadata } from './transcribePipeline';
import {
  OUTPUT_FORMAT_KEYS,
  type OutputFormatKey,
  MAX_I32,
  canToggleOutputFormatOff,
  ensureAtLeastOneOutputFormat,
  getRecommendedThreadCount,
  normalizeDigitsToAscii,
  clampIntSettingValue,
  clampFloatSettingValue,
  formatMsToTimecode,
  evaluateCustomTimeRange,
  evaluateBatchTimeRange,
  computeTrimSliderState
} from './transcribeConfigHelpers';
import {
  clampConfidenceThreshold,
  CONFIDENCE_THRESHOLD_DEFAULT,
  CONFIDENCE_THRESHOLD_MIN,
  CONFIDENCE_THRESHOLD_MAX
} from './confidenceHelpers';
import {
  registerTranscribeDeckHost,
  setLatestWhisperEngineStatus,
  getLatestWhisperEngineStatus,
  formatWhisperEngineVersion,
  type EngineBinaryStatus,
  type SettingsState
} from './transcribeDeckHost';
import {
  resetQuickDeckState,
  resetQuickRangeModeIfZero,
  clearQuickRangeValidationError,
  collapseCustomMaxLenIfPreset,
  updateDeckScrollCue,
  syncQuickOutputFormatsUI,
  toggleQuickOutputFormat,
  updateTranscribeRangeVisibility,
  syncQuickTimeRangeUI,
  setQuickRangeMode,
  resetTranscribeTimeRange,
  validateAndApplyQuickTimeRange,
  capturePlayerTimeForRange,
  setQuickMaxLen,
  activateCustomMaxLen,
  stepQuickMaxLen,
  syncQuickAdvancedUI,
  applyRecommendedThreads,
  openTranscriptionSettings,
  toggleQuickVad,
  updateTranscribeUIConfigs,
  setupQuickConfigDeckEventListeners
} from './transcribeQuickDeck';

export {
  type SettingsState,
  OUTPUT_FORMAT_KEYS,
  type OutputFormatKey,
  canToggleOutputFormatOff,
  ensureAtLeastOneOutputFormat,
  getRecommendedThreadCount,
  formatMsToTimecode,
  evaluateCustomTimeRange,
  evaluateBatchTimeRange,
  computeTrimSliderState,
  updateDeckScrollCue,
  syncQuickOutputFormatsUI,
  toggleQuickOutputFormat,
  updateTranscribeRangeVisibility,
  syncQuickTimeRangeUI,
  setQuickRangeMode,
  resetTranscribeTimeRange,
  validateAndApplyQuickTimeRange,
  capturePlayerTimeForRange,
  setQuickMaxLen,
  activateCustomMaxLen,
  stepQuickMaxLen,
  syncQuickAdvancedUI,
  applyRecommendedThreads,
  openTranscriptionSettings,
  toggleQuickVad,
  updateTranscribeUIConfigs,
  setupQuickConfigDeckEventListeners
};

if (typeof window === 'undefined') {
  (globalThis as any).window = globalThis;
}

declare global {
  interface Window {
    settingsState: SettingsState | null;
    compiledBackends: Record<string, boolean>;
    activeSettingsCat: string;
    localScannedTransModels: string[];
    localScannedVadModels: string[];
    selectBackend: (backend: string, isInitialSelection?: boolean) => void;
    openModelsDirectory: () => Promise<void>;
    browseModelsDirectory: () => Promise<void>;
    switchSettingsCategory: (catName: string) => void;
    clearSettingsSearch: () => void;
    filterSettings: (query: string, immediate?: boolean) => void;
    confirmResetWhisperEngine: () => Promise<void>;
    incrementNumber: (inputId: string, step?: number, immediate?: boolean) => void;
    decrementNumber: (inputId: string, step?: number, immediate?: boolean) => void;
    scanAndPopulateModels: () => Promise<void>;
    toggleOutputDirCustomField: () => void;
    openCustomOutputDir: () => Promise<void>;
    browseOutputDir: () => Promise<void>;
    setTranscribeOutputDirMode: (mode: 'input_dir' | 'custom') => Promise<void>;
    browseTranscribeOutputDir: () => Promise<void>;
    updateTranscribeOutputDirUI: () => void;
    updateTranscribeUIConfigs: () => void;
    openTranscriptionSettings: () => void;
    toggleQuickVad: (forceVal?: boolean) => void;
    toggleQuickOutputFormat: (key: OutputFormatKey) => void;
    applyRecommendedThreads: () => Promise<void>;
    setQuickRangeMode: (mode: 'full' | 'custom') => void;
    resetTranscribeTimeRange: (save?: boolean) => void;
    updateTranscribeRangeVisibility: (isBatch: boolean) => void;
    validateAndApplyQuickTimeRange: (commit?: boolean) => boolean;
    capturePlayerTimeForRange: (target: 'start' | 'end') => void;
    setQuickMaxLen: (val: number, keepCustomOpen?: boolean) => void;
    activateCustomMaxLen: () => void;
    stepQuickMaxLen: (delta: number) => void;
    setConfidenceThresholdPreference: (val: number, save?: boolean) => number;
    adjustConfidenceThresholdPreference: (delta: number) => number;
    setConfidenceThreshold?: (percent: number, persist?: boolean) => number;
    syncQuickTimeRangeUI: (current?: SettingsState | null) => void;
    syncCustomSelects?: (updateOptions?: boolean, excludeLanguageSelects?: boolean) => void;
    markSettingsDirty: () => void;
    flushPendingModelCatalogChanges: () => boolean;
    saveCurrentSettings: (immediate?: boolean) => any;
    refreshSettings: () => Promise<void>;
    refreshBuildStatuses: () => Promise<void>;
    setupNumberInputControls: () => void;
    setupQuickConfigDeckEventListeners: () => void;
    populateProvidersDropdown: () => void;
    onProviderChanged: (keepCurrentTab?: boolean | string, skipTableRender?: boolean) => void;
    translationStudioController?: any;
    hardsubController?: any;
    updateFilterCounts: () => void;
    renderProvidersGrid: (providers?: ProviderConfig[] | null) => void;
    applyModelsFilterAndRender: (delay?: number) => void;
    switchView: (view: string) => void;
    flushPendingProviderGeneralChanges?: () => Promise<boolean> | null;
    hasPendingProviderGeneralChanges?: () => boolean;
    updateTranscribeWorkflowButtons: () => void;
    renderMediaMetadata: (meta: any) => void;
    probedMetadata: ProbedMediaMetadata | null;
    __TAURI__?: any;
  }
}

const getGlobal = (): any => (typeof window !== 'undefined' ? window : globalThis);

export const safeApplyDynamicDirection = (el: HTMLElement | null): void => {
  if (!el) return;
  const win = getGlobal();
  if (typeof win.applyDynamicDirection === 'function') {
    win.applyDynamicDirection(el);
  } else if (typeof applyTextDirection === 'function') {
    applyTextDirection(el);
  }
};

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

// ----------------- Global Settings States -----------------
export let settingsState: SettingsState | null = null;
export let compiledBackends: Record<string, boolean> = {};
export let activeSettingsCat: string = 'app';
export let localScannedTransModels: string[] = [];
export let localScannedVadModels: string[] = [];

let ffmpegBundledAvailable: boolean | null = null;
let whisperBundledAvailable: boolean | null = null;
let latestFFmpegStatus: EngineBinaryStatus | null = null;
let whisperEngineDetected = true;
let _buildStatusSeq = 0;
let _ffmpegStatusSeq = 0;
let _whisperStatusSeq = 0;

export function isFfmpegBundledAvailable(): boolean {
  return ffmpegBundledAvailable !== false;
}

export function isWhisperBundledAvailable(): boolean {
  return whisperBundledAvailable !== false;
}

export function isWhisperEngineDetected(): boolean {
  return whisperEngineDetected;
}

export function getSettingsState(): SettingsState | null {
  const win = getGlobal();
  if (win && win.settingsState !== undefined) {
    return win.settingsState;
  }
  return settingsState || null;
}

export function setSettingsState(state: SettingsState | null): void {
  settingsState = state;
  const win = getGlobal();
  if (win) {
    if (!Object.getOwnPropertyDescriptor(win, 'settingsState')?.set) {
      syncSettingsManagerWindowBindings();
    } else {
      try {
        win.settingsState = state;
      } catch {
        // fallback
      }
    }
  }
}

export function getCompiledBackends(): Record<string, boolean> {
  const win = getGlobal();
  if (win && win.compiledBackends !== undefined) {
    return win.compiledBackends;
  }
  return compiledBackends;
}

export function setCompiledBackends(backends: Record<string, boolean>): void {
  compiledBackends = backends && typeof backends === 'object' ? backends : {};
  const win = getGlobal();
  if (win) {
    if (!Object.getOwnPropertyDescriptor(win, 'compiledBackends')?.set) {
      syncSettingsManagerWindowBindings();
    } else {
      try {
        win.compiledBackends = compiledBackends;
      } catch {
        // fallback
      }
    }
  }
}

export function getActiveSettingsCat(): string {
  const win = getGlobal();
  if (win && win.activeSettingsCat !== undefined) {
    return win.activeSettingsCat;
  }
  return activeSettingsCat;
}

export function setActiveSettingsCat(cat: string): void {
  activeSettingsCat = typeof cat === 'string' ? cat : 'app';
  const win = getGlobal();
  if (win) {
    if (!Object.getOwnPropertyDescriptor(win, 'activeSettingsCat')?.set) {
      syncSettingsManagerWindowBindings();
    } else {
      try {
        win.activeSettingsCat = activeSettingsCat;
      } catch {
        // fallback
      }
    }
  }
}

export function getLocalScannedTransModels(): string[] {
  const win = getGlobal();
  if (win && win.localScannedTransModels !== undefined) {
    return win.localScannedTransModels;
  }
  return [...localScannedTransModels];
}

export function setLocalScannedTransModels(models: string[]): void {
  localScannedTransModels = Array.isArray(models) ? [...models] : [];
  const win = getGlobal();
  if (win) {
    if (!Object.getOwnPropertyDescriptor(win, 'localScannedTransModels')?.set) {
      syncSettingsManagerWindowBindings();
    } else {
      try {
        win.localScannedTransModels = localScannedTransModels;
      } catch {
        // fallback
      }
    }
  }
}

export function getLocalScannedVadModels(): string[] {
  const win = getGlobal();
  if (win && win.localScannedVadModels !== undefined) {
    return win.localScannedVadModels;
  }
  return [...localScannedVadModels];
}

export function setLocalScannedVadModels(models: string[]): void {
  localScannedVadModels = Array.isArray(models) ? [...models] : [];
  const win = getGlobal();
  if (win) {
    if (!Object.getOwnPropertyDescriptor(win, 'localScannedVadModels')?.set) {
      syncSettingsManagerWindowBindings();
    } else {
      try {
        win.localScannedVadModels = localScannedVadModels;
      } catch {
        // fallback
      }
    }
  }
}

// ----------------- Hardware Backends & Accelerators -----------------
export function selectBackend(backend: string, isInitialSelection = false): void {
  const current = getSettingsState();
  if (!isInitialSelection && current) {
    current.selectedBackend = backend;
    saveCurrentSettings();
    scanAndPopulateModels();
  }
  updateTranscribeUIConfigs();
}

export async function refreshBuildStatuses(): Promise<void> {
  if (typeof document === 'undefined') return;
  const buildSeq = ++_buildStatusSeq;

  const allBackends = [
    { key: 'Standard', label: (typeof t === 'function' && t('transcribe.backendCpu')) || 'CPU' },
    { key: 'Vulkan', label: (typeof t === 'function' && t('transcribe.backendVulkan')) || 'Vulkan GPU' },
    { key: 'OpenVINO', label: (typeof t === 'function' && t('transcribe.backendOpenvino')) || 'OpenVINO Intel' },
    { key: 'CUDA', label: (typeof t === 'function' && t('transcribe.backendCuda')) || 'NVIDIA CUDA' }
  ];

  const availableBackends: Array<{ key: string; label: string }> = [];
  const nextCompiledBackends: Record<string, boolean> = {};
  for (const b of allBackends) {
    let isCompiled = false;
    try {
      isCompiled = await invoke('check_build', { backend: b.key });
    } catch (e) {
      console.error(`Failed to check build for ${b.key}:`, e);
    }
    if (buildSeq !== _buildStatusSeq) return;
    nextCompiledBackends[b.key] = isCompiled;
    if (isCompiled) {
      availableBackends.push(b);
    }
  }

  Object.keys(compiledBackends).forEach(k => delete compiledBackends[k]);
  Object.assign(compiledBackends, nextCompiledBackends);

  whisperEngineDetected = availableBackends.length > 0;

  // Fallback to Standard CPU if no binaries reported compiled (defensive)
  if (availableBackends.length === 0) {
    compiledBackends['Standard'] = true;
    availableBackends.push(allBackends[0]);
  }

  const win = getGlobal();
  if (win) {
    win.compiledBackends = compiledBackends;
  }

  // Dynamically populate the Active Backend dropdown with ONLY compiled backends
  const dropdown = document.getElementById('opt-selectedBackend') as HTMLSelectElement | null;
  if (dropdown) {
    const current = getSettingsState();
    const currentSelected = current ? current.selectedBackend : dropdown.value;

    // Check if options changed to prevent redundant DOM replacements
    const currentOptKeys = Array.from(dropdown.options || []).map(o => o.value);
    const newOptKeys = availableBackends.map(b => b.key);
    const optionsChanged = currentOptKeys.length !== newOptKeys.length || !currentOptKeys.every((k, i) => k === newOptKeys[i]);

    if (optionsChanged) {
      dropdown.innerHTML = '';
      availableBackends.forEach(b => {
        const opt = document.createElement('option');
        opt.value = b.key;
        opt.textContent = b.label;
        dropdown.appendChild(opt);
      });
    }

    // Auto-fallback: if current selected backend is not available, choose the best available
    const isCurrentValid = availableBackends.some(b => b.key === currentSelected);
    if (!isCurrentValid) {
      const fallbackBackend = availableBackends.find(b => b.key === 'Vulkan')?.key || availableBackends[0].key;
      if (current) {
        current.selectedBackend = fallbackBackend;
        saveCurrentSettings();
        scanAndPopulateModels();
      }
      dropdown.value = fallbackBackend;
    } else {
      dropdown.value = currentSelected;
    }

    if (typeof win.syncCustomSelects === 'function') {
      win.syncCustomSelects();
    }
  }

  updateTranscribeUIConfigs();
}

// ----------------- Models Directory & Models Scanning -----------------
let _isBrowsingModelsDirectory = false;
let _isOpeningModelsDirectory = false;

export async function openModelsDirectory(): Promise<void> {
  if (_isOpeningModelsDirectory) return;
  _isOpeningModelsDirectory = true;

  const current = getSettingsState();
  const dirPath = (current && current.modelsDir) || (document.getElementById('opt-modelsDir') as HTMLInputElement | null)?.value;
  if (!dirPath) {
    _isOpeningModelsDirectory = false;
    return;
  }

  try {
    try {
      await invoke('verify_directory_writable', { dirPath });
    } catch (permErr) {
      showNotification(t('toasts.modelsDirNotWritable', { error: String(permErr) }), "error");
      return;
    }
    await openFileInEditor(dirPath);
  } catch (err: any) {
    console.error('Failed to open models directory:', err);
    const msg = (err && (err.message || err.toString())) || String(err);
    showNotification(t('toasts.openFolderError', { error: msg }), "error");
  } finally {
    setTimeout(() => {
      _isOpeningModelsDirectory = false;
    }, 1000);
  }
}

export async function browseModelsDirectory(): Promise<void> {
  if (_isBrowsingModelsDirectory) return;
  _isBrowsingModelsDirectory = true;

  const inputEl = document.getElementById('opt-modelsDir') as HTMLInputElement | null;
  const pathControl = inputEl?.closest('.setting-control-path');
  const browseBtn = pathControl?.querySelector('.path-browse-btn') as HTMLButtonElement | null;
  const pathField = pathControl?.querySelector('.readonly-path-field') as HTMLElement | null;
  if (browseBtn) browseBtn.disabled = true;
  if (pathField) pathField.style.pointerEvents = 'none';

  try {
    const path = await invoke('select_directory');
    if (path) {
      try {
        await invoke('verify_directory_writable', { dirPath: path });
      } catch (permErr) {
        showNotification(t('toasts.modelsDirNotWritable', { error: String(permErr) }), "error");
        return;
      }

      const current = getSettingsState();
      const win = getGlobal();
      const activeDownloads: string[] = typeof win?.getActiveModelDownloadNames === 'function'
        ? win.getActiveModelDownloadNames()
        : [];

      if (activeDownloads.length > 0 && path !== current?.modelsDir) {
        const confirmed = await showConfirmModal(
          t('modals.confirmChangeModelsDirTitle'),
          t('modals.confirmChangeModelsDirDesc'),
          t('modals.pauseAndSwitchBtn')
        );
        if (!confirmed) {
          return;
        }
        await Promise.allSettled(
          activeDownloads.map((modelName: string) => invoke('pause_download_model', { modelName }))
        );
      }

      if (inputEl) {
        inputEl.value = path;
        inputEl.title = isolateLtr(path);
        if (inputEl.parentElement) {
          inputEl.parentElement.title = isolateLtr(path);
        }
      }
      if (current) {
        current.modelsDir = path;
        await saveCurrentSettings(true);
        await scanAndPopulateModels();
      }
      if (typeof invalidateModelStatusesCache === 'function') {
        invalidateModelStatusesCache();
      }
      await refreshBuildStatuses();
    }
  } catch (err) {
    console.error('Failed to select models directory:', err);
  } finally {
    if (browseBtn) browseBtn.disabled = false;
    if (pathField) pathField.style.pointerEvents = '';
    _isBrowsingModelsDirectory = false;
  }
}

let _scanModelsSeq = 0;

/**
 * Extracts numeric version segments (e.g. [6, 2, 3] from "ggml-silero-vad-v6.2.3.bin")
 * so Silero VAD models can be compared semantically regardless of filename prefixes.
 */
export function extractVadVersionParts(modelPath: string): number[] {
  const stem = getBasename(modelPath || '')
    .toLowerCase()
    .replace(/\.(bin|gguf)$/i, '');

  const vMatches = [...stem.matchAll(/(?:^|[-_.])v(\d+(?:\.\d+)*)(?=$|[-_.])/g)];
  if (vMatches.length > 0) {
    const raw = vMatches[vMatches.length - 1][1];
    return raw
      .split('.')
      .map(part => Number.parseInt(part, 10))
      .filter(n => Number.isFinite(n));
  }

  const dottedMatches = [...stem.matchAll(/(?:^|[^a-z0-9])(\d+(?:\.\d+)+)(?=$|[^a-z0-9])/g)];
  if (dottedMatches.length > 0) {
    const raw = dottedMatches[dottedMatches.length - 1][1];
    return raw
      .split('.')
      .map(part => Number.parseInt(part, 10))
      .filter(n => Number.isFinite(n));
  }

  return [];
}

/**
 * Sorts Silero VAD model paths in descending version order (highest version first).
 */
export function compareVadModelsByVersionDesc(a: string, b: string): number {
  const verA = extractVadVersionParts(a);
  const verB = extractVadVersionParts(b);

  if (verA.length > 0 && verB.length === 0) return -1;
  if (verA.length === 0 && verB.length > 0) return 1;

  if (verA.length > 0 && verB.length > 0) {
    const maxLen = Math.max(verA.length, verB.length);
    for (let i = 0; i < maxLen; i += 1) {
      const pa = verA[i] ?? 0;
      const pb = verB[i] ?? 0;
      if (pa !== pb) return pb - pa;
    }
  }

  const nameA = getBasename(a);
  const nameB = getBasename(b);
  const nameCmp = nameA.localeCompare(nameB, undefined, { numeric: true, sensitivity: 'base' });
  if (nameCmp !== 0) return nameCmp;
  return a.localeCompare(b);
}

export async function scanAndPopulateModels(): Promise<void> {
  const win = getGlobal();
  if (win) {
    win.scanAndPopulateModels = scanAndPopulateModels;
  }
  const current = getSettingsState();
  if (!current) return;

  const scanSeq = ++_scanModelsSeq;

  try {
    const res = await invoke('scan_models', {
      modelsDir: current.modelsDir,
      backend: current.selectedBackend
    });

    if (scanSeq !== _scanModelsSeq) return;

    localScannedTransModels = res.transModels || [];
    setLocalScannedTransModels(localScannedTransModels);

    // 1. Populate Model Selection for both Settings & Quick Config Deck
    const transSelect = document.getElementById('opt-modelPath') as HTMLSelectElement | null;
    const quickSelect = document.getElementById('quick-opt-model') as HTMLSelectElement | null;

    if (transSelect) transSelect.innerHTML = '';
    if (quickSelect) quickSelect.innerHTML = '';

    const seenModelNames = new Set<string>();
    let modelMatched = false;

    const validModels = (res.transModels || []).filter((m: string) => {
      const name = getBasename(m);
      return !name.startsWith('for-tests') && !name.startsWith('No trans');
    });

    validModels.sort((a: string, b: string) => {
      const nameA = getBasename(a);
      const nameB = getBasename(b);
      return nameA.localeCompare(nameB, undefined, { numeric: true, sensitivity: 'base' });
    });

    if (validModels.length === 0) {
      if (transSelect) {
        const emptyOpt = document.createElement('option');
        emptyOpt.value = '';
        emptyOpt.textContent = t('transcribe.noModelsFound');
        transSelect.appendChild(emptyOpt);
      }
      if (quickSelect) {
        const emptyOpt = document.createElement('option');
        emptyOpt.value = '';
        emptyOpt.textContent = t('transcribe.noModelsFoundDropdown');
        quickSelect.appendChild(emptyOpt);
      }
      if (current.modelPath) {
        current.modelPath = '';
      }
    } else {
      validModels.forEach((m: string) => {
        const name = getBasename(m);
        if (seenModelNames.has(name)) return;
        seenModelNames.add(name);

        if (transSelect) {
          const opt = document.createElement('option');
          opt.value = m;
          opt.textContent = name;
          if (m === current.modelPath) {
            opt.selected = true;
            modelMatched = true;
          }
          transSelect.appendChild(opt);
        }

        if (quickSelect) {
          const quickOpt = document.createElement('option');
          quickOpt.value = m;
          quickOpt.textContent = name;
          if (m === current.modelPath) {
            quickOpt.selected = true;
          }
          quickSelect.appendChild(quickOpt);
        }
      });
    }

    if (!modelMatched && transSelect && transSelect.options.length > 0 && transSelect.value) {
      transSelect.selectedIndex = 0;
      current.modelPath = transSelect.value;
      if (quickSelect) quickSelect.value = transSelect.value;
    }

    if (transSelect) {
      transSelect.onchange = () => {
        current.modelPath = transSelect.value;
        if (quickSelect) quickSelect.value = transSelect.value;
        saveCurrentSettings();
        updateTranscribeUIConfigs();
      };
    }

    if (quickSelect) {
      quickSelect.onchange = () => {
        if (quickSelect.value) {
          current.modelPath = quickSelect.value;
          if (transSelect) transSelect.value = quickSelect.value;
          saveCurrentSettings();
          updateTranscribeUIConfigs();
        }
      };
    }

    // 2. Populate VAD Selection
    const vadSelect = document.getElementById('opt-vadModel') as HTMLSelectElement | null;
    const validVadModels = (res.vadModels || []).filter((m: string) => m !== 'No VAD models found');
    validVadModels.sort(compareVadModelsByVersionDesc);
    localScannedVadModels = validVadModels;
    setLocalScannedVadModels(localScannedVadModels);

    const prevVadModel = current.vadModel || '';
    const vadMatched = Boolean(prevVadModel && validVadModels.includes(prevVadModel));

    if (vadSelect) {
      vadSelect.innerHTML = '';
      if (validVadModels.length === 0) {
        const emptyOpt = document.createElement('option');
        emptyOpt.value = '';
        emptyOpt.textContent = t('transcribe.noModelsFound') || 'No models found';
        vadSelect.appendChild(emptyOpt);
        current.vadModel = '';
      } else {
        validVadModels.forEach((m: string) => {
          const opt = document.createElement('option');
          opt.value = m;
          opt.textContent = getBasename(m);
          if (vadMatched && m === prevVadModel) {
            opt.selected = true;
          }
          vadSelect.appendChild(opt);
        });
        if (!vadMatched) {
          vadSelect.selectedIndex = 0;
          vadSelect.value = validVadModels[0];
          current.vadModel = validVadModels[0];
        }
      }
      vadSelect.onchange = () => {
        current.vadModel = vadSelect.value;
        saveCurrentSettings();
        updateTranscribeUIConfigs();
      };
    } else if (validVadModels.length === 0) {
      current.vadModel = '';
    } else if (!vadMatched) {
      current.vadModel = validVadModels[0];
    }

    const vadChanged = (current.vadModel || '') !== prevVadModel;

    // Save state if auto-selected or cleared
    if ((!modelMatched && transSelect && transSelect.options.length > 0 && transSelect.value) || (!vadMatched && validVadModels.length > 0) || vadChanged || (validModels.length === 0 && !modelMatched)) {
      await saveCurrentSettings();
    }

    updateTranscribeUIConfigs();

    if (typeof win.syncCustomSelects === 'function') {
      win.syncCustomSelects();
    }
  } catch (e) {
    console.error("Failed to scan models directory:", e);
    const win = getGlobal();
    if (typeof win.syncCustomSelects === 'function') {
      win.syncCustomSelects();
    }
  }
}

// ----------------- Category Switch & Filter / Search -----------------
export function switchSettingsCategory(catName: string): void {
  if (typeof document === 'undefined') return;
  if (_filterSettingsTimer) {
    clearTimeout(_filterSettingsTimer);
    _filterSettingsTimer = null;
  }
  if (catName === 'general') catName = 'app';

  const searchInput = document.getElementById('settings-search-input') as HTMLInputElement | null;
  const hasActiveSearch = Boolean(searchInput && searchInput.value.trim().length > 0);

  if (hasActiveSearch && searchInput) {
    const targetGroup = document.getElementById(`group-${catName}`);
    if (targetGroup && targetGroup.style.display !== 'none' && targetGroup.classList.contains('active')) {
      targetGroup.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    searchInput.value = '';
    safeApplyDynamicDirection(searchInput);
    const clearBtn = document.getElementById('settings-search-clear');
    if (clearBtn) clearBtn.style.display = 'none';
    if (_preSearchProviderTab !== null) {
      setSearchProviderTab(_preSearchProviderTab);
      _preSearchProviderTab = null;
    }
  }

  activeSettingsCat = catName;
  setActiveSettingsCat(catName);

  const scrollContainer = document.querySelector('.settings-scroll-container');
  if (scrollContainer) {
    scrollContainer.scrollTop = 0;
  }

  const isFrozenClone = (el: Element): boolean =>
    typeof el.closest === 'function' && Boolean(el.closest('#theme-wipe-overlay'));

  document.querySelectorAll('.settings-search-group-header').forEach(h => {
    if (!isFrozenClone(h)) h.remove();
  });
  const emptyEl = document.getElementById('settings-search-empty');
  if (emptyEl) emptyEl.style.display = 'none';

  const tabs = document.querySelectorAll('.settings-cat-btn');
  tabs.forEach(tab => {
    if (isFrozenClone(tab)) return;
    tab.classList.remove('active', 'search-dimmed');
    const badge = tab.querySelector('.cat-match-badge');
    if (badge) badge.remove();
    const isActive = tab.id === `cat-btn-${catName}`;
    if (isActive) {
      tab.classList.add('active');
    }
    tab.setAttribute('aria-selected', isActive ? 'true' : 'false');
  });

  const groups = document.querySelectorAll('.settings-group');
  groups.forEach(group => {
    if (isFrozenClone(group)) return;
    group.classList.remove('active');
    (group as HTMLElement).style.display = '';
    group.querySelectorAll('.setting-card').forEach(card => {
      (card as HTMLElement).style.display = '';
    });
  });

  const targetGroup = document.getElementById(`group-${catName}`);
  if (targetGroup) {
    targetGroup.classList.add('active');
    const win = getGlobal();
    if (typeof win.closeSharedReasoningMenu === 'function') {
      win.closeSharedReasoningMenu();
    }
    if (typeof win.syncCustomSelects === 'function') {
      win.syncCustomSelects(false, true);
    }
    if (catName === 'translation' && typeof win.syncTranslationSettingsViewIfVisible === 'function') {
      win.syncTranslationSettingsViewIfVisible();
    }
  }

  if (typeof toggleOutputDirCustomField === 'function') {
    toggleOutputDirCustomField();
  }
}

export function clearSettingsSearch(): void {
  if (typeof document === 'undefined') return;
  const searchInput = document.getElementById('settings-search-input') as HTMLInputElement | null;
  if (searchInput) {
    searchInput.value = '';
    safeApplyDynamicDirection(searchInput);
    filterSettings('', true);
    searchInput.focus();
  }
}

let _preSearchProviderTab: string | null = null;

function getActiveProviderSubTab(): string | null {
  const managerCard = document.getElementById('provider-manager-card');
  if (!managerCard) return null;
  const activeBtn = managerCard.querySelector('.provider-tab-btn.active') as HTMLElement | null;
  if (activeBtn?.id?.startsWith('tab-btn-')) {
    return activeBtn.id.replace('tab-btn-', '');
  }
  const tabIds = ['auto', 'providers', 'general', 'models'];
  for (const id of tabIds) {
    const tabEl = document.getElementById(`provider-tab-${id}`);
    if (tabEl && tabEl.style.display !== 'none') return id;
  }
  return null;
}

function setSearchProviderTab(tabName: string): void {
  const win = getGlobal();
  if (typeof win.switchProviderTab === 'function') {
    win.switchProviderTab(tabName);
    return;
  }
  const tabs = ['auto', 'providers', 'general', 'models'];
  tabs.forEach(name => {
    const btn = document.getElementById(`tab-btn-${name}`);
    const pane = document.getElementById(`provider-tab-${name}`);
    const isActive = name === tabName;
    if (btn) btn.classList.toggle('active', isActive);
    if (pane) pane.style.display = isActive ? (name === 'auto' ? 'flex' : 'block') : 'none';
  });
}

function findMatchingProviderSubTab(q: string): 'providers' | 'general' | 'models' | null {
  const specs: Array<{ tab: 'general' | 'models' | 'providers'; selector: string }> = [
    { tab: 'general', selector: 'label, span, button' },
    { tab: 'models', selector: 'th, button, span' },
    { tab: 'providers', selector: '.provider-tile-name' }
  ];
  for (const { tab, selector } of specs) {
    const btnText = document.getElementById(`tab-btn-${tab}`)?.textContent?.toLowerCase() || '';
    const pane = document.getElementById(`provider-tab-${tab}`);
    const paneNodes = pane ? Array.from(pane.querySelectorAll(selector)) : [];
    const paneText = paneNodes.length > 0
      ? paneNodes.map(el => el.textContent?.toLowerCase() || '').join(' ')
      : (pane?.textContent?.toLowerCase() || '');
    if (`${btnText} ${paneText}`.includes(q)) return tab;
  }
  return null;
}

export function executeFilterSettings(query: string): void {
  if (typeof document === 'undefined') return;
  const q = (query || '').trim().toLowerCase();
  const clearBtn = document.getElementById('settings-search-clear');
  const emptyEl = document.getElementById('settings-search-empty');
  const emptyDescEl = document.getElementById('settings-search-empty-desc');
  const isFrozenClone = (el: Element): boolean =>
    typeof el.closest === 'function' && Boolean(el.closest('#theme-wipe-overlay'));
  const groups = Array.from(document.querySelectorAll('.settings-group')).filter(g => !isFrozenClone(g));
  const tabs = Array.from(document.querySelectorAll('.settings-cat-btn')).filter(t => !isFrozenClone(t));
  const scrollContainer = document.querySelector('.settings-scroll-container');

  const searchInput = document.getElementById('settings-search-input') as HTMLInputElement | null;
  const hasRawInput = searchInput ? searchInput.value.length > 0 : (query || '').length > 0;
  if (clearBtn) {
    clearBtn.style.display = hasRawInput ? 'inline-flex' : 'none';
  }

  if (!q) {
    if (emptyEl) emptyEl.style.display = 'none';
    document.querySelectorAll('.settings-search-group-header').forEach(h => {
      if (!isFrozenClone(h)) h.remove();
    });

    if (_preSearchProviderTab !== null) {
      setSearchProviderTab(_preSearchProviderTab);
      _preSearchProviderTab = null;
    }

    tabs.forEach(tab => {
      tab.classList.remove('search-dimmed');
      const badge = tab.querySelector('.cat-match-badge');
      if (badge) badge.remove();
      const isActive = tab.id === `cat-btn-${activeSettingsCat}`;
      tab.classList.toggle('active', isActive);
      tab.setAttribute('aria-selected', isActive ? 'true' : 'false');
    });

    groups.forEach(group => {
      (group as HTMLElement).style.display = '';
      group.querySelectorAll('.setting-card').forEach(card => {
        (card as HTMLElement).style.display = '';
      });
      if (group.id === `group-${activeSettingsCat}`) {
        group.classList.add('active');
      } else {
        group.classList.remove('active');
      }
    });

    if (typeof toggleOutputDirCustomField === 'function') {
      toggleOutputDirCustomField();
    }
    const winRestore = getGlobal();
    if (typeof winRestore.syncTranslationSettingsViewIfVisible === 'function') {
      winRestore.syncTranslationSettingsViewIfVisible();
    }
    return;
  }

  if (_preSearchProviderTab === null) {
    _preSearchProviderTab = getActiveProviderSubTab();
  }

  let totalMatches = 0;
  const catMatches: Record<string, number> = {};

  const getCatTitle = (catName: string): string => {
    const tab = document.getElementById(`cat-btn-${catName}`);
    if (!tab) return catName;
    const i18nKey = tab.getAttribute('data-i18n');
    if (i18nKey && typeof t === 'function') {
      const translated = t(i18nKey);
      if (translated && translated !== i18nKey) return translated;
    }
    return tab.childNodes?.[0]?.textContent?.trim() || tab.textContent?.trim() || catName;
  };

  groups.forEach(group => {
    const catName = group.id.replace('group-', '');
    let groupMatches = 0;
    const cards = group.querySelectorAll('.setting-card');

    cards.forEach(card => {
      if (card.id === 'output-dir-custom-card') {
        const modeEl = document.getElementById('opt-outputDirMode') as HTMLSelectElement | null;
        const isCustomMode = modeEl ? modeEl.value === 'custom' : (getSettingsState()?.outputDirMode === 'custom');
        if (!isCustomMode) {
          (card as HTMLElement).style.display = 'none';
          return;
        }
      }

      const searchTags = (card.getAttribute('data-search-tags') || '').toLowerCase();
      const title = (card.querySelector('.setting-title')?.textContent || '').toLowerCase();
      const desc = (card.querySelector('.setting-desc')?.textContent || '').toLowerCase();
      const descPoints = (card.querySelector('.setting-desc-points')?.textContent || '').toLowerCase();

      const optionsText = Array.from(card.querySelectorAll('select option'))
        .map(o => o.textContent?.toLowerCase() || '').join(' ');
      const subCardsText = Array.from(card.querySelectorAll('.theme-card-title, .theme-card-desc, .radio-label, .preset-label'))
        .map(el => el.textContent?.toLowerCase() || '').join(' ');

      const matches = searchTags.includes(q) ||
                      title.includes(q) ||
                      desc.includes(q) ||
                      descPoints.includes(q) ||
                      optionsText.includes(q) ||
                      subCardsText.includes(q);

      if (matches) {
        (card as HTMLElement).style.display = card.id === 'output-dir-custom-card' ? 'flex' : '';
        groupMatches++;
        totalMatches++;
      } else {
        (card as HTMLElement).style.display = 'none';
      }
    });

    if (catName === 'translation') {
      if (groupMatches > 0) {
        setSearchProviderTab('auto');
      } else {
        const matchedSubTab = findMatchingProviderSubTab(q);
        if (matchedSubTab) {
          const autoTabPane = document.getElementById('provider-tab-auto');
          if (autoTabPane) {
            autoTabPane.querySelectorAll('.setting-card').forEach(c => {
              (c as HTMLElement).style.display = '';
            });
          }
          setSearchProviderTab(matchedSubTab);
          groupMatches++;
          totalMatches++;
        }
      }
    }

    catMatches[catName] = groupMatches;

    if (groupMatches > 0) {
      group.classList.add('active');
      (group as HTMLElement).style.display = 'flex';

      let header = group.querySelector(':scope > .settings-search-group-header') as HTMLElement | null;
      if (!header) {
        header = document.createElement('div');
        header.className = 'settings-search-group-header';
        group.insertBefore(header, group.firstChild);
      }
      header.textContent = getCatTitle(catName);
      header.style.display = 'flex';
    } else {
      group.classList.remove('active');
      (group as HTMLElement).style.display = 'none';
      const header = group.querySelector(':scope > .settings-search-group-header') as HTMLElement | null;
      if (header) header.style.display = 'none';
    }
  });

  const winSearch = getGlobal();
  if (typeof winSearch.syncTranslationSettingsViewIfVisible === 'function') {
    winSearch.syncTranslationSettingsViewIfVisible();
  }

  tabs.forEach(tab => {
    const catName = tab.id.replace('cat-btn-', '');
    const count = catMatches[catName] || 0;
    let badge = tab.querySelector('.cat-match-badge');

    if (count > 0) {
      tab.classList.remove('search-dimmed');
      if (!badge) {
        badge = document.createElement('span');
        badge.className = 'cat-match-badge';
        tab.appendChild(badge);
      }
      badge.textContent = String(count);
    } else {
      tab.classList.add('search-dimmed');
      if (badge) badge.remove();
    }
  });

  if (totalMatches === 0) {
    if (emptyEl) emptyEl.style.display = 'flex';
    if (emptyDescEl) {
      emptyDescEl.textContent = typeof t === 'function'
        ? t('settings.searchNoResultsDesc', { query: (query || '').trim() })
        : `No configuration options match "${(query || '').trim()}".`;
    }
    if (scrollContainer) scrollContainer.scrollTop = 0;
  } else {
    if (emptyEl) emptyEl.style.display = 'none';
  }
}

let _filterSettingsTimer: any = null;

export function filterSettings(query: string, immediate = false): void {
  if (typeof document === 'undefined') return;
  const searchInput = document.getElementById('settings-search-input') as HTMLInputElement | null;
  if (searchInput) {
    safeApplyDynamicDirection(searchInput);
  }
  if (_filterSettingsTimer) {
    clearTimeout(_filterSettingsTimer);
    _filterSettingsTimer = null;
  }
  if (immediate || !query) {
    executeFilterSettings(query);
  } else {
    _filterSettingsTimer = setTimeout(() => {
      _filterSettingsTimer = null;
      executeFilterSettings(query);
    }, 80);
  }
}

// ----------------- Settings Lifecycle & Persistence -----------------
export async function refreshSettings(): Promise<void> {
  try {
    const loaded = await invoke('load_settings');
    setSettingsState(loaded);

    if (loaded && typeof loaded.uiScale === 'number') {
      applyUiZoom(loaded.uiScale, false, false);
    }

    const loadedConfThreshold = clampConfidenceThreshold(loaded?.confidenceThreshold ?? CONFIDENCE_THRESHOLD_DEFAULT);
    if (loaded) {
      loaded.confidenceThreshold = loadedConfThreshold;
    }
    syncConfidenceThresholdSettingsUI(loadedConfThreshold, true);

    const isMonochrome = (loaded && typeof loaded.monochromeCanvas === 'boolean')
      ? loaded.monochromeCanvas
      : (typeof localStorage !== 'undefined' && localStorage.getItem('whisper_monochrome_canvas') === 'true');
    applyMonochromeCanvas(Boolean(isMonochrome), false, false);

    const isHighContrast = (loaded && typeof loaded.highContrast === 'boolean')
      ? loaded.highContrast
      : (typeof localStorage !== 'undefined' && localStorage.getItem('whisper_high_contrast') === 'true');
    applyHighContrast(Boolean(isHighContrast), false, false);

    const currentTheme = (loaded && loaded.theme) ? loaded.theme : 'royal-blue';
    applyTheme(currentTheme);
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('whisper_monochrome_canvas', isMonochrome ? 'true' : 'false');
        localStorage.setItem('whisper_high_contrast', isHighContrast ? 'true' : 'false');
        localStorage.setItem('whisper_theme_cache', currentTheme);
      }
    } catch (_) {}

    if (loaded && loaded.uiLanguage) {
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem('whisper_language', loaded.uiLanguage);
        }
      } catch (_) {}
      if (loaded.uiLanguage !== getLanguage()) {
        setLanguage(loaded.uiLanguage, false);
      }
    }

    if (typeof document !== 'undefined') {
      const inputEl = document.getElementById('opt-modelsDir') as HTMLInputElement | null;
      if (inputEl) {
        inputEl.value = loaded.modelsDir || '';
        inputEl.title = isolateLtr(loaded.modelsDir || '');
        if (inputEl.parentElement) {
          inputEl.parentElement.title = isolateLtr(loaded.modelsDir || '');
        }
      }

      const outputInputEl = document.getElementById('opt-outputDirPath') as HTMLInputElement | null;
      if (outputInputEl) {
        const outPath = loaded.outputDirPath || '';
        outputInputEl.value = outPath;
        if (outPath) {
          const isolatedOut = isolateLtr(outPath);
          outputInputEl.title = isolatedOut;
          if (outputInputEl.parentElement) {
            outputInputEl.parentElement.title = isolatedOut;
          }
        } else {
          outputInputEl.removeAttribute('title');
          if (outputInputEl.parentElement) {
            outputInputEl.parentElement.removeAttribute('title');
          }
        }
      }

      initLanguageSelects();
      bindSettingsToDOM();
    }

    await scanAndPopulateModels();
  } catch (e) {
    console.error("Failed to load settings in refreshSettings:", e);
    showNotification(t('toasts.settingsLoadError'), "error");
  }
}

export function bindSettingsToDOM(): void {
  if (typeof document === 'undefined') return;
  const current = getSettingsState();
  if (!current) return;

  const win = getGlobal();
  try {
    if (typeof win.populateProvidersDropdown === 'function') {
      win.populateProvidersDropdown();
    }
    if (typeof win.onProviderChanged === 'function') {
      win.onProviderChanged();
    }
    if (win.translationStudioController && typeof win.translationStudioController.syncFromGlobalSettings === 'function') {
      win.translationStudioController.syncFromGlobalSettings();
    }
  } catch (aiErr) {
    console.error("Error initializing AI translation elements in bindSettingsToDOM:", aiErr);
  }

  const autoTransferCheckbox = (document.getElementById('opt-autoTransferToTranslate') || document.getElementById('opt-translateAiEnabled')) as HTMLInputElement | null;
  if (autoTransferCheckbox) {
    autoTransferCheckbox.checked = !!(current.autoTransferToTranslate ?? current.translateAiEnabled);
    autoTransferCheckbox.onchange = () => {
      current.autoTransferToTranslate = autoTransferCheckbox.checked;
      current.translateAiEnabled = autoTransferCheckbox.checked;
      markSettingsDirty();
      scheduleDeferredToggleSave('__autoTransfer__', () => {
        saveCurrentSettings();
      });
    };
  }

  const keys = Object.keys(current);
  keys.forEach(key => {
    const el = document.getElementById(`opt-${key}`) as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | null;
    if (el) {
      if ((el as HTMLInputElement).type === 'checkbox') {
        const chk = el as HTMLInputElement;
        chk.checked = Boolean(current[key]);
        chk.onchange = () => {
          if (OUTPUT_FORMAT_KEYS.includes(key as OutputFormatKey) && !chk.checked) {
            if (!canToggleOutputFormatOff(current, key as OutputFormatKey)) {
              chk.checked = true;
              current[key] = true;
              showNotification(
                t('toasts.atLeastOneOutputFormat') || 'At least one output format must stay enabled.',
                'warning'
              );
              return;
            }
          }

          current[key] = chk.checked;
          markSettingsDirty();
          if (key === 'autoTransferToTranslate' || key === 'translateAiEnabled') {
            current.autoTransferToTranslate = chk.checked;
            current.translateAiEnabled = chk.checked;
          }
          if (key === 'vad') {
            const quickVadInput = document.getElementById('quick-toggle-vad') as HTMLInputElement | null;
            if (quickVadInput) quickVadInput.checked = chk.checked;
          }
          if (OUTPUT_FORMAT_KEYS.includes(key as OutputFormatKey)) {
            syncQuickOutputFormatsUI(current);
          }

          // Defer heavy side-effects so the 220ms toggle CSS transition completes at pure 60fps
          scheduleDeferredToggleSave(key, () => {
            if (key === 'monochromeCanvas') {
              applyMonochromeCanvas(chk.checked, true);
            }
            if (key === 'highContrast') {
              applyHighContrast(chk.checked, true);
            }
            saveCurrentSettings();
            if (
              key === 'vad' ||
              key === 'carryPrompt' ||
              key === 'splitWord' ||
              OUTPUT_FORMAT_KEYS.includes(key as OutputFormatKey)
            ) {
              updateTranscribeUIConfigs();
            }
            if (key === 'translateAiPolish' && win.translationStudioController?.syncFromGlobalSettings) {
              win.translationStudioController.syncFromGlobalSettings();
            }
          });
        };
      } else if (el.tagName === 'SELECT' || el.tagName === 'TEXTAREA' || (el as HTMLInputElement).type === 'text' || (el as HTMLInputElement).type === 'number') {
        el.value = current[key] ?? '';
        if (el.id === 'opt-outputDirPath' || el.id === 'opt-modelsDir') {
          const dirStr = String(el.value || '');
          if (dirStr) {
            const isolatedDir = isolateLtr(dirStr);
            el.title = isolatedDir;
            if (el.parentElement) el.parentElement.title = isolatedDir;
          } else {
            el.removeAttribute('title');
            if (el.parentElement) el.parentElement.removeAttribute('title');
          }
        }
        if (key === 'prompt' || el.id === 'opt-prompt' || el.hasAttribute('dir')) {
          safeApplyDynamicDirection(el as HTMLElement);
          if (!(el as any)._hasDynamicDirListener) {
            (el as any)._hasDynamicDirListener = true;
            el.addEventListener('input', () => safeApplyDynamicDirection(el as HTMLElement));
          }
          if ((key === 'prompt' || el.id === 'opt-prompt') && !(el as any)._hasPromptSyncListener) {
            (el as any)._hasPromptSyncListener = true;
            el.addEventListener('input', () => {
              const live = getSettingsState();
              if (!live) return;
              live.prompt = el.value;
              syncQuickAdvancedUI(live);
              saveCurrentSettings(false);
            });
          }
        }
        if ((el as HTMLInputElement).type === 'number' && !el.closest?.('.number-input-control') && !(el as any)._hasNumericInputListener) {
          (el as any)._hasNumericInputListener = true;
          el.addEventListener('input', () => {
            const live = getSettingsState();
            if (!live) return;
            const normalized = normalizeDigitsToAscii(el.value).trim();
            if (!normalized || normalized === '-' || normalized === '.') return;
            const parsed = Number(normalized);
            if (!Number.isFinite(parsed)) return;
            if (INT_SETTING_KEYS.has(key)) {
              live[key] = clampIntSettingValue(key, normalized);
            } else if (FLOAT_SETTING_KEYS.has(key)) {
              live[key] = clampFloatSettingValue(key, normalized);
            } else {
              live[key] = parsed;
            }
            markSettingsDirty();
            saveCurrentSettings(false);
          });
        }
        el.onchange = () => {
          const stepperCtrl = el.closest?.('.number-input-control') as (HTMLElement & { _stepperInitialized?: boolean }) | null;
          if (stepperCtrl?._stepperInitialized && !stepperCtrl.hasAttribute('data-custom-stepper') && el.id !== 'quick-adv-maxLen') {
            return;
          }
          let val: any = el.value;
          if (INT_SETTING_KEYS.has(key)) {
            val = clampIntSettingValue(key, el.value);
            el.value = String(val);
          } else if (FLOAT_SETTING_KEYS.has(key)) {
            val = clampFloatSettingValue(key, el.value);
            el.value = String(val);
          }
          if (key === 'uiScale') {
            const numVal = parseFloat(val) || 1.0;
            applyUiZoom(numVal, true, false);
            return;
          }
          if (key === 'theme') {
            switchTheme(val);
            return;
          }
          if (key === 'uiLanguage') {
            setLanguage(val);
            return;
          }
          if (key === 'confidenceThreshold') {
            setConfidenceThresholdPreference(val, true);
            return;
          }

          current[key] = val;
          if (key === 'offsetT' || key === 'duration') {
            clearQuickRangeValidationError();
            resetQuickRangeModeIfZero();
          }
          if (key === 'maxLen') {
            collapseCustomMaxLenIfPreset(Number(val) || 0);
          }
          const savePromise = saveCurrentSettings(true);

          if (
            key === 'language' ||
            key === 'modelPath' ||
            key === 'threads' ||
            key === 'offsetT' ||
            key === 'duration' ||
            key === 'maxLen' ||
            key === 'prompt'
          ) {
            updateTranscribeUIConfigs();
          }
          if (key === 'selectedBackend') {
            refreshBuildStatuses();
            void scanAndPopulateModels();
          }
          if (key === 'ffmpegSource') {
            void savePromise.then(() => refreshFFmpegStatus(val, true));
          }
          if (key === 'whisperSource') {
            void savePromise.then(async () => {
              await refreshWhisperStatus(val, true);
              await refreshBuildStatuses();
            });
          }
          if (key === 'translateAiProvider' && typeof win.onProviderChanged === 'function') {
            win.onProviderChanged();
          }
          if ((key === 'translateAiTargetLang' || key === 'translateAiModel') && win.translationStudioController?.syncFromGlobalSettings) {
            win.translationStudioController.syncFromGlobalSettings();
          }
          if (key === 'outputDirMode') {
            toggleOutputDirCustomField();
          }
        };
      }
    }
  });

  syncJsonConfidenceDependency();
  const initialConfThreshold = clampConfidenceThreshold(current.confidenceThreshold ?? CONFIDENCE_THRESHOLD_DEFAULT);
  current.confidenceThreshold = initialConfThreshold;
  syncConfidenceThresholdSettingsUI(initialConfThreshold, true);
  selectBackend(current.selectedBackend, true);
  const isSplashActive =
    typeof document !== 'undefined' &&
    Boolean(document.getElementById('splash-curtain')) &&
    !document.documentElement?.classList?.contains('app-ready');
  if (!isSplashActive) {
    refreshFFmpegStatus(current.ffmpegSource, false);
    refreshWhisperStatus(current.whisperSource, false);
  }
  toggleOutputDirCustomField();

  if (typeof win.syncCustomSelects === 'function') {
    win.syncCustomSelects();
  }

  updateAllStepperButtons();
}

export function syncJsonConfidenceDependency(): void {
  // Deprecated: Internal full detailed JSON (-ojf) and word confidence are always generated automatically.
  // Maintained as safe no-op for backward compatibility with external consumers.
}

export function syncConfidenceThresholdSettingsUI(percent: number, notifyViewer = false): number {
  const clamped = clampConfidenceThreshold(percent);
  const win = getGlobal();
  if (typeof document !== 'undefined') {
    const sel = document.getElementById('opt-confidenceThreshold') as HTMLSelectElement | null;
    if (sel && sel.value !== String(clamped)) {
      sel.value = String(clamped);
    }
    const badge = document.getElementById('confidence-threshold-badge');
    if (badge) {
      badge.textContent = `${clamped}%`;
    }
    const decBtn = document.getElementById('btn-confidence-threshold-dec') as HTMLButtonElement | null;
    if (decBtn) {
      decBtn.disabled = clamped <= CONFIDENCE_THRESHOLD_MIN;
    }
    const incBtn = document.getElementById('btn-confidence-threshold-inc') as HTMLButtonElement | null;
    if (incBtn) {
      incBtn.disabled = clamped >= CONFIDENCE_THRESHOLD_MAX;
    }
  }
  if (notifyViewer && typeof win.setConfidenceThreshold === 'function') {
    const alreadyMatches =
      typeof win.getConfidenceThreshold === 'function' && win.getConfidenceThreshold() === clamped;
    if (!alreadyMatches) {
      win.setConfidenceThreshold(clamped, false);
    }
  }
  return clamped;
}

export function setConfidenceThresholdPreference(val: number, save = true): number {
  const clamped = clampConfidenceThreshold(val);
  const current = getSettingsState();
  if (current) {
    current.confidenceThreshold = clamped;
  }
  syncConfidenceThresholdSettingsUI(clamped, true);
  const win = getGlobal();
  if (typeof win.syncCustomSelects === 'function') {
    win.syncCustomSelects();
  }
  if (save) {
    void saveCurrentSettings(true);
  }
  return clamped;
}

export function adjustConfidenceThresholdPreference(delta: number): number {
  const current = getSettingsState();
  const base = clampConfidenceThreshold(current?.confidenceThreshold ?? CONFIDENCE_THRESHOLD_DEFAULT);
  const next = clampConfidenceThreshold(base + delta);
  if (next === base) {
    syncConfidenceThresholdSettingsUI(base, false);
    return base;
  }
  return setConfidenceThresholdPreference(next, true);
}

// ----------------- FFmpeg Status & Version Formatting -----------------
export function formatFFmpegVersion(versionStr?: string | null): string {
  const translatedReady = typeof t === 'function' ? t('settings.engineReadyBadge') : '';
  const readyLabel = translatedReady && translatedReady !== 'settings.engineReadyBadge' ? translatedReady : 'Ready';
  if (!versionStr || versionStr === 'Unknown version' || versionStr === 'N/A') {
    return readyLabel;
  }
  const match = versionStr.match(/version\s+([^\s]+)/i);
  const raw = match ? match[1] : versionStr.trim();

  // 1. Standard semantic version (e.g., "7.1", "7.1.1", "n7.0", "v6.0-extra", "4.4.2-0ubuntu0")
  const semverMatch = raw.match(/^[nNvV]?(\d+(\.\d+)+)/);
  if (semverMatch) {
    return `v${semverMatch[1]}`;
  }

  // 2. Git daily snapshot builds with dates (e.g., "N-126826-gc0e8b139fd-20260924" or "2024-03-07-git...")
  const dateHyphenMatch = raw.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (dateHyphenMatch) {
    return `vGit-${dateHyphenMatch[1]}.${dateHyphenMatch[2]}`;
  }
  const dateCompactMatch = raw.match(/(\d{4})(\d{2})(\d{2})/);
  if (dateCompactMatch) {
    return `vGit-${dateCompactMatch[1]}.${dateCompactMatch[2]}`;
  }

  // 3. Git build number (e.g. "N-126826-g...")
  const buildNumMatch = raw.match(/^[nN]-(\d+)/);
  if (buildNumMatch) {
    return `vGit-${buildNumMatch[1]}`;
  }

  // 4. Fallback cleanup: strip leading 'n'/'v' and trailing tags
  let fallback = raw.split('-')[0].split('_')[0];
  fallback = fallback.replace(/^[nNvV]/, '');
  if (fallback && fallback.length > 0 && !isNaN(Number(fallback))) {
    return `v${fallback}`;
  }

  return readyLabel;
}

function escapeStatusText(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderEngineMissingBadge(badgeEl: HTMLElement, title: string): void {
  const missingLabel = escapeStatusText(t('settings.engineMissingBadge') || 'Not Found');
  badgeEl.className = 'setting-status-pill missing';
  badgeEl.innerHTML = `<span class="ffmpeg-status-dot red"></span> ${missingLabel}`;
  badgeEl.title = title;
}

function syncEngineSourceControl(
  selectId: string,
  pointsId: string,
  internalI18nKey: string,
  settingKey: 'ffmpegSource' | 'whisperSource',
  info: EngineBinaryStatus | null
): boolean {
  if (typeof document === 'undefined' || !info) return false;
  const bundledSupported = info.bundledAvailable !== false;
  const pointsEl = document.getElementById(pointsId);
  if (pointsEl) {
    pointsEl.classList.toggle('is-unbundled', !bundledSupported);
  }

  const selectEl = document.getElementById(selectId) as HTMLSelectElement | null;
  if (!selectEl) return false;

  const opts = Array.from(selectEl.options || []);
  const bundledOpt = opts.find(opt => opt.value === 'bundled') || null;
  const notBundledHint = t('settings.engineNotBundledShort') || 'Not bundled';
  const internalLabel = t(internalI18nKey) || 'Internal';

  if (bundledOpt) {
    bundledOpt.disabled = !bundledSupported;
    bundledOpt.textContent = bundledSupported ? internalLabel : `${internalLabel} (${notBundledHint})`;
  }

  let switchedToSystem = false;
  if (!bundledSupported) {
    selectEl.value = 'system';
    const current = getSettingsState();
    if (current && current[settingKey] !== 'system') {
      current[settingKey] = 'system';
      switchedToSystem = true;
    }
  }

  const win = getGlobal();
  if (typeof win?.syncCustomSelects === 'function') {
    win.syncCustomSelects(true, true);
  }
  return switchedToSystem;
}

export function resyncEngineSourceControls(): void {
  syncEngineSourceControl(
    'opt-ffmpegSource',
    'ffmpeg-source-points',
    'settings.ffmpegInternal',
    'ffmpegSource',
    latestFFmpegStatus
  );
  const latestWhisper = getLatestWhisperEngineStatus();
  syncEngineSourceControl(
    'opt-whisperSource',
    'whisper-source-points',
    'settings.whisperInternal',
    'whisperSource',
    latestWhisper
  );

  if (typeof document !== 'undefined') {
    const ffBadge = document.getElementById('ffmpeg-status-badge');
    if (ffBadge && latestFFmpegStatus && !latestFFmpegStatus.isAvailable) {
      renderEngineMissingBadge(ffBadge, latestFFmpegStatus.errorMessage || 'FFmpeg binary was not found');
    }
    const wBadge = document.getElementById('whisper-status-badge');
    if (wBadge && latestWhisper && !latestWhisper.isAvailable) {
      renderEngineMissingBadge(wBadge, latestWhisper.errorMessage || 'System whisper-cli binary was not found');
    }
  }
}

function navigateToEngineSettings(category: 'app' | 'transcription' = 'app'): void {
  const win = getGlobal();
  if (typeof win?.switchView === 'function') {
    win.switchView('settings');
  }
  switchSettingsCategory(category);
}

async function checkSystemFfmpegPreflight(source: string): Promise<boolean> {
  try {
    const ffStatus = await invoke('get_ffmpeg_status', { source });
    if (ffStatus && typeof ffStatus.isAvailable === 'boolean' && !ffStatus.isAvailable) {
      const toastKey = ffStatus.bundledAvailable === false ? 'toasts.ffmpegNotFoundSystem' : 'toasts.ffmpegNotFound';
      showNotification(t(toastKey), 'error');
      void refreshFFmpegStatus(source, false);
      navigateToEngineSettings('app');
      return false;
    }
    if (latestFFmpegStatus && !latestFFmpegStatus.isAvailable) {
      void refreshFFmpegStatus(source, false);
    }
  } catch {
    // Defer to backend execution if telemetry probe is mocked or unavailable
  }
  return true;
}

function shouldRefreshRecoveredWhisperState(backend: string): boolean {
  const cachedWhisper = getLatestWhisperEngineStatus();
  if (!cachedWhisper) return false;
  if (!cachedWhisper.isAvailable) return true;
  if (Array.isArray(cachedWhisper.availableBackends)) {
    const previouslyHadBackend = cachedWhisper.availableBackends.some(
      (b: string) => b.toLowerCase() === backend.toLowerCase()
    );
    if (!previouslyHadBackend) return true;
  }
  const activeCompiled = getCompiledBackends() || {};
  return backend !== 'Standard' && activeCompiled[backend] === false;
}

async function checkSystemWhisperPreflight(source: string, backend: string): Promise<boolean> {
  try {
    const wStatus = await invoke('get_whisper_status', { source });
    if (!wStatus || typeof wStatus.isAvailable !== 'boolean') {
      return true;
    }
    if (!wStatus.isAvailable) {
      const toastKey = wStatus.bundledAvailable === false ? 'toasts.whisperNotFoundSystem' : 'toasts.whisperNotFound';
      showNotification(t(toastKey), 'error');
      void refreshWhisperStatus(source, false);
      navigateToEngineSettings('app');
      return false;
    }
    if (
      Array.isArray(wStatus.availableBackends) &&
      !wStatus.availableBackends.some((b: string) => b.toLowerCase() === backend.toLowerCase())
    ) {
      showNotification(t('toasts.backendNotFound', { backend }), 'error');
      void refreshWhisperStatus(source, false);
      navigateToEngineSettings('transcription');
      return false;
    }
    if (shouldRefreshRecoveredWhisperState(backend)) {
      void refreshWhisperStatus(source, false);
      void refreshBuildStatuses();
    }
  } catch {
    // Defer to backend execution if telemetry probe is mocked or unavailable
  }
  return true;
}

export async function validateExecutionEnginesPreflight(backend: string): Promise<boolean> {
  const currentSettings = getSettingsState();
  const win = getGlobal();
  const activeCompiled = (typeof getCompiledBackends === 'function' ? getCompiledBackends() : win?.compiledBackends) || {};
  const forceSystemFfmpeg = !isFfmpegBundledAvailable() || currentSettings?.ffmpegSource === 'system';
  const forceSystemWhisper = !isWhisperBundledAvailable() || currentSettings?.whisperSource === 'system' || !isWhisperEngineDetected();

  if (!forceSystemWhisper) {
    const isCompiled = backend === 'Standard' || Boolean(activeCompiled[backend]);
    if (!isCompiled) {
      showNotification(t('toasts.backendNotFound', { backend }), 'error');
      navigateToEngineSettings('transcription');
      return false;
    }
  }

  if (forceSystemFfmpeg) {
    const ffSource = isFfmpegBundledAvailable() ? (currentSettings?.ffmpegSource || 'bundled') : 'system';
    if (!(await checkSystemFfmpegPreflight(ffSource))) {
      return false;
    }
  }

  if (forceSystemWhisper) {
    const wSource = isWhisperBundledAvailable() ? (currentSettings?.whisperSource || 'bundled') : 'system';
    if (!(await checkSystemWhisperPreflight(wSource, backend))) {
      return false;
    }
  }

  return true;
}

export async function refreshFFmpegStatus(
  sourceOverride?: string,
  userInitiated = false,
  allowSystemFallbackRetry = true
): Promise<void> {
  if (typeof document === 'undefined') return;
  const badgeEl = document.getElementById('ffmpeg-status-badge');
  if (!badgeEl) return;

  const statusSeq = ++_ffmpegStatusSeq;
  const current = getSettingsState();
  const currentSource = sourceOverride || (current ? current.ffmpegSource : 'bundled');

  try {
    const info: EngineBinaryStatus = await invoke('get_ffmpeg_status', { source: currentSource });
    if (statusSeq !== _ffmpegStatusSeq) return;
    latestFFmpegStatus = info;
    ffmpegBundledAvailable = info.bundledAvailable !== false;
    const switchedToSystem = syncEngineSourceControl(
      'opt-ffmpegSource',
      'ffmpeg-source-points',
      'settings.ffmpegInternal',
      'ffmpegSource',
      info
    );

    if (switchedToSystem && allowSystemFallbackRetry && info.configuredSource !== 'system') {
      await saveCurrentSettings(true);
      if (statusSeq !== _ffmpegStatusSeq) return;
      await refreshFFmpegStatus('system', false, false);
      return;
    }

    if (info.isAvailable) {
      const safeVer = escapeStatusText(formatFFmpegVersion(info.version));
      badgeEl.className = 'setting-status-pill ready';
      badgeEl.innerHTML = `<span class="ffmpeg-status-dot blue"></span> ${safeVer}`;
      const srcLabel = t('settings.engineTooltipSource') || 'Source';
      const pathLabel = t('settings.engineTooltipPath') || 'Path';
      badgeEl.title = `${srcLabel}: ${info.configuredSource}\n${pathLabel}: ${isolateLtr(info.resolvedPath)}\n${info.version}`;
    } else {
      renderEngineMissingBadge(badgeEl, info.errorMessage || t('toasts.ffmpegNotFoundSystem') || 'FFmpeg binary was not found');
      const resolvedSource = info.configuredSource || currentSource;
      if (resolvedSource === 'system' && userInitiated) {
        const toastKey = info.bundledAvailable === false ? 'toasts.ffmpegNotFoundSystem' : 'toasts.ffmpegNotFound';
        showNotification(t(toastKey), "warning");
      }
    }
  } catch (err) {
    if (statusSeq !== _ffmpegStatusSeq) return;
    console.warn("Failed to check FFmpeg status:", err);
    if (badgeEl) {
      const errLabel = escapeStatusText(t('settings.engineStatusError') || 'Status Error');
      badgeEl.className = 'setting-status-pill error';
      badgeEl.innerHTML = `<span class="ffmpeg-status-dot yellow"></span> ${errLabel}`;
    }
  }
}

// ----------------- Whisper Status & Version Formatting -----------------
export const formatWhisperVersion = formatWhisperEngineVersion;

export async function refreshWhisperStatus(
  sourceOverride?: string,
  userInitiated = false,
  allowSystemFallbackRetry = true
): Promise<void> {
  if (typeof document === 'undefined') return;
  const badgeEl = document.getElementById('whisper-status-badge');
  if (!badgeEl) return;

  const statusSeq = ++_whisperStatusSeq;
  const current = getSettingsState();
  const currentSource = sourceOverride || (current ? current.whisperSource : 'bundled');

  try {
    const info: EngineBinaryStatus = await invoke('get_whisper_status', { source: currentSource });
    if (statusSeq !== _whisperStatusSeq) return;
    setLatestWhisperEngineStatus(info);
    whisperBundledAvailable = info.bundledAvailable !== false;
    const switchedToSystem = syncEngineSourceControl(
      'opt-whisperSource',
      'whisper-source-points',
      'settings.whisperInternal',
      'whisperSource',
      info
    );

    if (switchedToSystem && allowSystemFallbackRetry && info.configuredSource !== 'system') {
      await saveCurrentSettings(true);
      if (statusSeq !== _whisperStatusSeq) return;
      await refreshWhisperStatus('system', false, false);
      await refreshBuildStatuses();
      return;
    }

    if (info.isAvailable) {
      const safeVer = escapeStatusText(formatWhisperVersion(info.version));
      badgeEl.className = 'setting-status-pill ready';
      badgeEl.innerHTML = `<span class="ffmpeg-status-dot blue"></span> ${safeVer}`;
      const srcLabel = t('settings.engineTooltipSource') || 'Source';
      const pathLabel = t('settings.engineTooltipPath') || 'Path';
      const backendsLabel = t('settings.engineTooltipBackends') || 'Backends';
      const backendsStr = info.availableBackends && info.availableBackends.length > 0
        ? `\n${backendsLabel}: ${info.availableBackends.join(', ')}`
        : '';
      badgeEl.title = `${srcLabel}: ${info.configuredSource}\n${pathLabel}: ${isolateLtr(info.resolvedPath)}\n${info.version}${backendsStr}`;
    } else {
      renderEngineMissingBadge(badgeEl, info.errorMessage || t('toasts.whisperNotFoundSystem') || 'System whisper-cli binary was not found');
      const resolvedSource = info.configuredSource || currentSource;
      if (resolvedSource === 'system' && userInitiated) {
        const toastKey = info.bundledAvailable === false ? 'toasts.whisperNotFoundSystem' : 'toasts.whisperNotFound';
        showNotification(t(toastKey), "warning");
      }
    }

    const win = getGlobal();
    if (typeof win?.syncAppVersionUI === 'function') {
      win.syncAppVersionUI();
    }
  } catch (err) {
    if (statusSeq !== _whisperStatusSeq) return;
    console.warn("Failed to check Whisper status:", err);
    if (badgeEl) {
      const errLabel = escapeStatusText(t('settings.engineStatusError') || 'Status Error');
      badgeEl.className = 'setting-status-pill error';
      badgeEl.innerHTML = `<span class="ffmpeg-status-dot yellow"></span> ${errLabel}`;
    }
  }
}

// ----------------- Numeric Typing & Sanitization -----------------
export const INT_SETTING_KEYS = new Set([
  'threads', 'processors', 'offsetT', 'duration', 'maxContext', 'maxLen',
  'bestOf', 'beamSize', 'audioCtx', 'deviceId', 'vadMinSpeech', 'vadMinSil', 'vadSpeechPad',
  'confidenceThreshold', 'translateAiBatchSize'
]);

export const FLOAT_SETTING_KEYS = new Set([
  'wordThold', 'entropyThold', 'logprobThold', 'noSpeechThold',
  'temperature', 'temperatureInc', 'vadThold', 'vadMaxSpeech', 'vadOverlap', 'uiScale',
  'translateAiTemperature'
]);

export function sanitizeSettingsPayload(state: any): any {
  if (!state) return state;
  const clean = { ...state };
  if (clean.autoTransferToTranslate !== undefined) {
    clean.translateAiEnabled = Boolean(clean.autoTransferToTranslate);
  } else if (clean.translateAiEnabled !== undefined) {
    clean.autoTransferToTranslate = Boolean(clean.translateAiEnabled);
  }
  if (clean.translateOutputDirMode !== undefined) {
    clean.translateOutputDirMode = clean.translateOutputDirMode === 'custom' ? 'custom' : 'input_dir';
  }
  for (const key of Object.keys(clean)) {
    if (INT_SETTING_KEYS.has(key)) {
      clean[key] = clampIntSettingValue(key, clean[key]);
    } else if (FLOAT_SETTING_KEYS.has(key)) {
      clean[key] = clampFloatSettingValue(key, clean[key]);
    }
  }
  ensureAtLeastOneOutputFormat(clean);
  return clean;
}

let saveSettingsDebounceTimer: any = null;
let hasUnsavedSettings = false;
const pendingToggleSaveTimers = new Map<string, ReturnType<typeof setTimeout>>();

function scheduleDeferredToggleSave(key: string, task: () => void): void {
  const existing = pendingToggleSaveTimers.get(key);
  if (existing) {
    clearTimeout(existing);
  }
  const timer = setTimeout(() => {
    pendingToggleSaveTimers.delete(key);
    task();
  }, 240);
  pendingToggleSaveTimers.set(key, timer);
}

function clearPendingToggleSaveTimers(): boolean {
  if (pendingToggleSaveTimers.size === 0) return false;
  pendingToggleSaveTimers.forEach(timer => clearTimeout(timer));
  pendingToggleSaveTimers.clear();
  return true;
}

export function markSettingsDirty(): void {
  hasUnsavedSettings = true;
}

export async function saveCurrentSettings(immediate = false): Promise<void> {
  const current = getSettingsState();
  if (!current) return;

  current.uiLanguage = getLanguage();

  for (const key of Object.keys(current)) {
    if (INT_SETTING_KEYS.has(key) && typeof current[key] === 'string') {
      current[key] = clampIntSettingValue(key, current[key]);
    } else if (FLOAT_SETTING_KEYS.has(key) && typeof current[key] === 'string') {
      current[key] = clampFloatSettingValue(key, current[key]);
    }
  }

  const doSave = async () => {
    hasUnsavedSettings = false;
    try {
      const liveState = getSettingsState();
      if (!liveState) return;
      liveState.uiLanguage = getLanguage();
      updateTranscribeUIConfigs();
      const cleanPayload = sanitizeSettingsPayload(liveState);
      await invoke('save_settings', { settings: cleanPayload });
    } catch (e) {
      hasUnsavedSettings = true;
      console.error("Failed to save settings:", e);
      showNotification(t('toasts.settingsSaveError'), "error");
    }
  };

  if (immediate) {
    if (saveSettingsDebounceTimer) {
      clearTimeout(saveSettingsDebounceTimer);
      saveSettingsDebounceTimer = null;
    }
    await doSave();
  } else {
    if (saveSettingsDebounceTimer) {
      clearTimeout(saveSettingsDebounceTimer);
    }
    saveSettingsDebounceTimer = setTimeout(doSave, 250);
  }
}

export async function confirmResetWhisperEngine(): Promise<void> {
  if (typeof document === 'undefined') return;
  const win = getGlobal();
  const isBusy = Boolean(
    win.isTranscribing ||
    win.transcribePipeline?.getIsTranscribing?.() ||
    win.transcribePipeline?.getIsPreflighting?.() ||
    win.isBatchExtracting ||
    win.batchProcessor?.getIsExtracting?.() ||
    win.batchProcessor?.getIsPreflighting?.()
  );
  if (isBusy) {
    showNotification(t('toasts.taskRunningWarning'), 'warning');
    return;
  }

  const confirmed = await showConfirmModal(
    t('modals.confirmResetEngineTitle'),
    t('modals.confirmResetEngineDesc'),
    t('modals.confirmResetEngineBtn')
  );
  if (!confirmed) return;

  const resetBtn = document.getElementById('btn-reset-whisper-engine') as HTMLButtonElement | null;
  const resetIcon = resetBtn ? resetBtn.querySelector('.btn-reset-icon') : null;
  if (resetBtn) resetBtn.disabled = true;
  if (resetIcon) resetIcon.classList.add('is-spinning');

  try {
    await flushPendingSettingsOnUnload();
    const updated = await invoke('reset_whisper_core_settings');
    if (updated) {
      setSettingsState(updated);
    }
    resetQuickDeckState();
    bindSettingsToDOM();
    updateTranscribeUIConfigs();
    if (typeof refreshBuildStatuses === 'function') {
      await refreshBuildStatuses();
    }
    await scanAndPopulateModels();
    showNotification(t('toasts.engineSettingsReset'), 'success');
  } catch (err) {
    console.error('Failed to reset whisper engine settings:', err);
    showNotification(t('toasts.engineSettingsResetError', { error: String(err) }), 'error');
  } finally {
    if (resetIcon) {
      const cleanupSpin = () => {
        resetIcon.classList.remove('is-spinning');
        if (resetBtn) resetBtn.disabled = false;
        resetIcon.removeEventListener('animationend', cleanupSpin);
      };
      resetIcon.addEventListener('animationend', cleanupSpin);
      setTimeout(cleanupSpin, 700);
    } else if (resetBtn) {
      resetBtn.disabled = false;
    }
  }
}

// ----------------- Number Input Controls & Steppers -----------------
export function getStepperBounds(inputId: string): { min: number; max: number } {
  let min = -Infinity;
  let max = Infinity;

  if (inputId === 'opt-threads') {
    min = 1;
    max = 256;
  } else if (inputId === 'opt-processors') {
    min = 1;
    max = 64;
  } else if (inputId === 'opt-deviceId' || inputId === 'opt-maxLen') {
    min = 0;
  } else if (inputId === 'quick-adv-maxLen') {
    min = 1;
    max = 500;
  } else if (inputId === 'opt-maxContext') {
    min = -1;
  } else if (inputId === 'opt-bestOf' || inputId === 'opt-beamSize') {
    min = 1;
    max = 8;
  }
  return { min, max };
}

export function updateStepperButtonStates(inputOrId: string | HTMLInputElement): void {
  if (typeof document === 'undefined') return;
  const input = typeof inputOrId === 'string' ? (document.getElementById(inputOrId) as HTMLInputElement | null) : inputOrId;
  if (!input) return;
  const ctrl = input.closest('.number-input-control');
  if (!ctrl) return;

  const decBtn = ctrl.querySelector('button:first-child') as HTMLButtonElement | null;
  const incBtn = ctrl.querySelector('button:last-child') as HTMLButtonElement | null;
  const val = parseInt(normalizeDigitsToAscii(input.value), 10);
  const { min, max } = getStepperBounds(input.id);

  if (decBtn) {
    decBtn.disabled = !isNaN(val) && val <= min;
  }
  if (incBtn) {
    incBtn.disabled = !isNaN(val) && val >= max;
  }
}

export function updateAllStepperButtons(): void {
  if (typeof document === 'undefined') return;
  document.querySelectorAll('.number-input-control input').forEach(input => {
    updateStepperButtonStates(input as HTMLInputElement);
  });
}

export function clampNumberSetting(inputId: string, val: any): number {
  let num = parseInt(normalizeDigitsToAscii(String(val ?? '')), 10);
  if (isNaN(num)) num = (inputId === 'opt-maxContext' ? -1 : 0);

  const { min, max } = getStepperBounds(inputId);
  const safeMin = Math.max(min, -MAX_I32 - 1);
  const safeMax = Math.min(max, MAX_I32);
  if (num < safeMin) num = safeMin;
  if (num > safeMax) num = safeMax;
  return num;
}

export function incrementNumber(inputId: string, step = 1, immediate = false): void {
  if (typeof document === 'undefined') return;
  const el = document.getElementById(inputId) as HTMLInputElement | null;
  if (el) {
    let currentVal = parseInt(normalizeDigitsToAscii(el.value), 10);
    if (isNaN(currentVal)) currentVal = (inputId === 'opt-maxContext' ? -1 : 0);
    const nextVal = clampNumberSetting(inputId, currentVal + step);
    el.value = String(nextVal);
    updateStepperButtonStates(el);

    const key = inputId.replace('opt-', '');
    const current = getSettingsState();
    if (current && key in current) {
      current[key] = nextVal;
      saveCurrentSettings(immediate);
      if (key === 'maxLen' || key === 'threads' || key === 'offsetT' || key === 'duration') {
        if (key === 'offsetT' || key === 'duration') {
          clearQuickRangeValidationError();
          resetQuickRangeModeIfZero();
        }
        if (key === 'maxLen') {
          collapseCustomMaxLenIfPreset(nextVal);
        }
        updateTranscribeUIConfigs();
      }
    }
  }
}

export function decrementNumber(inputId: string, step = 1, immediate = false): void {
  if (typeof document === 'undefined') return;
  const el = document.getElementById(inputId) as HTMLInputElement | null;
  if (el) {
    let currentVal = parseInt(normalizeDigitsToAscii(el.value), 10);
    if (isNaN(currentVal)) currentVal = (inputId === 'opt-maxContext' ? -1 : 0);
    const nextVal = clampNumberSetting(inputId, currentVal - step);
    el.value = String(nextVal);
    updateStepperButtonStates(el);

    const key = inputId.replace('opt-', '');
    const current = getSettingsState();
    if (current && key in current) {
      current[key] = nextVal;
      saveCurrentSettings(immediate);
      if (key === 'maxLen' || key === 'threads' || key === 'offsetT' || key === 'duration') {
        if (key === 'offsetT' || key === 'duration') {
          clearQuickRangeValidationError();
          resetQuickRangeModeIfZero();
        }
        if (key === 'maxLen') {
          collapseCustomMaxLenIfPreset(nextVal);
        }
        updateTranscribeUIConfigs();
      }
    }
  }
}

export function setupNumberInputControls(): void {
  if (typeof document === 'undefined') return;
  document.querySelectorAll('.number-input-control').forEach(ctrl => {
    const input = ctrl.querySelector('input') as HTMLInputElement | null;
    if (!input || ctrl.hasAttribute('data-custom-stepper') || input.id === 'quick-adv-maxLen') {
      return;
    }
    if ((ctrl as any)._stepperInitialized) {
      updateStepperButtonStates(input);
      return;
    }
    (ctrl as any)._stepperInitialized = true;

    const incBtn = ctrl.querySelector('button:last-child');
    let step = 1;
    if (incBtn) {
      const match = incBtn.getAttribute('onclick')?.match(/,\s*([0-9.]+)\)/);
      if (match) step = parseFloat(match[1]) || 1;
    }

    let hasUncommittedInput = false;

    const commitValue = (immediate = true) => {
      const rawVal = input.value;
      const clamped = clampNumberSetting(input.id, rawVal);
      const key = input.id.replace('opt-', '');
      const current = getSettingsState();
      const alreadySynced =
        !hasUncommittedInput &&
        rawVal === String(clamped) &&
        Boolean(current && key in current && current[key] === clamped);

      if (alreadySynced) {
        updateStepperButtonStates(input);
        return;
      }

      hasUncommittedInput = false;
      input.value = String(clamped);
      updateStepperButtonStates(input);
      if (current && key in current) {
        current[key] = clamped;
        if (key === 'offsetT' || key === 'duration') {
          clearQuickRangeValidationError();
          resetQuickRangeModeIfZero();
        }
        if (key === 'maxLen') {
          collapseCustomMaxLenIfPreset(clamped);
        }
        saveCurrentSettings(immediate);
        if (key === 'threads' || key === 'offsetT' || key === 'duration' || key === 'maxLen') {
          updateTranscribeUIConfigs();
        }
      }
    };

    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        incrementNumber(input.id, step, false);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        decrementNumber(input.id, step, false);
      } else if (e.key === 'PageUp') {
        e.preventDefault();
        incrementNumber(input.id, step * 5, false);
      } else if (e.key === 'PageDown') {
        e.preventDefault();
        decrementNumber(input.id, step * 5, false);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        commitValue(true);
        input.blur();
      } else if (e.key === 'Escape') {
        hasUncommittedInput = false;
        const key = input.id.replace('opt-', '');
        const current = getSettingsState();
        if (current && key in current) {
          input.value = String(current[key]);
        }
        updateStepperButtonStates(input);
        input.blur();
      }
    });

    input.addEventListener('focus', () => {
      setTimeout(() => input.select(), 10);
    });

    input.addEventListener('input', () => {
      hasUncommittedInput = true;
      let cleaned = input.value.replace(/[^0-9\u06F0-\u06F9\u0660-\u0669\-]/g, '');
      if (cleaned.lastIndexOf('-') > 0) {
        cleaned = cleaned.charAt(0) === '-' ? '-' + cleaned.replace(/\-/g, '') : cleaned.replace(/\-/g, '');
      }
      input.value = cleaned;
      updateStepperButtonStates(input);
      const key = input.id.replace('opt-', '');
      const current = getSettingsState();
      const asciiCleaned = normalizeDigitsToAscii(cleaned);
      if (asciiCleaned !== '' && asciiCleaned !== '-' && current && key in current) {
        const num = clampNumberSetting(input.id, asciiCleaned);
        current[key] = num;
        saveCurrentSettings(false);
      }
    });

    input.addEventListener('blur', () => commitValue(true));
    input.addEventListener('change', () => commitValue(true));

    (ctrl as any)._wheelAccumulator = 0;
    ctrl.addEventListener('wheel', (e: any) => {
      if (document.activeElement !== input) {
        return;
      }
      e.preventDefault();
      (ctrl as any)._wheelAccumulator = ((ctrl as any)._wheelAccumulator || 0) + e.deltaY;
      const NOTCH_THRESHOLD = 50;
      if (Math.abs((ctrl as any)._wheelAccumulator) >= NOTCH_THRESHOLD) {
        const ticks = Math.trunc((ctrl as any)._wheelAccumulator / NOTCH_THRESHOLD);
        (ctrl as any)._wheelAccumulator -= ticks * NOTCH_THRESHOLD;
        if (ticks < 0) {
          incrementNumber(input.id, step * Math.abs(ticks), false);
        } else if (ticks > 0) {
          decrementNumber(input.id, step * ticks, false);
        }
      }
    }, { passive: false });

    updateStepperButtonStates(input);
  });
}

// ----------------- Output Directory Management -----------------
export function toggleOutputDirCustomField(): void {
  if (typeof document === 'undefined') return;
  const modeEl = document.getElementById('opt-outputDirMode') as HTMLSelectElement | null;
  const cardEl = document.getElementById('output-dir-custom-card');
  const wrapEl = document.getElementById('output-dir-custom-wrap');

  if (cardEl) {
    if (modeEl && modeEl.value === 'custom') {
      cardEl.style.display = 'flex';
    } else {
      cardEl.style.display = 'none';
    }
  }
  if (wrapEl) {
    if (modeEl && modeEl.value === 'custom') {
      wrapEl.style.display = 'flex';
    } else {
      wrapEl.style.display = 'none';
    }
  }
  if (typeof updateTranscribeOutputDirUI === 'function') {
    updateTranscribeOutputDirUI();
  }
  const win = getGlobal();
  if (typeof win.syncCustomSelects === 'function') {
    win.syncCustomSelects();
  }
}

let _isBrowsingOutputDir = false;
let _isOpeningOutputDir = false;

export async function openCustomOutputDir(): Promise<void> {
  if (_isOpeningOutputDir) return;
  _isOpeningOutputDir = true;

  const current = getSettingsState();
  const rawDirPath =
    (current && current.outputDirPath) ||
    (document.getElementById('opt-outputDirPath') as HTMLInputElement | null)?.value ||
    '';
  const dirPath = String(rawDirPath).trim();
  if (!dirPath) {
    _isOpeningOutputDir = false;
    showNotification(t('toasts.noOutputDirFound'), "info");
    return;
  }

  try {
    try {
      await invoke('verify_directory_writable', { dirPath });
    } catch (permErr) {
      showNotification(t('toasts.outputDirNotWritable', { error: String(permErr) }), "error");
      return;
    }
    await openFileInEditor(dirPath);
  } catch (err: any) {
    console.error('Failed to open output directory:', err);
    const msg = (err && (err.message || err.toString())) || String(err);
    showNotification(t('toasts.openFolderError', { error: msg }), "error");
  } finally {
    setTimeout(() => {
      _isOpeningOutputDir = false;
    }, 1000);
  }
}

async function applySelectedCustomOutputDir(dir: string, setCustomMode: boolean): Promise<boolean> {
  try {
    await invoke('verify_directory_writable', { dirPath: dir });
  } catch (permErr) {
    showNotification(t('toasts.outputDirNotWritable', { error: String(permErr) }), "error");
    return false;
  }

  const optPath = document.getElementById('opt-outputDirPath') as HTMLInputElement | null;
  if (optPath) {
    optPath.value = dir;
    const isolated = isolateLtr(dir);
    optPath.title = isolated;
    if (optPath.parentElement) {
      optPath.parentElement.title = isolated;
    }
  }

  const current = getSettingsState();
  if (current) {
    if (setCustomMode) {
      current.outputDirMode = 'custom';
      const optMode = document.getElementById('opt-outputDirMode') as HTMLSelectElement | null;
      if (optMode) optMode.value = 'custom';
    }
    current.outputDirPath = dir;
    await saveCurrentSettings(true);
  }

  if (setCustomMode) {
    toggleOutputDirCustomField();
  } else {
    updateTranscribeOutputDirUI();
  }
  return true;
}

export async function browseOutputDir(): Promise<void> {
  if (_isBrowsingOutputDir) return;
  _isBrowsingOutputDir = true;

  const inputEl = document.getElementById('opt-outputDirPath') as HTMLInputElement | null;
  const pathControl = inputEl?.closest('.setting-control-path');
  const browseBtn = pathControl?.querySelector('.path-browse-btn') as HTMLButtonElement | null;
  const pathField = pathControl?.querySelector('.readonly-path-field') as HTMLElement | null;
  if (browseBtn) browseBtn.disabled = true;
  if (pathField) pathField.style.pointerEvents = 'none';

  try {
    const dir = await invoke('select_directory');
    if (dir) {
      await applySelectedCustomOutputDir(dir, false);
    }
  } catch (err) {
    console.error('Failed to select output directory:', err);
  } finally {
    if (browseBtn) browseBtn.disabled = false;
    if (pathField) pathField.style.pointerEvents = '';
    _isBrowsingOutputDir = false;
  }
}

let _isBrowsingTranscribeOutputDir = false;

export async function browseTranscribeOutputDir(): Promise<void> {
  if (_isBrowsingTranscribeOutputDir) return;
  _isBrowsingTranscribeOutputDir = true;
  const browseBtn = document.getElementById('btn-browse-transcribe-dir') as HTMLButtonElement | null;
  if (browseBtn) browseBtn.disabled = true;

  try {
    const dir = await invoke('select_directory');
    if (dir) {
      await applySelectedCustomOutputDir(dir, true);
    }
  } catch (err) {
    console.error('Failed to select transcribe output directory:', err);
  } finally {
    if (browseBtn) browseBtn.disabled = false;
    _isBrowsingTranscribeOutputDir = false;
  }
}

/**
 * Switches output save location mode from Transcription Setup while keeping Settings in sync
 * and preserving any previously configured custom path when returning to `input_dir`.
 */
export async function setTranscribeOutputDirMode(mode: 'input_dir' | 'custom'): Promise<void> {
  const current = getSettingsState();
  if (!current) return;

  if (mode === 'custom') {
    const existingPath = String(current.outputDirPath || '').trim();
    if (!existingPath) {
      await browseTranscribeOutputDir();
      return;
    }
    if (current.outputDirMode === 'custom') {
      updateTranscribeOutputDirUI();
      return;
    }
    current.outputDirMode = 'custom';
  } else {
    if (current.outputDirMode === 'input_dir') {
      updateTranscribeOutputDirUI();
      return;
    }
    current.outputDirMode = 'input_dir';
  }

  const optMode = document.getElementById('opt-outputDirMode') as HTMLSelectElement | null;
  if (optMode) optMode.value = current.outputDirMode;

  await saveCurrentSettings(true);
  toggleOutputDirCustomField();
}

export function updateTranscribeOutputDirUI(): void {
  if (typeof document === 'undefined') return;
  const current = getSettingsState();
  const isCustomMode = Boolean(current && current.outputDirMode === 'custom');
  const customPath = String(current?.outputDirPath || '').trim();
  const hasCustomPath = Boolean(customPath);

  const inputModeBtn = document.getElementById('quick-output-mode-input');
  const customModeBtn = document.getElementById('quick-output-mode-custom');
  if (inputModeBtn) {
    inputModeBtn.classList.toggle('active', !isCustomMode);
    if (typeof inputModeBtn.setAttribute === 'function') {
      inputModeBtn.setAttribute('aria-checked', !isCustomMode ? 'true' : 'false');
      inputModeBtn.setAttribute('tabindex', !isCustomMode ? '0' : '-1');
    }
  }
  if (customModeBtn) {
    customModeBtn.classList.toggle('active', isCustomMode);
    if (typeof customModeBtn.setAttribute === 'function') {
      customModeBtn.setAttribute('aria-checked', isCustomMode ? 'true' : 'false');
      customModeBtn.setAttribute('tabindex', isCustomMode ? '0' : '-1');
    }
  }

  const customRow = document.getElementById('transcribe-output-custom-row');
  if (customRow) {
    customRow.style.display = isCustomMode ? 'block' : 'none';
  }

  const dirTextEl = document.getElementById('transcribe-output-dir-text');
  if (dirTextEl) {
    if (hasCustomPath) {
      if (typeof dirTextEl.removeAttribute === 'function') {
        dirTextEl.removeAttribute('data-i18n');
      }
      dirTextEl.textContent = customPath;
      dirTextEl.title = isolateLtr(customPath);
      dirTextEl.classList.add('has-custom-path');
    } else if (isCustomMode) {
      if (typeof dirTextEl.setAttribute === 'function') {
        dirTextEl.setAttribute('data-i18n', 'settings.outputDirSelectPlaceholder');
      }
      dirTextEl.textContent = t('settings.outputDirSelectPlaceholder') || 'Select output folder...';
      if (typeof dirTextEl.removeAttribute === 'function') {
        dirTextEl.removeAttribute('title');
      }
      dirTextEl.classList.remove('has-custom-path');
    } else {
      if (typeof dirTextEl.setAttribute === 'function') {
        dirTextEl.setAttribute('data-i18n', 'transcribe.sameAsSource');
      }
      dirTextEl.textContent = t('transcribe.sameAsSource') || t('translate.sameAsSource') || 'Same as source file folder';
      if (typeof dirTextEl.removeAttribute === 'function') {
        dirTextEl.removeAttribute('title');
      }
      dirTextEl.classList.remove('has-custom-path');
    }
  }

  const openBtn = document.getElementById('btn-open-transcribe-dir') as HTMLButtonElement | null;
  if (openBtn) {
    openBtn.disabled = !hasCustomPath;
  }

  if (typeof updateDeckScrollCue === 'function') {
    updateDeckScrollCue();
  }
}

// ----------------- Auto Unload / Disposal Event Listeners -----------------
export function flushPendingSettingsOnUnload(): Promise<void> {
  const win = getGlobal();
  const providerFlush =
    typeof win?.flushPendingProviderGeneralChanges === 'function'
      ? win.flushPendingProviderGeneralChanges()
      : null;

  const flushCore = (): Promise<void> => {
    const current = getSettingsState();
    let hadPendingInputCommit = false;

    if (typeof document !== 'undefined' && current) {
      const activeEl = document.activeElement as HTMLInputElement | null;
      if (
        activeEl &&
        activeEl.tagName === 'INPUT' &&
        activeEl.type === 'number' &&
        typeof activeEl.id === 'string' &&
        activeEl.id.startsWith('opt-') &&
        !activeEl.closest?.('.number-input-control')
      ) {
        const key = activeEl.id.slice(4);
        const normalized = normalizeDigitsToAscii(activeEl.value).trim();
        if (normalized && normalized !== '-' && normalized !== '.') {
          if (INT_SETTING_KEYS.has(key)) {
            current[key] = clampIntSettingValue(key, normalized);
            hadPendingInputCommit = true;
          } else if (FLOAT_SETTING_KEYS.has(key)) {
            current[key] = clampFloatSettingValue(key, normalized);
            hadPendingInputCommit = true;
          }
        }
      }
    }

    const hadPendingToggle = clearPendingToggleSaveTimers();
    const hadPendingZoom = clearPendingUiZoomSave();
    const hadPendingModels =
      typeof win?.flushPendingModelCatalogChanges === 'function'
        ? Boolean(win.flushPendingModelCatalogChanges())
        : false;

    if ((saveSettingsDebounceTimer || hasUnsavedSettings || hadPendingModels || hadPendingInputCommit || hadPendingToggle || hadPendingZoom) && current) {
      if (saveSettingsDebounceTimer) {
        clearTimeout(saveSettingsDebounceTimer);
        saveSettingsDebounceTimer = null;
      }
      hasUnsavedSettings = false;
      try {
        if (typeof localStorage !== 'undefined' && typeof localStorage.setItem === 'function') {
          if (typeof current.monochromeCanvas === 'boolean') {
            localStorage.setItem('whisper_monochrome_canvas', current.monochromeCanvas ? 'true' : 'false');
          }
          if (typeof current.highContrast === 'boolean') {
            localStorage.setItem('whisper_high_contrast', current.highContrast ? 'true' : 'false');
          }
        }
      } catch (_) {}
      try {
        const cleanPayload = sanitizeSettingsPayload(current);
        return Promise.resolve(invoke('save_settings', { settings: cleanPayload }))
          .then(() => undefined)
          .catch(() => {
            hasUnsavedSettings = true;
          });
      } catch (_) {}
    }
    return Promise.resolve();
  };

  if (providerFlush) {
    return Promise.resolve(providerFlush).then(() => flushCore());
  }
  return flushCore();
}

if (typeof window !== 'undefined') {
  (window as any).flushPendingSettingsOnUnload = flushPendingSettingsOnUnload;
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('beforeunload', () => {
    void flushPendingSettingsOnUnload();
  });

  window.addEventListener('pagehide', () => {
    void flushPendingSettingsOnUnload();
    const win = getGlobal();
    if (win.hardsubController && typeof win.hardsubController.dispose === 'function') {
      win.hardsubController.dispose();
    }
  });
}

// ----------------- Bindings to Window Global Object -----------------
export function syncSettingsManagerWindowBindings(): void {
  const win = getGlobal();
  if (!win) return;

  win.selectBackend = selectBackend;
  win.openModelsDirectory = openModelsDirectory;
  win.browseModelsDirectory = browseModelsDirectory;
  win.switchSettingsCategory = switchSettingsCategory;
  win.clearSettingsSearch = clearSettingsSearch;
  win.filterSettings = filterSettings;
  win.confirmResetWhisperEngine = confirmResetWhisperEngine;
  win.incrementNumber = incrementNumber;
  win.decrementNumber = decrementNumber;
  win.scanAndPopulateModels = scanAndPopulateModels;
  win.toggleOutputDirCustomField = toggleOutputDirCustomField;
  win.openCustomOutputDir = openCustomOutputDir;
  win.browseOutputDir = browseOutputDir;
  win.setTranscribeOutputDirMode = setTranscribeOutputDirMode;
  win.browseTranscribeOutputDir = browseTranscribeOutputDir;
  win.updateTranscribeOutputDirUI = updateTranscribeOutputDirUI;
  win.updateTranscribeUIConfigs = updateTranscribeUIConfigs;
  win.openTranscriptionSettings = openTranscriptionSettings;
  win.toggleQuickVad = toggleQuickVad;
  win.toggleQuickOutputFormat = toggleQuickOutputFormat;
  win.applyRecommendedThreads = applyRecommendedThreads;
  win.setQuickRangeMode = setQuickRangeMode;
  win.resetTranscribeTimeRange = resetTranscribeTimeRange;
  win.updateTranscribeRangeVisibility = updateTranscribeRangeVisibility;
  win.validateAndApplyQuickTimeRange = validateAndApplyQuickTimeRange;
  win.capturePlayerTimeForRange = capturePlayerTimeForRange;
  win.setQuickMaxLen = setQuickMaxLen;
  win.activateCustomMaxLen = activateCustomMaxLen;
  win.stepQuickMaxLen = stepQuickMaxLen;
  win.setConfidenceThresholdPreference = setConfidenceThresholdPreference;
  win.adjustConfidenceThresholdPreference = adjustConfidenceThresholdPreference;
  win.syncQuickTimeRangeUI = syncQuickTimeRangeUI;
  win.updateDeckScrollCue = updateDeckScrollCue;
  win.markSettingsDirty = markSettingsDirty;
  win.flushPendingSettingsOnUnload = flushPendingSettingsOnUnload;
  win.saveCurrentSettings = saveCurrentSettings;
  win.refreshSettings = refreshSettings;
  win.refreshBuildStatuses = refreshBuildStatuses;
  win.setupNumberInputControls = setupNumberInputControls;
  win.setupQuickConfigDeckEventListeners = setupQuickConfigDeckEventListeners;

  try {
    const descSettings = Object.getOwnPropertyDescriptor(win, 'settingsState');
    if (descSettings && !descSettings.get && win.settingsState !== undefined && settingsState === null) {
      settingsState = win.settingsState;
    }
    const descBackends = Object.getOwnPropertyDescriptor(win, 'compiledBackends');
    if (descBackends && !descBackends.get && win.compiledBackends !== undefined && Object.keys(compiledBackends).length === 0) {
      compiledBackends = win.compiledBackends;
    }
    const descTrans = Object.getOwnPropertyDescriptor(win, 'localScannedTransModels');
    if (descTrans && !descTrans.get && Array.isArray(win.localScannedTransModels) && localScannedTransModels.length === 0) {
      localScannedTransModels = [...win.localScannedTransModels];
    }
    const descVad = Object.getOwnPropertyDescriptor(win, 'localScannedVadModels');
    if (descVad && !descVad.get && Array.isArray(win.localScannedVadModels) && localScannedVadModels.length === 0) {
      localScannedVadModels = [...win.localScannedVadModels];
    }

    Object.defineProperties(win, {
      settingsState: {
        get() { return settingsState; },
        set(val: SettingsState | null) { settingsState = val; },
        configurable: true,
        enumerable: true
      },
      compiledBackends: {
        get() { return compiledBackends; },
        set(val: Record<string, boolean>) { compiledBackends = val && typeof val === 'object' ? val : {}; },
        configurable: true,
        enumerable: true
      },
      activeSettingsCat: {
        get() { return activeSettingsCat; },
        set(val: string) { activeSettingsCat = typeof val === 'string' ? val : 'app'; },
        configurable: true,
        enumerable: true
      },
      localScannedTransModels: {
        get() { return [...localScannedTransModels]; },
        set(val: string[]) { localScannedTransModels = Array.isArray(val) ? [...val] : []; },
        configurable: true,
        enumerable: true
      },
      localScannedVadModels: {
        get() { return [...localScannedVadModels]; },
        set(val: string[]) { localScannedVadModels = Array.isArray(val) ? [...val] : []; },
        configurable: true,
        enumerable: true
      }
    });
  } catch {
    win.settingsState = settingsState;
    win.compiledBackends = compiledBackends;
    win.activeSettingsCat = activeSettingsCat;
    win.localScannedTransModels = localScannedTransModels;
    win.localScannedVadModels = localScannedVadModels;
  }
}

registerTranscribeDeckHost({
  getSettingsState,
  getCompiledBackends,
  getLocalScannedVadModels,
  saveCurrentSettings,
  selectBackend,
  switchSettingsCategory,
  updateTranscribeOutputDirUI,
  safeApplyDynamicDirection,
  updateStepperButtonStates,
  notifyDeckScrollCue: updateDeckScrollCue,
  setTranscribeOutputDirMode
});

if (typeof window !== 'undefined') {
  syncSettingsManagerWindowBindings();
}

export const settingsManager = {
  getSettingsState,
  setSettingsState,
  getCompiledBackends,
  setCompiledBackends,
  getActiveSettingsCat,
  setActiveSettingsCat,
  getLocalScannedTransModels,
  setLocalScannedTransModels,
  getLocalScannedVadModels,
  setLocalScannedVadModels,
  syncWindowBindings: syncSettingsManagerWindowBindings,
  selectBackend,
  refreshBuildStatuses,
  openModelsDirectory,
  browseModelsDirectory,
  extractVadVersionParts,
  compareVadModelsByVersionDesc,
  scanAndPopulateModels,
  switchSettingsCategory,
  clearSettingsSearch,
  executeFilterSettings,
  filterSettings,
  refreshSettings,
  bindSettingsToDOM,
  syncJsonConfidenceDependency,
  syncConfidenceThresholdSettingsUI,
  setConfidenceThresholdPreference,
  adjustConfidenceThresholdPreference,
  formatFFmpegVersion,
  refreshFFmpegStatus,
  formatWhisperVersion,
  refreshWhisperStatus,
  isFfmpegBundledAvailable,
  isWhisperBundledAvailable,
  isWhisperEngineDetected,
  resyncEngineSourceControls,
  validateExecutionEnginesPreflight,
  INT_SETTING_KEYS,
  FLOAT_SETTING_KEYS,
  sanitizeSettingsPayload,
  markSettingsDirty,
  flushPendingSettingsOnUnload,
  saveCurrentSettings,
  confirmResetWhisperEngine,
  getStepperBounds,
  updateStepperButtonStates,
  updateAllStepperButtons,
  clampNumberSetting,
  incrementNumber,
  decrementNumber,
  setupNumberInputControls,
  toggleOutputDirCustomField,
  openCustomOutputDir,
  browseOutputDir,
  setTranscribeOutputDirMode,
  browseTranscribeOutputDir,
  updateTranscribeOutputDirUI,
  updateTranscribeUIConfigs,
  openTranscriptionSettings,
  setupQuickConfigDeckEventListeners,
  toggleQuickVad,
  toggleQuickOutputFormat,
  applyRecommendedThreads,
  setQuickRangeMode,
  resetTranscribeTimeRange,
  updateTranscribeRangeVisibility,
  validateAndApplyQuickTimeRange,
  capturePlayerTimeForRange,
  setQuickMaxLen,
  activateCustomMaxLen,
  stepQuickMaxLen,
  syncQuickOutputFormatsUI,
  syncQuickTimeRangeUI,
  syncQuickAdvancedUI,
  safeApplyDynamicDirection
};

export default settingsManager;
