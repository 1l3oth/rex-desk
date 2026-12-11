!include LogicLib.nsh
!include FileFunc.nsh

; Windows frees the lock when the installer dies.

Var RexSwapLock
Var RexResult
Var RexFrom
Var RexTo
Var RexTry
Var RexList
Var RexLine
Var RexChar
Var RexAt
Var RexSize
Var RexPath
Var RexFile
Var RexGot
Var RexCount
Var RexLog
Var RexLogFile
Var RexOk
Var RexErr
Var RexT0
Var RexT1
Var RexT2
Var RexT3
Var RexT4
Var RexT5
Var RexT6

Function RexWriteLog
  Exch $RexLine
  ${If} $RexLog != ""
    ${GetTime} "" "LS" $RexT0 $RexT1 $RexT2 $RexT3 $RexT4 $RexT5 $RexT6
    ClearErrors
    FileOpen $RexLogFile "$RexLog" a
    ${IfNot} ${Errors}
      FileSeek $RexLogFile 0 END
      FileWrite $RexLogFile "$RexT2-$RexT1-$RexT0T$RexT4:$RexT5:$RexT6 installer: $RexLine$\r$\n"
      FileClose $RexLogFile
    ${EndIf}
  ${EndIf}
  Pop $RexLine
FunctionEnd
!macro RexNote text
  Push `${text}`
  Call RexWriteLog
!macroend
!macro RexStop text
  !insertmacro RexNote `stopped: ${text}`
  Abort `${text}`
!macroend

; An update runs the installer with /P, which opens on the Installing page: it shows the app name, one plain line and
; the bar, like a standard setup window, instead of file names and a Show details button. 1037/1038 are the header
; lines, 1006 the status line, 1027 Show details, 1016 the details list (NSIS control ids).
!macro RexPlainWindow
  GetDlgItem $RexT0 $HWNDPARENT 1037
  SendMessage $RexT0 ${WM_SETTEXT} 0 "STR:Updating ${PRODUCTNAME}"
  GetDlgItem $RexT0 $HWNDPARENT 1038
  SendMessage $RexT0 ${WM_SETTEXT} 0 "STR:${PRODUCTNAME} opens again by itself when it is done."
  FindWindow $RexT1 "#32770" "" $HWNDPARENT
  GetDlgItem $RexT0 $RexT1 1027
  ShowWindow $RexT0 ${SW_HIDE}
  GetDlgItem $RexT0 $RexT1 1016
  ShowWindow $RexT0 ${SW_HIDE}
  SetDetailsPrint textonly
  DetailPrint "Installing, please wait..."
  SetDetailsPrint listonly
!macroend

; A virus scanner may still hold a file for a moment, so it tries a few times.
Function RexRename
  StrCpy $RexTry 0
  ${Do}
    ; MoveFileW, like Rename, but with the Windows error: 32 means a program has a file or the folder open, 5 access refused.
    System::Call 'kernel32::MoveFileW(w "$RexFrom", w "$RexTo") i .s ?e'
    Pop $RexErr
    Pop $RexOk
    ${If} $RexOk != 0
      StrCpy $RexResult ok
      Return
    ${EndIf}
    IntOp $RexTry $RexTry + 1
    ${If} $RexTry >= 10
      !insertmacro RexNote "could not rename $RexFrom to $RexTo after 10 tries (Windows error $RexErr)"
      StrCpy $RexResult fail
      Return
    ${EndIf}
    Sleep 500
  ${Loop}
FunctionEnd

Function RexRestoreBackup
  RMDir /r "$INSTDIR\payload.broken"
  ${If} ${FileExists} "$INSTDIR\payload\*.*"
    StrCpy $RexFrom "$INSTDIR\payload"
    StrCpy $RexTo "$INSTDIR\payload.broken"
    Call RexRename
    ${If} $RexResult != ok
      Return
    ${EndIf}
  ${EndIf}
  StrCpy $RexFrom "$INSTDIR\payload.old"
  StrCpy $RexTo "$INSTDIR\payload"
  Call RexRename
  ${If} $RexResult != ok
    ${If} ${FileExists} "$INSTDIR\payload.broken\*.*"
      Rename "$INSTDIR\payload.broken" "$INSTDIR\payload"
    ${EndIf}
    StrCpy $RexResult fail
    Return
  ${EndIf}
  RMDir /r "$INSTDIR\payload.broken"
FunctionEnd

