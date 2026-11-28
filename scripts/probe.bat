@echo off
rem Asks the running Bugsmith services whether they are up and writes the answers to results\probe.txt
cd /d "%~dp0.."
(
echo == ingest
curl -s -m 20 -X POST http://127.0.0.1:4290/api/analytics/ingest
echo.
echo == analytics health
curl -s -m 5 http://127.0.0.1:4290/api/analytics/health
echo.
echo == gateway health
curl -s -m 5 http://127.0.0.1:4280/api/health
echo.
echo == leaderboard via gateway
curl -s -m 5 "http://127.0.0.1:4280/api/analytics/leaderboard"
echo.
echo == compare via gateway
curl -s -m 5 "http://127.0.0.1:4280/api/analytics/compare?a=nim:mistralai/mistral-large-4-1t-a52b&b=nim:nvidia/nemotron-3-ultra-550b-a55b"
) > results\probe.txt 2>&1
