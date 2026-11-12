# OmegaCompress — Sidecar Verification & Reference (`docs/sidecars.md`)

Generated in Phase 1 (`@sidecars`). All Windows verifications were executed directly against the fetched binaries in `src-tauri/binaries/` on host target triple `x86_64-pc-windows-msvc` (`rustc 1.99.1`).

---

## 1. Installed Sidecar Inventory & Target-Triple Naming

Host target triple from `rustc -vV`:
```
host: x86_64-pc-windows-msvc
```

### Windows (`scripts/fetch-sidecars.ps1`)
| Sidecar | Binary in `src-tauri/binaries/` | Version | Source | Size |
| :--- | :--- | :--- | :--- | :--- |
| `ffmpeg` | `ffmpeg-x86_64-pc-windows-msvc.exe` | `9.0.2-full_build` | Gyan.dev (`ffmpeg-9.0.2-full_build.7z`) | 217.27 MB |
| `ffprobe` | `ffprobe-x86_64-pc-windows-msvc.exe` | `9.0.2-full_build` | Gyan.dev (`ffmpeg-9.0.2-full_build.7z`) | 217.08 MB |
| `avifenc` | `avifenc-x86_64-pc-windows-msvc.exe` | `v1.4.2` (`aom 3.14.1`, `dav1d 1.5.3`) | `AOMediaCodec/libavif` (`windows-artifacts.zip`) | 11.83 MB |
| `cwebp` | `cwebp-x86_64-pc-windows-msvc.exe` | `1.6.0` (`no-wic`, `libsharpyuv 0.4.2`) | Google `libwebp` (`libwebp-1.6.0-windows-x64-no-wic.zip`) | 1.48 MB |
| `7z` | `7z-x86_64-pc-windows-msvc.exe` | `26.05 ZS v1.5.7 R1` (`zstd 1.5.7`) | `mcmilk/7-Zip-zstd` (`7z26.05-zstd-x64.exe`) | 0.53 MB |
| `7z.dll` | `7z.dll` *(Tauri resource)* | `26.05 ZS v1.5.7 R1` | `mcmilk/7-Zip-zstd` (`7z26.05-zstd-x64.exe`) | 4.95 MB |

> **Important (`7z.dll`):** Tauri copies `binaries/7z-<triple>.exe` to `7z.exe` in the app root. `bundle.resources` maps `{"binaries/7z.dll": "7z.dll"}` so `7z.dll` sits alongside `7z.exe` at runtime.

### Linux & macOS (`scripts/fetch-sidecars.sh`, not executed on Windows host)
* **Linux (`x86_64-unknown-linux-gnu`, `aarch64-unknown-linux-gnu`):**
  * `ffmpeg` / `ffprobe`: `BtbN/FFmpeg-Builds` pinned tag `autobuild-2026-11-12-15-40` (`N-128837-g986bab2b47`, `linux64-gpl.tar.xz` / `linuxarm64-gpl.tar.xz`).
  * `avifenc`: `AOMediaCodec/libavif` `v1.4.2` (`linux-artifacts.zip` on `x86_64`; built from verified `v1.4.2.tar.gz` via CMake on `aarch64`).
  * `cwebp`: Google `libwebp` `1.6.0` (`libwebp-1.6.0-linux-x86-64.tar.gz` / `aarch64.tar.gz`).
  * `7z` with Zstd codecs: `p7zip-project/p7zip` `v17.05` (`linux-p7zip.zip` provides `7z` + `7z.so` with Zstd codecs verified in `7z.so` on `x86_64`; built from verified `v17.05.tar.gz` via `cmake -S CPP/7zip/CMAKE` on `aarch64`). Optionally `--prefer-7zz-linux` fetches standalone `7zz` from `mcmilk/7-Zip-zstd` (`linux-gcc-x64.zip` / `linux-gcc-arm64.zip`), which requires no companion `.so`.
* **macOS (`x86_64-apple-darwin` & `aarch64-apple-darwin` via `--all-macos`):**
  * `ffmpeg` / `ffprobe`: Martin Riedl `9.0.2` static builds (`amd64` and `arm64` `.zip` archives + `.sha256`).
  * `avifenc`: `AOMediaCodec/libavif` `v1.4.2` (`macOS-artifacts.zip` is `arm64` Mach-O only; `x86_64-apple-darwin` builds from verified `v1.4.2.tar.gz` with `-DCMAKE_OSX_ARCHITECTURES=x86_64`).
  * `cwebp`: Google `libwebp` `1.6.0` (`mac-x86-64.tar.gz` and `mac-arm64.tar.gz`).
  * `7z`: `p7zip-project/p7zip` `v17.05` built from verified `v17.05.tar.gz` via `cmake -S CPP/7zip/CMAKE -DCMAKE_OSX_ARCHITECTURES=<arch>`.
  * Quarantine attributes are stripped via `xattr -d com.apple.quarantine`.

