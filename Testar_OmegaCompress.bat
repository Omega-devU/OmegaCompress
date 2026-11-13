@echo off
setlocal
set "ROOT=%~dp0"
set "EXE=%ROOT%src-tauri\target\release\omegacompress.exe"
set "DLL_SRC=%ROOT%src-tauri\binaries\7z.dll"
set "DLL_DST=%ROOT%src-tauri\target\release\7z.dll"

if not exist "%EXE%" (
    echo [OmegaCompress] Executavel nao encontrado em:
    echo   %EXE%
    echo.
    echo Execute "npm run build" e "cargo build --release --manifest-path src-tauri/Cargo.toml --features custom-protocol" primeiro.
    pause
    exit /b 1
)

if not exist "%DLL_DST%" if exist "%DLL_SRC%" (
    copy /Y "%DLL_SRC%" "%DLL_DST%" >nul
)

start "" "%EXE%"
exit /b 0
