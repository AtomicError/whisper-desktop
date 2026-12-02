use std::path::{Path, PathBuf};
use std::io::Read;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};
use std::sync::RwLock;
use serde::{Serialize, Deserialize};
use tauri::Manager;

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct FFmpegStatus {
    pub configured_source: String, // "bundled" or "system"
    pub resolved_path: String,
    pub is_available: bool,
    pub bundled_available: bool,
    pub version: String,
    pub error_message: Option<String>,
}

#[derive(Default, Clone)]
struct BinaryCache {
    ffmpeg_exec_path: Option<PathBuf>,
    ffprobe_exec_path: Option<PathBuf>,
}

static CACHED_BINARIES: RwLock<Option<BinaryCache>> = RwLock::new(None);

/// Clears the cached binary paths so next execution re-evaluates the latest settings.
pub fn invalidate_ffmpeg_cache() {
    if let Ok(mut lock) = CACHED_BINARIES.write() {
        *lock = None;
    }
}

/// Checks whether a given path is an executable and not a dummy placeholder (<100KB)
fn is_valid_bundled_binary(p: &Path) -> bool {
    if !p.exists() || !p.is_file() {
        return false;
    }
    if let Ok(meta) = std::fs::metadata(p) {
        if meta.len() > 100_000 {
            return true;
        }
    }
    false
}

/// Finds the bundled binary path in Tauri resource dir, dev environment, or adjacent to exe.
fn find_bundled_binary(app: Option<&tauri::AppHandle>, binary_name: &str) -> Option<PathBuf> {
    if crate::settings::is_unbundled_build() {
        return None;
    }

    let exe_suffix = std::env::consts::EXE_SUFFIX;
    let full_name = if binary_name.ends_with(exe_suffix) || exe_suffix.is_empty() {
        binary_name.to_string()
    } else {
        format!("{}{}", binary_name, exe_suffix)
    };

    // 1. Tauri resource dir
    if let Some(app_handle) = app {
        if let Ok(path) = app_handle.path().resolve(format!("resources/{}", full_name), tauri::path::BaseDirectory::Resource) {
            if is_valid_bundled_binary(&path) {
                return Some(path);
            }
        }
        if let Ok(path) = app_handle.path().resolve(&full_name, tauri::path::BaseDirectory::Resource) {
            if is_valid_bundled_binary(&path) {
                return Some(path);
            }
        }
    }

    // 2. Dev environment (src-tauri/resources or resources)
    if let Ok(cwd) = std::env::current_dir() {
        let dev_path = cwd.join("src-tauri").join("resources").join(&full_name);
        if is_valid_bundled_binary(&dev_path) {
            return Some(dev_path);
        }
        let direct_dev_path = cwd.join("resources").join(&full_name);
        if is_valid_bundled_binary(&direct_dev_path) {
            return Some(direct_dev_path);
        }
    }

    // 3. Next to running executable
    if let Ok(exe_path) = std::env::current_exe() {
        if let Some(parent) = exe_path.parent() {
            let next_to_exe = parent.join(&full_name);
            if is_valid_bundled_binary(&next_to_exe) {
                return Some(next_to_exe);
            }
            let res_sub = parent.join("resources").join(&full_name);
            if is_valid_bundled_binary(&res_sub) {
                return Some(res_sub);
            }
        }
    }

    None
}

// Drain both pipes concurrently: a verbose/broken executable must neither block
// discovery on a full pipe nor retain unbounded output. Reap before returning.
fn binary_version_output(binary: &Path) -> Option<Vec<u8>> {
    binary_version_output_with_timeout(binary, Duration::from_secs(5))
}