---

## 2. Verification Matrix (Windows `x86_64-pc-windows-msvc`)

| Check | Item | Status | Summary |
| :--- | :--- | :--- | :--- |
| **3a** | Required FFmpeg encoders | **PASS** | All 7 present: `libsvtav1`, `libvpx-vp9`, `libopus`, `libmp3lame`, `av1_nvenc`, `av1_qsv`, `av1_amf` |
| **3b** | Encoder options (`ffmpeg -h encoder=...`) | **PASS** | Exact options & ranges recorded below (note `av1_qsv` pix_fmts & `av1_amf` QP `0..255`) |
| **3c** | `7z` CLI parity (Zstd, AES-256, `-slt`, stdin) | **PASS** | Zstd `mx=3/15/19`, `-mhe=on`, ZIP `AES256`, fast-fail `exit=255`, stdin nuances recorded |
| **3d** | `avifenc` & `cwebp` EXIF/GPS metadata | **PASS** | `avifenc` and `cwebp` (`-no-wic` build!) preserve EXIF by default / `-metadata all` and strip cleanly |
| **3e** | `ffmpeg` cover art in `.opus` (`attached_pic`) | **FAIL (expected)** | Exit `-22`: `[opus] Unsupported codec id in stream 1` — `METADATA_BLOCK_PICTURE` required |

---

## 3. Detailed Verification Outputs

### 3a. `ffmpeg -hide_banner -encoders`

Command:
```powershell
src-tauri\binaries\ffmpeg-x86_64-pc-windows-msvc.exe -hide_banner -encoders
```
Matched lines:
```text
V..... libsvtav1            SVT-AV1(Scalable Video Technology for AV1) encoder (codec av1)
V....D libvpx-vp9           libvpx VP9 (codec vp9)
A....D libopus              libopus Opus (codec opus)
A....D libmp3lame           libmp3lame MP3 (MPEG audio layer 3) (codec mp3)
V....D av1_nvenc            NVIDIA NVENC av1 encoder (codec av1)
V..... av1_qsv              AV1 (Intel Quick Sync Video acceleration) (codec av1)
V....D av1_amf              AMD AMF AV1 encoder (codec av1)
```

---

### 3b. Encoder Options & Ranges (`ffmpeg -h encoder=<name>`)

#### `av1_nvenc`
* **Supported pixel formats:** `yuv420p nv12 p010le yuv444p p012le p016le nv16 p210le p212le p216le ... cuda d3d11`
* **Key options:**
  * `-preset <int>`: `0..9` (default `p4`): `slow` (0), `medium` (1), `fast` (2), `p1` (3, fastest) .. `p7` (9, slowest/best quality)
  * `-tune <int>`: `1..5` (default `hq`): `hq` (1), `ll` (2), `ull` (3), `lossless` (4), `uhq` (5)
  * `-rc <int>`: `-1..INT_MAX` (default `-1`): `constqp` (0), `vbr` (1), `cbr` (2)
  * `-cq <float>`: `0..63` (default `0`, 0 = automatic) — target quality level for constant quality mode in `vbr` rate control
  * `-qp <int>`: `-1..255` (default `-1`); `-init_qpI`, `-init_qpP`, `-init_qpB`: `-1..255`

#### `av1_qsv`
* **Supported pixel formats:** `nv12 p010le qsv` *(does NOT list `yuv420p`)*
* **Key options:**
  * `-preset <int>`: `0..7` (default `0`): `veryslow` (1), `slower` (2), `slow` (3), `medium` (4), `fast` (5), `faster` (6), `veryfast` (7)
  * `-global_quality`: inherited generic `AVCodecContext` option (`ffmpeg -h full`: `-global_quality <int>` from `INT_MIN` to `INT_MAX`, default `0`; ICQ mode for QSV)
  * `-profile <int>`: `unknown` (0), `main` (1)
  * `-look_ahead_depth <int>`: `0..100` (default `0`, when `-extbrc` enabled)

#### `av1_amf`
* **Supported pixel formats:** `nv12 yuv420p d3d11 dxva2_vld p010le amf ...`
* **Key options:**
  * `-quality <int>` / `-preset <int>` (both aliases exist): `-1..100` (default `-1`): `high_quality` (0), `quality` (30), `balanced` (70), `speed` (100)
  * `-rc <int>`: `-1..6` (default `-1`): `cqp` (0), `vbr_latency` (1), `vbr_peak` (2), `cbr` (3), `qvbr` (4), `hqvbr` (5), `hqcbr` (6)
  * `-qp_i <int>`, `-qp_p <int>`, `-qp_b <int>`: **`-1..255`** (default `-1`)
  * `-min_qp_i` / `-max_qp_i` / `-min_qp_p` / `-max_qp_p` / `-min_qp_b` / `-max_qp_b`: `-1..255`
  * `-qvbr_quality_level <int>`: `-1..51` (default `-1`, used with `-rc qvbr`)
  * `-bitdepth <int>`: `0..10` (`8`, `10`)

