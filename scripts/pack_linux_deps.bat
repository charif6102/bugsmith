@echo off
cd /d "%~dp0.."
echo packing > results\pack_log.txt
tar -czf results\_to_delete\linux_nm.tgz -C web2\_linux node_modules package-lock.json >> results\pack_log.txt 2>&1
echo exit %errorlevel% >> results\pack_log.txt
