# Milayer Desktop

Milayer 的桌面 / 平板客户端：**Tauri 2 外壳 + 内置 Rust 后端 + 同一套前端**。
双击即用，不需要另起 Node、不需要浏览器、不需要公网。

[主仓库（前端与 Web 版）](https://github.com/YinXue427/YinXue-Milayer) ·
[后端接口](https://api.replow.org)

![platform](https://img.shields.io/badge/platform-Windows%20%7C%20Linux%20%7C%20Android-4a7dff)
![tauri](https://img.shields.io/badge/Tauri-2.x-24c8db)
![rust](https://img.shields.io/badge/Rust-axum%200.8-b7410e)

---

## 它是什么

主仓库那套前端（`ui/` 里一份完整副本）跑在 Tauri 的 WebView 里，
同时进程内起一个 `ncm-api-rs`（axum）服务监听 `127.0.0.1:17890`。

```
┌──────────────────── Milayer.exe / .deb / .apk ────────────────────┐
│  Tauri WebView                                                    │
│    ui/   ← 与网页版同一份代码                                      │
│      js1/core.js: DEFAULT_API_BASE = http://127.0.0.1:17890        │
│                    │                                              │
│  Rust 主进程        ▼                                              │
│    backend/   ncm-api-rs (axum 0.8 + reqwest/rustls)              │
│               转发网易云接口，处理 cookie / 加密 / 解密              │
└───────────────────────────────────────────────────────────────────┘
```

**为什么内置后端**：网页版受同源策略和跨域限制，很多接口要绕；桌面版直接在本地起服务，
前端看到的是"同机 HTTP"，音频流、歌词、搜索全走本地，没有跨域问题，也不依赖第三方中转。

`backend/` 是从主仓库抽出的 `ncm-api-rs` crate，模块覆盖 album / artist / comment /
discovery / dj / login / mv / playlist / record / search / simi / song / toplist / user。

## 目录

| 路径 | 说明 |
| --- | --- |
| `ui/` | 前端副本，来自主仓库，含桌面版两处补丁（见下） |
| `backend/` | `ncm-api-rs`，axum 0.8 服务，`Config::from_env()` 读环境变量 |
| `src-tauri/` | Tauri 壳。`main.rs` 先 `backend::spawn()` 再起窗口 |
| `src-tauri/gen/android/` | `tauri android init` 生成的 Gradle 工程，可直接用 Android Studio 打开 |
| `ci/build.yml` | 三平台 CI：Windows NSIS / Linux deb+AppImage / Android APK |

## 构建

```bash
npm install          # 只装 @tauri-apps/cli
npm run dev          # 开发模式
npm run build        # 出当前平台安装包
```

**Windows**：WebView2（Win11 自带）、Rust stable、VS Build Tools（C++ 桌面负载）。
装完直接双击 **`build-windows.bat`**，它会依次跑 `npm install` → `npx tauri build` 并打开产物目录；
产物是 `bundle\nsis\Milayer_2.79.0_x64-setup.exe`（安装包）和 `target\release\milayer.exe`（免安装）。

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

## 两个必须记住的补丁

`ui/` 从主仓库同步，每次覆盖后必须重做这两处，否则桌面版会去请求公网地址：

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

## 与主仓库的关系

- 前端改动只在[主仓库](https://github.com/YinXue427/YinXue-Milayer)做，改完 `rsync` 到 `ui/`，重做上面两处补丁。
- 本仓库只管"壳 + 内置后端 + 打包"。
- Web 版由主仓库的 Vercel 部署提供，后端地址 [api.replow.org](https://api.replow.org)。

## License

MIT