fn binary_version_output_with_timeout(binary: &Path, timeout: Duration) -> Option<Vec<u8>> {
    struct ChildDropGuard(Option<std::process::Child>);
    impl Drop for ChildDropGuard {
        fn drop(&mut self) {
            if let Some(mut child) = self.0.take() {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }

    #[cfg(target_os = "windows")]
    use std::os::windows::process::CommandExt;

    let mut cmd = Command::new(binary);
    #[cfg(target_os = "windows")]
    cmd.creation_flags(0x08000000);
    #[cfg(target_os = "linux")]
    if binary.components().count() == 1 || !binary.to_string_lossy().contains(".mount_") {
        crate::sanitize_host_command(&mut cmd);
    }
    let spawned = cmd
        .arg("-version")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn().ok()?;
    let mut guard = ChildDropGuard(Some(spawned));
    fn drain(mut pipe: impl Read) -> Vec<u8> {
        let mut retained = Vec::new();
        let mut buffer = [0u8; 4096];
        while let Ok(count) = pipe.read(&mut buffer) {
            if count == 0 { break; }
            let keep = count.min((64 * 1024usize).saturating_sub(retained.len()));
            retained.extend_from_slice(&buffer[..keep]);
        }
        retained
    }
    let stdout = guard.0.as_mut().unwrap().stdout.take()?;
    let stderr = guard.0.as_mut().unwrap().stderr.take()?;
    let out = std::thread::spawn(move || drain(stdout));
    let err = std::thread::spawn(move || drain(stderr));
    let deadline = Instant::now() + timeout;
    let success = loop {
        match guard.0.as_mut().unwrap().try_wait() {
            Ok(Some(status)) => break status.success(),
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(20)),
            _ => break false,
        }
    };
    if success {
        let _ = guard.0.as_mut().unwrap().wait();
        guard.0.take();
        let output = out.join().ok();
        let _ = err.join();
        output
    } else {
        // Kill and wait for the child BEFORE joining pipe reader threads so open
        // stdout/stderr descriptors reach EOF and do not deadlock join().
        if let Some(mut child) = guard.0.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
        let _ = out.join();
        let _ = err.join();
        None
    }
}

/// Checks if a system binary exists in PATH or standard install dirs and extracts its version.
fn find_system_binary_with_version(binary_name: &str) -> Option<(PathBuf, String)> {
    let resolved = crate::whisper_resolver::find_system_binary(binary_name)?;
    if let Some(output) = binary_version_output(&resolved) {
        let out_str = String::from_utf8_lossy(&output);
        let ver = out_str.lines().next().unwrap_or("Unknown version").trim().to_string();
        return Some((resolved, ver));
    }
    None
}

/// Checks if a system binary is executable in PATH without extra version formatting.
pub fn find_system_binary(binary_name: &str) -> Option<PathBuf> {
    crate::whisper_resolver::find_system_binary(binary_name)
}

/// Extracts version string from a working binary path.
fn extract_binary_version(bin_path: &Path) -> String {
    if let Some(output) = binary_version_output(bin_path) {
        let out_str = String::from_utf8_lossy(&output);
        if let Some(first_line) = out_str.lines().next() {
            return first_line.trim().to_string();
        }
    }
    "Unknown version".to_string()
}

/// Resolves the binary for task execution (WAV conversion, probing, hardsubbing) with thread-safe in-memory caching
/// and automatic graceful fallback to system PATH if bundled is chosen but missing.
pub fn resolve_binary_for_execution(app: Option<&tauri::AppHandle>, binary_name: &str) -> Result<PathBuf, String> {
    // 1. Check in-memory cache first for zero-overhead O(1) repeated lookups
    if let Ok(lock) = CACHED_BINARIES.read() {
        if let Some(ref cache) = *lock {
            let cached_path = match binary_name {
                "ffmpeg" => cache.ffmpeg_exec_path.as_ref(),
                "ffprobe" => cache.ffprobe_exec_path.as_ref(),
                _ => None,
            };
            if let Some(p) = cached_path {
                // Verify that cached path is either a system command or still a valid file on disk
                if p.components().count() == 1 || p.is_file() {
                    return Ok(p.clone());
                }
            }
        }
    }

    let settings = crate::settings::load_settings_file();
    let unbundled = crate::settings::is_unbundled_build();
    let source = if unbundled {
        "system".to_string()
    } else {
        settings.ffmpeg_source.to_lowercase()
    };

    let resolved_path = if source == "system" {
        if let Some(sys_path) = find_system_binary(binary_name) {
            sys_path
        } else if unbundled {
            return Err(format!(
                "System {} was not found in PATH or standard install directories. Please install FFmpeg on your operating system.",
                binary_name
            ));
        } else {
            return Err(format!(
                "System {} is not found in PATH or not executable. Please install {} on your operating system or switch to 'Internal' in Configuration.",
                binary_name, binary_name
            ));
        }
    } else {
        // "bundled" mode (default)
        if let Some(bundled_path) = find_bundled_binary(app, binary_name) {
            bundled_path
        } else if let Some(sys_path) = find_system_binary(binary_name) {
            // Graceful fallback to system PATH so conversions/hardsubbing never fail
            sys_path
        } else {
            return Err(format!(
                "{} could not be found (neither internal standalone in resources nor in system PATH). Please install FFmpeg on your operating system.",
                binary_name
            ));
        }
    };

    // 2. Store in cache
    if let Ok(mut lock) = CACHED_BINARIES.write() {
        let mut cache = lock.clone().unwrap_or_default();
        if binary_name == "ffmpeg" {
            cache.ffmpeg_exec_path = Some(resolved_path.clone());
        } else if binary_name == "ffprobe" {
            cache.ffprobe_exec_path = Some(resolved_path.clone());
        }
        *lock = Some(cache);
    }

    Ok(resolved_path)
}

pub fn get_ffmpeg_path(app: Option<&tauri::AppHandle>) -> PathBuf {
    match resolve_binary_for_execution(app, "ffmpeg") {
        Ok(p) => p,
        Err(_) => PathBuf::from("ffmpeg"),
    }
}

pub fn get_ffprobe_path(app: Option<&tauri::AppHandle>) -> PathBuf {
    match resolve_binary_for_execution(app, "ffprobe") {
        Ok(p) => p,
        Err(_) => PathBuf::from("ffprobe"),
    }
}

pub fn ensure_ffmpeg_available(app: Option<&tauri::AppHandle>) -> Result<PathBuf, String> {
    resolve_binary_for_execution(app, "ffmpeg")
}

pub fn ensure_ffprobe_available(app: Option<&tauri::AppHandle>) -> Result<PathBuf, String> {
    resolve_binary_for_execution(app, "ffprobe")
}

pub fn resolve_ffmpeg_for_hardsub(app: Option<&tauri::AppHandle>, hw_accel: &str, video_codec: &str) -> Result<PathBuf, String> {
    let default_bin = resolve_binary_for_execution(app, "ffmpeg")?;
    if hw_accel == "cpu" {
        return Ok(default_bin);
    }

    // 1. If unbundled or user explicitly configured system ffmpeg, use it directly
    let settings = crate::settings::load_settings_file();
    if crate::settings::is_unbundled_build() || settings.ffmpeg_source.eq_ignore_ascii_case("system") {
        return Ok(default_bin);
    }

    // 2. Check if default (bundled) binary supports the requested hardware accelerator + codec
    if crate::hardsub::probe_single_encoder(&default_bin, hw_accel, video_codec) {
        return Ok(default_bin);
    }

    // 3. Fallback to system FFmpeg if available and capable for the requested codec
    if let Some(sys_path) = find_system_binary("ffmpeg") {
        if sys_path != default_bin && crate::hardsub::probe_single_encoder(&sys_path, hw_accel, video_codec) {
            return Ok(sys_path);
        }
    }

    // Default to the resolved binary even if probe failed, allowing ffmpeg to report its own detailed error
    Ok(default_bin)
}

fn resolve_ffmpeg_status_source(unbundled: bool, source_override: &Option<String>) -> String {
    if unbundled {
        return "system".to_string();
    }
    match source_override {
        Some(s) if !s.is_empty() => s.to_lowercase(),
        _ => {
            let settings = crate::settings::load_settings_file();
            if settings.ffmpeg_source.is_empty() {
                "bundled".to_string()
            } else {
                settings.ffmpeg_source.to_lowercase()
            }
        }
    }
}

/// Returns the live FFmpeg status for UI telemetry without executing unnecessary duplicate sub-processes.
pub fn get_current_ffmpeg_status(app: Option<&tauri::AppHandle>, source_override: Option<String>) -> FFmpegStatus {
    let unbundled = crate::settings::is_unbundled_build();
    let configured_source = resolve_ffmpeg_status_source(unbundled, &source_override);
    let bundled_path_opt = if unbundled {
        None
    } else {
        find_bundled_binary(app, "ffmpeg")
    };
    let bundled_available = !unbundled && bundled_path_opt.is_some();

    if configured_source == "system" {
        if let Some((path, version)) = find_system_binary_with_version("ffmpeg") {
            FFmpegStatus {
                configured_source,
                resolved_path: path.display().to_string(),
                is_available: true,
                bundled_available,
                version,
                error_message: None,
            }
        } else {
            FFmpegStatus {
                configured_source,
                resolved_path: "Not Found".to_string(),
                is_available: false,
                bundled_available,
                version: "N/A".to_string(),
                error_message: Some("System FFmpeg was not found in PATH or standard install directories.".to_string()),
            }
        }
    } else {
        // "bundled" mode (only reachable in bundled builds)
        if let Some(bundled_path) = bundled_path_opt {
            let version = extract_binary_version(&bundled_path);
            FFmpegStatus {
                configured_source,
                resolved_path: bundled_path.display().to_string(),
                is_available: true,
                bundled_available,
                version,
                error_message: None,
            }
        } else if let Some((path, version)) = find_system_binary_with_version("ffmpeg") {
            // Gracefully report working fallback to system FFmpeg matching runtime execution
            FFmpegStatus {
                configured_source,
                resolved_path: path.display().to_string(),
                is_available: true,
                bundled_available,
                version,
                error_message: None,
            }
        } else {
            FFmpegStatus {
                configured_source,
                resolved_path: "Not Found".to_string(),
                is_available: false,
                bundled_available,
                version: "N/A".to_string(),
                error_message: Some("FFmpeg could not be found (neither internal standalone in resources nor in system PATH).".to_string()),
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(unix)]
    #[test]
    fn binary_version_output_kills_hanging_child_without_deadlocking() {
        let started = Instant::now();
        let result = binary_version_output_with_timeout(Path::new("/bin/sleep"), Duration::from_millis(120));
        assert!(result.is_none());
        assert!(started.elapsed() < Duration::from_secs(2), "timeout kill should not deadlock");
    }
}
