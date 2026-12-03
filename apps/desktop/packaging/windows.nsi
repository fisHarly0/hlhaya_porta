Unicode true
RequestExecutionLevel user
ManifestDPIAware true
SetCompressor /SOLID lzma
SetCompressorDictSize 16
Name "hlhaya porta ${VERSION}"
OutFile "${SETUP}"
Icon "${ICON}"
UninstallIcon "${ICON}"
InstallDir "$LOCALAPPDATA\Programs\hlhaya-porta-${VERSION}"
VIProductVersion "${WINVERSION}"
VIAddVersionKey ProductName "hlhaya porta"
VIAddVersionKey ProductVersion "${VERSION}"
VIAddVersionKey FileVersion "${VERSION}"
VIAddVersionKey FileDescription "hlhaya porta offline installer"
VIAddVersionKey LegalCopyright "See notices included with this installer."
!define MUI_ICON "${ICON}"
!define MUI_UNICON "${ICON}"
!include "MUI2.nsh"
!include "FileFunc.nsh"
!include "LogicLib.nsh"
!define ARP "Software\Microsoft\Windows\CurrentVersion\Uninstall\hlhaya-porta-${VERSION}"
!define SHORTCUT "$SMPROGRAMS\hlhaya porta ${VERSION}.lnk"
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"
!insertmacro MUI_LANGUAGE "English"

!macro RejectReparse fullpath
  System::Call 'kernel32::GetFileAttributesW(w "${fullpath}") i.r8'
  ${If} $8 != -1
    IntOp $8 $8 & 0x400
    ${If} $8 != 0
      SetErrorLevel 4
      Abort "A destination directory is a reparse point."
    ${EndIf}
  ${EndIf}
!macroend

!macro GuardRoot
  ${GetRoot} "$INSTDIR" $2
  StrCpy $3 $2 2
  StrCmp $3 "\\" unsafe_root
  StrCmp $INSTDIR $2 unsafe_root
  StrCmp $INSTDIR "$2\" unsafe_root
  StrCmp $2 "" unsafe_root
  StrCpy $3 "$INSTDIR"
  check_parent:
    !insertmacro RejectReparse "$3"
    ${GetParent} "$3" $4
    StrCmp $4 "" parent_done
    StrCmp $4 $3 parent_done
    StrCpy $3 $4
    Goto check_parent
  unsafe_root:
    SetErrorLevel 4
    Abort "Choose a new local subdirectory."
  parent_done:
!macroend

Section "Install"
  SetShellVarContext current
  !insertmacro GuardRoot
  FindFirst $4 $5 "$INSTDIR\*"
  look_for_existing:
    StrCmp $5 "" empty_dest
    StrCmp $5 "." continue_enum
    StrCmp $5 ".." continue_enum
    FindClose $4
    SetErrorLevel 3
    Abort "Destination contains existing files. Choose a new directory or uninstall first."
    continue_enum:
    FindNext $4 $5
    Goto look_for_existing
  empty_dest:
  FindClose $4
  StrCmp $INSTDIR "$LOCALAPPDATA\Programs\hlhaya-porta-${VERSION}" 0 private_dest
    ReadRegStr $2 HKCU "${ARP}" "InstallLocation"
    StrCmp $2 "" 0 occupied
    IfFileExists "${SHORTCUT}" occupied private_dest
    occupied:
      SetErrorLevel 3
      Abort "Existing Start menu or installation registration found."
  private_dest:
  SetOutPath "$INSTDIR"
  ClearErrors
  WriteINIStr "$INSTDIR\porta-install.ini" "package" "version" "${VERSION}"
  WriteINIStr "$INSTDIR\porta-install.ini" "package" "root" "$INSTDIR"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  IfErrors incomplete
  File "${PAYLOAD}\release-files.json"
  File /r /x release-files.json "${PAYLOAD}\*"
  IfErrors incomplete
  StrCmp $INSTDIR "$LOCALAPPDATA\Programs\hlhaya-porta-${VERSION}" 0 done
    CreateShortCut "${SHORTCUT}" "$INSTDIR\Porta.exe"
    WriteRegStr HKCU "${ARP}" "DisplayName" "hlhaya porta ${VERSION}"
    WriteRegStr HKCU "${ARP}" "DisplayVersion" "${VERSION}"
    WriteRegStr HKCU "${ARP}" "InstallLocation" "$INSTDIR"
    WriteRegStr HKCU "${ARP}" "DisplayIcon" "$INSTDIR\Porta.exe"
    WriteRegStr HKCU "${ARP}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
    WriteRegDWORD HKCU "${ARP}" "NoModify" 1
    WriteRegDWORD HKCU "${ARP}" "NoRepair" 1
    IfErrors incomplete
  Goto done
  incomplete:
    SetErrorLevel 5
    Abort "Installation incomplete. The uninstaller removes the files from this build."
  done:
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  !insertmacro GuardRoot
  ReadINIStr $2 "$INSTDIR\porta-install.ini" "package" "version"
  ReadINIStr $3 "$INSTDIR\porta-install.ini" "package" "root"
  StrCmp $2 "${VERSION}" 0 wrong_installation
  StrCmp $3 "$INSTDIR" correct_installation
  wrong_installation:
    SetErrorLevel 3
    Abort "The installation marker does not belong to this version and path."
  correct_installation:
  !include "${INCLUDES}\release-guard.nsh"
  IfFileExists "$INSTDIR\Porta.exe" 0 after_running
    System::Call 'kernel32::CreateFileW(w "$INSTDIR\Porta.exe",i 0x80000000,i 0,p 0,i 3,i 0,p 0) p.r2'
    IntCmp $2 -1 is_running
    System::Call 'kernel32::CloseHandle(p r2)'
    Goto after_running
    is_running:
      SetErrorLevel 6
      Abort "Exit the application before uninstalling."
  after_running:
  ; File and directory names come from the build, never from an editable installed manifest.
  !include "${INCLUDES}\release-delete.nsh"
  Delete "$INSTDIR\Uninstall.exe"
  Delete "$INSTDIR\porta-install.ini"
  RMDir "$INSTDIR"
  StrCmp $INSTDIR "$LOCALAPPDATA\Programs\hlhaya-porta-${VERSION}" 0 done
  ReadRegStr $2 HKCU "${ARP}" "InstallLocation"
  StrCmp $2 "$INSTDIR" 0 done
    Delete "${SHORTCUT}"
    DeleteRegKey HKCU "${ARP}"
  Goto done
  uninstall_failed:
    SetErrorLevel 6
    Abort "A package file is in use. Close the application and retry."
  done:
SectionEnd
