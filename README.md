# 平板数学练习册（React + TypeScript + Vite · 可重建 · 可静态托管）

学生用平板从**目录或题号入口**直接答题的练习册。针对附件旧版样本的三个真实缺陷重做：

1. **题干已可读、答案框却不能操作**——旧版打开任意题都会 `await` 硬编码的 `geometry.svg`（1.08 MB），乙册文字题的答案框也被题图下载阻塞（实测在 5 Mbps/100ms 下约 3.2 s 才解禁）。
2. **同号两题草稿串题**——甲册 A19 与乙册 B19 都是第 19 题；旧版用模块级可变 `key` + 图片续体缺少代际校验，从 A19 切到 B19 后，迟来的 A19 续体会把 A19 草稿填进眼前的 B19 输入框，并把 A19 题图插到 B19 页面（已在附件旧版上确定性复现，证据见 `reports/screenshots/baseline-old-race3-bug.png`）。
3. **几何题图整包早下载、两处细参考线无法按需辨认**——旧版一次性下载完整 1.08 MB SVG。

本交付的对应实现：

- 答案框随题目视图首帧渲染且**永不被题面/题图加载禁用**；草稿每次输入即时写入按题隔离的 `localStorage` 键 `practice-draft:<题号>`（沿用公开样本键约定，A19/B19 天然分键）。
- App 以 `key={questionKey}` 重挂载答题视图，草稿初始值同步从本题键恢复；题面 JSON 与题图层加载全部带取消/卸载守卫，迟到续体不可能再写当前视图。
- 甲册 A19 几何题图按公开样本 `geometry.svg`（SHA-256 `7b597135…c77`，字节级一致）做**构建期分层**：轻量全图概览（抽稀波线 + 两条原样参考线）+ 参考线①/②两个远距区域的全分辨率裁剪层，按需加载、会话内内存去重、回看零重复传输。两条参考线的公开样本线型（`#16516c`、实线、`stroke-width=4`；① 上升 `／` 路径 `M32 380 L520 58`，② 下降 `＼` 路径 `M32 58 L520 380`）在所有层中精确保留。
- 支持交答案与「已交答案核对」面板；可选的本机演示学生账号仅用于提交署名。

---

## 0. 本次迭代新增：限时练习（计时 / 返回立即核验 / 唯一正式回执）

在前述练习册之上新增**限时练习**，专门修复附件旧版样本 `?case=5` 的两个计时缺陷（旧版证据见 `reports/baseline-timed-defect.json`）：

1. **离开再返回仍显示旧数字**——旧版只用一个本地 `displaySeconds` 每秒减一，且只在 `setInterval` 里刷新；切到别的标签页再回来，先看到的是离开时的旧数，下一次 tick 才变。
2. **到时瞬间短暂出现可交卷**——旧版只按本地递减次数判断资格，离开期间真实时间已过截止时，返回首帧仍显示“剩余 n 秒”且交卷按钮可点，点了还会真的记一次提交。

本交付的对应实现（`src/lib/practice.ts` + `src/components/QuestionView.tsx`）：

- **计时以绝对截止时刻为准**：点「开始限时练习」确认开始时把 `startedAt / durationMs / deadline`（12 秒）写入本机 `wb:practice:v1:<题号>`（另写公开样本兼容键 `practice-limit:<题号>` = 绝对截止毫秒）。显示每次都由 `deadline - Date.now()` 重算，页面暂停/被冻结期间时间照常经过。
- **恢复可见立即核验**：监听 `visibilitychange` / `pageshow`，在事件同一个任务里同步重算剩时、重判交卷资格、直写 `#clock` 文本，再在两帧内落定状态；`?measure=1` 面板与报告都记录“可见后多久完成核验”。到时后按钮禁用，且即使按钮状态尚未刷新，写入前仍以 `Date.now()` 复核拒绝。
- **唯一正式回执**：同题只有一条 `wb:receipt:v1:<题号>` 回执。首个在时限内**成功落库**（`localStorage` 已可靠保存，与是否已渲染无关）的答案生成唯一回执；之后任何页面再交都只读回原回执，绝不覆盖。回执出现后答案框只读、交卷按钮禁用。
- **跨标签页提交租约**：提交用带过期时间（300ms）的 `localStorage` 租约协调。持锁页若在落库前被挂起，另一页最多等一个租约即可接管，不会“一直等到超时”；持锁页恢复后发现租约失效就放弃写入、改读回执，迟到写入不会覆盖已保存的原回执。
- **最后 3 秒连续作答不被计时干扰**：草稿同步落库，字符可见由 `requestAnimationFrame` 确认，计时器/网络不参与输入路径。

