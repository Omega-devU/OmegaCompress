#!/usr/bin/env bash
# FFmpeg / FFprobe used by both public distributions.
set -euo pipefail

source_dir="$(realpath "$1")"
build_dir="$(realpath -m "$2")"
target="${3:-linux}"
mkdir -p "$build_dir"
cd "$build_dir"

target_options=()
hardware_encoders=av1_nvenc,av1_vaapi
programs=(ffmpeg ffprobe)
if [[ "$target" == windows ]]; then
  programs=(ffmpeg.exe ffprobe.exe)
  hardware_encoders=av1_nvenc,av1_qsv,av1_amf
  prefix="$(realpath "$4")"
  export PKG_CONFIG_LIBDIR="$prefix/lib/pkgconfig"
  export PKG_CONFIG_SYSROOT_DIR="$(dirname "$prefix")"
  target_options=(--target-os=mingw32 --arch=x86_64 --cross-prefix=x86_64-w64-mingw32-
    --enable-cross-compile --pkg-config=pkg-config --enable-libvpl --enable-amf --enable-d3d11va --enable-dxva2 "--extra-cflags=-I$prefix/include" "--extra-ldflags=-L$prefix/lib")
elif [[ "$target" == linux ]]; then
  target_options=(--enable-vaapi --enable-libdrm)
  if [[ -n "${4:-}" ]]; then
    export PKG_CONFIG_PATH="$(realpath "$4")/lib/pkgconfig${PKG_CONFIG_PATH:+:$PKG_CONFIG_PATH}"
  fi
else
  echo "Unknown target: $target" >&2
  exit 2
fi

"$source_dir/configure" "${target_options[@]}" \
  --disable-autodetect --disable-doc --disable-debug --disable-ffplay --enable-avdevice --disable-indevs --enable-indev=lavfi --disable-outdevs \
  --enable-ffnvcodec --enable-nvenc --disable-hwaccels --disable-encoders \
  --disable-decoder='hevc*,libde265*,libopenh265*' \
  "--enable-encoder=$hardware_encoders" \
  --disable-parser=hevc --disable-bsf='hevc*' \
  --enable-encoder=libaom_av1,libsvtav1,libvpx_vp9,libopus,libmp3lame,libwebp,libwebp_anim,png,apng,mjpeg,bmp,rawvideo,webvtt,srt,ass,mov_text,pcm_s16le,pcm_s24le,flac \
  --enable-zlib --enable-libaom --enable-libsvtav1 --enable-libvpx --enable-libopus --enable-libmp3lame --enable-libwebp
make -j"${OMEGA_JOBS:-4}" "${programs[@]}"
