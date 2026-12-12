# AMLL 歌词动效接入说明

本次改动让歌词支持两种渲染引擎，可在「设置 → 歌词」里随时切换。

## 一、两种模式

**Apple Music 歌词动效（AMLL）** —— 默认开启

- 渲染器：`@applemusic-like-lyrics/core` 0.7.2 的 `LyricPlayer`
- 效果：逐字擦除、弹性滚动（过冲回弹）、上下行模糊 + 缩放 + 淡化
- 歌词来源：优先 **Apple Music 格式（TTML）**，拿不到时用项目自己的 LRC / YRC
- 不显示左侧竖线

**原版歌词效果（classic）** —— 关闭开关即回到

- 渲染器：项目原有的 `lyrics-sync.js`，行为与改动前完全一致
- 保留左侧竖线

## 二、歌词来源（三层）

按当前歌曲的网易云 ID 依次尝试：

**第 1 层 · Apple Music TTML（真逐词）**

```
https://amll-ttml-db.stevexmh.net/ncm/{网易云歌曲ID}
```

- 社区维护的 Apple Music 歌词库（[amll-ttml-db](https://github.com/amll-dev/amll-ttml-db)），返回 TTML
- 命中后在内存缓存（最多 60 首）
- **覆盖率有限**：抽测热门歌约 3/8 命中，没有收录的歌返回 404。库是全社区提交的，新歌/冷门歌经常没有

**第 2 层 · 本地 YRC（真逐字，如果 API 给的是逐字格式）**

- 项目 `lyrics-parser.js` 的 `parseYRC()` 能解析 `[起始,时长](起始,时长,0)字` 这种真 YRC
- 但注意：网易云现在的 `/lyric/new` 接口，`yrc` 字段返回的多是 `{"t":毫秒,"c":[{"tx":"字"}]}` 这种**只有行时间、没有字符时间**的 JSON，并非真逐字；遇到这种会自动退回第 3 层

**第 3 层 · 本地 LRC → 伪逐字（100% 兜底）**

- 一行只有开始时间时，按字符把行时长均分：中文逐字、英文整词、标点并入前一个字
- 例如「童年的荡秋千」在 2.4 秒内 → 每字 0.4 秒依次点亮
- 视觉效果与真逐字的擦除一致，只是节奏是均分的，不跟真实咬字
- 这样**任何歌都有逐字擦除**，不会出现"一整行同时变亮"

**时间轴对齐**

TTML 来自 Apple Music 版本，前奏常与网易云音源差几秒。取到 TTML 后会用本地歌词的第一句做锚点，整体平移校正（差值 200ms~5s 之间才应用，超出认为是不同版本不动）。

> 自查：打开页面后看 `<html>` 上的属性
> - `data-lyric-src` = `ttml` / `local`（这轮用的哪一层）
> - `data-lyric-ttml` = `ok` / `fail:xxx`（TTML 请求结果，失败时带原因）
> - `data-lyric-align` = 平移了多少毫秒（没有则不显示）

## 三、改了哪些文件

| 文件 | 说明 |
|---|---|
| `js1/amll.js` | **新增**。AMLL core + TTML 解析器打包（IIFE，全局 `AMLLCore`） |
| `js1/lyrics-engine.js` | **新增**。引擎切换、TTML 拉取、AMLL 渲染与每帧驱动 |
| `css/amll.css` | **新增**。AMLL 官方样式 + 本项目适配（左对齐、无竖线、跟随字号行距） |
| `js1/settings.js` | 读取 / 保存 `lyricEngine` 开关，切换时重建歌词 |
| `index.html` | 引入上面两个 CSS/JS；设置面板新增「Apple Music 歌词动效」开关 |
| `js1/lyrics-sync.js` | **未改动**，原版逻辑完整保留 |

## 四、可调参数

`js1/lyrics-engine.js` 里：

```js
player.setAlignPosition(0.44);   // 当前行在可视区的位置（0 顶 / 1 底）
player.setEnableBlur(true);      // 远处行模糊
player.setEnableScale(true);     // 远处行缩小
player.setHidePassedLines(false);// true = 唱过的行彻底隐藏
player.setWordFadeWidth(0.5);    // 逐字擦除的过渡宽度
player.setOverscanPx(480);       // 视口外预渲染范围
```

`css/amll.css` 里：

```css
.amll-in-yxm.dom { line-height: calc(var(--lyric-spacing, 1.5) * 0.92); }  /* 行距映射 */
```

## 五、许可

AMLL 采用 **AGPL-3.0**。如果这个站是公开部署的，按协议需要公开修改后的源码；只自己用可忽略。

## 六、已修的问题

| 现象 | 原因 | 处理 |
|---|---|---|
| 自动播放时歌词整行一起亮，只有拖进度条才闪一下逐字 | AMLL 的逐字是 Web Animations 动画，必须调用 `resume()` 才会推进；此前只推进度、没同步播放状态，动画一直停在 `paused` | 每帧比对 `audio.paused`，变化时调 `player.resume()` / `player.pause()` |
| 逐字能擦但看不出「唱过/没唱」的差别 | AMLL 默认 `--dark-mask-alpha: .4`，纯白字配深色背景对比太弱 | 覆写为 `.18`，未唱部分明显变暗 |
| 拖进度条时歌词从旧位置「弹」过去 | 没告诉 AMLL 这次是跳转 | 检测时间突变（>0.4s）传 `isSeek=true` |
| 切回原版后停在全暗的间奏状态 | `renderLyrics` 内部 rAF 会把刚点亮的状态刷掉 | 切换后强制重置行号并多次幂等同步 |
| 窄屏长句顶到右边缘 | 字号固定 | 窄屏字号改为 `min(字号, 7.2vw)` |

## 七、对唱

对唱行靠右显示，主唱行靠左，这是 AMLL 的原生行为。

- **TTML 来源**：靠 `ttm:agent` 区分（`v1` / `v2`），解析后自动带 `isDuet`
- **本地 LRC 来源**：网易云歌词里的「男 :」「女 :」「合 :」标记行会用来还原对唱，
  标记行本身不显示，女声句子判定为对唱

> 之前为了「歌词左对齐」，把所有行（包括对唱行）都强制 `text-align: left`，
> 结果把对唱效果整个压平了。现在只对主唱行左对齐，对唱行保持靠右。

## 八、歌词外观参数（两套隔离）

设置 → 歌词，顶部有两个 tab：**AMLL 动效** / **原版滚动**。切到哪个就只编辑哪套参数，
两套存在不同的 localStorage key（`yin_lyric_opt_amll` / `yin_lyric_opt_classic`），互不覆盖。

| 参数 | AMLL | 原版 |
|---|---|---|
| 字号 | ✅ `--la-size` | ✅ `--lc-size` |
| 行距 | ✅ `--la-gap`（倍率，基准 line-height 1.38） | ✅ `--lc-gap` |
| 当前行放大 | ✅ `setEnableScale` 开关 | ✅ `--lc-scale` 1.00–1.50 |
| 隐藏已唱过的行 | ✅ 整行淡出 | ✅ 关闭后保留 0.28 透明度 |
| 弹簧过渡 | ✅ `setEnableSpring` | — |
| 远处行模糊 | ✅ `setEnableBlur` | — |
| 逐字淡入宽度 | ✅ `setWordFadeWidth` | — |
| 显示翻译 | ✅ | ✅ |
| 显示音译 | ✅ | —（LRC 的罗马音无处可放） |
| 居中显示 | ✅（默认左对齐） | —（项目固定左对齐） |

### 翻译 / 音译

- **文本来历**：`/lyric/new` 的 `tlyric`（翻译）与 `romalrc`（罗马音），按 ±0.7s 对齐到主歌词行
- **TTML 来源**：同一 `<p>` 内 `<span ttm:role="x-translation">` / `x-roman`，解析后落在 `translatedLyric` / `romanLyric`
- **显示位置**：主行下方第一行翻译（较小、半透明），第二行音译；AMLL 里对应 `[data-amll-role="translation"]` / `romanization`

### 实现位置

- `js1/lyric-options.js` — 参数定义、存储、应用、设置面板绑定
- `js1/lyrics-engine.js` — `collect()` 标记已唱行（`data-past`）、`fromYxm()` 带翻译
- `js1/lyrics-parser.js` — `parseLrcMap()` / `attachTrans()`
- `css/main.css` / `css/amll.css` — `--lc-*` / `--la-*` 变量与开关类

## 九、已修的第二批问题（对唱 / 间奏 / 副行逐字）

| 现象 | 根因 | 修法 |
|---|---|---|
| 对唱行文字跑到左边 | `css/amll.css` 里的「左对齐」通配规则 `.amll-in-yxm [class*="lyricLine"]:not([class*="lyricDuetLine"]) [class*="lyricMainLine"]` 会命中对唱行的 **wrapper**（`FmKaba_lyricLineWrapper` 同样含 `lyricLine`，且不含 `lyricDuetLine`），把内部主行强制 `text-align:left` | 删掉这条通配规则（AMLL 原生就是左对齐），对唱行单独 `text-align:right !important` + `padding-right:1.2em` 防溢出 |
| 前奏/间奏两个动画叠在一起 | AMLL 自带 `interludeDots` 三点动画，经典模式的 `breathAnim` 呼吸点也在同一位置显示 | `html[data-lyric-engine="amll"] .breath-anim{display:none}`，切回经典自动恢复 |
| 翻译 / 音译没有逐字效果 | AMLL 的 `translatedLyric` 是整行字符串，`lyricSubLine` 没有逐字时间 | `advanceSubMask()` 按主行 word 时间轴算字符进度，写进 `--sub-p`；CSS 用 `linear-gradient + background-clip:text` 把副行擦出来 |

副行遮罩的实现细节：

- 每帧只处理当前行（先按 `startTime/endTime` 命中，零 DOM 查询；落在行间空隙才回退到 `FmKaba_active`）
- 进度按**字符数**加权，不是按时间线性，中英混排也不会跑偏
- 已唱 `rgba(255,255,255,.78)` / 未唱 `rgba(255,255,255,.10)`，对比度比原来直接 `opacity:.34` 明显

## 十、第三批调整（整行动画 / 留白 / 间奏位置 / 交互）

| 调整 | 做法 |
|---|---|
| 取消伪逐字 | `fromYxm()` 对没有字符时间的行不再按字数均分，直接整行一个 word（`words.length===1`），AMLL 整行一起亮 |
| 翻译/音译不逐字 | 撤掉 `--sub-p` 遮罩，副行恢复整行静态：未激活 `opacity .46`，激活 `.72` |
| 对唱右侧留白 | `padding-right: 3.2em`（约 100px），不再贴右边缘 |
| 间奏三点偏移 | AMLL 默认 `left:0`，比歌词文字靠左 10px；改为 `left:10px`，实测与主行文字起点完全对齐（700px） |
| 字体加粗 | AMLL 主行 `font-weight:600`；原版 `.lyric-line` 500 → 600 |
| 3D 倾斜默认关 | `Store.get('toggle3D', false)`，新用户默认不倾斜；老用户已存的设置保留 |
| 设置/关于里点迷你播放器 | `setView('player')` 里调用 `closeMySubView()`，进入播放页时收起子页面 |

> 整行判断：`collect()` 用最近距离匹配（<1200ms）给行打 `data-flat="1"`。
> AMLL 内部会把行时间微调（实测差 600ms），不能用固定小阈值。

## 十一、重置播放器 / 新手引导

### 重置

设置 → 最底部「危险区域 → 重置播放器」，二次确认后执行：

1. `audio.pause()` 并清空 `src`
2. 删除 `localStorage` 里全部 `yin_` 前缀的键（设置、登录态、歌单、收藏、歌词参数都在这）
3. `sessionStorage.clear()`
4. `location.replace(pathname)` 重载

因为 `yin_onboarded` 也被清掉，重载后新手引导会重新播放，等于回到第一次打开的状态。

### 新手引导

`js1/onboarding.js`，四步：欢迎 → 找歌（高亮侧边栏「搜索」）→ 歌词动效（高亮歌词区）→ 设置（高亮设置入口）。

- 首次进入：`Store.get('onboarded', false)` 为空时延迟 900ms 自动弹出
- 跳过 / 走完都会写入 `yin_onboarded = true`
- 设置里「重新观看新手引导」可随时重播（会先关掉设置子页面）
- 高亮用单个元素的 `box-shadow: 0 0 0 9999px rgba(0,0,0,.74)` 挖洞，卡片贴着目标放：目标在左侧（侧边栏）就放右边，否则放下方，空间不够就翻到上方或贴底
- 支持 `Esc` 关闭、`→` / `Enter` 下一步

## 十二、TTML 源与回退链（v9）

### 取词顺序

```
TTML 主源  →  TTML 备源  →  网易云 yrc  →  网易云 lrc  →  经典模式
```

| 顺序 | 地址 | 说明 |
|---|---|---|
| 1 | `https://amll-ttml-db.gbclstudio.cn/ncm-lyrics/{id}.ttml` | GBCLStudio 镜像，带 `.ttml` 后缀；CORS 回显 Origin，浏览器可直接 fetch |
| 2 | `https://amll-ttml-db.stevexmh.net/ncm/{id}` | 原库，CORS `*`；同一份数据，主源挂了兜底 |

每源单独 6s 超时，失败立刻换下一个，不会长时间卡在转圈。

> 实测：两库是同一份数据，404 也同步。gbcl 的 404 有 CORS 头，能看到 `HTTP 404`；
> stevexmh 的 404 **不回 CORS 头**，浏览器侧只会得到 `Failed to fetch`，两者都按失败处理即可。

### 库里没有 TTML 时

先看这首歌的 `song.lyrics`：`loadNeteaseLyric()` 本来优先取 yrc（字级时间），已经加载过就直接用；
没加载过（或之前失败过）会强制重取一次，再不行才退 lrc，最后交给经典滚动模式。

`<html data-lyric-src>` 会记录当前实际用的是哪一路：`ttml` / `yrc` / `lrc` / `none`。
`<html data-lyric-ttml-src>` 记录 TTML 命中的源（`gbcl` / `stevexmh`）。

### AMLL 特色字段的适配

| 字段 | 来源 | 处理 |
|---|---|---|
| `isDuet` 对唱 | TTML `ttm:agent="v1/v2"` | 对唱行右对齐；留白加在 **wrapper** 上（`padding-right:4.6em`），因为 `lyricLine` 是 `min-width:100%`，只给行本身加 padding 会让盒子溢出容器，等于没留白 |
| `isBG` 背景和声 | TTML `ttm:role="x-bg"` | 原生 .7 倍字号 + 0.4 透明度看不清，提到 0.58 / 激活 0.66 |
| 翻译 | TTML `x-translation` | 整行静态，不逐字 |
| 音译 | TTML `x-roman` | 整行静态，不逐字 |
| 逐字 | TTML `<span begin/end>` | AMLL 原生遮罩擦除 |

**互补**：TTML 里没有翻译、但网易云 lrc 有 `tlyric` / `romalrc` 时，`fillSubFromLocal()`
按时间就近（±900ms）把 `tr` / `ro` 补到 AMLL 行上。TTML 自带翻译时整段跳过，不做覆盖。

### 调试

```js
LyricEngine.lastTtml   // {source, lines, duet, bg, trans, roman}
```

一眼能看出是"源里没有"还是"解析丢了"。

## 十三、第三批细节修正（v11）

| 问题 | 原因 | 处理 |
|---|---|---|
| 歌词整体偏右 | `.amll-host` 固定 `inset:0 0 0 40px`，在 `.p-right` 的 40px 内边距之外再叠 40px，文字起点被推到 572px | host 左边距 40 → 12（窄屏 20 → 6），`.p-right` 内边距 40 → 24；文字起点回到 ~552px |
| 行宽偏窄、长句莫名换行 | AMLL 内置 `--amll-lp-line-width-aspect: .8` 写在 `.amll-lyric-player.dom`（权重 0,2,0），盖掉了项目里 `.amll-in-yxm`（0,1,0）的覆盖 | 用同权重规则覆盖成 1 |
| 引导第 3 步高亮一片空白 | `.p-right` 在首页是 `display:block` 但祖先视图隐藏，旧的可见性判断只看自身，误判为可见 | 改用 `checkVisibility({checkOpacity, checkVisibilityCSS})` 沿祖先链判断；第 3 步目标追加 `.card` / `.rank-card` 兜底，文案在非播放页自动切成「先点一首歌」 |
| 设置页「其他 / 危险区域」两块大按钮很突兀 | 全宽实心按钮 + 红色描边，和上方行式设置项（标签 + 小按钮）风格断裂 | 合并成一个「其他」分组：两行式条目（新手引导 / 重置播放器），中间细分隔线，重置按钮改成小号红字 ghost |

## 十四、v12：设置页层级修复

v11 交付的包有一处硬伤：`index.html` 里 `.sidebar-scroll` 的闭合 `</div>` 在编辑中被吃掉了一个，
「其他」分组因此落到滚动容器外面、挂在 `.settings-sidebar` 里，在 1045×656 这种矮屏上直接被推到面板底部、
压在「自定义 API 地址」下方，中间的输入框、外观、色板、歌词参数全被挤出可视区。

**修复**：把闭合标签移回「其他」分组之后，层级恢复为

```
.settings-layout
├─ .settings-sidebar
│  └─ .sidebar-scroll
│     ├─ 音质
│     ├─ 网络 / 接口
│     ├─ 外观
│     ├─ 歌词（AMLL / 原版两套参数）
│     └─ 其他（新手引导 / 重置播放器）
└─ .settings-preview
```

实测 `.sidebar-scroll` 子元素 15 个、「其他」y≈1634，随滚动正常出现；预览区高亮行正常。

另外 v12 的包去掉了 `beta/` 旧目录（1.1M 的陈年备份），体积从 644K 降到 275K。

**教训**：改这种嵌套很深的 HTML，别用字符串替换拼 `</div>`；改完必须用浏览器数一遍
`.sidebar-scroll` 的 children，而不是只看源码缩进。

## 十五、v13：歌词左右留白归位

v12 的歌词块在右栏里是**歪的**，实测（1045×656，右栏 523→1045）：

| | 改前 | 改后 |
|---|---|---|
| 首字左边距 | 21px | 52px |
| 最长行右边距 | 83px | 52px |
| 对唱行右边距 | 141px | 90px |

左边贴分界线、右边空一大片，整块看着就是"被推到了左边/右边"。

改法：
- `.amll-host` 左内边距 12 → 43px（`--amll-host-pad` 变量，方便后面调），窄屏 20px
- 对唱 wrapper `padding-right` 4.6em → 3em（原先 147px 是为了不让对唱行贴屏幕边，但普通行左移之后 147 明显过宽，和左栏 52 失衡）

现在普通行左右各 52px 完全对称，对唱行右侧 90px（比普通行多一档，保留"右声道呼吸感"）。

## 十六、v14：找到"没对齐"的真正原因——暗层错位

放大实拍图逐像素扫每行最左亮点，发现相差 8~9px，且不随模糊程度变化。真正原因不在 padding：

AMLL 每行有**两份文字**：
- `lyricMainLineBright` —— 当前行显示它（opacity 1），`position:static`，负 margin -.35em
- `lyricMainLineDim` —— 其它行显示它（opacity .2），`position:absolute`，库里写死 `margin:0`

两份的负 margin 不一致，导致**灰字层比白字层整体左偏 12px**。你看到的"每一行都对不齐"，其实是"灰字全部往左挪了一截，只有当前那行白字在原位"。

修复：

```css
.amll-in-yxm [class*="lyricMainLineDim"] { margin-left: 0 !important; margin-right: 0 !important; }
```

实测两层 glyph 左边缘都落到 575px（当前行 576px，差 1px 是 scale .97 的余量）。

顺带两处：
- 关掉 wrapper 上的 `filter: blur()`（AMLL 用 inline style 写 5px，模糊会让字形向外扩散 4~5px，边缘再糊出偏移）；景深改用库自带的 opacity 渐变，和 Apple Music 桌面版一致
- 库内 blur 上限 5 → 1.6（`js1/amll.js`），作为兜底

像素复验：整屏所有行左边缘统一在 579（2x 图），不再抖动。

## 十七、v15：模糊效果恢复原样

v14 为了排查对齐把整行的 `blur()` 关掉了，观感变化太大，改回：

- 去掉 `filter: none !important` 覆盖
- `js1/amll.js` 里 blur 上限恢复 5px（原值）
- **只保留 Dim 层的 `margin-left: 0` 修复**

也就是说：真正让各行错位的 12px 硬偏移已经修掉了，模糊照旧。模糊本身会让字形边缘向外糊 2~5px，这是滤镜的物理特性，字心位置仍在同一条 575px 基线上。

## 十八、v16：行距忽大忽小（Dim 层的垂直偏移）

v15 只清了 Dim 层的左右 margin，上下还留着 `-.35em`（11.2px）。Dim 是 `position:absolute`，
这 11.2px 直接把它顶到 Bright 层上方，于是**每一个灰色行都比白字行高出一截**，
整屏看就是"行距忽宽忽窄、隔几行空一块"。

改成一个 `margin: 0 !important`（四向清零）后实测：同一句话的 Bright / Dim 两层的字形坐标完全重合（575/168）。

全曲行距复测：恒定 70px，只有「四季日月的更迭 都只在你 一念之间」这一句因为太长自动折成两行（块高 113），属于正常排版。

## 十九、v17：动效自查（6 处）

用浏览器逐帧量出来的，不是凭感觉：

| # | 现象 | 实测 | 改动 |
|---|---|---|---|
| 1 | 行距过松 | 32px 字号，每行占 **70px**，其中 25.6px 是 wrapper 上下各 .4em 的透明 padding，六行歌词铺满整屏 | padding-y .4em → **.18em**，行距 70 → **56px** |
| 2 | 当前行没唱到的部分几乎看不见 | `--dark-mask-alpha: .18`，后半句只有 18% 亮度 | → **.44**，接近 Apple Music 的未唱段 |
| 3 | 非当前行整屏糊成一片 | Dim 层固定 `opacity .2`，且不随距离衰减 | → **.34**（当前行 dim 仍为 0，靠 `.FmKaba_active` 排除） |
| 4 | 有翻译/没翻译的行高不一致 | 空 `lyricSubLine` 虽 `display:none`，但 flex `gap` 按子项数算，白占 10px | 空 sub 强制隐藏 + gap .3em → **.42em** |
| 5 | 翻译行太暗 | opacity .46 | → **.56** |
| 6 | 当前行放大 1.03 向右长，句尾半个字被 `contain:paint` 裁掉 | `.FmKaba_lyricLine` 无右侧缓冲 | padding-right **.12em** |

对唱/对齐未受影响：普通行左 52、对唱右 90、行距恒定 56。

## 二十、v18：折行保留 + 拖动显示已唱行 + 波浪进度条

**① 折行**
不做逐行缩字号，长句保持原字号自动折行（英文一行 4~5 词折成两行是正常排版，不硬缩）。

**② 已唱行 opacity 0，拖动时显示**
- 原有 `la-hide-passed` 模式下已唱行 `opacity: 0`，仍占位，滚动时不跳；
- 新增 `body.la-scrubbing`：进度条 `pointerdown / pointerup / pointercancel` 以及 window 级 `pointerup` 统一切类；
- `amll.css`：`body.la-hide-passed.la-scrubbing ... [data-past="1"] { opacity: 1 !important }`；
- 按下的同时调 `LyricEngine.collectNow()` 强刷一次已唱标记，保证拖到哪、上方立刻亮出来。

实测：拖动前 12 行 opacity 0 → 按住 `la-scrubbing=true`、已唱行 opacity 1 → 松手回家 0。

**③ 播放进度条改 Google 风波浪线**
- 新建 `js1/wave-progress.js`，SVG 双层正弦波：灰色底线 + 白色填充线（`clipPath` 按百分比裁剪）；
- 进度来源仍是 `#barFill.style.width`（player.js 原有唯一写入点），rAF 读它同步 clip 宽，不新增第二套进度状态；
- 参数：`H=22, MID=11, AMP=2.4, PERIOD=24`，线宽 2.6，白色带 `drop-shadow(0 0 5px rgba(255,255,255,.3))`；
- `.wave-flow` 用 `translateX(0→-24px)` 循环，波向前流动（一个周期距离，无缝）；
- 原 `.bar` 加 `.wave-hidden{display:none}`，但 `#barFill` / `#barDot` 保留在 DOM，旧逻辑零改动。

实测 42% 进度：`svg 300×22`、`clipW 42.6`、`barFillW 14.19%` 一致。

## 二十一、v19：间奏（interlude dots）自查

以《自由的你》2:13.9 处那段 14.8s 间奏逐帧量：

| 项 | 实测 | 结论 |
|---|---|---|
| 位置 | 上一行底 302.2、下一行顶 353.4，点组 311.8~343.8 | 上下各 9.6px，正中，✓ |
| 左对齐 | 点组起点 578 / 歌词字形 581（像素实测） | 差 3px，✓（`left` 由 10px 微调到 15px） |
| 三个点 | 0.2 → 0.9 依次点亮，每点约 4.4s | AMLL 设计如此，非 bug（见下） |
| 暂停 | opacity 冻结在 0.692，不消失 | ✓ 与 Apple Music 一致 |
| seek 进入 | 从 100s 跳到 128s，2s 内正常起算 | ✓ |
| 退出 | 133.2 开始淡出，134.0 归零（间奏 133.9 结束） | ✓ |
| **进场延迟** | 间奏 119.164 开始，122.2 才完全可见（**3s**） | ✗ 太慢，已修 |

**修法**：AMLL 里 `delayEndMs` 与收尾淡出各有一个常量（`Bd=500`、`Od=1000`），把 500→150、1000→600。
改后实测：间奏开始后 0.24s 出现（0.315），0.43s 完全可见。

**未改（设计差异，非 bug）**：AMLL 的三点是"时间轴式"依次点亮，每点持续 `间奏时长/3`（这里 4.4s），
第三个点在整段里长时间停在 0.2 的暗态。Apple Music 是三点循环呼吸（约 4s 一轮）。
要改成循环呼吸得改库里的 `resolveSnapshot` 分支，风险大，先留原样。

## 二十二、v20：进度条三段式（波浪 / 直线 / 圆点）

| 状态 | 已播段 | 未播段 | 播放头 |
|---|---|---|---|
| 播放 | 波浪（振幅 2.4px、波长 24px，向左流动） | 直线 | 白点，贴着波形走 |
| 暂停 | 直线 | 直线 | 白点 |

- 未播段改成**直线**：`#waveBase` 的 `d` 直接是 `M0 11 L W 11`，不再画正弦；
  已播段仍是正弦，用 `clipPath` 裁到进度宽度——"前波浪、后直线"就是这么来的。
- 播放头：原来的交界是一条硬切线（看着像一条竖线），现在压一个 r=3.1 的白点，
  它的 `cy` 按 `MID + sin(x/24*2π)*amp` 算，永远贴在波面上；hover 放大到 1.22 倍。
- 暂停拉平：`curAmp` 按时间常数 95ms 向 0 衰减（`1-exp(-dt/95)`），约 300ms 拉平；
  同时给 `.wave-flow` 加 `animation-play-state: paused` 停住流动。恢复播放反着来，
  波浪从直线里"立"起来。掉帧时用 dt 补偿，headless 5fps 下也是 0.7s 内到位。

### v20 补：播放头形态（竖条 ⇄ 圆点）

- 播放：竖条 3×15、rx 1.5，中点贴着波面（`cy = MID + sin(x/24·2π)·amp`）。
- 暂停：同一时间常数（95ms）从 3×15 收到 6.2×6.2、rx 3.1，变成圆点；
  恢复播放再拉回竖条。与波浪展平共用一条缓动曲线，所以两件事是同时完成的。
- 进度条总长/位置不变（SVG 仍是 100% 宽、22px 高，竖条 15px 在容器内不越界）。

### v22：波长加长、播放头不再上下跑

- `PERIOD 24 → 36`（300px 宽里约 5.5 个波，原来是 12.5 个），`@keyframes waveflow` 同步改成 `translateX(-36px)`，
  流动一圈仍是一个波长，不会跳。
- 播放头的 `y` 固定在中线 `MID=11`，不再跟 `sin()` 起伏——竖条是"拉杆"，不是波形的一部分。
  暂停收成圆点时同样停在中线上。
