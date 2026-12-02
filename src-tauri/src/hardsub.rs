use std::path::Path;
use std::process::Stdio;
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_notification::NotificationExt;
use std::time::Instant;

use crate::logger::AppLogs;

#[derive(serde::Deserialize, serde::Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct HardsubSettings {
    pub video_path: String,
    pub subtitle_path: String,
    pub output_path: String,
    pub output_format: String, // "mp4", "mkv", "webm", "mov"
    pub video_codec: String,   // "h264", "h265", "av1", "vp9", "prores"
    pub hw_accel: String,      // "cpu", "qsv", "nvenc", "vaapi", "videotoolbox"
    #[serde(default = "default_video_quality_mode")]
    pub video_quality_mode: String, // "preset" | "custom"
    #[serde(default = "default_video_quality_preset")]
    pub video_quality_preset: String, // "draft" | "balanced" | "high" | "lossless"
    #[serde(default = "default_video_quality_value")]
    pub video_quality_value: u32, // raw slider value; clamped per encoder: CRF/CQ/GlobalQuality/QP 0-63, q:v 1-100, ProRes profile 0-5
    #[serde(default = "default_video_preset_speed")]
    pub video_preset_speed: String, // "fast" | "medium" | "slow"
    #[serde(default = "default_resolution_scale")]
    pub resolution_scale: String, // "original" | "4k" | "2k" | "1080p" | "720p" | "480p"
    pub font_name: String,
    pub font_size: u32,
    pub primary_color: String,  // Hex "#FFFFFF"
    pub outline_color: String,  // Hex "#000000"
    pub outline_size: f64,
    pub bg_box: bool,
    pub bg_box_color: String,
    pub bg_box_opacity: u8,
    pub bg_box_radius: u32,
    pub position_y: u32,       // MarginV offset
    pub bold: bool,
    pub italic: bool,
    pub alignment: u32,        // 2 = Bottom Center (default), 6 = Top Center, etc.
    #[serde(default = "default_audio_codec")]
    pub audio_codec: String,   // "copy", "aac", "opus", "mp3", "mute"
    #[serde(default = "default_audio_bitrate")]
    pub audio_bitrate: String, // "96k", "128k", "192k", "256k", "320k"
}

fn default_video_quality_mode() -> String { "preset".to_string() }
fn default_video_quality_preset() -> String { "balanced".to_string() }
fn default_video_quality_value() -> u32 { 22 }
fn default_video_preset_speed() -> String { "medium".to_string() }
fn default_resolution_scale() -> String { "original".to_string() }
fn default_audio_codec() -> String { "copy".to_string() }
fn default_audio_bitrate() -> String { "192k".to_string() }

#[derive(serde::Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct HardsubResult {
    pub duration_ms: u64,
    pub output_path: String,
    pub output_size_mb: f64,
}

#[derive(serde::Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct HardsubProgress {
    pub progress: f64,
    pub message: String,
    pub active: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stage: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub speed: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fps: Option<String>,
}

#[derive(serde::Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct FontItem {
    pub name: String,
    pub source: String, // "system" | "bundled" | "custom"
}

