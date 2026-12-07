param(
    [ValidateSet("Compile", "Package")]
    [string]$Phase,
    [string]$Sidecars,
    [string]$OutputDir
)
$ErrorActionPreference = "Stop"
$project = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$stage = Join-Path $project "src-tauri/target/public-windows"
$stageTauri = Join-Path $stage "src-tauri"
$bin = Join-Path $stageTauri "binaries"
$target = if ($env:CARGO_TARGET_DIR) { [IO.Path]::GetFullPath($env:CARGO_TARGET_DIR, $stageTauri) } else { Join-Path $stageTauri "target" }
$release = Join-Path $target "release"
$destination = if ($OutputDir) { [IO.Path]::GetFullPath($OutputDir) } else { Join-Path $project "github" }
$triple = "x86_64-pc-windows-msvc"

function Invoke-Tauri {
    & (Join-Path $project "node_modules/.bin/tauri.cmd") @args
    if ($LASTEXITCODE -ne 0) { throw "Tauri failed (exit $LASTEXITCODE)" }
}

if ($Phase -eq "Compile") {
    New-Item -ItemType Directory -Force $bin, $release | Out-Null
    foreach ($file in @("src", "public", "package.json", "package-lock.json", "index.html", "vite.config.ts", "tsconfig.json", "tsconfig.node.json", ".gitignore")) {
        Copy-Item -Recurse -Force (Join-Path $project $file) $stage
    }
    foreach ($file in @("src", "icons", "capabilities", "Cargo.toml", "Cargo.lock", "build.rs", "tauri.conf.json", "tauri.public.conf.json", "windows/hooks.public.nsh")) {
        $destinationPath = Join-Path $stageTauri $file
        New-Item -ItemType Directory -Force (Split-Path -Parent $destinationPath) | Out-Null
        Copy-Item -Recurse -Force (Join-Path $project "src-tauri/$file") (Split-Path -Parent $destinationPath)
    }
    if (!(Test-Path (Join-Path $stage "node_modules"))) {
        New-Item -ItemType Junction -Path (Join-Path $stage "node_modules") -Target (Join-Path $project "node_modules") | Out-Null
    }
    $env:VITE_OMEGA_EDITION = "public"
    '{"bundle":{"externalBin":[]}}' | Set-Content -Encoding utf8 (Join-Path $stageTauri "tauri.public.compile.json")
    Push-Location $stage
    try {
        Invoke-Tauri build --no-bundle --ci --features public-edition --config src-tauri/tauri.public.conf.json --config src-tauri/tauri.public.compile.json
    } finally { Pop-Location }
    return
}

if (!(Test-Path (Join-Path $release "omegacompress.exe"))) { throw "Run the Compile phase first." }
$sidecarDir = (Resolve-Path $Sidecars).Path
New-Item -ItemType Directory -Force $destination | Out-Null
foreach ($tool in @("ffmpeg", "ffprobe")) {
    $exe = Join-Path $sidecarDir "$tool.exe"
    $encoders = (& $exe -hide_banner -encoders 2>&1 | Out-String)
    if ($LASTEXITCODE -ne 0 -or $encoders -match '(?im)^\s*[VAS][.A-Z]{5}\s+(hevc\S*|libx265\S*|h264\S*|libx264\S*|aac\S*)\s') {
        throw "Unexpected public encoder list in $tool."
    }
    foreach ($required in @("libsvtav1", "libvpx-vp9", "apng", "av1_nvenc", "av1_qsv", "av1_amf")) {
        if ($encoders -notmatch ('\b' + [regex]::Escape($required) + '\b')) {
            throw "Missing public encoder $required in $tool."
        }
    }
    $decoders = (& $exe -hide_banner -decoders 2>&1 | Out-String)
    if ($LASTEXITCODE -ne 0 -or $decoders -match '(?im)^\s*[VAS][.A-Z]{5}\s+(hevc\S*|libde265\S*|libopenh265\S*)\s') {
        throw "The public tool $tool must not provide an HEVC decoder."
    }
    $codecs = (& $exe -hide_banner -codecs 2>&1 | Out-String)
    if ($LASTEXITCODE -ne 0 -or $codecs -match '(?im)^\s*(D[.E]|\.E)[.A-Z]{4}\s+hevc\s') {
        throw "The public tool $tool exposes HEVC encoding or decoding."
    }
}

foreach ($tool in @("ffmpeg", "ffprobe")) {
    Copy-Item -LiteralPath (Join-Path $sidecarDir "$tool.exe") -Destination (Join-Path $bin "${tool}-$triple.exe") -Force
}
foreach ($tool in @("avifenc", "cwebp", "7z")) {
    Copy-Item -LiteralPath (Join-Path $project "src-tauri/binaries/${tool}-$triple.exe") -Destination $bin -Force
}
Copy-Item -LiteralPath (Join-Path $project "src-tauri/binaries/7z.dll") -Destination $bin -Force
Copy-Item -LiteralPath (Join-Path $project "github/LICENCAS.md") -Destination $stageTauri -Force
$resources = @{ "binaries/7z.dll" = "7z.dll"; "LICENCAS.md" = "LICENCAS.md" }
foreach ($dll in Get-ChildItem -File $sidecarDir -Filter "*.dll") {
    Copy-Item -LiteralPath $dll.FullName -Destination $bin -Force
    $resources["binaries/$($dll.Name)"] = $dll.Name
}
$bundleConfig = Join-Path $stageTauri "tauri.public.resources.json"
@{ bundle = @{ resources = $resources } } | ConvertTo-Json -Depth 4 | Set-Content -Encoding utf8 $bundleConfig

Push-Location $stage
try {
    Invoke-Tauri bundle --bundles nsis --ci --features public-edition --config src-tauri/tauri.public.conf.json --config src-tauri/tauri.public.resources.json
} finally { Pop-Location }

$version = (Get-Content -Raw (Join-Path $stage "package.json") | ConvertFrom-Json).version
$stem = "OmegaCompress-Public_${version}_x64"
$installer = Get-ChildItem (Join-Path $release "bundle/nsis") -Filter "*${version}*_x64-setup.exe" | Select-Object -First 1
if (!$installer) { throw "No NSIS installer produced for $version." }
Copy-Item -LiteralPath $installer.FullName -Destination (Join-Path $destination "$stem-setup.exe") -Force

$portable = Join-Path $stage "portable"
New-Item -ItemType Directory -Force $portable | Out-Null
Copy-Item -LiteralPath (Join-Path $release "omegacompress.exe") -Destination (Join-Path $portable "OmegaCompress.exe") -Force
foreach ($tool in @("ffmpeg", "ffprobe", "avifenc", "cwebp", "7z")) {
    Copy-Item -LiteralPath (Join-Path $bin "${tool}-$triple.exe") -Destination (Join-Path $portable "$tool.exe") -Force
}
$portableNames = @("OmegaCompress.exe", "ffmpeg.exe", "ffprobe.exe", "avifenc.exe", "cwebp.exe", "7z.exe")
foreach ($resource in $resources.GetEnumerator()) {
    Copy-Item -LiteralPath (Join-Path $stageTauri $resource.Key) -Destination (Join-Path $portable $resource.Value) -Force
    $portableNames += $resource.Value
}
$portableFiles = $portableNames | ForEach-Object { Join-Path $portable $_ }
Compress-Archive -LiteralPath $portableFiles -DestinationPath (Join-Path $destination "$stem-portable.zip") -Force
