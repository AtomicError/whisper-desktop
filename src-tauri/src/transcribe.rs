use std::path::{Path, PathBuf};
use std::process::Stdio;
use tokio::io::{AsyncBufReadExt, AsyncBufRead, BufReader};
use tokio::process::Command;
use std::sync::Arc;
use tauri::{AppHandle, Emitter};
use tauri_plugin_notification::NotificationExt;

fn send_notification(app: &AppHandle, title: &str, body: &str) {
    let _ = app.notification().builder().title(title).body(body).show();
}
use regex::Regex;
use std::fs;
use std::time::Instant;

use crate::logger::AppLogs;
use crate::settings::WhisperSettings;

/// Drop guard that removes a file when the guard goes out of scope (including on panic).
struct FileGuard(std::path::PathBuf);
impl Drop for FileGuard {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

#[derive(serde::Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct FileMetadata {
    pub name: String,
    pub path: String,
    pub format: String,
    pub size: String,
    pub duration_sec: f64,
    pub exists: bool,
}

#[derive(serde::Serialize, Clone)]
pub struct TranscribeProgress {
    pub progress: f64, // 0.0 to 1.0
    pub message: String,
    pub active: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stage: Option<String>,
}

#[derive(serde::Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct TranscriptionResult {
    pub duration_ms: u64,
    pub speed_factor: f64,
    pub generated_files: Vec<String>,
    pub output_dir: String,
    pub internal_json_path: Option<String>,
}

static LAST_TRANSCRIPT_JSON: std::sync::Mutex<Option<String>> = std::sync::Mutex::new(None);

pub fn set_last_transcript_json(content: String) {
    if let Ok(mut lock) = LAST_TRANSCRIPT_JSON.lock() {
        *lock = Some(content);
    }
}

pub fn get_last_transcript_json() -> Option<String> {
    LAST_TRANSCRIPT_JSON.lock().ok().and_then(|lock| lock.clone())
}

pub async fn probe_file_metadata(app: Option<&AppHandle>, file_path: &str) -> FileMetadata {
    let path = Path::new(file_path);
    let mut meta = FileMetadata {
        name: path.file_name().unwrap_or_default().to_string_lossy().to_string(),
        path: file_path.to_string(),
        format: "Unknown".to_string(),
        size: "0 MB".to_string(),
        duration_sec: 0.0,
        exists: false,
    };
    
    if !path.exists() {
        return meta;
    }
    
    meta.exists = true;
    
    // Size formatting
    if let Ok(fs_meta) = fs::metadata(path) {
        let size_mb = fs_meta.len() as f64 / 1024.0 / 1024.0;
        meta.size = format!("{:.1} MB", size_mb);
    }
    
    // Format detection
    let ext = path.extension().unwrap_or_default().to_string_lossy().to_lowercase();
    let ext_str = ext.as_str();
    if crate::VIDEO_EXTENSIONS.contains(&ext_str) {
        meta.format = "🎥 Video".to_string();
    } else if crate::AUDIO_EXTENSIONS.contains(&ext_str) {
        meta.format = "🎵 Audio".to_string();
    } else {
        meta.format = "📁 File".to_string();
    }
    
    // ffprobe for duration with 30s timeout
    let probe_path = if file_path.starts_with('-') {
        format!("./{}", file_path)
    } else {
        file_path.to_string()
    };
    let ffprobe_bin = crate::ffmpeg_resolver::get_ffprobe_path(app);
    let mut probe_cmd = tokio::process::Command::new(&ffprobe_bin);
    #[cfg(target_os = "windows")]
    probe_cmd.creation_flags(0x08000000);
    #[cfg(target_os = "linux")]
    crate::hardsub::apply_linux_media_env_tokio(&mut probe_cmd);
    probe_cmd
        .args([
            "-v", "error",
            "-show_entries", "format=duration",
            "-of", "default=noprint_wrappers=1:nokey=1",
            &probe_path,
        ])
        .stdin(Stdio::null())
        .kill_on_drop(true);

    let probe_res = tokio::time::timeout(
        std::time::Duration::from_secs(30),
        probe_cmd.output(),
    )
    .await;
    
    if let Ok(Ok(out)) = probe_res {
        let out_str = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if let Ok(secs) = out_str.parse::<f64>() {
            meta.duration_sec = secs;
        }
    }
    
    meta
}

/// Drop guard that resets session state when a background task finishes or errors.
pub struct ActiveSessionGuard {
    pub session: std::sync::Arc<std::sync::Mutex<crate::TranscriptionSession>>,
}

impl Drop for ActiveSessionGuard {
    fn drop(&mut self) {
        if let Ok(mut lock) = self.session.lock() {
            lock.child_pid = None;
            lock.phase = crate::SessionPhase::Idle;
            lock.cancel_requested = false;
        }
    }
}

