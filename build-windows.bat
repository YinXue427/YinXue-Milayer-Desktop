@echo off
chcp 65001 >nul
title Milayer 一键构建
echo ============================================
echo   Milayer Desktop - 一键构建
echo   什么都没装也能跑：会自动装 Rust / VS Build Tools / WebView2
echo   全程 25-40 分钟，中间别关窗口
echo ============================================
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\build.ps1"
if errorlevel 1 (
  echo.
  echo [x] 构建没有完成，把上面的红字发我。
  pause
)
