// AI Translation Configuration, Providers Registry, & Models Management
import { t, isRtlLanguage, getLanguage, firstStrongDirection } from '../i18n/index';
import { escapeHTML } from './logsController';
import { CustomSelect, customSelectsMap, syncCustomSelects } from './customSelect';
import { getSettingsState, type SettingsState } from './settingsManager';
import { showBatchErrorDialog, type ToastAction } from './appModal';

if (typeof window === 'undefined') {
  (globalThis as any).window = globalThis;
}

import {
  type ModelObject,
  type ProviderConfig,
  POPULAR_PROVIDER_FILTERS,
  readProviders,
  writeProviders,
  normalizeModelId,
  isModelIdMatch,
  isModelReasoningSupported,
  hasDuplicateModelId,
  normalizeProviderModel,
  normalizeProviderModelsList
} from './providerHelpers';

export { type ModelObject, type ProviderConfig, POPULAR_PROVIDER_FILTERS };

declare global {
  interface Window {
    populateProvidersDropdown: () => void;
    renderProvidersGrid: (providers?: ProviderConfig[] | null) => void;
    onProviderChanged: (keepCurrentTab?: boolean | string, skipTableRender?: boolean) => void;
    togglePasswordVisibility: (inputId: string, btn: HTMLElement) => Promise<void>;
    switchProviderTab: (tab: string) => void;
    saveActiveProviderGeneral: (silent?: boolean) => Promise<boolean>;
    deleteProviderByName: (providerName: string) => Promise<void>;
    deleteActiveProvider: () => Promise<void>;
    toEnglishDigits: (str: any) => string;
    formatTokensShort: (num: any) => string;
    parseTokensInput: (val: any) => number;
    formatNumberForLang: (num: any) => string;
    isReasoningSupportedModel: (modelObj: any) => boolean;
    changeModelsPageSize: (newSize: any) => void;
    updateFilterCounts: () => void;
    updateFilterCountsFromDOM: () => void;
    clearModelsSearch: () => void;
    renderModelsRegistryTable: (provider: ProviderConfig) => void;
    updateActiveModelBannerUI: (modelId: string) => void;
    syncActiveModelSelectionUI: (modelId: string) => void;
    syncTranslationSettingsViewIfVisible: () => void;
    closeSharedReasoningMenu?: () => void;
    setActiveModelFromTable: (modelId: string) => Promise<void>;
    toggleSortModels: (col: string) => void;
    changeModelsPage: (delta: number) => void;
    applyModelsFilterAndRender: (delay?: number) => void;
    addManualModelRow: (modelId?: string, contextWindow?: number, reasoning?: string, isActive?: boolean, focus?: boolean, supportsReasoning?: boolean) => void;
    fetchActiveProviderModels: () => Promise<void>;
    saveActiveProviderModels: (keepCurrentTab?: boolean, skipTableRender?: boolean, targetProviderName?: string | null) => Promise<void>;
    filterModelsTable: (delay?: number) => void;
    filterModelsStatus: (status: string, delay?: number) => void;
    openAddProviderModal: () => void;
    closeProviderModal: () => void;
    saveProviderConfig: () => Promise<void>;
    showBatchErrorDialog: (fileName: string, errorMsg: string) => Promise<string>;
    resolveBatchError?: (choice: string) => void;
    setupTranslationEventListeners: () => void;
    handleTestModalBackdropClick: (event: any) => void;
    abortAndCloseTestModal: () => Promise<void>;
    closeTestModal: () => void;
    testTranslationConnection: () => Promise<void>;
    toggleTranslationSubSettingsVisibility: () => void;
    syncProviderModelsFromSettings: () => void;
    translationStudioController?: any;
    settingsState: SettingsState | null;
    saveCurrentSettings: (immediate?: boolean) => any;
    markSettingsDirty: () => void;
    flushPendingModelCatalogChanges: () => boolean;
    showNotification: (msg: string, type: string, customDuration?: number | null, action?: ToastAction | null) => void;
    showConfirmModal: (title: string, message: string, confirmButtonText?: string | null) => Promise<boolean>;
    updateTranscribeUIConfigs: () => void;
    applyDynamicDirection?: (el: HTMLElement) => void;
    formatLocalizedNumber?: (num: any, lang?: string, maxFrac?: number) => string;
    currentProviderModels?: ModelObject[];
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

const saveSettings = async (immediate = false): Promise<void> => {
  const win = getGlobal();
  if (typeof win.saveCurrentSettings === 'function') {
    await win.saveCurrentSettings(immediate);
  }
};

const syncProviderCustomSelects = (): void => {
  const win = getGlobal();
  const fn = typeof win?.syncCustomSelects === 'function' ? win.syncCustomSelects : syncCustomSelects;
  if (typeof fn === 'function') {
    fn(false, true);
  }
};

const notify = (msg: string, type: 'info' | 'success' | 'error' = 'info'): void => {
  const win = getGlobal();
  if (typeof win.showNotification === 'function') {
    win.showNotification(msg, type);
  }
};

const confirmModal = async (title: string, message: string, confirmButtonText: string): Promise<boolean> => {
  const win = getGlobal();
  if (typeof win.showConfirmModal === 'function') {
    return win.showConfirmModal(title, message, confirmButtonText);
  }
  return false;
};

const applyDynamicDir = (el: HTMLElement | null): void => {
  if (!el) return;
  const win = getGlobal();
  if (typeof win.applyDynamicDirection === 'function') {
    win.applyDynamicDirection(el);
  }
};

const triggerUpdateTranscribeUI = (): void => {
  const win = getGlobal();
  if (typeof win.updateTranscribeUIConfigs === 'function') {
    win.updateTranscribeUIConfigs();
  }
};

import {
  toEnglishDigits,
  formatTokensShort,
  parseTokensInput,
  formatNumberForLang,
  formatLocalizedNumber
} from '../i18n/formatters';

export {
  toEnglishDigits,
  formatTokensShort,
  parseTokensInput,
  formatNumberForLang,
  formatLocalizedNumber
};

import { _trapModalFocus } from './appModal';
export { _trapModalFocus };

let providersCorruptToastShown = false;

function readProvidersSafe(settingsState: { translateAiProviders?: string } | null | undefined): ProviderConfig[] {
  return readProviders(settingsState, (err) => {
    console.error('Corrupt translateAiProviders JSON:', err);
    if (!providersCorruptToastShown) {
      providersCorruptToastShown = true;
      notify(t('toasts.providersJsonCorrupt'), 'error');
    }
  });
}

let currentProviderModels: ModelObject[] = [];
let currentModelsProviderName = '';
let currentModelsSortCol: string | null = null;
let currentModelsSortDir: 'asc' | 'desc' | 'none' = 'none';
let currentModelsPage = 1;
export const DEFAULT_MODELS_PAGE_SIZE = 20;
let currentModelsPageSize: number | 'all' = (function() {
  if (typeof localStorage === 'undefined') return DEFAULT_MODELS_PAGE_SIZE;
  try {
    const saved = localStorage.getItem('whisper_models_page_size');
    if (saved === 'all') return 'all';
    const parsed = parseInt(saved || '', 10);
    return (parsed === 20 || parsed === 50 || parsed === 100) ? parsed : DEFAULT_MODELS_PAGE_SIZE;
  } catch {
    return DEFAULT_MODELS_PAGE_SIZE;
  }
})();

let currentModelStatusFilter = 'all';
let filterTimeout: any = null;
let modelSaveDebounceTimer: any = null;
let isPreviewTesting = false;
let previewTestId = 0;
let _providerModalTrap: any = null;
let _testModalTrap: any = null;
let modelsFetchActiveProvider: string | null = null;
let providerKeyLoadSeq = 0;
let hasDirtyProviderGeneral = false;
let providerGeneralMutationSeq = 0;
let providerLoadSeq = 0;
let lastProviderLoadMutationSeq = 0;
let providerKeyringMutationSeq = 0;
let lastProviderLoadKeyringSeq = 0;
let inFlightProviderGeneralSave: Promise<boolean> | null = null;
let activeProviderGeneralFlush: Promise<boolean> | null = null;
const modelsFetchSeqByProvider = new Map<string, number>();
const modelsCatalogEditSeqByProvider = new Map<string, number>();
const lastOptOutLoadSeqByProvider = new Map<string, number>();
let providerModalCloseTimer: ReturnType<typeof setTimeout> | null = null;
let isSavingProviderConfig = false;
let isDeletingProvider = false;
let isModelsTableDirty = true;
let pendingModelsScrollReset = false;
let modelsTableLayoutSeq = 0;
let renderedActiveModelId = '';

function markModelsTableDirty(bumpLayout = true): void {
  isModelsTableDirty = true;
  if (bumpLayout) {
    modelsTableLayoutSeq++;
  }
}

function isModelsTableViewVisible(): boolean {
  if (typeof document === 'undefined') return false;
  const settingsPanel = document.getElementById('panel-settings');
  if (settingsPanel && !settingsPanel.classList?.contains('active')) {
    return false;
  }
  const translationGroup = document.getElementById('group-translation');
  if (translationGroup) {
    const isGroupVisible =
      translationGroup.classList?.contains('active') ||
      translationGroup.style.display === 'block' ||
      translationGroup.style.display === 'flex';
    if (!isGroupVisible) return false;
  }
  const modelsTab = document.getElementById('provider-tab-models');
  if (modelsTab && modelsTab.style.display === 'none') {
    return false;
  }
  return true;
}

const MODELS_VIRTUAL_THRESHOLD = 50;
const MODELS_VIRTUAL_ROW_HEIGHT = 45;
const MODELS_VIRTUAL_OVERSCAN = 8;

interface VirtualModelsTableState {
  pageItems: ModelObject[];
  startIndex: number;
  activeModelId: string;
  rowHeight: number;
  rangeStart: number;
  rangeEnd: number;
  scrollRaf: number | null;
}

let virtualModelsTable: VirtualModelsTableState | null = null;
let virtualTableTopSpacer: HTMLElement | null = null;
let virtualTableMidSpacer: HTMLElement | null = null;
let virtualTableBottomSpacer: HTMLElement | null = null;
const rowModelObjMap = new WeakMap<HTMLElement, ModelObject>();

const REASONING_LEVEL_OPTIONS = ['None', 'Minimal', 'Low', 'Medium', 'High', 'XHigh', 'Max', 'Ultra'] as const;
const reasoningPickerCallbacks = new WeakMap<HTMLElement, (newVal: string) => void>();
let sharedReasoningMenuEl: HTMLElement | null = null;
let activeReasoningPickerEl: HTMLElement | null = null;
let activeReasoningTriggerEl: HTMLElement | null = null;
let sharedReasoningFocusedIdx = -1;
let sharedReasoningDocPointerHandler: ((e: PointerEvent) => void) | null = null;
let sharedReasoningKeydownHandler: ((e: KeyboardEvent) => void) | null = null;
let sharedReasoningScrollResizeHandler: ((e: Event) => void) | null = null;

function dedupeLiveModels(models: ModelObject[]): ModelObject[] {
  const seen = new Set<string>();
  const result: ModelObject[] = [];
  let hasBlankDraft = false;
  for (const m of models) {
    if (!m || typeof m !== 'object') continue;
    const rawId = String(m.id || '').trim();
    if (!rawId) {
      if (!hasBlankDraft) {
        hasBlankDraft = true;
        result.push(m);
      }
      continue;
    }
    const key = normalizeModelId(rawId);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(m);
  }
  return result;
}

export function isReasoningSupportedModel(modelObj: any): boolean {
  if (!modelObj) return false;
  if (typeof modelObj === 'object') {
    return isModelReasoningSupported(modelObj);
  }
  if (typeof modelObj === 'string') {
    let found = currentProviderModels.find(m => m && m.id === modelObj);
    if (!found) {
      const settings = getSettingsState();
      const providers = readProvidersSafe(settings);
      for (const p of providers) {
        if (Array.isArray(p.models)) {
          const m = p.models.find((mod: any) => mod && mod.id === modelObj);
          if (m) {
            found = m;
            break;
          }
        }
      }
    }
    if (found) {
      return isReasoningSupportedModel(found);
    }
  }
  return false;
}

function closeSharedReasoningMenu(restoreFocus = false): void {
  if (sharedReasoningDocPointerHandler && typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
    document.removeEventListener('pointerdown', sharedReasoningDocPointerHandler as any, true);
  }
  if (sharedReasoningKeydownHandler && typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
    document.removeEventListener('keydown', sharedReasoningKeydownHandler, true);
  }
  if (sharedReasoningScrollResizeHandler && typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
    window.removeEventListener('scroll', sharedReasoningScrollResizeHandler, true);
    window.removeEventListener('resize', sharedReasoningScrollResizeHandler);
  }
  if (activeReasoningPickerEl) {
    activeReasoningPickerEl.classList.remove('open');
  }
  if (activeReasoningTriggerEl) {
    activeReasoningTriggerEl.setAttribute('aria-expanded', 'false');
    if (restoreFocus && typeof activeReasoningTriggerEl.focus === 'function') {
      activeReasoningTriggerEl.focus();
    }
  }
  if (sharedReasoningMenuEl) {
    sharedReasoningMenuEl.classList.remove('open', 'keyboard-nav');
  }
  activeReasoningPickerEl = null;
  activeReasoningTriggerEl = null;
  sharedReasoningFocusedIdx = -1;
}

function positionSharedReasoningMenu(triggerEl: HTMLElement): void {
  if (!sharedReasoningMenuEl || typeof document === 'undefined' || typeof window === 'undefined') return;
  const rect = triggerEl.getBoundingClientRect();
  const cssZoom = parseFloat(document.documentElement.style.zoom || '1') || 1;
  const normalizedRect = {
    left: rect.left / cssZoom,
    top: rect.top / cssZoom,
    bottom: rect.bottom / cssZoom
  };
  const viewportHeight = window.innerHeight / cssZoom;
  const viewportWidth = window.innerWidth / cssZoom;
  const maxHeight = 290;
  const dropdownHeight = Math.min(sharedReasoningMenuEl.scrollHeight || 260, maxHeight);
  const spaceBelow = Math.max(0, viewportHeight - normalizedRect.bottom);
  const spaceAbove = Math.max(0, normalizedRect.top);
  const openUpward = spaceBelow < dropdownHeight && spaceAbove > spaceBelow;
  const width = 110;
  const maxLeft = Math.max(8, viewportWidth - width - 8);
  const left = Math.max(8, Math.min(Math.round(normalizedRect.left), maxLeft));

  sharedReasoningMenuEl.style.position = 'fixed';
  sharedReasoningMenuEl.style.zIndex = 'var(--z-portal-dropdown, 1000010)';
  sharedReasoningMenuEl.style.width = `${width}px`;
  sharedReasoningMenuEl.style.minWidth = `${width}px`;
  sharedReasoningMenuEl.style.maxWidth = `${width}px`;
  sharedReasoningMenuEl.style.left = `${left}px`;
  sharedReasoningMenuEl.style.right = 'auto';
  sharedReasoningMenuEl.style.maxHeight = `${Math.min(maxHeight, Math.max(48, Math.floor((openUpward ? spaceAbove : spaceBelow) - 10)))}px`;

  if (openUpward) {
    sharedReasoningMenuEl.dataset.placement = 'top';
    sharedReasoningMenuEl.style.top = 'auto';
    sharedReasoningMenuEl.style.bottom = `${viewportHeight - normalizedRect.top + 4}px`;
  } else {
    sharedReasoningMenuEl.dataset.placement = 'bottom';
    sharedReasoningMenuEl.style.bottom = 'auto';
    sharedReasoningMenuEl.style.top = `${normalizedRect.bottom + 4}px`;
  }
}

function setSharedReasoningFocus(idx: number, shouldScroll = true): void {
  if (!sharedReasoningMenuEl) return;
  const optEls = Array.from(sharedReasoningMenuEl.querySelectorAll('.custom-select-option')) as HTMLElement[];
  optEls.forEach(el => el.classList.remove('focused'));
  if (idx >= 0 && idx < optEls.length) {
    sharedReasoningFocusedIdx = idx;
    const targetOpt = optEls[idx];
    targetOpt.classList.add('focused');
    if (shouldScroll) {
      if (
        typeof sharedReasoningMenuEl.scrollTop === 'number' &&
        typeof sharedReasoningMenuEl.clientHeight === 'number' &&
        typeof targetOpt.offsetTop === 'number' &&
        typeof targetOpt.offsetHeight === 'number' &&
        sharedReasoningMenuEl.clientHeight > 0
      ) {
        const optTop = targetOpt.offsetTop;
        const optBottom = optTop + targetOpt.offsetHeight;
        const viewTop = sharedReasoningMenuEl.scrollTop;
        const viewBottom = viewTop + sharedReasoningMenuEl.clientHeight;
        if (optTop - 4 < viewTop) {
          sharedReasoningMenuEl.scrollTop = Math.max(0, optTop - 4);
        } else if (optBottom + 4 > viewBottom) {
          sharedReasoningMenuEl.scrollTop = Math.max(0, optBottom + 4 - sharedReasoningMenuEl.clientHeight);
        }
      } else if (typeof targetOpt.scrollIntoView === 'function') {
        targetOpt.scrollIntoView({ block: 'nearest' });
      }
    }
    if (activeReasoningTriggerEl && targetOpt.id) {
      activeReasoningTriggerEl.setAttribute('aria-activedescendant', targetOpt.id);
    }
  } else {
    sharedReasoningFocusedIdx = -1;
    if (activeReasoningTriggerEl) {
      activeReasoningTriggerEl.removeAttribute('aria-activedescendant');
    }
  }
}

function ensureSharedReasoningMenu(): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  if (sharedReasoningMenuEl && sharedReasoningMenuEl.isConnected) {
    return sharedReasoningMenuEl;
  }
  const menu = document.createElement('div');
  menu.id = 'shared-model-reasoning-options';
  menu.className = 'custom-select-options options-for-model-reasoning custom-select-ltr';
  menu.setAttribute('role', 'listbox');
  menu.setAttribute('dir', 'ltr');
  menu.tabIndex = -1;

  REASONING_LEVEL_OPTIONS.forEach((level, idx) => {
    const opt = document.createElement('div');
    opt.className = 'custom-select-option';
    opt.id = `shared-reasoning-opt-${idx}`;
    opt.setAttribute('role', 'option');
    opt.setAttribute('aria-selected', 'false');
    opt.dataset.value = level;
    opt.dataset.index = String(idx);
    opt.textContent = level;
    menu.appendChild(opt);
  });

  menu.addEventListener('click', (e: MouseEvent) => {
    const optEl = (e.target as HTMLElement | null)?.closest?.('.custom-select-option') as HTMLElement | null;
    if (!optEl || optEl.dataset.value === undefined) return;
    e.stopPropagation();
    const picker = activeReasoningPickerEl;
    const val = optEl.dataset.value;
    closeSharedReasoningMenu(true);
    if (picker) {
      reasoningPickerCallbacks.get(picker)?.(val);
    }
  });

  menu.addEventListener('pointermove', (e: PointerEvent) => {
    menu.classList.remove('keyboard-nav');
    const optEl = (e.target as HTMLElement | null)?.closest?.('.custom-select-option') as HTMLElement | null;
    if (!optEl || optEl.dataset.index === undefined) return;
    const idx = Number(optEl.dataset.index);
    if (Number.isFinite(idx) && idx !== sharedReasoningFocusedIdx) {
      setSharedReasoningFocus(idx, false);
    }
  });

  document.body.appendChild(menu);
  sharedReasoningMenuEl = menu;
  return menu;
}

function openSharedReasoningMenu(pickerEl: HTMLElement, triggerEl: HTMLElement, keyboardNav = false): void {
  if (activeReasoningPickerEl === pickerEl) {
    closeSharedReasoningMenu(keyboardNav);
    return;
  }
  closeSharedReasoningMenu(false);
  const menu = ensureSharedReasoningMenu();
  if (!menu) return;

  if (window.customSelectsMap) {
    window.customSelectsMap.forEach(cs => {
      if (cs && cs.isOpen && typeof cs.close === 'function') cs.close();
    });
  }

  activeReasoningPickerEl = pickerEl;
  activeReasoningTriggerEl = triggerEl;
  pickerEl.classList.add('open');
  triggerEl.setAttribute('aria-expanded', 'true');
  if (triggerEl.getAttribute('aria-controls') !== 'shared-model-reasoning-options') {
    triggerEl.setAttribute('aria-controls', 'shared-model-reasoning-options');
  }
  menu.classList.toggle('keyboard-nav', keyboardNav);

  const curVal = (pickerEl.dataset.reasoning || 'None').toLowerCase();
  let selectedIdx = 0;
  const optEls = Array.from(menu.querySelectorAll('.custom-select-option')) as HTMLElement[];
  optEls.forEach((optEl, idx) => {
    const isSelected = (optEl.dataset.value || '').toLowerCase() === curVal;
    optEl.classList.toggle('selected', isSelected);
    optEl.setAttribute('aria-selected', isSelected ? 'true' : 'false');
    if (isSelected) selectedIdx = idx;
  });

  positionSharedReasoningMenu(triggerEl);
  setSharedReasoningFocus(selectedIdx);

  if (!sharedReasoningDocPointerHandler) {
    sharedReasoningDocPointerHandler = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        activeReasoningPickerEl &&
        sharedReasoningMenuEl &&
        !activeReasoningPickerEl.contains(target) &&
        !sharedReasoningMenuEl.contains(target)
      ) {
        closeSharedReasoningMenu(false);
      }
    };
  }
  if (!sharedReasoningKeydownHandler) {
    sharedReasoningKeydownHandler = (e: KeyboardEvent) => {
      if (!activeReasoningPickerEl || !sharedReasoningMenuEl) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeSharedReasoningMenu(true);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopPropagation();
        sharedReasoningMenuEl.classList.add('keyboard-nav');
        setSharedReasoningFocus(Math.min(REASONING_LEVEL_OPTIONS.length - 1, sharedReasoningFocusedIdx + 1));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        sharedReasoningMenuEl.classList.add('keyboard-nav');
        setSharedReasoningFocus(Math.max(0, sharedReasoningFocusedIdx - 1));
      } else if (e.key === 'Home') {
        e.preventDefault();
        e.stopPropagation();
        sharedReasoningMenuEl.classList.add('keyboard-nav');
        setSharedReasoningFocus(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        e.stopPropagation();
        sharedReasoningMenuEl.classList.add('keyboard-nav');
        setSharedReasoningFocus(REASONING_LEVEL_OPTIONS.length - 1);
      } else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        e.stopPropagation();
        const picker = activeReasoningPickerEl;
        const val = REASONING_LEVEL_OPTIONS[sharedReasoningFocusedIdx] || REASONING_LEVEL_OPTIONS[0];
        closeSharedReasoningMenu(true);
        if (picker) {
          reasoningPickerCallbacks.get(picker)?.(val);
        }
      } else if (e.key === 'Tab') {
        closeSharedReasoningMenu(false);
      }
    };
  }
  if (!sharedReasoningScrollResizeHandler) {
    sharedReasoningScrollResizeHandler = (e: Event) => {
      if (e.type === 'scroll' && sharedReasoningMenuEl && !sharedReasoningMenuEl.contains(e.target as Node)) {
        closeSharedReasoningMenu(false);
      } else if (e.type === 'resize' && activeReasoningTriggerEl) {
        positionSharedReasoningMenu(activeReasoningTriggerEl);
      }
    };
  }

  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('pointerdown', sharedReasoningDocPointerHandler as any, true);
    document.addEventListener('keydown', sharedReasoningKeydownHandler, true);
  }
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('scroll', sharedReasoningScrollResizeHandler, true);
    window.addEventListener('resize', sharedReasoningScrollResizeHandler);
  }

  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => {
      if (activeReasoningPickerEl === pickerEl && sharedReasoningMenuEl) {
        sharedReasoningMenuEl.classList.add('open');
      }
    });
  } else {
    menu.classList.add('open');
  }
}

