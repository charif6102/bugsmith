@echo off
rem Saves a full copy of Bugsmith's database (accounts, plans, credits, history) into backups\.
rem Keeps the 14 newest copies. Works with the Docker database from setup_database_docker.bat.
setlocal
cd /d "%~dp0"
docker container inspect bugsmith-db >nul 2>nul || goto nodb
if not exist backups mkdir backups
for /f %%T in ('powershell -NoProfile -Command "Get-Date -Format yyyy-MM-dd_HHmm"') do set "STAMP=%%T"
set "FILE=backups\bugsmith_%STAMP%.sql"
docker exec bugsmith-db pg_dump -U bugsmith --clean --if-exists bugsmith > "%FILE%" || goto failed
for %%A in ("%FILE%") do if %%~zA LSS 1000 goto failed
rem keep the 14 newest backups here; older ones move to backups\old
powershell -NoProfile -Command "$old = New-Item -ItemType Directory -Force 'backups\old'; Get-ChildItem 'backups\bugsmith_*.sql' | Sort-Object LastWriteTime -Descending | Select-Object -Skip 14 | Move-Item -Destination $old.FullName -Force"
echo [bugsmith] Backup saved: %FILE%
timeout /t 5 >nul
exit /b 0
:nodb
echo [bugsmith] The Docker database "bugsmith-db" was not found. Is Docker Desktop running?
pause
exit /b 1
:failed
echo [bugsmith] The backup failed. Is Docker Desktop running and the database started?
pause
exit /b 1
