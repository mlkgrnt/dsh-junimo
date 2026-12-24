/**
 * dsh-junimo 插件入口。
 *
 * 它本身不实现任何游戏逻辑——43 个工具全部来自 junimo-mcp.exe，由
 * `@deepseek-ai/dsh-mcp-client` 桥接成 `mcp__junimo__*`。本插件负责几件
 * mcp-client 管不到的事：
 *
 *   1. 提供 `junimoPaths` 服务，让 patch 里的 `!!js` 能拿到 exe / skill 的绝对路径
 *   2. 往系统提示词注入「星露谷操作纪律」，防止模型重踩时序与存档的坑
 *   3. 注册 4 个原生工具：doctor、聚焦、启动、进档（mod 在游戏内，够不到这些）
 *   4. 提供设置页 / 配置页的数据面：doctor 摘要与启动 / 进档 / 暂停时钟按钮
 *
 * @module dsh-junimo
 */

import { defineTool } from '@deepseek-ai/dsh-tools'
import { actionLaunch, actionLoadSave, serial } from './actions.js'
import { Config, readConfig } from './config.js'
import { runDoctor } from './doctor.js'
import { focusGameWindow, requireWindows } from './game.js'
import { resolvePaths } from './paths.js'
import { registerJunimoRoutes } from './routes.js'

export const name = 'junimo'

/** 提示词纪律要落进 systemPrompt，工具要落进 tools。 */
export const inject = ['tools', 'systemPrompt']

/** 插件配置 schema（4 个 volatile 字段）。DSH 的配置表单靠这个导出发现本插件可配置。 */
export { Config }

/** 文本工具结果的统一渲染。 */
const textOutput = {
  schema: { type: 'string' },
  render: (_args, value) => [{ type: 'text', text: value }],
}

function rulesText(exeExists, apiUrl, referenceDir) {
  const bridge = exeExists
    ? '星露谷工具已挂载：调用名为 `mcp__junimo__<工具名>`（如 mcp__junimo__get_state）。'
    : '星露谷工具**未挂载**：找不到 junimo-mcp.exe。先调 `junimo_doctor` 看缺什么，别假装能操作游戏。'

  return `## 星露谷物语操作

${bridge} 数据流：工具 → junimo-mcp.exe → HTTP(${apiUrl}) → JunimoBridge mod（7850）→ 游戏。翻译时序、游戏侧校验、失败回滚都在服务器里，你只管调工具。

先跑 \`junimo_doctor\` 再动手（一次看清 exe / 端口 / 存档 / SMAPI 哪一环没接上）。

纪律（违反会丢进度）：

1. **收尾必睡**。只有 \`sleep\` 会存档；干完活不睡就结束 = 当天全部回滚。要么 sleep，要么明确告诉用户「尚未存档」。
2. **别自己加延时、别连发动作**。每次调用会阻塞到动作真正发生（含 ~550ms 的生效帧回读）。报成功 = 游戏里真发生了，报错 = 真没发生，按文案处理，不要"再多试几下"。
3. **动作被挡先看报错**。带选项的问题框 / 商店 / 箱子会直接把原文和带序号选项写进报错，一步 \`menu_click {"option":N}\` 即可；无选项对话已自动按掉，不用管。
4. **剧情永不自动跳过**。想看就用 \`story\`（read/next/choose/skip）；\`choose\` 内部是两段式（先登记再真实点击），不用你补第二发。
5. **窗口最小化也能操作**（JunimoBridge ≥0.3.0 默认开），不必先 \`junimo_focus\`；只有排查焦点问题、或用旧执行器时才需要它。注意最小化时游戏时间照常流逝，长时间挂机仍要 \`pause_time\`。
6. **长时间挂机先 \`pause_time\`**，收尾 \`resume_time\`；现实约 12 分钟游戏内就走到凌晨 2:00 晕倒扣钱。
7. **移动失败别硬刚**：\`go_to\` 报寻路失败就是真到不了（不会给你穿墙）；报「已到达目标附近」= 目标格站不住，视为到达。
8. **批量农活用 \`till\`/\`plant\`/\`water\`/\`harvest\` 的区域参数**，不要一格一格调；动手前 \`get_inventory\` 确认背包有空位。
9. 多数工具的返回末尾都带 \`── [..]\` 状态速报，日常查询可以省掉一次 \`get_state\`。

完整语义（43 个工具速查表、部署步骤、踩过的坑）在 \`${referenceDir}\\game-semantics.md\`，需要时直接读。`
}

/**
 * 配置热更新后，让依赖 `junimoPaths` 的条目重新求值 `!!js` 表达式。
 *
 * 只改 `ctx.junimoPaths` 的值不会自动重新插值：`!!js ctx.junimoPaths.exe`
 * 的求值结果在 fiber 配置里缓存着。需要让那些 fiber 用「当前服务值」重新
 * resolveConfig —— `fiber.restart()` 正是做这件事（reload 时会再走 loader 的
 * internal/config 插值钩子）。
 */
async function restartJunimoDependents(ctx) {
  const loader = typeof ctx.get === 'function' ? ctx.get('loader') : undefined
  if (loader === undefined || typeof loader.entries !== 'function') return
  const own = ctx.fiber
  for (const entry of loader.entries()) {
    const fiber = entry.fiber
    if (fiber === undefined || fiber === null || fiber === own) continue
    if (!(fiber.inject && 'junimoPaths' in fiber.inject)) continue
    try {
      await fiber.restart()
    } catch (error) {
      ctx.logger?.warn?.('junimo: 重新加载依赖配置的条目失败：', error)
    }
  }
}

