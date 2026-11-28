@echo off
rem Shows your OpenRouter status (free requests left today, credits) and sends one tiny test request.
cd /d "%~dp0"
call scripts\_findpython.bat || exit /b 1
if not exist results mkdir results
if exist results\key_status.txt del results\key_status.txt
set "BUGSMITH_LOG=results\key_status.txt"
%PY% -m bugsmith status --ping
echo.
pause
