use std::{
    collections::HashMap,
    fs::{self, File, OpenOptions},
    io::{self, Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
};

use crc32fast::Hasher;
use flate2::{read::DeflateDecoder, write::DeflateEncoder, Compression};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::Manager;

use super::{
    destination::{
        archive_output_name, check_moved_source, source_stamp, unique_suffixed_path,
        ArchiveOutputInfo, FinalizeItemResult, FinalizeResult, SourceStamp,
    },
    pack::{common_ancestor_dir, verify_archive, ArchiveFormat, PackOptions},
    ArchiveError,
};
use crate::media::anti_inflation::{
    is_pending_media_temp, is_processing_cancelled, reset_processing_cancelled,
};

#[derive(Serialize, Deserialize)]
struct Entry {
    #[serde(default)]
    mtime: u64,
    name: String,
    offset: u64,
    data_offset: u64,
    compressed: u64,
    bytes: u64,
    crc: u32,
    hash: [u8; 32],
    original: String,
}

#[path = "progressive_tar.rs"]
mod tar_zstd;

struct ZipDirectory<'a>(&'a [Entry]);

fn word(out: &mut Vec<u8>, value: u16) {
    out.extend(value.to_le_bytes());
}
fn dword(out: &mut Vec<u8>, value: u32) {
    out.extend(value.to_le_bytes());
}
fn qword(out: &mut Vec<u8>, value: u64) {
    out.extend(value.to_le_bytes());
}

impl Entry {
    fn local(&self) -> Vec<u8> {
        let mut out = Vec::new();
        dword(&mut out, 0x04034b50);
        for value in [45, 0x800, 8, 0, 33] {
            word(&mut out, value);
        }
        for value in [self.crc, u32::MAX, u32::MAX] {
            dword(&mut out, value);
        }
        word(&mut out, self.name.len() as u16);
        word(&mut out, 20);
        out.extend(self.name.as_bytes());
        word(&mut out, 1);
        word(&mut out, 16);
        qword(&mut out, self.bytes);
        qword(&mut out, self.compressed);
        out
    }

    fn central(&self) -> Vec<u8> {
        let mut out = Vec::new();
        dword(&mut out, 0x02014b50);
        for value in [45, 45, 0x800, 8, 0, 33] {
            word(&mut out, value);
        }
        for value in [self.crc, u32::MAX, u32::MAX] {
            dword(&mut out, value);
        }
        for value in [self.name.len() as u16, 28, 0, 0, 0] {
            word(&mut out, value);
        }
        dword(&mut out, 0);
        dword(&mut out, u32::MAX);
        out.extend(self.name.as_bytes());
        word(&mut out, 1);
        word(&mut out, 24);
        for value in [self.bytes, self.compressed, self.offset] {
            qword(&mut out, value);
        }
        out
    }

    fn end(&self) -> u64 {
        self.data_offset + self.compressed
    }

    fn verify_in(
        &self,
        format: ArchiveFormat,
        archive: &mut File,
        cancellable: bool,
    ) -> Result<(), ArchiveError> {
        if format == ArchiveFormat::Zstd {
            return tar_zstd::verify_entry(self, archive, cancellable);
        }
        archive.seek(SeekFrom::Start(self.offset))?;
        let header = self.local();
        let mut actual = vec![0; header.len()];
        archive.read_exact(&mut actual)?;
        if header != actual || archive.stream_position()? != self.data_offset {
            return Err(invalid("Cabeçalho ZIP divergente"));
        }
        let mut input = DeflateDecoder::new(archive.take(self.compressed));
        let (bytes, crc, hash) = copy_hashed(&mut input, &mut io::sink(), cancellable)?;
        if bytes != self.bytes
            || crc != self.crc
            || hash != self.hash
            || input.total_in() != self.compressed
        {
            return Err(invalid("A entrada ZIP diverge do arquivo processado"));
        }
        Ok(())
    }
}

