@echo off
rem Puts a backup made by backup_database.bat back into the database. Everything in the database
rem now is replaced by the backup, so a safety copy of the current data is made first.
setlocal
cd /d "%~dp0"
docker container inspect bugsmith-db >nul 2>nul || goto nodb
set "FILE=%~1"
if "%FILE%"=="" for /f "delims=" %%F in ('dir /b /o-d backups\bugsmith_*.sql 2^>nul') do if not defined FILE set "FILE=backups\%%F"
if "%FILE%"=="" goto nofile
if not exist "%FILE%" goto nofile
echo [bugsmith] This replaces ALL current accounts, credits and history with: %FILE%
set /p "OK=Type YES to continue: "
if /i not "%OK%"=="YES" (echo Cancelled. & exit /b 1)
call backup_database.bat
docker exec -i bugsmith-db psql -U bugsmith -d bugsmith -v ON_ERROR_STOP=1 -q < "%FILE%" || goto failed
echo [bugsmith] Restored. Restart the site with start_web.bat.
pause
exit /b 0
:nodb
echo [bugsmith] The Docker database "bugsmith-db" was not found. Is Docker Desktop running?
pause
exit /b 1
:nofile
echo [bugsmith] No backup found. Usage: restore_database.bat backups\bugsmith_2026-12-12_1600.sql
pause
exit /b 1
:failed
echo [bugsmith] The restore failed. Your safety copy is the newest file in backups\.
pause
exit /b 1