入口：`?key=B19&timed=1`（或首页「限时练习」区的按钮）。`timed` 省略为 0 或 `?timed=0` 即回到原来的不限时练习（不限时行为保持不变，可多次提交并进入核对历史）。

---

## 1. 环境与快速开始

运行时：Node.js 22（本容器固定入口 `/opt/node-22/bin/node`、`/opt/node-22/bin/npm`，默认 PATH 已指向）；构建仅需 npm 依赖。验收脚本使用已预装的 Playwright Chromium（`~/.cache/ms-playwright/chromium-1255`）。

```sh
# 1) 安装依赖（npm 已配置 https://registry.npmmirror.com）
npm ci            # 或 npm install

# 2) 本地开发（Vite，http://127.0.0.1:5173）
npm run dev

# 3) 生产构建（prebuild 会先重新生成分层题图；产物在 dist/，base=./ 可放任意静态子路径）
npm run build

# 4) 零依赖静态托管 dist/（http://127.0.0.1:8770，请求日志写入 reports/server-requests.jsonl）
npm run serve
```

### Docker 一键启动（交付要求）

```sh
docker compose up --build
# 打开 http://127.0.0.1:8080 （compose 默认只绑定 127.0.0.1；平板局域网访问可把端口改为 "8080:8080"）
```

镜像为多阶段构建：`node:22-bookworm-slim` 执行 `npm ci && npm run build`，运行期用 `nginx:1.27-alpine` 托管 `dist/`（含 gzip、哈希资源一年 immutable 缓存、HTML no-cache、健康检查）。配置见 `Dockerfile`、`docker/nginx.conf`、`docker-compose.yml`。

> 说明：本验收隔离容器内没有 `docker` CLI 与 `/var/run/docker.sock`，因此 Docker 镜像未在该容器内实际构建；镜像内的构建步骤与本机已实际执行的 `npm ci` / `npm run build` 完全一致，静态产物与浏览器验收均在本机真实运行（见第 5 节）。

---

## 2. 测试账号

本应用是**纯前端静态练习册**，答题与草稿不依赖后端，验收脚本使用**空缓存匿名会话**，无需登录。

页头右上角「本机平板（免登录）」提供可选的演示学生切换（纯前端 mock，仅用于提交记录署名，不影响草稿键与验收）：

| 账号 | 口令 | 姓名 / 设备 |
| --- | --- | --- |
| `student01` | `workbook123` | 林小甲 · 平板 01 |
| `student02` | `workbook123` | 林小乙 · 平板 02 |

也可直接点账号卡片登录；「退出，回到本机平板模式」清除 `wb:student:v1`。

---

## 3. 入口与页面约定

- 常驻目录按钮（与样本同 id）：`#A7` 甲册第 7 题、`#A19` 甲册第 19 题、`#B19` 乙册第 19 题，按钮上有草稿/已交状态点。
- 首页目录大卡片 `[data-entry="A7|A19|B19"]` 与「册别 + 题号」直达表单（支持 甲7 / 甲19 / 乙19，裸题号 19 需配合册别——两册同号）。
- URL 直达（与附件样本约定一致）：
  - `http://127.0.0.1:8770/?key=B19` —— 直达乙册第 19 题文字题（性能验收入口）
  - `http://127.0.0.1:8770/?key=A19` —— 直达甲册第 19 题几何题
  - `http://127.0.0.1:8770/?key=A7` —— 甲册第 7 题
  - `?measure=1` —— 显示右下角实时测量面板（关键时间标记与题图字节），完整数据在 `window.__WB__`
- 关键 DOM 契约：`#heading`（题目标题）、`#prompt`（题干）、`#answer`（文本域，**无 disabled**）、`#submit`（交答案）、`#message`（aria-live 状态）、`#diagram[data-figure-viewer]`（几何题图容器）、`[data-line-focus="1|2"]`、`[data-view="full|intersection"]`、`[data-review-panel]`。
- 存储：草稿 `practice-draft:<KEY>`（纯文本）；提交镜像 `practice-submitted:<KEY> = "<KEY> | <答案>"`；完整提交历史 `wb:submissions:v1`；学生 `wb:student:v1`。
- 限时练习存储：`wb:practice:v1:<KEY>`（开始时刻/时长/绝对截止/会话号，跨标签页共享）；`wb:receipt:v1:<KEY>`（唯一正式回执）；`wb:submit-lock:v1:<KEY>`（提交租约，带过期时间）；公开样本兼容键 `practice-limit:<KEY>`（绝对截止毫秒）、`practice-count:<KEY>`（成功交卷次数）。
- `?timed=1` 显示 `#clock`（`data-timed-state` = `idle|running|final-3s|expired`、`data-remaining-ms`、`data-expired`）、`#start`、`[data-timed-panel]`；`#submit` 带 `data-submit-eligible`；回执 `[data-receipt="<KEY>"]`（`data-receipt-id`）；提交结果 `[data-submit-outcome]`（`data-submit-waited-ms`）；输入时延 `[data-input-max-latency-ms]`；返回核验耗时 `[data-visibility-lag-ms]`。

