@echo off
rem Offline self-check: no API key needed. Writes results\checks_log.txt
cd /d "%~dp0"
call scripts\_findpython.bat || exit /b 1
if not exist results mkdir results
set "BUGSMITH_LOG=results\checks_log.txt"
if exist "%BUGSMITH_LOG%" del "%BUGSMITH_LOG%"
echo ==== python ==== >> "%BUGSMITH_LOG%"
%PY% --version >> "%BUGSMITH_LOG%" 2>&1
echo ==== unit tests ==== >> "%BUGSMITH_LOG%"
%PY% -m unittest discover -s tests -t . >> "%BUGSMITH_LOG%" 2>&1
echo unit tests exit code: %ERRORLEVEL% >> "%BUGSMITH_LOG%"
echo ==== validate ==== >> "%BUGSMITH_LOG%"
%PY% -m bugsmith validate
echo ==== offline benchmark ==== >> "%BUGSMITH_LOG%"
%PY% -m bugsmith bench --models mock/oracle,mock/noop --workers 4 --quiet --out results\offline_check
echo ==== DONE ==== >> "%BUGSMITH_LOG%"
type "%BUGSMITH_LOG%" | findstr /C:"unit tests exit code" /C:"OK  " /C:"FAIL" /C:"DONE"
echo.
echo Checks finished. Full log: results\checks_log.txt
timeout /t 15