#### `libsvtav1`
* **Supported pixel formats:** `yuv420p yuv420p10le`
* **Key options:**
  * `-preset <int>`: `-2..13` (default `-2`)
  * `-crf <int>`: `0..63` (default `0`)
  * `-qp <int>`: `0..63` (default `0`)
  * `-svtav1-params <dictionary>`: `:-separated list of key=value parameters` (used for `tune=2`)

---

### 3c. `7z` CLI Parity on Windows (`7-Zip 26.05 ZS v1.5.7 R1`)

All archiving commands used `-y -sccUTF-8 -bsp1 -mmt=on` and a UTF-8 `@lista.txt` listfile containing UTF-8 paths (`arquivo_teste.txt` + `sub\dados.log`):

1. **Zstd levels (`-t7z -m0=zstd -mx=3`, `-mx=15`, `-mx=19`):**
   * All exited `0` (`Creating archive: ...`, `Everything is Ok`).
   * `7z l -slt -sccUTF-8 -y test_mx3.7z` output excerpt:
     ```text
     Path = C:\Users\pedro\AppData\Local\Temp\omegacom_verify\test_mx3.7z
     Physical Size = 303
     Headers Size = 195
     Method = ZSTD
     Path = arquivo_teste.txt
     Size = 53
     Packed Size = 108
     Encrypted = -
     Method = ZSTD:v1.5,l3
     Path = dados.log
     Size = 4205
     Packed Size = 
     Encrypted = -
     Method = ZSTD:v1.5,l3
     ```
     *(Confirms solid-block `Packed Size = ` is empty for subsequent entries, matching Section 9.)*

2. **Encrypted `.7z` (`-t7z -m0=zstd -mx=7 -pSecret123 -mhe=on`):**
   * Exited `0`. `7z l -slt -sccUTF-8 -y -pSecret123 test_enc.7z`:
     ```text
     Method = ZSTD 7zAES
     Path = arquivo_teste.txt
     Encrypted = +
     Method = ZSTD:v1.5,l7 7zAES:19
     ```

3. **Encrypted `.zip` (`-tzip -mm=Deflate -mx=5 -mem=AES256 -pSecret123`):**
   * Exited `0`. `7z l -slt -sccUTF-8 -y test_enc.zip` (filenames visible without password, as expected for ZIP):
     ```text
     Path = arquivo_teste.txt
     Encrypted = +
     Method = AES-256 Store
     Path = dados.log
     Encrypted = +
     Method = AES-256 Deflate
     ```

4. **Listing `-mhe=on` archive with NO password and `stdin` closed (null) — fast-fail check:**
   * Command: `7z l -slt -sccUTF-8 -y test_enc.7z` with `stdin` closed immediately.
   * Result: **Failed fast in 108 ms**, exit code **`255`**.
   * Exact STDOUT tail:
     ```text
     Listing archive: C:\Users\pedro\AppData\Local\Temp\omegacom_verify\test_enc.7z


     Enter password (will not be echoed):
     ```
   * Exact STDERR:
     ```text
     Break signaled
     ```

5. **Supplying password via `stdin` (avoiding `-p<pw>` on command line):**
   * **Reading/listing (`7z l -slt`):**
     * With `-p` **OMITTED** and `Secret123\n` written to `stdin`: **SUCCEEDED (`exit=0`)**, listed `arquivo_teste.txt` and `dados.log`.
     * With bare `-p` (empty `-p` flag) and `Secret123\n` written to `stdin`: **FAILED (`exit=2`)** — 7z treated bare `-p` as an empty password `""`!
     * Exact STDERR on bare `-p`:
       ```text
       ERROR: C:\Users\pedro\AppData\Local\Temp\omegacom_verify\test_enc.7z : Cannot open encrypted archive. Wrong password?
       ```
   * **Creating (`7z a`):**
     * With bare `-p` and `Secret123\nSecret123\n` (password + confirmation) written to `stdin`: **SUCCEEDED (`exit=0`)** and produced an archive decryptable by `-pSecret123`. (Omitting `-p` during `7z a` creates an unencrypted archive.)

---

### 3d. `avifenc` & `cwebp` Metadata (EXIF / GPS / ICC)

