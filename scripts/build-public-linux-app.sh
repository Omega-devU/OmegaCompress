#!/usr/bin/env bash
# Run inside the public Flatpak SDK initialized with node22 and rust-stable.
set -euo pipefail
export PATH="/usr/lib/sdk/node22/bin:/usr/lib/sdk/rust-stable/bin:$PATH"
export VITE_OMEGA_EDITION=public CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-4}"
export TAURI_CONFIG='{"productName":"OmegaCompress Public","identifier":"com.omegacompress.public","bundle":{"externalBin":[],"fileAssociations":[]}}'

npm ci --no-audit --no-fund
npm run build
cargo build --manifest-path src-tauri/Cargo.toml --locked --release --features custom-protocol,public-edition --bin omegacompress
