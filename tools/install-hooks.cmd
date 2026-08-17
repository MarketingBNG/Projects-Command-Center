@echo off
REM Installs the local pre-commit secret scan. Run once per machine, per clone.
REM
REM This is the layer that matters most: it blocks the commit before the object
REM exists. Anything caught later already lives in history and needs a rewrite.

echo.
echo  Installing pre-commit secret scan...
echo.

where gitleaks >nul 2>nul
if errorlevel 1 (
  echo  gitleaks is not installed.
  echo.
  echo  Install it with ONE of:
  echo    winget install gitleaks
  echo    choco install gitleaks
  echo    or download from https://github.com/gitleaks/gitleaks/releases
  echo.
  echo  Then run this script again.
  exit /b 1
)

set HOOK=%~dp0..\.git\hooks\pre-commit
> "%HOOK%" echo #!/bin/sh
>>"%HOOK%" echo # Blocks a commit containing a secret. Bypass with --no-verify ONLY if you
>>"%HOOK%" echo # are certain it is a false positive - CI will scan again either way.
>>"%HOOK%" echo gitleaks protect --staged --redact --config .gitleaks.toml
>>"%HOOK%" echo if [ $? -ne 0 ]; then
>>"%HOOK%" echo   echo ""
>>"%HOOK%" echo   echo "COMMIT BLOCKED: a secret was detected in the staged changes."
>>"%HOOK%" echo   echo "Move the value into a Cloudflare environment variable and try again."
>>"%HOOK%" echo   exit 1
>>"%HOOK%" echo fi

echo  Installed: .git\hooks\pre-commit
echo.
echo  Test it:  echo ZOHO_CLIENT_SECRET=cd24d37a4ab6bfb5301ffb51b5de7cecac0b05204a ^> leak.txt
echo            git add leak.txt ^&^& git commit -m test     ^(should be BLOCKED^)
echo            del leak.txt
echo.
