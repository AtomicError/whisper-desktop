// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod settings;
mod hardware;
mod logger;
mod builder;
mod transcribe;
mod downloader;
mod translation;
mod hardsub;
mod video_server;
mod media_preview;
pub mod ffmpeg_resolver;
pub mod whisper_resolver;

use std::sync::{Arc, Mutex};
use std::path::Path;
use tauri::{AppHandle, Manager, State};

use settings::{WhisperSettings, load_settings_file, save_settings_file};
use hardware::HardwareMonitor;
use logger::{AppLogs, LogPayload};
use builder::check_build_exists;
use transcribe::{probe_file_metadata, convert_to_wav, run_transcription, FileMetadata, TranscriptionResult, read_text_file};
use downloader::{DownloadSession, DownloadState, start_download, get_all_models_status, pause_download_model, delete_model_file};
use translation::{
    fetch_provider_models,
    translate_transcription_files,
    preview_translate_first_lines,
    cancel_preview_translate,
    get_translation_checkpoint_info,
    clear_translation_checkpoint,
    store_keyring_credential,
    get_keyring_credential,
    delete_keyring_credential,
};
use hardsub::{get_system_fonts, check_hardware_encoders, get_font_render_scale, start_hardsub_task, cleanup_hardsub_temp_ass};

// Tauri Managed States
struct HardwareState(Arc<Mutex<HardwareMonitor>>);
struct LogState(Arc<AppLogs>);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SessionPhase {
    Idle,
    Transcribing,
    Translating,
}

pub struct TranscriptionSession {
    pub child_pid: Option<u32>,
    pub phase: SessionPhase,
    pub cancel_requested: bool,
    pub pending_wav_path: Option<std::path::PathBuf>,
}
pub struct TranscriptionState(pub Arc<Mutex<TranscriptionSession>>);

pub struct HardsubSession {
    pub child_pid: Option<u32>,
    pub is_running: bool,
    pub cancel_requested: bool,
}
pub struct HardsubState(pub Arc<Mutex<HardsubSession>>);

#[tauri::command]
async fn load_settings() -> WhisperSettings {
    tokio::task::spawn_blocking(load_settings_file)
        .await
        .unwrap_or_else(|_| load_settings_file())
}

#[tauri::command]
fn save_settings(settings: WhisperSettings) -> Result<(), String> {
    save_settings_file(&settings)?;
    crate::ffmpeg_resolver::invalidate_ffmpeg_cache();
    crate::whisper_resolver::invalidate_whisper_cache();
    Ok(())
}

#[tauri::command]
fn reset_whisper_core_settings() -> Result<WhisperSettings, String> {
    settings::update_settings_locked(|settings| {
        settings.reset_whisper_core_settings();
        Ok::<_, String>(settings.clone())
    })
}

#[tauri::command]
async fn check_build(app: AppHandle, backend: String) -> bool {
    tokio::task::spawn_blocking(move || check_build_exists(&app, &backend))
        .await
        .unwrap_or(false)
}

#[tauri::command]
async fn probe_media_file(app: AppHandle, file_path: String) -> Result<FileMetadata, String> {
    Ok(probe_file_metadata(Some(&app), &file_path).await)
}

#[derive(serde::Serialize, Clone, Debug)]
pub struct SystemSpecs {
    pub total_ram_gb: f64,
    pub cpu_cores: usize,
    pub gpu_type: String,
    pub gpu_name: String,
    pub is_discrete_gpu: bool,
}

#[tauri::command]
fn get_system_specs(hardware_state: State<'_, HardwareState>) -> SystemSpecs {
    // Reuse the HardwareMonitor's already-maintained sysinfo::System instead of
    // allocating a fresh System::new_all() + refresh_all() on every call. These
    // specs (total RAM, CPU cores) are static and already available on the monitor.
    if let Ok(monitor) = hardware_state.0.lock() {
        let (total_ram_gb, cpu_cores) = monitor.get_specs();
        SystemSpecs {
            total_ram_gb,
            cpu_cores,
            gpu_type: monitor.gpu_type.clone(),
            gpu_name: monitor.gpu_name.clone(),
            is_discrete_gpu: monitor.is_discrete_gpu,
        }
    } else {
        SystemSpecs {
            total_ram_gb: 8.0,
            cpu_cores: 4,
            gpu_type: "unknown".to_string(),
            gpu_name: "CPU Only".to_string(),
            is_discrete_gpu: false,
        }
    }
}

#[tauri::command]
async fn convert_media_file(
    app: AppHandle,
    state: State<'_, LogState>,
    session_state: State<'_, TranscriptionState>,
    file_path: String,
    diarize: Option<bool>,
) -> Result<String, String> {
    let logs = state.0.clone();
    let session = session_state.0.clone();
    convert_to_wav(app, logs, session, file_path, diarize).await
}

#[tauri::command]
async fn start_transcription_task(
    app: AppHandle,
    log_state: State<'_, LogState>,
    session_state: State<'_, TranscriptionState>,
    settings: WhisperSettings,
    wav_path: String,
    duration_sec: f64,
) -> Result<TranscriptionResult, String> {
    let logs = log_state.0.clone();
    let session = session_state.0.clone();
    run_transcription(app, logs, session, settings, wav_path, duration_sec).await
}

#[tauri::command]
async fn cancel_transcription(session_state: State<'_, TranscriptionState>) -> Result<(), String> {
    let (pid_to_kill, stale_wav) = {
        let mut lock = session_state.0.lock().map_err(|e| format!("Lock error: {}", e))?;
        let pending_wav = lock.pending_wav_path.take();
        if lock.phase == SessionPhase::Idle {
            if let Some(wav_path) = pending_wav {
                let _ = std::fs::remove_file(&wav_path);
                return Ok(());
            }
            return Err("No active transcription or translation session".to_string());
        }
        lock.cancel_requested = true;
        (lock.child_pid, pending_wav)
    };

    if let Some(wav_path) = stale_wav {
        let _ = std::fs::remove_file(&wav_path);
    }

    if let Some(pid) = pid_to_kill {
        // Graceful escalation: ask the process to terminate gracefully first (SIGTERM / taskkill),
        // then escalate to hard-kill (SIGKILL / taskkill /F) if the session does not transition to Idle.
        const GRACE_DURATION: std::time::Duration = std::time::Duration::from_millis(1500);

        #[cfg(unix)]
        {
            // Terminate the process group (-PID) and individual PID using POSIX '--' argument separator
            let _ = tokio::process::Command::new("kill")
                .args(["-TERM", "--", &format!("-{}", pid), &pid.to_string()])
                .status()
                .await;
        }

        #[cfg(windows)]
        {
            let mut cmd = tokio::process::Command::new("taskkill");
            cmd.creation_flags(0x08000000);
            let _ = cmd
                .args(["/T", "/PID", &pid.to_string()])
                .status()
                .await;
        }

        // Poll session state instead of raw PID to avoid zombie process traps on Unix
        // and localized string parsing bugs from `tasklist` on non-English Windows.
        let deadline = std::time::Instant::now() + GRACE_DURATION;
        let mut session_ended = false;

        while std::time::Instant::now() < deadline {
            tokio::time::sleep(std::time::Duration::from_millis(75)).await;
            if let Ok(lock) = session_state.0.lock() {
                if lock.phase == SessionPhase::Idle {
                    session_ended = true;
                    break;
                }
            }
        }

        if !session_ended {
            // The child may have exited during the grace window and its PID been
            // recycled by an unrelated process. Only hard-kill if the process
            // still exists AND still belongs to our session (phase not Idle).
            let pid_still_ours = if let Ok(lock) = session_state.0.lock() {
                lock.phase != SessionPhase::Idle && lock.child_pid == Some(pid)
            } else {
                false
            };

            #[cfg(unix)]
            let process_alive = {
                // kill -0 is POSIX-compliant across Linux, macOS, and BSD
                tokio::process::Command::new("kill")
                    .args(["-0", &pid.to_string()])
                    .status()
                    .await
                    .map(|s| s.success())
                    .unwrap_or(false)
            };

            #[cfg(unix)]
            if pid_still_ours && process_alive {
                let _ = tokio::process::Command::new("kill")
                    .args(["-KILL", "--", &format!("-{}", pid), &pid.to_string()])
                    .status()
                    .await;
            }

            #[cfg(windows)]
            if pid_still_ours {
                let mut cmd = tokio::process::Command::new("taskkill");
                cmd.creation_flags(0x08000000);
                let _ = cmd
                    .args(["/F", "/T", "/PID", &pid.to_string()])
                    .status()
                    .await;
            }
        }
    }

    Ok(())
}

#[tauri::command]
async fn cancel_hardsub_task(
    state: State<'_, HardsubState>,
    log_state: State<'_, LogState>,
    app: AppHandle,
) -> Result<(), String> {
    hardsub::terminate_hardsub_session(Some(&app), Some(&log_state.0), &state.0, false).await
}

#[tauri::command]
fn get_logs(state: State<'_, LogState>) -> Vec<LogPayload> {
    state.0.get_entries()
}