function destroyModelRowCustomSelects(parentEl: HTMLElement | null): void {
  closeSharedReasoningMenu(false);
  if (!parentEl) return;
  const selects = parentEl.querySelectorAll('select.model-reasoning-select') as NodeListOf<HTMLSelectElement>;
  selects.forEach(sel => {
    let inst: any = null;
    if (window.customSelectsMap) {
      inst = (sel.id ? window.customSelectsMap.get(sel.id) : null) || window.customSelectsMap.get(sel);
      if (sel.id) window.customSelectsMap.delete(sel.id);
      window.customSelectsMap.delete(sel);
    }
    if (inst && typeof inst.destroy === 'function') {
      try {
        inst.destroy();
      } catch (err) {
        console.warn("Error destroying custom select:", err);
      }
    }
    delete sel.dataset.customSelectInitialized;
  });
}

function updateSortHeaderIcons(): void {
  if (typeof document === 'undefined') return;
  const cols = ['active', 'id', 'ctx', 'reasoning'];
  cols.forEach(col => {
    const th = document.querySelector(`.models-table-head .th-${col}`);
    const icon = document.getElementById(`sort-icon-${col}`);
    if (!th || !icon) return;
    
    th.classList.remove('sorted-asc', 'sorted-desc');
    if (currentModelsSortCol === col) {
      if (currentModelsSortDir === 'asc') {
        th.classList.add('sorted-asc');
        th.setAttribute('aria-sort', 'ascending');
        icon.textContent = '▲';
      } else if (currentModelsSortDir === 'desc') {
        th.classList.add('sorted-desc');
        th.setAttribute('aria-sort', 'descending');
        icon.textContent = '▼';
      } else {
        th.setAttribute('aria-sort', 'none');
        icon.textContent = '↕';
      }
    } else {
      th.setAttribute('aria-sort', 'none');
      icon.textContent = '↕';
    }
  });
}

function syncProviderModelDropdownOptions(
  modelSelect: HTMLSelectElement | null,
  models: ModelObject[],
  settingsState: SettingsState | null
): void {
  const enabledModels = (models || []).filter(m => m.enabled !== false);

  if (modelSelect) {
    modelSelect.innerHTML = '';
    const tokensLabel = t('settings.tokensUnit') || 'tokens';
    const lang = getLanguage();
    enabledModels.forEach(m => {
      const opt = document.createElement('option');
      opt.value = m.id;
      const ctxVal = m.contextWindow || m.context_window || 200000;
      const formattedCtx = formatLocalizedNumber
        ? formatLocalizedNumber(ctxVal, lang, 0)
        : ctxVal.toLocaleString();
      opt.textContent = `${m.id} (${formattedCtx} ${tokensLabel})`;
      modelSelect.appendChild(opt);
    });
  }

  if (settingsState) {
    const matchedModel = enabledModels.find(m => isModelIdMatch(m.id, settingsState.translateAiModel));
    if (matchedModel) {
      settingsState.translateAiModel = matchedModel.id;
    } else if (enabledModels.length > 0) {
      settingsState.translateAiModel = enabledModels[0].id;
    } else {
      settingsState.translateAiModel = '';
    }
    if (modelSelect) {
      modelSelect.value = settingsState.translateAiModel || '';
    }
    updateActiveModelBannerUI(settingsState.translateAiModel);
  }
}

export function flushPendingModelCatalogChanges(): boolean {
  if (!modelSaveDebounceTimer) return false;
  clearTimeout(modelSaveDebounceTimer);
  modelSaveDebounceTimer = null;

  const settingsState = getSettingsState();
  const providerName = settingsState?.translateAiProvider || '';
  if (!settingsState || !providerName) return false;

  const providers = readProvidersSafe(settingsState);

  const providerIdx = providers.findIndex(p => p.name === providerName);
  if (providerIdx === -1) return false;

  const validModels = normalizeProviderModelsList(currentProviderModels);
  currentProviderModels = dedupeLiveModels(currentProviderModels);
  providers[providerIdx] = {
    ...providers[providerIdx],
    models: validModels
  };
  writeProviders(settingsState, providers);

  if (typeof document !== 'undefined') {
    const selectDOM = document.getElementById('opt-translateAiModel') as HTMLSelectElement | null;
    syncProviderModelDropdownOptions(selectDOM, validModels, settingsState);
  }

  return true;
}

export function syncProviderModelsFromSettings(): void {
  const settingsState = getSettingsState();
  if (!settingsState) return;

  const providers = readProvidersSafe(settingsState);
  const activeName = settingsState.translateAiProvider || '';
  const provider = providers.find(p => p.name === activeName);

  if (!provider) {
    currentProviderModels = [];
    currentModelsProviderName = '';
    markModelsTableDirty();
    if (typeof document !== 'undefined') {
      updateFilterCounts();
      if (isModelsTableViewVisible()) {
        applyModelsFilterAndRender(0);
      }
    }
    return;
  }

  currentProviderModels = buildLiveModelsForProvider(provider);
  currentModelsProviderName = '';
  markModelsTableDirty();

  if (typeof document !== 'undefined') {
    const modelSelect = document.getElementById('opt-translateAiModel') as HTMLSelectElement | null;
    if (modelSelect) {
      syncProviderModelDropdownOptions(modelSelect, provider.models || [], settingsState);
      syncProviderCustomSelects();
    }
    if (isModelsTableViewVisible()) {
      renderModelsRegistryTable(provider);
    } else {
      updateFilterCounts();
    }
  }
}

function markProviderModelsCatalogEdited(providerName: string | undefined | null): void {
  if (!providerName) return;
  modelsCatalogEditSeqByProvider.set(providerName, (modelsCatalogEditSeqByProvider.get(providerName) || 0) + 1);
}

function saveActiveProviderModelsDebounced(): void {
  const settings = getSettingsState();
  if (!settings) return;
  const currentProvider = settings.translateAiProvider;
  markProviderModelsCatalogEdited(currentProvider);
  const win = getGlobal();
  if (typeof win.markSettingsDirty === 'function') {
    win.markSettingsDirty();
  }
  clearTimeout(modelSaveDebounceTimer);
  modelSaveDebounceTimer = setTimeout(() => {
    modelSaveDebounceTimer = null;
    if (settings.translateAiProvider === currentProvider) {
      window.saveActiveProviderModels(true, true, currentProvider);
    }
  }, 200);
}

export function updateActiveModelBannerUI(modelId: string): void {
  if (typeof document === 'undefined') return;
  const bannerEl = document.getElementById('active-model-banner');
  const bannerVal = document.getElementById('active-model-banner-value');
  const settings = getSettingsState();
  const providerName = (settings && settings.translateAiProvider) || '';
  if (bannerEl && bannerVal) {
    if (modelId && providerName) {
      bannerVal.innerHTML = `
        <div class="active-model-chip-group">
          <span class="active-model-chip-provider">${escapeHTML(providerName)}</span>
          <span class="active-model-chip-model">${escapeHTML(modelId)}</span>
        </div>
      `;
      bannerEl.style.display = 'flex';
    } else {
      bannerEl.style.display = 'none';
    }
  }
}

// ----------------- Core Provider Methods -----------------
export function populateProvidersDropdown(): void {
  if (typeof document === 'undefined') return;
  const select = document.getElementById('opt-translateAiProvider') as HTMLSelectElement | null;
  if (!select) return;
  select.innerHTML = '';
  
  const settingsState = getSettingsState();
  const providers = readProvidersSafe(settingsState);
  
  providers.forEach(p => {
    const opt = document.createElement('option');
    opt.value = p.name;
    opt.textContent = p.name;
    select.appendChild(opt);
  });
  
  if (settingsState && providers.length > 0 && !settingsState.translateAiProvider) {
    settingsState.translateAiProvider = providers[0].name;
  }
  
  select.value = (settingsState && settingsState.translateAiProvider) || '';
  
  renderProvidersGrid(providers);

  if (window.translationStudioController) {
    window.translationStudioController.refreshProviderOptions();
  }
}

function makeTileKeyboardAccessible(
  el: HTMLElement,
  onActivate: () => void,
  ignoreTargetSelector?: string
): void {
  el.setAttribute('role', 'button');
  el.tabIndex = 0;
  el.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (ignoreTargetSelector && (e.target as HTMLElement | null)?.closest?.(ignoreTargetSelector)) {
      return;
    }
    e.preventDefault();
    onActivate();
  });
}

function syncProviderTileNameTooltip(tileNameEl: HTMLElement | null, providerName?: string): void {
  if (!tileNameEl) return;
  const name = providerName ?? tileNameEl.dataset?.providerName ?? tileNameEl.textContent ?? '';
  const isTruncated = tileNameEl.clientWidth > 0 && tileNameEl.scrollWidth > tileNameEl.clientWidth;
  if (isTruncated && name) {
    if (tileNameEl.title !== name) {
      tileNameEl.title = name;
    }
  } else if (tileNameEl.title || tileNameEl.getAttribute?.('title') !== null) {
    tileNameEl.title = '';
    tileNameEl.removeAttribute?.('title');
  }
}

function syncAllProviderTileTooltips(): void {
  if (typeof document === 'undefined') return;
  const grid = document.getElementById('providers-tiles-grid');
  if (!grid || typeof grid.querySelectorAll !== 'function') return;
  grid.querySelectorAll('.provider-tile-name').forEach(el => {
    syncProviderTileNameTooltip(el as HTMLElement);
  });
}

export function renderProvidersGrid(providers: ProviderConfig[] | null = null): void {
  if (typeof document === 'undefined') return;
  const grid = document.getElementById('providers-tiles-grid');
  if (!grid) return;
  const settingsState = getSettingsState();
  if (providers === null && !settingsState) return;

  grid.innerHTML = '';
  
  if (providers === null) {
    providers = readProvidersSafe(settingsState);
  }
  
  const activeName = (settingsState && settingsState.translateAiProvider) || '';
  
  (providers || []).forEach(p => {
    const tile = document.createElement('div');
    const isActive = p.name === activeName;
    tile.className = `provider-tile${isActive ? ' active' : ''}`;
    
    const rawFormat = p.apiFormat || p.api_format || 'Chat completions';
    const formatLabel = rawFormat;

    let iconSvg = '';
    let brandClass = '';
    
    if (rawFormat === 'Chat completions') {
      brandClass = 'format-openai';
      iconSvg = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width: 20px; height: 20px; color: #10b981;"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path></svg>`;
    } else if (rawFormat === 'Anthropic messages') {
      brandClass = 'format-anthropic';
      iconSvg = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width: 20px; height: 20px; color: #8b5cf6;"><path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5"/></svg>`;
    } else if (rawFormat === 'Responses') {
      brandClass = 'format-gemini';
      iconSvg = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width: 20px; height: 20px; color: #06b6d4;"><path d="M12 3v3m0 12v3M3 12h3m12 0h3M5.6 5.6l2.1 2.1m8.6 8.6l2.1 2.1M5.6 18.4l2.1-2.1m8.6-8.6l2.1-2.1M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z"/></svg>`;
    } else {
      brandClass = 'format-custom';
      iconSvg = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width: 20px; height: 20px; color: #f59e0b;"><ellipse cx="12" cy="5" rx="9" ry="3"></ellipse><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5M3 12c0 1.66 4 3 9 3s9-1.34 9-3"></path></svg>`;
    }
    
    tile.innerHTML = `
      <div class="provider-tile-header">
        <div class="provider-tile-icon-wrapper ${brandClass}">
          ${iconSvg}
        </div>
        <div class="provider-tile-meta">
          <div class="provider-tile-name" dir="auto">${escapeHTML(p.name)}</div>
          <div class="provider-tile-format" dir="ltr">${escapeHTML(formatLabel)}</div>
        </div>
      </div>
      <div class="provider-tile-footer">
        <span class="provider-tile-badge ${isActive ? 'active' : ''}">
          ${isActive ? `<span class="pulse-dot"></span>${t('settings.activeBadge')}` : t('settings.inactiveBadge')}
        </span>
        <button type="button" class="provider-tile-delete" title="${escapeHTML(t('settings.deleteProvider'))}" aria-label="${escapeHTML(t('settings.deleteProvider'))}">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width: 14px; height: 14px;" aria-hidden="true">
            <polyline points="3 6 5 6 21 6"></polyline>
            <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
            <line x1="10" y1="11" x2="10" y2="17"></line>
            <line x1="14" y1="11" x2="14" y2="17"></line>
          </svg>
        </button>
      </div>
    `;
    
    const activateTile = () => {
      const select = document.getElementById('opt-translateAiProvider') as HTMLSelectElement | null;
      if (select) {
        select.value = p.name;
        onProviderChanged(true);
      }
    };

    tile.setAttribute('aria-pressed', isActive ? 'true' : 'false');
    makeTileKeyboardAccessible(tile, activateTile, '.provider-tile-delete');

    tile.onclick = (e: MouseEvent) => {
      if ((e.target as HTMLElement).closest('.provider-tile-delete')) return;
      activateTile();
    };
    
    const delBtn = tile.querySelector('.provider-tile-delete') as HTMLElement;
    if (delBtn) {
      delBtn.onclick = (e: MouseEvent) => {
        e.stopPropagation();
        deleteProviderByName(p.name);
      };
    }
    
    grid.appendChild(tile);

    const tileNameEl = tile.querySelector('.provider-tile-name') as HTMLElement | null;
    if (tileNameEl) {
      if (tileNameEl.dataset) {
        tileNameEl.dataset.providerName = p.name;
      }
      syncProviderTileNameTooltip(tileNameEl, p.name);
      tile.addEventListener?.('pointerenter', () => {
        syncProviderTileNameTooltip(tileNameEl, p.name);
      });
    }
  });
  
  const addTile = document.createElement('div');
  addTile.className = 'provider-tile-add';
  addTile.innerHTML = `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
      <line x1="12" y1="5" x2="12" y2="19"/>
      <line x1="5" y1="12" x2="19" y2="12"/>
    </svg>
    <span style="font-size: 0.88rem; font-weight: 500;">${t('settings.addProvider')}</span>
  `;
  addTile.onclick = () => openAddProviderModal();
  makeTileKeyboardAccessible(addTile, () => openAddProviderModal());
  grid.appendChild(addTile);
}

