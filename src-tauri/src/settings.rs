use serde::{Serialize, Deserialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock, RwLock};
use crate::translation::provider::AiProvider;

static SETTINGS_LOCK: RwLock<()> = RwLock::new(());
type LogSink = Arc<dyn Fn(&str) + Send + Sync>;
static LOG_SINK: OnceLock<LogSink> = OnceLock::new();

pub fn register_log_sink(sink: LogSink) {
    let _ = LOG_SINK.set(sink);
}

fn log_warn(message: &str) {
    match LOG_SINK.get() {
        Some(sink) => sink(message),
        None => eprintln!("[SETTINGS] {}", message),
    }
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct WhisperSettings {
    pub selected_backend: String, // "Standard", "Vulkan", "OpenVINO", "CUDA"
    #[serde(rename = "modelsDir", alias = "cloneDir")]
    pub models_dir: String,
    #[serde(deserialize_with = "deserialize_i32_lenient")]
    pub threads: i32,
    #[serde(deserialize_with = "deserialize_i32_lenient")]
    pub processors: i32,
    #[serde(deserialize_with = "deserialize_i32_lenient")]
    pub offset_t: i32,
    #[serde(deserialize_with = "deserialize_i32_lenient")]
    pub duration: i32,
    #[serde(deserialize_with = "deserialize_i32_lenient")]
    pub max_context: i32,
    #[serde(deserialize_with = "deserialize_i32_lenient")]
    pub max_len: i32,
    pub split_word: bool,
    #[serde(deserialize_with = "deserialize_i32_lenient")]
    pub best_of: i32,
    #[serde(deserialize_with = "deserialize_i32_lenient")]
    pub beam_size: i32,
    #[serde(deserialize_with = "deserialize_i32_lenient")]
    pub audio_ctx: i32,
    #[serde(deserialize_with = "deserialize_f64_lenient")]
    pub word_thold: f64,
    #[serde(deserialize_with = "deserialize_f64_lenient")]
    pub entropy_thold: f64,
    #[serde(deserialize_with = "deserialize_f64_lenient")]
    pub logprob_thold: f64,
    #[serde(deserialize_with = "deserialize_f64_lenient")]
    pub no_speech_thold: f64,
    #[serde(deserialize_with = "deserialize_f64_lenient")]
    pub temperature: f64,
    #[serde(deserialize_with = "deserialize_f64_lenient")]
    pub temperature_inc: f64,
    pub debug_mode: bool,
    pub translate: bool,
    pub diarize: bool,
    pub tiny_diarize: bool,
    pub no_fallback: bool,
    pub flash_attn: bool,
    pub output_txt: bool,
    pub output_vtt: bool,
    pub output_srt: bool,
    pub output_lrc: bool,
    pub no_prints: bool,
    pub print_colors: bool,
    pub print_progress: bool,
    pub language: String,
    pub prompt: String,
    pub carry_prompt: bool,
    pub model_path: String,
    pub input_file: String,
    pub ov_device: String,
    pub dtw_enabled: bool,
    pub log_score: bool,
    #[serde(deserialize_with = "deserialize_i32_lenient")]
    pub device_id: i32,
    pub vad: bool,
    pub vad_model: String,
    #[serde(deserialize_with = "deserialize_f64_lenient")]
    pub vad_thold: f64,
    #[serde(deserialize_with = "deserialize_i32_lenient")]
    pub vad_min_speech: i32,
    #[serde(deserialize_with = "deserialize_i32_lenient")]
    pub vad_min_sil: i32,
    #[serde(deserialize_with = "deserialize_f64_lenient")]
    pub vad_max_speech: f64,
    #[serde(deserialize_with = "deserialize_i32_lenient")]
    pub vad_speech_pad: i32,
    #[serde(deserialize_with = "deserialize_f64_lenient")]
    pub vad_overlap: f64,
    pub translate_ai_enabled: bool,
    pub translate_ai_provider: String,
    pub translate_ai_model: String,
    pub translate_ai_target_lang: String,
    pub translate_ai_providers: String,
    pub translate_ai_custom_prompt: String,
    pub translate_ai_polish: bool,
    #[serde(default = "default_translate_ai_temperature", deserialize_with = "deserialize_f64_lenient")]
    pub translate_ai_temperature: f64,
    #[serde(default = "default_translate_ai_batch_size", deserialize_with = "deserialize_i32_lenient")]
    pub translate_ai_batch_size: i32,
    #[serde(default = "default_output_dir_mode")]
    pub translate_output_dir_mode: String, // "input_dir" or "custom"
    #[serde(default)]
    pub translate_output_dir_path: String,
    #[serde(default = "default_engine_source")]
    pub ffmpeg_source: String, // "bundled" or "system"
    #[serde(default = "default_whisper_source")]
    pub whisper_source: String, // "bundled" or "system"
    #[serde(default = "default_output_dir_mode")]
    pub output_dir_mode: String, // "input_dir" or "custom"
    #[serde(default)]
    pub output_dir_path: String,
    #[serde(default = "default_ui_scale", deserialize_with = "deserialize_f64_lenient")]
    pub ui_scale: f64,
    #[serde(default = "default_theme")]
    pub theme: String,
    #[serde(default)]
    pub monochrome_canvas: bool,
    #[serde(default)]
    pub high_contrast: bool,
    #[serde(default)]
    pub close_to_tray: bool,
    #[serde(default = "default_auto_check_updates")]
    pub auto_check_updates: bool,
    #[serde(default = "default_ui_language")]
    pub ui_language: String,
    #[serde(default = "default_confidence_threshold", deserialize_with = "deserialize_i32_lenient")]
    pub confidence_threshold: i32,
    #[serde(default)]
    pub recent_spoken_languages: Vec<String>,
    #[serde(default)]
    pub recent_translation_targets: Vec<String>,
}

fn deserialize_i32_lenient<'de, D>(deserializer: D) -> Result<i32, D::Error>
where
    D: serde::Deserializer<'de>,
{
    #[derive(Deserialize)]
    #[serde(untagged)]
    enum IntOrString {
        Int(i32),
        Float(f64),
        String(String),
    }

    match IntOrString::deserialize(deserializer)? {
        IntOrString::Int(i) => Ok(i),
        IntOrString::Float(f) => Ok(f as i32),
        IntOrString::String(s) => {
            let trimmed = s.trim();
            if trimmed.is_empty() {
                return Ok(0);
            }
            trimmed.parse::<i32>().or_else(|_| trimmed.parse::<f64>().map(|f| f as i32)).map_err(serde::de::Error::custom)
        }
    }
}

fn deserialize_f64_lenient<'de, D>(deserializer: D) -> Result<f64, D::Error>
where
    D: serde::Deserializer<'de>,
{
    #[derive(Deserialize)]
    #[serde(untagged)]
    enum FloatOrString {
        Float(f64),
        String(String),
    }

    match FloatOrString::deserialize(deserializer)? {
        FloatOrString::Float(f) => Ok(f),
        FloatOrString::String(s) => {
            let trimmed = s.trim();
            if trimmed.is_empty() {
                return Ok(0.0);
            }
            trimmed.parse::<f64>().map_err(serde::de::Error::custom)
        }
    }
}

pub const fn is_unbundled_build() -> bool {
    cfg!(feature = "unbundled")
}

fn default_engine_source() -> String {
    if is_unbundled_build() {
        "system".to_string()
    } else {
        "bundled".to_string()
    }
}

fn default_theme() -> String {
    "royal-blue".to_string()
}

fn default_ui_scale() -> f64 {
    1.0
}

fn default_whisper_source() -> String {
    default_engine_source()
}

fn default_output_dir_mode() -> String {
    "input_dir".to_string()
}

fn default_translate_ai_temperature() -> f64 {
    0.3
}

fn default_translate_ai_batch_size() -> i32 {
    30
}

fn default_ui_language() -> String {
    "en".to_string()
}

fn default_confidence_threshold() -> i32 {
    70
}

fn default_auto_check_updates() -> bool {
    true
}

impl Default for WhisperSettings {
    fn default() -> Self {
        Self::default_settings()
    }
}

impl WhisperSettings {
    pub fn default_settings() -> Self {
        let default_models = resolve_default_models_dir().to_string_lossy().to_string();

        WhisperSettings {
            selected_backend: "Standard".to_string(),
            models_dir: default_models,
            threads: 4,
            processors: 1,
            offset_t: 0,
            duration: 0,
            max_context: -1,
            max_len: 0,
            split_word: false,
            best_of: 2,
            beam_size: 2,
            audio_ctx: 0,
            word_thold: 0.01,
            entropy_thold: 2.40,
            logprob_thold: -1.00,
            no_speech_thold: 0.60,
            temperature: 0.00,
            temperature_inc: 0.20,
            debug_mode: false,
            translate: false,
            diarize: false,
            tiny_diarize: false,
            no_fallback: false,
            flash_attn: true,
            output_txt: false,
            output_vtt: false,
            output_srt: true,
            output_lrc: false,
            no_prints: false,
            print_colors: false,
            print_progress: false,
            language: "auto".to_string(),
            prompt: "".to_string(),
            carry_prompt: false,
            model_path: "ggml-base.en.bin".to_string(),
            input_file: "".to_string(),
            ov_device: "CPU".to_string(),
            dtw_enabled: false,
            log_score: false,
            device_id: 0,
            vad: false,
            vad_model: "".to_string(),
            vad_thold: 0.35,
            vad_min_speech: 250,
            vad_min_sil: 400,
            vad_max_speech: 30.0,
            vad_speech_pad: 250,
            vad_overlap: 0.10,
            translate_ai_enabled: false,
            translate_ai_provider: "".to_string(),
            translate_ai_model: "".to_string(),
            translate_ai_target_lang: "Persian".to_string(),
            translate_ai_providers: "[]".to_string(),
            translate_ai_custom_prompt: "".to_string(),
            translate_ai_polish: false,
            translate_ai_temperature: default_translate_ai_temperature(),
            translate_ai_batch_size: default_translate_ai_batch_size(),
            translate_output_dir_mode: default_output_dir_mode(),
            translate_output_dir_path: "".to_string(),
            ffmpeg_source: default_engine_source(),
            whisper_source: default_engine_source(),
            output_dir_mode: "input_dir".to_string(),
            output_dir_path: "".to_string(),
            ui_scale: 1.0,
            theme: "royal-blue".to_string(),
            monochrome_canvas: false,
            high_contrast: false,
            close_to_tray: false,
            auto_check_updates: true,
            ui_language: "en".to_string(),
            confidence_threshold: 70,
            recent_spoken_languages: Vec::new(),
            recent_translation_targets: Vec::new(),
        }
    }

    /// Resets all Whisper.cpp core engine, computation, decoding, output format,
    /// and Silero VAD parameters to factory defaults while preserving general
    /// app preferences (models_dir, output directories, UI theme/language/scale,
    /// and AI translation providers/credentials).
    pub fn reset_whisper_core_settings(&mut self) {
        let defaults = Self::default_settings();

        // Transcription & Decoding Strategy
        self.language = defaults.language;
        self.prompt = defaults.prompt;
        self.carry_prompt = defaults.carry_prompt;
        self.temperature = defaults.temperature;
        self.temperature_inc = defaults.temperature_inc;
        self.no_fallback = defaults.no_fallback;
        self.debug_mode = defaults.debug_mode;
        self.translate = defaults.translate;
        self.diarize = defaults.diarize;
        self.tiny_diarize = defaults.tiny_diarize;

        // Computation
        self.threads = defaults.threads;
        self.processors = defaults.processors;
        self.offset_t = defaults.offset_t;
        self.duration = defaults.duration;
        self.max_context = defaults.max_context;
        self.max_len = defaults.max_len;
        self.split_word = defaults.split_word;
        self.best_of = defaults.best_of;
        self.beam_size = defaults.beam_size;
        self.audio_ctx = defaults.audio_ctx;
        self.word_thold = defaults.word_thold;
        self.entropy_thold = defaults.entropy_thold;
        self.logprob_thold = defaults.logprob_thold;
        self.no_speech_thold = defaults.no_speech_thold;
        self.dtw_enabled = defaults.dtw_enabled;
        self.log_score = defaults.log_score;

        // Outputs & Logs
        self.output_txt = defaults.output_txt;
        self.output_vtt = defaults.output_vtt;
        self.output_srt = defaults.output_srt;
        self.output_lrc = defaults.output_lrc;
        self.no_prints = defaults.no_prints;
        self.print_colors = defaults.print_colors;
        self.print_progress = defaults.print_progress;

        // GPU Execution & Acceleration
        self.selected_backend = defaults.selected_backend;
        self.flash_attn = defaults.flash_attn;
        self.device_id = defaults.device_id;
        self.ov_device = defaults.ov_device;

        // Silero VAD: auto-enable with the highest installed VAD model when present in
        // models_dir so Reset Engine restores natural sentence segmentation cleanly without
        // failing transcription when no VAD model is downloaded yet.
        if let Some(best_vad) = crate::find_highest_vad_model(Path::new(&self.models_dir)) {
            self.vad = true;
            self.vad_model = best_vad;
        } else {
            self.vad = defaults.vad;
            self.vad_model = defaults.vad_model;
        }
        self.vad_thold = defaults.vad_thold;
        self.vad_min_speech = defaults.vad_min_speech;
        self.vad_min_sil = defaults.vad_min_sil;
        self.vad_max_speech = defaults.vad_max_speech;
        self.vad_speech_pad = defaults.vad_speech_pad;
        self.vad_overlap = defaults.vad_overlap;
    }

    /// Symmetric validation and sanitization executed on BOTH load and save
    pub fn sanitize_and_validate(&mut self) {
        self.theme = match self.theme.as_str() {
            "fire-orange" | "fire" => "fire-orange".to_string(),
            "cyber-blue" | "royal-blue" | "royal" => "royal-blue".to_string(),
            "ruby-red" | "ruby" | "carbon" => "ruby-red".to_string(),
            "emerald" => "emerald".to_string(),
            _ => "royal-blue".to_string(),
        };

        self.ui_language = match self.ui_language.as_str() {
            "fa" | "es" | "fr" | "de" | "zh" | "ja" | "ru" | "ar" | "pt" | "it" | "tr" | "ko" => {
                self.ui_language.clone()
            }
            _ => "en".to_string(),
        };

        let defaults = Self::default_settings();

        if !self.ui_scale.is_finite() || self.ui_scale <= 0.0 {
            self.ui_scale = defaults.ui_scale;
        }
        self.ui_scale = (self.ui_scale * 100.0).round() / 100.0;
        self.ui_scale = self.ui_scale.clamp(0.70, 1.60);

        if self.confidence_threshold <= 0 {
            self.confidence_threshold = default_confidence_threshold();
        }
        let clamped_conf = self.confidence_threshold.clamp(40, 95);
        self.confidence_threshold = (((clamped_conf + 2) / 5) * 5).clamp(40, 95);

        self.threads = self.threads.clamp(1, 256);
        self.processors = self.processors.clamp(1, 64);

        self.beam_size = self.beam_size.clamp(1, 8);
        self.best_of = self.best_of.clamp(1, 8);

        self.offset_t = self.offset_t.max(0);
        self.duration = self.duration.max(0);
        self.max_len = self.max_len.max(0);
        if self.max_context < -1 {
            self.max_context = -1;
        }
        self.audio_ctx = self.audio_ctx.clamp(0, 1500);
        self.device_id = self.device_id.max(0);

        self.vad_thold = if self.vad_thold.is_finite() { self.vad_thold } else { defaults.vad_thold }.clamp(0.0, 1.0);
        if self.vad_min_speech < 0 {
            self.vad_min_speech = defaults.vad_min_speech;
        }
        if self.vad_min_sil < 0 {
            self.vad_min_sil = defaults.vad_min_sil;
        }
        if !self.vad_max_speech.is_finite() || self.vad_max_speech <= 0.0 || self.vad_max_speech >= 1000.0 {
            self.vad_max_speech = defaults.vad_max_speech;
        } else {
            self.vad_max_speech = self.vad_max_speech.clamp(1.0, 300.0);
        }
        if self.vad_speech_pad < 0 {
            self.vad_speech_pad = defaults.vad_speech_pad;
        }
        self.vad_overlap = if self.vad_overlap.is_finite() { self.vad_overlap } else { defaults.vad_overlap }.clamp(0.0, 1.0);

        self.temperature = if self.temperature.is_finite() { self.temperature } else { defaults.temperature }.clamp(0.0, 2.0);
        self.temperature_inc = if self.temperature_inc.is_finite() { self.temperature_inc } else { defaults.temperature_inc }.clamp(0.0, 2.0);

        self.translate_ai_temperature = if self.translate_ai_temperature.is_finite() {
            (self.translate_ai_temperature * 100.0).round() / 100.0
        } else {
            defaults.translate_ai_temperature
        }
        .clamp(0.0, 2.0);
        self.translate_ai_batch_size = if self.translate_ai_batch_size <= 0 {
            defaults.translate_ai_batch_size
        } else {
            self.translate_ai_batch_size.clamp(1, 30)
        };
        if self.translate_output_dir_mode != "custom" {
            self.translate_output_dir_mode = default_output_dir_mode();
        }

        self.word_thold = if self.word_thold.is_finite() { self.word_thold } else { defaults.word_thold }.clamp(0.0, 1.0);
        self.no_speech_thold = if self.no_speech_thold.is_finite() { self.no_speech_thold } else { defaults.no_speech_thold }.clamp(0.0, 1.0);
        self.entropy_thold = if self.entropy_thold.is_finite() { self.entropy_thold } else { defaults.entropy_thold }.max(0.0);
        self.logprob_thold = if self.logprob_thold.is_finite() { self.logprob_thold } else { defaults.logprob_thold }.min(0.0);

        // Backend fallback
        if self.selected_backend.trim().is_empty() {
            self.selected_backend = "Standard".to_string();
        }

        // Models dir fallback
        if self.models_dir.trim().is_empty() {
            self.models_dir = resolve_default_models_dir().to_string_lossy().to_string();
        }

        // FFmpeg source fallback (unbundled builds always enforce "system")
        if is_unbundled_build()
            || (self.ffmpeg_source != "bundled" && self.ffmpeg_source != "system")
        {
            self.ffmpeg_source = default_engine_source();
        }

        // Whisper source fallback (unbundled builds always enforce "system")
        if is_unbundled_build()
            || (self.whisper_source != "bundled" && self.whisper_source != "system")
        {
            self.whisper_source = default_engine_source();
        }

        self.recent_spoken_languages = sanitize_recent_list(&self.recent_spoken_languages, true);
        self.recent_translation_targets = sanitize_recent_list(&self.recent_translation_targets, false);

        // Guarantee at least one user-facing output format remains enabled
        if !self.output_txt && !self.output_srt && !self.output_vtt && !self.output_lrc {
            self.output_srt = true;
        }
    }
}

/// Keeps at most 3 recent language entries, non-empty and deduplicated in
/// original order. Spoken-language entries are whisper codes -> lowercase.
fn sanitize_recent_list(raw: &[String], lowercase: bool) -> Vec<String> {
    let mut seen = std::collections::HashSet::new();
    let mut out = Vec::new();
    for value in raw {
        let cleaned = if lowercase { value.trim().to_lowercase() } else { value.trim().to_string() };
        if cleaned.is_empty() || (lowercase && cleaned == "auto") || !seen.insert(cleaned.clone()) {
            continue;
        }
        out.push(cleaned);
        if out.len() >= 3 {
            break;
        }
    }
    out
}

/// Resolves the default models directory cross-platform.
/// Defaults to `<HOME>/whisper-desktop/models`.
/// For backward compatibility:
/// 1. If `<HOME>/whisper-desktop/models` exists, uses it.
/// 2. If `<HOME>/whisper-desktop` (flat) exists, preserves it.
/// 3. If legacy `<HOME>/whisper.cpp/models` exists, falls back to it.
/// 4. If legacy `<HOME>/whisper.cpp` exists, falls back to it.
/// 5. Otherwise, defaults to `<HOME>/whisper-desktop/models`.
pub fn resolve_default_models_dir() -> PathBuf {
    let home = get_user_home_dir();
    let modern = home.join("whisper-desktop").join("models");
    let modern_flat = home.join("whisper-desktop");
    let legacy = home.join("whisper.cpp");
    let legacy_models = legacy.join("models");

    if modern.exists() {
        modern
    } else if modern_flat.exists() {
        modern_flat
    } else if legacy_models.exists() {
        legacy_models
    } else if legacy.exists() {
        legacy
    } else {
        modern
    }
}

#[derive(Deserialize, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
struct LegacyAppSettings {
    active_preset: Option<String>,
    safe: Option<WhisperSettings>,
    professional: Option<WhisperSettings>,
}

/// Resolve the current user's home directory cross-platform
pub fn get_user_home_dir() -> PathBuf {
    #[cfg(target_os = "windows")]
    {
        if let Ok(profile) = std::env::var("USERPROFILE") {
            if !profile.trim().is_empty() {
                return PathBuf::from(profile);
            }
        }
        if let (Ok(drive), Ok(path)) = (std::env::var("HOMEDRIVE"), std::env::var("HOMEPATH")) {
            let combined = format!("{}{}", drive, path);
            if !combined.trim().is_empty() {
                return PathBuf::from(combined);
            }
        }
        if let Ok(local_app_data) = std::env::var("LOCALAPPDATA") {
            if !local_app_data.trim().is_empty() {
                return PathBuf::from(local_app_data);
            }
        }
        if let Ok(app_data) = std::env::var("APPDATA") {
            if !app_data.trim().is_empty() {
                return PathBuf::from(app_data);
            }
        }
    }

    if let Ok(home) = std::env::var("HOME") {
        if !home.trim().is_empty() {
            return PathBuf::from(home);
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        if let Ok(xdg_data) = std::env::var("XDG_DATA_HOME") {
            if !xdg_data.trim().is_empty() {
                return PathBuf::from(xdg_data);
            }
        }
    }

    std::env::temp_dir()
}

pub fn get_settings_path() -> PathBuf {
    #[cfg(target_os = "windows")]
    {
        if let Ok(app_data) = std::env::var("APPDATA") {
            if !app_data.trim().is_empty() {
                let mut path = PathBuf::from(app_data);
                path.push("whisper-desktop");
                path.push("settings.json");
                return path;
            }
        }
        let mut path = get_user_home_dir();
        path.push("AppData");
        path.push("Roaming");
        path.push("whisper-desktop");
        path.push("settings.json");
        return path;
    }

    #[cfg(target_os = "macos")]
    {
        let mut path = get_user_home_dir();
        path.push("Library");
        path.push("Application Support");
        path.push("whisper-desktop");
        path.push("settings.json");
        return path;
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        if let Ok(xdg_config) = std::env::var("XDG_CONFIG_HOME") {
            if !xdg_config.trim().is_empty() {
                let mut path = PathBuf::from(xdg_config);
                path.push("whisper-desktop");
                path.push("settings.json");
                return path;
            }
        }
        let mut path = get_user_home_dir();
        path.push(".config");
        path.push("whisper-desktop");
        path.push("settings.json");
        path
    }
}

pub fn load_settings_from_path(path: &Path) -> WhisperSettings {
    let _guard = SETTINGS_LOCK.read().unwrap_or_else(|e| e.into_inner());

    if path.exists() {
        if let Ok(data) = fs::read_to_string(path) {
            // 1. Check for legacy format { activePreset, safe, professional }
            if let Ok(legacy) = serde_json::from_str::<LegacyAppSettings>(&data) {
                if legacy.safe.is_some() || legacy.professional.is_some() {
                    let is_pro = legacy
                        .active_preset
                        .as_deref()
                        .unwrap_or("safe")
                        .to_lowercase()
                        == "professional";
                    let mut settings = if is_pro {
                        legacy.professional.or(legacy.safe).unwrap_or_default()
                    } else {
                        legacy.safe.or(legacy.professional).unwrap_or_default()
                    };

                    settings.sanitize_and_validate();

                    // Release read lock before persisting migrated flat file
                    drop(_guard);
                    if let Err(e) = save_settings_to_path(path, &settings) {
                        log_warn(&format!(
                            "Failed to persist migrated settings to {}: {}",
                            path.display(),
                            e
                        ));
                    }
                    return settings;
                }
            }

            // 2. Direct flat WhisperSettings format (with struct-level #[serde(default)] for missing fields)
            if let Ok(mut settings) = serde_json::from_str::<WhisperSettings>(&data) {
                settings.sanitize_and_validate();
                return settings;
            } else {
                log_warn(&format!(
                    "Could not parse settings from {}. Using defaults for this session; the existing file was NOT overwritten.",
                    path.display()
                ));
            }
        }
    }

    let mut default = WhisperSettings::default_settings();
    default.sanitize_and_validate();

    // Only persist defaults when no settings file exists at all. If a file
    // exists but failed to parse, leave it on disk so the user (or a future
    // migration) can recover it instead of destroying their configuration.
    if !path.exists() {
        drop(_guard);
        if let Err(e) = save_settings_to_path(path, &default) {
            log_warn(&format!(
                "Failed to persist default settings to {}: {}",
                path.display(),
                e
            ));
        }
    }
    default
}

pub fn atomic_replace_file(from: &Path, to: &Path) -> std::io::Result<()> {
    #[cfg(not(windows))]
    {
        fs::rename(from, to)
    }
    #[cfg(windows)]
    {
        if fs::rename(from, to).is_ok() {
            return Ok(());
        }
        let backup_path = to.with_extension(format!("bak.{}", std::process::id()));
        let _ = fs::remove_file(&backup_path);

        let mut backoff = std::time::Duration::from_millis(15);
        for _ in 0..5 {
            if fs::rename(to, &backup_path).is_ok() {
                let move_res = fs::rename(from, to);
                if move_res.is_err() {
                    let _ = fs::rename(&backup_path, to);
                    return move_res;
                }
                let _ = fs::remove_file(&backup_path);
                return Ok(());
            }
            std::thread::sleep(backoff);
            backoff *= 2;
        }
        // Fallback if renaming is blocked by AV / file locks
        fs::copy(from, to)?;
        let _ = fs::remove_file(from);
        Ok(())
    }
}

pub fn save_settings_to_path(path: &Path, settings: &WhisperSettings) -> Result<(), String> {
    let _guard = SETTINGS_LOCK.write().unwrap_or_else(|e| e.into_inner());

    let mut sanitized = settings.clone();
    sanitized.sanitize_and_validate();
    sanitized.translate_ai_providers = sanitize_providers(&sanitized.translate_ai_providers);

    if let Some(parent) = path.parent() {
        if !parent.exists() {
            fs::create_dir_all(parent).map_err(|e| {
                format!(
                    "Failed to create settings directory {}: {}",
                    parent.display(),
                    e
                )
            })?;
        }
    }

    let data = serde_json::to_string_pretty(&sanitized)
        .map_err(|e| format!("Failed to serialize settings: {}", e))?;

    // Atomic write: stage into a sibling .tmp file then rename over the target,
    // so a crash mid-write can never leave a truncated settings file behind.
    let tmp_path = path.with_file_name({
        let mut name = path.file_name().unwrap_or_default().to_os_string();
        name.push(format!(".tmp.{}", std::process::id()));
        name
    });

    fs::write(&tmp_path, data).map_err(|e| {
        format!(
            "Failed to write settings temp file {}: {}",
            tmp_path.display(),
            e
        )
    })?;

    match atomic_replace_file(&tmp_path, path) {
        Ok(()) => Ok(()),
        Err(e) => {
            let _ = fs::remove_file(&tmp_path);
            Err(format!(
                "Failed to write settings file {}: {}",
                path.display(),
                e
            ))
        }
    }
}

pub fn load_settings_file() -> WhisperSettings {
    load_settings_from_path(&get_settings_path())
}

/// Serializes every settings WRITE in this process. Two independent writers
/// exist: the frontend `save_settings` command and the translation module's
/// reactive limit-persistence. Without mutual exclusion their
/// load-modify-save cycles interleave and silently drop the other side's
/// update (e.g. a freshly learned model context window).
static SETTINGS_WRITE_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

pub(crate) fn with_settings_write_lock<T>(f: impl FnOnce() -> T) -> T {
    let guard = SETTINGS_WRITE_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let out = f();
    drop(guard);
    out
}

pub fn save_settings_file(settings: &WhisperSettings) -> Result<(), String> {
    with_settings_write_lock(|| save_settings_to_path(&get_settings_path(), settings))
}

/// Load-modify-save under one lock, for callers that must not lose
/// concurrent frontend writes between reading and writing.
/// Only persists to disk if the `mutate` closure returns `Ok(_)`.
pub(crate) fn update_settings_locked<T, E>(
    mutate: impl FnOnce(&mut WhisperSettings) -> Result<T, E>,
) -> Result<T, String>
where
    E: std::fmt::Display,
{
    with_settings_write_lock(|| {
        let mut settings = load_settings_from_path(&get_settings_path());
        let out = mutate(&mut settings).map_err(|e| e.to_string())?;
        save_settings_to_path(&get_settings_path(), &settings)?;
        Ok(out)
    })
}

/// Strip api_key from providers that use keyring before persisting to disk
fn sanitize_providers(providers_json: &str) -> String {
    if let Ok(mut providers) = serde_json::from_str::<Vec<AiProvider>>(providers_json) {
        for p in &mut providers {
            if p.use_keyring {
                p.api_key = "__KEYRING__".to_string();
            }
        }
        serde_json::to_string(&providers).unwrap_or_else(|_| providers_json.to_string())
    } else if let Ok(mut val) = serde_json::from_str::<serde_json::Value>(providers_json) {
        if let Some(arr) = val.as_array_mut() {
            for item in arr {
                if let Some(obj) = item.as_object_mut() {
                    let uses_keyring = obj
                        .get("useKeyring")
                        .or_else(|| obj.get("use_keyring"))
                        .and_then(|v| v.as_bool())
                        .unwrap_or(false);
                    if uses_keyring {
                        obj.insert("apiKey".to_string(), serde_json::Value::String("__KEYRING__".to_string()));
                    }
                }
            }
            serde_json::to_string(&val).unwrap_or_else(|_| providers_json.to_string())
        } else {
            providers_json.to_string()
        }
    } else {
        providers_json.to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn provider_json(key: &str, keyring: bool) -> String {
        format!(
            r#"{{"name":"openai","baseUrl":"https://x","apiKey":"{}","apiFormat":"Chat completions","useKeyring":{},"models":[]}}"#,
            key, keyring
        )
    }

    fn temp_test_file(prefix: &str) -> PathBuf {
        let ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let mut p = std::env::temp_dir();
        p.push(format!("whisper_test_{}_{}.json", prefix, ts));
        p
    }

    #[test]
    fn sanitize_replaces_keyring_api_key_with_marker() {
        let providers = format!("[{}]", provider_json("sk-secret123", true));
        let out = sanitize_providers(&providers);
        assert!(out.contains("__KEYRING__"));
        assert!(!out.contains("sk-secret123"));
    }

    #[test]
    fn sanitize_keeps_plain_api_key() {
        let providers = format!("[{}]", provider_json("sk-visible", false));
        let out = sanitize_providers(&providers);
        assert!(out.contains("sk-visible"));
    }

    #[test]
    fn sanitize_preserves_custom_json_fields_and_masks_key() {
        let custom_json = r#"[{"name":"custom","baseUrl":"https://custom","apiKey":"secret_raw","useKeyring":true,"extraField":123}]"#;
        let out = sanitize_providers(custom_json);
        assert!(out.contains("__KEYRING__"));
        assert!(!out.contains("secret_raw"));
        assert!(out.contains("extraField"));
    }

    #[test]
    fn keyring_marker_survives_roundtrip() {
        let providers = format!("[{}]", provider_json("sk-secret", true));
        let sanitized = sanitize_providers(&providers);
        let parsed: Vec<AiProvider> = serde_json::from_str(&sanitized).unwrap();
        assert_eq!(parsed[0].api_key, "__KEYRING__");
        assert!(parsed[0].use_keyring);
    }

    #[test]
    fn missing_fields_automatically_filled_with_defaults_without_data_loss() {
        let temp_path = temp_test_file("missing_fields");
        // Simulated old version config containing only 3 fields
        let minimal_old_json = r#"{
            "modelsDir": "/custom/my-models-dir",
            "threads": 12,
            "selectedBackend": "CUDA"
        }"#;
        fs::write(&temp_path, minimal_old_json).unwrap();

        let loaded = load_settings_from_path(&temp_path);
        assert_eq!(loaded.models_dir, "/custom/my-models-dir");
        assert_eq!(loaded.threads, 12);
        assert_eq!(loaded.selected_backend, "CUDA");
        // All unprovided fields must have default safe values without failing
        assert_eq!(loaded.beam_size, 2);
        assert_eq!(loaded.best_of, 2);
        assert!(!loaded.vad);
        assert_eq!(loaded.vad_thold, 0.35);
        assert_eq!(loaded.vad_min_sil, 400);
        assert_eq!(loaded.vad_speech_pad, 250);
        assert_eq!(loaded.vad_overlap, 0.10);
        assert!(loaded.flash_attn);

        let _ = fs::remove_file(&temp_path);
    }

    #[test]
    fn legacy_nested_format_auto_migrates_active_profile_and_persists_flat() {
        let temp_path = temp_test_file("legacy_migration");
        let legacy_json = r#"{
            "activePreset": "professional",
            "safe": {
                "threads": 2,
                "beamSize": 4
            },
            "professional": {
                "modelsDir": "/custom/pro-models",
                "threads": 8,
                "vad": true,
                "beamSize": 8
            }
        }"#;
        fs::write(&temp_path, legacy_json).unwrap();

        let loaded = load_settings_from_path(&temp_path);
        assert_eq!(loaded.models_dir, "/custom/pro-models");
        assert_eq!(loaded.threads, 8);
        assert!(loaded.vad);
        assert_eq!(loaded.beam_size, 8);

        // Verify the file was converted to a clean flat structure on disk
        let persisted_text = fs::read_to_string(&temp_path).unwrap();
        assert!(!persisted_text.contains("\"activePreset\""));
        assert!(!persisted_text.contains("\"safe\":"));
        assert!(!persisted_text.contains("\"professional\":"));

        let _ = fs::remove_file(&temp_path);
    }

    #[test]
    fn symmetric_clamping_and_sanitization_on_save_and_load() {
        let temp_path = temp_test_file("bounds");
        let mut s = WhisperSettings::default_settings();
        s.threads = -10;
        s.beam_size = 999;
        s.best_of = -5;
        s.vad_thold = -2.5;
        s.vad_overlap = 5.0;
        s.temperature = -1.0;
        s.temperature_inc = 42.0;
        s.word_thold = 7.5;
        s.no_speech_thold = -3.0;
        s.entropy_thold = -9.9;
        s.logprob_thold = 4.2;
        s.offset_t = -100;
        s.device_id = -1;
        s.ffmpeg_source = "hack".to_string();
        s.whisper_source = "hack".to_string();

        save_settings_to_path(&temp_path, &s).unwrap();

        let loaded = load_settings_from_path(&temp_path);
        assert_eq!(loaded.threads, 1);
        assert_eq!(loaded.beam_size, 8);
        assert_eq!(loaded.best_of, 1);
        assert_eq!(loaded.vad_thold, 0.0);
        assert_eq!(loaded.vad_overlap, 1.0);
        assert_eq!(loaded.temperature, 0.0);
        assert_eq!(loaded.temperature_inc, 2.0);
        assert_eq!(loaded.word_thold, 1.0);
        assert_eq!(loaded.no_speech_thold, 0.0);
        assert_eq!(loaded.entropy_thold, 0.0);
        assert_eq!(loaded.logprob_thold, 0.0);
        assert_eq!(loaded.offset_t, 0);
        assert_eq!(loaded.device_id, 0);
        assert_eq!(loaded.ffmpeg_source, default_engine_source());
        assert_eq!(loaded.whisper_source, default_engine_source());

        let _ = fs::remove_file(&temp_path);
    }

    #[test]
    fn unbundled_build_enforces_system_engine_sources() {
        let mut s = WhisperSettings::default_settings();
        s.ffmpeg_source = "bundled".to_string();
        s.whisper_source = "bundled".to_string();
        s.sanitize_and_validate();

        if is_unbundled_build() {
            assert_eq!(s.ffmpeg_source, "system");
            assert_eq!(s.whisper_source, "system");
        } else {
            assert_eq!(s.ffmpeg_source, "bundled");
            assert_eq!(s.whisper_source, "bundled");
        }
    }

    #[test]
    fn failed_save_leaves_no_tmp_file_and_preserves_target() {
        let temp_path = temp_test_file("atomic");
        save_settings_to_path(&temp_path, &WhisperSettings::default_settings()).unwrap();
        assert!(temp_path.exists());

        // Make the final rename impossible: target is now a directory.
        fs::remove_file(&temp_path).unwrap();
        fs::create_dir(&temp_path).unwrap();

        let result = save_settings_to_path(&temp_path, &WhisperSettings::default_settings());
        assert!(result.is_err());

        let tmp_path = temp_path.with_file_name({
            let mut name = temp_path.file_name().unwrap().to_os_string();
            name.push(".tmp");
            name
        });
        assert!(
            !tmp_path.exists(),
            "stale .tmp file left behind after failed rename"
        );
        assert!(temp_path.is_dir(), "existing target was clobbered");

        fs::remove_dir(&temp_path).unwrap();
    }

    #[test]
    fn log_warn_does_not_panic_without_registered_sink() {
        log_warn("sink-less warning smoke test");
    }

    #[test]
    fn corrupt_json_gracefully_falls_back_to_defaults() {
        let temp_path = temp_test_file("corrupt");
        fs::write(&temp_path, "{ broken_json: ").unwrap();

        let loaded = load_settings_from_path(&temp_path);
        assert_eq!(loaded.selected_backend, "Standard");
        assert_eq!(loaded.threads, 4);
        assert_eq!(loaded.beam_size, 2);
        assert_eq!(loaded.best_of, 2);

        let _ = fs::remove_file(&temp_path);
    }

    #[test]
    fn update_settings_locked_aborts_write_on_err() {
        let result = update_settings_locked(|_settings| {
            Err::<(), &str>("simulated error during mutation")
        });
        assert!(result.is_err());
        assert!(result.unwrap_err().contains("simulated error"));
    }

    #[test]
    fn settings_path_ends_with_whisper_desktop_settings_json() {
        let path = get_settings_path();
        let path_str = path.to_string_lossy();
        assert!(path_str.ends_with("settings.json"));
        assert!(path_str.contains("whisper-desktop"));
        assert!(!path_str.contains("whisper-manager-desktop"));

        let home = get_user_home_dir();
        assert!(!home.as_os_str().is_empty());
    }

    #[test]
    fn test_ui_scale_sanitization_and_persistence() {
        let mut settings = WhisperSettings::default_settings();
        assert_eq!(settings.ui_scale, 1.0);

        // Test low boundary clamping
        settings.ui_scale = 0.2;
        settings.sanitize_and_validate();
        assert_eq!(settings.ui_scale, 0.70);

        // Test high boundary clamping
        settings.ui_scale = 2.5;
        settings.sanitize_and_validate();
        assert_eq!(settings.ui_scale, 1.60);

        // Test NaN / negative fallback
        settings.ui_scale = f64::NAN;
        settings.sanitize_and_validate();
        assert_eq!(settings.ui_scale, 1.0);

        // Test persistence roundtrip
        let temp_path = temp_test_file("ui_scale_test");
        settings.ui_scale = 1.15;
        save_settings_to_path(&temp_path, &settings).unwrap();

        let loaded = load_settings_from_path(&temp_path);
        assert!((loaded.ui_scale - 1.15).abs() < 1e-6);

        let _ = fs::remove_file(&temp_path);

        // Test lenient deserialization from string format (e.g. "1.25")
        let json_str = r#"{"uiScale": "1.25"}"#;
        let parsed: WhisperSettings = serde_json::from_str(json_str).unwrap();
        assert_eq!(parsed.ui_scale, 1.25);
    }

    #[test]
    fn test_theme_sanitization_and_persistence() {
        let mut settings = WhisperSettings::default_settings();
        assert_eq!(settings.theme, "royal-blue");

        // Invalid theme value fallback
        settings.theme = "invalid-neon-theme".to_string();
        settings.sanitize_and_validate();
        assert_eq!(settings.theme, "royal-blue");

        // Legacy cyber-blue theme migration
        settings.theme = "cyber-blue".to_string();
        settings.sanitize_and_validate();
        assert_eq!(settings.theme, "royal-blue");

        // Legacy royal alias migration
        settings.theme = "royal".to_string();
        settings.sanitize_and_validate();
        assert_eq!(settings.theme, "royal-blue");

        // Valid fire-orange theme
        settings.theme = "fire-orange".to_string();
        settings.sanitize_and_validate();
        assert_eq!(settings.theme, "fire-orange");

        // Legacy fire theme migration
        settings.theme = "fire".to_string();
        settings.sanitize_and_validate();
        assert_eq!(settings.theme, "fire-orange");

        // Valid ruby-red theme
        settings.theme = "ruby-red".to_string();
        settings.sanitize_and_validate();
        assert_eq!(settings.theme, "ruby-red");

        // Legacy ruby alias migration
        settings.theme = "ruby".to_string();
        settings.sanitize_and_validate();
        assert_eq!(settings.theme, "ruby-red");

        // Legacy carbon theme migration to ruby-red
        settings.theme = "carbon".to_string();
        settings.sanitize_and_validate();
        assert_eq!(settings.theme, "ruby-red");

        // Valid emerald theme
        settings.theme = "emerald".to_string();
        settings.sanitize_and_validate();
        assert_eq!(settings.theme, "emerald");

        // Test persistence roundtrip
        let temp_path = temp_test_file("theme_test");
        save_settings_to_path(&temp_path, &settings).unwrap();

        let loaded = load_settings_from_path(&temp_path);
        assert_eq!(loaded.theme, "emerald");

        let _ = fs::remove_file(&temp_path);
    }

    #[test]
    fn test_ui_language_sanitization_and_persistence() {
        let mut settings = WhisperSettings::default_settings();
        assert_eq!(settings.ui_language, "en");

        // Invalid language fallback
        settings.ui_language = "unsupported_xyz".to_string();
        settings.sanitize_and_validate();
        assert_eq!(settings.ui_language, "en");

        // Valid living world languages
        let supported = [
            "en", "fa", "es", "fr", "de", "zh", "ja", "ru", "ar", "pt", "it", "tr", "ko",
        ];
        for lang in &supported {
            settings.ui_language = lang.to_string();
            settings.sanitize_and_validate();
            assert_eq!(&settings.ui_language, lang);
        }

        // Test persistence roundtrip
        let temp_path = temp_test_file("ui_language_test");
        settings.ui_language = "ar".to_string();
        save_settings_to_path(&temp_path, &settings).unwrap();

        let loaded = load_settings_from_path(&temp_path);
        assert_eq!(loaded.ui_language, "ar");

        let _ = fs::remove_file(&temp_path);
    }

    #[test]
    fn test_monochrome_canvas_sanitization_and_persistence() {
        let mut settings = WhisperSettings::default_settings();
        assert!(!settings.monochrome_canvas);

        let temp_path = temp_test_file("monochrome_canvas_test");
        settings.monochrome_canvas = true;
        save_settings_to_path(&temp_path, &settings).unwrap();

        let loaded = load_settings_from_path(&temp_path);
        assert!(loaded.monochrome_canvas);

        let _ = fs::remove_file(&temp_path);
    }

    #[test]
    fn test_high_contrast_sanitization_and_persistence() {
        let mut settings = WhisperSettings::default_settings();
        assert!(!settings.high_contrast);

        let temp_path = temp_test_file("high_contrast_test");
        settings.high_contrast = true;
        save_settings_to_path(&temp_path, &settings).unwrap();

        let loaded = load_settings_from_path(&temp_path);
        assert!(loaded.high_contrast);

        // Missing field in legacy settings JSON must safely default to false
        let legacy: WhisperSettings = serde_json::from_str(r#"{"theme":"royal-blue"}"#).unwrap();
        assert!(!legacy.high_contrast);

        let _ = fs::remove_file(&temp_path);
    }

    #[test]
    fn test_default_models_dir_resolution() {
        let home = get_user_home_dir();
        let modern = home.join("whisper-desktop").join("models");
        let modern_flat = home.join("whisper-desktop");
        let legacy = home.join("whisper.cpp");
        let legacy_models = legacy.join("models");
        let resolved = resolve_default_models_dir();

        if modern.exists() {
            assert_eq!(resolved, modern);
        } else if modern_flat.exists() {
            assert_eq!(resolved, modern_flat);
        } else if legacy_models.exists() {
            assert_eq!(resolved, legacy_models);
        } else if legacy.exists() {
            assert_eq!(resolved, legacy);
        } else {
            assert_eq!(resolved, modern);
        }

        let defaults = WhisperSettings::default_settings();
        assert_eq!(defaults.models_dir, resolved.to_string_lossy());
    }

    #[test]
    fn test_recent_languages_sanitization() {
        let raw_spoken = vec![
            "en".to_string(),
            "auto".to_string(),
            "FA".to_string(),
            "en".to_string(),
            "".to_string(),
            "de".to_string(),
            "fr".to_string(),
        ];
        let sanitized_spoken = sanitize_recent_list(&raw_spoken, true);
        assert_eq!(sanitized_spoken, vec!["en", "fa", "de"]);

        let raw_targets = vec![
            "Persian".to_string(),
            "English".to_string(),
            "Persian".to_string(),
            "".to_string(),
            "German".to_string(),
            "French".to_string(),
        ];
        let sanitized_targets = sanitize_recent_list(&raw_targets, false);
        assert_eq!(sanitized_targets, vec!["Persian", "English", "German"]);
    }

    #[test]
    fn test_reset_whisper_core_settings_preserves_user_preferences() {
        let mut settings = WhisperSettings::default_settings();
        // Modify user preferences
        settings.models_dir = "/custom/models/path".to_string();
        settings.theme = "ruby-red".to_string();
        settings.monochrome_canvas = true;
        settings.high_contrast = true;
        settings.ui_language = "fa".to_string();
        settings.ui_scale = 1.25;
        settings.confidence_threshold = 85;
        settings.auto_check_updates = false;
        settings.output_dir_path = "/custom/output".to_string();
        settings.translate_ai_providers = "[{\"name\":\"custom-ai\",\"apiKey\":\"secret\"}]".to_string();
        settings.translate_ai_provider = "custom-ai".to_string();
        settings.model_path = "ggml-medium.bin".to_string();

        // Modify engine parameters
        settings.threads = 12;
        settings.beam_size = 8;
        settings.temperature = 0.8;
        settings.vad_thold = 0.9;
        settings.output_srt = false;
        settings.output_vtt = true;
        settings.selected_backend = "CUDA".to_string();

        // Perform reset
        settings.reset_whisper_core_settings();

        // Engine settings are back to defaults
        assert_eq!(settings.threads, 4);
        assert_eq!(settings.beam_size, 2);
        assert_eq!(settings.best_of, 2);
        assert_eq!(settings.max_len, 0);
        assert_eq!(settings.temperature, 0.0);
        assert_eq!(settings.vad_thold, 0.35);
        assert_eq!(settings.vad_min_sil, 400);
        assert_eq!(settings.vad_speech_pad, 250);
        assert!(!settings.vad);
        assert_eq!(settings.output_srt, true);
        assert_eq!(settings.output_vtt, false);
        assert_eq!(settings.selected_backend, "Standard");

        // User preferences and credentials remain intact!
        assert_eq!(settings.models_dir, "/custom/models/path");
        assert_eq!(settings.theme, "ruby-red");
        assert!(settings.monochrome_canvas);
        assert!(settings.high_contrast);
        assert_eq!(settings.ui_language, "fa");
        assert_eq!(settings.ui_scale, 1.25);
        assert_eq!(settings.confidence_threshold, 85);
        assert_eq!(settings.auto_check_updates, false);
        assert_eq!(settings.output_dir_path, "/custom/output");
        assert_eq!(settings.translate_ai_providers, "[{\"name\":\"custom-ai\",\"apiKey\":\"secret\"}]");
        assert_eq!(settings.translate_ai_provider, "custom-ai");
        assert_eq!(settings.model_path, "ggml-medium.bin");
    }

    #[test]
    fn test_reset_whisper_core_settings_auto_enables_vad_when_model_exists() {
        let ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let temp_dir = std::env::temp_dir().join(format!("whisper_reset_vad_{}", ts));
        fs::create_dir_all(&temp_dir).unwrap();
        fs::write(temp_dir.join("ggml-silero-v6.2.0.bin"), b"stub").unwrap();
        fs::write(temp_dir.join("ggml-silero-vad-v6.2.3.bin"), b"stub").unwrap();

        let mut settings = WhisperSettings::default_settings();
        settings.models_dir = temp_dir.to_string_lossy().to_string();
        settings.vad = false;
        settings.vad_model = "ggml-silero-v6.2.0.bin".to_string();
        settings.beam_size = 8;
        settings.best_of = 8;
        settings.vad_thold = 0.7;
        settings.vad_min_sil = 100;
        settings.vad_speech_pad = 30;

        settings.reset_whisper_core_settings();

        assert!(settings.vad);
        assert_eq!(settings.vad_model, "ggml-silero-vad-v6.2.3.bin");
        assert_eq!(settings.beam_size, 2);
        assert_eq!(settings.best_of, 2);
        assert_eq!(settings.vad_thold, 0.35);
        assert_eq!(settings.vad_min_sil, 400);
        assert_eq!(settings.vad_speech_pad, 250);

        let _ = fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_sanitize_enforces_at_least_one_output_format() {
        let mut settings = WhisperSettings::default_settings();
        settings.output_txt = false;
        settings.output_srt = false;
        settings.output_vtt = false;
        settings.output_lrc = false;

        settings.sanitize_and_validate();

        assert!(settings.output_srt, "SRT must be re-enabled when all output formats are disabled");
        assert!(!settings.output_txt);
        assert!(!settings.output_vtt);
        assert!(!settings.output_lrc);

        // Preserve valid non-SRT selection (e.g., VTT only)
        settings.output_srt = false;
        settings.output_vtt = true;
        settings.sanitize_and_validate();
        assert!(!settings.output_srt);
        assert!(settings.output_vtt);
    }

    #[test]
    fn test_confidence_threshold_defaults_and_clamping() {
        let mut settings: WhisperSettings = serde_json::from_str(r#"{"theme":"emerald"}"#).unwrap();
        assert_eq!(settings.confidence_threshold, 70);

        settings.confidence_threshold = 0;
        settings.sanitize_and_validate();
        assert_eq!(settings.confidence_threshold, 70);

        settings.confidence_threshold = 20;
        settings.sanitize_and_validate();
        assert_eq!(settings.confidence_threshold, 40);

        settings.confidence_threshold = 120;
        settings.sanitize_and_validate();
        assert_eq!(settings.confidence_threshold, 95);

        settings.confidence_threshold = 73;
        settings.sanitize_and_validate();
        assert_eq!(settings.confidence_threshold, 75);

        settings.confidence_threshold = 72;
        settings.sanitize_and_validate();
        assert_eq!(settings.confidence_threshold, 70);

        let from_str: WhisperSettings = serde_json::from_str(r#"{"confidenceThreshold":"80"}"#).unwrap();
        assert_eq!(from_str.confidence_threshold, 80);
    }

    #[test]
    fn test_auto_check_updates_defaults_true_and_respects_explicit_false() {
        let missing: WhisperSettings = serde_json::from_str(r#"{"theme":"royal-blue"}"#).unwrap();
        assert!(missing.auto_check_updates);

        let disabled: WhisperSettings = serde_json::from_str(r#"{"autoCheckUpdates":false}"#).unwrap();
        assert!(!disabled.auto_check_updates);
    }

    #[test]
    fn test_sanitize_recovers_non_finite_float_fields_from_nan_or_infinity() {
        let json = r#"{
            "uiScale": "NaN",
            "vadThold": "NaN",
            "vadMaxSpeech": "NaN",
            "vadOverlap": "Infinity",
            "temperature": "NaN",
            "temperatureInc": "-Infinity",
            "wordThold": "NaN",
            "noSpeechThold": "NaN",
            "entropyThold": "Infinity",
            "logprobThold": "-Infinity"
        }"#;
        let mut settings: WhisperSettings = serde_json::from_str(json).unwrap();
        settings.sanitize_and_validate();

        let defaults = WhisperSettings::default_settings();
        assert_eq!(settings.ui_scale, defaults.ui_scale);
        assert_eq!(settings.vad_thold, defaults.vad_thold);
        assert_eq!(settings.vad_max_speech, defaults.vad_max_speech);
        assert_eq!(settings.vad_overlap, defaults.vad_overlap);
        assert_eq!(settings.temperature, defaults.temperature);
        assert_eq!(settings.temperature_inc, defaults.temperature_inc);
        assert_eq!(settings.word_thold, defaults.word_thold);
        assert_eq!(settings.no_speech_thold, defaults.no_speech_thold);
        assert_eq!(settings.entropy_thold, defaults.entropy_thold);
        assert_eq!(settings.logprob_thold, defaults.logprob_thold);

        let serialized = serde_json::to_string(&settings).unwrap();
        assert!(!serialized.contains(":null"), "Sanitized finite floats must serialize without JSON null: {}", serialized);
    }

    #[test]
    fn test_sanitize_clamps_audio_ctx_threads_and_processors_upper_bounds() {
        let mut settings = WhisperSettings::default_settings();
        settings.audio_ctx = 15_000;
        settings.threads = 9999;
        settings.processors = 500;
        settings.sanitize_and_validate();

        assert_eq!(settings.audio_ctx, 1500);
        assert_eq!(settings.threads, 256);
        assert_eq!(settings.processors, 64);

        settings.audio_ctx = -25;
        settings.threads = 0;
        settings.processors = 0;
        settings.sanitize_and_validate();

        assert_eq!(settings.audio_ctx, 0);
        assert_eq!(settings.threads, 1);
        assert_eq!(settings.processors, 1);
    }
}

