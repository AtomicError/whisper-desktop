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

Under the hood, it brings together two battle-tested open-source engines without requiring command-line flags:

* **[whisper.cpp](https://github.com/ggml-org/whisper.cpp)** — handles speech recognition using the same fast C/C++ engine behind `whisper-cli`.
* **[FFmpeg](https://ffmpeg.org/)** — converts audio and video into 16 kHz mono audio for Whisper, and renders styled subtitles onto video.

Built with **Rust and Tauri v2**, **Whisper Desktop** requires no Python environment to configure, no background server to manage, and no account.

**Three studios in one window:**

1. **Transcription Studio** — Turn audio or video into readable text and timed subtitles (`SRT`, `VTT`, `TXT`, `LRC`).
2. **Translation Studio** — Translate existing subtitles into another language while keeping every timestamp intact, using a cloud AI provider or a local LLM.
3. **Hardsub Studio** — Style and permanently burn subtitles into video with GPU-accelerated FFmpeg and an accurate live preview.

Alongside them sits **Model Hub**, which downloads, verifies, and manages Whisper GGML and Silero VAD models with built-in hardware detection, themes, and activity logs.

---

## What you can do with it

| If you have… | And you want… | Head to… |
|---|---|---|
| A podcast, lecture, interview, or screen recording | Searchable text or timed subtitles | [Transcription Studio](#transcription-studio) |
| A whole folder of recordings | Everything queued and transcribed sequentially | [Batch transcription](#batch-transcription) |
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

Get your first transcription running in a few minutes:

1. **Install the app** using the instructions in [Installing](#installing).
2. **Download a model in Model Hub** (models aren't bundled to keep the installer lightweight):
   * `small` (or `small.en` for English-only audio) is a great everyday starting point.
   * Compare your detected RAM, CPU cores, and GPU shown next to each model.
   * Downloads support pause/resume and automatic SHA-256 verification.
3. **Grab a Silero VAD model (optional, 885 KB):**
   * Available in **Model Hub**.
   * Trims silence before transcription to speed up runs and prevent hallucinated text during long pauses.
4. **Transcribe in Transcription Studio:**
   * Drag in an audio or video file.
   * Check your **Model**, **Backend**, and **Spoken Language** in the **Transcription Setup** deck.
   * Toggle output formats (`.srt` is enabled by default; `.vtt`, `.txt`, and `.lrc` are one click away).
   * Click start — segments stream into the live viewer as they are recognized.
5. **Save, edit, or continue:**
   * Files save automatically next to your media (or in a custom folder) and can be opened from the toolbar.
   * Tweak lines inline in the transcript editor.
   * Send subtitles straight to **Translation Studio** or **Hardsub Studio** in one click.

---

## Installing

Grab the latest build for your system from the [Releases](https://github.com/AtomicError/whisper-desktop/releases) page.

> [!TIP]
> **Which edition should you pick?**
> * **Universal edition (recommended)** — Includes CPU, Vulkan, and OpenVINO support for Intel, AMD, Apple Silicon, and systems without a dedicated NVIDIA GPU.
> * **NVIDIA CUDA edition** — Built specifically for systems with dedicated NVIDIA graphics cards.
> * **Lite edition (unbundled)** — Minimal `-lite` package for Linux and Windows that uses your system-installed `ffmpeg` and `whisper-cli`.

### Linux

| Distribution / Format | Universal (Default) | NVIDIA CUDA | Lite (System Engines) |
|---|---|---|---|
| **Debian / Ubuntu** | **.deb** (x86_64, ARM64) | **\*-cuda.deb** (x86_64) | **\*-lite.deb** (x86_64) |
| **Fedora / RHEL** | **.rpm** (x86_64, ARM64) | **\*-cuda.rpm** (x86_64) | **\*-lite.rpm** (x86_64) |
| **Arch Linux / Manjaro** | **.pkg.tar.zst** (x86_64, ARM64) | **\*-cuda-\*.pkg.tar.zst** (x86_64) | **\*-lite-\*.pkg.tar.zst** (x86_64) |
| **Any Linux (Portable)** | **.AppImage** (x86_64, ARM64) | **\*-cuda.AppImage** (x86_64) | **\*-lite.AppImage** (x86_64) |

* **Using AppImage?** Mark the file as executable first (`chmod +x *.AppImage` or via your file manager's properties).

### Arch Linux (AUR & Pacman)

Install the precompiled **Universal** edition directly from the AUR:

```bash
yay -S whisper-desktop-bin
```

For native Pacman packages — or the **CUDA** and **Lite** editions — download the `.pkg.tar.zst` package from [Releases](https://github.com/AtomicError/whisper-desktop/releases) and install it:

```bash
sudo pacman -U <package>.pkg.tar.zst
```

### Windows

| Package Type | Universal (Default) | NVIDIA CUDA | Lite (System Engines) |
|---|---|---|---|
| **Installer (Recommended)** | **.exe** Setup | **\*-cuda-setup.exe** | **\*-lite-setup.exe** |
| **Enterprise / System** | **.msi** Package | **\*_cuda_en-US.msi** | — |
| **Portable (No Install)** | **.zip** Archive | **\*-cuda-portable.zip** | — |

* **Installer:** Automatically checks for and installs the **Microsoft Visual C++ 2015–2022 x64 Redistributable** if missing.
* **Portable:** Unzip anywhere (even on a USB drive) and run `whisper-desktop.exe` — no admin rights needed.
* **Windows 11 on ARM:** Supported via Prism emulation.

### macOS

Download the universal **.dmg** from [Releases](https://github.com/AtomicError/whisper-desktop/releases), open it, and drag **Whisper Desktop** into `Applications`.

* **One build for all Macs:** Runs natively on both **Apple Silicon** (Metal GPU acceleration) and **Intel** Macs.
* **First-launch Gatekeeper prompt:** Since the app is unnotarized, open **System Settings → Privacy & Security** and click **Open Anyway** on first launch.

---

## Requirements & hardware support

* **Operating system:** Linux (`x86_64` / `ARM64`), Windows 10/11 (`x64`, or `ARM64` via Prism), macOS (Apple Silicon & Intel universal)
* **Disk space:**
  * App size varies by edition (CUDA is largest, Lite is smallest)
  * Models download separately (`32 MB` to `3.1 GB` each)
* **Memory (RAM):** `~390 MB` for `tiny` up to `~1.5–3.0 GB` for `large` (`8 GB` RAM is plenty for `small` and `medium`)
* **GPU:** Optional — CPU works everywhere, while a GPU accelerates larger models significantly
* **FFmpeg & engines:**
  * **Universal & CUDA editions:** Bundle `ffmpeg` and `whisper-cli` (switchable to system installs in Settings)
  * **Lite editions:** Require system-installed `ffmpeg` and `whisper-cli`

### Execution backends

Standard and CUDA packages include precompiled engines ready to switch at runtime — no compiling or manual setup needed:

| Backend | Works on | Notes |
|---|---|---|
| **Standard** | Any CPU | Reliable universal fallback |
| **Vulkan** | AMD, Intel & NVIDIA GPUs | Cross-platform GPU acceleration |
| **CUDA** | Dedicated NVIDIA GPUs | Included in dedicated CUDA editions |
| **OpenVINO** | Intel CPUs, Arc GPUs & iGPUs | Intel-optimized acceleration (`x86_64`) |
| **Metal** | Apple Silicon | Built into the macOS universal build |

> [!NOTE]
> **Platform coverage:**
> * **x86_64 (Linux & Windows):** CPU, Vulkan, and OpenVINO (plus CUDA in dedicated CUDA packages)
> * **macOS:** CPU and Metal (universal build)
> * **Linux ARM64:** CPU (NEON) and Vulkan
> * **Pre-flight check:** The backend selector lists all engines regardless of edition and warns before starting if a selected binary isn't bundled
> * **Engine source:** Switch between **Internal** (bundled) and **System** Whisper/FFmpeg binaries anytime under **Settings → App Preferences**

### Choosing a Whisper model

| Family | Accuracy | Approx. RAM | Best for |
|---|---|---|---|
| `tiny` | Basic | ~390 MB | Quick drafts, older hardware |
| `base` | Fair | ~500 MB | Fast notes, clear speech |
| `small` | Good | ~1.0 GB | Everyday balance of speed and accuracy |
| `medium` | High | ~1.5 GB | Podcasts, lectures, interviews |
| `large` (incl. `large-v3-turbo`) | Highest | ~1.5–3.0 GB | Challenging audio, accents, technical terms |

> [!TIP]
> * **Quantized models (`q5_0`, `q5_1`, `q8_0`):** Shrink disk size and RAM usage by roughly 40–60% with minimal accuracy loss, making `large` models comfortable on standard laptops.
> * **English-only (`.en`) models:** Typically 10–15% more accurate than multilingual models of the same size when working exclusively with English audio.

---

## A tour of the workspaces

### Transcription Studio

Your home base for turning speech into text. A unified setup deck (**Setup**, **Files**, and **Player** tabs) sits alongside an interactive transcript workspace.

#### Supported inputs & outputs
Video audio is extracted automatically in the background before transcription.

* **Audio:** `mp3`, `wav`, `m4a`, `aac`, `flac`, `ogg`, `opus`, `wma`, `amr`, `3ga`, `aiff`, `aif`, `caf`, `ape`, `alac`, `ac3`, `dts`, `oga`
* **Video:** `mp4`, `mkv`, `avi`, `mov`, `flv`, `webm`, `m4v`, `wmv`, `ts`, `mts`, `m2ts`, `3gp`, `3g2`, `mpeg`, `mpg`, `vob`, `ogv`, `f4v`
* **Outputs:** `.srt` *(enabled by default)*, `.vtt`, `.txt`, and `.lrc`

#### Run configuration
Customize every transcription run directly from the setup deck:

* **Model & backend:** Choose your GGML model and execution engine
* **Spoken language:** Pick from 100 languages or leave on auto-detect
* **Task:** Transcribe in the original language or translate speech to English
* **Initial prompt:** Guide spelling for names, domain jargon, and acronyms
* **Silero VAD:** Toggle voice activity detection before decoding
* **Line-length presets:** Control caption wrapping for exported subtitles
* **Time slicing:** Process a specific slice using start offset and duration
* **Save location:** Save beside the source media or in a custom folder

#### Companion media player & interactive editor
As segments stream in with live progress, elapsed time, and speed, you can review and polish everything in place:

* **Click-to-seek:** Click any segment or word to jump straight to that moment in the player
* **Live subtitle overlay:** Aspect-aware overlay with automatic BiDi font selection and bidirectional playback speed cycling
* **Confidence Review Bar:** Adjust the threshold inline and jump between low-confidence words (<kbd>Alt</kbd> + <kbd>↑</kbd> / <kbd>↓</kbd>)
* **Inline editing:** Edit text directly, split at the cursor (<kbd>Enter</kbd>), merge with the previous line (<kbd>Backspace</kbd>), or delete lines
* **Undo & redo:** Full edit history via <kbd>Ctrl</kbd>/<kbd>Cmd</kbd> + <kbd>Z</kbd> / <kbd>Ctrl</kbd>/<kbd>Cmd</kbd> + <kbd>Shift</kbd> + <kbd>Z</kbd>
* **Search & copy:** Search/filter segments and copy the full transcript, filtered view, or a single caption
* **Workspace layout & logs:** Drag the split-pane resizer (with magnetic snapping) and inspect filterable **Activity Logs** anytime

#### Batch transcription
Switch to the **Files** tab in the setup deck when processing a folder of recordings:

* **Queue management:** Drag and drop multiple files, reorder manually, or sort by name or duration (with total queue duration shown)
* **Live job status:** Track each item through `Pending → Converting → Transcribing → Completed / Failed / Cancelled`
* **Per-item review:** Click any finished file to play back and edit its transcript with an isolated undo history
* **Sequential execution:** Global transcription settings apply to every item, and jobs run sequentially so one bad file won't derail the queue

---

### Translation Studio

Translate `.srt`, `.vtt`, `.lrc`, or `.txt` files into **122 target languages** (searchable by native script, English name, or ISO code) while keeping every cue index and millisecond timestamp intact.

#### Views, search & refinement
* **View modes:** Switch between Split (side-by-side), Original-only, and Translation-only (<kbd>1</kbd> / <kbd>2</kbd> / <kbd>3</kbd>)
* **Bilingual search:** Search across both columns with BiDi normalization and diacritic folding
* **Polish pass:** Optional refinement pass that smooths literal phrasing into natural subtitle rhythm
* **Chunk checkpoints:** Saves progress per chunk so completed cues are preserved if you cancel partway through

#### AI providers & model controls
* **Cloud providers:** OpenAI, Anthropic (Claude), Google Gemini, DeepSeek, and Groq
* **Local & custom endpoints:** Any OpenAI-compatible endpoint, including LM Studio, Ollama, and vLLM
* **Model discovery:** Fetch your provider's available models directly (free-tier and reasoning models flagged)
* **Tuning controls:** Adjust temperature, reasoning effort, custom system prompts, rate limits, and chunk size
* **Connection check:** Verify your setup before translating with **Test Connection**

#### Workflow handoff & key security
* **Auto-Transfer:** Enable **Auto-Transfer to Translation Studio** to translate automatically as soon as Whisper finishes
* **Quick actions:** Copy the result (<kbd>Ctrl</kbd>/<kbd>Cmd</kbd> + <kbd>Shift</kbd> + <kbd>C</kbd>), open the output folder, or send straight to **Hardsub Studio** with one button
* **OS keychain storage:** API keys stay in your OS keychain by default (optional per provider):
  * **Linux:** Secret Service / KWallet
  * **Windows:** Credential Manager
  * **macOS:** Keychain

---

### Hardsub Studio

Burn subtitles permanently into your video with accurate styling and hardware-accelerated encoding.

#### Supported inputs & outputs
* **Video:** Any FFmpeg-decodable video (`mp4`, `mkv`, `mov`, `webm`, etc.)
* **Subtitles:** `.srt`, `.vtt`, `.ass`, `.ssa`, `.sub`, `.lrc`
* **Save location:** Uses the same source-folder or custom-folder controls as the other studios

#### True-to-output video preview
Streams locally over `127.0.0.1` (ephemeral port + access token) into a player console. Scrub or pause on any frame to see exactly how `libass`/FFmpeg will render your subtitles before exporting:

* **Player controls:** Fullscreen (<kbd>Esc</kbd> to exit), precision timecodes, and bidirectional speed cycling
* **Orientation & rotation:** Matches source video rotation and orientation-aware layout
* **Text & BiDi rendering:** Balanced line wrapping and `UAX #9` mixed-script BiDi text
* **Background boxes:** Previews exact box opacity and corner radius
* **Cue editor:** Browse cues beside the video with active-cue highlighting, RTL-aware search, and click-to-seek

#### Typography & layout
* **Fonts & weight:** Pick from bundled cross-platform fonts and toggle **Bold** / *Italic*
* **Text appearance:** Customize size, text color, outline color, and outline width
* **Background box:** Adjust box opacity and corner radius
* **Positioning:** Place subtitles with a 9-way alignment grid and vertical margin offset

#### Hardware encoding & export
* **Auto-detected encoders:** CPU, NVIDIA NVENC, Intel QSV, Linux VA-API, and Apple VideoToolbox
* **1-frame encoder probe:** Tests each hardware encoder before starting and falls back automatically if unavailable
* **Video codecs:** H.264, H.265, AV1, VP9, and ProRes
* **Output containers:** MP4, MKV, WebM, and MOV
* **Resolution & speed:** Output resolution scaling and encoder speed presets
* **Encoder-native quality:** `CRF`, `CQ`, `QSV`, `VA-API QP`, `VideoToolbox %`, and `ProRes profile`
* **Audio options:** Configurable audio codec and bitrate
* **Quick presets:** *Draft*, *Balanced*, *High Quality*, and *Ultra / Master*
* **FFmpeg command preview:** Copyable live command reflecting your export settings
* **Progress telemetry:** Real-time encoding progress, speed, and elapsed time

---

### Model Hub

Download, inspect, and manage your local GGML models without leaving the app.

#### Available catalog
* **34 Whisper models:** `tiny` through `large-v3-turbo`, `.en` variants, `q5_0` / `q5_1` / `q8_0` quantizations, plus `small.en-tdrz` for tiny diarization
* **3 Silero VAD models:** `v5.1.2`, `v6.2.0`, and `v6.2.3`
* **Size range:** From `32 MB` (`tiny-q5_1`) up to `3.1 GB` (`large-v3`)

#### Hardware-aware recommendations
* **Model cards:** List disk size, expected RAM/VRAM, speed, accuracy, precision, and language coverage
* **Hardware detection:** Inspects RAM, CPU cores, and GPU (`NVIDIA CUDA`, `AMD Vulkan`, `Intel OpenVINO & Vulkan`, or CPU-only) to highlight suitable models

#### Search, downloads & verification
* **Filter & search:** Filter by family, language, or precision, search globally, and set your default model
* **Download controls:** Track live percentage, speed, and ETA with pause, resume, discard, and disk deletion
* **Integrity verification:** Checks pinned file sizes and SHA-256 checksums automatically
* **Official Hugging Face sources:**
  * `ggerganov/whisper.cpp`
  * `ggml-org/whisper-vad`
  * `akashmjn/tinydiarize-whisper.cpp`
  * `ahnad0502/ggml-silero-vad-v6.2.3`
* **Existing models:** Point Settings to an existing `whisper.cpp` folder (or place files in `~/whisper.cpp/models`) to detect them automatically

---

## Configuring Whisper

All settings are searchable, auto-save as you change them, and include plain-language descriptions of their defaults and when to tweak them. Hit **Reset Transcription Settings** anytime to restore transcription defaults without losing your app preferences or AI translation providers.

### Recommended settings for natural sentence framing

For `medium` and `large` models (`large-v2`, `large-v3`, `large-v3-turbo`), use these defaults to keep sentences naturally split, preserve punctuation and capitalization, and avoid clipping opening words:

* **Silero VAD:** Enabled (`ggml-silero-vad-v6.2.3.bin`)
* **Voice Detection Threshold:** `0.35` (`0.45` for noisy or music-heavy audio)
* **Speech Boundary Padding:** `250 ms`
* **Minimum Silence Between Sentences:** `400 ms`
* **Beam Search:** `2`
* **Candidate Variations (Best Of):** `2`
* **Max Segment Length:** `0`

### Good to know

#### Engine baseline
* **CPU Threads:** `4`
* **Processors:** `1`
* **Temperature:** `0` (deterministic decoding) with fallback `0.2 → 1.0`
* **Flash Attention:** Enabled

#### DTW timestamps & Flash Attention
Enabling DTW word-level timestamps automatically turns off Flash Attention, since the two cannot run together.

#### Speaker diarization
* **Channel-based (`[SPEAKER 0]` / `[SPEAKER 1]`):** Requires stereo audio
* **Tiny diarization:** Requires the `small.en-tdrz` model from Model Hub

#### Better-looking subtitles
* **Max Segment Length (`0`):** Keep at `0` (with tuned **Silero VAD** and **Beam Search** `2`) for natural grammatical sentence breaks
* **Max Characters Per Line (`35–45`):** Lower this for clean visual line wrapping in `.srt` / `.vtt` exports
* **Non-zero Max Segment Length:** Only use when you intentionally want strict character-count cue caps

#### Stopping repetition loops
If Whisper repeats a phrase, try adjusting one of these settings:
* Lower **Max Token Context**
* Lower **Entropy Threshold**
* Disable previous-segment context

<details>
<summary><strong>Explore all 8 settings categories</strong></summary>

#### 1. App Preferences
* **Appearance:** Theme (including Monochrome Canvas), interface language, UI scale, and confidence highlight threshold
* **Engines & paths:** Active backend, Whisper & FFmpeg engine sources (Internal / System), and models directory
* **Desktop behavior:** Silent update checks and minimize-to-tray

#### 2. Core Transcription
* **Language & task:** Spoken language, initial prompt (+ carry across chunks), and translate-to-English
* **Precision & parallelism:** DTW word timestamps, CPU threads, and processors

#### 3. Computation
* **Context & slicing:** Max token context (`-1` unlimited, `0` no previous context), time offset, and duration slice
* **Segmentation & speakers:** Max segment length, split on word boundaries, speaker diarization, and tiny diarization

#### 4. Decoding Strategy
* **Search:** Best-of candidates, beam search size, and audio context window
* **Thresholds:** Word timestamp, entropy, logprob, and no-speech thresholds
* **Sampling & logging:** Temperature, fallback increment, disable fallback, and log decoder scores

#### 5. Outputs
* **Formats:** Toggle `.srt`, `.vtt`, `.txt`, and `.lrc`
* **Destination:** Output directory mode and custom path

#### 6. GPU Execution
* **Device selection:** GPU device index (multi-GPU systems) and OpenVINO target device (GPU or CPU)
* **Optimization:** Flash Attention toggle

#### 7. Silero VAD
* **Model & toggle:** Enable/disable VAD and choose the VAD model
* **Sensitivity & timing:** Speech probability threshold, min/max speech duration, min silence duration, window size, overlap, and speech padding

#### 8. AI Translation
* **Automation & flow:** Auto-translate after transcription, target language, and polish pass
* **Provider & tuning:** API providers, models, temperature, reasoning effort, rate limit, lines per chunk, and custom prompts

</details>

---

## Themes, languages & shortcuts

### Themes
Switch cleanly with an instant smooth transition between **Royal Blue** *(default)*, **Ruby Red**, **Fiery Orange**, **Emerald**, and **Monochrome Canvas** *(tint-free)*.

### 13 Interface Languages
**Persian** and **Arabic** automatically mirror the entire layout right-to-left (including the sidebar, modals, and Hardsub Studio subtitle positioning):

English · فارسی · Español · Français · Deutsch · 简体中文 · 日本語 · Русский · العربية · Português · Italiano · Türkçe · 한국어

### Desktop polish
* **Custom titlebar:** Native window controls
* **Context menu:** Theme-aware right-click menu
* **System tray:** Optional minimize-to-tray behavior
* **Updates:** Silent update checks with a sidebar badge (plus manual checks in **About**)
* **File explorer:** Native **Show in Folder** action
* **Job safety:** Completion notifications and active-job close confirmation
* **Clipboard:** Quick clipboard copy across workspaces

<details>
<summary><strong>Keyboard shortcuts reference</strong> (or press <kbd>?</kbd> anytime inside the app)</summary>

| Scope | Keys | Action |
|---|---|---|
| **Global** | <kbd>/</kbd> or <kbd>Ctrl</kbd>/<kbd>Cmd</kbd> + <kbd>F</kbd> | Search in active view |
| **Global** | <kbd>Ctrl</kbd>/<kbd>Cmd</kbd> + <kbd>+</kbd> / <kbd>-</kbd> / <kbd>0</kbd> | Increase, decrease, or reset UI scale |
| **Global** | <kbd>?</kbd> | Toggle keyboard shortcuts modal |
| **Global** | <kbd>Esc</kbd> | Close modal, close menu, exit fullscreen video, or clear search |
| **Dropdowns** | <kbd>↑</kbd> / <kbd>↓</kbd> / <kbd>Home</kbd> / <kbd>End</kbd> | Navigate options |
| **Dropdowns** | <kbd>Enter</kbd> / <kbd>Space</kbd> | Select highlighted option |
| **Players** | <kbd>Space</kbd> | Play / Pause |
| **Players** | <kbd>←</kbd> / <kbd>→</kbd> | Seek ±5 seconds |
| **Players** | <kbd>↑</kbd> / <kbd>↓</kbd> | Adjust volume (±5%) |
| **Transcription Studio** | <kbd>Enter</kbd> | Split segment at cursor |
| **Transcription Studio** | <kbd>Backspace</kbd> | Merge with previous segment |
| **Transcription Studio** | <kbd>Tab</kbd> | Jump to next segment |
| **Transcription Studio** | <kbd>Ctrl</kbd>/<kbd>Cmd</kbd> + <kbd>Z</kbd> | Undo segment edit |
| **Transcription Studio** | <kbd>Ctrl</kbd>/<kbd>Cmd</kbd> + <kbd>Shift</kbd> + <kbd>Z</kbd> | Redo segment edit |
| **Transcription Studio** | <kbd>Alt</kbd> + <kbd>↑</kbd> / <kbd>↓</kbd> | Jump to previous / next low-confidence word |
| **Translation Studio** | <kbd>Ctrl</kbd>/<kbd>Cmd</kbd> + <kbd>O</kbd> | Open subtitle file |
| **Translation Studio** | <kbd>Ctrl</kbd>/<kbd>Cmd</kbd> + <kbd>Enter</kbd> | Start translation |
| **Translation Studio** | <kbd>Ctrl</kbd>/<kbd>Cmd</kbd> + <kbd>Shift</kbd> + <kbd>C</kbd> | Copy translated output |
| **Translation Studio** | <kbd>1</kbd> / <kbd>2</kbd> / <kbd>3</kbd> | Switch view mode (Split / Original / Translated) |
| **Translation Studio** | <kbd>↑</kbd> / <kbd>↓</kbd> | Navigate cues |
| **Translation Studio** | <kbd>←</kbd> / <kbd>→</kbd> | Switch between source and target columns |
| **Translation Studio** | <kbd>Enter</kbd> / <kbd>Shift</kbd> + <kbd>Enter</kbd> | Next / previous search match |

</details>

---

## Where your files & data live

* **Models:**
  * **Linux / macOS:** `~/whisper-desktop/models`
  * **Windows:** `%USERPROFILE%\whisper-desktop\models`
  * Configurable in **Settings**; an existing `~/whisper.cpp/models` folder is picked up automatically
* **Settings (`settings.json`):**
  * **Linux:** `$XDG_CONFIG_HOME/whisper-desktop/settings.json` (or `~/.config/whisper-desktop/settings.json`)
  * **Windows:** `%APPDATA%\whisper-desktop\settings.json`
  * **macOS:** `~/Library/Application Support/whisper-desktop/settings.json`
* **API keys:** Stored in your OS keychain by default (optional per provider):
  * **Linux:** Secret Service / KWallet
  * **Windows:** Credential Manager
  * **macOS:** Keychain
* **Transcripts & subtitles:** Saved next to your source media by default, or in a custom folder (falls back to `~/Documents/WhisperOutputs` or temp if the source folder is read-only)
* **Hardsub video output:** Saved next to your source video unless you choose another folder
* **Activity logs:** Kept in memory for the current session (filter, search, copy, or clear anytime)

---

## Privacy

Your audio, video, and transcripts stay on your machine. Speech recognition, media decoding, and video encoding all happen **100% locally**.

Whisper Desktop only reaches out to the network in three user-initiated cases:

1. **Downloading a model** from Hugging Face when you click Download in **Model Hub**.
2. **AI translation** (optional) — if you configure a provider, only subtitle text (plus **Fetch Models** / **Test Connection** requests) is sent to the endpoint *you* chose with *your* API key.
3. **Checking for updates** via the GitHub releases API when startup checks are enabled or when you click check in **About**.

No telemetry, no analytics, no accounts.

---

## Troubleshooting

Before every job, Whisper Desktop verifies that your selected engine binary is present and is a genuine executable for your OS (`ELF`, `PE`, or `Mach-O` header plus plausible file size), catching missing components up front instead of failing mid-run.

### Common errors & quick fixes
* **"No model file found"** — Open **Model Hub** and download a GGML model first.
* **VAD shows "No Model"** — Download **Silero VAD** (`885 KB`) from **Model Hub**.
* **"Selected engine binary for *X* was not found"** — Your package doesn't bundle that backend (e.g., CUDA on Universal, ARM64, or macOS builds); switch to **Standard** or **Vulkan**.
* **"FFmpeg was not found"** — Switch **FFmpeg Engine** between **Internal** (bundled) and **System** in **Settings**, depending on your edition.
* **Hardsub encoder fails or falls back** — The app tests encoders with a 1-frame encode first; if only CPU is offered, double-check your GPU drivers.
* **Large model is slow or runs out of memory** — Try a quantized variant (`q5_0` / `q8_0`) or a smaller family (`large-v3-turbo` is roughly 4× faster than `large-v3`).
* **Repeated or hallucinated text during pauses** — Enable **Silero VAD**, lower **Max Token Context**, or lower the entropy threshold.
* **Wrong language detected** — Select the spoken language explicitly instead of auto-detect (it's faster too).
* **Subtitles are too long to read** — Lower **Max Characters Per Line** in **Settings** (or set **Max Segment Length** for hard character-count cue splits).
* **Window scaling looks off on HiDPI** — Adjust **UI Scale & Zoom** in **Settings**, or press <kbd>Ctrl</kbd>/<kbd>Cmd</kbd> + <kbd>+</kbd> / <kbd>-</kbd> / <kbd>0</kbd>.
* **A job seems stuck** — Check **Activity Logs** for live FFmpeg/Whisper output, or cancel cleanly from the same view.

### Slower transcription than expected
* Match **CPU Threads** to your physical cores
* Select the spoken language explicitly
* Turn on **Silero VAD**
* Use your fastest available GPU backend

### Sentence merging, missing punctuation, or clipped opening words
Recommended settings for large models (`medium`, `large-v2`, `large-v3`, `large-v3-turbo`):

* **Silero VAD:** Enabled (`ggml-silero-vad-v6.2.3.bin`)
* **Voice Detection Threshold:** `0.35` (`0.45` for noisy or music-heavy audio)
* **Speech Boundary Padding:** `250 ms`
* **Minimum Silence Between Sentences:** `400 ms`
* **Beam Search:** `2`
* **Candidate Variations (Best Of):** `2`
* **Max Segment Length:** `0`

Still stuck? [Open an issue](https://github.com/AtomicError/whisper-desktop/issues) and attach the relevant snippet from **Activity Logs**.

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

The UI never invokes engines directly: every action passes through Rust commands, which assemble argument lists, spawn `ffmpeg`/`whisper-cli`, stream output back to the frontend, and manage global state.

Hardware detection powers **Model Hub** recommendations by reading:
* **RAM & CPU cores:** `sysinfo`
* **Linux GPUs:** `nvidia-smi`, `lspci`, and DRM sysfs checks
* **Windows GPUs:** `Win32_VideoController` and `nvidia-smi`
* **macOS GPUs:** Apple Silicon Metal detection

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

Whisper Desktop stands on the shoulders of these open-source projects:

* **[whisper.cpp](https://github.com/ggml-org/whisper.cpp)** (MIT) by Georgi Gerganov and contributors — the speech recognition engine powering transcription.
* **[FFmpeg](https://ffmpeg.org/)** — media decoding, audio extraction, and video encoding; bundled GPL static builds come from:
  * **Linux:** [BtbN/FFmpeg-Builds](https://github.com/BtbN/FFmpeg-Builds)
  * **Windows:** [gyan.dev](https://www.gyan.dev/ffmpeg/builds/)
  * **macOS:** [eugeneware/ffmpeg-static](https://github.com/eugeneware/ffmpeg-static)
* **Bundled fonts** *(under their respective upstream licenses)*: Inter, Roboto, Outfit, JetBrains Mono, Lora, Montserrat, Vazirmatn, Shabnam, Samim, and Sahel.
* **Model hosting:** Thanks to everyone maintaining the models on [Hugging Face](https://huggingface.co/ggerganov/whisper.cpp) that make one-click in-app downloads possible.

Licensed under the **[GNU General Public License v3.0 or later](LICENSE)** (the bundled FFmpeg builds in `src-tauri/resources/` are also GPL, aligning with this license if you redistribute the app).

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
