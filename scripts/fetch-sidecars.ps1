<#
.SYNOPSIS
    Downloads, SHA-256 verifies, and installs pinned OmegaCompress sidecar binaries
    into src-tauri/binaries/ using Tauri's target-triple naming convention.
#>
[CmdletBinding()]
param(
    [string]$TargetTriple,
    [switch]$Force
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

function Get-HostTargetTriple {
    $rustc = Get-Command rustc -ErrorAction SilentlyContinue
    if (-not $rustc) {
        throw "rustc was not found in PATH. Install Rust or pass -TargetTriple explicitly."
    }
    $lines = & rustc -vV
    if ($LASTEXITCODE -ne 0) {
        throw "rustc -vV failed with exit code $LASTEXITCODE."
    }
    foreach ($line in $lines) {
        if ($line -match '^host:\s*(\S+)$') {
            return $Matches[1]
        }
    }
    throw "Could not parse host target triple from 'rustc -vV'."
}

function Invoke-VerifiedDownload {
    param(
        [Parameter(Mandatory)][string]$Url,
        [Parameter(Mandatory)][string]$OutFile,
        [Parameter(Mandatory)][string]$ExpectedSha256
    )

    if ((Test-Path $OutFile) -and (-not $Force)) {
        $existingHash = (Get-FileHash -Path $OutFile -Algorithm SHA256).Hash.ToLowerInvariant()
        if ($existingHash -eq $ExpectedSha256.ToLowerInvariant()) {
            Write-Host "  [cached] $(Split-Path -Leaf $OutFile) (SHA-256 OK)"
            return
        }
        Write-Warning "  Cached file hash mismatch for $OutFile; re-downloading."
    }

    Write-Host "  [download] $Url"
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    Invoke-WebRequest -UseBasicParsing -Uri $Url -OutFile $OutFile -Headers @{ 'User-Agent' = 'OmegaCompress-FetchSidecars/1.0' }

    $actualHash = (Get-FileHash -Path $OutFile -Algorithm SHA256).Hash.ToLowerInvariant()
    $expected = $ExpectedSha256.ToLowerInvariant()
    if ($actualHash -ne $expected) {
        Remove-Item -Force -ErrorAction SilentlyContinue $OutFile
        throw "SHA-256 verification failed for $Url`n  Expected: $expected`n  Actual:   $actualHash"
    }
    Write-Host "  [sha256 OK] $actualHash"
}

if (-not $TargetTriple) {
    $TargetTriple = Get-HostTargetTriple
}

if ($TargetTriple -ne 'x86_64-pc-windows-msvc') {
    throw "Unsupported Windows target triple '$TargetTriple'. Expected 'x86_64-pc-windows-msvc' (or use scripts/fetch-sidecars.sh on Linux/macOS)."
}

$RepoRoot = Split-Path -Parent $PSScriptRoot
$BinDir = Join-Path $RepoRoot 'src-tauri\binaries'
$CacheDir = Join-Path $env:TEMP 'omegacom-sidecar-cache'
$ExtractDir = Join-Path $env:TEMP ("omegacom-sidecar-extract-" + [guid]::NewGuid().ToString('N'))

New-Item -ItemType Directory -Force -Path $BinDir | Out-Null
New-Item -ItemType Directory -Force -Path $CacheDir | Out-Null
New-Item -ItemType Directory -Force -Path $ExtractDir | Out-Null

# Pinned official releases (Windows x86_64)
$Manifest = @{
    SevenZipZstd = @{
        Version = 'v26.05-v1.5.7-R1'
        Url     = 'https://github.com/mcmilk/7-Zip-zstd/releases/download/v26.05-v1.5.7-R1/7z26.05-zstd-x64.exe'
        Sha256  = '430e398037520a52a35dedf45472eb3ea62073b7bf53bfdd37d2b663f50f5530'
        File    = '7z26.05-zstd-x64.exe'
    }
    FFmpeg = @{
        Version = '9.0.2-full_build'
        Url     = 'https://www.gyan.dev/ffmpeg/builds/packages/ffmpeg-9.0.2-full_build.7z'
        Sha256  = 'f0e46253c70dfe902bac915dfb4224f0cf1b7c6eeab9da2ccc9a5581f9a71b13'
        File    = 'ffmpeg-9.0.2-full_build.7z'
    }
    LibAvif = @{
        Version = 'v1.4.2'
        Url     = 'https://github.com/AOMediaCodec/libavif/releases/download/v1.4.2/windows-artifacts.zip'
        Sha256  = 'cb2d9fea43dcbab1d0707e3b37eb7b08070ad2fb60a2c188c39ec12382c0484a'
        File    = 'libavif-v1.4.2-windows-artifacts.zip'
    }
    LibWebp = @{
        Version = '1.6.0-no-wic'
        Url     = 'https://storage.googleapis.com/downloads.webmproject.org/releases/webp/libwebp-1.6.0-windows-x64-no-wic.zip'
        Sha256  = '00356ae0ad7c466ff2e0e7db2233233c2165563ff08d03827c1a05b4f47606af'
        File    = 'libwebp-1.6.0-windows-x64-no-wic.zip'
    }
}

Write-Host "Fetching OmegaCompress sidecars for target triple: $TargetTriple"
Write-Host "Destination: $BinDir"

try {
    # 1. 7-Zip-zstd (7z.exe + 7z.dll) — fetched first so it can extract .7z archives
    Write-Host "`n[1/4] 7-Zip-zstd ($($Manifest.SevenZipZstd.Version))"
    $z7Archive = Join-Path $CacheDir $Manifest.SevenZipZstd.File
    Invoke-VerifiedDownload -Url $Manifest.SevenZipZstd.Url -OutFile $z7Archive -ExpectedSha256 $Manifest.SevenZipZstd.Sha256

    $z7Extract = Join-Path $ExtractDir '7z'
    New-Item -ItemType Directory -Force -Path $z7Extract | Out-Null
    & tar.exe -xf $z7Archive -C $z7Extract 7z.exe 7z.dll
    if ($LASTEXITCODE -ne 0) {
        throw "tar.exe failed extracting 7z.exe and 7z.dll from $z7Archive (exit $LASTEXITCODE)"
    }
    $SevenZipOut = Join-Path $BinDir "7z-$TargetTriple.exe"
    $SevenZipDllOut = Join-Path $BinDir '7z.dll'
    Copy-Item -Force (Join-Path $z7Extract '7z.exe') $SevenZipOut
    Copy-Item -Force (Join-Path $z7Extract '7z.dll') $SevenZipDllOut

    # 2. FFmpeg + FFprobe (Gyan.dev static GPL full build)
    Write-Host "`n[2/4] FFmpeg + FFprobe ($($Manifest.FFmpeg.Version))"
    $ffArchive = Join-Path $CacheDir $Manifest.FFmpeg.File
    Invoke-VerifiedDownload -Url $Manifest.FFmpeg.Url -OutFile $ffArchive -ExpectedSha256 $Manifest.FFmpeg.Sha256

    $ffExtract = Join-Path $ExtractDir 'ffmpeg'
    New-Item -ItemType Directory -Force -Path $ffExtract | Out-Null
    & (Join-Path $z7Extract '7z.exe') e -y "-o$ffExtract" $ffArchive 'ffmpeg-9.0.2-full_build\bin\ffmpeg.exe' 'ffmpeg-9.0.2-full_build\bin\ffprobe.exe' | Out-Null
    if ($LASTEXITCODE -ne 0) {
        throw "7z.exe failed extracting ffmpeg/ffprobe from $ffArchive (exit $LASTEXITCODE)"
    }
    Copy-Item -Force (Join-Path $ffExtract 'ffmpeg.exe') (Join-Path $BinDir "ffmpeg-$TargetTriple.exe")
    Copy-Item -Force (Join-Path $ffExtract 'ffprobe.exe') (Join-Path $BinDir "ffprobe-$TargetTriple.exe")

    # 3. avifenc (libavif)
    Write-Host "`n[3/4] avifenc (libavif $($Manifest.LibAvif.Version))"
    $avifArchive = Join-Path $CacheDir $Manifest.LibAvif.File
    Invoke-VerifiedDownload -Url $Manifest.LibAvif.Url -OutFile $avifArchive -ExpectedSha256 $Manifest.LibAvif.Sha256

    $avifExtract = Join-Path $ExtractDir 'libavif'
    Expand-Archive -Force -Path $avifArchive -DestinationPath $avifExtract
    Copy-Item -Force (Join-Path $avifExtract 'avifenc.exe') (Join-Path $BinDir "avifenc-$TargetTriple.exe")

    # 4. cwebp (libwebp)
    Write-Host "`n[4/4] cwebp (libwebp $($Manifest.LibWebp.Version))"
    $webpArchive = Join-Path $CacheDir $Manifest.LibWebp.File
    Invoke-VerifiedDownload -Url $Manifest.LibWebp.Url -OutFile $webpArchive -ExpectedSha256 $Manifest.LibWebp.Sha256

    $webpExtract = Join-Path $ExtractDir 'libwebp'
    Expand-Archive -Force -Path $webpArchive -DestinationPath $webpExtract
    Copy-Item -Force (Join-Path $webpExtract 'libwebp-1.6.0-windows-x64-no-wic\bin\cwebp.exe') (Join-Path $BinDir "cwebp-$TargetTriple.exe")

    Write-Host "`nInstalled sidecars in ${BinDir}:"
    Get-ChildItem $BinDir | Where-Object { $_.Name -notin @('.gitignore', 'README.md') } |
        Select-Object Name, @{Name='SizeMB';Expression={[math]::Round($_.Length / 1MB, 2)}} |
        Format-Table -AutoSize
}
finally {
    Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $ExtractDir
}
