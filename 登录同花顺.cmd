@echo off
setlocal
cd /d "%~dp0"
call scripts\find-node.cmd
if errorlevel 1 goto done
"%NODE%" node_modules\@hithink-tech\hithink-finance-cli\dist\cli\main.js auth login --method oauth
:done
pause