export function onProviderChanged(keepCurrentTab: boolean | string = false, skipTableRender = false): void {
  if (typeof document === 'undefined') return;
  const providerSelect = document.getElementById('opt-translateAiProvider') as HTMLSelectElement | null;
  const modelSelect = document.getElementById('opt-translateAiModel') as HTMLSelectElement | null;
  const mgrCard = document.getElementById('provider-manager-card');
  if (!providerSelect || !modelSelect || !mgrCard) return;
  
  const settingsState = getSettingsState();
  if (modelSaveDebounceTimer) {
    clearTimeout(modelSaveDebounceTimer);
    modelSaveDebounceTimer = null;
    if (settingsState) {
      saveActiveProviderModels(true, true, settingsState.translateAiProvider);
    }
  }

  const providerName = providerSelect.value;
  if (settingsState) {
    settingsState.translateAiProvider = providerName;
  }

  if (modelsFetchActiveProvider && modelsFetchActiveProvider !== providerName) {
    modelsFetchSeq++;
    modelsFetchActiveProvider = null;
    const fetchBtn = document.getElementById('mgr-btn-fetch-models') as HTMLButtonElement | null;
    if (fetchBtn) {
      fetchBtn.disabled = false;
      if (fetchBtn.dataset?.originalHtml !== undefined) {
        fetchBtn.innerHTML = fetchBtn.dataset.originalHtml;
      }
    }
  }
  
  renderProvidersGrid();
  
  const providers = readProvidersSafe(settingsState);
  
  const provider = providers.find(p => p.name === providerName);
  hasDirtyProviderGeneral = false;
  ++providerGeneralMutationSeq;
  ++providerLoadSeq;
  lastProviderLoadMutationSeq = providerGeneralMutationSeq;
  lastProviderLoadKeyringSeq = providerKeyringMutationSeq;
  ++providerKeyLoadSeq;
  
  const genPlaceholder = document.getElementById('general-placeholder-overlay');
  const genFields = document.getElementById('general-config-fields');
  const modelsPlaceholder = document.getElementById('models-placeholder-overlay');
  const modelsFields = document.getElementById('models-catalog-fields');
  
  if (provider) {
    if (genPlaceholder) genPlaceholder.style.display = 'none';
    if (genFields) genFields.style.display = 'block';
    
    if (modelsPlaceholder) modelsPlaceholder.style.display = 'none';
    if (modelsFields) modelsFields.style.display = 'block';
    
    if (typeof keepCurrentTab === 'string') {
      switchProviderTab(keepCurrentTab);
    } else if (!keepCurrentTab) {
      const activeBtn = document.querySelector('.provider-tab-btn.active');
      if (activeBtn && activeBtn.id === 'tab-btn-providers') {
        switchProviderTab('providers');
      } else if (activeBtn && activeBtn.id === 'tab-btn-general') {
        switchProviderTab('general');
      } else if (activeBtn && activeBtn.id === 'tab-btn-models') {
        switchProviderTab('models');
      } else {
        switchProviderTab('auto');
      }
    }
    
    const urlInput = document.getElementById('mgr-provider-url') as HTMLInputElement | null;
    if (urlInput) urlInput.value = provider.baseUrl || provider.base_url || '';

    const formatInput = document.getElementById('mgr-provider-format') as HTMLSelectElement | null;
    if (formatInput) formatInput.value = provider.apiFormat || provider.api_format || 'Chat completions';

    const providerPromptEl = document.getElementById('mgr-provider-prompt') as HTMLTextAreaElement | null;
    if (providerPromptEl) {
      providerPromptEl.value = provider.customPrompt || provider.custom_prompt || '';
      applyDynamicDir(providerPromptEl);
    }

    const useKeyringChk = document.getElementById('mgr-provider-use-keyring') as HTMLInputElement | null;
    const providerUsesKeyring = provider.useKeyring !== false && provider.use_keyring !== false;
    if (useKeyringChk) {
      useKeyringChk.checked = providerUsesKeyring;
    }
    
    const keyVal = provider.apiKey || provider.api_key || '';
    const keyInput = document.getElementById('mgr-provider-key') as HTMLInputElement | null;
    if (keyInput) {
      delete keyInput.dataset.keyringError;
      delete keyInput.dataset.loadedKey;
      keyInput.removeAttribute('title');
      const eyeBtn = keyInput.nextElementSibling as HTMLElement | null;
      setPasswordFieldMasked(keyInput, eyeBtn);
      
      if (keyVal === '__KEYRING__') {
        // Keep keyring secrets masked and untouched until explicitly needed
        // (reveal eye button, keyring opt-out, model fetch, test, or translation).
        keyInput.value = '••••••••••••••••';
        keyInput.dataset.isKeyring = 'true';
      } else {
        keyInput.value = keyVal;
        keyInput.dataset.isKeyring = 'false';
      }
    }
    
    syncProviderModelDropdownOptions(modelSelect, provider.models || [], settingsState);
    
    const isModelsTabVisible = isModelsTableViewVisible();
    if (!skipTableRender && isModelsTabVisible) {
      renderModelsRegistryTable(provider);
    } else {
      currentProviderModels = buildLiveModelsForProvider(provider);
      currentModelsProviderName = '';
      markModelsTableDirty();
      updateFilterCounts();
    }
  } else {
    if (genPlaceholder) genPlaceholder.style.display = 'flex';
    if (genFields) genFields.style.display = 'none';
    
    if (modelsPlaceholder) modelsPlaceholder.style.display = 'flex';
    if (modelsFields) modelsFields.style.display = 'none';
    
    if (typeof keepCurrentTab === 'string') {
      switchProviderTab(keepCurrentTab);
    } else if (!keepCurrentTab) {
      const activeBtn = document.querySelector('.provider-tab-btn.active');
      if (activeBtn && activeBtn.id === 'tab-btn-providers') {
        switchProviderTab('providers');
      } else if (activeBtn && activeBtn.id === 'tab-btn-general') {
        switchProviderTab('general');
      } else if (activeBtn && activeBtn.id === 'tab-btn-models') {
        switchProviderTab('models');
      } else {
        switchProviderTab('auto');
      }
    }
    
    modelSelect.innerHTML = '';
    if (settingsState) {
      settingsState.translateAiModel = '';
    }
    modelSelect.value = '';
    
    const bannerEl = document.getElementById('active-model-banner');
    if (bannerEl) bannerEl.style.display = 'none';
    
    const urlEl = document.getElementById('mgr-provider-url') as HTMLInputElement | null;
    if (urlEl) urlEl.value = '';
    const fmtEl = document.getElementById('mgr-provider-format') as HTMLSelectElement | null;
    if (fmtEl) fmtEl.value = 'Chat completions';
    const promptEl = document.getElementById('mgr-provider-prompt') as HTMLTextAreaElement | null;
    if (promptEl) promptEl.value = '';
    const keyEl = document.getElementById('mgr-provider-key') as HTMLInputElement | null;
    if (keyEl) {
      keyEl.value = '';
      delete keyEl.dataset.loadedKey;
      delete keyEl.dataset.keyringError;
      keyEl.dataset.isKeyring = 'false';
      keyEl.removeAttribute('title');
      setPasswordFieldMasked(keyEl, keyEl.nextElementSibling as HTMLElement | null);
    }
    const useKeyringChk = document.getElementById('mgr-provider-use-keyring') as HTMLInputElement | null;
    if (useKeyringChk) useKeyringChk.checked = true;
    const countEl = document.getElementById('provider-models-count');
    if (countEl) countEl.textContent = '0';

    currentProviderModels = [];
    currentModelsProviderName = '';
    currentModelsPage = 1;
    currentModelStatusFilter = 'all';
    currentModelsSortCol = null;
    currentModelsSortDir = 'none';
    updateFilterCounts();
    applyModelsFilterAndRender(0);
  }

  if (window.translationStudioController) {
    if (typeof window.translationStudioController.syncFromGlobalSettings === 'function') {
      window.translationStudioController.syncFromGlobalSettings();
    } else {
      window.translationStudioController.refreshModelOptions();
    }
  }

  syncProviderCustomSelects();
  saveSettings();
  triggerUpdateTranscribeUI();
}

function setPasswordFieldMasked(input: HTMLInputElement, btn: HTMLElement | null): void {
  input.type = 'password';
  if (!btn) return;
  if ('disabled' in btn) {
    (btn as HTMLButtonElement).disabled = false;
  }
  btn.style.color = 'var(--color-text-muted)';
  const svg = btn.querySelector('svg');
  if (svg) {
    svg.innerHTML = `
      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/>
      <circle cx="12" cy="12" r="3"/>
    `;
  }
}

export async function togglePasswordVisibility(inputId: string, btn: HTMLElement): Promise<void> {
  const input = document.getElementById(inputId) as HTMLInputElement | null;
  if (!input) return;
  const svg = btn.querySelector('svg');
  const providerSelect = document.getElementById('opt-translateAiProvider') as HTMLSelectElement | null;
  
  if (input.type === 'password') {
    const targetProvider = (providerSelect && providerSelect.value) || getSettingsState()?.translateAiProvider || '';
    if (input.dataset.isKeyring === 'true' && targetProvider) {
      const loadSeq = ++providerKeyLoadSeq;
      let userModified = false;
      const onInput = () => {
        userModified = true;
      };
      if (typeof input.addEventListener === 'function') {
        input.addEventListener('input', onInput, { once: true });
      }
      (btn as HTMLButtonElement).disabled = true;
      try {
        const realKey = await invoke('get_keyring_credential', { providerName: targetProvider });
        const liveProvider = (providerSelect && providerSelect.value) || getSettingsState()?.translateAiProvider || '';
        if (
          loadSeq !== providerKeyLoadSeq ||
          (liveProvider && liveProvider !== targetProvider) ||
          userModified ||
          input.dataset.isKeyring !== 'true'
        ) {
          return;
        }
        input.value = realKey;
        input.dataset.loadedKey = realKey;
        input.dataset.isKeyring = 'false';
        delete input.dataset.keyringError;
        input.removeAttribute('title');
      } catch (e) {
        const liveProvider = (providerSelect && providerSelect.value) || getSettingsState()?.translateAiProvider || '';
        if (
          loadSeq === providerKeyLoadSeq &&
          (!liveProvider || liveProvider === targetProvider) &&
          !userModified &&
          input.dataset.isKeyring === 'true'
        ) {
          input.dataset.keyringError = 'true';
          input.title = t('toasts.keyringLoadError', { error: String(e) });
          notify(t('toasts.keyringLoadError', { error: String(e) }), "error");
        }
        return;
      } finally {
        if (typeof input.removeEventListener === 'function') {
          input.removeEventListener('input', onInput);
        }
        if (loadSeq === providerKeyLoadSeq) {
          (btn as HTMLButtonElement).disabled = false;
        }
      }
    }
    
    input.type = 'text';
    btn.style.color = 'var(--color-cyan)';
    if (svg) {
      svg.innerHTML = `
        <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/>
        <line x1="1" y1="1" x2="23" y2="23"/>
      `;
    }
  } else {
    setPasswordFieldMasked(input, btn);
  }
}

function syncVisibleModelsTabFromState(
  settingsState: SettingsState | null,
  checkEmptyModelsMismatch: boolean
): void {
  const activeProviderName = settingsState?.translateAiProvider || '';
  if (
    settingsState &&
    activeProviderName &&
    (currentModelsProviderName !== activeProviderName ||
      (checkEmptyModelsMismatch && currentProviderModels.length === 0))
  ) {
    const providers = readProvidersSafe(settingsState);
    const curProv = providers.find((p: ProviderConfig) => p.name === activeProviderName);
    if (curProv && curProv.models && curProv.models.length > 0) {
      renderModelsRegistryTable(curProv);
    } else {
      const prevCount = currentProviderModels.length;
      const prevProviderName = currentModelsProviderName;
      currentProviderModels = [];
      currentModelsProviderName = curProv ? curProv.name : '';
      const shouldRenderEmpty =
        !checkEmptyModelsMismatch ||
        isModelsTableDirty ||
        prevCount !== 0 ||
        prevProviderName !== currentModelsProviderName;
      if (!checkEmptyModelsMismatch) {
        markModelsTableDirty();
      }
      if (prevCount !== 0 || !checkEmptyModelsMismatch) {
        updateFilterCounts();
      }
      if (shouldRenderEmpty) {
        applyModelsFilterAndRender(0);
      }
    }
  } else if (isModelsTableDirty) {
    applyModelsFilterAndRender(0);
  } else {
    const activeModelId = (settingsState && settingsState.translateAiModel) || '';
    if (activeModelId !== renderedActiveModelId) {
      applyActiveModelRowHighlights(activeModelId);
    }
  }
}

export function switchProviderTab(tab: string): void {
  closeSharedReasoningMenu(false);
  if (window.customSelectsMap) {
    window.customSelectsMap.forEach(cs => {
      if (cs && cs.isOpen && typeof cs.close === 'function') cs.close();
    });
  }

  const btnAuto = document.getElementById('tab-btn-auto');
  const btnProv = document.getElementById('tab-btn-providers');
  const btnGen = document.getElementById('tab-btn-general');
  const btnMod = document.getElementById('tab-btn-models');
  
  const divAuto = document.getElementById('provider-tab-auto');
  const divProv = document.getElementById('provider-tab-providers');
  const divGen = document.getElementById('provider-tab-general');
  const divMod = document.getElementById('provider-tab-models');
  
  [btnAuto, btnProv, btnGen, btnMod].forEach(btn => {
    if (btn) {
      btn.classList.remove('active');
      btn.setAttribute('aria-selected', 'false');
    }
  });
  
  if (divAuto) divAuto.style.display = 'none';
  if (divProv) divProv.style.display = 'none';
  if (divGen) divGen.style.display = 'none';
  if (divMod) divMod.style.display = 'none';
  
  if (tab === 'auto') {
    if (btnAuto) { btnAuto.classList.add('active'); btnAuto.setAttribute('aria-selected', 'true'); }
    if (divAuto) { divAuto.style.display = 'flex'; }
  } else if (tab === 'providers') {
    if (btnProv) { btnProv.classList.add('active'); btnProv.setAttribute('aria-selected', 'true'); }
    if (divProv) { divProv.style.display = 'block'; }
    syncAllProviderTileTooltips();
  } else if (tab === 'general') {
    if (btnGen) { btnGen.classList.add('active'); btnGen.setAttribute('aria-selected', 'true'); }
    if (divGen) { divGen.style.display = 'block'; }
  } else {
    if (btnMod) { btnMod.classList.add('active'); btnMod.setAttribute('aria-selected', 'true'); }
    if (divMod) { divMod.style.display = 'block'; }

    syncVisibleModelsTabFromState(getSettingsState(), true);
  }
}

export function hasPendingProviderGeneralChanges(): boolean {
  return hasDirtyProviderGeneral || inFlightProviderGeneralSave !== null;
}

interface ProviderKeyUiSyncOptions {
  keyEl: HTMLInputElement | null;
  keyringChk: HTMLInputElement | null;
  mode: 'cleared' | 'keyring-masked' | 'keyring-loaded' | 'plaintext';
  keyValue?: string;
  syncInputValue?: boolean;
  syncKeyringChk?: boolean;
  keyringChecked?: boolean;
}

function syncProviderKeyUiState(opts: ProviderKeyUiSyncOptions): void {
  const {
    keyEl,
    keyringChk,
    mode,
    keyValue = '',
    syncInputValue = false,
    syncKeyringChk = false,
    keyringChecked
  } = opts;

  if (keyEl) {
    delete keyEl.dataset.keyringError;
    keyEl.removeAttribute('title');
    if (mode === 'keyring-masked') {
      keyEl.value = '••••••••••••••••';
      keyEl.dataset.isKeyring = 'true';
      delete keyEl.dataset.loadedKey;
    } else if (mode === 'keyring-loaded') {
      keyEl.dataset.loadedKey = keyValue;
      keyEl.dataset.isKeyring = 'false';
    } else if (mode === 'cleared') {
      if (syncInputValue) keyEl.value = '';
      keyEl.dataset.isKeyring = 'false';
      delete keyEl.dataset.loadedKey;
    } else {
      if (syncInputValue) keyEl.value = keyValue;
      keyEl.dataset.isKeyring = 'false';
      delete keyEl.dataset.loadedKey;
    }
  }

  if (keyringChk && syncKeyringChk && typeof keyringChecked === 'boolean') {
    keyringChk.checked = keyringChecked;
  }
}

interface ProviderGeneralSnapshot {
  baseUrl: string;
  apiFormat: string;
  key: string;
  customPrompt: string;
  preferKeyring: boolean | undefined;
  hadKeyringError: boolean;
  loadedKey: string | undefined;
  loadSeq: number;
  keyringMutationSeq: number;
  loadKeyringSeq: number;
}

interface ProviderSaveUiRefs {
  urlEl: HTMLInputElement | null;
  fmtEl: HTMLSelectElement | null;
  keyEl: HTMLInputElement | null;
  promptEl: HTMLTextAreaElement | null;
  keyringChk: HTMLInputElement | null;
}

interface ProviderSaveKeyContext {
  providerName: string;
  provider: ProviderConfig;
  key: string;
  preferKeyring: boolean;
  hadKeyringError: boolean;
  loadedKey: string | undefined;
  switchedDuringQueue: boolean;
  initialLoadSeq: number;
  initialSnapshot: ProviderGeneralSnapshot | null;
  ui: ProviderSaveUiRefs;
  isCurrentContext: () => boolean;
  canSyncActiveUi: () => boolean;
  isStillActiveProvider: () => boolean;
  shouldRevertFailedOptOutCheckbox: () => boolean;
  isKeyFieldUnmodifiedFromKeyring: () => boolean;
}

interface ProviderSaveKeyResult {
  keyToSave: string;
  useKeyring: boolean;
  storedNewKeyInKeyring: boolean;
  aborted: boolean;
}

function captureProviderGeneralSnapshot(providerName: string, loadSeq: number): ProviderGeneralSnapshot | null {
  if (!providerName || typeof document === 'undefined') return null;
  const urlEl = document.getElementById('mgr-provider-url') as HTMLInputElement | null;
  const fmtEl = document.getElementById('mgr-provider-format') as HTMLSelectElement | null;
  const keyEl = document.getElementById('mgr-provider-key') as HTMLInputElement | null;
  const promptEl = document.getElementById('mgr-provider-prompt') as HTMLTextAreaElement | null;
  const keyringChk = document.getElementById('mgr-provider-use-keyring') as HTMLInputElement | null;

  return {
    baseUrl: urlEl ? urlEl.value.trim() : '',
    apiFormat: fmtEl ? fmtEl.value : 'Chat completions',
    key: keyEl ? keyEl.value.trim() : '',
    customPrompt: promptEl ? promptEl.value.trim() : '',
    preferKeyring: keyringChk ? keyringChk.checked : undefined,
    hadKeyringError: keyEl?.dataset.keyringError === 'true',
    loadedKey: keyEl?.dataset.loadedKey,
    loadSeq,
    keyringMutationSeq: providerKeyringMutationSeq,
    loadKeyringSeq: lastProviderLoadKeyringSeq,
  };
}

/**
 * Resolves the API key persistence state and synchronizes key/keyring UI controls
 * across clear, opt-out, keyring store/fallback, and plaintext save paths.
 */
