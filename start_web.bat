@echo off
rem Starts the Bugsmith website: Node.js gateway on http://127.0.0.1:4280,
rem plus the Spring Boot analytics service when Maven and Java are installed.
cd /d "%~dp0"
call scripts\_findpython.bat || exit /b 1
where node >nul 2>nul || goto nonode
if not exist web2\dist\index.html goto build
:built
where mvn >nul 2>nul || goto nomaven
where java >nul 2>nul || goto nomaven
rem JAVA_HOME is often stale after a Java upgrade: fall back to the java.exe on PATH
if exist "%JAVA_HOME%\bin\java.exe" goto javaok
for /f "delims=" %%J in ('where java') do (
  set "JAVA_EXE=%%J"
  goto foundjava
)
:foundjava
for %%D in ("%JAVA_EXE%\..\..") do set "JAVA_HOME=%%~fD"
echo [bugsmith] Using Java at %JAVA_HOME%
:javaok
echo [bugsmith] Starting the Spring Boot analytics service in a new window (first start downloads dependencies)...
start "Bugsmith analytics (Spring Boot)" /d "%~dp0analytics" cmd /k mvn spring-boot:run
goto gateway
:nomaven
echo [bugsmith] Maven or Java not found: the site will use the Node.js analytics instead. That is fine.
:gateway
set "PYTHON=%PY%"
echo [bugsmith] Starting the website. Your browser opens by itself; close this window to stop it.
node gateway\server.mjs --open
pause
exit /b 0
:build
echo [bugsmith] Building the website (needs internet once for npm install)...
pushd web2
call npm install || goto buildfail
call npm run build || goto buildfail
popd
goto built
:buildfail
popd
echo [bugsmith] The website build failed. See the messages above.
pause
exit /b 1
:nonode
echo [bugsmith] Node.js is not installed. Get the LTS version from https://nodejs.org and run this again.
pause
exit /b 1