Function RexClearPending
  StrCpy $RexTry 0
  ${Do}
    Delete "$INSTDIR\payload.pending"
    ${IfNot} ${FileExists} "$INSTDIR\payload.pending"
      StrCpy $RexResult ok
      Return
    ${EndIf}
    IntOp $RexTry $RexTry + 1
    ${If} $RexTry >= 10
      StrCpy $RexResult fail
      Return
    ${EndIf}
    Sleep 500
  ${Loop}
FunctionEnd

Function RexCheckPayload
  StrCpy $RexResult bad
  StrCpy $RexCount 0
  ClearErrors
  FileOpen $RexList "$INSTDIR\payload\.rex-desk-files" r
  ${If} ${Errors}
    Return
  ${EndIf}
  ${Do}
    ClearErrors
    FileRead $RexList $RexLine
    ${If} ${Errors}
      ${Break}
    ${EndIf}
    StrCpy $RexChar $RexLine 1 -1
    ${If} $RexChar == "$\n"
      StrCpy $RexLine $RexLine -1
    ${EndIf}
    StrCpy $RexChar $RexLine 1 -1
    ${If} $RexChar == "$\r"
      StrCpy $RexLine $RexLine -1
    ${EndIf}
    ${If} $RexLine == ""
      ${Continue}
    ${EndIf}
    StrCpy $RexAt 0
    ${Do}
      StrCpy $RexChar $RexLine 1 $RexAt
      ${If} $RexChar == "|"
      ${OrIf} $RexChar == ""
        ${Break}
      ${EndIf}
      IntOp $RexAt $RexAt + 1
    ${Loop}
    ${If} $RexChar != "|"
      FileClose $RexList
      Return
    ${EndIf}
    StrCpy $RexSize $RexLine $RexAt
    IntOp $RexAt $RexAt + 1
    StrCpy $RexPath $RexLine "" $RexAt
    ${If} $RexSize == "end"
      ${If} $RexPath == $RexCount
      ${AndIf} $RexCount > 0
        ClearErrors
        FileRead $RexList $RexLine
        ${If} ${Errors}
          StrCpy $RexResult ok
        ${EndIf}
      ${EndIf}
      FileClose $RexList
      ${If} $RexResult != ok
        DetailPrint "The file list of the new version does not end as it should."
        !insertmacro RexNote "the file list of the new version does not end as it should"
      ${EndIf}
      Return
    ${EndIf}
    ClearErrors
    FileOpen $RexFile "$INSTDIR\payload\$RexPath" r
    ${If} ${Errors}
      DetailPrint "Missing after the copy: $RexPath"
      !insertmacro RexNote "missing after the copy: $RexPath"
      FileClose $RexList
      Return
    ${EndIf}
    FileSeek $RexFile 0 END $RexGot
    FileClose $RexFile
    ${If} $RexGot != $RexSize
      DetailPrint "Incomplete after the copy: $RexPath"
      !insertmacro RexNote "incomplete after the copy: $RexPath ($RexGot bytes, expected $RexSize)"
      FileClose $RexList
      Return
    ${EndIf}
    IntOp $RexCount $RexCount + 1
  ${Loop}
  FileClose $RexList
  DetailPrint "The file list of the new version is cut short."
  !insertmacro RexNote "the file list of the new version is cut short"
FunctionEnd

