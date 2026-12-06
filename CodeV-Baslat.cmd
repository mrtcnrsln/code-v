@echo off
rem CodeV - Windows icin cift tiklanan baslatici.
rem Node.js yoksa kurar, eksik/bozuk paketleri onarir, CodeV'yi baslatip tarayiciyi acar.
title CodeV
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1" %*
if errorlevel 1 pause
