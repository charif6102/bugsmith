@echo off
rem Creates Bugsmith's own PostgreSQL database in Docker (no password to remember: one is generated and saved
rem in database.properties, which is never committed). Use this instead of setup_database.bat if you prefer Docker.
setlocal
cd /d "%~dp0"
set "LOG=%CD%\results\setup_db_log.txt"
echo [bugsmith] %date% %time% > "%LOG%"
where docker >nul 2>nul || goto nodocker
docker info >nul 2>nul || goto notrunning
docker container inspect bugsmith-db >nul 2>nul && goto exists
for /f %%T in ('powershell -NoProfile -Command "-join ((48..57)+(65..90)+(97..122) | Get-Random -Count 24 | ForEach-Object {[char]$_})"') do set "DBPASS=%%T"
echo [bugsmith] Downloading and starting PostgreSQL 16 (first time takes a minute)...
docker run -d --name bugsmith-db --restart unless-stopped -e POSTGRES_DB=bugsmith -e POSTGRES_USER=bugsmith -e POSTGRES_PASSWORD=%DBPASS% -p 127.0.0.1:5433:5432 -v bugsmith-pgdata:/var/lib/postgresql/data postgres:16 >> "%LOG%" 2>&1 || goto failed
set /a TRIES=0
:wait
set /a TRIES+=1
docker exec bugsmith-db pg_isready -U bugsmith -d bugsmith >nul 2>nul && goto ready
if %TRIES% geq 45 goto failed
timeout /t 2 >nul
goto wait
:ready
> database.properties echo # Written by setup_database_docker.bat. Never commit this file.
>> database.properties echo spring.datasource.url=jdbc:postgresql://localhost:5433/bugsmith
>> database.properties echo spring.datasource.username=bugsmith
>> database.properties echo spring.datasource.password=%DBPASS%
echo [bugsmith] OK: database ready on port 5433, database.properties written >> "%LOG%"
echo [bugsmith] Done. Start the site with start_web.bat.
timeout /t 8
exit /b 0
:exists
if exist database.properties (docker start bugsmith-db >> "%LOG%" 2>&1 & echo [bugsmith] OK: already set up, container started >> "%LOG%" & echo [bugsmith] Already set up. & timeout /t 5 & exit /b 0)
echo [bugsmith] ERROR: container bugsmith-db exists but database.properties is missing >> "%LOG%"
echo [bugsmith] A container "bugsmith-db" exists but database.properties is missing. Remove it in Docker Desktop and run this again.
pause
exit /b 1
:failed
echo [bugsmith] ERROR: PostgreSQL did not start, see the lines above >> "%LOG%"
docker logs bugsmith-db >> "%LOG%" 2>&1
echo [bugsmith] PostgreSQL did not start. Details are in results\setup_db_log.txt
pause
exit /b 1
:notrunning
echo [bugsmith] ERROR: Docker Desktop is not running >> "%LOG%"
echo [bugsmith] Docker is installed but not running. Open Docker Desktop, wait until it says "Engine running", then run this again.
pause
exit /b 1
:nodocker
echo [bugsmith] ERROR: docker not found >> "%LOG%"
echo [bugsmith] Docker is not installed. Use setup_database.bat with an installed PostgreSQL instead.
pause
exit /b 1