impl ZipDirectory<'_> {
    fn write(&self, archive: &mut File) -> io::Result<()> {
        let start = archive.stream_position()?;
        for entry in self.0 {
            archive.write_all(&entry.central())?;
        }
        let end = archive.stream_position()?;
        let mut tail = Vec::new();
        dword(&mut tail, 0x06064b50);
        qword(&mut tail, 44);
        for value in [45, 45] {
            word(&mut tail, value);
        }
        for _ in 0..2 {
            dword(&mut tail, 0);
        }
        for value in [self.0.len() as u64, self.0.len() as u64, end - start, start] {
            qword(&mut tail, value);
        }
        dword(&mut tail, 0x07064b50);
        dword(&mut tail, 0);
        qword(&mut tail, end);
        dword(&mut tail, 1);
        dword(&mut tail, 0x06054b50);
        for value in [0, 0, u16::MAX, u16::MAX] {
            word(&mut tail, value);
        }
        for _ in 0..2 {
            dword(&mut tail, u32::MAX);
        }
        word(&mut tail, 0);
        archive.write_all(&tail)
    }
}

fn copy_hashed(
    input: &mut impl Read,
    output: &mut impl Write,
    cancellable: bool,
) -> Result<(u64, u32, [u8; 32]), ArchiveError> {
    let mut buffer = vec![0; 128 * 1024];
    let mut hash = Sha256::new();
    let mut crc = Hasher::new();
    let mut bytes = 0;
    loop {
        if cancellable && is_processing_cancelled() {
            return Err(ArchiveError::Cancelled);
        }
        let count = input.read(&mut buffer)?;
        if count == 0 {
            break;
        }
        let chunk = &buffer[..count];
        output.write_all(chunk)?;
        hash.update(chunk);
        crc.update(chunk);
        bytes += count as u64;
    }
    Ok((bytes, crc.finalize(), hash.finalize().into()))
}

#[derive(Serialize, Deserialize)]
struct Job {
    #[serde(default = "zip_format")]
    format: ArchiveFormat,
    #[serde(default = "default_zstd_level")]
    level: i32,
    archive_path: PathBuf,
    paths: Vec<String>,
    stamps: HashMap<String, SourceStamp>,
    workflow: serde_json::Value,
    entries: Vec<Entry>,
}

#[derive(Serialize)]
pub struct PendingZip {
    format: ArchiveFormat,
    archive_path: PathBuf,
    remaining: Vec<String>,
    temporary_dir: PathBuf,
    completed: usize,
    workflow: serde_json::Value,
}

fn zip_format() -> ArchiveFormat {
    ArchiveFormat::Zip
}
fn default_zstd_level() -> i32 {
    7
}

fn pack_extension(format: ArchiveFormat) -> &'static str {
    if format == ArchiveFormat::Zstd {
        "tar.zst"
    } else {
        "zip"
    }
}

impl Job {
    fn data_path(&self, state: &Path) -> PathBuf {
        state.with_file_name(format!("data.{}", pack_extension(self.format)))
    }

    fn write_end(&self, archive: &mut File) -> io::Result<()> {
        if self.format == ArchiveFormat::Zstd {
            tar_zstd::write_end(archive, self.level)
        } else {
            ZipDirectory(&self.entries).write(archive)
        }
    }
    fn pending(self, state: &Path) -> PendingZip {
        let completed = self.entries.len();
        PendingZip {
            format: self.format,
            archive_path: self.archive_path,
            remaining: self.paths.into_iter().skip(completed).collect(),
            completed,
            temporary_dir: state.with_file_name("media"),
            workflow: self.workflow,
        }
    }

    fn data_end(&self) -> u64 {
        self.entries.last().map_or(0, Entry::end)
    }

