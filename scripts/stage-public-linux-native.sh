#!/usr/bin/env bash
set -euo pipefail

project="$(cd "$(dirname "$0")/.." && pwd)"
repo="$(realpath "$1")"
payload="$2"
version="$3"
app_id=com.omegacompress.public

ostree --repo="$repo" checkout --user-mode --force-copy --subpath=/files "app/$app_id/x86_64/stable" "$payload"
doc="$payload/share/doc/omegacompress"
if [[ ! -f "$doc/BUILD_VERSION" || "$(cat "$doc/BUILD_VERSION")" != "$version" ]]; then
    echo "O repositório Flatpak precisa conter a build pública $version." >&2
    exit 1
fi
for tool in ffmpeg ffprobe; do
    patchelf --force-rpath --set-rpath '$ORIGIN/lib' "$payload/bin/$tool"
done
mv "$payload/lib" "$payload/bin/lib"
sed -i 's/^Exec=omegacompress /Exec=omegacompress-public /' "$payload/share/applications/$app_id.desktop"
mv "$doc" "$payload/share/doc/omegacompress-public"
install -Dm644 "$project/THIRD_PARTY_LICENSES.md" "$payload/share/doc/omegacompress-public/THIRD_PARTY_LICENSES.md"
