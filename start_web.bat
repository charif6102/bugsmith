@echo off
rem Starts the Bugsmith website: Node.js gateway on http://127.0.0.1:4280,
rem plus the Spring Boot service (accounts, plans, credits in PostgreSQL) when Maven, Java and the database are set up.
cd /d "%~dp0"
call scripts\_findpython.bat || exit /b 1
where node >nul 2>nul || goto nonode
if not exist web2\dist\index.html goto build
:built
rem A fresh shared secret for each start: only the gateway can ask Spring Boot to refund credits
for /f %%T in ('powershell -NoProfile -Command "[guid]::NewGuid().ToString('N')"') do set "BUGSMITH_INTERNAL_TOKEN=%%T"
if not exist database.properties goto nodb
rem Bugsmith's Docker database (setup_database_docker.bat) does not always start with Windows
docker start bugsmith-db >nul 2>nul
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
:nodb
echo [bugsmith] Accounts, plans and credits need PostgreSQL. Run setup_database_docker.bat (or setup_database.bat) once, then start this again.
echo [bugsmith] Until then the site works without accounts (replays and results only).
goto gateway
:nomaven
echo [bugsmith] Maven or Java not found: accounts are off and the site uses the Node.js analytics instead.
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