    fn entry_name(&self, source: &Path, input: &Path) -> Result<String, ArchiveError> {
        let paths: Vec<PathBuf> = self.paths.iter().map(PathBuf::from).collect();
        let base = common_ancestor_dir(&paths);
        let relative = base
            .as_deref()
            .and_then(|dir| source.strip_prefix(dir).ok())
            .unwrap_or_else(|| Path::new(source.file_name().unwrap_or_default()));
        let mut relative = relative.to_path_buf();
        if relative.extension() != input.extension() {
            relative.set_extension(input.extension().unwrap_or_default());
        }
        let mut name = relative
            .to_str()
            .ok_or_else(|| invalid("Nome de arquivo incompatível com UTF-8"))?
            .replace('\\', "/");
        let mut suffix = 2;
        while self
            .entries
            .iter()
            .any(|entry| entry.name.eq_ignore_ascii_case(&name))
        {
            let stem = relative
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or_default();
            let extension = relative
                .extension()
                .and_then(|s| s.to_str())
                .unwrap_or_default();
            let filename = if extension.is_empty() {
                format!("{stem} ({suffix})")
            } else {
                format!("{stem} ({suffix}).{extension}")
            };
            name = relative
                .with_file_name(filename)
                .to_string_lossy()
                .replace('\\', "/");
            suffix += 1;
        }
        if name.len() > u16::MAX as usize
            || name.split('/').any(|part| {
                part.is_empty() || part == "." || part == ".." || part.contains([':', '\0'])
            })
        {
            return Err(invalid("Caminho de entrada ZIP inválido"));
        }
        Ok(name)
    }
}

fn invalid(message: &str) -> ArchiveError {
    ArchiveError::InvalidInput(message.into())
}

fn marker(app: &tauri::AppHandle) -> Result<PathBuf, ArchiveError> {
    let dir = app
        .path()
        .app_local_data_dir()
        .map_err(|err| ArchiveError::Execution(err.to_string()))?;
    fs::create_dir_all(&dir)?;
    Ok(dir.join("progressive-zip.json"))
}

fn sync_parent(path: &Path) -> io::Result<()> {
    #[cfg(unix)]
    File::open(path.parent().unwrap_or_else(|| Path::new(".")))?.sync_all()?;
    #[cfg(not(unix))]
    let _ = path;
    Ok(())
}

#[cfg(windows)]
fn move_windows(source: &Path, output: &Path, replace: bool) -> io::Result<()> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::{
        MoveFileExW, MOVEFILE_REPLACE_EXISTING, MOVEFILE_WRITE_THROUGH,
    };
    let from: Vec<u16> = source
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let to: Vec<u16> = output
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let flags = MOVEFILE_WRITE_THROUGH
        | if replace {
            MOVEFILE_REPLACE_EXISTING
        } else {
            0
        };
    if unsafe { MoveFileExW(from.as_ptr(), to.as_ptr(), flags) } == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

fn save_json(path: &Path, value: &impl Serialize) -> Result<(), ArchiveError> {
    let parent = path
        .parent()
        .ok_or_else(|| invalid("Diretório de recuperação ausente"))?;
    let mut temp = tempfile::NamedTempFile::new_in(parent)?;
    serde_json::to_writer(&mut temp, value)
        .map_err(|err| ArchiveError::Execution(err.to_string()))?;
    temp.as_file().sync_all()?;
    let temp = temp.into_temp_path();
    #[cfg(windows)]
    move_windows(&temp, path, true)?;
    #[cfg(not(windows))]
    fs::rename(&temp, path)?;
    sync_parent(path)?;
    Ok(())
}

