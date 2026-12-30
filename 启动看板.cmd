@echo off
setlocal
cd /d "%~dp0"
set "PORT=5188"
set "URL=http://127.0.0.1:5188/"
curl.exe -sf --max-time 2 "%URL%api/status" >nul 2>nul
if not errorlevel 1 goto show
call scripts\find-node.cmd
if errorlevel 1 goto offline
if exist "data\active.json" goto launch
if exist "data\previous.json" goto launch
if exist "data\market.json" goto launch
echo Downloading the first verified market snapshot...
"%NODE%" src\market.mjs
if errorlevel 1 (
 echo No verified snapshot available. Retry after the market closes.
 pause
 exit /b 1
)
:launch
start "Zhishi" /min "%NODE%" "%~dp0server.mjs"
for /l %%a in (1,1,8) do (
 timeout /t 1 /nobreak >nul
 curl.exe -sf --max-time 2 "%URL%api/status" >nul 2>nul
 if not errorlevel 1 goto show
)
:offline
start "" "%~dp0index.html"
exit /b
:show
start "" "%URL%"
