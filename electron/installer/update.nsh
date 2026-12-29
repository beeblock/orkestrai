; Included in the pinned electron-builder installer and uninstaller.
!ifndef BUILD_UNINSTALLER
  !include "getProcessInfo.nsh"
  Var pid
  Var orkestraiLauncher
  !macro customInit
    ; Even an older app's silent updater gets a visible progress page.
    ${If} ${isUpdated}
      SetSilent normal
    ${EndIf}
  !macroend
  Function orkestraiSkipUpdatedFinish
    ${If} ${isUpdated}
      ${If} ${isForceRun}
        !insertmacro StartApp
      ${EndIf}
      Abort
    ${EndIf}
  FunctionEnd
  Function orkestraiStartApp
    !insertmacro StartApp
  FunctionEnd
  !macro customFinishPage
    !define MUI_PAGE_CUSTOMFUNCTION_PRE orkestraiSkipUpdatedFinish
    !define MUI_FINISHPAGE_RUN
    !define MUI_FINISHPAGE_RUN_FUNCTION orkestraiStartApp
    !insertmacro MUI_PAGE_FINISH
  !macroend
  !macro customCheckAppRunning
    ; Stop the old app before replacement, using the maintained upstream check.
    !insertmacro IS_POWERSHELL_AVAILABLE
    !insertmacro _CHECK_APP_RUNNING
    ${GetParent} "$INSTDIR" $orkestraiLauncher
    StrCpy $orkestraiLauncher "$orkestraiLauncher\.orkestrai-launcher"
    CreateDirectory "$orkestraiLauncher"
    SetOutPath "$orkestraiLauncher"
    ; Do not overwrite a launcher which is currently showing an update notice.
    IfFileExists "$orkestraiLauncher\OrkestraiLauncher.exe" +2 0
      File /oname=OrkestraiLauncher.exe "${PROJECT_DIR}\release\OrkestraiLauncher.exe"
    WriteINIStr "$orkestraiLauncher\launch.ini" "app" "directory" "$INSTDIR"
    FileOpen $0 "$orkestraiLauncher\pending" w
    FileWrite $0 "${VERSION}"
    FileClose $0
    ; Existing shortcuts keep a valid target while the old directory is removed.
    !insertmacro setLinkVars
    ${If} ${FileExists} "$oldDesktopLink"
      CreateShortcut "$oldDesktopLink" "$orkestraiLauncher\OrkestraiLauncher.exe" "" "$INSTDIR\Orkestrai.exe"
      WinShell::SetLnkAUMI "$oldDesktopLink" "${APP_ID}"
    ${EndIf}
    ${If} ${FileExists} "$oldStartMenuLink"
      CreateShortcut "$oldStartMenuLink" "$orkestraiLauncher\OrkestraiLauncher.exe" "" "$INSTDIR\Orkestrai.exe"
      WinShell::SetLnkAUMI "$oldStartMenuLink" "${APP_ID}"
    ${EndIf}
  !macroend
  !macro customInstall
    CreateShortcut "$newStartMenuLink" "$orkestraiLauncher\OrkestraiLauncher.exe" "" "$INSTDIR\Orkestrai.exe"
      WinShell::SetLnkAUMI "$newStartMenuLink" "${APP_ID}"
    ${If} ${FileExists} "$newDesktopLink"
      CreateShortcut "$newDesktopLink" "$orkestraiLauncher\OrkestraiLauncher.exe" "" "$INSTDIR\Orkestrai.exe"
      WinShell::SetLnkAUMI "$newDesktopLink" "${APP_ID}"
    ${EndIf}
    StrCpy $launchLink "$orkestraiLauncher\OrkestraiLauncher.exe"
    Delete "$orkestraiLauncher\pending"
  !macroend
!else
  !macro customUnInstall
    ${IfNot} ${isUpdated}
      ${GetParent} "$INSTDIR" $0
      RMDir /r "$0\.orkestrai-launcher"
    ${EndIf}
  !macroend
!endif
