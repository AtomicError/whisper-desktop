<p align="center">
  <img src="src-tauri/icons/icon.png" alt="Whisper Desktop logo" width="128" height="128">
</p>

<h1 align="center">Whisper Desktop</h1>

<p align="center">
  <strong>Turn audio and video into accurate text and subtitles right on your computer — transcribe, translate, and burn subtitles into video without touching a terminal, setting up Python, or creating a cloud account.</strong>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-GPL--3.0-blue?style=flat-square&color=2d7fff" alt="License GPL-3.0"></a>
  <img src="https://img.shields.io/badge/Platform-Linux%20%7C%20Windows%20%7C%20macOS-orange?style=flat-square&color=0057d9" alt="Platform: Linux, Windows, macOS">
  <img src="https://img.shields.io/badge/Arch-x86__64%20%7C%20ARM64%20%7C%20Universal-green?style=flat-square&color=10b981" alt="Architecture: x86_64, ARM64, Universal">
  <img src="https://img.shields.io/badge/Engine-whisper.cpp%20%2B%20FFmpeg-red?style=flat-square&color=8b5cf6" alt="Engine: whisper.cpp and FFmpeg">
  <img src="https://img.shields.io/badge/Built%20With-Rust%20%26%20Tauri%20v2-purple?style=flat-square&logo=tauri&logoColor=white&color=8b5cf6" alt="Built with Rust and Tauri v2">
</p>

---

## Contents

