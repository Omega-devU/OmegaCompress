#!/usr/bin/env bash
# Downloads, SHA-256 verifies, and installs pinned OmegaCompress sidecar binaries
# into src-tauri/binaries/ using Tauri's target-triple naming convention.
#
# Usage:
#   ./scripts/fetch-sidecars.sh                    # Fetch for host triple (via rustc -vV)
#   ./scripts/fetch-sidecars.sh --target <triple>  # Fetch for a specific target triple
#   ./scripts/fetch-sidecars.sh --all-macos        # Fetch both x86_64 and aarch64 macOS targets
#   ./scripts/fetch-sidecars.sh --force            # Re-download cached archives

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
BIN_DIR="${REPO_ROOT}/src-tauri/binaries"
CACHE_DIR="${TMPDIR:-/tmp}/omegacom-sidecar-cache"
EXTRACT_DIR="$(mktemp -d "${TMPDIR:-/tmp}/omegacom-sidecar-extract.XXXXXX")"

FORCE=0
ALL_MACOS=0
PREFER_7ZZ_LINUX=0
TARGET_TRIPLE=""

cleanup() {
  rm -rf "${EXTRACT_DIR}"
}
trap cleanup EXIT

usage() {
  cat <<'EOF'
Usage: fetch-sidecars.sh [OPTIONS]
  --target <triple>     Target triple (default: host from `rustc -vV`)
  --all-macos           Fetch both x86_64-apple-darwin and aarch64-apple-darwin
  --prefer-7zz-linux    On Linux, use standalone 7zz from mcmilk/7-Zip-zstd instead of p7zip 7z+7z.so
  --force               Re-download even if cached archive matches SHA-256
  -h, --help            Show this help
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --target)
      TARGET_TRIPLE="${2:-}"
      shift 2
      ;;
    --all-macos)
      ALL_MACOS=1
      shift
      ;;
    --prefer-7zz-linux)
      PREFER_7ZZ_LINUX=1
      shift
      ;;
    --force)
      FORCE=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

get_host_triple() {
  if ! command -v rustc >/dev/null 2>&1; then
    echo "Error: rustc not found in PATH. Install Rust or pass --target <triple>." >&2
    exit 1
  fi
  local host
  host="$(rustc -vV | awk '/^host:/ { print $2 }')"
  if [[ -z "${host}" ]]; then
    echo "Error: could not parse host triple from 'rustc -vV'." >&2
    exit 1
  fi
  printf '%s\n' "${host}"
}

sha256_file() {
  local file="$1"
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "${file}" | awk '{ print tolower($1) }'
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "${file}" | awk '{ print tolower($1) }'
  else
    echo "Error: neither sha256sum nor shasum found." >&2
    exit 1
  fi
}

download_verified() {
  local url="$1"
  local out_file="$2"
  local expected_sha="$3"
  local expected_lower
  expected_lower="$(printf '%s' "${expected_sha}" | tr '[:upper:]' '[:lower:]')"

  if [[ -f "${out_file}" && "${FORCE}" -eq 0 ]]; then
    local existing_sha
    existing_sha="$(sha256_file "${out_file}")"
    if [[ "${existing_sha}" == "${expected_lower}" ]]; then
      echo "  [cached] $(basename "${out_file}") (SHA-256 OK)"
      return 0
    fi
    echo "  [warn] Cached hash mismatch for ${out_file}; re-downloading." >&2
  fi

  echo "  [download] ${url}"
  curl -fL --retry 3 --retry-delay 2 -A "OmegaCompress-FetchSidecars/1.0" -o "${out_file}" "${url}"

  local actual_sha
  actual_sha="$(sha256_file "${out_file}")"
  if [[ "${actual_sha}" != "${expected_lower}" ]]; then
    rm -f "${out_file}"
    echo "Error: SHA-256 mismatch for ${url}" >&2
    echo "  Expected: ${expected_lower}" >&2
    echo "  Actual:   ${actual_sha}" >&2
    exit 1
  fi
  echo "  [sha256 OK] ${actual_sha}"
}

require_cmd() {
  local cmd="$1"
  if ! command -v "${cmd}" >/dev/null 2>&1; then
    echo "Error: required tool '${cmd}' not found in PATH." >&2
    exit 1
  fi
}

install_bin() {
  local src="$1"
  local dst="$2"
  install -m 0755 "${src}" "${dst}"
  if [[ "$(uname -s)" == "Darwin" ]] && command -v xattr >/dev/null 2>&1; then
    xattr -d com.apple.quarantine "${dst}" 2>/dev/null || true
  fi
}

