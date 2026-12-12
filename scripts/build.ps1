# Milayer Desktop —— Windows 一键构建
# 在一台"什么都没装"的 Windows 上跑：自动装 Rust / VS Build Tools / WebView2，
# 然后编译，最后把安装包和免安装 exe 复制到桌面。
#Requires -Version 5.1

$ErrorActionPreference = 'Continue'
$ProgressPreference    = 'SilentlyContinue'

function Say ($m) { Write-Host "`n=== $m ===" -ForegroundColor Cyan }
function Ok  ($m) { Write-Host "  [ok] $m" -ForegroundColor Green }
function Warn($m) { Write-Host "  [!]  $m" -ForegroundColor Yellow }
function Die ($m) { Write-Host "  [x]  $m" -ForegroundColor Red; Read-Host "`n按回车退出"; exit 1 }

# ---------- 管理员权限（装 VS Build Tools 需要） ----------
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
    Say "需要管理员权限安装编译工具，正在提权（会弹一次 UAC，点「是」）"
    Start-Process powershell -Verb RunAs -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$PSCommandPath`"")
    exit
}

$Root = Split-Path $PSScriptRoot -Parent
Set-Location $Root
Say "工程目录：$Root"
Write-Host "  系统：$([Environment]::OSVersion.VersionString)"
Write-Host "  PowerShell：$($PSVersionTable.PSVersion)"

# ---------- winget ----------
if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
    Die @"
这台机器没有 winget（App Installer）。
请从 Microsoft Store 搜「应用安装程序 / App Installer」装一下，或直接装 Win11 / Win10 22H2。
装完重新双击本脚本。
"@
}
Ok "winget 可用"

# ---------- VS Build Tools（Rust 的链接器） ----------
$vswhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
$hasVC = $false
if (Test-Path $vswhere) {
    $vc = & $vswhere -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath 2>$null
    if ($vc) { $hasVC = $true; Ok "已装 C++ 生成工具：$($vc | Select-Object -First 1)" }
}
if (-not $hasVC) {
    Say "安装 VS Build Tools（C++ 桌面负载，约 3-5 GB，5-15 分钟）"
    Write-Host "  这一步最慢，窗口看着不动是正常的，别关。"
    & winget install --id Microsoft.VisualStudio.2022.BuildTools -e `
        --accept-package-agreements --accept-source-agreements --disable-interactivity `
        --override "--quiet --wait --norestart --nocache --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
    if ($LASTEXITCODE -ne 0) { Warn "winget 返回 $LASTEXITCODE，继续尝试（可能已经装过）" }
    if (Test-Path $vswhere) {
        $vc = & $vswhere -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath 2>$null
        if ($vc) { Ok "C++ 生成工具就绪" } else { Warn "没检测到 VC 工具集，编译到链接阶段可能失败" }
    }
}

# ---------- Rust ----------
$cargoExe = "$env:USERPROFILE\.cargo\bin\cargo.exe"
if (-not (Test-Path $cargoExe)) {
    Say "安装 Rust（约 1-2 分钟）"
    & winget install --id Rustlang.Rustup -e --accept-package-agreements --accept-source-agreements --disable-interactivity
    if ($LASTEXITCODE -ne 0) { Warn "winget 返回 $LASTEXITCODE" }
} else {
    Ok "Rust 已装：$cargoExe"
}

# 刷新 PATH（winget 装完当前会话看不到）
$env:Path = "$env:USERPROFILE\.cargo\bin;" +
            [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' +
            [Environment]::GetEnvironmentVariable('Path', 'User')

if (-not (Get-Command cargo -ErrorAction SilentlyContinue)) {
    Die "装完还是找不到 cargo。注销一次再双击本脚本，或手动装 https://rustup.rs"
}
Ok "cargo $((& cargo --version))"

# ---------- WebView2 ----------
$wv2 = Get-ItemProperty 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}' -ErrorAction SilentlyContinue
if (-not $wv2) {
    Say "安装 WebView2 运行时"
    & winget install --id Microsoft.EdgeWebView2Runtime -e --accept-package-agreements --accept-source-agreements --disable-interactivity
} else {
    Ok "WebView2 已在（$($wv2.pv)）"
}

# ---------- Tauri CLI ----------
if (-not (Get-Command cargo-tauri -ErrorAction SilentlyContinue)) {
    Say "安装 Tauri CLI（首次要编译，5-10 分钟）"
    & cargo install tauri-cli --version "^2" --locked
    if ($LASTEXITCODE -ne 0) { Die "cargo install tauri-cli 失败，把上面的报错发我" }
}
Ok "Tauri CLI 就绪"

# ---------- 编译 ----------
Say "开始编译 Milayer（首次 10-20 分钟，全程别关窗口）"
& cargo tauri build
if ($LASTEXITCODE -ne 0) { Die "编译失败。常见原因：VS Build Tools 没装全（缺「使用 C++ 的桌面开发」）、网络拉不到 crates.io" }

# ---------- 复制到桌面 ----------
Say "收尾：把产物放到桌面"
$desk = [Environment]::GetFolderPath('Desktop')
$dest = Join-Path $desk 'Milayer'
New-Item -ItemType Directory -Force -Path $dest | Out-Null

$exe = "$Root\src-tauri\target\release\milayer.exe"
if (Test-Path $exe) { Copy-Item $exe $dest -Force; Ok "milayer.exe（免安装，双击就跑）" }

Get-ChildItem "$Root\src-tauri\target\release\bundle\nsis\*.exe" -ErrorAction SilentlyContinue |
    ForEach-Object { Copy-Item $_.FullName $dest -Force; Ok "$($_.Name)（安装包）" }

Write-Host "`n目标目录：$dest" -ForegroundColor Green
Start-Process explorer.exe $dest
Read-Host "`n完成。按回车关闭"
