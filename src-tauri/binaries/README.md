# OmegaCompress Sidecar Binaries

External sidecar binaries are **not** committed to Git (see `.gitignore`).
Run the fetch script for your platform before building or running Tauri:

## Windows (PowerShell)
```powershell
.\scripts\fetch-sidecars.ps1
```

## Linux / macOS (Bash)
```bash
./scripts/fetch-sidecars.sh
```

On macOS, pass `--universal` (or run for both architectures) to fetch both `x86_64-apple-darwin` and `aarch64-apple-darwin` binaries for universal bundles:
```bash
./scripts/fetch-sidecars.sh --all-macos
```

## Expected Files (Tauri Target-Triple Naming)

Each `bundle.externalBin` entry in `src-tauri/tauri.conf.json` resolves to `<name>-<target-triple>[.exe]`:

### Windows (`x86_64-pc-windows-msvc`)
- `ffmpeg-x86_64-pc-windows-msvc.exe`
- `ffprobe-x86_64-pc-windows-msvc.exe`
- `avifenc-x86_64-pc-windows-msvc.exe`
- `cwebp-x86_64-pc-windows-msvc.exe`
- `7z-x86_64-pc-windows-msvc.exe`
- `7z.dll` *(bundled via `bundle.resources` so it sits alongside `7z.exe`)*

### Linux (`x86_64-unknown-linux-gnu` / `aarch64-unknown-linux-gnu`)
- `ffmpeg-<triple>`
- `ffprobe-<triple>`
- `avifenc-<triple>`
- `cwebp-<triple>`
- `7z-<triple>` *(standalone `7zz` from `mcmilk/7-Zip-zstd` or `p7zip-project/p7zip` with Zstd codecs)*

### macOS (`x86_64-apple-darwin` & `aarch64-apple-darwin`)
- `ffmpeg-<triple>`
- `ffprobe-<triple>`
- `avifenc-<triple>`
- `cwebp-<triple>`
- `7z-<triple>` *(built from `p7zip-project/p7zip` Zstd branch — see `docs/sidecars.md`)*