#[tauri::command]
fn clear_logs(state: State<'_, LogState>) -> u64 {
    state.0.clear()
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelScanResult {
    pub trans_models: Vec<String>,
    pub vad_models: Vec<String>,
}

const MAX_SCAN_DEPTH: usize = 8;

/// Extracts numeric version components (e.g. `[6, 2, 3]` from `ggml-silero-vad-v6.2.3.bin`)
/// so Silero VAD models can be compared by semantic version rather than raw filename order.
fn extract_vad_version_parts(model_path: &str) -> Vec<u64> {
    let basename = model_path.rsplit(['/', '\\']).next().unwrap_or(model_path);
    let lower = basename.to_ascii_lowercase();
    let stem = lower
        .strip_suffix(".bin")
        .or_else(|| lower.strip_suffix(".gguf"))
        .unwrap_or(&lower);
    let bytes = stem.as_bytes();

    let parse_dotted_nums = |start: usize| -> Option<(Vec<u64>, usize)> {
        if start >= bytes.len() || !bytes[start].is_ascii_digit() {
            return None;
        }
        let mut parts = Vec::new();
        let mut idx = start;
        loop {
            let num_start = idx;
            while idx < bytes.len() && bytes[idx].is_ascii_digit() {
                idx += 1;
            }
            if idx == num_start {
                return None;
            }
            let num = std::str::from_utf8(&bytes[num_start..idx])
                .ok()
                .and_then(|s| s.parse::<u64>().ok())?;
            parts.push(num);
            if idx + 1 < bytes.len() && bytes[idx] == b'.' && bytes[idx + 1].is_ascii_digit() {
                idx += 1;
            } else {
                break;
            }
        }
        Some((parts, idx))
    };

    let mut last_v_match: Option<Vec<u64>> = None;
    for i in 0..bytes.len() {
        let is_boundary = i == 0 || matches!(bytes[i - 1], b'-' | b'_' | b'.');
        if is_boundary && bytes[i] == b'v' {
            if let Some((parts, end_idx)) = parse_dotted_nums(i + 1) {
                let end_ok = end_idx == bytes.len() || matches!(bytes[end_idx], b'-' | b'_' | b'.');
                if end_ok {
                    last_v_match = Some(parts);
                }
            }
        }
    }
    if let Some(parts) = last_v_match {
        return parts;
    }

    // Fallback: match dotted version numbers without a `v` prefix (e.g. `silero-vad-6.2.3.bin`)
    let mut last_dotted: Option<Vec<u64>> = None;
    let mut i = 0;
    while i < bytes.len() {
        let is_boundary = i == 0 || !bytes[i - 1].is_ascii_alphanumeric();
        if is_boundary && bytes[i].is_ascii_digit() {
            if let Some((parts, end_idx)) = parse_dotted_nums(i) {
                let end_ok = end_idx == bytes.len() || !bytes[end_idx].is_ascii_alphanumeric();
                if parts.len() >= 2 && end_ok {
                    last_dotted = Some(parts);
                }
                i = end_idx;
                continue;
            }
        }
        i += 1;
    }
    last_dotted.unwrap_or_default()
}

fn compare_vad_models_desc(a: &str, b: &str) -> std::cmp::Ordering {
    let ver_a = extract_vad_version_parts(a);
    let ver_b = extract_vad_version_parts(b);

    match (!ver_a.is_empty(), !ver_b.is_empty()) {
        (true, false) => return std::cmp::Ordering::Less,
        (false, true) => return std::cmp::Ordering::Greater,
        (true, true) => {
            let max_len = ver_a.len().max(ver_b.len());
            for i in 0..max_len {
                let pa = *ver_a.get(i).unwrap_or(&0);
                let pb = *ver_b.get(i).unwrap_or(&0);
                if pa != pb {
                    return pb.cmp(&pa);
                }
            }
        }
        (false, false) => {}
    }

    let base_a = a.rsplit(['/', '\\']).next().unwrap_or(a).to_ascii_lowercase();
    let base_b = b.rsplit(['/', '\\']).next().unwrap_or(b).to_ascii_lowercase();
    base_a.cmp(&base_b).then_with(|| a.cmp(b))
}

pub(crate) fn sort_vad_models_desc(vad_models: &mut [String]) {
    vad_models.sort_by(|a, b| compare_vad_models_desc(a, b));
}

pub(crate) fn find_highest_vad_model(root: &Path) -> Option<String> {
    if !root.exists() || !root.is_dir() {
        return None;
    }
    let mut trans_models = Vec::new();
    let mut vad_models = Vec::new();
    let mut visited = std::collections::HashSet::new();
    walk_models_dir(root, root, "Standard", 0, &mut visited, &mut trans_models, &mut vad_models);
    sort_vad_models_desc(&mut vad_models);
    vad_models.into_iter().next()
}

fn has_openvino_encoder(parent: &Path, base_name: &str) -> bool {
    let expected_name = format!("{}-encoder-openvino.bin", base_name);
    if parent.join(&expected_name).is_file() {
        return true;
    }

    let expected_lower = expected_name.to_ascii_lowercase();
    let Ok(entries) = std::fs::read_dir(parent) else {
        return false;
    };
    entries.flatten().any(|entry| {
        let entry_path = entry.path();
        let is_file = entry
            .file_type()
            .map(|ft| ft.is_file() || (ft.is_symlink() && entry_path.is_file()))
            .unwrap_or(false);
        is_file
            && entry
                .file_name()
                .to_string_lossy()
                .to_ascii_lowercase()
                == expected_lower
    })
}

fn walk_models_dir(
    dir: &Path,
    root: &Path,
    backend: &str,
    depth: usize,
    visited: &mut std::collections::HashSet<std::path::PathBuf>,
    trans_models: &mut Vec<String>,
    vad_models: &mut Vec<String>,
) {
    if depth > MAX_SCAN_DEPTH {
        return;
    }

    if let Ok(canonical) = dir.canonicalize() {
        if !visited.insert(canonical) {
            return; // Symlink loop or already visited directory
        }
    }

    if let Ok(entries) = std::fs::read_dir(dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            let file_type = match entry.file_type() {
                Ok(ft) => ft,
                Err(_) => continue,
            };

            let is_dir = file_type.is_dir() || (file_type.is_symlink() && path.is_dir());
            let is_file = file_type.is_file() || (file_type.is_symlink() && path.is_file());

            // Recurse into directories (symlinks checked via canonical visited set)
            if is_dir {
                let dir_name = path.file_name().unwrap_or_default().to_string_lossy();
                // Avoid recursing into hidden directories or huge dependency/build directories
                if !dir_name.starts_with('.') && dir_name != "node_modules" && dir_name != "target" && dir_name != "build" {
                    walk_models_dir(&path, root, backend, depth + 1, visited, trans_models, vad_models);
                }
            } else if is_file {
                let filename = path.file_name().unwrap_or_default().to_string_lossy();
                let filename_lower = filename.to_ascii_lowercase();
                let is_bin = filename_lower.ends_with(".bin");
                let is_gguf = filename_lower.ends_with(".gguf");
                if is_bin || is_gguf {
                    let rel_path = path.strip_prefix(root)
                        .unwrap_or(&path)
                        .to_string_lossy()
                        .replace('\\', "/");
                        
                    if filename_lower.contains("silero") {
                        vad_models.push(rel_path);
                    } else if !filename_lower.contains("-openvino.bin") {
                        if backend == "OpenVINO" {
                            let base_len = if is_bin {
                                filename.len().saturating_sub(4)
                            } else {
                                filename.len().saturating_sub(5)
                            };
                            let base_name = &filename[..base_len];
                            if path.parent().is_some_and(|parent| has_openvino_encoder(parent, base_name)) {
                                trans_models.push(rel_path);
                            }
                        } else {
                            trans_models.push(rel_path);
                        }
                    }
                }
            }
        }
    }
}

#[tauri::command]
async fn scan_models(models_dir: String, backend: String) -> Result<ModelScanResult, String> {
    // Directory walk can be slow on large/NFS models dirs — keep it off the IPC thread
    tokio::task::spawn_blocking(move || {
        let mut trans_models = Vec::new();
        let mut vad_models = Vec::new();
        let mut visited = std::collections::HashSet::new();

        let root = Path::new(&models_dir);
        let models_dir_path = root;

        if models_dir_path.exists() && models_dir_path.is_dir() {
            walk_models_dir(models_dir_path, root, &backend, 0, &mut visited, &mut trans_models, &mut vad_models);
        }

        trans_models.sort();
        sort_vad_models_desc(&mut vad_models);

        ModelScanResult { trans_models, vad_models }
    })
    .await
    .map_err(|e| format!("model scan failed: {}", e))
}

use tauri_plugin_dialog::DialogExt;

pub const AUDIO_EXTENSIONS: &[&str] = &[
    "mp3", "wav", "m4a", "aac", "flac", "ogg", "opus", "wma", "amr", "3ga", "aiff", "aif", "caf", "ape", "alac", "ac3", "dts", "oga",
];

pub const VIDEO_EXTENSIONS: &[&str] = &[
    "mp4", "mkv", "avi", "mov", "flv", "webm", "m4v", "wmv", "ts", "mts", "m2ts", "3gp", "3g2", "mpeg", "mpg", "vob", "ogv", "f4v",
];

pub const SUBTITLE_EXTENSIONS: &[&str] = &[
    "srt", "vtt", "ass", "ssa", "sub", "lrc",
];

fn get_filter_variants(exts: &[&str]) -> Vec<String> {
    let mut v = Vec::with_capacity(exts.len() * 2);
    for &e in exts {
        v.push(e.to_lowercase());
        v.push(e.to_uppercase());
    }
    v
}