async function resolveProviderKeyForSave(ctx: ProviderSaveKeyContext): Promise<ProviderSaveKeyResult> {
  const {
    providerName,
    provider,
    key,
    preferKeyring,
    hadKeyringError,
    loadedKey,
    switchedDuringQueue,
    initialLoadSeq,
    initialSnapshot,
    ui,
    isCurrentContext,
    canSyncActiveUi,
    isStillActiveProvider,
    shouldRevertFailedOptOutCheckbox,
    isKeyFieldUnmodifiedFromKeyring,
  } = ctx;
  const { keyEl, keyringChk } = ui;

  let keyToSave = provider.apiKey || provider.api_key || '';
  const wasUsingKeyring =
    provider.useKeyring === true ||
    provider.use_keyring === true ||
    keyToSave === '__KEYRING__';
  const existingUseKeyring = provider.useKeyring !== false && provider.use_keyring !== false;
  let useKeyring = existingUseKeyring;

  // Recover plaintext secret only when an earlier queued opt-out moved it out of keyring
  // while this queued save snapshot saw a genuine preferKeyring=true intent (not stale round-trip UI).
  const optOutLoadSeq = lastOptOutLoadSeqByProvider.get(providerName);
  const effectiveLoadSeq = switchedDuringQueue && initialSnapshot ? initialSnapshot.loadSeq : initialLoadSeq;
  const effectiveKeyringMutationSeq =
    switchedDuringQueue && initialSnapshot ? initialSnapshot.keyringMutationSeq : providerKeyringMutationSeq;
  const effectiveLoadKeyringSeq =
    switchedDuringQueue && initialSnapshot ? initialSnapshot.loadKeyringSeq : lastProviderLoadKeyringSeq;
  const isStaleRoundTripPreferKeyring = Boolean(
    optOutLoadSeq !== undefined &&
    effectiveLoadSeq !== optOutLoadSeq &&
    effectiveKeyringMutationSeq === effectiveLoadKeyringSeq
  );
  const queuedOptOutPlainKey =
    key === '••••••••••••••••' &&
    preferKeyring &&
    !isStaleRoundTripPreferKeyring &&
    !wasUsingKeyring &&
    keyToSave !== '' &&
    keyToSave !== '__KEYRING__' &&
    keyToSave !== '••••••••••••••••'
      ? keyToSave
      : null;

  if (key === '') {
    if (!hadKeyringError) {
      if (isCurrentContext() && keyEl) delete keyEl.dataset.loadedKey;
      if (wasUsingKeyring) {
        try {
          await invoke('delete_keyring_credential', { providerName });
        } catch (_) {}
      }
      lastOptOutLoadSeqByProvider.delete(providerName);
      keyToSave = '';
      useKeyring = false;
      if (canSyncActiveUi()) {
        syncProviderKeyUiState({
          keyEl,
          keyringChk,
          mode: 'cleared',
          syncInputValue: switchedDuringQueue || initialLoadSeq !== providerLoadSeq,
          syncKeyringChk: true,
          keyringChecked: false,
        });
      }
    }
    return { keyToSave, useKeyring, storedNewKeyInKeyring: false, aborted: false };
  }

  if (key === '••••••••••••••••' && !queuedOptOutPlainKey) {
    if (!preferKeyring && wasUsingKeyring && keyToSave === '__KEYRING__') {
      const handleOptOutKeyringFailure = (errMsg: string): ProviderSaveKeyResult | null => {
        const providersNow = readProvidersSafe(getSettingsState());
        if (!providersNow.some(p => p.name === providerName)) {
          return { keyToSave, useKeyring, storedNewKeyInKeyring: false, aborted: true };
        }
        if (keyringChk && shouldRevertFailedOptOutCheckbox()) {
          keyringChk.checked = true;
        }
        useKeyring = true;
        notify(t('toasts.keyringLoadError', { error: errMsg }), 'error');
        return null;
      };

      try {
        const retrievedKey = await invoke('get_keyring_credential', { providerName });
        if (typeof retrievedKey === 'string') {
          const providersBeforeDelete = readProvidersSafe(getSettingsState());
          if (!providersBeforeDelete.some(p => p.name === providerName)) {
            return { keyToSave, useKeyring, storedNewKeyInKeyring: false, aborted: true };
          }
          try {
            await invoke('delete_keyring_credential', { providerName });
          } catch (_) {}
          lastOptOutLoadSeqByProvider.set(providerName, initialLoadSeq);
          keyToSave = retrievedKey;
          useKeyring = false;
          syncPostOptOutUi({
            keyEl,
            keyringChk,
            plainKey: retrievedKey,
            wasUsingKeyring: true,
            switchedDuringQueue,
            initialLoadSeq,
            canSyncActiveUi,
            isStillActiveProvider,
            isKeyFieldUnmodifiedFromKeyring,
          });
        } else {
          const abortedResult = handleOptOutKeyringFailure('Empty keyring response');
          if (abortedResult) return abortedResult;
        }
      } catch (e) {
        const abortedResult = handleOptOutKeyringFailure(String(e));
        if (abortedResult) return abortedResult;
      }
    }
    return { keyToSave, useKeyring, storedNewKeyInKeyring: false, aborted: false };
  }

  if (preferKeyring) {
    const keyToStore = queuedOptOutPlainKey ?? key;
    if (isCurrentContext() && keyEl) {
      delete keyEl.dataset.keyringError;
      keyEl.removeAttribute('title');
    }
    if (loadedKey === keyToStore && keyToSave === '__KEYRING__' && wasUsingKeyring) {
      lastOptOutLoadSeqByProvider.delete(providerName);
      return { keyToSave: '__KEYRING__', useKeyring: true, storedNewKeyInKeyring: false, aborted: false };
    }
    try {
      await invoke('store_keyring_credential', { providerName, key: keyToStore });
      lastOptOutLoadSeqByProvider.delete(providerName);
      if (isCurrentContext()) {
        syncProviderKeyUiState({
          keyEl,
          keyringChk,
          mode: 'keyring-loaded',
          keyValue: keyToStore,
        });
      } else if (canSyncActiveUi()) {
        syncProviderKeyUiState({
          keyEl,
          keyringChk,
          mode: 'keyring-masked',
          syncKeyringChk: true,
          keyringChecked: true,
        });
      } else if (
        !switchedDuringQueue &&
        initialLoadSeq === providerLoadSeq &&
        isStillActiveProvider() &&
        keyEl &&
        keyEl.value.trim() === keyToStore &&
        keyEl.dataset.isKeyring !== 'true'
      ) {
        syncProviderKeyUiState({
          keyEl,
          keyringChk,
          mode: 'keyring-loaded',
          keyValue: keyToStore,
        });
      }
      return { keyToSave: '__KEYRING__', useKeyring: true, storedNewKeyInKeyring: true, aborted: false };
    } catch (e) {
      console.warn("Failed to store API Key in system keyring, saving in file:", e);
      if (canSyncActiveUi()) {
        syncProviderKeyUiState({
          keyEl,
          keyringChk,
          mode: 'plaintext',
          keyValue: keyToStore,
          syncInputValue: switchedDuringQueue || initialLoadSeq !== providerLoadSeq,
          syncKeyringChk: true,
          keyringChecked: false,
        });
      }
      return { keyToSave: keyToStore, useKeyring: false, storedNewKeyInKeyring: false, aborted: false };
    }
  }

  if (isCurrentContext() && keyEl) {
    delete keyEl.dataset.keyringError;
    keyEl.removeAttribute('title');
    delete keyEl.dataset.loadedKey;
  }
  if (wasUsingKeyring) {
    try {
      await invoke('delete_keyring_credential', { providerName });
    } catch (_) {}
    lastOptOutLoadSeqByProvider.set(providerName, initialLoadSeq);
  }
  syncPostOptOutUi({
    keyEl,
    keyringChk,
    plainKey: key,
    wasUsingKeyring,
    switchedDuringQueue,
    initialLoadSeq,
    canSyncActiveUi,
    isStillActiveProvider,
    isKeyFieldUnmodifiedFromKeyring,
  });
  return { keyToSave: key, useKeyring: false, storedNewKeyInKeyring: false, aborted: false };
}

function syncPostOptOutUi(params: {
  keyEl: HTMLInputElement | null;
  keyringChk: HTMLInputElement | null;
  plainKey: string;
  wasUsingKeyring: boolean;
  switchedDuringQueue: boolean;
  initialLoadSeq: number;
  canSyncActiveUi: () => boolean;
  isStillActiveProvider: () => boolean;
  isKeyFieldUnmodifiedFromKeyring: () => boolean;
}): void {
  const {
    keyEl,
    keyringChk,
    plainKey,
    wasUsingKeyring,
    switchedDuringQueue,
    initialLoadSeq,
    canSyncActiveUi,
    isStillActiveProvider,
    isKeyFieldUnmodifiedFromKeyring,
  } = params;

  const isUnmodifiedKeyAfterOptOut =
    wasUsingKeyring &&
    isStillActiveProvider() &&
    Boolean(keyEl) &&
    isKeyFieldUnmodifiedFromKeyring();
  const shouldSyncKeyringChkAfterRoundTrip =
    isUnmodifiedKeyAfterOptOut &&
    initialLoadSeq !== providerLoadSeq &&
    lastProviderLoadKeyringSeq === providerKeyringMutationSeq;
  const activeUiSyncable = canSyncActiveUi();

  if (!activeUiSyncable && !isUnmodifiedKeyAfterOptOut) {
    return;
  }

  syncProviderKeyUiState({
    keyEl,
    keyringChk,
    mode: 'plaintext',
    keyValue: plainKey,
    syncInputValue: activeUiSyncable
      ? (wasUsingKeyring || switchedDuringQueue || initialLoadSeq !== providerLoadSeq)
      : true,
    syncKeyringChk: activeUiSyncable || shouldSyncKeyringChkAfterRoundTrip,
    keyringChecked: false,
  });
}

function syncSavedProviderUi(params: {
  providerName: string;
  baseUrl: string;
  apiFormat: string;
  customPrompt: string;
  switchedDuringQueue: boolean;
  initialLoadSeq: number;
  silent: boolean;
  ui: ProviderSaveUiRefs;
  isStillActiveProvider: () => boolean;
  canSyncActiveUi: () => boolean;
  isCurrentContext: () => boolean;
}): void {
  const {
    providerName,
    baseUrl,
    apiFormat,
    customPrompt,
    switchedDuringQueue,
    initialLoadSeq,
    silent,
    ui,
    isStillActiveProvider,
    canSyncActiveUi,
    isCurrentContext,
  } = params;

  if (!isStillActiveProvider()) {
    renderProvidersGrid();
    return;
  }

  const select = document.getElementById('opt-translateAiProvider') as HTMLSelectElement | null;
  if (select) select.value = providerName;
  if ((switchedDuringQueue || initialLoadSeq !== providerLoadSeq) && canSyncActiveUi()) {
    if (ui.urlEl) ui.urlEl.value = baseUrl;
    if (ui.fmtEl && ui.fmtEl.value !== apiFormat) {
      ui.fmtEl.value = apiFormat;
      syncProviderCustomSelects();
    }
    if (ui.promptEl) {
      ui.promptEl.value = customPrompt;
      applyDynamicDir(ui.promptEl);
    }
  }
  renderProvidersGrid();
  if (!silent && isCurrentContext()) {
    notify(t('toasts.providerSettingsSaved'), "success");
  }
}

export function flushPendingProviderGeneralChanges(): Promise<boolean> | null {
  if (!hasDirtyProviderGeneral && !inFlightProviderGeneralSave) {
    return null;
  }
  if (activeProviderGeneralFlush) {
    return activeProviderGeneralFlush;
  }
  const run = (async (): Promise<boolean> => {
    let lastResult = true;
    while (inFlightProviderGeneralSave || hasDirtyProviderGeneral) {
      if (inFlightProviderGeneralSave) {
        try {
          lastResult = await inFlightProviderGeneralSave;
        } catch (_) {
          lastResult = false;
        }
      }
      if (!hasDirtyProviderGeneral) {
        return lastResult;
      }
      const seqBefore = providerGeneralMutationSeq;
      try {
        lastResult = await saveActiveProviderGeneral(true);
      } catch (_) {
        lastResult = false;
      }
      if (!lastResult || (hasDirtyProviderGeneral && providerGeneralMutationSeq === seqBefore)) {
        return lastResult;
      }
    }
    return lastResult;
  })().finally(() => {
    if (activeProviderGeneralFlush === run) {
      activeProviderGeneralFlush = null;
    }
  });
  activeProviderGeneralFlush = run;
  return run;
}

export function saveActiveProviderGeneral(silent = false): Promise<boolean> {
  const prevSave = inFlightProviderGeneralSave;
  const initialLoadSeq = providerLoadSeq;
  const initialProviderSelect =
    typeof document !== 'undefined'
      ? (document.getElementById('opt-translateAiProvider') as HTMLSelectElement | null)
      : null;
  const initialProviderName = initialProviderSelect?.value || '';

  // Capture a snapshot upfront in case the user switches providers while waiting on prevSave
  const initialSnapshot = captureProviderGeneralSnapshot(initialProviderName, initialLoadSeq);

  const task = (async (): Promise<boolean> => {
    if (prevSave) {
      try {
        await prevSave;
      } catch (_) {}
    }

    const providerSelect = document.getElementById('opt-translateAiProvider') as HTMLSelectElement | null;
    if (!providerSelect) {
      hasDirtyProviderGeneral = false;
      return false;
    }

    const liveProviderName = providerSelect.value;
    const queuedSnapshot =
      initialProviderName &&
      (liveProviderName !== initialProviderName || initialLoadSeq !== providerLoadSeq)
        ? initialSnapshot
        : null;
    const switchedDuringQueue = queuedSnapshot !== null;
    const providerName = switchedDuringQueue ? initialProviderName : liveProviderName;
    if (!providerName) {
      hasDirtyProviderGeneral = false;
      return false;
    }

    flushPendingModelCatalogChanges();
    
    const settingsState = getSettingsState();
    const providers = readProvidersSafe(settingsState);
    const providerIdx = providers.findIndex(p => p.name === providerName);
    if (providerIdx === -1) {
      if (!switchedDuringQueue) {
        hasDirtyProviderGeneral = false;
      }
      return false;
    }
    
    const provider = providers[providerIdx];
    const ui: ProviderSaveUiRefs = {
      urlEl: document.getElementById('mgr-provider-url') as HTMLInputElement | null,
      fmtEl: document.getElementById('mgr-provider-format') as HTMLSelectElement | null,
      keyEl: document.getElementById('mgr-provider-key') as HTMLInputElement | null,
      promptEl: document.getElementById('mgr-provider-prompt') as HTMLTextAreaElement | null,
      keyringChk: document.getElementById('mgr-provider-use-keyring') as HTMLInputElement | null,
    };

    const baseUrl = queuedSnapshot ? queuedSnapshot.baseUrl : (ui.urlEl ? ui.urlEl.value.trim() : '');
    const apiFormat = queuedSnapshot ? queuedSnapshot.apiFormat : (ui.fmtEl ? ui.fmtEl.value : 'Chat completions');
    const key = queuedSnapshot ? queuedSnapshot.key : (ui.keyEl ? ui.keyEl.value.trim() : '');
    const customPrompt = queuedSnapshot ? queuedSnapshot.customPrompt : (ui.promptEl ? ui.promptEl.value.trim() : '');
    
    if (!baseUrl) {
      if (!switchedDuringQueue) {
        hasDirtyProviderGeneral = false;
      }
      if (!silent) notify(t('toasts.baseUrlRequired'), "info");
      return false;
    }

    const mutationSeq = providerGeneralMutationSeq;
    const isStillActiveProvider = (): boolean => {
      const liveSettings = getSettingsState();
      const currentSelect = document.getElementById('opt-translateAiProvider') as HTMLSelectElement | null;
      const selectMatches = !currentSelect || currentSelect.value === providerName;
      const stateMatches = !liveSettings || liveSettings.translateAiProvider === providerName;
      return selectMatches && stateMatches;
    };
    const isCurrentContext = (): boolean =>
      !switchedDuringQueue && isStillActiveProvider() && mutationSeq === providerGeneralMutationSeq;
    const returnedAfterSwitchWithoutEdits = (): boolean =>
      isStillActiveProvider() &&
      initialLoadSeq !== providerLoadSeq &&
      !hasDirtyProviderGeneral &&
      lastProviderLoadMutationSeq === providerGeneralMutationSeq;
    const canSyncActiveUi = (): boolean =>
      isCurrentContext() || returnedAfterSwitchWithoutEdits();
    const isKeyFieldUnmodifiedFromKeyring = (): boolean =>
      !ui.keyEl ||
      (ui.keyEl.dataset.isKeyring === 'true' && ui.keyEl.value.trim() === '••••••••••••••••') ||
      (Boolean(ui.keyEl.dataset.loadedKey) &&
        (ui.keyEl.value === ui.keyEl.dataset.loadedKey || ui.keyEl.value.trim() === ui.keyEl.dataset.loadedKey));
    const shouldRevertFailedOptOutCheckbox = (): boolean =>
      Boolean(
        ui.keyringChk &&
        !switchedDuringQueue &&
        isStillActiveProvider() &&
        (initialLoadSeq === providerLoadSeq || canSyncActiveUi()) &&
        isKeyFieldUnmodifiedFromKeyring()
      );
    
    const existingUseKeyring = provider.useKeyring !== false && provider.use_keyring !== false;
    const preferKeyring = queuedSnapshot
      ? (queuedSnapshot.preferKeyring ?? existingUseKeyring)
      : (ui.keyringChk ? ui.keyringChk.checked : existingUseKeyring);
    const hadKeyringError = queuedSnapshot ? queuedSnapshot.hadKeyringError : (ui.keyEl?.dataset.keyringError === 'true');
    const loadedKey = queuedSnapshot ? queuedSnapshot.loadedKey : ui.keyEl?.dataset.loadedKey;

    const keyResult = await resolveProviderKeyForSave({
      providerName,
      provider,
      key,
      preferKeyring,
      hadKeyringError,
      loadedKey,
      switchedDuringQueue,
      initialLoadSeq,
      initialSnapshot,
      ui,
      isCurrentContext,
      canSyncActiveUi,
      isStillActiveProvider,
      shouldRevertFailedOptOutCheckbox,
      isKeyFieldUnmodifiedFromKeyring,
    });
    if (keyResult.aborted) {
      return false;
    }

    const liveSettings = getSettingsState();
    const latestProviders = readProvidersSafe(liveSettings);
    const latestIdx = latestProviders.findIndex(p => p.name === providerName);
    if (latestIdx === -1) {
      if (keyResult.storedNewKeyInKeyring) {
        try {
          await invoke('delete_keyring_credential', { providerName });
        } catch (_) {}
      }
      if (isCurrentContext()) {
        hasDirtyProviderGeneral = false;
      }
      return false;
    }

    const latestProvider = { ...latestProviders[latestIdx] };
    latestProvider.baseUrl = baseUrl;
    latestProvider.apiFormat = apiFormat;
    latestProvider.apiKey = keyResult.keyToSave;
    latestProvider.useKeyring = keyResult.useKeyring;
    latestProvider.customPrompt = customPrompt;
    
    delete latestProvider.base_url;
    delete latestProvider.api_format;
    delete latestProvider.api_key;
    delete latestProvider.use_keyring;
    delete latestProvider.custom_prompt;
    
    latestProviders[latestIdx] = latestProvider;
    writeProviders(liveSettings, latestProviders);
    if (isCurrentContext()) {
      hasDirtyProviderGeneral = false;
    }
    
    await saveSettings(true);

    syncSavedProviderUi({
      providerName,
      baseUrl,
      apiFormat,
      customPrompt,
      switchedDuringQueue,
      initialLoadSeq,
      silent,
      ui,
      isStillActiveProvider,
      canSyncActiveUi,
      isCurrentContext,
    });
    return true;
  })();

  const tracked = task.finally(() => {
    if (inFlightProviderGeneralSave === tracked) {
      inFlightProviderGeneralSave = null;
    }
  });
  inFlightProviderGeneralSave = tracked;
  return tracked;
}

export async function deleteProviderByName(providerName: string): Promise<void> {
  if (!providerName || isDeletingProvider) return;
  isDeletingProvider = true;

  try {
    const confirmed = await confirmModal(
      t('modals.confirmDeleteProviderTitle'),
      t('modals.confirmDeleteProviderDesc', { name: providerName }),
      t('modals.deleteBtn')
    );
    if (!confirmed) return;
    
    const settingsState = getSettingsState();
    if (modelSaveDebounceTimer) {
      if (settingsState && settingsState.translateAiProvider === providerName) {
        clearTimeout(modelSaveDebounceTimer);
        modelSaveDebounceTimer = null;
      } else {
        flushPendingModelCatalogChanges();
      }
    }
    const providers = readProvidersSafe(settingsState);
    
    const providerIdx = providers.findIndex(p => p.name === providerName);
    if (providerIdx === -1) return;
    
    const provider = providers[providerIdx];
    if (provider.useKeyring || provider.use_keyring || provider.apiKey === '__KEYRING__' || provider.api_key === '__KEYRING__') {
      try {
        await invoke('delete_keyring_credential', { providerName });
      } catch(e) {}
    }
    
    providers.splice(providerIdx, 1);
    modelsFetchSeqByProvider.delete(providerName);
    modelsCatalogEditSeqByProvider.delete(providerName);
    lastOptOutLoadSeqByProvider.delete(providerName);
    if (settingsState) {
      writeProviders(settingsState, providers);
      if (settingsState.translateAiProvider === providerName) {
        settingsState.translateAiProvider = providers.length > 0 ? providers[0].name : '';
      }
    }
    
    await saveSettings(true);
    populateProvidersDropdown();
    onProviderChanged(true);
    
    notify(t('toasts.providerDeleted'), "info");
  } finally {
    isDeletingProvider = false;
  }
}

export async function deleteActiveProvider(): Promise<void> {
  const providerSelect = document.getElementById('opt-translateAiProvider') as HTMLSelectElement | null;
  if (!providerSelect) return;
  const providerName = providerSelect.value;
  if (!providerName) return;
  
  await deleteProviderByName(providerName);
}

export function changeModelsPageSize(newSize: any): void {
  if (newSize === 'all') {
    currentModelsPageSize = 'all';
    if (typeof localStorage !== 'undefined') localStorage.setItem('whisper_models_page_size', 'all');
  } else {
    const parsed = parseInt(newSize, 10);
    currentModelsPageSize = isNaN(parsed) || parsed <= 0 ? DEFAULT_MODELS_PAGE_SIZE : parsed;
    if (typeof localStorage !== 'undefined') localStorage.setItem('whisper_models_page_size', String(currentModelsPageSize));
  }
  currentModelsPage = 1;
  pendingModelsScrollReset = true;
  markModelsTableDirty();
  applyModelsFilterAndRender(0);
}