fn load_job(marker: &Path) -> Result<Option<(PathBuf, Job)>, ArchiveError> {
    let contents = match fs::read(marker) {
        Ok(data) => data,
        Err(err) if err.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(err) => return Err(err.into()),
    };
    let state: PathBuf = serde_json::from_slice(&contents)
        .map_err(|err| ArchiveError::Execution(err.to_string()))?;
    let file = File::open(&state)?;
    let job: Job =
        serde_json::from_reader(file).map_err(|err| ArchiveError::Execution(err.to_string()))?;
    if !matches!(job.format, ArchiveFormat::Zip | ArchiveFormat::Zstd)
        || job.entries.len() > job.paths.len()
    {
        return Err(invalid("Registro de recuperação do pacote inválido"));
    }
    Ok(Some((state, job)))
}

fn require_job(marker: &Path) -> Result<(PathBuf, Job), ArchiveError> {
    load_job(marker)?.ok_or_else(|| invalid("Nenhum pacote pendente"))
}

fn source_unchanged(job: &Job, path: &str) -> Result<(), ArchiveError> {
    if job.stamps.get(path) != Some(&source_stamp(Path::new(path))?) {
        return Err(invalid("Original alterado desde o início do lote"));
    }
    Ok(())
}

fn append_item(
    state: &Path,
    mut job: Job,
    original: String,
    optimized: Option<String>,
) -> Result<FinalizeItemResult, ArchiveError> {
    if job.paths.get(job.entries.len()) != Some(&original) {
        return Err(invalid("Arquivo fora da sequência registrada no pacote"));
    }
    if is_processing_cancelled() {
        return Err(ArchiveError::Cancelled);
    }
    source_unchanged(&job, &original)?;
    let source = Path::new(&original);
    let input = optimized.as_deref().map_or(source, Path::new);
    if optimized.is_some()
        && (input.parent() != Some(state.with_file_name("media").as_path())
            || !is_pending_media_temp(input)
            || !fs::symlink_metadata(input)?.is_file()
            || fs::metadata(input)?.len() == 0)
    {
        return Err(invalid("Temporário de mídia inválido para o pacote"));
    }
    let archive_path = job.data_path(state);
    let mut archive = OpenOptions::new()
        .read(true)
        .write(true)
        .open(&archive_path)?;
    let offset = job.data_end();
    if archive.metadata()?.len() < offset {
        return Err(invalid("O pacote pendente perdeu dados gravados"));
    }
    if let Some(last) = job.entries.last() {
        last.verify_in(job.format, &mut archive, true)?;
    }
    let mut entry = Entry {
        mtime: fs::metadata(source)?
            .modified()?
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |value| value.as_secs()),
        name: job.entry_name(source, input)?,
        offset,
        data_offset: 0,
        compressed: 0,
        bytes: 0,
        crc: 0,
        hash: [0; 32],
        original: original.clone(),
    };
    archive.set_len(offset)?;
    archive.seek(SeekFrom::Start(offset))?;
    let mut reader = File::open(input)?;
    if job.format == ArchiveFormat::Zstd {
        tar_zstd::write_entry(&mut archive, &mut entry, &mut reader, job.level)?;
    } else {
        archive.write_all(&entry.local())?;
        entry.data_offset = archive.stream_position()?;
        let mut encoder = DeflateEncoder::new(&mut archive, Compression::new(5));
        (entry.bytes, entry.crc, entry.hash) = copy_hashed(&mut reader, &mut encoder, true)?;
        encoder.finish()?;
        entry.compressed = archive.stream_position()? - entry.data_offset;
        archive.seek(SeekFrom::Start(offset))?;
        archive.write_all(&entry.local())?;
        archive.seek(SeekFrom::Start(entry.end()))?;
    }
    drop(reader);
    job.entries.push(entry);
    job.write_end(&mut archive)?;
    archive.sync_all()?;
    job.entries
        .last()
        .unwrap()
        .verify_in(job.format, &mut archive, true)?;
    source_unchanged(&job, &original)?;
    // Persist the archive offsets and digest before making any change to the source.
    save_json(state, &job)?;

    let mut result = FinalizeItemResult {
        original_path: original.clone(),
        final_path: job.archive_path.to_string_lossy().into_owned(),
        status: "original_left".into(),
        recovery_path: None,
        trash_unavailable: false,
    };
    if is_processing_cancelled() {
        return Ok(result);
    }
    let recovery = tempfile::Builder::new()
        .prefix(".omega-recovery-")
        .tempdir_in(
            source
                .parent()
                .ok_or_else(|| invalid("Pasta do original ausente"))?,
        )?
        .keep();
    let backup = recovery.join(
        source
            .file_name()
            .ok_or_else(|| invalid("Nome do original ausente"))?,
    );
    if fs::rename(source, &backup).is_err() {
        let _ = fs::remove_dir(&recovery);
        return Ok(result);
    }
    result.recovery_path = Some(backup.to_string_lossy().into_owned());
    if check_moved_source(source, &backup, Some(&job.stamps)).is_err() {
        // Preserve a changed or substituted source even if its original name is now occupied.
        if fs::hard_link(&backup, source).is_ok() {
            let _ = fs::remove_file(&backup);
            let _ = fs::remove_dir(&recovery);
            result.recovery_path = None;
        }
        return Ok(result);
    }
    if fs::remove_file(&backup).is_ok() {
        result.status = "original_deleted".into();
        result.recovery_path = None;
        let _ = fs::remove_dir(&recovery);
    }
    if let Some(temp) = optimized {
        let _ = fs::remove_file(temp);
    }
    Ok(result)
}

