# 更新日志

体例参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)；版本号跟 `package.json` 走。

## [0.5.1] - 2026-12-28

### 修复
- **`junimo-mcp.exe` 运行期间不再占用 `node_modules\dsh-junimo`**：此前 mcp-client 直接以
  `node_modules\dsh-junimo\bin\junimo-mcp.exe` 为 stdio 子进程常驻，且 `cwd` 指向包目录 —— Windows 上
  运行中的 exe 删不掉、cwd 也会锁住目录改名。pnpm 在装/卸/更新**任何**插件时只要重装到 dsh-junimo
  （`importPackage` 删旧 `bin`），就会 `ERR_PNPM_EPERM ... dsh-junimo_tmp_xxx\bin`，整次安装失败。
  现在 `resolvePaths()` 把随包 exe 复制到 `%LOCALAPPDATA%\dsh-junimo\runtime\<版本>-<sha12>\` 再启动
  （按版本+哈希命名；一天前的旧目录自动清理，被旧进程占用的跳过），`cordis.patch.yml` 的 `cwd` 改用
  `junimoPaths.mcpCwd`（运行目录，位于包外）。复制失败时回落原路径，功能不受影响。
- `junimoPaths` 新增 `bundledExe` / `exeRelocated` / `exeRuntimeDir` / `exeRuntimeError` / `mcpCwd`；
  `exe` 在随包场景下指向运行副本。`junimo_doctor` 的 exe 来源会标注「运行副本，不占用插件目录」。
- 新增测试 `test/runtime-exe.mjs`（`npm run runtime-exe`）：复制/复用/损坏重拷/旧目录清理，以及 Windows 上
  `exe` 与 `mcpCwd` 都在 `packageRoot` 之外。

## [0.5.0] - 2026-12-25

适配 DSH **0.4.0-alpha.1**，并加上配置页、设置页与 doctor 的「环境」一节。

### 新增
- **插件配置页**（`plugins.bundle.config`）：Plugins → dsh-junimo → 设置里有 4 个字段 ——
  **游戏目录** / **junimo-mcp.exe 路径** / **桥地址** / **是否自动启动**。字段都是 volatile：保存后
  **不重挂插件**就能生效，`junimoPaths` 就地更新，并重启依赖它的 `junimo-mcp` / `junimo-skills` 条目
  重新求值 `!!js` 表达式。留空 = 回退环境变量 / 自动探测。
- **设置页**（`settings.section`，入口名「星露谷」）：doctor 摘要（headline + 每条检查 + 环境）+ 一键
  **启动 / 进档 / 暂停时钟（恢复）**，以及当前桥地址 / 游戏目录 / exe 的只读展示。按钮与原生工具
  共用同一套 `src/actions.js` 实现（同一条串行队列）。
- **`junimo_doctor` 的「环境」一节**：DSH 版本（优先 `ctx.profileContext.runtimeVersion`）、
  dsh-junimo 版本、`engines.dsh` 兼容性（自带 semver 区间判断，不引第三方库）、Node 与平台。
- 宿主路由：`GET /junimo/settings`（设置页快照）、`POST /junimo/action`（launch / load_save /
  pause / resume）。旧的 `/junimo/panel` 保留。
- 新依赖 `@deepseek-ai/schemastery`（Config schema 用），版本 `>=3.20.0 <4`。

### 变更
- **`engines.dsh` 改为 `^0.3.0-rc.2 || ^0.4.0-alpha.1`** —— 旧的 `^0.3.0-rc.2` 在 DSH 0.4.0-alpha.1 上
  被判 `incompatible-version`，插件会被整体跳过（43 个 MCP 工具 + 4 个原生工具全没了）。
- `junimo:rules` 提示词段改用**函数形式**（`text: () => ...`）：配置热更新改了桥地址，
  提示词里的 URL 也跟着变。
- `resolvePaths(config)` 接受配置覆盖：配置页 > 环境变量 > 自动探测。`paths` 多了
  `apiUrlSource` / `gameDirSource` / `autoLaunch` 字段。
- `dsh.client.inject` 补 `dsh-client-ui-settings` 与 `dsh-client-ui-plugin-manager`（新 slot 属于它们）。

### 修复
- 0.4.0-alpha.1 上插件不被加载（见上）。核对过 0.4 的破坏性变更表，其余（agentCarrier→scopeTarget、
  auxiliary-model、cordis associate keys 的 `:`、`ctx.on` 不接受 boolean prepend、JobRegistry.detach 等）
  本插件均未使用，不受影响。

## [0.4.7] - 2026-12-14

### 修复
- **`engines.dsh` 写错了位置**：以前放在 `dsh.engines.dsh`，而 DSH 只读**顶层** `engines.dsh` ——
  等于一直没声明兼容范围。现在改为顶层 `^0.3.0-rc.2`（按官方要求：用当前运行版本做下界，保留预发布后缀）。
- **`toolCallTimeoutMs` 120s → 300s**：`daily_routine`（扫农场 + 收/补种 + 浇水 + 出货 + 睡）在大农场会超过 2 分钟，
  超时只是客户端放弃等待、游戏那边还在跑 —— 白白看起来像失败。

### 变更
- 4 个原生工具（doctor / focus / game_launch / load_save）**串行排队**：V4.1-Flash-1214 起模型会并发调用工具，
  以前两个原生工具同时进来会互相打断（典型：load_save 在等 worldReady 时 game_launch 又去拉进程）。
  MCP 那 43 个工具本来就安全（junimo-mcp 的 stdio 循环一次只处理一条消息）。
- 核对 DSH **0.3.0-rc.2** 的全部破坏性变更（ctx.root / Service.metadata / settings.plugins.tab / React 19 /
  Web 路由 token 认证）——本插件均不受影响，结论写进 `AGENTS.md`。
- package.json 描述与四语 README 的工具数对齐 43。

## [0.4.6] - 2026-11-29


### 变更
- 内置 exe 同步到 **junimo-mcp v3.4.1**：`go_to` 新增 `paceMs` —— 传 >0 就走**原生行走**
  （按住方向键、有走路动画、约 4–5 格/秒），默认 0 保持快走。录制 / 演示时用。
- 要求执行器 **JunimoBridge ≥ 0.4.0**（`/walk_to?paceMs=` 在这个版本才支持；旧 mod 下会明确报不支持）。

## [0.4.5] - 2026-11-29


### 变更
- 内置 exe 同步到 **junimo-mcp v3.4.0**：工具数 41 → **43**，新增 `replant`（收完自动补种同种作物）与
  `daily_routine`（一键日常：收 / 补种 / 浇水 / 摸宠物 / 出货 / 睡）。
- 要求执行器 **JunimoBridge ≥ 0.3.3**（`surroundings` 新增作物 `seedId` 字段，`replant` 依赖它）。
  旧 mod 下 `replant` 会如实报「没拿到 seedId，只收不补」，不会假装成功。

### 修复（来自 junimo-mcp 3.4.0）
- `sleep` 先回农舍再睡：在野外强制睡，游戏会推进日期却**跳过存盘**（这就是之前"翻日了但没落盘"的真正原因）。
- `ship` 回执按 mod 的新形状解析（`sold` 是名字字符串数组），不再出现"明明卖了却报没卖"。

## [0.4.4] - 2026-11-22


### 新增
- `junimo_doctor` 末尾多一行**版本脚注**：比对 npm 上的 latest 与已装版本，落后就提示更新命令，
  并且能分辨"是镜像源还没同步"（此时给出 `--registry https://registry.npmjs.org` 的直连命令）。

  起因：0.4.3 发布后，用镜像源的机器「卸载重装」拿到的还是 0.4.2 —— 两个原因叠在一起：
  pnpm 信任 lock 里的 `0.4.2`，而镜像源那时也还没同步 0.4.3。有这条脚注就不会再猜了。

