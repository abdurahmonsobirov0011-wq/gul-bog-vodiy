@echo off
title Mening Bog'im - PHP Server
cd /d "%~dp0"
echo Server ishga tushmoqda: http://127.0.0.1:4173
echo   - Gul bog'i:   http://127.0.0.1:4173/index.html
echo   - Vodiy:       http://127.0.0.1:4173/valley.php
echo   - Admin panel: http://127.0.0.1:4173/admin.php
echo.
"C:\tools\php84\php.exe" -S 127.0.0.1:4173
pause
