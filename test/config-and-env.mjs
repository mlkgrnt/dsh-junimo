/**
 * `配置 schema + 环境诊断 + 存档列表` 的离线校验。
 *
 * 跑法：node test/config-and-env.mjs
 */

import { strict as assert } from 'node:assert'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Config, CONFIG_DEFAULTS, normalizeApiUrl, readConfig } from '../src/config.js'
import { compareVersions, environmentFacts, parseVersion, satisfiesVersion } from '../src/environment.js'
import { listSaves } from '../src/routes.js'
import { resolvePaths } from '../src/paths.js'

/* ---------- 1. Config schema 形状 ---------- */
assert.equal(Config.type, 'object')
for (const key of ['gameDir', 'exePath', 'apiUrl', 'autoLaunch']) {
  assert.ok(Config.dict[key] !== undefined, `Config 缺字段 ${key}`)
  assert.equal(Config.dict[key].meta.volatile, true, `${key} 必须是 volatile：否则改配置会重挂插件`)
}
assert.equal(CONFIG_DEFAULTS.autoLaunch, false, '自动启动默认必须是关')

const validated = Config['~standard'].validate({})
assert.ok(validated.value !== undefined)
assert.equal(typeof validated.value.gameDir.get, 'function', 'volatile 字段应能 .get()')
assert.equal(validated.value.gameDir.get(), '')
assert.equal(validated.value.autoLaunch.get(), false)

// 非法类型必须被 schema 拒绝（不然配置页能存进脏数据）
const invalid = Config['~standard'].validate({ autoLaunch: 'yes' })
assert.ok(invalid.issues !== undefined && invalid.issues.length > 0, 'autoLaunch 非布尔应校验失败')

/* ---------- 2. readConfig 读 Volatile 与普通对象 ---------- */
const vol = Config['~standard'].validate({ gameDir: '  "D:\\SDV"  ', exePath: "'C:\\j.exe'", apiUrl: 'localhost:7850/', autoLaunch: true }).value
const cfg = readConfig(vol)
assert.equal(cfg.gameDir, 'D:\\SDV', '应去掉外引号与首尾空白')
assert.equal(cfg.exePath, 'C:\\j.exe')
assert.equal(cfg.apiUrl, 'http://localhost:7850', '应补 http:// 并去尾斜杠')
assert.equal(cfg.autoLaunch, true)
const plain = readConfig({ gameDir: 'x' })
assert.equal(plain.gameDir, 'x')
assert.equal(plain.autoLaunch, false)
assert.equal(normalizeApiUrl('', 'http://localhost:7850'), 'http://localhost:7850')

/* ---------- 3. paths 读配置（配置优先于 env） ---------- */
const p1 = resolvePaths({ gameDir: 'Z:\\not-exist\\Stardew Valley', exePath: 'Z:\\not-exist\\junimo-mcp.exe', apiUrl: 'http://localhost:9999/', autoLaunch: true })
assert.equal(p1.gameDir, 'Z:\\not-exist\\Stardew Valley', '配置页写的游戏目录必须优先（哪怕不存在）')
assert.equal(p1.gameDirSource, 'config')
assert.equal(p1.exe, 'Z:\\not-exist\\junimo-mcp.exe')
assert.equal(p1.exeExists, false, '不存在的配置路径要如实报不存在')
assert.equal(p1.exeSource, 'config')
assert.equal(p1.apiUrl, 'http://localhost:9999')
assert.equal(p1.apiUrlSource, 'config')
assert.equal(p1.autoLaunch, true)
const p2 = resolvePaths({})
assert.equal(p2.autoLaunch, false)
assert.equal(p2.apiUrlSource, process.env.STARDEW_API_URL ? 'env' : 'default')
assert.ok(p2.gameDirCandidates.length > 0)

/* ---------- 4. 版本比较 / semver range ---------- */
assert.equal(compareVersions('0.3.0-rc.2', '0.3.0'), -1)
assert.equal(compareVersions('0.4.0-alpha.1', '0.3.0-rc.5'), 1)
assert.equal(compareVersions('1.2.3', '1.2.3'), 0)
assert.ok(parseVersion('0.4.0-alpha.1').prerelease.join('.') === 'alpha.1')
assert.equal(parseVersion('nope'), undefined)
const range = '^0.3.0-rc.2 || ^0.4.0-alpha.1'
assert.equal(satisfiesVersion('0.3.0-rc.2', range), true)
assert.equal(satisfiesVersion('0.4.0-alpha.1', range), true)
assert.equal(satisfiesVersion('0.4.0-rc.1', range), true, '0.4.0-rc.1 也要在兼容范围内（desktop 已升级到 rc）')
assert.equal(satisfiesVersion('0.4.1', range), true)
assert.equal(satisfiesVersion('0.5.0', range), false)
assert.equal(satisfiesVersion('0.3.0-rc.1', range), false)
assert.equal(satisfiesVersion('garbage', range), undefined)

/* ---------- 5. 环境事实（本机可读插件版本；DSH 版本可能读不到） ---------- */
const facts = environmentFacts()
assert.equal(facts.pluginVersion, JSON.parse(await (await import('node:fs/promises')).readFile(new URL('../package.json', import.meta.url), 'utf8')).version)
assert.equal(typeof facts.enginesDsh, 'string')
assert.equal(environmentFacts({ profileContext: { runtimeVersion: '0.4.0-alpha.1' } }).dshVersion, '0.4.0-alpha.1')
assert.equal(environmentFacts({ profileContext: { runtimeVersion: '0.4.0-alpha.1' } }).compatible, true)
assert.equal(environmentFacts({ profileContext: { runtimeVersion: '0.9.0' } }).compatible, false)

/* ---------- 6. listSaves：按 mtime 倒序 = 游戏读档界面顺序 ---------- */
const tmp = mkdtempSync(join(tmpdir(), 'junimo-saves-'))
try {
  const root = join(tmp, 'StardewValley', 'Saves')
  mkdirSync(join(root, 'old_farmer'), { recursive: true })
  mkdirSync(join(root, 'new_farmer'), { recursive: true })
  writeFileSync(join(root, 'old_farmer', 'SaveGameInfo'), '<Farmer><name>Old</name></Farmer>')
  writeFileSync(join(root, 'new_farmer', 'SaveGameInfo'), '<Farmer><name>New &amp; Shiny</name></Farmer>')
  const now = Date.now()
  const fs = await import('node:fs')
  fs.utimesSync(join(root, 'old_farmer'), new Date(now - 100000), new Date(now - 100000))
  fs.utimesSync(join(root, 'new_farmer'), new Date(now), new Date(now))
  const saves = listSaves(tmp)
  assert.equal(saves.length, 2)
  assert.equal(saves[0].name, 'New & Shiny', 'slot 0 应是最近写的存档')
  assert.equal(saves[0].slot, 0)
  assert.equal(saves[1].name, 'Old')
  assert.equal(saves[1].slot, 1)
} finally {
  rmSync(tmp, { recursive: true, force: true })
}

console.log('config-and-env: 全部断言通过')
