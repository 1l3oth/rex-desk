!include LogicLib.nsh
!include FileFunc.nsh

; How long the installer waits for a program that still has a file of the old version open.
!define REX_WAIT_MS 120000
; By then a tool connection has closed what it had open; one that is still there is ended.
!define REX_END_MS 15000
; The header of the page when the installer stops; without these it only says "Installation Aborted".
!define MUI_INSTFILESPAGE_ABORTHEADER_TEXT "$RexTitle"
!define MUI_INSTFILESPAGE_ABORTHEADER_SUBTEXT "$RexSub"

; Windows frees the lock when the installer dies.

Var RexSwapLock
Var RexResult
Var RexFrom
Var RexTo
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
Var RexLang
Var RexTitle
Var RexSub
Var RexSayTitle
Var RexSaySub
Var RexSayBusy
Var RexSay
Var RexRoomy
Var RexSince
Var RexWaited
Var RexLookAt
Var RexPlace
Var RexEnd
Var RexKind
Var RexName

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
  Push `${text}`
  Call RexTellEnd
  Abort `${text}`
!macroend

; In the person's language: Rex Desk hands its own over, a hand-started installer goes by Windows (primary language 18 is
; Korean, 83 Khmer).
Function RexWords
  ReadEnvStr $RexLang REX_INSTALL_LANG
  ${If} $RexLang == ""
    System::Call 'kernel32::GetUserDefaultUILanguage() i .s'
    Pop $RexLang
    IntOp $RexLang $RexLang & 0x3FF
    ${If} $RexLang = 18
      StrCpy $RexLang ko
    ${ElseIf} $RexLang = 83
      StrCpy $RexLang km
    ${EndIf}
  ${EndIf}
  ${If} $RexLang == "km"
    StrCpy $RexSayTitle "កំពុងធ្វើបច្ចុប្បន្នភាព Rex Desk"
    StrCpy $RexSaySub "Rex Desk នឹងបើកឡើងវិញដោយខ្លួនឯង ពេលធ្វើរួច។"
    StrCpy $RexSayBusy "កំពុងដំឡើង សូមរង់ចាំ..."
    StrCpy $RexTitle "Rex Desk មិនត្រូវបានធ្វើបច្ចុប្បន្នភាពទេ"
  ${ElseIf} $RexLang == "ko"
    StrCpy $RexSayTitle "Rex Desk 업데이트 중"
    StrCpy $RexSaySub "끝나면 Rex Desk가 자동으로 다시 열려요."
    StrCpy $RexSayBusy "설치하는 중이에요. 잠시만 기다려 주세요..."
    StrCpy $RexTitle "Rex Desk가 업데이트되지 않았어요"
  ${Else}
    StrCpy $RexSayTitle "Updating Rex Desk"
    StrCpy $RexSaySub "Rex Desk opens again by itself when it is done."
    StrCpy $RexSayBusy "Installing, please wait..."
    StrCpy $RexTitle "Rex Desk was not updated"
  ${EndIf}
  StrCpy $RexSub ""
FunctionEnd