#[tauri::command]
async fn select_file(app: AppHandle) -> Option<String> {
    let video_variants = get_filter_variants(VIDEO_EXTENSIONS);
    let video_refs: Vec<&str> = video_variants.iter().map(|s| s.as_str()).collect();

    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .add_filter("Video Files (*.mp4, *.mkv, *.webm, ...)", &video_refs)
        .add_filter("All Files (*)", &["*"])
        .pick_file(move |file| {
            let _ = tx.send(file);
        });
    match rx.await {
        Ok(Some(file_path)) => file_path.into_path().ok().map(|p| p.to_string_lossy().to_string()),
        Ok(None) => None,
        Err(e) => {
            eprintln!("[Dialog Error] select_file channel error: {}", e);
            None
        }
    }
}

#[tauri::command]
async fn select_subtitle_file(app: AppHandle, extensions: Option<Vec<String>>) -> Option<String> {
    let custom_exts: Vec<String> = extensions
        .unwrap_or_default()
        .into_iter()
        .map(|s| s.trim().trim_start_matches('.').to_ascii_lowercase())
        .filter(|s| !s.is_empty())
        .collect();

    let (filter_label, sub_variants) = if custom_exts.is_empty() {
        (
            "Subtitle Files (*.srt, *.vtt, *.ass, ...)".to_string(),
            get_filter_variants(SUBTITLE_EXTENSIONS),
        )
    } else {
        let mut variants = Vec::with_capacity(custom_exts.len() * 2);
        let mut labels = Vec::with_capacity(custom_exts.len());
        for ext in &custom_exts {
            variants.push(ext.to_lowercase());
            variants.push(ext.to_uppercase());
            labels.push(format!("*.{}", ext));
        }
        (format!("Subtitle Files ({})", labels.join(", ")), variants)
    };
    let sub_refs: Vec<&str> = sub_variants.iter().map(|s| s.as_str()).collect();

    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .add_filter(&filter_label, &sub_refs)
        .add_filter("All Files (*)", &["*"])
        .pick_file(move |file| {
            let _ = tx.send(file);
        });
    match rx.await {
        Ok(Some(file_path)) => file_path.into_path().ok().map(|p| p.to_string_lossy().to_string()),
        Ok(None) => None,
        Err(e) => {
            eprintln!("[Dialog Error] select_subtitle_file channel error: {}", e);
            None
        }
    }
}

#[tauri::command]
async fn select_files(app: AppHandle) -> Option<Vec<String>> {
    let audio_variants = get_filter_variants(AUDIO_EXTENSIONS);
    let video_variants = get_filter_variants(VIDEO_EXTENSIONS);
    let mut all_media_variants = Vec::with_capacity(audio_variants.len() + video_variants.len());
    all_media_variants.extend(audio_variants.clone());
    all_media_variants.extend(video_variants.clone());

    let all_media_refs: Vec<&str> = all_media_variants.iter().map(|s| s.as_str()).collect();
    let audio_refs: Vec<&str> = audio_variants.iter().map(|s| s.as_str()).collect();
    let video_refs: Vec<&str> = video_variants.iter().map(|s| s.as_str()).collect();

    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .add_filter("All Media (*.mp3, *.wav, *.mp4, *.mkv, *.opus, ...)", &all_media_refs)
        .add_filter("Audio Files (*.mp3, *.wav, *.m4a, *.opus, *.flac, ...)", &audio_refs)
        .add_filter("Video Files (*.mp4, *.mkv, *.mov, *.webm, ...)", &video_refs)
        .add_filter("All Files (*)", &["*"])
        .pick_files(move |files| {
            let _ = tx.send(files);
        });
    match rx.await {
        Ok(Some(files)) => Some(files.into_iter().filter_map(|p| p.into_path().ok()).map(|p| p.to_string_lossy().to_string()).collect()),
        Ok(None) => None,
        Err(e) => {
            eprintln!("[Dialog Error] select_files channel error: {}", e);
            None
        }
    }
}

#[tauri::command]
async fn select_directory(app: AppHandle) -> Option<String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .pick_folder(move |dir| {
            let _ = tx.send(dir);
        });
    rx.await.ok().flatten().and_then(|p| p.into_path().ok()).map(|p| p.to_string_lossy().to_string())
}

#[tauri::command]
async fn verify_directory_writable(dir_path: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        let p = std::path::Path::new(&dir_path);
        if !p.exists() {
            std::fs::create_dir_all(p)
                .map_err(|e| format!("Failed to create directory '{}': {}", dir_path, e))?;
        }
        let nonce = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let test_file = p.join(format!(".whisper_perm_test_{}_{}", std::process::id(), nonce));
        std::fs::write(&test_file, b"ok")
            .map_err(|e| format!("Directory '{}' is not writable: {}", dir_path, e))?;
        let _ = std::fs::remove_file(&test_file);
        Ok(())
    })
    .await
    .map_err(|e| format!("Directory check failed: {e}"))?
}



#[tauri::command]
async fn read_text_file_content(file_path: String) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        let path = std::path::Path::new(&file_path);
        let allowed_exts = ["txt", "srt", "vtt", "lrc", "ass", "ssa", "sub", "csv", "tsv"];
        let ext = path
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        if !allowed_exts.contains(&ext.as_str()) {
            return Err("File type not allowed".into());
        }
        let canonical = path.canonicalize().map_err(|_| "Invalid file path".to_string())?;
        read_text_file(canonical.to_string_lossy().to_string())
    })
    .await
    .map_err(|e| format!("Failed to read file: {e}"))?
}

fn find_existing_video_file_sync(candidates: &[String]) -> Option<String> {
    let mut dir_cache: std::collections::HashMap<std::path::PathBuf, Vec<(String, std::path::PathBuf)>> =
        std::collections::HashMap::new();

    for candidate in candidates {
        let trimmed = candidate.trim();
        if trimmed.is_empty() {
            continue;
        }
        let path = Path::new(trimmed);
        let ext = path
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_ascii_lowercase())
            .unwrap_or_default();
        if !VIDEO_EXTENSIONS.contains(&ext.as_str()) {
            continue;
        }
        if path.is_file() {
            return Some(trimmed.to_string());
        }

        // Fallback for case-sensitive filesystems (e.g. Linux) when a video file
        // uses uppercase or mixed-case extensions like `Movie.MP4` or `Clip.MKV`.
        let (Some(parent), Some(target_name)) = (path.parent(), path.file_name()) else {
            continue;
        };
        let target_lower = target_name.to_string_lossy().to_ascii_lowercase();
        let entries = dir_cache.entry(parent.to_path_buf()).or_insert_with(|| {
            let mut list = Vec::new();
            if let Ok(read_dir) = std::fs::read_dir(parent) {
                for entry in read_dir.flatten() {
                    let entry_path = entry.path();
                    if entry_path.is_file() {
                        let name_lower = entry.file_name().to_string_lossy().to_ascii_lowercase();
                        list.push((name_lower, entry_path));
                    }
                }
            }
            list
        });

        if let Some((_, matched_path)) = entries.iter().find(|(name_lower, _)| *name_lower == target_lower) {
            if matched_path.is_file() {
                return Some(matched_path.to_string_lossy().to_string());
            }
        }
    }
    None
}

#[tauri::command]
async fn find_existing_video_file(candidates: Vec<String>) -> Option<String> {
    tokio::task::spawn_blocking(move || find_existing_video_file_sync(&candidates))
        .await
        .ok()
        .flatten()
}

#[tauri::command]
fn write_text_file_content(file_path: String, content: String) -> Result<(), String> {
    let path = std::path::Path::new(&file_path);
    let allowed_exts = ["txt", "srt", "vtt", "lrc", "ass", "ssa", "csv", "tsv"];
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if !allowed_exts.contains(&ext.as_str()) {
        return Err("File type not allowed for writing".into());
    }
    // Atomic write: stage into a sibling .tmp file then atomically replace the target
    // (with Windows retry/copy fallback), so a crash, disk-full, or AV lock mid-write
    // cannot truncate or fail the user's transcript.
    let tmp_path = path.with_file_name({
        let mut name = path.file_name().unwrap_or_default().to_os_string();
        name.push(format!(".tmp.{}", std::process::id()));
        name
    });
    std::fs::write(&tmp_path, content)
        .map_err(|e| format!("Failed to write temp file {}: {}", tmp_path.display(), e))?;
    match crate::settings::atomic_replace_file(&tmp_path, path) {
        Ok(()) => Ok(()),
        Err(e) => {
            let _ = std::fs::remove_file(&tmp_path);
            Err(format!("Failed to save file {}: {}", path.display(), e))
        }
    }
}

#[tauri::command]
fn get_transcript_session_data(session_file: Option<String>) -> Result<String, String> {
    if let Some(ref path_str) = session_file {
        let path = std::path::Path::new(path_str);
        let is_json = path
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.eq_ignore_ascii_case("json"))
            .unwrap_or(false);
        if is_json && path.exists() && path.is_file() {
            let bytes = std::fs::read(path).map_err(|e| format!("Failed to read session file: {}", e))?;
            return Ok(String::from_utf8_lossy(&bytes).into_owned());
        } else {
            return Err(format!("Requested transcript session file does not exist or is not valid: {}", path_str));
        }
    }
    transcribe::get_last_transcript_json()
        .ok_or_else(|| "No transcript data available for this session".to_string())
}

#[tauri::command]
async fn stream_media_file(
    media_server: State<'_, Arc<video_server::MediaServer>>,
    file_path: String,
) -> Result<String, String> {
    let path = std::path::PathBuf::from(&file_path);
    if !path.exists() || !path.is_file() {
        return Err("Media file does not exist or is not a regular file".to_string());
    }
    let mime = video_server::mime_for_path(&path).to_string();
    media_server.register(path, mime, None).await
}