export function apply(ctx, config) {
  const cfg = readConfig(config)
  // 就地更新：路由闭包、提示词的 text 函数都读同一个对象。
  const paths = resolvePaths(cfg)

  // patch 里的 mcp-client 行与 skill provider 行都 inject 了这个服务，
  // 所以 exe / skill 目录只在这里算一次。
  ctx.provide('junimoPaths', paths)

  // 设置页动作后的即时状态：暂停/恢复 / 启动。只在本进程里记住（重启后 null）。
  const state = { timeFrozen: null }

  // 季历面板、设置页快照、设置页动作。**不放进顶层 inject**：headless / tui
  // profile 没有 webServer，那样整个插件（含 43 个工具的提示词）都会激活不了。
  // 按需注入时缺服务只是这一条不起作用。
  ctx.inject(['webServer'], scoped => {
    scoped.effect(
      () => registerJunimoRoutes(scoped.webServer, paths, ctx, state),
      'junimo: panel + settings routes',
    )
  })

  ctx.systemPrompt.section({
    name: 'junimo:rules',
    order: 9000,
    // 函数形式：配置热更新后 apiUrl / exe 状态会跟着变。
    text: () => rulesText(paths.exeExists, paths.apiUrl, paths.referenceDir),
  })

  // 配置热更新（volatile 字段）：重建 paths → 通知依赖者重新插值。
  if (typeof ctx.on === 'function') {
    ctx.on('loader/volatile-update', () => {
      const before = JSON.stringify([paths.exe, paths.apiUrl, paths.gameDir, paths.skillDir])
      const next = resolvePaths(readConfig(config))
      Object.assign(paths, next)
      const changed = before !== JSON.stringify([paths.exe, paths.apiUrl, paths.gameDir, paths.skillDir])
      try {
        if (typeof ctx.set === 'function') ctx.set('junimoPaths', paths)
      } catch (error) {
        ctx.logger?.warn?.('junimo: 更新 junimoPaths 失败：', error)
      }
      // 只改了 autoLaunch 这类与路径无关的字段时，不必打乱依赖者。
      if (changed) void Promise.resolve().then(() => restartJunimoDependents(ctx))
    })
  }

  // 「自动启动」：DSH 起来后（插件激活时）如果开着这个开关、端口又没人听，
  // 就拉起游戏。默认 false，用户显式打开才做。
  if (cfg.autoLaunch) {
    const schedule = () => {
      const timer = setTimeout(() => {
        void actionLaunch(paths).then((res) => {
          if (!res.ok) ctx.logger?.warn?.('junimo: 自动启动失败：' + res.message)
        })
      }, 2500)
      // Node 的 timer 不该拖住宿主退出。
      if (typeof timer.unref === 'function') timer.unref()
      return () => clearTimeout(timer)
    }
    if (typeof ctx.effect === 'function') ctx.effect(schedule, 'junimo: auto launch')
    else schedule()
  }

  ctx.tools.register(
    defineTool({
      name: 'junimo_doctor',
      description:
        '诊断星露谷链路：exe 是否存在、7850 端口是否在听、mod 是否响应、是否已进档、游戏目录/SMAPI/mod 文件是否就位、SMAPI 日志有无报错，以及环境（DSH 版本 / 插件版本 / engines.dsh 兼容性）。只读，不修任何东西。开始操作游戏前先跑这个。',
      parameters: {},
      output: textOutput,
      async execute() {
        return await serial(() => runDoctor(paths, { ctx }))
      },
    }),
  )

  ctx.tools.register(
    defineTool({
      name: 'junimo_focus',
      description:
        '把星露谷窗口切到前台。JunimoBridge >=0.3.0 起后台操控默认开启，窗口最小化时 MCP 照样能操控，日常不必调用；只在排查焦点问题、或用旧执行器（NagiBridge）时才需要。',
      parameters: {},
      output: textOutput,
      async execute() {
        const blocked = requireWindows()
        if (blocked) return blocked
        return await serial(async () => {
          const res = await focusGameWindow()
          return res.ok ? `已聚焦：${res.detail}` : `聚焦失败：${res.detail}`
        })
      },
    }),
  )

  ctx.tools.register(
    defineTool({
      name: 'junimo_game_launch',
      description:
        '启动游戏（用 StardewModdingAPI.exe，不是 Steam——走 Steam 加载不到 mod），然后等 7850 响应。游戏已在跑时不会重复启动。',
      parameters: {
        waitSeconds: {
          type: 'number',
          description: '等待 mod 响应的上限秒数，默认 90',
        },
      },
      output: textOutput,
      async execute(args) {
        const res = await actionLaunch(paths, args?.waitSeconds)
        return res.message
      },
    }),
  )

  ctx.tools.register(
    defineTool({
      name: 'junimo_load_save',
      description:
        '进入存档：聚焦窗口 → 在标题界面点 Load → 点存档格 → 轮询直到 worldReady。已进档时直接返回。失败会整轮重试（点击的难点是淡入时机，不是坐标）。',
      parameters: {
        slot: {
          type: 'number',
          description: '存档格序号，0 = 第一个存档，默认 0',
        },
        timeoutSeconds: {
          type: 'number',
          description: '每次尝试等待 worldReady 的秒数，默认 40',
        },
      },
      output: textOutput,
      async execute(args) {
        const res = await actionLoadSave(paths, args?.slot, args?.timeoutSeconds)
        return res.message
      },
    }),
  )
}
