/**
 * 插件配置（在「插件 → dsh-junimo → 设置」里可改）。
 *
 * 四个字段都是 `.volatile()`：DSH 0.4 的配置表单只展示 volatile 字段，改动走
 * `loader/volatile-update` 事件、不重挂载插件。值从 `Volatile<T>` 引用里用 `.get()` 读。
 *
 * @module dsh-junimo/config
 */

import Schema from '@deepseek-ai/schemastery'

/** 没填时用的默认值。apiUrl 必须 localhost：127.0.0.1 会被 Windows HTTP.sys 拒。 */
export const CONFIG_DEFAULTS = Object.freeze({
  gameDir: '',
  exePath: '',
  apiUrl: '',
  autoLaunch: false,
})

/**
 * Config schema。
 *
 * @remark 字段顺序就是配置页里的显示顺序；description 会出现在表单标签旁。
 */
export const Config = Schema.object({
  gameDir: Schema.string()
    .default(CONFIG_DEFAULTS.gameDir)
    .description('游戏目录（含 Stardew Valley.exe）。留空 = 自动探测。')
    .volatile(),
  exePath: Schema.string()
    .default(CONFIG_DEFAULTS.exePath)
    .description('junimo-mcp.exe 路径。留空 = 用随包内置的那份。')
    .volatile(),
  apiUrl: Schema.string()
    .default(CONFIG_DEFAULTS.apiUrl)
    .description('JunimoBridge 桥地址。留空 = 用 STARDEW_API_URL，否则 http://localhost:7850。')
    .volatile(),
  autoLaunch: Schema.boolean()
    .default(CONFIG_DEFAULTS.autoLaunch)
    .description('DSH 启动时自动拉起游戏（端口已在监听则跳过）。')
    .volatile(),
})

/** 去掉首尾空白与很多人从资源管理器复制来的外层引号。 */
function cleanPath(raw) {
  let value = typeof raw === 'string' ? raw.trim() : ''
  if (value.length >= 2 && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))) {
    value = value.slice(1, -1).trim()
  }
  return value
}

/**
 * 桥地址规范化：补 http://、去掉末尾斜杠。
 * 空串不是「用默认」而是「未配置」→ 回落到 STARDEW_API_URL，再回落到 localhost:7850。
 */
export function normalizeApiUrl(raw, fallback = 'http://localhost:7850') {
  let value = typeof raw === 'string' ? raw.trim() : ''
  if (value === '') return fallback
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) value = 'http://' + value
  return value.replace(/\/+$/, '')
}

/**
 * 把 cordis 的有效配置（每个字段是 Volatile 引用）读成普通对象。
 * 也接受普通对象（测试 / 旧调用），字段缺省回落到默认值。
 */
export function readConfig(config) {
  const pick = (key) => {
    const field = config === null || config === undefined ? undefined : config[key]
    if (field !== null && typeof field === 'object' && typeof field.get === 'function') return field.get()
    return field === undefined || field === null ? CONFIG_DEFAULTS[key] : field
  }
  return {
    gameDir: cleanPath(pick('gameDir')),
    exePath: cleanPath(pick('exePath')),
    // 空串保持空（resolvePaths 里再回落到 STARDEW_API_URL / localhost:7850）。
    apiUrl: normalizeApiUrl(typeof pick('apiUrl') === 'string' ? pick('apiUrl') : '', ''),
    autoLaunch: pick('autoLaunch') === true,
  }
}

export default Config
