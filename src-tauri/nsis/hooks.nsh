; What the engine downloaded goes with the app: its programs and its browser, never the chats. The rules are in the
; program this runs (src/agents/engine_remove.rs), where they are tested. Never on an update.
;
; The uninstaller's page says what stays, above the box that says what goes: MUI's own text there, set here.
!define MUI_UNCONFIRMPAGE_TEXT_TOP "Your chats, boards, settings and the sign-ins of dummyPlane's own browser stay on this PC, unless you tick the box below."

; The program is put aside before the app's files are deleted, and run after: the app is closed by then, and its engine
; with it. An uninstall the person cancels removes nothing.

; With the box ticked, Tauri's uninstaller deletes the two data folders with `RmDir /r`, which follows a link: what it
; leads to would be emptied (a worktree's node_modules holds links, and one may lead to the person's .claude; a data
; folder may be a link itself, moved elsewhere by the person). The links are taken away first, never what they lead to.
; One that stays (held, or no right to it) would still be followed: then the box is unticked, and nothing of the
; person's is deleted.
Var DpLinksLeft

Function un.DpUnlink ; the file or folder on the stack
  Exch $0
  Push $1
  Push $2
  Push $3
  System::Call 'kernel32::GetFileAttributesW(w "$0") i .r3'
  ${If} $3 <> -1
    ; A folder (0x10), a link (0x400).
    IntOp $3 $3 & 0x410
    ${If} $3 = 0x410
      ClearErrors
      RMDir "$0"
      ${If} ${Errors}
        IntOp $DpLinksLeft $DpLinksLeft + 1
      ${EndIf}
    ${ElseIf} $3 = 0x400
      ClearErrors
      Delete "$0"
      ${If} ${Errors}
        IntOp $DpLinksLeft $DpLinksLeft + 1
      ${EndIf}
    ${ElseIf} $3 = 0x10
      FindFirst $1 $2 "$0\*"
      ${DoWhile} $2 != ""
        ${If} $2 != "."
        ${AndIf} $2 != ".."
          Push "$0\$2"
          Call un.DpUnlink
        ${EndIf}
        FindNext $1 $2
      ${Loop}
      FindClose $1
    ${EndIf}
  ${EndIf}
  Pop $3
  Pop $2
  Pop $1
  Pop $0
FunctionEnd

!macro NSIS_HOOK_PREUNINSTALL
  ${If} $UpdateMode <> 1
    InitPluginsDir
    CopyFiles /SILENT "$INSTDIR\dummyplane-engine-remove.exe" "$PLUGINSDIR"
    ${If} $DeleteAppDataCheckboxState = 1
      ; The app is closed first (Tauri's own check, here a first time): an uninstall given up there changes nothing.
      !ifmacrodef CheckIfAppIsRunning
        !insertmacro CheckIfAppIsRunning "$INSTDIR\${MAINBINARYNAME}.exe" "${PRODUCTNAME}"
      !endif
      SetShellVarContext current
      Push "$APPDATA\${BUNDLEID}"
      Call un.DpUnlink
      Push "$LOCALAPPDATA\${BUNDLEID}"
      Call un.DpUnlink
      ${If} $DpLinksLeft > 0
        StrCpy $DeleteAppDataCheckboxState 0
        MessageBox MB_OK|MB_ICONINFORMATION "A link in dummyPlane's data folders could not be removed, so your chats, boards and settings were not deleted: they are still in $APPDATA\${BUNDLEID} and $LOCALAPPDATA\${BUNDLEID}. Other links there may have been removed: what they led to is where it was, but is no longer reached from those folders." /SD IDOK
      ${EndIf}
    ${EndIf}
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
    SetShellVarContext current
    ; Its start at sign-in goes with it, if it is this copy's (src/background/sign_in.rs).
    ReadRegStr $0 HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${PRODUCTNAME}"
    ${If} $0 == '"$INSTDIR\${MAINBINARYNAME}.exe" --background'
      DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${PRODUCTNAME}"
    ${EndIf}
    nsExec::Exec '"$PLUGINSDIR\dummyplane-engine-remove.exe" "${BUNDLEID}" "$LOCALAPPDATA\${BUNDLEID}" "$APPDATA\${BUNDLEID}"'
    Pop $0
  ${EndIf}
!macroend