#[tauri::command]
async fn revoke_media_stream(
    media_server: State<'_, Arc<video_server::MediaServer>>,
    stream_url: String,
) -> Result<(), String> {
    media_server.revoke(&stream_url).await;
    Ok(())
}

#[tauri::command]
fn start_download_model_task(
    app: AppHandle,
    download_state: State<'_, DownloadState>,
    models_dir: String,
    model_name: String,
) -> Result<(), String> {
    start_download(app, download_state.0.clone(), models_dir, model_name)
}

#[tauri::command]
async fn get_ffmpeg_status(app: AppHandle, source: Option<String>) -> crate::ffmpeg_resolver::FFmpegStatus {
    tokio::task::spawn_blocking(move || {
        crate::ffmpeg_resolver::get_current_ffmpeg_status(Some(&app), source)
    })
    .await
    .unwrap_or_else(|_| crate::ffmpeg_resolver::get_current_ffmpeg_status(None, None))
}

#[tauri::command]
async fn get_whisper_status(app: AppHandle, source: Option<String>) -> crate::whisper_resolver::WhisperStatus {
    tokio::task::spawn_blocking(move || {
        crate::whisper_resolver::get_current_whisper_status(Some(&app), source)
    })
    .await
    .unwrap_or_else(|_| crate::whisper_resolver::get_current_whisper_status(None, None))
}

#[tauri::command]
fn copy_to_clipboard(app: AppHandle, text: String) -> Result<(), String> {
    use tauri_plugin_clipboard_manager::ClipboardExt;
    app.clipboard()
        .write_text(text)
        .map_err(|e| format!("Failed to copy to clipboard: {}", e))
}

pub(crate) fn ensure_directory_exists_if_folder(file_path: &str) {
    let path = std::path::Path::new(file_path);
    if !path.exists() && (path.extension().is_none() || file_path.contains("whisper.cpp") || file_path.ends_with('/') || file_path.ends_with('\\')) {
        let _ = std::fs::create_dir_all(path);
    }
}

#[cfg(target_os = "linux")]
pub fn clean_ld_paths(ld_val: &str, appdir: &str) -> Option<String> {
    let cleaned: Vec<&str> = ld_val
        .split(':')
        .map(|p| p.trim())
        .filter(|part| {
            if part.is_empty() {
                return false;
            }
            if !appdir.is_empty() && part.starts_with(appdir) {
                return false;
            }
            if part.contains(".mount_") {
                return false;
            }
            true
        })
        .collect();

    if !cleaned.is_empty() {
        Some(cleaned.join(":"))
    } else {
        None
    }
}

#[cfg(target_os = "linux")]
pub fn get_clean_host_ld_library_path() -> Option<String> {
    let appdir = std::env::var("APPDIR").unwrap_or_default();

    if let Ok(orig_ld) = std::env::var("LD_LIBRARY_PATH_ORIG") {
        if let Some(cleaned) = clean_ld_paths(&orig_ld, &appdir) {
            return Some(cleaned);
        }
    }

    if let Ok(current_ld) = std::env::var("LD_LIBRARY_PATH") {
        return clean_ld_paths(&current_ld, &appdir);
    }

    None
}

#[cfg(target_os = "linux")]
pub const HOST_REMOVED_ENV_VARS: &[&str] = &[
    "GIO_MODULE_DIR",
    "GSETTINGS_SCHEMA_DIR",
    "GST_PLUGIN_SYSTEM_PATH",
    "GST_PLUGIN_SCANNER",
    "GST_PLUGIN_PATH",
    "GST_PLUGIN_SYSTEM_PATH_1_0",
    "GST_PLUGIN_FEATURE_RANK",
    "GDK_PIXBUF_MODULE_FILE",
];

#[cfg(target_os = "linux")]
pub fn trigger_gstreamer_warmup() {
    std::thread::Builder::new()
        .name("gst-warmup".into())
        .spawn(|| {
            extern "C" {
                fn dlopen(filename: *const std::ffi::c_char, flag: std::ffi::c_int) -> *mut std::ffi::c_void;
                fn dlsym(handle: *mut std::ffi::c_void, symbol: *const std::ffi::c_char) -> *mut std::ffi::c_void;
                fn dlclose(handle: *mut std::ffi::c_void) -> std::ffi::c_int;
            }

            unsafe {
                let lib_name = std::ffi::CString::new("libgstreamer-1.0.so.0").ok();
                if let Some(c_name) = lib_name {
                    let handle = dlopen(c_name.as_ptr(), 1); // RTLD_LAZY = 1
                    let target_handle = if !handle.is_null() { handle } else { std::ptr::null_mut() };
                    let sym_name = std::ffi::CString::new("gst_init").ok();
                    if let Some(c_sym) = sym_name {
                        let sym = dlsym(target_handle, c_sym.as_ptr());
                        if !sym.is_null() {
                            type GstInitFn = unsafe extern "C" fn(*mut i32, *mut *mut *mut std::ffi::c_char);
                            let init_fn: GstInitFn = std::mem::transmute(sym);
                            init_fn(std::ptr::null_mut(), std::ptr::null_mut());
                        }
                    }
                    if !handle.is_null() {
                        let _ = dlclose(handle);
                    }
                }
            }
        })
        .ok();
}

#[cfg(target_os = "linux")]
pub fn sanitize_host_command(cmd: &mut std::process::Command) {
    if let Some(ld) = get_clean_host_ld_library_path() {
        cmd.env("LD_LIBRARY_PATH", ld);
    } else {
        cmd.env_remove("LD_LIBRARY_PATH");
    }

    for var in HOST_REMOVED_ENV_VARS {
        cmd.env_remove(var);
    }
}

#[cfg(target_os = "linux")]
fn is_text_or_subtitle_file(path_str: &str) -> bool {
    let p = std::path::Path::new(path_str);
    if let Some(ext) = p.extension().and_then(|e| e.to_str()) {
        let ext_lower = ext.to_ascii_lowercase();
        matches!(
            ext_lower.as_str(),
            "srt"
                | "vtt"
                | "lrc"
                | "sub"
                | "sbv"
                | "ass"
                | "ssa"
                | "txt"
                | "json"
                | "csv"
                | "tsv"
                | "xml"
                | "yaml"
                | "yml"
                | "md"
                | "log"
        )
    } else {
        false
    }
}

#[cfg(target_os = "linux")]
fn try_spawn_linux_process(bin: &str, args: &[&str]) -> bool {
    let mut cmd = std::process::Command::new(bin);
    cmd.args(args);
    sanitize_host_command(&mut cmd);
    cmd.stdin(std::process::Stdio::null());
    cmd.stdout(std::process::Stdio::null());
    cmd.stderr(std::process::Stdio::null());

    if let Ok(mut child) = cmd.spawn() {
        std::thread::sleep(std::time::Duration::from_millis(60));
        match child.try_wait() {
            Ok(Some(status)) if status.success() => return true,
            Ok(None) => return true,
            _ => {}
        }
    }
    false
}

#[cfg(target_os = "linux")]
fn open_in_linux_text_editor(target_path: &str) -> bool {
    let has_uwsm = std::path::Path::new("/usr/bin/uwsm-app").exists();

    // 1. Query default application for text/plain via xdg-mime and launch with gtk-launch or gio launch
    let mut mime_cmd = std::process::Command::new("xdg-mime");
    mime_cmd.args(["query", "default", "text/plain"]);
    sanitize_host_command(&mut mime_cmd);

    if let Ok(output) = mime_cmd.output() {
        if output.status.success() {
            let default_desktop = String::from_utf8_lossy(&output.stdout).trim().to_string();
            if !default_desktop.is_empty() {
                let stripped = default_desktop.strip_suffix(".desktop").unwrap_or(&default_desktop);

                if try_spawn_linux_process("gtk-launch", &[&default_desktop, target_path]) {
                    return true;
                }
                if try_spawn_linux_process("gio", &["launch", &default_desktop, target_path]) {
                    return true;
                }
                if try_spawn_linux_process("gtk-launch", &[stripped, target_path]) {
                    return true;
                }
                if try_spawn_linux_process("gio", &["launch", stripped, target_path]) {
                    return true;
                }
            }
        }
    }

    // 2. Direct graphical text editors
    const KNOWN_EDITORS: &[&str] = &[
        "kate",
        "gedit",
        "gnome-text-editor",
        "kwrite",
        "code",
        "codium",
        "zed",
        "subl",
        "mousepad",
        "xed",
        "leafpad",
        "pluma",
        "featherpad",
    ];

    for editor in KNOWN_EDITORS {
        if has_uwsm && try_spawn_linux_process("uwsm-app", &["--", editor, target_path]) {
            return true;
        }
        if try_spawn_linux_process(editor, &[target_path]) {
            return true;
        }
    }

    // 3. Freedesktop fallbacks
    if try_spawn_linux_process("gio", &["open", target_path]) {
        return true;
    }
    try_spawn_linux_process("xdg-open", &[target_path])
}

#[cfg(target_os = "linux")]
fn get_default_file_manager_desktop() -> Option<String> {
    let mut cmd = std::process::Command::new("xdg-mime");
    cmd.args(["query", "default", "inode/directory"]);
    sanitize_host_command(&mut cmd);
    let output = cmd.output().ok()?;
    if output.status.success() {
        let name = String::from_utf8_lossy(&output.stdout).trim().to_ascii_lowercase();
        if !name.is_empty() {
            return Some(name);
        }
    }
    None
}

