# Third-Party Sidecar Licenses

OmegaCompress bundles external command-line sidecar binaries fetched reproducibly via `scripts/fetch-sidecars.ps1` (Windows) and `scripts/fetch-sidecars.sh` (Linux/macOS). Below are the pinned versions, upstream/distribution sources, SHA-256 digests, and applicable licenses for each component.

---

## 1. FFmpeg & FFprobe

- **Sidecar binaries:** `ffmpeg`, `ffprobe`
- **Pinned versions & sources:**
  - **Windows (`x86_64-pc-windows-msvc`):** `9.0.2-full_build` (Gyan.dev)
    - URL: `https://www.gyan.dev/ffmpeg/builds/packages/ffmpeg-9.0.2-full_build.7z`
    - SHA-256: `f0e46253c70dfe902bac915dfb4224f0cf1b7c6eeab9da2ccc9a5581f9a71b13`
  - **Linux (`x86_64-unknown-linux-gnu`):** `N-128837-g986bab2b47` (`autobuild-2026-11-12-15-40`, BtbN/FFmpeg-Builds)
    - URL: `https://github.com/BtbN/FFmpeg-Builds/releases/download/autobuild-2026-11-12-15-40/ffmpeg-N-128837-g986bab2b47-linux64-gpl.tar.xz`
    - SHA-256: `cdc091947ffb8b3790747b036db8d40405dc10262df7f86346261efccf873eee`
  - **Linux (`aarch64-unknown-linux-gnu`):** `N-128837-g986bab2b47` (`autobuild-2026-11-12-15-40`, BtbN/FFmpeg-Builds)
    - URL: `https://github.com/BtbN/FFmpeg-Builds/releases/download/autobuild-2026-11-12-15-40/ffmpeg-N-128837-g986bab2b47-linuxarm64-gpl.tar.xz`
    - SHA-256: `a6c9cd190fcbb2f82941b12e22d64beeb2b575cf51a617195ef2e75271e2b476`
  - **macOS (`x86_64-apple-darwin`):** `9.0.2` (Martin Riedl)
    - `ffmpeg.zip` URL: `https://ffmpeg.martin-riedl.de/download/macos/amd64/1789931006_9.0.2/ffmpeg.zip` (SHA-256: `7c6b4125b191cbf773832dc51f424cf2b6bb7da43007d1e066f95909e47cacd4`)
    - `ffprobe.zip` URL: `https://ffmpeg.martin-riedl.de/download/macos/amd64/1789931006_9.0.2/ffprobe.zip` (SHA-256: `2322438ed2f6319a691291b247d09c69dcaa3a982460d1f269a7e1af335cfdfd`)
  - **macOS (`aarch64-apple-darwin`):** `9.0.2` (Martin Riedl)
    - `ffmpeg.zip` URL: `https://ffmpeg.martin-riedl.de/download/macos/arm64/1789931890_9.0.2/ffmpeg.zip` (SHA-256: `c8ed4c4e6978a03c485edbfe4e0a5dc2380f8a30bba5150531b31b094492d924`)
    - `ffprobe.zip` URL: `https://ffmpeg.martin-riedl.de/download/macos/arm64/1789931890_9.0.2/ffprobe.zip` (SHA-256: `fcbe839537485eaee7a7a8bc5cbc0f90d53617e80943e8a5b2e31cb851197ea6`)
- **Upstream project:** https://ffmpeg.org/
- **License:** **GNU General Public License v3.0 or later (GPLv3+)** (static full GPL builds configured with `--enable-gpl --enable-version3`, incorporating codecs including SVT-AV1 [BSD-3-Clause-Clear], libvpx [BSD-3-Clause], libopus [BSD-3-Clause], LAME [LGPLv2+], etc.).

---

## 2. libavif (`avifenc`)

- **Sidecar binary:** `avifenc`
- **Pinned version:** `v1.4.2` (embeds `aom 3.14.1`, `dav1d 1.5.3`, `libyuv 1924`)
- **Sources:**
  - Release page: https://github.com/AOMediaCodec/libavif/releases/tag/v1.4.2
  - **Windows (`x86_64-pc-windows-msvc`):** `windows-artifacts.zip` (SHA-256: `cb2d9fea43dcbab1d0707e3b37eb7b08070ad2fb60a2c188c39ec12382c0484a`)
  - **Linux (`x86_64-unknown-linux-gnu`):** `linux-artifacts.zip` (SHA-256: `faf58a670ffbfdc0e3559e6d37592cff277c447dd39453f1cd1d7d7f5a20b8ef`)
  - **macOS (`aarch64-apple-darwin`):** `macOS-artifacts.zip` (SHA-256: `41f9a3db7b7697aa4f9c83d5e07a1b2e00f28f23676d3f27698eef766689a6b6`)
  - **Source tarball (used for `aarch64-unknown-linux-gnu` / `x86_64-apple-darwin`):** `v1.4.2.tar.gz` (SHA-256: `2b645287340ba5a631d268b551dc2d72bd73ac33335962dd36dcdb6d8366921d`)
