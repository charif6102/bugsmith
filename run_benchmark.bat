@echo off
rem Real benchmark with the models listed in BUGSMITH_MODEL (comma-separated) in bugsmith.env or .env
rem Re-running it resumes where it stopped (useful with rate-limited free models).
cd /d "%~dp0"
if exist .env goto havekey
if exist bugsmith.env goto havekey
echo [bugsmith] No key file found. Put your OpenRouter key in bugsmith.env
pause
exit /b 1
:havekey
call scripts\_findpython.bat || exit /b 1
if not exist results mkdir results
set "BUGSMITH_LOG=results\benchmark_log.txt"
set "PYTHONUNBUFFERED=1"
echo [bugsmith] Starting the benchmark. This takes a while; you can watch progress here.
%PY% -m bugsmith bench --strategies solo,team --workers 3 --resume --max-cost 0.30 --auto-budget --out results\main %*
echo.
echo [bugsmith] Finished. Open results\main\report.html or double-click start_dashboard.bat
pause