#[cfg(target_os = "linux")]
fn open_in_linux_file_manager(target_path: &str) -> bool {
    let p = std::path::Path::new(target_path);
    let is_file = p.is_file();
    let parent_dir = if is_file {
        p.parent().unwrap_or(p).to_string_lossy().to_string()
    } else {
        target_path.to_string()
    };

    let default_desktop = get_default_file_manager_desktop().unwrap_or_default();
    let has_uwsm = std::path::Path::new("/usr/bin/uwsm-app").exists();
    let mut fallback_managers: Vec<(&str, Vec<&str>)> = Vec::new();

    // 1. Prioritize user's configured default file manager
    if default_desktop.contains("dolphin") {
        if has_uwsm {
            fallback_managers.push(("uwsm-app", vec!["--", "dolphin", &parent_dir]));
        }
        fallback_managers.push(("dolphin", vec![&parent_dir]));
    } else if default_desktop.contains("thunar") {
        fallback_managers.push(("thunar", vec![&parent_dir]));
    } else if default_desktop.contains("nemo") {
        fallback_managers.push(("nemo", vec!["--no-desktop", &parent_dir]));
    } else if default_desktop.contains("pcmanfm") {
        fallback_managers.push(("pcmanfm", vec![&parent_dir]));
    } else if default_desktop.contains("caja") {
        fallback_managers.push(("caja", vec!["--no-desktop", &parent_dir]));
    } else {
        if has_uwsm {
            fallback_managers.push(("uwsm-app", vec!["--", "nautilus", "--new-window", &parent_dir]));
        }
        fallback_managers.push(("nautilus", vec!["--new-window", &parent_dir]));
    }

    // 2. Add remaining known file managers
    if !default_desktop.contains("nautilus") {
        if has_uwsm {
            fallback_managers.push(("uwsm-app", vec!["--", "nautilus", "--new-window", &parent_dir]));
        }
        fallback_managers.push(("nautilus", vec!["--new-window", &parent_dir]));
    }
    if !default_desktop.contains("dolphin") {
        if has_uwsm {
            fallback_managers.push(("uwsm-app", vec!["--", "dolphin", &parent_dir]));
        }
        fallback_managers.push(("dolphin", vec![&parent_dir]));
    }
    if !default_desktop.contains("thunar") {
        fallback_managers.push(("thunar", vec![&parent_dir]));
    }
    if !default_desktop.contains("pcmanfm") {
        fallback_managers.push(("pcmanfm", vec![&parent_dir]));
    }
    if !default_desktop.contains("nemo") {
        fallback_managers.push(("nemo", vec!["--no-desktop", &parent_dir]));
    }
    if !default_desktop.contains("caja") {
        fallback_managers.push(("caja", vec!["--no-desktop", &parent_dir]));
    }

    for (bin, args) in fallback_managers {
        if try_spawn_linux_process(bin, &args) {
            return true;
        }
    }

    // 3. Standard freedesktop openers
    let standard_openers: &[(&str, &[&str])] = &[
        ("xdg-open", &[&parent_dir]),
        ("gio", &["open", &parent_dir]),
    ];

    for (bin, args) in standard_openers {
        if try_spawn_linux_process(bin, args) {
            return true;
        }
    }

    false
}

#[cfg(target_os = "linux")]
fn open_in_linux_default_app(target_path: &str) -> bool {
    let standard_openers: &[(&str, &[&str])] = &[
        ("xdg-open", &[target_path]),
        ("gio", &["open", target_path]),
    ];

    for (bin, args) in standard_openers {
        if try_spawn_linux_process(bin, args) {
            return true;
        }
    }
    false
}

#[tauri::command]
fn open_file_in_editor(app: AppHandle, file_path: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    ensure_directory_exists_if_folder(&file_path);

    #[cfg(target_os = "linux")]
    {
        let p = std::path::Path::new(&file_path);
        if p.is_dir() {
            if open_in_linux_file_manager(&file_path) {
                return Ok(());
            }
        } else if is_text_or_subtitle_file(&file_path) {
            if open_in_linux_text_editor(&file_path) {
                return Ok(());
            }
        } else {
            if open_in_linux_default_app(&file_path) {
                return Ok(());
            }
        }
    }

    app.opener()
        .open_path(&file_path, None::<&str>)
        .map_err(|e| format!("Failed to open file in editor: {}", e))
}

#[cfg(target_os = "linux")]
fn reveal_in_linux_file_manager(target_file: &str) -> bool {
    let p = std::path::Path::new(target_file);
    let parent_dir = p.parent().unwrap_or(p).to_string_lossy().to_string();

    let default_desktop = get_default_file_manager_desktop().unwrap_or_default();
    let has_uwsm = std::path::Path::new("/usr/bin/uwsm-app").exists();

    // 1. If user's preferred default file manager is Thunar, PCManFM, or Caja:
    // Thunar, PCManFM, and Caja do not provide a standardized --select CLI argument.
    // Opening the parent directory in the user's preferred default file manager
    // is strongly preferred over launching an unconfigured secondary file manager.
    if (default_desktop.contains("thunar")
        || default_desktop.contains("pcmanfm")
        || default_desktop.contains("caja"))
        && open_in_linux_file_manager(&parent_dir)
    {
        return true;
    }

    let preferred = if default_desktop.contains("dolphin") {
        "dolphin"
    } else if default_desktop.contains("nemo") {
        "nemo"
    } else {
        "nautilus"
    };

    let order = match preferred {
        "dolphin" => ["dolphin", "nautilus", "nemo"],
        "nemo" => ["nemo", "nautilus", "dolphin"],
        _ => ["nautilus", "dolphin", "nemo"],
    };

    let mut select_managers: Vec<(&str, Vec<&str>)> = Vec::new();

    for mgr in order {
        match mgr {
            "dolphin" => {
                if has_uwsm {
                    select_managers.push(("uwsm-app", vec!["--", "dolphin", "--select", target_file]));
                }
                select_managers.push(("dolphin", vec!["--select", target_file]));
            }
            "nautilus" => {
                if has_uwsm {
                    select_managers.push(("uwsm-app", vec!["--", "nautilus", "--new-window", "--select", target_file]));
                }
                select_managers.push(("nautilus", vec!["--new-window", "--select", target_file]));
            }
            "nemo" => {
                select_managers.push(("nemo", vec!["--no-desktop", target_file]));
            }
            _ => {}
        }
    }

    for (bin, args) in select_managers {
        if try_spawn_linux_process(bin, &args) {
            return true;
        }
    }

    // Fallback: open parent folder via standard openers or known file managers
    open_in_linux_file_manager(&parent_dir)
}

#[tauri::command]
fn show_in_folder(app: AppHandle, file_path: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let path = std::path::Path::new(&file_path);

    if !path.exists() {
        if let Some(parent) = path.parent() {
            if parent.exists() {
                return open_file_in_editor(app, parent.to_string_lossy().to_string());
            }
        }
        return Err(format!("Path does not exist: {}", file_path));
    }

    if path.is_dir() {
        #[cfg(target_os = "linux")]
        {
            if open_in_linux_file_manager(&file_path) {
                return Ok(());
            }
        }
        return open_file_in_editor(app, file_path);
    }

    #[cfg(target_os = "linux")]
    {
        if reveal_in_linux_file_manager(&file_path) {
            return Ok(());
        }
    }

    app.opener()
        .reveal_item_in_dir(&file_path)
        .map_err(|e| format!("Failed to reveal item in folder: {}", e))
}

fn cleanup_transcript_cache(app: &AppHandle) {
    if let Ok(cache_dir) = app.path().app_cache_dir() {
        let transcripts_dir = cache_dir.join("transcripts");
        if transcripts_dir.exists() {
            let _ = std::fs::remove_dir_all(&transcripts_dir);
        }
        let staging_dir = cache_dir.join("staging");
        if staging_dir.exists() {
            let _ = std::fs::remove_dir_all(&staging_dir);
        }
    }
}

#[tauri::command]
fn exit_app(app: AppHandle) {
    cleanup_transcript_cache(&app);
    app.exit(0);
}

#[tauri::command]
fn hide_to_tray(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("main") {
        window.hide().map_err(|e| format!("Failed to hide window: {}", e))
    } else {
        Ok(())
    }
}

#[tauri::command]
fn set_window_zoom(window: tauri::WebviewWindow, scale: f64) -> Result<(), String> {
    if !scale.is_finite() || scale <= 0.0 {
        return Err("Scale must be a positive finite number".to_string());
    }
    window.set_zoom(scale).map_err(|e| format!("Failed to set webview zoom: {}", e))
}

