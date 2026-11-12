pub mod browser;
pub mod destination;
pub mod pack;

#[allow(unused_imports)]
pub use browser::{
    cleanup_preview_temp, cleanup_preview_temp_sync, extract_archive, inspect_archive,
    parse_7z_slt, preview_archive_entry, ArchiveEntry, ArchiveListing,
};
#[allow(unused_imports)]
pub use destination::{
    finalize_batch_output, unique_extract_dir, unique_omega_path, BatchItemInput,
    DestinationMode, FinalizeItemResult, FinalizeResult,
};
#[allow(unused_imports)]
pub use pack::{build_pack_args, parse_7z_progress_percent, ArchiveFormat, ArchiveProgress, PackOptions};

use std::path::{Path, PathBuf};
use std::process::Command;

#[derive(Debug, thiserror::Error)]
pub enum ArchiveError {
    #[error("sidecar not found: {0}")]
    SidecarNotFound(String),
    #[error("invalid input: {0}")]
    InvalidInput(String),
    #[error("password required to open or extract encrypted archive")]
    PasswordRequired,
    #[error("wrong password for encrypted archive")]
    WrongPassword,
    #[error("recycle bin is unavailable for '{path}': {reason}")]
    TrashUnavailable { path: String, reason: String },
    #[error("7z failed (exit {code:?}): {message}")]
    SevenZipFailed { code: Option<i32>, message: String },
    #[error("process execution error: {0}")]
    Execution(String),
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),
}

impl ArchiveError {
    pub const fn code(&self) -> &'static str {
        match self {
            Self::SidecarNotFound(_) => "SidecarNotFound",
            Self::InvalidInput(_) => "InvalidInput",
            Self::PasswordRequired => "PasswordRequired",
            Self::WrongPassword => "WrongPassword",
            Self::TrashUnavailable { .. } => "TrashUnavailable",
            Self::SevenZipFailed { .. } => "SevenZipFailed",
            Self::Execution(_) => "Execution",
            Self::Io(_) => "Io",
        }
    }
}

impl serde::Serialize for ArchiveError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        use serde::ser::SerializeStruct;
        let mut state = serializer.serialize_struct("ArchiveError", 2)?;
        state.serialize_field("code", self.code())?;
        state.serialize_field("message", &self.to_string())?;
        state.end()
    }
}

const fn bundled_7z_filename() -> &'static str {
    #[cfg(all(target_os = "windows", target_arch = "x86_64"))]
    {
        "7z-x86_64-pc-windows-msvc.exe"
    }
    #[cfg(all(target_os = "windows", target_arch = "aarch64"))]
    {
        "7z-aarch64-pc-windows-msvc.exe"
    }
    #[cfg(all(target_os = "linux", target_arch = "x86_64"))]
    {
        "7z-x86_64-unknown-linux-gnu"
    }
    #[cfg(all(target_os = "linux", target_arch = "aarch64"))]
    {
        "7z-aarch64-unknown-linux-gnu"
    }
    #[cfg(all(target_os = "macos", target_arch = "x86_64"))]
    {
        "7z-x86_64-apple-darwin"
    }
    #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
    {
        "7z-aarch64-apple-darwin"
    }
}

/// Resolves the bundled OmegaCompress `7z` sidecar executable (never a generic system `7z`).
///
/// Search order:
/// 1. Same directory as `current_exe()` (Tauri dev & bundled release; `7z.dll`/`7z.so` sits alongside it)
/// 2. Parent of `current_exe()` dir (when running unit tests from `target/debug/deps/`)
/// 3. `CARGO_MANIFEST_DIR/binaries/<triple-filename>` (fallback for unbundled test invocations)
pub fn resolve_7z_binary() -> Result<PathBuf, ArchiveError> {
    let exe_name = if cfg!(windows) { "7z.exe" } else { "7z" };

    if let Ok(current) = std::env::current_exe() {
        if let Some(dir) = current.parent() {
            let direct = dir.join(exe_name);
            if direct.is_file() {
                return Ok(direct);
            }
            if let Some(parent) = dir.parent() {
                let in_target = parent.join(exe_name);
                if in_target.is_file() {
                    return Ok(in_target);
                }
            }
        }
    }

    let manifest_bin = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("binaries")
        .join(bundled_7z_filename());
    if manifest_bin.is_file() {
        return Ok(manifest_bin);
    }

    Err(ArchiveError::SidecarNotFound(format!(
        "Could not locate bundled 7z sidecar (checked current_exe dir and {})",
        manifest_bin.display()
    )))
}

#[cfg(windows)]
pub(crate) fn configure_no_window(cmd: &mut Command) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    cmd.creation_flags(CREATE_NO_WINDOW);
}

#[cfg(not(windows))]
pub(crate) fn configure_no_window(_cmd: &mut Command) {}
