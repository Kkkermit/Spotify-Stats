; Hooks into Tauri's NSIS installer (`bundle > windows > nsis > installerHooks` in tauri.conf.json).
;
; Tauri includes this file near the top of its installer.nsi, before it defines PRODUCTNAME and
; the rest, so everything here is a macro: a macro expands where the template inserts it.

; An update writes the new Statsify.exe at the path of the old one, and Tauri's template never
; tells the shell, so Explorer keeps drawing what it cached for that path (a blank icon, when it
; looked while the old version was being replaced) on the desktop and Start menu shortcuts until
; they are clicked. SHCNE_ASSOCCHANGED (0x08000000) makes the shell drop its cached icons and
; redraw every view. SHCNF_FLUSHNOWAIT (0x3000, with SHCNF_IDLIST, which is 0) delivers it without
; waiting for Explorer, so an Explorer that is busy or hung can't stall the installer.
!macro StatsifyRefreshShellIcons
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0x3000, p 0, p 0)'
!macroend

; The end of the install section: the files, the Start menu shortcut and, for silent and passive
; installs, the desktop shortcut are in place.
!macro NSIS_HOOK_POSTINSTALL
  !insertmacro StatsifyRefreshShellIcons
!macroend

; The interactive installer makes the desktop shortcut on its finish page ("Create desktop
; shortcut"), after the install section has run, so it refreshes again once that shortcut exists.
; Inserted at the top level, just before the finish page is declared.
!macro NSIS_HOOK_PREFINISHPAGE
  !undef MUI_FINISHPAGE_SHOWREADME_FUNCTION
  !define MUI_FINISHPAGE_SHOWREADME_FUNCTION StatsifyCreateDesktopShortcut

  Function StatsifyCreateDesktopShortcut
    Call CreateOrUpdateDesktopShortcut
    !insertmacro StatsifyRefreshShellIcons
  FunctionEnd
!macroend
