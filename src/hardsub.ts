import { t, getLanguage, isRtlLanguage, firstStrongDirection, applyTextDirection, applyContentDirection, clearContentDirection, isolateDirection, isolateLtr, formatLocalizedNumber } from './i18n/index';
import {
  ASS_PLAY_RES_Y,
  DEFAULT_HARDSUB_OUTLINE_SIZE,
  resolveLogicalOutlineSize,
  spanOrigins,
  orderVisualLineSpans,
  protectRtlPunctuation,
  getScriptResolution,
  computeOpticalFontMetrics,
  computeSubtitleFrameConstraints,
  calculateSubtitleLineLayout,
  calculateSubtitleBoxGeometry,
  wrapSpansBalanced,
  formatAssSpanText,
  isBundledLatinOnlyFont,
  hasArabicScript,
  isArabicScriptFont,
  resolveEffectiveFont,
  toAssFontName,
  type ScriptResolution,
  type SubtitleBoxGeometry,
  type SubtitleFrameConstraints,
  type SubtitleLineLayout,
  type OpticalFontMetrics,
  type VisualLineRun,
} from './hardsubLayout';
import { formatTimecodeHTML, formatSpeedLabel } from './modules/companionPlayer';
import { openFileInEditor } from './modules/nativeWindow';
import { normalizeSearchText } from './modules/searchHelpers';

const invoke = async <T>(cmd: string, args: Record<string, any> = {}): Promise<T> => {
  const tauri = (window as any).__TAURI__;
  if (tauri && tauri.core && tauri.core.invoke) {
    return await tauri.core.invoke(cmd, args);
  }
  throw new Error(`Tauri core API not available for command: ${cmd}`);
};

const listen = async <T>(event: string, handler: (e: { payload: T }) => void) => {
  const tauri = (window as any).__TAURI__;
  if (tauri && tauri.event && tauri.event.listen) {
    return await tauri.event.listen(event, handler);
  }
  throw new Error('Tauri event API not available');
};

interface SourceInfo {
  width: number;
  height: number;
  displayWidth: number;
  displayHeight: number;
  durationSec: number | null;
  videoStreamIndex: number;
  audioStreamIndex: number | null;
  startTimeSec: number;
  rotationDegrees?: number;
}

interface PreviewCandidate {
  requestId: number;
  candidateId: string;
  url: string;
  stage: 'direct' | 'remux' | 'mp4' | 'webm';
  source: SourceInfo | null;
}

interface PreviewError {
  code: 'cancelled' | 'source_missing' | 'source_invalid' | 'tools_unavailable' | 'probe_failed' | 'encoder_unavailable' | 'conversion_failed' | 'storage_failed' | 'stale_request' | 'no_compatible_preview';
  detail: string;
}

interface PreviewProgress {
  requestId: number;
  stage: 'probing' | 'remux' | 'mp4' | 'webm' | 'finalizing';
  progress: number | null;
}

export interface FontItem {
  name: string;
  source: string;
}

export interface HardwareStatus {
  hasQsv: boolean;
  hasNvenc: boolean;
  hasVaapi: boolean;
  hasVideotoolbox: boolean;
  qsvCodecs?: string[];
  nvencCodecs?: string[];
  vaapiCodecs?: string[];
  videotoolboxCodecs?: string[];
}

export interface HardsubSettings {
  videoPath: string;
  subtitlePath: string;
  outputPath: string;
  outputDirMode?: 'input_dir' | 'custom';
  outputDir?: string;
  outputFormat: string;
  videoCodec: string;
  hwAccel: string;
  videoQualityMode: 'preset' | 'custom';
  videoQualityPreset: 'draft' | 'balanced' | 'high' | 'lossless' | 'custom';
  videoQualityValue: number;
  videoPresetSpeed: 'fast' | 'medium' | 'slow';
  resolutionScale: 'original' | '4k' | '2k' | '1080p' | '720p' | '480p';
  fontName: string;
  fontSize: number;
  primaryColor: string;
  outlineColor: string;
  outlineSize: number;
  bgBox: boolean;
  bgBoxColor: string;
  bgBoxOpacity: number;
  bgBoxRadius: number;
  positionY: number;
  bold: boolean;
  italic: boolean;
  alignment: number;
  audioCodec: 'copy' | 'aac' | 'opus' | 'mp3' | 'mute';
  audioBitrate: '96k' | '128k' | '192k' | '256k' | '320k';
}

export interface SubtitleCue {
  id: number;
  startMs: number;
  endMs: number;
  startTimeStr: string;
  endTimeStr: string;
  text: string;
}

function parseTimeToMs(timeStr: string): number {
  // Strip any trailing VTT cue settings (e.g. "00:05.500 align:start position:0%")
  const token = timeStr.trim().split(/\s+/)[0] || '';
  if (!token) return 0;

  const [hmsPart, fracPart = ''] = token.split(/[,\.]/);
  const timeParts = hmsPart.split(':');
  if (timeParts.length < 2 || timeParts.length > 3) return 0;

  const nums = timeParts.map((p) => parseInt(p, 10));
  if (nums.some((n) => Number.isNaN(n) || n < 0)) return 0;

  let h = 0;
  let m = 0;
  let s = 0;
  if (timeParts.length === 3) {
    [h, m, s] = nums;
  } else {
    [m, s] = nums;
  }

  let ms = 0;
  if (fracPart) {
    const rawMs = fracPart.padEnd(3, '0').substring(0, 3);
    ms = parseInt(rawMs, 10) || 0;
  }
  return h * 3600000 + m * 60000 + s * 1000 + ms;
}

function msToSrtTime(ms: number): string {
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const msec = Math.floor(ms % 1000);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(msec).padStart(3, '0')}`;
}

function msToAssTime(ms: number): string {
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const cs = Math.floor((ms % 1000) / 10);
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

export function getParentDir(filePath: string): string {
  if (!filePath) return '';
  const clean = filePath.trim();
  const lastSlash = Math.max(clean.lastIndexOf('/'), clean.lastIndexOf('\\'));
  if (lastSlash === 0) return '/';
  if (clean.length >= 3 && clean[1] === ':' && lastSlash === 2) {
    return clean.substring(0, 3);
  }
  return lastSlash > 0 ? clean.substring(0, lastSlash) : '';
}

export function joinPath(dir: string, file: string): string {
  if (!dir) return file;
  const isWindows = dir.includes('\\');
  const sep = isWindows ? '\\' : '/';
  if (dir.endsWith('/') || dir.endsWith('\\')) {
    return `${dir}${file}`;
  }
  return `${dir}${sep}${file}`;
}

export function formatHardsubStatus(data: {
  progress: number;
  message: string;
  active: boolean;
  stage?: string;
  speed?: string;
  fps?: string;
}): string {
  const pct = Math.round(data.progress * 100);
  let stage = data.stage;
  let speed = data.speed;
  let fps = data.fps;

  const rawMsg = data.message || '';
  if (!stage) {
    if (rawMsg.includes('Initializing') || rawMsg.includes('Encoder')) {
      stage = 'init';
    } else if (rawMsg.includes('Embedding Subtitles') || rawMsg.includes('Rendering Hardsub Video') || rawMsg.includes('Burning in Subtitles')) {
      stage = 'encoding';
    } else if (rawMsg.includes('Finalizing video export') || rawMsg.includes('Finalizing')) {
      stage = 'finalizing';
    } else if (rawMsg.includes('exported successfully')) {
      stage = 'completed';
    } else if (rawMsg.includes('cancelled') || rawMsg.includes('Cancelled')) {
      stage = 'cancelled';
    } else if (rawMsg.includes('encoding failed') || rawMsg.includes('failed')) {
      stage = 'failed';
    }
  }

  if (!speed) {
    const speedMatch = rawMsg.match(/Speed:\s*([^\s|)]+)/i);
    if (speedMatch) speed = speedMatch[1];
  }
  if (!fps) {
    const fpsMatch = rawMsg.match(/([\d.]+)\s*FPS/i);
    if (fpsMatch) fps = fpsMatch[1];
  }

  if (stage === 'init') {
    return t('hardsub.statusInitEncoder');
  }

  if (stage === 'encoding') {
    const detailParts: string[] = [];
    if (speed) {
      detailParts.push(t('hardsub.statSpeed', { speed }));
    }
    if (fps) {
      detailParts.push(t('hardsub.statFps', { fps }));
    }
    if (detailParts.length > 0) {
      return t('hardsub.statusEmbeddingStats', {
        percent: pct,
        stats: detailParts.join(' | '),
      });
    }
    return t('hardsub.statusEmbedding', { percent: pct });
  }

  if (stage === 'finalizing') {
    return t('hardsub.statusFinalizing');
  }

  if (stage === 'completed') {
    return t('hardsub.statusExportSuccess');
  }

  if (stage === 'cancelled') {
    return t('hardsub.statusEncodingCancelled');
  }

  if (stage === 'failed') {
    return t('hardsub.statusEncodingFailed');
  }

  return rawMsg ? isolateDirection(rawMsg) : '';
}

/**
 * Paragraph direction of a cue, decided by its first strong character. Text with no
 * strong character to read takes `fallback` — LTR by default, which is what libass
 * does with such a line. The rule itself lives in i18n, shared with every text field
 * that follows its content so a line cannot be read one way here and another way
 * there.
 *
 * This exists because the canvas inherits the interface's base direction: in a
 * Persian UI an English cue drawn without this renders its neutrals the wrong way
 * round ("Hello:" comes out as ":Hello") and stops matching the burned video.
 */
function detectBaseDirection(text: string, fallback: 'rtl' | 'ltr' = 'ltr'): 'rtl' | 'ltr' {
  return firstStrongDirection(text) ?? fallback;
}

function hexToAssColorAndAlpha(hex: string, opacity: number): string {
  const clean = hex.replace('#', '');
  let r = 'FF', g = 'FF', b = 'FF';
  if (clean.length >= 6) {
    r = clean.substring(0, 2);
    g = clean.substring(2, 4);
    b = clean.substring(4, 6);
  }
  const clamped = Math.max(0, Math.min(100, opacity));
  const alphaVal = Math.round(255 - (clamped * 2.55));
  const alphaHex = alphaVal.toString(16).toUpperCase().padStart(2, '0');
  return `&H${alphaHex}${b}${g}${r}`;
}

function generateRoundedRectASS(x: number, y: number, w: number, h: number, radius: number): string {
  const x0 = Math.round(x);
  const y0 = Math.round(y);
  const x1 = Math.round(x + w);
  const y1 = Math.round(y + h);
  const r = Math.min(Math.max(0, radius), w / 2, h / 2);

  if (r <= 0.5) {
    return `m ${x0} ${y0} l ${x1} ${y0} l ${x1} ${y1} l ${x0} ${y1}`;
  }

  // Exact cubic Bézier approximation of a quarter-circle arc (κ ≈ 0.55228475)
  const k = r * 0.55228475;
  const commands = [
    `m ${Math.round(x + r)} ${y0}`,
    `l ${Math.round(x + w - r)} ${y0}`,
    `b ${Math.round(x + w - r + k)} ${y0} ${x1} ${Math.round(y + r - k)} ${x1} ${Math.round(y + r)}`,
    `l ${x1} ${Math.round(y + h - r)}`,
    `b ${x1} ${Math.round(y + h - r + k)} ${Math.round(x + w - r + k)} ${y1} ${Math.round(x + w - r)} ${y1}`,
    `l ${Math.round(x + r)} ${y1}`,
    `b ${Math.round(x + r - k)} ${y1} ${x0} ${Math.round(y + h - r + k)} ${x0} ${Math.round(y + h - r)}`,
    `l ${x0} ${Math.round(y + r)}`,
    `b ${x0} ${Math.round(y + r - k)} ${Math.round(x + r - k)} ${y0} ${Math.round(x + r)} ${y0}`,
  ];

  return commands.join(' ');
}

function formatSecondsToDisplay(seconds: number): string {
  if (isNaN(seconds) || seconds < 0) return '00:00';
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function stripAssVectorDrawingsAndTags(raw: string): string {
  let drawingMode = false;
  let result = '';
  let lastIndex = 0;
  const tagRegex = /\{[^}]*\}/g;
  let match: RegExpExecArray | null;

  while ((match = tagRegex.exec(raw)) !== null) {
    if (!drawingMode && match.index > lastIndex) {
      result += raw.substring(lastIndex, match.index);
    }
    const commands = match[0].substring(1, match[0].length - 1).split('\\').slice(1);
    for (const rawCmd of commands) {
      const pMatch = /^p(\d+)$/i.exec(rawCmd.trim());
      if (pMatch) {
        drawingMode = parseInt(pMatch[1], 10) > 0;
      }
    }
    lastIndex = match.index + match[0].length;
  }

  if (!drawingMode && lastIndex < raw.length) {
    result += raw.substring(lastIndex);
  }

  return result
    .replace(/\\N|\\n/g, '\n')
    .replace(/\\h/g, ' ')
    .trim();
}

export function parseSubtitleContent(content: string, ext: string): SubtitleCue[] {
  const cues: SubtitleCue[] = [];
  const normalized = content.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const format = ext.toLowerCase();

  if (format === 'ass' || format === 'ssa') {
    const lines = normalized.split('\n');
    let inEvents = false;
    let cueId = 1;
    for (const line of lines) {
      const trimmedLine = line.trim();
      if (trimmedLine.startsWith('[') && trimmedLine.endsWith(']')) {
        inEvents = trimmedLine.toLowerCase() === '[events]';
        continue;
      }
      if (inEvents && trimmedLine.toLowerCase().startsWith('dialogue:')) {
        const parts = trimmedLine.substring(9).split(',');
        if (parts.length >= 10) {
          const startStr = parts[1].trim();
          const endStr = parts[2].trim();
          const text = stripAssVectorDrawingsAndTags(parts.slice(9).join(','));
          if (!text) continue;
          const startMs = parseTimeToMs(startStr);
          const endMs = parseTimeToMs(endStr);
          cues.push({
            id: cueId++,
            startMs,
            endMs,
            startTimeStr: startStr,
            endTimeStr: endStr,
            text,
          });
        }
      }
    }
  } else if (format === 'lrc') {
    const lrcEntries: Array<{ startMs: number; timeStr: string; text: string }> = [];
    const tagRegex = /\[(\d{1,3}:\d{2}(?:[.,]\d{1,3})?)\]/g;
    for (const rawLine of normalized.split('\n')) {
      const line = rawLine.trim();
      if (!line) continue;
      const matches = [...line.matchAll(tagRegex)];
      if (matches.length === 0) continue;
      const text = line.replace(tagRegex, '').trim();
      for (const match of matches) {
        const timeStr = match[1].replace(',', '.');
        lrcEntries.push({
          startMs: parseTimeToMs(timeStr),
          timeStr,
          text,
        });
      }
    }
    lrcEntries.sort((a, b) => a.startMs - b.startMs);
    let cueId = 1;
    for (let i = 0; i < lrcEntries.length; i++) {
      const entry = lrcEntries[i];
      if (!entry.text) continue;
      let nextStartMs = entry.startMs + 3000;
      for (let j = i + 1; j < lrcEntries.length; j++) {
        if (lrcEntries[j].startMs > entry.startMs) {
          nextStartMs = lrcEntries[j].startMs;
          break;
        }
      }
      const endMs = Math.max(entry.startMs + 500, nextStartMs);
      cues.push({
        id: cueId++,
        startMs: entry.startMs,
        endMs,
        startTimeStr: entry.timeStr,
        endTimeStr: msToSrtTime(endMs).replace(',', '.'),
        text: entry.text,
      });
    }
  } else if (format === 'sub') {
    const lines = normalized.split('\n');
    let fps = 25;
    let cueId = 1;
    let parsedMicroDvd = false;
    for (const rawLine of lines) {
      const line = rawLine.trim();
      const match = /^\{(\d+)\}\{(\d+)\}(.*)$/.exec(line);
      if (!match) continue;
      parsedMicroDvd = true;
      const startFrame = parseInt(match[1], 10);
      const endFrame = parseInt(match[2], 10);
      const body = match[3].replace(/\{[^}]+\}/g, '').replace(/\|/g, '\n').trim();
      if (startFrame <= 1 && endFrame <= 1 && /^\d+(?:\.\d+)?$/.test(body)) {
        const parsedFps = parseFloat(body);
        if (parsedFps > 0) fps = parsedFps;
        continue;
      }
      if (!body) continue;
      const startMs = Math.round((startFrame / fps) * 1000);
      const endMs = Math.max(startMs + 500, Math.round((endFrame / fps) * 1000));
      cues.push({
        id: cueId++,
        startMs,
        endMs,
        startTimeStr: msToSrtTime(startMs),
        endTimeStr: msToSrtTime(endMs),
        text: body,
      });
    }
    if (!parsedMicroDvd) {
      // SubViewer (.sub): HH:MM:SS.cc,HH:MM:SS.cc followed by cue lines
      const blocks = normalized.split(/\n[ \t]*\n+/);
      for (const block of blocks) {
        const blockLines = block.trim().split('\n');
        const timeMatch = /^(\d{1,2}:\d{2}:\d{2}[.,]\d{1,3})\s*,\s*(\d{1,2}:\d{2}:\d{2}[.,]\d{1,3})$/.exec(blockLines[0]?.trim() || '');
        if (!timeMatch || blockLines.length < 2) continue;
        const startMs = parseTimeToMs(timeMatch[1]);
        const endMs = parseTimeToMs(timeMatch[2]);
        const text = blockLines.slice(1).join('\n').replace(/\[br\]/gi, '\n').trim();
        if (!text) continue;
        cues.push({
          id: cueId++,
          startMs,
          endMs,
          startTimeStr: timeMatch[1],
          endTimeStr: timeMatch[2],
          text,
        });
      }
    }
  } else {
    const blocks = normalized.split(/\n[ \t]*\n+/);
    let cueId = 1;
    for (const block of blocks) {
      const lines = block.trim().split('\n');
      let timeLineIdx = -1;
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].includes('-->')) {
          timeLineIdx = i;
          break;
        }
      }
      if (timeLineIdx !== -1) {
        const times = lines[timeLineIdx].split('-->');
        if (times.length === 2) {
          const startStr = times[0].trim();
          const endStr = times[1].trim();
          const text = lines.slice(timeLineIdx + 1).join('\n').trim();
          const startMs = parseTimeToMs(startStr);
          const endMs = parseTimeToMs(endStr);
          cues.push({
            id: cueId++,
            startMs,
            endMs,
            startTimeStr: startStr.split(/\s+/)[0],
            endTimeStr: endStr.split(/\s+/)[0],
            text,
          });
        }
      }
    }
  }
  cues.sort((a, b) => a.startMs - b.startMs);
  return cues;
}

export function findCueAtTimeBinary(cues: SubtitleCue[], curMs: number, maxDuration?: number): SubtitleCue | undefined {
  if (!cues.length) return undefined;
  let low = 0;
  let high = cues.length - 1;
  let candidate = -1;

  while (low <= high) {
    const mid = (low + high) >> 1;
    if (cues[mid].startMs <= curMs) {
      candidate = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  if (candidate !== -1) {
    const cue = cues[candidate];
    if (curMs >= cue.startMs && curMs < cue.endMs) {
      return cue;
    }
    for (let i = candidate - 1; i >= 0; i--) {
      const prev = cues[i];
      if (maxDuration !== undefined && curMs - prev.startMs > maxDuration) break;
      if (curMs >= prev.startMs && curMs < prev.endMs) {
        return prev;
      }
    }
  }
  return undefined;
}

export function convertCuesToSrt(cues: SubtitleCue[]): string {
  return cues
    .map((cue, idx) => {
      return `${idx + 1}\n${msToSrtTime(cue.startMs)} --> ${msToSrtTime(cue.endMs)}\n${cue.text}\n`;
    })
    .join('\n');
}

export function convertCuesToVtt(cues: SubtitleCue[]): string {
  const body = cues
    .map((cue, idx) => {
      return `${idx + 1}\n${msToSrtTime(cue.startMs).replace(',', '.')} --> ${msToSrtTime(cue.endMs).replace(',', '.')}\n${cue.text}\n`;
    })
    .join('\n');
  return `WEBVTT\n\n${body}`;
}

interface TextSpan {
  text: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  color: string;
}

const TAG_REGEX = /<\/?(?:i|b|u|font)\b[^>]*>|\{\\[^}]+\}/gi;

const CSS_NAMED_HEX_COLORS: Record<string, string> = {
  black: '#000000',
  silver: '#C0C0C0',
  gray: '#808080',
  grey: '#808080',
  white: '#FFFFFF',
  maroon: '#800000',
  red: '#FF0000',
  purple: '#800080',
  fuchsia: '#FF00FF',
  magenta: '#FF00FF',
  green: '#008000',
  lime: '#00FF00',
  olive: '#808000',
  yellow: '#FFFF00',
  navy: '#000080',
  blue: '#0000FF',
  teal: '#008080',
  aqua: '#00FFFF',
  cyan: '#00FFFF',
  orange: '#FFA500',
  pink: '#FFC0CB',
  gold: '#FFD700',
};

function normalizeColorToAssBgr(color: string): string {
  const trimmed = color.trim();
  const mappedHex = CSS_NAMED_HEX_COLORS[trimmed.toLowerCase()];
  const raw = (mappedHex || trimmed).replace('#', '');
  let hex = 'FFFFFF';
  if (/^[0-9a-fA-F]{6}$/.test(raw)) {
    hex = raw;
  } else if (/^[0-9a-fA-F]{3}$/.test(raw)) {
    hex = `${raw[0]}${raw[0]}${raw[1]}${raw[1]}${raw[2]}${raw[2]}`;
  }
  const r = hex.substring(0, 2).toUpperCase();
  const g = hex.substring(2, 4).toUpperCase();
  const b = hex.substring(4, 6).toUpperCase();
  return `${b}${g}${r}`;
}

interface SpanParseState {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  colorStack: string[];
  defaultBold: boolean;
  defaultItalic: boolean;
  defaultColor: string;
}

function parseLineToSpansWithState(
  text: string,
  state: SpanParseState
): { spans: TextSpan[]; alignmentOverride: number | null } {
  let alignmentOverride: number | null = null;
  const spans: TextSpan[] = [];

  TAG_REGEX.lastIndex = 0;
  let lastIndex = 0;

  const matches = [...text.matchAll(TAG_REGEX)];

  for (const match of matches) {
    const startIndex = match.index ?? 0;

    if (startIndex > lastIndex) {
      const txt = text.substring(lastIndex, startIndex);
      if (txt) {
        spans.push({
          text: txt,
          bold: state.bold,
          italic: state.italic,
          underline: state.underline,
          color: state.colorStack[state.colorStack.length - 1]
        });
      }
    }

    const tag = match[0];
    if (tag.startsWith('<')) {
      const lower = tag.toLowerCase();
      if (lower.startsWith('<i>') || lower.startsWith('<i ')) {
        state.italic = true;
      } else if (/^<\/i\s*>$/.test(lower)) {
        state.italic = state.defaultItalic;
      } else if (lower.startsWith('<b>') || lower.startsWith('<b ')) {
        state.bold = true;
      } else if (/^<\/b\s*>$/.test(lower)) {
        state.bold = state.defaultBold;
      } else if (lower.startsWith('<u>') || lower.startsWith('<u ')) {
        state.underline = true;
      } else if (/^<\/u\s*>$/.test(lower)) {
        state.underline = false;
      } else if (lower.startsWith('<font')) {
        const colorMatch = /color\s*=\s*(?:["']#?([0-9a-fA-F]{6}|[0-9a-fA-F]{3}|[a-zA-Z]+)["']|#?([0-9a-fA-F]{6}|[0-9a-fA-F]{3}|[a-zA-Z]+))/i.exec(tag);
        const val = colorMatch ? (colorMatch[1] || colorMatch[2]) : '';
        if (val) {
          const colorHex = /^(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/.test(val) ? `#${val}` : val;
          state.colorStack.push(colorHex);
        } else {
          // Keep stack balanced for non-color <font size=...> tags so closing </font> won't pop outer colors
          state.colorStack.push(state.colorStack[state.colorStack.length - 1]);
        }
      } else if (/^<\/font\s*>$/.test(lower)) {
        if (state.colorStack.length > 1) {
          state.colorStack.pop();
        }
      }
    } else if (tag.startsWith('{')) {
      const commands = tag.substring(1, tag.length - 1).split('\\');
      for (const rawCmd of commands) {
        const cmd = rawCmd.trim();
        const lowerCmd = cmd.toLowerCase();
        const anMatch = /^an([1-9])$/.exec(lowerCmd);
        const boldMatch = /^b(\d*)$/.exec(lowerCmd);
        if (anMatch) {
          alignmentOverride = parseInt(anMatch[1], 10);
        } else if (lowerCmd.startsWith('r')) {
          state.bold = state.defaultBold;
          state.italic = state.defaultItalic;
          state.underline = false;
          state.colorStack = [state.defaultColor];
        } else if (/^i[01]?$/.test(lowerCmd)) {
          const val = lowerCmd.substring(1).trim();
          state.italic = val === '' ? state.defaultItalic : val === '1';
        } else if (boldMatch) {
          const val = boldMatch[1];
          if (val === '') {
            state.bold = state.defaultBold;
          } else if (val === '0') {
            state.bold = false;
          } else if (val === '1') {
            state.bold = true;
          } else {
            const weight = parseInt(val, 10);
            state.bold = weight >= 500;
          }
        } else if (/^u[01]?$/.test(lowerCmd)) {
          const val = lowerCmd.substring(1).trim();
          state.underline = val === '1';
        } else if (lowerCmd.startsWith('c&h') || lowerCmd.startsWith('1c&h')) {
          const colorMatch = /(?:1?c&h)([0-9a-f]+)&?/i.exec(lowerCmd);
          if (colorMatch) {
            const hex = colorMatch[1].toUpperCase();
            let cleanHex = hex;
            if (cleanHex.length > 6) {
              cleanHex = cleanHex.substring(cleanHex.length - 6);
            } else {
              cleanHex = cleanHex.padStart(6, '0');
            }
            const b = cleanHex.substring(0, 2);
            const g = cleanHex.substring(2, 4);
            const r = cleanHex.substring(4, 6);
            // ASS color overrides replace the active color directly rather than stacking
            state.colorStack[state.colorStack.length - 1] = `#${r}${g}${b}`;
          }
        } else if (lowerCmd === 'c' || lowerCmd === '1c') {
          // ASS {\c} / {\1c} resets primary color back to the base style default
          state.colorStack[state.colorStack.length - 1] = state.defaultColor;
        }
      }
    }

    lastIndex = startIndex + tag.length;
  }

  if (lastIndex < text.length) {
    const txt = text.substring(lastIndex);
    if (txt) {
      spans.push({
        text: txt,
        bold: state.bold,
        italic: state.italic,
        underline: state.underline,
        color: state.colorStack[state.colorStack.length - 1]
      });
    }
  }

  return { spans, alignmentOverride };
}

function parseCueLinesToSpans(
  lines: string[],
  defaultColor: string,
  defaultBold: boolean = false,
  defaultItalic: boolean = false
): Array<{ spans: TextSpan[]; alignmentOverride: number | null }> {
  const state: SpanParseState = {
    bold: defaultBold,
    italic: defaultItalic,
    underline: false,
    colorStack: [defaultColor],
    defaultBold,
    defaultItalic,
    defaultColor,
  };
  return lines.map((line) => parseLineToSpansWithState(line, state));
}

