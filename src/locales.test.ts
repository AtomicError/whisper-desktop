import { describe, expect, it } from 'vitest';
import { ar } from './locales/ar';
import { de } from './locales/de';
import { en } from './locales/en';
import { es } from './locales/es';
import { fa } from './locales/fa';
import { fr } from './locales/fr';
import { it as itLocale } from './locales/it';
import { ja } from './locales/ja';
import { ko } from './locales/ko';
import { pt } from './locales/pt';
import { ru } from './locales/ru';
import { tr } from './locales/tr';
import { zh } from './locales/zh';

describe('locale consistency for speed presets', () => {
  const locales = { ar, de, en, es, fa, fr, it: itLocale, ja, ko, pt, ru, tr, zh };

  for (const [code, dict] of Object.entries(locales)) {
    it(`locale ${code} has all required speed preset keys`, () => {
      expect(dict).toBeDefined();
      const hardsub = (dict as any).hardsub;
      expect(hardsub).toBeDefined();
      expect(typeof hardsub.speedPresetFast).toBe('string');
      expect(hardsub.speedPresetFast.length).toBeGreaterThan(0);
      expect(typeof hardsub.speedPresetMedium).toBe('string');
      expect(hardsub.speedPresetMedium.length).toBeGreaterThan(0);
      expect(typeof hardsub.speedPresetSlow).toBe('string');
      expect(hardsub.speedPresetSlow.length).toBeGreaterThan(0);
      expect(typeof hardsub.playVideo).toBe('string');
      expect(hardsub.playVideo.length).toBeGreaterThan(0);
      expect(typeof hardsub.pauseVideo).toBe('string');
      expect(hardsub.pauseVideo.length).toBeGreaterThan(0);
      expect(typeof hardsub.toggleFullscreen).toBe('string');
      expect(hardsub.toggleFullscreen.length).toBeGreaterThan(0);
      expect(typeof hardsub.exitFullscreen).toBe('string');
      expect(hardsub.exitFullscreen.length).toBeGreaterThan(0);
      expect(typeof hardsub.prevCue).toBe('string');
      expect(hardsub.prevCue.length).toBeGreaterThan(0);
      expect(typeof hardsub.nextCue).toBe('string');
      expect(hardsub.nextCue.length).toBeGreaterThan(0);
      expect(typeof hardsub.muteAudio).toBe('string');
      expect(hardsub.muteAudio.length).toBeGreaterThan(0);
      expect(typeof hardsub.unmuteAudio).toBe('string');
      expect(hardsub.unmuteAudio.length).toBeGreaterThan(0);
      expect(typeof hardsub.videoSeek).toBe('string');
      expect(hardsub.videoSeek.length).toBeGreaterThan(0);
      expect(typeof hardsub.videoVolume).toBe('string');
      expect(hardsub.videoVolume.length).toBeGreaterThan(0);
      expect(typeof hardsub.cueAriaLabel).toBe('string');
      expect(hardsub.cueAriaLabel).toContain('{id}');
      for (const extraKey of [
        'exportAgain',
        'failedLoadSub',
        'studioTabsAria',
        'boxFillColor',
        'verticalAlignAria',
        'horizontalAlignAria',
        'qualityPresetsAria',
        'colorWhite',
        'colorYellow',
        'colorRoyalBlue',
        'colorRed',
        'colorBlack',
        'colorDarkNavy',
        'colorSlate',
        'codecCpuH264',
        'codecCpuH265',
        'codecCpuAv1',
        'codecCpuVp9',
        'codecCpuProRes',
        'codecVtH264',
        'codecVtH265',
        'codecVtProRes',
        'codecNvencH264',
        'codecNvencH265',
        'codecNvencAv1',
        'codecQsvH264',
        'codecQsvH265',
        'codecQsvAv1',
        'codecVaapiH264',
        'codecVaapiH265',
        'codecVaapiAv1',
        'resolutionOriginal',
        'audioCodecCopy',
        'audioCodecAac',
        'audioCodecOpus',
        'audioCodecMp3',
        'audioCodecMute',
        'audioBitrate96',
        'audioBitrate128',
        'audioBitrate192',
        'audioBitrate256',
        'audioBitrate320',
      ]) {
        expect(typeof hardsub[extraKey]).toBe('string');
        expect(hardsub[extraKey].length).toBeGreaterThan(0);
      }
      const toasts = (dict as any).toasts;
      expect(toasts).toBeDefined();
      expect(typeof toasts.openVideoError).toBe('string');
      expect(toasts.openVideoError.length).toBeGreaterThan(0);
      expect(typeof toasts.transcriptSaveError).toBe('string');
      expect(toasts.transcriptSaveError.length).toBeGreaterThan(0);
    });

    it(`locale ${code} has all media metadata specification keys`, () => {
      const transcribe = (dict as any).transcribe;
      expect(transcribe).toBeDefined();
      expect(typeof transcribe.formatVideo).toBe('string');
      expect(transcribe.formatVideo.length).toBeGreaterThan(0);
      expect(typeof transcribe.formatAudio).toBe('string');
      expect(transcribe.formatAudio.length).toBeGreaterThan(0);
      expect(typeof transcribe.formatFile).toBe('string');
      expect(transcribe.formatFile.length).toBeGreaterThan(0);
      expect(typeof transcribe.backendStandard).toBe('string');
      expect(transcribe.backendStandard.length).toBeGreaterThan(0);
      expect(typeof transcribe.backendStatus).toBe('string');
      expect(transcribe.backendStatus).toContain('{backend}');
      expect(transcribe.backendStatus).toContain('{threads}');
      expect(typeof transcribe.unitGB).toBe('string');
      expect(typeof transcribe.unitMB).toBe('string');
      expect(typeof transcribe.unitKB).toBe('string');
      expect(typeof transcribe.unitB).toBe('string');
      expect(typeof transcribe.durationHours).toBe('string');
      expect(typeof transcribe.durationHoursMinutes).toBe('string');
      expect(typeof transcribe.durationHoursMinutesSeconds).toBe('string');
      expect(typeof transcribe.durationMinutesSeconds).toBe('string');
      expect(typeof transcribe.durationMinutes).toBe('string');
      expect(typeof transcribe.durationSeconds).toBe('string');
      expect(typeof transcribe.timecodeTooltip).toBe('string');
      expect(transcribe.timecodeTooltip).toContain('{timecode}');
      expect(typeof transcribe.saveLocationSameAsInput).toBe('string');
      expect(transcribe.saveLocationSameAsInput.length).toBeGreaterThan(0);
      expect(typeof transcribe.saveLocationCustom).toBe('string');
      expect(transcribe.saveLocationCustom.length).toBeGreaterThan(0);

      const translate = (dict as any).translate;
      expect(translate).toBeDefined();
      expect(typeof translate.statusFailed).toBe('string');
      expect(translate.statusFailed.length).toBeGreaterThan(0);
      expect(translate.resumingLines).toContain('{current}');
      expect(translate.resumingLines).toContain('{total}');
      expect(translate.resumingLines).toContain('{file}');
      expect(translate.resumingBatchLines).toContain('{fileIdx}');
      expect(translate.resumingBatchLines).toContain('{totalFiles}');
      expect(translate.cueAriaLabel).toContain('{id}');
      expect(translate.translatedCueAriaLabel).toContain('{id}');
      expect(typeof translate.viewModeAriaLabel).toBe('string');
      expect(translate.viewModeAriaLabel.length).toBeGreaterThan(0);
    });

    it(`locale ${code} has all required transcribe progress and status keys`, () => {
      const transcribe = (dict as any).transcribe;
      expect(transcribe).toBeDefined();
      const requiredKeys = [
        'convertingAudio16k',
        'wavReadyTranscribing',
        'progressTranscribe',
        'aiTranscribingStatus',
        'progressComplete',
        'readyForTranscription',
        'standingBy',
        'cancelled',
        'taskFailed',
        'convertingProgress',
        'batchCompletedSummary',
        'batchExtractionCancelled'
      ];
      for (const key of requiredKeys) {
        expect(typeof transcribe[key]).toBe('string');
        expect(transcribe[key].length).toBeGreaterThan(0);
      }
    });

    it(`locale ${code} formats transcription and translation errors on newlines`, () => {
      const toasts = (dict as any).toasts;
      expect(toasts).toBeDefined();
      expect(toasts.transcriptionError).toContain(':\n{error}');
      expect(toasts.aiTranslateError).toContain(':\n{error}');
      expect(typeof toasts.logsCopiedWhisper).toBe('string');
      expect(typeof toasts.logsCopiedTranslate).toBe('string');
      expect(typeof toasts.logsCopiedFiltered).toBe('string');
      expect(typeof toasts.noMatchingLogsToCopy).toBe('string');
    });

    it(`locale ${code} has all required log scroll keys`, () => {
      const logs = (dict as any).logs;
      expect(logs).toBeDefined();
      const requiredLogKeys = [
        'scrollToBottom',
        'scrollToTop',
        'jumpToBottom',
        'filterGroupAria',
        'scrollControlsAria',
        'searchAria'
      ];
      for (const key of requiredLogKeys) {
        expect(typeof logs[key]).toBe('string');
        expect(logs[key].length).toBeGreaterThan(0);
      }
    });

    it(`locale ${code} has all required GPU hardware spec keys`, () => {
      const models = (dict as any).models;
      expect(models).toBeDefined();
      const requiredGpuKeys = ['gpuNvidia', 'gpuAmd', 'gpuIntel', 'gpuAppleSilicon', 'gpuCpuOnly', 'gpuUnknown'];
      for (const key of requiredGpuKeys) {
        expect(typeof models[key]).toBe('string');
        expect(models[key].length).toBeGreaterThan(0);
      }
      expect(typeof models.expectedSizeKB).toBe('string');
      expect(models.expectedSizeKB).toContain('{size}');
      expect(typeof models.installedSizeKB).toBe('string');
      expect(models.installedSizeKB).toContain('{size}');
      expect(typeof models.catLocalBody).toBe('string');
      expect(models.catLocalBody.length).toBeGreaterThan(0);
      expect(typeof models.emptyLocalTitle).toBe('string');
      expect(models.emptyLocalTitle.length).toBeGreaterThan(0);
      expect(typeof models.emptyLocalDesc).toBe('string');
      expect(models.emptyLocalDesc.length).toBeGreaterThan(0);
      expect(typeof models.searchResultsBanner).toBe('string');
      expect(models.searchResultsBanner).toContain('{count}');
    });

    it(`locale ${code} has all required model recommendation scenario and filter keys`, () => {
      const models = (dict as any).models;
      expect(models).toBeDefined();
      const requiredScenarioKeys = [
        'recFilterUniversal',
        'recFilterEn',
        'recFilterQuant',
        'recFilterUniversalTooltip',
        'recFilterEnTooltip',
        'recFilterQuantTooltip',
        'recRoleEnglish',
        'recRoleQuantized',
        'recTitleEnglish',
        'recTitleQuantized',
        'recReasonBalancedEnEntry',
        'recReasonQualityEnEntry',
        'recReasonFastEnEntry',
        'recReasonBalancedEnBudget',
        'recReasonQualityMediumEnQuant',
        'recReasonQualityMediumEnQ8',
        'recReasonFastEnBudget',
        'recReasonQualityMediumEn',
        'recReasonBalancedEnCapable',
        'recReasonFastEnCapable',
        'recReasonBalancedBaseQuant',
        'recReasonBalancedQuant',
        'recReasonQualityQuantLarge',
        'recReasonQualityQuantTurbo',
        'recReasonFastQuant',
      ];
      for (const key of requiredScenarioKeys) {
        expect(typeof models[key]).toBe('string');
        expect(models[key].length).toBeGreaterThan(0);
      }
    });

    it(`locale ${code} has all required provider and format keys`, () => {
      const settings = (dict as any).settings;
      expect(settings).toBeDefined();
      const requiredSettingsKeys = [
        'addProvider',
        'activeBadge',
        'inactiveBadge',
        'clearSearch'
      ];
      for (const key of requiredSettingsKeys) {
        expect(typeof settings[key]).toBe('string');
        expect(settings[key].length).toBeGreaterThan(0);
      }
    });
    it(`locale ${code} has common.select defined`, () => {
      const common = (dict as any).common;
      expect(common).toBeDefined();
      expect(typeof common.select).toBe('string');
      expect(common.select.length).toBeGreaterThan(0);
    });
    it(`locale ${code} has models.speedUnitMB and models.speedUnitKB defined`, () => {
      const models = (dict as any).models;
      expect(models).toBeDefined();
      expect(typeof models.speedUnitMB).toBe('string');
      expect(models.speedUnitMB.length).toBeGreaterThan(0);
      expect(typeof models.speedUnitKB).toBe('string');
      expect(models.speedUnitKB.length).toBeGreaterThan(0);
    });

    it(`locale ${code} has models.unitMB and models.unitKB defined`, () => {
      const models = (dict as any).models;
      expect(models).toBeDefined();
      expect(typeof models.unitMB).toBe('string');
      expect(models.unitMB.length).toBeGreaterThan(0);
      expect(typeof models.unitKB).toBe('string');
      expect(models.unitKB.length).toBeGreaterThan(0);
    });

    it(`locale ${code} has models.installedSize and translate.deckTitle defined`, () => {
      const models = (dict as any).models;
      expect(models).toBeDefined();
      expect(typeof models.installedSize).toBe('string');
      expect(models.installedSize.length).toBeGreaterThan(0);
      expect(models.installedSize).toContain('{size}');

      const translate = (dict as any).translate;
      expect(translate).toBeDefined();
      expect(typeof translate.deckTitle).toBe('string');
      expect(translate.deckTitle.length).toBeGreaterThan(0);
    });

    it(`locale ${code} has all required shortcuts modal keys defined`, () => {
      const modals = (dict as any).modals;
      expect(modals).toBeDefined();
      const shortcutKeys = [
        'shortcutsModalTitle',
        'shortcutsModalSubtitle',
        'shortcutsGlobalSection',
        'shortcutsSearch',
        'shortcutsZoom',
        'shortcutsToggle',
        'shortcutsDismiss',
        'shortcutsSeek10s',
        'shortcutsVolume',
        'shortcutsSeekCue',
        'shortcutsExitFullscreen',
        'shortcutsOr',
        'shortcutsTranslateOpen',
        'shortcutsTranslateStart',
        'shortcutsTranslateCopy',
        'shortcutsTranslateViewMode',
        'shortcutsTranslateCueNav',
        'shortcutsTranslateCueSide'
      ];
      for (const k of shortcutKeys) {
        expect(typeof modals[k]).toBe('string');
        expect(modals[k].length).toBeGreaterThan(0);
      }
    });

    it(`locale ${code} uses clean transcription terminology without generic Whisper branding`, () => {
      const models = (dict as any).models;
      const transcribe = (dict as any).transcribe;
      const settings = (dict as any).settings;

      expect(models.title).not.toMatch(/\bwhisper\b/i);
      expect(models.title).not.toContain('ویسپر');

      expect(transcribe.modelLabel).not.toMatch(/\bwhisper\b/i);
      expect(transcribe.modelLabel).not.toContain('ویسپر');

      expect(transcribe.progressTranscribe).not.toMatch(/\bwhisper\b/i);
      expect(transcribe.progressTranscribe).not.toContain('ویسپر');

      expect(transcribe.pipelineDesc).not.toMatch(/\bwhisper\b/i);
      expect(transcribe.pipelineDesc).not.toContain('ویسپر');

      expect(settings.modelSelectDesc).not.toMatch(/\bwhisper\b/i);
      expect(settings.modelSelectDesc).not.toContain('ویسپر');

      expect(settings.backendDesc).not.toMatch(/\bwhisper\b/i);
      expect(settings.backendDesc).not.toContain('ویسپر');

      expect(settings.threadsDesc).not.toMatch(/\bwhisper\b/i);
      expect(settings.threadsDesc).not.toContain('ویسپر');

      expect(settings.resetDesc).not.toMatch(/\bwhisper\b/i);
      expect(settings.resetDesc).not.toContain('ویسپر');
    });

    it(`locale ${code} has removed obsolete transcribe keys`, () => {
      const transcribe = (dict as any).transcribe;
      expect(transcribe.taskLabel).toBeUndefined();
      expect(transcribe.taskTranscribe).toBeUndefined();
      expect(transcribe.taskTranslate).toBeUndefined();
      expect(transcribe.exportTxt).toBeUndefined();
      expect(transcribe.vadActiveStatus).toBeUndefined();
      expect(transcribe.vadDisabledStatus).toBeUndefined();
      expect(transcribe.vadNoModelStatus).toBeUndefined();

      const toasts = (dict as any).toasts;
      expect(toasts.transcriptionCancelled).toBeUndefined();
      expect(toasts.batchCancelled).toBeUndefined();
      expect(toasts.cancellingTask).toBeUndefined();
    });

    it(`locale ${code} has all startup update checker and preference keys`, () => {
      const about = (dict as any).about;
      const settings = (dict as any).settings;
      expect(about).toBeDefined();
      expect(typeof about.viewUpdate).toBe('string');
      expect(about.viewUpdate.length).toBeGreaterThan(0);
      expect(typeof about.sidebarUpdateBadge).toBe('string');
      expect(about.sidebarUpdateBadge.length).toBeGreaterThan(0);

      expect(settings).toBeDefined();
      expect(typeof settings.autoCheckUpdatesTitle).toBe('string');
      expect(settings.autoCheckUpdatesTitle.length).toBeGreaterThan(0);
      expect(typeof settings.autoCheckUpdatesDesc).toBe('string');
      expect(settings.autoCheckUpdatesDesc.length).toBeGreaterThan(0);
      expect(typeof settings.autoCheckUpdatesPoints).toBe('string');
      expect(settings.autoCheckUpdatesPoints.length).toBeGreaterThan(0);
    });

    it(`locale ${code} has all engine source and unbundled notification keys`, () => {
      const settings = (dict as any).settings;
      const toasts = (dict as any).toasts;
      expect(settings).toBeDefined();
      expect(typeof settings.engineNotBundledShort).toBe('string');
      expect(settings.engineNotBundledShort.length).toBeGreaterThan(0);
      expect(typeof settings.engineMissingBadge).toBe('string');
      expect(settings.engineMissingBadge.length).toBeGreaterThan(0);
      expect(toasts).toBeDefined();
      expect(typeof toasts.ffmpegNotFoundSystem).toBe('string');
      expect(toasts.ffmpegNotFoundSystem.length).toBeGreaterThan(0);
      expect(typeof toasts.whisperNotFoundSystem).toBe('string');
      expect(toasts.whisperNotFoundSystem.length).toBeGreaterThan(0);

      const translate = (dict as any).translate;
      expect(translate).toBeDefined();
      expect(typeof translate.searchPlaceholder).toBe('string');
      expect(translate.searchPlaceholder.length).toBeGreaterThan(0);
      expect(typeof translate.searchNoMatches).toBe('string');
      expect(translate.searchNoMatches.length).toBeGreaterThan(0);
      expect(typeof translate.searchMatchCount).toBe('string');
      expect(translate.searchMatchCount).toContain('{matched}');
      expect(translate.searchMatchCount).toContain('{total}');
      expect(typeof translate.searchPrevMatch).toBe('string');
      expect(translate.searchPrevMatch.length).toBeGreaterThan(0);
      expect(typeof translate.searchNextMatch).toBe('string');
      expect(translate.searchNextMatch.length).toBeGreaterThan(0);
      expect(typeof translate.searchMatchCountAria).toBe('string');
      expect(translate.searchMatchCountAria).toContain('{matched}');
      expect(translate.searchMatchCountAria).toContain('{total}');
      expect(typeof translate.searchActiveMatchAria).toBe('string');
      expect(translate.searchActiveMatchAria).toContain('{current}');
      expect(translate.searchActiveMatchAria).toContain('{matched}');
      expect(translate.searchActiveMatchAria).toContain('{total}');

      const modals = (dict as any).modals;
      expect(modals).toBeDefined();
      expect(typeof modals.shortcutsTranslateSearchNav).toBe('string');
      expect(modals.shortcutsTranslateSearchNav.length).toBeGreaterThan(0);
    });
  }

  it('validates fa locale translation improvements', () => {
    expect(fa.common.select).toBe('انتخاب...');
    expect(fa.models.speedUnitMB).toBe('مگابایت بر ثانیه');
    expect(fa.models.speedUnitKB).toBe('کیلوبایت بر ثانیه');
    expect(fa.transcribe.wizardStep3).toBe('شروع رونویسی');
    expect(fa.models.title).toBe('مرکز مدل‌های رونویسی');
    expect(fa.transcribe.modelLabel).toBe('مدل رونویسی');
    expect(fa.transcribe.browseSystem).toBe('انتخاب');
    expect(fa.transcribe.selectFilePrompt).toBe('فایل صوتی یا ویدیویی را اینجا رها کنید');
    expect(fa.transcribe.clearMedia).toBe('پاک\u200cکردن');
    expect(fa.transcribe.deckTitle).toBe('تنظیمات رونویسی');
    expect(fa.transcribe.progressTranscribe).toBe('در حال تبدیل گفتار به متن...');
    expect(fa.settings.printSpecialDesc).not.toContain('ویسپر');
    expect(fa.settings.aiTranslatePoints).toContain('استودیوی ترجمه');
    expect(fa.settings.targetLangPoints).toContain('بیش از ۱۰۰ زبان زنده دنیا با رسم‌الخط بومی');
    expect(fa.settings.providerCustomPromptPlaceholder).toBe('شما یک مترجم حرفه‌ای هستید...');
    expect(fa.settings.addProvider).toBe('افزودن ارائه‌دهنده');
    expect(fa.settings.activeBadge).toBe('فعال');
    expect(fa.settings.inactiveBadge).toBe('غیرفعال');
    expect(fa.translate.sourceSub).toBe('زیرنویس اصلی');
    expect(fa.translate.viewSource).toBe('فقط اصلی');
    expect(fa.translate.sameAsSource).toBe('مشابه پوشه فایل اصلی');
    expect(fa.hardsub.videoSection).toBe('ویدیوی اصلی');
    expect(fa.hardsub.playVideo).toBe('پخش ویدیو');
    expect(fa.hardsub.pauseVideo).toBe('توقف ویدیو');
    expect(fa.hardsub.toggleFullscreen).toBe('نمای تمام‌صفحه');
    expect(fa.hardsub.exitFullscreen).toBe('خروج از حالت تمام‌صفحه');
    expect(fa.hardsub.prevCue).toBe('خط قبلی زیرنویس');
    expect(fa.hardsub.nextCue).toBe('خط بعدی زیرنویس');
    expect(fa.hardsub.muteAudio).toBe('بی‌صدا کردن');
    expect(fa.hardsub.unmuteAudio).toBe('فعال‌سازی صدا');
    expect(fa.hardsub.videoSeek).toBe('موقعیت زمانی ویدیو');
    expect(fa.hardsub.videoVolume).toBe('میزان صدای ویدیو');
    expect(fa.translate.progressLines).toContain('{current}');
  });

  it('validates en locale terminology improvements', () => {
    expect(en.models.title).toBe('Model Hub');
    expect(en.transcribe.modelLabel).toBe('Transcription Model');
    expect(en.transcribe.modelPlaceholder).toBe('Select a transcription model...');
    expect(en.transcribe.progressTranscribe).toBe('Transcribing speech...');
    expect(en.transcribe.pipelineDesc).toBe('FFmpeg Conversion & Audio Transcription');
    expect(en.models.guideHeroTitle).toBe('Transcription Model Architecture & Selection Guide');
  });

  it('defines highContrast settings copy across all 13 locales', () => {
    const locales = { ar, de, en, es, fa, fr, it: itLocale, ja, ko, pt, ru, tr, zh };
    for (const [code, dict] of Object.entries(locales)) {
      const settingsDict = (dict as any).settings;
      expect(settingsDict, `${code} missing settings`).toBeDefined();
      expect(typeof settingsDict.highContrastTitle).toBe('string');
      expect(settingsDict.highContrastTitle.length).toBeGreaterThan(0);
      expect(typeof settingsDict.highContrastDesc).toBe('string');
      expect(settingsDict.highContrastDesc.length).toBeGreaterThan(0);
      expect(typeof settingsDict.highContrastPoints).toBe('string');
      expect(settingsDict.highContrastPoints.length).toBeGreaterThan(0);

      const transcribeDict = (dict as any).transcribe;
      expect(transcribeDict, `${code} missing transcribe`).toBeDefined();
      expect(typeof transcribeDict.jumpToBottom).toBe('string');
      expect(transcribeDict.jumpToBottom.length).toBeGreaterThan(0);
    }
  });

  it('keeps UI copy free of AI buzzwords, payment-ambiguous polish wording, and untranslated stubs across all 13 locales', () => {
    const locales = { ar, de, en, es, fa, fr, it: itLocale, ja, ko, pt, ru, tr, zh };
    const aiPattern = /\b(AI|IA|KI)\b|هوش مصنوعی|الذكاء الاصطناعي|yapay zeka|ИИ|人工智能|人工知能|인공지능/u;
    const aiPatternCaseInsensitive = /yapay zeka/i;

    for (const [code, dict] of Object.entries(locales)) {
      const t = (dict as any).transcribe;
      const tr = (dict as any).translate;
      const s = (dict as any).settings;
      const m = (dict as any).modals;
      const toast = (dict as any).toasts;

      for (const val of [
        t.vadLabel,
        t.aiModel,
        t.aiTranscribingStatus,
        t.transcribingWithAi,
        t.aiModelInitializing,
        t.progressAiTranslate,
        t.aiTranslating,
        t.statusTranslating,
        tr.subtitle,
        tr.polishPass,
        tr.translating,
        tr.emptySourceDesc,
        tr.emptyTargetDesc,
        tr.translationSuccess,
        tr.translationCancelledToast,
        s.catTranslation,
        s.tinyDiarizeTitle,
        s.vadEnableDesc,
        s.targetLangDesc,
        s.polishTitle,
        s.providerManagerTitle,
        s.customPromptDesc,
        s.providerCustomPromptDesc,
        m.addProviderTitle,
        m.confirmResetEngineDesc,
        toast.aiTranslateStart,
        toast.aiTranslateComplete,
        toast.aiTranslateError,
        toast.providersJsonCorrupt,
      ]) {
        expect(val, `${code} contains AI buzzword in "${val}"`).not.toMatch(aiPattern);
        expect(val, `${code} contains AI buzzword in "${val}"`).not.toMatch(aiPatternCaseInsensitive);
      }

      expect(s.polishTitle, `${code}.settings.polishTitle should not append (Polish)`).not.toContain('(Polish)');
      expect(tr.manageInSettings, `${code} manageInSettings should match between transcribe and translate`).toBe(t.manageInSettings);
    }

    expect(fa.translate.polishPass).toBe('لحن محاوره‌ای و روان');
    expect(fa.translate.polishPass).not.toContain('پرداخت');
    expect(fa.settings.polishTitle).toBe('لحن محاوره‌ای و روان');
    expect(fa.models.actionDiscard).toBe('حذف فایل ناتمام');
    expect(fa.hardsub.presetUltra).toBe('حداکثر کیفیت');
    expect(fa.hardsub.presetUltraSub).toBe('حفظ کامل جزئیات');
    expect(fa.settings.catApp).toBe('پیکربندی برنامه');
    expect(fa.transcribe.promptLabel).toBe('پرامپت راهنمای اولیه');
    expect(fa.transcribe.noMatchingTranscript).toContain('جست‌وجو');
    expect(fa.transcribe.redo).toBe('انجام دوباره');

    expect(zh.translate.emptySourceDesc).not.toContain('智能');
    expect(zh.models.catRecommended).not.toContain('智能');
    expect(zh.models.catRecommendedTitle).not.toContain('智能');
    expect(zh.models.guideVadSubtitle).not.toContain('智能');
    expect(ar.models.guideVadSubtitle).not.toContain('ذكي');

    expect(en.transcribe.aiModel).toBe('Transcription Model');
    expect(en.transcribe.aiTranscribingStatus).toBe('Transcribing...');
    expect(en.transcribe.transcribingWithAi).toBe('Transcribing...');
    expect(en.translate.polishPass).toBe('Natural Conversational Tone');
    expect(en.settings.catTranslation).toBe('Subtitle Translation');

    expect(pt.transcribe.backendStatus).not.toBe(en.transcribe.backendStatus);
    expect(fr.hardsub.exportSettingsTitle).not.toBe(en.hardsub.exportSettingsTitle);
    expect(ru.about.platformValue).not.toBe(en.about.platformValue);
    expect(ru.about.licenseName).not.toBe(en.about.licenseName);
  });
});