---

## 4. 几何题图分层与流量预算

构建器 `scripts/build-figure-layers.mjs` 解析公开样本 `public/lessons/geometry.svg`（242 条每条 320 点的淡色波曲线 + 末尾两条参考线路径），确定性生成：

| 层 | 文件 | 实测字节 | 内容 / 何时请求 |
| --- | --- | --- | --- |
| 全图概览 | `public/figure/a19-overview.svg` | 132,532 | 背景 + 每 8 点抽稀的 242 条波线 + 两条精确参考线 + 样本标题；进入 A19 即加载，支撑「题图可辨」 |
| 参考线①明细 | `public/figure/a19-line-1.svg` | 432,943 | 窗口 `[300,0,260,200]`（右上，仅含 ① `／` 上臂）内**全分辨率**波线裁剪 + 线①原样路径；首次点「参考线①」才请求 |
| 参考线②明细 | `public/figure/a19-line-2.svg` | 398,427 | 窗口 `[0,0,260,200]`（左上，仅含 ② `＼` 上臂，与①窗口中心相距约 300 单位）；跳到远处第二条才请求 |
| 完整清晰基准 | `public/lessons/geometry.svg` | 1,084,162 | 公开样本原图（构建输入与预算标尺；应用正常流程不请求它） |

预算核对（构建器与验收脚本双重计算）：

- 首次只到达参考线①时累计题图资料 = 132,532 + 432,943 = **565,475 B = 完整清晰图的 52.2%**， ≤ 2/3 上限 **722,774 B** ✅
- 跳到线②新增 **398,427 B**；回看线①命中应用内 Promise 缓存，**0 新字节、0 新请求**。
- 运行期字节以 CDP `Network.dataReceived` 与浏览器 PerformanceObserver 双重采集；清单见 `public/figure/figure-manifest.json` 与 `src/data/figure-layers.generated.ts`（自动生成，勿手改）。

---

## 5. 验证方式与实测结论（均为实际执行结果）

一键验收（会先构建，再用**空缓存全新 Chromium Context + CDP 5 Mbps / 100ms** 跑五组场景）：

```sh
npm run acceptance
# 等价于：npm run build && node scripts/verify-e2e.mjs
# 产物：reports/verification-report.md（人读）、reports/metrics.json（原始数据）、
#       reports/screenshots/*.png（各阶段实际画面）、reports/server-requests.jsonl（服务端日志）
```

单独跑验收（需先 `npm run build`；可用 `VERIFY_PORT=8770` 改端口）：`npm run verify`。

最近一次完整运行（2026-12-10，`npm run acceptance`，退出码 0）：**39/39 硬断言通过**。关键实测（app `performance.now()` 时钟，原点=导航开始；节流 625,000 B/s、RTT 100ms）：

| 验收项 | 要求 | 实测 | 结论 |
| --- | --- | --- | --- |
| 流程① 空缓存直达 `?key=B19`，打开→第一笔草稿实际保存 | ≤ 1.5 s | 答案框就绪 686 ms；**首笔保存 764 ms** | ✅ |
| 流程① 首写前/全程几何题图下载 | 不得完整下载未打开的题图 | 图相关请求 **0**、字节 **0**（B19 根本不挂载题图查看器，也无任何预取） | ✅ |
| 流程② 目录先写 B19 再点 A19：选择→答案可写 | 与题图可辨合计 ≤ 3 s | A19 答案可写延迟 **8 ms**（点击到标记）；答案框全程无 disabled | ✅ |
| 流程② 选择 A19→题图可辨 | ≤ 3 s | 概览层 132,532 B 到达并双 rAF 渲染标记 **355 ms** | ✅ |
| 线①首次能看清 | 记录时间/资料 | 点击→明细 ready **839 ms**；像素探针 slope=**−0.659**（理论 −322/488）判定 `slash`，6,430 个参考线色像素；累计 **565,475 B = 52.2%** ≤ 2/3 | ✅ |
| 跳到远处线② | 记录新增时间/资料 | 点击→ready **765 ms**（墙钟 1,356 ms）；新增 **398,427 B**；像素 slope=**+0.659** 判定 `backslash`，6,417 像素 | ✅ |
| 回看线①是否重复传输 | 不应重复 | 字节增量 **0**、请求增量 **0**、内存缓存命中标记 1 次 | ✅ |
| 流程③ A19 图尚在加载（人为延迟概览 1.5 s）时返回同号 B19 | 草稿/画面不串 | 切换时图状态=`loading`；返回后画面为乙册题干且无图；输入文本只写入 `practice-draft:B19`；预置的 A19 草稿原样保留；再回 A19 正确恢复 A19 草稿 | ✅ |
| 流程③ 自然竞态（不加延迟，纯节流）复测 | 同上 | 全部归属正确（r4 组 7 项断言全过） | ✅ |
| 对照轮：始终留 B19 连续写三次 | 记录空闲传输 | 三次保存标记 1,038 / 2,696 / 4,340 ms（相对导航）；每次写后 1.5 s 空闲窗口传输增量均为 **0 B**；刷新后恢复第三次内容；零几何请求 | ✅ |
| 草稿归属 / 已交核对 | 两题独立、可核对 | R2 中 B19、A19 草稿互相独立恢复；登录 `student01` 后两题提交均进入核对面板并带署名「林小甲」；`practice-submitted:*` 镜像正确 | ✅ |

