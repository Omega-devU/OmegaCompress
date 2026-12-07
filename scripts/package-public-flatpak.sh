#!/usr/bin/env bash
set -euo pipefail

project="$(cd "$(dirname "$0")/.." && pwd)"
work="$(realpath "$1")"
output="$(realpath -m "${2:-$project/github}")"
app_id=com.omegacompress.public
triple=x86_64-unknown-linux-gnu
src="$work/app"
version="$(sed -nE 's/^[[:space:]]*"version":[[:space:]]*"([^"]+)".*/\1/p' "$src/package.json")"
build="$(mktemp -d "$work/package.XXXXXX")"
trap 'rm -rf -- "$build"' EXIT
flatpak build-init "$build" "$app_id" org.gnome.Sdk//50 org.gnome.Platform//50
ffmpeg="$work/linux"
mkdir -p "$src/src-tauri/binaries" "$build/files/lib" "$output"

for tool in ffmpeg ffprobe; do
    encoders="$("$ffmpeg/$tool" -hide_banner -encoders)"
    decoders="$("$ffmpeg/$tool" -hide_banner -decoders)"
    codecs="$("$ffmpeg/$tool" -hide_banner -codecs)"
    for required in libsvtav1 libvpx-vp9 apng av1_nvenc av1_vaapi; do
        if ! grep -qw "$required" <<<"$encoders"; then
            echo "Missing public encoder $required in $tool" >&2
            exit 1
        fi
    done
    if grep -Eq '^[[:space:]]*[VAS][.A-Z]{5}[[:space:]]+(hevc|libx265|h264|libx264|aac)[^[:space:]]*[[:space:]]' <<<"$encoders" ||
        grep -Eq '^[[:space:]]*[VAS][.A-Z]{5}[[:space:]]+(hevc|libde265|libopenh265)[^[:space:]]*[[:space:]]' <<<"$decoders" ||
        grep -Eq '^[[:space:]]*(D[.E]|\.E)[.A-Z]{4}[[:space:]]+hevc[[:space:]]' <<<"$codecs"; then
        echo "Unexpected public codec in $tool" >&2
        exit 1
    fi
done

# Acquire only the three non-FFmpeg sidecars.
install -Dm755 "$project/scripts/fetch-sidecars.sh" "$src/scripts/fetch-sidecars.sh"
OMEGA_SKIP_FFMPEG=1 bash "$src/scripts/fetch-sidecars.sh" --target "$triple" --prefer-7zz-linux
for tool in 7z avifenc cwebp; do
    install -Dm755 "$src/src-tauri/binaries/$tool-$triple" "$build/files/bin/$tool"
done
install -Dm755 "$src/src-tauri/target/release/omegacompress" "$build/files/bin/omegacompress"
for tool in ffmpeg ffprobe; do
    install -Dm755 "$ffmpeg/$tool" "$build/files/bin/$tool"
done

# FFmpeg links to these Ubuntu codec libraries. Package their resolved SONAMEs.
while read -r name path; do
    install -Dm755 "$path" "$build/files/lib/$name"
done < <(ldd "$ffmpeg/ffmpeg" | awk '$1 ~ /^lib(aom|SvtAv1Enc|vpx|opus|mp3lame|webp|sharpyuv)/ && $3 ~ /^\// { print $1, $3 }')

mkdir -p "$build/files/share/applications"
sed -e 's/^Name=OmegaCompress$/Name=OmegaCompress Public/' \
    -e "s/^Icon=.*/Icon=$app_id/" "$project/flatpak/com.omegacompress.desktop.desktop" \
    > "$build/files/share/applications/$app_id.desktop"
for size in 32 128 256; do
    icon="${size}x${size}.png"
    [[ "$size" != 256 ]] || icon=128x128@2x.png
    install -Dm644 "$project/src-tauri/icons/$icon" "$build/files/share/icons/hicolor/${size}x${size}/apps/$app_id.png"
done
install -Dm644 "$project/github/LICENSES.md" "$build/files/share/doc/omegacompress/LICENSES.md"
printf '%s\n' "$version" > "$build/files/share/doc/omegacompress/BUILD_VERSION"

flatpak build-finish --command=omegacompress \
    --socket=wayland --socket=fallback-x11 --share=ipc --device=dri \
    --filesystem=home --filesystem=/mnt --filesystem=/media --filesystem=/run/media \
    --own-name="$app_id.SingleInstance" "$build"
flatpak build-export --arch=x86_64 "$work/repo" "$build" stable
bundle="OmegaCompress-Public_${version}_x86_64.flatpak"
flatpak build-bundle --arch=x86_64 --runtime-repo=https://dl.flathub.org/repo/flathub.flatpakrepo \
    "$work/repo" "$build/$bundle" "$app_id" stable
cp "$build/$bundle" "$output/$bundle"
