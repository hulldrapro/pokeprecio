@echo off
rem CRLF y solo ASCII: con saltos LF y "chcp 65001" cmd se comia letras y el servidor nunca arrancaba
title CardCalc en el PC
cd /d "%~dp0"

rem tesseract (lector OCR) se instala FUERA de OneDrive, una sola vez
if not exist "%LOCALAPPDATA%\PokePrecio\node_modules\tesseract.js" (
  echo Instalando el lector de cartas por primera vez...
  if not exist "%LOCALAPPDATA%\PokePrecio" mkdir "%LOCALAPPDATA%\PokePrecio"
  pushd "%LOCALAPPDATA%\PokePrecio"
  call npm install tesseract.js@7.0.0 --no-audit --no-fund
  popd
)

rem servidor local (minimizado): ahi salen la direccion y el codigo para el celular
rem si ya esta abierto (otra vez desde el carrusel) no se arranca otro
curl -s -o nul http://127.0.0.1:8765/ || start "CardCalc servidor" /min cmd /k node "%~dp0scripts\servidor-pc.js"

rem esperar a que el servidor responda (max ~15 s) antes de abrir la ventana
set /a N=0
:esperar
curl -s -o nul http://127.0.0.1:8765/ && goto listo
set /a N+=1
if %N% geq 15 (
  echo El servidor no arranco. Mira la ventana "CardCalc servidor" para ver el error.
  pause
  exit /b 1
)
timeout /t 1 /nobreak >nul
goto esperar
:listo

rem ventana tamano celular (Edge en modo app)
set EDGE=%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe
if exist "%EDGE%" (
  start "" "%EDGE%" --app=http://localhost:8765 --window-size=430,920 --user-data-dir="%LOCALAPPDATA%\PokePrecio\edge"
) else (
  start "" http://localhost:8765
)
echo CardCalc abierto en http://localhost:8765
echo Cierra la ventana minimizada "CardCalc servidor" para apagarlo.
timeout /t 4 >nul