import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import {
  workflowBridge,
  getLastTranscribedSubtitlePath,
  setLastTranscribedSubtitlePath,
  getLastTranscribedVideoPath,
  setLastTranscribedVideoPath,
  getLastTranscribedOutputDir,
  setLastTranscribedOutputDir,
  getLastTranscribedOutputFiles,
  setLastTranscribedOutputFiles,
  toggleOutputFilesDropdown,
  renderOutputFilesDropdown,
  handleSendToStudioButtonClick,
  toggleWorkflowDropdown,
  updateTranscribeWorkflowButtons,
  updateTranscribeActionButtons,
  sendTranscribeToTranslationStudio,
  sendTranscribeToHardsubStudio,
  isSupportedVideoFile,
  SUPPORTED_COMPANION_VIDEO_EXTENSIONS
} from './workflowBridge';
import {
  transcriptViewer,
  updateTranscriptLineText,
  serializeTranscriptLinesForFile
} from './transcriptViewer';
import { batchProcessor } from './batchProcessor';

class MockElement {
  public tagName: string;
  public id = '';
  public className = '';
  public value = '';
  public style: Record<string, string> = {};
  public children: MockElement[] = [];
  public parentElement: MockElement | null = null;
  public parentNode: MockElement | null = null;
  public disabled = false;
  public textContent = '';
  public title = '';
  private _innerHTML = '';
  public onclick: ((e: any) => void) | null = null;
  public classList = {
    add: (cls: string) => { this.className = `${this.className} ${cls}`.trim(); },
    remove: (cls: string) => { this.className = this.className.replace(cls, '').trim(); },
    contains: (cls: string) => this.className.includes(cls),
    toggle: (cls: string, force?: boolean) => {
      const exists = this.className.includes(cls);
      const shouldHave = force !== undefined ? force : !exists;
      if (shouldHave) this.classList.add(cls);
      else this.classList.remove(cls);
      return shouldHave;
    }
  };
  private attributes: Map<string, string> = new Map();

  constructor(tag = 'DIV') {
    this.tagName = tag.toUpperCase();
  }

  set innerHTML(html: string) {
    this._innerHTML = html;
    if (html === '') {
      this.children = [];
    }
  }

  get innerHTML(): string {
    return this._innerHTML;
  }

  setAttribute(name: string, value: string) {
    this.attributes.set(name, value);
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) || null;
  }

  hasAttribute(name: string): boolean {
    return this.attributes.has(name);
  }

  removeAttribute(name: string) {
    this.attributes.delete(name);
  }

  appendChild(child: MockElement) {
    child.parentElement = this;
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  querySelector(selector: string): MockElement | null {
    return this.children.find(c => c.tagName === selector.toUpperCase()) || null;
  }

  querySelectorAll(selector: string): MockElement[] {
    return [];
  }

  addEventListener(type: string, cb: (e: any) => void) {}
  removeEventListener(type: string, cb: (e: any) => void) {}
}