; What is in the way and what to do, in $RexSay. $RexKind: close (a window the person can close) or restart.
Function RexWordsHeld
  ${If} $RexLang == "km"
    ${If} $RexName == ""
      StrCpy $RexName "កម្មវិធីផ្សេង"
    ${EndIf}
    StrCpy $RexSay "ឯកសាររបស់ Rex Desk នៅតែបើកក្នុង $RexName។ "
    ${If} $RexKind == "wait"
      StrCpy $RexSay "$RexSayកំពុងរង់ចាំឱ្យវាបិទ យ៉ាងយូរ 2 នាទី។"
    ${ElseIf} $RexKind == "close"
      StrCpy $RexSay "$RexSayសូមបិទ $RexName រួចព្យាយាមធ្វើបច្ចុប្បន្នភាពម្ដងទៀតក្នុង Rex Desk។"
    ${Else}
      StrCpy $RexSay "$RexSayសូមចាប់ផ្ដើមកុំព្យូទ័រឡើងវិញ រួចព្យាយាមធ្វើបច្ចុប្បន្នភាពម្ដងទៀតក្នុង Rex Desk។"
    ${EndIf}
    StrCpy $RexSub "Rex Desk នឹងបើកឡើងវិញ ជាមួយកំណែដែលអ្នកមានពីមុន។"
  ${ElseIf} $RexLang == "ko"
    ${If} $RexName == ""
      StrCpy $RexName "다른 프로그램"
    ${EndIf}
    StrCpy $RexSay "$RexName에서 아직 Rex Desk 파일을 열어 두고 있어요. "
    ${If} $RexKind == "wait"
      StrCpy $RexSay "$RexSay닫힐 때까지 최대 2분 동안 기다려요."
    ${ElseIf} $RexKind == "close"
      StrCpy $RexSay "$RexSay$RexName 창을 닫은 다음 Rex Desk에서 업데이트를 다시 시도하세요."
    ${Else}
      StrCpy $RexSay "$RexSay컴퓨터를 다시 시작한 다음 Rex Desk에서 업데이트를 다시 시도하세요."
    ${EndIf}
    StrCpy $RexSub "쓰던 버전으로 Rex Desk가 다시 열려요."
  ${Else}
    ${If} $RexName == ""
      StrCpy $RexName "another program"
    ${EndIf}
    StrCpy $RexSay "A file of Rex Desk is still open in $RexName. "
    ${If} $RexKind == "wait"
      StrCpy $RexSay "$RexSayWaiting for it to close, up to 2 minutes."
    ${ElseIf} $RexKind == "close"
      StrCpy $RexSay "$RexSayClose $RexName, then try the update again in Rex Desk."
    ${Else}
      StrCpy $RexSay "$RexSayRestart the computer, then try the update again in Rex Desk."
    ${EndIf}
    StrCpy $RexSub "Rex Desk opens again with the version you had."
  ${EndIf}
FunctionEnd

; The status line (1006) has room for one line. Words about a program in the way need more, so it grows and the bar (1004)
; moves below it; the file names (1016) and Show details (1027) make way.
Function RexRoom
  ${If} ${Silent}
  ${OrIf} $RexRoomy == 1
    Return
  ${EndIf}
  StrCpy $RexRoomy 1
  Push $0
  Push $1
  Push $2
  Push $3
  FindWindow $RexT1 "#32770" "" $HWNDPARENT
  GetDlgItem $RexT0 $RexT1 1027
  ShowWindow $RexT0 ${SW_HIDE}
  GetDlgItem $RexT0 $RexT1 1016
  ShowWindow $RexT0 ${SW_HIDE}
  System::Call '*(i, i, i, i) p .r0'
  System::Call 'user32::GetClientRect(p $RexT1, p r0)'
  System::Call '*$0(i, i, i .r1, i)'
  GetDlgItem $RexT0 $RexT1 1006
  System::Call 'user32::GetClientRect(p $RexT0, p r0)'
  System::Call '*$0(i, i, i, i .r2)'
  IntOp $2 $2 * 6
  System::Call 'user32::SetWindowPos(p $RexT0, p 0, i 0, i 0, i r1, i r2, i 0x16)'
  GetDlgItem $RexT0 $RexT1 1004
  System::Call 'user32::SetWindowPos(p $RexT0, p 0, i 0, i r2, i 0, i 0, i 0x15)'
  System::Free $0
  Pop $3
  Pop $2
  Pop $1
  Pop $0
FunctionEnd

Function RexTell
  Exch $RexLine
  SetDetailsPrint textonly
  DetailPrint $RexLine
  SetDetailsPrint listonly
  Pop $RexLine
FunctionEnd

Function RexTellEnd
  Exch $RexLine
  Call RexRoom
  ${IfNot} ${Silent}
    FindWindow $RexT1 "#32770" "" $HWNDPARENT
    GetDlgItem $RexT0 $RexT1 1004
    ShowWindow $RexT0 ${SW_HIDE}
  ${EndIf}
  Push $RexLine
  Call RexTell
  Pop $RexLine
FunctionEnd