function escapeCssFontFamily(family: string): string {
  return family.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function setSpanFont(ctx: CanvasRenderingContext2D, family: string, size: number, bold: boolean, italic: boolean) {
  const style = italic ? 'italic' : 'normal';
  const weight = bold ? 'bold' : 'normal';
  const safeFamily = escapeCssFontFamily(family);
  ctx.font = `${style} ${weight} ${size}px '${safeFamily}', 'Vazirmatn', 'Vazir', sans-serif`;
}

function wrapSpans(
  spans: TextSpan[],
  maxTextWidth: number,
  ctx: CanvasRenderingContext2D,
  fontFamily: string,
  baseFontSize: number
): TextSpan[][] {
  return wrapSpansBalanced(spans, maxTextWidth, (span) => {
    ctx.save();
    setSpanFont(ctx, fontFamily, baseFontSize, span.bold, span.italic);
    const width = ctx.measureText(span.text).width;
    ctx.restore();
    return width;
  });
}

function measureSpanWidths(ctx: CanvasRenderingContext2D, spans: TextSpan[], fontFamily: string, baseFontSize: number): number[] {
  return spans.map((span) => {
    ctx.save();
    setSpanFont(ctx, fontFamily, baseFontSize, span.bold, span.italic);
    const width = ctx.measureText(span.text).width;
    ctx.restore();
    return width;
  });
}

function drawUnderline(
  ctx: CanvasRenderingContext2D,
  width: number,
  fontSize: number,
  x: number,
  baselineY: number,
  color: string
): void {
  if (width <= 0) return;
  const underlineY = baselineY + Math.max(1, fontSize * 0.08);
  ctx.save();
  ctx.beginPath();
  ctx.lineWidth = Math.max(1, fontSize * 0.05);
  ctx.strokeStyle = color;
  ctx.moveTo(x, underlineY);
  ctx.lineTo(x + width, underlineY);
  ctx.stroke();
  ctx.restore();
}

export class HardsubController {
  private videoPathInput: HTMLInputElement | null = null;
  private subtitlePathInput: HTMLInputElement | null = null;
  private fontSelect: HTMLSelectElement | null = null;
  private fontFallbackHint: HTMLElement | null = null;
  private fontSizeSlider: HTMLInputElement | null = null;
  private fontSizeVal: HTMLElement | null = null;
  private positionYSlider: HTMLInputElement | null = null;
  private positionYVal: HTMLElement | null = null;
  private outlineSizeSlider: HTMLInputElement | null = null;
  private outlineSizeVal: HTMLElement | null = null;

  // Color controls
  private primaryColorPicker: HTMLInputElement | null = null;
  private outlineColorPicker: HTMLInputElement | null = null;
  private bgBoxToggle: HTMLInputElement | null = null;
  private bgBoxColorPicker: HTMLInputElement | null = null;
  private bgBoxOpacitySlider: HTMLInputElement | null = null;
  private bgBoxOpacityVal: HTMLElement | null = null;
  private bgBoxRadiusSlider: HTMLInputElement | null = null;
  private bgBoxRadiusVal: HTMLElement | null = null;

  // Color Swatches & Hex Indicators
  private swatchText: HTMLElement | null = null;
  private swatchOutline: HTMLElement | null = null;
  private swatchBg: HTMLElement | null = null;
  private hexTextLabel: HTMLElement | null = null;
  private hexBgLabel: HTMLElement | null = null;

  // Buttons & Toggles
  private boldToggle: HTMLButtonElement | null = null;
  private italicToggle: HTMLButtonElement | null = null;
  private formatSelect: HTMLSelectElement | null = null;
  private codecSelect: HTMLSelectElement | null = null;
  private hwSelect: HTMLSelectElement | null = null;
  private cancelBtn: HTMLButtonElement | null = null;
  private isCancelling: boolean = false;

  // Canvas-based subtitle preview (ASS-matching renderer)
  private subtitleCanvas: HTMLCanvasElement | null = null;
  private canvasCtx: CanvasRenderingContext2D | null = null;
  private currentSubtitleText: string = '';

  // Zero-Flicker Frame Buffer Canvas for Seamless Seeking
  private freezeCanvas: HTMLCanvasElement | null = null;
  private freezeCtx: CanvasRenderingContext2D | null = null;
  private isFreezingFrame: boolean = false;

  // Computed video display dimensions (updated by updateVideoPreviewOverlayBounds)
  private videoDisplayWidth: number = 0;
  private videoDisplayHeight: number = 0;
  private videoDisplayLeft: number = 0;
  private videoDisplayTop: number = 0;

  // Real Video Player & Media Controls
  private videoElement: HTMLVideoElement | null = null;
  private videoPlaceholder: HTMLElement | null = null;
  private placeholderIdle: HTMLElement | null = null;
  private placeholderLoading: HTMLElement | null = null;
  private placeholderLoadingText: HTMLElement | null = null;
  private videoStatusBadge: HTMLElement | null = null;
  private videoPlayBtn: HTMLButtonElement | null = null;
  private videoIconPlay: HTMLElement | null = null;
  private videoIconPause: HTMLElement | null = null;
  private videoSeekSlider: HTMLInputElement | null = null;
  private videoTimeDisplay: HTMLElement | null = null;
  private timeCurrentEl: HTMLElement | null = null;
  private timeTotalEl: HTMLElement | null = null;
  private btnJumpBack: HTMLButtonElement | null = null;
  private btnJumpFwd: HTMLButtonElement | null = null;
  private btnSpeed: HTMLButtonElement | null = null;
  private speedLabel: HTMLElement | null = null;
  private currentPlaybackSpeed: number = 1.0;
  private static readonly HARDSUB_SPEEDS = [0.75, 1.0, 1.25, 1.5, 2.0];
  private prevCueBtn: HTMLButtonElement | null = null;
  private nextCueBtn: HTMLButtonElement | null = null;

  // Player Volume & Fullscreen Controls
  private volumeControlWrapper: HTMLElement | null = null;
  private videoVolumeBtn: HTMLButtonElement | null = null;
  private videoIconVolUp: HTMLElement | null = null;
  private videoIconVolMute: HTMLElement | null = null;
  private videoVolumeSlider: HTMLInputElement | null = null;
  private videoFullscreenBtn: HTMLButtonElement | null = null;
  private videoIconFsEnter: HTMLElement | null = null;
  private videoIconFsExit: HTMLElement | null = null;
  private isPlayerFullscreen: boolean = false;
  private lastVolume: number = 1.0;

  // Player Volume HUD & Custom Viewport Controls
  private volumeHud: HTMLElement | null = null;
  private hudVolUp: HTMLElement | null = null;
  private hudVolLow: HTMLElement | null = null;
  private hudVolMute: HTMLElement | null = null;
  private hudVolText: HTMLElement | null = null;
  private hudTimeout: any = null;

  // Trackpad scroll seeking state
  private isScrollingSeek: boolean = false;
  private virtualCurrentTime: number = 0;
  private scrollSeekTimeout: any = null;
  private lastThrottleSeekTime: number = 0;

  // Triple Tab Studio Navigation (Editor, Style, Export)
  private panelHardsub: HTMLElement | null = null;
  private tabBtnEditor: HTMLButtonElement | null = null;
  private tabBtnStyle: HTMLButtonElement | null = null;
  private tabBtnExport: HTMLButtonElement | null = null;
  private tabViewEditor: HTMLElement | null = null;
  private tabViewStyle: HTMLElement | null = null;
  private tabViewExport: HTMLElement | null = null;
  private exportScrollContainer: HTMLElement | null = null;
  private actionDeck: HTMLElement | null = null;
  private exportScrollCueFrame: number | null = null;
  private exportScrollEventFrame: number | null = null;
  private completedScrollFrame: number | null = null;
  private pendingCompletedScroll: boolean = false;
  private currentStudioTab: 'editor' | 'style' | 'export' = 'editor';

  // Block Subtitle Editor Elements
  private searchInput: HTMLInputElement | null = null;
  private btnClearSearch: HTMLButtonElement | null = null;
  private subtitleCountBadge: HTMLElement | null = null;
  private subtitleListContainer: HTMLElement | null = null;
  private emptyCueNotice: HTMLElement | null = null;

  // Media Resource Accordion Elements
  private mediaStepEl: HTMLElement | null = null;
  private mediaStepHeader: HTMLElement | null = null;
  private mediaStepIcon: HTMLElement | null = null;
  private mediaStepChevron: HTMLElement | null = null;
  private mediaSummaryBadge: HTMLElement | null = null;

  // Dropzone Elements
  private videoDropZone: HTMLElement | null = null;
  private subDropZone: HTMLElement | null = null;
  private lblVideoName: HTMLElement | null = null;
  private lblVideoPath: HTMLElement | null = null;
  private lblSubName: HTMLElement | null = null;
  private lblSubPath: HTMLElement | null = null;
  private btnBrowseVideo: HTMLButtonElement | null = null;
  private btnBrowseSub: HTMLButtonElement | null = null;
  private btnClearVideo: HTMLButtonElement | null = null;
  private btnClearSub: HTMLButtonElement | null = null;
  private btnResetAll: HTMLButtonElement | null = null;

  // Telemetry HUD elements
  private progressFill: HTMLElement | null = null;
  private progressStatusText: HTMLElement | null = null;
  private progressPctText: HTMLElement | null = null;
  private hudPulseDot: HTMLElement | null = null;
  private telemetryBox: HTMLElement | null = null;

  // Export Panel Elements
  private resolutionSelect: HTMLSelectElement | null = null;
  private qualityPresetsContainer: HTMLElement | null = null;
  private qualityPresetBtns: NodeListOf<HTMLButtonElement> | null = null;
  private qualitySliderContainer: HTMLElement | null = null;
  private qualityParamLabel: HTMLElement | null = null;
  private qualityParamVal: HTMLElement | null = null;
  private qualitySlider: HTMLInputElement | null = null;
  private qualityHint: HTMLElement | null = null;
  private speedPresetSelect: HTMLSelectElement | null = null;
  private audioCodecSelect: HTMLSelectElement | null = null;
  private audioBitrateContainer: HTMLElement | null = null;
  private audioBitrateSelect: HTMLSelectElement | null = null;
  private ffmpegCmdPreview: HTMLElement | null = null;
  private btnCopyFfmpegCmd: HTMLButtonElement | null = null;
  private outputLocationModes: HTMLElement | null = null;
  private outputModeInputBtn: HTMLButtonElement | null = null;
  private outputModeCustomBtn: HTMLButtonElement | null = null;
  private outputCustomRow: HTMLElement | null = null;
  private outputDirText: HTMLElement | null = null;
  private btnOpenDir: HTMLButtonElement | null = null;
  private btnBrowseDir: HTMLButtonElement | null = null;
  private btnOpenFolder: HTMLButtonElement | null = null;
  private btnPlayVideo: HTMLButtonElement | null = null;
  private actionsBar: HTMLElement | null = null;
  private startBtn: HTMLButtonElement | null = null;
  private startBtnSpan: HTMLElement | null = null;
  private exportIcon: HTMLElement | null = null;
  private reexportIcon: HTMLElement | null = null;
  private btnResetStyle: HTMLButtonElement | null = null;
  private bundledFontOptgroup: HTMLOptGroupElement | null = null;
  private systemFontOptgroup: HTMLOptGroupElement | null = null;
  private hasCustomFontSelection: boolean = false;
  private lastExportedPath: string | null = null;
  private isBrowsingOutputDir: boolean = false;
  private isOpeningOutputDir: boolean = false;
  private openDirCooldownTimer: ReturnType<typeof setTimeout> | null = null;
  private lastStatusPayload: {
    progress: number;
    message: string;
    active: boolean;
    stage?: string;
    speed?: string;
    fps?: string;
  } | null = null;

  // Internal State
  private state: HardsubSettings = {
    videoPath: '',
    subtitlePath: '',
    outputPath: '',
    outputDirMode: 'input_dir',
    outputDir: '',
    outputFormat: 'mp4',
    videoCodec: 'h264',
    hwAccel: 'cpu',
    videoQualityMode: 'preset',
    videoQualityPreset: 'balanced',
    videoQualityValue: 22,
    videoPresetSpeed: 'medium',
    resolutionScale: 'original',
    fontName: 'Vazirmatn',
    fontSize: 14,
    primaryColor: '#FFFFFF',
    outlineColor: '#000000',
    outlineSize: DEFAULT_HARDSUB_OUTLINE_SIZE,
    bgBox: false,
    bgBoxColor: '#000000',
    bgBoxOpacity: 50,
    bgBoxRadius: 0,
    positionY: 30,
    bold: true,
    italic: false,
    alignment: 2, // Bottom center
    audioCodec: 'copy',
    audioBitrate: '192k',
  };

  private storageDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  private styleStorageDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  private qualityScaleSig: string | null = null;
  private qualityScaleMin = 0;
  private qualityScaleMax = 51;
  private qualityScaleHigherIsBetter = false;
  private isEncoding: boolean = false;
  private cachedHwStatus: HardwareStatus | null = null;
  private updateAlignmentUI: () => void = () => {};
  private subtitleCues: SubtitleCue[] = [];
  private cueNormCache = new WeakMap<
    SubtitleCue,
    { text: string; textNoSpace: string; cueNum: string; timeText: string; timeTextNoSpace: string }
  >();
  private maxCueDuration: number = 0;
  private activeCueId: number | null = null;
  private searchFilterQuery: string = '';
  private searchDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  private _lastRenderKey: string = '';
  private _lastUIStateKey: string = '';
  private isUserSeeking: boolean = false;
  private targetClickedCueId: number | null = null;
  private clickLockTimer: any = null;
  private isSubtitlesModified: boolean = false;
  private isSeekingVideo: boolean = false;
  private pendingSeek: { time: number; precise: boolean } | null = null;
  private wasPlayingBeforeSeek: boolean = false;
  private videoLoadGeneration = 0;
  private pageActive = false;
  private pendingLocalizationRefresh = false;
  private disposed = false;
  private phase: 'idle' | 'loading' | 'preparing' | 'ready' | 'error' | 'cancelled' = 'idle';
  private playbackError: 'network' | 'decode' | 'timeout' | null = null;
  private candidateId = '';
  private expectedMediaUrl = '';
  private playIntent = false;
  private playSerial = 0;
  private subtitleSerial = 0;
  private fontScaleSerial = 0;
  private encodeSerial = 0;
  private cancelRetryPending = false;
  private isCompanionSubtitle = false;
  private lastFailedErrorText: string | null = null;
  private pendingSubtitleLoad: { path: string; promise: Promise<void> } | null = null;
  private domTeardowns: Array<() => void> = [];
  private mediaTeardowns: Array<() => void> = [];
  private nativeTeardowns: Array<() => void> = [];
  private resizeObserver: ResizeObserver | null = null;
  private resizeFrame: number | null = null;
  private resizeDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  private controlsTimeout: ReturnType<typeof setTimeout> | null = null;
  private clickTimeout: ReturnType<typeof setTimeout> | null = null;
  private accordionTimeout: ReturnType<typeof setTimeout> | null = null;
  private seekWatchdog: ReturnType<typeof setTimeout> | null = null;
  private freezeTimeout: ReturnType<typeof setTimeout> | null = null;
  private freezeAnimationFrame: number | null = null;
  private videoFrameCallback: number | null = null;
  private seekSerial = 0;
  private activeSeekPrecise = true;
  private previewRequestCounter = Date.now() * 1000;
  private previewRequestId: number | null = null;
  private previewUnlisten: (() => void) | null = null;
  private previewStage: PreviewProgress['stage'] | null = null;
  private previewProgress: number | null = null;
  private previewError: PreviewError | null = null;
  private previewCandidateStage: PreviewCandidate['stage'] | null = null;
  private attemptedCandidates = new Set<string>();
  private loadingTimeout: ReturnType<typeof setTimeout> | null = null;
  private sourceInfo: SourceInfo | null = null;
  private directSourceGeometry: { width: number; height: number } | null = null;
  private previewStatus: HTMLElement | null = null;
  private previewStatusText: HTMLElement | null = null;
  private previewProgressElement: HTMLProgressElement | null = null;
  private previewDetail: HTMLElement | null = null;
  private previewOriginalNote: HTMLElement | null = null;
  private previewCancelBtn: HTMLButtonElement | null = null;
  private previewRetryBtn: HTMLButtonElement | null = null;

  private on<K extends keyof GlobalEventHandlersEventMap>(target: EventTarget | null | undefined, type: K, handler: (event: GlobalEventHandlersEventMap[K]) => void, options?: AddEventListenerOptions): void;
  private on(target: EventTarget | null | undefined, type: string, handler: EventListener, options?: AddEventListenerOptions): void;
  private on(target: EventTarget | null | undefined, type: string, handler: EventListener, options?: AddEventListenerOptions): void {
    if (!target || this.disposed) return;
    target.addEventListener(type, handler, options);
    this.domTeardowns.push(() => target.removeEventListener(type, handler, options));
  }

  private retainNativeListener(registration: Promise<() => void>): void {
    void registration.then(unlisten => {
      if (this.disposed) unlisten();
      else this.nativeTeardowns.push(unlisten);
    }).catch(error => console.warn('Could not register hardsub listener:', error));
  }

  public setPageActive(active: boolean): void {
    if (this.disposed || this.pageActive === active) return;
    this.pageActive = active;
    if (!active) {
      this.clearPlayerWork();
      this.videoElement?.pause();
      this.exitPreviewFullscreen();
    } else {
      if (this.pendingLocalizationRefresh) {
        this.pendingLocalizationRefresh = false;
        this.refreshLocalization();
      } else if (this.currentStudioTab === 'editor') {
        this.resizeAllCueTextareas();
      } else if (this.currentStudioTab === 'export') {
        this.updateExportScrollCue();
      }
      if (this.phase === 'ready') {
        this.updateVideoPreviewOverlayBounds();
        this.updatePlaybackTime();
      }
    }
    this.renderPlayerPhase();
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.pageActive = false;
    ++this.videoLoadGeneration;
    this.resetVideoSource();
    void this.releasePreview();
    this.phase = 'idle';
    this.resizeObserver?.disconnect();
    if (this.resizeFrame !== null) cancelAnimationFrame(this.resizeFrame);
    if (this.exportScrollCueFrame !== null) {
      cancelAnimationFrame(this.exportScrollCueFrame);
      this.exportScrollCueFrame = null;
    }
    if (this.exportScrollEventFrame !== null) {
      cancelAnimationFrame(this.exportScrollEventFrame);
      this.exportScrollEventFrame = null;
    }
    if (this.completedScrollFrame !== null) {
      cancelAnimationFrame(this.completedScrollFrame);
      this.completedScrollFrame = null;
    }
    this.pendingCompletedScroll = false;
    if (this.resizeDebounceTimer !== null) {
      clearTimeout(this.resizeDebounceTimer);
      this.resizeDebounceTimer = null;
    }
    if (this.storageDebounceTimer !== null) clearTimeout(this.storageDebounceTimer);
    if (this.openDirCooldownTimer !== null) {
      clearTimeout(this.openDirCooldownTimer);
      this.openDirCooldownTimer = null;
    }
    this.isOpeningOutputDir = false;
    if (this.styleStorageDebounceTimer !== null) clearTimeout(this.styleStorageDebounceTimer);
    if (this.searchDebounceTimer !== null) clearTimeout(this.searchDebounceTimer);
    for (const teardown of this.domTeardowns.splice(0)) teardown();
    for (const teardown of this.nativeTeardowns.splice(0)) teardown();
  }

  private clearPlayerWork(): void {
    this.playIntent = false;
    this.wasPlayingBeforeSeek = false;
    this.isUserSeeking = false;
    this.isScrollingSeek = false;
    this.isSeekingVideo = false;
    this.pendingSeek = null;
    this.virtualCurrentTime = 0;
    this.lastThrottleSeekTime = 0;
    this.targetClickedCueId = null;
    for (const timer of [this.scrollSeekTimeout, this.clickLockTimer, this.hudTimeout, this.controlsTimeout, this.clickTimeout, this.accordionTimeout, this.seekWatchdog]) {
      if (timer !== null) clearTimeout(timer);
    }
    this.scrollSeekTimeout = this.clickLockTimer = this.hudTimeout = null;
    this.controlsTimeout = this.clickTimeout = this.accordionTimeout = this.seekWatchdog = null;
    ++this.seekSerial;
    ++this.playSerial;
    this.cancelFreezeCallbacks();
    this.dismissFreezeFrame();
    if (this.volumeHud) this.volumeHud.style.display = 'none';
    const container = typeof document !== 'undefined' ? document.getElementById('hardsub-player-container') : null;
    if (container) container.style.cursor = '';
  }

  private resetVideoSource(): void {
    this.clearLoadingTimeout();
    for (const teardown of this.mediaTeardowns.splice(0)) teardown();
    this.clearPlayerWork();
    this.candidateId = '';
    this.expectedMediaUrl = '';
    this.videoElement?.pause();
    this.videoElement?.removeAttribute('src');
    this.videoElement?.load();
    if (this.videoElement) this.videoElement.style.display = 'none';
    if (this.videoPlaceholder) {
      this.videoPlaceholder.style.display = 'flex';
      this.videoPlaceholder.style.cursor = 'pointer';
      if (this.placeholderIdle) this.placeholderIdle.style.display = 'flex';
      if (this.placeholderLoading) this.placeholderLoading.style.display = 'none';
    }
    if (this.videoSeekSlider) this.videoSeekSlider.value = '0';
    this.updateSeekSliderProgress(0);
    if (this.timeCurrentEl) this.timeCurrentEl.innerHTML = '00:00<span class="timecode-ms">.000</span>';
    if (this.timeTotalEl) this.timeTotalEl.innerHTML = '00:00<span class="timecode-ms">.000</span>';
    if (this.videoTimeDisplay) this.videoTimeDisplay.textContent = '00:00 / 00:00';
    this.activeCueId = null;
    document.querySelectorAll('.subtitle-cue-card.active').forEach(card => card.classList.remove('active'));
    this.currentSubtitleText = '';
    this._lastRenderKey = '';
    if (this.subtitleCanvas) this.canvasCtx?.clearRect(0, 0, this.subtitleCanvas.width, this.subtitleCanvas.height);
    this.videoDisplayWidth = this.videoDisplayHeight = this.videoDisplayLeft = this.videoDisplayTop = 0;
  }

  private canInteractWithVideo(): boolean {
    return !this.disposed && this.pageActive && this.phase === 'ready' && !!this.videoElement;
  }

  private canSeek(): boolean {
    const video = this.videoElement;
    return this.canInteractWithVideo() && !!video && video.readyState >= 1 && Number.isFinite(video.duration) && video.duration > 0;
  }

  private isModalOverlayOpen(): boolean {
    return typeof document.querySelector === 'function' && Boolean(
      document.querySelector('.modal-overlay.show, #app-modal-overlay:not([style*="display: none"]), #shortcuts-modal-overlay.show')
    );
  }

  private setControlsGroupDisabled(container: HTMLElement | null, disabled: boolean): void {
    if (!container) return;
    container.classList.toggle('control-disabled', disabled);
    container.setAttribute?.('aria-disabled', String(disabled));
    const controls = typeof container.querySelectorAll === 'function'
      ? container.querySelectorAll('input, button, select, textarea')
      : [];
    controls.forEach((el) => {
      (el as HTMLInputElement | HTMLButtonElement | HTMLSelectElement | HTMLTextAreaElement).disabled = disabled;
    });
  }

  private clearExportOutcomeUI(): void {
    this.lastExportedPath = null;
    this.lastStatusPayload = null;
    this.lastFailedErrorText = null;
    this.pendingCompletedScroll = false;
    if (this.btnOpenFolder) {
      this.btnOpenFolder.style.display = 'none';
    }
    if (this.btnPlayVideo) {
      this.btnPlayVideo.style.display = 'none';
    }
    if (this.telemetryBox) {
      this.telemetryBox.style.display = 'flex';
    }
    if (this.progressFill) {
      this.progressFill.style.width = '0%';
    }
    if (this.progressPctText) {
      this.progressPctText.textContent = '0%';
    }
    if (this.progressStatusText) {
      this.progressStatusText.textContent = t('transcribe.standingBy');
    }
    this.updateEncodingUIState(this.isEncoding);
  }

  private isInteractiveTarget(target: EventTarget | null): boolean {
    const element = target as HTMLElement | null;
    return !!element && (!!element.isContentEditable || !!element.closest?.('input, textarea, select, button, a[href], summary, [contenteditable]:not([contenteditable="false"]), [role="button"], [role="link"], [role="tab"], [role="tablist"], [role="menu"], [role="menuitem"], [role="listbox"], [role="option"], [role="combobox"], [role="slider"], [role="spinbutton"], [role="dialog"], #hardsub-video-placeholder, #hardsub-preview-status'));
  }

  private playVideo(): void {
    const video = this.videoElement;
    if (!video || !this.canInteractWithVideo()) return;
    const generation = this.videoLoadGeneration;
    const candidate = this.candidateId;
    const serial = ++this.playSerial;
    this.playIntent = true;
    this.syncPlayPauseUI();
    void video.play().then(() => {
      if (generation !== this.videoLoadGeneration || candidate !== this.candidateId) return;
      if (!this.canInteractWithVideo() || !this.playIntent) video.pause();
    }).catch(() => {
      if (serial === this.playSerial && generation === this.videoLoadGeneration && candidate === this.candidateId) {
        this.playIntent = false;
        this.syncPlayPauseUI();
      }
    });
  }

  private togglePlayback(): void {
    if (!this.canInteractWithVideo() || !this.videoElement) return;
    const isPlayingOrIntended = (this.playIntent || !this.videoElement.paused) && !this.videoElement.ended;
    if (isPlayingOrIntended) {
      ++this.playSerial;
      this.playIntent = false;
      this.wasPlayingBeforeSeek = false;
      this.videoElement.pause();
      this.syncPlayPauseUI();
    } else {
      this.playVideo();
    }
  }

  // libass interprets \fs as the GDI cell height (usWinAscent+usWinDescent) while the
  // canvas preview uses CSS (em) semantics; these metrics reconcile the layout bounds
  // (see get_font_render_scale on the Rust side).
  private fontMetrics: { scale: number; ascentRatio: number; descentRatio: number } = {
    scale: 1,
    ascentRatio: 0.78,
    descentRatio: 0.22,
  };

  public getSmartDefaultFont(): string {
    try {
      if (isRtlLanguage(getLanguage())) {
        return 'Vazirmatn';
      }
    } catch {
      // ignore
    }
    return 'Inter';
  }

  constructor() {
    const init = () => {
      if (this.disposed) return;
      this.state.fontName = this.getSmartDefaultFont();
      this.initDOMElements();
      [
        this.fontSizeSlider,
        this.positionYSlider,
        this.outlineSizeSlider,
        this.bgBoxOpacitySlider,
        this.bgBoxRadiusSlider,
        this.qualitySlider,
      ].forEach((slider) => {
        if (slider) this.updateSliderBackground(slider);
      });
      const isSplashActive =
        typeof document !== 'undefined' &&
        Boolean(document.getElementById('splash-curtain')) &&
        !document.documentElement?.classList?.contains('app-ready');
      if (!isSplashActive) {
        this.loadFontsAndHardware();
      } else {
        this.updateSupportedCodecs();
      }
      this.loadExportSettingsFromStorage();
      this.loadStyleSettingsFromStorage();
      this.setupEventListeners();
      this.setupExportEventListeners();
      this.setupVideoPlayerEvents();
      this.setupStudioTabEvents();
      this.setupDragAndDropListeners();
      this.listenToProgressEvents();
      this.syncStyleDOMFromState();
      this.updateQualitySliderConfig();
      this.updateQualityUI();
      this.updateAudioUI();
      this.updateSpeedPresetUI();
      this.updateFfmpegCommandPreview();
      this.updateEncodingUIState(false);
      this.updateVolumeIcons(1.0, false);

      let lastSubtitleContainerWidth = 0;
      const syncCueTextareaWidths = () => {
        if (!this.subtitleListContainer) return;
        const curW = this.subtitleListContainer.clientWidth;
        if (curW === 0) {
          // Reset cached width while hidden so re-showing at the same width re-measures cues loaded offscreen.
          lastSubtitleContainerWidth = 0;
        } else if (Math.abs(curW - lastSubtitleContainerWidth) > 1) {
          lastSubtitleContainerWidth = curW;
          this.resizeAllCueTextareas();
        }
      };
      const container = document.getElementById('hardsub-player-container');
      if (container || this.subtitleListContainer || this.exportScrollContainer || this.ffmpegCmdPreview || this.outputCustomRow) {
        this.resizeObserver = new ResizeObserver(() => {
          if (this.resizeFrame !== null) cancelAnimationFrame(this.resizeFrame);
          this.resizeFrame = requestAnimationFrame(() => {
            this.resizeFrame = null;
            if (!this.disposed) {
              this.updateVideoPreviewOverlayBounds(false);
              syncCueTextareaWidths();
              this.updateExportScrollCue();
              if (this.resizeDebounceTimer !== null) clearTimeout(this.resizeDebounceTimer);
              this.resizeDebounceTimer = setTimeout(() => {
                this.resizeDebounceTimer = null;
                if (!this.disposed) {
                  this.updateVideoPreviewOverlayBounds(true);
                  syncCueTextareaWidths();
                  this.updateExportScrollCue();
                }
              }, 60);
            }
          });
        });
        if (container) {
          this.resizeObserver.observe(container);
        }
        if (this.videoElement) {
          this.resizeObserver.observe(this.videoElement);
        }
        if (this.subtitleListContainer) {
          this.resizeObserver.observe(this.subtitleListContainer);
        }
        if (this.exportScrollContainer) {
          this.resizeObserver.observe(this.exportScrollContainer);
        }
        if (this.ffmpegCmdPreview) {
          this.resizeObserver.observe(this.ffmpegCmdPreview);
        }
        if (this.outputCustomRow) {
          this.resizeObserver.observe(this.outputCustomRow);
        }
      }
    };

    if (document.readyState === 'loading') {
      this.on(document, 'DOMContentLoaded', init);
    } else {
      init();
    }
  }

  private initDOMElements() {
    this.videoPathInput = document.getElementById('hardsub-video-path') as HTMLInputElement;
    this.subtitlePathInput = document.getElementById('hardsub-sub-path') as HTMLInputElement;
    this.fontSelect = document.getElementById('hardsub-font') as HTMLSelectElement;
    this.fontFallbackHint = document.getElementById('hardsub-font-fallback-hint');
    this.fontSizeSlider = document.getElementById('hardsub-fontsize') as HTMLInputElement;
    this.fontSizeVal = document.getElementById('hardsub-fontsize-val');
    this.positionYSlider = document.getElementById('hardsub-posy') as HTMLInputElement;
    this.positionYVal = document.getElementById('hardsub-posy-val');
    this.outlineSizeSlider = document.getElementById('hardsub-outline-size') as HTMLInputElement;
    this.outlineSizeVal = document.getElementById('hardsub-outline-val');

    this.primaryColorPicker = document.getElementById('hardsub-color-text') as HTMLInputElement;
    this.outlineColorPicker = document.getElementById('hardsub-color-outline') as HTMLInputElement;
    this.bgBoxToggle = document.getElementById('hardsub-bgbox-toggle') as HTMLInputElement;
    this.bgBoxColorPicker = document.getElementById('hardsub-color-bg') as HTMLInputElement;
    this.bgBoxOpacitySlider = document.getElementById('hardsub-bgbox-opacity') as HTMLInputElement;
    this.bgBoxOpacityVal = document.getElementById('hardsub-bgbox-opacity-val');
    this.bgBoxRadiusSlider = document.getElementById('hardsub-bgbox-radius') as HTMLInputElement;
    this.bgBoxRadiusVal = document.getElementById('hardsub-bgbox-radius-val');

    this.swatchText = document.getElementById('hardsub-swatch-text');
    this.swatchOutline = document.getElementById('hardsub-swatch-outline');
    this.swatchBg = document.getElementById('hardsub-swatch-bg');
    this.hexTextLabel = document.getElementById('hardsub-hex-text');
    this.hexBgLabel = document.getElementById('hardsub-hex-bg');

    this.boldToggle = document.getElementById('hardsub-btn-bold') as HTMLButtonElement;
    this.italicToggle = document.getElementById('hardsub-btn-italic') as HTMLButtonElement;
    this.formatSelect = document.getElementById('hardsub-format') as HTMLSelectElement;
    this.codecSelect = document.getElementById('hardsub-codec') as HTMLSelectElement;
    this.hwSelect = document.getElementById('hardsub-hw') as HTMLSelectElement;
    this.cancelBtn = document.getElementById('btn-cancel-hardsub') as HTMLButtonElement;

    // Export Tab Elements
    this.resolutionSelect = document.getElementById('hardsub-resolution') as HTMLSelectElement;
    this.qualityPresetsContainer = document.getElementById('hardsub-quality-presets-container');
    this.qualityPresetBtns = document.querySelectorAll('.quality-preset-btn');
    this.qualitySliderContainer = document.getElementById('hardsub-quality-slider-container');
    this.qualityParamLabel = document.getElementById('hardsub-quality-param-label');
    this.qualityParamVal = document.getElementById('hardsub-quality-param-val');
    this.qualitySlider = document.getElementById('hardsub-quality-slider') as HTMLInputElement;
    this.qualityHint = document.getElementById('hardsub-quality-hint');
    this.speedPresetSelect = document.getElementById('hardsub-speed-preset') as HTMLSelectElement;
    this.audioCodecSelect = document.getElementById('hardsub-audio-codec') as HTMLSelectElement;
    this.audioBitrateContainer = document.getElementById('hardsub-audio-bitrate-container');
    this.audioBitrateSelect = document.getElementById('hardsub-audio-bitrate') as HTMLSelectElement;
    this.ffmpegCmdPreview = document.getElementById('hardsub-ffmpeg-cmd-preview');
    this.btnCopyFfmpegCmd = document.getElementById('btn-copy-ffmpeg-cmd') as HTMLButtonElement;

    this.subtitleCanvas = document.getElementById('hardsub-subtitle-canvas') as HTMLCanvasElement;
    if (this.subtitleCanvas) {
      this.canvasCtx = this.subtitleCanvas.getContext('2d');
    }

    this.freezeCanvas = document.getElementById('hardsub-freeze-canvas') as HTMLCanvasElement;
    if (this.freezeCanvas) {
      this.freezeCtx = this.freezeCanvas.getContext('2d');
    }

    // Video Player & Controls
    this.videoElement = document.getElementById('hardsub-video-element') as HTMLVideoElement;
    this.videoPlaceholder = document.getElementById('hardsub-video-placeholder');
    this.placeholderIdle = document.getElementById('hardsub-placeholder-idle');
    this.placeholderLoading = document.getElementById('hardsub-placeholder-loading');
    this.placeholderLoadingText = document.getElementById('hardsub-placeholder-loading-text');
    this.videoStatusBadge = document.getElementById('hardsub-video-status-badge');
    this.previewStatus = document.getElementById('hardsub-preview-status');
    this.previewStatusText = document.getElementById('hardsub-preview-status-text');
    this.previewProgressElement = document.getElementById('hardsub-preview-progress') as HTMLProgressElement;
    this.previewDetail = document.getElementById('hardsub-preview-detail');
    this.previewOriginalNote = document.getElementById('hardsub-preview-original-note');
    this.previewCancelBtn = document.getElementById('btn-cancel-hardsub-preview') as HTMLButtonElement;
    this.previewRetryBtn = document.getElementById('btn-retry-hardsub-preview') as HTMLButtonElement;
    this.videoPlayBtn = document.getElementById('hardsub-btn-play') as HTMLButtonElement;
    this.videoIconPlay = document.getElementById('hardsub-icon-play');
    this.videoIconPause = document.getElementById('hardsub-icon-pause');
    this.videoSeekSlider = document.getElementById('hardsub-video-seek') as HTMLInputElement;
    this.videoTimeDisplay = document.getElementById('hardsub-video-time');
    this.timeCurrentEl = document.getElementById('hardsub-time-current');
    this.timeTotalEl = document.getElementById('hardsub-time-total');
    this.btnJumpBack = document.getElementById('hardsub-btn-jump-back') as HTMLButtonElement | null;
    this.btnJumpFwd = document.getElementById('hardsub-btn-jump-fwd') as HTMLButtonElement | null;
    this.btnSpeed = document.getElementById('hardsub-btn-speed') as HTMLButtonElement | null;
    this.speedLabel = document.getElementById('hardsub-speed-label');
    this.prevCueBtn = document.getElementById('hardsub-btn-prev-cue') as HTMLButtonElement;
    this.nextCueBtn = document.getElementById('hardsub-btn-next-cue') as HTMLButtonElement;

    // Player Volume & Fullscreen Controls
    this.volumeControlWrapper = document.getElementById('hardsub-volume-wrapper');
    this.videoVolumeBtn = document.getElementById('hardsub-btn-volume') as HTMLButtonElement;
    if (!this.volumeControlWrapper && this.videoVolumeBtn) {
      this.volumeControlWrapper = this.videoVolumeBtn.closest('.volume-control-wrapper') as HTMLElement | null;
    }
    this.videoIconVolUp = document.getElementById('hardsub-icon-vol-up');
    this.videoIconVolMute = document.getElementById('hardsub-icon-vol-mute');
    this.videoVolumeSlider = document.getElementById('hardsub-volume-slider') as HTMLInputElement;
    this.videoFullscreenBtn = document.getElementById('hardsub-btn-fullscreen') as HTMLButtonElement;
    this.videoIconFsEnter = document.getElementById('hardsub-icon-fs-enter');
    this.videoIconFsExit = document.getElementById('hardsub-icon-fs-exit');

    // Query HUD elements
    this.volumeHud = document.getElementById('hardsub-volume-hud');
    this.hudVolUp = document.getElementById('hardsub-hud-vol-up');
    this.hudVolLow = document.getElementById('hardsub-hud-vol-low');
    this.hudVolMute = document.getElementById('hardsub-hud-vol-mute');
    this.hudVolText = document.getElementById('hardsub-volume-hud-text');

    // Media Resource Accordion Elements
    this.mediaStepEl = document.getElementById('hardsub-media-step');
    this.mediaStepHeader = document.getElementById('hardsub-media-step-header');
    this.mediaStepIcon = document.getElementById('hardsub-media-step-icon');
    this.mediaStepChevron = document.getElementById('hardsub-media-chevron');
    this.mediaSummaryBadge = document.getElementById('hardsub-media-summary-badge');
    this.btnResetAll = document.getElementById('btn-reset-hardsub-all') as HTMLButtonElement | null;

    // Dropzone Elements
    this.videoDropZone = document.getElementById('hardsub-video-drop-zone');
    this.subDropZone = document.getElementById('hardsub-sub-drop-zone');
    this.lblVideoName = document.getElementById('lbl-hardsub-video-name');
    this.lblVideoPath = document.getElementById('lbl-hardsub-video-path');
    this.lblSubName = document.getElementById('lbl-hardsub-sub-name');
    this.lblSubPath = document.getElementById('lbl-hardsub-sub-path');
    this.btnBrowseVideo = document.getElementById('btn-browse-video') as HTMLButtonElement | null;
    this.btnBrowseSub = document.getElementById('btn-browse-sub') as HTMLButtonElement | null;
    this.btnClearVideo = document.getElementById('btn-clear-hardsub-video') as HTMLButtonElement | null;
    this.btnClearSub = document.getElementById('btn-clear-hardsub-sub') as HTMLButtonElement | null;

    // Tabs (3 Dedicated Studio Panels)
    this.panelHardsub = document.getElementById('panel-hardsub');
    this.tabBtnEditor = document.getElementById('hardsub-tab-btn-editor') as HTMLButtonElement;
    this.tabBtnStyle = document.getElementById('hardsub-tab-btn-style') as HTMLButtonElement;
    this.tabBtnExport = document.getElementById('hardsub-tab-btn-export') as HTMLButtonElement;
    this.tabViewEditor = document.getElementById('hardsub-tab-view-editor');
    this.tabViewStyle = document.getElementById('hardsub-tab-view-style');
    this.tabViewExport = document.getElementById('hardsub-tab-view-export');
    this.exportScrollContainer = document.getElementById('hardsub-export-scroll');
    this.actionDeck = document.getElementById('hardsub-action-deck');

    // Subtitle Editor Block List
    this.searchInput = document.getElementById('hardsub-search-input') as HTMLInputElement;
    this.btnClearSearch = document.getElementById('btn-clear-hardsub-search') as HTMLButtonElement | null;
    this.subtitleCountBadge = document.getElementById('hardsub-subtitle-count');
    this.subtitleListContainer = document.getElementById('hardsub-subtitle-list');
    this.emptyCueNotice = document.getElementById('hardsub-empty-cue-notice');

    // HUD
    this.progressFill = document.getElementById('hardsub-progress-fill');
    this.progressStatusText = document.getElementById('hardsub-status-text');
    this.progressPctText = document.getElementById('hardsub-pct-text');
    this.hudPulseDot = document.getElementById('hardsub-hud-pulse');
    this.telemetryBox = document.getElementById('hardsub-telemetry-box');

    // Output Folder Controls & Completion Action
    this.outputLocationModes = document.getElementById('hardsub-output-location-modes');
    this.outputModeInputBtn = document.getElementById('hardsub-output-mode-input') as HTMLButtonElement;
    this.outputModeCustomBtn = document.getElementById('hardsub-output-mode-custom') as HTMLButtonElement;
    this.outputCustomRow = document.getElementById('hardsub-output-custom-row');
    this.outputDirText = document.getElementById('hardsub-output-dir-text');
    this.btnOpenDir = document.getElementById('btn-open-hardsub-dir') as HTMLButtonElement;
    this.btnBrowseDir = document.getElementById('btn-browse-hardsub-dir') as HTMLButtonElement;
    this.btnOpenFolder = document.getElementById('btn-open-hardsub-folder') as HTMLButtonElement;
    this.btnPlayVideo = document.getElementById('btn-play-hardsub-video') as HTMLButtonElement;
    this.actionsBar = document.getElementById('hardsub-actions-bar');
    this.startBtn = document.getElementById('btn-start-hardsub') as HTMLButtonElement | null;
    this.startBtnSpan = this.startBtn?.querySelector('span') ?? null;
    this.exportIcon = document.getElementById('hardsub-icon-export');
    this.reexportIcon = document.getElementById('hardsub-icon-reexport');
    this.btnResetStyle = document.getElementById('btn-reset-hardsub-style') as HTMLButtonElement | null;
  }

  private syncFontSelectUI(): void {
    if (!this.fontSelect) return;
    this.fontSelect.value = this.state.fontName;
    if (typeof (window as any)?.syncCustomSelects === 'function') {
      (window as any).syncCustomSelects(false, true);
    }
  }

  public async loadFontsAndHardware() {
    try {
      const fonts = await invoke<FontItem[]>('get_system_fonts');
      if (this.fontSelect && Array.isArray(fonts) && fonts.length > 0) {
        this.fontSelect.innerHTML = '';

        const bundledGroup = document.createElement('optgroup');
        bundledGroup.label = t('hardsub.bundledFontsGroup');

        const systemGroup = document.createElement('optgroup');
        systemGroup.label = t('hardsub.systemFontsGroup');

        fonts.forEach((f) => {
          const opt = document.createElement('option');
          opt.value = f.name.toString();
          opt.textContent = f.source === 'bundled' ? `★ ${f.name}` : f.name.toString();
          if (f.source === 'bundled') {
            bundledGroup.appendChild(opt);
          } else {
            systemGroup.appendChild(opt);
          }
        });

        this.bundledFontOptgroup = bundledGroup;
        this.fontSelect.appendChild(bundledGroup);
        if (systemGroup.children.length > 0) {
          this.systemFontOptgroup = systemGroup;
          this.fontSelect.appendChild(systemGroup);
        } else {
          this.systemFontOptgroup = null;
        }

        if (!this.hasCustomFontSelection) {
          this.state.fontName = this.getDefaultFontForCurrentCues();
        }
        let targetFont = this.state.fontName || this.getDefaultFontForCurrentCues();
        const availableOptions = Array.from(this.fontSelect.options ?? []);
        if (availableOptions.length > 0 && !availableOptions.some((o) => o.value === targetFont)) {
          this.hasCustomFontSelection = false;
          targetFont = this.getDefaultFontForCurrentCues();
        }
        this.state.fontName = targetFont;
        this.syncFontSelectUI();
      }
    } catch (e) {
      console.warn('Failed to load system fonts:', e);
    }

    void this.refreshFontRenderScale().then((applied) => {
      if (applied && !this.disposed && this.phase === 'ready') {
        this.updateLivePreview();
      }
    });

    try {
      const hwStatus = await invoke<HardwareStatus>('check_hardware_encoders');
      if (hwStatus && typeof hwStatus === 'object') {
        this.cachedHwStatus = hwStatus;
        this.populateHardwareDropdown(hwStatus);
      } else {
        this.updateSupportedCodecs();
        this.updateQualitySliderConfig();
        this.updateQualityUI();
        this.updateFfmpegCommandPreview();
      }
    } catch (e) {
      console.warn('Failed to probe hardware encoders:', e);
      this.updateSupportedCodecs();
      this.updateQualitySliderConfig();
      this.updateQualityUI();
      this.updateFfmpegCommandPreview();
    }
  }

  private populateHardwareDropdown(hwStatus: HardwareStatus) {
    if (!this.hwSelect) return;
    this.hwSelect.innerHTML = '';

    // Standard CPU is always available on all platforms
    const cpuOpt = document.createElement('option');
    cpuOpt.value = 'cpu';
    cpuOpt.textContent = t('hardsub.hwCpu');
    this.hwSelect.appendChild(cpuOpt);

    if (hwStatus.hasVideotoolbox) {
      const vtOpt = document.createElement('option');
      vtOpt.value = 'videotoolbox';
      vtOpt.textContent = t('hardsub.hwVt');
      this.hwSelect.appendChild(vtOpt);
    }

    if (hwStatus.hasNvenc) {
      const nvencOpt = document.createElement('option');
      nvencOpt.value = 'nvenc';
      nvencOpt.textContent = t('hardsub.hwNvenc');
      this.hwSelect.appendChild(nvencOpt);
    }

    if (hwStatus.hasQsv) {
      const qsvOpt = document.createElement('option');
      qsvOpt.value = 'qsv';
      qsvOpt.textContent = t('hardsub.hwQsv');
      this.hwSelect.appendChild(qsvOpt);
    }

    if (hwStatus.hasVaapi) {
      const vaapiOpt = document.createElement('option');
      vaapiOpt.value = 'vaapi';
      vaapiOpt.textContent = t('hardsub.hwVaapi');
      this.hwSelect.appendChild(vaapiOpt);
    }

    // Verify if currently selected hwAccel is supported on this device
    const matchingOption = this.hwSelect.querySelector(`option[value="${this.state.hwAccel}"]`);
    if (matchingOption) {
      this.hwSelect.value = this.state.hwAccel;
    } else {
      const prevChoice = this.state.hwAccel;
      // Prefer fastest available GPU accelerator or fallback to CPU
      let fallback = 'cpu';
      if (hwStatus.hasVideotoolbox) fallback = 'videotoolbox';
      else if (hwStatus.hasNvenc) fallback = 'nvenc';
      else if (hwStatus.hasVaapi) fallback = 'vaapi';
      else if (hwStatus.hasQsv) fallback = 'qsv';

      this.state.hwAccel = fallback;
      this.hwSelect.value = fallback;

      if (prevChoice && prevChoice !== 'cpu' && prevChoice !== fallback) {
        const notifyFn = (window as any).showNotification;
        const newLabel = this.hwSelect.options[this.hwSelect.selectedIndex]?.text || fallback;
        if (typeof notifyFn === 'function') {
          notifyFn(t('hardsub.hwNotSupportedSwitch', { prev: prevChoice, curr: newLabel }), 'info', 5000);
        }
      }
    }
    this.updateSupportedCodecs();
    this.enforceContainerCompatibility('codec', true);
    this.updateQualitySliderConfig();
    this.updateQualityUI();
    this.updateFfmpegCommandPreview();
  }

  private updateSupportedCodecs() {
    if (!this.codecSelect) return;
    const hw = this.state.hwAccel || 'cpu';

    // Map of supported codecs per hardware accelerator
    const codecDefinitions: Record<string, Array<{ value: string; label: string }>> = {
      cpu: [
        { value: 'h264', label: t('hardsub.codecCpuH264') },
        { value: 'h265', label: t('hardsub.codecCpuH265') },
        { value: 'av1', label: t('hardsub.codecCpuAv1') },
        { value: 'vp9', label: t('hardsub.codecCpuVp9') },
        { value: 'prores', label: t('hardsub.codecCpuProRes') },
      ],
      videotoolbox: [
        { value: 'h264', label: t('hardsub.codecVtH264') },
        { value: 'h265', label: t('hardsub.codecVtH265') },
        { value: 'prores', label: t('hardsub.codecVtProRes') },
      ],
      nvenc: [
        { value: 'h264', label: t('hardsub.codecNvencH264') },
        { value: 'h265', label: t('hardsub.codecNvencH265') },
        { value: 'av1', label: t('hardsub.codecNvencAv1') },
      ],
      qsv: [
        { value: 'h264', label: t('hardsub.codecQsvH264') },
        { value: 'h265', label: t('hardsub.codecQsvH265') },
        { value: 'av1', label: t('hardsub.codecQsvAv1') },
      ],
      vaapi: [
        { value: 'h264', label: t('hardsub.codecVaapiH264') },
        { value: 'h265', label: t('hardsub.codecVaapiH265') },
        { value: 'av1', label: t('hardsub.codecVaapiAv1') },
      ],
    };

    let options = codecDefinitions[hw] || codecDefinitions.cpu;
    if (this.cachedHwStatus && hw !== 'cpu') {
      let allowedCodecs: string[] | undefined;
      if (hw === 'qsv') allowedCodecs = this.cachedHwStatus.qsvCodecs;
      else if (hw === 'nvenc') allowedCodecs = this.cachedHwStatus.nvencCodecs;
      else if (hw === 'vaapi') allowedCodecs = this.cachedHwStatus.vaapiCodecs;
      else if (hw === 'videotoolbox') allowedCodecs = this.cachedHwStatus.videotoolboxCodecs;

      if (allowedCodecs && allowedCodecs.length > 0) {
        const filtered = options.filter((opt) => allowedCodecs!.includes(opt.value));
        if (filtered.length > 0) {
          options = filtered;
        }
      }
    }

    const currentCodec = this.state.videoCodec;

    this.codecSelect.innerHTML = '';
    for (const opt of options) {
      const el = document.createElement('option');
      el.value = opt.value;
      el.textContent = opt.label;
      this.codecSelect.appendChild(el);
    }

    const hasCurrent = options.some((o) => o.value === currentCodec);
    if (hasCurrent) {
      this.codecSelect.value = currentCodec;
    } else {
      this.state.videoCodec = options[0].value;
      this.codecSelect.value = options[0].value;
    }
  }

  private getDefaultFontForCurrentCues(): string {
    const smartDefault = this.getSmartDefaultFont();
    return this.hasArabicInCues() && !isArabicScriptFont(smartDefault)
      ? 'Vazirmatn'
      : smartDefault;
  }

  private hasArabicInCues(fallbackText = ''): boolean {
    if (this.subtitleCues && this.subtitleCues.length > 0) {
      return this.subtitleCues.some((c) => hasArabicScript(c.text));
    }
    return fallbackText ? hasArabicScript(fallbackText) : false;
  }

  private resolveCurrentEffectiveFont(sampleText?: string): string {
    const hasArabic = sampleText !== undefined
      ? hasArabicScript(sampleText)
      : this.hasArabicInCues(this.currentSubtitleText);
    return resolveEffectiveFont(
      this.state.fontName,
      hasArabic ? '\u0627' : '',
      this.hasCustomFontSelection,
    );
  }

  private shouldAutoSwitchToArabicFont(text: string): boolean {
    if (!hasArabicScript(text)) return false;
    if (isBundledLatinOnlyFont(this.state.fontName)) return true;
    return !this.hasCustomFontSelection && !isArabicScriptFont(this.state.fontName);
  }

  private async ensureSubtitleFontsLoaded(effectiveFont: string): Promise<void> {
    if (typeof document === 'undefined' || !document.fonts?.load) return;
    const safeFont = escapeCssFontFamily(effectiveFont);
    const baseStyle = this.state.italic ? 'italic' : 'normal';
    const baseWeight = this.state.bold ? 'bold' : 'normal';
    const specs = new Set<string>([`${baseStyle} ${baseWeight} 16px '${safeFont}'`]);

    const hasInlineStyleTags =
      /<(?:b|i)\b|\{\\[bi]/i.test(this.currentSubtitleText) ||
      this.subtitleCues.some((c) => /<(?:b|i)\b|\{\\[bi]/i.test(c.text));
    if (hasInlineStyleTags) {
      specs.add(`normal normal 16px '${safeFont}'`);
      specs.add(`normal bold 16px '${safeFont}'`);
      specs.add(`italic normal 16px '${safeFont}'`);
      specs.add(`italic bold 16px '${safeFont}'`);
    }

    try {
      await Promise.allSettled(Array.from(specs, (spec) => document.fonts.load(spec)));
    } catch {
      // Fallback safely if font loading is unavailable in the runtime environment
    }
  }

  private async refreshFontRenderScale(fontOverride?: string): Promise<boolean> {
    const serial = ++this.fontScaleSerial;
    try {
      const targetFont = fontOverride ?? this.resolveCurrentEffectiveFont();
      const metrics = await invoke<{ scale: number; ascentRatio: number; descentRatio: number }>('get_font_render_scale', {
        fontName: targetFont,
        bold: this.state.bold,
        italic: this.state.italic,
      });
      if (this.disposed || serial !== this.fontScaleSerial) return false;
      this.fontMetrics =
        metrics &&
        typeof metrics.scale === 'number' &&
        Number.isFinite(metrics.scale) &&
        metrics.scale > 0 &&
        typeof metrics.ascentRatio === 'number' &&
        Number.isFinite(metrics.ascentRatio) &&
        typeof metrics.descentRatio === 'number' &&
        Number.isFinite(metrics.descentRatio)
          ? metrics
          : { scale: 1, ascentRatio: 0.78, descentRatio: 0.22 };
      return true;
    } catch (e: any) {
      if (this.disposed || serial !== this.fontScaleSerial) return false;
      console.warn('Failed to fetch font render scale, using defaults:', e);
      this.fontMetrics = { scale: 1, ascentRatio: 0.78, descentRatio: 0.22 };
      return true;
    }
  }

  private getCueSeekTimeSec(cue: SubtitleCue): number {
    const offsetMs = Math.min(50, Math.max(0, (cue.endMs - cue.startMs) / 2));
    return (cue.startMs + offsetMs) / 1000;
  }

  private jumpPreviewToCue(cue: SubtitleCue, autoPlay: boolean, scrollCard: boolean): void {
    if (!this.canSeek() || !this.videoElement) return;
    this.targetClickedCueId = cue.id;
    this.activeCueId = cue.id;
    this.highlightActiveCard(cue.id, scrollCard);
    this.currentSubtitleText = cue.text;
    this.renderSubtitleOnCanvas();
    if (this.clickLockTimer) clearTimeout(this.clickLockTimer);
    this.clickLockTimer = setTimeout(() => {
      this.targetClickedCueId = null;
    }, 800);

    if (autoPlay) {
      this.wasPlayingBeforeSeek = true;
      this.videoElement.pause();
    } else if (this.videoElement.paused) {
      this.wasPlayingBeforeSeek = false;
    }
    this.performSafeSeek(this.getCueSeekTimeSec(cue));
  }

  private setupEventListeners() {
    // Delegated click, focusin, and input events on subtitleListContainer for high-performance cue interaction
    this.on(this.subtitleListContainer, 'click', (e) => {
      const target = e.target as HTMLElement | null;
      if (!target || typeof target.closest !== 'function') return;

      const jumpBtn = target.closest('.jump-cue-btn') as HTMLElement | null;
      if (jumpBtn) {
        e.stopPropagation();
        if (this.isEncoding) return;
        const card = jumpBtn.closest('.subtitle-cue-card') as HTMLElement | null;
        const cueId = card ? parseInt(card.dataset.cueId || '0', 10) : 0;
        const cue = this.subtitleCues.find((c) => c.id === cueId);
        if (cue) {
          this.jumpPreviewToCue(cue, true, true);
        }
        return;
      }

      const card = target.closest('.subtitle-cue-card') as HTMLElement | null;
      if (card && !target.closest('textarea')) {
        if (this.isEncoding) return;
        const cueId = parseInt(card.dataset.cueId || '0', 10);
        const cue = this.subtitleCues.find((c) => c.id === cueId);
        if (cue) {
          this.jumpPreviewToCue(cue, false, true);
        }
      }
    });

    this.on(this.subtitleListContainer, 'focusin', (e) => {
      const target = e.target as HTMLElement | null;
      if (!target || typeof target.closest !== 'function') return;
      const textarea = target.closest('textarea.subtitle-cue-textarea') as HTMLTextAreaElement | null;
      if (!textarea || this.isEncoding || this.isUserSeeking || this.isScrollingSeek) return;
      if (!this.canSeek() || !this.videoElement) return;
      // Only sync the preview frame on textarea focus while paused so active playback is never interrupted
      if (!this.videoElement.paused || this.playIntent) return;
      const cueId = parseInt(textarea.dataset.cueId || '0', 10);
      const cue = this.subtitleCues.find((c) => c.id === cueId);
      if (cue) {
        // Clear any pending auto-play seek (including on the currently active cue) while editing
        this.wasPlayingBeforeSeek = false;
        if (this.activeCueId !== cue.id) {
          this.jumpPreviewToCue(cue, false, false);
        }
      }
    });

    this.on(this.subtitleListContainer, 'input', (e) => {
      const target = e.target as HTMLElement | null;
      if (!target || typeof target.closest !== 'function') return;
      const textarea = target.closest('textarea.subtitle-cue-textarea') as HTMLTextAreaElement | null;
      if (textarea) {
        this.autoResizeCueTextarea(textarea);
        const cueId = parseInt(textarea.dataset.cueId || '0', 10);
        const cue = this.subtitleCues.find((c) => c.id === cueId);
        if (cue) {
          const prevCueHadArabic = hasArabicScript(cue.text);
          const nextCueHasArabic = hasArabicScript(textarea.value);
          const prevEffectiveFont = prevCueHadArabic !== nextCueHasArabic ? this.resolveCurrentEffectiveFont() : '';
          cue.text = textarea.value;
          this.cueNormCache.delete(cue);
          const nextEffectiveFont = prevCueHadArabic !== nextCueHasArabic ? this.resolveCurrentEffectiveFont() : '';
          // Keep the field's direction in step with its content, so clearing a cue
          // mid-edit puts the caret back on the interface's side.
          applyTextDirection(textarea);
          this.isSubtitlesModified = true;
          if (nextEffectiveFont !== prevEffectiveFont) {
            this.updateFontFallbackHint();
            if (this.activeCueId === cue.id) {
              this.currentSubtitleText = cue.text;
              this.updateLivePreview();
            }
            void this.refreshFontRenderScale().then((applied) => {
              if (applied && !this.disposed && this.phase === 'ready') {
                this.renderSubtitleOnCanvas(true);
              }
            });
          } else if (this.activeCueId === cue.id) {
            this.currentSubtitleText = cue.text;
            if (/<(?:b|i)\b|\{\\[bi]/i.test(cue.text)) {
              this.updateLivePreview();
            } else {
              this.renderSubtitleOnCanvas(true);
            }
          }
        }
      }
    });

    // Media Resource Accordion Toggle
    this.on(this.mediaStepHeader, 'click', (e: MouseEvent) => {
      if ((e.target as HTMLElement)?.closest('#btn-reset-hardsub-all')) return;
      this.toggleMediaAccordion();
    });

    this.on(this.btnResetAll, 'click', (e: MouseEvent) => {
      e.stopPropagation();
      this.resetAllMedia();
    });

    this.on(this.btnClearVideo, 'click', (e: MouseEvent) => {
      e.stopPropagation();
      this.clearVideoState();
    });

    this.on(this.btnClearSub, 'click', (e: MouseEvent) => {
      e.stopPropagation();
      this.clearSubtitleState();
    });

    // Clicking placeholder in player expands the accordion and triggers browse only when idle
    this.on(this.videoPlaceholder, 'click', () => {
      if (this.isEncoding || this.phase !== 'idle') return;
      this.toggleMediaAccordion(true);
      (this.btnBrowseVideo ?? document.getElementById('btn-browse-video'))?.click();
    });

    // Browse Video File
    this.on(this.btnBrowseVideo ?? document.getElementById('btn-browse-video'), 'click', async () => {
      if (this.isEncoding) return;
      const selected = await invoke<string | null>('select_file');
      if (selected && !this.isEncoding) {
        this.selectVideoSource(selected);
      }
    });

    // Browse Subtitle File
    this.on(this.btnBrowseSub ?? document.getElementById('btn-browse-sub'), 'click', async () => {
      if (this.isEncoding) return;
      const selected = await invoke<string | null>('select_subtitle_file');
      if (selected && !this.isEncoding) {
        if (this.subtitlePathInput) this.subtitlePathInput.value = selected;
        this.state.subtitlePath = selected;
        this.loadSubtitleFile(selected);
      }
    });

    // Font Select
    this.on(this.fontSelect, 'change', async () => {
      this.hasCustomFontSelection = true;
      this.state.fontName = this.fontSelect!.value;
      this.saveStyleSettingsToStorage();
      if (this.hasArabicInCues(this.currentSubtitleText) && isBundledLatinOnlyFont(this.state.fontName)) {
        const notifyFn = (window as any)?.showNotification;
        if (typeof notifyFn === 'function') {
          notifyFn(t('hardsub.latinFontFallbackNotice', { font: this.state.fontName }), 'info', 4500);
        }
      }
      this.updateLivePreview();
      const applied = await this.refreshFontRenderScale();
      if (applied && !this.disposed) {
        this.updateLivePreview();
      }
    });

    // Reset All Style Settings
    this.on(this.btnResetStyle, 'click', () => {
      this.resetStyleSettings();
    });

    // Font Size Slider
    this.on(this.fontSizeSlider, 'input', () => {
      const val = parseInt(this.fontSizeSlider!.value, 10);
      this.state.fontSize = val;
      if (this.fontSizeVal) this.fontSizeVal.textContent = `${val}px`;
      this.updateSliderBackground(this.fontSizeSlider!);
      this.saveStyleSettingsToStorage();
      this.updateLivePreview();
    });
    this.on(document.getElementById('reset-fontsize'), 'click', () => {
      this.state.fontSize = 14;
      if (this.fontSizeSlider) {
        this.fontSizeSlider.value = '14';
        this.updateSliderBackground(this.fontSizeSlider);
      }
      if (this.fontSizeVal) this.fontSizeVal.textContent = '14px';
      this.saveStyleSettingsToStorage();
      this.updateLivePreview();
    });

    // Position Y Slider
    this.on(this.positionYSlider, 'input', () => {
      const val = parseInt(this.positionYSlider!.value, 10);
      this.state.positionY = val;
      if (this.positionYVal) this.positionYVal.textContent = `${val}px`;
      this.updateSliderBackground(this.positionYSlider!);
      this.saveStyleSettingsToStorage();
      this.updateLivePreview();
    });
    this.on(document.getElementById('reset-posy'), 'click', () => {
      this.state.positionY = 30;
      if (this.positionYSlider) {
        this.positionYSlider.value = '30';
        this.updateSliderBackground(this.positionYSlider);
      }
      if (this.positionYVal) this.positionYVal.textContent = '30px';
      this.saveStyleSettingsToStorage();
      this.updateLivePreview();
    });

    // Outline Size Slider
    this.on(this.outlineSizeSlider, 'input', () => {
      const rawVal = parseFloat(this.outlineSizeSlider!.value);
      const val = Number.isFinite(rawVal)
        ? Math.max(0, Math.min(8, Math.round(rawVal * 2) / 2))
        : DEFAULT_HARDSUB_OUTLINE_SIZE;
      this.state.outlineSize = val;
      if (this.outlineSizeVal) this.outlineSizeVal.textContent = `${val}px`;
      this.updateSliderBackground(this.outlineSizeSlider!);
      this.saveStyleSettingsToStorage();
      this.updateLivePreview();
    });
    this.on(document.getElementById('reset-outline'), 'click', () => {
      this.state.outlineSize = DEFAULT_HARDSUB_OUTLINE_SIZE;
      if (this.outlineSizeSlider) {
        this.outlineSizeSlider.value = String(DEFAULT_HARDSUB_OUTLINE_SIZE);
        this.updateSliderBackground(this.outlineSizeSlider);
      }
      if (this.outlineSizeVal) this.outlineSizeVal.textContent = `${DEFAULT_HARDSUB_OUTLINE_SIZE}px`;
      this.saveStyleSettingsToStorage();
      this.updateLivePreview();
    });

    // Color Pickers
    this.on(this.primaryColorPicker, 'input', () => {
      this.state.primaryColor = this.primaryColorPicker!.value.toUpperCase();
      this.updateColorSwatches();
      this.saveStyleSettingsToStorage();
      this.updateLivePreview();
    });

    this.on(this.outlineColorPicker, 'input', () => {
      this.state.outlineColor = this.outlineColorPicker!.value.toUpperCase();
      this.updateColorSwatches();
      this.saveStyleSettingsToStorage();
      this.updateLivePreview();
    });

    this.on(this.bgBoxToggle, 'change', () => {
      this.state.bgBox = this.bgBoxToggle!.checked;
      this.saveStyleSettingsToStorage();
      this.updateLivePreview();
    });
    this.on(this.bgBoxColorPicker, 'input', () => {
      this.state.bgBoxColor = this.bgBoxColorPicker!.value.toUpperCase();
      this.updateColorSwatches();
      this.saveStyleSettingsToStorage();
      this.updateLivePreview();
    });
    this.on(this.bgBoxOpacitySlider, 'input', () => {
      this.state.bgBoxOpacity = parseInt(this.bgBoxOpacitySlider!.value, 10);
      if (this.bgBoxOpacityVal) this.bgBoxOpacityVal.textContent = `${this.state.bgBoxOpacity}%`;
      this.updateSliderBackground(this.bgBoxOpacitySlider!);
      this.saveStyleSettingsToStorage();
      this.updateLivePreview();
    });
    this.on(this.bgBoxRadiusSlider, 'input', () => {
      this.state.bgBoxRadius = parseInt(this.bgBoxRadiusSlider!.value, 10);
      if (this.bgBoxRadiusVal) this.bgBoxRadiusVal.textContent = `${this.state.bgBoxRadius}px`;
      this.updateSliderBackground(this.bgBoxRadiusSlider!);
      this.saveStyleSettingsToStorage();
      this.updateLivePreview();
    });

    // Color Preset Dots
    document.querySelectorAll('.color-preset-dot').forEach((dot) => {
      this.on(dot, 'click', (e) => {
        const btn = e.currentTarget as HTMLButtonElement;
        const color = btn.dataset.color || '#FFFFFF';
        const target = btn.dataset.target || 'text';
        if (target === 'bg') {
          this.state.bgBoxColor = color;
          if (this.bgBoxColorPicker) this.bgBoxColorPicker.value = color;
        } else {
          this.state.primaryColor = color;
          if (this.primaryColorPicker) this.primaryColorPicker.value = color;
        }
        this.updateColorSwatches();
        this.saveStyleSettingsToStorage();
        this.updateLivePreview();
      });
    });

    // Bold Toggle
    this.on(this.boldToggle, 'click', async () => {
      this.state.bold = !this.state.bold;
      this.boldToggle!.classList.toggle('active', this.state.bold);
      this.boldToggle?.setAttribute?.('aria-pressed', String(this.state.bold));
      this.saveStyleSettingsToStorage();
      this.updateLivePreview();
      const applied = await this.refreshFontRenderScale();
      if (applied && !this.disposed) {
        this.updateLivePreview();
      }
    });

    // Italic Toggle
    this.on(this.italicToggle, 'click', async () => {
      this.state.italic = !this.state.italic;
      this.italicToggle!.classList.toggle('active', this.state.italic);
      this.italicToggle?.setAttribute?.('aria-pressed', String(this.state.italic));
      this.saveStyleSettingsToStorage();
      this.updateLivePreview();
      const applied = await this.refreshFontRenderScale();
      if (applied && !this.disposed) {
        this.updateLivePreview();
      }
    });

    // Format & Codec & HW Acceleration

    // Alignment Controls (Independent Vertical + Horizontal Segmented Pickers)
    const alignValLabel = document.getElementById('hardsub-align-val');
    const alignMap: Record<string, number> = {
      'top-left': 7, 'top-center': 8, 'top-right': 9,
      'middle-left': 4, 'middle-center': 5, 'middle-right': 6,
      'bottom-left': 1, 'bottom-center': 2, 'bottom-right': 3
    };
    const reverseAlignMap: Record<number, { v: string; h: string }> = {
      7: { v: 'top', h: 'left' }, 8: { v: 'top', h: 'center' }, 9: { v: 'top', h: 'right' },
      4: { v: 'middle', h: 'left' }, 5: { v: 'middle', h: 'center' }, 6: { v: 'middle', h: 'right' },
      1: { v: 'bottom', h: 'left' }, 2: { v: 'bottom', h: 'center' }, 3: { v: 'bottom', h: 'right' },
    };
    const getAlignName = (code: number): string => {
      switch (code) {
        case 7: return t('hardsub.alignTopLeft');
        case 8: return t('hardsub.alignTopCenter');
        case 9: return t('hardsub.alignTopRight');
        case 4: return t('hardsub.alignMiddleLeft');
        case 5: return t('hardsub.alignMiddleCenter');
        case 6: return t('hardsub.alignMiddleRight');
        case 1: return t('hardsub.alignBottomLeft');
        case 2: return t('hardsub.alignBottomCenter');
        case 3: return t('hardsub.alignBottomRight');
        default: return t('hardsub.alignBottomCenter');
      }
    };

    const updateAlignmentState = (skipPreview = false) => {
      const resolved = reverseAlignMap[this.state.alignment] || { v: 'bottom', h: 'center' };
      const currentV = resolved.v;
      const currentH = resolved.h;
      const code = alignMap[`${currentV}-${currentH}`] || 2;
      this.state.alignment = code;
      if (alignValLabel) {
        alignValLabel.textContent = getAlignName(code);
      }

      document.querySelectorAll('.align-v-btn').forEach((b) => {
        const btn = b as HTMLButtonElement;
        const isActive = btn.dataset.v === currentV;
        btn.classList.toggle('active', isActive);
        btn.setAttribute?.('aria-pressed', String(isActive));
      });
      document.querySelectorAll('.align-h-btn').forEach((b) => {
        const btn = b as HTMLButtonElement;
        const isActive = btn.dataset.h === currentH;
        btn.classList.toggle('active', isActive);
        btn.setAttribute?.('aria-pressed', String(isActive));
      });

      // Disable/gray out Vertical Offset when aligned to Middle (as MarginV has no effect in ASS for middle alignment)
      const posyWrapper = document.getElementById('hardsub-posy-wrapper');
      const posyTitle = document.getElementById('lbl-posy-title');
      if (posyWrapper) {
        const isMiddle = currentV === 'middle';
        this.setControlsGroupDisabled(posyWrapper, isMiddle);
        if (posyTitle) {
          posyTitle.textContent = isMiddle
            ? t('hardsub.vOffsetMiddleLocked')
            : currentV === 'top'
              ? t('hardsub.vMarginTop')
              : t('hardsub.vMarginBottom');
        }
      }

      if (!skipPreview) {
        this.updateLivePreview();
      }
    };

    this.updateAlignmentUI = () => updateAlignmentState(true);

    this.on(window, 'whisper:languageChanged', () => {
      if (!this.pageActive) {
        this.pendingLocalizationRefresh = true;
        return;
      }
      this.pendingLocalizationRefresh = false;
      this.refreshLocalization();
    });

    document.querySelectorAll('.align-v-btn').forEach((btn) => {
      this.on(btn, 'click', (e) => {
        const target = e.currentTarget as HTMLButtonElement;
        const nextV = target.dataset.v || 'bottom';
        const curH = (reverseAlignMap[this.state.alignment] || { h: 'center' }).h;
        this.state.alignment = alignMap[`${nextV}-${curH}`] || 2;
        this.saveStyleSettingsToStorage();
        updateAlignmentState();
      });
    });

    document.querySelectorAll('.align-h-btn').forEach((btn) => {
      this.on(btn, 'click', (e) => {
        const target = e.currentTarget as HTMLButtonElement;
        const nextH = target.dataset.h || 'center';
        const curV = (reverseAlignMap[this.state.alignment] || { v: 'bottom' }).v;
        this.state.alignment = alignMap[`${curV}-${nextH}`] || 2;
        this.saveStyleSettingsToStorage();
        updateAlignmentState();
      });
    });

    // Subtitle Search Input
    this.on(this.searchInput, 'input', () => {
      if (this.searchInput) applyTextDirection(this.searchInput);
      const rawVal = this.searchInput?.value ?? '';
      if (this.btnClearSearch) {
        this.btnClearSearch.style.display = rawVal.length > 0 ? 'inline-flex' : 'none';
      }
      // Debounced: a full cue-list rebuild per keystroke is far too heavy for
      // feature-length subtitle files (1-2k cues). Clear immediately when empty.
      this.searchFilterQuery = rawVal.trim();
      if (this.searchDebounceTimer) {
        clearTimeout(this.searchDebounceTimer);
        this.searchDebounceTimer = null;
      }
      if (!this.searchFilterQuery) {
        this.renderSubtitleCards();
        return;
      }
      this.searchDebounceTimer = setTimeout(() => {
        this.searchDebounceTimer = null;
        this.renderSubtitleCards();
      }, 250);
    });
    this.on(this.btnClearSearch, 'click', () => {
      this.resetSearchFilter();
      this.renderSubtitleCards();
      this.searchInput?.focus();
    });

    // Start Hardsub Button
    this.on(this.startBtn ?? document.getElementById('btn-start-hardsub'), 'click', () => {
      this.startHardsub();
    });

    // Cancel Hardsub Button
    this.on(this.cancelBtn, 'click', async () => {
      if (this.isCancelling) return;
      this.cancelRetryPending = false;
      this.isCancelling = true;
      if (this.cancelBtn) {
        this.cancelBtn.disabled = true;
        const span = this.cancelBtn.querySelector('span');
        if (span) {
          span.textContent = t('transcribe.cancelling');
          span.setAttribute?.('data-i18n', 'transcribe.cancelling');
        }
      }
      try {
        await invoke('cancel_hardsub_task');
      } catch (e) {
        console.warn('Cancel hardsub error:', e);
        this.cancelRetryPending = false;
        this.isCancelling = false;
        if (this.cancelBtn) {
          this.cancelBtn.disabled = false;
          const span = this.cancelBtn.querySelector('span');
          if (span) {
            span.textContent = t('common.cancel');
            span.setAttribute?.('data-i18n', 'common.cancel');
          }
        }
      }
    });

    // Output Directory Controls
    this.on(this.outputModeInputBtn, 'click', () => {
      this.setOutputDirMode('input_dir');
    });

    this.on(this.outputModeCustomBtn, 'click', () => {
      this.setOutputDirMode('custom');
    });

    this.on(this.outputLocationModes, 'keydown', ((e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'ArrowUp' && e.key !== 'ArrowDown') {
        return;
      }
      if (this.isEncoding) return;
      const target = e.target as HTMLElement | null;
      if (!target) return;
      const isInputBtn = target.id === 'hardsub-output-mode-input';
      const isCustomBtn = target.id === 'hardsub-output-mode-custom';
      if (!isInputBtn && !isCustomBtn) return;

      e.preventDefault();
      const nextMode: 'input_dir' | 'custom' = isInputBtn ? 'custom' : 'input_dir';
      const nextBtn = nextMode === 'custom' ? this.outputModeCustomBtn : this.outputModeInputBtn;
      nextBtn?.focus?.();
      this.setOutputDirMode(nextMode);
    }) as EventListener);

    this.on(this.btnOpenDir, 'click', () => {
      void this.openCustomOutputDir();
    });

    this.on(this.btnBrowseDir, 'click', () => {
      void this.browseOutputDir();
    });

    this.on(this.btnOpenFolder, 'click', () => {
      this.openOutputFolder();
    });

    this.on(this.btnPlayVideo, 'click', () => {
      this.openExportedVideo();
    });

    this.on(this.exportScrollContainer, 'scroll', () => {
      this.scheduleExportScrollCue();
    }, { passive: true });
  }

  private enforceContainerCompatibility(changedField: 'format' | 'codec' | 'audio', silent = false): void {
    let adjusted = false;
    if (this.state.outputFormat === 'webm') {
      if (changedField === 'format') {
        if (this.state.videoCodec !== 'vp9' && this.state.videoCodec !== 'av1') {
          const hwSupportsAv1 =
            (this.state.hwAccel === 'nvenc' && this.cachedHwStatus?.nvencCodecs?.includes('av1')) ||
            (this.state.hwAccel === 'qsv' && this.cachedHwStatus?.qsvCodecs?.includes('av1')) ||
            (this.state.hwAccel === 'vaapi' && this.cachedHwStatus?.vaapiCodecs?.includes('av1'));
          if (hwSupportsAv1) {
            this.state.videoCodec = 'av1';
          } else {
            this.state.hwAccel = 'cpu';
            if (this.hwSelect) this.hwSelect.value = 'cpu';
            this.updateSupportedCodecs();
            this.state.videoCodec = 'vp9';
          }
          if (this.codecSelect) this.codecSelect.value = this.state.videoCodec;
          this.updateQualitySliderConfig();
          adjusted = true;
        }
        if (this.state.audioCodec === 'aac' || this.state.audioCodec === 'mp3') {
          this.state.audioCodec = 'opus';
          if (this.audioCodecSelect) this.audioCodecSelect.value = 'opus';
          this.updateAudioUI();
          adjusted = true;
        }
      } else if (changedField === 'codec' && (this.state.videoCodec === 'h264' || this.state.videoCodec === 'h265' || this.state.videoCodec === 'prores')) {
        this.state.outputFormat = this.state.videoCodec === 'prores' ? 'mov' : 'mp4';
        if (this.formatSelect) this.formatSelect.value = this.state.outputFormat;
        if (this.state.outputFormat === 'mov' && this.state.audioCodec === 'opus') {
          this.state.audioCodec = 'aac';
          if (this.audioCodecSelect) this.audioCodecSelect.value = 'aac';
          this.updateAudioUI();
        }
        if (this.state.videoPath) this.updateComputedOutputPath();
        adjusted = true;
      } else if (changedField === 'audio' && (this.state.audioCodec === 'aac' || this.state.audioCodec === 'mp3')) {
        this.state.outputFormat = 'mp4';
        if (this.formatSelect) this.formatSelect.value = 'mp4';
        if (this.state.videoPath) this.updateComputedOutputPath();
        adjusted = true;
      }
    } else if (this.state.outputFormat === 'mp4' && this.state.videoCodec === 'prores') {
      if (changedField === 'format') {
        this.state.videoCodec = 'h264';
        if (this.codecSelect) this.codecSelect.value = 'h264';
        this.updateQualitySliderConfig();
        adjusted = true;
      } else if (changedField === 'codec') {
        this.state.outputFormat = 'mov';
        if (this.formatSelect) this.formatSelect.value = 'mov';
        if (this.state.audioCodec === 'opus') {
          this.state.audioCodec = 'aac';
          if (this.audioCodecSelect) this.audioCodecSelect.value = 'aac';
          this.updateAudioUI();
        }
        if (this.state.videoPath) this.updateComputedOutputPath();
        adjusted = true;
      }
    } else if (this.state.outputFormat === 'mov') {
      if (changedField === 'format') {
        if (this.state.videoCodec === 'vp9' || this.state.videoCodec === 'av1') {
          this.state.videoCodec = 'h264';
          if (this.codecSelect) this.codecSelect.value = 'h264';
          this.updateQualitySliderConfig();
          adjusted = true;
        }
        if (this.state.audioCodec === 'opus') {
          this.state.audioCodec = 'aac';
          if (this.audioCodecSelect) this.audioCodecSelect.value = 'aac';
          this.updateAudioUI();
          adjusted = true;
        }
      } else if (changedField === 'codec' && (this.state.videoCodec === 'vp9' || this.state.videoCodec === 'av1')) {
        this.state.outputFormat = 'mp4';
        if (this.formatSelect) this.formatSelect.value = 'mp4';
        if (this.state.videoPath) this.updateComputedOutputPath();
        adjusted = true;
      } else if (changedField === 'audio' && this.state.audioCodec === 'opus') {
        this.state.outputFormat = 'mp4';
        if (this.formatSelect) this.formatSelect.value = 'mp4';
        if (this.state.videoPath) this.updateComputedOutputPath();
        adjusted = true;
      }
    }

    if (adjusted) {
      if (typeof (window as any)?.syncCustomSelects === 'function') {
        (window as any).syncCustomSelects(false, true);
      }
      if (!silent) {
        const notifyFn = (window as any)?.showNotification;
        if (typeof notifyFn === 'function') {
          notifyFn(t('hardsub.containerCodecAdjusted', { format: this.state.outputFormat.toUpperCase() }), 'info', 4000);
        }
      }
    }
  }

  private setupExportEventListeners() {
    // Format Select
    this.on(this.formatSelect, 'change', () => {
      this.state.outputFormat = this.formatSelect!.value;
      this.enforceContainerCompatibility('format');
      if (this.state.videoPath) {
        this.updateComputedOutputPath();
      }
      this.saveExportSettingsToStorage();
      this.updateFfmpegCommandPreview();
    });

    // Hardware Accelerator Select
    this.on(this.hwSelect, 'change', () => {
      this.state.hwAccel = this.hwSelect!.value;
      this.updateSupportedCodecs();
      this.enforceContainerCompatibility('codec');
      this.updateQualitySliderConfig();
      if (this.state.videoQualityMode === 'preset') {
        this.syncQualityPresetToSlider();
      }
      this.saveExportSettingsToStorage();
      this.updateFfmpegCommandPreview();
    });

    // Video Codec Select
    this.on(this.codecSelect, 'change', () => {
      this.state.videoCodec = this.codecSelect!.value;
      this.enforceContainerCompatibility('codec');
      this.updateQualitySliderConfig();
      if (this.state.videoQualityMode === 'preset') {
        this.syncQualityPresetToSlider();
      }
      this.saveExportSettingsToStorage();
      this.updateFfmpegCommandPreview();
    });

    // Resolution Select
    this.on(this.resolutionSelect, 'change', () => {
      this.state.resolutionScale = (this.resolutionSelect!.value || 'original') as any;
      this.saveExportSettingsToStorage();
      this.updateFfmpegCommandPreview();
    });

    // Quality Preset Buttons (Interactive snapping + WAI-ARIA radiogroup keyboard nav)
    const selectQualityPreset = (preset: 'draft' | 'balanced' | 'high' | 'lossless', focusBtn?: HTMLButtonElement) => {
      this.state.videoQualityPreset = preset;
      this.state.videoQualityMode = 'preset';
      this.syncQualityPresetToSlider();
      this.updateQualityUI();
      this.saveExportSettingsToStorage();
      this.updateFfmpegCommandPreview();
      if (focusBtn && typeof focusBtn.focus === 'function') {
        focusBtn.focus();
      }
    };

    this.qualityPresetBtns?.forEach((btn) => {
      this.on(btn, 'click', () => {
        const p = (btn.dataset.preset || 'balanced') as 'draft' | 'balanced' | 'high' | 'lossless';
        selectQualityPreset(p);
      });
    });

    this.on(this.qualityPresetsContainer, 'keydown', (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || !this.qualityPresetBtns?.length) return;
      const btns = Array.from(this.qualityPresetBtns);
      const currentIdx = Math.max(0, btns.findIndex((b) => b === e.target || b.classList.contains('active')));
      const rtl = isRtlLanguage(getLanguage());
      let targetIdx = -1;
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
        const step = e.key === 'ArrowRight' && rtl ? -1 : 1;
        targetIdx = (currentIdx + step + btns.length) % btns.length;
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
        const step = e.key === 'ArrowLeft' && rtl ? 1 : -1;
        targetIdx = (currentIdx + step + btns.length) % btns.length;
      } else if (e.key === 'Home') {
        targetIdx = 0;
      } else if (e.key === 'End') {
        targetIdx = btns.length - 1;
      }
      if (targetIdx !== -1 && btns[targetIdx]) {
        e.preventDefault();
        const targetBtn = btns[targetIdx];
        const p = (targetBtn.dataset.preset || 'balanced') as 'draft' | 'balanced' | 'high' | 'lossless';
        selectQualityPreset(p, targetBtn);
      }
    });

    // Custom Quality Slider (Interactive bidirectional adjustment)
    this.on(this.qualitySlider, 'input', () => {
      if (!this.qualitySlider) return;
      const parsedVal = parseInt(this.qualitySlider.value, 10);
      const val = Number.isNaN(parsedVal) ? this.state.videoQualityValue : parsedVal;
      this.state.videoQualityValue = val;
      if (this.qualityParamVal) {
        this.qualityParamVal.textContent = String(val);
      }
      this.updateSliderBackground(this.qualitySlider);
    
      // Check if current value matches any preset
      const presets: Array<'draft' | 'balanced' | 'high' | 'lossless'> = ['draft', 'balanced', 'high', 'lossless'];
      const matched = presets.find((p) => this.getRecommendedQualityValue(p) === val);
      if (matched) {
        this.state.videoQualityPreset = matched;
        this.state.videoQualityMode = 'preset';
      } else {
        this.state.videoQualityPreset = 'custom';
        this.state.videoQualityMode = 'custom';
      }
    
      this.updateQualityUI();
      this.saveExportSettingsToStorage();
      this.updateFfmpegCommandPreview();
    });

    // Speed Preset Select
    this.on(this.speedPresetSelect, 'change', () => {
      this.state.videoPresetSpeed = (this.speedPresetSelect!.value || 'medium') as any;
      this.saveExportSettingsToStorage();
      this.updateFfmpegCommandPreview();
    });

    // Audio Codec Select
    this.on(this.audioCodecSelect, 'change', () => {
      this.state.audioCodec = (this.audioCodecSelect!.value || 'copy') as any;
      this.enforceContainerCompatibility('audio');
      this.updateAudioUI();
      this.saveExportSettingsToStorage();
      this.updateFfmpegCommandPreview();
    });

    // Audio Bitrate Select
    this.on(this.audioBitrateSelect, 'change', () => {
      this.state.audioBitrate = (this.audioBitrateSelect!.value || '192k') as any;
      this.saveExportSettingsToStorage();
      this.updateFfmpegCommandPreview();
    });

    // Copy FFmpeg Command Button (uses global multi-tier clipboard helper from main.ts / nativeWindow)
    this.on(this.btnCopyFfmpegCmd, 'click', async () => {
      const text = this.ffmpegCmdPreview?.textContent?.trim();
      if (!text) return;
      const notifyFn = (window as any).showNotification;
      const notify = (msg: string, type: string) => {
        if (typeof notifyFn === 'function') {
          notifyFn(msg, type, 3000);
        }
      };
      try {
        const copyFn = (window as any).copyToClipboard;
        if (typeof copyFn === 'function') {
          await copyFn(text);
        } else if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          await navigator.clipboard.writeText(text);
        } else {
          throw new Error('No clipboard provider available');
        }
        notify(t('hardsub.ffmpegCmdCopied'), 'success');
      } catch (e) {
        console.warn('Failed to copy command to clipboard:', e);
        notify(t('hardsub.failedCopyCmd'), 'error');
      }
    });
  }

  private updateQualitySliderConfig() {
    if (!this.qualitySlider || !this.qualityParamLabel) return;
    const hw = this.state.hwAccel || 'cpu';
    const codec = this.state.videoCodec || 'h264';

    let min = 0;
    let max = 51;

    const setQualityHintText = (text: string) => {
      if (!this.qualityHint) return;
      const hintSpan = typeof this.qualityHint.querySelector === 'function'
        ? this.qualityHint.querySelector('span')
        : null;
      if (hintSpan) {
        hintSpan.textContent = text;
      } else {
        this.qualityHint.textContent = text;
      }
    };

    if (hw === 'videotoolbox' && codec !== 'prores') {
      this.qualityParamLabel.textContent = t('hardsub.labelQualityApple');
      min = 1;
      max = 100;
      setQualityHintText(t('hardsub.hintHigherQuality1100'));
    } else if (hw === 'nvenc') {
      this.qualityParamLabel.textContent = t('hardsub.labelQualityNvenc');
      min = 1;
      max = 51;
      setQualityHintText(t('hardsub.hintLowerQuality151'));
    } else if (hw === 'qsv') {
      this.qualityParamLabel.textContent = t('hardsub.labelQualityQsv');
      min = 1;
      max = 51;
      setQualityHintText(t('hardsub.hintLowerQuality151'));
    } else if (hw === 'vaapi') {
      this.qualityParamLabel.textContent = t('hardsub.labelQualityVaapi');
      min = 1;
      max = 51;
      setQualityHintText(t('hardsub.hintLowerQuality151'));
    } else if (codec === 'prores') {
      this.qualityParamLabel.textContent = t('hardsub.labelQualityProRes');
      min = 0;
      max = 5;
      setQualityHintText(t('hardsub.hintProRes'));
    } else if (codec === 'av1') {
      this.qualityParamLabel.textContent = t('hardsub.labelQualityCrf', { encoder: 'libsvtav1' });
      min = 0;
      max = 63;
      setQualityHintText(t('hardsub.hintLowerQuality063'));
    } else if (codec === 'vp9') {
      this.qualityParamLabel.textContent = t('hardsub.labelQualityCrf', { encoder: 'libvpx-vp9' });
      min = 0;
      max = 63;
      setQualityHintText(t('hardsub.hintLowerQuality063'));
    } else {
      const encoderName = codec === 'h265' ? 'libx265' : 'libx264';
      this.qualityParamLabel.textContent = t('hardsub.labelQualityCrf', { encoder: encoderName });
      min = 0;
      max = 51;
      setQualityHintText(t('hardsub.hintLowerQuality051'));
    }

    this.qualitySlider.min = String(min);
    this.qualitySlider.max = String(max);
    this.qualitySlider.step = '1';

    // Direction of the quality scale: for VideoToolbox q:v and ProRes profile,
    // higher = better; every CRF/CQ/GlobalQuality/QP scale is inverted.
    const higherIsBetter = codec === 'prores' || hw === 'videotoolbox';
    const scaleSig = `${hw}|${codec}`;

    if (this.state.videoQualityPreset !== 'custom') {
      this.syncQualityPresetToSlider();
    } else {
      let val = this.state.videoQualityValue;
      if (this.qualityScaleSig !== null && this.qualityScaleSig !== scaleSig) {
        // Remap the custom value across encoder scales so the quality *intent*
        // survives direction-inverted ranges (e.g. x264 CRF 22 -> mid-high
        // VideoToolbox q:v instead of garbage-low, or a sane ProRes profile
        // instead of clamping straight to 4444 XQ).
        const prevSpan = Math.max(1, this.qualityScaleMax - this.qualityScaleMin);
        const frac = this.qualityScaleHigherIsBetter
          ? (val - this.qualityScaleMin) / prevSpan
          : 1 - (val - this.qualityScaleMin) / prevSpan;
        const q = Math.min(1, Math.max(0, frac));
        val = higherIsBetter
          ? Math.round(min + q * (max - min))
          : Math.round(min + (1 - q) * (max - min));
      }
      if (val < min) val = min;
      if (val > max) val = max;
      this.state.videoQualityValue = val;
      this.qualitySlider.value = String(val);
      if (this.qualityParamVal) {
        this.qualityParamVal.textContent = String(val);
      }
      this.updateSliderBackground(this.qualitySlider);
    }

    this.qualityScaleSig = scaleSig;
    this.qualityScaleMin = min;
    this.qualityScaleMax = max;
    this.qualityScaleHigherIsBetter = higherIsBetter;
    this.updateQualityUI();
    this.updateSpeedPresetUI();
  }

  private getRecommendedQualityValue(preset: 'draft' | 'balanced' | 'high' | 'lossless' | 'custom'): number {
    const hw = this.state.hwAccel || 'cpu';
    const codec = this.state.videoCodec || 'h264';

    if (hw === 'videotoolbox' && codec === 'prores') {
      switch (preset) {
        case 'draft': return 1; // LT
        case 'high': return 3; // HQ
        case 'lossless': return 4; // 4444
        default: return 2; // Standard
      }
    }

    if (hw === 'videotoolbox') {
      switch (preset) {
        case 'draft': return 50;
        case 'high': return 78;
        case 'lossless': return 90;
        default: return 65;
      }
    }

    if ((hw === 'nvenc' || hw === 'qsv' || hw === 'vaapi') && codec === 'av1') {
      switch (preset) {
        case 'draft': return 32;
        case 'high': return 20;
        case 'lossless': return 16;
        default: return 26;
      }
    }

    if (hw === 'nvenc' || hw === 'qsv' || hw === 'vaapi') {
      switch (preset) {
        case 'draft': return 28;
        case 'high': return 18;
        case 'lossless': return 14;
        default: return 22;
      }
    }

    if (codec === 'prores') {
      switch (preset) {
        case 'draft': return 1; // LT
        case 'high': return 3; // HQ
        case 'lossless': return 4; // 4444
        default: return 2; // Standard
      }
    }

    if (codec === 'av1') {
      switch (preset) {
        case 'draft': return 34;
        case 'high': return 22;
        case 'lossless': return 18;
        default: return 28;
      }
    }

    if (codec === 'vp9') {
      switch (preset) {
        case 'draft': return 36;
        case 'high': return 24;
        case 'lossless': return 18;
        default: return 30;
      }
    }

    if (codec === 'h265') {
      switch (preset) {
        case 'draft': return 29;
        case 'high': return 20;
        case 'lossless': return 16;
        default: return 24;
      }
    }

    // Default H.264 (libx264)
    switch (preset) {
      case 'draft': return 28;
      case 'high': return 18;
      case 'lossless': return 14;
      default: return 22;
    }
  }

  private syncQualityPresetToSlider() {
    if (this.state.videoQualityPreset !== 'custom') {
      const recVal = this.getRecommendedQualityValue(this.state.videoQualityPreset);
      this.state.videoQualityValue = recVal;
      if (this.qualitySlider) {
        this.qualitySlider.value = String(recVal);
        this.updateSliderBackground(this.qualitySlider);
      }
      if (this.qualityParamVal) {
        this.qualityParamVal.textContent = String(recVal);
      }
    }
  }

  private updateQualityUI() {
    const activePreset = this.state.videoQualityPreset;

    // Active state is styled exclusively via the .quality-preset-btn.active CSS
    // rules (single source of truth) — no inline style duplication here.
    const hasMatchedPreset = ['draft', 'balanced', 'high', 'lossless'].includes(activePreset);
    this.qualityPresetBtns?.forEach((btn, idx) => {
      const isActive = btn.dataset.preset === activePreset;
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-checked', isActive ? 'true' : 'false');
      btn.tabIndex = isActive || (!hasMatchedPreset && idx === 0) ? 0 : -1;
    });
  }

  private updateAudioUI() {
    const isCopyOrMute = this.state.audioCodec === 'copy' || this.state.audioCodec === 'mute';
    if (this.audioBitrateContainer) {
      this.audioBitrateContainer.style.opacity = isCopyOrMute ? '0.4' : '1';
      this.audioBitrateContainer.style.pointerEvents = isCopyOrMute ? 'none' : 'auto';
    }
    if (this.audioBitrateSelect) {
      this.audioBitrateSelect.disabled = isCopyOrMute;
    }
  }

  private updateSpeedPresetUI() {
    const hw = this.state.hwAccel || 'cpu';
    const codec = this.state.videoCodec || 'h264';
    const presetIgnored = hw === 'vaapi' || hw === 'videotoolbox' || codec === 'prores';
    if (this.speedPresetSelect) {
      this.speedPresetSelect.disabled = presetIgnored;
      const wrapper = this.speedPresetSelect.parentElement;
      if (wrapper) {
        wrapper.style.opacity = presetIgnored ? '0.45' : '1';
        wrapper.style.pointerEvents = presetIgnored ? 'none' : 'auto';
      }
    }
  }

  public refreshLocalization() {
    if (this.bundledFontOptgroup) {
      this.bundledFontOptgroup.label = t('hardsub.bundledFontsGroup');
    }
    if (this.systemFontOptgroup) {
      this.systemFontOptgroup.label = t('hardsub.systemFontsGroup');
    }
    if (typeof (window as any)?.syncCustomSelects === 'function') {
      (window as any).syncCustomSelects(false, true);
    }
    if (this.cachedHwStatus) {
      this.populateHardwareDropdown(this.cachedHwStatus);
    } else {
      this.updateSupportedCodecs();
      this.updateQualitySliderConfig();
      this.updateQualityUI();
      this.updateFfmpegCommandPreview();
    }
    this.updateAudioUI();
    this.updateSpeedPresetUI();
    this.updateAlignmentUI();
    this.updateFontFallbackHint();
    this.updateVideoDropzoneUI(this.state.videoPath);
    this.updateSubDropzoneUI(this.state.subtitlePath, this.subtitleCues.length);
    const prevScrollTop = this.subtitleListContainer?.scrollTop ?? 0;
    this.renderSubtitleCards();
    if (this.subtitleListContainer && prevScrollTop > 0) {
      this.subtitleListContainer.scrollTop = prevScrollTop;
    }
    this.syncPlayPauseUI();
    if (this.videoFullscreenBtn) {
      const isFs = this.isFullscreen();
      const fsKey = isFs ? 'hardsub.exitFullscreen' : 'hardsub.toggleFullscreen';
      const fsTitle = t(fsKey);
      this.videoFullscreenBtn.title = fsTitle;
      this.videoFullscreenBtn.setAttribute?.('aria-label', fsTitle);
      this.videoFullscreenBtn.setAttribute?.('data-i18n-title', fsKey);
      this.videoFullscreenBtn.setAttribute?.('data-i18n-aria', fsKey);
    }
    const vol = this.videoElement ? (this.videoVolumeSlider ? parseFloat(this.videoVolumeSlider.value) : this.videoElement.volume) : 1;
    const isMuted = this.videoElement ? (this.videoElement.muted || vol === 0) : false;
    this.updateVolumeIcons(vol, isMuted);
    this.setPlaybackSpeed(this.currentPlaybackSpeed);
    this.renderPlayerPhase();
    this.updateOutputDirUI();
    if (this.progressStatusText && this.lastStatusPayload) {
      if (this.lastStatusPayload.stage === 'cancelled') {
        this.progressStatusText.textContent = t('transcribe.standingBy');
      } else if (this.lastStatusPayload.stage === 'failed' && this.lastFailedErrorText) {
        this.progressStatusText.textContent = t('hardsub.statusEncodingError', { error: this.lastFailedErrorText });
      } else {
        this.progressStatusText.textContent = formatHardsubStatus(this.lastStatusPayload);
      }
    }
    this.updateEncodingUIState(this.isEncoding);
  }

  private updateFfmpegCommandPreview() {
    if (!this.ffmpegCmdPreview) return;
    const args: string[] = ['ffmpeg', '-nostdin', '-progress', 'pipe:1'];

    if (this.state.hwAccel === 'vaapi') {
      args.push('-vaapi_device', '/dev/dri/renderD128');
    }

    const inputName = this.state.videoPath ? `"${this.state.videoPath.split(/[/\\]/).pop() || this.state.videoPath}"` : '"input.mp4"';
    const subName = this.state.subtitlePath ? `"${this.state.subtitlePath.split(/[/\\]/).pop() || this.state.subtitlePath}"` : '"subtitles.ass"';
    const outputExt = this.state.outputFormat || 'mp4';
    const outputName = `"output.${outputExt}"`;

    args.push('-y', '-i', inputName);

    // Video Filter
    const vfParts: string[] = [`subtitles=${subName}`];
    if (this.state.resolutionScale && this.state.resolutionScale !== 'original') {
      const targetDimsMap: Record<string, [number, number]> = {
        '4k': [3840, 2160],
        '2k': [2560, 1440],
        '1080p': [1920, 1080],
        '720p': [1280, 720],
        '480p': [854, 480],
      };
      const targetDims = targetDimsMap[this.state.resolutionScale];
      if (targetDims) {
        const [targetW, targetH] = targetDims;
        let sourceW = 0;
        let sourceH = 0;
        if (this.sourceInfo && this.sourceInfo.width > 0 && this.sourceInfo.height > 0) {
          const rot = (((this.sourceInfo.rotationDegrees ?? 0) % 360) + 360) % 360;
          if (rot === 90 || rot === 270) {
            sourceW = this.sourceInfo.height;
            sourceH = this.sourceInfo.width;
          } else {
            sourceW = this.sourceInfo.width;
            sourceH = this.sourceInfo.height;
          }
        } else {
          sourceW = this.sourceInfo?.displayWidth ?? this.directSourceGeometry?.width ?? 0;
          sourceH = this.sourceInfo?.displayHeight ?? this.directSourceGeometry?.height ?? 0;
        }
        if (sourceW > 0 && sourceH > 0) {
          const isPortrait = sourceH > sourceW;
          const maxW = isPortrait ? targetH : targetW;
          const maxH = isPortrait ? targetW : targetH;
          // Mirror Rust backend: operate on post-rotation storage pixels, skip downscale
          // if source is already <= target bounds, and pick the limiting axis for non-16:9 ratios.
          if (sourceW > maxW || sourceH > maxH) {
            const widthBound = isPortrait
              ? sourceW * maxH > sourceH * maxW
              : sourceW * maxH >= sourceH * maxW;
            vfParts.push(
              widthBound
                ? `scale=${maxW}:-2:flags=bicubic`
                : `scale=-2:${maxH}:flags=bicubic`,
            );
          }
        } else {
          vfParts.push(`scale=${targetW}:-2:flags=bicubic`);
        }
      }
    }
    if (this.state.hwAccel === 'vaapi') {
      vfParts.push('format=nv12,hwupload');
    }
    args.push('-vf', `"${vfParts.join(',')}"`);

    // Video Encoder Flags
    const hw = this.state.hwAccel || 'cpu';
    const codec = this.state.videoCodec || 'h264';
    const qVal = this.state.videoQualityValue;
    const speed = this.state.videoPresetSpeed || 'medium';

    if (hw === 'qsv') {
      const qsvCodec = codec === 'h265' ? 'hevc_qsv' : codec === 'av1' ? 'av1_qsv' : 'h264_qsv';
      const qsvPreset = speed === 'fast' ? 'faster' : speed === 'slow' ? 'slow' : 'medium';
      args.push('-c:v', qsvCodec, '-preset', qsvPreset, '-global_quality', String(qVal));
    } else if (hw === 'nvenc') {
      const nvCodec = codec === 'h265' ? 'hevc_nvenc' : codec === 'av1' ? 'av1_nvenc' : 'h264_nvenc';
      const nvPreset = speed === 'fast' ? 'p2' : speed === 'slow' ? 'p6' : 'p4';
      args.push('-c:v', nvCodec, '-preset', nvPreset, '-cq', String(qVal));
    } else if (hw === 'vaapi') {
      const vaCodec = codec === 'h265' ? 'hevc_vaapi' : codec === 'av1' ? 'av1_vaapi' : 'h264_vaapi';
      args.push('-c:v', vaCodec, '-qp', String(qVal));
    } else if (hw === 'videotoolbox') {
      if (codec === 'prores') {
        args.push('-c:v', 'prores_videotoolbox', '-profile:v', String(qVal));
      } else {
        const vtCodec = codec === 'h265' ? 'hevc_videotoolbox' : 'h264_videotoolbox';
        args.push('-c:v', vtCodec, '-q:v', String(qVal));
      }
    } else {
      // CPU
      if (codec === 'h265') {
        const cpuPreset = speed === 'fast' ? 'fast' : speed === 'slow' ? 'slow' : 'medium';
        args.push('-c:v', 'libx265', '-crf', String(qVal), '-preset', cpuPreset);
      } else if (codec === 'av1') {
        const svtPreset = speed === 'fast' ? '8' : speed === 'slow' ? '4' : '6';
        args.push('-c:v', 'libsvtav1', '-crf', String(qVal), '-preset', svtPreset);
      } else if (codec === 'vp9') {
        const deadline = speed === 'fast' ? 'realtime' : 'good';
        const cpuUsed = speed === 'fast' ? '4' : speed === 'slow' ? '0' : '2';
        args.push('-c:v', 'libvpx-vp9', '-crf', String(qVal), '-b:v', '0', '-deadline', deadline, '-cpu-used', cpuUsed);
      } else if (codec === 'prores') {
        args.push('-c:v', 'prores_ks', '-profile:v', String(qVal));
      } else {
        const cpuPreset = speed === 'fast' ? 'faster' : speed === 'slow' ? 'slow' : 'medium';
        args.push('-c:v', 'libx264', '-crf', String(qVal), '-preset', cpuPreset);
      }
    }

    // Audio Flags
    if (this.state.audioCodec === 'mute') {
      args.push('-an');
    } else if (this.state.audioCodec === 'aac') {
      args.push('-c:a', 'aac', '-b:a', this.state.audioBitrate || '192k');
    } else if (this.state.audioCodec === 'opus') {
      args.push('-c:a', 'libopus', '-b:a', this.state.audioBitrate || '192k');
    } else if (this.state.audioCodec === 'mp3') {
      args.push('-c:a', 'libmp3lame', '-b:a', this.state.audioBitrate || '192k');
    } else {
      args.push('-c:a', 'copy');
    }

    args.push(outputName);

    this.ffmpegCmdPreview.textContent = args.join(' ');
    this.updateExportScrollCue();
  }

  private loadExportSettingsFromStorage() {
    try {
      const raw = localStorage.getItem('whisper_hardsub_export_settings');
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return;

      const validFormats = ['mp4', 'mkv', 'webm', 'mov'];
      const validSpeeds = ['fast', 'medium', 'slow'];
      const validScales = ['original', '4k', '2k', '1080p', '720p', '480p'];
      const validAudioCodecs = ['copy', 'aac', 'opus', 'mp3', 'mute'];
      const validAudioBitrates = ['96k', '128k', '192k', '256k', '320k'];
      const validPresets = ['draft', 'balanced', 'high', 'lossless', 'custom'];

      if (typeof parsed.outputFormat === 'string' && validFormats.includes(parsed.outputFormat)) {
        this.state.outputFormat = parsed.outputFormat;
      }
      if (typeof parsed.videoCodec === 'string') {
        this.state.videoCodec = parsed.videoCodec;
      }
      if (typeof parsed.hwAccel === 'string') {
        this.state.hwAccel = parsed.hwAccel;
      }
      if (typeof parsed.videoQualityPreset === 'string' && validPresets.includes(parsed.videoQualityPreset)) {
        this.state.videoQualityPreset = parsed.videoQualityPreset as any;
        this.state.videoQualityMode = parsed.videoQualityPreset === 'custom' ? 'custom' : 'preset';
      }
      if (typeof parsed.videoQualityValue === 'number' && !Number.isNaN(parsed.videoQualityValue)) {
        this.state.videoQualityValue = Math.max(0, Math.min(100, parsed.videoQualityValue));
      }
      if (typeof parsed.videoPresetSpeed === 'string' && validSpeeds.includes(parsed.videoPresetSpeed)) {
        this.state.videoPresetSpeed = parsed.videoPresetSpeed as any;
      }
      if (typeof parsed.resolutionScale === 'string' && validScales.includes(parsed.resolutionScale)) {
        this.state.resolutionScale = parsed.resolutionScale as any;
      }
      if (typeof parsed.audioCodec === 'string' && validAudioCodecs.includes(parsed.audioCodec)) {
        this.state.audioCodec = parsed.audioCodec as any;
      }
      if (typeof parsed.audioBitrate === 'string' && validAudioBitrates.includes(parsed.audioBitrate)) {
        this.state.audioBitrate = parsed.audioBitrate as any;
      }

      // Sync DOM inputs with restored state
      if (this.formatSelect) this.formatSelect.value = this.state.outputFormat;
      if (this.hwSelect) this.hwSelect.value = this.state.hwAccel;
      this.updateSupportedCodecs();
      this.enforceContainerCompatibility('codec', true);
      if (this.resolutionSelect) this.resolutionSelect.value = this.state.resolutionScale;
      if (this.speedPresetSelect) this.speedPresetSelect.value = this.state.videoPresetSpeed;
      if (this.audioCodecSelect) this.audioCodecSelect.value = this.state.audioCodec;
      if (this.audioBitrateSelect) this.audioBitrateSelect.value = this.state.audioBitrate;
    } catch (e) {
      console.warn('Failed to load hardsub export settings:', e);
    }
  }

  private saveExportSettingsToStorage(immediate = false) {
    const doSave = () => {
      try {
        const toSave = {
          outputFormat: this.state.outputFormat,
          videoCodec: this.state.videoCodec,
          hwAccel: this.state.hwAccel,
          videoQualityMode: this.state.videoQualityMode,
          videoQualityPreset: this.state.videoQualityPreset,
          videoQualityValue: this.state.videoQualityValue,
          videoPresetSpeed: this.state.videoPresetSpeed,
          resolutionScale: this.state.resolutionScale,
          audioCodec: this.state.audioCodec,
          audioBitrate: this.state.audioBitrate,
        };
        localStorage.setItem('whisper_hardsub_export_settings', JSON.stringify(toSave));
      } catch (e) {
        console.warn('Failed to save hardsub export settings:', e);
      }
    };

    if (immediate) {
      if (this.storageDebounceTimer) {
        clearTimeout(this.storageDebounceTimer);
        this.storageDebounceTimer = null;
      }
      doSave();
    } else {
      if (this.storageDebounceTimer) clearTimeout(this.storageDebounceTimer);
      this.storageDebounceTimer = setTimeout(doSave, 120);
    }
  }

  private loadStyleSettingsFromStorage() {
    try {
      if (typeof localStorage === 'undefined') return;
      const raw = localStorage.getItem('whisper_hardsub_style_settings');
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return;

      const isHexColor = (val: unknown): val is string =>
        typeof val === 'string' && /^#[0-9a-f]{6}$/i.test(val.trim());
      const clampNum = (val: unknown, min: number, max: number): number | null =>
        typeof val === 'number' && Number.isFinite(val) ? Math.max(min, Math.min(max, Math.round(val))) : null;
      const clampHalfStep = (val: unknown, min: number, max: number): number | null =>
        typeof val === 'number' && Number.isFinite(val) ? Math.max(min, Math.min(max, Math.round(val * 2) / 2)) : null;

      if (typeof parsed.fontName === 'string' && parsed.fontName.trim()) {
        this.state.fontName = parsed.fontName.trim();
        if (parsed.hasCustomFontSelection === true || (parsed.hasCustomFontSelection === undefined && this.state.fontName !== 'Vazirmatn')) {
          this.hasCustomFontSelection = true;
        }
      }
      const fontSize = clampNum(parsed.fontSize, 6, 64);
      if (fontSize !== null) this.state.fontSize = fontSize;

      if (isHexColor(parsed.primaryColor)) {
        this.state.primaryColor = parsed.primaryColor.trim().toUpperCase();
      }
      if (isHexColor(parsed.outlineColor)) {
        this.state.outlineColor = parsed.outlineColor.trim().toUpperCase();
      }
      const outlineSize = clampHalfStep(parsed.outlineSize, 0, 8);
      if (outlineSize !== null) this.state.outlineSize = outlineSize;

      if (typeof parsed.bgBox === 'boolean') this.state.bgBox = parsed.bgBox;
      if (isHexColor(parsed.bgBoxColor)) {
        this.state.bgBoxColor = parsed.bgBoxColor.trim().toUpperCase();
      }
      const bgBoxOpacity = clampNum(parsed.bgBoxOpacity, 0, 100);
      if (bgBoxOpacity !== null) this.state.bgBoxOpacity = bgBoxOpacity;

      const bgBoxRadius = clampNum(parsed.bgBoxRadius, 0, 24);
      if (bgBoxRadius !== null) this.state.bgBoxRadius = bgBoxRadius;

      const positionY = clampNum(parsed.positionY, 0, 250);
      if (positionY !== null) this.state.positionY = positionY;

      if (typeof parsed.bold === 'boolean') this.state.bold = parsed.bold;
      if (typeof parsed.italic === 'boolean') this.state.italic = parsed.italic;

      if (typeof parsed.alignment === 'number' && Number.isInteger(parsed.alignment) && parsed.alignment >= 1 && parsed.alignment <= 9) {
        this.state.alignment = parsed.alignment;
      }
    } catch (e) {
      console.warn('Failed to load hardsub style settings:', e);
    }
  }

  private saveStyleSettingsToStorage(immediate = false) {
    const doSave = () => {
      try {
        if (typeof localStorage === 'undefined') return;
        const toSave = {
          fontName: this.state.fontName,
          hasCustomFontSelection: this.hasCustomFontSelection,
          fontSize: this.state.fontSize,
          primaryColor: this.state.primaryColor,
          outlineColor: this.state.outlineColor,
          outlineSize: this.state.outlineSize,
          bgBox: this.state.bgBox,
          bgBoxColor: this.state.bgBoxColor,
          bgBoxOpacity: this.state.bgBoxOpacity,
          bgBoxRadius: this.state.bgBoxRadius,
          positionY: this.state.positionY,
          bold: this.state.bold,
          italic: this.state.italic,
          alignment: this.state.alignment,
        };
        localStorage.setItem('whisper_hardsub_style_settings', JSON.stringify(toSave));
      } catch (e) {
        console.warn('Failed to save hardsub style settings:', e);
      }
    };

    if (immediate) {
      if (this.styleStorageDebounceTimer) {
        clearTimeout(this.styleStorageDebounceTimer);
        this.styleStorageDebounceTimer = null;
      }
      doSave();
    } else {
      if (this.styleStorageDebounceTimer) clearTimeout(this.styleStorageDebounceTimer);
      this.styleStorageDebounceTimer = setTimeout(doSave, 120);
    }
  }

  private syncStyleDOMFromState() {
    this.syncFontSelectUI();
    if (this.fontSizeSlider) {
      this.fontSizeSlider.value = String(this.state.fontSize);
      this.updateSliderBackground(this.fontSizeSlider);
    }
    if (this.fontSizeVal) this.fontSizeVal.textContent = `${this.state.fontSize}px`;

    if (this.positionYSlider) {
      this.positionYSlider.value = String(this.state.positionY);
      this.updateSliderBackground(this.positionYSlider);
    }
    if (this.positionYVal) this.positionYVal.textContent = `${this.state.positionY}px`;

    if (this.outlineSizeSlider) {
      this.outlineSizeSlider.value = String(this.state.outlineSize);
      this.updateSliderBackground(this.outlineSizeSlider);
    }
    if (this.outlineSizeVal) this.outlineSizeVal.textContent = `${this.state.outlineSize}px`;

    if (this.primaryColorPicker) this.primaryColorPicker.value = this.state.primaryColor;
    if (this.outlineColorPicker) this.outlineColorPicker.value = this.state.outlineColor;
    if (this.bgBoxColorPicker) this.bgBoxColorPicker.value = this.state.bgBoxColor;
    if (this.bgBoxToggle) this.bgBoxToggle.checked = this.state.bgBox;

    if (this.bgBoxOpacitySlider) {
      this.bgBoxOpacitySlider.value = String(this.state.bgBoxOpacity);
      this.updateSliderBackground(this.bgBoxOpacitySlider);
    }
    if (this.bgBoxOpacityVal) this.bgBoxOpacityVal.textContent = `${this.state.bgBoxOpacity}%`;

    if (this.bgBoxRadiusSlider) {
      this.bgBoxRadiusSlider.value = String(this.state.bgBoxRadius);
      this.updateSliderBackground(this.bgBoxRadiusSlider);
    }
    if (this.bgBoxRadiusVal) this.bgBoxRadiusVal.textContent = `${this.state.bgBoxRadius}px`;

    this.syncStyleControls(true);
    this.updateAlignmentUI();
  }

  private resetStyleSettings() {
    if (this.styleStorageDebounceTimer) {
      clearTimeout(this.styleStorageDebounceTimer);
      this.styleStorageDebounceTimer = null;
    }
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem('whisper_hardsub_style_settings');
      }
    } catch (e) {
      console.warn('Failed to clear hardsub style settings:', e);
    }

    this.hasCustomFontSelection = false;
    this.state.fontName = this.getDefaultFontForCurrentCues();
    this.state.fontSize = 14;
    this.state.primaryColor = '#FFFFFF';
    this.state.outlineColor = '#000000';
    this.state.outlineSize = DEFAULT_HARDSUB_OUTLINE_SIZE;
    this.state.bgBox = false;
    this.state.bgBoxColor = '#000000';
    this.state.bgBoxOpacity = 50;
    this.state.bgBoxRadius = 0;
    this.state.positionY = 30;
    this.state.bold = true;
    this.state.italic = false;
    this.state.alignment = 2;

    this.syncStyleDOMFromState();
    this.updateLivePreview();
    void this.refreshFontRenderScale().then((applied) => {
      if (applied && !this.disposed) {
        this.updateLivePreview();
      }
    });
  }

  private setupStudioTabEvents() {
    const tabs = ['editor', 'style', 'export'] as const;
    type StudioTab = (typeof tabs)[number];
    const tabButtons: Record<StudioTab, HTMLButtonElement | null> = {
      editor: this.tabBtnEditor,
      style: this.tabBtnStyle,
      export: this.tabBtnExport,
    };

    // Roving tabindex per APG: only the active tab stays in the Tab order
    const syncTabStates = () => {
      for (const tab of tabs) {
        const btn = tabButtons[tab];
        if (!btn) continue;
        const isActive = tab === this.currentStudioTab;
        btn.classList.toggle('active', isActive);
        btn.setAttribute('aria-selected', String(isActive));
        btn.tabIndex = isActive ? 0 : -1;
      }
    };

    const switchTab = (tab: StudioTab, focus = false) => {
      if (focus) tabButtons[tab]?.focus();
      if (this.currentStudioTab === tab) return;

      this.currentStudioTab = tab;
      syncTabStates();

      const updateView = (el: HTMLElement | null, isActive: boolean) => {
        if (!el) return;
        el.style.display = isActive ? 'flex' : 'none';
      };

      updateView(this.tabViewEditor, tab === 'editor');
      updateView(this.tabViewStyle, tab === 'style');
      updateView(this.tabViewExport, tab === 'export');

      if (tab === 'editor') {
        this.resizeAllCueTextareas();
      } else if (tab === 'export') {
        this.updateExportScrollCue();
        if (typeof requestAnimationFrame === 'function') {
          if (this.exportScrollCueFrame !== null) {
            cancelAnimationFrame(this.exportScrollCueFrame);
          }
          this.exportScrollCueFrame = requestAnimationFrame(() => {
            this.exportScrollCueFrame = null;
            if (!this.disposed) this.updateExportScrollCue();
          });
        }
      }
    };

    syncTabStates();

    this.on(this.tabBtnEditor, 'click', () => switchTab('editor'));
    this.on(this.tabBtnStyle, 'click', () => switchTab('style'));
    this.on(this.tabBtnExport, 'click', () => switchTab('export'));

    const tabsContainer = this.tabBtnEditor?.closest('.hardsub-tabs-container');
    this.on(tabsContainer, 'keydown', (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
    
      const rtl = isRtlLanguage(getLanguage());
      let targetIdx = -1;
      if (e.key === 'ArrowRight') {
        const step = rtl ? -1 : 1;
        targetIdx = (tabs.indexOf(this.currentStudioTab) + step + tabs.length) % tabs.length;
      } else if (e.key === 'ArrowLeft') {
        const step = rtl ? 1 : -1;
        targetIdx = (tabs.indexOf(this.currentStudioTab) + step + tabs.length) % tabs.length;
      } else if (e.key === 'Home') {
        targetIdx = 0;
      } else if (e.key === 'End') {
        targetIdx = tabs.length - 1;
      }
    
      if (targetIdx !== -1) {
        e.preventDefault();
        switchTab(tabs[targetIdx], true);
      }
    });
  }

  private renderPlayerPhase(): void {
    const ready = this.phase === 'ready';
    const busy = this.phase === 'loading' || this.phase === 'preparing';
    const recovery = this.phase === 'error' || this.phase === 'cancelled';
    const actionsVisible = !this.isFullscreen();
    for (const control of [
      this.videoPlayBtn,
      this.btnJumpBack,
      this.btnJumpFwd,
      this.prevCueBtn,
      this.nextCueBtn,
      this.videoSeekSlider,
      this.videoVolumeBtn,
      this.videoVolumeSlider,
      this.btnSpeed,
      this.videoFullscreenBtn,
    ]) {
      if (control) control.disabled = !ready;
    }
    this.syncCueEditorControlsState();
    const playing = ready && !!this.videoElement && (this.playIntent || !this.videoElement.paused) && !this.videoElement.ended;
    const message = this.phase === 'idle' ? t('hardsub.noVideoLoaded')
      : this.phase === 'loading' ? t('hardsub.previewLoading')
      : this.phase === 'preparing' ? this.previewStage === 'remux' ? t('hardsub.previewRemuxing')
        : this.previewStage === 'finalizing' ? t('hardsub.previewFinalizing')
        : this.previewStage === 'mp4' || this.previewStage === 'webm' ? t('hardsub.previewConverting') : t('hardsub.previewProbing')
      : this.phase === 'cancelled' ? t('hardsub.previewCancelled')
      : this.phase === 'error' ? this.playbackError === 'network' ? t('hardsub.previewNetworkError')
        : this.playbackError === 'timeout' ? t('hardsub.previewTimeout')
        : this.previewError?.code === 'tools_unavailable' || this.previewError?.code === 'encoder_unavailable' ? t('hardsub.previewToolsUnavailable')
        : this.playbackError === 'decode' || this.previewError?.code === 'no_compatible_preview' ? t('hardsub.previewDecodeError') : t('hardsub.previewUnavailable')
      : playing ? t('hardsub.statusPlaying') : t('hardsub.statusPaused');
    if (this.videoStatusBadge) {
      this.videoStatusBadge.textContent = message;
      this.videoStatusBadge.style.background = this.phase === 'error' ? 'rgba(239, 68, 68, 0.2)'
        : playing ? 'rgba(16, 185, 129, 0.2)' : 'rgba(var(--color-royal-blue-rgb), 0.15)';
      this.videoStatusBadge.style.color = this.phase === 'error' ? '#EF4444' : playing ? '#10B981' : 'var(--color-royal-blue)';
    }
    const showPreviewCard = busy || recovery;
    if (this.previewStatus) {
      this.previewStatus.style.display = showPreviewCard ? 'flex' : 'none';
      this.previewStatus.classList.toggle('is-busy', busy);
      this.previewStatus.classList.toggle('is-error', this.phase === 'error');
      this.previewStatus.classList.toggle('is-cancelled', this.phase === 'cancelled');
    }
    if (this.previewStatusText && this.previewStatusText.textContent !== message) this.previewStatusText.textContent = message;
    if (this.previewCancelBtn) {
      this.previewCancelBtn.hidden = !busy || !actionsVisible;
      this.previewCancelBtn.style.display = busy && actionsVisible ? 'inline-flex' : 'none';
      this.previewCancelBtn.textContent = t('hardsub.previewCancel');
    }
    if (this.previewRetryBtn) {
      this.previewRetryBtn.hidden = !recovery || !actionsVisible;
      this.previewRetryBtn.style.display = recovery && actionsVisible ? 'inline-flex' : 'none';
      this.previewRetryBtn.textContent = t('hardsub.previewRetry');
    }
    if (this.previewProgressElement) {
      this.previewProgressElement.hidden = !busy;
      const progressWrapper = this.previewProgressElement.parentElement;
      if (progressWrapper?.classList.contains('hardsub-preview-progress-wrapper')) {
        progressWrapper.hidden = !busy;
      }
      if (this.previewProgress === null) this.previewProgressElement.removeAttribute('value');
      else this.previewProgressElement.value = this.previewProgress;
    }
    if (this.previewDetail) {
      this.previewDetail.hidden = this.phase !== 'error' || !this.previewError?.detail;
      this.previewDetail.textContent = this.phase === 'error' ? this.previewError?.detail ?? '' : '';
    }
    if (this.previewOriginalNote) {
      this.previewOriginalNote.hidden = this.phase !== 'preparing';
      this.previewOriginalNote.textContent = t('hardsub.previewOriginalUnchanged');
    }
    if (this.videoPlaceholder) {
      if (ready) {
        this.videoPlaceholder.style.display = 'none';
      } else {
        this.videoPlaceholder.style.display = 'flex';
        this.videoPlaceholder.style.cursor = this.phase === 'idle' ? 'pointer' : 'default';
        if (this.placeholderIdle) {
          this.placeholderIdle.style.display = busy ? 'none' : 'flex';
          const hintEl = typeof this.placeholderIdle.querySelector === 'function'
            ? this.placeholderIdle.querySelector('.hardsub-placeholder-hint')
            : null;
          if (hintEl) {
            hintEl.textContent = recovery ? message : t('hardsub.selectVideoNotice');
          }
        }
        if (this.placeholderLoading) {
          this.placeholderLoading.style.display = busy ? 'flex' : 'none';
          if (this.placeholderLoadingText && busy) {
            this.placeholderLoadingText.textContent = message;
          }
        }
      }
    }
  }

  private syncPlayPauseUI(): void {
    const playing = this.phase === 'ready' && !!this.videoElement && (this.playIntent || !this.videoElement.paused) && !this.videoElement.ended;
    if (this.videoIconPlay) this.videoIconPlay.style.display = playing ? 'none' : 'block';
    if (this.videoIconPause) this.videoIconPause.style.display = playing ? 'block' : 'none';
    if (this.videoPlayBtn) {
      const playKey = playing ? 'hardsub.pauseVideo' : 'hardsub.playVideo';
      const playTitle = t(playKey);
      this.videoPlayBtn.title = playTitle;
      this.videoPlayBtn.setAttribute?.('aria-label', playTitle);
      this.videoPlayBtn.setAttribute?.('data-i18n-title', playKey);
      this.videoPlayBtn.setAttribute?.('data-i18n-aria', playKey);
    }
    this.renderPlayerPhase();
  }

  private failPlayback(error: 'network' | 'decode' | 'timeout'): void {
    this.playbackError = error;
    this.clearLoadingTimeout();
    this.phase = 'error';
    this.clearPlayerWork();
    this.videoElement?.pause();
    this.exitPreviewFullscreen();
    this.syncPlayPauseUI();
  }

  private attachMediaListeners(generation: number, candidate: string, url: string): void {
    const video = this.videoElement;
    if (!video) return;
    const current = () => !this.disposed && generation === this.videoLoadGeneration && candidate === this.candidateId && url === this.expectedMediaUrl;
    const onMedia = (type: string, handler: () => void) => {
      const guarded = () => { if (current()) handler(); };
      video.addEventListener(type, guarded);
      this.mediaTeardowns.push(() => video.removeEventListener(type, guarded));
    };
    const ready = () => {
      if (this.phase !== 'loading' || video.readyState < 2) return;
      this.clearLoadingTimeout();
      this.previewProgress = null;
      if (this.previewCandidateStage === 'direct' && video.videoWidth > 0 && video.videoHeight > 0) {
        this.directSourceGeometry = { width: video.videoWidth, height: video.videoHeight };
      }
      this.phase = 'ready';
      if (this.currentPlaybackSpeed !== 1.0) {
        video.playbackRate = this.currentPlaybackSpeed;
      }
      const isMuted = video.muted || (this.videoVolumeSlider ? parseFloat(this.videoVolumeSlider.value) === 0 : false);
      const targetVolume = isMuted ? 0 : (this.videoVolumeSlider ? parseFloat(this.videoVolumeSlider.value) : (this.lastVolume > 0 ? this.lastVolume : 1));
      video.volume = Math.max(0, Math.min(1, targetVolume));
      video.muted = isMuted;
      this.updateVolumeIcons(isMuted ? 0 : video.volume, isMuted);
      this.updateVideoPreviewOverlayBounds();
      this.updatePlaybackTime();
      this.syncPlayPauseUI();
      requestAnimationFrame(() => {
        if (current() && this.phase === 'ready') {
          this.updateVideoPreviewOverlayBounds();
        }
      });
    };
    onMedia('loadedmetadata', () => {
      if (this.previewCandidateStage === 'direct' && video.videoWidth > 0 && video.videoHeight > 0) {
        this.directSourceGeometry = { width: video.videoWidth, height: video.videoHeight };
        this.updateFfmpegCommandPreview();
      }
      if (this.phase === 'loading') {
        this.updateVideoPreviewOverlayBounds();
        if (video.readyState >= 2) ready();
      }
    });
    onMedia('loadeddata', ready);
    onMedia('canplay', ready);
    onMedia('canplaythrough', ready);
    onMedia('progress', () => {
      if (this.phase === 'loading' && this.previewCandidateStage !== 'direct') {
        this.resetLoadingTimeout(generation, candidate, 45_000);
      }
    });
    onMedia('error', () => {
      if (this.phase !== 'loading' && this.phase !== 'ready') return;
      if (video.error?.code === 2) this.failPlayback('network');
      else if (video.error?.code === 3 || video.error?.code === 4) void this.advancePreview(generation, candidate);
    });
    onMedia('seeking', () => {
      if (this.canInteractWithVideo()) this.captureFreezeFrame();
    });
    onMedia('seeked', () => {
      if (this.isSeekingVideo && !video.seeking && this.canInteractWithVideo()) this.settleSeek();
    });
    const syncPlaying = () => {
      if (!this.canInteractWithVideo() || !this.playIntent) video.pause();
      this.syncPlayPauseUI();
    };
    onMedia('play', syncPlaying);
    onMedia('playing', syncPlaying);
    onMedia('pause', () => {
      this.playIntent = false;
      this.syncPlayPauseUI();
    });
    onMedia('ended', () => { this.playIntent = false; this.updatePlaybackTime(); this.syncPlayPauseUI(); });
    onMedia('timeupdate', () => {
      if (this.phase === 'loading' && video.readyState >= 2) ready();
      if (this.canInteractWithVideo() && !this.isUserSeeking && !this.isScrollingSeek && !this.isSeekingVideo) this.updatePlaybackTime();
    });

    if (video.readyState >= 2) {
      ready();
    }
  }

  private updatePlaybackTime(): void {
    const video = this.videoElement;
    if (!video || this.phase !== 'ready') return;
    const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    const pct = duration ? video.currentTime / duration * 100 : 0;
    if (this.videoSeekSlider) this.videoSeekSlider.value = String(pct);
    this.updateSeekSliderProgress(pct);
    if (this.timeCurrentEl) this.timeCurrentEl.innerHTML = formatTimecodeHTML(video.currentTime);
    if (this.timeTotalEl) this.timeTotalEl.innerHTML = formatTimecodeHTML(duration);
    if (this.videoTimeDisplay) this.videoTimeDisplay.textContent = `${formatSecondsToDisplay(video.currentTime)} / ${formatSecondsToDisplay(duration)}`;
    this.syncActiveSubtitleWithTime(video.currentTime * 1000);
  }

  private setupVideoPlayerEvents() {
    if (!this.videoElement) return;
    this.on(this.previewCancelBtn, 'click', () => this.cancelPreview());
    this.on(this.previewRetryBtn, 'click', () => {
      if (this.phase === 'error' || this.phase === 'cancelled') void this.loadVideoMedia(this.state.videoPath);
    });

    this.on(this.videoPlayBtn, 'click', () => this.togglePlayback());

    // Seek Slider Drag
    this.on(this.videoSeekSlider, 'pointerdown', () => {
      if (!this.canSeek() || !this.videoElement) return;
      this.isUserSeeking = true;
      this.wasPlayingBeforeSeek = this.wasPlayingBeforeSeek || !this.videoElement.paused || this.playIntent;
      this.videoElement.pause();
    });

    this.on(this.videoSeekSlider, 'input', () => {
      if (!this.canSeek() || !this.videoElement) return;
      if (!this.isUserSeeking) {
        this.wasPlayingBeforeSeek = this.wasPlayingBeforeSeek || !this.videoElement.paused || this.playIntent;
        this.videoElement.pause();
      }
      this.isUserSeeking = true;
      if (this.videoElement && this.videoSeekSlider) {
        const pct = parseFloat(this.videoSeekSlider.value);
        this.updateSeekSliderProgress(pct);
        const targetTime = (this.videoElement.duration || 0) * (pct / 100);
        
        if (this.timeCurrentEl) this.timeCurrentEl.innerHTML = formatTimecodeHTML(targetTime);
        if (this.timeTotalEl) this.timeTotalEl.innerHTML = formatTimecodeHTML(this.videoElement.duration || 0);
        if (this.videoTimeDisplay) {
          this.videoTimeDisplay.textContent = `${formatSecondsToDisplay(targetTime)} / ${formatSecondsToDisplay(this.videoElement.duration || 0)}`;
        }
    
        this.syncActiveSubtitleWithTime(targetTime * 1000);
        this.performSafeSeek(targetTime, true);
      }
    });

    const handleSeekRelease = () => {
      if (!this.isUserSeeking || !this.canSeek()) return;
      this.isUserSeeking = false;
      if (this.videoElement && this.videoSeekSlider) {
        const pct = parseFloat(this.videoSeekSlider.value);
        const targetTime = (this.videoElement.duration || 0) * (pct / 100);
        this.performSafeSeek(targetTime, false);
      }
    };

    this.on(this.videoSeekSlider, 'change', handleSeekRelease);
    this.on(this.videoSeekSlider, 'pointerup', handleSeekRelease);
    const cancelGesture = () => {
      if (!this.isUserSeeking) return;
      this.isUserSeeking = false;
      this.wasPlayingBeforeSeek = false;
      this.playIntent = false;
      this.pendingSeek = null;
      if (!this.isSeekingVideo) this.scheduleDismissFreezeFrame();
    };
    this.on(this.videoSeekSlider, 'pointercancel', cancelGesture);
    this.on(this.videoSeekSlider, 'lostpointercapture', cancelGesture);

    // Jump 5s Back / Forward
    if (this.btnJumpBack) {
      this.on(this.btnJumpBack, 'click', () => {
        if (!this.canSeek() || !this.videoElement) return;
        this.performSafeSeek(this.videoElement.currentTime - 5);
      });
    }

    if (this.btnJumpFwd) {
      this.on(this.btnJumpFwd, 'click', () => {
        if (!this.canSeek() || !this.videoElement) return;
        this.performSafeSeek(this.videoElement.currentTime + 5);
      });
    }

    // Playback Speed Toggle
    if (this.btnSpeed) {
      this.on(this.btnSpeed, 'click', (e: MouseEvent) => {
        if (!this.canInteractWithVideo()) return;
        e.preventDefault();
        this.cyclePlaybackSpeed(false);
      });
      this.on(this.btnSpeed, 'contextmenu', (e: MouseEvent) => {
        if (!this.canInteractWithVideo()) return;
        e.preventDefault();
        this.cyclePlaybackSpeed(true);
      });
      this.setPlaybackSpeed(this.currentPlaybackSpeed);
    }

    // Jump to Prev / Next Cue
    this.on(this.prevCueBtn, 'click', () => {
      if (!this.canSeek() || !this.videoElement || this.subtitleCues.length === 0) return;
      const curMs = this.videoElement.currentTime * 1000;
      const prev = [...this.subtitleCues].reverse().find((c) => c.startMs < curMs - 300);
      if (prev) {
        this.performSafeSeek(this.getCueSeekTimeSec(prev));
      }
    });

    this.on(this.nextCueBtn, 'click', () => {
      if (!this.canSeek() || !this.videoElement || this.subtitleCues.length === 0) return;
      const curMs = this.videoElement.currentTime * 1000;
      const next = this.subtitleCues.find((c) => c.startMs > curMs + 100);
      if (next) {
        this.performSafeSeek(this.getCueSeekTimeSec(next));
      }
    });

    // Volume slider & Mute button listeners
    this.on(this.videoVolumeSlider, 'keydown', (e) => {
      if ((e as KeyboardEvent).key === 'Escape') {
        this.videoVolumeSlider?.blur();
      }
    });

    this.on(this.videoVolumeSlider, 'input', () => {
      if (!this.canInteractWithVideo() || !this.videoElement || !this.videoVolumeSlider) return;
      const val = parseFloat(this.videoVolumeSlider.value);
      this.videoElement.volume = val;
      this.videoElement.muted = (val === 0);
      this.updateVolumeIcons(val, this.videoElement.muted);
      if (val > 0) {
        this.lastVolume = val;
      }
    });

    this.on(this.videoVolumeBtn, 'click', () => {
      if (!this.canInteractWithVideo() || !this.videoElement) return;
      const isMuted = !this.videoElement.muted;
      this.videoElement.muted = isMuted;
      
      let volumeToSet = parseFloat(this.videoVolumeSlider?.value || '1');
      if (isMuted) {
        const currentSliderVal = parseFloat(this.videoVolumeSlider?.value || '1');
        if (currentSliderVal > 0) {
          this.lastVolume = currentSliderVal;
        }
        volumeToSet = 0;
      } else {
        volumeToSet = this.lastVolume > 0 ? this.lastVolume : 0.8;
        this.videoElement.volume = volumeToSet;
      }
      
      this.updateVolumeIcons(volumeToSet, isMuted);
      this.videoVolumeBtn?.blur();
    });

    // Fullscreen Toggle
    this.on(this.videoFullscreenBtn, 'click', () => {
      this.toggleFullscreen();
    });

    // Listen to Fullscreen changes
    this.on(document, 'fullscreenchange', () => {
      this.onFullscreenStateChanged(this.isFullscreen());
    });
    this.onFullscreenStateChanged(this.isFullscreen());

    // Support Escape key to exit player fullscreen (never override an open modal's Escape)
    this.on(document, 'keydown', (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented && !this.isModalOverlayOpen() && this.isFullscreen()) {
        this.exitPreviewFullscreen();
      }
    });

    // Auto-hide controls inside player container on mouse inactivity (especially for fullscreen)
    const container = document.getElementById('hardsub-player-container');
    const controls = document.getElementById('hardsub-video-controls');

    const showControlsFunc = () => {
      if (!controls || !this.pageActive) return;
      controls.classList.add('show-controls');
      if (container) container.style.cursor = 'default';
      
      if (this.controlsTimeout !== null) clearTimeout(this.controlsTimeout);
      this.controlsTimeout = setTimeout(() => {
        const isHoveringControls = controls.matches(':hover');
        if (this.videoElement && !this.videoElement.paused && !isHoveringControls) {
          controls.classList.remove('show-controls');
          if (this.isFullscreen() && container) {
            container.style.cursor = 'none';
          }
        }
      }, 2500);
    };

    this.on(container, 'mousemove', showControlsFunc);
    this.on(container, 'mouseenter', showControlsFunc);
    this.on(container, 'click', showControlsFunc);

    // Custom Viewport mouse interactions on container (Play/Pause, Fullscreen, Volume HUD)
    this.on(container, 'click', (e) => {
      if (!this.canInteractWithVideo() || e.defaultPrevented || this.isInteractiveTarget(e.target) || (controls && controls.contains(e.target as Node))) return;
      if (this.clickTimeout !== null) clearTimeout(this.clickTimeout);
      const generation = this.videoLoadGeneration;
      const candidate = this.candidateId;
      this.clickTimeout = setTimeout(() => {
        this.clickTimeout = null;
        if (generation === this.videoLoadGeneration && candidate === this.candidateId) this.togglePlayback();
      }, 200);
    });
    this.on(container, 'dblclick', (e) => {
      if (!this.canInteractWithVideo() || e.defaultPrevented || this.isInteractiveTarget(e.target) || (controls && controls.contains(e.target as Node))) return;
      if (this.clickTimeout !== null) clearTimeout(this.clickTimeout);
      this.clickTimeout = null;
      this.toggleFullscreen();
    });

    this.on(container, 'wheel', (e) => {
      if (!this.canSeek() || !this.videoElement || e.defaultPrevented || this.isInteractiveTarget(e.target)) return;
      e.preventDefault();
    
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        // Horizontal scroll: seek video virtually
        if (!this.isScrollingSeek) {
          this.isScrollingSeek = true;
          this.virtualCurrentTime = this.videoElement.currentTime;
          if (!this.videoElement.paused || this.playIntent) {
            this.wasPlayingBeforeSeek = true;
            this.playIntent = false;
            this.videoElement.pause();
          }
        }
    
        const duration = this.videoElement.duration || 0;
        if (duration > 0) {
          // Accumulate horizontal scroll delta (scaled for smooth velocity-based seeking)
          this.virtualCurrentTime = Math.max(0, Math.min(duration, this.virtualCurrentTime + e.deltaX * 0.03));
    
          // 1. Instantly update seek slider
          const pct = (this.virtualCurrentTime / duration) * 100;
          if (this.videoSeekSlider) {
            this.videoSeekSlider.value = String(pct);
            this.updateSeekSliderProgress(pct);
          }
    
          // 2. Instantly update time display
          if (this.timeCurrentEl) {
            this.timeCurrentEl.innerHTML = formatTimecodeHTML(this.virtualCurrentTime);
          }
          if (this.timeTotalEl) {
            this.timeTotalEl.innerHTML = formatTimecodeHTML(duration);
          }
          if (this.videoTimeDisplay) {
            this.videoTimeDisplay.textContent = `${formatSecondsToDisplay(this.virtualCurrentTime)} / ${formatSecondsToDisplay(duration)}`;
          }
    
          // 3. Instantly update canvas subtitle overlay
          this.syncActiveSubtitleWithTime(this.virtualCurrentTime * 1000);
    
          // 4. Safely seek via single-flight queue (throttled to max once every 30ms)
          const now = Date.now();
          if (now - this.lastThrottleSeekTime > 30) {
            this.performSafeSeek(this.virtualCurrentTime, true);
            this.lastThrottleSeekTime = now;
          }
    
          // 5. Debounce the final precise seek when scrolling stops
          if (this.scrollSeekTimeout) clearTimeout(this.scrollSeekTimeout);
          const generation = this.videoLoadGeneration;
          const candidate = this.candidateId;
          this.scrollSeekTimeout = setTimeout(() => {
            this.scrollSeekTimeout = null;
            if (generation !== this.videoLoadGeneration || candidate !== this.candidateId || !this.canSeek()) return;
            this.isScrollingSeek = false;
            this.performSafeSeek(this.virtualCurrentTime, false);
          }, 120);
        }
      } else {
        // Vertical scroll: adjust volume
        const delta = e.deltaY > 0 ? -0.05 : 0.05;
        const baseVol = this.videoElement.muted ? 0 : this.videoElement.volume;
        const newVal = Math.max(0, Math.min(1, baseVol + delta));
        
        this.videoElement.volume = newVal;
        this.videoElement.muted = (newVal === 0);
        if (this.videoVolumeSlider) {
          this.videoVolumeSlider.value = String(newVal);
        }
        this.updateVolumeIcons(newVal, this.videoElement.muted);
        if (newVal > 0) {
          this.lastVolume = newVal;
        }
    
        this.showVolumeHUD(newVal, this.videoElement.muted);
      }
    }, { passive: false });

    // Global Keyboard Shortcuts for player
    this.on(document, 'keydown', (e) => {
      if (!this.canInteractWithVideo() || !this.videoElement || e.defaultPrevented || e.isComposing) return;
      if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;

      // Do not intercept if an application modal overlay is open
      if (this.isModalOverlayOpen()) return;

      const target = e.target as HTMLElement | null;
      const activeEl = document.activeElement as HTMLElement | null;

      // Do not intercept if user is editing inside a textarea, text input, or contenteditable
      const isEditing = (el: any) => {
        if (!el) return false;
        if (el.isContentEditable) return true;
        const tag = el.tagName;
        if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
        if (tag === 'INPUT') {
          return el.type !== 'button' && el.type !== 'submit' && el.type !== 'reset';
        }
        if (typeof el.closest === 'function') {
          return Boolean(el.closest('textarea, input:not([type="button"]):not([type="submit"]):not([type="reset"]), select, [contenteditable]:not([contenteditable="false"])'));
        }
        return false;
      };

      if (isEditing(target) || isEditing(activeEl)) return;

      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        if (!this.canSeek()) return;
        e.preventDefault();
        this.performSafeSeek(this.videoElement.currentTime + (e.key === 'ArrowLeft' ? -5 : 5));
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        const baseVol = this.videoElement.muted ? 0 : this.videoElement.volume;
        const volume = Math.max(0, Math.min(1, baseVol + (e.key === 'ArrowUp' ? 0.05 : -0.05)));
        this.videoElement.volume = volume;
        this.videoElement.muted = volume === 0;
        if (volume > 0) this.lastVolume = volume;
        this.updateVolumeIcons(volume, this.videoElement.muted);
        this.showVolumeHUD(volume, this.videoElement.muted);
      } else if (e.code === 'Space' || e.key === ' ' || e.key === 'Spacebar') {
        // If a non-play button is focused, allow native button activation via Space
        const isNonPlayButton = (el: HTMLElement | null) => el?.tagName === 'BUTTON' && el.id !== 'hardsub-btn-play';
        if (isNonPlayButton(target) || isNonPlayButton(activeEl)) {
          return;
        }
        e.preventDefault();
        this.togglePlayback();
      }
    });
  }

  private setupDragAndDropListeners() {
    const videoDrop = document.getElementById('hardsub-video-drop-zone');
    const subDrop = document.getElementById('hardsub-sub-drop-zone');

    const SUPPORTED_VIDEO_EXTS = new Set([
      '.mp4', '.mkv', '.avi', '.mov', '.flv', '.webm', '.m4v', '.wmv',
      '.ts', '.mts', '.m2ts', '.3gp', '.3g2', '.mpeg', '.mpg', '.vob', '.ogv', '.f4v'
    ]);

    const SUPPORTED_SUB_EXTS = new Set([
      '.srt', '.vtt', '.ass', '.ssa', '.sub', '.lrc'
    ]);

    const handleFiles = (files: string[]) => {
      if (!this.pageActive || this.disposed || this.isEncoding) return;
      const lastVideoIndex = files.findLastIndex((filePath) => {
        const lastDot = filePath.lastIndexOf('.');
        return SUPPORTED_VIDEO_EXTS.has(lastDot !== -1 ? filePath.substring(lastDot).toLowerCase() : '');
      });
      const lastSubIndex = files.findLastIndex((filePath) => {
        const lastDot = filePath.lastIndexOf('.');
        return SUPPORTED_SUB_EXTS.has(lastDot !== -1 ? filePath.substring(lastDot).toLowerCase() : '');
      });

      if (lastVideoIndex !== -1 && lastSubIndex !== -1) {
        this.prefillFilePaths(files[lastVideoIndex], files[lastSubIndex]);
        return;
      }

      files.forEach((filePath, index) => {
        const lastDot = filePath.lastIndexOf('.');
        const ext = lastDot !== -1 ? filePath.substring(lastDot).toLowerCase() : '';
        if (SUPPORTED_VIDEO_EXTS.has(ext)) {
          if (index === lastVideoIndex) this.selectVideoSource(filePath);
        } else if (SUPPORTED_SUB_EXTS.has(ext)) {
          if (this.subtitlePathInput) this.subtitlePathInput.value = filePath;
          this.state.subtitlePath = filePath;
          this.loadSubtitleFile(filePath);
        }
      });
    };

    [videoDrop, subDrop].forEach((zone) => {
      if (!zone) return;

      this.on(zone, 'dragover', (e) => {
        if (!this.pageActive || this.isEncoding) return;
        e.preventDefault();
        e.stopPropagation();
        zone.classList.add('drag-over');
      });

      this.on(zone, 'dragleave', (e) => {
        e.preventDefault();
        e.stopPropagation();
        zone.classList.remove('drag-over');
      });

      this.on(zone, 'drop', (e) => {
        e.preventDefault();
        e.stopPropagation();
        zone.classList.remove('drag-over');
      
        if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          const filePaths: string[] = Array.from(e.dataTransfer.files).map(
            (f: any) => f.path || f.name
          );
          handleFiles(filePaths);
        }
      });
    });

    this.retainNativeListener(listen<{ paths: string[]; position: { x: number; y: number } }>('tauri://drag-drop', (event) => {
      if (this.pageActive && !this.disposed) {
        const files = event.payload.paths;
        if (files && files.length > 0) {
          handleFiles(files);
        }
      }
    }));
  }

  private updateVideoPreviewOverlayBounds(fullRedraw = true) {
    if (!this.videoElement || !this.subtitleCanvas) return;

    const container = document.getElementById('hardsub-player-container');
    if (!container) return;

    const containerWidth = container.clientWidth;
    const containerHeight = container.clientHeight;

    const videoW = this.sourceInfo?.displayWidth ?? this.directSourceGeometry?.width ?? (this.previewCandidateStage === 'direct' ? this.videoElement.videoWidth : 0);
    const videoH = this.sourceInfo?.displayHeight ?? this.directSourceGeometry?.height ?? (this.previewCandidateStage === 'direct' ? this.videoElement.videoHeight : 0);
    const videoElW = this.videoElement.clientWidth;
    const videoElH = this.videoElement.clientHeight;

    const dpr = Math.max(
      1,
      Math.min(typeof window !== 'undefined' && Number.isFinite(window.devicePixelRatio) ? window.devicePixelRatio : 1, 3),
    );

    if (!videoW || !videoH || containerWidth === 0 || containerHeight === 0 || videoElW === 0 || videoElH === 0) {
      this.videoDisplayWidth = containerWidth;
      this.videoDisplayHeight = containerHeight;
      this.videoDisplayLeft = 0;
      this.videoDisplayTop = 0;
      const backingW = Math.round(containerWidth * dpr);
      const backingH = Math.round(containerHeight * dpr);
      if (fullRedraw && (this.subtitleCanvas.width !== backingW || this.subtitleCanvas.height !== backingH)) {
        this.subtitleCanvas.width = backingW;
        this.subtitleCanvas.height = backingH;
        this._lastRenderKey = '';
      }
      this.subtitleCanvas.style.width = `${containerWidth}px`;
      this.subtitleCanvas.style.height = `${containerHeight}px`;
      this.subtitleCanvas.style.left = '0px';
      this.subtitleCanvas.style.top = '0px';
      return;
    }

    const videoElAspect = videoElW / videoElH;
    const videoAspect = videoW / videoH;

    let displayWidth: number;
    let displayHeight: number;

    if (videoAspect > videoElAspect) {
      displayWidth = videoElW;
      displayHeight = videoElW / videoAspect;
    } else {
      displayHeight = videoElH;
      displayWidth = videoElH * videoAspect;
    }

    const left = this.videoElement.offsetLeft + (videoElW - displayWidth) / 2;
    const top = this.videoElement.offsetTop + (videoElH - displayHeight) / 2;

    // Store computed dimensions for canvas renderer
    this.videoDisplayWidth = displayWidth;
    this.videoDisplayHeight = displayHeight;
    this.videoDisplayLeft = left;
    this.videoDisplayTop = top;

    // Size and position the canvas to exactly cover the video display area with HiDPI sharpness
    const roundedW = Math.round(displayWidth);
    const roundedH = Math.round(displayHeight);
    const backingW = Math.round(roundedW * dpr);
    const backingH = Math.round(roundedH * dpr);
    const leftPx = `${Math.round(left)}px`;
    const topPx = `${Math.round(top)}px`;

    this.subtitleCanvas.style.width = `${roundedW}px`;
    this.subtitleCanvas.style.height = `${roundedH}px`;
    this.subtitleCanvas.style.left = leftPx;
    this.subtitleCanvas.style.top = topPx;

    if (fullRedraw) {
      const dimsChanged = this.subtitleCanvas.width !== backingW || this.subtitleCanvas.height !== backingH;
      if (dimsChanged) {
        this.subtitleCanvas.width = backingW;
        this.subtitleCanvas.height = backingH;
        this._lastRenderKey = '';
      }
      this.renderSubtitleOnCanvas(true);
    }
  }

  private captureFreezeFrame(force = false) {
    if (!this.videoElement || !this.freezeCanvas || !this.freezeCtx) return;
    if (this.videoElement.readyState < 2) return;
    // Prevent overwriting a valid frozen frame unless forced (e.g. on intermediate seeked frames)
    if (!force && this.isFreezingFrame) return;

    try {
      const w = Math.round(this.videoDisplayWidth) || this.freezeCanvas.width;
      const h = Math.round(this.videoDisplayHeight) || this.freezeCanvas.height;
      if (w > 0 && h > 0) {
        if (this.freezeCanvas.width !== w || this.freezeCanvas.height !== h) {
          this.freezeCanvas.width = w;
          this.freezeCanvas.height = h;
        }
        this.freezeCanvas.style.left = `${Math.round(this.videoDisplayLeft)}px`;
        this.freezeCanvas.style.top = `${Math.round(this.videoDisplayTop)}px`;
        this.freezeCtx.clearRect(0, 0, w, h);
        this.freezeCtx.drawImage(this.videoElement, 0, 0, w, h);
        this.freezeCanvas.style.display = 'block';
        this.isFreezingFrame = true;
      }
    } catch {
      // Ignore cross-origin capture errors if any
    }
  }

  private cancelFreezeCallbacks(): void {
    if (this.videoFrameCallback !== null) {
      this.videoElement?.cancelVideoFrameCallback?.(this.videoFrameCallback);
      this.videoFrameCallback = null;
    }
    if (this.freezeAnimationFrame !== null) {
      cancelAnimationFrame(this.freezeAnimationFrame);
      this.freezeAnimationFrame = null;
    }
    if (this.freezeTimeout !== null) {
      clearTimeout(this.freezeTimeout);
      this.freezeTimeout = null;
    }
  }

  private scheduleDismissFreezeFrame(): void {
    if (!this.isFreezingFrame || this.isSeekingVideo || this.pendingSeek !== null) return;
    const generation = this.videoLoadGeneration;
    const candidate = this.candidateId;
    const serial = this.seekSerial;
    const dismiss = () => {
      if (generation !== this.videoLoadGeneration || candidate !== this.candidateId || serial !== this.seekSerial || this.isSeekingVideo || this.pendingSeek !== null) return;
      this.cancelFreezeCallbacks();
      this.dismissFreezeFrame();
    };
    // Paused video frame callbacks need not fire. Paint twice after settlement and
    // retain a timer fallback for throttled animation frames in native webviews.
    this.freezeAnimationFrame = requestAnimationFrame(() => {
      this.freezeAnimationFrame = requestAnimationFrame(() => {
        this.freezeAnimationFrame = null;
        dismiss();
      });
    });
    this.freezeTimeout = setTimeout(dismiss, 250);
  }

  private dismissFreezeFrame() {
    if (!this.freezeCanvas) return;
    this.freezeCanvas.style.display = 'none';
    this.isFreezingFrame = false;
  }

  private performSafeSeek(targetTime: number, fast = false): void {
    const video = this.videoElement;
    if (!video || !this.canSeek() || !Number.isFinite(targetTime)) return;
    const time = Math.max(0, Math.min(video.duration, targetTime));
    if (this.isSeekingVideo || video.seeking) {
      this.pendingSeek = { time, precise: !fast };
      if (!this.isSeekingVideo) {
        this.isSeekingVideo = true;
        const generation = this.videoLoadGeneration;
        const candidate = this.candidateId;
        this.seekWatchdog = setTimeout(() => {
          if (generation === this.videoLoadGeneration && candidate === this.candidateId && this.isSeekingVideo) this.failPlayback('timeout');
        }, 10_000);
      }
      return;
    }
    this.dispatchSeek(time, !fast, !fast && !this.activeSeekPrecise);
  }

  private dispatchSeek(time: number, precise: boolean, forcePrecise = false): void {
    const video = this.videoElement;
    if (!video || !this.canSeek()) return;
    this.cancelFreezeCallbacks();
    const serial = ++this.seekSerial;
    if (Math.abs(time - video.currentTime) < 0.001 && !forcePrecise) {
      this.activeSeekPrecise = true;
      this.settleSeek();
      return;
    }
    this.captureFreezeFrame();
    this.isSeekingVideo = true;
    this.activeSeekPrecise = precise;
    const generation = this.videoLoadGeneration;
    const candidate = this.candidateId;
    if (video.requestVideoFrameCallback) {
      this.videoFrameCallback = video.requestVideoFrameCallback(() => {
        this.videoFrameCallback = null;
        if (serial === this.seekSerial && generation === this.videoLoadGeneration && candidate === this.candidateId && !this.isSeekingVideo && this.pendingSeek === null) {
          this.cancelFreezeCallbacks();
          this.dismissFreezeFrame();
        }
      });
    }
    this.seekWatchdog = setTimeout(() => {
      if (serial === this.seekSerial && generation === this.videoLoadGeneration && candidate === this.candidateId && this.isSeekingVideo) this.failPlayback('timeout');
    }, 10_000);
    try {
      if (!precise && typeof video.fastSeek === 'function') video.fastSeek(time);
      else video.currentTime = time;
      // Native same-position assignments are allowed to complete without seeked.
      if (!video.seeking && Math.abs(video.currentTime - time) < 0.001) this.settleSeek();
    } catch {
      this.failPlayback('decode');
    }
  }

  private settleSeek(): void {
    if (this.seekWatchdog !== null) {
      clearTimeout(this.seekWatchdog);
      this.seekWatchdog = null;
    }
    const wasPrecise = this.activeSeekPrecise;
    this.isSeekingVideo = false;
    const next = this.pendingSeek;
    this.pendingSeek = null;
    if (next) {
      this.dispatchSeek(next.time, next.precise, next.precise && !wasPrecise);
      return;
    }
    this.updatePlaybackTime();
    this.scheduleDismissFreezeFrame();
    if (!this.isUserSeeking && !this.isScrollingSeek && this.wasPlayingBeforeSeek) {
      this.wasPlayingBeforeSeek = false;
      this.playVideo();
    }
  }

  private updateSeekSliderProgress(pct: number) {
    if (this.videoSeekSlider && this.videoSeekSlider.style) {
      const val = Math.max(0, Math.min(100, pct));
      if (typeof this.videoSeekSlider.style.setProperty === 'function') {
        this.videoSeekSlider.style.setProperty('--seek-pct', `${val}%`);
      } else {
        (this.videoSeekSlider.style as any)['--seek-pct'] = `${val}%`;
      }
      this.videoSeekSlider.style.background = `linear-gradient(to right, var(--color-royal-blue) 0%, var(--color-royal-blue) ${val}%, rgba(255, 255, 255, 0.1) ${val}%, rgba(255, 255, 255, 0.1) 100%)`;
    }
  }

  private updateVolumeIcons(volume: number, muted: boolean) {
    const isMuted = muted || volume === 0;
    if (isMuted) {
      if (this.videoIconVolUp) this.videoIconVolUp.style.display = 'none';
      if (this.videoIconVolMute) this.videoIconVolMute.style.display = 'block';
      if (this.videoVolumeSlider && this.videoVolumeSlider.style) {
        this.videoVolumeSlider.value = '0';
        if (typeof this.videoVolumeSlider.style.setProperty === 'function') {
          this.videoVolumeSlider.style.setProperty('--vol-pct', '0%');
        } else {
          (this.videoVolumeSlider.style as any)['--vol-pct'] = '0%';
        }
        this.videoVolumeSlider.style.background = `linear-gradient(to right, var(--color-royal-blue) 0%, rgba(255, 255, 255, 0.1) 0%, rgba(255, 255, 255, 0.1) 100%)`;
      }
    } else {
      if (this.videoIconVolUp) this.videoIconVolUp.style.display = 'block';
      if (this.videoIconVolMute) this.videoIconVolMute.style.display = 'none';
      if (this.videoVolumeSlider && this.videoVolumeSlider.style) {
        this.videoVolumeSlider.value = String(volume);
        const pct = volume * 100;
        if (typeof this.videoVolumeSlider.style.setProperty === 'function') {
          this.videoVolumeSlider.style.setProperty('--vol-pct', `${pct}%`);
        } else {
          (this.videoVolumeSlider.style as any)['--vol-pct'] = `${pct}%`;
        }
        this.videoVolumeSlider.style.background = `linear-gradient(to right, var(--color-royal-blue) 0%, var(--color-royal-blue) ${pct}%, rgba(255, 255, 255, 0.1) ${pct}%, rgba(255, 255, 255, 0.1) 100%)`;
      }
    }
    if (this.videoVolumeBtn) {
      const volKey = isMuted ? 'hardsub.unmuteAudio' : 'hardsub.muteAudio';
      const volTitle = t(volKey);
      this.videoVolumeBtn.title = volTitle;
      this.videoVolumeBtn.setAttribute?.('aria-label', volTitle);
      this.videoVolumeBtn.setAttribute?.('data-i18n-title', volKey);
      this.videoVolumeBtn.setAttribute?.('data-i18n-aria', volKey);
    }
  }

  public cyclePlaybackSpeed(reverse = false): void {
    const speeds = HardsubController.HARDSUB_SPEEDS;
    const idx = speeds.indexOf(this.currentPlaybackSpeed);
    let nextIdx: number;
    if (idx === -1) {
      nextIdx = 1;
    } else if (reverse) {
      nextIdx = (idx - 1 + speeds.length) % speeds.length;
    } else {
      nextIdx = (idx + 1) % speeds.length;
    }
    this.setPlaybackSpeed(speeds[nextIdx]);
  }

  public setPlaybackSpeed(rate: number): void {
    this.currentPlaybackSpeed = rate;
    if (this.videoElement) {
      this.videoElement.playbackRate = rate;
    }
    const formatted = formatSpeedLabel(rate);
    if (this.speedLabel) {
      this.speedLabel.textContent = formatted;
    }
    if (this.btnSpeed) {
      const speedAria = t('transcribe.companionSpeedAria') || 'Playback speed';
      const cycleHint = t('transcribe.companionSpeedCycleHint') || 'Left-click: next, Right-click: prev';
      this.btnSpeed.title = `${speedAria}: ${formatted} (${cycleHint})`;
      this.btnSpeed.setAttribute('aria-label', `${speedAria}: ${formatted}`);
    }
  }

  private isFullscreen(): boolean {
    return this.isPlayerFullscreen || !!document.fullscreenElement;
  }

  private toggleFullscreen() {
    if (!this.canInteractWithVideo()) return;
    const container = document.getElementById('hardsub-player-container');
    if (!container) return;

    if (!this.isFullscreen()) {
      this.isPlayerFullscreen = true;
      container.classList.add('player-fullscreen');
      document.body?.classList.add('hardsub-fullscreen-active');

      try {
        const tauri = (window as any).__TAURI__;
        if (tauri && tauri.window && tauri.window.getCurrentWindow) {
          void tauri.window.getCurrentWindow().setFullscreen(true).catch((err: unknown) => {
            console.warn('Tauri window setFullscreen failed:', err);
          });
        }
      } catch (err) {
        console.warn('Tauri window setFullscreen error:', err);
      }

      this.onFullscreenStateChanged(true);
    } else {
      this.exitPreviewFullscreen();
    }
  }

  private onFullscreenStateChanged(isFs: boolean): void {
    if (this.videoIconFsEnter) this.videoIconFsEnter.style.display = isFs ? 'none' : 'block';
    if (this.videoIconFsExit) this.videoIconFsExit.style.display = isFs ? 'block' : 'none';
    if (this.videoFullscreenBtn) {
      const fsKey = isFs ? 'hardsub.exitFullscreen' : 'hardsub.toggleFullscreen';
      const fsTitle = t(fsKey);
      this.videoFullscreenBtn.title = fsTitle;
      this.videoFullscreenBtn.setAttribute?.('aria-label', fsTitle);
      this.videoFullscreenBtn.setAttribute?.('data-i18n-title', fsKey);
      this.videoFullscreenBtn.setAttribute?.('data-i18n-aria', fsKey);
    }
    this.renderPlayerPhase();
    this.updateVideoPreviewOverlayBounds(false);
    setTimeout(() => {
      if (!this.disposed) this.updateVideoPreviewOverlayBounds(true);
    }, 50);
    setTimeout(() => {
      if (!this.disposed) this.updateVideoPreviewOverlayBounds(true);
    }, 150);
  }

  private showVolumeHUD(volume: number, muted: boolean) {
    if (!this.volumeHud) return;

    if (this.hudTimeout) {
      clearTimeout(this.hudTimeout);
      this.hudTimeout = null;
    }

    const pct = Math.round(volume * 100);
    if (this.hudVolText) {
      this.hudVolText.textContent = `${pct}%`;
    }

    // Toggle icons
    if (muted || volume === 0) {
      if (this.hudVolUp) this.hudVolUp.style.display = 'none';
      if (this.hudVolLow) this.hudVolLow.style.display = 'none';
      if (this.hudVolMute) this.hudVolMute.style.display = 'block';
    } else if (volume <= 0.5) {
      if (this.hudVolUp) this.hudVolUp.style.display = 'none';
      if (this.hudVolLow) this.hudVolLow.style.display = 'block';
      if (this.hudVolMute) this.hudVolMute.style.display = 'none';
    } else {
      if (this.hudVolUp) this.hudVolUp.style.display = 'block';
      if (this.hudVolLow) this.hudVolLow.style.display = 'none';
      if (this.hudVolMute) this.hudVolMute.style.display = 'none';
    }

    // Show HUD
    this.volumeHud.style.display = 'flex';
    // Force reflow to ensure the transition is animated
    this.volumeHud.offsetHeight;
    this.volumeHud.style.opacity = '1';
    this.volumeHud.style.transform = 'translateY(0)';

    // Schedule hide
    this.hudTimeout = setTimeout(() => {
      if (this.volumeHud) {
        this.volumeHud.style.opacity = '0';
        this.volumeHud.style.transform = 'translateY(-10px)';
        // Wait for CSS transition to complete (250ms) before hiding
        this.hudTimeout = setTimeout(() => {
          if (this.volumeHud && this.volumeHud.style.opacity === '0') {
            this.volumeHud.style.display = 'none';
          }
        }, 250);
      }
    }, 1500);
  }

  public toggleMediaAccordion(forceOpen?: boolean) {
    if (!this.mediaStepEl) return;
    const shouldOpen = forceOpen !== undefined ? forceOpen : !this.mediaStepEl.classList.contains('active');
    if (shouldOpen) {
      this.mediaStepEl.classList.add('active');
    } else {
      this.mediaStepEl.classList.remove('active');
    }
    this.updateVideoPreviewOverlayBounds();
  }

  private updateMediaAccordionSummary() {
    if (!this.mediaStepEl) return;
    const hasVideo = !!this.state.videoPath;
    const hasSub = !!this.state.subtitlePath;

    if (hasVideo) {
      this.mediaStepEl.classList.add('completed');
      if (this.mediaStepIcon) {
        this.mediaStepIcon.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" style="width:14px;height:14px;color:var(--color-green);"><path d="M20 6 9 17l-5-5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
      }
    } else {
      this.mediaStepEl.classList.remove('completed');
      if (this.mediaStepIcon) {
        this.mediaStepIcon.textContent = '1';
      }
    }

    if (this.mediaSummaryBadge) {
      if (hasVideo) {
        const lastSlash = Math.max(this.state.videoPath.lastIndexOf('/'), this.state.videoPath.lastIndexOf('\\'));
        const vName = lastSlash >= 0 ? this.state.videoPath.substring(lastSlash + 1) : this.state.videoPath;
        // A name and a count, and each reads its own way: the badge is built from one
        // isolate per token instead of one line of mixed directions, which is what used
        // to hand the count's digits to the name beside them and print the extension on
        // the far side of the badge. The count comes from the interface's own keys — the
        // same two the cue list under the card uses, so a subtitle file that parsed to no
        // cues reads "0 Cues" in Persian rather than an English "Sub Loaded".
        const subCount = this.subtitleCues.length > 0
          ? ` • ${t('hardsub.cuesCount', { count: formatLocalizedNumber(this.subtitleCues.length, getLanguage(), 0) })}`
          : (hasSub ? ` • ${t('hardsub.cuesCountZero')}` : '');
        this.mediaSummaryBadge.innerHTML = '';
        const checkSpan = document.createElement('span');
        checkSpan.textContent = '✓';
        checkSpan.style.flexShrink = '0';

        const nameSpan = document.createElement('span');
        nameSpan.textContent = vName;
        nameSpan.className = 'hardsub-summary-name';
        nameSpan.style.overflow = 'hidden';
        nameSpan.style.textOverflow = 'ellipsis';
        nameSpan.style.whiteSpace = 'nowrap';
        nameSpan.style.minWidth = '0';
        nameSpan.style.flex = '1 1 auto';
        applyContentDirection(nameSpan, vName);

        this.mediaSummaryBadge.appendChild(checkSpan);
        this.mediaSummaryBadge.appendChild(nameSpan);

        if (subCount) {
          const countSpan = document.createElement('span');
          countSpan.textContent = subCount;
          countSpan.style.flexShrink = '0';
          countSpan.style.whiteSpace = 'nowrap';
          this.mediaSummaryBadge.appendChild(countSpan);
        }

        this.mediaSummaryBadge.title = `Video: ${isolateLtr(this.state.videoPath)}${hasSub ? `\nSubtitle: ${isolateLtr(this.state.subtitlePath)}` : ''}`;
        this.mediaSummaryBadge.style.display = 'inline-flex';
      } else {
        this.mediaSummaryBadge.innerHTML = '';
        this.mediaSummaryBadge.style.display = 'none';
      }
    }
  }

  private updateVideoDropzoneUI(videoPath: string) {
    if (!videoPath) {
      if (this.lblVideoName) {
        this.lblVideoName.textContent = t('hardsub.noVideoLoaded');
        clearContentDirection(this.lblVideoName);
      }
      if (this.lblVideoPath) this.lblVideoPath.textContent = t('hardsub.dropVideoPrompt');
      if (this.videoDropZone?.dataset) delete this.videoDropZone.dataset.filePath;
      this.videoDropZone?.classList.remove('has-file');
      if (this.btnClearVideo) this.btnClearVideo.style.display = 'none';
      this.updateMediaAccordionSummary();
      this.updateResetAllButtonVisibility();
      return;
    }

    const lastSlash = Math.max(videoPath.lastIndexOf('/'), videoPath.lastIndexOf('\\'));
    const fileName = lastSlash >= 0 ? videoPath.substring(lastSlash + 1) : videoPath;

    // A name is the user's own text and reads in its own direction: `01 - intro.mkv`
    // keeps its number in front in a Persian interface instead of coming out as
    // `intro.mkv - 01`, and `[Group] Show - 01.mkv` keeps its tag where it was written.
    if (this.lblVideoName) {
      this.lblVideoName.textContent = `✓ ${fileName}`;
      applyContentDirection(this.lblVideoName, fileName);
    }
    if (this.lblVideoPath) this.lblVideoPath.textContent = videoPath;
    if (this.videoDropZone?.dataset) this.videoDropZone.dataset.filePath = videoPath;
    this.videoDropZone?.classList.add('has-file');
    if (this.btnClearVideo) this.btnClearVideo.style.display = 'inline-flex';
    this.updateMediaAccordionSummary();
    this.updateResetAllButtonVisibility();
  }

  private updateSubDropzoneUI(subPath: string, cueCount?: number) {
    if (!subPath) {
      if (this.lblSubName) {
        this.lblSubName.textContent = t('hardsub.noSubLoaded');
        clearContentDirection(this.lblSubName);
      }
      if (this.lblSubPath) this.lblSubPath.textContent = t('hardsub.dropSubPrompt');
      if (this.subDropZone?.dataset) delete this.subDropZone.dataset.filePath;
      this.subDropZone?.classList.remove('has-file');
      if (this.btnClearSub) this.btnClearSub.style.display = 'none';
      this.updateMediaAccordionSummary();
      this.updateResetAllButtonVisibility();
      return;
    }

    const lastSlash = Math.max(subPath.lastIndexOf('/'), subPath.lastIndexOf('\\'));
    const fileName = lastSlash >= 0 ? subPath.substring(lastSlash + 1) : subPath;
    // The count is a token of its own and the name is another, so each is isolated in
    // the direction it reads in and the parentheses between them stay the interface's.
    const countStr = typeof cueCount === 'number'
      ? ` (${isolateDirection(t('hardsub.cuesCount', { count: formatLocalizedNumber(cueCount, getLanguage(), 0) }))})`
      : '';

    if (this.lblSubName) {
      this.lblSubName.textContent = `✓ ${fileName}${countStr}`;
      applyContentDirection(this.lblSubName, fileName);
    }
    if (this.lblSubPath) this.lblSubPath.textContent = subPath;
    if (this.subDropZone?.dataset) this.subDropZone.dataset.filePath = subPath;
    this.subDropZone?.classList.add('has-file');
    if (this.btnClearSub) this.btnClearSub.style.display = 'inline-flex';
    this.updateMediaAccordionSummary();
    this.updateResetAllButtonVisibility();
  }

  private selectVideoSource(videoPath: string, explicitSubProvided = false): void {
    if (this.disposed || this.isEncoding) return;
    this.state.videoPath = videoPath;
    this.clearExportOutcomeUI();
    if (this.videoPathInput) this.videoPathInput.value = videoPath;
    this.updateVideoDropzoneUI(videoPath);
    this.autoSuggestSubtitleAndOutput(videoPath, explicitSubProvided);
    this.updateFfmpegCommandPreview();
    void this.loadVideoMedia(videoPath);
  }

  private isCurrentVideoLoad(generation: number, videoPath: string): boolean {
    return !this.disposed && generation === this.videoLoadGeneration && videoPath === this.state.videoPath;
  }

  private clearLoadingTimeout(): void {
    if (this.loadingTimeout !== null) clearTimeout(this.loadingTimeout);
    this.loadingTimeout = null;
  }

  private resetLoadingTimeout(generation: number, candidateId: string, durationMs = 45_000): void {
    this.clearLoadingTimeout();
    this.loadingTimeout = setTimeout(() => {
      if (generation === this.videoLoadGeneration && this.candidateId === candidateId && this.phase === 'loading') {
        if (this.previewCandidateStage === 'direct') {
          void this.advancePreview(generation, candidateId);
        } else {
          this.failPlayback('timeout');
        }
      }
    }, durationMs);
  }

  private exitPreviewFullscreen(): void {
    const container = document.getElementById('hardsub-player-container');
    const wasFs = this.isFullscreen();
    if (!wasFs && (!container || !container.classList.contains('player-fullscreen'))) return;

    this.isPlayerFullscreen = false;
    if (container) {
      container.classList.remove('player-fullscreen');
      container.style.cursor = '';
    }
    document.body?.classList.remove('hardsub-fullscreen-active');

    try {
      const tauri = (window as any).__TAURI__;
      if (tauri && tauri.window && tauri.window.getCurrentWindow) {
        void tauri.window.getCurrentWindow().setFullscreen(false).catch((err: unknown) => {
          console.warn('Tauri window restore setFullscreen failed:', err);
        });
      }
    } catch (err) {
      console.warn('Tauri window restore setFullscreen error:', err);
    }

    if (document.fullscreenElement) {
      try {
        void document.exitFullscreen().catch(() => {});
      } catch (_) {}
    }

    this.onFullscreenStateChanged(false);
  }

  private async releasePreview(): Promise<void> {
    const requestId = this.previewRequestId;
    this.previewRequestId = null;
    this.previewUnlisten?.();
    this.previewUnlisten = null;
    if (requestId !== null) await invoke('release_hardsub_preview', { requestId }).catch(() => {});
  }

  private cancelPreview(): void {
    if (this.phase !== 'loading' && this.phase !== 'preparing') return;
    ++this.videoLoadGeneration;
    this.resetVideoSource();
    void this.releasePreview();
    this.phase = 'cancelled';
    this.previewProgress = null;
    this.previewError = null;
    this.exitPreviewFullscreen();
    this.syncPlayPauseUI();
    this.previewRetryBtn?.focus();
  }

  private failPreview(error: unknown): void {
    const structured = error && typeof error === 'object' && 'code' in error && 'detail' in error ? error as PreviewError : null;
    // Diagnostics are bounded plain text. Never expose a media capability URL.
    this.previewError = {
      code: structured?.code ?? 'source_invalid',
      detail: String(structured?.detail ?? '').replace(/https?:\/\/[^\s<>"']+/gi, '[URL]').slice(0, 4096),
    };
    this.playbackError = null;
    this.clearLoadingTimeout();
    this.resetVideoSource();
    this.phase = structured?.code === 'cancelled' ? 'cancelled' : 'error';
    this.previewProgress = null;
    this.exitPreviewFullscreen();
    void this.releasePreview();
    this.syncPlayPauseUI();
  }

  private async loadVideoMedia(videoPath: string): Promise<void> {
    const generation = ++this.videoLoadGeneration;
    this.resetVideoSource();
    const released = this.releasePreview();
    this.activeSeekPrecise = true;
    this.attemptedCandidates.clear();
    this.sourceInfo = null;
    this.directSourceGeometry = null;
    this.previewCandidateStage = null;
    this.previewStage = null;
    this.previewProgress = null;
    this.previewError = null;
    if (this.disposed || !videoPath || !this.videoElement) return;
    const requestId = ++this.previewRequestCounter;
    this.previewRequestId = requestId;
    this.phase = 'loading';
    this.playbackError = null;
    this.syncPlayPauseUI();
    const current = () => this.isCurrentVideoLoad(generation, videoPath) && this.previewRequestId === requestId;
    try {
      await released;
      if (!current()) return;
      const unlisten = await listen<PreviewProgress>('hardsub-preview-progress', ({ payload }) => {
        if (!current() || payload.requestId !== requestId || this.phase !== 'preparing') return;
        this.previewStage = payload.stage;
        this.previewProgress = typeof payload.progress === 'number' && Number.isFinite(payload.progress) ? Math.min(0.99, Math.max(0, payload.progress)) : null;
        this.renderPlayerPhase();
      });
      if (!current()) { unlisten?.(); return; }
      this.previewUnlisten = unlisten ?? null;
      const candidate = await invoke<PreviewCandidate>('begin_hardsub_preview', { requestId, sourcePath: videoPath });
      if (!current()) {
        await invoke('release_hardsub_preview', { requestId }).catch(() => {});
        return;
      }
      this.attemptPreviewCandidate(candidate, generation);
      // Native playback remains usable when tools are absent. Metadata belongs
      // to the original, never the temporary candidate's scaled dimensions.
      void invoke<SourceInfo>('probe_hardsub_source', { sourcePath: videoPath }).then(source => {
        if (!current()) return;
        this.sourceInfo = source;
        this.updateVideoPreviewOverlayBounds();
        this.updateFfmpegCommandPreview();
      }).catch(() => {});
    } catch (error) {
      if (current()) this.failPreview(error);
    }
  }

  private attemptPreviewCandidate(candidate: PreviewCandidate, generation: number): void {
    const video = this.videoElement;
    if (!video || generation !== this.videoLoadGeneration || candidate.requestId !== this.previewRequestId) return;
    if (this.attemptedCandidates.has(candidate.candidateId)) {
      this.failPreview({ code: 'no_compatible_preview', detail: '' });
      return;
    }
    this.attemptedCandidates.add(candidate.candidateId);
    this.resetVideoSource();
    this.phase = 'loading';
    this.previewProgress = null;
    this.previewCandidateStage = candidate.stage;
    if (candidate.source) this.sourceInfo = candidate.source;
    this.candidateId = candidate.candidateId;
    this.expectedMediaUrl = candidate.url;
    this.attachMediaListeners(generation, candidate.candidateId, candidate.url);
    video.crossOrigin = 'anonymous';
    video.preload = 'auto';
    video.src = candidate.url;
    video.load();
    video.style.display = 'block';
    if (this.videoPlaceholder) this.videoPlaceholder.style.display = 'none';
    if (this.subtitleCanvas) this.subtitleCanvas.style.display = 'block';
    this.syncPlayPauseUI();
    this.updateVideoPreviewOverlayBounds();
    const timeoutMs = candidate.stage === 'direct' ? 3_000 : 45_000;
    this.resetLoadingTimeout(generation, candidate.candidateId, timeoutMs);
    this.accordionTimeout = setTimeout(() => {
      if (generation !== this.videoLoadGeneration || this.candidateId !== candidate.candidateId || !this.pageActive) return;
      this.toggleMediaAccordion(false);
    }, 250);
  }

  private async advancePreview(generation: number, candidateId: string): Promise<void> {
    const video = this.videoElement;
    const requestId = this.previewRequestId;
    if (!video || requestId === null || generation !== this.videoLoadGeneration || candidateId !== this.candidateId || (this.phase !== 'loading' && this.phase !== 'ready')) return;
    // Invalidate media listeners synchronously, before invoking conversion, so
    // duplicate decode errors and aborts cannot advance the same candidate twice.
    this.phase = 'preparing';
    this.resetVideoSource();
    this.previewStage = 'probing';
    this.previewProgress = null;
    this.playbackError = null;
    this.exitPreviewFullscreen();
    this.syncPlayPauseUI();
    try {
      const candidate = await invoke<PreviewCandidate>('advance_hardsub_preview', {
        requestId, candidateId,
        mp4Supported: video.canPlayType('video/mp4; codecs="avc1.42E01E, mp4a.40.2"') !== '',
        webmSupported: video.canPlayType('video/webm; codecs="vp9, opus"') !== '',
      });
      if (this.disposed || generation !== this.videoLoadGeneration || requestId !== this.previewRequestId) {
        await invoke('release_hardsub_preview', { requestId }).catch(() => {});
        return;
      }
      this.attemptPreviewCandidate(candidate, generation);
    } catch (error) {
      if (!this.disposed && generation === this.videoLoadGeneration && requestId === this.previewRequestId) this.failPreview(error);
    }
  }

  private loadSubtitleFile(subPath: string, allowDuringEncode = false): Promise<void> {
    if (!subPath || this.disposed || (!allowDuringEncode && this.isEncoding)) {
      return Promise.resolve();
    }
    const run = this.performLoadSubtitleFile(subPath, allowDuringEncode);
    const entry = { path: subPath, promise: run };
    this.pendingSubtitleLoad = entry;
    return run.finally(() => {
      if (this.pendingSubtitleLoad === entry) {
        this.pendingSubtitleLoad = null;
      }
    });
  }

  private resetSearchFilter(): void {
    if (this.searchDebounceTimer !== null) {
      clearTimeout(this.searchDebounceTimer);
      this.searchDebounceTimer = null;
    }
    this.searchFilterQuery = '';
    if (this.btnClearSearch) {
      this.btnClearSearch.style.display = 'none';
    }
    if (this.searchInput) {
      this.searchInput.value = '';
      clearContentDirection(this.searchInput);
    }
  }

  private async performLoadSubtitleFile(subPath: string, allowDuringEncode: boolean): Promise<void> {
    if (!subPath || this.disposed || (!allowDuringEncode && this.isEncoding)) return;
    this.isCompanionSubtitle = false;
    const serial = ++this.subtitleSerial;
    try {
      const content = await invoke<string>('read_text_file_content', { filePath: subPath });
      if (this.disposed || (!allowDuringEncode && this.isEncoding) || serial !== this.subtitleSerial || this.state.subtitlePath !== subPath) return;
      const lastDot = subPath.lastIndexOf('.');
      const ext = lastDot > 0 ? subPath.substring(lastDot + 1).toLowerCase() : 'srt';
      const parsedCues = parseSubtitleContent(content, ext);
      const allText = parsedCues.map((c) => c.text).join(' ');
      const switchedFont = this.shouldAutoSwitchToArabicFont(allText);
      const targetFont = switchedFont
        ? 'Vazirmatn'
        : resolveEffectiveFont(this.state.fontName, allText, this.hasCustomFontSelection);
      await this.refreshFontRenderScale(targetFont);
      if (this.disposed || (!allowDuringEncode && this.isEncoding) || serial !== this.subtitleSerial || this.state.subtitlePath !== subPath) {
        return;
      }
      this.subtitleCues = parsedCues;
      if (switchedFont) {
        this.state.fontName = 'Vazirmatn';
        this.syncFontSelectUI();
      }
      this.maxCueDuration = this.subtitleCues.reduce((max, c) => Math.max(max, c.endMs - c.startMs), 0);
      this.isSubtitlesModified = false;
      this._lastRenderKey = '';
      if (!allowDuringEncode) {
        this.resetSearchFilter();
        this.clearExportOutcomeUI();
      }
      this.updateSubDropzoneUI(subPath, this.subtitleCues.length);
      this.renderSubtitleCards();
      this.updateFfmpegCommandPreview();
      this.updateVideoPreviewOverlayBounds();
      if (this.videoElement) {
        this.syncActiveSubtitleWithTime(this.videoElement.currentTime * 1000);
      }
      this.updateLivePreview();
    } catch (e) {
      console.warn('Failed to read subtitle file content:', e);
      if (!this.disposed && serial === this.subtitleSerial && this.state.subtitlePath === subPath) {
        if (!allowDuringEncode) {
          const notifyFn = (window as any).showNotification;
          if (typeof notifyFn === 'function') {
            notifyFn(t('hardsub.failedLoadSub'), 'error');
          }
        }
        this.clearSubtitleState();
      }
    }
  }

  private formatCueDurationBadge(cue: SubtitleCue): string {
    if (!cue || !Number.isFinite(cue.startMs) || !Number.isFinite(cue.endMs) || cue.endMs <= cue.startMs) return '';
    const durSec = Math.round((cue.endMs - cue.startMs) / 1000);
    if (durSec <= 0) return '';
    const localizedSec = formatLocalizedNumber(durSec, getLanguage(), 0);
    const label = t('transcribe.durationSeconds', { seconds: localizedSec });
    return !label || label === 'transcribe.durationSeconds' ? `${localizedSec}s` : label;
  }

  private getJumpButtonState(): { canJump: boolean; jumpTitle: string } {
    const canJump = this.canSeek() && !this.isEncoding;
    let jumpTitle: string;
    if (canJump) {
      jumpTitle = t('hardsub.cuePlayTooltip');
    } else if (this.isEncoding) {
      jumpTitle = t('hardsub.exportingVideo');
    } else if (!this.state.videoPath || this.phase === 'idle') {
      jumpTitle = t('hardsub.selectVideoFirst');
    } else if (this.phase === 'loading' || this.phase === 'preparing') {
      jumpTitle = t('hardsub.previewLoading');
    } else if (this.phase === 'cancelled') {
      jumpTitle = t('hardsub.previewCancelled');
    } else {
      jumpTitle = t('hardsub.previewUnavailable');
    }
    return { canJump, jumpTitle };
  }

  private getNormalizedCueEntry(cue: SubtitleCue) {
    let cached = this.cueNormCache.get(cue);
    if (!cached) {
      const text = normalizeSearchText(cue.text);
      const cueNum = normalizeSearchText(`#${cue.id}`);
      const rawTime = cue.startTimeStr
        ? (cue.endTimeStr ? `${cue.startTimeStr} → ${cue.endTimeStr}` : cue.startTimeStr)
        : '';
      const timeText = normalizeSearchText(rawTime);
      cached = {
        text,
        textNoSpace: text.replace(/\s+/g, ''),
        cueNum,
        timeText,
        timeTextNoSpace: timeText.replace(/\s+/g, ''),
      };
      this.cueNormCache.set(cue, cached);
    }
    return cached;
  }

  private populateLocalizedLinesNotice(container: HTMLElement, text: string): void {
    if (typeof document.createTextNode !== 'function') {
      container.textContent = text.replace(/<br\s*\/?>/gi, ' ');
      return;
    }
    container.textContent = '';
    const parts = text.split(/<br\s*\/?>/i);
    parts.forEach((part, idx) => {
      if (idx > 0) {
        container.appendChild(document.createElement('br'));
      }
      container.appendChild(document.createTextNode(part));
    });
  }

  private syncCueEditorControlsState(): void {
    const { canJump, jumpTitle } = this.getJumpButtonState();

    this.tabViewEditor?.classList?.toggle?.('is-encoding', this.isEncoding);
    const container = this.subtitleListContainer;
    container?.classList?.toggle?.('is-encoding', this.isEncoding);
    if (!container || typeof container.querySelectorAll !== 'function') return;

    container.querySelectorAll<HTMLButtonElement>('.jump-cue-btn').forEach((btn) => {
      btn.disabled = !canJump;
      btn.title = jumpTitle;
    });
    container.querySelectorAll<HTMLTextAreaElement>('textarea.subtitle-cue-textarea').forEach((ta) => {
      ta.disabled = this.isEncoding;
    });
  }

  private renderSubtitleCards() {
    if (!this.subtitleListContainer) return;

    if (this.subtitleCues.length === 0) {
      this.subtitleListContainer.innerHTML = '';
      if (!this.emptyCueNotice) {
        this.emptyCueNotice = document.createElement('div');
        this.emptyCueNotice.id = 'hardsub-empty-cue-notice';
        this.emptyCueNotice.className = 'hardsub-empty-state';
        this.emptyCueNotice.innerHTML =
          '<svg class="hardsub-empty-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><line x1="7" y1="9" x2="17" y2="9"/><line x1="7" y1="13" x2="13" y2="13"/></svg>';
        const noticeSpan = document.createElement('span');
        noticeSpan.className = 'hardsub-empty-text';
        noticeSpan.setAttribute('data-i18n-html', 'hardsub.noSubLoadedNotice');
        this.populateLocalizedLinesNotice(noticeSpan, t('hardsub.noSubLoadedNotice'));
        this.emptyCueNotice.appendChild(noticeSpan);
      } else {
        this.emptyCueNotice.className = 'hardsub-empty-state';
        const textSpan = this.emptyCueNotice.querySelector('span');
        if (textSpan) {
          this.populateLocalizedLinesNotice(textSpan as HTMLElement, t('hardsub.noSubLoadedNotice'));
        }
      }
      this.emptyCueNotice.style.display = 'flex';
      this.subtitleListContainer.appendChild(this.emptyCueNotice);
      if (this.subtitleCountBadge) {
        this.subtitleCountBadge.setAttribute?.('data-i18n', 'hardsub.cuesCountZero');
        this.subtitleCountBadge.textContent = t('hardsub.cuesCountZero');
        this.subtitleCountBadge.removeAttribute?.('data-filtered');
      }
      return;
    }

    if (this.emptyCueNotice && this.emptyCueNotice.parentNode === this.subtitleListContainer) {
      this.emptyCueNotice.remove();
    }

    const normQuery = normalizeSearchText(this.searchFilterQuery);
    const queryNoSpace = normQuery.replace(/\s+/g, '');
    const isCueIdQuery = normQuery.startsWith('#') && normQuery.length >= 2;
    const isTimeQuery = normQuery.includes(':') && normQuery.length >= 2;
    const filtered = this.subtitleCues.filter((cue) => {
      if (!normQuery) return true;
      const entry = this.getNormalizedCueEntry(cue);
      if (entry.text.includes(normQuery)) return true;
      if (queryNoSpace.length >= 2 && entry.textNoSpace.includes(queryNoSpace)) return true;
      if (isCueIdQuery && entry.cueNum.includes(normQuery)) return true;
      if (isTimeQuery) {
        if (entry.timeText.includes(normQuery)) return true;
        if (queryNoSpace.length >= 2 && entry.timeTextNoSpace.includes(queryNoSpace)) return true;
      }
      return false;
    });

    if (this.subtitleCountBadge) {
      const lang = getLanguage();
      this.subtitleCountBadge.removeAttribute?.('data-i18n');
      if (normQuery) {
        this.subtitleCountBadge.textContent = `${formatLocalizedNumber(filtered.length, lang, 0)} / ${formatLocalizedNumber(this.subtitleCues.length, lang, 0)}`;
        this.subtitleCountBadge.setAttribute?.('data-filtered', 'true');
      } else {
        const countStr = formatLocalizedNumber(filtered.length, lang, 0);
        this.subtitleCountBadge.textContent = t('hardsub.cuesCount', { count: countStr });
        this.subtitleCountBadge.removeAttribute?.('data-filtered');
      }
    }

    this.subtitleListContainer.innerHTML = '';

    if (filtered.length === 0) {
      const noMatchNotice = document.createElement('div');
      noMatchNotice.className = 'hardsub-empty-search-notice';
      noMatchNotice.setAttribute('role', 'status');
      noMatchNotice.setAttribute('aria-live', 'polite');
      noMatchNotice.innerHTML =
        '<svg class="hardsub-empty-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>';
      const noticeText = document.createElement('span');
      noticeText.className = 'hardsub-empty-text';
      noticeText.textContent = t('hardsub.noMatchingCues');
      noMatchNotice.appendChild(noticeText);
      this.subtitleListContainer.appendChild(noMatchNotice);
      return;
    }

    const { canJump, jumpTitle } = this.getJumpButtonState();

    const frag = document.createDocumentFragment();

    filtered.forEach((cue) => {
      const card = document.createElement('div');
      card.className = this.activeCueId === cue.id ? 'subtitle-cue-card active' : 'subtitle-cue-card';
      card.id = `subtitle-cue-${cue.id}`;
      card.dataset.cueId = String(cue.id);

      const header = document.createElement('div');
      header.className = 'subtitle-cue-header';

      const metaGroup = document.createElement('div');
      metaGroup.className = 'subtitle-cue-meta';

      const numSpan = document.createElement('span');
      numSpan.className = 'subtitle-cue-num';
      numSpan.textContent = `#${cue.id}`;
      metaGroup.appendChild(numSpan);

      const durLabel = this.formatCueDurationBadge(cue);
      if (durLabel) {
        const durSpan = document.createElement('span');
        durSpan.className = 'subtitle-cue-dur';
        durSpan.textContent = durLabel;
        metaGroup.appendChild(durSpan);
      }

      const activeBadge = document.createElement('span');
      activeBadge.className = 'subtitle-cue-active-badge';
      activeBadge.textContent = t('hardsub.cueActive');
      metaGroup.appendChild(activeBadge);

      const actionsGroup = document.createElement('div');
      actionsGroup.className = 'subtitle-cue-actions';

      if (cue.startTimeStr) {
        const timeSpan = document.createElement('span');
        timeSpan.className = 'subtitle-cue-time';
        timeSpan.setAttribute('dir', 'ltr');
        timeSpan.innerHTML =
          '<svg class="subtitle-cue-time-icon" viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>';
        const timeTextEl = document.createElement('span');
        timeTextEl.textContent = cue.endTimeStr ? `${cue.startTimeStr} → ${cue.endTimeStr}` : cue.startTimeStr;
        timeSpan.appendChild(timeTextEl);
        actionsGroup.appendChild(timeSpan);
      }

      const jumpBtn = document.createElement('button');
      jumpBtn.type = 'button';
      jumpBtn.className = 'btn-cue-play jump-cue-btn';
      jumpBtn.disabled = !canJump;
      jumpBtn.title = jumpTitle;
      jumpBtn.setAttribute('aria-label', `${t('hardsub.cuePlay')} #${cue.id}`);
      jumpBtn.innerHTML =
        '<svg viewBox="0 0 24 24" width="11" height="11" fill="currentColor" aria-hidden="true"><polygon points="6 3 20 12 6 21 6 3"/></svg>';

      actionsGroup.appendChild(jumpBtn);

      header.appendChild(metaGroup);
      header.appendChild(actionsGroup);

      const cueField = document.createElement('textarea');
      cueField.className = 'subtitle-cue-textarea';
      cueField.rows = 1;
      cueField.disabled = this.isEncoding;
      cueField.dataset.cueId = String(cue.id);
      cueField.setAttribute('aria-label', t('hardsub.cueAriaLabel', { id: cue.id }));
      cueField.value = cue.text;
      applyTextDirection(cueField);

      card.appendChild(header);
      card.appendChild(cueField);

      frag.appendChild(card);
    });

    this.subtitleListContainer.appendChild(frag);
    this.resizeAllCueTextareas();
    requestAnimationFrame(() => {
      if (!this.disposed && this.subtitleListContainer) {
        this.resizeAllCueTextareas();
      }
    });
  }

  public resizeAllCueTextareas(): void {
    if (!this.subtitleListContainer) return;
    const cueFields = Array.from(
      this.subtitleListContainer.querySelectorAll<HTMLTextAreaElement>('textarea.subtitle-cue-textarea')
    );
    if (cueFields.length === 0) return;

    const prevScrollTop = this.subtitleListContainer.scrollTop ?? 0;

    // Batch resets -> measurements -> writes to prevent per-cue forced synchronous layout thrashing
    for (const cf of cueFields) {
      cf.style.height = 'auto';
    }
    const targetHeights = cueFields.map((cf) => {
      const border = (cf.offsetHeight || 0) - (cf.clientHeight || 0);
      const scrollHeight = cf.scrollHeight;
      return scrollHeight > 0 ? Math.max(24, scrollHeight + Math.max(0, border)) : 0;
    });
    cueFields.forEach((cf, idx) => {
      if (targetHeights[idx] > 0) {
        cf.style.height = `${targetHeights[idx]}px`;
      }
    });

    if (prevScrollTop > 0 && this.subtitleListContainer.scrollTop !== prevScrollTop) {
      this.subtitleListContainer.scrollTop = prevScrollTop;
    }
  }

  private autoResizeCueTextarea(textarea: HTMLTextAreaElement): void {
    textarea.style.height = 'auto';
    const border = (textarea.offsetHeight || 0) - (textarea.clientHeight || 0);
    const scrollHeight = textarea.scrollHeight;
    if (scrollHeight > 0) {
      const targetHeight = Math.max(24, scrollHeight + Math.max(0, border));
      textarea.style.height = `${targetHeight}px`;
    }
  }

  private syncActiveSubtitleWithTime(curMs: number) {
    if (this.targetClickedCueId !== null) {
      const clickedCue = this.subtitleCues.find((c) => c.id === this.targetClickedCueId);
      if (clickedCue) {
        if (this.activeCueId !== clickedCue.id) {
          this.activeCueId = clickedCue.id;
          this.highlightActiveCard(clickedCue.id);
        }
        if (this.currentSubtitleText !== clickedCue.text) {
          this.currentSubtitleText = clickedCue.text;
          this.renderSubtitleOnCanvas();
        }
        return;
      }
    }

    const activeCue = findCueAtTimeBinary(this.subtitleCues, curMs, this.maxCueDuration);

    if (activeCue) {
      if (this.activeCueId !== activeCue.id) {
        this.activeCueId = activeCue.id;
        this.highlightActiveCard(activeCue.id);
      }
      if (this.currentSubtitleText !== activeCue.text) {
        this.currentSubtitleText = activeCue.text;
        this.renderSubtitleOnCanvas();
      }
    } else {
      if (this.activeCueId !== null) {
        this.activeCueId = null;
        this.highlightActiveCard(null);
      }
      if (this.currentSubtitleText !== '') {
        this.currentSubtitleText = '';
        this.renderSubtitleOnCanvas();
      }
    }
  }

  private updateSliderBackground(slider: HTMLInputElement) {
    const min = parseFloat(slider.min) || 0;
    const max = parseFloat(slider.max) || 100;
    const val = parseFloat(slider.value) || 0;
    const pct = ((val - min) / (max - min)) * 100;
    slider.style.background = `linear-gradient(to right, var(--color-royal-blue) 0%, var(--color-royal-blue) ${pct}%, rgba(255, 255, 255, 0.1) ${pct}%, rgba(255, 255, 255, 0.1) 100%)`;
  }

  private highlightActiveCard(cueId: number | null, shouldScroll = true) {
    document.querySelectorAll('.subtitle-cue-card').forEach((el) => {
      el.classList.remove('active');
    });

    if (cueId !== null) {
      const activeEl = document.getElementById(`subtitle-cue-${cueId}`);
      if (activeEl) {
        activeEl.classList.add('active');
        if (shouldScroll && !this.isUserSeeking) {
          activeEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
      }
    }
  }

  public prefillFilePaths(videoPath: string, subPath: string) {
    if (this.disposed || this.isEncoding) return;
    if (subPath) {
      if (this.subtitlePathInput) this.subtitlePathInput.value = subPath;
      this.state.subtitlePath = subPath;
      this.loadSubtitleFile(subPath);
    }
    if (videoPath) {
      this.selectVideoSource(videoPath, !!subPath);
    } else if (subPath && !this.state.videoPath) {
      const notifyFn = (window as any).showNotification;
      if (typeof notifyFn === 'function') {
        notifyFn(t('hardsub.subLoadedSelectVideo'), 'info');
      }
      const videoZone = document.getElementById('hardsub-video-drop-zone');
      if (videoZone) {
        videoZone.classList.add('pulse-attention');
        setTimeout(() => videoZone.classList.remove('pulse-attention'), 3500);
      }
    }
  }

  private updateComputedOutputPath() {
    if (!this.state.videoPath) return;
    const originalVideoPath = this.state.videoPath;
    const lastSlash = Math.max(originalVideoPath.lastIndexOf('/'), originalVideoPath.lastIndexOf('\\'));
    const fileNameWithExt = lastSlash >= 0 ? originalVideoPath.substring(lastSlash + 1) : originalVideoPath;
    const lastDot = fileNameWithExt.lastIndexOf('.');
    const stem = lastDot > 0 ? fileNameWithExt.substring(0, lastDot) : fileNameWithExt;
    const format = this.state.outputFormat || 'mp4';
    const outFileName = `${stem}_hardsub.${format}`;

    if (this.state.outputDirMode === 'custom' && this.state.outputDir) {
      this.state.outputPath = joinPath(this.state.outputDir, outFileName);
    } else {
      const parentDir = getParentDir(originalVideoPath);
      this.state.outputPath = parentDir ? joinPath(parentDir, outFileName) : `${stem}_hardsub.${format}`;
    }
  }

  public setOutputDirMode(mode: 'input_dir' | 'custom') {
    if (this.isEncoding) return;
    const normalized: 'input_dir' | 'custom' = mode === 'custom' ? 'custom' : 'input_dir';
    if (this.state.outputDirMode !== normalized) {
      this.state.outputDirMode = normalized;
    }
    this.updateComputedOutputPath();
    this.updateOutputDirUI();
    this.updateFfmpegCommandPreview();
  }

  public async openCustomOutputDir() {
    if (this.isOpeningOutputDir) return;
    const dirPath = String(this.state.outputDir || '').trim();
    const notifyFn = (window as any).showNotification;
    if (!dirPath) {
      if (typeof notifyFn === 'function') notifyFn(t('toasts.noOutputDirFound'), 'info');
      return;
    }

    this.isOpeningOutputDir = true;
    try {
      try {
        await invoke('verify_directory_writable', { dirPath });
      } catch (permErr) {
        if (typeof notifyFn === 'function') notifyFn(t('toasts.outputDirNotWritable', { error: String(permErr) }), 'error');
        return;
      }
      const win = window as any;
      if (typeof win.openFileInEditor === 'function') {
        await win.openFileInEditor(dirPath);
      } else {
        await openFileInEditor(dirPath);
      }
    } catch (err: any) {
      console.error('Failed to open output directory:', err);
      const msg = (err && (err.message || err.toString())) || String(err);
      if (typeof notifyFn === 'function') notifyFn(t('toasts.openFolderError', { error: msg }), 'error');
    } finally {
      if (this.openDirCooldownTimer) {
        clearTimeout(this.openDirCooldownTimer);
        this.openDirCooldownTimer = null;
      }
      if (this.disposed) {
        this.isOpeningOutputDir = false;
      } else {
        this.openDirCooldownTimer = setTimeout(() => {
          this.openDirCooldownTimer = null;
          this.isOpeningOutputDir = false;
        }, 1000);
      }
    }
  }

  public async browseOutputDir() {
    if (this.isBrowsingOutputDir || this.isEncoding) return;
    this.isBrowsingOutputDir = true;
    if (this.btnBrowseDir) {
      this.btnBrowseDir.disabled = true;
    }
    try {
      const selected = await invoke<string | null>('select_directory');
      if (selected && !this.isEncoding) {
        try {
          await invoke('verify_directory_writable', { dirPath: selected });
        } catch (permErr) {
          const notifyFn = (window as any).showNotification;
          if (typeof notifyFn === 'function') notifyFn(t('toasts.outputDirNotWritable', { error: String(permErr) }), 'error');
          return;
        }
        this.state.outputDir = selected;
        this.state.outputDirMode = 'custom';
        this.updateComputedOutputPath();
        this.updateOutputDirUI();
        this.updateFfmpegCommandPreview();
      }
    } catch (err) {
      console.error('Failed to select directory:', err);
    } finally {
      this.isBrowsingOutputDir = false;
      if (this.btnBrowseDir) {
        this.btnBrowseDir.disabled = this.isEncoding;
      }
    }
  }

  public resetOutputDir() {
    this.state.outputDir = '';
    this.state.outputDirMode = 'input_dir';
    this.updateComputedOutputPath();
    this.updateOutputDirUI();
    this.updateFfmpegCommandPreview();
  }

  private updateOutputDirUI() {
    const isCustomMode = this.state.outputDirMode === 'custom';
    const customPath = String(this.state.outputDir || '').trim();
    const hasCustomPath = Boolean(customPath);

    if (this.outputModeInputBtn) {
      this.outputModeInputBtn.classList?.toggle?.('active', !isCustomMode);
      this.outputModeInputBtn.setAttribute?.('aria-checked', !isCustomMode ? 'true' : 'false');
      this.outputModeInputBtn.setAttribute?.('tabindex', !isCustomMode ? '0' : '-1');
    }
    if (this.outputModeCustomBtn) {
      this.outputModeCustomBtn.classList?.toggle?.('active', isCustomMode);
      this.outputModeCustomBtn.setAttribute?.('aria-checked', isCustomMode ? 'true' : 'false');
      this.outputModeCustomBtn.setAttribute?.('tabindex', isCustomMode ? '0' : '-1');
    }
    if (this.outputCustomRow) {
      this.outputCustomRow.style.display = isCustomMode ? 'block' : 'none';
    }
    if (this.btnOpenDir) {
      this.btnOpenDir.disabled = !hasCustomPath;
    }

    if (this.outputDirText) {
      if (hasCustomPath) {
        this.outputDirText.removeAttribute?.('data-i18n');
        this.outputDirText.textContent = customPath;
        this.outputDirText.title = isolateLtr(customPath);
        this.outputDirText.classList.add('has-custom-path');
      } else if (isCustomMode) {
        this.outputDirText.setAttribute?.('data-i18n', 'settings.outputDirSelectPlaceholder');
        this.outputDirText.textContent = t('settings.outputDirSelectPlaceholder') || 'Select output folder...';
        this.outputDirText.removeAttribute('title');
        this.outputDirText.classList.remove('has-custom-path');
      } else {
        this.outputDirText.setAttribute?.('data-i18n', 'hardsub.sameAsSource');
        this.outputDirText.textContent = t('hardsub.sameAsSource');
        this.outputDirText.removeAttribute('title');
        this.outputDirText.classList.remove('has-custom-path');
      }
    }
    this.updateExportScrollCue();
  }

  private scheduleExportScrollCue(): void {
    if (this.disposed || !this.tabViewExport) return;
    if (typeof requestAnimationFrame !== 'function') {
      this.updateExportScrollCue();
      return;
    }
    if (this.exportScrollEventFrame !== null) return;
    this.exportScrollEventFrame = requestAnimationFrame(() => {
      this.exportScrollEventFrame = null;
      this.updateExportScrollCue();
    });
  }

  private updateExportScrollCue(): void {
    if (this.disposed || !this.tabViewExport) return;
    const scrollEl = this.exportScrollContainer ?? document.getElementById('hardsub-export-scroll');
    if (!scrollEl || typeof scrollEl.scrollHeight !== 'number' || typeof scrollEl.clientHeight !== 'number') {
      if (this.tabViewExport.classList?.contains?.('has-scroll-below')) {
        this.tabViewExport.classList?.toggle?.('has-scroll-below', false);
      }
      return;
    }
    const hasOverflowBelow = scrollEl.scrollHeight - scrollEl.clientHeight - (scrollEl.scrollTop || 0) > 6;
    if (this.tabViewExport.classList?.contains?.('has-scroll-below') !== hasOverflowBelow) {
      this.tabViewExport.classList?.toggle?.('has-scroll-below', hasOverflowBelow);
    }
  }

  public async openOutputFolder() {
    const targetPath = this.lastExportedPath || this.state.outputPath;
    const target = targetPath || this.state.outputDir;
    if (!target) return;
    try {
      const win = window as any;
      if (typeof win.showInFolder === 'function') {
        await win.showInFolder(target);
        return;
      }
      await invoke('show_in_folder', { filePath: target });
    } catch (err) {
      try {
        const win = window as any;
        const targetFolder = getParentDir(target) || target;
        if (typeof win.openFileInEditor === 'function') {
          await win.openFileInEditor(targetFolder);
          return;
        }
        await invoke('open_file_in_editor', { filePath: targetFolder });
        return;
      } catch (fallbackErr) {
        console.error('Failed to open folder fallback:', fallbackErr);
      }
      console.error('Failed to open folder:', err);
      const notifyFn = (window as any).showNotification;
      if (typeof notifyFn === 'function') {
        notifyFn(t('toasts.openFolderError', { error: String(err) }) || String(err), 'error');
      }
    }
  }

  public async openExportedVideo() {
    const targetPath = this.lastExportedPath || this.state.outputPath;
    if (!targetPath) return;
    try {
      const win = window as any;
      if (typeof win.openFileInEditor === 'function') {
        await win.openFileInEditor(targetPath);
        return;
      }
      await invoke('open_file_in_editor', { filePath: targetPath });
    } catch (err) {
      console.error('Failed to open exported video:', err);
      const notifyFn = (window as any).showNotification;
      if (typeof notifyFn === 'function') {
        notifyFn(t('toasts.openVideoError', { error: String(err) }) || String(err), 'error');
      }
    }
  }

  private autoSuggestSubtitleAndOutput(videoPath: string, explicitSubProvided = false): void {
    const lastSlash = Math.max(videoPath.lastIndexOf('/'), videoPath.lastIndexOf('\\'));
    const lastDot = videoPath.lastIndexOf('.');
    const basePath = lastDot > lastSlash ? videoPath.substring(0, lastDot) : videoPath;
    if (basePath) {
      if (!explicitSubProvided) {
        void this.detectAndLoadCompanionSubtitle(basePath, videoPath);
      }
      this.updateComputedOutputPath();
      this.updateOutputDirUI();
    }
  }

  private async detectAndLoadCompanionSubtitle(basePath: string, videoPath: string): Promise<boolean> {
    const serial = ++this.subtitleSerial;
    const candidatePaths = [
      `${basePath}.srt`,
      `${basePath}.vtt`,
      `${basePath}.ass`,
      `${basePath}.fa.srt`,
      `${basePath}.en.srt`,
      `${basePath}.ssa`,
      `${basePath}.sub`,
      `${basePath}.lrc`,
    ];

    for (const candidatePath of candidatePaths) {
      try {
        const content = await invoke<string>('read_text_file_content', { filePath: candidatePath });
        if (this.disposed || this.isEncoding || serial !== this.subtitleSerial || this.state.videoPath !== videoPath) {
          return false;
        }
        if (typeof content === 'string') {
          const lastDot = candidatePath.lastIndexOf('.');
          const ext = lastDot > 0 ? candidatePath.substring(lastDot + 1).toLowerCase() : 'srt';
          const parsedCues = parseSubtitleContent(content, ext);
          const allText = parsedCues.map((c) => c.text).join(' ');
          const switchedFont = this.shouldAutoSwitchToArabicFont(allText);
          const targetFont = switchedFont
            ? 'Vazirmatn'
            : resolveEffectiveFont(this.state.fontName, allText, this.hasCustomFontSelection);
          await this.refreshFontRenderScale(targetFont);
          if (this.disposed || this.isEncoding || serial !== this.subtitleSerial || this.state.videoPath !== videoPath) {
            return false;
          }
          if (this.subtitlePathInput) this.subtitlePathInput.value = candidatePath;
          this.state.subtitlePath = candidatePath;
          this.isCompanionSubtitle = true;
          this.subtitleCues = parsedCues;
          if (switchedFont) {
            this.state.fontName = 'Vazirmatn';
            this.syncFontSelectUI();
          }
          this.maxCueDuration = this.subtitleCues.reduce((max, c) => Math.max(max, c.endMs - c.startMs), 0);
          this.isSubtitlesModified = false;
          this._lastRenderKey = '';
          this.updateSubDropzoneUI(candidatePath, this.subtitleCues.length);
          this.renderSubtitleCards();
          this.updateFfmpegCommandPreview();
          this.updateVideoPreviewOverlayBounds();
          if (this.videoElement) {
            this.syncActiveSubtitleWithTime(this.videoElement.currentTime * 1000);
          }
          this.updateLivePreview();
          return true;
        }
      } catch {
        // Try next candidate extension
      }
    }

    if (!this.disposed && serial === this.subtitleSerial && this.state.videoPath === videoPath) {
      if (this.isCompanionSubtitle) {
        this.clearSubtitleState();
      }
    }
    return false;
  }

  public clearVideoState(): void {
    if (this.disposed || this.isEncoding) return;
    ++this.videoLoadGeneration;
    this.phase = 'idle';
    this.playbackError = null;
    this.previewError = null;
    this.previewStage = null;
    this.previewProgress = null;
    this.previewCandidateStage = null;
    this.attemptedCandidates.clear();
    this.sourceInfo = null;
    this.directSourceGeometry = null;
    this.resetVideoSource();
    void this.releasePreview();
    this.exitPreviewFullscreen();
    this.state.videoPath = '';
    this.state.outputPath = '';
    this.clearExportOutcomeUI();
    if (this.videoPathInput) this.videoPathInput.value = '';
    this.updateVideoDropzoneUI('');
    this.updateOutputDirUI();
    this.renderPlayerPhase();
    this.syncPlayPauseUI();
    this.updateMediaAccordionSummary();
    this.updateResetAllButtonVisibility();
    this.updateFfmpegCommandPreview();
  }

  public clearSubtitleState(): void {
    if (this.disposed || this.isEncoding) return;
    ++this.subtitleSerial;
    this.isCompanionSubtitle = false;
    this.state.subtitlePath = '';
    this.resetSearchFilter();
    this.clearExportOutcomeUI();
    if (this.subtitlePathInput) this.subtitlePathInput.value = '';
    this.subtitleCues = [];
    this.maxCueDuration = 0;
    this.isSubtitlesModified = false;
    this.targetClickedCueId = null;
    if (this.clickLockTimer) {
      clearTimeout(this.clickLockTimer);
      this.clickLockTimer = null;
    }
    this.activeCueId = null;
    this.currentSubtitleText = '';
    this._lastRenderKey = '';
    this.updateSubDropzoneUI('', 0);
    this.updateFontFallbackHint();
    this.renderSubtitleCards();
    if (this.subtitleCanvas) {
      this.canvasCtx?.clearRect(0, 0, this.subtitleCanvas.width, this.subtitleCanvas.height);
    }
    if (!this.state.videoPath) {
      this.state.outputPath = '';
    }
    this.updateComputedOutputPath();
    this.updateOutputDirUI();
    this.updateMediaAccordionSummary();
    this.updateResetAllButtonVisibility();
    this.updateFfmpegCommandPreview();
  }

  public resetAllMedia(): void {
    if (this.disposed || this.isEncoding) return;
    this.isCancelling = false;
    ++this.subtitleSerial;
    this.clearVideoState();
    this.clearSubtitleState();
    this.state.outputPath = '';
    this.updateComputedOutputPath();
    this.updateOutputDirUI();
    this.updateMediaAccordionSummary();
    this.updateResetAllButtonVisibility();
  }

  private updateResetAllButtonVisibility(): void {
    if (this.btnResetAll) {
      const hasAnyMedia = !!this.state.videoPath || !!this.state.subtitlePath;
      this.btnResetAll.style.display = hasAnyMedia ? 'inline-flex' : 'none';
    }
    this.updateEncodingUIState(this.isEncoding);
  }

  private updateColorSwatches() {
    if (this.swatchText) this.swatchText.style.background = this.state.primaryColor;
    if (this.hexTextLabel) this.hexTextLabel.textContent = this.state.primaryColor;

    if (this.swatchOutline) this.swatchOutline.style.background = this.state.outlineColor;

    if (this.swatchBg) this.swatchBg.style.background = this.state.bgBoxColor;
    if (this.hexBgLabel) this.hexBgLabel.textContent = this.state.bgBoxColor;
  }

  private updateFontFallbackHint(): void {
    if (!this.fontFallbackHint) return;
    const showFallback =
      this.hasArabicInCues(this.currentSubtitleText) &&
      isBundledLatinOnlyFont(this.state.fontName);
    this.fontFallbackHint.hidden = !showFallback;
    this.fontFallbackHint.textContent = showFallback
      ? t('hardsub.latinFontFallbackNotice', { font: this.state.fontName })
      : '';
  }

  private syncStyleControls(force: boolean = false) {
    const uiStateKey = `${this.state.fontSize}|${this.state.outlineSize}|${this.state.positionY}|${this.state.bgBox}|${this.state.primaryColor}|${this.state.outlineColor}|${this.state.bgBoxColor}|${this.state.bold}|${this.state.italic}|${this.state.fontName}`;
    if (force || this._lastUIStateKey !== uiStateKey) {
      this._lastUIStateKey = uiStateKey;
      this.updateUIControlsState();
      this.updateColorSwatches();
      this.updateFontFallbackHint();
    }
  }

  private updateLivePreview() {
    this.updateVideoPreviewOverlayBounds();
    this.syncStyleControls(true);

    const effectiveFont = this.resolveCurrentEffectiveFont();

    // Ensure all required font faces (including inline bold/italic variants) are loaded before rendering on canvas
    const generation = this.videoLoadGeneration;
    const candidate = this.candidateId;
    if (typeof document !== 'undefined' && document.fonts?.load) {
      void this.ensureSubtitleFontsLoaded(effectiveFont).finally(() => {
        if (!this.disposed && generation === this.videoLoadGeneration && candidate === this.candidateId) {
          this.renderSubtitleOnCanvas(true);
        }
      });
    } else {
      this.renderSubtitleOnCanvas(true);
    }
  }

  /**
   * Computes complete subtitle cue layout in the shared high-precision script coordinate space
   * (`scriptRes.width × ASS_PLAY_RES_Y`) so Canvas preview and FFmpeg/ASS export share identical
   * orientation-aware safe margins, balanced line wraps, box padding, and vertical clamping.
   */
  private computeCueLayoutForScript(
    rawText: string,
    scriptRes: ScriptResolution,
    effectiveFont: string,
    isArabic: boolean,
    ctx: CanvasRenderingContext2D,
  ): {
    wrappedLines: TextSpan[][];
    visualLines: VisualLineRun<TextSpan>[][];
    lineSpanWidths: number[][];
    lineMetrics: number[];
    maxLineWidth: number;
    activeAlignment: number;
    textAlignmentStr: 'left' | 'center' | 'right';
    verticalAlign: 'top' | 'middle' | 'bottom';
    scriptFontSize: number;
    scriptOutlineSize: number;
    scriptMarginV: number;
    constraints: SubtitleFrameConstraints;
    optical: OpticalFontMetrics;
    lineLayout: SubtitleLineLayout;
    box: SubtitleBoxGeometry | null;
  } {
    const scaleFactor = scriptRes.scaleFactor;
    const scriptFontSize = Math.max(4, this.state.fontSize * scaleFactor);
    const logicalOutlineSize = resolveLogicalOutlineSize(this.state.outlineSize, this.state.fontSize);
    const scriptOutlineSize = Math.max(0, logicalOutlineSize * scaleFactor);
    const scriptMarginV = Math.max(0, this.state.positionY * scaleFactor);

    const lines = rawText.split('\n');
    const parsedLines = parseCueLinesToSpans(lines, this.state.primaryColor, this.state.bold, this.state.italic);

    let alignmentOverride: number | null = null;
    for (const parsed of parsedLines) {
      if (parsed.alignmentOverride !== null) {
        alignmentOverride = parsed.alignmentOverride;
        break;
      }
    }

    const activeAlignment = alignmentOverride ?? this.state.alignment;
    const isTop = [7, 8, 9].includes(activeAlignment);
    const isMiddle = [4, 5, 6].includes(activeAlignment);
    const isLeft = [1, 4, 7].includes(activeAlignment);
    const isRight = [3, 6, 9].includes(activeAlignment);
    const textAlignmentStr: 'left' | 'center' | 'right' = isLeft ? 'left' : isRight ? 'right' : 'center';
    const verticalAlign: 'top' | 'middle' | 'bottom' = isTop ? 'top' : isMiddle ? 'middle' : 'bottom';

    const constraints = computeSubtitleFrameConstraints({
      frameWidth: scriptRes.width,
      frameHeight: scriptRes.height,
      fontSize: scriptFontSize,
      outlineSize: scriptOutlineSize,
      bgBox: this.state.bgBox,
      bgBoxRadius: this.state.bgBoxRadius,
      alignment: textAlignmentStr,
      scaleFactor,
    });

    const wrappedLines: TextSpan[][] = [];
    for (const parsed of parsedLines) {
      const lineWrapped = wrapSpans(parsed.spans, constraints.maxTextWidth, ctx, effectiveFont, scriptFontSize);
      wrappedLines.push(...lineWrapped);
    }

    const visualLines = wrappedLines.map((lineSpans) => {
      const lineDirection = detectBaseDirection(lineSpans.map((span) => span.text).join(''));
      return orderVisualLineSpans(lineSpans, lineDirection, firstStrongDirection);
    });
    const lineSpanWidths = visualLines.map((lineRuns) =>
      measureSpanWidths(ctx, lineRuns.map((run) => run.span), effectiveFont, scriptFontSize),
    );
    const lineMetrics = lineSpanWidths.map((widths) => widths.reduce((total, width) => total + width, 0));
    const maxLineWidth = Math.max(...lineMetrics, 0);
    const optical = computeOpticalFontMetrics(scriptFontSize, this.fontMetrics, isArabic);

    const lineLayout = calculateSubtitleLineLayout({
      lineCount: wrappedLines.length,
      lineHeight: optical.lineHeight,
      verticalAlign,
      marginV: scriptMarginV,
      canvasHeight: scriptRes.height,
      textAscent: optical.visualAscent,
      textDescent: optical.visualDescent,
      outerPadTop: constraints.anchorPadV,
      outerPadBottom: constraints.anchorPadV,
      clampPadTop: constraints.outerPadV,
      clampPadBottom: constraints.outerPadV,
      clampToFrame: true,
    });

    const box = this.state.bgBox && maxLineWidth > 0
      ? calculateSubtitleBoxGeometry({
          firstBaselineY: lineLayout.firstBaselineY,
          lastBaselineY: lineLayout.lastBaselineY,
          maxLineWidth,
          fontSize: scriptFontSize,
          anchorX: constraints.anchorX,
          alignment: textAlignmentStr,
          bgBoxRadius: this.state.bgBoxRadius,
          scaleFactor,
          textAscent: optical.visualAscent,
          textDescent: optical.visualDescent,
          outlineSize: scriptOutlineSize,
          paddingH: constraints.paddingH,
          paddingV: constraints.paddingV,
          frameWidth: scriptRes.width,
          frameHeight: scriptRes.height,
        })
      : null;

    return {
      wrappedLines,
      visualLines,
      lineSpanWidths,
      lineMetrics,
      maxLineWidth,
      activeAlignment,
      textAlignmentStr,
      verticalAlign,
      scriptFontSize,
      scriptOutlineSize,
      scriptMarginV,
      constraints,
      optical,
      lineLayout,
      box,
    };
  }

  /**
   * Canvas-based subtitle renderer that matches libass/ASS rendering algorithm.
   * Executes layout in the exact same high-precision script space (`ASS_PLAY_RES_Y = 1152`)
   * as `generateAssContent` and scales cleanly onto the HiDPI preview canvas.
   */
  private renderSubtitleOnCanvas(force: boolean = false) {
    this.syncStyleControls(force);
    if (this.disposed || this.phase !== 'ready') return;

    const ctx = this.canvasCtx;
    const canvas = this.subtitleCanvas;
    if (!ctx || !canvas) return;

    const canvasW = canvas.width;
    const canvasH = canvas.height;
    if (canvasW === 0 || canvasH === 0) return;

    const sourceW = this.sourceInfo?.displayWidth ?? this.directSourceGeometry?.width ?? canvasW;
    const sourceH = this.sourceInfo?.displayHeight ?? this.directSourceGeometry?.height ?? canvasH;
    const scriptRes = getScriptResolution(sourceW, sourceH, ASS_PLAY_RES_Y);

    // Dirty check: skip the expensive parse/wrap/measure pipeline when nothing
    // visible changed. This fires on every timeupdate and wheel tick.
    const renderKey = [
      this.currentSubtitleText,
      canvasW, canvasH,
      scriptRes.width, scriptRes.height,
      this._lastUIStateKey,
      this.state.fontName, this.hasCustomFontSelection, this.state.alignment,
      this.state.bold, this.state.italic, this.state.bgBoxOpacity, this.state.bgBoxRadius,
      this.fontMetrics.scale, this.fontMetrics.ascentRatio, this.fontMetrics.descentRatio,
    ].join('|');
    if (!force && this._lastRenderKey === renderKey) return;
    this._lastRenderKey = renderKey;

    ctx.save();
    try {
      // Clear entire HiDPI backing store in identity coordinates
      if (typeof ctx.setTransform === 'function') {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
      }
      ctx.clearRect(0, 0, canvasW, canvasH);

      const text = this.currentSubtitleText;
      if (!text) return;

      const hasArabicCues = this.hasArabicInCues(text);
      const effectiveFont = this.resolveCurrentEffectiveFont();
      const isArabic = hasArabicCues || isArabicScriptFont(effectiveFont);

      // Compute layout in the exact same script coordinate space used by ASS export
      const layout = this.computeCueLayoutForScript(text, scriptRes, effectiveFont, isArabic, ctx);
      if (layout.wrappedLines.length === 0) return;

      // Map script coordinate space (`scriptRes.width × scriptRes.height`) onto the canvas backing store
      const scaleX = canvasW / scriptRes.width;
      const scaleY = canvasH / scriptRes.height;
      if (typeof ctx.setTransform === 'function') {
        ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);
      } else if (typeof ctx.scale === 'function') {
        ctx.scale(scaleX, scaleY);
      }

      if (layout.box) {
        const box = layout.box;
        ctx.save();
        ctx.fillStyle = this.state.bgBoxColor;
        ctx.globalAlpha = this.state.bgBoxOpacity / 100;
        ctx.beginPath();
        if (typeof ctx.roundRect === 'function') {
          ctx.roundRect(box.boxX, box.boxY, box.boxWidth, box.boxHeight, box.radius);
        } else {
          ctx.rect(box.boxX, box.boxY, box.boxWidth, box.boxHeight);
        }
        ctx.fill();
        ctx.restore();
      }

      // --- Draw each line ---
      ctx.textBaseline = 'alphabetic';

      for (let i = 0; i < layout.visualLines.length; i++) {
        const visualRuns = layout.visualLines[i];
        const y = layout.lineLayout.baselineYs[i];

        const lineWidths = layout.lineSpanWidths[i];
        const totalLineWidth = layout.lineMetrics[i];
        let startX: number;
        if (layout.textAlignmentStr === 'left') {
          startX = layout.constraints.anchorX;
        } else if (layout.textAlignmentStr === 'right') {
          startX = layout.constraints.anchorX - totalLineWidth;
        } else {
          startX = layout.constraints.anchorX - totalLineWidth / 2;
        }

        // `visualLines[i]` is already in visual left-to-right order (UAX #9 L2)
        const spanX = spanOrigins(lineWidths, startX, 'ltr');

        ctx.textAlign = 'left';

        const drawItems = visualRuns.map((run, sIdx) => {
          const formattedSpan = protectRtlPunctuation(run.span.text, run.direction);
          const spanText = run.direction === 'rtl' ? `\u202B${formattedSpan}\u202C` : run.span.text;
          return {
            span: run.span,
            x: spanX[sIdx],
            width: lineWidths[sIdx],
            spanDirection: run.direction,
            spanText,
          };
        });

        // Pass 1: Draw outlines for all spans on the line first so adjacent style runs
        // never paint stroke contours on top of neighboring glyph fills.
        if (layout.scriptOutlineSize > 0) {
          ctx.save();
          ctx.strokeStyle = this.state.outlineColor;
          ctx.lineWidth = layout.scriptOutlineSize * 2; // ASS Outline expands outward; strokeText is centered
          ctx.lineJoin = 'round';
          ctx.miterLimit = 2;
          for (const item of drawItems) {
            setSpanFont(ctx, effectiveFont, layout.scriptFontSize, item.span.bold, item.span.italic);
            ctx.direction = item.spanDirection;
            ctx.strokeText(item.spanText, item.x, y);
          }
          ctx.restore();
        }

        // Pass 2: Draw primary glyph fills and underlines cleanly over the outlines.
        for (const item of drawItems) {
          setSpanFont(ctx, effectiveFont, layout.scriptFontSize, item.span.bold, item.span.italic);
          ctx.direction = item.spanDirection;
          ctx.fillStyle = item.span.color;
          ctx.fillText(item.spanText, item.x, y);

          if (item.span.underline) {
            drawUnderline(ctx, item.width, layout.scriptFontSize, item.x, y, item.span.color);
          }
        }
      }
    } finally {
      ctx.restore();
    }
  }

  private updateUIControlsState() {
    const resetFont = document.getElementById('reset-fontsize');
    if (resetFont) resetFont.style.display = this.state.fontSize !== 14 ? 'inline-flex' : 'none';

    const resetOutline = document.getElementById('reset-outline');
    if (resetOutline) resetOutline.style.display = this.state.outlineSize !== DEFAULT_HARDSUB_OUTLINE_SIZE ? 'inline-flex' : 'none';

    const resetPosy = document.getElementById('reset-posy');
    if (resetPosy) resetPosy.style.display = this.state.positionY !== 30 ? 'inline-flex' : 'none';

    const bgControls = document.getElementById('hardsub-bg-controls');
    const bgExtraControls = document.getElementById('hardsub-bg-extra-controls');
    this.setControlsGroupDisabled(bgControls, !this.state.bgBox);
    this.setControlsGroupDisabled(bgExtraControls, !this.state.bgBox);

    const outlinePicker = document.getElementById('hardsub-outline-picker-wrapper');
    this.setControlsGroupDisabled(outlinePicker, this.state.outlineSize === 0);

    if (this.boldToggle) {
      this.boldToggle.classList.toggle('active', this.state.bold);
      this.boldToggle.setAttribute?.('aria-pressed', String(this.state.bold));
    }
    if (this.italicToggle) {
      this.italicToggle.classList.toggle('active', this.state.italic);
      this.italicToggle.setAttribute?.('aria-pressed', String(this.state.italic));
    }
  }

  private isExportCompletedState(active: boolean): boolean {
    if (active) return false;
    if (this.lastExportedPath) return true;
    if (!this.lastStatusPayload) return false;
    if (this.lastStatusPayload.stage === 'failed' || this.lastStatusPayload.stage === 'cancelled') {
      return false;
    }
    return this.lastStatusPayload.stage === 'completed' || this.lastStatusPayload.progress >= 1.0;
  }

  private updateEncodingUIState(active: boolean) {
    this.isEncoding = active;
    const isCompleted = this.isExportCompletedState(active);
    const actionsBar = this.actionsBar ?? document.getElementById('hardsub-actions-bar');
    const wasCompleted = actionsBar?.getAttribute?.('data-export-state') === 'completed';
    if (!isCompleted) {
      this.pendingCompletedScroll = false;
      if (this.completedScrollFrame !== null) {
        cancelAnimationFrame(this.completedScrollFrame);
        this.completedScrollFrame = null;
      }
    } else if (!wasCompleted) {
      // Preserve across a same-frame follow-up updateEncodingUIState(false) (e.g. hardsub-status then finally).
      this.pendingCompletedScroll = true;
    }
    if (actionsBar) {
      actionsBar.setAttribute?.('data-export-state', active ? 'encoding' : (isCompleted ? 'completed' : 'idle'));
    }

    const startBtn = (this.startBtn ?? document.getElementById('btn-start-hardsub')) as HTMLButtonElement | null;
    const startBtnSpan = this.startBtnSpan ?? startBtn?.querySelector('span') ?? null;
    const exportIcon = this.exportIcon ?? document.getElementById('hardsub-icon-export');
    const reexportIcon = this.reexportIcon ?? document.getElementById('hardsub-icon-reexport');
    if (startBtn) {
      const canStart = !active && !!this.state.videoPath && !!this.state.subtitlePath;
      startBtn.disabled = !canStart;
      startBtn.classList?.toggle('btn-primary', !isCompleted);
      startBtn.classList?.toggle('btn-secondary', isCompleted);
      startBtn.classList?.toggle('btn-reexport-hardsub', isCompleted);
      const labelKey = active
        ? 'hardsub.exportingVideo'
        : (isCompleted ? 'hardsub.exportAgain' : 'hardsub.exportHardsubVideo');
      if (startBtnSpan) {
        startBtnSpan.textContent = t(labelKey);
        startBtnSpan.setAttribute?.('data-i18n', labelKey);
      }
      if (exportIcon) {
        exportIcon.style.display = isCompleted ? 'none' : '';
      }
      if (reexportIcon) {
        reexportIcon.style.display = isCompleted ? '' : 'none';
      }
      startBtn.style.opacity = canStart ? '1' : '0.5';
      startBtn.style.cursor = canStart ? 'pointer' : 'not-allowed';
      if (!this.state.videoPath) {
        startBtn.title = t('hardsub.selectVideoFirst');
        startBtn.setAttribute?.('data-i18n-title', 'hardsub.selectVideoFirst');
      } else if (!this.state.subtitlePath) {
        startBtn.title = t('hardsub.selectSubFirst');
        startBtn.setAttribute?.('data-i18n-title', 'hardsub.selectSubFirst');
      } else {
        startBtn.title = '';
        startBtn.removeAttribute?.('title');
        startBtn.removeAttribute?.('data-i18n-title');
      }
    }

    if (this.cancelBtn) {
      this.cancelBtn.style.display = active ? 'inline-flex' : 'none';
      if (!active) {
        this.cancelBtn.disabled = false;
        const span = this.cancelBtn.querySelector('span');
        if (span) {
          span.textContent = t('common.cancel');
          span.setAttribute?.('data-i18n', 'common.cancel');
        }
        this.isCancelling = false;
        this.cancelRetryPending = false;
      }
    }

    if (this.outputModeInputBtn) {
      this.outputModeInputBtn.disabled = active;
    }
    if (this.outputModeCustomBtn) {
      this.outputModeCustomBtn.disabled = active;
    }
    if (this.btnBrowseDir) {
      this.btnBrowseDir.disabled = active || this.isBrowsingOutputDir;
    }
    if (this.btnBrowseVideo) {
      this.btnBrowseVideo.disabled = active;
    }
    if (this.btnBrowseSub) {
      this.btnBrowseSub.disabled = active;
    }
    if (this.btnClearVideo) {
      this.btnClearVideo.disabled = active;
    }
    if (this.btnClearSub) {
      this.btnClearSub.disabled = active;
    }
    if (this.btnResetAll) {
      this.btnResetAll.disabled = active;
    }
    this.syncCueEditorControlsState();
    if (this.btnOpenFolder) {
      this.btnOpenFolder.style.display = isCompleted ? 'inline-flex' : 'none';
    }
    if (this.btnPlayVideo) {
      this.btnPlayVideo.style.display = isCompleted ? 'inline-flex' : 'none';
      this.btnPlayVideo.classList?.toggle('btn-primary', isCompleted);
      this.btnPlayVideo.classList?.toggle('btn-secondary', !isCompleted);
    }

    if (this.telemetryBox) {
      this.telemetryBox.style.display = 'flex';
      const isSettled = this.lastStatusPayload && (
        this.lastStatusPayload.stage === 'completed' ||
        this.lastStatusPayload.progress >= 1.0 ||
        this.lastStatusPayload.stage === 'failed'
      );
      if (!active && !isSettled) {
        if (this.progressFill) this.progressFill.style.width = '0%';
        if (this.progressPctText) this.progressPctText.textContent = '0%';
        if (this.progressStatusText) this.progressStatusText.textContent = t('transcribe.standingBy');
      }
    }

    if (this.hudPulseDot) {
      if (active) {
        this.hudPulseDot.classList.add('active');
        this.hudPulseDot.style.backgroundColor = '';
      } else {
        this.hudPulseDot.classList.remove('active');
        this.hudPulseDot.style.backgroundColor = 'var(--color-text-dim)';
      }
    }

    this.updateExportScrollCue();
    if (typeof requestAnimationFrame === 'function') {
      if (this.exportScrollCueFrame !== null) {
        cancelAnimationFrame(this.exportScrollCueFrame);
      }
      this.exportScrollCueFrame = requestAnimationFrame(() => {
        this.exportScrollCueFrame = null;
        if (!this.disposed) this.updateExportScrollCue();
      });

      if (this.pendingCompletedScroll) {
        if (this.completedScrollFrame !== null) {
          cancelAnimationFrame(this.completedScrollFrame);
        }
        this.completedScrollFrame = requestAnimationFrame(() => {
          this.completedScrollFrame = null;
          const shouldScrollOnComplete = this.pendingCompletedScroll;
          this.pendingCompletedScroll = false;
          if (!this.disposed && shouldScrollOnComplete) {
            this.scrollCompletedDeckIntoViewIfNeeded();
          }
        });
      }
    } else {
      this.pendingCompletedScroll = false;
    }
  }

  private scrollCompletedDeckIntoViewIfNeeded(): void {
    if (!this.isExportCompletedState(this.isEncoding) || this.currentStudioTab !== 'export') return;
    const panelHardsub = this.panelHardsub ?? document.getElementById('panel-hardsub');
    const actionDeck = this.actionDeck ?? document.getElementById('hardsub-action-deck');
    if (
      !panelHardsub ||
      !actionDeck ||
      typeof panelHardsub.scrollHeight !== 'number' ||
      typeof panelHardsub.clientHeight !== 'number' ||
      panelHardsub.scrollHeight <= panelHardsub.clientHeight + 2 ||
      typeof panelHardsub.getBoundingClientRect !== 'function' ||
      typeof actionDeck.getBoundingClientRect !== 'function'
    ) {
      return;
    }
    const panelRect = panelHardsub.getBoundingClientRect();
    const deckRect = actionDeck.getBoundingClientRect();
    const overflowBottom = deckRect.bottom - panelRect.bottom;
    // Only adjust in stacked layout when the newly expanded 2-row deck was near/in view and clipped below the fold.
    if (overflowBottom > 2 && deckRect.top <= panelRect.bottom + 160) {
      const maxScrollTop = Math.max(0, panelHardsub.scrollHeight - panelHardsub.clientHeight);
      const targetTop = Math.min(maxScrollTop, Math.max(0, (panelHardsub.scrollTop || 0) + Math.ceil(overflowBottom) + 12));
      const prefersReduced =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)')?.matches;
      panelHardsub.scrollTo?.({
        top: targetTop,
        behavior: prefersReduced ? 'auto' : 'smooth',
      });
    }
  }

  private listenToProgressEvents() {
    this.retainNativeListener(listen<{
      progress: number;
      message: string;
      active: boolean;
      stage?: string;
      speed?: string;
      fps?: string;
    }>('hardsub-status', (event) => {
      if (this.disposed) return;
      const data = event.payload;
      if (this.isCancelling && data.active && (data.stage === 'encoding' || data.stage === 'init')) {
        if (!this.cancelRetryPending) {
          this.cancelRetryPending = true;
          void invoke('cancel_hardsub_task')
            .catch(() => {})
            .finally(() => {
              this.cancelRetryPending = false;
            });
        }
        return;
      }
      if (!data.active || data.stage === 'cancelled') {
        this.isCancelling = false;
        this.cancelRetryPending = false;
        if (data.stage === 'cancelled') {
          this.lastStatusPayload = data;
          (window as any).isHardsubRunning = false;
          if (typeof (window as any).updateTaskbarProgress === 'function') {
            (window as any).updateTaskbarProgress(0, false);
          }
          if (this.progressFill) this.progressFill.style.width = '0%';
          if (this.progressPctText) this.progressPctText.textContent = '0%';
          if (this.progressStatusText) {
            this.progressStatusText.textContent = t('transcribe.standingBy');
          }
          this.updateEncodingUIState(false);
          return;
        }
      }
      this.lastStatusPayload = data;
      if (this.telemetryBox && data.active) {
        this.telemetryBox.style.display = 'flex';
      }
      const pct = Math.round(data.progress * 100);

      (window as any).isHardsubRunning = !!data.active;
      if (typeof (window as any).updateTaskbarProgress === 'function') {
        (window as any).updateTaskbarProgress(data.progress, data.active);
      }

      if (this.progressFill) {
        this.progressFill.style.width = `${pct}%`;
      }
      if (this.progressPctText) {
        this.progressPctText.textContent = `${pct}%`;
      }
      if (this.progressStatusText) {
        if (data.stage === 'failed' && this.lastFailedErrorText) {
          this.progressStatusText.textContent = t('hardsub.statusEncodingError', { error: this.lastFailedErrorText });
        } else {
          this.progressStatusText.textContent = formatHardsubStatus(data);
        }
      }

      if (!data.active && (data.stage === 'completed' || data.progress >= 1.0)) {
        if (this.progressFill) {
          this.progressFill.style.width = '100%';
        }
        if (this.progressPctText) {
          this.progressPctText.textContent = '100%';
        }
      }

      this.updateEncodingUIState(data.active);
    }));
  }
  private generateAssContent(sourceGeometry?: { width: number; height: number } | null): string {
    const videoW = sourceGeometry?.width ?? this.sourceInfo?.displayWidth ?? this.directSourceGeometry?.width;
    const videoH = sourceGeometry?.height ?? this.sourceInfo?.displayHeight ?? this.directSourceGeometry?.height;
    if (!videoW || !videoH || !Number.isFinite(videoW) || !Number.isFinite(videoH)) throw new Error(t('hardsub.previewUnavailable'));

    // High-precision script coordinate space (ASS_PLAY_RES_Y = 1152 = 4× logical 288p units),
    // identical to renderSubtitleOnCanvas so line breaks and rounded vector boxes match 1:1.
    const scriptRes = getScriptResolution(videoW, videoH, ASS_PLAY_RES_Y);
    const PLAY_RES_X = scriptRes.width;
    const PLAY_RES_Y = scriptRes.height;
    const scaleFactor = scriptRes.scaleFactor;

    const hasArabicCues = this.hasArabicInCues();
    const effectiveFont = this.resolveCurrentEffectiveFont();
    const isArabic = hasArabicCues || isArabicScriptFont(effectiveFont);
    const safeFontName = toAssFontName(effectiveFont);
    const assPrimary = hexToAssColorAndAlpha(this.state.primaryColor, 100);
    const assOutline = hexToAssColorAndAlpha(this.state.outlineColor, 100);
    const assBg = hexToAssColorAndAlpha(this.state.bgBoxColor, this.state.bgBoxOpacity);
    const assAlignment = this.state.alignment;

    const logicalOutlineSize = resolveLogicalOutlineSize(this.state.outlineSize, this.state.fontSize);
    const assOutlineSize = Math.round(logicalOutlineSize * scaleFactor * 100) / 100;

    const defaultConstraints = computeSubtitleFrameConstraints({
      frameWidth: PLAY_RES_X,
      frameHeight: PLAY_RES_Y,
      fontSize: Math.max(4, this.state.fontSize * scaleFactor),
      outlineSize: assOutlineSize,
      bgBox: this.state.bgBox,
      bgBoxRadius: this.state.bgBoxRadius,
      alignment: [1, 4, 7].includes(assAlignment) ? 'left' : [3, 6, 9].includes(assAlignment) ? 'right' : 'center',
      scaleFactor,
    });
    const marginLR = Math.round(defaultConstraints.safeMarginX);
    const assMarginV = Math.round(this.state.positionY * scaleFactor);

    // Create a minimal 1×1 temp canvas solely for `measureText` (no pixel drawing needed)
    const tempCanvas = document.createElement('canvas');
    tempCanvas.width = 1;
    tempCanvas.height = 1;
    const tempCtx = tempCanvas.getContext('2d');

    // libass sizes glyphs by the font's GDI cell height (usWinAscent+usWinDescent)
    // instead of the em box, so divide the font size to make the hardsub match
    // the canvas preview (which uses CSS em semantics).
    const safeFontScale =
      this.fontMetrics.scale > 0 && Number.isFinite(this.fontMetrics.scale)
        ? this.fontMetrics.scale
        : 1;
    const assFontSize = Math.round(((this.state.fontSize * scaleFactor) / safeFontScale) * 100) / 100;

    const textStyle = `Style: TextStyle,${safeFontName},${assFontSize},${assPrimary},&H000000FF,${assOutline},&HFFFFFFFF,${this.state.bold ? -1 : 0},${this.state.italic ? -1 : 0},0,0,100,100,0,0,1,${assOutlineSize},0,${assAlignment},${marginLR},${marginLR},${assMarginV},1`;
    const boxStyle = `Style: BoxStyle,${safeFontName},${assFontSize},${assBg},&H000000FF,${assBg},${assBg},0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1`;

    let events = '';
    if (tempCtx) {
      tempCtx.textBaseline = 'alphabetic';

      this.subtitleCues.forEach((cue) => {
        const startStr = msToAssTime(cue.startMs);
        const endStr = msToAssTime(cue.endMs);
        const layout = this.computeCueLayoutForScript(cue.text, scriptRes, effectiveFont, isArabic, tempCtx);
        if (layout.wrappedLines.length === 0) return;

        const X = layout.constraints.anchorX;

        if (layout.box) {
          const box = layout.box;
          const drawingPath = generateRoundedRectASS(0, 0, box.boxWidth, box.boxHeight, box.radius);
          events += `Dialogue: 0,${startStr},${endStr},BoxStyle,,0,0,0,,{\\an7}{\\pos(${box.boxX},${box.boxY})}{\\p1}${drawingPath}{\\p0}\n`;
        }

        layout.visualLines.forEach((visualRuns, index) => {
          const lineBaselineY = layout.lineLayout.baselineYs[index];
          // libass places top of usWinAscent (`libassAscent`) at `lineY` for \an7/\an8/\an9
          const lineY = Math.round((lineBaselineY - layout.optical.libassAscent) * 100) / 100;
          let dialogueAlignment = 8;
          if (layout.textAlignmentStr === 'left') {
            dialogueAlignment = 7;
          } else if (layout.textAlignmentStr === 'right') {
            dialogueAlignment = 9;
          }

          // `visualRuns` is already ordered left-to-right via UAX #9 run-level BiDi
          // (keeping uniform lines as a single coalesced span and ordering mixed-style
          // runs identically to Canvas, including multi-span LTR phrases inside RTL lines).
          let assLineText = '';
          for (const run of visualRuns) {
            const { span, direction } = run;
            const bTag = span.bold ? '\\b1' : '\\b0';
            const iTag = span.italic ? '\\i1' : '\\i0';
            const uTag = span.underline ? '\\u1' : '\\u0';

            const assColor = normalizeColorToAssBgr(span.color);
            const cTag = `\\c&H${assColor}&`;

            const formattedText = formatAssSpanText(span.text, direction);
            assLineText += `{${bTag}${iTag}${uTag}${cTag}}${formattedText}`;
          }

          events += `Dialogue: 1,${startStr},${endStr},TextStyle,,0,0,0,,{\\an${dialogueAlignment}}{\\pos(${X},${lineY})}${assLineText}\n`;
        });
      });
    }

    return `[Script Info]
Title: Hardsub Temporary Script
ScriptType: v4.00+
WrapStyle: 2
ScaledBorderAndShadow: yes
PlayResX: ${PLAY_RES_X}
PlayResY: ${PLAY_RES_Y}
; Orientation: ${scriptRes.orientation}
; FontRenderScale: ${this.fontMetrics.scale}
; FontSize: ${this.state.fontSize}
; AssFontSize: ${assFontSize}

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
${textStyle}
${boxStyle}

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
${events}`;
  }

  private async startHardsub() {
    if (this.isEncoding || this.disposed) return;
    const originalVideoPath = this.state.videoPath;
    // Decouple export lifecycle from preview `videoLoadGeneration` so retrying or
    // cancelling preview during setup never aborts an export silently.
    const current = () => !this.disposed && originalVideoPath === this.state.videoPath;
    this.state.subtitlePath = this.subtitlePathInput?.value.trim() || '';

    if (!this.state.videoPath) {
      if ((window as any).showNotification) {
        (window as any).showNotification(t('hardsub.selectVideoFirst'), 'warning');
      } else {
        alert(t('hardsub.selectVideoFirst'));
      }
      return;
    }
    if (!this.state.subtitlePath) {
      if ((window as any).showNotification) {
        (window as any).showNotification(t('hardsub.selectSubFirst'), 'warning');
      } else {
        alert(t('hardsub.selectSubFirst'));
      }
      return;
    }

    const encodeSerial = ++this.encodeSerial;
    const isCurrentEncode = () => encodeSerial === this.encodeSerial && !this.disposed;
    const originalSubPath = this.state.subtitlePath;
    let exportSubtitlePath = originalSubPath;
    const aborted = () => !current() || !isCurrentEncode() || this.isCancelling;
    const handlePreEncodeCancel = () => {
      if (!isCurrentEncode()) return;
      this.lastStatusPayload = {
        progress: 0,
        message: t('hardsub.statusEncodingCancelled'),
        active: false,
        stage: 'cancelled',
      };
      (window as any).isHardsubRunning = false;
      if (typeof (window as any).updateTaskbarProgress === 'function') {
        (window as any).updateTaskbarProgress(0, false);
      }
      if ((window as any).showNotification) {
        (window as any).showNotification(t('hardsub.statusEncodingCancelled'), 'info');
      }
      if (this.progressFill) this.progressFill.style.width = '0%';
      if (this.progressPctText) this.progressPctText.textContent = '0%';
      if (this.progressStatusText) {
        this.progressStatusText.textContent = t('transcribe.standingBy');
      }
    };
    this.lastExportedPath = null;
    this.lastStatusPayload = null;
    this.lastFailedErrorText = null;
    this.cancelRetryPending = false;
    let completedSuccessfully = false;
    let writtenTempAssPath: string | null = null;
    let startedBackendTask = false;
    let skipTempCleanupInFinally = false;
    (window as any).isHardsubRunning = true;
    this.updateEncodingUIState(true);
    try {
      let resolvedGeometry: { width: number; height: number } | null = this.sourceInfo
        ? { width: this.sourceInfo.displayWidth, height: this.sourceInfo.displayHeight }
        : (this.directSourceGeometry ? { ...this.directSourceGeometry } : null);
      if (!this.sourceInfo) {
        try {
          const source = await invoke<SourceInfo>('probe_hardsub_source', { sourcePath: originalVideoPath });
          if (aborted()) {
            if (this.isCancelling) handlePreEncodeCancel();
            return;
          }
          if (current()) {
            this.sourceInfo = source;
          }
          resolvedGeometry = { width: source.displayWidth, height: source.displayHeight };
        } catch (error) {
          if (aborted()) {
            if (this.isCancelling) handlePreEncodeCancel();
            return;
          }
          if (!resolvedGeometry) throw error;
        }
      }

      if (this.pendingSubtitleLoad && this.pendingSubtitleLoad.path === originalSubPath) {
        await this.pendingSubtitleLoad.promise;
        if (aborted()) {
          if (this.isCancelling) handlePreEncodeCancel();
          return;
        }
      }
      if (this.subtitleCues.length === 0 && originalSubPath) {
        await this.loadSubtitleFile(originalSubPath, true);
        if (aborted()) {
          if (this.isCancelling) handlePreEncodeCancel();
          return;
        }
      }

      // Refresh font render metrics AFTER subtitle cues & any automatic font switch have settled
      // so an in-flight subtitle load can never race and leave stale Latin font metrics behind.
      await this.refreshFontRenderScale();
      if (aborted()) {
        if (this.isCancelling) handlePreEncodeCancel();
        return;
      }

      if (this.isSubtitlesModified && this.subtitleCues.length > 0) {
        const subExt = (originalSubPath.split('.').pop() || '').toLowerCase();
        if (subExt === 'srt' || subExt === 'vtt') {
          try {
            const updatedContent = subExt === 'vtt'
              ? convertCuesToVtt(this.subtitleCues)
              : convertCuesToSrt(this.subtitleCues);
            await invoke('write_text_file_content', {
              filePath: originalSubPath,
              content: updatedContent,
            });
            this.isSubtitlesModified = false;
            if (aborted()) {
              if (this.isCancelling) handlePreEncodeCancel();
              return;
            }
            console.log('Saved modified subtitle content to disk');
          } catch (e) {
            console.warn('Failed to save edited subtitles to disk:', e);
          }
        } else {
          // For .ass/.ssa files, avoid overwriting native script styles with SRT;
          // edited cues are burned directly via the generated .temp.ass script below.
          this.isSubtitlesModified = false;
        }
      }

      if (!this.state.outputPath) {
        this.autoSuggestSubtitleAndOutput(originalVideoPath, true);
      }

      // Ensure all export settings dropdown values and slider values are synced with state
      if (this.codecSelect?.value) {
        this.state.videoCodec = this.codecSelect.value;
      }
      if (this.formatSelect?.value) {
        this.state.outputFormat = this.formatSelect.value;
      }
      if (this.hwSelect?.value) {
        this.state.hwAccel = this.hwSelect.value;
      }
      if (this.resolutionSelect?.value) {
        this.state.resolutionScale = this.resolutionSelect.value as any;
      }
      if (this.speedPresetSelect?.value) {
        this.state.videoPresetSpeed = this.speedPresetSelect.value as any;
      }
      if (this.audioCodecSelect?.value) {
        this.state.audioCodec = this.audioCodecSelect.value as any;
      }
      if (this.audioBitrateSelect?.value) {
        this.state.audioBitrate = this.audioBitrateSelect.value as any;
      }
      if (this.qualitySlider?.value !== undefined && this.qualitySlider.value !== '') {
        const parsedQuality = parseInt(this.qualitySlider.value, 10);
        if (!Number.isNaN(parsedQuality)) {
          this.state.videoQualityValue = parsedQuality;
        }
      }
      // Persist immediately: encoding is starting and the app may close before
      // the debounced write fires.
      this.saveExportSettingsToStorage(true);

      if (this.progressFill) {
        this.progressFill.style.width = '0%';
      }
      if (this.progressPctText) {
        this.progressPctText.textContent = '0%';
      }
      if (this.progressStatusText) {
        this.progressStatusText.textContent = t('hardsub.statusInitEncoder');
      }

      this.lastExportedPath = null;
      if (this.btnOpenFolder) {
        this.btnOpenFolder.style.display = 'none';
      }
      if (this.btnPlayVideo) {
        this.btnPlayVideo.style.display = 'none';
      }
      if (this.telemetryBox) {
        this.telemetryBox.style.display = 'flex';
      }
      this.updateComputedOutputPath();

      if (aborted()) {
        if (this.isCancelling) handlePreEncodeCancel();
        return;
      }

      if (this.subtitleCues.length > 0) {
        try {
          await this.ensureSubtitleFontsLoaded(this.resolveCurrentEffectiveFont());
          if (aborted()) {
            if (this.isCancelling) handlePreEncodeCancel();
            return;
          }
          const assContent = this.generateAssContent(resolvedGeometry);
          const lastSlash = Math.max(originalVideoPath.lastIndexOf('/'), originalVideoPath.lastIndexOf('\\'));
          const lastDot = originalVideoPath.lastIndexOf('.');
          const primaryBase = lastDot > lastSlash ? originalVideoPath.substring(0, lastDot) : originalVideoPath;
          const primaryTempAssPath = `${primaryBase}.temp.ass`;
          try {
            await invoke('write_text_file_content', {
              filePath: primaryTempAssPath,
              content: assContent,
            });
            writtenTempAssPath = primaryTempAssPath;
          } catch (writeErr) {
            if (this.state.outputPath && this.state.outputPath !== originalVideoPath) {
              const outSlash = Math.max(this.state.outputPath.lastIndexOf('/'), this.state.outputPath.lastIndexOf('\\'));
              const outDot = this.state.outputPath.lastIndexOf('.');
              const fallbackBase = outDot > outSlash ? this.state.outputPath.substring(0, outDot) : this.state.outputPath;
              const fallbackTempAssPath = `${fallbackBase}.temp.ass`;
              await invoke('write_text_file_content', {
                filePath: fallbackTempAssPath,
                content: assContent,
              });
              writtenTempAssPath = fallbackTempAssPath;
            } else {
              throw writeErr;
            }
          }
          if (aborted()) {
            if (this.isCancelling) handlePreEncodeCancel();
            return;
          }

          console.log('Generated temporary ASS subtitle file with styled vector boxes');
          exportSubtitlePath = writtenTempAssPath;
        } catch (e) {
          console.warn('Failed to generate temporary ASS subtitles, falling back to original:', e);
        }
      }

      if (aborted()) {
        if (this.isCancelling) handlePreEncodeCancel();
        return;
      }

      startedBackendTask = true;
      const result = await invoke<{ outputPath: string; durationMs: number; outputSizeMb: number }>('start_hardsub_task', {
        settings: {
          ...this.state,
          fontName: this.resolveCurrentEffectiveFont(),
          videoPath: originalVideoPath,
          subtitlePath: exportSubtitlePath,
        },
      });
      if (!isCurrentEncode()) return;
      completedSuccessfully = true;
      this.lastStatusPayload = {
        progress: 1,
        message: t('hardsub.statusExportSuccess'),
        active: false,
        stage: 'completed',
      };
      if (result?.outputPath) {
        this.lastExportedPath = result.outputPath;
      }
      if (this.progressFill) {
        this.progressFill.style.width = '100%';
      }
      if (this.progressPctText) {
        this.progressPctText.textContent = '100%';
      }
      if (this.progressStatusText) {
        this.progressStatusText.textContent = t('hardsub.statusExportSuccess');
      }
    } catch (e: any) {
      if (!isCurrentEncode()) return;
      const msg = String(e || '');
      const isCancelledErr =
        (e && typeof e === 'object' && (e as { code?: unknown }).code === 'cancelled') ||
        msg.includes('cancelled') ||
        msg.includes('Cancelled');
      if (isCancelledErr) {
        console.log('Hardsub task cancelled by user');
        this.lastFailedErrorText = null;
        this.lastStatusPayload = {
          progress: 0,
          message: t('hardsub.statusEncodingCancelled'),
          active: false,
          stage: 'cancelled',
        };
        if ((window as any).showNotification) {
          (window as any).showNotification(t('hardsub.statusEncodingCancelled'), 'info');
        }
        if (this.progressFill) this.progressFill.style.width = '0%';
        if (this.progressPctText) this.progressPctText.textContent = '0%';
        if (this.progressStatusText) {
          this.progressStatusText.textContent = t('transcribe.standingBy');
        }
      } else {
        if (msg.includes('already running')) {
          skipTempCleanupInFinally = true;
        }
        const errorText = this.formatHardsubErrorMessage(e);
        this.lastFailedErrorText = errorText;
        this.lastStatusPayload = {
          progress: 0,
          message: errorText,
          active: false,
          stage: 'failed',
        };
        if ((window as any).showNotification) {
          (window as any).showNotification(t('hardsub.encodingFailed', { error: errorText }), "error");
        } else {
          alert(t('hardsub.encodingFailed', { error: errorText }));
        }
        if (this.progressFill) this.progressFill.style.width = '0%';
        if (this.progressPctText) this.progressPctText.textContent = '0%';
        if (this.progressStatusText) {
          this.progressStatusText.textContent = t('hardsub.statusEncodingError', { error: errorText });
        }
      }
    } finally {
      if (writtenTempAssPath && (!startedBackendTask || (!completedSuccessfully && isCurrentEncode() && !skipTempCleanupInFinally))) {
        void invoke('cleanup_hardsub_temp_ass', { filePath: writtenTempAssPath }).catch(() => {});
      }
      if (isCurrentEncode()) {
        this.isCancelling = false;
        this.cancelRetryPending = false;
        (window as any).isHardsubRunning = false;
        if (!completedSuccessfully && typeof (window as any).updateTaskbarProgress === 'function') {
          (window as any).updateTaskbarProgress(0, false);
        }
        this.updateEncodingUIState(false);
      }
    }
  }

  private formatHardsubErrorMessage(e: unknown): string {
    if (e instanceof Error) {
      return e.message || t('hardsub.statusEncodingFailed');
    }
    if (e && typeof e === 'object') {
      const errObj = e as { detail?: unknown; message?: unknown; code?: unknown };
      if (typeof errObj.detail === 'string' && errObj.detail.trim()) {
        return errObj.detail.trim();
      }
      if (typeof errObj.message === 'string' && errObj.message.trim()) {
        return errObj.message.trim();
      }
      if (typeof errObj.code === 'string' && errObj.code.trim()) {
        if (errObj.code === 'tools_unavailable' || errObj.code === 'encoder_unavailable') {
          return t('hardsub.previewToolsUnavailable');
        }
        if (errObj.code === 'source_missing' || errObj.code === 'source_invalid' || errObj.code === 'probe_failed') {
          return t('hardsub.errCorruptInput');
        }
        return errObj.code;
      }
      try {
        const serialized = JSON.stringify(e);
        if (serialized && serialized !== '{}') {
          return serialized;
        }
      } catch {
        // Ignore unserializable objects
      }
    }
    const raw = String(e || '').trim();
    try {
      const payload = JSON.parse(raw);
      if (payload && typeof payload === 'object' && payload.errorType) {
        const codecLabel = (payload.codec || this.state.videoCodec || '').toUpperCase();
        let hwLabel = payload.hwAccel || this.state.hwAccel || 'Hardware';
        if (hwLabel === 'qsv') hwLabel = t('hardsub.hwQsv');
        else if (hwLabel === 'nvenc') hwLabel = t('hardsub.hwNvenc');
        else if (hwLabel === 'vaapi') hwLabel = t('hardsub.hwVaapi');
        else if (hwLabel === 'videotoolbox') hwLabel = t('hardsub.hwVt');

        switch (payload.errorType) {
          case 'hw_unsupported':
            return t('hardsub.errHwUnsupported', { codec: codecLabel, hw: hwLabel });
          case 'disk_full':
            return t('hardsub.errDiskFull');
          case 'permission_denied':
            return t('hardsub.errPermissionDenied');
          case 'corrupt_input':
            return t('hardsub.errCorruptInput');
          case 'subtitle_filter':
            return t('hardsub.errSubtitleFilter');
          case 'out_of_memory':
            return t('hardsub.errOutOfMemory');
          case 'signal':
            return t('hardsub.errSignalTerminated');
          case 'generic':
            return t('hardsub.errGenericEncode', { code: payload.exitCode ?? '?' });
        }
      }
    } catch {
      // Not JSON, continue with raw message
    }
    return raw;
  }
}

export const hardsubController = new HardsubController();
(window as any).hardsubController = hardsubController;