## [0.4.3] - 2026-11-22


### 新增
- **发布到 npm**：`dsh plugin --profile web add dsh-junimo` 即可安装（GitHub 安装作为兜底保留）。
  npm 版的好处是**版本不可变** —— 不会再出现"装/卸别的插件时被 `pnpm install` 还原成旧 commit、季历面板莫名消失"那类问题。

### 变更
- `package.json`：补 `homepage` / `bugs` / `engines` / `publishConfig.registry`（后者必须钉死，本机默认 registry 是镜像源）。
- 新增 `scripts/prepublish.mjs`（`prepublishOnly`）：发布前校验 exe 的 SHA-256 与 `.sha256` 一致、
  `BUNDLED_VERSION` 形状、必需文件齐全、`files` 白名单覆盖、registry 指向 npmjs，并跑一遍 smoke。
- 四语 README 的安装说明改为 npm 优先。

## [0.4.2] - 2026-11-05


### 文档维护：工具速查表对齐 v3.3.1 / JunimoBridge 0.3.2

结论：**不新增第二份工具说明**。参数定义由 MCP `tools/list` 自动提供，
`systemPrompt` 只放 9 条纪律 + 一个路径指针，长查表按需读 —— 这个分层是对的，
README 新增「模型怎么查工具」把分工写清楚了。

- 工具数 **37 → 41**：package.json / 四语 README / skill / 常驻提示词 / 长文档 / 测试注释全部对齐。
- 速查表补 4 个新工具：`fishing` / `cast` / `fish` / `minigame`，并写明 `fish`
  回执只认 `delivered`（`won` 是打赢小游戏、`directCatch` 是垃圾类直接入包）。