; An update runs the installer with /P, which opens on the Installing page: it shows the app name, one plain line and
; the bar, like a standard setup window, instead of file names and a Show details button. 1037/1038 are the header
; lines, 1006 the status line, 1027 Show details, 1016 the details list (NSIS control ids).
!macro RexPlainWindow
  GetDlgItem $RexT0 $HWNDPARENT 1037
  SendMessage $RexT0 ${WM_SETTEXT} 0 "STR:$RexSayTitle"
  GetDlgItem $RexT0 $HWNDPARENT 1038
  SendMessage $RexT0 ${WM_SETTEXT} 0 "STR:$RexSaySub"
  FindWindow $RexT1 "#32770" "" $HWNDPARENT
  GetDlgItem $RexT0 $RexT1 1027
  ShowWindow $RexT0 ${SW_HIDE}
  GetDlgItem $RexT0 $RexT1 1016
  ShowWindow $RexT0 ${SW_HIDE}
  Push $RexSayBusy
  Call RexTell
!macroend

; Windows moves a folder only when no program has a file in it open or works in it. The program that keeps Rex Desk's update
; from going on is asked for by name (src/holders.rs, in the app that is about to be installed).
Function RexLook
  ${If} $RexWaited >= ${REX_END_MS}
    StrCpy $RexEnd end
  ${EndIf}
  StrCpy $RexKind ""
  StrCpy $RexName ""
  ${If} ${FileExists} "$PLUGINSDIR\rex-desk-look.exe"
    System::Call 'kernel32::GetCurrentProcessId() i .s'
    Pop $RexT0
    nsExec::ExecToStack /TIMEOUT=30000 '"$PLUGINSDIR\rex-desk-look.exe" --rex-holders "$RexPlace" "$PLUGINSDIR\rex-held.ini" "$RexLog" $RexT0 $RexEnd'
    Pop $RexT0
    Pop $RexT1
    ${If} $RexT0 == 0
      ReadINIStr $RexKind "$PLUGINSDIR\rex-held.ini" held kind
      ReadINIStr $RexName "$PLUGINSDIR\rex-held.ini" held shown
    ${Else}
      !insertmacro RexNote "could not look who has it open ($RexT0)"
    ${EndIf}
  ${EndIf}
FunctionEnd

; Called between two tries. $RexResult: wait, or fail once the time is over (one last try follows). The time is measured, not
; counted: on a slow disk one try can take seconds.
Function RexHoldOn
  System::Call 'kernel32::GetTickCount() i .s'
  Pop $RexT0
  IntOp $RexWaited $RexT0 - $RexSince
  ${If} $RexWaited >= ${REX_WAIT_MS}
    Call RexLook
    StrCpy $RexResult fail
    Return
  ${EndIf}
  ${If} $RexWaited >= $RexLookAt
    Call RexLook
    IntOp $RexLookAt $RexWaited + 8000
    StrCpy $RexT0 $RexKind
    StrCpy $RexKind wait
    Call RexWordsHeld
    StrCpy $RexKind $RexT0
    Call RexRoom
    Push $RexSay
    Call RexTell
  ${EndIf}
  Sleep 500
  StrCpy $RexResult wait
FunctionEnd

Function RexHoldStart
  System::Call 'kernel32::GetTickCount() i .s'
  Pop $RexSince
  StrCpy $RexWaited 0
  StrCpy $RexLookAt 3000
  StrCpy $RexEnd ""
  StrCpy $RexResult wait
FunctionEnd

Function RexHoldDone
  ${If} $RexLookAt > 3000
    !insertmacro RexNote "went on after $RexWaited ms: $RexPlace"
    Push $RexSayBusy
    Call RexTell
    StrCpy $RexSub ""
  ${EndIf}
  StrCpy $RexResult ok
FunctionEnd

Function RexRename
  StrCpy $RexPlace $RexFrom
  Call RexHoldStart
  ${Do}
    ; MoveFileW, like Rename, but with the Windows error: 5 means a program has something inside the folder open, 32 the folder itself.
    System::Call 'kernel32::MoveFileW(w "$RexFrom", w "$RexTo") i .s ?e'
    Pop $RexErr
    Pop $RexOk
    ${If} $RexOk != 0
      Call RexHoldDone
      Return
    ${EndIf}
    ${If} $RexResult == fail
      !insertmacro RexNote "could not rename $RexFrom to $RexTo in $RexWaited ms (Windows error $RexErr)"
      Return
    ${EndIf}
    Call RexHoldOn
  ${Loop}