# Pinned versions and SHA-256 checksums
BTBN_TAG="autobuild-2026-12-06-12-40"
BTBN_VER="N-129609-g8538c65284"
FFMPEG_LINUX_X64_URL="https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/${BTBN_TAG}/ffmpeg-${BTBN_VER}-linux64-gpl.tar.xz"
FFMPEG_LINUX_X64_SHA="df9611503f16025cde5faca5dd262fa7e89757756925d50ba2a5980efe5ce639"
FFMPEG_LINUX_ARM64_URL="https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/${BTBN_TAG}/ffmpeg-${BTBN_VER}-linuxarm64-gpl.tar.xz"
FFMPEG_LINUX_ARM64_SHA="826049961304beb5ab61ee51b362f8dcf72ea9e783b81efcc051fa8330a6ed70"

FFMPEG_MAC_X64_URL="https://ffmpeg.martin-riedl.de/download/macos/amd64/1789931006_9.0.2/ffmpeg.zip"
FFMPEG_MAC_X64_SHA="7c6b4125b191cbf773832dc51f424cf2b6bb7da43007d1e066f95909e47cacd4"
FFPROBE_MAC_X64_URL="https://ffmpeg.martin-riedl.de/download/macos/amd64/1789931006_9.0.2/ffprobe.zip"
FFPROBE_MAC_X64_SHA="2322438ed2f6319a691291b247d09c69dcaa3a982460d1f269a7e1af335cfdfd"

FFMPEG_MAC_ARM64_URL="https://ffmpeg.martin-riedl.de/download/macos/arm64/1789931890_9.0.2/ffmpeg.zip"
FFMPEG_MAC_ARM64_SHA="c8ed4c4e6978a03c485edbfe4e0a5dc2380f8a30bba5150531b31b094492d924"
FFPROBE_MAC_ARM64_URL="https://ffmpeg.martin-riedl.de/download/macos/arm64/1789931890_9.0.2/ffprobe.zip"
FFPROBE_MAC_ARM64_SHA="fcbe839537485eaee7a7a8bc5cbc0f90d53617e80943e8a5b2e31cb851197ea6"

LIBAVIF_VER="v1.4.2"
LIBAVIF_LINUX_X64_URL="https://github.com/AOMediaCodec/libavif/releases/download/${LIBAVIF_VER}/linux-artifacts.zip"
LIBAVIF_LINUX_X64_SHA="faf58a670ffbfdc0e3559e6d37592cff277c447dd39453f1cd1d7d7f5a20b8ef"
LIBAVIF_MAC_ARM64_URL="https://github.com/AOMediaCodec/libavif/releases/download/${LIBAVIF_VER}/macOS-artifacts.zip"
LIBAVIF_MAC_ARM64_SHA="41f9a3db7b7697aa4f9c83d5e07a1b2e00f28f23676d3f27698eef766689a6b6"
LIBAVIF_SRC_URL="https://github.com/AOMediaCodec/libavif/archive/refs/tags/${LIBAVIF_VER}.tar.gz"
LIBAVIF_SRC_SHA="2b645287340ba5a631d268b551dc2d72bd73ac33335962dd36dcdb6d8366921d"

LIBWEBP_VER="1.6.0"
LIBWEBP_LINUX_X64_URL="https://storage.googleapis.com/downloads.webmproject.org/releases/webp/libwebp-${LIBWEBP_VER}-linux-x86-64.tar.gz"
LIBWEBP_LINUX_X64_SHA="1c5ffab71efecefa0e3c23516c3a3a1dccb45cc310ae1095c6f14ae268e38067"
LIBWEBP_LINUX_ARM64_URL="https://storage.googleapis.com/downloads.webmproject.org/releases/webp/libwebp-${LIBWEBP_VER}-linux-aarch64.tar.gz"
LIBWEBP_LINUX_ARM64_SHA="69f5eebe203e0f3942fe37986209a1725741be19c152950a4283b376c95ec798"
LIBWEBP_MAC_X64_URL="https://storage.googleapis.com/downloads.webmproject.org/releases/webp/libwebp-${LIBWEBP_VER}-mac-x86-64.tar.gz"
LIBWEBP_MAC_X64_SHA="f112dd83b420ab2a4b27d46610d9827ddf4200216023281de378647ecca31c2a"
LIBWEBP_MAC_ARM64_URL="https://storage.googleapis.com/downloads.webmproject.org/releases/webp/libwebp-${LIBWEBP_VER}-mac-arm64.tar.gz"
LIBWEBP_MAC_ARM64_SHA="bc6bf84cc70f3f8574fba797d1e4a7dea4feebe9fa4be919f202413ea2b3b8f2"