/// Terminates any active transcription or translation session, escalates to force-kill if
/// needed, and cleans up any unconsumed temporary WAV file.
pub async fn terminate_transcription_session(
    session: &std::sync::Arc<std::sync::Mutex<crate::TranscriptionSession>>,
    wait_after_force_kill: bool,
) -> Result<(), String> {
    let (pid_to_kill, stale_wav) = {
        let mut lock = session.lock().map_err(|e| format!("Lock error: {}", e))?;
        let pending_wav = lock.pending_wav_path.take();
        if lock.phase == crate::SessionPhase::Idle {
            if let Some(wav_path) = pending_wav {
                let _ = fs::remove_file(&wav_path);
                return Ok(());
            }
            return Err("No active transcription or translation session".to_string());
        }
        lock.cancel_requested = true;
        (lock.child_pid, pending_wav)
    };

    if let Some(wav_path) = stale_wav {
        let _ = fs::remove_file(&wav_path);
    }

    if let Some(pid) = pid_to_kill {
        const GRACE_DURATION: std::time::Duration = std::time::Duration::from_millis(1500);

        #[cfg(unix)]
        {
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
            if let Ok(lock) = session.lock() {
                if lock.phase == crate::SessionPhase::Idle {
                    session_ended = true;
                    break;
                }
            }
        }

        if !session_ended {
            let pid_still_ours = if let Ok(lock) = session.lock() {
                lock.phase != crate::SessionPhase::Idle && lock.child_pid == Some(pid)
            } else {
                false
            };

            #[cfg(unix)]
            let process_alive = tokio::process::Command::new("kill")
                .args(["-0", &pid.to_string()])
                .status()
                .await
                .map(|s| s.success())
                .unwrap_or(false);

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

    if wait_after_force_kill {
        let settle_deadline = std::time::Instant::now() + std::time::Duration::from_millis(1500);
        while std::time::Instant::now() < settle_deadline {
            let ended = session.lock().map(|lock| lock.phase == crate::SessionPhase::Idle).unwrap_or(true);
            if ended {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        }
    }

    Ok(())
}

/// Cancels any active transcription or translation session during application shutdown and awaits cleanup.
pub async fn shutdown_transcription(
    session: &std::sync::Arc<std::sync::Mutex<crate::TranscriptionSession>>,
) {
    let _ = terminate_transcription_session(session, true).await;
}

pub fn build_wav_conversion_args<'a>(input: &'a str, output: &'a str, diarize: bool) -> Vec<&'a str> {
    let audio_channels = if diarize { "2" } else { "1" };
    vec![
        "-nostdin",
        "-y",
        "-i", input,
        "-ar", "16000",
        "-ac", audio_channels,
        "-c:a", "pcm_s16le",
        output,
    ]
}

/// Resolves the `-l` language argument passed to `whisper-cli`.
///
/// `whisper-cli` defaults `-l` to `"en"` when omitted, so `"auto"` (and empty
/// values) must explicitly pass `"auto"` to trigger language auto-detection.
pub fn resolve_whisper_language_arg(language: &str) -> String {
    let trimmed = language.trim();
    if trimmed.is_empty() || trimmed.eq_ignore_ascii_case("auto") {
        "auto".to_string()
    } else {
        trimmed.to_string()
    }
}

pub async fn convert_to_wav(
    app: AppHandle,
    logs: Arc<AppLogs>,
    session: Arc<std::sync::Mutex<crate::TranscriptionSession>>,
    file_path: String,
    diarize: Option<bool>,
) -> Result<String, String> {
    logs.log(&app, "FFmpeg", &format!("Starting conversion for: {}", file_path));
    
    // Register phase in session and clean up any unconsumed temp WAV from an aborted prior run
    let stale_wav = {
        let mut lock = session.lock().map_err(|e| format!("Lock error: {}", e))?;
        if lock.phase != crate::SessionPhase::Idle {
            return Err("Another transcription, translation, or encoding task is already running.".to_string());
        }
        lock.phase = crate::SessionPhase::Transcribing;
        lock.cancel_requested = false;
        lock.child_pid = None;
        lock.pending_wav_path.take()
    };
    if let Some(old_wav) = stale_wav {
        let _ = fs::remove_file(old_wav);
    }
    let _session_guard = ActiveSessionGuard { session: session.clone() };

    // Generate temp wav file name in /tmp or system temp dir
    let timestamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    
    let tmp_dir = std::env::temp_dir();
    let tmp_wav = tmp_dir.join(format!("whisper_tmp_{}.wav", timestamp));
    let tmp_wav_str = tmp_wav.to_str().ok_or("Invalid temp wav path")?.to_string();
    
    let _ = app.emit("transcribe-status", TranscribeProgress {
        progress: 0.0,
        message: "Converting to 16kHz WAV...".to_string(),
        active: true,
        stage: Some("converting".to_string()),
    });
    
    let safe_input = if file_path.starts_with('-') {
        format!("./{}", file_path)
    } else {
        file_path.clone()
    };
    let ffmpeg_bin = crate::ffmpeg_resolver::ensure_ffmpeg_available(Some(&app))?;

    // Check cancellation before spawning
    if session.lock().map(|l| l.cancel_requested).unwrap_or(false) {
        let _ = app.emit("transcribe-status", TranscribeProgress {
            progress: 0.0,
            message: "Aborted".to_string(),
            active: false,
            stage: Some("aborted".to_string()),
        });
        return Err("WAV conversion was cancelled by the user.".to_string());
    }

    let use_diarize = diarize.unwrap_or_else(|| crate::settings::load_settings_file().diarize);
    let wav_args = build_wav_conversion_args(&safe_input, &tmp_wav_str, use_diarize);
    let mut cmd = Command::new(&ffmpeg_bin);
    #[cfg(target_os = "windows")]
    cmd.creation_flags(0x08000000);
    cmd.args(&wav_args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);

    #[cfg(unix)]
    {
        cmd.process_group(0);
    }
    #[cfg(target_os = "linux")]
    crate::hardsub::apply_linux_media_env_tokio(&mut cmd);

    let mut child = cmd.spawn()
        .map_err(|e| format!("Failed to execute FFmpeg ({}): {}", ffmpeg_bin.display(), e))?;
        
    let pid = child.id();
    let is_cancelled = if let Ok(mut lock) = session.lock() {
        if lock.cancel_requested {
            true
        } else {
            lock.child_pid = pid;
            false
        }
    } else {
        false
    };

    if is_cancelled {
        let _ = child.kill().await;
        let _ = fs::remove_file(&tmp_wav);
        let _ = app.emit("transcribe-status", TranscribeProgress {
            progress: 0.0,
            message: "Aborted".to_string(),
            active: false,
            stage: Some("aborted".to_string()),
        });
        return Err("WAV conversion was cancelled by the user.".to_string());
    }
        
    let stdout = child.stdout.take().ok_or("Failed to capture ffmpeg stdout")?;
    let stderr = child.stderr.take().ok_or("Failed to capture ffmpeg stderr")?;
    
    let mut stdout_reader = BufReader::new(stdout).lines();
    let mut stderr_reader = BufReader::new(stderr).lines();
    
    let mut stdout_done = false;
    let mut stderr_done = false;
    
    while !stdout_done || !stderr_done {
        tokio::select! {
            res = next_line_lossy(&mut stdout_reader), if !stdout_done => {
                match res {
                    Some(l) => { logs.log(&app, "FFmpeg", &l); }
                    None => stdout_done = true,
                }
            }
            res = next_line_lossy(&mut stderr_reader), if !stderr_done => {
                match res {
                    Some(l) => { logs.log(&app, "FFmpeg", &l); }
                    None => stderr_done = true,
                }
            }
        }
    }
    
    let status = child.wait().await.map_err(|e| format!("ffmpeg execution failed: {}", e))?;

    let was_cancelled = session.lock().map(|l| l.cancel_requested).unwrap_or(false);
    if was_cancelled {
        let _ = fs::remove_file(&tmp_wav);
        let _ = app.emit("transcribe-status", TranscribeProgress {
            progress: 0.0,
            message: "Aborted".to_string(),
            active: false,
            stage: Some("aborted".to_string()),
        });
        return Err("WAV conversion was cancelled by the user.".to_string());
    }

    if !status.success() {
        let _ = fs::remove_file(&tmp_wav);
        return Err(format!("FFmpeg failed with exit code: {:?}", status.code()));
    }

    if let Ok(mut lock) = session.lock() {
        if lock.cancel_requested {
            let _ = fs::remove_file(&tmp_wav);
            let _ = app.emit("transcribe-status", TranscribeProgress {
                progress: 0.0,
                message: "Aborted".to_string(),
                active: false,
                stage: Some("aborted".to_string()),
            });
            return Err("WAV conversion was cancelled by the user.".to_string());
        }
        lock.pending_wav_path = Some(tmp_wav.clone());
    }
    
    let channel_desc = if use_diarize { "Stereo" } else { "Mono" };
    logs.log(&app, "FFmpeg", &format!("WAV conversion finished successfully! Format: PCM 16-bit, 16kHz, {}.", channel_desc));
    let _ = app.emit("transcribe-status", TranscribeProgress {
        progress: 1.0,
        message: "Conversion complete! Ready to transcribe.".to_string(),
        active: false,
        stage: Some("wav_ready".to_string()),
    });
    
    Ok(tmp_wav_str)
}

pub(crate) fn resolve_model_subpath(root: &Path, rel_or_abs: &str) -> PathBuf {
    let p = Path::new(rel_or_abs);
    if p.is_absolute() {
        return p.to_path_buf();
    }
    let mut resolved = root.to_path_buf();
    for comp in rel_or_abs.split(&['/', '\\'][..]) {
        if !comp.is_empty() && comp != "." && comp != ".." {
            resolved.push(comp);
        }
    }
    resolved
}

/// Resolves and validates the active Silero VAD model binary path, falling back to
/// the highest available semantic version in `root` when no explicit model is configured.
pub(crate) fn resolve_vad_model_path(root: &Path, configured_vad_model: &str) -> Result<PathBuf, String> {
    let trimmed = configured_vad_model.trim();
    let vad_model_name = if !trimmed.is_empty() {
        trimmed.to_string()
    } else {
        crate::find_highest_vad_model(root).ok_or_else(|| {
            "No Silero VAD model found in models directory. Please download a Silero VAD model from the Model Hub.".to_string()
        })?
    };

    let vad_full_path = resolve_model_subpath(root, &vad_model_name);
    if !vad_full_path.is_file() {
        return Err(format!(
            "VAD model file not found: '{}'. Please ensure the VAD model is downloaded.",
            vad_model_name
        ));
    }

    Ok(vad_full_path)
}

pub(crate) fn compute_bin_candidate_rel_paths(backend: &str, exe_ext: &str) -> Vec<PathBuf> {
    let backend_name = backend.to_lowercase();
    let bin_name = format!("whisper-cli-{}{}", backend_name, exe_ext);
    if !backend_name.is_empty() {
        vec![
            PathBuf::from(&backend_name).join(&bin_name),
            PathBuf::from(&bin_name),
        ]
    } else {
        vec![PathBuf::from(&bin_name)]
    }
}

#[cfg(unix)]
fn copy_companion_shared_libs(src_dir: &Path, dst_dir: &Path) {
    use std::os::unix::fs::PermissionsExt;
    if let Ok(entries) = std::fs::read_dir(src_dir) {
        for entry in entries.flatten() {
            let src_file = entry.path();
            if src_file.is_file() {
                if let Some(name) = src_file.file_name() {
                    let name_str = name.to_string_lossy();
                    let is_lib = name_str.ends_with(".so") || name_str.contains(".so.");
                    let is_config = name_str == "cache.json" || name_str.ends_with(".xml") || name_str.ends_with(".json");
                    if is_lib || is_config {
                        let dst_file = dst_dir.join(name);
                        let should_copy = if let (Ok(s_meta), Ok(d_meta)) = (std::fs::metadata(&src_file), std::fs::metadata(&dst_file)) {
                            s_meta.len() != d_meta.len()
                        } else {
                            true
                        };
                        let copy_ok = !should_copy || std::fs::copy(&src_file, &dst_file).is_ok();
                        if copy_ok && is_lib {
                            if let Ok(meta) = std::fs::metadata(&dst_file) {
                                let mut perms = meta.permissions();
                                perms.set_mode(perms.mode() | 0o755);
                                let _ = std::fs::set_permissions(&dst_file, perms);
                            }
                        }
                    }
                }
            }
        }
    }
}

#[cfg(unix)]
fn sync_cached_binaries(
    cache_dir: &Path,
    bin_path: &Path,
    bin_name: &str,
    orig_bin_dir: Option<&Path>,
    sub_folder: Option<&str>,
) -> PathBuf {
    use std::os::unix::fs::PermissionsExt;

    let target_dir = if let Some(sub) = sub_folder {
        let dir = cache_dir.join(sub);
        let _ = std::fs::create_dir_all(&dir);
        dir
    } else {
        let _ = std::fs::create_dir_all(cache_dir);
        cache_dir.to_path_buf()
    };
    let cached_bin = target_dir.join(bin_name);

    let appimage_path = std::env::var("APPIMAGE").ok();
    let appimage_mtime = appimage_path
        .as_ref()
        .and_then(|p| std::fs::metadata(p).ok())
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0);

    let src_bin_mtime = std::fs::metadata(bin_path)
        .ok()
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0);

    let global_stamp = format!(
        "pkg={}:ai={}:{}",
        env!("CARGO_PKG_VERSION"),
        appimage_path.as_deref().unwrap_or(""),
        appimage_mtime
    );

    let stamp_file = cache_dir.join(".whisper_bin_version");
    let global_needs_invalidation = match std::fs::read_to_string(&stamp_file) {
        Ok(prev_stamp) => prev_stamp.trim() != global_stamp.trim(),
        Err(_) => true,
    };

    if global_needs_invalidation {
        // Purge legacy/stale binaries and companion shared libraries across all backends to eliminate ABI mismatch on version upgrade
        for sub in &["standard", "vulkan", "openvino", "cuda"] {
            let _ = std::fs::remove_dir_all(cache_dir.join(sub));
        }
        if let Ok(entries) = std::fs::read_dir(cache_dir) {
            for entry in entries.flatten() {
                let p = entry.path();
                if p.is_file() {
                    let name = p.file_name().unwrap_or_default().to_string_lossy();
                    if name.starts_with("whisper-cli-")
                        || name.starts_with("libggml")
                        || name.starts_with("libwhisper")
                        || name.starts_with("libopenvino")
                        || name.starts_with("libtbb")
                        || name.starts_with("libcudart")
                        || name.starts_with("libcublas")
                        || name.starts_with("libnvJitLink")
                        || name.ends_with(".so")
                        || name.contains(".so.")
                    {
                        let _ = std::fs::remove_file(&p);
                    }
                }
            }
        }
        let _ = std::fs::create_dir_all(&target_dir);
        let _ = std::fs::write(&stamp_file, &global_stamp);
    }

    let should_copy = if global_needs_invalidation || !cached_bin.exists() {
        true
    } else if let (Ok(src_meta), Ok(dst_meta)) = (std::fs::metadata(bin_path), std::fs::metadata(&cached_bin)) {
        let dst_bin_mtime = dst_meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_secs())
            .unwrap_or(0);
        src_meta.len() != dst_meta.len() || src_bin_mtime > dst_bin_mtime
    } else {
        true
    };

    if should_copy && std::fs::copy(bin_path, &cached_bin).is_ok() {
        if let Ok(meta) = std::fs::metadata(&cached_bin) {
            let mut perms = meta.permissions();
            perms.set_mode(perms.mode() | 0o755);
            let _ = std::fs::set_permissions(&cached_bin, perms);
        }
    }

    // Copy companion shared libraries (.so / .so.*) and configs from original directory to target_dir
    if let Some(orig_dir) = orig_bin_dir {
        copy_companion_shared_libs(orig_dir, &target_dir);
        if sub_folder.is_some() {
            if let Some(parent) = orig_dir.parent() {
                copy_companion_shared_libs(parent, cache_dir);
            }
        }
    }

    if cached_bin.exists() {
        cached_bin
    } else {
        bin_path.to_path_buf()
    }
}

