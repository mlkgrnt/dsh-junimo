/**
 * 「环境」诊断：DSH 运行时版本、本插件版本、engines.dsh 兼容性。
 *
 * DSH 0.4 起 `ctx.profileContext.runtimeVersion` 是权威版本号；0.3 的 profileContext
 * 没有这个字段，只能从安装目录 / 命令行入口的 package.json 兜底。
 *
 * @module dsh-junimo/environment
 */

import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { packageRoot } from './paths.js'

/** x.y.z[-pre] 解析失败返回 undefined。 */
export function parseVersion(value) {
  if (typeof value !== 'string') return undefined
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(value.trim())
  if (m === null) return undefined
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    prerelease: m[4] === undefined ? [] : m[4].split('.').map(part => (/^\d+$/.test(part) ? Number(part) : part)),
  }
}

/** semver 优先级比较（含预发布标识符）。a>b → 1，相等 0，a<b → -1。 */
export function compareVersions(a, b) {
  const pa = typeof a === 'string' ? parseVersion(a) : a
  const pb = typeof b === 'string' ? parseVersion(b) : b
  if (pa === undefined || pb === undefined) return 0
  for (const key of ['major', 'minor', 'patch']) {
    if (pa[key] !== pb[key]) return pa[key] > pb[key] ? 1 : -1
  }
  const la = pa.prerelease
  const lb = pb.prerelease
  if (la.length === 0 && lb.length === 0) return 0
  if (la.length === 0) return 1
  if (lb.length === 0) return -1
  for (let i = 0; i < Math.max(la.length, lb.length); i += 1) {
    if (i >= la.length) return -1
    if (i >= lb.length) return 1
    const x = la[i]
    const y = lb[i]
    if (x === y) continue
    const xn = typeof x === 'number'
    const yn = typeof y === 'number'
    if (xn && yn) return x > y ? 1 : -1
    if (xn !== yn) return xn ? -1 : 1
    return x > y ? 1 : -1
  }
  return 0
}

function bumpUpper(v) {
  if (v.major > 0) return { major: v.major + 1, minor: 0, patch: 0, prerelease: [0] }
  if (v.minor > 0) return { major: 0, minor: v.minor + 1, patch: 0, prerelease: [0] }
  return { major: 0, minor: 0, patch: v.patch + 1, prerelease: [0] }
}

function satisfiesComparator(version, token) {
  if (token === '' || token === '*' || token === 'x') return true
  let op = '='
  let rest = token
  const m = /^(>=|<=|>|<|=|\^|~)?\s*(.+)$/.exec(token)
  if (m !== null) {
    op = m[1] ?? '='
    rest = m[2].trim()
  }
  const parsed = parseVersion(rest)
  if (parsed === undefined) return undefined
  if (op === '^' || op === '~') {
    const upper = op === '^' ? bumpUpper(parsed) : { major: parsed.major, minor: parsed.minor + 1, patch: 0, prerelease: [0] }
    return compareVersions(version, parsed) >= 0 && compareVersions(version, upper) < 0
  }
  const c = compareVersions(version, parsed)
  if (op === '>=') return c >= 0
  if (op === '>') return c > 0
  if (op === '<=') return c <= 0
  if (op === '<') return c < 0
  return c === 0
}

/**
 * 判断版本是否满足 semver range（支持 `||`、比较符、^、~；空格分隔的区间取交集）。
 * 解析不了就返回 undefined（「不知道」而不是「不兼容」）。
 */
export function satisfiesVersion(version, range) {
  if (typeof version !== 'string' || typeof range !== 'string' || range.trim() === '') return undefined
  if (parseVersion(version) === undefined) return undefined
  const branches = range.split('||').map(part => part.trim()).filter(Boolean)
  if (branches.length === 0) return undefined
  let known = false
  for (const branch of branches) {
    const tokens = branch.split(/\s+/).filter(Boolean)
    let all = true
    let parsedAny = false
    for (const token of tokens) {
      const res = satisfiesComparator(version, token)
      if (res === undefined) { all = true; continue }
      parsedAny = true
      if (!res) all = false
    }
    if (parsedAny) known = true
    if (all && parsedAny) return true
  }
  return known ? false : undefined
}

