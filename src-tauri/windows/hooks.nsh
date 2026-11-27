!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr HKCU "Software\Classes\*\shell\OmegaCompress" "" "Abrir ou Comprimir com OmegaCompress"
  WriteRegStr HKCU "Software\Classes\*\shell\OmegaCompress" "Icon" "$INSTDIR\OmegaCompress.exe,0"
  WriteRegStr HKCU "Software\Classes\*\shell\OmegaCompress\command" "" '"$INSTDIR\OmegaCompress.exe" "%1"'

  WriteRegStr HKCU "Software\Classes\Directory\shell\OmegaCompress" "" "Comprimir pasta com OmegaCompress"
  WriteRegStr HKCU "Software\Classes\Directory\shell\OmegaCompress" "Icon" "$INSTDIR\OmegaCompress.exe,0"
  WriteRegStr HKCU "Software\Classes\Directory\shell\OmegaCompress\command" "" '"$INSTDIR\OmegaCompress.exe" "%1"'
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  DeleteRegKey HKCU "Software\Classes\*\shell\OmegaCompress"
  DeleteRegKey HKCU "Software\Classes\Directory\shell\OmegaCompress"
!macroend
