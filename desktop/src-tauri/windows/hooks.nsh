; Runs inside the Windows installer (see bundle.windows.nsis.installerHooks in tauri.conf.json).
!include LogicLib.nsh
!include FileFunc.nsh

; An update copies the new files over the old ones and never removes a file the new version no longer has, so code from
; earlier versions piled up in the install folder (and the server still served old page scripts). So the new version is
; written into an empty payload folder. The working one is never deleted first: it is renamed to payload.old (one quick
; rename on the same disk). Only when every new file matches the list the build wrote (.rex-desk-files: name and size)
; does the installer write the completion marker .rex-desk-complete and drop the backup. When the check fails, or the
; installer dies partway (an antivirus lock, a power cut), the old one goes back: here at the end, at the start of the
; next installer, or when the app starts (payload_swap.rs). When a folder cannot be moved, the install stops and the
; working copy stays; nothing falls back to deleting it. The person's data lives in %APPDATA%\Rex Desk, never in payload.
; The installer holds the named lock Local\RexDeskPayloadSwap the whole time it works on the payload, and the app takes
; the same lock before it puts a backup back, so the two never move folders at the same time. Windows frees the lock
; when the installer dies.
; payload.pending (next to the payload) is written before the new files go in and removed once the copy is checked or
; the last version is back. A first install has no backup to fall back on, so this is how the app (payload_swap.rs) and
; the next installer know a payload without the marker is an install that never finished, not one from an older version.
; Every step and the reason for any stop go to a log: the file Rex Desk names in REX_INSTALL_LOG (its install-update.log,
; which the update card reads on the next start), or install-update.log in the install folder for an installer run by hand.
; A failed update then says why, instead of a guess.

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

; Adds one line, "<UTC time> installer: <text>", to the install log. Never stops the install: a log that cannot be written
; is skipped.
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
; Stops the install with this reason, written to the log first.
!macro RexStop text
  !insertmacro RexNote `stopped: ${text}`
  Abort `${text}`
!macroend

; Renames $RexFrom to $RexTo. A virus scanner may still hold a file for a moment, so it tries a few times.
; $RexResult: ok or fail.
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

; Puts payload.old back as payload. The unfinished payload is moved to payload.broken first and only deleted once the old
; copy is in place; when a rename fails, everything goes back as it was and payload.old is kept. $RexResult: ok or fail.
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

; Deletes payload.pending before a backup goes back, and makes sure it is gone: a file held open (a virus scanner) is
; tried a few times. Left in place next to a restored copy from before the marker, it would make that copy look like an
; unfinished first install, which the next installer deletes. $RexResult: ok or fail.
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

; Checks the new payload against the list the build wrote: every file there, with its size, and the list itself whole
; (its last line "end|<number of files>" matches the files checked). $RexResult: ok or bad.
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
    ; "size|relative\path"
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
    ; The last line, "end|<number of files>": only a whole list has it, with the count of the lines checked above it.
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
  ; The list stopped before its end line: a readable start of it is not a whole copy.
  FileClose $RexList
  DetailPrint "The file list of the new version is cut short."
  !insertmacro RexNote "the file list of the new version is cut short"
FunctionEnd

!macro NSIS_HOOK_PREINSTALL
  ReadEnvStr $RexLog REX_INSTALL_LOG
  ${If} $RexLog == ""
    StrCpy $RexLog "$INSTDIR\install-update.log"
  ${EndIf}
  !insertmacro RexNote "started, installing into $INSTDIR"
  ; Waits for the app if it is putting a backup back right now (a few renames), then holds the lock until the end.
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
  ; What is still running from the install folder afterwards goes to the log, so a folder held open can be traced.
  ; The folder goes in through an environment variable, never inside the script text, so a path such as
  ; D:\O'Brien\Rex Desk cannot break the quoting. The script is fixed text run from memory, no file on disk that could
  ; change before PowerShell reads it. One NSIS string holds at most 1024 characters, so it is kept short (a test checks
  ; it). Each lookup is wrapped in @(): a single process comes back unwrapped, and its Count reads as nothing.
  ; A program is stopped only through an open handle: the handle is opened first, which keeps Windows from giving its
  ; process ID to another program, then its path is checked again under that ID, and Kill uses that same handle.
  ; Only Rex Desk's own programs are closed: the exact paths of the two executables the build installs (rex-desk.exe and
  ; payload\node\node.exe; .rex-desk-files lists no other .exe). A person may have installed into a shared folder such as
  ; D:\Apps, so nothing else in it is ever closed. -contains compares whole paths as plain text, ignoring case.
  ; A program of Rex Desk's that is missed only makes the rename below fail, which stops the update and keeps the old copy.
  ; An empty folder would match every program on the computer, so nothing is listed or stopped unless the folder is a
  ; real folder below a drive and the variable reads back exactly as written. The script checks it again itself (empty,
  ; unset, relative or a drive root stops nothing) and only matches programs inside "<folder>\", so a sibling such as
  ; "Rex Desk 2" never matches. StartsWith compares plain text: no wildcard in the path can widen it.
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
  ; A backup left by an install that never finished: when the new copy was checked and marked, only the clean-up was
  ; lost; otherwise the backup is the last copy that worked and goes back first.
  ${If} ${FileExists} "$INSTDIR\payload.old\*.*"
    ${If} ${FileExists} "$INSTDIR\payload\.rex-desk-complete"
      RMDir /r "$INSTDIR\payload.old"
    ${Else}
      ; payload.pending goes first: once the old copy is back, an exit before it was cleared would leave a working copy
      ; that looks like an unfinished first install. While the backup is there, it decides on its own.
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
  ; A first install that never finished: no backup, no marker, but still pending. Nothing in it is worth keeping.
  ${If} ${FileExists} "$INSTDIR\payload.pending"
  ${AndIfNot} ${FileExists} "$INSTDIR\payload.old\*.*"
  ${AndIfNot} ${FileExists} "$INSTDIR\payload\.rex-desk-complete"
    RMDir /r "$INSTDIR\payload"
  ${EndIf}
  ; payload.broken only ever holds a copy that failed its check.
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
  ; On a drive Windows compresses to save space, the install folder was compressed too, and so was everything written into
  ; it: node.exe and the server's files. On a busy hard disk Node then needed minutes just to load (0% CPU, before any
  ; Rex Desk code ran), and the window stayed black. The folder and what is left in it are made uncompressed before the
  ; new files go in, so they are written uncompressed; a drive that is not compressed makes this a quick no-op.
  CreateDirectory "$INSTDIR"
  nsExec::Exec `compact.exe /u /s:"$INSTDIR" /i /q`
  Pop $0
  !insertmacro RexNote "copying the new files"
!macroend

; The new files are in. A copy that matches the file list gets the completion marker and the backup goes. Any other copy
; fails the install (exit code 2, so the updater and the person see it): on an update the backup goes back first (or
; stays, for the app or the next installer, when that cannot be done now); on a first install the half-written copy is
; moved to payload.broken, so Rex Desk never starts it.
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

; The notification link goes with the program. An update removes nothing here: it writes the link again once it is done.
!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
    DeleteRegKey HKCU "Software\Classes\rexdesk"
  ${EndIf}
!macroend