- **License:** **BSD 2-Clause License** (`libavif`, `libaom`, `dav1d`); `libyuv` under BSD 3-Clause License.

---

## 3. libwebp (`cwebp`)

- **Sidecar binary:** `cwebp`
- **Pinned version:** `1.6.0` (Windows uses the official `-no-wic` build so `libjpeg`/`libpng` are used and EXIF/XMP metadata preservation works with `-metadata all`)
- **Sources:**
  - Download index: https://storage.googleapis.com/downloads.webmproject.org/releases/webp/index.html
  - Upstream project: https://chromium.googlesource.com/webm/libwebp
  - **Windows (`x86_64-pc-windows-msvc`):** `libwebp-1.6.0-windows-x64-no-wic.zip` (SHA-256: `00356ae0ad7c466ff2e0e7db2233233c2165563ff08d03827c1a05b4f47606af`)
  - **Linux (`x86_64-unknown-linux-gnu`):** `libwebp-1.6.0-linux-x86-64.tar.gz` (SHA-256: `1c5ffab71efecefa0e3c23516c3a3a1dccb45cc310ae1095c6f14ae268e38067`)
  - **Linux (`aarch64-unknown-linux-gnu`):** `libwebp-1.6.0-linux-aarch64.tar.gz` (SHA-256: `69f5eebe203e0f3942fe37986209a1725741be19c152950a4283b376c95ec798`)
  - **macOS (`x86_64-apple-darwin`):** `libwebp-1.6.0-mac-x86-64.tar.gz` (SHA-256: `f112dd83b420ab2a4b27d46610d9827ddf4200216023281de378647ecca31c2a`)
  - **macOS (`aarch64-apple-darwin`):** `libwebp-1.6.0-mac-arm64.tar.gz` (SHA-256: `bc6bf84cc70f3f8574fba797d1e4a7dea4feebe9fa4be919f202413ea2b3b8f2`)
- **License:** **BSD 3-Clause License**

---

## 4. 7-Zip-zstd (Windows) & p7zip with Zstd codecs (Linux/macOS)

- **Sidecar binaries:** `7z` (`7z.exe` + `7z.dll` on Windows; `7z` + `7z.so` or standalone `7zz` on Linux/macOS)
- **Windows (`x86_64-pc-windows-msvc`):** `mcmilk/7-Zip-zstd` `v26.05-v1.5.7-R1` (`7-Zip 26.05 ZS v1.5.7 R1`, Zstandard `1.5.7`)
  - URL: `https://github.com/mcmilk/7-Zip-zstd/releases/download/v26.05-v1.5.7-R1/7z26.05-zstd-x64.exe`
  - SHA-256: `430e398037520a52a35dedf45472eb3ea62073b7bf53bfdd37d2b663f50f5530`
  - License: **GNU LGPL v2.1+** (with unRAR restriction on unRAR code); Zstandard `1.5.7` under BSD 3-Clause / GPLv2 dual license; Brotli under MIT; LZ4/LZ5/Lizard under BSD 2-Clause.
- **Linux / macOS:** `p7zip-project/p7zip` `v17.05` (with Zstd codecs)
  - Release page: https://github.com/p7zip-project/p7zip/releases/tag/v17.05
  - **Linux (`x86_64-unknown-linux-gnu`):** `linux-p7zip.zip` (SHA-256: `5c14a69015342c0724bfa2c6937dea1989858c29dc725b8c2fbe2ef0f584e0a7`)
  - **Source tarball (Linux `aarch64` & macOS `x86_64`/`aarch64`):** `v17.05.tar.gz` (SHA-256: `d2788f892571058c08d27095c22154579dfefb807ebe357d145ab2ddddefb1a6`)
  - Optional standalone Linux `7zz` alternative: `mcmilk/7-Zip-zstd` `v26.05-v1.5.7-R1` (`linux-gcc-x64.zip` SHA-256 `8a1f14a39a99324c714ca028fcc6cba004622cf259287cd81240095c7b7ac37e` / `linux-gcc-arm64.zip` SHA-256 `a7559620281365a75ead19cc2751ba5407d16004331a93e31bb359361b001302`).
  - License: **GNU LGPL v2.1+** (with unRAR restriction).