export function updateFilterCounts(): void {
  const totalCount = currentProviderModels.length;
  let freeCount = 0;
  let reasoningCount = 0;
  const popularCounts = new Array<number>(POPULAR_PROVIDER_FILTERS.length).fill(0);

  for (let i = 0; i < totalCount; i++) {
    const m = currentProviderModels[i];
    const idLower = (m.id || '').toLowerCase();
    if (idLower.includes('free')) {
      freeCount++;
    }
    if (isReasoningSupportedModel(m)) {
      const r = (m && m.reasoning ? String(m.reasoning).trim().toLowerCase() : '');
      if (r && r !== 'none') {
        reasoningCount++;
      }
    }
    for (let j = 0; j < POPULAR_PROVIDER_FILTERS.length; j++) {
      if (POPULAR_PROVIDER_FILTERS[j].test(idLower)) {
        popularCounts[j]++;
      }
    }
  }

  const countBadge = document.getElementById('provider-models-count');
  if (countBadge) countBadge.textContent = formatNumberForLang(totalCount);

  const pillsContainer = document.getElementById('models-filter-pills') || document.querySelector('.models-filter-pills');
  if (!pillsContainer) return;

  const filterDefs: Array<{ id: string; label: string; count: number; dotClass: string }> = [
    {
      id: 'all',
      label: t('settings.allModels') || 'All Models',
      count: totalCount,
      dotClass: ''
    }
  ];

  if (freeCount > 0 || currentModelStatusFilter === 'free') {
    filterDefs.push({
      id: 'free',
      label: t('settings.freeTier') || 'Free Tier',
      count: freeCount,
      dotClass: 'filter-dot-free'
    });
  }

  if (reasoningCount > 0 || currentModelStatusFilter === 'reasoning') {
    filterDefs.push({
      id: 'reasoning',
      label: t('settings.reasoning') || 'Reasoning',
      count: reasoningCount,
      dotClass: 'filter-dot-reasoning'
    });
  }

  for (let j = 0; j < POPULAR_PROVIDER_FILTERS.length; j++) {
    const p = POPULAR_PROVIDER_FILTERS[j];
    const pCount = popularCounts[j];
    if (pCount > 0 || currentModelStatusFilter === p.id) {
      filterDefs.push({
        id: p.id,
        label: p.label,
        count: pCount,
        dotClass: ''
      });
    }
  }

  if (!filterDefs.some(f => f.id === currentModelStatusFilter)) {
    currentModelStatusFilter = 'all';
  }

  pillsContainer.innerHTML = filterDefs.map(f => `
    <button type="button" class="btn-filter ${currentModelStatusFilter === f.id ? 'active' : ''}" data-filter="${f.id}" onclick="filterModelsStatus('${f.id}')" id="filter-models-${f.id}">
      ${f.dotClass ? `<span class="${f.dotClass}"></span>` : ''}
      <span>${escapeHTML(f.label)}</span>
      <span class="filter-badge" id="filter-count-${f.id}">${formatNumberForLang(f.count)}</span>
    </button>
  `).join('');
}

export function clearModelsSearch(): void {
  const searchInput = document.getElementById('mgr-models-search') as HTMLInputElement | null;
  const clearBtn = document.getElementById('mgr-models-search-clear');
  if (searchInput) {
    searchInput.value = '';
    applyDynamicDir(searchInput);
  }
  if (clearBtn) clearBtn.style.display = 'none';
  currentModelsPage = 1;
  filterModelsStatus('all', 0);
  if (searchInput) searchInput.focus();
}

function buildLiveModelsForProvider(provider: ProviderConfig): ModelObject[] {
  return (provider && provider.models ? provider.models : []).map(m => {
    const isReasoning = isReasoningSupportedModel(m);
    const reasoningVal = isReasoning
      ? ((m.reasoning !== undefined && m.reasoning !== null && m.reasoning !== '') ? m.reasoning : 'Medium')
      : 'None';
    const supportsReasoning = typeof m.supportsReasoning === 'boolean'
      ? m.supportsReasoning
      : (typeof m.supports_reasoning === 'boolean' ? m.supports_reasoning : (isReasoning ? true : undefined));
    return normalizeProviderModel(m, {
      reasoningOverride: reasoningVal,
      supportsReasoningOverride: supportsReasoning
    });
  });
}

export function renderModelsRegistryTable(provider: ProviderConfig): void {
  currentProviderModels = buildLiveModelsForProvider(provider);
  currentModelsProviderName = provider?.name || '';
  
  currentModelsPage = 1;
  currentModelsSortCol = null;
  currentModelsSortDir = 'none';
  markModelsTableDirty();
  updateFilterCounts();
  applyModelsFilterAndRender(0);
}

function applyActiveModelRowHighlights(modelId: string): void {
  if (typeof document === 'undefined') return;
  renderedActiveModelId = modelId;
  if (virtualModelsTable) {
    virtualModelsTable.activeModelId = modelId;
  }
  if (currentModelsSortCol === 'active') {
    markModelsTableDirty();
    if (isModelsTableViewVisible()) {
      applyModelsFilterAndRender(0);
    }
    return;
  }

  const tbody = document.getElementById('mgr-models-tbody');
  if (!tbody) return;

  const rows = tbody.querySelectorAll('.model-data-row') as NodeListOf<HTMLElement>;
  rows.forEach(row => {
    const isNowActive = isModelIdMatch(row.dataset.modelId, modelId);
    const wasActive = row.classList.contains('active-model-row');

    if (isNowActive && !wasActive) {
      row.classList.add('active-model-row');
      row.setAttribute('aria-selected', 'true');
      row.setAttribute('aria-checked', 'true');
      const activeCell = row.querySelector('.td-active');
      if (activeCell) {
        const badgeLabel = escapeHTML(t('settings.activeBadge'));
        activeCell.innerHTML = `
          <div class="model-active-badge is-active">
            <span class="active-dot"></span>
            <span class="badge-text">${badgeLabel}</span>
          </div>
        `;
      }
      const actionCell = row.querySelector('.td-action');
      if (actionCell) actionCell.innerHTML = '';
    } else if (!isNowActive && wasActive) {
      row.classList.remove('active-model-row');
      row.setAttribute('aria-selected', 'false');
      row.setAttribute('aria-checked', 'false');
      const activeCell = row.querySelector('.td-active');
      if (activeCell) {
        const setActiveLabel = escapeHTML(t('settings.setActiveBadge'));
        activeCell.innerHTML = `
          <button type="button" class="model-radio-btn" role="radio" aria-checked="false" title="${setActiveLabel}" aria-label="${setActiveLabel}">
            <span class="radio-circle"></span>
          </button>
        `;
      }
      const actionCell = row.querySelector('.td-action');
      if (actionCell) {
        const removeLabel = escapeHTML(t('settings.removeModelRow') || 'Remove Model Row');
        actionCell.innerHTML = `
          <button type="button" class="model-btn-trash" title="${removeLabel}" aria-label="${removeLabel}">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <polyline points="3 6 5 6 21 6"></polyline>
              <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
              <line x1="10" y1="11" x2="10" y2="17"></line>
              <line x1="14" y1="11" x2="14" y2="17"></line>
            </svg>
          </button>
        `;
      }
    }
  });
}

export function syncActiveModelSelectionUI(modelId: string): void {
  if (typeof document === 'undefined') return;
  const selectDOM = document.getElementById('opt-translateAiModel') as HTMLSelectElement | null;
  if (selectDOM) {
    selectDOM.value = modelId;
    syncProviderCustomSelects();
  }
  updateActiveModelBannerUI(modelId);

  const activeProvider = getSettingsState()?.translateAiProvider || '';
  if (activeProvider && currentModelsProviderName === activeProvider) {
    applyActiveModelRowHighlights(modelId);
  }
}

export function syncTranslationSettingsViewIfVisible(): void {
  if (typeof document === 'undefined') return;
  const settingsPanel = document.getElementById('panel-settings');
  const translationGroup = document.getElementById('group-translation');
  if (!settingsPanel?.classList?.contains('active') || !translationGroup) return;
  const isGroupVisible =
    translationGroup.classList?.contains('active') ||
    (translationGroup as HTMLElement).style.display === 'block' ||
    (translationGroup as HTMLElement).style.display === 'flex';
  if (!isGroupVisible) return;

  const settingsState = getSettingsState();
  const activeName = settingsState?.translateAiProvider || '';

  const providersTab = document.getElementById('provider-tab-providers');
  if (providersTab && providersTab.style.display !== 'none') {
    syncAllProviderTileTooltips();
  }

  const modelsTab = document.getElementById('provider-tab-models');
  if (modelsTab && modelsTab.style.display !== 'none' && activeName) {
    syncVisibleModelsTabFromState(settingsState, false);
  }
}

export async function setActiveModelFromTable(modelId: string): Promise<void> {
  if (!modelId) return;
  const settingsState = getSettingsState();
  const prevActiveModelId = settingsState ? settingsState.translateAiModel : '';
  if (prevActiveModelId === modelId) return;

  const wasTableDirty = isModelsTableDirty;
  const layoutSeqBefore = modelsTableLayoutSeq;
  if (settingsState) {
    settingsState.translateAiModel = modelId;
    markProviderModelsCatalogEdited(settingsState.translateAiProvider);
  }
  
  await saveActiveProviderModels(true, true);
  updateActiveModelBannerUI(modelId);
  
  const selectDOM = document.getElementById('opt-translateAiModel') as HTMLSelectElement | null;
  if (selectDOM) selectDOM.value = modelId;
  
  await saveSettings();
  triggerUpdateTranscribeUI();
  if (window.translationStudioController) {
    window.translationStudioController.syncFromGlobalSettings();
  }

  applyActiveModelRowHighlights(modelId);
  if (
    !wasTableDirty &&
    modelsTableLayoutSeq === layoutSeqBefore &&
    isModelsTableViewVisible() &&
    currentModelsSortCol !== 'active' &&
    (!settingsState || settingsState.translateAiModel === modelId)
  ) {
    isModelsTableDirty = false;
  }
}

export function toggleSortModels(col: string): void {
  if (currentModelsSortCol === col) {
    const initialDir = (col === 'id') ? 'asc' : 'desc';
    const secondDir = (initialDir === 'asc') ? 'desc' : 'asc';
    
    if (currentModelsSortDir === initialDir) {
      currentModelsSortDir = secondDir;
    } else if (currentModelsSortDir === secondDir) {
      currentModelsSortDir = 'none';
      currentModelsSortCol = null;
    } else {
      currentModelsSortDir = initialDir;
    }
  } else {
    currentModelsSortCol = col;
    currentModelsSortDir = (col === 'id') ? 'asc' : 'desc';
  }
  currentModelsPage = 1;
  pendingModelsScrollReset = true;
  markModelsTableDirty();
  applyModelsFilterAndRender(0);
}

export function changeModelsPage(delta: number): void {
  currentModelsPage += delta;
  markModelsTableDirty();
  pendingModelsScrollReset = true;
  const container = typeof document !== 'undefined' ? document.getElementById('mgr-models-tbody') : null;
  if (container) container.scrollTop = 0;
  applyModelsFilterAndRender(0);
}

function createVirtualTableSpacer(): HTMLElement {
  const el = document.createElement('div');
  el.className = 'models-virtual-spacer';
  el.setAttribute('aria-hidden', 'true');
  return el;
}

function ensureVirtualTableSpacers(): void {
  if (!virtualTableTopSpacer) virtualTableTopSpacer = createVirtualTableSpacer();
  if (!virtualTableMidSpacer) virtualTableMidSpacer = createVirtualTableSpacer();
  if (!virtualTableBottomSpacer) virtualTableBottomSpacer = createVirtualTableSpacer();
}

function syncVirtualTableSpacerHeights(
  startIdx: number,
  endIdx: number,
  total: number,
  rowH: number,
  editIdx: number
): void {
  if (editIdx === -1 || (editIdx >= startIdx && editIdx <= endIdx)) {
    virtualTableTopSpacer!.style.height = `${startIdx * rowH}px`;
    virtualTableBottomSpacer!.style.height = `${Math.max(0, (total - 1 - endIdx) * rowH)}px`;
    return;
  }
  if (editIdx < startIdx) {
    virtualTableTopSpacer!.style.height = `${editIdx * rowH}px`;
    virtualTableMidSpacer!.style.height = `${Math.max(0, (startIdx - editIdx - 1) * rowH)}px`;
    virtualTableBottomSpacer!.style.height = `${Math.max(0, (total - 1 - endIdx) * rowH)}px`;
  } else {
    virtualTableTopSpacer!.style.height = `${startIdx * rowH}px`;
    virtualTableMidSpacer!.style.height = `${Math.max(0, (editIdx - endIdx - 1) * rowH)}px`;
    virtualTableBottomSpacer!.style.height = `${Math.max(0, (total - 1 - editIdx) * rowH)}px`;
  }
}

function renderModelsVirtualWindow(tbody: HTMLElement, force = false): void {
  const state = virtualModelsTable;
  if (!state) return;
  const total = state.pageItems.length;
  if (total === 0) return;

  const activeEditInput = !force ? (tbody.querySelector('.model-cell-input') as HTMLElement | null) : null;
  let editingRow: HTMLElement | null = null;
  let editIdx = -1;
  if (activeEditInput) {
    editingRow = typeof activeEditInput.closest === 'function'
      ? (activeEditInput.closest('.model-data-row') as HTMLElement | null)
      : null;
    const editingModelObj = editingRow ? rowModelObjMap.get(editingRow) : undefined;
    editIdx = editingModelObj ? state.pageItems.indexOf(editingModelObj) : -1;
    // Fallback to skipping teardown if the editing row cannot be updated incrementally in-place
    if (
      !editingRow ||
      editIdx === -1 ||
      typeof tbody.insertBefore !== 'function' ||
      typeof tbody.removeChild !== 'function'
    ) {
      return;
    }
  }

  const scrollTop = Math.max(0, tbody.scrollTop || 0);
  const viewportHeight = Math.max(120, tbody.clientHeight || 320);
  const rowH = state.rowHeight;
  const firstVisible = Math.min(total - 1, Math.floor(scrollTop / rowH));
  const lastVisible = Math.min(total - 1, Math.ceil((scrollTop + viewportHeight) / rowH));

  const startIdx = Math.max(0, firstVisible - MODELS_VIRTUAL_OVERSCAN);
  const endIdx = Math.min(total - 1, lastVisible + MODELS_VIRTUAL_OVERSCAN);

  if (!force && startIdx === state.rangeStart && endIdx === state.rangeEnd) {
    return;
  }

  state.rangeStart = startIdx;
  state.rangeEnd = endIdx;
  ensureVirtualTableSpacers();
  syncVirtualTableSpacerHeights(startIdx, endIdx, total, rowH, editIdx);

  let firstRowEl: HTMLElement | null = null;
  const renderedRows: HTMLElement[] = [];
  const createRowForIndex = (i: number): HTMLElement => {
    const modelObj = state.pageItems[i];
    const isActive = isModelIdMatch(modelObj.id, state.activeModelId);
    const row = createModelRowElement(modelObj, isActive, state.startIndex + i);
    if ((i % 2) === 1) {
      row.classList.add('row-even');
    }
    if (!firstRowEl) firstRowEl = row;
    renderedRows.push(row);
    return row;
  };

  if (editingRow && editIdx !== -1) {
    if ((editIdx % 2) === 1) {
      editingRow.classList.add('row-even');
    } else {
      editingRow.classList.remove('row-even');
    }
    renderedRows.push(editingRow);
    if (!activeReasoningPickerEl || !editingRow.contains(activeReasoningPickerEl)) {
      closeSharedReasoningMenu(false);
    }

    const beforeFrag = document.createDocumentFragment();
    const afterFrag = document.createDocumentFragment();
    beforeFrag.appendChild(virtualTableTopSpacer!);
    if (editIdx < startIdx) {
      afterFrag.appendChild(virtualTableMidSpacer!);
      for (let i = startIdx; i <= endIdx; i++) {
        afterFrag.appendChild(createRowForIndex(i));
      }
      afterFrag.appendChild(virtualTableBottomSpacer!);
    } else if (editIdx > endIdx) {
      for (let i = startIdx; i <= endIdx; i++) {
        beforeFrag.appendChild(createRowForIndex(i));
      }
      beforeFrag.appendChild(virtualTableMidSpacer!);
      afterFrag.appendChild(virtualTableBottomSpacer!);
    } else {
      for (let i = startIdx; i < editIdx; i++) {
        beforeFrag.appendChild(createRowForIndex(i));
      }
      if (!firstRowEl && startIdx === editIdx) {
        firstRowEl = editingRow;
      }
      for (let i = editIdx + 1; i <= endIdx; i++) {
        afterFrag.appendChild(createRowForIndex(i));
      }
      afterFrag.appendChild(virtualTableBottomSpacer!);
    }

    // Keep editingRow stationary in tbody so active <input> never loses focus or selection
    const existingChildren = Array.from(tbody.children || []);
    for (const child of existingChildren) {
      if (child !== editingRow) {
        tbody.removeChild(child);
      }
    }
    tbody.insertBefore(beforeFrag, editingRow);
    tbody.appendChild(afterFrag);
  } else {
    const frag = document.createDocumentFragment();
    frag.appendChild(virtualTableTopSpacer!);
    for (let i = startIdx; i <= endIdx; i++) {
      frag.appendChild(createRowForIndex(i));
    }
    frag.appendChild(virtualTableBottomSpacer!);

    let focusedModelId: string | null = null;
    let focusedControlSelector: string | null = null;
    const activeEl = typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;
    if (activeEl && typeof tbody.contains === 'function' && tbody.contains(activeEl)) {
      const focusedRow = typeof activeEl.closest === 'function'
        ? (activeEl.closest('.model-data-row') as HTMLElement | null)
        : null;
      if (focusedRow && focusedRow.dataset?.modelId) {
        focusedModelId = focusedRow.dataset.modelId;
        if (activeEl !== focusedRow) {
          if (activeEl.classList?.contains('model-radio-btn')) {
            focusedControlSelector = '.model-radio-btn';
          } else if (activeEl.classList?.contains('model-reasoning-trigger')) {
            focusedControlSelector = '.model-reasoning-trigger';
          } else if (activeEl.classList?.contains('model-btn-trash')) {
            focusedControlSelector = '.model-btn-trash';
          }
        }
      }
    }

    closeSharedReasoningMenu(false);
    tbody.innerHTML = '';
    tbody.appendChild(frag);

    if (focusedModelId) {
      const targetRow = renderedRows.find(r => r.dataset?.modelId === focusedModelId) || null;
      if (targetRow) {
        const focusTarget = focusedControlSelector
          ? ((targetRow.querySelector(focusedControlSelector) as HTMLElement | null) || targetRow)
          : targetRow;
        if (typeof focusTarget.focus === 'function') {
          try {
            focusTarget.focus({ preventScroll: true });
          } catch (_) {
            focusTarget.focus();
          }
        }
      }
    }
  }

  if (firstRowEl && typeof firstRowEl.offsetHeight === 'number' && firstRowEl.offsetHeight > 0 && firstRowEl.offsetHeight !== state.rowHeight) {
    state.rowHeight = firstRowEl.offsetHeight;
    syncVirtualTableSpacerHeights(startIdx, endIdx, total, state.rowHeight, editIdx);
  }
}

function bindVirtualModelsScroll(tbody: HTMLElement): void {
  if (tbody.dataset?.virtualScrollBound === 'true') return;
  if (tbody.dataset) tbody.dataset.virtualScrollBound = 'true';
  tbody.addEventListener('scroll', () => {
    const state = virtualModelsTable;
    if (!state) return;
    if (state.scrollRaf !== null) return;
    if (typeof requestAnimationFrame === 'function') {
      let syncExecuted = false;
      const rafId = requestAnimationFrame(() => {
        syncExecuted = true;
        if (virtualModelsTable) {
          virtualModelsTable.scrollRaf = null;
          renderModelsVirtualWindow(tbody, false);
        }
      });
      if (!syncExecuted && virtualModelsTable) {
        virtualModelsTable.scrollRaf = rafId;
      }
    } else {
      renderModelsVirtualWindow(tbody, false);
    }
  }, { passive: true });
}

