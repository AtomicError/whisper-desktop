import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import {
  translationProviders,
  toEnglishDigits,
  formatTokensShort,
  parseTokensInput,
  formatNumberForLang,
  isReasoningSupportedModel,
  formatLocalizedNumber,
  POPULAR_PROVIDER_FILTERS,
  openAddProviderModal,
  saveProviderConfig,
  onProviderChanged,
  switchProviderTab,
  saveActiveProviderGeneral,
  togglePasswordVisibility,
  createModelRowElement,
  setActiveModelFromTable,
  fetchActiveProviderModels,
  deleteProviderByName,
  renderProvidersGrid,
  renderModelsRegistryTable,
  applyModelsFilterAndRender,
  saveActiveProviderModels,
  testTranslationConnection,
  closeProviderModal,
  setupTranslationEventListeners,
  hasPendingProviderGeneralChanges,
  flushPendingProviderGeneralChanges,
  syncProviderModelsFromSettings,
  syncTranslationSettingsViewIfVisible,
  syncActiveModelSelectionUI,
  addManualModelRow,
  changeModelsPage,
  changeModelsPageSize,
  toggleSortModels,
  filterModelsTable,
  type ModelObject
} from './translationProviders';
import { setSettingsState, getSettingsState } from './settingsManager';

describe('translationProviders module', () => {
  beforeEach(() => {
    translationProviders.setModels([]);
    translationProviders.setPage(1);
    translationProviders.setPageSize(20);
    translationProviders.setStatusFilter('all');
  });

  describe('toEnglishDigits conversion', () => {
    it('converts Persian digits to English ASCII digits', () => {
      expect(toEnglishDigits('۰۱۲۳۴۵۶۷۸۹')).toBe('0123456789');
      expect(toEnglishDigits('مدل ۱۲۸k')).toBe('مدل 128k');
    });

    it('converts Arabic digits to English ASCII digits', () => {
      expect(toEnglishDigits('٠١٢٣٤٥٦٧٨٩')).toBe('0123456789');
    });

    it('returns empty string or non-string inputs safely', () => {
      expect(toEnglishDigits('')).toBe('');
      expect(toEnglishDigits(null)).toBe('');
      expect(toEnglishDigits(undefined)).toBe('');
      expect(toEnglishDigits(12345)).toBe('12345');
    });
  });

  describe('formatTokensShort formatting', () => {
    it('formats exact standard model context presets', () => {
      expect(formatTokensShort(2000000)).toBe('2M');
      expect(formatTokensShort(2097152)).toBe('2M');
      expect(formatTokensShort(1000000)).toBe('1M');
      expect(formatTokensShort(1048576)).toBe('1M');
      expect(formatTokensShort(512000)).toBe('512K');
      expect(formatTokensShort(524288)).toBe('512K');
      expect(formatTokensShort(256000)).toBe('256K');
      expect(formatTokensShort(128000)).toBe('128K');
      expect(formatTokensShort(64000)).toBe('64K');
      expect(formatTokensShort(32000)).toBe('32K');
      expect(formatTokensShort(16000)).toBe('16K');
      expect(formatTokensShort(8000)).toBe('8K');
      expect(formatTokensShort(4000)).toBe('4K');
    });

    it('formats arbitrary large numbers with M or K suffixes', () => {
      expect(formatTokensShort(1500000)).toBe('1.5M');
      expect(formatTokensShort(50000)).toBe('50K');
      expect(formatTokensShort(500)).toBe('500');
    });

    it('returns 0 for non-positive or invalid token numbers', () => {
      expect(formatTokensShort(0)).toBe('0');
      expect(formatTokensShort(-100)).toBe('0');
      expect(formatTokensShort(NaN)).toBe('0');
      expect(formatTokensShort('invalid')).toBe('0');
    });
  });

  describe('parseTokensInput parsing', () => {
    it('parses numeric values directly', () => {
      expect(parseTokensInput(128000)).toBe(128000);
      expect(parseTokensInput(0)).toBe(200000);
      expect(parseTokensInput(-5)).toBe(200000);
    });

    it('parses strings with M/Million suffix and Persian numerals', () => {
      expect(parseTokensInput('1M')).toBe(1000000);
      expect(parseTokensInput('1.5m')).toBe(1500000);
      expect(parseTokensInput('2 MILLION')).toBe(2000000);
      expect(parseTokensInput('۱M')).toBe(1000000);
    });

    it('parses strings with K/Thousand suffix and comma formatting', () => {
      expect(parseTokensInput('128K')).toBe(128000);
      expect(parseTokensInput('200k tokens')).toBe(200000);
      expect(parseTokensInput('128,000')).toBe(128000);
      expect(parseTokensInput('۶۴k')).toBe(64000);
    });

    it('falls back safely to 200,000 for invalid inputs', () => {
      expect(parseTokensInput('')).toBe(200000);
      expect(parseTokensInput('abc')).toBe(200000);
      expect(parseTokensInput(null)).toBe(200000);
    });
  });

  describe('formatNumberForLang localization', () => {
    it('formats digits according to active language', () => {
      const origGetLang = (globalThis as any).getLanguage;
      try {
        (globalThis as any).getLanguage = () => 'fa';
        expect(formatNumberForLang(123)).toBe('۱۲۳');

        (globalThis as any).getLanguage = () => 'ar';
        expect(formatNumberForLang(123)).toBe('١٢٣');

        (globalThis as any).getLanguage = () => 'en';
        expect(formatNumberForLang(123)).toBe('123');
      } finally {
        (globalThis as any).getLanguage = origGetLang;
      }
    });

    it('returns empty string for null or undefined', () => {
      expect(formatNumberForLang(null)).toBe('');
      expect(formatNumberForLang(undefined)).toBe('');
    });
  });

  describe('isReasoningSupportedModel detection', () => {
    it('detects reasoning support from boolean property', () => {
      expect(isReasoningSupportedModel({ id: 'm1', supportsReasoning: true })).toBe(true);
      expect(isReasoningSupportedModel({ id: 'm2', supportsReasoning: false })).toBe(false);
      expect(isReasoningSupportedModel({ id: 'm3', supports_reasoning: true })).toBe(true);
    });

    it('falls back to reasoning string if boolean is absent', () => {
      expect(isReasoningSupportedModel({ id: 'm1', reasoning: 'Medium' })).toBe(true);
      expect(isReasoningSupportedModel({ id: 'm2', reasoning: 'none' })).toBe(false);
      expect(isReasoningSupportedModel({ id: 'm3', reasoning: '' })).toBe(false);
    });

    it('returns false for falsy or unsupported models', () => {
      expect(isReasoningSupportedModel(null)).toBe(false);
      expect(isReasoningSupportedModel(undefined)).toBe(false);
    });
  });

  describe('POPULAR_PROVIDER_FILTERS tests', () => {
    it('matches known provider model IDs accurately', () => {
      const openai = POPULAR_PROVIDER_FILTERS.find(f => f.id === 'openai');
      expect(openai?.test('gpt-4o')).toBe(true);
      expect(openai?.test('o1-mini')).toBe(true);
      expect(openai?.test('o3-mini')).toBe(true);
      expect(openai?.test('claude-3-opus')).toBe(false);

      const anthropic = POPULAR_PROVIDER_FILTERS.find(f => f.id === 'anthropic');
      expect(anthropic?.test('claude-3-5-sonnet')).toBe(true);

      const google = POPULAR_PROVIDER_FILTERS.find(f => f.id === 'google');
      expect(google?.test('gemini-2.0-flash')).toBe(true);

      const deepseek = POPULAR_PROVIDER_FILTERS.find(f => f.id === 'deepseek');
      expect(deepseek?.test('deepseek-r1')).toBe(true);
    });
  });

  describe('formatLocalizedNumber utility', () => {
    it('formats localized numbers across locales and fraction digits', () => {
      expect(formatLocalizedNumber(1250.5, 'en', 1)).toBe('1,250.5');
      expect(formatLocalizedNumber(10, 'en', 0)).toBe('10');
      expect(formatLocalizedNumber(null)).toBe('');
      expect(formatLocalizedNumber(NaN)).toBe('');
    });
  });

  describe('translationProviders controller state management', () => {
    it('manages in-memory models and pagination state cleanly', () => {
      const models: ModelObject[] = [
        { id: 'gpt-4o', contextWindow: 128000, reasoning: 'None', enabled: true },
        { id: 'claude-3.5-sonnet', contextWindow: 200000, reasoning: 'None', enabled: true }
      ];

      translationProviders.setModels(models);
      expect(translationProviders.getModels()).toHaveLength(2);
      expect(translationProviders.getModels()[0].id).toBe('gpt-4o');

      translationProviders.setPage(3);
      expect(translationProviders.getPage()).toBe(3);

      translationProviders.setPageSize(50);
      expect(translationProviders.getPageSize()).toBe(50);

      translationProviders.setStatusFilter('reasoning');
      expect(translationProviders.getStatusFilter()).toBe('reasoning');
    });

    it('synchronizes window.currentProviderModels getter and setter for backward compatibility', () => {
      const models: ModelObject[] = [
        { id: 'deepseek-chat', contextWindow: 64000, reasoning: 'None', enabled: true }
      ];

      translationProviders.setModels(models);
      expect((window as any).currentProviderModels).toEqual(models);

      (window as any).currentProviderModels = [{ id: 'gemini-2.0-flash', contextWindow: 1048576 }];
      expect(translationProviders.getModels()).toHaveLength(1);
      expect(translationProviders.getModels()[0].id).toBe('gemini-2.0-flash');
    });
  });

  describe('Provider & Models audit bug regressions', () => {
    let prevDoc: any;
    let prevTauri: any;
    let prevNotify: any;
    let prevRaf: any;
    let registry: Map<string, any>;

    const makeEl = (tag: string, id = ''): any => {
      const el: any = {
        tagName: tag.toUpperCase(),
        id,
        className: '',
        value: '',
        checked: false,
        disabled: false,
        type: 'text',
        placeholder: '',
        textContent: '',
        _innerHTML: '',
        dataset: {} as Record<string, string>,
        style: {} as Record<string, string>,
        children: [] as any[],
        options: [] as any[],
        listeners: {} as Record<string, ((e: any) => void)[]>,
        nextElementSibling: null as any,
        classList: {
          add(cls: string) {
            const set = new Set((el.className || '').split(/\s+/).filter(Boolean));
            set.add(cls);
            el.className = Array.from(set).join(' ');
          },
          remove(cls: string) {
            const set = new Set((el.className || '').split(/\s+/).filter(Boolean));
            set.delete(cls);
            el.className = Array.from(set).join(' ');
          },
          contains(cls: string) {
            return (el.className || '').split(/\s+/).filter(Boolean).includes(cls);
          }
        },
        setAttribute(k: string, v: string) {
          el[`_attr_${k}`] = v;
        },
        getAttribute(k: string) {
          return el[`_attr_${k}`] ?? null;
        },
        removeAttribute(k: string) {
          delete el[`_attr_${k}`];
          if (k === 'title') el.title = '';
        },
        appendChild(child: any) {
          el.children.push(child);
          if (el.tagName === 'SELECT' && child.tagName === 'OPTION') el.options.push(child);
          return child;
        },
        addEventListener(type: string, fn: (e: any) => void) {
          el.listeners[type] = el.listeners[type] || [];
          el.listeners[type].push(fn);
        },
        removeEventListener(type: string, fn: (e: any) => void) {
          el.listeners[type] = (el.listeners[type] || []).filter((f: any) => f !== fn);
        },
        dispatchClick(targetOverride?: any) {
          const ev = { target: targetOverride || el, stopPropagation: () => {}, preventDefault: () => {} };
          (el.listeners.click || []).forEach((fn: any) => fn(ev));
        },
        closest(sel: string) {
          if (sel.startsWith('.') && el.classList.contains(sel.slice(1))) return el;
          return null;
        },
        querySelector(sel: string) {
          if (sel === '.td-active') return el._tdActive || null;
          if (sel === '.td-action') return el._tdAction || null;
          if (sel === '.model-id-display') return el._idDisplay || null;
          if (sel === '.model-id-input') return el._idInput || null;
          if (sel === '.model-radio-btn') return el._radioBtn || null;
          if (sel === '.model-btn-trash') return el._trashBtn || null;
          if (sel === 'svg') return null;
          return null;
        },
        querySelectorAll(sel: string) {
          if (sel === '.model-data-row') return el.children.filter((c: any) => c.classList.contains('model-data-row'));
          return [];
        },
        focus() {},
        select() {},
        get innerHTML() {
          return el._innerHTML;
        },
        set innerHTML(v: string) {
          el._innerHTML = v;
          if (v.includes('td-active')) {
            el._tdActive = makeEl('div');
            el._tdAction = makeEl('div');
            el._idDisplay = makeEl('div');
            el._idDisplay.replaceWith = (inputNode: any) => {
              el._replacedInput = inputNode;
            };
          }
          if (v.includes('model-id-input')) {
            el._idInput = makeEl('input');
          }
        }
      };
      if (id) registry.set(id, el);
      return el;
    };

    beforeEach(() => {
      prevDoc = (globalThis as any).document;
      prevTauri = (globalThis as any).window.__TAURI__;
      prevNotify = (globalThis as any).window.showNotification;
      prevRaf = (globalThis as any).requestAnimationFrame;
      registry = new Map();

      (globalThis as any).requestAnimationFrame = (cb: () => void) => {
        cb();
        return 0;
      };
      (globalThis as any).window.showNotification = vi.fn();
      (globalThis as any).document = {
        getElementById: (id: string) => registry.get(id) || null,
        createElement: (tag: string) => makeEl(tag),
        createDocumentFragment: () => makeEl('fragment'),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        querySelector: () => null,
        querySelectorAll: () => []
      };
    });

    afterEach(() => {
      (globalThis as any).document = prevDoc;
      (globalThis as any).window.__TAURI__ = prevTauri;
      (globalThis as any).window.showNotification = prevNotify;
      (globalThis as any).requestAnimationFrame = prevRaf;
      vi.restoreAllMocks();
    });

    it('respects #provider-use-keyring checkbox, checks duplicate before storing credential, and resets checkbox on openAddProviderModal', async () => {
      const invokeSpy = vi.fn().mockResolvedValue(undefined);
      (globalThis as any).window.__TAURI__ = { core: { invoke: invokeSpy } };

      const nameEl = makeEl('input', 'provider-name');
      const urlEl = makeEl('input', 'provider-url');
      const fmtEl = makeEl('select', 'provider-format');
      const keyEl = makeEl('input', 'provider-key');
      const keyringChk = makeEl('input', 'provider-use-keyring');
      const modal = makeEl('div', 'translation-provider-modal');
      modal.querySelectorAll = () => [];

      keyringChk.checked = false;
      openAddProviderModal();
      expect(keyringChk.checked).toBe(true);

      // Case 1: User unchecks system keyring storage
      setSettingsState({ translateAiProviders: '[]', translateAiProvider: '' });
      nameEl.value = 'LocalProxy';
      urlEl.value = 'https://proxy.local/v1';
      fmtEl.value = 'Chat completions';
      keyEl.value = 'plain-secret-key';
      keyringChk.checked = false;

      await saveProviderConfig();

      expect(invokeSpy).not.toHaveBeenCalledWith('store_keyring_credential', expect.anything());
      const savedProviders = JSON.parse(getSettingsState().translateAiProviders);
      expect(savedProviders[0].apiKey).toBe('plain-secret-key');
      expect(savedProviders[0].useKeyring).toBe(false);

      // Case 2: Duplicate name does not touch keyring before failing validation
      invokeSpy.mockClear();
      keyringChk.checked = true;
      nameEl.value = 'LocalProxy';
      urlEl.value = 'https://other.local/v1';
      keyEl.value = 'should-not-overwrite-keyring';
      await saveProviderConfig();
      expect(invokeSpy).not.toHaveBeenCalledWith('store_keyring_credential', expect.anything());
    });

    it('keeps keyring masked on load and preserves keyring secret when reveal fails and another field saves', async () => {
      const invokeSpy = vi.fn().mockImplementation((cmd: string) => {
        if (cmd === 'get_keyring_credential') return Promise.reject(new Error('Keyring locked'));
        return Promise.resolve(undefined);
      });
      (globalThis as any).window.__TAURI__ = { core: { invoke: invokeSpy } };

      const provSelect = makeEl('select', 'opt-translateAiProvider');
      provSelect.value = 'OpenAI';
      makeEl('select', 'opt-translateAiModel');
      makeEl('div', 'provider-manager-card');
      const urlInput = makeEl('input', 'mgr-provider-url');
      const fmtSelect = makeEl('select', 'mgr-provider-format');
      const keyInput = makeEl('input', 'mgr-provider-key');
      const eyeBtn = makeEl('button');
      keyInput.nextElementSibling = eyeBtn;
      const promptEl = makeEl('textarea', 'mgr-provider-prompt');

      setSettingsState({
        translateAiProvider: 'OpenAI',
        translateAiModel: '',
        translateAiProviders: JSON.stringify([
          { name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', apiKey: '__KEYRING__', useKeyring: true, models: [] }
        ])
      });

      // Loading or switching to a keyring provider must NOT touch OS keyring eagerly
      onProviderChanged('general');
      await new Promise(r => setTimeout(r, 0));

      expect(invokeSpy).not.toHaveBeenCalledWith('get_keyring_credential', expect.anything());
      expect(keyInput.value).toBe('••••••••••••••••');
      expect(keyInput.dataset.isKeyring).toBe('true');
      expect(keyInput.dataset.keyringError).toBeUndefined();

      // Clicking eye button fetches keyring on demand; when locked, input stays masked with keyringError set
      await togglePasswordVisibility('mgr-provider-key', eyeBtn);
      expect(invokeSpy).toHaveBeenCalledWith('get_keyring_credential', { providerName: 'OpenAI' });
      expect(keyInput.type).toBe('password');
      expect(keyInput.value).toBe('••••••••••••••••');
      expect(keyInput.dataset.isKeyring).toBe('true');
      expect(keyInput.dataset.keyringError).toBe('true');

      // Changing another field and saving must NOT delete the keyring secret
      urlInput.value = 'https://api.openai.com/v2';
      promptEl.value = 'Updated prompt';
      await saveActiveProviderGeneral(true);

      expect(invokeSpy).not.toHaveBeenCalledWith('delete_keyring_credential', expect.anything());
      const providersAfter = JSON.parse(getSettingsState().translateAiProviders);
      expect(providersAfter[0].apiKey).toBe('__KEYRING__');
      expect(providersAfter[0].useKeyring).toBe(true);
    });

    it('keeps row activation, deletion, and rename accurate after in-place setActiveModelFromTable', async () => {
      const invokeSpy = vi.fn().mockResolvedValue(undefined);
      (globalThis as any).window.__TAURI__ = { core: { invoke: invokeSpy } };

      const tbody = makeEl('div', 'mgr-models-tbody');
      const provSelect = makeEl('select', 'opt-translateAiProvider');
      provSelect.value = 'OpenRouter';
      makeEl('select', 'opt-translateAiModel');

      const modelA: ModelObject = { id: 'model-a', contextWindow: 128000, reasoning: 'None', enabled: true };
      const modelB: ModelObject = { id: 'model-b', contextWindow: 128000, reasoning: 'None', enabled: true };
      translationProviders.setModels([modelA, modelB]);
      setSettingsState({
        translateAiProvider: 'OpenRouter',
        translateAiModel: 'model-a',
        translateAiProviders: JSON.stringify([
          { name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', apiKey: 'k', useKeyring: false, models: [modelA, modelB] }
        ])
      });

      const rowA = createModelRowElement(modelA, true, 0);
      const rowB = createModelRowElement(modelB, false, 1);
      tbody.appendChild(rowA);
      tbody.appendChild(rowB);

      // Switch active model from A -> B in-place
      await setActiveModelFromTable('model-b');
      expect(getSettingsState().translateAiModel).toBe('model-b');
      expect(rowA.classList.contains('active-model-row')).toBe(false);
      expect(rowB.classList.contains('active-model-row')).toBe(true);

      // Renaming newly active row B (while still the same in-place DOM row created with isActive=false) updates translateAiModel
      (rowB as any)._idDisplay.listeners.dblclick[0]({ stopPropagation: () => {} });
      const renameInput = (rowB as any)._replacedInput;
      renameInput.value = 'model-b-renamed';
      renameInput.listeners.keydown[0]({ key: 'Enter', preventDefault: () => {} });
      expect(getSettingsState().translateAiModel).toBe('model-b-renamed');

      // Re-create rows cleanly for reactivation & delete check on previously active row A
      const freshA = createModelRowElement(modelA, true, 0);
      const freshB = createModelRowElement(modelB, false, 1);
      tbody.children = [freshA, freshB];
      setSettingsState({
        translateAiProvider: 'OpenRouter',
        translateAiModel: 'model-a',
        translateAiProviders: JSON.stringify([
          { name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', apiKey: 'k', useKeyring: false, models: [modelA, modelB] }
        ])
      });
      await setActiveModelFromTable('model-b-renamed');

      // Previously active row A can now be re-activated
      (freshA as any).dispatchClick();
      await Promise.resolve();
      expect(getSettingsState().translateAiModel).toBe('model-a');

      // Switch back to model-b-renamed, then delete A (must succeed instead of triggering cannotDeleteActiveModel)
      await setActiveModelFromTable('model-b-renamed');
      const trashTarget = { closest: (s: string) => (s === '.model-btn-trash' ? {} : null) };
      (freshA as any).dispatchClick(trashTarget);
      expect(translationProviders.getModels().map(m => m.id)).toEqual(['model-b-renamed']);
    });

    it('does not overwrite active provider B models when provider A fetchActiveProviderModels completes late', async () => {
      let resolveFetch!: (val: any) => void;
      const invokeSpy = vi.fn().mockImplementation((cmd: string) => {
        if (cmd === 'fetch_provider_models') {
          return new Promise(res => {
            resolveFetch = res;
          });
        }
        return Promise.resolve(undefined);
      });
      (globalThis as any).window.__TAURI__ = { core: { invoke: invokeSpy } };

      const provSelect = makeEl('select', 'opt-translateAiProvider');
      provSelect.value = 'ProviderA';
      const urlInput = makeEl('input', 'mgr-provider-url');
      urlInput.value = 'https://a.example/v1';
      makeEl('select', 'mgr-provider-format').value = 'Chat completions';
      makeEl('input', 'mgr-provider-key').value = 'key-a';
      makeEl('button', 'mgr-btn-fetch-models');

      const existingBModels: ModelObject[] = [{ id: 'b-only-model', contextWindow: 64000, reasoning: 'None', enabled: true }];
      translationProviders.setModels(existingBModels);
      setSettingsState({
        translateAiProvider: 'ProviderA',
        translateAiModel: '',
        translateAiProviders: JSON.stringify([
          { name: 'ProviderA', baseUrl: 'https://a.example/v1', apiKey: 'key-a', useKeyring: false, models: [] },
          { name: 'ProviderB', baseUrl: 'https://b.example/v1', apiKey: 'key-b', useKeyring: false, models: existingBModels }
        ])
      });

      const fetchPromise = fetchActiveProviderModels();
      await Promise.resolve();

      // Switch active provider to ProviderB before ProviderA response arrives
      getSettingsState().translateAiProvider = 'ProviderB';
      getSettingsState().translateAiModel = 'b-only-model';
      translationProviders.setModels(existingBModels);

      resolveFetch([{ id: 'a-fetched-model', contextWindow: 128000 }]);
      await fetchPromise;

      // Active provider B state and currentProviderModels must remain untouched
      expect(getSettingsState().translateAiProvider).toBe('ProviderB');
      expect(getSettingsState().translateAiModel).toBe('b-only-model');
      expect(translationProviders.getModels().map(m => m.id)).toEqual(['b-only-model']);

      // ProviderA got its fetched models persisted cleanly
      const updatedProviders = JSON.parse(getSettingsState().translateAiProviders);
      const provA = updatedProviders.find((p: any) => p.name === 'ProviderA');
      const provB = updatedProviders.find((p: any) => p.name === 'ProviderB');
      expect(provA.models.map((m: any) => m.id)).toEqual(['a-fetched-model']);
      expect(provB.models.map((m: any) => m.id)).toEqual(['b-only-model']);
    });

    it('syncs CustomSelect widgets on onProviderChanged so #mgr-provider-format stays updated', () => {
      const syncSpy = vi.fn();
      (globalThis as any).window.syncCustomSelects = syncSpy;

      const provSelect = makeEl('select', 'opt-translateAiProvider');
      provSelect.value = 'Anthropic';
      makeEl('select', 'opt-translateAiModel');
      makeEl('div', 'provider-manager-card');
      makeEl('input', 'mgr-provider-url');
      const fmtSelect = makeEl('select', 'mgr-provider-format');
      makeEl('input', 'mgr-provider-key');
      makeEl('textarea', 'mgr-provider-prompt');

      setSettingsState({
        translateAiProvider: 'Anthropic',
        translateAiModel: '',
        translateAiProviders: JSON.stringify([
          { name: 'Anthropic', baseUrl: 'https://api.anthropic.com', apiFormat: 'Anthropic messages', apiKey: 'sk', useKeyring: false, models: [] }
        ])
      });

      onProviderChanged('general', true);
      expect(fmtSelect.value).toBe('Anthropic messages');
      expect(syncSpy).toHaveBeenCalledWith(false, true);
      delete (globalThis as any).window.syncCustomSelects;
    });

    it('aborts testTranslationConnection when #mgr-provider-url is cleared instead of testing stale baseUrl', async () => {
      const invokeSpy = vi.fn().mockResolvedValue(undefined);
      (globalThis as any).window.__TAURI__ = { core: { invoke: invokeSpy } };

      const provSelect = makeEl('select', 'opt-translateAiProvider');
      provSelect.value = 'OpenAI';
      const urlInput = makeEl('input', 'mgr-provider-url');
      urlInput.value = '';
      makeEl('select', 'mgr-provider-format').value = 'Chat completions';
      makeEl('input', 'mgr-provider-key').value = 'sk-test';
      const testBtn = makeEl('button', 'mgr-btn-test-connection');

      setSettingsState({
        translateAiProvider: 'OpenAI',
        translateAiModel: 'gpt-4o',
        translateAiProviders: JSON.stringify([
          { name: 'OpenAI', baseUrl: 'https://stale.example/v1', apiKey: 'sk-test', useKeyring: false, models: [{ id: 'gpt-4o' }] }
        ])
      });

      await testTranslationConnection();

      expect(invokeSpy).not.toHaveBeenCalledWith('preview_translate_first_lines', expect.anything());
      expect(testBtn.disabled).toBe(false);
    });

    it('preserves maxOutputTokens and vision across render, save, and fetch merges', async () => {
      const invokeSpy = vi.fn().mockImplementation((cmd: string) => {
        if (cmd === 'fetch_provider_models') {
          return Promise.resolve([{ id: 'claude-sonnet', contextWindow: 200000 }]);
        }
        return Promise.resolve(undefined);
      });
      (globalThis as any).window.__TAURI__ = { core: { invoke: invokeSpy } };

      const provSelect = makeEl('select', 'opt-translateAiProvider');
      provSelect.value = 'Anthropic';
      makeEl('select', 'opt-translateAiModel');
      makeEl('input', 'mgr-provider-url').value = 'https://api.anthropic.com';
      makeEl('select', 'mgr-provider-format').value = 'Anthropic messages';
      makeEl('input', 'mgr-provider-key').value = 'sk-ant';
      makeEl('button', 'mgr-btn-fetch-models');

      const initialModel = {
        id: 'claude-sonnet',
        contextWindow: 200000,
        maxOutputTokens: 8192,
        vision: true,
        reasoning: 'Medium',
        supportsReasoning: true,
        enabled: true
      };
      setSettingsState({
        translateAiProvider: 'Anthropic',
        translateAiModel: 'claude-sonnet',
        translateAiProviders: JSON.stringify([
          { name: 'Anthropic', baseUrl: 'https://api.anthropic.com', apiKey: 'sk-ant', useKeyring: false, models: [initialModel] }
        ])
      });

      renderModelsRegistryTable({ name: 'Anthropic', models: [initialModel] });
      expect(translationProviders.getModels()[0].maxOutputTokens).toBe(8192);
      expect(translationProviders.getModels()[0].vision).toBe(true);

      await saveActiveProviderModels(true, true, 'Anthropic');
      let saved = JSON.parse(getSettingsState().translateAiProviders);
      expect(saved[0].models[0].maxOutputTokens).toBe(8192);
      expect(saved[0].models[0].vision).toBe(true);

      await fetchActiveProviderModels();
      saved = JSON.parse(getSettingsState().translateAiProviders);
      expect(saved[0].models[0].maxOutputTokens).toBe(8192);
      expect(saved[0].models[0].vision).toBe(true);
    });

    it('does not activate row when clicking inline-editable .model-id-display or .model-ctx-value', () => {
      const modelA: ModelObject = { id: 'model-a', contextWindow: 128000, reasoning: 'None', enabled: true };
      const modelB: ModelObject = { id: 'model-b', contextWindow: 128000, reasoning: 'None', enabled: true };
      translationProviders.setModels([modelA, modelB]);
      setSettingsState({
        translateAiProvider: 'OpenAI',
        translateAiModel: 'model-a',
        translateAiProviders: JSON.stringify([
          { name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', apiKey: 'k', useKeyring: false, models: [modelA, modelB] }
        ])
      });

      const rowB = createModelRowElement(modelB, false, 1);
      (rowB as any).dispatchClick({ closest: (s: string) => (s === '.model-id-display' ? {} : null) });
      expect(getSettingsState().translateAiModel).toBe('model-a');

      (rowB as any).dispatchClick({ closest: (s: string) => (s === '.model-ctx-value' ? {} : null) });
      expect(getSettingsState().translateAiModel).toBe('model-a');
    });

    it('flushes debounced model catalog edits synchronously via flushPendingModelCatalogChanges', () => {
      const modelA: ModelObject = { id: 'model-a', contextWindow: 128000, reasoning: 'None', enabled: true };
      const modelB: ModelObject = { id: 'model-b', contextWindow: 64000, reasoning: 'None', enabled: true };
      translationProviders.setModels([modelA, modelB]);
      setSettingsState({
        translateAiProvider: 'OpenAI',
        translateAiModel: 'model-a',
        translateAiProviders: JSON.stringify([
          { name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', apiKey: 'k', useKeyring: false, models: [modelA, modelB] }
        ])
      });

      const rowB = createModelRowElement(modelB, false, 1);
      (rowB as any).dispatchClick({ closest: (s: string) => (s === '.model-btn-trash' ? {} : null) });

      expect(translationProviders.getModels().map(m => m.id)).toEqual(['model-a']);
      const flushed = translationProviders.flushPendingModelCatalogChanges();
      expect(flushed).toBe(true);

      const savedProviders = JSON.parse(getSettingsState().translateAiProviders);
      expect(savedProviders[0].models.map((m: any) => m.id)).toEqual(['model-a']);
      expect(translationProviders.flushPendingModelCatalogChanges()).toBe(false);
    });

    it('unlocks #mgr-btn-fetch-models when switching providers mid-fetch and ignores stale finally resets', async () => {
      let resolveFetchA!: (models: any[]) => void;
      const invokeSpy = vi.fn().mockImplementation((cmd: string, args?: any) => {
        if (cmd === 'fetch_provider_models' && args?.baseUrl === 'https://a.example/v1') {
          return new Promise(res => { resolveFetchA = res; });
        }
        if (cmd === 'fetch_provider_models' && args?.baseUrl === 'https://b.example/v1') {
          return Promise.resolve([{ id: 'b-model', contextWindow: 64000 }]);
        }
        return Promise.resolve(undefined);
      });
      (globalThis as any).window.__TAURI__ = { core: { invoke: invokeSpy } };

      const provSelect = makeEl('select', 'opt-translateAiProvider');
      provSelect.value = 'ProviderA';
      makeEl('select', 'opt-translateAiModel');
      makeEl('div', 'provider-manager-card');
      const urlInput = makeEl('input', 'mgr-provider-url');
      urlInput.value = 'https://a.example/v1';
      makeEl('select', 'mgr-provider-format').value = 'Chat completions';
      makeEl('input', 'mgr-provider-key').value = 'key-a';
      const fetchBtn = makeEl('button', 'mgr-btn-fetch-models');
      fetchBtn.innerHTML = '<span>Fetch Models</span>';

      setSettingsState({
        translateAiProvider: 'ProviderA',
        translateAiModel: '',
        translateAiProviders: JSON.stringify([
          { name: 'ProviderA', baseUrl: 'https://a.example/v1', apiKey: 'key-a', useKeyring: false, models: [] },
          { name: 'ProviderB', baseUrl: 'https://b.example/v1', apiKey: 'key-b', useKeyring: false, models: [] }
        ])
      });

      const fetchAPromise = fetchActiveProviderModels();
      expect(fetchBtn.disabled).toBe(true);

      provSelect.value = 'ProviderB';
      onProviderChanged(true, true);
      expect(fetchBtn.disabled).toBe(false);
      expect(fetchBtn.innerHTML).toBe('<span>Fetch Models</span>');

      await fetchActiveProviderModels();
      expect(fetchBtn.disabled).toBe(false);

      resolveFetchA([{ id: 'a-model', contextWindow: 128000 }]);
      await fetchAPromise;

      const providersAfter = JSON.parse(getSettingsState().translateAiProviders);
      expect(providersAfter.find((p: any) => p.name === 'ProviderA').models.map((m: any) => m.id)).toEqual(['a-model']);
      expect(providersAfter.find((p: any) => p.name === 'ProviderB').models.map((m: any) => m.id)).toEqual(['b-model']);
    });

    it('filters disabled models consistently in saveActiveProviderModels and updates aria-selected in switchProviderTab', async () => {
      (globalThis as any).window.__TAURI__ = { core: { invoke: vi.fn().mockResolvedValue(undefined) } };

      const modelSelect = makeEl('select', 'opt-translateAiModel');
      const disabledModel: ModelObject = { id: 'disabled-m', contextWindow: 64000, reasoning: 'None', enabled: false };
      const enabledModel: ModelObject = { id: 'enabled-m', contextWindow: 128000, reasoning: 'None', enabled: true };
      translationProviders.setModels([disabledModel, enabledModel]);

      setSettingsState({
        translateAiProvider: 'OpenAI',
        translateAiModel: 'disabled-m',
        translateAiProviders: JSON.stringify([
          { name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', apiKey: 'k', useKeyring: false, models: [disabledModel, enabledModel] }
        ])
      });

      await saveActiveProviderModels(true, true, 'OpenAI');
      expect(getSettingsState().translateAiModel).toBe('enabled-m');
      expect(modelSelect.options.map((o: any) => o.value)).toEqual(['enabled-m']);

      const btnAuto = makeEl('button', 'tab-btn-auto');
      const btnGen = makeEl('button', 'tab-btn-general');
      makeEl('div', 'provider-tab-auto');
      makeEl('div', 'provider-tab-general');
      switchProviderTab('general');
      expect(btnAuto.getAttribute('aria-selected')).toBe('false');
      expect(btnGen.getAttribute('aria-selected')).toBe('true');
    });

    it('restores testBtn.disabled when testTranslationConnection returns early without modal DOM', async () => {
      (globalThis as any).window.__TAURI__ = { core: { invoke: vi.fn().mockResolvedValue(undefined) } };

      const provSelect = makeEl('select', 'opt-translateAiProvider');
      provSelect.value = 'OpenAI';
      makeEl('input', 'mgr-provider-url').value = 'https://api.openai.com/v1';
      makeEl('select', 'mgr-provider-format').value = 'Chat completions';
      makeEl('input', 'mgr-provider-key').value = 'sk-test';
      const testBtn = makeEl('button', 'mgr-btn-test-connection');

      setSettingsState({
        translateAiProvider: 'OpenAI',
        translateAiModel: 'gpt-4o',
        translateAiProviders: JSON.stringify([
          { name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', apiKey: 'sk-test', useKeyring: false, models: [{ id: 'gpt-4o' }] }
        ])
      });

      await testTranslationConnection();
      expect(testBtn.disabled).toBe(false);
    });

    it('clears currentProviderModels and destroys row CustomSelects when no provider remains in onProviderChanged', () => {
      const destroyMock = vi.fn();
      const staleSel = makeEl('select', 'model-reasoning-stale');
      staleSel.className = 'model-reasoning-select';
      staleSel.dataset = { customSelectInitialized: 'true' };

      const tbody = makeEl('tbody', 'mgr-models-tbody');
      tbody.children = [staleSel];
      tbody.querySelectorAll = (sel: string) => (sel.includes('model-reasoning-select') ? [staleSel] : []);

      (globalThis as any).window.customSelectsMap = new Map([
        ['model-reasoning-stale', { destroy: destroyMock }]
      ]);

      const provSelect = makeEl('select', 'opt-translateAiProvider');
      provSelect.value = '';
      makeEl('select', 'opt-translateAiModel');
      makeEl('div', 'provider-manager-card');
      const countEl = makeEl('span', 'provider-models-count');

      translationProviders.setModels([
        { id: 'stale-model', contextWindow: 128000, reasoning: 'None', vision: false, enabled: true }
      ]);
      setSettingsState({
        translateAiProvider: '',
        translateAiModel: '',
        translateAiProviders: '[]'
      });

      onProviderChanged(true, false);

      expect(destroyMock).toHaveBeenCalledTimes(1);
      expect(translationProviders.getModels()).toEqual([]);
      expect(countEl.textContent).toBe('0');
      expect((globalThis as any).window.customSelectsMap.size).toBe(0);
    });

    it('renders provider tiles and add-tile with keyboard button semantics and delete button type', () => {
      const grid = makeEl('div', 'providers-tiles-grid');
      grid.appendChild = (child: any) => {
        grid.children.push(child);
        return child;
      };

      const provSelect = makeEl('select', 'opt-translateAiProvider');
      const opt1 = makeEl('option');
      opt1.value = 'OpenAI';
      provSelect.appendChild(opt1);
      provSelect.value = 'OpenAI';

      setSettingsState({
        translateAiProvider: 'OpenAI',
        translateAiProviders: JSON.stringify([
          { name: 'OpenAI', apiFormat: 'Chat completions', baseUrl: 'https://api.openai.com/v1', apiKey: '', models: [] }
        ])
      });

      renderProvidersGrid();

      expect(grid.children.length).toBe(2);
      const tile = grid.children[0];
      const addTile = grid.children[1];
      expect(tile.getAttribute('role')).toBe('button');
      expect(tile.tabIndex).toBe(0);
      expect(tile.getAttribute('aria-pressed')).toBe('true');
      expect(tile.innerHTML).toContain('type="button"');
      expect(addTile.getAttribute('role')).toBe('button');
      expect(addTile.tabIndex).toBe(0);
    });

    it('syncs provider tile name tooltip when providers tab becomes visible or on pointerenter resize', () => {
      let currentClientWidth = 0;
      let currentScrollWidth = 220;
      const tileNameEl = makeEl('div');
      tileNameEl.className = 'provider-tile-name';
      Object.defineProperty(tileNameEl, 'clientWidth', { get: () => currentClientWidth, configurable: true });
      Object.defineProperty(tileNameEl, 'scrollWidth', { get: () => currentScrollWidth, configurable: true });

      const grid = makeEl('div', 'providers-tiles-grid');
      grid.appendChild = (child: any) => {
        if (child._innerHTML?.includes('provider-tile-name')) {
          child._tileNameEl = tileNameEl;
          child.querySelector = (sel: string) => (sel === '.provider-tile-name' ? tileNameEl : null);
        }
        grid.children.push(child);
        return child;
      };
      grid.querySelectorAll = (sel: string) =>
        sel === '.provider-tile-name' ? grid.children.map((c: any) => c._tileNameEl).filter(Boolean) : [];

      makeEl('div', 'provider-tab-auto');
      const divProv = makeEl('div', 'provider-tab-providers');
      divProv.style.display = 'none';
      makeEl('div', 'provider-tab-general');
      makeEl('div', 'provider-tab-models');

      const longName = 'Very Long Enterprise Translation Provider Name';
      setSettingsState({
        translateAiProvider: longName,
        translateAiProviders: JSON.stringify([
          { name: longName, apiFormat: 'Chat completions', baseUrl: 'https://api.example.com/v1', apiKey: '', models: [] }
        ])
      });

      // 1. Rendered while providers tab is hidden (clientWidth = 0) -> no title yet
      renderProvidersGrid();
      const tile = grid.children[0];
      expect(tileNameEl.title || '').toBe('');

      // 2. User switches to Providers tab -> tab becomes visible (clientWidth > 0) and tooltip syncs
      currentClientWidth = 120;
      switchProviderTab('providers');
      expect(tileNameEl.title).toBe(longName);

      // 3. Window widens so name no longer overflows -> pointerenter clears title
      currentClientWidth = 260;
      (tile.listeners.pointerenter || []).forEach((fn: any) => fn({}));
      expect(tileNameEl.title || '').toBe('');
      expect(tileNameEl.getAttribute('title')).toBeNull();

      // 4. Window narrows again -> pointerenter restores title
      currentClientWidth = 120;
      (tile.listeners.pointerenter || []).forEach((fn: any) => fn({}));
      expect(tileNameEl.title).toBe(longName);
    });

    it('preserves useKeyring: false on edit and supports toggling #mgr-provider-use-keyring migration', async () => {
      const invokeSpy = vi.fn().mockResolvedValue(undefined);
      (globalThis as any).window.__TAURI__ = { core: { invoke: invokeSpy } };

      const provSelect = makeEl('select', 'opt-translateAiProvider');
      provSelect.value = 'CustomProvider';
      const urlInput = makeEl('input', 'mgr-provider-url');
      const fmtSelect = makeEl('select', 'mgr-provider-format');
      const keyInput = makeEl('input', 'mgr-provider-key');
      const keyringChk = makeEl('input', 'mgr-provider-use-keyring');
      const promptInput = makeEl('textarea', 'mgr-provider-prompt');

      setSettingsState({
        translateAiProvider: 'CustomProvider',
        translateAiProviders: JSON.stringify([
          { name: 'CustomProvider', baseUrl: 'https://old.example/v1', apiFormat: 'Chat completions', apiKey: 'plain-key', useKeyring: false, models: [] }
        ])
      });

      // Case 1: Editing URL with useKeyring unchecked preserves plaintext storage
      urlInput.value = 'https://new.example/v1';
      fmtSelect.value = 'Chat completions';
      keyInput.value = 'plain-key';
      keyringChk.checked = false;
      promptInput.value = '';
      await saveActiveProviderGeneral(true);

      let saved = JSON.parse(getSettingsState().translateAiProviders)[0];
      expect(saved.baseUrl).toBe('https://new.example/v1');
      expect(saved.useKeyring).toBe(false);
      expect(saved.apiKey).toBe('plain-key');
      expect(invokeSpy).not.toHaveBeenCalledWith('store_keyring_credential', expect.anything());

      // Case 2: Toggling #mgr-provider-use-keyring ON migrates key into OS keyring
      keyringChk.checked = true;
      await saveActiveProviderGeneral(true);
      expect(invokeSpy).toHaveBeenCalledWith('store_keyring_credential', {
        providerName: 'CustomProvider',
        key: 'plain-key'
      });
      saved = JSON.parse(getSettingsState().translateAiProviders)[0];
      expect(saved.useKeyring).toBe(true);
      expect(saved.apiKey).toBe('__KEYRING__');

      // Case 3: Toggling #mgr-provider-use-keyring OFF migrates back to plaintext and removes keyring secret
      invokeSpy.mockClear();
      invokeSpy.mockImplementation((cmd: string) => {
        if (cmd === 'get_keyring_credential') return Promise.resolve('recovered-keyring-key');
        return Promise.resolve(undefined);
      });
      keyInput.value = '••••••••••••••••';
      keyInput.dataset.isKeyring = 'true';
      keyringChk.checked = false;
      await saveActiveProviderGeneral(true);
      expect(invokeSpy).toHaveBeenCalledWith('delete_keyring_credential', { providerName: 'CustomProvider' });
      saved = JSON.parse(getSettingsState().translateAiProviders)[0];
      expect(saved.useKeyring).toBe(false);
      expect(saved.apiKey).toBe('recovered-keyring-key');
    });

    it('guards togglePasswordVisibility against provider switches and resets eye state on onProviderChanged', async () => {
      let resolveKeyring!: (val: string) => void;
      const invokeSpy = vi.fn().mockImplementation((cmd: string) => {
        if (cmd === 'get_keyring_credential') {
          return new Promise<string>(res => {
            resolveKeyring = res;
          });
        }
        return Promise.resolve(undefined);
      });
      (globalThis as any).window.__TAURI__ = { core: { invoke: invokeSpy } };

      const provSelect = makeEl('select', 'opt-translateAiProvider');
      provSelect.value = 'ProvA';
      makeEl('select', 'opt-translateAiModel');
      makeEl('div', 'provider-manager-card');
      makeEl('input', 'mgr-provider-url');
      makeEl('select', 'mgr-provider-format');
      const keyInput = makeEl('input', 'mgr-provider-key');
      keyInput.type = 'password';
      keyInput.value = '••••••••••••••••';
      keyInput.dataset.isKeyring = 'true';
      const svgEl = makeEl('svg');
      const eyeBtn = makeEl('button');
      eyeBtn.querySelector = (sel: string) => (sel === 'svg' ? svgEl : null);
      keyInput.nextElementSibling = eyeBtn;
      makeEl('textarea', 'mgr-provider-prompt');

      setSettingsState({
        translateAiProvider: 'ProvA',
        translateAiProviders: JSON.stringify([
          { name: 'ProvA', baseUrl: 'https://a.example/v1', apiKey: '__KEYRING__', useKeyring: true, models: [] },
          { name: 'ProvB', baseUrl: 'https://b.example/v1', apiKey: 'b-plain-key', useKeyring: false, models: [] }
        ])
      });

      // Reveal key for ProvA, then switch to ProvB before keyring resolves
      const revealPromise = togglePasswordVisibility('mgr-provider-key', eyeBtn as any);
      provSelect.value = 'ProvB';
      getSettingsState().translateAiProvider = 'ProvB';
      onProviderChanged('general', true);

      resolveKeyring('secret-from-prov-a');
      await revealPromise;

      expect(keyInput.value).toBe('b-plain-key');
      expect(keyInput.type).toBe('password');
      expect(svgEl.innerHTML).toContain('M1 12s4-8 11-8');
    });

    it('rejects duplicate model IDs case-insensitively on inline rename and manual row blur', () => {
      const m1: ModelObject = { id: 'gpt-4o', contextWindow: 128000, reasoning: 'None', enabled: true };
      const m2: ModelObject = { id: 'claude-sonnet', contextWindow: 200000, reasoning: 'None', enabled: true };
      translationProviders.setModels([m1, m2]);
      setSettingsState({
        translateAiProvider: 'OpenRouter',
        translateAiModel: 'gpt-4o',
        translateAiProviders: JSON.stringify([
          { name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', apiKey: 'k', useKeyring: false, models: [m1, m2] }
        ])
      });

      const row2 = createModelRowElement(m2, false, 1);
      (row2 as any)._idDisplay.listeners.dblclick[0]({ stopPropagation: () => {} });
      const renameInput = (row2 as any)._replacedInput;
      renameInput.value = 'GPT-4O';
      renameInput.listeners.keydown[0]({ key: 'Enter', preventDefault: () => {} });

      // Duplicate rename must be ignored and original model ID preserved
      expect(m2.id).toBe('claude-sonnet');
      expect((globalThis as any).window.showNotification).toHaveBeenCalled();

      // Manual blank row entering duplicate ID gets removed cleanly on blur
      ((globalThis as any).window.showNotification as any).mockClear();
      addManualModelRow('', 200000, 'None', false, false);
      const draftRow = createModelRowElement(translationProviders.getModels()[0], false, 0);
      const idInput = draftRow.querySelector('.model-id-input') as any;
      idInput.value = 'GPT-4O';
      idInput.listeners.input[0]();
      idInput.listeners.blur[0]();

      expect(translationProviders.getModels().map(m => m.id)).toEqual(['gpt-4o', 'claude-sonnet']);
      expect((globalThis as any).window.showNotification).toHaveBeenCalled();
    });

    it('guards saveProviderConfig double-submits, resets #provider-format, and prevents closeProviderModal timeout race', async () => {
      vi.useFakeTimers();
      try {
        let resolveKeyring!: () => void;
        const invokeSpy = vi.fn().mockImplementation((cmd: string) => {
          if (cmd === 'store_keyring_credential') {
            return new Promise<void>(res => {
              resolveKeyring = res;
            });
          }
          return Promise.resolve(undefined);
        });
        (globalThis as any).window.__TAURI__ = { core: { invoke: invokeSpy } };

        const modal = makeEl('div', 'translation-provider-modal');
        modal.querySelectorAll = () => [];
        const nameEl = makeEl('input', 'provider-name');
        const urlEl = makeEl('input', 'provider-url');
        const fmtEl = makeEl('select', 'provider-format');
        const keyEl = makeEl('input', 'provider-key');
        const keyringChk = makeEl('input', 'provider-use-keyring');
        const saveBtn = makeEl('button', 'provider-modal-save-btn');

        // Closing then quickly reopening must not hide modal after 300ms
        openAddProviderModal();
        closeProviderModal();
        vi.advanceTimersByTime(100);
        fmtEl.value = 'Responses';
        openAddProviderModal();
        expect(fmtEl.value).toBe('Chat completions');
        vi.advanceTimersByTime(300);
        expect(modal.style.display).toBe('flex');
        expect(modal.classList.contains('show')).toBe(true);

        // Concurrent double click while store_keyring_credential is in flight runs only once
        setSettingsState({ translateAiProviders: '[]', translateAiProvider: '' });
        nameEl.value = 'FastProvider';
        urlEl.value = 'https://fast.example/v1';
        keyEl.value = 'secret-1';
        keyringChk.checked = true;

        const firstSave = saveProviderConfig();
        const secondSave = saveProviderConfig();
        expect(saveBtn.disabled).toBe(true);

        resolveKeyring();
        await Promise.all([firstSave, secondSave]);

        const saved = JSON.parse(getSettingsState().translateAiProviders);
        expect(saved.length).toBe(1);
        expect(saveBtn.disabled).toBe(false);
      } finally {
        vi.useRealTimers();
      }
    });

    it('tracks dirty provider general edits and flushes them via flushPendingProviderGeneralChanges', async () => {
      const invokeSpy = vi.fn().mockResolvedValue(undefined);
      (globalThis as any).window.__TAURI__ = { core: { invoke: invokeSpy } };

      const provSelect = makeEl('select', 'opt-translateAiProvider');
      provSelect.value = 'OpenAI';
      const urlInput = makeEl('input', 'mgr-provider-url');
      urlInput.value = 'https://api.openai.com/v1';
      makeEl('select', 'mgr-provider-format').value = 'Chat completions';
      const keyInput = makeEl('input', 'mgr-provider-key');
      keyInput.value = 'sk-old';
      makeEl('input', 'mgr-provider-use-keyring').checked = false;
      makeEl('textarea', 'mgr-provider-prompt');

      setSettingsState({
        translateAiProvider: 'OpenAI',
        translateAiProviders: JSON.stringify([
          { name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', apiKey: 'sk-old', useKeyring: false, models: [] }
        ])
      });

      setupTranslationEventListeners();
      expect(hasPendingProviderGeneralChanges()).toBe(false);
      expect(flushPendingProviderGeneralChanges()).toBeNull();

      urlInput.value = 'https://api.custom.openai.com/v1';
      urlInput.listeners.input[0]();
      expect(hasPendingProviderGeneralChanges()).toBe(true);

      const flushPromise = flushPendingProviderGeneralChanges();
      expect(flushPromise).not.toBeNull();
      await flushPromise;

      expect(hasPendingProviderGeneralChanges()).toBe(false);
      const saved = JSON.parse(getSettingsState().translateAiProviders)[0];
      expect(saved.baseUrl).toBe('https://api.custom.openai.com/v1');
    });

    it('does not overwrite newly selected provider models after onProviderChanged(..., true) followed by switchProviderTab("models")', async () => {
      makeEl('div', 'provider-manager-card');
      const provSelect = makeEl('select', 'opt-translateAiProvider');
      const modelSelect = makeEl('select', 'opt-translateAiModel');
      makeEl('div', 'providers-tiles-grid');
      makeEl('div', 'general-placeholder-overlay');
      makeEl('div', 'general-config-fields');
      makeEl('div', 'models-placeholder-overlay');
      makeEl('div', 'models-catalog-fields');
      makeEl('div', 'models-table-body');
      makeEl('span', 'provider-models-count');
      makeEl('div', 'provider-tab-auto');
      makeEl('div', 'provider-tab-providers');
      makeEl('div', 'provider-tab-general');
      makeEl('div', 'provider-tab-models');

      setSettingsState({
        translateAiProvider: 'OpenAI',
        translateAiModel: 'gpt-4o',
        translateAiProviders: JSON.stringify([
          {
            name: 'OpenAI',
            baseUrl: 'https://api.openai.com/v1',
            apiKey: 'sk-1',
            useKeyring: false,
            models: [{ id: 'gpt-4o', contextWindow: 128000, enabled: true }]
          },
          {
            name: 'Anthropic',
            baseUrl: 'https://api.anthropic.com',
            apiKey: 'sk-2',
            useKeyring: false,
            models: [{ id: 'claude-sonnet-4', contextWindow: 200000, enabled: true }]
          }
        ])
      });

      // Initial load renders OpenAI into currentProviderModels
      provSelect.value = 'OpenAI';
      onProviderChanged('general', false);
      expect(translationProviders.getModels().map(m => m.id)).toEqual(['gpt-4o']);

      // Simulate Translation Studio switching provider with skipTableRender=true
      provSelect.value = 'Anthropic';
      onProviderChanged(true, true);
      expect(translationProviders.getModels().map(m => m.id)).toEqual(['claude-sonnet-4']);

      // Opening the Models tab in Settings must render & save Anthropic's models, never OpenAI's
      switchProviderTab('models');
      await saveActiveProviderModels(true, true);

      const savedProviders = JSON.parse(getSettingsState().translateAiProviders);
      const anthropic = savedProviders.find((p: any) => p.name === 'Anthropic');
      const openai = savedProviders.find((p: any) => p.name === 'OpenAI');
      expect(anthropic.models.map((m: any) => m.id)).toEqual(['claude-sonnet-4']);
      expect(openai.models.map((m: any) => m.id)).toEqual(['gpt-4o']);
      expect(modelSelect.value).toBe('claude-sonnet-4');
    });

    it('syncProviderModelsFromSettings refreshes cached currentProviderModels without calling saveCurrentSettings', async () => {
      makeEl('div', 'provider-manager-card');
      const provSelect = makeEl('select', 'opt-translateAiProvider');
      const modelSelect = makeEl('select', 'opt-translateAiModel');
      makeEl('div', 'providers-tiles-grid');
      makeEl('div', 'general-placeholder-overlay');
      makeEl('div', 'general-config-fields');
      makeEl('div', 'models-placeholder-overlay');
      makeEl('div', 'models-catalog-fields');
      makeEl('div', 'models-table-body');
      makeEl('span', 'provider-models-count');
      makeEl('div', 'provider-tab-auto');
      makeEl('div', 'provider-tab-providers');
      makeEl('div', 'provider-tab-general');
      makeEl('div', 'provider-tab-models');

      setSettingsState({
        translateAiProvider: 'OpenAI',
        translateAiModel: 'gpt-4o',
        translateAiProviders: JSON.stringify([
          {
            name: 'OpenAI',
            baseUrl: 'https://api.openai.com/v1',
            apiKey: 'sk-1',
            useKeyring: false,
            models: [{ id: 'gpt-4o', contextWindow: 128000, enabled: true }]
          }
        ])
      });

      provSelect.value = 'OpenAI';
      onProviderChanged('general', false);
      expect(translationProviders.getModels()[0].contextWindow).toBe(128000);

      // Simulate backend translation-model-limits-updated mutating settingsState.translateAiProviders
      const prevSave = (globalThis as any).window.saveCurrentSettings;
      const saveSpy = vi.fn();
      (globalThis as any).window.saveCurrentSettings = saveSpy;
      try {
        getSettingsState().translateAiProviders = JSON.stringify([
          {
            name: 'OpenAI',
            baseUrl: 'https://api.openai.com/v1',
            apiKey: 'sk-1',
            useKeyring: false,
            models: [{ id: 'gpt-4o', contextWindow: 32768, maxOutputTokens: 8192, enabled: true }]
          }
        ]);

        syncProviderModelsFromSettings();
        expect(saveSpy).not.toHaveBeenCalled();
        expect(translationProviders.getModels()[0].contextWindow).toBe(32768);
        expect(translationProviders.getModels()[0].maxOutputTokens).toBe(8192);
        expect(modelSelect.value).toBe('gpt-4o');

        // Subsequent saveActiveProviderModels must preserve the reactively learned limits
        await saveActiveProviderModels(true, true);
        const saved = JSON.parse(getSettingsState().translateAiProviders)[0];
        expect(saved.models[0].contextWindow).toBe(32768);
        expect(saved.models[0].maxOutputTokens).toBe(8192);
      } finally {
        (globalThis as any).window.saveCurrentSettings = prevSave;
      }
    });

    it('never unlocks keyring on startup or tab switches, syncs stale Models table on return, and fetches keyring only on explicit demand', async () => {
      const invokeSpy = vi.fn().mockImplementation((cmd: string, args: any) => {
        if (cmd === 'get_keyring_credential') return Promise.resolve(`secret-for-${args.providerName}`);
        if (cmd === 'fetch_provider_models') return Promise.resolve([{ id: 'claude-sonnet-4', contextWindow: 200000 }]);
        return Promise.resolve(undefined);
      });
      (globalThis as any).window.__TAURI__ = { core: { invoke: invokeSpy } };

      const settingsPanel = makeEl('section', 'panel-settings');
      const translationGroup = makeEl('div', 'group-translation');
      translationGroup.classList.add('active');
      makeEl('div', 'provider-manager-card');
      const provSelect = makeEl('select', 'opt-translateAiProvider');
      makeEl('select', 'opt-translateAiModel');
      makeEl('div', 'providers-tiles-grid');
      makeEl('div', 'general-placeholder-overlay');
      makeEl('div', 'general-config-fields');
      makeEl('div', 'models-placeholder-overlay');
      makeEl('div', 'models-catalog-fields');
      const tbody = makeEl('div', 'mgr-models-tbody');
      tbody.appendChild = (child: any) => {
        if (child && child.tagName === 'FRAGMENT' && Array.isArray(child.children)) {
          tbody.children.push(...child.children);
        } else {
          tbody.children.push(child);
        }
        return child;
      };
      const origInnerHtmlDescriptor = Object.getOwnPropertyDescriptor(tbody, 'innerHTML');
      Object.defineProperty(tbody, 'innerHTML', {
        get: () => origInnerHtmlDescriptor?.get?.call(tbody) ?? tbody._innerHTML,
        set: (v: string) => {
          tbody.children = [];
          origInnerHtmlDescriptor?.set?.call(tbody, v);
        },
        configurable: true,
      });
      makeEl('div', 'models-table-body');
      const countEl = makeEl('span', 'provider-models-count');
      const genTab = makeEl('div', 'provider-tab-general');
      const modelsTab = makeEl('div', 'provider-tab-models');
      makeEl('div', 'provider-tab-auto');
      makeEl('div', 'provider-tab-providers');
      makeEl('input', 'mgr-provider-url');
      makeEl('select', 'mgr-provider-format');
      const keyInput = makeEl('input', 'mgr-provider-key');
      const eyeBtn = makeEl('button');
      keyInput.nextElementSibling = eyeBtn;
      makeEl('textarea', 'mgr-provider-prompt');
      const fetchBtn = makeEl('button', 'mgr-btn-fetch-models');

      setSettingsState({
        translateAiProvider: 'Anthropic',
        translateAiModel: 'claude-sonnet-4',
        translateAiProviders: JSON.stringify([
          {
            name: 'OpenAI',
            baseUrl: 'https://api.openai.com/v1',
            apiKey: 'sk-1',
            useKeyring: false,
            models: [{ id: 'gpt-4o', contextWindow: 128000, enabled: true }]
          },
          {
            name: 'Anthropic',
            baseUrl: 'https://api.anthropic.com',
            apiKey: '__KEYRING__',
            useKeyring: true,
            models: [
              { id: 'claude-sonnet-4', contextWindow: 200000, enabled: true },
              { id: 'claude-haiku-4', contextWindow: 200000, enabled: true }
            ]
          }
        ])
      });

      // Startup-style call (no arguments, Settings inactive) does NOT touch keyring
      provSelect.value = 'Anthropic';
      onProviderChanged();
      await new Promise(r => setTimeout(r, 0));
      expect(keyInput.value).toBe('••••••••••••••••');
      expect(keyInput.dataset.isKeyring).toBe('true');
      expect(invokeSpy).not.toHaveBeenCalledWith('get_keyring_credential', expect.anything());

      // Switch to OpenAI while Settings -> Models tab is active
      settingsPanel.classList.add('active');
      modelsTab.style.display = 'block';
      genTab.style.display = 'none';
      provSelect.value = 'OpenAI';
      getSettingsState().translateAiProvider = 'OpenAI';
      onProviderChanged('models', false);
      expect(countEl.textContent).toBe('1');
      expect(tbody.querySelectorAll('.model-data-row').map((r: any) => r.dataset.modelId)).toEqual(['gpt-4o']);

      // Leave Settings and switch back to Anthropic from Translation Studio
      settingsPanel.classList.remove('active');
      provSelect.value = 'Anthropic';
      getSettingsState().translateAiProvider = 'Anthropic';
      onProviderChanged(true, true);

      expect(countEl.textContent).toBe('2');
      expect(invokeSpy).not.toHaveBeenCalledWith('get_keyring_credential', expect.anything());

      // Return to Settings while Models tab is already visible -> table refreshes to Anthropic, keyring still untouched
      settingsPanel.classList.add('active');
      syncTranslationSettingsViewIfVisible();
      expect(tbody.querySelectorAll('.model-data-row').map((r: any) => r.dataset.modelId)).toEqual([
        'claude-sonnet-4',
        'claude-haiku-4',
      ]);
      expect(invokeSpy).not.toHaveBeenCalledWith('get_keyring_credential', expect.anything());

      // syncActiveModelSelectionUI updates active row highlight to claude-haiku-4
      getSettingsState().translateAiModel = 'claude-haiku-4';
      syncActiveModelSelectionUI('claude-haiku-4');
      const haikuRow = tbody.querySelectorAll('.model-data-row').find((r: any) => r.dataset.modelId === 'claude-haiku-4');
      expect(haikuRow.classList.contains('active-model-row')).toBe(true);

      // Opening General tab STILL keeps keyring untouched until user explicitly reveals or fetches
      modelsTab.style.display = 'none';
      genTab.style.display = 'block';
      switchProviderTab('general');
      await new Promise(r => setTimeout(r, 0));
      expect(invokeSpy).not.toHaveBeenCalledWith('get_keyring_credential', expect.anything());
      expect(keyInput.value).toBe('••••••••••••••••');

      // Fetch Models resolves keyring on demand without leaking into keyInput
      await fetchActiveProviderModels();
      expect(invokeSpy).toHaveBeenCalledWith('get_keyring_credential', { providerName: 'Anthropic' });
      expect(invokeSpy).toHaveBeenCalledWith('fetch_provider_models', {
        baseUrl: 'https://api.anthropic.com',
        apiKey: 'secret-for-Anthropic',
        apiFormat: 'Chat completions'
      });
      expect(fetchBtn.disabled).toBe(false);
      expect(keyInput.value).toBe('••••••••••••••••');

      // Clicking Eye button unlocks and reveals the key on demand
      invokeSpy.mockClear();
      await togglePasswordVisibility('mgr-provider-key', eyeBtn);
      expect(invokeSpy).toHaveBeenCalledWith('get_keyring_credential', { providerName: 'Anthropic' });
      expect(keyInput.value).toBe('secret-for-Anthropic');
      expect(keyInput.type).toBe('text');
      expect(keyInput.dataset.isKeyring).toBe('false');
    });

    it('clears isKeyring on user input so eye button reveals typed key instead of overwriting from keyring, and aborts stale fetch after keyring unlock', async () => {
      let resolveKeyring!: (val: string) => void;
      const invokeSpy = vi.fn().mockImplementation((cmd: string) => {
        if (cmd === 'get_keyring_credential') {
          return new Promise<string>(res => {
            resolveKeyring = res;
          });
        }
        return Promise.resolve(undefined);
      });
      (globalThis as any).window.__TAURI__ = { core: { invoke: invokeSpy } };

      const provSelect = makeEl('select', 'opt-translateAiProvider');
      provSelect.value = 'Anthropic';
      makeEl('select', 'opt-translateAiModel');
      makeEl('div', 'provider-manager-card');
      const urlInput = makeEl('input', 'mgr-provider-url');
      urlInput.value = 'https://api.anthropic.com';
      makeEl('select', 'mgr-provider-format');
      const keyInput = makeEl('input', 'mgr-provider-key');
      const eyeBtn = makeEl('button');
      keyInput.nextElementSibling = eyeBtn;
      makeEl('textarea', 'mgr-provider-prompt');
      const fetchBtn = makeEl('button', 'mgr-btn-fetch-models');

      setSettingsState({
        translateAiProvider: 'Anthropic',
        translateAiProviders: JSON.stringify([
          { name: 'Anthropic', baseUrl: 'https://api.anthropic.com', apiKey: '__KEYRING__', useKeyring: true, models: [] },
          { name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', apiKey: 'sk-open', useKeyring: false, models: [] }
        ])
      });

      setupTranslationEventListeners();
      onProviderChanged('general', true);
      expect(keyInput.dataset.isKeyring).toBe('true');

      // Case 1: User edits key directly and clicks eye -> must show typed key without calling keyring
      keyInput.value = 'sk-typed-by-user';
      (keyInput.listeners.input || []).forEach((fn: any) => fn({ target: keyInput }));
      expect(keyInput.dataset.isKeyring).toBe('false');

      await togglePasswordVisibility('mgr-provider-key', eyeBtn);
      expect(invokeSpy).not.toHaveBeenCalledWith('get_keyring_credential', expect.anything());
      expect(keyInput.value).toBe('sk-typed-by-user');
      expect(keyInput.type).toBe('text');

      // Case 2: Reset back to Anthropic keyring state, start Fetch Models, then switch provider mid-keyring-prompt
      onProviderChanged('general', true);
      const fetchPromise = fetchActiveProviderModels();
      expect(fetchBtn.disabled).toBe(true);

      provSelect.value = 'OpenAI';
      getSettingsState().translateAiProvider = 'OpenAI';
      onProviderChanged('general', true);
      expect(fetchBtn.disabled).toBe(false);

      resolveKeyring('late-anthropic-secret');
      await fetchPromise;
      expect(invokeSpy).not.toHaveBeenCalledWith('fetch_provider_models', expect.anything());
      expect(fetchBtn.disabled).toBe(false);
    });

    it('prevents stale saveActiveProviderGeneral keyring awaits from corrupting newly selected provider DOM or settings', async () => {
      let resolveGetKeyring!: (val: string) => void;
      let resolveStoreKeyring!: () => void;
      const invokeSpy = vi.fn().mockImplementation((cmd: string) => {
        if (cmd === 'get_keyring_credential') {
          return new Promise<string>(res => {
            resolveGetKeyring = res;
          });
        }
        if (cmd === 'store_keyring_credential') {
          return new Promise<void>(res => {
            resolveStoreKeyring = res;
          });
        }
        return Promise.resolve(undefined);
      });
      (globalThis as any).window.__TAURI__ = { core: { invoke: invokeSpy } };

      const provSelect = makeEl('select', 'opt-translateAiProvider');
      provSelect.value = 'ProvA';
      makeEl('select', 'opt-translateAiModel');
      makeEl('div', 'provider-manager-card');
      makeEl('input', 'mgr-provider-url');
      makeEl('select', 'mgr-provider-format');
      const keyInput = makeEl('input', 'mgr-provider-key');
      const eyeBtn = makeEl('button');
      keyInput.nextElementSibling = eyeBtn;
      const keyringChk = makeEl('input', 'mgr-provider-use-keyring');
      makeEl('textarea', 'mgr-provider-prompt');

      setSettingsState({
        translateAiProvider: 'ProvA',
        translateAiProviders: JSON.stringify([
          { name: 'ProvA', baseUrl: 'https://a.example/v1', apiKey: '__KEYRING__', useKeyring: true, models: [{ id: 'a-1', contextWindow: 128000, enabled: true }] },
          { name: 'ProvB', baseUrl: 'https://b.example/v1', apiKey: '__KEYRING__', useKeyring: true, models: [{ id: 'b-1', contextWindow: 128000, enabled: true }] }
        ])
      });

      // Case 1: Uncheck keyring on ProvA, then switch to ProvB while get_keyring_credential is in flight
      onProviderChanged('general', true);
      keyringChk.checked = false;
      const optOutPromise = saveActiveProviderGeneral(true);

      provSelect.value = 'ProvB';
      onProviderChanged('general', true);
      expect(keyInput.value).toBe('••••••••••••••••');
      expect(keyInput.dataset.isKeyring).toBe('true');

      resolveGetKeyring('secret-from-prov-a');
      await optOutPromise;

      expect(provSelect.value).toBe('ProvB');
      expect(getSettingsState().translateAiProvider).toBe('ProvB');
      expect(keyInput.value).toBe('••••••••••••••••');
      expect(keyInput.dataset.isKeyring).toBe('true');

      const providersAfterOptOut = JSON.parse(getSettingsState().translateAiProviders);
      expect(providersAfterOptOut.find((p: any) => p.name === 'ProvA').apiKey).toBe('secret-from-prov-a');
      expect(providersAfterOptOut.find((p: any) => p.name === 'ProvA').useKeyring).toBe(false);
      expect(providersAfterOptOut.find((p: any) => p.name === 'ProvB').apiKey).toBe('__KEYRING__');
      expect(providersAfterOptOut.find((p: any) => p.name === 'ProvB').useKeyring).toBe(true);

      // Case 2: Edit key on ProvB with keyring enabled, then switch to ProvA while store_keyring_credential is in flight
      keyInput.value = 'new-secret-b';
      keyInput.dataset.isKeyring = 'false';
      const storePromise = saveActiveProviderGeneral(true);

      provSelect.value = 'ProvA';
      onProviderChanged('general', true);
      expect(keyInput.value).toBe('secret-from-prov-a');
      expect(keyInput.dataset.isKeyring).toBe('false');

      // Switch back to ProvB (keyring-backed) before store resolves? No, stay on ProvA and verify ProvA isn't tagged with ProvB's loadedKey
      resolveStoreKeyring();
      await storePromise;

      expect(provSelect.value).toBe('ProvA');
      expect(keyInput.dataset.loadedKey).toBeUndefined();
      const providersAfterStore = JSON.parse(getSettingsState().translateAiProviders);
      expect(providersAfterStore.find((p: any) => p.name === 'ProvB').apiKey).toBe('__KEYRING__');
      expect(providersAfterStore.find((p: any) => p.name === 'ProvB').useKeyring).toBe(true);
    });

    it('notifies user when keyring opt-out fails in silent save and clears isKeyring when store_keyring_credential falls back', async () => {
      const invokeSpy = vi.fn().mockImplementation((cmd: string) => {
        if (cmd === 'get_keyring_credential') return Promise.reject(new Error('Keyring locked'));
        if (cmd === 'store_keyring_credential') return Promise.reject(new Error('No keyring daemon'));
        return Promise.resolve(undefined);
      });
      (globalThis as any).window.__TAURI__ = { core: { invoke: invokeSpy } };

      const provSelect = makeEl('select', 'opt-translateAiProvider');
      provSelect.value = 'OpenAI';
      makeEl('select', 'opt-translateAiModel');
      makeEl('div', 'provider-manager-card');
      makeEl('input', 'mgr-provider-url');
      makeEl('select', 'mgr-provider-format');
      const keyInput = makeEl('input', 'mgr-provider-key');
      keyInput.nextElementSibling = makeEl('button');
      const keyringChk = makeEl('input', 'mgr-provider-use-keyring');
      makeEl('textarea', 'mgr-provider-prompt');

      setSettingsState({
        translateAiProvider: 'OpenAI',
        translateAiProviders: JSON.stringify([
          { name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', apiKey: '__KEYRING__', useKeyring: true, models: [] }
        ])
      });

      // Unchecking keyring on General tab (silent auto-save) reverts checkbox AND notifies on keyring failure
      onProviderChanged('general', true);
      keyringChk.checked = false;
      await saveActiveProviderGeneral(true);

      expect(keyringChk.checked).toBe(true);
      expect((globalThis as any).window.showNotification).toHaveBeenCalledWith(expect.any(String), 'error');
      let saved = JSON.parse(getSettingsState().translateAiProviders)[0];
      expect(saved.useKeyring).toBe(true);
      expect(saved.apiKey).toBe('__KEYRING__');

      // Storing a new key when keyring fails falls back cleanly with isKeyring='false'
      keyInput.value = 'sk-fallback';
      await saveActiveProviderGeneral(true);
      expect(keyringChk.checked).toBe(false);
      expect(keyInput.dataset.isKeyring).toBe('false');
      saved = JSON.parse(getSettingsState().translateAiProviders)[0];
      expect(saved.useKeyring).toBe(false);
      expect(saved.apiKey).toBe('sk-fallback');
    });

    it('re-enables eye button on provider switch and prevents stale togglePasswordVisibility/fetchActiveProviderModels from clobbering new provider', async () => {
      const keyringResolvers: Record<string, { resolve: (v: string) => void }> = {};
      let rejectFetchA!: (err: Error) => void;
      const invokeSpy = vi.fn().mockImplementation((cmd: string, args: any) => {
        if (cmd === 'get_keyring_credential') {
          return new Promise<string>(resolve => {
            keyringResolvers[args.providerName] = { resolve };
          });
        }
        if (cmd === 'fetch_provider_models') {
          return new Promise((_, reject) => {
            rejectFetchA = reject;
          });
        }
        return Promise.resolve(undefined);
      });
      (globalThis as any).window.__TAURI__ = { core: { invoke: invokeSpy } };

      const provSelect = makeEl('select', 'opt-translateAiProvider');
      provSelect.value = 'ProvA';
      makeEl('select', 'opt-translateAiModel');
      makeEl('div', 'provider-manager-card');
      makeEl('input', 'mgr-provider-url');
      makeEl('select', 'mgr-provider-format');
      const keyInput = makeEl('input', 'mgr-provider-key');
      const eyeBtn = makeEl('button');
      keyInput.nextElementSibling = eyeBtn;
      makeEl('textarea', 'mgr-provider-prompt');
      makeEl('button', 'mgr-btn-fetch-models');

      setSettingsState({
        translateAiProvider: 'ProvA',
        translateAiProviders: JSON.stringify([
          { name: 'ProvA', baseUrl: 'https://a.example/v1', apiKey: '__KEYRING__', useKeyring: true, models: [] },
          { name: 'ProvB', baseUrl: 'https://b.example/v1', apiKey: '__KEYRING__', useKeyring: true, models: [] }
        ])
      });

      onProviderChanged('general', true);
      const revealA = togglePasswordVisibility('mgr-provider-key', eyeBtn);
      expect(eyeBtn.disabled).toBe(true);

      // Switching to ProvB immediately re-enables eye button for ProvB
      provSelect.value = 'ProvB';
      onProviderChanged('general', true);
      expect(eyeBtn.disabled).toBe(false);

      // Clicking eye button on ProvB disables it for ProvB; settling ProvA must NOT re-enable it prematurely
      const revealB = togglePasswordVisibility('mgr-provider-key', eyeBtn);
      expect(eyeBtn.disabled).toBe(true);

      keyringResolvers['ProvA'].resolve('secret-a');
      await revealA;
      expect(eyeBtn.disabled).toBe(true);
      expect(keyInput.value).toBe('••••••••••••••••');

      keyringResolvers['ProvB'].resolve('secret-b');
      await revealB;
      expect(eyeBtn.disabled).toBe(false);
      expect(keyInput.value).toBe('secret-b');

      // Stale fetch_provider_models network error after provider switch must NOT notify user
      ((globalThis as any).window.showNotification as any).mockClear();
      provSelect.value = 'ProvA';
      onProviderChanged('general', true);
      keyInput.value = 'plain-a';
      const fetchA = fetchActiveProviderModels();

      provSelect.value = 'ProvB';
      onProviderChanged('general', true);
      rejectFetchA(new Error('Network timeout for A'));
      await fetchA;

      expect((globalThis as any).window.showNotification).not.toHaveBeenCalledWith(expect.any(String), 'error');
    });

    it('serializes concurrent saveActiveProviderGeneral calls so keyring opt-out + overlapping edits/re-toggles never lose secrets', async () => {
      let resolveGetKeyring!: (val: string) => void;
      const keyringStore = new Map<string, string>([['ProvA', 'secret-a']]);
      const invokeSpy = vi.fn().mockImplementation((cmd: string, args: any) => {
        if (cmd === 'get_keyring_credential') {
          return new Promise<string>((resolve, reject) => {
            resolveGetKeyring = (val: string) => {
              if (!keyringStore.has(args.providerName)) {
                reject(new Error('Credential already deleted'));
                return;
              }
              resolve(val);
            };
          });
        }
        if (cmd === 'delete_keyring_credential') {
          keyringStore.delete(args.providerName);
          return Promise.resolve(undefined);
        }
        if (cmd === 'store_keyring_credential') {
          keyringStore.set(args.providerName, args.key);
          return Promise.resolve(undefined);
        }
        return Promise.resolve(undefined);
      });
      (globalThis as any).window.__TAURI__ = { core: { invoke: invokeSpy } };

      const provSelect = makeEl('select', 'opt-translateAiProvider');
      provSelect.value = 'ProvA';
      makeEl('select', 'opt-translateAiModel');
      makeEl('div', 'provider-manager-card');
      const urlInput = makeEl('input', 'mgr-provider-url');
      makeEl('select', 'mgr-provider-format');
      const keyInput = makeEl('input', 'mgr-provider-key');
      keyInput.nextElementSibling = makeEl('button');
      const keyringChk = makeEl('input', 'mgr-provider-use-keyring');
      makeEl('textarea', 'mgr-provider-prompt');

      setSettingsState({
        translateAiProvider: 'ProvA',
        translateAiProviders: JSON.stringify([
          { name: 'ProvA', baseUrl: 'https://a.example/v1', apiKey: '__KEYRING__', useKeyring: true, models: [] },
          { name: 'ProvB', baseUrl: 'https://b.example/v1', apiKey: '__KEYRING__', useKeyring: true, models: [] }
        ])
      });

      setupTranslationEventListeners();
      onProviderChanged('general', true);

      // Case 1: Opt-out starts get_keyring_credential, then user edits URL and triggers overlapping save
      keyringChk.checked = false;
      const optOutSave = saveActiveProviderGeneral(true);

      urlInput.value = 'https://a.example/v2';
      (urlInput.listeners.input || []).forEach((fn: any) => fn({ target: urlInput }));
      const urlSave = saveActiveProviderGeneral(true);

      resolveGetKeyring('secret-a');
      await Promise.all([optOutSave, urlSave]);

      expect(invokeSpy.mock.calls.filter((c: any[]) => c[0] === 'get_keyring_credential')).toHaveLength(1);
      let provA = JSON.parse(getSettingsState().translateAiProviders).find((p: any) => p.name === 'ProvA');
      expect(provA.useKeyring).toBe(false);
      expect(provA.apiKey).toBe('secret-a');
      expect(provA.baseUrl).toBe('https://a.example/v2');
      expect(keyInput.value).toBe('secret-a');
      expect(keyInput.dataset.isKeyring).toBe('false');

      // Case 2: Re-store in keyring, then opt-out and immediately re-check keyring before opt-out settles
      keyringChk.checked = true;
      await saveActiveProviderGeneral(true);
      invokeSpy.mockClear();

      keyringChk.checked = false;
      const firstSave = saveActiveProviderGeneral(true);

      keyringChk.checked = true;
      (keyringChk.listeners.change || []).forEach((fn: any) => fn({ target: keyringChk }));
      // Trigger explicit awaitable save queued behind firstSave (since change listener fires unawaited)
      const secondSave = saveActiveProviderGeneral(true);

      resolveGetKeyring('secret-a');
      await Promise.all([firstSave, secondSave]);

      expect(invokeSpy).toHaveBeenCalledWith('store_keyring_credential', {
        providerName: 'ProvA',
        key: 'secret-a'
      });
      provA = JSON.parse(getSettingsState().translateAiProviders).find((p: any) => p.name === 'ProvA');
      expect(provA.useKeyring).toBe(true);
      expect(provA.apiKey).toBe('__KEYRING__');
      expect(keyringStore.get('ProvA')).toBe('secret-a');

      // Case 3: Opt-out starts, user edits URL and switches to ProvB while Call 2 is queued -> snapshot preserves URL on ProvA
      invokeSpy.mockClear();
      keyringChk.checked = false;
      const pendingOptOut = saveActiveProviderGeneral(true);
      urlInput.value = 'https://a.example/v3';
      (urlInput.listeners.input || []).forEach((fn: any) => fn({ target: urlInput }));
      const queuedUrlSave = saveActiveProviderGeneral(true);

      provSelect.value = 'ProvB';
      onProviderChanged('general', true);

      resolveGetKeyring('secret-a');
      await Promise.all([pendingOptOut, queuedUrlSave]);

      expect(provSelect.value).toBe('ProvB');
      expect(keyInput.value).toBe('••••••••••••••••');
      expect(keyInput.dataset.isKeyring).toBe('true');
      provA = JSON.parse(getSettingsState().translateAiProviders).find((p: any) => p.name === 'ProvA');
      expect(provA.baseUrl).toBe('https://a.example/v3');
      expect(provA.apiKey).toBe('secret-a');
      expect(provA.useKeyring).toBe(false);
    });

    it('guards against round-trip provider switches (ProvA -> ProvB -> ProvA) during in-flight saveActiveProviderGeneral awaits', async () => {
      let resolveStoreKeyring!: () => void;
      let resolveGetKeyring!: (val: string) => void;
      const invokeSpy = vi.fn().mockImplementation((cmd: string) => {
        if (cmd === 'store_keyring_credential') {
          return new Promise<void>(res => {
            resolveStoreKeyring = res;
          });
        }
        if (cmd === 'get_keyring_credential') {
          return new Promise<string>(res => {
            resolveGetKeyring = res;
          });
        }
        return Promise.resolve(undefined);
      });
      (globalThis as any).window.__TAURI__ = { core: { invoke: invokeSpy } };

      const provSelect = makeEl('select', 'opt-translateAiProvider');
      provSelect.value = 'ProvA';
      makeEl('select', 'opt-translateAiModel');
      makeEl('div', 'provider-manager-card');
      makeEl('input', 'mgr-provider-url');
      makeEl('select', 'mgr-provider-format');
      const keyInput = makeEl('input', 'mgr-provider-key');
      const eyeBtn = makeEl('button');
      keyInput.nextElementSibling = eyeBtn;
      const keyringChk = makeEl('input', 'mgr-provider-use-keyring');
      makeEl('textarea', 'mgr-provider-prompt');

      setSettingsState({
        translateAiProvider: 'ProvA',
        translateAiProviders: JSON.stringify([
          { name: 'ProvA', baseUrl: 'https://a.example/v1', apiKey: '__KEYRING__', useKeyring: true, models: [] },
          { name: 'ProvB', baseUrl: 'https://b.example/v1', apiKey: '__KEYRING__', useKeyring: true, models: [] }
        ])
      });

      setupTranslationEventListeners();

      // Case 1: Save new key on ProvA, switch ProvA -> ProvB -> ProvA before store resolves
      onProviderChanged('general', true);
      keyInput.value = 'sk-temp';
      (keyInput.listeners.input || []).forEach((fn: any) => fn({ target: keyInput }));
      const storePromise = saveActiveProviderGeneral(true);

      provSelect.value = 'ProvB';
      onProviderChanged('general', true);
      provSelect.value = 'ProvA';
      onProviderChanged('general', true);
      expect(keyInput.value).toBe('••••••••••••••••');
      expect(keyInput.dataset.isKeyring).toBe('true');

      resolveStoreKeyring();
      await storePromise;

      // Masked placeholder must retain isKeyring='true' and no stale loadedKey
      expect(keyInput.value).toBe('••••••••••••••••');
      expect(keyInput.dataset.isKeyring).toBe('true');
      expect(keyInput.dataset.loadedKey).toBeUndefined();

      // Case 2: Opt-out on ProvA, switch ProvA -> ProvB -> ProvA, user types new key before get_keyring resolves
      keyringChk.checked = false;
      const optOutPromise = saveActiveProviderGeneral(true);

      provSelect.value = 'ProvB';
      onProviderChanged('general', true);
      provSelect.value = 'ProvA';
      onProviderChanged('general', true);

      keyInput.value = 'sk-typed-after-return';
      (keyInput.listeners.input || []).forEach((fn: any) => fn({ target: keyInput }));
      expect(hasPendingProviderGeneralChanges()).toBe(true);

      resolveGetKeyring('old-secret-a');
      await optOutPromise;

      expect(keyInput.value).toBe('sk-typed-after-return');
      expect(keyInput.dataset.isKeyring).toBe('false');
      expect(hasPendingProviderGeneralChanges()).toBe(true);

      // Case 3: Opt-out on ProvA, switch ProvA -> ProvB -> ProvA with NO further edits -> UI syncs with deleted keyring
      // First reset ProvA back to keyring state cleanly
      setSettingsState({
        translateAiProvider: 'ProvA',
        translateAiProviders: JSON.stringify([
          { name: 'ProvA', baseUrl: 'https://a.example/v1', apiKey: '__KEYRING__', useKeyring: true, models: [] },
          { name: 'ProvB', baseUrl: 'https://b.example/v1', apiKey: '__KEYRING__', useKeyring: true, models: [] }
        ])
      });
      onProviderChanged('general', true);
      keyringChk.checked = false;
      const optOutSyncPromise = saveActiveProviderGeneral(true);

      provSelect.value = 'ProvB';
      onProviderChanged('general', true);
      provSelect.value = 'ProvA';
      onProviderChanged('general', true);

      resolveGetKeyring('synced-secret-a');
      await optOutSyncPromise;

      expect(keyInput.value).toBe('synced-secret-a');
      expect(keyInput.dataset.isKeyring).toBe('false');
      expect(keyringChk.checked).toBe(false);
    });

    it('preserves queued snapshot on round-trip switch and syncs key UI when upgrading plaintext key or falling back from keyring', async () => {
      let resolveGetKeyring!: (val: string) => void;
      let resolveStoreKeyring!: () => void;
      let rejectStoreKeyring!: (err: Error) => void;
      let storeShouldReject = false;
      const keyringStore = new Map<string, string>([['ProvA', 'secret-a']]);

      const invokeSpy = vi.fn().mockImplementation((cmd: string, args: any) => {
        if (cmd === 'get_keyring_credential') {
          return new Promise<string>(res => {
            resolveGetKeyring = res;
          });
        }
        if (cmd === 'delete_keyring_credential') {
          keyringStore.delete(args.providerName);
          return Promise.resolve(undefined);
        }
        if (cmd === 'store_keyring_credential') {
          if (storeShouldReject) {
            return new Promise<void>((_res, rej) => {
              rejectStoreKeyring = rej;
            });
          }
          return new Promise<void>(res => {
            resolveStoreKeyring = () => {
              keyringStore.set(args.providerName, args.key);
              res();
            };
          });
        }
        return Promise.resolve(undefined);
      });
      (globalThis as any).window.__TAURI__ = { core: { invoke: invokeSpy } };

      const provSelect = makeEl('select', 'opt-translateAiProvider');
      provSelect.value = 'ProvA';
      makeEl('select', 'opt-translateAiModel');
      makeEl('div', 'provider-manager-card');
      const urlInput = makeEl('input', 'mgr-provider-url');
      makeEl('select', 'mgr-provider-format');
      const keyInput = makeEl('input', 'mgr-provider-key');
      keyInput.nextElementSibling = makeEl('button');
      const keyringChk = makeEl('input', 'mgr-provider-use-keyring');
      makeEl('textarea', 'mgr-provider-prompt');

      // Part 1: Queued URL edit behind opt-out must survive round-trip ProvA -> ProvB -> ProvA
      setSettingsState({
        translateAiProvider: 'ProvA',
        translateAiProviders: JSON.stringify([
          { name: 'ProvA', baseUrl: 'https://a.example/v1', apiKey: '__KEYRING__', useKeyring: true, models: [] },
          { name: 'ProvB', baseUrl: 'https://b.example/v1', apiKey: '__KEYRING__', useKeyring: true, models: [] }
        ])
      });
      setupTranslationEventListeners();
      onProviderChanged('general', true);

      keyringChk.checked = false;
      const optOutPromise = saveActiveProviderGeneral(true);

      urlInput.value = 'https://a.example/v2';
      (urlInput.listeners.input || []).forEach((fn: any) => fn({ target: urlInput }));
      const queuedUrlPromise = saveActiveProviderGeneral(true);

      provSelect.value = 'ProvB';
      onProviderChanged('general', true);
      provSelect.value = 'ProvA';
      onProviderChanged('general', true);
      expect(urlInput.value).toBe('https://a.example/v1');

      resolveGetKeyring('secret-a');
      await Promise.all([optOutPromise, queuedUrlPromise]);

      let provA = JSON.parse(getSettingsState().translateAiProviders).find((p: any) => p.name === 'ProvA');
      expect(provA.baseUrl).toBe('https://a.example/v2');
      expect(provA.apiKey).toBe('secret-a');
      expect(provA.useKeyring).toBe(false);
      expect(urlInput.value).toBe('https://a.example/v2');
      expect(keyInput.value).toBe('secret-a');
      expect(keyInput.dataset.isKeyring).toBe('false');

      // Part 2: Plaintext ProvA ('sk-old') upgraded to keyring ('sk-new') during round-trip ProvA -> ProvB -> ProvA
      setSettingsState({
        translateAiProvider: 'ProvA',
        translateAiProviders: JSON.stringify([
          { name: 'ProvA', baseUrl: 'https://a.example/v2', apiKey: 'sk-old', useKeyring: false, models: [] },
          { name: 'ProvB', baseUrl: 'https://b.example/v1', apiKey: '__KEYRING__', useKeyring: true, models: [] }
        ])
      });
      onProviderChanged('general', true);
      expect(keyInput.value).toBe('sk-old');

      keyInput.value = 'sk-new';
      (keyInput.listeners.input || []).forEach((fn: any) => fn({ target: keyInput }));
      keyringChk.checked = true;
      const upgradePromise = saveActiveProviderGeneral(true);

      provSelect.value = 'ProvB';
      onProviderChanged('general', true);
      provSelect.value = 'ProvA';
      onProviderChanged('general', true);
      expect(keyInput.value).toBe('sk-old');
      expect(keyInput.dataset.isKeyring).toBe('false');

      resolveStoreKeyring();
      await upgradePromise;

      // Key UI must mask and switch to isKeyring='true' so later URL saves don't overwrite 'sk-new' with 'sk-old'
      expect(keyInput.value).toBe('••••••••••••••••');
      expect(keyInput.dataset.isKeyring).toBe('true');
      expect(keyringChk.checked).toBe(true);
      expect(keyringStore.get('ProvA')).toBe('sk-new');

      urlInput.value = 'https://a.example/v3';
      await saveActiveProviderGeneral(true);
      expect(keyringStore.get('ProvA')).toBe('sk-new');

      // Part 3: Keyring store fails/falls back during round-trip ProvA -> ProvB -> ProvA
      storeShouldReject = true;
      setSettingsState({
        translateAiProvider: 'ProvA',
        translateAiProviders: JSON.stringify([
          { name: 'ProvA', baseUrl: 'https://a.example/v3', apiKey: '__KEYRING__', useKeyring: true, models: [] },
          { name: 'ProvB', baseUrl: 'https://b.example/v1', apiKey: '__KEYRING__', useKeyring: true, models: [] }
        ])
      });
      onProviderChanged('general', true);

      keyInput.value = 'sk-fallback-after-return';
      (keyInput.listeners.input || []).forEach((fn: any) => fn({ target: keyInput }));
      const fallbackPromise = saveActiveProviderGeneral(true);

      provSelect.value = 'ProvB';
      onProviderChanged('general', true);
      provSelect.value = 'ProvA';
      onProviderChanged('general', true);
      expect(keyInput.value).toBe('••••••••••••••••');
      expect(keyInput.dataset.isKeyring).toBe('true');

      rejectStoreKeyring(new Error('Keyring locked'));
      await fallbackPromise;

      provA = JSON.parse(getSettingsState().translateAiProviders).find((p: any) => p.name === 'ProvA');
      expect(provA.apiKey).toBe('sk-fallback-after-return');
      expect(provA.useKeyring).toBe(false);
      expect(keyInput.value).toBe('sk-fallback-after-return');
      expect(keyInput.dataset.isKeyring).toBe('false');
      expect(keyringChk.checked).toBe(false);
    });

    it('prevents stale togglePasswordVisibility error toast after keyring opt-out, reverts failed opt-out checkbox despite concurrent edits, and coalesces concurrent flushes', async () => {
      let rejectEyeKeyring!: (err: Error) => void;
      let resolveOptOutKeyring!: (val: string) => void;
      let rejectOptOutKeyring!: (err: Error) => void;
      let mode: 'eye-vs-optout' | 'failed-optout' | 'flush' = 'eye-vs-optout';
      let resolveFlushStore!: () => void;

      const invokeSpy = vi.fn().mockImplementation((cmd: string) => {
        if (cmd === 'get_keyring_credential') {
          if (mode === 'eye-vs-optout') {
            if (!rejectEyeKeyring) {
              return new Promise<string>((_res, rej) => {
                rejectEyeKeyring = rej;
              });
            }
            return new Promise<string>(res => {
              resolveOptOutKeyring = res;
            });
          }
          if (mode === 'failed-optout') {
            return new Promise<string>((_res, rej) => {
              rejectOptOutKeyring = rej;
            });
          }
        }
        if (cmd === 'store_keyring_credential') {
          return new Promise<void>(res => {
            resolveFlushStore = res;
          });
        }
        return Promise.resolve(undefined);
      });
      (globalThis as any).window.__TAURI__ = { core: { invoke: invokeSpy } };

      const provSelect = makeEl('select', 'opt-translateAiProvider');
      provSelect.value = 'ProvA';
      makeEl('select', 'opt-translateAiModel');
      makeEl('div', 'provider-manager-card');
      const urlInput = makeEl('input', 'mgr-provider-url');
      makeEl('select', 'mgr-provider-format');
      const keyInput = makeEl('input', 'mgr-provider-key');
      const eyeBtn = makeEl('button');
      keyInput.nextElementSibling = eyeBtn;
      const keyringChk = makeEl('input', 'mgr-provider-use-keyring');
      makeEl('textarea', 'mgr-provider-prompt');

      setSettingsState({
        translateAiProvider: 'ProvA',
        translateAiProviders: JSON.stringify([
          { name: 'ProvA', baseUrl: 'https://a.example/v1', apiKey: '__KEYRING__', useKeyring: true, models: [] }
        ])
      });
      setupTranslationEventListeners();
      onProviderChanged('general', true);

      // Case 1: Eye click in flight -> user opts out of keyring -> stale eye rejection must NOT set keyringError or notify
      const eyePromise = togglePasswordVisibility('mgr-provider-key', eyeBtn);
      keyringChk.checked = false;
      const optOutPromise = saveActiveProviderGeneral(true);

      resolveOptOutKeyring('migrated-secret');
      await optOutPromise;
      expect(keyInput.value).toBe('migrated-secret');
      expect(keyInput.dataset.isKeyring).toBe('false');

      ((globalThis as any).window.showNotification as any).mockClear();
      rejectEyeKeyring(new Error('Credential was deleted'));
      await eyePromise;

      expect(keyInput.dataset.keyringError).toBeUndefined();
      expect(eyeBtn.disabled).toBe(false);
      expect((globalThis as any).window.showNotification).not.toHaveBeenCalledWith(expect.any(String), 'error');

      // Case 2: Failed opt-out reverts keyringChk.checked even if another field was edited concurrently
      mode = 'failed-optout';
      setSettingsState({
        translateAiProvider: 'ProvA',
        translateAiProviders: JSON.stringify([
          { name: 'ProvA', baseUrl: 'https://a.example/v1', apiKey: '__KEYRING__', useKeyring: true, models: [] }
        ])
      });
      onProviderChanged('general', true);
      keyringChk.checked = false;
      const failedOptOut = saveActiveProviderGeneral(true);

      urlInput.value = 'https://a.example/v2';
      (urlInput.listeners.input || []).forEach((fn: any) => fn({ target: urlInput }));

      rejectOptOutKeyring(new Error('Keyring locked'));
      await failedOptOut;
      expect(keyringChk.checked).toBe(true);

      // Case 3: Concurrent flushPendingProviderGeneralChanges calls coalesce and flush mid-flush edits
      mode = 'flush';
      invokeSpy.mockClear();
      keyInput.value = 'sk-first';
      (keyInput.listeners.input || []).forEach((fn: any) => fn({ target: keyInput }));

      const flush1 = flushPendingProviderGeneralChanges();
      const flush2 = flushPendingProviderGeneralChanges();
      expect(flush1).toBe(flush2);

      // Edit URL while first store_keyring_credential is in flight -> same flush loop picks it up without redundant keyring write
      urlInput.value = 'https://a.example/v3';
      (urlInput.listeners.input || []).forEach((fn: any) => fn({ target: urlInput }));

      resolveFlushStore();
      const flushed = await flush1;
      expect(flushed).toBe(true);
      expect(hasPendingProviderGeneralChanges()).toBe(false);
      expect(invokeSpy.mock.calls.filter((c: any[]) => c[0] === 'store_keyring_credential')).toHaveLength(1);

      const provA = JSON.parse(getSettingsState().translateAiProviders)[0];
      expect(provA.baseUrl).toBe('https://a.example/v3');
      expect(provA.apiKey).toBe('__KEYRING__');
    });

    it('does not revert opt-out checkbox over a newly typed key on keyring failure and preserves re-check keyring intent across provider switch', async () => {
      let rejectOptOutKeyring!: (err: Error) => void;
      let resolveOptOutKeyring!: (val: string) => void;
      let mode: 'failed-optout-new-key' | 'optout-recheck-switch' = 'failed-optout-new-key';
      const keyringStore = new Map<string, string>([['ProvA', 'secret-a']]);

      const invokeSpy = vi.fn().mockImplementation((cmd: string, args: any) => {
        if (cmd === 'get_keyring_credential') {
          if (mode === 'failed-optout-new-key') {
            return new Promise<string>((_res, rej) => {
              rejectOptOutKeyring = rej;
            });
          }
          return new Promise<string>(res => {
            resolveOptOutKeyring = res;
          });
        }
        if (cmd === 'delete_keyring_credential') {
          keyringStore.delete(args.providerName);
          return Promise.resolve(undefined);
        }
        if (cmd === 'store_keyring_credential') {
          keyringStore.set(args.providerName, args.key);
          return Promise.resolve(undefined);
        }
        return Promise.resolve(undefined);
      });
      (globalThis as any).window.__TAURI__ = { core: { invoke: invokeSpy } };

      const provSelect = makeEl('select', 'opt-translateAiProvider');
      provSelect.value = 'ProvA';
      makeEl('select', 'opt-translateAiModel');
      makeEl('div', 'provider-manager-card');
      makeEl('input', 'mgr-provider-url');
      makeEl('select', 'mgr-provider-format');
      const keyInput = makeEl('input', 'mgr-provider-key');
      keyInput.nextElementSibling = makeEl('button');
      const keyringChk = makeEl('input', 'mgr-provider-use-keyring');
      makeEl('textarea', 'mgr-provider-prompt');

      setSettingsState({
        translateAiProvider: 'ProvA',
        translateAiProviders: JSON.stringify([
          { name: 'ProvA', baseUrl: 'https://a.example/v1', apiKey: '__KEYRING__', useKeyring: true, models: [] },
          { name: 'ProvB', baseUrl: 'https://b.example/v1', apiKey: '__KEYRING__', useKeyring: true, models: [] }
        ])
      });
      setupTranslationEventListeners();
      onProviderChanged('general', true);

      // Case 1: Opt-out starts, user types a replacement plaintext key with keyring unchecked, then old opt-out fails
      keyringChk.checked = false;
      const failedOptOut = saveActiveProviderGeneral(true);

      keyInput.value = 'sk-user-replacement';
      (keyInput.listeners.input || []).forEach((fn: any) => fn({ target: keyInput }));
      const saveNewKey = saveActiveProviderGeneral(true);

      rejectOptOutKeyring(new Error('Old entry missing'));
      await Promise.all([failedOptOut, saveNewKey]);

      expect(keyringChk.checked).toBe(false);
      expect(keyInput.value).toBe('sk-user-replacement');
      expect(keyInput.dataset.isKeyring).toBe('false');
      expect(invokeSpy).not.toHaveBeenCalledWith('store_keyring_credential', {
        providerName: 'ProvA',
        key: 'sk-user-replacement'
      });
      let provA = JSON.parse(getSettingsState().translateAiProviders).find((p: any) => p.name === 'ProvA');
      expect(provA.apiKey).toBe('sk-user-replacement');
      expect(provA.useKeyring).toBe(false);

      // Case 2: Opt-out starts, user re-checks keyring and immediately switches to ProvB before opt-out settles
      mode = 'optout-recheck-switch';
      invokeSpy.mockClear();
      keyringStore.set('ProvA', 'secret-a');
      setSettingsState({
        translateAiProvider: 'ProvA',
        translateAiProviders: JSON.stringify([
          { name: 'ProvA', baseUrl: 'https://a.example/v1', apiKey: '__KEYRING__', useKeyring: true, models: [] },
          { name: 'ProvB', baseUrl: 'https://b.example/v1', apiKey: '__KEYRING__', useKeyring: true, models: [] }
        ])
      });
      onProviderChanged('general', true);

      keyringChk.checked = false;
      const optOutPromise = saveActiveProviderGeneral(true);

      keyringChk.checked = true;
      const recheckPromise = saveActiveProviderGeneral(true);

      provSelect.value = 'ProvB';
      onProviderChanged('general', true);

      resolveOptOutKeyring('secret-a');
      await Promise.all([optOutPromise, recheckPromise]);

      expect(provSelect.value).toBe('ProvB');
      expect(keyInput.value).toBe('••••••••••••••••');
      expect(keyInput.dataset.isKeyring).toBe('true');
      expect(keyringStore.get('ProvA')).toBe('secret-a');
      provA = JSON.parse(getSettingsState().translateAiProviders).find((p: any) => p.name === 'ProvA');
      expect(provA.apiKey).toBe('__KEYRING__');
      expect(provA.useKeyring).toBe(true);
    });

    it('syncs opt-out checkbox across round-trip + concurrent edit, reverts opt-out checkbox if eye reveal succeeded before opt-out failed, and propagates false from flush', async () => {
      let resolveOptOutKeyring!: (val: string) => void;
      let rejectOptOutKeyring!: (err: Error) => void;
      let resolveEyeKeyring!: (val: string) => void;
      let mode: 'roundtrip-edit' | 'eye-ok-optout-fail' | 'flush-false' = 'roundtrip-edit';
      const keyringStore = new Map<string, string>([['ProvA', 'secret-a']]);

      const invokeSpy = vi.fn().mockImplementation((cmd: string, args: any) => {
        if (cmd === 'get_keyring_credential') {
          if (mode === 'roundtrip-edit') {
            return new Promise<string>(res => {
              resolveOptOutKeyring = res;
            });
          }
          if (mode === 'eye-ok-optout-fail') {
            if (!rejectOptOutKeyring) {
              return new Promise<string>((_res, rej) => {
                rejectOptOutKeyring = rej;
              });
            }
            return new Promise<string>(res => {
              resolveEyeKeyring = res;
            });
          }
        }
        if (cmd === 'delete_keyring_credential') {
          keyringStore.delete(args.providerName);
          return Promise.resolve(undefined);
        }
        if (cmd === 'store_keyring_credential') {
          keyringStore.set(args.providerName, args.key);
          return Promise.resolve(undefined);
        }
        return Promise.resolve(undefined);
      });
      (globalThis as any).window.__TAURI__ = { core: { invoke: invokeSpy } };

      const provSelect = makeEl('select', 'opt-translateAiProvider');
      provSelect.value = 'ProvA';
      makeEl('select', 'opt-translateAiModel');
      makeEl('div', 'provider-manager-card');
      const urlInput = makeEl('input', 'mgr-provider-url');
      makeEl('select', 'mgr-provider-format');
      const keyInput = makeEl('input', 'mgr-provider-key');
      const eyeBtn = makeEl('button');
      keyInput.nextElementSibling = eyeBtn;
      const keyringChk = makeEl('input', 'mgr-provider-use-keyring');
      makeEl('textarea', 'mgr-provider-prompt');

      setSettingsState({
        translateAiProvider: 'ProvA',
        translateAiProviders: JSON.stringify([
          { name: 'ProvA', baseUrl: 'https://a.example/v1', apiKey: '__KEYRING__', useKeyring: true, models: [] },
          { name: 'ProvB', baseUrl: 'https://b.example/v1', apiKey: '__KEYRING__', useKeyring: true, models: [] }
        ])
      });
      setupTranslationEventListeners();
      onProviderChanged('general', true);

      // Case 1: Opt-out -> round-trip (ProvA -> ProvB -> ProvA) -> URL edited while opt-out still pending
      keyringChk.checked = false;
      (keyringChk.listeners.change || []).forEach((fn: any) => fn({ target: keyringChk }));
      await new Promise(r => setTimeout(r, 0));

      provSelect.value = 'ProvB';
      onProviderChanged('general', true);
      provSelect.value = 'ProvA';
      onProviderChanged('general', true);
      expect(keyringChk.checked).toBe(true);

      urlInput.value = 'https://a.example/v2';
      (urlInput.listeners.input || []).forEach((fn: any) => fn({ target: urlInput }));

      resolveOptOutKeyring('secret-a');
      await new Promise(r => setTimeout(r, 0));

      expect(keyInput.value).toBe('secret-a');
      expect(keyInput.dataset.isKeyring).toBe('false');
      expect(keyringChk.checked).toBe(false);

      await saveActiveProviderGeneral(true);
      expect(invokeSpy).not.toHaveBeenCalledWith('store_keyring_credential', expect.anything());
      const provA = JSON.parse(getSettingsState().translateAiProviders).find((p: any) => p.name === 'ProvA');
      expect(provA.baseUrl).toBe('https://a.example/v2');
      expect(provA.apiKey).toBe('secret-a');
      expect(provA.useKeyring).toBe(false);

      // Case 2: Opt-out fails after eye reveal transiently succeeded -> checkbox reverts to true to match useKeyring=true
      mode = 'eye-ok-optout-fail';
      keyringStore.set('ProvA', 'secret-a');
      setSettingsState({
        translateAiProvider: 'ProvA',
        translateAiProviders: JSON.stringify([
          { name: 'ProvA', baseUrl: 'https://a.example/v1', apiKey: '__KEYRING__', useKeyring: true, models: [] }
        ])
      });
      onProviderChanged('general', true);

      keyringChk.checked = false;
      const failedOptOut = saveActiveProviderGeneral(true);
      const eyeReveal = togglePasswordVisibility('mgr-provider-key', eyeBtn);

      resolveEyeKeyring('secret-a');
      await eyeReveal;
      expect(keyInput.value).toBe('secret-a');
      expect(keyInput.dataset.loadedKey).toBe('secret-a');

      rejectOptOutKeyring(new Error('Keyring locked'));
      await failedOptOut;
      expect(keyringChk.checked).toBe(true);
      const provAAfterFail = JSON.parse(getSettingsState().translateAiProviders)[0];
      expect(provAAfterFail.apiKey).toBe('__KEYRING__');
      expect(provAAfterFail.useKeyring).toBe(true);

      // Case 3: flushPendingProviderGeneralChanges returns false when in-flight save fails and nothing is dirty
      mode = 'flush-false';
      onProviderChanged('general', true);
      urlInput.value = '';
      const inFlightFail = saveActiveProviderGeneral(true);
      const flushPromise = flushPendingProviderGeneralChanges();
      expect(flushPromise).not.toBeNull();
      const [saveResult, flushResult] = await Promise.all([inFlightFail, flushPromise!]);
      expect(saveResult).toBe(false);
      expect(flushResult).toBe(false);
    });

    it('handles fetchActiveProviderModels across round-trip switches while respecting newer fetches and manual model edits', async () => {
      const fetchResolvers: Array<(val: any) => void> = [];
      const invokeSpy = vi.fn().mockImplementation((cmd: string) => {
        if (cmd === 'fetch_provider_models') {
          return new Promise(res => {
            fetchResolvers.push(res);
          });
        }
        return Promise.resolve(undefined);
      });
      (globalThis as any).window.__TAURI__ = { core: { invoke: invokeSpy } };

      const provSelect = makeEl('select', 'opt-translateAiProvider');
      provSelect.value = 'ProvA';
      makeEl('select', 'opt-translateAiModel');
      makeEl('div', 'provider-manager-card');
      makeEl('input', 'mgr-provider-url');
      makeEl('select', 'mgr-provider-format');
      makeEl('input', 'mgr-provider-key');
      makeEl('input', 'mgr-provider-use-keyring');
      makeEl('textarea', 'mgr-provider-prompt');
      const fetchBtn = makeEl('button', 'mgr-btn-fetch-models');
      fetchBtn.innerHTML = '<span>Fetch</span>';

      setSettingsState({
        translateAiProvider: 'ProvA',
        translateAiModel: '',
        translateAiProviders: JSON.stringify([
          { name: 'ProvA', baseUrl: 'https://a.example/v1', apiKey: 'key-a', useKeyring: false, models: [] },
          { name: 'ProvB', baseUrl: 'https://b.example/v1', apiKey: 'key-b', useKeyring: false, models: [] }
        ])
      });
      onProviderChanged('models', true);

      // Case 1: Round-trip ProvA -> ProvB -> ProvA without manual edits persists ProvA models cleanly
      const fetch1 = fetchActiveProviderModels();
      provSelect.value = 'ProvB';
      onProviderChanged('models', true);
      provSelect.value = 'ProvA';
      onProviderChanged('models', true);

      fetchResolvers[0]([{ id: 'a-roundtrip-model', contextWindow: 128000 }]);
      await fetch1;

      expect(translationProviders.getModels().map(m => m.id)).toEqual(['a-roundtrip-model']);
      let provA = JSON.parse(getSettingsState().translateAiProviders).find((p: any) => p.name === 'ProvA');
      expect(provA.models.map((m: any) => m.id)).toEqual(['a-roundtrip-model']);

      // Case 2: Round-trip followed by manual edit on ProvA drops stale fetch result without clobbering manual model
      const fetch2 = fetchActiveProviderModels();
      provSelect.value = 'ProvB';
      onProviderChanged('models', true);
      provSelect.value = 'ProvA';
      onProviderChanged('models', true);
      addManualModelRow('manual-custom-model', 64000, 'None', false, false);
      await saveActiveProviderModels(true, true, 'ProvA');

      fetchResolvers[1]([{ id: 'stale-fetched-model', contextWindow: 128000 }]);
      await fetch2;

      expect(translationProviders.getModels().map(m => m.id)).toEqual(['manual-custom-model', 'a-roundtrip-model']);
      provA = JSON.parse(getSettingsState().translateAiProviders).find((p: any) => p.name === 'ProvA');
      expect(provA.models.map((m: any) => m.id)).toEqual(['manual-custom-model', 'a-roundtrip-model']);
    });

    it('preserves opt-out after round-trip with eye reveal or queued switch without explicit keyring re-check, and resolves flush to false on save rejection', async () => {
      let resolveOptOutKeyring!: (val: string) => void;
      const keyringStore = new Map<string, string>([['ProvA', 'secret-a']]);

      const invokeSpy = vi.fn().mockImplementation((cmd: string, args: any) => {
        if (cmd === 'get_keyring_credential') {
          if (args.providerName === 'ProvA' && !resolveOptOutKeyring) {
            return new Promise<string>(res => {
              resolveOptOutKeyring = res;
            });
          }
          return Promise.resolve(keyringStore.get(args.providerName) || '');
        }
        if (cmd === 'delete_keyring_credential') {
          keyringStore.delete(args.providerName);
          return Promise.resolve(undefined);
        }
        if (cmd === 'store_keyring_credential') {
          keyringStore.set(args.providerName, args.key);
          return Promise.resolve(undefined);
        }
        return Promise.resolve(undefined);
      });
      (globalThis as any).window.__TAURI__ = { core: { invoke: invokeSpy } };

      const provSelect = makeEl('select', 'opt-translateAiProvider');
      provSelect.value = 'ProvA';
      makeEl('select', 'opt-translateAiModel');
      makeEl('div', 'provider-manager-card');
      const urlInput = makeEl('input', 'mgr-provider-url');
      makeEl('select', 'mgr-provider-format');
      const keyInput = makeEl('input', 'mgr-provider-key');
      const eyeBtn = makeEl('button');
      keyInput.nextElementSibling = eyeBtn;
      const keyringChk = makeEl('input', 'mgr-provider-use-keyring');
      makeEl('textarea', 'mgr-provider-prompt');

      // Case 1: Opt-out -> round-trip -> eye reveal -> URL edit -> opt-out settles -> URL save must keep useKeyring=false
      setSettingsState({
        translateAiProvider: 'ProvA',
        translateAiProviders: JSON.stringify([
          { name: 'ProvA', baseUrl: 'https://a.example/v1', apiKey: '__KEYRING__', useKeyring: true, models: [] },
          { name: 'ProvB', baseUrl: 'https://b.example/v1', apiKey: '__KEYRING__', useKeyring: true, models: [] }
        ])
      });
      setupTranslationEventListeners();
      onProviderChanged('general', true);

      keyringChk.checked = false;
      (keyringChk.listeners.change || []).forEach((fn: any) => fn({ target: keyringChk }));
      await new Promise(r => setTimeout(r, 0));

      provSelect.value = 'ProvB';
      onProviderChanged('general', true);
      provSelect.value = 'ProvA';
      onProviderChanged('general', true);
      expect(keyringChk.checked).toBe(true);

      await togglePasswordVisibility('mgr-provider-key', eyeBtn);
      expect(keyInput.value).toBe('secret-a');
      expect(keyInput.dataset.loadedKey).toBe('secret-a');
      expect(keyInput.dataset.isKeyring).toBe('false');

      urlInput.value = 'https://a.example/v2';
      (urlInput.listeners.input || []).forEach((fn: any) => fn({ target: urlInput }));

      const optOutResolver1 = resolveOptOutKeyring;
      resolveOptOutKeyring = undefined as any;
      optOutResolver1('secret-a');
      await new Promise(r => setTimeout(r, 0));

      expect(keyringChk.checked).toBe(false);
      expect(keyInput.dataset.loadedKey).toBeUndefined();
      expect(keyInput.value).toBe('secret-a');

      await saveActiveProviderGeneral(true);
      expect(invokeSpy).not.toHaveBeenCalledWith('store_keyring_credential', expect.anything());
      let provA = JSON.parse(getSettingsState().translateAiProviders).find((p: any) => p.name === 'ProvA');
      expect(provA.baseUrl).toBe('https://a.example/v2');
      expect(provA.apiKey).toBe('secret-a');
      expect(provA.useKeyring).toBe(false);

      // Case 2: Opt-out -> round-trip -> URL edit & switch to ProvB without touching keyringChk -> opt-out settles -> queued URL save preserves opt-out
      invokeSpy.mockClear();
      resolveOptOutKeyring = undefined as any;
      keyringStore.set('ProvA', 'secret-a');
      setSettingsState({
        translateAiProvider: 'ProvA',
        translateAiProviders: JSON.stringify([
          { name: 'ProvA', baseUrl: 'https://a.example/v1', apiKey: '__KEYRING__', useKeyring: true, models: [] },
          { name: 'ProvB', baseUrl: 'https://b.example/v1', apiKey: '__KEYRING__', useKeyring: true, models: [] }
        ])
      });
      onProviderChanged('general', true);

      keyringChk.checked = false;
      (keyringChk.listeners.change || []).forEach((fn: any) => fn({ target: keyringChk }));
      await new Promise(r => setTimeout(r, 0));

      provSelect.value = 'ProvB';
      onProviderChanged('general', true);
      provSelect.value = 'ProvA';
      onProviderChanged('general', true);

      urlInput.value = 'https://a.example/v3';
      (urlInput.listeners.input || []).forEach((fn: any) => fn({ target: urlInput }));
      const queuedUrlSave = saveActiveProviderGeneral(true);

      provSelect.value = 'ProvB';
      onProviderChanged('general', true);

      const optOutResolver2 = resolveOptOutKeyring;
      resolveOptOutKeyring = undefined as any;
      optOutResolver2('secret-a');
      await queuedUrlSave;

      expect(invokeSpy).not.toHaveBeenCalledWith('store_keyring_credential', expect.anything());
      provA = JSON.parse(getSettingsState().translateAiProviders).find((p: any) => p.name === 'ProvA');
      expect(provA.baseUrl).toBe('https://a.example/v3');
      expect(provA.apiKey).toBe('secret-a');
      expect(provA.useKeyring).toBe(false);

      // Case 3: Explicit re-check after round-trip still restores keyring intent across switch
      invokeSpy.mockClear();
      resolveOptOutKeyring = undefined as any;
      keyringStore.set('ProvA', 'secret-a');
      setSettingsState({
        translateAiProvider: 'ProvA',
        translateAiProviders: JSON.stringify([
          { name: 'ProvA', baseUrl: 'https://a.example/v1', apiKey: '__KEYRING__', useKeyring: true, models: [] },
          { name: 'ProvB', baseUrl: 'https://b.example/v1', apiKey: '__KEYRING__', useKeyring: true, models: [] }
        ])
      });
      provSelect.value = 'ProvA';
      onProviderChanged('general', true);

      keyringChk.checked = false;
      (keyringChk.listeners.change || []).forEach((fn: any) => fn({ target: keyringChk }));
      await new Promise(r => setTimeout(r, 0));

      provSelect.value = 'ProvB';
      onProviderChanged('general', true);
      provSelect.value = 'ProvA';
      onProviderChanged('general', true);

      keyringChk.checked = false;
      (keyringChk.listeners.change || []).forEach((fn: any) => fn({ target: keyringChk }));
      keyringChk.checked = true;
      (keyringChk.listeners.change || []).forEach((fn: any) => fn({ target: keyringChk }));

      provSelect.value = 'ProvB';
      onProviderChanged('general', true);

      const optOutResolver3 = resolveOptOutKeyring;
      resolveOptOutKeyring = undefined as any;
      optOutResolver3('secret-a');
      await new Promise(r => setTimeout(r, 0));

      expect(invokeSpy).toHaveBeenCalledWith('store_keyring_credential', {
        providerName: 'ProvA',
        key: 'secret-a'
      });
      provA = JSON.parse(getSettingsState().translateAiProviders).find((p: any) => p.name === 'ProvA');
      expect(provA.apiKey).toBe('__KEYRING__');
      expect(provA.useKeyring).toBe(true);

      // Case 4: flushPendingProviderGeneralChanges resolves to false if saveCurrentSettings rejects
      const prevSaveSettings = (globalThis as any).window.saveCurrentSettings;
      provSelect.value = 'ProvA';
      onProviderChanged('general', true);
      (globalThis as any).window.saveCurrentSettings = vi.fn().mockRejectedValue(new Error('Disk full'));
      try {
        urlInput.value = 'https://a.example/v4';
        (urlInput.listeners.input || []).forEach((fn: any) => fn({ target: urlInput }));
        const flushPromise = flushPendingProviderGeneralChanges();
        expect(flushPromise).not.toBeNull();
        await expect(flushPromise!).resolves.toBe(false);
      } finally {
        (globalThis as any).window.saveCurrentSettings = prevSaveSettings;
      }
    });

    it('flushes pending debounced model edits before fetchActiveProviderModels, handles keyring/error round-trips, and suppresses opt-out error toast if provider was deleted', async () => {
      let resolveKeyring!: (val: string) => void;
      let rejectKeyring!: (err: Error) => void;
      let resolveFetch!: (val: any) => void;
      let rejectFetch!: (err: Error) => void;
      let mode: 'debounced-fetch' | 'keyring-roundtrip' | 'fetch-error-roundtrip' | 'deleted-optout-fail' = 'debounced-fetch';

      const invokeSpy = vi.fn().mockImplementation((cmd: string, args: any) => {
        if (cmd === 'get_keyring_credential') {
          if (mode === 'keyring-roundtrip') {
            return new Promise<string>(res => {
              resolveKeyring = res;
            });
          }
          if (mode === 'deleted-optout-fail') {
            return new Promise<string>((_res, rej) => {
              rejectKeyring = rej;
            });
          }
          return Promise.resolve(`secret-${args.providerName}`);
        }
        if (cmd === 'fetch_provider_models') {
          if (mode === 'debounced-fetch' || mode === 'keyring-roundtrip') {
            return new Promise(res => {
              resolveFetch = res;
            });
          }
          if (mode === 'fetch-error-roundtrip') {
            return new Promise((_res, rej) => {
              rejectFetch = rej;
            });
          }
        }
        return Promise.resolve(undefined);
      });
      (globalThis as any).window.__TAURI__ = { core: { invoke: invokeSpy } };

      const provSelect = makeEl('select', 'opt-translateAiProvider');
      provSelect.value = 'ProvA';
      makeEl('select', 'opt-translateAiModel');
      makeEl('div', 'provider-manager-card');
      makeEl('input', 'mgr-provider-url');
      makeEl('select', 'mgr-provider-format');
      const keyInput = makeEl('input', 'mgr-provider-key');
      keyInput.nextElementSibling = makeEl('button');
      const keyringChk = makeEl('input', 'mgr-provider-use-keyring');
      makeEl('textarea', 'mgr-provider-prompt');
      const fetchBtn = makeEl('button', 'mgr-btn-fetch-models');
      fetchBtn.innerHTML = '<span>Fetch</span>';
      const tbody = makeEl('tbody', 'mgr-models-tbody');

      // Case 1: Pending 200ms debounced model edit is flushed before fetchActiveProviderModels builds existingMap
      const modelOld: ModelObject = {
        id: 'old-alias',
        contextWindow: 128000,
        reasoning: 'High',
        supportsReasoning: true,
        enabled: false
      };
      setSettingsState({
        translateAiProvider: 'ProvA',
        translateAiModel: '',
        translateAiProviders: JSON.stringify([
          { name: 'ProvA', baseUrl: 'https://a.example/v1', apiKey: 'key-a', useKeyring: false, models: [modelOld] },
          { name: 'ProvB', baseUrl: 'https://b.example/v1', apiKey: 'key-b', useKeyring: false, models: [] }
        ])
      });
      onProviderChanged('models', true);

      const row = createModelRowElement(translationProviders.getModels()[0], false, 0);
      tbody.appendChild(row);
      (row as any)._idDisplay.listeners.dblclick[0]({ stopPropagation: () => {} });
      const renameInput = (row as any)._replacedInput;
      renameInput.value = 'gpt-4o';
      renameInput.listeners.keydown[0]({ key: 'Enter', preventDefault: () => {} });

      // Trigger fetch immediately within the 200ms debounce window
      const debouncedFetchPromise = fetchActiveProviderModels();
      // Let the 200ms debounce window elapse before fetch resolves
      await new Promise(r => setTimeout(r, 230));
      resolveFetch([{ id: 'gpt-4o', contextWindow: 128000, supports_reasoning: true }]);
      await debouncedFetchPromise;

      let provA = JSON.parse(getSettingsState().translateAiProviders).find((p: any) => p.name === 'ProvA');
      expect(provA.models).toHaveLength(1);
      expect(provA.models[0].id).toBe('gpt-4o');
      expect(provA.models[0].reasoning).toBe('High');
      expect(provA.models[0].enabled).toBe(false);

      // Case 2: Keyring-backed fetchActiveProviderModels survives ProvA -> ProvB -> ProvA round-trip
      mode = 'keyring-roundtrip';
      setSettingsState({
        translateAiProvider: 'ProvA',
        translateAiModel: '',
        translateAiProviders: JSON.stringify([
          { name: 'ProvA', baseUrl: 'https://a.example/v1', apiKey: '__KEYRING__', useKeyring: true, models: [] },
          { name: 'ProvB', baseUrl: 'https://b.example/v1', apiKey: 'key-b', useKeyring: false, models: [] }
        ])
      });
      onProviderChanged('models', true);

      const keyringFetchPromise = fetchActiveProviderModels();
      provSelect.value = 'ProvB';
      onProviderChanged('models', true);
      provSelect.value = 'ProvA';
      onProviderChanged('models', true);

      resolveKeyring('secret-a');
      await new Promise(r => setTimeout(r, 0));
      expect(invokeSpy).toHaveBeenCalledWith('fetch_provider_models', {
        baseUrl: 'https://a.example/v1',
        apiKey: 'secret-a',
        apiFormat: 'Chat completions'
      });

      resolveFetch([{ id: 'a-keyring-roundtrip', contextWindow: 128000 }]);
      await keyringFetchPromise;
      provA = JSON.parse(getSettingsState().translateAiProviders).find((p: any) => p.name === 'ProvA');
      expect(provA.models.map((m: any) => m.id)).toEqual(['a-keyring-roundtrip']);

      // Case 3: Round-trip ProvA -> ProvB -> ProvA surfaces fetch error toast when back on ProvA
      mode = 'fetch-error-roundtrip';
      ((globalThis as any).window.showNotification as any).mockClear();
      setSettingsState({
        translateAiProvider: 'ProvA',
        translateAiModel: '',
        translateAiProviders: JSON.stringify([
          { name: 'ProvA', baseUrl: 'https://a.example/v1', apiKey: 'key-a', useKeyring: false, models: [] },
          { name: 'ProvB', baseUrl: 'https://b.example/v1', apiKey: 'key-b', useKeyring: false, models: [] }
        ])
      });
      onProviderChanged('models', true);

      const errFetchPromise = fetchActiveProviderModels();
      provSelect.value = 'ProvB';
      onProviderChanged('models', true);
      provSelect.value = 'ProvA';
      onProviderChanged('models', true);

      rejectFetch(new Error('Upstream 503'));
      await errFetchPromise;
      expect((globalThis as any).window.showNotification).toHaveBeenCalledWith(expect.any(String), 'error');

      // Case 4: Opt-out keyring rejection after provider is deleted aborts silently without error toast
      mode = 'deleted-optout-fail';
      ((globalThis as any).window.showNotification as any).mockClear();
      const prevConfirmModal = (globalThis as any).window.showConfirmModal;
      (globalThis as any).window.showConfirmModal = vi.fn().mockResolvedValue(true);
      try {
        setSettingsState({
          translateAiProvider: 'ProvA',
          translateAiProviders: JSON.stringify([
            { name: 'ProvA', baseUrl: 'https://a.example/v1', apiKey: '__KEYRING__', useKeyring: true, models: [] },
            { name: 'ProvB', baseUrl: 'https://b.example/v1', apiKey: 'key-b', useKeyring: false, models: [] }
          ])
        });
        onProviderChanged('general', true);

        keyringChk.checked = false;
        const optOutPromise = saveActiveProviderGeneral(true);
        await deleteProviderByName('ProvA');
        rejectKeyring(new Error('Credential already deleted'));

        await expect(optOutPromise).resolves.toBe(false);
        expect((globalThis as any).window.showNotification).not.toHaveBeenCalledWith(expect.any(String), 'error');
      } finally {
        (globalThis as any).window.showConfirmModal = prevConfirmModal;
      }
    });

    it('resets fetch button on catalog-edited keyring early return, preserves revealed/queued round-trip opt-outs, coordinates fetch with in-flight opt-out, and renders live provider grid', async () => {
      let resolveGetKeyring!: (val: string) => void;
      let resolveDeleteKeyring!: () => void;
      let resolveSaveSettings!: () => void;
      const keyringStore = new Map<string, string>([['ProvA', 'secret-a']]);
      let holdGetKeyring = false;
      let holdDeleteKeyring = false;
      let holdSaveSettings = false;

      const invokeSpy = vi.fn().mockImplementation((cmd: string, args: any) => {
        if (cmd === 'get_keyring_credential') {
          if (holdGetKeyring) {
            return new Promise<string>(res => {
              resolveGetKeyring = res;
            });
          }
          return Promise.resolve(keyringStore.get(args.providerName) || '');
        }
        if (cmd === 'delete_keyring_credential') {
          keyringStore.delete(args.providerName);
          if (holdDeleteKeyring) {
            return new Promise<void>(res => {
              resolveDeleteKeyring = res;
            });
          }
          return Promise.resolve(undefined);
        }
        if (cmd === 'store_keyring_credential') {
          keyringStore.set(args.providerName, args.key);
          return Promise.resolve(undefined);
        }
        if (cmd === 'fetch_provider_models') {
          return Promise.resolve([{ id: 'fetched-after-optout', contextWindow: 128000 }]);
        }
        return Promise.resolve(undefined);
      });
      (globalThis as any).window.__TAURI__ = { core: { invoke: invokeSpy } };

      const provSelect = makeEl('select', 'opt-translateAiProvider');
      provSelect.value = 'ProvA';
      makeEl('select', 'opt-translateAiModel');
      makeEl('div', 'provider-manager-card');
      const gridEl = makeEl('div', 'providers-tiles-grid');
      const urlInput = makeEl('input', 'mgr-provider-url');
      makeEl('select', 'mgr-provider-format');
      const keyInput = makeEl('input', 'mgr-provider-key');
      const eyeBtn = makeEl('button');
      keyInput.nextElementSibling = eyeBtn;
      const keyringChk = makeEl('input', 'mgr-provider-use-keyring');
      makeEl('textarea', 'mgr-provider-prompt');
      const fetchBtn = makeEl('button', 'mgr-btn-fetch-models');
      fetchBtn.innerHTML = '<span>Fetch Models</span>';

      // Case 1: Editing models catalog while get_keyring_credential is in-flight resets #mgr-btn-fetch-models
      holdGetKeyring = true;
      setSettingsState({
        translateAiProvider: 'ProvA',
        translateAiModel: '',
        translateAiProviders: JSON.stringify([
          { name: 'ProvA', baseUrl: 'https://a.example/v1', apiKey: '__KEYRING__', useKeyring: true, models: [] },
          { name: 'ProvB', baseUrl: 'https://b.example/v1', apiKey: 'key-b', useKeyring: false, models: [] }
        ])
      });
      setupTranslationEventListeners();
      onProviderChanged('models', true);

      const fetchEarlyReturnPromise = fetchActiveProviderModels();
      expect(fetchBtn.disabled).toBe(true);
      addManualModelRow('manual-during-keyring', 64000, 'None', false, false);
      resolveGetKeyring('secret-a');
      await fetchEarlyReturnPromise;

      expect(fetchBtn.disabled).toBe(false);
      expect(fetchBtn.innerHTML).toBe('<span>Fetch Models</span>');
      expect(invokeSpy).not.toHaveBeenCalledWith('fetch_provider_models', expect.anything());

      // Case 2: Reveal via eye button -> opt-out -> ProvA->ProvB->ProvA while delete_keyring_credential in flight -> queued URL save -> ProvB keeps useKeyring=false
      invokeSpy.mockClear();
      holdGetKeyring = false;
      holdDeleteKeyring = true;
      keyringStore.set('ProvA', 'secret-a');
      setSettingsState({
        translateAiProvider: 'ProvA',
        translateAiProviders: JSON.stringify([
          { name: 'ProvA', baseUrl: 'https://a.example/v1', apiKey: '__KEYRING__', useKeyring: true, models: [] },
          { name: 'ProvB', baseUrl: 'https://b.example/v1', apiKey: 'key-b', useKeyring: false, models: [] }
        ])
      });
      provSelect.value = 'ProvA';
      onProviderChanged('general', true);

      await togglePasswordVisibility('mgr-provider-key', eyeBtn);
      expect(keyInput.value).toBe('secret-a');

      keyringChk.checked = false;
      const revealedOptOutSave = saveActiveProviderGeneral(true);
      await new Promise(r => setTimeout(r, 0));

      provSelect.value = 'ProvB';
      onProviderChanged('general', true);
      provSelect.value = 'ProvA';
      onProviderChanged('general', true);
      expect(keyringChk.checked).toBe(true);
      expect(keyInput.value).toBe('••••••••••••••••');

      urlInput.value = 'https://a.example/v2';
      (urlInput.listeners.input || []).forEach((fn: any) => fn({ target: urlInput }));
      const queuedSave2 = saveActiveProviderGeneral(true);

      provSelect.value = 'ProvB';
      onProviderChanged('general', true);

      resolveDeleteKeyring();
      await Promise.all([revealedOptOutSave, queuedSave2]);

      expect(invokeSpy).not.toHaveBeenCalledWith('store_keyring_credential', expect.anything());
      let provA = JSON.parse(getSettingsState().translateAiProviders).find((p: any) => p.name === 'ProvA');
      expect(provA.baseUrl).toBe('https://a.example/v2');
      expect(provA.apiKey).toBe('secret-a');
      expect(provA.useKeyring).toBe(false);

      // Case 3: Queued masked opt-out + round-trip + concurrent URL edit reveals key/syncs checkbox and preserves opt-out on blur save
      invokeSpy.mockClear();
      holdDeleteKeyring = false;
      holdSaveSettings = true;
      keyringStore.set('ProvA', 'secret-a');
      const prevSaveSettings = (globalThis as any).window.saveCurrentSettings;
      (globalThis as any).window.saveCurrentSettings = vi.fn().mockImplementation(() => {
        if (holdSaveSettings) {
          return new Promise<void>(res => {
            resolveSaveSettings = res;
          });
        }
        return Promise.resolve();
      });

      try {
        setSettingsState({
          translateAiProvider: 'ProvA',
          translateAiProviders: JSON.stringify([
            { name: 'ProvA', baseUrl: 'https://a.example/v1', apiKey: '__KEYRING__', useKeyring: true, models: [] },
            { name: 'ProvB', baseUrl: 'https://b.example/v1', apiKey: 'key-b', useKeyring: false, models: [] }
          ])
        });
        provSelect.value = 'ProvA';
        onProviderChanged('general', true);

        // Save #1 blocks on saveSettings
        urlInput.value = 'https://a.example/v1b';
        (urlInput.listeners.input || []).forEach((fn: any) => fn({ target: urlInput }));
        const save1 = saveActiveProviderGeneral(true);

        // Save #2 (opt-out) queues behind Save #1, then get_keyring_credential also pauses
        holdGetKeyring = true;
        keyringChk.checked = false;
        (keyringChk.listeners.change || []).forEach((fn: any) => fn({ target: keyringChk }));
        const save2 = flushPendingProviderGeneralChanges()!;

        // Round-trip ProvA -> ProvB -> ProvA while Save #1 is still blocking Save #2
        provSelect.value = 'ProvB';
        onProviderChanged('general', true);
        provSelect.value = 'ProvA';
        onProviderChanged('general', true);

        // Edit URL on ProvA without touching keyringChk
        urlInput.value = 'https://a.example/v3';
        (urlInput.listeners.input || []).forEach((fn: any) => fn({ target: urlInput }));

        holdSaveSettings = false;
        resolveSaveSettings();
        await new Promise(r => setTimeout(r, 0));
        resolveGetKeyring('secret-a');
        await Promise.all([save1, save2]);

        expect(keyInput.value).toBe('secret-a');
        expect(keyringChk.checked).toBe(false);

        const save3 = saveActiveProviderGeneral(true);
        await save3;
        expect(invokeSpy).not.toHaveBeenCalledWith('store_keyring_credential', expect.anything());
        provA = JSON.parse(getSettingsState().translateAiProviders).find((p: any) => p.name === 'ProvA');
        expect(provA.baseUrl).toBe('https://a.example/v3');
        expect(provA.apiKey).toBe('secret-a');
        expect(provA.useKeyring).toBe(false);

        // Case 4: fetchActiveProviderModels waits for in-flight opt-out delete_keyring_credential instead of racing get_keyring_credential
        invokeSpy.mockClear();
        holdGetKeyring = false;
        holdDeleteKeyring = true;
        keyringStore.set('ProvA', 'secret-a');
        setSettingsState({
          translateAiProvider: 'ProvA',
          translateAiModel: '',
          translateAiProviders: JSON.stringify([
            { name: 'ProvA', baseUrl: 'https://a.example/v1', apiKey: '__KEYRING__', useKeyring: true, models: [] },
            { name: 'ProvB', baseUrl: 'https://b.example/v1', apiKey: 'key-b', useKeyring: false, models: [] }
          ])
        });
        provSelect.value = 'ProvA';
        onProviderChanged('general', true);

        await togglePasswordVisibility('mgr-provider-key', eyeBtn);
        invokeSpy.mockClear();
        keyringChk.checked = false;
        const optOutInFlight = saveActiveProviderGeneral(true);
        await new Promise(r => setTimeout(r, 0));

        // Reset key input to masked to simulate switching to models or race window; fetch must still wait and read persisted plaintext key
        keyInput.value = '••••••••••••••••';
        const fetchDuringOptOut = fetchActiveProviderModels();
        resolveDeleteKeyring();
        await Promise.all([optOutInFlight, fetchDuringOptOut]);

        expect(invokeSpy).not.toHaveBeenCalledWith('get_keyring_credential', { providerName: 'ProvA' });
        expect(invokeSpy).toHaveBeenCalledWith('fetch_provider_models', {
          baseUrl: 'https://a.example/v1',
          apiKey: 'secret-a',
          apiFormat: 'Chat completions'
        });

        // Case 5: syncSavedProviderUi renders live providers grid even if another provider was deleted while saveSettings was awaiting
        holdSaveSettings = true;
        setSettingsState({
          translateAiProvider: 'ProvA',
          translateAiProviders: JSON.stringify([
            { name: 'ProvA', baseUrl: 'https://a.example/v1', apiKey: 'secret-a', useKeyring: false, models: [] },
            { name: 'ProvB', baseUrl: 'https://b.example/v1', apiKey: 'key-b', useKeyring: false, models: [] }
          ])
        });
        provSelect.value = 'ProvA';
        onProviderChanged('general', true);
        urlInput.value = 'https://a.example/v4';
        const saveWithGridRace = saveActiveProviderGeneral(true);
        await new Promise(r => setTimeout(r, 0));

        // Simulate ProvB removed concurrently before saveSettings resolves
        gridEl.children = [];
        setSettingsState({
          translateAiProvider: 'ProvA',
          translateAiProviders: JSON.stringify([
            { name: 'ProvA', baseUrl: 'https://a.example/v4', apiKey: 'secret-a', useKeyring: false, models: [] }
          ])
        });
        holdSaveSettings = false;
        resolveSaveSettings();
        await saveWithGridRace;

        // Grid should contain 1 provider tile + 1 add-tile = 2 children (not stale 3 children)
        expect(gridEl.children).toHaveLength(2);
        expect(gridEl.children.filter((c: any) => String(c.className).includes('provider-tile-add'))).toHaveLength(1);
      } finally {
        (globalThis as any).window.saveCurrentSettings = prevSaveSettings;
      }
    });

    it('skips redundant table DOM rebuilds on repeated switchProviderTab("models") and renders lazily when hidden during onProviderChanged', () => {
      makeEl('div', 'provider-manager-card');
      const provSelect = makeEl('select', 'opt-translateAiProvider');
      makeEl('select', 'opt-translateAiModel');
      makeEl('div', 'providers-tiles-grid');
      makeEl('div', 'general-placeholder-overlay');
      makeEl('div', 'general-config-fields');
      makeEl('div', 'models-placeholder-overlay');
      makeEl('div', 'models-catalog-fields');
      const tbody = makeEl('div', 'mgr-models-tbody');
      let innerHtmlSetCount = 0;
      const origInnerHtmlDescriptor = Object.getOwnPropertyDescriptor(tbody, 'innerHTML');
      Object.defineProperty(tbody, 'innerHTML', {
        get: () => origInnerHtmlDescriptor?.get?.call(tbody) ?? tbody._innerHTML,
        set: (v: string) => {
          innerHtmlSetCount++;
          tbody.children = [];
          origInnerHtmlDescriptor?.set?.call(tbody, v);
        },
        configurable: true,
      });
      tbody.appendChild = (child: any) => {
        if (child && child.tagName === 'FRAGMENT' && Array.isArray(child.children)) {
          tbody.children.push(...child.children);
        } else {
          tbody.children.push(child);
        }
        return child;
      };
      makeEl('span', 'provider-models-count');
      makeEl('div', 'provider-tab-auto');
      makeEl('div', 'provider-tab-providers');
      makeEl('div', 'provider-tab-general');
      const modelsTab = makeEl('div', 'provider-tab-models');
      modelsTab.style.display = 'none';

      const largeModels = Array.from({ length: 25 }, (_, i) => ({
        id: `openrouter/model-${i}`,
        contextWindow: 128000,
        reasoning: i % 2 === 0 ? 'Medium' : 'None',
        supportsReasoning: i % 2 === 0,
        enabled: true
      }));

      setSettingsState({
        translateAiProvider: 'OpenRouter',
        translateAiModel: 'openrouter/model-0',
        translateAiProviders: JSON.stringify([
          { name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', apiKey: 'k', useKeyring: false, models: largeModels }
        ])
      });

      // When Models tab is hidden, onProviderChanged defers DOM table rendering
      provSelect.value = 'OpenRouter';
      onProviderChanged('general', false);
      expect(innerHtmlSetCount).toBe(0);
      expect(tbody.children).toHaveLength(0);

      // First switch to Models tab renders the table once, using lightweight shared reasoning pickers (0 per-row CustomSelects)
      switchProviderTab('models');
      expect(innerHtmlSetCount).toBe(1);
      expect(tbody.children.length).toBeGreaterThan(0);
      expect((globalThis as any).window.customSelectsMap?.size || 0).toBe(0);

      // Switching away and back without any edits/filter changes must NOT rebuild tbody
      switchProviderTab('general');
      switchProviderTab('models');
      expect(innerHtmlSetCount).toBe(1);
    });

    it('virtualizes #mgr-models-tbody when rendering >50 rows in a scrollable viewport', () => {
      makeEl('div', 'provider-manager-card');
      makeEl('select', 'opt-translateAiProvider');
      makeEl('select', 'opt-translateAiModel');
      makeEl('div', 'models-placeholder-overlay');
      makeEl('div', 'models-catalog-fields');
      const tbody = makeEl('div', 'mgr-models-tbody');
      tbody.clientHeight = 360;
      tbody.scrollTop = 0;
      tbody.appendChild = (child: any) => {
        if (child && child.tagName === 'FRAGMENT' && Array.isArray(child.children)) {
          tbody.children.push(...child.children);
        } else {
          tbody.children.push(child);
        }
        return child;
      };
      const origInnerHtmlDescriptor = Object.getOwnPropertyDescriptor(tbody, 'innerHTML');
      Object.defineProperty(tbody, 'innerHTML', {
        get: () => origInnerHtmlDescriptor?.get?.call(tbody) ?? tbody._innerHTML,
        set: (v: string) => {
          tbody.children = [];
          origInnerHtmlDescriptor?.set?.call(tbody, v);
        },
        configurable: true,
      });

      const models = Array.from({ length: 420 }, (_, i) => ({
        id: `openrouter/model-${i}`,
        contextWindow: 128000,
        reasoning: 'None',
        supportsReasoning: false,
        enabled: true
      }));
      setSettingsState({
        translateAiProvider: 'OpenRouter',
        translateAiModel: 'openrouter/model-0',
        translateAiProviders: JSON.stringify([
          { name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', apiKey: 'k', useKeyring: false, models }
        ])
      });

      translationProviders.setPageSize('all');
      renderModelsRegistryTable({ name: 'OpenRouter', models });

      expect(tbody.classList.contains('is-virtualized')).toBe(true);
      const renderedRows = tbody.children.filter((c: any) => c.classList?.contains('model-data-row'));
      const spacers = tbody.children.filter((c: any) => c.classList?.contains('models-virtual-spacer'));
      expect(spacers).toHaveLength(2);
      expect(renderedRows.length).toBeGreaterThan(0);
      expect(renderedRows.length).toBeLessThan(35);

      // Restore default page size
      translationProviders.setPageSize(20);
    });

    it('keeps #mgr-models-tbody virtualized when recovering from empty filter state and defers DOM build while #panel-settings is inactive', () => {
      const settingsPanel = makeEl('section', 'panel-settings');
      const translationGroup = makeEl('div', 'group-translation');
      translationGroup.classList.add('active');
      makeEl('div', 'provider-manager-card');
      makeEl('select', 'opt-translateAiProvider');
      makeEl('select', 'opt-translateAiModel');
      makeEl('div', 'models-placeholder-overlay');
      makeEl('div', 'models-catalog-fields');
      const searchInput = makeEl('input', 'mgr-models-search');
      const emptyState = makeEl('div', 'mgr-models-empty-state');
      const headEl = makeEl('div', 'models-table-head');
      const tbody = makeEl('div', 'mgr-models-tbody');
      tbody.className = 'models-table-body';
      const origQuerySelector = (globalThis as any).document.querySelector;
      (globalThis as any).document.querySelector = (sel: string) => {
        if (sel === '.models-table-head') return headEl;
        if (sel === '.models-table-body') return tbody;
        return origQuerySelector?.(sel) ?? null;
      };
      Object.defineProperty(tbody, 'clientHeight', {
        get: () => (tbody.style.display === 'none' ? 0 : 360),
        configurable: true,
      });
      tbody.scrollTop = 0;
      tbody.appendChild = (child: any) => {
        if (child && child.tagName === 'FRAGMENT' && Array.isArray(child.children)) {
          tbody.children.push(...child.children);
        } else {
          tbody.children.push(child);
        }
        return child;
      };
      const origInnerHtmlDescriptor = Object.getOwnPropertyDescriptor(tbody, 'innerHTML');
      Object.defineProperty(tbody, 'innerHTML', {
        get: () => origInnerHtmlDescriptor?.get?.call(tbody) ?? tbody._innerHTML,
        set: (v: string) => {
          tbody.children = [];
          origInnerHtmlDescriptor?.set?.call(tbody, v);
        },
        configurable: true,
      });
      makeEl('div', 'provider-tab-auto');
      makeEl('div', 'provider-tab-providers');
      makeEl('div', 'provider-tab-general');
      const modelsTab = makeEl('div', 'provider-tab-models');
      modelsTab.style.display = 'block';

      const models = Array.from({ length: 420 }, (_, i) => ({
        id: `openrouter/model-${i}`,
        contextWindow: 128000,
        reasoning: 'None',
        supportsReasoning: false,
        enabled: true
      }));
      setSettingsState({
        translateAiProvider: 'OpenRouter',
        translateAiModel: 'openrouter/model-0',
        translateAiProviders: JSON.stringify([
          { name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', apiKey: 'k', useKeyring: false, models }
        ])
      });

      translationProviders.setPageSize('all');

      // 1. While #panel-settings is inactive, applyModelsFilterAndRender must defer without building 420 rows
      translationProviders.setModels(models);
      applyModelsFilterAndRender(0);
      expect(tbody.children).toHaveLength(0);

      // 2. Activating Settings and switching to Models tab renders virtualized window
      settingsPanel.classList.add('active');
      switchProviderTab('models');
      expect(tbody.classList.contains('is-virtualized')).toBe(true);
      expect(tbody.children.filter((c: any) => c.classList?.contains('model-data-row')).length).toBeLessThan(35);

      // 3. Filtering to 0 matches hides tbody (clientHeight becomes 0)
      searchInput.value = 'no-such-model-xyz';
      applyModelsFilterAndRender(0);
      expect(tbody.style.display).toBe('none');
      expect(emptyState.style.display).toBe('flex');
      expect(headEl.style.display).toBe('none');

      // 4. Clearing search must unhide tbody BEFORE measuring clientHeight so virtualization stays active
      searchInput.value = '';
      applyModelsFilterAndRender(0);
      expect(tbody.style.display).toBe('block');
      expect(tbody.classList.contains('is-virtualized')).toBe(true);
      expect(tbody.children.filter((c: any) => c.classList?.contains('model-data-row')).length).toBeLessThan(35);

      translationProviders.setPageSize(20);
    });

    it('preserves keyboard focus on the active virtualized model row when scrolling shifts the rendered window', () => {
      makeEl('div', 'provider-manager-card');
      makeEl('select', 'opt-translateAiProvider');
      makeEl('select', 'opt-translateAiModel');
      makeEl('div', 'models-placeholder-overlay');
      makeEl('div', 'models-catalog-fields');
      const tbody = makeEl('div', 'mgr-models-tbody');
      tbody.clientHeight = 360;
      tbody.scrollTop = 0;
      tbody.contains = (node: any) =>
        tbody.children.some((c: any) => c === node || (Array.isArray(c.children) && c.children.includes(node)));
      tbody.appendChild = (child: any) => {
        if (child && child.tagName === 'FRAGMENT' && Array.isArray(child.children)) {
          tbody.children.push(...child.children);
        } else {
          tbody.children.push(child);
        }
        return child;
      };
      const origInnerHtmlDescriptor = Object.getOwnPropertyDescriptor(tbody, 'innerHTML');
      Object.defineProperty(tbody, 'innerHTML', {
        get: () => origInnerHtmlDescriptor?.get?.call(tbody) ?? tbody._innerHTML,
        set: (v: string) => {
          tbody.children = [];
          origInnerHtmlDescriptor?.set?.call(tbody, v);
        },
        configurable: true,
      });

      const models = Array.from({ length: 200 }, (_, i) => ({
        id: `openrouter/model-${i}`,
        contextWindow: 128000,
        reasoning: 'None',
        supportsReasoning: false,
        enabled: true
      }));
      setSettingsState({
        translateAiProvider: 'OpenRouter',
        translateAiModel: 'openrouter/model-0',
        translateAiProviders: JSON.stringify([
          { name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', apiKey: 'k', useKeyring: false, models }
        ])
      });

      const prevCreateElement = (globalThis as any).document.createElement;
      (globalThis as any).document.createElement = (tag: string) => {
        const el = prevCreateElement(tag);
        el.focus = () => {
          (globalThis as any).document.activeElement = el;
        };
        return el;
      };
      const prevRaf = (globalThis as any).requestAnimationFrame;
      (globalThis as any).requestAnimationFrame = (cb: () => void) => {
        cb();
        return 1;
      };
      try {
        translationProviders.setPageSize('all');
        renderModelsRegistryTable({ name: 'OpenRouter', models });

        const targetRow = tbody.children.find((c: any) => c.dataset?.modelId === 'openrouter/model-10');
        expect(targetRow).toBeTruthy();
        targetRow.focus();

        // Scroll slightly so window shifts (model-10 remains inside overscan window)
        tbody.scrollTop = 450;
        (tbody.listeners.scroll || []).forEach((fn: any) => fn({ type: 'scroll' }));

        const recreatedRow = tbody.children.find((c: any) => c.dataset?.modelId === 'openrouter/model-10');
        expect(recreatedRow).toBeTruthy();
        expect(recreatedRow).not.toBe(targetRow);
        expect((globalThis as any).document.activeElement).toBe(recreatedRow);
      } finally {
        (globalThis as any).document.createElement = prevCreateElement;
        (globalThis as any).requestAnimationFrame = prevRaf;
        (globalThis as any).document.activeElement = null;
        translationProviders.setPageSize(20);
      }
    });

    it('resets scrollTop and active sort before rendering addManualModelRow and changeModelsPage in a virtualized table', () => {
      vi.useFakeTimers();
      makeEl('div', 'provider-manager-card');
      makeEl('select', 'opt-translateAiProvider');
      makeEl('select', 'opt-translateAiModel');
      makeEl('div', 'models-placeholder-overlay');
      makeEl('div', 'models-catalog-fields');
      const countBadge = makeEl('span', 'provider-models-count');
      const tbody = makeEl('div', 'mgr-models-tbody');
      tbody.clientHeight = 360;
      tbody.scrollTop = 0;
      tbody.appendChild = (child: any) => {
        if (child && child.tagName === 'FRAGMENT' && Array.isArray(child.children)) {
          tbody.children.push(...child.children);
        } else {
          tbody.children.push(child);
        }
        return child;
      };
      const origInnerHtmlDescriptor = Object.getOwnPropertyDescriptor(tbody, 'innerHTML');
      Object.defineProperty(tbody, 'innerHTML', {
        get: () => origInnerHtmlDescriptor?.get?.call(tbody) ?? tbody._innerHTML,
        set: (v: string) => {
          tbody.children = [];
          origInnerHtmlDescriptor?.set?.call(tbody, v);
        },
        configurable: true,
      });

      const models = Array.from({ length: 200 }, (_, i) => ({
        id: `openrouter/model-${String(i).padStart(3, '0')}`,
        contextWindow: 128000,
        reasoning: 'None',
        supportsReasoning: false,
        enabled: true
      }));
      setSettingsState({
        translateAiProvider: 'OpenRouter',
        translateAiModel: 'openrouter/model-000',
        translateAiProviders: JSON.stringify([
          { name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', apiKey: 'k', useKeyring: false, models }
        ])
      });

      const focusedInputSpy = vi.fn();
      const prevQuerySelector = (globalThis as any).document.querySelector;
      (globalThis as any).document.querySelector = (sel: string) => {
        if (sel === '#mgr-models-tbody .model-id-input') {
          const firstRow = tbody.children.find((c: any) => c.classList?.contains('model-data-row'));
          const inputEl = firstRow?.querySelector?.('.model-id-input') || null;
          if (inputEl) inputEl.focus = focusedInputSpy;
          return inputEl;
        }
        return prevQuerySelector?.(sel) ?? null;
      };

      try {
        // 1. Page change from scrolled bottom of page 1 mounts page 2 from row 0 immediately
        translationProviders.setPageSize(100);
        renderModelsRegistryTable({ name: 'OpenRouter', models });
        tbody.scrollTop = 3600;
        changeModelsPage(1);
        expect(tbody.scrollTop).toBe(0);
        const page2FirstRow = tbody.children.find((c: any) => c.classList?.contains('model-data-row'));
        expect(page2FirstRow?.dataset?.modelId).toBe('openrouter/model-100');

        // 2. addManualModelRow after sorting descending & scrolling down resets scrollTop and focuses blank input at row 0
        translationProviders.setPageSize('all');
        renderModelsRegistryTable({ name: 'OpenRouter', models });
        toggleSortModels('id'); // asc
        toggleSortModels('id'); // desc ('openrouter/model-199' first)
        expect(translationProviders.getSortCol()).toBe('id');
        tbody.scrollTop = 4500;

        addManualModelRow('', 200000, 'None', false, true);
        expect(tbody.scrollTop).toBe(0);
        expect(translationProviders.getSortCol()).toBeNull();
        expect(countBadge.textContent).toBe('201');
        const topRow = tbody.children.find((c: any) => c.classList?.contains('model-data-row'));
        expect(topRow?.dataset?.modelId).toBe('');
        expect(topRow?.querySelector?.('.model-id-input')).toBeTruthy();

        vi.advanceTimersByTime(60);
        expect(focusedInputSpy).toHaveBeenCalledTimes(1);
      } finally {
        (globalThis as any).document.querySelector = prevQuerySelector;
        vi.useRealTimers();
        translationProviders.setPageSize(20);
      }
    });

    it('never highlights a blank manual row on empty modelId and refreshes active row highlights in syncTranslationSettingsViewIfVisible', () => {
      const settingsPanel = makeEl('section', 'panel-settings');
      settingsPanel.classList.add('active');
      const translationGroup = makeEl('div', 'group-translation');
      translationGroup.classList.add('active');
      makeEl('div', 'provider-manager-card');
      makeEl('select', 'opt-translateAiProvider');
      makeEl('select', 'opt-translateAiModel');
      makeEl('div', 'models-placeholder-overlay');
      makeEl('div', 'models-catalog-fields');
      const tbody = makeEl('div', 'mgr-models-tbody');
      tbody.appendChild = (child: any) => {
        if (child && child.tagName === 'FRAGMENT' && Array.isArray(child.children)) {
          tbody.children.push(...child.children);
        } else {
          tbody.children.push(child);
        }
        return child;
      };
      const origInnerHtmlDescriptor = Object.getOwnPropertyDescriptor(tbody, 'innerHTML');
      Object.defineProperty(tbody, 'innerHTML', {
        get: () => origInnerHtmlDescriptor?.get?.call(tbody) ?? tbody._innerHTML,
        set: (v: string) => {
          tbody.children = [];
          origInnerHtmlDescriptor?.set?.call(tbody, v);
        },
        configurable: true,
      });
      makeEl('div', 'provider-tab-auto');
      makeEl('div', 'provider-tab-providers');
      makeEl('div', 'provider-tab-general');
      const modelsTab = makeEl('div', 'provider-tab-models');
      modelsTab.style.display = 'block';

      const models = [
        { id: '', contextWindow: 200000, reasoning: 'None', supportsReasoning: false, enabled: true },
        { id: 'gpt-4o', contextWindow: 128000, reasoning: 'None', supportsReasoning: false, enabled: true },
        { id: 'claude-sonnet', contextWindow: 200000, reasoning: 'None', supportsReasoning: false, enabled: true }
      ];
      setSettingsState({
        translateAiProvider: 'OpenAI',
        translateAiModel: 'gpt-4o',
        translateAiProviders: JSON.stringify([
          { name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', apiKey: 'k', useKeyring: false, models }
        ])
      });

      renderModelsRegistryTable({ name: 'OpenAI', models });

      // Clearing active model ID must NOT highlight the blank draft row
      syncActiveModelSelectionUI('');
      const blankRow = tbody.children.find((c: any) => c.dataset?.modelId === '');
      expect(blankRow?.classList.contains('active-model-row')).toBe(false);

      // Direct settingsState change while hidden updates highlights when syncTranslationSettingsViewIfVisible runs
      settingsPanel.classList.remove('active');
      getSettingsState().translateAiModel = 'claude-sonnet';
      settingsPanel.classList.add('active');
      syncTranslationSettingsViewIfVisible();

      const sonnetRow = tbody.children.find((c: any) => c.dataset?.modelId === 'claude-sonnet');
      expect(sonnetRow?.classList.contains('active-model-row')).toBe(true);
    });

    it('syncProviderModelsFromSettings defers table DOM build when #group-translation is hidden while keeping badge counts accurate', () => {
      const settingsPanel = makeEl('section', 'panel-settings');
      settingsPanel.classList.add('active');
      const translationGroup = makeEl('div', 'group-translation'); // inactive
      makeEl('div', 'provider-manager-card');
      makeEl('select', 'opt-translateAiProvider');
      makeEl('select', 'opt-translateAiModel');
      makeEl('div', 'models-placeholder-overlay');
      makeEl('div', 'models-catalog-fields');
      const countBadge = makeEl('span', 'provider-models-count');
      const tbody = makeEl('div', 'mgr-models-tbody');
      let innerHtmlSetCount = 0;
      const origInnerHtmlDescriptor = Object.getOwnPropertyDescriptor(tbody, 'innerHTML');
      Object.defineProperty(tbody, 'innerHTML', {
        get: () => origInnerHtmlDescriptor?.get?.call(tbody) ?? tbody._innerHTML,
        set: (v: string) => {
          innerHtmlSetCount++;
          tbody.children = [];
          origInnerHtmlDescriptor?.set?.call(tbody, v);
        },
        configurable: true,
      });
      tbody.appendChild = (child: any) => {
        if (child && child.tagName === 'FRAGMENT' && Array.isArray(child.children)) {
          tbody.children.push(...child.children);
        } else {
          tbody.children.push(child);
        }
        return child;
      };
      const modelsTab = makeEl('div', 'provider-tab-models');
      modelsTab.style.display = 'block';

      setSettingsState({
        translateAiProvider: 'OpenAI',
        translateAiModel: 'gpt-4o',
        translateAiProviders: JSON.stringify([
          {
            name: 'OpenAI',
            baseUrl: 'https://api.openai.com/v1',
            apiKey: 'k',
            useKeyring: false,
            models: [
              { id: 'gpt-4o', contextWindow: 128000, enabled: true },
              { id: 'gpt-4o-mini', contextWindow: 128000, enabled: true }
            ]
          }
        ])
      });

      syncProviderModelsFromSettings();
      expect(countBadge.textContent).toBe('2');
      expect(innerHtmlSetCount).toBe(0);
      expect(tbody.children).toHaveLength(0);

      // Showing #group-translation renders the deferred table on sync
      translationGroup.classList.add('active');
      syncTranslationSettingsViewIfVisible();
      expect(innerHtmlSetCount).toBe(1);
      expect(tbody.children.length).toBe(2);
    });

    it('preserves dirty state if a concurrent layout mutation occurs while setActiveModelFromTable is saving', async () => {
      const settingsPanel = makeEl('section', 'panel-settings');
      settingsPanel.classList.add('active');
      const translationGroup = makeEl('div', 'group-translation');
      translationGroup.classList.add('active');
      makeEl('div', 'provider-manager-card');
      makeEl('select', 'opt-translateAiProvider');
      makeEl('select', 'opt-translateAiModel');
      makeEl('div', 'models-placeholder-overlay');
      makeEl('div', 'models-catalog-fields');
      const tbody = makeEl('div', 'mgr-models-tbody');
      let innerHtmlSetCount = 0;
      const origInnerHtmlDescriptor = Object.getOwnPropertyDescriptor(tbody, 'innerHTML');
      Object.defineProperty(tbody, 'innerHTML', {
        get: () => origInnerHtmlDescriptor?.get?.call(tbody) ?? tbody._innerHTML,
        set: (v: string) => {
          innerHtmlSetCount++;
          tbody.children = [];
          origInnerHtmlDescriptor?.set?.call(tbody, v);
        },
        configurable: true,
      });
      tbody.appendChild = (child: any) => {
        if (child && child.tagName === 'FRAGMENT' && Array.isArray(child.children)) {
          tbody.children.push(...child.children);
        } else {
          tbody.children.push(child);
        }
        return child;
      };
      makeEl('div', 'provider-tab-auto');
      makeEl('div', 'provider-tab-providers');
      makeEl('div', 'provider-tab-general');
      const modelsTab = makeEl('div', 'provider-tab-models');
      modelsTab.style.display = 'block';

      const models = [
        { id: 'model-a', contextWindow: 128000, reasoning: 'None', supportsReasoning: false, enabled: true },
        { id: 'model-b', contextWindow: 128000, reasoning: 'None', supportsReasoning: false, enabled: true }
      ];
      setSettingsState({
        translateAiProvider: 'OpenAI',
        translateAiModel: 'model-a',
        translateAiProviders: JSON.stringify([
          { name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', apiKey: 'k', useKeyring: false, models }
        ])
      });

      renderModelsRegistryTable({ name: 'OpenAI', models });
      expect(innerHtmlSetCount).toBe(1);

      let resolveSave!: () => void;
      const prevSaveSettings = (globalThis as any).window.saveCurrentSettings;
      let saveCalls = 0;
      (globalThis as any).window.saveCurrentSettings = () => {
        saveCalls++;
        if (saveCalls === 1) {
          return new Promise<void>(res => {
            resolveSave = res;
          });
        }
        return Promise.resolve();
      };

      try {
        const activationPromise = setActiveModelFromTable('model-b');
        // Concurrent user action while saveCurrentSettings is in flight marks table dirty while hidden
        settingsPanel.classList.remove('active');
        filterModelsTable(0);
        settingsPanel.classList.add('active');
        resolveSave();
        await activationPromise;

        // Switching to Models tab must detect preserved dirty flag and re-render
        const beforeSwitchRenders = innerHtmlSetCount;
        switchProviderTab('models');
        expect(innerHtmlSetCount).toBe(beforeSwitchRenders + 1);
      } finally {
        (globalThis as any).window.saveCurrentSettings = prevSaveSettings;
      }
    });

    it('scrolls focused options into view during keyboard navigation on #shared-model-reasoning-options', () => {
      const docListeners: Record<string, ((e: any) => void)[]> = {};
      const bodyChildren: any[] = [];
      const prevCreateElement = (globalThis as any).document.createElement;
      const prevDocAdd = (globalThis as any).document.addEventListener;
      const prevDocRemove = (globalThis as any).document.removeEventListener;
      const prevDocBody = (globalThis as any).document.body;
      const prevDocEl = (globalThis as any).document.documentElement;
      const prevWinAdd = (globalThis as any).window.addEventListener;
      const prevWinRemove = (globalThis as any).window.removeEventListener;
      const prevInnerH = (globalThis as any).window.innerHeight;
      const prevInnerW = (globalThis as any).window.innerWidth;

      let sharedMenu: any = null;
      (globalThis as any).document.documentElement = { style: { zoom: '1' } };
      (globalThis as any).document.body = {
        appendChild: (node: any) => {
          node.isConnected = true;
          bodyChildren.push(node);
          if (node.id === 'shared-model-reasoning-options') sharedMenu = node;
          return node;
        }
      };
      (globalThis as any).document.addEventListener = (type: string, fn: any) => {
        docListeners[type] = docListeners[type] || [];
        if (!docListeners[type].includes(fn)) docListeners[type].push(fn);
      };
      (globalThis as any).document.removeEventListener = (type: string, fn: any) => {
        docListeners[type] = (docListeners[type] || []).filter(f => f !== fn);
      };
      (globalThis as any).window.addEventListener = vi.fn();
      (globalThis as any).window.removeEventListener = vi.fn();
      (globalThis as any).window.innerHeight = 180;
      (globalThis as any).window.innerWidth = 800;

      const addClassListToggle = (node: any) => {
        if (node?.classList && typeof node.classList.toggle !== 'function') {
          node.classList.toggle = (cls: string, force?: boolean) => {
            const shouldAdd = force !== undefined ? Boolean(force) : !node.classList.contains(cls);
            if (shouldAdd) node.classList.add(cls);
            else node.classList.remove(cls);
            return shouldAdd;
          };
        }
      };

      (globalThis as any).document.createElement = (tag: string) => {
        const el = prevCreateElement(tag);
        addClassListToggle(el);
        const origSetInnerHtml = Object.getOwnPropertyDescriptor(el, 'innerHTML')?.set;
        Object.defineProperty(el, 'innerHTML', {
          get: () => el._innerHTML,
          set: (v: string) => {
            origSetInnerHtml?.call(el, v);
            if (v.includes('model-reasoning-picker')) {
              const picker = makeEl('div');
              addClassListToggle(picker);
              picker.className = 'custom-select-container model-reasoning-picker';
              picker.dataset.reasoning = 'None';
              const trigger = makeEl('button');
              addClassListToggle(trigger);
              trigger.className = 'custom-select-trigger model-reasoning-trigger';
              trigger.getBoundingClientRect = () => ({ left: 100, top: 20, bottom: 50, width: 110 });
              const valSpan = makeEl('span');
              valSpan.className = 'custom-select-value';
              picker.querySelector = (s: string) => (s === '.custom-select-value' ? valSpan : null);
              el._picker = picker;
              el._trigger = trigger;
            }
          },
          configurable: true
        });
        const origQuerySelector = el.querySelector;
        el.querySelector = (s: string) => {
          if (s === '.model-reasoning-picker') return el._picker || null;
          if (s === '.model-reasoning-trigger') return el._trigger || null;
          return origQuerySelector.call(el, s);
        };
        const origQueryAll = el.querySelectorAll;
        el.querySelectorAll = (s: string) => {
          if (s === '.custom-select-option') {
            return el.children.filter((c: any) => c.classList?.contains('custom-select-option'));
          }
          return origQueryAll.call(el, s);
        };
        return el;
      };

      try {
        const row = createModelRowElement(
          { id: 'o3-mini', contextWindow: 200000, reasoning: 'None', supportsReasoning: true, enabled: true },
          false,
          0
        );
        const trigger = row.querySelector('.model-reasoning-trigger') as any;
        expect(trigger).toBeTruthy();

        // Open menu via keyboard
        (trigger.listeners.keydown || []).forEach((fn: any) =>
          fn({ key: 'Enter', preventDefault: () => {}, stopPropagation: () => {} })
        );
        expect(sharedMenu).toBeTruthy();

        // Configure scrollable geometry on the shared menu options
        sharedMenu.clientHeight = 100;
        sharedMenu.scrollTop = 0;
        sharedMenu.children.forEach((opt: any, idx: number) => {
          opt.offsetTop = idx * 32;
          opt.offsetHeight = 32;
        });

        // Pressing End jumps to last option ('Ultra') and scrolls it into view
        (docListeners.keydown || []).forEach(fn =>
          fn({ key: 'End', preventDefault: () => {}, stopPropagation: () => {} })
        );
        expect(sharedMenu.scrollTop).toBeGreaterThan(100);
        expect(trigger.getAttribute('aria-controls')).toBe('shared-model-reasoning-options');
        expect(trigger.getAttribute('aria-activedescendant')).toBe('shared-reasoning-opt-7');

        // Pressing Escape closes cleanly
        (docListeners.keydown || []).forEach(fn =>
          fn({ key: 'Escape', preventDefault: () => {}, stopPropagation: () => {} })
        );
      } finally {
        if (sharedMenu) sharedMenu.isConnected = false;
        (globalThis as any).document.createElement = prevCreateElement;
        (globalThis as any).document.addEventListener = prevDocAdd;
        (globalThis as any).document.removeEventListener = prevDocRemove;
        (globalThis as any).document.body = prevDocBody;
        (globalThis as any).document.documentElement = prevDocEl;
        (globalThis as any).window.addEventListener = prevWinAdd;
        (globalThis as any).window.removeEventListener = prevWinRemove;
        (globalThis as any).window.innerHeight = prevInnerH;
        (globalThis as any).window.innerWidth = prevInnerW;
      }
    });

    it('resets scrollTop when debounced filterModelsTable executes without jumping before debounce completes', () => {
      vi.useFakeTimers();
      makeEl('div', 'provider-manager-card');
      makeEl('select', 'opt-translateAiProvider');
      makeEl('select', 'opt-translateAiModel');
      makeEl('div', 'models-placeholder-overlay');
      makeEl('div', 'models-catalog-fields');
      const searchInput = makeEl('input', 'mgr-models-search');
      const tbody = makeEl('div', 'mgr-models-tbody');
      tbody.clientHeight = 360;
      tbody.scrollTop = 0;
      tbody.appendChild = (child: any) => {
        if (child && child.tagName === 'FRAGMENT' && Array.isArray(child.children)) {
          tbody.children.push(...child.children);
        } else {
          tbody.children.push(child);
        }
        return child;
      };
      const origInnerHtmlDescriptor = Object.getOwnPropertyDescriptor(tbody, 'innerHTML');
      Object.defineProperty(tbody, 'innerHTML', {
        get: () => origInnerHtmlDescriptor?.get?.call(tbody) ?? tbody._innerHTML,
        set: (v: string) => {
          tbody.children = [];
          origInnerHtmlDescriptor?.set?.call(tbody, v);
        },
        configurable: true,
      });

      const models = Array.from({ length: 200 }, (_, i) => ({
        id: `openrouter/model-${i}`,
        contextWindow: 128000,
        reasoning: 'None',
        supportsReasoning: false,
        enabled: true
      }));
      setSettingsState({
        translateAiProvider: 'OpenRouter',
        translateAiModel: 'openrouter/model-0',
        translateAiProviders: JSON.stringify([
          { name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', apiKey: 'k', useKeyring: false, models }
        ])
      });

      try {
        translationProviders.setPageSize('all');
        renderModelsRegistryTable({ name: 'OpenRouter', models });
        tbody.scrollTop = 5400;

        searchInput.value = 'openrouter/model-1';
        filterModelsTable(150);
        // Should not jump scrollTop before the debounce executes
        expect(tbody.scrollTop).toBe(5400);

        vi.advanceTimersByTime(150);
        expect(tbody.scrollTop).toBe(0);
        const firstRendered = tbody.children.find((c: any) => c.classList?.contains('model-data-row'));
        expect(firstRendered?.dataset?.modelId).toBe('openrouter/model-1');
      } finally {
        vi.useRealTimers();
        translationProviders.setPageSize(20);
      }
    });

    it('keeps an active inline-editing row stationary in #mgr-models-tbody while virtual scrolling across the catalog', () => {
      makeEl('div', 'provider-manager-card');
      makeEl('select', 'opt-translateAiProvider');
      makeEl('select', 'opt-translateAiModel');
      makeEl('div', 'models-placeholder-overlay');
      makeEl('div', 'models-catalog-fields');
      const tbody = makeEl('div', 'mgr-models-tbody');
      tbody.clientHeight = 360;
      tbody.scrollTop = 0;

      const expandNode = (child: any): any[] =>
        child && child.tagName === 'FRAGMENT' && Array.isArray(child.children) ? child.children : [child];
      tbody.appendChild = (child: any) => {
        tbody.children.push(...expandNode(child));
        return child;
      };
      tbody.insertBefore = (newChild: any, refChild: any) => {
        const nodes = expandNode(newChild);
        const idx = tbody.children.indexOf(refChild);
        if (idx === -1) {
          tbody.children.push(...nodes);
        } else {
          tbody.children.splice(idx, 0, ...nodes);
        }
        return newChild;
      };
      tbody.removeChild = (child: any) => {
        const idx = tbody.children.indexOf(child);
        if (idx !== -1) tbody.children.splice(idx, 1);
        return child;
      };
      const origInnerHtmlDescriptor = Object.getOwnPropertyDescriptor(tbody, 'innerHTML');
      Object.defineProperty(tbody, 'innerHTML', {
        get: () => origInnerHtmlDescriptor?.get?.call(tbody) ?? tbody._innerHTML,
        set: (v: string) => {
          tbody.children = [];
          origInnerHtmlDescriptor?.set?.call(tbody, v);
        },
        configurable: true,
      });

      const prevCreateElement = (globalThis as any).document.createElement;
      const prevRaf = (globalThis as any).requestAnimationFrame;
      (globalThis as any).requestAnimationFrame = (cb: () => void) => {
        cb();
        return 1;
      };
      (globalThis as any).document.createElement = (tag: string) => {
        const el = prevCreateElement(tag);
        el.closest = (sel: string) => {
          if (sel === '.model-data-row') return el._parentRow || (el.classList?.contains('model-data-row') ? el : null);
          return null;
        };
        const origSetInnerHtml = Object.getOwnPropertyDescriptor(el, 'innerHTML')?.set;
        Object.defineProperty(el, 'innerHTML', {
          get: () => el._innerHTML,
          set: (v: string) => {
            origSetInnerHtml?.call(el, v);
            if (v.includes('model-cell-input')) {
              const inp = makeEl('input');
              inp.className = 'model-cell-input model-id-input';
              inp._parentRow = el;
              inp.closest = (sel: string) => (sel === '.model-data-row' ? el : null);
              el._cellInput = inp;
            }
          },
          configurable: true
        });
        const origQuerySelector = el.querySelector;
        el.querySelector = (s: string) => {
          if (s === '.model-cell-input') return el._cellInput || null;
          return origQuerySelector.call(el, s);
        };
        return el;
      };

      const originalTbodyQuerySelector = tbody.querySelector;
      tbody.querySelector = (sel: string) => {
        if (sel === '.model-cell-input') {
          for (const child of tbody.children) {
            const found = child.querySelector?.('.model-cell-input');
            if (found) return found;
          }
          return null;
        }
        return originalTbodyQuerySelector.call(tbody, sel);
      };

      const models = Array.from({ length: 200 }, (_, i) => ({
        id: `openrouter/model-${i}`,
        contextWindow: 128000,
        reasoning: 'None',
        supportsReasoning: false,
        enabled: true
      }));
      setSettingsState({
        translateAiProvider: 'OpenRouter',
        translateAiModel: 'openrouter/model-0',
        translateAiProviders: JSON.stringify([
          { name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', apiKey: 'k', useKeyring: false, models }
        ])
      });

      try {
        translationProviders.setPageSize('all');
        renderModelsRegistryTable({ name: 'OpenRouter', models });

        // Add blank manual row at index 0 (contains .model-cell-input)
        addManualModelRow('', 200000, 'None', false, false);
        const editingRow = tbody.children.find((c: any) => c.querySelector?.('.model-cell-input'));
        expect(editingRow).toBeTruthy();

        // Scroll far below overscan window: editingRow stays stationary, target window rows mount, and spacer math holds
        tbody.scrollTop = 4500;
        (tbody.listeners.scroll || []).forEach((fn: any) => fn({ type: 'scroll' }));

        expect(tbody.children.includes(editingRow)).toBe(true);
        expect(tbody.children.some((c: any) => c.dataset?.modelId === 'openrouter/model-100')).toBe(true);
        const spacers = tbody.children.filter((c: any) => c.classList?.contains('models-virtual-spacer'));
        expect(spacers).toHaveLength(3);
        const totalSpacerPx = spacers.reduce((sum: number, s: any) => sum + parseInt(s.style.height || '0', 10), 0);
        const mountedRowCount = tbody.children.filter((c: any) => c.classList?.contains('model-data-row')).length;
        expect(totalSpacerPx + mountedRowCount * 45).toBe(201 * 45);

        // Scroll back to top: editingRow stays the same reference inside the top window
        tbody.scrollTop = 0;
        (tbody.listeners.scroll || []).forEach((fn: any) => fn({ type: 'scroll' }));
        expect(tbody.children.find((c: any) => c.classList?.contains('model-data-row'))).toBe(editingRow);
        expect(tbody.children.some((c: any) => c.dataset?.modelId === 'openrouter/model-5')).toBe(true);
      } finally {
        (globalThis as any).document.createElement = prevCreateElement;
        (globalThis as any).requestAnimationFrame = prevRaf;
        translationProviders.setPageSize(20);
      }
    });

    it('clears stale models and updates #provider-models-count when switching to Models tab for an empty or missing provider', () => {
      const settingsPanel = makeEl('section', 'panel-settings');
      settingsPanel.classList.add('active');
      const translationGroup = makeEl('div', 'group-translation');
      translationGroup.classList.add('active');
      makeEl('div', 'provider-manager-card');
      makeEl('select', 'opt-translateAiProvider');
      makeEl('select', 'opt-translateAiModel');
      makeEl('div', 'models-placeholder-overlay');
      makeEl('div', 'models-catalog-fields');
      const countBadge = makeEl('span', 'provider-models-count');
      makeEl('div', 'mgr-models-tbody');
      makeEl('div', 'provider-tab-auto');
      makeEl('div', 'provider-tab-providers');
      makeEl('div', 'provider-tab-general');
      const modelsTab = makeEl('div', 'provider-tab-models');
      modelsTab.style.display = 'none';

      setSettingsState({
        translateAiProvider: 'OpenAI',
        translateAiModel: 'gpt-4o',
        translateAiProviders: JSON.stringify([
          {
            name: 'OpenAI',
            baseUrl: 'https://api.openai.com/v1',
            apiKey: 'k',
            useKeyring: false,
            models: [
              { id: 'gpt-4o', contextWindow: 128000, enabled: true },
              { id: 'gpt-4o-mini', contextWindow: 128000, enabled: true }
            ]
          },
          {
            name: 'EmptyProvider',
            baseUrl: 'https://empty.example/v1',
            apiKey: 'k',
            useKeyring: false,
            models: []
          }
        ])
      });

      renderModelsRegistryTable({
        name: 'OpenAI',
        models: [
          { id: 'gpt-4o', contextWindow: 128000, enabled: true },
          { id: 'gpt-4o-mini', contextWindow: 128000, enabled: true }
        ]
      });
      expect(countBadge.textContent).toBe('2');

      // Mutate active provider directly to EmptyProvider and switch to Models tab
      getSettingsState().translateAiProvider = 'EmptyProvider';
      switchProviderTab('models');
      expect(translationProviders.getModels()).toHaveLength(0);
      expect(countBadge.textContent).toBe('0');

      // Also guard against a dangling provider name not present in translateAiProviders
      getSettingsState().translateAiProvider = 'DeletedProvider';
      switchProviderTab('models');
      expect(translationProviders.getModels()).toHaveLength(0);
      expect(countBadge.textContent).toBe('0');
    });

    it('resets scrollTop when changeModelsPageSize or toggleSortModels re-renders a virtualized table', () => {
      makeEl('div', 'provider-manager-card');
      makeEl('select', 'opt-translateAiProvider');
      makeEl('select', 'opt-translateAiModel');
      makeEl('div', 'models-placeholder-overlay');
      makeEl('div', 'models-catalog-fields');
      const tbody = makeEl('div', 'mgr-models-tbody');
      tbody.clientHeight = 360;
      tbody.scrollTop = 0;
      tbody.appendChild = (child: any) => {
        if (child && child.tagName === 'FRAGMENT' && Array.isArray(child.children)) {
          tbody.children.push(...child.children);
        } else {
          tbody.children.push(child);
        }
        return child;
      };
      const origInnerHtmlDescriptor = Object.getOwnPropertyDescriptor(tbody, 'innerHTML');
      Object.defineProperty(tbody, 'innerHTML', {
        get: () => origInnerHtmlDescriptor?.get?.call(tbody) ?? tbody._innerHTML,
        set: (v: string) => {
          tbody.children = [];
          origInnerHtmlDescriptor?.set?.call(tbody, v);
        },
        configurable: true,
      });

      const models = Array.from({ length: 200 }, (_, i) => ({
        id: `openrouter/model-${String(i).padStart(3, '0')}`,
        contextWindow: 128000,
        reasoning: 'None',
        supportsReasoning: false,
        enabled: true
      }));
      setSettingsState({
        translateAiProvider: 'OpenRouter',
        translateAiModel: 'openrouter/model-000',
        translateAiProviders: JSON.stringify([
          { name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', apiKey: 'k', useKeyring: false, models }
        ])
      });

      try {
        translationProviders.setPageSize('all');
        renderModelsRegistryTable({ name: 'OpenRouter', models });

        // 1. Shrinking page size after scrolling down resets scrollTop and mounts row 0
        tbody.scrollTop = 5400;
        changeModelsPageSize('100');
        expect(tbody.scrollTop).toBe(0);
        const firstAfterResize = tbody.children.find((c: any) => c.classList?.contains('model-data-row'));
        expect(firstAfterResize?.dataset?.modelId).toBe('openrouter/model-000');

        // 2. Sorting after scrolling down resets scrollTop and mounts the first sorted row
        tbody.scrollTop = 3600;
        toggleSortModels('id'); // asc
        toggleSortModels('id'); // desc
        expect(tbody.scrollTop).toBe(0);
        const firstAfterSort = tbody.children.find((c: any) => c.classList?.contains('model-data-row'));
        expect(firstAfterSort?.dataset?.modelId).toBe('openrouter/model-199');
      } finally {
        translationProviders.setPageSize(20);
      }
    });
  });
});
