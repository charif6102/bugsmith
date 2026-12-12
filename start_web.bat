@echo off
rem Starts the Bugsmith website: Node.js gateway on http://127.0.0.1:4280,
rem plus the Spring Boot service (accounts, plans, credits in PostgreSQL) when Maven, Java and the database are set up.
cd /d "%~dp0"
rem Stop an older Bugsmith still running (ports 4280-4290), so the new version takes its place
for /f "tokens=5" %%p in ('netstat -ano ^| findstr /R /C:":428[0-9] .*LISTENING" /C:":4290 .*LISTENING"') do taskkill /PID %%p /F >nul 2>nul
call scripts\_findpython.bat || exit /b 1
where node >nul 2>nul || goto nonode
if not exist web2\dist\index.html goto build
:built
rem A fresh shared secret for each start: only the gateway can ask Spring Boot to refund credits
for /f %%T in ('powershell -NoProfile -Command "[guid]::NewGuid().ToString('N')"') do set "BUGSMITH_INTERNAL_TOKEN=%%T"
if not exist database.properties goto nodb
rem Bugsmith's Docker database (setup_database_docker.bat) does not always start with Windows
rem If Docker Desktop is closed, open it and wait for it, then wait until the database answers on port 5433
where docker >nul 2>nul && (
  docker info >nul 2>nul || (
    if exist "%ProgramFiles%\Docker\Docker\Docker Desktop.exe" (
      echo [bugsmith] Starting Docker Desktop for the database...
      start "" "%ProgramFiles%\Docker\Docker\Docker Desktop.exe"
      powershell -NoProfile -Command "for ($i=0; $i -lt 90; $i++) { docker info *> $null; if ($LASTEXITCODE -eq 0) { exit 0 }; Start-Sleep 2 }; exit 1" || echo [bugsmith] Docker Desktop did not start in 3 minutes.
    )
  )
  docker start bugsmith-db >nul 2>nul
  powershell -NoProfile -Command "for ($i=0; $i -lt 30; $i++) { try { $c = New-Object Net.Sockets.TcpClient; $c.Connect('127.0.0.1', 5433); $c.Close(); exit 0 } catch { Start-Sleep 1 } }; exit 1" && echo [bugsmith] Database is ready. || echo [bugsmith] The database is not answering on port 5433: sign-in will be off. Open Docker Desktop and run this again.
)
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
rem Spring Boot runs from a packaged jar: "mvn spring-boot:run" recompiles at every start and is far slower.
rem The jar is rebuilt only when the Java code or pom.xml changed since the last build.
set "JAR=analytics\target\bugsmith-analytics.jar"
powershell -NoProfile -Command "$j = Get-Item '%JAR%' -ErrorAction SilentlyContinue; $s = Get-ChildItem analytics\src,analytics\pom.xml -Recurse -File | Sort-Object LastWriteTime -Descending | Select-Object -First 1; if (-not $j -or $s.LastWriteTime -gt $j.LastWriteTime) { exit 1 }"
if not errorlevel 1 goto jarok
echo [bugsmith] Building the Spring Boot service (only after an update; about a minute)...
pushd analytics
call mvn -q -DskipTests package
set "BUILD=%errorlevel%"
popd
if not "%BUILD%"=="0" goto buildjava
:jarok
echo [bugsmith] Starting the accounts service (Spring Boot) in a new window...
rem Class-data sharing (Java 19+) makes later starts faster; older Java simply ignores these options.
start "Bugsmith accounts (Spring Boot)" /d "%~dp0analytics" cmd /k ""%JAVA_HOME%\bin\java.exe" -XX:TieredStopAtLevel=1 -XX:+IgnoreUnrecognizedVMOptions -XX:+AutoCreateSharedArchive -XX:SharedArchiveFile=target\bugsmith.jsa -jar target\bugsmith-analytics.jar"
set "BUGSMITH_WAIT_ANALYTICS=1"
goto gateway
:buildjava
echo [bugsmith] The Spring Boot build failed (see above): accounts are off for now.
goto gateway
:nodb
echo [bugsmith] Accounts, plans and credits need PostgreSQL. Run setup_database_docker.bat (or setup_database.bat) once, then start this again.
echo [bugsmith] Until then the site works without accounts (replays and results only).
goto gateway
:nomaven
echo [bugsmith] Maven or Java not found: accounts are off and the site uses the Node.js analytics instead.
:gateway
set "PYTHON=%PY%"
echo [bugsmith] Starting the website. Your browser opens as soon as sign-in is ready; close this window to stop it.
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