export function applyModelsFilterAndRender(delay = 0): void {
  clearTimeout(filterTimeout);
  const execute = () => {
    if (typeof document === 'undefined') return;
    if (!isModelsTableViewVisible()) {
      markModelsTableDirty();
      return;
    }
    const searchEl = document.getElementById('mgr-models-search') as HTMLInputElement | null;
    if (searchEl) applyDynamicDir(searchEl);
    const rawQuery = searchEl ? searchEl.value : '';
    const query = rawQuery.trim().toLowerCase();
    const clearBtn = document.getElementById('mgr-models-search-clear');
    if (clearBtn) {
      clearBtn.style.display = rawQuery.length > 0 ? 'inline-flex' : 'none';
    }

    let filtered = currentProviderModels.filter(m => {
      const idLower = (m.id || '').toLowerCase();
      if (query && !idLower.includes(query)) return false;
      if (currentModelStatusFilter === 'all') return true;
      if (currentModelStatusFilter === 'free') return idLower.includes('free');
      if (currentModelStatusFilter === 'reasoning') {
        if (!isReasoningSupportedModel(m)) return false;
        const r = (m && m.reasoning ? String(m.reasoning).trim().toLowerCase() : '');
        return Boolean(r && r !== 'none');
      }
      const prov = POPULAR_PROVIDER_FILTERS.find(p => p.id === currentModelStatusFilter);
      if (prov) return prov.test(idLower);
      return true;
    });

    if (currentModelsSortCol && currentModelsSortDir !== 'none') {
      const dir = currentModelsSortDir === 'asc' ? 1 : -1;
      const settings = getSettingsState();
      const activeModelId = (settings && settings.translateAiModel) || '';
      
      filtered.sort((a, b) => {
        if (currentModelsSortCol === 'active') {
          const aActive = isModelIdMatch(a.id, activeModelId) ? 1 : 0;
          const bActive = isModelIdMatch(b.id, activeModelId) ? 1 : 0;
          return (aActive - bActive) * dir;
        } else if (currentModelsSortCol === 'id') {
          return a.id.localeCompare(b.id, undefined, { sensitivity: 'base' }) * dir;
        } else if (currentModelsSortCol === 'ctx') {
          return ((a.contextWindow || 0) - (b.contextWindow || 0)) * dir;
        } else if (currentModelsSortCol === 'reasoning') {
          const rank: Record<string, number> = {
            'none': 0,
            'minimal': 1,
            'low': 2,
            'medium': 3,
            'high': 4,
            'xhigh': 5,
            'max': 6,
            'ultra': 7
          };
          const aRank = rank[(a.reasoning || '').toLowerCase()] ?? 0;
          const bRank = rank[(b.reasoning || '').toLowerCase()] ?? 0;
          return (aRank - bRank) * dir;
        }
        return 0;
      });
    }

    updateSortHeaderIcons();

    const totalFiltered = filtered.length;
    const pageSize = currentModelsPageSize === 'all' ? Math.max(1, totalFiltered) : currentModelsPageSize;
    const totalPages = currentModelsPageSize === 'all' ? 1 : Math.max(1, Math.ceil(totalFiltered / pageSize));
    if (currentModelsPage > totalPages) currentModelsPage = totalPages;
    if (currentModelsPage < 1) currentModelsPage = 1;

    const startIndex = currentModelsPageSize === 'all' ? 0 : (currentModelsPage - 1) * pageSize;
    const endIndex = currentModelsPageSize === 'all' ? totalFiltered : Math.min(startIndex + pageSize, totalFiltered);
    const pageItems = filtered.slice(startIndex, endIndex);

    const showingCountEl = document.getElementById('models-showing-count');
    if (showingCountEl) {
      if (currentProviderModels.length === 0) {
        showingCountEl.textContent = t('settings.zeroModels');
      } else if (query || currentModelStatusFilter !== 'all') {
        if (totalFiltered <= pageSize || currentModelsPageSize === 'all') {
          showingCountEl.textContent = t('settings.showingModelsCount', {
            visible: formatNumberForLang(totalFiltered),
            total: formatNumberForLang(currentProviderModels.length)
          });
        } else {
          showingCountEl.textContent = t('settings.showingFilteredPageRange', {
            start: formatNumberForLang(totalFiltered > 0 ? startIndex + 1 : 0),
            end: formatNumberForLang(endIndex),
            visible: formatNumberForLang(totalFiltered),
            total: formatNumberForLang(currentProviderModels.length)
          });
        }
      } else {
        if (totalFiltered <= pageSize || currentModelsPageSize === 'all') {
          showingCountEl.textContent = t('settings.showingAllModelsCount', {
            total: formatNumberForLang(currentProviderModels.length)
          });
        } else {
          showingCountEl.textContent = t('settings.showingPageRange', {
            start: formatNumberForLang(startIndex + 1),
            end: formatNumberForLang(endIndex),
            total: formatNumberForLang(totalFiltered)
          });
        }
      }
    }

    const emptyState = document.getElementById('mgr-models-empty-state');
    const emptyTitle = emptyState ? emptyState.querySelector('.models-empty-title') : null;
    const emptyDesc = emptyState ? emptyState.querySelector('.models-empty-desc') : null;
    const emptyResetBtn = document.getElementById('mgr-models-empty-reset-btn');
    const headEl = document.querySelector('.models-table-head') as HTMLElement | null;
    const bodyEl = document.querySelector('.models-table-body') as HTMLElement | null;
    const tbody = document.getElementById('mgr-models-tbody');

    if (currentProviderModels.length === 0) {
      if (emptyState) {
        emptyState.style.display = 'flex';
        if (emptyTitle) emptyTitle.textContent = t('settings.noModelsConfiguredTitle');
        if (emptyDesc) emptyDesc.textContent = t('settings.noModelsConfiguredDesc');
        if (emptyResetBtn) emptyResetBtn.style.display = 'none';
      }
      if (headEl) headEl.style.display = 'none';
      if (bodyEl) bodyEl.style.display = 'none';
    } else if (totalFiltered === 0) {
      if (emptyState) {
        emptyState.style.display = 'flex';
        if (emptyTitle) emptyTitle.textContent = t('settings.noMatchingModelsTitle');
        if (emptyDesc) emptyDesc.textContent = t('settings.noMatchingModelsDesc');
        if (emptyResetBtn) emptyResetBtn.style.display = 'inline-flex';
      }
      if (headEl) headEl.style.display = 'none';
      if (bodyEl) bodyEl.style.display = 'none';
    } else {
      if (emptyState) emptyState.style.display = 'none';
      if (headEl) headEl.style.display = 'grid';
      if (bodyEl) bodyEl.style.display = 'block';
    }

    const settings = getSettingsState();
    const activeModelId = (settings && settings.translateAiModel) || '';
    const shouldResetScroll = pendingModelsScrollReset;
    pendingModelsScrollReset = false;
    isModelsTableDirty = false;
    renderedActiveModelId = activeModelId;
    if (tbody) {
      if (shouldResetScroll) {
        tbody.scrollTop = 0;
      }
      const prevScrollTop = shouldResetScroll ? 0 : tbody.scrollTop;
      if (virtualModelsTable && virtualModelsTable.scrollRaf !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(virtualModelsTable.scrollRaf);
      }
      destroyModelRowCustomSelects(tbody);

      const useVirtualTable =
        pageItems.length > MODELS_VIRTUAL_THRESHOLD &&
        typeof tbody.addEventListener === 'function' &&
        typeof tbody.clientHeight === 'number' &&
        tbody.clientHeight > 0;

      if (useVirtualTable) {
        tbody.classList.add('is-virtualized');
        bindVirtualModelsScroll(tbody);
        virtualModelsTable = {
          pageItems,
          startIndex,
          activeModelId,
          rowHeight: MODELS_VIRTUAL_ROW_HEIGHT,
          rangeStart: -1,
          rangeEnd: -1,
          scrollRaf: null
        };
        if (prevScrollTop > 0) {
          tbody.scrollTop = prevScrollTop;
        }
        renderModelsVirtualWindow(tbody, true);
      } else {
        virtualModelsTable = null;
        tbody.classList.remove('is-virtualized');
        tbody.innerHTML = '';
        const frag = document.createDocumentFragment();
        pageItems.forEach((modelObj, idx) => {
          const isActive = isModelIdMatch(modelObj.id, activeModelId);
          const row = createModelRowElement(modelObj, isActive, startIndex + idx);
          frag.appendChild(row);
        });
        tbody.appendChild(frag);

        if (prevScrollTop > 0) {
          tbody.scrollTop = prevScrollTop;
        }
      }
    }

    const pagContainer = document.getElementById('mgr-models-pagination');
    const pagInfo = document.getElementById('mgr-pagination-info');
    const pagIndicator = document.getElementById('mgr-pagination-page-indicator');
    const btnPrev = document.getElementById('btn-page-prev') as HTMLButtonElement | null;
    const btnNext = document.getElementById('btn-page-next') as HTMLButtonElement | null;
    const pageSizeSelect = document.getElementById('models-page-size-select') as HTMLSelectElement | null;
    const pagNav = pagContainer ? pagContainer.querySelector('.pagination-nav') as HTMLElement | null : null;

    if (pageSizeSelect) {
      if (!pageSizeSelect.dataset.customSelectInitialized) {
        new CustomSelect(pageSizeSelect, { observe: false });
        pageSizeSelect.dataset.customSelectInitialized = 'true';
      }
      pageSizeSelect.value = String(currentModelsPageSize);
      const cs = window.customSelectsMap && window.customSelectsMap.get('models-page-size-select');
      if (cs) {
        cs.syncSelectedValue();
      }
    }

    const tableWrapper = document.getElementById('mgr-models-table-wrapper');
    if (pagContainer) {
      if (totalFiltered > 0) {
        pagContainer.style.display = 'flex';
        if (tableWrapper) tableWrapper.classList.add('has-pagination');
        if (pagInfo) {
          if (currentModelsPageSize === 'all' || totalFiltered <= pageSize) {
            pagInfo.textContent = t('settings.showingAllModelsCount', {
              total: formatNumberForLang(totalFiltered)
            });
          } else {
            pagInfo.textContent = t('settings.showingPageRange', {
              start: formatNumberForLang(totalFiltered > 0 ? startIndex + 1 : 0),
              end: formatNumberForLang(endIndex),
              total: formatNumberForLang(totalFiltered)
            });
          }
        }
        if (pagNav) {
          pagNav.style.display = 'flex';
        }
        const hidePageNavButtons = totalPages <= 1 || currentModelsPageSize === 'all';
        const pagDivider = pagContainer.querySelector('.pagination-divider') as HTMLElement | null;
        if (pagDivider) {
          pagDivider.style.display = hidePageNavButtons ? 'none' : 'block';
        }
        if (btnPrev) {
          btnPrev.style.display = hidePageNavButtons ? 'none' : 'inline-flex';
          btnPrev.disabled = currentModelsPage <= 1;
        }
        if (btnNext) {
          btnNext.style.display = hidePageNavButtons ? 'none' : 'inline-flex';
          btnNext.disabled = currentModelsPage >= totalPages;
        }
        if (pagIndicator) {
          pagIndicator.style.display = hidePageNavButtons ? 'none' : 'inline-block';
          pagIndicator.textContent = t('settings.pageOf', {
            current: formatNumberForLang(currentModelsPage),
            total: formatNumberForLang(totalPages)
          });
        }
      } else {
        pagContainer.style.display = 'none';
        if (tableWrapper) tableWrapper.classList.remove('has-pagination');
      }
    }
  };

  if (delay > 0) {
    filterTimeout = setTimeout(execute, delay);
  } else {
    execute();
  }
}

export function createModelRowElement(modelObj: ModelObject, isActive: boolean, index = 0): HTMLElement {
  const row = document.createElement('div');
  rowModelObjMap.set(row, modelObj);
  row.className = `model-data-row${isActive ? ' active-model-row' : ''}`;
  row.dataset.modelId = (modelObj.id || '').trim().toLowerCase();
  row.dataset.reasoning = modelObj.reasoning || 'None';
  row.setAttribute('role', 'row');
  row.setAttribute('aria-selected', isActive ? 'true' : 'false');
  row.setAttribute('aria-checked', isActive ? 'true' : 'false');
  row.setAttribute('tabindex', '0');
  
  const isFree = (modelObj.id || '').toLowerCase().includes('free');
  const formattedCtx = formatTokensShort(modelObj.contextWindow);

  const supportsReasoning = isReasoningSupportedModel(modelObj);
  const curReasoning = (modelObj.reasoning || 'None').trim();
  const curReasoningLower = curReasoning.toLowerCase();
  const isReasoningActive = curReasoningLower !== 'none' && curReasoningLower !== '';

  const fullId = (modelObj.id || '').trim();
  let providerPrefix = '';
  let modelName = fullId;
  const slashIdx = fullId.indexOf('/');
  if (slashIdx !== -1) {
    providerPrefix = fullId.substring(0, slashIdx + 1);
    modelName = fullId.substring(slashIdx + 1);
  }

  const isManualNew = !fullId;
  const activeBadgeLabel = escapeHTML(t('settings.activeBadge'));
  const setActiveLabel = escapeHTML(t('settings.setActiveBadge'));
  const removeRowLabel = escapeHTML(t('settings.removeModelRow') || 'Remove Model Row');
  const reasoningNotSupportedLabel = escapeHTML(t('settings.reasoningNotSupported'));
  const modelIdTitle = escapeHTML(t('settings.thModelId') || 'Model Identifier');
  const modelIdPlaceholder = escapeHTML(t('settings.modelIdentifierPlaceholder') || 'e.g. gpt-4o-mini');
  const exactCtxTokens = formatLocalizedNumber
    ? formatLocalizedNumber(Number(modelObj.contextWindow || 0), getLanguage(), 0)
    : Number(modelObj.contextWindow || 0).toLocaleString();
  const ctxTooltip = escapeHTML(
    t('settings.contextTokensTooltip', { formatted: formattedCtx, exact: exactCtxTokens }) ||
      `Context tokens: ${formattedCtx} (${exactCtxTokens})`
  );

  row.innerHTML = `
    <div class="td-cell td-active" role="cell">
      ${isActive ? `
        <div class="model-active-badge is-active">
          <span class="active-dot"></span>
          <span class="badge-text">${activeBadgeLabel}</span>
        </div>
      ` : `
        <button type="button" class="model-radio-btn" role="radio" aria-checked="false" title="${setActiveLabel}" aria-label="${setActiveLabel}">
          <span class="radio-circle"></span>
        </button>
      `}
    </div>
    <div class="td-cell td-id" role="cell">
      ${isManualNew ? `
        <input type="text" class="model-cell-input model-id-input" value="" placeholder="${modelIdPlaceholder}" title="${modelIdTitle}" aria-label="${modelIdTitle}" />
      ` : `
        <div class="model-id-wrapper" dir="ltr">
          <div class="model-id-display" title="${escapeHTML(fullId)}">${providerPrefix ? `<span class="model-id-prefix">${escapeHTML(providerPrefix)}</span>` : ''}<span class="model-id-name">${escapeHTML(modelName)}</span></div>
          ${isFree ? '<span class="model-tag-free">FREE</span>' : ''}
        </div>
      `}
    </div>
    <div class="td-cell td-ctx" role="cell">
      ${isManualNew ? `
        <input type="text" class="model-cell-input model-ctx-input" value="${formattedCtx}" data-raw-tokens="${modelObj.contextWindow}" placeholder="128K" title="${ctxTooltip}" aria-label="${ctxTooltip}" />
      ` : `
        <span class="model-ctx-value" title="${ctxTooltip}">${formattedCtx}</span>
      `}
    </div>
    <div class="td-cell td-reasoning" role="cell">
      ${supportsReasoning ? `
        <div class="custom-select-container model-reasoning-picker${isReasoningActive ? ' reasoning-active' : ''}" data-reasoning="${escapeHTML(curReasoning)}">
          <button type="button" class="custom-select-trigger model-reasoning-trigger" role="combobox" aria-haspopup="listbox" aria-expanded="false" aria-controls="shared-model-reasoning-options" aria-label="${escapeHTML(t('settings.thReasoning') || 'Reasoning')}">
            <span class="custom-select-value">${escapeHTML(curReasoning)}</span>
            <svg class="custom-select-arrow" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <polyline points="6 9 12 15 18 9"></polyline>
            </svg>
          </button>
        </div>
      ` : `
        <span class="reasoning-none-dash" title="${reasoningNotSupportedLabel}" aria-label="${reasoningNotSupportedLabel}">—</span>
      `}
    </div>
    <div class="td-cell td-action" role="cell">
      ${isActive ? '' : `
        <button type="button" class="model-btn-trash" title="${removeRowLabel}" aria-label="${removeRowLabel}">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="3 6 5 6 21 6"></polyline>
            <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
            <line x1="10" y1="11" x2="10" y2="17"></line>
            <line x1="14" y1="11" x2="14" y2="17"></line>
          </svg>
        </button>
      `}
    </div>
  `;

  const isRowActive = (): boolean => {
    const settings = getSettingsState();
    const activeId = (settings && settings.translateAiModel) || '';
    if ((activeId || '').trim()) return isModelIdMatch(modelObj.id, activeId);
    return row.classList.contains('active-model-row');
  };

  const handleActivate = () => {
    if (!modelObj.id || !modelObj.id.trim()) {
      notify(t('toasts.noModelIdError'), 'info');
      return;
    }
    if (!isRowActive()) {
      setActiveModelFromTable(modelObj.id.trim());
    }
  };

  const findLiveModelIndex = (): number => {
    const directIdx = currentProviderModels.indexOf(modelObj);
    if (directIdx !== -1) return directIdx;
    const trimmed = (modelObj.id || '').trim();
    return trimmed ? currentProviderModels.findIndex(m => isModelIdMatch(m.id, trimmed)) : -1;
  };

  row.addEventListener('click', (e: MouseEvent) => {
    const trashBtn = (e.target as HTMLElement).closest('.model-btn-trash');
    if (trashBtn) {
      e.stopPropagation();
      if (isRowActive()) {
        notify(t('toasts.cannotDeleteActiveModel'), "info");
        return;
      }
      const idx = findLiveModelIndex();
      if (idx !== -1) {
        currentProviderModels.splice(idx, 1);
      }
      markModelsTableDirty();
      updateFilterCounts();
      saveActiveProviderModelsDebounced();
      applyModelsFilterAndRender(0);
      return;
    }

    if (
      (e.target as HTMLElement).closest('.model-reasoning-select') ||
      (e.target as HTMLElement).closest('.custom-select-container') ||
      (e.target as HTMLElement).closest('input') ||
      (e.target as HTMLElement).closest('.reasoning-none-dash') ||
      (e.target as HTMLElement).closest('.model-id-display') ||
      (e.target as HTMLElement).closest('.model-ctx-value')
    ) {
      return;
    }
    handleActivate();
  });

  row.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.target === row && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      handleActivate();
    }
  });

  const radioBtn = row.querySelector('.model-radio-btn');
  if (radioBtn) {
    radioBtn.addEventListener('click', (e: Event) => {
      e.stopPropagation();
      handleActivate();
    });
  }

  const reasoningPicker = row.querySelector('.model-reasoning-picker') as HTMLElement | null;
  const reasoningTrigger = row.querySelector('.model-reasoning-trigger') as HTMLElement | null;
  if (reasoningPicker && reasoningTrigger) {
    reasoningPickerCallbacks.set(reasoningPicker, (newReasoning: string) => {
      modelObj.reasoning = newReasoning;
      row.dataset.reasoning = newReasoning;
      if (typeof modelObj.supportsReasoning !== 'boolean') {
        modelObj.supportsReasoning = true;
      }
      reasoningPicker.dataset.reasoning = newReasoning;
      const valSpan = reasoningPicker.querySelector('.custom-select-value');
      if (valSpan) valSpan.textContent = newReasoning;
      reasoningPicker.classList.toggle('reasoning-active', newReasoning.toLowerCase() !== 'none');
      updateFilterCounts();
      saveActiveProviderModelsDebounced();
      if (currentModelStatusFilter === 'reasoning') {
        markModelsTableDirty();
        applyModelsFilterAndRender(0);
      }
    });
    reasoningTrigger.addEventListener('click', (e: MouseEvent) => {
      e.stopPropagation();
      openSharedReasoningMenu(reasoningPicker, reasoningTrigger, false);
    });
    reasoningTrigger.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        openSharedReasoningMenu(reasoningPicker, reasoningTrigger, true);
      }
    });
  }

  const idDisplay = row.querySelector('.model-id-display');
  if (idDisplay) {
    idDisplay.addEventListener('dblclick', (e: MouseEvent) => {
      e.stopPropagation();
      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'model-cell-input model-id-input';
      input.value = modelObj.id || '';
      input.style.direction = 'ltr';
      input.style.textAlign = 'left';
      input.addEventListener('click', ev => ev.stopPropagation());

      let discarded = false;
      const onBlur = () => {
        if (discarded) return;
        commit();
      };
      const cancel = () => {
        discarded = true;
        input.removeEventListener('blur', onBlur);
        applyModelsFilterAndRender(0);
      };
      const commit = () => {
        if (discarded) return;
        discarded = true;
        input.removeEventListener('blur', onBlur);
        const val = input.value.trim();
        if (val && val !== modelObj.id) {
          if (hasDuplicateModelId(currentProviderModels, val, modelObj)) {
            notify(t('toasts.modelIdExists', { id: val }), 'info');
            applyModelsFilterAndRender(0);
            return;
          }
          const wasRowActive = isRowActive();
          modelObj.id = val;
          row.dataset.modelId = normalizeModelId(val);
          if (wasRowActive) {
            const settings = getSettingsState();
            if (settings) {
              settings.translateAiModel = val;
              updateActiveModelBannerUI(val);
            }
          }
          updateFilterCounts();
          saveActiveProviderModelsDebounced();
        }
        applyModelsFilterAndRender(0);
      };

      input.addEventListener('keydown', (ev: KeyboardEvent) => {
        if (ev.key === 'Enter') {
          ev.preventDefault();
          commit();
        } else if (ev.key === 'Escape') {
          ev.preventDefault();
          cancel();
        }
      });
      input.addEventListener('blur', onBlur);
      idDisplay.replaceWith(input);
      input.focus();
      input.select();
    });
  }

  const ctxValue = row.querySelector('.model-ctx-value');
  if (ctxValue) {
    ctxValue.addEventListener('dblclick', (e: MouseEvent) => {
      e.stopPropagation();
      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'model-cell-input model-ctx-input';
      input.value = formattedCtx;
      input.style.maxWidth = '80px';
      input.style.margin = '0 auto';
      input.addEventListener('click', ev => ev.stopPropagation());

      let discarded = false;
      const onBlur = () => {
        if (discarded) return;
        commit();
      };
      const cancel = () => {
        discarded = true;
        input.removeEventListener('blur', onBlur);
        applyModelsFilterAndRender(0);
      };
      const commit = () => {
        if (discarded) return;
        discarded = true;
        input.removeEventListener('blur', onBlur);
        const rawTokens = parseTokensInput(input.value);
        if (rawTokens !== modelObj.contextWindow) {
          modelObj.contextWindow = rawTokens;
          saveActiveProviderModelsDebounced();
        }
        applyModelsFilterAndRender(0);
      };

      input.addEventListener('keydown', (ev: KeyboardEvent) => {
        if (ev.key === 'Enter') {
          ev.preventDefault();
          commit();
        } else if (ev.key === 'Escape') {
          ev.preventDefault();
          cancel();
        }
      });
      input.addEventListener('blur', onBlur);
      ctxValue.replaceWith(input);
      input.focus();
      input.select();
    });
  }

  const scheduleEmptyManualRowCleanup = () => {
    setTimeout(() => {
      if (!row.contains(document.activeElement)) {
        const idx = currentProviderModels.indexOf(modelObj);
        if (idx !== -1 && (!modelObj.id || !modelObj.id.trim())) {
          currentProviderModels.splice(idx, 1);
          updateFilterCounts();
        }
        applyModelsFilterAndRender(0);
      }
    }, 120);
  };

  const idInput = row.querySelector('.model-id-input') as HTMLInputElement | null;
  if (idInput) {
    idInput.addEventListener('click', e => e.stopPropagation());
    idInput.addEventListener('input', () => {
      const val = idInput.value.trim();
      modelObj.id = val;
      row.dataset.modelId = normalizeModelId(val);
    });
    idInput.addEventListener('blur', () => {
      const val = idInput.value.trim();
      if (val) {
        if (hasDuplicateModelId(currentProviderModels, val, modelObj)) {
          notify(t('toasts.modelIdExists', { id: val }), 'info');
          const idx = currentProviderModels.indexOf(modelObj);
          if (idx !== -1) {
            currentProviderModels.splice(idx, 1);
          }
          updateFilterCounts();
          applyModelsFilterAndRender(0);
          return;
        }
        updateFilterCounts();
        saveActiveProviderModelsDebounced();
        setTimeout(() => {
          if (!row.contains(document.activeElement)) {
            applyModelsFilterAndRender(0);
          }
        }, 120);
      } else {
        scheduleEmptyManualRowCleanup();
      }
    });
    idInput.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'Enter') {
        idInput.blur();
      }
    });
  }

  const ctxInput = row.querySelector('.model-ctx-input') as HTMLInputElement | null;
  if (ctxInput) {
    ctxInput.addEventListener('click', e => e.stopPropagation());
    ctxInput.addEventListener('change', () => {
      const rawTokens = parseTokensInput(ctxInput.value);
      modelObj.contextWindow = rawTokens;
      saveActiveProviderModelsDebounced();
    });
    ctxInput.addEventListener('blur', () => {
      scheduleEmptyManualRowCleanup();
    });
    ctxInput.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'Enter') {
        ctxInput.blur();
      }
    });
  }

  const handleKeyNavigation = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      const next = row.nextElementSibling as HTMLElement | null;
      if (next && next.classList.contains('model-data-row')) {
        e.preventDefault();
        const target = (next.querySelector('.model-cell-input') as HTMLElement) || next;
        target.focus();
      }
    } else if (e.key === 'ArrowUp') {
      const prev = row.previousElementSibling as HTMLElement | null;
      if (prev && prev.classList.contains('model-data-row')) {
        e.preventDefault();
        const target = (prev.querySelector('.model-cell-input') as HTMLElement) || prev;
        target.focus();
      }
    }
  };

  row.addEventListener('keydown', handleKeyNavigation);

  return row;
}

