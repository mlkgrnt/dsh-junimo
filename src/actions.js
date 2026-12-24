/**
 * 宿主动作：启动 / 进档 / 暂停时钟 / 恢复时钟。
 *
 * 原生工具（junimo_game_launch、junimo_load_save）与设置页的按钮**共用这一份实现**
 * ——两边行为必须一致，不能一个走队列一个不走。
 *
 * @module dsh-junimo/actions
 */

import { apiPost, probePort, splitApiUrl } from './api.js'
import { launchGame, loadSave, requireWindows } from './game.js'

// 原生工具串行化。
//
// 为什么需要：V4.1-Flash-1214 起模型会**并发**发起多个工具调用。MCP 那 43 个工具是安全的
// （junimo-mcp 的 stdio 循环一次只处理一条消息），但这 4 个原生工具跑在宿主进程里——
// 两个同时进来会互相打断（典型：load_save 正在等 worldReady，另一边 game_launch 又去拉进程）。
// 这个队列只约束本插件自己的动作，不影响宿主其它工具。
let nativeQueue = Promise.resolve()

export function serial(fn) {
  const run = nativeQueue.then(fn, fn)
  nativeQueue = run.then(
    () => {},
    () => {},
  )
  return run
}

/** "600" → "06:00" */
function clockText(timeOfDay) {
  const n = Number(timeOfDay)
  if (!Number.isFinite(n)) return undefined
  const h = Math.floor(n / 100)
  const m = Math.floor(n % 100)
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

/** @returns {Promise<{ok: boolean, message: string}>} */
export async function actionLaunch(paths, waitSeconds = 90) {
  const blocked = requireWindows()
  if (blocked) return { ok: false, message: blocked }
  return await serial(async () => {
    const { host, port } = splitApiUrl(paths.apiUrl)
    if (await probePort(host, port)) {
      return { ok: true, message: `${port} 已经在监听，游戏应该已经在跑了（worldReady 用 junimo_doctor 看）。不重复启动。` }
    }
    const seconds = typeof waitSeconds === 'number' && Number.isFinite(waitSeconds) ? waitSeconds : 90
    const res = await launchGame(paths, seconds * 1000)
    return res.ok
      ? { ok: true, message: `启动成功：${res.detail}` }
      : { ok: false, message: `启动失败：${res.detail}` }
  })
}

/** @returns {Promise<{ok: boolean, message: string}>} */
export async function actionLoadSave(paths, slot = 0, timeoutSeconds = 40) {
  const blocked = requireWindows()
  if (blocked) return { ok: false, message: blocked }
  return await serial(async () => {
    const safeSlot = typeof slot === 'number' && Number.isInteger(slot) && slot >= 0 ? slot : 0
    const timeout = (typeof timeoutSeconds === 'number' && Number.isFinite(timeoutSeconds) ? timeoutSeconds : 40) * 1000
    const res = await loadSave(paths, safeSlot, timeout)
    return { ok: res.ok === true, message: res.ok ? res.detail : `进档失败：${res.detail}` }
  })
}

/** 冻住游戏时钟（mod 侧：时间不再推进，角色仍可活动）。 */
export async function actionPause(paths) {
  return await serial(async () => {
    const res = await apiPost(paths.apiUrl, '/pause', {}, 5000)
    if (res.ok !== true) {
      return { ok: false, message: `暂停失败：${res.error ?? '游戏没有响应'}` }
    }
    const at = res.data && res.data.frozenAt !== undefined ? clockText(res.data.frozenAt) : undefined
    return { ok: true, message: at ? `时钟已暂停（冻在 ${at}）` : '时钟已暂停' }
  })
}

/** 恢复被暂停的游戏时钟。 */
export async function actionResume(paths) {
  return await serial(async () => {
    const res = await apiPost(paths.apiUrl, '/resume', {}, 5000)
    if (res.ok !== true) {
      return { ok: false, message: `恢复失败：${res.error ?? '游戏没有响应'}` }
    }
    return { ok: true, message: '时钟已恢复' }
  })
}

/** 设置页按钮 → 统一入口。未知 action 明确报错，别静默成功。 */
export async function runAction(paths, action, payload = {}) {
  if (action === 'launch') return await actionLaunch(paths, payload.waitSeconds)
  if (action === 'load_save') return await actionLoadSave(paths, payload.slot, payload.timeoutSeconds)
  if (action === 'pause') return await actionPause(paths)
  if (action === 'resume') return await actionResume(paths)
  return { ok: false, message: `未知操作：${String(action)}` }
}
