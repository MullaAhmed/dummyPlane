; What the engine downloaded goes with the app: its programs and its browser, never the chats. The rules are in the
; program this runs (src/agents/engine_remove.rs), where they are tested. Never on an update.
;
; The uninstaller's page says what stays, above the box that says what goes: MUI's own text there, set here.
!define MUI_UNCONFIRMPAGE_TEXT_TOP "Your chats, boards, settings and saved sign-ins stay on this PC, unless you tick the box below."

; The program is put aside before the app's files are deleted, and run after: the app is closed by then, and its engine
; with it. An uninstall the person cancels removes nothing.

!macro NSIS_HOOK_PREUNINSTALL
  ${If} $UpdateMode <> 1
    InitPluginsDir
    CopyFiles /SILENT "$INSTDIR\dummyplane-engine-remove.exe" "$PLUGINSDIR"
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
    SetShellVarContext current
    nsExec::Exec '"$PLUGINSDIR\dummyplane-engine-remove.exe" "${BUNDLEID}" "$LOCALAPPDATA\${BUNDLEID}" "$APPDATA\${BUNDLEID}"'
    Pop $0
  ${EndIf}
!macroend