fn clear_marker(marker: &Path) -> io::Result<()> {
    #[cfg(windows)]
    {
        let done = marker.with_extension("completed");
        move_windows(marker, &done, true)?;
        let _ = fs::remove_file(done);
    }
    #[cfg(not(windows))]
    {
        fs::remove_file(marker)?;
        sync_parent(marker)?;
    }
    Ok(())
}

fn clean_media_dir(state: &Path) -> Result<(), ArchiveError> {
    let dir = state.with_file_name("media");
    let metadata = match fs::symlink_metadata(&dir) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(error.into()),
    };
    if !metadata.is_dir() {
        return Err(invalid("Pasta temporária do pacote inválida"));
    }
    for entry in fs::read_dir(&dir)? {
        let entry = entry?;
        if !entry.file_type()?.is_file()
            || !entry
                .file_name()
                .to_string_lossy()
                .starts_with(".omega_tmp_")
        {
            return Err(invalid("Arquivo inesperado na pasta temporária do pacote"));
        }
        fs::remove_file(entry.path())?;
    }
    fs::remove_dir(&dir)?;
    Ok(())
}

fn finish_job(marker: &Path, state: &Path, mut job: Job) -> Result<FinalizeResult, ArchiveError> {
    clean_media_dir(state)?;
    let data = job.data_path(state);
    if job.entries.is_empty() {
        // No originals were removed from an empty job.
        clear_marker(marker)?;
        let _ = fs::remove_file(&data);
        let _ = fs::remove_file(state);
        if let Some(dir) = state.parent() {
            let _ = fs::remove_dir(dir);
        }
        return Ok(FinalizeResult {
            archive_path: None,
            archive_size_bytes: None,
            archives: vec![],
            items: vec![],
            replacement_error: None,
        });
    }

    if data.exists() {
        #[cfg(unix)]
        if job.archive_path.exists() {
            use std::os::unix::fs::MetadataExt;
            let existing = fs::metadata(&job.archive_path)?;
            let partial = fs::metadata(&data)?;
            // Publication may have been interrupted after linking the final name.
            if existing.dev() == partial.dev() && existing.ino() == partial.ino() {
                sync_parent(&job.archive_path)?;
                fs::remove_file(&data)?;
                return finish_job(marker, state, job);
            }
        }
        if job.archive_path.exists() {
            let dir = job
                .archive_path
                .parent()
                .ok_or_else(|| invalid("Pasta de destino ausente"))?;
            let extension = pack_extension(job.format);
            let stem = job
                .archive_path
                .file_name()
                .and_then(|name| name.to_str())
                .and_then(|name| name.strip_suffix(extension))
                .map(|name| name.trim_end_matches('.'))
                .unwrap_or("OmegaPack");
            job.archive_path = unique_suffixed_path(dir, stem, Some(extension));
            save_json(state, &job)?;
        }
        let mut archive = OpenOptions::new().read(true).write(true).open(&data)?;
        for entry in &job.entries {
            entry.verify_in(job.format, &mut archive, false)?;
        }
        archive.set_len(job.data_end())?;
        archive.seek(SeekFrom::Start(job.data_end()))?;
        job.write_end(&mut archive)?;
        archive.sync_all()?;
        drop(archive);
        verify_archive(&data, None, |_| {})?;
        #[cfg(windows)]
        move_windows(&data, &job.archive_path, false)?;
        #[cfg(not(windows))]
        {
            fs::hard_link(&data, &job.archive_path)?;
            sync_parent(&job.archive_path)?;
            fs::remove_file(&data)?;
        }
    } else {
        // A crash may occur after publication but before removing the recovery marker.
        let mut archive = File::open(&job.archive_path)?;
        for entry in &job.entries {
            entry.verify_in(job.format, &mut archive, false)?;
        }
        verify_archive(&job.archive_path, None, |_| {})?;
    }
    let length = fs::metadata(&job.archive_path)?.len();
    let path = job.archive_path.to_string_lossy().into_owned();
    clear_marker(marker)?;
    let _ = fs::remove_file(state);
    if let Some(dir) = state.parent() {
        let _ = fs::remove_dir(dir);
    }
    let item_count = job.entries.len();
    let items = job
        .entries
        .into_iter()
        .map(|entry| FinalizeItemResult {
            original_path: entry.original,
            final_path: path.clone(),
            status: "packed".into(),
            recovery_path: None,
            trash_unavailable: false,
        })
        .collect();
    Ok(FinalizeResult {
        archive_path: Some(path.clone()),
        archive_size_bytes: Some(length),
        archives: vec![ArchiveOutputInfo {
            path,
            size_bytes: length,
            format: job.format,
            item_count,
            volume_count: None,
        }],
        items,
        replacement_error: None,
    })
}