P7ZIP_VER="v17.05"
P7ZIP_LINUX_X64_URL="https://github.com/p7zip-project/p7zip/releases/download/${P7ZIP_VER}/linux-p7zip.zip"
P7ZIP_LINUX_X64_SHA="5c14a69015342c0724bfa2c6937dea1989858c29dc725b8c2fbe2ef0f584e0a7"
P7ZIP_SRC_URL="https://github.com/p7zip-project/p7zip/archive/refs/tags/${P7ZIP_VER}.tar.gz"
P7ZIP_SRC_SHA="d2788f892571058c08d27095c22154579dfefb807ebe357d145ab2ddddefb1a6"

MCMILK_TAG="v26.05-v1.5.7-R1"
MCMILK_LINUX_X64_URL="https://github.com/mcmilk/7-Zip-zstd/releases/download/${MCMILK_TAG}/linux-gcc-x64.zip"
MCMILK_LINUX_X64_SHA="8a1f14a39a99324c714ca028fcc6cba004622cf259287cd81240095c7b7ac37e"
MCMILK_LINUX_ARM64_URL="https://github.com/mcmilk/7-Zip-zstd/releases/download/${MCMILK_TAG}/linux-gcc-arm64.zip"
MCMILK_LINUX_ARM64_SHA="a7559620281365a75ead19cc2751ba5407d16004331a93e31bb359361b001302"

build_avifenc_from_source() {
  local triple="$1"
  local arch_flag="${2:-}"
  require_cmd cmake
  require_cmd tar

  echo "  [build] Building avifenc ${LIBAVIF_VER} from verified source for ${triple}"
  local src_tar="${CACHE_DIR}/libavif-${LIBAVIF_VER}.tar.gz"
  download_verified "${LIBAVIF_SRC_URL}" "${src_tar}" "${LIBAVIF_SRC_SHA}"

  local work="${EXTRACT_DIR}/libavif-src-${triple}"
  mkdir -p "${work}"
  tar -xzf "${src_tar}" -C "${work}"
  local src_dir="${work}/libavif-${LIBAVIF_VER#v}"
  local cmake_args=(
    -S "${src_dir}"
    -B "${work}/build"
    -DCMAKE_BUILD_TYPE=Release
    -DBUILD_SHARED_LIBS=OFF
    -DAVIF_CODEC_AOM=LOCAL
    -DAVIF_LIBYUV=LOCAL
    -DAVIF_BUILD_APPS=ON
  )
  if [[ -n "${arch_flag}" ]]; then
    cmake_args+=("-DCMAKE_OSX_ARCHITECTURES=${arch_flag}")
  fi
  cmake "${cmake_args[@]}"
  cmake --build "${work}/build" --target avifenc -j"$(nproc 2>/dev/null || sysctl -n hw.ncpu)"
  install_bin "${work}/build/avifenc" "${BIN_DIR}/avifenc-${triple}"
}

build_p7zip_from_source() {
  local triple="$1"
  local arch_flag="${2:-}"
  require_cmd cmake
  require_cmd tar

  echo "  [build] Building p7zip ${P7ZIP_VER} (with Zstd codecs) from verified source for ${triple}"
  local src_tar="${CACHE_DIR}/p7zip-${P7ZIP_VER}.tar.gz"
  download_verified "${P7ZIP_SRC_URL}" "${src_tar}" "${P7ZIP_SRC_SHA}"

  local work="${EXTRACT_DIR}/p7zip-src-${triple}"
  mkdir -p "${work}"
  tar -xzf "${src_tar}" -C "${work}"
  local src_dir="${work}/p7zip-${P7ZIP_VER#v}"
  local cmake_args=(
    -S "${src_dir}/CPP/7zip/CMAKE"
    -B "${work}/build"
    -DCMAKE_BUILD_TYPE=Release
  )
  if [[ -n "${arch_flag}" ]]; then
    cmake_args+=("-DCMAKE_OSX_ARCHITECTURES=${arch_flag}")
  fi
  cmake "${cmake_args[@]}"
  cmake --build "${work}/build" -j"$(nproc 2>/dev/null || sysctl -n hw.ncpu)"

  local bin_7z
  bin_7z="$(find "${work}/build" -type f -name '7z' -perm -111 | head -n1)"
  local lib_7z
  lib_7z="$(find "${work}/build" -type f \( -name '7z.so' -o -name '7z.dylib' \) | head -n1)"
  if [[ -z "${bin_7z}" ]]; then
    echo "Error: built p7zip binary '7z' not found under ${work}/build." >&2
    exit 1
  fi
  install_bin "${bin_7z}" "${BIN_DIR}/7z-${triple}"
  if [[ -n "${lib_7z}" ]]; then
    cp -f "${lib_7z}" "${BIN_DIR}/$(basename "${lib_7z}")"
  fi
}

