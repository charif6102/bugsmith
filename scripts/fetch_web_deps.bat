@echo off
rem Downloads the website packages: once for Windows (web2\node_modules) and once for Linux (web2\_linux\node_modules)
cd /d "%~dp0..\web2"
echo [bugsmith] Installing website packages for Windows... > ..\results\deps_log.txt
call npm install --no-audit --no-fund >> ..\results\deps_log.txt 2>&1
echo [bugsmith] exit %errorlevel% >> ..\results\deps_log.txt
if not exist _linux mkdir _linux
copy /y package.json _linux\package.json >nul
cd _linux
echo [bugsmith] Installing Linux copies... >> ..\..\results\deps_log.txt
call npm install --no-audit --no-fund --os=linux --cpu=x64 --libc=glibc >> ..\..\results\deps_log.txt 2>&1
echo [bugsmith] linux exit %errorlevel% >> ..\..\results\deps_log.txt
echo DONE >> ..\..\results\deps_log.txt