- **修掉一处自相矛盾**：常驻纪律第 5 条还写「失焦会暂停，驱动 UI 前先 `junimo_focus`」，
  而附录 A.3.2 已写「最小化也能操控」。现在统一为 JunimoBridge ≥0.3.0 默认开后台操控、
  日常不用 focus，但最小化时时间照常流逝、长挂机仍要 `pause_time`。
- 数据流 `NagiBridge mod` → `JunimoBridge mod（7850）`（默认执行器早换了）。
- 附录 A.3.1 更新：收线交付（0.3.1）与连续钓（0.3.2）都已修；**产出垃圾是游戏特性，不用排查**。
- 四语 README 的 `junimo_focus` 说明同步。
- **补建 `AGENTS.md`**（开发 / 维护约定：三层装配、五条铁律、版本同步点、测试与发版），
  四语 README 顶部加指针，`package.json` 的 `files` 一并收录。
- 四语 README 的版本残留订正：内置 exe `v3.2.2` → **v3.3.1**、执行器
  `JunimoBridge v0.1.0` → **v0.3.2**、`sync-binary.mjs` 示例 tag 同步；
  「平台支持」区分清楚 JunimoBridge 的进程内 Harmony 输入与 NagiBridge 的 Win32 输入。

## [0.3.2] - 2026-11-04

### 修复
- **`sleep` 不再「谎报写盘」**：内置 exe 升到 **v3.2.4**。原来只等「日期变了」就回
  「进度已写盘」，但白天强行触发睡觉时游戏会推进日期却**跳过存盘**（实测：回执说写了，
  重开游戏还是前一天）。现在 exe 会比对存档目录里最新 `SaveGameInfo` 的 mtime，
  写不进去就明确报错并提示「再睡一觉」。

### 变更
- 四语言 README 加上 **powered by dsh** 徽章。

## [0.3.1] - 2026-11-04

### 变更
- 内置 exe 升到 v3.2.3；`reference/game-semantics.md` 订正过时结论（方向键绑定 / `CanMove` / 事件期间按键被吃）。

## [0.3.0] - 2026-11-04


### 变更
- **执行器换成自研 [JunimoBridge](https://github.com/mlkgrnt/junimo-bridge)**，端口 **7842 → 7850**；内置 exe 升到 v3.2.2（默认后端 7850，NagiBridge 降为兼容路径）。
  - ⚠️ **破坏性**：若环境里把 `STARDEW_API_URL` 写死成 `http://localhost:7842`，升级后会连不上 —— 删掉这个变量（默认 7850）或改指 7850。
  - 两个执行器可以**并存**（7850 / 7842 各听各的），本机实测同时加载 4 个 mod 无冲突。

### 修复
- `junimo_doctor`：执行器文件检查此前只认 `Mods\NagiBridge`，导致**只装 JunimoBridge 的人被误报「目录不完整」**。现在两种执行器都识别，并在输出里并列显示。
- `junimo_doctor`：/status 的标题改为跟 `server` 字段走（不再硬编码 NagiBridge），并兼容没有 `build` 字段的新 mod（改显 `tick`）。
- `junimo_doctor`：SMAPI 日志不再把**执行器启动横幅**（mod 用 ALERT 级打 "已启动，HTTP 监听 …"）和**非 Steam 启动的成就警告**当成错误。

### 文档
- `reference/game-semantics.md` 新增「附录 A · 原始端点逃生通道」：`/input/hold`（蓄力/抛竿）、`/screen`（物理像素视口 + 焦点 + 菜单结构）、`/probe/active_menu`，以及 0.1.0 的实测边界。

## [0.2.0] - 2026-11-01

### 新增
- 右侧边栏「季历面板」：季节卡 / 4×7 季历（标节日）/ 状态卡，5 秒轮询自动刷新，游戏没开时降级为「未连接」。
  宿主路由 `GET /junimo/panel`（浏览器跑在 `dsh-app://` 下，打不通游戏端口，只能由宿主代理），客户端 bundle 由 `dsh.client` 声明。
- 面板测试：`test/panel-dto.mjs`、`test/client-bundle.mjs`、`test/render-panel.mjs`（三态静态预览）。
- README 四语言同步新增「季历面板」章节 + 实机截图 `docs/panel.jpg`。

## [0.1.0] - 2026-10-25

### 新增
- 首个可用版本：37 个 `mcp__junimo__*` 工具桥接、4 个原生工具（`junimo_doctor` / `junimo_focus` / `junimo_game_launch` / `junimo_load_save`）、提示词纪律、随包 exe、`junimo` skill。

### 修复
- `junimo_game_launch`：「进程启动后立刻消失」——**SMAPI 是控制台程序**，直接 `spawn` 时父进程没有可继承的控制台就会秒退；改为优先经 bash 启动，找不到 bash 再退回 `shell: true`。
