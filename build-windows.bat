@echo off
chcp 65001 >nul
setlocal

echo ============================================
echo  Milayer Desktop - Windows 一键构建
echo ============================================
echo.

where cargo >nul 2>nul
if errorlevel 1 (
  echo [x] 没有找到 cargo。
  echo     请先装 Rust: https://rustup.rs  ^(一路默认即可^)
  echo     装完关掉这个窗口重新双击。
  pause
  exit /b 1
)

where npm >nul 2>nul
if errorlevel 1 (
  echo [x] 没有找到 npm。请装 Node.js 18+: https://nodejs.org
  pause
  exit /b 1
)

echo [1/3] 安装 Tauri CLI ...
call npm install || goto :fail

echo.
echo [2/3] 编译（首次 8-15 分钟，会下载并编译全部依赖）...
call npx tauri build || goto :fail

echo.
echo [3/3] 完成。产物：
echo    安装包  src-tauri\target\release\bundle\nsis\Milayer_*_x64-setup.exe
echo    免安装  src-tauri\target\release\milayer.exe
echo.
if exist "src-tauri\target\release\bundle\nsis" (
  explorer "src-tauri\target\release\bundle\nsis"
) else (
  explorer "src-tauri\target\release"
)
pause
exit /b 0

:fail
echo.
echo [x] 构建失败。常见原因：
echo     1. 没装 VS Build Tools 的「使用 C++ 的桌面开发」
echo     2. 装了但没重启终端（PATH 没生效）
echo     3. 端口被占用 / 网络拉不到 crates.io
pause
exit /b 1