fetch_for_triple() {
  local triple="$1"
  echo "Fetching OmegaCompress sidecars for target triple: ${triple}"

  case "${triple}" in
    x86_64-unknown-linux-gnu)
      require_cmd tar
      require_cmd unzip

      if [[ "${OMEGA_SKIP_FFMPEG:-0}" != 1 ]]; then
        echo "[1/4] FFmpeg + FFprobe (BtbN ${BTBN_TAG})"
        local ff_tar="${CACHE_DIR}/ffmpeg-${BTBN_VER}-linux64-gpl.tar.xz"
        download_verified "${FFMPEG_LINUX_X64_URL}" "${ff_tar}" "${FFMPEG_LINUX_X64_SHA}"
        local ff_ext="${EXTRACT_DIR}/ffmpeg-${triple}"
        mkdir -p "${ff_ext}"
        tar -xJf "${ff_tar}" -C "${ff_ext}" --strip-components=2 \
          "ffmpeg-${BTBN_VER}-linux64-gpl/bin/ffmpeg" \
          "ffmpeg-${BTBN_VER}-linux64-gpl/bin/ffprobe"
        install_bin "${ff_ext}/ffmpeg" "${BIN_DIR}/ffmpeg-${triple}"
        install_bin "${ff_ext}/ffprobe" "${BIN_DIR}/ffprobe-${triple}"
      fi

      echo "[2/4] avifenc (libavif ${LIBAVIF_VER})"
      local avif_zip="${CACHE_DIR}/libavif-${LIBAVIF_VER}-linux-x64.zip"
      download_verified "${LIBAVIF_LINUX_X64_URL}" "${avif_zip}" "${LIBAVIF_LINUX_X64_SHA}"
      local avif_ext="${EXTRACT_DIR}/avif-${triple}"
      mkdir -p "${avif_ext}"
      unzip -qo "${avif_zip}" avifenc -d "${avif_ext}"
      install_bin "${avif_ext}/avifenc" "${BIN_DIR}/avifenc-${triple}"

      echo "[3/4] cwebp (libwebp ${LIBWEBP_VER})"
      local webp_tar="${CACHE_DIR}/libwebp-${LIBWEBP_VER}-linux-x64.tar.gz"
      download_verified "${LIBWEBP_LINUX_X64_URL}" "${webp_tar}" "${LIBWEBP_LINUX_X64_SHA}"
      local webp_ext="${EXTRACT_DIR}/webp-${triple}"
      mkdir -p "${webp_ext}"
      tar -xzf "${webp_tar}" -C "${webp_ext}" --strip-components=2 \
        "libwebp-${LIBWEBP_VER}-linux-x86-64/bin/cwebp"
      install_bin "${webp_ext}/cwebp" "${BIN_DIR}/cwebp-${triple}"

      echo "[4/4] 7z with Zstd codecs"
      local z7_ext="${EXTRACT_DIR}/7z-${triple}"
      mkdir -p "${z7_ext}"
      if [[ "${PREFER_7ZZ_LINUX}" -eq 1 ]]; then
        local z7_zip="${CACHE_DIR}/mcmilk-${MCMILK_TAG}-linux-x64.zip"
        download_verified "${MCMILK_LINUX_X64_URL}" "${z7_zip}" "${MCMILK_LINUX_X64_SHA}"
        unzip -qo "${z7_zip}" 7zz -d "${z7_ext}"
        install_bin "${z7_ext}/7zz" "${BIN_DIR}/7z-${triple}"
      else
        local z7_zip="${CACHE_DIR}/p7zip-${P7ZIP_VER}-linux-x64.zip"
        download_verified "${P7ZIP_LINUX_X64_URL}" "${z7_zip}" "${P7ZIP_LINUX_X64_SHA}"
        unzip -qo "${z7_zip}" 7z 7z.so -d "${z7_ext}"
        install_bin "${z7_ext}/7z" "${BIN_DIR}/7z-${triple}"
        cp -f "${z7_ext}/7z.so" "${BIN_DIR}/7z.so"
      fi
      ;;

    aarch64-unknown-linux-gnu)
      require_cmd tar
      require_cmd unzip

      echo "[1/4] FFmpeg + FFprobe (BtbN ${BTBN_TAG})"
      local ff_tar="${CACHE_DIR}/ffmpeg-${BTBN_VER}-linuxarm64-gpl.tar.xz"
      download_verified "${FFMPEG_LINUX_ARM64_URL}" "${ff_tar}" "${FFMPEG_LINUX_ARM64_SHA}"
      local ff_ext="${EXTRACT_DIR}/ffmpeg-${triple}"
      mkdir -p "${ff_ext}"
      tar -xJf "${ff_tar}" -C "${ff_ext}" --strip-components=2 \
        "ffmpeg-${BTBN_VER}-linuxarm64-gpl/bin/ffmpeg" \
        "ffmpeg-${BTBN_VER}-linuxarm64-gpl/bin/ffprobe"
      install_bin "${ff_ext}/ffmpeg" "${BIN_DIR}/ffmpeg-${triple}"
      install_bin "${ff_ext}/ffprobe" "${BIN_DIR}/ffprobe-${triple}"

      echo "[2/4] avifenc (libavif ${LIBAVIF_VER} source build)"
      build_avifenc_from_source "${triple}"

      echo "[3/4] cwebp (libwebp ${LIBWEBP_VER})"
      local webp_tar="${CACHE_DIR}/libwebp-${LIBWEBP_VER}-linux-arm64.tar.gz"
      download_verified "${LIBWEBP_LINUX_ARM64_URL}" "${webp_tar}" "${LIBWEBP_LINUX_ARM64_SHA}"
      local webp_ext="${EXTRACT_DIR}/webp-${triple}"
      mkdir -p "${webp_ext}"
      tar -xzf "${webp_tar}" -C "${webp_ext}" --strip-components=2 \
        "libwebp-${LIBWEBP_VER}-linux-aarch64/bin/cwebp"
      install_bin "${webp_ext}/cwebp" "${BIN_DIR}/cwebp-${triple}"

      echo "[4/4] 7z with Zstd codecs"
      if [[ "${PREFER_7ZZ_LINUX}" -eq 1 ]]; then
        local z7_zip="${CACHE_DIR}/mcmilk-${MCMILK_TAG}-linux-arm64.zip"
        download_verified "${MCMILK_LINUX_ARM64_URL}" "${z7_zip}" "${MCMILK_LINUX_ARM64_SHA}"
        local z7_ext="${EXTRACT_DIR}/7z-${triple}"
        mkdir -p "${z7_ext}"
        unzip -qo "${z7_zip}" 7zz -d "${z7_ext}"
        install_bin "${z7_ext}/7zz" "${BIN_DIR}/7z-${triple}"
      else
        build_p7zip_from_source "${triple}"
      fi
      ;;

    aarch64-apple-darwin)
      require_cmd tar
      require_cmd unzip

      echo "[1/4] FFmpeg + FFprobe (Martin Riedl macOS arm64 9.0.2)"
      local ff_zip="${CACHE_DIR}/ffmpeg-9.0.2-macos-arm64.zip"
      local fp_zip="${CACHE_DIR}/ffprobe-9.0.2-macos-arm64.zip"
      download_verified "${FFMPEG_MAC_ARM64_URL}" "${ff_zip}" "${FFMPEG_MAC_ARM64_SHA}"
      download_verified "${FFPROBE_MAC_ARM64_URL}" "${fp_zip}" "${FFPROBE_MAC_ARM64_SHA}"
      local ff_ext="${EXTRACT_DIR}/ffmpeg-${triple}"
      mkdir -p "${ff_ext}"
      unzip -qo "${ff_zip}" ffmpeg -d "${ff_ext}"
      unzip -qo "${fp_zip}" ffprobe -d "${ff_ext}"
      install_bin "${ff_ext}/ffmpeg" "${BIN_DIR}/ffmpeg-${triple}"
      install_bin "${ff_ext}/ffprobe" "${BIN_DIR}/ffprobe-${triple}"

      echo "[2/4] avifenc (libavif ${LIBAVIF_VER} macOS arm64)"
      local avif_zip="${CACHE_DIR}/libavif-${LIBAVIF_VER}-macos-arm64.zip"
      download_verified "${LIBAVIF_MAC_ARM64_URL}" "${avif_zip}" "${LIBAVIF_MAC_ARM64_SHA}"
      local avif_ext="${EXTRACT_DIR}/avif-${triple}"
      mkdir -p "${avif_ext}"
      unzip -qo "${avif_zip}" avifenc -d "${avif_ext}"
      install_bin "${avif_ext}/avifenc" "${BIN_DIR}/avifenc-${triple}"

      echo "[3/4] cwebp (libwebp ${LIBWEBP_VER} macOS arm64)"
      local webp_tar="${CACHE_DIR}/libwebp-${LIBWEBP_VER}-mac-arm64.tar.gz"
      download_verified "${LIBWEBP_MAC_ARM64_URL}" "${webp_tar}" "${LIBWEBP_MAC_ARM64_SHA}"
      local webp_ext="${EXTRACT_DIR}/webp-${triple}"
      mkdir -p "${webp_ext}"
      tar -xzf "${webp_tar}" -C "${webp_ext}" --strip-components=2 \
        "libwebp-${LIBWEBP_VER}-mac-arm64/bin/cwebp"
      install_bin "${webp_ext}/cwebp" "${BIN_DIR}/cwebp-${triple}"

      echo "[4/4] p7zip (${P7ZIP_VER} with Zstd codecs)"
      build_p7zip_from_source "${triple}" "arm64"
      ;;

    x86_64-apple-darwin)
      require_cmd tar
      require_cmd unzip

      echo "[1/4] FFmpeg + FFprobe (Martin Riedl macOS amd64 9.0.2)"
      local ff_zip="${CACHE_DIR}/ffmpeg-9.0.2-macos-x64.zip"
      local fp_zip="${CACHE_DIR}/ffprobe-9.0.2-macos-x64.zip"
      download_verified "${FFMPEG_MAC_X64_URL}" "${ff_zip}" "${FFMPEG_MAC_X64_SHA}"
      download_verified "${FFPROBE_MAC_X64_URL}" "${fp_zip}" "${FFPROBE_MAC_X64_SHA}"
      local ff_ext="${EXTRACT_DIR}/ffmpeg-${triple}"
      mkdir -p "${ff_ext}"
      unzip -qo "${ff_zip}" ffmpeg -d "${ff_ext}"
      unzip -qo "${fp_zip}" ffprobe -d "${ff_ext}"
      install_bin "${ff_ext}/ffmpeg" "${BIN_DIR}/ffmpeg-${triple}"
      install_bin "${ff_ext}/ffprobe" "${BIN_DIR}/ffprobe-${triple}"

      echo "[2/4] avifenc (libavif ${LIBAVIF_VER} source build for x86_64)"
      build_avifenc_from_source "${triple}" "x86_64"

      echo "[3/4] cwebp (libwebp ${LIBWEBP_VER} macOS x86_64)"
      local webp_tar="${CACHE_DIR}/libwebp-${LIBWEBP_VER}-mac-x64.tar.gz"
      download_verified "${LIBWEBP_MAC_X64_URL}" "${webp_tar}" "${LIBWEBP_MAC_X64_SHA}"
      local webp_ext="${EXTRACT_DIR}/webp-${triple}"
      mkdir -p "${webp_ext}"
      tar -xzf "${webp_tar}" -C "${webp_ext}" --strip-components=2 \
        "libwebp-${LIBWEBP_VER}-mac-x86-64/bin/cwebp"
      install_bin "${webp_ext}/cwebp" "${BIN_DIR}/cwebp-${triple}"

      echo "[4/4] p7zip (${P7ZIP_VER} with Zstd codecs)"
      build_p7zip_from_source "${triple}" "x86_64"
      ;;

    *)
      echo "Error: unsupported target triple '${triple}'." >&2
      echo "Supported: x86_64-unknown-linux-gnu, aarch64-unknown-linux-gnu, x86_64-apple-darwin, aarch64-apple-darwin" >&2
      exit 1
      ;;
  esac
}

require_cmd curl
mkdir -p "${BIN_DIR}" "${CACHE_DIR}"

if [[ "${ALL_MACOS}" -eq 1 ]]; then
  fetch_for_triple "x86_64-apple-darwin"
  fetch_for_triple "aarch64-apple-darwin"
else
  if [[ -z "${TARGET_TRIPLE}" ]]; then
    TARGET_TRIPLE="$(get_host_triple)"
  fi
  fetch_for_triple "${TARGET_TRIPLE}"
fi

echo ""
echo "Installed sidecars in ${BIN_DIR}:"
ls -lh "${BIN_DIR}"