pub async fn run_transcription(
    app: AppHandle,
    logs: std::sync::Arc<AppLogs>,
    session: std::sync::Arc<std::sync::Mutex<crate::TranscriptionSession>>,
    mut settings: WhisperSettings,
    wav_path: String,
    mut duration_sec: f64,
) -> Result<TranscriptionResult, String> {
    settings.sanitize_and_validate();
    let wav_path_buf = std::path::PathBuf::from(&wav_path);
    let stale_wav = {
        let mut lock = session.lock().map_err(|e| format!("Session lock error: {}", e))?;
        if lock.phase != crate::SessionPhase::Idle {
            return Err("Another transcription, translation, or encoding task is already running.".to_string());
        }
        lock.phase = crate::SessionPhase::Transcribing;
        lock.cancel_requested = false;
        lock.child_pid = None;
        lock.pending_wav_path.take()
    };
    // Register FileGuard only AFTER claiming ownership of the Idle session so a
    // rejected concurrent invocation cannot delete the active session's WAV file.
    let _wav_guard = FileGuard(wav_path_buf.clone());
    if let Some(old_wav) = stale_wav {
        if old_wav != wav_path_buf {
            let _ = fs::remove_file(old_wav);
        }
    }
    let _guard = ActiveSessionGuard { session: session.clone() };
    let start_time = Instant::now();
    let file_name = Path::new(&settings.input_file)
        .file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .to_string();
        
    // Trigger OS-level notification
    send_notification(&app, "Transcription Started", &format!("Processing {}...", file_name));
        
    let root = Path::new(&settings.models_dir);
    let backend_name = settings.selected_backend.to_lowercase();
    let exe_ext = std::env::consts::EXE_SUFFIX;
    let bin_name = format!("whisper-cli-{}{}", backend_name, exe_ext);
    let is_system_source = settings.whisper_source.eq_ignore_ascii_case("system")
        || crate::settings::is_unbundled_build();

    use tauri::Manager;
    let bin_path = if is_system_source {
        crate::whisper_resolver::resolve_whisper_binary_for_execution(
            Some(&app),
            &settings.selected_backend,
            Some("system"),
        )?
    } else {
        let mut resolved_bin: Option<std::path::PathBuf> = None;
        let candidates = compute_bin_candidate_rel_paths(&settings.selected_backend, exe_ext);

        for candidate in &candidates {
            let cand_str = candidate.to_string_lossy();
            // 1. Tauri BaseDirectory::Resource
            if let Ok(p) = app.path().resolve(format!("resources/{}", cand_str), tauri::path::BaseDirectory::Resource) {
                if p.exists() {
                    resolved_bin = Some(p);
                    break;
                }
            }
            if let Ok(p) = app.path().resolve(&*cand_str, tauri::path::BaseDirectory::Resource) {
                if p.exists() {
                    resolved_bin = Some(p);
                    break;
                }
            }

            // 2. Next to running executable (Portable / Standalone mode)
            if let Ok(exe_path) = std::env::current_exe() {
                if let Some(parent) = exe_path.parent() {
                    let res_sub = parent.join("resources").join(candidate);
                    if res_sub.exists() {
                        resolved_bin = Some(res_sub);
                        break;
                    } else {
                        let next_to_exe = parent.join(candidate);
                        if next_to_exe.exists() {
                            resolved_bin = Some(next_to_exe);
                            break;
                        }
                    }
                }
            }

            // 3. Dev environment paths
            if let Ok(cwd) = std::env::current_dir() {
                let dev_sub = cwd.join("src-tauri").join("resources").join(candidate);
                if dev_sub.exists() {
                    resolved_bin = Some(dev_sub);
                    break;
                } else {
                    let dev_direct = cwd.join("resources").join(candidate);
                    if dev_direct.exists() {
                        resolved_bin = Some(dev_direct);
                        break;
                    }
                }
            }
        }

        let p = match resolved_bin {
            Some(path) => path,
            None => {
                return Err(format!(
                    "Whisper CLI binary ('{}') not found. Please ensure the compiled binary is placed into 'resources/' or 'src-tauri/resources/'.",
                    bin_name
                ));
            }
        };

        // Check if the binary is a placeholder text file instead of a real compiled binary
        if let Ok(meta) = fs::metadata(&p) {
            if meta.len() < 100_000 {
                return Err(format!(
                    "Whisper binary for backend '{}' ({}) is a placeholder file (size: {} bytes). Please place a real compiled binary executable in src-tauri/resources/.",
                    settings.selected_backend, bin_name, meta.len()
                ));
            }
        }

        p
    };

    // Ensure executable permissions on Unix platforms.
    // If the binary is inside a read-only filesystem (like an AppImage mount) or execution is restricted,
    // we copy the binary and any companion shared libraries to the user's writable cache directory first.
    #[cfg(unix)]
    let orig_bin_dir = if !is_system_source {
        bin_path.parent().map(|p| p.to_path_buf())
    } else {
        None
    };
    #[cfg(unix)]
    let mut bin_path = bin_path;
    #[cfg(unix)]
    if !is_system_source {
        use std::os::unix::fs::PermissionsExt;
        
        let mut needs_copy = std::env::var("APPIMAGE").is_ok() || std::env::var("APPDIR").is_ok();
        
        if !needs_copy {
            if let Ok(meta) = std::fs::metadata(&bin_path) {
                let perms = meta.permissions();
                if perms.mode() & 0o111 == 0 {
                    let mut new_perms = perms.clone();
                    new_perms.set_mode(perms.mode() | 0o111);
                    if std::fs::set_permissions(&bin_path, new_perms).is_err() {
                        needs_copy = true;
                    }
                }
            }
        }
        
        if needs_copy {
            if let Ok(cache_dir) = app.path().app_cache_dir() {
                let sub_folder_str = bin_path
                    .parent()
                    .and_then(|p| p.file_name())
                    .map(|n| n.to_string_lossy().to_string())
                    .filter(|name| !name.eq_ignore_ascii_case("resources") && !name.eq_ignore_ascii_case("bin"));
                bin_path = sync_cached_binaries(
                    &cache_dir,
                    &bin_path,
                    &bin_name,
                    orig_bin_dir.as_deref(),
                    sub_folder_str.as_deref(),
                );
            }
        }
    }
    
    // Resolve output directory based on user settings, multi-disk support, and write-permission safety
    let input_path = Path::new(&settings.input_file);
    let base_name = input_path.file_stem().unwrap_or_default().to_string_lossy();
    let parent_dir = input_path.parent().unwrap_or_else(|| Path::new("."));

    let out_dir = resolve_output_dir(&settings, parent_dir);
    let out_name = resolve_non_colliding_output_name(&out_dir, &base_name);
    let out_name_str = out_name.to_str().ok_or("Invalid output name path")?.to_string();
    
    let model_full_path = resolve_model_subpath(root, &settings.model_path);
    if !model_full_path.is_file() {
        return Err(format!(
            "Model file not found: '{}'. Please download this model first from the Model Hub.",
            settings.model_path
        ));
    }

    let resolved_vad_path = if settings.vad {
        Some(resolve_vad_model_path(root, &settings.vad_model)?)
    } else {
        None
    };

    // Create an isolated staging directory so intermediate files and the internal detailed JSON
    // never touch or pollute the user's destination folder.
    let staging_base = if let Ok(cache_dir) = app.path().app_cache_dir() {
        cache_dir.join("staging")
    } else {
        std::env::temp_dir().join("whisper_desktop_staging")
    };
    let run_id = format!(
        "run_{}_{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::SystemTime::UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis()
    );
    let staging_dir = staging_base.join(&run_id);
    let _ = fs::create_dir_all(&staging_dir);
    let staging_out = staging_dir.join(&*base_name);
    let staging_out_str = staging_out.to_string_lossy().to_string();

    // Reset previous transcript JSON memory state
    if let Ok(mut lock) = LAST_TRANSCRIPT_JSON.lock() {
        *lock = None;
    }

    // Build arguments - output to staging directory
    let mut args = vec![
        "-m".to_string(),
        model_full_path.to_string_lossy().to_string(),
        "-f".to_string(),
        wav_path.clone(),
        "-t".to_string(),
        settings.threads.to_string(),
        "-p".to_string(),
        settings.processors.to_string(),
        "-of".to_string(),
        staging_out_str.clone(),
    ];
    
    args.push("-l".to_string());
    args.push(resolve_whisper_language_arg(&settings.language));
    
    if !settings.prompt.is_empty() {
        args.push("--prompt".to_string());
        args.push(settings.prompt.clone());
    }
    
    let ensure_srt = settings.output_srt
        || (!settings.output_txt && !settings.output_vtt && !settings.output_lrc);

    if settings.output_txt { args.push("-otxt".to_string()); }
    if settings.output_vtt { args.push("-ovtt".to_string()); }
    if ensure_srt { args.push("-osrt".to_string()); }
    if settings.output_lrc { args.push("-olrc".to_string()); }
    
    // Always generate full detailed JSON with word-level confidence behind the scenes for UI/studio companion
    args.push("-ojf".to_string());
    args.push("--print-confidence".to_string());
    
    if settings.offset_t > 0 { args.push("-ot".to_string()); args.push(settings.offset_t.to_string()); }
    if settings.duration > 0 { args.push("-d".to_string()); args.push(settings.duration.to_string()); }
    if settings.max_context != -1 { args.push("-mc".to_string()); args.push(settings.max_context.to_string()); }
    if settings.max_len > 0 { args.push("-ml".to_string()); args.push(settings.max_len.to_string()); }
    if settings.split_word { args.push("-sow".to_string()); }
    if settings.best_of != 5 { args.push("-bo".to_string()); args.push(settings.best_of.to_string()); }
    if settings.beam_size != 5 { args.push("-bs".to_string()); args.push(settings.beam_size.to_string()); }
    if settings.audio_ctx > 0 { args.push("-ac".to_string()); args.push(settings.audio_ctx.to_string()); }
    
    if (settings.word_thold - 0.01).abs() > 0.001 { args.push("-wt".to_string()); args.push(format!("{:.2}", settings.word_thold)); }
    if (settings.entropy_thold - 2.40).abs() > 0.001 { args.push("-et".to_string()); args.push(format!("{:.2}", settings.entropy_thold)); }
    if (settings.logprob_thold - -1.00).abs() > 0.001 { args.push("-lpt".to_string()); args.push(format!("{:.2}", settings.logprob_thold)); }
    if (settings.no_speech_thold - 0.60).abs() > 0.001 { args.push("-nth".to_string()); args.push(format!("{:.2}", settings.no_speech_thold)); }
    if settings.temperature != 0.00 { args.push("-tp".to_string()); args.push(format!("{:.2}", settings.temperature)); }
    if (settings.temperature_inc - 0.20).abs() > 0.001 { args.push("-tpi".to_string()); args.push(format!("{:.2}", settings.temperature_inc)); }
    
    if settings.debug_mode { args.push("-debug".to_string()); }
    if settings.translate { args.push("-tr".to_string()); }
    if settings.diarize { args.push("-di".to_string()); }
    if settings.tiny_diarize { args.push("-tdrz".to_string()); }
    if settings.no_fallback { args.push("-nf".to_string()); }
    
    if settings.no_prints { args.push("-np".to_string()); }
    if settings.print_colors { args.push("-pc".to_string()); }
    if settings.print_progress { args.push("-pp".to_string()); }
    if settings.carry_prompt { args.push("--carry-initial-prompt".to_string()); }
    if settings.log_score { args.push("-ls".to_string()); }
    
    if settings.dtw_enabled {
        if let Some(token) = dtw_token_for_model(&settings.model_path) {
            args.push("--dtw".to_string());
            args.push(token.to_string());
        }
        args.push("-nfa".to_string());
    } else if !settings.flash_attn {
        args.push("-nfa".to_string());
    }
    
    if settings.selected_backend == "Standard" { args.push("-ng".to_string()); }
    if settings.device_id != 0 { args.push("-dev".to_string()); args.push(settings.device_id.to_string()); }
    
    if settings.selected_backend == "OpenVINO" && !settings.ov_device.is_empty() {
        args.push("--ov-e-device".to_string());
        args.push(settings.ov_device.clone());
    }
    
    if let Some(vad_full_path) = resolved_vad_path.as_ref() {
        args.push("--vad".to_string());
        args.push("-vm".to_string());
        args.push(vad_full_path.to_string_lossy().to_string());
        args.push("-vt".to_string()); args.push(format!("{:.2}", settings.vad_thold));
        args.push("-vspd".to_string()); args.push(settings.vad_min_speech.to_string());
        args.push("-vsd".to_string()); args.push(settings.vad_min_sil.to_string());
        args.push("-vmsd".to_string()); args.push(format!("{:.1}", settings.vad_max_speech));
        args.push("-vp".to_string()); args.push(settings.vad_speech_pad.to_string());
        args.push("-vo".to_string()); args.push(format!("{:.2}", settings.vad_overlap));
    }
    
    // Check cancellation before spawning
    if session.lock().map(|l| l.cancel_requested).unwrap_or(false) {
        let _ = fs::remove_dir_all(&staging_dir);
        let _ = app.emit("transcribe-status", TranscribeProgress {
            progress: 0.0,
            message: "Aborted".to_string(),
            active: false,
            stage: Some("aborted".to_string()),
        });
        return Err("Whisper process was cancelled by the user.".to_string());
    }

    logs.log(&app, "Whisper", &format!("Spawning Whisper CLI: {} {}", bin_path.display(), args.join(" ")));
    let _ = app.emit("transcribe-status", TranscribeProgress {
        progress: 0.0,
        message: "Running Whisper AI model...".to_string(),
        active: true,
        stage: Some("model_init".to_string()),
    });
    
    let mut cmd = Command::new(&bin_path);
    #[cfg(target_os = "windows")]
    cmd.creation_flags(0x08000000);
    #[cfg(target_os = "linux")]
    if is_system_source {
        crate::sanitize_host_command(cmd.as_std_mut());
    }
    cmd.args(&args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);

    let canonical_bin_dir = if is_system_source {
        std::fs::canonicalize(&bin_path)
            .ok()
            .and_then(|p| p.parent().map(Path::to_path_buf))
    } else {
        None
    };

    if let Some(bin_dir) = bin_path.parent() {
        let effective_bin_dir = canonical_bin_dir.as_deref().unwrap_or(bin_dir);
        cmd.current_dir(effective_bin_dir);

        #[cfg(target_os = "windows")]
        {
            if let Some(old_path) = std::env::var_os("PATH") {
                let mut paths = std::env::split_paths(&old_path).collect::<Vec<_>>();
                for dir in [effective_bin_dir, bin_dir] {
                    let buf = dir.to_path_buf();
                    if !paths.contains(&buf) {
                        paths.insert(0, buf);
                    }
                    if let Some(parent) = dir.parent() {
                        let parent_buf = parent.to_path_buf();
                        if !paths.contains(&parent_buf) {
                            paths.insert(1.min(paths.len()), parent_buf);
                        }
                    }
                }
                if let Ok(new_path) = std::env::join_paths(paths) {
                    cmd.env("PATH", new_path);
                }
            }
        }

        #[cfg(unix)]
        {
            if is_system_source {
                #[cfg(target_os = "linux")]
                {
                    let is_standard_bin_dir = effective_bin_dir == Path::new("/usr/bin")
                        || effective_bin_dir == Path::new("/bin")
                        || effective_bin_dir == Path::new("/usr/local/bin");
                    if !is_standard_bin_dir {
                        let mut paths = Vec::new();
                        for dir in [effective_bin_dir, bin_dir] {
                            let buf = dir.to_path_buf();
                            if !paths.contains(&buf) {
                                paths.push(buf);
                            }
                            if let Some(parent) = dir.parent() {
                                for rel in ["lib", "lib64"] {
                                    let candidate_lib = parent.join(rel);
                                    if candidate_lib.is_dir() && !paths.contains(&candidate_lib) {
                                        paths.push(candidate_lib);
                                    }
                                }
                            }
                        }
                        if let Some(clean_ld) = crate::get_clean_host_ld_library_path() {
                            for p in std::env::split_paths(&clean_ld) {
                                if !paths.contains(&p) {
                                    paths.push(p);
                                }
                            }
                        }
                        if let Ok(new_ld) = std::env::join_paths(paths) {
                            cmd.env("LD_LIBRARY_PATH", new_ld);
                        }
                    }
                }
                #[cfg(not(target_os = "linux"))]
                {
                    let mut paths = vec![effective_bin_dir.to_path_buf()];
                    if bin_dir != effective_bin_dir {
                        paths.push(bin_dir.to_path_buf());
                    }
                    if let Some(parent) = effective_bin_dir.parent() {
                        if !paths.contains(&parent.to_path_buf()) {
                            paths.push(parent.to_path_buf());
                        }
                    }
                    if let Some(old_ld) = std::env::var_os("LD_LIBRARY_PATH") {
                        for p in std::env::split_paths(&old_ld) {
                            if !paths.contains(&p) {
                                paths.push(p);
                            }
                        }
                    }
                    if let Ok(new_ld) = std::env::join_paths(paths) {
                        cmd.env("LD_LIBRARY_PATH", new_ld);
                    }
                }
            } else {
                let mut paths = Vec::new();
                paths.push(bin_dir.to_path_buf());
                if let Some(parent) = bin_dir.parent() {
                    if !paths.contains(&parent.to_path_buf()) {
                        paths.push(parent.to_path_buf());
                    }
                }
                if let Some(ref orig) = orig_bin_dir {
                    if !paths.contains(orig) {
                        paths.push(orig.clone());
                    }
                    if let Some(orig_parent) = orig.parent() {
                        if !paths.contains(&orig_parent.to_path_buf()) {
                            paths.push(orig_parent.to_path_buf());
                        }
                    }
                }
                if let Some(old_ld) = std::env::var_os("LD_LIBRARY_PATH") {
                    for p in std::env::split_paths(&old_ld) {
                        if !paths.contains(&p) {
                            paths.push(p);
                        }
                    }
                }
                if let Ok(new_ld) = std::env::join_paths(paths) {
                    cmd.env("LD_LIBRARY_PATH", new_ld);
                }
            }
        }

        #[cfg(target_os = "macos")]
        {
            if let Some(old_dyld) = std::env::var_os("DYLD_LIBRARY_PATH") {
                let mut dyld_paths = std::env::split_paths(&old_dyld).collect::<Vec<_>>();
                dyld_paths.insert(0, effective_bin_dir.to_path_buf());
                if let Some(parent) = effective_bin_dir.parent() {
                    if !dyld_paths.contains(&parent.to_path_buf()) {
                        dyld_paths.insert(1, parent.to_path_buf());
                    }
                }
                if let Ok(new_dyld) = std::env::join_paths(dyld_paths) {
                    cmd.env("DYLD_LIBRARY_PATH", new_dyld);
                }
            } else {
                cmd.env("DYLD_LIBRARY_PATH", effective_bin_dir);
            }
        }
    }

    #[cfg(unix)]
    {
        cmd.process_group(0);
    }

    let display_bin = if is_system_source {
        bin_path.display().to_string()
    } else {
        bin_name.clone()
    };

    let mut child = cmd.spawn()
        .map_err(|e| {
            let err_str = e.to_string();
            if err_str.contains("Exec format error") || e.raw_os_error() == Some(8) {
                if is_system_source {
                    format!(
                        "Failed to spawn Whisper process: Exec format error (OS error 8). The system binary '{}' is invalid or compiled for an incompatible architecture.",
                        display_bin
                    )
                } else {
                    format!(
                        "Failed to spawn Whisper process: Exec format error (OS error 8). The binary '{}' is a placeholder or corrupted file, not a valid executable. Please place a compiled whisper-cli binary in src-tauri/resources/.",
                        bin_name
                    )
                }
            } else {
                format!("Failed to spawn Whisper process ({}): {}", display_bin, e)
            }
        })?;
        
    let pid = child.id();
    let is_cancelled = if let Ok(mut lock) = session.lock() {
        if lock.cancel_requested {
            true
        } else {
            lock.child_pid = pid;
            false
        }
    } else {
        false
    };

    if is_cancelled {
        let _ = child.kill().await;
        let _ = fs::remove_dir_all(&staging_dir);
        let _ = app.emit("transcribe-status", TranscribeProgress {
            progress: 0.0,
            message: "Aborted".to_string(),
            active: false,
            stage: Some("aborted".to_string()),
        });
        return Err("Whisper process was cancelled by the user.".to_string());
    }
        
    let stdout = child.stdout.take().ok_or("Failed to capture whisper stdout")?;
    let stderr = child.stderr.take().ok_or("Failed to capture whisper stderr")?;
    
    let mut stdout_reader = BufReader::new(stdout).lines();
    let mut stderr_reader = BufReader::new(stderr).lines();
    
    // Regex to match timestamps like: [00:01:23.000 --> 00:01:30.000]
    let timestamp_regex = Regex::new(r"\[(\d{2}):(\d{2}):(\d{2})\.(\d{3})\s*-->\s*(\d{2}):(\d{2}):(\d{2})\.(\d{3})\]").expect("static regex");
    // Regex to match duration in Whisper startup logs: e.g. "samples, 50.0 sec)"
    let whisper_duration_regex = Regex::new(r"samples,\s*([\d.]+)\s*sec\)").expect("static regex");
    
    let mut stdout_done = false;
    let mut stderr_done = false;

    while !stdout_done || !stderr_done {
        tokio::select! {
            res = next_line_lossy(&mut stdout_reader), if !stdout_done => {
                match res {
                    Some(l) => {
                        logs.log(&app, "Whisper", &l);
                        
                        // Parse timestamp to calculate progress
                        if let Some(caps) = timestamp_regex.captures(&l) {
                            if let (Some(h_str), Some(m_str), Some(s_str)) = (caps.get(5), caps.get(6), caps.get(7)) {
                                let h = h_str.as_str().parse::<f64>().unwrap_or(0.0);
                                let m = m_str.as_str().parse::<f64>().unwrap_or(0.0);
                                let s = s_str.as_str().parse::<f64>().unwrap_or(0.0);
                                
                                let curr_time_secs = h * 3600.0 + m * 60.0 + s;
                                if let Some(progress) = compute_slice_progress(
                                    curr_time_secs,
                                    duration_sec,
                                    settings.offset_t,
                                    settings.duration,
                                ) {
                                    let _ = app.emit("transcribe-status", TranscribeProgress {
                                        progress,
                                        message: format!("Transcribing: {:.0}%", progress * 100.0),
                                        active: true,
                                        stage: Some("transcribing".to_string()),
                                    });
                                }
                            }
                        }
                    }
                    _ => stdout_done = true,
                }
            }
            res = next_line_lossy(&mut stderr_reader), if !stderr_done => {
                match res {
                    Some(l) => {
                        logs.log(&app, "Whisper", &l);
                        if let Some(caps) = whisper_duration_regex.captures(&l) {
                            if let Some(sec_str) = caps.get(1) {
                                if let Ok(sec_val) = sec_str.as_str().parse::<f64>() {
                                    duration_sec = sec_val;
                                }
                            }
                        }
                    }
                    None => stderr_done = true,
                }
            }
        }
    }
    
    let status = child.wait().await.map_err(|e| format!("Whisper CLI wait failed: {}", e))?;
    let _ = fs::remove_file(&wav_path); // Clean up converted WAV file
    
    if !status.success() {
        let _ = fs::remove_dir_all(&staging_dir);
        
        // Distinguish a genuine user cancellation from a real failure so the UI
        // never labels an unexpected crash as "Aborted".
        let cancelled = session.lock().map(|l| l.cancel_requested).unwrap_or(false);
        if cancelled {
            let _ = app.emit("transcribe-status", TranscribeProgress { progress: 0.0, message: "Aborted".to_string(), active: false, stage: Some("aborted".to_string()) });
            send_notification(&app, "Transcription Cancelled", &format!("Whisper process cancelled for {}!", file_name));
            return Err("Whisper process was cancelled by the user.".to_string());
        } else {
            let _ = app.emit("transcribe-status", TranscribeProgress { progress: 0.0, message: "Task Failed".to_string(), active: false, stage: Some("failed".to_string()) });
            send_notification(&app, "Transcription Failed", &format!("Whisper process terminated for {}!", file_name));

            let detailed_err = format_cli_exit_error(
                &settings.selected_backend,
                &display_bin,
                &settings.model_path,
                status.code(),
                is_system_source,
            );
            return Err(detailed_err);
        }
    }
    
    let elapsed = start_time.elapsed().as_millis() as u64;
    let effective_span_sec = compute_effective_span_sec(
        duration_sec,
        settings.offset_t,
        settings.duration,
    );
    let speed_factor = if elapsed > 0 && effective_span_sec > 0.0 {
        (effective_span_sec * 1000.0) / elapsed as f64
    } else {
        0.0
    };
    
    // 1. Handle the internal full detailed JSON (-ojf) from isolated staging directory directly into app cache:
    let staging_json_path = staging_dir.join(format!("{}.json", base_name));
    let mut internal_json_path: Option<String> = None;
    if staging_json_path.exists() {
        if let Ok(bytes) = fs::read(&staging_json_path) {
            let json_content = String::from_utf8_lossy(&bytes).into_owned();
            set_last_transcript_json(json_content.clone());
            if let Ok(cache_dir) = app.path().app_cache_dir() {
                let transcripts_dir = cache_dir.join("transcripts");
                let _ = fs::create_dir_all(&transcripts_dir);
                let out_base = Path::new(&out_name_str).file_name().unwrap_or_default().to_string_lossy().to_string();
                use std::collections::hash_map::DefaultHasher;
                use std::hash::{Hash, Hasher};
                let mut hasher = DefaultHasher::new();
                out_name_str.hash(&mut hasher);
                let path_hash = hasher.finish();
                let target_file = transcripts_dir.join(format!("{}_{:016x}.json", out_base, path_hash));
                if fs::write(&target_file, &json_content).is_ok() {
                    internal_json_path = Some(target_file.to_string_lossy().to_string());
                }
            }
        }
    }

    // 2. Safely transfer only user-requested subtitle formats to the user's destination folder
    let mut generated_files = Vec::new();
    let out_basename = Path::new(&out_name_str).file_name().unwrap_or_default().to_string_lossy().to_string();
    let formats = [
        (".txt", settings.output_txt),
        (".srt", ensure_srt),
        (".vtt", settings.output_vtt),
        (".lrc", settings.output_lrc),
    ];
    for (fmt, enabled) in formats {
        if enabled {
            let src_file = staging_dir.join(format!("{}{}", base_name, fmt));
            if src_file.exists() {
                let dest_file = std::path::PathBuf::from(format!("{}{}", out_name_str, fmt));
                if copy_or_move_file(&src_file, &dest_file).is_ok() {
                    generated_files.push(format!("{}{}", out_basename, fmt));
                }
            }
        }
    }
    
    // 3. Post-process the Karaoke video output format .wts if generated
    let staging_wts_path = staging_dir.join(format!("{}.wts", base_name));
    if staging_wts_path.exists() {
        let dest_wts_sh = std::path::PathBuf::from(format!("{}.wts.sh", out_name_str));
        if let Ok(data) = fs::read_to_string(&staging_wts_path) {
            let updated_content = data.replace(&wav_path, &settings.input_file);
            if fs::write(&dest_wts_sh, updated_content).is_ok() {
                generated_files.push(format!("{}.wts.sh", out_basename));
            }
        }
    }

    // 4. Clean up isolated staging directory
    let _ = fs::remove_dir_all(&staging_dir);
    
    logs.log(&app, "Whisper", "Transcription completed successfully!");
    
    // Emitting OS notification
    send_notification(&app, "Transcription Complete", &format!("Successfully processed {}!", file_name));

        
    let _ = app.emit("transcribe-status", TranscribeProgress {
        progress: 1.0,
        message: "Transcription successfully completed!".to_string(),
        active: false,
        stage: Some("completed".to_string()),
    });
    
    Ok(TranscriptionResult {
        duration_ms: elapsed,
        speed_factor,
        generated_files,
        output_dir: out_dir.to_string_lossy().to_string(),
        internal_json_path,
    })
}


