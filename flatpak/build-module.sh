#!/usr/bin/env bash
set -euo pipefail

app_id=com.omegacompress.desktop
triple="$(rustc -vV | sed -n 's/^host: //p')"
pkg-config --exists 'webkit2gtk-4.1' 'gtk+-3.0'
bash scripts/fetch-sidecars.sh --target "$triple" --prefer-7zz-linux

npm ci --no-audit --no-fund
npm run build
cargo build --manifest-path src-tauri/Cargo.toml --locked --release --features custom-protocol --bin omegacompress

install -Dm755 src-tauri/target/release/omegacompress /app/bin/omegacompress
for tool in ffmpeg ffprobe avifenc cwebp 7z; do
    install -Dm755 "src-tauri/binaries/$tool-$triple" "/app/bin/$tool"
done
install -Dm644 "flatpak/$app_id.desktop" "/app/share/applications/$app_id.desktop"
for size in 32 128 256; do
    icon="${size}x${size}.png"
    if [[ "$size" == 256 ]]; then
        icon=128x128@2x.png
    fi
    install -Dm644 "src-tauri/icons/$icon" "/app/share/icons/hicolor/${size}x${size}/apps/$app_id.png"
done
install -Dm644 THIRD_PARTY_LICENSES.md /app/share/doc/omegacompress/THIRD_PARTY_LICENSES.md
