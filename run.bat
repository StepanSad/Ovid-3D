@echo off
title Ovid Reader
cd /d "%~dp0"
set BROWSER=none

echo Запуск додатку...
npm run electron:dev

echo.
echo ===================================
echo Якщо сталася помилка, дивіться вище.
echo ===================================
pause