async fn with_marker<T: Send + 'static>(
    app: tauri::AppHandle,
    run: impl FnOnce(&Path) -> Result<T, ArchiveError> + Send + 'static,
) -> Result<T, ArchiveError> {
    let marker = marker(&app)?;
    tokio::task::spawn_blocking(move || {
        let guard = OpenOptions::new()
            .create(true)
            .truncate(false)
            .read(true)
            .write(true)
            .open(marker.with_extension("lock"))?;
        guard.lock()?;
        run(&marker)
    })
    .await
    .map_err(|err| ArchiveError::Execution(err.to_string()))?
}

#[tauri::command]
pub async fn get_progressive_zip(
    app: tauri::AppHandle,
) -> Result<Option<PendingZip>, ArchiveError> {
    with_marker(app, |marker| {
        Ok(load_job(marker)?.map(|(state, job)| job.pending(&state)))
    })
    .await
}

#[tauri::command]
pub async fn begin_progressive_zip(
    app: tauri::AppHandle,
    paths: Vec<String>,
    options: PackOptions,
    workflow: serde_json::Value,
) -> Result<PendingZip, ArchiveError> {
    with_marker(app, move |marker| {
        if !matches!(options.format, ArchiveFormat::Zip | ArchiveFormat::Zstd)
            || options.password.is_some() || options.volume_size_bytes.is_some() || paths.is_empty()
        {
            return Err(invalid(
                "O modo de baixo espaço exige um ZIP ou TAR.ZST único sem senha, sem volumes e com arquivos de entrada",
            ));
        }
        if load_job(marker)?.is_some() {
            return Err(invalid("Já existe um pacote pendente"));
        }
        let stamps = paths
            .iter()
            .map(|path| Ok((path.clone(), source_stamp(Path::new(path))?)))
            .collect::<Result<HashMap<_, _>, io::Error>>()?;
        if stamps.len() != paths.len() {
            return Err(invalid("Arquivos duplicados no lote"));
        }
        let originals: Vec<PathBuf> = paths.iter().map(PathBuf::from).collect();
        let dir = common_ancestor_dir(&originals)
            .or_else(|| originals[0].parent().map(Path::to_path_buf))
            .ok_or_else(|| invalid("Pasta do ZIP ausente"))?;
        let (name, extension) = archive_output_name(
            options.archive_name.as_deref(),
            "OmegaPack",
            options.format,
            false,
            None,
        )?;
        let archive_path = unique_suffixed_path(&dir, &name, Some(extension));
        let temporary = tempfile::Builder::new()
            .prefix(".omega-zip-")
            .tempdir_in(dir)?;
        let state = temporary.path().join("recovery.json");
        let job = Job {
            format: options.format,
            level: i32::from(options.level.unwrap_or(7).clamp(1, 19)),
            archive_path,
            paths,
            stamps,
            workflow,
            entries: vec![],
        };
        File::create(job.data_path(&state))?.sync_all()?;
        save_json(&state, &job)?;
        sync_parent(temporary.path())?;
        // Once the pointer can become visible, leave the recovery directory on disk.
        let _ = temporary.keep();
        save_json(marker, &state)?;
        reset_processing_cancelled();
        Ok(job.pending(&state))
    })
    .await
}

