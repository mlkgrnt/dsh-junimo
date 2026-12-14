---
name: junimo
description: 用 43 个 mcp__junimo__* 工具操控《星露谷物语》里的角色——感知、移动、农活、社交、节日、生计。包含时序纪律与已知边界。
whenToUse: 用户想让 AI 玩星露谷、做农活、查看角色状态、送礼社交、参加节日，或排查"游戏连不上 / 动作没反应"时。
---

# 星露谷（junimo）

43 个工具由 `junimo-mcp.exe` 提供，经 dsh 的 mcp-client 桥接，名字形如 `mcp__junimo__get_state`。

完整参考（工具速查表、十条铁律、常见错误、已知边界）在技能目录外的长文档里：

`reference/game-semantics.md`（相对本插件包根；绝对路径见系统提示词里的「星露谷物语操作」段）

## 最短可用流程

1. `junimo_doctor` —— 一次看清 exe / 端口 / 存档 / SMAPI 哪一环没接上
2. 没开局：`junimo_game_launch` → `junimo_load_save`
3. `mcp__junimo__get_state` —— 确认角色状态与时间
4. 干活：`look` → `water`/`harvest`/`till`/`plant`（用区域参数，别逐格）；收完想续种用 `replant`，推一天用 `daily_routine`；要"看起来像人走路"（录制/演示）给 `go_to` 传 `paceMs:200`
   钓鱼：`fishing`（带 radius 找钓点）→ `fish`（全自动）；`fish` 回执分 `won` / `delivered` / `directCatch`，别拿进度当成果
5. 收尾：`resume_time`（若冻结过）→ `mcp__junimo__sleep`（**唯一落盘方式**）

## 三条最容易翻车的

- 不 `sleep` 就结束 = 当天进度全丢。
- 别再为「窗口没聚焦」先 `junimo_focus`：JunimoBridge ≥0.3.0 起后台操控默认开，最小化也能用；但游戏时间照常走，长挂机先 `pause_time`。
- 剧情不会自动跳过；`story choose` 内部已做两段式，不要补第二发点击。
- **别并发发游戏动作**：MCP 那 43 个工具在 exe 的 stdio 循环里天然串行，但"发出去两个"仍然会让你读到的状态与直觉不符——等一个返回再发下一个。4 个原生工具（doctor/focus/game_launch/load_save）已在插件内串行排队，可以和它们混用，但同样不要指望并行。