pub fn read_text_file(file_path: String) -> Result<String, String> {
    let path = Path::new(&file_path);
    if !path.exists() {
        return Err("File does not exist".to_string());
    }
    crate::translation::translator::read_subtitle_string(path)
}

pub(crate) fn compute_effective_span_sec(full_duration_sec: f64, offset_t_ms: i32, duration_ms: i32) -> f64 {
    let offset_sec = (offset_t_ms.max(0) as f64) / 1000.0;
    let requested_dur_sec = (duration_ms.max(0) as f64) / 1000.0;
    if full_duration_sec <= 0.0 {
        return requested_dur_sec;
    }
    let remaining_sec = (full_duration_sec - offset_sec).max(0.0);
    if requested_dur_sec > 0.0 {
        remaining_sec.min(requested_dur_sec)
    } else {
        remaining_sec
    }
}

pub(crate) fn compute_slice_progress(
    curr_time_secs: f64,
    full_duration_sec: f64,
    offset_t_ms: i32,
    duration_ms: i32,
) -> Option<f64> {
    let span_sec = compute_effective_span_sec(full_duration_sec, offset_t_ms, duration_ms);
    if span_sec <= 0.0 {
        return None;
    }
    let offset_sec = (offset_t_ms.max(0) as f64) / 1000.0;
    Some(((curr_time_secs - offset_sec) / span_sec).clamp(0.0, 1.0))
}

