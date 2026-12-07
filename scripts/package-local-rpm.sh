#!/usr/bin/env bash
set -euo pipefail

project="$(cd "$(dirname "$0")/.." && pwd)"
executable="$(realpath "$1")"
output="$(realpath -m "${2:-$project}")"
app_id=com.omegacompress.desktop
triple=x86_64-unknown-linux-gnu
version="$(sed -nE 's/^[[:space:]]*"version":[[:space:]]*"([^"]+)".*/\1/p' "$project/package.json")"
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT

install -Dm755 "$project/scripts/fetch-sidecars.sh" "$work/scripts/fetch-sidecars.sh"
OMEGA_SKIP_FFMPEG=0 bash "$work/scripts/fetch-sidecars.sh" --target "$triple" --prefer-7zz-linux
payload="$work/payload"
install -Dm755 "$executable" "$payload/bin/omegacompress"
for tool in ffmpeg ffprobe avifenc cwebp 7z; do
    install -Dm755 "$work/src-tauri/binaries/$tool-$triple" "$payload/bin/$tool"
done
encoders="$("$payload/bin/ffmpeg" -hide_banner -encoders)"
decoders="$("$payload/bin/ffprobe" -hide_banner -decoders)"
grep -qw libx265 <<<"$encoders"
grep -qw hevc <<<"$decoders"

install -Dm644 "$project/flatpak/$app_id.desktop" "$payload/share/applications/$app_id.desktop"
for size in 32 128 256; do
    icon="${size}x${size}.png"
    [[ "$size" != 256 ]] || icon=128x128@2x.png
    install -Dm644 "$project/src-tauri/icons/$icon" "$payload/share/icons/hicolor/${size}x${size}/apps/$app_id.png"
done
doc="$payload/share/doc/omegacompress"
install -Dm644 "$project/THIRD_PARTY_LICENSES.md" "$doc/THIRD_PARTY_LICENSES.md"
printf '%s\n' "$version" > "$doc/BUILD_VERSION"
bash "$project/scripts/package-linux-rpm.sh" "$payload" omegacompress "$app_id" \
    "$version" "$output/OmegaCompress_${version}_x86_64.rpm"
