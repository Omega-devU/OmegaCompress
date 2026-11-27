#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
app_id=com.omegacompress.desktop

if [[ "$(uname -s):$(uname -m)" != Linux:x86_64 ]]; then
    echo "O build do Flatpak requer Linux x86_64 (incluindo WSL 2)." >&2
    exit 1
fi
for tool in flatpak flatpak-builder; do
    if ! command -v "$tool" >/dev/null; then
        echo "Instale $tool no Linux antes de compilar." >&2
        exit 1
    fi
done

flatpak remote-add --user --if-not-exists flathub https://dl.flathub.org/repo/flathub.flatpakrepo

# Stage source only, excluding installers, samples and build output from Windows.
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT
state_dir="${XDG_CACHE_HOME:-$HOME/.cache}/omegacompress-flatpak"
source_dir="$work/source"
mkdir -p "$state_dir" "$source_dir/src-tauri/binaries"
cp -R "$root"/{src,public,flatpak,index.html,package.json,package-lock.json,tsconfig.json,tsconfig.node.json,vite.config.ts,THIRD_PARTY_LICENSES.md} "$source_dir/"
cp -R "$root/src-tauri"/{Cargo.toml,Cargo.lock,build.rs,tauri.conf.json,src,icons,capabilities} "$source_dir/src-tauri/"
mkdir "$source_dir/scripts"
cp "$root/scripts/fetch-sidecars.sh" "$source_dir/scripts/"
cp "$source_dir/flatpak/$app_id.yml" "$work/"

flatpak-builder --user --arch=x86_64 --install-deps-from=flathub \
    --state-dir="$state_dir" --repo="$work/repo" "$work/build" "$work/$app_id.yml"

version="$(sed -nE 's/^[[:space:]]*"version":[[:space:]]*"([^"]+)".*/\1/p' "$source_dir/package.json")"
bundle="OmegaCompress_${version}_x86_64.flatpak"
flatpak build-bundle --arch=x86_64 --runtime-repo=https://dl.flathub.org/repo/flathub.flatpakrepo \
    "$work/repo" "$work/$bundle" "$app_id"
mv -f -- "$work/$bundle" "$root/$bundle"
printf 'Flatpak gerado: %s\n' "$root/$bundle"
