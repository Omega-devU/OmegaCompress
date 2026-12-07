#!/usr/bin/env bash
set -euo pipefail

project="$(cd "$(dirname "$0")/.." && pwd)"
repo="$(realpath "$1")"
output="$(realpath -m "${2:-$project/github}")"
version="$(sed -nE 's/^[[:space:]]*"version":[[:space:]]*"([^"]+)".*/\1/p' "$project/package.json")"
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT

bash "$project/scripts/stage-public-linux-native.sh" "$repo" "$work/payload" "$version"
bash "$project/scripts/package-linux-rpm.sh" "$work/payload" omegacompress-public com.omegacompress.public \
    "$version" "$output/OmegaCompress-Public_${version}_x86_64.rpm" 2