/** 读本包 package.json 的 version 与 engines.dsh。 */
export function readPluginInfo() {
  try {
    const pkg = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8'))
    return {
      version: typeof pkg.version === 'string' ? pkg.version : undefined,
      enginesDsh: pkg.engines && typeof pkg.engines.dsh === 'string' ? pkg.engines.dsh : undefined,
    }
  } catch {
    return {}
  }
}

function packageVersionAt(dir) {
  try {
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
    return typeof pkg.version === 'string' ? pkg.version : undefined
  } catch {
    return undefined
  }
}

/**
 * 找运行中的 DSH 版本号。
 *   1. 0.4+: ctx.profileContext.runtimeVersion（dsh-app-boot getDshRuntimeVersion()）
 *   2. DSH_INSTALL_DIR 指向的 @deepseek-ai/dsh 包（desktop / 自定义安装）
 *   3. 从命令行入口 process.argv[1] 往上找最近的 dsh package.json
 */
export function detectDshVersion(ctx) {
  try {
    const fromContext = ctx?.profileContext?.runtimeVersion ?? ctx?.get?.('profileContext')?.runtimeVersion
    if (typeof fromContext === 'string' && fromContext.trim() !== '') return fromContext.trim()
  } catch {
    // ignore
  }
  const installDir = process.env.DSH_INSTALL_DIR
  if (installDir) {
    const v = packageVersionAt(installDir)
    if (v !== undefined) return v
  }
  let dir = process.argv[1] ? dirname(process.argv[1]) : undefined
  for (let i = 0; dir !== undefined && i < 12; i += 1) {
    try {
      const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
      if (pkg.name === '@deepseek-ai/dsh' && typeof pkg.version === 'string') return pkg.version
    } catch {
      // keep walking
    }
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return undefined
}

/** 组装「环境」一节的原始事实。 */
export function environmentFacts(ctx) {
  const info = readPluginInfo()
  const dshVersion = detectDshVersion(ctx)
  const compatible = dshVersion === undefined || info.enginesDsh === undefined
    ? undefined
    : satisfiesVersion(dshVersion, info.enginesDsh)
  return {
    dshVersion,
    pluginVersion: info.version,
    enginesDsh: info.enginesDsh,
    compatible,
    nodeVersion: process.version,
    platform: process.platform,
    arch: process.arch,
  }
}

/** 供 doctor 文本使用的「环境」说明行（verdict 用 doctor 的 ok/warn/fail 词汇）。 */
export function environmentChecks(facts) {
  const checks = []
  checks.push(
    facts.dshVersion === undefined
      ? { verdict: 'warn', title: 'DSH 版本', detail: '读不到运行中的 DSH 版本号（旧版本 / profileContext 无 runtimeVersion）' }
      : { verdict: 'ok', title: 'DSH 版本', detail: facts.dshVersion },
  )
  checks.push(
    facts.pluginVersion === undefined
      ? { verdict: 'warn', title: 'dsh-junimo 版本', detail: '读不到 package.json' }
      : { verdict: 'ok', title: 'dsh-junimo 版本', detail: facts.pluginVersion },
  )
  checks.push(
    facts.compatible === undefined
      ? { verdict: 'warn', title: 'DSH 兼容性', detail: `无法判断（engines.dsh = ${facts.enginesDsh ?? '未声明'}）` }
      : facts.compatible
        ? { verdict: 'ok', title: 'DSH 兼容性', detail: `engines.dsh ${facts.enginesDsh} ✓（运行 ${facts.dshVersion}）` }
        : { verdict: 'warn', title: 'DSH 兼容性', detail: `engines.dsh 要求 ${facts.enginesDsh}，当前运行 ${facts.dshVersion}`, fix: '升级 dsh-junimo，或在插件页为这个精确版本填豁免。' },
  )
  checks.push({ verdict: 'ok', title: '运行平台', detail: `Node ${facts.nodeVersion} · ${facts.platform}/${facts.arch}` })
  return checks
}
