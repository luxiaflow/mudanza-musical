@echo off
setlocal
rem ============================================================
rem  Spotify Transfer - inicio en Windows
rem  1) Comprueba Node.js  2) Instala dependencias la primera vez
rem  3) Compila si hace falta  4) Abre el navegador e inicia
rem ============================================================
chcp 65001 >nul
cd /d "%~dp0"
title Spotify Transfer

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo  [X] Node.js no esta instalado.
  echo      Instala la version LTS desde https://nodejs.org y vuelve a ejecutar este archivo.
  echo.
  pause
  exit /b 1
)

for /f "tokens=1,2 delims=v." %%a in ('node -v') do (
  set NODE_MAJOR=%%a
  set NODE_MINOR=%%b
)
set NODE_OK=0
if %NODE_MAJOR% GTR 22 set NODE_OK=1
if %NODE_MAJOR% EQU 22 if %NODE_MINOR% GEQ 13 set NODE_OK=1
if "%NODE_OK%"=="0" (
  echo.
  echo  [X] Tu Node.js es muy antiguo. Se necesita la version 22.13 o superior ^(recomendado: LTS actual^).
  echo      Descargalo de https://nodejs.org
  echo.
  pause
  exit /b 1
)

if not exist "node_modules\" (
  echo  Instalando dependencias ^(solo la primera vez, puede tardar 1-2 minutos^)...
  call npm install --no-audit --no-fund
  if errorlevel 1 goto :fallo
)

if /i "%~1"=="actualizar" goto :compilar
if not exist "dist\server\index.js" goto :compilar
if not exist "dist\web\index.html" goto :compilar
goto :iniciar

:compilar
echo  Compilando la aplicacion...
call npm run build
if errorlevel 1 goto :fallo

:iniciar
if "%PORT%"=="" set PORT=8888
echo.
echo  Abriendo http://127.0.0.1:%PORT% en tu navegador...
start "" /b cmd /c "timeout /t 3 >nul & start "" http://127.0.0.1:%PORT%"
node --no-warnings dist\server\index.js
echo.
echo  El servidor se detuvo.
pause
exit /b 0

:fallo
echo.
echo  [X] Algo fallo. Revisa los mensajes de arriba.
pause
exit /b 1