#[tauri::command]
pub async fn resume_progressive_zip(app: tauri::AppHandle) -> Result<PendingZip, ArchiveError> {
    with_marker(app, |marker| {
        let (state, job) = require_job(marker)?;
        if !job.data_path(&state).exists() {
            return Err(invalid(
                "O pacote já foi gravado. Finalize o registro pendente.",
            ));
        }
        let mut archive = File::open(job.data_path(&state))?;
        for entry in &job.entries {
            entry.verify_in(job.format, &mut archive, false)?;
        }
        clean_media_dir(&state)?;
        reset_processing_cancelled();
        Ok(job.pending(&state))
    })
    .await
}

#[tauri::command]
pub async fn append_progressive_zip(
    app: tauri::AppHandle,
    original: String,
    optimized: Option<String>,
) -> Result<FinalizeItemResult, ArchiveError> {
    with_marker(app, move |marker| {
        let (state, job) = require_job(marker)?;
        append_item(&state, job, original, optimized)
    })
    .await
}

#[tauri::command]
pub async fn finish_progressive_zip(app: tauri::AppHandle) -> Result<FinalizeResult, ArchiveError> {
    with_marker(app, |marker| {
        let (state, job) = require_job(marker)?;
        reset_processing_cancelled();
        finish_job(marker, &state, job)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn committed_entries_survive_an_interrupted_append() {
        for format in [ArchiveFormat::Zip, ArchiveFormat::Zstd] {
            check_interrupted_append(format);
        }
    }

    fn check_interrupted_append(format: ArchiveFormat) {
        let fixture = tempfile::tempdir().unwrap();
        let work = fixture.path();
        let marker = work.join("marker.json");
        let storage = work.join("journal");
        fs::create_dir(&storage).unwrap();
        let state = storage.join("recovery.json");
        let extension = pack_extension(format);
        let data = storage.join(format!("data.{extension}"));
        let destination = work.join(format!("final.{extension}"));
        let first_name = if format == ArchiveFormat::Zstd {
            format!("primeiro-{}.txt", "ação".repeat(25))
        } else {
            "primeiro-ação.txt".to_owned()
        };
        let first = work.join(&first_name);
        let second = work.join("segundo.txt");
        fs::write(&first, b"committed content").unwrap();
        fs::write(&second, b"source that must stay intact").unwrap();
        File::create(&data).unwrap();
        let paths: Vec<String> = [&first, &second]
            .iter()
            .map(|p| p.to_string_lossy().into_owned())
            .collect();
        let stamps = paths
            .iter()
            .map(|p| (p.clone(), source_stamp(Path::new(p)).unwrap()))
            .collect();
        let job = Job {
            format,
            level: 7,
            archive_path: destination.clone(),
            paths: paths.clone(),
            stamps,
            workflow: serde_json::Value::Null,
            entries: vec![],
        };
        save_json(&state, &job).unwrap();
        save_json(&marker, &state).unwrap();
        reset_processing_cancelled();

        let saved = append_item(&state, job, paths[0].clone(), None).unwrap();
        assert_eq!(saved.status, "original_deleted");
        assert!(!first.exists());
        assert!(second.exists());

        let (_, job) = require_job(&marker).unwrap();
        let complete_header_end = job.entries[0].data_offset;
        // A checkpoint that cannot be published must leave the next source intact.
        let blocked_state = storage.join("blocked.json");
        fs::create_dir(&blocked_state).unwrap();
        assert!(append_item(&blocked_state, job, paths[1].clone(), None).is_err());
        assert_eq!(fs::read(&second).unwrap(), b"source that must stay intact");
        fs::remove_dir(&blocked_state).unwrap();
        let (_, job) = require_job(&marker).unwrap();
        // Simulate a failed next commit after its writes overwrote the ZIP index.
        let mut archive = OpenOptions::new().write(true).open(&data).unwrap();
        archive.set_len(job.data_end()).unwrap();
        archive.seek(SeekFrom::End(0)).unwrap();
        archive.write_all(b"interrupted write").unwrap();
        drop(archive);
        let mut archive = File::open(&data).unwrap();
        job.entries[0]
            .verify_in(format, &mut archive, false)
            .unwrap();
        drop(archive);
        assert_eq!(
            require_job(&marker).unwrap().1.pending(&state).remaining,
            vec![paths[1].clone()]
        );

        // Detect corruption of a confirmed entry before another source is touched.
        let mut archive = OpenOptions::new()
            .read(true)
            .write(true)
            .open(&data)
            .unwrap();
        archive.seek(SeekFrom::Start(complete_header_end)).unwrap();
        let mut byte = [0];
        archive.read_exact(&mut byte).unwrap();
        archive.seek(SeekFrom::Start(complete_header_end)).unwrap();
        archive.write_all(&[byte[0] ^ 0xff]).unwrap();
        drop(archive);
        let (_, job) = require_job(&marker).unwrap();
        assert!(append_item(&state, job, paths[1].clone(), None).is_err());
        assert_eq!(fs::read(&second).unwrap(), b"source that must stay intact");

        let mut archive = OpenOptions::new().write(true).open(&data).unwrap();
        archive.seek(SeekFrom::Start(complete_header_end)).unwrap();
        archive.write_all(&byte).unwrap();
        drop(archive);
        let (_, job) = require_job(&marker).unwrap();
        let finished = finish_job(&marker, &state, job).unwrap();
        assert_eq!(finished.items.len(), 1);
        assert!(destination.exists());
        if format == ArchiveFormat::Zstd {
            let decoder =
                zstd::stream::read::Decoder::new(File::open(&destination).unwrap()).unwrap();
            let mut tar = tar::Archive::new(decoder);
            let mut entries = tar.entries().unwrap();
            let mut file = entries.next().unwrap().unwrap();
            assert_eq!(file.path().unwrap().as_ref(), Path::new(&first_name));
            let mut bytes = Vec::new();
            file.read_to_end(&mut bytes).unwrap();
            assert_eq!(bytes, b"committed content");
            assert!(entries.next().is_none());
        }
        assert!(second.exists());
        assert!(!marker.exists());
    }
}
