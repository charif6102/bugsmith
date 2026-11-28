@echo off
rem Stops the Bugsmith website and its Spring Boot service (whatever is listening on ports 4280-4290).
for /f "tokens=5" %%p in ('netstat -ano ^| findstr /R /C:":428[0-9] .*LISTENING" /C:":4290 .*LISTENING"') do taskkill /PID %%p /F >nul 2>nul
echo [bugsmith] Stopped.
timeout /t 2 >nul
