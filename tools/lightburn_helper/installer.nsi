; Installer for the LightBurn Helper. It installs for the current Windows user only,
; so it needs no administrator rights. Build it with build_installer.sh.
Unicode true
!include MUI2.nsh
!include FileFunc.nsh
!define NAME "LightBurn Helper"
!define EXE "LightBurn Helper.exe"
!define UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\ThankfulForYouLightBurnHelper"

Name "${NAME}"
OutFile "${OUT}"
RequestExecutionLevel user
InstallDir "$LOCALAPPDATA\Programs\LightBurnHelper"
SetCompressor /SOLID lzma
VIProductVersion "2.0.0.0"
VIAddVersionKey "ProductName" "${NAME}"
VIAddVersionKey "FileDescription" "${NAME} Setup"
VIAddVersionKey "FileVersion" "2.0.0.0"
VIAddVersionKey "LegalCopyright" "Thankful For You"

!define MUI_ICON "helper.ico"
!define MUI_UNICON "helper.ico"
!define MUI_COMPONENTSPAGE_NODESC
!define MUI_FINISHPAGE_TITLE "LightBurn Helper is installed"
!define MUI_FINISHPAGE_TEXT "Look for its icon by the clock. The first time you send designs from this computer, LightBurn asks you to approve $\"Thankful For You$\" within 30 seconds."
!define MUI_FINISHPAGE_RUN "$INSTDIR\${EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "Start LightBurn Helper now"
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

; The helper has no window to close politely, so end it before replacing its file.
!macro StopHelper
  nsExec::Exec 'taskkill /F /IM "${EXE}"'
  Pop $0
  Sleep 1000
!macroend

Section "LightBurn Helper" SectionApp
  SectionIn RO
  !insertmacro StopHelper
  SetOutPath "$INSTDIR"
  File "/oname=${EXE}" "${APP}"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$SMPROGRAMS\${NAME}.lnk" "$INSTDIR\${EXE}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayName" "${NAME}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayVersion" "2.0"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "Publisher" "Thankful For You"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayIcon" "$INSTDIR\${EXE}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${UNINSTALL_KEY}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoRepair" 1
SectionEnd

Section "Start with Windows" SectionStartup
  CreateShortcut "$SMSTARTUP\${NAME}.lnk" "$INSTDIR\${EXE}"
SectionEnd

; /NOSTARTUP leaves "Start with Windows" off, for a silent install.
Function .onInit
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "/NOSTARTUP" $1
  ${IfNot} ${Errors}
    !insertmacro UnselectSection ${SectionStartup}
  ${EndIf}
FunctionEnd

; A silent install (/S) shows no finish page, so start the app here instead.
Section "-Start after a silent install"
  ${If} ${Silent}
    Exec '"$INSTDIR\${EXE}"'
  ${EndIf}
SectionEnd

Section "Uninstall"
  !insertmacro StopHelper
  Delete "$SMSTARTUP\${NAME}.lnk"
  Delete "$SMPROGRAMS\${NAME}.lnk"
  Delete "$INSTDIR\${EXE}"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  ; The saved LightBurn permission and the log.
  Delete "$LOCALAPPDATA\ThankfulForYou\LightBurnHelper\pairing.txt"
  Delete "$LOCALAPPDATA\ThankfulForYou\LightBurnHelper\helper.log"
  RMDir "$LOCALAPPDATA\ThankfulForYou\LightBurnHelper"
  RMDir "$LOCALAPPDATA\ThankfulForYou"
  DeleteRegKey HKCU "${UNINSTALL_KEY}"
SectionEnd
