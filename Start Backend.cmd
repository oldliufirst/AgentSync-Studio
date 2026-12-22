@echo off
cd /d "%~dp0"
node scripts/serve-team.mjs %1
if errorlevel 1 pause