/// Scans installed fonts on Linux using `fc-list` and returns unique font names.
pub fn collect_system_fonts() -> Vec<FontItem> {
    let mut fonts = Vec::new();
    
    // 1. Add bundled English & Persian fonts
    let default_fonts = [
        ("Inter", "bundled"),
        ("Roboto", "bundled"),
        ("Outfit", "bundled"),
        ("JetBrains Mono", "bundled"),
        ("Lora", "bundled"),
        ("Montserrat", "bundled"),
        ("Vazirmatn", "bundled"),
        ("Shabnam", "bundled"),
        ("Samim", "bundled"),
        ("Sahel", "bundled"),
    ];

    for (font, src) in default_fonts {
        fonts.push(FontItem {
            name: font.to_string(),
            source: src.to_string(),
        });
    }

    // 2. Scan system fonts via fc-list (if fontconfig is installed)
    let mut scanned_system = false;
    let mut fc_list_cmd = std::process::Command::new("fc-list");
    fc_list_cmd.args([":", "family"]);
    #[cfg(target_os = "linux")]
    crate::sanitize_host_command(&mut fc_list_cmd);
    if let Ok(output) = fc_list_cmd.output() {
        if output.status.success() {
            scanned_system = true;
            let stdout = String::from_utf8_lossy(&output.stdout);
            let mut system_font_names: Vec<String> = stdout
                .lines()
                .flat_map(|line| line.split(','))
                .map(|f| f.trim().to_string())
                .filter(|f| !f.is_empty())
                .collect();

            system_font_names.sort();
            system_font_names.dedup();

            for font_name in system_font_names {
                if !fonts.iter().any(|f| f.name.eq_ignore_ascii_case(&font_name)) {
                    fonts.push(FontItem {
                        name: font_name,
                        source: "system".to_string(),
                    });
                }
            }
        }
    }

    // 3. Fallback: Scan OS-specific font directories directly if fc-list is unavailable
    if !scanned_system {
        let font_dirs: Vec<&str> = if cfg!(target_os = "windows") {
            vec!["C:\\Windows\\Fonts"]
        } else if cfg!(target_os = "macos") {
            vec!["/Library/Fonts", "/System/Library/Fonts"]
        } else {
            vec!["/usr/share/fonts", "/usr/local/share/fonts"]
        };

        for dir_path in font_dirs {
            let p = Path::new(dir_path);
            if p.exists() && p.is_dir() {
                if let Ok(entries) = std::fs::read_dir(p) {
                    for entry in entries.flatten() {
                        let path = entry.path();
                        if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
                            if ext.eq_ignore_ascii_case("ttf") || ext.eq_ignore_ascii_case("otf") {
                                if let Some(stem) = path.file_stem().and_then(|s| s.to_str()) {
                                    let clean_name = stem.trim();
                                    if !clean_name.is_empty() && !fonts.iter().any(|f| f.name.eq_ignore_ascii_case(clean_name)) {
                                        fonts.push(FontItem {
                                            name: clean_name.to_string(),
                                            source: "system".to_string(),
                                        });
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    fonts
}

#[tauri::command]
pub async fn get_system_fonts(_app: AppHandle) -> Vec<FontItem> {
    tokio::task::spawn_blocking(collect_system_fonts)
        .await
        .unwrap_or_default()
}


fn read_u16(data: &[u8], off: usize) -> Option<u16> {
    Some(u16::from_be_bytes([*data.get(off)?, *data.get(off + 1)?]))
}

fn read_i16(data: &[u8], off: usize) -> Option<i16> {
    Some(i16::from_be_bytes([*data.get(off)?, *data.get(off + 1)?]))
}

fn read_u32(data: &[u8], off: usize) -> Option<u32> {
    Some(u32::from_be_bytes([*data.get(off)?, *data.get(off + 1)?, *data.get(off + 2)?, *data.get(off + 3)?]))
}

/// Reads a TTF/OTF file and returns (unitsPerEm, ascent, descent) in font units.
///
/// The dimensions follow the same priority libass uses in `set_font_metrics`
/// (which FreeType's `FT_SIZE_REQUEST_TYPE_REAL_DIM` uses to scale glyphs):
/// OS/2 winAscent/winDescent, then OS/2 typo metrics, then hhea, then head bbox.
fn read_font_metrics(path: &Path) -> Option<(u16, u32, u32)> {
    let data = std::fs::read(path).ok()?;
    parse_font_metrics_bytes(&data)
}

fn parse_font_metrics_bytes(data: &[u8]) -> Option<(u16, u32, u32)> {
    // TTC collections: locate the first font's offset table while keeping `data`
    // anchored to byte 0, since SFNT table record offsets in a TTC are measured
    // from the start of the collection file rather than the offset table.
    let table_dir_offset = if data.starts_with(b"ttcf") {
        read_u32(data, 12)? as usize
    } else {
        0
    };
    let offset_table = data.get(table_dir_offset..)?;

    let sfnt_ok = offset_table.starts_with(b"\x00\x01\x00\x00")
        || offset_table.starts_with(b"OTTO")
        || offset_table.starts_with(b"true");
    if !sfnt_ok {
        return None;
    }

    let num_tables = read_u16(offset_table, 4)? as usize;
    let find_table = |tag: &[u8; 4]| -> Option<(usize, usize)> {
        for i in 0..num_tables {
            let rec = 12 + i * 16;
            if offset_table.get(rec..rec + 4) != Some(&tag[..]) {
                continue;
            }
            let off = read_u32(offset_table, rec + 8)? as usize;
            let len = read_u32(offset_table, rec + 12)? as usize;
            return Some((off, len));
        }
        None
    };

    let upem = find_table(b"head").and_then(|(o, l)| {
        if l >= 20 { read_u16(data, o.checked_add(18)?) } else { None }
    })?;
    if upem == 0 {
        return None;
    }

    // OS/2 table
    let os2_metrics = find_table(b"OS/2").and_then(|(o, l)| {
        if l < 78 {
            return None;
        }
        let fs_selection = read_u16(data, o.checked_add(62)?)?;
        let typo_ascender = read_i16(data, o.checked_add(68)?)?;
        let typo_descender = read_i16(data, o.checked_add(70)?)?;
        let win_ascent = read_u16(data, o.checked_add(74)?)? as u32;
        let win_descent = read_u16(data, o.checked_add(76)?)? as u32;
        if win_ascent + win_descent != 0 {
            Some((win_ascent, win_descent))
        } else if fs_selection & 0x80 != 0 {
            Some((typo_ascender.max(0) as u32, typo_descender.unsigned_abs() as u32))
        } else {
            None
        }
    });

    let (ascent, descent) = if let Some(m) = os2_metrics {
        m
    } else {
        let hhea_metrics = find_table(b"hhea").and_then(|(o, l)| {
            if l < 8 {
                return None;
            }
            let ascender = read_i16(data, o.checked_add(4)?)?;
            let descender = read_i16(data, o.checked_add(6)?)?;
            Some((ascender.max(0) as u32, descender.unsigned_abs() as u32))
        });
        if let Some(m) = hhea_metrics {
            m
        } else {
            let bbox_metrics = find_table(b"head").and_then(|(o, l)| {
                if l < 44 {
                    return None;
                }
                let y_min = read_i16(data, o.checked_add(38)?)?;
                let y_max = read_i16(data, o.checked_add(42)?)?;
                Some((y_max.max(0) as u32, y_min.unsigned_abs() as u32))
            });
            bbox_metrics?
        }
    };

    if ascent + descent == 0 {
        return None;
    }
    Some((upem, ascent, descent))
}

pub fn get_bundled_fonts_dir<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> Option<std::path::PathBuf> {
    // 1. In dev mode or when CARGO_MANIFEST_DIR is set, prioritize source resources/fonts
    if let Ok(manifest_dir) = std::env::var("CARGO_MANIFEST_DIR") {
        let dev_path = std::path::Path::new(&manifest_dir).join("resources/fonts");
        if dev_path.is_dir() {
            return Some(dev_path);
        }
    }
    #[cfg(debug_assertions)]
    {
        let compile_time_dev_path = std::path::Path::new(concat!(env!("CARGO_MANIFEST_DIR"), "/resources/fonts"));
        if compile_time_dev_path.is_dir() {
            return Some(compile_time_dev_path.to_path_buf());
        }
    }

    // 2. Production resource directory via Tauri BaseDirectory::Resource
    if let Ok(p) = app.path().resolve("resources/fonts", tauri::path::BaseDirectory::Resource) {
        if p.is_dir() {
            return Some(p);
        }
    }

    // 3. Portable folder next to executable
    if let Ok(exe_path) = std::env::current_exe() {
        if let Some(parent) = exe_path.parent() {
            let portable_fonts = parent.join("resources").join("fonts");
            if portable_fonts.is_dir() {
                return Some(portable_fonts);
            }
        }
    }

    None
}

/// Maps display font names to the internal OpenType family name libass/fontconfig
/// looks up in ASS scripts (mirroring frontend `toAssFontName`).
fn ass_font_family_name(font_name: &str) -> String {
    let clean = font_name.trim();
    if clean.eq_ignore_ascii_case("Inter") {
        "Inter 24pt".to_string()
    } else {
        clean.to_string()
    }
}

/// Escapes fontconfig pattern metacharacters so family names containing hyphens,
/// colons, commas, or backslashes are parsed literally by `fc-match`.
fn escape_fc_pattern(family: &str) -> String {
    let mut out = String::with_capacity(family.len());
    for ch in family.chars() {
        if matches!(ch, '\\' | ':' | '-' | ',') {
            out.push('\\');
        }
        out.push(ch);
    }
    out
}

/// Evaluates `fc-match -f "%{file}\t%{family}\t%{weight}\t%{slant}\t%{embolden}\t%{matrix}"`
/// output, rejecting synthetic fontconfig oblique/embolden matrices when a bundled font
/// already exists (matching libass's `:fontsdir` selection).
fn parse_fc_match_output_with_bundled(
    stdout: &str,
    expected_family: &str,
    bold: bool,
    italic: bool,
    has_bundled_regular: bool,
    has_bundled_bold: bool,
) -> Option<std::path::PathBuf> {
    let mut parts = stdout.trim_end_matches(['\r', '\n']).split('\t');
    let file = parts.next()?.trim();
    if file.is_empty() {
        return None;
    }
    let family = parts.next().unwrap_or("");
    let weight: u32 = parts.next().and_then(|s| s.trim().parse().ok()).unwrap_or(80);
    let slant: u32 = parts.next().and_then(|s| s.trim().parse().ok()).unwrap_or(0);
    let embolden = parts.next().unwrap_or("").trim().eq_ignore_ascii_case("true");
    let has_synthetic_matrix = !parts.next().unwrap_or("").trim().is_empty();

    let family_matches = family
        .split(',')
        .any(|f| f.trim().eq_ignore_ascii_case(expected_family));
    if !family_matches {
        return None;
    }

    let has_real_bold = weight >= 180 && !embolden;
    let has_real_italic = slant >= 100 && !has_synthetic_matrix;
    if has_bundled_bold && bold && italic {
        // Bundled Bold already exists: only let a system font override it if it
        // provides a genuine (non-synthesized) Bold+Italic face.
        if !(has_real_bold && has_real_italic) {
            return None;
        }
    } else if has_bundled_regular {
        let improves_requested_style = (bold && has_real_bold) || (italic && has_real_italic);
        if !improves_requested_style {
            return None;
        }
    }

    Some(std::path::PathBuf::from(file))
}

#[cfg(test)]
fn parse_fc_match_output(
    stdout: &str,
    expected_family: &str,
    bold: bool,
    italic: bool,
    has_bundled_regular: bool,
) -> Option<std::path::PathBuf> {
    parse_fc_match_output_with_bundled(
        stdout,
        expected_family,
        bold,
        italic,
        has_bundled_regular,
        false,
    )
}

fn find_font_variant_in_dir(
    dir: &Path,
    trimmed: &str,
    clean_name: &str,
    suffixes: &[&str],
    exts: &[&str],
) -> Option<std::path::PathBuf> {
    if suffixes.is_empty() || !dir.is_dir() {
        return None;
    }

    for suffix in suffixes {
        for ext in exts {
            for base in [trimmed, clean_name] {
                let candidate = dir.join(format!("{}{}.{}", base, suffix, ext));
                if candidate.is_file() {
                    return Some(candidate);
                }
            }
        }
    }

    let entries = std::fs::read_dir(dir).ok()?;
    let candidates: Vec<(std::path::PathBuf, String, String)> = entries
        .flatten()
        .filter_map(|entry| {
            let path = entry.path();
            let is_font = path
                .extension()
                .and_then(|e| e.to_str())
                .is_some_and(|e| exts.iter().any(|allowed| e.eq_ignore_ascii_case(allowed)));
            if !is_font {
                return None;
            }
            let stem = path.file_stem().and_then(|s| s.to_str())?.to_string();
            let normalized_stem = stem.replace(' ', "");
            Some((path, stem, normalized_stem))
        })
        .collect();

    for suffix in suffixes {
        let target_with_space = format!("{}{}", trimmed, suffix);
        let target_compact = format!("{}{}", clean_name, suffix.replace(' ', ""));
        for (path, stem, normalized_stem) in &candidates {
            if stem.eq_ignore_ascii_case(&target_with_space)
                || normalized_stem.eq_ignore_ascii_case(&target_compact)
            {
                return Some(path.clone());
            }
        }
    }

    None
}

fn style_suffixes_for(bold: bool, italic: bool) -> &'static [&'static str] {
    match (bold, italic) {
        (true, true) => &["-BoldItalic", "BoldItalic", "-BoldOblique", " Bold Italic"],
        (true, false) => &["-Bold", "Bold", " Bold"],
        (false, true) => &["-Italic", "Italic", "-Oblique", " Italic"],
        (false, false) => &[],
    }
}

/// Resolves exact, bold-fallback (when Bold+Italic is requested without a BoldItalic file),
/// and regular-fallback font paths inside the bundled fonts directory.
fn resolve_bundled_font_in_dir(
    dir: &Path,
    font_name: &str,
    bold: bool,
    italic: bool,
) -> (Option<std::path::PathBuf>, Option<std::path::PathBuf>, Option<std::path::PathBuf>) {
    let trimmed = font_name.trim();
    if trimmed.is_empty() || !dir.is_dir() {
        return (None, None, None);
    }
    let clean_name = trimmed.replace(' ', "");
    let exts = ["ttf", "otf"];

    if !bold && !italic {
        let regular = find_font_variant_in_dir(dir, trimmed, &clean_name, &[""], &exts);
        return (regular.clone(), None, regular);
    }

    let exact = find_font_variant_in_dir(dir, trimmed, &clean_name, style_suffixes_for(bold, italic), &exts);
    if exact.is_some() {
        return (exact, None, None);
    }

    let bold_fallback = if bold && italic {
        find_font_variant_in_dir(dir, trimmed, &clean_name, &["-Bold", "Bold"], &exts)
    } else {
        None
    };
    let regular_fallback = find_font_variant_in_dir(dir, trimmed, &clean_name, &[""], &exts);
    (None, bold_fallback, regular_fallback)
}

fn find_font_in_dirs(
    font_name: &str,
    bold: bool,
    italic: bool,
    dirs: &[std::path::PathBuf],
) -> Option<std::path::PathBuf> {
    let trimmed = font_name.trim();
    if trimmed.is_empty() {
        return None;
    }
    let clean_name = trimmed.replace(' ', "");
    let exts = ["ttf", "otf", "ttc"];
    let style_suffixes = style_suffixes_for(bold, italic);

    let mut bold_fallback: Option<std::path::PathBuf> = None;
    let mut regular_fallback: Option<std::path::PathBuf> = None;
    for dir in dirs {
        if !dir.is_dir() {
            continue;
        }
        if !style_suffixes.is_empty() {
            if let Some(exact) = find_font_variant_in_dir(dir, trimmed, &clean_name, style_suffixes, &exts) {
                return Some(exact);
            }
        }
        if bold && italic && bold_fallback.is_none() {
            bold_fallback = find_font_variant_in_dir(dir, trimmed, &clean_name, &["-Bold", "Bold", " Bold"], &exts);
        }
        if regular_fallback.is_none() {
            regular_fallback = find_font_variant_in_dir(dir, trimmed, &clean_name, &[""], &exts);
            if !bold && !italic && regular_fallback.is_some() {
                return regular_fallback;
            }
        }
    }

    bold_fallback.or(regular_fallback)
}

fn default_os_font_dirs() -> Vec<std::path::PathBuf> {
    let mut dirs = Vec::new();
    if cfg!(target_os = "windows") {
        dirs.push(std::path::PathBuf::from(r"C:\Windows\Fonts"));
        if let Ok(local_app_data) = std::env::var("LOCALAPPDATA") {
            dirs.push(
                std::path::PathBuf::from(local_app_data)
                    .join("Microsoft")
                    .join("Windows")
                    .join("Fonts"),
            );
        }
    } else if cfg!(target_os = "macos") {
        if let Ok(home) = std::env::var("HOME") {
            dirs.push(std::path::PathBuf::from(home).join("Library").join("Fonts"));
        }
        dirs.push(std::path::PathBuf::from("/Library/Fonts"));
        dirs.push(std::path::PathBuf::from("/System/Library/Fonts"));
    } else {
        dirs.push(std::path::PathBuf::from("/usr/share/fonts"));
        dirs.push(std::path::PathBuf::from("/usr/local/share/fonts"));
    }
    dirs
}

/// Resolves the font file libass would use: checks styled bundled variants first,
/// then fontconfig for genuine bold/italic matches (using the ASS family name and
/// ignoring synthetic oblique/embolden transforms), then OS font directories for
/// non-bundled system fonts (Windows/macOS), falling back to the bundled Bold (for
/// Bold+Italic when no BoldItalic file is bundled) or bundled regular font.
fn resolve_font_file<R: tauri::Runtime>(font_name: &str, bold: bool, italic: bool, app: &tauri::AppHandle<R>) -> Option<std::path::PathBuf> {
    let bundled_dir = get_bundled_fonts_dir(app);

    // 1. Check bundled fonts for an explicit style variant (e.g. Vazirmatn-Bold.ttf)
    //    and remember bundled Bold/Regular fallbacks.
    let mut bundled_bold: Option<std::path::PathBuf> = None;
    let mut bundled_regular: Option<std::path::PathBuf> = None;
    if let Some(ref dir) = bundled_dir {
        let (exact, bold_fb, reg_fb) = resolve_bundled_font_in_dir(dir, font_name, bold, italic);
        if let Some(path) = exact {
            return Some(path);
        }
        bundled_bold = bold_fb;
        bundled_regular = reg_fb;
    }

    // 2. Query fontconfig via fc-match using the exact ASS family name (e.g. "Inter 24pt").
    //    When a bundled font exists and bold/italic is requested, only prefer a system font
    //    if it adds a genuine (non-synthesized) requested face over what is already bundled.
    let ass_family = ass_font_family_name(font_name);
    let mut pattern = escape_fc_pattern(&ass_family);
    if bold {
        pattern.push_str(":bold");
    }
    if italic {
        pattern.push_str(":italic");
    }
    let mut fc_match_cmd = std::process::Command::new("fc-match");
    fc_match_cmd.args([
        "-f",
        "%{file}\t%{family}\t%{weight}\t%{slant}\t%{embolden}\t%{matrix}",
        &pattern,
    ]);
    #[cfg(target_os = "linux")]
    crate::sanitize_host_command(&mut fc_match_cmd);
    if let Ok(out) = fc_match_cmd.output() {
        if out.status.success() {
            let stdout = String::from_utf8_lossy(&out.stdout);
            if let Some(path) = parse_fc_match_output_with_bundled(
                &stdout,
                &ass_family,
                bold,
                italic,
                bundled_regular.is_some(),
                bundled_bold.is_some(),
            ) {
                if path.exists() {
                    return Some(path);
                }
            }
        }
    }

    if let Some(path) = bundled_bold.or(bundled_regular) {
        return Some(path);
    }

    // 3. Fallback for platforms without fontconfig (Windows / macOS): scan standard OS font folders.
    find_font_in_dirs(font_name, bold, italic, &default_os_font_dirs())
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FontMetrics {
    pub scale: f64,
    pub ascent_ratio: f64,
    pub descent_ratio: f64,
}

/// Computes the layout metrics for an ASS font.
///
/// Returns the scaling factor to match Canvas/CSS em semantics with libass cell height,
/// as well as the relative ascent and descent ratios from the font file.
pub fn compute_font_render_scale(app: &AppHandle, font_name: &str, bold: bool, italic: bool) -> FontMetrics {
    let Some(path) = resolve_font_file(font_name, bold, italic, app) else {
        return FontMetrics { scale: 1.0, ascent_ratio: 0.78, descent_ratio: 0.22 };
    };
    let Some((upem, ascent, descent)) = read_font_metrics(&path) else {
        return FontMetrics { scale: 1.0, ascent_ratio: 0.78, descent_ratio: 0.22 };
    };
    let height = ascent + descent;
    if height == 0 {
        return FontMetrics { scale: 1.0, ascent_ratio: 0.78, descent_ratio: 0.22 };
    }
    FontMetrics {
        scale: upem as f64 / height as f64,
        ascent_ratio: ascent as f64 / height as f64,
        descent_ratio: descent as f64 / height as f64,
    }
}

#[tauri::command]
pub async fn get_font_render_scale(
    app: AppHandle,
    font_name: String,
    bold: bool,
    italic: bool,
) -> FontMetrics {
    tokio::task::spawn_blocking(move || compute_font_render_scale(&app, &font_name, bold, italic))
        .await
        .unwrap_or(FontMetrics {
            scale: 1.0,
            ascent_ratio: 0.78,
            descent_ratio: 0.22,
        })
}

pub fn find_vaapi_render_device() -> Option<String> {
    for i in 128..=136 {
        let path = format!("/dev/dri/renderD{}", i);
        if std::path::Path::new(&path).exists() {
            return Some(path);
        }
    }
    None
}

#[cfg(target_os = "linux")]
pub fn get_libva_drivers_path() -> Option<String> {
    let candidate_dri_paths = [
        "/usr/lib/x86_64-linux-gnu/dri",
        "/usr/lib64/dri",
        "/usr/lib/dri",
        "/usr/lib/aarch64-linux-gnu/dri",
    ];
    let existing: Vec<&str> = candidate_dri_paths
        .into_iter()
        .filter(|p| std::path::Path::new(p).is_dir())
        .collect();
    if !existing.is_empty() {
        Some(existing.join(":"))
    } else {
        None
    }
}

#[cfg(target_os = "linux")]
pub fn apply_linux_media_env(cmd: &mut std::process::Command) {
    crate::sanitize_host_command(cmd);
    if let Some(dri) = get_libva_drivers_path() {
        cmd.env("LIBVA_DRIVERS_PATH", dri);
    }
}

#[cfg(target_os = "linux")]
pub fn apply_linux_media_env_tokio(cmd: &mut tokio::process::Command) {
    if let Some(ld) = crate::get_clean_host_ld_library_path() {
        cmd.env("LD_LIBRARY_PATH", ld);
    } else {
        cmd.env_remove("LD_LIBRARY_PATH");
    }

    for var in crate::HOST_REMOVED_ENV_VARS {
        cmd.env_remove(var);
    }

    if let Some(dri) = get_libva_drivers_path() {
        cmd.env("LIBVA_DRIVERS_PATH", dri);
    }
}

#[derive(serde::Serialize, serde::Deserialize, Clone, Debug, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct HardwareEncodersStatus {
    pub has_qsv: bool,
    pub has_nvenc: bool,
    pub has_vaapi: bool,
    pub has_videotoolbox: bool,
    #[serde(default)]
    pub qsv_codecs: Vec<String>,
    #[serde(default)]
    pub nvenc_codecs: Vec<String>,
    #[serde(default)]
    pub vaapi_codecs: Vec<String>,
    #[serde(default)]
    pub videotoolbox_codecs: Vec<String>,
}

pub fn probe_single_encoder(bin: &Path, hw_accel: &str, codec: &str) -> bool {
    let mut cmd = std::process::Command::new(bin);
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    cmd.stdin(std::process::Stdio::null());
    match (hw_accel, codec) {
        ("qsv", "h264") => {
            cmd.args(["-nostdin", "-f", "lavfi", "-i", "nullsrc", "-frames:v", "1", "-vf", "format=nv12", "-c:v", "h264_qsv", "-f", "null", "-"]);
        }
        ("qsv", "h265") => {
            cmd.args(["-nostdin", "-f", "lavfi", "-i", "nullsrc", "-frames:v", "1", "-vf", "format=nv12", "-c:v", "hevc_qsv", "-f", "null", "-"]);
        }
        ("qsv", "av1") => {
            cmd.args(["-nostdin", "-f", "lavfi", "-i", "nullsrc", "-frames:v", "1", "-vf", "format=nv12", "-c:v", "av1_qsv", "-f", "null", "-"]);
        }
        ("nvenc", "h264") => {
            cmd.args(["-nostdin", "-f", "lavfi", "-i", "nullsrc", "-frames:v", "1", "-c:v", "h264_nvenc", "-f", "null", "-"]);
        }
        ("nvenc", "h265") => {
            cmd.args(["-nostdin", "-f", "lavfi", "-i", "nullsrc", "-frames:v", "1", "-c:v", "hevc_nvenc", "-f", "null", "-"]);
        }
        ("nvenc", "av1") => {
            cmd.args(["-nostdin", "-f", "lavfi", "-i", "nullsrc", "-frames:v", "1", "-c:v", "av1_nvenc", "-f", "null", "-"]);
        }
        ("vaapi", "h264") => {
            if let Some(dev) = find_vaapi_render_device() {
                cmd.args([
                    "-nostdin",
                    "-vaapi_device", &dev,
                    "-f", "lavfi", "-i", "nullsrc", "-frames:v", "1",
                    "-vf", "format=nv12,hwupload",
                    "-c:v", "h264_vaapi",
                    "-f", "null", "-",
                ]);
            } else {
                return false;
            }
        }
        ("vaapi", "h265") => {
            if let Some(dev) = find_vaapi_render_device() {
                cmd.args([
                    "-nostdin",
                    "-vaapi_device", &dev,
                    "-f", "lavfi", "-i", "nullsrc", "-frames:v", "1",
                    "-vf", "format=nv12,hwupload",
                    "-c:v", "hevc_vaapi",
                    "-f", "null", "-",
                ]);
            } else {
                return false;
            }
        }
        ("vaapi", "av1") => {
            if let Some(dev) = find_vaapi_render_device() {
                cmd.args([
                    "-nostdin",
                    "-vaapi_device", &dev,
                    "-f", "lavfi", "-i", "nullsrc", "-frames:v", "1",
                    "-vf", "format=nv12,hwupload",
                    "-c:v", "av1_vaapi",
                    "-f", "null", "-",
                ]);
            } else {
                return false;
            }
        }
        ("videotoolbox", "h264") => {
            cmd.args(["-nostdin", "-f", "lavfi", "-i", "nullsrc", "-frames:v", "1", "-c:v", "h264_videotoolbox", "-f", "null", "-"]);
        }
        ("videotoolbox", "h265") => {
            cmd.args(["-nostdin", "-f", "lavfi", "-i", "nullsrc", "-frames:v", "1", "-c:v", "hevc_videotoolbox", "-f", "null", "-"]);
        }
        ("videotoolbox", "prores") => {
            cmd.args(["-nostdin", "-f", "lavfi", "-i", "nullsrc", "-frames:v", "1", "-c:v", "prores_videotoolbox", "-f", "null", "-"]);
        }
        _ => return false,
    }
    #[cfg(target_os = "linux")]
    apply_linux_media_env(&mut cmd);
    match cmd.output() {
        Ok(o) => {
            #[cfg(debug_assertions)]
            if !o.status.success() {
                eprintln!("{}_{} check failed (status: {:?}): {}", hw_accel, codec, o.status, String::from_utf8_lossy(&o.stderr));
            }
            o.status.success()
        }
        Err(_e) => {
            #[cfg(debug_assertions)]
            eprintln!("{}_{} check spawn failed: {}", hw_accel, codec, _e);
            false
        }
    }
}

pub fn probe_accelerator_codecs(bin: &Path, hw_accel: &str) -> Vec<String> {
    if !probe_single_encoder(bin, hw_accel, "h264") {
        return Vec::new();
    }
    let mut supported = vec!["h264".to_string()];
    match hw_accel {
        "qsv" | "nvenc" | "vaapi" => {
            if probe_single_encoder(bin, hw_accel, "h265") {
                supported.push("h265".to_string());
            }
            if probe_single_encoder(bin, hw_accel, "av1") {
                supported.push("av1".to_string());
            }
        }
        "videotoolbox" => {
            if probe_single_encoder(bin, hw_accel, "h265") {
                supported.push("h265".to_string());
            }
            if probe_single_encoder(bin, hw_accel, "prores") {
                supported.push("prores".to_string());
            }
        }
        _ => {}
    }
    supported
}

pub fn merge_codecs(target: &mut Vec<String>, extra: Vec<String>) {
    for c in extra {
        if !target.contains(&c) {
            target.push(c);
        }
    }
}

async fn probe_hardware_encoders(bin: &Path) -> HardwareEncodersStatus {
    let f1 = bin.to_path_buf();
    let qsv_task = tokio::task::spawn_blocking(move || probe_accelerator_codecs(&f1, "qsv"));

    let f2 = bin.to_path_buf();
    let nvenc_task = tokio::task::spawn_blocking(move || probe_accelerator_codecs(&f2, "nvenc"));

    let f3 = bin.to_path_buf();
    let vaapi_task = tokio::task::spawn_blocking(move || probe_accelerator_codecs(&f3, "vaapi"));

    let f4 = bin.to_path_buf();
    let videotoolbox_task = tokio::task::spawn_blocking(move || probe_accelerator_codecs(&f4, "videotoolbox"));

    let (qsv_codecs, nvenc_codecs, vaapi_codecs, videotoolbox_codecs) = tokio::join!(
        async { qsv_task.await.unwrap_or_default() },
        async { nvenc_task.await.unwrap_or_default() },
        async { vaapi_task.await.unwrap_or_default() },
        async { videotoolbox_task.await.unwrap_or_default() },
    );

    HardwareEncodersStatus {
        has_qsv: !qsv_codecs.is_empty(),
        has_nvenc: !nvenc_codecs.is_empty(),
        has_vaapi: !vaapi_codecs.is_empty(),
        has_videotoolbox: !videotoolbox_codecs.is_empty(),
        qsv_codecs,
        nvenc_codecs,
        vaapi_codecs,
        videotoolbox_codecs,
    }
}

#[tauri::command]
pub async fn check_hardware_encoders(app: tauri::AppHandle) -> HardwareEncodersStatus {
    let primary_bin = match crate::ffmpeg_resolver::ensure_ffmpeg_available(Some(&app)) {
        Ok(bin) => bin,
        Err(_) => return HardwareEncodersStatus::default(),
    };
    let mut status = probe_hardware_encoders(&primary_bin).await;

    // If primary binary is missing any hardware acceleration and a system binary is available,
    // probe system FFmpeg to supplement any missing encoders.
    let needs_fallback = !status.has_qsv || !status.has_nvenc || !status.has_vaapi || !status.has_videotoolbox;
    if needs_fallback {
        if let Some(sys_path) = crate::ffmpeg_resolver::find_system_binary("ffmpeg") {
            if sys_path != primary_bin {
                let sys_status = probe_hardware_encoders(&sys_path).await;
                merge_codecs(&mut status.qsv_codecs, sys_status.qsv_codecs);
                merge_codecs(&mut status.nvenc_codecs, sys_status.nvenc_codecs);
                merge_codecs(&mut status.vaapi_codecs, sys_status.vaapi_codecs);
                merge_codecs(&mut status.videotoolbox_codecs, sys_status.videotoolbox_codecs);
                status.has_qsv = !status.qsv_codecs.is_empty();
                status.has_nvenc = !status.nvenc_codecs.is_empty();
                status.has_vaapi = !status.vaapi_codecs.is_empty();
                status.has_videotoolbox = !status.videotoolbox_codecs.is_empty();
            }
        }
    }

    status
}

/// Converts HTML Hex color "#RRGGBB" or "#AARRGGBB" into ASS Color format "&H(AA)BBGGRR&"
fn hex_to_ass_color(hex: &str, alpha: u8) -> String {
    let clean = hex.trim_start_matches('#');
    let (r, g, b) = if clean.len() >= 6 && clean.is_char_boundary(6) && clean.as_bytes().iter().take(6).all(u8::is_ascii_hexdigit) {
        (
            &clean[0..2],
            &clean[2..4],
            &clean[4..6],
        )
    } else {
        ("FF", "FF", "FF")
    };
    
    // ASS format uses BGR order: &H(Alpha)BBGGRR&
    format!("&H{:02X}{}{}{}&", alpha, b, g, r)
}

/// ASS stores transparency inversely: 00 is fully opaque and FF is fully transparent.
fn opacity_percent_to_ass_alpha(opacity: u8) -> u8 {
    let clamped = opacity.min(100);
    255 - ((clamped as u16 * 255 + 50) / 100) as u8
}

/// Maps the user-facing outline slider value (`0..8`, `0.5` steps) and active `font_size`
/// into logical 288p ASS outline units, mirroring frontend `resolveLogicalOutlineSize`.
pub fn resolve_logical_outline_size(outline_size: f64, font_size: f64) -> f64 {
    if !outline_size.is_finite() || outline_size <= 0.0 {
        return 0.0;
    }
    let clamped_outline = outline_size.min(8.0);
    let base_outline = if clamped_outline <= 1.0 {
        clamped_outline.powf(0.62)
    } else {
        1.0 + (clamped_outline - 1.0) * 0.35
    };
    let safe_font_size = if font_size.is_finite() && font_size > 0.0 {
        font_size
    } else {
        14.0
    };
    let font_scale = (safe_font_size / 14.0).powf(0.75);
    ((base_outline * font_scale) * 10000.0).round() / 10000.0
}

/// Computes orientation-aware horizontal safe margins (in script coordinate units)
/// matching the frontend `hardsubLayout.ts` rules so portrait, square, and landscape
/// videos always retain clean side margins even on the fallback `force_style` path.
///
/// When `bg_box` is disabled, outline thickness only increases the margin if it
/// would exceed `base_margin`, keeping horizontal alignment invariant across normal
/// outline sizes while still clamping extreme strokes inside the frame.
pub fn compute_orientation_safe_margin_lr(
    ref_width: u32,
    aspect: f64,
    bg_box: bool,
    box_padding: u32,
    outline_size: f64,
) -> u32 {
    let safe_ratio = if aspect < 0.85 {
        0.04 // Portrait (9:16, 4:5, etc.)
    } else if aspect <= 1.15 {
        0.045 // Square (1:1)
    } else {
        0.05 // Landscape (16:9, 21:9, etc.)
    };
    let base_margin = (ref_width as f64 * safe_ratio).round() as u32;
    let outline_inset = if outline_size.is_finite() && outline_size > 0.0 {
        outline_size.ceil() as u32
    } else {
        0
    };
    let extra_inset = if bg_box {
        box_padding
    } else {
        outline_inset.saturating_sub(base_margin)
    };
    let max_margin = ((ref_width as f64) * 0.16).round() as u32;
    base_margin.saturating_add(extra_inset).min(max_margin)
}

/// Builds the `force_style` ASS override string for FFmpeg's `subtitles` filter
/// at 288p reference coordinates, keeping `Outline`, `BorderStyle`, `MarginL/R`,
/// and `MarginV` aligned with the frontend layout and Canvas preview.
pub fn build_hardsub_force_style(
    settings: &HardsubSettings,
    ref_width: u32,
    aspect: f64,
    font_render_scale: f64,
) -> String {
    let raw_safe_font = settings
        .font_name
        .chars()
        .filter(|&c| !matches!(c, ',' | '\'' | '"' | ':' | '\\' | '=' | ';' | '\n' | '\r' | '{' | '}' | '%' | '[' | ']'))
        .collect::<String>()
        .trim()
        .to_string();
    let safe_font_name = if raw_safe_font.is_empty() {
        "Sans".to_string()
    } else if raw_safe_font.eq_ignore_ascii_case("Inter") {
        "Inter 24pt".to_string()
    } else {
        raw_safe_font
    };

    let safe_scale = if font_render_scale.is_finite() && font_render_scale > 0.0 {
        font_render_scale
    } else {
        1.0
    };
    let compensated_font_size = ((settings.font_size as f64) / safe_scale).round() as u32;

    let ass_primary_color = hex_to_ass_color(&settings.primary_color, 0); // 00 = fully opaque
    let ass_outline_color = hex_to_ass_color(&settings.outline_color, 0);
    let ass_bg_color = hex_to_ass_color(&settings.bg_box_color, opacity_percent_to_ass_alpha(settings.bg_box_opacity));

    let border_style = if settings.bg_box {
        3 // Opaque box style
    } else {
        1 // Outline + shadow style
    };

    // In libass BorderStyle=3 (opaque box), OutlineColour controls the box fill color
    // and Outline controls the box padding around text glyphs.
    let box_padding = ((settings.font_size as f64 * 0.35).round() as u32).clamp(3, 12);
    let logical_outline_size = resolve_logical_outline_size(settings.outline_size, settings.font_size as f64);
    let formatted_outline_size = ((logical_outline_size * 100.0).round()) / 100.0;
    let (effective_outline_color, effective_outline_size) = if settings.bg_box {
        (ass_bg_color.clone(), box_padding as f64)
    } else {
        (ass_outline_color.clone(), formatted_outline_size)
    };

    let margin_lr = compute_orientation_safe_margin_lr(
        ref_width,
        aspect,
        settings.bg_box,
        box_padding,
        logical_outline_size,
    );
    let effective_margin_v = if settings.bg_box {
        settings.position_y.saturating_add(box_padding)
    } else {
        settings.position_y
    };

    format!(
        "FontName={},FontSize={},Bold={},Italic={},PrimaryColour={},OutlineColour={},BackColour={},BorderStyle={},Outline={},Shadow=0,Alignment={},MarginV={},MarginL={},MarginR={}",
        safe_font_name,
        compensated_font_size,
        if settings.bold { 1 } else { 0 },
        if settings.italic { 1 } else { 0 },
        ass_primary_color,
        effective_outline_color,
        ass_bg_color,
        border_style,
        effective_outline_size,
        settings.alignment,
        effective_margin_v,
        margin_lr,
        margin_lr
    )
}

/// Calculates the downscaling FFmpeg filter maintaining aspect ratio
pub fn get_resolution_scale_filter(scale_choice: &str, video_width: u32, video_height: u32) -> Option<String> {
    if scale_choice == "original" || scale_choice.is_empty() {
        return None;
    }

    let (target_w, target_h) = match scale_choice {
        "4k" => (3840, 2160),
        "2k" => (2560, 1440),
        "1080p" => (1920, 1080),
        "720p" => (1280, 720),
        "480p" => (854, 480),
        _ => return None,
    };

    let is_portrait = video_height > video_width;
    let (max_w, max_h) = if is_portrait {
        (target_h, target_w)
    } else {
        (target_w, target_h)
    };

    // If source is already smaller or equal, do not upscale
    if video_width <= max_w && video_height <= max_h {
        return None;
    }

    // Pick the limiting axis so both output dimensions fit within (max_w, max_h),
    // handling non-16:9 ratios (4:3, 16:10, 1:1, 4:5) as accurately as 16:9 / 9:16.
    let vw = u64::from(video_width);
    let vh = u64::from(video_height);
    let mw = u64::from(max_w);
    let mh = u64::from(max_h);
    let width_bound = if is_portrait {
        vw * mh > vh * mw
    } else {
        vw * mh >= vh * mw
    };

    if width_bound {
        Some(format!("scale={}:-2:flags=bicubic", max_w))
    } else {
        Some(format!("scale=-2:{}:flags=bicubic", max_h))
    }
}

/// Unified Single Source of Truth for Recommended Quality Preset Values across all HW & Codec permutations.
/// Returns exact integer quality parameter (CRF, CQ, Global Quality, QP, q:v %, or ProRes profile).
pub fn get_preset_quality_value(hw: &str, codec: &str, preset: &str) -> i32 {
    match (hw, codec) {
        ("videotoolbox", "prores") => match preset {
            "draft" => 1, // LT
            "high" => 3,  // HQ
            "lossless" => 4, // 4444
            _ => 2,       // Standard
        },
        ("videotoolbox", _) => match preset {
            "draft" => 50,
            "high" => 78,
            "lossless" => 90,
            _ => 65,
        },
        ("nvenc", "av1") | ("qsv", "av1") | ("vaapi", "av1") => match preset {
            "draft" => 32,
            "high" => 20,
            "lossless" => 16,
            _ => 26,
        },
        ("nvenc", _) | ("qsv", _) | ("vaapi", _) => match preset {
            "draft" => 28,
            "high" => 18,
            "lossless" => 14,
            _ => 22,
        },
        (_, "prores") => match preset {
            "draft" => 1, // LT
            "high" => 3,  // HQ
            "lossless" => 4, // 4444
            _ => 2,       // Standard
        },
        (_, "av1") => match preset {
            "draft" => 34,
            "high" => 22,
            "lossless" => 18,
            _ => 28,
        },
        (_, "vp9") => match preset {
            "draft" => 36,
            "high" => 24,
            "lossless" => 18,
            _ => 30,
        },
        (_, "h265") => match preset {
            "draft" => 29,
            "high" => 20,
            "lossless" => 16,
            _ => 24,
        },
        _ => match preset { // libx264 & default fallback
            "draft" => 28,
            "high" => 18,
            "lossless" => 14,
            _ => 22,
        },
    }
}

fn uses_vaapi_encoder(hw: &str, codec: &str) -> bool {
    matches!((hw, codec), ("vaapi", "h264") | ("vaapi", "h265") | ("vaapi", "av1"))
}

/// Builds dynamic video encoder and quality/speed arguments based on codec, hardware accelerator, and quality mode
pub fn build_video_encoder_flags(settings: &HardsubSettings) -> Vec<String> {
    let mut args = Vec::new();
    let is_custom = settings.video_quality_mode == "custom" || settings.video_quality_preset == "custom";
    let speed = settings.video_preset_speed.as_str();
    let hw = settings.hw_accel.as_str();
    let codec = settings.video_codec.as_str();

    match (hw, codec) {
        ("qsv", "h264") | ("qsv", "h265") | ("qsv", "av1") => {
            let codec_name = match codec {
                "h265" => "hevc_qsv",
                "av1" => "av1_qsv",
                _ => "h264_qsv",
            };
            let qsv_preset = match speed {
                "fast" => "faster",
                "slow" => "slow",
                _ => "medium",
            };
            let gq = if is_custom {
                settings.video_quality_value.clamp(1, 51) as i32
            } else {
                get_preset_quality_value(hw, codec, &settings.video_quality_preset)
            };
            args.push("-c:v".to_string());
            args.push(codec_name.to_string());
            args.push("-preset".to_string());
            args.push(qsv_preset.to_string());
            args.push("-global_quality".to_string());
            args.push(gq.to_string());
        }
        ("nvenc", "h264") | ("nvenc", "h265") | ("nvenc", "av1") => {
            let codec_name = match codec {
                "h265" => "hevc_nvenc",
                "av1" => "av1_nvenc",
                _ => "h264_nvenc",
            };
            let nvenc_preset = match speed {
                "fast" => "p2",
                "slow" => "p6",
                _ => "p4",
            };
            let cq = if is_custom {
                settings.video_quality_value.clamp(1, 51) as i32
            } else {
                get_preset_quality_value(hw, codec, &settings.video_quality_preset)
            };
            args.push("-c:v".to_string());
            args.push(codec_name.to_string());
            args.push("-preset".to_string());
            args.push(nvenc_preset.to_string());
            args.push("-cq".to_string());
            args.push(cq.to_string());
        }
        ("vaapi", "h264") | ("vaapi", "h265") | ("vaapi", "av1") => {
            let codec_name = match codec {
                "h265" => "hevc_vaapi",
                "av1" => "av1_vaapi",
                _ => "h264_vaapi",
            };
            let qp = if is_custom {
                settings.video_quality_value.clamp(1, 51) as i32
            } else {
                get_preset_quality_value(hw, codec, &settings.video_quality_preset)
            };
            args.push("-c:v".to_string());
            args.push(codec_name.to_string());
            args.push("-qp".to_string());
            args.push(qp.to_string());
        }
        ("videotoolbox", "h264") | ("videotoolbox", "h265") => {
            let codec_name = match codec {
                "h265" => "hevc_videotoolbox",
                _ => "h264_videotoolbox",
            };
            let qv = if is_custom {
                settings.video_quality_value.clamp(1, 100) as i32
            } else {
                get_preset_quality_value(hw, codec, &settings.video_quality_preset)
            };
            args.push("-c:v".to_string());
            args.push(codec_name.to_string());
            args.push("-q:v".to_string());
            args.push(qv.to_string());
        }
        ("videotoolbox", "prores") => {
            let profile = if is_custom {
                settings.video_quality_value.clamp(0, 5) as i32
            } else {
                get_preset_quality_value(hw, codec, &settings.video_quality_preset)
            };
            args.push("-c:v".to_string());
            args.push("prores_videotoolbox".to_string());
            args.push("-profile:v".to_string());
            args.push(profile.to_string());
        }
        // CPU Encoders & Generic fallback
        _ => {
            match codec {
                "h265" => {
                    let crf = if is_custom {
                        settings.video_quality_value.clamp(0, 51) as i32
                    } else {
                        get_preset_quality_value(hw, codec, &settings.video_quality_preset)
                    };
                    let cpu_preset = match speed {
                        "fast" => "fast",
                        "slow" => "slow",
                        _ => "medium",
                    };
                    args.push("-c:v".to_string());
                    args.push("libx265".to_string());
                    args.push("-crf".to_string());
                    args.push(crf.to_string());
                    args.push("-preset".to_string());
                    args.push(cpu_preset.to_string());
                }
                "av1" => {
                    let crf = if is_custom {
                        settings.video_quality_value.clamp(0, 63) as i32
                    } else {
                        get_preset_quality_value(hw, codec, &settings.video_quality_preset)
                    };
                    let svt_preset = match speed {
                        "fast" => "8",
                        "slow" => "4",
                        _ => "6",
                    };
                    args.push("-c:v".to_string());
                    args.push("libsvtav1".to_string());
                    args.push("-crf".to_string());
                    args.push(crf.to_string());
                    args.push("-preset".to_string());
                    args.push(svt_preset.to_string());
                }
                "vp9" => {
                    let crf = if is_custom {
                        settings.video_quality_value.clamp(0, 63) as i32
                    } else {
                        get_preset_quality_value(hw, codec, &settings.video_quality_preset)
                    };
                    args.push("-c:v".to_string());
                    args.push("libvpx-vp9".to_string());
                    args.push("-crf".to_string());
                    args.push(crf.to_string());
                    args.push("-b:v".to_string());
                    args.push("0".to_string());
                    match speed {
                        "fast" => {
                            args.push("-deadline".to_string());
                            args.push("realtime".to_string());
                            args.push("-cpu-used".to_string());
                            args.push("4".to_string());
                        }
                        "slow" => {
                            args.push("-deadline".to_string());
                            args.push("good".to_string());
                            args.push("-cpu-used".to_string());
                            args.push("0".to_string());
                        }
                        _ => {
                            args.push("-deadline".to_string());
                            args.push("good".to_string());
                            args.push("-cpu-used".to_string());
                            args.push("2".to_string());
                        }
                    }
                }
                "prores" => {
                    let profile = if is_custom {
                        settings.video_quality_value.clamp(0, 5) as i32
                    } else {
                        get_preset_quality_value(hw, codec, &settings.video_quality_preset)
                    };
                    args.push("-c:v".to_string());
                    args.push("prores_ks".to_string());
                    args.push("-profile:v".to_string());
                    args.push(profile.to_string());
                }
                _ => { // Default H.264 (libx264)
                    let crf = if is_custom {
                        settings.video_quality_value.clamp(0, 51) as i32
                    } else {
                        get_preset_quality_value(hw, codec, &settings.video_quality_preset)
                    };
                    let cpu_preset = match speed {
                        "fast" => "faster",
                        "slow" => "slow",
                        _ => "medium",
                    };
                    args.push("-c:v".to_string());
                    args.push("libx264".to_string());
                    args.push("-crf".to_string());
                    args.push(crf.to_string());
                    args.push("-preset".to_string());
                    args.push(cpu_preset.to_string());
                }
            }
        }
    }
    args
}

/// Builds audio encoder arguments
pub fn build_audio_encoder_flags(settings: &HardsubSettings) -> Vec<String> {
    let mut args = Vec::new();
    let codec = if settings.audio_codec.is_empty() {
        "copy"
    } else {
        settings.audio_codec.as_str()
    };

    let bitrate = if settings.audio_bitrate.is_empty() {
        "192k"
    } else {
        settings.audio_bitrate.as_str()
    };

    match codec {
        "mute" => {
            args.push("-an".to_string());
        }
        "aac" => {
            args.push("-c:a".to_string());
            args.push("aac".to_string());
            args.push("-b:a".to_string());
            args.push(bitrate.to_string());
        }
        "opus" => {
            args.push("-c:a".to_string());
            args.push("libopus".to_string());
            args.push("-b:a".to_string());
            args.push(bitrate.to_string());
        }
        "mp3" => {
            args.push("-c:a".to_string());
            args.push("libmp3lame".to_string());
            args.push("-b:a".to_string());
            args.push(bitrate.to_string());
        }
        _ => { // "copy"
            args.push("-c:a".to_string());
            args.push("copy".to_string());
        }
    }
    args
}

/// Stream and geometry metadata required for hardsub encoding
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct HardsubStreamInfo {
    pub video_stream_index: u32,
    pub audio_stream_index: Option<u32>,
    pub normalized_rotation: u32,
    /// True when rotation came solely from legacy metadata tags (`rotate`/`ROTATE`)
    /// rather than `Display Matrix` side data (which FFmpeg autorotates automatically).
    pub rotation_from_tag: bool,
    /// Effective video display width after applying rotation normalization
    pub video_width: u32,
    /// Effective video display height after applying rotation normalization
    pub video_height: u32,
}

/// Builds the complete FFmpeg argument list for a hardsub task.
pub fn build_hardsub_ffmpeg_args(
    settings: &HardsubSettings,
    stream_info: &HardsubStreamInfo,
    sub_filter: &str,
    vaapi_device: Option<&str>,
) -> Vec<String> {
    let mut ffmpeg_args: Vec<String> = Vec::new();

    // Pass global non-interactive flags and machine-readable progress on stdout
    ffmpeg_args.push("-nostdin".to_string());
    ffmpeg_args.push("-progress".to_string());
    ffmpeg_args.push("pipe:1".to_string());

    let use_vaapi_hw = uses_vaapi_encoder(&settings.hw_accel, &settings.video_codec);

    // 1. Hardware acceleration flags before -i
    if use_vaapi_hw {
        if let Some(dev) = vaapi_device {
            ffmpeg_args.push("-vaapi_device".to_string());
            ffmpeg_args.push(dev.to_string());
        }
    }

    // Let FFmpeg autorotate natively before applying the video filtergraph so
    // Display Matrix side-data and rotation tags are oriented accurately and
    // cleared from output streams without double-rotation.
    ffmpeg_args.push("-y".to_string());
    ffmpeg_args.push("-i".to_string());
    ffmpeg_args.push(settings.video_path.clone());

    ffmpeg_args.push("-map".to_string());
    ffmpeg_args.push(format!("0:{}", stream_info.video_stream_index));
    if settings.audio_codec != "mute" {
        if let Some(audio_idx) = stream_info.audio_stream_index {
            ffmpeg_args.push("-map".to_string());
            ffmpeg_args.push(format!("0:{}", audio_idx));
        }
    }

    // 2. Video Filter
    let mut vf_filters = Vec::new();
    // FFmpeg autorotate handles Display Matrix side data natively, but ignores legacy
    // metadata-only `rotate`/`ROTATE` tags — transpose those explicitly first.
    if stream_info.rotation_from_tag {
        match stream_info.normalized_rotation {
            90 => vf_filters.push("transpose=1".to_string()),
            180 => vf_filters.push("transpose=1,transpose=1".to_string()),
            270 => vf_filters.push("transpose=2".to_string()),
            _ => {}
        }
    }
    vf_filters.push(sub_filter.to_string());

    // Optional Resolution Downscaling Filter
    if let Some(scale_filter) = get_resolution_scale_filter(&settings.resolution_scale, stream_info.video_width, stream_info.video_height) {
        vf_filters.push(scale_filter);
    }

    // If using VA-API hardware encoder, upload processed frames to VAAPI GPU surface
    if use_vaapi_hw {
        vf_filters.push("format=nv12,hwupload".to_string());
    }

    let vf_arg = vf_filters.join(",");

    ffmpeg_args.push("-vf".to_string());
    ffmpeg_args.push(vf_arg);

    // Clear legacy rotate tags on rotated sources (e.g. Matroska ROTATE tags)
    // so downstream players do not re-apply rotation after encoding.
    if stream_info.normalized_rotation != 0 {
        ffmpeg_args.push("-metadata:s:v:0".to_string());
        ffmpeg_args.push("rotate=0".to_string());
    }

    // 3. Video Encoder Selection & Quality Parameters
    let video_encoder_flags = build_video_encoder_flags(settings);
    ffmpeg_args.extend(video_encoder_flags);

    // 4. Audio Codec & Bitrate Selection
    let audio_encoder_flags = build_audio_encoder_flags(settings);
    ffmpeg_args.extend(audio_encoder_flags);

    // 5. Output file
    ffmpeg_args.push(settings.output_path.clone());

    ffmpeg_args
}

#[derive(serde::Serialize, serde::Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HardsubErrorPayload {
    pub error_type: String, // "hw_unsupported" | "disk_full" | "permission_denied" | "corrupt_input" | "subtitle_filter" | "out_of_memory" | "signal" | "generic"
    pub codec: Option<String>,
    pub hw_accel: Option<String>,
    pub exit_code: Option<i32>,
}

/// Classifies FFmpeg failures into structured categories for localized UI messaging
pub fn classify_ffmpeg_error(
    exit_code: Option<i32>,
    stderr_tail: &[String],
    settings: &HardsubSettings,
) -> HardsubErrorPayload {
    let combined_stderr = stderr_tail.join(" ").to_lowercase();

    // 1. Hardware acceleration unsupported
    let is_hw_unsupported = settings.hw_accel != "cpu" && (
        exit_code == Some(218) // -38 ENOSYS (Function not implemented) on Linux (e.g. av1_qsv / av1_vaapi)
        || combined_stderr.contains("not supported by the qsv runtime")
        || combined_stderr.contains("no usable encoding entrypoint")
        || combined_stderr.contains("error while opening encoder")
        || combined_stderr.contains("could not open encoder")
        || combined_stderr.contains("device creation failed")
        || combined_stderr.contains("failed to create vaapi device")
        || combined_stderr.contains("unknown encoder")
        || combined_stderr.contains("cannot open encoder")
        || combined_stderr.contains("selected ratecontrol mode is unsupported")
        || (combined_stderr.contains("unsupported") && combined_stderr.contains("encoder"))
        || (combined_stderr.contains("function not implemented") && settings.hw_accel != "cpu")
        || (combined_stderr.contains("failed to initialize") && settings.hw_accel != "cpu")
        || combined_stderr.contains("driver does not support")
        || combined_stderr.contains("no va display found")
    );

    if is_hw_unsupported {
        return HardsubErrorPayload {
            error_type: "hw_unsupported".to_string(),
            codec: Some(settings.video_codec.clone()),
            hw_accel: Some(settings.hw_accel.clone()),
            exit_code,
        };
    }

    // 2. Out of disk space
    if combined_stderr.contains("no space left on device")
        || combined_stderr.contains("disk full")
        || combined_stderr.contains("not enough space")
    {
        return HardsubErrorPayload {
            error_type: "disk_full".to_string(),
            codec: None,
            hw_accel: None,
            exit_code,
        };
    }

    // 3. Permission denied
    if combined_stderr.contains("permission denied")
        || combined_stderr.contains("access is denied")
        || combined_stderr.contains("operation not permitted")
    {
        return HardsubErrorPayload {
            error_type: "permission_denied".to_string(),
            codec: None,
            hw_accel: None,
            exit_code,
        };
    }

    // 4. Corrupt or invalid input video
    if combined_stderr.contains("invalid data found when processing input")
        || combined_stderr.contains("moov atom not found")
        || combined_stderr.contains("ebml header parsing failed")
        || combined_stderr.contains("could not find codec parameters")
        || combined_stderr.contains("error while decoding stream")
    {
        return HardsubErrorPayload {
            error_type: "corrupt_input".to_string(),
            codec: None,
            hw_accel: None,
            exit_code,
        };
    }

    // 5. Subtitle filter / Font rendering error
    if combined_stderr.contains("fontconfig error")
        || combined_stderr.contains("could not initialize libass")
        || combined_stderr.contains("cannot load default config file")
        || combined_stderr.contains("error initializing filter 'subtitles'")
        || combined_stderr.contains("error initializing filter 'ass'")
        || combined_stderr.contains("no fonts found")
    {
        return HardsubErrorPayload {
            error_type: "subtitle_filter".to_string(),
            codec: None,
            hw_accel: None,
            exit_code,
        };
    }

    // 6. Out of memory
    if combined_stderr.contains("cannot allocate memory")
        || combined_stderr.contains("out of memory")
        || exit_code == Some(137)
    {
        return HardsubErrorPayload {
            error_type: "out_of_memory".to_string(),
            codec: None,
            hw_accel: None,
            exit_code,
        };
    }

    // 7. Terminated by signal (exit_code is None)
    if exit_code.is_none() {
        return HardsubErrorPayload {
            error_type: "signal".to_string(),
            codec: None,
            hw_accel: None,
            exit_code: None,
        };
    }

    // 8. Generic FFmpeg failure
    HardsubErrorPayload {
        error_type: "generic".to_string(),
        codec: None,
        hw_accel: None,
        exit_code,
    }
}

/// Formats a classified JSON error payload from the FFmpeg stderr tail and process status
pub fn format_ffmpeg_error(
    exit_code: Option<i32>,
    stderr_tail: &[String],
    settings: &HardsubSettings,
) -> String {
    let payload = classify_ffmpeg_error(exit_code, stderr_tail, settings);
    serde_json::to_string(&payload).unwrap_or_else(|_| {
        format!(
            "{{\"errorType\":\"generic\",\"exitCode\":{}}}",
            exit_code.map(|c| c.to_string()).unwrap_or_else(|| "null".to_string())
        )
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    #[test]
    fn test_escape_ffmpeg_filter_path() {
        // Windows standard path
        assert_eq!(
            escape_ffmpeg_filter_path(r"C:\Users\ahmad\Desktop\vid.srt"),
            "C\\:/Users/ahmad/Desktop/vid.srt"
        );
        // Windows verbatim UNC path (\\?\)
        assert_eq!(
            escape_ffmpeg_filter_path(r"\\?\C:\Users\ahmad\AppData\Local\WhisperDesktop\resources\fonts"),
            "C\\:/Users/ahmad/AppData/Local/WhisperDesktop/resources/fonts"
        );
        // Windows verbatim network share path (\\?\UNC\)
        assert_eq!(
            escape_ffmpeg_filter_path(r"\\?\UNC\192.168.1.10\share\sub.srt"),
            "//192.168.1.10/share/sub.srt"
        );
        // Path with special characters
        assert_eq!(
            escape_ffmpeg_filter_path(r"C:\My [Videos] & Movies, Part 1\sub's.srt"),
            r"C\:/My \[Videos\] & Movies\, Part 1/sub'\\\''s.srt"
        );
    }

    #[test]
    fn test_parse_ffmpeg_progress_time() {
        assert_eq!(parse_ffmpeg_progress_time("out_time_us", "400000"), Some(0.4));
        assert_eq!(parse_ffmpeg_progress_time("out_time_us", "1520000"), Some(1.52));
        assert_eq!(parse_ffmpeg_progress_time("out_time_us", "-1500000"), None);
        assert_eq!(parse_ffmpeg_progress_time("out_time_ms", "400000"), None);
        assert_eq!(parse_ffmpeg_progress_time("out_time", "00:01:02.500"), Some(62.5));
        assert_eq!(parse_ffmpeg_progress_time("out_time", "-00:00:01.500"), None);
        assert_eq!(parse_ffmpeg_progress_time("out_time_us", "N/A"), None);
    }

    #[test]
    fn converts_opacity_to_ass_transparency() {
        assert_eq!(opacity_percent_to_ass_alpha(0), 255);
        assert_eq!(opacity_percent_to_ass_alpha(50), 127);
        assert_eq!(opacity_percent_to_ass_alpha(100), 0);
        assert_eq!(opacity_percent_to_ass_alpha(255), 0);
    }

    #[test]
    fn reads_vazirmatn_metrics_and_scale() {
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("resources/fonts/Vazirmatn.ttf");
        let (upem, ascent, descent) = read_font_metrics(&path).expect("bundled Vazirmatn should parse");
        assert_eq!(upem, 2048);
        assert_eq!(ascent, 2200);
        assert_eq!(descent, 1300);
    }

    #[test]
    fn reads_new_bundled_fonts_metrics() {
        let fonts_dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("resources/fonts");
        let full_families = ["Inter", "JetBrainsMono", "Lora", "Montserrat", "Roboto"];
        let bold_only_families = ["Outfit", "Sahel", "Samim", "Shabnam", "Vazirmatn"];

        let assert_family_metrics = |base: &str, suffixes: &[&str]| {
            let mut baseline: Option<(u16, u32)> = None;
            for suffix in suffixes {
                let file_name = format!("{}{}.ttf", base, suffix);
                let path = fonts_dir.join(&file_name);
                assert!(path.exists(), "font file {} must exist in resources/fonts", file_name);
                let (upem, ascent, descent) =
                    read_font_metrics(&path).unwrap_or_else(|| panic!("bundled {} should parse", file_name));
                assert!(upem > 0, "upem must be positive for {}", file_name);
                let total_height = ascent + descent;
                assert!(total_height > 0, "total height must be positive for {}", file_name);
                match baseline {
                    None => baseline = Some((upem, total_height)),
                    Some((exp_upem, exp_height)) => {
                        assert_eq!(upem, exp_upem, "upem mismatch for {}", file_name);
                        assert_eq!(
                            total_height, exp_height,
                            "cell height mismatch for {} (breaks Canvas/libass scale parity)",
                            file_name
                        );
                    }
                }
            }
        };

        for family in full_families {
            assert_family_metrics(family, &["", "-Bold", "-Italic", "-BoldItalic"]);
        }
        for family in bold_only_families {
            assert_family_metrics(family, &["", "-Bold"]);
        }
    }

    #[test]
    fn parse_font_metrics_handles_large_win_metrics_without_u16_overflow() {
        // Construct a minimal valid SFNT table with head (upem=1000) and OS/2 (winAscent=40000, winDescent=30000).
        // Previously `win_ascent + win_descent` overflowed u16 when their sum reached 65536 or wrapped in release.
        let mut font = Vec::new();
        // SFNT offset table: sfntVersion = 0x00010000, numTables = 2
        font.extend_from_slice(&0x0001_0000u32.to_be_bytes());
        font.extend_from_slice(&2u16.to_be_bytes());
        font.extend_from_slice(&[0u8; 6]); // searchRange, entrySelector, rangeShift

        let head_offset: u32 = 12 + 2 * 16; // 44
        let head_len: u32 = 20;
        let os2_offset: u32 = head_offset + head_len; // 64
        let os2_len: u32 = 78;

        // Table directory: "head"
        font.extend_from_slice(b"head");
        font.extend_from_slice(&0u32.to_be_bytes());
        font.extend_from_slice(&head_offset.to_be_bytes());
        font.extend_from_slice(&head_len.to_be_bytes());

        // Table directory: "OS/2"
        font.extend_from_slice(b"OS/2");
        font.extend_from_slice(&0u32.to_be_bytes());
        font.extend_from_slice(&os2_offset.to_be_bytes());
        font.extend_from_slice(&os2_len.to_be_bytes());

        // "head" table payload (upem @ +18)
        let mut head = vec![0u8; head_len as usize];
        head[18..20].copy_from_slice(&1000u16.to_be_bytes());
        font.extend_from_slice(&head);

        // "OS/2" table payload (winAscent=40000 @ +74, winDescent=30000 @ +76 -> sum=70000)
        let mut os2 = vec![0u8; os2_len as usize];
        os2[74..76].copy_from_slice(&40_000u16.to_be_bytes());
        os2[76..78].copy_from_slice(&30_000u16.to_be_bytes());
        font.extend_from_slice(&os2);

        let parsed = parse_font_metrics_bytes(&font);
        assert_eq!(parsed, Some((1000, 40_000, 30_000)));
    }

    #[test]
    fn parse_font_metrics_reads_ttc_tables_using_file_relative_offsets() {
        // TTC header: "ttcf" + version 1.0 (0x00010000) + numFonts=1 + offsetTable[0]=16
        let mut ttc = Vec::new();
        ttc.extend_from_slice(b"ttcf");
        ttc.extend_from_slice(&0x0001_0000u32.to_be_bytes());
        ttc.extend_from_slice(&1u32.to_be_bytes());
        let sfnt_offset: u32 = 16;
        ttc.extend_from_slice(&sfnt_offset.to_be_bytes());

        // SFNT offset table starts at byte 16: sfntVersion + numTables=2
        ttc.extend_from_slice(&0x0001_0000u32.to_be_bytes());
        ttc.extend_from_slice(&2u16.to_be_bytes());
        ttc.extend_from_slice(&[0u8; 6]);

        // Table offsets are measured from byte 0 of the TTC file
        let head_offset: u32 = sfnt_offset + 12 + 2 * 16; // 60
        let head_len: u32 = 20;
        let os2_offset: u32 = head_offset + head_len; // 80
        let os2_len: u32 = 78;

        ttc.extend_from_slice(b"head");
        ttc.extend_from_slice(&0u32.to_be_bytes());
        ttc.extend_from_slice(&head_offset.to_be_bytes());
        ttc.extend_from_slice(&head_len.to_be_bytes());

        ttc.extend_from_slice(b"OS/2");
        ttc.extend_from_slice(&0u32.to_be_bytes());
        ttc.extend_from_slice(&os2_offset.to_be_bytes());
        ttc.extend_from_slice(&os2_len.to_be_bytes());

        let mut head = vec![0u8; head_len as usize];
        head[18..20].copy_from_slice(&1000u16.to_be_bytes());
        ttc.extend_from_slice(&head);

        let mut os2 = vec![0u8; os2_len as usize];
        os2[74..76].copy_from_slice(&900u16.to_be_bytes());
        os2[76..78].copy_from_slice(&300u16.to_be_bytes());
        ttc.extend_from_slice(&os2);

        assert_eq!(parse_font_metrics_bytes(&ttc), Some((1000, 900, 300)));
    }

    #[tokio::test]
    async fn terminate_hardsub_session_sets_cancel_flag_and_waits_for_completion() {
        let idle_session = Arc::new(std::sync::Mutex::new(crate::HardsubSession {
            child_pid: None,
            is_running: false,
            cancel_requested: false,
        }));
        terminate_hardsub_session(None, None, &idle_session, true)
            .await
            .expect("idle session termination should succeed");
        assert!(!idle_session.lock().unwrap().cancel_requested);

        let active_session = Arc::new(std::sync::Mutex::new(crate::HardsubSession {
            child_pid: None,
            is_running: true,
            cancel_requested: false,
        }));
        let active_clone = active_session.clone();
        tokio::spawn(async move {
            tokio::time::sleep(std::time::Duration::from_millis(60)).await;
            let mut lock = active_clone.lock().unwrap();
            lock.is_running = false;
        });

        terminate_hardsub_session(None, None, &active_session, true)
            .await
            .expect("active session without pid should settle cleanly");
        let lock = active_session.lock().unwrap();
        assert!(lock.cancel_requested);
        assert!(!lock.is_running);
    }

    #[test]
    fn cleanup_hardsub_temp_ass_only_removes_temp_ass_files() {
        let nonce = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        let temp_dir = std::env::temp_dir().join(format!("whisper_hardsub_cleanup_test_{}", nonce));
        std::fs::create_dir_all(&temp_dir).unwrap();

        let temp_ass = temp_dir.join("clip.temp.ass");
        let regular_srt = temp_dir.join("clip.srt");
        std::fs::write(&temp_ass, "[Script Info]\n").unwrap();
        std::fs::write(&regular_srt, "1\n00:00:00,000 --> 00:00:01,000\nHi\n").unwrap();

        assert!(cleanup_hardsub_temp_ass(regular_srt.to_string_lossy().to_string()).is_err());
        assert!(regular_srt.exists());

        cleanup_hardsub_temp_ass(temp_ass.to_string_lossy().to_string())
            .expect("temp.ass cleanup should succeed");
        assert!(!temp_ass.exists());

        cleanup_hardsub_temp_ass(temp_ass.to_string_lossy().to_string())
            .expect("missing temp.ass cleanup should be idempotent");

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn hex_to_ass_color_conversion() {
        assert_eq!(hex_to_ass_color("#FF0000", 0), "&H000000FF&");
        assert_eq!(hex_to_ass_color("#0000FF", 0), "&H00FF0000&");
        assert_eq!(hex_to_ass_color("#FFFFFF", 128), "&H80FFFFFF&");
    }

    #[test]
    fn test_resolution_scale_filter() {
        // Landscape video 4K downscale to 1080p
        let filter = get_resolution_scale_filter("1080p", 3840, 2160);
        assert_eq!(filter, Some("scale=1920:-2:flags=bicubic".to_string()));

        // Already 1080p -> should return None
        let filter_same = get_resolution_scale_filter("1080p", 1920, 1080);
        assert_eq!(filter_same, None);

        // Portrait 1080x1920 downscale to 720p
        let filter_portrait = get_resolution_scale_filter("720p", 1080, 1920);
        assert_eq!(filter_portrait, Some("scale=-2:1280:flags=bicubic".to_string()));

        // Non-16:9 aspect ratios pick the limiting axis so both width and height fit target bounds
        // 16:10 (1920x1200) -> 1080p (1920x1080): height-bound (scales to 1728x1080)
        assert_eq!(
            get_resolution_scale_filter("1080p", 1920, 1200),
            Some("scale=-2:1080:flags=bicubic".to_string())
        );
        // 4:3 (1440x1080) -> 720p (1280x720): height-bound (scales to 960x720)
        assert_eq!(
            get_resolution_scale_filter("720p", 1440, 1080),
            Some("scale=-2:720:flags=bicubic".to_string())
        );
        // 1:1 (1440x1440) -> 1080p (1920x1080): height-bound (scales to 1080x1080)
        assert_eq!(
            get_resolution_scale_filter("1080p", 1440, 1440),
            Some("scale=-2:1080:flags=bicubic".to_string())
        );
        // 4:5 portrait (1080x1350) -> 720p (720x1280): width-bound (scales to 720x900)
        assert_eq!(
            get_resolution_scale_filter("720p", 1080, 1350),
            Some("scale=720:-2:flags=bicubic".to_string())
        );

        // Upscale guard: source 1280x720 target 4k -> None (no upscaling)
        assert_eq!(get_resolution_scale_filter("4k", 1280, 720), None);
    }

    #[test]
    fn test_preset_quality_matrix_values() {
        assert_eq!(get_preset_quality_value("cpu", "h264", "draft"), 28);
        assert_eq!(get_preset_quality_value("cpu", "h264", "balanced"), 22);
        assert_eq!(get_preset_quality_value("cpu", "h264", "high"), 18);
        assert_eq!(get_preset_quality_value("cpu", "h264", "lossless"), 14);

        assert_eq!(get_preset_quality_value("cpu", "h265", "draft"), 29);
        assert_eq!(get_preset_quality_value("cpu", "h265", "balanced"), 24);
        assert_eq!(get_preset_quality_value("cpu", "h265", "high"), 20);
        assert_eq!(get_preset_quality_value("cpu", "h265", "lossless"), 16);

        assert_eq!(get_preset_quality_value("cpu", "av1", "draft"), 34);
        assert_eq!(get_preset_quality_value("cpu", "av1", "balanced"), 28);
        assert_eq!(get_preset_quality_value("cpu", "av1", "high"), 22);
        assert_eq!(get_preset_quality_value("cpu", "av1", "lossless"), 18);

        assert_eq!(get_preset_quality_value("nvenc", "h264", "balanced"), 22);
        assert_eq!(get_preset_quality_value("nvenc", "av1", "balanced"), 26);
        assert_eq!(get_preset_quality_value("qsv", "h264", "balanced"), 22);
        assert_eq!(get_preset_quality_value("vaapi", "h264", "balanced"), 22);

        assert_eq!(get_preset_quality_value("videotoolbox", "h264", "balanced"), 65);
        assert_eq!(get_preset_quality_value("videotoolbox", "h264", "high"), 78);
        assert_eq!(get_preset_quality_value("videotoolbox", "prores", "high"), 3);
        assert_eq!(get_preset_quality_value("cpu", "prores", "balanced"), 2);
    }

    #[test]
    fn test_video_encoder_flags_cpu_h264() {
        let mut settings = HardsubSettings {
            video_path: "test.mp4".to_string(),
            subtitle_path: "test.ass".to_string(),
            output_path: "out.mp4".to_string(),
            output_format: "mp4".to_string(),
            video_codec: "h264".to_string(),
            hw_accel: "cpu".to_string(),
            video_quality_mode: "preset".to_string(),
            video_quality_preset: "high".to_string(),
            video_quality_value: 18,
            video_preset_speed: "slow".to_string(),
            resolution_scale: "original".to_string(),
            font_name: "Vazirmatn".to_string(),
            font_size: 24,
            primary_color: "#FFFFFF".to_string(),
            outline_color: "#000000".to_string(),
            outline_size: 2.0,
            bg_box: false,
            bg_box_color: "#000000".to_string(),
            bg_box_opacity: 50,
            bg_box_radius: 0,
            position_y: 30,
            bold: true,
            italic: false,
            alignment: 2,
            audio_codec: "aac".to_string(),
            audio_bitrate: "256k".to_string(),
        };

        let flags = build_video_encoder_flags(&settings);
        assert_eq!(flags, vec!["-c:v", "libx264", "-crf", "18", "-preset", "slow"]);

        // Custom CRF mode
        settings.video_quality_mode = "custom".to_string();
        settings.video_quality_value = 16;
        let flags_custom = build_video_encoder_flags(&settings);
        assert_eq!(flags_custom, vec!["-c:v", "libx264", "-crf", "16", "-preset", "slow"]);
    }

    #[test]
    fn test_video_encoder_flags_nvenc() {
        let settings = HardsubSettings {
            video_path: "test.mp4".to_string(),
            subtitle_path: "test.ass".to_string(),
            output_path: "out.mp4".to_string(),
            output_format: "mp4".to_string(),
            video_codec: "h265".to_string(),
            hw_accel: "nvenc".to_string(),
            video_quality_mode: "custom".to_string(),
            video_quality_preset: "balanced".to_string(),
            video_quality_value: 21,
            video_preset_speed: "fast".to_string(),
            resolution_scale: "original".to_string(),
            font_name: "Vazirmatn".to_string(),
            font_size: 24,
            primary_color: "#FFFFFF".to_string(),
            outline_color: "#000000".to_string(),
            outline_size: 2.0,
            bg_box: false,
            bg_box_color: "#000000".to_string(),
            bg_box_opacity: 50,
            bg_box_radius: 0,
            position_y: 30,
            bold: true,
            italic: false,
            alignment: 2,
            audio_codec: "copy".to_string(),
            audio_bitrate: "192k".to_string(),
        };

        let flags = build_video_encoder_flags(&settings);
        assert_eq!(flags, vec!["-c:v", "hevc_nvenc", "-preset", "p2", "-cq", "21"]);
    }

    #[test]
    fn test_audio_encoder_flags() {
        let mut settings = HardsubSettings {
            video_path: "test.mp4".to_string(),
            subtitle_path: "test.ass".to_string(),
            output_path: "out.mp4".to_string(),
            output_format: "mp4".to_string(),
            video_codec: "h264".to_string(),
            hw_accel: "cpu".to_string(),
            video_quality_mode: "preset".to_string(),
            video_quality_preset: "balanced".to_string(),
            video_quality_value: 22,
            video_preset_speed: "medium".to_string(),
            resolution_scale: "original".to_string(),
            font_name: "Vazirmatn".to_string(),
            font_size: 24,
            primary_color: "#FFFFFF".to_string(),
            outline_color: "#000000".to_string(),
            outline_size: 2.0,
            bg_box: false,
            bg_box_color: "#000000".to_string(),
            bg_box_opacity: 50,
            bg_box_radius: 0,
            position_y: 30,
            bold: true,
            italic: false,
            alignment: 2,
            audio_codec: "opus".to_string(),
            audio_bitrate: "128k".to_string(),
        };

        assert_eq!(build_audio_encoder_flags(&settings), vec!["-c:a", "libopus", "-b:a", "128k"]);

        settings.audio_codec = "mute".to_string();
        assert_eq!(build_audio_encoder_flags(&settings), vec!["-an"]);

        settings.audio_codec = "copy".to_string();
        assert_eq!(build_audio_encoder_flags(&settings), vec!["-c:a", "copy"]);
    }

    #[test]
    fn test_classify_ffmpeg_error_all_categories() {
        let mut settings = HardsubSettings {
            video_path: "test.mp4".to_string(),
            subtitle_path: "test.ass".to_string(),
            output_path: "out.mp4".to_string(),
            output_format: "mp4".to_string(),
            video_codec: "av1".to_string(),
            hw_accel: "qsv".to_string(),
            video_quality_mode: "preset".to_string(),
            video_quality_preset: "balanced".to_string(),
            video_quality_value: 28,
            video_preset_speed: "medium".to_string(),
            resolution_scale: "original".to_string(),
            font_name: "Vazirmatn".to_string(),
            font_size: 24,
            primary_color: "#FFFFFF".to_string(),
            outline_color: "#000000".to_string(),
            outline_size: 2.0,
            bg_box: false,
            bg_box_color: "#000000".to_string(),
            bg_box_opacity: 50,
            bg_box_radius: 0,
            position_y: 30,
            bold: true,
            italic: false,
            alignment: 2,
            audio_codec: "aac".to_string(),
            audio_bitrate: "192k".to_string(),
        };

        // 1. Hardware unsupported (QSV AV1)
        let stderr_qsv = vec![
            "[av1_qsv @ 0x123] some encoding parameters are not supported by the QSV runtime.".to_string(),
            "[enc:av1_qsv @ 0x123] Error while opening encoder".to_string(),
        ];
        let p_hw = classify_ffmpeg_error(Some(218), &stderr_qsv, &settings);
        assert_eq!(p_hw.error_type, "hw_unsupported");
        assert_eq!(p_hw.codec.as_deref(), Some("av1"));
        assert_eq!(p_hw.hw_accel.as_deref(), Some("qsv"));

        let json_hw = format_ffmpeg_error(Some(218), &stderr_qsv, &settings);
        assert!(json_hw.contains("\"errorType\":\"hw_unsupported\""));

        // Switch to CPU for general errors
        settings.hw_accel = "cpu".to_string();
        settings.video_codec = "h264".to_string();

        // 2. Out of disk space
        let p_disk = classify_ffmpeg_error(Some(1), &["No space left on device".to_string()], &settings);
        assert_eq!(p_disk.error_type, "disk_full");

        // 3. Permission denied
        let p_perm = classify_ffmpeg_error(Some(1), &["Permission denied: output.mp4".to_string()], &settings);
        assert_eq!(p_perm.error_type, "permission_denied");

        // 4. Corrupt input
        let p_corrupt = classify_ffmpeg_error(Some(1), &["Invalid data found when processing input".to_string()], &settings);
        assert_eq!(p_corrupt.error_type, "corrupt_input");

        // 5. Subtitle filter / font error
        let p_sub = classify_ffmpeg_error(Some(1), &["Fontconfig error: Cannot load default config file".to_string()], &settings);
        assert_eq!(p_sub.error_type, "subtitle_filter");

        // 6. Out of memory
        let p_oom = classify_ffmpeg_error(Some(137), &["Cannot allocate memory".to_string()], &settings);
        assert_eq!(p_oom.error_type, "out_of_memory");

        // 7. Signal termination
        let p_sig = classify_ffmpeg_error(None, &[], &settings);
        assert_eq!(p_sig.error_type, "signal");

        // 8. Generic error
        let p_gen = classify_ffmpeg_error(Some(42), &["Unknown failure occurred".to_string()], &settings);
        assert_eq!(p_gen.error_type, "generic");
        assert_eq!(p_gen.exit_code, Some(42));
    }

    #[test]
    fn test_hardware_encoders_status_serde_and_merge() {
        let mut status = HardwareEncodersStatus {
            has_qsv: true,
            has_nvenc: false,
            has_vaapi: true,
            has_videotoolbox: false,
            qsv_codecs: vec!["h264".to_string(), "h265".to_string()],
            nvenc_codecs: vec![],
            vaapi_codecs: vec!["h264".to_string()],
            videotoolbox_codecs: vec![],
        };

        // Test JSON serialization (camelCase)
        let json = serde_json::to_string(&status).unwrap();
        assert!(json.contains("\"qsvCodecs\":[\"h264\",\"h265\"]"));
        assert!(json.contains("\"hasQsv\":true"));
        assert!(json.contains("\"hasNvenc\":false"));

        // Test deserialization
        let deserialized: HardwareEncodersStatus = serde_json::from_str(&json).unwrap();
        assert_eq!(deserialized, status);

        // Test merge_codecs
        merge_codecs(&mut status.vaapi_codecs, vec!["h264".to_string(), "h265".to_string(), "av1".to_string()]);
        assert_eq!(status.vaapi_codecs, vec!["h264".to_string(), "h265".to_string(), "av1".to_string()]);
    }

    fn dummy_hardsub_settings() -> HardsubSettings {
        HardsubSettings {
            video_path: "input.mp4".to_string(),
            subtitle_path: "sub.srt".to_string(),
            output_path: "output.mp4".to_string(),
            output_format: "mp4".to_string(),
            video_codec: "h264".to_string(),
            hw_accel: "cpu".to_string(),
            video_quality_mode: "preset".to_string(),
            video_quality_preset: "balanced".to_string(),
            video_quality_value: 22,
            video_preset_speed: "medium".to_string(),
            resolution_scale: "original".to_string(),
            font_name: "Vazirmatn".to_string(),
            font_size: 24,
            primary_color: "#FFFFFF".to_string(),
            outline_color: "#000000".to_string(),
            outline_size: 2.0,
            bg_box: false,
            bg_box_color: "#000000".to_string(),
            bg_box_opacity: 50,
            bg_box_radius: 0,
            position_y: 30,
            bold: true,
            italic: false,
            alignment: 2,
            audio_codec: "aac".to_string(),
            audio_bitrate: "192k".to_string(),
        }
    }

    #[test]
    fn test_build_hardsub_ffmpeg_args_basic_cpu() {
        let settings = dummy_hardsub_settings();
        let stream_info = HardsubStreamInfo {
            video_stream_index: 0,
            audio_stream_index: Some(1),
            normalized_rotation: 0,
            rotation_from_tag: false,
            video_width: 1920,
            video_height: 1080,
        };
        let args = build_hardsub_ffmpeg_args(
            &settings,
            &stream_info,
            "subtitles='sub.srt'",
            None,
        );

        assert_eq!(args[0], "-nostdin");
        assert_eq!(args[1], "-progress");
        assert_eq!(args[2], "pipe:1");
        assert!(!args.contains(&"-noautorotate".to_string()));
        assert!(args.contains(&"-y".to_string()));
        assert!(args.contains(&"-i".to_string()));
        assert!(args.contains(&"input.mp4".to_string()));
        assert!(args.contains(&"0:0".to_string()));
        assert!(args.contains(&"0:1".to_string()));
        assert!(args.contains(&"-vf".to_string()));
        assert!(args.contains(&"subtitles='sub.srt'".to_string()));
        assert!(args.contains(&"libx264".to_string()));
        assert!(args.contains(&"aac".to_string()));
        assert_eq!(*args.last().unwrap(), "output.mp4".to_string());
    }

    #[test]
    fn test_build_hardsub_ffmpeg_args_with_rotation_and_downscale() {
        let mut settings = dummy_hardsub_settings();
        settings.resolution_scale = "720p".to_string();

        let stream_info = HardsubStreamInfo {
            video_stream_index: 0,
            audio_stream_index: Some(1),
            normalized_rotation: 90,
            rotation_from_tag: false,
            video_width: 1080,
            video_height: 1920,
        };
        let args = build_hardsub_ffmpeg_args(
            &settings,
            &stream_info,
            "subtitles='sub.srt'",
            None,
        );

        let vf_idx = args.iter().position(|a| a == "-vf").expect("must have -vf");
        let vf_val = &args[vf_idx + 1];
        assert_eq!(vf_val, "subtitles='sub.srt',scale=-2:1280:flags=bicubic");
        assert!(!args.contains(&"-noautorotate".to_string()));
        assert!(args.contains(&"-metadata:s:v:0".to_string()));
        assert!(args.contains(&"rotate=0".to_string()));
    }

    #[test]
    fn test_build_hardsub_ffmpeg_args_vaapi_and_mute_audio() {
        let mut settings = dummy_hardsub_settings();
        settings.hw_accel = "vaapi".to_string();
        settings.audio_codec = "mute".to_string();

        let stream_info = HardsubStreamInfo {
            video_stream_index: 0,
            audio_stream_index: Some(1),
            normalized_rotation: 0,
            rotation_from_tag: false,
            video_width: 1920,
            video_height: 1080,
        };
        let args = build_hardsub_ffmpeg_args(
            &settings,
            &stream_info,
            "subtitles='sub.srt'",
            Some("/dev/dri/renderD128"),
        );

        assert!(args.contains(&"-vaapi_device".to_string()));
        assert!(args.contains(&"/dev/dri/renderD128".to_string()));

        let vf_idx = args.iter().position(|a| a == "-vf").expect("must have -vf");
        let vf_val = &args[vf_idx + 1];
        assert!(vf_val.ends_with("format=nv12,hwupload"));

        // When audio_codec is mute, audio stream mapping (-map 0:1) should NOT be present
        assert!(!args.contains(&"0:1".to_string()));
        assert!(args.contains(&"-an".to_string()));
    }

    #[test]
    fn test_build_hardsub_ffmpeg_args_rotations_and_no_audio_stream() {
        let settings = dummy_hardsub_settings();

        // 180 degree Display Matrix rotation without audio stream
        let stream_info_180 = HardsubStreamInfo {
            video_stream_index: 0,
            audio_stream_index: None,
            normalized_rotation: 180,
            rotation_from_tag: false,
            video_width: 1920,
            video_height: 1080,
        };
        let args_180 = build_hardsub_ffmpeg_args(
            &settings,
            &stream_info_180,
            "subtitles='sub.srt'",
            None,
        );
        let vf_idx = args_180.iter().position(|a| a == "-vf").expect("must have -vf");
        assert_eq!(args_180[vf_idx + 1], "subtitles='sub.srt'");
        assert!(args_180.contains(&"-metadata:s:v:0".to_string()));
        assert!(args_180.contains(&"rotate=0".to_string()));
        assert!(!args_180.contains(&"0:1".to_string()), "must not map audio when stream index is None");

        // 270 degree Display Matrix rotation
        let stream_info_270 = HardsubStreamInfo {
            video_stream_index: 0,
            audio_stream_index: Some(2),
            normalized_rotation: 270,
            rotation_from_tag: false,
            video_width: 1080,
            video_height: 1920,
        };
        let args_270 = build_hardsub_ffmpeg_args(
            &settings,
            &stream_info_270,
            "subtitles='sub.srt'",
            None,
        );
        let vf_idx_270 = args_270.iter().position(|a| a == "-vf").expect("must have -vf");
        assert_eq!(args_270[vf_idx_270 + 1], "subtitles='sub.srt'");
        assert!(args_270.contains(&"0:2".to_string()));

        // Legacy metadata-only tag rotation applies explicit transpose before subtitles
        let stream_info_tag = HardsubStreamInfo {
            video_stream_index: 0,
            audio_stream_index: Some(1),
            normalized_rotation: 90,
            rotation_from_tag: true,
            video_width: 1080,
            video_height: 1920,
        };
        let args_tag = build_hardsub_ffmpeg_args(
            &settings,
            &stream_info_tag,
            "subtitles='sub.srt'",
            None,
        );
        let vf_idx_tag = args_tag.iter().position(|a| a == "-vf").expect("must have -vf");
        assert_eq!(args_tag[vf_idx_tag + 1], "transpose=1,subtitles='sub.srt'");
    }

    #[test]
    fn test_build_hardsub_ffmpeg_args_vaapi_without_device() {
        let mut settings = dummy_hardsub_settings();
        settings.hw_accel = "vaapi".to_string();

        let stream_info = HardsubStreamInfo {
            video_stream_index: 0,
            audio_stream_index: Some(1),
            normalized_rotation: 0,
            rotation_from_tag: false,
            video_width: 1920,
            video_height: 1080,
        };
        let args = build_hardsub_ffmpeg_args(
            &settings,
            &stream_info,
            "subtitles='sub.srt'",
            None,
        );

        assert!(!args.contains(&"-vaapi_device".to_string()), "must not include -vaapi_device when None");
        let vf_idx = args.iter().position(|a| a == "-vf").expect("must have -vf");
        assert!(args[vf_idx + 1].ends_with("format=nv12,hwupload"));

        // When video_codec falls back to a CPU encoder (e.g. vp9 or prores), VAAPI device
        // flags and hwupload must NOT be emitted even if hw_accel is "vaapi".
        assert!(uses_vaapi_encoder("vaapi", "h264"));
        assert!(!uses_vaapi_encoder("vaapi", "vp9"));
        assert!(!uses_vaapi_encoder("vaapi", "prores"));
        settings.video_codec = "vp9".to_string();
        let vp9_args = build_hardsub_ffmpeg_args(
            &settings,
            &stream_info,
            "subtitles='sub.srt'",
            Some("/dev/dri/renderD128"),
        );
        assert!(!vp9_args.contains(&"-vaapi_device".to_string()), "must omit -vaapi_device on CPU codec fallback");
        let vp9_vf_idx = vp9_args.iter().position(|a| a == "-vf").expect("must have -vf");
        assert!(!vp9_args[vp9_vf_idx + 1].contains("hwupload"), "must omit hwupload on CPU codec fallback");
        assert!(vp9_args.contains(&"libvpx-vp9".to_string()));
    }

    #[test]
    fn test_probe_single_encoder_rejects_unsupported_combinations() {
        let missing_bin = Path::new("/nonexistent/ffmpeg-binary");
        assert!(!probe_single_encoder(missing_bin, "cpu", "h264"));
        assert!(!probe_single_encoder(missing_bin, "nvenc", "vp9"));
        assert!(!probe_single_encoder(missing_bin, "vaapi", "prores"));
        assert!(!probe_single_encoder(missing_bin, "videotoolbox", "av1"));
    }

    #[test]
    fn test_resolve_logical_outline_size_matches_frontend_curve() {
        assert_eq!(resolve_logical_outline_size(0.0, 14.0), 0.0);
        assert_eq!(resolve_logical_outline_size(-1.0, 14.0), 0.0);
        assert_eq!(resolve_logical_outline_size(1.0, 14.0), 1.0);
        assert!((resolve_logical_outline_size(0.5, 14.0) - 0.6507).abs() < 1e-3);
        assert_eq!(resolve_logical_outline_size(2.0, 14.0), 1.35);
        assert_eq!(resolve_logical_outline_size(8.0, 14.0), 3.45);
        assert_eq!(resolve_logical_outline_size(12.0, 14.0), 3.45);
        // Smaller and larger fonts scale proportionally with (font_size / 14)^0.75
        assert!(resolve_logical_outline_size(1.0, 10.0) < 1.0);
        assert!(resolve_logical_outline_size(1.0, 24.0) > 1.0);
    }

    #[test]
    fn test_compute_orientation_safe_margin_lr_respects_orientation_and_box_padding() {
        // Portrait 9:16 at 288p -> ref_width = 162, base 4% = 6
        let portrait_no_box = compute_orientation_safe_margin_lr(162, 9.0 / 16.0, false, 5, 2.0);
        let portrait_with_box = compute_orientation_safe_margin_lr(162, 9.0 / 16.0, true, 5, 2.0);
        assert_eq!(portrait_no_box, 6); // outline 2.0 fits inside base_margin (6) without horizontal shift
        assert_eq!(portrait_with_box, 11); // 6 + 5
        assert!(portrait_with_box > portrait_no_box);

        // Square 1:1 at 288p -> ref_width = 288, base 4.5% = 13
        let square_with_box = compute_orientation_safe_margin_lr(288, 1.0, true, 5, 2.0);
        assert_eq!(square_with_box, 18);

        // Landscape 16:9 at 288p -> ref_width = 512, base 5% = 26
        let landscape_with_box = compute_orientation_safe_margin_lr(512, 16.0 / 9.0, true, 5, 2.0);
        assert_eq!(landscape_with_box, 31);

        // Outlines within base_margin keep MarginL/R invariant, while extreme strokes exceeding base_margin clamp inward
        assert_eq!(compute_orientation_safe_margin_lr(512, 16.0 / 9.0, false, 5, 0.0), 26);
        assert_eq!(compute_orientation_safe_margin_lr(512, 16.0 / 9.0, false, 5, f64::NAN), 26);
        assert_eq!(compute_orientation_safe_margin_lr(512, 16.0 / 9.0, false, 5, 0.6507), 26);
        assert_eq!(compute_orientation_safe_margin_lr(512, 16.0 / 9.0, false, 5, 1.35), 26);
        assert_eq!(compute_orientation_safe_margin_lr(162, 9.0 / 16.0, false, 5, 8.5), 9); // ceil(8.5) > 6 -> 6 + (9 - 6) = 9

        // Extreme narrow width caps margin at 16% so text never collapses
        let extreme_narrow = compute_orientation_safe_margin_lr(100, 0.4, true, 30, 10.0);
        assert_eq!(extreme_narrow, 16);
    }

    #[test]
    fn test_build_hardsub_force_style_formats_logical_outline_and_margins() {
        let mut settings = dummy_hardsub_settings();
        settings.font_name = "Vazirmatn".to_string();
        settings.font_size = 14;
        settings.position_y = 30;
        settings.bg_box = false;

        // outline=1 -> Outline=1, MarginL=26 (invariant within base_margin=26)
        settings.outline_size = 1.0;
        let style_1 = build_hardsub_force_style(&settings, 512, 16.0 / 9.0, 0.5851);
        assert!(style_1.contains("BorderStyle=1,Outline=1,Shadow=0,"), "got: {}", style_1);
        assert!(style_1.contains("MarginV=30,MarginL=26,MarginR=26"), "got: {}", style_1);

        // outline=0.5 -> Outline=0.65, MarginL=26
        settings.outline_size = 0.5;
        let style_half = build_hardsub_force_style(&settings, 512, 16.0 / 9.0, 0.5851);
        assert!(style_half.contains("BorderStyle=1,Outline=0.65,Shadow=0,"), "got: {}", style_half);
        assert!(style_half.contains("MarginV=30,MarginL=26,MarginR=26"), "got: {}", style_half);

        // outline=2 -> Outline=1.35 (not 2), MarginL=26
        settings.outline_size = 2.0;
        let style_2 = build_hardsub_force_style(&settings, 512, 16.0 / 9.0, 0.5851);
        assert!(style_2.contains("BorderStyle=1,Outline=1.35,Shadow=0,"), "got: {}", style_2);
        assert!(style_2.contains("MarginV=30,MarginL=26,MarginR=26"), "got: {}", style_2);

        // outline=0 -> Outline=0, MarginL=26
        settings.outline_size = 0.0;
        let style_0 = build_hardsub_force_style(&settings, 512, 16.0 / 9.0, 0.5851);
        assert!(style_0.contains("BorderStyle=1,Outline=0,Shadow=0,"), "got: {}", style_0);
        assert!(style_0.contains("MarginV=30,MarginL=26,MarginR=26"), "got: {}", style_0);

        // Larger font scales Outline proportionally: (24 / 14)^0.75 = 1.4991 -> 1.5
        settings.font_size = 24;
        settings.outline_size = 1.0;
        let style_24 = build_hardsub_force_style(&settings, 512, 16.0 / 9.0, 0.5851);
        assert!(style_24.contains("BorderStyle=1,Outline=1.5,Shadow=0,"), "got: {}", style_24);

        // Extreme portrait stroke exceeding base_margin (10.785 > 6) still clamps MarginL/R inward
        settings.font_size = 64;
        settings.outline_size = 8.0;
        let style_extreme = build_hardsub_force_style(&settings, 162, 9.0 / 16.0, 0.5851);
        assert!(style_extreme.contains("BorderStyle=1,Outline=10.79,Shadow=0,"), "got: {}", style_extreme);
        assert!(style_extreme.contains("MarginV=30,MarginL=11,MarginR=11"), "got: {}", style_extreme);

        // bg_box=true uses BorderStyle=3 with box_padding as Outline and MarginV offset
        settings.font_size = 14;
        settings.outline_size = 2.0;
        settings.bg_box = true;
        let style_box = build_hardsub_force_style(&settings, 512, 16.0 / 9.0, 0.5851);
        assert!(style_box.contains("BorderStyle=3,Outline=5,Shadow=0,"), "got: {}", style_box);
        assert!(style_box.contains("MarginV=35,MarginL=31,MarginR=31"), "got: {}", style_box);
    }

    #[test]
    fn test_ass_font_family_name_and_fc_pattern_escaping() {
        assert_eq!(ass_font_family_name("Inter"), "Inter 24pt");
        assert_eq!(ass_font_family_name("inter"), "Inter 24pt");
        assert_eq!(ass_font_family_name("Vazirmatn"), "Vazirmatn");
        assert_eq!(escape_fc_pattern("Noto Sans:Mono-12,Extra"), r"Noto Sans\:Mono\-12\,Extra");
    }

    #[test]
    fn test_parse_fc_match_output_filters_synthetic_oblique_and_mismatched_families() {
        // Genuine system Vazirmatn-Bold is preferred over bundled regular when bold is requested
        assert_eq!(
            parse_fc_match_output(
                "/usr/share/fonts/Vazirmatn-Bold.ttf\tVazirmatn\t200\t0\t\t\n",
                "Vazirmatn",
                true,
                false,
                true,
            ),
            Some(std::path::PathBuf::from("/usr/share/fonts/Vazirmatn-Bold.ttf"))
        );

        // Fontconfig synthetic oblique (non-empty matrix on Regular) must NOT override bundled regular
        assert_eq!(
            parse_fc_match_output(
                "/usr/share/fonts/Vazirmatn-Regular.ttf\tVazirmatn\t80\t110\t\t1 0.2 0 1\n",
                "Vazirmatn",
                false,
                true,
                true,
            ),
            None
        );

        // Genuine system Bold with synthetic oblique IS still preferred when bold+italic is requested (matches libass)
        assert_eq!(
            parse_fc_match_output(
                "/usr/share/fonts/Vazirmatn-Bold.ttf\tVazirmatn\t200\t110\t\t1 0.2 0 1\n",
                "Vazirmatn",
                true,
                true,
                true,
            ),
            Some(std::path::PathBuf::from("/usr/share/fonts/Vazirmatn-Bold.ttf"))
        );

        // Genuine system Italic (empty matrix) is preferred over bundled regular
        assert_eq!(
            parse_fc_match_output(
                "/usr/share/fonts/Roboto-Italic.ttf\tRoboto\t80\t100\t\t\n",
                "Roboto",
                false,
                true,
                true,
            ),
            Some(std::path::PathBuf::from("/usr/share/fonts/Roboto-Italic.ttf"))
        );

        // Synthetic embolden must NOT override bundled regular
        assert_eq!(
            parse_fc_match_output(
                "/usr/share/fonts/Outfit-Regular.ttf\tOutfit\t200\t0\tTrue\t\n",
                "Outfit",
                true,
                false,
                true,
            ),
            None
        );

        // System "Inter" must not match ASS family "Inter 24pt"
        assert_eq!(
            parse_fc_match_output(
                "/usr/share/fonts/Inter-Bold.ttf\tInter\t200\t0\t\t\n",
                "Inter 24pt",
                true,
                false,
                true,
            ),
            None
        );

        // Non-bundled system font still resolves even without a genuine bold/italic face
        assert_eq!(
            parse_fc_match_output(
                "/usr/share/fonts/IRANSans.ttf\tIRANSans\t80\t0\t\t\n",
                "IRANSans",
                true,
                false,
                false,
            ),
            Some(std::path::PathBuf::from("/usr/share/fonts/IRANSans.ttf"))
        );
    }

    #[test]
    fn test_find_font_in_dirs_resolves_styled_and_regular_system_fonts() {
        let nonce = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        let temp_dir = std::env::temp_dir().join(format!("whisper_font_dir_test_{}", nonce));
        std::fs::create_dir_all(&temp_dir).unwrap();
        let reg = temp_dir.join("MySystemFont.ttf");
        let bold = temp_dir.join("MySystemFont-Bold.ttf");
        std::fs::write(&reg, b"reg").unwrap();
        std::fs::write(&bold, b"bold").unwrap();

        assert_eq!(find_font_in_dirs("MySystemFont", true, false, &[temp_dir.clone()]), Some(bold.clone()));
        assert_eq!(find_font_in_dirs("MySystemFont", true, true, &[temp_dir.clone()]), Some(bold));
        assert_eq!(find_font_in_dirs("MySystemFont", false, false, &[temp_dir.clone()]), Some(reg.clone()));
        assert_eq!(find_font_in_dirs("MySystemFont", false, true, &[temp_dir.clone()]), Some(reg));

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_resolve_bundled_font_and_fc_match_bold_italic_fallback() {
        let fonts_dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("resources/fonts");

        // Latin family with full static styles resolves exact BoldItalic / Italic / Bold
        let (exact_bi, bold_fb_bi, reg_fb_bi) = resolve_bundled_font_in_dir(&fonts_dir, "Inter", true, true);
        assert_eq!(exact_bi.as_deref(), Some(fonts_dir.join("Inter-BoldItalic.ttf").as_path()));
        assert!(bold_fb_bi.is_none());
        assert!(reg_fb_bi.is_none());

        let (exact_i, _, _) = resolve_bundled_font_in_dir(&fonts_dir, "JetBrains Mono", false, true);
        assert_eq!(exact_i.as_deref(), Some(fonts_dir.join("JetBrainsMono-Italic.ttf").as_path()));

        // Persian / Outfit families without -BoldItalic fall back to bundled -Bold instead of Regular
        let (exact_v_bi, bold_fb_v, reg_fb_v) = resolve_bundled_font_in_dir(&fonts_dir, "Vazirmatn", true, true);
        assert!(exact_v_bi.is_none());
        assert_eq!(bold_fb_v.as_deref(), Some(fonts_dir.join("Vazirmatn-Bold.ttf").as_path()));
        assert_eq!(reg_fb_v.as_deref(), Some(fonts_dir.join("Vazirmatn.ttf").as_path()));

        // When bundled Bold already exists, synthetic-oblique system Bold must NOT override it
        assert_eq!(
            parse_fc_match_output_with_bundled(
                "/usr/share/fonts/Vazirmatn-Bold.ttf\tVazirmatn\t200\t110\t\t1 0.2 0 1\n",
                "Vazirmatn",
                true,
                true,
                true,
                true,
            ),
            None
        );

        // Genuine system BoldItalic DOES override bundled Bold when present
        assert_eq!(
            parse_fc_match_output_with_bundled(
                "/usr/share/fonts/Vazirmatn-BoldItalic.ttf\tVazirmatn\t200\t100\t\t\n",
                "Vazirmatn",
                true,
                true,
                true,
                true,
            ),
            Some(std::path::PathBuf::from("/usr/share/fonts/Vazirmatn-BoldItalic.ttf"))
        );
    }
}

#[tauri::command]
pub fn cleanup_hardsub_temp_ass(file_path: String) -> Result<(), String> {
    if !file_path.ends_with(".temp.ass") {
        return Err("Refusing to remove non-temporary subtitle file.".to_string());
    }
    let path = Path::new(&file_path);
    if path.is_file() {
        std::fs::remove_file(path).map_err(|e| format!("Failed to clean up temporary subtitle file: {}", e))?;
    }
    Ok(())
}

#[tauri::command]
pub async fn start_hardsub_task(
    app: AppHandle,
    log_state: tauri::State<'_, crate::LogState>,
    hardsub_state: tauri::State<'_, crate::HardsubState>,
    settings: HardsubSettings,
) -> Result<HardsubResult, String> {
    let logs = log_state.0.clone();
    let session = hardsub_state.0.clone();
    run_hardsub_task(app, logs, session, settings).await
}

/// Escapes special characters in file paths for FFmpeg filtergraphs (-vf subtitles=...).
/// Handles Windows verbatim local paths (\\?\C:\) and extended network paths (\\?\UNC\server\share).
fn escape_ffmpeg_filter_path(path: &str) -> String {
    let clean = if let Some(unc_suffix) = path.strip_prefix(r"\\?\UNC\").or_else(|| path.strip_prefix("//?/UNC/")) {
        format!("//{}", unc_suffix.trim_start_matches('\\').trim_start_matches('/'))
    } else {
        path.strip_prefix(r"\\?\")
            .or_else(|| path.strip_prefix("//?/"))
            .unwrap_or(path)
            .to_string()
    };

    clean
        .replace('\\', "/")
        .replace(':', "\\:")
        .replace('\'', r"'\\\''")
        .replace('[', "\\[")
        .replace(']', "\\]")
        .replace(',', "\\,")
        .replace(';', "\\;")
}

/// Parses FFmpeg `-progress pipe:1` time keys into seconds without magnitude guessing on `out_time_ms`.
fn parse_ffmpeg_progress_time(key: &str, value: &str) -> Option<f64> {
    if value.starts_with('-') {
        return None;
    }
    match key {
        "out_time_us" => value
            .parse::<f64>()
            .ok()
            .map(|us| us / 1_000_000.0)
            .filter(|sec| sec.is_finite() && *sec >= 0.0),
        "out_time" => {
            let parts: Vec<&str> = value.split(':').collect();
            if parts.len() == 3 {
                let h = parts[0].parse::<f64>().ok()?;
                let m = parts[1].parse::<f64>().ok()?;
                let s = parts[2].parse::<f64>().ok()?;
                if h < 0.0 || m < 0.0 || s < 0.0 {
                    return None;
                }
                let total = h * 3600.0 + m * 60.0 + s;
                (total.is_finite() && total >= 0.0).then_some(total)
            } else {
                None
            }
        }
        _ => None,
    }
}

/// Resolves a unique output path by appending (1), (2), etc. if the file already exists on disk
fn resolve_unique_output_path(target_path: &str) -> String {
    let path = Path::new(target_path);
    if !path.exists() {
        return target_path.to_string();
    }

    let parent = path.parent().unwrap_or_else(|| Path::new(""));
    let stem = path.file_stem().unwrap_or_default().to_string_lossy();
    let ext = path.extension().unwrap_or_default().to_string_lossy();

    let mut count = 1;
    loop {
        let new_filename = if ext.is_empty() {
            format!("{} ({})", stem, count)
        } else {
            format!("{} ({}).{}", stem, count, ext)
        };
        let candidate = parent.join(new_filename);
        if !candidate.exists() {
            return candidate.to_string_lossy().to_string();
        }
        count += 1;
    }
}

/// Sends termination signals to an active hardsub FFmpeg child process and waits
/// for exit, escalating to force-kill after the grace period.
pub async fn terminate_hardsub_session(
    app: Option<&AppHandle>,
    logs: Option<&Arc<AppLogs>>,
    session: &Arc<std::sync::Mutex<crate::HardsubSession>>,
    wait_after_force_kill: bool,
) -> Result<(), String> {
    let (is_running, pid_to_kill) = {
        let mut lock = session.lock().map_err(|e| format!("Lock error: {}", e))?;
        if !lock.is_running {
            return Ok(());
        }
        lock.cancel_requested = true;
        (true, lock.child_pid)
    };

    if is_running {
        if let Some(pid) = pid_to_kill {
            if let (Some(app_ref), Some(logs_ref)) = (app, logs) {
                logs_ref.log(app_ref, "Hardsub", &format!("Cancellation requested for hardsub task (PID: {})", pid));
            }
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

            let deadline = std::time::Instant::now() + GRACE_DURATION;
            let mut session_ended = false;

            while std::time::Instant::now() < deadline {
                tokio::time::sleep(std::time::Duration::from_millis(75)).await;
                if let Ok(lock) = session.lock() {
                    if !lock.is_running {
                        session_ended = true;
                        break;
                    }
                }
            }

            if !session_ended {
                let pid_still_ours = session
                    .lock()
                    .map(|lock| lock.is_running && lock.child_pid == Some(pid))
                    .unwrap_or(false);

                #[cfg(unix)]
                let process_alive = tokio::process::Command::new("kill")
                    .args(["-0", &pid.to_string()])
                    .status()
                    .await
                    .map(|s| s.success())
                    .unwrap_or(false);

                #[cfg(unix)]
                if pid_still_ours && process_alive {
                    if let (Some(app_ref), Some(logs_ref)) = (app, logs) {
                        logs_ref.log(app_ref, "Hardsub", &format!("Escalating hardsub cancellation to SIGKILL (PID: {})", pid));
                    }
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
            // Allow TempAssCleanupGuard and partial-file removal to settle before app exit completes.
            let settle_deadline = std::time::Instant::now() + std::time::Duration::from_millis(1500);
            while std::time::Instant::now() < settle_deadline {
                let ended = session.lock().map(|lock| !lock.is_running).unwrap_or(true);
                if ended {
                    break;
                }
                tokio::time::sleep(std::time::Duration::from_millis(50)).await;
            }
        }
    }

    Ok(())
}

/// Cancels any active hardsub session during application shutdown and awaits cleanup.
pub async fn shutdown_hardsub(
    app: &AppHandle,
    logs: &Arc<AppLogs>,
    session: &Arc<std::sync::Mutex<crate::HardsubSession>>,
) {
    let _ = terminate_hardsub_session(Some(app), Some(logs), session, true).await;
}

fn emit_hardsub_terminal_status(app: &AppHandle, cancelled: bool) {
    let (message, stage) = if cancelled {
        ("Hardsubbing cancelled by user.", "cancelled")
    } else {
        ("Hardsubbing encoding failed.", "failed")
    };
    let _ = app.emit("hardsub-status", HardsubProgress {
        progress: 0.0,
        message: message.to_string(),
        active: false,
        stage: Some(stage.to_string()),
        speed: None,
        fps: None,
    });
}

pub async fn run_hardsub_task(
    app: AppHandle,
    logs: Arc<AppLogs>,
    session: Arc<std::sync::Mutex<crate::HardsubSession>>,
    mut settings: HardsubSettings,
) -> Result<HardsubResult, String> {
    struct TempAssCleanupGuard {
        path: String,
        logs: Arc<AppLogs>,
        app: AppHandle,
    }

    impl Drop for TempAssCleanupGuard {
        fn drop(&mut self) {
            if self.path.ends_with(".temp.ass") {
                let p = Path::new(&self.path);
                if p.exists() {
                    let _ = std::fs::remove_file(p);
                    self.logs.log(&self.app, "Hardsub", &format!("Cleaned up temporary subtitle file: {}", self.path));
                }
            }
        }
    }

    struct HardsubSessionGuard {
        session: Arc<std::sync::Mutex<crate::HardsubSession>>,
    }

    impl Drop for HardsubSessionGuard {
        fn drop(&mut self) {
            let mut lock = self.session.lock().unwrap_or_else(|e| e.into_inner());
            lock.child_pid = None;
            lock.is_running = false;
            lock.cancel_requested = false;
        }
    }

    // Register pid and set phase
    {
        let mut lock = session.lock().unwrap_or_else(|e| e.into_inner());
        if lock.is_running {
            return Err("Another video hardsubbing task is already running.".to_string());
        }
        lock.is_running = true;
        lock.cancel_requested = false;
        lock.child_pid = None;
    }

    let outcome: Result<HardsubResult, (bool, String)> = {
        let _session_guard = HardsubSessionGuard { session: session.clone() };

        let _cleanup_guard = TempAssCleanupGuard {
            path: settings.subtitle_path.clone(),
            logs: logs.clone(),
            app: app.clone(),
        };

        let start_time = Instant::now();

        // Auto-increment output filename if file already exists on disk
        let final_output_path = resolve_unique_output_path(&settings.output_path);
        settings.output_path = final_output_path.clone();

        if let Some(parent) = Path::new(&settings.output_path).parent() {
            if !parent.as_os_str().is_empty() && !parent.exists() {
                let _ = std::fs::create_dir_all(parent);
            }
        }

        let video_name = Path::new(&settings.video_path)
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .to_string();

        logs.log(&app, "Hardsub", &format!("Starting hardsub task for: {} (Output: {})", video_name, settings.output_path));

        // Trigger OS notification
        let _ = app.notification().builder().title("Hardsub Video Started").body(format!("Encoding {}...", video_name)).show();

        let _ = app.emit("hardsub-status", HardsubProgress {
            progress: 0.0,
            message: "Initializing FFmpeg Encoder...".to_string(),
            active: true,
            stage: Some("init".to_string()),
            speed: None,
            fps: None,
        });

        enum HardsubTaskError {
            Cancelled,
            Failed(String),
        }

        let is_cancel_requested = || session.lock().map(|l| l.cancel_requested).unwrap_or(false);
        let output_path_for_cleanup = settings.output_path.clone();

        let task_result: Result<HardsubResult, HardsubTaskError> = async {
        // Export and preview must select the same streams and display geometry.
        // Export cancellation is flag-based; bridge it only for the shared probe,
        // and await its completion so cancellation kills and reaps ffprobe first.
        let probe_cancel = tokio_util::sync::CancellationToken::new();
        let probe_result = {
            let probe = crate::media_preview::probe_source_metadata(
                &app,
                Path::new(&settings.video_path),
                probe_cancel.clone(),
            );
            tokio::pin!(probe);
            loop {
                tokio::select! {
                    result = &mut probe => break result,
                    _ = tokio::time::sleep(std::time::Duration::from_millis(50)) => {
                        if is_cancel_requested() {
                            probe_cancel.cancel();
                            break probe.await;
                        }
                    }
                }
            }
        };

        // Preserve the export cancellation result after the probe has settled.
        if is_cancel_requested() {
            return Err(HardsubTaskError::Cancelled);
        }

        let probed = probe_result
            .map_err(|error| HardsubTaskError::Failed(format!("Failed to probe source video: {}", error.detail)))?;
        let source = probed.source;
        let total_duration_sec = source.duration_sec.unwrap_or(0.0);
        let normalized_rotation = probed.rotation_degrees.rem_euclid(360) as u32;
        let (mut video_width, mut video_height) = (source.width, source.height);
        if normalized_rotation == 90 || normalized_rotation == 270 {
            std::mem::swap(&mut video_width, &mut video_height);
        }
        let ffmpeg_bin = crate::ffmpeg_resolver::resolve_ffmpeg_for_hardsub(Some(&app), &settings.hw_accel, &settings.video_codec)
            .map_err(HardsubTaskError::Failed)?;

    logs.log(&app, "Hardsub", &format!("Probed video dimensions: {}x{} (Aspect: {:.3})", video_width, video_height, video_width as f64 / video_height as f64));

    let resolved_fonts_dir = get_bundled_fonts_dir(&app);
    let fonts_dir_opt = if let Some(path) = resolved_fonts_dir {
        let escaped_fonts_dir = escape_ffmpeg_filter_path(&path.to_string_lossy());
        format!(":fontsdir='{}'", escaped_fonts_dir)
    } else {
        "".to_string()
    };

    let escaped_sub_path = escape_ffmpeg_filter_path(&settings.subtitle_path);

    // Choose subtitles filter mode based on extension (.ass/.ssa -> subtitles filter preserving native formatting; others -> force_style with dynamic reference resolution)
    let lower_sub_path = settings.subtitle_path.to_lowercase();
    let is_ass_file = lower_sub_path.ends_with(".ass") || lower_sub_path.ends_with(".ssa");
    let sub_filter = if is_ass_file {
        // ASS script has complete style and header metadata defined
        format!("subtitles='{}'{}", escaped_sub_path, fonts_dir_opt)
    } else {
        // Calculate dynamic 288p reference canvas dimensions preserving video aspect ratio (for 16:9, 9:16, 4:3, 21:9, etc.)
        let aspect = source.display_width / source.display_height;
        let ref_height: u32 = 288;
        let ref_width = ((ref_height as f64) * aspect).round().max(1.0) as u32;

        // Construct Subtitle Style (force_style parameters)
        let font_metrics = compute_font_render_scale(&app, &settings.font_name, settings.bold, settings.italic);
        let compensated_font_size = ((settings.font_size as f64) / font_metrics.scale).round() as u32;
        logs.log(&app, "Hardsub", &format!("Font render scale for '{}' (bold={}, italic={}): {:.4} -> FontSize {} -> {}", settings.font_name, settings.bold, settings.italic, font_metrics.scale, settings.font_size, compensated_font_size));

        let force_style = build_hardsub_force_style(&settings, ref_width, aspect, font_metrics.scale);

        format!("subtitles='{}':original_size={}x{}{}:force_style='{}'", escaped_sub_path, ref_width, ref_height, fonts_dir_opt, force_style)
    };

    if let Some(scale_filter) = get_resolution_scale_filter(&settings.resolution_scale, video_width, video_height) {
        logs.log(&app, "Hardsub", &format!("Applying resolution scale filter: '{}' for target '{}'", scale_filter, settings.resolution_scale));
    }

    let stream_info = HardsubStreamInfo {
        video_stream_index: source.video_stream_index,
        audio_stream_index: source.audio_stream_index,
        normalized_rotation,
        rotation_from_tag: probed.rotation_from_tag,
        video_width,
        video_height,
    };
    let vaapi_dev = if uses_vaapi_encoder(&settings.hw_accel, &settings.video_codec) {
        find_vaapi_render_device()
    } else {
        None
    };
    let ffmpeg_args = build_hardsub_ffmpeg_args(
        &settings,
        &stream_info,
        &sub_filter,
        vaapi_dev.as_deref(),
    );

        // Check if cancellation was requested while preparing probing/subtitles
        if is_cancel_requested() {
            return Err(HardsubTaskError::Cancelled);
        }

        logs.log(&app, "FFmpeg", &format!("Executing command: {} {}", ffmpeg_bin.display(), ffmpeg_args.join(" ")));

        let mut cmd = Command::new(&ffmpeg_bin);
        #[cfg(target_os = "windows")]
        cmd.creation_flags(0x08000000);
        #[cfg(target_os = "linux")]
        apply_linux_media_env_tokio(&mut cmd);
        cmd.args(&ffmpeg_args)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);

        #[cfg(unix)]
        {
            cmd.process_group(0);
        }

        let mut child = cmd.spawn().map_err(|e| {
            if is_cancel_requested() {
                HardsubTaskError::Cancelled
            } else {
                HardsubTaskError::Failed(format!("Failed to spawn ffmpeg ({}): {}", ffmpeg_bin.display(), e))
            }
        })?;

        let child_pid = child.id();
        let is_cancelled = if let Ok(mut lock) = session.lock() {
            if lock.cancel_requested {
                true
            } else {
                lock.child_pid = child_pid;
                false
            }
        } else {
            false
        };

        if is_cancelled {
            let _ = child.kill().await;
            return Err(HardsubTaskError::Cancelled);
        }

        let stdout = child.stdout.take().ok_or_else(|| {
            if is_cancel_requested() {
                HardsubTaskError::Cancelled
            } else {
                HardsubTaskError::Failed("Failed to capture ffmpeg stdout".to_string())
            }
        })?;
        let stderr = child.stderr.take().ok_or_else(|| {
            if is_cancel_requested() {
                HardsubTaskError::Cancelled
            } else {
                HardsubTaskError::Failed("Failed to capture ffmpeg stderr".to_string())
            }
        })?;

    let mut stdout_reader = BufReader::new(stdout).lines();
    let mut stderr_reader = BufReader::new(stderr).lines();

    let mut stdout_done = false;
    let mut stderr_done = false;
    let mut stderr_tail: std::collections::VecDeque<String> = std::collections::VecDeque::with_capacity(35);

    let mut current_speed = String::new();
    let mut current_fps = String::new();
    let mut max_progress: f64 = 0.0;
    let mut last_emit_time: Option<Instant> = None;
    let mut last_emitted_percent: Option<u32> = None;

    while !stdout_done || !stderr_done {
        if session.lock().map(|l| l.cancel_requested).unwrap_or(false) {
            let _ = child.kill().await;
            break;
        }

        tokio::select! {
            res = crate::transcribe::next_line_lossy(&mut stdout_reader), if !stdout_done => {
                match res {
                    Some(line) => {
                        if session.lock().map(|l| l.cancel_requested).unwrap_or(false) {
                            let _ = child.kill().await;
                            break;
                        }

                        let trimmed = line.trim();
                        if let Some((k, v)) = trimmed.split_once('=') {
                            let k = k.trim();
                            let v = v.trim();
                            
                            let parsed_sec = parse_ffmpeg_progress_time(k, v);

                            if let Some(current_sec) = parsed_sec {
                                if total_duration_sec > 0.0 {
                                    let raw_p = (current_sec / total_duration_sec).clamp(0.0, 0.99);
                                    // Enforce strictly monotonic progress (never moves backwards)
                                    max_progress = max_progress.max(raw_p);
                                    let p = max_progress;
                                    let percent = (p * 100.0) as u32;

                                    let now = Instant::now();
                                    let elapsed_since_last_emit = last_emit_time.map(|t| now.duration_since(t));
                                    let percent_changed = last_emitted_percent != Some(percent);

                                    // Throttle IPC events to at most every 150ms or on integer percentage changes
                                    if percent_changed || elapsed_since_last_emit.map_or(true, |d| d >= std::time::Duration::from_millis(150)) {
                                        last_emit_time = Some(now);
                                        last_emitted_percent = Some(percent);

                                        let speed_opt = if !current_speed.is_empty() && current_speed != "N/A" {
                                            Some(current_speed.clone())
                                        } else {
                                            None
                                        };
                                        let fps_opt = if !current_fps.is_empty() && current_fps != "0.00" && current_fps != "N/A" {
                                            Some(current_fps.clone())
                                        } else {
                                            None
                                        };

                                        let mut detail = Vec::new();
                                        if let Some(ref s) = speed_opt {
                                            detail.push(format!("Speed: {}", s));
                                        }
                                        if let Some(ref f) = fps_opt {
                                            detail.push(format!("{} FPS", f));
                                        }

                                        let msg = if !detail.is_empty() {
                                            format!("Rendering Hardsub Video... ({})", detail.join(" | "))
                                        } else {
                                            "Rendering Hardsub Video...".to_string()
                                        };

                                        if !session.lock().map(|l| l.cancel_requested).unwrap_or(false) {
                                            let _ = app.emit("hardsub-status", HardsubProgress {
                                                progress: p,
                                                message: msg,
                                                active: true,
                                                stage: Some("encoding".to_string()),
                                                speed: speed_opt,
                                                fps: fps_opt,
                                            });
                                        }
                                    }
                                }
                            }

                            match k {
                                "speed" => {
                                    current_speed = v.to_string();
                                }
                                "fps" => {
                                    current_fps = v.to_string();
                                }
                                "progress" if v == "end" && !session.lock().map(|l| l.cancel_requested).unwrap_or(false) => {
                                    let _ = app.emit("hardsub-status", HardsubProgress {
                                        progress: 0.99,
                                        message: "Finalizing video export...".to_string(),
                                        active: true,
                                        stage: Some("finalizing".to_string()),
                                        speed: None,
                                        fps: None,
                                    });
                                }
                                _ => {}
                            }
                        }
                    }
                    None => stdout_done = true,
                }
            }
            res = crate::transcribe::next_line_lossy(&mut stderr_reader), if !stderr_done => {
                if session.lock().map(|l| l.cancel_requested).unwrap_or(false) {
                    let _ = child.kill().await;
                    break;
                }
                match res {
                    Some(line) => {
                        if stderr_tail.len() >= 30 {
                            stderr_tail.pop_front();
                        }
                        stderr_tail.push_back(line.clone());
                        logs.log(&app, "FFmpeg", &line);
                    }
                    None => stderr_done = true,
                }
            }
        }
    }

        let status = child.wait().await.map_err(|e| {
            if is_cancel_requested() {
                HardsubTaskError::Cancelled
            } else {
                HardsubTaskError::Failed(format!("ffmpeg execution failed: {}", e))
            }
        })?;

        // Check cancellation requested flag; keep is_running true until
        // HardsubSessionGuard drops so partial-output and .temp.ass cleanup
        // finish before shutdown or a subsequent encode can proceed.
        let was_cancelled = if let Ok(mut lock) = session.lock() {
            let cancelled = lock.cancel_requested;
            lock.child_pid = None;
            cancelled
        } else {
            false
        };

        if was_cancelled {
            return Err(HardsubTaskError::Cancelled);
        }
        if !status.success() {
            let stderr_lines: Vec<String> = stderr_tail.into_iter().collect();
            let error_detail = format_ffmpeg_error(status.code(), &stderr_lines, &settings);
            return Err(HardsubTaskError::Failed(error_detail));
        }

        let duration_ms = start_time.elapsed().as_millis() as u64;

        let output_size_mb = if let Ok(meta) = std::fs::metadata(&settings.output_path) {
            meta.len() as f64 / 1024.0 / 1024.0
        } else {
            0.0
        };

        logs.log(&app, "Hardsub", &format!("Hardsub completed successfully! Saved to: {}", settings.output_path));

        Ok(HardsubResult {
            duration_ms,
            output_path: settings.output_path,
            output_size_mb,
        })
        }.await;

        match task_result {
            Ok(res) => Ok(res),
            Err(HardsubTaskError::Cancelled) => {
                if Path::new(&output_path_for_cleanup).exists() {
                    let _ = std::fs::remove_file(&output_path_for_cleanup);
                    logs.log(&app, "Hardsub", &format!("Removed partial output file: {}", output_path_for_cleanup));
                }
                Err((true, "Hardsubbing cancelled by user.".to_string()))
            }
            Err(HardsubTaskError::Failed(error_detail)) => {
                if Path::new(&output_path_for_cleanup).exists() {
                    let _ = std::fs::remove_file(&output_path_for_cleanup);
                    logs.log(&app, "Hardsub", &format!("Removed partial output file: {}", output_path_for_cleanup));
                }
                logs.log(&app, "Hardsub", &format!("Hardsub encoding failed: {}", error_detail));
                Err((false, error_detail))
            }
        }
    };

    // Emit terminal status only after TempAssCleanupGuard and HardsubSessionGuard
    // have dropped so a subsequent encode started immediately on event arrival sees
    // `is_running == false` and clean temp files.
    match outcome {
        Ok(res) => {
            let _ = app.emit("hardsub-status", HardsubProgress {
                progress: 1.0,
                message: "Hardsub video exported successfully!".to_string(),
                active: false,
                stage: Some("completed".to_string()),
                speed: None,
                fps: None,
            });
            let _ = app.notification().builder().title("Hardsub Completed").body(format!("Video saved to {}", res.output_path)).show();
            Ok(res)
        }
        Err((cancelled, error_detail)) => {
            emit_hardsub_terminal_status(&app, cancelled);
            Err(error_detail)
        }
    }
}