export function addManualModelRow(
  modelId = "",
  contextWindow = 200000,
  reasoning = "None",
  isActive = false,
  focus = false,
  supportsReasoning = true
): void {
  const newModel: ModelObject = {
    id: modelId,
    contextWindow: parseTokensInput(contextWindow),
    reasoning: reasoning || 'None',
    supportsReasoning: typeof supportsReasoning === 'boolean' ? supportsReasoning : true,
    enabled: true
  };
  const settingsForEdit = getSettingsState();
  markProviderModelsCatalogEdited(settingsForEdit?.translateAiProvider);
  currentProviderModels.unshift(newModel);
  if (isActive && modelId) {
    if (settingsForEdit) settingsForEdit.translateAiModel = modelId;
  }
  currentModelsPage = 1;
  currentModelStatusFilter = 'all';
  if (!modelId) {
    // Ensure a newly added blank draft row stays at index 0 rather than getting sorted away
    currentModelsSortCol = null;
    currentModelsSortDir = 'none';
  }
  markModelsTableDirty();
  updateFilterCounts();
  if ((focus || !modelId) && typeof document !== 'undefined') {
    pendingModelsScrollReset = true;
    const container = document.getElementById('mgr-models-tbody');
    if (container) container.scrollTop = 0;
  }
  applyModelsFilterAndRender(0);
  
  if (focus && typeof document !== 'undefined') {
    setTimeout(() => {
      const firstInput = document.querySelector('#mgr-models-tbody .model-id-input') as HTMLInputElement | null;
      if (firstInput) {
        firstInput.focus();
      }
    }, 50);
  }
}

let modelsFetchSeq = 0;

export async function fetchActiveProviderModels(): Promise<void> {
  if (typeof document === 'undefined') return;
  const providerSelect = document.getElementById('opt-translateAiProvider') as HTMLSelectElement | null;
  if (!providerSelect) return;
  const providerName = providerSelect.value;
  
  const settingsState = getSettingsState();
  if (settingsState?.translateAiProvider === providerName && flushPendingModelCatalogChanges()) {
    void saveSettings();
  }
  const providers = readProvidersSafe(settingsState);
  
  let provider = providers.find(p => p.name === providerName);
  if (!provider) return;
  
  const urlEl = document.getElementById('mgr-provider-url') as HTMLInputElement | null;
  const fmtEl = document.getElementById('mgr-provider-format') as HTMLSelectElement | null;
  const keyEl = document.getElementById('mgr-provider-key') as HTMLInputElement | null;

  let baseUrl = urlEl ? urlEl.value.trim() : '';
  let apiFormat = fmtEl ? fmtEl.value : 'Chat completions';
  let apiKey = keyEl ? keyEl.value.trim() : '';
  
  if (!baseUrl) {
    notify(t('toasts.baseUrlRequiredFetch'), "info");
    return;
  }
  
  const btn = document.getElementById('mgr-btn-fetch-models') as HTMLButtonElement | null;
  if (!btn) return;
  if (btn.dataset && btn.dataset.originalHtml === undefined && !modelsFetchActiveProvider) {
    btn.dataset.originalHtml = btn.innerHTML;
  }
  const originalHtml = (btn.dataset && btn.dataset.originalHtml !== undefined) ? btn.dataset.originalHtml : btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = `
    <svg class="btn-action-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="animation: spin 1s linear infinite;">
      <path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67"/>
    </svg>
    <span>${t('common.loading')}</span>
  `;
  
  const fetchSeq = ++modelsFetchSeq;
  modelsFetchActiveProvider = providerName;
  modelsFetchSeqByProvider.set(providerName, fetchSeq);
  const startCatalogEditSeq = modelsCatalogEditSeqByProvider.get(providerName) || 0;

  const resetFetchButtonIfCurrent = () => {
    if (fetchSeq === modelsFetchSeq) {
      modelsFetchActiveProvider = null;
      btn.disabled = false;
      btn.innerHTML = originalHtml;
    }
  };

  const isFetchStaleOrSuperseded = (): boolean => {
    const liveProviderName = (getSettingsState()?.translateAiProvider) || providerSelect?.value || '';
    return (
      modelsFetchSeqByProvider.get(providerName) !== fetchSeq ||
      (modelsCatalogEditSeqByProvider.get(providerName) || 0) !== startCatalogEditSeq ||
      (fetchSeq !== modelsFetchSeq && liveProviderName !== providerName)
    );
  };

  const shouldNotifyForFetchError = (): boolean => {
    const liveProviderName = (getSettingsState()?.translateAiProvider) || providerSelect?.value || '';
    return (
      fetchSeq === modelsFetchSeq ||
      (liveProviderName === providerName &&
        modelsFetchSeqByProvider.get(providerName) === fetchSeq &&
        (modelsCatalogEditSeqByProvider.get(providerName) || 0) === startCatalogEditSeq)
    );
  };

  if (hasPendingProviderGeneralChanges()) {
    try {
      await flushPendingProviderGeneralChanges();
    } catch (_) {}
    if (isFetchStaleOrSuperseded()) {
      resetFetchButtonIfCurrent();
      return;
    }
    const refreshedSettings = getSettingsState();
    const refreshedProvider = readProvidersSafe(refreshedSettings).find(p => p.name === providerName);
    if (!refreshedProvider) {
      resetFetchButtonIfCurrent();
      return;
    }
    provider = refreshedProvider;
    const liveProviderName = refreshedSettings?.translateAiProvider || providerSelect?.value || '';
    if (liveProviderName === providerName) {
      baseUrl = urlEl ? urlEl.value.trim() : (provider.baseUrl || provider.base_url || '');
      apiFormat = fmtEl ? fmtEl.value : (provider.apiFormat || provider.api_format || 'Chat completions');
      apiKey = keyEl ? keyEl.value.trim() : '';
    } else {
      baseUrl = provider.baseUrl || provider.base_url || baseUrl;
      apiFormat = provider.apiFormat || provider.api_format || apiFormat;
      apiKey = provider.apiKey || provider.api_key || '';
      if (apiKey === '__KEYRING__') apiKey = '';
    }
    if ((!apiKey || apiKey === '••••••••••••••••') && !provider.useKeyring && !provider.use_keyring) {
      const storedPlain = provider.apiKey || provider.api_key || '';
      if (storedPlain && storedPlain !== '__KEYRING__') {
        apiKey = storedPlain;
      }
    }
    if (!baseUrl) {
      resetFetchButtonIfCurrent();
      return;
    }
  }

  if (
    (!apiKey || apiKey === '••••••••••••••••') &&
    (provider.useKeyring || provider.use_keyring || provider.apiKey === '__KEYRING__' || provider.api_key === '__KEYRING__')
  ) {
    try {
      apiKey = await invoke('get_keyring_credential', { providerName });
      if (isFetchStaleOrSuperseded()) {
        resetFetchButtonIfCurrent();
        return;
      }
    } catch (e) {
      if (shouldNotifyForFetchError()) {
        notify(t('toasts.keyringLoadError', { error: String(e) }), "error");
      }
      resetFetchButtonIfCurrent();
      return;
    }
  }
  
  try {
    const modelsList = await invoke('fetch_provider_models', { baseUrl, apiKey, apiFormat });
    
    const existingMap = new Map<string, any>();
    if (provider && Array.isArray(provider.models)) {
      provider.models.forEach(pm => {
        if (pm && pm.id) existingMap.set(pm.id, pm);
      });
    }

    const fetchedModels: ModelObject[] = modelsList.map((m: any) => {
      const modelId = String((m && typeof m === 'object') ? m.id : m);
      const modelCtx = (m && typeof m === 'object') ? (m.contextWindow || m.context_window || 200000) : 200000;
      const isReasoning = isReasoningSupportedModel(m);
      const existing = existingMap.get(modelId);

      let reasoning = isReasoning ? 'Medium' : 'None';
      let enabled = true;
      if (existing) {
        if (isReasoning) {
          reasoning = (existing.reasoning && existing.reasoning.toLowerCase() !== 'none')
            ? existing.reasoning
            : 'None';
        } else {
          reasoning = 'None';
        }
        if (typeof existing.enabled === 'boolean') {
          enabled = existing.enabled;
        }
      }
      return normalizeProviderModel(
        (m && typeof m === 'object') ? { ...m, contextWindow: modelCtx } : { id: modelId, contextWindow: modelCtx },
        {
          idOverride: modelId,
          reasoningOverride: reasoning,
          supportsReasoningOverride: isReasoning,
          enabledOverride: enabled,
          fallbackModel: existing
        }
      );
    });

    const liveSettings = getSettingsState();
    const activeProviderName = (liveSettings && liveSettings.translateAiProvider) || '';
    if (
      modelsFetchSeqByProvider.get(providerName) !== fetchSeq ||
      (modelsCatalogEditSeqByProvider.get(providerName) || 0) !== startCatalogEditSeq
    ) {
      return;
    }

    let persistedForTarget = false;
    if (activeProviderName === providerName) {
      currentProviderModels = fetchedModels;
      currentModelsProviderName = providerName;
      const currentActive = liveSettings ? liveSettings.translateAiModel : '';
      if (!currentActive && currentProviderModels.length > 0 && liveSettings) {
        liveSettings.translateAiModel = currentProviderModels[0].id;
      }

      currentModelsPage = 1;
      currentModelsSortCol = null;
      currentModelsSortDir = 'none';
      markModelsTableDirty();
      updateFilterCounts();
      await saveActiveProviderModels(true, false, providerName);
      persistedForTarget = true;
    } else if (liveSettings) {
      // User switched providers mid-fetch: persist models onto the target provider
      // without clobbering the newly selected provider's active state or UI table.
      const latestProviders = readProvidersSafe(liveSettings);
      const targetIdx = latestProviders.findIndex(p => p.name === providerName);
      if (targetIdx !== -1) {
        latestProviders[targetIdx] = {
          ...latestProviders[targetIdx],
          models: normalizeProviderModelsList(fetchedModels)
        };
        writeProviders(liveSettings, latestProviders);
        await saveSettings(true);
        persistedForTarget = true;
      }
    }
    if (persistedForTarget) {
      notify(t('toasts.modelsFetchedSuccess', { count: modelsList.length }), "success");
    }
  } catch (e) {
    if (shouldNotifyForFetchError()) {
      notify(t('toasts.modelsFetchError', { error: String(e) }), "error");
    }
  } finally {
    resetFetchButtonIfCurrent();
  }
}

export async function saveActiveProviderModels(
  keepCurrentTab = false,
  skipTableRender = false,
  targetProviderName: string | null = null
): Promise<void> {
  const settingsState = getSettingsState();
  const providerName = targetProviderName || (settingsState ? settingsState.translateAiProvider : '');
  const providers = readProvidersSafe(settingsState);
  
  const providerIdx = providers.findIndex(p => p.name === providerName);
  if (providerIdx === -1) return;
  
  const provider = providers[providerIdx];
  const validModels = normalizeProviderModelsList(currentProviderModels);

  const isCurrentActiveProvider = providerName === (settingsState ? settingsState.translateAiProvider : '');
  if (isCurrentActiveProvider) {
    currentProviderModels = dedupeLiveModels(currentProviderModels);
  }

  provider.models = validModels;
  providers[providerIdx] = provider;
  writeProviders(settingsState, providers);

  if (isCurrentActiveProvider && settingsState) {
    const selectDOM = typeof document !== 'undefined'
      ? (document.getElementById('opt-translateAiModel') as HTMLSelectElement | null)
      : null;
    syncProviderModelDropdownOptions(selectDOM, validModels, settingsState);
  }
  
  await saveSettings();
  if (isCurrentActiveProvider) {
    triggerUpdateTranscribeUI();
    if (window.translationStudioController) {
      window.translationStudioController.refreshModelOptions();
    }
    if (!skipTableRender) {
      markModelsTableDirty();
      applyModelsFilterAndRender(0);
    } else {
      markModelsTableDirty(false);
    }
  }
}

export function filterModelsTable(delay = 150): void {
  currentModelsPage = 1;
  pendingModelsScrollReset = true;
  markModelsTableDirty();
  applyModelsFilterAndRender(delay);
}

export function filterModelsStatus(status: string, delay = 0): void {
  currentModelStatusFilter = status;
  pendingModelsScrollReset = true;
  markModelsTableDirty();
  
  if (typeof document !== 'undefined') {
    const pillsContainer = document.getElementById('models-filter-pills') || document.querySelector('.models-filter-pills');
    if (pillsContainer) {
      pillsContainer.querySelectorAll('.btn-filter').forEach(btn => {
        const hBtn = btn as HTMLElement;
        if (hBtn.dataset.filter === status || hBtn.id === `filter-models-${status}`) {
          hBtn.classList.add('active');
        } else {
          hBtn.classList.remove('active');
        }
      });
    }
    
    const container = document.getElementById('mgr-models-tbody');
    if (container) {
      container.scrollTop = 0;
    }
  }
  
  currentModelsPage = 1;
  applyModelsFilterAndRender(delay);
}

// ----------------- Add Provider Modal -----------------
export function openAddProviderModal(): void {
  if (typeof document === 'undefined') return;
  if (providerModalCloseTimer !== null) {
    clearTimeout(providerModalCloseTimer);
    providerModalCloseTimer = null;
  }
  if (_providerModalTrap) {
    _providerModalTrap.release();
    _providerModalTrap = null;
  }
  const nameEl = document.getElementById('provider-name') as HTMLInputElement | null;
  const fmtEl = document.getElementById('provider-format') as HTMLSelectElement | null;
  const urlEl = document.getElementById('provider-url') as HTMLInputElement | null;
  const keyEl = document.getElementById('provider-key') as HTMLInputElement | null;
  const keyringEl = document.getElementById('provider-use-keyring') as HTMLInputElement | null;

  if (nameEl) nameEl.value = '';
  if (fmtEl) {
    fmtEl.value = 'Chat completions';
    const win = getGlobal();
    const fmtCs = win?.customSelectsMap?.get?.('provider-format') || customSelectsMap.get('provider-format');
    if (fmtCs && typeof fmtCs.syncSelectedValue === 'function') {
      fmtCs.syncSelectedValue(true);
    }
  }
  if (urlEl) urlEl.value = '';
  if (keyEl) {
    keyEl.value = '';
    const keyToggleBtn = keyEl.nextElementSibling as HTMLElement | null;
    setPasswordFieldMasked(keyEl, keyToggleBtn);
  }
  if (keyringEl) keyringEl.checked = true;
  
  const modal = document.getElementById('translation-provider-modal');
  if (!modal) return;
  modal.style.display = 'flex';
  setTimeout(() => modal.classList.add('show'), 10);

  _providerModalTrap = _trapModalFocus(modal, closeProviderModal);

  requestAnimationFrame(() => {
    if (nameEl) nameEl.focus();
  });
}

export function closeProviderModal(): void {
  if (_providerModalTrap) {
    _providerModalTrap.release();
    _providerModalTrap = null;
  }
  if (providerModalCloseTimer !== null) {
    clearTimeout(providerModalCloseTimer);
    providerModalCloseTimer = null;
  }
  if (typeof document !== 'undefined') {
    const modal = document.getElementById('translation-provider-modal');
    if (modal) {
      modal.classList.remove('show');
      providerModalCloseTimer = setTimeout(() => {
        providerModalCloseTimer = null;
        if (!modal.classList.contains('show')) {
          modal.style.display = 'none';
        }
      }, 300);
    }
  }
}

