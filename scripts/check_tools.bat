@echo off
rem Writes which developer tools are installed to results\tools.txt (no keys, no personal data)
cd /d "%~dp0.."
(
echo == node
where node
node --version
echo == npm
where npm
echo == java
where java
java -version 2^>^&1
echo == JAVA_HOME=%JAVA_HOME%
echo == mvn
where mvn
echo == docker
where docker
echo == python
where python
echo == ports
netstat -ano ^| findstr /R /C:":4280 " /C:":4290 " /C:":8080 "
dir /b "%ProgramFiles%\Java" "%ProgramFiles%\Eclipse Adoptium" "%ProgramFiles%\Microsoft" 2^>nul
) > results\tools.txt 2>&1
echo Done. You can close this window.
timeout /t 3 >nul
