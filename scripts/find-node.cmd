@echo off
rem Called from the dashboard and login scripts. Keep NODE in the caller's scope.
set "NODE=node.exe"
call :check
if not errorlevel 1 exit /b 0
set "NODE=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe"
call :check
if not errorlevel 1 exit /b 0
set "NODE="
for /f "delims=" %%D in ('powershell.exe -NoProfile -NonInteractive -Command "Get-AppxPackage -Name OpenAI.CodexPrimaryRuntime* | Sort-Object { [version]$_.Version } -Descending | Select-Object -ExpandProperty InstallLocation" 2^>nul') do (
    set "NODE=%%D\dependencies\node\bin\node.exe"
    call :check
    if not errorlevel 1 exit /b 0
)
set "NODE="
echo Node.js 22 or newer is required. 1>&2
exit /b 1

:check
"%NODE%" -e "process.exit(Number(process.versions.node.split('.')[0]) >= 22 ? 0 : 1)" >nul 2>&1
exit /b %errorlevel%
