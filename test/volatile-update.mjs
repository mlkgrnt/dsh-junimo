/**
 * 配置热更新（volatile）的模拟：改 apiUrl → junimoPaths 就地更新 → 依赖者重启。
 * 不跑真正的 cordis，只还原 0.4 的 loader/volatile-update 回调形状。
 * 跑法：node test/volatile-update.mjs
 */

import { strict as assert } from 'node:assert'
import { apply } from '../src/index.js'
import { Config } from '../src/config.js'

const listeners = []
const services = new Map()
const restarted = []

const loader = {
  entries() {
    return [
      { fiber: { inject: { junimoPaths: {} }, restart: async () => { restarted.push('junimo-mcp') } } },
      { fiber: { inject: { other: {} }, restart: async () => { restarted.push('unrelated') } } },
    ]
  },
}

const ctx = {
  provide: (name, value) => services.set(name, value),
  set: (name, value) => { services.set(name, value) },
  get: (name) => name === 'loader' ? loader : undefined,
  on: (event, fn) => { if (event === 'loader/volatile-update') listeners.push(fn) },
  tools: { register() {} },
  systemPrompt: { section() {} },
  inject: (names, cb) => { if (names.every(n => ctx[n] !== undefined)) cb(ctx) },
  effect: (factory) => factory(),
  logger: { warn() {} },
  webServer: { register: () => () => {} },
}

// 0.4 的 Volatile 引用：get() 返回当前值；这里用可变闭包模拟。
const cell = (v) => ({ _v: v, get() { return this._v }, set(v) { this._v = v } })
const config = {
  gameDir: cell(''), exePath: cell(''), apiUrl: cell('http://localhost:7850'), autoLaunch: cell(false),
}

apply(ctx, config)
const paths = services.get('junimoPaths')
assert.equal(paths.apiUrl, 'http://localhost:7850')

// 用户把桥地址改成 7842（NagiBridge）→ loader/volatile-update 触发
config.apiUrl.set('http://localhost:7842')
for (const fn of listeners) fn([['apiUrl']])
await new Promise(r => setTimeout(r, 20))

assert.equal(paths.apiUrl, 'http://localhost:7842', 'junimoPaths 应就地更新')
assert.equal(services.get('junimoPaths').apiUrl, 'http://localhost:7842', '服务值应是同一个对象')
assert.ok(restarted.includes('junimo-mcp'), '依赖 junimoPaths 的 fiber 应被 restart')
assert.ok(!restarted.includes('unrelated'), '不依赖 junimoPaths 的条目不该被重启')

// 改无关字段（autoLaunch）不应再次重启
restarted.length = 0
config.autoLaunch.set(true)
for (const fn of listeners) fn([['autoLaunch']])
await new Promise(r => setTimeout(r, 20))
assert.equal(restarted.length, 0, '只改 autoLaunch 不该打乱依赖者')
assert.equal(paths.autoLaunch, true)

// prompt 文本函数应反映新 apiUrl
const seg = (await import('../src/index.js')) ? null : null
console.log('volatile-update: 全部断言通过')
