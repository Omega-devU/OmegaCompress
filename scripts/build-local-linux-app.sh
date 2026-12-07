#!/usr/bin/env bash
# Run inside the GNOME SDK with the Node 22 and Rust Stable extensions.
set -euo pipefail
export PATH="/usr/lib/sdk/node22/bin:/usr/lib/sdk/rust-stable/bin:$PATH"
export CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-4}"
export TAURI_CONFIG='{"bundle":{"externalBin":[]}}'
unset VITE_OMEGA_EDITION

npm ci --no-audit --no-fund
npm run build
cargo build --manifest-path src-tauri/Cargo.toml --locked --release --features custom-protocol --bin omegacompress