FunctionEnd

Function RexClearOld
  StrCpy $RexPlace "$INSTDIR\payload.old"
  Call RexHoldStart
  ${Do}
    RMDir /r "$INSTDIR\payload.old"
    ${IfNot} ${FileExists} "$INSTDIR\payload.old\*.*"
      Call RexHoldDone
      Return
    ${EndIf}
    ${If} $RexResult == fail
      Return
    ${EndIf}
    Call RexHoldOn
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
  StrCpy $RexPlace "$INSTDIR\payload.pending"
  Call RexHoldStart
  ${Do}
    Delete "$INSTDIR\payload.pending"
    ${IfNot} ${FileExists} "$INSTDIR\payload.pending"
      Call RexHoldDone
      Return
    ${EndIf}
    ${If} $RexResult == fail
      Return
    ${EndIf}
    Call RexHoldOn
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

; A program kept its file to the end: the window names it and the one thing to do, and Rex Desk opens again as it was.
!macro RexStopHeld
  Call RexWordsHeld
  Push $RexSay
  Call RexTellEnd
  !insertmacro RexNote "stopped: a file of Rex Desk is still open in another program"
  System::Call 'kernel32::ReleaseMutex(p $RexSwapLock)'
  System::Call 'kernel32::CloseHandle(p $RexSwapLock)'
  StrCpy $RexOk 1
  ${If} ${Silent}
    ${GetParameters} $RexT0
    ClearErrors
    ${GetOptions} $RexT0 "/R" $RexT1
    ${If} ${Errors}
      StrCpy $RexOk 0
    ${EndIf}
  ${EndIf}
  ${If} $RexOk == 1
  ${AndIf} ${FileExists} "$INSTDIR\${MAINBINARYNAME}.exe"
    !insertmacro RexNote "opening Rex Desk again with the version it had"
    nsis_tauri_utils::RunAsUser "$INSTDIR\${MAINBINARYNAME}.exe" ""
  ${EndIf}
  SetErrorLevel 2
  Abort
!macroend

!macro NSIS_HOOK_PREINSTALL
  Call RexWords
  ${IfNot} ${FileExists} "$INSTDIR\payload\*.*"
  ${AndIfNot} ${FileExists} "$INSTDIR\payload.old\*.*"
    StrCpy $RexTitle "$(MUI_TEXT_ABORT_TITLE)"
    StrCpy $RexSub "$(MUI_TEXT_ABORT_SUBTITLE)"
  ${EndIf}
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
  ${If} ${FileExists} "$INSTDIR\payload\*.*"
  ${OrIf} ${FileExists} "$INSTDIR\payload.old\*.*"
    InitPluginsDir
    SetOverwrite try
    File "/oname=$PLUGINSDIR\rex-desk-look.exe" "${MAINBINARYSRCPATH}"
    SetOverwrite on
  ${EndIf}
  ${If} ${FileExists} "$INSTDIR\payload.old\*.*"
    ${If} ${FileExists} "$INSTDIR\payload\.rex-desk-complete"
      Call RexClearOld
      ${If} $RexResult != ok
        !insertmacro RexStopHeld
      ${EndIf}
    ${Else}
      Call RexClearPending
      ${If} $RexResult == ok
        Call RexRestoreBackup
      ${EndIf}
      ${If} $RexResult != ok
        !insertmacro RexStopHeld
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
    !insertmacro RexNote "moving the current version aside"
    StrCpy $RexFrom "$INSTDIR\payload"
    StrCpy $RexTo "$INSTDIR\payload.old"
    Call RexRename
    ${If} $RexResult != ok
      !insertmacro RexStopHeld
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

!macro NSIS_HOOK_PREUNINSTALL
  StrCpy $RexTitle "$(MUI_UNTEXT_ABORT_TITLE)"
  StrCpy $RexSub "$(MUI_UNTEXT_ABORT_SUBTITLE)"
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
    DeleteRegKey HKCU "Software\Classes\rexdesk"
  ${EndIf}
!macroend
