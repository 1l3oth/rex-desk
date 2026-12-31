!include LogicLib.nsh
!include FileFunc.nsh

; Every version lies whole in its own folder: versions\<version>, with versions\current naming the one in use (src/versions.rs reads
; both). A new one is copied beside the others, checked, and named last. So the version before it is never touched: its server and
; its agents work on, and nothing has to be closed but the window. The new server clears it away later (src/versions.js).

; The header of the page when the installer stops; without these it only says "Installation Aborted".
!define MUI_INSTFILESPAGE_ABORTHEADER_TEXT "$RexTitle"
!define MUI_INSTFILESPAGE_ABORTHEADER_SUBTEXT "$RexSub"

; Tauri reads this file before it names the program, the version and its own plugin. A function here is compiled at once, so it uses none
; of them; a macro is compiled where it is inserted, and may.

; Windows frees the lock when the installer dies.
Var RexLock
Var RexHad
Var RexResult
Var RexList
Var RexLine
Var RexChar
Var RexAt
Var RexSize
Var RexPath
Var RexNew
Var RexFile
Var RexGot
Var RexCount
Var RexLog
Var RexLogFile
Var RexTick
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
Var RexRoomy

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

; Closes the window that runs from this folder, by its file: another Rex Desk in another folder has the same name. No question is asked,
; the window keeps nothing and comes back at the end.
!macro RexCloseWindow
  !insertmacro RestartManager_ShutdownFile "$INSTDIR\${MAINBINARYNAME}.exe" $RexT0
!macroend

Function RexUnlock
  System::Call 'kernel32::ReleaseMutex(p $RexLock)'
  System::Call 'kernel32::CloseHandle(p $RexLock)'
FunctionEnd

; The version from before is whole, so the person gets it back at once. A silent install opens it only when it was told to (/R).
Function RexMayOpen
  StrCpy $RexResult no
  ${If} $RexHad != 1
    Return
  ${EndIf}
  ${If} ${Silent}
    ${GetParameters} $RexT0
    ClearErrors
    ${GetOptions} $RexT0 "/R" $RexT1
    ${If} ${Errors}
      Return
    ${EndIf}
  ${EndIf}
  StrCpy $RexResult yes
FunctionEnd

!macro RexStop text
  !insertmacro RexNote `stopped: ${text}`
  Push `${text}`
  Call RexTellEnd
  Call RexUnlock
  Call RexMayOpen
  ${If} $RexResult == yes
  ${AndIf} ${FileExists} "$INSTDIR\${MAINBINARYNAME}.exe"
    !insertmacro RexNote "opening Rex Desk again with the version it had"
    nsis_tauri_utils::RunAsUser "$INSTDIR\${MAINBINARYNAME}.exe" ""
  ${EndIf}
  SetErrorLevel 2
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
    StrCpy $RexSub "Rex Desk នឹងបើកឡើងវិញ ជាមួយកំណែដែលអ្នកមានពីមុន។"
  ${ElseIf} $RexLang == "ko"
    StrCpy $RexSayTitle "Rex Desk 업데이트 중"
    StrCpy $RexSaySub "끝나면 Rex Desk가 자동으로 다시 열려요."
    StrCpy $RexSayBusy "설치하는 중이에요. 잠시만 기다려 주세요..."
    StrCpy $RexTitle "Rex Desk가 업데이트되지 않았어요"
    StrCpy $RexSub "쓰던 버전으로 Rex Desk가 다시 열려요."
  ${Else}
    StrCpy $RexSayTitle "Updating Rex Desk"
    StrCpy $RexSaySub "Rex Desk opens again by itself when it is done."
    StrCpy $RexSayBusy "Installing, please wait..."
    StrCpy $RexTitle "Rex Desk was not updated"
    StrCpy $RexSub "Rex Desk opens again with the version you had."
  ${EndIf}
FunctionEnd

; The status line (1006) has room for one line. Why the installer stopped needs more, so it grows and the bar (1004) moves below it;
; the file names (1016) and Show details (1027) make way.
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

