#!/usr/bin/env bash
set -euo pipefail

project="$(cd "$(dirname "$0")/.." && pwd)"
repo="$(realpath "$1")"
output="$(realpath -m "${2:-$project/github}")"
version="$(sed -nE 's/^[[:space:]]*"version":[[:space:]]*"([^"]+)".*/\1/p' "$project/package.json")"
name=omegacompress-public
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT

bash "$project/scripts/stage-public-linux-native.sh" "$repo" "$work/payload" "$version"
pkg="$work/package"
mkdir -p "$pkg/usr/bin" "$pkg/usr/lib" "$pkg/DEBIAN"
mv "$work/payload/bin" "$pkg/usr/lib/$name"
mv "$work/payload/share" "$pkg/usr/share"
ln -s "../lib/$name/omegacompress" "$pkg/usr/bin/$name"

# Map the bundled SONAMEs to this package so dpkg-shlibdeps excludes them.
cd "$work"
mkdir debian
printf 'Source: %s\n\nPackage: %s\nArchitecture: any\n' "$name" "$name" > debian/control
for library in "$pkg/usr/lib/$name/lib/"*.so.*; do
    library="${library##*/}"
    printf '%s %s %s\n' "${library%%.so.*}" "${library#*.so.}" "$name"
done > debian/shlibs.local
library_dir="$pkg/usr/lib/$name/lib"
depends="$(dpkg-shlibdeps -O -x"$name" -l"$library_dir" "$pkg/usr/lib/$name/"{omegacompress,ffmpeg,ffprobe,7z,avifenc,cwebp})"
depends="${depends#shlibs:Depends=}"

cat > "$pkg/DEBIAN/control" <<EOF
Package: $name
Version: $version-1
Architecture: amd64
Maintainer: OmegaCompress <$(sed -nE 's/.*mailto:([^")> ]+).*/\1/p' "$project/README.md" | head -n1)>
Section: utils
Priority: optional
Depends: $depends
Installed-Size: $(du -sk "$pkg" | cut -f1)
Description: Media optimization and archive manager
 Optimize media and create or extract archives using the public OmegaCompress codec set.
EOF
(cd "$pkg" && find usr -type f -print0 | sort -z | xargs -0 md5sum > DEBIAN/md5sums)
mkdir -p "$output"
dpkg-deb --root-owner-group --build "$pkg" "$output/OmegaCompress-Public_${version}_amd64.deb"