三种操作的「浏览器实际画面 / 草稿归属 / 两次可写入时间 / 各阶段资料」逐项核对表与全部断言明细见 **`reports/verification-report.md`**；每阶段截图在 `reports/screenshots/`，其中关键证据：

- `r1-01-b19-written.png`：流程①文字题画面；
- `r2-02-a19-overview.png` / `r2-03-line1.png` / `r2-04-line2.png` / `r2-05-revisit-line1.png`：整图与两处参考线；
- `r2-07-review-both-submitted.png`：两题已交答案核对；
- `r3_race_loading-02-b19-after-return.png`：加载中返回 B19 后的正确画面（与旧版 `baseline-old-race3-bug.png` 形成对照）；
- `r0-02-control-reload-restore.png`：三次连写后刷新恢复。

### 限时练习专项验收（实际执行结果）

```sh
npm run acceptance:timed
# 等价于：npm run build && node scripts/verify-timed.mjs
# 产物：reports/timed-verification.md（人读）、reports/timed-metrics.json（原始数据）、
#       reports/screenshots/timed-*.png（各阶段实际画面）
```

脚本用真实 Chromium、双标签页同会话、5 Mbps/100ms，每个场景独立空缓存上下文与独立的同题练习；挂起用 CDP `Debugger.pause`（渲染进程整体暂停，等同标签页被挂起），恢复用 `Debugger.resume`。最近一次完整运行（2026-12-11，退出码 0）：**45/45 硬断言通过**；逐次精确数值以 `reports/timed-verification.md` 与 `reports/timed-metrics.json` 为准（下表为最近一次运行的实测值，网络与调度抖动会带来小幅波动）。

| 验收项 | 要求 | 实测 | 结论 |
| --- | --- | --- | --- |
| 计时从“确认开始”起算 | 截止 = 开始 + 12s | `deadline - startedAt = 12000` | ✅ |
| 切出 1.2s 返回的剩时 | 立即正确、≤200ms | 同一任务内同步更新（`syncMs ≈ 0.3ms`），两帧内落定 `lagMs ≈ 20ms`；显示“剩余 11 秒” | ✅ |
| 离开期间到时返回 | 立即显示“已到时”、不可交卷、≤200ms | 同步显示“本次已到时”，按钮禁用；`lagMs ≈ 27ms` | ✅ |
| 返回后仍能作答 | 到时后仍可写草稿 | 草稿写入成功；交卷保持禁用 | ✅ |
| 到时后强制点击交卷 | 被拒绝、无回执 | 用原生 `click()` 绕过禁用后仍无回执、无交卷记录 | ✅ |
| 最后 3 秒连续输入 | 输入→字符可见 ≤100ms | 6 次采样最大 **7ms** | ✅ |
| 同题两标签页再交 | 只查到原回执 | A 首次回执 = B 迟到查到的回执（同一回执号），A 首次等待 ≈0.28s；B 页在自己标签页看到原回执后按钮保持禁用，迟到再交在存储层只认原回执 | ✅ |
| 关闭重开 | 仍只一份回执、答案一致 | 历史 1 条、回执号一致；重开后不可再交、答案框只读 | ✅ |
| 临界竞争：A 挂起于“已保存”时点 | B 须在截止前正常提交 | B 页点击前已跨标签看到 A 的回执（按钮禁用），B 页迟到点击等待 **268ms**、只认原回执；唯一回执为 A 页答案 | ✅ |
| 临界竞争：A 挂起于“尚未保存”时点 | 同上，A 迟到写入不得覆盖 | B 等待 **181ms**（提交函数计时 181ms）；唯一回执为 B 页答案；A 恢复后只认该回执 | ✅ |

