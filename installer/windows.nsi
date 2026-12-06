; CodeV Windows kurulum sihirbazi (NSIS 3, Unicode).
; electron-builder'in NSIS hedefi Linux'ta wine ister; bu betik ise Linux'taki
; makensis ile dogrudan derlenir: scripts/build-win-installer.sh
; Kurulum yonetici izni istemez (kullanici klasorune kurar).

Unicode true
SetCompressor /SOLID lzma
SetCompressorDictSize 64
RequestExecutionLevel user

!ifndef VERSION
  !define VERSION "0.0.0"
!endif
!ifndef APPDIR
  !define APPDIR "..\dist\win-unpacked"
!endif
!ifndef OUTFILE
  !define OUTFILE "..\dist\CodeV-Kurulum-${VERSION}.exe"
!endif

!define APPNAME "CodeV"
!define PUBLISHER "CodeV"
!define UNINST_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\CodeV"
!define APPDATA_DIR "$APPDATA\codev"

Name "${APPNAME} ${VERSION}"
OutFile "${OUTFILE}"
InstallDir "$LOCALAPPDATA\Programs\CodeV"
InstallDirRegKey HKCU "Software\CodeV" "InstallDir"
BrandingText "CodeV ${VERSION}"
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "CodeV"
VIAddVersionKey "FileDescription" "CodeV Kurulum"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "CompanyName" "${PUBLISHER}"
VIAddVersionKey "LegalCopyright" "MIT"

!include "MUI2.nsh"
!include "LogicLib.nsh"

!define MUI_ICON "..\electron\icon.ico"
!define MUI_UNICON "..\electron\icon.ico"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "CodeV kurulumuna hoş geldiniz"
!define MUI_WELCOMEPAGE_TEXT "CodeV, ekibinizle aynı kod üzerinde aynı anda çalışmanızı sağlayan bir editördür.$\r$\n$\r$\nKurulum birkaç saniye sürer, yönetici izni istemez. Node.js veya başka bir program gerekmez.$\r$\n$\r$\nDevam etmek için İleri'ye tıklayın."
!define MUI_FINISHPAGE_RUN "$INSTDIR\CodeV.exe"
!define MUI_FINISHPAGE_RUN_TEXT "CodeV'yi şimdi başlat"
!define MUI_FINISHPAGE_TITLE "CodeV kuruldu"
!define MUI_FINISHPAGE_TEXT "Masaüstünde ve Başlat menüsünde CodeV kısayolu oluşturuldu.$\r$\n$\r$\nKaldırmak için: Ayarlar › Uygulamalar › CodeV › Kaldır."

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!define MUI_UNCONFIRMPAGE_TEXT_TOP "CodeV bilgisayarınızdan kaldırılacak. Projeleriniz (CodeV-Projeler klasörü) silinmez."
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "Turkish"
!insertmacro MUI_LANGUAGE "English"

; Calisan CodeV kapatilsin (dosyalar kilitli kalmasin)
!macro CloseCodeV
  nsExec::Exec 'taskkill /IM CodeV.exe /F'
  Pop $0
  Sleep 800
!macroend

Section "CodeV" SecMain
  SectionIn RO
  !insertmacro CloseCodeV
  ; Onceki surumun dosyalarini temizle (ayar ve projeler burada degil)
  RMDir /r "$INSTDIR\resources"
  RMDir /r "$INSTDIR\locales"
  SetOutPath "$INSTDIR"
  File /r "${APPDIR}\*.*"
  WriteUninstaller "$INSTDIR\CodeV-Kaldir.exe"

  CreateShortCut "$DESKTOP\CodeV.lnk" "$INSTDIR\CodeV.exe" "" "$INSTDIR\CodeV.exe" 0
  CreateDirectory "$SMPROGRAMS\CodeV"
  CreateShortCut "$SMPROGRAMS\CodeV\CodeV.lnk" "$INSTDIR\CodeV.exe" "" "$INSTDIR\CodeV.exe" 0
  CreateShortCut "$SMPROGRAMS\CodeV\CodeV'yi Kaldır.lnk" "$INSTDIR\CodeV-Kaldir.exe"

  WriteRegStr HKCU "Software\CodeV" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayName" "CodeV"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINST_KEY}" "Publisher" "${PUBLISHER}"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayIcon" "$INSTDIR\CodeV.exe"
  WriteRegStr HKCU "${UNINST_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINST_KEY}" "UninstallString" '"$INSTDIR\CodeV-Kaldir.exe"'
  WriteRegStr HKCU "${UNINST_KEY}" "QuietUninstallString" '"$INSTDIR\CodeV-Kaldir.exe" /S'
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoRepair" 1
  ; Program Ekle/Kaldir'da gorunen boyut (KB)
  WriteRegDWORD HKCU "${UNINST_KEY}" "EstimatedSize" ${SIZE_KB}
SectionEnd

Section "Uninstall"
  !insertmacro CloseCodeV
  Delete "$DESKTOP\CodeV.lnk"
  RMDir /r "$SMPROGRAMS\CodeV"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKCU "${UNINST_KEY}"
  DeleteRegKey HKCU "Software\CodeV"
  ; Ayarlar ve oturum verileri: kullaniciya sor (sessiz kaldirmada korunur)
  IfSilent done
  MessageBox MB_YESNO|MB_ICONQUESTION "CodeV ayarları ve oturum verileri de silinsin mi?$\r$\n(Projeleriniz silinmez.)" /SD IDNO IDNO done
    RMDir /r "${APPDATA_DIR}"
  done:
SectionEnd
