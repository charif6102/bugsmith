@echo off
rem Full benchmark on NVIDIA's free API catalog (build.nvidia.com). Needs NVIDIA_API_KEY in nvidia.env
rem The best available coding models are picked automatically from what your key can use.
rem Best model: solo + team mode. Second-best model: solo mode, for comparison. Re-running resumes.
cd /d "%~dp0"
call scripts\_findpython.bat || exit /b 1
if not exist results mkdir results
set "BUGSMITH_LOG=results\nvidia_log.txt"
set "PYTHONUNBUFFERED=1"
echo [bugsmith] Checking your NVIDIA key and picking models...
%PY% -m bugsmith nvidia --models nim:auto2 || goto end
echo.
echo [bugsmith] Starting the benchmark. It can take 1-2 hours; leave this window open.
%PY% -m bugsmith bench --models nim:auto --strategies solo,team --workers 2 --resume --out results\nvidia
%PY% -m bugsmith bench --models nim:auto2 --strategies solo --workers 2 --resume --out results\nvidia
echo.
echo [bugsmith] Finished. Open results\nvidia\report.html or double-click start_dashboard.bat
:end
pause