describe('workflowBridge module', () => {
  let domMap: Map<string, MockElement>;

  beforeEach(() => {
    domMap = new Map();
    const mockBody = new MockElement('BODY');
    (globalThis as any).window = globalThis;
    (globalThis as any).document = {
      body: mockBody,
      getElementById: vi.fn((id: string) => domMap.get(id) || null),
      createElement: vi.fn((tag: string) => new MockElement(tag)),
      addEventListener: vi.fn()
    };
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('State Getters & Setters', () => {
    it('manages lastTranscribedSubtitlePath and syncs with global window', () => {
      setLastTranscribedSubtitlePath('/output/movie.srt');
      expect(getLastTranscribedSubtitlePath()).toBe('/output/movie.srt');
      expect((globalThis as any).window.lastTranscribedSubtitlePath).toBe('/output/movie.srt');

      // Test reverse reactivity from window mutation
      (globalThis as any).window.lastTranscribedSubtitlePath = '/batch/output.srt';
      expect(getLastTranscribedSubtitlePath()).toBe('/batch/output.srt');

      (globalThis as any).window.lastTranscribedSubtitlePath = null;
      expect(getLastTranscribedSubtitlePath()).toBe(null);
    });

    it('manages lastTranscribedVideoPath and syncs with global window', () => {
      setLastTranscribedVideoPath('/media/video.mp4');
      expect(getLastTranscribedVideoPath()).toBe('/media/video.mp4');
      expect((globalThis as any).window.lastTranscribedVideoPath).toBe('/media/video.mp4');

      (globalThis as any).window.lastTranscribedVideoPath = '/batch/video2.mp4';
      expect(getLastTranscribedVideoPath()).toBe('/batch/video2.mp4');
    });

    it('manages lastTranscribedOutputDir and syncs with global window', () => {
      setLastTranscribedOutputDir('/custom/output');
      expect(getLastTranscribedOutputDir()).toBe('/custom/output');
      expect((globalThis as any).window.lastTranscribedOutputDir).toBe('/custom/output');

      (globalThis as any).window.lastTranscribedOutputDir = '/batch/outdir';
      expect(getLastTranscribedOutputDir()).toBe('/batch/outdir');
    });

    it('manages lastTranscribedOutputFiles and ensures array integrity', () => {
      const files = [{ name: 'sub.srt', path: '/sub.srt', type: 'subtitle' }];
      setLastTranscribedOutputFiles(files);
      expect(getLastTranscribedOutputFiles()).toEqual(files);
      expect((globalThis as any).window.lastTranscribedOutputFiles).toEqual(files);

      // Verify defensive copy prevents external mutation
      files.push({ name: 'mutation.srt', path: '/mutation.srt', type: 'subtitle' });
      expect(getLastTranscribedOutputFiles()).toHaveLength(1);

      // Test reverse reactivity from window mutation (e.g. from batchProcessor)
      const batchFiles = [{ name: 'batch.srt', path: '/batch.srt', type: 'subtitle' }];
      (globalThis as any).window.lastTranscribedOutputFiles = batchFiles;
      expect(getLastTranscribedOutputFiles()).toEqual(batchFiles);

      setLastTranscribedOutputFiles(null as any);
      expect(getLastTranscribedOutputFiles()).toEqual([]);
    });

    it('normalizes non-string path arguments to null defensively and trims strings', () => {
      setLastTranscribedSubtitlePath(123 as any);
      expect(getLastTranscribedSubtitlePath()).toBe(null);

      setLastTranscribedSubtitlePath('');
      expect(getLastTranscribedSubtitlePath()).toBe(null);

      setLastTranscribedSubtitlePath('   ');
      expect(getLastTranscribedSubtitlePath()).toBe(null);

      setLastTranscribedSubtitlePath('  /output/trimmed.srt  ');
      expect(getLastTranscribedSubtitlePath()).toBe('/output/trimmed.srt');

      setLastTranscribedVideoPath({ invalid: true } as any);
      expect(getLastTranscribedVideoPath()).toBe(null);

      setLastTranscribedVideoPath('');
      expect(getLastTranscribedVideoPath()).toBe(null);

      setLastTranscribedVideoPath('  /media/trimmed.mp4  ');
      expect(getLastTranscribedVideoPath()).toBe('/media/trimmed.mp4');

      setLastTranscribedOutputDir(undefined as any);
      expect(getLastTranscribedOutputDir()).toBe(null);

      setLastTranscribedOutputDir('   ');
      expect(getLastTranscribedOutputDir()).toBe(null);

      setLastTranscribedOutputDir('  /output/trimmed_dir  ');
      expect(getLastTranscribedOutputDir()).toBe('/output/trimmed_dir');
    });

    it('prevents maximum call stack recursion when window properties delegate to getters/setters', () => {
      Object.defineProperties(globalThis, {
        lastTranscribedSubtitlePath: {
          get() { return getLastTranscribedSubtitlePath(); },
          set(val: string | null) { setLastTranscribedSubtitlePath(val); },
          configurable: true
        },
        lastTranscribedVideoPath: {
          get() { return getLastTranscribedVideoPath(); },
          set(val: string | null) { setLastTranscribedVideoPath(val); },
          configurable: true
        },
        lastTranscribedOutputDir: {
          get() { return getLastTranscribedOutputDir(); },
          set(val: string | null) { setLastTranscribedOutputDir(val); },
          configurable: true
        },
        lastTranscribedOutputFiles: {
          get() { return getLastTranscribedOutputFiles(); },
          set(val: any[]) { setLastTranscribedOutputFiles(val); },
          configurable: true
        }
      });

      // Calling getters must not trigger RangeError: Maximum call stack size exceeded
      expect(() => getLastTranscribedSubtitlePath()).not.toThrow();
      expect(() => getLastTranscribedVideoPath()).not.toThrow();
      expect(() => getLastTranscribedOutputDir()).not.toThrow();
      expect(() => getLastTranscribedOutputFiles()).not.toThrow();

      // Setting via function or window must synchronize without recursion
      setLastTranscribedSubtitlePath('/output/recursion_test.srt');
      expect(getLastTranscribedSubtitlePath()).toBe('/output/recursion_test.srt');
      expect((globalThis as any).window.lastTranscribedSubtitlePath).toBe('/output/recursion_test.srt');

      (globalThis as any).window.lastTranscribedVideoPath = '/media/recursion_test.mp4';
      expect(getLastTranscribedVideoPath()).toBe('/media/recursion_test.mp4');
      expect((globalThis as any).window.lastTranscribedVideoPath).toBe('/media/recursion_test.mp4');
    });
  });

  describe('Dropdown Rendering and Visibility', () => {
    it('toggles dropdown visibility cleanly', () => {
      const dropdown = new MockElement('DIV');
      dropdown.id = 'transcribe-output-files-dropdown';
      dropdown.style.display = 'none';
      domMap.set(dropdown.id, dropdown);

      toggleOutputFilesDropdown();
      expect(dropdown.style.display).toBe('flex');

      toggleOutputFilesDropdown();
      expect(dropdown.style.display).toBe('none');

      toggleOutputFilesDropdown(true);
      expect(dropdown.style.display).toBe('none');
    });

    it('toggles workflow dropdown display and closes output file dropdown when opened', () => {
      const fileDropdown = new MockElement('DIV');
      fileDropdown.id = 'transcribe-output-files-dropdown';
      fileDropdown.style.display = 'flex';
      domMap.set(fileDropdown.id, fileDropdown);

      const workflowDropdown = new MockElement('DIV');
      workflowDropdown.id = 'transcribe-workflow-dropdown';
      workflowDropdown.style.display = 'none';
      domMap.set(workflowDropdown.id, workflowDropdown);

      const btnStudio = new MockElement('BUTTON');
      btnStudio.id = 'btn-send-to-studio';
      btnStudio.setAttribute('aria-expanded', 'false');
      domMap.set(btnStudio.id, btnStudio);

      toggleWorkflowDropdown();
      expect(workflowDropdown.style.display).toBe('flex');
      expect(fileDropdown.style.display).toBe('none');
      expect(btnStudio.getAttribute('aria-expanded')).toBe('true');

      toggleWorkflowDropdown();
      expect(workflowDropdown.style.display).toBe('none');
      expect(btnStudio.getAttribute('aria-expanded')).toBe('false');

      toggleWorkflowDropdown(true);
      expect(workflowDropdown.style.display).toBe('none');
      expect(btnStudio.getAttribute('aria-expanded')).toBe('false');
    });

    it('handles send to studio button click correctly with Event parameter', () => {
      const workflowDropdown = new MockElement('DIV');
      workflowDropdown.id = 'transcribe-workflow-dropdown';
      workflowDropdown.style.display = 'none';
      domMap.set(workflowDropdown.id, workflowDropdown);

      const btnStudio = new MockElement('BUTTON');
      btnStudio.id = 'btn-send-to-studio';
      btnStudio.disabled = true;
      domMap.set(btnStudio.id, btnStudio);

      const mockEvent = { stopPropagation: vi.fn() };
      handleSendToStudioButtonClick(mockEvent as any);
      expect(mockEvent.stopPropagation).toHaveBeenCalled();
      expect(workflowDropdown.style.display).toBe('none');

      btnStudio.disabled = false;
      handleSendToStudioButtonClick(mockEvent as any);
      expect(workflowDropdown.style.display).toBe('flex');
    });

    it('renders output file buttons with appropriate badges', () => {
      const dropdown = new MockElement('DIV');
      dropdown.id = 'transcribe-output-files-dropdown';
      domMap.set(dropdown.id, dropdown);

      setLastTranscribedOutputFiles([
        { name: 'movie.srt', path: '/movie.srt', type: 'subtitle' },
        { name: 'movie_fa.srt', path: '/movie_fa.srt', type: 'translated' },
        { name: 'transcript.txt', path: '/transcript.txt', type: 'text' },
        { name: 'metadata.json', path: '/metadata.json', type: 'json' }
      ]);

      renderOutputFilesDropdown();
      expect(dropdown.children.length).toBe(4);
      expect(dropdown.children[0].innerHTML).toContain('movie.srt');
      expect(dropdown.children[1].innerHTML).toContain('translated');
      expect(dropdown.children[2].innerHTML).toContain('Text');
      expect(dropdown.children[3].innerHTML).toContain('JSON');
    });
  });

  describe('Workflow Buttons Lifecycle', () => {
    it('disables workflow buttons when no output or transcript exists', () => {
      const btnOpenFolder = new MockElement('BUTTON');
      btnOpenFolder.id = 'btn-open-output-folder';
      const btnOpenFile = new MockElement('BUTTON');
      btnOpenFile.id = 'btn-open-output-file';
      const btnSendTranslate = new MockElement('BUTTON');
      btnSendTranslate.id = 'btn-send-to-translation';
      const btnSendHardsub = new MockElement('BUTTON');
      btnSendHardsub.id = 'btn-transcribe-send-to-hardsub';
      const btnSendStudio = new MockElement('BUTTON');
      btnSendStudio.id = 'btn-send-to-studio';
      const btnConfidence = new MockElement('BUTTON');
      btnConfidence.id = 'btn-toggle-confidence';
      const btnCopy = new MockElement('BUTTON');
      btnCopy.id = 'btn-copy-transcript';

      domMap.set(btnOpenFolder.id, btnOpenFolder);
      domMap.set(btnOpenFile.id, btnOpenFile);
      domMap.set(btnSendTranslate.id, btnSendTranslate);
      domMap.set(btnSendHardsub.id, btnSendHardsub);
      domMap.set(btnSendStudio.id, btnSendStudio);
      domMap.set(btnConfidence.id, btnConfidence);
      domMap.set(btnCopy.id, btnCopy);

      setLastTranscribedSubtitlePath(null);
      setLastTranscribedOutputDir(null);
      setLastTranscribedOutputFiles([]);
      (globalThis as any).window.transcriptLines = [];

      updateTranscribeWorkflowButtons();

      expect(btnOpenFolder.disabled).toBe(true);
      expect(btnOpenFile.disabled).toBe(true);
      expect(btnSendTranslate.disabled).toBe(true);
      expect(btnSendHardsub.disabled).toBe(true);
      expect(btnSendStudio.disabled).toBe(true);
      expect(btnConfidence.disabled).toBe(true);
      expect(btnCopy.disabled).toBe(true);
    });

    it('enables workflow buttons and updates single file title when outputs exist', () => {
      const btnOpenFolder = new MockElement('BUTTON');
      btnOpenFolder.id = 'btn-open-output-folder';
      const btnOpenFile = new MockElement('BUTTON');
      btnOpenFile.id = 'btn-open-output-file';
      const btnSendTranslate = new MockElement('BUTTON');
      btnSendTranslate.id = 'btn-send-to-translation';
      const btnSendHardsub = new MockElement('BUTTON');
      btnSendHardsub.id = 'btn-transcribe-send-to-hardsub';
      const btnSendStudio = new MockElement('BUTTON');
      btnSendStudio.id = 'btn-send-to-studio';
      const btnConfidence = new MockElement('BUTTON');
      btnConfidence.id = 'btn-toggle-confidence';
      const btnCopy = new MockElement('BUTTON');
      btnCopy.id = 'btn-copy-transcript';

      domMap.set(btnOpenFolder.id, btnOpenFolder);
      domMap.set(btnOpenFile.id, btnOpenFile);
      domMap.set(btnSendTranslate.id, btnSendTranslate);
      domMap.set(btnSendHardsub.id, btnSendHardsub);
      domMap.set(btnSendStudio.id, btnSendStudio);
      domMap.set(btnConfidence.id, btnConfidence);
      domMap.set(btnCopy.id, btnCopy);

      setLastTranscribedSubtitlePath('/output/movie.srt');
      setLastTranscribedOutputDir('/output');
      setLastTranscribedOutputFiles([{ name: 'movie.srt', path: '/output/movie.srt', type: 'subtitle' }]);
      (globalThis as any).window.transcriptLines = [];

      updateTranscribeWorkflowButtons();

      expect(btnOpenFolder.disabled).toBe(false);
      expect(btnOpenFile.disabled).toBe(false);
      expect(btnSendTranslate.disabled).toBe(false);
      expect(btnSendHardsub.disabled).toBe(false);
      expect(btnSendStudio.disabled).toBe(false);
      // Without word-level confidence tokens, confidence button remains disabled
      expect(btnConfidence.disabled).toBe(true);
      expect(btnCopy.disabled).toBe(false);
      expect(btnOpenFile.title).toContain('movie.srt');

      // Once word-level confidence tokens are present on window fallback, button, badge, and tooltip all sync
      const btnBadge = new MockElement('SPAN');
      btnBadge.id = 'confidence-btn-badge';
      domMap.set(btnBadge.id, btnBadge);
      (globalThis as any).window.transcriptLines = [
        {
          id: 0,
          text: 'Hello maybe',
          words: [
            { text: 'Hello', startMs: 0, endMs: 500, prob: 0.92 },
            { text: 'maybe', startMs: 500, endMs: 1000, prob: 0.48 }
          ]
        }
      ];
      updateTranscribeWorkflowButtons();
      expect(btnConfidence.disabled).toBe(false);
      expect(btnBadge.textContent).toBe('1');
      expect(btnBadge.style.display).toBe('');
      expect(btnConfidence.title).not.toContain('unavailable');
      (globalThis as any).window.transcriptLines = [];
    });

    it('keeps workflow buttons disabled while transcription is actively running', () => {
      const btnOpenFolder = new MockElement('BUTTON');
      btnOpenFolder.id = 'btn-open-output-folder';
      const btnOpenFile = new MockElement('BUTTON');
      btnOpenFile.id = 'btn-open-output-file';
      const btnSendTranslate = new MockElement('BUTTON');
      btnSendTranslate.id = 'btn-send-to-translation';
      const btnSendHardsub = new MockElement('BUTTON');
      btnSendHardsub.id = 'btn-transcribe-send-to-hardsub';
      const btnSendStudio = new MockElement('BUTTON');
      btnSendStudio.id = 'btn-send-to-studio';
      const btnConfidence = new MockElement('BUTTON');
      btnConfidence.id = 'btn-toggle-confidence';
      const btnCopy = new MockElement('BUTTON');
      btnCopy.id = 'btn-copy-transcript';

      domMap.set(btnOpenFolder.id, btnOpenFolder);
      domMap.set(btnOpenFile.id, btnOpenFile);
      domMap.set(btnSendTranslate.id, btnSendTranslate);
      domMap.set(btnSendHardsub.id, btnSendHardsub);
      domMap.set(btnSendStudio.id, btnSendStudio);
      domMap.set(btnConfidence.id, btnConfidence);
      domMap.set(btnCopy.id, btnCopy);

      setLastTranscribedSubtitlePath('/output/movie.srt');
      setLastTranscribedOutputDir('/output');
      setLastTranscribedOutputFiles([{ name: 'movie.srt', path: '/output/movie.srt', type: 'subtitle' }]);

      // Simulate active transcription running
      (globalThis as any).window.isTranscribing = true;
      const btnBadge = new MockElement('SPAN');
      btnBadge.id = 'confidence-btn-badge';
      btnBadge.textContent = '3';
      domMap.set(btnBadge.id, btnBadge);

      updateTranscribeWorkflowButtons();

      expect(btnOpenFolder.disabled).toBe(true);
      expect(btnOpenFile.disabled).toBe(true);
      expect(btnSendTranslate.disabled).toBe(true);
      expect(btnSendHardsub.disabled).toBe(true);
      expect(btnSendStudio.disabled).toBe(true);
      expect(btnConfidence.disabled).toBe(true);
      expect(btnBadge.style.display).toBe('none');
      expect(btnBadge.textContent).toBe('');
      expect(btnCopy.disabled).toBe(true);

      // Reset
      (globalThis as any).window.isTranscribing = false;

      // Simulate active batch extracting running
      (globalThis as any).window.isBatchExtracting = true;
      updateTranscribeWorkflowButtons();

      expect(btnOpenFolder.disabled).toBe(true);
      expect(btnOpenFile.disabled).toBe(true);
      expect(btnSendTranslate.disabled).toBe(true);
      expect(btnSendHardsub.disabled).toBe(true);
      expect(btnSendStudio.disabled).toBe(true);
      expect(btnConfidence.disabled).toBe(true);
      expect(btnCopy.disabled).toBe(true);

      (globalThis as any).window.isBatchExtracting = false;
    });

    it('hides open-file chevron and restores disabled tooltip when running with multiple prior outputs', () => {
      const btnOpenFile = new MockElement('BUTTON');
      btnOpenFile.id = 'btn-open-output-file';
      const chevronOpenFile = new MockElement('SPAN');
      chevronOpenFile.id = 'chevron-open-output-file';
      chevronOpenFile.style.display = 'inline-block';
      domMap.set(btnOpenFile.id, btnOpenFile);
      domMap.set(chevronOpenFile.id, chevronOpenFile);

      setLastTranscribedOutputFiles([
        { name: 'movie.srt', path: '/output/movie.srt', type: 'subtitle' },
        { name: 'movie.txt', path: '/output/movie.txt', type: 'text' }
      ]);

      // Idle with >1 outputs: chevron visible, no redundant title
      (globalThis as any).window.isTranscribing = false;
      updateTranscribeWorkflowButtons();
      expect(btnOpenFile.disabled).toBe(false);
      expect(chevronOpenFile.style.display).toBe('inline-block');
      expect(btnOpenFile.title).toBe('');
      expect(btnOpenFile.getAttribute('data-i18n-title')).toBeNull();

      // Active run with >1 prior outputs: disabled, chevron hidden, disabled tooltip restored
      (globalThis as any).window.isTranscribing = true;
      try {
        updateTranscribeWorkflowButtons();
        expect(btnOpenFile.disabled).toBe(true);
        expect(chevronOpenFile.style.display).toBe('none');
        expect(btnOpenFile.getAttribute('data-i18n-title')).toBe('transcribe.noSubGeneratedYet');
        expect(btnOpenFile.getAttribute('title')).toBeTruthy();
      } finally {
        (globalThis as any).window.isTranscribing = false;
      }
    });

    it('falls back to path basename for single output tooltip and clears redundant title when filename is empty', () => {
      const btnOpenFile = new MockElement('BUTTON');
      btnOpenFile.id = 'btn-open-output-file';
      domMap.set(btnOpenFile.id, btnOpenFile);

      // Single entry with empty name falls back to basename of path
      setLastTranscribedOutputFiles([{ name: '', path: '/output/derived.srt', type: 'subtitle' }]);
      updateTranscribeWorkflowButtons();
      expect(btnOpenFile.disabled).toBe(false);
      expect(btnOpenFile.title).toContain('derived.srt');
      expect(btnOpenFile.getAttribute('data-i18n-title')).toBeNull();

      // Single entry with neither name nor path clears title instead of duplicating button label
      setLastTranscribedOutputFiles([{ name: '', path: '', type: 'subtitle' }]);
      setLastTranscribedSubtitlePath(null);
      updateTranscribeWorkflowButtons();
      expect(btnOpenFile.disabled).toBe(false);
      expect(btnOpenFile.title).toBe('');
      expect(btnOpenFile.getAttribute('data-i18n-title')).toBeNull();
    });
  });

  describe('Studio Bridging Operations', () => {
    it('dispatches translation studio transfer and companion video', async () => {
      setLastTranscribedSubtitlePath('/output/audio.srt');
      setLastTranscribedVideoPath('/media/video.mp4');

      const mockLoadSub = vi.fn().mockResolvedValue(undefined);
      const mockSetCompanion = vi.fn();
      const mockSwitchView = vi.fn();

      (globalThis as any).window.translationStudioController = {
        loadSubtitleFile: mockLoadSub,
        setCompanionVideo: mockSetCompanion
      };
      (globalThis as any).window.switchView = mockSwitchView;
      (globalThis as any).window.showNotification = vi.fn();

      await sendTranscribeToTranslationStudio();

      expect(mockLoadSub).toHaveBeenCalledWith('/output/audio.srt');
      expect(mockSetCompanion).toHaveBeenCalledWith('/media/video.mp4');
      expect(mockSwitchView).toHaveBeenCalledWith('translate');
    });

    it('prefills hardsub studio and switches view', () => {
      setLastTranscribedSubtitlePath('/output/interview.srt');
      setLastTranscribedVideoPath('/media/interview.mkv');

      const mockPrefill = vi.fn();
      const mockSwitchView = vi.fn();

      (globalThis as any).window.hardsubController = {
        prefillFilePaths: mockPrefill
      };
      (globalThis as any).window.switchView = mockSwitchView;
      (globalThis as any).window.showNotification = vi.fn();

      sendTranscribeToHardsubStudio();

      expect(mockPrefill).toHaveBeenCalledWith('/media/interview.mkv', '/output/interview.srt');
      expect(mockSwitchView).toHaveBeenCalledWith('hardsub');
    });

    it('supports extended video formats and suppresses audio-only formats for companion video', async () => {
      expect(isSupportedVideoFile('/media/clip.ts')).toBe(true);
      expect(isSupportedVideoFile('/media/clip.WMV')).toBe(true);
      expect(isSupportedVideoFile('/media/clip.flv')).toBe(true);
      expect(isSupportedVideoFile('/media/clip.m4v')).toBe(true);
      expect(isSupportedVideoFile('  /media/clip.mp4  ')).toBe(true);
      expect(isSupportedVideoFile('   ')).toBe(false);
      expect(isSupportedVideoFile('/media/audio.mp3')).toBe(false);
      expect(isSupportedVideoFile('/media/voice.wav')).toBe(false);
      expect(isSupportedVideoFile('')).toBe(false);
      expect(isSupportedVideoFile(null)).toBe(false);

      // Verify extended video format (.ts) is forwarded to Translation Studio
      setLastTranscribedSubtitlePath('/output/broadcast.srt');
      setLastTranscribedVideoPath('/media/broadcast.ts');
      const mockSetCompanionTs = vi.fn();
      (globalThis as any).window.translationStudioController = {
        loadSubtitleFile: vi.fn().mockResolvedValue(undefined),
        setCompanionVideo: mockSetCompanionTs
      };
      await sendTranscribeToTranslationStudio();
      expect(mockSetCompanionTs).toHaveBeenCalledWith('/media/broadcast.ts');

      // Verify audio-only file (.wav) is NOT set as companion video in Translation Studio
      setLastTranscribedVideoPath('/media/podcast.wav');
      const mockSetCompanionAudio = vi.fn();
      (globalThis as any).window.translationStudioController = {
        loadSubtitleFile: vi.fn().mockResolvedValue(undefined),
        setCompanionVideo: mockSetCompanionAudio
      };
      await sendTranscribeToTranslationStudio();
      expect(mockSetCompanionAudio).not.toHaveBeenCalled();

      // Verify extended video format (.wmv) is forwarded to Hardsub Studio
      setLastTranscribedVideoPath('/media/presentation.wmv');
      const mockPrefillVideo = vi.fn();
      (globalThis as any).window.hardsubController = { prefillFilePaths: mockPrefillVideo };
      sendTranscribeToHardsubStudio();
      expect(mockPrefillVideo).toHaveBeenCalledWith('/media/presentation.wmv', '/output/broadcast.srt');

      // Verify audio-only file (.mp3) is cleared before prefilling Hardsub Studio
      setLastTranscribedVideoPath('/media/song.mp3');
      const mockPrefillAudio = vi.fn();
      (globalThis as any).window.hardsubController = { prefillFilePaths: mockPrefillAudio };
      sendTranscribeToHardsubStudio();
      expect(mockPrefillAudio).toHaveBeenCalledWith('', '/output/broadcast.srt');
    });

    it('flushes live transcript edits to disk before sending to Translation or Hardsub Studio', async () => {
      const writeCalls: Array<{ filePath: string; content: string }> = [];
      (globalThis as any).window.invoke = vi.fn(async (cmd: string, args: any) => {
        if (cmd === 'write_text_file_content') {
          writeCalls.push(args);
        }
        return undefined;
      });

      setLastTranscribedSubtitlePath('/output/edited.srt');
      setLastTranscribedOutputFiles([
        { name: 'edited.srt', path: '/output/edited.srt', type: 'subtitle' },
        { name: 'edited.txt', path: '/output/edited.txt', type: 'text' }
      ]);

      transcriptViewer.lines = [
        { id: 0, timeRange: '[00:00:01.000 --> 00:00:03.500]', text: 'Original typo text' }
      ];

      // User edits line in Live Transcript Viewer
      updateTranscriptLineText(0, 'Corrected subtitle text');
      expect(transcriptViewer.hasPendingEdits()).toBe(true);

      let subtitleWrittenBeforeLoad = false;
      (globalThis as any).window.translationStudioController = {
        loadSubtitleFile: vi.fn(async () => {
          subtitleWrittenBeforeLoad = writeCalls.some(c => c.filePath === '/output/edited.srt');
        })
      };

      await sendTranscribeToTranslationStudio();

      expect(subtitleWrittenBeforeLoad).toBe(true);
      expect(writeCalls).toEqual(
        expect.arrayContaining([
          {
            filePath: '/output/edited.srt',
            content: '1\n00:00:01,000 --> 00:00:03,500\nCorrected subtitle text\n'
          },
          {
            filePath: '/output/edited.txt',
            content: 'Corrected subtitle text\n'
          }
        ])
      );
      expect(transcriptViewer.hasPendingEdits()).toBe(false);

      // Verify VTT serialization format as well
      const vttContent = serializeTranscriptLinesForFile(transcriptViewer.getLines(), '/output/edited.vtt');
      expect(vttContent).toBe('WEBVTT\n\n1\n00:00:01.000 --> 00:00:03.500\nCorrected subtitle text\n');
    });

    it('enables Translation Studio while keeping Hardsub Studio disabled for TXT-only transcription outputs', async () => {
      const btnOpenFolder = new MockElement('BUTTON');
      btnOpenFolder.id = 'btn-open-output-folder';
      const btnOpenFile = new MockElement('BUTTON');
      btnOpenFile.id = 'btn-open-output-file';
      const btnSendTranslate = new MockElement('BUTTON');
      btnSendTranslate.id = 'btn-send-to-translation';
      const btnSendHardsub = new MockElement('BUTTON');
      btnSendHardsub.id = 'btn-transcribe-send-to-hardsub';
      const btnSendStudio = new MockElement('BUTTON');
      btnSendStudio.id = 'btn-send-to-studio';

      domMap.set(btnOpenFolder.id, btnOpenFolder);
      domMap.set(btnOpenFile.id, btnOpenFile);
      domMap.set(btnSendTranslate.id, btnSendTranslate);
      domMap.set(btnSendHardsub.id, btnSendHardsub);
      domMap.set(btnSendStudio.id, btnSendStudio);

      setLastTranscribedSubtitlePath(null);
      setLastTranscribedOutputDir('/output');
      setLastTranscribedOutputFiles([{ name: 'lecture.txt', path: '/output/lecture.txt', type: 'text' }]);

      updateTranscribeWorkflowButtons();

      expect(btnSendStudio.disabled).toBe(false);
      expect(btnSendTranslate.disabled).toBe(false);
      expect(btnSendHardsub.disabled).toBe(true);
      expect(btnSendHardsub.getAttribute('data-i18n-title')).toBe('transcribe.hardsubRequiresTimedSub');

      const mockLoadSub = vi.fn().mockResolvedValue(undefined);
      const mockSwitchView = vi.fn();
      (globalThis as any).window.translationStudioController = { loadSubtitleFile: mockLoadSub };
      (globalThis as any).window.switchView = mockSwitchView;

      await sendTranscribeToTranslationStudio();

      expect(mockLoadSub).toHaveBeenCalledWith('/output/lecture.txt');
      expect(mockSwitchView).toHaveBeenCalledWith('translate');
    });

    it('does not attach companion video when loadSubtitleFile returns false', async () => {
      setLastTranscribedSubtitlePath('/output/missing.srt');
      setLastTranscribedVideoPath('/media/video.mp4');

      const mockLoadSub = vi.fn().mockResolvedValue(false);
      const mockSetCompanion = vi.fn();
      (globalThis as any).window.translationStudioController = {
        loadSubtitleFile: mockLoadSub,
        setCompanionVideo: mockSetCompanion,
        state: { subtitlePath: '' }
      };

      await sendTranscribeToTranslationStudio();

      expect(mockLoadSub).toHaveBeenCalledWith('/output/missing.srt');
      expect(mockSetCompanion).not.toHaveBeenCalled();
    });

    it('keeps run buttons disabled in updateTranscribeActionButtons while single or batch preflight is active', () => {
      const btnRun = new MockElement('BUTTON');
      btnRun.id = 'btn-run-transcribe';
      const btnBatch = new MockElement('BUTTON');
      btnBatch.id = 'btn-run-batch';
      domMap.set(btnRun.id, btnRun);
      domMap.set(btnBatch.id, btnBatch);

      const prevSelected = (globalThis as any).window.selectedMediaFile;
      const prevPipeline = (globalThis as any).window.transcribePipeline;
      const prevGetPreflightBatch = batchProcessor.getIsPreflighting;
      const prevGetItems = batchProcessor.getItems;

      try {
        (globalThis as any).window.selectedMediaFile = '/media/clip.mp4';
        (globalThis as any).window.transcribePipeline = {
          getIsTranscribing: () => false,
          getIsPreflighting: () => true
        };
        batchProcessor.getItems = () => [{ path: '/media/b1.mp4', name: 'b1.mp4', status: 'pending' }] as any;
        batchProcessor.getIsPreflighting = () => true;

        updateTranscribeActionButtons(false);

        expect(btnRun.disabled).toBe(true);
        expect(btnBatch.disabled).toBe(true);

        (globalThis as any).window.transcribePipeline = {
          getIsTranscribing: () => false,
          getIsPreflighting: () => false
        };
        batchProcessor.getIsPreflighting = () => false;

        updateTranscribeActionButtons(false);

        expect(btnRun.disabled).toBe(false);
        expect(btnBatch.disabled).toBe(false);
        expect(btnRun.title).toBe('');
        expect(btnRun.getAttribute('data-i18n-title')).toBeNull();
        expect(btnBatch.title).toBe('');
        expect(btnBatch.getAttribute('data-i18n-title')).toBeNull();

        (globalThis as any).window.isTranscribing = true;
        updateTranscribeActionButtons(true);
        expect(btnRun.disabled).toBe(true);
        expect(btnRun.title).toBe('');
        expect(btnRun.getAttribute('data-i18n-title')).toBeNull();
        (globalThis as any).window.isTranscribing = false;
      } finally {
        (globalThis as any).window.selectedMediaFile = prevSelected;
        (globalThis as any).window.transcribePipeline = prevPipeline;
        batchProcessor.getIsPreflighting = prevGetPreflightBatch;
        batchProcessor.getItems = prevGetItems;
      }
    });
  });
});