export async function saveProviderConfig(): Promise<void> {
  if (typeof document === 'undefined' || isSavingProviderConfig) return;
  const nameEl = document.getElementById('provider-name') as HTMLInputElement | null;
  const urlEl = document.getElementById('provider-url') as HTMLInputElement | null;
  const fmtEl = document.getElementById('provider-format') as HTMLSelectElement | null;
  const keyEl = document.getElementById('provider-key') as HTMLInputElement | null;
  const keyringEl = document.getElementById('provider-use-keyring') as HTMLInputElement | null;
  const saveBtn = document.getElementById('provider-modal-save-btn') as HTMLButtonElement | null;

  const name = nameEl ? nameEl.value.trim() : '';
  const baseUrl = urlEl ? urlEl.value.trim() : '';
  const apiFormat = fmtEl ? fmtEl.value : 'Chat completions';
  const key = keyEl ? keyEl.value.trim() : '';
  const preferKeyring = keyringEl ? keyringEl.checked : true;
  
  if (!name || !baseUrl) {
    notify(t('toasts.nameAndUrlRequired'), "info");
    return;
  }

  const settingsState = getSettingsState();
  const initialProviders = readProvidersSafe(settingsState);
  
  if (initialProviders.some(p => p.name === name)) {
    notify(t('toasts.providerNameExists', { name }), "error");
    return;
  }

  isSavingProviderConfig = true;
  if (saveBtn) saveBtn.disabled = true;

  try {
    let keyToSave = key;
    let useKeyring = false;
    
    if (key && preferKeyring) {
      try {
        await invoke('store_keyring_credential', { providerName: name, key });
        keyToSave = '__KEYRING__';
        useKeyring = true;
      } catch (e) {
        console.warn("Failed to store API Key in system keyring:", e);
        keyToSave = key;
        useKeyring = false;
      }
    }

    const latestProviders = readProvidersSafe(settingsState);
    if (latestProviders.some(p => p.name === name)) {
      notify(t('toasts.providerNameExists', { name }), "error");
      return;
    }
    
    const providerData: ProviderConfig = {
      name,
      baseUrl: baseUrl,
      apiKey: keyToSave,
      apiFormat: apiFormat,
      useKeyring: useKeyring,
      models: [],
      customPrompt: ""
    };
    
    latestProviders.push(providerData);
    if (settingsState) {
      writeProviders(settingsState, latestProviders);
      settingsState.translateAiProvider = name;
    }
    
    await saveSettings(true);
    populateProvidersDropdown();
    onProviderChanged('general');
    closeProviderModal();
    
    notify(t('toasts.providerAddedSuccess'), "success");
  } finally {
    isSavingProviderConfig = false;
    if (saveBtn) saveBtn.disabled = false;
  }
}

// ----------------- Batch Error Dialog (Delegated to appModal) -----------------
export { showBatchErrorDialog };

// ----------------- Event Listeners Setup -----------------
export function setupTranslationEventListeners(): void {
  if (typeof document === 'undefined') return;
  const urlInput = document.getElementById('mgr-provider-url');
  const formatSelect = document.getElementById('mgr-provider-format');
  const keyInput = document.getElementById('mgr-provider-key');
  const promptTextarea = document.getElementById('mgr-provider-prompt') as HTMLTextAreaElement | null;
  const keyringChk = document.getElementById('mgr-provider-use-keyring');
  
  const markDirty = () => {
    hasDirtyProviderGeneral = true;
    ++providerGeneralMutationSeq;
    const win = getGlobal();
    if (typeof win.markSettingsDirty === 'function') {
      win.markSettingsDirty();
    }
  };

  const triggerAutoSave = () => {
    void saveActiveProviderGeneral(true);
  };

  const triggerDiscreteAutoSave = () => {
    ++providerGeneralMutationSeq;
    triggerAutoSave();
  };
  
  if (urlInput) {
    urlInput.addEventListener('input', markDirty);
    urlInput.addEventListener('change', triggerAutoSave);
  }
  if (formatSelect) formatSelect.addEventListener('change', triggerDiscreteAutoSave);
  if (keyInput) {
    keyInput.addEventListener('input', () => {
      keyInput.dataset.isKeyring = 'false';
      delete keyInput.dataset.keyringError;
      keyInput.removeAttribute('title');
      markDirty();
    });
    keyInput.addEventListener('change', triggerAutoSave);
  }
  if (keyringChk) {
    keyringChk.addEventListener('change', () => {
      ++providerKeyringMutationSeq;
      triggerDiscreteAutoSave();
    });
  }
  if (promptTextarea) {
    applyDynamicDir(promptTextarea);
    promptTextarea.addEventListener('input', () => {
      applyDynamicDir(promptTextarea);
      markDirty();
    });
    promptTextarea.addEventListener('change', triggerAutoSave);
  }

  const addCustomModelBtn = document.getElementById('mgr-btn-add-custom-model');
  if (addCustomModelBtn) {
    addCustomModelBtn.addEventListener('click', () => {
      const searchInput = document.getElementById('mgr-models-search') as HTMLInputElement | null;
      if (searchInput && searchInput.value) {
        clearModelsSearch();
      }
      addManualModelRow("", 200000, "None", false, true);
    });
  }
}

// ----------------- Test Connection Modal -----------------
export function handleTestModalBackdropClick(event: any): void {
  if (event.target && event.target.id === 'translation-test-modal') {
    abortAndCloseTestModal();
  }
}

function releaseTestModalTrap(): void {
  if (_testModalTrap) {
    _testModalTrap.release();
    _testModalTrap = null;
  }
}

export async function abortAndCloseTestModal(): Promise<void> {
  releaseTestModalTrap();
  if (isPreviewTesting) {
    isPreviewTesting = false;
    previewTestId++;
    try {
      await invoke('cancel_preview_translate');
    } catch (e) {
      console.warn("Failed to cancel preview translate backend:", e);
    }
    if (typeof document !== 'undefined') {
      const testBtn = document.getElementById('mgr-btn-test-connection') as HTMLButtonElement | null;
      if (testBtn) {
        testBtn.disabled = false;
        testBtn.textContent = testBtn.dataset.originalText || t('settings.testConnBtn') || 'Test Connection';
      }
    }
    notify(t('toasts.testCancelled'), "info");
  }
  if (typeof document !== 'undefined') {
    const modal = document.getElementById('translation-test-modal');
    if (modal) {
      modal.classList.remove('show');
      setTimeout(() => {
        if (!modal.classList.contains('show')) {
          modal.style.display = 'none';
        }
      }, 300);
    }
  }
}

export function closeTestModal(): void {
  if (isPreviewTesting) {
    abortAndCloseTestModal();
    return;
  }
  releaseTestModalTrap();
  if (typeof document !== 'undefined') {
    const modal = document.getElementById('translation-test-modal');
    if (modal) {
      modal.classList.remove('show');
      setTimeout(() => {
        if (!modal.classList.contains('show')) {
          modal.style.display = 'none';
        }
      }, 300);
    }
    const testBtn = document.getElementById('mgr-btn-test-connection') as HTMLButtonElement | null;
    if (testBtn && !isPreviewTesting) {
      testBtn.disabled = false;
      testBtn.textContent = testBtn.dataset.originalText || t('settings.testConnBtn') || 'Test Connection';
    }
  }
}

function renderPreviewTranslationResult(resultEl: HTMLElement | null, response: any): void {
  if (!resultEl) return;
  resultEl.innerHTML = '';

  const currentLang = getLanguage();
  const uiIsRtl = isRtlLanguage(currentLang);

  if (Array.isArray(response) && response.length > 0) {
    const container = document.createElement('div');
    container.className = 'test-preview-container';

    const origLabelText = t('modals.previewOriginal') || 'Original';
    const transLabelText = t('modals.previewTranslated') || 'Translated';
    const notTransText = t('modals.previewNotTranslated') || 'not translated';

    response.forEach((item: any) => {
      const entryEl = document.createElement('div');
      entryEl.className = 'test-preview-entry';

      const origField = document.createElement('div');
      origField.className = 'test-preview-field';

      const origLabel = document.createElement('div');
      origLabel.className = 'test-preview-label original';
      origLabel.setAttribute('dir', uiIsRtl ? 'rtl' : 'ltr');
      const localizedIndex = formatLocalizedNumber(item.index, currentLang, 0) || item.index;
      origLabel.textContent = `${origLabelText} (${localizedIndex}):`;

      const origText = document.createElement('div');
      origText.className = 'test-preview-text';
      const origDir = firstStrongDirection(item.original) || (uiIsRtl ? 'rtl' : 'ltr');
      origText.setAttribute('dir', origDir);
      origText.textContent = item.original;

      origField.appendChild(origLabel);
      origField.appendChild(origText);
      entryEl.appendChild(origField);

      const transField = document.createElement('div');
      transField.className = 'test-preview-field';

      const transLabel = document.createElement('div');
      transLabel.className = 'test-preview-label translated';
      transLabel.setAttribute('dir', uiIsRtl ? 'rtl' : 'ltr');
      transLabel.textContent = `${transLabelText}:`;

      if (item.is_fallback) {
        const fallbackBadge = document.createElement('span');
        fallbackBadge.className = 'test-preview-badge-fallback';
        fallbackBadge.textContent = `(${notTransText})`;
        transLabel.appendChild(fallbackBadge);
      }

      const transText = document.createElement('div');
      transText.className = 'test-preview-text';
      const transDir = firstStrongDirection(item.translated) || (uiIsRtl ? 'rtl' : 'ltr');
      transText.setAttribute('dir', transDir);
      transText.textContent = item.translated;

      transField.appendChild(transLabel);
      transField.appendChild(transText);
      entryEl.appendChild(transField);

      container.appendChild(entryEl);
    });

    resultEl.appendChild(container);
  } else if (typeof response === 'string') {
    const textEl = document.createElement('div');
    textEl.className = 'test-preview-text';
    const dir = firstStrongDirection(response) || (uiIsRtl ? 'rtl' : 'ltr');
    textEl.setAttribute('dir', dir);
    textEl.textContent = response;
    resultEl.appendChild(textEl);
  } else {
    resultEl.textContent = JSON.stringify(response, null, 2);
  }
}

export async function testTranslationConnection(): Promise<void> {
  if (typeof document === 'undefined') return;
  const providerSelect = document.getElementById('opt-translateAiProvider') as HTMLSelectElement | null;
  if (!providerSelect) return;
  const providerName = providerSelect.value;
  if (!providerName) {
    notify(t('toasts.noProviderToTest'), "info");
    return;
  }
  
  const testBtn = document.getElementById('mgr-btn-test-connection') as HTMLButtonElement | null;
  if (!testBtn) return;
  const originalText = t('settings.testConnBtn') || testBtn.textContent || 'Test Connection';
  testBtn.dataset.originalText = originalText;
  testBtn.disabled = true;
  testBtn.textContent = t('modals.testingBtn');
  
  let savedOk = false;
  try {
    savedOk = await saveActiveProviderGeneral(true);
  } catch (e) {
    console.warn("Failed to silently save provider configuration before test:", e);
  }
  if (!savedOk) {
    const urlEl = document.getElementById('mgr-provider-url') as HTMLInputElement | null;
    if (!urlEl || !urlEl.value.trim()) {
      notify(t('toasts.baseUrlRequired'), "info");
    }
    testBtn.disabled = false;
    testBtn.textContent = originalText;
    return;
  }

  const settingsState = getSettingsState();
  if (settingsState) {
    settingsState.translateAiProvider = providerName;
  }

  const providers = readProvidersSafe(settingsState);
  const p = providers.find(item => item.name === providerName);
  const models = (p && Array.isArray(p.models)) ? p.models : [];
  if (settingsState) {
    const modelBelongsToProvider = models.some(m => isModelIdMatch(m.id, settingsState.translateAiModel));
    if (!modelBelongsToProvider && models.length > 0) {
      const enabledModel = models.find(m => m.enabled !== false) || models[0];
      if (enabledModel) {
        settingsState.translateAiModel = enabledModel.id;
      }
    }
  }
  
  const testSrt = `1\n00:00:01,000 --> 00:00:05,000\nHello, this is a test of the AI translation system connection.`;
  
  const testModal = document.getElementById('translation-test-modal') as HTMLElement | null;
  const statusEl = document.getElementById('test-modal-status') as HTMLElement | null;
  const resultEl = document.getElementById('test-modal-result') as HTMLElement | null;
  const cancelBtn = document.getElementById('test-modal-cancel-btn') as HTMLElement | null;
  const okBtn = document.getElementById('test-modal-ok-btn') as HTMLElement | null;
  
  if (!testModal || !statusEl || !resultEl) {
    testBtn.disabled = false;
    testBtn.textContent = originalText;
    return;
  }

  statusEl.textContent = t('modals.testingConnection');
  statusEl.style.color = 'var(--color-cyan)';
  resultEl.innerHTML = '';
  const waitingEl = document.createElement('div');
  waitingEl.className = 'test-preview-waiting';
  waitingEl.setAttribute('dir', isRtlLanguage(getLanguage()) ? 'rtl' : 'ltr');
  waitingEl.textContent = t('modals.waitingApiResponse');
  resultEl.appendChild(waitingEl);
  
  if (cancelBtn) cancelBtn.style.display = 'inline-flex';
  if (okBtn) okBtn.style.display = 'none';

  releaseTestModalTrap();
  testModal.style.display = 'flex';
  setTimeout(() => testModal.classList.add('show'), 10);
  _testModalTrap = _trapModalFocus(testModal, abortAndCloseTestModal);
  if (cancelBtn) {
    requestAnimationFrame(() => cancelBtn.focus());
  }

  isPreviewTesting = true;
  const currentTestId = ++previewTestId;

  let timerId: any = null;
  const timeoutPromise = new Promise((_, reject) => {
    timerId = setTimeout(() => {
      invoke('cancel_preview_translate').catch(() => {});
      reject(new Error(t('modals.connectionTimeoutDesc', { seconds: 25 })));
    }, 26000);
  });

  try {
    const invokePromise = invoke('preview_translate_first_lines', {
      settings: settingsState,
      fileContent: testSrt
    });

    const response = await Promise.race([invokePromise, timeoutPromise]);
    if (timerId) clearTimeout(timerId);
    
    if (currentTestId !== previewTestId || !isPreviewTesting) return;

    statusEl.textContent = t('modals.connectionSuccess');
    statusEl.style.color = 'var(--color-green)';
    renderPreviewTranslationResult(resultEl, response);
  } catch (err: any) {
    if (timerId) clearTimeout(timerId);
    if (currentTestId !== previewTestId || !isPreviewTesting) return;

    const errStr = typeof err === 'string' ? err : (err && err.message ? err.message : String(err));
    const isTimeout = errStr.toLowerCase().includes('timeout') || errStr.toLowerCase().includes('timed out') || errStr.includes('تایم‌اوت');
    statusEl.textContent = isTimeout ? (t('modals.connectionTimeout') || t('modals.connectionFailed')) : t('modals.connectionFailed');
    statusEl.style.color = 'var(--color-red)';
    resultEl.innerHTML = '';
    const errDiv = document.createElement('div');
    errDiv.className = 'test-preview-error';
    errDiv.setAttribute('dir', firstStrongDirection(errStr) || (isRtlLanguage(getLanguage()) ? 'rtl' : 'ltr'));
    errDiv.textContent = errStr;
    resultEl.appendChild(errDiv);
  } finally {
    if (timerId) clearTimeout(timerId);
    if (currentTestId === previewTestId) {
      isPreviewTesting = false;
      testBtn.disabled = false;
      testBtn.textContent = originalText;
      if (cancelBtn) cancelBtn.style.display = 'none';
      if (okBtn) {
        okBtn.style.display = 'inline-flex';
        okBtn.focus();
      }
    }
  }
}

export function toggleTranslationSubSettingsVisibility(): void {
  // Deprecated: UI visibility is permanently decoupled from the auto-translate after transcription toggle.
}

// ----------------- Synchronize Global Window Bindings -----------------
export function syncTranslationProvidersWindowBindings(): void {
  if (typeof window === 'undefined') return;

  window.populateProvidersDropdown = populateProvidersDropdown;
  window.renderProvidersGrid = renderProvidersGrid;
  window.onProviderChanged = onProviderChanged;
  window.togglePasswordVisibility = togglePasswordVisibility;
  window.switchProviderTab = switchProviderTab;
  window.saveActiveProviderGeneral = saveActiveProviderGeneral;
  window.deleteProviderByName = deleteProviderByName;
  window.deleteActiveProvider = deleteActiveProvider;
  window.toEnglishDigits = toEnglishDigits;
  window.formatTokensShort = formatTokensShort;
  window.parseTokensInput = parseTokensInput;
  window.formatNumberForLang = formatNumberForLang;
  window.isReasoningSupportedModel = isReasoningSupportedModel;
  window.changeModelsPageSize = changeModelsPageSize;
  window.updateFilterCounts = updateFilterCounts;
  window.updateFilterCountsFromDOM = updateFilterCounts;
  window.clearModelsSearch = clearModelsSearch;
  window.renderModelsRegistryTable = renderModelsRegistryTable;
  window.updateActiveModelBannerUI = updateActiveModelBannerUI;
  window.syncActiveModelSelectionUI = syncActiveModelSelectionUI;
  window.syncTranslationSettingsViewIfVisible = syncTranslationSettingsViewIfVisible;
  window.setActiveModelFromTable = setActiveModelFromTable;
  window.toggleSortModels = toggleSortModels;
  window.changeModelsPage = changeModelsPage;
  window.applyModelsFilterAndRender = applyModelsFilterAndRender;
  window.addManualModelRow = addManualModelRow;
  window.fetchActiveProviderModels = fetchActiveProviderModels;
  window.saveActiveProviderModels = saveActiveProviderModels;
  window.filterModelsTable = filterModelsTable;
  window.filterModelsStatus = filterModelsStatus;
  window.openAddProviderModal = openAddProviderModal;
  window.closeProviderModal = closeProviderModal;
  window.saveProviderConfig = saveProviderConfig;
  window.showBatchErrorDialog = showBatchErrorDialog;
  window.setupTranslationEventListeners = setupTranslationEventListeners;
  window.handleTestModalBackdropClick = handleTestModalBackdropClick;
  window.abortAndCloseTestModal = abortAndCloseTestModal;
  window.closeTestModal = closeTestModal;
  window.testTranslationConnection = testTranslationConnection;
  window.toggleTranslationSubSettingsVisibility = toggleTranslationSubSettingsVisibility;
  window.syncProviderModelsFromSettings = syncProviderModelsFromSettings;
  window.flushPendingModelCatalogChanges = flushPendingModelCatalogChanges;
  window.closeSharedReasoningMenu = () => closeSharedReasoningMenu(false);
  (window as any).flushPendingProviderGeneralChanges = flushPendingProviderGeneralChanges;
  (window as any).hasPendingProviderGeneralChanges = hasPendingProviderGeneralChanges;

  try {
    Object.defineProperty(window, 'currentProviderModels', {
      get: () => currentProviderModels,
      set: (val: any) => { currentProviderModels = Array.isArray(val) ? val : []; },
      configurable: true,
      enumerable: true
    });
  } catch (_) {
    (window as any).currentProviderModels = currentProviderModels;
  }
}

if (typeof window !== 'undefined') {
  syncTranslationProvidersWindowBindings();
}

export const translationProviders = {
  getModels: () => currentProviderModels,
  setModels: (models: ModelObject[]) => { currentProviderModels = Array.isArray(models) ? models : []; },
  getPage: () => currentModelsPage,
  setPage: (p: number) => { currentModelsPage = p; },
  getPageSize: () => currentModelsPageSize,
  setPageSize: (s: number | 'all') => { currentModelsPageSize = s; },
  getStatusFilter: () => currentModelStatusFilter,
  setStatusFilter: (f: string) => { currentModelStatusFilter = f; },
  getSortCol: () => currentModelsSortCol,
  getSortDir: () => currentModelsSortDir,
  populateDropdown: populateProvidersDropdown,
  renderGrid: renderProvidersGrid,
  onChanged: onProviderChanged,
  switchTab: switchProviderTab,
  saveGeneral: saveActiveProviderGeneral,
  hasPendingGeneralChanges: hasPendingProviderGeneralChanges,
  flushPendingProviderGeneralChanges,
  deleteByName: deleteProviderByName,
  deleteActive: deleteActiveProvider,
  renderModelsTable: renderModelsRegistryTable,
  fetchModels: fetchActiveProviderModels,
  saveModels: saveActiveProviderModels,
  setActiveModel: setActiveModelFromTable,
  testConnection: testTranslationConnection,
  setupEventListeners: setupTranslationEventListeners,
  syncModelsFromSettings: syncProviderModelsFromSettings,
  syncActiveModelSelectionUI,
  syncTranslationSettingsViewIfVisible,
  flushPendingModelCatalogChanges,
  syncWindowBindings: syncTranslationProvidersWindowBindings
};
