@echo off
rem One-time setup: creates the PostgreSQL database "bugsmith" and its own user, then writes database.properties
rem (read by the Spring Boot service). You type the password of PostgreSQL's admin user once; it is not saved.
setlocal
cd /d "%~dp0"
set "PSQL="
for /f "delims=" %%P in ('where psql 2^>nul') do if not defined PSQL set "PSQL=%%P"
if not defined PSQL for /d %%V in ("%ProgramFiles%\PostgreSQL\*") do if exist "%%V\bin\psql.exe" set "PSQL=%%V\bin\psql.exe"
if not defined PSQL for /d %%V in ("%ProgramFiles%\edb\as*") do if exist "%%V\bin\psql.exe" (set "PSQL=%%V\bin\psql.exe" & set "EDB=1")
if not defined PSQL goto nopsql
rem EDB Postgres Advanced Server listens on 5444 with the "enterprisedb" admin; community PostgreSQL on 5432 with "postgres"
if "%PGPORT%"=="" (if defined EDB (set "PGPORT=5444") else (set "PGPORT=5432"))
if "%PGSUPER%"=="" (if defined EDB (set "PGSUPER=enterprisedb") else (set "PGSUPER=postgres"))
echo [bugsmith] Using %PSQL% on port %PGPORT% as %PGSUPER%
for /f %%T in ('powershell -NoProfile -Command "-join ((48..57)+(65..90)+(97..122) | Get-Random -Count 24 | ForEach-Object {[char]$_})"') do set "DBPASS=%%T"
set "SQL=%TEMP%\bugsmith_setup_%RANDOM%.sql"
> "%SQL%" echo DO $$ BEGIN IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'bugsmith') THEN ALTER ROLE bugsmith WITH LOGIN PASSWORD '%DBPASS%'; ELSE CREATE ROLE bugsmith LOGIN PASSWORD '%DBPASS%'; END IF; END $$;
>> "%SQL%" echo SELECT 'CREATE DATABASE bugsmith OWNER bugsmith' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'bugsmith')\gexec
echo.
echo Type the password of the PostgreSQL "%PGSUPER%" user (the one chosen when PostgreSQL was installed).
"%PSQL%" -h localhost -p %PGPORT% -U %PGSUPER% -d postgres -v ON_ERROR_STOP=1 -q -f "%SQL%"
set "ERR=%errorlevel%"
del "%SQL%" >nul 2>nul
if not "%ERR%"=="0" goto failed
> database.properties echo # Written by setup_database.bat. Never commit this file.
>> database.properties echo spring.datasource.url=jdbc:postgresql://localhost:%PGPORT%/bugsmith
>> database.properties echo spring.datasource.username=bugsmith
>> database.properties echo spring.datasource.password=%DBPASS%
echo.
echo [bugsmith] Done: database "bugsmith" is ready and database.properties was written.
echo [bugsmith] Now start the site with start_web.bat. The tables are created automatically on first start.
pause
exit /b 0
:failed
echo.
echo [bugsmith] PostgreSQL refused the setup (wrong password, or PostgreSQL is not running on port %PGPORT%).
echo [bugsmith] Run this file again, or use Docker instead: docker compose up --build
pause
exit /b 1
:nopsql
echo [bugsmith] PostgreSQL was not found. Install it from https://www.postgresql.org/download/windows/
echo [bugsmith] or run everything with Docker: docker compose up --build
pause
exit /b 1
