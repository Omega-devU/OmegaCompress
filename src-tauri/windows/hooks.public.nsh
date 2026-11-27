!macro OMEGA_PUBLIC_ARCHIVE EXT
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.\${EXT}\shell\OmegaCompressPublic.Open" "" "$1"
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.\${EXT}\shell\OmegaCompressPublic.Open" "Icon" "$INSTDIR\omegacompress.exe,0"
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.\${EXT}\shell\OmegaCompressPublic.Open\command" "" '"$INSTDIR\omegacompress.exe" "%1"'
!macroend

!macro OMEGA_PUBLIC_REMOVE_ARCHIVE EXT
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.\${EXT}\shell\OmegaCompressPublic.Open"
!macroend

!macro OMEGA_PUBLIC_ARCHIVES ACTION
  !insertmacro ${ACTION} "7z"
  !insertmacro ${ACTION} "zip"
  !insertmacro ${ACTION} "rar"
  !insertmacro ${ACTION} "tar"
  !insertmacro ${ACTION} "zst"
  !insertmacro ${ACTION} "zstd"
  !insertmacro ${ACTION} "tzst"
  !insertmacro ${ACTION} "tzstd"
  !insertmacro ${ACTION} "gz"
  !insertmacro ${ACTION} "tgz"
  !insertmacro ${ACTION} "bz2"
  !insertmacro ${ACTION} "tbz2"
  !insertmacro ${ACTION} "xz"
  !insertmacro ${ACTION} "txz"
!macroend

!macro NSIS_HOOK_POSTINSTALL
  IfSilent omega_context_done
  StrCmp $PassiveMode "1" omega_context_done
  StrCpy $0 "Add OmegaCompress Public to the File Explorer context menu?"
  StrCpy $1 "Open in OmegaCompress Public"
  StrCpy $2 "Compress with OmegaCompress Public"
  StrCmp $LANGUAGE "1046" 0 omega_context_ask
  StrCpy $0 "Adicionar o OmegaCompress Public ao menu de contexto do Explorador de Arquivos?"
  StrCpy $1 "Abrir no OmegaCompress Public"
  StrCpy $2 "Compactar com OmegaCompress Public"
omega_context_ask:
  MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "$0" IDNO omega_context_done
  WriteRegStr HKCU "Software\Classes\*\shell\OmegaCompressPublic.Queue" "" "$2"
  WriteRegStr HKCU "Software\Classes\*\shell\OmegaCompressPublic.Queue" "Icon" "$INSTDIR\omegacompress.exe,0"
  WriteRegStr HKCU "Software\Classes\*\shell\OmegaCompressPublic.Queue\command" "" '"$INSTDIR\omegacompress.exe" --queue "%1"'
  WriteRegStr HKCU "Software\Classes\Directory\shell\OmegaCompressPublic.Queue" "" "$2"
  WriteRegStr HKCU "Software\Classes\Directory\shell\OmegaCompressPublic.Queue" "Icon" "$INSTDIR\omegacompress.exe,0"
  WriteRegStr HKCU "Software\Classes\Directory\shell\OmegaCompressPublic.Queue\command" "" '"$INSTDIR\omegacompress.exe" --queue "%1"'
  !insertmacro OMEGA_PUBLIC_ARCHIVES OMEGA_PUBLIC_ARCHIVE
omega_context_done:
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  DeleteRegKey HKCU "Software\Classes\*\shell\OmegaCompressPublic.Queue"
  DeleteRegKey HKCU "Software\Classes\Directory\shell\OmegaCompressPublic.Queue"
  !insertmacro OMEGA_PUBLIC_ARCHIVES OMEGA_PUBLIC_REMOVE_ARCHIVE
!macroend