- [Why Whisper Desktop?](#why-whisper-desktop)
- [What you can do with it](#what-you-can-do-with-it)
- [Screenshots](#screenshots)
- [Quick start](#quick-start)
- [Installing](#installing)
  - [Linux](#linux)
  - [Arch Linux (AUR & Pacman)](#arch-linux-aur--pacman)
  - [Windows](#windows)
  - [macOS](#macos)
- [Requirements & hardware support](#requirements--hardware-support)
  - [Execution backends](#execution-backends)
  - [Choosing a Whisper model](#choosing-a-whisper-model)
- [A tour of the workspaces](#a-tour-of-the-workspaces)
  - [Transcription Studio](#transcription-studio)
  - [Translation Studio](#translation-studio)
  - [Hardsub Studio](#hardsub-studio)
  - [Model Hub](#model-hub)
- [Configuring Whisper](#configuring-whisper)
- [Themes, languages & shortcuts](#themes-languages--shortcuts)
- [Where your files & data live](#where-your-files--data-live)
- [Privacy](#privacy)
- [Troubleshooting](#troubleshooting)
- [Architecture & project layout](#architecture--project-layout)
- [Credits & license](#credits--license)
- [Support & contact](#support--contact)

---

## Why Whisper Desktop?

**Whisper Desktop** is a native desktop app for speech recognition and subtitle creation that runs **entirely on your own machine**.

Under the hood, it brings together two battle-tested open-source engines so you get their speed and accuracy without having to memorize command-line flags:

* **[whisper.cpp](https://github.com/ggml-org/whisper.cpp)** handles speech recognition — the same fast C/C++ engine behind `whisper-cli`.
* **[FFmpeg](https://ffmpeg.org/)** handles media — automatically converting any audio or video file into the 16 kHz mono audio Whisper expects, and rendering styled subtitles back onto your video.

Built with **Rust and Tauri v2**, Whisper Desktop wraps those engines in a clean, responsive workspace: there's no Python environment to wrangle, no background server to start manually, and no account required. Drop in a file, pick a model, and hit start.

**Think of it as three studios in one window:**

1. **Transcription Studio** — Turn audio or video into readable text and subtitle files (`SRT`, `VTT`, `TXT`, `LRC`).
2. **Translation Studio** — Translate existing subtitles into another language while keeping every timestamp intact, using your favorite AI provider or a local LLM.
3. **Hardsub Studio** — Style and permanently burn subtitles into a video with GPU-accelerated FFmpeg and an accurate live preview.

Right alongside them sits the **Model Hub**, which downloads, verifies, and manages Whisper GGML and Silero VAD models for you, plus built-in hardware detection, themes, and activity logs.

---

## What you can do with it

| If you have… | And you want… | Head to… |
|---|---|---|
| A podcast, lecture, interview, or screen recording | Searchable text or timed subtitles | [Transcription Studio](#transcription-studio) |
| A whole folder of recordings | Everything queued and transcribed automatically | [Batch transcription](#batch-transcription) |
| A subtitle file in another language | A natural translation with original timings preserved | [Translation Studio](#translation-studio) |
| A video + a subtitle file | Subtitles permanently burned in so they play anywhere | [Hardsub Studio](#hardsub-studio) |
| Just installed the app | Your first working setup | [Model Hub](#model-hub) (models are downloaded separately) |

---

## Screenshots

<div align="center">
  <img src="assets/screenshots/transcription.png" alt="Transcription Studio" width="48%">
  <img src="assets/screenshots/translation.png" alt="Translation Studio" width="48%">
  <br><br>
  <img src="assets/screenshots/hardsub.png" alt="Hardsub Studio" width="48%">
  <img src="assets/screenshots/models.png" alt="Model Hub" width="48%">
</div>

---

## Quick start

Ready to transcribe your first file? It only takes a few minutes:

1. **Install the app** using the instructions in [Installing](#installing).
2. **Download a model in Model Hub.** To keep the installer lightweight, models aren't bundled — head to **Model Hub** first and grab one. `small` (or `small.en` for English-only audio) is a great everyday starting point. The app shows your detected RAM, CPU cores, and GPU right next to each model to help you pick, and downloads support pause/resume with automatic SHA-256 verification.
3. **Grab a Silero VAD model (optional, 885 KB).** Also in Model Hub — Voice Activity Detection trims out silence before transcription, making runs faster and preventing Whisper from inventing text during long pauses.
4. **Transcribe!** Open **Transcription Studio**, drag in an audio or video file, double-check your settings in the **Transcription Setup** deck (model, backend, spoken language, output formats — `.srt` is on by default, and `.vtt`, `.txt`, or `.lrc` can be toggled right there), and start. Segments will stream into the live viewer as they're recognized.
5. **Save, edit, or keep going.** Files are saved automatically next to your media (or in a custom folder) and can be opened straight from the toolbar. Tweak lines inline, send subtitles to **Translation Studio**, or pass a finished transcription or translation straight into **Hardsub Studio** with one click to burn them into video.

---

## Installing

Grab the latest build for your system from the [Releases](https://github.com/AtomicError/whisper-desktop/releases) page.

> [!TIP]
> **Not sure which edition to pick?**
> * **Universal edition (recommended for most people)** — Includes CPU, Vulkan, and OpenVINO support. Ideal for Intel, AMD, Apple Silicon, and systems without a dedicated NVIDIA GPU.
> * **NVIDIA CUDA edition** — Built specifically for systems with dedicated NVIDIA graphics cards.
> * **Lite edition (unbundled)** — A minimal `-lite` package for Linux and Windows that uses your system-installed `ffmpeg` and `whisper-cli` instead of bundling them.

### Linux

| Distribution / Format | Universal (Default) | NVIDIA CUDA | Lite (System Engines) |
|---|---|---|---|
| **Debian / Ubuntu** | **.deb** (x86_64, ARM64) | **\*-cuda.deb** (x86_64) | **\*-lite.deb** (x86_64) |
| **Fedora / RHEL** | **.rpm** (x86_64, ARM64) | **\*-cuda.rpm** (x86_64) | **\*-lite.rpm** (x86_64) |
| **Arch Linux / Manjaro** | **.pkg.tar.zst** (x86_64, ARM64) | **\*-cuda-\*.pkg.tar.zst** (x86_64) | **\*-lite-\*.pkg.tar.zst** (x86_64) |
| **Any Linux (Portable)** | **.AppImage** (x86_64, ARM64) | **\*-cuda.AppImage** (x86_64) | **\*-lite.AppImage** (x86_64) |

* **Using AppImage?** Make sure to mark the file as executable first (`chmod +x *.AppImage` or via your file manager's properties).

### Arch Linux (AUR & Pacman)

If you're on Arch, you can install the precompiled **Universal** edition directly from the AUR:

```bash
yay -S whisper-desktop-bin
```

If you prefer native Pacman packages — or need the **CUDA** or **Lite** editions — download the `.pkg.tar.zst` package from [Releases](https://github.com/AtomicError/whisper-desktop/releases) and install it with:

```bash
sudo pacman -U <package>.pkg.tar.zst
```

### Windows

| Package Type | Universal (Default) | NVIDIA CUDA | Lite (System Engines) |
|---|---|---|---|
| **Installer (Recommended)** | **.exe** Setup | **\*-cuda-setup.exe** | **\*-lite-setup.exe** |
| **Enterprise / System** | **.msi** Package | **\*_cuda_en-US.msi** | — |
| **Portable (No Install)** | **.zip** Archive | **\*-cuda-portable.zip** | — |

* **Installer:** Automatically checks for and installs the **Microsoft Visual C++ 2015–2022 x64 Redistributable** if it isn't already on your PC.
* **Portable:** Unzip anywhere (even on a USB drive) and run `whisper-desktop.exe` — no admin rights needed.
* **Windows 11 on ARM:** Supported via Prism emulation.

### macOS

Download the universal **.dmg** from [Releases](https://github.com/AtomicError/whisper-desktop/releases), open it, and drag **Whisper Desktop** into `Applications`.

* **One build for all Macs:** Works natively on both **Apple Silicon** (with Metal GPU acceleration) and **Intel** Macs.
* **First-launch Gatekeeper prompt:** Because the app is unnotarized, macOS may ask for confirmation the first time you open it. Just go to **System Settings → Privacy & Security** and click **Open Anyway**.

---

## Requirements & hardware support

| Component | What you need |
|---|---|
| **Operating system** | Linux (x86_64 or ARM64), Windows 10/11 (x64, or ARM64 via Prism), macOS (Apple Silicon & Intel universal build) |
| **Disk space** | Varies by edition (CUDA packages are the largest since they bundle CUDA engines; Lite editions are the smallest). **Models are downloaded separately** and range from 32 MB to 3.1 GB each |
| **Memory (RAM)** | ~390 MB for `tiny` up to ~1.5–3.0 GB for `large`. **8 GB RAM** is plenty for `small` and `medium` |
| **GPU** | Optional — CPU-only works everywhere, while a GPU makes larger models much faster |
| **FFmpeg** | Included in Universal and CUDA editions (you can also switch to a system install in Settings). **Lite** editions require system-installed `ffmpeg` and `whisper-cli` |

### Execution backends

Standard and CUDA packages come with precompiled engines ready to switch at runtime — no extra setup or compiling needed:

| Backend | Works on | Notes |
|---|---|---|
| **Standard** | Any CPU | Reliable universal fallback |
| **Vulkan** | AMD, Intel & NVIDIA GPUs | Cross-platform GPU acceleration |
| **CUDA** | Dedicated NVIDIA GPUs | Included in the dedicated "CUDA edition" packages |
| **OpenVINO** | Intel CPUs, Arc GPUs & iGPUs | Intel-optimized acceleration (x86_64) |
| **Metal** | Apple Silicon | Built into the macOS universal build automatically |

> [!NOTE]
> **Platform coverage:** **CUDA** and **OpenVINO** apply to `x86_64` editions (with CUDA published in dedicated packages for Linux and Windows); **macOS** bundles CPU + Metal, and **Linux ARM64** bundles CPU (NEON) + Vulkan. The backend selector lists every engine regardless of edition and warns you before starting if a selected binary isn't bundled. You can also switch between **Internal** (bundled) and **System** Whisper/FFmpeg binaries anytime under **Settings → App Preferences**.

### Choosing a Whisper model

| Family | Accuracy | Approx. RAM | Best for |
|---|---|---|---|
| `tiny` | Basic | ~390 MB | Quick drafts, older hardware |
| `base` | Fair | ~500 MB | Fast notes, clear speech |
| `small` | Good | ~1.0 GB | Great everyday balance of speed and accuracy |
| `medium` | High | ~1.5 GB | Podcasts, lectures, interviews |
| `large` (incl. `large-v3-turbo`) | Highest | ~1.5–3.0 GB | Challenging audio, heavy accents, technical terms |

> **Tip:** Quantized models (`q5_0`, `q5_1`, `q8_0`) shrink file size and RAM usage by roughly 40–60% with minimal accuracy loss — making `large` models comfortable even on regular laptops. If you only work with English audio, `.en` models are typically 10–15% more accurate than multilingual models of the same size.

---

## A tour of the workspaces

### Transcription Studio

Your home base for turning speech into text. A unified setup deck (**Setup**, **Files**, and **Player** tabs) sits alongside an interactive transcript workspace.

* **Drop in almost anything:** Audio (`mp3`, `wav`, `m4a`, `aac`, `flac`, `ogg`, `opus`, `wma`, `amr`, `3ga`, `aiff`, `aif`, `caf`, `ape`, `alac`, `ac3`, `dts`, `oga`) and video (`mp4`, `mkv`, `avi`, `mov`, `flv`, `webm`, `m4v`, `wmv`, `ts`, `mts`, `m2ts`, `3gp`, `3g2`, `mpeg`, `mpg`, `vob`, `ogv`, `f4v`). Video audio is extracted automatically in the background.
* **Tailor each run:** Pick your Whisper model, backend, spoken language (100 languages or auto-detect), task (transcribe or translate to English), initial prompt (great for names, jargon, and acronyms), Silero VAD toggle, output formats, line-length presets, time slicing (offset & duration), and save location.
* **Outputs:** `.srt` (enabled by default), `.vtt`, `.txt`, and `.lrc` — saved next to your source file or in a custom folder.

**Built-in Companion Media Player & Interactive Editor:**
As segments stream in (with live progress, elapsed time, and speed), you can review and polish everything in place:
* Click any segment or word to jump straight to that moment in the player, featuring an aspect-aware live subtitle overlay with automatic BiDi font selection and bidirectional playback speed cycling.
* Spot uncertain words easily with the **Confidence Review Bar** — adjust the threshold inline and jump between low-confidence words (<kbd>Alt</kbd>+<kbd>↑</kbd> / <kbd>↓</kbd>).
* Edit text inline, split segments at the cursor (`Enter`), merge with the previous line (`Backspace`), delete lines, and undo/redo freely (`Ctrl+Z` / `Ctrl+Shift+Z`).
* Search and filter segments, copy the whole transcript (or filtered view) or a single caption, drag the split-pane resizer (with magnetic snapping), and inspect filterable **Activity Logs** anytime.

#### Batch transcription

Have a folder full of recordings? Switch to the **Files** tab in the setup deck:

* Drag and drop multiple files at once, reorder the queue, or sort by name or duration (with total queue duration shown).
* Track each file's progress (`Pending → Converting → Transcribing → Completed / Failed / Cancelled`).
* Click any finished item to play back and edit its transcript with its own isolated undo history.
* Global transcription settings apply to every item, and jobs run sequentially by design so one bad file won't derail the rest of your queue.

### Translation Studio

Translate `.srt`, `.vtt`, `.lrc`, or `.txt` files into **122 target languages** (searchable by native-script name, English name, or ISO code) while keeping every cue index and millisecond timestamp intact.

* **Flexible views & search:** Switch between Split (side-by-side), Original-only, or Translation-only (`1` / `2` / `3`), and search across both columns with BiDi normalization and diacritic folding.
* **Natural phrasing & safe checkpoints:** Enable the optional **Polish pass** to smooth out literal phrasing into natural subtitle rhythm. Progress is checkpointed per chunk, so even if you cancel partway through, completed cues are preserved.
* **Bring your own AI or run locally:** Works with **OpenAI, Anthropic (Claude), Google Gemini, DeepSeek, Groq**, and any **OpenAI-compatible endpoint** (including **LM Studio, Ollama, and vLLM**). Fetch your provider's model list directly (with free-tier and reasoning models flagged), fine-tune temperature, reasoning effort, custom system prompts, rate limits, and chunk size, and verify setup with **Test Connection**.
* **Seamless handoff & auto-translate:** Turn on **Auto-Transfer to Translation Studio** to automatically translate transcripts when Whisper finishes, then copy the result (`Ctrl+Shift+C`), open the output folder, or send it straight to **Hardsub Studio** with one button.
* **Keychain security:** By default, API keys are stored in your OS keychain (Secret Service / KWallet on Linux, Credential Manager on Windows, Keychain on macOS) rather than plain text settings files, with an option to disable keyring storage per provider.

### Hardsub Studio

Burn subtitles permanently into your video with accurate styling and hardware-accelerated encoding.

* **Supported inputs & output:** Pair any decodable video (`mp4`, `mkv`, `mov`, `webm`, etc.) with `.srt`, `.vtt`, `.ass`, `.ssa`, `.sub`, or `.lrc` subtitles, using the same save-location controls as the other studios.
* **True-to-output video preview:** Streams locally over `127.0.0.1` (ephemeral port + access token) into a player console with fullscreen support (<kbd>Esc</kbd> to exit), precision timecodes, and bidirectional speed cycling. Scrub or pause on any frame to see exactly how `libass`/FFmpeg will render your subtitles — including orientation-aware layout, balanced line wrapping, background boxes, video rotation, and `UAX #9` mixed-script BiDi text.
* **Cue editor:** Browse cues next to the video with active-cue playback highlighting and RTL-aware search; click any cue to jump straight to that moment.
* **Typography & layout:** Choose from bundled cross-platform fonts, toggle **Bold** / *Italic*, customize size, text color, outline color/width, background box opacity/corner radius, and position subtitles with a 9-way alignment grid and a vertical margin offset.
* **Smart hardware encoding & export controls:** Auto-detects **CPU, NVIDIA NVENC, Intel QSV, Linux VA-API, and Apple VideoToolbox** (probing each encoder with a 1-frame test and automatically falling back if one isn't usable). Configure **H.264, H.265, AV1, VP9, or ProRes** across **MP4, MKV, WebM, and MOV**, adjust resolution scaling, speed presets, encoder-native quality (`CRF`, `CQ`, `QSV`, `VA-API QP`, `VideoToolbox %`, `ProRes profile`), and audio codec/bitrate — or pick a quick preset (*Draft, Balanced, High Quality, Ultra / Master*) with a copyable **live FFmpeg command preview** alongside real-time encoding progress, speed, and elapsed time.

### Model Hub

Download, inspect, and manage your local GGML models without leaving the app:

* **34 Whisper models** (`tiny` through `large-v3-turbo`, `.en` variants, `q5_0`/`q5_1`/`q8_0` quantizations, plus `small.en-tdrz` for tiny diarization) and **3 Silero VAD** models (`v5.1.2`, `v6.2.0`, `v6.2.3`) — from 32 MB (`tiny-q5_1`) to 3.1 GB (`large-v3`).
* **Smart hardware recommendations:** Every model card lists disk size, expected RAM/VRAM, speed, accuracy, precision, and language coverage, while the app inspects your RAM, CPU cores, and GPU (`NVIDIA CUDA`, `AMD Vulkan`, `Intel OpenVINO & Vulkan`, or CPU-only) to highlight suitable options.
* **Fast search & download control:** Filter by family, language, or precision, search globally, set your default model, track live download percentage, speed, and ETA, and pause, resume, discard, or delete models from disk anytime.
* **Verified & existing models:** Models are fetched from official Hugging Face repositories (`ggerganov/whisper.cpp`, `ggml-org/whisper-vad`, `akashmjn/tinydiarize-whisper.cpp`, and `ahnad0502/ggml-silero-vad-v6.2.3`) and verified against pinned file sizes and SHA-256 checksums. Already have models from `whisper.cpp`? Point the app to that folder (or place them in `~/whisper.cpp/models`) and they'll be picked up automatically.

---

## Configuring Whisper

All settings are searchable, auto-save as you change them, and include plain-language descriptions of their defaults and when to tweak them. You can also hit **Reset Transcription Settings** to restore transcription defaults without losing your app preferences or AI translation providers.

<details>
<summary><strong>Explore all 8 settings categories &amp; helpful tips</strong></summary>

| Category | What's inside |
|---|---|
| **App Preferences** | Theme (including Monochrome Canvas), interface language, UI scale, confidence highlight threshold, active backend, Whisper & FFmpeg engine sources (Internal / System), models directory, silent update check, minimize-to-tray |
| **Core Transcription** | Spoken language, initial prompt (+ carry across chunks), translate-to-English, DTW word timestamps, CPU threads, processors |
| **Computation** | Max token context (`-1` unlimited, `0` no previous context), max segment length, time offset, duration slice, split on word boundaries, speaker diarization, tiny diarization |
| **Decoding Strategy** | Best-of candidates, beam search size, audio context window, word timestamp / entropy / logprob / no-speech thresholds, temperature and fallback increment, disable fallback, log decoder scores |
| **Outputs** | Toggle SRT, VTT, TXT, and LRC; output directory mode and path |
| **GPU Execution** | GPU device index (multi-GPU systems), OpenVINO target device (GPU or CPU), flash attention |
| **Silero VAD** | Enable/disable, VAD model, speech probability threshold, min/max speech duration, min silence duration, window size, overlap, speech padding |
| **AI Translation** | Auto-translate after transcription, target language, polish pass, API providers, models, temperature & reasoning effort, rate limit, lines per chunk, custom prompts |

**Recommended settings for natural sentence framing (especially `medium` and `large` models):**
Use these settings to keep sentences naturally split, preserve punctuation and capitalization, and avoid clipping opening words:

* **Silero VAD:** Enabled (`ggml-silero-vad-v6.2.3.bin`)
* **Voice Detection Threshold:** `0.35` (`0.45` for noisy or music-heavy audio)
* **Speech Boundary Padding:** `250 ms`
* **Minimum Silence Between Sentences:** `400 ms`
* **Beam Search:** `2`
* **Candidate Variations (Best Of):** `2`
* **Max Segment Length:** `0`

**Good to know:**
* **Engine baseline:** 4 CPU threads, 1 processor, temperature `0` (deterministic decoding) with fallback `0.2 → 1.0`, and Flash Attention enabled.
* **DTW timestamps & flash attention:** Enabling DTW word-level timestamps automatically turns off flash attention, since the two cannot run together.
* **Speaker diarization:** Channel-based diarization (`[SPEAKER 0]` / `[SPEAKER 1]`) requires stereo audio; tiny-diarization requires the `small.en-tdrz` model from Model Hub.
* **Better-looking subtitles:** Keep **Max Segment Length** at `0` (with tuned **Silero VAD** and **Beam Search** `2`) for natural grammatical sentence breaks, and lower **Max Characters Per Line** (e.g., 35–45 characters) for visual line wrapping in `.srt`/`.vtt` exports. Use a non-zero **Max Segment Length** only when you intentionally want strict character-count cue caps.
* **Stopping repetition loops:** If Whisper repeats a phrase, try lowering the max token context, lowering the entropy threshold, or disabling previous-segment context.

</details>

---

## Themes, languages & shortcuts

* **Themes:** Royal Blue (default), Ruby Red, Fiery Orange, Emerald, plus **Monochrome Canvas (Tint-Free)** — all switchable with an instant smooth transition.
* **13 Interface Languages:** English, فارسی (Persian), Español, Français, Deutsch, 简体中文, 日本語, Русский, العربية (Arabic), Português, Italiano, Türkçe, 한국어 — Persian and Arabic switch the entire layout to right-to-left (including the sidebar, modals, and Hardsub Studio subtitle positioning).
* **Desktop polish:** Custom titlebar with native controls, theme-aware right-click context menu, optional minimize-to-tray, silent update checks with a sidebar badge (plus manual checks in **About**), native **Show in Folder**, completion notifications, active-job close confirmation, and quick clipboard copy.

<details>
<summary><strong>Keyboard shortcuts reference</strong> (or press <kbd>?</kbd> anytime inside the app)</summary>

| Scope | Keys | Action |
|---|---|---|
| **Global** | <kbd>/</kbd> or <kbd>Ctrl</kbd>/<kbd>Cmd</kbd> + <kbd>F</kbd> | Search in active view |
| **Global** | <kbd>Ctrl</kbd>/<kbd>Cmd</kbd> + <kbd>+</kbd> / <kbd>-</kbd> / <kbd>0</kbd> | Increase, decrease, or reset UI scale |
| **Global** | <kbd>?</kbd> | Toggle keyboard shortcuts modal |
| **Global** | <kbd>Esc</kbd> | Close a modal, open menu, exit fullscreen video, or clear search |
| **Dropdowns** | <kbd>↑</kbd> <kbd>↓</kbd> <kbd>Home</kbd> <kbd>End</kbd> · <kbd>Enter</kbd>/<kbd>Space</kbd> | Navigate and select in searchable dropdowns |
| **Transcription & Hardsub** | <kbd>Space</kbd> · <kbd>←</kbd>/<kbd>→</kbd> · <kbd>↑</kbd>/<kbd>↓</kbd> | Play/Pause, seek ±5s, adjust volume (±5%) |
| **Transcription Studio** | <kbd>Enter</kbd> · <kbd>Backspace</kbd> · <kbd>Tab</kbd> | Split segment at cursor, merge with previous, jump to next |
| **Transcription Studio** | <kbd>Ctrl</kbd>/<kbd>Cmd</kbd> + <kbd>Z</kbd> / <kbd>Shift</kbd> + <kbd>Z</kbd> | Undo / Redo segment edits |
| **Transcription Studio** | <kbd>Alt</kbd> + <kbd>↑</kbd> / <kbd>↓</kbd> | Jump to previous / next low-confidence word |
| **Translation Studio** | <kbd>Ctrl</kbd>/<kbd>Cmd</kbd> + <kbd>O</kbd> · <kbd>Ctrl</kbd>/<kbd>Cmd</kbd> + <kbd>Enter</kbd> · <kbd>Ctrl</kbd>/<kbd>Cmd</kbd> + <kbd>Shift</kbd> + <kbd>C</kbd> | Open subtitle file, start translation, copy translated output |
| **Translation Studio** | <kbd>1</kbd> / <kbd>2</kbd> / <kbd>3</kbd> · <kbd>↑</kbd>/<kbd>↓</kbd> · <kbd>←</kbd>/<kbd>→</kbd> | Switch view mode (Split/Original/Translated), navigate cues, switch source/target column |
| **Translation Studio** | <kbd>Enter</kbd> / <kbd>Shift</kbd> + <kbd>Enter</kbd> | Next / previous search match |

</details>

---

## Where your files & data live

| What | Where |
|---|---|
| **Models** | `~/whisper-desktop/models` (Linux/macOS) or `%USERPROFILE%\whisper-desktop\models` (Windows). Configurable in Settings; an existing `~/whisper.cpp/models` folder is picked up automatically |
| **Settings** | `$XDG_CONFIG_HOME/whisper-desktop/settings.json` (or `~/.config/...`) · `%APPDATA%\whisper-desktop\settings.json` · `~/Library/Application Support/whisper-desktop/settings.json` |
| **API keys** | Your operating system's keychain by default (Secret Service / KWallet, Credential Manager, or macOS Keychain; optional per provider) |
| **Transcripts & subtitles** | Next to your source media by default, or in a custom folder (falls back to `~/Documents/WhisperOutputs` or temp if the source folder is read-only) |
| **Hardsub video output** | Next to your source video unless you choose another folder |
| **Activity logs** | Kept in memory for the current session (filter, search, copy, or clear anytime) |

---

## Privacy

Your audio, video, and transcripts stay on your machine. Speech recognition, media decoding, and video encoding all happen **100% locally**.

Whisper Desktop only reaches out to the network in three user-initiated cases:

1. **Downloading a model** from Hugging Face when you click Download in Model Hub.
2. **AI translation** (optional) — if you configure a provider, only the subtitle text (plus **Fetch Models** / **Test Connection** requests) is sent to the endpoint *you* chose with *your* API key.
3. **Checking for updates** via the GitHub releases API when startup checks are enabled or when you click check in **About**.

No telemetry, no analytics, no accounts.

---

## Troubleshooting

Before every job, Whisper Desktop verifies that your selected engine binary is present and is a genuine executable for your OS (`ELF`, `PE`, or `Mach-O` header plus plausible file size), catching missing components up front instead of failing mid-run.

| If you see… | Here's how to fix it |
|---|---|
| **"No model file found"** | Open **Model Hub** and download a GGML model first |
| **VAD shows "No Model"** | Download **Silero VAD** (885 KB) from **Model Hub** |
| **"Selected engine binary for *X* was not found"** | Your package doesn't bundle that backend (e.g., CUDA on Universal/ARM64/macOS builds) — switch to **Standard** or **Vulkan** |
| **"FFmpeg was not found"** | Switch **FFmpeg Engine** between Internal (bundled) and System in **Settings**, depending on your edition |
| **Hardsub encoder fails or falls back** | The app tests encoders with a 1-frame encode first; if only CPU is offered, double-check your GPU drivers |
| **Large model is slow or runs out of memory** | Try a quantized variant (`q5_0`/`q8_0`) or a smaller family. `large-v3-turbo` is roughly 4× faster than `large-v3` |
| **Repeated or hallucinated text during pauses** | Enable **Silero VAD**, lower max token context, or lower the entropy threshold |
| **Wrong language detected** | Select the spoken language explicitly instead of auto-detect (it's faster too) |
| **Large models (`medium`, `large-v2`, `large-v3`, `large-v3-turbo`) merge sentences, drop punctuation/caps, or clip starting words** | Use the recommended settings above:<br>• **Silero VAD:** Enabled (`ggml-silero-vad-v6.2.3.bin`)<br>• **Voice Detection Threshold:** `0.35` (`0.45` for noisy/music audio)<br>• **Speech Boundary Padding:** `250 ms`<br>• **Minimum Silence Between Sentences:** `400 ms`<br>• **Beam Search:** `2`<br>• **Candidate Variations (Best Of):** `2`<br>• **Max Segment Length:** `0` |
| **Subtitles are too long to read** | Lower **Max Characters Per Line** in **Settings** (or set **Max Segment Length** if you want hard character-count cue splits) |
| **Slower transcription than expected** | Match **CPU Threads** to your physical cores, set the spoken language explicitly, turn on VAD, and use your best GPU backend |
| **Window scaling looks off on HiDPI** | Adjust **UI Scale & Zoom** in Settings, or press <kbd>Ctrl</kbd>+<kbd>+</kbd> / <kbd>-</kbd> / <kbd>0</kbd> |
| **A job seems stuck** | Check **Activity Logs** for live FFmpeg/Whisper output, or cancel cleanly from the same view |

Still stuck? Feel free to [open an issue](https://github.com/AtomicError/whisper-desktop/issues) and attach the relevant snippet from **Activity Logs**.

---

## Architecture & project layout

For contributors and curious minds, here's how Whisper Desktop is put together under the hood:

<details>
<summary><strong>Architecture diagram &amp; backend overview</strong></summary>

```mermaid
graph TD
    A[Interface - HTML / CSS / TypeScript] -->|Tauri IPC| B(Tauri core - Rust)
    B -->|Process orchestration| C[whisper-cli - whisper.cpp]
    B -->|Audio extraction and hardsub encoding| G[FFmpeg]
    B -->|Local media server on 127.0.0.1| K[Video preview]
    C -->|CPU / Vulkan / CUDA / OpenVINO / Metal| E[Hardware acceleration]
    F[(GGML models on disk)] -.->|Loaded by| C
    D[(SHA-256 verified downloads)] -->|Hugging Face| F
    I[(OS keychain)] -.->|API keys| B
    J[OpenAI / Claude / Gemini / DeepSeek / Groq / local LLM] -.->|Optional subtitle translation| B
    L[Hardware detection: sysinfo + GPU probes] -->|RAM, CPU cores, GPU| B
```

The UI never invokes engines directly: every action passes through Rust commands, which assemble argument lists, spawn `ffmpeg`/`whisper-cli`, stream output back to the frontend, and manage global state. Hardware detection reads total RAM and CPU cores via `sysinfo` and identifies your GPU (`nvidia-smi`, `lspci`/DRM sysfs checks on Linux, `Win32_VideoController` on Windows, or Apple Silicon on macOS) to power Model Hub recommendations.

</details>

<details>
<summary><strong>Project folder layout</strong></summary>

```
whisper-desktop/
├── src/                                   # Frontend
│   ├── index.html                         # Application shell
│   ├── main.ts                            # UI state, i18n wiring, Tauri IPC bridge
│   ├── styles.css                         # Main stylesheet entry
│   ├── rtl.css                            # Right-to-left layout overrides
│   ├── styles/                            # Modular CSS (base/, components/, views/)
│   ├── views/                             # View templates (transcribe, translate, hardsub, models, settings, logs)
│   ├── components/                        # Shared modals and splash screen
│   ├── modules/                           # Feature controllers (companionPlayer, transcriptViewer, batchProcessor, modelHub, settingsManager, etc.)
│   ├── hardsub.ts                         # Hardsub preview renderer and cue editor controller
│   ├── hardsubLayout.ts                   # Bidi-aware run layout shared by preview and burn-in
│   ├── translationStudio.ts               # Subtitle parsing, chunking, dual-pane search, and translation UI
│   ├── modelRecommender.ts                # Hardware-aware Whisper model recommendations for Model Hub
│   ├── languages.ts, languageSelect.ts    # 100 Whisper languages, 122 translation targets, searchable dropdown
│   ├── i18n/, locales/                    # Interface language registry, text direction, and 13 translations
│   └── fonts/                             # Bundled offline fonts (Inter, Vazirmatn, etc.)
├── assets/screenshots/                    # Images used by this README
├── src-tauri/                             # Rust / Tauri backend
│   ├── src/
│   │   ├── main.rs                        # Tauri builder, plugins, global state, commands, startup checks
│   │   ├── lib.rs                         # Minimal mobile/default Tauri entry stub
│   │   ├── transcribe.rs                  # Audio extraction and whisper-cli orchestration
│   │   ├── hardsub.rs                     # Subtitle burn-in, encoder probing, font handling
│   │   ├── media_preview.rs               # Media probing for companion & hardsub players
│   │   ├── video_server.rs                # Loopback streaming server for the video preview
│   │   ├── whisper_resolver.rs            # Bundled vs system whisper-cli resolution
│   │   ├── ffmpeg_resolver.rs             # Bundled vs system FFmpeg resolution
│   │   ├── downloader.rs                  # Streaming model downloads with size + SHA-256 pinning
│   │   ├── settings.rs                    # settings.json persistence, defaults, migration
│   │   ├── hardware.rs                    # System specs (RAM, CPU) and GPU hardware detection
│   │   ├── logger.rs                      # In-memory activity log ring buffer
│   │   ├── builder.rs                     # Validates bundled engine binaries at startup
│   │   └── translation/                   # Provider clients, chunking, checkpoints, and formatting
│   ├── resources/                         # Engine placeholders (real binaries injected by CI) + fonts
│   ├── windows/hooks.nsh                  # NSIS hook: VC++ redistributable
│   ├── capabilities/, permissions/        # Tauri v2 permission scopes
│   ├── icons/                             # Application icons
│   ├── tauri.conf.json                    # Full bundle configuration
│   ├── tauri.lite.conf.json               # Lite (unbundled) bundle configuration
│   └── tauri.windows.conf.json            # Windows-specific bundle configuration
├── .github/workflows/build.yml            # Builds engines, packages (Universal, CUDA, Lite), and publishes releases
└── README.md
```

</details>

---

## Credits & license

Whisper Desktop stands on the shoulders of these fantastic open-source projects:

* **[whisper.cpp](https://github.com/ggml-org/whisper.cpp)** (MIT) by Georgi Gerganov and contributors — the speech recognition engine powering transcription.
* **[FFmpeg](https://ffmpeg.org/)** — media decoding, audio extraction, and video encoding. Bundled static builds (GPL) come from [BtbN/FFmpeg-Builds](https://github.com/BtbN/FFmpeg-Builds) (Linux), [gyan.dev](https://www.gyan.dev/ffmpeg/builds/) (Windows), and [eugeneware/ffmpeg-static](https://github.com/eugeneware/ffmpeg-static) (macOS).
* **Bundled fonts:** Inter, Roboto, Outfit, JetBrains Mono, Lora, Montserrat, Vazirmatn, Shabnam, Samim, and Sahel, redistributed under their respective upstream licenses.
* **Model hosting:** Thanks to everyone maintaining the models on [Hugging Face](https://huggingface.co/ggerganov/whisper.cpp) that make one-click in-app downloads possible.

Licensed under the **[GNU General Public License v3.0 or later](LICENSE)** (note that the bundled FFmpeg builds in `src-tauri/resources/` are also GPL, which aligns with this license if you redistribute the app).

---

## Support & contact

If Whisper Desktop saves you time or you'd like to support ongoing development and maintenance, contributions are always appreciated:

* **TRON (TRX / TRC20):**
  ```text
  TDXH4vErrWunXfd6nHJX5mTNr4uHuPD1im
  ```

Have a question, idea, or bug report? Reach out anytime:

* **Telegram:** [@AtomicError](https://t.me/AtomicError)
* **GitHub Issues:** [Report a bug or request a feature](https://github.com/AtomicError/whisper-desktop/issues)