; New files take the state of their folder. On a drive Windows compresses to save space, the engine and the code would be compressed
; too, and unpacked at every start.
Function RexPlainFolder
  Exch $RexPath
  CreateDirectory "$RexPath"
  System::Call 'kernel32::CreateFileW(w "$RexPath", i 0xC0000000, i 7, p 0, i 3, i 0x02000000, p 0) p .s'
  Pop $RexFile
  ${If} $RexFile != -1
    System::Call 'kernel32::DeviceIoControl(p $RexFile, i 0x9C040, *i 0, i 2, p 0, i 0, *i 0, p 0) i .s'
    Pop $RexGot
    System::Call 'kernel32::CloseHandle(p $RexFile)'
  ${EndIf}
  Pop $RexPath
FunctionEnd

; The same version is installed again and works right now: Windows lets a program that runs be renamed, but not be written over.
Function RexMoveAside
  IntOp $RexCount $RexCount + 1
  Rename "$R9" "$INSTDIR\versions\gone-$RexTick-$RexCount"
  Push ""
FunctionEnd

Function RexCheckFiles
  StrCpy $RexResult bad
  StrCpy $RexCount 0
  ClearErrors
  FileOpen $RexList "$RexNew\.rex-desk-files" r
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
    FileOpen $RexFile "$RexNew\$RexPath" r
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
  Call RexWords
  ${If} ${FileExists} "$INSTDIR\versions\*.*"
  ${OrIf} ${FileExists} "$INSTDIR\payload\*.*"
    StrCpy $RexHad 1
  ${Else}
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
  !insertmacro RexNote "started, installing ${VERSION} into $INSTDIR"
  System::Call 'kernel32::CreateMutexW(p 0, i 0, w "Local\RexDeskPayloadSwap") p .s'
  Pop $RexLock
  System::Call 'kernel32::WaitForSingleObject(p $RexLock, i 60000) i .s'
  Pop $RexResult
  ${If} $RexResult != 0
  ${AndIf} $RexResult != 128
    !insertmacro RexStop "Another installer of Rex Desk is still working. Nothing was changed. Run the update again in a minute."
  ${EndIf}
  ; Rex Desk 0.1.8 and older say their version only in the program that is replaced now. An update after one that did not start finds
  ; a newer program here, so the first note stays.
  ${If} ${FileExists} "$INSTDIR\payload\app\*.*"
  ${AndIfNot} ${FileExists} "$INSTDIR\payload\.rex-desk-version"
    ${GetFileVersion} "$INSTDIR\${MAINBINARYNAME}.exe" $RexT0
    StrCpy $RexT1 $RexT0 "" -2
    ${If} $RexT1 == ".0"
      StrCpy $RexT0 $RexT0 -2
    ${EndIf}
    FileOpen $RexFile "$INSTDIR\payload\.rex-desk-version" w
    FileWrite $RexFile "$RexT0"
    FileClose $RexFile
  ${EndIf}
  !insertmacro RexCloseWindow
  Push "$INSTDIR"
  Call RexPlainFolder
  Push "$INSTDIR\versions"
  Call RexPlainFolder
  ClearErrors
  FileOpen $RexFile "$INSTDIR\versions\installing" w
  FileWrite $RexFile "${VERSION}"
  FileClose $RexFile
  ${If} ${Errors}
    !insertmacro RexStop "Rex Desk could not write to its install folder, so the update stopped. Nothing was changed. Run the update again."
  ${EndIf}
  ${If} ${FileExists} "$INSTDIR\versions\${VERSION}\*.*"
    Delete "$INSTDIR\versions\${VERSION}\.rex-desk-complete"
    Delete "$INSTDIR\versions\${VERSION}\.rex-desk-answered"
    System::Call 'kernel32::GetTickCount() i .s'
    Pop $RexTick
    StrCpy $RexCount 0
    ${Locate} "$INSTDIR\versions\${VERSION}" "/L=F /M=*.exe" "RexMoveAside"
    ${Locate} "$INSTDIR\versions\${VERSION}" "/L=F /M=*.node" "RexMoveAside"
    ${Locate} "$INSTDIR\versions\${VERSION}" "/L=F /M=*.dll" "RexMoveAside"
    ${Locate} "$INSTDIR\versions\${VERSION}" "/L=F /M=*.asar" "RexMoveAside"
  ${EndIf}
  Push "$INSTDIR\versions\${VERSION}"
  Call RexPlainFolder
  !insertmacro RexNote "copying the new files"
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ; No later delete or rename of the folder may find the installer still working in it.
  SetOutPath "$INSTDIR"
  !insertmacro RexNote "new files copied, checking them"
  StrCpy $RexNew "$INSTDIR\versions\${VERSION}"
  Call RexCheckFiles
  ${If} $RexResult == ok
    ClearErrors
    FileOpen $RexFile "$INSTDIR\versions\${VERSION}\.rex-desk-complete" w
    FileWrite $RexFile "complete"
    FileClose $RexFile
    FileOpen $RexFile "$INSTDIR\versions\current.new" w
    FileWrite $RexFile "${VERSION}"
    FileClose $RexFile
    ${If} ${Errors}
      StrCpy $RexResult bad
    ${Else}
      ; In one step and written through to the disk: a computer that loses its power never finds half a name.
      System::Call 'kernel32::MoveFileExW(w "$INSTDIR\versions\current.new", w "$INSTDIR\versions\current", i 9) i .s'
      Pop $RexT0
      ${If} $RexT0 = 0
        StrCpy $RexResult bad
      ${EndIf}
    ${EndIf}
  ${EndIf}
  ${If} $RexResult != ok
    ${If} $RexHad = 1
      !insertmacro RexStop "The new version of Rex Desk did not install completely, so the one you had stays. Run the update again."
    ${EndIf}
    !insertmacro RexStop "Rex Desk did not install completely. Run the installer again."
  ${EndIf}
  Delete "$INSTDIR\versions\installing"
  !insertmacro RexNote "finished: the new version is in place"
  ; A click on a Rex Desk notification opens rexdesk://open/...: Windows starts Rex Desk with that link, and the running
  ; window takes it (src/link.rs). Per user, like the install itself.
  WriteRegStr HKCU "Software\Classes\rexdesk" "" "URL:Rex Desk"
  WriteRegStr HKCU "Software\Classes\rexdesk" "URL Protocol" ""
  WriteRegStr HKCU "Software\Classes\rexdesk\shell\open\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" "%1"'
  Call RexUnlock
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  StrCpy $RexTitle "$(MUI_UNTEXT_ABORT_TITLE)"
  StrCpy $RexSub "$(MUI_UNTEXT_ABORT_SUBTITLE)"
  ${If} $EXEDIR == $INSTDIR
    ; A newer installer runs this one in place, to clear the way for itself. It only needs the window gone: the version here stays for
    ; the agents that work from it, until the new server clears it away.
    !insertmacro RexCloseWindow
    ; The installer stops with a question when the program is still there. A virus scanner can hold it for a moment after its end.
    ${For} $RexCount 1 20
      Delete "$INSTDIR\${MAINBINARYNAME}.exe"
      ${IfNot} ${FileExists} "$INSTDIR\${MAINBINARYNAME}.exe"
        ${Break}
      ${EndIf}
      Sleep 500
    ${Next}
    SetErrorLevel 0
    Quit
  ${EndIf}
  ${If} $UpdateMode <> 1
    ExecWait '"$INSTDIR\${MAINBINARYNAME}.exe" --rex-close'
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
    DeleteRegKey HKCU "Software\Classes\rexdesk"
    ; The entry that starts Rex Desk at sign-in (src/autostart.js). One of a source checkout has the same name and starts something else.
    !insertmacro IsShortcutTarget "$SMSTARTUP\Rex Desk server.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
    Pop $RexT0
    ${If} $RexT0 = 1
      Delete "$SMSTARTUP\Rex Desk server.lnk"
    ${EndIf}
    ; Never a folder of somebody else on a bare drive.
    StrLen $RexT0 "$INSTDIR"
    ${If} $RexT0 > 3
      ; A virus scanner can look at a file for a moment after its program has ended.
      ${For} $RexCount 1 10
        RMDir /r "$INSTDIR\versions"
        ${IfNot} ${FileExists} "$INSTDIR\versions\*.*"
          ${Break}
        ${EndIf}
        Sleep 500
      ${Next}
      RMDir /r "$INSTDIR\payload"
      RMDir /r "$INSTDIR\payload.old"
      RMDir /r "$INSTDIR\payload.broken"
    ${EndIf}
    Delete "$INSTDIR\payload.pending"
    Delete "$INSTDIR\install-update.log"
    RMDir "$INSTDIR"
  ${EndIf}
!macroend
