# Milayer Desktop

Milayer 的桌面 / 平板客户端：**Tauri 2 外壳 + 内置 Rust 后端 + 同一套前端**。
双击即用，不需要另起 Node、不需要浏览器、不需要公网。

[官网](https://milayer.kesug.com/) ·
[主仓库（前端与 Web 版）](https://github.com/YinXue427/YinXue-Milayer) ·
[后端接口](https://api.replow.org) ·
[QQ 后端仓库](https://github.com/YinXue427/qq-music-api-rs) ·
**[下载最新版](https://github.com/YinXue427/YinXue-Milayer-Desktop/releases/latest)**

![platform](https://img.shields.io/badge/platform-Windows%20%7C%20Linux%20%7C%20Android-4a7dff)
![tauri](https://img.shields.io/badge/Tauri-2.x-24c8db)
![rust](https://img.shields.io/badge/Rust-axum%200.8-b7410e)

![主界面](screenshots/desktop-home.jpg)

窗口没有系统标题栏，右上角那三颗是前端自绘的：静置只是一枚淡符号，鼠标扫过去才长成红黄绿灯。

---

## 下载

[**v2.79.0**](https://github.com/YinXue427/YinXue-Milayer-Desktop/releases/latest) — Windows x64

| 文件 | 大小 | 说明 |
|---|---|---|
| `Milayer_2.79.0_x64-setup.exe` | 2.4 MB | 安装包，装到当前用户，不需要管理员权限 |
| `Milayer-2.79.0-portable.exe` | 5.5 MB | 免安装，双击直接跑 |

需要 Windows 10 / 11 x64 和 WebView2 Runtime（Win11 自带，较新的 Win10 也已预装）。
Linux 的 `.deb` / `.AppImage` 和 Android 的 `.apk` 见[构建](#构建)，从源码出。

## 它是什么

主仓库那套前端（`ui/` 里一份完整副本）跑在 Tauri 的 WebView 里，
同时进程内起一个 `ncm-api-rs`（axum）服务监听 `127.0.0.1:17890`，同一进程里也带 QQ 音乐音源模块，设置页切换后按路由表转发。

```
┌──────────────────── Milayer.exe / .deb / .apk ────────────────────┐
│  Tauri WebView                                                    │
│    ui/   ← 与网页版同一份代码                                      │
│      js1/core.js: DEFAULT_API_BASE = http://127.0.0.1:17890        │
│                    │                                              │
│  Rust 主进程        ▼                                              │
│    backend/   ncm-api-rs (axum 0.8 + reqwest/rustls)              │
│               网易云 + QQ 双音源，处理 cookie / 加密 / 扫码登录      │
└───────────────────────────────────────────────────────────────────┘
```

**为什么内置后端**：网页版受同源策略和跨域限制，很多接口要绕；桌面版直接在本地起服务，
前端看到的是"同机 HTTP"，音频流、歌词、搜索全走本地，没有跨域问题，也不依赖第三方中转。

`backend/` 是从主仓库抽出的 `ncm-api-rs` crate，网易云模块覆盖 album / artist / comment /
discovery / dj / login / mv / playlist / record / search / simi / song / toplist / user；
QQ 音乐模块在 `backend/src/qq/`（签名、字段映射、三通道扫码登录、MQTT、QRC→TTML），
与独立仓库 [qq-music-api-rs](https://github.com/YinXue427/qq-music-api-rs) 保持同一份代码。

## 看一眼

**播放页**——三大按钮在这一页整组消失，右上角换成播放页自己的工具条（信息 / 队列 / 设置 / 全屏）。

![播放页](screenshots/desktop-player.jpg)

**全屏播放**——点封面或者点那个 `⛶`，窗口进真全屏（`set_fullscreen`），封面和歌词一起放大 16%，
圆角取消，顶栏和窗口键全部退场。

![全屏](screenshots/desktop-fullscreen.jpg)

**托盘右键菜单**——不是系统原生菜单，是一个 276×356 的透明无边框子窗口，
里面是磨砂卡片：正在播放的封面 / 歌名 / 三个控制键 / 波形进度，下面才是导航和退出。
失焦自动收起，弹出时按光标位置摆到鼠标左上方，并且收在屏幕内。

<img src="screenshots/desktop-tray.png" width="330" alt="托盘菜单">

**首次启动引导**——7 步全屏毛玻璃引导卡片：顶部是 7 段进度条，挑歌词动效（弹簧逐字 / 逐字平视 / 经典滚动）、
扫码登录网易云或 QQ 音乐、调主题色和背景模糊度，点完当场生效；后面四步高亮主页、播放页并介绍快捷键。
不想看可以随时「跳过」，走完会记住，之后在「我的 → 重看引导」能再看一次。

![引导](screenshots/guide.jpg)

## 桌面增强

这些能力只在桌面端出现，入口在「我的 → 更多 → 桌面增强」，设置页也能进。它们不是网页版能模拟的：

- **高保真音频链**：`<audio>` → 10 段参量均衡 → 预增益 → 软限幅，走 WebAudio 32-bit float。网易云 CDN 没有 CORS，音频先经本机 `127.0.0.1` 代理再进音频图，否则会被 WebView 静音。7 组预设、±15 dB、可保存。
- **任务栏歌词**：Windows 专属。透明、点击穿透、不可聚焦的小窗，按 `Shell_TrayWnd` / `TrayNotifyWnd` 的真实矩形贴在托盘左侧空白区；全屏游戏、演示模式、任务栏自动隐藏时自动收起。
- **本地音乐库**：选文件夹后走 `walkdir` + `lofty` 读标签、封面、码率、采样率、位深、声道，同名 `.lrc` 一起入库；SQLite 索引，扫描在独立线程，前端有进度。
- **离线缓存**：播放时后台落盘，Range 流式下载到 `.part` 再改名；2 GB 上限可调，LRU 淘汰，断网直接命中本地文件。
- **手机遥控**：同一 Wi-Fi 扫码打开网页遥控器，6 位口令 + WebSocket，700ms 推一次封面 / 歌词 / 进度 / 音量。
- **系统与启动**：单实例、开机自启、`Ctrl+Alt+P` 播放暂停、`Ctrl+Alt+←/→` 切歌、`Ctrl+Alt+L` 任务栏歌词。

![桌面增强](screenshots/desktop-enhancements.jpg)

**均衡器**——预设、10 段滑块、预增益、软限幅，曲线是真实 Biquad 频率响应叠加，不是装饰图。

![均衡器](screenshots/eq.jpg)

**任务栏歌词**——不占托盘图标的位置，暂停时均衡条停住，歌词换行有 450ms 的淡入上移。

![任务栏歌词](screenshots/taskbar-lyrics.png)

**手机遥控**——同一 Wi-Fi 下扫码打开，不需要装 App。进度条和桌面端同一条：4px 轨道，悬停或拖动时涨到 6px 才露出圆点；音量走的是电脑系统音量，不是播放器内部音量；右上角可以直接搜歌、看每日推荐，点一首电脑立刻换歌。

![手机遥控](screenshots/remote.jpg)

![手机遥控搜索与推荐](screenshots/remote-search.jpg)

## 目录

| 路径 | 说明 |
| --- | --- |
| `ui/` | 前端副本，来自主仓库，含桌面版补丁（见下） |
| `ui/css/desktop.css` | 桌面专属样式，不随主仓库同步 |
| `ui/js1/window-controls.js` | 三大按钮 + 拖窗 |
| `ui/js1/desktop-tray.js` | 托盘事件分发 + 播放状态上报 |
| `ui/tray-menu.html` | 托盘菜单窗口页面 |
| `backend/` | `ncm-api-rs`（网易云 + QQ），axum 0.8 服务，`Config::from_env()` 读环境变量 |
| `src-tauri/` | Tauri 壳。`main.rs` 先 `backend::spawn()` 再起窗口 |
| `src-tauri/gen/android/` | `tauri android init` 生成的 Gradle 工程，可直接用 Android Studio 打开 |
| `ci/build.yml` | 三平台 CI：Windows NSIS / Linux deb+AppImage / Android APK |

## 运行时目录（便携）

所有用户数据都放在可执行文件所在目录，不写 AppData：

```text
Milayer/
├── milayer.exe
├── themes/            # 主题 zip 包（放这里自动识别）
├── music/             # 下载的歌曲与同名歌词（.lrc / .ttml），音乐库 tab 自动读取
├── data/              # 用户数据：milayer.db、covers/、offline/、themes/ 解包缓存、active-theme.txt
└── cache/             # cache/audio-cache/ 音频缓存；cache/webview/ WebView2 配置（localStorage 设置与登录态）
```

由 `src-tauri/tauri.conf.json` 的 `appDirectoriesOverride` 统一重定向，
`app_data_dir → ./data`、`app_cache_dir → ./cache`、`app_local_data_dir → ./cache/webview`。

## 歌曲下载与音乐库

- **单曲 / 歌单批量下载**：搜索结果的下载按钮、播放页的下载按钮、歌单详情页右上角「下载全部」均可发起；弹窗展示歌曲元数据（标题 / 歌手 / 专辑 / 时长 / 封面），可选择音质（标准 / 较高 / 极高 / 无损 / Hi-Res），并按所选音质显示实时文件大小；歌单会逐首列出大小与合计。
- **多线程与元数据**：`src-tauri/src/download.rs` 并发请求本地后端 `/song/url/v1` 解析直链，流式下载到 exe 根目录 `music/`；并发数 1–24 可调、默认 4，通过 `download_batch` 的 `concurrency` 参数传入并在下载管理器设置里修改（`download_concurrency`，新任务生效）；随后用 `lofty` 写入标题、歌手、专辑艺人、专辑、序号并抓取封面嵌入；文件名格式 `歌手 - 歌名.ext`。
- **歌词**：固定与歌曲同名保存，可选 `TTML` / `LRC` / 不下载。弹窗打开时通过 `download_probe` 检查 QRC / YRC 逐字歌词，没有逐字时 TTML 置灰不可点并自动选 LRC；TTML 模式优先直接 TTML（QQ `/lyric/ttml`，后端内部 QRC 解密转 TTML），其次 QRC / YRC 转 TTML（网易云 `/lyric/new` 的 `yrc` 保留逐字 span 时间轴），混合歌单中无逐字歌曲回退 LRC；LRC 模式只取普通歌词；`/lyric/new` 混合 JSON 行会归一化为标准 LRC。
- **下载管理器**：下载浮条「管理」或音乐库「下载管理」通过 `open_app_window(page="downloads")` 打开独立的无边框 M3 窗口（`ui/downloads.html` + `ui/js1/downloads-window.js`，不是主界面里的弹窗，可单独移动 / 缩放 / 最小化）。下载中标签页显示当前任务总进度条和每首歌曲的排队 / 下载中 / 已完成 / 失败状态与逐首进度；已下载标签页列出 `music/` 中歌曲（封面、歌手、专辑、大小、编码），支持点击播放、打开 music 文件夹、删除（内联确认，先删除同名 `.lrc` / `.ttml` / 封面与索引记录并重扫；只允许删除 `music/` 内的文件，正在播放的歌曲会拒绝删除）。顶部齿轮展开并发下载设置，1–24 首滑杆，默认 4。
- **音乐库 tab**：侧边栏 / 顶栏新增「音乐库」，启动时自动扫描根目录 `music/`，也包含手动添加的文件夹；顶部 M3 分段切换「歌曲 / 歌手 / 专辑」，歌手与专辑以卡片分组，右侧播放按钮直接播放整组，点击卡片进入组内歌曲列表并可「播放全部」或返回；搜索同时过滤分组与歌曲；同名 `.lrc` / `.ttml` 歌词自动加载。
- 下载进度通过 `download://progress` 事件推送到右下角进度浮条和下载管理器；完成后自动重扫 `music/` 并刷新音乐库与已下载列表。
- **相关命令**：`download_music_tracks` 返回 `music/` 中歌曲（含 `size`），`download_delete_track` 删除下载歌曲及歌词并重扫；`Track` 新增 `size` 字段。

## 构建

```bash
npm install          # 只装 @tauri-apps/cli
npm run dev          # 开发模式
npm run build        # 出当前平台安装包
```

**Windows（空机器也能跑）**：双击 `build-windows.bat`。

`scripts/build.ps1` 会自己提权，用 winget 依次装 Rust、VS Build Tools（C++ 桌面负载，3–5 GB）、
WebView2 运行时，然后 `cargo install tauri-cli` → `cargo tauri build`，最后把
`milayer.exe`（免安装）和 `Milayer_2.79.0_x64-setup.exe`（安装包）复制到桌面 `Milayer\` 并打开。
**不需要 Node、不需要预装任何东西**，全程 25–40 分钟，中途别关窗口。

如果机器已经配好 Rust + MSVC，别跑这个脚本（它会重新 `cargo install tauri-cli`，白等几分钟），直接：

```powershell
.\node_modules\.bin\tauri.cmd build --bundles nsis
```

**Linux**：

```bash
sudo apt install libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf
npm run build        # → src-tauri/target/release/bundle/{deb,appimage}
```

**Android（平板）**：

```bash
export ANDROID_HOME=$HOME/Android/Sdk
export NDK_HOME=$ANDROID_HOME/ndk/27.0.12077973
npm run android      # = tauri android build --apk --target aarch64
```

`compileSdk = 37` / `minSdk = 24` / `ndkVersion = 27.0.12077973`。
平板横屏视口宽度 ≥ 1000px 时，前端 `@media` 自动切侧边栏布局，与桌面一致；
竖屏退化成窄栏 + 底部 mini 条。旋转不重建 Activity（`configChanges` 含
`screenSize|smallestScreenSize|screenLayout`）。

## 桌面端做了什么

| 能力 | 做法 |
| --- | --- |
| 无边框窗口 | `decorations: false` + `transparent: true` + `shadow: true`。`html.tauri body` 用 `clip-path: inset(0 round 22px)` 裁出 22px 圆角，圆角外是真透明，露出桌面 |
| 三大按钮（─ □ ✕） | 自绘 `.wc-btn`，`position: fixed` 停在右上。点击走 `getCurrentWindow().minimize() / toggleMaximize() / close()`，都要在 `capabilities/default.json` 里显式授权 |
| 拖窗 | 顶部 6px 的 `.drag-strip` 加 `data-tauri-drag-region`；导航栏和播放页顶栏也补了这个属性，空白处都能拖 |
| 任务栏后台 | 托盘图标常驻；点窗口 ✕ 是 `prevent_close` + `hide()`，进程留在托盘继续放歌 |
| 托盘左键 | 显示 / 隐藏主窗口 |
| 托盘右键 | 弹出自绘菜单窗口（见上），6 个菜单项 + 播放控制 |
| 封面全屏 | 播放页封面可点，走 `set_window_fullscreen` 命令（不依赖 Fullscreen API 的用户手势），所以托盘也能直接全屏 |
| 菜单横排让位 | 有窗口键时导航栏 `padding-right: 134px`；进播放页 / 全屏 / 队列抽屉打开时，这组键整组 `display: none` |

**ACL 是这里最容易踩的坑**：`tauri.conf.json` 打开 `decorations: false` 之后，最小化、最大化、
关闭、拖窗全部变成 IPC 调用，而 Tauri 2 的 `core:window:default` **只包含读类权限**
（`is-maximized`、`inner-size`、`scale-factor` 这些），不含写操作。少了这四条，按钮点下去会被 ACL 静默拒绝，
`data-tauri-drag-region` 也拖不动：

```json
"permissions": [
  "core:default",
  "core:window:allow-minimize",
  "core:window:allow-toggle-maximize",
  "core:window:allow-close",
  "core:window:allow-start-dragging"
]
```

### Rust 侧的四个命令

| 命令 | 作用 |
| --- | --- |
| `tray_click(id)` | 托盘菜单点了哪一项，`emit("milayer://tray", id)` 转给主窗口前端 |
| `sync_player_state(snap)` | 主窗口每 700ms 上报一次播放快照，写进 `PlayerCache` |
| `get_player_state()` | 菜单窗口弹出时读快照，画封面 / 歌名 / 波形进度 |
| `set_window_fullscreen(on)` | 真全屏开关 |

托盘菜单窗口是**预创建并隐藏**的（`visible(false)` + `closable(false)` + `skip_taskbar` + `always_on_top`），
用的时候只 `show()` + `set_position()`，不重复建窗口；`WindowEvent::Focused(false)` 时自动 hide。

## 安装器外观

`tauri.conf.json` 的 `bundle.windows.nsis` 现在挂了四样东西，安装程序不再是那个灰扑扑的默认向导：

| 配置 | 文件 | 作用 |
| --- | --- | --- |
| `template` | `nsis/installer.nsi` | 抄的 Tauri 2.13 模板，只改了欢迎页和完成页文案 |
| `installerHooks` | `nsis/hooks.nsh` | 把 `welcome.bmp` 的绝对路径传进模板 |
| `headerImage` | `nsis/header.bmp` | 150×57，目录页、进度页顶部的白底横幅 |
| `sidebarImage` | `nsis/sidebar.bmp` | 164×314，完成页左侧那块深色标识 |

欢迎页不用 MUI 的标准页了，改成一张 498×314 的整页图——左边 164 px 深色标识区，右边标题、副标题、
界面截图和「约 28 MB · 只装给当前用户」那行小字。用 `nsDialogs` 把图铺满页面区，底部「取消 / 下一步」
还是 MUI 给的系统按钮，所以手感跟普通安装器一致。

图都是脚本画的，改文案或版本号之后重跑一次：

```bash
python3 tools/make-installer-art.py
```

两个坑：

1. **`File` 的源路径不能写 `${__FILEDIR__}`**。Tauri 会把模板渲染到 `target/release/nsis/x64/installer.nsi`
   再编译，那时候 `__FILEDIR__` 指的是 target 目录，`welcome.bmp` 根本不在那儿，编译会报找不到文件。
   所以绕一层：`installerHooks` 指向的 `hooks.nsh` 是被**原地** `!include` 的，它里面的 `${__FILEDIR__}`
   才是 `src-tauri/nsis/`，在那里 `!define WELCOME_IMAGE`，模板再 `File "${WELCOME_IMAGE}"`。
2. **页面区按 96 DPI 算 498×314 px**。系统缩放 125% 时页面会大一圈，图只占左上部分，右下留白。
   要跟缩放得在 `WelcomePageCreate` 里 `GetClientRect` 拿真实像素再 `SetWindowPos` 重排，目前没做——
   白底图配白页面，留白不仔细看也看不出来。

## 四个必须记住的补丁

`ui/` 从主仓库同步，每次覆盖后必须重做这几处，否则桌面版会去请求公网地址、或者窗口键消失：

1. `ui/js1/core.js`
   ```js
   var DEFAULT_API_BASE = 'http://127.0.0.1:17890';
   ```
2. `ui/js1/api.js` —— 内置后端靠 query 传 cookie，去掉"新版走鉴权头"的分支：
   ```js
   if (userCookie) {
     finalUrl += `${sep}cookie=${encodeURIComponent(userCookie)}`;
   }
   ```
3. `ui/index.html` —— 补回 `<link rel="stylesheet" href="css/desktop.css?v=1">`
4. `ui/index.html` —— 补回 `<script src="js1/window-controls.js?v=3"></script>`

同步前端用脚本，别手动 rsync：

```bash
scripts/sync-ui.sh /path/to/github-milayer
```

它会 `rsync --delete` 覆盖 `ui/`、重做上面四处补丁，并用 `--exclude` 保护四个桌面专属文件
（`js1/desktop-tray.js`、`js1/window-controls.js`、`css/desktop.css`、`tray-menu.html`）——
**没有这四个 exclude，一次同步就会把它们连同样式全删掉。**

## Android 明文流量

内置后端是 `http://127.0.0.1:17890`，Android 9+ 默认禁明文。
`gen/android/app/src/main/res/xml/network_security_config.xml` 只对 `127.0.0.1` 与
`localhost` 放开 cleartext，其余域名仍强制 TLS。

## CI

`ci/build.yml` 是三平台构建流水线（Windows NSIS、Linux deb+AppImage、Android arm64 APK），
产物统一 upload-artifact。它没放在 `.github/workflows/`，是因为本仓库首次推送用的
token 只有 `repo` scope、缺 `workflow`，被 GitHub 拒了。用你自己的凭据放过去即可：

```bash
mkdir -p .github/workflows && cp ci/build.yml .github/workflows/build.yml
git add .github/workflows/build.yml && git commit -m "ci: enable" && git push
```

推上去后在 Actions 页点 **Run workflow**，三个平台的包会一起出来。

## 签名

仓库不含 keystore。CI 出的是 **debug APK**（Android 自带 debug key 签名，可直接安装）。
要正式包，本地放 `keystore.properties` 并让 `app/build.gradle.kts` 读，或用
`--release` 配 `signingConfigs`。Windows / Linux 包默认不签名。

Windows 打包用 `@tauri-apps/cli` 自带的 NSIS（`--bundles nsis`），会自己下 NSIS 3.13 和
`nsis_tauri_utils`，不需要单独装 NSIS；没走 MSI/WiX 是因为要多一套工具链、体积也更大。

## 与主仓库的关系

- 前端改动只在[主仓库](https://github.com/YinXue427/YinXue-Milayer)做，改完 `rsync` 到 `ui/`，重做上面几处补丁。
- 本仓库只管"壳 + 内置后端 + 打包 + 桌面专属的那三个文件"。
- Web 版由主仓库的 Vercel 部署提供，后端地址 [api.replow.org](https://api.replow.org)。

## License

MIT