fn main() {
    #[cfg(target_os = "linux")]
    {
        // Prevent WebKitGTK double-DPI scaling on modern Linux distributions (e.g. Arch/Wayland)
        // when GDK_SCALE is not explicitly configured by the user.
        if std::env::var("GDK_SCALE").is_err() && std::env::var("GDK_DPI_SCALE").is_err() {
            std::env::set_var("GDK_DPI_SCALE", "1.0");
        }

        // Enforce low-latency PulseAudio / PipeWire-Pulse buffer configuration.
        // Prevents PipeWire-Pulse from requesting a 2-second conservative initial buffer,
        // eliminating multi-second audio/video clock preroll latency in GStreamer/WebKit.
        if std::env::var("PULSE_LATENCY_MSEC").is_err() {
            std::env::set_var("PULSE_LATENCY_MSEC", "60");
        }

        // Resolve WebKit subprocess and GStreamer dependencies inside AppImage environment.
        if let Ok(appdir) = std::env::var("APPDIR") {
            if std::env::var("WEBKIT_DISABLE_SANDBOX").is_err() {
                std::env::set_var("WEBKIT_DISABLE_SANDBOX", "1");
            }

            let mut ld_paths = vec![format!("{}/shared/lib", appdir)];
            let usr_lib_x86 = format!("{}/usr/lib/x86_64-linux-gnu", appdir);
            let usr_lib_arm = format!("{}/usr/lib/aarch64-linux-gnu", appdir);
            let usr_lib_generic = format!("{}/usr/lib", appdir);

            if std::path::Path::new(&usr_lib_x86).is_dir() {
                ld_paths.push(usr_lib_x86);
            }
            if std::path::Path::new(&usr_lib_arm).is_dir() {
                ld_paths.push(usr_lib_arm);
            }
            if std::path::Path::new(&usr_lib_generic).is_dir() {
                ld_paths.push(usr_lib_generic);
            }

            let joined_ld = ld_paths.join(":");
            if let Ok(existing_paths) = std::env::var("LD_LIBRARY_PATH") {
                if let Some(host_clean) = clean_ld_paths(&existing_paths, &appdir) {
                    // Prepend clean host paths before AppImage paths so host drivers take strict priority
                    std::env::set_var("LD_LIBRARY_PATH", format!("{}:{}", host_clean, joined_ld));
                } else {
                    std::env::set_var("LD_LIBRARY_PATH", joined_ld);
                }
            } else {
                std::env::set_var("LD_LIBRARY_PATH", joined_ld);
            }

            // Configure bundled GStreamer plugins inside the AppImage to isolate strictly from host plugins
            let bundled_gst_dirs = [
                format!("{}/usr/lib/gstreamer-1.0", appdir),
                format!("{}/usr/lib/x86_64-linux-gnu/gstreamer-1.0", appdir),
                format!("{}/usr/lib/aarch64-linux-gnu/gstreamer-1.0", appdir),
            ];
            let existing_bundled_gst: Vec<String> = bundled_gst_dirs
                .into_iter()
                .filter(|p| std::path::Path::new(p).is_dir())
                .collect();

            if !existing_bundled_gst.is_empty() {
                let joined_bundled = existing_bundled_gst.join(":");
                std::env::set_var("GST_PLUGIN_SYSTEM_PATH_1_0", &joined_bundled);
                std::env::set_var("GST_PLUGIN_PATH_1_0", &joined_bundled);

                // Prioritize ALSA sink over PulseAudio sink in AppImage environment.
                // Under modern Linux with PipeWire, GStreamer 1.20's pulsesink encounters severe
                // buffer preroll latency (2-3s) and pa_stream cork/uncork deadlocks when toggling
                // playback, whereas alsasink connects directly to pipewire-alsa with instantaneous
                // (<10ms) latency and reliable synchronous state transitions.
                if std::env::var("GST_PLUGIN_FEATURE_RANK").is_err() {
                    std::env::set_var("GST_PLUGIN_FEATURE_RANK", "alsasink:300,pulsesink:0");
                }
                if std::env::var("PIPEWIRE_LATENCY").is_err() {
                    std::env::set_var("PIPEWIRE_LATENCY", "256/48000");
                }

                // Enable single-instance scanner reuse to avoid spawning 180+ processes over FUSE
                std::env::set_var("GST_REGISTRY_REUSE_PLUGIN_SCANNER", "yes");

                // Clean up any stale per-PID temporary registries from previous application versions
                let temp_dir = std::env::temp_dir();
                if let Ok(entries) = std::fs::read_dir(&temp_dir) {
                    for entry in entries.flatten() {
                        let path = entry.path();
                        if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
                            if name.starts_with("whisper_appimage_gst_registry_") && name.ends_with(".bin") {
                                let _ = std::fs::remove_file(path);
                            }
                        }
                    }
                }

                // Persist the GStreamer plugin registry in standard user cache directory.
                // This converts the 10-second cold FUSE scan into a 5-millisecond instant load on all subsequent launches.
                let cache_base = std::env::var("XDG_CACHE_HOME")
                    .map(std::path::PathBuf::from)
                    .ok()
                    .or_else(|| std::env::var("HOME").map(|h| std::path::PathBuf::from(h).join(".cache")).ok())
                    .unwrap_or_else(std::env::temp_dir);

                let app_cache_dir = cache_base.join("whisper-desktop");
                let _ = std::fs::create_dir_all(&app_cache_dir);
                let registry_path = app_cache_dir.join("appimage_gst_registry_v3.bin");
                std::env::set_var("GST_REGISTRY_1_0", registry_path.to_string_lossy().as_ref());

                // Look for bundled gst-plugin-scanner (supports both x86_64 and aarch64)
                let scanner_candidates = [
                    format!("{}/usr/lib/gstreamer1.0/gstreamer-1.0/gst-plugin-scanner", appdir),
                    format!("{}/usr/lib/x86_64-linux-gnu/gstreamer1.0/gstreamer-1.0/gst-plugin-scanner", appdir),
                    format!("{}/usr/lib/x86_64-linux-gnu/gstreamer-1.0/gst-plugin-scanner", appdir),
                    format!("{}/usr/lib/aarch64-linux-gnu/gstreamer1.0/gstreamer-1.0/gst-plugin-scanner", appdir),
                    format!("{}/usr/lib/aarch64-linux-gnu/gstreamer-1.0/gst-plugin-scanner", appdir),
                    format!("{}/usr/libexec/gstreamer-1.0/gst-plugin-scanner", appdir),
                    format!("{}/usr/lib/gstreamer-1.0/gst-plugin-scanner", appdir),
                ];
                for scanner in &scanner_candidates {
                    if std::path::Path::new(scanner).is_file() {
                        std::env::set_var("GST_PLUGIN_SCANNER_1_0", scanner);
                        std::env::set_var("GST_PLUGIN_SCANNER", scanner);
                        break;
                    }
                }

                // Trigger non-blocking background warm-up of the GStreamer registry so that
                // the very first video loaded by the user in Hardsub opens instantly (0ms delay)
                trigger_gstreamer_warmup();
            } else {
                // If AppImage has no bundled media plugins, empty the system path to prevent symbol clashes with host
                std::env::set_var("GST_PLUGIN_SYSTEM_PATH_1_0", "");
            }
        } else {
            // Native host execution (dev mode, deb, rpm):
            // Configure GStreamer plugin search paths on host Linux to ensure WebKitGTK
            // can resolve audio/video sinks (autoaudiosink, pulsesink, pipewiresink)
            let default_gst_plugin_dirs = [
                "/usr/lib/x86_64-linux-gnu/gstreamer-1.0",
                "/usr/lib64/gstreamer-1.0",
                "/usr/lib/gstreamer-1.0",
                "/usr/local/lib/gstreamer-1.0",
                "/usr/lib/i386-linux-gnu/gstreamer-1.0",
                "/usr/lib/aarch64-linux-gnu/gstreamer-1.0",
            ];
            let existing_gst_dirs: Vec<String> = default_gst_plugin_dirs
                .iter()
                .filter(|p| std::path::Path::new(p).is_dir())
                .map(|s| s.to_string())
                .collect();

            if !existing_gst_dirs.is_empty() {
                let joined = existing_gst_dirs.join(":");
                if let Ok(existing_sys) = std::env::var("GST_PLUGIN_SYSTEM_PATH_1_0") {
                    if !existing_sys.contains(&joined) {
                        std::env::set_var("GST_PLUGIN_SYSTEM_PATH_1_0", format!("{}:{}", existing_sys, joined));
                    }
                } else {
                    std::env::set_var("GST_PLUGIN_SYSTEM_PATH_1_0", &joined);
                }
                if let Ok(existing_path) = std::env::var("GST_PLUGIN_PATH_1_0") {
                    if !existing_path.contains(&joined) {
                        std::env::set_var("GST_PLUGIN_PATH_1_0", format!("{}:{}", existing_path, joined));
                    }
                } else {
                    std::env::set_var("GST_PLUGIN_PATH_1_0", &joined);
                }
            }
        }
    }

    let hardware_monitor = Arc::new(Mutex::new(HardwareMonitor::new()));
    let app_logs = Arc::new(AppLogs::new());
    let transcription_session = Arc::new(Mutex::new(TranscriptionSession {
        child_pid: None,
        phase: SessionPhase::Idle,
        cancel_requested: false,
        pending_wav_path: None,
    }));
    let hardsub_session = Arc::new(Mutex::new(HardsubSession {
        child_pid: None,
        is_running: false,
        cancel_requested: false,
    }));
    let download_session = Arc::new(Mutex::new(DownloadSession::new()));
    let app_logs_for_sink = app_logs.clone();

    let app = tauri::Builder::default()
        .setup(move |_app| {
            let media_server = Arc::new(tauri::async_runtime::block_on(video_server::MediaServer::start())
                .map_err(std::io::Error::other)?);
            let preview_root = _app.path().app_cache_dir()?.join("hardsub-preview");
            if preview_root.exists() {
                let _ = std::fs::remove_dir_all(&preview_root);
            }
            _app.manage(media_preview::PreviewState::new(media_server.clone(), preview_root));
            _app.manage(media_server);
            let logs_for_sink = app_logs_for_sink.clone();
            let handle_for_sink = _app.handle().clone();
            settings::register_log_sink(Arc::new(move |message| {
                logs_for_sink.log(&handle_for_sink, "Settings", message);
            }));

            // Setup System Tray Icon and Context Menu
            use tauri::{
                menu::{Menu, MenuItem},
                tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
                Manager,
            };

            let show_item = MenuItem::with_id(_app, "show", "Open Whisper Desktop", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(_app, "quit", "Quit Application", true, None::<&str>)?;
            let tray_menu = Menu::with_items(_app, &[&show_item, &quit_item])?;

            if let Some(icon) = _app.default_window_icon() {
                let _tray = TrayIconBuilder::new()
                    .icon(icon.clone())
                    .tooltip("Whisper Desktop")
                    .menu(&tray_menu)
                    .show_menu_on_left_click(false)
                    .on_menu_event(|app, event| match event.id.as_ref() {
                        "show" => {
                            if let Some(window) = app.get_webview_window("main") {
                                let _ = window.show();
                                let _ = window.unminimize();
                                let _ = window.set_focus();
                            }
                        }
                        "quit" => {
                            app.exit(0);
                        }
                        _ => {}
                    })
                    .on_tray_icon_event(|tray, event| {
                        if let TrayIconEvent::Click {
                            button: MouseButton::Left,
                            button_state: MouseButtonState::Up,
                            ..
                        } = event
                        {
                            let app = tray.app_handle();
                            if let Some(window) = app.get_webview_window("main") {
                                if window.is_visible().unwrap_or(false) {
                                    let _ = window.set_focus();
                                } else {
                                    let _ = window.show();
                                    let _ = window.unminimize();
                                    let _ = window.set_focus();
                                }
                            }
                        }
                    })
                    .build(_app)?;
            }

            let initial_settings = load_settings_file();
            let initial_scale = initial_settings.ui_scale;
            if let Some(window) = _app.get_webview_window("main") {
                if (initial_scale - 1.0).abs() > 0.001 {
                    let _ = window.set_zoom(initial_scale);
                }
            }

            cleanup_transcript_cache(&_app.handle());

            #[cfg(target_os = "linux")]
            {
                use webkit2gtk::{WebViewExt, PermissionRequestExt, SettingsExt};
                if let Some(window) = _app.get_webview_window("main") {
                    let _ = window.with_webview(move |webview| {
                        let webview = webview.inner();
                        webview.connect_permission_request(|_webview, req| {
                            req.allow();
                            true
                        });
                        webview.set_zoom_level(initial_scale);
                        if let Some(settings) = webview.settings() {
                            settings.set_enable_smooth_scrolling(false);
                        }
                    });
                }
            }
            Ok(())
        })
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .manage(HardwareState(hardware_monitor))
        .manage(LogState(app_logs))
        .manage(TranscriptionState(transcription_session))
        .manage(HardsubState(hardsub_session))
        .manage(DownloadState(download_session))
        .invoke_handler(tauri::generate_handler![
            load_settings,
            save_settings,
            reset_whisper_core_settings,
            check_build,
            probe_media_file,
            convert_media_file,
            start_transcription_task,
            cancel_transcription,
            cancel_hardsub_task,
            get_logs,
            clear_logs,
            scan_models,
            select_file,
            select_subtitle_file,
            select_files,
            select_directory,
            verify_directory_writable,
            read_text_file_content,
            find_existing_video_file,
            write_text_file_content,
            start_download_model_task,
            get_all_models_status,
            pause_download_model,
            delete_model_file,
            get_system_specs,
            fetch_provider_models,
            translate_transcription_files,
            preview_translate_first_lines,
            cancel_preview_translate,
            get_translation_checkpoint_info,
            clear_translation_checkpoint,
            store_keyring_credential,
            get_keyring_credential,
            delete_keyring_credential,
            get_system_fonts,
            check_hardware_encoders,
            get_font_render_scale,
            start_hardsub_task,
            cleanup_hardsub_temp_ass,
            get_ffmpeg_status,
            get_whisper_status,
            copy_to_clipboard,
            open_file_in_editor,
            show_in_folder,
            exit_app,
            hide_to_tray,
            set_window_zoom,
            media_preview::begin_hardsub_preview,
            media_preview::advance_hardsub_preview,
            media_preview::release_hardsub_preview,
            media_preview::probe_hardsub_source,
            get_transcript_session_data,
            stream_media_file,
            revoke_media_stream,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application");
    // 0 = running, 1 = draining, 2 = drained. Repeated quit requests must
    // remain prevented until both preview children and media readers settle.
    let exit_state = Arc::new(std::sync::atomic::AtomicU8::new(0));
    app.run(move |app, event| {
        if let tauri::RunEvent::ExitRequested { api, .. } = event {
            use std::sync::atomic::Ordering;
            if exit_state.load(Ordering::Acquire) == 2 { return; }
            api.prevent_exit();
            if exit_state.compare_exchange(0, 1, Ordering::AcqRel, Ordering::Acquire).is_err() { return; }
            let app = app.clone();
            let exit_state = exit_state.clone();
            tauri::async_runtime::spawn(async move {
                downloader::shutdown_downloads(&app.state::<DownloadState>().0).await;
                hardsub::shutdown_hardsub(&app, &app.state::<LogState>().0, &app.state::<HardsubState>().0).await;
                app.state::<media_preview::PreviewState>().shutdown().await;
                app.state::<Arc<video_server::MediaServer>>().shutdown().await;
                cleanup_transcript_cache(&app);
                exit_state.store(2, Ordering::Release);
                app.exit(0);
            });
        }
    });
}

#[cfg(test)]
mod main_tests {
    use super::*;

    #[test]
    fn test_ensure_directory_exists_if_folder() {
        let nonce = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let temp_dir = std::env::temp_dir().join(format!("whisper_main_test_folder_{}", nonce));
        let path_str = temp_dir.to_string_lossy().to_string();

        assert!(!temp_dir.exists());
        ensure_directory_exists_if_folder(&path_str);
        assert!(temp_dir.exists() && temp_dir.is_dir());

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    #[cfg(target_os = "linux")]
    fn test_clean_ld_paths_filters_appdir_and_mount() {
        let appdir = "/tmp/.mount_whispe12345";
        let raw = format!("{}/usr/lib:/usr/local/lib:{}/lib:/tmp/.mount_other/lib:/opt/custom/lib", appdir, appdir);
        let cleaned = clean_ld_paths(&raw, appdir);
        assert_eq!(cleaned, Some("/usr/local/lib:/opt/custom/lib".to_string()));
    }

    #[test]
    #[cfg(target_os = "linux")]
    fn test_clean_ld_paths_returns_none_when_all_paths_are_appimage() {
        let appdir = "/tmp/.mount_whispe12345";
        let raw = format!("{}/usr/lib:{}/lib:/tmp/.mount_test/lib", appdir, appdir);
        let cleaned = clean_ld_paths(&raw, appdir);
        assert_eq!(cleaned, None);
    }

    #[test]
    #[cfg(target_os = "linux")]
    fn test_clean_ld_paths_handles_empty_or_whitespace() {
        assert_eq!(clean_ld_paths("", ""), None);
        assert_eq!(clean_ld_paths("   :  : ", ""), None);
    }

    #[test]
    fn test_walk_models_dir_discovers_custom_and_standard_models() {
        let nonce = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let temp_dir = std::env::temp_dir().join(format!("whisper_models_test_{}", nonce));
        let nested_dir = temp_dir.join("nested");
        std::fs::create_dir_all(&nested_dir).unwrap();

        // Create various test model files
        let files = [
            "ggml-base.bin",
            "whisper-persian-v4.bin",
            "custom-finetune.gguf",
            "ggml-silero-v6.2.0.bin",
            "ggml-base-encoder-openvino.bin",
            "downloading.bin.tmp",
            "notes.txt",
        ];
        for f in &files {
            std::fs::write(temp_dir.join(f), b"test").unwrap();
        }
        std::fs::write(nested_dir.join("whisper-persian-v3.bin"), b"test").unwrap();

        let mut visited = std::collections::HashSet::new();
        let mut trans_models = Vec::new();
        let mut vad_models = Vec::new();

        walk_models_dir(
            &temp_dir,
            &temp_dir,
            "Standard",
            0,
            &mut visited,
            &mut trans_models,
            &mut vad_models,
        );

        trans_models.sort();
        vad_models.sort();

        assert_eq!(
            trans_models,
            vec![
                "custom-finetune.gguf".to_string(),
                "ggml-base.bin".to_string(),
                "nested/whisper-persian-v3.bin".to_string(),
                "whisper-persian-v4.bin".to_string(),
            ]
        );
        assert_eq!(
            vad_models,
            vec!["ggml-silero-v6.2.0.bin".to_string()]
        );

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_all_invoke_handlers_are_allowed_in_acl() {
        let main_src = include_str!("main.rs");
        let toml_src = include_str!("../permissions/allow-all-custom.toml");

        let handler_start = main_src
            .find("tauri::generate_handler![")
            .expect("generate_handler! not found in main.rs");
        let after_start = &main_src[handler_start..];
        let handler_end = after_start
            .find("])")
            .expect("end of generate_handler! not found");
        let handler_block = &after_start[..handler_end];

        let mut registered_handlers = std::collections::BTreeSet::new();
        for line in handler_block.lines().skip(1) {
            let trimmed = line.trim().trim_end_matches(',');
            if trimmed.is_empty() || trimmed.starts_with("//") {
                continue;
            }
            let command_name = trimmed.rsplit("::").next().unwrap().trim();
            registered_handlers.insert(command_name.to_string());
        }

        let mut allowed_commands = std::collections::BTreeSet::new();
        for line in toml_src.lines() {
            let trimmed = line.trim().trim_end_matches(',');
            if trimmed.starts_with('"') && trimmed.ends_with('"') && trimmed.len() >= 2 {
                let name = &trimmed[1..trimmed.len() - 1];
                allowed_commands.insert(name.to_string());
            }
        }

        let missing: Vec<_> = registered_handlers
            .difference(&allowed_commands)
            .cloned()
            .collect();
        assert!(
            missing.is_empty(),
            "The following commands are registered in generate_handler! but missing from allow-all-custom.toml: {:?}",
            missing
        );

        let obsolete: Vec<_> = allowed_commands
            .difference(&registered_handlers)
            .cloned()
            .collect();
        assert!(
            obsolete.is_empty(),
            "The following commands in allow-all-custom.toml are not registered in generate_handler!: {:?}",
            obsolete
        );
    }

    #[tokio::test]
    async fn test_write_and_read_text_file_content_atomic_and_case_insensitive() {
        let nonce = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        let temp_dir = std::env::temp_dir().join(format!("whisper_text_io_test_{}", nonce));
        std::fs::create_dir_all(&temp_dir).unwrap();

        let srt_path = temp_dir.join("TEST_SUB.SRT");
        let srt_str = srt_path.to_string_lossy().to_string();

        write_text_file_content(srt_str.clone(), "Initial content".to_string())
            .expect("First write should succeed");
        write_text_file_content(srt_str.clone(), "Updated atomic content".to_string())
            .expect("Overwrite via atomic_replace_file should succeed");

        let read_back = read_text_file_content(srt_str)
            .await
            .expect("Reading uppercase .SRT extension should succeed");
        assert_eq!(read_back, "Updated atomic content");

        let sub_path = temp_dir.join("legacy.sub");
        std::fs::write(&sub_path, "{1}{1}25\n{25}{75}Test").unwrap();
        let sub_read = read_text_file_content(sub_path.to_string_lossy().to_string())
            .await
            .expect("Reading .sub subtitle extension should succeed");
        assert!(sub_read.contains("Test"));

        let disallowed_path = temp_dir.join("script.exe").to_string_lossy().to_string();
        assert!(write_text_file_content(disallowed_path, "bad".to_string()).is_err());

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    #[cfg(target_os = "linux")]
    fn test_is_text_or_subtitle_file() {
        assert!(is_text_or_subtitle_file("test.srt"));
        assert!(is_text_or_subtitle_file("UPPERCASE.VTT"));
        assert!(is_text_or_subtitle_file("/path/to/movie.ass"));
        assert!(is_text_or_subtitle_file("/path/to/notes.txt"));
        assert!(is_text_or_subtitle_file("export.json"));
        assert!(is_text_or_subtitle_file("transcript.lrc"));
        assert!(!is_text_or_subtitle_file("video.mp4"));
        assert!(!is_text_or_subtitle_file("audio.wav"));
        assert!(!is_text_or_subtitle_file("archive.tar.gz"));
        assert!(!is_text_or_subtitle_file("binary.bin"));
    }

    #[test]
    fn test_get_transcript_session_data_explicit_contract() {
        let temp_dir = std::env::temp_dir().join(format!("whisper_session_test_{}", std::process::id()));
        std::fs::create_dir_all(&temp_dir).unwrap();
        let valid_json_path = temp_dir.join("sample.json");
        std::fs::write(&valid_json_path, r#"{"test":"ok"}"#).unwrap();

        // 1. Valid file path returns file content
        let res = get_transcript_session_data(Some(valid_json_path.to_string_lossy().to_string()));
        assert_eq!(res.unwrap(), r#"{"test":"ok"}"#);

        // 2. Non-existent file path returns explicit Err, not falling back to memory
        let res_err = get_transcript_session_data(Some(temp_dir.join("nonexistent.json").to_string_lossy().to_string()));
        assert!(res_err.is_err());
        assert!(res_err.unwrap_err().contains("does not exist"));

        // 3. Non-json file path returns explicit Err
        let txt_path = temp_dir.join("sample.txt");
        std::fs::write(&txt_path, "hello").unwrap();
        let res_non_json = get_transcript_session_data(Some(txt_path.to_string_lossy().to_string()));
        assert!(res_non_json.is_err());

        // 4. None falls back to memory cache
        transcribe::set_last_transcript_json(r#"{"memory":"active"}"# .to_string());
        let res_none = get_transcript_session_data(None);
        assert_eq!(res_none.unwrap(), r#"{"memory":"active"}"#);

        // 5. Handles invalid UTF-8 bytes gracefully via lossy decoding without failing
        let lossy_json_path = temp_dir.join("lossy.json");
        let invalid_utf8_bytes = vec![0x7b, 0x22, 0x74, 0x65, 0x73, 0x74, 0x22, 0x3a, 0x22, 0xff, 0xfe, 0x22, 0x7d];
        std::fs::write(&lossy_json_path, &invalid_utf8_bytes).unwrap();
        let res_lossy = get_transcript_session_data(Some(lossy_json_path.to_string_lossy().to_string()));
        assert!(res_lossy.is_ok());
        assert!(res_lossy.unwrap().contains(char::REPLACEMENT_CHARACTER));

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_find_existing_video_file_matches_uppercase_extension_case_insensitively() {
        let nonce = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let temp_dir = std::env::temp_dir().join(format!("whisper_video_lookup_{}_{}", std::process::id(), nonce));
        std::fs::create_dir_all(&temp_dir).unwrap();

        let video_path = temp_dir.join("Movie.MP4");
        std::fs::write(&video_path, b"video").unwrap();
        let non_video_path = temp_dir.join("notes.TXT");
        std::fs::write(&non_video_path, b"text").unwrap();

        let candidates = vec![
            temp_dir.join("Movie.mkv").to_string_lossy().to_string(),
            temp_dir.join("Movie.mp4").to_string_lossy().to_string(),
        ];
        let matched = find_existing_video_file_sync(&candidates);
        assert_eq!(matched.as_deref(), Some(video_path.to_string_lossy().as_ref()));

        // Non-video extensions are never matched even if present
        let non_video_candidates = vec![temp_dir.join("notes.txt").to_string_lossy().to_string()];
        assert_eq!(find_existing_video_file_sync(&non_video_candidates), None);

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_sort_vad_models_desc_orders_highest_semantic_version_first() {
        let mut models = vec![
            "ggml-silero-v5.1.2.bin".to_string(),
            "ggml-silero-vad.bin".to_string(),
            "ggml-silero-v6.2.0.bin".to_string(),
            "ggml-silero-v6.10.0.bin".to_string(),
            "ggml-silero-vad-v6.2.3.bin".to_string(),
            "ggml-silero-v7.0.0.bin".to_string(),
        ];
        sort_vad_models_desc(&mut models);
        assert_eq!(
            models,
            vec![
                "ggml-silero-v7.0.0.bin".to_string(),
                "ggml-silero-v6.10.0.bin".to_string(),
                "ggml-silero-vad-v6.2.3.bin".to_string(),
                "ggml-silero-v6.2.0.bin".to_string(),
                "ggml-silero-v5.1.2.bin".to_string(),
                "ggml-silero-vad.bin".to_string(),
            ]
        );
    }

    #[test]
    fn test_find_highest_vad_model_picks_highest_version_in_dir() {
        let nonce = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let temp_dir = std::env::temp_dir().join(format!("whisper_vad_highest_{}_{}", std::process::id(), nonce));
        std::fs::create_dir_all(&temp_dir).unwrap();

        for f in [
            "ggml-silero-v5.1.2.bin",
            "ggml-silero-v6.2.0.bin",
            "ggml-silero-vad-v6.2.3.bin",
        ] {
            std::fs::write(temp_dir.join(f), b"test").unwrap();
        }

        let highest = find_highest_vad_model(&temp_dir);
        assert_eq!(highest.as_deref(), Some("ggml-silero-vad-v6.2.3.bin"));

        // Case-insensitive discovery for manually placed Silero files
        std::fs::write(temp_dir.join("Silero-VAD-v7.1.0.BIN"), b"test").unwrap();
        let highest_case = find_highest_vad_model(&temp_dir);
        assert_eq!(highest_case.as_deref(), Some("Silero-VAD-v7.1.0.BIN"));

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_walk_models_dir_matches_openvino_encoders_case_insensitively() {
        let nonce = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let temp_dir = std::env::temp_dir().join(format!("whisper_ov_case_{}_{}", std::process::id(), nonce));
        std::fs::create_dir_all(&temp_dir).unwrap();

        std::fs::write(temp_dir.join("ggml-base.BIN"), b"model").unwrap();
        std::fs::write(temp_dir.join("ggml-base-encoder-OPENVINO.BIN"), b"encoder").unwrap();
        std::fs::write(temp_dir.join("ggml-small.bin"), b"model_without_encoder").unwrap();

        let mut visited = std::collections::HashSet::new();
        let mut trans_models = Vec::new();
        let mut vad_models = Vec::new();

        walk_models_dir(
            &temp_dir,
            &temp_dir,
            "OpenVINO",
            0,
            &mut visited,
            &mut trans_models,
            &mut vad_models,
        );

        assert_eq!(trans_models, vec!["ggml-base.BIN".to_string()]);
        assert!(vad_models.is_empty());

        let _ = std::fs::remove_dir_all(&temp_dir);
    }
}