Tested on a 128×128 JPEG (`real_exif.jpg`) containing a valid `APP1 Exif` TIFF segment with `Make="OmegaCamera"`, `Model="OmegaX1"`, `GPSLatitudeRef="S"`, `GPSLongitudeRef="W"` (100 bytes EXIF).

1. **`avifenc -q 68 -s 6`:**
   * Default (keep metadata): `avifdec --info` reports:
     ```text
     * XMP Metadata   : Absent
     * Exif Metadata  : Present (100 bytes)
     ```
   * With `--ignore-exif --ignore-xmp`: `avifdec --info` reports:
     ```text
     * XMP Metadata   : Absent
     * Exif Metadata  : Absent
     ```

2. **`cwebp -q 75 -m 6 -mt`:**
   * **CRITICAL FINDING:** Google's standard Windows archive (`libwebp-1.6.0-windows-x64.zip`) uses WIC for image decoding and prints:
     ```text
     Warning: only ICC profile extraction is currently supported on this platform!
     ```
     which **silently drops all EXIF and XMP metadata** even with `-metadata all`.
   * Switching to Google's official **`libwebp-1.6.0-windows-x64-no-wic.zip`** (uses `libjpeg`/`libpng`) fixes this:
     * With `-metadata all`: `cwebp` reports `Metadata: * EXIF data: 100 bytes`, and `webpinfo` shows:
       ```text
       Chunk VP8X at offset     12, length     18
         ICCP: 0
         Alpha: 0
         EXIF: 1
         XMP: 0
       Chunk EXIF at offset    132, length    108
       ```
       (`OmegaCamera` string confirmed present in output).
     * With `-metadata icc`: `webpinfo` shows only `Chunk VP8` (114 bytes, no `VP8X`/`EXIF` chunks; `OmegaCamera` absent).
   * PNG input also encodes cleanly (`exit=0`) with the `no-wic` build. *(Minor note: the `no-wic` build prints `Saving file 'C'` on stderr due to Windows wide-char logging, while writing the full path properly.)*

---

### 3e. `ffmpeg` Cover Art in `.opus` (Ogg) via `attached_pic`

Command:
```powershell
ffmpeg -hide_banner -nostdin -y -f lavfi -i sine=frequency=440:duration=1 -i real_exif.jpg `
  -map 0:a -map 1:v -c:a libopus -b:a 96k -c:v copy -disposition:v attached_pic cover2.opus
```
Result: **FAIL (`exit = -22`)**:
```text
[opus @ 0000017b87666f80] Unsupported codec id in stream 1
[out#0/opus @ 0000017b857c3f00] Could not write header (incorrect codec parameters ?): Invalid argument
Conversion failed!
```
**Conclusion:** FFmpeg 9.0.2's Ogg/Opus muxer does **not** accept an `attached_pic` video stream. Phase 3 must embed Opus cover art via `METADATA_BLOCK_PICTURE` (base64-encoded FLAC picture block in `-metadata`) or warn the user per Section 4.4.

---

## 4. Architecture Spec Notes (`ARCHITECTURE.md` — Do Not Edit Here)

Flagged for `@coordinator` / Phase 3–5 executors:
1. **Section 2 / 4.5 (`cwebp` Windows):** Must fetch `libwebp-*-windows-x64-no-wic.zip`, NOT the default WIC build, or EXIF/GPS metadata will be silently dropped on Windows.
2. **Section 4.3 (`av1_qsv` pixel format):** `av1_qsv` supports `nv12`, `p010le`, `qsv` — it does **not** list `yuv420p`. Use `p010le` (10-bit) or `nv12` (8-bit fallback).
3. **Section 4.3 (`av1_amf` QP scale):** Confirmed `-qp_i` / `-qp_p` range is `-1..255` (distinct from 0–63 `crf`/`cq`).
4. **Section 4.4 (`.opus` cover art):** Confirmed `attached_pic` stream fails with `-22` (`Unsupported codec id in stream 1`); `METADATA_BLOCK_PICTURE` path is required.
5. **Section 7 / 9 (`7z` stdin password):** `7z a` accepts stdin password **with** bare `-p` (2 lines: password + confirm), whereas `7z l -slt` accepts stdin password only **with `-p` omitted** (bare `-p` is interpreted as empty password `""` and fails with `exit=2`). When `stdin` is closed (null) and `-p` is omitted on a `-mhe=on` archive, `7z l -slt` fails fast (`exit=255`, `Break signaled` on stderr).
6. **Section 2 (`libavif` macOS):** `AOMediaCodec/libavif` `v1.4.2` prebuilt `macOS-artifacts.zip` only includes `arm64`; `scripts/fetch-sidecars.sh` builds `avifenc` from the verified `v1.4.2` source tarball for `x86_64-apple-darwin` (and `aarch64-unknown-linux-gnu`).
