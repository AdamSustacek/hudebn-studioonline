@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Hudební studio

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js neni nainstalovany. Stahni ho z https://nodejs.org a spust tento soubor znovu.
  pause
  exit /b 1
)

if not exist node_modules (
  echo Prvni spusteni - instaluji potrebne soucasti, chvili to potrva...
  call npm install
)

call npm start