fn dtw_token_for_model(model_path: &str) -> Option<&'static str> {
    let filename = Path::new(model_path)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("");

    let mut name = filename
        .strip_prefix("ggml-")
        .or_else(|| filename.strip_prefix("gguf-"))
        .unwrap_or(filename)
        .strip_suffix(".bin")
        .or_else(|| filename.strip_suffix(".gguf"))
        .unwrap_or(filename);

    for quant in &["-q4_0", "-q4_1", "-q5_0", "-q5_1", "-q8_0", ".fp16", ".fp32"] {
        if let Some(stripped) = name.strip_suffix(quant) {
            name = stripped;
            break;
        }
    }

    match name {
        "tiny" => Some("tiny"),
        "tiny.en" => Some("tiny.en"),
        "base" => Some("base"),
        "base.en" => Some("base.en"),
        "small" => Some("small"),
        "small.en" => Some("small.en"),
        "medium" => Some("medium"),
        "medium.en" => Some("medium.en"),
        "large" | "large-v1" => Some("large.v1"),
        "large-v2" => Some("large.v2"),
        "large-v3" => Some("large.v3"),
        "large-v3-turbo" => Some("large.v3.turbo"),
        _ => None,
    }
}


/// Reads one line from a child-process pipe, lossily decoding non-UTF-8 bytes
/// instead of erroring. A hard UTF-8 error here would abandon the pipe mid-run;
/// the child keeps writing, the pipe fills, and `child.wait()` deadlocks forever.
pub(crate) async fn next_line_lossy<R: AsyncBufRead + Unpin>(
    reader: &mut tokio::io::Lines<R>,
) -> Option<String> {
    match reader.next_line().await {
        Ok(line) => line,
        Err(e) if e.kind() == std::io::ErrorKind::InvalidData => {
            // Invalid UTF-8: drop the partial buffer and keep draining.
            Some(String::from("<non-utf-8 output skipped>"))
        }
        Err(_) => None,
    }
}

