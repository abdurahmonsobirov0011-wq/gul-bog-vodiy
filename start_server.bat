@echo off
title Mening Bog'im - PHP Server
cd /d "%~dp0"
echo Server ishga tushmoqda:
echo   Kompyuterdan:
echo     - Gul bog'i:   http://127.0.0.1:4173/index.html
echo     - Vodiy:       http://127.0.0.1:4173/valley.php
echo     - Admin panel: http://127.0.0.1:4173/admin.php
echo   Telefondan (bir xil Wi-Fi tarmoqda IP manzilni ko'rish uchun ipconfig):
echo     - Port: 4173
echo.
"C:\tools\php84\php.exe" -S 0.0.0.0:4173
pause