两种挂起时点两页最终认领的回执/答案一致，关掉两页重开仍各只有一份回执。旧版同一缺陷的实测复现见 `reports/baseline-timed-defect.json`（脚本 `npm run reproduce:old-timed`，读工作区 `.fixture/` 的附件旧版 `release/`）：冻结 2.5s 期间 `#clock` 变化 0 次，恢复后只按 tick 少 1 秒，完全不反映真实经过；按旧算法推演跨过截止后返回首帧仍可交卷。

### 手工验证建议（与自动化同路径）

```sh
npm run build && npm run serve     # 或 docker compose up --build
# Chromium DevTools：Network 节流选 5 Mbps / RTT 100ms，勾选 Disable cache（或用隐身窗口）
# 1) 打开 /?key=B19，立即输入 —— 状态栏应在 1.5s 内出现“草稿已自动保存 · B19”，Network 无 figure/ 请求
# 2) 点目录“甲册第 19 题” —— 约 0.4s 内概览可辨、答案框可写；点“参考线①/②”观察按需请求与字节
# 3) A19 加载中点“乙册第 19 题”快速切回 —— 输入只进 B19；可在 Application→Local Storage 核对两个键

# 4) 限时练习：打开 /?key=B19&timed=1，点“开始限时练习”后切到别的标签页待十几秒再切回
#    —— 回来第一眼即显示真实剩时或“本次已到时”；到时后交卷按钮不可点
# 5) 同一练习在两个标签页同时打开 timed：一页先交，另一页再交 —— 两页显示同一份正式回执
```

---

## 6. 旧版缺陷复现（附件样本，已实际执行）

附件 `/task-input/fixture.zip` 解包在工作区 `.fixture/`（题目环境附件，不参与本交付构建，已在 `.dockerignore` 排除）。按其 README 运行旧宿主 `python sample_host.py`（8765，对 `geometry.svg` 额外加 220 ms 延迟）与旧 `release/`，在相同节流 + 预置两个草稿下，用 Playwright 确定性复现了串题：最终画面标题/题干是「乙册第 19 题」，答案框却是 `甲册A19迟到草稿-串题铁证`，页面还插入了 A19 几何图（`reports/screenshots/baseline-old-race3-bug.png`，结构化记录 `reports/baseline-old-defect.json`）。本交付的验收脚本 R3/R4 以同样的竞态模式验证新实现不再出现该问题。

---

## 7. 工程结构

```
.
├── Dockerfile / docker-compose.yml / docker/nginx.conf   # 一键容器化静态发布
├── package.json / package-lock.json / tsconfig.json / vite.config.ts / index.html
├── scripts/
│   ├── build-figure-layers.mjs   # 公开样本 SVG → 概览 + 两参考线分层 + 清单/TS 元数据
│   ├── serve-dist.mjs            # 零依赖静态服务器（MIME/缓存头/JSONL 请求日志）
│   ├── verify-e2e.mjs            # Playwright 五组验收 + 报告生成（39 断言）
│   ├── verify-timed.mjs          # 限时练习专项验收（计时/返回核验/唯一回执/临界竞争，40 断言）
│   └── reproduce-old-timed-defect.mjs  # 旧版 ?case=5 计时缺陷复现（生成 reports/baseline-timed-defect.json）
├── public/
│   ├── lessons/{A7,A19,B19}.json # 与附件一致的题库
│   ├── lessons/geometry.svg      # 公开样本完整清晰题图（字节级原样，预算标尺）
│   └── figure/                  # 生成的分层 SVG + figure-manifest.json
├── src/
│   ├── main.tsx / App.tsx / styles.css
│   ├── data/lessons.ts                      # 题库元数据、题号解析、演示账号
│   ├── data/figure-layers.generated.ts      # 分层字节元数据（生成）
│   ├── lib/{metrics,storage,route,useStoreTick}.ts
│   └── components/{Catalog,QuestionView,FigureViewer,ReviewPanel,StudentMenu,MeasurePanel}.tsx
└── reports/                    # 验收报告、metrics.json、截图、旧版对照证据
```

技术栈：React 19.1 + TypeScript 5.9（strict）+ Vite 6.3；无路由/UI 框架等额外运行时依赖，产物 JS 215.7 KB（gzip 69.8 KB）、CSS 14.2 KB（gzip 3.8 KB）。