/// Moves or copies a file across filesystem boundaries safely.
fn copy_or_move_file(from: &Path, to: &Path) -> std::io::Result<()> {
    if fs::rename(from, to).is_err() {
        fs::copy(from, to)?;
        let _ = fs::remove_file(from);
    }
    Ok(())
}

/// Tests whether a directory is writable by creating and immediately removing a test file.
pub fn is_dir_writable(dir: &Path) -> bool {
    if !dir.exists() || !dir.is_dir() {
        return false;
    }
    let test_file = dir.join(format!(".whisper_write_test_{}_{}", std::process::id(), std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0)));
    if std::fs::write(&test_file, b"ok").is_ok() {
        let _ = std::fs::remove_file(&test_file);
        true
    } else {
        false
    }
}

/// Resolves the output directory for transcribed files based on user configuration.
/// - If `custom` mode is selected and valid/writable, uses that custom directory.
/// - If `input_dir` mode is selected (default), uses `input_parent` across any disk/mount (USB, external, secondary drives).
/// - If `input_parent` is read-only (or unwritable), gracefully falls back to ~/Documents/WhisperOutputs or system temp.
pub fn resolve_output_dir(settings: &WhisperSettings, input_parent: &Path) -> std::path::PathBuf {
    if settings.output_dir_mode == "custom" && !settings.output_dir_path.trim().is_empty() {
        let custom = std::path::PathBuf::from(&settings.output_dir_path);
        let _ = std::fs::create_dir_all(&custom);
        if is_dir_writable(&custom) {
            return custom;
        }
    }

    if is_dir_writable(input_parent) {
        return input_parent.to_path_buf();
    }

    let user_home = crate::settings::get_user_home_dir();
    let safe = user_home.join("Documents/WhisperOutputs");
    let _ = std::fs::create_dir_all(&safe);
    if is_dir_writable(&safe) {
        safe
    } else {
        std::env::temp_dir()
    }
}

/// Computes an output base path that avoids colliding with ANY enabled or standard Whisper output format on disk.
pub fn resolve_non_colliding_output_name(out_dir: &Path, base_name: &str) -> std::path::PathBuf {
    const CHECK_EXTENSIONS: &[&str] = &[
        ".txt", ".srt", ".vtt", ".lrc", ".csv", ".json", ".wts", ".wts.sh",
    ];

    let mut out_name = out_dir.join(base_name);
    let mut counter = 1;

    while {
        let name_str = out_name
            .file_name()
            .map(|f| f.to_string_lossy().into_owned())
            .unwrap_or_default();

        CHECK_EXTENSIONS.iter().any(|ext| {
            out_dir.join(format!("{}{}", name_str, ext)).exists()
        })
    } {
        out_name = out_dir.join(format!("{}-{}", base_name, counter));
        counter += 1;
    }

    out_name
}

