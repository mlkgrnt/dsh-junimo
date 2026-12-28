# AGENTS.md — dsh-junimo 开发与维护指南

> 面向 AI Agent：改这个仓库前先读完。面向人类的完整说明在四语 `README*.md`，
> 逐版本变更在 `CHANGELOG.md`。本文件只写「动手时必须知道」和「容易翻车」的部分。

## 这是什么

把 [Junimo-MCP](https://github.com/mlkgrnt/Junimo-MCP) 接进 **DeepSeek Harness** 的插件（bundle）。
**桥接型，不改 MCP 仓库一行代码**：

```
dsh 宿主
 ├─ junimo-mcp     @deepseek-ai/dsh-mcp-client → 随包 exe 的包外运行副本（stdio，见「exe 运行副本」）
 │                  ⇒ 43 个 mcp__junimo__* 工具
 ├─ junimo        本插件：junimoPaths 服务、提示词纪律、4 个原生工具、季历面板
 └─ junimo-skills 独立的 skill provider，只暴露本包 skills/ 目录
```

- 4 个原生工具：`junimo_doctor` / `junimo_focus` / `junimo_game_launch` / `junimo_load_save`。
- 执行器默认是自研 [JunimoBridge](https://github.com/mlkgrnt/junimo-bridge)（**7850**），
  NagiBridge-Remix（7842）保留兼容。
- 纯 ESM JavaScript、**无构建步骤**，`src/*.js` 即发布产物；仓库 public / MIT。
- 目前只在 Windows 完整可用：OCaml 内核跨平台，但插件层的聚焦 / 启动 / 路径探测用 Win32。
  `JUNIMO_MCP_BIN` 可把非 Windows 用户指到对应平台的 exe。

## 开工前 30 秒自检

1. `package.json` 的 `version` 与 `CHANGELOG.md` 顶部一致；`dsh.engines.dsh` 别随手改。
2. `bin/BUNDLED_VERSION` 与 `bin/junimo-mcp.exe` 的实际版本一致，
   `.sha256` 与 GitHub Release 的 digest 一致。
3. 四语 README 里的三个版本串是否同步：内置 exe 版本、执行器 mod 版本、
   `sync-binary.mjs` 示例 tag。
4. 新增/改名工具后，`package.json` 描述、四语 README、`reference/game-semantics.md`、
   `skills/junimo/SKILL.md`、常驻提示词、测试注释里的**工具总数**是否都改了。

## 五条铁律

1. **工具参数 optional = 省略 `required`**。写 `required: false` 会让 entry **静默不激活**，
   启动时报 `entries did not activate`。这是 dsh 的规范，不是可选项。
2. **别新建第二份「各工具使用说明」**。文档分层已定（0.4.2）：
   | 层 | 内容 | 加载方式 |
   |---|---|---|
   | MCP `tools/list` | 参数定义与工具描述 | 自动 |
   | `systemPrompt.section` | 9 条纪律 + 一个路径指针（约 1KB） | 常驻 |
   | `reference/game-semantics.md` | 「我想… → 用哪个工具 → 关键说明」决策速查表 | **按需读** |
   | `skills/junimo/SKILL.md` | 一页最短流程 | 按需 |
   新增工具只需同步那张速查表；把参数再抄一遍纯加 token。
   改 `systemPrompt` / 工具 description 后**要重启 dsh 才生效**；长文档按需读，改完即时可用。
3. **季历面板别写死宽度**：右侧栏实测 **633px**（不是 392px），列数靠
   `ResizeObserver` 现算。数据走宿主路由 `/junimo/panel`，靠
   `src/index.js` 的 **`ctx.inject(['webServer'], …)` 按需注入**（headless 下只是这条不生效）。
   美术全是手写像素 SVG，无图片依赖。
4. **启动游戏必须经 bash/shell**：SMAPI 是控制台程序，直接 spawn 会秒退；
   系统 shell 用 System32 绝对路径（相对名会 ENOENT）。
5. **别把 `fish` 的 `won` / `progressPeak=1` 当成果**：只认 `delivered`。
   `directCatch` 是垃圾类直接入包；**产出垃圾是游戏特性，不用排查**。
   JunimoBridge ≥0.3.0 默认开后台操控，日常不用 `junimo_focus`；但最小化时游戏时间照走，
   长挂机仍要 `pause_time`。


## exe 运行副本（Windows 锁文件，0.5.1 修）

- **不要**让 mcp-client 直接跑 `node_modules\dsh-junimo\bin\junimo-mcp.exe`，也**不要**把
  `cordis.patch.yml` 的 `cwd` 改回 `ctx.junimoPaths.packageRoot`。
  Windows 上运行中的 exe 不能被删除，cwd 也会锁住目录改名；pnpm 装/卸/更新**任何**插件时若重装到
  dsh-junimo（`importPackage` 会删旧 `bin`），就报 `ERR_PNPM_EPERM ... dsh-junimo_tmp_xxx\bin`，整次安装失败。
  0.5.0 及以前 desktop 实测踩到（2026-12-28，3 次日志 + 隔离实验）。
- 现在 `resolvePaths()` 用 `materializeBundledExe()` 把随包 exe 复制到
  `%LOCALAPPDATA%\dsh-junimo\runtime\<版本>-<sha12>\`（按内容 sha256 前 12 位 + `BUNDLED_VERSION` 命名），
  `paths.exe` 指向该副本；`paths.mcpCwd` 指向该目录（包外）。副本损坏（尺寸不符）会重拷；复制失败回落原路径
  并在 `paths.exeRuntimeError` 留原因；一天前的旧版本目录自动清理（被旧进程占用的删不掉就跳过）。
- 自己调 `paths.exe`（doctor / 测试）看到的应是运行副本；`paths.bundledExe` 才是包内原始路径。
- 回归测试：`node test/runtime-exe.mjs`；真机可验证 `junimo-mcp.exe` 进程的 ExecutablePath 在
  `%LOCALAPPDATA%\dsh-junimo\runtime\...` 下，且 junimo-mcp 运行时装/卸 dsh-junimo 不再 EPERM。

## DSH 版本兼容（2026-12-28 核对 0.4.0-rc.1）

- 0.4.0-rc.1（desktop 2026-12-28 升级后）：`^0.3.0-rc.2 || ^0.4.0-alpha.1` 的 semver 判定为兼容（测试已加断言），
  0.5.1 在 rc.1 上验证可用。
- 兼容范围（顶层 `engines.dsh`）：**`^0.3.0-rc.2 || ^0.4.0-alpha.1`**。
  0.4.0-alpha.1 上旧的 `^0.3.0-rc.2` 会被判 `incompatible-version`、整个 bundle 被跳过 —— 0.5.0 已修。
- 0.4.0-alpha.1 的破坏性变更表（官方 upgrade-guide）逐条核对：agentCarrier→scopeTarget、auxiliary-model、
  cordis associate keys 用 `:`（属性访问不变）、`ctx.on` 不接受 boolean prepend、JobRegistry.detach、
  newFilePreview —— **本插件都未使用**。React 仍是 19。
- 新用到的 0.4 契约（0.3.0-rc.1 也有，已双版本实测）：
  - `Config` 导出用 `@deepseek-ai/schemastery` 的 `Schema.object({...})`，字段 `.volatile()`。
    **volatile 字段才会出现在配置表单里**；改值走 `loader/volatile-update` 事件，不重挂插件。
    `config.field.get()` 读当前值。
  - `plugins.bundle.config`（key = **包名** `dsh-junimo`）→ 插件页的配置区；
    `settings.section`（`id` = **cordis 条目 id** `junimo`，`order`/`label`）+ `settings.section.icon` → 设置页。
    **两者 id 不是同一个**：configForms 的 namespace = 条目 id（junimo），bundle.config 的 key = 包名。
  - `ctx.configForms.get('junimo')` → `getSnapshot()` / `subscribe()` / `set(field, value)` / `unset(field)`，
    返回 Promise<boolean>；服务用 `ctx.inject(['configForms'], ...)` 按需取（0.3 也提供）。
  - `ctx.profileContext.runtimeVersion` → 运行中的 DSH 版本（0.3 的 profileContext 没有这个字段；
    回退：DSH_INSTALL_DIR 的 package.json，再回退 process.argv[1] 往上找）。
  - 改 volatile 配置后，`junimoPaths`（`ctx.provide` 的服务对象）就地 `Object.assign` 更新，
    再对 `fiber.inject` 含 `junimoPaths` 的条目调 `fiber.restart()` —— 否则 `!!js ctx.junimoPaths.exe`
    的求值结果还缓存着旧值。只改 autoLaunch 这类无关字段不重启依赖者。
- `dsh.client.inject` 补了 `dsh-client-ui-settings` / `dsh-client-ui-plugin-manager`（新 slot 的归属包）。
- 0.4 的 `dsh --dump-config-schema` 会把 volatile 标成 `x-cordis.volatile: true`（可用于核对字段是否被识别）。
- 本机 0.3.0-rc.1 的 dev CLI 与 0.4.0-alpha.1 的 desktop 并存：**0.4 alpha 装进 `%TEMP%\dsh04`
  配合独立 `DSH_HOME` 起 web 来验证**（别把 npm-global CLI 升到 alpha，TUI 会挂）。

## DSH 版本兼容（2026-12 核对 0.3.0-rc.2）

- 当时兼容范围 `"dsh": "^0.3.0-rc.2"`（0.5.0 起改成上面那条）。
  ⚠️ **别写进 `dsh.engines.dsh`** —— 那是我们 0.4.6 及以前放错的地方，DSH 只读顶层，等于没声明。
- 0.3.0 的破坏性变更与本插件的关系（已逐条核对官方 upgrade-guide）：
  - `ctx.root` → `ctx[Context.root]`、`Service.config` → `Service.metadata`：**未使用**。
  - `settings.plugins.tab` 被删：我们注册的是 `sidebar.right.pane.tab` / `tool.call.toolview`，都还在。
  - 客户端跑 **React 19**：我们手写 bundle 用 `require('react')` + `createElement`/hooks，没有 `ReactDOM.render` / `findDOMNode` / `defaultProps`，天然兼容。
  - Web 路由现在有 **token 认证**：应用内 fetch 带 cookie 正常；用 PowerShell 直接 curl `/junimo/panel` 会得到 401，属预期。
- 模型侧（V4.1-Flash-1214 起）会**并发**发起工具调用：MCP 工具由 exe 的 stdio 循环串行；4 个原生工具在插件内用 promise 队列串行。

## 测试

```bash
node test/smoke.mjs          # 离线冒烟：junimoPaths、提示词、4 工具注册、启动命令转义、面板路由、doctor
node test/client-bundle.mjs  # 客户端 bundle 结构与组件渲染断言
node test/panel-dto.mjs      # 面板 DTO：畸形输入都退化成「没连上」
node test/config-and-env.mjs # Config schema / 版本比较 / 环境事实 / listSaves
node test/volatile-update.mjs # volatile 配置热更新：junimoPaths 就地更新 + 依赖者 restart
node test/runtime-exe.mjs    # 运行副本：复制/复用/清理 + exe/mcpCwd 在包外（0.5.1 修 EPERM 锁 bin）
node test/render-panel.mjs out.html dark   # 静态预览（light | dark | offline）
node test/verify-load-save.mjs            # 真机：启动游戏 + 读档
node test/verify-load-save.mjs --existing # 游戏已开，仅验证读档
```

- 离线冒烟依赖 `node_modules/@deepseek-ai/dsh-tools` 的本地 stub；实际部署由 dsh 宿主提供。
- 在 dsh 里验证：
  ```bash
  dsh plugin --profile <name> add link:/path/to/dsh-junimo
  dsh --profile <name> --dump-config | grep -A8 junimo
  dsh --profile <name> --no-open      # 出现 "entries did not activate" 即为异常
  ```

## 同步内置 exe

```bash
node scripts/sync-binary.mjs            # 取 Junimo-MCP 最新 release
node scripts/sync-binary.mjs v3.4.1     # 或锁定指定 tag
```

脚本下载 exe 与官方 SHA-256，本地校验通过才覆盖 `bin/`，并更新 `bin/BUNDLED_VERSION`。
下载 TLS 断开时（本机偶发）可从本地已校验的 `junimo-mcp/release/v3/` 复制，
再手动写 `.sha256` 与 `BUNDLED_VERSION`——**前提是 hash 与 Release digest 一致**。
完成后 `git add bin/` 并提交，同时更新四语 README 里写的版本号。

## 发版 / 提交

- 仓库默认 **public**，无 tag 流程：改 `package.json` 版本 + 写 `CHANGELOG.md` →
  跑三套离线测试 → `git add` / `commit` / `push`。
- 版本号与四语 README、CHANGELOG、内置 exe 版本是四个独立同步点，别只改一处。
- 引用执行器版本时写实际版本（当前 JunimoBridge **0.4.0**、Junimo-MCP **3.4.0**）。
- 文档里「平台支持」要区分清楚：JunimoBridge 的虚拟输入是进程内 Harmony 补丁（可移植），
### 发布到 npm

包名 `dsh-junimo`（2026-11 确认未被占用）。只有**这个包**发 npm ——
Junimo-MCP 是 OCaml 单 exe（要用就得造一层二进制分发壳），JunimoBridge 是 SMAPI mod（该走 Nexus / Thunderstore），两者都不适合 npm。

```bash
node scripts/sync-binary.mjs v3.4.1    # 1. 先同步内置 exe（版本要一起提）
# 2. 改 package.json 版本 + CHANGELOG + 四语 README 里的版本号
npm publish                            # 3. 发布（prepublishOnly 会守门）
```

- **守门脚本** `scripts/prepublish.mjs`（`prepublishOnly` 自动跑）：校验 exe 的 SHA-256 与 `bin/junimo-mcp.exe.sha256` 一致、
  `BUNDLED_VERSION` 形状、必需文件齐全、`files` 白名单覆盖到、`publishConfig.registry` 指向 npmjs，并在 Windows 上跑一遍 smoke。
  任何一项不过就中止 —— **npm 版本发出去不能撤回**，这道门比事后道歉便宜。
- **本机默认 registry 是 npmmirror**，所以 `package.json` 里钉了 `publishConfig.registry`，`npm publish` 不会被镜像源劫走；
  但 `npm login` 要显式指定 `--registry https://registry.npmjs.org`，否则 token 记在镜像名下、发布时仍报 ENEEDAUTH。
- ⚠️ **发布必须用带 2FA bypass 的 granular token**：账号开了 2FA 时，普通 token 会 403（"granular access token with bypass 2fa enabled is required"），
  交互式 2FA 在无人值守的自动化里根本发不动。在 npmjs.com 建 token 时勾上 **Bypass two-factor authentication**。
- 首次发布会先落下 `0.0.0-stage` 的占位版、几秒后才把 `latest` 指到真版本；期间 `npm view <pkg> version` 可能读到占位值，别当成失败。
- ⚠️ **国内机器装新版的两个坑**：①`pnpm-lock.yaml` 会钉住已装版本 —— `pnpm install` 和应用内「卸载重装」都不会在 semver 范围内升级，
  得 `pnpm update dsh-junimo` 才会重新解析；②镜像源（npmmirror）同步新版本有延迟（实测 0.4.3 发布十几分钟后镜像仍是 0.4.2），
  这时要直连 `pnpm add dsh-junimo@<版本> --registry https://registry.npmjs.org`。`junimo_doctor` 末尾的版本脚注会指明是哪种情况。
- ⚠️ **发布后立刻催一次 npmmirror 同步**（0.5.0 踩到）：desktop profile 把 dsh-junimo 钉成了精确 `0.5.0`，而镜像一天后仍是 0.4.7 ——
  pnpm 每次 `add` 别的插件都会**重新解析整棵依赖树**，撞上不存在的版本就整个失败，
  表现成「装其他插件时报 No matching version found for dsh-junimo@0.5.0」。不是我们的插件影响了别人，是镜像滞后。
  ```bash
  curl -X PUT https://registry.npmmirror.com/-/package/dsh-junimo/syncs   # → 201 {ok:true,state:"waiting"}
  ```
  十几秒后 `npm view dsh-junimo@<新版> version --registry https://registry.npmmirror.com` 能读到就说明好了（不行就等一会再查）。
  在此之前，装插件可加 `--registry https://registry.npmjs.org`（插件管理器 install_bundle 也有 registry 参数）。
- 包页面：https://www.npmjs.com/package/dsh-junimo
- 发布后记得把四语 README 的安装说明改成 `dsh plugin add dsh-junimo`（github 那条留作兜底）。

  Win32 只用于 `/focus`；`keybd_event` / `mouse_event` 是 NagiBridge-Remix 的实现。