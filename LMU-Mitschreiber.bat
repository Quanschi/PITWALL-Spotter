@echo off
rem LMU-Mitschreiber: liest im Rennen nur mit und schreibt nach lmu-mitschnitt\
cd /d "%~dp0app"
node tools\lmu-mitschreiber.js
pause