/// Formats exit error diagnostics into concise, backend-aware, and actionable messages.
pub fn format_cli_exit_error(
    selected_backend: &str,
    bin_name: &str,
    model_path: &str,
    exit_code: Option<i32>,
    is_system_source: bool,
) -> String {
    let backend_display = match selected_backend {
        "Standard" => "CPU",
        "Vulkan" => "Vulkan GPU",
        "OpenVINO" => "Intel OpenVINO",
        "CUDA" => "NVIDIA CUDA",
        other => other,
    };
    let backend_lower = selected_backend.to_lowercase();

    match exit_code {
        Some(10) => {
            format!(
                "{} engine failed to initialize (exit code 10). Model file '{}' may be corrupt or GPU driver is incompatible.",
                backend_display, model_path
            )
        }
        Some(code) if code == -1073741515 || code as u32 == 0xC0000135 => {
            if backend_lower == "vulkan" {
                format!(
                    "Vulkan Runtime Missing: 'vulkan-1.dll' was not found for '{}'. Please ensure your GPU drivers are installed or switch engine in settings.",
                    bin_name
                )
            } else if backend_lower == "openvino" {
                if is_system_source {
                    format!(
                        "OpenVINO Runtime Missing: Required OpenVINO/TBB DLLs were not found for system '{}'. Please ensure OpenVINO runtime libraries are installed and accessible.",
                        bin_name
                    )
                } else {
                    format!(
                        "OpenVINO Runtime Missing: Required OpenVINO/TBB DLLs were not found for '{}' in resources.",
                        bin_name
                    )
                }
            } else if backend_lower == "cuda" {
                format!(
                    "CUDA Runtime Missing: Required NVIDIA CUDA/cuBLAS DLLs were not found for '{}'.",
                    bin_name
                )
            } else {
                format!(
                    "{} failed to start due to a missing Windows dynamic library (STATUS_DLL_NOT_FOUND, 0xC0000135).",
                    bin_name
                )
            }
        }
        Some(code) if code == -1073741819 || code as u32 == 0xC0000005 => {
            format!(
                "Memory access violation in {} (STATUS_ACCESS_VIOLATION, 0xC0000005).",
                bin_name
            )
        }
        Some(code) if code == -1073741795 || code as u32 == 0xC000001D => {
            format!(
                "CPU Instruction Incompatibility: '{}' requires CPU vector extensions (AVX2/FMA) unsupported by your processor. Switch to OpenVINO or a compatible CPU build.",
                bin_name
            )
        }
        Some(code) => format!("{} ({}) process failed with exit code: {}", backend_display, bin_name, code),
        None => format!("{} ({}) was terminated unexpectedly by a system signal.", backend_display, bin_name),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_format_cli_exit_error_all_cases() {
        // Vulkan missing DLL
        let err_vulkan_dll = format_cli_exit_error("Vulkan", "whisper-cli-vulkan.exe", "ggml-base.bin", Some(-1073741515), false);
        assert!(err_vulkan_dll.contains("Vulkan Runtime Missing"));
        assert!(err_vulkan_dll.contains("vulkan-1.dll"));

        // OpenVINO missing DLL (bundled vs system wording)
        let err_ov_dll = format_cli_exit_error("OpenVINO", "whisper-cli-openvino.exe", "ggml-base.bin", Some(-1073741515), false);
        assert!(err_ov_dll.contains("OpenVINO Runtime Missing"));
        assert!(err_ov_dll.contains("in resources"));

        let err_ov_sys_dll = format_cli_exit_error("OpenVINO", "C:\\whisper\\whisper-cli.exe", "ggml-base.bin", Some(-1073741515), true);
        assert!(err_ov_sys_dll.contains("OpenVINO Runtime Missing"));
        assert!(!err_ov_sys_dll.contains("in resources"));

        // CUDA missing DLL
        let err_cuda_dll = format_cli_exit_error("CUDA", "whisper-cli-cuda.exe", "ggml-base.bin", Some(-1073741515), false);
        assert!(err_cuda_dll.contains("CUDA Runtime Missing"));

        // CPU illegal instruction (AVX2 incompatibility)
        let err_cpu_illegal = format_cli_exit_error("Standard", "whisper-cli-standard.exe", "ggml-base.bin", Some(-1073741795), false);
        assert!(err_cpu_illegal.contains("CPU Instruction Incompatibility"));
        assert!(err_cpu_illegal.contains("AVX2/FMA"));

        // Model / GPU init error (exit code 10)
        let err_code_10 = format_cli_exit_error("Vulkan", "whisper-cli-vulkan.exe", "ggml-base.bin", Some(10), false);
        assert!(err_code_10.contains("exit code 10"));

        // Access violation
        let err_access_viol = format_cli_exit_error("Standard", "whisper-cli-standard.exe", "ggml-base.bin", Some(-1073741819), false);
        assert!(err_access_viol.contains("STATUS_ACCESS_VIOLATION"));
    }

    #[test]
    fn test_internal_transcript_json_memory_cache() {
        let sample_json = r#"{"transcription":[{"text":"Hello world","tokens":[{"text":"Hello","p":0.98},{"text":"world","p":0.42}]}]}"#;
        set_last_transcript_json(sample_json.to_string());
        assert_eq!(get_last_transcript_json(), Some(sample_json.to_string()));
    }

    #[test]
    fn test_resolve_output_dir_input_dir_mode() {
        let temp_dir = std::env::temp_dir().join(format!("whisper_test_dir_{}", std::process::id()));
        let _ = std::fs::create_dir_all(&temp_dir);

        let mut settings = WhisperSettings::default_settings();
        settings.output_dir_mode = "input_dir".to_string();

        let resolved = resolve_output_dir(&settings, &temp_dir);
        assert_eq!(resolved, temp_dir);

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_resolve_output_dir_custom_mode() {
        let custom_dir = std::env::temp_dir().join(format!("whisper_custom_dir_{}", std::process::id()));
        let input_dir = std::env::temp_dir().join(format!("whisper_in_dir_{}", std::process::id()));
        let _ = std::fs::create_dir_all(&input_dir);

        let mut settings = WhisperSettings::default_settings();
        settings.output_dir_mode = "custom".to_string();
        settings.output_dir_path = custom_dir.to_string_lossy().to_string();

        let resolved = resolve_output_dir(&settings, &input_dir);
        assert_eq!(resolved, custom_dir);
        assert!(custom_dir.exists());

        let _ = std::fs::remove_dir_all(&custom_dir);
        let _ = std::fs::remove_dir_all(&input_dir);
    }

    #[test]
    fn test_resolve_non_colliding_output_name_all_formats() {
        let temp_dir = std::env::temp_dir().join(format!("whisper_collide_dir_{}", std::process::id()));
        let _ = std::fs::create_dir_all(&temp_dir);

        // Pre-create a .vtt file (without .srt or .txt)
        let vtt_file = temp_dir.join("sample.vtt");
        std::fs::write(&vtt_file, b"WEBVTT").unwrap();

        let resolved = resolve_non_colliding_output_name(&temp_dir, "sample");
        assert_eq!(resolved, temp_dir.join("sample-1"));

        // Pre-create sample-1.json
        let json_file = temp_dir.join("sample-1.json");
        std::fs::write(&json_file, b"{}").unwrap();

        let resolved_2 = resolve_non_colliding_output_name(&temp_dir, "sample");
        assert_eq!(resolved_2, temp_dir.join("sample-2"));

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_resolve_model_subpath_handles_mixed_separators() {
        let root = Path::new("/tmp/whisper_models");
        
        let path_unix = resolve_model_subpath(root, "models/ggml-base.bin");
        assert_eq!(path_unix, root.join("models").join("ggml-base.bin"));

        let path_win = resolve_model_subpath(root, "models\\ggml-base.bin");
        assert_eq!(path_win, root.join("models").join("ggml-base.bin"));

        let path_nested = resolve_model_subpath(root, "sub/dir\\nested/ggml-tiny.bin");
        assert_eq!(path_nested, root.join("sub").join("dir").join("nested").join("ggml-tiny.bin"));

        let path_traversal = resolve_model_subpath(root, "../../etc/passwd");
        assert_eq!(path_traversal, root.join("etc").join("passwd"));
    }

    #[test]
    fn test_compute_bin_candidate_rel_paths() {
        let openvino_cands = compute_bin_candidate_rel_paths("openvino", "");
        assert_eq!(
            openvino_cands,
            vec![
                PathBuf::from("openvino").join("whisper-cli-openvino"),
                PathBuf::from("whisper-cli-openvino")
            ]
        );

        let vulkan_cands = compute_bin_candidate_rel_paths("vulkan", ".exe");
        assert_eq!(
            vulkan_cands,
            vec![
                PathBuf::from("vulkan").join("whisper-cli-vulkan.exe"),
                PathBuf::from("whisper-cli-vulkan.exe")
            ]
        );

        let standard_cands = compute_bin_candidate_rel_paths("standard", "");
        assert_eq!(
            standard_cands,
            vec![
                PathBuf::from("standard").join("whisper-cli-standard"),
                PathBuf::from("whisper-cli-standard")
            ]
        );

        let cuda_cands = compute_bin_candidate_rel_paths("cuda", "");
        assert_eq!(
            cuda_cands,
            vec![
                PathBuf::from("cuda").join("whisper-cli-cuda"),
                PathBuf::from("whisper-cli-cuda")
            ]
        );

        let empty_cands = compute_bin_candidate_rel_paths("", "");
        assert_eq!(empty_cands, vec![PathBuf::from("whisper-cli-")]);
    }

    #[test]
    fn test_dtw_token_for_model_quantized_and_standard() {
        assert_eq!(dtw_token_for_model("ggml-large-v3-q5_0.bin"), Some("large.v3"));
        assert_eq!(dtw_token_for_model("large-v3-turbo-q8_0"), Some("large.v3.turbo"));
        assert_eq!(dtw_token_for_model("ggml-large-v2.fp16.bin"), Some("large.v2"));
        assert_eq!(dtw_token_for_model("large-v1"), Some("large.v1"));
        assert_eq!(dtw_token_for_model("large"), Some("large.v1"));
        assert_eq!(dtw_token_for_model("medium.en-q4_0"), Some("medium.en"));
        assert_eq!(dtw_token_for_model("ggml-base.bin"), Some("base"));
        assert_eq!(dtw_token_for_model("tiny"), Some("tiny"));
        assert_eq!(dtw_token_for_model("unknown_custom_model"), None);
    }

    #[cfg(unix)]
    #[test]
    fn test_sync_cached_binaries_invalidation_and_cleanup() {
        let temp_dir = tempfile::tempdir().unwrap();
        let cache_dir = temp_dir.path().join("cache");
        let src_dir = temp_dir.path().join("resources");
        std::fs::create_dir_all(&cache_dir).unwrap();
        std::fs::create_dir_all(&src_dir).unwrap();

        // 1. Simulate legacy stale cache files from older version
        let stale_lib = cache_dir.join("libggml.so.0.23.0");
        let stale_openvino_dir = cache_dir.join("openvino");
        std::fs::create_dir_all(&stale_openvino_dir).unwrap();
        let stale_ov_lib = stale_openvino_dir.join("libopenvino.so");
        std::fs::write(&stale_lib, b"stale_lib").unwrap();
        std::fs::write(&stale_ov_lib, b"stale_ov").unwrap();

        // Put an outdated stamp
        let stamp_file = cache_dir.join(".whisper_bin_version");
        std::fs::write(&stamp_file, "old_version_stamp").unwrap();

        // 2. Prepare new source files in subfolder (e.g. cuda)
        let cuda_src_dir = src_dir.join("cuda");
        std::fs::create_dir_all(&cuda_src_dir).unwrap();
        let src_bin = cuda_src_dir.join("whisper-cli-cuda");
        std::fs::write(&src_bin, b"new_cuda_binary").unwrap();
        let src_lib = cuda_src_dir.join("libggml-cuda.so");
        std::fs::write(&src_lib, b"new_cuda_lib").unwrap();
        let src_config = cuda_src_dir.join("cache.json");
        std::fs::write(&src_config, b"{\"test\":true}").unwrap();

        // 3. Call sync_cached_binaries with sub_folder Some("cuda")
        let synced = sync_cached_binaries(
            &cache_dir,
            &src_bin,
            "whisper-cli-cuda",
            Some(&cuda_src_dir),
            Some("cuda"),
        );

        assert_eq!(synced, cache_dir.join("cuda").join("whisper-cli-cuda"));
        assert!(synced.exists());
        assert_eq!(std::fs::read(&synced).unwrap(), b"new_cuda_binary");

        // Stale files must have been cleaned up
        assert!(!stale_lib.exists(), "Legacy stale lib should be deleted on invalidation");
        assert!(!stale_ov_lib.exists(), "Legacy OpenVINO dir should be purged");

        // Companion lib and config must be copied into cuda subfolder
        assert!(cache_dir.join("cuda").join("libggml-cuda.so").exists());
        assert_eq!(std::fs::read(cache_dir.join("cuda").join("libggml-cuda.so")).unwrap(), b"new_cuda_lib");
        assert!(cache_dir.join("cuda").join("cache.json").exists());
        assert_eq!(std::fs::read(cache_dir.join("cuda").join("cache.json")).unwrap(), b"{\"test\":true}");

        // Stamp file must now exist with updated stamp
        let updated_stamp = std::fs::read_to_string(&stamp_file).unwrap();
        assert_ne!(updated_stamp.trim(), "old_version_stamp");
        assert!(updated_stamp.contains(env!("CARGO_PKG_VERSION")));

        // Calling a second time for CUDA should preserve everything
        let synced2 = sync_cached_binaries(
            &cache_dir,
            &src_bin,
            "whisper-cli-cuda",
            Some(&cuda_src_dir),
            Some("cuda"),
        );
        assert_eq!(synced2, synced);
        assert!(cache_dir.join("cuda").join("libggml-cuda.so").exists());

        // 4. Now sync another backend (e.g. vulkan). This MUST NOT purge CUDA!
        let vulkan_src_dir = src_dir.join("vulkan");
        std::fs::create_dir_all(&vulkan_src_dir).unwrap();
        let vulkan_bin = vulkan_src_dir.join("whisper-cli-vulkan");
        std::fs::write(&vulkan_bin, b"new_vulkan_binary").unwrap();
        let vulkan_lib = vulkan_src_dir.join("libggml-vulkan.so");
        std::fs::write(&vulkan_lib, b"new_vulkan_lib").unwrap();

        let synced_vulkan = sync_cached_binaries(
            &cache_dir,
            &vulkan_bin,
            "whisper-cli-vulkan",
            Some(&vulkan_src_dir),
            Some("vulkan"),
        );
        assert_eq!(synced_vulkan, cache_dir.join("vulkan").join("whisper-cli-vulkan"));
        assert!(synced_vulkan.exists());
        assert!(cache_dir.join("vulkan").join("libggml-vulkan.so").exists());

        // CRUCIAL: CUDA backend MUST still exist and NOT be purged when switching backends
        assert!(cache_dir.join("cuda").join("whisper-cli-cuda").exists(), "CUDA binary must remain cached");
        assert!(cache_dir.join("cuda").join("libggml-cuda.so").exists(), "CUDA companion library must remain cached");
        assert!(cache_dir.join("cuda").join("cache.json").exists(), "CUDA companion config must remain cached");
    }

    #[test]
    fn test_build_wav_conversion_args_includes_nostdin_and_pcm() {
        let args_mono = build_wav_conversion_args("input.mp4", "output.wav", false);
        assert_eq!(args_mono[0], "-nostdin");
        assert!(args_mono.contains(&"-y"));
        assert!(args_mono.contains(&"-i"));
        assert!(args_mono.contains(&"input.mp4"));
        assert!(args_mono.contains(&"-ar"));
        assert!(args_mono.contains(&"16000"));
        assert!(args_mono.contains(&"-ac"));
        assert!(args_mono.contains(&"1"));
        assert!(args_mono.contains(&"-c:a"));
        assert!(args_mono.contains(&"pcm_s16le"));
        assert_eq!(*args_mono.last().unwrap(), "output.wav");

        let args_stereo = build_wav_conversion_args("input.mp4", "output.wav", true);
        assert_eq!(args_stereo[0], "-nostdin");
        assert!(args_stereo.contains(&"2"));
    }

    #[test]
    fn test_file_guard_removes_temporary_wav_on_drop() {
        let tmp_dir = std::env::temp_dir();
        let test_wav = tmp_dir.join(format!("whisper_guard_test_{}.wav", std::process::id()));
        std::fs::write(&test_wav, b"RIFF_DUMMY_WAV").unwrap();
        assert!(test_wav.exists());
        {
            let _guard = FileGuard(test_wav.clone());
        }
        assert!(!test_wav.exists(), "FileGuard must delete temporary wav file when dropped");
    }

    #[test]
    fn test_copy_or_move_file_cross_filesystem_safety() {
        let temp_dir = std::env::temp_dir().join(format!("whisper_move_test_{}", std::process::id()));
        let _ = std::fs::create_dir_all(&temp_dir);
        let src = temp_dir.join("source.srt");
        let dest = temp_dir.join("dest.srt");
        std::fs::write(&src, b"1\n00:00:00,000 --> 00:00:01,000\nHello").unwrap();

        assert!(src.exists());
        assert!(!dest.exists());

        let res = copy_or_move_file(&src, &dest);
        assert!(res.is_ok());
        assert!(!src.exists(), "Source file should have been moved/removed");
        assert!(dest.exists(), "Destination file must exist");
        assert_eq!(std::fs::read_to_string(&dest).unwrap(), "1\n00:00:00,000 --> 00:00:01,000\nHello");

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_compute_effective_span_and_slice_progress() {
        // Full file (offset = 0, duration = 0)
        assert_eq!(compute_effective_span_sec(120.0, 0, 0), 120.0);
        assert_eq!(compute_slice_progress(60.0, 120.0, 0, 0), Some(0.5));

        // Offset only (skip first 30s of 120s file -> 90s span)
        assert_eq!(compute_effective_span_sec(120.0, 30_000, 0), 90.0);
        assert_eq!(compute_slice_progress(30.0, 120.0, 30_000, 0), Some(0.0));
        assert_eq!(compute_slice_progress(75.0, 120.0, 30_000, 0), Some(0.5));
        assert_eq!(compute_slice_progress(120.0, 120.0, 30_000, 0), Some(1.0));

        // Sliced range: 30s offset, 20s duration inside 120s file
        assert_eq!(compute_effective_span_sec(120.0, 30_000, 20_000), 20.0);
        assert_eq!(compute_slice_progress(40.0, 120.0, 30_000, 20_000), Some(0.5));
        assert_eq!(compute_slice_progress(50.0, 120.0, 30_000, 20_000), Some(1.0));

        // Duration exceeds EOF -> clamps to remaining audio
        assert_eq!(compute_effective_span_sec(120.0, 100_000, 60_000), 20.0);
        assert_eq!(compute_slice_progress(110.0, 120.0, 100_000, 60_000), Some(0.5));

        // Offset beyond EOF -> 0 span, None progress (no divide by zero)
        assert_eq!(compute_effective_span_sec(120.0, 130_000, 20_000), 0.0);
        assert_eq!(compute_slice_progress(130.0, 120.0, 130_000, 20_000), None);

        // Unknown full duration with explicit slice duration
        assert_eq!(compute_effective_span_sec(0.0, 10_000, 40_000), 40.0);
        assert_eq!(compute_slice_progress(30.0, 0.0, 10_000, 40_000), Some(0.5));
    }

    #[test]
    fn test_resolve_whisper_language_arg_explicitly_passes_auto() {
        assert_eq!(resolve_whisper_language_arg("auto"), "auto");
        assert_eq!(resolve_whisper_language_arg("AUTO"), "auto");
        assert_eq!(resolve_whisper_language_arg(""), "auto");
        assert_eq!(resolve_whisper_language_arg("   "), "auto");
        assert_eq!(resolve_whisper_language_arg("fa"), "fa");
        assert_eq!(resolve_whisper_language_arg(" en "), "en");
    }

    #[test]
    fn test_resolve_vad_model_path_handles_explicit_fallback_and_errors() {
        let nonce = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let temp_dir = std::env::temp_dir().join(format!("whisper_vad_resolve_{}_{}", std::process::id(), nonce));
        std::fs::create_dir_all(&temp_dir).unwrap();

        // Empty models dir with empty config -> clear missing-VAD error
        let empty_err = resolve_vad_model_path(&temp_dir, "").unwrap_err();
        assert!(empty_err.contains("No Silero VAD model found"));

        // Populate multiple versions
        std::fs::write(temp_dir.join("ggml-silero-v5.1.2.bin"), b"test").unwrap();
        std::fs::write(temp_dir.join("ggml-silero-vad-v6.2.3.bin"), b"test").unwrap();

        // Empty / whitespace config -> picks highest semantic version
        let auto_resolved = resolve_vad_model_path(&temp_dir, "   ").unwrap();
        assert_eq!(auto_resolved, temp_dir.join("ggml-silero-vad-v6.2.3.bin"));

        // Explicit existing selection -> preserved even if lower version (including surrounding whitespace)
        let explicit_resolved = resolve_vad_model_path(&temp_dir, "ggml-silero-v5.1.2.bin").unwrap();
        assert_eq!(explicit_resolved, temp_dir.join("ggml-silero-v5.1.2.bin"));
        let trimmed_explicit_resolved = resolve_vad_model_path(&temp_dir, "  ggml-silero-v5.1.2.bin  ").unwrap();
        assert_eq!(trimmed_explicit_resolved, temp_dir.join("ggml-silero-v5.1.2.bin"));

        // Explicit missing file -> reports missing file name
        let missing_err = resolve_vad_model_path(&temp_dir, "ggml-silero-v9.9.9.bin").unwrap_err();
        assert!(missing_err.contains("ggml-silero-v9.9.9.bin"));

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[tokio::test]
    async fn test_terminate_transcription_session_sets_cancel_and_removes_pending_wav() {
        let nonce = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        let temp_wav = std::env::temp_dir().join(format!("whisper_term_test_{}_{}.wav", std::process::id(), nonce));
        std::fs::write(&temp_wav, b"wav").unwrap();

        let session = Arc::new(std::sync::Mutex::new(crate::TranscriptionSession {
            child_pid: None,
            phase: crate::SessionPhase::Transcribing,
            cancel_requested: false,
            pending_wav_path: Some(temp_wav.clone()),
        }));

        let session_clone = session.clone();
        tokio::spawn(async move {
            tokio::time::sleep(std::time::Duration::from_millis(60)).await;
            let mut lock = session_clone.lock().unwrap();
            lock.phase = crate::SessionPhase::Idle;
        });

        terminate_transcription_session(&session, true)
            .await
            .expect("session termination should succeed");

        assert!(!temp_wav.exists(), "pending WAV must be cleaned up during termination");
        let lock = session.lock().unwrap();
        assert!(lock.cancel_requested);
        assert_eq!(lock.phase, crate::SessionPhase::Idle);
    }
}

