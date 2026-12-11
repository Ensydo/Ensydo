; Added to electron-builder's NSIS installer (scripts/windows.ts, nsis.include).

; Uninstalling (not an update's uninstall of the old version) drops the ensydo:// link scheme the app
; registers at its start (src/main.ts), so no link points at a removed app. The data in
; %APPDATA%\com.ensydo.app stays (deleteAppDataOnUninstall: false).
!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegKey HKCU "Software\Classes\ensydo"
  ${endIf}
!macroend
