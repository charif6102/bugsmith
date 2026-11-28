@echo off
rem Runs the Spring Boot tests and writes the result to results\mvn_test_log.txt
cd /d "%~dp0..\analytics"
if not exist "%JAVA_HOME%\bin\java.exe" for /f "delims=" %%J in ('where java') do (set "JAVA_EXE=%%J" & goto found)
goto run
:found
for %%D in ("%JAVA_EXE%\..\..") do set "JAVA_HOME=%%~fD"
:run
call mvn -B test > ..\results\mvn_test_log.txt 2>&1
echo exit %errorlevel% >> ..\results\mvn_test_log.txt