!macro NSIS_HOOK_PREINSTALL
  ${If} $PassiveMode = 1
    !insertmacro RexPlainWindow
  ${EndIf}
  ReadEnvStr $RexLog REX_INSTALL_LOG
  ${If} $RexLog == ""
    StrCpy $RexLog "$INSTDIR\install-update.log"
  ${EndIf}
  !insertmacro RexNote "started, installing into $INSTDIR"
  System::Call 'kernel32::CreateMutexW(p 0, i 0, w "Local\RexDeskPayloadSwap") p .s'
  Pop $RexSwapLock
  System::Call 'kernel32::WaitForSingleObject(p $RexSwapLock, i 60000) i .s'
  Pop $RexResult
  ${If} $RexResult != 0
  ${AndIf} $RexResult != 128
    !insertmacro RexStop "Rex Desk is busy restoring its last version. Nothing was changed. Run the update again in a minute."
  ${EndIf}
  ; Running the installer by hand while Rex Desk is open closes the window but not the server, whose bundled node.exe
  ; then cannot be replaced ("Error opening file for writing"). Everything still running from the install folder is
  ; stopped first, the way the in-app update already does it. The installer is a 32-bit program, so its PowerShell
  ; cannot read the path of a 64-bit process through Get-Process; Win32_Process gives it.
  ; One NSIS string holds at most 1024 characters, so it is kept short (a test checks it).
  ; Each lookup is wrapped in @(): a single process comes back unwrapped, and its Count reads as nothing.
  ; A program is stopped only through an open handle: the handle is opened first, which keeps Windows from giving its
  ; process ID to another program, then its path is checked again under that ID, and Kill uses that same handle.
  ; -contains compares whole paths as plain text, ignoring case.
  ; StartsWith compares plain text: no wildcard in the path can widen it.
  StrCpy $RexOk ""
  StrLen $RexT1 "$INSTDIR"
  ${If} $RexT1 <= 3
    StrCpy $RexOk "the install folder is empty or a drive root ($INSTDIR)"
  ${Else}
    System::Call 'kernel32::SetEnvironmentVariableW(w "REX_INSTALL_DIR", w "$INSTDIR\") i .s'
    Pop $RexResult
    ReadEnvStr $RexT2 REX_INSTALL_DIR
    ${If} $RexResult == 0
    ${OrIf} $RexT2 != "$INSTDIR\"
      StrCpy $RexOk "the install folder could not be handed to PowerShell"
    ${EndIf}
  ${EndIf}
  ${If} $RexOk != ""
    !insertmacro RexNote "skipped closing programs, nothing was stopped: $RexOk"
  ${Else}
  nsExec::ExecToStack `powershell.exe -NoProfile -Command "$$f=([string]$$env:REX_INSTALL_DIR).Trim();$$s='skipped, nothing stopped: folder is ';if($$f -notmatch '^[A-Za-z]:\\[^\\]' -and $$f -notmatch '^\\\\[^\\]+\\[^\\]+\\[^\\]'){$$s+'empty, relative or a drive root';exit 3};try{$$f=[IO.Path]::GetFullPath($$f).TrimEnd('\')}catch{$$s+'not a valid path';exit 3};if($$f.Length -le 3 -or [IO.Path]::GetPathRoot($$f).TrimEnd('\') -eq $$f){$$s+'a drive root';exit 3};$$f+='\';$$n='rex-desk.exe','payload\node\node.exe'|%{$$f+$$_};$$q={@(Get-CimInstance Win32_Process|?{$$_.ExecutablePath -and $$n -contains $$_.ExecutablePath})};for($$i=0;$$i -lt 20;$$i++){$$p=@(&$$q);if(!$$p.Count){break};foreach($$c in $$p){try{$$h=[Diagnostics.Process]::GetProcessById($$c.ProcessId);$$null=$$h.Handle;if(@(&$$q|?{$$_.ProcessId -eq $$c.ProcessId}).Count){$$h.Kill()}}catch{}};sleep -m 300};$$l=@(&$$q);if($$l.Count){'still running: '+(($$l|%{$$_.Name+' '+$$_.ProcessId})-join', ')}else{'nothing left running'}"`
  Pop $RexOk
  Pop $RexErr
  ${Do}
    StrCpy $RexT0 $RexErr 1 -1
    ${If} $RexT0 == "$\n"
    ${OrIf} $RexT0 == "$\r"
      StrCpy $RexErr $RexErr -1
    ${Else}
      ${Break}
    ${EndIf}
  ${Loop}
  !insertmacro RexNote "closing programs in the install folder (exit $RexOk): $RexErr"
  ${EndIf}
  ${If} ${FileExists} "$INSTDIR\payload.old\*.*"
    ${If} ${FileExists} "$INSTDIR\payload\.rex-desk-complete"
      RMDir /r "$INSTDIR\payload.old"
    ${Else}
      Call RexClearPending
      ${If} $RexResult != ok
        SetErrorLevel 2
        !insertmacro RexStop "Rex Desk could not clear an unfinished update (a file in its folder is in use), so the update stopped and nothing was removed. Close Rex Desk and run the update again."
      ${EndIf}
      Call RexRestoreBackup
      ${If} $RexResult != ok
        SetErrorLevel 2
        !insertmacro RexStop "Rex Desk could not put its last working version back (a file in its folder is in use), so the update stopped and nothing was removed. Close Rex Desk and run the update again."
      ${EndIf}
    ${EndIf}
    Delete "$INSTDIR\payload.pending"
  ${EndIf}
  ${If} ${FileExists} "$INSTDIR\payload.pending"
  ${AndIfNot} ${FileExists} "$INSTDIR\payload.old\*.*"
  ${AndIfNot} ${FileExists} "$INSTDIR\payload\.rex-desk-complete"
    RMDir /r "$INSTDIR\payload"
  ${EndIf}
  RMDir /r "$INSTDIR\payload.broken"
  ${If} ${FileExists} "$INSTDIR\payload\*.*"
    ${If} ${FileExists} "$INSTDIR\payload.old\*.*"
      !insertmacro RexStop "An old Rex Desk backup could not be cleared (a file in it is in use), so the update stopped and the current version stays. Run the update again in a minute."
    ${EndIf}
    !insertmacro RexNote "moving the current version aside"
    StrCpy $RexFrom "$INSTDIR\payload"
    StrCpy $RexTo "$INSTDIR\payload.old"
    Call RexRename
    ${If} $RexResult != ok
      !insertmacro RexStop "Rex Desk could not move its current version aside (a file in its folder is in use), so the update stopped and the current version stays. Run the update again in a minute."
    ${EndIf}
  ${EndIf}
  CreateDirectory "$INSTDIR"
  ClearErrors
  FileOpen $RexFile "$INSTDIR\payload.pending" w
  FileWrite $RexFile "installing"
  FileClose $RexFile
  ${If} ${Errors}
    !insertmacro RexStop "Rex Desk could not write to its install folder, so the update stopped. The current version goes back when Rex Desk next starts. Run the update again."
  ${EndIf}
  ; On a drive Windows compresses to save space, the install folder was compressed too, and so was everything written into it: node.exe and the server's files.
  ; New files take the state of their folder, so only the folders and the top files are cleared, never every file of the old copy.
  CreateDirectory "$INSTDIR\payload"
  nsExec::Exec `compact.exe /u /i /q "$INSTDIR" "$INSTDIR\*"`
  Pop $0
  !insertmacro RexNote "copying the new files"
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ; Windows will not rename a folder the installer is working in, so it steps out of payload first.
  SetOutPath "$INSTDIR"
  !insertmacro RexNote "new files copied, checking them"
  Call RexCheckPayload
  ${If} $RexResult == ok
    ClearErrors
    FileOpen $RexFile "$INSTDIR\payload\.rex-desk-complete" w
    FileWrite $RexFile "complete"
    FileClose $RexFile
    ${If} ${Errors}
      StrCpy $RexResult bad
    ${EndIf}
  ${EndIf}
  ${If} $RexResult == ok
    RMDir /r "$INSTDIR\payload.old"
    Delete "$INSTDIR\payload.pending"
    !insertmacro RexNote "finished: the new version is in place"
    ; A click on a Rex Desk notification opens rexdesk://open/...: Windows starts Rex Desk with that link, and the running
    ; window takes it (src/link.rs). Per user, like the install itself.
    WriteRegStr HKCU "Software\Classes\rexdesk" "" "URL:Rex Desk"
    WriteRegStr HKCU "Software\Classes\rexdesk" "URL Protocol" ""
    WriteRegStr HKCU "Software\Classes\rexdesk\shell\open\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" "%1"'
    System::Call 'kernel32::ReleaseMutex(p $RexSwapLock)'
    System::Call 'kernel32::CloseHandle(p $RexSwapLock)'
  ${Else}
    ${If} ${FileExists} "$INSTDIR\payload.old\*.*"
      Call RexClearPending
      ${If} $RexResult == ok
        Call RexRestoreBackup
      ${EndIf}
      ${If} $RexResult == ok
        StrCpy $RexLine "The new version of Rex Desk did not install completely, so the last version was put back. Run the update again."
      ${Else}
        StrCpy $RexLine "The new version of Rex Desk did not install completely. The last version is kept and goes back when Rex Desk next starts. Run the update again."
      ${EndIf}
    ${Else}
      RMDir /r "$INSTDIR\payload.broken"
      ClearErrors
      Rename "$INSTDIR\payload" "$INSTDIR\payload.broken"
      ${IfNot} ${Errors}
        Delete "$INSTDIR\payload.pending"
      ${EndIf}
      StrCpy $RexLine "Rex Desk did not install completely. Run the installer again."
    ${EndIf}
    System::Call 'kernel32::ReleaseMutex(p $RexSwapLock)'
    System::Call 'kernel32::CloseHandle(p $RexSwapLock)'
    SetErrorLevel 2
    !insertmacro RexStop "$RexLine"
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
    DeleteRegKey HKCU "Software\Classes\rexdesk"
  ${EndIf}
!macroend
