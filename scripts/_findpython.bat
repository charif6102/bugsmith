@echo off
rem Finds a Python >= 3.10 and stores the command in %PY%
set "PY="
python -c "import sys; sys.exit(0 if sys.version_info >= (3, 10) else 1)" >nul 2>nul && set "PY=python"
if not defined PY if exist "%USERPROFILE%\miniconda3\python.exe" "%USERPROFILE%\miniconda3\python.exe" -c "import sys; sys.exit(0 if sys.version_info >= (3, 10) else 1)" >nul 2>nul && set "PY=%USERPROFILE%\miniconda3\python.exe"
if not defined PY py -3 -c "import sys; sys.exit(0 if sys.version_info >= (3, 10) else 1)" >nul 2>nul && set "PY=py -3"
if not defined PY (
  echo [bugsmith] Could not find Python 3.10 or newer. Install it from https://www.python.org/downloads/
  pause
  exit /b 1
)
exit /b 0
