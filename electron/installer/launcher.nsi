; Stable native launcher: it lives outside the directory NSIS replaces.
Unicode true
Name "Orkestrai"
OutFile "${LAUNCHER_OUTPUT}"
RequestExecutionLevel user
SilentInstall silent
AutoCloseWindow true
SetCompressor /SOLID lzma
!include LogicLib.nsh
!include FileFunc.nsh
!include MUI2.nsh
!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "PortugueseBR"
!insertmacro MUI_LANGUAGE "Spanish"
!include "${LAUNCHER_MESSAGES}"
Var target
Var args
Section
  System::Call 'kernel32::GetUserDefaultUILanguage() i.r0'
  IntOp $1 $0 & 0x3ff
  ${If} $1 == 22
    StrCpy $LANGUAGE ${LANG_PORTUGUESEBR}
  ${ElseIf} $1 == 10
    StrCpy $LANGUAGE ${LANG_SPANISH}
  ${Else}
    StrCpy $LANGUAGE ${LANG_ENGLISH}
  ${EndIf}
  ${GetParameters} $args
  ; The normal installer owns this mutex until it exits, including extraction.
  System::Call 'kernel32::OpenMutex(i0x100000,i0,t"${INSTALL_MUTEX}") p.r0'
  ${If} $0 P<> 0
  ${AndIf} ${FileExists} "$EXEDIR\pending"
    System::Call 'kernel32::WaitForSingleObject(pr0,i0) i.r1'
    ${If} $1 == 0
    ${OrIf} $1 == 128
      System::Call 'kernel32::ReleaseMutex(pr0)'
    ${EndIf}
    System::Call 'kernel32::CloseHandle(pr0)'
    ${If} $1 == 258
      ${If} $args == "--diagnose"
        SetErrorLevel 75
        Quit
      ${EndIf}
      MessageBox MB_OK|MB_ICONINFORMATION "$(update_wait)"
      Quit
    ${EndIf}
  ${EndIf}
  ReadINIStr $target "$EXEDIR\launch.ini" "app" "directory"
  ${If} $target == ""
    ${If} $args == "--diagnose"
      SetErrorLevel 76
      Quit
    ${EndIf}
    MessageBox MB_OK|MB_ICONEXCLAMATION "$(update_repair)"
    Quit
  ${EndIf}
  ${If} ${FileExists} "$EXEDIR\pending"
  ${OrIfNot} ${FileExists} "$target\Orkestrai.exe"
  ${OrIfNot} ${FileExists} "$target\resources\app\package.json"
    ${If} $args == "--diagnose"
      SetErrorLevel 76
      Quit
    ${EndIf}
    MessageBox MB_OK|MB_ICONEXCLAMATION "$(update_repair)"
    Quit
  ${EndIf}
  ${If} $args == "--diagnose"
    SetErrorLevel 0
    Quit
  ${EndIf}
  SetOutPath "$target"
  Exec '"$target\Orkestrai.exe" $args'
SectionEnd
