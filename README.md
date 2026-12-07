# OmegaCompress

*Leia em [Português (Brasil)](README.pt-BR.md).*

**OmegaCompress** is a desktop application (Windows and Linux) for optimizing media and compressing files **100% locally on your computer** — no cloud, no account, and no telemetry. It combines smart image, video, and audio optimization with modern archiving (`.zst` / `.tar.zst`, `.7z`, and `.zip`), plus a built-in **Archive Viewer**.

## Key Features

- **Smart Media Optimization**
  - **Images:** convert to **AVIF** (with optional lossless mode), **WebP**, **JPEG**, or **PNG**, with animated image **FPS cap** & **deflicker** and an optional longest-side pixel ceiling to resize only photos above your limit.
  - **Videos (Public Edition):** **AV1** encoding (CPU via SVT-AV1 or hardware acceleration when available — NVIDIA NVENC, Intel Quick Sync, AMD AMF on Windows, and VA-API/NVENC on Linux) and **VP9** (CPU). H.264 video and AAC audio are supported as inputs.
  - **Audio:** convert to **Opus** or **MP3**, with optional **Convert to mono**.
  - **Smart Screening & Anti-Inflation Guard:** detects already-efficient media to preserve originals by default and discards any converted output that turns out larger on disk.
- **Pre-Run Size Estimate with Real Sampling:** estimates final output size before starting and lets you run **Sample test** on real media segments and archived files.
- **Lossless Metadata Editing & Stripping:** under **Keep original**, remove or edit metadata tags (title, author, date, and comment) without re-encoding pixels, media streams, orientation, or color profiles.
- **Flexible Archiving & Custom Output:**
  - Keep separate files or bundle into **`.zst` / `.tar.zst` (Zstandard)**, **`.7z` (Zstandard or LZMA2)**, or **`.zip` (Deflate)** with optional **AES-256** encryption and multi-volume **split archives**.
  - In **Advanced Mode**, group outputs **by file type** or **by extension**, mix archives with loose files, or exclude specific items.
- **Safe Destinations & Low-Disk-Space Mode:**
  - Save to a chosen folder, rename with `_omega`, or replace originals safely via the Recycle Bin after verification.
  - **Free space after each file (Advanced Mode):** available for separate files and unencrypted single `.zip` or `.tar.zst` archives — verifies each output and writes a recovery checkpoint before permanently deleting each original, allowing you to resume or publish the partial archive if interrupted.
- **Built-in Archive Viewer:** open, preview, and extract `.zip`, `.7z`, `.tar.zst`, `.zst`, and more in a separate window, including password-protected archives.
- **Thoughtful UX:** Standard and Advanced modes, per-file overrides, CPU thread limits, light/dark/system themes, UI scaling, and **English** / **Portuguese (Brazil)** localization.

## Privacy

All processing happens exclusively on your machine. No files, metadata, or usage analytics are ever sent over the internet.

## Public Edition Notice

The Public Edition uses exclusively open/royalty-free encoders (**AV1**, **VP9**, **AVIF**, **WebP**, **Opus**, **MP3**) and enables hardware acceleration for **AV1** only. **HEIC**, **HEIF**, and **HEVC** files are handled as regular files for direct copy or archiving. See [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md) and the Release license files for full details and FFmpeg source code.

## Installation (Public Edition)

Download the binaries from **[Releases](https://github.com/Omega-devU/OmegaCompress/releases)**:

### Windows (x64)
- **Installer:** run `OmegaCompress-Public_0.7.0_x64-setup.exe`. At the end of interactive setup, you can optionally add **Compress with OmegaCompress Public** and **Open in OmegaCompress Public** to Explorer's context menu (under *Show more options* on Windows 11).
- **Portable:** extract `OmegaCompress-Public_0.7.0_x64-portable.zip` and run `OmegaCompress.exe` inside the extracted folder.

### Linux (x86_64 / amd64)

- **Flatpak:**
```sh
flatpak remote-add --user --if-not-exists flathub https://dl.flathub.org/repo/flathub.flatpakrepo
flatpak install --user ./OmegaCompress-Public_0.7.0_x86_64.flatpak
flatpak run com.omegacompress.public
```

- **RPM (Fedora / DNF):**
```sh
sudo dnf install ./OmegaCompress-Public_0.7.0_x86_64.rpm
omegacompress-public
```

- **DEB (Ubuntu / Debian / APT):**
```sh
sudo apt install ./OmegaCompress-Public_0.7.0_amd64.deb
omegacompress-public
```

To add context menu actions to **Dolphin** (KDE), download `integrate-linux-menu.sh` from the Release and run:
```sh
bash integrate-linux-menu.sh install
```

## Support, Contact & Credits

- Created with the assistance of AI (Gemini and GPT).
- Suggestions, bug reports, or partnerships: [uomega_dev@proton.me](mailto:uomega_dev@proton.me)
- If **OmegaCompress** is useful to you, consider supporting development on **[Ko-fi](https://ko-fi.com/omega_dev)**.
